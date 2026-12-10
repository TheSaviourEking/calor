#!/bin/sh
# cloudflare.sh test, in two throwaway containers, both removed on exit, pass or fail:
#  1. Firewall: a privileged ubuntu:26.04 (iptables, ipset, a DOCKER-USER chain the test
#     creates, DNAT that changes the port) runs kit/test/cloudflare-in-container.sh.
#  2. Edge: a privileged docker:29-dind runs the real edge from kit/edge/compose.yml and real
#     edge-site.sh; cloudflare.sh enable/refresh/disable install the trusted-proxy snippet and
#     the firewall against Docker's own DOCKER-USER chain and published ports. Clients come
#     from outside, on the local daemon's network kittest-cf-pub (10.203.0.0/24).
#   sh kit/test/cloudflare.sh
# in_dind '...' strings expand inside the dind container, on purpose:
# shellcheck disable=SC2016
set -eu

kit=$(cd "$(dirname "$0")/.." && pwd)
fw=kittest-cf-fw
edge=kittest-cf-edge
pubnet=kittest-cf-pub
for n in "$fw" "$edge"; do
  if docker container inspect "$n" >/dev/null 2>&1; then
    echo "container $n already exists; remove it first" >&2
    exit 1
  fi
done
if docker network inspect "$pubnet" >/dev/null 2>&1; then
  echo "network $pubnet already exists on this daemon; remove it first (the test owns that name)" >&2
  exit 1
fi
work=$(mktemp -d "${TMPDIR:-/tmp}/kittest-cf.XXXXXX")
finish() {
  docker rm -f -v "$fw" >/dev/null 2>&1 || true
  docker rm -f -v "$edge" >/dev/null 2>&1 || true
  docker network rm "$pubnet" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap finish EXIT
trap 'exit 130' INT TERM

rc=0

echo "=== 1. firewall (ubuntu:26.04)"
docker run -d --privileged --name "$fw" -v "$kit:/kit:ro" ubuntu:26.04 sleep infinity >/dev/null
docker exec "$fw" sh /kit/test/cloudflare-in-container.sh || rc=1

echo "=== 2. edge (docker:29-dind)"
# Visitors come from outside: client containers on the local daemon's network $pubnet reach the
# dind container's own address there (10.203.0.2), its "public interface". Inside dind that
# traffic is DNATed by Docker to the edge and passes Docker's DOCKER-USER, as on a server.
fails=0
pass() { echo "PASS: $*"; }
fail() { echo "FAIL: $*"; fails=$((fails + 1)); }
check() { d=$1; shift; if "$@"; then pass "$d"; else fail "$d"; fi; }
in_dind() { docker exec -i "$edge" sh -c "$1"; }

for img in caddy:2.10.2-alpine alpine:3.22; do
  docker image inspect "$img" >/dev/null 2>&1 || docker pull -q "$img" >/dev/null
done
docker network create --subnet 10.203.0.0/24 "$pubnet" >/dev/null
docker run -d --privileged --name "$edge" -e DOCKER_TLS_CERTDIR= -v "$kit:/kit:ro" docker:29-dind >/dev/null
docker network connect --ip 10.203.0.2 "$pubnet" "$edge"
i=0
until docker exec "$edge" docker info >/dev/null 2>&1; do
  i=$((i + 1)); [ $i -lt 60 ] || { echo "dind did not start" >&2; exit 1; }
  sleep 1
done
docker save caddy:2.10.2-alpine alpine:3.22 | docker exec -i "$edge" docker load -q >/dev/null

# Server layout, as setup.sh leaves it, the real edge, a site that echoes {client_ip}, and an
# ordinary app network "lan" whose clients reach the edge directly (not through the firewall).
in_dind '
set -eu
apk add -q --no-cache ipset curl >/dev/null 2>&1 || { echo "apk add ipset curl failed"; exit 1; }
# systemctl stand-in: records its arguments; starting the unit runs its apply, as systemd would.
cat > /usr/local/sbin/systemctl <<"EOF"
#!/bin/sh
echo "$*" >> /tmp/systemctl.calls
case "$*" in
  "enable --now server-kit-firewall.service"|"start server-kit-firewall.service")
    rc=0
    timeout 30 sh /kit/cloudflare.sh apply >> /tmp/unit.log 2>&1 || rc=$?
    echo "unit apply exit $rc" >> /tmp/unit.log
    exit "$rc" ;;
