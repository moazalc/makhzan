# Client trials

**Date:** 2026-12-15
**Status:** Built 2026-12-15. Ali moved and Mustafa created the same day; dev still holds
Ali's original data until step 7 of §7
**Runs on:** the `cloud` server (2 CPUs, 3.8 GB RAM, 38 GB disk)

---

## 1. Why

A potential client asks to try Makhzan about every other day. Today each one
means a hand-made container, database and DNS record. This replaces that with
one command:

```
trial create mustafa   ->   https://mustafa.trial.cn7bro.com
```

**Done means:**

- A new trial needs no DNS change and no hand-edited file.
- One client cannot reach another client's data through the app.
- Trials end, and are cleaned up, without anyone remembering to do it.
- Fifteen trials can exist at once on this server beside dev and production.
- Ali, who uses makhzan-dev today, keeps his data.

---

## 2. Decisions

| # | Decision |
|---|---|
| D1 | **One app container per client**, as `docs/spec.md` §6.3.1 already decided. No tenant logic enters the app. |
| D2 | Containers **sleep** after 30 idle minutes and wake on the next visit. See §4. |
| D3 | All trials share one Postgres server, with a separate database and database user each. |
| D4 | Addresses are `<name>.trial.cn7bro.com`. The `*.trial` DNS record already exists. |
| D5 | A trial lasts **30 days**. Its data is then kept for **30 more**, and deleted after a final backup. |
| D6 | Trials start **empty**: only the admin login and the settings the app needs to run. |
| D7 | The login is `<name>@makhzan.local` with password `<name>1234`. See the risk in §8. |
| D8 | Trials run a chosen **dev build**. They change only when `trial release` is run, never on a push. |
| D10 | A reminder email goes out **7, 3 and 1 days** before a trial ends, and when it ends. See §5.4. |
| D9 | Ali moves to `ali.trial`, dev moves to `dev.trial`, and the old dev address redirects to Ali. See §7. |

**Considered and rejected:** a shared app that picks the database by address. It
reworks the single Prisma client that 69 files import, and one mistake shows a
client someone else's invoices. Containers that are always on were rejected
too: a trial every other day for 30 days is about 15 at once, at 200–350 MB each.

---

## 3. Parts

```
Browser -> Caddy -> sleep/wake proxy -> client's container -> shared Postgres
                    (one per client)    (own files)           (own database)
```

On the server, owned by root and readable only by root where it holds secrets:

```
/srv/trials/
  compose.db.yml          the shared Postgres (container trials-db, always on)
  compose.app.yml         template for one client's app
  clients/ali/
    .env                  image tag, port, database URL, login secret, web address
    trial.conf            name, created, expires, state
    storage/              uploaded files
/etc/caddy/trials/ali.caddy
/usr/local/bin/trial
```

In the repo, so the server can be rebuilt from it:

| Path | What |
|---|---|
| `deploy/trials/` | The `trial` script, both compose files, the systemd units, the Caddy template and the "trial ended" page |
| `deploy/cloud/` | `backup.sh` and `server-check.sh`, which today exist only on the server |
| `prisma/set-admin.ts` | Sets the admin's email and password, and signs out every session |

`prisma/set-admin.ts` is the **only** addition to the app's code. The existing
seed scripts stay as they are.

---

## 4. Sleep and wake

Built from systemd socket activation, which is already installed. There is
nothing to add to Caddy.

1. `trial@ali.socket` listens on the client's own socket file, which only Caddy can open. It uses almost no
   memory while the app is asleep.
2. The first request starts `trial@ali.service`, which starts the container and
   waits until the app answers. The browser waits during this time.
3. `systemd-socket-proxyd` passes traffic through, and exits after 30 minutes
   with no open connection.
4. When it exits, the container stops. Data is in Postgres and `storage/`, so
   nothing is lost.

