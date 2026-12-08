#!/bin/sh
# setup.sh test: runs kit/setup.sh in a throwaway ubuntu:26.04 container with the local Docker
# socket mounted (networks are created on the local daemon under the test app name "kittest").
# The container and the networks are removed on exit, pass or fail.
#   sh kit/test/setup.sh
set -eu

kit=$(cd "$(dirname "$0")/.." && pwd)
name=kittest-setup
nets="edge-kittest edge-kittest-staging"

for n in $nets; do
  if docker network inspect "$n" >/dev/null 2>&1; then
    echo "network $n already exists on this daemon; remove it first (the test owns that name)" >&2
    exit 1
  fi
done
if docker container inspect "$name" >/dev/null 2>&1; then
  echo "container $name already exists; remove it first" >&2
  exit 1
fi

finish() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  for n in $nets; do docker network rm "$n" >/dev/null 2>&1 || true; done
}
trap finish EXIT
trap 'exit 130' INT TERM

docker run -d --name "$name" \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$kit:/kit:ro" \
  ubuntu:26.04 sleep infinity >/dev/null
docker exec "$name" sh /kit/test/setup-in-container.sh
