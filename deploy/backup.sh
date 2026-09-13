#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Makhzan — database + file-storage backup.
#
# Runs on the HOST (not inside a container) from cron/systemd. By default it
# shells into the compose `db` service to run pg_dump, which guarantees the
# dump tool matches the server version — the single most common cause of a
# backup that refuses to restore.
#
#   Docker deployment (default):  ./deploy/backup.sh
#   Local dev database:           MAKHZAN_BACKUP_MODE=local ./deploy/backup.sh
#   "Back up now" from the app:   deploy/backup-request.sh (via systemd)
#
# Layout under $BACKUP_ROOT — daily dumps, with Sunday/1st-of-month runs
# hardlinked into weekly/ and monthly/ so retention is a per-directory count
# and costs no extra disk:
#
#   daily/   makhzan-20260725-020000.dump(+.sha256)   keep 14
#   weekly/  (hardlink, Sundays)                      keep 8
#   monthly/ (hardlink, 1st of month)                 keep 12
#   manual/  "Back up now" from the app               keep 5, never promoted
#
# Two status files sit beside the tiers for Settings → Backups in the app
# (modules/backups/catalog.ts reads them; the app mounts this folder read-only):
#
#   running.json   exists only while a run holds the lock
#   last-run.json  the outcome of the most recent run — success OR failure
#
# Every run verifies the dump with `pg_restore --list` before pruning anything.
# Exits non-zero and logs loudly on any failure: a silent backup failure is
# worse than no backup at all.
#
# See docs/runbook.md for the restore procedure and the drill record.
# ---------------------------------------------------------------------------
set -Eeuo pipefail

# --- configuration ---------------------------------------------------------
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

BACKUP_ROOT="${BACKUP_ROOT:-/backups/makhzan}"
ENV_FILE="${ENV_FILE:-$REPO_ROOT/.env.production}"
MODE="${MAKHZAN_BACKUP_MODE:-docker}"       # docker | local
DB_SERVICE="${DB_SERVICE:-db}"
STORAGE_DIR="${STORAGE_DIR:-$REPO_ROOT/storage}"  # created in spec Phase 4

KEEP_DAILY="${KEEP_DAILY:-14}"
KEEP_WEEKLY="${KEEP_WEEKLY:-8}"
KEEP_MONTHLY="${KEEP_MONTHLY:-12}"
KEEP_MANUAL="${KEEP_MANUAL:-5}"

# scheduled = cron: lands in daily/ and is promoted to weekly/monthly.
# manual    = "Back up now": lands in manual/ and is never promoted, so five
#             presses in an afternoon cannot age five nightly dumps out of daily/.
TRIGGER="${MAKHZAN_BACKUP_TRIGGER:-scheduled}"
REQUESTED_BY="${MAKHZAN_BACKUP_REQUESTED_BY:-}"

# How long a second run waits for the one in progress before giving up.
LOCK_WAIT="${LOCK_WAIT:-1800}"

# The app container's group (Dockerfile: `addgroup -g 1001 nodejs`). It mounts
# BACKUP_ROOT read-only to list and download; no other host user may read a dump.
READER_GID="${BACKUP_READER_GID:-1001}"

HOLDS_LOCK=0
STARTED_AT="$(date -Is)"

log()  { printf '%s [backup] %s\n' "$(date -Is)" "$*"; }
fail() {
  printf '%s [backup] FATAL: %s\n' "$(date -Is)" "$*" >&2
  # Only the run holding the lock owns the status files. A run that never got
  # that far must not overwrite what the run in progress is about to report.
  if [ "$HOLDS_LOCK" = 1 ]; then
    record_last_run failed "" "" "$*" || true
  fi
  exit 1
}

# --- status files ----------------------------------------------------------
# A JSON string, or null when empty. Anything shaped like credentials in a URL
# is scrubbed first: this text ends up on a web page.
json_str() {
  [ -n "$1" ] || { printf 'null'; return; }
  printf '"%s"' "$(printf '%s' "$1" \
    | sed -e 's#://[^@/[:space:]]*@#://[REDACTED]@#g' -e 's/\\/\\\\/g' -e 's/"/\\"/g' \
    | tr '\n\r\t' '   ')"
}

