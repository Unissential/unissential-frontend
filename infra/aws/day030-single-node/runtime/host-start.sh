#!/usr/bin/env bash
set -Eeuo pipefail

source /etc/unissential/host.env
source /etc/unissential/current-release.env
secret_dir=/etc/unissential/secrets
tls_dir=/var/lib/unissential/tls
install -d -m 0700 "$secret_dir"
install -d -m 0755 "$tls_dir"
umask 077

database_json="$(mktemp)"
jwt_json="$(mktemp)"
tls_work="$(mktemp -d)"
trap 'rm -f "$database_json" "$jwt_json"; rm -rf "$tls_work"' EXIT

aws secretsmanager get-secret-value \
  --region "$AWS_REGION" \
  --secret-id "$DATABASE_SECRET_ARN" \
  --query SecretString \
  --output text > "$database_json"
aws secretsmanager get-secret-value \
  --region "$AWS_REGION" \
  --secret-id "$JWT_SECRET_ARN" \
  --query SecretString \
  --output text > "$jwt_json"

db_user="$(jq -er '.username' "$database_json")"
db_name="$(jq -er '.database' "$database_json")"
db_password="$(jq -er '.password' "$database_json")"
jwt_secret="$(jq -er '.jwtSecret' "$jwt_json")"
if [[ "$db_user" != unissential || "$db_name" != unissential ]]; then
  echo "Database secret identity does not match the deployment configuration" >&2
  exit 1
fi
if [[ ! "$db_password" =~ ^[A-Za-z0-9]{32,128}$ || ${#jwt_secret} -lt 32 ]]; then
  echo "A required runtime secret is invalid" >&2
  exit 1
fi

printf '%s' "$db_password" > "$secret_dir/db-password"
printf 'postgresql://%s:%s@db:5432/%s?sslmode=require&sslaccept=strict&sslcert=/run/secrets/postgres-ca.pem' \
  "$db_user" "$db_password" "$db_name" > "$secret_dir/database-url"
printf '%s' "$jwt_secret" > "$secret_dir/jwt-secret"
chown root:70 "$secret_dir/db-password"
chmod 0440 "$secret_dir/db-password"
chown root:1001 "$secret_dir/database-url" "$secret_dir/jwt-secret"
chmod 0440 "$secret_dir/database-url" "$secret_dir/jwt-secret"

if [[ ! -s "$tls_dir/ca.crt" || ! -s "$tls_dir/server.crt" || ! -s "$tls_dir/server.key" ]]; then
  openssl req -x509 -newkey rsa:3072 -nodes -days 3650 -sha256 \
    -subj "/CN=Unissential private PostgreSQL CA" \
    -addext "basicConstraints=critical,CA:TRUE" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -keyout "$tls_work/ca.key" \
    -out "$tls_work/ca.crt" >/dev/null 2>&1
  openssl req -new -newkey rsa:2048 -nodes -sha256 \
    -subj "/CN=db" \
    -keyout "$tls_work/server.key" \
    -out "$tls_work/server.csr" >/dev/null 2>&1
  cat > "$tls_work/server.ext" <<'EXT'
subjectAltName=DNS:db
extendedKeyUsage=serverAuth
keyUsage=digitalSignature,keyEncipherment
basicConstraints=critical,CA:FALSE
EXT
  openssl x509 -req -in "$tls_work/server.csr" \
    -CA "$tls_work/ca.crt" \
    -CAkey "$tls_work/ca.key" \
    -CAcreateserial \
    -out "$tls_work/server.crt" \
    -days 825 \
    -sha256 \
    -extfile "$tls_work/server.ext" >/dev/null 2>&1
  install -m 0644 "$tls_work/ca.crt" "$tls_dir/ca.crt"
  install -m 0644 "$tls_work/server.crt" "$tls_dir/server.crt"
  install -o 70 -g 70 -m 0600 "$tls_work/server.key" "$tls_dir/server.key"
fi
openssl verify -verify_hostname db -CAfile "$tls_dir/ca.crt" "$tls_dir/server.crt" >/dev/null

compose=(
  docker compose
  --project-name unissential \
  --env-file /etc/unissential/host.env \
  --env-file /etc/unissential/current-release.env \
  --file /opt/unissential/current/docker-compose.yml
)
"${compose[@]}" up -d db
if docker image inspect "$ECR_REPOSITORY_URI@$IMAGE_DIGEST" >/dev/null 2>&1; then
  "${compose[@]}" up -d backend caddy
fi
