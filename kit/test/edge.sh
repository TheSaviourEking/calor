#!/bin/sh
# Edge and edge-site.sh test, against the local Docker daemon (a laptop is fine).
# The edge runs as project kittest-edge on 127.0.0.1:8080/8443 (kit/test/edge.override.yml),
# with its files in a temp dir. Everything it creates is removed on exit, pass or fail.
#   sh kit/test/edge.sh
set -eu

kit=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/kittest-edge.XXXXXX")
project=kittest-edge
net=kittest-edge-net
edge="$work/edge"
tls="$work/tls"

dc() {
  KITTEST_TLS_DIR="$tls" docker compose -p "$project" --project-directory "$edge" \
    -f "$edge/compose.yml" -f "$edge/networks.yml" -f "$kit/test/edge.override.yml" "$@"
}
finish() {
  dc down -v --remove-orphans >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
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

export EDGE_DIR="$edge" SITES_DIR="$edge/sites" TLS_DIR="$tls" EDGE_PROJECT="$project"
site() { sh "$kit/edge-site.sh" "$@"; }

# GET through the edge with a Host header; retries briefly because a reload is asynchronous.
get() { # get <host> <expected>
  i=0
  while [ $i -lt 20 ]; do
    out=$(curl -s -m 2 -H "Host: $1" http://127.0.0.1:8080/ 2>/dev/null || true)
    [ "$out" = "$2" ] && return 0
    i=$((i + 1)); sleep 0.25
  done
  echo "  got: '$out' (wanted '$2')"
  return 1
}
not_get() { # not_get <host> <unwanted>
  sleep 0.5
  out=$(curl -s -m 2 -H "Host: $1" http://127.0.0.1:8080/ 2>/dev/null || true)
  [ "$out" != "$2" ]
}

# --- the production compose file, rendered as it is on a server ---------------------------
mkdir -p "$edge/sites" "$edge/global.d" "$tls"
cp "$kit/edge/compose.yml" "$kit/edge/Caddyfile" "$edge/"
cat > "$edge/networks.yml" <<EOF
services:
  caddy:
    networks:
      - $net
networks:
  $net:
    external: true
EOF
prod=$(docker compose -p edge --project-directory "$edge" -f "$edge/compose.yml" -f "$edge/networks.yml" config 2>&1) || { echo "$prod"; fail "compose config"; }
has() { printf '%s\n' "$prod" | grep -Eq -- "$1"; }
check "production compose: project name edge" has '^name: edge$'
check "production compose: caddy:2.10.2-alpine" has 'image: caddy:2\.10\.2-alpine'
check "production compose: mem_limit 256m" has 'mem_limit: "?268435456"?'
check "production compose: restart unless-stopped" has 'restart: unless-stopped'
check "production compose: json-file 10m x 5" sh -c 'printf "%s\n" "$0" | grep -A4 "driver: json-file" | grep -q "max-file: \"5\"" && printf "%s\n" "$0" | grep -q "max-size: 10m"' "$prod"
ports=$(docker compose -p edge --project-directory "$edge" -f "$edge/compose.yml" -f "$edge/networks.yml" config --format json | tr -d ' \n' | grep -o '"ports":\[[^]]*\]')
check "production compose: publishes 0.0.0.0:80, :443, :443/udp and nothing else" \
  [ "$ports" = '"ports":[{"mode":"ingress","host_ip":"0.0.0.0","target":80,"published":"80","protocol":"tcp"},{"mode":"ingress","host_ip":"0.0.0.0","target":443,"published":"443","protocol":"tcp"},{"mode":"ingress","host_ip":"0.0.0.0","target":443,"published":"443","protocol":"udp"}]' ]
check "production compose: tls mounted read-only from /etc/server-kit/tls" has 'source: /etc/server-kit/tls'
check "production compose: no admin port published" sh -c '! printf "%s" "$0" | grep -q 2019' "$ports"
check "production compose: external network from networks.yml" has "$net:"

# --- the test edge, empty sites and empty global.d ------------------------------------------
docker network create "$net" >/dev/null
dc up -d >/dev/null 2>&1 || { dc up -d; exit 1; }
sleep 2
cid=$(docker ps -q --filter "label=com.docker.compose.project=$project" --filter label=com.docker.compose.service=caddy --filter status=running)
check "edge starts with empty global.d and sites" [ -n "$cid" ]
check "edge publishes only 8080/8443 in the test" sh -c '[ "$(docker port "$0" | grep -c .)" -eq 2 ] && ! docker port "$0" | grep -q 2019' "$cid"

# --- install a valid site ------------------------------------------------------------------
printf 'http://a.localhost:8080 {\n\trespond "a"\n}\n' > "$work/a.caddy"
check "install a: exit 0" site install a "$work/a.caddy"
check "a answers" get a.localhost a
check "unchanged install: exit 0" site install a "$work/a.caddy"

# An earlier run died between the rename and the reload: the file is in place, the edge never
# loaded it. A rerun finds it "unchanged" and must still reload.
printf 'http://c.localhost:8080 {\n\trespond "c"\n}\n' > "$work/c.caddy"
cp "$work/c.caddy" "$edge/sites/c.caddy"
sleep 1
check "interrupted install: the edge does not serve c yet" sh -c '[ "$(curl -s -m 2 -H "Host: c.localhost" http://127.0.0.1:8080/ 2>/dev/null)" != c ]'
out=$(site install c "$work/c.caddy" 2>&1) || true
check "rerun after the interruption: says unchanged" [ "$out" = "site c unchanged" ]
check "rerun after the interruption: the edge now serves c" get c.localhost c
site remove c >/dev/null 2>&1 || true

# --- a broken site never reaches the edge ----------------------------------------------------
printf 'http://b.localhost:8080 {\n\trespnd "b"\n}\n' > "$work/b.caddy"
rc=0; site install b "$work/b.caddy" >/dev/null 2>&1 || rc=$?
check "install broken b: exit 1" [ "$rc" -eq 1 ]
check "no b.caddy in sites" [ ! -e "$edge/sites/b.caddy" ]
check "a still answers" get a.localhost a

printf 'http://a.localhost:8080 {\n\tbogus_directive "a"\n}\n' > "$work/a-broken.caddy"
rc=0; site install a "$work/a-broken.caddy" >/dev/null 2>&1 || rc=$?
check "replace a with broken: exit 1" [ "$rc" -eq 1 ]
check "old a.caddy kept" cmp -s "$work/a.caddy" "$edge/sites/a.caddy"
check "old a answers" get a.localhost a

# --- validates but cannot load (bind to an address the container lacks): reload fails, restored
printf 'http://c.localhost:8080 {\n\tbind 203.0.113.9\n\trespond "c"\n}\n' > "$work/c.caddy"
rc=0; site install c "$work/c.caddy" > "$work/c.out" 2>&1 || rc=$?
check "c (fails on reload): exit 1" [ "$rc" -eq 1 ]
check "c failed at reload, not at validate" grep -q "reload failed" "$work/c.out"
grep -q "reload failed" "$work/c.out" || sed "s/^/  | /" "$work/c.out"
check "no c.caddy left in sites" [ ! -e "$edge/sites/c.caddy" ]
check "a answers after restore" get a.localhost a

printf 'http://a.localhost:8080 {\n\tbind 203.0.113.9\n\trespond "bad"\n}\n' > "$work/a-reload-bad.caddy"
rc=0; site install a "$work/a-reload-bad.caddy" >/dev/null 2>&1 || rc=$?
check "replace a with one that fails on reload: exit 1" [ "$rc" -eq 1 ]
check "a.caddy restored after failed reload" cmp -s "$work/a.caddy" "$edge/sites/a.caddy"
check "a answers after restored reload" get a.localhost a

# --- a good change keeps the previous file ------------------------------------------------
printf 'http://a.localhost:8080 {\n\trespond "a2"\n}\n' > "$work/a2.caddy"
check "install a2: exit 0" site install a "$work/a2.caddy"
check "a answers a2" get a.localhost a2
check "a.caddy.previous holds the old file" cmp -s "$work/a.caddy" "$edge/sites/a.caddy.previous"

# --- validate sees the edge's global.d and tls ------------------------------------------------
printf 'bogus_global_option on\n' > "$edge/global.d/broken.caddy"
printf 'http://d.localhost:8080 {\n\trespond "d"\n}\n' > "$work/d.caddy"
rc=0; site install d "$work/d.caddy" >/dev/null 2>&1 || rc=$?
check "validate includes global.d (broken snippet refuses a valid site)" [ "$rc" -eq 1 ]
rm -f "$edge/global.d/broken.caddy"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=t.localhost \
  -addext subjectAltName=DNS:t.localhost -keyout "$tls/t.key" -out "$tls/t.pem" >/dev/null 2>&1
printf 'https://t.localhost:8443 {\n\ttls /etc/caddy/tls/t.pem /etc/caddy/tls/t.key\n\trespond "t"\n}\n' > "$work/t.caddy"
check "site using /etc/caddy/tls validates and installs" site install t "$work/t.caddy"
check "t answers over https with the mounted cert" sh -c 'sleep 1; [ "$(curl -sk -m 3 --resolve t.localhost:8443:127.0.0.1 https://t.localhost:8443/)" = t ]'

# --- global snippets: install-global / remove-global (used by cloudflare.sh) -------------------
printf 'servers {\n\ttrusted_proxies static 10.0.0.0/8\n}\n' > "$work/g.caddy"
check "install-global g: exit 0" site install-global g "$work/g.caddy"
check "g.caddy in global.d, mode 644" sh -c 'cmp -s "$0" "$1" && [ "$(stat -f %Lp "$1" 2>/dev/null || stat -c %a "$1")" = 644 ]' "$work/g.caddy" "$edge/global.d/g.caddy"
check "sites unaffected by install-global" get a.localhost a2
out=$(site install-global g "$work/g.caddy" 2>&1) || true
check "unchanged install-global: says unchanged" [ "$out" = "global snippet g unchanged" ]
printf 'servers {\n\tbogus_server_option on\n}\n' > "$work/g-bad.caddy"
rc=0; site install-global g "$work/g-bad.caddy" >/dev/null 2>&1 || rc=$?
check "install-global broken: exit 1" [ "$rc" -eq 1 ]
check "install-global broken: old g.caddy kept" cmp -s "$work/g.caddy" "$edge/global.d/g.caddy"
printf 'servers {\n\ttrusted_proxies static 10.0.0.0/16\n}\n' > "$work/g2.caddy"
check "install-global g2: exit 0" site install-global g "$work/g2.caddy"
check "global.d keeps g.caddy.previous" cmp -s "$work/g.caddy" "$edge/global.d/g.caddy.previous"
check "sites dir untouched by install-global" [ ! -e "$edge/sites/g.caddy" ]
check "remove-global g: exit 0" site remove-global g
check "g.caddy gone" [ ! -e "$edge/global.d/g.caddy" ]
check "a answers after remove-global" get a.localhost a2

# --- bad input ------------------------------------------------------------------------------
rc=0; site install A_b "$work/a.caddy" >/dev/null 2>&1 || rc=$?
check "invalid name refused (exit 2)" [ "$rc" -eq 2 ]
rc=0; site install e "$work/missing.caddy" >/dev/null 2>&1 || rc=$?
check "missing file refused (exit 2)" [ "$rc" -eq 2 ]

# --- remove ---------------------------------------------------------------------------------
check "remove a: exit 0" site remove a
check "a.caddy gone" [ ! -e "$edge/sites/a.caddy" ]
check "a no longer answers" not_get a.localhost a2
check "t still answers" sh -c '[ "$(curl -sk -m 3 --resolve t.localhost:8443:127.0.0.1 https://t.localhost:8443/)" = t ]'
check "remove of absent site: exit 0" site remove zz

echo
if [ "$fails" -eq 0 ]; then echo "edge: all passed"; else echo "edge: $fails failed"; exit 1; fi
