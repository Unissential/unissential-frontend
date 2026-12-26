# Unissential

Unissential is a student-living application with a Next.js frontend and an
Express/TypeScript API. PostgreSQL and Prisma persist accounts, sessions,
marketplace products, housing, roommates, saved items, messages, notifications
and image metadata. Socket.IO provides realtime messaging and notifications.
Images use local storage in development and private S3 storage in production.
Verification email uses a local outbox in development or SMTP in production.

## Local setup

Use Node.js 24 and npm; the backend declares Node >=20.9. PostgreSQL 16 is
the intended deployment baseline; the existing recovered local cluster is
PostgreSQL 18.7. Install dependencies separately:

```powershell
npm ci
npm --prefix backend ci
```

Configure the frontend using `.env.example` and the backend using
`backend/.env.example`. Never commit credentials. On Windows the backend
launcher reads `%LOCALAPPDATA%\Unissential\backend.env` and deliberately
accepts only the approved recovered local database. Use the existing
`%LOCALAPPDATA%\Unissential\day029-recovery-20261208\RECOVERY-INSTRUCTIONS.txt`
for its identity, startup, shutdown and recovery. Do not initialize a new
cluster over it. Set an existing private absolute `EMAIL_OUTBOX_DIR`, use
`EMAIL_TRANSPORT=file` and store local uploads outside the repository.

For SES SMTP, keep the regional endpoint and credentials in the protected backend
configuration, and set `CLIENT_URL` to the exact frontend origin. Verification
links use that origin and `/verify-email`. Signup and resend commit the token
before sending; if delivery fails, use resend after its 60-second cooldown.
Delivery is not queued automatically.

```powershell
npm run dev
npm --prefix backend run dev
```

## Checks and migrations

```powershell
npm run lint
npm run format:check
npx --no-install tsc --noEmit --incremental false
node --test tests\*.test.cjs
npm --prefix backend run lint
npm --prefix backend run type-check
npm --prefix backend run build
```

Backend integration tests require `TEST_DATABASE_URL` pointing to an isolated
loopback test database. Some tests enforce the name
`unissential_test_dayNNN_<12 lowercase hex digits>_migration`; use a unique,
disposable database, never the active recovered database. After building, run
all backend tests with `node --test tests\*.test.cjs` from `backend`.

Do not run `prisma migrate dev`, `migrate reset`, `seed`, or migrations against
an existing database without explicit approval. For an approved target, stop
writers, verify its identity and take a verified backup before using
`prisma migrate deploy`. Preserve all historical migration bytes and the
migration ledger. Git stores four historical migrations with LF in their
blobs but checks them out with CRLF on all platforms to match the applied
checksums; the baseline and authentication migrations retain their original
bytes. Do not reformat migration SQL. Other text is stored with LF; Prettier
accepts existing checkout line endings while `.editorconfig` requests LF for
new edits.

## Production configuration and containers

Production needs an externally managed PostgreSQL server with a trusted TLS
certificate. `DATABASE_URL` must contain `sslmode=require` and
`sslaccept=strict`; use the Prisma `sslcert` parameter if a provider CA is
needed. Production Compose mounts the file named by `DATABASE_CA_FILE` at
`/run/unissential/database-ca.pem`, read-only; reference that container path in
`DATABASE_URL` where required. `DATABASE_CA_FILE` is a certificate, not a
private key. The previous bundled plaintext PostgreSQL service is no longer
started by production Compose; existing volumes are not deleted or migrated.

Inject `DATABASE_URL`, `JWT_SECRET`, `CLIENT_URL`, `AWS_REGION`,
`AWS_S3_BUCKET`, `EMAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`,
`SMTP_USER` and `SMTP_PASSWORD` at runtime. Use a unique random signing key,
an exact HTTPS frontend origin, a private S3 bucket and SMTP with TLS or
STARTTLS. `NEXT_PUBLIC_API_URL` and `CLIENT_URL` are public HTTPS build-time
settings; the API URL includes `/api`. Never put secrets in `NEXT_PUBLIC_*`
variables or Docker build arguments. Runtime environment variables are
visible to privileged container administrators; use a platform secret manager
and least-privilege workload identity where available.

```powershell
docker compose -f docker-compose.prod.yml config --quiet
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml up -d
```

The application exposes `/api/health` for liveness and `/api/ready` for
database readiness. TLS termination, WSS routing, DNS, a trusted CA and an
orchestrator's runtime-secret integration must be configured separately.
Real S3, SES, AWS networking and deployed TLS have not been verified by local
tests. Socket presence, socket fanout and rate limiting are single-instance
and require a shared design before multi-instance deployment.

## Repository structure

- `src/` and `app/` contain the Next.js frontend.
- `backend/src/` contains the Express, Prisma and Socket.IO API.
- `backend/prisma/migrations/` contains the historical migration ledger; do not rewrite migration bytes.
- `infra/aws/development/` contains the isolated AWS development API implementation.
- `infra/aws/archived/database-network/` contains the historical database and networking candidate.
- `infra/aws/archived/single-node-candidate/` contains the historical single-node deployment candidate.
- `tests/` contains frontend checks.
- `backend/tests/` contains backend unit and integration checks.

## Deployment architecture

The development frontend is `https://dev.unissential.org`. The development API
is `https://dev-api.unissential.org`. A dedicated AWS development stack uses
`unissential-development`, with development resources named using
`unissential-dev-*` where supported.

The development template is in [infra/aws/development/template.yaml](./infra/aws/development/template.yaml).
It does not activate deployment workflows, create AWS resources, change DNS or
create runtime secrets by itself.

## Verified implementation status

The isolated Ubuntu 24.04 capacity run with 2 vCPUs and 1.9 GiB usable RAM passed:
all historical migrations, synthetic backup/recovery, 200 concurrent-workload
requests, Socket.IO startup, and container restart without OOM events. The
measured peak sampled container aggregate was 216.8 MiB. This supports
`t3.small` for the documented synthetic development workload only; actual EC2
performance remains unverified.

The browser/cookie/WSS synthetic test passed, but live HTTPS, DNS and reconnect
behavior remain unverified. Live AWS IAM/firewall isolation remains unverified.

## Backup, recovery and security

Stop all database and image writers before coordinating a database dump with
an image backup. A database-only backup cannot restore images, and separately
taken backups are not atomic without writer quiescence. Keep encrypted,
access-controlled copies outside the repository, establish retention and
off-site policies, and periodically verify restoration into an isolated empty
target. A starting proposal is daily coordinated backups, seven daily and
four weekly retained copies, and monthly restore drills; the owner must set
frequency and retention against recovery objectives and storage costs. The
Windows scripts in `backend/scripts` provide health, database
backup, image backup and isolated restore checks; follow their arguments and
the recovery instructions. Never restore over the active database or overwrite
an existing backup. Stop writers and use a verified coordinated checkpoint
for rollback; reconcile database references and image objects before resuming.

The credential exposure incident remains open: historical usage and rotation
targets are unknown, GitHub Support cleanup and push-protection verification
are pending, and older OneDrive copies remain sensitive. See `SECURITY.md`.
No public production or AWS deployment is approved by these local checks.
