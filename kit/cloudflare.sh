#!/bin/sh
# Cloudflare mode, for a server whose sites are all proxied by Cloudflare: only Cloudflare may
# open connections to the edge's ports 80 and 443, and the edge takes the visitor's address
# from CF-Connecting-IP when, and only when, the connection comes from Cloudflare.
# Opt-in per server; a server not behind Cloudflare never runs `enable`. Run as root:
#   cloudflare.sh enable    marker, refresh, release the lock, then systemctl enable --now
#                           server-kit-firewall.service (its apply takes the lock itself)
#   cloudflare.sh refresh   fetch Cloudflare's IPv4 ranges; on a good list write the list and the
#                           edge's trusted-proxy snippet (through edge-site.sh), then apply
#   cloudflare.sh apply     ipset server-kit-cf from the list, then the DOCKER-USER rules
#   cloudflare.sh disable   remove the marker, the unit's enablement, the rules, the set, the snippet
# refresh and apply do nothing (exit 0, logged) unless /etc/server-kit/cloudflare.enabled exists,
# so the monthly cron line and the boot unit are harmless on a server without Cloudflare.
#
# The rules, first in DOCKER-USER and tagged with comment server-kit-cf (only those are ever
# replaced or removed): RETURN for ESTABLISHED,RELATED; RETURN for tcp/udp from the set with an
# original destination port 80 or 443; DROP for tcp/udp to original port 80 or 443 arriving on
# the public interface. Docker publishes ports through DNAT, so by the time a packet reaches
# DOCKER-USER its port is the container's; --ctorigdstport matches the port the visitor used.
# IPv4 only: the edge publishes on IPv4 only. SSH (22) is never touched.
#
# Settings (environment): CF_IPS_URL (https://www.cloudflare.com/ips-v4), CF_IFACE (the
# interface of the default route). Test only: EDGE_SITE (the edge-site.sh to call), EDGE_DIR
# (passed on to edge-site.sh).
# Exit: 0 done or nothing to do, 1 refused or failed (current rules and files left as they
# were), 2 usage.
set -eu
umask 022
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export PATH

dir=$(cd "$(dirname "$0")" && pwd)
CF_IPS_URL=${CF_IPS_URL:-https://www.cloudflare.com/ips-v4}
EDGE_SITE=${EDGE_SITE:-$dir/edge-site.sh}
STATE=/etc/server-kit
LIST=$STATE/cloudflare-ips-v4.txt
MARKER=$STATE/cloudflare.enabled
LOCK=$STATE/.cloudflare.lock
UNIT=server-kit-firewall.service
SET=server-kit-cf
TAG=server-kit-cf
CHAIN=DOCKER-USER
MIN_RANGES=10

log() {
  echo "$*"
  logger -t server-kit-cloudflare -- "$*" 2>/dev/null || true
}
err() {
  echo "cloudflare: $*" >&2
  logger -t server-kit-cloudflare -p user.err -- "$*" 2>/dev/null || true
}
die() { err "$*"; exit 1; }
usage() { echo "usage: cloudflare.sh enable|refresh|apply|disable" >&2; exit 2; }

[ $# -eq 1 ] || usage
action=$1
case "$action" in enable|refresh|apply|disable) ;; *) usage ;; esac
[ "$(id -u)" -eq 0 ] || die "run as root"
[ -d "$STATE" ] || die "no $STATE (run setup.sh first)"

