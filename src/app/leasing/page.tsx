'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { Container } from '@/components/ui';
import { ListingCard } from '@/components/features/leasing/ListingCard';
import { SearchSection } from '@/components/features/leasing/SearchSection';
import { listingService, ListingFilters } from '@/services/api/listing.service';
import { ListingDTO } from '@/types/api';
import { Loader } from 'lucide-react';

const filterKeys = new Set([
  'search',
  'location',
  'university',
  'minPrice',
  'maxPrice',
  'bedrooms',
  'bathrooms',
  'petFriendly',
  'furnished',
  'leaseDuration',
  'isAvailable',
  'amenities',
  'sort',
  'page',
]);

const leaseDurations = new Set(['flexible', '3-months', '6-months', '12-months']);
const sortOptions = new Set(['newest', 'price-asc', 'price-desc']);

function readListingUrl(search: string): {
  filters: ListingFilters;
  page: number;
  error: string | null;
} {
  const params = new URLSearchParams(search);
  const errors: string[] = [];
  const unsupported = [...new Set([...params.keys()].filter((key) => !filterKeys.has(key)))];
  if (unsupported.length) errors.push(`Unsupported filter(s): ${unsupported.join(', ')}`);

  const readSingle = (key: string) => {
    const values = params.getAll(key);
    if (values.length > 1) {
      errors.push(`${key} must only be provided once`);
      return undefined;
    }
    return values[0];
  };

  const readNumber = (key: string, integer = false) => {
    const value = readSingle(key);
    if (value === undefined) return undefined;
    const number = Number(value);
    if (
      !Number.isFinite(number) ||
      number < 0 ||
      (integer && !Number.isInteger(number)) ||
      (integer && number === 0)
    ) {
      errors.push(`Invalid ${key} value`);
      return undefined;
    }
    return number;
  };

  const readBoolean = (key: string) => {
    const value = readSingle(key);
    if (value === undefined) return undefined;
    if (value !== 'true' && value !== 'false') {
      errors.push(`Invalid ${key} value`);
      return undefined;
    }
    return value === 'true';
  };

  const sort = readSingle('sort');
  if (sort !== undefined && !sortOptions.has(sort)) errors.push('Invalid sort value');
  const leaseDuration = readSingle('leaseDuration');
  if (leaseDuration !== undefined && !leaseDurations.has(leaseDuration)) {
    errors.push('Invalid leaseDuration value');
  }
  const availability = readSingle('isAvailable');
  if (
    availability !== undefined &&
    availability !== 'true' &&
    availability !== 'false' &&
    availability !== 'all'
  ) {
    errors.push('Invalid isAvailable value');
  }

  const page = readNumber('page', true) ?? 1;
  if (page > 1000000) errors.push('Invalid page value');
  const minPrice = readNumber('minPrice');
  const maxPrice = readNumber('maxPrice');
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
    errors.push('Minimum rent cannot exceed maximum rent');
  }

  const amenities = params.getAll('amenities').flatMap((value) => value.split(','));
  if (amenities.some((value) => !value.trim())) errors.push('Invalid amenities value');
  const filters: ListingFilters = {
    search: readSingle('search'),
    location: readSingle('location'),
    university: readSingle('university'),
    minPrice,
    maxPrice,
    bedrooms: readNumber('bedrooms', true),
    bathrooms: readNumber('bathrooms', true),
    petFriendly: readBoolean('petFriendly'),
    furnished: readBoolean('furnished'),
    leaseDuration: leaseDuration as ListingFilters['leaseDuration'],
    isAvailable:
      availability === 'all'
        ? 'all'
        : availability === 'false'
          ? false
          : true,
    amenities: amenities.length ? amenities.map((value) => value.trim()) : undefined,
    sort: sortOptions.has(sort ?? '') ? (sort as ListingFilters['sort']) : 'newest',
  };

  return { filters, page, error: errors.length ? errors.join('. ') : null };
}

function buildListingUrl(filters: ListingFilters, page: number) {
  const params = new URLSearchParams();
  if (filters.search) params.set('search', filters.search);
  if (filters.location) params.set('location', filters.location);
  if (filters.university) params.set('university', filters.university);
  if (filters.minPrice !== undefined) params.set('minPrice', String(filters.minPrice));
  if (filters.maxPrice !== undefined) params.set('maxPrice', String(filters.maxPrice));
  if (filters.bedrooms !== undefined) params.set('bedrooms', String(filters.bedrooms));
  if (filters.bathrooms !== undefined) params.set('bathrooms', String(filters.bathrooms));
  if (filters.petFriendly !== undefined) params.set('petFriendly', String(filters.petFriendly));
  if (filters.furnished !== undefined) params.set('furnished', String(filters.furnished));
  if (filters.leaseDuration) params.set('leaseDuration', filters.leaseDuration);
  if (filters.isAvailable !== undefined) params.set('isAvailable', String(filters.isAvailable));
  filters.amenities?.forEach((amenity) => params.append('amenities', amenity));
  if (filters.sort && filters.sort !== 'newest') params.set('sort', filters.sort);
  if (page > 1) params.set('page', String(page));
  return params.toString();
}

