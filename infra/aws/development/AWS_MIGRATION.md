# AWS development naming migration

This runbook describes an owner-approved transition from the existing legacy
Day 031 names to the canonical development names. It does not create or delete
any AWS resource.

## Canonical names

| Area | Canonical name |
|---|---|
| Stack | `unissential-development` |
| Frontend branch | `develop` |
| Frontend hostname | `dev.unissential.org` |
| Backend hostname | `dev-api.unissential.org` |
| Application secret | `unissential/development/app` |
| JWT secret | `unissential/development/jwt` |
| Cloudflare secret | `unissential/development/cloudflare` |
| App schedule | `unissential-dev-start` |
| Stop schedule | `unissential-dev-stop` |
| Lambda | `unissential-dev-stop` |
| Start role | `unissential-dev-start` |
| Stop role | `unissential-dev-stop` |
| Budget | `unissential-dev-monthly` |
| CloudWatch log group | `/aws/unissential/development` |

## Amplify migration

1. Keep the existing public/root Amplify app unchanged.
2. Confirm the existing development app and custom domain
   `dev.unissential.org`.
3. Create the canonical `develop` branch in the isolated development app.
4. Use the refactor branch or approved commit for the branch only after
   validation and owner approval.
5. Add an isolated branch override for:
   - `NEXT_PUBLIC_API_URL=https://dev-api.unissential.org/api`
   - `NEXT_PUBLIC_APP_URL=https://dev.unissential.org`
6. Before changing branch mappings, preserve password protection and access
   restrictions on the development app.
7. Verify the build and custom domain before disconnecting
   `day034-development`.
8. Do not delete `day034-development` and do not modify the public app.
9. Confirm the custom domain remains attached throughout the branch switch.

## Secrets migration

The existing application secret:

```text
unissential/day031/unissential-day031-development/app
```

must remain unchanged until the canonical app secret is verified.

1. Create `unissential/development/app` from the existing encrypted app
   payload. The payload preserves the database password, PostgreSQL TLS
   material and protected SES values.
2. In a separate change set or secret update, point the template to the
   canonical app secret.
3. Do not delete or disable the legacy app secret.
4. Create `unissential/development/jwt` from the existing encrypted JWT
   payload.
5. Create `unissential/development/cloudflare` from the existing encrypted
   Cloudflare payload.
6. Verify secret schemas in the AWS console without printing values.
7. Retire the legacy secret only after a successful Phase 1 and Phase 2
   deployment, one complete backup, and an owner-approved rollback drill.

## AWS resource transition

No AWS resources are provisioned or deleted by this repository refactor.
The approved owner transition is:

1. Review the CloudFormation change set in `bootstrap` mode.
2. Confirm the instance name, stack name, IAM roles, S3 buckets, schedules,
   Lambda, log group and budget use canonical names.
3. Confirm no instance replacement or volume replacement is proposed.
4. Execute only after explicit owner approval.
5. Apply `finalized` mode only after DNS and the Cloudflare record ID are
   separately approved.
6. Preserve the legacy secret until canonical runtime startup is verified.

## Rollback

- Amplify: switch the development app back to `day034-development` and restore
  the previous build environment values. Keep `dev.unissential.org` attached.
- Secrets: retain the legacy app secret and switch the template parameters back
  only through an owner-approved change set.
- Stack: use the existing bootstrap/finalized change sets; do not delete the
  stack or EBS volume as a rollback shortcut.
- DNS: make no change to Cloudflare during the naming-only rollback.

## Cost implications

Renaming CloudFormation resources can cause replacement if a name is immutable.
The owner must review the change set before execution. Amplify branch and build
usage may increase only when a second branch is built. Secrets Manager charges
are additional until legacy and canonical secrets are retired. No AWS cost
assurance is claimed until the owner reviews the account plan, credits and
actual usage.
