# Day 030 single-node deployment candidate

This is an unprovisioned, reviewable AWS architecture for the existing classic
Amplify Hosting SSR frontend and the Express/Socket.IO backend. It is not a
deployment approval or a claim that the current AWS account is ready.

## Architecture

- Amplify Hosting builds the Next.js frontend; EC2 runs the Express API,
  Socket.IO and PostgreSQL 16. PostgreSQL has no host-published port and is
  reachable only on a private Docker network.
- The implemented Option A uses a single `t3.medium` x86_64 EC2 instance and
  `linux/amd64` images. The instance type and container architecture are
  checked before image publication and again when each ECR image is pulled by
  digest. Its encrypted 30-GiB gp3 data volume holds Docker state and the
  persistent PostgreSQL volume; a separate encrypted 20-GiB root volume holds
  the operating system.
- Caddy terminates HTTPS, renews certificates, and proxies HTTP/WebSocket
  traffic. No ALB or NAT gateway is included. Only TCP 80/443 is public; SSH
  and PostgreSQL ports are closed. Use Systems Manager for administration.
- S3 image objects are private, block public access, require TLS, and use
  server-side encryption. PostgreSQL backups are separate S3 objects with
  SSE-S3, versioning, a 35-day compliance Object Lock minimum, and 35-day
  lifecycle expiry. The instance can write backups but cannot read or delete
  them.
- Secrets Manager generates the database password and JWT signing secret.
  The instance fetches these at startup; runtime secret files are mode-limited
  on encrypted EBS and mounted read-only into the relevant containers.
- SES domain identity and DKIM are managed in `us-east-2`. The app uses the
  SES API and its instance role, not SMTP credentials. CloudWatch Logs retain
  container logs for 30 days. EC2 status and CPU alarms send alarm and recovery
  notifications to a required, existing SNS topic with a confirmed subscriber.
- The future GitHub Actions deployment workflow is preserved at
  `workflow-template/deploy-aws.yml`, outside `.github/workflows`. It is
  intentionally inactive: GitHub Actions cannot discover or execute it from
  this infrastructure directory. No active workflow assumes its AWS role or
  invokes its deployment scripts.

This is intentionally single-AZ and single-instance. It has no automatic
failover, no zero-downtime migration guarantee, and no replacement for a tested
recovery plan. If availability requirements demand managed failover, use the
RDS/Fargate options in the cost comparison instead; they cost materially more.

## Amplify build requirements

The root `.nvmrc` pins Node.js `24.24.0`. Amplify must provide
`NEXT_PUBLIC_API_URL` (for example `https://api.example.com/api`) and
`NEXT_PUBLIC_APP_URL` (the exact HTTPS Amplify origin). Both values are public
build settings, not secrets. The build intentionally fails if either value is
missing, if lint/type checks fail, or if expected `.next` SSR artifacts are
absent.

The existing application is the classic Amplify Hosting `WEB_COMPUTE` app.
AWS's [classic Hosting SSR support documentation](https://docs.aws.amazon.com/amplify/hosting/userguide/ssr-amplify-support.html)
documents Next.js SSR through version 15.
The isolated candidate therefore pins `next` and `eslint-config-next` to
`15.5.31`, the patched Next.js 15 maintenance release, and overrides only
Next.js's nested PostCSS dependency to `8.5.35`. The override must remain
covered by build, regression, audit and Docker checks. It is not a migration
to the newer Amplify Gen 3 service.

## Cost comparison (USD, gross monthly list prices)

This is a reproducible list-price estimate, not an account quote. Rates were
checked against AWS's public us-east-2 Price List and service pricing pages;
no AWS credentials, account usage, credits, free-tier eligibility, or
discounted commitments were used. All compute runs 730 hours/month. The
workload is 10 GiB of S3 images, 5,000 image PUTs, 100,000 image GETs, 10 GiB
of image downloads, 10 GiB of application egress, 10,000 SES Essentials
messages averaging 50 KiB, 2 GiB of CloudWatch log ingestion and 2 GiB-month
of retained logs, two CloudWatch alarms, two Secrets Manager secrets plus
1,000 API calls, 1 GiB of private ECR images, and a 1 GiB release bundle.

Amplify options use the existing classic usage-priced SSR model: 90 standard
build minutes, 1 GiB stored, 10 GiB served, 100,000 SSR requests, and 4.17
GB-hours of SSR compute. The estimate applies published unit rates to all
usage rather than subtracting any included allowances. Verify the existing
account's legacy plan and metering before relying on this figure; the newer
Amplify plan is separate.

