import { Response } from 'express';
import { AuthRequest } from '@/middleware';
import {
  notificationIdParamsSchema,
  notificationListQuerySchema,
  notificationPreferencesSchema,
} from '@/validations';
import { NotificationError, NotificationService } from '@/services/notification.service';
import {
  broadcastNotificationUnread,
  broadcastNotificationDeleted,
  broadcastNotificationRead,
} from '@/services/messaging.realtime';
import { respondToServiceError } from '@/utils/safe-errors';

function respondError(res: Response, error: unknown, operation: string): void {
  if (error instanceof NotificationError) {
    res.status(error.status).json({ success: false, error: error.message });
    return;
  }
  respondToServiceError(res, error, operation);
}

function noStore(res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
}

export class NotificationController {
  static async list(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    const parsed = notificationListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: 'Invalid notification parameters',
        details: parsed.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }
    try {
      noStore(res);
      return res.status(200).json({
        success: true,
        ...(await NotificationService.list(
          req.userId,
          parsed.data.page,
          parsed.data.limit,
          parsed.data.filter,
          parsed.data.type
        )),
      });
    } catch (error) {
      return respondError(res, error, 'fetch notifications');
    }
  }

  static async unreadCount(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    try {
      noStore(res);
      return res.status(200).json({
        success: true,
        data: { unreadCount: await NotificationService.getUnreadCount(req.userId) },
      });
    } catch (error) {
      return respondError(res, error, 'fetch notification unread count');
    }
  }

  static async preferences(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    try {
      noStore(res);
      return res.status(200).json({
        success: true,
        data: await NotificationService.getPreferences(req.userId),
      });
    } catch (error) {
      return respondError(res, error, 'fetch notification preferences');
    }
  }

  static async updatePreferences(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    const parsed = notificationPreferencesSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: 'Invalid notification preferences',
        details: parsed.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }
    try {
      noStore(res);
      return res.status(200).json({
        success: true,
        data: await NotificationService.updatePreferences(req.userId, parsed.data),
      });
    } catch (error) {
      return respondError(res, error, 'update notification preferences');
    }
  }

  static async markRead(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    const parsed = notificationIdParamsSchema.safeParse(req.params);
    if (!parsed.success)
      return res.status(400).json({ success: false, error: 'Invalid notification ID' });
    try {
      noStore(res);
      const notification = await NotificationService.markRead(req.userId, parsed.data.id);
      await broadcastNotificationRead(req.userId, notification.id);
      return res.status(200).json({ success: true, data: notification });
    } catch (error) {
      return respondError(res, error, 'mark notification read');
    }
  }

  static async markAllRead(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    try {
      noStore(res);
      const updated = await NotificationService.markAllRead(req.userId);
      await broadcastNotificationRead(req.userId);
      return res.status(200).json({ success: true, data: { updated } });
    } catch (error) {
      return respondError(res, error, 'mark all notifications read');
    }
  }

  static async markUnread(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    const parsed = notificationIdParamsSchema.safeParse(req.params);
    if (!parsed.success)
      return res.status(400).json({ success: false, error: 'Invalid notification ID' });
    try {
      noStore(res);
      const notification = await NotificationService.markUnread(req.userId, parsed.data.id);
      await broadcastNotificationUnread(req.userId, notification);
      return res.status(200).json({ success: true, data: notification });
    } catch (error) {
      return respondError(res, error, 'mark notification unread');
    }
  }

  static async delete(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    const parsed = notificationIdParamsSchema.safeParse(req.params);
    if (!parsed.success)
      return res.status(400).json({ success: false, error: 'Invalid notification ID' });
    try {
      noStore(res);
      await NotificationService.delete(req.userId, parsed.data.id);
      await broadcastNotificationDeleted(req.userId, parsed.data.id);
      return res.status(200).json({ success: true });
    } catch (error) {
      return respondError(res, error, 'delete notification');
    }
  }
}
