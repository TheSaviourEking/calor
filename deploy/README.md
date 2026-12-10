# Calor server runbook

How Calor runs on its own server, and what to do when something needs you. Written for the
founder. Every command here is real: copy it as it is, and change only the words in
`CAPITALS` (they are explained when they first appear).

Words used here:

- **The server**: the one rented computer that runs Calor. `SERVER` below means `calor-server`,
  a short name your Mac knows once you add it (below). Its real address (an IP address like
  `203.0.113.10`) is in your hosting account.
- **Production**: the real shop at `calo.one`. **Staging**: a copy for trying things first, at
  `staging.calo.one`.
- **A release**: one version of the shop, named by the first 12 letters and digits of its
  commit (for example `3f9c1a2b4d5e`). That name is the **sha12**.
- **Rolling back**: putting the previous release back.
- **Mac**: your own computer. Commands marked "on the Mac" run there. Commands that start with
  `ssh root@SERVER` run on the server from your Mac.

**Once, on the Mac: teach it the server's name.** The server only lets in your own ssh key, and
a plain `ssh` does not offer that key unless told to. Add these lines to `~/.ssh/config`
(create the file if it does not exist), with the server's real address and your key's file:

```
Host calor-server
    HostName 203.0.113.10
    IdentityFile ~/.ssh/YOUR-KEY
    IdentitiesOnly yes
```

After that, every `ssh root@SERVER ...` here is typed as `ssh root@calor-server ...`. Without it
the server answers `Permission denied (publickey)`.

Never paste a password, key or token into a chat. Where a secret is needed, this file shows how
to type or paste it straight into a file on the server.

## 1. How a deploy works

- **Staging deploys by itself.** When code is pushed to the `staging` branch on GitHub and its
  tests pass, GitHub builds the shop and puts it on staging.
- **Production deploys only when you ask.** In GitHub: Actions, "Deploy Calor production", "Run
  workflow", branch `main`. The tests run first, and only code that is on `main` is accepted. If
  you set a required reviewer (section 8), they must approve first.

GitHub builds the three programs (web, chat, stream) and sends them to the server over SSH. The
server never builds anything. Then, on the server, in this order:

1. **Checks.** It refuses, changing nothing, if a setting file or image is missing.
2. **Database and Redis** (the shop's memory) are started and checked healthy.
3. **Backup.** Production only: a fresh encrypted backup of the database goes off the server.
   If it fails, the deploy stops and nothing changes.
4. **Database change.** New tables or columns are applied ("migration"). If this fails, the
   deploy stops and the old shop keeps running.
5. **One copy at a time.** The shop runs as two copies. It restarts the first copy on the new
   release, waits until it is healthy, then the second. Visitors keep being served by the other
   copy. Chat and stream work the same way. Staging has one copy of each, so it blinks briefly.
6. **Site file and record.** The web address settings are refreshed, and the server writes down
   which release is live (`/srv/calor/release`).
7. **Clean-up.** After a successful deploy the server removes images it no longer needs. It
   always keeps the live release and the one before it, and the last three. If this step fails,
   the deploy is still live and the job says so as a warning.

Running the same deploy again is safe: every step can be repeated.

**If the connection drops in the middle** (the GitHub job fails with a lost connection, or you
close the Mac during a by-hand deploy), the server side stops where it was, possibly between the
two copies of the shop. Nothing is lost: run the same deploy again and it finishes.

## 2. Deploying by hand from the Mac (if GitHub is down)

You need the repository on the Mac, checked out at the commit you want (for production: `main`),
Docker Desktop running, and the deploy key (section 8, step 5).

**Give Docker enough memory first:** the web build needs about 12 GB. In Docker Desktop:
Settings, Resources, Memory, 12 GB or more, Apply.

On the Mac, in the repository:

```sh
SHA=$(git rev-parse --short=12 HEAD)
```

Save the public build settings (the same lines as the GitHub variable `NEXT_PUBLIC_ENV`, public
values only) in a file, for example `~/calor-public-prod.env`. Then build the three images. The
server is an Intel/AMD machine, so the build must say so:

```sh
BUILD_PLATFORM=linux/amd64 deploy/build-images.sh "$SHA" ~/calor-public-prod.env
```

Ship and roll out. This uses SSH key `~/.ssh/calor-deploy` as user `deploy`:

```sh
SSH_KEY_FILE=~/.ssh/calor-deploy deploy/ship.sh deploy@SERVER "$SHA" production
```

For staging the image tag starts with `staging-`, and `ship.sh` ends with `staging`:

```sh
BUILD_PLATFORM=linux/amd64 deploy/build-images.sh "staging-$SHA" ~/calor-public-staging.env
SSH_KEY_FILE=~/.ssh/calor-deploy deploy/ship.sh deploy@SERVER "$SHA" staging
```

`ship.sh` refuses, and sends nothing, if an image is missing or was built for the wrong kind of
computer. The first time, your Mac must already know the server (a plain `ssh root@SERVER` once
does it).

## 3. Rolling back

To put the previous release back on production (run it from the Mac):

```sh
ssh root@SERVER "su -s /bin/sh deploy -c 'sh /srv/calor/current/deploy/rollback.sh production'"
```

For staging use `/srv/calor-staging/current/deploy/rollback.sh staging`. To go to a particular
release, add its sha12 at the end (`... production 3f9c1a2b4d5e`). Rolling back twice brings you
back to where you started. A rollback needs the old release's programs still on the server (the
clean-up after each deploy keeps the live release, the one before it and the last three); if they are gone it says so and changes nothing, and you ship that
release again as in section 2.

