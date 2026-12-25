#!/usr/bin/env bash
set -Eeuo pipefail

readonly ROOT=/opt/unissential
readonly INFRA="${ROOT}/infra/aws/day031-development"

if [[ "$(cat /var/lib/unissential/phase-state 2>/dev/null || true)" != "finalized" ]]; then
  echo "Development phase is not finalized; refusing scheduled stop" >&2
  exit 1
fi

bash "${INFRA}/scripts/backup.sh"
bash "${INFRA}/scripts/services-stop.sh"
