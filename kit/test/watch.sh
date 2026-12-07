#!/bin/sh
# watch.sh test. Runs kit/watch.sh against a local HTTPS listener (python3, self-signed) that
# stands in for both the checked sites and healthchecks.io, and records every request's method,
# path and body. curl, docker, systemctl and logger are stubs put in front of PATH through the
# test-only switches. Everything lives in one temp dir, removed on exit.
#   sh kit/test/watch.sh
set -eu

kit=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/kittest-watch.XXXXXX")
srv_pid=
finish() {
  [ -z "$srv_pid" ] || kill "$srv_pid" 2>/dev/null || true
  rm -rf "$tmp"
}
trap finish EXIT
trap 'exit 130' INT TERM

fails=0
pass() { echo "PASS: $*"; }
fail() { echo "FAIL: $*"; fails=$((fails + 1)); }
check() { d=$1; shift; if "$@"; then pass "$d"; else fail "$d"; fi; }

real_curl=$(command -v curl)
for need in openssl python3; do
  command -v "$need" >/dev/null || { echo "needs $need" >&2; exit 1; }
done

mkdir -p "$tmp/bin" "$tmp/conf" "$tmp/state" "$tmp/stub"
# --- stubs ----------------------------------------------------------------------------------
cat > "$tmp/bin/curl" <<STUB
#!/bin/sh
exec "$real_curl" --insecure "\$@"
STUB
cat > "$tmp/bin/docker" <<STUB
#!/bin/sh
[ -e "$tmp/stub/edge-down" ] || echo abc123def456
STUB
cat > "$tmp/bin/systemctl" <<STUB
#!/bin/sh
# systemctl is-failed|is-active --quiet <unit>
case "\$1" in
  is-failed) [ -e "$tmp/stub/fw-failed" ] ;;
  is-active) [ ! -e "$tmp/stub/fw-inactive" ] ;;
  *) exit 1 ;;
esac
STUB
cat > "$tmp/bin/logger" <<STUB
#!/bin/sh
echo "\$*" >> "$tmp/stub/log"
STUB
cat > "$tmp/bin/df" <<STUB
#!/bin/sh
# df -P <path>: the used percentage comes from a file (default 40)
printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/x 100 1 99 %s%% /\n' "\$(cat "$tmp/stub/used" 2>/dev/null || echo 40)"
STUB
chmod +x "$tmp/bin/"*

# --- listener -------------------------------------------------------------------------------
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$tmp/key.pem" -out "$tmp/cert.pem" \
  -subj /CN=localhost -days 1 >/dev/null 2>&1
cat > "$tmp/listener.py" <<'PY'
import http.server, ssl, sys
tmp = sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    def reply(self):
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n).decode() if n else ""
        with open(tmp + "/requests", "a") as f:
            f.write("%s %s\n%s--\n" % (self.command, self.path, body))
        p = self.path
        if p.startswith("/bad") or p.startswith("/pingfail"):
            code = 500
        elif p.startswith("/redir"):
            code = 301
        elif p.startswith("/missing"):
            code = 404
        else:
            code = 200
        self.send_response(code)
        if code == 301:
            self.send_header("Location", "/good")
        self.send_header("Content-Length", "0")
        self.end_headers()
    do_GET = do_POST = reply
    def log_message(self, *a): pass
s = http.server.HTTPServer(("127.0.0.1", 0), H)
c = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
c.load_cert_chain(tmp + "/cert.pem", tmp + "/key.pem")
s.socket = c.wrap_socket(s.socket, server_side=True)
open(tmp + "/port", "w").write(str(s.server_address[1]))
s.serve_forever()
PY
: > "$tmp/requests"
python3 -I "$tmp/listener.py" "$tmp" &
srv_pid=$!
i=0
while [ ! -s "$tmp/port" ]; do
  i=$((i + 1)); [ $i -lt 100 ] || { echo "listener did not start" >&2; exit 1; }
  sleep 0.1
done
port=$(cat "$tmp/port")
base=https://127.0.0.1:$port
secret=s3cr3t-ping-token

