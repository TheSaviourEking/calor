#!/bin/sh
# Test of deploy/ship.sh, rollout.sh, rollback.sh, staging/preflight.sh, run-job.sh and
# calor-jobs.cron, against the local Docker daemon (a laptop is fine; about 25 minutes).
#   sh deploy/test/rollout.sh
#
# Needs calor-web:test, calor-chat:test, calor-stream:test (deploy/build-images.sh test <file>,
# or Task 3's images) and nothing else: every release image is a tag of those or a two-line
# build on top of them (LABEL / HEALTHCHECK / a broken prisma schema). Only the tags and images
# this test creates are removed.
#
# Everything runs under test names, never the real ones:
#   - SRV_ROOT is a temp dir; the env files hold placeholders only;
#   - CALOR_PROJECT_PREFIX=calortest-ro- makes the projects calortest-ro-calor and
#     calortest-ro-calor-staging (lib.sh refuses a prefix that does not start with calortest-);
#   - the edge is the kit's edge (kit/edge) as project calortest-ro-edge on 127.0.0.1:8080/8443,
#     with the real deploy/sites files and a self-signed calo.one / *.calo.one pair;
#   - the external networks edge-calor and edge-calor-staging are created here and removed on
#     exit; the test refuses to start if either exists (a real edge would route to the test);
#   - the release files come from a throwaway git repo holding a copy of this tree's deploy/
#     and kit/, so the shas (A, B) are that repo's commits.
# Every down/rm names only the calortest-ro-* projects. On exit, pass or fail, the test
# projects' containers, volumes and networks, the edge, the created networks and image tags and
# the temp dir are removed. deploy/test/compose-safety.sh is the check that real projects
# survive the compose tests; run it after this one too.
# sh -c scripts are single-quoted on purpose.
# shellcheck disable=SC2016
set -eu

root=$(cd "$(dirname "$0")/../.." && pwd -P)
work=$(mktemp -d "${TMPDIR:-/tmp}/calortest-ro.XXXXXX")
work=$(cd "$work" && pwd -P)
prefix=calortest-ro-
live_p=${prefix}calor
stg_p=${prefix}calor-staging
edge_p=${prefix}edge
caddy_img=caddy:2.10.2-alpine
created_nets=
created_tags=
started=0
bg_pids=

dc_test() { # dc_test <project> <compose file> <tag>: compose for the test projects only
  case "$1" in calortest-ro-*) ;; *) echo "refusing a non-test project" >&2; return 1 ;; esac
  p=$1 f=$2 t=$3
  shift 3
  CALOR_TAG=$t CALOR_ENV_FILE="$work/env.any" docker compose -p "$p" -f "$f" --env-file "$work/env.any" "$@"
}
edge_dc() {
  CALORTEST_TLS_DIR="$work/tls" docker compose -p "$edge_p" --project-directory "$work/edge" \
    -f "$work/edge/compose.yml" -f "$work/edge/networks.yml" -f "$work/edge/test.yml" "$@"
}
finish() {
  for p in $bg_pids; do kill "$p" 2>/dev/null || true; done
  if [ "$started" -eq 1 ]; then
    dc_test "$live_p" "$root/deploy/compose.yml" x --profile migrate down -v --remove-orphans >/dev/null 2>&1 || true
    dc_test "$stg_p" "$root/deploy/staging/compose.yml" x --profile migrate down -v --remove-orphans >/dev/null 2>&1 || true
    edge_dc down -v --remove-orphans >/dev/null 2>&1 || true
  fi
  for n in $created_nets; do docker network rm "$n" >/dev/null 2>&1 || true; done
  for t in $created_tags; do docker rmi "$t" >/dev/null 2>&1 || true; done
  rm -rf "$work"
}
trap finish EXIT
trap 'exit 130' INT TERM

fails=0
pass() { echo "PASS: $*"; }
fail() { echo "FAIL: $*"; fails=$((fails + 1)); }
check() { # check <description> <command...>
  d=$1; shift
  if "$@"; then pass "$d"; else fail "$d"; fi
}
show() { sed 's/^/  | /' "$1"; }

# --- preconditions --------------------------------------------------------------------------
for i in web chat stream; do
  docker image inspect "calor-$i:test" >/dev/null 2>&1 || { echo "FAIL: calor-$i:test is not loaded"; exit 1; }
done
for img in "$caddy_img" alpine:3.22 ubuntu:26.04; do
  docker image inspect "$img" >/dev/null 2>&1 || docker pull -q "$img" >/dev/null
done
for p in "$live_p" "$stg_p" "$edge_p"; do
  if [ -n "$(docker ps -aq --filter "label=com.docker.compose.project=$p")" ]; then
    echo "FAIL: test project $p already has containers (an earlier run?); remove them first"; exit 1
  fi
done
for n in edge-calor edge-calor-staging; do
  if docker network inspect "$n" >/dev/null 2>&1; then
    echo "FAIL: network $n exists here (a real edge network?); refusing"; exit 1
  fi
done
ids() { # ids <project>: its containers, sorted (one line)
  docker ps -aq --no-trunc --filter "label=com.docker.compose.project=$1" | sort | tr '\n' ' '
}
real_ids() { { ids calor; ids calor-staging; } | tr ' ' '\n' | sort | tr '\n' ' '; }
real_before=$(real_ids)
if curl -s -m 1 -o /dev/null http://127.0.0.1:8080/ 2>/dev/null || curl -s -m 1 -o /dev/null http://127.0.0.1:8443/ 2>/dev/null; then
  echo "FAIL: something already listens on 127.0.0.1:8080 or 8443"; exit 1
fi
started=1

# --- the release repo: two commits, A and B -------------------------------------------------
repo=$work/repo
mkdir -p "$repo"
cp -R "$root/deploy" "$root/kit" "$repo/"
git -C "$repo" init -q
git -C "$repo" -c user.name=t -c user.email=t@t add -A
git -C "$repo" -c user.name=t -c user.email=t@t commit -qm A
A=$(git -C "$repo" rev-parse HEAD | cut -c1-12)
echo b > "$repo/deploy/test/release-marker"
git -C "$repo" -c user.name=t -c user.email=t@t add -A
git -C "$repo" -c user.name=t -c user.email=t@t commit -qm B
B=$(git -C "$repo" rev-parse HEAD | cut -c1-12)
ship=$repo/deploy/ship.sh
# Fake shas: never commits, used with rollout.sh on a copied release dir.
C1=c1c1c1c1c1c1 C2=c2c2c2c2c2c2 C3=c3c3c3c3c3c3 M=dddddddddddd H=eeeeeeeeeeee P=ffffffffffff