**Waking takes about 6 seconds**, measured on the server through the real address.
Source maps are off in trials, which saves about 1.5 of them.

**Bots must not wake trials.** Each new HTTPS certificate is listed publicly, and
bots visit the names they find there. Caddy therefore applies the same rule as
`proxy.ts`: a request without a session cookie reaches the app only under
`/login`, `/api/auth`, `/api/public`, `/_next/static`, `/_next/image` and
`/favicon.ico`. Caddy answers everything else with a redirect to `/login`, and
serves `/robots.txt` itself.

**Running out of memory.** Each container is limited to 640 MB. A trial wakes only
if at least 500 MB is available. Otherwise the visitor sees "The server is busy,
try again in a minute" and the server check raises an alert. Roughly 3–6 clients
can be active at once. If that alert becomes regular, the server needs more RAM.

---

## 5. Commands

| Command | What it does |
|---|---|
| `trial create <name> [--password X] [--days N]` | Creates the trial and prints its address and login. `--from file.dump` starts from an existing database |
| `trial list` | Name, address, state, days left, size, last visit |
| `trial extend <name> <days>` | Adds days to the end date. If the trial has already ended, it reopens for that many days from today |
| `trial password <name> [new]` | Resets the admin password |
| `trial delete <name>` | Final backup, then deletes. You must type the name to confirm |
| `trial release` | Moves every trial to the build dev is running |

**Names** are 2–20 lowercase letters, digits or hyphens, starting with a letter.
`dev`, `staging`, `production`, `www`, `api`, `admin` and `trial` are reserved.

### 5.1 Create

1. Check the name, free disk space, and that the trial image and tools image exist.
2. Create the database and its user. Only that user may connect to it.
3. Run migrations, `db:seed`, `db:seed:ledger`, then `set-admin`.
4. Write the client's files, start the socket, add the Caddy site and reload.
5. **Log in for real** over HTTPS with the new password. Only then print the details.

If any step fails, everything this run created is removed. Running it for a name
that exists changes nothing and says so.

### 5.2 Release

`trial release` takes the build dev is running, and refuses if a newer one is waiting. It keeps
that app image and its matching tools image under a `trial-<commit>` tag, so later dev deploys do not remove them. Then, one client at
a time: back up, stop, migrate, refresh permissions and document sequences,
switch the image, wake and check.

If a client fails, its database and previous image are put back, the others
continue, and the command ends with an error naming it.

**Never run `db:seed` on an existing trial.** It recreates `admin@makhzan.local`
with the password `admin` whenever that user is missing, and `set-admin` renames it.

### 5.3 Expiry

A daily timer checks `trial.conf`:

| When | What happens |
|---|---|
| Day 30 | The app stops. The address shows "Your trial has ended" with the `CONTACT` from `/srv/trials/config` |
| Days 30–60 | Data is kept and backed up nightly. `trial extend` brings it back |
| Day 60 | Final backup, confirmed in R2, then the database, files and address are deleted |

If the final backup fails, nothing is deleted and an alert is sent. R2 keeps
backups for 90 days, so a deleted client can be restored for about 90 days more.

### 5.4 Reminders

The same daily run (06:00 UTC, 08:00 in Libya) emails through healthchecks.io:

- 7, 3 and 1 days before a trial ends
- when a trial ends
- 7 days before its data is deleted, and when it has been deleted

Messages wait on the server until healthchecks.io accepts them, so a network
problem delays a reminder but does not lose it. They use a check of their own,
`HC_TRIALS_URL` in `/srv/backups/offsite.env`, which also alerts if the daily run
stops. Until that is set they go through the server check. healthchecks.io only
emails when a check goes from up to down, so each alert is followed by an "up".

---

## 6. Keeping clients apart

- **Data:** each database accepts only its own user, so a container's credentials
  open nothing else. Each user also has a connection limit.
- **Files:** a container mounts only its own `storage/`.
- **Logins:** every trial has its own random login secret, and cookies belong to
  one address.
