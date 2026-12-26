# Day 023 AWS provisioning approval

Status: preparation only. No AWS resources have been created, no CloudFormation
change set has been submitted, and no local database has been touched.

## Evidence status

The user confirms these CloudShell results; they are not being repeated:

- Final RDS template SHA-256:
  `2C6AEB656D0256D3B67C480DD284D2746E3E8DD776AB670A9B2DE79AFDADC39A`;
  AWS CloudFormation validation passed for those bytes.
- Ohio AWS Pricing API: PostgreSQL `db.t4g.micro` Single-AZ is `$0.016/hour`;
  gp3 is `$0.115/GiB-month`.
- Verified existing NAT public subnet: `subnet-0b3fa229e066c6e4d` in
  `us-east-2a`.
- CIDRs `172.31.48.0/24`, `172.31.49.0/24`, and `172.31.50.0/24` are
  confirmed non-overlapping.
- Earlier identity, inventory, VPC DNS, routes/IGW, and PostgreSQL 16.16
  compatibility checks remain confirmed.

The validated templates are unchanged. A local source-only migration archive
was created and verified against the three checked-in migration hashes:

- Local file:
  `%LOCALAPPDATA%\Unissential\day023\unissential-day023-migrations.tar.gz`
- SHA-256:
  `5319CD387C2B31968B8477196149D9F6700CAF55D1AA1210E46D2003CB735C90`
- Contains only `package.json`, `package-lock.json`, Prisma schema and
  migrations; excludes `.env`, `.npmrc`, `node_modules`, and `.git`.
- All three archived migration SQL checksums match the expected values below.

## Proposed scope

- Account: `528335051001`
- Region: `us-east-2`
- Existing VPC: `vpc-0d4f95dc56ec9002d`
- Existing inventory supplied for this review: three public subnets, no private
  subnets, and no RDS instances.
- Create two private database subnets: `172.31.48.0/24` in `us-east-2a` and
  `172.31.49.0/24` in `us-east-2b`.
- Create one private route table with only the implicit VPC-local route for
  those database subnets. Do not change existing VPC routes, public subnets,
  internet gateways, or VPC attributes.
- Create dedicated backend and database security groups. PostgreSQL ingress
  is only from the backend group and, when temporarily enabled, the migration
  group. No public database address or CIDR-based PostgreSQL ingress.
- Create PostgreSQL `16.16`, `db.t4g.micro`, Single-AZ, 20 GiB initial gp3
  storage with autoscaling capped at 100 GiB, encrypted, with seven-day
  automated backups, TLS enforced by `rds.force_ssl`, managed master
  credentials, deletion protection, and snapshot retention policies.
- Use separate admin, migration, and application database identities. The
  application login is created after migration with CRUD access only to
  application tables; it receives no DDL privileges and no access to
  `_prisma_migrations`.
- No local application data transfer or backend deployment is part of this
  approval.

Templates:

- [`networking.yaml`](./networking.yaml)
- [`rds.yaml`](./rds.yaml)

The temporary CloudShell access path is off by default. Enabling it creates a
third, dedicated private migration subnet (`172.31.50.0/24`), one temporary
NAT gateway and Elastic IP in an existing public subnet, a one-AZ Secrets
Manager interface endpoint, and a migration-only security group. The route
allows outbound HTTPS through NAT; the migration security group has no inbound
rules and can reach PostgreSQL only through the database security group. Turn
this path off and delete the CloudShell VPC environment immediately after
migration verification.

### NAT assessment

The current path does **not** make either RDS or CloudShell publicly
reachable: CloudShell is attached to a private subnet with no public IP,
security groups have no inbound rules, RDS is `PubliclyAccessible=false`, and
the NAT gateway only permits response traffic for connections initiated
outbound. The migration security group does permit temporary TCP 443 egress
to `0.0.0.0/0` so CloudShell can fetch the pinned source/dependencies. This is
the simplest one-window procedure; delete the NAT, EIP, endpoint, and
migration rules immediately afterward.

NAT can be avoided, but not without a different artifact path: stage a
Linux-compatible migration bundle (including Node/Prisma dependencies, the
PostgreSQL client, and RDS CA bundle) from a normal CloudShell session into a
private, temporary S3 bucket; attach a free S3 gateway endpoint to the
migration route table; then download the bundle from a CloudShell VPC session.
The VPC session would use the private Secrets Manager endpoint and direct
private RDS connectivity, with no NAT or inbound public access. CloudShell
VPC sessions have ephemeral storage and do not support the console upload /
download buttons, so this adds a bucket, endpoint policy, artifact packaging,
hash verification, upload/download, and cleanup steps. For one migration, the
current short-lived NAT path is simpler; the no-NAT S3 path is an option if
outbound internet egress is not acceptable.

The three proposed CIDRs and public NAT subnet ID are now confirmed. The
networking template must still be applied with
`EnableTemporaryMigrationAccess=false` for initial provisioning. Do not
enable migration networking until the database stack is available and the
separate migration-window approval is in effect.

## Ohio cost estimate (730 hours/month; no free-tier assumption)

The user supplied the current Ohio AWS Pricing API results for the RDS
instance and gp3 storage. Secret, temporary-network, and temporary S3 charges
remain usage-based as noted.

