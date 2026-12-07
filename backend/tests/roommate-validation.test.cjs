const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  createRoommateProfileSchema,
  roommateSearchQuerySchema,
  updateRoommateProfileSchema,
} = require('../dist/validations');

test('roommate search validates filters, coerces pagination and rejects unsupported fields', () => {
  const parsed = roommateSearchQuerySchema.parse({
    page: '2',
    limit: '12',
    minBudget: '500',
    maxBudget: '1500',
    smoking: 'false',
    interests: 'music, hiking',
  });
  assert.equal(parsed.page, 2);
  assert.equal(parsed.limit, 12);
  assert.equal(parsed.smoking, false);
  assert.deepEqual(parsed.interests, ['music', 'hiking']);
  assert.equal(roommateSearchQuerySchema.safeParse({ minBudget: '1600', maxBudget: '800' }).success, false);
  assert.equal(roommateSearchQuerySchema.safeParse({ location: 'Austin' }).success, false);
  assert.equal(roommateSearchQuerySchema.safeParse({ limit: ['1', '2'] }).success, false);
});

test('roommate create and update reject mass assignment and empty updates', () => {
  const payload = {
    age: 22,
    budget: 1200,
    interests: [],
    sleepSchedule: 'flexible',
    cleanliness: 'flexible',
  };
  assert.equal(createRoommateProfileSchema.safeParse({ ...payload, userId: 'another-user' }).success, false);
  assert.equal(updateRoommateProfileSchema.safeParse({}).success, false);
  assert.equal(updateRoommateProfileSchema.safeParse({ budget: 900, university: 'changed' }).success, false);
  assert.equal(createRoommateProfileSchema.safeParse({ ...payload, age: 17 }).success, false);
  assert.equal(createRoommateProfileSchema.safeParse({ ...payload, interests: ['  '] }).success, false);
});
