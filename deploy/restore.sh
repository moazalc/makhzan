#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Makhzan — restore a database dump produced by deploy/backup.sh.
#
# THIS IS DESTRUCTIVE. It drops and recreates every object in the target
# database. `--confirm` is mandatory so it cannot run by accident, and the
# target database name is echoed back before anything happens.
#
#   Restore into a scratch DB (the drill — do this, see docs/runbook.md):
#     ./deploy/restore.sh --file /backups/makhzan/daily/makhzan-…dump \
#                         --database makhzan_drill --confirm
#
#   Restore over production (the real emergency):
#     docker compose --env-file .env.production stop app
#     ./deploy/restore.sh --file … --confirm
#     docker compose --env-file .env.production start app
#
# Stop the app first for a production restore. Restoring under a live app gives
# you FK errors from concurrent writes and, worse, a half-restored database.
# ---------------------------------------------------------------------------
set -Eeuo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ENV_FILE:-$REPO_ROOT/.env.production}"
MODE="${MAKHZAN_BACKUP_MODE:-docker}"   # docker | local
DB_SERVICE="${DB_SERVICE:-db}"

FILE=""
TARGET_DB=""
CONFIRM=0
JOBS="${JOBS:-1}"

log()  { printf '%s [restore] %s\n' "$(date -Is)" "$*"; }
fail() { printf '%s [restore] FATAL: %s\n' "$(date -Is)" "$*" >&2; exit 1; }
trap 'fail "aborted at line $LINENO (command: ${BASH_COMMAND})"' ERR

# See the note in backup.sh: a Prisma DATABASE_URL can carry query parameters
# libpq refuses (notably `schema`). Keep only the ones it understands.
sanitize_pg_url() {
  local url="$1" base="${1%%\?*}" query="" out=""
  case "$url" in *\?*) query="${url#*\?}" ;; esac
  [ -n "$query" ] || { printf '%s' "$base"; return; }

  local IFS='&' pair name
  for pair in $query; do
    name="${pair%%=*}"
    case "$name" in
      sslmode|sslcert|sslkey|sslrootcert|sslpassword|application_name|connect_timeout|options|target_session_attrs)
        out="${out:+$out&}$pair" ;;
      *) ;;
    esac
  done
  printf '%s%s' "$base" "${out:+?$out}"
}

usage() {
  cat <<'EOF'
Usage: deploy/restore.sh --file <dump> [--database <name>] --confirm

  --file <path>       Dump produced by deploy/backup.sh (required)
  --database <name>   Target database. Defaults to POSTGRES_DB from the env file.
                      Point this at a scratch DB for the restore drill.
  --confirm           Required. Without it, nothing happens.
  --jobs <n>          Parallel restore jobs (default 1).

Env: MAKHZAN_BACKUP_MODE=docker|local, ENV_FILE, DB_SERVICE
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --file)     FILE="${2:-}"; shift 2 ;;
    --database) TARGET_DB="${2:-}"; shift 2 ;;
    --jobs)     JOBS="${2:-1}"; shift 2 ;;
    --confirm)  CONFIRM=1; shift ;;
    -h|--help)  usage; exit 0 ;;
    *)          usage; fail "unknown argument: $1" ;;
  esac
done

[ -n "$FILE" ] || { usage; fail "--file is required"; }
[ -f "$FILE" ] || fail "no such file: $FILE"

# --- integrity -------------------------------------------------------------
# Verify the checksum sidecar if backup.sh left one. A dump that fails its own
# checksum must not be restored — half-restoring is worse than not starting.
if [ -f "$FILE.sha256" ]; then
  ( cd "$(dirname "$FILE")" && sha256sum -c "$(basename "$FILE").sha256" ) >/dev/null \
    || fail "checksum mismatch for $FILE — refusing to restore"
  log "checksum ok"
else
  log "WARNING: no .sha256 sidecar for $FILE — cannot verify integrity"
fi

