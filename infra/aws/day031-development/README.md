# Day 031: scheduled AWS development API

This is a separate development-only stack. It does not modify the existing production candidate, Day 023 resources, application workflows, or public DNS. No AWS resources or DNS records have been created by this change.

**Not deployment-verified:** strict PostgreSQL TLS, synthetic container startup and recovery, and a mock authenticated broker have passed local tests. Total 2-vCPU/2-GiB host capacity and live AWS credential and firewall isolation remain unverified. Do not deploy until the isolated host and live AWS checks below pass.

## Architecture

- One Linux/AMD64 `t3.small` in a dedicated VPC and public subnet. Its ephemeral public IPv4 is charged only while running; no Elastic IP, NAT gateway, SSH ingress, or database ingress is configured.
- The launch template explicitly selects **standard** T3 CPU credit mode. The root EBS volume is encrypted `gp3`, 30 GiB, and survives an instance stop (and termination); database and Caddy state use that volume.
- Caddy accepts public HTTP/HTTPS and proxies Express and Socket.IO. PostgreSQL has no published port and is attached only to an internal Docker network. The backend can reach PostgreSQL and use outbound HTTPS/SES SMTP.
- Images and database backups use separate S3 buckets with public access blocked, encryption, versioning, and lifecycle expiry. The backend assumes a separate image-only role; the host role retrieves the three named secrets, manages backup objects, runs SSM, and can assume that image role.
- Systems Manager Session Manager is the operator access path. IMDSv2 is required. CloudWatch receives host memory and bootstrap logs; alarms and the monthly budget publish to SNS.
- EventBridge Scheduler uses an IANA time zone. At the stop time, Lambda runs the SSM backup-and-stop script and only calls `StopInstances` after the backup, archive check, and graceful container stop all succeed. Failure sends an SNS alert and leaves the instance running.

## Scheduling and service lifecycle

Defaults are weekdays 08:00–16:00 in `America/New_York`: 8 hours per weekday, or 176 hours in a month with 22 weekdays. Calendar months vary (normally 20–23 weekdays), so edit `StartSchedule`/`StopSchedule` each month if an exact 176-hour ceiling is required. This schedule is a target, **not** a metering quota; authorized manual starts can add hours. Review actual EC2 runtime in billing.

On boot, the host requires `/run` to be tmpfs, retrieves secrets into memory, and atomically writes root-owned, group-readable files in separate backend, migration and PostgreSQL directories. Directories are root-owned and non-writable by the workload groups; files are mounted read-only. `runtime.env` contains non-secret configuration only. The existing runtime loader builds the strict TLS database URL in each authorized process and loads backend JWT/SMTP settings; Docker configuration contains no secret values. The host then runs Prisma migrations, starts the backend and Caddy, and waits for `/api/ready`. Container logs are bounded. The stop command completes a `pg_dump`, checks the archive, uploads it and its SHA-256 file, then stops Caddy/backend/PostgreSQL. A failed backup prevents the scheduled EC2 stop.

PostgreSQL requires TLS and SCRAM for network connections; only its container-local Unix socket uses trust for initialization and administration. The backend and Prisma receive the CA and use `sslmode=require`, `sslaccept=strict` and the `postgres` hostname. Backups use `verify-full`. On each startup the host validates the certificate chain, `postgres` hostname, remaining validity (at least seven days), and key match. The server key is root-owned, mode 0440, and readable by the PostgreSQL group; it is not in the repository or image.

The host broker obtains one-hour STS sessions for an image-only IAM role. Explicit denies prevent that role from other services and other S3 objects, including backups; it cannot assume another role. The backend's AWS SDK uses a read-only `credential_process` client over the dedicated Docker bridge. A fresh random token is written to the backend-only secret directory on each service start; the client sends it as a bearer token, and the broker compares it in constant time. The broker binds only the bridge gateway, caches temporary role credentials only in memory, and refreshes before expiry. The token and AWS credentials are not placed in environment files or images.