| Monthly component                 | A. Amplify + EC2 app/DB (implemented) | B. Amplify + EC2 + private RDS (modeled ARM64 app) |                  C. Amplify + Fargate + private RDS (modeled) | D. EC2 Next.js/app/DB (modeled ARM64 app) |
| --------------------------------- | ------------------------------------: | -------------------------------------------------: | ------------------------------------------------------------: | ----------------------------------------: |
| Compute                           |                  $30.37 (`t3.medium`) |              $35.62 (`t4g.small` + `db.t4g.small`) | $41.38 (two 0.25-vCPU/0.5-GiB Fargate tasks + `db.t4g.small`) |                      $49.06 (`t4g.large`) |
| Persistent disk/database storage  |                    $4.00 (50 GiB gp3) |                $3.90 (20 GiB EC2 gp3 + 20 GiB RDS) |                                            $2.30 (20 GiB RDS) |                        $2.40 (30 GiB gp3) |
| Database backup storage           |       $0.81 (35 daily 1-GiB S3 dumps) |                $0.00 (20 GiB RDS backup allowance) |                           $0.00 (20 GiB RDS backup allowance) |           $0.81 (35 daily 1-GiB S3 dumps) |
| Public IPv4                       |                           $3.65 (one) |                                        $3.65 (one) |                  $10.95 (two ALB addresses + one NAT address) |                               $3.65 (one) |
| Application Load Balancer         |                                 $0.00 |                                              $0.00 |                               $22.27 (one ALB, 1 LCU average) |                                     $0.00 |
| NAT gateway                       |                                 $0.00 |                                              $0.00 |                        $33.08 (one gateway + 5 GiB processed) |                                     $0.00 |
| Amplify classic SSR               |                                 $3.29 |                                              $3.29 |                                                         $3.29 |                                     $0.00 |
| S3 image storage and requests     |                                 $0.30 |                                              $0.30 |                                                         $0.30 |                                     $0.30 |
| S3 image-download transfer        |                        $0.90 (10 GiB) |                                     $0.90 (10 GiB) |                                                $0.90 (10 GiB) |                            $0.90 (10 GiB) |
| Application internet egress       |                        $0.90 (10 GiB) |                                     $0.90 (10 GiB) |                                                $0.90 (10 GiB) |                    $0.90 (10 GiB web/API) |
| SES email and message data        |                                 $1.66 |                                              $1.66 |                                                         $1.66 |                                     $1.66 |
| Secrets Manager                   |                                 $0.81 |                                              $0.81 |                                                         $0.81 |                                     $0.81 |
| CloudWatch logs                   |                                 $1.06 |                                              $1.06 |                                                         $1.06 |                                     $1.06 |
| CloudWatch alarms                 |                           $0.20 (two) |                                        $0.20 (two) |                                                   $0.20 (two) |                               $0.20 (two) |
| ECR and release-bundle storage    |                                 $0.12 |                                              $0.12 |                                                         $0.12 |                                     $0.12 |
| **Estimated monthly gross total** |                            **$48.05** |                                         **$52.40** |                                                   **$119.20** |                                **$61.85** |

Pricing formulas include: gp3 at $0.08/GiB-month; EC2 and RDS rates of
$0.0416/hour for `t3.medium`, $0.0168/hour for `t4g.small`, $0.0672/hour for
`t4g.large`, and $0.032/hour for `db.t4g.small`; RDS gp3 at $0.115/GiB-month;
Fargate at $0.04048/vCPU-hour plus $0.004445/GiB-hour; ALB at $0.0225/hour
plus $0.008/LCU-hour; NAT at $0.045/hour plus $0.045/GiB processed; and public
IPv4 at $0.005/address-hour. S3 Standard is $0.023/GiB-month, $0.005/1,000
PUTs, and $0.0004/1,000 GETs. Internet egress is budgeted at $0.09/GiB without
subtracting general data-transfer allowances. SES Essentials is $0.16/1,000
messages plus $0.12/GiB of message data. Secrets Manager is $0.40/secret-month
and $0.05/10,000 API calls. CloudWatch uses $0.50/GiB ingested, $0.03/GiB-month
stored, and $0.10/alarm-month. Private ECR storage is $0.10/GiB-month.

RDS backup storage is costed at zero only while the region's retained backups
remain within the standard allowance equal to active RDS allocated storage;
this is not AWS Free Tier eligibility. Excess backup storage is billable.
Options B and C assume 20 GiB of allocated RDS storage and no more than 20 GiB
of retained backups. Options A and D assume database dumps remain 1 GiB each;
backup cost scales with actual database size and retention. A 5-GiB daily dump
retained for 35 days would use 175 GiB and cost about $4.03/month. A 30-GiB
database could use about 1,050 GiB ($24.15/month) for 35 full dumps.

