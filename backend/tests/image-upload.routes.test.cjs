const assert = require('node:assert/strict');
const { test } = require('node:test');

process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://127.0.0.1:3001';
require('../dist/register-paths');
const app = require('../dist/app').default;

test('image routes enforce request origin and verified session before upload handling', async (t) => {
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(
    () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      })
  );
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  const invalidOrigin = await fetch(`${baseUrl}/uploads/avatar`, {
    method: 'POST',
    headers: { Origin: 'http://attacker.example' },
  });
  assert.equal(invalidOrigin.status, 403);

  const unauthenticated = await fetch(`${baseUrl}/uploads/avatar`, {
    method: 'POST',
    headers: { Origin: process.env.CLIENT_URL },
  });
  assert.equal(unauthenticated.status, 401);
  assert.deepEqual(await unauthenticated.json(), {
    success: false,
    error: 'Authentication required',
  });
});

test('image retrieval rejects malformed identifiers without accessing storage', async (t) => {
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(
    () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      })
  );

  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/uploads/images/not-an-image-id`,
    { headers: { Cookie: 'unissential_session=expired-token' } }
  );
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    success: false,
    error: 'Invalid image identifier',
  });
});
