#!/bin/sh
# Tests for deploy/compose.yml (live) and deploy/staging/compose.yml, against the local Docker
# daemon (a laptop is fine).
#   sh deploy/test/compose.sh          # static checks of both files (docker compose config)
#   sh deploy/test/compose.sh <tag>    # also brings both stacks up, with calor-web:<tag>,
#                                      # calor-chat:<tag>, calor-stream:<tag> already loaded
#                                      # (deploy/build-images.sh <tag> <public env file>)
# The real projects calor and calor-staging are never touched: the static checks only run
# `docker compose config` (no -p, nothing started or removed), and the stacks run under the
# test-only project names calortest-live and calortest-staging, one after the other, with an env
# file of placeholders. Every up, run and down names only those. The stacks need the external
# networks edge-calor and edge-calor-staging, which carry the live aliases; the test refuses the
# stack phase if either already exists (an edge would send traffic to the test containers),
# creates them and removes them on exit. Containers, volumes and networks of the two test
# projects and the temp files are removed on exit, pass or fail, only if the stack phase began.
# Images are never removed. deploy/test/compose-safety.sh checks that a project calor survives.
# jq programs and sh -c scripts are single-quoted on purpose.
# shellcheck disable=SC2016
set -eu

root=$(cd "$(dirname "$0")/../.." && pwd)
tag=${1:-}
work=$(mktemp -d "${TMPDIR:-/tmp}/calortest-compose.XXXXXX")
curl_img=curlimages/curl:8.23.0
pg_img=postgres:17.6-alpine
created_nets=
stacks_started=0
live_project=calortest-live
stg_project=calortest-staging

# Read-only: `config` only, with the files' own project names (calor, calor-staging).
live_cfg() { CALOR_TAG=${tag:-t} CALOR_ENV_FILE="$work/env" docker compose -f "$root/deploy/compose.yml" --env-file "$work/env" "$@"; }
stg_cfg() { CALOR_TAG=${tag:-t} CALOR_ENV_FILE="$work/env" docker compose -f "$root/deploy/staging/compose.yml" --env-file "$work/env" "$@"; }
# The stacks: test-only project names, always.
live() { live_cfg -p "$live_project" "$@"; }
stg() { stg_cfg -p "$stg_project" "$@"; }

