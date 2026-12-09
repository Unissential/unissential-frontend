const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { mkdtemp, rm } = require('node:fs/promises');
const { test } = require('node:test');
const sharp = require('sharp');

const {
  processUploadedImage,
  InvalidImageError,
} = require('../dist/services/image-processing.service');
const {
  readImage,
  removeStoredImage,
  storeImage,
  validateImageStorageConfiguration,
} = require('../dist/services/image-storage.service');

test('image processing validates signatures, rotates orientation, strips metadata, and limits dimensions', async () => {
  const input = await sharp({
    create: {
      width: 1200,
      height: 600,
      channels: 3,
      background: { r: 20, g: 80, b: 140 },
    },
  })
    .jpeg()
    .withMetadata({ orientation: 6 })
    .toBuffer();

  const result = await processUploadedImage(input, 'image/jpeg', 'avatar');
  const outputMetadata = await sharp(result.data).metadata();

  assert.equal(outputMetadata.format, 'webp');
  assert.equal(outputMetadata.orientation, undefined);
  assert.equal(result.width, 256);
  assert.equal(result.height, 512);
  assert.equal(result.data.length > 0, true);
});

test('image processing rejects MIME/signature mismatches and undecodable data', async () => {
  await assert.rejects(
    processUploadedImage(Buffer.from('not an image'), 'image/png', 'listing'),
    InvalidImageError
  );
  await assert.rejects(
    processUploadedImage(Buffer.from('anything'), 'application/octet-stream', 'avatar'),
    InvalidImageError
  );
});

test('local storage writes, reads, and removes only generated image keys outside the repository', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unissential-image-test-'));
  const previousProvider = process.env.IMAGE_STORAGE_PROVIDER;
  const previousPath = process.env.LOCAL_STORAGE_PATH;
  process.env.IMAGE_STORAGE_PROVIDER = 'local';
  process.env.LOCAL_STORAGE_PATH = root;
  t.after(async () => {
    if (previousProvider === undefined) delete process.env.IMAGE_STORAGE_PROVIDER;
    else process.env.IMAGE_STORAGE_PROVIDER = previousProvider;
    if (previousPath === undefined) delete process.env.LOCAL_STORAGE_PATH;
    else process.env.LOCAL_STORAGE_PATH = previousPath;
    await rm(root, { recursive: true, force: true });
  });

  validateImageStorageConfiguration();
  const contents = Buffer.from('processed image bytes');
  const stored = await storeImage(contents);
  assert.equal(stored.provider, 'local');
  assert.match(stored.objectKey, /^[0-9a-f-]{36}\.webp$/);
  assert.deepEqual(await readImage(stored), contents);
  await removeStoredImage(stored);
  await assert.rejects(readImage(stored), { code: 'ENOENT' });
});

test('local storage rejects a path inside the application repository', () => {
  const previousProvider = process.env.IMAGE_STORAGE_PROVIDER;
  const previousPath = process.env.LOCAL_STORAGE_PATH;
  process.env.IMAGE_STORAGE_PROVIDER = 'local';
  process.env.LOCAL_STORAGE_PATH = path.resolve(__dirname, '..');
  try {
    assert.throws(validateImageStorageConfiguration, /outside the application directory/);
  } finally {
    if (previousProvider === undefined) delete process.env.IMAGE_STORAGE_PROVIDER;
    else process.env.IMAGE_STORAGE_PROVIDER = previousProvider;
    if (previousPath === undefined) delete process.env.LOCAL_STORAGE_PATH;
    else process.env.LOCAL_STORAGE_PATH = previousPath;
  }
});
