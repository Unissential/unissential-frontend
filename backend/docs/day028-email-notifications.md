# Day 028 email and notifications

## Local verification email

On Windows, the backend launcher reads `%LOCALAPPDATA%\Unissential\backend.env`.
Set `EMAIL_TRANSPORT=file` and point `EMAIL_OUTBOX_DIR` at an existing,
private absolute directory outside the web root. The application writes a
0600-mode JSON message containing plain text and branded HTML. The local
transport is rejected in production.

For production, set `EMAIL_TRANSPORT=smtp`, `EMAIL_FROM`, `SMTP_HOST`,
`SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, and `SMTP_PASSWORD`. Amazon SES SMTP
endpoints are compatible; use SES SMTP credentials rather than AWS API keys.
Use STARTTLS on port 587 or TLS wrapper on port 465. The application validates
configuration but does not provision SES, DNS records, or production access.

The signup error was reproduced in the browser as HTTP 500. The active local
configuration was missing both `EMAIL_TRANSPORT` and `EMAIL_OUTBOX_DIR`.
`AuthService.signup` validates the transport before creating an account; the
local transport also requires a pre-existing writable directory. No account
was created by the failed signup.

Verification tokens remain cryptographically random, SHA-256 hashed in the
database, single-use, and valid for 24 hours. Resend keeps its existing
60-second cooldown. Delivery exceptions fail the request and do not claim
successful delivery. New-message email delivery is not enabled: safely
aggregating and retrying those messages requires a durable queue/outbox and
explicit product consent; this change adds no such infrastructure.

## Notification API

- `GET /api/notifications?page=1&limit=20&filter=all&type=message`
- `GET /api/notifications/unread-count`
- `PATCH /api/notifications/:id/read`
- `PATCH /api/notifications/:id/unread`
- `PATCH /api/notifications/read-all`
- `DELETE /api/notifications/:id`
- `GET /api/notifications/preferences`
- `PUT /api/notifications/preferences`

New message notifications link directly to their conversation. Existing
notifications retain their stored links. The notification center reloads its
current filter after a realtime reconnection to retrieve missed notifications.

All routes require an authenticated, verified session, use recipient-scoped
queries, validate input, and send `Cache-Control: no-store`. Message and
account-verification notifications are committed in the same transaction as
their source event, keyed idempotently, and sent only to that user's
authenticated Socket.IO room. `notification:new`, `notification:read`,
`notification:unread`, and `notification:count` are the notification events.
The client reloads persisted data on connection and page refresh.

## Migration history and database gate

Migration `20261206000000_notification_system` adds nullable notification
idempotency/resource fields, a recipient/time index, and a per-user
notification-preferences table with a cascading user foreign key. The
original Day 028 candidate-only status was historical. As verified during
Day 030 remediation, the approved local database
`unissential_test_day022_cdbe73959190_migration` has all six migrations,
including messaging and notifications. This does not establish the state of
any other database. Do not deploy migrations to another database without
the owner's approval.

Before an approved installation, stop application writers, verify the
database identity, take a fresh custom-format `pg_dump`, verify the backup,
and record current migration checksums. Apply only `prisma migrate deploy`;
never reset or edit migration history. Verify the applicable checksums, tables,
indexes, foreign keys, and application health. To recover, stop writers,
restore the verified backup to a separate database for inspection, and use
the documented maintenance/restore procedure; do not try to reverse these
additive migrations with ad hoc SQL or delete existing data.

## SES deployment readiness

Before sending production mail, verify a sending domain/identity in the
chosen SES region, enable Easy DKIM, publish the SES-provided DNS records,
configure an SPF-aligned custom MAIL FROM domain if needed, and publish a
DMARC policy. Cloudflare changes and SES identity creation are intentionally
not part of this work. SES sandbox accounts can only send to verified
recipients (or the mailbox simulator) and have low sending quotas; request
production access through the SES account process before sending to users.
Use a narrowly scoped IAM principal for SES sending and store SMTP credentials
in a secret manager, never in source control. Configure SES event publishing
for delivery, bounce, complaint, and delay signals before enabling production
traffic.

The historical $0.10 per 1,000 outbound messages is an a-la-carte rate, not
the default for all accounts. AWS's pricing page lists Essentials at $0.16
per 1,000 for the first 10 million monthly messages; attachment and other
charges can apply. Confirm the account's plan and regional pricing before
deployment. No AWS resources were created and no DNS records were changed.

Official references:

- [SES identity configuration](https://docs.aws.amazon.com/ses/latest/dg/configure-identities.html)
- [SES SMTP credentials and TLS](https://docs.aws.amazon.com/ses/latest/dg/smtp-credentials.html)
- [SES DMARC authentication](https://docs.aws.amazon.com/ses/latest/dg/send-email-authentication-dmarc.html)
- [SES sandbox and production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html)
- [SES event destinations](https://docs.aws.amazon.com/ses/latest/dg/event-destinations-manage.html)
- [SES pricing](https://aws.amazon.com/ses/pricing/)