IMDSv2 is required with hop limit 1, IPv6 IMDS is disabled, and `DOCKER-USER` rejects container traffic to IPv4 IMDS. Before starting the broker, systemd installs an INPUT firewall chain that allows its port only from the fixed backend IP on the dedicated bridge; other sources are rejected. Containers drop `NET_RAW` and `NET_ADMIN`. This boundary assumes the host and Docker daemon remain trusted; host-root compromise or a privileged container is outside it. The host's AWS-managed SSM policy remains broader than a custom policy. IAM policies and firewall ordering have synthetic/mock coverage only. Broker authentication passed with synthetic credentials in an isolated Linux container; credential refresh has mock coverage. The POSIX ownership and symlink test was skipped on Windows and passed in an isolated Linux container. Verify real bridge routing, firewall persistence and restart ordering on isolated Linux, and verify actual allow/deny decisions, role refresh and IMDS isolation in an owner-approved live AWS test before deployment.

Manual stop must invoke the graceful-stop Lambda (which performs that same SSM procedure); operators are not granted direct `ec2:StopInstances`. Manual start uses `ec2:StartInstances`. The instance's SSM agent starts with the OS. Use an instance-specific operator policy, for example:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "ec2:StartInstances",
      "Resource": "arn:aws:ec2:us-east-2:123456789012:instance/i-REPLACE_WITH_STACK_OUTPUT"
    },
    {
      "Effect": "Allow",
      "Action": "lambda:InvokeFunction",
      "Resource": "arn:aws:lambda:us-east-2:123456789012:function:unissential-day031-stop-REPLACE_WITH_STACK_NAME"
    },
    {
      "Effect": "Allow",
      "Action": "ssm:StartSession",
      "Resource": [
        "arn:aws:ec2:us-east-2:123456789012:instance/i-REPLACE_WITH_STACK_OUTPUT",
        "arn:aws:ssm:us-east-2:123456789012:document/SSM-SessionManagerRunShell"
      ]
    },
    {
      "Effect": "Allow",
      "Action": ["ssm:ResumeSession", "ssm:TerminateSession"],
      "Resource": "arn:aws:ssm:us-east-2:123456789012:session/${aws:username}-*"
    },
    {
      "Effect": "Allow",
      "Action": [
        "ssmmessages:CreateControlChannel",
        "ssmmessages:CreateDataChannel",
        "ssmmessages:OpenControlChannel",
        "ssmmessages:OpenDataChannel"
      ],
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": [
        "ec2:DescribeInstances",
        "ssm:DescribeInstanceInformation",
        "ssm:DescribeSessions",
        "ssm:GetConnectionStatus"
      ],
      "Resource": "*"
    }
  ]
}
```

Replace the example account, region, instance ID, and function name. Add `ssm:SendCommand` only for a separately approved operator workflow; do not grant direct stop permission, broad EC2 administration, SSH keys, or PostgreSQL ingress.

## DNS, HTTPS, WebSockets, and frontend behavior

The template does **not** create or edit a DNS record. Before provisioning, create a new development-only Cloudflare `A` record (DNS-only, not proxied; a temporary `192.0.2.1` TEST-NET address is fine) and provide its zone and record IDs. Create a Cloudflare token with `Zone / DNS / Edit` scoped to that zone and put it in the external secret JSON key `api_token`. Cloudflare currently scopes this permission to a zone rather than one record; the updater additionally checks the exact record ID, type, and hostname before patching only its `content`.

The updater obtains the public address using IMDSv2 and runs at boot and every five minutes. Caddy obtains/renews HTTPS certificates for the dedicated hostname; Socket.IO uses the same hostname and `/api/socket.io`, with the existing client's automatic reconnect behavior. The frontend must be built with `NEXT_PUBLIC_API_URL=https://<development-hostname>/api`; the backend's `CLIENT_URL` must be the exact Amplify origin. Failed API fetches now return a clear unavailable state (`status: 0`) rather than a generic 500. The frontend remains hosted when the scheduled API is offline; writes fail visibly and should be retried after the backend returns.

No live HTTPS, DNS propagation, EC2 restart, or browser WebSocket reconnect test was run. After an owner-approved deployment, verify `https://<development-hostname>/api/ready`, sign in, confirm Socket.IO reconnects after a scheduled stop/start, and verify the same record ID resolves to the new public IP. Do not reuse or update a production record.

