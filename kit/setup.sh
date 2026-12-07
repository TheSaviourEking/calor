#!/bin/sh
# Sets up a server for one or more apps; safe to rerun. Run as root on Ubuntu, from a copy of
# the kit (for example a `git archive` of kit/):
#   sh kit/setup.sh <app> [<app>...]        e.g. sh kit/setup.sh calor
# Prints what it changed; a rerun prints "nothing changed". It never prints a setting's value.
#
# Base system: packages, Docker Engine and compose from Docker's apt repo, Docker's default
# logs 10m x 5, 4G /swapfile when no swap is active, vm.swappiness=10, journald 200M,
# key-only SSH (only when root has a key, checked with sshd -t, restored on failure).
# Apps: user deploy (docker group), networks edge-<app> and edge-<app>-staging, /srv dirs,
# the installed kit in /usr/local/lib/server-kit, sudoers, cron, the Cloudflare firewall unit
# (installed, not enabled), and the edge in /srv/edge
# (started only if no other container publishes :443).
#
# Test only, never on a server:
#   SETUP_ROOT=<dir>            prefixes every file path written or read for state.
#   SETUP_TEST_IN_CONTAINER=1   for a throwaway container: skips swapon, sysctl apply,
#                               systemctl (journald, docker, ssh) and the edge start; treats
#                               swap as active once /swapfile is in fstab. Files are still
#                               written, and sshd -t still runs when sshd is installed.
set -eu
umask 022
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export PATH

[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }
[ $# -ge 1 ] || { echo "usage: setup.sh <app> [<app>...]" >&2; exit 2; }
for app in "$@"; do
  case "$app" in
    ''|*[!a-z0-9-]*|-*|edge) echo "invalid app name: $app (^[a-z0-9-]+\$, not edge)" >&2; exit 2 ;;
  esac
done

R=${SETUP_ROOT:-}
R=${R%/}
TEST=${SETUP_TEST_IN_CONTAINER:-0}
dir=$(cd "$(dirname "$0")" && pwd)
DOCKER_KEY_URL=https://download.docker.com/linux/ubuntu/gpg
DOCKER_KEY_FPR=9DC858229FC7DD38854AE2D88D81803C0EBFCD88
export DEBIAN_FRONTEND=noninteractive

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
trap 'exit 130' INT TERM

changed=0
say() { echo "$*"; changed=1; }
die() { echo "setup: $*" >&2; exit 1; }
system() { [ "$TEST" != 1 ]; }   # false in the test container

# fix_attrs <path> <mode> <owner:group>: reports a mode or owner it had to correct.
fix_attrs() {
  if [ "$(stat -c %a "$1")" != "$2" ]; then chmod "$2" "$1"; say "set mode $2 on $1"; fi
  if [ "$(stat -c %U:%G "$1")" != "$3" ]; then chown "$3" "$1"; say "set owner $3 on $1"; fi
}

# install_if_differs <source> <destination> <mode> [owner:group]: returns 0 when it wrote
# the file. A new file is written beside the destination and renamed into place.
install_if_differs() {
  owner=${4:-root:root}
  if [ -f "$2" ] && cmp -s "$1" "$2"; then
    fix_attrs "$2" "$3" "$owner"
    return 1
  fi
  mkdir -p "$(dirname "$2")"
  cp "$1" "$2.server-kit-new"
  chmod "$3" "$2.server-kit-new"
  chown "$owner" "$2.server-kit-new"
  mv -f "$2.server-kit-new" "$2"
  return 0
}

# Same, but rewrites an existing file in place (same inode), for a file a running container
# bind-mounts on its own (the edge's Caddyfile).
install_in_place_if_differs() {
  if [ -f "$2" ]; then
    if cmp -s "$1" "$2"; then fix_attrs "$2" "$3" root:root; return 1; fi
    cat "$1" > "$2"
    fix_attrs "$2" "$3" root:root
    return 0
  fi
  install_if_differs "$1" "$2" "$3"
}

# ensure_dir <path> <mode> <owner:group>
ensure_dir() {
  if [ ! -d "$1" ]; then mkdir -p "$1"; say "created $1"; fi
  fix_attrs "$1" "$2" "$3"
}

apt_updated=0
apt_install() {
  if [ "$apt_updated" -eq 0 ]; then
    apt-get update -qq > "$tmp/apt.log" 2>&1 || { tail -n 20 "$tmp/apt.log" >&2; die "apt-get update failed"; }
    apt_updated=1
  fi
  apt-get install -y -qq --no-install-recommends "$@" > "$tmp/apt.log" 2>&1 \
    || { tail -n 20 "$tmp/apt.log" >&2; die "apt-get install $* failed"; }
}
# installed <package>: installed itself, or provided by an installed package (on 26.04,
# dnsutils is provided by bind9-dnsutils).
installed() {
  dpkg-query -W -f='${Status}' "$1" 2>/dev/null | grep -q 'install ok installed' && return 0
  dpkg-query -W -f='${Status}|${Provides}\n' 2>/dev/null | awk -F'|' -v p="$1" '
    $1 == "install ok installed" { n = split($2, a, ","); for (i = 1; i <= n; i++) { sub(/^ +/, "", a[i]); sub(/ .*/, "", a[i]); if (a[i] == p) found = 1 } }
    END { exit !found }'
}

