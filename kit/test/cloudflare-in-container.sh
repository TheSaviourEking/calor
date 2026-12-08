#!/bin/sh
# Runs inside the throwaway privileged ubuntu:26.04 started by kit/test/cloudflare.sh. Not for
# servers. Tests cloudflare.sh's firewall: ipset server-kit-cf and the DOCKER-USER rules.
#
# The container's own network namespace plays the server. It builds what Docker builds for a
# published port: a bridge "pub" (198.51.100.1/24, the public interface) with two clients in
# their own namespaces, "cf" (198.51.100.10, inside the "Cloudflare" list) and "out"
# (198.51.100.200, outside it); an "app" namespace (172.31.0.2) behind DNAT that changes the
# port as well (443 -> 8443, 80 -> 8000, 8080 -> 8080), so only --ctorigdstport can match; and
# FORWARD jumping to a DOCKER-USER chain created here. The edge step of refresh is a stub
# (EDGE_SITE); the real edge is tested in the dind part of kit/test/cloudflare.sh.
set -eu

[ -f /.dockerenv ] || { echo "refusing: run only inside the test container (kit/test/cloudflare.sh)" >&2; exit 1; }

export DEBIAN_FRONTEND=noninteractive
apt-get update -qq >/dev/null 2>&1
apt-get install -y -qq --no-install-recommends iptables ipset iproute2 socat curl ca-certificates >/dev/null 2>&1

fails=0
pass() { echo "PASS: $*"; }
fail() { echo "FAIL: $*"; fails=$((fails + 1)); }
check() { d=$1; shift; if "$@"; then pass "$d"; else fail "$d"; fi; }

cf() { sh /kit/cloudflare.sh "$@"; }
tagged() { iptables -S DOCKER-USER | grep -c -- '--comment server-kit-cf' || true; }
snap() { # snap <file>: everything apply or refresh may change
  {
    iptables -S DOCKER-USER
    ipset list server-kit-cf 2>&1 | sed -n '/^Members:/,$p' | sort
    cat /etc/server-kit/cloudflare-ips-v4.txt 2>&1
    cat /srv/edge/global.d/cloudflare.caddy 2>&1
  } > "$1" || true
}

