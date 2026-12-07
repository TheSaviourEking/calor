#!/bin/sh
# Test of deploy/test/compose.sh: it must never touch the real projects calor and calor-staging.
#   sh deploy/test/compose-safety.sh [<tag>]   # <tag>: also run compose.sh's stack phase
# Creates stand-ins as those projects (a volume calor_pgdata / calor-staging_pgdata and a running
# container calor-postgres-1 / calor-staging-postgres-1 using it, made by compose from a throwaway
# file, so they carry compose's real labels), runs compose.sh in static mode (and in
# full mode with <tag>), then checks the stand-ins are all still there and the containers still
# running. (The stand-in also gets compose's network <project>_default.) A stand-in whose name already exists here is never created, touched or removed: that
# project is skipped with a message. Only the stand-ins this script created are removed.
set -eu

root=$(cd "$(dirname "$0")/../.." && pwd)
tag=${1:-}
img=alpine:3.22
made_vols=
made_ctrs=
made_nets=
work=$(mktemp -d "${TMPDIR:-/tmp}/calortest-safety.XXXXXX")

finish() {
  for c in $made_ctrs; do docker rm -f "$c" >/dev/null 2>&1 || true; done
  for v in $made_vols; do docker volume rm "$v" >/dev/null 2>&1 || true; done
  for n in $made_nets; do docker network rm "$n" >/dev/null 2>&1 || true; done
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

docker image inspect "$img" >/dev/null 2>&1 || docker pull -q "$img" >/dev/null

projects=
for p in calor calor-staging; do
  v=${p}_pgdata c=${p}-postgres-1 n=${p}_default
  if docker volume inspect "$v" >/dev/null 2>&1 || docker container inspect "$c" >/dev/null 2>&1 \
    || docker network inspect "$n" >/dev/null 2>&1 \
    || [ -n "$(docker ps -aq --filter "label=com.docker.compose.project=$p")" ]; then
    echo "SKIP: project $p (or $v / $c) already exists here; not creating a stand-in, not touching it"
    continue
  fi
  # Made by compose itself, so the labels are exactly what compose puts on a real project's
  # container and volume. Removed later by name only (docker rm / docker volume rm), never by
  # project.
  printf 'services:\n  postgres:\n    image: %s\n    command: ["sleep", "3600"]\n    volumes:\n      - pgdata:/var/lib/postgresql/data\nvolumes:\n  pgdata:\n' \
    "$img" > "$work/standin.yml"
  made_vols="$made_vols $v" made_nets="$made_nets $n"
  docker compose -p "$p" -f "$work/standin.yml" up -d >/dev/null 2>&1 \
    || { made_ctrs="$made_ctrs $c"; echo "FAIL: could not create the stand-in for $p"; exit 1; }
  made_ctrs="$made_ctrs $c"
  projects="$projects $p"
done
[ -n "$projects" ] || { echo "nothing to check: both projects exist here"; exit 0; }

survives() { # survives <phase>
  for p in $projects; do
    check "$1: volume ${p}_pgdata still exists" sh -c 'docker volume inspect "$0" >/dev/null 2>&1' "${p}_pgdata"
    check "$1: container $p-postgres-1 still running" \
      sh -c '[ "$(docker inspect -f "{{.State.Running}}" "$0" 2>/dev/null)" = true ]' "$p-postgres-1"
  done
}

rc=0; sh "$root/deploy/test/compose.sh" >/dev/null 2>&1 || rc=$?
check "compose.sh static mode passes" [ "$rc" -eq 0 ]
survives "after static mode"

if [ -n "$tag" ]; then
  rc=0; sh "$root/deploy/test/compose.sh" "$tag" >/dev/null 2>&1 || rc=$?
  check "compose.sh full mode ($tag) passes" [ "$rc" -eq 0 ]
  survives "after full mode"
fi

echo
if [ "$fails" -eq 0 ]; then echo "compose-safety: all passed"; else echo "compose-safety: $fails failed"; exit 1; fi
