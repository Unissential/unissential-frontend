import { randomUUID } from 'crypto';
import { Request, Response } from 'express';
import multer from 'multer';
import prisma from '@/config/database';
import { AuthRequest } from '@/middleware';
import { logSafeError } from '@/utils/safe-errors';
import { cleanupExpiredStagedImages } from '@/services/image-asset.service';
import {
  readImage,
  parseImageStorageProvider,
  removeStoredImage,
  storeImage,
} from '@/services/image-storage.service';
import type { ImagePurpose } from '@/services/image-storage.service';
import {
  InvalidImageError,
  ProcessedImage,
  ProcessedImageTooLargeError,
  processUploadedImage,
} from '@/services/image-processing.service';

const allowedMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

const imageIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const imageUploadParser = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 },
  fileFilter: (_req, file, callback) => {
    if (!allowedMimeTypes.has(file.mimetype)) {
      callback(new Error('Unsupported image type'));
      return;
    }
    callback(null, true);
  },
});

export class ImageUploadController {
  static async upload(req: AuthRequest, res: Response): Promise<Response> {
    if (!req.userId) {
      return res.status(401).json({ success: false, error: 'Authentication required' });
    }
    if (!['avatar', 'listing', 'marketplace'].includes(req.params.purpose)) {
      return res.status(400).json({ success: false, error: 'Invalid image purpose' });
    }
    if (!req.file || req.file.size === 0) {
      return res.status(400).json({ success: false, error: 'An image file is required' });
    }

    const purpose = req.params.purpose as ImagePurpose;
    let processed: ProcessedImage;
    try {
      processed = await processUploadedImage(req.file.buffer, req.file.mimetype, purpose);
    } catch (error) {
      if (error instanceof ProcessedImageTooLargeError) {
        return res
          .status(413)
          .json({ success: false, error: 'Processed image exceeds the 5 MB limit' });
      }
      if (error instanceof InvalidImageError) {
        return res.status(400).json({ success: false, error: 'Invalid or unsupported image data' });
      }
      throw error;
    }

    await cleanupExpiredStagedImages(req.userId);
    const stored = await storeImage(processed.data);
    const id = randomUUID();
    try {
      const image = await prisma.imageAsset.create({
        data: {
          id,
          ownerId: req.userId,
          purpose,
          provider: stored.provider,
          objectKey: stored.objectKey,
          contentType: 'image/webp',
          size: processed.data.length,
          width: processed.width,
          height: processed.height,
        },
      });
      return res.status(201).json({
        success: true,
        data: {
          id: image.id,
          url: `/api/uploads/images/${image.id}`,
          size: image.size,
          width: image.width,
          height: image.height,
          contentType: image.contentType,
        },
      });
    } catch (error) {
      try {
        await removeStoredImage(stored);
      } catch (cleanupError) {
        logSafeError('remove unregistered uploaded image', cleanupError);
      }
      throw error;
    }
  }

  static async get(req: AuthRequest, res: Response): Promise<Response> {
    const { id } = req.params;
    if (!imageIdPattern.test(id)) {
      return res.status(400).json({ success: false, error: 'Invalid image identifier' });
    }
    const image = await prisma.imageAsset.findUnique({ where: { id } });
    if (!image) return res.status(404).json({ success: false, error: 'Image not found' });

    const reference = `/api/uploads/images/${id}`;
    let isPublic = false;
    if (image.resourceType === 'user' && image.resourceId === image.ownerId) {
      const user = await prisma.user.findUnique({
        where: { id: image.ownerId },
        select: { profilePicture: true },
      });
      isPublic = user?.profilePicture === reference;
    } else if (image.resourceType === 'listing' && image.resourceId) {
      const listing = await prisma.listing.findUnique({
        where: { id: image.resourceId },
        select: { ownerId: true, images: true },
      });
      isPublic = listing?.ownerId === image.ownerId && listing.images.includes(reference);
    } else if (image.resourceType === 'marketplace' && image.resourceId) {
      const product = await prisma.marketplaceProduct.findUnique({
        where: { id: image.resourceId },
        select: { sellerId: true, images: true },
      });
      isPublic = product?.sellerId === image.ownerId && product.images.includes(reference);
    }

    if (!isPublic && req.userId !== image.ownerId) {
      return res.status(404).json({ success: false, error: 'Image not found' });
    }

    try {
      const contents = await readImage({
        provider: parseImageStorageProvider(image.provider),
        objectKey: image.objectKey,
      });
      res.setHeader('Content-Type', 'image/webp');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', isPublic ? 'public, max-age=3600' : 'private, no-store');
      return res.status(200).send(contents);
    } catch (error) {
      logSafeError('read stored image', error);
      return res.status(503).json({ success: false, error: 'Image storage is unavailable' });
    }
  }

  static async delete(req: AuthRequest, res: Response): Promise<Response> {
    const { id } = req.params;
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    if (!imageIdPattern.test(id)) {
      return res.status(400).json({ success: false, error: 'Invalid image identifier' });
    }

    const image = await prisma.imageAsset.findFirst({
      where: { id, ownerId: req.userId, resourceType: null, resourceId: null },
    });
    if (!image) return res.status(404).json({ success: false, error: 'Image not found' });

    const deleted = await prisma.imageAsset.deleteMany({
      where: { id, ownerId: req.userId, resourceType: null, resourceId: null },
    });
    if (!deleted.count) return res.status(409).json({ success: false, error: 'Image is in use' });
    try {
      await removeStoredImage({
        provider: parseImageStorageProvider(image.provider),
        objectKey: image.objectKey,
      });
    } catch (error) {
      logSafeError('remove deleted image object', error);
    }
    return res.status(200).json({ success: true });
  }
}

export function uploadFailureMiddleware(
  error: Error & { code?: string },
  _req: Request,
  res: Response,
  next: (error?: unknown) => void
): void {
  if (error instanceof multer.MulterError) {
    const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    res.status(status).json({
      success: false,
      error: status === 413 ? 'Image exceeds the 5 MB limit' : 'Invalid image upload',
    });
    return;
  }
  if (error.message === 'Unsupported image type') {
    res.status(400).json({
      success: false,
      error: 'Only JPEG, PNG, and WebP images are supported',
    });
    return;
  }
  next(error);
}