# --- the "server" ---------------------------------------------------------------------------
mkdir -p /etc/server-kit /srv/edge/global.d /srv/edge/sites
chmod 700 /etc/server-kit
sysctl -qw net.ipv4.ip_forward=1
ip link add pub type bridge
ip addr add 198.51.100.1/24 dev pub
ip link set pub up
for c in cf:198.51.100.10 out:198.51.100.200; do
  n=${c%%:*}; a=${c#*:}
  ip netns add "$n"
  ip link add "v-$n" type veth peer name eth0 netns "$n"
  ip link set "v-$n" master pub up
  ip -n "$n" addr add "$a/24" dev eth0
  ip -n "$n" link set eth0 up
  ip -n "$n" link set lo up
  ip -n "$n" route add default via 198.51.100.1
done
ip netns add app
ip link add v-app type veth peer name eth0 netns app
ip addr add 172.31.0.1/24 dev v-app
ip link set v-app up
ip -n app addr add 172.31.0.2/24 dev eth0
ip -n app link set eth0 up
ip -n app link set lo up
ip -n app route add default via 172.31.0.1
for p in 8443:443 8000:80 8080:8080; do
  ip netns exec app socat "TCP-LISTEN:${p%%:*},fork,reuseaddr" "SYSTEM:echo app${p#*:}" >/dev/null 2>&1 &
done
ip netns exec app socat -u UDP-RECV:8443 OPEN:/tmp/udp.log,creat,append >/dev/null 2>&1 &
iptables -t nat -A PREROUTING -i pub -p tcp --dport 443 -j DNAT --to-destination 172.31.0.2:8443
iptables -t nat -A PREROUTING -i pub -p tcp --dport 80 -j DNAT --to-destination 172.31.0.2:8000
iptables -t nat -A PREROUTING -i pub -p tcp --dport 8080 -j DNAT --to-destination 172.31.0.2:8080
iptables -t nat -A PREROUTING -i pub -p udp --dport 443 -j DNAT --to-destination 172.31.0.2:8443
iptables -N DOCKER-USER
iptables -A FORWARD -j DOCKER-USER
# A rule someone else put in DOCKER-USER: cloudflare.sh must never touch it.
iptables -A DOCKER-USER -p tcp --dport 9999 -j RETURN
sleep 1

reach() { # reach <client> <port>: the client gets the app's answer through DNAT
  out=$(ip netns exec "$1" timeout 4 socat -T2 - "TCP:198.51.100.1:$2,connect-timeout=2" </dev/null 2>/dev/null || true)
  [ "$out" = "app$2" ]
}
blocked() { ! reach "$@"; }
udp_reaches() { # udp_reaches <client>
  m="udp-$1-$(date +%s%N)"
  echo "$m" | ip netns exec "$1" socat -u - UDP:198.51.100.1:443 2>/dev/null || true
  sleep 0.5
  grep -q "$m" /tmp/udp.log
}
udp_blocked() { ! udp_reaches "$@"; }

check "before: out reaches 443 (no firewall yet)" reach out 443

# --- "Cloudflare" lists and stubs -------------------------------------------------------------
list() { # list <file> <first range>: 10 lines, the first one given
  { echo "$2"; for i in 1 2 3 4 5 6 7 8 9; do echo "10.250.$i.0/24"; done; } > "$1"
}
list /tmp/ips-v4.txt 198.51.100.0/25
list /tmp/ips-v4-b.txt 198.51.100.0/26     # still holds cf (.10), a different set
printf '<!DOCTYPE html>\n<html><body>Just a moment...</body></html>\n' > /tmp/ips-html.txt
printf '198.51.100.0/25\n10.250.1.0/24\n10.250.2.0/24\n' > /tmp/ips-3.txt
{ cat /tmp/ips-v4.txt; echo 10.250.10.0/33; } > /tmp/ips-badmask.txt
{ cat /tmp/ips-v4.txt; echo 256.1.1.0/24; } > /tmp/ips-badoctet.txt
printf '198.51.100.0/25\r\n10.250.1.0/24\r\n10.250.2.0/24\r\n10.250.3.0/24\r\n10.250.4.0/24\r\n10.250.5.0/24\r\n10.250.6.0/24\r\n10.250.7.0/24\r\n10.250.8.0/24\r\n10.250.9.0/24' > /tmp/ips-crlf.txt

# edge-site.sh stand-in: writes or removes the snippet in global.d, or fails when STUB_FAIL=1.
cat > /tmp/edge-site-stub.sh <<'EOF'
#!/bin/sh
set -eu
echo "$*" >> /tmp/edge-site.calls
[ "${STUB_FAIL:-0}" != 1 ] || { echo "edge-site stub: failing on purpose" >&2; exit 1; }
case "$1" in
  install-global) cp "$3" "$EDGE_DIR/global.d/$2.caddy" ;;
  remove-global) rm -f "$EDGE_DIR/global.d/$2.caddy" ;;
  *) exit 2 ;;
esac
EOF
# systemctl stand-in (the container has no systemd): records its arguments and, like systemd,
# starting the unit (enable --now, start) runs its ExecStart, cloudflare.sh apply, waits for it
# and fails when it fails. A oneshot that is still waiting after 30 s counts as failed here, so
# an enable that holds the lock while the unit wants it fails in seconds, not after 120.
cat > /usr/local/sbin/systemctl <<'EOF'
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
chmod 755 /tmp/edge-site-stub.sh /usr/local/sbin/systemctl
export EDGE_SITE=/tmp/edge-site-stub.sh EDGE_DIR=/srv/edge CF_IFACE=pub
export CF_IPS_URL=file:///tmp/ips-v4.txt

echo "== not enabled: apply and refresh do nothing"
rc=0; cf apply > /tmp/out 2>&1 || rc=$?
check "apply without the marker: exit 0" [ "$rc" -eq 0 ]
check "apply without the marker: says so" grep -q 'not enabled' /tmp/out
rc=0; cf refresh > /tmp/out 2>&1 || rc=$?
check "refresh without the marker: exit 0" [ "$rc" -eq 0 ]
check "refresh without the marker: says so" grep -q 'not enabled' /tmp/out
check "no rules, no set, no list, no snippet" sh -c '[ "$(iptables -S DOCKER-USER | grep -c server-kit-cf)" -eq 0 ] && ! ipset list -n server-kit-cf >/dev/null 2>&1 && [ ! -e /etc/server-kit/cloudflare-ips-v4.txt ] && [ ! -e /srv/edge/global.d/cloudflare.caddy ]'
rc=0; cf bogus >/dev/null 2>&1 || rc=$?
check "unknown action: exit 2" [ "$rc" -eq 2 ]