To see which releases exist:

```sh
ssh root@SERVER 'cat /srv/calor/release; ls /srv/calor/releases'
```

**The rule for database changes.** A rollback never undoes a database change. So every database
change must keep working with the release before it. Add things now; remove old things one
release later. If a change breaks the previous release, rolling back will not help.

**When a deploy fails after its database change** (step 5 or 6 in section 1), the database is
already on the new layout. The error message ends with the exact command to put the shop back on
the release it was running before. It looks like this, with the real sha12 filled in by the
message:

```sh
sh /srv/calor/current/deploy/rollback.sh production 3f9c1a2b4d5e
```

Run it as the `deploy` user, like this:

```sh
ssh root@SERVER "su -s /bin/sh deploy -c 'sh /srv/calor/current/deploy/rollback.sh production 3f9c1a2b4d5e'"
```

Use the sha12 from the message, not the one above. If the message says no release is recorded,
it was the very first deploy: fix the cause and run the deploy again. If a deploy fails before
the database change (backup or migration), nothing changed and you only need to fix the cause.

## 4. Staging

Staging has its own database, its own settings file (`/srv/calor-staging/env`) and its own
addresses (`staging.calo.one`, `chat-staging.calo.one`, `stream-staging.calo.one`). Before every
staging deploy, `deploy/staging/preflight.sh` checks the settings file and **refuses the deploy**
(nothing changes) when:

- `STRIPE_SECRET_KEY` is missing or is a live key (`sk_live_` or `rk_live_`). Staging takes test
  keys (`sk_test_`) only, so a test can never charge a real card.
- `NEXT_PUBLIC_BASE_URL` is not exactly `https://staging.calo.one`.
- `DATABASE_URL` is empty or does not point at staging's own database (host `postgres`).
- `POSTGRES_PASSWORD` is empty.
- the settings file has `SEARCH_INDEXING=on` (only production may; see 4.1).
- the settings file is missing, not mode 600, or cannot be read.

It never prints the values. To run the check by hand:

```sh
ssh root@SERVER "su -s /bin/sh deploy -c 'sh /srv/calor-staging/current/deploy/staging/preflight.sh'"
```

### 4.1 Search indexing switch (production only)

Production tells search engines to stay away until one line is in `/srv/calor/env`:
`SEARCH_INDEXING=on`. Staging never takes it (its preflight refuses a file that has it). Nothing
is rebuilt and no new code ships: the live release is restarted so it reads the new line.

Turn indexing on:

```sh
ssh root@SERVER "printf '\nSEARCH_INDEXING=on\n' >> /srv/calor/env"
ssh root@SERVER "su -s /bin/sh deploy -c 'cd /srv/calor/current && sh deploy/rollout.sh production \$(basename \$(pwd -P))'"
```

Turn it off again:

```sh
ssh root@SERVER "sed -i '/^SEARCH_INDEXING=/d' /srv/calor/env"
```

