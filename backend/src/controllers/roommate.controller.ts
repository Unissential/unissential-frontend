import { Response } from 'express';
import { AuthRequest } from '@/middleware';
import { RoommateService } from '@/services/roommate.service';
import {
  CreateRoommateProfilePayload,
  roommateSearchQuerySchema,
  UpdateRoommateProfilePayload,
} from '@/validations';
import { respondToServiceError } from '@/utils/safe-errors';
import { getPagination } from '@/utils/pagination';

export class RoommateController {
  /**
   * GET /api/roommates
   */
  static async getAll(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      const parsed = roommateSearchQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: 'Invalid roommate search parameters',
          details: parsed.error.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
          })),
        });
      }
      const { page, limit, ...filters } = parsed.data;

      const result = await RoommateService.getAllProfiles(page, limit, filters);

      res.status(200).json({
        success: true,
        data: result.data,
        pagination: result.pagination,
      });
    } catch (error) {
      respondToServiceError(res, error, 'fetch roommate profiles');
    }
  }

  /**
   * GET /api/roommates/:id
   */
  static async getById(req: AuthRequest, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const profile = await RoommateService.getProfileById(id);

      res.status(200).json({
        success: true,
        data: profile,
      });
    } catch (error) {
      respondToServiceError(res, error, 'fetch roommate profile');
    }
  }

  /**
   * GET /api/roommates/user/:userId
   */
  static async getUserProfile(req: AuthRequest, res: Response): Promise<void> {
    try {
      const { userId } = req.params;
      const profile = await RoommateService.getUserProfile(userId);

      res.status(200).json({
        success: true,
        data: profile,
      });
    } catch (error) {
      respondToServiceError(res, error, 'fetch user roommate profile');
    }
  }

  /**
   * GET /api/roommates/me
   */
  static async getMyProfile(req: AuthRequest, res: Response): Promise<void> {
    if (!req.userId) {
      res.status(401).json({ success: false, error: 'Unauthorized' });
      return;
    }
    try {
      const profile = await RoommateService.getUserProfile(req.userId);
      res.status(200).json({ success: true, data: profile });
    } catch (error) {
      respondToServiceError(res, error, 'fetch own roommate profile');
    }
  }

  /**
   * POST /api/roommates
   */
  static async create(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      if (!req.userId) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
      }

      const payload = req.body as CreateRoommateProfilePayload;
      const profile = await RoommateService.createProfile(req.userId, payload);

      res.status(201).json({
        success: true,
        data: profile,
        message: 'Roommate profile created successfully',
      });
    } catch (error) {
      respondToServiceError(res, error, 'create roommate profile');
    }
  }

  /**
   * PUT /api/roommates
   */
  static async update(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      if (!req.userId) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
      }

      const payload = req.body as UpdateRoommateProfilePayload;
      const profile = await RoommateService.updateProfile(req.userId, payload);

      res.status(200).json({
        success: true,
        data: profile,
        message: 'Roommate profile updated successfully',
      });
    } catch (error) {
      respondToServiceError(res, error, 'update roommate profile');
    }
  }

  /**
   * DELETE /api/roommates
   */
  static async delete(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      if (!req.userId) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
      }

      await RoommateService.deleteProfile(req.userId);

      res.status(200).json({
        success: true,
        message: 'Roommate profile deleted successfully',
      });
    } catch (error) {
      respondToServiceError(res, error, 'delete roommate profile');
    }
  }

  /**
   * GET /api/roommates/compatible
   */
  static async findCompatible(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      if (!req.userId) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
      }

      const pagination = getPagination(req, res, 10);
      if (!pagination) return;
      const { page, limit } = pagination;

      const result = await RoommateService.findCompatible(req.userId, page, limit);

      res.status(200).json({
        success: true,
        data: result.data,
        pagination: result.pagination,
      });
    } catch (error) {
      respondToServiceError(res, error, 'find compatible roommates');
    }
  }
}
