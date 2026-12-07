#!/bin/sh
# edge-site.sh as a non-root user (deploy), the way a rollout runs it, with the server layout:
# /etc/server-kit is 700 root, so deploy cannot see /etc/server-kit/tls. Runs inside a
# throwaway docker:29-dind (its daemon runs as root, like a server's) with the real
# kit/edge/compose.yml. The container and its volume are removed on exit, pass or fail.
#   sh kit/test/edge-nonroot.sh
set -eu

kit=$(cd "$(dirname "$0")/.." && pwd)
name=kittest-edge-nonroot
if docker container inspect "$name" >/dev/null 2>&1; then
  echo "container $name already exists; remove it first" >&2
  exit 1
fi
finish() { docker rm -f -v "$name" >/dev/null 2>&1 || true; }
trap finish EXIT
trap 'exit 130' INT TERM

docker image inspect caddy:2.10.2-alpine >/dev/null 2>&1 || docker pull -q caddy:2.10.2-alpine >/dev/null
docker run -d --privileged --name "$name" -e DOCKER_TLS_CERTDIR= -v "$kit:/kit:ro" docker:29-dind >/dev/null
i=0
until docker exec "$name" docker info >/dev/null 2>&1; do
  i=$((i + 1)); [ $i -lt 60 ] || { echo "dind did not start" >&2; exit 1; }
  sleep 1
done
docker save caddy:2.10.2-alpine | docker exec -i "$name" docker load -q >/dev/null

docker exec -i "$name" sh -s <<'EOF'
set -eu
fails=0
pass() { echo "PASS: $*"; }
fail() { echo "FAIL: $*"; fails=$((fails + 1)); }
check() { d=$1; shift; if "$@"; then pass "$d"; else fail "$d"; fi; }

# Server layout, as setup.sh leaves it.
adduser -D deploy
addgroup -S dockersock && chgrp dockersock /var/run/docker.sock && chmod 660 /var/run/docker.sock
addgroup deploy dockersock
mkdir -p /srv/edge/sites /srv/edge/global.d /etc/server-kit/tls
chown deploy:deploy /srv/edge/sites && chmod 700 /srv/edge/sites
chmod 700 /etc/server-kit /etc/server-kit/tls
cp /kit/edge/compose.yml /kit/edge/Caddyfile /srv/edge/
printf 'services:\n  caddy:\n    networks:\n      - edge-t\nnetworks:\n  edge-t:\n    external: true\n' > /srv/edge/networks.yml
docker network create edge-t >/dev/null
docker compose -f /srv/edge/compose.yml -f /srv/edge/networks.yml up -d >/dev/null 2>&1

