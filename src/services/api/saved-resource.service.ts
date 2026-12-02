import { apiCall, Pagination } from './client';
import { ListingDTO, RoommateProfileDTO } from '@/types';

function savedResourceService<T>(resource: 'listings' | 'roommates') {
  const base = `/${resource}`;
  return {
    async list(page = 1, limit = 10): Promise<{ data: T[]; pagination: Pagination }> {
      const params = new URLSearchParams({ page: String(page), limit: String(limit) });
      const result = await apiCall<T[]>(`${base}/saved?${params}`);
      if (result.success && Array.isArray(result.data) && result.pagination) {
        return { data: result.data, pagination: result.pagination };
      }
      throw new Error(result.error || 'Invalid saved items response');
    },
    async isSaved(id: string): Promise<boolean> {
      const result = await apiCall<{ isSaved: boolean }>(`${base}/${encodeURIComponent(id)}/saved`);
      if (result.success && typeof result.data?.isSaved === 'boolean') return result.data.isSaved;
      throw new Error(result.error || 'Invalid saved status response');
    },
    async save(id: string): Promise<void> {
      const result = await apiCall<void>(`${base}/${encodeURIComponent(id)}/save`, {
        method: 'POST',
      });
      if (!result.success) throw new Error(result.error || 'Failed to save');
    },
    async unsave(id: string): Promise<void> {
      const result = await apiCall<void>(`${base}/${encodeURIComponent(id)}/save`, {
        method: 'DELETE',
      });
      if (!result.success) throw new Error(result.error || 'Failed to unsave');
    },
  };
}

export const savedListingService = savedResourceService<ListingDTO>('listings');
export const savedRoommateService = savedResourceService<RoommateProfileDTO>('roommates');
