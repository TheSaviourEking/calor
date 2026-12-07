#!/bin/sh
# cleanup.sh test. Runs kit/cleanup.sh inside a throwaway docker:29-dind container, so it works
# on that container's own image store and build cache, never the local daemon's (which may hold
# real calor-* images). The container and its volume are removed on exit, pass or fail.
#   sh kit/test/cleanup.sh
set -eu

kit=$(cd "$(dirname "$0")/.." && pwd)
name=kittest-cleanup
if docker container inspect "$name" >/dev/null 2>&1; then
  echo "container $name already exists; remove it first" >&2
  exit 1
fi
finish() { docker rm -f -v "$name" >/dev/null 2>&1 || true; }
trap finish EXIT
trap 'exit 130' INT TERM

docker run -d --privileged --name "$name" -e DOCKER_TLS_CERTDIR= -v "$kit:/kit:ro" docker:29-dind >/dev/null
i=0
until docker exec "$name" docker info >/dev/null 2>&1; do
  i=$((i + 1)); [ $i -lt 60 ] || { echo "dind did not start" >&2; exit 1; }
  sleep 1
done

docker exec -i "$name" sh -s <<'EOF'
set -eu
fails=0
pass() { echo "PASS: $*"; }
fail() { echo "FAIL: $*"; fails=$((fails + 1)); }
check() { d=$1; shift; if "$@"; then pass "$d"; else fail "$d"; fi; }

empty=$(mktemp)
mkdir -p /tmp/kt && echo kittest > /tmp/kt/f && tar -cf "$empty" -C /tmp/kt f
mk() { # mk <ref> : a tiny image with its own ID
  docker import --change "LABEL kittest=$1" "$empty" "$1" >/dev/null
}
tags() { docker image ls "$1" --format '{{.Tag}}' | sort | tr '\n' ' '; }

for t in a b c d e f; do mk "calor-web:$t"; done
mk calor-chat:b; mk calor-chat:z
mk other:x
docker create --name use-a calor-web:a /none >/dev/null

mkdir -p /srv/calor/releases /srv/edge /etc/server-kit
printf 'a\nb\nc\nd\n' > /srv/calor/releases/deployed
printf '# images cleanup may remove tags of\ncalor-web\ncalor-chat\n' > /etc/server-kit/images

echo "== keeps the last 3 deployed and container-used tags"
out=$(sh /kit/cleanup.sh 2>&1) && rc=0 || rc=$?
printf '%s\n' "$out" | sed 's/^/  | /'
check "exit 0" [ "$rc" -eq 0 ]
check "calor-web keeps a b c d (b c d last 3, a used), removes e f" [ "$(tags calor-web)" = "a b c d " ]
check "calor-chat: b kept (deployed tag), z removed" [ "$(tags calor-chat)" = "b " ]
check "images not listed are untouched" [ "$(tags other)" = "x " ]

echo "== staging entries keep the staging- tag, last 3 distinct per file"
mk calor-web:e; mk calor-web:staging-s1; mk calor-web:staging-s2; mk calor-web:staging-s3; mk calor-web:staging-s4
mkdir -p /srv/calor-staging/releases
printf 's1\ns2\ns3\ns4\ns3\n' > /srv/calor-staging/releases/deployed
sh /kit/cleanup.sh >/dev/null 2>&1 && rc=0 || rc=$?
check "exit 0" [ "$rc" -eq 0 ]
check "keeps staging-s2 s3 s4 (last 3 distinct), removes staging-s1 and e" [ "$(tags calor-web)" = "a b c d staging-s2 staging-s3 staging-s4 " ]
rm -rf /srv/calor-staging

echo "== a malformed deployed file removes nothing"
mk calor-web:e; mk calor-web:f
before=$(tags calor-web)
printf 'b\nnot a tag!\n' > /srv/calor/releases/deployed
out=$(sh /kit/cleanup.sh 2>&1) && rc=0 || rc=$?
check "exit 1" [ "$rc" -eq 1 ]
check "says aborted" sh -c 'printf "%s" "$0" | grep -q "aborted, nothing removed"' "$out"
check "nothing removed" [ "$(tags calor-web)" = "$before" ]
printf '\n' > /srv/calor/releases/deployed
sh /kit/cleanup.sh >/dev/null 2>&1 && rc=0 || rc=$?
check "blank line: exit 1, nothing removed" sh -c '[ "$0" -eq 1 ] && [ "$1" = "$2" ]' "$rc" "$(tags calor-web)" "$before"

echo "== an empty deployed file removes nothing (it must not mean keep nothing)"
: > /srv/calor/releases/deployed
out=$(sh /kit/cleanup.sh 2>&1) && rc=0 || rc=$?
check "empty deployed: exit 1, says aborted, nothing removed" sh -c '[ "$0" -eq 1 ] && printf "%s" "$2" | grep -q "aborted, nothing removed" && [ "$1" = "$3" ]' "$rc" "$(tags calor-web)" "$out" "$before"

echo "== the release record (release, release.previous) is always kept"
mk calor-web:g
printf 'b\nc\nd\n' > /srv/calor/releases/deployed
printf 'f\n' > /srv/calor/release
printf 'e\n' > /srv/calor/release.previous
sh /kit/cleanup.sh >/dev/null 2>&1 && rc=0 || rc=$?
check "exit 0" [ "$rc" -eq 0 ]
check "e (previous) and f (current) kept outside the last 3, g removed" [ "$(tags calor-web)" = "a b c d e f " ]
: > /srv/calor/release
mk calor-web:g
out=$(sh /kit/cleanup.sh 2>&1) && rc=0 || rc=$?
check "empty release file: exit 1, nothing removed" sh -c '[ "$0" -eq 1 ] && [ "$(docker image ls calor-web --format "{{.Tag}}" | grep -c g)" -eq 1 ]' "$rc"
rm -f /srv/calor/release /srv/calor/release.previous
docker rmi calor-web:g >/dev/null
printf 'a\nb\nc\nd\n' > /srv/calor/releases/deployed

before=$(tags calor-web)
echo "== an unreadable deployed (not a regular file) removes nothing"
rm /srv/calor/releases/deployed; mkdir /srv/calor/releases/deployed
sh /kit/cleanup.sh >/dev/null 2>&1 && rc=0 || rc=$?
check "exit 1, nothing removed" sh -c '[ "$0" -eq 1 ] && [ "$1" = "$2" ]' "$rc" "$(tags calor-web)" "$before"
rmdir /srv/calor/releases/deployed; printf 'a\nb\nc\nd\n' > /srv/calor/releases/deployed

echo "== a malformed images file removes nothing"
printf 'calor-web\nBad Name\n' > /etc/server-kit/images
sh /kit/cleanup.sh >/dev/null 2>&1 && rc=0 || rc=$?
check "exit 1, nothing removed" sh -c '[ "$0" -eq 1 ] && [ "$1" = "$2" ]' "$rc" "$(tags calor-web)" "$before"

echo "== no images file: removes nothing and says so"
rm /etc/server-kit/images
out=$(sh /kit/cleanup.sh 2>&1) && rc=0 || rc=$?
check "exit 0" [ "$rc" -eq 0 ]
check "says so" sh -c 'printf "%s" "$0" | grep -q "/etc/server-kit/images"' "$out"
check "still prunes build cache older than 168h" sh -c 'printf "%s" "$0" | grep -q "build cache older than 168h pruned"' "$out"
check "nothing removed" [ "$(tags calor-web)" = "$before" ]

echo
if [ "$fails" -eq 0 ]; then echo "cleanup: all passed"; else echo "cleanup: $fails failed"; exit 1; fi
EOF
