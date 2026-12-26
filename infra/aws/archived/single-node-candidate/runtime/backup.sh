#!/usr/bin/env bash
set -Eeuo pipefail

source /etc/unissential/host.env
source /etc/unissential/current-release.env
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
key="postgres/unissential-$(date -u +%Y%m%dT%H%M%SZ).dump"

docker compose --project-name unissential \
  --env-file /etc/unissential/host.env \
  --env-file /etc/unissential/current-release.env \
  --file /opt/unissential/current/docker-compose.yml \
  exec -T db sh -ec \
  'export PGPASSWORD="$(cat /run/secrets/db-password)"; exec pg_dump -U unissential -d unissential --format=custom' \
  > "$work/database.dump"
test -s "$work/database.dump"
sha256sum "$work/database.dump" | cut -d ' ' -f1 > "$work/database.dump.sha256"
aws s3 cp "$work/database.dump" "s3://$BACKUP_BUCKET/$key" --sse AES256
aws s3 cp "$work/database.dump.sha256" "s3://$BACKUP_BUCKET/$key.sha256" --sse AES256
echo "Encrypted off-instance backup uploaded: s3://$BACKUP_BUCKET/$key"
