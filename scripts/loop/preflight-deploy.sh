#!/usr/bin/env bash
# Preflight safety gate + single-flight deploy wrapper for 《少年精灵王》.
# Guards against deploying dirty working trees, sibling-session red commits,
# broken changelogs, or failed 5-layer proof net checks.
#
# Usage:
#   ./scripts/loop/preflight-deploy.sh --dry-run --base <sha>    # Review against the verified deployed commit
#   ./scripts/loop/preflight-deploy.sh --dry-run --allow-branch  # Preflight inside a feature worktree
#   ./scripts/loop/preflight-deploy.sh --base <sha>              # Full gate + deploy + endpoint checks
#   ./scripts/loop/preflight-deploy.sh --allow-protected         # Authorized protected-file updates only

set -euo pipefail

usage() {
  sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'
}

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$REPO_ROOT"

# The same reservation is used by the local coverage and mutation commands.
if [[ "$OSTYPE" == darwin* && "${SNJLW_GUARD_PID:-}" != "$PPID" ]]; then
  exec node "$SCRIPT_DIR/local-budget.mjs" preflight /bin/bash "$SCRIPT_DIR/preflight-deploy.sh" "$@"
fi

DRY_RUN=0
ALLOW_BRANCH=0
DEPLOYED_BASE=""
ALLOW_PROTECTED=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --base)
      DEPLOYED_BASE="${2:?missing deployed commit}"
      shift 2
      ;;
    --allow-branch)
      ALLOW_BRANCH=1
      shift
      ;;
    --allow-protected)
      ALLOW_PROTECTED=1
      shift
      ;;
    *)
      echo "Unknown option: $1 (try --help)" >&2
      exit 1
      ;;
  esac
done

if [[ "$ALLOW_BRANCH" -eq 1 && "$DRY_RUN" -eq 0 ]]; then
  echo "Error: --allow-branch is only permitted together with --dry-run. Production deploys must come from main." >&2
  exit 1
fi

GIT_COMMON_DIR="$(git -C "$REPO_ROOT" rev-parse --path-format=absolute --git-common-dir)"
COMMON_ROOT="$(cd "$GIT_COMMON_DIR/.." && pwd)"

read_cfg() {
  node -e '
    const fs = require("node:fs");
    const [p1, p2, key, def] = process.argv.slice(1);
    let v = def;
    for (const p of [p1, p2]) {
      try {
        const obj = JSON.parse(fs.readFileSync(p, "utf8"));
        if (obj && obj[key] !== undefined && obj[key] !== "") { v = String(obj[key]); break; }
      } catch {}
    }
    process.stdout.write(v);
  ' "$REPO_ROOT/local/config/loop.json" "$COMMON_ROOT/local/config/loop.json" "$1" "$2"
}

MAIN_BRANCH="${SNJLW_MAIN_BRANCH:-$(read_cfg mainBranch main)}"
DEPLOY_SCRIPT="${SNJLW_DEPLOY_SCRIPT:-$(read_cfg deployScript "")}"
BASE_URL="${SNJLW_BASE_URL:-$(read_cfg baseUrl https://snjlw.z10.dev)}"

# Atomic single-flight lock (shared under main repo .shots/ so parallel worktrees serialize).
LOCK_ROOT="$COMMON_ROOT/.shots"
mkdir -p "$LOCK_ROOT"
LOCK_DIR="$LOCK_ROOT/deploy.lock"