## Secret setup

Create these three **new development-only** secrets in the stack's region before stack creation; do not reuse or rotate production credentials:

1. `unissential/day031/<stack-name>/app`: JSON keys `DB_USER` (`unissential`), `DB_PASSWORD` (new random password), `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM`, `DB_CA_CERT`, `DB_SERVER_CERT`, and `DB_SERVER_KEY` (PEM strings with JSON-escaped newlines).
2. `unissential/day031/<stack-name>/jwt`: JSON key `JWT_SECRET` (random, at least 32 characters).
3. `unissential/day031/<stack-name>/cloudflare`: JSON key `api_token` (zone-scoped DNS edit token).

Use the Secrets Manager console or another approved secure secret-entry path; never pass secret values as CloudFormation parameters, shell arguments, or repository files. Existing application mail code uses SES SMTP, so create a dedicated SES SMTP identity with `ses:SendRawEmail` limited to the verified development sender identity, then store its generated SMTP username/password only in the app secret. SES sending is not granted to the EC2 role. The app secret is incomplete until those SMTP values are supplied.

Issue a server certificate for DNS SAN `postgres` from a private development CA. Keep the CA signing key offline and separate from the instance; store only the CA certificate, server certificate and server key in the app secret. Restrict secret access, audit it, and never commit keys. For an owner-approved renewal, first take and verify a backup, issue a replacement with the same SAN, and update the secret securely. If replacing the CA, first verify client support for a CA bundle and stage overlapping trust; do not remove the old trust until all connections have moved. Schedule a controlled restart, verify TLS, migrations, backup and application readiness, and retain a tested rollback secret version. This is a procedure, not a performed rotation.

## Owner provisioning sequence (not executed)

