'use client';

import { useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { motion } from 'framer-motion';
import Link from 'next/link';
import { ArrowLeft, Loader, AlertCircle, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Container } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { roommateService } from '@/services/api/roommate.service';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';

const profileSchema = z.object({
  age: z.number().int().min(18).max(100),
  major: z.string().max(120),
  budget: z.number().positive().max(100000),
  sleepSchedule: z.enum(['early_bird', 'night_owl', 'flexible']),
  cleanliness: z.enum(['very_clean', 'somewhat_clean', 'flexible']),
  smoking: z.boolean(),
  partying: z.boolean(),
  bio: z.string().max(1000),
  interests: z.array(z.string().min(1).max(50)).max(30),
});

type ProfileFormData = z.infer<typeof profileSchema>;

const interestOptions = [
  'Gaming',
  'Fitness',
  'Travel',
  'Music',
  'Cooking',
  'Sports',
  'Reading',
  'Art',
  'Technology',
  'Coffee',
];

const defaultValues: ProfileFormData = {
  age: 18,
  major: '',
  budget: 1200,
  sleepSchedule: 'flexible',
  cleanliness: 'flexible',
  smoking: false,
  partying: false,
  bio: '',
  interests: [],
};

function CreateProfileContent() {
  const router = useRouter();
  const { user } = useAuth();
  const { addToast } = useToast();
  const [profileId, setProfileId] = useState<string | null>(null);
  const [isProfileLoading, setIsProfileLoading] = useState(true);
  const [profileLoadError, setProfileLoadError] = useState<string | null>(null);
  const [profileLoadAttempt, setProfileLoadAttempt] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors },
    control,
    setValue,
    reset,
  } = useForm<ProfileFormData>({
    resolver: zodResolver(profileSchema),
    defaultValues,
  });

  useEffect(() => {
    let active = true;
    roommateService
      .getMyProfile()
      .then((profile) => {
        if (!active || !profile) return;
        setProfileId(profile.id);
        reset({
          age: profile.age,
          major: profile.major || '',
          budget: profile.budget,
          sleepSchedule: profile.sleepSchedule,
          cleanliness: profile.cleanliness,
          smoking: profile.smoking,
          partying: profile.partying,
          bio: profile.bio || '',
          interests: profile.interests,
        });
      })
      .catch((loadError: unknown) => {
        if (active) {
          setProfileLoadError(
            loadError instanceof Error ? loadError.message : 'Failed to load your profile'
          );
        }
      })
      .finally(() => {
        if (active) setIsProfileLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reset, profileLoadAttempt]);

  const selectedInterests = useWatch({ control, name: 'interests' });

  const toggleInterest = (interest: string) => {
    const updated = selectedInterests.includes(interest)
      ? selectedInterests.filter((item) => item !== interest)
      : [...selectedInterests, interest];
    setValue('interests', updated, { shouldDirty: true, shouldValidate: true });
  };

  const onSubmit = async (data: ProfileFormData) => {
    setIsSaving(true);
    setError(null);
    const payload = {
      ...data,
      major: data.major.trim() || undefined,
      bio: data.bio.trim() || undefined,
    };
    try {
      const profile = profileId
        ? await roommateService.updateProfile(payload)
        : await roommateService.createProfile(payload);
      addToast(
        profileId ? 'Profile updated successfully!' : 'Profile created successfully!',
        'success'
      );
      router.push(`/roommates/${profile.id}`);
    } catch (saveError) {
      const message = saveError instanceof Error ? saveError.message : 'Failed to save profile';
      setError(message);
      addToast(message, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const deleteProfile = async () => {
    if (
      !profileId ||
      !window.confirm(
        'Delete your roommate profile? Your profile will disappear from discovery and saved roommate lists.'
      )
    ) {
      return;
    }
    setIsDeleting(true);
    setError(null);
    try {
      await roommateService.deleteProfile();
      addToast('Roommate profile deleted.', 'success');
      router.push('/roommates');
    } catch (deleteError) {
      const message =
        deleteError instanceof Error ? deleteError.message : 'Failed to delete profile';
      setError(message);
      addToast(message, 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  if (isProfileLoading) {
    return (
      <div className="flex min-h-64 items-center justify-center" role="status">
        <Loader className="animate-spin" /> Loading profile...
      </div>
    );
  }

  if (profileLoadError) {
    return (
      <Container>
        <div className="mx-auto max-w-xl py-16 text-center">
          <p role="alert" className="text-red-700">
            {profileLoadError}
          </p>
          <button
            type="button"
            onClick={() => {
              setIsProfileLoading(true);
              setProfileLoadError(null);
              setProfileLoadAttempt((attempt) => attempt + 1);
            }}
            className="mt-4 rounded-lg bg-indigo-600 px-5 py-2 font-semibold text-white"
          >
            Retry loading profile
          </button>
        </div>
      </Container>
    );
  }

  return (
    <Container>
      <div className="py-12 max-w-2xl">
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-8"
        >
          <Link
            href="/roommates"
            className="flex items-center gap-2 text-indigo-600 hover:text-indigo-700 mb-4"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Roommates
          </Link>
          <h1 className="text-4xl font-bold text-gray-900 mb-2">
            {profileId ? 'Edit Your Profile' : 'Create Your Profile'}
          </h1>
          <p className="text-gray-600">Share your roommate preferences with other students.</p>
        </motion.div>

        {error && (
          <div
            role="alert"
            className="mb-6 p-4 rounded-lg bg-red-50 border border-red-200 flex items-center gap-3"
          >
            <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0" />
            <p className="text-sm text-red-700">{error}</p>
          </div>
        )}

        <motion.form
          onSubmit={handleSubmit(onSubmit)}
          className="space-y-6 bg-white p-6 rounded-xl border border-gray-200"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
        >
          <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 text-sm text-blue-900">
            <strong>Name:</strong> {user?.name}
            <br />
            <strong>University:</strong> {user?.university}
            <p className="mt-2">Your university is taken from your verified account.</p>
          </div>

          <label className="block text-sm font-semibold text-gray-900">
            Age *
            <input
              {...register('age', { valueAsNumber: true })}
              type="number"
              min="18"
              max="100"
              className="mt-2 w-full rounded-lg border border-gray-300 px-4 py-2"
            />
            {errors.age && (
              <span className="mt-1 block text-sm text-red-600">{errors.age.message}</span>
            )}
          </label>

          <label className="block text-sm font-semibold text-gray-900">
            Major
            <input
              {...register('major')}
              maxLength={120}
              className="mt-2 w-full rounded-lg border border-gray-300 px-4 py-2"
            />
            {errors.major && (
              <span className="mt-1 block text-sm text-red-600">{errors.major.message}</span>
            )}
          </label>

          <label className="block text-sm font-semibold text-gray-900">
            Monthly Budget *
            <span className="relative mt-2 block">
              <span className="absolute left-4 top-2 text-gray-500">$</span>
              <input
                {...register('budget', { valueAsNumber: true })}
                type="number"
                min="1"
                max="100000"
                className="w-full rounded-lg border border-gray-300 py-2 pl-8 pr-4"
              />
            </span>
            {errors.budget && (
              <span className="mt-1 block text-sm text-red-600">{errors.budget.message}</span>
            )}
          </label>

          <label className="block text-sm font-semibold text-gray-900">
            Sleep Schedule *
            <select
              {...register('sleepSchedule')}
              className="mt-2 w-full rounded-lg border border-gray-300 px-4 py-2"
            >
              <option value="early_bird">Early bird</option>
              <option value="night_owl">Night owl</option>
              <option value="flexible">Flexible</option>
            </select>
          </label>

          <label className="block text-sm font-semibold text-gray-900">
            Cleanliness *
            <select
              {...register('cleanliness')}
              className="mt-2 w-full rounded-lg border border-gray-300 px-4 py-2"
            >
              <option value="very_clean">Very clean</option>
              <option value="somewhat_clean">Somewhat clean</option>
              <option value="flexible">Flexible</option>
            </select>
          </label>

          <div className="space-y-3">
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input
                {...register('smoking')}
                type="checkbox"
                className="h-4 w-4 rounded border-gray-300 text-indigo-600"
              />
              I smoke
            </label>
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input
                {...register('partying')}
                type="checkbox"
                className="h-4 w-4 rounded border-gray-300 text-indigo-600"
              />
              I enjoy hosting or attending parties
            </label>
          </div>

          <label className="block text-sm font-semibold text-gray-900">
            About you
            <textarea
              {...register('bio')}
              maxLength={1000}
              rows={4}
              className="mt-2 w-full rounded-lg border border-gray-300 px-4 py-2"
            />
            {errors.bio && (
              <span className="mt-1 block text-sm text-red-600">{errors.bio.message}</span>
            )}
          </label>

          <fieldset>
            <legend className="mb-3 text-sm font-semibold text-gray-900">Interests</legend>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
              {interestOptions.map((interest) => {
                const selected = selectedInterests.includes(interest);
                return (
                  <button
                    key={interest}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleInterest(interest)}
                    className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${selected ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
                  >
                    {interest}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <button
            type="submit"
            disabled={isSaving || isDeleting}
            className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-400 text-white font-semibold rounded-lg flex items-center justify-center gap-2"
          >
            {isSaving && <Loader className="w-5 h-5 animate-spin" />}
            {isSaving ? 'Saving...' : profileId ? 'Save Changes' : 'Create Profile'}
          </button>

          {profileId && (
            <button
              type="button"
              onClick={() => void deleteProfile()}
              disabled={isSaving || isDeleting}
              className="w-full py-3 border border-red-300 text-red-700 hover:bg-red-50 disabled:opacity-50 font-semibold rounded-lg flex items-center justify-center gap-2"
            >
              <Trash2 className="h-4 w-4" />
              {isDeleting ? 'Deleting...' : 'Delete Profile'}
            </button>
          )}
        </motion.form>
      </div>
    </Container>
  );
}

export default function CreateProfilePage() {
  return (
    <ProtectedRoute>
      <CreateProfileContent />
    </ProtectedRoute>
  );
}
