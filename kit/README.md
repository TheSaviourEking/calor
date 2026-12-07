# Server kit

The app-agnostic scripts that set up and look after any of the founder's servers: the shared
edge (Caddy), base system setup, the site installer and weekly cleanup. Nothing here knows about
one app; each app's own deploy files live in that app's repo (Calor: `deploy/`). Calor uses the
kit first; Settle copies it in January 2027, so the interfaces below stay as they are, and every
difference from the Settle plan is listed under "Changes from the Settle plan".

| File | Installed as | What it is |
|---|---|---|
| `setup.sh` | run by hand | idempotent server setup, `setup.sh <app> [<app>...]` |
| `edge/compose.yml` | `/srv/edge/compose.yml` | the edge, project `edge` |
| `edge/Caddyfile` | `/srv/edge/Caddyfile` | global options, then every site file |
| `edge-site.sh` | run by an app's rollout | installs or removes one site file, safely |
| `cleanup.sh` | weekly by cron | removes unneeded image tags and old build cache |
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
    with `visudo -cf` before it is put in place; an invalid file is never installed) and
    `/etc/cron.d/server-kit`.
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

## cleanup.sh

Weekly (Sunday 04:30, root). Touches only images named in `/etc/server-kit/images`, one name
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
It also keeps any image a container uses, running or stopped, by reference and by image ID.
Everything else of those names is removed, then build cache older than 168 h is pruned. If the
images file or any `deployed` file is unreadable or malformed (a line that is not a plain tag,
blank lines included), it removes nothing and exits 1. Decisions are made before anything is
removed. Logs go to stdout and `logger -t server-kit-cleanup`.

## Tests

Run on a laptop with Docker; each cleans up its containers, networks and volumes on exit.

```sh
sh kit/test/edge.sh      # edge + edge-site.sh, edge on 127.0.0.1:8080/8443, project kittest-edge
sh kit/test/edge-nonroot.sh  # edge-site.sh as deploy, server layout, inside docker:29-dind
sh kit/test/setup.sh     # setup.sh in a throwaway ubuntu:26.04 with the Docker socket mounted
sh kit/test/cleanup.sh   # cleanup.sh inside docker:29-dind (never touches local images)
```

Test-only switches (never set on a server):
- `setup.sh`: `SETUP_ROOT=<dir>` prefixes every file path; `SETUP_TEST_IN_CONTAINER=1` skips
  swapon, sysctl apply, systemctl (journald, docker, ssh) and the edge start, and counts swap
  as active once `/swapfile` is in fstab. Files are still written; `sshd -t` still runs when
  sshd is installed and `SETUP_ROOT` is empty.
- `edge-site.sh`: `EDGE_DIR`, `SITES_DIR`, `TLS_DIR`, `EDGE_PROJECT`, `EDGE_SITE_LOCK_WAIT`.
- `cleanup.sh`: `SRV_ROOT`, `IMAGES_FILE`.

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
   (the rollout's pre-migration backup; `backup.sh` arrives with the backup task).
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
