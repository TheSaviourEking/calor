#!/bin/sh
# Static check of the GitHub Actions workflows' security properties (the repository is public).
#   sh deploy/test/workflows.sh
# Reads .github/workflows with yq (mikefarah/yq, run in Docker, read-only mount); changes nothing.
# Checks:
#   - the old PM2 deploys are gone and nothing in .github names VPS_* or pm2;
#   - no pull_request_target anywhere;
#   - every `uses:` is a local workflow (./) or pinned to a full 40-hex commit sha;
#   - no `${{ ... }}` inside any `run:` block (values reach scripts only through env:);
#   - no `set -x` and no `cat` of the key or known_hosts;
#   - every workflow: permissions contents: read only; every job that runs steps has a timeout;
#   - Deploy Calor staging: the fork gate (a passed CI push to staging in this repository), the
#     checkout of workflow_run.head_sha, the is-ancestor check against origin/staging;
#   - Deploy Calor production: workflow_dispatch only, the job only from main;
#   - both deploys: concurrency deploy-calor-<env> without cancelling, the key removed if: always();
#     the ship step (run with a stub ship.sh) refuses a DEPLOY_HOST that holds a line break;
#   - CI: only pull request runs cancel (a workflow_call or push run never does).
# Single quotes around ${{ }} and sh -c scripts are on purpose.
# shellcheck disable=SC2016
set -eu

root=$(cd "$(dirname "$0")/../.." && pwd -P)
wf=$root/.github/workflows
yq_img=mikefarah/yq:4.54.3
stg=.github/workflows/deploy-calor-staging.yml
prd=.github/workflows/deploy-calor-production.yml
ci=.github/workflows/ci.yml

fails=0
pass() { echo "PASS: $*"; }
fail() { echo "FAIL: $*"; fails=$((fails + 1)); }
check() { # check <description> <command...>
  d=$1; shift
  if "$@"; then pass "$d"; else fail "$d"; fi
}
yq() { # yq <expression> <file relative to the repo root>
  docker run --rm -v "$root:/r:ro" -w /r "$yq_img" "$@"
}
oneline() { tr '\n' ' ' | tr -s ' '; }
nl=$(printf '\nx'); nl=${nl%x}
cr=$(printf '\r')
# ships <run script> <DEPLOY_HOST>: runs the step's script as GitHub does (bash -e), in a temp dir
# with a stub deploy/ship.sh; true when the stub ran (the step would have shipped).
ships() {
  sd=$(mktemp -d "${TMPDIR:-/tmp}/wf-ship.XXXXXX")
  mkdir -p "$sd/deploy"
  printf '#!/bin/sh\n: > "%s/shipped"\n' "$sd" > "$sd/deploy/ship.sh"
  chmod 755 "$sd/deploy/ship.sh"
  (cd "$sd" && DEPLOY_HOST=$2 RUNNER_TEMP=$sd SHA12=000000000000 bash -e -c "$1" >/dev/null 2>&1) || true
  sr=1; [ -e "$sd/shipped" ] && sr=0
  rm -rf "$sd"
  return "$sr"
}
refuses() { ! ships "$@"; }

docker image inspect "$yq_img" >/dev/null 2>&1 || docker pull -q "$yq_img" >/dev/null

# --- the old deploys ------------------------------------------------------------------------------
check "deploy-prod.yml is gone" [ ! -e "$wf/deploy-prod.yml" ]
check "deploy-staging.yml is gone" [ ! -e "$wf/deploy-staging.yml" ]
check "nothing in .github names VPS_HOST, VPS_USER, VPS_SSH_KEY or pm2" \
  sh -c '! grep -rn -e VPS_HOST -e VPS_USER -e VPS_SSH_KEY -e pm2 "$0"' "$root/.github"
check "both new deploys exist" sh -c '[ -f "$0" ] && [ -f "$1" ]' "$root/$stg" "$root/$prd"

# --- every workflow ---------------------------------------------------------------------------------
check "no pull_request_target anywhere in .github" sh -c '! grep -rn pull_request_target "$0"' "$root/.github"

