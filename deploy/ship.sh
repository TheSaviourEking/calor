#!/bin/sh
# Ships one commit's release to Calor's server and rolls it out. Run from a checkout holding
# that commit, on a machine with its three images loaded (CI, or the founder's Mac):
#   deploy/ship.sh <user@host> <sha12> <production|staging>
# Images: production calor-{web,chat,stream}:<sha12>, staging calor-*:staging-<sha12>; each
# must be linux/amd64 (the server's platform; SHIP_PLATFORM overrides, for tests on arm64),
# or it refuses before sending anything (exit 2).
#  1. Release files: `git archive <commit> deploy kit` into
#     /srv/<calor|calor-staging>/releases/<sha12>.partial, renamed to <sha12> only once the
#     copy is complete (a half-copied dir is never a release). A <sha12> dir already there is
#     left as it is (same commit, same content) and only the images are sent again.
#  2. Images: one `docker save` of all three (shared layers once) | gzip -1 | ssh ... 'gunzip |
#     docker load'.
#  3. `releases/<sha12>/deploy/rollout.sh <env> <sha12>` there; its exit is ship's exit.
# SSH: BatchMode, StrictHostKeyChecking=yes (known_hosts must hold the server), the key from
# SSH_KEY_FILE when set. SHIP_NO_ROLLOUT=1 ships without step 3. SHIP_LOCAL=1 (tests) runs
# every server command here, with SRV_ROOT as the server's /srv.
# Exit: 0 done, 1 a transfer or the rollout failed, 2 refused (nothing sent), or rollout's.
set -eu
prog=ship
root=$(cd "$(dirname "$0")/.." && pwd -P)
# shellcheck source=deploy/lib.sh
. "$root/deploy/lib.sh"

[ $# -eq 3 ] || refuse "usage: ship.sh <user@host> <sha12> <production|staging>"
target=$1
valid_sha "$2" || refuse "<sha12> must be 12 lowercase hex digits"
sha=$2
env_setup "$3" || refuse "environment must be production or staging"
tag=$(tag_for "$sha")
platform=${SHIP_PLATFORM:-linux/amd64}
local_mode=0
[ "${SHIP_LOCAL:-}" != 1 ] || local_mode=1
if [ "$local_mode" -eq 0 ]; then
  case "$target" in
    -*|*@*@*|@*|*@) refuse "<user@host> must look like deploy@203.0.113.10" ;;
    *@*) ;;
    *) refuse "<user@host> must look like deploy@203.0.113.10" ;;
  esac
  case "$target" in *[!A-Za-z0-9@._:-]*) refuse "<user@host> holds an unexpected character" ;; esac
  if [ -n "${SSH_KEY_FILE:-}" ]; then
    [ -r "$SSH_KEY_FILE" ] || refuse "cannot read SSH_KEY_FILE"
  fi
fi

# --- images: all three loaded, the server's platform ------------------------------------------
images=
for i in $CALOR_IMAGES; do
  p=$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$i:$tag" 2>/dev/null) \
    || refuse "image $i:$tag is not loaded here (deploy/build-images.sh $tag <public env file>); nothing sent"
  [ "$p" = "$platform" ] || refuse "image $i:$tag is $p, the server needs $platform (BUILD_PLATFORM=$platform deploy/build-images.sh ...); nothing sent"
  images="$images $i:$tag"
done

commit=$(git -C "$root" rev-parse --verify --quiet "$sha^{commit}" 2>/dev/null) \
  || refuse "commit $sha is not in this checkout; nothing sent"
case "$commit" in "$sha"*) ;; *) refuse "$sha does not name a commit by its first 12 digits; nothing sent" ;; esac

# --- the server ---------------------------------------------------------------------------------
# remote <shell command>: runs it on the server (or here, SHIP_LOCAL=1), stdin passed through.
remote() {
  if [ "$local_mode" -eq 1 ]; then
    sh -c "$1"
  elif [ -n "${SSH_KEY_FILE:-}" ]; then
    ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes -i "$SSH_KEY_FILE" -- "$target" "$1"
  else
    ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -- "$target" "$1"
  fi
}

tmp=$(mktemp -d "${TMPDIR:-/tmp}/calor-ship.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
trap 'exit 130' INT TERM

releases=$env_dir/releases
dest=$releases/$sha
partial=$dest.partial
# Paths are safe inside single quotes: SRV_ROOT holds only [A-Za-z0-9/._-] (lib.sh).

there=$(remote "if [ -d '$dest' ]; then echo yes; else echo no; fi") \
  || fail "cannot reach the server (ssh); nothing sent"
if [ "$there" = yes ]; then
  say "release files for $sha already on the server (same commit, same content): left as they are; sending the images again"
else
  say "sending the release files of $sha ($env_name)"
  remote "mkdir -p '$releases' && rm -rf '$partial' && mkdir '$partial'" \
    || fail "could not create $partial on the server"
  { git -C "$root" archive "$commit" deploy kit || : > "$tmp/archive-failed"; } \
    | remote "tar -x -f - -C '$partial'" \
    || fail "copying the release files failed; $partial is left incomplete (never used), ship again"
  [ ! -e "$tmp/archive-failed" ] || fail "git archive failed; $partial is left incomplete (never used), ship again"
  remote "[ ! -e '$dest' ] && mv '$partial' '$dest'" \
    || fail "could not rename $partial to $dest on the server"
fi

say "sending$images"
# shellcheck disable=SC2086 # three image references, split on purpose
{ docker save $images || : > "$tmp/save-failed"; } \
  | { gzip -1 || : > "$tmp/gzip-failed"; } \
  | remote "gunzip | docker load" >/dev/null \
  || fail "sending the images failed (docker load on the server)"
[ ! -e "$tmp/save-failed" ] || fail "docker save failed"
[ ! -e "$tmp/gzip-failed" ] || fail "gzip failed"

if [ "${SHIP_NO_ROLLOUT:-}" = 1 ]; then
  say "shipped $tag (SHIP_NO_ROLLOUT=1: not rolled out)"
  exit 0
fi
say "rolling out $tag"
rc=0
remote "SRV_ROOT='$SRV_ROOT' sh '$dest/deploy/rollout.sh' '$env_name' '$sha'" || rc=$?
exit "$rc"
