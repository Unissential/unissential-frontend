'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Loader, Users, Heart, ShieldCheck } from 'lucide-react';
import { RoommateCard } from '@/components/common';
import { roommateService } from '@/services/api/roommate.service';
import { RoommateProfileDTO } from '@/types/api';

export function RoommateMatchingSection() {
  const [profiles, setProfiles] = useState<RoommateProfileDTO[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    roommateService
      .getAllProfiles(1, 3)
      .then((response) => {
        if (active) setProfiles(response.data);
      })
      .catch((loadError: unknown) => {
        if (active)
          setError(
            loadError instanceof Error ? loadError.message : 'Unable to load roommate profiles'
          );
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <section className="relative overflow-hidden px-4 py-20 sm:px-6 lg:px-8">
      <div className="absolute right-0 top-1/2 h-96 w-96 -translate-y-1/2 rounded-full bg-gradient-to-l from-primary-200/30 to-transparent blur-3xl" />
      <div className="relative mx-auto max-w-7xl">
        <div className="mb-12 max-w-2xl">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-primary-50 px-3 py-1 text-sm font-medium text-primary-700">
            <Users className="h-4 w-4" />
            Student profiles
          </div>
          <h2 className="text-3xl font-bold text-neutral-900 sm:text-4xl">Find a roommate</h2>
          <p className="mt-4 text-lg text-neutral-600">
            Browse real student profiles, compare preferences, and save the people you want to
            revisit.
          </p>
        </div>

        <div className="mb-12 grid gap-4 sm:grid-cols-3">
          {[
            {
              icon: Users,
              title: 'Real profiles',
              desc: 'Profile information comes from student accounts',
            },
            { icon: Heart, title: 'Saved profiles', desc: 'Keep track of potential roommates' },
            {
              icon: ShieldCheck,
              title: 'Private account data',
              desc: 'Contact and login details are not public',
            },
          ].map(({ icon: Icon, title, desc }) => (
            <div key={title} className="rounded-lg border-2 border-neutral-200 bg-white p-4">
              <Icon className="h-6 w-6 text-primary-600" />
              <h3 className="mt-3 font-semibold text-neutral-900">{title}</h3>
              <p className="mt-1 text-sm text-neutral-600">{desc}</p>
            </div>
          ))}
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center py-12" role="status">
            <Loader className="h-6 w-6 animate-spin text-primary-600" />
            <span className="ml-3 text-neutral-600">Loading roommate profiles...</span>
          </div>
        ) : error ? (
          <p role="alert" className="py-8 text-center text-red-600">
            {error}
          </p>
        ) : profiles.length ? (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {profiles.map((profile) => (
              <RoommateCard key={profile.id} roommate={profile} />
            ))}
          </div>
        ) : (
          <p className="py-8 text-center text-neutral-600">
            No roommate profiles have been posted yet.
          </p>
        )}

        <div className="mt-12 rounded-2xl bg-gradient-to-r from-primary-600 to-secondary-600 p-8 text-center text-white sm:p-12">
          <h3 className="text-2xl font-bold">Ready to find a roommate?</h3>
          <p className="mt-3 text-lg opacity-90">
            Create a profile or browse all current student profiles.
          </p>
          <Link
            href="/roommates"
            className="mt-6 inline-flex items-center gap-2 rounded-lg bg-white px-6 py-3 font-semibold text-primary-700 hover:bg-white/90"
          >
            Browse Roommates <ArrowRight className="h-5 w-5" />
          </Link>
        </div>
      </div>
    </section>
  );
}
