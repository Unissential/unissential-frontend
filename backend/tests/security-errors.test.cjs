const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const { Prisma } = require('@prisma/client');
const { z } = require('zod');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-only-secret-with-at-least-32-characters';
require('../dist/register-paths');
const { ListingController } = require('../dist/controllers/listing.controller');
const { RoommateController } = require('../dist/controllers/roommate.controller');
const { ListingService } = require('../dist/services/listing.service');
const { RoommateService } = require('../dist/services/roommate.service');
const { HealthController } = require('../dist/controllers/health.controller');
const { errorMiddleware, requestLogger, validateRequest } = require('../dist/middleware');
const prisma = require('../dist/config/database').default;

function response() {
  return {
    locals: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test('request logs contain route patterns instead of sensitive URL paths', () => {
  const { EventEmitter } = require('node:events');
  const originalLog = console.log;
  const lines = [];
  console.log = (...args) => lines.push(args.join(' '));
  try {
    for (const route of [{ path: '/users/:id' }, undefined]) {
      const req = { method: 'GET', path: '/users/synthetic-secret', route };
      const res = new EventEmitter();
      res.statusCode = 200;
      res.locals = {};
      res.setHeader = () => {};
      requestLogger(req, res, () => {});
      res.emit('finish');
    }
    const records = lines.map((line) => JSON.parse(line));
    assert.equal(records[0].route, '/users/:id');
    assert.equal(records[1].route, '[unmatched]');
    assert.match(records[0].requestId, /^[0-9a-f-]{36}$/);
    assert.equal(records[0].event, 'http_request');
    assert.equal(records[1].event, 'http_request');
    assert.equal(lines.join('\n').includes('synthetic-secret'), false);
  } finally {
    console.log = originalLog;
  }
});

test('request IDs correlate response headers and safe error logs without sensitive details', () => {
  const { EventEmitter } = require('node:events');
  const originalError = console.error;
  const logs = [];
  console.error = (...args) => logs.push(args.join(' '));
  try {
    const req = { method: 'GET', route: { path: '/failure' } };
    const res = new EventEmitter();
    res.statusCode = 200;
    res.locals = {};
    res.setHeader = (name, value) => {
      res.header = [name, value];
    };
    requestLogger(req, res, () => {});
    assert.equal(res.header[0], 'X-Request-Id');
    const requestId = res.header[1];
    const response = {
      locals: { requestId },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };
    errorMiddleware(new Error('synthetic-sensitive-error'), req, response, () => {});
    const log = JSON.parse(logs[0]);
    assert.equal(log.requestId, requestId);
    assert.equal(log.operation, 'request');
    assert.equal(JSON.stringify(logs).includes('synthetic-sensitive-error'), false);
    assert.deepEqual(response.body, { success: false, error: 'Internal server error' });
  } finally {
    console.error = originalError;
  }
});

test('authentication failures log only a safe reason and request correlation ID', async () => {
  const { AuthController } = require('../dist/controllers/auth.controller');
  const { AuthService } = require('../dist/services/auth.service');
  const originalLogin = AuthService.login;
  const originalWarn = console.warn;
  const logs = [];
  console.warn = (...args) => logs.push(args.join(' '));
  AuthService.login = async () => {
    throw new Error('Invalid email or password');
  };
  try {
    const res = {
      locals: { requestId: 'synthetic-request-id' },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };
    await AuthController.login(
      { body: { email: 'synthetic-private@example.test', password: 'synthetic-secret' } },
      res
    );
    assert.equal(res.statusCode, 401);
    const log = JSON.parse(logs[0]);
    assert.equal(log.event, 'authentication_failure');
    assert.equal(log.reason, 'invalid_credentials');
    assert.equal(log.requestId, 'synthetic-request-id');
    assert.equal(JSON.stringify(logs).includes('synthetic-private@example.test'), false);
    assert.equal(JSON.stringify(logs).includes('synthetic-secret'), false);
  } finally {
    AuthService.login = originalLogin;
    console.warn = originalWarn;
  }
});

test('validation preserves client errors and forwards unexpected exceptions', () => {
  const res = response();
  validateRequest(z.object({ name: z.string() }))({ body: { name: 7 } }, res, () => {
    assert.fail('Invalid input must not reach the handler');
  });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'Validation failed');
  assert.equal(res.body.details[0].field, 'name');

  const failure = new Error('unexpected validation failure');
  let forwarded;
  validateRequest({
    parse() {
      throw failure;
    },
  })({ body: {} }, response(), (error) => {
    forwarded = error;
  });
  assert.equal(forwarded, failure);
});

test('listing and roommate failures hide sensitive database details', async () => {
  const operations = [
    [ListingController, ListingService, 'getAll', 'getAllListings'],
    [ListingController, ListingService, 'getById', 'getListingById'],
    [ListingController, ListingService, 'create', 'createListing'],
    [ListingController, ListingService, 'update', 'updateListing'],
    [ListingController, ListingService, 'delete', 'deleteListing'],
    [ListingController, ListingService, 'getUserListings', 'getUserListings'],
    [ListingController, ListingService, 'toggleAvailability', 'toggleAvailability'],
    [RoommateController, RoommateService, 'getAll', 'getAllProfiles'],
    [RoommateController, RoommateService, 'getById', 'getProfileById'],
    [RoommateController, RoommateService, 'getUserProfile', 'getUserProfile'],
    [RoommateController, RoommateService, 'create', 'createProfile'],
    [RoommateController, RoommateService, 'update', 'updateProfile'],
    [RoommateController, RoommateService, 'delete', 'deleteProfile'],
    [RoommateController, RoommateService, 'findCompatible', 'findCompatible'],
  ];
  const secret = 'sensitive-database-detail';
  const logs = [];
  const originalLog = console.error;
  console.error = (...args) => logs.push(args);
  try {
    for (const [controller, service, method, serviceMethod] of operations) {
      const original = service[serviceMethod];
      service[serviceMethod] = async () => {
        throw new Prisma.PrismaClientKnownRequestError(secret, {
          code: 'P2002',
          clientVersion: 'test',
        });
      };
      try {
        const res = response();
        await controller[method](
          {
            query: {},
            params: { id: 'id', userId: 'user' },
            userId: 'user',
            body: { isAvailable: true },
          },
          res
        );
        assert.equal(res.statusCode, 500, method);
        assert.deepEqual(res.body, { success: false, error: 'Service unavailable' });
      } finally {
        service[serviceMethod] = original;
      }
    }
    assert.equal(logs.length, operations.length);
    assert.equal(JSON.stringify(logs).includes(secret), false);
  } finally {
    console.error = originalLog;
  }
});

test('expected errors and invalid pagination retain safe client statuses', async () => {
  const original = ListingService.deleteListing;
  try {
    ListingService.deleteListing = async () => {
      throw new Error('Unauthorized - only the listing owner can delete this listing');
    };
    const denied = response();
    await ListingController.delete({ params: { id: 'id' }, userId: 'user' }, denied);
    assert.equal(denied.statusCode, 403);
    for (const [controller, method] of [
      [ListingController, 'getAll'],
      [ListingController, 'getUserListings'],
      [RoommateController, 'getAll'],
      [RoommateController, 'findCompatible'],
    ]) {
      for (const query of [{ page: '0' }, { limit: '101' }, { page: ['1', '2'] }]) {
        const res = response();
        await controller[method]({ query, params: {}, userId: 'user' }, res);
        assert.equal(res.statusCode, 400, method);
      }
    }
  } finally {
    ListingService.deleteListing = original;
  }
});

test('central and health failures hide sensitive errors in responses and logs', async () => {
  const secret = 'sensitive-database-detail';
  const originalQuery = prisma.$queryRaw;
  const originalLog = console.error;
  const logs = [];
  console.error = (...args) => logs.push(args);
  prisma.$queryRaw = async () => {
    throw new Error(secret);
  };
  try {
    for (const method of ['getHealthWithDatabase', 'getHealthDatabase', 'getReady']) {
      const res = response();
      await HealthController[method]({}, res);
      assert.equal(res.statusCode, 503);
      assert.equal(JSON.stringify(res.body).includes(secret), false);
    }
    const res = response();
    errorMiddleware(new Error(secret), {}, res, () => {});
    assert.equal(res.statusCode, 500);
    assert.equal(JSON.stringify(res.body).includes(secret), false);
    const invalid = response();
    errorMiddleware(
      Object.assign(new Error(secret), { type: 'entity.parse.failed' }),
      {},
      invalid,
      () => {}
    );
    assert.equal(invalid.statusCode, 400);
    assert.equal(JSON.stringify(invalid.body).includes(secret), false);
    assert.equal(JSON.stringify(logs).includes(secret), false);
  } finally {
    prisma.$queryRaw = originalQuery;
    console.error = originalLog;
    await prisma.$disconnect();
  }
});

test('production requires a strong JWT secret and sets a secure session cookie', () => {
  const missingSecret = spawnSync(
    process.execPath,
    ['-e', "require('./dist/register-paths'); require('./dist/utils/auth');"],
    { cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'production', JWT_SECRET: '' } }
  );
  assert.notEqual(missingSecret.status, 0);

  const cookie = spawnSync(
    process.execPath,
    [
      '-e',
      `
    require('./dist/register-paths');
    const { AuthController } = require('./dist/controllers/auth.controller');
    const { AuthService } = require('./dist/services/auth.service');
    AuthService.login = async () => ({ token: 'test-token', user: {}, expiresAt: new Date() });
    const res = {
      cookie(name, value, options) {
        if (name !== 'unissential_session' || !options.httpOnly || !options.secure ||
            options.sameSite !== 'lax' || options.path !== '/api') process.exitCode = 1;
      },
      status() { return this; },
      json() { return this; },
    };
    AuthController.login({ body: {} }, res).catch(() => { process.exitCode = 1; });
  `,
    ],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: 'production',
        JWT_SECRET: 'test-only-secret-with-at-least-32-characters',
      },
    }
  );
  assert.equal(cookie.status, 0);
});

