import { Prisma } from '@prisma/client';
import prisma from '@/config/database';
import { NotificationDTO, NotificationPreferencesDTO, NotificationType, MessageDTO } from '@/types';
import { notificationTypeSchema } from '@/validations';

const defaultPreferences: NotificationPreferencesDTO = {
  messages: true,
  tours: true,
  listings: true,
  roommates: true,
  products: true,
};

const notificationSelect = {
  id: true,
  title: true,
  message: true,
  type: true,
  isRead: true,
  href: true,
  createdAt: true,
} satisfies Prisma.NotificationSelect;

type NotificationRecord = Prisma.NotificationGetPayload<{ select: typeof notificationSelect }>;

export class NotificationError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'NotificationError';
  }
}

function notificationDto(notification: NotificationRecord): NotificationDTO {
  const parsedType = notificationTypeSchema.safeParse(notification.type);
  if (!parsedType.success) throw new Error('Unsupported notification type in database');
  return {
    id: notification.id,
    title: notification.title,
    message: notification.message,
    type: parsedType.data,
    isRead: notification.isRead,
    href: notification.href,
    createdAt: notification.createdAt,
  };
}

export interface NotificationDelivery {
  userId: string;
  notification: NotificationDTO;
}

export class NotificationService {
  static async list(
    userId: string,
    page: number,
    limit: number,
    filter: 'all' | 'unread',
    type?: NotificationType
  ): Promise<{
    data: NotificationDTO[];
    pagination: { page: number; limit: number; total: number; pages: number };
  }> {
    const where: Prisma.NotificationWhereInput = {
      userId,
      ...(filter === 'unread' ? { isRead: false } : {}),
      ...(type ? { type } : {}),
    };
    const [notifications, total] = await prisma.$transaction([
      prisma.notification.findMany({
        where,
        select: notificationSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.notification.count({ where }),
    ]);
    return {
      data: notifications.map(notificationDto),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    };
  }

  static async getUnreadCount(userId: string): Promise<number> {
    return prisma.notification.count({ where: { userId, isRead: false } });
  }

  static async getPreferences(userId: string): Promise<NotificationPreferencesDTO> {
    const preferences = await prisma.notificationPreference.findUnique({
      where: { userId },
      select: {
        messages: true,
        tours: true,
        listings: true,
        roommates: true,
        products: true,
      },
    });
    return preferences ?? defaultPreferences;
  }

  static async updatePreferences(
    userId: string,
    preferences: NotificationPreferencesDTO
  ): Promise<NotificationPreferencesDTO> {
    return prisma.notificationPreference.upsert({
      where: { userId },
      create: { userId, ...preferences },
      update: preferences,
      select: {
        messages: true,
        tours: true,
        listings: true,
        roommates: true,
        products: true,
      },
    });
  }

  static async markRead(userId: string, id: string): Promise<NotificationDTO> {
    const notification = await prisma.notification.findFirst({
      where: { id, userId },
      select: notificationSelect,
    });
    if (!notification) throw new NotificationError(404, 'Notification not found');
    if (!notification.isRead) {
      await prisma.notification.updateMany({
        where: { id, userId, isRead: false },
        data: { isRead: true },
      });
    }
    return notificationDto({ ...notification, isRead: true });
  }

  static async markUnread(userId: string, id: string): Promise<NotificationDTO> {
    const updated = await prisma.notification.updateMany({
      where: { id, userId, isRead: true },
      data: { isRead: false },
    });
    const notification = await prisma.notification.findFirst({
      where: { id, userId },
      select: notificationSelect,
    });
    if (!notification) throw new NotificationError(404, 'Notification not found');
    return notificationDto({
      ...notification,
      isRead: updated.count > 0 ? false : notification.isRead,
    });
  }

  static async markAllRead(userId: string): Promise<number> {
    const result = await prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true },
    });
    return result.count;
  }

  static async delete(userId: string, id: string): Promise<void> {
    const result = await prisma.notification.deleteMany({ where: { id, userId } });
    if (result.count !== 1) throw new NotificationError(404, 'Notification not found');
  }

  static async createMessageNotifications(
    transaction: Prisma.TransactionClient,
    conversationId: string,
    message: Pick<MessageDTO, 'id' | 'senderId' | 'senderName' | 'content'>
  ): Promise<NotificationDelivery[]> {
    const recipients = await transaction.conversationParticipant.findMany({
      where: { conversationId, userId: { not: message.senderId } },
      select: { userId: true },
    });
    const deliveries: NotificationDelivery[] = [];

    for (const recipient of recipients) {
      const preferences = await transaction.notificationPreference.findUnique({
        where: { userId: recipient.userId },
        select: { messages: true },
      });
      if (preferences && !preferences.messages) continue;

      const notification = await transaction.notification.upsert({
        where: { eventKey: `message:${message.id}:${recipient.userId}` },
        create: {
          userId: recipient.userId,
          eventKey: `message:${message.id}:${recipient.userId}`,
          title: `New message from ${message.senderName}`,
          message: message.content.slice(0, 240),
          type: 'message',
          href: `/dashboard/messages?conversation=${encodeURIComponent(conversationId)}`,
        },
        update: {},
        select: notificationSelect,
      });
      deliveries.push({ userId: recipient.userId, notification: notificationDto(notification) });
    }
    return deliveries;
  }

  static async createAccountVerification(
    transaction: Prisma.TransactionClient,
    userId: string
  ): Promise<NotificationDTO> {
    const notification = await transaction.notification.upsert({
      where: { eventKey: `account:verified:${userId}` },
      create: {
        userId,
        eventKey: `account:verified:${userId}`,
        title: 'Email verified',
        message: 'Your Unissential account is ready to use.',
        type: 'account',
        href: '/dashboard/settings',
      },
      update: {},
      select: notificationSelect,
    });
    return notificationDto(notification);
  }
}