echo "== enable"
rc=0; cf enable > /tmp/out 2>&1 || rc=$?
check "enable: exit 0" [ "$rc" -eq 0 ]
[ "$rc" -eq 0 ] || sed 's/^/  | /' /tmp/out
check "marker written" [ -f /etc/server-kit/cloudflare.enabled ]
check "list written as fetched" cmp -s /tmp/ips-v4.txt /etc/server-kit/cloudflare-ips-v4.txt
check "list mode 644 root" sh -c '[ "$(stat -c "%a %U" /etc/server-kit/cloudflare-ips-v4.txt)" = "644 root" ]'
expected_snippet="$(printf '# Written by cloudflare.sh from /etc/server-kit/cloudflare-ips-v4.txt. Do not edit.\nservers {\n\ttrusted_proxies static %s\n\tclient_ip_headers CF-Connecting-IP\n}' "$(tr '\n' ' ' < /tmp/ips-v4.txt | sed 's/ $//')")"
check "snippet exact (trusted_proxies static <ranges>, client_ip_headers CF-Connecting-IP)" \
  sh -c '[ "$(cat /srv/edge/global.d/cloudflare.caddy)" = "$0" ]' "$expected_snippet"
check "snippet installed through edge-site.sh install-global cloudflare" grep -q '^install-global cloudflare ' /tmp/edge-site.calls
check "unit enabled and started" grep -qx 'enable --now server-kit-firewall.service' /tmp/systemctl.calls
check "the unit's apply ran while enable waited, and got the lock (no deadlock)" grep -qx 'unit apply exit 0' /tmp/unit.log
check "set server-kit-cf holds the 10 ranges" sh -c '[ "$(ipset list server-kit-cf | sed -n "/^Members:/,\$p" | grep -c /)" -eq 10 ]'
check "9 tagged rules" [ "$(tagged)" -eq 9 ]
iptables -S DOCKER-USER | sed 's/^/  | /'
check "rule 1: RETURN for ESTABLISHED,RELATED" sh -c 'iptables -S DOCKER-USER | sed -n 2p | grep -q -- "--ctstate RELATED,ESTABLISHED .*-j RETURN"'
check "rules 2-5: RETURN from the set, tcp/udp, --ctorigdstport 80 and 443" sh -c '
  r=$(iptables -S DOCKER-USER | sed -n 3,6p)
  for p in tcp udp; do for port in 80 443; do
    printf "%s\n" "$r" | grep -q -- "-p $p -m set --match-set server-kit-cf src -m conntrack --ctorigdstport $port -m comment --comment server-kit-cf -j RETURN" || exit 1
  done; done'
check "rules 6-9: DROP on the public interface, tcp/udp, --ctorigdstport 80 and 443" sh -c '
  r=$(iptables -S DOCKER-USER | sed -n 7,10p)
  for p in tcp udp; do for port in 80 443; do
    printf "%s\n" "$r" | grep -q -- "-i pub -p $p -m conntrack --ctorigdstport $port -m comment --comment server-kit-cf -j DROP" || exit 1
  done; done'
check "the other DOCKER-USER rule is kept, after ours" sh -c 'iptables -S DOCKER-USER | sed -n 11p | grep -q -- "--dport 9999 -j RETURN"'
check "SSH (22) is not mentioned" sh -c '! iptables -S | grep -Eq -- "(port|ports) 22( |$)"'

echo "== reachability"
check "cf (inside the list) reaches 443" reach cf 443
check "cf reaches 80" reach cf 80
check "out (outside the list) does not reach 443" blocked out 443
check "out does not reach 80" blocked out 80
check "out still reaches 8080 (other ports untouched)" reach out 8080
check "udp 443 from cf arrives" udp_reaches cf
check "udp 443 from out does not arrive" udp_blocked out

echo "== apply is idempotent"
snap /tmp/s1
check "apply again: exit 0" cf apply
check "apply again: rule count unchanged (9)" [ "$(tagged)" -eq 9 ]
snap /tmp/s2
check "apply again: rules and set identical" cmp -s /tmp/s1 /tmp/s2
check "refresh again (same list): exit 0" cf refresh
check "refresh again: rule count unchanged (9)" [ "$(tagged)" -eq 9 ]
snap /tmp/s2
check "refresh again: everything identical" cmp -s /tmp/s1 /tmp/s2
touch -d '60 days ago' /etc/server-kit/cloudflare-ips-v4.txt
check "list aged 60 days: older than 45 days" [ -n "$(find /etc/server-kit/cloudflare-ips-v4.txt -mmin +$((45 * 24 * 60)))" ]
check "refresh with an unchanged list: exit 0" cf refresh
check "refresh with an unchanged list: the file is touched (watch's 45-day check clears)" [ -z "$(find /etc/server-kit/cloudflare-ips-v4.txt -mmin +60)" ]

