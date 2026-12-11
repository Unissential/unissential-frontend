import { Prisma } from '@prisma/client';
import prisma from '@/config/database';
import {
  ConversationContextDTO,
  ConversationContextType,
  ConversationDTO,
  MessageDTO,
} from '@/types';
import { NotificationDelivery, NotificationService } from '@/services/notification.service';

const userSelect = {
  id: true,
  name: true,
  isVerified: true,
  profilePicture: true,
} as const;

const conversationInclude = {
  participants: {
    include: { user: { select: userSelect } },
  },
  messages: {
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
    include: { sender: { select: userSelect } },
  },
} satisfies Prisma.ConversationInclude;

type ConversationWithRelations = Prisma.ConversationGetPayload<{
  include: typeof conversationInclude;
}>;

type MessageWithSender = Prisma.MessageGetPayload<{
  include: { sender: { select: typeof userSelect } };
}>;

export class MessagingError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'MessagingError';
  }
}

export class MessagingRateLimiter {
  private static readonly hits = new Map<string, number[]>();

  static consume(key: string, limit: number, windowMs: number): void {
    const now = Date.now();
    const recent = (this.hits.get(key) ?? []).filter((time) => now - time < windowMs);
    if (recent.length >= limit) {
      this.hits.set(key, recent);
      throw new MessagingError(429, 'Messaging rate limit exceeded');
    }
    recent.push(now);
    this.hits.set(key, recent);
  }
}

function messageDto(message: MessageWithSender): MessageDTO {
  return {
    id: message.id,
    clientMessageId: message.clientMessageId,
    content: message.content,
    senderId: message.senderId,
    senderName: message.sender.name,
    senderProfilePicture: message.sender.profilePicture,
    conversationId: message.conversationId,
    createdAt: message.createdAt,
  };
}

function conversationContext(
  conversation: Pick<ConversationWithRelations, 'contextType' | 'contextId' | 'contextTitle'>
): ConversationContextDTO | null {
  if (!conversation.contextType || !conversation.contextId) return null;
  return {
    type: conversation.contextType as ConversationContextType,
    resourceId: conversation.contextId,
    title: conversation.contextTitle || 'Related listing',
  };
}

function conversationDto(
  conversation: ConversationWithRelations,
  unreadCount: number
): ConversationDTO {
  const latest = conversation.messages[0];
  return {
    id: conversation.id,
    participants: conversation.participants.map((participant) => ({
      ...participant.user,
      lastReadAt: participant.lastReadAt,
    })),
    context: conversationContext(conversation),
    lastMessage: latest ? messageDto(latest) : null,
    unreadCount,
    updatedAt: conversation.updatedAt,
  };
}

function dedupeKey(
  firstUserId: string,
  secondUserId: string,
  contextType?: ConversationContextType,
  resourceId?: string
): string {
  const [userA, userB] = [firstUserId, secondUserId].sort();
  return `${userA}:${userB}:${contextType ?? ''}:${resourceId ?? ''}`;
}

interface ConversationTarget {
  recipientId: string;
  contextType: ConversationContextType | null;
  contextId: string | null;
  contextTitle: string | null;
}

interface ConversationListResult {
  data: ConversationDTO[];
  pagination: { page: number; limit: number; total: number; pages: number };
}

interface MessageListResult {
  data: MessageDTO[];
  pagination: { limit: number; hasMore: boolean; nextCursor: string | null };
}

async function getContextTarget(
  contextType: ConversationContextType,
  resourceId: string
): Promise<ConversationTarget> {
  if (contextType === 'marketplace') {
    const product = await prisma.marketplaceProduct.findUnique({
      where: { id: resourceId },
      select: {
        id: true,
        title: true,
        sellerId: true,
        isAvailable: true,
        seller: { select: { isVerified: true } },
      },
    });
    if (!product) throw new MessagingError(404, 'Marketplace listing not found');
    if (!product.isAvailable)
      throw new MessagingError(409, 'This marketplace listing is no longer available');
    if (!product.seller.isVerified) throw new MessagingError(404, 'Marketplace listing not found');
    return {
      recipientId: product.sellerId,
      contextType,
      contextId: product.id,
      contextTitle: product.title,
    };
  }

  if (contextType === 'listing') {
    const listing = await prisma.listing.findUnique({
      where: { id: resourceId },
      select: {
        id: true,
        title: true,
        ownerId: true,
        isAvailable: true,
        owner: { select: { isVerified: true } },
      },
    });
    if (!listing) throw new MessagingError(404, 'Property listing not found');
    if (!listing.isAvailable)
      throw new MessagingError(409, 'This property listing is no longer available');
    if (!listing.owner.isVerified) throw new MessagingError(404, 'Property listing not found');
    return {
      recipientId: listing.ownerId,
      contextType,
      contextId: listing.id,
      contextTitle: listing.title,
    };
  }

  const profile = await prisma.roommateProfile.findUnique({
    where: { id: resourceId },
    select: { id: true, userId: true, user: { select: { isVerified: true } } },
  });
  if (!profile || !profile.user.isVerified)
    throw new MessagingError(404, 'Roommate profile not found');
  return {
    recipientId: profile.userId,
    contextType,
    contextId: profile.id,
    contextTitle: 'Roommate profile',
  };
}

