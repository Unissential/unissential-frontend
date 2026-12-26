#!/usr/bin/env bash
set -Eeuo pipefail

stop_service() {
  local service="$1"
  local containers
  local failed=0
  if ! containers="$(docker ps --quiet \
    --filter 'label=com.docker.compose.project=unissential-development' \
    --filter "label=com.docker.compose.service=${service}")"; then
    echo "Unable to list running ${service} containers" >&2
    return 1
  fi
  if [[ -z "${containers}" ]]; then
    return
  fi
  while IFS= read -r container; do
    if [[ -n "${container}" ]] && ! docker stop --time 40 "${container}"; then
      echo "Unable to stop a ${service} container" >&2
      failed=1
    fi
  done <<< "${containers}"
  return "${failed}"
}

failures=0
stop_service caddy || failures=1
stop_service backend || failures=1
stop_service postgres || failures=1
exit "${failures}"
