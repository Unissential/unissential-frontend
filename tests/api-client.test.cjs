const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const clientPath = path.join(__dirname, '..', 'src', 'services', 'api', 'client.ts');
const source = fs.readFileSync(clientPath, 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const clientModule = new Module(clientPath, module);
clientModule.filename = clientPath;
clientModule.paths = Module._nodeModulePaths(path.dirname(clientPath));
clientModule._compile(compiled, clientPath);
const { apiCall } = clientModule.exports;

const listingPath = path.join(__dirname, '..', 'src', 'services', 'api', 'listing.service.ts');
const listingSource = fs.readFileSync(listingPath, 'utf8');
const listingModule = new Module(listingPath, module);
listingModule.filename = listingPath;
listingModule.paths = Module._nodeModulePaths(path.dirname(listingPath));
listingModule.require = (id) => (id === './client' ? clientModule.exports : require(id));
listingModule._compile(
  ts.transpileModule(listingSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  listingPath
);
const { listingService } = listingModule.exports;

const roommatePath = path.join(__dirname, '..', 'src', 'services', 'api', 'roommate.service.ts');
const roommateModule = new Module(roommatePath, module);
roommateModule.filename = roommatePath;
roommateModule.paths = Module._nodeModulePaths(path.dirname(roommatePath));
roommateModule.require = (id) => (id === './client' ? clientModule.exports : require(id));
roommateModule._compile(
  ts.transpileModule(fs.readFileSync(roommatePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  roommatePath
);
const { roommateService } = roommateModule.exports;

const savedPath = path.join(__dirname, '..', 'src', 'services', 'api', 'saved-resource.service.ts');
const savedModule = new Module(savedPath, module);
savedModule.filename = savedPath;
savedModule.paths = Module._nodeModulePaths(path.dirname(savedPath));
savedModule.require = (id) => (id === './client' ? clientModule.exports : require(id));
savedModule._compile(
  ts.transpileModule(fs.readFileSync(savedPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  savedPath
);
const { savedListingService, savedRoommateService } = savedModule.exports;

test('apiCall preserves Express pagination metadata', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
  });
  const pagination = { page: 2, limit: 12, total: 25, pages: 3 };
  global.fetch = async () => ({
    ok: true,
    json: async () => ({ success: true, data: [{ id: 'product-1' }], pagination }),
  });

  const result = await apiCall('/marketplace?page=2&limit=12');

  assert.deepEqual(result, { success: true, data: [{ id: 'product-1' }], pagination });
});

test('apiCall keeps non-paginated response data unchanged', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
  });
  const data = { id: 'product-1', title: 'Desk lamp' };
  global.fetch = async () => ({
    ok: true,
    json: async () => ({ success: true, data }),
  });

  const result = await apiCall('/marketplace/product-1');

  assert.deepEqual(result, { success: true, data, pagination: undefined });
});

test('apiCall returns an explicit offline state when the backend cannot be reached', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
  });
  global.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };

  assert.deepEqual(await apiCall('/marketplace'), {
    success: false,
    error: 'The API is currently unavailable. Check your connection and try again.',
    status: 0,
  });
});

test('apiCall handles a non-JSON offline proxy response without hiding the unavailable state', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
  });
  global.fetch = async () => ({
    ok: false,
    status: 502,
    json: async () => {
      throw new SyntaxError('Unexpected token');
    },
  });

  assert.deepEqual(await apiCall('/marketplace'), {
    success: false,
    error: 'The API is currently unavailable. Check your connection and try again.',
    status: 502,
  });
});

test('apiCall leaves multipart boundaries to the browser for FormData uploads', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
  });
  const body = new FormData();
  body.append('file', new Blob(['image bytes'], { type: 'image/png' }), 'image.png');
  let request;
  global.fetch = async (_url, options) => {
    request = options;
    return {
      ok: true,
      json: async () => ({ success: true, data: { id: 'image-id' } }),
    };
  };

  const result = await apiCall('/uploads/listing', { method: 'POST', body });

  assert.equal(result.data.id, 'image-id');
  assert.equal(request.body, body);
  assert.equal(request.credentials, 'include');
  assert.equal(
    Object.keys(request.headers).some((key) => key.toLowerCase() === 'content-type'),
    false
  );
});

