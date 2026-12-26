const { createRequire } = require('node:module');
const fs = require('node:fs');
const https = require('node:https');
const crypto = require('node:crypto');
const requireApp = createRequire('/app/package.json');
const { PrismaClient } = requireApp('@prisma/client');
const jwt = requireApp('jsonwebtoken');
const { io } = requireApp('socket.io-client');

const ca = fs.readFileSync('/caddy/caddy/pki/authorities/local/root.crt');
const secret = fs.readFileSync('/run/development/backend/jwt-secret', 'utf8').trim();
const prisma = new PrismaClient();
const origin = 'https://frontend.example.test';
const sockets = [];

function request() {
  const started = process.hrtime.bigint();
  return new Promise((resolve) => {
    const req = https.get('https://development.test/api/ready', { ca, timeout: 10000 }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        let valid = false;
        try { valid = res.statusCode === 200 && JSON.parse(body).ready === true; } catch {}
        resolve({ ok: valid, ms: Number(process.hrtime.bigint() - started) / 1e6 });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => resolve({ ok: false, ms: Number(process.hrtime.bigint() - started) / 1e6 }));
  });
}

async function main() {
  const user = await prisma.user.create({ data: {
    email: `capacity-${crypto.randomBytes(8).toString('hex')}@example.test`, name: 'Capacity test', password: 'synthetic-only',
    university: 'Synthetic University', isVerified: true,
  } });
  const sessionId = crypto.randomBytes(32).toString('hex');
  await prisma.authSession.create({ data: {
    id: crypto.createHash('sha256').update(sessionId).digest('hex'),
    userId: user.id, expiresAt: new Date(Date.now() + 3600000),
  } });
  const token = jwt.sign({ userId: user.id, email: user.email, sessionId }, secret, {
    expiresIn: '1h', algorithm: 'HS256', issuer: 'unissential-backend', subject: user.id,
  });
  await Promise.all(Array.from({ length: 10 }, () => new Promise((resolve, reject) => {
    const socket = io('https://development.test', {
      path: '/api/socket.io', transports: ['websocket'], ca, timeout: 10000,
      reconnection: false, extraHeaders: { Origin: origin, Cookie: `unissential_session=${token}` },
    });
    sockets.push(socket);
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  })));
  const results = [];
  let next = 0;
  const workloadStarted = Date.now();
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < 200) {
      next++;
      results.push(await request());
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
  }));
  const latencies = results.map((item) => item.ms).sort((a, b) => a - b);
  const failed = results.filter((item) => !item.ok).length;
  console.log(JSON.stringify({
    requests: results.length, concurrency: 8, socketConnections: sockets.length,
    durationSeconds: (Date.now() - workloadStarted) / 1000,
    errors: failed, p50Ms: latencies[Math.floor(latencies.length * 0.5)],
    p95Ms: latencies[Math.ceil(latencies.length * 0.95) - 1],
    maxMs: latencies[latencies.length - 1],
    cgroupMemoryPeakBytes: Number(fs.readFileSync('/sys/fs/cgroup/memory.peak', 'utf8')),
    cgroupCpuStat: fs.readFileSync('/sys/fs/cgroup/cpu.stat', 'utf8'),
    cgroupMemoryEvents: fs.readFileSync('/sys/fs/cgroup/memory.events', 'utf8'),
  }));
  if (failed || results.length !== 200 || sockets.some((socket) => !socket.connected)) {
    throw new Error('Concurrent workload failed');
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(async () => {
  for (const socket of sockets) socket.close();
  await prisma.$disconnect();
});