| Component | Rate / calculation | Status | Monthly cost |
|---|---:|---|---:|
| RDS PostgreSQL `db.t4g.micro`, Single-AZ | $0.016/hour Ã— 730 | User-confirmed Ohio AWS Pricing API result | **$11.68** |
| gp3 at initial 20 GiB | $0.115/GiB-month Ã— 20 | User-confirmed Ohio AWS Pricing API result | **$2.30** |
| gp3 at autoscale ceiling 100 GiB | $0.115/GiB-month Ã— 100 | Same confirmed rate; billed only if storage expands | **up to $11.50** |
| RDS-managed admin secret | $0.40/secret-month | AWS Secrets Manager published rate | $0.40 |
| Migration secret | $0.40/secret-month | AWS Secrets Manager published rate; retained after setting migration role `NOLOGIN` | $0.40 |
| Application credential secret | $0.40/secret-month | AWS Secrets Manager published rate; created separately after migrations | $0.40 |
| Automated backup storage | Included allowance generally up to provisioned DB storage; overage depends on backup footprint | Usage-dependent; not exactly estimable before data changes | $0 initially expected; overage extra |
| **Persistent total at 20 GiB** | $11.68 + $2.30 + $1.20 | **Confirmed RDS rates plus three secrets** | **$15.18/month** |
| **Persistent total at 100 GiB** | $11.68 + $11.50 + $1.20 | **Confirmed RDS rates plus three secrets** | **$24.38/month** |
| Temporary NAT gateway | $0.045/hour + $0.045/GB processed | AWS VPC pricing states Ohio rate | $32.85/month + processing if left for 730 hours |
| NAT Elastic IP | $0.005/hour | AWS public IPv4 rate | $3.65/month if left for 730 hours |
| Secrets Manager interface endpoint (one AZ) | $0.01/endpoint ENI-hour + $0.01/GB | AWS PrivateLink published rate; data processing extra | $7.30/month + processing if left for 730 hours |
| **Temporary network path** | ($0.045 + $0.005 + $0.01)/hour | Hourly rates above; excludes data | **~$0.24 for 4 hours**, plus NAT/interface processing and internet data transfer |
| Temporary private S3 migration bundle | One small object retained for a few hours; encrypted and public access blocked | No fixed monthly charge; usage/request billed by S3 | Expected negligible (under $0.01 for a bundle under 100 MiB held four hours); not included in recurring total |

Other variable charges: RDS T4g CPU surplus credits ($0.075/vCPU-hour when applicable), RDS backup overage/manual snapshots, internet transfer, Secrets Manager API calls ($0.05 per 10,000 calls), and endpoint/NAT processing. The CloudShell VPC environment itself has no additional compute charge. Storage growth from 20 to 100 GiB adds $9.20/month at the confirmed Ohio rate. The `db.t4g.micro` has 1 GiB RAM, is Single-AZ, and is suitable only as a small development instance.

Price sources:

