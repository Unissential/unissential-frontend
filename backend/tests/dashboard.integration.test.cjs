const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { test } = require('node:test');

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required');
const database = new URL(databaseUrl);
if (
  !['postgres:', 'postgresql:'].includes(database.protocol) ||
  !['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) ||
  !/^unissential_test(?:_[a-z0-9_]+)?$/.test(database.pathname.slice(1))
) {
  throw new Error('Dashboard integration tests require a dedicated local test database');
}

process.env.DATABASE_URL = databaseUrl;
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.CLIENT_URL = 'http://127.0.0.1:3001';
require('../dist/register-paths');
const app = require('../dist/app').default;
const prisma = require('../dist/config/database').default;
const { generateToken } = require('../dist/utils/auth');
const { hashAuthToken } = require('../dist/services/auth.service');

test('dashboard summary and saved resources are authenticated, accurate, isolated, and persistent', async () => {
  const marker = randomUUID();
  const users = [];
  let server;
  const startServer = () => new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });

  try {
    for (const name of ['Dashboard Owner', 'Other User']) {
      users.push(await prisma.user.create({
        data: {
          email: `${marker}-${name.toLowerCase().replace(/ /g, '-')}@example.edu`,
          name,
          password: 'synthetic-password-hash',
          university: 'Dashboard Test University',
          isVerified: true,
        },
      }));
    }

    const now = Date.now();
    const older = (hours) => new Date(now - hours * 60 * 60 * 1000);
    const [, inactiveListing, otherListing] = await Promise.all([
      prisma.listing.create({
        data: {
          title: `Owner property ${marker}`, description: 'Synthetic', price: 700,
          location: 'Owner location', images: [], amenities: [], bedrooms: 2, bathrooms: 1,
          ownerId: users[0].id, isAvailable: true, createdAt: older(72),
        },
      }),
      prisma.listing.create({
        data: {
          title: `Inactive property ${marker}`, description: 'Synthetic', price: 800,
          location: 'Owner location', images: [], amenities: [], bedrooms: 1, bathrooms: 1,
          ownerId: users[0].id, isAvailable: false, createdAt: older(48),
        },
      }),
      prisma.listing.create({
        data: {
          title: `Other property ${marker}`, description: 'Synthetic', price: 900,
          location: 'Other location', images: [], amenities: [], bedrooms: 1, bathrooms: 1,
          ownerId: users[1].id,
        },
      }),
    ]);
    const [, soldProduct, otherProduct] = await Promise.all([
      prisma.marketplaceProduct.create({
        data: {
          title: `Owner product ${marker}`, description: 'Synthetic', price: 25,
          location: 'Owner location', condition: 'good', category: 'other', images: [],
          sellerId: users[0].id, isAvailable: true, createdAt: older(36),
        },
      }),
      prisma.marketplaceProduct.create({
        data: {
          title: `Sold product ${marker}`, description: 'Synthetic', price: 35,
          location: 'Owner location', condition: 'good', category: 'other', images: [],
          sellerId: users[0].id, isAvailable: false, createdAt: older(24),
        },
      }),
      prisma.marketplaceProduct.create({
        data: {
          title: `Other product ${marker}`, description: 'Synthetic', price: 45,
          location: 'Other location', condition: 'good', category: 'other', images: [],
          sellerId: users[1].id,
        },
      }),
    ]);
    const [ownRoommate, otherRoommate] = await Promise.all([
      prisma.roommateProfile.create({
        data: {
          age: 21, university: 'Dashboard Test University', budget: 1100, interests: [],
          sleepSchedule: 'flexible', cleanliness: 'flexible', userId: users[0].id,
          createdAt: older(12),
        },
      }),
      prisma.roommateProfile.create({
        data: {
          age: 22, university: 'Other University', budget: 1200, interests: [],
          sleepSchedule: 'flexible', cleanliness: 'flexible', userId: users[1].id,
        },
      }),
    ]);

    await Promise.all([
      prisma.savedItem.create({
        data: { userId: users[0].id, itemType: 'listing', itemId: otherListing.id, createdAt: older(3) },
      }),
      prisma.savedProduct.create({
        data: { userId: users[0].id, productId: otherProduct.id, createdAt: older(2) },
      }),
      prisma.savedRoommate.create({
        data: { userId: users[0].id, roommateId: otherRoommate.id, createdAt: older(1) },
      }),
    ]);

    const cookies = [];
    for (const user of users) {
      const sessionId = randomBytes(32).toString('hex');
      await prisma.authSession.create({
        data: {
          id: hashAuthToken(sessionId),
          userId: user.id,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      });
      cookies.push(`unissential_session=${generateToken({
        userId: user.id, email: user.email, sessionId,
      })}`);
    }
    const expiredSessionId = randomBytes(32).toString('hex');
    await prisma.authSession.create({
      data: {
        id: hashAuthToken(expiredSessionId),
        userId: users[0].id,
        expiresAt: older(1),
      },
    });
    const expiredCookie = `unissential_session=${generateToken({
      userId: users[0].id, email: users[0].email, sessionId: expiredSessionId,
    })}`;

    server = await startServer();
    let base = `http://127.0.0.1:${server.address().port}/api`;
    const request = async (path, cookie, method = 'GET', body) => {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: {
          Origin: process.env.CLIENT_URL,
          ...(cookie ? { Cookie: cookie } : {}),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json() };
    };

    assert.equal((await request('/dashboard/summary')).status, 401);
    assert.equal((await request('/dashboard/summary', expiredCookie)).status, 401);

    const summary = await request('/dashboard/summary', cookies[0]);
    assert.equal(summary.status, 200);
    assert.deepEqual(summary.body.data.listings, { total: 2, active: 1, inactive: 1 });
    assert.deepEqual(summary.body.data.products, { total: 2, available: 1, sold: 1 });
    assert.equal(summary.body.data.roommateProfile.id, ownRoommate.id);
    assert.equal(summary.body.data.roommateProfile.status, 'active');
    assert.deepEqual(summary.body.data.savedResources, {
      listings: 1, products: 1, roommates: 1, total: 3,
    });
    assert.equal(summary.body.data.user.email, users[0].email);
    assert.equal('password' in summary.body.data.user, false);
    assert.deepEqual(
      summary.body.data.recentActivity.map((item) => item.type).slice(0, 3),
      ['roommate_saved', 'product_saved', 'listing_saved']
    );
    const activityDates = summary.body.data.recentActivity.map((item) => Date.parse(item.createdAt));
    assert.deepEqual(activityDates, [...activityDates].sort((a, b) => b - a));

    const profileUpdate = await request(
      '/auth/profile',
      cookies[0],
      'PUT',
      { name: `Updated ${marker}`, bio: 'Dashboard profile updated', profilePicture: 'https://example.edu/profile.png' }
    );
    assert.equal(profileUpdate.status, 200);
    const updatedSummary = await request('/dashboard/summary', cookies[0]);
    assert.equal(updatedSummary.body.data.user.name, `Updated ${marker}`);
    assert.equal(updatedSummary.body.data.user.bio, 'Dashboard profile updated');
    assert.equal(updatedSummary.body.data.user.profilePicture, 'https://example.edu/profile.png');

    const otherSummary = await request('/dashboard/summary', cookies[1]);
    assert.deepEqual(otherSummary.body.data.listings, { total: 1, active: 1, inactive: 0 });
    assert.deepEqual(otherSummary.body.data.products, { total: 1, available: 1, sold: 0 });
    assert.deepEqual(otherSummary.body.data.savedResources, {
      listings: 0, products: 0, roommates: 0, total: 0,
    });

    assert.equal((await request('/marketplace/me')).status, 401);
    const ownProducts = await request('/marketplace/me?page=1&limit=10', cookies[0]);
    assert.equal(ownProducts.body.pagination.total, 2);
    assert.ok(ownProducts.body.data.every((product) => product.seller.id === users[0].id));
    assert.equal((await request(`/marketplace/me/${ownProducts.body.data[0].id}`, cookies[0])).status, 200);
    assert.equal((await request(`/marketplace/me/${ownProducts.body.data[0].id}`, cookies[1])).status, 404);
    const otherProducts = await request('/marketplace/me?page=1&limit=10', cookies[1]);
    assert.equal(otherProducts.body.pagination.total, 1);
    assert.equal(otherProducts.body.data[0].id, otherProduct.id);

    const savedPageOne = await request('/dashboard/saved?page=1&limit=2', cookies[0]);
    assert.equal(savedPageOne.status, 200);
    assert.equal(savedPageOne.body.pagination.total, 3);
    assert.equal(savedPageOne.body.data.items.length, 2);
    assert.equal(savedPageOne.body.data.counts.total, 3);
    assert.ok(Date.parse(savedPageOne.body.data.items[0].savedAt) >= Date.parse(savedPageOne.body.data.items[1].savedAt));
    const savedPageTwo = await request('/dashboard/saved?page=2&limit=2', cookies[0]);
    assert.equal(savedPageTwo.body.data.items.length, 1);
    assert.notEqual(savedPageOne.body.data.items[0].id, savedPageTwo.body.data.items[0].id);
    const savedProducts = await request('/dashboard/saved?type=product&page=1&limit=10', cookies[0]);
    assert.equal(savedProducts.body.pagination.total, 1);
    assert.equal(savedProducts.body.data.items[0].type, 'product');
    assert.equal(savedProducts.body.data.items[0].id, otherProduct.id);
    assert.equal((await request('/dashboard/saved?page=0', cookies[0])).status, 400);
    assert.equal((await request('/dashboard/saved?type=invalid', cookies[0])).status, 400);
    assert.equal((await request('/dashboard/saved', cookies[1])).body.pagination.total, 0);

    await new Promise((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve())
    );
    server = await startServer();
    base = `http://127.0.0.1:${server.address().port}/api`;
    const afterRestart = await request('/dashboard/summary', cookies[0]);
    assert.equal(afterRestart.status, 200);
    assert.equal(afterRestart.body.data.listings.total, 2);
    assert.equal(afterRestart.body.data.savedResources.total, 3);
    assert.equal(afterRestart.body.data.user.name, `Updated ${marker}`);
  } finally {
    if (server) {
      await new Promise((resolve, reject) =>
        server.close((error) => error ? reject(error) : resolve())
      );
    }
    if (users.length) {
      await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } });
    }
    await prisma.$disconnect();
  }
});
