const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');
const { once } = require('node:events');
const { Server } = require(path.join(__dirname, '..', 'backend', 'node_modules', 'socket.io'));
const { io } = require('socket.io-client');

async function fixture(t, transports) {
  const server = http.createServer();
  const sockets = new Server(server);
  sockets.on('connection', (socket) => {
    socket.on('echo', (message, acknowledge) => acknowledge(message));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const client = io(`http://127.0.0.1:${server.address().port}`, {
    autoConnect: false,
    transports,
    reconnectionDelay: 50,
    reconnectionDelayMax: 100,
  });
  t.after(async () => {
    client.disconnect();
    await new Promise((resolve) => sockets.close(resolve));
  });
  return { client, sockets };
}

for (const transport of ['websocket', 'polling']) {
  test(
    `${transport} connects and acknowledges synthetic payloads`,
    { timeout: 10000 },
    async (t) => {
      const { client } = await fixture(t, [transport]);
      const connected = once(client, 'connect');
      client.connect();
      await connected;
      const payload = { message: 'synthetic message', data: 'x'.repeat(100000) };
      const result = await client.timeout(3000).emitWithAck('echo', payload);
      assert.deepEqual(result, payload);
    }
  );
}

test('websocket reconnects after transport interruption', { timeout: 10000 }, async (t) => {
  const { client, sockets } = await fixture(t, ['websocket']);
  const connected = once(client, 'connect');
  client.connect();
  await connected;
  const reconnected = once(client, 'connect');
  const serverSocket = [...sockets.sockets.sockets.values()][0];
  assert.ok(serverSocket);
  serverSocket.conn.close();
  await reconnected;
  assert.equal(
    await client.timeout(3000).emitWithAck('echo', 'after-reconnect'),
    'after-reconnect'
  );
});
