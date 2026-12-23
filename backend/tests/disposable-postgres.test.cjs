'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { assertDisposableDatabase } = require('./helpers/disposable-postgres.cjs');

test('disposable PostgreSQL guard supports CI fixtures and rejects the active database', () => {
  const fixture = 'postgresql://test:synthetic@127.0.0.1:5432/unissential_test_day030_abcdef123456_migration?sslmode=disable';
  assert.doesNotThrow(() => assertDisposableDatabase(fixture));
  assert.doesNotThrow(() => assertDisposableDatabase(fixture.replace('127.0.0.1', 'localhost').replace('day030', 'day033')));
  for (const invalid of [
    fixture.replace('5432', '55436'),
    fixture.replace('day030_abcdef123456', 'day022_cdbe73959190'),
    fixture.replace('127.0.0.1', 'example.test'),
    fixture.replace('unissential_test_day030_abcdef123456_migration', 'unissential_test'),
    `${fixture}&host=example.test`,
    `${fixture}&sslmode=disable`,
  ]) assert.throws(() => assertDisposableDatabase(invalid));
});