# --- packages -------------------------------------------------------------------------------
# shellcheck disable=SC1091
os_id=$(. /etc/os-release && echo "$ID")
# shellcheck disable=SC1091
codename=$(. /etc/os-release && echo "${VERSION_CODENAME:-}")
[ "$os_id" = ubuntu ] && [ -n "$codename" ] || die "Ubuntu only (found $os_id)"

missing=""
for p in ca-certificates curl gnupg sudo age dnsutils ipset; do
  installed "$p" || missing="$missing $p"
done
if [ -n "$missing" ]; then
  # shellcheck disable=SC2086
  apt_install $missing
  say "installed packages:$missing"
fi

# --- Docker's apt repo --------------------------------------------------------------------
# key_fpr <file>: the primary key's fingerprint, printed only if the file holds exactly one key.
key_fpr() {
  [ -d "$tmp/gnupg" ] || mkdir -m 700 "$tmp/gnupg"
  GNUPGHOME="$tmp/gnupg" gpg --batch --quiet --with-colons --show-keys "$1" 2>/dev/null \
    | awk -F: '$1 == "pub" { n++ } $1 == "fpr" && f == "" { f = $10 } END { if (n == 1) print f }'
}
keyring="$R/etc/apt/keyrings/docker.asc"
if [ -f "$keyring" ] && [ "$(key_fpr "$keyring")" = "$DOCKER_KEY_FPR" ]; then
  fix_attrs "$keyring" 644 root:root
else
  curl -fsSL "$DOCKER_KEY_URL" -o "$tmp/docker.asc" || die "cannot download Docker's apt key"
  [ "$(key_fpr "$tmp/docker.asc")" = "$DOCKER_KEY_FPR" ] \
    || die "Docker's apt key does not have fingerprint $DOCKER_KEY_FPR; refusing it"
  install_if_differs "$tmp/docker.asc" "$keyring" 644 && say "installed $keyring"
fi
arch=$(dpkg --print-architecture)
printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu %s stable\n' \
  "$arch" "$codename" > "$tmp/docker.list"
if install_if_differs "$tmp/docker.list" "$R/etc/apt/sources.list.d/docker.list" 644; then
  say "installed $R/etc/apt/sources.list.d/docker.list"
  apt_updated=0
fi

# --- Docker ---------------------------------------------------------------------------------
had_docker=0
command -v docker >/dev/null 2>&1 && had_docker=1
# Written before Docker is installed, so a fresh install starts with it.
if install_if_differs "$dir/daemon.json" "$R/etc/docker/daemon.json" 644; then
  say "installed $R/etc/docker/daemon.json"
  if [ "$had_docker" -eq 1 ] && system; then
    systemctl restart docker
    say "restarted docker (running containers with a restart policy come back)"
  fi
fi
if [ "$had_docker" -eq 0 ]; then
  apt_install docker-ce docker-ce-cli containerd.io docker-compose-plugin
  say "installed Docker Engine and the compose plugin from Docker's apt repo"
elif ! docker compose version >/dev/null 2>&1; then
  apt_install docker-compose-plugin
  say "installed the Docker compose plugin"
fi
docker info >/dev/null 2>&1 || die "the Docker daemon does not answer"

# --- swap -----------------------------------------------------------------------------------
fstab_line='/swapfile none swap sw 0 0'
swap_active() {
  if system; then
    [ -n "$(tail -n +2 /proc/swaps)" ]
  else
    grep -qxF "$fstab_line" "$R/etc/fstab" 2>/dev/null
  fi
}
if ! swap_active; then
  if [ ! -f "$R/swapfile" ]; then
    mkdir -p "$R/"
    fallocate -l 4G "$R/swapfile" 2>/dev/null || dd if=/dev/zero of="$R/swapfile" bs=1M count=4096 status=none
    chmod 600 "$R/swapfile"
    mkswap "$R/swapfile" >/dev/null
    say "created 4G $R/swapfile"
  fi
  fix_attrs "$R/swapfile" 600 root:root
  if system; then
    swapon "$R/swapfile" || die "swapon $R/swapfile failed"
    say "enabled swap on $R/swapfile"
  fi
  if ! grep -qxF "$fstab_line" "$R/etc/fstab" 2>/dev/null; then
    mkdir -p "$R/etc"
    printf '%s\n' "$fstab_line" >> "$R/etc/fstab"
    say "added /swapfile to $R/etc/fstab"
  fi
