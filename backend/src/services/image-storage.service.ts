import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { randomUUID } from 'crypto';
import { mkdir, readFile, realpath, unlink, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';

export type ImageStorageProvider = 'local' | 's3';
export type ImagePurpose = 'avatar' | 'listing' | 'marketplace';

export interface StoredImage {
  provider: ImageStorageProvider;
  objectKey: string;
}

export function parseImageStorageProvider(provider: string): ImageStorageProvider {
  if (provider !== 'local' && provider !== 's3') {
    throw new Error('Unsupported stored image provider');
  }
  return provider;
}

const projectRoot = path.resolve(__dirname, '..', '..', '..');
let s3Client: S3Client | undefined;

function getProvider(): ImageStorageProvider {
  const provider = process.env.IMAGE_STORAGE_PROVIDER || 'local';
  if (provider !== 'local' && provider !== 's3') {
    throw new Error('IMAGE_STORAGE_PROVIDER must be local or s3');
  }
  if (process.env.NODE_ENV === 'production' && provider !== 's3') {
    throw new Error('Production image storage must use S3');
  }
  return provider;
}

function getLocalRoot(): string {
  const configured = process.env.LOCAL_STORAGE_PATH;
  const localAppData = process.env.LOCALAPPDATA;
  const root =
    configured ||
    (localAppData
      ? path.join(localAppData, 'Unissential', 'uploads')
      : path.join(os.homedir(), '.local', 'share', 'Unissential', 'uploads'));
  if (!path.isAbsolute(root)) throw new Error('LOCAL_STORAGE_PATH must be an absolute path');
  const resolved = path.resolve(root);
  assertOutsideProject(resolved);
  return resolved;
}

function assertOutsideProject(root: string): void {
  const relative = path.relative(projectRoot, root);
  if (
    !relative ||
    (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  ) {
    throw new Error('Local image storage must be outside the application directory');
  }
}

async function getCanonicalLocalRoot(): Promise<string> {
  const root = getLocalRoot();
  await mkdir(root, { recursive: true, mode: 0o700 });
  const canonicalRoot = await realpath(root);
  assertOutsideProject(canonicalRoot);
  return canonicalRoot;
}

function getS3Config(): { region: string; bucket: string } {
  const region = process.env.AWS_REGION;
  const bucket = process.env.AWS_S3_BUCKET;
  if (!region || !/^[a-z]{2}(?:-gov)?-[a-z]+-\d$/.test(region)) {
    throw new Error('A valid AWS_REGION is required for S3 image storage');
  }
  if (!bucket || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new Error('A valid AWS_S3_BUCKET is required for S3 image storage');
  }
  return { region, bucket };
}

function getS3Client(): S3Client {
  const { region } = getS3Config();
  if (!s3Client) s3Client = new S3Client({ region });
  return s3Client;
}

function validateObjectKey(key: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/.test(key)) {
    throw new Error('Invalid image object key');
  }
}

export function validateImageStorageConfiguration(): void {
  const provider = getProvider();
  if (provider === 's3') getS3Config();
  else getLocalRoot();
}

export async function storeImage(contents: Buffer): Promise<StoredImage> {
  const provider = getProvider();
  const objectKey = `${randomUUID()}.webp`;

  if (provider === 'local') {
    const canonicalRoot = await getCanonicalLocalRoot();
    const target = path.join(canonicalRoot, objectKey);
    await writeFile(target, contents, { flag: 'wx', mode: 0o600 });
  } else {
    const { bucket } = getS3Config();
    await getS3Client().send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: objectKey,
        Body: contents,
        ContentType: 'image/webp',
        ServerSideEncryption: 'AES256',
        CacheControl: 'private, max-age=3600',
      })
    );
  }

  return { provider, objectKey };
}

export async function readImage(image: StoredImage): Promise<Buffer> {
  validateObjectKey(image.objectKey);
  if (image.provider === 'local') {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Local image objects are unavailable in production');
    }
    const canonicalRoot = await getCanonicalLocalRoot();
    return readFile(path.join(canonicalRoot, image.objectKey));
  }

  const { bucket } = getS3Config();
  const response = await getS3Client().send(
    new GetObjectCommand({ Bucket: bucket, Key: image.objectKey })
  );
  if (!response.Body) throw new Error('Stored image has no content');
  return Buffer.from(await response.Body.transformToByteArray());
}

export async function removeStoredImage(image: StoredImage): Promise<void> {
  validateObjectKey(image.objectKey);
  if (image.provider === 'local') {
    const canonicalRoot = await getCanonicalLocalRoot();
    const target = path.join(canonicalRoot, image.objectKey);
    try {
      await unlink(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    return;
  }

  const { bucket } = getS3Config();
  await getS3Client().send(new DeleteObjectCommand({ Bucket: bucket, Key: image.objectKey }));
}
