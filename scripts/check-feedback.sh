#!/usr/bin/env bash
# Read-only inspection helper for 《少年精灵王》 feedback_items & telemetry_events.
#
# Usage:
#   ./scripts/check-feedback.sh                         # Inspect remote host DB (configure SNJLW_SSH_HOST or local/config/loop.json)
#   ./scripts/check-feedback.sh --pull-images [dir]     # Also sync feedback screenshots into local dir (default: ./.shots/player_feedback_imgs)
#   SNJLW_DB_PATH=./data/snjlw.sqlite ./scripts/check-feedback.sh   # Inspect local SQLite file
#
# Optional env vars:
#   DAYS=7                  Lookback window for telemetry funnel & errors (default: 7)
#   FEEDBACK_LIMIT=20       Number of recent feedback rows (default: 20)
#   ERROR_LIMIT=10          Number of recent client_error rows (default: 10)
#   SNJLW_DB_SSH_HOST=<h>   SSH host for SQLite/uploads (fallback: SNJLW_SSH_HOST / local/config/loop.json dbSshHost -> sshHost)
#   SNJLW_CONTAINER=<name>  Override remote Docker container name auto-detection
#   SNJLW_REMOTE_HOST_DB=/srv/data/snjlw/snjlw.sqlite
#   SNJLW_CONTAINER_DB=/data/snjlw.sqlite

set -euo pipefail

PULL_IMAGES=0
PULL_DIR="./.shots/player_feedback_imgs"
if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'
  exit 0
fi
if [[ "${1:-}" == "--pull-images" ]]; then
  PULL_IMAGES=1
  if [[ -n "${2:-}" ]]; then
    PULL_DIR="$2"
  fi
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
GIT_COMMON_DIR="$(git -C "$SCRIPT_DIR/.." rev-parse --path-format=absolute --git-common-dir 2>/dev/null || echo "$SCRIPT_DIR/../.git")"
COMMON_ROOT="$(cd "$GIT_COMMON_DIR/.." && pwd)"
read_local_cfg() {
  node -e '
    const fs = require("node:fs");
    const [p, key] = process.argv.slice(1);
    try {
      const o = JSON.parse(fs.readFileSync(p, "utf8"));
      if (o && o[key] !== undefined && o[key] !== null) process.stdout.write(String(o[key]));
    } catch {}
  ' "$COMMON_ROOT/local/config/loop.json" "$1"
}

DAYS="${DAYS:-7}"
FEEDBACK_LIMIT="${FEEDBACK_LIMIT:-20}"
ERROR_LIMIT="${ERROR_LIMIT:-10}"
SSH_HOST="${SNJLW_DB_SSH_HOST:-${SNJLW_SSH_HOST:-$(read_local_cfg dbSshHost)}}"
SSH_HOST="${SSH_HOST:-$(read_local_cfg sshHost)}"
REMOTE_HOST_DB="${SNJLW_REMOTE_HOST_DB:-$(read_local_cfg remoteHostDb)}"
REMOTE_HOST_DB="${REMOTE_HOST_DB:-/srv/data/snjlw/snjlw.sqlite}"
CONTAINER_DB="${SNJLW_CONTAINER_DB:-/data/snjlw.sqlite}"
CONTAINER_OVERRIDE="${SNJLW_CONTAINER:-}"

for num_var in DAYS FEEDBACK_LIMIT ERROR_LIMIT; do
  val="${!num_var}"
  if ! [[ "$val" =~ ^[0-9]+$ ]] || [[ "$val" -le 0 ]]; then
    echo "Error: ${num_var} must be a positive integer (got '${val}')." >&2
    exit 1
  fi
done

read -r -d '' NODE_SCRIPT <<'EOF' || true
const { DatabaseSync } = require('node:sqlite');

const dbPath = process.argv[1];
const days = Math.max(1, Math.min(90, Number(process.argv[2] || 7)));
const feedbackLimit = Math.max(1, Math.min(200, Number(process.argv[3] || 20)));
const errorLimit = Math.max(1, Math.min(100, Number(process.argv[4] || 10)));

const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });

function tableExists(name) {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name);
  return Boolean(row);
}

function cleanCell(value, maxLen) {
  if (value === null || value === undefined || value === '') return '-';
  const text = String(value).replace(/\s+/g, ' ').trim();
  if (!text) return '-';
  if (maxLen && text.length > maxLen) {
    return text.slice(0, maxLen - 1) + '…';
  }
  return text;
}

function fmtTime(iso) {
  if (!iso) return '-';
  const s = String(iso);
  return s.length >= 19 ? `${s.slice(0, 10)} ${s.slice(11, 19)}Z` : s;
}

const nowMs = Date.now();
const sinceIso = new Date(nowMs - days * 86400000).toISOString();
const since24hIso = new Date(nowMs - 86400000).toISOString();

console.log(`=== SNJLW Feedback & Telemetry Report (${new Date(nowMs).toISOString()}) ===`);
console.log(`DB: ${dbPath} | Window: last ${days}d (since ${sinceIso})\n`);

