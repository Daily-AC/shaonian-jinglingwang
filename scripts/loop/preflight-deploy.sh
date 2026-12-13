#!/usr/bin/env bash
# Preflight safety gate + single-flight deploy wrapper for 《少年精灵王》.
# Guards against deploying dirty working trees, sibling-session red commits,
# broken changelogs, or failed 5-layer proof net checks.
#
# Usage:
#   ./scripts/loop/preflight-deploy.sh --dry-run                 # Run all local gates without touching prod
#   ./scripts/loop/preflight-deploy.sh --dry-run --allow-branch  # Preflight inside a feature worktree
#   ./scripts/loop/preflight-deploy.sh                           # Full gate + deploy + live verification
#   ./scripts/loop/preflight-deploy.sh --skip-ftue               # Skip browser gates (ONLY allowed when no UI files changed)
#   ./scripts/loop/preflight-deploy.sh --allow-protected         # Skip proof --base protected-file check (authorized exam edits only)
#   ./scripts/loop/preflight-deploy.sh --allow-untracked progress.md

set -euo pipefail

usage() {
  sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
}

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$REPO_ROOT"

DRY_RUN=0
ALLOW_BRANCH=0
SKIP_FTUE=0
SKIP_LIVE_CHECK=0
ALLOW_PROTECTED=0
ALLOW_UNTRACKED=()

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
    --allow-branch)
      ALLOW_BRANCH=1
      shift
      ;;
    --skip-ftue)
      SKIP_FTUE=1
      shift
      ;;
    --skip-live-check)
      SKIP_LIVE_CHECK=1
      shift
      ;;
    --allow-protected)
      ALLOW_PROTECTED=1
      shift
      ;;
    --allow-untracked)
      ALLOW_UNTRACKED+=("${2:?missing filename}")
      shift 2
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

echo "=== [1/7] Git branch, cleanliness & UI diff scope check ==="
CUR_BRANCH="$(git branch --show-current)"
HEAD_SHA="$(git rev-parse --short HEAD)"
PREV_TAG="$(git tag --merged HEAD --sort=-v:refname 'v*.*.*' | head -n 1 || true)"
if [[ -n "$PREV_TAG" && "$(git rev-parse "${PREV_TAG}^{commit}" 2>/dev/null || true)" == "$(git rev-parse HEAD)" ]]; then
  PREV_TAG="$(git tag --merged HEAD~1 --sort=-v:refname 'v*.*.*' 2>/dev/null | head -n 1 || true)"
fi
BASE_REF="$PREV_TAG"
if [[ "$CUR_BRANCH" != "$MAIN_BRANCH" ]]; then
  MB="$(git merge-base "$MAIN_BRANCH" HEAD 2>/dev/null || true)"
  if [[ -n "$MB" ]]; then
    BASE_REF="$MB"
  fi
fi
echo "Repo: $REPO_ROOT | Branch: ${CUR_BRANCH:-DETACHED} | HEAD: $HEAD_SHA | Base: ${BASE_REF:-<none>} (tag: ${PREV_TAG:-<none>})"

UI_CHANGED_FILES=""
if [[ -n "$BASE_REF" ]]; then
  UI_CHANGED_FILES="$(git diff --name-only "${BASE_REF}..HEAD" -- src/components src/ui src/styles src/features src/v2 src/App.tsx index.html || true)"
fi
if [[ -n "$UI_CHANGED_FILES" ]]; then
  UI_CHANGED_COUNT="$(printf '%s\n' "$UI_CHANGED_FILES" | wc -l | tr -d ' ')"
  echo "UI files changed since ${BASE_REF}: ${UI_CHANGED_COUNT}"
  if [[ "$SKIP_FTUE" -eq 1 ]]; then
    echo "Error: --skip-ftue is forbidden when UI files changed since ${BASE_REF}:" >&2
    printf '  %s\n' $UI_CHANGED_FILES >&2
    exit 1
  fi
fi

if [[ "$CUR_BRANCH" != "$MAIN_BRANCH" && "$ALLOW_BRANCH" -eq 0 ]]; then
  echo "Error: deploys must run from '$MAIN_BRANCH' (currently '${CUR_BRANCH:-DETACHED}')." >&2
  exit 1
fi

