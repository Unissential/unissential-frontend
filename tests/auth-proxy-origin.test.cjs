const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const sourcePath = path.join(__dirname, '..', 'src', 'app', 'api', 'auth', 'proxy.ts');
const proxyModule = new Module(sourcePath, module);
proxyModule.filename = sourcePath;
proxyModule.paths = Module._nodeModulePaths(path.dirname(sourcePath));
class TestNextResponse extends Response {
  static json(body, init) {
    return Response.json(body, init);
  }
}
proxyModule.require = (id) =>
  id === 'next/server' ? { NextResponse: TestNextResponse } : require(id);
proxyModule._compile(
  ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  sourcePath
);
const { forwardAuth } = proxyModule.exports;

function request(origin, host = 'frontend.example.test') {
  return {
    headers: new Headers({ host, ...(origin ? { origin } : {}) }),
    nextUrl: { protocol: 'http:', origin: 'http://0.0.0.0:3000' },
    text: async () => '{"token":"synthetic"}',
  };
}

function preserveEnvironment(t) {
  const keys = ['NODE_ENV', 'NEXT_PUBLIC_APP_URL', 'NEXT_PUBLIC_API_URL', 'BACKEND_API_URL'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const originalFetch = global.fetch;
  t.after(() => {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    global.fetch = originalFetch;
  });
  delete process.env.BACKEND_API_URL;
  process.env.NEXT_PUBLIC_API_URL = 'https://api.example.test/api';
}

test('production forwards only the configured external origin, not the internal server URL', async (t) => {
  preserveEnvironment(t);
  process.env.NODE_ENV = 'production';
  process.env.NEXT_PUBLIC_APP_URL = 'https://frontend.example.test';
  let calls = 0;
  global.fetch = async (url, options) => {
    calls++;
    assert.equal(url, 'https://api.example.test/api/auth/verify-email');
    assert.equal(options.headers.Origin, 'https://frontend.example.test');
    return new Response('{"success":true}', { status: 200 });
  };
  assert.equal(
    (await forwardAuth(request('https://frontend.example.test'), 'verify-email')).status,
    200
  );
  assert.equal((await forwardAuth(request('http://0.0.0.0:3000'), 'verify-email')).status, 403);
  assert.equal((await forwardAuth(request(null), 'verify-email')).status, 403);
  assert.equal(calls, 1);
});

test('production fails closed for missing or invalid configured origins', async (t) => {
  preserveEnvironment(t);
  process.env.NODE_ENV = 'production';
  for (const value of ['', 'http://frontend.example.test', 'https://frontend.example.test/path']) {
    process.env.NEXT_PUBLIC_APP_URL = value;
    const response = await forwardAuth(request('https://frontend.example.test'), 'signup');
    assert.equal(response.status, 503);
  }
});

test('development compares the request host without trusting forwarded hosts', async (t) => {
  preserveEnvironment(t);
  process.env.NODE_ENV = 'development';
  delete process.env.NEXT_PUBLIC_APP_URL;
  global.fetch = async () => new Response('{}', { status: 200 });
  const local = request('http://localhost:3000', 'localhost:3000');
  local.headers.set('x-forwarded-host', 'other.example.test');
  assert.equal((await forwardAuth(local, 'signup')).status, 200);
  assert.equal(
    (await forwardAuth(request('http://other.example.test', 'localhost:3000'), 'signup')).status,
    403
  );
});
