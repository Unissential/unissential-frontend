'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Heart, Loader, Plus } from 'lucide-react';
import Link from 'next/link';
import { Container } from '@/components/ui';
import { roommateService, RoommateFilters } from '@/services/api/roommate.service';
import { RoommateProfileDTO } from '@/types/api';
import { useSavedResource } from '@/hooks/useSavedResource';
import { SafeImage } from '@/components/ui/SafeImage';

interface Filters {
  search: string;
  university: string;
  minBudget: string;
  maxBudget: string;
  sleepSchedule: NonNullable<RoommateFilters['sleepSchedule']> | '';
  cleanliness: NonNullable<RoommateFilters['cleanliness']> | '';
  smoking: string;
  sort: NonNullable<RoommateFilters['sort']>;
}

const initialFilters: Filters = {
  search: '',
  university: '',
  minBudget: '',
  maxBudget: '',
  sleepSchedule: '',
  cleanliness: '',
  smoking: '',
  sort: 'newest',
};

function isSleepSchedule(value: string): value is NonNullable<RoommateFilters['sleepSchedule']> {
  return value === 'early_bird' || value === 'night_owl' || value === 'flexible';
}

function isCleanliness(value: string): value is NonNullable<RoommateFilters['cleanliness']> {
  return value === 'very_clean' || value === 'somewhat_clean' || value === 'flexible';
}

function isSort(value: string): value is NonNullable<RoommateFilters['sort']> {
  return (
    value === 'newest' ||
    value === 'budget-asc' ||
    value === 'budget-desc' ||
    value === 'age-asc' ||
    value === 'age-desc'
  );
}

