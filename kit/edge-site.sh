#!/bin/sh
# Installs or removes one site file of the shared edge, without ever leaving the edge on a
# config it cannot load.
#   edge-site.sh install <name> <file>   -> /srv/edge/sites/<name>.caddy
#   edge-site.sh remove <name>
#   edge-site.sh install-global <name> <file>   -> /srv/edge/global.d/<name>.caddy (root)
#   edge-site.sh remove-global <name>
# <name> matches ^[a-z0-9-]+$ (for example calor, calor-staging). The -global actions handle a
# snippet of server-wide global options in global.d (cloudflare.sh's trusted-proxy snippet)
# the same way as a site file.
#
# The change is made first in a temp copy of sites/ (or global.d/) and checked with `caddy validate` in a
# throwaway caddy container that sees the edge's Caddyfile, global.d and tls dir, so a broken
# file never reaches sites/. Then it is written into place (the old file kept as
# <name>.caddy.previous) and the edge is reloaded; if the reload fails, the old file is put
# back (or the new one removed) and the edge reloaded again, exit 1.
# Run as root or as a member of the docker group (deploy).
#
# Overridable, for tests: EDGE_DIR (/srv/edge), SITES_DIR ($EDGE_DIR/sites),
# TLS_DIR (/etc/server-kit/tls), EDGE_PROJECT (edge), EDGE_SITE_LOCK_WAIT (120 seconds to
# wait for another edge-site.sh before giving up).
# Exit: 0 done or unchanged, 1 refused or failed (nothing changed), 2 usage.
set -eu

EDGE_DIR=${EDGE_DIR:-/srv/edge}
SITES_DIR=${SITES_DIR:-$EDGE_DIR/sites}
TLS_DIR=${TLS_DIR:-/etc/server-kit/tls}
EDGE_PROJECT=${EDGE_PROJECT:-edge}
EDGE_SITE_LOCK_WAIT=${EDGE_SITE_LOCK_WAIT:-120}
case "$EDGE_SITE_LOCK_WAIT" in ''|*[!0-9]*) echo "edge-site: EDGE_SITE_LOCK_WAIT must be whole seconds" >&2; exit 2 ;; esac
CADDY_IMAGE=caddy:2.10.2-alpine

usage() {
  echo "usage: edge-site.sh install|install-global <name> <file> | remove|remove-global <name>" >&2
  exit 2
}
die() {
  echo "edge-site: $*" >&2
  exit 1
}

[ $# -ge 2 ] || usage
action=$1
name=$2
case "$name" in
  ''|*[!a-z0-9-]*) echo "edge-site: invalid name (must match ^[a-z0-9-]+\$)" >&2; usage ;;
esac
case "$action" in
  install|install-global)
    [ $# -eq 3 ] || usage
    src=$3
    [ -f "$src" ] && [ -r "$src" ] || { echo "edge-site: cannot read $src" >&2; exit 2; }
    ;;
  remove|remove-global)
    [ $# -eq 2 ] || usage
    ;;
  *) usage ;;
esac
# op: install or remove; dest: the directory the file lives in.
op=${action%-global}
if [ "$op" = "$action" ]; then
  dest=$SITES_DIR; what="site $name"
else
  dest=$EDGE_DIR/global.d; what="global snippet $name"
fi

[ -d "$SITES_DIR" ] || die "no sites dir $SITES_DIR"
[ -f "$EDGE_DIR/Caddyfile" ] || die "no $EDGE_DIR/Caddyfile"
[ -d "$EDGE_DIR/global.d" ] || die "no $EDGE_DIR/global.d"
[ -w "$dest" ] || die "cannot write $dest (global snippets need root)"
# TLS_DIR is not checked here: /etc/server-kit is 700 root, so deploy cannot see it. The
# validate container mounts it with --mount, which refuses a missing source (a -v mount would
# create it empty), so a missing tls dir fails validation and changes nothing.

# One change at a time (two apps deploying at once). flock is absent on macOS (tests).
if command -v flock >/dev/null 2>&1; then
  # Opened for reading, so root and deploy can share it whoever created it.
  [ -e "$SITES_DIR/.edge-site.lock" ] || : > "$SITES_DIR/.edge-site.lock"
  exec 9< "$SITES_DIR/.edge-site.lock"
  # flock -n in a loop: bounded wait with both util-linux and BusyBox flock (no -w there).
  n=0
  until flock -n 9; do
    [ "$n" -lt "$EDGE_SITE_LOCK_WAIT" ] || die "another edge-site.sh holds the lock (waited ${EDGE_SITE_LOCK_WAIT}s); nothing changed"
    sleep 1
    n=$((n + 1))
  done
