# Backups Page Implementation Plan (Phase 1)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Settings → Backups page that shows every backup and whether backups are healthy, lets an admin press "Back up now", and lets a super admin download a backup — without ever giving the app the power to run docker or modify a backup.

**Architecture:** The host stays in charge of backups. `deploy/backup.sh` gains a lock, a `manual/` tier and two JSON status files. The app container mounts the backup folder **read-only** and reads files from it (`modules/backups/catalog.ts`). "Back up now" drops a request file into a separate writable folder, which a systemd path unit on the host turns into a run of `deploy/backup-request.sh`. Downloads stream through a route handler that names a backup by its timestamp, never by path.

**Tech Stack:** Next.js 16 (App Router, Server Components, Server Actions, Route Handlers), Prisma 7, PostgreSQL 17, Vitest 3 (integration tests against a real DB), Tailwind 4, Base UI, bash + systemd on an Ubuntu Hetzner VPS.

**Spec:** `docs/superpowers/specs/2026-09-13-backups-page-design.md` — decisions D1–D12.

## Global Constraints

- **The app never runs docker and never writes into the backup folder** (D4). Its only writable backup path is the requests folder.
- **Permission key:** `backups:read`, description `"View backups and start a backup now"` (D2). Page, overview and "Back up now" require it.
- **Download is super-admin-only** via `CurrentUser.isSuperAdmin` — not a permission key (D3).
- **Status files** in `BACKUP_ROOT`: `running.json`, `last-run.json`. **Request file**: `backup-now.json` in `BACKUP_REQUESTS_DIR` (D5, D6).
- **Tiers:** `daily` (14), `weekly` (8), `monthly` (12), `manual` (5). Manual is never promoted (D7).
- **Lock wait:** `LOCK_WAIT` default `1800` s; on timeout exit code **75**, status files untouched (D8).
- **Reader group:** gid `1001`, files `0640`, dirs `0750`, only when running as root (D9).
- **Stale threshold:** 26 hours. **Stale `running.json`:** ignored after 3 hours (D11).
- **Stamp format:** `^\d{8}-\d{6}$`; file names `makhzan-<stamp>.dump`, `storage-<stamp>.tar.gz`, `makhzan-<stamp>.dump.sha256` (D12).
- **Audit actions:** `backup.request`, `backup.download`; module label `backup` (D10).
- App env: `BACKUP_ROOT` (default `/app/backups` in production, `backups` otherwise) and `BACKUP_REQUESTS_DIR` (default `/app/backup-requests` in production, `backup-requests` otherwise). Both read at **call time**, not module load, so tests can point them at temp dirs.
- Arabic is the primary UI language. Every new string goes in **both** `lib/i18n/dictionaries/en.ts` and `lib/i18n/dictionaries/ar.ts` at the same key path; `ar` is typed as `Dictionary`, so a missing key fails `tsc`.
- Tests: integration tests against the real test DB, run serially. Command `pnpm vitest run <path>`; full suite `pnpm test`; lint `pnpm lint`; types `pnpm exec tsc --noEmit`.
- Work on branch `feat/backups-page`, not `master`. Commit messages end with the session's attribution trailer.
- `graphify` is referenced in CLAUDE.md but is not installed on this machine; skip `graphify update .`.
- **Out of scope (D1):** restore of any kind, offsite copy, failure notifications.

---

## File Structure

| File | Responsibility |
|---|---|
| `deploy/backup.sh` *(rewrite)* | Adds trigger (`scheduled`/`manual`), `manual/` tier, `flock`, `running.json`/`last-run.json`, app-group permissions. Everything else unchanged. |
| `deploy/backup-request.sh` *(new)* | Consumes `backup-now.json` and runs `backup.sh` as a manual backup. |
| `deploy/systemd/makhzan-backup-request.path` *(new)* | Watches for the request file. |
| `deploy/systemd/makhzan-backup-request.service` *(new)* | Runs `backup-request.sh`. |
| `tests/backups/backup-script.test.ts` *(new)* | Runs the real scripts in local mode against the test DB. |
| `modules/backups/catalog.ts` *(new)* | Pure filesystem reads: list backups, find a part, read status files, compute health. No auth, no env. |
| `tests/backups/catalog.test.ts` *(new)* | Catalog against temp dirs. |
| `lib/rbac/permissions.ts` *(modify)* | `backups:read`. |
| `lib/audit-actions.ts` *(modify)* | `backup.request`, `backup.download`, module label. |
| `modules/backups/service.ts` *(new)* | Env-resolved paths, permission checks, `getBackupsOverview`, `requestBackupNow` (command), `openBackupPart` (super admin + audit). |
| `tests/backups/service.test.ts` *(new)* | Permissions, request file, audit rows, download. |
| `modules/backups/actions.ts` *(new)* | `requestBackupAction` server action. |
| `app/api/backups/[stamp]/route.ts` *(new)* | Download stream. |
| `modules/backups/components/backup-now-button.tsx` *(new)* | Client button + polling while queued/running. |
| `modules/backups/components/backups-view.tsx` *(new)* | Server components: health banner, last-run card, backups table. |
| `app/(app)/settings/backups/page.tsx` *(new)* | The page. |
| `modules/settings/nav.ts` *(modify)* | Nav/hub entry. |
| `lib/i18n/dictionaries/{en,ar}.ts` *(modify)* | `backups` section. |
| `docker-compose.yml` *(modify)* | Env + read-only backups mount + writable requests mount. |
| `.gitignore`, `.dockerignore` *(modify)* | Keep local `backups/`, `backup-requests/` out of git and the image. |
| `DEPLOY.md`, `docs/runbook.md` *(modify)* | Folder setup, systemd install, page behaviour. |

---

## Task 1: Status files, manual tier and lock in the backup scripts

**Files:**
- Rewrite: `deploy/backup.sh`
- Create: `deploy/backup-request.sh`
- Create: `deploy/systemd/makhzan-backup-request.path`
- Create: `deploy/systemd/makhzan-backup-request.service`
- Test: `tests/backups/backup-script.test.ts`

**Interfaces:**
- Produces (read by Task 2): `$BACKUP_ROOT/last-run.json` =
  `{"status":"ok"|"failed","trigger":"scheduled"|"manual","requestedBy":string|null,"startedAt":ISO,"finishedAt":ISO,"file":string|null,"bytes":number|null,"error":string|null}`;
  `$BACKUP_ROOT/running.json` = `{"trigger":…,"requestedBy":…,"startedAt":ISO,"pid":number}` (present only during a run);
  tier dirs `daily/ weekly/ monthly/ manual/`.
- Produces (written by Task 3): the scripts consume `$BACKUP_REQUESTS_DIR/backup-now.json` = `{"requestedBy":string,"requestedAt":ISO}`.
- Env: `MAKHZAN_BACKUP_TRIGGER`, `MAKHZAN_BACKUP_REQUESTED_BY`, `KEEP_MANUAL`, `LOCK_WAIT`, `BACKUP_READER_GID`, `BACKUP_REQUESTS_DIR`.

- [ ] **Step 1: Write the failing script tests**

Create `tests/backups/backup-script.test.ts`:

