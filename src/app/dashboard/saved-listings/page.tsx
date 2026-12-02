'use client';

import { motion } from 'framer-motion';
import { SavedItemCard, EmptyState } from '@/components/dashboard';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { savedListingService, savedRoommateService } from '@/services/api/saved-resource.service';
import { marketplaceService } from '@/services/api/marketplace.service';
import { SavedListing } from '@/types/dashboard';
import { useEffect, useState } from 'react';

const container = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.1 },
  },
};

const item = {
  hidden: { opacity: 0, y: 20 },
  show: { opacity: 1, y: 0 },
};

function SavedListingsContent() {
  const [savedItems, setSavedItems] = useState<SavedListing[]>([]);
  const [filter, setFilter] = useState<'all' | 'lease' | 'roommate' | 'product'>('all');
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([
      filter === 'all' || filter === 'lease' ? savedListingService.list(page, 10) : null,
      filter === 'all' || filter === 'roommate' ? savedRoommateService.list(page, 10) : null,
      filter === 'all' || filter === 'product'
        ? marketplaceService.getSavedProducts(page, 10)
        : null,
    ])
      .then(([listings, roommates, products]) => {
        if (!active) return;
        const maxPages = Math.max(
          1,
          listings?.pagination.pages || 0,
          roommates?.pagination.pages || 0,
          products?.pagination.pages || 0
        );
        if (page > maxPages) {
          setPage(maxPages);
          return;
        }
        setPages(maxPages);
        setTotal(
          (listings?.pagination.total || 0) +
            (roommates?.pagination.total || 0) +
            (products?.pagination.total || 0)
        );
        setSavedItems([
          ...(listings?.data.map(
            (listing): SavedListing => ({
              id: listing.id,
              type: 'lease',
              title: listing.title,
              image: listing.images[0] || '',
              price: listing.price,
              location: listing.location,
              savedAt: '',
            })
          ) || []),
          ...(roommates?.data.map(
            (roommate): SavedListing => ({
              id: roommate.id,
              type: 'roommate',
              title: roommate.user.name,
              image: roommate.user.profilePicture || '',
              price: roommate.budget,
              location: roommate.university,
              savedAt: '',
            })
          ) || []),
          ...(products?.data.map(
            (product): SavedListing => ({
              id: product.id,
              type: 'product',
              title: product.title,
              image: product.images[0] || '',
              price: product.price,
              location: product.location,
              savedAt: '',
            })
          ) || []),
        ]);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load saved items');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filter, page, revision]);

  const handleRemove = async (item: SavedListing) => {
    setRemoving(`${item.type}:${item.id}`);
    setError(null);
    try {
      if (item.type === 'lease') await savedListingService.unsave(item.id);
      else if (item.type === 'roommate') await savedRoommateService.unsave(item.id);
      else await marketplaceService.unsaveProduct(item.id);
      setRevision((value) => value + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove saved item');
    } finally {
      setRemoving(null);
    }
  };

  const types = [
    { label: 'All', value: 'all' as const },
    { label: 'Leases', value: 'lease' as const },
    { label: 'Roommates', value: 'roommate' as const },
    { label: 'Products', value: 'product' as const },
  ];

  return (
    <motion.div variants={container} initial="hidden" animate="show" className="space-y-8">
      {/* Header */}
      <motion.div variants={item} className="space-y-2">
        <h1 className="text-3xl sm:text-4xl font-bold text-neutral-900">Saved Listings</h1>
        <p className="text-neutral-600">
          {!loading && !error && `${total} saved item${total !== 1 ? 's' : ''}`}
        </p>
      </motion.div>

      {/* Filter Tabs */}
      <motion.div variants={item} className="flex gap-2 flex-wrap">
        {types.map((type) => (
          <button
            key={type.value}
            onClick={() => {
              setPage(1);
              setFilter(type.value);
            }}
            className={`px-4 py-2 rounded-lg font-medium transition-all ${
              filter === type.value
                ? 'bg-primary-600 text-white shadow-md'
                : 'bg-white text-neutral-700 border border-neutral-200 hover:bg-neutral-50'
            }`}
          >
            {type.label}
          </button>
        ))}
      </motion.div>

      {/* Grid or Empty State */}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {loading ? (
        <p>Loading saved items...</p>
      ) : error ? null : savedItems.length > 0 ? (
        <motion.div
          variants={container}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6"
        >
          {savedItems.map((listing) => (
            <motion.div key={`${listing.type}:${listing.id}`} variants={item}>
              <SavedItemCard
                item={listing}
                onRemove={handleRemove}
                removing={removing === `${listing.type}:${listing.id}`}
              />
            </motion.div>
          ))}
        </motion.div>
      ) : (
        <EmptyState
          icon="❤️"
          title={`No saved ${filter === 'all' ? 'listings' : filter + 's'}`}
          description={`Browse and save ${filter === 'all' ? 'listings' : filter + 's'} you're interested in`}
          ctaText={`Explore ${filter === 'all' ? 'listings' : filter + 's'}`}
          ctaHref={
            filter === 'lease' ? '/leasing' : filter === 'roommate' ? '/roommates' : '/marketplace'
          }
        />
      )}
      {!loading && !error && pages > 1 && (
        <div className="flex justify-center gap-4">
          <button onClick={() => setPage((value) => value - 1)} disabled={page === 1}>
            Previous
          </button>
          <span>
            Page {page} of {pages}
          </span>
          <button onClick={() => setPage((value) => value + 1)} disabled={page === pages}>
            Next
          </button>
        </div>
      )}
    </motion.div>
  );
}

export default function SavedListingsPage() {
  return (
    <ProtectedRoute>
      <SavedListingsContent />
    </ProtectedRoute>
  );
}
