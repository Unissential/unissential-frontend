#!/bin/sh
set -eu
. /test/capacity_metrics.sh
node /app/scripts/with-runtime-secrets.cjs /app/node_modules/.bin/prisma migrate deploy
