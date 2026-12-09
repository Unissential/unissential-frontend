'use client';

import Image, { ImageProps } from 'next/image';
import { ImageOff } from 'lucide-react';
import { ReactNode, useState } from 'react';
import { resolveImageUrl } from '@/lib/image-url';

interface SafeImageProps extends ImageProps {
  fallback?: ReactNode;
  fallbackClassName?: string;
}

export function SafeImage({
  src,
  alt,
  fill,
  width,
  height,
  style,
  className,
  onError,
  fallback,
  fallbackClassName,
  ...imageProps
}: SafeImageProps) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const resolvedSrc = typeof src === 'string' ? resolveImageUrl(src) : src;
  const sourceKey =
    typeof resolvedSrc === 'string' ? resolvedSrc : (JSON.stringify(resolvedSrc) ?? 'static-image');

  if (failedSource === sourceKey) {
    return (
      <span
        role={alt ? 'img' : undefined}
        aria-label={alt ? `${alt} unavailable` : undefined}
        aria-hidden={alt ? undefined : true}
        className={`flex items-center justify-center ${
          fill ? 'absolute inset-0' : ''
        } ${className ?? ''} ${fallbackClassName ?? 'bg-neutral-100 text-neutral-500'}`}
        style={style}
      >
        {fallback ?? <ImageOff size={20} aria-hidden="true" />}
      </span>
    );
  }

  return (
    <Image
      {...imageProps}
      src={resolvedSrc}
      alt={alt}
      fill={fill}
      width={width}
      height={height}
      style={style}
      className={className}
      onError={(event) => {
        onError?.(event);
        setFailedSource(sourceKey);
      }}
    />
  );
}
