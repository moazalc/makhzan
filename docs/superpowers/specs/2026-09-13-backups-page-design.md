# Backups Page — Design (Phase 1)

**Date:** 2026-09-13
**Status:** Agreed in conversation, ready to plan.

## Problem

`deploy/backup.sh` runs from host cron at 02:00 and is careful (verified dumps,
tiered retention, prune-after-success). None of that is visible from the app: a
run that starts failing is only noticed by reading `/var/log/makhzan-backup.log`
on the server. There is also no way for an admin to take a backup right before
something risky, or to get a copy without SSH.

## What other systems do (research summary)

- Frappe Cloud, ERPNext, Coolify: a backups list with status, a "back up now"
  button, downloads restricted to the top admin role.
- Microsoft Business Central: restore is **always into a new environment**; the
  original is never overwritten.
- Discourse (`allow restore` off by default), Odoo (docs say block the database
  manager in production), GitLab and self-hosted ERPNext (restore is CLI-only):
  in-place restore from the web is either disabled or not offered.

## Decisions

| # | Decision |
|---|---|
| D1 | Phase 1 is **list + status**, **Back up now**, and **download**. No restore of any kind from the app. No offsite copy (no second server available yet). |
| D2 | New permission **`backups:read`** ("View backups and start a backup now"). The page and the button require it. The seeded Administrator role gets it; no other seeded role does. |
| D3 | **Download is super-admin-only** (`isSuperAdmin`), not a grantable permission. A dump is the whole company's books. |
| D4 | The app **never runs docker and never writes to the backup folder.** The backup folder is mounted **read-only** into the app container. |
| D5 | "Back up now" works by the app dropping `backup-now.json` into a separate small writable folder. A **systemd path unit** on the host notices it and runs `deploy/backup-request.sh` → `deploy/backup.sh` as root. |
| D6 | `backup.sh` writes two status files beside the tiers: `running.json` (only while a run holds the lock) and `last-run.json` (outcome of the latest run, success **or failure**). The app reads these; no database table. |
| D7 | Manual backups go into their own `manual/` tier (keep 5) and are never promoted, so button presses cannot age nightly backups out of `daily/`. |
| D8 | `backup.sh` takes an exclusive `flock` so a manual and a scheduled run never overlap; a second run waits up to 30 minutes, then exits 75 without touching the status files. |
| D9 | Backup files are made readable by the app's group only (gid 1001, mode 0640; directories 0750). |
| D10 | Audit: `backup.request` (every press, with outcome) and `backup.download` (OK and FORBIDDEN). A download is refused if its OK audit row cannot be written. Scheduled runs are not audited (no actor). |
| D11 | Health on the page: `unmounted` → `failed` (last run failed after the newest backup) → `empty` → `stale` (newest backup older than 26 h) → `ok`. |
| D12 | Download URLs name a backup by **stamp** (`/api/backups/20260912-020000?part=db`), never by path; the stamp is validated against `^\d{8}-\d{6}$` and looked up in the known tiers. |

## Out of scope (later phases)

- Offsite copy (rclone to object storage with a no-delete key).
- Restore into a side database (`makhzan_copy_<stamp>`) for inspection.
- Any swap/rollback of production from the app.
- Email/notification on failure (spec §7.4 `backup.failed`).