# --- images ---------------------------------------------------------------------------------
tag_img() { # tag_img <src> <dst>
  docker tag "$1" "$2"
  created_tags="$created_tags $2"
}
build_img() { # build_img <dst> <Dockerfile text> [context dir]
  ctx=${3:-$work/ctx-empty}
  mkdir -p "$ctx"
  printf '%s\n' "$2" > "$ctx/Dockerfile"
  docker build -q -t "$1" "$ctx" >/dev/null
  created_tags="$created_tags $1"
}
for i in web chat stream; do
  tag_img "calor-$i:test" "calor-$i:$A"
  tag_img "calor-$i:test" "calor-$i:staging-$A"
  build_img "calor-$i:$B" "FROM calor-$i:test
LABEL calortest.release=b"
  tag_img "calor-$i:test" "calor-$i:$P"
done
# One image missing each.
tag_img calor-chat:test "calor-chat:$C1"; tag_img calor-stream:test "calor-stream:$C1"
tag_img calor-web:test "calor-web:$C2"; tag_img calor-stream:test "calor-stream:$C2"
tag_img calor-web:test "calor-web:$C3"; tag_img calor-chat:test "calor-chat:$C3"
# M: the migration fails (a schema prisma cannot parse, so nothing reaches the database).
mkdir -p "$work/ctx-m"
printf 'this is not a prisma schema\n' > "$work/ctx-m/schema.prisma"
build_img "calor-web:$M" "FROM calor-web:test
COPY schema.prisma /app/prisma/schema.prisma" "$work/ctx-m"
tag_img calor-chat:test "calor-chat:$M"; tag_img calor-stream:test "calor-stream:$M"
# H: web never becomes healthy.
build_img "calor-web:$H" "FROM calor-web:$B
HEALTHCHECK --interval=2s --timeout=2s --start-period=0s --retries=1 CMD [\"false\"]"
tag_img "calor-chat:$B" "calor-chat:$H"; tag_img "calor-stream:$B" "calor-stream:$H"

# --- the server's dirs, env files, stubs ----------------------------------------------------
srv=$work/srv
mkdir -p "$srv/calor" "$srv/calor-staging" "$work/bin"
chmod 700 "$srv/calor" "$srv/calor-staging"
secret=calortest-cron-secret-$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')
write_env() { # write_env <file> <base url> <stripe key>
  cat > "$1" <<EOF
POSTGRES_PASSWORD=calortestpw0123456789
DATABASE_URL=postgresql://calor:calortestpw0123456789@postgres:5432/calor
JWT_SECRET=calortest-jwt-secret-0123456789abcdef
STRIPE_SECRET_KEY=$3
STRIPE_WEBHOOK_SECRET=whsec_placeholder
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_placeholder
NEXT_PUBLIC_BASE_URL=$2
RESEND_API_KEY=re_placeholder
REALTIME_TOKEN_SECRET=calortest-realtime-secret-0123456789
SOCKET_IO_ORIGINS=$2
CRON_SECRET=$secret
EOF
  chmod 600 "$1"
}
write_env "$srv/calor/env" https://calo.one sk_test_placeholder
write_env "$srv/calor-staging/env" https://staging.calo.one sk_test_placeholder
write_env "$work/env.any" https://calo.one sk_test_placeholder
# The pre-migration backup: a stub that records that it ran.
printf '#!/bin/sh\necho "$*" >> %s/backup.log\n' "$work" > "$work/bin/backup-stub"
# logger: a shim that writes to a file (macOS has no syslog to read back).
printf '#!/bin/sh\necho "$*" >> %s/logger.log\n' "$work" > "$work/bin/logger"
# The post-deploy image cleanup: a stub that records which release was recorded when it ran
# (the real kit/cleanup.sh is never run here: it works on the local daemon's images).
printf '#!/bin/sh\necho "release=$(cat %s/calor/release 2>/dev/null) staging=$(cat %s/calor-staging/release 2>/dev/null)" >> %s/cleanup.log\n' "$srv" "$srv" "$work" > "$work/bin/cleanup-stub"
chmod 755 "$work/bin/backup-stub" "$work/bin/logger" "$work/bin/cleanup-stub"
PATH=$work/bin:$PATH
export PATH SRV_ROOT="$srv" CALOR_PROJECT_PREFIX="$prefix" CALOR_BACKUP_CMD="$work/bin/backup-stub calor"
export CALOR_CLEANUP_CMD="$work/bin/cleanup-stub"
export EDGE_DIR="$work/edge" SITES_DIR="$work/edge/sites" TLS_DIR="$work/tls" EDGE_PROJECT="$edge_p"
SHIP_PLATFORM=$(docker version --format '{{.Server.Os}}/{{.Server.Arch}}')
export SHIP_LOCAL=1 SHIP_PLATFORM

cid() { docker ps -q --no-trunc --filter "label=com.docker.compose.project=$1" --filter "label=com.docker.compose.service=$2"; }
img_of() { docker inspect -f '{{.Config.Image}}' "$(cid "$1" "$2")" 2>/dev/null; }
all_on() { # all_on <project> <tag> <services...>
  p=$1 t=$2
  shift 2
  for s in "$@"; do
    case $s in web*) i=calor-web;; chat*) i=calor-chat;; stream*) i=calor-stream;; esac
    [ "$(img_of "$p" "$s")" = "$i:$t" ] || { echo "  $s runs $(img_of "$p" "$s")"; return 1; }
  done
}
migrate_ran_since() { # migrate_ran_since <unix time> <project>
  [ -n "$(docker events --since "$1" --until "$(date +%s)" --filter type=container --filter event=create \
    --filter "label=com.docker.compose.project=$2" --filter label=com.docker.compose.service=migrate --format x 2>/dev/null)" ]
}
# run <name> <command...>: runs it, output to $work/<name>.out, sets rc.
run() {
  n=$1; shift
  rc=0; "$@" > "$work/$n.out" 2>&1 || rc=$?
}
rel() { echo "$srv/calor/releases/$1/deploy"; }
srel() { echo "$srv/calor-staging/releases/$1/deploy"; }
rollout() { sh "$(rel "$1")/rollout.sh" production "$1"; }
copy_release() { # copy_release <from sha> <to sha> [env dir]
  d=${3:-$srv/calor}
  cp -R "$d/releases/$1" "$d/releases/$2"
}
# GET through the edge; prints the status.
get() { # get <host> <path>
  curl -sk -o /dev/null -w '%{http_code}' -m 10 --resolve "$1:8443:127.0.0.1" "https://$1:8443$2" 2>/dev/null || true
}
get_ok() { # get_ok <host> <path>: 200, retried for up to 30 s (reloads, first health checks)
  i=0
  while [ $i -lt 60 ]; do
    [ "$(get "$1" "$2")" = 200 ] && return 0
    i=$((i + 1)); sleep 0.5
  done
  echo "  $1$2: $(get "$1" "$2")"
  return 1
}
# The request loop: GET calo.one/api/health every 0.2 s until $work/stop-loop exists.
loop_start() {
  rm -f "$work/stop-loop" "$work/loop.log"
  ( while [ ! -e "$work/stop-loop" ]; do get calo.one /api/health >> "$work/loop.log"; echo >> "$work/loop.log"; sleep 0.2; done ) &
  loop_pid=$!
  bg_pids="$bg_pids $loop_pid"
}
loop_stop() { # prints "<requests> <failures>"
  : > "$work/stop-loop"
  wait "$loop_pid" 2>/dev/null || true
  total=$(grep -c . "$work/loop.log" || true)
  bad=$(grep -vc '^200$' "$work/loop.log" || true)
  [ "$bad" -eq 0 ] || grep -n -v '^200$' "$work/loop.log" | sed 's/^/  loop: line /' >&2
  echo "$total $bad"
}
zero_failures() { # zero_failures "<requests> <failures>" <minimum requests>
  # shellcheck disable=SC2086 # split "<requests> <failures>" on purpose
  set -- $1 "$2"
  echo "  $1 requests, $2 failed"
  [ "$1" -ge "$3" ] && [ "$2" -eq 0 ]
}