finish() {
  if [ "$stacks_started" -eq 1 ]; then
    live --profile migrate down -v --remove-orphans >/dev/null 2>&1 || true
    stg --profile migrate down -v --remove-orphans >/dev/null 2>&1 || true
  fi
  for n in $created_nets; do docker network rm "$n" >/dev/null 2>&1 || true; done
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

# Placeholders only: never a real value.
cat > "$work/env" <<'EOF'
POSTGRES_PASSWORD=calortestpw0123456789
DATABASE_URL=postgresql://calor:calortestpw0123456789@postgres:5432/calor
JWT_SECRET=calortest-jwt-secret-0123456789abcdef
STRIPE_SECRET_KEY=sk_test_placeholder
STRIPE_WEBHOOK_SECRET=whsec_placeholder
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_placeholder
NEXT_PUBLIC_BASE_URL=https://calo.one
RESEND_API_KEY=re_placeholder
REALTIME_TOKEN_SECRET=calortest-realtime-secret-0123456789
SOCKET_IO_ORIGINS=https://calo.one
CALORTEST_QUOTED='a$b'
EOF

# ================================ static checks ================================================
# jq over `config --format json`; $s is the resolved file.
q() { jq -e "$@" "$s" >/dev/null; }

static_checks() { # static_checks <name> <dc function> <oom> <mem total bytes> <redis maxmemory>
  name=$1 dc=$2 oom=$3 total=$4 maxmem=$5
  s="$work/$name.json"
  "$dc" config --format json > "$s"
  "$dc" --profile migrate config --format json > "$work/$name-migrate.json"
  if [ "$name" = live ]; then
    project=calor apps="web web2 chat chat2 stream stream2" edge=edge-calor envf=/srv/calor/env
  else
    project=calor-staging apps="web chat stream" edge=edge-calor-staging envf=/srv/calor-staging/env
  fi
  check "$name: config -q" "$dc" config -q
  check "$name: project $project" q --arg p "$project" '.name == $p'
  check "$name: services postgres redis $apps (migrate only with its profile)" \
    q --arg a "postgres redis $apps" '(.services | keys | sort) == ($a | split(" ") | sort)'
  check "$name: mem_limit total $total bytes" q --argjson t "$total" '[.services[].mem_limit | tonumber] | add == $t'
  check "$name: every service logs json-file 10m x 5" \
    q '[.services[] | .logging == {"driver":"json-file","options":{"max-size":"10m","max-file":"5"}}] | all'
  check "$name: every service oom_score_adj $oom" q --argjson o "$oom" '[.services[].oom_score_adj == $o] | all'
  check "$name: every service restart unless-stopped, no-new-privileges" \
    q '[.services[] | .restart == "unless-stopped" and .security_opt == ["no-new-privileges:true"]] | all'
  check "$name: no service publishes a port" q '[.services[] | has("ports") | not] | all'
  check "$name: nothing mentions 2019" sh -c '! grep -q 2019 "$0"' "$s"
  check "$name: default network internal; $edge external" \
    q --arg e "$edge" '.networks.default.internal == true and .networks.edge.name == $e and .networks.edge.external == true'
  check "$name: postgres 17.6-alpine, db/user calor, pgdata, pg_isready, default network only" q '
    .services.postgres | .image == "postgres:17.6-alpine"
    and .environment.POSTGRES_DB == "calor" and .environment.POSTGRES_USER == "calor"
    and (.environment.POSTGRES_PASSWORD | length > 0)
    and (.environment | keys == ["POSTGRES_DB","POSTGRES_PASSWORD","POSTGRES_USER"])
    and .volumes[0].source == "pgdata" and .volumes[0].target == "/var/lib/postgresql/data"
    and .healthcheck.test == ["CMD","pg_isready","-U","calor","-d","calor"]
    and (.networks | keys) == ["default"] and (has("env_file") | not)'
  check "$name: redis 8.2.12-alpine, no persistence, maxmemory $maxmem noeviction, default network only" \
    q --arg m "$maxmem" '.services.redis | .image == "redis:8.2.12-alpine"
    and .command == ["redis-server","--save","","--appendonly","no","--maxmemory",$m,"--maxmemory-policy","noeviction"]
    and (.networks | keys) == ["default"] and .read_only == true'
  for a in $apps; do
    case $a in web*) img=calor-web;; chat*) img=calor-chat;; stream*) img=calor-stream;; esac
    if [ "$name" = live ]; then alias=calor-$a; else alias=calor-staging-$a; fi
    check "$name $a: image $img:<tag>, pull_policy never, env_file $envf" \
      sh -c 'CALOR_TAG=T docker compose -f "$0" --env-file "$1" config --no-env-resolution --format json 2>/dev/null \
        | jq -e --arg a "$2" --arg i "$3:T" --arg f "$4" ".services[\$a] | .image == \$i and .pull_policy == \"never\" and .env_file[0].path == \$f" >/dev/null' \
      "$( [ "$name" = live ] && echo "$root/deploy/compose.yml" || echo "$root/deploy/staging/compose.yml")" "$work/env" "$a" "$img" "$envf"
    check "$name $a: read-only, tmpfs /tmp" q --arg a "$a" '.services[$a] | .read_only == true and (.tmpfs | any(startswith("/tmp:")))'
    check "$name $a: default network and $edge with alias $alias only" \
      q --arg a "$a" --arg al "$alias" '.services[$a].networks | (keys == ["default","edge"]) and .edge.aliases == [$al]'
  done
  check "$name web: tmpfs /app/.next/cache" q '.services.web.tmpfs | any(startswith("/app/.next/cache:"))'
  if [ "$name" = live ]; then envname=prod; else envname=staging; fi
  check "$name chat: PORT 3031, redis://redis:6379, prefix calor:$envname:chat" \
    q --arg p "calor:$envname:chat" '.services.chat.environment | .PORT == "3031" and .REDIS_URL == "redis://redis:6379" and .REDIS_KEY_PREFIX == $p'
  check "$name stream: PORT 3032, redis://redis:6379, prefix calor:$envname:stream" \
    q --arg p "calor:$envname:stream" '.services.stream.environment | .PORT == "3032" and .REDIS_URL == "redis://redis:6379" and .REDIS_KEY_PREFIX == $p'
  if [ "$name" = live ]; then
    check "live chat2/stream2: same env as chat/stream" q '.services.chat2.environment == .services.chat.environment and .services.stream2.environment == .services.stream.environment'
  fi
  s="$work/$name-migrate.json"
  check "$name migrate: profile migrate, calor-web, bunx prisma migrate deploy, restart no, default network only" q '
    .services.migrate | .profiles == ["migrate"] and (.image | startswith("calor-web:"))
    and .command == ["bunx","prisma","migrate","deploy"] and .restart == "no"
    and (.networks | keys) == ["default"]'
}

