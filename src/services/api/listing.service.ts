/**
 * Listing service for frontend
 * Handles fetching and managing leasing listings
 */

import { apiCall } from './client';
import { ListingDTO, ListingPayload, UpdateListingPayload } from '@/types/api';

export interface ListingsResponse {
  data: ListingDTO[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    pages: number;
  };
}

export interface ListingFilters {
  search?: string;
  location?: string;
  university?: string;
  minPrice?: number;
  maxPrice?: number;
  bedrooms?: number;
  bathrooms?: number;
  petFriendly?: boolean;
  furnished?: boolean;
  amenities?: string[];
  leaseDuration?: 'flexible' | '3-months' | '6-months' | '12-months';
  isAvailable?: boolean | 'all';
  sort?: 'newest' | 'price-asc' | 'price-desc';
}

async function getListings(endpoint: string): Promise<ListingsResponse> {
  const result = await apiCall<ListingDTO[]>(endpoint, { method: 'GET' });
  if (result.success && Array.isArray(result.data) && result.pagination) {
    return { data: result.data, pagination: result.pagination };
  }
  throw new Error(result.error || 'Invalid listing response');
}

export const listingService = {
  /**
   * Get all listings with optional filters
   * Filters: search, location, university, minPrice, maxPrice, bedrooms, bathrooms,
   *          petFriendly, furnished, leaseDuration, isAvailable, sort
   */
  async getAllListings(page = 1, limit = 12, filters?: ListingFilters) {
    const params = new URLSearchParams({
      page: page.toString(),
      limit: limit.toString(),
    });

    if (filters) {
      Object.entries(filters).forEach(([key, value]) => {
        if (Array.isArray(value)) {
          value.forEach((item) => params.append(key, String(item)));
        } else if (value !== undefined && value !== null) {
          params.append(key, String(value));
        }
      });
    }

    return getListings(`/listings?${params}`);
  },

  /**
   * Get listing by ID
   */
  async getListingById(id: string) {
    const result = await apiCall<ListingDTO>(`/listings/${encodeURIComponent(id)}`, {
      method: 'GET',
    });

    if (result.success && result.data) {
      return result.data;
    }

    throw new Error(result.error);
  },

  /**
   * Create listing
   */
  async createListing(data: ListingPayload) {
    const result = await apiCall<ListingDTO>('/listings', {
      method: 'POST',
      body: JSON.stringify(data),
    });

    if (result.success && result.data) {
      return result.data;
    }

    throw new Error(result.error);
  },

  /**
   * Update listing
   */
  async updateListing(id: string, data: UpdateListingPayload) {
    const result = await apiCall<ListingDTO>(`/listings/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });

    if (result.success && result.data) {
      return result.data;
    }

    throw new Error(result.error);
  },

  /**
   * Delete listing
   */
  async deleteListing(id: string) {
    const result = await apiCall<void>(`/listings/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });

    if (result.success) {
      return;
    }

    throw new Error(result.error);
  },

  /**
   * Get user's listings
   */
  async getUserListings(userId: string, page = 1, limit = 10) {
    const params = new URLSearchParams({
      page: page.toString(),
      limit: limit.toString(),
    });

    return getListings(`/listings/user/${encodeURIComponent(userId)}?${params}`);
  },

  async getMyListings(page = 1, limit = 10) {
    const params = new URLSearchParams({
      page: page.toString(),
      limit: limit.toString(),
    });

    return getListings(`/listings/me?${params}`);
  },

  /**
   * Toggle listing availability
   */
  async toggleAvailability(id: string, isAvailable: boolean) {
    const result = await apiCall<ListingDTO>(`/listings/${encodeURIComponent(id)}/availability`, {
      method: 'PATCH',
      body: JSON.stringify({ isAvailable }),
    });

    if (result.success && result.data) {
      return result.data;
    }

    throw new Error(result.error);
  },
};