Option C includes a two-AZ ALB and a single NAT gateway with single-AZ RDS to
avoid implying high availability. Adding a second NAT gateway and public IPv4
address adds about $36.50/month before additional data processing.

Only Option A is implemented and architecture-matched. Options B, C, and D are
cost models, not deployment-ready configurations. B's `t4g.small` application
host and D's `t4g.large` host are ARM64, while the verified application images
are amd64; they must not be used without a separately tested ARM64 build.
Compatible x86 alternatives include a `t3.small` application host for B and a
`t3.large` host for D; their prices are not represented by the ARM-based
compute figures above and must be recalculated. Option C also needs an explicit
task architecture and a separately reviewed ECS/Fargate deployment design.

The ECR lifecycle rule retains 20 immutable images, normally ten backend and
migrator pairs. The intended rollback window is the running release plus the
nine most recent completed release pairs. Failed or abandoned publication
attempts also consume image slots, so this is not a guarantee that every
previously deployed release remains available indefinitely. Before applying
the stack policy, an owner must use ECR lifecycle preview to confirm the
running and required rollback digests are not selected for expiration; adjust
the policy before deployment if they are. The workflow never deletes or
overwrites ECR images.

SNS notification delivery is not included in the monthly table because its
cost depends on the topic's subscription protocols and alarm volume. Include
the selected delivery method in the account-specific estimate.

**The $15/month target is not met.** A is the lowest-cost option modeled at
**$48.05/month gross** ($33.05 above target), before taxes, domain/Cloudflare,
support, and unmodeled usage. It is intentionally single-instance/single-AZ
and carries more recovery and operational risk than private RDS. Gross list
prices are shown before credits and without assuming free-tier or included
usage deductions; actual billing must be confirmed in the AWS Pricing
Calculator for the account and selected region.

### Price references

