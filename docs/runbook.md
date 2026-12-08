# Makhzan — Operations Runbook

Day-two operations: backups, restores, migrations, logs, incidents.

`DEPLOY.md` covers first-time deployment. This file covers keeping it alive.
`docs/spec.md` §2.1 specifies the backup work; this is its operator-facing half.

---

## 1. Backups

### 1.1 What is backed up

| Thing | How | Where |
|---|---|---|
| PostgreSQL database | `pg_dump --format=custom --compress=9 --no-owner` | `$BACKUP_ROOT/{daily,weekly,monthly}/makhzan-<stamp>.dump` |
| File storage (logos, attachments) | `tar -czf` of `storage/` | `…/storage-<stamp>.tar.gz` |
| Checksum sidecar | `sha256sum` | `…/makhzan-<stamp>.dump.sha256` |
| Run status (for the app) | written by `backup.sh` | `$BACKUP_ROOT/last-run.json`, `$BACKUP_ROOT/running.json` (only during a run) |

**Not** backed up (recreate from git/env instead): the container images, `.env.production`
(**back this up separately and out of band — a database restore is useless without
`BETTER_AUTH_SECRET`, since every session and password reset token is derived from it**),
and the nginx/certbot config.

### 1.2 Retention

Sunday runs and 1st-of-month runs are **hardlinked** into `weekly/` and
`monthly/`, so a dump kept in all three tiers occupies the space of one.

| Tier | Kept | Populated |
|---|---|---|
| `daily/` | 14 | every run |
| `weekly/` | 8 | when the run happens on a Sunday |
| `monthly/` | 12 | when the run happens on the 1st |
| `manual/` | 5 | "Back up now" from the app; never promoted |

Override with `KEEP_DAILY` / `KEEP_WEEKLY` / `KEEP_MONTHLY` / `KEEP_MANUAL`.

Pruning only ever happens **after** a dump has been written and verified, so a
run of consecutive failures can never age out the last good backup.

### 1.3 Running a backup by hand

```bash
# Production (docker): dumps inside the db container, verifies, copies out.
cd /opt/makhzan
BACKUP_ROOT=/backups/makhzan ./deploy/backup.sh

# Local dev database (uses DATABASE_URL from .env)
MAKHZAN_BACKUP_MODE=local BACKUP_ROOT=/tmp/mk-backups ./deploy/backup.sh
```

Configuration (all optional, shown with defaults):

| Variable | Default | Meaning |
|---|---|---|
| `BACKUP_ROOT` | `/backups/makhzan` | Destination. **Put this on a mounted volume or a different disk than the DB.** |
| `MAKHZAN_BACKUP_MODE` | `docker` | `docker` = dump inside the `db` service; `local` = host `pg_dump` + `DATABASE_URL` |
| `ENV_FILE` | `<repo>/.env.production` | Where `POSTGRES_USER`/`POSTGRES_DB` are read from |
| `DB_SERVICE` | `db` | Compose service name of Postgres |
| `STORAGE_DIR` | `<repo>/storage` | Skipped with a log line if absent (expected before spec Phase 4) |
| `MAKHZAN_BACKUP_TRIGGER` | `scheduled` | `manual` = lands in `manual/`, no promotion. Set by `backup-request.sh`. |
| `MAKHZAN_BACKUP_REQUESTED_BY` | *(empty)* | Email shown on the page for a manual run |
| `LOCK_WAIT` | `1800` | Seconds to wait for a run in progress; exits `75` on timeout without touching status files |
| `BACKUP_READER_GID` | `1001` | Group that may read backups (the app container). Applied only when run as root. |

**Why the dump runs inside the container:** the in-container `pg_dump` always
matches the server version. A newer/older host `pg_dump` is the most common
cause of a dump that refuses to restore, and you find out at the worst moment.

### 1.4 Scheduling

Host cron (not in-container cron — it dies with the container):

```cron
# /etc/cron.d/makhzan-backup
0 2 * * * root cd /opt/makhzan && BACKUP_ROOT=/backups/makhzan ./deploy/backup.sh >> /var/log/makhzan-backup.log 2>&1
```

