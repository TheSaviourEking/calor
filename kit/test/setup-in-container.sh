#!/bin/sh
# Runs inside the throwaway container started by kit/test/setup.sh. Not for servers.
set -eu

[ -f /.dockerenv ] || { echo "refusing: run only inside the test container (kit/test/setup.sh)" >&2; exit 1; }

export SETUP_TEST_IN_CONTAINER=1
export DEBIAN_FRONTEND=noninteractive
app=kittest
key='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKittestKittestKittestKittestKittestKittest0 kittest'
dkey='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDeployDeployDeployDeployDeployDeployDep0 deploy'

fails=0
pass() { echo "PASS: $*"; }
fail() { echo "FAIL: $*"; fails=$((fails + 1)); }
check() { d=$1; shift; if "$@"; then pass "$d"; else fail "$d"; fi; }

same() { # same <file> <printf-format> : file content is exactly the formatted bytes
  # shellcheck disable=SC2059
  [ -f "$1" ] && printf "$2" | cmp -s - "$1"
}
mode() { [ "$(stat -c '%a %U' "$1")" = "$2" ]; }

run_setup() { # run_setup <root> <outfile> : exit status of setup.sh
  if [ -n "$1" ]; then SETUP_ROOT=$1 sh /kit/setup.sh "$app" > "$2" 2>&1; else sh /kit/setup.sh "$app" > "$2" 2>&1; fi
}
expect_nothing_changed() { # <root> <label>
  rc=0; run_setup "$1" /tmp/out.rerun || rc=$?
  if [ "$rc" -eq 0 ] && [ "$(tail -n 1 /tmp/out.rerun)" = "nothing changed" ] && ! grep -Eq '^(installed|created|set|updated|added|wrote|started|restarted|reloaded)' /tmp/out.rerun; then
    pass "$2: rerun prints nothing changed"
  else
    fail "$2: rerun prints nothing changed (rc $rc)"; sed 's/^/  | /' /tmp/out.rerun
  fi
}

