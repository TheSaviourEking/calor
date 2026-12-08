#!/bin/sh
# The backup test proper; run by kit/test/backup.sh inside docker:29-dind, as root, with the kit
# at /kit. Not for a server.
set -eu
fails=0
pass() { echo "PASS: $*"; }
fail() { echo "FAIL: $*"; fails=$((fails + 1)); }
check() { desc=$1; shift; if "$@"; then pass "$desc"; else fail "$desc"; fi; }

apk add -q --no-cache age >/dev/null 2>&1 || { echo "apk add age failed"; exit 1; }

B=/kit/backup.sh
R=/kit/restore-check.sh
remote=/srv/kittest-remote
bucket=$remote/kittest-bucket
ok=/var/lib/server-kit/backup-kt.ok
rcfile=/var/lib/server-kit/restore-check-kt
pw='s3cret@pw'
day=$(date -u +%Y-%m-%d)

mkdir -p /etc/server-kit/backup.d /var/lib/server-kit "$remote" /tmp/shim
chmod 700 /etc/server-kit /etc/server-kit/backup.d
printf '[kt]\ntype = local\n' >/etc/server-kit/rclone.conf
chmod 600 /etc/server-kit/rclone.conf
export SERVER_KIT_TEST_RCLONE_DIR=$remote
# A real tmpfs stands in for the server's /run (dind's own /run is not tmpfs, and dockerd uses it).
mkdir -p /tmp/ktrun && mount -t tmpfs -o mode=755 tmpfs /tmp/ktrun
export SERVER_KIT_TEST_RUN_DIR=/tmp/ktrun

# A database with two tables in two schemas, its port published on the dind host for PG_URL.
docker run -d --name kt-pg -e POSTGRES_PASSWORD="$pw" -p 127.0.0.1:55432:5432 postgres:17.6-alpine >/dev/null
# A second postgres whose pg_dump is a shim (mode in /shim/mode): trunc, empty, fail, failfull.
cat >/tmp/shim/pg_dump <<'EOF'
#!/bin/sh
case $(cat /shim/mode) in
  trunc) /usr/local/bin/pg_dump "$@" | head -c 200; exit 0 ;;
  empty) exit 0 ;;
  fail) /usr/local/bin/pg_dump "$@" | head -c 200; exit 1 ;;
  failfull) /usr/local/bin/pg_dump "$@"; exit 1 ;;
esac
EOF
chmod 755 /tmp/shim/pg_dump
docker run -d --name kt-shim -e POSTGRES_PASSWORD=x -v /tmp/shim:/shim:ro \
  -e PATH=/shim:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin postgres:17.6-alpine >/dev/null
for c in kt-pg kt-shim; do
  i=0
  until docker exec "$c" pg_isready -q -h 127.0.0.1 -U postgres 2>/dev/null; do
    i=$((i + 1)); [ $i -lt 60 ] || { echo "$c did not start"; exit 1; }
    sleep 1
  done
done
docker exec kt-pg psql -q -U postgres -c "
  CREATE TABLE items (id int PRIMARY KEY, name text);
  INSERT INTO items SELECT g, 'item ' || g FROM generate_series(1, 3) g;
  CREATE SCHEMA shop;
  CREATE TABLE shop.orders (id int PRIMARY KEY, total numeric);
  INSERT INTO shop.orders SELECT g, g * 10 FROM generate_series(1, 5) g;" >/dev/null

# Classic keys, as the runbooks make them: -pq=false where this age knows it (1.3 and later make
# post-quantum keys by default), plain age-keygen on older ones, which only make classic keys.
pq=
age-keygen -h 2>&1 | grep -q -- '-pq=false' && pq=-pq=false
# shellcheck disable=SC2086 # $pq is empty or one word
age-keygen $pq -o /root/key.txt 2>/dev/null
rec=$(age-keygen -y /root/key.txt)
# shellcheck disable=SC2086
age-keygen $pq -o /root/other-key.txt 2>/dev/null
check "the test key is a classic age1 key, the shape backup.sh accepts" \
  sh -c 'printf "%s\n" "$0" | grep -Eqx "age1[02-9ac-hj-np-z]{58}"' "$rec"

