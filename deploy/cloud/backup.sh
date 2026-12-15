#!/usr/bin/env bash
# Nightly backup of every site in /srv/apps that has a deploy.conf with a DB_NAME.
# Runs from ubuntu's crontab at 02:00 UTC. New sites are picked up by themselves,
# and so are client trials (deploy/trials), asleep or not.
#
#   1. per site: database dump, uploaded files (BACKUP_FILES in deploy.conf),
#      and config (compose.yml, .env, deploy.conf)
#   2. restores every new dump into a throwaway Postgres to prove it opens
#   3. encrypts everything and copies it to Cloudflare R2 (copies only, never deletes)
#   4. tells healthchecks.io how it went; no ping at all also raises an alert
#
#   ./backup.sh                 the full run
#   ./backup.sh local           steps 1 and 2 only
#   ./backup.sh one trial-ali   one client trial, confirmed in R2 (before deleting it)
#   ./backup.sh ls              what's in R2
#   ./backup.sh restore <path>  download one file from R2 into ./restored,
#                               e.g. makhzan-dev/makhzan-dev-20261215-020000.dump
#
# Put a dump back into a site's database (replaces what is there; stop the app first):
#   docker exec -i <db container> pg_restore -U <user> -d <db> --clean --if-exists --no-owner < file.dump
set -uo pipefail
umask 077
cd "$(dirname "$(readlink -f "$0")")"
APPS=/srv/apps
DATA=$PWD/data
TRIALS=/srv/trials/clients
KEEP_DAYS=14
RCLONE=rclone/rclone:1.68.2
VERIFY=backup-verify-$$
set -a; . ./offsite.env; set +a

report=$(mktemp)
trap 'rm -f "$report"; docker rm -fv $VERIFY >/dev/null 2>&1' EXIT
log() { echo "$(date -u '+%F %T') $*" | tee -a "$report"; }
ping_hc() { # ping_hc </start|/0|/1>
  [ -n "${HC_BACKUP_URL:-}" ] || return 0
  curl -fsS -m 10 --retry 3 -o /dev/null --data-binary @"$report" "$HC_BACKUP_URL$1" || log "healthcheck ping failed"
}

# Secrets are passed by name (-e VAR), so they never show up in the process list.
# --bind 0.0.0.0 keeps connections on IPv4, for an R2 token limited to this server's IPv4.
rclone() {
  local v
  for v in R2_ENDPOINT R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET OFFSITE_PASSPHRASE; do
    [ -n "${!v:-}" ] || { echo "R2 is not set up yet: $v is empty in $PWD/offsite.env" >&2; return 1; }
  done
  export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
  export RCLONE_CONFIG_R2_ENDPOINT=$R2_ENDPOINT RCLONE_CONFIG_R2_ACCESS_KEY_ID=$R2_ACCESS_KEY_ID
  export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY=$R2_SECRET_ACCESS_KEY
  export RCLONE_CONFIG_SAFE_TYPE=crypt RCLONE_CONFIG_SAFE_REMOTE=r2:$R2_BUCKET
  export RCLONE_CONFIG_SAFE_FILENAME_ENCRYPTION=off RCLONE_CONFIG_SAFE_DIRECTORY_NAME_ENCRYPTION=false
  RCLONE_CONFIG_SAFE_PASSWORD=$(printf '%s' "$OFFSITE_PASSPHRASE" | docker run --rm -i "$RCLONE" obscure -) || return 1
  export RCLONE_CONFIG_SAFE_PASSWORD
  local envs=(); for v in $(compgen -e RCLONE_CONFIG_); do envs+=(-e "$v"); done
  timeout 45m docker run --rm --network host --user "$(id -u):$(id -g)" "${mounts[@]}" "${envs[@]}" "$RCLONE" --bind 0.0.0.0 --contimeout 20s --low-level-retries 4 "$@"
}

backup_site() { # backup_site <site>
  local site=$1 dir=$APPS/$1 out=$DATA/$1 base
  local CONTAINER DB_SERVICE DB_USER DB_NAME BACKUP_FILES=
  . "$dir/deploy.conf"
  [ -n "${DB_NAME:-}" ] || return 0
  mkdir -p "$out"; base=$out/$site-$stamp
  live() { (cd "$APPS/$site" && docker compose exec -T "$DB_SERVICE" psql -U "$DB_USER" -d "$DB_NAME" -Atc "$1" </dev/null); }
  (cd "$dir" && docker compose exec -T "$DB_SERVICE" pg_dump -U "$DB_USER" -Fc "$DB_NAME") > "$base.dump.part" \
    && [ -s "$base.dump.part" ] || { log "FAILED $site: pg_dump"; rm -f "$base.dump.part"; return 1; }
  if [ -n "$BACKUP_FILES" ]; then
    docker exec -u 0 "$CONTAINER" tar -C "$BACKUP_FILES" -czf - . > "$base.files.tar.gz.part" \
      && gzip -t "$base.files.tar.gz.part" || { log "FAILED $site: files"; rm -f "$base".*.part; return 1; }
  fi
  tar -C "$dir" -czf "$base.config.tar.gz.part" compose.yml deploy.conf .env || { log "FAILED $site: config"; rm -f "$base".*.part; return 1; }
  finish "$site"
}