- **Network:** containers share a network to reach Postgres. The most one could
  reach on another is the login page, which is already public.
- **Secrets:** database passwords and login secrets are random, stored in files
  only root can read, and never printed.

### Backups and monitoring

- `backup.sh` covers every trial, including sleeping and ended ones. It reads
  files from disk, not through the container, so a backup never wakes a trial.
- `server-check.sh` treats a sleeping trial as healthy. It checks that the shared
  Postgres is running and each active trial's socket is listening. It must **not**
  open trial addresses: doing that every 5 minutes would keep them all awake.

---

## 7. Moving Ali and dev

Done at an agreed time. Expect a few minutes of downtime for Ali.

1. Create an empty `ali` trial and check it works.
2. Stop the dev app and take a fresh dump of its database.
3. Restore the dump into Ali's database. Compare the row count of **every table**.
   There are no uploaded files to copy today; check again on the day.
4. Run `set-admin` to change `admin@makhzan.local` to `ali@makhzan.local`. His old
   password stops working. His 30 days start now.
5. Redirect `makhzan-dev.cn7bro.com` to `ali.trial.cn7bro.com`, keeping the page
   path. **The old DNS record stays.**
6. Open dev at `dev.trial.cn7bro.com`, with its login address updated. Dev keeps its
   own container and is always on. `update makhzan-dev` works as before.
7. After you and Ali confirm his data is right, reset dev to an empty database.

**Going back:** until step 7, dev's original data is untouched. Remove the
redirect, start dev, and Ali is where he was. Anything he entered in the new
trial in the meantime would not be in the old copy.

Then run `trial create mustafa`, and the third client once the name is known.

---

## 8. Risks

| Risk | Answer |
|---|---|
| **Passwords can be guessed.** Anyone who sees `ali1234` can work out `mustafa1234` and open that client's books | Accepted for now (D7). `--password` and `trial password` set a stronger one for any client |
| **Client names are public** through the addresses and certificate lists | Use a nickname for a client who minds |
| Many clients active at once fill the memory | The limits and alert in §4 |
| All trials share one Postgres, so an outage stops all of them | Production has its own. Trials accept this |
| The trial images take a few GB of disk | `trial create` and `trial release` check free space first |

---

## 9. Testing

**Automated, in the repo:** `set-admin` changes the right user, signs out sessions,
and the new password logs in while the old one fails. Script tests cover names,
dates, expiry and the undo after a failed create.

**On the server, with two throwaway trials, before Ali is touched:**

1. Wake time from asleep, and sleep after the idle time.
2. Trial A's database user cannot connect to trial B's database.
3. A session cookie from A does not work on B.
4. A file uploaded in A cannot be opened from B.
5. Print a PDF, sleep, wake, and print again.
6. Requests like a bot's do not wake a sleeping trial.
7. A nightly backup and a server check run with both asleep, and neither wakes.
8. Dates moved forward: the trial ends, reopens with `extend`, then is deleted only
   after its backup is in R2. Restore that backup.
9. A release with a deliberately broken migration puts the client back as it was.
10. A server reboot leaves every trial reachable.

---

## 10. Not included

- Moving production or the staging site from Hetzner. That is separate work. A client was
  trying staging with their own data in November, so check that before it is retired.
- A web page for managing trials.
- Clients signing up for a trial themselves.
- Bringing a deleted trial back under a new name. Its admin login carries the old one, so
  use `trial create <same name> --from <dump>`, then unpack its files into `storage/`.
- Turning a trial into a paid production site. The backup files are enough to do it
  by hand the first time.

---

## 11. Order of work

1. Prove sleep and wake with one throwaway container.
2. `set-admin` and its tests. Merge to dev, which also rebuilds the tools image.
3. The `trial` command, backups and monitoring, then every check in §9.
4. Move Ali and dev.
5. Create Mustafa and the third client.
