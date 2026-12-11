'use client';

import { motion } from 'framer-motion';
import Image from 'next/image';
import Link from 'next/link';
import { Heart, MapPin } from 'lucide-react';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { savedRoommateService } from '@/services/api/saved-resource.service';
import { RoommateProfileDTO } from '@/types';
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

function SavedRoommatesContent() {
  const [savedRoommates, setSavedRoommates] = useState<RoommateProfileDTO[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [loadError, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const requestKey = `${page}:${revision}`;
  const loading = loadedKey !== requestKey;
  const error = loading ? null : loadError;

  useEffect(() => {
    let active = true;
    savedRoommateService
      .list(page, 12)
      .then((result) => {
        if (!active) return;
        setError(null);
        const maxPages = Math.max(1, result.pagination.pages);
        if (page > maxPages) {
          setPage(maxPages);
          return;
        }
        setSavedRoommates(result.data);
        setTotal(result.pagination.total);
        setPages(maxPages);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load saved roommates');
      })
      .finally(() => {
        if (active) setLoadedKey(requestKey);
      });
    return () => {
      active = false;
    };
  }, [page, requestKey]);

  const handleRemove = async (id: string) => {
    setRemoving(id);
    setError(null);
    try {
      await savedRoommateService.unsave(id);
      setRevision((value) => value + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove saved roommate');
    } finally {
      setRemoving(null);
    }
  };

  return (
    <motion.div variants={container} initial="hidden" animate="show" className="space-y-8">
      {/* Header */}
      <motion.div variants={item} className="space-y-2">
        <h1 className="text-3xl sm:text-4xl font-bold text-neutral-900">Saved Roommates</h1>
        <p className="text-neutral-600">
          {!loading && !error && `${total} saved roommate profile${total !== 1 ? 's' : ''}`}
        </p>
      </motion.div>

      {/* Grid */}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {loading ? (
        <p>Loading saved roommates...</p>
      ) : error ? null : savedRoommates.length > 0 ? (
        <motion.div
          variants={container}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6"
        >
          {savedRoommates.map((roommate) => (
            <motion.div
              key={roommate.id}
              variants={item}
              whileHover={{ y: -4 }}
              className="bg-white rounded-xl border border-neutral-200 overflow-hidden shadow-sm hover:shadow-md transition-all"
            >
              {/* Header Image */}
              <div className="relative bg-gradient-to-r from-primary-500 to-secondary-500 h-24">
                <motion.button
                  whileHover={{ scale: 1.1 }}
                  onClick={() => handleRemove(roommate.id)}
                  disabled={removing === roommate.id}
                  aria-label={`Remove ${roommate.user.name} from saved`}
                  className="absolute top-3 right-3 p-2 bg-white/90 hover:bg-white rounded-full shadow-md"
                >
                  <Heart size={18} className="text-red-500 fill-red-500" />
                </motion.button>
              </div>

              {/* Profile Content */}
              <div className="p-6 -mt-10 space-y-4">
                {/* Avatar and Name */}
                <div className="flex items-start gap-4">
                  {roommate.user.profilePicture ? (
                    <Image
                      src={roommate.user.profilePicture}
                      alt={roommate.user.name}
                      width={80}
                      height={80}
                      unoptimized
                      className="w-20 h-20 rounded-full border-4 border-white shadow-md object-cover"
                    />
                  ) : (
                    <div className="w-20 h-20 rounded-full border-4 border-white shadow-md bg-neutral-100 flex items-center justify-center">
                      {roommate.user.name.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="flex-1 pt-2">
                    <h3 className="font-bold text-neutral-900">{roommate.user.name}</h3>
                  </div>
                </div>

                {/* Details */}
                <div className="space-y-2 pt-2 border-t border-neutral-200">
                  <div className="flex items-start gap-2 text-sm">
                    <MapPin size={16} className="text-neutral-600 flex-shrink-0 mt-0.5" />
                    <span className="text-neutral-700">{roommate.university}</span>
                  </div>
                  {roommate.bio && (
                    <p className="text-xs text-neutral-600 bg-neutral-50 p-2 rounded-lg">
                      {roommate.bio}
                    </p>
                  )}
                </div>

                {/* CTA */}
                <Link
                  href={`/roommates/${roommate.id}`}
                  className="block text-center w-full px-4 py-2.5 bg-primary-600 text-white font-semibold rounded-lg hover:bg-primary-700 transition-colors"
                >
                  View Profile
                </Link>

                <motion.button
                  whileHover={{ scale: 1.02 }}
                  onClick={() => handleRemove(roommate.id)}
                  disabled={removing === roommate.id}
                  className="w-full px-4 py-2.5 border border-neutral-200 text-neutral-700 font-semibold rounded-lg hover:bg-neutral-50 transition-colors"
                >
                  Remove
                </motion.button>
              </div>
            </motion.div>
          ))}
        </motion.div>
      ) : (
        <motion.div variants={item} className="text-center py-16">
          <div className="text-6xl mb-4">👥</div>
          <h3 className="text-2xl font-bold text-neutral-900 mb-2">No saved roommates yet</h3>
          <p className="text-neutral-600 mb-6">
            Browse and save roommate profiles you&apos;re interested in
          </p>
          <Link
            href="/roommates"
            className="inline-flex items-center gap-2 px-6 py-3 bg-primary-600 text-white font-semibold rounded-lg hover:bg-primary-700"
          >
            Explore Roommates →
          </Link>
        </motion.div>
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

export default function SavedRoommatesPage() {
  return (
    <ProtectedRoute>
      <SavedRoommatesContent />
    </ProtectedRoute>
  );
}
