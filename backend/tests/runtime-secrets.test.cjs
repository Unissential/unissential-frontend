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
