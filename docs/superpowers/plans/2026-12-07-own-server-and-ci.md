# Calor on its own server, built in CI — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Calor (as it is today) runs live and staging on its own Ohio server behind Cloudflare, built in GitHub Actions and shipped as images, with a self-hosted Postgres that is backed up nightly, encrypted, off the server.

**Architecture:** `kit/` holds everything that is the same on every server (edge Caddy, setup, site installer, cleanup, Cloudflare origin lock, backups, watch) and knows nothing about Calor; Settle copies it in January. `deploy/` holds Calor's own parts: compose files, site files, rollout, rollback, staging preflight, ship, timed jobs. CI builds `calor-web`, `calor-chat` and `calor-stream` with public values only, ships them with `docker save | gzip -1 | ssh docker load`, copies that commit's `deploy/` and `kit/` to `/srv/<env>/releases/<sha12>/`, and runs `rollout.sh` from there.

**Tech Stack:** POSIX sh, Docker Compose, Caddy 2.10.2, Postgres 17, Bun 1.3, Next.js 16 standalone, GitHub Actions, `age`, `rclone` (image), Cloudflare free plan, Backblaze B2, healthchecks.io.

**Spec:** `/Users/dev/Workspace/settle-prod/docs/superpowers/specs/2026-12-07-server-kit-ci-design.md` (its "Calor" sections), and the handover `docs/superpowers/2026-12-07-server-and-ci-handover.md`. Kit interfaces copied from Tasks 3, 6, 9 of `/Users/dev/Workspace/settle-prod/docs/superpowers/plans/2026-12-07-server-kit-settle-ci.md`. Reference implementation for shipping, release dirs, locks and health waits: Tipme `origin/main` (`git -C /Users/dev/Workspace/SynqHQ/Tipme show origin/main:<path>`), files listed in the handover §6.

**Facts that differ from the handover (checked 2026-12-07):**
- `calo.one` DNS is **already on Cloudflare** (nameservers `gordon`/`pam.ns.cloudflare.com`); records still point at Vercel. No nameserver move.
- `chat.`/`stream.calo.one` return 525 today (old origin dead); `calo.one` returns 402. Nothing is live, so cutover needs no zero-gap handling.
- **No real data:** fresh database. No dump/restore step.
- Product photos are on Cloudflare R2 (`src/lib/photos/storage.ts`); nothing on any server disk.
- Backups go to **Backblaze B2**, bucket `<backup-bucket>` (private, Object Lock 14 days compliance, lifecycle `daily/` 14 d, `monthly/` 365 d, key scoped to the bucket).
- Calor has four timed jobs (`src/app/api/cron/*`, POST with `Authorization: Bearer $CRON_SECRET`) that the old server ran from `scripts/setup-crontab.sh`: abandoned-cart `0 */6 * * *`, price-alerts `0 9 * * *`, stock-alerts `0 */4 * * *`, gift-cards `0 0 * * *`. The new server must run them (Task 8).
- The web app rate-limits on the **first** `X-Forwarded-For` entry (`src/lib/rate-limit.ts:101`), which a visitor can forge through Cloudflare. The edge must overwrite that header with the real visitor address (Task 7).
- The chat and stream services have no health route (bare `createServer()`); Task 2 adds one.

**My calls that change the design (recorded here and in `kit/README.md`):**
- Calor's DNS gate is replaced by an origin check: with Cloudflare proxying, DNS cannot show which origin answers, and the origin firewall makes an installed site file harmless before DNS moves. Site files are installed on deploy; the founder switches each record only after `curl --resolve` shows the origin answering, and the public check looks for the `X-Origin: calor` header.
- The web app keeps Upstash for rate limiting, as today. Pointing it at the server's Redis is a later change.

## Global Constraints

