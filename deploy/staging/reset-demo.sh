#!/bin/sh
# Rebuild the client demo from scratch: drop the STAGING database and uploads,
# then seed the base install and the laptop-shop demo data
# (prisma/demo/seed-demo.ts). Run nightly from cron so whatever a visitor
# changed or broke is gone by morning:
#
#   0 3 * * * $HOME/projects/makhzan-staging/deploy/staging/reset-demo.sh >> $HOME/projects/makhzan-staging/reset-demo.log 2>&1
#
# Only ever touches the `makhzan-staging` compose project — dc refuses to run
# outside a checkout that has .env.staging.
set -eu
cd "$(dirname "$0")/../.."
DC=./deploy/staging/dc
echo "== $(date -Is) resetting demo"
$DC down -v
docker run --rm -v "$PWD/storage:/s" alpine sh -c 'rm -rf /s/* && chown 1001:1001 /s'
$DC up -d --no-build app
$DC run --rm migrate pnpm db:seed
$DC run --rm migrate pnpm db:seed:demo
echo "== $(date -Is) done"