envf() { # envf <name> <lines>: writes backup.d/<name>.env, mode 600
  printf '%s\n' "$2" >"/etc/server-kit/backup.d/$1.env"
  chmod 600 "/etc/server-kit/backup.d/$1.env"
}
base_env="PG_CONTAINER=kt-pg
PG_DB=postgres
PG_USER=postgres
AGE_RECIPIENT=$rec
RCLONE_REMOTE=kt:kittest-bucket"
envf kt "# test database
$base_env"

run() { out=$("$@" 2>&1) && rc=0 || rc=$?; printf '%s\n' "$out" | sed 's/^/  | /'; }
nfiles() { find "$bucket" -type f 2>/dev/null | wc -l | tr -d ' '; }
workempty() { [ -z "$(ls -A /srv/backups 2>/dev/null)" ]; }
says() { printf '%s' "$out" | grep -q "$1"; }

echo "== backup: only .age files uploaded, nothing left in the work dir"
run sh "$B" kt
check "exit 0" [ "$rc" -eq 0 ]
d=$bucket/daily/kt/$day
check "two files in daily/kt/$day" [ "$(find "$d" -type f | wc -l)" -eq 2 ]
check "both named kt-<UTC stamp>.{dump,counts}.age" \
  [ "$(find "$d" -type f | grep -Ec '/kt-[0-9]{8}T[0-9]{6}Z\.(dump|counts)\.age$')" -eq 2 ]
