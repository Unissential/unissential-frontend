const test = require('node:test');
const assert = require('node:assert/strict');
const { respondToServiceError } = require('../dist/utils/safe-errors');

function createResponse() {
  return {
    statusCode: 0,
    body: undefined,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test('invalid uploaded image references return a client error', () => {
  const response = createResponse();

  respondToServiceError(
    response,
    new Error('One or more uploaded images are unavailable'),
    'associate uploaded images'
  );

  assert.equal(response.statusCode, 400);
  assert.equal(response.body.error, 'One or more uploaded images are unavailable');
});

test('images already associated with another resource return a conflict', () => {
  const response = createResponse();

  respondToServiceError(
    response,
    new Error('One or more uploaded images are already in use'),
    'associate uploaded images'
  );

  assert.equal(response.statusCode, 409);
  assert.equal(response.body.error, 'One or more uploaded images are already in use');
});
