import prisma from '@/config/database';

const RECENT_ACTIVITY_LIMIT = 8;

export type SavedResourceType = 'all' | 'lease' | 'roommate' | 'product';

export interface DashboardSummary {
  user: {
    id: string;
    email: string;
    name: string;
    university: string;
    isVerified: boolean;
    profilePicture: string | null;
    bio: string | null;
    createdAt: Date;
  };
  listings: { total: number; active: number; inactive: number };
  products: { total: number; available: number; sold: number };
  roommateProfile: {
    id: string;
    status: 'active';
    age: number;
    university: string;
    major: string | null;
    budget: number;
    createdAt: Date;
  } | null;
  savedResources: {
    listings: number;
    products: number;
    roommates: number;
    total: number;
  };
  recentActivity: Array<{
    id: string;
    type:
      | 'listing_created'
      | 'product_created'
      | 'roommate_profile_created'
      | 'listing_saved'
      | 'product_saved'
      | 'roommate_saved';
    title: string;
    createdAt: Date;
    href: string;
  }>;
}

export interface SavedResourceItem {
  id: string;
  type: Exclude<SavedResourceType, 'all'>;
  title: string;
  image: string | null;
  price: number;
  location: string;
  savedAt: Date;
}

export interface DashboardSavedResourcesResponse {
  data: SavedResourceItem[];
  counts: { listings: number; products: number; roommates: number; total: number };
  pagination: { page: number; limit: number; total: number; pages: number };
}