files=$(cd "$root" && ls .github/workflows/*.yml .github/workflows/*.yaml 2>/dev/null || true)
for f in $files; do
  uses=$(yq '.. | select(has("uses")) | .uses' "$f" 2>/dev/null || true)
  bad=$(printf '%s\n' "$uses" | grep -v '^$' | grep -Ev '^\./|^[A-Za-z0-9_.-]+/[A-Za-z0-9_./-]+@[0-9a-f]{40}$' || true)
  check "$f: every uses: is local or pinned to a 40-hex sha" [ -z "$bad" ]
  [ -z "$bad" ] || printf '  unpinned: %s\n' "$bad"
  # Every uses: line pinned to a sha carries a version comment.
  nocomment=$(grep -nE '^[[:space:]-]*uses:[[:space:]]*[^.][^ ]*@[0-9a-f]{40}[[:space:]]*$' "$root/$f" || true)
  check "$f: every pinned uses: has a version comment" [ -z "$nocomment" ]

  runs=$(yq '.jobs[].steps[]? | select(has("run")) | .run' "$f")
  check "$f: no \${{ }} inside any run: block" sh -c '! printf "%s\n" "$0" | grep -q "\${{"' "$runs"
  check "$f: no \${{ secrets. or \${{ vars. inside any run: block" \
    sh -c '! printf "%s\n" "$0" | grep -Eq "\\\$\{\{[[:space:]]*(secrets|vars)\."' "$runs"
  check "$f: no set -x" sh -c '! printf "%s\n" "$0" | grep -Eq "set -[a-wyz]*x|set -o xtrace"' "$runs"
  check "$f: never cats the key or known_hosts" \
    sh -c '! printf "%s\n" "$0" | grep -Eq "cat[^|;]*(deploy_key|known_hosts|DEPLOY_SSH_KEY|DEPLOY_KNOWN_HOSTS)"' "$runs"

  check "$f: top-level permissions are contents: read only" \
    [ "$(yq -o=json -I=0 '.permissions' "$f")" = '{"contents":"read"}' ]
  jobperms=$(yq -o=json -I=0 '[.jobs[] | select(has("permissions")) | .permissions] | unique' "$f")
  check "$f: job permissions, where set, are contents: read only" \
    sh -c '[ "$0" = "[]" ] || [ "$0" = "[{\"contents\":\"read\"}]" ]' "$jobperms"
  check "$f: every job that runs steps has timeout-minutes" \
    [ "$(yq '[.jobs[] | select(has("uses") | not) | select(has("timeout-minutes") | not)] | length' "$f")" = 0 ]
done

# --- Deploy Calor staging ---------------------------------------------------------------------------
check "staging: triggers are workflow_run (CI, completed, staging) and workflow_dispatch only" \
  [ "$(yq -o=json -I=0 '.on' "$stg")" = '{"workflow_run":{"workflows":["CI"],"types":["completed"],"branches":["staging"]},"workflow_dispatch":null}' ]
gate=$(yq '.jobs.deploy.if' "$stg" | oneline)
for clause in \
  "github.event.workflow_run.conclusion == 'success'" \
  "github.event.workflow_run.event == 'push'" \
  "github.event.workflow_run.head_branch == 'staging'" \
  "github.event.workflow_run.head_repository.full_name == github.repository"; do
  check "staging: deploy gate holds $clause" sh -c 'case "$0" in *"$1"*) ;; *) exit 1 ;; esac' "$gate" "$clause"
done
check "staging: the gate starts with !cancelled(), not always() (a cancelled run does not deploy)" \
  sh -c 'case "$0" in "!cancelled() && "*) ;; *) exit 1 ;; esac' "$gate"
check "staging: the fork gate is one conjunction with event_name == 'workflow_run'" \
  sh -c 'case "$0" in *"(github.event_name == '"'"'workflow_run'"'"' && github.event.workflow_run.conclusion == '"'"'success'"'"' && github.event.workflow_run.event == '"'"'push'"'"' && github.event.workflow_run.head_branch == '"'"'staging'"'"' && github.event.workflow_run.head_repository.full_name == github.repository)"*) ;; *) exit 1 ;; esac' "$gate"
check "staging: a run by hand deploys only from staging after CI passed" \
  sh -c 'case "$0" in *"github.event_name == '"'"'workflow_dispatch'"'"' && github.ref == '"'"'refs/heads/staging'"'"' && needs.ci.result == '"'"'success'"'"'"*) ;; *) exit 1 ;; esac' "$gate"
check "staging: checks out workflow_run.head_sha" \
  [ "$(yq '.jobs.deploy.steps[0].with.ref' "$stg")" = '${{ github.event.workflow_run.head_sha || github.sha }}' ]
check "staging: checks the commit is on origin/staging before building" \
  sh -c 'printf "%s\n" "$0" | grep -q "git merge-base --is-ancestor \"\$WANT_SHA\" origin/staging"' \
  "$(yq '.jobs.deploy.steps[] | select(.name == "The commit (must be on staging)") | .run' "$stg")"
check "staging: environment staging" [ "$(yq '.jobs.deploy.environment' "$stg")" = staging ]

# --- Deploy Calor production ------------------------------------------------------------------------
check "production: workflow_dispatch only" [ "$(yq -o=json -I=0 '.on' "$prd")" = '{"workflow_dispatch":null}' ]
check "production: deploy job only from main" [ "$(yq '.jobs.deploy.if' "$prd")" = "github.ref == 'refs/heads/main'" ]
check "production: deploy needs CI" [ "$(yq '.jobs.deploy.needs' "$prd")" = ci ]
check "production: CI is ci.yml" [ "$(yq '.jobs.ci.uses' "$prd")" = ./.github/workflows/ci.yml ]
check "production: environment production" [ "$(yq '.jobs.deploy.environment' "$prd")" = production ]

# --- both deploys -----------------------------------------------------------------------------------
for pair in "$stg:staging" "$prd:production"; do
  f=${pair%%:*} e=${pair#*:}
  check "$e: concurrency deploy-calor-$e, not cancelled in progress" \
    [ "$(yq -o=json -I=0 '.concurrency' "$f")" = "{\"group\":\"deploy-calor-$e\",\"cancel-in-progress\":false}" ]
  check "$e: the last step removes the key if: always()" \
    sh -c '[ "$0" = "always()" ] && printf "%s" "$1" | grep -q "rm -f \"\$RUNNER_TEMP/deploy_key\" ~/.ssh/known_hosts"' \
    "$(yq '.jobs.deploy.steps[-1].if' "$f")" "$(yq '.jobs.deploy.steps[-1].run' "$f")"
  check "$e: builds for linux/amd64" \
    [ "$(yq '.jobs.deploy.steps[] | select(has("run")) | select(.run | test("build-images.sh")) | .env.BUILD_PLATFORM' "$f")" = linux/amd64 ]
  check "$e: ships to $e" sh -c 'printf "%s" "$0" | grep -q "deploy/ship.sh \"deploy@\$DEPLOY_HOST\" \"\$SHA12\" $1\$"' \
    "$(yq '.jobs.deploy.steps[] | select(has("run")) | .run' "$f")" "$e"
  # The ship step run as GitHub runs it (bash -e), with a stub deploy/ship.sh: it ships to a
  # good DEPLOY_HOST and refuses one with a line break, whichever line holds the good host.
  ship_run=$(yq '.jobs.deploy.steps[] | select(has("run")) | select(.run | test("deploy/ship.sh")) | .run' "$f")
  for h in 203.0.113.10 calo.example; do
    check "$e: ships to DEPLOY_HOST '$h'" ships "$ship_run" "$h"
  done
  check "$e: refuses a DEPLOY_HOST of two lines, the first good" refuses "$ship_run" "203.0.113.10${nl}evil"
  check "$e: refuses a DEPLOY_HOST of two lines, the second good" refuses "$ship_run" "evil${nl}203.0.113.10"
  check "$e: refuses a DEPLOY_HOST with a trailing newline" refuses "$ship_run" "203.0.113.10${nl}"
  check "$e: refuses a DEPLOY_HOST with a trailing CR" refuses "$ship_run" "203.0.113.10${cr}"
  check "$e: refuses an empty DEPLOY_HOST" refuses "$ship_run" ""
done

# --- CI -----------------------------------------------------------------------------------------------
check "CI: cancel-in-progress only for pull_request" \
  [ "$(yq '.concurrency."cancel-in-progress"' "$ci")" = "\${{ github.event_name == 'pull_request' }}" ]
check "CI: any run but a pull request's has a group of its own (run id)" \
  sh -c 'case "$0" in *"github.event_name == '"'"'pull_request'"'"' && format('"'"'ci-pr-{0}'"'"', github.ref) || format('"'"'ci-{0}-{1}'"'"', github.event_name, github.run_id)"*) ;; *) exit 1 ;; esac' \
  "$(yq '.concurrency.group' "$ci")"

echo
if [ "$fails" -eq 0 ]; then echo "workflows: all checks passed"; else echo "workflows: $fails check(s) failed"; exit 1; fi
