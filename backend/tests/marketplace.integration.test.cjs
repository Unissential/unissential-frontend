const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { test } = require('node:test');

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('TEST_DATABASE_URL must point to a dedicated local unissential_test database');
}
const database = new URL(databaseUrl);
if (
  !['postgres:', 'postgresql:'].includes(database.protocol) ||
  !['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) ||
  !/^unissential_test(?:_[a-z0-9_]+)?$/.test(database.pathname.slice(1))
) {
  throw new Error('TEST_DATABASE_URL must use localhost and a database named unissential_test');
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

test('marketplace CRUD, pagination, privacy and saved products enforce ownership', async () => {
  const marker = randomUUID();
  const users = [];
  let server;
  try {
    for (const name of ['Seller', 'Buyer', 'Other']) {
      users.push(
        await prisma.user.create({
          data: {
            email: `${marker}-${name.toLowerCase()}@example.edu`,
            name,
            password: 'test-password-hash',
            university: 'Test University',
            isVerified: true,
          },
        })
      );
    }

    server = await new Promise((resolve) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const tokens = [];
    for (const user of users) {
      const sessionId = randomBytes(32).toString('hex');
      await prisma.authSession.create({
        data: { id: hashAuthToken(sessionId), userId: user.id, expiresAt: new Date(Date.now() + 3600000) },
      });
      tokens.push(generateToken({ userId: user.id, email: user.email, sessionId }));
    }

    async function requestApi(path, method = 'GET', token, body) {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: {
          Origin: process.env.CLIENT_URL,
          ...(token ? { Cookie: `unissential_session=${token}` } : {}),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json() };
    }
    async function request(path, method = 'GET', token, body) {
      return requestApi(`/marketplace${path}`, method, token, body);
    }

    const payload = {
      title: `Test product ${marker}`,
      description: 'An isolated marketplace test product',
      price: 42.5,
      location: 'Test town',
      category: 'textbooks',
      condition: 'good',
      images: ['https://example.com/product.jpg'],
    };

    assert.equal((await request('', 'POST', undefined, payload)).status, 401);
    const created = await request('', 'POST', tokens[0], payload);
    assert.equal(created.status, 201);
    const productId = created.body.data.id;
    const stored = await prisma.marketplaceProduct.findUnique({ where: { id: productId } });
    assert.equal(stored.sellerId, users[0].id);
    assert.deepEqual(stored.images, payload.images);
    assert.deepEqual(Object.keys(created.body.data.seller).sort(), [
      'id',
      'isVerified',
      'name',
      'profilePicture',
    ]);

    const list = await request(`?search=${marker}&page=1&limit=1&minPrice=42.4&maxPrice=42.6&category=textbooks&condition=good`);
    assert.equal(list.status, 200);
    assert.equal(list.body.data[0].id, productId);
    assert.deepEqual(list.body.pagination, { page: 1, limit: 1, total: 1, pages: 1 });
    assert.equal('email' in list.body.data[0].seller, false);
    const second = await request('', 'POST', tokens[0], {
      ...payload,
      title: `Second product ${marker}`,
      price: 50,
    });
    assert.equal(second.status, 201);
    const firstPage = await request(`?search=${marker}&page=1&limit=1&sort=price-asc`);
    const secondPage = await request(`?search=${marker}&page=2&limit=1&sort=price-asc`);
    assert.deepEqual(firstPage.body.pagination, { page: 1, limit: 1, total: 2, pages: 2 });
    assert.equal(firstPage.body.data[0].id, productId);
    assert.equal(secondPage.body.data[0].id, second.body.data.id);
    const sqlInjection = await request(`?search=${encodeURIComponent("' OR '1'='1' --")}`);
    assert.equal(sqlInjection.status, 200);
    assert.equal(sqlInjection.body.data.some((product) => product.id === productId), false);
    const detail = await request(`/${productId}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.id, productId);
    assert.equal('email' in detail.body.data.seller, false);

    for (const query of [
      'page=0',
      'page=-1',
      'page=1x',
      'page=1000001',
      'limit=101',
      'limit=1.5',
      'limit=1&limit=2',
    ]) {
      assert.equal((await request(`?${query}`)).status, 400, query);
    }
    for (const query of [
      'category=unknown',
      'condition=unknown',
      'deliveryType=unknown',
      'sort=unknown',
      'minPrice=NaN',
      'minPrice=-1',
      'minPrice=50&maxPrice=10',
      `search=${'x'.repeat(201)}`,
      'location=first&location=second',
    ]) {
      assert.equal((await request(`?${query}`)).status, 400, query.slice(0, 40));
    }
    assert.equal((await request('/saved')).status, 401);
    assert.equal((await request('/saved?limit=101', 'GET', tokens[1])).status, 400);
    assert.equal((await request(`/${productId}/saved`)).status, 401);
    assert.equal((await request(`/${productId}/save`, 'POST')).status, 401);
    assert.equal((await request(`/${productId}/save`, 'DELETE')).status, 401);
    assert.equal(
      (await request(`/${productId}`, 'PUT', undefined, { title: 'Updated title' })).status,
      401
    );
    assert.equal((await request(`/${productId}/sold`, 'PATCH')).status, 401);
    assert.equal((await request(`/${productId}`, 'DELETE')).status, 401);

    assert.equal(
      (await request(`/${productId}`, 'PUT', tokens[1], { title: 'Updated title' })).status,
      403
    );
    assert.equal((await request(`/${productId}/sold`, 'PATCH', tokens[1])).status, 403);
    assert.equal((await request(`/${productId}`, 'DELETE', tokens[1])).status, 403);
    const updated = await request(`/${productId}`, 'PUT', tokens[0], {
      title: `Updated ${marker}`,
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.data.title, `Updated ${marker}`);
    assert.equal((await prisma.marketplaceProduct.findUnique({ where: { id: productId } })).title, `Updated ${marker}`);

    assert.equal((await request(`/${productId}/save`, 'POST', tokens[1])).status, 200);
    assert.ok(await prisma.savedProduct.findUnique({ where: { userId_productId: { userId: users[1].id, productId } } }));
    assert.equal((await request(`/${productId}/saved`, 'GET', tokens[1])).body.data.isSaved, true);
    assert.equal((await request(`/${productId}/saved`, 'GET', tokens[2])).body.data.isSaved, false);
    const saved = await request('/saved', 'GET', tokens[1]);
    assert.equal(saved.status, 200);
    assert.deepEqual(
      saved.body.data.map((product) => product.id),
      [productId]
    );
    assert.equal('email' in saved.body.data[0].seller, false);
    assert.deepEqual((await request('/saved', 'GET', tokens[2])).body.data, []);
    assert.equal((await request(`/${productId}/save`, 'DELETE', tokens[2])).status, 200);
    assert.equal((await request(`/${productId}/saved`, 'GET', tokens[1])).body.data.isSaved, true);
    assert.equal((await request(`/${productId}/save`, 'DELETE', tokens[1])).status, 200);
    assert.equal(await prisma.savedProduct.findUnique({ where: { userId_productId: { userId: users[1].id, productId } } }), null);
    assert.equal((await request(`/${productId}/saved`, 'GET', tokens[1])).body.data.isSaved, false);

    const listingPayload = {
      title: `Test listing ${marker}`,
      description: 'An isolated listing ownership test',
      price: 500,
      location: 'Test Campus',
      images: ['https://example.com/listing.jpg'],
      bedrooms: 1,
      bathrooms: 1,
    };
    assert.equal((await requestApi('/listings', 'POST', undefined, listingPayload)).status, 401);
    const listing = await requestApi('/listings', 'POST', tokens[0], listingPayload);
    assert.equal(listing.status, 201);
    assert.equal('email' in listing.body.data.owner, false);
    assert.equal((await requestApi(`/listings/${listing.body.data.id}`, 'PUT', tokens[1], { title: 'Not the owner' })).status, 403);
    assert.equal((await requestApi(`/listings/${listing.body.data.id}`, 'DELETE', tokens[1])).status, 403);
    assert.equal((await requestApi(`/listings/${listing.body.data.id}`, 'DELETE', tokens[0])).status, 200);

    const profilePayload = { age: 22, budget: 500, sleepSchedule: 'flexible', cleanliness: 'flexible' };
    assert.equal((await requestApi('/roommates', 'POST', undefined, profilePayload)).status, 401);
    const profile = await requestApi('/roommates', 'POST', tokens[0], profilePayload);
    assert.equal(profile.status, 201);
    assert.equal('email' in profile.body.data.user, false);
    assert.equal((await requestApi('/roommates', 'PUT', tokens[1], { budget: 900 })).status, 404);
    assert.equal((await requestApi('/roommates', 'DELETE', tokens[1])).status, 404);
    const unchanged = await requestApi(`/roommates/${profile.body.data.id}`);
    assert.equal(unchanged.body.data.budget, 500);
    assert.equal('email' in unchanged.body.data.user, false);
    assert.equal((await requestApi('/roommates', 'DELETE', tokens[0])).status, 200);

    assert.equal(
      (await request(`/${productId}/sold`, 'PATCH', tokens[0])).body.data.isAvailable,
      false
    );
    assert.equal((await request(`/${productId}`, 'DELETE', tokens[0])).status, 200);
    assert.equal(await prisma.marketplaceProduct.findUnique({ where: { id: productId } }), null);
    assert.equal((await request(`/${productId}`)).status, 404);
  } finally {
    if (server)
      await new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    if (users.length)
      await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } });
    await prisma.$disconnect();
  }
});