then run the second command above once more. Do not reuse the one-time setup command in section 8
(it replaces the whole settings file), and do not use the GitHub workflow "Deploy Calor production"
(it ships whatever is on `main`).

## 5. Timed jobs

Five jobs run by themselves on production (not on staging). **The server's clock is UTC**, not
local time.

| Job | When (UTC) | What it does |
|---|---|---|
| `abandoned-cart` | 00:00, 06:00, 12:00, 18:00 | emails people who left items in their cart (1 to 72 hours ago) |
| `price-alerts` | 09:00 every day | emails customers whose watched product dropped in price |
| `stock-alerts` | 00:00, 04:00, 08:00, 12:00, 16:00, 20:00 | emails customers waiting for a product to come back in stock |
| `gift-cards` | 00:00 every day | sends gift cards that were scheduled for delivery |
| `unpaid-orders` | quarter past every hour | cancels unpaid orders so their items, points, gift card money and promo codes go back: bank transfers after 7 days (the buyer gets an email), card checkouts after 24 hours (only once Stripe confirms nothing was paid) |

Each run writes one line to the server's log. To read the latest lines:

```sh
ssh root@SERVER 'journalctl -t calor-job -n 20 --no-pager'
```

A good line looks like `job=gift-cards env=production status=200 duration=1s`.

To run one now, by hand (job names: `abandoned-cart`, `price-alerts`, `stock-alerts`,
`gift-cards`, `unpaid-orders`):

```sh
ssh root@SERVER "su -s /bin/sh deploy -c 'sh /srv/calor/current/deploy/run-job.sh production gift-cards'"
```

Staging runs jobs only by hand, with `/srv/calor-staging/current/deploy/run-job.sh staging
<job>`. The schedule is installed once (section 8, step 9).

## 6. Backups and the monthly restore check

Every night at 03:30 (server time, UTC) the database is dumped, **locked with your age key**
(only you can open it) and copied to the Backblaze B2 bucket `<backup-bucket>`.
For the first 14 days a copy cannot be deleted or changed by anyone, the server included (Object
Lock). After 14 days that protection ends: the key stored on the server can delete a copy older
than that, so the monthly copies kept for a year are **not** safe from someone who takes over the
server. Daily copies are kept 14 days and the one from the 1st of each month for a year. Every
production deploy also takes a backup first.

A backup that has never been restored is only a hope. **Once a month**, prove that the newest one
restores. Run this on the Mac. It sends your private key to the server's memory for the length of
the check, never to its disk (it sits in RAM; under heavy memory pressure the operating system
could in theory move RAM contents to the server's swap file, which is on disk and not encrypted.
The risk is small and brief, but it is not zero):

```sh
ssh root@SERVER /usr/local/lib/server-kit/restore-check.sh calor - < ~/calor-backup-age-key.txt
```

It ends with `PASS` when the backup restored and every table has the same number of rows as when
the backup was taken. Anything else: tell your developer the same day. To see when the last check
passed:

```sh
ssh root@SERVER 'cat /var/lib/server-kit/restore-check-calor'
```

To run a backup now (it also refreshes the freshness mark that the watch looks at):

```sh
ssh root@SERVER /usr/local/lib/server-kit/backup.sh calor
```

### Restoring production from a backup (your procedure)

Use this only when the live database is damaged or lost: a bad database change, deleted data, a
lost disk. It **replaces the live database with the backup**: everything saved after the backup
is gone. You run it yourself, from the Mac, with the real database; your developer can read along
but should not hold your key. The restore check above only proves a backup restores; this does the
real thing.

**1. Pick the backup.** Backups are in `daily/calor/<date>/` as `calor-<stamp>.dump.age`. The
backup taken by a deploy is the newest one before that deploy's time (the stamp is UTC,
`YYYYmmddTHHMMSSZ`). Log in to the server and list them:

```sh
ssh root@SERVER
rc() { docker run --rm --mount type=bind,src=/etc/server-kit/rclone.conf,dst=/config/rclone/rclone.conf,readonly rclone/rclone:1.71.1 --config /config/rclone/rclone.conf "$@" </dev/null; }
rc lsf -R --files-only b2:<backup-bucket>/daily/calor/ | grep '\.dump\.age$'
```

