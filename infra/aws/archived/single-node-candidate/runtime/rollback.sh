#!/usr/bin/env bash
set -Eeuo pipefail

target_sha="${1:?A verified 40-character release SHA is required}"
if [[ ! "$target_sha" =~ ^[0-9a-f]{40}$ || ! -d "/opt/unissential/releases/$target_sha" ]]; then
  echo "The requested release is unavailable" >&2
  exit 1
fi

source /etc/unissential/host.env
release="/opt/unissential/releases/$target_sha"
image_manifest="$release/image-digests.env"
if [[ ! -f "$image_manifest" ]]; then
  echo "The requested release has no verified image digest manifest" >&2
  exit 1
fi
backend_digest="$(sed -n 's/^IMAGE_DIGEST=//p' "$image_manifest")"
migrator_digest="$(sed -n 's/^MIGRATOR_IMAGE_DIGEST=//p' "$image_manifest")"
if [[ ! "$backend_digest" =~ ^sha256:[0-9a-f]{64}$ ||
  ! "$migrator_digest" =~ ^sha256:[0-9a-f]{64}$ ]]; then
  echo "The requested release image digest manifest is invalid" >&2
  exit 1
fi
printf 'Rollback changes the application image only; it does not reverse database migrations.\n'
printf 'Type ROLLBACK %s to continue: ' "$target_sha"
read -r confirmation
if [[ "$confirmation" != "ROLLBACK $target_sha" ]]; then
  echo "Rollback was not confirmed" >&2
  exit 1
fi

aws ecr get-login-password --region "$AWS_REGION" |
  docker login --username AWS --password-stdin "${ECR_REPOSITORY_URI%%/*}"
backend_image="$ECR_REPOSITORY_URI@$backend_digest"
docker pull --platform linux/amd64 "$backend_image"
image_identity="$(docker image inspect \
  --format '{{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}} {{index .Config.Labels "io.unissential.image-kind"}}' \
  "$backend_image")"
if [[ "$image_identity" != "linux/amd64 $target_sha backend" ]]; then
  echo "The requested rollback image identity or architecture is invalid" >&2
  exit 1
fi

install -m 0750 "$release/host-start.sh" /usr/local/sbin/unissential-host-start
install -m 0750 "$release/backup.sh" /usr/local/sbin/unissential-backup
install -m 0644 "$release/unissential.service" /etc/systemd/system/unissential.service
ln -sfn "$release" /opt/unissential/current.next
mv -Tf /opt/unissential/current.next /opt/unissential/current
printf 'ECR_REPOSITORY_URI=%s\nIMAGE_TAG=%s\nIMAGE_DIGEST=%s\nMIGRATOR_IMAGE_DIGEST=%s\n' \
  "$ECR_REPOSITORY_URI" "$target_sha" "$backend_digest" "$migrator_digest" \
  > /etc/unissential/current-release.env
chmod 0600 /etc/unissential/current-release.env
/usr/local/sbin/unissential-host-start
docker compose --project-name unissential \
  --env-file /etc/unissential/host.env \
  --env-file /etc/unissential/current-release.env \
  --file /opt/unissential/current/docker-compose.yml \
  up -d backend caddy
systemctl daemon-reload
systemctl restart unissential.service
echo "Application image restored to $target_sha; database schema was not rolled back."
