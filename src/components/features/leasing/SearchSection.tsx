'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { Search, Filter, Plus } from 'lucide-react';
import { useDebounce } from '@/hooks/useDebounce';
import { ListingFilters } from '@/services/api/listing.service';

interface SearchSectionProps {
  initialFilters: ListingFilters;
  onFilterChange: (filters: ListingFilters) => void;
}

const leaseDurationOptions = [
  { id: 'all', label: 'All Durations', value: '' },
  { id: 'flexible', label: 'Flexible', value: 'flexible' },
  { id: '3-months', label: '3 Months', value: '3-months' },
  { id: '6-months', label: '6 Months', value: '6-months' },
  { id: '12-months', label: '12 Months', value: '12-months' },
] as const;

const sortOptions = [
  { id: 'newest', label: 'Newest First', value: 'newest' },
  { id: 'price-asc', label: 'Price: Low to High', value: 'price-asc' },
  { id: 'price-desc', label: 'Price: High to Low', value: 'price-desc' },
] as const;

function parseBooleanFilter(value: string) {
  if (value === 'all') return undefined;
  return value === 'true';
}

export const SearchSection: React.FC<SearchSectionProps> = ({
  initialFilters,
  onFilterChange,
}) => {
  const router = useRouter();
  const [searchInput, setSearchInput] = useState(initialFilters.search ?? '');
  const [location, setLocation] = useState(initialFilters.location ?? '');
  const [university, setUniversity] = useState(initialFilters.university ?? '');
  const [amenitiesInput, setAmenitiesInput] = useState(initialFilters.amenities?.join(', ') ?? '');
  const [bedrooms, setBedrooms] = useState(initialFilters.bedrooms?.toString() ?? '');
  const [bathrooms, setBathrooms] = useState(initialFilters.bathrooms?.toString() ?? '');
  const [selectedDuration, setSelectedDuration] = useState(initialFilters.leaseDuration ?? '');
  const [minPrice, setMinPrice] = useState(initialFilters.minPrice?.toString() ?? '');
  const [maxPrice, setMaxPrice] = useState(initialFilters.maxPrice?.toString() ?? '');
  const [petFriendly, setPetFriendly] = useState(
    initialFilters.petFriendly === undefined ? 'all' : String(initialFilters.petFriendly)
  );
  const [furnished, setFurnished] = useState(
    initialFilters.furnished === undefined ? 'all' : String(initialFilters.furnished)
  );
  const [availability, setAvailability] = useState(
    initialFilters.isAvailable === 'all'
      ? 'all'
      : initialFilters.isAvailable === false
        ? 'unavailable'
        : 'available'
  );
  const [sortBy, setSortBy] = useState<ListingFilters['sort']>(initialFilters.sort ?? 'newest');
  const [showFilters, setShowFilters] = useState(false);
  const debouncedSearchQuery = useDebounce(searchInput, 300);

  useEffect(() => {
    const amenities = amenitiesInput
      .split(',')
      .map((amenity) => amenity.trim())
      .filter(Boolean);

    onFilterChange({
      search: debouncedSearchQuery.trim() || undefined,
      location: location.trim() || undefined,
      university: university.trim() || undefined,
      amenities: amenities.length ? amenities : undefined,
      bedrooms: bedrooms ? Number(bedrooms) : undefined,
      bathrooms: bathrooms ? Number(bathrooms) : undefined,
      leaseDuration: selectedDuration
        ? (selectedDuration as Exclude<ListingFilters['leaseDuration'], undefined>)
        : undefined,
      minPrice: minPrice ? Number(minPrice) : undefined,
      maxPrice: maxPrice ? Number(maxPrice) : undefined,
      petFriendly: parseBooleanFilter(petFriendly),
      furnished: parseBooleanFilter(furnished),
      isAvailable:
        availability === 'all' ? 'all' : availability === 'unavailable' ? false : true,
      sort: sortBy,
    });
  }, [
    amenitiesInput,
    availability,
    bathrooms,
    bedrooms,
    debouncedSearchQuery,
    furnished,
    location,
    maxPrice,
    minPrice,
    onFilterChange,
    petFriendly,
    selectedDuration,
    sortBy,
    university,
  ]);

  const clearFilters = () => {
    setSearchInput('');
    setLocation('');
    setUniversity('');
    setAmenitiesInput('');
    setBedrooms('');
    setBathrooms('');
    setSelectedDuration('');
    setMinPrice('');
    setMaxPrice('');
    setPetFriendly('all');
    setFurnished('all');
    setAvailability('available');
    setSortBy('newest');
  };

  return (
    <div className="py-8 md:py-12 relative z-10">
      <div className="mb-8">
        <div className="relative">
          <Search
            className="absolute left-4 top-1/2 -translate-y-1/2 text-neutral-400 pointer-events-none"
            size={20}
          />
          <input
            type="search"
            aria-label="Search housing listings"
            placeholder="Search listings, location, university..."
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            className="w-full pl-12 pr-4 py-4 rounded-xl border border-neutral-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-500/10 outline-none transition-all text-neutral-900 placeholder-neutral-500"
          />
        </div>
      </div>

      <div className="flex flex-col md:flex-row items-start md:items-center gap-4 mb-8">
        <div className="flex items-center gap-3 flex-wrap">
          {leaseDurationOptions.map((option) => (
            <motion.button
              key={option.id}
              type="button"
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              onClick={() => setSelectedDuration(option.value)}
              className={`px-4 py-2 rounded-full font-medium text-sm whitespace-nowrap transition-all ${
                selectedDuration === option.value
                  ? 'bg-primary-600 text-white shadow-md'
                  : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
              }`}
            >
              {option.label}
            </motion.button>
          ))}
        </div>

        <div className="flex-1" />

        <label className="sr-only" htmlFor="listing-sort">
          Sort listings
        </label>
        <select
          id="listing-sort"
          value={sortBy}
          onChange={(event) => setSortBy(event.target.value as ListingFilters['sort'])}
          className="px-4 py-2 rounded-lg border border-neutral-200 bg-white text-neutral-700 font-medium text-sm hover:border-primary-300 focus:outline-none focus:ring-2 focus:ring-primary-500/10 transition-all cursor-pointer"
        >
          {sortOptions.map((option) => (
            <option key={option.id} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-3 w-full md:w-auto">
          <motion.button
            type="button"
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => setShowFilters(!showFilters)}
            aria-expanded={showFilters}
            className="flex items-center gap-2 px-4 py-2 rounded-lg border border-neutral-200 hover:bg-neutral-50 transition-colors text-sm font-medium"
          >
            <Filter size={18} />
            <span>Filters</span>
          </motion.button>

          <motion.button
            type="button"
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => router.push('/leasing/create')}
            className="flex items-center gap-2 px-6 py-2 bg-primary-600 hover:bg-primary-700 text-white rounded-lg font-medium text-sm transition-colors shadow-md hover:shadow-lg"
          >
            <Plus size={18} />
            <span>Post Property</span>
          </motion.button>
        </div>
      </div>

      <motion.div
        initial={false}
        animate={{ height: showFilters ? 'auto' : 0, opacity: showFilters ? 1 : 0 }}
        transition={{ duration: 0.3 }}
        className="overflow-hidden relative z-20"
      >
        <div className="bg-gradient-to-br from-neutral-50 to-white border border-neutral-200 rounded-xl p-6 mb-8 shadow-sm">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
            <label className="text-sm font-semibold text-neutral-900">
              Location
              <input
                type="search"
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                className="mt-2 w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm font-normal"
              />
            </label>
            <label className="text-sm font-semibold text-neutral-900">
              University
              <input
                type="search"
                value={university}
                onChange={(event) => setUniversity(event.target.value)}
                className="mt-2 w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm font-normal"
              />
            </label>
            <div>
              <label className="block text-sm font-semibold text-neutral-900">Monthly rent</label>
              <div className="grid grid-cols-2 gap-2 mt-2">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  aria-label="Minimum monthly rent"
                  placeholder="Min"
                  value={minPrice}
                  onChange={(event) => setMinPrice(event.target.value)}
                  className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  aria-label="Maximum monthly rent"
                  placeholder="Max"
                  value={maxPrice}
                  onChange={(event) => setMaxPrice(event.target.value)}
                  className="w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm"
                />
              </div>
            </div>
            <label className="text-sm font-semibold text-neutral-900">
              Bedrooms
              <input
                type="number"
                min="1"
                max="50"
                step="1"
                value={bedrooms}
                onChange={(event) => setBedrooms(event.target.value)}
                className="mt-2 w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm font-normal"
              />
            </label>
            <label className="text-sm font-semibold text-neutral-900">
              Bathrooms
              <input
                type="number"
                min="1"
                max="50"
                step="1"
                value={bathrooms}
                onChange={(event) => setBathrooms(event.target.value)}
                className="mt-2 w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm font-normal"
              />
            </label>
            <label className="text-sm font-semibold text-neutral-900">
              Amenities
              <input
                type="text"
                value={amenitiesInput}
                onChange={(event) => setAmenitiesInput(event.target.value)}
                placeholder="WiFi, Parking"
                className="mt-2 w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm font-normal"
              />
              <span className="block mt-1 text-xs font-normal text-neutral-500">
                Enter all required amenities, separated by commas.
              </span>
            </label>
            <label className="text-sm font-semibold text-neutral-900">
              Furnishing
              <select
                value={furnished}
                onChange={(event) => setFurnished(event.target.value)}
                className="mt-2 w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm font-normal"
              >
                <option value="all">Any</option>
                <option value="true">Furnished</option>
                <option value="false">Unfurnished</option>
              </select>
            </label>
            <label className="text-sm font-semibold text-neutral-900">
              Pet policy
              <select
                value={petFriendly}
                onChange={(event) => setPetFriendly(event.target.value)}
                className="mt-2 w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm font-normal"
              >
                <option value="all">Any</option>
                <option value="true">Pet friendly</option>
                <option value="false">No pets</option>
              </select>
            </label>
            <label className="text-sm font-semibold text-neutral-900">
              Availability
              <select
                value={availability}
                onChange={(event) => setAvailability(event.target.value)}
                className="mt-2 w-full px-3 py-2 border border-neutral-200 rounded-lg text-sm font-normal"
              >
                <option value="available">Available only</option>
                <option value="unavailable">Unavailable only</option>
                <option value="all">All listings</option>
              </select>
            </label>
            <div className="flex flex-col justify-end">
              <p className="text-xs text-neutral-500 mb-3">
                Property type filtering is not supported by the current listing data model.
              </p>
              <motion.button
                type="button"
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                onClick={clearFilters}
                className="w-full px-4 py-2 border border-neutral-300 text-neutral-700 rounded-lg font-medium text-sm hover:bg-white transition-colors"
              >
                Clear All
              </motion.button>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
