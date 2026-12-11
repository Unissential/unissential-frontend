import { Server as HttpServer } from 'http';
import { Server, Socket } from 'socket.io';
import { z } from 'zod';
import prisma from '@/config/database';
import { hashAuthToken } from '@/services/auth.service';
import {
  MessagingError,
  MessagingRateLimiter,
  MessagingService,
} from '@/services/messaging.service';
import { NotificationService } from '@/services/notification.service';
import { ConversationDTO, MessageDTO, NotificationDTO } from '@/types';
import { verifyToken } from '@/utils/auth';
import { logSafeError } from '@/utils/safe-errors';
import { sendMessageSchema } from '@/validations';

const userRoom = (userId: string): string => `user:${userId}`;
const sessionRoom = (sessionHash: string): string => `session:${sessionHash}`;
const conversationRoom = (conversationId: string): string => `conversation:${conversationId}`;
const conversationJoinSchema = z.object({ conversationId: z.string().cuid() }).strict();
const messageEventSchema = z
  .object({
    conversationId: z.string().cuid(),
    content: z.string(),
    clientMessageId: z.string().uuid(),
  })
  .strict();
const typingEventSchema = z.object({ conversationId: z.string().cuid() }).strict();

interface AuthenticatedSocket extends Socket {
  data: Socket['data'] & {
    userId: string;
    sessionHash: string;
    typingAt?: number;
    sessionCheckTimer?: NodeJS.Timeout;
  };
}

type Acknowledge = (response: { success: boolean; data?: unknown; error?: string }) => void;
interface SocketSession {
  userId: string;
  sessionHash: string;
}

class SocketAuthenticationError extends Error {
  constructor(readonly reason: 'missing-cookie' | 'invalid-token' | 'invalid-session') {
    super('Authentication required');
  }
}

let socketServer: Server | null = null;
const onlineSockets = new Map<string, Set<string>>();

function parseSessionCookie(cookieHeader?: string): string | null {
  const cookie = cookieHeader
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('unissential_session='));
  if (!cookie) return null;
  try {
    return decodeURIComponent(cookie.slice('unissential_session='.length));
  } catch {
    return null;
  }
}

async function authenticateSocket(socket: Socket): Promise<SocketSession> {
  const token = parseSessionCookie(socket.handshake.headers.cookie);
  if (!token) throw new SocketAuthenticationError('missing-cookie');

  let claims: ReturnType<typeof verifyToken>;
  try {
    claims = verifyToken(token);
  } catch {
    throw new SocketAuthenticationError('invalid-token');
  }
  const sessionHash = hashAuthToken(claims.sessionId);
  const session = await prisma.authSession.findUnique({
    where: { id: sessionHash },
    select: { id: true, userId: true, expiresAt: true, user: { select: { isVerified: true } } },
  });
  if (
    !session ||
    session.userId !== claims.userId ||
    session.expiresAt <= new Date() ||
    !session.user.isVerified
  ) {
    throw new SocketAuthenticationError('invalid-session');
  }
  return { userId: session.userId, sessionHash };
}

async function isSocketSessionValid(socket: AuthenticatedSocket): Promise<boolean> {
  const session = await prisma.authSession.findUnique({
    where: { id: socket.data.sessionHash },
    select: { userId: true, expiresAt: true, user: { select: { isVerified: true } } },
  });
  return (
    !!session &&
    session.userId === socket.data.userId &&
    session.expiresAt > new Date() &&
    session.user.isVerified
  );
}

function acknowledgeError(ack: Acknowledge | undefined, error: unknown): void {
  if (!ack) return;
  ack({
    success: false,
    error: error instanceof MessagingError ? error.message : 'Unable to process messaging request',
  });
}

function addOnlineSocket(userId: string, socketId: string): boolean {
  const sockets = onlineSockets.get(userId) ?? new Set<string>();
  const wasOffline = sockets.size === 0;
  sockets.add(socketId);
  onlineSockets.set(userId, sockets);
  return wasOffline;
}

function removeOnlineSocket(userId: string, socketId: string): boolean {
  const sockets = onlineSockets.get(userId);
  if (!sockets) return false;
  sockets.delete(socketId);
  if (sockets.size > 0) return false;
  onlineSockets.delete(userId);
  return true;
}

async function emitPresence(userId: string, isOnline: boolean): Promise<void> {
  if (!socketServer) return;
  try {
    const memberships = await prisma.conversationParticipant.findMany({
      where: { userId },
      select: { conversationId: true },
    });
    for (const membership of memberships) {
      socketServer.to(conversationRoom(membership.conversationId)).emit('presence:update', {
        userId,
        isOnline,
      });
    }
  } catch (error) {
    logSafeError('messaging presence update', error);
  }
}

