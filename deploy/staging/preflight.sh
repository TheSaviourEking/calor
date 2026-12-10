#!/bin/sh
# Staging's guard, run by rollout.sh before anything of staging changes (and by hand):
#   /srv/calor-staging/current/deploy/staging/preflight.sh
# Reads the values exactly as the containers will get them, from `docker compose config
# --format json` of this release's deploy/staging/compose.yml with /srv/calor-staging/env
# (lib.sh's compose_env: quoting, repeated keys and comments mean what they mean to Compose),
# and never prints them. Refuses (exit 2) when:
#   - STRIPE_SECRET_KEY is missing, or starts with sk_live_ or rk_live_ (a live key);
#   - NEXT_PUBLIC_BASE_URL is not exactly https://staging.calo.one;
#   - DATABASE_URL is empty or its host is not postgres (staging's own database);
#   - POSTGRES_PASSWORD is empty;
#   - the env file turns search indexing on (SEARCH_INDEXING=on; only production may);
#   - the env file is missing or not mode 600, or Compose cannot read the config.
# A value it cannot find counts as a refusal, never as a pass.
# Exit: 0 fine, 2 refused.
set -eu
prog=preflight
here=$(cd "$(dirname "$0")/.." && pwd -P)
# shellcheck source=deploy/lib.sh
. "$here/lib.sh"

env_setup staging
check_env_file
# Staging is never indexable (the host check already says so); a stray switch is a mistake.
# The value must be exactly on (bare, "on" or 'on'), then a space, a # or the end of the line:
# =once or =online do not switch indexing on, so they are not refused here.
if grep -Eq '^[[:space:]]*(export[[:space:]]+)?SEARCH_INDEXING[[:space:]]*=[[:space:]]*(on|"on"|'"'"'on'"'"')([[:space:]]|#|$)' "$env_file"; then
  refuse "SEARCH_INDEXING=on is for production only; remove it from $env_file"
fi
release=$(dirname "$here")
json=$(dc "$release" "${CALOR_TAG:-staging-preflight}" config --format json web 2>/dev/null) \
  || refuse "Compose could not read the staging config with $env_file"
val() { printf '%s\n' "$json" | compose_env "$1" "$2"; }

stripe=$(val web STRIPE_SECRET_KEY) || refuse "STRIPE_SECRET_KEY is not set for web"
case "$stripe" in
  '"sk_live_'*|'"rk_live_'*) refuse "STRIPE_SECRET_KEY is a live key; staging takes sk_test_ keys only" ;;
  '"'*) ;;
  *) refuse "STRIPE_SECRET_KEY is not set for web" ;;
esac

base=$(val web NEXT_PUBLIC_BASE_URL) || refuse "NEXT_PUBLIC_BASE_URL is not set for web"
[ "$base" = '"https://staging.calo.one"' ] || refuse "NEXT_PUBLIC_BASE_URL must be https://staging.calo.one"

pg=$(val postgres POSTGRES_PASSWORD) || refuse "POSTGRES_PASSWORD is not set for postgres"
case "$pg" in '""'|null|'') refuse "POSTGRES_PASSWORD is empty" ;; esac

db=$(val web DATABASE_URL) || refuse "DATABASE_URL is not set for web"
case "$db" in
  '""'|null|'') refuse "DATABASE_URL is empty" ;;
  *\\*) refuse "DATABASE_URL holds an escaped character; cannot check its host" ;;
  '"postgresql://'*'"'|'"postgres://'*'"') ;;
  *) refuse "DATABASE_URL must start with postgresql://" ;;
esac
db=${db#\"}
db=${db%\"}
rest=${db#*://}
authority=${rest%%[/?#]*}
hostport=${authority##*@}
host=${hostport%%:*}
[ "$host" = postgres ] || refuse "DATABASE_URL must point at host postgres (staging's own database)"

say "staging settings checked"
