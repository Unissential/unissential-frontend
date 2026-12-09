'use client';

import Link from 'next/link';
import { Heart } from 'lucide-react';
import { RoommateProfileDTO } from '@/types/api';
import { useSavedResource } from '@/hooks/useSavedResource';
import { SafeImage } from '@/components/ui/SafeImage';

export function RoommateCard({ roommate }: { roommate: RoommateProfileDTO }) {
  const { isSaved, isLoading, error, toggle } = useSavedResource('roommate', roommate.id);

  return (
    <article className="overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-lg transition-shadow hover:shadow-2xl">
      <div className="relative flex h-48 items-center justify-center bg-gradient-to-br from-primary-400 to-primary-600">
        {roommate.user.profilePicture ? (
          <SafeImage
            src={roommate.user.profilePicture}
            alt={roommate.user.name}
            width={400}
            height={224}
            unoptimized
            className="h-full w-full object-cover"
            fallback={roommate.user.name.charAt(0).toUpperCase()}
            fallbackClassName="h-full w-full bg-gradient-to-br from-primary-400 to-primary-600 text-6xl font-bold text-white"
          />
        ) : (
          <span className="text-6xl font-bold text-white" aria-hidden="true">
            {roommate.user.name.charAt(0).toUpperCase()}
          </span>
        )}
        <button
          type="button"
          onClick={() => void toggle()}
          disabled={isLoading}
          aria-label={isSaved ? `Unsave ${roommate.user.name}` : `Save ${roommate.user.name}`}
          aria-pressed={isSaved}
          className="absolute right-3 top-3 rounded-full bg-white/90 p-2 disabled:opacity-50"
        >
          <Heart size={20} className={isSaved ? 'fill-red-500 text-red-500' : 'text-neutral-600'} />
        </button>
      </div>
      <div className="flex flex-col gap-3 p-4">
        <div>
          <h3 className="text-lg font-bold text-neutral-900">{roommate.user.name}</h3>
          <p className="text-sm text-neutral-600">
            {roommate.major ? `${roommate.major} · ` : ''}
            {roommate.university}
          </p>
        </div>
        <p className="text-sm font-semibold text-neutral-800">
          Age {roommate.age} · ${roommate.budget.toLocaleString()}/month
        </p>
        <p className="line-clamp-2 min-h-10 text-sm text-neutral-600">
          {roommate.bio || 'This student has not added a bio yet.'}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {roommate.interests.slice(0, 3).map((interest) => (
            <span
              key={interest}
              className="rounded-full bg-primary-50 px-2.5 py-1 text-xs font-medium text-primary-700"
            >
              {interest}
            </span>
          ))}
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
        <Link
          href={`/roommates/${roommate.id}`}
          className="mt-2 block w-full rounded-lg bg-primary-600 px-4 py-2 text-center text-sm font-semibold text-white hover:bg-primary-700"
        >
          View Profile
        </Link>
      </div>
    </article>
  );
}
