#!/bin/sh
set -eu
. /test/capacity_metrics.sh
export PGUSER="$(cat /run/development/secrets/db-user)"
export PGPASSWORD="$(cat /run/development/secrets/db-password)"
test "$(psql -w -XAtc 'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL')" = 6
psql -w -XAtc "CREATE TABLE development_capacity_probe (value text); INSERT INTO development_capacity_probe VALUES ('synthetic');" >/dev/null
psql -w -XAtc "INSERT INTO development_capacity_probe SELECT repeat(md5(n::text), 32) FROM generate_series(1, 20000) n;" >/dev/null
pg_dump -w -Fc --no-owner --no-acl > /tmp/backup.dump
pg_restore --list /tmp/backup.dump >/dev/null
createdb -w development_restore
pg_restore -w --exit-on-error --no-owner --no-acl -d development_restore /tmp/backup.dump
export PGDATABASE=development_restore
test "$(psql -w -XAtc 'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL')" = 6
test "$(psql -w -XAtc "SELECT count(*) FROM development_capacity_probe WHERE value = 'synthetic'")" = 1
test "$(psql -w -XAtc 'SELECT count(*) FROM development_capacity_probe')" = 20001
echo "Synthetic TLS backup and restore, six migration records and data: PASS"
