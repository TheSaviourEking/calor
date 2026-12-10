# Server kit

The app-agnostic scripts that set up and look after any of the founder's servers: the shared
edge (Caddy), base system setup, the site installer, weekly cleanup, an opt-in Cloudflare
mode, and nightly encrypted off-server Postgres backups with a restore check. Nothing here knows about one app; each app's own deploy files live in that app's repo
(Calor: `deploy/`). Calor uses the kit first; Settle copies it in January 2027, so the
interfaces below stay as they are, and every difference from the Settle plan is listed under
"Changes from the Settle plan".

| File | Installed as | What it is |
|---|---|---|
| `setup.sh` | run by hand | idempotent server setup, `setup.sh <app> [<app>...]` |
| `edge/compose.yml` | `/srv/edge/compose.yml` | the edge, project `edge` |
| `edge/Caddyfile` | `/srv/edge/Caddyfile` | global options, then every site file |
| `edge-site.sh` | run by an app's rollout | installs or removes one site file, safely |
| `cleanup.sh` | weekly by cron | removes unneeded image tags and old build cache |
| `backup.sh` | nightly by cron, by an app's rollout through sudo | encrypted Postgres backups off the server |
| `restore-check.sh` | by hand | restores the newest backup into a throwaway postgres and compares row counts |
| `watch.sh` | every 5 minutes by cron | checks the server and pings healthchecks.io (see Watch) |
| `watch.example.conf` | example for `/etc/server-kit/watch.conf` | the checks to run |
| `backup-lib.sh` | (sourced by the two above) | shared parsing, rclone and row-count code |
| `backup.example.env` | example for `/etc/server-kit/backup.d/<name>.env` | one database to back up |
| `cloudflare.sh` | by hand, monthly by cron, at boot by the unit | opt-in Cloudflare mode: Cloudflare-only origin, real visitor addresses |
| `server-kit-firewall.service` | `/etc/systemd/system/server-kit-firewall.service` | re-applies the Cloudflare rules after Docker starts (installed, not enabled) |
| `cron` | `/etc/cron.d/server-kit` | the kit's timed jobs |
| `journald.conf` | `/etc/systemd/journald.conf.d/server-kit.conf` | journald 200M |
| `sysctl-server-kit.conf` | `/etc/sysctl.d/90-server-kit.conf` | `vm.swappiness=10` |
| `daemon.json` | `/etc/docker/daemon.json` | Docker's default logs, json-file 10m x 5 |
| `sshd-server-kit.conf` | `/etc/ssh/sshd_config.d/10-server-kit.conf` | key-only SSH |
| `sudoers` | `/etc/sudoers.d/server-kit` | lets `deploy` run the installed `backup.sh` as root |
| `test/` | (copied, not used on servers) | local tests, see below |

The whole kit is also copied to `/usr/local/lib/server-kit/` (root-owned); cron and sudo use
that copy, never a release dir that `deploy` can write.

## setup.sh

```sh
# as root, from a copy of the kit (for example: git archive HEAD kit | tar -x -C /root/kit-copy)
sh kit/setup.sh calor
```

Ubuntu only. Safe to rerun: it prints each thing it changed, and a rerun prints
`nothing changed`. In order:

1. Packages `ca-certificates curl gnupg sudo age dnsutils ipset` (only the missing ones).
2. Docker's apt repo: `/etc/apt/keyrings/docker.asc` (downloaded from
   `https://download.docker.com/linux/ubuntu/gpg` and refused unless its fingerprint is
   `9DC858229FC7DD38854AE2D88D81803C0EBFCD88`; a present key with that fingerprint is kept as is)
   and `/etc/apt/sources.list.d/docker.list` (`deb [arch=<dpkg arch> signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu <codename> stable`).
3. `/etc/docker/daemon.json` (written before Docker is installed; if Docker was already there
   and the file changed, Docker is restarted, and containers with a restart policy come back).
4. Docker Engine and the compose plugin (`docker-ce docker-ce-cli containerd.io
   docker-compose-plugin`) when `docker` is missing; the compose plugin alone when only that
   is missing. No buildx: servers never build images.
5. A 4G `/swapfile` (mode 600, fstab `/swapfile none swap sw 0 0`), only when no swap is
   active; `vm.swappiness=10`.
6. journald capped at 200M.
7. Key-only SSH, only when `/root/.ssh/authorized_keys` holds at least one key. The new file
   is checked with `sshd -t` before `systemctl try-reload-or-restart ssh`; if the check or the
   reload fails, the previous file is put back (or the new one removed) and setup exits 1.
8. User `deploy` in group `docker`; `~deploy/.ssh/authorized_keys` is replaced by
   `/root/deploy.pub` when that file exists.
9. Dirs: `/srv/edge/sites` (700, `deploy`), `/srv/edge/global.d`, `/srv/<app>` and
   `/srv/<app>-staging` (700, `deploy`), `/etc/server-kit` (700), `/etc/server-kit/tls` (700),
   `/var/lib/server-kit`.
