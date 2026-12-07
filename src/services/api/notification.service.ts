import { apiCall, Pagination } from './client';
import { NotificationDTO, NotificationPreferencesDTO } from '@/types/api';

export interface NotificationPage {
  data: NotificationDTO[];
  pagination: Pagination;
}

export const notificationService = {
  async list(
    page = 1,
    limit = 20,
    filter: 'all' | 'unread' = 'all',
    type?: NotificationDTO['type']
  ): Promise<NotificationPage> {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
      filter,
    });
    if (type) params.set('type', type);
    const result = await apiCall<NotificationDTO[], Pagination>(`/notifications?${params}`);
    if (result.success && result.data && result.pagination) {
      return { data: result.data, pagination: result.pagination };
    }
    throw new Error(result.error || 'Failed to load notifications');
  },

  async getUnreadCount(): Promise<number> {
    const result = await apiCall<{ unreadCount: number }>('/notifications/unread-count');
    if (result.success && result.data) return result.data.unreadCount;
    throw new Error(result.error || 'Failed to load notification count');
  },

  async getPreferences(): Promise<NotificationPreferencesDTO> {
    const result = await apiCall<NotificationPreferencesDTO>('/notifications/preferences');
    if (result.success && result.data) return result.data;
    throw new Error(result.error || 'Failed to load notification preferences');
  },

  async updatePreferences(
    preferences: NotificationPreferencesDTO
  ): Promise<NotificationPreferencesDTO> {
    const result = await apiCall<NotificationPreferencesDTO>('/notifications/preferences', {
      method: 'PUT',
      body: JSON.stringify(preferences),
    });
    if (result.success && result.data) return result.data;
    throw new Error(result.error || 'Failed to update notification preferences');
  },

  async markRead(id: string): Promise<NotificationDTO> {
    const result = await apiCall<NotificationDTO>(`/notifications/${encodeURIComponent(id)}/read`, {
      method: 'PATCH',
    });
    if (result.success && result.data) return result.data;
    throw new Error(result.error || 'Failed to mark notification as read');
  },

  async markUnread(id: string): Promise<NotificationDTO> {
    const result = await apiCall<NotificationDTO>(
      `/notifications/${encodeURIComponent(id)}/unread`,
      {
        method: 'PATCH',
      }
    );
    if (result.success && result.data) return result.data;
    throw new Error(result.error || 'Failed to mark notification as unread');
  },

  async markAllRead(): Promise<number> {
    const result = await apiCall<{ updated: number }>('/notifications/read-all', {
      method: 'PATCH',
    });
    if (result.success && result.data) return result.data.updated;
    throw new Error(result.error || 'Failed to mark notifications as read');
  },

  async delete(id: string): Promise<void> {
    const result = await apiCall(`/notifications/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!result.success) throw new Error(result.error || 'Failed to delete notification');
  },
};