fi
if install_if_differs "$dir/sysctl-server-kit.conf" "$R/etc/sysctl.d/90-server-kit.conf" 644; then
  say "installed $R/etc/sysctl.d/90-server-kit.conf"
  if system; then sysctl -p "$R/etc/sysctl.d/90-server-kit.conf" >/dev/null; fi
fi

# --- journald -------------------------------------------------------------------------------
if install_if_differs "$dir/journald.conf" "$R/etc/systemd/journald.conf.d/server-kit.conf" 644; then
  say "installed $R/etc/systemd/journald.conf.d/server-kit.conf"
  if system; then systemctl restart systemd-journald; fi
fi

# --- key-only SSH ---------------------------------------------------------------------------
# Never able to lock root out: installed only when root has a key, checked by sshd -t, and
# the previous state is put back when the check or the reload fails.
root_keys="$R/root/.ssh/authorized_keys"
sshd_dropin="$R/etc/ssh/sshd_config.d/10-server-kit.conf"
has_key() {
  [ -f "$1" ] && grep -Eq '^[^#]*(ssh-(ed25519|rsa|dss)|ecdsa-sha2-nistp[0-9]+|sk-(ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com) AAAA' "$1"
}
restore_sshd_dropin() {
  if [ -f "$tmp/sshd-dropin.previous" ]; then
    cp "$tmp/sshd-dropin.previous" "$sshd_dropin"
  else
    rm -f "$sshd_dropin"
  fi
}
if [ -f "$sshd_dropin" ] && cmp -s "$dir/sshd-server-kit.conf" "$sshd_dropin"; then
  fix_attrs "$sshd_dropin" 644 root:root
elif ! has_key "$root_keys"; then
  echo "sshd drop-in not installed: no key in $root_keys (it would turn off password login)"
elif system && ! command -v sshd >/dev/null 2>&1; then
  echo "sshd drop-in not installed: sshd is not installed"
else
  [ ! -f "$sshd_dropin" ] || cp -p "$sshd_dropin" "$tmp/sshd-dropin.previous"
  install_if_differs "$dir/sshd-server-kit.conf" "$sshd_dropin" 644 || true
  if [ -z "$R" ] && command -v sshd >/dev/null 2>&1; then
    [ -d /run/sshd ] || mkdir -m 755 /run/sshd
    if ! sshd -t > "$tmp/sshd.log" 2>&1; then
      restore_sshd_dropin
      tail -n 5 "$tmp/sshd.log" >&2
      die "sshd -t rejected the config with $sshd_dropin; restored the previous state, ssh not reloaded"
    fi
  fi
  if system; then
    if ! systemctl try-reload-or-restart ssh; then
      restore_sshd_dropin
      systemctl try-reload-or-restart ssh || true
      die "reloading ssh failed; restored the previous $sshd_dropin and reloaded again"
    fi
  fi
  say "installed $sshd_dropin (key-only SSH)"
fi

# --- user deploy ----------------------------------------------------------------------------
if ! id deploy >/dev/null 2>&1; then
  useradd -m -U -s /bin/bash deploy
  say "created user deploy"
fi
if ! id -nG deploy | tr ' ' '\n' | grep -qx docker; then
  usermod -aG docker deploy
  say "added deploy to group docker"
fi
deploy_home=$(getent passwd deploy | cut -d: -f6)
if [ -f "$R/root/deploy.pub" ]; then
  ensure_dir "$R$deploy_home/.ssh" 700 deploy:deploy
  if install_if_differs "$R/root/deploy.pub" "$R$deploy_home/.ssh/authorized_keys" 600 deploy:deploy; then
    say "installed $R$deploy_home/.ssh/authorized_keys from $R/root/deploy.pub"
  fi
fi

# --- directories ----------------------------------------------------------------------------
ensure_dir "$R/srv/edge" 755 root:root
ensure_dir "$R/srv/edge/sites" 700 deploy:deploy
ensure_dir "$R/srv/edge/global.d" 755 root:root
for app in "$@"; do
  ensure_dir "$R/srv/$app" 700 deploy:deploy
  ensure_dir "$R/srv/$app-staging" 700 deploy:deploy
done
ensure_dir "$R/etc/server-kit" 700 root:root
ensure_dir "$R/etc/server-kit/tls" 700 root:root
ensure_dir "$R/var/lib/server-kit" 755 root:root

# --- the installed kit, sudoers, cron -------------------------------------------------------
# cron and sudo run this root-owned copy, never a release dir that deploy can write.
kit="$R/usr/local/lib/server-kit"
if [ "$dir" != "$kit" ] && { [ ! -d "$kit" ] || ! diff -r "$dir" "$kit" >/dev/null 2>&1; }; then
  rm -rf "$kit.new"
  mkdir -p "$(dirname "$kit")"
  cp -R "$dir" "$kit.new"
  chown -R root:root "$kit.new"
  chmod -R go-w "$kit.new"
  rm -rf "$kit"
  mv "$kit.new" "$kit"
  say "updated $kit"
