#!/bin/sh
# Proves the newest backup can be restored (see kit/README.md, "Backups"). By hand, as root,
# from the founder's Mac, the private key on stdin, never on the server's disk:
#   ssh root@<server> /usr/local/lib/server-kit/restore-check.sh <name> - < ~/<key file>
#   restore-check.sh <name> <identity file on tmpfs>   (refused if the file is on a disk)
# The key from stdin is held in a 700 dir under /run (tmpfs, RAM only; refused if /run is not
# tmpfs) and removed on exit. It is never printed.
# Takes the newest complete pair (dump + counts) under daily/<name>/, decrypts it into a
# mode-700 temp dir, restores it into a
# throwaway postgres container (no network, removed afterwards), counts the rows of every table
# again and compares them with the counts taken at backup time. Prints PASS or FAIL per table
# and overall. On PASS writes today's date (UTC) to /var/lib/server-kit/restore-check-<name>.
# Exit 0 PASS, 1 FAIL (or anything that stopped the check), 2 usage.
set -eu

lib=$(dirname "$0")/backup-lib.sh
# shellcheck source=backup-lib.sh
. "$lib"

usage() { log "usage: restore-check.sh <name> -|<age-identity-file on tmpfs>   (- reads the key from stdin)"; exit 2; }
[ $# -eq 2 ] || usage
name=$1
identity=$2
valid_name "$name" || usage
case $identity in -) ;; -*) usage ;; esac

fail() { log "restore-check $name: $*"; echo "FAIL overall"; exit 1; }

if [ "$(id -u)" -ne 0 ]; then log "restore-check.sh: run as root"; exit 1; fi

# on_ram <path>: the path (symlinks resolved) is on tmpfs or ramfs, so never written to a disk.
on_ram() {
  p=$(readlink -f "$1" 2>/dev/null) || return 1
  case $(stat -f -c %T "$p" 2>/dev/null) in tmpfs | ramfs) return 0 ;; esac
  return 1
}
# Where the key from stdin is held. Test-only switch SERVER_KIT_TEST_RUN_DIR (ignored under
# sudo, like the others) replaces /run; the tmpfs check applies to it all the same.
run_dir=${T_RUN_DIR:-/run}

tmp=
iddir=
cname=server-kit-restore-$name-$$
cleanup() {
  docker rm -f -v "$cname" >/dev/null 2>&1 || true
  [ -z "$iddir" ] || rm -rf "$iddir"
  [ -z "$tmp" ] || rm -rf "$tmp"
}
trap cleanup EXIT
trap 'fail "interrupted"' HUP INT TERM

if [ "$identity" = - ]; then
  on_ram "$run_dir" || fail "$run_dir is not tmpfs: refusing to put the private key on a disk"
  iddir=$(mktemp -d "$run_dir/server-kit-restore-key.XXXXXX") || fail "mktemp in $run_dir failed"
  chmod 700 "$iddir"
  cat >"$iddir/identity" || fail "reading the key from stdin failed"
  [ -s "$iddir/identity" ] || fail "no key on stdin"
  identity=$iddir/identity
else
  [ -f "$identity" ] && [ -r "$identity" ] || fail "cannot read the identity file"
  on_ram "$identity" ||
    fail "the identity file is on a disk; pipe the key in instead: ssh root@<server> $0 $name - < <key file>"
fi
env_file=$BACKUP_D/$name.env
[ -f "$env_file" ] || fail "no $env_file"
load_env "$env_file" || fail "bad $env_file"
[ -f "$RCLONE_CONF" ] || fail "no $RCLONE_CONF"
command -v age >/dev/null 2>&1 || fail "age is not installed"

mkdir -p "$WORK_ROOT"
chmod 700 "$WORK_ROOT"
tmp=$(mktemp -d "$WORK_ROOT/restore-$name.XXXXXX")
chmod 700 "$tmp"