export function attachMessagingRealtime(httpServer: HttpServer, clientUrl: string): Server {
  if (socketServer) return socketServer;
  const io = new Server(httpServer, {
    path: '/api/socket.io',
    cors: { origin: clientUrl, credentials: true },
    transports: ['websocket', 'polling'],
    allowRequest: (request, callback): void => {
      callback(null, request.headers.origin === clientUrl);
    },
  });

  io.use((socket, next) => {
    authenticateSocket(socket)
      .then(({ userId, sessionHash }) => {
        const authenticatedSocket = socket as AuthenticatedSocket;
        authenticatedSocket.data.userId = userId;
        authenticatedSocket.data.sessionHash = sessionHash;
        next();
      })
      .catch((error: unknown) => {
        const reason =
          error instanceof SocketAuthenticationError ? error.reason : 'verification-error';
        logSafeError(`messaging socket authentication (${reason})`, error);
        next(new Error('Authentication required'));
      });
  });

  io.on('connection', (rawSocket) => {
    const socket = rawSocket as AuthenticatedSocket;
    socket.use((_packet, next) => {
      isSocketSessionValid(socket)
        .then((valid) => {
          if (valid) return next();
          socket.disconnect(true);
          return next(new Error('Session expired'));
        })
        .catch((error: unknown) => {
          logSafeError('messaging socket session check', error);
          socket.disconnect(true);
          next(new Error('Session validation failed'));
        });
    });
  });

  io.on('connection', (rawSocket) => {
    const socket = rawSocket as AuthenticatedSocket;
    const userId = socket.data.userId;
    socket.join(userRoom(userId));
    socket.join(sessionRoom(socket.data.sessionHash));
    socket.data.sessionCheckTimer = setInterval(() => {
      isSocketSessionValid(socket)
        .then((valid) => {
          if (!valid) socket.disconnect(true);
        })
        .catch((error: unknown) => {
          logSafeError('messaging socket session check', error);
          socket.disconnect(true);
        });
    }, 60_000);
    if (addOnlineSocket(userId, socket.id)) {
      void emitPresence(userId, true);
    }

    socket.on('conversation:join', async (payload: unknown, ack?: Acknowledge) => {
      try {
        MessagingRateLimiter.consume(`join:${userId}`, 30, 60_000);
        const parsed = conversationJoinSchema.parse(payload);
        const conversation = await MessagingService.getConversation(userId, parsed.conversationId);
        await socket.join(conversationRoom(parsed.conversationId));
        const onlineUserIds = await MessagingService.getOnlinePresence(
          parsed.conversationId,
          Array.from(onlineSockets.keys())
        );
        socket.emit('presence:snapshot', {
          conversationId: parsed.conversationId,
          onlineUserIds,
        });
        ack?.({ success: true, data: { conversationId: conversation.id } });
      } catch (error) {
        acknowledgeError(ack, error);
      }
    });

    socket.on('conversation:leave', async (payload: unknown, ack?: Acknowledge) => {
      try {
        MessagingRateLimiter.consume(`leave:${userId}`, 60, 60_000);
        const parsed = conversationJoinSchema.safeParse(payload);
        if (!parsed.success) throw new MessagingError(400, 'Invalid conversation ID');
        await socket.leave(conversationRoom(parsed.data.conversationId));
        ack?.({ success: true });
      } catch (error) {
        acknowledgeError(ack, error);
      }
    });

    socket.on('message:send', async (payload: unknown, ack?: Acknowledge) => {
      try {
        const parsedEvent = messageEventSchema.parse(payload);
        const parsedMessage = sendMessageSchema.parse({
          content: parsedEvent.content,
          clientMessageId: parsedEvent.clientMessageId,
        });
        MessagingRateLimiter.consume(`message:${userId}`, 30, 60_000);
        const result = await MessagingService.sendMessage(
          userId,
          parsedEvent.conversationId,
          parsedMessage.content,
          parsedMessage.clientMessageId
        );
        ack?.({ success: true, data: result.message });
        if (result.created) {
          await broadcastNewMessage(parsedEvent.conversationId, result.message);
          await Promise.all(
            result.notificationDeliveries.map((delivery) =>
              broadcastNewNotification(delivery.userId, delivery.notification)
            )
          );
        }
      } catch (error) {
        acknowledgeError(ack, error);
      }
    });

    const handleRead = async (payload: unknown, ack?: Acknowledge): Promise<void> => {
      try {
        MessagingRateLimiter.consume(`read:${userId}`, 60, 60_000);
        const parsed = conversationJoinSchema.parse(payload);
        const result = await MessagingService.markRead(userId, parsed.conversationId);
        broadcastConversationRead(
          userId,
          parsed.conversationId,
          result.lastReadAt,
          result.unreadCount
        );
        ack?.({ success: true, data: result });
      } catch (error) {
        acknowledgeError(ack, error);
      }
    };
    socket.on('message:read', handleRead);
    socket.on('conversation:read', handleRead);

    const handleTyping = async (
      payload: unknown,
      isTyping: boolean,
      ack?: Acknowledge
    ): Promise<void> => {
      try {
        MessagingRateLimiter.consume(`typing:${userId}`, 120, 60_000);
        const parsed = typingEventSchema.parse(payload);
        const now = Date.now();
        if (isTyping && socket.data.typingAt && now - socket.data.typingAt < 400) {
          ack?.({ success: true });
          return;
        }
        socket.data.typingAt = now;
        await MessagingService.getConversation(userId, parsed.conversationId);
        socket.to(conversationRoom(parsed.conversationId)).emit('typing:update', {
          conversationId: parsed.conversationId,
          userId,
          isTyping,
        });
        ack?.({ success: true });
      } catch (error) {
        acknowledgeError(ack, error);
      }
    };
    socket.on('typing:start', (payload: unknown, ack?: Acknowledge) => {
      void handleTyping(payload, true, ack);
    });
    socket.on('typing:stop', (payload: unknown, ack?: Acknowledge) => {
      void handleTyping(payload, false, ack);
    });

    socket.on('disconnect', () => {
      if (socket.data.sessionCheckTimer) clearInterval(socket.data.sessionCheckTimer);
      if (removeOnlineSocket(userId, socket.id)) void emitPresence(userId, false);
    });
  });

  socketServer = io;
  return io;
}

