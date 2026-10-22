# Deploying Makhzan (Docker + nginx + certbot)

Single-tenant deployment: one app container, one PostgreSQL container, fronted by
the host's nginx with a Let's Encrypt certificate. The app listens only on
`127.0.0.1:3300`; nginx terminates TLS and reverse-proxies to it.

## Prerequisites on the VPS

- Docker Engine + Compose plugin (`docker compose version`)
- nginx (`apt install nginx`)
- certbot with the nginx plugin (`apt install certbot python3-certbot-nginx`)
- A DNS **A record** pointing `app.yourdomain.com` → the VPS public IP

## 1. Get the code and configure

```bash
git clone <your-repo> /opt/makhzan && cd /opt/makhzan
cp .env.production.example .env.production
# edit .env.production: set strong POSTGRES_PASSWORD, matching DATABASE_URL,
# BETTER_AUTH_SECRET (openssl rand -base64 32), and BETTER_AUTH_URL.
```

## 2. Create the storage directory

Uploaded files (logo, stamp, product photos, scanned invoices) are bind-mounted
from `./storage`. The app container runs as uid 1001, so the directory has to be
owned by it or every upload fails with a permission error:

```bash
mkdir -p /opt/makhzan/storage
sudo chown -R 1001:1001 /opt/makhzan/storage
```

This directory is **half of your backup**. `deploy/backup.sh` tars it alongside
the `pg_dump`; restoring the database without it leaves every attachment in the
app returning "file missing from storage".

### Backups folders

Settings → Backups reads the backup folder **read-only** and drops "Back up now"
requests into a small folder of its own. One idempotent script, run as root from
this checkout, sets up both folders, installs the systemd watcher with this
checkout's real paths, and runs one backup so existing files get the right
permissions:

```bash
sudo ./deploy/install-backup-watcher.sh
```

Defaults: `BACKUP_ROOT=/backups/makhzan`, requests in `<checkout>/backup-requests`.
Override either with the same env var names. See docs/runbook.md §1.7.

## 3. Build and start

```bash
docker compose --env-file .env.production up -d --build
```

This builds the image, starts Postgres, runs `prisma migrate deploy` (the
one-shot `migrate` service), then starts the app once migrations complete.

Check status / logs:

```bash
docker compose --env-file .env.production ps
docker compose --env-file .env.production logs -f app
```

## 4. Seed the first admin (once, first deploy only)

The `migrate` build target carries the seed scripts:

```bash
docker compose --env-file .env.production run --rm migrate pnpm db:seed
```

Verify the app is up locally on the box:

```bash
curl -I http://127.0.0.1:3300
```

## 5. nginx vhost

```bash
sudo cp deploy/nginx/makhzan.conf /etc/nginx/sites-available/makhzan
# edit server_name to your real domain
sudo ln -s /etc/nginx/sites-available/makhzan /etc/nginx/sites-enabled/makhzan
sudo nginx -t && sudo systemctl reload nginx
```

## 6. TLS with certbot

```bash
sudo certbot --nginx -d app.yourdomain.com
```

Certbot rewrites the vhost to add the `443 ssl` server block, certificate paths,
and an HTTP→HTTPS redirect. Renewal is automatic via the certbot systemd timer
(`systemctl list-timers | grep certbot`). Test renewal with
`sudo certbot renew --dry-run`.

## Day-2 operations

**Deploy a new version**

```bash
git pull
docker compose --env-file .env.production up -d --build
# `migrate` re-runs automatically and applies any new migrations before app restarts.
```

**Backups** (do this on a schedule / cron):

```bash
docker compose --env-file .env.production exec -T db \
  pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" | gzip > backup-$(date +%F).sql.gz
```

**Restore**

```bash
gunzip -c backup-YYYY-MM-DD.sql.gz | \
  docker compose --env-file .env.production exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"
```

**Run an ad-hoc migration or Prisma command**

```bash
docker compose --env-file .env.production run --rm migrate pnpm exec prisma migrate status
```

**One-off data fixes — pending**

Run once after deploying the release that ships them, then delete the entry
from this list. Each prints what it would change unless given `--apply`.

- [ ] **Placeholder Arabic product names** (`fix/tier0-bugs`): products saved
  with "1" as their Arabic name get their English name instead. 12 products
  on the 2026-10-21 prod dump.

  ```bash
  docker compose --env-file .env.production run --rm migrate pnpm db:fix:product-names           # preview
  docker compose --env-file .env.production run --rm migrate pnpm db:fix:product-names --apply   # apply
  ```

## Printing (PDFs)

- Every printed document is a PDF made on the server by a headless Chromium
  inside the `app` container (`lib/print/pdf.ts`). The Dockerfile installs
  `chromium` and the Noto fonts, and sets `CHROMIUM_PATH`. Nothing else to
  configure.
- Chromium loads the print pages from the app itself at
  `http://127.0.0.1:$PORT`. Override with `PRINT_INTERNAL_URL` only if the app
  listens somewhere else inside the container.
- At most two PDFs render at once; others wait up to 20 seconds and then get a
  "server busy" message. The first print after a restart takes a second or two
  longer while Chromium starts.

## Notes

- Postgres data lives in the `pgdata` Docker volume — it survives
  `docker compose down`. Only `docker compose down -v` deletes it.
- The `db` port is not published to the host; nothing outside the compose
  network can reach Postgres. Keep it that way.
- When you later add subdomain-based multi-tenant routing, only the app layer
  and a control-plane DB change — this nginx/TLS setup becomes a single wildcard
  vhost (`*.yourdomain.com`) with a DNS-01 wildcard cert.