```ts
import { execFile, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// The backups page believes whatever deploy/backup.sh writes, so the script's
// status files are a contract and are tested against the REAL script, in local
// mode, dumping the real test database. A mocked shell would prove nothing about
// the one thing that matters: that a failed 2 AM run actually says it failed.
// ---------------------------------------------------------------------------

const REPO = path.resolve(import.meta.dirname, "../..");
const BACKUP = path.join(REPO, "deploy/backup.sh");
const REQUEST = path.join(REPO, "deploy/backup-request.sh");

const HAS_TOOLS =
  spawnSync("sh", ["-c", "command -v pg_dump && command -v pg_restore && command -v flock"])
    .status === 0;

function run(script: string, env: Record<string, string>) {
  return new Promise<{ code: number; stderr: string }>((resolve) => {
    execFile(
      script,
      { env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...env } },
      (error, _stdout, stderr) => {
        const code = error ? Number((error as { code?: number }).code ?? 1) : 0;
        resolve({ code, stderr });
      },
    );
  });
}

async function waitFor(check: () => boolean, ms = 3000) {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe.skipIf(!HAS_TOOLS)("deploy/backup.sh status files", () => {
  let root: string;
  let requests: string;
  let holder: ChildProcess | null = null;

  const base = () => ({
    MAKHZAN_BACKUP_MODE: "local",
    BACKUP_ROOT: root,
    DATABASE_URL: process.env.DATABASE_URL ?? "",
    STORAGE_DIR: path.join(root, "no-storage"),
  });
  const lastRun = async () =>
    JSON.parse(await readFile(path.join(root, "last-run.json"), "utf8"));

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "mk-backup-script-"));
    requests = await mkdtemp(path.join(os.tmpdir(), "mk-backup-requests-"));
  });

  afterEach(async () => {
    holder?.kill();
    holder = null;
    await rm(root, { recursive: true, force: true });
    await rm(requests, { recursive: true, force: true });
  });

  it("records a successful scheduled run and removes running.json", async () => {
    const { code, stderr } = await run(BACKUP, base());
    expect(code, stderr).toBe(0);

    const daily = await readdir(path.join(root, "daily"));
    const dump = daily.find((name) => /^makhzan-\d{8}-\d{6}\.dump$/.test(name));
    expect(dump).toBeDefined();
    expect(await lastRun()).toMatchObject({
      status: "ok",
      trigger: "scheduled",
      requestedBy: null,
      file: dump,
      error: null,
    });
    expect(existsSync(path.join(root, "running.json"))).toBe(false);
  }, 60_000);

  it("keeps a manual run in its own tier so it never pushes out a nightly one", async () => {
    const { code, stderr } = await run(BACKUP, {
      ...base(),
      MAKHZAN_BACKUP_TRIGGER: "manual",
      MAKHZAN_BACKUP_REQUESTED_BY: "owner@example.test",
    });
    expect(code, stderr).toBe(0);

    const manual = await readdir(path.join(root, "manual"));
    expect(manual.some((name) => name.endsWith(".dump"))).toBe(true);
    expect(await readdir(path.join(root, "daily"))).toEqual([]);
    expect(await lastRun()).toMatchObject({
      status: "ok",
      trigger: "manual",
      requestedBy: "owner@example.test",
    });
  }, 60_000);

  it("records a failure, without leaking the connection string", async () => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    url.pathname = "/makhzan_test_does_not_exist";
    const { code } = await run(BACKUP, { ...base(), DATABASE_URL: url.toString() });
    expect(code).not.toBe(0);

    const status = await lastRun();
    expect(status).toMatchObject({ status: "failed", file: null, bytes: null });
    expect(status.error).toBeTruthy();
    if (url.password) expect(status.error).not.toContain(url.password);
    expect(existsSync(path.join(root, "running.json"))).toBe(false);
  }, 60_000);

  it("gives up on a run that still holds the lock, without touching the status files", async () => {
    const lock = path.join(root, ".lock");
    holder = spawn("flock", [lock, "sleep", "5"]);
    await waitFor(() => spawnSync("flock", ["-n", lock, "true"]).status !== 0);

    const { code } = await run(BACKUP, { ...base(), LOCK_WAIT: "1" });
    expect(code).toBe(75);
    expect(existsSync(path.join(root, "last-run.json"))).toBe(false);
    expect(existsSync(path.join(root, "running.json"))).toBe(false);
  }, 30_000);

  it("backup-request.sh consumes a queued request and runs a manual backup for it", async () => {
    await writeFile(
      path.join(requests, "backup-now.json"),
      JSON.stringify({ requestedBy: "owner@example.test", requestedAt: new Date().toISOString() }),
    );
    const { code, stderr } = await run(REQUEST, { ...base(), BACKUP_REQUESTS_DIR: requests });
    expect(code, stderr).toBe(0);

    expect(existsSync(path.join(requests, "backup-now.json"))).toBe(false);
    expect(await lastRun()).toMatchObject({
      status: "ok",
      trigger: "manual",
      requestedBy: "owner@example.test",
    });
  }, 60_000);

  it("backup-request.sh does nothing when no request is waiting", async () => {
    const { code } = await run(REQUEST, { ...base(), BACKUP_REQUESTS_DIR: requests });
    expect(code).toBe(0);
    expect(existsSync(path.join(root, "last-run.json"))).toBe(false);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm vitest run tests/backups/backup-script.test.ts`
Expected: FAIL. `last-run.json` doesn't exist (ENOENT), there's no `manual/` directory, the lock test exits 0 instead of 75, and `backup-request.sh` can't be spawned (ENOENT).

- [ ] **Step 3: Rewrite `deploy/backup.sh`**

Replace the whole file with:

```bash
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
```

- [ ] **Step 4: Create `deploy/backup-request.sh`**

```bash
#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Makhzan — run a backup the app asked for ("Back up now").
#
# The app cannot run docker and must never be able to. All it does is drop
# backup-now.json into BACKUP_REQUESTS_DIR (modules/backups/service.ts). The
# systemd path unit deploy/systemd/makhzan-backup-request.path notices the file
# and runs this script, as root, on the host.
#
# The request is consumed BEFORE the backup starts, so a run that fails is not
# retried in a loop by the path unit; the failure lands in last-run.json and the
# page shows it.
# ---------------------------------------------------------------------------
set -Eeuo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REQUESTS_DIR="${BACKUP_REQUESTS_DIR:-$REPO_ROOT/backup-requests}"
REQUEST="$REQUESTS_DIR/backup-now.json"

[ -f "$REQUEST" ] || exit 0

# Who pressed the button, for last-run.json. The app wrote this file, so it is
# treated as untrusted: take one email-shaped value and nothing else.
REQUESTED_BY="$(sed -n 's/.*"requestedBy"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$REQUEST" \
  | head -n1 | tr -cd 'A-Za-z0-9@._+-')"
rm -f "$REQUEST"

printf '%s [backup-request] manual backup requested by %s\n' "$(date -Is)" "${REQUESTED_BY:-unknown}"
MAKHZAN_BACKUP_TRIGGER=manual MAKHZAN_BACKUP_REQUESTED_BY="$REQUESTED_BY" \
  exec "$REPO_ROOT/deploy/backup.sh"
```

Then make it executable:

```bash
chmod +x deploy/backup-request.sh
```

- [ ] **Step 5: Create the systemd units**

`deploy/systemd/makhzan-backup-request.path`:

```ini
# Watches for a "Back up now" request dropped by the app.
# Install: see DEPLOY.md, "Backups page".
[Unit]
Description=Watch for a Makhzan "Back up now" request

[Path]
PathExists=/opt/makhzan/backup-requests/backup-now.json
Unit=makhzan-backup-request.service

[Install]
WantedBy=multi-user.target
```

`deploy/systemd/makhzan-backup-request.service`:

```ini
# Runs one manual backup for the request the .path unit found.
[Unit]
Description=Run a Makhzan backup requested from the app

[Service]
Type=oneshot
WorkingDirectory=/opt/makhzan
Environment=BACKUP_ROOT=/backups/makhzan
Environment=BACKUP_REQUESTS_DIR=/opt/makhzan/backup-requests
ExecStart=/opt/makhzan/deploy/backup-request.sh
StandardOutput=append:/var/log/makhzan-backup.log
StandardError=append:/var/log/makhzan-backup.log
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `pnpm vitest run tests/backups/backup-script.test.ts`
Expected: PASS, 6 tests.

Also run: `bash -n deploy/backup.sh && bash -n deploy/backup-request.sh`
Expected: no output (syntax OK).

- [ ] **Step 7: Commit**

```bash
git add deploy/backup.sh deploy/backup-request.sh deploy/systemd tests/backups/backup-script.test.ts
git commit -m "feat(backups): status files, manual tier and lock in backup.sh"
```

---

## Task 2: Backup catalog (filesystem reads)

**Files:**
- Create: `modules/backups/catalog.ts`
- Test: `tests/backups/catalog.test.ts`

**Interfaces:**
- Consumes: the files and JSON shapes produced in Task 1.
- Produces:
  ```ts
  export const BACKUP_TIERS: readonly ["daily", "weekly", "monthly", "manual"];
  export type BackupTier = "daily" | "weekly" | "monthly" | "manual";
  export type BackupPart = "db" | "files";
  export type RunState = "idle" | "queued" | "running";
  export type BackupHealth = "ok" | "stale" | "failed" | "empty" | "unmounted";
  export type BackupEntry = { stamp: string; takenAt: Date; tiers: BackupTier[]; dbBytes: number; filesBytes: number | null; hasChecksum: boolean };
  export type LastRun = { status: "ok" | "failed"; trigger: "scheduled" | "manual"; requestedBy: string | null; startedAt: Date; finishedAt: Date; file: string | null; bytes: number | null; error: string | null };
  export const STAMP_RE: RegExp;           // /^\d{8}-\d{6}$/
  export const STALE_AFTER_MS: number;     // 26 h
  export const RUNNING_STALE_MS: number;   // 3 h
  export const REQUEST_FILE: "backup-now.json";
  export function partFileName(stamp: string, part: BackupPart): string;
  export function isMounted(root: string): Promise<boolean>;
  export function listBackups(root: string): Promise<BackupEntry[]>;          // newest stamp first
  export function findBackupPart(root: string, stamp: string, part: BackupPart): Promise<{ path: string; size: number; fileName: string } | null>;
  export function readLastRun(root: string): Promise<LastRun | null>;
  export function readRunState(root: string, requestsDir: string, now?: Date): Promise<RunState>;
  export function backupHealth(input: { mounted: boolean; entries: BackupEntry[]; lastRun: LastRun | null; now: Date }): BackupHealth;
  ```

- [ ] **Step 1: Write the failing tests**

Create `tests/backups/catalog.test.ts`:

```ts
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  backupHealth,
  findBackupPart,
  isMounted,
  listBackups,
  readLastRun,
  readRunState,
  REQUEST_FILE,
  STALE_AFTER_MS,
  type BackupEntry,
  type LastRun,
} from "@/modules/backups/catalog";

// ---------------------------------------------------------------------------
// The catalog reads what deploy/backup.sh leaves on disk. Everything here is
// about tolerating a folder the app does not control: half-written files,
// hardlinked copies in several tiers, a status file from a killed run, and a
// URL segment that is trying to be a path.
// ---------------------------------------------------------------------------

let root: string;
let requests: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "mk-backups-"));
  requests = await mkdtemp(path.join(os.tmpdir(), "mk-requests-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(requests, { recursive: true, force: true });
});

async function put(tier: string, name: string, bytes = 10, mtime?: Date) {
  const dir = path.join(root, tier);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, name);
  await writeFile(file, Buffer.alloc(bytes));
  if (mtime) await utimes(file, mtime, mtime);
  return file;
}

