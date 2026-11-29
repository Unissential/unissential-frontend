/**
 * Dashboard service for frontend
 * Aggregates data from multiple services for dashboard view
 */

import { authService } from './auth.service';
import { listingService } from './listing.service';
import { marketplaceService } from './marketplace.service';
import { roommateService } from './roommate.service';

export interface DashboardStats {
  totalListings: number;
  totalProducts: number;
  totalRoommates: number;
  activeMessages: number;
  unreadNotifications: number;
}

export const dashboardService = {
  /**
   * Get dashboard stats for current user
   */
  async getDashboardStats(): Promise<DashboardStats> {
    const user = await authService.getCurrentUser();
    if (!user) throw new Error('User not authenticated');

    const listingsResponse = await listingService.getUserListings(user.id, 1, 100);
    const totalListings = listingsResponse.pagination.total;

    const productsResponse = await marketplaceService.getUserProducts(user.id, 1, 100);
    const totalProducts = productsResponse.pagination.total;

    // Messages and notifications do not have dashboard API endpoints yet.
    return {
      totalListings,
      totalProducts,
      totalRoommates: 0,
      activeMessages: 0,
      unreadNotifications: 0,
    };
  },

  /**
   * Get user's listings with full details
   */
  async getUserListings(page = 1, limit = 10) {
    const user = await authService.getCurrentUser();
    if (!user) throw new Error('User not authenticated');

    return listingService.getUserListings(user.id, page, limit);
  },

  /**
   * Get user's marketplace products
   */
  async getUserProducts(page = 1, limit = 10) {
    const user = await authService.getCurrentUser();
    if (!user) throw new Error('User not authenticated');

    return marketplaceService.getUserProducts(user.id, page, limit);
  },

  /**
   * Get user's roommate profile
   */
  async getUserRoommateProfile() {
    const user = await authService.getCurrentUser();
    if (!user) throw new Error('User not authenticated');

    try {
      return await roommateService.getUserProfile(user.id);
    } catch (error) {
      // Profile might not exist yet
      return null;
    }
  },
};