- [Amazon EC2 pricing](https://aws.amazon.com/ec2/pricing/on-demand/) and
  [us-east-2 Price List](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/us-east-2/index.json)
- [Amazon EBS pricing](https://aws.amazon.com/ebs/pricing/)
- [Amazon VPC public IPv4 pricing](https://aws.amazon.com/vpc/pricing/)
- [Amazon RDS for PostgreSQL pricing](https://aws.amazon.com/rds/postgresql/pricing/) and
  [us-east-2 Price List](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/us-east-2/index.json)
- [AWS Fargate pricing](https://aws.amazon.com/fargate/pricing/)
- [Elastic Load Balancing pricing](https://aws.amazon.com/elasticloadbalancing/pricing/)
- [Amazon S3 pricing](https://aws.amazon.com/s3/pricing/) and
  [us-east-2 Price List](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/us-east-2/index.json)
- [Amazon CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/)
- [AWS Secrets Manager pricing](https://aws.amazon.com/secrets-manager/pricing/)
- [Amazon SES pricing](https://aws.amazon.com/ses/pricing/)
- [Amazon ECR pricing](https://aws.amazon.com/ecr/pricing/)
- [AWS Amplify Hosting pricing](https://aws.amazon.com/amplify/amplifyhosting/)
- [AWS Data Transfer pricing](https://aws.amazon.com/ec2/pricing/on-demand/#Data_Transfer)

## Deployment activation gate

The AWS deployment workflow is intentionally inactive and is stored at
`infra/aws/archived/single-node-candidate/workflow-template/deploy-aws.yml`, outside
`.github/workflows`. GitHub Actions only executes workflow files placed in
`.github/workflows`; no active workflow calls this template or its deployment
scripts. Activating it requires separate explicit owner approval to move it
into the executable workflow directory. Do not activate it as part of this
candidate.

Before requesting that separate approval, verify all of the following:

- GitHub's `production` environment is protected, deployment branches are
  restricted to `main`, and required reviewers authorize every deployment.
- The AWS OIDC role trust is least-privilege and scoped to this repository's
  `production` environment subject.
- The infrastructure and its budget are explicitly approved.
- SNS alarm notifications are configured and have a confirmed subscription.
- ECR lifecycle preview protects the active release and required rollback
  images.
- External credential security remediation is complete and verified.

## Owner prerequisites before any deployment

1. Confirm this architecture is acceptable despite its single-instance failure
   domain and the estimated gross cost above $15/month. Reprice the selected
   region, actual workload, legacy Amplify eligibility, DNS and backups in the
   AWS Pricing Calculator.
2. Obtain authorized read-only evidence for the remaining account/region
   checks. Keep the recorded SCP denials; do not retry denied regions or bypass
   policy.
3. Confirm the GitHub OIDC provider exists and matches the stack's
   environment-scoped trust for `repo:<owner>/<repository>:environment:production`.
   In GitHub, open **Settings → Environments → production** (create it if
   needed), restrict deployment branches to the selected `main` branch, and
   configure required reviewers. Where available, prevent self-review and
   disable administrator bypass. These settings require owner authentication
   and are not changed by this repository.
4. Create an SNS topic in the deployment region, subscribe the owner-operated
   notification endpoint, confirm the subscription, and add a topic policy
   allowing `cloudwatch.amazonaws.com` to publish to that topic conditioned on
   its owning account's `aws:SourceAccount`. Pass its ARN as
   `AlarmNotificationTopicArn` when reviewing a future CloudFormation change
   set. The alarms notify on alarm and recovery transitions; the inactive
   workflow template checks that the topic exists and has a confirmed
   subscription if it is separately approved and activated.
   The required policy statement is:

   ```json
   {
     "Effect": "Allow",
     "Principal": { "Service": "cloudwatch.amazonaws.com" },
     "Action": "sns:Publish",
     "Resource": "<alarm-topic-arn>",
     "Condition": { "StringEquals": { "aws:SourceAccount": "<12-digit-account-id>" } }
   }
   ```

5. Set the `production` environment variables
   `AWS_REGION`, `AWS_DEPLOY_ROLE_ARN`, `ECR_REPOSITORY_URI`,
   `RELEASE_BUCKET_NAME`, `APP_INSTANCE_ID`, and
   `ALARM_NOTIFICATION_TOPIC_ARN`. The SNS topic must be in `AWS_REGION` and
   have at least one confirmed subscription. The inactive template reads topic
   attributes/subscriptions and fails closed if the topic is absent or has no
   confirmed subscriber. No static AWS credentials are used.
6. Configure Amplify's public build variables, verify its current SSR plan,
   and confirm the production branch/build settings. No live Amplify build has
   been run by this work.
7. Add the stack's API A record to Cloudflare and use Full (strict) TLS mode.
   Publish the three SES DKIM CNAMEs from CloudFormation outputs, then configure
   SPF/DMARC and request SES production sending access if needed.
8. Design an owner-authenticated backup-read role, restore approval, and tested
   recovery runbook. The app role cannot read/delete backups; never expose
   database or JWT secret values.
9. Review CloudFormation change sets and the exact stack IAM diff before
   provisioning. Nothing in this package creates AWS resources until an owner
   explicitly deploys it.

## Deployment and recovery

If separately approved and activated, the workflow template is manual-only,
guards deployments to `main`, uses `contents: read` plus `id-token: write`,
and serializes production runs. The branch guard does not replace GitHub's
`production` environment restrictions or required reviewer authorization.
The template runs frontend/backend checks, audits, pinned Gitleaks, disposable
CI PostgreSQL migrations/tests, Docker builds, architecture preflight,
confirmed-SNS-subscription verification, and ECR critical/high scan gates
before sending a Systems Manager command to the configured instance. It
reuses only verified immutable images and deploys by digest.

Every database migration must be expand/contract and backward compatible with
the previous application image. The migration image applies only forward
Prisma migrations; the deploy script never invokes `migrate reset` or `db
push`. A failed application health check restores the previous application
image by its recorded digest, not the database schema. For a manual rollback, use
`runtime/rollback.sh <full-sha>` through an owner-approved SSM session and
confirm the exact SHA interactively.

Daily backups run at 02:15 UTC. To test a backup without touching the
application instance or production database, run
`operator/restore-drill.sh postgres/<backup-name>.dump` from an
owner-authenticated, encrypted workstation with AWS CLI and Docker. Use a
separately approved read-only role limited to `s3:GetObject` under the backup
bucket's `postgres/` prefix; do not use the application instance role or save
the dump in OneDrive. The script verifies the SHA-256 sidecar, restores into a
network-isolated disposable PostgreSQL container, checks Prisma migration
metadata, and removes only its own container and temporary files. A real
production restore requires a separate maintenance window, reviewed target,
owner approval and a verified pre-restore backup.

A local disposable PostgreSQL 16 rehearsal passed custom-format backup,
SHA-256 verification, restore into a new database, and confirmation of all
six Prisma migration records. The operator script passed end-to-end on Windows
Git Bash using a synthetic AWS CLI mock and a dump from a newly migrated
disposable PostgreSQL 16 database; no AWS call or real backup was used. AWS
S3 transfer, Object Lock behavior, the owner-authenticated restore role, and
a live recovery remain unverified.