check_files() { # check_files <root> <label>
  R=$1; l=$2
  arch=$(dpkg --print-architecture)
  check "$l: docker.list exact" same "$R/etc/apt/sources.list.d/docker.list" \
    "deb [arch=$arch signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu resolute stable\n"
  check "$l: docker.asc mode 644 root" mode "$R/etc/apt/keyrings/docker.asc" "644 root"
  fpr=$(GNUPGHOME=$(mktemp -d) gpg --batch --with-colons --show-keys "$R/etc/apt/keyrings/docker.asc" 2>/dev/null | awk -F: '$1=="fpr"{print $10; exit}')
  check "$l: docker.asc fingerprint" [ "$fpr" = 9DC858229FC7DD38854AE2D88D81803C0EBFCD88 ]
  check "$l: sysctl file exact" same "$R/etc/sysctl.d/90-server-kit.conf" 'vm.swappiness=10\n'
  check "$l: journald file exact" same "$R/etc/systemd/journald.conf.d/server-kit.conf" '[Journal]\nSystemMaxUse=200M\n'
  check "$l: daemon.json exact" same "$R/etc/docker/daemon.json" '{\n  "log-driver": "json-file",\n  "log-opts": { "max-size": "10m", "max-file": "5" }\n}\n'
  check "$l: sshd drop-in exact" same "$R/etc/ssh/sshd_config.d/10-server-kit.conf" \
    '# server-kit: key-only SSH. Lower number than 50-cloud-init so it wins.\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin prohibit-password\n'
  check "$l: swapfile 4G mode 600" sh -c '[ "$(stat -c "%s %a" "$0")" = "4294967296 600" ]' "$R/swapfile"
  check "$l: fstab line exactly once" [ "$(grep -cxF '/swapfile none swap sw 0 0' "$R/etc/fstab")" -eq 1 ]
  check "$l: deploy in docker group" sh -c 'id -nG deploy | tr " " "\n" | grep -qx docker'
  check "$l: deploy authorized_keys from deploy.pub, 600" sh -c 'cmp -s "$0/root/deploy.pub" "$0/home/deploy/.ssh/authorized_keys" && [ "$(stat -c "%a %U" "$0/home/deploy/.ssh/authorized_keys")" = "600 deploy" ] && [ "$(stat -c "%a %U" "$0/home/deploy/.ssh")" = "700 deploy" ]' "$R"
  check "$l: /srv/edge/sites 700 deploy" mode "$R/srv/edge/sites" "700 deploy"
  check "$l: /srv/edge/global.d exists" [ -d "$R/srv/edge/global.d" ]
  check "$l: /srv/$app 700 deploy" mode "$R/srv/$app" "700 deploy"
  check "$l: /srv/$app-staging 700 deploy" mode "$R/srv/$app-staging" "700 deploy"
  check "$l: /etc/server-kit 700 root" mode "$R/etc/server-kit" "700 root"
  check "$l: /etc/server-kit/tls 700 root" mode "$R/etc/server-kit/tls" "700 root"
  check "$l: /var/lib/server-kit exists" [ -d "$R/var/lib/server-kit" ]
  check "$l: /etc/server-kit/images not written (R4)" [ ! -e "$R/etc/server-kit/images" ]
  check "$l: kit copied to /usr/local/lib/server-kit" diff -r /kit "$R/usr/local/lib/server-kit"
  check "$l: installed kit owned by root, not group/other writable" sh -c '[ -z "$(find "$0" \( ! -user root -o -perm -g+w -o -perm -o+w \) -print)" ]' "$R/usr/local/lib/server-kit"
  check "$l: installed scripts executable (cron runs cleanup.sh directly)" sh -c 'for f in "$0"/*.sh; do [ -x "$f" ] || exit 1; done' "$R/usr/local/lib/server-kit"
  check "$l: sudoers exact, 440" sh -c 'printf "deploy ALL=(root) NOPASSWD: /usr/local/lib/server-kit/backup.sh *\ndeploy ALL=(root) NOPASSWD: /usr/local/lib/server-kit/cleanup.sh\n" | cmp -s - "$0" && [ "$(stat -c %a "$0")" = 440 ]' "$R/etc/sudoers.d/server-kit"
  check "$l: sudoers valid" visudo -cqf "$R/etc/sudoers.d/server-kit"
  check "$l: cron installed, 644" sh -c 'cmp -s /kit/cron "$0" && [ "$(stat -c %a "$0")" = 644 ]' "$R/etc/cron.d/server-kit"
  check "$l: firewall unit installed, 644" sh -c 'cmp -s /kit/server-kit-firewall.service "$0" && [ "$(stat -c %a "$0")" = 644 ]' "$R/etc/systemd/system/server-kit-firewall.service"
  check "$l: firewall unit not enabled" sh -c '[ -z "$(find "$0/etc/systemd/system" -name server-kit-firewall.service -path "*.wants/*" 2>/dev/null)" ]' "$R"
  check "$l: edge compose.yml installed" cmp -s /kit/edge/compose.yml "$R/srv/edge/compose.yml"
  check "$l: edge Caddyfile installed" cmp -s /kit/edge/Caddyfile "$R/srv/edge/Caddyfile"
  check "$l: networks.yml lists both networks" sh -c 'grep -q "^  edge-kittest:" "$0" && grep -q "^  edge-kittest-staging:" "$0" && grep -q "      - edge-kittest$" "$0"' "$R/srv/edge/networks.yml"
}

echo "== A: real root, twice"
mkdir -p /root/.ssh && printf '%s\n' "$key" > /root/.ssh/authorized_keys && printf '%s\n' "$dkey" > /root/deploy.pub
rc=0; run_setup "" /tmp/out.a1 || rc=$?
if [ "$rc" -eq 0 ]; then pass "A: first run exit 0"; else fail "A: first run exit $rc"; fi
sed 's/^/  | /' /tmp/out.a1
check "A: first run reports changes" sh -c '! grep -qx "nothing changed" /tmp/out.a1'
check "A: packages installed" sh -c 'command -v dig >/dev/null || exit 1; for p in ca-certificates curl gnupg sudo age bind9-dnsutils ipset docker-ce docker-ce-cli containerd.io docker-compose-plugin; do dpkg-query -W -f="\${Status}" $p 2>/dev/null | grep -q "install ok installed" || exit 1; done'
check "A: docker and compose talk to the daemon" sh -c 'docker info >/dev/null 2>&1 && docker compose version >/dev/null 2>&1'
check "A: networks exist with the kit label" sh -c 'for n in edge-kittest edge-kittest-staging; do [ "$(docker network inspect -f "{{index .Labels \"server-kit.edge\"}}" $n)" = 1 ] || exit 1; done'
check_files "" A
check "A: edge start skipped in the test container" grep -q 'edge not started' /tmp/out.a1
check "A: setup never prints the deploy key" sh -c '! grep -q "AAAAC3" "$0"' /tmp/out.a1
expect_nothing_changed "" A