as_deploy() { su deploy -s /bin/sh -c "$*"; }
get() { # get <host> <expected>
  i=0
  while [ $i -lt 20 ]; do
    out=$(wget -qO- --header "Host: $1" http://127.0.0.1/ 2>/dev/null || true)
    [ "$out" = "$2" ] && return 0
    i=$((i + 1)); sleep 0.25
  done
  echo "  got: '$out' (wanted '$2')"; return 1
}

check "deploy cannot see /etc/server-kit/tls" sh -c '! su deploy -s /bin/sh -c "test -d /etc/server-kit/tls"'

printf 'http://a.localhost {\n\trespond "a"\n}\n' > /tmp/a.caddy
chmod 644 /tmp/a.caddy
rc=0; as_deploy 'sh /kit/edge-site.sh install a /tmp/a.caddy' > /tmp/out 2>&1 || rc=$?
check "deploy installs a site: exit 0" [ "$rc" -eq 0 ]
[ "$rc" -eq 0 ] || sed 's/^/  | /' /tmp/out
check "a answers through the real compose file" get a.localhost a

# A cert the tls dir does not hold: Caddy validate must refuse it.
printf 'https://c.localhost {\n\ttls /etc/caddy/tls/c.pem /etc/caddy/tls/c.key\n\trespond "c"\n}\n' > /tmp/c.caddy
chmod 644 /tmp/c.caddy
rc=0; as_deploy 'sh /kit/edge-site.sh install c /tmp/c.caddy' >/dev/null 2>&1 || rc=$?
check "site naming missing cert files: exit 1" [ "$rc" -eq 1 ]
check "no c.caddy" [ ! -e /srv/edge/sites/c.caddy ]

# A missing tls dir: nothing validates, and docker does not create it.
rc=0; as_deploy 'TLS_DIR=/etc/server-kit/no-such-tls sh /kit/edge-site.sh install c /tmp/c.caddy' >/dev/null 2>&1 || rc=$?
check "missing tls dir, cert site: exit 1" [ "$rc" -eq 1 ]
printf 'http://b.localhost {\n\trespond "b"\n}\n' > /tmp/b.caddy; chmod 644 /tmp/b.caddy
rc=0; as_deploy 'TLS_DIR=/etc/server-kit/no-such-tls sh /kit/edge-site.sh install b /tmp/b.caddy' >/dev/null 2>&1 || rc=$?
check "missing tls dir, plain site: exit 1 (refused, not silently created)" [ "$rc" -eq 1 ]
check "docker did not create the missing tls dir" [ ! -e /etc/server-kit/no-such-tls ]
check "no b.caddy, no c.caddy" sh -c '[ ! -e /srv/edge/sites/b.caddy ] && [ ! -e /srv/edge/sites/c.caddy ]'
check "a still answers" get a.localhost a

# A held lock: edge-site.sh gives up after EDGE_SITE_LOCK_WAIT seconds, changing nothing.
as_deploy 'flock /srv/edge/sites/.edge-site.lock sleep 30' &
holder=$!
sleep 1
start=$(date +%s)
rc=0; as_deploy 'EDGE_SITE_LOCK_WAIT=2 sh /kit/edge-site.sh install b /tmp/b.caddy' > /tmp/lock.out 2>&1 || rc=$?
took=$(( $(date +%s) - start ))
kill "$holder" 2>/dev/null || true; pkill -f 'sleep 30' 2>/dev/null || true; wait "$holder" 2>/dev/null || true
check "held lock: exit 1" [ "$rc" -eq 1 ]
check "held lock: says another edge-site.sh holds the lock" grep -q 'another edge-site.sh holds the lock' /tmp/lock.out
check "held lock: gave up after about 2 s (took ${took}s)" sh -c '[ "$0" -ge 2 ] && [ "$0" -le 6 ]' "$took"
check "held lock: no b.caddy" [ ! -e /srv/edge/sites/b.caddy ]
rc=0; as_deploy 'EDGE_SITE_LOCK_WAIT=2 sh /kit/edge-site.sh install b /tmp/b.caddy' >/dev/null 2>&1 || rc=$?
check "lock released: install b succeeds" [ "$rc" -eq 0 ]
check "b answers" get b.localhost b

# global.d belongs to root: deploy cannot install a global snippet.
printf 'servers {\n\ttrusted_proxies static 10.0.0.0/8\n}\n' > /tmp/g.caddy; chmod 644 /tmp/g.caddy
rc=0; as_deploy 'sh /kit/edge-site.sh install-global g /tmp/g.caddy' >/dev/null 2>&1 || rc=$?
check "deploy install-global: exit 1" [ "$rc" -eq 1 ]
check "no g.caddy in global.d" [ ! -e /srv/edge/global.d/g.caddy ]

check "deploy removes a: exit 0" as_deploy 'sh /kit/edge-site.sh remove a'
check "a.caddy gone" [ ! -e /srv/edge/sites/a.caddy ]

echo
if [ "$fails" -eq 0 ]; then echo "edge-nonroot: all passed"; else echo "edge-nonroot: $fails failed"; exit 1; fi
EOF
