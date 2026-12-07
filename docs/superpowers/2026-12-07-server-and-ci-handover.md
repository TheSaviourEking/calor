# Handover: Calor's own server, CI builds and backups

Written 2026-12-07 by the Claude session working in `settle-prod`, for the Claude session
working in this repo (Calor). The founder asked for Calor's hosting work to continue here.
Read it all before acting. Everything below is decided unless listed under "Open questions".

## 1. What the founder wants

Calor goes back online, **as it is today** (not the rewrite), on its **own server in Ohio**,
with a staging copy beside it. Images are built in **GitHub Actions**, never on the server.
Users are meant to be global, so **Cloudflare's free plan** sits in front for caching. The
database is **self-hosted Postgres** on the server, with our own encrypted off-server backups.

Later, both Calor and Settle get rewritten as monorepos (web/Next, api, worker, mobile). The
setup built now must let those plug in without rework, but nothing is built for them yet.

## 2. How we got here (decisions, in order)

1. Settle (the founder's other app, repo `settle-prod`) runs on a Dallas server. The first
   idea was to put Calor on that server too. Rejected: Calor's shop and live-chat traffic could
   squeeze a payments app, and a payments app should not share a host with a shop.
2. **One server per app.** Calor's server is bought: **Ohio, 4 CPU, 8 GB RAM, 50 GB NVMe,
   4 TB/month transfer, 10 Gbit port.** Settle moves to its own Ohio server in January 2027.
3. **Ohio, not Texas,** because Atlantic cables land on the US east coast: Ohio is 20–30 ms
   closer to Europe and Africa. The database sits next to the app, so distance never slows
   queries.
4. **No managed database:** the founder cannot pay for Supabase Pro now. Neon/managed
   platforms are ruled out on cost. So Postgres runs on the server, and backups are our job.
5. **No container registry.** CI builds the images and sends them with
   `docker save | gzip -1 | ssh … 'gunzip | docker load'`. This is Tipme's pattern (another of
   the founder's projects, below). GHCR was rejected: private storage quota, one more credential.
6. **No secrets in GitHub.** The build gets only `NEXT_PUBLIC_*` values (from a GitHub
   environment *variable*). Runtime secrets live only in an env file on the server (mode 600).
   GitHub holds only the deploy SSH key and `known_hosts` (environment secrets). Calor's repo is
   **public**, so this matters doubly: nothing secret may appear in workflow logs either.
7. **Monitoring runs on the server, not in GitHub Actions:** scheduled workflows in public repos
   switch off after 60 days without activity. A host cron job checks every 5 minutes and pings a
   free healthchecks.io check, which emails the founder on a failure, or when pings stop.
8. **Cloudflare in front of every Calor hostname (orange cloud),** decided after the founder
   said users are global and asked for edge caching. This replaces the older "grey cloud" note
   in `Caddyfile.prod`: Cloudflare's free plan proxies WebSockets.
9. **Two copies each of web, chat and stream** for live, updated one at a time (no downtime),
   because the 8 GB server has room.

How several regions would work was discussed. App copies are easy. Databases need one primary
plus read copies, and checkouts still go to the primary. That is **not** being built: it is a
rewrite-era step, taken only when measurements show it is needed.

## 3. Calor today (facts found on 2026-12-07)

- **Stack:** Next.js 16 and Prisma 6 on Postgres; Bun. There are 128 Prisma models, 100 pages
  and 156 API routes, about 87k lines of TypeScript. It is large as code but light to run.
- **Outside services do the heavy work:** LiveKit Cloud (video), S3-compatible storage
  (`@aws-sdk/client-s3`), Stripe, Resend and Upstash Redis. Image processing uses `sharp`.
- **Web app:** it was on Vercel, and `https://calo.one` now returns **402** (Vercel deployment
  disabled), so the site is **down**. `calo.one` DNS is currently on Vercel DNS.
- **`mini-services/support-chat` and `mini-services/live-stream`:** these are Bun + Socket.IO
  with Redis pub/sub. They run under PM2 on an older server (`/opt/calor/{prod,staging}`,
  `ecosystem.config.js`, `Caddyfile.prod`). `chat.calo.one` resolves to Cloudflare.
- **Deploys:** `.github/workflows/deploy-prod.yml` and `deploy-staging.yml` compile the services
  and push them to that old server on pushes to `main` / `staging`. They must be **removed in
  the same change** that adds the new deploy workflows, so the two can never both deploy.
- **Database:** probably Neon free tier (`LAUNCH_CHECKLIST.md`), but this is **unconfirmed**.
- **`Dockerfile`:** `oven/bun:1`, Next standalone (`STANDALONE=true`, `bun run build:vps`).
  It runs `prisma migrate deploy` in `CMD` on **every start**. That must change: with two
  copies, both would migrate at once. Migrations run once per deploy, after a fresh backup,
  before the switch.
- **Branches:** `main` (production) and `staging` exist. `origin/HEAD` points to `staging`.

## 4. The design to build

The full design, written for both apps, is at
`/Users/dev/Workspace/settle-prod/docs/superpowers/specs/2026-12-07-server-kit-ci-design.md`.
Read it; the "Calor" sections apply to you. Calor-relevant summary:

**Server layout (the "server kit", meant to be identical on every server):**
```
/srv/edge/            edge Caddy (project `edge`): compose.yml, Caddyfile, sites/*.caddy
/srv/calor/           live (project `calor`): env (600), releases/<sha12>/, releases/deployed, release
/srv/calor-staging/   staging (project `calor-staging`), same shape
/srv/backups/         backup working dir (encrypted files only, short-lived)
/etc/server-kit/      backup.d/*.env, rclone.conf, watch.conf, watch.env (all 600)
```
- **Edge:**
  - `caddy:2.10.2-alpine` is the only container that publishes 80/443/443udp. Memory 256 MB.
  - The Caddyfile holds global options plus `import /etc/caddy/sites/*.caddy`.
  - There is one network per environment (`edge-calor`, `edge-calor-staging`). Each
    environment joins only its own; the edge joins both. Upstreams are addressed by network
    alias, never by container name.
  - Site files are written only by a `edge-site.sh install|remove <name> <file>` script. It
    validates the whole config in a throwaway Caddy, writes, reloads, and **restores the
    previous file if anything fails**, so one broken site can never take the edge down.
- **Images:** `calor-web:<sha12>` is built per environment, because `NEXT_PUBLIC_*` is baked in.
  Staging uses the tag `staging-<sha12>`. There are also `calor-chat:<sha12>` and
  `calor-stream:<sha12>` (new small Dockerfiles). Cleanup removes tags by these names only and
  keeps the last 3 deployed versions per environment plus any image a container uses.
- **Live services:**
  - `web` ×2, `chat` ×2, `stream` ×2, `redis` and `postgres` (17, named volume, internal
    network only).
  - A one-shot `migrate` (`prisma migrate deploy`) runs after a backup and before the switch.
  - The edge balances `web` round robin. `chat` and `stream` are balanced by client IP so
    sockets stay on one copy; Redis pub/sub keeps the copies in step.
  - A deploy replaces one copy at a time. Sockets on the replaced copy reconnect by themselves.
- **Staging:** one copy of each. Its memory is capped so it can never starve live.
- **Memory limits (8 GB + 4 GB swap):**

  | Part | Limit |
  |---|---|
  | Edge | 0.25 GB |
  | Live web | 2 × 1 GB |
  | Live chat, live stream | 2 × 256 MB each |
  | Live Redis | 128 MB |
  | Live Postgres | 1 GB |
  | Staging, all parts | ≈ 1.5 GB |
  | System | ~1 GB |
  | **Total** | **≈ 6.9 GB** |

  Live gets `oom_score_adj: -500`, staging `500`.
- **Housekeeping:**
  - Every container: json-file logs, 10 MB × 5. Tipme had a 26 GB uncapped staging log fill
    its disk and take production down.
  - journald capped at 200 MB.
  - A 4 GB swap file with `vm.swappiness=10`.
  - A weekly cleanup cron.
- **Domains:**
  - Live: `calo.one`, `www.calo.one`, `chat.calo.one`, `stream.calo.one`.
  - Staging: `staging.calo.one`, `chat-staging.calo.one`, `stream-staging.calo.one`.
- **Cloudflare (free):**
  - The `calo.one` zone moves from Vercel DNS to Cloudflare. Every record is proxied.
  - TLS mode "Full (strict)". Caddy serves a **Cloudflare Origin CA certificate** for Calor's
    sites, so there is no Let's Encrypt on this server.
  - Caddy trusts Cloudflare's IP ranges (`trusted_proxies`) so the app sees real visitor IPs.
    A monthly job refreshes the list.
  - Ports 80/443 accept **only Cloudflare's ranges**. The rules go in the `DOCKER-USER`
    iptables chain, because Docker bypasses ufw.
  - Cache static assets (`/_next/static/*`, images, fonts) at the edge. Do not cache HTML or
    API at first. Short `s-maxage` on public product/category pages is a later, measured step.
  - Before a site file is written, the DNS gate checks that the hostname resolves to
    Cloudflare and that the origin answers for it.
- **CI (GitHub Actions):**
  - **Checks:** on PRs and pushes to `main`/`staging`, using the existing `ci.yml`.
  - **Deploy staging:** after green checks on `staging`, or by hand.
  - **Deploy production:** `workflow_dispatch` only, from `main`, through a GitHub `production`
    environment whose deployment-branch rule allows `main` only.
  - **Each deploy:** build the images once in the runner; write the SSH key from secrets with
    a pinned `known_hosts` and `StrictHostKeyChecking=yes`; copy that version's deploy files to
    `releases/<sha12>/`; `docker save | ssh docker load`; run that version's deploy script on
    the server; delete the key in an `if: always()` step.
  - **Concurrency:** `deploy-calor-<env>`, with no cancellation.
  - **Server user:** `deploy`, in the docker group. This is accepted as root-equivalent, as in
    Tipme.
  - **The deploy script refuses, changing nothing,** if the image is not loaded.
- **Backups (nightly at 03:30):**
  1. `pg_dump -Fc` using a `postgres:17.6-alpine` client container and a `backup` role.
  2. Record per-table row counts.
  3. Encrypt both with **`age`** to the founder's public key. The private key never touches
     the server.
  4. `rclone copy --immutable` (image `rclone/rclone:1.71.1`) to **Backblaze B2**: the
     `daily/calor/<date>/` prefix, plus `monthly/calor/<YYYY-MM>/` on the 1st.
  5. Delete the local copy and touch `/var/lib/server-kit/backup-calor.ok`.

  Retention is set with B2 lifecycle rules: `daily/` after 14 days, `monthly/` after 365 days.

  A backup is also taken **before every migration**.

  The monthly `restore-check.sh calor <age-identity-file>` is run by hand with the founder's
  key. It restores into a throwaway Postgres, compares counts table by table, and prints
  PASS/FAIL.
- **Watch (every 5 minutes):**
  - Checks: each site answers its health route, each backup is under 26 hours old, disk is
    under 85%, the edge is running.
  - All pass: ping `HC_PING_URL`. Any fail: ping `HC_PING_URL/fail` with the names of the
    failed checks only.

## 5. Where the shared "kit" lives

The kit (edge, `setup.sh`, `edge-site.sh`, cleanup, backup, restore-check, watch) is meant to be
**the same on every server**. The Settle session wrote its interfaces in Tasks 3, 6 and 9 of
`/Users/dev/Workspace/settle-prod/docs/superpowers/plans/2026-12-07-server-kit-settle-ci.md`.
That plan has **not been executed**: no kit code exists yet anywhere.

**Ruling for you (Calor goes first):** build the kit in **this repo, under `kit/`**, to those
interfaces (Tasks 3, 6, 9: read them, they are exact), plus the Cloudflare pieces Settle does not
need (origin-only firewall, Origin CA cert, `trusted_proxies`). Keep it app-agnostic: no "calor"
inside `kit/` except in examples. Settle's plan will copy `kit/` from here in January. If you
find a better boundary, keep the interfaces stable or note every change in `kit/README.md`, so
the Settle session can adopt it.

## 6. Reference: Tipme already does most of this

`/Users/dev/Workspace/SynqHQ/Tipme` (GitHub `TheSaviourEking/Tipme`). **The local checkout is
stale and odd** (git needs `--work-tree=.`). Read `origin/main` only:
`git -C /Users/dev/Workspace/SynqHQ/Tipme show origin/main:<path>`.

| What to copy | Where (origin/main) |
|---|---|
| Ship over SSH | `scripts/ship-production.sh`, `scripts/ship-staging.sh` |
| Release dirs, `deployed`/`current`, lock, health waits, prune | `deploy/scripts/lib.sh` |
| Workflows: build once, staging-pass gate, key handling | `.github/workflows/deploy-staging.yml`, `deploy-production.yml` |
| Rollback | `deploy/scripts/rollback.sh` |
| Edge Caddyfile update: validate, check env, write, reload, restore | `scripts/ship-production.sh:39-84` |
| Off-site copy loop (`rclone copy --immutable`) | `deploy/scripts/offsite-loop.sh` |
| Container hardening: `read_only`, tmpfs, `no-new-privileges` | `deploy/compose.production.yml` |
| Gitleaks job | `.github/workflows/ci.yml:129-154` |

Do **not** copy Tipme's edge as is. It hard-codes Tipme names (`tipme-edge`, `edge-staging`,
`edge-production`, container names inside one big Caddyfile) and is updated only by Tipme's
production deploy. That is why ours uses per-environment networks, aliases and site files.