enc=1
for f in "$d"/*; do [ "$(head -c 21 "$f")" = "age-encryption.org/v1" ] || enc=0; grep -q PGDMP "$f" && enc=0; done
check "every uploaded file is age-encrypted, no plaintext dump" [ "$enc" = 1 ]
check "nothing left in /srv/backups" workempty
check "/srv/backups is mode 700" [ "$(stat -c %a /srv/backups)" = 700 ]
check "$ok touched" [ -f "$ok" ]
check "decrypted counts are the two tables" \
  [ "$(age -d -i /root/key.txt "$d"/*.counts.age)" = "$(printf 'public.items\t3\nshop.orders\t5')" ]
first=$(find "$d" -name '*.dump.age' 2>/dev/null || true)
check "the dump decrypts to a custom-format archive" sh -c 'age -d -i /root/key.txt "$0" | head -c 5 | grep -q PGDMP' "$first"

echo "== second run the same day: a second pair, no collision"
sleep 1
run sh "$B" kt
check "exit 0" [ "$rc" -eq 0 ]
check "four files in daily/kt/$day" [ "$(find "$d" -type f | wc -l)" -eq 4 ]
check "first dump unchanged" [ -f "$first" ]

echo "== restore-check: PASS, the key on stdin"
rm -f "$rcfile"
run sh "$R" kt - </root/key.txt
check "exit 0" [ "$rc" -eq 0 ]
check "PASS public.items 3" says '^PASS public.items 3$'
check "PASS shop.orders 5" says 'PASS shop.orders 5'
check "PASS overall" says 'PASS overall'
check "$rcfile holds today's date" [ "$(cat "$rcfile" 2>/dev/null)" = "$day" ]
check "no restore container left" [ -z "$(docker ps -aq --filter name=server-kit-restore)" ]
check "nothing left in /srv/backups" workempty
check "the key's tmpfs dir is gone" [ -z "$(ls -A /tmp/ktrun)" ]
check "the key never printed" sh -c '! printf "%s" "$0" | grep -q AGE-SECRET-KEY' "$out"

echo "== restore-check: where the key may come from"
rm -f "$rcfile"
run sh "$R" kt /root/key.txt
check "a key file on a disk: refused, exit 1, points to -" sh -c '[ "$0" -eq 1 ] && printf "%s" "$1" | grep -q "on a disk; pipe the key in" && [ ! -e "$2" ]' "$rc" "$out" "$rcfile"
ln -s /root/key.txt /tmp/ktrun/link.txt
run sh "$R" kt /tmp/ktrun/link.txt
check "a tmpfs symlink to a disk file: refused" [ "$rc" -eq 1 ]
rm -f /tmp/ktrun/link.txt
cp /root/key.txt /tmp/ktrun/key.txt
run sh "$R" kt /tmp/ktrun/key.txt
check "a key file on tmpfs: PASS" sh -c '[ "$0" -eq 0 ] && printf "%s" "$1" | grep -q "PASS overall"' "$rc" "$out"
check "a key file given by path is left where it is" [ -f /tmp/ktrun/key.txt ]
rm -f /tmp/ktrun/key.txt
mkdir -p /root/notmpfs
SERVER_KIT_TEST_RUN_DIR=/root/notmpfs run sh "$R" kt - </root/key.txt
check "- when the run dir is not tmpfs: refused, nothing written there" sh -c '[ "$0" -eq 1 ] && printf "%s" "$1" | grep -q "is not tmpfs" && [ -z "$(ls -A /root/notmpfs)" ]' "$rc" "$out"
run sh "$R" kt - </dev/null
check "- with nothing on stdin: refused, tmpfs dir gone" sh -c '[ "$0" -eq 1 ] && [ -z "$(ls -A /tmp/ktrun)" ]' "$rc"
check "nothing left in /srv/backups" workempty

echo "== restore-check: newest complete pair, count mismatch and missing table"
newest=$(find "$d" -name '*.dump.age' | sort | tail -n 1)
cp "$newest" "$d/kt-29991231T000000Z.dump.age"
printf 'public.items\t3\nshop.orders\t6\nshop.ghost\t1\n' | age -r "$rec" >"$d/kt-29991231T000000Z.counts.age"
cp "$newest" "$d/kt-29991231T000001Z.dump.age"   # dump without counts: incomplete, skipped
rm -f "$rcfile"
run sh "$R" kt - </root/key.txt
check "exit 1" [ "$rc" -eq 1 ]
check "takes the newest complete pair" says 'kt-29991231T000000Z$'
check "PASS public.items" says '^PASS public.items 3$'
check "FAIL shop.orders (6 vs 5)" says '^FAIL shop.orders backup 6, restored 5$'
check "FAIL shop.ghost missing after restore" says '^FAIL shop.ghost backup 1, missing after restore$'
check "FAIL overall" says 'FAIL overall'
check "$rcfile not written" [ ! -e "$rcfile" ]
rm -f "$d"/kt-29991231T*

echo "== restore-check: a table only in the restore is FAIL"
printf 'public.items\t3\n' | age -r "$rec" >"$d/kt-29991231T000000Z.counts.age"
cp "$newest" "$d/kt-29991231T000000Z.dump.age"
run sh "$R" kt - </root/key.txt
check "exit 1, FAIL shop.orders not in the backup counts" sh -c '[ "$0" -eq 1 ] && printf "%s" "$1" | grep -q "^FAIL shop.orders restored 5, not in the backup counts$"' "$rc" "$out"
rm -f "$d"/kt-29991231T*

echo "== restore-check: wrong identity"
run sh "$R" kt - </root/other-key.txt
check "exit 1, FAIL overall" sh -c '[ "$0" -eq 1 ] && printf "%s" "$1" | grep -q "FAIL overall"' "$rc" "$out"

echo "== restore-check: one flipped byte in the uploaded dump"
cp "$newest" /tmp/newest.bak
size=$(wc -c <"$newest")
off=$((size / 2))
b=$(dd if="$newest" bs=1 skip="$off" count=1 2>/dev/null | od -An -tu1 | tr -d ' ')
printf '%b' "$(printf '\\0%03o' $(((b + 1) % 256)))" | dd of="$newest" bs=1 seek="$off" count=1 conv=notrunc 2>/dev/null
check "the file really changed" sh -c '! cmp -s "$0" "$1"' "$newest" /tmp/newest.bak
rm -f "$rcfile"
run sh "$R" kt - </root/key.txt
check "exit 1" [ "$rc" -eq 1 ]
check "FAIL overall" says 'FAIL overall'
check "$rcfile not written" [ ! -e "$rcfile" ]
check "nothing left in /srv/backups" workempty
cp /tmp/newest.bak "$newest"

check_failed() { # check_failed <what>: exit 1, nothing uploaded, no .ok, empty work dir
  check "$1: exit 1" [ "$rc" -eq 1 ]
  check "$1: nothing uploaded" [ "$(nfiles)" -eq "$before" ]
  check "$1: no .ok" [ ! -e "$ok" ]
  check "$1: nothing left in /srv/backups" workempty
}

echo "== AGE_RECIPIENT unset"
before=$(nfiles); rm -f "$ok"
envf kt "$(printf '%s\n' "$base_env" | grep -v AGE_RECIPIENT)"
run sh "$B" kt
check_failed "no AGE_RECIPIENT"
check "says AGE_RECIPIENT is not set" says 'AGE_RECIPIENT is not set'

echo "== wrong database name"
envf kt "$(printf '%s\n' "$base_env" | sed 's/^PG_DB=.*/PG_DB=nope/')"
run sh "$B" kt
check_failed "PG_DB=nope"