# Written under a temp name and renamed, so the app never reads half a file.
write_status() {
  local target="$BACKUP_ROOT/$1"
  printf '%s\n' "$2" > "$target.tmp"
  chmod 0644 "$target.tmp"
  mv -f "$target.tmp" "$target"
}

# record_last_run <ok|failed> <file> <bytes> <error>
record_last_run() {
  write_status last-run.json "$(printf '{"status":"%s","trigger":"%s","requestedBy":%s,"startedAt":"%s","finishedAt":"%s","file":%s,"bytes":%s,"error":%s}' \
    "$1" "$TRIGGER" "$(json_str "$REQUESTED_BY")" "$STARTED_AT" "$(date -Is)" \
    "$(json_str "$2")" "${3:-null}" "$(json_str "$4")")"
}

# Let the app container read the backups, and nobody else. Only meaningful as
# root (the production cron); a developer's local run skips it.
share_with_app() {
  [ "$(id -u)" = 0 ] || return 0
  chgrp "$READER_GID" "$BACKUP_ROOT" "$BACKUP_ROOT"/{daily,weekly,monthly,manual}
  chmod 0750 "$BACKUP_ROOT" "$BACKUP_ROOT"/{daily,weekly,monthly,manual}
  find "$BACKUP_ROOT" -mindepth 2 -maxdepth 2 -type f \
    \( -name 'makhzan-*' -o -name 'storage-*' \) \
    -exec chgrp "$READER_GID" {} + -exec chmod 0640 {} +
}

# DATABASE_URL is a *Prisma* URL and may carry parameters libpq rejects outright
# ("invalid URI query parameter: schema"). Keep only the query parameters libpq
# understands. Dropping `schema` is safe for a backup: pg_dump takes every schema
# in the database by default, which is what we want.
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
      *) ;;  # schema, connection_limit, pgbouncer, pool_timeout… → dropped
    esac
  done
  printf '%s%s' "$base" "${out:+?$out}"
}

trap 'fail "aborted at line $LINENO (command: ${BASH_COMMAND})"' ERR

# --- preflight -------------------------------------------------------------
case "$TRIGGER" in
  scheduled|manual) ;;
  *) fail "unknown MAKHZAN_BACKUP_TRIGGER: $TRIGGER (expected scheduled|manual)" ;;
esac

mkdir -p "$BACKUP_ROOT"/{daily,weekly,monthly,manual}

# Writability is checked explicitly: cron runs as a different user than the one
# that created the directory more often than anyone expects.
[ -w "$BACKUP_ROOT/daily" ] || fail "$BACKUP_ROOT/daily is not writable by $(id -un)"

# --- lock ------------------------------------------------------------------
# One run at a time: the 2 AM cron and a "Back up now" must never interleave
# their dumps or their prune passes. A second run WAITS rather than failing —
# whoever pressed the button would rather get their backup late than not at all.
exec 9>"$BACKUP_ROOT/.lock"
if ! flock -w "$LOCK_WAIT" 9; then
  log "another backup still holds the lock after ${LOCK_WAIT}s — giving up"
  exit 75
fi
HOLDS_LOCK=1

# Taken after the lock, so a run that waited is stamped when it actually ran.
STARTED_AT="$(date -Is)"
STAMP="$(date +%Y%m%d-%H%M%S)"
DOW="$(date +%u)"   # 1..7, 7 = Sunday
DOM="$(date +%d)"

write_status running.json "$(printf '{"trigger":"%s","requestedBy":%s,"startedAt":"%s","pid":%s}' \
  "$TRIGGER" "$(json_str "$REQUESTED_BY")" "$STARTED_AT" "$$")"
trap 'rm -f "$BACKUP_ROOT/running.json"' EXIT