- The server never builds images. No `docker build` / `compose build` in any server-side script.
- No secrets in GitHub, in an image, in CI logs, or printed by any script. GitHub holds only `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS` (environment secrets) and `NEXT_PUBLIC_ENV`, `DEPLOY_HOST` (environment variables). The repo is public.
- The web build receives only lines matching `^NEXT_PUBLIC_[A-Z0-9_]*=`. Runtime secrets live only in `/srv/calor/env` and `/srv/calor-staging/env` (mode 600, owner `deploy`).
- Edge: `caddy:2.10.2-alpine`, project `edge`, dir `/srv/edge`, the only container publishing ports, `0.0.0.0:80`, `0.0.0.0:443`, `0.0.0.0:443/udp`; memory 256 MB.
- Networks: `edge-calor` (aliases `calor-web`, `calor-web2`, `calor-chat`, `calor-chat2`, `calor-stream`, `calor-stream2`), `edge-calor-staging` (aliases `calor-staging-web`, `calor-staging-chat`, `calor-staging-stream`). Each environment joins only its own; the edge joins all. Postgres and Redis sit only on their project's `internal: true` default network.
- Site files: `/srv/edge/sites/<name>.caddy`, written only by `kit/edge-site.sh`.
- Image tags: production `calor-web:<sha12>`, `calor-chat:<sha12>`, `calor-stream:<sha12>`; staging the same names with tag `staging-<sha12>`.
- Every container: json-file logs `max-size: 10m`, `max-file: "5"`. Live services `oom_score_adj: -500`, staging `500`.
- Memory limits: edge 256m; live web/web2 1g each, chat/chat2/stream/stream2 256m each, redis 128m (`--maxmemory 96mb`), postgres 1g; staging web 768m, chat 192m, stream 192m, redis 64m, postgres 256m.
- Backups: nightly 03:30 server time, `age`-encrypted to a public key (private key never on the server), `rclone copy --immutable` (`rclone/rclone:1.71.1`) to `b2:<backup-bucket>/daily/<name>/` and on the 1st also `monthly/<name>/`. Freshness file `/var/lib/server-kit/backup-<name>.ok`.
- Watch: every 5 minutes; `HC_PING_URL` on success, `HC_PING_URL/fail` on failure.
- Scripts: POSIX sh, `set -eu`, never echo a setting's value, compose stderr to `/dev/null` where it can contain secrets (Settle's `deploy/lib.sh` rule).
- Nothing in `kit/` names `calor` except in examples and comments.
- Commits in this repo carry **no** `Co-Authored-By` line (founder's rule for Calor, 2026-10-01; it overrides the handover's §9). Conventional-commit style. No push, no server change, no DNS or Cloudflare change, no account action without the founder's explicit approval for that action. Task 11 is run with the founder.

## Review Focus

1. **A forged visitor address.** A visitor sending their own `X-Forwarded-For` through Cloudflare must not choose their rate-limit key. Task 7 tests that the app sees exactly the address in `CF-Connecting-IP` from a trusted range, and the socket address from anywhere else.
2. **Two copies migrating at once, or migrating without a backup.** Only the one-shot `migrate` runs `prisma migrate deploy`; production refuses to migrate when the pre-migration backup fails. Task 8 tests both.
3. **A deploy whose images never arrived** (any one of the three) must refuse before touching any container. Task 8 tests each missing image.
4. **Staging with live settings.** Staging must refuse to start with a live Stripe key or a production URL. Task 8 tests a refused staging deploy changes nothing.
5. **A broken site file, or a stale Cloudflare range list,** must never take the edge down or lock Cloudflare out. Task 4 tests broken sites; Task 5 tests that a refresh fetching garbage keeps the old list and rules.

---

### Task 1: CI checks for `main` and `staging`, with a secret scan

**Files:**
- Modify: `.github/workflows/ci.yml`
- Create: `.gitleaks.toml` (only if Step 1 finds false positives)

**Interfaces:**
- Produces: workflow `CI`, callable with `workflow_call`, used by Task 9.

- [ ] **Step 1:** Run gitleaks locally over the whole history exactly as Tipme does (`zricethezav/gitleaks:v8.24.3@sha256:e1b35e12a8c6fa8901f060459cfb6b2fc4c484d3afbe3b029733a3bbfab07055 git /repo --redact --no-banner --log-opts=--all`). Any finding that is a real credential: **stop and report to the founder** (rule, file, commit only; it must be rotated, and the repo is public). Allowlist only proven placeholders, in `.gitleaks.toml`, one comment per entry.
- [ ] **Step 2:** `ci.yml`: triggers `pull_request` (branches `main`, `staging`), `push` (`main`, `staging`), `workflow_call`; `permissions: contents: read`; concurrency `ci-${{ github.ref }}` cancel-in-progress; Postgres service `postgres:17`; `bun-version: 1.3.6` (pinned, not `latest`); existing steps unchanged; add job `secrets` running the Step 1 command.
- [ ] **Step 3:** `docker run --rm -v "$PWD:/r" -w /r rhysd/actionlint:1.7.7` → clean.
- [ ] **Step 4:** Commit `ci: checks on main and staging, pinned bun, gitleaks over history`.

### Task 2: Health routes for web, chat and stream

**Files:**
- Create: `src/app/api/health/route.ts`, `src/__tests__/api/health.test.ts`, `mini-services/health.ts`, `src/__tests__/realtime/health.test.ts`
- Modify: `mini-services/support-chat/index.ts:30`, `mini-services/live-stream/index.ts:55`

**Interfaces:**
- Produces: `GET /api/health` → 200 `{"ok":true}` when `SELECT 1` answers within 2 s, else 503 `{"ok":false}`; no auth, `Cache-Control: no-store`, never names the error. `GET /healthz` on chat and stream → 200 `ok`, any other non-Socket.IO path → 404. `mini-services/health.ts` exports `healthHandler(req: IncomingMessage, res: ServerResponse): void`, passed to `createServer(healthHandler)` (Socket.IO keeps `/socket.io/` for itself).