Write down the one you want, for example `2026-12-20/calor-20261220T033000Z.dump.age`. If the
damage is the newest data only, take the newest. (`rc` and the next steps are all typed in this
one login; leave it open.)

**2. Keep what is there now.** The bucket never overwrites, so a backup of the damaged state costs
nothing and may still be useful:

```sh
/usr/local/lib/server-kit/backup.sh calor
```

**3. Stop the shop.** This takes the site down until step 8. Postgres and Redis keep running.

```sh
cd /srv/calor/current
dcp() { CALOR_TAG=$(cat /srv/calor/release) CALOR_ENV_FILE=/srv/calor/env docker compose -p calor -f deploy/compose.yml --env-file /srv/calor/env "$@"; }
dcp stop web web2 chat chat2 stream stream2
```

**4. Give the server your key, in memory only.** From a second terminal on the Mac (the key goes
over SSH on stdin into `/run`, which is RAM, like the restore check):

```sh
ssh root@SERVER 'stat -f -c %T /run | grep -qx tmpfs && umask 077 && mkdir -p -m 700 /run/calor-restore && cat > /run/calor-restore/key' < ~/calor-backup-age-key.txt
```

It must print nothing and succeed. (If `/run` were not RAM it refuses.) The same swap remark as
in the restore check above applies.

**5. Replace the database.** Back in the server login. The dump is downloaded, decrypted and
restored in one stream; the readable dump never touches the disk. Put the file name from step 1
in place of the example:

```sh
f=2026-12-20/calor-20261220T033000Z.dump.age
docker exec calor-postgres-1 psql -U calor -d postgres -c 'DROP DATABASE calor WITH (FORCE)' -c 'CREATE DATABASE calor'
rc cat "b2:<backup-bucket>/daily/calor/$f" | age -d -i /run/calor-restore/key | docker exec -i calor-postgres-1 pg_restore -U calor -d calor --no-owner --exit-on-error
rm -rf /run/calor-restore
```

No output from `pg_restore` means it worked. If it prints an error, the database is incomplete:
do not start the shop; repeat this step (the first command makes it empty again) with the same
or an earlier file, and keep your key out of the terminal history. The last line removes your key
from the server (do it even after a failure).

**6. Put the backup role back, then the database layout.**

```sh
docker exec -i calor-postgres-1 psql -q -v ON_ERROR_STOP=1 -U calor -d calor < /srv/calor/current/deploy/sql/backup-role.sql
dcp run --rm -T migrate
```

The migration brings an older backup up to the layout the running release expects. If you are
restoring because **a database change of the release itself was the problem**, do not run
`migrate`: the same change would run again. Instead go back to the release that matches the
backup (the one before the bad deploy, from `cat /srv/calor/releases/deployed`) with
`sh /srv/calor/current/deploy/rollback.sh production <sha12>` as the `deploy` user (section 3);
it starts the shop on that release, so continue at step 8.

**7. Start the shop.**

```sh
dcp up -d --no-deps --no-build --wait --wait-timeout 180 web web2 chat chat2 stream stream2
```

**8. Check.** From the Mac:

```sh
curl -s -o /dev/null -w '%{http_code}\n' https://calo.one/api/health
```

It must print `200`. Then open the shop and look at the newest order or product you expect to
exist. Tell your developer what you restored and why; the database is now as of the backup time.

## 7. Watching

Every 5 minutes the server checks itself and tells healthchecks.io, a free service that watches
for you. It emails you when the checks fail, **and also when the server stops reporting at all**
(power cut, crash). No email means the pings are arriving.

What it checks, and the name shown in the email:

| Name | The check |
|---|---|
| `web`, `chat`, `stream` | the live shop, chat and stream answer their health page with 200 |
| `staging-web`, `staging-chat`, `staging-stream` | the same for staging |
| `calor` | the last good backup is less than 26 hours old |
| `disk` | the server's disk is less than 85% full |
| `edge` | the front door program (Caddy) is running |
| `cloudflare-firewall` | the rule that lets only Cloudflare reach the server is active |
| `cloudflare-ranges` | Cloudflare's address list is less than 45 days old |
| `watch-conf` | the watch's own settings file is readable |