static_checks live live_cfg -500 4429185024 96mb   # 2x1g + 4x256m + 128m + 1g = 4224m
static_checks staging stg_cfg 500 1543503872 48mb   # 768m + 2x192m + 64m + 256m = 1472m

rc=0; CALOR_ENV_FILE="$work/env" docker compose -f "$root/deploy/compose.yml" --env-file "$work/env" config -q >/dev/null 2>&1 || rc=$?
check "live: no CALOR_TAG -> config fails" [ "$rc" -ne 0 ]
rc=0; CALOR_TAG=t CALOR_ENV_FILE="$work/env" docker compose -f "$root/deploy/compose.yml" config -q >/dev/null 2>&1 || rc=$?
check "live: no --env-file (no POSTGRES_PASSWORD) -> config fails" [ "$rc" -ne 0 ]

# env.example: every name config.ts requires at start, and every name the realtime services read.
for n in $(sed -n "/^const required = \[/,/\]/p" "$root/src/lib/config.ts" | grep -o "'[A-Z0-9_]*'" | tr -d "'") \
  DATABASE_URL SOCKET_IO_ORIGINS REALTIME_TOKEN_SECRET LOG_LEVEL POSTGRES_PASSWORD; do
  check "env.example lists $n" grep -q "^$n=\$" "$root/deploy/env.example"
done
check "env.example holds names only (no values)" sh -c '! grep -Ev "^(#.*|[A-Z0-9_]+=)?$" "$0"' "$root/deploy/env.example"

if [ -z "$tag" ]; then
  echo
  if [ "$fails" -eq 0 ]; then echo "compose (static): all passed"; else echo "compose (static): $fails failed"; exit 1; fi
  exit 0
fi

# ================================ the stacks ===================================================
for i in "calor-web:$tag" "calor-chat:$tag" "calor-stream:$tag"; do
  docker image inspect "$i" >/dev/null 2>&1 || { echo "FAIL: image $i is not loaded"; exit 1; }
done
for img in "$curl_img" "$pg_img" redis:8.2.12-alpine; do
  docker image inspect "$img" >/dev/null 2>&1 || docker pull -q "$img" >/dev/null
done
for p in "$live_project" "$stg_project"; do
  if [ -n "$(docker ps -aq --filter "label=com.docker.compose.project=$p")" ]; then
    echo "FAIL: test project $p already has containers (an earlier run?); remove them first"; exit 1
  fi
done
for n in edge-calor edge-calor-staging; do
  if docker network inspect "$n" >/dev/null 2>&1; then
    echo "FAIL: network $n exists here (a real edge network?); the test stacks would join it with the live aliases; refusing"; exit 1
  fi
done
for n in edge-calor edge-calor-staging; do
  docker network create "$n" >/dev/null
  created_nets="$created_nets $n"
done
stacks_started=1

# GET from a curl container on a network; prints the HTTP status.
status() { # status <network> <url> [curl args]
  n=$1 u=$2
  shift 2
  docker run --rm --network "$n" "$curl_img" -s -o /dev/null -w '%{http_code}' -m 20 "$@" "$u" 2>/dev/null || true
}
healthy_ro() { # healthy_ro <container>: healthy and read-only root
  [ "$(docker inspect -f '{{.State.Health.Status}} {{.HostConfig.ReadonlyRootfs}}' "$1" 2>/dev/null)" = "healthy true" ]
}
no_erofs() { # no_erofs <container>: nothing in its log about a read-only file system
  ! docker logs "$1" 2>&1 | grep -Eiq 'EROFS|read-only file system'
}