export default function LeasingPage() {
  const router = useRouter();
  const [listings, setListings] = useState<ListingDTO[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<ListingFilters>({ sort: 'newest', isAvailable: true });
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalListings, setTotalListings] = useState(0);
  const [urlReady, setUrlReady] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    const state = readListingUrl(window.location.search);
    setFilters(state.filters);
    setCurrentPage(state.page);
    setUrlError(state.error);
    setUrlReady(true);
  }, []);

  useEffect(() => {
    if (!urlReady || urlError) return;
    const query = buildListingUrl(filters, currentPage);
    router.replace(query ? `/leasing?${query}` : '/leasing', { scroll: false });
  }, [currentPage, filters, router, urlError, urlReady]);

  useEffect(() => {
    if (!urlReady || urlError) return;
    let active = true;

    const loadListings = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const response = await listingService.getAllListings(currentPage, 12, filters);
        if (!active) return;
        setListings(response.data);
        setTotalPages(response.pagination.pages);
        setTotalListings(response.pagination.total);
      } catch (loadError) {
        if (!active) return;
        setError(loadError instanceof Error ? loadError.message : 'Failed to load listings');
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void loadListings();
    return () => {
      active = false;
    };
  }, [currentPage, filters, retryCount, urlError, urlReady]);

  const handleFilterChange = useCallback((newFilters: ListingFilters) => {
    setUrlError(null);
    setFilters(newFilters);
    setCurrentPage(1);
  }, []);

  const clearInvalidUrlFilters = () => {
    setFilters({ sort: 'newest', isAvailable: true });
    setCurrentPage(1);
    setUrlError(null);
  };

  return (
    <Container>
      <div className="py-12">
        {urlReady && !urlError && (
          <SearchSection
            key="housing-search"
            initialFilters={filters}
            onFilterChange={handleFilterChange}
          />
        )}

        {urlError ? (
          <div className="rounded-lg border border-red-200 bg-red-50 p-5" role="alert">
            <p className="text-red-700">{urlError}</p>
            <button
              type="button"
              onClick={clearInvalidUrlFilters}
              className="mt-3 rounded-md bg-red-700 px-4 py-2 text-sm font-semibold text-white"
            >
              Clear unsupported filters
            </button>
          </div>
        ) : isLoading ? (
          <div className="flex items-center justify-center min-h-96">
            <div className="text-center">
              <Loader className="w-8 h-8 animate-spin text-indigo-600 mx-auto mb-4" />
              <p className="text-gray-600">Loading listings...</p>
            </div>
          </div>
        ) : error ? (
          <div className="text-center" role="alert">
            <p className="text-red-600">{error}</p>
            <button
              type="button"
              onClick={() => setRetryCount((count) => count + 1)}
              className="mt-4 rounded-lg bg-primary-600 px-4 py-2 text-white hover:bg-primary-700"
            >
              Retry
            </button>
          </div>
        ) : listings.length > 0 ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.5 }}
          >
            <p className="mb-4 text-sm text-neutral-600">
              {totalListings} propert{totalListings === 1 ? 'y' : 'ies'}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mb-12">
              {listings.map((listing, index) => (
                <motion.div
                  key={listing.id}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: index * 0.1 }}
                >
                  <ListingCard listing={listing} />
                </motion.div>
              ))}
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
                  disabled={currentPage === 1}
                  className="px-4 py-2 border border-gray-300 rounded-lg disabled:opacity-50"
                >
                  Previous
                </button>
                <div className="text-sm text-gray-600">
                  Page {currentPage} of {totalPages}
                </div>
                <button
                  type="button"
                  onClick={() => setCurrentPage(Math.min(totalPages, currentPage + 1))}
                  disabled={currentPage === totalPages}
                  className="px-4 py-2 border border-gray-300 rounded-lg disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            )}
          </motion.div>
        ) : (
          <div className="flex items-center justify-center min-h-96">
            <div className="text-center">
              <p className="text-gray-600 text-lg">No listings found</p>
              <p className="text-gray-500 text-sm mt-2">Try adjusting your filters</p>
            </div>
          </div>
        )}
      </div>
    </Container>
  );
}
