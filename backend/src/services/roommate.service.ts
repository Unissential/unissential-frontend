import prisma from '@/config/database';
import { Prisma, RoommateProfile, User } from '@prisma/client';
import { RoommateProfileDTO } from '@/types';
import {
  CreateRoommateProfilePayload,
  RoommateSearchQuery,
  UpdateRoommateProfilePayload,
} from '@/validations';
import { calculatePagination, formatPaginatedResponse, PaginatedResult } from '@/utils/auth';

type RoommateWithUser = RoommateProfile & {
  user: Pick<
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

const publicUserSelect = {
  id: true,
  name: true,
  university: true,
  isVerified: true,
  profilePicture: true,
  bio: true,
  createdAt: true,
  updatedAt: true,
} as const;

export class RoommateService {
  /**
   * Get all roommate profiles
   */
  static async getAllProfiles(
    page: number = 1,
    limit: number = 10,
    filters?: Omit<RoommateSearchQuery, 'page' | 'limit'>
  ): Promise<PaginatedResult<RoommateProfileDTO>> {
    const { skip, take } = calculatePagination(page, limit);

    const where: Prisma.RoommateProfileWhereInput = {};
    if (filters?.university) {
      where.university = { contains: filters.university, mode: 'insensitive' };
    }
    if (filters?.minBudget !== undefined || filters?.maxBudget !== undefined) {
      const budget: Prisma.FloatFilter = {};
      if (filters?.minBudget !== undefined) budget.gte = filters.minBudget;
      if (filters?.maxBudget !== undefined) budget.lte = filters.maxBudget;
      where.budget = budget;
    }
    if (filters?.sleepSchedule) {
      where.sleepSchedule = filters.sleepSchedule;
    }
    if (filters?.cleanliness) {
      where.cleanliness = filters.cleanliness;
    }
    if (filters?.smoking !== undefined) {
      where.smoking = filters.smoking;
    }
    if (filters?.partying !== undefined) {
      where.partying = filters.partying;
    }
    if (filters?.interests?.length) {
      where.interests = { hasSome: filters.interests };
    }
    if (filters?.search) {
      const terms = filters.search.split(/\s+/).filter(Boolean);
      where.AND = [
        {
          OR: [
            { user: { is: { name: { contains: filters.search, mode: 'insensitive' } } } },
            { major: { contains: filters.search, mode: 'insensitive' } },
            { bio: { contains: filters.search, mode: 'insensitive' } },
            ...(terms.length ? [{ interests: { hasSome: terms } }] : []),
          ],
        },
      ];
    }

    const orderBy: Prisma.RoommateProfileOrderByWithRelationInput[] =
      ((): Prisma.RoommateProfileOrderByWithRelationInput[] => {
        switch (filters?.sort) {
          case 'budget-asc':
            return [{ budget: 'asc' }, { id: 'asc' }];
          case 'budget-desc':
            return [{ budget: 'desc' }, { id: 'asc' }];
          case 'age-asc':
            return [{ age: 'asc' }, { id: 'asc' }];
          case 'age-desc':
            return [{ age: 'desc' }, { id: 'asc' }];
          default:
            return [{ createdAt: 'desc' }, { id: 'asc' }];
        }
      })();

    const [profiles, total] = await Promise.all([
      prisma.roommateProfile.findMany({
        where,
        skip,
        take,
        include: { user: { select: publicUserSelect } },
        orderBy,
      }),
      prisma.roommateProfile.count({ where }),
    ]);

    return formatPaginatedResponse(
      profiles.map((p) => this.formatProfileDTO(p)),
      page,
      limit,
      total
    );
  }

  /**
   * Get roommate profile by ID
   */
  static async getProfileById(id: string): Promise<RoommateProfileDTO> {
    const profile = await prisma.roommateProfile.findUnique({
      where: { id },
      include: { user: { select: publicUserSelect } },
    });

    if (!profile) {
      throw new Error('Roommate profile not found');
    }

    return this.formatProfileDTO(profile);
  }

  /**
   * Get user's roommate profile
   */
  static async getUserProfile(userId: string): Promise<RoommateProfileDTO> {
    const profile = await prisma.roommateProfile.findUnique({
      where: { userId },
      include: { user: { select: publicUserSelect } },
    });

    if (!profile) {
      throw new Error('Roommate profile not found');
    }

    return this.formatProfileDTO(profile);
  }

  /**
   * Create roommate profile
   */
  static async createProfile(
    userId: string,
    payload: CreateRoommateProfilePayload
  ): Promise<RoommateProfileDTO> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { university: true },
    });

    if (!user) {
      throw new Error('User not found');
    }

    let profile: RoommateWithUser;
    try {
      profile = await prisma.roommateProfile.create({
        data: { ...payload, university: user.university, userId },
        include: { user: { select: publicUserSelect } },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new Error('You already have a roommate profile');
      }
      throw error;
    }

    return this.formatProfileDTO(profile);
  }

  /**
   * Update roommate profile
   */
  static async updateProfile(
    userId: string,
    payload: UpdateRoommateProfilePayload
  ): Promise<RoommateProfileDTO> {
    const result = await prisma.roommateProfile.updateMany({
      where: { userId },
      data: payload,
    });
    if (result.count === 0) {
      throw new Error('Roommate profile not found');
    }
    return this.getUserProfile(userId);
  }

  /**
   * Delete roommate profile
   */
  static async deleteProfile(userId: string): Promise<void> {
    const result = await prisma.roommateProfile.deleteMany({ where: { userId } });
    if (result.count === 0) {
      throw new Error('Roommate profile not found');
    }
  }

  /**
   * Find compatible roommates
   */
  static async findCompatible(
    userId: string,
    page: number = 1,
    limit: number = 10
  ): Promise<PaginatedResult<RoommateProfileDTO>> {
    // Get user's profile
    const userProfile = await prisma.roommateProfile.findUnique({
      where: { userId },
      include: { user: { select: publicUserSelect } },
    });

    if (!userProfile) {
      throw new Error('Create a roommate profile first');
    }

    const { skip, take } = calculatePagination(page, limit);

    // Find profiles with similar budget and university
    const compatibleProfiles = await prisma.roommateProfile.findMany({
      where: {
        NOT: { userId },
        university: userProfile.university,
        budget: {
          gte: userProfile.budget * 0.8,
          lte: userProfile.budget * 1.2,
        },
      },
      skip,
      take,
      include: { user: { select: publicUserSelect } },
      orderBy: { createdAt: 'desc' },
    });

    const total = await prisma.roommateProfile.count({
      where: {
        NOT: { userId },
        university: userProfile.university,
        budget: {
          gte: userProfile.budget * 0.8,
          lte: userProfile.budget * 1.2,
        },
      },
    });

    return formatPaginatedResponse(
      compatibleProfiles.map((p) => this.formatProfileDTO(p)),
      page,
      limit,
      total
    );
  }

  /**
   * Format profile DTO
   */
  static formatProfileDTO(profile: RoommateWithUser): RoommateProfileDTO {
    return {
      id: profile.id,
      age: profile.age,
      university: profile.university,
      major: profile.major,
      budget: profile.budget,
      interests: profile.interests,
      sleepSchedule: profile.sleepSchedule,
      cleanliness: profile.cleanliness,
      smoking: profile.smoking,
      partying: profile.partying,
      bio: profile.bio,
      user: {
        id: profile.user.id,
        name: profile.user.name,
        university: profile.user.university,
        isVerified: profile.user.isVerified,
        profilePicture: profile.user.profilePicture,
        bio: profile.user.bio,
        createdAt: profile.user.createdAt,
        updatedAt: profile.user.updatedAt,
      },
      createdAt: profile.createdAt,
      updatedAt: profile.updatedAt,
    };
  }
}
