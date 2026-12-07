import { apiCall, Pagination } from './client';
import { listingService } from './listing.service';
import { marketplaceService } from './marketplace.service';
import { roommateService } from './roommate.service';

export interface DashboardSummary {
  user: {
    id: string;
    email: string;
    name: string;
    university: string;
    isVerified: boolean;
    profilePicture: string | null;
    bio: string | null;
    createdAt: string;
  };
  listings: { total: number; active: number; inactive: number };
  products: { total: number; available: number; sold: number };
  roommateProfile: {
    id: string;
    status: 'active';
    age: number;
    university: string;
    major: string | null;
    budget: number;
    createdAt: string;
  } | null;
  savedResources: {
    listings: number;
    products: number;
    roommates: number;
    total: number;
  };
  recentActivity: Array<{
    id: string;
    type:
      | 'listing_created'
      | 'product_created'
      | 'roommate_profile_created'
      | 'listing_saved'
      | 'product_saved'
      | 'roommate_saved';
    title: string;
    createdAt: string;
    href: string;
  }>;
}

export type DashboardSavedResourceType = 'all' | 'lease' | 'roommate' | 'product';

export interface DashboardSavedResource {
  id: string;
  type: Exclude<DashboardSavedResourceType, 'all'>;
  title: string;
  image: string | null;
  price: number;
  location: string;
  savedAt: string;
}

export interface DashboardSavedResourcesResponse {
  data: DashboardSavedResource[];
  counts: { listings: number; products: number; roommates: number; total: number };
  pagination: Pagination;
}

export const dashboardService = {
  async getSummary(): Promise<DashboardSummary> {
    const result = await apiCall<DashboardSummary>('/dashboard/summary');
    if (result.success && result.data) return result.data;
    throw new Error(result.error || 'Failed to load dashboard');
  },

  async getSavedResources(
    type: DashboardSavedResourceType,
    page = 1,
    limit = 12
  ): Promise<DashboardSavedResourcesResponse> {
    const params = new URLSearchParams({
      type,
      page: String(page),
      limit: String(limit),
    });
    const result = await apiCall<{
      items: DashboardSavedResource[];
      counts: DashboardSavedResourcesResponse['counts'];
    }>(`/dashboard/saved?${params}`);
    if (result.success && result.data?.items && result.data.counts && result.pagination) {
      return {
        data: result.data.items,
        counts: result.data.counts,
        pagination: result.pagination,
      };
    }
    throw new Error(result.error || 'Invalid saved-resource response');
  },

  async getUserListings(page = 1, limit = 10) {
    return listingService.getMyListings(page, limit);
  },

  async getUserProducts(page = 1, limit = 10) {
    return marketplaceService.getMyProducts(page, limit);
  },

  async getUserRoommateProfile() {
    return roommateService.getMyProfile();
  },
};
