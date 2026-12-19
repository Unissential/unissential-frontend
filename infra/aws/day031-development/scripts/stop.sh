#!/usr/bin/env bash
set -Eeuo pipefail

readonly ROOT=/opt/unissential
readonly INFRA="${ROOT}/infra/aws/day031-development"
readonly COMPOSE=(docker compose --project-directory "${INFRA}" --env-file /etc/unissential/compose.env --env-file /run/unissential/runtime.env -f "${INFRA}/compose.yaml")

bash "${INFRA}/scripts/backup.sh"
"${COMPOSE[@]}" stop --timeout 40 caddy backend postgres
