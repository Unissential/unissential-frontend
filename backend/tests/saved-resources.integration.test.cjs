const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { test } = require('node:test');

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required');
const database = new URL(databaseUrl);
const databaseName = database.pathname.slice(1);
const approvedDatabase = databaseName === 'unissential_test' && database.port === '55433';
const rehearsalDatabase = /^unissential_test_day\d{3}_[a-f0-9]{12}_migration$/.test(databaseName);
if (!['postgres:', 'postgresql:'].includes(database.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) ||
    !(approvedDatabase || rehearsalDatabase)) {
  throw new Error('Saved-resource integration tests require the approved localhost test database');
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
const { SavedResourceService } = require('../dist/services/saved-resource.service');

test('listing and roommate saves are authenticated, isolated, concurrent-safe and sanitized', async () => {
  const marker = randomUUID();
  const users = [];
  let server;
  try {
    for (const name of ['Owner', 'Buyer', 'Other']) {
      users.push(await prisma.user.create({
        data: {
          email: `${marker}-${name.toLowerCase()}@example.edu`,
          name, password: 'synthetic-hash', university: 'Test University', isVerified: true,
        },
      }));
    }
    const listing = await prisma.listing.create({
      data: {
        title: 'Synthetic listing', description: 'Synthetic', price: 100,
        location: 'Test', images: [], amenities: [], bedrooms: 1, bathrooms: 1,
        ownerId: users[0].id,
      },
    });
    const roommate = await prisma.roommateProfile.create({
      data: {
        age: 25, university: 'Test University', budget: 500, interests: [],
        sleepSchedule: 'flexible', cleanliness: 'flexible', userId: users[0].id,
      },
    });
    const product = await prisma.marketplaceProduct.create({
      data: {
        title: 'Synthetic product', description: 'Synthetic', price: 20,
        location: 'Test', condition: 'good', category: 'other', images: [],
        sellerId: users[0].id,
      },
    });
    const cookies = [];
    for (const user of users) {
      const sessionId = randomBytes(32).toString('hex');
      await prisma.authSession.create({
        data: { id: hashAuthToken(sessionId), userId: user.id, expiresAt: new Date(Date.now() + 3600000) },
      });
      cookies.push(`unissential_session=${generateToken({ userId: user.id, email: user.email, sessionId })}`);
    }
    server = await new Promise((resolve) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    const base = `http://127.0.0.1:${server.address().port}/api`;
    async function request(path, method = 'GET', cookie) {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: { Origin: process.env.CLIENT_URL, ...(cookie ? { Cookie: cookie } : {}) },
      });
      return { status: response.status, body: await response.json() };
    }
    for (const [resource, id] of [['listings', listing.id], ['roommates', roommate.id]]) {
      assert.equal((await request(`/${resource}/saved`)).status, 401);
      assert.equal((await request(`/${resource}/${id}/save`, 'POST')).status, 401);
      const saves = await Promise.all(Array.from({ length: 10 }, () =>
        request(`/${resource}/${id}/save`, 'POST', cookies[1])));
      assert.deepEqual(saves.map((result) => result.status), Array(10).fill(200));
      assert.equal((await request(`/${resource}/${id}/saved`, 'GET', cookies[1])).body.data.isSaved, true);
      assert.equal((await request(`/${resource}/${id}/saved`, 'GET', cookies[2])).body.data.isSaved, false);
      const buyerList = await request(`/${resource}/saved`, 'GET', cookies[1]);
      assert.equal(buyerList.status, 200);
      assert.equal(buyerList.body.pagination.total, 1);
      assert.equal(buyerList.body.data[0].id, id);
      const publicUser = buyerList.body.data[0].owner || buyerList.body.data[0].user;
      assert.equal('email' in publicUser, false);
      assert.equal('password' in publicUser, false);
      assert.equal((await request(`/${resource}/saved`, 'GET', cookies[2])).body.pagination.total, 0);
      assert.equal((await request(`/${resource}/${id}/save`, 'DELETE', cookies[2])).status, 200);
      assert.equal((await request(`/${resource}/${id}/saved`, 'GET', cookies[1])).body.data.isSaved, true);
      assert.equal((await request(`/${resource}/missing-id/save`, 'POST', cookies[1])).status, 404);
      assert.equal((await request(`/${resource}/missing-id/saved`, 'GET', cookies[1])).status, 404);
      assert.equal((await request(`/${resource}/missing-id/save`, 'DELETE', cookies[1])).status, 404);
      assert.equal((await request(`/${resource}/saved?page=0`, 'GET', cookies[1])).status, 400);
      const originalSave = SavedResourceService.save;
      const originalLog = console.error;
      const logs = [];
      try {
        SavedResourceService.save = async () => { throw new Error('private-sensitive-detail'); };
        console.error = (...args) => logs.push(JSON.stringify(args));
        const failure = await request(`/${resource}/${id}/save`, 'POST', cookies[1]);
        assert.equal(failure.status, 500);
        assert.equal(failure.body.error, 'Service unavailable');
        assert.doesNotMatch(JSON.stringify(failure.body) + logs.join(''), /private-sensitive-detail/);
      } finally {
        SavedResourceService.save = originalSave;
        console.error = originalLog;
      }
      assert.equal((await request(`/${resource}/${id}/save`, 'DELETE', cookies[1])).status, 200);
      assert.equal((await request(`/${resource}/${id}/saved`, 'GET', cookies[1])).body.data.isSaved, false);
      assert.equal((await request(`/${resource}/${id}/save`, 'POST', cookies[1])).status, 200);
    }
    for (const [resource, id] of [
      ['listings', listing.id], ['roommates', roommate.id], ['marketplace', product.id],
    ]) {
      assert.equal((await request(`/${resource}/${id}/save`, 'POST')).status, 401);
      assert.equal((await request(`/${resource}/${id}/save`, 'POST', cookies[2])).status, 200);
      const concurrentSaves = await Promise.all(Array.from({ length: 10 }, () =>
        request(`/${resource}/${id}/save`, 'POST', cookies[1])));
      assert.deepEqual(concurrentSaves.map((result) => result.status), Array(10).fill(200));
      const mixed = await Promise.all(Array.from({ length: 20 }, (_, index) =>
        request(`/${resource}/${id}/save`, index % 2 ? 'DELETE' : 'POST', cookies[1])));
      assert.deepEqual(mixed.map((result) => result.status), Array(20).fill(200));
      const count = resource === 'listings'
        ? await prisma.savedItem.count({ where: { userId: users[1].id, itemId: id } })
        : resource === 'roommates'
          ? await prisma.savedRoommate.count({ where: { userId: users[1].id, roommateId: id } })
          : await prisma.savedProduct.count({ where: { userId: users[1].id, productId: id } });
      assert.ok(count <= 1);
      const deletes = await Promise.all(Array.from({ length: 10 }, () =>
        request(`/${resource}/${id}/save`, 'DELETE', cookies[1])));
      assert.deepEqual(deletes.map((result) => result.status), Array(10).fill(200));
      assert.equal((await request(`/${resource}/${id}/saved`, 'GET', cookies[1])).body.data.isSaved, false);
      assert.equal((await request(`/${resource}/${id}/saved`, 'GET', cookies[2])).body.data.isSaved, true);
      assert.equal((await request(`/${resource}/${id}/save`, 'POST', cookies[1])).status, 200);
    }
    assert.equal(await prisma.savedItem.count({ where: { userId: users[1].id, itemId: listing.id } }), 1);
    assert.equal(await prisma.savedRoommate.count({ where: { userId: users[1].id, roommateId: roommate.id } }), 1);
    await prisma.listing.delete({ where: { id: listing.id } });
    await prisma.roommateProfile.delete({ where: { id: roommate.id } });
    assert.equal(await prisma.savedItem.count({ where: { userId: users[1].id } }), 0);
    assert.equal(await prisma.savedRoommate.count({ where: { userId: users[1].id } }), 0);
  } finally {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await prisma.user.deleteMany({ where: { email: { startsWith: marker } } });
    await prisma.$disconnect();
  }
});
