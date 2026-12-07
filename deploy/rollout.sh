#!/bin/sh
# Puts one shipped release live, on the server, as deploy. Run from that release's own files
# (deploy/ship.sh does this):
#   /srv/calor/releases/<sha12>/deploy/rollout.sh production <sha12>       # images calor-*:<sha12>
#   /srv/calor-staging/releases/<sha12>/deploy/rollout.sh staging <sha12>  # calor-*:staging-<sha12>
#
#  1. Refuses (exit 2, nothing changed): a bad environment or sha, a missing or non-600 env
#     file, this script not being releases/<sha12>/deploy/rollout.sh of that environment, an
#     image of the three not loaded, the edge network (kit/setup.sh) missing.
#  2. Takes the deploy lock, $SRV_ROOT/calor/.deploy.lock, shared by both environments.
#  3. Staging only: staging/preflight.sh (refusal: exit 2, nothing changed).
#  4. postgres and redis up and healthy; deploy/sql/backup-role.sql applied (idempotent).
#  5. Live only: the pre-migration backup, `sudo -n /usr/local/lib/server-kit/backup.sh calor`,
#     within CALOR_BACKUP_TIMEOUT seconds (1800). Failure or timeout: exit 1, nothing migrated,
#     no app container changed.
#  6. `run --rm migrate`. Failure: exit 1, no app container changed. Its output goes to
#     <env dir>/migrate.log (mode 600), never to this script's output.
#  7. Live: web then web2, chat then chat2, stream then stream2, each recreated alone and
#     waited for (healthy, 180 s). If the first copy of a pair fails, it is put back on the
#     recorded release (first deploy: stopped), the second is not touched, exit 1. Staging:
#     web, chat, stream at once. Every failure from here on names the recovery: the database
#     is on the new schema, so it is `rollback.sh <env> <sha of the recorded release>` (an
#     explicit sha; the default target, the entry before the last, may predate the schema).
#  8. kit/edge-site.sh install calor|calor-staging <release>/deploy/sites/<name>.caddy.
#  9. Records release, release.previous, releases/deployed, current -> releases/<sha12>.
# 10. Still under the lock: kit/cleanup.sh (sudo -n, root) removes image tags no one needs. It
#     keeps every image named in release and release.previous and the last 3 in deployed. A
#     cleanup failure is a warning: the deploy already succeeded.
# Every step is idempotent: after a failure, run the same command again.
# Migrations must stay backward-compatible with the previous release (add now, remove a
# release later): a rollback (rollback.sh) never migrates back.
#
# Test-only overrides: SRV_ROOT, CALOR_BACKUP_CMD, CALOR_PROJECT_PREFIX (lib.sh), the
# kit's EDGE_* variables (kit/edge-site.sh).
# Exit: 0 done, 1 failed (the message says what changed), 2 refused (nothing changed).
set -eu
prog=rollout
here=$(cd "$(dirname "$0")" && pwd -P)
release=$(dirname "$here")
# shellcheck source=deploy/lib.sh
. "$here/lib.sh"

[ $# -eq 2 ] || refuse "usage: rollout.sh <production|staging> <sha12>"
env_setup "$1" || refuse "environment must be production or staging"
valid_sha "$2" || refuse "<sha12> must be 12 lowercase hex digits"
sha=$2
tag=$(tag_for "$sha")
CALOR_BACKUP_CMD=${CALOR_BACKUP_CMD:-sudo -n /usr/local/lib/server-kit/backup.sh calor}
CALOR_BACKUP_TIMEOUT=${CALOR_BACKUP_TIMEOUT:-1800}
case "$CALOR_BACKUP_TIMEOUT" in ''|*[!0-9]*) refuse "CALOR_BACKUP_TIMEOUT must be whole seconds" ;; esac
CALOR_MIGRATE_TIMEOUT=${CALOR_MIGRATE_TIMEOUT:-900}
case "$CALOR_MIGRATE_TIMEOUT" in ''|*[!0-9]*) refuse "CALOR_MIGRATE_TIMEOUT must be whole seconds" ;; esac
CALOR_CLEANUP_CMD=${CALOR_CLEANUP_CMD:-sudo -n /usr/local/lib/server-kit/cleanup.sh}
CALOR_CLEANUP_TIMEOUT=${CALOR_CLEANUP_TIMEOUT:-300}
case "$CALOR_CLEANUP_TIMEOUT" in ''|*[!0-9]*) refuse "CALOR_CLEANUP_TIMEOUT must be whole seconds" ;; esac

# --- 1. refusals ------------------------------------------------------------------------------
[ -d "$env_dir" ] || refuse "no $env_dir (kit/setup.sh calor creates it)"
check_env_file
want=$env_dir/releases/$sha
if [ ! -d "$want" ] || [ "$(cd "$want" && pwd -P)" != "$release" ]; then
  refuse "this script must run from $want/deploy/rollout.sh (ship the release with deploy/ship.sh)"