case "$MODE" in
  docker)
    command -v docker >/dev/null || fail "docker not found (set MAKHZAN_BACKUP_MODE=local?)"
    [ -f "$ENV_FILE" ] || fail "env file not found: $ENV_FILE (set ENV_FILE=…)"
    # POSTGRES_USER / POSTGRES_DB drive the dump; read them without exporting
    # every other secret in the file into this shell.
    PG_USER="$(grep -E '^POSTGRES_USER=' "$ENV_FILE" | tail -n1 | cut -d= -f2- | tr -d '"'"'"'')"
    PG_DB="$(grep -E '^POSTGRES_DB=' "$ENV_FILE" | tail -n1 | cut -d= -f2- | tr -d '"'"'"'')"
    [ -n "${PG_USER:-}" ] || fail "POSTGRES_USER missing from $ENV_FILE"
    [ -n "${PG_DB:-}" ]   || fail "POSTGRES_DB missing from $ENV_FILE"
    ;;
  local)
    command -v pg_dump >/dev/null || fail "pg_dump not found on PATH"
    if [ -z "${DATABASE_URL:-}" ]; then
      [ -f "$REPO_ROOT/.env" ] || fail "DATABASE_URL unset and no .env found"
      DATABASE_URL="$(grep -E '^DATABASE_URL=' "$REPO_ROOT/.env" | tail -n1 | cut -d= -f2- | tr -d '"')"
    fi
    [ -n "${DATABASE_URL:-}" ] || fail "DATABASE_URL is empty"
    DATABASE_URL="$(sanitize_pg_url "$DATABASE_URL")"
    ;;
  *) fail "unknown MAKHZAN_BACKUP_MODE: $MODE (expected docker|local)" ;;
esac

# --- dump + verify ---------------------------------------------------------
# Written to .part and renamed only after verification, so a partial file can
# never be mistaken for a usable backup by restore.sh or by a human.
#
# `pg_restore --list` reads the archive's table of contents. It doesn't prove
# the data restores, but it catches truncation and corruption, which is what
# actually goes wrong. Real proof is the restore drill in docs/runbook.md.
#
# In docker mode the dump is written and verified INSIDE the container, then
# copied out: a custom-format archive is not reliably verifiable through a pipe
# (pg_restore wants to seek), and the in-container tools are guaranteed to match
# the server version.
TIER_DIR=daily
if [ "$TRIGGER" = manual ]; then TIER_DIR=manual; fi

DUMP="$BACKUP_ROOT/$TIER_DIR/makhzan-$STAMP.dump"
PART="$DUMP.part"

log "starting ($MODE mode, $TRIGGER${REQUESTED_BY:+ by $REQUESTED_BY}) → $DUMP"

compose() {
  docker compose --env-file "$ENV_FILE" -f "$REPO_ROOT/docker-compose.yml" "$@"
}

if [ "$MODE" = docker ]; then
  IN_CONTAINER="/tmp/makhzan-$STAMP.dump"
  # Always clean up the container-side temp file, success or failure.
  cleanup_container() { compose exec -T "$DB_SERVICE" rm -f "$IN_CONTAINER" >/dev/null 2>&1 || true; }
  trap 'cleanup_container; fail "aborted at line $LINENO (command: ${BASH_COMMAND})"' ERR

  compose exec -T "$DB_SERVICE" \
    pg_dump -U "$PG_USER" -d "$PG_DB" --format=custom --compress=9 --no-owner \
    --file "$IN_CONTAINER"

  TOC_LINES="$(compose exec -T "$DB_SERVICE" pg_restore --list "$IN_CONTAINER" | grep -c ';' || true)"
  [ "${TOC_LINES:-0}" -gt 10 ] || fail "dump failed verification (only ${TOC_LINES:-0} TOC entries)"

  compose cp "$DB_SERVICE:$IN_CONTAINER" "$PART"
  cleanup_container
  trap 'fail "aborted at line $LINENO (command: ${BASH_COMMAND})"' ERR
