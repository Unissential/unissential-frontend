const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { loadRuntimeSecrets } = require('../scripts/with-runtime-secrets.cjs');

test('runtime secret loader injects required files without changing local environments', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'unissential-runtime-secrets-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.writeFileSync(path.join(directory, 'database-url'), 'postgresql://test:synthetic@db/app');
  fs.writeFileSync(path.join(directory, 'jwt-secret'), 'synthetic-signing-secret');

  const environment = { RUNTIME_SECRETS_DIR: directory };
  loadRuntimeSecrets(environment);

  assert.equal(environment.DATABASE_URL, 'postgresql://test:synthetic@db/app');
  assert.equal(environment.JWT_SECRET, 'synthetic-signing-secret');
  assert.deepEqual(Object.keys(environment).sort(), [
    'DATABASE_URL',
    'JWT_SECRET',
    'RUNTIME_SECRETS_DIR',
  ]);
});

test('runtime secret loader fails closed when a required file is absent', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'unissential-runtime-secrets-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  assert.throws(
    () => loadRuntimeSecrets({ RUNTIME_SECRETS_DIR: directory }),
    /Required runtime secret database-url could not be loaded/
  );
});

test('Development loads backend-only secrets and constructs a strict TLS database URL', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'unissential-dev-secrets-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const [file, value] of Object.entries({
    'db-user': 'synthetic-user', 'db-password': " $'\\ ",
    'jwt-secret': 'synthetic-jwt-secret', 'smtp-user': 'synthetic-smtp-user',
    'smtp-password': 'synthetic-smtp-password', 'email-from': 'synthetic@example.test',
  })) fs.writeFileSync(path.join(directory, file), `${value}\r\n`);
  const env = { UNISSENTIAL_RUNTIME_SECRETS_DIR: directory, UNISSENTIAL_SECRET_SCOPE: 'backend' };
  loadRuntimeSecrets(env);
  const url = new URL(env.DATABASE_URL);
  assert.equal(decodeURIComponent(url.password), " $'\\ ");
  assert.equal(url.hostname, 'postgres');
  assert.equal(url.searchParams.get('sslmode'), 'require');
  assert.equal(url.searchParams.get('sslaccept'), 'strict');
  assert.equal(url.searchParams.get('sslcert'), '/run/development/ca.crt');
  assert.equal(env.JWT_SECRET, 'synthetic-jwt-secret');
  assert.equal(env.SMTP_PASSWORD, 'synthetic-smtp-password');
  assert.equal(env.SMTP_USER, 'synthetic-smtp-user');
  assert.equal(env.EMAIL_FROM, 'synthetic@example.test');
});

test('Development migration scope needs only database files and rejects an unknown scope', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'unissential-dev-migration-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.writeFileSync(path.join(directory, 'db-user'), 'synthetic-user\n');
  fs.writeFileSync(path.join(directory, 'db-password'), 'synthetic-password\n');
  const env = { UNISSENTIAL_RUNTIME_SECRETS_DIR: directory, UNISSENTIAL_SECRET_SCOPE: 'migration' };
  loadRuntimeSecrets(env);
  assert.match(env.DATABASE_URL, /sslaccept=strict/);
  assert.equal(env.JWT_SECRET, undefined);
  assert.throws(() => loadRuntimeSecrets({
    UNISSENTIAL_RUNTIME_SECRETS_DIR: directory, UNISSENTIAL_SECRET_SCOPE: 'invalid',
  }), /Invalid Unissential runtime secret scope/);
});
