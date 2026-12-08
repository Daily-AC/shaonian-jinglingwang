#!/usr/bin/env bash
# Publish the strict-lossless static media bundle (`.shots/assets-bundle`)
# to a dedicated GitHub public assets repository (for jsDelivr Fastly/Gcore/Main,
# GitHub Raw, and GitHub Pages + Cloudflare CDN proxy).
#
# NEVER publishes executable JS/CSS — media files only!
#
# Required env:
#   ASSETS_REPO      e.g. Daily-AC/shaonian-jinglingwang-assets
# Optional env:
#   ASSET_TAG        e.g. v0.3.4 (defaults to latest tag in releases/changelog.json)
#   BUNDLE_DIR       defaults to .shots/assets-bundle
#   CUSTOM_DOMAIN    optional GitHub Pages CNAME (e.g. snjlw-cdn.example.com)
#   GIT_AUTHOR_NAME / GIT_AUTHOR_EMAIL

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

ASSETS_REPO="${ASSETS_REPO:?Set ASSETS_REPO (e.g. owner/repo-assets)}"
BUNDLE_DIR="${BUNDLE_DIR:-$REPO_ROOT/.shots/assets-bundle}"
ASSET_TAG="${ASSET_TAG:-$(node -e 'const fs=require("node:fs");const d=JSON.parse(fs.readFileSync("releases/changelog.json","utf8"));console.log(d.releases[0].version);')}"
CUSTOM_DOMAIN="${CUSTOM_DOMAIN:-}"
AUTHOR_NAME="${GIT_AUTHOR_NAME:-$(git config user.name)}"
AUTHOR_EMAIL="${GIT_AUTHOR_EMAIL:-$(git config user.email)}"

if [[ ! -d "$BUNDLE_DIR" || ! -f "$BUNDLE_DIR/manifest.json" ]]; then
  echo "Building strict-lossless asset bundle first..."
  python3 scripts/optimize-assets-lossless.py --build-bundle "$BUNDLE_DIR" --version "$ASSET_TAG"
fi

# Safety guard: refuse to publish executable JS/CSS/HTML
BAD_FILES="$(find "$BUNDLE_DIR" -type f \( -iname '*.js' -o -iname '*.mjs' -o -iname '*.css' -o -iname '*.html' -o -iname '*.sh' \) || true)"
if [[ -n "$BAD_FILES" ]]; then
  echo "Refusing to publish executable/code files to media CDN bundle:" >&2
  echo "$BAD_FILES" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/snjlw-assets-pub.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "Staging lossless bundle ($BUNDLE_DIR) -> $ASSETS_REPO @ $ASSET_TAG ..."
rsync -a --delete "$BUNDLE_DIR/" "$TMP_DIR/"

if [[ -n "$CUSTOM_DOMAIN" ]]; then
  printf '%s\n' "$CUSTOM_DOMAIN" > "$TMP_DIR/CNAME"
fi

cat > "$TMP_DIR/README.md" <<EOF
# $ASSETS_REPO

Strict lossless static media assets (exact RGBA lossless WebP, lossless progressive JPEG, faststart MP4, original MP3) for **《少年精灵王》 (Sinomon Master)** remake.

- Latest snapshot: \`$ASSET_TAG\`
- Verified bit-for-bit lossless (see \`manifest.json\`)
- Static media only — zero executable JS/CSS.
EOF

cd "$TMP_DIR"
git init -q -b main
git config user.name "$AUTHOR_NAME"
git config user.email "$AUTHOR_EMAIL"
git add -A
git commit -q -m "assets($ASSET_TAG): publish verified strict-lossless media bundle"
git tag -a "$ASSET_TAG" -m "Lossless static media snapshot $ASSET_TAG"

REMOTE_URL="https://github.com/${ASSETS_REPO}.git"
if command -v gh >/dev/null 2>&1; then
  if ! gh repo view "$ASSETS_REPO" >/dev/null 2>&1; then
    echo "Creating public GitHub repository $ASSETS_REPO ..."
    gh repo create "$ASSETS_REPO" --public --description "Strict lossless static media assets for shaonian-jinglingwang (media only, no code)"
  fi
fi

git remote add origin "$REMOTE_URL"
# Push clean single-commit orphan history to keep repository & jsDelivr archive < 50 MB!
git push --force origin main
git push --force origin "refs/tags/${ASSET_TAG}"

SIZE_MB="$(python3 -c "import os; print(round(sum(os.path.getsize(os.path.join(r,f)) for r,_,fs in os.walk('.') if '.git' not in r.split(os.sep) for f in fs)/1048576, 2))")"
echo ""
echo "PUBLISHED_OK repo=$ASSETS_REPO tag=$ASSET_TAG size=${SIZE_MB}MB"
echo "Mirrors:"
echo "  Fastly:   https://fastly.jsdelivr.net/gh/${ASSETS_REPO}@${ASSET_TAG}"
echo "  Gcore:    https://gcore.jsdelivr.net/gh/${ASSETS_REPO}@${ASSET_TAG}"
echo "  jsDelivr: https://cdn.jsdelivr.net/gh/${ASSETS_REPO}@${ASSET_TAG}"
echo "  GitHub:   https://raw.githubusercontent.com/${ASSETS_REPO}/${ASSET_TAG}"
if [[ -n "$CUSTOM_DOMAIN" ]]; then
  echo "  CF/Pages: https://${CUSTOM_DOMAIN}"
fi
