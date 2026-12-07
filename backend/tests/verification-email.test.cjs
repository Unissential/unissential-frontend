const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

require('../dist/register-paths');
const {
  assertEmailTransport,
  sendVerificationEmail,
} = require('../dist/services/verification-email.service');

test('local email transport writes a branded verification message to the private outbox', async () => {
  const outbox = await fs.mkdtemp(path.join(os.tmpdir(), 'unissential-email-test-'));
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    transport: process.env.EMAIL_TRANSPORT,
    outbox: process.env.EMAIL_OUTBOX_DIR,
    clientUrl: process.env.CLIENT_URL,
  };
  process.env.NODE_ENV = 'test';
  process.env.EMAIL_TRANSPORT = 'file';
  process.env.EMAIL_OUTBOX_DIR = outbox;
  process.env.CLIENT_URL = 'http://localhost:3000';

  try {
    await sendVerificationEmail('student@example.edu', '<synthetic&token>');
    const [file] = await fs.readdir(outbox);
    const message = JSON.parse(await fs.readFile(path.join(outbox, file), 'utf8'));
    const verificationUrl = new URL(message.text.split('\n')[2].replace('Verify your email address: ', ''));

    assert.equal(message.to, 'student@example.edu');
    assert.equal(message.subject, 'Verify your Unissential account');
    assert.equal(verificationUrl.origin, 'http://localhost:3000');
    assert.equal(verificationUrl.pathname, '/verify-email');
    assert.equal(verificationUrl.searchParams.get('token'), '<synthetic&token>');
    assert.match(message.html, /Verify your email address/);
    assert.doesNotMatch(message.html, /<synthetic&token>/);
  } finally {
    await fs.rm(outbox, { recursive: true, force: true });
    for (const [key, value] of Object.entries({
      NODE_ENV: previous.nodeEnv,
      EMAIL_TRANSPORT: previous.transport,
      EMAIL_OUTBOX_DIR: previous.outbox,
      CLIENT_URL: previous.clientUrl,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('production rejects local outbox transport and validates SMTP configuration without sending', async () => {
  const previous = { ...process.env };
  process.env.NODE_ENV = 'production';
  process.env.CLIENT_URL = 'https://unissential.example';
  process.env.EMAIL_TRANSPORT = 'file';
  process.env.EMAIL_OUTBOX_DIR = os.tmpdir();

  try {
    await assert.rejects(assertEmailTransport(), /disabled in production/);
    process.env.EMAIL_TRANSPORT = 'smtp';
    process.env.EMAIL_FROM = 'Unissential <no-reply@example.edu>';
    process.env.SMTP_HOST = 'email-smtp.us-east-1.amazonaws.com';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_SECURE = 'false';
    process.env.SMTP_USER = 'synthetic-user';
    process.env.SMTP_PASSWORD = 'synthetic-password';
    await assert.doesNotReject(assertEmailTransport());

    delete process.env.SMTP_PASSWORD;
    await assert.rejects(assertEmailTransport(), /incomplete or invalid/);
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!(key in previous)) delete process.env[key];
    }
    Object.assign(process.env, previous);
  }
});

test('verification email rejects invalid recipients before delivery', async () => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    transport: process.env.EMAIL_TRANSPORT,
    clientUrl: process.env.CLIENT_URL,
  };
  process.env.NODE_ENV = 'test';
  process.env.EMAIL_TRANSPORT = 'smtp';
  process.env.CLIENT_URL = 'http://localhost:3000';

  try {
    await assert.rejects(
      sendVerificationEmail('student@example.edu\r\nBcc: other@example.edu', 'token'),
      /Invalid email recipient/
    );
  } finally {
    for (const [key, value] of Object.entries({
      NODE_ENV: previous.nodeEnv,
      EMAIL_TRANSPORT: previous.transport,
      CLIENT_URL: previous.clientUrl,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
