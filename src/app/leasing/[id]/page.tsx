'use client';

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { motion } from 'framer-motion';
import { Container } from '@/components/ui';
import { Loader } from 'lucide-react';
import Link from 'next/link';
import {
  PropertyImageGallery,
  PropertyInfo,
  PropertyAmenities,
  PropertyDescription,
  BookingSidebar,
  HostProfileCard,
  PropertyLocationSection,
  PropertyReviewsSection,
  SimilarListingsSection,
} from '@/components/features/property';
import { listingService } from '@/services/api/listing.service';
import { PropertyDetail, PropertyHost } from '@/types/property';

interface PropertySource {
  id: string;
  title: string;
  description: string;
  price: number;
  location: string;
  bedrooms: number;
  bathrooms: number;
  images: string[];
  amenities: string[];
  furnished?: boolean;
  latitude?: number | null;
  longitude?: number | null;
  university?: string | null;
  availableFrom?: string | Date | null;
  availableTo?: string | Date | null;
  leaseDuration?: string | null;
  isAvailable?: boolean;
}

function toPropertyDetail(source: PropertySource, host: PropertyHost): PropertyDetail {
  const start = source.availableFrom ? new Date(source.availableFrom) : undefined;
  const end = source.availableTo ? new Date(source.availableTo) : undefined;
  const furnished = source.furnished ?? (source.amenities.includes('Furnished') ? true : undefined);

  return {
    id: source.id,
    title: source.title,
    description: source.description,
    fullDescription: source.description,
    price: source.price,
    beds: source.bedrooms,
    baths: source.bathrooms,
    images: source.images.map((url, index) => ({
      id: `${source.id}-${index}`,
      url,
      alt: `Property image ${index + 1}`,
      order: index,
    })),
    amenities: source.amenities.map((name, index) => ({
      id: `${source.id}-${index}`,
      name,
      icon:
        name === 'WiFi' ? 'Wifi' : name === 'Parking' ? 'Car' : name === 'Laundry' ? 'Shirt' : '',
      category: 'facilities',
    })),
    furnished: furnished === undefined ? 'not specified' : furnished ? 'furnished' : 'unfurnished',
    duration: source.leaseDuration?.replace(/-/g, ' ') || 'Not specified',
    availability:
      source.isAvailable == null
        ? 'Not specified'
        : source.isAvailable
          ? 'Available'
          : 'Unavailable',
    dateRange:
      start && end && !isNaN(start.getTime()) && !isNaN(end.getTime()) ? { start, end } : undefined,
    roommatePreference: 'Not specified',
    host,
    location: {
      address: '',
      city: source.location,
      state: '',
      zipCode: '',
      latitude: source.latitude ?? undefined,
      longitude: source.longitude ?? undefined,
      nearbyUniversities: source.university ? [source.university] : [],
    },
    neighborhood: { highlights: [], commute: [] },
    rules: [],
    cancellationPolicy: 'Not specified',
    reviews: [],
  };
}

export default function PropertyDetailPage() {
  const params = useParams<{ id: string }>();
  const propertyId = params.id;
  const [property, setProperty] = useState<PropertyDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let active = true;
    const loadProperty = async () => {
      setIsLoading(true);
      setProperty(null);
      setLoadError(null);
      try {
        const data = await listingService.getListingById(propertyId);
        if (active) {
          setProperty(
            toPropertyDetail(data, {
              id: data.owner.id,
              name: data.owner.name,
              avatar:
                data.owner.profilePicture ||
                'https://api.dicebear.com/7.x/avataaars/svg?seed=owner',
              verified: data.owner.isVerified,
              bio: data.owner.bio ?? undefined,
            })
          );
        }
      } catch (error) {
        if (!active) return;
        setLoadError(error instanceof Error ? error.message : 'Failed to load property');
      } finally {
        if (active) setIsLoading(false);
      }
    };

    loadProperty();
    return () => {
      active = false;
    };
  }, [propertyId, retryCount]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  if (!property) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4">
        <p role="alert" className="text-center text-red-700">
          {loadError ? `Unable to load property: ${loadError}` : 'Property not found'}
        </p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => setRetryCount((count) => count + 1)}
            className="rounded-lg bg-primary-600 px-4 py-2 text-white hover:bg-primary-700"
          >
            Retry
          </button>
          <Link href="/leasing" className="rounded-lg border border-neutral-300 px-4 py-2">
            Back to listings
          </Link>
        </div>
      </div>
    );
  }

  // Use empty arrays for related data until API is implemented
  return (
    <main className="min-h-screen bg-white pt-20 md:pt-24">
      <Container>
        {/* Image Gallery */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="mb-8 md:mb-12"
        >
          <PropertyImageGallery key={property.id} images={property.images} />
        </motion.div>

        {/* Main Content Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 mb-12 md:mb-16">
          {/* Left Column */}
          <div className="lg:col-span-2 space-y-12">
            {/* Property Info */}
            <PropertyInfo property={property} />

            {/* Divider */}
            <div className="border-t border-neutral-200" />

            {/* Amenities */}
            <PropertyAmenities amenities={property.amenities} />

            {/* Divider */}
            <div className="border-t border-neutral-200" />

            {/* Description */}
            <PropertyDescription property={property} />

            {/* Divider */}
            <div className="border-t border-neutral-200" />

            {/* Location */}
            <PropertyLocationSection location={property.location} />

            {/* Host Profile Card - Full Width */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4 }}
              viewport={{ once: true }}
            >
              <HostProfileCard host={property.host} listingId={property.id} />
            </motion.div>

            {/* Divider */}
            <div className="border-t border-neutral-200" />

            {/* Reviews */}
            <PropertyReviewsSection reviews={property.reviews} />
          </div>

          {/* Right Column - Sidebar */}
          <div className="lg:col-span-1">
            <BookingSidebar property={property} saveEnabled />
          </div>
        </div>

        {/* Similar Listings Section */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          viewport={{ once: true }}
          className="border-t border-neutral-200 pt-12 md:pt-16 mb-12 md:mb-20"
        >
          <SimilarListingsSection listings={[]} />
        </motion.div>

      </Container>
    </main>
  );
}
