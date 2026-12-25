# Day 031: scheduled AWS development API

This is a separate development-only stack. It does not modify the existing production candidate, Day 023 resources, application workflows, or public DNS. No AWS resources or DNS records have been created by this change.

**Deployment status:** strict PostgreSQL TLS, synthetic container startup/recovery, the mock authenticated broker and an isolated 2-vCPU/2-GiB Linux capacity run have passed local tests. Live AWS credential and firewall isolation remain unverified. Live HTTPS/DNS/reconnection and actual EC2 performance remain unverified. Do not deploy until the live AWS checks below pass.

## Architecture

- One Linux/AMD64 `t3.small` in a dedicated VPC and public subnet. Its ephemeral public IPv4 is charged only while running; no Elastic IP, NAT gateway, SSH ingress, or database ingress is configured.
- The launch template explicitly selects **standard** T3 CPU credit mode. The root EBS volume is encrypted `gp3`, 30 GiB, and survives an instance stop (and termination); database and Caddy state use that volume. `ImageAmi` is a required concrete AL2023 AMD64 AMI ID, not a mutable `/aws/service/ami-amazon-linux-latest` parameter.
- Caddy accepts public HTTP/HTTPS and proxies Express and Socket.IO. PostgreSQL has no published port and is attached only to an internal Docker network. The backend can reach PostgreSQL and use outbound HTTPS/SES SMTP.
- Images and database backups use separate S3 buckets with public access blocked, encryption, versioning, and lifecycle expiry. The backend assumes a separate image-only role; the host role retrieves the three named secrets, manages backup objects, reads/updates only its two named Scheduler resources, runs SSM, and can assume that image role.
- Systems Manager Session Manager is the operator access path. IMDSv2 is required. CloudWatch receives host memory and bootstrap logs; alarms and the monthly budget publish to SNS.
- EventBridge Scheduler uses an IANA time zone. At the stop time, Lambda obtains the same host lock used by phase transitions, verifies the persisted `finalized` phase, then runs the backup-and-stop script. It only calls `StopInstances` after the backup, archive check, and graceful container stop all succeed. Failure sends an SNS alert and leaves the instance running.

## Scheduling and service lifecycle

Defaults are weekdays 08:00–16:00 in `America/New_York`: 8 hours per weekday, or 176 hours in a month with 22 weekdays. Calendar months vary (normally 20–23 weekdays), so edit `StartSchedule`/`StopSchedule` each month if an exact 176-hour ceiling is required. This schedule is a target, **not** a metering quota; authorized manual starts can add hours. Review actual EC2 runtime in billing.

On boot, the host requires `/run` to be tmpfs, retrieves secrets into memory, and atomically writes root-owned, group-readable files in separate backend, migration and PostgreSQL directories. Directories are root-owned and non-writable by the workload groups; files are mounted read-only. `runtime.env` contains non-secret configuration only. The existing runtime loader builds the strict TLS database URL in each authorized process and loads backend JWT/SMTP settings; Docker configuration contains no secret values. The host then runs Prisma migrations, starts the backend and Caddy, and waits for `/api/ready`. Container logs are bounded. The scheduled stop completes a `pg_dump`, checks the archive, uploads it and its SHA-256 file, then stops Caddy/backend/PostgreSQL; a failed backup prevents the scheduled EC2 stop. Bootstrap/recovery skips a live backup if PostgreSQL is already stopped, while still attempting remaining shutdown and cleanup steps.

The default `bootstrap` phase leaves the instance running without starting the application, DNS timer or schedules. The always-present instance-targeted SSM phase association waits for user-data setup and runs the requested transition. Both Scheduler resources exist in both phases and are `DISABLED` during bootstrap. Returning from finalized first persists the bootstrap state and disables the two stack-scoped schedules through the instance role, then drains services; the scheduler stop handler shares the host lock and refuses work outside the finalized phase. The `finalized` transition validates the configured zone and DNS-only record against the instance's actual IP, starts the application, checks backend readiness and Caddy configuration, and requires a certificate-validated local HTTPS readiness request. Only after the association succeeds does CloudFormation enable the schedules. A systemd recovery hook disables services if finalization is interrupted; startup guards also require a boot-scoped transition token for the temporary ready state and enabled schedules for normal restarts. Failed finalization preserves the configured record ID for safe retry. No phase parameter is embedded in EC2 user data, so a phase-only update does not require replacing the instance. Review the change set to confirm this before execution.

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