test('listing service preserves listing data and pagination for dashboard and listings pages', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
  });
  const data = [{ id: 'listing-1' }];
  const pagination = { page: 1, limit: 10, total: 1, pages: 1 };
  global.fetch = async () => ({
    ok: true,
    json: async () => ({ success: true, data, pagination }),
  });

  assert.deepEqual(await listingService.getUserListings('user-1'), { data, pagination });
  assert.deepEqual(await listingService.getAllListings(), { data, pagination });

  global.fetch = async () => ({ ok: true, json: async () => ({ success: true, data }) });
  await assert.rejects(listingService.getUserListings('user-1'), /Invalid listing response/);
});

test('listing service uses the authenticated owner endpoint and serializes discovery filters', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
  });
  const calls = [];
  global.fetch = async (url) => {
    calls.push(new URL(url));
    return {
      ok: true,
      json: async () => ({
        success: true,
        data: [],
        pagination: { page: 2, limit: 12, total: 0, pages: 0 },
      }),
    };
  };

  await listingService.getMyListings(2, 12);
  const ownerRequest = calls.shift();
  assert.equal(ownerRequest.pathname, '/api/listings/me');
  assert.equal(ownerRequest.searchParams.get('page'), '2');
  assert.equal(ownerRequest.searchParams.get('limit'), '12');

  await listingService.getAllListings(2, 12, {
    search: 'North Campus',
    amenities: ['WiFi', 'Laundry'],
    isAvailable: 'all',
    sort: 'price-asc',
  });
  const discoveryRequest = calls.shift();
  assert.equal(discoveryRequest.searchParams.get('search'), 'North Campus');
  assert.deepEqual(discoveryRequest.searchParams.getAll('amenities'), ['WiFi', 'Laundry']);
  assert.equal(discoveryRequest.searchParams.get('isAvailable'), 'all');
  assert.equal(discoveryRequest.searchParams.get('sort'), 'price-asc');
});

test('roommate discovery preserves API pagination and rejects malformed responses', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
  });
  const data = [{ id: 'roommate-1' }];
  const pagination = { page: 1, limit: 12, total: 1, pages: 1 };
  global.fetch = async () => ({
    ok: true,
    json: async () => ({ success: true, data, pagination }),
  });
  assert.deepEqual(await roommateService.getAllProfiles(), { data, pagination });
  global.fetch = async () => ({ ok: true, json: async () => ({ success: true, data }) });
  await assert.rejects(roommateService.getAllProfiles(), /Invalid roommate response/);
});

test('saved resource clients preserve pagination and use authenticated API endpoints', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
  });
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url, method: options.method, credentials: options.credentials });
    const data = url.includes('/saved?') ? [{ id: 'resource-1' }] : { isSaved: true };
    return {
      ok: true,
      json: async () => ({
        success: true,
        data,
        pagination: { page: 1, limit: 10, total: 1, pages: 1 },
      }),
    };
  };
  for (const [service, resource] of [
    [savedListingService, 'listings'],
    [savedRoommateService, 'roommates'],
  ]) {
    assert.equal((await service.list()).pagination.total, 1);
    assert.equal(await service.isSaved('a/b'), true);
    await service.save('a/b');
    await service.unsave('a/b');
    assert.deepEqual(
      calls
        .splice(0)
        .map(({ url, method, credentials }) => [
          new URL(url).pathname,
          method || 'GET',
          credentials,
        ]),
      [
        [`/api/${resource}/saved`, 'GET', 'include'],
        [`/api/${resource}/a%2Fb/saved`, 'GET', 'include'],
        [`/api/${resource}/a%2Fb/save`, 'POST', 'include'],
        [`/api/${resource}/a%2Fb/save`, 'DELETE', 'include'],
      ]
    );
  }
});

test('saved resource clients surface API and malformed response failures', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
  });
  global.fetch = async () => ({
    ok: false,
    status: 403,
    json: async () => ({ error: 'Forbidden' }),
  });
  await assert.rejects(savedListingService.save('listing'), /Forbidden/);
  global.fetch = async () => ({ ok: true, json: async () => ({ success: true, data: {} }) });
  await assert.rejects(savedRoommateService.isSaved('roommate'), /Invalid saved status response/);
  await assert.rejects(savedRoommateService.list(), /Invalid saved items response/);
});