# ================================ refusals before anything runs ================================
echo "--- refusals before anything runs"
run usage sh "$root/deploy/rollout.sh"
check "rollout.sh without arguments -> exit 2" [ "$rc" -eq 2 ]
run badsha sh "$ship" x@y abc production
check "ship.sh with a sha that is not 12 hex -> exit 2" [ "$rc" -eq 2 ]
run badenv sh "$ship" x@y "$A" prod
check "ship.sh with env prod -> exit 2" [ "$rc" -eq 2 ]
run platform env SHIP_PLATFORM=linux/amd64 sh "$ship" x@y "$A" production
[ "$SHIP_PLATFORM" != linux/amd64 ] || run platform env SHIP_PLATFORM=linux/s390x sh "$ship" x@y "$A" production
check "ship.sh refuses an image of the wrong platform -> exit 2" [ "$rc" -eq 2 ]
check "ship.sh wrong platform: says which image" grep -q "calor-web:$A" "$work/platform.out"
check "ship.sh wrong platform: nothing sent (no releases dir)" [ ! -e "$srv/calor/releases" ]
for c in "$C1:calor-web" "$C2:calor-chat" "$C3:calor-stream"; do
  run shipmissing sh "$ship" x@y "${c%%:*}" production
  check "ship.sh with ${c#*:} missing -> exit 2, nothing sent" sh -c '[ "$0" -eq 2 ] && [ ! -e "$1" ]' "$rc" "$srv/calor/releases"
done

# A half-copied release from an interrupted ship.
mkdir -p "$srv/calor/releases/$A.partial/deploy"
echo junk > "$srv/calor/releases/$A.partial/deploy/junk"
run shipA0 env SHIP_NO_ROLLOUT=1 sh "$ship" x@y "$A" production
check "ship.sh A (SHIP_NO_ROLLOUT=1) -> exit 0" [ "$rc" -eq 0 ]
[ "$rc" -eq 0 ] || show "$work/shipA0.out"
check "ship.sh A: release dir complete, the old .partial replaced" \
  sh -c '[ -f "$0/$1/deploy/rollout.sh" ] && [ -f "$0/$1/kit/edge-site.sh" ] && [ ! -e "$0/$1.partial" ] && [ ! -e "$0/$1/deploy/junk" ]' "$srv/calor/releases" "$A"
check "ship.sh A: release files are exactly commit A's deploy/ and kit/" \
  sh -c '[ ! -e "$0/deploy/test/release-marker" ] && [ -f "$0/deploy/compose.yml" ]' "$srv/calor/releases/$A"
check "ship.sh SHIP_NO_ROLLOUT: no container started" [ -z "$(ids "$live_p")" ]
run shipA0b env SHIP_NO_ROLLOUT=1 sh "$ship" x@y "$A" production
check "ship.sh A again: files left as they are, says so" sh -c '[ "$0" -eq 0 ] && grep -qi "already" "$1"' "$rc" "$work/shipA0b.out"

# A .partial dir is never a release.
mkdir -p "$srv/calor/releases/$P.partial"
cp -R "$srv/calor/releases/$A/deploy" "$srv/calor/releases/$P.partial/"
run partial sh "$srv/calor/releases/$P.partial/deploy/rollout.sh" production "$P"
check "rollout.sh from a .partial dir -> exit 2" [ "$rc" -eq 2 ]
check "rollout.sh from a .partial dir: no container started" [ -z "$(ids "$live_p")" ]

run nonet rollout "$A"
check "rollout.sh with edge-calor missing -> exit 2, says so" sh -c '[ "$0" -eq 2 ] && grep -q edge-calor "$1"' "$rc" "$work/nonet.out"
check "rollout.sh with edge-calor missing: no container started" [ -z "$(ids "$live_p")" ]

