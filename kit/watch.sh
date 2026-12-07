#!/bin/sh
# Every 5 minutes (cron, root): checks the server and pings healthchecks.io. All checks pass:
# a ping to $HC_PING_URL. Any fails: a ping to $HC_PING_URL/fail whose body lists the failed
# check names, one per line, nothing else. If pings stop, healthchecks.io raises the alarm
# itself (that covers a dead server, dead cron and a broken config).
#
# Checks:
#   /etc/server-kit/watch.conf   (data, never sourced; blank lines and # comments allowed)
#       url <name> <https url> [status]   GET, 10 s, must answer <status> (default 200).
#                                         Redirects are never followed: a 3xx is the answer
#       backup <name> <max hours>         /var/lib/server-kit/backup-<name>.ok newer than that
#     A broken watch.conf fails a check named "watch-conf".
#   disk               "/" under 85% used
#   edge               a running container of compose project "edge", service "caddy"
#   Cloudflare mode (only when /etc/server-kit/cloudflare.enabled exists):
#   cloudflare-firewall  server-kit-firewall.service is active and not failed
#   cloudflare-ranges    /etc/server-kit/cloudflare-ips-v4.txt is not older than 45 days
# /etc/server-kit/watch.env (data, never sourced, mode 600) holds only HC_PING_URL=https://...
# The ping URL is a secret (whoever holds it can fake health): never printed, never logged,
# passed to curl on stdin so it is not in `ps`.
# Logs: logger -t server-kit-watch (failed check names and ping failures, never a URL).
# Exit: 0 all passed and pinged, 1 a check failed or a ping failed, 2 unusable watch.env.
#
# Test-only switches, honoured only when SERVER_KIT_TEST_WATCH=1 and the script was not started
# through sudo: SERVER_KIT_TEST_CONF_DIR (for /etc/server-kit), SERVER_KIT_TEST_STATE_DIR (for
# /var/lib/server-kit), SERVER_KIT_TEST_DISK_PATH (for /), SERVER_KIT_TEST_DISK_MAX (for 85)
# and SERVER_KIT_TEST_PATH (put in front of PATH, to stub curl, docker, systemctl, logger).
set -eu

PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
IFS=$(printf ' \t\nx'); IFS=${IFS%x}
umask 077

CONF_DIR=/etc/server-kit
STATE_DIR=/var/lib/server-kit
DISK_PATH=/
DISK_MAX=85
if [ "${SERVER_KIT_TEST_WATCH:-}" = 1 ] && [ -z "${SUDO_UID:-}${SUDO_USER:-}${SUDO_COMMAND:-}" ]; then
  CONF_DIR=${SERVER_KIT_TEST_CONF_DIR:-$CONF_DIR}
  STATE_DIR=${SERVER_KIT_TEST_STATE_DIR:-$STATE_DIR}
  DISK_PATH=${SERVER_KIT_TEST_DISK_PATH:-$DISK_PATH}
  DISK_MAX=${SERVER_KIT_TEST_DISK_MAX:-$DISK_MAX}
  [ -z "${SERVER_KIT_TEST_PATH:-}" ] || PATH=$SERVER_KIT_TEST_PATH:$PATH
fi
export PATH
unset DOCKER_HOST DOCKER_CONTEXT DOCKER_CONFIG DOCKER_TLS_VERIFY DOCKER_CERT_PATH 2>/dev/null || true

log() { logger -t server-kit-watch -- "$*" 2>/dev/null || true; }

# --- the ping URL -------------------------------------------------------------------------------
env_file=$CONF_DIR/watch.env
HC_PING_URL=
if [ ! -f "$env_file" ] || [ -L "$env_file" ]; then
  log "watch.env is missing or not a regular file; nothing pinged"
  exit 2
fi
n=0
while IFS= read -r line || [ -n "$line" ]; do
  case $line in
    '' | '#'*) continue ;;
    HC_PING_URL=*)
      n=$((n + 1))
      HC_PING_URL=${line#HC_PING_URL=}
      ;;
    *)
      log "watch.env holds a line that is not HC_PING_URL=...; nothing pinged"
      exit 2
      ;;
  esac
done < "$env_file"
[ "$n" -eq 1 ] || { log "watch.env must hold HC_PING_URL exactly once; nothing pinged"; exit 2; }
case $HC_PING_URL in
  https://* ) ;;
  *) log "HC_PING_URL must start with https://; nothing pinged"; exit 2 ;;