export class DashboardService {
  static async getSummary(userId: string): Promise<DashboardSummary> {
    const [user, listingStatuses, productStatuses] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          name: true,
          university: true,
          isVerified: true,
          profilePicture: true,
          bio: true,
          createdAt: true,
          roommateProfile: {
            select: {
              id: true,
              age: true,
              university: true,
              major: true,
              budget: true,
              createdAt: true,
            },
          },
          _count: {
            select: {
              listings: true,
              marketplaceProducts: true,
              savedItems: true,
              savedProducts: true,
              savedRoommates: true,
            },
          },
        },
      }),
      prisma.listing.groupBy({
        by: ['isAvailable'],
        where: { ownerId: userId },
        _count: { _all: true },
      }),
      prisma.marketplaceProduct.groupBy({
        by: ['isAvailable'],
        where: { sellerId: userId },
        _count: { _all: true },
      }),
    ]);

    if (!user) throw new Error('User not found');

    const [listings, products, savedListings, savedProducts, savedRoommates] = await Promise.all([
      prisma.listing.findMany({
        where: { ownerId: userId },
        select: { id: true, title: true, createdAt: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: RECENT_ACTIVITY_LIMIT,
      }),
      prisma.marketplaceProduct.findMany({
        where: { sellerId: userId },
        select: { id: true, title: true, createdAt: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: RECENT_ACTIVITY_LIMIT,
      }),
      prisma.savedItem.findMany({
        where: { userId, itemType: 'listing' },
        select: { id: true, createdAt: true, listing: { select: { id: true, title: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: RECENT_ACTIVITY_LIMIT,
      }),
      prisma.savedProduct.findMany({
        where: { userId },
        select: { id: true, createdAt: true, product: { select: { id: true, title: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: RECENT_ACTIVITY_LIMIT,
      }),
      prisma.savedRoommate.findMany({
        where: { userId },
        select: {
          id: true,
          createdAt: true,
          roommate: { select: { id: true, user: { select: { name: true } } } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: RECENT_ACTIVITY_LIMIT,
      }),
    ]);

    const countForStatus = (
      groups: Array<{ isAvailable: boolean; _count: { _all: number } }>,
      status: boolean
    ): number => groups.find((group) => group.isAvailable === status)?._count._all ?? 0;
    const recentActivity: DashboardSummary['recentActivity'] = [
      ...listings.map((listing) => ({
        id: `listing:${listing.id}`,
        type: 'listing_created' as const,
        title: `Property listed: ${listing.title}`,
        createdAt: listing.createdAt,
        href: `/leasing/${listing.id}`,
      })),
      ...products.map((product) => ({
        id: `product:${product.id}`,
        type: 'product_created' as const,
        title: `Product listed: ${product.title}`,
        createdAt: product.createdAt,
        href: `/marketplace/${product.id}`,
      })),
      ...(user.roommateProfile
        ? [
            {
              id: `roommate:${user.roommateProfile.id}`,
              type: 'roommate_profile_created' as const,
              title: 'Roommate profile created',
              createdAt: user.roommateProfile.createdAt,
              href: `/roommates/${user.roommateProfile.id}`,
            },
          ]
        : []),
      ...savedListings.map((saved) => ({
        id: `saved-listing:${saved.id}`,
        type: 'listing_saved' as const,
        title: `Saved property: ${saved.listing.title}`,
        createdAt: saved.createdAt,
        href: `/leasing/${saved.listing.id}`,
      })),
      ...savedProducts.map((saved) => ({
        id: `saved-product:${saved.id}`,
        type: 'product_saved' as const,
        title: `Saved product: ${saved.product.title}`,
        createdAt: saved.createdAt,
        href: `/marketplace/${saved.product.id}`,
      })),
      ...savedRoommates.map((saved) => ({
        id: `saved-roommate:${saved.id}`,
        type: 'roommate_saved' as const,
        title: `Saved roommate: ${saved.roommate.user.name}`,
        createdAt: saved.createdAt,
        href: `/roommates/${saved.roommate.id}`,
      })),
    ];
    recentActivity.sort(
      (left, right) =>
        right.createdAt.getTime() - left.createdAt.getTime() || left.id.localeCompare(right.id)
    );

    const savedResources = {
      listings: user._count.savedItems,
      products: user._count.savedProducts,
      roommates: user._count.savedRoommates,
      total: user._count.savedItems + user._count.savedProducts + user._count.savedRoommates,
    };

    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        university: user.university,
        isVerified: user.isVerified,
        profilePicture: user.profilePicture,
        bio: user.bio,
        createdAt: user.createdAt,
      },
      listings: {
        total: user._count.listings,
        active: countForStatus(listingStatuses, true),
        inactive: countForStatus(listingStatuses, false),
      },
      products: {
        total: user._count.marketplaceProducts,
        available: countForStatus(productStatuses, true),
        sold: countForStatus(productStatuses, false),
      },
      roommateProfile: user.roommateProfile
        ? { ...user.roommateProfile, status: 'active' as const }
        : null,
      savedResources,
      recentActivity: recentActivity.slice(0, RECENT_ACTIVITY_LIMIT),
    };
  }

  static async getSavedResources(
    userId: string,
    type: SavedResourceType,
    page: number,
    limit: number
  ): Promise<DashboardSavedResourcesResponse> {
    const skip = (page - 1) * limit;
    const [listingCount, productCount, roommateCount, data] = await Promise.all([
      prisma.savedItem.count({ where: { userId, itemType: 'listing' } }),
      prisma.savedProduct.count({ where: { userId } }),
      prisma.savedRoommate.count({ where: { userId } }),
      prisma.$queryRaw<SavedResourceItem[]>`
        SELECT listing.id,
               'lease'::text AS type,
               listing.title,
               listing.images[1] AS image,
               listing.price,
               listing.location,
               saved."createdAt" AS "savedAt"
        FROM "SavedItem" AS saved
        JOIN "Listing" AS listing ON listing.id = saved."itemId"
        WHERE saved."userId" = ${userId}
          AND saved."itemType" = 'listing'
          AND (${type} = 'all' OR 'lease' = ${type})
        UNION ALL
        SELECT product.id,
               'product'::text AS type,
               product.title,
               product.images[1] AS image,
               product.price,
               product.location,
               saved."createdAt" AS "savedAt"
        FROM "SavedProduct" AS saved
        JOIN "MarketplaceProduct" AS product ON product.id = saved."productId"
        WHERE saved."userId" = ${userId}
          AND (${type} = 'all' OR 'product' = ${type})
        UNION ALL
        SELECT roommate.id,
               'roommate'::text AS type,
               person.name AS title,
               person."profilePicture" AS image,
               roommate.budget AS price,
               roommate.university AS location,
               saved."createdAt" AS "savedAt"
        FROM "SavedRoommate" AS saved
        JOIN "RoommateProfile" AS roommate ON roommate.id = saved."roommateId"
        JOIN "User" AS person ON person.id = roommate."userId"
        WHERE saved."userId" = ${userId}
          AND (${type} = 'all' OR 'roommate' = ${type})
        ORDER BY "savedAt" DESC, type ASC, id ASC
        LIMIT ${limit}
        OFFSET ${skip}
      `,
    ]);
    const counts = {
      listings: listingCount,
      products: productCount,
      roommates: roommateCount,
      total: listingCount + productCount + roommateCount,
    };
    const total =
      type === 'lease'
        ? listingCount
        : type === 'product'
          ? productCount
          : type === 'roommate'
            ? roommateCount
            : counts.total;

    return {
      data,
      counts,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    };
  }
}