# --- the edge and its networks ------------------------------------------------------------------
for n in edge-calor edge-calor-staging; do
  docker network create "$n" >/dev/null
  created_nets="$created_nets $n"
done
mkdir -p "$work/edge/sites" "$work/edge/global.d" "$work/tls"
cp "$root/kit/edge/compose.yml" "$root/kit/edge/Caddyfile" "$work/edge/"
cat > "$work/edge/networks.yml" <<'EOF'
services:
  caddy:
    networks: [edge-calor, edge-calor-staging]
networks:
  edge-calor:
    external: true
  edge-calor-staging:
    external: true
EOF
cat > "$work/edge/test.yml" <<'EOF'
services:
  caddy:
    ports: !override
      - "127.0.0.1:8080:80"
      - "127.0.0.1:8443:443"
    volumes:
      - ${CALORTEST_TLS_DIR:?}:/etc/caddy/tls:ro
EOF
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=calo.one \
  -addext 'subjectAltName=DNS:calo.one,DNS:*.calo.one' \
  -keyout "$work/tls/calo.one.key" -out "$work/tls/calo.one.pem" >/dev/null 2>&1
chmod 644 "$work/tls/calo.one.key"
edge_dc up -d >/dev/null 2>&1 || { edge_dc up -d; exit 1; }

# --- env file checks ------------------------------------------------------------------------------
chmod 644 "$srv/calor/env"
run envmode rollout "$A"
check "rollout.sh with env mode 644 -> exit 2" [ "$rc" -eq 2 ]
chmod 600 "$srv/calor/env"
mv "$srv/calor/env" "$srv/calor/env.away"
run envmissing rollout "$A"
check "rollout.sh with no env file -> exit 2" [ "$rc" -eq 2 ]
mv "$srv/calor/env.away" "$srv/calor/env"
check "env refusals: no container started" [ -z "$(ids "$live_p")" ]
run wrongdir sh "$(rel "$A")/rollout.sh" production "$P"
check "rollout.sh of release A's files for another sha -> exit 2" [ "$rc" -eq 2 ]

# ================================ a first deploy that fails =======================================
echo "--- a first deploy whose first copy never becomes healthy"
copy_release "$A" "$H"
run firstfail rollout "$H"
check "first deploy, web unhealthy -> exit 1" [ "$rc" -eq 1 ]
show "$work/firstfail.out"
check "first deploy failure: says web was stopped, first deploy" grep -q "web was stopped" "$work/firstfail.out"
check "first deploy failure: the web container is stopped, not removed" \
  sh -c 'id=$(docker ps -aq --filter "label=com.docker.compose.project=$0" --filter label=com.docker.compose.service=web) && [ -n "$id" ] && [ "$(docker inspect -f "{{.State.Status}}" "$id")" = exited ]' "$live_p"
check "first deploy failure: web2 never created" \
  [ -z "$(docker ps -aq --filter "label=com.docker.compose.project=$live_p" --filter label=com.docker.compose.service=web2)" ]
check "first deploy failure: nothing recorded" sh -c '[ ! -e "$0/release" ] && [ ! -e "$0/releases/deployed" ] && [ ! -e "$0/current" ]' "$srv/calor"
rm -rf "$srv/calor/releases/$H"

# ================================ first deploy: A ===============================================
echo "--- first deploy: A"
: > "$work/backup.log"
run shipA sh "$ship" x@y "$A" production
check "ship.sh A production (first deploy) -> exit 0" [ "$rc" -eq 0 ]
[ "$rc" -eq 0 ] || { show "$work/shipA.out"; echo "cannot go on"; exit 1; }
check "A: calo.one/api/health 200 through the edge" get_ok calo.one /api/health
check "A: chat.calo.one/healthz 200" get_ok chat.calo.one /healthz
check "A: stream.calo.one/healthz 200" get_ok stream.calo.one /healthz
check "A: all six app copies run A" all_on "$live_p" "$A" web web2 chat chat2 stream stream2
check "A: the backup ran once, for calor" sh -c '[ "$(cat "$0")" = calor ]' "$work/backup.log"
check "A: release = A, no release.previous" sh -c '[ "$(cat "$0/release")" = "$1" ] && [ ! -e "$0/release.previous" ]' "$srv/calor" "$A"
check "A: releases/deployed = A" sh -c '[ "$(cat "$0")" = "$1" ]' "$srv/calor/releases/deployed" "$A"
check "A: current -> releases/A" sh -c '[ "$(readlink "$0")" = "releases/$1" ]' "$srv/calor/current" "$A"
check "A: site file is deploy/sites/calor.caddy" cmp -s "$work/edge/sites/calor.caddy" "$root/deploy/sites/calor.caddy"
check "A: calor_backup role exists" sh -c '[ "$(docker exec "$0" psql -tA -U calor -d calor -c "select count(*) from pg_roles where rolname = '"'"'calor_backup'"'"'")" = 1 ]' "$(cid "$live_p" postgres)"
check "A: ship output never shows a setting's value" sh -c '! grep -q -e calortestpw -e "$1" "$0"' "$work/shipA.out" "$secret"

# ================================ Step 1: refusals change nothing =============================
echo "--- refusals and failures change nothing"
before=$(ids "$live_p")
for c in "$C1:calor-web" "$C2:calor-chat" "$C3:calor-stream"; do
  s=${c%%:*}
  copy_release "$A" "$s"
  run missing rollout "$s"
  check "rollout.sh with ${c#*:}:$s missing -> exit 2" [ "$rc" -eq 2 ]
  check "rollout.sh with ${c#*:} missing: says which image" grep -q "${c#*:}:$s" "$work/missing.out"
  check "rollout.sh with ${c#*:} missing: container IDs unchanged" [ "$(ids "$live_p")" = "$before" ]
done

run shipB0 env SHIP_NO_ROLLOUT=1 sh "$ship" x@y "$B" production
check "ship.sh B (SHIP_NO_ROLLOUT=1) -> exit 0" [ "$rc" -eq 0 ]

t0=$(date +%s)
run backupfail env CALOR_BACKUP_CMD=false sh "$(rel "$B")/rollout.sh" production "$B"
check "backup fails -> exit 1" [ "$rc" -eq 1 ]
check "backup fails: no migrate container ran" eval '! migrate_ran_since "$t0" "$live_p"' 
check "backup fails: container IDs unchanged" [ "$(ids "$live_p")" = "$before" ]
check "backup fails: release still A" [ "$(cat "$srv/calor/release")" = "$A" ]