stack_checks() { # stack_checks <name> <dc function> <project> <edge network> <alias prefix> <services...>
  name=$1 dc=$2 project=$3 edge=$4 pfx=$5
  shift 5
  rc=0; "$dc" up -d --wait --wait-timeout 300 >/dev/null 2>"$work/up.log" || rc=$?
  check "$name: up -d --wait (every service healthy)" [ "$rc" -eq 0 ]
  [ "$rc" -eq 0 ] || { sed 's/^/  | /' "$work/up.log"; "$dc" ps -a; }
  check "$name: postgres container is $project-postgres-1" \
    sh -c '[ "$(docker inspect -f "{{.State.Health.Status}}" "$0" 2>/dev/null)" = healthy ]' "$project-postgres-1"
  for svc in redis "$@"; do
    check "$name $svc: healthy, read-only root" healthy_ro "$project-$svc-1"
  done
  check "$name web: cannot write outside its tmpfs" sh -c '! docker exec "$0" sh -c "echo x > /app/x" 2>/dev/null' "$project-web-1"
  check "$name web: a single-quoted env file value keeps its \$" \
    sh -c '[ "$(docker exec "$0" printenv CALORTEST_QUOTED)" = "a\$b" ]' "$project-web-1"
  check "$name web: can write to /tmp and /app/.next/cache" \
    docker exec "$project-web-1" sh -c 'echo x > /tmp/x && echo x > /app/.next/cache/x'

  rc=0; "$dc" run --rm migrate >"$work/migrate.log" 2>&1 || rc=$?
  check "$name: run --rm migrate exits 0" [ "$rc" -eq 0 ]
  [ "$rc" -eq 0 ] || sed 's/^/  | /' "$work/migrate.log"
  check "$name: migrate left no container" sh -c '[ -z "$(docker ps -aq --filter "label=com.docker.compose.project=$0" --filter label=com.docker.compose.service=migrate)" ]' "$project"

  for svc in "$@"; do
    case $svc in web*) url=":3000/api/health";; chat*) url=":3031/healthz";; stream*) url=":3032/healthz";; esac
    check "$name: http://$pfx$svc$url -> 200 from $edge" [ "$(status "$edge" "http://$pfx$svc$url")" = 200 ]
  done
  # A page that renders from the database (revalidate 3600), twice, past the age gate.
  st=$(status "$edge" "http://${pfx}web:3000/shop" -b calor_age_verified=1)
  status "$edge" "http://${pfx}web:3000/shop" -b calor_age_verified=1 >/dev/null
  check "$name: /shop renders ($st)" [ "$st" = 200 ]
  for svc in "$@"; do
    check "$name $svc: no read-only file system errors in its log" no_erofs "$project-$svc-1"
  done
  check "$name: postgres not reachable from $edge" \
    sh -c '! docker run --rm --network "$0" "$1" pg_isready -h postgres -t 3 >/dev/null 2>&1 && ! docker run --rm --network "$0" "$1" pg_isready -h "$2-postgres-1" -t 3 >/dev/null 2>&1' \
    "$edge" "$pg_img" "$project"
  check "$name: web reaches the internet through $edge" \
    docker exec "$project-web-1" bun -e "fetch('https://www.cloudflare.com/ips-v4',{signal:AbortSignal.timeout(10000)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
  check "$name: redis maxmemory set" sh -c '[ "$(docker exec "$0" redis-cli config get maxmemory | tail -1)" -gt 0 ]' "$project-redis-1"

  # The backup role (deploy/sql/backup-role.sql), twice, then a dump of the migrated database.
  check "$name: backup-role.sql applies" sh -c 'docker exec -i "$0" psql -q -v ON_ERROR_STOP=1 -U calor -d calor < "$1"' "$project-postgres-1" "$root/deploy/sql/backup-role.sql"
  check "$name: backup-role.sql applies again, silently" \
    sh -c 'out=$(docker exec -i "$0" psql -q -v ON_ERROR_STOP=1 -U calor -d calor < "$1" 2>&1) && [ -z "$out" ]' \
    "$project-postgres-1" "$root/deploy/sql/backup-role.sql"
  check "$name: pg_dump -Fc -U calor_backup calor" sh -c 'docker exec "$0" pg_dump -Fc -U calor_backup calor > /dev/null' "$project-postgres-1"
  check "$name: calor_backup cannot log in from another container" \
    sh -c '! docker run --rm --network "$0_default" "$1" psql -h postgres -U calor_backup -d calor -w -c "select 1" >/dev/null 2>&1' "$project" "$pg_img"
}

stack_checks live live "$live_project" edge-calor calor- web web2 chat chat2 stream stream2
rc=0; live --profile migrate down -v --remove-orphans >/dev/null 2>&1 || rc=$?
check "live ($live_project): down -v" [ "$rc" -eq 0 ]
stack_checks staging stg "$stg_project" edge-calor-staging calor-staging- web chat stream

echo
if [ "$fails" -eq 0 ]; then echo "compose: all passed"; else echo "compose: $fails failed"; exit 1; fi
