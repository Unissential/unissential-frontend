const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { SESv2Client, SendEmailCommand } = require('@aws-sdk/client-sesv2');
const nodemailer = require('nodemailer');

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
    const verificationUrl = new URL(
      message.text.split('\n')[2].replace('Verify your email address: ', '')
    );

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

    process.env.EMAIL_TRANSPORT = 'ses';
    process.env.AWS_REGION = 'us-east-2';
    process.env.EMAIL_FROM = 'no-reply@example.edu';
    process.env.SES_CONFIGURATION_SET = 'unissential-prod';
    await assert.doesNotReject(assertEmailTransport());
    delete process.env.AWS_REGION;
    await assert.rejects(
      assertEmailTransport(),
      /SES email configuration is incomplete or invalid/
    );

    delete process.env.SMTP_PASSWORD;
    process.env.EMAIL_TRANSPORT = 'smtp';
    await assert.rejects(assertEmailTransport(), /incomplete or invalid/);
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!(key in previous)) delete process.env[key];
    }
    Object.assign(process.env, previous);
  }
});

test('SES transport sends a verification email through the configured AWS identity', async () => {
  const previous = { ...process.env };
  const originalSend = SESv2Client.prototype.send;
  let command;
  process.env.NODE_ENV = 'production';
  process.env.EMAIL_TRANSPORT = 'ses';
  process.env.AWS_REGION = 'us-east-2';
  process.env.EMAIL_FROM = 'no-reply@example.edu';
  process.env.SES_CONFIGURATION_SET = 'unissential-prod';
  process.env.CLIENT_URL = 'https://unissential.example';
  SESv2Client.prototype.send = async function (request) {
    command = request;
    return {};
  };

  try {
    await sendVerificationEmail('student@example.edu', 'synthetic-token');
    assert.ok(command instanceof SendEmailCommand);
    assert.equal(command.input.FromEmailAddress, 'no-reply@example.edu');
    assert.equal(command.input.ConfigurationSetName, 'unissential-prod');
    assert.deepEqual(command.input.Destination.ToAddresses, ['student@example.edu']);
    assert.equal(command.input.Content.Simple.Subject.Data, 'Verify your Unissential account');
    assert.match(command.input.Content.Simple.Body.Text.Data, /synthetic-token/);
    assert.match(command.input.Content.Simple.Body.Html.Data, /Verify email/);
  } finally {
    SESv2Client.prototype.send = originalSend;
    for (const key of Object.keys(process.env)) {
      if (!(key in previous)) delete process.env[key];
    }
    Object.assign(process.env, previous);
  }
});

test('SMTP verification links use the configured HTTPS frontend origin', async () => {
  const previous = { ...process.env };
  const originalTransport = nodemailer.createTransport;
  let message;
  process.env.NODE_ENV = 'production';
  process.env.EMAIL_TRANSPORT = 'smtp';
  process.env.SMTP_HOST = 'email-smtp.us-east-2.amazonaws.com';
  process.env.SMTP_PORT = '587';
  process.env.SMTP_SECURE = 'false';
  process.env.SMTP_USER = 'synthetic-user';
  process.env.SMTP_PASSWORD = 'synthetic-password';
  process.env.EMAIL_FROM = 'noreply@example.test';
  process.env.CLIENT_URL = 'https://development.example.test';
  nodemailer.createTransport = () => ({
    sendMail: async (value) => { message = value; },
    close() {},
  });
  try {
    await sendVerificationEmail('student@example.edu', 'synthetic-token');
    const link = new URL(message.text.match(/Verify your email address: (.+)/)[1]);
    assert.equal(link.origin, 'https://development.example.test');
    assert.equal(link.pathname, '/verify-email');
    assert.equal(link.searchParams.get('token'), 'synthetic-token');
    process.env.CLIENT_URL = 'http://development.example.test';
    await assert.rejects(assertEmailTransport(), /Email link origin is invalid/);
  } finally {
    nodemailer.createTransport = originalTransport;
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