describe("listBackups", () => {
  it("returns nothing for a folder that is not there", async () => {
    const missing = path.join(root, "not-mounted");
    expect(await isMounted(missing)).toBe(false);
    expect(await listBackups(missing)).toEqual([]);
  });

  it("folds one backup kept in several tiers into one entry, newest first", async () => {
    const taken = new Date("2026-09-06T02:00:00Z");
    await put("daily", "makhzan-20260906-020000.dump", 2048, taken);
    await put("daily", "makhzan-20260906-020000.dump.sha256", 90);
    await put("daily", "storage-20260906-020000.tar.gz", 512);
    await put("weekly", "makhzan-20260906-020000.dump", 2048, taken);
    await put("daily", "makhzan-20260907-020000.dump", 4096);

    const entries = await listBackups(root);

    expect(await isMounted(root)).toBe(true);
    expect(entries.map((e) => e.stamp)).toEqual(["20260907-020000", "20260906-020000"]);
    expect(entries[1]).toEqual({
      stamp: "20260906-020000",
      takenAt: taken,
      tiers: ["daily", "weekly"],
      dbBytes: 2048,
      filesBytes: 512,
      hasChecksum: true,
    });
    expect(entries[0]).toMatchObject({
      tiers: ["daily"],
      dbBytes: 4096,
      filesBytes: null,
      hasChecksum: false,
    });
  });

  it("lists manual backups and ignores half-written and unrelated files", async () => {
    await put("manual", "makhzan-20260912-143000.dump");
    await put("daily", "makhzan-20260912-020000.dump.part");
    await put("daily", "notes.txt");

    const entries = await listBackups(root);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ stamp: "20260912-143000", tiers: ["manual"] });
  });
});

describe("findBackupPart", () => {
  it("finds the database dump and the files archive by stamp", async () => {
    const dump = await put("weekly", "makhzan-20260906-020000.dump", 300);
    const tar = await put("weekly", "storage-20260906-020000.tar.gz", 200);

    expect(await findBackupPart(root, "20260906-020000", "db")).toEqual({
      path: dump,
      size: 300,
      fileName: "makhzan-20260906-020000.dump",
    });
    expect(await findBackupPart(root, "20260906-020000", "files")).toEqual({
      path: tar,
      size: 200,
      fileName: "storage-20260906-020000.tar.gz",
    });
  });

  it("refuses anything that is not a stamp, so a URL can never name a path", async () => {
    await put("daily", "makhzan-20260906-020000.dump");
    for (const bad of [
      "../daily/makhzan-20260906-020000",
      "20260906-02000",
      "20260906-020000/..",
      "",
    ]) {
      expect(await findBackupPart(root, bad, "db")).toBeNull();
    }
  });

  it("returns null for a stamp with no file", async () => {
    expect(await findBackupPart(root, "20260101-020000", "db")).toBeNull();
  });
});

describe("readLastRun", () => {
  it("parses the status file backup.sh writes", async () => {
    await writeFile(
      path.join(root, "last-run.json"),
      JSON.stringify({
        status: "failed",
        trigger: "manual",
        requestedBy: "owner@example.test",
        startedAt: "2026-09-12T14:30:00+00:00",
        finishedAt: "2026-09-12T14:30:05+00:00",
        file: null,
        bytes: null,
        error: "dump failed verification",
      }),
    );

    expect(await readLastRun(root)).toEqual({
      status: "failed",
      trigger: "manual",
      requestedBy: "owner@example.test",
      startedAt: new Date("2026-09-12T14:30:00Z"),
      finishedAt: new Date("2026-09-12T14:30:05Z"),
      file: null,
      bytes: null,
      error: "dump failed verification",
    });
  });

  it("treats a missing or corrupt status file as no information", async () => {
    expect(await readLastRun(root)).toBeNull();
    await writeFile(path.join(root, "last-run.json"), "{not json");
    expect(await readLastRun(root)).toBeNull();
    await writeFile(path.join(root, "last-run.json"), JSON.stringify({ status: "maybe" }));
    expect(await readLastRun(root)).toBeNull();
  });
});

describe("readRunState", () => {
  const now = new Date("2026-09-12T15:00:00Z");

  it("is idle with nothing on disk", async () => {
    expect(await readRunState(root, requests, now)).toBe("idle");
  });

  it("is queued while a request waits to be picked up", async () => {
    await writeFile(path.join(requests, REQUEST_FILE), "{}");
    expect(await readRunState(root, requests, now)).toBe("queued");
  });

  it("is running while a fresh running.json exists, even with a request queued", async () => {
    await writeFile(path.join(requests, REQUEST_FILE), "{}");
    await writeFile(
      path.join(root, "running.json"),
      JSON.stringify({ startedAt: "2026-09-12T14:59:00Z" }),
    );
    expect(await readRunState(root, requests, now)).toBe("running");
  });

  it("ignores a running.json left behind by a run killed hours ago", async () => {
    await writeFile(
      path.join(root, "running.json"),
      JSON.stringify({ startedAt: "2026-09-12T09:00:00Z" }),
    );
    expect(await readRunState(root, requests, now)).toBe("idle");
  });
});