console.log(`--- 1. Recent ${feedbackLimit} Feedback Submissions ---`);
if (!tableExists('feedback_items')) {
  console.log('(feedback_items table not initialized yet)\n');
} else {
  const fbCols = db.prepare('PRAGMA table_info(feedback_items)').all();
  const hasAttach = fbCols.some((c) => c.name === 'attachments_json');
  const totalFb = db.prepare('SELECT COUNT(*) AS c FROM feedback_items').get();
  const rows = db
    .prepare(
      `SELECT id, created_at, category, quwan_id, map_id, tutorial_step, message${hasAttach ? ', attachments_json' : ''}
       FROM feedback_items
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(feedbackLimit);
  console.log(`Total stored: ${Number(totalFb?.c ?? 0)} | Showing: ${rows.length}`);
  console.log('id | created_at | category | quwan_id | map_id | step | imgs | message');
  if (rows.length === 0) {
    console.log('(no feedback submissions yet)');
  } else {
    for (const r of rows) {
      let imgLabel = '0';
      if (hasAttach && r.attachments_json) {
        try {
          const parsed = JSON.parse(r.attachments_json);
          if (Array.isArray(parsed) && parsed.length > 0) {
            imgLabel = `${parsed.length}(${parsed.map((x) => x.filename).filter(Boolean).join(',')})`;
          }
        } catch {}
      }
      console.log(
        [
          r.id,
          fmtTime(r.created_at),
          cleanCell(r.category, 12),
          cleanCell(r.quwan_id, 12),
          cleanCell(r.map_id, 18),
          r.tutorial_step === null || r.tutorial_step === undefined ? '-' : r.tutorial_step,
          cleanCell(imgLabel, 48),
          cleanCell(r.message, 120),
        ].join(' | '),
      );
    }
  }
  console.log('');
}

console.log(`--- 2. Funnel Conversion Summary (last ${days}d) ---`);
if (!tableExists('telemetry_events')) {
  console.log('(telemetry_events table not initialized yet)\n');
} else {
  const totals = db
    .prepare(
      `SELECT
         COUNT(*) AS total_events,
         SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS total_24h,
         COUNT(DISTINCT session_id) AS unique_sessions
       FROM telemetry_events
       WHERE created_at >= ?`,
    )
    .get(since24hIso, sinceIso);

  const eventRows = db
    .prepare(
      `SELECT
         event_name,
         COUNT(*) AS count,
         COUNT(DISTINCT session_id) AS unique_sessions,
         SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS last_24h
       FROM telemetry_events
       WHERE created_at >= ?
       GROUP BY event_name
       ORDER BY count DESC, event_name ASC`,
    )
    .all(since24hIso, sinceIso);

  const byName = new Map();
  for (const r of eventRows) {
    byName.set(r.event_name, {
      count: Number(r.count),
      sessions: Number(r.unique_sessions),
      last24h: Number(r.last_24h ?? 0),
    });
  }

  console.log(
    `Total events: ${Number(totals?.total_events ?? 0)} (24h: ${Number(totals?.total_24h ?? 0)}) | Unique sessions: ${Number(totals?.unique_sessions ?? 0)}`,
  );

  const funnelSteps = [
    'splash_view',
    'register_ok',
    'login_ok',
    'starter_pick',
    'ftue_step',
    'map_enter',
    'battle_start',
    'battle_win',
    'battle_catch',
  ];
  const baseSessions = byName.get('splash_view')?.sessions ?? 0;

  console.log('step | events | unique_sessions | conv_vs_splash | last_24h');
  for (const step of funnelSteps) {
    const s = byName.get(step) || { count: 0, sessions: 0, last24h: 0 };
    const pct = baseSessions > 0 ? `${((s.sessions / baseSessions) * 100).toFixed(1)}%` : '-';
    console.log(
      `${step.padEnd(15)} | ${String(s.count).padStart(6)} | ${String(s.sessions).padStart(15)} | ${pct.padStart(14)} | ${String(s.last24h).padStart(8)}`,
    );
  }

  const otherEvents = eventRows.filter((r) => !funnelSteps.includes(r.event_name));
  if (otherEvents.length > 0) {
    console.log('\nOther tracked events:');
    console.log('event_name | events | unique_sessions | last_24h');
    for (const r of otherEvents) {
      console.log(
        `${String(r.event_name).padEnd(15)} | ${String(Number(r.count)).padStart(6)} | ${String(Number(r.unique_sessions)).padStart(15)} | ${String(Number(r.last_24h ?? 0)).padStart(8)}`,
      );
    }
  }
  console.log('');
}

console.log(`--- 3. Recent ${errorLimit} Client Errors (last ${days}d) ---`);
if (!tableExists('telemetry_events')) {
  console.log('(telemetry_events table not initialized yet)');
} else {
  const errRows = db
    .prepare(
      `SELECT id, created_at, session_id, quwan_id, map_id, tutorial_step, meta_json
       FROM telemetry_events
       WHERE event_name = 'client_error' AND created_at >= ?
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(sinceIso, errorLimit);
  if (errRows.length === 0) {
    console.log('(no client errors recorded in window)');
  } else {
    console.log('id | created_at | session_id | quwan_id | map_id | step | detail');
    for (const r of errRows) {
      let detail = r.meta_json || '-';
      if (r.meta_json) {
        try {
          const parsed = JSON.parse(r.meta_json);
          if (parsed && typeof parsed.message === 'string') {
            detail = parsed.kind ? `[${parsed.kind}] ${parsed.message}` : parsed.message;
          }
        } catch {
          // keep raw meta_json
        }
      }
      console.log(
        [
          r.id,
          fmtTime(r.created_at),
          cleanCell(r.session_id, 16),
          cleanCell(r.quwan_id, 12),
          cleanCell(r.map_id, 18),
          r.tutorial_step === null || r.tutorial_step === undefined ? '-' : r.tutorial_step,
          cleanCell(detail, 140),
        ].join(' | '),
      );
    }
  }
}

db.close();
EOF

if [[ -n "${SNJLW_DB_PATH:-}" ]]; then
  if [[ ! -f "$SNJLW_DB_PATH" ]]; then
    echo "Error: local SQLite database not found at '$SNJLW_DB_PATH'." >&2
    exit 1
  fi
  exec node --no-warnings -e "$NODE_SCRIPT" "$SNJLW_DB_PATH" "$DAYS" "$FEEDBACK_LIMIT" "$ERROR_LIMIT"
fi

if [[ -z "$SSH_HOST" ]]; then
  echo "Error: set SNJLW_DB_PATH for local inspection, or configure SNJLW_DB_SSH_HOST / SNJLW_SSH_HOST (or local/config/loop.json -> dbSshHost) for remote inspection." >&2
  exit 1
fi

SCRIPT_B64="$(printf '%s' "$NODE_SCRIPT" | base64 | tr -d '\n')"

ssh -o BatchMode=yes -o ConnectTimeout=10 "$SSH_HOST" bash -s -- \
  "$SCRIPT_B64" \
  "$REMOTE_HOST_DB" \
  "$CONTAINER_DB" \
  "${CONTAINER_OVERRIDE:-__AUTO__}" \
  "$DAYS" \
  "$FEEDBACK_LIMIT" \
  "$ERROR_LIMIT" <<'REMOTE_EOF'
set -euo pipefail
SCRIPT_B64="$1"
REMOTE_HOST_DB="$2"
CONTAINER_DB="$3"
CONTAINER_OVERRIDE="$4"
DAYS="$5"
FEEDBACK_LIMIT="$6"
ERROR_LIMIT="$7"

JS_CODE="$(printf '%s' "$SCRIPT_B64" | base64 -d)"
DATA_DIR="$(dirname "$REMOTE_HOST_DB")"

CONTAINER="$CONTAINER_OVERRIDE"
if [[ -z "$CONTAINER" || "$CONTAINER" == "__AUTO__" ]]; then
  CONTAINER=""
  for cid in $(docker ps -q); do
    if docker inspect --format '{{range .Mounts}}{{.Source}} {{end}}' "$cid" 2>/dev/null | grep -Fq "$DATA_DIR"; then
      CONTAINER="$(docker inspect --format '{{.Name}}' "$cid" | sed 's|^/||')"
      break
    fi
  done
fi

if [[ -z "$CONTAINER" ]]; then
  CONTAINER="$(docker ps --format '{{.Names}}' | grep -iE 'snjlw|shaonian|jingling' | head -n 1 || true)"
fi

if [[ -z "$CONTAINER" ]]; then
  echo "Error: could not find running snjlw Docker container mounting '${DATA_DIR}' on $(hostname)." >&2
  echo "Set SNJLW_CONTAINER=<name> or verify '${REMOTE_HOST_DB}' exists." >&2
  exit 1
fi

docker exec "$CONTAINER" node --no-warnings -e "$JS_CODE" "$CONTAINER_DB" "$DAYS" "$FEEDBACK_LIMIT" "$ERROR_LIMIT"
REMOTE_EOF

if [[ "$PULL_IMAGES" -eq 1 ]]; then
  REMOTE_UPLOADS="$(dirname "$REMOTE_HOST_DB")/feedback_uploads"
  mkdir -p "$PULL_DIR"
  if ssh -o BatchMode=yes -o ConnectTimeout=10 "$SSH_HOST" "test -d '$REMOTE_UPLOADS'"; then
    rsync -a "${SSH_HOST}:${REMOTE_UPLOADS}/" "${PULL_DIR%/}/"
    COUNT="$(find "$PULL_DIR" -maxdepth 1 -type f | wc -l | tr -d ' ')"
    echo ""
    echo "Synced ${COUNT} feedback image(s) -> ${PULL_DIR}"
  else
    echo ""
    echo "(no feedback_uploads directory on remote host yet)"
  fi
fi
