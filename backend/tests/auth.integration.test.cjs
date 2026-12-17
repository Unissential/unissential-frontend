const assert = require('node:assert/strict');
const { randomBytes, randomUUID, createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required');
const database = new URL(databaseUrl);
if (
  !['postgres:', 'postgresql:'].includes(database.protocol) ||
  !['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) ||
  !/^unissential_test(?:_[a-z0-9_]+)?$/.test(database.pathname.slice(1))
) throw new Error('TEST_DATABASE_URL must point to a dedicated local test database');

process.env.DATABASE_URL = databaseUrl;
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.CLIENT_URL = 'http://127.0.0.1:3001';
process.env.EMAIL_TRANSPORT = 'file';
require('../dist/register-paths');
const app = require('../dist/app').default;
const prisma = require('../dist/config/database').default;

test('database-backed authentication, verification, session security and throttling', async () => {
  const marker = randomUUID();
  const email = `auth-${marker}@example.edu`;
  const password = 'TestPassword42!';
  const outbox = await fs.mkdtemp(path.join(os.tmpdir(), 'unissential-auth-test-'));
  process.env.EMAIL_OUTBOX_DIR = outbox;
  let server;
  try {
    server = await new Promise((resolve) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    const base = `http://127.0.0.1:${server.address().port}/api`;
    async function request(endpoint, method = 'GET', body, cookie, origin = process.env.CLIENT_URL) {
      const response = await fetch(`${base}${endpoint}`, {
        method,
        headers: {
          ...(origin ? { Origin: origin } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie') };
    }
    async function latestToken() {
      const files = await fs.readdir(outbox);
      assert.equal(files.length, 1);
      const file = path.join(outbox, files[0]);
      const message = JSON.parse(await fs.readFile(file, 'utf8'));
      await fs.unlink(file);
      return new URL(message.verificationUrl).searchParams.get('token');
    }
    const signup = { email: ` ${email.toUpperCase()} `, password, name: 'Test User', university: 'Test University' };
    assert.equal((await request('/auth/signup', 'POST', { ...signup, email: 'not-an-edu@example.com' })).status, 400);
    assert.equal((await request('/auth/signup', 'POST', { ...signup, password: 'weak' })).status, 400);
    const registered = await request('/auth/signup', 'POST', signup);
    assert.equal(registered.status, 202);
    assert.equal((await request('/auth/signup', 'POST', signup)).status, 202);
    const user = await prisma.user.findUnique({ where: { email } });
    assert.ok(user);
    assert.notEqual(user.password, password);
    assert.equal(await bcrypt.compare(password, user.password), true);
    const token = await latestToken();
    assert.equal(user.verificationToken, createHash('sha256').update(token).digest('hex'));
    assert.notEqual(user.verificationToken, token);
    assert.equal((await request('/auth/login', 'POST', { email, password })).status, 403);
    const unverifiedSessionId = randomBytes(32).toString('hex');
    await prisma.authSession.create({
      data: {
        id: createHash('sha256').update(unverifiedSessionId).digest('hex'),
        userId: user.id,
        expiresAt: new Date(Date.now() + 60000),
      },
    });
    const unverifiedToken = jwt.sign(
      { userId: user.id, email, sessionId: unverifiedSessionId },
      process.env.JWT_SECRET,
      { algorithm: 'HS256', issuer: 'unissential-backend', subject: user.id, expiresIn: 60 },
    );
    assert.equal(
      (await request('/marketplace', 'POST', {}, `unissential_session=${unverifiedToken}`)).status,
      403,
    );
    assert.equal((await request('/auth/login', 'POST', { email, password: 'wrong-password' })).status, 401);
    assert.equal((await request('/auth/resend-verification', 'POST', { email })).status, 200);
    assert.equal((await fs.readdir(outbox)).length, 0, 'resend cooldown');
    await prisma.user.update({ where: { id: user.id }, data: { verificationExpires: new Date(Date.now() - 1000), verificationSentAt: new Date(Date.now() - 61000) } });
    assert.equal((await request('/auth/verify-email', 'POST', { token })).status, 400);
    assert.equal((await request('/auth/resend-verification', 'POST', { email })).status, 200);
    const resentToken = await latestToken();
    assert.notEqual(resentToken, token);
    assert.equal((await request('/auth/verify-email', 'POST', { token })).status, 400);
    assert.equal((await request('/auth/verify-email', 'POST', { token: resentToken })).status, 200);
    assert.equal((await request('/auth/verify-email', 'POST', { token: resentToken })).status, 400);
    assert.equal(await prisma.notification.count({
      where: { userId: user.id, eventKey: `account:verified:${user.id}`, type: 'account' },
    }), 1);
    await prisma.authSession.update({
      where: { id: createHash('sha256').update(unverifiedSessionId).digest('hex') },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    assert.equal((await request('/auth/me', 'GET', undefined, `unissential_session=${unverifiedToken}`)).status, 401);
    assert.equal((await request('/auth/me')).status, 401);
    const fixedSessionId = randomBytes(32).toString('hex');
    const fixedSessionToken = jwt.sign(
      { userId: user.id, email, sessionId: fixedSessionId },
      process.env.JWT_SECRET,
      { algorithm: 'HS256', issuer: 'unissential-backend', subject: user.id, expiresIn: 60 },
    );
    const login = await request(
      '/auth/login',
      'POST',
      { email, password },
      `unissential_session=${fixedSessionToken}`,
    );
    assert.equal(login.status, 200);
    assert.equal(login.body.data.user.isVerified, true);
    assert.equal('password' in login.body.data.user, false);
    assert.equal('token' in login.body.data, false);
    assert.match(login.cookie, /HttpOnly/);
    assert.match(login.cookie, /SameSite=Lax/i);
    const issuedToken = login.cookie.split(';')[0].slice('unissential_session='.length);
    const issuedClaims = jwt.verify(issuedToken, process.env.JWT_SECRET);
    assert.notEqual(issuedClaims.sessionId, fixedSessionId, 'login must not adopt a caller-supplied session ID');
    assert.ok(await prisma.authSession.findUnique({
      where: { id: createHash('sha256').update(issuedClaims.sessionId).digest('hex') },
    }));
    const cookie = login.cookie.split(';')[0];
    assert.equal((await request('/auth/me', 'GET', undefined, cookie)).body.data.id, user.id);
    assert.equal((await request('/auth/profile', 'PUT', { name: 'Updated Name' }, cookie, null)).status, 403);
    assert.equal((await request('/auth/profile', 'PUT', { name: 'Updated Name' }, cookie, 'https://evil.example')).status, 403);
    assert.equal((await request('/auth/profile', 'PUT', { name: 'Updated Name' }, cookie)).body.data.name, 'Updated Name');
    assert.equal((await request('/auth/me', 'GET', undefined, 'unissential_session=invalid')).status, 401);
    const expired = jwt.sign({ userId: user.id, email, sessionId: randomBytes(32).toString('hex') }, process.env.JWT_SECRET, { algorithm: 'HS256', issuer: 'unissential-backend', subject: user.id, expiresIn: -1 });
    assert.equal((await request('/auth/me', 'GET', undefined, `unissential_session=${expired}`)).status, 401);
    const wrongAlgorithm = jwt.sign({ userId: user.id, email, sessionId: randomBytes(32).toString('hex') }, process.env.JWT_SECRET, { algorithm: 'HS384', issuer: 'unissential-backend', subject: user.id, expiresIn: 60 });
    assert.equal((await request('/auth/me', 'GET', undefined, `unissential_session=${wrongAlgorithm}`)).status, 401);
    assert.equal((await request('/auth/logout', 'POST', {}, cookie)).status, 200);
    assert.equal((await request('/auth/me', 'GET', undefined, cookie)).status, 401);
    let limited = false;
    for (let i = 0; i < 40; i++) {
      const response = await request('/auth/login', 'POST', { email, password: 'incorrect' });
      if (response.status === 429) { limited = true; break; }
    }
    assert.equal(limited, true, 'auth rate limiting');
  } finally {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await prisma.user.deleteMany({ where: { email } });
    await prisma.$disconnect();
    for (const file of await fs.readdir(outbox)) await fs.unlink(path.join(outbox, file));
    await fs.rmdir(outbox);
  }
});
