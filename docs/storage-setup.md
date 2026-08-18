# Storage setup on the VPS — quick card

Everything needed to make uploads (logo, stamp, product photos, scanned
invoices) work on a deployed box. Run in order. ~5 minutes.

> The full deploy flow is in `DEPLOY.md` — this is just the storage part pulled
> out. `DEPLOY.md` step 2 is the same thing.

---

## 1. Pull the code

```bash
cd /opt/makhzan
git pull
```

## 2. Create the storage directory

The app container runs as **uid 1001**. If the directory is owned by root every
upload fails with a permission error, so the `chown` is not optional.

```bash
mkdir -p /opt/makhzan/storage
sudo chown -R 1001:1001 /opt/makhzan/storage
sudo chmod 750 /opt/makhzan/storage
```

## 3. Add the env var

In `/opt/makhzan/.env.production`:

```bash
STORAGE_ROOT=/app/storage
```

(That is the path *inside* the container. `docker-compose.yml` already binds
`./storage` on the host to it — don't change one without the other.)

## 4. Rebuild and start

```bash
cd /opt/makhzan
docker compose --env-file .env.production up -d --build
```

The `migrate` service applies the new `attachments_and_branding` migration
automatically before `app` starts.

## 5. Check it worked

```bash
# migration applied?
docker compose --env-file .env.production run --rm migrate \
  pnpm exec prisma migrate status

# container can actually write there?
docker compose --env-file .env.production exec app \
  sh -c 'touch /app/storage/.probe && rm /app/storage/.probe && echo "storage OK"'
```

If the second command prints `storage OK`, you're done. If it says permission
denied, step 2's `chown` didn't take.

Then in the browser: **Settings → Company → Logo & stamp**, upload a PNG. If it
appears in the preview box, the whole path (upload → disk → `/api/files/org/logo`)
is working.

---

## Backups — read this bit

`deploy/backup.sh` already tars `./storage` next to the `pg_dump`. Nothing to
configure, but **confirm it's actually running**:

```bash
crontab -l | grep makhzan
ls -la /backups/makhzan/daily/
```

You should see `storage-*.tar.gz` files appearing alongside `makhzan-*.dump`.
If you only see dumps, the storage directory didn't exist when the last backup
ran — it will be picked up on the next run now that step 2 is done.

**Restoring the database without the storage tar leaves every attachment in the
app returning "file missing from storage."** They are two halves of one backup.
Restore both from the same timestamp.

---

## If something breaks

| Symptom | Cause |
|---|---|
| Upload fails immediately | uid 1001 doesn't own `./storage` — redo step 2 |
| Uploads vanish after a redeploy | The bind mount is missing from `docker-compose.yml`, so files went into the container layer |
| Attachments 410 after a restore | DB restored without the storage tar |
| Logo uploads but doesn't show | Hard refresh; the preview URL is cache-busted but the topbar caches 60s |

## Disk usage

Budget **2–5 GB per client per year**. Check with:

```bash
du -sh /opt/makhzan/storage
```

Images are downscaled to 1600px in the browser before upload, so a phone photo
lands at ~250 KB rather than 4 MB. If you see the directory growing much faster
than that, something is bypassing the browser-side resize — worth a look.