echo "== the set is swapped in, never empty: cf keeps reaching 443 during 20 changes"
(
  i=0; f=0
  while [ ! -e /tmp/stop ]; do reach cf 443 || f=$((f + 1)); i=$((i + 1)); done
  echo "$i $f" > /tmp/loop.result
) &
loop=$!
j=0
while [ $j -lt 10 ]; do
  CF_IPS_URL=file:///tmp/ips-v4-b.txt cf refresh >/dev/null 2>&1 || echo "  refresh b failed"
  cf refresh >/dev/null 2>&1 || echo "  refresh failed"
  j=$((j + 1))
done
touch /tmp/stop; wait "$loop"; rm -f /tmp/stop
read -r tries failures < /tmp/loop.result
check "no failed connection in $tries tries during 20 refreshes" [ "$failures" -eq 0 ]
check "no temp set left" sh -c '[ "$(ipset list -n | grep -c server-kit-cf)" -eq 1 ]'
check "still 9 tagged rules" [ "$(tagged)" -eq 9 ]

echo "== refresh refuses a bad list and changes nothing (Step 2)"
snap /tmp/s1
for bad in html 3 badmask badoctet missing; do
  rc=0; CF_IPS_URL="file:///tmp/ips-$bad.txt" cf refresh > /tmp/out 2>&1 || rc=$?
  check "refresh with $bad: exit 1" [ "$rc" -eq 1 ]
  snap /tmp/s2
  check "refresh with $bad: list, snippet, set and rules unchanged" cmp -s /tmp/s1 /tmp/s2
done
check "still blocks out after the refusals" blocked out 443
check "still lets cf in after the refusals" reach cf 443

rc=0; STUB_FAIL=1 CF_IPS_URL=file:///tmp/ips-v4-b.txt cf refresh > /tmp/out 2>&1 || rc=$?
check "refresh when the edge refuses the snippet: exit 1" [ "$rc" -eq 1 ]
snap /tmp/s2
check "refresh when the edge refuses the snippet: list, set and rules unchanged" cmp -s /tmp/s1 /tmp/s2

rc=0; CF_IPS_URL=file:///tmp/ips-crlf.txt cf refresh > /tmp/out 2>&1 || rc=$?
check "refresh with CRLF line ends and no final newline: accepted" [ "$rc" -eq 0 ]
check "CRLF list stored as plain lines" cmp -s /tmp/ips-v4.txt /etc/server-kit/cloudflare-ips-v4.txt

echo "== apply refuses without a usable list, changing nothing"
snap /tmp/s1
mv /etc/server-kit/cloudflare-ips-v4.txt /tmp/list.saved
rc=0; cf apply > /tmp/out 2>&1 || rc=$?
check "apply with no list: exit 1" [ "$rc" -eq 1 ]
: > /etc/server-kit/cloudflare-ips-v4.txt
rc2=0; cf apply > /tmp/out 2>&1 || rc2=$?
check "apply with an empty list: exit 1" [ "$rc2" -eq 1 ]
mv /tmp/list.saved /etc/server-kit/cloudflare-ips-v4.txt
snap /tmp/s2
check "rules and set unchanged after the refusals" cmp -s /tmp/s1 /tmp/s2

echo "== CF_IFACE defaults to the default route's interface"
rc=0; env -u CF_IFACE sh /kit/cloudflare.sh apply > /tmp/out 2>&1 || rc=$?
dev=$(ip route show default | awk '{ for (i = 1; i < NF; i++) if ($i == "dev") { print $(i + 1); exit } }')
check "apply without CF_IFACE: exit 0" [ "$rc" -eq 0 ]
check "DROP rules on the default route's interface ($dev)" sh -c '[ "$(iptables -S DOCKER-USER | grep -c -- "-i $0 .*server-kit-cf -j DROP")" -eq 4 ]' "$dev"
check "still 9 tagged rules" [ "$(tagged)" -eq 9 ]
cf apply >/dev/null
snap /tmp/s1
gw=$(ip route show default)
# shellcheck disable=SC2086
ip route del $gw
rc=0; env -u CF_IFACE sh /kit/cloudflare.sh apply > /tmp/out 2>&1 || rc=$?
# shellcheck disable=SC2086
ip route add $gw
check "no default route and no CF_IFACE: exit 1" [ "$rc" -eq 1 ]
snap /tmp/s2
check "no default route: rules unchanged" cmp -s /tmp/s1 /tmp/s2