# --- helpers --------------------------------------------------------------------------------
reset() {
  rm -rf "$tmp/stub/used" "$tmp/stub/edge-down" "$tmp/stub/fw-failed" "$tmp/stub/fw-inactive" "$tmp/stub/log" \
    "$tmp/state/"* "$tmp/conf/"*
  : > "$tmp/requests"
  printf 'HC_PING_URL=%s/ping/%s\n' "$base" "$secret" > "$tmp/conf/watch.env"
  chmod 600 "$tmp/conf/watch.env"
  touch "$tmp/state/backup-calor.ok"
}
conf() { printf '%s\n' "$@" > "$tmp/conf/watch.conf"; }
# run [VAR=value ...]: runs watch.sh; output in $tmp/out, status in $rc
run() {
  rc=0
  env -i PATH=/usr/bin:/bin SERVER_KIT_TEST_WATCH=1 SERVER_KIT_TEST_CONF_DIR="$tmp/conf" \
    SERVER_KIT_TEST_STATE_DIR="$tmp/state" SERVER_KIT_TEST_DISK_PATH="$tmp" \
    SERVER_KIT_TEST_PATH="$tmp/bin" "$@" sh "$kit/watch.sh" > "$tmp/out" 2>&1 || rc=$?
}
# fail_body: the body of the last POST the listener saw
fail_body() { awk '/^POST/ { f = 1; b = ""; next } /^--$/ { f = 0; next } f { b = b $0 "\n" } END { printf "%s", b }' "$tmp/requests"; }
body_is() { [ "$(fail_body)" = "$1" ]; }
no_secret() { ! grep -rq "$secret" "$tmp/out" "$tmp/stub" 2>/dev/null; }
asked() { grep -q "$1" "$tmp/requests"; }

echo "== all good: success ping, no /fail"
reset
conf "# comment" "url web $base/good" "url chat $base/good 200" "backup calor 26"
run
check "exit 0" [ "$rc" -eq 0 ]
check "pinged the success path" grep -q "^GET /ping/$secret\$" "$tmp/requests"
check "no /fail ping" sh -c "! grep -q /fail '$tmp/requests'"
check "no output" [ ! -s "$tmp/out" ]
check "secret not in output or logs" no_secret

echo "== one bad url: /fail names only the bad one"
reset
conf "url web $base/good" "url chat $base/bad" "backup calor 26"
run
check "exit 1" [ "$rc" -eq 1 ]
check "POST to /fail" grep -q "^POST /ping/$secret/fail\$" "$tmp/requests"
check "body is exactly the failed name" body_is "chat"
check "log names it" grep -q "failed: chat" "$tmp/stub/log"
check "secret not in output or logs" no_secret

echo "== stale or missing backup .ok"
reset
conf "backup calor 26"
touch -t 202001010000 "$tmp/state/backup-calor.ok"
run
check "stale: fails naming the backup" body_is "calor"
reset
conf "backup calor 26"
rm "$tmp/state/backup-calor.ok"
run
check "missing: exit 1" [ "$rc" -eq 1 ]
check "missing: names calor" body_is "calor"

echo "== expected status; redirects are not followed"
reset
conf "url a $base/redir 301" "url b $base/missing 404" "url c $base/redir"
run
check "301 and 404 expected pass, a 301 where 200 is expected fails" body_is "c"
check "redirect target never fetched" sh -c "! grep -q '^GET /good' '$tmp/requests'"

echo "== disk and edge"
reset
conf "url web $base/good"
echo 84 > "$tmp/stub/used"; run
check "84% used passes" [ "$rc" -eq 0 ]
echo 85 > "$tmp/stub/used"; : > "$tmp/requests"; run
check "85% used fails" body_is "disk"
echo 40 > "$tmp/stub/used"; : > "$tmp/requests"; run SERVER_KIT_TEST_DISK_MAX=30
check "the limit is overridable in tests" body_is "disk"
reset
conf "url web $base/good"
touch "$tmp/stub/edge-down"
run
check "edge not running fails" body_is "edge"

