#!/bin/sh
# Weekly housekeeping, run as root by cron (/etc/cron.d/server-kit). Removes image tags
# nobody needs and old build cache. Ported from Settle's deploy/cleanup.sh.
#
# Only images named in /etc/server-kit/images (one name per line, # comments allowed; for
# example calor-web, calor-chat, calor-stream) are touched. Without that file no image tag
# is removed (old build cache is still pruned). Of those, kept:
#   - for each /srv/*/releases/deployed (one entry per line, oldest first), the last 3
#     distinct entries: a tag is kept when it equals an entry or ends in -<entry>, so an entry
#     <sha12> keeps both <sha12> and staging-<sha12>;
#   - for each /srv/*/release and /srv/*/release.previous (the release record: current and
#     previous), that tag;
#   - any image a container uses, running or stopped, matched by reference and by image ID.
# An empty deployed, release or release.previous file counts as malformed (an empty file would
# otherwise mean "keep nothing", and the rollback images would go).
# If any file it relies on is unreadable or malformed, it removes nothing and exits 1.
#   SRV_ROOT (default /srv) and IMAGES_FILE (default /etc/server-kit/images) can be
#   overridden, for tests.
set -eu

SRV_ROOT=${SRV_ROOT:-/srv}
IMAGES_FILE=${IMAGES_FILE:-/etc/server-kit/images}

log() {
  echo "$*"
  logger -t server-kit-cleanup -- "$*" 2>/dev/null || true
}
abort() {
  log "aborted, nothing removed: $*"
  exit 1
}

prune() {
  docker builder prune -f --filter until=168h >/dev/null || log "builder prune failed"
}

if [ ! -e "$IMAGES_FILE" ]; then
  prune
  log "no $IMAGES_FILE: no image is named for cleanup, no image tag removed; build cache older than 168h pruned"
  exit 0
fi
[ -f "$IMAGES_FILE" ] && [ -r "$IMAGES_FILE" ] || abort "cannot read $IMAGES_FILE"
images=$(grep -v -e '^[[:space:]]*#' -e '^[[:space:]]*$' "$IMAGES_FILE") || images=""
if [ -n "$images" ] && printf '%s\n' "$images" | grep -qv '^[a-z0-9][a-z0-9._/-]*$'; then
  abort "unexpected content in $IMAGES_FILE"
fi

keep=" "
for f in "$SRV_ROOT"/*/releases/deployed; do
  [ -e "$f" ] || continue
  [ -f "$f" ] && [ -r "$f" ] || abort "cannot read $f"
  [ -s "$f" ] || abort "$f is empty"
  if grep -qv '^[A-Za-z0-9_.-][A-Za-z0-9_.-]*$' "$f"; then
    abort "unexpected content in $f"
  fi
  # Last 3 distinct entries, newest first.
  last=$(awk '{ l[NR] = $0 } END { n = 0; for (i = NR; i >= 1 && n < 3; i--) if (!(l[i] in s)) { s[l[i]] = 1; print l[i]; n++ } }' "$f") \
    || abort "cannot read $f"
  for e in $last; do keep="$keep$e "; done
  # The release record next to it: the current and the previous release are always kept.
  for r in "$(dirname "$(dirname "$f")")/release" "$(dirname "$(dirname "$f")")/release.previous"; do
    [ -e "$r" ] || continue
    [ -f "$r" ] && [ -r "$r" ] || abort "cannot read $r"
    [ -s "$r" ] || abort "$r is empty"
    if [ "$(grep -c . "$r")" -ne 1 ] || grep -qv '^[A-Za-z0-9_.-][A-Za-z0-9_.-]*$' "$r"; then
      abort "unexpected content in $r"
    fi
    keep="$keep$(cat "$r") "
  done
done

# Images used by any container, running or stopped: references and IDs.
used=" "
ids=$(docker ps -a -q) || abort "docker ps failed"
for c in $ids; do
  info=$(docker inspect --format '{{.Config.Image}} {{.Image}}' "$c") || abort "docker inspect $c failed"
  used="$used$info "
done

kept_tag() { # kept_tag <tag>: the tag equals a kept entry or ends in -<entry>
  for e in $keep; do
    case "$1" in "$e"|*-"$e") return 0 ;; esac
  done
  return 1
}

# Decide everything first, so an abort below leaves every tag in place.
remove=""
kept=0
for image in $images; do
  tags=$(docker image ls "$image" --format '{{.Tag}}') || abort "docker image ls $image failed"
  for tag in $tags; do
    [ "$tag" != "<none>" ] || continue
    ref="$image:$tag"
    if kept_tag "$tag"; then kept=$((kept + 1)); continue; fi
    id=$(docker image inspect --format '{{.Id}}' "$ref") || abort "docker image inspect $ref failed"
    case "$used" in
      *" $ref "*|*" $id "*) kept=$((kept + 1)); continue ;;
    esac
    remove="$remove $ref"
  done
done

removed=0
failed=0
for ref in $remove; do
  if docker rmi "$ref" >/dev/null 2>&1; then
    removed=$((removed + 1))
    log "removed $ref"
  else
    failed=$((failed + 1))
    log "could not remove $ref"
  fi
done

prune
log "done: removed $removed image tag(s), kept $kept, failed $failed; build cache older than 168h pruned"