acquire_lock() {
  if mkdir "$LOCK_DIR" 2>/dev/null; then
    echo "$$" > "$LOCK_DIR/pid"
    return 0
  fi
  if [[ -f "$LOCK_DIR/pid" ]]; then
    local old_pid
    old_pid="$(cat "$LOCK_DIR/pid" 2>/dev/null || true)"
    if [[ -n "$old_pid" && "$old_pid" =~ ^[0-9]+$ ]] && ! kill -0 "$old_pid" 2>/dev/null; then
      echo "Removing stale deploy lock (dead PID $old_pid)..."
      rm -rf "$LOCK_DIR"
      mkdir "$LOCK_DIR"
      echo "$$" > "$LOCK_DIR/pid"
      return 0
    fi
    echo "Error: another preflight/deploy is currently running (PID ${old_pid:-unknown})." >&2
  else
    echo "Error: deploy lock exists at $LOCK_DIR." >&2
  fi
  exit 1
}

cleanup_lock() {
  rm -rf "$LOCK_DIR" 2>/dev/null || true
}

acquire_lock
trap cleanup_lock EXIT

echo "=== [1/7] Git branch, cleanliness & baseline ==="
CUR_BRANCH="$(git branch --show-current)"
HEAD_SHA="$(git rev-parse HEAD)"
if [[ "$CUR_BRANCH" != "$MAIN_BRANCH" && "$ALLOW_BRANCH" -eq 0 ]]; then
  echo "Error: deploys must run from '$MAIN_BRANCH' (currently '${CUR_BRANCH:-DETACHED}')." >&2
  exit 1
fi

check_checkout() {
  local changes
  changes="$(git status --porcelain)"
  if [[ -n "$changes" || "$(git rev-parse HEAD)" != "$HEAD_SHA" || "$(git branch --show-current)" != "$CUR_BRANCH" ]]; then
    echo "Error: checkout changed or contains uncommitted files. Restart from a clean, stable commit." >&2
    exit 1
  fi
}
check_checkout

if [[ -n "$DEPLOYED_BASE" ]]; then
  BASE_REF="$(git rev-parse --verify --end-of-options "${DEPLOYED_BASE}^{commit}")"
  if ! git merge-base --is-ancestor "$BASE_REF" "$HEAD_SHA" || [[ "$BASE_REF" == "$HEAD_SHA" ]]; then
    echo "Error: the deployed base must precede the candidate." >&2
    exit 1
  fi
elif [[ "$CUR_BRANCH" != "$MAIN_BRANCH" ]]; then
  BASE_REF="$(git merge-base "$MAIN_BRANCH" HEAD)"
else
  echo "Error: supply --base <verified deployed commit>. A local version tag alone is not deployment evidence." >&2
  exit 1
fi
echo "Branch: $CUR_BRANCH | HEAD: $HEAD_SHA | Base: $BASE_REF"
git diff --shortstat "$BASE_REF" "$HEAD_SHA"

echo "=== [2/7] Validate releases/changelog.json ==="
node scripts/loop/validate-changelog.mjs
LATEST_VERSION="$(node -e '
  const fs = require("node:fs");
  const d = JSON.parse(fs.readFileSync("releases/changelog.json", "utf8"));
  process.stdout.write(d.releases[0].version);
')"
echo "Latest release version: $LATEST_VERSION"

# Local builds can use stand-ins. A release must have every reviewed island asset.
node --experimental-strip-types scripts/sync-exp1-assets.mjs --check
echo "=== [3/7] Build frontend & server ==="
npm run build

echo "=== [4/7] Run 5-layer safety net (proof net --all) & CSS collision gate ==="
node scripts/verify-css-collisions.mjs
node scripts/verify-slot-delete.mjs
node scripts/verify-retired-slot.mjs
node --experimental-strip-types scripts/verify-slot-effects.mjs
node scripts/verify-slot-credits.mjs
node --import tsx scripts/verify-v2-battle-save.mjs
node --import tsx scripts/verify-story-slots.mjs
if ! command -v proof >/dev/null 2>&1; then
  echo "Error: 'proof' CLI not found in PATH." >&2
  exit 1
fi
if [[ "$ALLOW_PROTECTED" -eq 0 ]]; then
  echo "Exam integrity check active (--base ${BASE_REF})"
  proof net --all --base "$BASE_REF"
