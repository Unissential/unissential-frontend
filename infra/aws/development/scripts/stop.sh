#!/usr/bin/env bash
set -Eeuo pipefail

readonly ROOT=/opt/unissential
readonly INFRA="${ROOT}/infra/aws/development"
readonly STATE=/var/lib/unissential/phase-state
readonly BOOT_ID=$(cat /proc/sys/kernel/random/boot_id)
readonly INSTANCE_ID="${1:-}"
readonly LOCK=/run/lock/unissential-dev-finalize.lock

exec 9>"${LOCK}"
flock -x -w 120 9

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
    python3 "${INFRA}/scripts/bootstrap_phase.py" restore-scheduled-stop || true
  fi
  exit "${status}"
}
trap cleanup EXIT

bash "${INFRA}/scripts/backup.sh"
bash "${INFRA}/scripts/services-stop.sh"
systemctl stop unissential.service
if [[ -z "${INSTANCE_ID}" ]]; then
  echo "Scheduled stop instance ID is required" >&2
  exit 1
fi
readonly AWS_REGION=$(awk -F= '$1 == "AWS_REGION" { print $2 }' /etc/unissential/compose.env)
test -n "${AWS_REGION}"
aws ec2 stop-instances --region "${AWS_REGION}" --instance-ids "${INSTANCE_ID}"
