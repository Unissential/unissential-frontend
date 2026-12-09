/**
 * API Client configuration and base setup
 */

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api';

export interface ApiError {
  message: string;
  status: number;
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  pages: number;
}

export interface ApiResponse<T, P = Pagination> {
  success: boolean;
  data?: T;
  pagination?: P;
  error?: string;
  status?: number;
}

export async function apiCall<T, P = Pagination>(
  endpoint: string,
  options?: RequestInit
): Promise<ApiResponse<T, P>> {
  try {
    const url = `${API_BASE_URL}${endpoint}`;
    const isFormData = typeof FormData !== 'undefined' && options?.body instanceof FormData;
    const headers: Record<string, string> = {
      ...(!isFormData ? { 'Content-Type': 'application/json' } : {}),
      ...((options?.headers as Record<string, string>) || {}),
    };
    if (isFormData) delete headers['Content-Type'];

    const response = await fetch(url, {
      ...options,
      credentials: 'include',
      headers,
    });

    const body = await response.json();

    if (!response.ok) {
      if (
        response.status === 401 &&
        typeof window !== 'undefined' &&
        !endpoint.startsWith('/auth/')
      ) {
        window.dispatchEvent(new Event('session-expired'));
      }
      return {
        success: false,
        error: body.error || 'An error occurred',
        status: response.status,
      };
    }

    return {
      success: true,
      data: body.data,
      pagination: body.pagination as P | undefined,
    };
  } catch (error) {
    console.error('API Error:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'An error occurred',
    };
  }
}