else
  echo "Warning: --allow-protected skips proof --base. Verify authorization."
  proof net --all
fi

echo "=== [5/7] Maintenance browser regressions (fresh and fixture results are separate) ==="
node scripts/verify-ftue-bbox.mjs
node scripts/verify-ui-gallery.mjs
node scripts/verify-modals-l3.mjs
check_checkout

echo "=== Lint: no warnings ==="
npm run lint -- --max-warnings=0
check_checkout

if [[ "$CUR_BRANCH" != "$MAIN_BRANCH" ]]; then
  echo "BRANCH_CHECKS_ONLY: local automated checks completed for $HEAD_SHA. No release review or deployment."
  exit 0
fi

echo "=== [6/7] Independent maintenance UI review for the release commit ==="
if ! node scripts/loop/record-review-verdict.mjs check --base "$BASE_REF"; then
  echo "RELEASE_BLOCKED: automated checks completed, independent review is missing or invalid." >&2
  exit 1
fi
check_checkout

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "PREFLIGHT DRY-RUN PASSED (branch=$CUR_BRANCH, head=$HEAD_SHA, version=$LATEST_VERSION). No deployment or announcement."
  exit 0
fi

echo "=== [7/7] Deploy & verify live service ==="
if [[ ! -x "$DEPLOY_SCRIPT" ]]; then
  echo "Error: deploy script not found or not executable: $DEPLOY_SCRIPT" >&2
  exit 1
fi

# Once the deployment starts, do not kill a running remote update.
if [[ "$OSTYPE" == darwin* ]]; then kill -USR2 "$PPID"; fi
SNJLW_SRC="$REPO_ROOT" "$DEPLOY_SCRIPT"

echo "Verifying live endpoints at $BASE_URL ..."
health_ok=0
for attempt in 1 2 3 4 5; do
  health_body="$(curl -fsS --max-time 15 "${BASE_URL%/}/api/health" 2>/dev/null || true)"
  if [[ "$health_body" == *'"ok":true'* ]]; then
    echo "  /api/health OK"
    health_ok=1
    break
  fi
  echo "  waiting for /api/health (attempt ${attempt}/5)..."
  sleep 2
done
if [[ "$health_ok" -ne 1 ]]; then
  echo "Error: live /api/health verification failed!" >&2
  exit 1
fi

changelog_body="$(curl -fsS --max-time 15 "${BASE_URL%/}/api/changelog")"
if [[ "$changelog_body" != *"\"latestVersion\":\"${LATEST_VERSION}\""* ]]; then
  echo "Error: live /api/changelog did not report expected latestVersion=${LATEST_VERSION}." >&2
  exit 1
fi
echo "  /api/changelog -> latestVersion=${LATEST_VERSION} OK"

updates_code="$(curl -sS --max-time 15 -o /tmp/snjlw_updates_check.html -w '%{http_code}' "${BASE_URL%/}/updates")"
if [[ "$updates_code" != "200" ]] || ! grep -Fq "$LATEST_VERSION" /tmp/snjlw_updates_check.html; then
  rm -f /tmp/snjlw_updates_check.html
  echo "Error: live /updates check failed (HTTP ${updates_code})." >&2
  exit 1
fi
rm -f /tmp/snjlw_updates_check.html
echo "  /updates -> HTTP 200 (contains ${LATEST_VERSION}) OK"

admin_code="$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' "${BASE_URL%/}/api/admin/feedback")"
if [[ "$admin_code" != "403" ]]; then
  echo "Error: /api/admin/feedback expected HTTP 403 fail-closed, got ${admin_code}!" >&2
  exit 1
fi
echo "  /api/admin/feedback -> HTTP 403 fail-closed OK"

echo ""
echo "DEPLOY_ENDPOINTS_OK requested_head=${HEAD_SHA} version=${LATEST_VERSION}"
echo "Confirm live artifacts and the affected player path before reporting deployment or considering an announcement."
