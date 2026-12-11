import prisma from '@/config/database';
import { Listing, Prisma, User } from '@prisma/client';
import { ListingDTO, CreateListingPayload } from '@/types';
import { calculatePagination, formatPaginatedResponse, PaginatedResult } from '@/utils/auth';
import {
  cleanupImageAssets,
  detachResourceImageAssets,
  syncResourceImageAssets,
} from './image-asset.service';

type ListingWithOwner = Listing & {
  owner: Pick<
    User,
    | 'id'
    | 'name'
    | 'university'
    | 'isVerified'
    | 'profilePicture'
    | 'bio'
    | 'createdAt'
    | 'updatedAt'
  >;
};
type ListingInput = Omit<
  CreateListingPayload,
  'availableFrom' | 'availableTo' | 'university' | 'latitude' | 'longitude'
> & {
  university?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  availableFrom?: Date | string | null;
  availableTo?: Date | string | null;
};

export class ListingService {
  /**
   * Get all listings with pagination, filtering, and search
   */
  static async getAllListings(
    page: number = 1,
    limit: number = 10,
    filters?: {
      search?: string; // Search in title and description
      location?: string;
      university?: string;
      minPrice?: number;
      maxPrice?: number;
      bedrooms?: number;
      bathrooms?: number;
      petFriendly?: boolean;
      furnished?: boolean;
      amenities?: string[];
      leaseDuration?: string;
      isAvailable?: boolean;
    },
    sort?: 'newest' | 'price-asc' | 'price-desc'
  ): Promise<PaginatedResult<ListingDTO>> {
    const { skip, take } = calculatePagination(page, limit);

    const where: Prisma.ListingWhereInput = {};

    // Search in title and description
    if (filters?.search) {
      where.OR = [
        { title: { contains: filters.search, mode: 'insensitive' } },
        { description: { contains: filters.search, mode: 'insensitive' } },
        { location: { contains: filters.search, mode: 'insensitive' } },
        { university: { contains: filters.search, mode: 'insensitive' } },
      ];
    }

    // Location filter
    if (filters?.location) {
      where.location = { contains: filters.location, mode: 'insensitive' };
    }

    // University filter
    if (filters?.university) {
      where.university = { contains: filters.university, mode: 'insensitive' };
    }

    // Price range filter
    if (filters?.minPrice !== undefined || filters?.maxPrice !== undefined) {
      const price: Prisma.FloatFilter = {};
      if (filters?.minPrice !== undefined) price.gte = filters.minPrice;
      if (filters?.maxPrice !== undefined) price.lte = filters.maxPrice;
      where.price = price;
    }

    // Bedrooms filter
    if (filters?.bedrooms) {
      where.bedrooms = filters.bedrooms;
    }

    // Bathrooms filter
    if (filters?.bathrooms) {
      where.bathrooms = filters.bathrooms;
    }

    // Lease duration filter
    if (filters?.leaseDuration) {
      where.leaseDuration = filters.leaseDuration;
    }

    // Pet friendly filter
    if (filters?.petFriendly !== undefined) {
      where.petFriendly = filters.petFriendly;
    }

    // Furnished filter
    if (filters?.furnished !== undefined) {
      where.furnished = filters.furnished;
    }

    if (filters?.amenities?.length) {
      where.amenities = { hasEvery: filters.amenities };
    }

    // Availability filter
    if (filters?.isAvailable !== undefined) {
      where.isAvailable = filters.isAvailable;
    }

    // Determine sort order
    const orderBy: Prisma.ListingOrderByWithRelationInput = {};
    switch (sort) {
      case 'price-asc':
        orderBy.price = 'asc';
        break;
      case 'price-desc':
        orderBy.price = 'desc';
        break;
      case 'newest':
      default:
        orderBy.createdAt = 'desc';
    }

    const [listings, total] = await Promise.all([
      prisma.listing.findMany({
        where,
        skip,
        take,
        include: { owner: true },
        orderBy,
      }),
      prisma.listing.count({ where }),
    ]);

    // Increment views for each listing
    await Promise.all(
      listings.map((l) =>
        prisma.listing.update({
          where: { id: l.id },
          data: { views: { increment: 1 } },
        })
      )
    );

    return formatPaginatedResponse(
      listings.map((l) => this.formatListingDTO(l)),
      page,
      limit,
      total
    );
  }

  /**
   * Get listing by ID and increment views
   */
  static async getListingById(id: string): Promise<ListingDTO> {
    const listing = await prisma.listing.findUnique({
      where: { id },
      include: { owner: true },
    });

    if (!listing) {
      throw new Error('Listing not found');
    }

    // Increment views
    await prisma.listing.update({
      where: { id },
      data: { views: { increment: 1 } },
    });

    return this.formatListingDTO(listing);
  }

  /**
   * Create new listing
   */
  static async createListing(userId: string, payload: ListingInput): Promise<ListingDTO> {
    // Convert datetime strings to Date objects if needed
    const data = { ...payload, ownerId: userId };
    if (data.availableFrom && typeof data.availableFrom === 'string') {
      data.availableFrom = new Date(data.availableFrom);
    }
    if (data.availableTo && typeof data.availableTo === 'string') {
      data.availableTo = new Date(data.availableTo);
    }

    const listing = await prisma.$transaction(async (tx) => {
      const created = await tx.listing.create({
        data,
        include: { owner: true },
      });
      await syncResourceImageAssets(tx, userId, 'listing', 'listing', created.id, payload.images);
      return created;
    });

    return this.formatListingDTO(listing);
  }