echo "== Docker rebuilt its chains: apply puts the rules back"
iptables -F DOCKER-USER
check "flushed: out reaches 443" reach out 443
check "apply after the flush: exit 0" cf apply
check "out blocked again" blocked out 443
check "cf reaches again" reach cf 443
iptables -A DOCKER-USER -p tcp --dport 9999 -j RETURN

iptables -D FORWARD -j DOCKER-USER
iptables -F DOCKER-USER
iptables -X DOCKER-USER
rc=0; cf apply > /tmp/out 2>&1 || rc=$?
check "no DOCKER-USER chain (Docker not running): exit 1" [ "$rc" -eq 1 ]
iptables -N DOCKER-USER
iptables -I FORWARD 1 -j DOCKER-USER
iptables -A DOCKER-USER -p tcp --dport 9999 -j RETURN
cf apply >/dev/null

echo "== logs go to logger -t server-kit-cloudflare"
check "cloudflare.sh logs with tag server-kit-cloudflare" grep -q 'logger -t server-kit-cloudflare' /kit/cloudflare.sh

echo "== disable"
: > /tmp/systemctl.calls
rc=0; cf disable > /tmp/out 2>&1 || rc=$?
check "disable: exit 0" [ "$rc" -eq 0 ]
[ "$rc" -eq 0 ] || sed 's/^/  | /' /tmp/out
check "no tagged rules left" [ "$(tagged)" -eq 0 ]
check "the other rule is kept" sh -c 'iptables -S DOCKER-USER | grep -q -- "--dport 9999 -j RETURN"'
check "set destroyed" sh -c '! ipset list -n server-kit-cf >/dev/null 2>&1'
check "marker removed" [ ! -e /etc/server-kit/cloudflare.enabled ]
check "snippet removed through edge-site.sh remove-global cloudflare" sh -c 'grep -qx "remove-global cloudflare" /tmp/edge-site.calls && [ ! -e /srv/edge/global.d/cloudflare.caddy ]'
check "unit disabled and stopped" grep -qx 'disable --now server-kit-firewall.service' /tmp/systemctl.calls
check "out reaches 443 again" reach out 443
rc=0; cf apply > /tmp/out 2>&1 || rc=$?
check "apply after disable: exit 0, does nothing" sh -c '[ "$0" -eq 0 ] && [ "$(iptables -S DOCKER-USER | grep -c server-kit-cf)" -eq 0 ]' "$rc"
check "disable again: exit 0" cf disable

echo "== enable refuses a bad list and stays disabled"
rc=0; CF_IPS_URL=file:///tmp/ips-html.txt cf enable > /tmp/out 2>&1 || rc=$?
check "enable with a bad list: exit 1" [ "$rc" -eq 1 ]
check "enable with a bad list: no marker, no rules" sh -c '[ ! -e /etc/server-kit/cloudflare.enabled ] && [ "$(iptables -S DOCKER-USER | grep -c server-kit-cf)" -eq 0 ]'

echo "== files"
check "cron: monthly refresh as root" grep -qx '17 5 1 \* \* root /usr/local/lib/server-kit/cloudflare.sh refresh >/dev/null 2>&1' /kit/cron
u=/kit/server-kit-firewall.service
check "unit: oneshot, RemainAfterExit, apply, after and part of docker" sh -c '
  grep -qx "Type=oneshot" "$0" && grep -qx "RemainAfterExit=yes" "$0" &&
  grep -qx "ExecStart=/usr/local/lib/server-kit/cloudflare.sh apply" "$0" &&
  grep -qx "After=docker.service" "$0" && grep -qx "PartOf=docker.service" "$0" &&
  grep -q "^WantedBy=multi-user.target" "$0"' "$u"
check "cloudflare.sh is executable in the kit" [ -x /kit/cloudflare.sh ]

echo
if [ "$fails" -eq 0 ]; then echo "cloudflare firewall: all passed"; else echo "cloudflare firewall: $fails failed"; exit 1; fi
