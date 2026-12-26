#!/usr/bin/env bash
set -Eeuo pipefail

readonly ROOT=/opt/unissential
readonly INFRA="${ROOT}/infra/aws/development"
readonly COMPOSE=(docker compose --project-directory "${INFRA}" --env-file /etc/unissential/compose.env --env-file /run/unissential/runtime.env -f "${INFRA}/compose.yaml")

umask 077
python3 "${INFRA}/scripts/write_runtime_env.py" /etc/unissential/compose.env
openssl verify -purpose sslserver -verify_hostname postgres \
  -CAfile /run/unissential/tls/ca.crt /run/unissential/tls/server.crt >/dev/null
openssl x509 -in /run/unissential/tls/server.crt -noout -checkend 604800 >/dev/null
cmp -s <(openssl x509 -in /run/unissential/tls/server.crt -pubkey -noout) \
  <(openssl pkey -in /run/unissential/tls/server.key -pubout) || {
  echo "Database TLS certificate and private key do not match" >&2
  exit 1
}
"${COMPOSE[@]}" create backend
systemctl restart unissential-dev-credentials.service
"${COMPOSE[@]}" up --detach --force-recreate postgres
"${COMPOSE[@]}" --profile migration run --rm migrate
"${COMPOSE[@]}" up --detach --force-recreate backend caddy

for attempt in $(seq 1 36); do
  if "${COMPOSE[@]}" exec -T backend curl --fail --silent --max-time 3 http://127.0.0.1:5000/api/ready >/dev/null; then
    if python3 "${INFRA}/scripts/bootstrap_phase.py" readiness; then
      exit 0
    fi
    bash "${INFRA}/scripts/services-stop.sh" || true
    echo "HTTPS readiness validation failed" >&2
    exit 1
  fi
  sleep 5
done

echo "Backend failed its database readiness check after startup" >&2
bash "${INFRA}/scripts/services-stop.sh" || true
exit 1