fi

sudoers="$R/etc/sudoers.d/server-kit"
if [ ! -f "$sudoers" ] || ! cmp -s "$dir/sudoers" "$sudoers"; then
  # The temp name has a dot, so sudo ignores it; it is checked before it is renamed.
  mkdir -p "$(dirname "$sudoers")"
  cp "$dir/sudoers" "$sudoers.new"
  chmod 440 "$sudoers.new"
  chown root:root "$sudoers.new"
  if ! visudo -cqf "$sudoers.new" >/dev/null 2>&1; then
    rm -f "$sudoers.new"
    die "visudo rejected $dir/sudoers; $sudoers left unchanged"
  fi
  mv -f "$sudoers.new" "$sudoers"
  say "installed $sudoers"
else
  fix_attrs "$sudoers" 440 root:root
fi

if install_if_differs "$dir/cron" "$R/etc/cron.d/server-kit" 644; then
  say "installed $R/etc/cron.d/server-kit"
fi

# The Cloudflare origin firewall's boot unit: installed, never enabled here. Only
# `cloudflare.sh enable` enables it, on a server whose sites are all behind Cloudflare.
unit="$R/etc/systemd/system/server-kit-firewall.service"
if install_if_differs "$dir/server-kit-firewall.service" "$unit" 644; then
  say "installed $unit (not enabled; cloudflare.sh enable does that)"
  if system; then systemctl daemon-reload; fi
fi

# --- networks -------------------------------------------------------------------------------
for app in "$@"; do
  for n in "edge-$app" "edge-$app-staging"; do
    if ! docker network inspect "$n" >/dev/null 2>&1; then
      docker network create --label server-kit.edge=1 "$n" >/dev/null
      say "created docker network $n"
    fi
  done
done

# --- the edge -------------------------------------------------------------------------------
# networks.yml: every network setup.sh made on this server (label server-kit.edge), so a run
# for one app never drops another app's network.
{
  docker network ls --filter label=server-kit.edge --format '{{.Name}}'
  for app in "$@"; do echo "edge-$app"; echo "edge-$app-staging"; done
} | sort -u > "$tmp/nets"
{
  echo "# Generated by setup.sh: the edge joins every app network. Do not edit."
  echo "services:"
  echo "  caddy:"
  echo "    networks:"
  while read -r n; do echo "      - $n"; done < "$tmp/nets"
  echo "networks:"
  while read -r n; do echo "  $n:"; echo "    external: true"; done < "$tmp/nets"
} > "$tmp/networks.yml"

edge_recreate=0
edge_reload=0
if install_if_differs "$dir/edge/compose.yml" "$R/srv/edge/compose.yml" 644; then
  say "installed $R/srv/edge/compose.yml"; edge_recreate=1
fi
if install_if_differs "$tmp/networks.yml" "$R/srv/edge/networks.yml" 644; then
  say "installed $R/srv/edge/networks.yml"; edge_recreate=1
fi
if install_in_place_if_differs "$dir/edge/Caddyfile" "$R/srv/edge/Caddyfile" 644; then
  say "installed $R/srv/edge/Caddyfile"; edge_reload=1
fi

edge_cmd="docker compose -f /srv/edge/compose.yml -f /srv/edge/networks.yml up -d"
if ! system; then
  echo "edge not started: test container (SETUP_TEST_IN_CONTAINER=1)"
else
  edge=$(docker ps -q --filter label=com.docker.compose.project=edge \
    --filter label=com.docker.compose.service=caddy --filter status=running)
  dc_edge() { docker compose -f "$R/srv/edge/compose.yml" -f "$R/srv/edge/networks.yml" "$@"; }
  if [ -n "$edge" ]; then
    if [ "$edge_recreate" -eq 1 ]; then
      dc_edge up -d >/dev/null
      say "updated the edge (recreated if its settings changed)"
    elif [ "$edge_reload" -eq 1 ]; then
      docker exec "$edge" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 \
        || die "the edge did not reload the new Caddyfile; it keeps running the old config"
      say "reloaded the edge"
    fi
  else
    other=$(docker ps --format '{{.Names}} {{.Ports}}' | awk '/:443->/ { print $1 }' | tr '\n' ' ')
    if [ -n "$other" ]; then
      echo "edge not started: ${other% } publishes :443. After the cutover: $edge_cmd"
    else
      dc_edge up -d >/dev/null
      say "started the edge"
    fi
  fi
fi

[ "$changed" -eq 1 ] || echo "nothing changed"
