const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  createListingSchema,
  createMarketplaceProductSchema,
  createRoommateProfileSchema,
  roommateSearchQuerySchema,
  updateListingSchema,
  updateMarketplaceProductSchema,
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

test('partial updates do not apply create-only defaults', () => {
  assert.deepEqual(updateListingSchema.parse({ title: 'Updated listing' }), { title: 'Updated listing' });
  assert.deepEqual(updateMarketplaceProductSchema.parse({ title: 'Updated product' }), { title: 'Updated product' });
  assert.deepEqual(updateRoommateProfileSchema.parse({ budget: 900 }), { budget: 900 });
  assert.equal(updateListingSchema.safeParse({}).success, false);
  assert.equal(updateRoommateProfileSchema.safeParse({}).success, false);
});

test('create defaults remain available after the validation upgrade', () => {
  const listing = createListingSchema.parse({
    title: 'Valid listing', description: 'Valid description', price: 500,
    location: 'Test city', bedrooms: 1, bathrooms: 1,
  });
  assert.deepEqual([listing.images, listing.amenities, listing.furnished, listing.isAvailable, listing.petFriendly],
    [[], [], false, true, false]);
  const product = createMarketplaceProductSchema.parse({
    title: 'Valid product', description: 'Valid description', price: 5, location: 'Test city',
    category: 'textbooks', condition: 'good', images: ['https://example.test/image.png'],
  });
  assert.equal(product.isAvailable, true);
  const roommate = createRoommateProfileSchema.parse({
    age: 22, budget: 900, sleepSchedule: 'flexible', cleanliness: 'flexible',
  });
  assert.deepEqual([roommate.interests, roommate.smoking, roommate.partying], [[], false, false]);
});