DIRTY_LINES=()
while IFS= read -r line; do
  [[ -z "$line" ]] && continue
  status="${line:0:2}"
  file="${line:3}"
  if [[ "$status" == "??" ]]; then
    allowed=0
    for a in "${ALLOW_UNTRACKED[@]+"${ALLOW_UNTRACKED[@]}"}"; do
      if [[ "$file" == "$a" ]]; then
        allowed=1
        break
      fi
    done
    if [[ "$allowed" -eq 1 ]]; then
      echo "  (ignoring explicitly allowed untracked file: $file)"
      continue
    fi
  fi
  DIRTY_LINES+=("$line")
done < <(git status --porcelain)

if [[ "${#DIRTY_LINES[@]}" -gt 0 ]]; then
  echo "Error: working tree is not clean. Commit/stash or remove changes before deploying:" >&2
  printf '  %s\n' "${DIRTY_LINES[@]}" >&2
  exit 1
fi

echo "=== [2/7] Validate releases/changelog.json ==="
node scripts/loop/validate-changelog.mjs
LATEST_VERSION="$(node -e '
  const fs = require("node:fs");
  const d = JSON.parse(fs.readFileSync("releases/changelog.json", "utf8"));
  process.stdout.write(d.releases[0].version);
')"
echo "Latest release version: $LATEST_VERSION"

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
if [[ -n "$BASE_REF" && "$ALLOW_PROTECTED" -eq 0 ]]; then
  echo "Exam integrity check active (--base ${BASE_REF})"
  proof net --all --base "$BASE_REF"
else
  if [[ "$ALLOW_PROTECTED" -eq 1 ]]; then
    echo "Note: --allow-protected specified; skipping proof --base protected-file check."
  fi
  proof net --all
fi

if [[ "$SKIP_FTUE" -eq 0 ]]; then
  echo "=== [5/7] Run real-browser L3 gates (FTUE bbox + UI gallery + Full-modal geometry) ==="
  node scripts/verify-ftue-bbox.mjs
  node scripts/verify-ui-gallery.mjs
  node scripts/verify-modals-l3.mjs
else
  echo "=== [5/7] Skipped browser L3 gates (--skip-ftue; verified zero UI diff since ${BASE_REF:-init}) ==="
fi

echo "=== [6/7] Independent ui-ux-reviewer verdict check (Gate B) ==="
if [[ -n "$UI_CHANGED_FILES" ]]; then
  if [[ "$DRY_RUN" -eq 0 ]]; then
    node scripts/loop/record-review-verdict.mjs check
  else
    if ! node scripts/loop/record-review-verdict.mjs check; then
      echo "  [ADVISORY] --dry-run passed automated gates; before real deploy you must obtain"
      echo "  an independent ui-ux-reviewer PASS verdict for HEAD=${HEAD_SHA}."
    fi
  fi
else
  echo "No UI files changed since ${BASE_REF:-init}; Gate B screenshot verdict not required."
fi

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo ""
  echo "PREFLIGHT DRY-RUN PASSED (branch=${CUR_BRANCH:-DETACHED}, head=${HEAD_SHA}, version=${LATEST_VERSION})."
  echo "To deploy to production from clean main (after user approval):"
  echo "  ./scripts/loop/preflight-deploy.sh"
  exit 0
fi

echo "=== [7/7] Deploy & verify live service ==="
if [[ ! -x "$DEPLOY_SCRIPT" ]]; then
  echo "Error: deploy script not found or not executable: $DEPLOY_SCRIPT" >&2
  exit 1
fi

SNJLW_SRC="$REPO_ROOT" "$DEPLOY_SCRIPT"

if [[ "$SKIP_LIVE_CHECK" -eq 0 ]]; then
  echo "Verifying live endpoints at $BASE_URL ..."
  health_ok=0
  for attempt in 1 2 3 4 5; do
    health_body="$(curl -fsS --max-time 15 "${BASE_URL%/}/api/health" 2>/dev/null || true)"
    if [[ "$health_body" == *'"ok":true'* ]]; then
      echo "  /api/health -> $health_body"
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
fi

echo ""
echo "DEPLOY_VERIFIED head=${HEAD_SHA} version=${LATEST_VERSION} url=${BASE_URL%/}/updates#${LATEST_VERSION}"
echo "Next step (after preview & user approval):"
echo "  ./scripts/loop/announce-release.sh          # preview QQ message (dry-run)"
echo "  ./scripts/loop/announce-release.sh --send   # send to QQ group"