**A failure email** says the check is DOWN. Open it on healthchecks.io: the last "failure"
entry lists the names above that failed, one per line. An email with no failure entry means the
pings simply stopped: the server, its network or its cron is down. Then:

- `web`, `chat` or `stream`: the program is down or unhealthy. See section 9.
- `calor`: the backup did not finish last night. Run it by hand (section 6) and read
  `journalctl -t server-kit-backup`.
- `disk`: the disk is nearly full. `ssh root@SERVER 'df -h /; docker system df'`. Tell your
  developer.
- `edge`: `ssh root@SERVER 'docker ps --filter name=edge'`. If it is not running:
  `ssh root@SERVER 'docker compose -f /srv/edge/compose.yml -f /srv/edge/networks.yml up -d'`.
- `cloudflare-firewall`: `ssh root@SERVER 'systemctl status server-kit-firewall'`.
- `cloudflare-ranges`: the monthly refresh failed. Run
  `ssh root@SERVER /usr/local/lib/server-kit/cloudflare.sh refresh` and read the answer.
- `watch-conf`: `/etc/server-kit/watch.conf` has a bad line (section 8, step 8).

The watch's own notes are in the log (names only, never the secret address):

```sh
ssh root@SERVER 'journalctl -t server-kit-watch -n 20 --no-pager'
```

The ping address is a secret: anyone who has it can make the server look healthy. If it leaks,
make a new check on healthchecks.io and replace it (section 8, step 3).

## 8. Your one-time setup

Do these once, in this order. (The first-rollout session walks through them with you.) `SERVER`
is `calor-server`, the name set up at the top of this file. All `ssh root@SERVER` commands ask
for nothing: your key is already on the server.

**1. Backblaze B2: the bucket and its key.** In your Backblaze account:

1. Buckets, Create a Bucket. Name `<backup-bucket>`. Files: **Private**.
   Object Lock: **Enable**.
2. Open the bucket's settings. Object Lock, default retention: **Compliance mode, 14 days**.
   (Compliance means nobody, you included, can delete a backup for 14 days. That is the point.)
3. Lifecycle Settings, Use custom rules, add two rules:
   - File name prefix `daily/`: hide after 14 days, delete 1 day after hiding.
   - File name prefix `monthly/`: hide after 365 days, delete 1 day after hiding.
4. App Keys, Add a New Application Key: name `calor-server`, **allowed to this bucket only**,
   read and write. Copy the key ID and the key now: B2 shows the key once. Keep them for step 7.

**2. The age key (locks and opens the backups).** On the Mac:

```sh
age-keygen -pq=false -o ~/calor-backup-age-key.txt
```

`-pq=false` asks for a classic key: newer age makes a post-quantum key unless told otherwise, and
the server's backup accepts only a classic `age1...` key. (An age too old to know `-pq=false`
says so and stops; it makes classic keys anyway, so run the line without it.)

It prints `Public key: age1...`: keep that line for step 7. The file `~/calor-backup-age-key.txt`
is the **private key**: put a copy in your password manager and one on a USB stick. Without it no
backup can ever be read, and it must never go on the server. (If you need the public line again:
`age-keygen -y ~/calor-backup-age-key.txt`.)

**3. healthchecks.io.** Create a free account, then Add Check: name `calor-server`, **Period 5
minutes, Grace Time 10 minutes**. Under Integrations add your email. Open the check and copy its
ping address (it starts with `https://hc-ping.com/`). Keep it for step 7.

**4. Cloudflare: certificate and Full (strict).** In the Cloudflare dashboard for `calo.one`:

1. SSL/TLS, Overview: set the mode to **Full (strict)**.
2. SSL/TLS, Origin Server, Create Certificate: let Cloudflare generate the key, hostnames
   `calo.one` and `*.calo.one`, validity 15 years. Copy the certificate into a file on the Mac
   (`~/calo.one.pem`) and the private key into another (`~/calo.one.key`).
3. Put them on the server (nothing is pasted anywhere else), then delete the Mac copies when you
   have a copy in your password manager:

```sh
ssh root@SERVER 'umask 077; cat > /etc/server-kit/tls/calo.one.pem' < ~/calo.one.pem
ssh root@SERVER 'umask 077; cat > /etc/server-kit/tls/calo.one.key' < ~/calo.one.key
```