describe("backupHealth", () => {
  const now = new Date("2026-09-12T15:00:00Z");
  const entry = (takenAt: Date): BackupEntry => ({
    stamp: "20260912-020000",
    takenAt,
    tiers: ["daily"],
    dbBytes: 1,
    filesBytes: null,
    hasChecksum: true,
  });
  const run = (status: LastRun["status"], finishedAt: Date): LastRun => ({
    status,
    trigger: "scheduled",
    requestedBy: null,
    startedAt: finishedAt,
    finishedAt,
    file: null,
    bytes: null,
    error: status === "failed" ? "boom" : null,
  });

  it("is unmounted when the app cannot see the folder", () => {
    expect(backupHealth({ mounted: false, entries: [], lastRun: null, now })).toBe("unmounted");
  });

  it("is empty when the folder has no backups", () => {
    expect(backupHealth({ mounted: true, entries: [], lastRun: null, now })).toBe("empty");
  });

  it("is ok with a backup from last night", () => {
    const takenAt = new Date(now.getTime() - 13 * 3600_000);
    expect(backupHealth({ mounted: true, entries: [entry(takenAt)], lastRun: null, now })).toBe("ok");
  });

  it("is stale once the newest backup is older than 26 hours", () => {
    const takenAt = new Date(now.getTime() - STALE_AFTER_MS - 1000);
    expect(backupHealth({ mounted: true, entries: [entry(takenAt)], lastRun: null, now })).toBe("stale");
  });

  it("is failed when the last run failed after the newest backup", () => {
    expect(
      backupHealth({
        mounted: true,
        entries: [entry(new Date("2026-09-11T02:00:00Z"))],
        lastRun: run("failed", new Date("2026-09-12T02:00:30Z")),
        now,
      }),
    ).toBe("failed");
  });

  it("is failed, not empty, when the very first run failed", () => {
    expect(
      backupHealth({ mounted: true, entries: [], lastRun: run("failed", now), now }),
    ).toBe("failed");
  });

  it("is ok when a backup succeeded after the failure", () => {
    expect(
      backupHealth({
        mounted: true,
        entries: [entry(new Date("2026-09-12T14:00:00Z"))],
        lastRun: run("failed", new Date("2026-09-12T02:00:30Z")),
        now,
      }),
    ).toBe("ok");
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm vitest run tests/backups/catalog.test.ts`
Expected: FAIL with `Failed to resolve import "@/modules/backups/catalog"`.

- [ ] **Step 3: Implement `modules/backups/catalog.ts`**

```ts
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

// ---------------------------------------------------------------------------
// Read-only view of the folder deploy/backup.sh writes. No auth and no env here:
// every function takes the root it reads, so the service decides WHERE and WHO,
// and this decides only WHAT is on disk.
//
// The folder is mounted read-only into the app container and is owned by the
// host's cron job, so everything below expects to find a mess: `.part` files
// mid-run, the same backup hardlinked into three tiers, a status file from a run
// that was killed, and nothing at all on a machine where the mount is missing.
// ---------------------------------------------------------------------------

export const BACKUP_TIERS = ["daily", "weekly", "monthly", "manual"] as const;
export type BackupTier = (typeof BACKUP_TIERS)[number];
export type BackupPart = "db" | "files";
export type RunState = "idle" | "queued" | "running";
export type BackupHealth = "ok" | "stale" | "failed" | "empty" | "unmounted";

/** The backup's identity: `date +%Y%m%d-%H%M%S` from backup.sh. */
export const STAMP_RE = /^\d{8}-\d{6}$/;
const DUMP_RE = /^makhzan-(\d{8}-\d{6})\.dump$/;

/** A nightly job that is a couple of hours late is not yet an alarm. */
export const STALE_AFTER_MS = 26 * 60 * 60 * 1000;
/** A running.json older than this belongs to a run that was killed. */
export const RUNNING_STALE_MS = 3 * 60 * 60 * 1000;
/** Dropped by the app, consumed by deploy/backup-request.sh. */
export const REQUEST_FILE = "backup-now.json";

export type BackupEntry = {
  stamp: string;
  /** The dump's mtime — correct whatever timezone the host's `date` used. */
  takenAt: Date;
  /** Every tier holding this backup; a Sunday dump is daily AND weekly. */
  tiers: BackupTier[];
  dbBytes: number;
  /** The storage tar from the same run; null before storage existed. */
  filesBytes: number | null;
  hasChecksum: boolean;
};

export type LastRun = {
  status: "ok" | "failed";
  trigger: "scheduled" | "manual";
  requestedBy: string | null;
  startedAt: Date;
  finishedAt: Date;
  file: string | null;
  bytes: number | null;
  error: string | null;
};

export function partFileName(stamp: string, part: BackupPart): string {
  return part === "db" ? `makhzan-${stamp}.dump` : `storage-${stamp}.tar.gz`;
}

async function statFile(file: string) {
  try {
    const info = await stat(file);
    return info.isFile() ? info : null;
  } catch {
    return null;
  }
}

export async function isMounted(root: string): Promise<boolean> {
  try {
    return (await stat(root)).isDirectory();
  } catch {
    return false;
  }
}

export async function listBackups(root: string): Promise<BackupEntry[]> {
  const byStamp = new Map<string, BackupEntry>();

  for (const tier of BACKUP_TIERS) {
    const dir = path.join(root, tier);
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      continue; // a tier that doesn't exist yet is not an error
    }

    for (const name of names) {
      const stamp = DUMP_RE.exec(name)?.[1];
      if (!stamp) continue;

      // Hardlinks: the weekly copy IS the daily one, so it is one backup kept
      // twice, not two backups.
      const existing = byStamp.get(stamp);
      if (existing) {
        existing.tiers.push(tier);
        continue;
      }

      const dump = await statFile(path.join(dir, name));
      if (!dump) continue;
      const files = await statFile(path.join(dir, partFileName(stamp, "files")));
      const checksum = await statFile(path.join(dir, `${name}.sha256`));

      byStamp.set(stamp, {
        stamp,
        takenAt: dump.mtime,
        tiers: [tier],
        dbBytes: dump.size,
        filesBytes: files?.size ?? null,
        hasChecksum: checksum !== null,
      });
    }
  }

  return [...byStamp.values()].sort((a, b) => b.stamp.localeCompare(a.stamp));
}

/**
 * Resolve one downloadable file. The stamp comes from a URL, so it is matched
 * against STAMP_RE before it goes anywhere near `path.join`: the only names this
 * can ever build are the two fixed shapes in `partFileName`.
 */
export async function findBackupPart(
  root: string,
  stamp: string,
  part: BackupPart,
): Promise<{ path: string; size: number; fileName: string } | null> {
  if (!STAMP_RE.test(stamp)) return null;
  const fileName = partFileName(stamp, part);

  for (const tier of BACKUP_TIERS) {
    const full = path.join(root, tier, fileName);
    const info = await statFile(full);
    if (info) return { path: full, size: info.size, fileName };
  }
  return null;
}

async function readJson(file: string): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = JSON.parse(await readFile(file, "utf8"));
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function toDate(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

export async function readLastRun(root: string): Promise<LastRun | null> {
  const raw = await readJson(path.join(root, "last-run.json"));
  if (!raw) return null;

  const startedAt = toDate(raw.startedAt);
  const finishedAt = toDate(raw.finishedAt);
  if ((raw.status !== "ok" && raw.status !== "failed") || !startedAt || !finishedAt) {
    return null;
  }

  return {
    status: raw.status,
    trigger: raw.trigger === "manual" ? "manual" : "scheduled",
    requestedBy: nonEmpty(raw.requestedBy),
    startedAt,
    finishedAt,
    file: nonEmpty(raw.file),
    bytes: typeof raw.bytes === "number" ? raw.bytes : null,
    error: nonEmpty(raw.error),
  };
}

export async function readRunState(
  root: string,
  requestsDir: string,
  now: Date = new Date(),
): Promise<RunState> {
  const running = await readJson(path.join(root, "running.json"));
  const startedAt = toDate(running?.startedAt);
  if (startedAt && now.getTime() - startedAt.getTime() < RUNNING_STALE_MS) return "running";

  if (await statFile(path.join(requestsDir, REQUEST_FILE))) return "queued";
  return "idle";
}

export function backupHealth({
  mounted,
  entries,
  lastRun,
  now,
}: {
  mounted: boolean;
  entries: BackupEntry[];
  lastRun: LastRun | null;
  now: Date;
}): BackupHealth {
  if (!mounted) return "unmounted";

  const newest = entries.reduce<Date | null>(
    (latest, entry) => (!latest || entry.takenAt > latest ? entry.takenAt : latest),
    null,
  );

  // A failure only matters if nothing has succeeded since.
  if (lastRun?.status === "failed" && (!newest || lastRun.finishedAt > newest)) return "failed";
  if (!newest) return "empty";
  return now.getTime() - newest.getTime() > STALE_AFTER_MS ? "stale" : "ok";
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm vitest run tests/backups/catalog.test.ts`
Expected: PASS, 19 tests.

- [ ] **Step 5: Commit**

```bash
git add modules/backups/catalog.ts tests/backups/catalog.test.ts
git commit -m "feat(backups): read backups and run status from the backup folder"
```

---

## Task 3: Backups service — permission, audit, overview, request, download

**Files:**
- Modify: `lib/rbac/permissions.ts` (after `"audit:read"`)
- Modify: `lib/audit-actions.ts` (`AUDIT_ACTIONS` before `"export.run"`; `AUDIT_MODULE_LABELS` before `export`)
- Create: `modules/backups/service.ts`
- Test: `tests/backups/service.test.ts`

**Interfaces:**
- Consumes (Task 2): `BackupEntry`, `BackupHealth`, `BackupPart`, `LastRun`, `RunState`, `REQUEST_FILE`, `backupHealth`, `findBackupPart`, `isMounted`, `listBackups`, `readLastRun`, `readRunState`.
- Produces:
  ```ts
  // lib/rbac/permissions.ts
  "backups:read"
  // lib/audit-actions.ts
  "backup.request" | "backup.download"
  // modules/backups/service.ts
  export function backupRoot(): string;
  export function backupRequestsDir(): string;
  export class BackupError extends Error { readonly code: "REQUESTS_UNAVAILABLE" }
  export class SuperAdminOnlyError extends Error {}
  export type BackupRequestOutcome = "queued" | "already-queued" | "running";
  export type BackupsOverview = { mounted: boolean; health: BackupHealth; entries: BackupEntry[]; lastRun: LastRun | null; runState: RunState; canDownload: boolean };
  export function getBackupsOverview(): Promise<BackupsOverview>;
  export const requestBackupNow: (input: Record<string, never>) => Promise<BackupRequestOutcome>;
  export type BackupDownload = { body: ReadableStream; size: number; fileName: string };
  export function openBackupPart(stamp: string, part: BackupPart): Promise<BackupDownload | null>;
  ```

- [ ] **Step 1: Write the failing tests**

Create `tests/backups/service.test.ts`:

```ts
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { REQUEST_FILE } from "@/modules/backups/catalog";
import {
  BackupError,
  getBackupsOverview,
  openBackupPart,
  requestBackupNow,
  SuperAdminOnlyError,
} from "@/modules/backups/service";

// ---------------------------------------------------------------------------
// Three promises: seeing backups takes `backups:read`; pressing "Back up now"
// leaves exactly one request and a record of who pressed it; and a download —
// the whole company's books leaving the server — is super-admin-only and never
// happens without an audit row saying who took it.
// ---------------------------------------------------------------------------

const STAMP = "20260912-020000";
const DUMP_BYTES = "PGDMP-fake-dump-bytes"; // 21 bytes

let root: string;
let requests: string;
const saved = {
  root: process.env.BACKUP_ROOT,
  requests: process.env.BACKUP_REQUESTS_DIR,
};

function restoreEnv(key: "BACKUP_ROOT" | "BACKUP_REQUESTS_DIR", value: string | undefined) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

beforeEach(async () => {
  await resetDb();
  root = await mkdtemp(path.join(os.tmpdir(), "mk-backups-svc-"));
  requests = await mkdtemp(path.join(os.tmpdir(), "mk-requests-svc-"));
  process.env.BACKUP_ROOT = root;
  process.env.BACKUP_REQUESTS_DIR = requests;
});

afterEach(async () => {
  restoreEnv("BACKUP_ROOT", saved.root);
  restoreEnv("BACKUP_REQUESTS_DIR", saved.requests);
  await rm(root, { recursive: true, force: true });
  await rm(requests, { recursive: true, force: true });
});

async function seedBackup() {
  await mkdir(path.join(root, "daily"), { recursive: true });
  await writeFile(path.join(root, "daily", `makhzan-${STAMP}.dump`), DUMP_BYTES);
}

function auditRows(action: string) {
  return prisma.auditLog.findMany({ where: { action }, orderBy: { at: "asc" } });
}

describe("getBackupsOverview", () => {
  it("requires backups:read", async () => {
    await asUser([]);
    await expect(getBackupsOverview()).rejects.toThrow(ForbiddenError);
  });

  it("lists backups, and offers downloads only to a super admin", async () => {
    await seedBackup();

    await asUser(["backups:read"]);
    const overview = await getBackupsOverview();
    expect(overview).toMatchObject({ mounted: true, runState: "idle", canDownload: false });
    expect(overview.entries.map((e) => e.stamp)).toEqual([STAMP]);

    await asSuperAdmin();
    expect((await getBackupsOverview()).canDownload).toBe(true);
  });

  it("says the folder is unmounted rather than showing an empty list", async () => {
    process.env.BACKUP_ROOT = path.join(root, "not-mounted");
    await asUser(["backups:read"]);
    expect(await getBackupsOverview()).toMatchObject({
      mounted: false,
      health: "unmounted",
      entries: [],
      runState: "idle",
    });
  });
});

describe("requestBackupNow", () => {
  it("drops one request naming who asked, and audits it", async () => {
    const viewer = await asUser(["backups:read"], { email: "owner@example.test" });

    expect(await requestBackupNow({})).toBe("queued");

    const request = JSON.parse(await readFile(path.join(requests, REQUEST_FILE), "utf8"));
    expect(request.requestedBy).toBe("owner@example.test");
    const rows = await auditRows("backup.request");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      result: "OK",
      userId: viewer.id,
      entityType: "Backup",
      meta: { outcome: "queued" },
    });
  });

  it("does not queue a second request on top of the first", async () => {
    await asUser(["backups:read"]);
    await requestBackupNow({});
    expect(await requestBackupNow({})).toBe("already-queued");
  });

  it("does not queue while a backup is running", async () => {
    await writeFile(
      path.join(root, "running.json"),
      JSON.stringify({ startedAt: new Date().toISOString() }),
    );
    await asUser(["backups:read"]);

    expect(await requestBackupNow({})).toBe("running");
    await expect(readFile(path.join(requests, REQUEST_FILE))).rejects.toThrow();
  });

  it("is refused, and recorded, without the permission", async () => {
    await asUser([]);

    await expect(requestBackupNow({})).rejects.toThrow(ForbiddenError);

    expect((await auditRows("backup.request"))[0]).toMatchObject({ result: "FORBIDDEN" });
    await expect(readFile(path.join(requests, REQUEST_FILE))).rejects.toThrow();
  });

  it("reports a server that has no requests folder", async () => {
    process.env.BACKUP_REQUESTS_DIR = path.join(requests, "missing");
    await asUser(["backups:read"]);
    await expect(requestBackupNow({})).rejects.toThrow(BackupError);
  });
});

describe("openBackupPart", () => {
  it("is super-admin-only, even for someone who can see the page", async () => {
    await seedBackup();
    await asUser(["backups:read"]);

    await expect(openBackupPart(STAMP, "db")).rejects.toThrow(SuperAdminOnlyError);

    expect((await auditRows("backup.download"))[0]).toMatchObject({
      result: "FORBIDDEN",
      entityRef: STAMP,
    });
  });

  it("streams the dump to a super admin and records who took it", async () => {
    await seedBackup();
    const admin = await asSuperAdmin();

    const file = await openBackupPart(STAMP, "db");

    expect(file).not.toBeNull();
    expect(file!.fileName).toBe(`makhzan-${STAMP}.dump`);
    expect(file!.size).toBe(21);
    expect(await new Response(file!.body).text()).toBe(DUMP_BYTES);
    expect((await auditRows("backup.download"))[0]).toMatchObject({
      result: "OK",
      userId: admin.id,
      entityType: "Backup",
      entityRef: STAMP,
      meta: { part: "db", bytes: 21 },
    });
  });

  it("returns null for a backup that is not there, and records no download", async () => {
    await asSuperAdmin();
    expect(await openBackupPart(STAMP, "files")).toBeNull();
    expect(await openBackupPart("../../etc/passwd", "db")).toBeNull();
    expect(await auditRows("backup.download")).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm vitest run tests/backups/service.test.ts`
Expected: FAIL with `Failed to resolve import "@/modules/backups/service"`.

- [ ] **Step 3: Add the permission**

In `lib/rbac/permissions.ts`, immediately after the `"audit:read": "View the audit log",` line, add:

```ts
  // Sees every backup's date, size and status, and can press "Back up now" —
  // which only ever ADDS a copy. Downloading a backup is deliberately not a key
  // at all: a dump is the entire database, so it stays super-admin-only
  // (modules/backups/service.ts). Like audit:read, no seeded role but the
  // Administrator gets this.
  "backups:read": "View backups and start a backup now",
```

- [ ] **Step 4: Add the audit actions**

In `lib/audit-actions.ts`, in `AUDIT_ACTIONS`, immediately before `"export.run"`, add:

```ts
  // "Back up now" and a download. The download is the one that matters: a dump
  // is the whole company's books leaving the server, and who took one is
  // exactly what an owner will ask later. Scheduled runs are not audited — they
  // have no actor, and Settings → Backups already shows every one of them.
  "backup.request": { en: "Back up now", ar: "نسخ احتياطي الآن" },
  "backup.download": { en: "Download backup", ar: "تنزيل نسخة احتياطية" },

```

In `AUDIT_MODULE_LABELS`, immediately before `export: { en: "Export", ar: "تصدير" },`, add:

```ts
  backup: { en: "Backup", ar: "نسخة احتياطية" },
```

- [ ] **Step 5: Implement `modules/backups/service.ts`**

```ts
import "server-only";
import { createReadStream } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { prisma } from "@/lib/prisma";
import { writeAudit, type AuditRecord } from "@/lib/audit";
import { command } from "@/lib/command";
import { enforce } from "@/lib/rbac/enforce";
import { getCurrentUser } from "@/lib/rbac/session";
import { getClientInfo, getLogger, getRequestId } from "@/lib/request-context";
import {
  backupHealth,
  findBackupPart,
  isMounted,
  listBackups,
  readLastRun,
  readRunState,
  REQUEST_FILE,
  type BackupEntry,
  type BackupHealth,
  type BackupPart,
  type LastRun,
  type RunState,
} from "./catalog";

// ---------------------------------------------------------------------------
// Settings → Backups. The host makes the backups (deploy/backup.sh); this app
// only LOOKS at them and ASKS for one.
//
// That split is the security design, not a convenience. The backup folder is
// mounted read-only, so nothing here — and nothing that compromises this
// process — can delete or overwrite a backup. The single writable path is the
// requests folder, and the only thing ever written there is a note saying
// "please back up", which a systemd unit on the host turns into a real run.
// ---------------------------------------------------------------------------

/** Read at call time, not module load, so a test can point it at a temp dir. */
export function backupRoot(): string {
  return (
    process.env.BACKUP_ROOT ??
    (process.env.NODE_ENV === "production" ? "/app/backups" : "backups")
  );
}

export function backupRequestsDir(): string {
  return (
    process.env.BACKUP_REQUESTS_DIR ??
    (process.env.NODE_ENV === "production" ? "/app/backup-requests" : "backup-requests")
  );
}

export class BackupError extends Error {
  constructor(readonly code: "REQUESTS_UNAVAILABLE") {
    super(code);
    this.name = "BackupError";
  }
}

/**
 * Not a ForbiddenError: that names a permission key, and there is no key that
 * grants a download. Being a super admin is the only way.
 */
export class SuperAdminOnlyError extends Error {
  constructor() {
    super("Downloading a backup requires a super admin");
    this.name = "SuperAdminOnlyError";
  }
}

export type BackupsOverview = {
  mounted: boolean;
  health: BackupHealth;
  entries: BackupEntry[];
  lastRun: LastRun | null;
  runState: RunState;
  canDownload: boolean;
};

export async function getBackupsOverview(): Promise<BackupsOverview> {
  await enforce("backups:read");
  const root = backupRoot();
  const [user, mounted] = await Promise.all([getCurrentUser(), isMounted(root)]);

  if (!mounted) {
    return {
      mounted,
      health: "unmounted",
      entries: [],
      lastRun: null,
      runState: "idle",
      canDownload: user?.isSuperAdmin === true,
    };
  }

  const [entries, lastRun, runState] = await Promise.all([
    listBackups(root),
    readLastRun(root),
    readRunState(root, backupRequestsDir()),
  ]);

  return {
    mounted,
    health: backupHealth({ mounted, entries, lastRun, now: new Date() }),
    entries,
    lastRun,
    runState,
    canDownload: user?.isSuperAdmin === true,
  };
}

export type BackupRequestOutcome = "queued" | "already-queued" | "running";

/**
 * "Back up now". Pressing it twice, or while a backup runs, is not an error —
 * the person gets the backup they asked for either way — so those come back as
 * outcomes, and every press is audited with the one it got.
 */
export const requestBackupNow = command<Record<string, never>, BackupRequestOutcome>({
  permission: "backups:read",
  audit: { action: "backup.request", entityType: "Backup" },
  handler: async (ctx) => {
    const state = await readRunState(backupRoot(), backupRequestsDir());
    if (state === "running") {
      ctx.audit({ meta: { outcome: "running" } });
      return "running";
    }

    try {
      // `wx`: the file's existence IS the queue, so a second press must not
      // overwrite the first — it finds it and says so.
      await writeFile(
        path.join(backupRequestsDir(), REQUEST_FILE),
        JSON.stringify({ requestedBy: ctx.user.email, requestedAt: new Date().toISOString() }),
        { flag: "wx" },
      );
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EEXIST") {
        ctx.audit({ meta: { outcome: "already-queued" } });
        return "already-queued";
      }
      // No folder, or not writable: the host side of DEPLOY.md was not done.
      if (code === "ENOENT" || code === "EACCES" || code === "EROFS") {
        throw new BackupError("REQUESTS_UNAVAILABLE");
      }
      throw error;
    }

    ctx.audit({ meta: { outcome: "queued" } });
    return "queued";
  },
});

export type BackupDownload = { body: ReadableStream; size: number; fileName: string };

async function downloadAudit(stamp: string, part: BackupPart): Promise<AuditRecord> {
  const [user, client, requestId] = await Promise.all([
    getCurrentUser(),
    getClientInfo(),
    getRequestId(),
  ]);
  return {
    action: "backup.download",
    entityType: "Backup",
    entityRef: stamp,
    userId: user?.id ?? null,
    userEmail: user?.email ?? null,
    userName: user?.name ?? null,
    ip: client.ip,
    userAgent: client.userAgent,
    requestId,
    meta: { part },
  };
}

export async function openBackupPart(
  stamp: string,
  part: BackupPart,
): Promise<BackupDownload | null> {
  const user = await getCurrentUser();

  if (!user?.isSuperAdmin) {
    const error = new SuperAdminOnlyError();
    // Best-effort: the caller is about to get a 403 either way, and a logger
    // error must not replace that answer with a 500.
    try {
      await writeAudit(prisma, {
        ...(await downloadAudit(stamp, part)),
        result: "FORBIDDEN",
        error: `${error.name}: ${error.message}`,
      });
    } catch (auditError) {
      const log = await getLogger();
      log.error("backup download audit write failed", { stamp, error: auditError });
    }
    throw error;
  }

  const found = await findBackupPart(backupRoot(), stamp, part);
  if (!found) return null;

  // Deliberately NOT best-effort, unlike the denial above: if the row saying who
  // took the whole database cannot be written, the database does not leave.
  await writeAudit(prisma, {
    ...(await downloadAudit(stamp, part)),
    result: "OK",
    meta: { part, bytes: found.size },
  });

  return {
    body: Readable.toWeb(createReadStream(found.path)) as ReadableStream,
    size: found.size,
    fileName: found.fileName,
  };
}
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `pnpm vitest run tests/backups/service.test.ts tests/harness.test.ts tests/rbac`
Expected: PASS. `harness.test.ts` confirms the permission table picks up the new key (count matches `PERMISSION_KEYS.length`).

- [ ] **Step 7: Commit**

```bash
git add lib/rbac/permissions.ts lib/audit-actions.ts modules/backups/service.ts tests/backups/service.test.ts
git commit -m "feat(backups): backups:read permission, overview, back up now, audited download"
```

---

## Task 4: The page, the button, the download route and the nav entry

**Files:**
- Create: `app/api/backups/[stamp]/route.ts`
- Create: `modules/backups/actions.ts`
- Create: `modules/backups/components/backup-now-button.tsx`
- Create: `modules/backups/components/backups-view.tsx`
- Create: `app/(app)/settings/backups/page.tsx`
- Modify: `modules/settings/nav.ts`
- Modify: `lib/i18n/dictionaries/en.ts`, `lib/i18n/dictionaries/ar.ts`
- Test: `tests/rbac/guard-pages.test.ts` (existing — covers the new page automatically)

**Interfaces:**
- Consumes (Task 3): `getBackupsOverview`, `BackupsOverview`, `requestBackupNow`, `BackupRequestOutcome`, `BackupError`, `openBackupPart`, `SuperAdminOnlyError`. From Task 2: `RunState`, `BackupEntry`, `LastRun`, `BackupHealth`.
- Produces: `GET /api/backups/<stamp>?part=db|files`; route `/settings/backups`; `requestBackupAction`; dictionary key `backups`.

- [ ] **Step 1: Add the dictionary strings (English)**

In `lib/i18n/dictionaries/en.ts`, immediately before the **top-level** `  profile: {` key (the one after the top-level `audit: { … }` block, around line 408), add:

```ts
  backups: {
    title: "Backups",
    subtitle: "Nightly copies of the database and uploaded files.",
    backUpNow: "Back up now",
    serverOnly: "Backups are kept on this server only. If the server is lost, so are they.",
    state: {
      queued: "Waiting to start…",
      running: "Backing up…",
    },
    outcome: {
      queued: "Backup requested. It will start in a few seconds.",
      "already-queued": "A backup is already waiting to start.",
      running: "A backup is already running.",
    },
    errors: {
      FORBIDDEN: "You don't have permission to start a backup.",
      REQUESTS_UNAVAILABLE: "This server isn't set up to take backups from the app yet.",
    },
    health: {
      ok: { title: "Backups are up to date", body: "Last backup: {when}." },
      stale: {
        title: "No backup in over a day",
        body: "The last successful backup was {when}. Check the backup job on the server.",
      },
      failed: { title: "The last backup failed", body: "{error}" },
      empty: {
        title: "No backups yet",
        body: "The first one appears after the next nightly run, or press Back up now.",
      },
      unmounted: {
        title: "Backups aren't connected",
        body: "The app can't see the backup folder on this server. See DEPLOY.md, step 2.",
      },
    },
    lastRun: {
      title: "Last run",
      result: "Result",
      finishedAt: "Finished",
      trigger: "Started by",
      status: { ok: "Succeeded", failed: "Failed" },
      triggers: { scheduled: "Nightly schedule", manual: "Back up now" },
    },
    table: {
      title: "Saved backups",
      takenAt: "Taken",
      keptAs: "Kept as",
      database: "Database",
      files: "Files",
      checksum: "Checksum",
      download: "Download",
    },
    tiers: { daily: "Daily", weekly: "Weekly", monthly: "Monthly", manual: "Manual" },
  },
```

- [ ] **Step 2: Add the dictionary strings (Arabic)**

In `lib/i18n/dictionaries/ar.ts`, immediately before the **top-level** `  profile: {` key (after the top-level `audit: { … }` block), add:

```ts
  backups: {
    title: "النسخ الاحتياطية",
    subtitle: "نسخ ليلية من قاعدة البيانات والملفات المرفوعة.",
    backUpNow: "نسخ احتياطي الآن",
    serverOnly: "تُحفظ النسخ الاحتياطية على هذا الخادم فقط. إذا فُقد الخادم فُقدت معه.",
    state: {
      queued: "بانتظار البدء…",
      running: "جارٍ النسخ الاحتياطي…",
    },
    outcome: {
      queued: "تم طلب النسخ الاحتياطي. سيبدأ خلال ثوانٍ.",
      "already-queued": "هناك نسخة احتياطية بانتظار البدء.",
      running: "هناك نسخة احتياطية قيد التنفيذ.",
    },
    errors: {
      FORBIDDEN: "لا تملك صلاحية بدء نسخة احتياطية.",
      REQUESTS_UNAVAILABLE: "هذا الخادم غير مهيأ بعد لتنفيذ النسخ الاحتياطي من التطبيق.",
    },
    health: {
      ok: { title: "النسخ الاحتياطية محدّثة", body: "آخر نسخة: {when}." },
      stale: {
        title: "لا توجد نسخة احتياطية منذ أكثر من يوم",
        body: "آخر نسخة ناجحة كانت {when}. تحقق من مهمة النسخ الاحتياطي على الخادم.",
      },
      failed: { title: "فشلت آخر نسخة احتياطية", body: "{error}" },
      empty: {
        title: "لا توجد نسخ احتياطية بعد",
        body: "تظهر أول نسخة بعد التشغيل الليلي القادم، أو اضغط «نسخ احتياطي الآن».",
      },
      unmounted: {
        title: "النسخ الاحتياطية غير مرتبطة",
        body: "لا يستطيع التطبيق الوصول إلى مجلد النسخ الاحتياطية على هذا الخادم. راجع DEPLOY.md، الخطوة 2.",
      },
    },
    lastRun: {
      title: "آخر تشغيل",
      result: "النتيجة",
      finishedAt: "انتهى",
      trigger: "بدأ بواسطة",
      status: { ok: "نجح", failed: "فشل" },
      triggers: { scheduled: "الجدولة الليلية", manual: "نسخ احتياطي الآن" },
    },
    table: {
      title: "النسخ المحفوظة",
      takenAt: "التاريخ",
      keptAs: "محفوظة كـ",
      database: "قاعدة البيانات",
      files: "الملفات",
      checksum: "التحقق",
      download: "تنزيل",
    },
    tiers: { daily: "يومية", weekly: "أسبوعية", monthly: "شهرية", manual: "يدوية" },
  },
```

- [ ] **Step 3: Create the download route `app/api/backups/[stamp]/route.ts`**

```ts
import { NextResponse } from "next/server";
import { openBackupPart, SuperAdminOnlyError } from "@/modules/backups/service";

// ---------------------------------------------------------------------------
// GET /api/backups/<stamp>?part=db|files
//
// A Route Handler rather than a Server Action, per architecture §6: this
// streams bytes, which an action cannot do.
//
// The URL names a BACKUP, not a location — the same idea as app/api/files. The
// stamp is checked against a fixed shape and looked up in the known tiers, so
// there is no path here to traverse.
// ---------------------------------------------------------------------------

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ stamp: string }> },
) {
  const { stamp } = await context.params;
  const part = new URL(request.url).searchParams.get("part");
  if (part !== "db" && part !== "files") {
    return NextResponse.json({ error: "part must be db or files" }, { status: 400 });
  }

  let file: Awaited<ReturnType<typeof openBackupPart>>;
  try {
    file = await openBackupPart(stamp, part);
  } catch (error) {
    if (error instanceof SuperAdminOnlyError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    throw error;
  }

  if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 });

  return new Response(file.body, {
    headers: {
      "Content-Type": part === "db" ? "application/octet-stream" : "application/gzip",
      "Content-Length": String(file.size),
      // The name is one of two fixed shapes built from a validated stamp, so it
      // is plain ASCII and needs no RFC 5987 encoding.
      "Content-Disposition": `attachment; filename="${file.fileName}"`,
      "X-Content-Type-Options": "nosniff",
      // A whole database: never cached by anything, anywhere.
      "Cache-Control": "no-store",
    },
  });
}
```

- [ ] **Step 4: Create the server action `modules/backups/actions.ts`**

```ts
"use server";

import { revalidatePath } from "next/cache";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { BackupError, requestBackupNow, type BackupRequestOutcome } from "./service";

export type BackupNowState = {
  outcome?: BackupRequestOutcome;
  error?: "FORBIDDEN" | BackupError["code"];
  /** Changes on every submission, so the same outcome twice still toasts twice. */
  at?: number;
};

export async function requestBackupAction(_prev: BackupNowState): Promise<BackupNowState> {
  try {
    const outcome = await requestBackupNow({});
    revalidatePath("/settings/backups");
    return { outcome, at: Date.now() };
  } catch (error) {
    if (error instanceof ForbiddenError) return { error: "FORBIDDEN", at: Date.now() };
    if (error instanceof BackupError) return { error: error.code, at: Date.now() };
    throw error;
  }
}
```

- [ ] **Step 5: Create `modules/backups/components/backup-now-button.tsx`**

```tsx
"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { DatabaseBackup, Loader2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { requestBackupAction, type BackupNowState } from "../actions";
import type { RunState } from "../catalog";

// While a backup is queued or running the page re-reads the folder every few
// seconds, so "Waiting to start…" turns into "Backing up…" and then into a new
// row without anyone reaching for reload. Idle pages don't poll at all.
const POLL_MS = 5000;

export function BackupNowButton({ runState }: { runState: RunState }) {
  const t = useDict().backups;
  const router = useRouter();
  const [state, formAction, pending] = useActionState<BackupNowState, FormData>(
    requestBackupAction,
    {},
  );

  useEffect(() => {
    if (!state.at) return;
    if (state.error) toast.error(t.errors[state.error]);
    else if (state.outcome) toast.success(t.outcome[state.outcome]);
  }, [state, t]);

  useEffect(() => {
    if (runState === "idle") return;
    const id = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(id);
  }, [runState, router]);

  const busy = pending || runState !== "idle";
  const label =
    runState === "running" ? t.state.running : runState === "queued" ? t.state.queued : t.backUpNow;

  return (
    <form action={formAction}>
      <Button type="submit" disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <DatabaseBackup />}
        {label}
      </Button>
    </form>
  );
}
```

- [ ] **Step 6: Create `modules/backups/components/backups-view.tsx`**

```tsx
import { Check, Download, Minus } from "lucide-react";
import type { CellContext } from "@/components/data-table/types";
import { Badge } from "@/components/ui/badge";
import { Banner, type BannerTone } from "@/components/ui/banner";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DateText } from "@/components/ui/date-text";
import { formatDateCell } from "@/lib/format";
import type { Dictionary } from "@/lib/i18n/dictionaries/en";
import { formatBytes } from "@/lib/storage/config";
import type { BackupEntry, BackupHealth, LastRun } from "../catalog";
import type { BackupsOverview } from "../service";

type T = Dictionary["backups"];

const HEALTH_TONE: Record<BackupHealth, BannerTone> = {
  ok: "success",
  stale: "caution",
  failed: "danger",
  empty: "caution",
  unmounted: "info",
};

export function HealthBanner({
  overview,
  t,
  ctx,
}: {
  overview: BackupsOverview;
  t: T;
  ctx: CellContext;
}) {
  const newest = overview.entries[0];
  const when = newest
    ? formatDateCell(newest.takenAt, { ...ctx, dateStyle: "medium", timeStyle: "short" }).text
    : "";
  const copy = t.health[overview.health];
  const body = copy.body
    .replace("{when}", when)
    .replace("{error}", overview.lastRun?.error ?? "—");

  return (
    <Banner tone={HEALTH_TONE[overview.health]} title={copy.title}>
      {body}
    </Banner>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function LastRunCard({ lastRun, t, ctx }: { lastRun: LastRun; t: T; ctx: CellContext }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.lastRun.title}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
          <Item label={t.lastRun.result}>
            <Badge variant={lastRun.status === "ok" ? "success" : "destructive"}>
              {t.lastRun.status[lastRun.status]}
            </Badge>
          </Item>
          <Item label={t.lastRun.finishedAt}>
            <DateText value={lastRun.finishedAt} ctx={ctx} timeStyle="short" />
          </Item>
          <Item label={t.lastRun.trigger}>
            {t.lastRun.triggers[lastRun.trigger]}
            {lastRun.requestedBy && (
              <span className="text-muted-foreground"> · {lastRun.requestedBy}</span>
            )}
          </Item>
        </dl>
      </CardContent>
    </Card>
  );
}

const cell = "py-2 pe-4 align-middle";

export function BackupsTable({
  entries,
  canDownload,
  t,
  ctx,
}: {
  entries: BackupEntry[];
  canDownload: boolean;
  t: T;
  ctx: CellContext;
}) {
  if (entries.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.table.title}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-muted-foreground">
              <tr className="border-b">
                <th className={`${cell} text-start font-medium`}>{t.table.takenAt}</th>
                <th className={`${cell} text-start font-medium`}>{t.table.keptAs}</th>
                <th className={`${cell} text-start font-medium`}>{t.table.database}</th>
                <th className={`${cell} text-start font-medium`}>{t.table.files}</th>
                <th className={`${cell} text-start font-medium`}>{t.table.checksum}</th>
                {canDownload && (
                  <th className={`${cell} text-start font-medium`}>{t.table.download}</th>
                )}
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.stamp} className="border-b last:border-0">
                  <td className={`${cell} whitespace-nowrap`}>
                    <DateText value={entry.takenAt} ctx={ctx} timeStyle="short" />
                  </td>
                  <td className={cell}>
                    <div className="flex flex-wrap gap-1">
                      {entry.tiers.map((tier) => (
                        <Badge key={tier} variant={tier === "manual" ? "info" : "secondary"}>
                          {t.tiers[tier]}
                        </Badge>
                      ))}
                    </div>
                  </td>
                  <td className={`${cell} whitespace-nowrap tabular-nums`}>
                    {formatBytes(entry.dbBytes)}
                  </td>
                  <td className={`${cell} whitespace-nowrap tabular-nums`}>
                    {entry.filesBytes === null ? "—" : formatBytes(entry.filesBytes)}
                  </td>
                  <td className={cell}>
                    {entry.hasChecksum ? (
                      <Check className="size-4 text-success" aria-label={t.table.checksum} />
                    ) : (
                      <Minus className="size-4 text-muted-foreground" aria-hidden />
                    )}
                  </td>
                  {canDownload && (
                    <td className={cell}>
                      <div className="flex gap-2">
                        <a
                          href={`/api/backups/${entry.stamp}?part=db`}
                          className={buttonVariants({ variant: "outline", size: "sm" })}
                        >
                          <Download />
                          {t.table.database}
                        </a>
                        {entry.filesBytes !== null && (
                          <a
                            href={`/api/backups/${entry.stamp}?part=files`}
                            className={buttonVariants({ variant: "outline", size: "sm" })}
                          >
                            <Download />
                            {t.table.files}
                          </a>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
```

- [ ] **Step 7: Create the page `app/(app)/settings/backups/page.tsx`**

```tsx
import { Page, PageHeader } from "@/components/layout/page";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getLocale } from "@/lib/i18n/locale";
import { guardPage } from "@/lib/rbac/guard";
import { BackupNowButton } from "@/modules/backups/components/backup-now-button";
import {
  BackupsTable,
  HealthBanner,
  LastRunCard,
} from "@/modules/backups/components/backups-view";
import { getBackupsOverview } from "@/modules/backups/service";

export default async function BackupsPage() {
  await guardPage("backups:read");

  const [overview, locale, calendar] = await Promise.all([
    getBackupsOverview(),
    getLocale(),
    getCalendar(),
  ]);
  const t = (await getDictionary(locale)).backups;
  const ctx = { locale, calendar };

  return (
    <Page>
      <PageHeader
        title={t.title}
        subtitle={t.subtitle}
        actions={overview.mounted ? <BackupNowButton runState={overview.runState} /> : undefined}
      />

      <HealthBanner overview={overview} t={t} ctx={ctx} />
      {overview.lastRun && <LastRunCard lastRun={overview.lastRun} t={t} ctx={ctx} />}
      <BackupsTable
        entries={overview.entries}
        canDownload={overview.canDownload}
        t={t}
        ctx={ctx}
      />
      {overview.mounted && <p className="text-xs text-muted-foreground">{t.serverOnly}</p>}
    </Page>
  );
}
```

- [ ] **Step 8: Add the nav entry**

In `modules/settings/nav.ts`, add `DatabaseBackup` to the `lucide-react` import (alphabetical, after `Building2`):

```ts
import {
  ArrowLeftRight,
  Building2,
  DatabaseBackup,
  Hash,
  ScrollText,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from "lucide-react";
```

Then, immediately after the Audit log entry (the object with `href: "/settings/audit"`), add:

```ts
    {
      label: { en: "Backups", ar: "النسخ الاحتياطية" },
      description: {
        en: "Nightly backups, their status, and a backup on demand.",
        ar: "النسخ الليلية وحالتها ونسخة عند الطلب.",
      },
      icon: DatabaseBackup,
      href: "/settings/backups",
      permission: "backups:read",
      section: SYSTEM,
    },
```

- [ ] **Step 9: Run the checks**

Run: `pnpm vitest run tests/rbac/guard-pages.test.ts tests/backups`
Expected: PASS. The guard sweep finds `settings/backups/page.tsx` and it contains `await guardPage("backups:read")`.

Run: `pnpm exec tsc --noEmit`
Expected: no errors. In particular `ar.ts` compiles, which proves the Arabic `backups` block has exactly the English shape.

Run: `pnpm lint`
Expected: no errors.

- [ ] **Step 10: Check it in the browser (dev)**

```bash
mkdir -p backups backup-requests
MAKHZAN_BACKUP_MODE=local BACKUP_ROOT=./backups ./deploy/backup.sh
pnpm dev
```

Sign in as the super admin and open `/settings/backups`. Check that:
1. The banner is green ("Backups are up to date") and the table has one Daily row with a Database download button.
2. Clicking **Database** downloads `makhzan-<stamp>.dump`, and `/settings/audit` shows a "Backup · Download backup" row.
3. Clicking **Back up now** toasts "Backup requested…" and the button changes to "Waiting to start…".
4. In a second terminal, `BACKUP_REQUESTS_DIR=./backup-requests MAKHZAN_BACKUP_MODE=local BACKUP_ROOT=./backups ./deploy/backup-request.sh` makes the page show a new **Manual** row within about 5 seconds, with no reload.
5. Switch the language to Arabic: the page renders right-to-left with Arabic strings.
6. At a ~400px-wide window the table scrolls sideways inside its card and the page itself doesn't.

- [ ] **Step 11: Commit**

```bash
git add app/api/backups app/\(app\)/settings/backups modules/backups modules/settings/nav.ts lib/i18n/dictionaries/en.ts lib/i18n/dictionaries/ar.ts
git commit -m "feat(backups): Settings → Backups page, back up now button and download route"
```

---

## Task 5: Deployment wiring and docs

**Files:**
- Modify: `docker-compose.yml` (service `app`)
- Modify: `.gitignore`, `.dockerignore`
- Modify: `DEPLOY.md` (step 2)
- Modify: `docs/runbook.md` (§1.1, §1.2, §1.3 config table, new §1.7)

**Interfaces:**
- Consumes: the app env `BACKUP_ROOT` / `BACKUP_REQUESTS_DIR` (Task 3), the systemd units and `backup-request.sh` (Task 1).

- [ ] **Step 1: Wire the mounts in `docker-compose.yml`**

In the `app` service `environment:` block, after `STORAGE_ROOT: /app/storage`, add:

```yaml
      # Settings → Backups. The backups are made on the host (deploy/backup.sh),
      # so both folders come from the host too.
      BACKUP_ROOT: /app/backups
      BACKUP_REQUESTS_DIR: /app/backup-requests
```

In the `app` service `volumes:` list, after `- ./storage:/app/storage`, add:

```yaml
      # READ-ONLY on purpose: the app lists and downloads backups but can never
      # delete or overwrite one. Whatever compromises the app must not be able to
      # take the backups down with the database.
      - ${MAKHZAN_BACKUP_DIR:-/backups/makhzan}:/app/backups:ro
      # The one writable backup path. "Back up now" drops a request file here for
      # deploy/systemd/makhzan-backup-request.path to pick up. Owned by uid 1001.
      - ./backup-requests:/app/backup-requests
```

Run: `docker compose --env-file .env.production.example config --quiet`
Expected: exits 0 (valid compose file).

- [ ] **Step 2: Keep local backups out of git and out of the image**

Append to `.gitignore`:

```
# local backups made with deploy/backup.sh (MAKHZAN_BACKUP_MODE=local)
/backups
/backup-requests
```

In `.dockerignore`, under `# project-local artifacts not needed in the image`, after `storage`, add:

```
backups
backup-requests
```

Without the `.dockerignore` lines, a developer's local dumps would be copied into the build context and baked into the image.

- [ ] **Step 3: Update `DEPLOY.md` step 2**

After the existing storage block in "## 2. Create the storage directory" (after the paragraph ending "…returning \"file missing from storage\"."), add:

````markdown
### Backups folders

Settings → Backups reads the backup folder **read-only** and drops "Back up now"
requests into a small folder of its own. Both come from the host:

```bash
sudo mkdir -p /backups/makhzan /opt/makhzan/backup-requests
sudo chown 1001:1001 /opt/makhzan/backup-requests
# The app's group may read backups; no other host user may.
sudo chgrp 1001 /backups/makhzan && sudo chmod 0750 /backups/makhzan
```

Then install the watcher that turns a request into a backup:

```bash
sudo cp deploy/systemd/makhzan-backup-request.path \
        deploy/systemd/makhzan-backup-request.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now makhzan-backup-request.path
```

Backups taken before this change are root-only. Run one backup by hand
(`sudo BACKUP_ROOT=/backups/makhzan ./deploy/backup.sh`) and every existing file
becomes readable by the app. See docs/runbook.md §1.7.
````

- [ ] **Step 4: Update `docs/runbook.md`**

In §1.1's table, add after the checksum row:

```markdown
| Run status (for the app) | written by `backup.sh` | `$BACKUP_ROOT/last-run.json`, `$BACKUP_ROOT/running.json` (only during a run) |
```

In §1.2's retention table, add a row:

```markdown
| `manual/` | 5 | "Back up now" from the app; never promoted |
```

and change `Override with \`KEEP_DAILY\` / \`KEEP_WEEKLY\` / \`KEEP_MONTHLY\`.` to `Override with \`KEEP_DAILY\` / \`KEEP_WEEKLY\` / \`KEEP_MONTHLY\` / \`KEEP_MANUAL\`.`

In §1.3's configuration table, add rows:

```markdown
| `MAKHZAN_BACKUP_TRIGGER` | `scheduled` | `manual` = lands in `manual/`, no promotion. Set by `backup-request.sh`. |
| `MAKHZAN_BACKUP_REQUESTED_BY` | *(empty)* | Email shown on the page for a manual run |
| `LOCK_WAIT` | `1800` | Seconds to wait for a run in progress; exits `75` on timeout without touching status files |
| `BACKUP_READER_GID` | `1001` | Group that may read backups (the app container). Applied only when run as root. |
```

After §1.6, add:

````markdown
### 1.7 The Backups page (Settings → Backups)

Visible to users whose role has **`backups:read`**; the seeded Administrator role
has it after `pnpm db:seed:rbac`. Downloading a backup is **super-admin-only** and
every download (and every refused attempt) is in the audit log as
*Backup · Download backup*.

How it works, so you can debug it:

- The app mounts `/backups/makhzan` at `/app/backups` **read-only**. It lists the
  tiers and reads `last-run.json` / `running.json`. It cannot delete anything.
- **Back up now** writes `/opt/makhzan/backup-requests/backup-now.json`.
  `makhzan-backup-request.path` sees it, and `makhzan-backup-request.service`
  runs `deploy/backup-request.sh`, which deletes the request and runs
  `backup.sh` as a manual backup. Output goes to `/var/log/makhzan-backup.log`.
- `backup.sh` holds `$BACKUP_ROOT/.lock` for the whole run, so a manual run and
  the 2 AM run never overlap; the second one waits.

| Page says | Meaning | Check |
|---|---|---|
| Backups aren't connected | The app can't see `/app/backups` | The compose volume, and that `/backups/makhzan` is group 1001 with mode 0750 |
| Stuck on "Waiting to start…" | Nobody consumed the request | `systemctl status makhzan-backup-request.path`, then `journalctl -u makhzan-backup-request.service` |
| "This server isn't set up…" | Requests folder missing or not writable | `ls -ld /opt/makhzan/backup-requests` → owner 1001 |
| The last backup failed | `last-run.json` has `"status":"failed"` | The error is on the page; details in `/var/log/makhzan-backup.log` |
| No backup in over a day | Newest backup older than 26 h and no failure recorded | The cron line in §1.4 is missing or cron is not running |
````

- [ ] **Step 5: Run the full suite**

Run: `pnpm test`
Expected: PASS. All existing tests pass and the three new files under `tests/backups/` pass.

Run: `pnpm exec tsc --noEmit && pnpm lint && pnpm build`
Expected: no errors; the build lists `/settings/backups` and `/api/backups/[stamp]`.

- [ ] **Step 6: Commit**

```bash
git add docker-compose.yml .gitignore .dockerignore DEPLOY.md docs/runbook.md
git commit -m "chore(backups): mount backups read-only into the app, systemd watcher, runbook"
```

---

## Task 6: Roll out on the Hetzner VPS (needs the user)

This task changes the production server. **Confirm each step with the user before running it.** The executor needs the SSH host and must not guess.

- [ ] **Step 1: Check the server matches the assumptions**

```bash
ssh <host> 'cat /etc/cron.d/makhzan-backup; ls -ld /backups/makhzan /opt/makhzan; systemctl --version | head -1; id -u'
```

Expected: the cron line from runbook §1.4, both paths exist, systemd is present. If the backup root or repo path differ, update `deploy/systemd/*.{path,service}` and the compose `MAKHZAN_BACKUP_DIR` before continuing.

- [ ] **Step 2: Deploy the code and the host pieces**

On the server, in `/opt/makhzan`:

```bash
git pull
# DEPLOY.md "Backups folders": create folders, set ownership, install + enable the path unit
docker compose --env-file .env.production up -d --build
docker compose --env-file .env.production run --rm migrate pnpm db:seed:rbac
sudo BACKUP_ROOT=/backups/makhzan ./deploy/backup.sh   # also fixes permissions on old backups
```

Expected: the seed prints `Synced <n> permissions.` with n one higher than before; the backup ends with `done`.

- [ ] **Step 3: Verify end to end**

1. `docker compose --env-file .env.production exec app ls /app/backups/daily`: lists dumps, no permission error.
2. `docker compose --env-file .env.production exec app touch /app/backups/x`: **fails** with "Read-only file system".
3. As super admin, open `/settings/backups`: green banner, rows present, download works.
4. Press **Back up now**: within about a minute a Manual row appears; `tail /var/log/makhzan-backup.log` shows `manual backup requested by …` then `done`.
5. `/settings/audit` shows *Backup · Back up now* and *Backup · Download backup*.
6. Sign in as a non-super-admin with a role that has `backups:read`: the page is visible and there are no download buttons. Opening `/api/backups/<stamp>?part=db` directly returns 403.
