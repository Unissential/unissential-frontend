'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { savedListingService, savedRoommateService } from '@/services/api/saved-resource.service';

export function useSavedResource(resource: 'listing' | 'roommate', id: string, enabled = true) {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const [isSaved, setIsSaved] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusReady, setStatusReady] = useState(false);

  useEffect(() => {
    let active = true;
    setIsSaved(false);
    setError(null);
    setStatusReady(false);
    if (!enabled || !isAuthenticated || authLoading) {
      setIsLoading(false);
      return () => {
        active = false;
      };
    }
    setIsLoading(true);
    const service = resource === 'listing' ? savedListingService : savedRoommateService;
    service
      .isSaved(id)
      .then((saved) => {
        if (active) {
          setIsSaved(saved);
          setStatusReady(true);
        }
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load saved status');
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [resource, id, enabled, isAuthenticated, authLoading]);

  async function toggle() {
    if (!isAuthenticated) {
      setError('Sign in with a verified account to save.');
      return;
    }
    if (!enabled || isLoading) return;
    if (!statusReady) {
      setError('Unable to verify saved status. Refresh the page to retry.');
      return;
    }
    setIsLoading(true);
    setError(null);
    const service = resource === 'listing' ? savedListingService : savedRoommateService;
    try {
      if (isSaved) await service.unsave(id);
      else await service.save(id);
      setIsSaved(!isSaved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update saved status');
    } finally {
      setIsLoading(false);
    }
  }

  return { isSaved, isLoading: authLoading || isLoading, error, toggle };
}
