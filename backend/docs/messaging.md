# Messaging

## Architecture

Messaging uses the existing `Conversation`, `ConversationParticipant`, and
`Message` tables. The candidate migration adds optional resource context and a
conversation dedupe key, a per-participant `lastReadAt`, and a nullable
`clientMessageId` with a compound unique index. Context is stored as a snapshot
instead of a polymorphic foreign key so deleting a property, product, or
roommate profile does not delete conversation history.

The REST API is mounted at `/api/chat`:

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/conversations` | Searchable, paginated inbox |
| POST | `/conversations` | Create or reuse a direct/resource conversation |
| GET | `/conversations/:id` | Participant-scoped conversation |
| GET | `/conversations/:id/messages` | Cursor-paginated history |
| POST | `/conversations/:id/messages` | Persist an idempotent message |
| PATCH | `/conversations/:id/read` | Update the caller's read cursor |
| GET | `/conversations/unread-count` | Current user's unread total |

Socket.IO uses `/api/socket.io`, inside the existing `/api` HttpOnly cookie
path. It checks the exact configured client origin and validates the
database-backed session during handshake, on inbound events, periodically, and
on logout. Only authorized participants can join a conversation room.

Events include `conversation:join`, `conversation:leave`, `message:send`,
`message:new`, `message:read`, `typing:start`, `typing:stop`, and
`presence:update`. REST and socket sends share the same persistence and
idempotency service. The browser reloads recent history after reconnecting.

## Candidate migration status

`20261205000000_messaging_integration` is a candidate only. It was validated on
a separate disposable local database; it has **not** been applied to
`unissential_test`. Obtain explicit approval before applying it to that
database. Historical migrations must remain unchanged.

## Security and operational limitations

- Messages are authenticated and participant-scoped, but are not end-to-end
  encrypted.
- Message length and send rates are limited. Stored messages render as text.
- Blocking, reporting, moderation, retention controls, and user-facing abuse
  review still need product and policy decisions.
- Presence and rate-limit counters are in memory for the approved single-
  instance local environment. A multi-instance deployment needs shared
  Socket.IO presence/rooms and distributed rate limiting.
- AWS readiness requires WebSocket-capable hosting, WSS, correct load-balancer
  upgrade/idle-timeout settings, cross-domain cookie/session configuration,
  and a shared Socket.IO adapter (for example Redis) when running multiple
  backend instances. None of those resources are provisioned by this change.
