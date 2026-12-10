#!/bin/sh
# Runs one of Calor's timed jobs, on the server, as deploy (cron: deploy/calor-jobs.cron):
#   /srv/calor/current/deploy/run-job.sh production <job>
#   /srv/calor-staging/current/deploy/run-job.sh staging <job>   # staging: by hand only
# <job>: abandoned-cart, price-alerts, stock-alerts, gift-cards or unpaid-orders (anything else: exit 2).
# It POSTs to http://127.0.0.1:3000/api/cron/<job> from inside the running web container
# (`docker compose exec -T web bun -e ...`), with Authorization: Bearer <CRON_SECRET> read
# there from the container's own environment, so the secret never appears on this host's
# command line, in ps, or in any output. The request gives up after 10 minutes.
# Logs one line, `job=<job> env=<env> status=<HTTP status|nosecret|timeout|error>
# duration=<s>s`, to stdout and via `logger -t calor-job`. Nothing else.
# Exit: 0 when the job answered 2xx, 1 otherwise, 2 refused.
set -eu
prog=run-job
here=$(cd "$(dirname "$0")" && pwd -P)
# shellcheck source=deploy/lib.sh
. "$here/lib.sh"

[ $# -eq 2 ] || refuse "usage: run-job.sh <production|staging> <job>"
env_setup "$1" || refuse "environment must be production or staging"
case "$2" in
  abandoned-cart|price-alerts|stock-alerts|gift-cards|unpaid-orders) job=$2 ;;
  *) refuse "job must be one of abandoned-cart price-alerts stock-alerts gift-cards unpaid-orders" ;;
esac
check_env_file
tag=$(cat "$env_dir/release" 2>/dev/null || true)
valid_tag "$tag" || refuse "no valid $env_dir/release (nothing deployed?)"
current=$env_dir/current
[ -f "$current/$compose_rel" ] || refuse "no $current/$compose_rel"

# Prints exactly one word: the HTTP status, nosecret, timeout or error.
js="const s=process.env.CRON_SECRET;if(!s){console.log('nosecret');process.exit(3)}
fetch('http://127.0.0.1:3000/api/cron/$job',{method:'POST',headers:{authorization:'Bearer '+s},signal:AbortSignal.timeout(600000)})
.then(r=>{console.log(String(r.status));process.exit(r.ok?0:1)})
.catch(e=>{console.log(e&&e.name==='TimeoutError'?'timeout':'error');process.exit(1)})"

start=$(date +%s)
rc=0
out=$(dc "$current" "$tag" exec -T web bun -e "$js" 2>/dev/null) || rc=$?
end=$(date +%s)
status=$(printf '%s\n' "$out" | tail -n 1)
case "$status" in
  [1-5][0-9][0-9]|nosecret|timeout|error) ;;
  *) status=error ;;
esac
msg="job=$job env=$env_name status=$status duration=$((end - start))s"
echo "$msg"
logger -t calor-job -- "$msg" 2>/dev/null || true
case "$status" in 2??) [ "$rc" -eq 0 ] && exit 0 ;; esac
exit 1