- [ ] **Step 1:** Tests: web route with Prisma mocked → `SELECT 1` resolves → 200 `{ok:true}`; rejects → 503 `{ok:false}` and body has no error text; header `cache-control` is `no-store`. Realtime: spawn `bun mini-services/support-chat/index.ts` (and live-stream) with `PORT=0`-style free port, `REALTIME_TOKEN_SECRET` dummy, no Redis → `/healthz` 200 `ok`; `/nope` 404; `/socket.io/?EIO=4&transport=polling` 200.
- [ ] **Step 2:** Run `bun run test src/__tests__/api/health.test.ts src/__tests__/realtime/health.test.ts` → FAIL.
- [ ] **Step 3:** Implement per Interfaces.
- [ ] **Step 4:** Same command → PASS; `bun run lint && bunx tsc --noEmit` clean.
- [ ] **Step 5:** Commit `feat(health): health routes for web and both realtime services`.

### Task 3: Images with public values only

**Files:**
- Modify: `Dockerfile`, `.dockerignore`
- Create: `Dockerfile.realtime`, `deploy/build-images.sh`

**Interfaces:**
- Produces: `deploy/build-images.sh <tag> <public-env-file>` → builds `calor-web:<tag>`, `calor-chat:<tag>`, `calor-stream:<tag>` locally (CI and Mac). The file may contain only `^NEXT_PUBLIC_[A-Z0-9_]*=` lines, blank lines and `#` comments; anything else → exit 2, nothing built. Never prints values.
- `Dockerfile` (web): build stage takes `ARG PUBLIC_ENV_B64`, writes it to `.env.production`, runs `bun run build:vps`, removes the file; the existing placeholder `DATABASE_URL` arg stays. Runner: user `bun` (non-root); `CMD ["bun", "server.js"]` (**no migrate**); keeps `prisma/` and `node_modules` so the same image runs `bunx prisma migrate deploy` as the one-shot `migrate`; `HEALTHCHECK` using `bun -e` fetch of `http://127.0.0.1:3000/api/health` (the image has no curl).
- `Dockerfile.realtime`: `oven/bun:1.3.6`, `ARG SERVICE` (`support-chat` | `live-stream`); installs deps from root `package.json`/`bun.lock`, `bunx prisma generate`, copies `mini-services/`; user `bun`; `CMD ["bun", "mini-services/${SERVICE}/index.ts"]` (shell-free form via `ENV SERVICE`); `HEALTHCHECK` on `/healthz`. `calor-chat` = `SERVICE=support-chat`, `calor-stream` = `SERVICE=live-stream`.
- `.dockerignore` adds `.env*`, `dist`, `docs`, `kit`, `deploy`, `.github`, `mini-services/*/dist`.

- [ ] **Step 1:** Build with a placeholder public file: every `NEXT_PUBLIC_*` name found by `grep -rhoE 'NEXT_PUBLIC_[A-Z0-9_]+' src lib mini-services | sort -u`, URLs `http://localhost:3000`, features `false`, Stripe key `pk_test_placeholder`, and **no other env**. Expected: all three build. If `next build` needs a server secret at import, make that read lazy (inside the function); that is the only code change allowed here, and the report names each one.
- [ ] **Step 2:** Run web against a local `postgres:17` with a dummy runtime env file: `curl -fsS localhost:3999/api/health` → `{"ok":true}`; run chat and stream → `/healthz` 200. `docker inspect` health status becomes `healthy`.
- [ ] **Step 3:** No secret in the images: for each name in `.env.example` not starting `NEXT_PUBLIC_`, `docker history --no-trunc` and `docker run --rm --entrypoint sh calor-web:test -c 'grep -rl "<placeholder-runtime-value>" /app || true'` → nothing. `docker run --rm calor-web:test id -u` ≠ 0.
- [ ] **Step 4:** `build-images.sh` with a file containing `STRIPE_SECRET_KEY=x` → exit 2, no image created.
- [ ] **Step 5:** Commit `build: three images, public values only, no migrate on start`.

### Task 4: Server kit — edge, setup, site installer, cleanup

**Files:**
- Create: `kit/edge/compose.yml`, `kit/edge/Caddyfile`, `kit/edge-site.sh`, `kit/setup.sh`, `kit/journald.conf`, `kit/cleanup.sh`, `kit/cron`, `kit/README.md`, `kit/test/` (test scripts)

