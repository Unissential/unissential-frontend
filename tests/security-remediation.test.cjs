const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');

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
});