esac
case $HC_PING_URL in
  *[!A-Za-z0-9/._~:@%+=?\&-]*) log "HC_PING_URL holds an unexpected character; nothing pinged"; exit 2 ;;
esac
HC_PING_URL=${HC_PING_URL%/}

# --- checks -------------------------------------------------------------------------------------
failed=
# fail_check <name>: adds the name once.
fail_check() {
  case "
$failed" in *"
$1
"*) return 0 ;; esac
  failed="$failed$1
"
}

valid_name() {
  case $1 in
    '' | -* | *[!a-z0-9-]*) return 1 ;;
  esac
  return 0
}
is_number() {
  case $1 in
    '' | *[!0-9]*) return 1 ;;
  esac
  [ "${#1}" -le 6 ]
}
# older_than_min <file> <minutes>: true when the file is missing or older than that.
older_than_min() {
  [ -f "$1" ] || return 0
  [ -n "$(find "$1" -mmin "+$2" 2>/dev/null)" ]
}

conf=$CONF_DIR/watch.conf
if [ ! -f "$conf" ]; then
  fail_check watch-conf
else
  n_checks=0
  while IFS= read -r line || [ -n "$line" ]; do
    set -f
    # shellcheck disable=SC2086 # split on purpose; globbing is off
    set -- $line
    set +f
    [ $# -gt 0 ] || continue
    case $1 in '#'*) continue ;; esac
    case $1 in
      url)
        n_checks=$((n_checks + 1))
        if [ $# -lt 3 ] || [ $# -gt 4 ] || ! valid_name "$2"; then fail_check watch-conf; continue; fi
        case $3 in
          https://*[!A-Za-z0-9/._~:@%+=?\&#-]* | https://) fail_check watch-conf; continue ;;
          https://*) ;;
          *) fail_check watch-conf; continue ;;
        esac
        want=${4:-200}
        case $want in [1-5][0-9][0-9]) ;; *) fail_check watch-conf; continue ;; esac
        code=$(curl -fsS -o /dev/null -m 10 -w '%{http_code}' -- "$3" 2>/dev/null) || true
        [ "$code" = "$want" ] || fail_check "$2"
        ;;
      backup)
        n_checks=$((n_checks + 1))
        if [ $# -ne 3 ] || ! valid_name "$2" || ! is_number "$3" || [ "$3" -eq 0 ]; then
          fail_check watch-conf; continue
        fi
        if older_than_min "$STATE_DIR/backup-$2.ok" $(($3 * 60)); then fail_check "$2"; fi
        ;;
      *) fail_check watch-conf ;;
    esac
  done < "$conf"
  # A truncated or empty file would pass with nothing but disk and edge watched.
  [ "$n_checks" -gt 0 ] || fail_check watch-conf
fi

# Disk: "/" under 85% used.
used=$(df -P "$DISK_PATH" 2>/dev/null | awk 'NR == 2 { sub(/%/, "", $5); print $5 }') || used=
if ! is_number "$used" || [ "$used" -ge "$DISK_MAX" ]; then fail_check disk; fi

# Edge: a running caddy container of compose project edge.
edge=$(docker ps -q --filter label=com.docker.compose.project=edge \
  --filter label=com.docker.compose.service=caddy --filter status=running 2>/dev/null) || edge=
[ -n "$edge" ] || fail_check edge

# Cloudflare mode.
if [ -e "$CONF_DIR/cloudflare.enabled" ]; then
  if systemctl is-failed --quiet server-kit-firewall 2>/dev/null \
    || ! systemctl is-active --quiet server-kit-firewall 2>/dev/null; then
    fail_check cloudflare-firewall
  fi
  if older_than_min "$CONF_DIR/cloudflare-ips-v4.txt" $((45 * 24 * 60)); then
    fail_check cloudflare-ranges
  fi
fi

# --- ping ---------------------------------------------------------------------------------------
# The URL goes to curl on stdin (-K -), so it is never in a command line.
if [ -z "$failed" ]; then
  if printf 'url = "%s"\n' "$HC_PING_URL" | curl -fsS -o /dev/null -m 10 -K - 2>/dev/null; then
    exit 0
  fi
  log "the success ping failed"
  exit 1
fi
names=$(printf '%s' "$failed" | tr '\n' ' ')
log "failed: ${names% }"
if printf 'url = "%s/fail"\n' "$HC_PING_URL" \
  | curl -fsS -o /dev/null -m 10 -K - --data-raw "$failed" 2>/dev/null; then
  :
else
  log "the failure ping failed"
fi
exit 1
