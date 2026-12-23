'use strict';

const assert = require('node:assert/strict');
const { randomBytes, randomUUID, createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const nodemailer = require('nodemailer');

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required');
const database = new URL(databaseUrl);
if (
  database.protocol !== 'postgresql:' ||
  database.hostname !== '127.0.0.1' ||
  database.port !== '5432' ||
  database.username !== 'day033' ||
  database.pathname !== '/unissential_test_day033_0123456789ab_migration' ||
  database.search || database.hash ||
  process.env.CI !== 'true'
) throw new Error('This test requires the dedicated GitHub Actions PostgreSQL service');

process.env.DATABASE_URL = databaseUrl;
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.CLIENT_URL = 'http://127.0.0.1:3001';
process.env.EMAIL_TRANSPORT = 'smtp';
process.env.SMTP_HOST = 'smtp.example.test';
process.env.SMTP_PORT = '587';
process.env.SMTP_SECURE = 'false';
process.env.SMTP_USER = 'synthetic-user';
process.env.SMTP_PASSWORD = 'synthetic-password';
process.env.EMAIL_FROM = 'noreply@example.test';

const messages = [];
let failDelivery = false;
nodemailer.createTransport = () => ({
  sendMail: async (message) => {
    if (failDelivery) throw new Error('synthetic SMTP failure');
    messages.push(message);
    return { accepted: [message.to] };
  },
  close() {},
});

require('../dist/register-paths');
const app = require('../dist/app').default;
const prisma = require('../dist/config/database').default;

test('PostgreSQL 16 migrations, concurrent signup and resend, and SMTP recovery', async (t) => {
  const email = `ses-${randomUUID()}@example.edu`;
  const recoveryEmail = `ses-${randomUUID()}@example.edu`;
  const signup = { email, password: 'TestPassword42!', name: 'Test User', university: 'Test University' };
  let server;
  try {
    server = await new Promise((resolve) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    async function post(endpoint, body) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/${endpoint}`, {
        method: 'POST',
        headers: { Origin: process.env.CLIENT_URL, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    }
    const token = (message) => new URL(message.text.match(/Verify your email address: (.+)/)[1]).searchParams.get('token');

    await t.test('all six migrations are applied to PostgreSQL 16', async () => {
      const version = await prisma.$queryRaw`SHOW server_version_num`;
      assert.equal(Math.floor(Number(version[0].server_version_num) / 10000), 16);
      const migrations = await prisma.$queryRaw`SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations" ORDER BY migration_name`;
      const expected = fs.readdirSync(path.join(__dirname, '..', 'prisma', 'migrations'), { withFileTypes: true })
        .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
      assert.equal(expected.length, 6);
      assert.deepEqual(migrations.map((migration) => migration.migration_name), expected);
      assert.ok(migrations.every((migration) => migration.finished_at && !migration.rolled_back_at));
    });
    await t.test('concurrent signup creates one account and sends one message', async () => {
      const results = await Promise.all(Array.from({ length: 4 }, () => post('signup', signup)));
      assert.deepEqual(results.map((result) => result.status), [202, 202, 202, 202]);
      assert.equal(await prisma.user.count({ where: { email } }), 1);
      assert.equal(messages.length, 1);
      const user = await prisma.user.findUniqueOrThrow({ where: { email } });
      assert.equal(user.verificationToken, createHash('sha256').update(token(messages[0])).digest('hex'));
    });
    await t.test('cooldown and concurrent resend send only one new message', async () => {
      assert.equal((await post('resend-verification', { email })).status, 200);
      assert.equal(messages.length, 1);
      await prisma.user.update({ where: { email }, data: { verificationSentAt: new Date(Date.now() - 61_000) } });
      const results = await Promise.all(Array.from({ length: 4 }, () => post('resend-verification', { email })));
      assert.deepEqual(results.map((result) => result.status), [200, 200, 200, 200]);
      assert.equal(messages.length, 2);
      assert.notEqual(token(messages[0]), token(messages[1]));
    });
    await t.test('failed SMTP delivery surfaces an error and recovers by resend', async () => {
      await prisma.user.update({ where: { email }, data: { verificationSentAt: new Date(Date.now() - 61_000) } });
      failDelivery = true;
      const failed = await post('resend-verification', { email });
      assert.equal(failed.status, 500);
      assert.deepEqual(failed.body, { success: false, error: 'Internal server error' });
      assert.equal(messages.length, 2);
      assert.equal((await post('verify-email', { token: token(messages[1]) })).status, 400);
      failDelivery = false;
      assert.equal((await post('resend-verification', { email })).status, 200);
      assert.equal(messages.length, 2);
      await prisma.user.update({ where: { email }, data: { verificationSentAt: new Date(Date.now() - 61_000) } });
      assert.equal((await post('resend-verification', { email })).status, 200);
      assert.equal(messages.length, 3);
    });
    await t.test('verification succeeds once with the recovered token', async () => {
      const verificationToken = token(messages[2]);
      assert.equal((await post('verify-email', { token: verificationToken })).status, 200);
      assert.equal((await post('verify-email', { token: verificationToken })).status, 400);
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { email } })).isVerified, true);
    });
    await t.test('a failed signup email can be recovered without creating another account', async () => {
      failDelivery = true;
      assert.equal((await post('signup', { ...signup, email: recoveryEmail })).status, 500);
      assert.equal(await prisma.user.count({ where: { email: recoveryEmail } }), 1);
      failDelivery = false;
      await prisma.user.update({ where: { email: recoveryEmail }, data: { verificationSentAt: new Date(Date.now() - 61_000) } });
      assert.equal((await post('resend-verification', { email: recoveryEmail })).status, 200);
      assert.equal(messages.length, 4);
      assert.equal(messages[3].to, recoveryEmail);
      assert.equal((await post('verify-email', { token: token(messages[3]) })).status, 200);
    });
  } finally {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await prisma.user.deleteMany({ where: { email: { in: [email, recoveryEmail] } } });
    await prisma.$disconnect();
  }
});