function RoommateSaveButton({ profile }: { profile: RoommateProfileDTO }) {
  const { isSaved, isLoading, error, toggle } = useSavedResource('roommate', profile.id);
  return (
    <div>
      <button
        onClick={() => void toggle()}
        disabled={isLoading}
        aria-label={isSaved ? `Unsave ${profile.user.name}` : `Save ${profile.user.name}`}
        aria-pressed={isSaved}
        className="p-2 rounded-lg bg-gray-100 hover:bg-gray-200 transition-colors disabled:opacity-50"
      >
        <Heart className="w-5 h-5 text-gray-600" fill={isSaved ? 'currentColor' : 'none'} />
      </button>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

export default function RoommatesPage() {
  const [profiles, setProfiles] = useState<RoommateProfileDTO[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [filters, setFilters] = useState<Filters>(initialFilters);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    const loadProfiles = async () => {
      setIsLoading(true);
      setError(null);
      const requestFilters: RoommateFilters = {
        search: filters.search,
        university: filters.university,
        sleepSchedule: filters.sleepSchedule || undefined,
        cleanliness: filters.cleanliness || undefined,
        smoking: filters.smoking ? filters.smoking === 'true' : undefined,
        sort: filters.sort,
      };
      if (filters.minBudget !== '') requestFilters.minBudget = Number(filters.minBudget);
      if (filters.maxBudget !== '') requestFilters.maxBudget = Number(filters.maxBudget);

      try {
        const response = await roommateService.getAllProfiles(currentPage, 12, requestFilters);
        if (!active) return;
        const nextPages = Math.max(1, response.pagination.pages);
        if (currentPage > nextPages) {
          setCurrentPage(nextPages);
          return;
        }
        setProfiles(response.data);
        setPages(nextPages);
      } catch (loadError) {
        if (active)
          setError(loadError instanceof Error ? loadError.message : 'Failed to load profiles');
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void loadProfiles();
    return () => {
      active = false;
    };
  }, [filters, currentPage, reload]);

  const handleFilterChange = <K extends keyof Filters>(key: K, value: Filters[K]) => {
    setFilters((previous) => ({ ...previous, [key]: value }));
    setCurrentPage(1);
  };

  return (
    <Container>
      <div className="py-12 space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-2">
            <h1 className="text-4xl font-bold text-gray-900">Find Your Roommate</h1>
            <p className="text-gray-600">Connect with students looking for housing</p>
          </div>
          <Link
            href="/roommates/create"
            className="px-6 py-3 bg-indigo-600 text-white font-semibold rounded-lg hover:bg-indigo-700 whitespace-nowrap flex items-center justify-center gap-2"
          >
            <Plus className="w-5 h-5" />
            Create or Edit Profile
          </Link>
        </div>

        <section
          aria-label="Roommate filters"
          className="bg-white p-6 rounded-xl border border-gray-200"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <label className="text-sm font-semibold text-gray-900">
              Search profiles
              <input
                type="search"
                placeholder="Name, major, interests or bio"
                value={filters.search}
                onChange={(event) => handleFilterChange('search', event.target.value)}
                className="mt-2 w-full px-4 py-2 border border-gray-300 rounded-lg font-normal"
              />
            </label>
            <label className="text-sm font-semibold text-gray-900">
              University
              <input
                type="search"
                placeholder="Any university"
                value={filters.university}
                onChange={(event) => handleFilterChange('university', event.target.value)}
                className="mt-2 w-full px-4 py-2 border border-gray-300 rounded-lg font-normal"
              />
            </label>
            <label className="text-sm font-semibold text-gray-900">
              Sleep schedule
              <select
                value={filters.sleepSchedule}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === '' || isSleepSchedule(value))
                    handleFilterChange('sleepSchedule', value);
                }}
                className="mt-2 w-full px-4 py-2 border border-gray-300 rounded-lg font-normal"
              >
                <option value="">Any schedule</option>
                <option value="early_bird">Early bird</option>
                <option value="night_owl">Night owl</option>
                <option value="flexible">Flexible</option>
              </select>
            </label>
            <label className="text-sm font-semibold text-gray-900">
              Cleanliness
              <select
                value={filters.cleanliness}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === '' || isCleanliness(value))
                    handleFilterChange('cleanliness', value);
                }}
                className="mt-2 w-full px-4 py-2 border border-gray-300 rounded-lg font-normal"
              >
                <option value="">Any level</option>
                <option value="very_clean">Very clean</option>
                <option value="somewhat_clean">Somewhat clean</option>
                <option value="flexible">Flexible</option>
              </select>
            </label>
            <label className="text-sm font-semibold text-gray-900">
              Smoking
              <select
                value={filters.smoking}
                onChange={(event) => handleFilterChange('smoking', event.target.value)}
                className="mt-2 w-full px-4 py-2 border border-gray-300 rounded-lg font-normal"
              >
                <option value="">Any preference</option>
                <option value="false">Non-smoker</option>
                <option value="true">Smoker</option>
              </select>
            </label>
            <label className="text-sm font-semibold text-gray-900">
              Minimum monthly budget
              <input
                type="number"
                min="0"
                value={filters.minBudget}
                onChange={(event) => handleFilterChange('minBudget', event.target.value)}
                className="mt-2 w-full px-4 py-2 border border-gray-300 rounded-lg font-normal"
              />
            </label>
            <label className="text-sm font-semibold text-gray-900">
              Maximum monthly budget
              <input
                type="number"
                min="0"
                value={filters.maxBudget}
                onChange={(event) => handleFilterChange('maxBudget', event.target.value)}
                className="mt-2 w-full px-4 py-2 border border-gray-300 rounded-lg font-normal"
              />
            </label>
            <label className="text-sm font-semibold text-gray-900">
              Sort by
              <select
                value={filters.sort}
                onChange={(event) => {
                  if (isSort(event.target.value)) handleFilterChange('sort', event.target.value);
                }}
                className="mt-2 w-full px-4 py-2 border border-gray-300 rounded-lg font-normal"
              >
                <option value="newest">Recently joined</option>
                <option value="budget-asc">Budget: low to high</option>
                <option value="budget-desc">Budget: high to low</option>
                <option value="age-asc">Age: low to high</option>
                <option value="age-desc">Age: high to low</option>
              </select>
            </label>
          </div>
          <button
            type="button"
            onClick={() => {
              setFilters(initialFilters);
              setCurrentPage(1);
            }}
            className="mt-4 text-sm font-medium text-indigo-700 hover:text-indigo-900"
          >
            Reset filters
          </button>
        </section>

        {isLoading ? (
          <div className="flex items-center justify-center min-h-64" role="status">
            <Loader className="w-8 h-8 animate-spin text-indigo-600" />
            <span className="ml-3 text-gray-600">Loading profiles...</span>
          </div>
        ) : error ? (
          <div className="text-center py-12">
            <p role="alert" className="text-red-600">
              {error}
            </p>
            <button
              onClick={() => setReload((value) => value + 1)}
              className="mt-3 text-indigo-700 underline"
            >
              Retry
            </button>
          </div>
        ) : profiles.length > 0 ? (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
            >
              {profiles.map((profile) => (
                <article
                  key={profile.id}
                  className="bg-white rounded-xl border border-gray-200 overflow-hidden hover:shadow-lg transition-shadow"
                >
                  <div className="flex h-28 items-center justify-center bg-gradient-to-br from-indigo-500 to-purple-600">
                    <div className="relative h-20 w-20 overflow-hidden rounded-full bg-white/20">
                      {profile.user.profilePicture ? (
                        <SafeImage
                          src={profile.user.profilePicture}
                          alt={profile.user.name}
                          fill
                          unoptimized
                          className="object-cover"
                          fallback={profile.user.name.charAt(0).toUpperCase()}
                          fallbackClassName="text-3xl font-bold text-white"
                        />
                      ) : (
                        <span className="flex h-full items-center justify-center text-3xl font-bold text-white">
                          {profile.user.name.charAt(0).toUpperCase()}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h2 className="text-lg font-bold text-gray-900">{profile.user.name}</h2>
                        <p className="text-sm text-gray-600">
                          {profile.university}
                          {profile.major ? ` · ${profile.major}` : ''}
                        </p>
                      </div>
                      <RoommateSaveButton profile={profile} />
                    </div>
                    <p className="mt-3 text-sm text-gray-700 line-clamp-2">
                      {profile.bio || 'No bio provided.'}
                    </p>
                    <p className="mt-3 text-sm font-semibold text-gray-900">
                      ${profile.budget.toLocaleString()}/month · Age {profile.age}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs text-indigo-800">
                        {profile.sleepSchedule.replace('_', ' ')}
                      </span>
                      <span className="rounded-full bg-gray-100 px-3 py-1 text-xs text-gray-700">
                        {profile.cleanliness.replace('_', ' ')}
                      </span>
                      {profile.interests.slice(0, 3).map((interest) => (
                        <span
                          key={interest}
                          className="rounded-full bg-gray-100 px-3 py-1 text-xs text-gray-700"
                        >
                          {interest}
                        </span>
                      ))}
                    </div>
                    <Link
                      href={`/roommates/${profile.id}`}
                      className="mt-5 block w-full rounded-lg bg-indigo-600 py-2 text-center font-semibold text-white hover:bg-indigo-700"
                    >
                      View Profile
                    </Link>
                  </div>
                </article>
              ))}
            </motion.div>
            {pages > 1 && (
              <nav
                aria-label="Roommate results pages"
                className="flex items-center justify-center gap-4"
              >
                <button
                  onClick={() => setCurrentPage((page) => page - 1)}
                  disabled={currentPage === 1}
                  className="rounded border px-4 py-2 disabled:opacity-50"
                >
                  Previous
                </button>
                <span>
                  Page {currentPage} of {pages}
                </span>
                <button
                  onClick={() => setCurrentPage((page) => page + 1)}
                  disabled={currentPage === pages}
                  className="rounded border px-4 py-2 disabled:opacity-50"
                >
                  Next
                </button>
              </nav>
            )}
          </>
        ) : (
          <div className="text-center py-16">
            <p className="text-gray-600 mb-4">No roommate profiles match these filters.</p>
            <button
              onClick={() => setFilters(initialFilters)}
              className="text-indigo-700 underline"
            >
              Clear filters
            </button>
          </div>
        )}
      </div>
    </Container>
  );
}
