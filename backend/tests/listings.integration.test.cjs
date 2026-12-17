const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { test } = require('node:test');

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required');
const database = new URL(databaseUrl);
const databaseName = database.pathname.slice(1);
const approvedDatabase = databaseName === 'unissential_test' && database.port === '55433';
const isolatedDatabase = /^unissential_test_[a-z0-9_]+$/.test(databaseName);
if (
  !['postgres:', 'postgresql:'].includes(database.protocol) ||
  !['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) ||
  !(approvedDatabase || isolatedDatabase)
) {
  throw new Error('Listing integration tests require the approved localhost test database');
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

test('listing CRUD, discovery filters, pagination, ownership and current-user data are enforced', async () => {
  const marker = randomUUID();
  const users = [];
  let server;

  try {
    for (const name of ['Listing Owner', 'Other Owner']) {
      users.push(
        await prisma.user.create({
          data: {
            email: `${marker}-${name.toLowerCase().replace(/ /g, '-')}@example.edu`,
            name,
            password: 'synthetic-password-hash',
            university: 'Listing Test University',
            isVerified: true,
          },
        })
      );
    }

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
        userId: user.id,
        email: user.email,
        sessionId,
      })}`);
    }

    const startServer = () =>
      new Promise((resolve) => {
        const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
      });
    server = await startServer();
    let base = `http://127.0.0.1:${server.address().port}/api`;
    const request = async (path, method = 'GET', cookie, body) => {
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

    const payload = {
      title: `Listing ${marker} A`,
      description: `First isolated property ${marker}`,
      price: 725.5,
      location: `North Campus ${marker}`,
      university: 'Example University',
      images: [],
      amenities: ['WiFi', 'Laundry'],
      bedrooms: 2,
      bathrooms: 1,
      furnished: true,
      petFriendly: false,
      leaseDuration: '6-months',
    };
    assert.equal((await request('/listings', 'POST', undefined, payload)).status, 401);
    assert.equal((await request('/listings', 'POST', cookies[0], { ...payload, propertyType: 'condo' })).status, 400);
    const created = await request('/listings', 'POST', cookies[0], payload);
    assert.equal(created.status, 201);
    const listingId = created.body.data.id;
    assert.equal(created.body.data.owner.id, users[0].id);
    assert.equal('email' in created.body.data.owner, false);
    assert.equal('password' in created.body.data.owner, false);
    assert.deepEqual(created.body.data.images, []);

    const second = await request('/listings', 'POST', cookies[0], {
      ...payload,
      title: `Listing ${marker} B`,
      description: `Second isolated property ${marker}`,
      price: 1200,
      amenities: ['WiFi', 'Parking'],
      bedrooms: 3,
      petFriendly: true,
      furnished: false,
    });
    assert.equal(second.status, 201);
    const otherOwnerListing = await request('/listings', 'POST', cookies[1], {
      ...payload,
      title: `Private owner listing ${marker}`,
      description: `Another owner's listing ${marker}`,
      location: `South Campus ${marker}`,
      price: 1800,
    });
    assert.equal(otherOwnerListing.status, 201);

    assert.equal((await request('/listings/me')).status, 401);
    const mine = await request('/listings/me?page=1&limit=10', 'GET', cookies[0]);
    assert.equal(mine.status, 200);
    assert.equal(mine.body.pagination.total, 2);
    assert.deepEqual(new Set(mine.body.data.map((item) => item.id)), new Set([listingId, second.body.data.id]));
    const otherMine = await request('/listings/me', 'GET', cookies[1]);
    assert.deepEqual(otherMine.body.data.map((item) => item.id), [otherOwnerListing.body.data.id]);

    const amenities = await request(
      `/listings?search=${encodeURIComponent(marker)}&amenities=WiFi&amenities=Laundry&minPrice=700.25&maxPrice=800&furnished=true&petFriendly=false`
    );
    assert.equal(amenities.status, 200);
    assert.deepEqual(amenities.body.data.map((item) => item.id), [listingId]);
    const location = await request(`/listings?location=${encodeURIComponent(marker)}&sort=price-asc`);
    assert.equal(location.status, 200);
    assert.equal(location.body.data[0].id, listingId);
    const pageOne = await request(`/listings?search=${encodeURIComponent(marker)}&limit=1&page=1&sort=price-asc`);
    const pageTwo = await request(`/listings?search=${encodeURIComponent(marker)}&limit=1&page=2&sort=price-asc`);
    assert.deepEqual(pageOne.body.pagination, { page: 1, limit: 1, total: 3, pages: 3 });
    assert.equal(pageOne.body.data[0].id, listingId);
    assert.equal(pageTwo.body.data[0].id, second.body.data.id);
    const sqlInjection = await request(`/listings?search=${encodeURIComponent("' OR '1'='1' --")}`);
    assert.equal(sqlInjection.status, 200);
    assert.equal(sqlInjection.body.data.some((item) => item.id === listingId), false);
    assert.equal(
      (await request(`/listings/${listingId}/availability`, 'DELETE', cookies[0])).status,
      404,
      'unsupported methods must not mutate listing state'
    );
    assert.equal(
      (await request(`/listings?search=${encodeURIComponent(marker)}&isAvailable=all`)).body.pagination.total,
      3
    );

    for (const query of [
      'page=0',
      'page=1x',
      'limit=101',
      'limit=1&limit=2',
      'sort=unsupported',
      'propertyType=condo',
      'minPrice=NaN',
      'minPrice=-1',
      'minPrice=1000&maxPrice=100',
      'bedrooms=1.5',
      'petFriendly=yes',
      'amenities=',
      'location=first&location=second',
    ]) {
      assert.equal((await request(`/listings?${query}`)).status, 400, query);
    }
    assert.equal((await request(`/listings/${listingId}`, 'PUT')).status, 401);
    assert.equal(
      (await request(`/listings/${listingId}`, 'PUT', cookies[1], { title: 'Unauthorized update' })).status,
      403
    );
    assert.equal((await request(`/listings/${listingId}`, 'DELETE', cookies[1])).status, 403);
    assert.equal((await request(`/listings/${listingId}`, 'PUT', cookies[0], {})).status, 400);

    const updated = await request(`/listings/${listingId}`, 'PUT', cookies[0], {
      title: `Updated listing ${marker}`,
      availableFrom: '2027-06-01T00:00:00.000Z',
      availableTo: '2027-06-30T00:00:00.000Z',
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.data.title, `Updated listing ${marker}`);
    assert.equal(
      (await request(`/listings/${listingId}`, 'PUT', cookies[0], {
        availableFrom: '2027-07-01T00:00:00.000Z',
        availableTo: '2027-06-01T00:00:00.000Z',
      })).status,
      400
    );
    assert.equal(
      (await request(`/listings/${listingId}/availability`, 'PATCH', cookies[0], { isAvailable: false, extra: true })).status,
      400
    );
    assert.equal(
      (await request(`/listings/${listingId}/availability`, 'PATCH', cookies[0], { isAvailable: false })).status,
      200
    );

    const detail = await request(`/listings/${listingId}`);
    assert.equal(detail.status, 200);
    assert.equal('email' in detail.body.data.owner, false);
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
    server = await startServer();
    base = `http://127.0.0.1:${server.address().port}/api`;
    assert.equal((await request(`/listings/${listingId}`)).body.data.title, `Updated listing ${marker}`);

    assert.equal((await request(`/listings/${listingId}`, 'DELETE', cookies[1])).status, 403);
    assert.equal((await request(`/listings/${listingId}`, 'DELETE', cookies[0])).status, 200);
    assert.equal((await request(`/listings/${listingId}`)).status, 404);
  } finally {
    if (server) {
      await new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    }
    await prisma.user.deleteMany({ where: { email: { startsWith: marker } } });
    await prisma.$disconnect();
  }
});
