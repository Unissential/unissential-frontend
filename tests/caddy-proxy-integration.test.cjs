const assert = require('node:assert/strict');
const test = require('node:test');
const { spawn } = require('node:child_process');

const backendRoot = `${process.cwd()}/backend`;

test('Caddy proxy overwrites forwarded IPs and backend rate limiting returns 429', async (t) => {
  const backend = spawn(
    process.execPath,
    [
      '-e',
      "require('./backend/dist/register-paths'); require('./backend/dist/app').default.listen(5000,'127.0.0.1')",
    ],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DATABASE_URL: process.env.TEST_DATABASE_URL,
        NODE_ENV: 'test',
        JWT_SECRET: process.env.JWT_SECRET,
        CLIENT_URL: 'http://127.0.0.1:3001',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  t.after(() => backend.kill('SIGTERM'));

  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      const health = await fetch('http://127.0.0.1:8080/api/health');
      if (health.status === 200) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  const spoofedIps = ['198.51.100.10', '203.0.113.20'];
  let limited = false;
  for (let index = 0; index < 301; index += 1) {
    const response = await fetch('http://127.0.0.1:8080/api/auth/me', {
      headers: {
        Origin: 'http://127.0.0.1:3001',
        'X-Forwarded-For': spoofedIps[index % spoofedIps.length],
      },
    });
    if (response.status === 429) {
      limited = true;
      break;
    }
  }
  assert.equal(limited, true, 'Caddy-backed auth route must return 429');

  const normal = await fetch('http://127.0.0.1:8080/api/health');
  assert.equal(normal.status, 200);

  assert.ok(backendRoot);
});
