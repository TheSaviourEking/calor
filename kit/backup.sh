#!/bin/sh
# Nightly encrypted, off-server Postgres backup (see kit/README.md, "Backups").
#   backup.sh          every /etc/server-kit/backup.d/<name>.env, one after the other
#   backup.sh <name>   just that one (deploy may run this through sudo, as root)
# Runs as root. Exit 0 done, 1 failed (logged, nothing marked fresh, no plaintext left),
# 2 refused (bad arguments).
set -eu

lib=$(dirname "$0")/backup-lib.sh
# shellcheck source=backup-lib.sh
. "$lib"

usage() { log "usage: backup.sh [name]   (name: ^[a-z0-9-]+\$, with $BACKUP_D/<name>.env)"; exit 2; }

if [ "$(id -u)" -ne 0 ]; then log "backup.sh: run as root"; exit 1; fi
[ $# -le 1 ] || usage

# --- every name ---------------------------------------------------------------------------
if [ $# -eq 0 ]; then
  rc=0
  found=0
  for f in "$BACKUP_D"/*.env; do
    [ -e "$f" ] || continue
    found=1
    n=$(basename "$f" .env)
    if ! valid_name "$n"; then log "skipping $f: not a valid name"; rc=1; continue; fi
    sh "$0" "$n" || rc=1
  done
  [ "$found" = 1 ] || log "nothing to back up: no $BACKUP_D/*.env"
  exit "$rc"
fi

# --- one name -----------------------------------------------------------------------------
name=$1
valid_name "$name" || usage
env_file=$BACKUP_D/$name.env
[ -f "$env_file" ] || { log "backup $name: no $env_file"; exit 1; }

fail() { log "backup $name FAILED: $*"; exit 1; }

load_env "$env_file" || fail "bad $env_file"
[ -f "$RCLONE_CONF" ] || fail "no $RCLONE_CONF"
command -v age >/dev/null 2>&1 || fail "age is not installed"

# pct_decode <text>: percent-decodes a URL part; fails on a bad escape.
pct_decode() {
  printf '%s' "$1" | awk '
    BEGIN { for (i = 1; i < 256; i++) { h[sprintf("%02x", i)] = i; h[sprintf("%02X", i)] = i } }
    { s = $0; out = ""
      while ((p = index(s, "%")) > 0) {
        x = substr(s, p + 1, 2); if (!(x in h)) exit 1
        out = out substr(s, 1, p - 1) sprintf("%c", h[x]); s = substr(s, p + 3)
      }
      printf "%s", out s }'
}

# parse_pg_url: PG_URL -> U_HOST U_PORT U_USER U_PASS U_DB U_SSLMODE, in this shell only.
# Accepts postgres[ql]://user[:password]@host[:port]/db[?sslmode=...]; reserved characters in
# user, password and db must be percent-encoded.
parse_pg_url() {
  r=${PG_URL#*://}
  case $r in */*) ;; *) return 1 ;; esac
  auth=${r%%/*}
  path=${r#*/}
  case $auth in *@*) ui=${auth%@*}; hp=${auth##*@} ;; *) return 1 ;; esac
  U_USER=${ui%%:*}
  case $ui in *:*) U_PASS=${ui#*:} ;; *) U_PASS= ;; esac
  case $hp in *:*) U_HOST=${hp%:*}; U_PORT=${hp##*:} ;; *) U_HOST=$hp; U_PORT= ;; esac
  U_DB=${path%%\?*}
  case $path in *\?*) q=${path#*\?} ;; *) q= ;; esac
  matches "$U_HOST" '[A-Za-z0-9][A-Za-z0-9.-]*' || return 1
  [ -z "$U_PORT" ] || matches "$U_PORT" '[0-9]{1,5}' || return 1
  U_SSLMODE=
  if [ -n "$q" ]; then
    matches "$q" 'sslmode=(disable|allow|prefer|require|verify-ca|verify-full)' || return 1
    U_SSLMODE=${q#sslmode=}
  fi
  U_USER=$(pct_decode "$U_USER") || return 1
  U_PASS=$(pct_decode "$U_PASS") || return 1
  U_DB=$(pct_decode "$U_DB") || return 1
  [ -n "$U_USER" ] && [ -n "$U_DB" ] || return 1
  case $U_USER$U_PASS$U_DB in *[[:cntrl:]]*) return 1 ;; esac
  return 0
}
if [ -n "$PG_URL" ]; then
  parse_pg_url || fail "PG_URL: not postgres[ql]://user[:password]@host[:port]/db[?sslmode=...]"