async function unreadCountsByConversation(
  userId: string,
  conversationIds: string[]
): Promise<Map<string, number>> {
  if (conversationIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<Array<{ conversationId: string; unreadCount: bigint }>>`
    SELECT message."conversationId", COUNT(*)::bigint AS "unreadCount"
    FROM "Message" AS message
    INNER JOIN "ConversationParticipant" AS participant
      ON participant."conversationId" = message."conversationId"
    WHERE participant."userId" = ${userId}
      AND message."senderId" <> ${userId}
      AND (participant."lastReadAt" IS NULL OR message."createdAt" > participant."lastReadAt")
      AND message."conversationId" IN (${Prisma.join(conversationIds)})
    GROUP BY message."conversationId"
  `;
  return new Map(rows.map((row) => [row.conversationId, Number(row.unreadCount)]));
}

export class MessagingService {
  static async listConversations(
    userId: string,
    page: number,
    limit: number,
    search?: string
  ): Promise<ConversationListResult> {
    const where: Prisma.ConversationWhereInput = {
      participants: { some: { userId } },
    };
    if (search) {
      where.AND = [
        {
          OR: [
            { contextTitle: { contains: search, mode: 'insensitive' } },
            {
              participants: {
                some: {
                  userId: { not: userId },
                  user: { is: { name: { contains: search, mode: 'insensitive' } } },
                },
              },
            },
          ],
        },
      ];
    }

    const [conversations, total] = await prisma.$transaction([
      prisma.conversation.findMany({
        where,
        include: conversationInclude,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.conversation.count({ where }),
    ]);
    const unreadCounts = await unreadCountsByConversation(
      userId,
      conversations.map((conversation) => conversation.id)
    );
    return {
      data: conversations.map((conversation) =>
        conversationDto(conversation, unreadCounts.get(conversation.id) ?? 0)
      ),
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    };
  }

  static async createConversation(
    userId: string,
    input: {
      recipientId?: string;
      contextType?: ConversationContextType;
      resourceId?: string;
    }
  ): Promise<{ conversation: ConversationDTO; created: boolean }> {
    const target =
      input.contextType && input.resourceId
        ? await getContextTarget(input.contextType, input.resourceId)
        : await this.getDirectTarget(input.recipientId);

    if (target.recipientId === userId) {
      throw new MessagingError(400, 'You cannot message yourself');
    }

    const key = dedupeKey(
      userId,
      target.recipientId,
      target.contextType ?? undefined,
      target.contextId ?? undefined
    );
    const existing = await prisma.conversation.findUnique({
      where: { dedupeKey: key },
      include: conversationInclude,
    });
    if (existing) {
      const unreadCounts = await unreadCountsByConversation(userId, [existing.id]);
      return {
        conversation: conversationDto(existing, unreadCounts.get(existing.id) ?? 0),
        created: false,
      };
    }

    try {
      const conversation = await prisma.conversation.create({
        data: {
          dedupeKey: key,
          contextType: target.contextType,
          contextId: target.contextId,
          contextTitle: target.contextTitle,
          participants: {
            create: [{ userId }, { userId: target.recipientId }],
          },
        },
        include: conversationInclude,
      });
      return { conversation: conversationDto(conversation, 0), created: true };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const concurrent = await prisma.conversation.findUnique({
          where: { dedupeKey: key },
          include: conversationInclude,
        });
        if (concurrent) {
          const unreadCounts = await unreadCountsByConversation(userId, [concurrent.id]);
          return {
            conversation: conversationDto(concurrent, unreadCounts.get(concurrent.id) ?? 0),
            created: false,
          };
        }
      }
      throw error;
    }
  }

  private static async getDirectTarget(recipientId?: string): Promise<ConversationTarget> {
    if (!recipientId) throw new MessagingError(400, 'A recipient is required');
    const recipient = await prisma.user.findFirst({
      where: { id: recipientId, isVerified: true },
      select: { id: true },
    });
    if (!recipient) throw new MessagingError(404, 'Recipient not found');
    return {
      recipientId: recipient.id,
      contextType: null,
      contextId: null,
      contextTitle: null,
    };
  }

  static async getConversation(userId: string, conversationId: string): Promise<ConversationDTO> {
    const conversation = await prisma.conversation.findFirst({
      where: {
        id: conversationId,
        participants: { some: { userId } },
      },
      include: conversationInclude,
    });
    if (!conversation) throw new MessagingError(404, 'Conversation not found');
    const unreadCounts = await unreadCountsByConversation(userId, [conversationId]);
    return conversationDto(conversation, unreadCounts.get(conversationId) ?? 0);
  }

  static async getMessages(
    userId: string,
    conversationId: string,
    before: string | undefined,
    limit: number
  ): Promise<MessageListResult> {
    const membership = await prisma.conversationParticipant.findUnique({
      where: { userId_conversationId: { userId, conversationId } },
      select: { id: true },
    });
    if (!membership) throw new MessagingError(404, 'Conversation not found');

    const rows = await prisma.message.findMany({
      where: { conversationId },
      ...(before ? { cursor: { id: before }, skip: 1 } : {}),
      take: limit + 1,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: { sender: { select: userSelect } },
    });
    const hasMore = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    const nextCursor = hasMore ? (pageRows[pageRows.length - 1]?.id ?? null) : null;
    return {
      data: pageRows.reverse().map(messageDto),
      pagination: { limit, hasMore, nextCursor },
    };
  }

  static async sendMessage(
    userId: string,
    conversationId: string,
    content: string,
    clientMessageId: string
  ): Promise<{
    message: MessageDTO;
    created: boolean;
    notificationDeliveries: NotificationDelivery[];
  }> {
    const normalizedContent = content.trim();
    if (!normalizedContent) throw new MessagingError(400, 'Message content is required');
    if (normalizedContent.length > 5000) throw new MessagingError(400, 'Message is too long');

    const membership = await prisma.conversationParticipant.findUnique({
      where: { userId_conversationId: { userId, conversationId } },
      select: { id: true },
    });
    if (!membership) throw new MessagingError(404, 'Conversation not found');

    const uniqueWhere = {
      conversationId_senderId_clientMessageId: {
        conversationId,
        senderId: userId,
        clientMessageId,
      },
    };
    const existing = await prisma.message.findUnique({
      where: uniqueWhere,
      include: { sender: { select: userSelect } },
    });
    if (existing) {
      if (existing.content !== normalizedContent) {
        throw new MessagingError(409, 'Message identifier has already been used');
      }
      return { message: messageDto(existing), created: false, notificationDeliveries: [] };
    }

    try {
      const message = await prisma.$transaction(async (transaction) => {
        const created = await transaction.message.create({
          data: { conversationId, senderId: userId, content: normalizedContent, clientMessageId },
          include: { sender: { select: userSelect } },
        });
        await transaction.conversation.update({
          where: { id: conversationId },
          data: { updatedAt: created.createdAt },
        });
        const dto = messageDto(created);
        const notificationDeliveries = await NotificationService.createMessageNotifications(
          transaction,
          conversationId,
          dto
        );
        return { message: created, notificationDeliveries };
      });
      return {
        message: messageDto(message.message),
        created: true,
        notificationDeliveries: message.notificationDeliveries,
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const concurrent = await prisma.message.findUnique({
          where: uniqueWhere,
          include: { sender: { select: userSelect } },
        });
        if (concurrent) {
          if (concurrent.content !== normalizedContent) {
            throw new MessagingError(409, 'Message identifier has already been used');
          }
          return { message: messageDto(concurrent), created: false, notificationDeliveries: [] };
        }
      }
      throw error;
    }
  }

  static async markRead(
    userId: string,
    conversationId: string
  ): Promise<{ lastReadAt: Date; unreadCount: number }> {
    const participant = await prisma.conversationParticipant.findUnique({
      where: { userId_conversationId: { userId, conversationId } },
      select: { id: true },
    });
    if (!participant) throw new MessagingError(404, 'Conversation not found');
    const lastReadAt = new Date();
    await prisma.conversationParticipant.update({
      where: { id: participant.id },
      data: { lastReadAt },
    });
    return { lastReadAt, unreadCount: await this.getUnreadCount(userId) };
  }

  static async getUnreadCount(userId: string): Promise<number> {
    const [row] = await prisma.$queryRaw<Array<{ unreadCount: bigint }>>`
      SELECT COUNT(*)::bigint AS "unreadCount"
      FROM "Message" AS message
      INNER JOIN "ConversationParticipant" AS participant
        ON participant."conversationId" = message."conversationId"
      WHERE participant."userId" = ${userId}
        AND message."senderId" <> ${userId}
        AND (participant."lastReadAt" IS NULL OR message."createdAt" > participant."lastReadAt")
    `;
    return Number(row?.unreadCount ?? 0n);
  }

  static async getConversationParticipantIds(conversationId: string): Promise<string[]> {
    const participants = await prisma.conversationParticipant.findMany({
      where: { conversationId },
      select: { userId: true },
    });
    return participants.map((participant) => participant.userId);
  }

  static async getOnlinePresence(
    conversationId: string,
    onlineUserIds: string[]
  ): Promise<string[]> {
    const participants = await this.getConversationParticipantIds(conversationId);
    return onlineUserIds.filter((userId) => participants.includes(userId));
  }
}