The template does **not** create a DNS record. In the `bootstrap` phase the record ID is empty and no application or DNS updater is enabled. After obtaining the instance's actual public IP, the owner creates the dedicated DNS-only `A` record and supplies its record ID in the `finalized` phase. An SSM association explicitly finalizes the existing instance; it does not rely on user data rerunning.

Use the existing Cloudflare token with `Zone / DNS / Edit` scoped to the intended zone and store it in the external secret JSON key `api_token`. Cloudflare scopes this permission to a zone rather than one record. The updater checks that the configured zone is `unissential.org` and enforces the record ID, hostname `dev-api.unissential.org`, type and DNS-only status before patching only its `content`.

The updater obtains the public address using IMDSv2 and runs at boot and every five minutes. Caddy obtains/renews HTTPS certificates for the dedicated hostname; Socket.IO uses the same hostname and `/api/socket.io`, with the existing client's automatic reconnect behavior. The frontend must be built with `NEXT_PUBLIC_API_URL=https://<development-hostname>/api`; the backend's `CLIENT_URL` must be the exact Amplify origin. Failed API fetches now return a clear unavailable state (`status: 0`) rather than a generic 500. The frontend remains hosted when the scheduled API is offline; writes fail visibly and should be retried after the backend returns.

No live HTTPS, DNS propagation, EC2 restart, or browser WebSocket reconnect test was run. After an owner-approved deployment, verify `https://<development-hostname>/api/ready`, sign in, confirm Socket.IO reconnects after a scheduled stop/start, and verify the same record ID resolves to the new public IP. Do not reuse or update a production record.

### Proposed same-site development configuration

The proposed frontend `https://unissential.org` and API `https://dev-api.unissential.org` are **same-site but cross-origin**. For a build served from that exact frontend origin, use:

```text
CLIENT_URL=https://unissential.org
NEXT_PUBLIC_APP_URL=https://unissential.org
NEXT_PUBLIC_API_URL=https://dev-api.unissential.org/api
```

Set `CLIENT_URL` on the backend and the two public variables at frontend build time. The existing frontend sends credentials, and the backend permits the configured exact origin and checks the origin of mutating HTTP requests. The production-mode session cookie is HttpOnly, Secure and SameSite=Lax, has path `/api`, and has no Domain attribute: it remains host-only on the API host. The Socket.IO path is `/api/socket.io`; the server checks the origin and session, including expiration and revocation. Do not use wildcard CORS, broaden the cookie Domain or add SameSite=None for this design.

The code review established same-site/cross-origin cookie, CORS and Socket.IO behavior. An isolated synthetic HTTPS browser run also passed host-only/HttpOnly/Secure/SameSite=Lax cookie behavior, authenticated WSS, transport reconnection, logout/revocation and unapproved-origin rejection. That run used synthetic TLS and mocked database/auth services; it is not proof of live DNS, certificate issuance or EC2/WSS reconnection.

**Frontend isolation:** do not redirect an existing public or production Amplify build to the development database. The owner must first establish that the exact proposed frontend is an isolated development deployment or approve a separate development build and hostname. For a different frontend hostname, use that exact HTTPS origin for `CLIENT_URL` and `NEXT_PUBLIC_APP_URL`, check same-site cookie behavior again, and keep production release separate. No Amplify or DNS settings have been changed.

### Owner setup checklist (requires separate approval)

- The owner confirmed `unissential.org` verified in `us-east-2`, successful DKIM and an accepted SMTP simulator message using the dedicated SES credentials. Confirm current sending status, quotas, sandbox and pricing plan before deployment; production SES access and real inbox delivery have not been verified.
- After authorization, enter the existing SES SMTP credentials through the approved Secrets Manager path, never in the repository or shell arguments. Use `email-smtp.us-east-2.amazonaws.com`, STARTTLS on port 587 and `noreply@unissential.org`.
- After bootstrap is authorized and running, create a **new** DNS-only `dev-api.unissential.org` A record pointing to the actual development instance public IPv4; do not modify an existing public record. The owner has confirmed a zone-scoped `Zone / DNS / Edit` token is active. Its permission is zone-wide, not record-only.
- Approve the isolated frontend origin and build configuration before changing Amplify. After deployment, check the exact HTTPS certificate, WSS, credentialed CORS, host-only cookie and reconnection behavior; no live check has been performed.

### Account readiness checks (read-only)

In AWS CloudShell for the intended account, use **Actions > Upload file** to upload the reviewed `scripts/cloudshell_readiness.py` from this workspace to the CloudShell home directory, then run:

```bash
cd ~
aws --version
python3 cloudshell_readiness.py
```

Enter the expected 12-digit account ID at the prompt. The script aborts before inventory or billing checks if STS reports a different account. Optionally enter the exact intended SES identity or domain to check its status without printing its name; an unmatched email may still be covered by a verified domain, which must be checked separately. It uses read-only API operations, reports counts rather than infrastructure IDs or email addresses, ignores configured endpoint overrides and does not print credentials, secret values or raw CLI errors. It queries Ohio resources and SES, account-wide S3 bucket counts, and billing/price-list endpoints in `us-east-1`. It does not enumerate every service or every region; the credits query is limited to the API's 364-day lookback, so check the Billing console for any additional credit details. It checks matching $15 monthly USD cost budgets, their notifications and SNS subscription states; direct budget-email confirmation is not exposed by that API. The pricing catalog results require manual review of units, tiers, the actual SES plan, SSR and missing meters; unreturned, truncated or denied checks are reported as NOT VERIFIED and cause a nonzero exit.

Read-only access may be denied by account permissions or organization policies. Do not change permissions, account plan or existing lab resources just to run these checks without separate owner approval. Subscription status does not prove that the SNS topic policy permits Budget notifications or that an alert was delivered; check both separately. Do not post unredacted account information publicly. AWS Budget alerts are not spending caps.

### Authorized next-phase owner actions

These actions require separate owner approval. They do not authorize resource creation, DNS changes or credential rotation by this repository.

1. **GitHub push protection:** In repository Settings > Code security and analysis, enable push protection and secret scanning if available. Review blocked pushes and secret alerts, confirm branch coverage and record the settings in the incident record. Do not bypass a finding.
2. **Security incident:** Inventory all GitHub, AWS, database, SES, SMTP, Cloudflare and application credentials without exposing values. Establish which credentials are affected, then separately authorize and execute a controlled rotation and GitHub Support PR-ref cleanup. Preserve the incident OPEN until remediation is independently confirmed.
3. **SES sender:** The owner confirmed the domain and DKIM are verified. Confirm current sandbox status and quotas; request production access separately only if unverified recipients must be supported.
4. **SES runtime credentials:** After authorization, store the existing dedicated SMTP username/password in the development Secrets Manager app secret. Use the regional SMTP endpoint, port 587, STARTTLS and the verified `EMAIL_FROM`.
5. **Cloudflare DNS:** After phase 1, create a separate development-only DNS-only `A` record for `dev-api.unissential.org` using the actual instance IP. Store the existing zone-scoped token in the external Cloudflare secret. Do not modify an existing record.
6. **Runtime secret bundle:** After authorization create only the three development Secrets Manager secrets named in this document. Generate a new database password, JWT secret and PostgreSQL CA/server credentials; reuse the already configured dedicated SMTP credentials and Cloudflare token. Never put secret values in parameters, shell history, repository files or build arguments.
7. **Budget reconciliation:** Reconcile the account's current plan/credits, individual credit expiration and the existing $15 budget scope in the AWS console. Confirm email subscribers and SNS/alert delivery. Treat $10.23, $11.37 and $24.53 as historical estimates, not the final account bill.
8. **AWS provisioning approval:** Before provisioning, identify an immutable deployment commit, intended account and region, EC2 capacity quota, the exact development frontend origin, the Cloudflare record/zone IDs and the completed SES state. Authorize the first CloudFormation change set separately. Review IAM, ingress, S3, secrets, schedule and budget outputs before applying anything.

## Secret setup

Create these three **new development-only** secrets in the stack's region before stack creation; do not reuse or rotate production credentials:

1. `unissential/day031/<stack-name>/app`: JSON keys `DB_USER` (`unissential`), `DB_PASSWORD` (new random password), `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM`, `DB_CA_CERT`, `DB_SERVER_CERT`, and `DB_SERVER_KEY` (PEM strings with JSON-escaped newlines).
2. `unissential/day031/<stack-name>/jwt`: JSON key `JWT_SECRET` (random, at least 32 characters).
3. `unissential/day031/<stack-name>/cloudflare`: JSON key `api_token` (zone-scoped DNS edit token).

Use the Secrets Manager console or another approved secure secret-entry path; never pass secret values as CloudFormation parameters, shell arguments, or repository files. The owner has already configured a dedicated SES SMTP identity. After authorization, securely enter its existing SMTP username/password in the app secret; SES sending is not granted to the EC2 role. The app secret is incomplete until those values are supplied. The local DPAPI-protected Cloudflare token is not automatically transferred to AWS.

