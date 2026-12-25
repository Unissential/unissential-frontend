#!/usr/bin/env bash
set -Eeuo pipefail

readonly ROOT=/opt/unissential
readonly INFRA="${ROOT}/infra/aws/day031-development"
readonly STATE=/var/lib/unissential/phase-state
readonly BOOT_ID=$(cat /proc/sys/kernel/random/boot_id)

if [[ "$(cat "${STATE}" 2>/dev/null || true)" != "finalized" ]]; then
  echo "Development phase is not finalized; refusing scheduled stop" >&2
  exit 1
fi

printf 'stop-in-progress:%s\n' "${BOOT_ID}" > "${STATE}.tmp"
chmod 0600 "${STATE}.tmp"
mv -f "${STATE}.tmp" "${STATE}"

cleanup() {
  local status=$?
  if (( status != 0 )) && [[ "$(cat "${STATE}" 2>/dev/null || true)" == "stop-in-progress:${BOOT_ID}" ]]; then
    printf 'finalized\n' > "${STATE}.tmp"
    chmod 0600 "${STATE}.tmp"
    mv -f "${STATE}.tmp" "${STATE}"
  fi
  exit "${status}"
}
trap cleanup EXIT

bash "${INFRA}/scripts/backup.sh"
bash "${INFRA}/scripts/services-stop.sh"
