#!/usr/bin/env bash
set -Eeuo pipefail

release_sha="${1:?A verified 40-character commit SHA is required}"
bundle="${2:?A release bundle path is required}"
backend_digest="${3:?A verified backend image digest is required}"
migrator_digest="${4:?A verified migrator image digest is required}"
if [[ ! "$release_sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Release identifier must be a full lowercase Git SHA" >&2
  exit 1
fi
if [[ ! "$backend_digest" =~ ^sha256:[0-9a-f]{64}$ || ! "$migrator_digest" =~ ^sha256:[0-9a-f]{64}$ ]]; then
  echo "Release image digests are invalid" >&2
  exit 1
fi

source /etc/unissential/host.env
root=/opt/unissential
release="$root/releases/$release_sha"
previous_sha=""
if [[ -f /etc/unissential/current-release.env ]]; then
  previous_sha="$(sed -n 's/^IMAGE_TAG=//p' /etc/unissential/current-release.env)"
fi
image_manifest="$release/image-digests.env"

rollback_on_error() {
  status=$?
  if [[ $status -ne 0 && -n "$previous_sha" && -d "$root/releases/$previous_sha" ]]; then
    previous_manifest="$root/releases/$previous_sha/image-digests.env"
    if [[ -f "$previous_manifest" ]]; then
      previous_backend_digest="$(sed -n 's/^IMAGE_DIGEST=//p' "$previous_manifest")"
      previous_migrator_digest="$(sed -n 's/^MIGRATOR_IMAGE_DIGEST=//p' "$previous_manifest")"
    else
      previous_backend_digest=""
      previous_migrator_digest=""
    fi
    if [[ "$previous_backend_digest" =~ ^sha256:[0-9a-f]{64}$ &&
      "$previous_migrator_digest" =~ ^sha256:[0-9a-f]{64}$ ]]; then
      echo "Deployment failed; restoring application image $previous_sha" >&2
      ln -sfn "$root/releases/$previous_sha" "$root/current.rollback"
      mv -Tf "$root/current.rollback" "$root/current"
      printf 'ECR_REPOSITORY_URI=%s\nIMAGE_TAG=%s\nIMAGE_DIGEST=%s\nMIGRATOR_IMAGE_DIGEST=%s\n' \
        "$ECR_REPOSITORY_URI" "$previous_sha" "$previous_backend_digest" "$previous_migrator_digest" \
        > /etc/unissential/current-release.env
      chmod 0600 /etc/unissential/current-release.env
      /usr/local/sbin/unissential-host-start
      docker compose --project-name unissential \
        --env-file /etc/unissential/host.env \
        --env-file /etc/unissential/current-release.env \
        --file /opt/unissential/current/docker-compose.yml \
        up -d backend caddy
    else
      echo "Deployment failed; previous release has no verified image digest manifest for automatic rollback" >&2
    fi
  fi
  exit "$status"
}
trap rollback_on_error EXIT

install -d -m 0750 "$release"
tar -xzf "$bundle" --strip-components=1 -C "$release"
install -m 0750 "$release/host-start.sh" /usr/local/sbin/unissential-host-start
install -m 0750 "$release/backup.sh" /usr/local/sbin/unissential-backup
install -m 0644 "$release/unissential.service" /etc/systemd/system/unissential.service
install -m 0644 "$release/unissential-backup.service" /etc/systemd/system/unissential-backup.service
install -m 0644 "$release/unissential-backup.timer" /etc/systemd/system/unissential-backup.timer

printf 'IMAGE_DIGEST=%s\nMIGRATOR_IMAGE_DIGEST=%s\n' \
  "$backend_digest" "$migrator_digest" > "$image_manifest"
chmod 0600 "$image_manifest"

ln -sfn "$release" "$root/current.next"
mv -Tf "$root/current.next" "$root/current"
printf 'ECR_REPOSITORY_URI=%s\nIMAGE_TAG=%s\nIMAGE_DIGEST=%s\nMIGRATOR_IMAGE_DIGEST=%s\n' \
  "$ECR_REPOSITORY_URI" "$release_sha" "$backend_digest" "$migrator_digest" \
  > /etc/unissential/current-release.env
chmod 0600 /etc/unissential/current-release.env

/usr/local/sbin/unissential-host-start
aws ecr get-login-password --region "$AWS_REGION" |
  docker login --username AWS --password-stdin "${ECR_REPOSITORY_URI%%/*}"

compose=(
  docker compose
  --project-name unissential
  --env-file /etc/unissential/host.env
  --env-file /etc/unissential/current-release.env
  --file /opt/unissential/current/docker-compose.yml
)
"${compose[@]}" --profile migration pull migrate backend
"${compose[@]}" run --rm migrate
"${compose[@]}" up -d backend caddy

backend_id="$("${compose[@]}" ps -q backend)"
if [[ -z "$backend_id" ]]; then
  echo "Backend container was not created" >&2
  exit 1
fi
for attempt in $(seq 1 36); do
  health="$(docker inspect --format '{{.State.Health.Status}}' "$backend_id")"
  if [[ "$health" == healthy ]]; then break; fi
  if [[ "$health" == unhealthy ]]; then
    echo "Backend health check failed" >&2
    exit 1
  fi
  sleep 5
done
if [[ "$(docker inspect --format '{{.State.Health.Status}}' "$backend_id")" != healthy ]]; then
  echo "Backend did not become healthy before the deployment timeout" >&2
  exit 1
fi

"${compose[@]}" ps
systemctl daemon-reload
systemctl enable unissential.service unissential-backup.timer
systemctl restart unissential.service
trap - EXIT
echo "Deployed release $release_sha"
