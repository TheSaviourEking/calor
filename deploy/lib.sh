# Shared shell functions for Calor's deploy scripts, sourced (not run) by deploy/ship.sh,
# rollout.sh, rollback.sh, run-job.sh and staging/preflight.sh. POSIX sh. The caller sets
# prog (its name, for messages) before sourcing.
#
# Paths derive from SRV_ROOT (default /srv): /srv/calor (live) and /srv/calor-staging, each
# with env (mode 600), release, release.previous, current -> releases/<sha12>, and
# releases/<sha12>/ (that commit's deploy/ and kit/) plus releases/deployed (every image tag
# deployed, oldest first, one per line; kit/cleanup.sh keeps the last 3).
#
# Overridable for tests only: SRV_ROOT, CALOR_BACKUP_CMD (rollout.sh), and
# CALOR_PROJECT_PREFIX, which must start with calortest- and turns the projects into
# <prefix>calor and <prefix>calor-staging.
#
# Settings: no function here prints a setting's value. Compose's stderr goes to /dev/null
# wherever it could carry one (an interpolation error quotes the line); failures are reported
# by step name. `docker compose config` output holds every secret: kept in a variable or a
# pipe, never printed.
# shellcheck disable=SC2034 # env_setup's variables are read by the scripts that source this

SRV_ROOT=${SRV_ROOT:-/srv}
case "$SRV_ROOT" in
  /*) ;;
  *) echo "${prog:-deploy}: SRV_ROOT must be an absolute path" >&2; exit 2 ;;
esac
case "$SRV_ROOT" in
  *[!A-Za-z0-9/._-]*) echo "${prog:-deploy}: SRV_ROOT may hold only letters, digits and / . _ -" >&2; exit 2 ;;
esac
CALOR_IMAGES="calor-web calor-chat calor-stream"
# Seconds compose waits for a service to become healthy.
CALOR_WAIT_TIMEOUT=180

say() { echo "$prog: $*"; }
# Refused before anything changed.
refuse() {
  echo "$prog: $*" >&2
  exit 2
}
# Failed (something may have changed; the message says what).
fail() {
  echo "$prog: $*" >&2
  exit 1
}

# valid_sha <s>: exactly 12 lowercase hex digits.
valid_sha() {
  [ "${#1}" -eq 12 ] || return 1
  case "$1" in *[!0-9a-f]*) return 1 ;; esac
  return 0
}

# valid_tag <s>: what a deployed/release entry may hold.
valid_tag() {
  [ -n "$1" ] || return 1
  case "$1" in *[!A-Za-z0-9_.-]*) return 1 ;; esac
  return 0
}

# env_setup <production|staging>: sets env_name, project, env_dir, env_file, compose_rel
# (the compose file inside a release dir), site_name (also the site file's base name),
# edge_net and tag_prefix. Returns 1 for any other name.
env_setup() {
  case "$1" in
    production)
      project=calor env_dir=$SRV_ROOT/calor compose_rel=deploy/compose.yml
      site_name=calor edge_net=edge-calor tag_prefix=
      ;;
    staging)
      project=calor-staging env_dir=$SRV_ROOT/calor-staging compose_rel=deploy/staging/compose.yml
      site_name=calor-staging edge_net=edge-calor-staging tag_prefix=staging-
      ;;
    *) return 1 ;;
  esac
  env_name=$1
  env_file=$env_dir/env
  if [ -n "${CALOR_PROJECT_PREFIX:-}" ]; then
    case "$CALOR_PROJECT_PREFIX" in
      calortest-*) ;;
      *) refuse "CALOR_PROJECT_PREFIX is for tests and must start with calortest-" ;;
    esac
    case "$CALOR_PROJECT_PREFIX" in
      *[!a-z0-9-]*) refuse "CALOR_PROJECT_PREFIX may hold only a-z, 0-9 and -" ;;
    esac
    project=$CALOR_PROJECT_PREFIX$project
  fi
  return 0
}

# tag_for <sha12>: the image tag of that sha in this environment.
tag_for() { echo "$tag_prefix$1"; }

# check_env_file: present, a regular file, readable, mode 600. Refuses otherwise.
check_env_file() {
  [ -f "$env_file" ] || refuse "no env file $env_file (see deploy/env.example)"
  [ -r "$env_file" ] || refuse "cannot read $env_file"
  case "$(ls -ld "$env_file" 2>/dev/null)" in
    -rw-------*) ;;
    *) refuse "$env_file must be mode 600 (chmod 600 $env_file)" ;;
  esac
}

# images_missing <tag>: prints the first of the three images not loaded for <tag>, if any.
images_missing() {
  for i in $CALOR_IMAGES; do
    if ! docker image inspect "$i:$1" >/dev/null 2>&1; then
      echo "$i:$1"
      return 0
    fi
  done
}

# dc <release dir> <tag> <compose args...>: docker compose for this environment, with the
# release's compose file, the env file (for env_file and for --env-file) and CALOR_TAG.
dc() {
  dc_release=$1 dc_tag=$2
  shift 2
  CALOR_TAG=$dc_tag CALOR_ENV_FILE=$env_file docker compose -p "$project" \
    -f "$dc_release/$compose_rel" --env-file "$env_file" "$@"
}

# deploy_lock: one deploy or rollback at a time on this server, live and staging alike, on
# $SRV_ROOT/calor/.deploy.lock (fd 9, held until the calling shell exits). Waits up to
# CALOR_LOCK_WAIT seconds (default 1800) with `flock -n` retries, which util-linux and
# BusyBox flock both support (BusyBox has no -w). Without flock (macOS, tests) it runs
# unlocked, but only when SRV_ROOT is not /srv.
deploy_lock() {
  lock_wait=${CALOR_LOCK_WAIT:-1800}
  case "$lock_wait" in ''|*[!0-9]*) refuse "CALOR_LOCK_WAIT must be whole seconds" ;; esac
  if ! command -v flock >/dev/null 2>&1; then
    [ "$SRV_ROOT" != /srv ] || refuse "flock not found; refusing to deploy without the deploy lock"
    say "flock not found (test machine): running without the deploy lock"
    return 0
  fi
  [ -d "$SRV_ROOT/calor" ] || refuse "no $SRV_ROOT/calor (kit/setup.sh calor creates it)"
  exec 9>>"$SRV_ROOT/calor/.deploy.lock"
  lock_n=0
  until flock -n 9; do
    if [ "$lock_n" -eq 0 ]; then
      say "another deploy holds $SRV_ROOT/calor/.deploy.lock; waiting up to ${lock_wait}s"
    fi
    [ "$lock_n" -lt "$lock_wait" ] || refuse "another deploy still holds the lock after ${lock_wait}s; nothing changed"
    sleep 1
    lock_n=$((lock_n + 1))
  done
}

# with_timeout <seconds> <command...>: runs it, killed (TERM) after <seconds>; returns its
# status (non-zero on a timeout). timeout(1) where it exists (the server), otherwise a
# watchdog (macOS, tests).
with_timeout() {
  wt_secs=$1
  shift
  if command -v timeout >/dev/null 2>&1; then
    timeout "$wt_secs" "$@"
    return
  fi
  "$@" &
  wt_pid=$!
  ( sleep "$wt_secs" && kill -TERM "$wt_pid" ) >/dev/null 2>&1 &
  wt_dog=$!
  wt_rc=0
  wait "$wt_pid" || wt_rc=$?
  kill "$wt_dog" 2>/dev/null || true
  wait "$wt_dog" 2>/dev/null || true
  return "$wt_rc"
}

# write_atomic <file> <line>: the file holds exactly <line>, replaced in one rename.
write_atomic() {
  printf '%s\n' "$2" > "$1.new.$$"
  mv -f "$1.new.$$" "$1"
}

# replace_link <target> <link>: <link> points at <target>, replaced in one rename (never a
# moment without it). GNU mv -T, else macOS mv -h; both rename the link itself, never into
# the directory it points at.
replace_link() {
  rm -f "$2.new.$$"
  ln -s "$1" "$2.new.$$"
  if ! mv -T "$2.new.$$" "$2" 2>/dev/null; then
    mv -fh "$2.new.$$" "$2"
  fi
}

# record_release <sha12> <tag>: after a deploy or rollback: release.previous (the release
# before, when it differs), release, releases/deployed (appended unless it already ends with
# <tag>), current -> releases/<sha12>. Each file is replaced in one rename.
record_release() {
  rr_old=
  if [ -f "$env_dir/release" ]; then
    rr_old=$(cat "$env_dir/release")
    valid_tag "$rr_old" || rr_old=
  fi
  if [ -n "$rr_old" ] && [ "$rr_old" != "$2" ]; then
    write_atomic "$env_dir/release.previous" "$rr_old"
  fi
  write_atomic "$env_dir/release" "$2"
  rr_dep=$env_dir/releases/deployed
  if [ ! -f "$rr_dep" ] || [ "$(tail -n 1 "$rr_dep")" != "$2" ]; then
    if [ -f "$rr_dep" ]; then cp "$rr_dep" "$rr_dep.new.$$"; else : > "$rr_dep.new.$$"; fi
    printf '%s\n' "$2" >> "$rr_dep.new.$$"
    mv -f "$rr_dep.new.$$" "$rr_dep"
  fi
  replace_link "releases/$1" "$env_dir/current"
}

# recorded_release: sets rec_tag and rec_sha to the release recorded in <env dir>/release
# (empty on a first deploy, or when the file is unusable).
recorded_release() {
  rec_tag='' rec_sha=''
  [ -f "$env_dir/release" ] || return 0
  rec_tag=$(cat "$env_dir/release")
  rec_sha=${rec_tag#"$tag_prefix"}
  if ! valid_tag "$rec_tag" || ! valid_sha "$rec_sha" || [ "$(tag_for "$rec_sha")" != "$rec_tag" ] \
      || [ ! -f "$env_dir/current/$compose_rel" ]; then
    rec_tag='' rec_sha=''
  fi
}

# recovery: one sentence for a failure after the migration: the database is on the new
# schema, and the exact command that puts every copy back on the recorded release (explicit
# sha: never "the entry before the last", which may predate the schema).
recovery() {
  recorded_release
  if [ -n "$rec_sha" ]; then
    echo "the database is already on the schema of $1. To put every copy back on the recorded release $rec_tag (compatible with that schema): sh $env_dir/current/deploy/rollback.sh $env_name $rec_sha; or fix the cause and run this rollout again"
  else
    echo "the database is already on the schema of $1. No release is recorded (first deploy): fix the cause and run this rollout again"
  fi
}

# roll_services <release dir> <tag> [after-migrate]: the app services onto <tag>,
# health-checked. Live: one copy at a time (web, web2, chat, chat2, stream, stream2), so the
# other copy of each pair keeps serving. If the first copy of a pair fails, it is put back on
# the recorded release (compose file from <env dir>/current, same health wait); on a first
# deploy there is none, so it is stopped (not removed). The second copy is not touched, and
# nothing after it either. Staging: all three at once. Exits 1 on a failure. With
# after-migrate (rollout.sh), every failure message also gives the recovery command.
roll_services() {
  rs_release=$1 rs_tag=$2 rs_hint=
  [ "${3:-}" != after-migrate ] || rs_hint="; $(recovery "$rs_tag")"
  if [ "$env_name" = staging ]; then
    say "starting web, chat, stream on $rs_tag"
    dc "$rs_release" "$rs_tag" up -d --no-deps --no-build --wait --wait-timeout "$CALOR_WAIT_TIMEOUT" \
      web chat stream >/dev/null 2>&1 \
      || fail "web, chat or stream did not become healthy on $rs_tag ($(health_of web chat stream))$rs_hint"
    return 0
  fi
  for rs_pair in "web web2" "chat chat2" "stream stream2"; do
    rs_first=${rs_pair% *} rs_second=${rs_pair#* }
    for rs_svc in "$rs_first" "$rs_second"; do
      say "replacing $rs_svc with $rs_tag"
      if dc "$rs_release" "$rs_tag" up -d --no-deps --no-build --wait --wait-timeout "$CALOR_WAIT_TIMEOUT" \
          "$rs_svc" >/dev/null 2>&1; then
        continue
      fi
      rs_state=$(health_of "$rs_svc")
      if [ "$rs_svc" != "$rs_first" ]; then
        fail "$rs_svc did not become healthy on $rs_tag ($rs_state); $rs_first runs $rs_tag; nothing after it was changed$rs_hint"
      fi
      recorded_release
      if [ -z "$rec_tag" ]; then
        if dc "$rs_release" "$rs_tag" stop "$rs_svc" >/dev/null 2>&1; then
          fail "$rs_svc did not become healthy on $rs_tag ($rs_state); no release is recorded (first deploy), so $rs_svc was stopped (not removed); $rs_second and the rest were not touched$rs_hint"
        fi
        fail "!! $rs_svc did not become healthy on $rs_tag ($rs_state), and stopping it failed too: stop it by hand; $rs_second and the rest were not touched$rs_hint"
      fi
      if [ "$rec_tag" != "$rs_tag" ]; then
        say "putting $rs_svc back on the recorded release $rec_tag"
        if dc "$env_dir/current" "$rec_tag" up -d --no-deps --no-build --wait --wait-timeout "$CALOR_WAIT_TIMEOUT" \
            "$rs_svc" >/dev/null 2>&1; then
          fail "$rs_svc did not become healthy on $rs_tag ($rs_state); $rs_svc is back on $rec_tag, $rs_second still serves $rec_tag, nothing after it was changed$rs_hint"
        fi
        fail "!! $rs_svc did not become healthy on $rs_tag ($rs_state), and putting it back on $rec_tag FAILED too ($(health_of "$rs_svc")); $rs_second still serves $rec_tag, nothing after it was changed$rs_hint"
      fi
      fail "$rs_svc did not become healthy on $rs_tag, the recorded release ($rs_state); $rs_second was not touched$rs_hint"
    done
  done
}

# health_of <service...>: "<svc>: <state>/<health>" for each, from docker (no settings).
health_of() {
  ho_out=
  for ho_svc in "$@"; do
    ho_id=$(docker ps -aq --filter "label=com.docker.compose.project=$project" \
      --filter "label=com.docker.compose.service=$ho_svc" | head -n 1)
    if [ -n "$ho_id" ]; then
      ho_state=$(docker inspect -f '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{else}}no healthcheck{{end}}' "$ho_id" 2>/dev/null || echo unknown)
    else
      ho_state="no container"
    fi
    ho_out="$ho_out${ho_out:+, }$ho_svc: $ho_state"
  done
  echo "$ho_out"
}

# compose_env <service> <KEY>, `docker compose config --format json` on stdin: prints KEY's
# value in the service's environment as a raw JSON token ("..." or null), exactly as Compose
# printed it, still escaped. Returns 1 if the service has no such key. (Settle's
# deploy/lib.sh.) It relies on Compose's JSON layout (two-space indent, one entry per line);
# if that ever changes it finds nothing, and callers treat "nothing found" as a refusal.
compose_env() {
  awk -v svc="$1" -v k="$2" '
    $0 == "  \"services\": {" { insvcs = 1; next }
    insvcs && ($0 == "  }" || $0 == "  },") { insvcs = 0; next }
    insvcs && $0 == "    \"" svc "\": {" { insvc = 1; next }
    insvc && ($0 == "    }" || $0 == "    },") { insvc = 0; next }
    insvc && $0 == "      \"environment\": {" { inenv = 1; next }
    inenv && ($0 == "      }" || $0 == "      },") { inenv = 0; next }
    inenv && index($0, "        \"" k "\": ") == 1 {
      v = substr($0, length(k) + 13)
      sub(/,$/, "", v)
      print v
      found = 1
    }
    END { exit found ? 0 : 1 }'
}
