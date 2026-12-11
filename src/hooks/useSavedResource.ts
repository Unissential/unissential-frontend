'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { savedListingService, savedRoommateService } from '@/services/api/saved-resource.service';

export function useSavedResource(resource: 'listing' | 'roommate', id: string, enabled = true) {
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const [status, setStatus] = useState<{
    key: string;
    isSaved: boolean;
    isLoading: boolean;
    error: string | null;
    ready: boolean;
  } | null>(null);
  const key = JSON.stringify([resource, id, enabled, isAuthenticated, authLoading, user?.id]);
  const current = status?.key === key ? status : null;
  const eligible = enabled && isAuthenticated && !authLoading;
  const isSaved = current?.isSaved ?? false;
  const isLoading = authLoading || (eligible && (current?.isLoading ?? true));
  const error = current?.error ?? null;
  const statusReady = current?.ready ?? false;

  useEffect(() => {
    let active = true;
    if (!eligible) return;
    const service = resource === 'listing' ? savedListingService : savedRoommateService;
    service
      .isSaved(id)
      .then((saved) => {
        if (active) {
          setStatus({ key, isSaved: saved, isLoading: false, error: null, ready: true });
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setStatus({
            key,
            isSaved: false,
            isLoading: false,
            error: err instanceof Error ? err.message : 'Failed to load saved status',
            ready: false,
          });
        }
      });
    return () => {
      active = false;
    };
  }, [resource, id, eligible, key]);

  async function toggle() {
    if (!isAuthenticated) {
      setStatus({
        key,
        isSaved: false,
        isLoading: false,
        error: 'Sign in with a verified account to save.',
        ready: false,
      });
      return;
    }
    if (!enabled || isLoading) return;
    if (!statusReady) {
      setStatus({
        key,
        isSaved,
        isLoading: false,
        error: 'Unable to verify saved status. Refresh the page to retry.',
        ready: false,
      });
      return;
    }
    setStatus({ key, isSaved, isLoading: true, error: null, ready: true });
    const service = resource === 'listing' ? savedListingService : savedRoommateService;
    try {
      if (isSaved) await service.unsave(id);
      else await service.save(id);
      setStatus((previous) =>
        previous?.key === key ? { ...previous, isSaved: !isSaved, isLoading: false } : previous
      );
    } catch (err) {
      setStatus((previous) =>
        previous?.key === key
          ? {
              ...previous,
              isLoading: false,
              error: err instanceof Error ? err.message : 'Failed to update saved status',
            }
          : previous
      );
    }
  }

  return { isSaved, isLoading, error, toggle };
}
