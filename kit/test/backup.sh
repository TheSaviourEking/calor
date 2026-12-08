#!/bin/sh
# backup.sh + restore-check.sh test. Runs kit/test/backup-in-container.sh inside a throwaway
# docker:29-dind container, so every postgres and rclone container the scripts start lives on
# that container's own daemon, never the local one. The "remote" is an rclone remote of type
# local, a dir inside the dind container. The container and its volume are removed on exit,
# pass or fail.
#   sh kit/test/backup.sh
set -eu

kit=$(cd "$(dirname "$0")/.." && pwd)
name=kittest-backup
if docker container inspect "$name" >/dev/null 2>&1; then
  echo "container $name already exists; remove it first" >&2
  exit 1
fi
finish() { docker rm -f -v "$name" >/dev/null 2>&1 || true; }
trap finish EXIT
trap 'exit 130' INT TERM

images="postgres:17.6-alpine rclone/rclone:1.71.1"
for img in $images; do
  docker image inspect "$img" >/dev/null 2>&1 || docker pull -q "$img" >/dev/null
done

docker run -d --privileged --name "$name" -e DOCKER_TLS_CERTDIR= -v "$kit:/kit:ro" docker:29-dind >/dev/null
i=0
until docker exec "$name" docker info >/dev/null 2>&1; do
  i=$((i + 1)); [ $i -lt 60 ] || { echo "dind did not start" >&2; exit 1; }
  sleep 1
done
# shellcheck disable=SC2086 # $images is a list
docker save $images | docker exec -i "$name" docker load -q >/dev/null
docker exec "$name" sh /kit/test/backup-in-container.sh