echo "== pg_dump fails (exit 1, partial output)"
shimenv=$(printf '%s\n' "$base_env" | sed 's/^PG_CONTAINER=.*/PG_CONTAINER=kt-shim/')
envf kt "$shimenv"
echo fail >/tmp/shim/mode
run sh "$B" kt
check_failed "pg_dump exit 1"
check "says pg_dump failed" says 'pg_dump failed'

echo "== pg_dump exits 1 after a complete dump (age and the check succeed)"
echo failfull >/tmp/shim/mode
run sh "$B" kt
check_failed "pg_dump exit 1, full output"
check "says pg_dump failed" says 'pg_dump failed'

echo "== pg_dump exits 0 with a truncated dump"
echo trunc >/tmp/shim/mode
run sh "$B" kt
check_failed "truncated dump"
check "says truncated" says 'truncated'

echo "== pg_dump exits 0 with no output"
echo empty >/tmp/shim/mode
run sh "$B" kt
check_failed "empty dump"

echo "== backup.d files are data: unknown key, shell in a value, loose mode"
envf kt "$base_env
FOO=bar"
run sh "$B" kt
check_failed "unknown key"
check "says unknown key" says 'unknown key'
rm -f /tmp/pwned
envf kt "$(printf '%s\n' "$base_env" | sed 's/^PG_DB=.*/PG_DB=x; touch \/tmp\/pwned/')"
run sh "$B" kt
check_failed "PG_DB=x; touch /tmp/pwned"
check "nothing executed (/tmp/pwned absent)" [ ! -e /tmp/pwned ]
# shellcheck disable=SC2016 # the $(...) is meant literally: it must never run
envf kt "$(printf '%s\n' "$base_env" | sed 's/^PG_DB=.*/PG_DB=$(touch \/tmp\/pwned)/')"
run sh "$B" kt
check "PG_DB=\$(touch /tmp/pwned): refused, nothing executed" sh -c '[ "$0" -eq 1 ] && [ ! -e /tmp/pwned ]' "$rc"
envf kt "$base_env
PG_DB=other"
run sh "$B" kt
check "a repeated key is refused" sh -c '[ "$0" -eq 1 ] && printf "%s" "$1" | grep -q "given twice"' "$rc" "$out"
envf kt "$base_env"; chmod 620 /etc/server-kit/backup.d/kt.env
run sh "$B" kt
check "a group-writable backup.d file is refused" [ "$rc" -eq 1 ]
envf kt "$(printf '%s\n' "$base_env" | sed 's/^RCLONE_REMOTE=.*/RCLONE_REMOTE=kt:..\/etc/')"
run sh "$B" kt
check "RCLONE_REMOTE=kt:../etc is refused" [ "$rc" -eq 1 ]
envf kt "$base_env"

echo "== arguments"
for a in '../x' '-h' '--help' 'Kt' 'a/b' ''; do
  run sh "$B" "$a"
  check "backup.sh '$a': refused (exit 2)" [ "$rc" -eq 2 ]
done
run sh "$B" kt extra
check "two arguments: refused (exit 2)" [ "$rc" -eq 2 ]
run sh "$B" missing
check "no backup.d file: exit 1" [ "$rc" -eq 1 ]
run sh "$R" kt
check "restore-check with one argument: exit 2" [ "$rc" -eq 2 ]
run sh "$R" ../x /root/key.txt
check "restore-check '../x': exit 2" [ "$rc" -eq 2 ]
check "after all refusals: nothing uploaded, no .ok" sh -c '[ "$(find "$0" -type f | wc -l)" -eq "$1" ] && [ ! -e "$2" ]' "$bucket" "$before" "$ok"