The script exits **non-zero** on any failure and prints `FATAL:` to stderr.
Wire that into whatever you actually read — at minimum, check the log weekly;
better, alert on non-zero exit (spec §7.4 adds a `backup.failed` notification).

### 1.5 Verifying a backup exists and is sane

```bash
ls -lh /backups/makhzan/daily/ | tail
sha256sum -c /backups/makhzan/daily/makhzan-<stamp>.dump.sha256
pg_restore --list /backups/makhzan/daily/makhzan-<stamp>.dump | head
```

Every run already does the checksum and a `pg_restore --list` verification
before promoting the file. **That is not the same as proving it restores** — for
that, do the drill (§2.2).

### 1.6 Reconciling files against the database

The `Attachment` table and the bytes under `STORAGE_ROOT` are two stores, and a
backup is only correct if they came from the same moment. This reports the drift
between them, in both directions:

```bash
docker compose --env-file .env.production exec app pnpm storage:sweep
```

Read-only by default. Two findings, and they are not the same severity:

- **Rows with a missing file** — the serious one. Each is a download that 404s,
  which is how somebody discovers during an audit that a customs declaration is
  gone. The script will never delete these: the row is the only record the file
  ever existed. Fix by restoring the storage tar taken alongside that database
  dump (§2.1) — not by tidying the rows away.
- **Files with no row** — clutter. A rollback that lost its cleanup, or a parent
  record deleted while `deleteAttachmentsFor` is still unwired (spec §6.3.3).
  Harmless, but it grows. Remove them with `pnpm storage:sweep --delete`, which
  only ever touches files in this category.

**Run it as part of the drill (§2.2)**, before declaring the restore good. A
database that came back without its files is a broken financial record, and this
is the only check that says so.

### 1.7 The Backups page (Settings → Backups)

Visible to users whose role has **`backups:read`**; the seeded Administrator role
has it after `pnpm db:seed:rbac`. Downloading a backup is **super-admin-only** and
every download (and every refused attempt) is in the audit log as
*Backup · Download backup*.

How it works, so you can debug it:

- The app mounts `/backups/makhzan` at `/app/backups` **read-only**. It lists the
  tiers and reads `last-run.json` / `running.json`. It cannot delete anything.
- **Back up now** writes `<checkout>/backup-requests/backup-now.json`.
  `makhzan-backup-request.path` sees it, and `makhzan-backup-request.service`
  runs `deploy/backup-request.sh`, which deletes the request and runs
  `backup.sh` as a manual backup. Output goes to `/var/log/makhzan-backup.log`.
- `backup.sh` holds `$BACKUP_ROOT/.lock` for the whole run, so a manual run and
  the 2 AM run never overlap; the second one waits.

| Page says | Meaning | Check |
|---|---|---|
| Backups aren't connected | The app can't see `/app/backups` | The compose volume, and that `/backups/makhzan` is group 1001 with mode 0750 |
| Stuck on "Waiting to start…" | Nobody consumed the request | `systemctl status makhzan-backup-request.path`, then `journalctl -u makhzan-backup-request.service` |
| "This server isn't set up…" | Requests folder missing or not writable | `ls -ld <checkout>/backup-requests` → owner 1001 |
| The last backup failed | `last-run.json` has `"status":"failed"` | The error is on the page; details in `/var/log/makhzan-backup.log` |
| No backup in over a day | Newest backup older than 26 h and no failure recorded | The cron line in §1.4 is missing or cron is not running |

---

## 2. Restore

### 2.1 The real thing (production is down / data is corrupt)

```bash
cd /opt/makhzan

# 1. STOP THE APP FIRST. Restoring under a live app gives you FK errors from
#    concurrent writes and, worse, a half-restored database.
docker compose --env-file .env.production stop app studio

# 2. Restore. --confirm is mandatory; the target is echoed before anything runs.
./deploy/restore.sh --file /backups/makhzan/daily/makhzan-<stamp>.dump --confirm

# 3. Confirm the schema matches the code before letting users back in.
docker compose --env-file .env.production run --rm migrate pnpm exec prisma migrate status

# 4. Restore file storage if the incident touched it. Use the tar from the SAME
#    run as the dump — mismatched halves are a broken financial record.
tar -xzf /backups/makhzan/daily/storage-<stamp>.tar.gz -C /opt/makhzan

# 5. Prove the two halves agree before users see them (§1.6).
docker compose --env-file .env.production run --rm app pnpm storage:sweep

# 6. Back up.
docker compose --env-file .env.production start app studio
```

