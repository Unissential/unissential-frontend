#!/usr/bin/env bash
set -Eeuo pipefail

backup_key="${1:?Pass a postgres/*.dump key from the backup bucket}"
if [[ ! "$backup_key" =~ ^postgres/unissential-[0-9]{8}T[0-9]{6}Z\.dump$ ]]; then
  echo "Backup key is outside the expected PostgreSQL backup prefix" >&2
  exit 1
fi

if [[ ! "${BACKUP_BUCKET:-}" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]]; then
  echo "Set BACKUP_BUCKET to the reviewed backup bucket name" >&2
  exit 1
fi
if [[ ! "${AWS_REGION:-}" =~ ^[a-z]{2}-[a-z]+-[0-9]$ ]]; then
  echo "Set AWS_REGION to the reviewed deployment region" >&2
  exit 1
fi
for command_name in aws docker sha256sum; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Required local command is unavailable: $command_name" >&2
    exit 1
  fi
done

work="$(mktemp -d)"
container="unissential-restore-drill-${BASHPID:-$$}"
container_started=false
cleanup() {
  status=$?
  trap - EXIT
  if [[ "$container_started" == true ]]; then
    docker rm --force "$container" >/dev/null || status=$?
  fi
  rm -rf -- "$work" || status=$?
  exit "$status"
}
trap cleanup EXIT

if docker container inspect "$container" >/dev/null 2>&1; then
  echo "Restore-drill container name is already in use" >&2
  exit 1
fi

aws s3 cp "s3://$BACKUP_BUCKET/$backup_key" "$work/database.dump" \
  --region "$AWS_REGION" \
  --only-show-errors
aws s3 cp "s3://$BACKUP_BUCKET/$backup_key.sha256" "$work/database.dump.sha256" \
  --region "$AWS_REGION" \
  --only-show-errors
test -s "$work/database.dump"
test -s "$work/database.dump.sha256"
expected="$(cat "$work/database.dump.sha256")"
actual="$(sha256sum "$work/database.dump" | cut -d ' ' -f1)"
if [[ ! "$expected" =~ ^[0-9a-f]{64}$ || "$expected" != "$actual" ]]; then
  echo "Backup checksum verification failed" >&2
  exit 1
fi

password="restore-${BASHPID:-$$}"
docker run --detach \
  --name "$container" \
  --network none \
  --env POSTGRES_DB=restore_verify \
  --env POSTGRES_USER=restore_operator \
  --env "POSTGRES_PASSWORD=$password" \
  postgres:16.16-alpine@sha256:e7642ac3e515e24afb33f63eb6a21f3326e4c0ae6110129f5ef206ee48502c93 \
  >/dev/null
container_started=true

ready=false
for ((attempt = 0; attempt < 60; attempt++)); do
  if docker exec "$container" pg_isready -U restore_operator -d restore_verify \
    >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 1
done
if [[ "$ready" != true ]]; then
  docker logs "$container" >&2
  echo "Disposable restore database did not become ready" >&2
  exit 1
fi

docker exec -i "$container" pg_restore \
  --exit-on-error \
  --no-owner \
  -U restore_operator \
  -d restore_verify < "$work/database.dump"
migration_count="$(docker exec "$container" psql \
  -U restore_operator \
  -d restore_verify \
  -Atqc "SELECT count(*) FROM public._prisma_migrations WHERE finished_at IS NOT NULL")"
if [[ ! "$migration_count" =~ ^[1-9][0-9]*$ ]]; then
  echo "Restored database has no completed Prisma migration records" >&2
  exit 1
fi
echo "Restore drill passed for s3://$BACKUP_BUCKET/$backup_key ($migration_count migrations verified)"