fi

live="$dest/$name.caddy"
prev="$dest/$name.caddy.previous"

reload() {
  docker exec "$edge" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile > "$tmp/reload.log" 2>&1
}

if [ "$op" = install ] && [ -f "$live" ] && cmp -s "$src" "$live"; then
  # An earlier run may have died between the rename and the reload: reload anyway (a reload
  # of an identical config is a no-op for Caddy), so a rerun completes that install.
  edge=$(docker ps -q --filter "label=com.docker.compose.project=$EDGE_PROJECT" \
    --filter label=com.docker.compose.service=caddy --filter status=running)
  [ -n "$edge" ] || die "the edge (project $EDGE_PROJECT) is not running; $what is in place but not reloaded"
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/edge-site.XXXXXX")
  trap 'rm -rf "$tmp"' EXIT
  reload || { tail -n 5 "$tmp/reload.log" >&2; die "$what is in place but the edge did not reload"; }
  echo "$what unchanged"
  exit 0
fi
if [ "$op" = remove ] && [ ! -e "$live" ]; then
  echo "$what not installed, nothing to remove"
  exit 0
fi

edge=$(docker ps -q --filter "label=com.docker.compose.project=$EDGE_PROJECT" \
  --filter label=com.docker.compose.service=caddy --filter status=running)
[ -n "$edge" ] || die "the edge (project $EDGE_PROJECT) is not running; nothing changed"

tmp=$(mktemp -d "${TMPDIR:-/tmp}/edge-site.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
trap 'exit 130' INT TERM
mkdir "$tmp/sites" "$tmp/global.d" "$tmp/orig"
# Only *.caddy files are imported; copy those of both dirs (and keep the originals of the dir
# being changed, for a restore).
for f in "$SITES_DIR"/*.caddy; do [ ! -f "$f" ] || cp "$f" "$tmp/sites/"; done
for f in "$EDGE_DIR/global.d"/*.caddy; do [ ! -f "$f" ] || cp "$f" "$tmp/global.d/"; done
for f in "$dest"/*.caddy "$dest"/*.caddy.previous; do [ ! -f "$f" ] || cp "$f" "$tmp/orig/"; done
staged=$tmp/sites
[ "$dest" = "$SITES_DIR" ] || staged=$tmp/global.d
if [ "$op" = install ]; then
  cp "$src" "$staged/$name.caddy"
else
  rm -f "$staged/$name.caddy"
fi
chmod 755 "$tmp/sites" "$tmp/global.d"
chmod 644 "$tmp/sites"/* "$tmp/global.d"/* 2>/dev/null || true

if ! docker run --rm --network none \
    --mount "type=bind,src=$EDGE_DIR/Caddyfile,dst=/etc/caddy/Caddyfile,readonly" \
    --mount "type=bind,src=$tmp/sites,dst=/etc/caddy/sites,readonly" \
    --mount "type=bind,src=$tmp/global.d,dst=/etc/caddy/global.d,readonly" \
    --mount "type=bind,src=$TLS_DIR,dst=/etc/caddy/tls,readonly" \
    "$CADDY_IMAGE" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile \
    > "$tmp/validate.log" 2>&1; then
  tail -n 5 "$tmp/validate.log" >&2
  die "validation failed with $what $( [ "$op" = install ] && echo installed || echo removed ); nothing changed"
fi

# Put back what was there before this run: <name>.caddy and <name>.caddy.previous.
restore() {
  for f in "$name.caddy" "$name.caddy.previous"; do
    if [ -f "$tmp/orig/$f" ]; then
      cp "$tmp/orig/$f" "$dest/$f.restore" && mv -f "$dest/$f.restore" "$dest/$f"
    else
      rm -f "$dest/$f"
    fi
  done
}

# Written beside the live file, then renamed: sites/ and global.d/ are directory mounts, so
# the edge sees the rename, and a partial copy never matches *.caddy.
if [ -f "$live" ]; then
  cp "$live" "$prev.new" && mv -f "$prev.new" "$prev"
fi
if [ "$op" = install ]; then
  cp "$src" "$live.new"
  chmod 644 "$live.new"
  mv -f "$live.new" "$live"
else
  rm -f "$live"
fi

if reload; then
  echo "$what $( [ "$op" = install ] && echo installed || echo removed ), edge reloaded"
  exit 0
fi

tail -n 5 "$tmp/reload.log" >&2
restore
if reload; then
  die "reload failed; $what restored to its previous state and the edge reloaded"
fi
tail -n 5 "$tmp/reload.log" >&2
die "reload failed; $what restored, but the restored config did not reload either: check the edge by hand"
