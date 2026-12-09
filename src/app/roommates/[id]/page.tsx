'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Heart, MessageCircle, Share2, Loader } from 'lucide-react';
import { RoommateProfileDTO } from '@/types/api';
import { roommateService } from '@/services/api/roommate.service';
import { useSavedResource } from '@/hooks/useSavedResource';
import { useAuth } from '@/contexts/AuthContext';
import { messagingService } from '@/services/api/messaging.service';
import { SafeImage } from '@/components/ui/SafeImage';

export default function RoommateDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const roommateId = params.id;
  const { user } = useAuth();
  const [profile, setProfile] = useState<RoommateProfileDTO | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [shareMessage, setShareMessage] = useState<string | null>(null);
  const [messageError, setMessageError] = useState<string | null>(null);
  const [isStartingConversation, setIsStartingConversation] = useState(false);
  const {
    isSaved,
    isLoading: isSaving,
    error: saveError,
    toggle,
  } = useSavedResource('roommate', roommateId, Boolean(roommateId));

  useEffect(() => {
    let active = true;
    roommateService
      .getProfileById(roommateId)
      .then((data) => {
        if (active) setProfile(data);
      })
      .catch((loadError: unknown) => {
        if (active)
          setError(loadError instanceof Error ? loadError.message : 'Failed to load profile');
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [roommateId]);

  const shareProfile = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: `${profile?.user.name}'s roommate profile`, url });
      } else {
        await navigator.clipboard.writeText(url);
        setShareMessage('Profile link copied.');
      }
    } catch (shareError) {
      if (shareError instanceof Error && shareError.name !== 'AbortError') {
        setShareMessage('Unable to share this profile from your browser.');
      }
    }
  };

  const startConversation = async () => {
    if (!user) {
      router.push('/login?next=%2Fdashboard%2Fmessages');
      return;
    }
    if (!profile || user.id === profile.user.id) return;
    setIsStartingConversation(true);
    setMessageError(null);
    try {
      const conversation = await messagingService.createConversation({
        contextType: 'roommate',
        resourceId: profile.id,
      });
      router.push(`/dashboard/messages?conversation=${encodeURIComponent(conversation.id)}`);
    } catch (error) {
      setMessageError(error instanceof Error ? error.message : 'Unable to start a conversation');
    } finally {
      setIsStartingConversation(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center" role="status">
        <Loader className="animate-spin" /> <span className="ml-3">Loading profile...</span>
      </div>
    );
  }

  if (!profile) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-neutral-50 px-4">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-neutral-900">
            {error || 'Roommate profile not found'}
          </h1>
          <button
            onClick={() => router.push('/roommates')}
            className="mt-4 rounded-lg bg-primary-600 px-6 py-2 font-semibold text-white"
          >
            Back to Roommates
          </button>
        </div>
      </main>
    );
  }

  const isOwner = user?.id === profile.user.id;

  return (
    <main className="min-h-screen bg-gradient-to-b from-neutral-50 to-white">
      <div className="border-b border-neutral-200 bg-white/90">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4 sm:px-6">
          <Link
            href="/roommates"
            className="flex items-center gap-2 font-semibold text-primary-700"
          >
            <ArrowLeft size={20} /> Back to Roommates
          </Link>
          {isOwner && (
            <Link
              href="/roommates/create"
              className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"
            >
              Edit profile
            </Link>
          )}
        </div>
      </div>

      <div className="mx-auto grid max-w-5xl grid-cols-1 gap-8 px-4 py-8 sm:px-6 lg:grid-cols-3">
        <section className="space-y-6 lg:col-span-2">
          <div className="relative flex min-h-72 items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 sm:min-h-96">
            {profile.user.profilePicture ? (
              <SafeImage
                src={profile.user.profilePicture}
                alt={profile.user.name}
                fill
                unoptimized
                className="object-cover"
                fallback={profile.user.name.charAt(0).toUpperCase()}
                fallbackClassName="bg-gradient-to-br from-indigo-500 to-purple-600 text-8xl font-bold text-white"
              />
            ) : (
              <span className="text-8xl font-bold text-white" aria-hidden="true">
                {profile.user.name.charAt(0).toUpperCase()}
              </span>
            )}
          </div>

          <div className="rounded-2xl border border-neutral-200 bg-white p-6 sm:p-8">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h1 className="text-3xl font-bold text-neutral-900">{profile.user.name}</h1>
                <p className="mt-1 text-neutral-600">
                  {profile.university}
                  {profile.major ? ` · ${profile.major}` : ''}
                </p>
                <p className="mt-2 text-sm text-neutral-500">
                  {profile.user.isVerified ? 'Verified student' : 'Student'}
                </p>
              </div>
              <div className="flex gap-2">
                {!isOwner && (
                  <>
                    <button
                      onClick={() => void startConversation()}
                      disabled={isStartingConversation}
                      className="flex items-center gap-2 rounded-lg bg-primary-600 px-4 py-2 font-medium text-white hover:bg-primary-700 disabled:opacity-50"
                    >
                      <MessageCircle size={18} />
                      {isStartingConversation ? 'Opening...' : 'Message'}
                    </button>
                    <button
                      onClick={() => void toggle()}
                      disabled={isSaving}
                      aria-label={isSaved ? 'Unsave roommate' : 'Save roommate'}
                      aria-pressed={isSaved}
                      className="flex items-center gap-2 rounded-lg border border-neutral-300 px-4 py-2 font-medium hover:bg-neutral-50 disabled:opacity-50"
                    >
                      <Heart size={18} className={isSaved ? 'fill-red-500 text-red-500' : ''} />
                      {isSaved ? 'Saved' : 'Save'}
                    </button>
                  </>
                )}
                <button
                  onClick={() => void shareProfile()}
                  className="rounded-lg border border-neutral-300 p-2 hover:bg-neutral-50"
                  aria-label="Share profile"
                >
                  <Share2 size={18} />
                </button>
              </div>
            </div>

            {saveError && (
              <p role="alert" className="mt-3 text-sm text-red-600">
                {saveError}
              </p>
            )}
            {messageError && (
              <p role="alert" className="mt-3 text-sm text-red-600">
                {messageError}
              </p>
            )}
            {shareMessage && (
              <p role="status" className="mt-3 text-sm text-neutral-600">
                {shareMessage}
              </p>
            )}

            <div className="mt-8 grid grid-cols-1 gap-4 border-y border-neutral-200 py-6 sm:grid-cols-2">
              <div>
                <p className="text-sm text-neutral-500">Monthly budget</p>
                <p className="mt-1 text-xl font-semibold text-neutral-900">
                  ${profile.budget.toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-sm text-neutral-500">Age</p>
                <p className="mt-1 text-xl font-semibold text-neutral-900">{profile.age}</p>
              </div>
              <div>
                <p className="text-sm text-neutral-500">Sleep schedule</p>
                <p className="mt-1 font-semibold capitalize text-neutral-900">
                  {profile.sleepSchedule.replace(/_/g, ' ')}
                </p>
              </div>
              <div>
                <p className="text-sm text-neutral-500">Cleanliness</p>
                <p className="mt-1 font-semibold capitalize text-neutral-900">
                  {profile.cleanliness.replace(/_/g, ' ')}
                </p>
              </div>
              <div>
                <p className="text-sm text-neutral-500">Smoking</p>
                <p className="mt-1 font-semibold text-neutral-900">
                  {profile.smoking ? 'Smokes' : 'Non-smoker'}
                </p>
              </div>
              <div>
                <p className="text-sm text-neutral-500">Partying</p>
                <p className="mt-1 font-semibold text-neutral-900">
                  {profile.partying ? 'Enjoys parties' : 'Does not party'}
                </p>
              </div>
            </div>

            <section className="mt-6">
              <h2 className="text-xl font-bold text-neutral-900">About</h2>
              <p className="mt-2 whitespace-pre-wrap text-neutral-700">
                {profile.bio || 'This student has not added a bio yet.'}
              </p>
            </section>

            <section className="mt-6">
              <h2 className="text-xl font-bold text-neutral-900">Interests</h2>
              {profile.interests.length ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {profile.interests.map((interest) => (
                    <span
                      key={interest}
                      className="rounded-full bg-indigo-50 px-3 py-1 text-sm text-indigo-800"
                    >
                      {interest}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="mt-2 text-neutral-600">No interests listed.</p>
              )}
            </section>
          </div>
        </section>

        <aside className="h-fit rounded-2xl border border-neutral-200 bg-white p-6">
          <h2 className="text-lg font-bold text-neutral-900">Roommate details</h2>
          <p className="mt-3 text-sm leading-6 text-neutral-600">
            Profile details are provided by the student. Location, move-in date, and availability
            are not part of the current roommate profile data.
          </p>
          {isOwner && (
            <Link
              href="/roommates/create"
              className="mt-5 block rounded-lg bg-primary-600 px-4 py-3 text-center font-semibold text-white hover:bg-primary-700"
            >
              Update your preferences
            </Link>
          )}
        </aside>
      </div>
    </main>
  );
}