test('production secret validation rejects placeholders without exposing values', () => {
  const {
    validateProductionDatabaseUrl,
    validateProductionJwtSecret,
  } = require('../dist/config/production-secrets');
  for (const value of ['', 'short', 'change_me_change_me_change_me_change_me']) {
    assert.throws(
      () => validateProductionJwtSecret(value),
      (error) => error.message.includes('JWT_SECRET') && !error.message.includes(value || '\0')
    );
  }
  for (const value of [
    'not-a-database-url',
    'postgresql://synthetic:replace-me@example.test/synthetic',
    'postgresql://synthetic@example.test/synthetic',
    'https://synthetic:random-value@example.test/synthetic',
  ]) {
    assert.throws(
      () => validateProductionDatabaseUrl(value),
      (error) => error.message.includes('DATABASE_URL') && !error.message.includes(value)
    );
  }
  assert.doesNotThrow(() =>
    validateProductionJwtSecret('a-long-synthetic-signing-key-for-testing')
  );
  for (const parameters of [
    '',
    '?sslmode=disable&sslaccept=strict',
    '?sslmode=require',
    '?sslmode=require&sslaccept=accept_invalid_certs',
    '?sslmode=require&sslmode=disable&sslaccept=strict',
    '?sslmode=require&sslaccept=strict&sslaccept=accept_invalid_certs',
    '?sslmode=require&sslaccept=strict&host=%2Ftmp',
  ]) {
    const url = `postgresql://synthetic:synthetic-value@example.test/synthetic${parameters}`;
    assert.throws(
      () => validateProductionDatabaseUrl(url),
      (error) => error.message.includes('TLS') && !error.message.includes(url)
    );
  }
  assert.doesNotThrow(() =>
    validateProductionDatabaseUrl(
      'postgresql://synthetic:synthetic-value@example.test/synthetic?sslmode=require&sslaccept=strict'
    )
  );
});

test('invalid production origins fail without logging their values', () => {
  for (const origin of [
    'synthetic-secret-invalid-origin',
    'http://example.test',
    'https://example.test/path',
  ]) {
    const result = spawnSync(
      process.execPath,
      ['-e', "require('./dist/register-paths'); require('./dist/app');"],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          NODE_ENV: 'production',
          CLIENT_URL: origin,
          JWT_SECRET: 'test-only-secret-with-at-least-32-characters',
        },
        encoding: 'utf8',
        timeout: 10000,
      }
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /CLIENT_URL must be an exact HTTPS origin/);
    assert.equal((result.stdout + result.stderr).includes(origin), false);
  }
});

test('a valid production HTTPS origin is accepted', () => {
  const result = spawnSync(
    process.execPath,
    ['-e', "require('./dist/register-paths'); require('./dist/app');"],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: 'production',
        CLIENT_URL: 'https://example.test',
        JWT_SECRET: 'test-only-secret-with-at-least-32-characters',
      },
      encoding: 'utf8',
      timeout: 10000,
    }
  );
  assert.equal(result.status, 0, result.stderr);
});
