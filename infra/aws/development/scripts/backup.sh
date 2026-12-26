#!/usr/bin/env bash
set -Eeuo pipefail

readonly ROOT=/opt/unissential
readonly INFRA="${ROOT}/infra/aws/development"
readonly COMPOSE=(docker compose --project-directory "${INFRA}" --env-file /etc/unissential/compose.env --env-file /run/unissential/runtime.env -f "${INFRA}/compose.yaml")
readonly BACKUP_BUCKET="$(awk -F= '$1 == "BACKUP_BUCKET" {print $2}' /etc/unissential/compose.env)"
readonly AWS_REGION="$(awk -F= '$1 == "AWS_REGION" {print $2}' /etc/unissential/compose.env)"
readonly LOCK=/run/lock/unissential-backup.lock

exec 9>"${LOCK}"
flock -n 9 || { echo "A database backup is already running" >&2; exit 1; }
test -n "${BACKUP_BUCKET}" && test -n "${AWS_REGION}"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
archive="/var/tmp/unissential-${timestamp}.dump"
checksum="${archive}.sha256"
trap 'rm -f "${archive}" "${checksum}"' EXIT

"${COMPOSE[@]}" exec -T postgres sh -ec \
  'PGUSER="$(cat /run/development/secrets/db-user)" PGPASSWORD="$(cat /run/development/secrets/db-password)" PGHOST=postgres PGSSLMODE=verify-full PGSSLROOTCERT=/run/development/ca.crt PGDATABASE="$POSTGRES_DB" pg_dump --no-password --format=custom --no-owner --no-acl' \
  > "${archive}"
test -s "${archive}"
"${COMPOSE[@]}" exec -T postgres pg_restore --list - < "${archive}" >/dev/null
(
  cd "$(dirname "${archive}")"
  sha256sum "$(basename "${archive}")" > "$(basename "${checksum}")"
)
aws s3 cp "${archive}" "s3://${BACKUP_BUCKET}/postgres/$(basename "${archive}")" \
  --region "${AWS_REGION}" --sse AES256 --only-show-errors
aws s3 cp "${checksum}" "s3://${BACKUP_BUCKET}/postgres/$(basename "${checksum}")" \
  --region "${AWS_REGION}" --sse AES256 --only-show-errors
echo "Validated PostgreSQL archive uploaded: ${timestamp}"
