'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { motion } from 'framer-motion';
import { AlertCircle, ArrowLeft, Loader } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { Container, ImageUpload } from '@/components/ui';
import { useToast } from '@/contexts/ToastContext';
import { listingService } from '@/services/api/listing.service';
import { ListingDTO, ListingPayload } from '@/types/api';

const imageUrlsSchema = z.string().superRefine((value, context) => {
  const urls = value
    .split(/\r?\n/)
    .map((url) => url.trim())
    .filter(Boolean);
  if (urls.length > 10) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Maximum 10 image URLs' });
  }
  if (
    urls.some((url) => {
      if (
        /^\/api\/uploads\/images\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
          url
        )
      )
        return false;
      try {
        const parsed = new URL(url);
        return parsed.protocol !== 'https:' && parsed.protocol !== 'http:';
      } catch {
        return true;
      }
    })
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Every image must be an HTTP(S) URL or an uploaded image',
    });
  }
});

const coordinateSchema = (minimum: number, maximum: number, label: string) =>
  z.string().refine((value) => {
    if (!value.trim()) return true;
    const coordinate = Number(value);
    return Number.isFinite(coordinate) && coordinate >= minimum && coordinate <= maximum;
  }, `${label} must be between ${minimum} and ${maximum}`);

const listingFormSchema = z
  .object({
    title: z.string().trim().min(5, 'Title must be at least 5 characters').max(100),
    description: z.string().trim().min(10, 'Description must be at least 10 characters').max(2000),
    price: z.number().finite().positive('Monthly rent must be positive'),
    location: z.string().trim().min(5, 'Location must be at least 5 characters').max(255),
    university: z.string().trim().max(255),
    latitude: coordinateSchema(-90, 90, 'Latitude'),
    longitude: coordinateSchema(-180, 180, 'Longitude'),
    bedrooms: z.number().int().min(1).max(50),
    bathrooms: z.number().int().min(1).max(50),
    furnished: z.boolean(),
    petFriendly: z.boolean(),
    isAvailable: z.boolean(),
    amenities: z.string().superRefine((value, context) => {
      const amenities = value
        .split(',')
        .map((amenity) => amenity.trim())
        .filter(Boolean);
      if (amenities.length > 30 || amenities.some((amenity) => amenity.length > 80)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Use up to 30 amenities of 80 characters or less',
        });
      }
    }),
    images: imageUrlsSchema,
    availableFrom: z.string(),
    availableTo: z.string(),
    leaseDuration: z.enum(['', 'flexible', '3-months', '6-months', '12-months']),
  })
  .refine(
    (value) =>
      !value.availableFrom || !value.availableTo || value.availableFrom <= value.availableTo,
    {
      message: 'Availability end must be on or after availability start',
      path: ['availableTo'],
    }
  );

type ListingFormData = z.infer<typeof listingFormSchema>;

interface ListingFormProps {
  mode: 'create' | 'edit';
  listing?: ListingDTO;
}

function toDateInput(value?: string | null) {
  return value ? new Date(value).toISOString().slice(0, 10) : '';
}

function toOptionalNumber(value: string, editing: boolean) {
  return value.trim() ? Number(value) : editing ? null : undefined;
}

function toDateTime(value: string, editing: boolean) {
  return value ? new Date(`${value}T00:00:00.000Z`).toISOString() : editing ? null : undefined;
}