Issue a server certificate for DNS SAN `postgres` from a private development CA. Keep the CA signing key offline and separate from the instance; store only the CA certificate, server certificate and server key in the app secret. Restrict secret access, audit it, and never commit keys. For an owner-approved renewal, first take and verify a backup, issue a replacement with the same SAN, and update the secret securely. If replacing the CA, first verify client support for a CA bundle and stage overlapping trust; do not remove the old trust until all connections have moved. Schedule a controlled restart, verify TLS, migrations, backup and application readiness, and retain a tested rollback secret version. This is a procedure, not a performed rotation.

## Owner provisioning sequence (not executed)

1. Review and approve the two-phase implementation and an immutable commit containing it. Verify the AWS account, quota, budget, prerequisites, SSM access and current prices.
2. Confirm the intended AWS account, Ohio AZ and EC2 quota, budget alerts, SES restrictions and an isolated same-site frontend origin. Obtain separate approval for provisioning, secret entry, DNS creation and the development deployment. Reconcile plan/credit restrictions and actual pricing.
3. Create the three development-only secrets using secure entry, then review the first CloudFormation change set. Provision only the reviewed first phase. Wait for EC2 checks and obtain the actual running instance's public IPv4; stack completion alone does not establish bootstrap success.
4. In Cloudflare, confirm the target name does not exist, then add a DNS-only `A` record named `dev-api` for that actual IPv4. Obtain its record ID. If the record already exists or the IP changes, stop and investigate rather than changing another record.
5. Apply the finalized phase. The existing SSM association runs the record validator, readiness checks and service startup against the same instance; only then does CloudFormation enable the existing disabled Scheduler resources. Confirm SNS subscription and inspect bootstrap logs via CloudWatch or Session Manager; never open SSH or database ingress.
6. Confirm the dedicated A record, HTTPS and `/api/ready`, then configure only the approved isolated development frontend. Verify image upload, permitted SES delivery, backup/checksum and isolated restore. Exercise graceful stop/start, DNS refresh and WebSocket reconnection; review IAM/firewall isolation and monitor charges.

For Day 035, all commands below are **owner-run only after separate authorization**. Run from a clean checkout of the approved immutable commit in PowerShell:

```powershell
git status --short
git rev-parse HEAD
aws sts get-caller-identity --query Account --output text
# Stop if the working tree is not approved or the account is not the intended account.
$template = (Resolve-Path .\infra\aws\day031-development\template.yaml).Path
aws cloudformation validate-template --region us-east-2 --template-body "file://$template"
```

Enter public identifiers and configuration only; never put credentials in these variables or command lines. Enter secrets separately in Secrets Manager as described above.

Set `ami` to a concrete AL2023 AMD64 AMI ID obtained from an owner-approved EC2 image lookup in `us-east-2`; do not use a mutable SSM parameter or a placeholder.

```powershell
$stack = 'unissential-day031-development'
$commit = 'REPLACE_WITH_APPROVED_40_CHARACTER_COMMIT'
$zone = 'REPLACE_WITH_VERIFIED_ZONE_ID'
$origin = 'https://REPLACE_WITH_ISOLATED_SAME_SITE_FRONTEND'
$alertEmail = 'REPLACE_WITH_ALERT_EMAIL'
$ami = 'REPLACE_WITH_CONCRETE_AL2023_AMD64_AMI_ID'
$parameters = @(
  'DeploymentPhase=bootstrap',
  'CloudflareRecordId=',
  "CloudflareZoneId=$zone",
  "ClientOrigin=$origin",
  "AppSecretName=unissential/day031/$stack/app",
  "JwtSecretName=unissential/day031/$stack/jwt",
  "CloudflareSecretName=unissential/day031/$stack/cloudflare",
  "ImageAmi=$ami",
  "RepositoryCommit=$commit",
  "NotificationEmail=$alertEmail"
)
aws cloudformation deploy --region us-east-2 --stack-name $stack `
  --template-file .\infra\aws\day031-development\template.yaml `
  --capabilities CAPABILITY_IAM --parameter-overrides $parameters --no-execute-changeset
```

In CloudFormation, review and execute the proposed phase 1 change set only after approval. Confirm successful completion and SNS subscription. Obtain the actual IP without accessing any other instance:

