#!/bin/sh
# Build calor-web, calor-chat, calor-stream locally (CI and Mac). Never on the server.
# Usage: deploy/build-images.sh <tag> <public-env-file>
# The file may hold only NEXT_PUBLIC_* lines, blank lines and # comments.
set -eu

if [ "$#" -ne 2 ]; then
  echo "usage: $0 <tag> <public-env-file>" >&2
  exit 2
fi
tag=$1
file=$2

if [ ! -f "$file" ]; then
  echo "build-images: public env file not found" >&2
  exit 2
fi

# Report only the line number of an offending line, never its content.
bad=$(grep -nvE '^(NEXT_PUBLIC_[A-Z0-9_]*=.*|[[:space:]]*|#.*)$' "$file" | cut -d: -f1 | tr '\n' ' ' || true)
if [ -n "$bad" ]; then
  echo "build-images: only NEXT_PUBLIC_* lines, blanks and comments are allowed; offending line(s): $bad" >&2
  exit 2
fi

# Optional BUILD_PLATFORM (for example linux/amd64, the server's platform, when building on
# an arm64 Mac): passed to docker build --platform.
set --
if [ -n "${BUILD_PLATFORM:-}" ]; then
  if ! printf '%s\n' "$BUILD_PLATFORM" | grep -Eqx '[a-z0-9]+/[a-z0-9]+(/[a-z0-9]+)?'; then
    echo "build-images: BUILD_PLATFORM must look like linux/amd64" >&2
    exit 2
  fi
  set -- --platform "$BUILD_PLATFORM"
fi

root=$(cd "$(dirname "$0")/.." && pwd)
b64=$(base64 < "$file" | tr -d '\n')

docker build -q "$@" -f "$root/Dockerfile" --build-arg PUBLIC_ENV_B64="$b64" -t "calor-web:$tag" "$root" >/dev/null
docker build -q "$@" -f "$root/Dockerfile.realtime" --build-arg SERVICE=support-chat -t "calor-chat:$tag" "$root" >/dev/null
docker build -q "$@" -f "$root/Dockerfile.realtime" --build-arg SERVICE=live-stream -t "calor-stream:$tag" "$root" >/dev/null
echo "built calor-web:$tag calor-chat:$tag calor-stream:$tag"