- [Amazon RDS for PostgreSQL pricing](https://aws.amazon.com/rds/postgresql/pricing/)
- [AWS Secrets Manager pricing](https://aws.amazon.com/secrets-manager/pricing/)
- [Amazon VPC pricing](https://aws.amazon.com/vpc/pricing/)
- [AWS PrivateLink pricing](https://aws.amazon.com/privatelink/pricing/)
- [AWS CloudShell in a VPC](https://docs.aws.amazon.com/cloudshell/latest/userguide/using-cshell-in-vpc.html)
- [S3 gateway endpoint pricing/behavior](https://docs.aws.amazon.com/vpc/latest/privatelink/vpc-endpoints-s3.html) — no additional gateway endpoint charge
- Ohio rates above are user-confirmed from the AWS Pricing API; no repeat query is needed.

## Pre-deployment evidence and remaining gates

The updated RDS checksum and AWS validation, Ohio RDS prices, public subnet,
and all three CIDRs are confirmed by the user. Do not repeat those checks.
The networking template is unchanged from its prior validation. The local
source bundle hash and migration SQL hashes were independently verified.

Before creating change sets, inspect the stack-name listing below. If either
stack already exists, stop and prepare an UPDATE/change-set review instead of
using `CREATE`. The first networking change set must keep temporary migration
access disabled. Inspect its complete change list and stop if it changes any
existing VPC routes, public subnet settings, internet gateways, or resources
outside the reviewed template.

## CloudFormation review and deployment commands

The following are prepared commands, **not executed**. Use them only after
approval. Change sets must be reviewed before execution. These templates do
not create IAM roles or policies; the approved CloudShell identity must
already have narrowly scoped permissions for the listed EC2, RDS,
CloudFormation, Secrets Manager, and temporary S3 bucket/object actions,
including random-password generation and secret creation.

From the repository root in CloudShell:

```bash
export AWS_REGION=us-east-2
export VPC_ID=vpc-0d4f95dc56ec9002d
export PUBLIC_SUBNET_ID=subnet-0b3fa229e066c6e4d

aws cloudformation list-stacks --region "$AWS_REGION" \
  --query "StackSummaries[?StackName=='unissential-day023-networking' || StackName=='unissential-development-rds'].{Name:StackName,Status:StackStatus}" \
  --output table

aws cloudformation create-change-set \
  --stack-name unissential-day023-networking \
  --change-set-name network-base-review \
  --change-set-type CREATE \
  --template-body file://infra/aws/archived/database-network/networking.yaml \
  --parameters \
    ParameterKey=VpcId,ParameterValue="$VPC_ID" \
    ParameterKey=PublicSubnetId,ParameterValue="$PUBLIC_SUBNET_ID" \
    ParameterKey=EnableTemporaryMigrationAccess,ParameterValue=false \
  --region "$AWS_REGION"
aws cloudformation describe-change-set \
  --stack-name unissential-day023-networking \
  --change-set-name network-base-review --region "$AWS_REGION" \
  --query 'Changes[].{Action:ResourceChange.Action,Type:ResourceChange.ResourceType,LogicalId:ResourceChange.LogicalResourceId,Replacement:ResourceChange.Replacement,Scope:ResourceChange.Scope}' \
  --output table
```

After review and explicit authorization to execute the network change set:

```bash
aws cloudformation execute-change-set \
  --stack-name unissential-day023-networking \
  --change-set-name network-base-review --region "$AWS_REGION"
aws cloudformation wait stack-create-complete \
  --stack-name unissential-day023-networking --region "$AWS_REGION"

DB_SUBNET_A="$(aws cloudformation describe-stacks \
  --stack-name unissential-day023-networking --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='PrivateDatabaseSubnetAId'].OutputValue | [0]" \
  --output text)"
DB_SUBNET_B="$(aws cloudformation describe-stacks \
  --stack-name unissential-day023-networking --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='PrivateDatabaseSubnetBId'].OutputValue | [0]" \
  --output text)"
DB_SG="$(aws cloudformation describe-stacks \
  --stack-name unissential-day023-networking --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='DatabaseSecurityGroupId'].OutputValue | [0]" \
  --output text)"
DB_RT="$(aws cloudformation describe-stacks \
  --stack-name unissential-day023-networking --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='PrivateDatabaseRouteTableId'].OutputValue | [0]" \
  --output text)"
BACKEND_SG="$(aws cloudformation describe-stacks \
  --stack-name unissential-day023-networking --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='BackendSecurityGroupId'].OutputValue | [0]" \
  --output text)"

aws cloudformation create-change-set \
  --stack-name unissential-development-rds \
  --change-set-name rds-development-review \
  --change-set-type CREATE \
  --template-body file://infra/aws/archived/database-network/rds.yaml \
  --parameters \
    ParameterKey=PrivateDatabaseSubnets,ParameterValue="$DB_SUBNET_A,$DB_SUBNET_B" \
    ParameterKey=DatabaseSecurityGroupId,ParameterValue="$DB_SG" \
    ParameterKey=EngineVersion,ParameterValue=16.16 \
  --region "$AWS_REGION"
aws cloudformation describe-change-set \
  --stack-name unissential-development-rds \
  --change-set-name rds-development-review --region "$AWS_REGION"
```

After review and explicit authorization to create the database:

```bash
aws cloudformation execute-change-set \
  --stack-name unissential-development-rds \
  --change-set-name rds-development-review --region "$AWS_REGION"
aws cloudformation wait stack-create-complete \
  --stack-name unissential-development-rds --region "$AWS_REGION"
```

## Temporary migration source and access

Use the already-created local bundle; no GitHub token or persistent GitHub
credential is required. In PowerShell, confirm the local archive checksum,
then upload that file through the **standard** CloudShell browser's Upload
file action (not a VPC CloudShell session):

```powershell
$bundle = Join-Path $env:LOCALAPPDATA 'Unissential\day023\unissential-day023-migrations.tar.gz'
Get-FileHash -Algorithm SHA256 $bundle
```

Expected SHA-256:
`5319CD387C2B31968B8477196149D9F6700CAF55D1AA1210E46D2003CB735C90`.
The archive contains no application environment file, credentials,
`node_modules`, or Git metadata. It contains the lockfile and three migration
SQL files; `npm ci` in the migration environment fetches pinned packages from
the public npm registry through the temporary NAT egress.

After approval, use standard CloudShell to create a short-lived private
staging bucket, apply public-access blocking and default encryption before
uploading, and retain the generated bucket name for the VPC session:

```bash
set -euo pipefail
export AWS_REGION=us-east-2
MIGRATION_BUCKET="unissential-day023-migration-528335051001-$(date +%s)"

aws s3api create-bucket --bucket "$MIGRATION_BUCKET" --region "$AWS_REGION" \
  --create-bucket-configuration LocationConstraint="$AWS_REGION"
aws s3api put-public-access-block --bucket "$MIGRATION_BUCKET" \
  --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true \
  --region "$AWS_REGION"
aws s3api put-bucket-encryption --bucket "$MIGRATION_BUCKET" \
  --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}' \
  --region "$AWS_REGION"
aws s3api put-bucket-ownership-controls --bucket "$MIGRATION_BUCKET" \
  --ownership-controls 'Rules=[{ObjectOwnership=BucketOwnerEnforced}]' \
  --region "$AWS_REGION"
aws s3 cp "$HOME/unissential-day023-migrations.tar.gz" \
  "s3://$MIGRATION_BUCKET/day023/unissential-day023-migrations.tar.gz" \
  --sse AES256 --region "$AWS_REGION"
aws s3api get-public-access-block --bucket "$MIGRATION_BUCKET" --region "$AWS_REGION"
aws s3api get-bucket-encryption --bucket "$MIGRATION_BUCKET" --region "$AWS_REGION"
aws s3api head-object --bucket "$MIGRATION_BUCKET" \
  --key day023/unissential-day023-migrations.tar.gz --region "$AWS_REGION"
printf 'Temporary private source bucket: %s\n' "$MIGRATION_BUCKET"
```

Do not make the bucket or object public. Required temporary CloudShell
permissions are limited to bucket creation/configuration, object upload/read,
and deletion. The temporary VPC CloudShell reads the object over HTTPS through
the approved NAT egress; no source-control credentials are provided to it.

## Temporary migration access and migration

Immediately before the migration window, create and review an UPDATE change
set enabling the temporary network resources:

```bash
export AWS_REGION=us-east-2
export VPC_ID=vpc-0d4f95dc56ec9002d
export PUBLIC_SUBNET_ID=subnet-0b3fa229e066c6e4d
aws cloudformation create-change-set \
  --stack-name unissential-day023-networking \
  --change-set-name migration-access-enable \
  --change-set-type UPDATE \
  --template-body file://infra/aws/archived/database-network/networking.yaml \
  --parameters \
    ParameterKey=VpcId,ParameterValue="$VPC_ID" \
    ParameterKey=PublicSubnetId,ParameterValue="$PUBLIC_SUBNET_ID" \
    ParameterKey=EnableTemporaryMigrationAccess,ParameterValue=true \
  --region "$AWS_REGION"
aws cloudformation describe-change-set \
  --stack-name unissential-day023-networking \
  --change-set-name migration-access-enable --region "$AWS_REGION" \
  --query 'Changes[].{Action:ResourceChange.Action,Type:ResourceChange.ResourceType,LogicalId:ResourceChange.LogicalResourceId,Replacement:ResourceChange.Replacement,Scope:ResourceChange.Scope}' \
  --output table
```

Execute that change set only after approval. Then create a CloudShell VPC
environment in `us-east-2`, using the network stack's `MigrationSubnetId`
and `MigrationSecurityGroupId` printed above. Select the existing VPC
`vpc-0d4f95dc56ec9002d` in the CloudShell VPC environment flow. Do not use a
public CloudShell environment to connect to RDS. VPC CloudShell environments
are ephemeral; complete the run in one session and retain only non-secret
verification output.

```bash
aws cloudformation execute-change-set \
  --stack-name unissential-day023-networking \
  --change-set-name migration-access-enable --region "$AWS_REGION"
aws cloudformation wait stack-update-complete \
  --stack-name unissential-day023-networking --region "$AWS_REGION"
MIGRATION_SUBNET_ID="$(aws cloudformation describe-stacks \
  --stack-name unissential-day023-networking --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='MigrationSubnetId'].OutputValue | [0]" \
  --output text)"
MIGRATION_SG_ID="$(aws cloudformation describe-stacks \
  --stack-name unissential-day023-networking --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='MigrationSecurityGroupId'].OutputValue | [0]" \
  --output text)"
printf 'CloudShell VPC subnet: %s\nCloudShell security group: %s\n' \
  "$MIGRATION_SUBNET_ID" "$MIGRATION_SG_ID"
```

In the VPC CloudShell session, retrieve and verify the exact artifact before
extracting it. Use the same `MIGRATION_BUCKET` value printed by standard
CloudShell:

```bash
set -euo pipefail
export AWS_REGION=us-east-2
export MIGRATION_BUCKET='<bucket name printed by standard CloudShell>'
EXPECTED_BUNDLE_SHA256=5319CD387C2B31968B8477196149D9F6700CAF55D1AA1210E46D2003CB735C90
mkdir -p /tmp/unissential-day023
aws s3 cp \
  "s3://$MIGRATION_BUCKET/day023/unissential-day023-migrations.tar.gz" \
  /tmp/unissential-day023-migrations.tar.gz --region "$AWS_REGION"
printf '%s  %s\n' "$EXPECTED_BUNDLE_SHA256" \
  /tmp/unissential-day023-migrations.tar.gz | sha256sum --check -
tar -xzf /tmp/unissential-day023-migrations.tar.gz -C /tmp/unissential-day023
cd /tmp/unissential-day023
```

Any checksum mismatch is a hard stop; do not extract or run the bundle.

Use the RDS-managed admin secret only to bootstrap the separate migration and
application roles. Retrieve the admin and migration credentials into shell
variables, never print them, and disable shell tracing:

```bash
set +x
set -euo pipefail
export AWS_REGION=us-east-2
DB_STACK=unissential-development-rds
DB_ENDPOINT="$(aws cloudformation describe-stacks --stack-name "$DB_STACK" \
  --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='DatabaseEndpoint'].OutputValue | [0]" \
  --output text)"
MASTER_SECRET_ARN="$(aws cloudformation describe-stacks --stack-name "$DB_STACK" \
  --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='MasterSecretArn'].OutputValue | [0]" \
  --output text)"
MIGRATION_SECRET_ARN="$(aws cloudformation describe-stacks --stack-name "$DB_STACK" \
  --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='MigrationSecretArn'].OutputValue | [0]" \
  --output text)"
MASTER_JSON="$(aws secretsmanager get-secret-value --secret-id "$MASTER_SECRET_ARN" \
  --region "$AWS_REGION" --query SecretString --output text)"
MIGRATION_JSON="$(aws secretsmanager get-secret-value --secret-id "$MIGRATION_SECRET_ARN" \
  --region "$AWS_REGION" --query SecretString --output text)"
ADMIN_USER="$(jq -r .username <<<"$MASTER_JSON")"
ADMIN_PASSWORD="$(jq -r .password <<<"$MASTER_JSON")"
MIGRATOR_PASSWORD="$(jq -r .password <<<"$MIGRATION_JSON")"
unset MASTER_JSON MIGRATION_JSON

cd /tmp/unissential-day023
curl -fsSLo prisma/global-bundle.pem \
  https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
sudo dnf install -y postgresql16 jq
npm ci
npx prisma generate

PGPASSWORD="$ADMIN_PASSWORD" psql \
  "host=$DB_ENDPOINT port=5432 dbname=unissential user=$ADMIN_USER sslmode=verify-full sslrootcert=$PWD/prisma/global-bundle.pem" \
  --set=ON_ERROR_STOP=1 <<SQL
CREATE ROLE unissential_migrator LOGIN PASSWORD '${MIGRATOR_PASSWORD}';
GRANT CONNECT ON DATABASE unissential TO unissential_migrator;
GRANT USAGE, CREATE ON SCHEMA public TO unissential_migrator;
SQL

export DATABASE_URL="postgresql://unissential_migrator:${MIGRATOR_PASSWORD}@${DB_ENDPOINT}:5432/unissential?sslmode=verify-full&sslrootcert=$PWD/prisma/global-bundle.pem"
npx prisma migrate deploy
npx prisma migrate status
```

`sslmode=verify-full` and the downloaded RDS CA bundle are required for client
certificate and host verification; the server parameter group independently
requires TLS. Do not put either password into `.env`, a URL printed to output,
or a command-line argument.

Only after all migration, data-preservation, and schema checks in the next
section pass, create the separate application credential. It gets only
CONNECT/USAGE and CRUD on the 12 Prisma application tables; it gets no
CREATE/DDL access and no access to `_prisma_migrations`.
The app password is generated by Secrets Manager, written briefly to a
mode-0600 temporary file for `create-secret`, then supplied to psql through
stdin (not command-line arguments). Do not grant the admin or migration
secret to the backend:

```bash
set +x
set -euo pipefail
cd /tmp/unissential-day023
APP_PASSWORD="$(aws secretsmanager get-random-password \
  --password-length 40 --exclude-punctuation --region "$AWS_REGION" \
  --query RandomPassword --output text)"
APP_SECRET_FILE="$(mktemp)"
chmod 600 "$APP_SECRET_FILE"
trap 'rm -f "$APP_SECRET_FILE"; unset APP_PASSWORD' EXIT
jq -n --arg username unissential_app --arg password "$APP_PASSWORD" \
  '{username:$username,password:$password}' > "$APP_SECRET_FILE"
APP_SECRET_ARN="$(aws secretsmanager create-secret \
  --name unissential/development/application \
  --description 'Least-privilege Unissential application database login' \
  --secret-string "file://$APP_SECRET_FILE" \
  --region "$AWS_REGION" --query ARN --output text)"

PGPASSWORD="$ADMIN_PASSWORD" psql \
  "host=$DB_ENDPOINT port=5432 dbname=unissential user=$ADMIN_USER sslmode=verify-full sslrootcert=$PWD/prisma/global-bundle.pem" \
  --set=ON_ERROR_STOP=1 <<SQL
CREATE ROLE unissential_app LOGIN PASSWORD '${APP_PASSWORD}';
GRANT CONNECT ON DATABASE unissential TO unissential_app;
GRANT USAGE ON SCHEMA public TO unissential_app;
REVOKE CREATE ON SCHEMA public FROM unissential_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "User", "AuthSession", "Listing", "RoommateProfile",
  "MarketplaceProduct", "SavedProduct", "SavedRoommate",
  "Conversation", "ConversationParticipant", "Message",
  "Notification", "SavedItem"
  TO unissential_app;
REVOKE ALL PRIVILEGES ON TABLE "_prisma_migrations" FROM unissential_app;
SQL

rm -f "$APP_SECRET_FILE"
trap - EXIT
unset APP_SECRET_FILE
printf 'Application secret ARN: %s\n' "$APP_SECRET_ARN"
```

The application secret is separate from the CloudFormation-managed admin and
migration secrets; it is not placed in the database template, so the validated
template checksums remain unchanged. The backend runtime must receive only
this application secret. Future migrations that add tables must update the
application grants in a reviewed step; no broad default privileges are
created.

Verify the app login and its effective access without writing application
rows. Expected: current user `unissential_app`, schema CREATE false, User
SELECT true, and `_prisma_migrations` SELECT false:

```bash
PGPASSWORD="$APP_PASSWORD" psql \
  "host=$DB_ENDPOINT port=5432 dbname=unissential user=unissential_app sslmode=verify-full sslrootcert=$PWD/prisma/global-bundle.pem" \
  --set=ON_ERROR_STOP=1 -c \
  "SELECT current_user, has_schema_privilege(current_user,'public','CREATE') AS can_create_schema, has_table_privilege(current_user,'\"User\"','SELECT') AS can_read_user, has_table_privilege(current_user,'\"_prisma_migrations\"','SELECT') AS can_read_migrations;"
```

## Verification gates

All gates must pass before disabling temporary access:

1. RDS reports `available`, `PubliclyAccessible=false`, storage encryption on,
   expected engine version/class, deletion protection on, and the intended
   private subnet group/security group.
2. Verify connection with the migration identity, `current_database()`,
   `current_user`, `version()`, and TLS session status; connection with
   plaintext must fail.
3. Confirm exactly the three expected Prisma migration records:
   `20200101000000_baseline`,
   `20261123000000_add_auth_sessions`, and
   `20261125000000_saved_roommate_integrity`; all are finished, none rolled
   back, and `prisma migrate status` reports no pending migrations.

   ```sql
   SELECT migration_name, checksum, finished_at, rolled_back_at
   FROM "_prisma_migrations"
   ORDER BY migration_name;
   ```

   Expected migration SQL SHA-256 values:

   ```text
   20200101000000_baseline
   3AA64C9A995B6A2F37F701A94A388EC6E5CC25FC12AC533E26BE487AD9FE2631
   20261123000000_add_auth_sessions
   A271249F9F8EBEE47DC9523B164E547C5C3771010CBC0B9509E83DBE7B95F1A4
   20261125000000_saved_roommate_integrity
   2DF6995DC45330EAA2046AF8847621BCF3F515E9E82E3C29A8CBA73DB6541021
   ```

   A checksum or filename mismatch is a hard stop; do not edit or mark a
   migration as applied.
4. Confirm exactly 15 validated foreign keys in schema `public`:

   ```sql
   SELECT count(*)
   FROM pg_constraint c
   JOIN pg_namespace n ON n.oid = c.connamespace
   WHERE c.contype = 'f' AND c.convalidated AND n.nspname = 'public';
   ```

5. Confirm the saved-resource check and expected indexes/uniqueness constraints
   from the applied migration exist. This is a new, empty cloud database; no
   local application rows are copied or modified. Confirm the newly migrated
   application tables remain empty:

   ```sql
   SELECT 'User' AS table_name, count(*) FROM "User"
   UNION ALL SELECT 'Listing', count(*) FROM "Listing"
   UNION ALL SELECT 'RoommateProfile', count(*) FROM "RoommateProfile"
   UNION ALL SELECT 'MarketplaceProduct', count(*) FROM "MarketplaceProduct"
   UNION ALL SELECT 'SavedProduct', count(*) FROM "SavedProduct"
   UNION ALL SELECT 'SavedRoommate', count(*) FROM "SavedRoommate"
   UNION ALL SELECT 'Conversation', count(*) FROM "Conversation"
   UNION ALL SELECT 'ConversationParticipant', count(*) FROM "ConversationParticipant"
   UNION ALL SELECT 'Message', count(*) FROM "Message"
   UNION ALL SELECT 'Notification', count(*) FROM "Notification"
   UNION ALL SELECT 'SavedItem', count(*) FROM "SavedItem"
   UNION ALL SELECT 'AuthSession', count(*) FROM "AuthSession";
   ```

6. Preserve the command results and the three migration SQL SHA-256 values.
   Never capture secret values in logs.

Use these read-only checks for instance settings, TLS, and pending migration
state:

```bash
DB_SUBNET_A="$(aws cloudformation describe-stacks \
  --stack-name unissential-day023-networking --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='PrivateDatabaseSubnetAId'].OutputValue | [0]" \
  --output text)"
DB_SUBNET_B="$(aws cloudformation describe-stacks \
  --stack-name unissential-day023-networking --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='PrivateDatabaseSubnetBId'].OutputValue | [0]" \
  --output text)"
DB_SG="$(aws cloudformation describe-stacks \
  --stack-name unissential-day023-networking --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='DatabaseSecurityGroupId'].OutputValue | [0]" \
  --output text)"
DB_RT="$(aws cloudformation describe-stacks \
  --stack-name unissential-day023-networking --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='PrivateDatabaseRouteTableId'].OutputValue | [0]" \
  --output text)"
DB_INSTANCE_ID="$(aws cloudformation describe-stacks --stack-name "$DB_STACK" \
  --region "$AWS_REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='DatabaseInstanceIdentifier'].OutputValue | [0]" \
  --output text)"
aws rds describe-db-instances --db-instance-identifier "$DB_INSTANCE_ID" \
  --region "$AWS_REGION" \
  --query 'DBInstances[0].{Status:DBInstanceStatus,Engine:Engine,Version:EngineVersion,Class:DBInstanceClass,Storage:AllocatedStorage,MaxStorage:MaxAllocatedStorage,StorageType:StorageType,Encrypted:StorageEncrypted,Public:PubliclyAccessible,MultiAZ:MultiAZ,DeletionProtection:DeletionProtection,BackupRetention:BackupRetentionPeriod,Subnets:DBSubnetGroup.Subnets[].SubnetIdentifier,SecurityGroups:VpcSecurityGroups[].VpcSecurityGroupId,ParameterGroups:DBParameterGroups[].DBParameterGroupName}' \
  --output table
aws ec2 describe-subnets --subnet-ids "$DB_SUBNET_A" "$DB_SUBNET_B" \
  --region "$AWS_REGION" \
  --query 'Subnets[].{Subnet:SubnetId,Vpc:VpcId,AZ:AvailabilityZone,CIDR:CidrBlock,MapPublicIp:MapPublicIpOnLaunch}' \
  --output table
aws ec2 describe-route-tables --route-table-ids "$DB_RT" \
  --region "$AWS_REGION" \
  --query 'RouteTables[0].{RouteTable:RouteTableId,AssociatedSubnets:Associations[].SubnetId,Routes:Routes[].{Destination:DestinationCidrBlock,Gateway:GatewayId,State:State}}' \
  --output json
aws ec2 describe-security-groups --group-ids "$DB_SG" \
  --region "$AWS_REGION" \
  --query 'SecurityGroups[0].IpPermissions[].{Protocol:IpProtocol,From:FromPort,To:ToPort,IPv4:IpRanges[].CidrIp,SourceSG:UserIdGroupPairs[].GroupId}' \
  --output table
DB_PARAMETER_GROUP="$(aws rds describe-db-instances \
  --db-instance-identifier "$DB_INSTANCE_ID" --region "$AWS_REGION" \
  --query 'DBInstances[0].DBParameterGroups[0].DBParameterGroupName' \
  --output text)"
aws rds describe-db-parameters --db-parameter-group-name "$DB_PARAMETER_GROUP" \
  --region "$AWS_REGION" --source user \
  --query "Parameters[?ParameterName=='rds.force_ssl'].{Name:ParameterName,Value:ParameterValue,ApplyType:ApplyType}" \
  --output table

PGPASSWORD="$MIGRATOR_PASSWORD" psql \
  "host=$DB_ENDPOINT port=5432 dbname=unissential user=unissential_migrator sslmode=verify-full sslrootcert=$PWD/prisma/global-bundle.pem" \
  --set=ON_ERROR_STOP=1 -c \
  'SELECT current_database(), current_user, version();' -c \
  'SELECT ssl, version, cipher FROM pg_stat_ssl WHERE pid = pg_backend_pid();' \
  -c "DO \$body\$ BEGIN IF EXISTS (SELECT 1 FROM pg_stat_activity WHERE usename = 'unissential_migrator' AND pid <> pg_backend_pid()) THEN RAISE EXCEPTION 'unexpected additional migration session'; END IF; END \$body\$;" \
  -c 'SELECT count(*) AS completed FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;' \
  -c 'SELECT count(*) AS pending_or_failed FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL;' \
  -c 'SELECT count(*) AS rolled_back FROM "_prisma_migrations" WHERE rolled_back_at IS NOT NULL;'

PLAINTEXT_CHECK="$(mktemp)"
if PGPASSWORD="$MIGRATOR_PASSWORD" psql \
  "host=$DB_ENDPOINT port=5432 dbname=unissential user=unissential_migrator sslmode=disable" \
  -c 'SELECT 1;' >"$PLAINTEXT_CHECK" 2>&1; then
  echo "ERROR: a plaintext PostgreSQL connection succeeded"
  rm -f "$PLAINTEXT_CHECK"
  exit 1
fi
grep -Eq 'SSL off|no encryption' "$PLAINTEXT_CHECK" || {
  cat "$PLAINTEXT_CHECK"
  rm -f "$PLAINTEXT_CHECK"
  echo "ERROR: plaintext failure did not show the expected TLS enforcement"
  exit 1
}
rm -f "$PLAINTEXT_CHECK"
```

After all checks pass, lock the migration login without dropping its ownership
of migration-created objects, then clear the migration password from the
session:

```bash
PGPASSWORD="$ADMIN_PASSWORD" psql \
  "host=$DB_ENDPOINT port=5432 dbname=unissential user=$ADMIN_USER sslmode=verify-full sslrootcert=$PWD/prisma/global-bundle.pem" \
  --set=ON_ERROR_STOP=1 -c 'ALTER ROLE unissential_migrator NOLOGIN;'
unset ADMIN_USER ADMIN_PASSWORD MIGRATOR_PASSWORD APP_PASSWORD APP_SECRET_ARN DATABASE_URL
```

After verification, delete the source object and its temporary S3 bucket,
then delete the CloudShell VPC environment through the CloudShell console.
Use the printed bucket name:

```bash
aws s3 rm "s3://$MIGRATION_BUCKET/day023/unissential-day023-migrations.tar.gz" \
  --region "$AWS_REGION"
aws s3api delete-bucket --bucket "$MIGRATION_BUCKET" --region "$AWS_REGION"
```

Then submit and inspect this UPDATE change set:

```bash
aws cloudformation create-change-set \
  --stack-name unissential-day023-networking \
  --change-set-name migration-access-disable \
  --change-set-type UPDATE \
  --template-body file://infra/aws/archived/database-network/networking.yaml \
  --parameters \
    ParameterKey=VpcId,ParameterValue="$VPC_ID" \
    ParameterKey=PublicSubnetId,ParameterValue="$PUBLIC_SUBNET_ID" \
    ParameterKey=EnableTemporaryMigrationAccess,ParameterValue=false \
  --region "$AWS_REGION"
aws cloudformation describe-change-set \
  --stack-name unissential-day023-networking \
  --change-set-name migration-access-disable --region "$AWS_REGION"
```

Execute only after review. Confirm the NAT gateway, Elastic IP, interface
endpoint, migration subnet, and migration security group are gone and that
the database security group no longer permits the migration security group.
Keep the two DB subnets, base security groups, RDS instance, and required
Secrets Manager secrets.

```bash
aws cloudformation execute-change-set \
  --stack-name unissential-day023-networking \
  --change-set-name migration-access-disable --region "$AWS_REGION"
aws cloudformation wait stack-update-complete \
  --stack-name unissential-day023-networking --region "$AWS_REGION"
aws cloudformation list-stack-resources \
  --stack-name unissential-day023-networking --region "$AWS_REGION" \
  --query "StackResourceSummaries[?ResourceStatus=='CREATE_COMPLETE' || ResourceStatus=='UPDATE_COMPLETE'].{Type:ResourceType,Status:ResourceStatus,Id:PhysicalResourceId}" \
  --output table
aws ec2 describe-security-groups --group-ids "$DB_SG" \
  --region "$AWS_REGION" \
  --query 'SecurityGroups[0].IpPermissions[].{Protocol:IpProtocol,From:FromPort,To:ToPort,IPv4:IpRanges[].CidrIp,SourceSG:UserIdGroupPairs[].GroupId}' \
  --output table
```

The post-disable checks must show no active NAT gateway, Elastic IP, migration
subnet/security group, or Secrets Manager endpoint; the database security
group must allow TCP 5432 only from the backend security group. The route
table for the database subnets must contain no default route, and both
subnets must have `MapPublicIpOnLaunch=false`. RDS must report exactly the
requested engine/version/class, 20-GiB initial storage (which may later grow,
never above 100 GiB), encrypted storage, `PubliclyAccessible=false`,
Single-AZ, seven-day backups, deletion protection, the two DB subnets, and
`rds.force_ssl=1`. Any deviation is a stop condition.

## Recovery boundaries and remaining limitations

- This provisions a new empty database; there is no data cutover or local
  database modification.
- If RDS creation or migration verification fails, stop and retain the
  database and generated credentials for diagnosis. Do not disable deletion
  protection, delete a stack, restore/cut over data, or retry a partially
  failed migration without a separate reviewed recovery decision.
- Deletion protection is enabled and stack deletion/replacement policies
  request snapshots. A snapshot is not a substitute for validating recovery.
- The user confirms PostgreSQL `16.16` compatibility and AWS CloudFormation
  validation for the exact current RDS checksum above. Reuse those results;
  do not silently substitute a different engine version or instance class.
- AWS identity and source bundle are confirmed. The required temporary S3
  permissions must be present in the approved CloudShell identity before
  staging; do not fall back to permanent GitHub credentials if they are absent.
- Backend deployment, alarms, and production availability are outside this
  approval. The separate least-privilege application role and its Secrets
  Manager credential are included, but are not consumed by a deployed
  workload in this phase.
- The migration role is locked with `NOLOGIN` after verification, but its
  CloudFormation-managed generated secret remains. Removing that secret/role
  cleanly requires a separate reviewed CloudFormation/database cleanup; this
  plan does not delete managed resources behind CloudFormation or reassign
  migration-created object ownership.

## Prepared artifact checksums

SHA-256 values for the templates, checked-in migration SQL, and local bundle:

```text
networking.yaml
9B2D393FFDCAF35FAFF9B63514C53ACAFA39AC8C8C3B3D657D980C2A9FB4C0B6
rds.yaml
2C6AEB656D0256D3B67C480DD284D2746E3E8DD776AB670A9B2DE79AFDADC39A
20200101000000_baseline/migration.sql
3AA64C9A995B6A2F37F701A94A388EC6E5CC25FC12AC533E26BE487AD9FE2631
20261123000000_add_auth_sessions/migration.sql
A271249F9F8EBEE47DC9523B164E547C5C3771010CBC0B9509E83DBE7B95F1A4
20261125000000_saved_roommate_integrity/migration.sql
2DF6995DC45330EAA2046AF8847621BCF3F515E9E82E3C29A8CBA73DB6541021
unissential-day023-migrations.tar.gz
5319CD387C2B31968B8477196149D9F6700CAF55D1AA1210E46D2003CB735C90
```

## Consolidated approval requested

Approve only this scoped action in account `528335051001`, Region `us-east-2`:

1. Create the Day 023 networking base stack in existing VPC
   `vpc-0d4f95dc56ec9002d`, using DB CIDRs `172.31.48.0/24` in `us-east-2a`
   and `172.31.49.0/24` in `us-east-2b`, and verified public subnet
   `subnet-0b3fa229e066c6e4d` only as the NAT placement parameter. Set
   `EnableTemporaryMigrationAccess=false`; do not change existing public
   routing.
2. Create the new private PostgreSQL database exactly as specified above,
   at confirmed RDS instance/storage cost of **$13.98/month at 20 GiB** or
   **$23.18/month at 100 GiB**. Including three Secrets Manager secrets
   (admin, migration, application), the recurring estimate is **$15.18/month
   at 20 GiB** and **$24.38/month at 100 GiB**, plus variable backup/CPU/data
   charges.
3. During one planned migration window, enable the temporary migration path,
   incurring approximately **$0.06/hour plus processing/transfer** (about
   **$0.24 for four hours**, excluding data charges);
   create and delete the CloudShell VPC environment and temporary encrypted,
   public-blocked S3 staging bucket; verify and use only the local archive
   checksum above; create the dedicated migration login; apply the three
   checked-in migrations once; create the separate least-privilege
   application login/secret; run the stated verification; and disable
   temporary network access immediately afterward.
4. Permit no local database changes, data transfer, backend deployment,
   public database access, GitHub credentials in CloudShell, AWS resources
   beyond the two stacks, the app secret and the temporary migration/S3
   resources, or deletion/recovery cutover under this approval.