fi

# pg_exec <tool> [args]: runs a Postgres client tool against the configured database, stdin and
# stdout passed through. PG_CONTAINER: inside that container over its local socket as PG_USER
# (trusted, no password). PG_URL: in the pinned postgres image on the host network, the
# connection in the environment (-e NAME, value never on a command line).
pg_exec() {
  if [ -n "$PG_CONTAINER" ]; then
    docker exec -i "$PG_CONTAINER" "$@" -U "$PG_USER" -d "$PG_DB"
  else
    (
      PGHOST=$U_HOST PGPORT=${U_PORT:-5432} PGUSER=$U_USER PGDATABASE=$U_DB PGSSLMODE=${U_SSLMODE:-prefer}
      export PGHOST PGPORT PGUSER PGDATABASE PGSSLMODE
      set -- -e PGHOST -e PGPORT -e PGUSER -e PGDATABASE -e PGSSLMODE "$PG_IMAGE" "$@"
      if [ -n "$U_PASS" ]; then PGPASSWORD=$U_PASS; export PGPASSWORD; set -- -e PGPASSWORD "$@"; fi
      exec docker run --rm -i --network host "$@"
    )
  fi
}

# pg_validate: reads a custom-format archive on stdin to its end (pg_restore to /dev/null) and
# fails on an empty, truncated or corrupt archive. Same pg_restore as the pg_dump that wrote it.
pg_validate() {
  if [ -n "$PG_CONTAINER" ]; then
    docker exec -i "$PG_CONTAINER" pg_restore -f /dev/null
  else
    docker run --rm -i --network none "$PG_IMAGE" pg_restore -f /dev/null
  fi
}

# --- work dir, cleaned up whatever happens ------------------------------------------------
ts=${T_NOW:-$(date -u +%Y%m%dT%H%M%SZ)}
matches "$ts" '[0-9]{8}T[0-9]{6}Z' || fail "bad time stamp"
day=$(printf '%s' "$ts" | sed 's/^\(....\)\(..\)\(..\).*/\1-\2-\3/')
month=${day%-*}
base=$name-$ts

mkdir -p "$WORK_ROOT"
chmod 700 "$WORK_ROOT"
work=$WORK_ROOT/$name.$ts
mkdir -m 700 "$work" 2>/dev/null || fail "$work exists (another run in the same second?)"
sess=
val=
cleanup() {
  exec 3>&- 4<&-
  for p in $val $sess; do kill "$p" 2>/dev/null || true; done
  rm -rf "$work"
}
trap cleanup EXIT
trap 'fail "interrupted"' HUP INT TERM
trap 'fail "a pipe closed early (database session or upload)"' PIPE

# --- one snapshot for the dump and the counts ---------------------------------------------
# A psql session holds a REPEATABLE READ transaction open and exports its snapshot; pg_dump
# uses that snapshot, and the counts are taken in the same transaction afterwards, so both
# describe exactly the same data even while the app writes.
mkfifo "$work/q" "$work/r" "$work/v"
( pg_exec psql -X -q -At -v ON_ERROR_STOP=1 <"$work/q" >"$work/r" 2>/dev/null ) &
sess=$!
exec 3>"$work/q" 4<"$work/r"
printf '%s\n' 'BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY;' 'SELECT pg_export_snapshot();' >&3 ||
  fail "could not start a database session"
IFS= read -r snap <&4 || fail "could not open a database session (container, database or user wrong?)"
matches "$snap" '[0-9A-F]+-[0-9A-F]+-[0-9]+' || fail "unexpected snapshot id from the database"

