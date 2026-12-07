'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Loader } from 'lucide-react';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { ListingForm } from '@/components/features/leasing/ListingForm';
import { useAuth } from '@/contexts/AuthContext';
import { listingService } from '@/services/api/listing.service';
import { ListingDTO } from '@/types/api';

function EditListingContent() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const [listing, setListing] = useState<ListingDTO | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (!user) return;
    let active = true;

    const loadListing = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const result = await listingService.getListingById(id);
        if (!active) return;
        if (result.owner.id !== user.id) {
          setError('You can only edit listings that you own.');
          return;
        }
        setListing(result);
      } catch (loadError) {
        if (!active) return;
        setError(loadError instanceof Error ? loadError.message : 'Failed to load listing');
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void loadListing();
    return () => {
      active = false;
    };
  }, [id, retryCount, user]);

  const retry = useCallback(() => setRetryCount((count) => count + 1), []);

  if (isLoading) {
    return (
      <div className="flex min-h-96 items-center justify-center">
        <Loader className="h-8 w-8 animate-spin text-indigo-600" />
      </div>
    );
  }

  if (!listing) {
    return (
      <div className="mx-auto max-w-xl py-16 text-center">
        <p role="alert" className="text-red-700">
          {error ?? 'Listing not found'}
        </p>
        <div className="mt-5 flex justify-center gap-3">
          <button
            type="button"
            onClick={retry}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-white hover:bg-indigo-700"
          >
            Retry
          </button>
          <Link
            href="/dashboard/my-listings"
            className="rounded-lg border border-neutral-300 px-4 py-2 text-neutral-700"
          >
            My Listings
          </Link>
        </div>
      </div>
    );
  }

  return <ListingForm mode="edit" listing={listing} />;
}

export default function EditListingPage() {
  return (
    <ProtectedRoute>
      <EditListingContent />
    </ProtectedRoute>
  );
}
