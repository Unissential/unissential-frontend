/**
 * Authentication service for frontend
 * Handles signup, login, and auth state
 */

import { apiCall } from './client';
import { UserDTO } from '@/types/api';

export interface LoginResponse {
  user: UserDTO;
}

export const authService = {
  /**
   * Sign up new user
   */
  async signup(email: string, password: string, name: string, university: string) {
    const result = await apiCall<{ message: string }>('/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name, university }),
    });

    if (result.success && result.data) {
      return result.data;
    }

    throw new Error(result.error || 'Signup failed');
  },

  /**
   * Login user
   */
  async login(email: string, password: string) {
    const result = await apiCall<LoginResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });

    if (result.success && result.data) {
      return result.data;
    }

    throw new Error(result.error || 'Login failed');
  },

  /**
   * Verify email
   */
  async verifyEmail(token: string) {
    const result = await apiCall<UserDTO>('/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });

    if (result.success && result.data) {
      return result.data;
    }

    throw new Error(result.error || 'Email verification failed');
  },

  /**
   * Resend verification email
   */
  async resendVerification(email: string) {
    const result = await apiCall<{ message: string }>('/auth/resend-verification', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });

    if (result.success) {
      return result.data;
    }

    throw new Error(result.error || 'Failed to resend verification');
  },

  /**
   * Get current user
   */
  async getCurrentUser(): Promise<UserDTO | null> {
    const result = await apiCall<UserDTO>('/auth/me', {
      method: 'GET',
    });

    if (result.success && result.data) {
      return result.data;
    }

    if (result.status === 401) return null;
    throw new Error(result.error || 'Failed to fetch current user');
  },

  /**
   * Update profile
   */
  async updateProfile(name?: string, bio?: string, profilePicture?: string | null) {
    const result = await apiCall<UserDTO>('/auth/profile', {
      method: 'PUT',
      body: JSON.stringify({ name, bio, profilePicture }),
    });

    if (result.success && result.data) {
      return result.data;
    }

    throw new Error(result.error || 'Failed to update profile');
  },

  /**
   * Logout
   */
  async logout() {
    const result = await apiCall('/auth/logout', { method: 'POST' });
    if (!result.success && result.status !== 401) throw new Error(result.error || 'Logout failed');
  },
};