  /**
   * Update listing (owner only)
   */
  static async updateListing(
    id: string,
    userId: string,
    payload: Partial<ListingInput>
  ): Promise<ListingDTO> {
    // Verify ownership
    const listing = await prisma.listing.findUnique({
      where: { id },
    });

    if (!listing) {
      throw new Error('Listing not found');
    }

    if (listing.ownerId !== userId) {
      throw new Error('Unauthorized - only the listing owner can update this listing');
    }

    // Convert datetime strings if needed
    const data = { ...payload };
    if (data.availableFrom && typeof data.availableFrom === 'string') {
      data.availableFrom = new Date(data.availableFrom);
    }
    if (data.availableTo && typeof data.availableTo === 'string') {
      data.availableTo = new Date(data.availableTo);
    }

    const availableFrom =
      data.availableFrom === null
        ? null
        : data.availableFrom === undefined
          ? listing.availableFrom
          : data.availableFrom instanceof Date
            ? data.availableFrom
            : new Date(data.availableFrom);
    const availableTo =
      data.availableTo === null
        ? null
        : data.availableTo === undefined
          ? listing.availableTo
          : data.availableTo instanceof Date
            ? data.availableTo
            : new Date(data.availableTo);
    if (availableFrom && availableTo && availableFrom.getTime() > availableTo.getTime()) {
      throw new Error('Availability end must be on or after availability start');
    }

    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.listing.update({
        where: { id },
        data,
        include: { owner: true },
      });
      const removed =
        data.images === undefined
          ? []
          : await syncResourceImageAssets(tx, userId, 'listing', 'listing', id, data.images);
      return { updated, removed };
    });

    await cleanupImageAssets(result.removed);
    return this.formatListingDTO(result.updated);
  }

  /**
   * Delete listing (owner only)
   */
  static async deleteListing(id: string, userId: string): Promise<void> {
    // Verify ownership
    const listing = await prisma.listing.findUnique({
      where: { id },
    });

    if (!listing) {
      throw new Error('Listing not found');
    }

    if (listing.ownerId !== userId) {
      throw new Error('Unauthorized - only the listing owner can delete this listing');
    }

    const assets = await prisma.$transaction(async (tx) => {
      const detached = await detachResourceImageAssets(tx, 'listing', id);
      await tx.listing.delete({ where: { id } });
      return detached;
    });
    await cleanupImageAssets(assets);
  }

  /**
   * Get user's listings
   */
  static async getUserListings(
    userId: string,
    page: number = 1,
    limit: number = 10
  ): Promise<PaginatedResult<ListingDTO>> {
    const { skip, take } = calculatePagination(page, limit);

    const [listings, total] = await Promise.all([
      prisma.listing.findMany({
        where: { ownerId: userId },
        skip,
        take,
        include: { owner: true },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.listing.count({ where: { ownerId: userId } }),
    ]);

    return formatPaginatedResponse(
      listings.map((l) => this.formatListingDTO(l)),
      page,
      limit,
      total
    );
  }

  /**
   * Toggle listing availability
   */
  static async toggleAvailability(
    id: string,
    userId: string,
    isAvailable: boolean
  ): Promise<ListingDTO> {
    // Verify ownership
    const listing = await prisma.listing.findUnique({
      where: { id },
    });

    if (!listing) {
      throw new Error('Listing not found');
    }

    if (listing.ownerId !== userId) {
      throw new Error('Unauthorized - only the listing owner can change availability');
    }

    const updated = await prisma.listing.update({
      where: { id },
      data: { isAvailable },
      include: { owner: true },
    });

    return this.formatListingDTO(updated);
  }

  /**
   * Format listing DTO with all fields
   */
  static formatListingDTO(listing: ListingWithOwner): ListingDTO {
    return {
      id: listing.id,
      title: listing.title,
      description: listing.description,
      price: listing.price,
      location: listing.location,
      university: listing.university,
      latitude: listing.latitude,
      longitude: listing.longitude,
      images: listing.images,
      amenities: listing.amenities,
      bedrooms: listing.bedrooms,
      bathrooms: listing.bathrooms,
      furnished: listing.furnished,
      availableFrom: listing.availableFrom,
      availableTo: listing.availableTo,
      leaseDuration: listing.leaseDuration,
      isAvailable: listing.isAvailable,
      petFriendly: listing.petFriendly,
      views: listing.views,
      owner: {
        id: listing.owner.id,
        name: listing.owner.name,
        university: listing.owner.university,
        isVerified: listing.owner.isVerified,
        profilePicture: listing.owner.profilePicture,
        bio: listing.owner.bio,
        createdAt: listing.owner.createdAt,
        updatedAt: listing.owner.updatedAt,
      },
      createdAt: listing.createdAt,
      updatedAt: listing.updatedAt,
    };
  }
}