**Interfaces** (Settle plan Task 3, with the changes marked *new*, each recorded in `kit/README.md` under "Changes from the Settle plan"):
- `kit/setup.sh <app> [<app>...]` (root, idempotent): 4 GB `/swapfile` if no swap, `vm.swappiness=10`; journald 200 MB; packages `age dnsutils ipset`; user `deploy` (docker group, `authorized_keys` from `/root/deploy.pub` if present); networks `edge-<app>`, `edge-<app>-staging`; dirs `/srv/edge/sites` (700, owner `deploy`), `/srv/<app>`, `/srv/<app>-staging` (700, owner `deploy`), `/etc/server-kit` (700), `/etc/server-kit/tls` (700) *new*, `/var/lib/server-kit`; copies `kit/` to `/usr/local/lib/server-kit/` (root-owned) *new*, so cron and sudo use an installed copy rather than a release dir; installs `/etc/sudoers.d/server-kit` with `deploy ALL=(root) NOPASSWD: /usr/local/lib/server-kit/backup.sh *` *new* (rollout's pre-migration backup); installs `/srv/edge` files and starts the edge only if no other container publishes :443; installs `/etc/cron.d/server-kit`. Prints what changed; a rerun prints `nothing changed`. `SETUP_ROOT` prefixes every path (tests).
- Edge `Caddyfile`: global block `{ admin localhost:2019` then `import /etc/caddy/global.d/*.caddy }` *new* (empty on servers without Cloudflare), then `import /etc/caddy/sites/*.caddy`. Edge compose mounts `sites/`, `global.d/` and `/etc/server-kit/tls` (read-only, at `/etc/caddy/tls`) *new*; networks from `/srv/edge/networks.yml`, generated by `setup.sh`.
- `kit/edge-site.sh install <name> <file>` / `remove <name>`: `<name>` matches `^[a-z0-9-]+$`; copies current `sites/` to a temp dir, applies the change, `caddy validate` in a throwaway `caddy:2.10.2-alpine` with the edge's `global.d` and `tls` mounted too; on success writes into `/srv/edge/sites/` (keeping `<name>.caddy.previous`) and reloads; if reload fails, restores the previous file (or removes the new one), reloads, exit 1. `EDGE_DIR`, `SITES_DIR` overridable.
- `kit/cleanup.sh`: for each `/srv/*/releases/deployed`, keeps the last 3 tags; keeps any image a container uses (by reference and ID); removes other tags of names in `/etc/server-kit/images` (`calor-web`, `calor-chat`, `calor-stream` on this server); prunes build cache older than 168 h; aborts, removing nothing, if any file it relies on is unreadable or malformed. Port from Settle's `deploy/cleanup.sh`.
- `kit/cron`: cleanup Sunday 04:30; backup, watch and Cloudflare lines added in Tasks 5, 6, 10.

- [ ] **Step 1:** Edge test (edge on 8080/8443): install valid site `a` (`http://a.localhost:8080 { respond "a" }`) → `curl -H 'Host: a.localhost' localhost:8080` → `a`. Install broken `b` → exit 1, `a` answers, no `b.caddy`. Replace `a` with a broken one → exit 1, old `a` restored and answering. `remove a` → `a` gone. Empty `global.d` → edge starts.
- [ ] **Step 2:** `setup.sh` twice in a throwaway `ubuntu:26.04` container with the Docker socket mounted and `SETUP_ROOT=/tmp/root` → second run prints `nothing changed`.
- [ ] **Step 3:** `cleanup.sh` with fake tags `calor-web:a…f`, `deployed` listing `a b c d`, one container on `a` → keeps `a b c d`, removes `e f`; a malformed `deployed` → removes nothing, exit 1.
- [ ] **Step 4:** Commit `feat(kit): shared edge, idempotent setup, safe site installer, cleanup`.

### Task 5: Kit — Cloudflare origin lock and real visitor addresses

**Files:**
- Create: `kit/cloudflare.sh`, `kit/server-kit-firewall.service`, `kit/test/cloudflare.sh`
- Modify: `kit/cron` (monthly refresh), `kit/setup.sh` (installs the unit, does not enable it), `kit/README.md`

**Interfaces:**
- `kit/cloudflare.sh enable|refresh|apply|disable` (root):
  - `refresh`: fetches `https://www.cloudflare.com/ips-v4` (`CF_IPS_URL` overridable); accepts it only if every line is an IPv4 CIDR and there are at least 10 lines; otherwise keeps the current list and exits 1 (logged). On accept writes `/etc/server-kit/cloudflare-ips-v4.txt` and `/srv/edge/global.d/cloudflare.caddy` (`servers { trusted_proxies static <ranges>` + `client_ip_headers CF-Connecting-IP }`), validates and reloads the edge (restoring the old snippet if that fails), then `apply`.
  - `apply`: ipset `server-kit-cf` swapped in atomically from the list; `DOCKER-USER` rules, in order: `RETURN` for `ESTABLISHED,RELATED`; `RETURN` for tcp/udp with `--ctorigdstport 80,443` from `server-kit-cf`; `DROP` for tcp/udp `--ctorigdstport 80,443` arriving on the public interface (`CF_IFACE`, default: the interface of the default route). Idempotent: rules tagged with comment `server-kit-cf` are replaced, never duplicated.
  - `enable`: `refresh`, then `systemctl enable --now server-kit-firewall.service` (`After=docker.service`, runs `apply` at boot because Docker rebuilds its chains). `disable`: removes the tagged rules, the snippet and the unit.
- Cron: `17 5 1 * *` refresh. SSH (22) is not touched.

- [ ] **Step 1:** In a privileged `ubuntu:26.04` container (iptables, ipset, a `DOCKER-USER` chain created by the test), with `CF_IPS_URL` at a local file listing the test network's subnet as "Cloudflare": a client inside the list reaches a listener on 443; a client outside does not; `apply` twice → rule count unchanged.
- [ ] **Step 2:** `refresh` with a file of HTML or 3 lines → exit 1, list, snippet and rules unchanged.
- [ ] **Step 3:** Edge with the snippet and a site that echoes `{client_ip}`: request from a "Cloudflare" address with `CF-Connecting-IP: 203.0.113.7` → `203.0.113.7`; same header from outside the list → the socket address.
- [ ] **Step 4:** Commit `feat(kit): Cloudflare-only origin, trusted proxies, monthly range refresh`.

### Task 6: Kit — backups and restore check

**Files:**
- Create: `kit/backup.sh`, `kit/restore-check.sh`, `kit/backup.example.env`, `kit/test/backup.sh`
- Modify: `kit/cron` (03:30), `kit/README.md`

**Interfaces** (Settle plan Task 6):
- `/etc/server-kit/backup.d/<name>.env` (600): `PG_URL`, **or** `PG_CONTAINER` + `PG_DB` + `PG_USER` for a local database; `PG_SCHEMA` (optional); `AGE_RECIPIENT`; `RCLONE_REMOTE` (e.g. `b2:<backup-bucket>`). `/etc/server-kit/rclone.conf` (600).
- `kit/backup.sh [name]` (all names if none): dump with `pg_dump -Fc` (with `PG_CONTAINER`: `docker exec` into that container over its local socket as `PG_USER`, *my call, recorded in README*: no password exists or is needed; with `PG_URL`: `postgres:17.6-alpine`) → exact per-table row counts into `<file>.counts` → both encrypted with `age -r` → `rclone copy --immutable` to `daily/<name>/<UTC date>/` (file names carry a UTC time stamp, so a second run the same day never collides) and on the 1st also `monthly/<name>/<YYYY-MM>/` → local files removed → touch `/var/lib/server-kit/backup-<name>.ok`. Any failure: exit 1, `logger -t server-kit-backup`, no touch, no plaintext left in `/srv/backups`.
- `kit/restore-check.sh <name> <age-identity-file>` (by hand, founder's key read in place, never copied): newest daily → decrypt to a temp dir → restore into a throwaway `postgres:17.6-alpine` → compare counts per table, print PASS/FAIL per table and overall → on PASS write the date to `/var/lib/server-kit/restore-check-<name>` → remove container and temp files.

- [ ] **Step 1:** Local Postgres with two tables, a local `age` key, rclone remote type `local`: backup → only `.age` files uploaded, nothing left in the work dir; second run → two dumps, no error; restore-check → PASS; flip one byte of the uploaded dump → FAIL; `AGE_RECIPIENT` unset → exit 1, no `.ok`.
- [ ] **Step 2:** Commit `feat(kit): encrypted nightly backups off the server, restore check`.

### Task 7: Calor's compose files and site files

**Files:**
- Create: `deploy/compose.yml` (live), `deploy/staging/compose.yml`, `deploy/sites/calor.caddy`, `deploy/sites/calor-staging.caddy`, `deploy/env.example`, `deploy/sql/backup-role.sql`, `deploy/test/forwarded-for.sh`

**Interfaces:**
- Live compose, project `calor`, env file `/srv/calor/env`, image tag from `CALOR_TAG`: `postgres` (`postgres:17.6-alpine`, volume `pgdata`, healthcheck `pg_isready`), `redis` (`redis:8-alpine`, no persistence), `migrate` (profile `migrate`, `calor-web` image, `bunx prisma migrate deploy`, `restart: "no"`), `web`/`web2`, `chat`/`chat2`, `stream`/`stream2` with the aliases, limits and `oom_score_adj` in Global Constraints. Chat and stream get `PORT` 3031 / 3032, `REDIS_URL=redis://redis:6379` and `REDIS_KEY_PREFIX` `calor:prod:chat` / `calor:prod:stream` (as `ecosystem.config.js`). App containers: `read_only: true`, tmpfs `/tmp` and (web) `/app/.next/cache`, `security_opt: [no-new-privileges:true]`, `restart: unless-stopped`. Default network `internal: true`; app services also on external `edge-calor`.
- Staging compose: project `calor-staging`, `/srv/calor-staging/env`, one of each, `edge-calor-staging`, prefixes `calor:staging:*`, staging limits.
- `deploy/sites/calor.caddy`: `calo.one` → `reverse_proxy calor-web:3000 calor-web2:3000` (round robin, `health_uri /api/health`, `lb_try_duration 5s`); `www.calo.one` → 301 to `https://calo.one{uri}` (*my call*: apex is canonical); `chat.calo.one` → `calor-chat:3031 calor-chat2:3031`, `stream.calo.one` → `calor-stream:3032 calor-stream2:3032`, both `lb_policy client_ip_hash`. Every block: `tls /etc/caddy/tls/calo.one.pem /etc/caddy/tls/calo.one.key`; every `reverse_proxy`: `header_up X-Forwarded-For {client_ip}` and `header_up X-Real-IP {client_ip}` (overwrite, never append); header `X-Origin calor`.
- `deploy/sites/calor-staging.caddy`: `staging.`, `chat-staging.`, `stream-staging.calo.one`, same pattern, one upstream each, plus `X-Robots-Tag "noindex, nofollow"`.
- `deploy/env.example`: every runtime name the three services read (from `.env.example`, `ecosystem.config.js`), no values; `DATABASE_URL` shape `postgresql://calor:<password>@postgres:5432/calor`.
- `backup-role.sql`: idempotent; role `calor_backup` LOGIN, no password (local-socket only), `GRANT pg_read_all_data`.

- [ ] **Step 1:** `docker compose -f deploy/compose.yml config -q` and staging the same, with a dummy env → valid. Each file's `mem_limit` sum matches Global Constraints.
- [ ] **Step 2:** `forwarded-for.sh`: local edge with the Task 5 snippet, a self-signed pair at the tls paths, live site file, a stub upstream that echoes `X-Forwarded-For`. From a "Cloudflare" address with `X-Forwarded-For: 1.1.1.1` and `CF-Connecting-IP: 203.0.113.7` → upstream sees exactly `203.0.113.7`. From outside → the socket address only.
- [ ] **Step 3:** Commit `feat(deploy): Calor compose files and edge site files`.

### Task 8: Ship, rollout, rollback, staging preflight, timed jobs

**Files:**
- Create: `deploy/lib.sh`, `deploy/ship.sh`, `deploy/rollout.sh`, `deploy/rollback.sh`, `deploy/staging/preflight.sh`, `deploy/run-job.sh`, `deploy/calor-jobs.cron`, `deploy/test/rollout.sh`

**Interfaces:**
- `deploy/ship.sh <user@host> <sha12> <production|staging>`: from a machine holding the three images: `git archive` of that commit's `deploy/` and `kit/` into `/srv/<calor|calor-staging>/releases/<sha12>/`; `docker save` of the three images `| gzip -1 | ssh … 'gunzip | docker load'`; then runs `releases/<sha12>/deploy/rollout.sh <env> <sha12>`. SSH `-o BatchMode=yes -o StrictHostKeyChecking=yes`, key from `SSH_KEY_FILE`. `SHIP_NO_ROLLOUT=1` ships only. `SHIP_LOCAL=1` (tests) loads locally and uses a local dir.
- `deploy/rollout.sh <production|staging> <sha12>` (server, user `deploy`):
  1. Refuses, exit 2, nothing changed, unless all three images for the tag are loaded.
  2. Lock: `flock` on `/srv/calor/.deploy.lock` (shared by both environments).
  3. Staging only: `staging/preflight.sh` from the release dir; refusal → exit 2, nothing changed.
  4. `up -d --wait postgres redis`; apply `backup-role.sql` (idempotent).
  5. Production only: `sudo /usr/local/lib/server-kit/backup.sh calor`; failure → exit 1, no migration, no container changed.
  6. `run --rm migrate`; failure → exit 1, no app container changed.
  7. Production: `web` then `web2`, `chat` then `chat2`, `stream` then `stream2`, each `up -d --no-deps --no-build --wait`; staging: all three at once.
  8. `kit/edge-site.sh install calor|calor-staging <release>/deploy/sites/<file>`.
  9. Records `/srv/<env>/release`, `release.previous`, appends `releases/deployed`, symlink `/srv/<env>/current` → `releases/<sha12>`.
- `deploy/rollback.sh <env> [sha12]`: previous `deployed` entry (or given one, images must be loaded), one copy at a time, **no migration, no site change**. README states the rule this relies on: migrations must stay backward-compatible with the previous release (add, then remove a release later).
- `deploy/staging/preflight.sh`: reads values through `docker compose config` (Settle's `compose_env` pattern, never printing them); refuses when `STRIPE_SECRET_KEY` starts `sk_live_`, `NEXT_PUBLIC_BASE_URL` is not `https://staging.calo.one`, or `DATABASE_URL` does not point at host `postgres`.
- `deploy/run-job.sh <env> <job>`: `<job>` must be one of the four; runs `docker compose -p <project> exec -T web bun -e '<fetch POST to http://127.0.0.1:3000/api/cron/<job> with Bearer process.env.CRON_SECRET>'`, so the secret never appears on the host command line or in `ps`; logs status only, via `logger -t calor-job`; exit mirrors the HTTP result.
- `deploy/calor-jobs.cron` → `/etc/cron.d/calor-jobs` (installed by hand in Task 11), user `deploy`, production only, the four schedules from the facts above, via `/srv/calor/current/deploy/run-job.sh production <job>`. *My call:* staging runs jobs only by hand.

- [ ] **Step 1:** Failing tests first (`deploy/test/rollout.sh`, local, `SHIP_LOCAL=1`, edge from Task 4 on 8080/8443 with `http://` test site variants): each of the three images missing → exit 2, container IDs unchanged; staging env with `sk_live_x` → exit 2, IDs unchanged; backup command stubbed to fail → no `migrate` container ran, IDs unchanged; migration stubbed to fail → app IDs unchanged.
- [ ] **Step 2:** Implement per Interfaces.
- [ ] **Step 3:** Rehearsal: ship tag A → `/api/health` 200 through the edge; ship B while a loop requests every 0.2 s → zero failures, and a connected Socket.IO client reconnects by itself; `rollback.sh production` → A, zero failures; stop `web` → still 200; staging up beside live, live unaffected. `run-job.sh production stock-alerts` → logs a status line; `ps` during the run never shows the secret.
- [ ] **Step 4:** Commit `feat(deploy): ship, rolling rollout with backup-then-migrate, rollback, staging guard, timed jobs`.

### Task 9: CI deploy workflows; the old PM2 workflows removed

**Files:**
- Create: `.github/workflows/deploy-calor-staging.yml`, `.github/workflows/deploy-calor-production.yml`
- Delete: `.github/workflows/deploy-prod.yml`, `.github/workflows/deploy-staging.yml`

**Interfaces:**
- Consumes: `CI` (Task 1), `build-images.sh` (Task 3), `ship.sh` (Task 8).
- Both: `permissions: contents: read`; concurrency `deploy-calor-<env>`, `cancel-in-progress: false`; job `environment: <env>`; checkout the commit; `printf '%s\n' "$NEXT_PUBLIC_ENV" > "$RUNNER_TEMP/public.env"` from `vars.NEXT_PUBLIC_ENV`; `deploy/build-images.sh <tag> "$RUNNER_TEMP/public.env"`; key to `$RUNNER_TEMP/key` (600), `DEPLOY_KNOWN_HOSTS` to `~/.ssh/known_hosts`; `SSH_KEY_FILE=… deploy/ship.sh "deploy@${{ vars.DEPLOY_HOST }}" <sha12> <env>`; `if: always()` step removes the key. No step echoes a variable's value.
- Staging: `workflow_run` of `CI` completed with `conclusion == 'success'` on branch `staging` (deploys `workflow_run.head_sha`), and `workflow_dispatch` (calls `CI` first).
- Production: `workflow_dispatch` only; job `if: github.ref == 'refs/heads/main'`; calls `CI` first.

- [ ] **Step 1:** Write both, delete the two old ones in the same commit; `actionlint` clean; `grep -rn "VPS_HOST\|pm2" .github` → nothing.
- [ ] **Step 2:** Run the workflows' commands locally in order against the Task 8 rehearsal edge with `SHIP_LOCAL=1`.
- [ ] **Step 3:** Commit `ci: build in Actions and ship to Calor's server; remove PM2 deploys`.

### Task 10: Watch and runbook

**Files:**
- Create: `kit/watch.sh`, `kit/watch.example.conf`, `deploy/README.md`
- Modify: `kit/cron` (`*/5`), `kit/README.md`

**Interfaces** (Settle plan Task 9):
- `kit/watch.sh`: reads `/etc/server-kit/watch.conf` (`url <name> <https url> [status]`, `backup <name> <max hours>`) and `/etc/server-kit/watch.env` (`HC_PING_URL`, 600). Checks each URL (`curl -m 10`), each backup's `.ok` age, `/` under 85%, edge container running. All pass → `curl -fsS -m 10 "$HC_PING_URL"`; any fail → `"$HC_PING_URL/fail"` with `--data-raw` naming only the failed checks. Exit status mirrors the result.
- Calor's `watch.conf` (in `deploy/README.md`): `url web https://calo.one/api/health`, `url chat https://chat.calo.one/healthz`, `url stream https://stream.calo.one/healthz`, the three staging equivalents, `backup calor 26`.
- `deploy/README.md`: how a deploy works (CI and by hand with `build-images.sh` + `ship.sh`), rollback and the migration rule, staging, timed jobs, backups and the monthly restore check, and the founder's one-time tasks (Task 11).

- [ ] **Step 1:** Local listener as `HC_PING_URL`: one good, one bad URL → `/fail` with the bad name only; all good → success ping; a stale `.ok` → fail naming the backup.
- [ ] **Step 2:** Commit `feat(kit): 5-minute watch with external heartbeat; Calor runbook`.

### Task 11: First rollout (with the founder; each step approved separately)

Not code. Stop on any failure.

- [x] Founder: Ohio server **<server-ip>** (x86_64, Ubuntu 26.04.1); founder's `~/.ssh/megabox` key installed for root (2026-12-07). Host key ED25519 `SHA256:FK4QrG7UF+UukaRfeSkO6QLDFnX1v2XN5mXF6jOPjPk`.
- [x] Base setup done by hand 2026-12-07 with the founder's go-ahead: Docker from Docker's apt repo, `age dnsutils ipset`, 4 GB swap + `vm.swappiness=10`, journald 200 MB, Docker default logs 10 MB × 5 (`/etc/docker/daemon.json`), SSH key-only (`/etc/ssh/sshd_config.d/10-server-kit.conf`). `kit/setup.sh` must produce the same files, so it reports them unchanged.
- [ ] Claude runs `kit/setup.sh calor` from a `git archive` copy (removed after); checks swap, disk, `docker compose version`, edge running.
- [ ] Founder, Cloudflare dashboard: SSL/TLS mode **Full (strict)**; create an **Origin CA certificate** for `calo.one` and `*.calo.one` (15 years); save it to the server as `/etc/server-kit/tls/calo.one.pem` and `.key` (600) with a command Claude provides, never pasted in chat. Claude runs `kit/cloudflare.sh enable`.
- [ ] Founder: B2 key → `/etc/server-kit/rclone.conf`; `age-keygen` on the Mac, public key → `backup.d/calor.env`; healthchecks.io check (5 min period, 10 min grace) → `watch.env`. All by command, never in chat.
- [ ] Founder: write `/srv/calor/env` and `/srv/calor-staging/env` from `deploy/env.example` (fresh database password, new `REALTIME_TOKEN_SECRET`/`CRON_SECRET`/`JWT_SECRET`; Stripe test keys on staging). Old values from the PM2 server only if the founder chooses.
- [ ] Founder: GitHub environments `staging` (branch `staging`) and `production` (deployment branch rule: `main` only), each with `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`, `DEPLOY_HOST`, `NEXT_PUBLIC_ENV`; `deploy` user's public key to `/root/deploy.pub`, rerun setup.
- [ ] Founder approves merging this branch into `staging`, then into `main`; push.
- [ ] Staging deploy via CI → through the origin (`curl --resolve staging.calo.one:443:<ip> -k`) health 200, **run on the server** (`ssh root@SERVER 'curl -sk --resolve staging.calo.one:443:127.0.0.1 https://staging.calo.one/api/health -D -'`) once `cloudflare.sh enable` has run: from elsewhere the origin lock drops it. Founder points the three staging records at the server IP, **proxied** → public health 200 with `X-Origin: calor`.
- [ ] Production deploy via CI → origin check (on the server, same reason) → founder points `calo.one`, `www`, `chat`, `stream` at the server IP, proxied (removing the Vercel records) → public checks; `www` → 301; a `/_next/static/` file shows `cf-cache-status: HIT` on the second request; HTML shows no `HIT`; direct `curl https://<ip>` times out (origin locked).
- [ ] Install `/etc/cron.d/calor-jobs`; run each job once by hand → logged OK.
- [ ] `backup.sh calor` → files in B2 under `daily/calor/`; a second run the same day succeeds (**confirms Object Lock + `--immutable` work together**; if not, report and drop Object Lock with the founder's approval); `restore-check.sh calor <founder's key>` run by the founder → PASS.
- [ ] `watch.conf` + `watch.env` → healthchecks.io check turns green.
- [ ] Old PM2 server: founder decided 2026-12-07 it can be shut down (the founder does it; nothing is needed from it). Any credential it held that is also used elsewhere gets rotated. After merge, the founder deletes the GitHub secrets `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`. Then a follow-up commit removes `ecosystem.config.js`, `Caddyfile.prod` and `scripts/setup-crontab.sh`, and marks the old instructions in `DEPLOYMENT.md`/`LAUNCH_CHECKLIST.md` as replaced by `deploy/README.md`.
