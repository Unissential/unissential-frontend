import { Response } from 'express';
import { AuthRequest } from '@/middleware';
import { SavedResource, SavedResourceService } from '@/services/saved-resource.service';
import { getPagination } from '@/utils/pagination';
import { respondToServiceError } from '@/utils/safe-errors';

type SavedResourceHandler = (req: AuthRequest, res: Response) => Promise<Response | void>;

export function savedResourceHandlers(resource: SavedResource): {
  list: SavedResourceHandler;
  save: SavedResourceHandler;
  unsave: SavedResourceHandler;
  isSaved: SavedResourceHandler;
} {
  return {
    async list(req: AuthRequest, res: Response): Promise<Response | void> {
      if (!req.userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
      const pagination = getPagination(req, res, 10);
      if (!pagination) return;
      try {
        const result = await SavedResourceService.list(
          resource,
          req.userId,
          pagination.page,
          pagination.limit
        );
        return res
          .status(200)
          .json({ success: true, data: result.data, pagination: result.pagination });
      } catch (error) {
        return respondToServiceError(res, error, `fetch saved ${resource}s`);
      }
    },
    async save(req: AuthRequest, res: Response): Promise<Response | void> {
      if (!req.userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
      try {
        await SavedResourceService.save(resource, req.userId, req.params.id);
        return res.status(200).json({ success: true, message: 'Saved' });
      } catch (error) {
        return respondToServiceError(res, error, `save ${resource}`);
      }
    },
    async unsave(req: AuthRequest, res: Response): Promise<Response | void> {
      if (!req.userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
      try {
        await SavedResourceService.unsave(resource, req.userId, req.params.id);
        return res.status(200).json({ success: true, message: 'Unsaved' });
      } catch (error) {
        return respondToServiceError(res, error, `unsave ${resource}`);
      }
    },
    async isSaved(req: AuthRequest, res: Response): Promise<Response | void> {
      if (!req.userId) return res.status(401).json({ success: false, error: 'Unauthorized' });
      try {
        const isSaved = await SavedResourceService.isSaved(resource, req.userId, req.params.id);
        return res.status(200).json({ success: true, data: { isSaved } });
      } catch (error) {
        return respondToServiceError(res, error, `check saved ${resource}`);
      }
    },
  };
}
