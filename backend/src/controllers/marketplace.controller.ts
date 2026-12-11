import { Response } from 'express';
import { AuthRequest } from '@/middleware';
import { MarketplaceService } from '@/services/marketplace.service';
import { CreateMarketplaceProductPayload } from '@/validations';
import { Prisma } from '@prisma/client';

function respondToMarketplaceError(res: Response, error: unknown, operation: string): Response {
  if (error instanceof Error && error.constructor === Error) {
    if (error.message === 'Product not found') {
      return res.status(404).json({ success: false, error: 'Product not found' });
    }
    if (
      error.message === 'Unauthorized to update this product' ||
      error.message === 'Unauthorized to delete this product'
    ) {
      return res.status(403).json({ success: false, error: error.message });
    }
    if (
      error.message === 'One or more uploaded images are unavailable' ||
      error.message === 'Image resource is unavailable'
    ) {
      return res.status(400).json({ success: false, error: error.message });
    }
    if (error.message === 'One or more uploaded images are already in use') {
      return res.status(409).json({ success: false, error: error.message });
    }
  }

  const code =
    error instanceof Prisma.PrismaClientKnownRequestError && /^P\d{4}$/.test(error.code)
      ? error.code
      : undefined;
  console.error('Marketplace operation failed', { operation, ...(code ? { code } : {}) });
  return res.status(500).json({ success: false, error: 'Marketplace service unavailable' });
}

const marketplaceFilterOptions = {
  category: ['electronics', 'textbooks', 'furniture', 'appliances', 'bikes', 'clothing', 'other'],
  condition: ['like_new', 'excellent', 'good', 'fair'],
  deliveryType: ['pickup', 'delivery', 'both'],
  sort: ['newest', 'price-asc', 'price-desc', 'views'],
} as const;

function getPagination(req: AuthRequest, res: Response): { page: number; limit: number } | null {
  const page = req.query.page ?? '1';
  const limit = req.query.limit ?? '10';
  if (
    typeof page !== 'string' ||
    typeof limit !== 'string' ||
    !/^[1-9]\d*$/.test(page) ||
    !/^[1-9]\d*$/.test(limit) ||
    !Number.isSafeInteger(Number(page)) ||
    Number(page) > 1000000 ||
    Number(limit) > 100
  ) {
    res.status(400).json({ success: false, error: 'Invalid pagination parameters' });
    return null;
  }
  return { page: Number(page), limit: Number(limit) };
}

function getMarketplaceFilters(
  req: AuthRequest,
  res: Response
): Parameters<typeof MarketplaceService.getAllProducts>[2] | null {
  const filters: Record<string, string | number | undefined> = {};

  for (const key of ['search', 'location', 'university'] as const) {
    const value = req.query[key];
    if (value !== undefined && (typeof value !== 'string' || value.length > 200)) {
      res.status(400).json({ success: false, error: 'Invalid marketplace filter parameters' });
      return null;
    }
    if (typeof value === 'string' && value) filters[key] = value;
  }

  for (const key of Object.keys(marketplaceFilterOptions) as Array<
    keyof typeof marketplaceFilterOptions
  >) {
    const value = req.query[key];
    const allowedValues: readonly string[] = marketplaceFilterOptions[key];
    if (
      value !== undefined &&
      (typeof value !== 'string' || (value !== '' && !allowedValues.includes(value)))
    ) {
      res.status(400).json({ success: false, error: 'Invalid marketplace filter parameters' });
      return null;
    }
    if (typeof value === 'string' && value) filters[key] = value;
  }

  for (const key of ['minPrice', 'maxPrice'] as const) {
    const value = req.query[key];
    if (value === undefined || value === '') continue;
    if (
      typeof value !== 'string' ||
      !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) ||
      !Number.isFinite(Number(value))
    ) {
      res.status(400).json({ success: false, error: 'Invalid marketplace filter parameters' });
      return null;
    }
    filters[key] = Number(value);
  }

  if (
    typeof filters.minPrice === 'number' &&
    typeof filters.maxPrice === 'number' &&
    filters.minPrice > filters.maxPrice
  ) {
    res.status(400).json({ success: false, error: 'Invalid marketplace filter parameters' });
    return null;
  }

  return filters;
}