1. Obtain the requested Git integration approval. Commit/merge the approved Day 031 files and application code first; record that immutable 40-character commit. The current local branch is dirty and differs from the stated verified-main hash, so do not substitute the local `HEAD`.
2. Choose an AWS region/AZ where Linux `t3.small` is available; confirm EC2 vCPU quota, account budget alerts, SES sender/domain verification and production of SES SMTP credentials. Decide the API hostname and Amplify origin.
3. Create a **new** Cloudflare DNS-only `A` record for the development API name. Create the zone-scoped token and the three Secrets Manager secrets above. Confirm the secret names exactly match the CloudFormation parameter patterns.
4. Create the stack only after the owner has approved the integration and identified an immutable commit containing the reviewed deployment files. From the repository root in PowerShell, with AWS CLI configured for the intended account, use the following command and replace every `REPLACE_...` placeholder. This command is documentation only; it has not been run:

   ```powershell
   $parameters = @(
     "AvailabilityZone=us-east-2a",
     "ApiHostname=dev-api.REPLACE_WITH_YOUR_DOMAIN",
     "CloudflareZoneId=REPLACE_WITH_DEV_ZONE_ID",
     "CloudflareRecordId=REPLACE_WITH_DEV_RECORD_ID",
     "ClientOrigin=https://REPLACE_WITH_AMPLIFY_HOST",
     "AppSecretName=unissential/day031/unissential-day031-development/app",
     "JwtSecretName=unissential/day031/unissential-day031-development/jwt",
     "CloudflareSecretName=unissential/day031/unissential-day031-development/cloudflare",
     "RepositoryUrl=https://github.com/Unissential/unissential-frontend.git",
     "RepositoryCommit=REPLACE_WITH_APPROVED_40_CHARACTER_COMMIT",
     "ScheduleTimezone=America/New_York",
     "StartSchedule=cron(0 8 ? * MON-FRI *)",
     "StopSchedule=cron(0 16 ? * MON-FRI *)",
     "NotificationEmail=REPLACE_WITH_ALERT_EMAIL"
   )
   aws cloudformation deploy `
     --template-file .\infra\aws\day031-development\template.yaml `
     --stack-name unissential-day031-development `
     --region us-east-2 `
     --capabilities CAPABILITY_IAM `
     --parameter-overrides $parameters
   ```

   Confirm the AWS account and region before running. Do not include secret values in this command. The template creates a $15 monthly account budget alarm; it does not cap or stop charges.
5. Confirm the SNS email subscription. Wait for stack completion and EC2 system checks; connect only with Session Manager. If bootstrap reports an error, inspect the Day 031 CloudWatch log and resolve it without opening SSH or database ingress.
6. Confirm the exact dedicated A record now points to the instance, HTTPS and `/api/ready` work, then configure the Amplify build environment to use the development API hostname and deploy only through the separately approved frontend release process.
7. Verify image upload, SES delivery, S3 backup object/checksum, and an isolated restore. Exercise the manual Lambda stop and EC2 start, then confirm application health, HTTPS, DNS refresh, and socket reconnection. Monitor CloudWatch and the account budget after the first full scheduled cycle.

## Local checks

From the repository root, with Docker Desktop running:

```powershell
python -m unittest discover -s .\infra\aws\day031-development\tests -p "test_*.py" -v
node --test .\infra\aws\day031-development\tests\test_imds_provider.cjs
node --test .\infra\aws\day031-development\tests\test_credential_process.cjs
python .\infra\aws\day031-development\tests\run_local_capacity.py --output C:\path\outside\repository\capacity-results.jsonl
cfn-lint -t .\infra\aws\day031-development\template.yaml
```

The capacity harness creates a uniquely named, isolated Compose project and synthetic volumes. It never uses the production PostgreSQL bind mount or AWS credentials. It uses a locally trusted test CA, an authenticated mock broker, ten authenticated Socket.IO connections, and 200 readiness requests at concurrency eight, paced over approximately 19 seconds. Backup and restore use 20,001 synthetic rows. JSONL measurements are flushed during each phase; migration, recovery and workload containers also report cgroup peak memory and cumulative CPU. Test resources are stopped but retained for owner inspection. The output path must be a new file outside the repository. The fixed test subnet must not overlap any existing network. Only synthetic credentials are used; the fixture volume is persistent and must never contain real secrets.

For a repeat run, `--reuse-network NAME` permits reuse only of an empty, internal network labeled as a Day 031 capacity-test project with the expected subnet and gateway. The repeat run still creates new test volumes; it never removes the retained network or volumes.

Docker statistics exclude operating-system, daemon and monitoring overhead. Per-container CPU and memory limits do **not** impose a shared 2-vCPU/2-GiB host limit. Run on a dedicated, measured 2-vCPU/2-GiB Linux host or VM to assess total capacity, including OS and Docker overhead; on a larger shared Docker Desktop host results are component measurements only and cannot establish t3.small suitability. Sampling can miss short-lived peaks. No local simulation establishes actual EC2 performance or live AWS IAM isolation.

### Prior local observations

Docker Desktop remained available for 302 seconds before testing; the cause of the earlier `0x40010004` exit remains unknown. On the shared 20-vCPU, 7.6-GiB Docker host, one run sampled 114.8 MiB idle and 202.3 MiB peak aggregate container memory, with a peak sampled CPU of 20.7% of one core. PostgreSQL's cgroup peak was 244.4 MiB; migration and recovery container peaks were 55.8 MiB and 8.3 MiB. The paced workload completed 200 requests at concurrency eight with zero errors and 7.1 ms p95 latency; no OOM events were recorded. An earlier run sampled Caddy at 58.36 MiB of its 64-MiB limit.

These are component observations, not combined host-memory peaks or EC2 capacity measurements. `t3.small` suitability remains **NOT VERIFIED**, and IAM isolation remains **MOCK-TESTED**.

Run pinned Gitleaks 8.28.0 against **all modified and new candidate files**, not only this directory, in a sanitized staging copy or other scan mode that includes untracked files. Verify the release checksum and redact findings; do not copy credentials or unrelated files.

CloudFormation was checked offline with `cfn-lint`; no AWS template validation, provisioning, deployment, DNS change, or production workflow activation is performed here. Native and isolated container PostgreSQL TLS, Prisma migration and synthetic backup/restore tests passed, but they do not prove live AWS isolation or EC2 performance.

See [COSTS.md](./COSTS.md) for assumptions, three runtime scenarios, and continuing stopped-state charges.
