# Shared by backup.sh and restore-check.sh; sourced, never run. Both run as root (cron, sudo
# for deploy, or by hand), so nothing here trusts the environment: PATH and the docker client's
# settings are reset, paths are fixed, and a backup.d file is parsed as data, never sourced.
# Constants and T_* are used by the scripts that source this file.
# shellcheck shell=sh disable=SC2034

PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export PATH
unset DOCKER_HOST DOCKER_CONTEXT DOCKER_CONFIG DOCKER_TLS_VERIFY DOCKER_CERT_PATH 2>/dev/null || true
IFS=$(printf ' \t\nx'); IFS=${IFS%x}
umask 077

CONF_DIR=/etc/server-kit
BACKUP_D=$CONF_DIR/backup.d
RCLONE_CONF=$CONF_DIR/rclone.conf
WORK_ROOT=/srv/backups
STATE_DIR=/var/lib/server-kit
PG_IMAGE=postgres:17.6-alpine
RCLONE_IMAGE=rclone/rclone:1.71.1
TAB=$(printf '\t')

# Test-only switches, honoured only when the script was not started through sudo (sudo always
# sets SUDO_UID), so deploy can never use them. Cron starts root with a clean environment.
#   SERVER_KIT_TEST_RCLONE_DIR  a dir mounted at /data (rclone's working dir) in every rclone
#                               container, so a remote of type local outlives the container
#   SERVER_KIT_TEST_NOW         the UTC time stamp to use, YYYYmmddTHHMMSSZ
#   SERVER_KIT_TEST_RUN_DIR     restore-check.sh: the dir used instead of /run for the key
#                               (it must still be tmpfs)
T_RCLONE_DIR=
T_NOW=
T_RUN_DIR=
if [ -z "${SUDO_UID:-}${SUDO_USER:-}${SUDO_COMMAND:-}" ]; then
  T_RCLONE_DIR=${SERVER_KIT_TEST_RCLONE_DIR:-}
  T_NOW=${SERVER_KIT_TEST_NOW:-}
  T_RUN_DIR=${SERVER_KIT_TEST_RUN_DIR:-}
fi

log() {
  logger -t server-kit-backup -- "$*" 2>/dev/null || true
  printf '%s\n' "$*" >&2
}

# valid_name <name>: ^[a-z0-9-]+$, and not starting with "-" (so never an option).
valid_name() {
  case $1 in
    '' | -* | *[!a-z0-9-]*) return 1 ;;
  esac
  return 0
}

# matches <value> <ERE>: the whole value matches, and it is one line.
matches() {
  case $1 in *"
"*) return 1 ;; esac
  printf '%s\n' "$1" | grep -Eq "^($2)\$"
}

