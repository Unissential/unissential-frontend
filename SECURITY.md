# Security configuration

Use an ignored `.env` file for local Compose configuration:

```text
DB_PASSWORD=
JWT_SECRET=
```

Set unique values locally, keep the file outside version control, and start
Compose with `docker compose --env-file .env up`. The tracked
`docker-compose.env` is a blank template, not a secret store. Existing PostgreSQL
volumes require a database role password change; changing the environment file
alone does not rotate an initialized database.

Production requires a PostgreSQL connection URL with credentials,
`sslmode=require` and `sslaccept=strict`, and a non-placeholder JWT secret of
at least 32 characters. Configure a trusted database CA when required by the
provider and verify the actual TLS connection before deployment. Generate a unique,
cryptographically random signing key; length validation alone cannot prove
randomness. Do not put backend secrets in `NEXT_PUBLIC_*` variables or build
arguments. For a future AWS deployment, inject values from AWS Secrets Manager
through the runtime platform with least-privilege access; this repository does
not provision or configure that integration.

Install `pre-commit` and run `pre-commit install` to enable the pinned
Gitleaks staged-change hook. The hook needs a working Go toolchain on first
installation. CI scans available Git history with redacted output and fails on
findings or scanner errors. Enable GitHub push protection, if available, in
repository Settings > Advanced Security; review alerts and bypasses.

## External incident owner actions

The external credential incident remains **OPEN**.

1. In GitHub repository Settings, confirm Advanced Security and push protection
   are enabled, require the protection to cover all branches and users, and review
   blocked-push and secret-alert history.
2. Inventory deployment and local credentials by system without publishing values:
   GitHub tokens, AWS identities, SMTP/SES credentials, Cloudflare tokens,
   database passwords, JWT signing keys and S3 configuration.
3. Work with GitHub Support to identify and remove sensitive historical PR refs
   #1 through #4 and verify whether cached or forked copies still expose material.
4. Use the owner-approved rotation procedure in a separate change: rotate only
   credentials confirmed compromised or affected, preserve active database and
   application availability, and verify replacement credentials before revoking
   originals.
5. Inventory local, OneDrive and synced copies; remove or isolate them only
   through an owner-approved retention process. Do not rewrite history or rotate
   credentials as part of this documentation change.
6. Close the incident only after push protection is verified, affected systems
   are inventoried, authorized rotations complete, GitHub Support confirms
   historical cleanup status, and residual-copy handling is documented.
