import { Response } from 'express';
import { AuthRequest } from '@/middleware';
import { ListingService } from '@/services/listing.service';
import {
  CreateListingPayload,
  UpdateListingPayload,
  listingSearchQuerySchema,
} from '@/validations';
import { respondToServiceError } from '@/utils/safe-errors';
import { getPagination } from '@/utils/pagination';

export class ListingController {
  /**
   * GET /api/listings
   * Query params: page, limit, search, location, university, minPrice, maxPrice, bedrooms, bathrooms,
   *               petFriendly, furnished, leaseDuration, isAvailable, sort
   */
  static async getAll(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      const parsed = listingSearchQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: 'Invalid listing search parameters',
          details: parsed.error.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
          })),
        });
      }

      const { page, limit, sort, ...filters } = parsed.data;

      const result = await ListingService.getAllListings(page, limit, filters, sort);

      res.status(200).json({
        success: true,
        data: result.data,
        pagination: result.pagination,
      });
    } catch (error) {
      respondToServiceError(res, error, 'fetch listings');
    }
  }

  /**
   * GET /api/listings/:id
   */
  static async getById(req: AuthRequest, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const listing = await ListingService.getListingById(id);

      res.status(200).json({
        success: true,
        data: listing,
      });
    } catch (error) {
      respondToServiceError(res, error, 'fetch listing');
    }
  }

  /**
   * POST /api/listings
   */
  static async create(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      if (!req.userId) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
      }

      const payload = req.body as CreateListingPayload;
      const listing = await ListingService.createListing(req.userId, payload);

      res.status(201).json({
        success: true,
        data: listing,
        message: 'Listing created successfully',
      });
    } catch (error) {
      respondToServiceError(res, error, 'create listing');
    }
  }

  /**
   * PUT /api/listings/:id
   */
  static async update(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      if (!req.userId) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
      }

      const { id } = req.params;
      const payload = req.body as UpdateListingPayload;
      const listing = await ListingService.updateListing(id, req.userId, payload);

      res.status(200).json({
        success: true,
        data: listing,
        message: 'Listing updated successfully',
      });
    } catch (error) {
      respondToServiceError(res, error, 'update listing');
    }
  }

  /**
   * DELETE /api/listings/:id
   */
  static async delete(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      if (!req.userId) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
      }

      const { id } = req.params;
      await ListingService.deleteListing(id, req.userId);

      res.status(200).json({
        success: true,
        message: 'Listing deleted successfully',
      });
    } catch (error) {
      respondToServiceError(res, error, 'delete listing');
    }
  }

  /**
   * GET /api/listings/user/:userId
   */
  static async getUserListings(req: AuthRequest, res: Response): Promise<void> {
    try {
      const { userId } = req.params;
      const pagination = getPagination(req, res, 10);
      if (!pagination) return;
      const { page, limit } = pagination;

      const result = await ListingService.getUserListings(userId, page, limit);

      res.status(200).json({
        success: true,
        data: result.data,
        pagination: result.pagination,
      });
    } catch (error) {
      respondToServiceError(res, error, 'fetch user listings');
    }
  }

  /**
   * GET /api/listings/me
   */
  static async getMyListings(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      if (!req.userId) {
        return res.status(401).json({ success: false, error: 'Unauthorized' });
      }

      const pagination = getPagination(req, res, 10);
      if (!pagination) return;
      const result = await ListingService.getUserListings(
        req.userId,
        pagination.page,
        pagination.limit
      );

      res.status(200).json({
        success: true,
        data: result.data,
        pagination: result.pagination,
      });
    } catch (error) {
      respondToServiceError(res, error, 'fetch current user listings');
    }
  }

  /**
   * PATCH /api/listings/:id/availability
   * Toggle listing availability
   */
  static async toggleAvailability(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      if (!req.userId) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized - authentication required',
        });
      }

      const { id } = req.params;
      const { isAvailable } = req.body;

      const listing = await ListingService.toggleAvailability(id, req.userId, isAvailable);

      res.status(200).json({
        success: true,
        data: listing,
        message: `Listing marked as ${isAvailable ? 'available' : 'unavailable'}`,
      });
    } catch (error) {
      respondToServiceError(res, error, 'update listing availability');
    }
  }
}
