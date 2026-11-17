#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Makhzan — restore a production dump into a LOCAL staging database.
#
# Staging is where backfills, replays and migrations are rehearsed against real
# data before they ever touch production (books spec, "Release safety"). It runs
# in its own Postgres 17 container — production's version — because a dump made
# by pg_dump 17 cannot be read by an older pg_restore ("unsupported version
# (1.16) in file header").
#
#   deploy/staging-restore.sh --file ~/Downloads/makhzan-…dump --confirm
#
# Then run the app against it (no SMTP_* set, so mail goes to the log):
#   DATABASE_URL=postgresql://makhzan:staging@127.0.0.1:5434/makhzan_staging pnpm dev
#
# DESTRUCTIVE for the staging database only: it is dropped and recreated on
# every run, so a re-run gives exactly what a fresh restore gives. The target
# name must contain "staging", so this can never be pointed at dev or prod.
# ---------------------------------------------------------------------------
set -Eeuo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONTAINER="${STAGING_CONTAINER:-makhzan-staging-db}"
VOLUME="${STAGING_VOLUME:-makhzan-staging-pgdata}"
PORT="${STAGING_PORT:-5434}"
PG_USER="makhzan"
PG_PASSWORD="staging"

FILE=""
TARGET_DB="makhzan_staging"
CONFIRM=0

log()  { printf '%s [staging] %s\n' "$(date -Is)" "$*"; }
fail() { printf '%s [staging] FATAL: %s\n' "$(date -Is)" "$*" >&2; exit 1; }
trap 'fail "aborted at line $LINENO (command: ${BASH_COMMAND})"' ERR

# Git Bash rewrites arguments that look like POSIX paths (/var/lib/…) into
# Windows paths before docker sees them. Inside this script, never do that.
export MSYS_NO_PATHCONV=1

usage() {
  cat <<'EOF'
Usage: deploy/staging-restore.sh --file <dump> [--database <name>] --confirm

  --file <path>       Dump produced by deploy/backup.sh (custom format, required)
  --database <name>   Staging database name (default makhzan_staging).
                      Must contain "staging".
  --confirm           Required. Without it, nothing happens.

Env: STAGING_CONTAINER, STAGING_VOLUME, STAGING_PORT (default 5434)
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --file)     FILE="${2:-}"; shift 2 ;;
    --database) TARGET_DB="${2:-}"; shift 2 ;;
    --confirm)  CONFIRM=1; shift ;;
    -h|--help)  usage; exit 0 ;;
    *)          usage; fail "unknown argument: $1" ;;
  esac
done

# --- guards: all of them run before anything is started or dropped ---------
[ "$CONFIRM" -eq 1 ] || { usage; fail "refusing to run without --confirm"; }
[ -n "$FILE" ] || { usage; fail "--file is required"; }
[ -r "$FILE" ] || fail "cannot read file: $FILE"
case "$TARGET_DB" in
  *staging*) ;;
  *) fail "database '$TARGET_DB' does not contain 'staging' — refusing (this script only ever drops staging)" ;;
esac
[[ "$TARGET_DB" =~ ^[a-z0-9_]+$ ]] || fail "database name must be lowercase letters, digits and _: '$TARGET_DB'"
[ "$(head -c 5 "$FILE")" = "PGDMP" ] || fail "$FILE is not a pg_dump custom-format file"
command -v docker >/dev/null || fail "docker not found"
docker info >/dev/null 2>&1 || fail "docker is not running — start Docker Desktop"

# --- container -------------------------------------------------------------
if [ -z "$(docker ps -q --filter "name=^${CONTAINER}$")" ]; then
  if [ -n "$(docker ps -aq --filter "name=^${CONTAINER}$")" ]; then
    log "starting existing container $CONTAINER"
    docker start "$CONTAINER" >/dev/null
  else
    log "creating container $CONTAINER (postgres:17-alpine on 127.0.0.1:$PORT)"
    docker run -d --name "$CONTAINER" \
      -e POSTGRES_USER="$PG_USER" -e POSTGRES_PASSWORD="$PG_PASSWORD" -e POSTGRES_DB=postgres \
      -p "127.0.0.1:${PORT}:5432" \
      -v "${VOLUME}:/var/lib/postgresql/data" \
      postgres:17-alpine >/dev/null
  fi
fi

for _ in $(seq 1 60); do
  docker exec "$CONTAINER" pg_isready -U "$PG_USER" -d postgres >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$CONTAINER" pg_isready -U "$PG_USER" -d postgres >/dev/null 2>&1 \
  || fail "postgres in $CONTAINER did not become ready"

psql_c() { docker exec -i "$CONTAINER" psql -v ON_ERROR_STOP=1 -U "$PG_USER" -d "$1" -tAc "$2"; }

# --- fresh database --------------------------------------------------------
# Drop and recreate rather than pg_restore --clean: --clean leaves behind any
# object the dump doesn't mention, so a re-run would be a merge, not a restore.
log "recreating database $TARGET_DB"
psql_c postgres "DROP DATABASE IF EXISTS \"$TARGET_DB\" WITH (FORCE)" >/dev/null
psql_c postgres "CREATE DATABASE \"$TARGET_DB\"" >/dev/null

# --- restore ---------------------------------------------------------------
log "restoring $FILE"
docker exec -i "$CONTAINER" pg_restore -U "$PG_USER" -d "$TARGET_DB" \
  --no-owner --no-acl --exit-on-error < "$FILE"

# --- bring the schema to this branch --------------------------------------
URL="postgresql://${PG_USER}:${PG_PASSWORD}@127.0.0.1:${PORT}/${TARGET_DB}"
log "prisma migrate deploy"
( cd "$REPO_ROOT" && DATABASE_URL="$URL" pnpm exec prisma migrate deploy )

# --- what landed -----------------------------------------------------------
for table in Invoice AccountTransaction CreditEntry StockMovement Product; do
  log "$(printf '%-20s %s rows' "$table" "$(psql_c "$TARGET_DB" "select count(*) from \"$table\"")")"
done
log "ready: $URL"
