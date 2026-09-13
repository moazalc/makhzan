#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Makhzan — one-time host setup for Settings → Backups. Run as root, from the
# checkout the app runs from:
#
#   sudo ./deploy/install-backup-watcher.sh
#
# Idempotent — safe to re-run after moving the checkout. It:
#
#   1. creates the requests folder "Back up now" writes into, owned by the app
#      container's user (uid 1001, see Dockerfile)
#   2. makes BACKUP_ROOT readable by the app's group and by nobody else
#   3. installs the systemd path + service units with THIS checkout's paths
#      (the files in deploy/systemd/ are templates)
#   4. runs one backup, so existing backups get those permissions and the page
#      has a last-run.json to show straight away (SKIP_BACKUP=1 to skip)
# ---------------------------------------------------------------------------
set -Eeuo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_ROOT="${BACKUP_ROOT:-/backups/makhzan}"
REQUESTS_DIR="${BACKUP_REQUESTS_DIR:-$REPO_ROOT/backup-requests}"
APP_UID="${APP_UID:-1001}"
APP_GID="${APP_GID:-1001}"
UNIT_DIR=/etc/systemd/system
LOG=/var/log/makhzan-backup.log

log() { printf '[install-backup-watcher] %s\n' "$*"; }

[ "$(id -u)" = 0 ] || { echo "Run as root: sudo $0" >&2; exit 1; }

# --- 1 + 2: folders --------------------------------------------------------
mkdir -p "$REQUESTS_DIR" "$BACKUP_ROOT"
chown "$APP_UID:$APP_GID" "$REQUESTS_DIR"
chmod 0750 "$REQUESTS_DIR"
chgrp "$APP_GID" "$BACKUP_ROOT"
chmod 0750 "$BACKUP_ROOT"
log "requests folder $REQUESTS_DIR (owner $APP_UID); $BACKUP_ROOT readable by gid $APP_GID"

# --- 3: systemd ------------------------------------------------------------
for unit in makhzan-backup-request.path makhzan-backup-request.service; do
  sed -e "s#@REPO_ROOT@#$REPO_ROOT#g" \
      -e "s#@BACKUP_ROOT@#$BACKUP_ROOT#g" \
      -e "s#@REQUESTS_DIR@#$REQUESTS_DIR#g" \
      "$REPO_ROOT/deploy/systemd/$unit" > "$UNIT_DIR/$unit"
done
systemctl daemon-reload
systemctl enable --now makhzan-backup-request.path
log "watching $REQUESTS_DIR/backup-now.json ($(systemctl is-active makhzan-backup-request.path))"

# --- 4: one backup ---------------------------------------------------------
if [ "${SKIP_BACKUP:-0}" = 1 ]; then
  log "skipping the initial backup (SKIP_BACKUP=1)"
  exit 0
fi

log "running one backup to apply permissions — output in $LOG"
if BACKUP_ROOT="$BACKUP_ROOT" "$REPO_ROOT/deploy/backup.sh" >> "$LOG" 2>&1; then
  log "backup ok"
else
  log "backup FAILED — see $LOG"
  exit 1
fi