esac
EOF
chmod 755 /usr/local/sbin/systemctl
mkdir -p /srv/edge/sites /srv/edge/global.d /etc/server-kit/tls
chmod 700 /srv/edge/sites /etc/server-kit /etc/server-kit/tls
cp /kit/edge/compose.yml /kit/edge/Caddyfile /srv/edge/
docker network create --subnet 10.202.0.0/24 lan >/dev/null
printf "services:\n  caddy:\n    networks:\n      - lan\nnetworks:\n  lan:\n    external: true\n" > /srv/edge/networks.yml
docker compose -f /srv/edge/compose.yml -f /srv/edge/networks.yml up -d >/dev/null 2>&1
printf "http://echo.localhost {\n\trespond \"{client_ip}\"\n}\n" > /tmp/echo.caddy
sh /kit/edge-site.sh install echo /tmp/echo.caddy >/dev/null
' || { echo "dind setup failed"; exit 1; }
pub_if=$(in_dind "ip -o -4 addr show | awk '/ 10\\.203\\.0\\.2\\// { print \$2 }'")
edge_lan=$(in_dind 'docker inspect -f "{{(index .NetworkSettings.Networks \"lan\").IPAddress}}" edge-caddy-1')
echo "public interface in dind: $pub_if, edge on lan: $edge_lan"
cf() { in_dind "CF_IPS_URL=file:///tmp/ips-v4.txt CF_IFACE=$pub_if sh /kit/cloudflare.sh $1"; }
list() { in_dind "{ echo $1; for i in 1 2 3 4 5 6 7 8 9; do echo 10.250.\$i.0/24; done; } > /tmp/ips-v4.txt"; }

ask() { # ask <ip> [header]: what the edge says the client address is, from outside
  if [ -n "${2:-}" ]; then
    docker run --rm --network "$pubnet" --ip "$1" alpine:3.22 wget -qO- -T 3 --header 'Host: echo.localhost' --header "$2" http://10.203.0.2/ 2>/dev/null || true
  else
    docker run --rm --network "$pubnet" --ip "$1" alpine:3.22 wget -qO- -T 3 --header 'Host: echo.localhost' http://10.203.0.2/ 2>/dev/null || true
  fi
}
ask_lan() { # ask_lan <ip> <header>: the same from the app network inside dind
  in_dind "docker run --rm --network lan --ip $1 alpine:3.22 wget -qO- -T 3 --header 'Host: echo.localhost' --header '$2' http://$edge_lan/ 2>/dev/null || true"
}
says() { # says <expected> <ask|ask_lan> <args...>
  want=$1; shift
  i=0
  while [ $i -lt 10 ]; do
    got=$("$@")
    [ "$got" = "$want" ] && return 0
    i=$((i + 1)); sleep 0.3
  done
  echo "  got: '$got' (wanted '$want')"; return 1
}
cfh='CF-Connecting-IP: 203.0.113.7'

check "before: an outside client reaches the edge, header ignored" says 10.203.0.200 ask 10.203.0.200 "$cfh"

echo "== enable with the real edge"
list 10.203.0.0/25
rc2=0; cf enable > "$work/out" 2>&1 || rc2=$?
check "enable: exit 0" [ "$rc2" -eq 0 ]
[ "$rc2" -eq 0 ] || sed 's/^/  | /' "$work/out"
check "enable: the unit's apply got the lock and succeeded" in_dind 'grep -qx "unit apply exit 0" /tmp/unit.log'
check "snippet in global.d, mode 644" sh -c '[ "$(docker exec "$0" stat -c %a /srv/edge/global.d/cloudflare.caddy)" = 644 ]' "$edge"
check "snippet trusts the list and reads CF-Connecting-IP" in_dind 'grep -q "trusted_proxies static 10.203.0.0/25 10.250.1.0/24" /srv/edge/global.d/cloudflare.caddy && grep -q "client_ip_headers CF-Connecting-IP" /srv/edge/global.d/cloudflare.caddy'
check "9 tagged rules in Docker's own DOCKER-USER, first in the chain" in_dind '[ "$(iptables -S DOCKER-USER | sed -n 2,10p | grep -c server-kit-cf)" -eq 9 ]'