echo "== Cloudflare checks (only with the marker)"
reset
conf "url web $base/good"
touch "$tmp/stub/fw-failed" "$tmp/stub/fw-inactive"
run
check "no marker: firewall state ignored" [ "$rc" -eq 0 ]
touch "$tmp/conf/cloudflare.enabled" "$tmp/conf/cloudflare-ips-v4.txt"
rm -f "$tmp/stub/fw-failed" "$tmp/stub/fw-inactive"
: > "$tmp/requests"; run
check "marker, active unit, fresh list: passes" [ "$rc" -eq 0 ]
touch "$tmp/stub/fw-failed"
: > "$tmp/requests"; run
check "failed unit: cloudflare-firewall" body_is "cloudflare-firewall"
rm "$tmp/stub/fw-failed"; touch "$tmp/stub/fw-inactive"
: > "$tmp/requests"; run
check "inactive unit: cloudflare-firewall" body_is "cloudflare-firewall"
rm "$tmp/stub/fw-inactive"
touch -t 202001010000 "$tmp/conf/cloudflare-ips-v4.txt"
: > "$tmp/requests"; run
check "old ranges: cloudflare-ranges" body_is "cloudflare-ranges"
rm "$tmp/conf/cloudflare-ips-v4.txt"
: > "$tmp/requests"; run
check "missing ranges: cloudflare-ranges" body_is "cloudflare-ranges"

echo "== bad watch.conf fails a check, never passes silently"
reset
conf "url web http://insecure.example/x" "frobnicate x"
run
check "watch-conf failed" body_is "watch-conf"
reset
run
check "missing watch.conf fails" body_is "watch-conf"
reset
conf
run
check "an empty watch.conf (no url, no backup) fails" body_is "watch-conf"
reset
conf "# only a comment"
run
check "a watch.conf of only comments fails" body_is "watch-conf"

echo "== watch.env is data: extra key, injection, wrong shape"
# shellcheck disable=SC2016 # the dollar signs are the point: they must never run
for bad in 'EXTRA=1' '$(touch '"$tmp"'/pwned)' 'HC_PING_URL=http://x.example/y' 'HC_PING_URL=https://x.example/y;touch '"$tmp"'/pwned' 'HC_PING_URL=https://x.example/$(id)'; do
  reset
  conf "url web $base/good"
  case $bad in
    HC_PING_URL=*) printf '%s\n' "$bad" > "$tmp/conf/watch.env" ;;
    *) printf 'HC_PING_URL=%s/ping/%s\n%s\n' "$base" "$secret" "$bad" > "$tmp/conf/watch.env" ;;
  esac
  run
  check "refused: $bad" [ "$rc" -eq 2 ]
  check "  nothing pinged, nothing run" sh -c "[ ! -s '$tmp/requests' ] && [ ! -e '$tmp/pwned' ]"
done
reset
conf "url web $base/good"
printf 'HC_PING_URL=%s/ping/a\nHC_PING_URL=%s/ping/b\n' "$base" "$base" > "$tmp/conf/watch.env"
run
check "repeated key refused" [ "$rc" -eq 2 ]
reset
conf "url web $base/good"
rm "$tmp/conf/watch.env"
run
check "missing watch.env: exit 2" [ "$rc" -eq 2 ]

echo "== a failing ping gives a non-zero exit, and is logged without the URL"
reset
conf "url web $base/good"
printf 'HC_PING_URL=%s/pingfail/%s\n' "$base" "$secret" > "$tmp/conf/watch.env"
run
check "success ping failing: exit 1" [ "$rc" -eq 1 ]
check "logged" grep -q "success ping failed" "$tmp/stub/log"
check "secret not in output or logs" no_secret
conf "url web $base/bad"
run
check "failure ping failing: exit 1" [ "$rc" -eq 1 ]
check "secret not in output or logs" no_secret
reset
conf "url web $base/good"
printf 'HC_PING_URL=https://127.0.0.1:1/%s\n' "$secret" > "$tmp/conf/watch.env"
run
check "unreachable ping URL: exit 1" [ "$rc" -eq 1 ]
check "secret not in output or logs" no_secret

echo "== test switches are ignored without SERVER_KIT_TEST_WATCH"
reset
rc=0
env -i PATH=/usr/bin:/bin SERVER_KIT_TEST_CONF_DIR="$tmp/conf" SERVER_KIT_TEST_PATH="$tmp/bin" \
  sh "$kit/watch.sh" > "$tmp/out" 2>&1 || rc=$?
check "uses the real /etc/server-kit (no watch.env here: exit 2)" [ "$rc" -eq 2 ]

echo
if [ "$fails" -eq 0 ]; then echo "all passed"; else echo "$fails FAILED"; exit 1; fi
