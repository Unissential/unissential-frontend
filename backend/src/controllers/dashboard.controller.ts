import { Response } from 'express';
import { z } from 'zod';
import { AuthRequest } from '@/middleware';
import { DashboardService } from '@/services/dashboard.service';
import { respondToServiceError } from '@/utils/safe-errors';

const savedResourcesQuerySchema = z
  .object({
    type: z.enum(['all', 'lease', 'roommate', 'product']).default('all'),
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(10),
  })
  .strict();

export class DashboardController {
  static async getSummary(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    try {
      const data = await DashboardService.getSummary(req.userId);
      return res.status(200).json({ success: true, data });
    } catch (error) {
      return respondToServiceError(res, error, 'fetch dashboard summary');
    }
  }

  static async getSavedResources(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
    const parsed = savedResourcesQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: 'Invalid saved-resource parameters',
        details: parsed.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }

    try {
      const result = await DashboardService.getSavedResources(
        req.userId,
        parsed.data.type,
        parsed.data.page,
        parsed.data.limit
      );
      return res.status(200).json({
        success: true,
        data: { items: result.data, counts: result.counts },
        pagination: result.pagination,
      });
    } catch (error) {
      return respondToServiceError(res, error, 'fetch dashboard saved resources');
    }
  }
}