```powershell
$instanceId = aws cloudformation describe-stacks --region us-east-2 --stack-name $stack --query "Stacks[0].Outputs[?OutputKey=='InstanceId'].OutputValue | [0]" --output text
# Stop if the command failed or $instanceId is not the intended development instance.
aws ec2 describe-instances --region us-east-2 --instance-ids $instanceId --query "Reservations[0].Instances[0].[State.Name,PublicIpAddress]" --output text
```

Stop if the instance is not running or has no public IPv4. Create only the new `dev-api.unissential.org` A record with that address and DNS-only status. Use the local Cloudflare helper's read-only `Verify` action to identify its record ID.

```powershell
$recordId = 'REPLACE_WITH_DEDICATED_RECORD_ID'
aws cloudformation deploy --region us-east-2 --stack-name $stack `
  --template-file .\infra\aws\day031-development\template.yaml `
  --capabilities CAPABILITY_IAM `
  --parameter-overrides 'DeploymentPhase=finalized' "CloudflareRecordId=$recordId" `
  --no-execute-changeset
```

Review the phase 2 change set: stop if the EC2 instance, its network interface, or persistent volume would be replaced. Confirm only the phase association command and the two existing Scheduler resources' `State` change; execute only after approval. Verify the same instance ID, SSM association success, schedule status, `/api/ready`, HTTPS, WSS, and DNS behavior after a stop/start. The output IP is a stack-operation snapshot; query EC2 again after a restart.

To return to bootstrap, take and verify a database backup first, then review and execute the following change set. It disables the existing schedules and runs the same phase association to stop/disable application and DNS services without deleting the database directory, EBS volume or record identity:

```powershell
aws cloudformation deploy --region us-east-2 --stack-name $stack `
  --template-file .\infra\aws\day031-development\template.yaml `
  --capabilities CAPABILITY_IAM `
  --parameter-overrides 'DeploymentPhase=bootstrap' 'CloudflareRecordId=' `
  --no-execute-changeset
```

For a failed or interrupted update, inspect CloudFormation and association status first; do not assume cleanup succeeded. Verify schedules are absent and both services disabled through SSM before retrying. Do not delete the stack or its retained EBS volume as a rollback shortcut. A subsequent finalization requires the record to match the instance's current IP. Automatic stack rollback, live IAM isolation, DNS propagation and certificate issuance remain unverified until separately authorized AWS testing.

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

These are component observations, not combined host-memory peaks or EC2 capacity measurements. IAM isolation remains **MOCK-TESTED**.

### Verified constrained-host capacity

An isolated Ubuntu 24.04 Multipass VM with exactly 2 vCPUs and 1.9 GiB usable RAM completed the synthetic capacity harness once. After testing, the guest reported 504 MiB used and 1.398 GiB available. All six historical migrations passed. Migration cgroup peak memory was 148.5 MiB; backup/recovery peak was 6.37 MiB. The paced workload completed 200 requests at concurrency eight with 10 authenticated Socket.IO connections, zero errors and 15.32 ms p95 latency. The post-restart workload completed 200 requests with the same concurrency and sockets, zero errors and 9.59 ms p95 latency. The peak sampled container aggregate was 216.8 MiB. No container or cgroup OOM event was recorded. Container stop/start recovery passed. Two brief CPU periods were throttled after restart.

**Constrained-host capacity: PASS.**
**`t3.small` suitability: PASS for the documented synthetic development workload.**
**Actual EC2 performance: NOT VERIFIED.** This VM result does not establish live EC2 CPU-credit, network, disk or IAM behavior.

The dedicated VM is stopped and preserved. The existing Docker containers, volumes and PostgreSQL databases were not deleted or restored. The synthetic capacity containers and data remain isolated and disposable only under an owner-approved cleanup process.

### Open security incident

The external incident remains **OPEN**. The owner should verify GitHub push protection and alerts; inventory affected deployment credentials and dependent systems without publishing values; separately authorize any required rotations; work with GitHub Support on historical PR refs #1–#4; and assess historical local and synced copies without modifying them under this task. Do not close the incident until the owner confirms remediation.

Run pinned Gitleaks 8.28.0 against **all modified and new candidate files**, not only this directory, in a sanitized staging copy or other scan mode that includes untracked files. Verify the release checksum and redact findings; do not copy credentials or unrelated files.

CloudFormation was checked offline with `cfn-lint`; no AWS template validation, provisioning, deployment, DNS change, or production workflow activation is performed here. Native and isolated container PostgreSQL TLS, Prisma migration and synthetic backup/restore tests passed, but they do not prove live AWS isolation or EC2 performance.

See [COSTS.md](./COSTS.md) for assumptions, three runtime scenarios, and continuing stopped-state charges.
