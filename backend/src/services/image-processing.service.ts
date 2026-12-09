import sharp from 'sharp';
import type { ImagePurpose } from './image-storage.service';

const allowedFormats: Record<string, string> = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const outputDimensions: Record<ImagePurpose, number> = {
  avatar: 512,
  listing: 1920,
  marketplace: 1600,
};

export class InvalidImageError extends Error {}
export class ProcessedImageTooLargeError extends Error {}

export interface ProcessedImage {
  data: Buffer;
  width: number;
  height: number;
}

export async function processUploadedImage(
  input: Buffer,
  contentType: string,
  purpose: ImagePurpose
): Promise<ProcessedImage> {
  const expectedFormat = allowedFormats[contentType];
  if (!expectedFormat || !input.length) throw new InvalidImageError();

  try {
    const metadata = await sharp(input, {
      failOn: 'error',
      limitInputPixels: 16_000_000,
    }).metadata();
    if (
      metadata.format !== expectedFormat ||
      !metadata.width ||
      !metadata.height ||
      (metadata.pages ?? 1) > 1
    ) {
      throw new InvalidImageError();
    }

    const result = await sharp(input, {
      failOn: 'error',
      limitInputPixels: 16_000_000,
    })
      .rotate()
      .resize({
        width: outputDimensions[purpose],
        height: outputDimensions[purpose],
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 82, effort: 4 })
      .toBuffer({ resolveWithObject: true });

    if (result.data.length > 5 * 1024 * 1024) throw new ProcessedImageTooLargeError();
    return { data: result.data, width: result.info.width, height: result.info.height };
  } catch (error) {
    if (error instanceof InvalidImageError || error instanceof ProcessedImageTooLargeError) {
      throw error;
    }
    throw new InvalidImageError();
  }
}