t0=$(date +%s)
run backupslow env CALOR_BACKUP_CMD="sleep 30" CALOR_BACKUP_TIMEOUT=2 sh "$(rel "$B")/rollout.sh" production "$B"
t1=$(date +%s)
check "backup times out (2 s) -> exit 1 within 20 s" sh -c '[ "$0" -eq 1 ] && [ $(($2 - $1)) -lt 20 ]' "$rc" "$t0" "$t1"
check "backup times out: no migrate container ran" eval '! migrate_ran_since "$t0" "$live_p"'
check "backup times out: container IDs unchanged" [ "$(ids "$live_p")" = "$before" ]

run migslow env CALOR_MIGRATE_TIMEOUT=1 sh "$(rel "$B")/rollout.sh" production "$B"
check "migration over its timeout (1 s) -> exit 1, says it took longer" \
  sh -c '[ "$0" -eq 1 ] && grep -q "took longer than 1s" "$1"' "$rc" "$work/migslow.out"
check "migration timeout: no one-off migrate container left behind" \
  sh -c '[ -z "$(docker ps -aq --filter "label=com.docker.compose.project=$0" --filter label=com.docker.compose.service=migrate)" ]' "$live_p"
check "migration timeout: container IDs unchanged, release still A" \
  sh -c '[ "$(cat "$0/release")" = "$1" ] && [ "$2" = "$3" ]' "$srv/calor" "$A" "$(ids "$live_p")" "$before"

copy_release "$A" "$M"
run migfail rollout "$M"
check "migration fails -> exit 1" [ "$rc" -eq 1 ]
check "migration fails: says so" grep -qi migrat "$work/migfail.out"
check "migration fails: container IDs unchanged" [ "$(ids "$live_p")" = "$before" ]
check "migration fails: release still A, deployed still A" \
  sh -c '[ "$(cat "$0/release")" = "$1" ] && [ "$(cat "$0/releases/deployed")" = "$1" ]' "$srv/calor" "$A"

# ================================ Step 3: rehearsal ==============================================
echo "--- rehearsal: ship B while serving"
cat > "$work/sio.cjs" <<'EOF'
const { createRequire } = require('module')
const https = require('https')
const { io } = createRequire(process.argv[2] + '/package.json')('socket.io-client')
const fs = require('fs')
const log = (s) => fs.appendFileSync(process.argv[3], s + '\n')
const lookup = (h, o, cb) => (o && o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4))
const agent = new https.Agent({ rejectUnauthorized: false, lookup })
const s = io('https://chat.calo.one:8443', { agent, rejectUnauthorized: false, reconnectionDelayMax: 2000 })
s.on('connect', () => log('connect'))
s.on('disconnect', (r) => log('disconnect ' + r))
s.on('connect_error', (e) => log('connect_error ' + e.message))
EOF
sio_start() {
  : > "$work/sio.log"
  node "$work/sio.cjs" "$root" "$work/sio.log" &
  sio_pid=$!
  bg_pids="$bg_pids $sio_pid"
  i=0; while [ $i -lt 40 ] && ! grep -q '^connect$' "$work/sio.log"; do i=$((i + 1)); sleep 0.25; done
}
sio_connected_first() { [ "$(head -n 1 "$work/sio.log")" = connect ]; }

sio_start
check "Socket.IO client connects to chat.calo.one" sio_connected_first
loop_start
: > "$work/backup.log"
run shipB sh "$ship" x@y "$B" production
res=$(loop_stop)
sleep 5
kill "$sio_pid" 2>/dev/null || true
check "ship.sh B production -> exit 0" [ "$rc" -eq 0 ]
[ "$rc" -eq 0 ] || show "$work/shipB.out"
check "ship.sh B: files were there, images re-shipped, says so" grep -qi already "$work/shipB.out"
check "ship B: zero failed requests (every 0.2 s)" zero_failures "$res" 100
check "ship B: the Socket.IO client was disconnected and reconnected by itself, and is connected" \
  sh -c 'grep -q "^disconnect" "$0" && [ "$(grep -c "^connect$" "$0")" -ge 2 ] && [ "$(tail -n 1 "$0")" = connect ]' "$work/sio.log"
[ "$(tail -n 1 "$work/sio.log")" = connect ] || show "$work/sio.log"
check "B: all six app copies run B" all_on "$live_p" "$B" web web2 chat chat2 stream stream2
check "B: release = B, release.previous = A, deployed = A B, current -> releases/B" \
  sh -c '[ "$(cat "$0/release")" = "$2" ] && [ "$(cat "$0/release.previous")" = "$1" ] && [ "$(cat "$0/releases/deployed" | tr "\n" " ")" = "$1 $2 " ] && [ "$(readlink "$0/current")" = "releases/$2" ]' "$srv/calor" "$A" "$B"
check "B: the backup ran before the migration" sh -c '[ "$(cat "$0")" = calor ]' "$work/backup.log"
check "B: copies replaced one at a time, in order web web2 chat chat2 stream stream2" \
  sh -c '[ "$(sed -n "s/^rollout: replacing \([a-z0-9]*\) with .*/\1/p" "$0" | tr "\n" " ")" = "web web2 chat chat2 stream stream2 " ]' "$work/shipB.out"

echo "--- rollback to A"
cp "$work/edge/sites/calor.caddy" "$work/site-before"
t0=$(date +%s)
loop_start
run rollback sh "$srv/calor/current/deploy/rollback.sh" production
res=$(loop_stop)
check "rollback.sh production -> exit 0" [ "$rc" -eq 0 ]
[ "$rc" -eq 0 ] || show "$work/rollback.out"
check "rollback: zero failed requests" zero_failures "$res" 100
check "rollback: all six app copies run A" all_on "$live_p" "$A" web web2 chat chat2 stream stream2
check "rollback: no migration" eval '! migrate_ran_since "$t0" "$live_p"'
check "rollback: site file unchanged" cmp -s "$work/site-before" "$work/edge/sites/calor.caddy"
check "rollback: release = A, previous = B, deployed = A B A, current -> releases/A" \
  sh -c '[ "$(cat "$0/release")" = "$1" ] && [ "$(cat "$0/release.previous")" = "$2" ] && [ "$(cat "$0/releases/deployed" | tr "\n" " ")" = "$1 $2 $1 " ] && [ "$(readlink "$0/current")" = "releases/$1" ]' "$srv/calor" "$A" "$B"