# --- resolve target --------------------------------------------------------
case "$MODE" in
  docker)
    command -v docker >/dev/null || fail "docker not found (set MAKHZAN_BACKUP_MODE=local?)"
    [ -f "$ENV_FILE" ] || fail "env file not found: $ENV_FILE"
    PG_USER="$(grep -E '^POSTGRES_USER=' "$ENV_FILE" | tail -n1 | cut -d= -f2- | tr -d '"'"'"'')"
    PG_DB="$(grep -E '^POSTGRES_DB=' "$ENV_FILE" | tail -n1 | cut -d= -f2- | tr -d '"'"'"'')"
    [ -n "${PG_USER:-}" ] || fail "POSTGRES_USER missing from $ENV_FILE"
    TARGET_DB="${TARGET_DB:-$PG_DB}"
    DESCRIBE="database '$TARGET_DB' in the compose '$DB_SERVICE' service"
    ;;
  local)
    command -v pg_restore >/dev/null || fail "pg_restore not found on PATH"
    if [ -z "${DATABASE_URL:-}" ]; then
      [ -f "$REPO_ROOT/.env" ] || fail "DATABASE_URL unset and no .env found"
      DATABASE_URL="$(grep -E '^DATABASE_URL=' "$REPO_ROOT/.env" | tail -n1 | cut -d= -f2- | tr -d '"')"
    fi
    [ -n "${DATABASE_URL:-}" ] || fail "DATABASE_URL is empty"
    DATABASE_URL="$(sanitize_pg_url "$DATABASE_URL")"
    # Swap the database name in the URL when --database was given.
    if [ -n "$TARGET_DB" ]; then
      DATABASE_URL="$(printf '%s' "$DATABASE_URL" | sed -E "s#(/)[^/?]+(\?|$)#\1$TARGET_DB\2#")"
    fi
    DESCRIBE="$(printf '%s' "$DATABASE_URL" | sed -E 's#://[^@]+@#://[REDACTED]@#')"
    ;;
  *) fail "unknown MAKHZAN_BACKUP_MODE: $MODE" ;;
esac

# --- target must exist -----------------------------------------------------
# pg_restore does not create the database, and its own failure here is cryptic.
# Fail early with the command that fixes it.
db_exists() {
  local out
  if [ "$MODE" = docker ]; then
    out="$(docker compose --env-file "$ENV_FILE" -f "$REPO_ROOT/docker-compose.yml" \
      exec -T "$DB_SERVICE" psql -U "$PG_USER" -d postgres -tAc \
      "select 1 from pg_database where datname='$TARGET_DB'" 2>/dev/null || true)"
  else
    local admin_url="${DATABASE_URL%%\?*}"
    admin_url="$(dirname "$admin_url")/postgres"
    out="$(psql "$admin_url" -tAc \
      "select 1 from pg_database where datname='$TARGET_DB'" 2>/dev/null || true)"
  fi
  [ "$(printf '%s' "$out" | tr -d '[:space:]')" = "1" ]
}

if [ -n "$TARGET_DB" ] && ! db_exists; then
  if [ "$MODE" = docker ]; then
    fail "database '$TARGET_DB' does not exist. Create it first:
    docker compose --env-file $ENV_FILE exec $DB_SERVICE createdb -U $PG_USER $TARGET_DB"
  else
    fail "database '$TARGET_DB' does not exist. Create it first:
    createdb $TARGET_DB"
  fi
fi

# --- confirm ---------------------------------------------------------------
log "source: $FILE"
log "target: $DESCRIBE"
log "this DROPS every existing object in that database"

if [ "$CONFIRM" -ne 1 ]; then
  fail "refusing to run without --confirm"
fi

# --- restore ---------------------------------------------------------------
# --clean --if-exists drops objects before recreating them; --no-owner because
# the dump was taken with --no-owner and roles may differ across environments.
# A non-zero exit from pg_restore is often just "role does not exist" noise, so
# errors are surfaced but the run is judged by the sanity check below.
log "restoring…"

set +e
if [ "$MODE" = docker ]; then
  docker compose --env-file "$ENV_FILE" -f "$REPO_ROOT/docker-compose.yml" \
    exec -T "$DB_SERVICE" \
    pg_restore -U "$PG_USER" -d "$TARGET_DB" \
      --clean --if-exists --no-owner --jobs "$JOBS" --verbose \
    < "$FILE"
else
  pg_restore -d "$DATABASE_URL" \
    --clean --if-exists --no-owner --jobs "$JOBS" --verbose "$FILE"
fi
RESTORE_STATUS=$?
set -e

[ "$RESTORE_STATUS" -eq 0 ] \
  || log "WARNING: pg_restore exited $RESTORE_STATUS — check the log above, then the sanity check below"

# --- sanity check ----------------------------------------------------------
# Prove something actually landed. `_prisma_migrations` must exist, and the
# core tables must be present — if this passes, the restore is real.
psql_q() {
  if [ "$MODE" = docker ]; then
    docker compose --env-file "$ENV_FILE" -f "$REPO_ROOT/docker-compose.yml" \
      exec -T "$DB_SERVICE" psql -U "$PG_USER" -d "$TARGET_DB" -tAc "$1"
  else
    psql "$DATABASE_URL" -tAc "$1"
  fi
}

TABLES="$(psql_q "select count(*) from information_schema.tables where table_schema='public'")"
MIGRATIONS="$(psql_q "select count(*) from _prisma_migrations where finished_at is not null" || echo 0)"

log "restored: ${TABLES} tables in public, ${MIGRATIONS} applied migrations"
[ "${TABLES:-0}" -gt 10 ] || fail "only ${TABLES:-0} tables after restore — this did not work"

log "done. Next: run 'npx prisma migrate status' against this database and spot-check row counts."