export function getMessagingRealtime(): Server | null {
  return socketServer;
}

export function disconnectSessionSockets(sessionHash: string): void {
  socketServer?.in(sessionRoom(sessionHash)).disconnectSockets(true);
}

export async function broadcastNewMessage(
  conversationId: string,
  message: MessageDTO
): Promise<void> {
  if (!socketServer) return;
  try {
    const participantIds = await MessagingService.getConversationParticipantIds(conversationId);
    socketServer.to(conversationRoom(conversationId)).emit('message:new', message);
    socketServer.to(participantIds.map(userRoom)).emit('conversation:updated', {
      conversationId,
      lastMessage: message,
      updatedAt: message.createdAt,
    });
  } catch (error) {
    logSafeError('message realtime broadcast', error);
  }
}

export async function broadcastNewNotification(
  userId: string,
  notification: NotificationDTO
): Promise<void> {
  if (!socketServer) return;
  try {
    const unreadCount = await NotificationService.getUnreadCount(userId);
    socketServer.to(userRoom(userId)).emit('notification:new', { notification, unreadCount });
    socketServer.to(userRoom(userId)).emit('notification:count', { unreadCount });
  } catch (error) {
    logSafeError('notification realtime broadcast', error);
  }
}

export async function broadcastNotificationRead(userId: string, id?: string): Promise<void> {
  if (!socketServer) return;
  try {
    const unreadCount = await NotificationService.getUnreadCount(userId);
    socketServer.to(userRoom(userId)).emit('notification:read', { id });
    socketServer.to(userRoom(userId)).emit('notification:count', { unreadCount });
  } catch (error) {
    logSafeError('notification read broadcast', error);
  }
}

export async function broadcastNotificationUnread(
  userId: string,
  notification: NotificationDTO
): Promise<void> {
  if (!socketServer) return;
  try {
    const unreadCount = await NotificationService.getUnreadCount(userId);
    socketServer.to(userRoom(userId)).emit('notification:unread', { notification });
    socketServer.to(userRoom(userId)).emit('notification:count', { unreadCount });
  } catch (error) {
    logSafeError('notification unread broadcast', error);
  }
}

export async function broadcastNotificationDeleted(userId: string, id: string): Promise<void> {
  if (!socketServer) return;
  try {
    const unreadCount = await NotificationService.getUnreadCount(userId);
    socketServer.to(userRoom(userId)).emit('notification:deleted', { id });
    socketServer.to(userRoom(userId)).emit('notification:count', { unreadCount });
  } catch (error) {
    logSafeError('notification deletion broadcast', error);
  }
}

export function broadcastConversationCreated(conversation: ConversationDTO): void {
  if (!socketServer) return;
  socketServer
    .to(conversation.participants.map((participant) => userRoom(participant.id)))
    .emit('conversation:created', conversation);
}

export function broadcastConversationRead(
  userId: string,
  conversationId: string,
  lastReadAt: Date,
  unreadCount: number
): void {
  if (!socketServer) return;
  socketServer.to(conversationRoom(conversationId)).emit('message:read', {
    conversationId,
    userId,
    lastReadAt,
  });
  socketServer.to(userRoom(userId)).emit('unread-count', { unreadCount });
}

export function resetMessagingRealtime(): void {
  if (socketServer) {
    socketServer.close();
    socketServer = null;
    onlineSockets.clear();
  }
}
