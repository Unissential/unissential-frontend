const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { randomBytes, randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { io: connectSocket } = require('socket.io-client');

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required');
const database = new URL(databaseUrl);
const databaseName = database.pathname.slice(1);
if (
  !['postgres:', 'postgresql:'].includes(database.protocol) ||
  !['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) ||
  !/^unissential_test_[a-z0-9_]+$/.test(databaseName)
) {
  throw new Error('Messaging integration tests require a disposable isolated local database');
}

process.env.DATABASE_URL = databaseUrl;
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.CLIENT_URL = 'http://127.0.0.1:3001';
require('../dist/register-paths');
const app = require('../dist/app').default;
const prisma = require('../dist/config/database').default;
const { generateToken } = require('../dist/utils/auth');
const { hashAuthToken } = require('../dist/services/auth.service');
const {
  attachMessagingRealtime,
  resetMessagingRealtime,
} = require('../dist/services/messaging.realtime');

const timeout = (promise, milliseconds = 5000) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out waiting for socket event')), milliseconds)),
]);

test('messaging API and Socket.IO enforce ownership, persistence, idempotency, reads and isolation', async () => {
  const marker = randomUUID();
  const users = [];
  const sessions = [];
  let server;
  let realtime;
  let base;
  const sockets = [];

  const startServer = async () => {
    server = createServer(app);
    realtime = attachMessagingRealtime(server, process.env.CLIENT_URL);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}/api`;
  };

  const stopServer = async () => {
    for (const socket of sockets.splice(0)) socket.close();
    if (realtime) {
      await new Promise((resolve) => realtime.close(resolve));
      resetMessagingRealtime();
      realtime = null;
      server = null;
    } else if (server) {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      server = null;
    }
  };

  const request = async (path, cookie, method = 'GET', body) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        Origin: process.env.CLIENT_URL,
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  };

  const connect = (cookie, label = 'socket') => new Promise((resolve, reject) => {
    const socket = connectSocket(`http://127.0.0.1:${server.address().port}`, {
      path: '/api/socket.io',
      extraHeaders: { cookie, origin: process.env.CLIENT_URL },
      withCredentials: true,
      transports: ['websocket'],
      reconnection: false,
      timeout: 3000,
    });
    sockets.push(socket);
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (error) => {
      socket.close();
      reject(new Error(`${label}: ${error.message}`));
    });
  });

  try {
    for (const name of ['Sender Student', 'Recipient Student', 'Unauthorized Student']) {
      users.push(await prisma.user.create({
        data: {
          email: `${marker}-${name.toLowerCase().replace(/ /g, '-')}@example.edu`,
          name,
          password: 'synthetic-password-hash',
          university: 'Messaging Test University',
          isVerified: true,
        },
      }));
    }

    const cookies = [];
    for (const user of users) {
      const sessionId = randomBytes(32).toString('hex');
      const sessionHash = hashAuthToken(sessionId);
      await prisma.authSession.create({
        data: {
          id: sessionHash,
          userId: user.id,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      });
      sessions.push(sessionHash);
      cookies.push(`unissential_session=${generateToken({
        userId: user.id,
        email: user.email,
        sessionId,
      })}`);
    }

    const expiredSessionId = randomBytes(32).toString('hex');
    await prisma.authSession.create({
      data: {
        id: hashAuthToken(expiredSessionId),
        userId: users[0].id,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    const expiredCookie = `unissential_session=${generateToken({
      userId: users[0].id,
      email: users[0].email,
      sessionId: expiredSessionId,
    })}`;

    const listing = await prisma.listing.create({
      data: {
        title: `Messaging Property ${marker}`,
        description: 'Synthetic test listing',
        price: 900,
        location: 'Local test area',
        images: [],
        amenities: [],
        bedrooms: 2,
        bathrooms: 1,
        ownerId: users[1].id,
      },
    });
    const product = await prisma.marketplaceProduct.create({
      data: {
        title: `Messaging Product ${marker}`,
        description: 'Synthetic test product',
        price: 20,
        location: 'Local test area',
        condition: 'good',
        category: 'other',
        images: [],
        sellerId: users[1].id,
      },
    });
    const roommate = await prisma.roommateProfile.create({
      data: {
        age: 22,
        university: 'Messaging Test University',
        budget: 1000,
        interests: [],
        sleepSchedule: 'flexible',
        cleanliness: 'flexible',
        userId: users[1].id,
      },
    });
    const ownListing = await prisma.listing.create({
      data: {
        title: `Own test listing ${marker}`,
        description: 'Synthetic test listing',
        price: 800,
        location: 'Local test area',
        images: [],
        amenities: [],
        bedrooms: 1,
        bathrooms: 1,
        ownerId: users[0].id,
      },
    });

    await startServer();

    assert.equal((await request('/chat/conversations', undefined)).status, 401);
    assert.equal((await request('/chat/conversations', expiredCookie)).status, 401);
    await assert.rejects(connect(expiredCookie), /Authentication required/);
    assert.equal((await request('/chat/conversations', cookies[0], 'POST', {
      recipientId: users[0].id,
    })).status, 400);
    assert.equal((await request('/chat/conversations', cookies[0], 'POST', {
      recipientId: users[1].id,
      senderId: users[2].id,
    })).status, 400);

    const created = await request('/chat/conversations', cookies[0], 'POST', {
      recipientId: users[1].id,
    });
    assert.equal(created.status, 201);
    const conversationId = created.body.data.id;
    assert.equal(created.body.data.participants.length, 2);
    assert.equal(created.body.data.participants.some((participant) => 'email' in participant), false);
    const duplicateConversation = await request('/chat/conversations', cookies[0], 'POST', {
      recipientId: users[1].id,
    });
    assert.equal(duplicateConversation.status, 200);
    assert.equal(duplicateConversation.body.data.id, conversationId);
    assert.equal((await request(`/chat/conversations/${conversationId}`, cookies[2])).status, 404);
    assert.equal((await request(`/chat/conversations/${conversationId}/messages`, cookies[2])).status, 404);

    const contextualConversations = [];
    for (const [contextType, resourceId] of [
      ['marketplace', product.id],
      ['listing', listing.id],
      ['roommate', roommate.id],
    ]) {
      const result = await request('/chat/conversations', cookies[0], 'POST', { contextType, resourceId });
      assert.equal(result.status, 201);
      assert.equal(result.body.data.context.type, contextType);
      assert.equal(result.body.data.participants.some((participant) => participant.id === users[1].id), true);
      contextualConversations.push(result.body.data.id);
      const repeated = await request('/chat/conversations', cookies[0], 'POST', { contextType, resourceId });
      assert.equal(repeated.status, 200);
      assert.equal(repeated.body.data.id, result.body.data.id);
    }
    assert.equal((await request('/chat/conversations', cookies[0], 'POST', {
      contextType: 'listing',
      resourceId: ownListing.id,
    })).status, 400);

    const clientMessageId = randomUUID();
    const firstMessage = await request(`/chat/conversations/${conversationId}/messages`, cookies[0], 'POST', {
      content: 'First persisted message',
      clientMessageId,
    });
    assert.equal(firstMessage.status, 201);
    const firstNotification = await prisma.notification.findUnique({
      where: { eventKey: `message:${firstMessage.body.data.id}:${users[1].id}` },
    });
    assert.ok(firstNotification);
    assert.equal(firstNotification.type, 'message');
    assert.equal(firstNotification.userId, users[1].id);
    assert.equal(firstNotification.message, 'First persisted message');
    assert.equal(await prisma.notification.count({
      where: { eventKey: `message:${firstMessage.body.data.id}:${users[2].id}` },
    }), 0);
    const duplicateMessage = await request(`/chat/conversations/${conversationId}/messages`, cookies[0], 'POST', {
      content: 'First persisted message',
      clientMessageId,
    });
    assert.equal(duplicateMessage.status, 200);
    assert.equal(duplicateMessage.body.data.id, firstMessage.body.data.id);
    assert.equal((await request(`/chat/conversations/${conversationId}/messages`, cookies[0], 'POST', {
      content: 'Changed content',
      clientMessageId,
    })).status, 409);
    assert.equal((await request(`/chat/conversations/${conversationId}/messages`, cookies[0], 'POST', {
      content: '   ',
      clientMessageId: randomUUID(),
    })).status, 400);
    assert.equal((await request(`/chat/conversations/${conversationId}/messages`, cookies[0], 'POST', {
      content: 'Sender spoof attempt',
      senderId: users[2].id,
      clientMessageId: randomUUID(),
    })).status, 400);
    assert.equal((await request(`/chat/conversations/${conversationId}/messages`, cookies[2], 'POST', {
      content: 'Unauthorized',
      clientMessageId: randomUUID(),
    })).status, 404);
    assert.equal((await request(`/chat/conversations/${conversationId}/messages`, cookies[0], 'POST', {
      content: 'x'.repeat(5001),
      clientMessageId: randomUUID(),
    })).status, 400);

    const secondMessage = await request(`/chat/conversations/${conversationId}/messages`, cookies[1], 'POST', {
      content: 'A reply from the recipient',
      clientMessageId: randomUUID(),
    });
    assert.equal(secondMessage.status, 201);
    const unreadForSender = await request('/chat/conversations/unread-count', cookies[0]);
    const unreadForRecipient = await request('/chat/conversations/unread-count', cookies[1]);
    assert.equal(unreadForSender.body.data.unreadCount, 1);
    assert.equal(unreadForRecipient.body.data.unreadCount, 1);
    const markRead = await request(`/chat/conversations/${conversationId}/read`, cookies[1], 'PATCH');
    assert.equal(markRead.status, 200);
    assert.equal(markRead.body.data.unreadCount, 0);

    await Promise.all([0, 1].map((index) => request(
      `/chat/conversations/${conversationId}/messages`,
      cookies[0],
      'POST',
      { content: `Page message ${index}`, clientMessageId: randomUUID() }
    )));
    const firstPage = await request(`/chat/conversations/${conversationId}/messages?limit=2`, cookies[0]);
    assert.equal(firstPage.status, 200);
    assert.equal(firstPage.body.data.length, 2);
    assert.equal(firstPage.body.pagination.hasMore, true);
    const olderPage = await request(
      `/chat/conversations/${conversationId}/messages?limit=2&before=${firstPage.body.pagination.nextCursor}`,
      cookies[0]
    );
    assert.equal(olderPage.status, 200);
    assert.equal(olderPage.body.data.length, 2);
    assert.ok(new Date(olderPage.body.data.at(-1).createdAt) <= new Date(firstPage.body.data[0].createdAt));

    const senderSocket = await connect(cookies[0], 'sender');
    const recipientSocket = await connect(cookies[1], 'recipient');
    const unauthorizedSocket = await connect(cookies[2], 'third user');
    const join = (socket, id) => new Promise((resolve) => {
      socket.emit('conversation:join', { conversationId: id }, resolve);
    });
    assert.equal((await join(senderSocket, conversationId)).success, true);
    assert.equal((await join(recipientSocket, conversationId)).success, true);
    const deniedJoin = await join(unauthorizedSocket, conversationId);
    assert.equal(deniedJoin.success, false);
    assert.equal(realtime.sockets.sockets.get(unauthorizedSocket.id).rooms.has(`conversation:${conversationId}`), false);
    const leave = await new Promise((resolve) => {
      senderSocket.emit('conversation:leave', { conversationId }, resolve);
    });
    assert.equal(leave.success, true);
    assert.equal(realtime.sockets.sockets.get(senderSocket.id).rooms.has(`conversation:${conversationId}`), false);
    assert.equal((await join(senderSocket, conversationId)).success, true);

    const delivered = timeout(new Promise((resolve) => recipientSocket.once('message:new', resolve)));
    const notificationDelivered = timeout(new Promise((resolve) => recipientSocket.once('notification:new', resolve)));
    const notificationCountDelivered = timeout(new Promise((resolve) =>
      recipientSocket.once('notification:count', resolve)
    ));
    const realtimeMessageId = randomUUID();
    const acknowledgement = await timeout(new Promise((resolve) => {
      senderSocket.emit('message:send', {
        conversationId,
        content: 'Delivered over the authenticated socket',
        clientMessageId: realtimeMessageId,
      }, resolve);
    }));
    const deliveredMessage = await delivered;
    const deliveredNotification = await notificationDelivered;
    const notificationCount = await notificationCountDelivered;
    assert.equal(acknowledgement.success, true);
    assert.equal(deliveredMessage.content, 'Delivered over the authenticated socket');
    assert.equal(deliveredNotification.notification.type, 'message');
    assert.equal(deliveredNotification.notification.userId, undefined);
    assert.equal(deliveredNotification.notification.title, 'New message from Sender Student');
    assert.equal(notificationCount.unreadCount, 4);

    const unreadNotification = await prisma.notification.findFirst({
      where: { userId: users[1].id, eventKey: `message:${deliveredMessage.id}:${users[1].id}` },
    });
    const notificationMarkedUnread = timeout(new Promise((resolve) =>
      recipientSocket.once('notification:unread', resolve)
    ));
    const unreadCountUpdated = timeout(new Promise((resolve) =>
      recipientSocket.once('notification:count', resolve)
    ));
    const markNotificationUnread = await request(
      `/notifications/${unreadNotification.id}/unread`,
      cookies[1],
      'PATCH'
    );
    assert.equal(markNotificationUnread.status, 200);
    assert.equal((await notificationMarkedUnread).notification.id, unreadNotification.id);
    assert.ok((await unreadCountUpdated).unreadCount >= 1);
    assert.equal(
      await prisma.message.count({ where: { conversationId, clientMessageId: realtimeMessageId } }),
      1
    );
    const duplicateSocketAck = await timeout(new Promise((resolve) => {
      senderSocket.emit('message:send', {
        conversationId,
        content: 'Delivered over the authenticated socket',
        clientMessageId: realtimeMessageId,
      }, resolve);
    }));
    assert.equal(duplicateSocketAck.success, true);
    assert.equal(duplicateSocketAck.data.id, deliveredMessage.id);
    assert.equal(
      await prisma.message.count({ where: { conversationId, clientMessageId: realtimeMessageId } }),
      1
    );
    assert.equal((await request(`/chat/conversations/${conversationId}/messages`, cookies[2])).status, 404);

    const readReceipt = timeout(new Promise((resolve) => senderSocket.once('message:read', resolve)));
    recipientSocket.emit('message:read', { conversationId });
    assert.equal((await readReceipt).userId, users[1].id);

    const rateLimitConversation = await request('/chat/conversations', cookies[2], 'POST', {
      recipientId: users[1].id,
    });
    assert.equal(rateLimitConversation.status, 201);
    let rateLimitedStatus;
    for (let index = 0; index < 31; index += 1) {
      const result = await request(
        `/chat/conversations/${rateLimitConversation.body.data.id}/messages`,
        cookies[2],
        'POST',
        { content: `Rate test ${index}`, clientMessageId: randomUUID() }
      );
      rateLimitedStatus = result.status;
      if (rateLimitedStatus === 429) break;
    }
    assert.equal(rateLimitedStatus, 429);

    const disconnectedOnLogout = timeout(new Promise((resolve) => unauthorizedSocket.once('disconnect', resolve)));
    const logout = await request('/auth/logout', cookies[2], 'POST');
    assert.equal(logout.status, 200);
    await disconnectedOnLogout;

    await stopServer();
    await startServer();
    const persisted = await request(`/chat/conversations/${conversationId}/messages`, cookies[0]);
    assert.equal(persisted.status, 200);
    assert.ok(persisted.body.data.some((message) => message.id === firstMessage.body.data.id));
    const conversationList = await request('/chat/conversations', cookies[0]);
    assert.equal(conversationList.status, 200);
    assert.ok(conversationList.body.data.some((conversation) => conversation.id === conversationId));
    assert.equal(await prisma.conversation.count({ where: { id: { in: contextualConversations } } }), 3);
  } finally {
    await stopServer();
    await prisma.conversation.deleteMany({
      where: { participants: { some: { user: { email: { startsWith: marker } } } } },
    });
    await prisma.user.deleteMany({ where: { email: { startsWith: marker } } });
    await prisma.$disconnect();
  }
});
