import { ImageAsset, Prisma } from '@prisma/client';
import prisma from '@/config/database';
import { logSafeError } from '@/utils/safe-errors';
import { parseImageStorageProvider, removeStoredImage } from './image-storage.service';

export type ImageResourceType = 'user' | 'listing' | 'marketplace';
export type ImagePurpose = 'avatar' | 'listing' | 'marketplace';

const imageReferencePattern =
  /^\/api\/uploads\/images\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/;

export function getManagedImageIds(references: string[]): string[] {
  return Array.from(
    new Set(
      references.flatMap((reference) => {
        const match = imageReferencePattern.exec(reference);
        return match ? [match[1]] : [];
      })
    )
  );
}

export async function syncResourceImageAssets(
  tx: Prisma.TransactionClient,
  ownerId: string,
  purpose: ImagePurpose,
  resourceType: ImageResourceType,
  resourceId: string,
  references: string[]
): Promise<ImageAsset[]> {
  const resourceExists =
    resourceType === 'user'
      ? resourceId === ownerId &&
        (await tx.user.findFirst({ where: { id: resourceId }, select: { id: true } })) !== null
      : resourceType === 'listing'
        ? (await tx.listing.findFirst({
            where: { id: resourceId, ownerId },
            select: { id: true },
          })) !== null
        : (await tx.marketplaceProduct.findFirst({
            where: { id: resourceId, sellerId: ownerId },
            select: { id: true },
          })) !== null;
  if (!resourceExists) throw new Error('Image resource is unavailable');

  const imageIds = getManagedImageIds(references);
  const current = await tx.imageAsset.findMany({
    where: { ownerId, purpose, resourceType, resourceId },
  });
  if (!imageIds.length) {
    if (current.length) {
      await tx.imageAsset.updateMany({
        where: { ownerId, purpose, resourceType, resourceId },
        data: { resourceType: null, resourceId: null },
      });
    }
    return current;
  }

  const eligible = await tx.imageAsset.findMany({
    where: {
      id: { in: imageIds },
      ownerId,
      purpose,
      OR: [
        { resourceType: null, resourceId: null },
        { resourceType, resourceId },
      ],
    },
    select: { id: true },
  });
  if (eligible.length !== imageIds.length) {
    throw new Error('One or more uploaded images are unavailable');
  }

  const updated = await tx.imageAsset.updateMany({
    where: {
      id: { in: imageIds },
      ownerId,
      purpose,
      OR: [
        { resourceType: null, resourceId: null },
        { resourceType, resourceId },
      ],
    },
    data: { resourceType, resourceId },
  });
  if (updated.count !== imageIds.length) {
    throw new Error('One or more uploaded images are already in use');
  }

  const removed = current.filter((asset) => !imageIds.includes(asset.id));
  if (removed.length) {
    await tx.imageAsset.updateMany({
      where: { id: { in: removed.map((asset) => asset.id) }, ownerId, resourceType, resourceId },
      data: { resourceType: null, resourceId: null },
    });
  }
  return removed;
}

export async function detachResourceImageAssets(
  tx: Prisma.TransactionClient,
  resourceType: ImageResourceType,
  resourceId: string
): Promise<ImageAsset[]> {
  const assets = await tx.imageAsset.findMany({ where: { resourceType, resourceId } });
  if (assets.length) {
    await tx.imageAsset.updateMany({
      where: { resourceType, resourceId },
      data: { resourceType: null, resourceId: null },
    });
  }
  return assets;
}

export async function cleanupImageAssets(assets: ImageAsset[]): Promise<void> {
  const removed: ImageAsset[] = [];
  for (const asset of assets) {
    const deleted = await prisma.imageAsset.deleteMany({
      where: { id: asset.id, resourceType: null, resourceId: null },
    });
    if (deleted.count) removed.push(asset);
  }
  await removeStoredImageAssets(removed);
}

export async function removeStoredImageAssets(assets: ImageAsset[]): Promise<void> {
  for (const asset of assets) {
    try {
      await removeStoredImage({
        provider: parseImageStorageProvider(asset.provider),
        objectKey: asset.objectKey,
      });
    } catch (error) {
      logSafeError('remove image object after database deletion', error);
    }
  }
}

export async function cleanupExpiredStagedImages(ownerId: string): Promise<void> {
  const expiredBefore = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const expired = await prisma.imageAsset.findMany({
    where: {
      ownerId,
      resourceType: null,
      resourceId: null,
      createdAt: { lt: expiredBefore },
    },
  });
  await cleanupImageAssets(expired);
}