# --- newest complete pair -----------------------------------------------------------------
src=$RCLONE_REMOTE/daily/$name
listing=$(rclone_run lsf -R --files-only "$src/") || fail "listing $src failed"
re="^[0-9]{4}-[0-9]{2}-[0-9]{2}/$name-[0-9]{8}T[0-9]{6}Z\\.(dump|counts)\\.age\$"
files=$(printf '%s\n' "$listing" | grep -E "$re" || true)
pair=
for c in $(printf '%s\n' "$files" | grep '\.counts\.age$' | sed 's/\.counts\.age$//' | awk -F/ '{ print $2 "/" $1 }' | sort -r); do
  p=${c#*/}/${c%%/*}   # back to <day>/<base>
  if printf '%s\n' "$files" | grep -Fqx "$p.dump.age"; then pair=$p; break; fi
done
[ -n "$pair" ] || fail "no complete backup (dump and counts) under $src"
base=${pair#*/}
echo "backup: $src/$pair"

RCLONE_WORK=$tmp RCLONE_WORK_RW=1
rclone_run copyto "$src/$pair.dump.age" "/work/$base.dump.age" || fail "download of the dump failed"
rclone_run copyto "$src/$pair.counts.age" "/work/$base.counts.age" || fail "download of the counts failed"

age -d -i "$identity" -o "$tmp/dump" "$tmp/$base.dump.age" 2>/dev/null ||
  fail "the dump does not decrypt with this identity (wrong key, or the file is damaged)"
age -d -i "$identity" -o "$tmp/counts" "$tmp/$base.counts.age" 2>/dev/null ||
  fail "the counts do not decrypt with this identity (wrong key, or the file is damaged)"
rm -f "$tmp/$base.dump.age" "$tmp/$base.counts.age"
valid_counts "$(cat "$tmp/counts")" || fail "the counts file is malformed"

# --- restore into a throwaway postgres ----------------------------------------------------
docker run -d --rm --name "$cname" --network none -e POSTGRES_HOST_AUTH_METHOD=trust \
  --mount "type=bind,src=$tmp/dump,dst=/restore.dump,readonly" "$PG_IMAGE" >/dev/null 2>&1 ||
  fail "could not start $PG_IMAGE"
# The image's first start runs a temporary server on the socket only; 127.0.0.1 answers once
# the real one is up.
i=0
until docker exec "$cname" pg_isready -q -h 127.0.0.1 -U postgres >/dev/null 2>&1; do
  i=$((i + 1)); [ $i -lt 120 ] || fail "the throwaway postgres did not start"
  sleep 1
done
pq() { docker exec -i "$cname" "$@" -h 127.0.0.1 -U postgres; }
pq createdb kit_restore >/dev/null 2>&1 || fail "createdb failed"
pq pg_restore -d kit_restore --no-owner --no-privileges --exit-on-error /restore.dump >/dev/null 2>"$tmp/restore.err" || {
  log "pg_restore: $(tail -n 3 "$tmp/restore.err" | cut -c 1-200)"
  fail "pg_restore failed"
}
count_sql | pq psql -X -q -At -v ON_ERROR_STOP=1 -d kit_restore >"$tmp/restored" 2>/dev/null || fail "counting the restored rows failed"
valid_counts "$(cat "$tmp/restored")" || fail "unexpected output from the restored row counts"

# --- compare ------------------------------------------------------------------------------
result=$(awk -F '\t' '
  FILENAME == ARGV[1] { b[$1] = $2; next }
  { r[$1] = $2 }
  END {
    for (k in b) {
      if (!(k in r)) print "FAIL " k " backup " b[k] ", missing after restore"
      else if (b[k] != r[k]) print "FAIL " k " backup " b[k] ", restored " r[k]
      else print "PASS " k " " b[k]
    }
    for (k in r) if (!(k in b)) print "FAIL " k " restored " r[k] ", not in the backup counts"
  }' "$tmp/counts" "$tmp/restored" | sort -k 2,2)
[ -z "$result" ] || printf '%s\n' "$result"
tables=$(printf '%s' "$result" | grep -c . || true)
if printf '%s\n' "$result" | grep -q '^FAIL '; then
  log "restore-check $name FAIL: $base"
  echo "FAIL overall"
  exit 1
fi
mkdir -p "$STATE_DIR"
date -u +%Y-%m-%d >"$STATE_DIR/restore-check-$name.new"
mv -f "$STATE_DIR/restore-check-$name.new" "$STATE_DIR/restore-check-$name"
log "restore-check $name PASS: $base ($tables tables)"
echo "PASS overall"
