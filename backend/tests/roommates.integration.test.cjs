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
  throw new Error('Roommate integration tests require the approved localhost test database');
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

test('roommate profiles enforce session ownership, validation, filtering and persistence', async () => {
  const marker = randomUUID();
  const users = [];
  let server;
  try {
    for (const name of ['Alex Roommate', 'Jordan Student', 'Taylor Student']) {
      users.push(await prisma.user.create({
        data: {
          email: `${marker}-${name.toLowerCase().replace(/ /g, '-')}@example.edu`,
          name,
          password: 'synthetic-password-hash',
          university: 'Day 024 Test University',
          isVerified: true,
        },
      }));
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

    const startServer = () => new Promise((resolve) => {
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

    const firstPayload = {
      age: 23,
      major: 'Computer Science',
      budget: 800,
      interests: ['climbing', 'music'],
      sleepSchedule: 'night_owl',
      cleanliness: 'very_clean',
      smoking: false,
      partying: false,
      bio: 'Looking for a quiet roommate.',
    };
    assert.equal((await request('/roommates', 'POST', undefined, firstPayload)).status, 401);
    const created = await request('/roommates', 'POST', cookies[0], firstPayload);
    assert.equal(created.status, 201);
    const profileId = created.body.data.id;
    assert.equal(created.body.data.user.id, users[0].id);
    assert.equal('email' in created.body.data.user, false);
    assert.equal('password' in created.body.data.user, false);
    assert.equal((await request('/roommates', 'POST', cookies[0], firstPayload)).status, 400);
    assert.equal(
      (await request('/roommates', 'POST', cookies[1], { ...firstPayload, userId: users[0].id })).status,
      400
    );

    const secondPayload = { ...firstPayload, age: 21, budget: 1200, major: 'Biology', interests: ['reading'] };
    const second = await request('/roommates', 'POST', cookies[1], secondPayload);
    assert.equal(second.status, 201);
    const third = await request('/roommates', 'POST', cookies[2], {
      ...firstPayload, age: 25, budget: 1800, major: 'History', interests: ['hiking'],
    });
    assert.equal(third.status, 201);

    assert.equal((await request('/roommates/me')).status, 401);
    assert.equal((await request('/roommates/me', 'GET', cookies[0])).body.data.id, profileId);
    assert.equal((await request(`/roommates/${profileId}`, 'PUT', cookies[1], { budget: 1 })).status, 404);
    assert.equal((await prisma.roommateProfile.findUnique({ where: { id: profileId } })).budget, 800);
    assert.equal((await request('/roommates', 'PUT', cookies[0], { budget: 900 })).status, 200);
    assert.equal((await request('/roommates', 'PUT', cookies[1], { budget: 1400 })).status, 200);
    assert.equal((await prisma.roommateProfile.findUnique({ where: { id: profileId } })).budget, 900);
    assert.equal((await request('/roommates', 'PUT', cookies[1], { userId: users[0].id })).status, 400);
    assert.equal((await request('/roommates', 'PUT', cookies[1], {})).status, 400);

    const search = await request('/roommates?search=alex&minBudget=850&maxBudget=950&sort=budget-asc');
    assert.equal(search.status, 200);
    assert.deepEqual(search.body.data.map((profile) => profile.id), [profileId]);
    const interests = await request('/roommates?interests=hiking');
    assert.equal(interests.body.data[0].id, third.body.data.id);
    const pageOne = await request('/roommates?limit=1&page=1&sort=budget-asc');
    const pageTwo = await request('/roommates?limit=1&page=2&sort=budget-asc');
    assert.deepEqual(pageOne.body.pagination, { page: 1, limit: 1, total: 3, pages: 3 });
    assert.equal(pageOne.body.data[0].budget, 900);
    assert.equal(pageTwo.body.data[0].budget, 1400);
    for (const invalid of [
      'page=0',
      'limit=101',
      'sort=unsupported',
      'minBudget=1300&maxBudget=1000',
      'sleepSchedule=Night%20Owl',
      'search=one&search=two',
      'location=Cambridge',
    ]) {
      assert.equal((await request(`/roommates?${invalid}`)).status, 400, invalid);
    }

    assert.equal((await request('/roommates', 'DELETE')).status, 401);
    assert.equal((await request('/roommates', 'DELETE', cookies[2])).status, 200);
    assert.equal((await request('/roommates/me', 'GET', cookies[2])).status, 404);
    assert.equal((await prisma.roommateProfile.findUnique({ where: { id: profileId } })).budget, 900);

    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    server = await startServer();
    base = `http://127.0.0.1:${server.address().port}/api`;
    const persisted = await fetch(`${base}/roommates/me`, {
      headers: { Origin: process.env.CLIENT_URL, Cookie: cookies[0] },
    });
    assert.equal(persisted.status, 200);
    assert.equal((await persisted.json()).data.id, profileId);

    assert.equal((await request(`/roommates/${profileId}`, 'DELETE', cookies[1])).status, 404);
    assert.equal((await request('/roommates', 'DELETE', cookies[0])).status, 200);
  } finally {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await prisma.user.deleteMany({ where: { email: { startsWith: marker } } });
    await prisma.$disconnect();
  }
});