check "calo.one/api/health 200 after the rollback" get_ok calo.one /api/health

copy_release "$A" "$P"
docker rmi "calor-stream:$P" >/dev/null
run rbmissing sh "$srv/calor/current/deploy/rollback.sh" production "$P"
check "rollback.sh to a sha whose image is not loaded -> exit 2, says which" \
  sh -c '[ "$0" -eq 2 ] && grep -q "calor-stream:$1" "$2"' "$rc" "$P" "$work/rbmissing.out"
printf '%s\n' "$A" > "$work/deployed-one"
mv "$srv/calor/releases/deployed" "$work/deployed-saved"
cp "$work/deployed-one" "$srv/calor/releases/deployed"
run rbnone sh "$srv/calor/current/deploy/rollback.sh" production
check "rollback.sh with no earlier entry in deployed -> exit 2" [ "$rc" -eq 2 ]
mv "$work/deployed-saved" "$srv/calor/releases/deployed"

echo "--- stop web: still served"
docker stop "$(cid "$live_p" web)" >/dev/null
ok=1
for _ in 1 2 3 4 5 6 7 8 9 10; do [ "$(get calo.one /api/health)" = 200 ] || ok=0; done
check "web stopped: calo.one/api/health still 200 (10 of 10)" [ "$ok" -eq 1 ]
docker start "$(docker ps -aq --filter "label=com.docker.compose.project=$live_p" --filter label=com.docker.compose.service=web)" >/dev/null

echo "--- a rollout that fails half-way, then the same sha again"
i=0; while [ $i -lt 60 ] && [ "$(docker inspect -f '{{.State.Health.Status}}' "$(cid "$live_p" web)")" != healthy ]; do i=$((i + 1)); sleep 2; done
run midfail env SITES_DIR="$work/no-sites" sh "$(rel "$B")/rollout.sh" production "$B"
check "rollout B with the site step failing -> exit 1, after the copies were replaced" \
  sh -c '[ "$0" -eq 1 ] && grep -q "step 8" "$1"' "$rc" "$work/midfail.out"
[ "$rc" -eq 1 ] || show "$work/midfail.out"
check "failed rollout: the copies already run B" all_on "$live_p" "$B" web web2 chat chat2 stream stream2
check "failed rollout: names the explicit-sha rollback to the recorded release A" \
  grep -qF "sh $srv/calor/current/deploy/rollback.sh production $A" "$work/midfail.out"
check "failed rollout: nothing recorded (release still A)" [ "$(cat "$srv/calor/release")" = "$A" ]
run rerun sh "$(rel "$B")/rollout.sh" production "$B"
check "the same rollout again -> exit 0" [ "$rc" -eq 0 ]
[ "$rc" -eq 0 ] || show "$work/rerun.out"
check "rerun: release B, previous A, all copies on B" \
  sh -c '[ "$(cat "$0/release")" = "$2" ] && [ "$(cat "$0/release.previous")" = "$1" ]' "$srv/calor" "$A" "$B"
check "rerun: all six app copies run B" all_on "$live_p" "$B" web web2 chat chat2 stream stream2
check "a successful rollout runs the image cleanup after recording (release already B)" \
  grep -qx "release=$B staging=.*" "$work/cleanup.log"
run rerun2 env CALOR_CLEANUP_CMD=false sh "$(rel "$B")/rollout.sh" production "$B"
check "a failing cleanup only warns: the rollout exits 0" \
  sh -c '[ "$0" -eq 0 ] && grep -q "warning: the image cleanup failed" "$1"' "$rc" "$work/rerun2.out"
check "the same rollout once more -> exit 0, deployed not appended twice" \
  sh -c '[ "$0" -eq 0 ] && [ "$(tail -n 1 "$1")" = "$2" ] && [ "$(tail -n 2 "$1" | head -n 1)" != "$2" ]' "$rc" "$srv/calor/releases/deployed" "$B"

echo "--- the first copy never becomes healthy"
copy_release "$B" "$H"
web2_before=$(cid "$live_p" web2)
chat_before=$(cid "$live_p" chat)
loop_start
run healthfail rollout "$H"
res=$(loop_stop)
check "rollout H (web unhealthy) -> exit 1, names web" sh -c '[ "$0" -eq 1 ] && grep -q "web did not become healthy" "$1"' "$rc" "$work/healthfail.out"
show "$work/healthfail.out"
check "health failure: web put back on the recorded release (container runs calor-web:B)" all_on "$live_p" "$B" web
check "health failure: web is healthy again" \
  sh -c '[ "$(docker inspect -f "{{.State.Health.Status}}" "$0")" = healthy ]' "$(cid "$live_p" web)"
check "health failure: says the database is on the new schema and names the explicit-sha rollback" \
  sh -c 'grep -q "already on the schema of $1" "$0" && grep -qF "sh $2/current/deploy/rollback.sh production $3" "$0"' \
  "$work/healthfail.out" "$H" "$srv/calor" "$B"
check "health failure: web2 not touched (same container)" [ "$(cid "$live_p" web2)" = "$web2_before" ]
check "health failure: web2 still runs B" all_on "$live_p" "$B" web2
check "health failure: chat not touched" [ "$(cid "$live_p" chat)" = "$chat_before" ]
check "health failure: zero failed requests meanwhile" zero_failures "$res" 10
check "health failure: release still B" [ "$(cat "$srv/calor/release")" = "$B" ]
loop_start
run followH sh "$srv/calor/current/deploy/rollback.sh" production "$B"
res=$(loop_stop)
check "following it: rollback.sh production B -> exit 0" [ "$rc" -eq 0 ]
[ "$rc" -eq 0 ] || show "$work/followH.out"
check "following it: zero failed requests" zero_failures "$res" 10
check "following it: all six copies on B, release B, previous A, deployed not appended" \
  sh -c '[ "$(cat "$0/release")" = "$2" ] && [ "$(cat "$0/release.previous")" = "$1" ] && [ "$(tail -n 1 "$0/releases/deployed")" = "$2" ] && [ "$(tail -n 2 "$0/releases/deployed" | head -n 1)" != "$2" ]' "$srv/calor" "$A" "$B"
