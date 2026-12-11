'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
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
const savedItemsEvent = 'unissential-saved-items-change';

function subscribeToSavedItems(onChange: () => void) {
  window.addEventListener('storage', onChange);
  window.addEventListener(savedItemsEvent, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(savedItemsEvent, onChange);
  };
}

export function useSavedItems() {
  const saved = useSyncExternalStore(
    subscribeToSavedItems,
    () => localStorage.getItem('saved_items'),
    () => null
  );
  const savedItems = useMemo<string[]>(() => (saved ? JSON.parse(saved) : []), [saved]);

  const toggleSave = (itemId: string) => {
    const stored = localStorage.getItem('saved_items');
    const current: string[] = stored ? JSON.parse(stored) : [];
    const updated = current.includes(itemId)
      ? current.filter((id) => id !== itemId)
      : [...current, itemId];
    localStorage.setItem('saved_items', JSON.stringify(updated));
    window.dispatchEvent(new Event(savedItemsEvent));
  };

  const isSaved = (itemId: string) => savedItems.includes(itemId);

  return { savedItems, toggleSave, isSaved };
}

/**
 * Hook to manage dashboard state
 */
export function useDashboard() {
  const [sidebarOpen, setSidebarOpen] = useState(true);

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
  };
}
