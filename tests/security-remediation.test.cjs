const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const http = require('node:http');
const { createRequire } = require('node:module');

const root = path.resolve(__dirname, '..');

test('GitHub workflows declare least-privilege top-level permissions', () => {
  for (const file of ['.github/workflows/ci.yml', '.github/workflows/ci-cd.yml']) {
    const workflow = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(workflow, /permissions:\s*\n\s+contents:\s+read/);
  }
  const ci = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
  assert.match(
    ci,
    /name:\s+Notify Build Status[\s\S]*permissions:\s*\n\s+contents:\s+read[\s\S]*issues:\s+write/
  );
});

test('URL validation regex rejects whitespace and malformed hosts without ReDoS-shaped nesting', () => {
  const source = fs.readFileSync(path.join(root, 'src/lib/constants.ts'), 'utf8');
  const match = source.match(/URL_REGEX:\s*(\/.*\/i),/);
  assert.ok(match, 'URL_REGEX should be present');
  const regex = eval(match[1]);
  assert.equal(regex.test('https://example.com/path'), true);
  assert.equal(regex.test('example.com'), true);
  assert.equal(regex.test('https://bad host.example'), false);
  assert.equal(regex.test('http://.example'), false);
});

test('native TLS test uses runtime-random synthetic credentials', () => {
  const source = fs.readFileSync(
    path.join(root, 'infra/aws/day031-development/tests/run_native_tls.py'),
    'utf8'
  );
  assert.match(source, /import secrets/);
  assert.match(source, /password\s*=\s*secrets\.token_urlsafe\(32\)/);
  assert.doesNotMatch(source, /^PASSWORD\s*=/m);
  assert.doesNotMatch(source, /--pwfile|write_text\(password|write_text\(.*db-password/);
  assert.match(source, /ALTER ROLE day031 WITH PASSWORD/);
});

test('backend trusts only private Caddy-style proxies and rate limits image/auth reads', () => {
  const appSource = fs.readFileSync(path.join(root, 'backend/src/app.ts'), 'utf8');
  assert.match(appSource, /trust proxy.*loopback, linklocal, uniquelocal/);
  const routesSource = fs.readFileSync(path.join(root, 'backend/src/routes/index.ts'), 'utf8');
  assert.match(routesSource, /const imageReadRateLimit = rateLimit\(/);
  assert.match(routesSource, /\/images\/:id[\s\S]*imageReadRateLimit/);
  assert.match(routesSource, /const authReadRateLimit = rateLimit\(/);
  assert.match(routesSource, /\/me[\s\S]*authReadRateLimit/);
  assert.match(routesSource, /\/logout[\s\S]*authReadRateLimit/);
});

test('GitHub integration job uses PostgreSQL 16 and isolated synthetic credentials', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
  assert.match(workflow, /name:\s+Isolated PostgreSQL Integration/);
  assert.match(workflow, /image:\s+postgres:16\.11-alpine/);
  assert.match(
    workflow,
    /TEST_DATABASE_URL:\s+postgresql:\/\/day033:test-only-password@127\.0\.0\.1:5432\//
  );
  assert.match(workflow, /npx prisma migrate deploy/);
  assert.match(workflow, /tests\/auth\.integration\.test\.cjs/);
  assert.match(workflow, /tests\/messaging\.integration\.test\.cjs/);
  assert.doesNotMatch(workflow, /pull_request_target/);
});

test('configured express-rate-limit middleware returns 429 and RateLimit headers', async () => {
  const backendRequire = createRequire(path.join(root, 'backend/package.json'));
  const express = backendRequire('express');
  const { rateLimit } = backendRequire('express-rate-limit');
  const app = express();
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.use(
    rateLimit({
      windowMs: 100,
      limit: 2,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
    })
  );
  app.get('/protected', (_req, res) => res.status(200).json({ success: true }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}/protected`;
    const first = await fetch(base);
    const second = await fetch(base);
    const third = await fetch(base);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(third.status, 429);
    assert.equal(third.headers.get('ratelimit-policy') !== null, true);
    await new Promise((resolve) => setTimeout(resolve, 150));
    const recovered = await fetch(base);
    assert.equal(recovered.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