echo "== the 1st of a month: daily and monthly"
SERVER_KIT_TEST_NOW=20250101T033000Z run sh "$B" kt
check "exit 0" [ "$rc" -eq 0 ]
check "daily/kt/2025-01-01 has the pair" [ "$(find "$bucket/daily/kt/2025-01-01" -type f | wc -l)" -eq 2 ]
check "monthly/kt/2025-01 has the pair" [ "$(find "$bucket/monthly/kt/2025-01" -type f -name 'kt-20250101T033000Z.*.age' | wc -l)" -eq 2 ]
SERVER_KIT_TEST_NOW=20250102T033000Z run sh "$B" kt
check "the 2nd: daily only" sh -c '[ "$0" -eq 0 ] && [ ! -e "$1/monthly/kt/2025-01/kt-20250102T033000Z.dump.age" ] && [ -e "$1/daily/kt/2025-01-02/kt-20250102T033000Z.dump.age" ]' "$rc" "$bucket"
cp "$bucket/daily/kt/2025-01-02/kt-20250102T033000Z.dump.age" /tmp/d0102
SERVER_KIT_TEST_NOW=20250102T033000Z run sh "$B" kt
check "same second twice: refused (--immutable), first pair kept unchanged" sh -c '[ "$0" -eq 1 ] && [ "$(find "$1/daily/kt/2025-01-02" -type f | wc -l)" -eq 2 ] && cmp -s "$1/daily/kt/2025-01-02/kt-20250102T033000Z.dump.age" /tmp/d0102' "$rc" "$bucket"
check "nothing left in /srv/backups" workempty

echo "== no name: every backup.d file; PG_SCHEMA; PG_URL with a password"
envf kt2 "PG_CONTAINER=kt-pg
PG_DB=postgres
PG_USER=postgres
PG_SCHEMA=shop
AGE_RECIPIENT=$rec
RCLONE_REMOTE=kt:kittest-bucket/nested/path"
envf kt-url "PG_URL=postgresql://postgres:s3cret%40pw@127.0.0.1:55432/postgres?sslmode=disable
AGE_RECIPIENT=$rec
RCLONE_REMOTE=kt:kittest-bucket"
rm -f /var/lib/server-kit/backup-*.ok
run sh "$B"
check "exit 0" [ "$rc" -eq 0 ]
check "kt, kt2 and kt-url each touched .ok" sh -c 'for n in kt kt2 kt-url; do [ -f /var/lib/server-kit/backup-$n.ok ] || exit 1; done'
check "kt2 went under the remote path" [ "$(find "$bucket/nested/path/daily/kt2/$day" -type f | wc -l)" -eq 2 ]
check "kt2 counts only schema shop" sh -c '[ "$(age -d -i /root/key.txt "$0"/*.counts.age)" = "$(printf "shop.orders\t5")" ]' "$bucket/nested/path/daily/kt2/$day"
check "the password never printed" sh -c '! printf "%s" "$0" | grep -q s3cret' "$out"
run sh "$R" kt2 - </root/key.txt
check "restore-check kt2 (PG_SCHEMA): PASS" sh -c '[ "$0" -eq 0 ] && printf "%s" "$1" | grep -q "^PASS shop.orders 5$"' "$rc" "$out"
run sh "$R" kt-url - </root/key.txt
check "restore-check kt-url (PG_URL): PASS, two tables" sh -c '[ "$0" -eq 0 ] && [ "$(printf "%s" "$1" | grep -c "^PASS [a-z]*\\.")" -eq 2 ]' "$rc" "$out"
envf kt-url "PG_URL=postgresql://postgres:wrongpw123@127.0.0.1:55432/postgres
AGE_RECIPIENT=$rec
RCLONE_REMOTE=kt:kittest-bucket"
rm -f /var/lib/server-kit/backup-kt-url.ok
run sh "$B" kt-url
check "PG_URL with a wrong password: exit 1, no .ok, nothing printed of it" \
  sh -c '[ "$0" -eq 1 ] && [ ! -e /var/lib/server-kit/backup-kt-url.ok ] && ! printf "%s" "$1" | grep -q wrongpw123' "$rc" "$out"
check "nothing left in /srv/backups" workempty
check "only the test databases are running (no stray backup containers)" \
  [ "$(docker ps -aq | wc -l)" -eq 2 ]

echo "== backup.example.env parses"
cp /kit/backup.example.env /tmp/example.env; chmod 600 /tmp/example.env
check "load_env accepts the example" sh -c '. /kit/backup-lib.sh && load_env /tmp/example.env'

echo
if [ "$fails" -eq 0 ]; then echo "backup: all passed"; else echo "backup: $fails failed"; exit 1; fi