10. The installed kit in `/usr/local/lib/server-kit/`, `/etc/sudoers.d/server-kit` (checked
    with `visudo -cf` before it is put in place; an invalid file is never installed),
    `/etc/cron.d/server-kit`, and `/etc/systemd/system/server-kit-firewall.service`
    (`systemctl daemon-reload` when it changed; never enabled here, see Cloudflare mode).
11. Docker networks `edge-<app>` and `edge-<app>-staging` (label `server-kit.edge=1`).
12. The edge files in `/srv/edge`, including the generated `networks.yml`, which lists every
    network carrying that label, so a run for one app never drops another app's network.
    The edge is started only if no other container publishes :443 (otherwise it prints the
    command to run after the cutover). If it is already running, a changed `compose.yml` or
    `networks.yml` recreates it (a few seconds' outage for every site) and a changed
    `Caddyfile` reloads it.

`setup.sh` does not write `/etc/server-kit/images`; see cleanup.

## The edge

`/srv/edge`, project `edge`, `caddy:2.10.2-alpine`, the only container publishing ports
(`0.0.0.0:80`, `0.0.0.0:443`, `0.0.0.0:443/udp`), 256 MB. It joins every app network; each
environment joins only its own, and sites reach upstreams by network alias. Its networks come
from `networks.yml`, so every compose command names both files:

```sh
docker compose -f /srv/edge/compose.yml -f /srv/edge/networks.yml up -d
```

Mounted: `Caddyfile` (one file: change it in place, never replace it), `sites/`, `global.d/`,
`/etc/server-kit/tls` read-only at `/etc/caddy/tls` (for example a Cloudflare origin
certificate), and the `caddy_data` volume (certificates). `global.d/*.caddy` holds server-wide
global options and is empty on a server without Cloudflare. The admin API listens on
`localhost:2019` inside the container only and is never published. Do not give a site port
2019: it would shadow the admin API inside the container, and reloads would then report success
without loading anything.

## edge-site.sh

```sh
edge-site.sh install <name> <file>    # -> /srv/edge/sites/<name>.caddy
edge-site.sh remove <name>
edge-site.sh install-global <name> <file>   # -> /srv/edge/global.d/<name>.caddy (root)
edge-site.sh remove-global <name>
```

`<name>` matches `^[a-z0-9-]+$`. The change is made in a temp copy of `sites/` and checked with
`caddy validate` in a throwaway `caddy:2.10.2-alpine` (no network) that also sees the edge's
`Caddyfile`, `global.d` and tls dir; a file that fails never reaches `sites/`. The tls dir is
not checked from the host (`/etc/server-kit` is 700 root, invisible to `deploy`); it is mounted
with `--mount type=bind`, which refuses a missing source, so a missing tls dir fails validation. Then the file is
written (the old one kept as `<name>.caddy.previous`) and the edge reloaded with
`docker exec <edge> caddy reload --config /etc/caddy/Caddyfile`. If the reload fails, the
previous file is put back (or the new one removed), the edge reloaded again, exit 1. An
identical file is left alone (`site <name> unchanged`, no reload). It refuses, changing
nothing, when the edge is not running. Runs as root or `deploy`. Exit 0 done, 1 refused or
failed, 2 usage.

`install-global` and `remove-global` do the same for a snippet of global options in
`global.d/` (validated with the whole config, written with `<name>.caddy.previous` kept,
reloaded, restored on a failed reload, same lock). `global.d` belongs to root, so they need
root; `cloudflare.sh` is their user.

## Cloudflare mode (cloudflare.sh)

Opt-in, per server, for a server whose sites are all proxied by Cloudflare (the Calor
server). A server not behind Cloudflare never runs `enable`, and then the unit is installed but
disabled, and the cron line and the unit do nothing. As root:

```sh
/usr/local/lib/server-kit/cloudflare.sh enable    # writes the marker, refresh, enables the unit
/usr/local/lib/server-kit/cloudflare.sh refresh   # monthly by cron (1st, 05:17)
/usr/local/lib/server-kit/cloudflare.sh apply     # by server-kit-firewall.service after Docker starts
/usr/local/lib/server-kit/cloudflare.sh disable
```

- **Marker** `/etc/server-kit/cloudflare.enabled`: written by `enable`, removed by `disable`.
  Without it `refresh` and `apply` log "not enabled" and exit 0.
- **`refresh`** fetches `CF_IPS_URL` (default `https://www.cloudflare.com/ips-v4`, at most 64 KB,
  30 s). CR characters and blank lines are dropped; the result is accepted only if every line is
  an IPv4 CIDR and there are at least 10. Otherwise it logs, exits 1 and changes nothing. On a
  good list it builds `global.d/cloudflare.caddy`:

  ```
  # Written by cloudflare.sh from /etc/server-kit/cloudflare-ips-v4.txt. Do not edit.
  servers {
  	trusted_proxies static <range> <range> ...
  	client_ip_headers CF-Connecting-IP
  }
  ```

  and installs it with `edge-site.sh install-global cloudflare` (validate, write, reload,
  restore on failure). If the edge refuses it, or is not running when the snippet changed,
  `refresh` exits 1 and the list and rules stay as they were. Then it writes
  `/etc/server-kit/cloudflare-ips-v4.txt` (644) and runs `apply`. An unchanged list leaves the
  snippet alone, so the edge is not reloaded.
- **`apply`** refuses (exit 1, rules untouched) when the list is missing, empty or invalid,
  when there is no `DOCKER-USER` chain (Docker not running), or when the public interface cannot
  be found. The public interface is `CF_IFACE`, by default the `dev` of `ip route show default`.
  It builds ipset `server-kit-cf` (`hash:net family inet`) under the temp name
  `server-kit-cf-new`, swaps it in with `ipset swap` and destroys the temp set, so the set is
  never empty or missing while a DROP rule exists. Then, in one `iptables-restore --noflush`
  transaction, it deletes every `DOCKER-USER` rule carrying comment `server-kit-cf` and inserts
  these at the top of the chain, in order (every one carries `-m comment --comment server-kit-cf`):

  ```
  -m conntrack --ctstate RELATED,ESTABLISHED -j RETURN
  -p tcp|udp -m set --match-set server-kit-cf src -m conntrack --ctorigdstport 80|443 -j RETURN
  -i <public iface> -p tcp|udp -m conntrack --ctorigdstport 80|443 -j DROP
  ```

  (4 RETURN and 4 DROP rules: one each for tcp/udp and 80/443; the conntrack match takes one
  port, not a list.) Docker publishes the edge's ports through DNAT, so in `DOCKER-USER` the
  destination port is already the container's; `--ctorigdstport` matches the port the visitor
  connected to. Rules without the comment are never touched. Rerunning gives the same rules.
- **`server-kit-firewall.service`**: oneshot, `RemainAfterExit=yes`, `After=`, `Requires=` and
  `PartOf=docker.service`, `WantedBy=multi-user.target docker.service`, runs `apply`. The set and
  the rules live only in the kernel, so they are gone after a reboot; the unit puts them back
  once Docker is up, and again whenever Docker restarts or is started (Docker may rebuild its
  chains). Between Docker starting and the unit running (a second or two at boot) the edge is
  open to everyone, as without Cloudflare mode.
- **`disable`** removes the marker, runs `systemctl disable --now` on the unit, deletes the
  tagged rules (one transaction), destroys the set and removes the snippet with
  `edge-site.sh remove-global cloudflare`. If a step fails it still does the others and exits
  1 (rerun it, for example once the edge is running). It leaves the list file and the unit
  file (setup.sh owns that one).
- **`enable`** writes the marker, runs `refresh` (on failure it removes the marker again, if
  it was not there before, and exits 1), then `systemctl enable --now server-kit-firewall.service`.
- **IPv4 only.** The edge publishes `0.0.0.0:80/443` only, so nothing on the server answers
  80/443 over IPv6 and there is no IPv6 path to the edge to filter. If the edge ever publishes
  on IPv6, this needs an `ip6tables` twin with `https://www.cloudflare.com/ips-v6`.
- **SSH (22) is never touched**: the rules match only original destination ports 80 and 443,
  only in `DOCKER-USER` (forwarded traffic to containers), never `INPUT`.
- Logs go to stdout and `logger -t server-kit-cloudflare`; nothing it handles is secret. One
  run at a time (`flock` on `/etc/server-kit/.cloudflare.lock`, up to 120 s); the snippet
  change also takes `edge-site.sh`'s lock.
- Exit 0 done or nothing to do, 1 refused or failed (current rules and files kept), 2 usage.

## cleanup.sh

Weekly (Sunday 04:30, root), and after each successful Calor rollout (`sudo -n`, under the
deploy lock). Touches only images named in `/etc/server-kit/images`, one name
per line (`#` comments and blank lines allowed). On the Calor server:

```
calor-web
calor-chat
calor-stream
```

**That file is written by hand at the first rollout; `setup.sh` does not write it.** Without
it, `cleanup.sh` removes no image tag, says so, still prunes old build cache, and exits 0.

Of those images it keeps, per `/srv/*/releases/deployed` (one entry per line, oldest first,
appended by each app's rollout), the last 3 distinct entries: a tag is kept when it equals an
entry or ends in `-<entry>`, so an entry `<sha12>` keeps both `<sha12>` and `staging-<sha12>`.
It also keeps the tag in each `/srv/*/release` and `/srv/*/release.previous` (the current and
the previous release) and any image a container uses, running or stopped, by reference and by
image ID. Everything else of those names is removed, then build cache older than 168 h is pruned. If the
images file or any `deployed`, `release` or `release.previous` file is unreadable, empty or
malformed (a line that is not a plain tag, blank lines included), it removes nothing and exits 1. Decisions are made before anything is
removed. Logs go to stdout and `logger -t server-kit-cleanup`.

## Backups (backup.sh, restore-check.sh)

Nightly at 03:30 server time (cron, root) every database named in `/etc/server-kit/backup.d/`
is dumped, encrypted to the founder's age public key and copied to a bucket, where the code only
copies and never overwrites or deletes. (Whether the server's key could delete is the bucket's
business: with Object Lock it cannot for the lock period, 14 days for Calor; after that the key
stored on the server can delete older copies, monthly ones included.) The private key is never stored on the server: it
stays on the founder's Mac, and `restore-check.sh` takes it on stdin into RAM (tmpfs) for the
length of one check (RAM can reach the swap file under memory pressure; the risk is small and
brief, but it is not zero). So a stolen server, disk image or bucket key reveals nothing.
`restore-check.sh` proves the newest backup restores.

### Files

- `/etc/server-kit/backup.d/<name>.env` (root, 600), one per database; `<name>` matches
  `^[a-z0-9-]+$`. See `backup.example.env`. Keys: `PG_CONTAINER` + `PG_DB` + `PG_USER` (a
  Postgres container on this server), **or** `PG_URL`; `PG_SCHEMA` (optional, one schema);
  `AGE_RECIPIENT` (`age1...`); `RCLONE_REMOTE` (`<remote>:<bucket>[/path]`, e.g.
  `b2:<backup-bucket>`). The file is **data, not shell**: it is never sourced;
  only `KEY=value` lines with those keys, blank lines and `#` comments are accepted, each value
  must have its key's shape (container, database and user names, a plain lower-case schema
  identifier, a 62-character `age1` key, a remote and bucket without `..`), a key may appear once,
  and the file must be a regular file owned by root and writable by root only. Anything else
  refuses the backup.
- `/etc/server-kit/rclone.conf` (root, 600): the remote, for B2 for example
  ```
  [b2]
  type = b2
  account = <keyID>
  key = <applicationKey>
  ```
  with an application key restricted to the bucket. Mounted read-only into
  `rclone/rclone:1.71.1`; never printed (rclone's own messages are dropped for that reason; to see
  them, run the same `docker run ... rclone/rclone:1.71.1 ...` by hand).
- `/srv/backups/` (700): the work dir, one `<name>.<stamp>/` (700) per run, removed when the run
  ends, whatever happens. Only the two encrypted files are ever written there.
- `/var/lib/server-kit/backup-<name>.ok`: touched only after a complete, verified upload (the
  watch checks its age). `/var/lib/server-kit/restore-check-<name>`: the date (UTC) of the last
  restore check that passed.

### backup.sh

```sh
/usr/local/lib/server-kit/backup.sh            # every backup.d/*.env (cron)
sudo /usr/local/lib/server-kit/backup.sh calor # one (an app's rollout, as deploy, before migrations)
```

Runs as root. Takes no options and at most one argument, a name matching `^[a-z0-9-]+$` (not
starting with `-`) with a `backup.d/<name>.env`; anything else is refused (exit 2). `deploy` may
run it through sudo with any arguments, so nothing it reads can redirect it: `PATH` is fixed,
`DOCKER_HOST`/`DOCKER_CONTEXT`/`DOCKER_CONFIG`/`DOCKER_TLS_VERIFY`/`DOCKER_CERT_PATH` are
unset, every path is fixed in the script, and the test-only switches below are ignored under
sudo. For each name:

1. **One snapshot.** A `psql` session opens a `REPEATABLE READ, READ ONLY` transaction and
   exports its snapshot; `pg_dump -Fc --snapshot=<id>` dumps that snapshot and the row counts are
   taken afterwards in the same transaction, so the dump and the counts describe exactly the same
   data even while the app writes.
   - `PG_CONTAINER`: `docker exec <container> pg_dump|psql ... -U <PG_USER> -d <PG_DB>` over the
     container's local socket, which the official image trusts: no password exists or is needed.
     pg_dump's version is the server's.
   - `PG_URL`: `postgres:17.6-alpine` on the host network. The URL is parsed in the script and
     passed as `PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSSLMODE` in the environment of
     `docker run -e NAME` (names only on the command line), so `ps` never shows it. Accepted:
     `postgres[ql]://user[:password]@host[:port]/db[?sslmode=...]`, reserved characters
     percent-encoded. (The container's environment is visible to `docker inspect`, so to the
     `docker` group, for the seconds the container runs.)
   - `PG_SCHEMA`: `pg_dump -n <schema>` and counts for that schema only. Otherwise every schema
     except `pg_catalog`, `information_schema` and `pg_*`.
2. **Dump, checked, encrypted, never in plaintext on disk.**
   `pg_dump | tee <fifo> | age -r <AGE_RECIPIENT> > <name>-<stamp>.dump.age`; the fifo feeds
   `pg_restore -f /dev/null` (same image as pg_dump), which reads the archive to its end and fails
   on an empty, truncated or corrupt archive. POSIX sh has no `pipefail`, so every stage writes its
   own exit status; the backup fails if pg_dump, the check, tee or age failed, even when age
   produced a file.
3. **Counts:** one line per table, `schema.table<TAB>count`, exact `count(*)` (ordinary and
   partitioned tables), ordered by schema and table (`COLLATE "C"`), piped into
   `age -r` > `<name>-<stamp>.counts.age`.
4. **Upload** with `rclone copy --immutable` to `<RCLONE_REMOTE>/daily/<name>/<UTC YYYY-MM-DD>/`,
   and on the 1st (UTC) also to `<RCLONE_REMOTE>/monthly/<name>/<UTC YYYY-MM>/`. `<stamp>` is the
   UTC time `YYYYmmddTHHMMSSZ`, so a second run the same day (a rollout's backup after the nightly
   one) never collides. The dump goes first, the counts second, so a counts file means a complete
   pair. Then `rclone lsf` must show both objects with the local sizes. The code only copies:
   nothing on the remote is deleted or replaced. (rclone 1.71.1 ignores `--immutable` when the
   source is a single file and replaces a different object of the same name; the upload therefore
   names the work dir with `--include /<file>`, where `--immutable` holds. The test checks it.)
5. The work dir is removed and `backup-<name>.ok` touched.

Any failure: exit 1, logged, the `.ok` file not touched, the work dir removed. With no name,
every `backup.d/*.env` runs (each in its own process); one failing does not stop the others, and
the exit is 1 if any failed. Logs go to `logger -t server-kit-backup` and stderr: names, stamps,
sizes, table counts, reasons; never a URL, password, rclone setting or key.

### restore-check.sh

Run from the founder's Mac; the key goes over SSH on stdin and never touches the server's disk:

```sh
ssh root@<server> /usr/local/lib/server-kit/restore-check.sh calor - < ~/calor-backup-age-key.txt
# or, logged in as a user with passwordless sudo:
ssh <user>@<server> sudo /usr/local/lib/server-kit/restore-check.sh calor - < ~/calor-backup-age-key.txt
```

(No `-t`: stdin is the key. A sudo that asks for a password cannot work this way.)

The identity argument is `-` or a file path:
- `-` reads the key from stdin into `/run/server-kit-restore-key.XXXXXX/identity` (dir 700).
  `/run` must be tmpfs (`stat -f -c %T` says `tmpfs` or `ramfs`), otherwise it refuses before
  reading anything. The dir is removed on exit, whatever happens. Empty stdin is refused.
- A path is accepted only if the file (symlinks resolved) is on tmpfs or ramfs, and is read in
  place; a file on a disk is refused with a pointer to the `-` form.

`age -d -i` reads that RAM copy; the key is never printed or logged. Then it lists
`<RCLONE_REMOTE>/daily/<name>/`, takes the newest **complete pair** (the highest stamp that has
both `.dump.age` and `.counts.age`), downloads and decrypts it into a temp dir
`/srv/backups/restore-<name>.XXXXXX` (700), starts `postgres:17.6-alpine` as
`server-kit-restore-<name>-<pid>` (`--rm`, `--network none`, no published ports), restores with
`pg_restore --no-owner --no-privileges --exit-on-error`, counts every table again with the same
query and compares. It prints one line per table, `PASS <table> <count>` or `FAIL <table> ...`
(a table missing on either side is FAIL), then `PASS overall` or `FAIL overall`. On PASS it
writes today's UTC date to `/var/lib/server-kit/restore-check-<name>`. The container and the
temp dir are removed on exit, whatever happens. Exit 0 PASS, 1 FAIL (including a backup that
does not decrypt, a missing pair or a failed restore, a key file on a disk), 2 usage.

### The founder's age key

On the Mac, once:

```sh
age-keygen -pq=false -o ~/calor-backup-age-key.txt   # prints "Public key: age1..."
```

`-pq=false` asks for a classic key: newer age makes a post-quantum key unless told otherwise, and
`backup.sh` accepts only a classic `age1...` key as `AGE_RECIPIENT`. (An age too old to know
`-pq=false` says so and stops; it makes classic keys anyway, so run the line without it.)

Keep that file off the server (password manager plus an offline copy: without it no backup can
ever be read). Only the `age1...` public key is stored on the server, as `AGE_RECIPIENT`; the
private key only ever passes through, on stdin into RAM, during `restore-check.sh`.
`age-keygen -y ~/calor-backup-age-key.txt` prints it again.

### The bucket (B2)

Private bucket, an application key restricted to it, **Object Lock** on by default (14 days,
compliance mode), and lifecycle rules:

| Prefix | Rule |
|---|---|
| `daily/` | hide 14 days after upload, delete 1 day after hiding |
| `monthly/` | hide 365 days after upload, delete 1 day after hiding |

(B2 lifecycle fields: `fileNamePrefix`, `daysFromUploadingToHiding`, `daysFromHidingToDeleting`.)

Object Lock cannot be tested locally. On the first real run (Task 11) confirm it:
1. `backup.sh calor` exits 0 and logs `backup calor ok`.
2. In the B2 web UI (file details), each new file shows Object Lock retention mode `compliance`
   with a "retain until" date 14 days ahead. B2 applies the bucket's default retention to every
   upload, whichever API rclone uses; if a file shows no retention, stop: the default is not on.
3. A hard delete of one of those files with the bucket key must fail with a retention error:
   `rclone deletefile --b2-hard-delete b2:<bucket>/daily/calor/<date>/<file>` (run with the
   server's rclone.conf, by hand). Then run `restore-check.sh` once.

### Freshness

The nightly cron line writes nothing anywhere but syslog and the `.ok` files; the watch (below)
checks the age of `backup-<name>.ok`. `restore-check.sh` is run by hand,
monthly is a sensible habit, and its date file shows when it last passed.

## Watch (watch.sh)

Every 5 minutes (cron, root) `watch.sh` runs its checks and pings healthchecks.io: `HC_PING_URL`
when all pass, `HC_PING_URL/fail` when any fails. The `/fail` body is the failed check names, one
per line, plain text, nothing else. If the pings stop (dead server, dead cron, broken
`watch.env`), healthchecks.io raises the alarm itself. Exit: 0 all passed and pinged, 1 a check
or a ping failed, 2 `watch.env` unusable (nothing pinged).

Files (both root, 600, **data, never sourced**; see `watch.example.conf`):
- `/etc/server-kit/watch.conf`: `url <name> <https url> [status]` and `backup <name> <max hours>`;
  blank lines and `#` comments allowed; `<name>` matches `^[a-z0-9-]+$`.
- `/etc/server-kit/watch.env`: only `HC_PING_URL=https://...`, once. Any other line, a repeated
  key, a value that is not `https://` or holds a character outside `A-Za-z0-9/._~:@%+=?&-`
  refuses the run (exit 2, logged, nothing pinged).

Checks:
- `url`: `curl -fsS -o /dev/null -m 10 -w '%{http_code}'`, compared with the expected status
  (default 200). Redirects are not followed, so a redirect fails unless it is the expected status.
- `backup`: `/var/lib/server-kit/backup-<name>.ok` exists and is younger than the hours given.
- `disk`: `/` under 85% used.
- `edge`: a running container of compose project `edge`, service `caddy` (`kit/edge/compose.yml`).
- `cloudflare-firewall` and `cloudflare-ranges`, only when `/etc/server-kit/cloudflare.enabled`
  exists: the first fails if `systemctl is-failed --quiet server-kit-firewall` says failed or the
  unit is not active; the second if `/etc/server-kit/cloudflare-ips-v4.txt` is missing or older
  than 45 days.
- `watch-conf`: a broken or missing `watch.conf` (a bad line, an `http://` URL) fails this check
  instead of passing silently.

`HC_PING_URL` is a secret: whoever holds it can fake health. It is never printed or logged
(log lines hold check names only) and goes to curl on stdin (`-K -`), so it is not in `ps`. A
failed ping is logged (`logger -t server-kit-watch`) and the script exits 1.

## Tests

Run on a laptop with Docker; each cleans up its containers, networks and volumes on exit.

```sh
sh kit/test/edge.sh      # edge + edge-site.sh, edge on 127.0.0.1:8080/8443, project kittest-edge
sh kit/test/edge-nonroot.sh  # edge-site.sh as deploy, server layout, inside docker:29-dind
sh kit/test/setup.sh     # setup.sh in a throwaway ubuntu:26.04 with the Docker socket mounted
sh kit/test/cleanup.sh   # cleanup.sh inside docker:29-dind (never touches local images)
sh kit/test/cloudflare.sh  # firewall in a privileged ubuntu:26.04, then the real edge in docker:29-dind
sh kit/test/backup.sh    # backup.sh + restore-check.sh inside docker:29-dind, remote of type local
sh kit/test/watch.sh     # watch.sh against a local HTTPS listener; needs python3 and openssl, no Docker
```

Test-only switches (never set on a server):
- `setup.sh`: `SETUP_ROOT=<dir>` prefixes every file path; `SETUP_TEST_IN_CONTAINER=1` skips
  swapon, sysctl apply, systemctl (journald, docker, ssh) and the edge start, and counts swap
  as active once `/swapfile` is in fstab. Files are still written; `sshd -t` still runs when
  sshd is installed and `SETUP_ROOT` is empty.
- `edge-site.sh`: `EDGE_DIR`, `SITES_DIR`, `TLS_DIR`, `EDGE_PROJECT`, `EDGE_SITE_LOCK_WAIT`.
- `cleanup.sh`: `SRV_ROOT`, `IMAGES_FILE`.
- `cloudflare.sh`: `EDGE_SITE` (the `edge-site.sh` to call; the firewall test uses a stub) and
  `EDGE_DIR` (passed on to `edge-site.sh`). `CF_IPS_URL` and `CF_IFACE` are real settings.
- `watch.sh`: `SERVER_KIT_TEST_WATCH=1` enables `SERVER_KIT_TEST_CONF_DIR`,
  `SERVER_KIT_TEST_STATE_DIR`, `SERVER_KIT_TEST_DISK_PATH`, `SERVER_KIT_TEST_DISK_MAX` and
  `SERVER_KIT_TEST_PATH` (put in front of `PATH`, to stub `curl`, `docker`, `systemctl`).
- `backup.sh`, `restore-check.sh`: `SERVER_KIT_TEST_RCLONE_DIR` (a dir mounted at `/data`,
  rclone's working dir, in every rclone container, so a remote of type `local` outlives the
  container), `SERVER_KIT_TEST_NOW` (the UTC stamp, to test the 1st of a month) and
  `SERVER_KIT_TEST_RUN_DIR` (`restore-check.sh`: the dir used instead of `/run` for a key read
  from stdin; the tmpfs check still applies, and the test mounts a real tmpfs there). All are
  ignored when the script was started through sudo (`SUDO_UID`, `SUDO_USER` or `SUDO_COMMAND`
  set), so `deploy` can never use them; every production path is fixed in the script.

## Calor design calls (recorded here as the plan requires)

- Calor's DNS gate is replaced by an origin check: with Cloudflare proxying, DNS cannot show
  which origin answers, and the origin firewall makes an installed site file harmless before
  DNS moves. Site files are installed on deploy; the founder switches each record only after
  `curl --resolve` shows the origin answering, and the public check looks for the
  `X-Origin: calor` header.
- The web app keeps Upstash for rate limiting, as today. Pointing it at the server's Redis is a
  later change.

## Changes from the Settle plan

Settle plan: `settle-prod/docs/superpowers/plans/2026-12-07-server-kit-settle-ci.md`, Task 3.

Interfaces (from the Calor plan, Task 4):
1. Packages add `ipset` (for the Cloudflare origin firewall).
2. `/srv/edge/sites` is owned by `deploy` (Settle: 700 only), so a rollout running as `deploy`
   can write site files.
3. New `/etc/server-kit/tls` (700), mounted read-only into the edge at `/etc/caddy/tls`.
4. New: the kit is copied to `/usr/local/lib/server-kit/` (root-owned); cron runs that copy.
5. New: `/etc/sudoers.d/server-kit`, `deploy ALL=(root) NOPASSWD: /usr/local/lib/server-kit/backup.sh *`
   (the rollout's pre-migration backup; `backup.sh` arrives with the backup task) and
   `deploy ALL=(root) NOPASSWD: /usr/local/lib/server-kit/cleanup.sh` (no arguments: the
   rollout's image cleanup under its deploy lock, after the release is recorded).
6. New: the Caddyfile's global block imports `/etc/caddy/global.d/*.caddy`; the edge mounts
   `global.d/`, and `edge-site.sh` validates with `global.d` and the tls dir mounted too.

Rulings made for Calor:
7. `setup.sh` installs Docker Engine and the compose plugin from Docker's apt repo when
   `docker` is missing, verifying the repo key's fingerprint.
8. `setup.sh` owns the base files a by-hand setup put on the first Calor server, byte for byte,
   so a run there reports them unchanged: `docker.asc`, `docker.list`, `daemon.json`,
   `/swapfile` + fstab, `/etc/sysctl.d/90-server-kit.conf`, the journald file (renamed from
   Settle's `settle.conf` to `server-kit.conf`), and the key-only SSH drop-in with its safety
   checks.
9. `/etc/server-kit/images` is written by hand at the first rollout; without it cleanup
   removes nothing.

My calls:
10. Packages also include `gnupg` (fingerprint check) and `sudo` (`visudo`, sudoers), which
    Ubuntu server images already have; and `ca-certificates curl` for the key download.
11. No `docker-buildx-plugin`: servers never build.
12. `networks.yml` lists every network labelled `server-kit.edge=1` plus this run's, instead
    of only this run's apps, so a run for one app never drops another's network.
13. `edge-site.sh`: an unchanged file is not reloaded; it refuses when the edge is not running;
    it takes a `flock` on `sites/.edge-site.lock` when `flock` exists, retrying `flock -n`
    once a second and giving up after `EDGE_SITE_LOCK_WAIT` seconds (default 120) with
    "another edge-site.sh holds the lock"; validation runs with
    `--network none`. Test-only overrides `TLS_DIR` and `EDGE_PROJECT` join `EDGE_DIR` and
    `SITES_DIR`. The tls dir is mounted with `--mount` (refuses a missing source) and not
    checked from the host, so it works as `deploy`.
14. `cleanup.sh`: a `deployed` entry also keeps tags ending in `-<entry>` (so staging's
    `staging-<sha12>` tags are covered whether its `deployed` holds `<sha12>` or the full tag);
    the last 3 are counted as distinct entries (a rollback re-appending an entry does not push
    out a third version); blank or malformed lines abort; all removals are decided before any
    is made. Test-only overrides `SRV_ROOT` and `IMAGES_FILE` replace Settle's
    `SETTLE_STATE`/`STAGING_STATE`. Old build cache is pruned on every run, with or without
    the images file.
15. `setup.sh` reports mode and owner corrections, writes the edge `Caddyfile` in place (the
    edge mounts it as one file) and reloads or recreates a running edge when its files change.
    It rejects the app name `edge` (it would collide with `/srv/edge`).
16. Tests: the edge test maps 8080:8080 and 8443:8443 (the test sites listen on 8080 inside
    the container) through `test/edge.override.yml`; the cleanup test runs in `docker:dind`
    so it never removes local images or build cache; `test/edge-nonroot.sh` runs
    `edge-site.sh` as `deploy` in `docker:dind` with the server's dir modes.
17. `setup.sh` has a test-only switch, `SETUP_TEST_IN_CONTAINER=1`, for a throwaway
    container: it skips swapon, sysctl apply, systemctl (journald, docker, ssh) and the edge
    start, and counts swap as active once `/swapfile` is in fstab. Files are still written and
    `sshd -t` still runs when sshd is installed. (`SETUP_ROOT` is in the Settle plan.)
18. The repo's `.gitignore` has a bare `test` rule; `!/kit/test/` was added after it so the kit's
    tests are tracked (Settle's repo needs the same if it ignores `test`).

Interfaces (from the Calor plan, Task 5):
19. **New, not in the Settle plan at all:** Cloudflare mode, documented above: `cloudflare.sh
    enable|refresh|apply|disable`, `server-kit-firewall.service` (installed by `setup.sh`, never
    enabled by it), the monthly cron line `17 5 1 * *` (`cloudflare.sh refresh`), the marker
    `/etc/server-kit/cloudflare.enabled`, the list `/etc/server-kit/cloudflare-ips-v4.txt`, the
    snippet `/srv/edge/global.d/cloudflare.caddy`, ipset `server-kit-cf` and the `DOCKER-USER`
    rules tagged `server-kit-cf`. Opt-in: on a server that never runs `enable` (Settle's, which
    is not behind Cloudflare) none of it does anything.

My calls:
20. `edge-site.sh install-global|remove-global` write `global.d/<name>.caddy` with the same
    validate, write, reload and restore steps and the same lock as site files, so `cloudflare.sh`
    reuses them instead of a second copy of that logic.
21. The unit is also `Requires=docker.service` and `WantedBy=docker.service` (besides `After=`,
    `PartOf=` and `multi-user.target`): `PartOf` covers a Docker restart, `WantedBy` a Docker
    stop and start, so the rules come back either way.
22. `refresh` installs the snippet before it writes the list or touches the rules: if the edge
    refuses it (or is down while the snippet changed) nothing changes. CR characters and blank
    lines in the download are dropped before the check.
23. `disable` disables the unit rather than deleting its file (`setup.sh` would reinstall it),
    and keeps the downloaded list.
24. Test-only override `EDGE_SITE`; the firewall test stubs `systemctl`.

Interfaces (from the Calor plan, Task 6):
25. `PG_CONTAINER` + `PG_DB` + `PG_USER` as an alternative to `PG_URL`, for a database in a
    container on the server: `docker exec` over the container's trusted local socket, no password
    (Settle's `PG_URL` mode is kept). `/srv/backups` is the work dir.

My calls:
26. The dump and the counts come from one exported snapshot (`pg_dump --snapshot`), so they agree
    even while the app writes.
27. The plaintext dump is never written: `pg_dump | tee <fifo> | age`, and `pg_restore -f
    /dev/null` reads the stream from the fifo to its end, which fails on an empty, truncated or
    corrupt archive; each stage's exit status is checked (no `pipefail` in POSIX sh).
28. `backup.d` files are parsed as data (allowed keys, one shape per value, root-owned, not
    group- or world-writable), never sourced: `backup.sh` runs as root, and `deploy` can start it.
    `backup.sh` takes no options and refuses a name starting with `-`.
29. `PG_URL` is parsed in the script and handed to the container as `PG*` environment variables,
    never on a command line; `sslmode` is the only query parameter accepted. The postgres image
    runs on the host network so the URL means what it means on the server.
30. Upload order dump then counts; after upload `rclone lsf` must show both with the local sizes
    before the `.ok` file is touched. Uploads use the work dir plus `--include /<file>` because
    rclone 1.71.1 ignores `--immutable` for a single-file source.
31. `restore-check.sh` takes the private key as `-` on stdin (run over SSH from the founder's
    Mac) into a 700 dir under `/run`, refusing unless `/run` is tmpfs, or as a path only if that
    file is on tmpfs; never from a disk. It takes the newest *complete* pair, restores with
    `--no-owner --no-privileges --exit-on-error` into a container with `--network none`, and
    treats a table missing on either side as FAIL.
32. Shared code in `backup-lib.sh` (sourced from the installed kit's own dir).
33. Test-only switches `SERVER_KIT_TEST_RCLONE_DIR`, `SERVER_KIT_TEST_NOW` and
    `SERVER_KIT_TEST_RUN_DIR`, ignored under sudo.
34. `watch.sh` (Calor plan Task 10; Settle plan Task 9) adds two checks when
    `/etc/server-kit/cloudflare.enabled` exists: `cloudflare-firewall` (the unit
    `server-kit-firewall` is failed or not active) and `cloudflare-ranges`
    (`cloudflare-ips-v4.txt` missing or older than 45 days). A broken `watch.conf` fails a check
    named `watch-conf`; a repeated check name is listed once. `watch.env` is parsed as data and
    refused (exit 2) on anything but one `HC_PING_URL=https://...`. The ping URL goes to curl on
    stdin. Test-only switches `SERVER_KIT_TEST_WATCH=1` with `SERVER_KIT_TEST_CONF_DIR`,
    `SERVER_KIT_TEST_STATE_DIR`, `SERVER_KIT_TEST_DISK_PATH`, `SERVER_KIT_TEST_DISK_MAX` and
    `SERVER_KIT_TEST_PATH`, ignored without the switch and under sudo.
