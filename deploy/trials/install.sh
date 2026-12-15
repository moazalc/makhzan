#!/usr/bin/env bash
# Installs or updates client trials on a server that already has Docker and
# Caddy. Safe to run again: it never touches clients or existing settings.
set -euo pipefail
[ "$(id -u)" = 0 ] || exec sudo -- "$(readlink -f "$0")" "$@"
cd "$(dirname "$(readlink -f "$0")")"

install -d -m 700 /srv/trials /srv/trials/clients
install -d -m 755 /srv/trials/empty /usr/local/lib/trials /usr/local/share/trials /etc/caddy/trials
[ -f /srv/trials/config ] || install -m 600 config.example /srv/trials/config
[ -f /srv/trials/.env ] || (umask 077; echo "DB_SUPERUSER_PASSWORD=$(openssl rand -hex 24)" > /srv/trials/.env)
install -m 600 compose.db.yml compose.app.yml /srv/trials/
install -m 755 serve /usr/local/lib/trials/
install -m 644 lib.sh busy.py /usr/local/lib/trials/
install -m 755 trial /usr/local/bin/
install -m 644 active.caddy ended.caddy /usr/local/share/trials/
. /srv/trials/config
sed "s|@CONTACT@|$CONTACT|" ended.html > /usr/local/share/trials/ended.html; chmod 644 /usr/local/share/trials/ended.html
install -m 644 shared.caddy /etc/caddy/trials/_shared.caddy
install -m 644 trial@.socket trial@.service trials-daily.service trials-daily.timer /etc/systemd/system/

if ! grep -qx 'import trials/\*.caddy' /etc/caddy/Caddyfile; then
  cp -p /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak-$(date -u +%Y%m%d%H%M%S)"
  printf '\n# Client trials, written by the `trial` command.\nimport trials/*.caddy\n' >> /etc/caddy/Caddyfile
fi
sudo -u caddy caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1 || { echo "Caddy does not accept its config; not reloaded"; exit 1; }
systemctl reload caddy

docker compose -f /srv/trials/compose.db.yml --env-file /srv/trials/.env up -d --wait </dev/null
docker exec -i trials-db psql -qU postgres <<'SQL'
revoke connect on database postgres from public;
revoke connect on database template1 from public;
SQL
systemctl daemon-reload
systemctl enable -q --now trials-daily.timer
trial refresh
echo "client trials installed"
