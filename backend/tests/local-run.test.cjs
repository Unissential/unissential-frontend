'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const launcher = path.join(__dirname, '..', 'scripts', 'local-run.cjs');
const { command, localEnvironment } = require(launcher);

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'day022-launcher-'));
const directory = path.join(root, 'Unissential');
const file = path.join(directory, 'backend.env');
fs.mkdirSync(directory);
const target =
  'postgresql://unissential_test:synthetic-only@127.0.0.1:55436/unissential_test_day022_cdbe73959190_migration?schema=public';

function config(value) {
  fs.writeFileSync(file, `DATABASE_URL="${value}"\nPORT=5000\n`);
}

test('local settings are loaded without modifying the parent environment', () => {
  config(target);
  const parent = { LOCALAPPDATA: root, PORT: '6000' };
  const child = localEnvironment(parent);
  assert.equal(child.DATABASE_URL, target);
  assert.equal(child.PORT, '6000');
  assert.equal(parent.DATABASE_URL, undefined);
});

test('wrong targets, connection options and conflicting inherited URLs fail closed', () => {
  for (const value of [
    target.replace('55436', '55433'),
    target.replace('unissential_test_day022_cdbe73959190_migration', 'unissential_test'),
    target.replace('127.0.0.1', 'localhost'),
    target.replace('unissential_test:', 'postgres:'),
    `${target}&host=other`,
    'not-a-url',
  ]) {
    config(value);
    assert.throws(() => localEnvironment({ LOCALAPPDATA: root }));
  }
  config(target);
  assert.throws(
    () => localEnvironment({ LOCALAPPDATA: root, DATABASE_URL: `${target}&other=1` }),
    /Inherited DATABASE_URL conflicts/
  );
});

test('maintenance credentials are accepted only for restricted Prisma commands', () => {
  const options = encodeURIComponent(
    '-c role=unissential_test -c lock_timeout=250ms -c statement_timeout=20000ms'
  );
  const maintenance = `postgresql://day022_offline_maint:temporary-only@127.0.0.1:55436/unissential_test_day022_cdbe73959190_migration?schema=public&options=${options}`;
  config(maintenance);
  assert.equal(
    localEnvironment({ LOCALAPPDATA: root }, 'win32', 'prisma').DATABASE_URL,
    maintenance
  );
  assert.throws(
    () => localEnvironment({ LOCALAPPDATA: root }, 'win32', 'start'),
    /approved target/
  );
  assert.throws(() => localEnvironment({ LOCALAPPDATA: root }, 'win32', 'dev'), /approved target/);
});

test('missing configuration and unsupported commands fail explicitly', () => {
  assert.throws(() => localEnvironment({ LOCALAPPDATA: path.join(root, 'missing') }));
  assert.throws(() => command('start', ['unexpected']));
  assert.throws(() => command('prisma', []));
  assert.throws(() => command('unknown', []));
});

test('backend and Prisma commands use the intended executable arguments', () => {
  assert.deepEqual(command('start', []), ['dist/server.js']);
  const dev = command('dev', []);
  assert.match(dev[0], /tsx[\\/]dist[\\/]cli\.mjs$/);
  assert.deepEqual(dev.slice(1), [
    'watch',
    '--clear-screen=false',
    '--import',
    'tsconfig-paths/register',
    'src/server.ts',
  ]);
  const prisma = command('prisma', ['migrate', 'status']);
  assert.match(prisma[0], /prisma/);
  assert.deepEqual(prisma.slice(1), ['migrate', 'status']);
});

test('non-Windows deployments retain their existing environment', () => {
  const parent = { DATABASE_URL: 'externally-configured', NODE_ENV: 'production' };
  assert.deepEqual(localEnvironment(parent, 'linux'), parent);
});

test('the Prisma child inherits local configuration without printing its secret', () => {
  config(target);
  const env = { ...process.env, LOCALAPPDATA: root };
  delete env.DATABASE_URL;
  const result = spawnSync(process.execPath, [launcher, 'prisma', '--version'], {
    cwd: __dirname,
    env,
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /prisma/i);
  assert.doesNotMatch(result.stdout + result.stderr, /synthetic-only/);
});

test('the normal backend child receives the approved URL and settings', () => {
  config(target);
  const dist = path.join(root, 'dist');
  const entry = path.join(dist, 'server.js');
  fs.mkdirSync(dist);
  fs.writeFileSync(
    entry,
    "if (process.env.PORT !== '5000' || new URL(process.env.DATABASE_URL).port !== '55436') process.exit(1);\n"
  );
  const env = { ...process.env, LOCALAPPDATA: root };
  delete env.DATABASE_URL;
  delete env.PORT;
  const result = spawnSync(process.execPath, [launcher, 'start'], {
    cwd: root,
    env,
    encoding: 'utf8',
    timeout: 10000,
  });
  fs.unlinkSync(entry);
  fs.rmdirSync(dist);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout + result.stderr, /synthetic-only/);
});

test.after(() => {
  fs.unlinkSync(file);
  fs.rmdirSync(directory);
  fs.rmdirSync(root);
});
