'use client';

import { motion } from 'framer-motion';
import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { EmptyState, SavedItemCard } from '@/components/dashboard';
import { dashboardService, DashboardSavedResourceType } from '@/services/api/dashboard.service';
import { savedListingService, savedRoommateService } from '@/services/api/saved-resource.service';
import { marketplaceService } from '@/services/api/marketplace.service';
import { SavedListing } from '@/types/dashboard';

const filters: Array<{ label: string; value: DashboardSavedResourceType }> = [
  { label: 'All', value: 'all' },
  { label: 'Properties', value: 'lease' },
  { label: 'Roommates', value: 'roommate' },
  { label: 'Products', value: 'product' },
];

function SavedListingsContent() {
  const [savedItems, setSavedItems] = useState<SavedListing[]>([]);
  const [filter, setFilter] = useState<DashboardSavedResourceType>('all');
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState({ listings: 0, products: 0, roommates: 0, total: 0 });
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [loadError, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [revision, setRevision] = useState(0);
  const requestKey = `${filter}:${page}:${retryCount}:${revision}`;
  const loading = loadedKey !== requestKey;
  const error = loading ? null : loadError;

  useEffect(() => {
    let active = true;
    dashboardService
      .getSavedResources(filter, page, 12)
      .then((response) => {
        if (!active) return;
        setError(null);
        setCounts(response.counts);
        setTotal(response.pagination.total);
        setPages(response.pagination.pages);
        if (response.pagination.pages > 0 && page > response.pagination.pages) {
          setPage(response.pagination.pages);
          return;
        }
        setSavedItems(
          response.data.map(
            (resource): SavedListing => ({
              id: resource.id,
              type: resource.type,
              title: resource.title,
              image: resource.image || '',
              price: resource.price,
              location: resource.location,
              savedAt: new Date(resource.savedAt).toLocaleDateString(),
            })
          )
        );
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(
            loadError instanceof Error ? loadError.message : 'Failed to load saved resources'
          );
        }
      })
      .finally(() => {
        if (active) setLoadedKey(requestKey);
      });
    return () => {
      active = false;
    };
  }, [filter, page, requestKey]);

  const handleRemove = async (item: SavedListing) => {
    const key = `${item.type}:${item.id}`;
    setRemoving(key);
    setError(null);
    try {
      if (item.type === 'lease') await savedListingService.unsave(item.id);
      else if (item.type === 'roommate') await savedRoommateService.unsave(item.id);
      else await marketplaceService.unsaveProduct(item.id);
      setRevision((value) => value + 1);
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : 'Failed to remove saved item');
    } finally {
      setRemoving(null);
    }
  };

  const countFor = (value: DashboardSavedResourceType) => {
    if (value === 'lease') return counts.listings;
    if (value === 'roommate') return counts.roommates;
    if (value === 'product') return counts.products;
    return counts.total;
  };
  const exploreHref =
    filter === 'lease'
      ? '/leasing'
      : filter === 'roommate'
        ? '/roommates'
        : filter === 'product'
          ? '/marketplace'
          : '/leasing';

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-8">
      <header className="space-y-2">
        <h1 className="text-3xl font-bold text-neutral-900 sm:text-4xl">Saved Resources</h1>
        <p className="text-neutral-600">
          {!loading && !error && `${total} saved item${total !== 1 ? 's' : ''}`}
        </p>
      </header>

      <div role="tablist" aria-label="Saved resource categories" className="flex flex-wrap gap-2">
        {filters.map((option) => (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={filter === option.value}
            onClick={() => {
              setPage(1);
              setFilter(option.value);
            }}
            className={`rounded-lg px-4 py-2 font-medium transition ${
              filter === option.value
                ? 'bg-primary-600 text-white shadow-md'
                : 'border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'
            }`}
          >
            {option.label} ({countFor(option.value)})
          </button>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="space-y-3 rounded-lg border border-red-200 bg-red-50 p-4 text-red-700"
        >
          <p>{error}</p>
          {!loading && (
            <button
              type="button"
              onClick={() => setRetryCount((count) => count + 1)}
              className="inline-flex items-center gap-2 rounded-md bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800"
            >
              <RefreshCw className="h-4 w-4" />
              Retry
            </button>
          )}
        </div>
      )}

      {loading ? (
        <p role="status" className="py-8 text-center text-neutral-600">
          Loading saved resources...
        </p>
      ) : error ? null : savedItems.length ? (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {savedItems.map((savedItem) => (
            <SavedItemCard
              key={`${savedItem.type}:${savedItem.id}`}
              item={savedItem}
              onRemove={handleRemove}
              removing={removing === `${savedItem.type}:${savedItem.id}`}
            />
          ))}
        </div>
      ) : (
        <EmptyState
          icon="❤️"
          title={`No saved ${filter === 'all' ? 'resources' : optionLabel(filter).toLowerCase()}`}
          description="Browse a section and save resources you want to revisit."
          ctaText="Explore"
          ctaHref={exploreHref}
        />
      )}

      {!loading && !error && pages > 1 && (
        <nav aria-label="Saved resource pages" className="flex items-center justify-center gap-4">
          <button
            type="button"
            onClick={() => setPage((value) => Math.max(1, value - 1))}
            disabled={page === 1}
            className="rounded-lg border border-neutral-300 px-4 py-2 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Previous
          </button>
          <span aria-live="polite" className="text-sm text-neutral-600">
            Page {page} of {pages}
          </span>
          <button
            type="button"
            onClick={() => setPage((value) => Math.min(pages, value + 1))}
            disabled={page === pages}
            className="rounded-lg border border-neutral-300 px-4 py-2 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Next
          </button>
        </nav>
      )}
    </motion.div>
  );
}

function optionLabel(value: Exclude<DashboardSavedResourceType, 'all'>) {
  if (value === 'lease') return 'Properties';
  if (value === 'roommate') return 'Roommates';
  return 'Products';
}

export default function SavedListingsPage() {
  return (
    <ProtectedRoute>
      <SavedListingsContent />
    </ProtectedRoute>
  );
}
