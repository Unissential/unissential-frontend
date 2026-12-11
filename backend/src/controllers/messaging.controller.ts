import { Response } from 'express';
import { AuthRequest } from '@/middleware';
import {
  conversationIdParamsSchema,
  conversationListQuerySchema,
  conversationMessagesQuerySchema,
  createConversationSchema,
  sendMessageSchema,
} from '@/validations';
import {
  MessagingError,
  MessagingRateLimiter,
  MessagingService,
} from '@/services/messaging.service';
import {
  broadcastConversationRead,
  broadcastConversationCreated,
  broadcastNewNotification,
  broadcastNewMessage,
} from '@/services/messaging.realtime';
import { respondToServiceError } from '@/utils/safe-errors';

function respondError(res: Response, error: unknown, action: string): void {
  if (error instanceof MessagingError) {
    res.status(error.status).json({ success: false, error: error.message });
    return;
  }
  respondToServiceError(res, error, action);
}

export class MessagingController {
  static async listConversations(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    const parsed = conversationListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: 'Invalid conversation parameters',
        details: parsed.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }

    try {
      res.setHeader('Cache-Control', 'no-store');
      const result = await MessagingService.listConversations(
        req.userId,
        parsed.data.page,
        parsed.data.limit,
        parsed.data.search
      );
      return res.status(200).json({ success: true, ...result });
    } catch (error) {
      return respondError(res, error, 'fetch conversations');
    }
  }

  static async createConversation(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    const parsed = createConversationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: 'Invalid conversation details',
        details: parsed.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }

    try {
      MessagingRateLimiter.consume(`conversation:${req.userId}`, 10, 60_000);
      res.setHeader('Cache-Control', 'no-store');
      const result = await MessagingService.createConversation(req.userId, parsed.data);
      if (result.created) broadcastConversationCreated(result.conversation);
      return res
        .status(result.created ? 201 : 200)
        .json({ success: true, data: result.conversation });
    } catch (error) {
      return respondError(res, error, 'create conversation');
    }
  }

  static async getConversation(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    const parsed = conversationIdParamsSchema.safeParse(req.params);
    if (!parsed.success)
      return res.status(400).json({ success: false, error: 'Invalid conversation ID' });

    try {
      res.setHeader('Cache-Control', 'no-store');
      const conversation = await MessagingService.getConversation(req.userId, parsed.data.id);
      return res.status(200).json({ success: true, data: conversation });
    } catch (error) {
      return respondError(res, error, 'fetch conversation');
    }
  }

  static async getMessages(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    const params = conversationIdParamsSchema.safeParse(req.params);
    if (!params.success)
      return res.status(400).json({ success: false, error: 'Invalid conversation ID' });
    const query = conversationMessagesQuerySchema.safeParse(req.query);
    if (!query.success) {
      return res.status(400).json({
        success: false,
        error: 'Invalid message pagination parameters',
        details: query.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }

    try {
      res.setHeader('Cache-Control', 'no-store');
      const result = await MessagingService.getMessages(
        req.userId,
        params.data.id,
        query.data.before,
        query.data.limit
      );
      return res.status(200).json({ success: true, ...result });
    } catch (error) {
      return respondError(res, error, 'fetch conversation messages');
    }
  }

  static async sendMessage(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    const params = conversationIdParamsSchema.safeParse(req.params);
    if (!params.success)
      return res.status(400).json({ success: false, error: 'Invalid conversation ID' });
    const body = sendMessageSchema.safeParse(req.body);
    if (!body.success) {
      return res.status(400).json({
        success: false,
        error: 'Invalid message',
        details: body.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }

    try {
      MessagingRateLimiter.consume(`message:${req.userId}`, 30, 60_000);
      res.setHeader('Cache-Control', 'no-store');
      const result = await MessagingService.sendMessage(
        req.userId,
        params.data.id,
        body.data.content,
        body.data.clientMessageId
      );
      if (result.created) {
        await broadcastNewMessage(params.data.id, result.message);
        await Promise.all(
          result.notificationDeliveries.map((delivery) =>
            broadcastNewNotification(delivery.userId, delivery.notification)
          )
        );
      }
      return res.status(result.created ? 201 : 200).json({ success: true, data: result.message });
    } catch (error) {
      return respondError(res, error, 'send message');
    }
  }

  static async markRead(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    const parsed = conversationIdParamsSchema.safeParse(req.params);
    if (!parsed.success)
      return res.status(400).json({ success: false, error: 'Invalid conversation ID' });

    try {
      res.setHeader('Cache-Control', 'no-store');
      const result = await MessagingService.markRead(req.userId, parsed.data.id);
      broadcastConversationRead(req.userId, parsed.data.id, result.lastReadAt, result.unreadCount);
      return res.status(200).json({ success: true, data: result });
    } catch (error) {
      return respondError(res, error, 'mark conversation read');
    }
  }

  static async getUnreadCount(req: AuthRequest, res: Response): Promise<Response | void> {
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    try {
      res.setHeader('Cache-Control', 'no-store');
      const unreadCount = await MessagingService.getUnreadCount(req.userId);
      return res.status(200).json({ success: true, data: { unreadCount } });
    } catch (error) {
      return respondError(res, error, 'fetch unread message count');
    }
  }
}
