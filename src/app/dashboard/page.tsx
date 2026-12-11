'use client';

import { motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Clock3, Loader, RefreshCw } from 'lucide-react';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { EmptyState, StatsCard } from '@/components/dashboard';
import { useAuth } from '@/contexts/AuthContext';
import { dashboardService, DashboardSummary } from '@/services/api/dashboard.service';

const container = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.1 } },
};

const item = {
  hidden: { opacity: 0, y: 20 },
  show: { opacity: 1, y: 0 },
};

function DashboardContent() {
  const { user } = useAuth();
  const userId = user?.id;
  const [loadedSummary, setSummary] = useState<DashboardSummary | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [loadError, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const requestKey = userId ? `${userId}:${retryCount}` : null;
  const isLoading = requestKey !== null && loadedKey !== requestKey;
  const summary = requestKey !== null && loadedKey === requestKey ? loadedSummary : null;
  const error = requestKey !== null && loadedKey === requestKey ? loadError : null;

  useEffect(() => {
    let active = true;
    if (!requestKey) return;
    dashboardService
      .getSummary()
      .then((data) => {
        if (active) {
          setSummary(data);
          setError(null);
        }
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'Failed to load dashboard');
        }
      })
      .finally(() => {
        if (active) setLoadedKey(requestKey);
      });

    return () => {
      active = false;
    };
  }, [requestKey]);

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center" role="status">
        <div className="text-center">
          <Loader className="mx-auto mb-4 h-8 w-8 animate-spin text-indigo-600" />
          <p className="text-gray-600">Loading dashboard...</p>
        </div>
      </div>
    );
  }

  if (error || !summary) {
    return (
      <div className="mx-auto max-w-xl space-y-4 py-16 text-center">
        <p role="alert" className="text-red-700">
          {error || 'Dashboard data is unavailable.'}
        </p>
        <button
          type="button"
          onClick={() => setRetryCount((count) => count + 1)}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2 font-semibold text-white hover:bg-indigo-700"
        >
          <RefreshCw className="h-4 w-4" />
          Retry
        </button>
      </div>
    );
  }

  const firstName = summary.user.name.trim().split(/\s+/)[0] || summary.user.name;

  return (
    <motion.div variants={container} initial="hidden" animate="show" className="space-y-8">
      <motion.div variants={item} className="space-y-2">
        <h1 className="text-3xl font-bold text-neutral-900 sm:text-4xl">
          Welcome back, {firstName}!
        </h1>
        <p className="text-neutral-600">Your student living activity and resources.</p>
      </motion.div>

      <motion.section
        variants={item}
        aria-label="Account overview"
        className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4"
      >
        <StatsCard
          label="My Property Listings"
          value={summary.listings.total}
          icon="🏠"
          href="/dashboard/my-listings"
          description={`${summary.listings.active} active · ${summary.listings.inactive} inactive`}
        />
        <StatsCard
          label="My Marketplace Products"
          value={summary.products.total}
          icon="🛍️"
          href="/dashboard/my-products"
          description={`${summary.products.available} available · ${summary.products.sold} sold`}
        />
        <StatsCard
          label="Roommate Profile"
          value={summary.roommateProfile ? 1 : 0}
          icon="👥"
          href="/roommates/create"
          description={summary.roommateProfile ? 'Active in roommate discovery' : 'Not created'}
        />
        <StatsCard
          label="Saved Resources"
          value={summary.savedResources.total}
          icon="❤️"
          href="/dashboard/saved-listings"
          description={`${summary.savedResources.listings} properties · ${summary.savedResources.products} products · ${summary.savedResources.roommates} roommates`}
        />
      </motion.section>

      <motion.section variants={item} className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Link
          href="/leasing/create"
          className="group rounded-xl bg-gradient-to-br from-indigo-600 to-indigo-700 p-6 text-white shadow-lg transition hover:scale-[1.02] hover:shadow-xl"
        >
          <h2 className="mb-2 text-lg font-semibold">Post a Property</h2>
          <p className="mb-4 text-sm text-indigo-100">Create or manage your housing listing.</p>
          <span className="inline-flex items-center gap-2 text-sm font-medium">
            Get started{' '}
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
          </span>
        </Link>
        <Link
          href="/marketplace/create"
          className="group rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 p-6 text-white shadow-lg transition hover:scale-[1.02] hover:shadow-xl"
        >
          <h2 className="mb-2 text-lg font-semibold">Sell an Item</h2>
          <p className="mb-4 text-sm text-orange-100">List and manage your marketplace products.</p>
          <span className="inline-flex items-center gap-2 text-sm font-medium">
            Start selling{' '}
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
          </span>
        </Link>
        <Link
          href="/roommates/create"
          className="group rounded-xl bg-gradient-to-br from-purple-600 to-indigo-700 p-6 text-white shadow-lg transition hover:scale-[1.02] hover:shadow-xl"
        >
          <h2 className="mb-2 text-lg font-semibold">
            {summary.roommateProfile ? 'Manage Roommate Profile' : 'Create Roommate Profile'}
          </h2>
          <p className="mb-4 text-sm text-indigo-100">
            {summary.roommateProfile
              ? 'Review, edit, or remove your discovery profile.'
              : 'Share your preferences with other students.'}
          </p>
          <span className="inline-flex items-center gap-2 text-sm font-medium">
            {summary.roommateProfile ? 'Manage profile' : 'Create profile'}
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
          </span>
        </Link>
      </motion.section>

      <motion.section
        variants={item}
        className="grid grid-cols-1 gap-6 rounded-xl border border-neutral-200 bg-white p-6 md:grid-cols-2"
      >
        <div>
          <h2 className="text-xl font-bold text-neutral-900">Account Profile</h2>
          <dl className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-neutral-500">Name</dt>
              <dd className="break-words font-medium text-neutral-900">{summary.user.name}</dd>
            </div>
            <div>
              <dt className="text-neutral-500">Email</dt>
              <dd className="break-words font-medium text-neutral-900">{summary.user.email}</dd>
            </div>
            <div>
              <dt className="text-neutral-500">University</dt>
              <dd className="break-words font-medium text-neutral-900">
                {summary.user.university}
              </dd>
            </div>
            <div>
              <dt className="text-neutral-500">Account status</dt>
              <dd className="font-medium text-neutral-900">
                {summary.user.isVerified ? 'Verified' : 'Unverified'}
              </dd>
            </div>
          </dl>
          {summary.user.bio && (
            <p className="mt-3 break-words text-sm text-neutral-600">{summary.user.bio}</p>
          )}
        </div>
        <div className="flex flex-col justify-center gap-3 rounded-lg bg-neutral-50 p-5">
          <h3 className="font-semibold text-neutral-900">Manage your resources</h3>
          <div className="flex flex-wrap gap-3 text-sm">
            <Link
              href="/dashboard/my-listings"
              className="font-medium text-indigo-600 hover:underline"
            >
              Property listings
            </Link>
            <Link
              href="/dashboard/my-products"
              className="font-medium text-indigo-600 hover:underline"
            >
              Marketplace products
            </Link>
            <Link href="/roommates/create" className="font-medium text-indigo-600 hover:underline">
              Roommate profile
            </Link>
            <Link
              href="/dashboard/settings"
              className="font-medium text-indigo-600 hover:underline"
            >
              Account settings
            </Link>
          </div>
        </div>
      </motion.section>

      <motion.section variants={item} className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-neutral-900">Recent Activity</h2>
            <p className="text-sm text-neutral-600">
              Recent records from your account, not a complete history.
            </p>
          </div>
          <Clock3 className="h-5 w-5 text-neutral-500" aria-hidden="true" />
        </div>
        {summary.recentActivity.length ? (
          <ul className="divide-y divide-neutral-200 rounded-xl border border-neutral-200 bg-white">
            {summary.recentActivity.map((activity) => (
              <li
                key={activity.id}
                className="flex flex-col gap-1 px-4 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <Link
                  href={activity.href}
                  className="break-words font-medium text-neutral-900 hover:text-indigo-700"
                >
                  {activity.title}
                </Link>
                <time dateTime={activity.createdAt} className="shrink-0 text-sm text-neutral-500">
                  {new Date(activity.createdAt).toLocaleString()}
                </time>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            title="No recent activity"
            description="Create a listing or save a resource to see activity here."
            action={{ label: 'Explore housing', href: '/leasing' }}
          />
        )}
      </motion.section>
    </motion.div>
  );
}

export default function DashboardPage() {
  return (
    <ProtectedRoute>
      <DashboardContent />
    </ProtectedRoute>
  );
}
