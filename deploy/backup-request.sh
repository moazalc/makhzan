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