export function ListingForm({ mode, listing }: ListingFormProps) {
  const router = useRouter();
  const { addToast } = useToast();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isEditing = mode === 'edit';

  const {
    register,
    handleSubmit,
    control,
    setValue,
    formState: { errors },
  } = useForm<ListingFormData>({
    resolver: zodResolver(listingFormSchema),
    defaultValues: {
      title: listing?.title ?? '',
      description: listing?.description ?? '',
      price: listing?.price,
      location: listing?.location ?? '',
      university: listing?.university ?? '',
      latitude: listing?.latitude?.toString() ?? '',
      longitude: listing?.longitude?.toString() ?? '',
      bedrooms: listing?.bedrooms,
      bathrooms: listing?.bathrooms,
      furnished: listing?.furnished ?? false,
      petFriendly: listing?.petFriendly ?? false,
      isAvailable: listing?.isAvailable ?? true,
      amenities: listing?.amenities.join(', ') ?? '',
      images: listing?.images.join('\n') ?? '',
      availableFrom: toDateInput(listing?.availableFrom),
      availableTo: toDateInput(listing?.availableTo),
      leaseDuration: (listing?.leaseDuration as ListingFormData['leaseDuration'] | null) ?? '',
    },
  });
  const imageUrls = useWatch({ control, name: 'images' })
    .split(/\r?\n/)
    .map((url) => url.trim())
    .filter(Boolean);

  const onSubmit = async (data: ListingFormData) => {
    setIsLoading(true);
    setError(null);
    const payload: ListingPayload = {
      title: data.title,
      description: data.description,
      price: data.price,
      location: data.location,
      university: data.university || (isEditing ? null : undefined),
      latitude: toOptionalNumber(data.latitude, isEditing),
      longitude: toOptionalNumber(data.longitude, isEditing),
      bedrooms: data.bedrooms,
      bathrooms: data.bathrooms,
      furnished: data.furnished,
      petFriendly: data.petFriendly,
      isAvailable: data.isAvailable,
      amenities: data.amenities
        .split(',')
        .map((amenity) => amenity.trim())
        .filter(Boolean),
      images: data.images
        .split(/\r?\n/)
        .map((url) => url.trim())
        .filter(Boolean),
      availableFrom: toDateTime(data.availableFrom, isEditing),
      availableTo: toDateTime(data.availableTo, isEditing),
      leaseDuration: data.leaseDuration || undefined,
    };

    try {
      const savedListing =
        isEditing && listing
          ? await listingService.updateListing(listing.id, payload)
          : await listingService.createListing(payload);
      addToast(
        isEditing ? 'Listing updated successfully' : 'Listing created successfully',
        'success'
      );
      router.push(`/leasing/${savedListing.id}`);
    } catch (submitError) {
      const message = submitError instanceof Error ? submitError.message : 'Failed to save listing';
      setError(message);
      addToast(message, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Container>
      <div className="py-12 max-w-3xl">
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-8"
        >
          <Link
            href="/dashboard/my-listings"
            className="flex items-center gap-2 text-indigo-600 hover:text-indigo-700 mb-4"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to My Listings
          </Link>
          <h1 className="text-4xl font-bold text-gray-900 mb-2">
            {isEditing ? 'Edit Listing' : 'Post a New Listing'}
          </h1>
          <p className="text-gray-600">
            Add accurate property details to help students find housing.
          </p>
        </motion.div>

        {error && (
          <div
            className="mb-6 p-4 rounded-lg bg-red-50 border border-red-200 flex items-center gap-3"
            role="alert"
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
          <div>
            <label
              htmlFor="listing-title"
              className="block text-sm font-semibold text-gray-900 mb-2"
            >
              Title *
            </label>
            <input
              id="listing-title"
              {...register('title')}
              maxLength={100}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
            />
            {errors.title && <p className="mt-1 text-sm text-red-600">{errors.title.message}</p>}
          </div>

          <div>
            <label
              htmlFor="listing-description"
              className="block text-sm font-semibold text-gray-900 mb-2"
            >
              Description *
            </label>
            <textarea
              id="listing-description"
              {...register('description')}
              rows={5}
              maxLength={2000}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
            />
            {errors.description && (
              <p className="mt-1 text-sm text-red-600">{errors.description.message}</p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="listing-price"
                className="block text-sm font-semibold text-gray-900 mb-2"
              >
                Monthly rent *
              </label>
              <input
                id="listing-price"
                {...register('price', { valueAsNumber: true })}
                type="number"
                min="0.01"
                step="0.01"
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              />
              {errors.price && <p className="mt-1 text-sm text-red-600">{errors.price.message}</p>}
            </div>
            <div>
              <label
                htmlFor="listing-location"
                className="block text-sm font-semibold text-gray-900 mb-2"
              >
                Location *
              </label>
              <input
                id="listing-location"
                {...register('location')}
                maxLength={255}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              />
              {errors.location && (
                <p className="mt-1 text-sm text-red-600">{errors.location.message}</p>
              )}
            </div>
            <div>
              <label
                htmlFor="listing-university"
                className="block text-sm font-semibold text-gray-900 mb-2"
              >
                Nearby university
              </label>
              <input
                id="listing-university"
                {...register('university')}
                maxLength={255}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              />
            </div>
            <div>
              <label
                htmlFor="listing-lease-duration"
                className="block text-sm font-semibold text-gray-900 mb-2"
              >
                Lease duration
              </label>
              <select
                id="listing-lease-duration"
                {...register('leaseDuration')}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              >
                <option value="">Not specified</option>
                <option value="flexible">Flexible</option>
                <option value="3-months">3 months</option>
                <option value="6-months">6 months</option>
                <option value="12-months">12 months</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="listing-bedrooms"
                className="block text-sm font-semibold text-gray-900 mb-2"
              >
                Bedrooms *
              </label>
              <input
                id="listing-bedrooms"
                {...register('bedrooms', { valueAsNumber: true })}
                type="number"
                min="1"
                max="50"
                step="1"
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              />
              {errors.bedrooms && (
                <p className="mt-1 text-sm text-red-600">{errors.bedrooms.message}</p>
              )}
            </div>
            <div>
              <label
                htmlFor="listing-bathrooms"
                className="block text-sm font-semibold text-gray-900 mb-2"
              >
                Bathrooms *
              </label>
              <input
                id="listing-bathrooms"
                {...register('bathrooms', { valueAsNumber: true })}
                type="number"
                min="1"
                max="50"
                step="1"
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              />
              {errors.bathrooms && (
                <p className="mt-1 text-sm text-red-600">{errors.bathrooms.message}</p>
              )}
            </div>
            <div>
              <label
                htmlFor="listing-available-from"
                className="block text-sm font-semibold text-gray-900 mb-2"
              >
                Available from
              </label>
              <input
                id="listing-available-from"
                {...register('availableFrom')}
                type="date"
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              />
            </div>
            <div>
              <label
                htmlFor="listing-available-to"
                className="block text-sm font-semibold text-gray-900 mb-2"
              >
                Available through
              </label>
              <input
                id="listing-available-to"
                {...register('availableTo')}
                type="date"
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              />
              {errors.availableTo && (
                <p className="mt-1 text-sm text-red-600">{errors.availableTo.message}</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-6">
            <label className="flex items-center gap-2">
              <input {...register('furnished')} type="checkbox" className="h-4 w-4" />
              Furnished
            </label>
            <label className="flex items-center gap-2">
              <input {...register('petFriendly')} type="checkbox" className="h-4 w-4" />
              Pet friendly
            </label>
            <label className="flex items-center gap-2">
              <input {...register('isAvailable')} type="checkbox" className="h-4 w-4" />
              Currently available
            </label>
          </div>

          <div>
            <label
              htmlFor="listing-amenities"
              className="block text-sm font-semibold text-gray-900 mb-2"
            >
              Amenities
            </label>
            <input
              id="listing-amenities"
              {...register('amenities')}
              placeholder="WiFi, Parking, Laundry"
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
            />
            {errors.amenities && (
              <p className="mt-1 text-sm text-red-600">{errors.amenities.message}</p>
            )}
          </div>

          <div className="space-y-4">
            <ImageUpload
              label="Property images"
              purpose="listing"
              persistedImages={listing?.images ?? []}
              value={imageUrls}
              onChange={(images) =>
                setValue('images', images.join('\n'), {
                  shouldDirty: true,
                  shouldValidate: true,
                })
              }
            />
            <label
              htmlFor="listing-images"
              className="block text-sm font-semibold text-gray-900 mb-2"
            >
              Existing image URLs
            </label>
            <textarea
              id="listing-images"
              {...register('images')}
              rows={3}
              placeholder="Optional: enter one HTTP(S) image URL per line"
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
            />
            {errors.images && <p className="mt-1 text-sm text-red-600">{errors.images.message}</p>}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="listing-latitude"
                className="block text-sm font-semibold text-gray-900 mb-2"
              >
                Latitude (optional)
              </label>
              <input
                id="listing-latitude"
                {...register('latitude')}
                type="number"
                min="-90"
                max="90"
                step="any"
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              />
              {errors.latitude && (
                <p className="mt-1 text-sm text-red-600">{errors.latitude.message}</p>
              )}
            </div>
            <div>
              <label
                htmlFor="listing-longitude"
                className="block text-sm font-semibold text-gray-900 mb-2"
              >
                Longitude (optional)
              </label>
              <input
                id="listing-longitude"
                {...register('longitude')}
                type="number"
                min="-180"
                max="180"
                step="any"
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              />
              {errors.longitude && (
                <p className="mt-1 text-sm text-red-600">{errors.longitude.message}</p>
              )}
            </div>
          </div>

          <motion.button
            type="submit"
            disabled={isLoading}
            whileHover={{ scale: 1.01 }}
            whileTap={{ scale: 0.99 }}
            className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-400 text-white font-semibold rounded-lg flex items-center justify-center gap-2"
          >
            {isLoading ? (
              <>
                <Loader className="w-5 h-5 animate-spin" />
                Saving...
              </>
            ) : isEditing ? (
              'Save Changes'
            ) : (
              'Post Listing'
            )}
          </motion.button>
        </motion.form>
      </div>
    </Container>
  );
}