Safety rails built into `restore.sh`:

- **`--confirm` is required.** Without it the script prints the target and exits non-zero.
- **Checksum is verified** against the `.sha256` sidecar; a mismatch aborts before touching the DB.
- **Target database must already exist** (pg_restore does not create it); the error tells you the exact `createdb` command.
- **Post-restore sanity check** counts tables in `public` and applied migrations, and fails if fewer than 10 tables landed.

### 2.2 The drill — do this quarterly

**An untested backup is not a backup.** Restore into a scratch database and
compare row counts against the live one. This never touches production data.

```bash
# 1. Create a scratch database
createdb makhzan_drill                        # local
# docker: docker compose --env-file .env.production exec db createdb -U makhzan makhzan_drill

# 2. Restore last night's dump into it
MAKHZAN_BACKUP_MODE=local ./deploy/restore.sh \
  --file /backups/makhzan/daily/makhzan-<stamp>.dump \
  --database makhzan_drill --confirm

# 3. Schema matches the code?
DATABASE_URL="postgresql://<user>:<pass>@localhost:5432/makhzan_drill" \
  npx prisma migrate status        # expect: "Database schema is up to date!"

# 4. EXACT row counts, every table, source vs. restored.
#    Do NOT use pg_stat_user_tables.n_live_tup — it's an autovacuum estimate and
#    will show false differences. This builds a real count(*) over every table:
SRC="postgresql://<user>:<pass>@localhost:5432/makhzan_db"
DRILL="postgresql://<user>:<pass>@localhost:5432/makhzan_drill"
Q="select string_agg(format('select %L as t, count(*) as n from %I.%I', tablename, schemaname, tablename), ' union all ' order by tablename) from pg_tables where schemaname='public'"
SQL="$(psql "$SRC" -tAc "$Q")"
diff <(psql "$SRC" -tAF'|' -c "$SQL order by t") \
     <(psql "$DRILL" -tAF'|' -c "$SQL order by t") \
  && echo "IDENTICAL"

# 5. Clean up
dropdb makhzan_drill
```

Record every drill in §5 below.

### 2.3 Staging copy for development

Backfills, replays and migrations are rehearsed on a copy of production before
they run on the real server. The copy lives on the developer's machine, in its
own Postgres 17 container (production's version; an older `pg_restore` cannot
read the dump: "unsupported version (1.16) in file header").

```bash
# Restore (or re-restore) a dump. Drops and recreates makhzan_staging every run,
# then applies this branch's migrations with `prisma migrate deploy`.
./deploy/staging-restore.sh --file ~/Downloads/makhzan-<stamp>.dump --confirm

# Run the app against it. Leave every SMTP_* variable unset so mail goes to the
# log: staging holds real customers' addresses.
DATABASE_URL=postgresql://makhzan:staging@127.0.0.1:5434/makhzan_staging \
BETTER_AUTH_URL=http://localhost:3100 pnpm dev -p 3100

# Check the ledgers agree.
DATABASE_URL=postgresql://makhzan:staging@127.0.0.1:5434/makhzan_staging pnpm db:reconcile

# Remove it completely
docker rm -f makhzan-staging-db && docker volume rm makhzan-staging-pgdata
```

- The script refuses any database whose name does not contain `staging`, and
  refuses to run without `--confirm`.
- Port 5434 by default; set `STAGING_PORT` if it is taken.
- Uploaded files are not in a database dump, so logos and scans answer 410 on
  staging. That is expected.
- Production passwords come with the dump. To sign in, set a staging-only
  password on the copy's admin account; never reuse it anywhere.
- Never commit a dump: `*.dump` is git-ignored because it holds production data.

---

## 3. Migrations