# --- dump -> age, with the plaintext stream checked to its end on the way -----------------
# No plaintext is written: pg_dump's output goes through tee to age (the file) and to
# pg_validate (through a fifo). POSIX sh has no pipefail, so each stage writes its own status.
set --
[ -z "$PG_SCHEMA" ] || set -- -n "$PG_SCHEMA"
( pg_validate <"$work/v" >/dev/null 2>&1; echo $? >"$work/v.st" ) &
val=$!
{ pg_exec pg_dump -Fc --snapshot="$snap" "$@" </dev/null 2>"$work/dump.err"; echo $? >"$work/dump.st"; } |
  { tee "$work/v"; echo $? >"$work/tee.st"; } |
  { age -r "$AGE_RECIPIENT" >"$work/$base.dump.age"; echo $? >"$work/age.st"; }
wait "$val" || true
val=
st() { cat "$work/$1.st" 2>/dev/null || echo missing; }
if [ "$(st dump)" != 0 ]; then
  why=$(tail -n 1 "$work/dump.err" 2>/dev/null | cut -c 1-200)
  fail "pg_dump failed${why:+: $why}"
fi
[ "$(st v)" = 0 ] || fail "the dump is empty, truncated or unreadable (pg_restore could not read it to the end)"
[ "$(st tee)" = 0 ] || fail "tee failed"
[ "$(st age)" = 0 ] || fail "age failed"
[ -s "$work/$base.dump.age" ] || fail "the encrypted dump is empty"

# --- counts, same snapshot ----------------------------------------------------------------
{ count_sql; printf '%s\n' '\echo __end__'; } >&3 || fail "the database session ended early"
counts=
ended=0
while IFS= read -r line <&4; do
  if [ "$line" = __end__ ]; then ended=1; break; fi
  counts="$counts$line
"
done
[ "$ended" = 1 ] || fail "counting rows failed"
printf '%s\n' 'COMMIT;' >&3 || true
exec 3>&-
wait "$sess" || fail "the database session failed"
sess=
exec 4<&-
counts=${counts%"
"}
valid_counts "$counts" || fail "unexpected output from the row counts"
if [ -n "$counts" ]; then
  printf '%s\n' "$counts" | age -r "$AGE_RECIPIENT" >"$work/$base.counts.age" || fail "age failed (counts)"
else
  printf '' | age -r "$AGE_RECIPIENT" >"$work/$base.counts.age" || fail "age failed (counts)"
fi
tables=$(printf '%s' "$counts" | grep -c . || true)

# Only the two .age files go up; the status files and fifos stay here and are removed on exit.
rm -f "$work/q" "$work/r" "$work/v" "$work"/*.st "$work/dump.err"

# --- upload: dump first, then counts (a counts file means a complete pair), then verify ---
RCLONE_WORK=$work
size() { wc -c <"$work/$1" | tr -d ' '; }
dsize=$(size "$base.dump.age")
csize=$(size "$base.counts.age")
# The source is the dir with an --include filter, not the file: rclone 1.71.1 ignores
# --immutable for a single-file source and replaces a different existing object.
upload() { # upload <remote dir>
  rclone_run copy --immutable --include "/$base.dump.age" /work "$1/" ||
    fail "upload of the dump to $1 failed (or a different object of that name exists)"
  rclone_run copy --immutable --include "/$base.counts.age" /work "$1/" ||
    fail "upload of the counts to $1 failed (or a different object of that name exists)"
  listing=$(rclone_run lsf --files-only --format sp "$1/") || fail "listing $1 failed"
  printf '%s\n' "$listing" | grep -Fqx "$dsize;$base.dump.age" || fail "$1/$base.dump.age missing or the wrong size after upload"
  printf '%s\n' "$listing" | grep -Fqx "$csize;$base.counts.age" || fail "$1/$base.counts.age missing or the wrong size after upload"
}
upload "$RCLONE_REMOTE/daily/$name/$day"
where="daily/$name/$day"
case $day in
  *-01)
    upload "$RCLONE_REMOTE/monthly/$name/$month"
    where="$where and monthly/$name/$month"
    ;;
esac

mkdir -p "$STATE_DIR"
touch "$STATE_DIR/backup-$name.ok"
log "backup $name ok: $base ($dsize bytes, $tables tables) to $where"
