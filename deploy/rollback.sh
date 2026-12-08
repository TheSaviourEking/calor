#!/bin/sh
# Puts an earlier release back, on the server, as deploy:
#   /srv/calor/current/deploy/rollback.sh production [sha12]
#   /srv/calor-staging/current/deploy/rollback.sh staging [sha12]
# Without <sha12>: the entry before the last in releases/deployed (the full image tag). The
# target's images must still be loaded and its release dir present; otherwise it refuses
# (exit 2), as it does when deployed has no earlier entry.
# Live: one copy at a time (web, web2, chat, chat2, stream, stream2), the same health waits
# as rollout.sh; staging: all three at once. No migration, no site file change: the database
# stays on the newer schema, which is why every migration must stay backward-compatible with
# the previous release (add now, remove a release later). Records release, release.previous,
# releases/deployed and current like a rollout. Rolling back twice returns to where you were
# (the entry before the last is then the release just rolled back from).
# Exit: 0 done, 1 failed, 2 refused (nothing changed).
set -eu
prog=rollback
here=$(cd "$(dirname "$0")" && pwd -P)
# shellcheck source=deploy/lib.sh
. "$here/lib.sh"

[ $# -ge 1 ] && [ $# -le 2 ] || refuse "usage: rollback.sh <production|staging> [sha12]"
env_setup "$1" || refuse "environment must be production or staging"
[ -d "$env_dir" ] || refuse "no $env_dir"
check_env_file
deployed=$env_dir/releases/deployed

if [ $# -eq 2 ]; then
  valid_sha "$2" || refuse "<sha12> must be 12 lowercase hex digits"
  sha=$2
  tag=$(tag_for "$sha")
else
  [ -f "$deployed" ] || refuse "no $deployed: nothing was deployed here"
  if grep -qv '^[A-Za-z0-9_.-][A-Za-z0-9_.-]*$' "$deployed"; then
    refuse "unexpected content in $deployed"
  fi
  last=$(tail -n 1 "$deployed")
  tag=$(tail -n 2 "$deployed" | sed -n '1p')
  if [ "$(wc -l < "$deployed")" -lt 2 ] || [ -z "$tag" ] || [ "$tag" = "$last" ]; then
    refuse "no earlier release in $deployed to roll back to"
  fi
  sha=${tag#"$tag_prefix"}
  if [ "$(tag_for "$sha")" != "$tag" ] || ! valid_sha "$sha"; then
    refuse "the entry before the last in $deployed is not a $env_name tag"
  fi
fi

release=$env_dir/releases/$sha
[ -f "$release/$compose_rel" ] || refuse "no release dir $release (ship and roll out that sha instead)"
missing=$(images_missing "$tag")
[ -z "$missing" ] || refuse "image $missing is no longer loaded (ship and roll out that sha instead)"
docker network inspect "$edge_net" >/dev/null 2>&1 || refuse "docker network $edge_net does not exist"

deploy_lock
current=$(cat "$env_dir/release" 2>/dev/null || true)
say "$env_name: rolling back ${current:-?} -> $tag (no migration, no site change)"
roll_services "$release" "$tag"
record_release "$sha" "$tag"
say "$env_name: $tag is live"