```bash
# Production: the one-shot migrate service runs `prisma migrate deploy` on every
# `up`. To run it on demand:
docker compose --env-file .env.production run --rm migrate pnpm exec prisma migrate deploy

# Check state without changing anything
docker compose --env-file .env.production run --rm migrate pnpm exec prisma migrate status
```

**Always take a backup immediately before a migration that drops or rewrites a
column.** `prisma migrate deploy` is not reversible.

### Rolling back a bad migration

Prisma has no `migrate down`. The options, in order of preference:

1. **Roll forward.** Write a new migration that corrects the mistake. Correct
   choice whenever the data is intact.
2. **Restore from backup** (§2.1), then check out the previous code revision so
   the schema and code agree. Loses everything written since the dump.
3. **Manual SQL + `prisma migrate resolve --rolled-back <name>`** to mark the
   failed migration. Expert-only; take a backup first, and never hand-edit the
   database without one.

If `migrate deploy` fails halfway, the `migrate` container exits non-zero and
compose refuses to start `app` (`service_completed_successfully`). That is
deliberate — a half-migrated database must not serve traffic. Read
`docker compose logs migrate`.

### 3.1 Releasing USD measurement (books Phase 1a)

The `usd_measure` and `rate_type` migrations only add columns. `rate_type`
gives every exchange rate a type (cash or bank); existing rows become cash by
the column default, so it needs no backfill and changes no measurement. Rows
written after the deploy
fill them themselves; `pnpm db:backfill:usd` fills the history. The backfill
runs in one transaction, runs the USD checks on its own result, and commits
only if they pass. Without `--apply` it is a dry run that prints the same
report and rolls back.

```bash
# 1. Rehearse on a staging restore of last night's dump (§2.3), and get a
#    passing report before going further:
DATABASE_URL=postgresql://makhzan:staging@127.0.0.1:5434/makhzan_staging pnpm db:backfill:usd
DATABASE_URL=postgresql://makhzan:staging@127.0.0.1:5434/makhzan_staging pnpm db:backfill:usd --apply
DATABASE_URL=postgresql://makhzan:staging@127.0.0.1:5434/makhzan_staging pnpm db:reconcile

# 2. Take a backup by hand (§1.3).

# 3. Stop the app and deploy. The migrate service adds the columns (all the
#    new migrations, 1a and 1b). The app stays stopped until step 8.
docker compose --env-file .env.production stop app

# 4. Check the scripts can run in the migrate image.
docker compose --env-file .env.production run --rm migrate pnpm exec tsx --version

# 5. Dry run. Read the report: every table's noRate should be 0, and both USD
#    checks PASS.
docker compose --env-file .env.production run --rm migrate pnpm db:backfill:usd

# 6. Apply. Nobody is writing, so no payment can land mid-run.
docker compose --env-file .env.production run --rm migrate pnpm db:backfill:usd --apply

# 7. Then the 1b steps below (dry run, apply), if you are releasing 1b too.
#    Then confirm all six checks PASS. Before the 1b backfill, usd-cost is red.
docker compose --env-file .env.production run --rm migrate pnpm db:reconcile

# 8. Start the app.
docker compose --env-file .env.production start app
```

- Exit codes: 0 checks pass, 1 checks fail (rolled back), 2 error.
- Running it again is safe: it only touches rows whose USD columns are unset,
  so a second run reports 0 candidates.
- Expense payments whose rate could not be read back from their description
  are listed and left unset. They don't fail the checks.

**Rollback:** nothing reads the new columns yet, so redeploying the previous
revision is a complete rollback, and the columns can stay. A backfill that
fails its checks has already rolled itself back.

**Phase 1b: USD product cost.** The `cost_usd` migration adds more columns.
`pnpm db:backfill:cost-usd` fills them by replaying the stock ledger. It
refuses to run while a 1a USD check or `stock-level` fails, and commits only if
`usd-cost` passes on its own result. Release 1a and 1b in one window, with the
app stopped from the deploy until the end. Steps 3 to 8 above become:
stop app, deploy and migrate, 1a `--apply`, 1b dry run, 1b `--apply`,
`pnpm db:reconcile`, start app:

```bash
docker compose --env-file .env.production run --rm migrate pnpm db:backfill:cost-usd          # dry run
docker compose --env-file .env.production run --rm migrate pnpm db:backfill:cost-usd --apply
docker compose --env-file .env.production run --rm migrate pnpm db:reconcile                  # all checks PASS
```

- `usd-cost` is red until the 1b backfill, because the costs are not filled
  yet.
- Never start the app between the deploy and the 1b apply. A receipt written
  in that gap freezes its USD cost from an average that was still unknown. The
  backfill only fills empty columns, so it can never repair that, and
  `usd-cost` stays red.
- The dry run also prints a review list: products whose typed cost and
  replayed cost are more than 10% apart at today's rate. It is information
  only and never blocks.
- Running it again finds nothing to fill.

**If `usd-cost` is red after the apply (wipe and refill).** Nothing reads
these columns yet, so clear them and run the backfill again. Take a backup
first (§1.3), stop the app, then run this in `psql`. It keeps the receipt rates
and the FORM and IMPORT cost changes, which are facts:

```sql
BEGIN;
UPDATE "Product" SET "costPriceUsd" = NULL;
UPDATE "ReceiptLine" SET "unitCostUsd" = NULL;
UPDATE "StockMovement" SET "unitCostUsd" = NULL;
UPDATE "DeliveryLine" SET "unitCostUsd" = NULL;
UPDATE "InvoiceLine" SET "expectedUnitCostUsd" = NULL;
DELETE FROM "ProductCostChange" WHERE "source" = 'BACKFILL';
COMMIT;
```

Then run the 1b dry run and apply again.

**Phase 1c: selling with two rates.** Two migrations add nullable columns
or defaulted only: `20261129100000_payment_rate_type` (`PaymentAllocation.rateType`,
`bankRateDiffUsd`) and `20261129110000_counter_rate_type`
(`Invoice.priceRateType`, `priceRate`, `bankRateDiffUsd`, and
`InvoiceLine.bankPriced`, default false). There is **no
backfill**: every earlier payment and counter sale is null, which reads as
cash with no bank rate difference. They apply on the normal deploy.

- **Right after the release, enter today's USD bank rate** (and the cash rate)
  on Settings › Exchange rates, or accept the daily prompt a user with
  `settings:manage` sees. **Until a bank rate is entered today, payments and
  counter sales by transfer are refused** (`NO_BANK_RATE_TODAY`). Cash is
  unaffected.
- Rollback: redeploy the previous revision; the columns can stay. Payments
  made by transfer in the meantime keep their stored rate and gap.

**Phase 1d: reports in dollars.** No migration and no backfill. It reads
columns that 1a and 1b already fill, so it deploys with them. After the
rehearsal restore, open `/reports/before-after` on staging and check it reads
sensibly. Before go-live, print it (its print sheet is
`/reports/before-after/print`) and give it to the client, so they see what the
switch to dollars changed. Rollback: redeploy the previous revision.

**Rollback (1b):** redeploy the previous revision. The columns can stay. If
you release 1b again later, the old revision received stock without filling
`costPriceUsd`, so wipe and refill as above before starting the app.

---

### 3.2 Releasing the journal foundation (books Phase 2a)

The `journal` migration only adds tables: the chart of accounts and the empty
journal. There is no backfill and nothing visible changes. The new bank
accounts and expense categories get their ledger account when they are created;
the seed script gives the existing ones theirs.

```bash
# 1. Take a backup by hand (§1.3).

# 2. Deploy and run the migration. The app can stay up.

# 3. Create the chart. Expect "ledger accounts: <N> created", where N is
#    27 + bank accounts + expense categories. Running it again prints 0.
docker compose --env-file .env.production run --rm migrate pnpm db:seed:ledger

# 4. Unchanged; it must pass.
docker compose --env-file .env.production run --rm migrate pnpm db:reconcile
```

**Rollback:** the migration only adds tables, so the previous image runs
against it unchanged.

### 3.3 Releasing shadow posting (books Phase 2d)

One migration (`20261206100000_journal_shadow`): the journal mode setting (OFF),
the failures table, the check-run table and a link column on credit entries.
With the mode OFF nothing posts, so deploying changes nothing. Phase 1 must be
back in production first. Rehearse every step on staging.

