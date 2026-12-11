const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');

function loadConfig(apiUrl, nodeEnv = 'production', appUrl = 'https://frontend.example.test') {
  return spawnSync(process.execPath, ['-e', "require('./next.config.js')"], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: nodeEnv,
      NEXT_PUBLIC_API_URL: apiUrl,
      NEXT_PUBLIC_APP_URL: appUrl,
    },
    encoding: 'utf8',
  });
}

test('production rejects missing or invalid API URLs without exposing their values', () => {
  for (const value of [
    '',
    'http://example.test/api',
    'https://user:synthetic-secret@example.test',
  ]) {
    const result = loadConfig(value);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /NEXT_PUBLIC_API_URL must be a valid HTTPS URL/);
    if (value) assert.equal((result.stdout + result.stderr).includes(value), false);
  }
});

test('production requires an exact HTTPS frontend origin without exposing invalid values', () => {
  for (const value of [
    '',
    'http://frontend.example.test',
    'https://frontend.example.test/path',
    'https://user:synthetic-secret@frontend.example.test',
  ]) {
    const result = loadConfig('https://api.example.test/api', 'production', value);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /NEXT_PUBLIC_APP_URL must be an exact HTTPS origin/);
    if (value) assert.equal((result.stdout + result.stderr).includes(value), false);
  }
});

test('production accepts an HTTPS API URL and development retains its local fallback', () => {
  assert.equal(loadConfig('https://api.example.test/api').status, 0);
  assert.equal(loadConfig('', 'development').status, 0);
});