check "following it: all six app copies run B" all_on "$live_p" "$B" web web2 chat chat2 stream stream2

# ================================ staging beside live ============================================
echo "--- staging beside live"
live_ids=$(ids "$live_p")
: > "$work/backup.log"
loop_start
run shipS sh "$ship" x@y "$A" staging
res=$(loop_stop)
check "ship.sh A staging -> exit 0" [ "$rc" -eq 0 ]
[ "$rc" -eq 0 ] || show "$work/shipS.out"
check "staging: live had zero failed requests" zero_failures "$res" 20
check "staging: live containers unchanged" [ "$(ids "$live_p")" = "$live_ids" ]
check "staging: staging.calo.one/api/health 200" get_ok staging.calo.one /api/health
check "staging: chat-staging.calo.one/healthz 200" get_ok chat-staging.calo.one /healthz
check "staging: web, chat, stream run staging-A" all_on "$stg_p" "staging-$A" web chat stream
check "staging: no backup ran" [ ! -s "$work/backup.log" ]
check "staging: release = staging-A, deployed = staging-A, current -> releases/A" \
  sh -c '[ "$(cat "$0/release")" = "staging-$1" ] && [ "$(cat "$0/releases/deployed")" = "staging-$1" ] && [ "$(readlink "$0/current")" = "releases/$1" ]' "$srv/calor-staging" "$A"
check "staging: site file is deploy/sites/calor-staging.caddy" cmp -s "$work/edge/sites/calor-staging.caddy" "$root/deploy/sites/calor-staging.caddy"

stg_ids=$(ids "$stg_p")
cp "$srv/calor-staging/env" "$work/stg-env"
stg_refused() { # stg_refused <name> <sed arguments...>
  n=$1; shift
  sed "$@" "$work/stg-env" > "$srv/calor-staging/env"
  set -- "$n"
  chmod 600 "$srv/calor-staging/env"
  run "pre-$1" sh "$(srel "$A")/rollout.sh" staging "$A"
  check "staging preflight ($1) -> exit 2" [ "$rc" -eq 2 ]
  [ "$rc" -eq 2 ] || show "$work/pre-$1.out"
  check "staging preflight ($1): staging and live container IDs unchanged" \
    sh -c '[ "$0" = "$1" ] && [ "$2" = "$3" ]' "$(ids "$stg_p")" "$stg_ids" "$(ids "$live_p")" "$live_ids"
  check "staging preflight ($1): no value printed" sh -c '! grep -q -e sk_live -e calortestpw -e evil "$0"' "$work/pre-$1.out"
}
stg_refused sk_live 's/^STRIPE_SECRET_KEY=.*/STRIPE_SECRET_KEY=sk_live_x/'
stg_refused sk_live-quoted 's/^STRIPE_SECRET_KEY=.*/STRIPE_SECRET_KEY="sk_live_x"/'
stg_refused rk_live 's/^STRIPE_SECRET_KEY=.*/STRIPE_SECRET_KEY=rk_live_x/'
stg_refused no-stripe '/^STRIPE_SECRET_KEY=/d'
stg_refused base-url 's|^NEXT_PUBLIC_BASE_URL=.*|NEXT_PUBLIC_BASE_URL=https://calo.one|'
# A second line: Compose takes the last one. (a\ with a newline: BSD and GNU sed alike.)
stg_refused base-url-twice '$a\
NEXT_PUBLIC_BASE_URL=https://evil.example'
stg_refused db-host 's|@postgres:5432|@evil.example:5432|'
stg_refused db-host-userinfo 's|calor:calortestpw0123456789@postgres|postgres:calortestpw0123456789@evil.example|'
stg_refused db-empty 's|^DATABASE_URL=.*|DATABASE_URL=|'
stg_refused pg-empty 's|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=|'
cp "$work/stg-env" "$srv/calor-staging/env"
chmod 600 "$srv/calor-staging/env"
run pre-ok sh "$(srel "$A")/staging/preflight.sh"
check "staging preflight with the good env -> exit 0" [ "$rc" -eq 0 ]
[ "$rc" -eq 0 ] || show "$work/pre-ok.out"

# ================================ timed jobs ===================================================
echo "--- timed jobs"
run job-bad sh "$srv/calor/current/deploy/run-job.sh" production rm-rf
check "run-job.sh with a job not on the list -> exit 2" [ "$rc" -eq 2 ]
run job-bad2 sh "$srv/calor/current/deploy/run-job.sh" production "stock-alerts;id"
check "run-job.sh with stock-alerts;id -> exit 2" [ "$rc" -eq 2 ]
run job-env sh "$srv/calor/current/deploy/run-job.sh" prod stock-alerts
check "run-job.sh with env prod -> exit 2" [ "$rc" -eq 2 ]
: > "$work/logger.log"
: > "$work/ps.log"
: > "$work/top.log"
# A docker shim that waits 3 s before running docker: the host command line (what ps can show)
# stays up long enough for the watcher to see it.
mkdir -p "$work/slowbin"
printf '#!/bin/sh\nsleep 3\nexec %s "$@"\n' "$(command -v docker)" > "$work/slowbin/docker"
chmod 755 "$work/slowbin/docker"
# Two watchers: the host's ps (fast) and the web container's processes (docker top, slow).
( while [ ! -e "$work/stop-ps" ]; do ps -axww -o args= >> "$work/ps.log" 2>/dev/null; done ) &
ps_pid=$!
web_id=$(cid "$live_p" web)
( while [ ! -e "$work/stop-ps" ]; do docker top "$web_id" -o pid,args >> "$work/top.log" 2>/dev/null; done ) &
top_pid=$!
bg_pids="$bg_pids $ps_pid $top_pid"
run job env PATH="$work/slowbin:$PATH" sh "$srv/calor/current/deploy/run-job.sh" production stock-alerts
: > "$work/stop-ps"
wait "$ps_pid" 2>/dev/null || true
wait "$top_pid" 2>/dev/null || true
check "run-job.sh production stock-alerts: logged job, status, duration" \
  grep -Eq '^-t calor-job .*job=stock-alerts env=production status=[0-9]{3} duration=[0-9]+s$' "$work/logger.log"