# load_env <file>: reads KEY=value lines for the allowed keys into PG_URL, PG_CONTAINER, PG_DB,
# PG_USER, PG_SCHEMA, AGE_RECIPIENT, RCLONE_REMOTE. Blank lines and "#" comments are allowed.
# Anything else, a repeated key, or a value of the wrong shape: logs why (never the value) and
# returns 1. Values are never quoted or expanded.
load_env() {
  f=$1
  PG_URL='' PG_CONTAINER='' PG_DB='' PG_USER='' PG_SCHEMA='' AGE_RECIPIENT='' RCLONE_REMOTE=''
  seen=' '
  if [ ! -f "$f" ] || [ -L "$f" ]; then log "$f: not a regular file"; return 1; fi
  if [ -z "$(find "$f" -prune -user 0 ! -perm -020 ! -perm -002)" ]; then
    log "$f: must be owned by root and writable by root only"
    return 1
  fi
  n=0
  while IFS= read -r line || [ -n "$line" ]; do
    n=$((n + 1))
    case $line in '' | '#'*) continue ;; esac
    case $line in *"$(printf '\r')"*) log "$f:$n: carriage return"; return 1 ;; esac
    key=${line%%=*}
    if [ "$key" = "$line" ]; then log "$f:$n: not KEY=value"; return 1; fi
    val=${line#*=}
    case $key in
      PG_URL | PG_CONTAINER | PG_DB | PG_USER | PG_SCHEMA | AGE_RECIPIENT | RCLONE_REMOTE) ;;
      *) log "$f:$n: unknown key (allowed: PG_URL PG_CONTAINER PG_DB PG_USER PG_SCHEMA AGE_RECIPIENT RCLONE_REMOTE)"; return 1 ;;
    esac
    case $seen in *" $key "*) log "$f:$n: $key given twice"; return 1 ;; esac
    seen="$seen$key "
    case $key in
      PG_URL) re='postgres(ql)?://[^[:space:]]+' ;;
      PG_CONTAINER) re='[A-Za-z0-9][A-Za-z0-9_.-]{0,127}' ;;
      PG_DB | PG_USER) re='[A-Za-z_][A-Za-z0-9_-]{0,62}' ;;
      PG_SCHEMA) re='[a-z_][a-z0-9_]{0,62}' ;;
      AGE_RECIPIENT) re='age1[02-9ac-hj-np-z]{58}' ;;
      RCLONE_REMOTE) re='[A-Za-z0-9_][A-Za-z0-9_-]*:[a-z0-9][a-z0-9-]{0,62}(/[A-Za-z0-9_-][A-Za-z0-9._-]*)*' ;;
    esac
    if ! matches "$val" "$re"; then log "$f:$n: $key has the wrong shape"; return 1; fi
    eval "$key=\$val"   # $key is one of the names above; the value is assigned, never evaluated
  done <"$f"
  if [ -n "$PG_URL" ] && [ -n "$PG_CONTAINER$PG_DB$PG_USER" ]; then
    log "$f: PG_URL, or PG_CONTAINER + PG_DB + PG_USER, not both"; return 1
  fi
  if [ -z "$PG_URL" ] && { [ -z "$PG_CONTAINER" ] || [ -z "$PG_DB" ] || [ -z "$PG_USER" ]; }; then
    log "$f: needs PG_URL, or PG_CONTAINER + PG_DB + PG_USER"; return 1
  fi
  if [ -z "$AGE_RECIPIENT" ]; then log "$f: AGE_RECIPIENT is not set"; return 1; fi
  if [ -z "$RCLONE_REMOTE" ]; then log "$f: RCLONE_REMOTE is not set"; return 1; fi
  return 0
}

# rclone_run <rclone args>: rclone in its pinned image with the config mounted read-only (a
# bind mount, which refuses a missing file instead of creating a directory) and $RCLONE_WORK
# (if set) mounted at /work, read-only unless RCLONE_WORK_RW=1. stdin is /dev/null; stderr is
# dropped (it can name the remote's settings).
rclone_run() {
  set -- --config /config/rclone/rclone.conf "$@"
  set -- --mount "type=bind,src=$RCLONE_CONF,dst=/config/rclone/rclone.conf,readonly" "$RCLONE_IMAGE" "$@"
  if [ -n "${RCLONE_WORK:-}" ]; then
    if [ "${RCLONE_WORK_RW:-}" = 1 ]; then
      set -- --mount "type=bind,src=$RCLONE_WORK,dst=/work" "$@"
    else
      set -- --mount "type=bind,src=$RCLONE_WORK,dst=/work,readonly" "$@"
    fi
  fi
  if [ -n "$T_RCLONE_DIR" ]; then
    set -- --mount "type=bind,src=$T_RCLONE_DIR,dst=/data" -w /data "$@"
  fi
  docker run --rm "$@" </dev/null 2>/dev/null
}

# count_sql: one line per table, "schema.table<TAB>exact row count", in a stable order, for every
# table outside the system schemas, or only in $PG_SCHEMA when set (already checked to be a
# plain lower-case identifier, so it is safe inside the quotes).
count_sql() {
  if [ -n "$PG_SCHEMA" ]; then
    filter="n.nspname = '$PG_SCHEMA'"
  else
    filter="n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_%'"
  fi
  cat <<EOF
SELECT n.nspname || '.' || c.relname || E'\\t' ||
  (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p') AND $filter
ORDER BY n.nspname COLLATE "C", c.relname COLLATE "C";
EOF
}

# valid_counts <text>: every line is "schema.table<TAB>count".
valid_counts() {
  [ -z "$1" ] && return 0
  ! printf '%s\n' "$1" | grep -Ev "^[^${TAB}]+${TAB}[0-9]+\$" >/dev/null
}