echo "== B: SETUP_ROOT=/tmp/root, twice"
mkdir -p /tmp/root/root/.ssh && printf '%s\n' "$key" > /tmp/root/root/.ssh/authorized_keys && printf '%s\n' "$dkey" > /tmp/root/root/deploy.pub
rc=0; run_setup /tmp/root /tmp/out.b1 || rc=$?
if [ "$rc" -eq 0 ]; then pass "B: first run exit 0"; else fail "B: first run exit $rc"; sed 's/^/  | /' /tmp/out.b1; fi
check_files /tmp/root B
expect_nothing_changed /tmp/root B
chmod 755 /tmp/root/srv/$app
rc=0; run_setup /tmp/root /tmp/out.b3 || rc=$?
check "B: mode drift repaired and reported" sh -c 'grep -q "set mode 700 on /tmp/root/srv/kittest" /tmp/out.b3 && [ "$(stat -c %a /tmp/root/srv/kittest)" = 700 ]'
expect_nothing_changed /tmp/root "B after repair"

echo "== C: no root key, so no sshd drop-in"
mkdir -p /tmp/root2/root/.ssh && printf '# no keys here\n\n' > /tmp/root2/root/.ssh/authorized_keys
rc=0; run_setup /tmp/root2 /tmp/out.c1 || rc=$?
check "C: exit 0" [ "$rc" -eq 0 ]
check "C: sshd drop-in not installed" [ ! -e /tmp/root2/etc/ssh/sshd_config.d/10-server-kit.conf ]
check "C: says why" grep -q 'no key in /tmp/root2/root/.ssh/authorized_keys' /tmp/out.c1
check "C: no deploy.pub, so no deploy authorized_keys" [ ! -e /tmp/root2/home/deploy/.ssh/authorized_keys ]
expect_nothing_changed /tmp/root2 C

echo "== D: sshd -t guards the drop-in (real root, openssh-server installed)"
apt-get install -y -qq openssh-server >/dev/null 2>&1
check "D: identical drop-in, nothing to test" sh -c 'sh /kit/setup.sh kittest > /tmp/out.d0 2>&1 && [ "$(tail -n 1 /tmp/out.d0)" = "nothing changed" ]'
printf '# old\nPasswordAuthentication yes\n' > /etc/ssh/sshd_config.d/10-server-kit.conf
printf 'BogusOption yes\n' > /etc/ssh/sshd_config.d/05-broken.conf
rc=0; run_setup "" /tmp/out.d1 || rc=$?
check "D: sshd -t failure: exit 1" [ "$rc" -eq 1 ]
check "D: previous drop-in restored" same /etc/ssh/sshd_config.d/10-server-kit.conf '# old\nPasswordAuthentication yes\n'
check "D: says it restored" grep -q 'restored' /tmp/out.d1
rm /etc/ssh/sshd_config.d/10-server-kit.conf
rc=0; run_setup "" /tmp/out.d2 || rc=$?
check "D: sshd -t failure with no previous file: exit 1" [ "$rc" -eq 1 ]
check "D: new drop-in removed again" [ ! -e /etc/ssh/sshd_config.d/10-server-kit.conf ]
rm /etc/ssh/sshd_config.d/05-broken.conf
rc=0; run_setup "" /tmp/out.d3 || rc=$?
check "D: valid config: exit 0" [ "$rc" -eq 0 ]
check "D: drop-in installed after sshd -t" grep -q 'installed /etc/ssh/sshd_config.d/10-server-kit.conf' /tmp/out.d3
check "D: sshd -t accepts the result" sshd -t
expect_nothing_changed "" D

echo
if [ "$fails" -eq 0 ]; then echo "setup: all passed"; else echo "setup: $fails failed"; exit 1; fi
