const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { test } = require('node:test');

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required');
const database = new URL(databaseUrl);
if (
  !['postgres:', 'postgresql:'].includes(database.protocol) ||
  !['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) ||
  !/^unissential_test_[a-z0-9_]+$/.test(database.pathname.slice(1))
) {
  throw new Error('Notification integration tests require a disposable isolated local database');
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

test('notification API enforces authentication, ownership, preferences and idempotent message events', async () => {
  const marker = randomUUID();
  const users = [];
  let server;
  let base;
  const request = async (endpoint, cookie, method = 'GET', body) => {
    const response = await fetch(`${base}${endpoint}`, {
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

  try {
    for (const name of ['Notification Owner', 'Notification Other']) {
      users.push(await prisma.user.create({
        data: {
          email: `${marker}-${name.toLowerCase().replace(/ /g, '-')}@example.edu`,
          name,
          password: 'synthetic-password-hash',
          university: 'Notification Test University',
          isVerified: true,
        },
      }));
    }

    const cookies = [];
    for (const user of users) {
      const sessionId = randomBytes(32).toString('hex');
      await prisma.authSession.create({
        data: {
          id: hashAuthToken(sessionId),
          userId: user.id,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      });
      cookies.push(`unissential_session=${generateToken({
        userId: user.id,
        email: user.email,
        sessionId,
      })}`);
    }

    const fixtureNotifications = [];
    for (let index = 0; index < 22; index += 1) {
      fixtureNotifications.push(await prisma.notification.create({
        data: {
          userId: users[0].id,
          eventKey: `day028:${marker}:owner:${index}`,
          title: `Synthetic notification ${index}`,
          message: `Notification fixture ${index}`,
          type: index % 2 === 0 ? 'listing' : 'message',
          isRead: index % 2 === 0,
          href: '/dashboard/messages',
        },
      }));
    }
    await prisma.notification.create({
      data: {
        userId: users[1].id,
        eventKey: `day028:${marker}:other`,
        title: 'Other user notification',
        message: 'Private fixture',
        type: 'product',
      },
    });

    server = await new Promise((resolve) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    base = `http://127.0.0.1:${server.address().port}/api`;

    assert.equal((await request('/notifications')).status, 401);
    assert.equal((await request('/notifications/preferences', undefined, 'PUT', {})).status, 401);

    const firstPage = await request('/notifications', cookies[0]);
    assert.equal(firstPage.status, 200);
    assert.equal(firstPage.body.data.length, 20);
    assert.deepEqual(firstPage.body.pagination, { page: 1, limit: 20, total: 22, pages: 2 });
    assert.equal(firstPage.body.data.some((notification) => 'userId' in notification), false);
    assert.equal(firstPage.body.data.some((notification) => 'email' in notification), false);
    assert.equal((await request('/notifications?page=0', cookies[0])).status, 400);
    assert.equal((await request('/notifications?unexpected=true', cookies[0])).status, 400);
    assert.equal((await request('/notifications?type=unknown', cookies[0])).status, 400);
    assert.equal((await request('/notifications?type=product', cookies[0])).body.pagination.total, 0);

    const unread = await request('/notifications?filter=unread&limit=100', cookies[0]);
    assert.equal(unread.status, 200);
    assert.equal(unread.body.data.length, 11);

    const defaultPreferences = await request('/notifications/preferences', cookies[0]);
    assert.deepEqual(defaultPreferences.body.data, {
      messages: true,
      tours: true,
      listings: true,
      roommates: true,
      products: true,
    });
    const disabledMessages = {
      messages: false,
      tours: true,
      listings: true,
      roommates: true,
      products: true,
    };
    assert.deepEqual(
      (await request('/notifications/preferences', cookies[0], 'PUT', disabledMessages)).body.data,
      disabledMessages
    );
    assert.equal(
      (await request('/notifications/preferences', cookies[1])).body.data.messages,
      true,
      'preferences are isolated between users'
    );
    assert.equal(
      (await request('/notifications/preferences', cookies[0], 'PUT', { ...disabledMessages, extra: true })).status,
      400
    );

    const conversation = await request('/chat/conversations', cookies[1], 'POST', {
      recipientId: users[0].id,
    });
    assert.equal(conversation.status, 201);
    const conversationId = conversation.body.data.id;
    const suppressedMessageId = randomUUID();
    assert.equal(
      (await request(`/chat/conversations/${conversationId}/messages`, cookies[1], 'POST', {
        content: 'Notification is disabled for this recipient',
        clientMessageId: suppressedMessageId,
      })).status,
      201
    );
    assert.equal(await prisma.notification.count({
      where: { eventKey: `message:${(await prisma.message.findFirst({ where: { clientMessageId: suppressedMessageId } })).id}:${users[0].id}` },
    }), 0);

    const enabledMessages = { ...disabledMessages, messages: true };
    assert.equal(
      (await request('/notifications/preferences', cookies[0], 'PUT', enabledMessages)).status,
      200
    );
    const clientMessageId = randomUUID();
    const sent = await request(`/chat/conversations/${conversationId}/messages`, cookies[1], 'POST', {
      content: 'A new message should create one notification',
      clientMessageId,
    });
    assert.equal(sent.status, 201);
    const notification = await prisma.notification.findUnique({
      where: { eventKey: `message:${sent.body.data.id}:${users[0].id}` },
    });
    assert.ok(notification);
    assert.equal(notification.userId, users[0].id);
    assert.equal(
      notification.href,
      `/dashboard/messages?conversation=${encodeURIComponent(conversationId)}`
    );
    const listed = await request('/notifications', cookies[0]);
    assert.equal(
      listed.body.data.find((item) => item.id === notification.id).href,
      notification.href
    );
    const duplicate = await request(`/chat/conversations/${conversationId}/messages`, cookies[1], 'POST', {
      content: 'A new message should create one notification',
      clientMessageId,
    });
    assert.equal(duplicate.status, 200);
    assert.equal(await prisma.notification.count({
      where: { eventKey: `message:${sent.body.data.id}:${users[0].id}` },
    }), 1);

    const privateId = fixtureNotifications[1].id;
    assert.equal((await request(`/notifications/${privateId}/read`, cookies[1], 'PATCH')).status, 404);
    assert.equal((await request(`/notifications/${privateId}`, cookies[1], 'DELETE')).status, 404);
    assert.equal((await request(`/notifications/${privateId}/read`, cookies[0], 'PATCH')).status, 200);
    assert.equal((await request(`/notifications/${privateId}/read`, cookies[0], 'PATCH')).status, 200);
    assert.equal((await request(`/notifications/${privateId}/unread`, cookies[0], 'PATCH')).status, 200);
    assert.equal((await request(`/notifications/${privateId}/unread`, cookies[0], 'PATCH')).body.data.isRead, false);
    assert.equal((await request(`/notifications/${privateId}`, cookies[0], 'DELETE')).status, 200);

    const markAll = await request('/notifications/read-all', cookies[0], 'PATCH');
    assert.equal(markAll.status, 200);
    assert.equal(markAll.body.data.updated, 11);
    assert.equal((await request('/notifications/unread-count', cookies[0])).body.data.unreadCount, 0);
    assert.equal((await request('/notifications', cookies[1])).body.pagination.total, 1);
    assert.equal((await request('/notifications/not-a-cuid/read', cookies[0], 'PATCH')).status, 400);
  } finally {
    if (server) await new Promise((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve())
    );
    await prisma.conversation.deleteMany({
      where: { participants: { some: { user: { email: { startsWith: marker } } } } },
    });
    await prisma.user.deleteMany({ where: { email: { startsWith: marker } } });
    await prisma.$disconnect();
  }
});
