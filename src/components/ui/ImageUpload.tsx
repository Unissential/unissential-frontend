'use client';

import { ChangeEvent, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { UploadPurpose, uploadService } from '@/services/upload.service';
import { getStagedImageAssetId } from '@/lib/image-url';
import { SafeImage } from './SafeImage';

interface ImageUploadProps {
  label: string;
  value: string[];
  onChange: (images: string[]) => void;
  purpose: UploadPurpose;
  maxImages?: number;
  persistedImages?: readonly string[];
}

export function ImageUpload({
  label,
  value,
  onChange,
  purpose,
  maxImages = 10,
  persistedImages = [],
}: ImageUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length) return;
    if (files.length > maxImages || (maxImages > 1 && value.length + files.length > maxImages)) {
      setError(`You can add up to ${maxImages} images.`);
      return;
    }

    setError(null);
    setIsUploading(true);
    try {
      const uploaded = await uploadService.uploadFiles(files, purpose);
      const nextImages = uploaded.map((image) => image.url);
      if (maxImages === 1) {
        const replacedIds = value.flatMap((image) => {
          const id = getStagedImageAssetId(image, persistedImages);
          return id ? [id] : [];
        });
        onChange(nextImages);
        const cleanup = await Promise.allSettled(
          replacedIds.map((id) => uploadService.deleteFile(id))
        );
        if (cleanup.some((result) => result.status === 'rejected')) {
          setError('The new image was added, but an unused previous upload could not be removed.');
        }
      } else {
        onChange([...value, ...nextImages]);
      }
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : 'Image upload failed');
    } finally {
      setIsUploading(false);
    }
  };

  const removeImage = async (index: number) => {
    const image = value[index];
    const stagedImageId = getStagedImageAssetId(image, persistedImages);
    if (stagedImageId) {
      try {
        await uploadService.deleteFile(stagedImageId);
      } catch (deleteError) {
        setError(deleteError instanceof Error ? deleteError.message : 'Could not remove image');
        return;
      }
    }
    onChange(value.filter((_, currentIndex) => currentIndex !== index));
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="text-sm font-medium text-neutral-900">{label}</label>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={isUploading || (maxImages > 1 && value.length >= maxImages)}
          className="min-h-10 rounded-lg border border-neutral-300 px-3 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isUploading
            ? 'Uploading...'
            : maxImages === 1 && value.length > 0
              ? 'Replace image'
              : `Add images (${value.length}/${maxImages})`}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple={maxImages > 1}
          onChange={(event) => void handleFiles(event)}
          className="sr-only"
          aria-label={`Upload ${label.toLowerCase()}`}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      {value.length > 0 && (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {value.map((url, index) => (
            <li
              key={`${url}-${index}`}
              className="relative aspect-square overflow-hidden rounded-lg border border-neutral-200 bg-neutral-100"
            >
              <SafeImage
                src={url}
                alt={`${label} ${index + 1}`}
                fill
                unoptimized
                sizes="(max-width: 640px) 50vw, 33vw"
                className="object-cover"
              />
              <button
                type="button"
                onClick={() => void removeImage(index)}
                aria-label={`Remove ${label.toLowerCase()} ${index + 1}`}
                className="absolute right-2 top-2 inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/95 text-neutral-800 shadow hover:bg-white"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