else
  pg_dump "$DATABASE_URL" --format=custom --compress=9 --no-owner --file "$PART"
  TOC_LINES="$(pg_restore --list "$PART" | grep -c ';' || true)"
  [ "${TOC_LINES:-0}" -gt 10 ] || fail "dump failed verification (only ${TOC_LINES:-0} TOC entries)"
fi

BYTES="$(wc -c < "$PART" | tr -d ' ')"
[ "$BYTES" -gt 1024 ] || fail "dump is only ${BYTES} bytes — treating as failed"

mv "$PART" "$DUMP"
( cd "$(dirname "$DUMP")" && sha256sum "$(basename "$DUMP")" > "$(basename "$DUMP").sha256" )

log "dump ok — $(numfmt --to=iec "$BYTES" 2>/dev/null || echo "${BYTES}B"), ${TOC_LINES} TOC entries"

# --- file storage ----------------------------------------------------------
# The DB alone is not a full restore once logos/attachments exist (spec §6.3).
# Skipped silently while the directory doesn't exist yet (pre-Phase 4).
STORAGE_TAR="$BACKUP_ROOT/$TIER_DIR/storage-$STAMP.tar.gz"
if [ -d "$STORAGE_DIR" ]; then
  tar -czf "$STORAGE_TAR.part" -C "$(dirname "$STORAGE_DIR")" "$(basename "$STORAGE_DIR")"
  mv "$STORAGE_TAR.part" "$STORAGE_TAR"
  log "storage archived → $STORAGE_TAR"
else
  log "no storage dir at $STORAGE_DIR — skipping (expected before spec Phase 4)"
fi

# --- promote to weekly / monthly ------------------------------------------
# Hardlinks: same inode, so a 200 MB dump kept in three tiers costs 200 MB.
promote() {
  local tier="$1"
  for f in "$DUMP" "$DUMP.sha256" "$STORAGE_TAR"; do
    [ -f "$f" ] || continue
    ln -f "$f" "$BACKUP_ROOT/$tier/$(basename "$f")" 2>/dev/null \
      || cp "$f" "$BACKUP_ROOT/$tier/$(basename "$f")"   # different filesystem
  done
  log "promoted to $tier"
}

if [ "$TRIGGER" = scheduled ]; then
  [ "$DOW" = 7 ]   && promote weekly  || true
  [ "$DOM" = 01 ]  && promote monthly || true
fi

# --- prune -----------------------------------------------------------------
# Only ever prunes AFTER a verified successful dump, so a run of failures can
# never age out the last good backup.
prune() {
  local tier="$1" keep="$2" removed=0 pattern i
  # `find` (not a glob or `ls`) so an empty tier isn't an error — under `set -e`
  # plus `set -E`, a failing pipeline inside a process substitution fires the ERR
  # trap in the subshell and spams FATAL lines.
  for pattern in 'makhzan-*.dump' 'storage-*.tar.gz'; do
    local files=()
    while IFS= read -r f; do files+=("$f"); done < <(
      find "$BACKUP_ROOT/$tier" -maxdepth 1 -type f -name "$pattern" | sort -r
    )
    # Names sort chronologically (YYYYMMDD-HHMMSS), so reverse order = newest
    # first: keep the first $keep, delete the rest along with their sidecars.
    i="$keep"
    while [ "$i" -lt "${#files[@]}" ]; do
      rm -f "${files[$i]}" "${files[$i]}.sha256"
      removed=$((removed + 1))
      i=$((i + 1))
    done
  done

  [ "$removed" -gt 0 ] && log "pruned $removed file(s) from $tier" || true
}

prune daily   "$KEEP_DAILY"
prune weekly  "$KEEP_WEEKLY"
prune monthly "$KEEP_MONTHLY"
prune manual  "$KEEP_MANUAL"

share_with_app
record_last_run ok "$(basename "$DUMP")" "$BYTES" ""

log "done"
