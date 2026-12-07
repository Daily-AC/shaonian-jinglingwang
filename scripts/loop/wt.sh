#!/usr/bin/env bash
# Out-of-tree worktree lifecycle helper for shaonian-jinglingwang.
# Enforces dev-paradigm Principle 9: main workspace read-only, all writes in
# <parent>/<repo>-worktrees/<slug>/, linear ff-only merge back to main.
#
# Usage:
#   ./scripts/loop/wt.sh new <prefix>/<slug> [base]   # Create branch + worktree (prefixes: feat|fix|hotfix|chore|docs|refactor)
#   ./scripts/loop/wt.sh ls                           # Show live worktrees (derived from git, no state file)
#   ./scripts/loop/wt.sh done <prefix>/<slug>         # Rebase onto main, ff-only merge in main, remove worktree + branch
#   ./scripts/loop/wt.sh rm <slug> [--force]          # Remove an unused worktree cleanly

set -euo pipefail

usage() {
  sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'
}

if [[ $# -lt 1 || "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage
  exit 0
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
GIT_COMMON_DIR="$(git -C "$SCRIPT_DIR/../.." rev-parse --path-format=absolute --git-common-dir)"
MAIN_ROOT="$(cd "$GIT_COMMON_DIR/.." && pwd)"
REPO_NAME="$(basename "$MAIN_ROOT")"
WT_CONTAINER="$(dirname "$MAIN_ROOT")/${REPO_NAME}-worktrees"
MAIN_BRANCH="${SNJLW_MAIN_BRANCH:-main}"

validate_branch() {
  local branch="$1"
  if ! [[ "$branch" =~ ^(feat|fix|hotfix|chore|docs|refactor)/([a-z0-9][a-z0-9._-]{0,60})$ ]]; then
    echo "Error: branch must match '<prefix>/<slug>' (prefixes: feat|fix|hotfix|chore|docs|refactor; slug: lowercase a-z0-9._-)." >&2
    exit 1
  fi
}

cmd="$1"
shift

case "$cmd" in
  ls)
    git -C "$MAIN_ROOT" worktree list
    if [[ -d "$WT_CONTAINER" ]]; then
      echo "--- Container: $WT_CONTAINER ---"
      ls -1 "$WT_CONTAINER" || true
    fi
    ;;

  new)
    branch="${1:-}"
    base="${2:-$MAIN_BRANCH}"
    if [[ -z "$branch" ]]; then
      echo "Error: missing <prefix>/<slug>." >&2
      exit 1
    fi
    validate_branch "$branch"
    slug="${branch#*/}"
    wt_path="${WT_CONTAINER}/${slug}"
    if [[ -e "$wt_path" ]]; then
      echo "Error: worktree path already exists: $wt_path" >&2
      exit 1
    fi
    mkdir -p "$WT_CONTAINER"
    if git -C "$MAIN_ROOT" show-ref --verify --quiet "refs/heads/${branch}"; then
      git -C "$MAIN_ROOT" worktree add "$wt_path" "$branch"
    else
      git -C "$MAIN_ROOT" worktree add -b "$branch" "$wt_path" "$base"
    fi
    if [[ -d "$MAIN_ROOT/node_modules" && ! -e "$wt_path/node_modules" ]]; then
      if cp -cR "$MAIN_ROOT/node_modules" "$wt_path/node_modules" 2>/dev/null; then
        echo "Cloned node_modules via APFS copy-on-write."
      else
        echo "Note: APFS clone unavailable; run 'npm ci' inside $wt_path if needed."
      fi
    fi
    echo "WORKTREE_READY=$wt_path"
    ;;

  done)
    branch="${1:-}"
    if [[ -z "$branch" ]]; then
      echo "Error: missing <prefix>/<slug>." >&2
      exit 1
    fi
    validate_branch "$branch"
    slug="${branch#*/}"
    wt_path="${WT_CONTAINER}/${slug}"
    if [[ ! -d "$wt_path" ]]; then
      echo "Error: worktree not found at $wt_path" >&2
      exit 1
    fi
    if [[ -n "$(git -C "$wt_path" status --porcelain)" ]]; then
      echo "Error: worktree $wt_path has uncommitted changes; commit or discard first." >&2
      exit 1
    fi
    main_head_branch="$(git -C "$MAIN_ROOT" branch --show-current)"
    if [[ "$main_head_branch" != "$MAIN_BRANCH" ]]; then
      echo "Error: main workspace is on '$main_head_branch', expected '$MAIN_BRANCH'." >&2
      exit 1
    fi
    if [[ -n "$(git -C "$MAIN_ROOT" status --porcelain --untracked-files=no)" ]]; then
      echo "Error: main workspace has modified/staged tracked files (another session may be editing). Aborting merge." >&2
      exit 1
    fi
    git -C "$wt_path" rebase "$MAIN_BRANCH"
    git -C "$MAIN_ROOT" merge --ff-only "$branch"
    git -C "$MAIN_ROOT" worktree remove "$wt_path"
    git -C "$MAIN_ROOT" branch -D "$branch"
    git -C "$MAIN_ROOT" worktree prune
    if [[ -d "$WT_CONTAINER" ]] && [[ -z "$(ls -A "$WT_CONTAINER")" ]]; then
      rmdir "$WT_CONTAINER"
    fi
    echo "MERGED_AND_CLEANED=$branch -> $MAIN_BRANCH ($(git -C "$MAIN_ROOT" rev-parse --short HEAD))"
    ;;

  rm)
    slug="${1:-}"
    force_flag="${2:-}"
    if [[ -z "$slug" ]]; then
      echo "Error: missing <slug>." >&2
      exit 1
    fi
    slug="${slug#*/}"
    wt_path="${WT_CONTAINER}/${slug}"
    if [[ ! -d "$wt_path" ]]; then
      echo "Error: worktree not found at $wt_path" >&2
      exit 1
    fi
    if [[ "$force_flag" == "--force" ]]; then
      git -C "$MAIN_ROOT" worktree remove --force "$wt_path"
    else
      git -C "$MAIN_ROOT" worktree remove "$wt_path"
    fi
    git -C "$MAIN_ROOT" worktree prune
    if [[ -d "$WT_CONTAINER" ]] && [[ -z "$(ls -A "$WT_CONTAINER")" ]]; then
      rmdir "$WT_CONTAINER"
    fi
    echo "REMOVED=$wt_path"
    ;;

  *)
    echo "Error: unknown subcommand '$cmd'." >&2
    usage >&2
    exit 1
    ;;
esac