cat "$work/logger.log" | sed 's/^/  logger: /'
st=$(sed -n 's/.*status=\([0-9]*\).*/\1/p' "$work/logger.log" | tail -n 1)
check "run-job.sh: exit mirrors the HTTP status ($st, exit $rc)" \
  sh -c 'case "$0" in 2??) [ "$1" -eq 0 ] ;; *) [ "$1" -eq 1 ] ;; esac' "$st" "$rc"
# -a, LC_ALL=C: other processes' arguments may hold bytes grep would call binary.
check "run-job.sh: the run was seen by ps (the watcher worked)" \
  sh -c 'LC_ALL=C grep -aq "slowbin/docker compose .* exec -T web bun -e .*api/cron/stock-alerts" "$0"' "$work/ps.log"
echo "  ps watcher: $(wc -l < "$work/ps.log") lines, $(LC_ALL=C grep -ac 'api/cron/stock-alerts' "$work/ps.log") with the job's command line"
check "run-job.sh: ps never showed the secret" sh -c '! LC_ALL=C grep -aqF "$1" "$0"' "$work/ps.log" "$secret"
check "run-job.sh: docker top of web never showed the secret" sh -c '[ -s "$0" ] && ! LC_ALL=C grep -aqF "$1" "$0"' "$work/top.log" "$secret"
check "run-job.sh: its output never shows the secret" sh -c '! grep -qF "$1" "$0" "$2"' "$work/job.out" "$secret" "$work/logger.log"

cron=$root/deploy/calor-jobs.cron
check "calor-jobs.cron: SHELL=/bin/sh and a PATH line" sh -c 'grep -qx "SHELL=/bin/sh" "$0" && grep -q "^PATH=/" "$0"' "$cron"
for j in "0 \*/6 \* \* \*:abandoned-cart" "0 9 \* \* \*:price-alerts" "0 \*/4 \* \* \*:stock-alerts" "0 0 \* \* \*:gift-cards" "15 \* \* \* \*:unpaid-orders"; do
  check "calor-jobs.cron: ${j#*:} as deploy at ${j%%:*}" \
    grep -Eq "^${j%%:*} deploy sh /srv/calor/current/deploy/run-job.sh production ${j#*:} >/dev/null 2>&1\$" "$cron"
done
check "calor-jobs.cron: five jobs, nothing else" [ "$(grep -Evc '^(#|$|SHELL=|PATH=)' "$cron")" -eq 5 ]
check "calor-jobs.cron: ends with a newline" sh -c '[ -z "$(tail -c 1 "$0")" ]' "$cron"

# ================================ the lock and the atomic link, on Linux ========================
echo "--- lock (BusyBox and util-linux flock), atomic current link"
lock_test() { # lock_test <image>
  docker run --rm -v "$root/deploy:/d:ro" "$1" sh -c '
    set -eu
    command -v flock >/dev/null || { echo "no flock"; exit 1; }
    export SRV_ROOT=/tmp/srv CALOR_LOCK_WAIT=2
    mkdir -p /tmp/srv/calor/releases/aaaaaaaaaaaa
    prog=t
    . /d/lib.sh
    ( flock -n 8 && sleep 6 ) 8>>/tmp/srv/calor/.deploy.lock &
    sleep 1
    s=$(date +%s)
    if ( deploy_lock ) 2>/tmp/err; then echo "lock taken while held"; exit 1; fi
    e=$(date +%s)
    [ $((e - s)) -ge 2 ] && [ $((e - s)) -le 5 ] || { echo "waited $((e - s)) s"; exit 1; }
    grep -q "another deploy" /tmp/err || { cat /tmp/err; exit 1; }
    wait
    ( deploy_lock ) || { echo "free lock not taken"; exit 1; }
    replace_link releases/aaaaaaaaaaaa /tmp/srv/calor/current
    mkdir -p /tmp/srv/calor/releases/bbbbbbbbbbbb
    replace_link releases/bbbbbbbbbbbb /tmp/srv/calor/current
    [ "$(readlink /tmp/srv/calor/current)" = releases/bbbbbbbbbbbb ] || { echo "link not replaced"; exit 1; }
    [ ! -e /tmp/srv/calor/releases/aaaaaaaaaaaa/bbbbbbbbbbbb ] || { echo "link moved into the old dir"; exit 1; }
    [ -z "$(ls -A /tmp/srv/calor/releases/aaaaaaaaaaaa)" ] || { echo "stray file in the old dir"; exit 1; }
  ' > "$work/lock.out" 2>&1
}
check "lock waits CALOR_LOCK_WAIT then refuses; current link replaced atomically (alpine, BusyBox)" lock_test alpine:3.22
[ -s "$work/lock.out" ] && show "$work/lock.out"
check "lock waits CALOR_LOCK_WAIT then refuses; current link replaced atomically (ubuntu, util-linux)" lock_test ubuntu:26.04
[ -s "$work/lock.out" ] && show "$work/lock.out"

# ================================ build-images.sh BUILD_PLATFORM ================================
printf 'NEXT_PUBLIC_X=1\n' > "$work/public.env"
run buildplat env BUILD_PLATFORM='linux/amd64;x' sh "$root/deploy/build-images.sh" t "$work/public.env"
check "build-images.sh refuses a malformed BUILD_PLATFORM -> exit 2" [ "$rc" -eq 2 ]
check "build-images.sh passes BUILD_PLATFORM to docker build --platform" \
  grep -q -- '--platform "$BUILD_PLATFORM"' "$root/deploy/build-images.sh"

# ================================ real projects untouched ========================================
check "no container of a real project (calor, calor-staging) was created or removed" \
  [ "$(real_ids)" = "$real_before" ]

echo
if [ "$fails" -eq 0 ]; then echo "rollout: all passed"; else echo "rollout: $fails failed"; exit 1; fi
