const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { test } = require('node:test');
const sharp = require('sharp');

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required');
const database = new URL(databaseUrl);
const databaseName = database.pathname.slice(1);
if (
  database.protocol !== 'postgresql:' ||
  database.hostname !== '127.0.0.1' ||
  !/^\d{1,5}$/.test(database.port) ||
  database.port === '55433' ||
  !/^unissential_test_day\d{3}_[a-f0-9]{12}_migration$/.test(databaseName)
) {
  throw new Error('Image integration tests require a dedicated loopback test database');
}

const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'unissential-image-db-test-'));
process.env.DATABASE_URL = databaseUrl;
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.CLIENT_URL = 'http://127.0.0.1:3001';
process.env.IMAGE_STORAGE_PROVIDER = 'local';
process.env.LOCAL_STORAGE_PATH = storageRoot;
require('../dist/register-paths');
const app = require('../dist/app').default;
const prisma = require('../dist/config/database').default;
const { generateToken } = require('../dist/utils/auth');
const { hashAuthToken } = require('../dist/services/auth.service');
const { syncResourceImageAssets } = require('../dist/services/image-asset.service');
const { removeStoredImage } = require('../dist/services/image-storage.service');

test('database-backed image upload, ownership, associations, replacement, privacy and account cleanup', async () => {
  const marker = randomUUID();
  const users = [];
  let server;
  let base;
  const images = [];

  const createUser = async (label) => {
    const user = await prisma.user.create({
      data: {
        email: `${marker}-${label}@example.edu`,
        name: `Image ${label}`,
        password: 'synthetic-password-hash',
        university: 'Image Test University',
        isVerified: true,
      },
    });
    users.push(user);
    const sessionId = randomBytes(32).toString('hex');
    await prisma.authSession.create({
      data: {
        id: hashAuthToken(sessionId),
        userId: user.id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
    return {
      user,
      cookie: `unissential_session=${encodeURIComponent(
        generateToken({
          userId: user.id,
          email: user.email,
          sessionId,
        })
      )}`,
    };
  };

  const request = async (url, cookie, method = 'GET', body) => {
    const route = url.startsWith('/api/') ? url.slice(4) : url;
    const response = await fetch(`${base}${route}`, {
      method,
      headers: {
        Origin: process.env.CLIENT_URL,
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { response, body: await response.json().catch(() => undefined) };
  };

  const upload = async (purpose, cookie) => {
    const png = await sharp({
      create: {
        width: 24,
        height: 16,
        channels: 3,
        background: { r: 25, g: 80, b: 145 },
      },
    })
      .png()
      .toBuffer();
    const form = new FormData();
    form.append('file', new Blob([png], { type: 'image/png' }), 'synthetic.png');
    const response = await fetch(`${base}/uploads/${purpose}`, {
      method: 'POST',
      headers: { Origin: process.env.CLIENT_URL, Cookie: cookie },
      body: form,
    });
    const body = await response.json();
    assert.equal(response.status, 201, JSON.stringify(body));
    const asset = await prisma.imageAsset.findUnique({ where: { id: body.data.id } });
    assert.ok(asset);
    images.push(asset);
    return { asset, reference: body.data.url };
  };

  const removeRemainingSyntheticObjects = async () => {
    const assets = users.length
      ? await prisma.imageAsset.findMany({ where: { ownerId: { in: users.map(({ id }) => id) } } })
      : [];
    for (const asset of [...images, ...assets]) {
      if (asset.provider === 'local') {
        await removeStoredImage({ provider: 'local', objectKey: asset.objectKey });
      }
    }
    if (users.length) {
      await prisma.user.deleteMany({ where: { id: { in: users.map(({ id }) => id) } } });
    }
  };

  try {
    const owner = await createUser('owner');
    const other = await createUser('other');
    const serverInstance = app.listen(0, '127.0.0.1');
    server = serverInstance;
    await new Promise((resolve, reject) => {
      serverInstance.once('listening', resolve);
      serverInstance.once('error', reject);
    });
    base = `http://127.0.0.1:${server.address().port}/api`;

    const avatar = await upload('avatar', owner.cookie);
    const listingImageA = await upload('listing', owner.cookie);
    const listingImageB = await upload('listing', owner.cookie);
    const marketplaceImage = await upload('marketplace', owner.cookie);
    const stagedImage = await upload('avatar', owner.cookie);

    const privateAnonymous = await request(stagedImage.reference);
    assert.equal(privateAnonymous.response.status, 404);
    const privateOwner = await request(stagedImage.reference, owner.cookie);
    assert.equal(privateOwner.response.status, 200);
    assert.match(privateOwner.response.headers.get('cache-control'), /private/);
    assert.equal((await request(stagedImage.reference, other.cookie)).response.status, 404);
    assert.equal(
      (await request(`/uploads/images/${stagedImage.asset.id}`, other.cookie, 'DELETE')).response
        .status,
      404
    );
    const stagedPath = path.join(storageRoot, stagedImage.asset.objectKey);
    assert.equal(
      (await request(`/uploads/images/${stagedImage.asset.id}`, owner.cookie, 'DELETE')).response
        .status,
      200
    );
    await assert.rejects(fs.promises.access(stagedPath), { code: 'ENOENT' });

    const avatarUpdate = await request('/auth/profile', owner.cookie, 'PUT', {
      profilePicture: avatar.reference,
    });
    assert.equal(avatarUpdate.response.status, 200, JSON.stringify(avatarUpdate.body));
    const avatarRow = await prisma.imageAsset.findUnique({ where: { id: avatar.asset.id } });
    assert.equal(avatarRow.resourceType, 'user');
    assert.equal(avatarRow.resourceId, owner.user.id);
    const publicAvatar = await request(avatar.reference);
    assert.equal(publicAvatar.response.status, 200);
    assert.match(publicAvatar.response.headers.get('cache-control'), /public/);

    const listingResponse = await request('/listings', owner.cookie, 'POST', {
      title: 'Synthetic image property',
      description: 'Synthetic housing listing with two test images.',
      price: 1200,
      location: 'Synthetic Test City',
      bedrooms: 2,
      bathrooms: 1,
      images: [listingImageA.reference, listingImageB.reference],
    });
    assert.equal(listingResponse.response.status, 201, JSON.stringify(listingResponse.body));
    const listingId = listingResponse.body.data.id;
    const listingAssets = await prisma.imageAsset.findMany({
      where: { resourceType: 'listing', resourceId: listingId },
    });
    assert.deepEqual(
      new Set(listingAssets.map(({ id }) => id)),
      new Set([listingImageA.asset.id, listingImageB.asset.id])
    );

    const productResponse = await request('/marketplace', owner.cookie, 'POST', {
      title: 'Synthetic image product',
      description: 'Synthetic product used for image association testing.',
      price: 25,
      location: 'Synthetic Test City',
      condition: 'good',
      category: 'miscellaneous',
      images: [marketplaceImage.reference],
    });
    assert.equal(productResponse.response.status, 201, JSON.stringify(productResponse.body));
    const productId = productResponse.body.data.id;
    const productAsset = await prisma.imageAsset.findUnique({
      where: { id: marketplaceImage.asset.id },
    });
    assert.equal(productAsset.resourceType, 'marketplace');
    assert.equal(productAsset.resourceId, productId);

    const crossUserAttach = await request('/marketplace', other.cookie, 'POST', {
      title: 'Synthetic rejected product',
      description: 'Synthetic product that must reject another user image.',
      price: 10,
      location: 'Synthetic Test City',
      condition: 'good',
      category: 'miscellaneous',
      images: [listingImageA.reference],
    });
    assert.equal(crossUserAttach.response.status, 400, JSON.stringify(crossUserAttach.body));
    assert.equal(
      await prisma.marketplaceProduct.count({ where: { title: 'Synthetic rejected product' } }),
      0
    );

    await assert.rejects(
      prisma.$transaction((tx) =>
        syncResourceImageAssets(tx, owner.user.id, 'listing', 'listing', randomUUID(), [
          listingImageA.reference,
        ])
      ),
      /Image resource is unavailable/
    );

    const tooManyImages = await request('/marketplace', owner.cookie, 'POST', {
      title: 'Synthetic rejected product',
      description: 'Synthetic product with too many images.',
      price: 10,
      location: 'Synthetic Test City',
      condition: 'good',
      category: 'miscellaneous',
      images: Array.from({ length: 11 }, (_, index) => `https://example.edu/${index}.webp`),
    });
    assert.equal(tooManyImages.response.status, 400);

    const productObjectPath = path.join(storageRoot, marketplaceImage.asset.objectKey);
    const replacedProduct = await request(`/marketplace/${productId}`, owner.cookie, 'PUT', {
      images: ['https://images.example.edu/legacy-product.jpg'],
    });
    assert.equal(replacedProduct.response.status, 200, JSON.stringify(replacedProduct.body));
    const remoteProduct = await prisma.marketplaceProduct.findUnique({ where: { id: productId } });
    assert.deepEqual(remoteProduct.images, ['https://images.example.edu/legacy-product.jpg']);
    await assert.rejects(fs.promises.access(productObjectPath), { code: 'ENOENT' });
    assert.equal(await prisma.imageAsset.count({ where: { id: marketplaceImage.asset.id } }), 0);

    const listingObjectPaths = [
      path.join(storageRoot, listingImageA.asset.objectKey),
      path.join(storageRoot, listingImageB.asset.objectKey),
    ];
    const replacedListing = await request(`/listings/${listingId}`, owner.cookie, 'PUT', {
      images: ['https://images.example.edu/legacy-property.jpg'],
    });
    assert.equal(replacedListing.response.status, 200, JSON.stringify(replacedListing.body));
    const remoteListing = await prisma.listing.findUnique({ where: { id: listingId } });
    assert.deepEqual(remoteListing.images, ['https://images.example.edu/legacy-property.jpg']);
    for (const objectPath of listingObjectPaths) {
      await assert.rejects(fs.promises.access(objectPath), { code: 'ENOENT' });
    }

    const deletingUser = await createUser('delete');
    const deleteAvatar = await upload('avatar', deletingUser.cookie);
    const stagedForDelete = await upload('listing', deletingUser.cookie);
    const emptyConversation = await prisma.conversation.create({
      data: { participants: { create: [{ userId: deletingUser.user.id }] } },
    });
    const profileSet = await request('/auth/profile', deletingUser.cookie, 'PUT', {
      profilePicture: deleteAvatar.reference,
    });
    assert.equal(profileSet.response.status, 200, JSON.stringify(profileSet.body));
    const deleteObjectPaths = [
      path.join(storageRoot, deleteAvatar.asset.objectKey),
      path.join(storageRoot, stagedForDelete.asset.objectKey),
    ];
    const accountDelete = await request('/auth/account', deletingUser.cookie, 'DELETE');
    assert.equal(accountDelete.response.status, 200, JSON.stringify(accountDelete.body));
    assert.equal(await prisma.user.count({ where: { id: deletingUser.user.id } }), 0);
    assert.equal(await prisma.imageAsset.count({ where: { ownerId: deletingUser.user.id } }), 0);
    assert.equal(await prisma.authSession.count({ where: { userId: deletingUser.user.id } }), 0);
    assert.equal(await prisma.conversation.count({ where: { id: emptyConversation.id } }), 0);
    for (const objectPath of deleteObjectPaths) {
      await assert.rejects(fs.promises.access(objectPath), { code: 'ENOENT' });
    }
  } finally {
    if (server) {
      await new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    }
    await removeRemainingSyntheticObjects();
    await prisma.$disconnect();
    await fs.promises.rm(storageRoot, { recursive: true, force: true });
  }
});
