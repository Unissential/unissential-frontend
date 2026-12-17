'use client';

import { Suspense, useEffect, useState } from 'react';
import { useController, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { motion } from 'framer-motion';
import Link from 'next/link';
import { ArrowLeft, Loader, AlertCircle } from 'lucide-react';
import { Container, ImageUpload } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { marketplaceService } from '@/services/api/marketplace.service';
import { useRouter, useSearchParams } from 'next/navigation';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { CreateMarketplaceProductPayload } from '@/types/marketplace';

// Validation schema matching backend
const productSchema = z.object({
  title: z.string().min(5, 'Title must be at least 5 characters').max(100, 'Title too long'),
  description: z
    .string()
    .min(10, 'Description must be at least 10 characters')
    .max(2000, 'Description too long'),
  price: z.number().positive('Price must be positive'),
  location: z.string().min(3, 'Location is required'),
  university: z.string().optional(),
  category: z.string().min(1, 'Select a category'),
  condition: z.enum(['like_new', 'excellent', 'good', 'fair']),
  deliveryType: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(['pickup', 'delivery', 'both']).optional()
  ),
  images: z
    .array(
      z.string().refine((value) => {
        if (
          /^\/api\/uploads\/images\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
            value
          )
        )
          return true;
        try {
          const parsed = new URL(value);
          if (/^\/api\/uploads\/images\/[0-9a-f-]{36}$/.test(parsed.pathname)) return false;
          return parsed.protocol === 'https:' || parsed.protocol === 'http:';
        } catch {
          return false;
        }
      })
    )
    .min(1, 'At least one image is required')
    .max(10, 'Maximum 10 images'),
  isAvailable: z.boolean().optional().default(true),
});

type ProductFormData = z.infer<typeof productSchema>;

const categories = [
  'electronics',
  'textbooks',
  'furniture',
  'appliances',
  'bikes',
  'clothing',
  'other',
];
const conditions = ['like_new', 'excellent', 'good', 'fair'];
const deliveryTypes = ['pickup', 'delivery', 'both'];

function CreateProductContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const userId = user?.id;
  const { addToast } = useToast();
  const [isLoading, setIsLoading] = useState(false);
  const productId = searchParams.get('productId');
  const [loadResult, setLoadResult] = useState<{ key: string; success: boolean } | null>(null);
  const [persistedImages, setPersistedImages] = useState<string[]>([]);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [imageInput, setImageInput] = useState('');
  const loadKey = JSON.stringify([productId, userId, loadAttempt]);
  const isLoadingProduct = !!productId && !!userId && loadResult?.key !== loadKey;
  const productLoaded = !productId || (loadResult?.key === loadKey && loadResult.success);

  const {
    control,
    register,
    handleSubmit,
    setValue,
    reset,
    formState: { errors },
  } = useForm<ProductFormData>({
    resolver: zodResolver(productSchema) as any,
    defaultValues: {
      isAvailable: true,
      images: [],
    },
  });
  const { field: imagesField } = useController({ control, name: 'images' });
  const imageUrls = imagesField.value ?? [];

  useEffect(() => {
    let active = true;
    if (!productId || !userId) return;
    marketplaceService
      .getMyProductById(productId)
      .then((product) => {
        if (!active) return;
        reset({
          title: product.title,
          description: product.description,
          price: product.price,
          location: product.location,
          university: product.university || '',
          category: product.category,
          condition: product.condition,
          deliveryType: product.deliveryType,
          images: product.images,
          isAvailable: product.isAvailable,
        });
        setPersistedImages(product.images);
        setError(null);
        setLoadResult({ key: loadKey, success: true });
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'Failed to load your product');
          setLoadResult({ key: loadKey, success: false });
        }
      });

    return () => {
      active = false;
    };
  }, [reset, productId, userId, loadKey]);

  const handleAddImage = () => {
    if (imageInput && imageUrls.length < 10) {
      if (!z.string().url().safeParse(imageInput).success) {
        setError('Enter a valid image URL');
        return;
      }
      setError(null);
      const updatedUrls = [...imageUrls, imageInput];
      setValue('images', updatedUrls, { shouldValidate: true });
      setImageInput('');
    }
  };

  const onSubmit = async (data: ProductFormData) => {
    if (imageUrls.length === 0) {
      setError('At least one image is required');
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const payload: CreateMarketplaceProductPayload = {
        title: data.title,
        description: data.description,
        price: data.price,
        location: data.location,
        university: data.university,
        category: data.category as any,
        condition: data.condition,
        deliveryType: data.deliveryType,
        images: data.images,
        isAvailable: data.isAvailable,
      };

      const product = productId
        ? await marketplaceService.updateProduct(productId, payload)
        : await marketplaceService.createProduct(payload);

      addToast(
        productId ? 'Product updated successfully!' : 'Product posted successfully!',
        'success'
      );
      router.push(`/marketplace/${product.id}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to create product';
      setError(message);
      addToast(message, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Container>
      <div className="py-12 max-w-3xl">
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-8"
        >
          <Link
            href={productId ? '/dashboard/my-products' : '/marketplace'}
            className="flex items-center gap-2 text-indigo-600 hover:text-indigo-700 mb-4"
          >
            <ArrowLeft className="w-4 h-4" />
            {productId ? 'Back to My Products' : 'Back to Marketplace'}
          </Link>
          <h1 className="text-4xl font-bold text-gray-900 mb-2">
            {productId ? 'Edit Your Item' : 'Sell an Item'}
          </h1>
          <p className="text-gray-600">
            {productId
              ? 'Update your marketplace listing.'
              : 'Post your item and connect with buyers'}
          </p>
        </motion.div>

        {isLoadingProduct && (
          <p role="status" className="flex items-center gap-2 text-neutral-600">
            <Loader className="h-4 w-4 animate-spin" /> Loading your product...
          </p>
        )}

        {/* Error Alert */}
        {error && !isLoadingProduct && (
          <motion.div
            className="mb-6 p-4 rounded-lg bg-red-50 border border-red-200 flex items-center gap-3"
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0" />
            <p className="text-sm text-red-700">{error}</p>
            {productId && !productLoaded && !isLoadingProduct && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setLoadAttempt((attempt) => attempt + 1);
                }}
                className="rounded-md border border-red-300 px-3 py-1 text-sm font-medium text-red-700 hover:bg-red-100"
              >
                Retry loading product
              </button>
            )}
          </motion.div>
        )}

        {/* Form */}
        <motion.form
          onSubmit={handleSubmit(onSubmit as any)}
          className="space-y-6 bg-white p-6 rounded-xl border border-gray-200"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
        >
          {/* Title */}
          <div>
            <label
              htmlFor="product-title"
              className="block text-sm font-semibold text-gray-900 mb-2"
            >
              Title *
            </label>
            <input
              id="product-title"
              {...register('title')}
              type="text"
              placeholder="e.g., Gently Used MacBook Pro 2022"
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            {errors.title && <p className="mt-1 text-sm text-red-600">{errors.title.message}</p>}
          </div>

          {/* Category & Condition */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="product-category"
                className="block text-sm font-semibold text-gray-900 mb-2"
              >
                Category *
              </label>
              <select
                id="product-category"
                {...register('category')}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">Select category</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat.charAt(0).toUpperCase() + cat.slice(1)}
                  </option>
                ))}
              </select>
              {errors.category && (
                <p className="mt-1 text-sm text-red-600">{errors.category.message}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="product-condition"
                className="block text-sm font-semibold text-gray-900 mb-2"
              >
                Condition *
              </label>
              <select
                id="product-condition"
                {...register('condition')}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">Select condition</option>
                {conditions.map((cond) => (
                  <option key={cond} value={cond}>
                    {cond.replace('_', ' ').charAt(0).toUpperCase() +
                      cond.slice(1).replace('_', ' ')}
                  </option>
                ))}
              </select>
              {errors.condition && (
                <p className="mt-1 text-sm text-red-600">{errors.condition.message}</p>
              )}
            </div>
          </div>

          {/* Price */}
          <div>
            <label
              htmlFor="product-price"
              className="block text-sm font-semibold text-gray-900 mb-2"
            >
              Price *
            </label>
            <div className="relative">
              <span className="absolute left-4 top-2.5 text-gray-600">$</span>
              <input
                id="product-price"
                {...register('price', { valueAsNumber: true })}
                type="number"
                placeholder="0.00"
                step="0.01"
                className="w-full pl-8 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            {errors.price && <p className="mt-1 text-sm text-red-600">{errors.price.message}</p>}
          </div>

          {/* Location & University */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="product-location"
                className="block text-sm font-semibold text-gray-900 mb-2"
              >
                Location *
              </label>
              <input
                id="product-location"
                {...register('location')}
                type="text"
                placeholder="e.g., Campus Library, Main Street"
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              {errors.location && (
                <p className="mt-1 text-sm text-red-600">{errors.location.message}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="product-university"
                className="block text-sm font-semibold text-gray-900 mb-2"
              >
                University
              </label>
              <input
                id="product-university"
                {...register('university')}
                type="text"
                placeholder="Your university (optional)"
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          {/* Delivery Type */}
          <div>
            <label
              htmlFor="product-delivery"
              className="block text-sm font-semibold text-gray-900 mb-2"
            >
              Delivery Type
            </label>
            <select
              id="product-delivery"
              {...register('deliveryType')}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="">Select delivery option</option>
              {deliveryTypes.map((type) => (
                <option key={type} value={type}>
                  {type.charAt(0).toUpperCase() + type.slice(1)}
                </option>
              ))}
            </select>
          </div>

          <label className="flex items-center gap-2 text-sm font-medium text-gray-800">
            <input
              {...register('isAvailable')}
              type="checkbox"
              className="h-4 w-4 rounded border-gray-300"
            />
            Available for sale
          </label>

          {/* Description */}
          <div>
            <label
              htmlFor="product-description"
              className="block text-sm font-semibold text-gray-900 mb-2"
            >
              Description *
            </label>
            <textarea
              id="product-description"
              {...register('description')}
              placeholder="Describe the item, its condition, features, and reason for selling..."
              rows={5}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
            />
            {errors.description && (
              <p className="mt-1 text-sm text-red-600">{errors.description.message}</p>
            )}
          </div>

          {/* Images */}
          <div className="space-y-4">
            <p className="block text-sm font-semibold text-gray-900 mb-2">
              Images * (Min 1, Max 10)
            </p>
            <ImageUpload
              label="Product images"
              purpose="marketplace"
              persistedImages={persistedImages}
              value={imageUrls}
              onChange={(images) => setValue('images', images, { shouldValidate: true })}
            />
            <div className="flex gap-2 mb-4">
              <input
                aria-label="Image URL"
                type="url"
                placeholder="Image URL (e.g., https://example.com/image.jpg)"
                value={imageInput}
                onChange={(e) => setImageInput(e.target.value)}
                className="min-w-0 flex-1 px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="button"
                onClick={handleAddImage}
                disabled={!imageInput || imageUrls.length >= 10}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-400 text-white font-semibold rounded-lg"
              >
                Add
              </button>
            </div>

            <p className="text-xs text-gray-600">{imageUrls.length}/10 images added</p>
            {errors.images && (
              <p className="mt-1 text-sm text-red-600">
                {errors.images.message || 'Please provide valid image URLs'}
              </p>
            )}
          </div>

          {/* Submit */}
          <motion.button
            type="submit"
            disabled={isLoading || isLoadingProduct || (!!productId && !productLoaded)}
            whileHover={{ scale: 1.01 }}
            whileTap={{ scale: 0.99 }}
            className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-400 text-white font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
          >
            {isLoading ? (
              <>
                <Loader className="w-5 h-5 animate-spin" />
                {productId ? 'Saving...' : 'Posting...'}
              </>
            ) : productId ? (
              'Save Changes'
            ) : (
              'Post Item'
            )}
          </motion.button>
        </motion.form>
      </div>
    </Container>
  );
}

export default function CreateProductPage() {
  return (
    <ProtectedRoute>
      <Suspense fallback={<p role="status">Loading your product...</p>}>
        <CreateProductContent />
      </Suspense>
    </ProtectedRoute>
  );
}