```bash
# 1. Take a backup by hand (§1.3). Deploy and run the migration.

# 2. Dry run of the history replay. Read the report: failed sources by code,
#    filled figures, and the counts (OLD_SALARY_CASH, OLD_EXPENSE_CREDIT,
#    unpairedCrossed). Every journal check must PASS.
docker compose --env-file .env.production run --rm migrate pnpm db:replay:journal

# 3. Apply. It commits only if every journal check passes.
docker compose --env-file .env.production run --rm migrate pnpm db:replay:journal --apply

# 4. Switch shadow posting on.
docker compose --env-file .env.production exec -T db \
  psql -U makhzan -d makhzan -c "UPDATE \"AppSettings\" SET \"journalMode\" = 'SHADOW'" < /dev/null

# 5. Confirm, and record the first run for the dashboard badge.
docker compose --env-file .env.production run --rm migrate pnpm db:reconcile --journal --record
```

Then add the nightly check to the host cron, after the backup (§1.4):

```cron
# /etc/cron.d/makhzan-journal-check
0 3 * * * root cd /opt/makhzan && docker compose --env-file .env.production run --rm migrate pnpm db:reconcile --journal --record >> /var/log/makhzan-journal-check.log 2>&1
```

**Rollback:** set the mode back to OFF. The journal rows stay; no figure the
business sees reads them.

### 3.4 Releasing books 3a (reading the books)

No migration. Deploy as usual, then give the Administrator role the new
permission `books:read`:

```bash
docker compose --env-file .env.production run --rm migrate pnpm db:seed:rbac
```

Grant it to any other role by hand in Settings → Roles. With the journal mode
OFF the Books pages are empty and say so.

**Rollback:** redeploy the previous image. Nothing in the database changed.

### 3.5 Releasing books 3b (manual entries and owner money)

One migration, `20261208100000_owner_money`. It adds two values to the
`AccountTxnType` enum (`OWNER_IN`, `OWNER_OUT`) and backfills nothing. Deploy as
usual; the `migrate` service applies it. Then run the seed again so the
Administrator role gets the new permission `journal:manual`:

```bash
docker compose --env-file .env.production run --rm migrate pnpm db:seed:rbac
```

Grant it to any other role by hand in Settings → Roles. Manual entries are
refused while the journal mode is OFF, so they work only once it is SHADOW. Owner
deposits and withdrawals work in every mode. 3b needs Phases 1 and 2 in
production first.

**Rollback:** the two enum values stay in the database, and the previous image
cannot read them: Prisma 7 throws "Value ... not found in enum" when it loads an
`AccountTransaction` of type `OWNER_IN` or `OWNER_OUT`, so the bank account
pages, the ledger, vouchers and exports break. Reversing does not help: a
reversal adds another `OWNER_*` row, because it keeps the original's type. So
rollback is safe only while this returns 0:

```sql
SELECT count(*) FROM "AccountTransaction" WHERE "type" IN ('OWNER_IN','OWNER_OUT');
```

Once it returns anything else, fix forward: rows are immutable, so redeploy a
fixed 3b image instead of the previous one.

### 3.6 Releasing books 3c (month close and revaluation)

No migration. Deploy as usual, then run the seed again so the Administrator role
gets the new permission `books:close`:

```bash
docker compose --env-file .env.production run --rm migrate pnpm db:seed:rbac
```

Grant it to any other role by hand in Settings → Roles. Reopening a month is for
the super admin only, whatever the roles say. Closing needs the journal mode ON
(SHADOW or LIVE) and a cash rate for the month's last day. Close months oldest
first: the first close after go-live covers the earliest journal month. 3c needs
Phases 1 to 3b in production first.

**Rollback:** possible, because nothing in the schema changed, but not free.
The 3b image runs against the same database, and the revaluation entries and
their reversals stay in the journal. Months already closed stay locked (the
database rule is older than 3c), and the 3b image has no Periods page, so
nobody can reopen them from the app. The 3b image also does not move undos and
corrections to the first open month: deleting, undoing or correcting anything
dated in a closed month ends on an error page.