tmp=$(mktemp -d "${TMPDIR:-/tmp}/cloudflare.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
trap 'exit 130' INT TERM

# One run at a time (cron refresh, the boot unit, a person). edge-site.sh takes its own lock.
locked=0
if command -v flock >/dev/null 2>&1; then
  exec 9>> "$LOCK"
  n=0
  until flock -n 9; do
    [ "$n" -lt 120 ] || die "another cloudflare.sh holds the lock (waited 120s); nothing changed"
    sleep 1
    n=$((n + 1))
  done
  locked=1
fi
# unlock: let the next run in. enable calls it before it starts the unit, whose apply takes
# the lock itself: holding it there would make the two wait on each other.
unlock() {
  [ "$locked" -eq 1 ] || return 0
  flock -u 9
  exec 9>&-
  locked=0
}

# valid_list <file>: every line an IPv4 CIDR (a.b.c.d/n, 0-255, 0-32, no leading zeros) and at
# least MIN_RANGES lines.
valid_list() {
  [ -f "$1" ] || return 1
  awk -v min="$MIN_RANGES" '
    function octet(x) { return x ~ /^(0|[1-9][0-9]?|1[0-9][0-9]|2[0-4][0-9]|25[0-5])$/ }
    {
      n++
      if (split($0, c, "/") != 2 || c[2] !~ /^([0-9]|[12][0-9]|3[0-2])$/ || split(c[1], o, ".") != 4) { bad = 1; next }
      for (i = 1; i <= 4; i++) if (!octet(o[i])) bad = 1
    }
    END { exit (bad || n < min) }' "$1"
}

enabled() { [ -f "$MARKER" ]; }

# --- apply ----------------------------------------------------------------------------------
public_iface() {
  if [ -n "${CF_IFACE:-}" ]; then echo "$CF_IFACE"; return 0; fi
  ip route show default 2>/dev/null | awk '{ for (i = 1; i < NF; i++) if ($i == "dev") { print $(i + 1); exit } }'
}

# rules <iface>: the tagged rules, in order, as iptables arguments after the chain name.
rules() {
  c="-m comment --comment $TAG"
  echo "-m conntrack --ctstate RELATED,ESTABLISHED $c -j RETURN"
  for p in tcp udp; do for port in 80 443; do
    echo "-p $p -m set --match-set $SET src -m conntrack --ctorigdstport $port $c -j RETURN"
  done; done
  for p in tcp udp; do for port in 80 443; do
    echo "-i $1 -p $p -m conntrack --ctorigdstport $port $c -j DROP"
  done; done
}

# tagged_rules: the current tagged rules, as iptables -S prints them.
tagged_rules() {
  iptables -S "$CHAIN" | grep -E -- "--comment \"?$TAG\"?( |\$)" || true
}

cmd_apply() {
  if ! enabled; then
    log "Cloudflare mode is not enabled ($MARKER absent); apply does nothing"
    return 0
  fi
  valid_list "$LIST" || die "apply refused: $LIST is missing, empty or not a list of at least $MIN_RANGES IPv4 ranges; rules left as they are"
  iface=$(public_iface)
  [ -n "$iface" ] || die "apply refused: no default route to take the public interface from, and CF_IFACE is not set; rules left as they are"
  ip link show "$iface" >/dev/null 2>&1 || die "apply refused: interface $iface does not exist; rules left as they are"
  iptables -S "$CHAIN" >/dev/null 2>&1 || die "apply refused: no $CHAIN chain (is Docker running?); rules left as they are"

  # The set first, swapped in whole: the DROP rules never see it empty or missing.
  ipset destroy "$SET-new" >/dev/null 2>&1 || true
  {
    echo "create $SET-new hash:net family inet"
    while read -r r; do echo "add $SET-new $r"; done < "$LIST"
  } > "$tmp/ipset"
  ipset restore -exist < "$tmp/ipset" || { ipset destroy "$SET-new" >/dev/null 2>&1 || true; die "apply failed: could not build the new set; rules left as they are"; }
  if ipset list -n "$SET" >/dev/null 2>&1; then
    ipset swap "$SET-new" "$SET" || { ipset destroy "$SET-new" >/dev/null 2>&1 || true; die "apply failed: could not swap in the new set; rules left as they are"; }
    ipset destroy "$SET-new"
  else
    ipset rename "$SET-new" "$SET"
  fi

  # Then the rules, in one iptables-restore transaction: the old tagged rules out and the new
  # ones in at the top of the chain, with no moment in between.
  {
    echo "*filter"
    tagged_rules | sed 's/^-A /-D /'
    i=1
    rules "$iface" | while read -r r; do echo "-I $CHAIN $i $r"; i=$((i + 1)); done
    echo "COMMIT"
  } > "$tmp/rules"
  iptables-restore --noflush < "$tmp/rules" || die "apply failed: iptables-restore refused the rules; the previous rules are still in place"
  log "applied: $(wc -l < "$LIST" | tr -d ' ') Cloudflare ranges in set $SET, $CHAIN rules for ports 80 and 443 on $iface"
}

# --- refresh --------------------------------------------------------------------------------
cmd_refresh() {
  if ! enabled; then
    log "Cloudflare mode is not enabled ($MARKER absent); refresh does nothing"
    return 0
  fi
  curl -fsSL --proto '=https,file' --max-time 30 --max-filesize 65536 -o "$tmp/raw" "$CF_IPS_URL" 2>"$tmp/curl.log" \
    || die "refresh: could not fetch $CF_IPS_URL ($(tail -n 1 "$tmp/curl.log")); kept the current list"
  # Plain lines: no CR, no blank lines, a final newline.
  tr -d '\r' < "$tmp/raw" | awk 'NF' > "$tmp/list"
  valid_list "$tmp/list" \
    || die "refresh: $CF_IPS_URL did not return at least $MIN_RANGES lines that are all IPv4 ranges; kept the current list"

  {
    echo "# Written by cloudflare.sh from $LIST. Do not edit."
    echo "servers {"
    printf '\ttrusted_proxies static %s\n' "$(tr '\n' ' ' < "$tmp/list" | sed 's/ $//')"
    printf '\tclient_ip_headers CF-Connecting-IP\n'
    echo "}"
  } > "$tmp/cloudflare.caddy"
  # Validated with the whole edge config, written, reloaded, restored on a failed reload.
  sh "$EDGE_SITE" install-global cloudflare "$tmp/cloudflare.caddy" \
    || die "refresh: the edge did not take the new trusted-proxy snippet; kept the current list and rules"

  if [ -f "$LIST" ] && cmp -s "$tmp/list" "$LIST"; then
    # Touched, so watch.sh's 45-day age check measures the last good refresh, not the last change.
    touch "$LIST" || die "refresh: could not update the time of $LIST"
    log "refresh: Cloudflare's list unchanged ($(wc -l < "$LIST" | tr -d ' ') ranges)"
  else
    cp "$tmp/list" "$LIST.new"
    chmod 644 "$LIST.new"
    mv -f "$LIST.new" "$LIST"
    log "refresh: wrote $LIST ($(wc -l < "$LIST" | tr -d ' ') ranges)"
  fi
  cmd_apply
}

# --- enable / disable -----------------------------------------------------------------------
cmd_enable() {
  had_marker=0
  [ -f "$MARKER" ] && had_marker=1
  : > "$MARKER"
  if ! (cmd_refresh); then
    [ "$had_marker" -eq 1 ] || rm -f "$MARKER"
    die "enable: refresh failed; Cloudflare mode not enabled"
  fi
  # The rules are in place. Starting the unit runs cloudflare.sh apply, which takes the lock:
  # let go of it first, or apply waits for this run and this run waits for the unit.
  unlock
  systemctl enable --now "$UNIT" >/dev/null 2>&1 \
    || die "enable: systemctl enable --now $UNIT failed (is it installed? run setup.sh); the rules are applied but will not come back after a reboot"
  log "Cloudflare mode enabled: only Cloudflare reaches ports 80 and 443; $UNIT re-applies the rules after Docker starts"
}

cmd_disable() {
  failed=0
  rm -f "$MARKER"
  systemctl disable --now "$UNIT" >/dev/null 2>&1 || { err "disable: systemctl disable --now $UNIT failed"; failed=1; }
  if iptables -S "$CHAIN" >/dev/null 2>&1 && [ -n "$(tagged_rules)" ]; then
    { echo "*filter"; tagged_rules | sed 's/^-A /-D /'; echo "COMMIT"; } > "$tmp/rules"
    iptables-restore --noflush < "$tmp/rules" || { err "disable: could not remove the $TAG rules"; failed=1; }
  fi
  if ipset list -n "$SET" >/dev/null 2>&1; then
    ipset destroy "$SET" 2>/dev/null || { err "disable: could not destroy set $SET (still referenced?)"; failed=1; }
  fi
  sh "$EDGE_SITE" remove-global cloudflare || { err "disable: the trusted-proxy snippet was not removed (is the edge running?); rerun disable"; failed=1; }
  [ "$failed" -eq 0 ] || exit 1
  log "Cloudflare mode disabled: rules, set and snippet removed, $UNIT disabled"
}

case "$action" in
  enable) cmd_enable ;;
  refresh) cmd_refresh ;;
  apply) cmd_apply ;;
  disable) cmd_disable ;;
esac
