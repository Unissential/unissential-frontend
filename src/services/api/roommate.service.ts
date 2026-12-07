/**
 * Roommate API client for profile discovery and management.
 */

import { apiCall, Pagination } from './client';
import { CreateRoommateProfilePayload, RoommateProfileDTO } from '@/types';

export interface RoommateFilters {
  search?: string;
  university?: string;
  minBudget?: number;
  maxBudget?: number;
  sleepSchedule?: 'early_bird' | 'night_owl' | 'flexible';
  cleanliness?: 'very_clean' | 'somewhat_clean' | 'flexible';
  smoking?: boolean;
  partying?: boolean;
  interests?: string[];
  sort?: 'newest' | 'budget-asc' | 'budget-desc' | 'age-asc' | 'age-desc';
}

export type UpdateRoommateProfilePayload = Partial<CreateRoommateProfilePayload>;

async function getPaginatedProfiles(endpoint: string) {
  const result = await apiCall<RoommateProfileDTO[]>(endpoint);
  if (result.success && Array.isArray(result.data) && result.pagination) {
    return { data: result.data, pagination: result.pagination };
  }
  throw new Error(result.error || 'Invalid roommate response');
}

export const roommateService = {
  async getAllProfiles(
    page = 1,
    limit = 12,
    filters: RoommateFilters = {}
  ): Promise<{ data: RoommateProfileDTO[]; pagination: Pagination }> {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    for (const [key, value] of Object.entries(filters)) {
      if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0))
        continue;
      params.set(key, Array.isArray(value) ? value.join(',') : String(value));
    }
    return getPaginatedProfiles(`/roommates?${params}`);
  },

  async getProfileById(id: string): Promise<RoommateProfileDTO> {
    const result = await apiCall<RoommateProfileDTO>(`/roommates/${encodeURIComponent(id)}`);
    if (result.success && result.data) return result.data;
    throw new Error(result.error || 'Failed to load roommate profile');
  },

  async getMyProfile(): Promise<RoommateProfileDTO | null> {
    const result = await apiCall<RoommateProfileDTO>('/roommates/me');
    if (result.success && result.data) return result.data;
    if (result.status === 404) return null;
    throw new Error(result.error || 'Failed to load your roommate profile');
  },

  async getUserProfile(userId: string): Promise<RoommateProfileDTO> {
    const result = await apiCall<RoommateProfileDTO>(
      `/roommates/user/${encodeURIComponent(userId)}`
    );
    if (result.success && result.data) return result.data;
    throw new Error(result.error || 'Failed to load roommate profile');
  },

  async createProfile(data: CreateRoommateProfilePayload): Promise<RoommateProfileDTO> {
    const result = await apiCall<RoommateProfileDTO>('/roommates', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    if (result.success && result.data) return result.data;
    throw new Error(result.error || 'Failed to create roommate profile');
  },

  async updateProfile(data: UpdateRoommateProfilePayload): Promise<RoommateProfileDTO> {
    const result = await apiCall<RoommateProfileDTO>('/roommates', {
      method: 'PUT',
      body: JSON.stringify(data),
    });
    if (result.success && result.data) return result.data;
    throw new Error(result.error || 'Failed to update roommate profile');
  },

  async deleteProfile(): Promise<void> {
    const result = await apiCall<void>('/roommates', { method: 'DELETE' });
    if (!result.success) throw new Error(result.error || 'Failed to delete roommate profile');
  },

  async findCompatible(page = 1, limit = 12) {
    return getPaginatedProfiles(`/roommates/compatible?page=${page}&limit=${limit}`);
  },
};
