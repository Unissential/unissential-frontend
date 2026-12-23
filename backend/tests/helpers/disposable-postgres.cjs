'use strict';

function assertDisposableDatabase(databaseUrl) {
  if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required');
  const database = new URL(databaseUrl);
  const name = database.pathname.slice(1);
  const parameters = [...database.searchParams];
  if (
    !['postgres:', 'postgresql:'].includes(database.protocol) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname) ||
    database.port === '55436' ||
    !/^unissential_test_day\d{3}_[a-f0-9]{12}_migration$/.test(name) ||
    name === 'unissential_test_day022_cdbe73959190_migration' ||
    database.hash ||
    parameters.some(([key, value]) => !(
      (key === 'sslmode' && value === 'disable') || (key === 'schema' && value === 'public')
    )) ||
    new Set(parameters.map(([key]) => key)).size !== parameters.length
  ) throw new Error('TEST_DATABASE_URL must identify an isolated disposable local database');
}

module.exports = { assertDisposableDatabase };
