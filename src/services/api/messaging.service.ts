import { API_ENDPOINTS } from '@/config/api-endpoints';
import { ConversationDTO, MessageDTO } from '@/types/api';
import { apiCall, Pagination } from './client';

export interface MessagePagination {
  limit: number;
  hasMore: boolean;
  nextCursor: string | null;
}

export interface ConversationPage {
  data: ConversationDTO[];
  pagination: Pagination;
}

export interface MessagePage {
  data: MessageDTO[];
  pagination: MessagePagination;
}

export type NewConversationInput =
  | { recipientId: string }
  | { contextType: 'marketplace' | 'listing' | 'roommate'; resourceId: string };

export const messagingService = {
  async listConversations(page = 1, limit = 30, search?: string): Promise<ConversationPage> {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (search?.trim()) params.set('search', search.trim());
    const result = await apiCall<ConversationDTO[]>(`${API_ENDPOINTS.chat.conversations}?${params}`);
    if (result.success && Array.isArray(result.data) && result.pagination) {
      return { data: result.data, pagination: result.pagination };
    }
    throw new Error(result.error || 'Failed to load conversations');
  },

  async createConversation(input: NewConversationInput): Promise<ConversationDTO> {
    const result = await apiCall<ConversationDTO>(API_ENDPOINTS.chat.createConversation, {
      method: 'POST',
      body: JSON.stringify(input),
    });
    if (result.success && result.data) return result.data;
    throw new Error(result.error || 'Failed to start conversation');
  },

  async getConversation(conversationId: string): Promise<ConversationDTO> {
    const result = await apiCall<ConversationDTO>(
      API_ENDPOINTS.chat.conversation(encodeURIComponent(conversationId))
    );
    if (result.success && result.data) return result.data;
    throw new Error(result.error || 'Failed to load conversation');
  },

  async getMessages(
    conversationId: string,
    before?: string,
    limit = 30
  ): Promise<MessagePage> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (before) params.set('before', before);
    const result = await apiCall<MessageDTO[], MessagePagination>(
      `${API_ENDPOINTS.chat.messages(encodeURIComponent(conversationId))}?${params}`
    );
    if (result.success && Array.isArray(result.data) && result.pagination) {
      return { data: result.data, pagination: result.pagination };
    }
    throw new Error(result.error || 'Failed to load messages');
  },

  async sendMessage(
    conversationId: string,
    content: string,
    clientMessageId: string
  ): Promise<MessageDTO> {
    const result = await apiCall<MessageDTO>(
      API_ENDPOINTS.chat.sendMessage(encodeURIComponent(conversationId)),
      {
        method: 'POST',
        body: JSON.stringify({ content, clientMessageId }),
      }
    );
    if (result.success && result.data) return result.data;
    throw new Error(result.error || 'Failed to send message');
  },

  async markRead(conversationId: string): Promise<{ lastReadAt: string; unreadCount: number }> {
    const result = await apiCall<{ lastReadAt: string; unreadCount: number }>(
      API_ENDPOINTS.chat.markRead(encodeURIComponent(conversationId)),
      { method: 'PATCH' }
    );
    if (result.success && result.data) return result.data;
    throw new Error(result.error || 'Failed to mark conversation as read');
  },

  async getUnreadCount(): Promise<number> {
    const result = await apiCall<{ unreadCount: number }>(API_ENDPOINTS.chat.unreadCount);
    if (result.success && result.data) return result.data.unreadCount;
    throw new Error(result.error || 'Failed to load unread message count');
  },
};
