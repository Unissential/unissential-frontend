import { Prisma } from '@prisma/client';
import prisma from '@/config/database';
import { ListingService } from '@/services/listing.service';
import { RoommateService } from '@/services/roommate.service';
import { ListingDTO, RoommateProfileDTO } from '@/types';
import { calculatePagination, formatPaginatedResponse, PaginatedResult } from '@/utils/auth';

export type SavedResource = 'listing' | 'roommate';

const publicUser = {
  id: true,
  name: true,
  university: true,
  isVerified: true,
  profilePicture: true,
  bio: true,
  createdAt: true,
  updatedAt: true,
} as const;

function notFound(resource: SavedResource): Error {
  return new Error(resource === 'listing' ? 'Listing not found' : 'Roommate profile not found');
}

async function assertResourceExists(resource: SavedResource, id: string): Promise<void> {
  const found =
    resource === 'listing'
      ? await prisma.listing.findUnique({ where: { id }, select: { id: true } })
      : await prisma.roommateProfile.findUnique({ where: { id }, select: { id: true } });
  if (!found) throw notFound(resource);
}

export class SavedResourceService {
  static async save(resource: SavedResource, userId: string, id: string): Promise<void> {
    await assertResourceExists(resource, id);
    try {
      if (resource === 'listing') {
        await prisma.savedItem.createMany({
          data: { userId, itemType: 'listing', itemId: id },
          skipDuplicates: true,
        });
      } else {
        await prisma.savedRoommate.createMany({
          data: { userId, roommateId: id },
          skipDuplicates: true,
        });
      }
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        await assertResourceExists(resource, id);
      }
      throw error;
    }
  }

  static async unsave(resource: SavedResource, userId: string, id: string): Promise<void> {
    await assertResourceExists(resource, id);
    if (resource === 'listing') {
      await prisma.savedItem.deleteMany({ where: { userId, itemType: 'listing', itemId: id } });
    } else {
      await prisma.savedRoommate.deleteMany({ where: { userId, roommateId: id } });
    }
  }

  static async isSaved(resource: SavedResource, userId: string, id: string): Promise<boolean> {
    await assertResourceExists(resource, id);
    const saved =
      resource === 'listing'
        ? await prisma.savedItem.findUnique({
            where: { userId_itemType_itemId: { userId, itemType: 'listing', itemId: id } },
            select: { id: true },
          })
        : await prisma.savedRoommate.findUnique({
            where: { userId_roommateId: { userId, roommateId: id } },
            select: { id: true },
          });
    return !!saved;
  }

  static async list(
    resource: SavedResource,
    userId: string,
    page: number,
    limit: number
  ): Promise<PaginatedResult<ListingDTO> | PaginatedResult<RoommateProfileDTO>> {
    const { skip, take } = calculatePagination(page, limit);
    if (resource === 'listing') {
      const where = { userId, itemType: 'listing' };
      const [items, total] = await Promise.all([
        prisma.savedItem.findMany({
          where,
          skip,
          take,
          orderBy: { createdAt: 'desc' },
          include: { listing: { include: { owner: { select: publicUser } } } },
        }),
        prisma.savedItem.count({ where }),
      ]);
      return formatPaginatedResponse(
        items.map((item) => ListingService.formatListingDTO(item.listing)),
        page,
        limit,
        total
      );
    }
    const where = { userId };
    const [items, total] = await Promise.all([
      prisma.savedRoommate.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        include: { roommate: { include: { user: { select: publicUser } } } },
      }),
      prisma.savedRoommate.count({ where }),
    ]);
    return formatPaginatedResponse(
      items.map((item) => RoommateService.formatProfileDTO(item.roommate)),
      page,
      limit,
      total
    );
  }
}
