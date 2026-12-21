#!/bin/sh
set -eu
. /test/capacity_metrics.sh
export PGUSER="$(cat /run/day031/secrets/db-user)"
export PGPASSWORD="$(cat /run/day031/secrets/db-password)"
test "$(psql -w -XAtc 'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL')" = 6
psql -w -XAtc "CREATE TABLE day031_capacity_probe (value text); INSERT INTO day031_capacity_probe VALUES ('synthetic');" >/dev/null
psql -w -XAtc "INSERT INTO day031_capacity_probe SELECT repeat(md5(n::text), 32) FROM generate_series(1, 20000) n;" >/dev/null
pg_dump -w -Fc --no-owner --no-acl > /tmp/backup.dump
pg_restore --list /tmp/backup.dump >/dev/null
createdb -w day031_restore
pg_restore -w --exit-on-error --no-owner --no-acl -d day031_restore /tmp/backup.dump
export PGDATABASE=day031_restore
test "$(psql -w -XAtc 'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL')" = 6
test "$(psql -w -XAtc "SELECT count(*) FROM day031_capacity_probe WHERE value = 'synthetic'")" = 1
test "$(psql -w -XAtc 'SELECT count(*) FROM day031_capacity_probe')" = 20001
echo "Synthetic TLS backup and restore, six migration records and data: PASS"