echo "== real visitor addresses (Step 3)"
check "from a Cloudflare address with CF-Connecting-IP: 203.0.113.7" says 203.0.113.7 ask 10.203.0.10 "$cfh"
check "from a Cloudflare address without the header: the socket address" says 10.203.0.10 ask 10.203.0.10
check "same header from outside the list: the socket address" says 10.202.0.10 ask_lan 10.202.0.10 "$cfh"
check "outside the list on the public interface: blocked" sh -c '[ -z "$(docker run --rm --network "$0" --ip 10.203.0.200 alpine:3.22 wget -qO- -T 3 --header "Host: echo.localhost" http://10.203.0.2/ 2>/dev/null)" ]' "$pubnet"
check "the edge from inside dind (not the public interface) still answers" in_dind '[ -n "$(wget -qO- -T 3 --header "Host: echo.localhost" http://127.0.0.1/)" ]'

echo "== refresh with a changed list reloads the edge"
list 10.203.0.0/26
rc2=0; cf refresh > "$work/out" 2>&1 || rc2=$?
check "refresh: exit 0" [ "$rc2" -eq 0 ]
check "snippet updated, previous kept" in_dind 'grep -q "static 10.203.0.0/26 " /srv/edge/global.d/cloudflare.caddy && grep -q "static 10.203.0.0/25 " /srv/edge/global.d/cloudflare.caddy.previous'
check "still 203.0.113.7 from inside the new list" says 203.0.113.7 ask 10.203.0.10 "$cfh"
rc2=0; cf refresh > "$work/out" 2>&1 || rc2=$?
check "refresh, same list: exit 0, snippet unchanged (no reload)" sh -c '[ "$0" -eq 0 ] && grep -q "global snippet cloudflare unchanged" "$1"' "$rc2" "$work/out"

echo "== edge not running: refresh changes nothing"
in_dind 'cp /srv/edge/global.d/cloudflare.caddy /tmp/snippet.before; iptables -S DOCKER-USER > /tmp/rules.before; docker compose -f /srv/edge/compose.yml -f /srv/edge/networks.yml stop >/dev/null 2>&1'
list 10.203.0.0/27
rc2=0; cf refresh > "$work/out" 2>&1 || rc2=$?
check "refresh with the edge stopped: exit 1" [ "$rc2" -eq 1 ]
check "snippet, list and rules unchanged" in_dind 'cmp -s /tmp/snippet.before /srv/edge/global.d/cloudflare.caddy && grep -qx 10.203.0.0/26 /etc/server-kit/cloudflare-ips-v4.txt && iptables -S DOCKER-USER | cmp -s - /tmp/rules.before'
in_dind 'docker compose -f /srv/edge/compose.yml -f /srv/edge/networks.yml start >/dev/null 2>&1'

echo "== disable"
rc2=0; cf disable > "$work/out" 2>&1 || rc2=$?
check "disable: exit 0" [ "$rc2" -eq 0 ]
[ "$rc2" -eq 0 ] || sed 's/^/  | /' "$work/out"
check "snippet removed" in_dind '[ ! -e /srv/edge/global.d/cloudflare.caddy ]'
check "no tagged rules" in_dind '[ "$(iptables -S DOCKER-USER | grep -c server-kit-cf)" -eq 0 ]'
check "header no longer trusted" says 10.203.0.10 ask 10.203.0.10 "$cfh"
check "outside client reaches again" says 10.203.0.200 ask 10.203.0.200

echo
if [ "$fails" -eq 0 ]; then echo "cloudflare edge: all passed"; else echo "cloudflare edge: $fails failed"; rc=1; fi

echo
if [ "$rc" -eq 0 ]; then echo "cloudflare: all passed"; else echo "cloudflare: FAILED"; exit 1; fi
