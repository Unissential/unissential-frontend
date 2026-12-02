'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';

/**
 * Hook to check if user is authenticated
 * Redirects to login if not authenticated
 */
export function useAuthGuard() {
  const router = useRouter();
  const { isAuthenticated, isLoading } = useAuth();

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.push('/login');
    }
  }, [router, isLoading, isAuthenticated]);

  return { isLoading };
}

/**
 * Hook to get current user
 */
export function useCurrentUser() {
  const { user, isLoading } = useAuth();
  return { user, isLoading };
}

/**
 * Hook to manage saved items
 */
export function useSavedItems() {
  const [savedItems, setSavedItems] = useState<string[]>([]);

  useEffect(() => {
    const saved = localStorage.getItem('saved_items');
    if (saved) {
      setSavedItems(JSON.parse(saved));
    }
  }, []);

  const toggleSave = (itemId: string) => {
    setSavedItems((prev) => {
      const updated = prev.includes(itemId)
        ? prev.filter((id) => id !== itemId)
        : [...prev, itemId];
      localStorage.setItem('saved_items', JSON.stringify(updated));
      return updated;
    });
  };

  const isSaved = (itemId: string) => savedItems.includes(itemId);

  return { savedItems, toggleSave, isSaved };
}

/**
 * Hook to manage dashboard state
 */
export function useDashboard() {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [unreadCount, setUnreadCount] = useState(3);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');
    const updateSidebar = () => setSidebarOpen(desktop.matches);
    updateSidebar();
    desktop.addEventListener('change', updateSidebar);
    return () => desktop.removeEventListener('change', updateSidebar);
  }, []);

  const toggleSidebar = () => setSidebarOpen((open) => !open);

  return {
    sidebarOpen,
    toggleSidebar,
    unreadCount,
    setUnreadCount,
  };
}