fi
[ -f "$release/$compose_rel" ] || refuse "release $sha has no $compose_rel"
[ -f "$release/deploy/sites/$site_name.caddy" ] || refuse "release $sha has no deploy/sites/$site_name.caddy"
[ -f "$release/kit/edge-site.sh" ] || refuse "release $sha has no kit/edge-site.sh"
missing=$(images_missing "$tag")
[ -z "$missing" ] || refuse "image $missing is not loaded (ship it with deploy/ship.sh); nothing changed"
docker network inspect "$edge_net" >/dev/null 2>&1 \
  || refuse "docker network $edge_net does not exist (kit/setup.sh calor creates it); nothing changed"

# --- 2. lock ------------------------------------------------------------------------------------
deploy_lock
say "$env_name: rolling out $tag"

# --- 3. staging preflight -----------------------------------------------------------------------
if [ "$env_name" = staging ]; then
  CALOR_TAG=$tag sh "$here/staging/preflight.sh" || refuse "staging preflight refused; nothing changed"
fi

# --- 4. database and redis, backup role ---------------------------------------------------------
say "postgres and redis"
dc "$release" "$tag" up -d --no-deps --no-build --wait --wait-timeout "$CALOR_WAIT_TIMEOUT" \
  postgres redis >/dev/null 2>&1 \
  || fail "step 4: postgres or redis did not become healthy ($(health_of postgres redis)); no app container changed"
dc "$release" "$tag" exec -T postgres psql -q -v ON_ERROR_STOP=1 -U calor -d calor \
  < "$release/deploy/sql/backup-role.sql" >/dev/null 2>&1 \
  || fail "step 4: deploy/sql/backup-role.sql failed; no app container changed"

# --- 5. pre-migration backup (live) -----------------------------------------------------------
backup() {
  set -f
  # shellcheck disable=SC2086 # a command line, split on purpose
  set -- $CALOR_BACKUP_CMD
  set +f
  with_timeout "$CALOR_BACKUP_TIMEOUT" "$@"
}
if [ "$env_name" = production ]; then
  say "pre-migration backup"
  backup || fail "step 5: the pre-migration backup failed or took longer than ${CALOR_BACKUP_TIMEOUT}s; nothing migrated, no app container changed"
fi

# --- 6. migrate -----------------------------------------------------------------------------------
say "migrating"
log=$env_dir/migrate.log
( umask 077; : > "$log" )
# with_timeout runs a program, not the dc function, so the compose command is spelled out. A
# timeout kills the client, not the one-off container: that is removed below, so it cannot
# hold Prisma's advisory lock against the next deploy.
mig_rc=0
with_timeout "$CALOR_MIGRATE_TIMEOUT" env CALOR_TAG="$tag" CALOR_ENV_FILE="$env_file" \
  docker compose -p "$project" -f "$release/$compose_rel" --env-file "$env_file" \
  run --rm -T migrate >> "$log" 2>&1 || mig_rc=$?
if [ "$mig_rc" -ne 0 ]; then
  left=$(docker ps -aq --filter "label=com.docker.compose.project=$project" \
    --filter label=com.docker.compose.service=migrate 2>/dev/null) || left=
  # shellcheck disable=SC2086 # container ids, split on purpose
  [ -z "$left" ] || docker rm -f $left >/dev/null 2>&1 || true
  fail "step 6: the migration failed or took longer than ${CALOR_MIGRATE_TIMEOUT}s (output: $log); no app container changed"
fi

# --- 7. app services ------------------------------------------------------------------------------
roll_services "$release" "$tag" after-migrate

# --- 8. site file ---------------------------------------------------------------------------------
sh "$release/kit/edge-site.sh" install "$site_name" "$release/deploy/sites/$site_name.caddy" \
  || fail "step 8: installing the site file failed; every copy runs $tag, not recorded; $(recovery "$tag")"

# --- 9. record ------------------------------------------------------------------------------------
record_release "$sha" "$tag"
say "$env_name: $tag is live"

# --- 10. cleanup ----------------------------------------------------------------------------------
# A failure here never fails the deploy: it is live and recorded.
cleanup() {
  set -f
  # shellcheck disable=SC2086 # a command line, split on purpose
  set -- $CALOR_CLEANUP_CMD
  set +f
  with_timeout "$CALOR_CLEANUP_TIMEOUT" "$@"
}
say "cleaning up old images"
cleanup >/dev/null 2>&1 \
  || echo "$prog: warning: the image cleanup failed or timed out; the deploy is live and recorded. Old images stay until the next cleanup (weekly cron, or sudo /usr/local/lib/server-kit/cleanup.sh)" >&2
