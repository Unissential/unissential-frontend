const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Prisma } = require('@prisma/client');

process.env.NODE_ENV = 'production';
process.env.JWT_SECRET = 'test-only-secret-with-at-least-32-characters';
require('../dist/register-paths');
const { MarketplaceController } = require('../dist/controllers/marketplace.controller');
const { MarketplaceService } = require('../dist/services/marketplace.service');

function response() {
  return {
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test('all marketplace controller failures hide internal details and log safe diagnostics', async () => {
  const operations = [
    ['getAll', 'getAllProducts'], ['getById', 'getProductById'],
    ['create', 'createProduct'], ['update', 'updateProduct'],
    ['markSold', 'markProductSold'], ['delete', 'deleteProduct'],
    ['getUserProducts', 'getUserProducts'], ['saveProduct', 'saveProduct'],
    ['unsaveProduct', 'unsaveProduct'], ['getSavedProducts', 'getSavedProducts'],
    ['isProductSaved', 'isProductSaved'],
  ];
  const secret = 'sensitive-database-detail';
  const logs = [];
  const originalLog = console.error;
  console.error = (...args) => logs.push(args);
  try {
    for (const [controller, service] of operations) {
      const original = MarketplaceService[service];
      MarketplaceService[service] = async () => {
        throw new Prisma.PrismaClientKnownRequestError(secret, { code: 'P2002', clientVersion: 'test' });
      };
      try {
        const res = response();
        await MarketplaceController[controller]({ query: {}, params: { id: 'id', userId: 'user' }, userId: 'user', body: {} }, res);
        assert.equal(res.statusCode, 500, controller);
        assert.deepEqual(res.body, { success: false, error: 'Marketplace service unavailable' });
      } finally {
        MarketplaceService[service] = original;
      }
    }
    assert.equal(logs.length, operations.length);
    assert.ok(logs.every((entry) => entry[1].code === 'P2002' && typeof entry[1].operation === 'string'));
    assert.equal(JSON.stringify(logs).includes(secret), false);
  } finally {
    console.error = originalLog;
  }
});

test('known marketplace not-found and ownership errors retain safe status codes', async () => {
  const original = MarketplaceService.updateProduct;
  try {
    for (const [message, status] of [
      ['Product not found', 404],
      ['Unauthorized to update this product', 403],
    ]) {
      MarketplaceService.updateProduct = async () => { throw new Error(message); };
      const res = response();
      await MarketplaceController.update({ params: { id: 'id' }, userId: 'user', body: {} }, res);
      assert.equal(res.statusCode, status);
      assert.equal(res.body.error, message);
    }
  } finally {
    MarketplaceService.updateProduct = original;
  }
});
