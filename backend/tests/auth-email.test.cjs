'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const nodemailer = require('nodemailer');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'synthetic-only-secret-with-at-least-32-characters';
process.env.CLIENT_URL = 'http://localhost:3000';
process.env.EMAIL_TRANSPORT = 'smtp';
process.env.SMTP_HOST = 'email-smtp.us-east-2.amazonaws.com';
process.env.SMTP_PORT = '587';
process.env.SMTP_SECURE = 'false';
process.env.SMTP_USER = 'synthetic-smtp-user';
process.env.SMTP_PASSWORD = 'synthetic-smtp-password';
process.env.EMAIL_FROM = 'noreply@example.test';

require('../dist/register-paths');
const prisma = require('../dist/config/database').default;
const { NotificationService } = require('../dist/services/notification.service');
const app = require('../dist/app').default;

test('signup and resend commit before mocked SMTP, support recovery, and enforce verification and throttling', async () => {
  const originalTransaction = prisma.$transaction;
  const originalTransport = nodemailer.createTransport;
  const originalNotification = NotificationService.createAccountVerification;
  const originalError = console.error;
  const errors = [];
  const deliveries = [];
  let user;
  let inTransaction = false;
  let failCommit = false;
  let failDelivery = false;

  prisma.$transaction = async (callback) => {
    const previous = user && { ...user };
    inTransaction = true;
    const tx = {
      user: {
        findFirst: async ({ where }) =>
          user && user.email.toLowerCase() === where.email.equals.toLowerCase() ? user : null,
        create: async ({ data }) => {
          user = {
            ...data,
            id: 'synthetic-id',
            isVerified: false,
            profilePicture: null,
            bio: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          return user;
        },
        findUnique: async ({ where }) =>
          user && user.verificationToken === where.verificationToken ? user : null,
        updateMany: async ({ where, data }) => {
          if (!user || user.id !== where.id || user.isVerified) return { count: 0 };
          if (where.verificationToken &&
              (user.verificationToken !== where.verificationToken ||
               user.verificationExpires <= where.verificationExpires.gt)) return { count: 0 };
          if (where.OR && user.verificationSentAt &&
              user.verificationSentAt > where.OR[1].verificationSentAt.lte) return { count: 0 };
          Object.assign(user, data);
          return { count: 1 };
        },
      },
    };
    try {
      const result = await callback(tx);
      if (failCommit) throw new Error('synthetic-commit-failure');
      return result;
    } catch (error) {
      user = previous;
      throw error;
    } finally {
      inTransaction = false;
    }
  };
  nodemailer.createTransport = (options) => {
    assert.equal(options.host, 'email-smtp.us-east-2.amazonaws.com');
    assert.equal(options.port, 587);
    assert.equal(options.secure, false);
    assert.equal(options.requireTLS, true);
    assert.deepEqual(options.auth, { user: 'synthetic-smtp-user', pass: 'synthetic-smtp-password' });
    return {
      sendMail: async (message) => {
        assert.equal(inTransaction, false, 'SMTP must not run inside a database transaction');
        if (failDelivery) throw new Error('synthetic-smtp-password');
        deliveries.push(message);
      },
      close() {},
    };
  };
  NotificationService.createAccountVerification = async () => ({ id: 'synthetic-notification' });
  console.error = (...args) => errors.push(args.join(' '));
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
    const signup = {
      email: 'student@example.edu',
      password: 'TestPassword42!',
      name: 'Test User',
      university: 'Test University',
    };
    failCommit = true;
    assert.equal((await post('signup', signup)).status, 500);
    assert.equal(deliveries.length, 0, 'failed commits must not send email');
    assert.equal(user, undefined);
    failCommit = false;
    failDelivery = true;
    assert.equal((await post('signup', signup)).status, 500);
    assert.ok(user, 'an SMTP failure must not discard the committed signup');
    failDelivery = false;
    assert.equal((await post('signup', signup)).status, 202);
    assert.equal(deliveries.length, 0);
    user.verificationSentAt = new Date(Date.now() - 61_000);
    assert.equal((await post('resend-verification', { email: signup.email })).status, 200);
    assert.equal(deliveries.length, 1, 'resend must recover a failed initial delivery');
    user = undefined;
    deliveries.length = 0;
    assert.equal((await post('signup', signup)).status, 202);
    assert.equal(deliveries.length, 1);
    assert.equal(deliveries[0].from, 'noreply@example.test');
    assert.equal(deliveries[0].to, signup.email);
    const link = new URL(deliveries[0].text.match(/Verify your email address: (.+)/)[1]);
    assert.equal(link.origin, process.env.CLIENT_URL);
    assert.equal(link.pathname, '/verify-email');
    const originalToken = link.searchParams.get('token');
    assert.match(originalToken, /^[a-f0-9]{64}$/);
    assert.equal((await post('resend-verification', { email: signup.email })).status, 200);
    assert.equal(deliveries.length, 1, 'resend cooldown must suppress delivery');
    user.verificationSentAt = new Date(Date.now() - 61_000);
    const savedHash = user.verificationToken;
    failCommit = true;
    assert.equal((await post('resend-verification', { email: signup.email })).status, 500);
    assert.equal(user.verificationToken, savedHash);
    assert.equal(deliveries.length, 1, 'failed resend commits must not send email');
    failCommit = false;
    failDelivery = true;
    const failed = await post('resend-verification', { email: signup.email });
    assert.equal(failed.status, 500);
    assert.deepEqual(failed.body, { success: false, error: 'Internal server error' });
    assert.equal(JSON.stringify(errors).includes('synthetic-smtp-password'), false);
    assert.equal((await post('verify-email', { token: originalToken })).status, 400);
    failDelivery = false;
    user.verificationSentAt = new Date(Date.now() - 61_000);
    assert.equal((await post('resend-verification', { email: signup.email })).status, 200);
    assert.equal(deliveries.length, 2);
    const newLink = new URL(deliveries[1].text.match(/Verify your email address: (.+)/)[1]);
    const token = newLink.searchParams.get('token');
    assert.notEqual(token, originalToken);
    assert.equal((await post('verify-email', { token })).status, 200);
    assert.equal((await post('verify-email', { token })).status, 400);
    assert.equal((await post('resend-verification', { email: signup.email })).status, 200);
    assert.equal(deliveries.length, 2);
    let limited = false;
    for (let i = 0; i < 35; i++) {
      if ((await post('verify-email', { token: 'bad' })).status === 429) {
        limited = true;
        break;
      }
    }
    assert.equal(limited, true);
  } finally {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    prisma.$transaction = originalTransaction;
    nodemailer.createTransport = originalTransport;
    NotificationService.createAccountVerification = originalNotification;
    console.error = originalError;
  }
});
