#!/usr/bin/env bash
# Every 5 minutes from ubuntu's crontab: is this server healthy? Reports to healthchecks.io.
# Pings /0 when all is well and /1 with the reasons when not. If the whole server
# is down no ping arrives, and healthchecks.io alerts on that too.
#   ./server-check.sh show    print the result, send nothing
set -uo pipefail
cd "$(dirname "$(readlink -f "$0")")"
set -a; . ./offsite.env; set +a

check() {
  local v n s c url code
  v=$(df --output=pcent / | tail -1 | tr -dc 0-9); [ "$v" -lt 85 ] || echo "disk is ${v}% full"
  v=$(awk '/MemTotal/{t=$2}/MemAvailable/{a=$2}END{print int(a*100/t)}' /proc/meminfo); [ "$v" -ge 10 ] || echo "only ${v}% memory available"
  v=$(ps -eo stat= | grep -c '^Z'); [ "$v" -lt 20 ] || echo "$v zombie processes"
  docker ps -a --filter label=com.docker.compose.project --format '{{.Names}}|{{.State}}|{{.Status}}' | while IFS='|' read -r n s c; do
    case "$n" in *-migrate-*|*-run-*) continue ;; trials-db) ;; trial-*) continue ;; esac
    [ "$s" = running ] || echo "container $n is $s"
    case "$c" in *unhealthy*) echo "container $n is unhealthy" ;; esac
  done
  for url in $(grep -hoE '^[a-z0-9.-]+\.[a-z]+ \{' /etc/caddy/sites/*.caddy | cut -d' ' -f1); do
    code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' "https://$url/")
    [ "$code" != 000 ] && [ "$code" -lt 500 ] || echo "https://$url answers $code"
  done
  # Client trials sleep, so a stopped container is fine. Never open their
  # addresses from here: a visit every 5 minutes would keep them all awake.
  for n in $(sudo -n grep -rlx --include=trial.conf STATE=active /srv/trials/clients 2>/dev/null | cut -d/ -f5); do
    systemctl is-active -q "trial@$n.socket" || echo "trial $n cannot be reached: trial@$n.socket is down"
    [ -n "$(find "data/trial-$n" -name '*.dump' -mmin -1560 2>/dev/null | head -1)" ] ||
      [ -n "$(sudo -n find "/srv/trials/clients/$n/.env" -mmin -1560 2>/dev/null)" ] || echo "no backup of trial $n in the last 26 hours"
  done
  [ -z "$(find /run/trials/busy -mmin -10 2>/dev/null)" ] || echo "a trial could not wake: $(cat /run/trials/busy)"
  systemctl is-failed -q trials-daily.service && echo "the daily trial reminders failed: journalctl -u trials-daily"
  for c in /srv/apps/*/deploy.conf; do
    n=$(basename "$(dirname "$c")")
    [ -n "$(find "data/$n" -name '*.dump' -mmin -1560 2>/dev/null | head -1)" ] || echo "no backup of $n in the last 26 hours"
  done
}

problems=$(check)
[ "${1:-}" = show ] && { echo "${problems:-all good}"; exit 0; }
# a deploy restarts containers: look again before raising an alarm
[ -z "$problems" ] || { sleep 60; problems=$(check); }
[ -z "$problems" ] || echo "$(date -u '+%F %T') $(tr '\n' ';' <<<"$problems")"
[ -n "${HC_SERVER_URL:-}" ] || exit 0
[ -z "$problems" ] && s=0 || s=1
curl -fsS -m 10 --retry 3 -o /dev/null --data-raw "${problems:-all good}" "$HC_SERVER_URL/$s"