## 7. Open questions (ask the founder; these change the build)

1. **New server access:** the Ohio server's **IP**, and confirmation that the founder's usual
   root SSH key is installed. Do not guess; ask.
2. **Are `chat.calo.one` / `stream.calo.one` in use right now?** This decides whether the
   services' cutover must avoid any gap.
3. **Is there real customer data in Calor's database, and where is it** (Neon or elsewhere)?
   If yes: one `pg_dump` and restore into the new Postgres at cutover. The founder runs the
   dump; database credentials are never pasted into chat. If no: a fresh database.
4. **Can the old PM2 server be retired, and does it hold anything worth keeping** (uploads,
   Redis data)?
5. **Accounts the founder must create:**
   - a Cloudflare account for `calo.one`, with the nameservers changed at the registrar;
   - a Backblaze B2 bucket plus an application key limited to it;
   - an `age` key pair, made on the Mac with `age-keygen`; only the public key goes to the
     server;
   - a healthchecks.io check with a 5-minute period and 10-minute grace;
   - GitHub environments `staging` and `production`, with their secrets and variables.

## 8. What to do next

1. Read this file, the design (path in §4) and Tasks 3, 6 and 9 of the Settle plan (path in §5).
2. Ask the founder the open questions in §7, in one message, most important first.
3. Write the implementation plan in this repo (`docs/superpowers/plans/`), Settle-plan style:
   - the kit, Tasks 3/6/9 plus the Cloudflare pieces;
   - Calor's Dockerfiles: web (per environment, public values only, no migrate in `CMD`),
     chat, stream;
   - the compose files for live and staging;
   - deploy, rollout and rollback scripts;
   - the CI workflows, with the old PM2 workflows removed;
   - the migration and data move;
   - Cloudflare;
   - the first rollout, done with the founder.

   Then ask the founder to review it and choose how to run it. The founder used
   subagent-driven execution for the last plan.
4. Rehearse everything locally (Docker on the Mac) before it touches the server.

## 9. Working rules this founder has set (keep them)

- **Approval before anything outward-facing or hard to reverse:** touching the server, DNS,
  pushing, deleting or moving data, sending anything to anyone. Approval for one action does
  not cover the next.
- **Secrets:**
  - Never print a secret value, and never ask the founder to paste one.
  - Scripts name settings; they never echo their values.
  - Database changes and dumps against real data are run by the founder.
- **Decide, don't poll:** make engineering calls yourself and record them as "my call" with
  the reason. Ask only what truly needs the founder.
- **Privacy:** never put the founder's name, email or project details into requests to outside
  services.
- **Commits** end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. PR bodies end
  with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. Commit and push only
  when the founder says so.
- **Writing for the founder:** plain language, short, no jargon, file links as markdown links.
- **This file** is untracked on the `feat/discreet-by-default` checkout. Commit it wherever the
  hosting work's branch ends up, or leave it out; the founder decides.