export class MarketplaceController {
  /**
   * GET /api/marketplace
   */
  static async getAll(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      const pagination = getPagination(req, res);
      if (!pagination) return;
      const { page, limit } = pagination;
      const filters = getMarketplaceFilters(req, res);
      if (!filters) return;

      const result = await MarketplaceService.getAllProducts(page, limit, filters);

      res.status(200).json({
        success: true,
        data: result.data,
        pagination: result.pagination,
      });
    } catch (error) {
      return respondToMarketplaceError(res, error, 'fetch products');
    }
  }

  /**
   * GET /api/marketplace/:id
   */
  static async getById(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      const { id } = req.params;
      const product = await MarketplaceService.getProductById(id);

      res.status(200).json({
        success: true,
        data: product,
      });
    } catch (error) {
      return respondToMarketplaceError(res, error, 'fetch product');
    }
  }

  /**
   * POST /api/marketplace
   */
  static async create(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      if (!req.userId) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
      }

      const payload = req.body as CreateMarketplaceProductPayload;
      const product = await MarketplaceService.createProduct(req.userId, payload);

      res.status(201).json({
        success: true,
        data: product,
        message: 'Product created successfully',
      });
    } catch (error) {
      return respondToMarketplaceError(res, error, 'create product');
    }
  }

  /**
   * PUT /api/marketplace/:id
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
      const payload = req.body as Partial<CreateMarketplaceProductPayload>;
      const product = await MarketplaceService.updateProduct(id, req.userId, payload);

      res.status(200).json({
        success: true,
        data: product,
        message: 'Product updated successfully',
      });
    } catch (error) {
      return respondToMarketplaceError(res, error, 'update product');
    }
  }

  /**
   * PATCH /api/marketplace/:id/sold
   */
  static async markSold(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      if (!req.userId) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
      }

      const { id } = req.params;
      const product = await MarketplaceService.markProductSold(id, req.userId);

      res.status(200).json({
        success: true,
        data: product,
        message: 'Product marked as sold',
      });
    } catch (error) {
      return respondToMarketplaceError(res, error, 'mark product sold');
    }
  }

  /**
   * DELETE /api/marketplace/:id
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
      await MarketplaceService.deleteProduct(id, req.userId);

      res.status(200).json({
        success: true,
        message: 'Product deleted successfully',
      });
    } catch (error) {
      return respondToMarketplaceError(res, error, 'delete product');
    }
  }

  /**
   * GET /api/marketplace/user/:userId
   */
  static async getUserProducts(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      const { userId } = req.params;
      const pagination = getPagination(req, res);
      if (!pagination) return;
      const { page, limit } = pagination;

      const result = await MarketplaceService.getUserProducts(userId, page, limit);

      res.status(200).json({
        success: true,
        data: result.data,
        pagination: result.pagination,
      });
    } catch (error) {
      return respondToMarketplaceError(res, error, 'fetch user products');
    }
  }

  /**
   * GET /api/marketplace/me
   */
  static async getMyProducts(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }

    try {
      const pagination = getPagination(req, res);
      if (!pagination) return;
      const result = await MarketplaceService.getUserProducts(
        req.userId,
        pagination.page,
        pagination.limit
      );
      return res.status(200).json({
        success: true,
        data: result.data,
        pagination: result.pagination,
      });
    } catch (error) {
      return respondToMarketplaceError(res, error, 'fetch current user products');
    }
  }

  /**
   * GET /api/marketplace/me/:id
   */
  static async getMyProduct(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    try {
      const product = await MarketplaceService.getMyProduct(req.userId, req.params.id);
      return res.status(200).json({ success: true, data: product });
    } catch (error) {
      return respondToMarketplaceError(res, error, 'fetch current user product');
    }
  }

  /**
   * POST /api/marketplace/:id/save
   */
  static async saveProduct(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      if (!req.userId) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
      }

      const { id } = req.params;
      await MarketplaceService.saveProduct(req.userId, id);

      res.status(200).json({
        success: true,
        message: 'Product saved',
      });
    } catch (error) {
      return respondToMarketplaceError(res, error, 'save product');
    }
  }

  /**
   * DELETE /api/marketplace/:id/save
   */
  static async unsaveProduct(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      if (!req.userId) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
      }

      const { id } = req.params;
      await MarketplaceService.unsaveProduct(req.userId, id);

      res.status(200).json({
        success: true,
        message: 'Product unsaved',
      });
    } catch (error) {
      return respondToMarketplaceError(res, error, 'unsave product');
    }
  }

  /**
   * GET /api/marketplace/saved
   */
  static async getSavedProducts(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      if (!req.userId) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
      }

      const pagination = getPagination(req, res);
      if (!pagination) return;
      const { page, limit } = pagination;

      const result = await MarketplaceService.getSavedProducts(req.userId, page, limit);

      res.status(200).json({
        success: true,
        data: result.data,
        pagination: result.pagination,
      });
    } catch (error) {
      return respondToMarketplaceError(res, error, 'fetch saved products');
    }
  }

  /**
   * GET /api/marketplace/:id/saved
   */
  static async isProductSaved(req: AuthRequest, res: Response): Promise<Response | undefined> {
    try {
      if (!req.userId) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized',
        });
      }

      const { id } = req.params;
      const isSaved = await MarketplaceService.isProductSaved(req.userId, id);

      res.status(200).json({
        success: true,
        data: { isSaved },
      });
    } catch (error) {
      return respondToMarketplaceError(res, error, 'check saved status');
    }
  }
}