4. Turn on Cloudflare mode (only Cloudflare may reach the server's web ports):

```sh
ssh root@SERVER /usr/local/lib/server-kit/cloudflare.sh enable
```

From now on a request that goes straight to the server's address is dropped, from the Mac too.
So to check that the server itself answers before you move a DNS record, run the check **on the
server**, not from the Mac:

```sh
ssh root@SERVER 'curl -sk --resolve calo.one:443:127.0.0.1 https://calo.one/api/health -D -'
```

It must show `200` and `X-Origin: calor`. (From the Mac the same command times out: that is the
lock working, not a broken server.) Do this check before you switch each record to the server.

**5. The deploy key and GitHub.** On the Mac, make a key for deploying (no password, so GitHub
can use it) and let the server accept it:

```sh
ssh-keygen -t ed25519 -N '' -C calor-deploy -f ~/.ssh/calor-deploy
ssh root@SERVER 'cat > /root/deploy.pub' < ~/.ssh/calor-deploy.pub
```

Then run the server setup again from a copy of the repository, so it installs the key for the
`deploy` user (run from the repository on the Mac):

```sh
git archive HEAD kit | ssh root@SERVER 'rm -rf /root/kit-copy && mkdir /root/kit-copy && tar -x -C /root/kit-copy && sh /root/kit-copy/kit/setup.sh calor; rm -rf /root/kit-copy'
```

In GitHub, repository Settings, Environments, New environment:

- **`staging`**: Deployment branches and tags, "Selected branches", add `staging`.
- **`production`**: Deployment branches, "Selected branches", add `main`. Tick "Required
  reviewers" and add yourself if you want a pause and a confirmation before every production
  deploy (optional, recommended).

In **each** of the two environments, add (this uses the `gh` tool on the Mac, logged in with
`gh auth login`; use `--env production` for the other one):

```sh
gh secret set DEPLOY_SSH_KEY --env staging < ~/.ssh/calor-deploy
ssh-keyscan -t ed25519 SERVER | gh secret set DEPLOY_KNOWN_HOSTS --env staging
gh variable set DEPLOY_HOST --env staging --body SERVER
gh variable set NEXT_PUBLIC_ENV --env staging --body "$(cat ~/calor-public-staging.env)"
```

- `DEPLOY_SSH_KEY` (secret): the private key above.
- `DEPLOY_KNOWN_HOSTS` (secret): the server's identity, so GitHub knows it is talking to the real
  one. Check it by hand first: `ssh-keyscan -t ed25519 SERVER | ssh-keygen -lf -` must print the
  same fingerprint as your own first login to the server.
- `DEPLOY_HOST` (variable): the server's address.
- `NEXT_PUBLIC_ENV` (variable): the shop's **public** settings, one `NAME=value` per line, only
  names that start with `NEXT_PUBLIC_` (see `deploy/env.example`). Nothing secret goes here: the
  repository is public. Use a staging file for `staging` and a production file for `production`.

GitHub never holds any other secret.

**6. The shop's secret settings.** Two files on the server, one for each environment. On the Mac,
copy the template and fill it in (instructions are in the file; use a fresh password and new random
secrets, and Stripe **test** keys for staging):

```sh
cp deploy/env.example ~/calor-env-production
cp deploy/env.example ~/calor-env-staging
```

Open each in a text editor and fill it in. Then put them on the server, mode 600, owned by
`deploy`:

```sh
ssh root@SERVER 'umask 077; cat > /srv/calor/env; chown deploy:deploy /srv/calor/env' < ~/calor-env-production
ssh root@SERVER 'umask 077; cat > /srv/calor-staging/env; chown deploy:deploy /srv/calor-staging/env' < ~/calor-env-staging
```

Keep a copy in your password manager, and delete the two files on the Mac. A random secret:
`openssl rand -hex 32`.

**7. The server's own files.** All on the server, in `/etc/server-kit`, mode 600, owner root.
Where a secret is needed you type or paste it yourself: the command waits for you; paste the
text, press Enter, then press **Ctrl-D** (that ends the paste).

First, the list of images that the weekly cleanup may tidy:

```sh
ssh root@SERVER 'umask 077; printf "calor-web\ncalor-chat\ncalor-stream\n" > /etc/server-kit/images'
```

The backup settings (use your `age1...` line from step 2; the bucket is the one from step 1):

```sh
ssh root@SERVER 'umask 077; mkdir -p /etc/server-kit/backup.d; cat > /etc/server-kit/backup.d/calor.env'
```

Paste, then Ctrl-D:

```
PG_CONTAINER=calor-postgres-1
PG_DB=calor
PG_USER=calor_backup
AGE_RECIPIENT=age1PASTE-YOUR-PUBLIC-KEY-HERE
RCLONE_REMOTE=b2:<backup-bucket>
```

The B2 key from step 1:

```sh
ssh root@SERVER 'umask 077; cat > /etc/server-kit/rclone.conf'
```

Paste, then Ctrl-D (put your real key ID and key in place of the two words):

```
[b2]
type = b2
account = KEY-ID
key = APPLICATION-KEY
```

The watch settings: what to check (not secret):

```sh
ssh root@SERVER 'umask 077; cat > /etc/server-kit/watch.conf'
```

Paste, then Ctrl-D, exactly:

```
url web https://calo.one/api/health
url chat https://chat.calo.one/healthz
url stream https://stream.calo.one/healthz
url staging-web https://staging.calo.one/api/health
url staging-chat https://chat-staging.calo.one/healthz
url staging-stream https://stream-staging.calo.one/healthz
backup calor 26
```

And the healthchecks.io address from step 3 (a secret), one line:

```sh
ssh root@SERVER 'umask 077; cat > /etc/server-kit/watch.env'
```

Paste, then Ctrl-D:

```
HC_PING_URL=https://hc-ping.com/PASTE-YOUR-CHECK-ID-HERE
```

Check that all of them are mode 600 and owned by root:

```sh
ssh root@SERVER 'ls -l /etc/server-kit'
```

The watch only turns green once the shop is deployed (it checks the shop's pages). Until the
first deploy, `web`, `chat` and so on will show as failed. That is expected.

**8. Changing the watch later.** Edit with the same `cat >` command as in step 7 (it replaces the
whole file, so paste the whole list). A wrong line shows up as `watch-conf` in the failure
email. Format: `url NAME https://ADDRESS [expected-status]` or `backup NAME MAX-HOURS`.

**9. The timed jobs.** After the first production deploy, install the schedule once:

```sh
ssh root@SERVER 'install -m 644 -o root -g root /srv/calor/current/deploy/calor-jobs.cron /etc/cron.d/calor-jobs'
```

Then run each job once by hand (section 5) and check that its log line says `status=200`.

## 9. When something is wrong

Where to look (all run from the Mac):

- Which release is live: `ssh root@SERVER 'cat /srv/calor/release /srv/calor-staging/release'`
  (the one before: `release.previous` in the same folders; every release ever deployed, oldest
  first: `cat /srv/calor/releases/deployed`).
- What is running: `ssh root@SERVER 'docker ps --format "table {{.Names}}\t{{.Status}}"'`.
  Healthy ones say `(healthy)`.
- A program's own log (web, web2, chat, chat2, stream, stream2, postgres, redis):
  `ssh root@SERVER 'docker logs --tail 100 calor-web-1'`. Staging names start `calor-staging-` (for example `calor-staging-web-1`).
- A failed database change: `ssh root@SERVER 'tail -50 /srv/calor/migrate.log'`.
- The watch: `journalctl -t server-kit-watch`. Backups: `journalctl -t server-kit-backup`.
  Timed jobs: `journalctl -t calor-job`. The Cloudflare rules: `journalctl -t server-kit-cloudflare`.
  Cleanup: `journalctl -t server-kit-cleanup`. Put `ssh root@SERVER '...'` around any of them.
- The whole site is down but the server is up: check `edge` first (section 7), then
  `docker ps`, then the release (above); roll back (section 3) if the last deploy is the cause.
- A deploy says "another deploy holds the lock": a deploy is already running. Wait; it gives up
  by itself after 30 minutes.
- A deploy says an image is not loaded: ship that release again (section 2, or run the GitHub
  workflow again).

When in doubt, do not delete anything on the server. Tell your developer what you ran and what it
printed (never the contents of a settings file).