# Reads the files from disk and the database from the shared server, so a backup
# never wakes a sleeping trial.
backup_trial() { # backup_trial trial-<client>
  local site=$1 client=${1#trial-} out=$DATA/$1 base db
  db=trial_${client//-/_}
  mkdir -p "$out"; base=$out/$site-$stamp
  live() { docker exec trials-db psql -U postgres -d "$db" -Atc "$1" </dev/null; }
  docker exec trials-db pg_dump -U postgres -Fc "$db" > "$base.dump.part" </dev/null \
    && [ -s "$base.dump.part" ] || { log "FAILED $site: pg_dump"; rm -f "$base.dump.part"; return 1; }
  sudo -n tar -C "$TRIALS/$client/storage" -czf - . > "$base.files.tar.gz.part" \
    && gzip -t "$base.files.tar.gz.part" || { log "FAILED $site: files"; rm -f "$base".*.part; return 1; }
  sudo -n tar -C "$TRIALS/$client" -czf - .env trial.conf > "$base.config.tar.gz.part" \
    || { log "FAILED $site: config"; rm -f "$base".*.part; return 1; }
  finish "$site"
}

finish() { # finish <site>: prove the dump opens, then keep the new files. Uses $base and $out.
  local site=$1
  verify "$site" "$base.dump.part" || { rm -f "$base".*.part; return 1; }
  local f; for f in "$base".*.part; do mv "$f" "${f%.part}"; done
  # only a good new backup may push out old ones
  find "$out" -type f -name "$site-*" -mtime +$KEEP_DAYS -delete
}

verify() { # verify <site> <dump>: same tables as the live database, and they restore cleanly
  local q="select count(*) from information_schema.tables where table_type='BASE TABLE' and table_schema not in ('pg_catalog','information_schema')"
  local rows="select coalesce(sum((xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text::bigint),0) from information_schema.tables where table_type='BASE TABLE' and table_schema not in ('pg_catalog','information_schema')"
  local live got n
  live=$(live "$q")
  docker exec $VERIFY psql -qU postgres -c 'drop database if exists t' -c 'create database t' >/dev/null 2>&1
  docker exec -i $VERIFY pg_restore -U postgres -d t --no-owner --no-privileges --exit-on-error < "$2" >>"$report" 2>&1 \
    || { log "FAILED $1: the dump does not restore"; return 1; }
  got=$(docker exec $VERIFY psql -U postgres -d t -Atc "$q")
  [ -n "$live" ] && [ "$live" = "$got" ] || { log "FAILED $1: live has ${live:-?} tables, restored copy has ${got:-?}"; return 1; }
  n=$(docker exec $VERIFY psql -U postgres -d t -Atc "$rows")
  log "OK $1: $(du -h "$2" | cut -f1) dump, restored fine ($got tables, $n rows)"
}

start_verifier() {
  docker rm -fv $VERIFY >/dev/null 2>&1
  docker run -d --name $VERIFY --network none --memory 256m -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine >/dev/null || return 1
  local i; for i in $(seq 1 30); do docker exec $VERIFY pg_isready -qh 127.0.0.1 2>/dev/null && return 0; sleep 1; done; return 1
}

trials() { sudo -n ls "$TRIALS" 2>/dev/null; }

mounts=()
case "${1:-run}" in
  ls) rclone ls safe: ;;
  restore) [ -n "${2:-}" ] || { echo "usage: backup.sh restore <path>"; exit 1; }
    mkdir -p restored; mounts=(-v "$PWD/restored:/out"); rclone copy "safe:$2" /out && ls -l restored ;;
  one) [[ ${2:-} == trial-* ]] && trials | grep -qx "${2#trial-}" || { echo "usage: backup.sh one trial-<client>"; exit 1; }
    exec 9> .lock; flock -w 1800 9 || { echo "a backup is already running"; exit 1; }
    stamp=$(date -u +%Y%m%d-%H%M%S); mounts=(-v "$DATA:/src:ro")
    start_verifier && backup_trial "$2" \
      && rclone copy "/src/$2" "safe:$2" --exclude '*.part' \
      && [ "$(rclone lsf "safe:$2" | grep -c -- "-$stamp\.")" = 3 ] \
      || { log "FAILED $2: the backup is not confirmed in R2"; exit 1; }
    log "OK $2: confirmed in R2" ;;
  run|local)
    exec 9> .lock; flock -n 9 || { echo "a backup is already running"; exit 1; }
    [ "${1:-run}" = run ] && ping_hc /start
    stamp=$(date -u +%Y%m%d-%H%M%S); status=0
    if start_verifier; then
      for conf in "$APPS"/*/deploy.conf; do backup_site "$(basename "$(dirname "$conf")")" || status=1; done
      for client in $(trials); do backup_trial "trial-$client" || status=1; done
      # copies of trials that no longer exist age out too; R2 keeps its own for 90 days
      find "$DATA" -path "$DATA/trial-*" -type f -mtime +$KEEP_DAYS -delete
    else log "FAILED: the throwaway Postgres did not start"; status=1; fi
    if [ "${1:-run}" = run ]; then
      mounts=(-v "$DATA:/src:ro")
      if out=$(rclone copy /src safe: --exclude '*.part' --stats-one-line -v 2>&1); then
        log "OK R2: $(grep -c 'Copied' <<<"$out") file(s) uploaded"
      else log "FAILED R2 upload"; tail -8 <<<"$out" | tee -a "$report"; status=1; fi
      ping_hc "/$status"
    fi
    exit $status ;;
  *) sed -n '2,22p' "$0"; exit 1 ;;
esac