To unlock a month after a rollback, the operator runs this, newest closed month
first, one month at a time:

```bash
docker compose --env-file .env.production exec -T db \
  psql -U makhzan -d makhzan -c "UPDATE \"AccountingPeriod\" SET \"closedAt\" = NULL, \"closedById\" = NULL WHERE period = 'YYYY-MM'" < /dev/null
```

### 3.7 Releasing books 3d (late landed costs)

One migration, `20261209100000_landed_cost_adjustment`, creates the two tables
for landed cost adjustments. It is applied by the normal deploy:

```bash
docker compose --env-file .env.production run --rm migrate
```

No seed and no backfill: there are no new permissions, and old landed costs
need nothing. 3d needs Phases 1 to 3c in production first.

**Rollback:** possible but not free. The 3c image runs against the same
database (it ignores the new tables), but it locks landed costs again once a
receipt exists, and any adjustment entries already in the journal stay there.
On the 3c image, journal-transit and journal-stock will flag every invoice that
has adjustments, and a completing receipt posted under 3c would ignore earlier
adjustments. Prefer fixing forward with a new image.

## 4. Logs & diagnosis

```bash
docker compose --env-file .env.production ps                 # what's up
docker compose --env-file .env.production logs -f app        # app (JSON lines)
docker compose --env-file .env.production logs --tail=200 db
docker compose --env-file .env.production logs migrate
sudo tail -f /var/log/nginx/error.log
tail -f /var/log/makhzan-backup.log
```

The app logs structured JSON to stdout (`lib/logger.ts`), one object per line:
`{ at, level, msg, requestId, userId, … }`. Raise verbosity with `LOG_LEVEL=debug`
in `.env.production` and restart `app`. Secrets are redacted by key name on the
way out (`password`, `token`, `secret`, `cookie`, …) — if you see one in a log,
that is a bug worth fixing immediately.

Correlate a user report to a request with `requestId`, which is also returned
to the browser as the `x-request-id` response header:

```bash
docker compose --env-file .env.production logs app | grep <requestId>
```

### Running the production build locally

`next start` **does not work** with this project — `next.config.ts` sets
`output: "standalone"`, and `next start` says so and then serves a broken app
(every page renders the error boundary, which looks exactly like an application
bug). Run the standalone server instead:

```bash
pnpm build
cp -r public .next/standalone/
mkdir -p .next/standalone/.next && cp -r .next/static .next/standalone/.next/
set -a; . .env; set +a
PORT=3400 HOSTNAME=127.0.0.1 LOG_LEVEL=debug node .next/standalone/server.js
```

(The Dockerfile does the same two copies; they're only needed for a local run.)

### Quick triage

| Symptom | First check |
|---|---|
| 502 from nginx | `docker compose ps` — is `app` up? `curl -I http://127.0.0.1:3300` |
| App won't start after deploy | `logs migrate` — a failed migration blocks `app` by design |
| Everyone logged out | `BETTER_AUTH_SECRET` changed, or the DB was restored from a dump taken under a different secret |
| Login fails for one user | Is the account `disabled`? Check the audit log for `auth.login.failed` (spec Phase 1) |
| Slow lists | Missing index. Get the query from the logs, `EXPLAIN ANALYZE` it |
| Disk full | `du -sh /backups/makhzan` — retention misconfigured? Then Docker: `docker system prune` |

---

## 5. Drill record

Append a row after every restore drill. **Do not delete rows** — the history is
the evidence that the backups work.

| Date | Operator | Dump used | Result |
|---|---|---|---|
| 2026-07-25 | Claude (initial drill, dev DB) | `makhzan-20260725-163633.dump` (147 KB, 342 TOC entries) | **PASS.** Restored into scratch `makhzan_drill`: 45 tables, 22 applied migrations, `prisma migrate status` → "Database schema is up to date!", exact `count(*)` identical for **45/45** tables. Also verified: `--confirm` refusal, missing-target-database error, and checksum-mismatch abort. |

> Next drill due: **2026-10-25** (quarterly). The 2026-07-25 drill ran against the
> **dev** database — repeat it on the production VPS against a real
> `/backups/makhzan` dump at the first opportunity, and record that row here.
