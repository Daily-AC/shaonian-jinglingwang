#!/usr/bin/env bash
# Inspection & status-triage helper for 《少年精灵王》 feedback_items & telemetry_events.
#
# Usage:
#   ./scripts/check-feedback.sh                                     # Inspect remote host DB (SNJLW_SSH_HOST or local/config/loop.json)
#   ./scripts/check-feedback.sh --status open|closed|all            # Filter listed feedback items by status (default: all)
#   ./scripts/check-feedback.sh --pull-images [dir]                 # Also sync feedback screenshots into local dir (default: ./.shots/player_feedback_imgs)
#   ./scripts/check-feedback.sh --local ./data/snjlw.sqlite         # Inspect local SQLite file (or set SNJLW_DB_PATH)
#   ./scripts/check-feedback.sh --close 1,2 [--note "v0.4.2"]       # Close feedback ID(s) and queue idempotent thank-you mail (pass --no-mail to skip)
#   ./scripts/check-feedback.sh --reopen 1 [--note "re-check"]      # Reopen feedback ID(s)
#
# Optional env vars:
#   DAYS=7                  Lookback window for telemetry funnel & errors (default: 7)
#   FEEDBACK_LIMIT=20       Number of recent feedback rows (default: 20)
#   ERROR_LIMIT=10          Number of recent client_error rows (default: 10)
#   SNJLW_DB_PATH=<path>    Local SQLite database path (overridden by --local)
#   SNJLW_DB_SSH_HOST=<h>   SSH host for SQLite/uploads (fallback: SNJLW_SSH_HOST / local/config/loop.json dbSshHost -> sshHost)
#   SNJLW_CONTAINER=<name>  Override remote Docker container name auto-detection
#   SNJLW_REMOTE_HOST_DB=/srv/data/snjlw/snjlw.sqlite
#   SNJLW_CONTAINER_DB=/data/snjlw.sqlite

set -euo pipefail

PULL_IMAGES=0
PULL_DIR="./.shots/player_feedback_imgs"
LOCAL_DB_PATH="${SNJLW_DB_PATH:-}"
STATUS_FILTER="all"
ACTION="report"
TARGET_IDS=""
HAS_NOTE=0
NOTE_TEXT=""
SEND_MAIL=1

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    --pull-images)
      PULL_IMAGES=1
      shift
      if [[ $# -gt 0 && "${1:-}" != -* ]]; then
        PULL_DIR="$1"
        shift
      fi
      ;;
    --local)
      if [[ $# -lt 2 || -z "${2:-}" ]]; then
        echo "Error: --local requires a SQLite file path." >&2
        exit 1
      fi
      LOCAL_DB_PATH="$2"
      shift 2
      ;;
    --local=*)
      LOCAL_DB_PATH="${1#*=}"
      if [[ -z "$LOCAL_DB_PATH" ]]; then
        echo "Error: --local requires a SQLite file path." >&2
        exit 1
      fi
      shift
      ;;
    --status)
      if [[ $# -lt 2 ]]; then
        echo "Error: --status requires one of: open, closed, all." >&2
        exit 1
      fi
      STATUS_FILTER="$2"
      shift 2
      ;;
    --status=*)
      STATUS_FILTER="${1#*=}"
      shift
      ;;
    --close)
      if [[ $# -lt 2 ]]; then
        echo "Error: --close requires comma-separated feedback ID(s)." >&2
        exit 1
      fi
      if [[ "$ACTION" != "report" ]]; then
        echo "Error: --close and --reopen cannot be used together." >&2
        exit 1
      fi
      ACTION="close"
      TARGET_IDS="$2"
      shift 2
      ;;
    --close=*)
      if [[ "$ACTION" != "report" ]]; then
        echo "Error: --close and --reopen cannot be used together." >&2
        exit 1
      fi
      ACTION="close"
      TARGET_IDS="${1#*=}"
      shift
      ;;
    --reopen)
      if [[ $# -lt 2 ]]; then
        echo "Error: --reopen requires comma-separated feedback ID(s)." >&2
        exit 1
      fi
      if [[ "$ACTION" != "report" ]]; then
        echo "Error: --close and --reopen cannot be used together." >&2
        exit 1
      fi
      ACTION="reopen"
      TARGET_IDS="$2"
      shift 2
      ;;
    --reopen=*)
      if [[ "$ACTION" != "report" ]]; then
        echo "Error: --close and --reopen cannot be used together." >&2
        exit 1
      fi
      ACTION="reopen"
      TARGET_IDS="${1#*=}"
      shift
      ;;
    --note)
      if [[ $# -lt 2 ]]; then
        echo "Error: --note requires a text argument." >&2
        exit 1
      fi
      HAS_NOTE=1
      NOTE_TEXT="$2"
      shift 2
      ;;
    --note=*)
      HAS_NOTE=1
      NOTE_TEXT="${1#*=}"
      shift
      ;;
    --no-mail)
      SEND_MAIL=0
      shift
      ;;
    *)
      echo "Error: unknown option '$1' (try --help)." >&2
      exit 1
      ;;
  esac
done

case "$STATUS_FILTER" in
  open|closed|all) ;;
  *)
    echo "Error: --status must be one of 'open', 'closed', or 'all' (got '${STATUS_FILTER}')." >&2
    exit 1
    ;;
esac

if [[ "$ACTION" == "report" ]]; then
  if [[ "$HAS_NOTE" -eq 1 ]]; then
    echo "Error: --note requires --close or --reopen." >&2
    exit 1
  fi
  if [[ "$SEND_MAIL" -eq 0 ]]; then
    echo "Error: --no-mail is only valid with --close." >&2
    exit 1
  fi
else
  if [[ "$ACTION" == "reopen" && "$SEND_MAIL" -eq 0 ]]; then
    echo "Error: --no-mail is only valid with --close." >&2
    exit 1
  fi
  if ! [[ "$TARGET_IDS" =~ ^[0-9]+(,[0-9]+)*$ ]]; then
    echo "Error: feedback IDs must be comma-separated positive integers (got '${TARGET_IDS}')." >&2
    exit 1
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

read -r -d '' REPORT_NODE_SCRIPT <<'EOF' || true
const { DatabaseSync } = require('node:sqlite');

const dbPath = process.argv[1];
const days = Math.max(1, Math.min(90, Number(process.argv[2] || 7)));
const feedbackLimit = Math.max(1, Math.min(200, Number(process.argv[3] || 20)));
const errorLimit = Math.max(1, Math.min(100, Number(process.argv[4] || 10)));
const statusFilter = process.argv[5] === 'open' || process.argv[5] === 'closed' ? process.argv[5] : 'all';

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

console.log(`--- 1. Recent ${feedbackLimit} Feedback Submissions (status=${statusFilter}) ---`);
if (!tableExists('feedback_items')) {
  console.log('(feedback_items table not initialized yet)\n');
} else {
  const fbCols = db.prepare('PRAGMA table_info(feedback_items)').all();
  const hasAttach = fbCols.some((c) => c.name === 'attachments_json');
  const hasStatus = fbCols.some((c) => c.name === 'status');
  const hasClosedAt = fbCols.some((c) => c.name === 'closed_at');
  const hasResolutionNote = fbCols.some((c) => c.name === 'resolution_note');

  const totalFb = db.prepare('SELECT COUNT(*) AS c FROM feedback_items').get();
  let openCount = Number(totalFb?.c ?? 0);
  let closedCount = 0;
  if (hasStatus) {
    const counts = db
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END) AS closed_c,
           SUM(CASE WHEN status != 'closed' OR status IS NULL THEN 1 ELSE 0 END) AS open_c
         FROM feedback_items`,
      )
      .get();
    openCount = Number(counts?.open_c ?? 0);
    closedCount = Number(counts?.closed_c ?? 0);
  }

  const selectCols = [
    'id',
    'created_at',
    'category',
    'quwan_id',
    'map_id',
    'tutorial_step',
    'message',
    ...(hasAttach ? ['attachments_json'] : []),
    ...(hasStatus ? ['status'] : []),
    ...(hasClosedAt ? ['closed_at'] : []),
    ...(hasResolutionNote ? ['resolution_note'] : []),
  ];

  let rows = [];
  if (statusFilter === 'closed' && !hasStatus) {
    rows = [];
  } else if (hasStatus && (statusFilter === 'open' || statusFilter === 'closed')) {
    rows = db
      .prepare(
        `SELECT ${selectCols.join(', ')}
         FROM feedback_items
         WHERE status = ?
         ORDER BY id DESC
         LIMIT ?`,
      )
      .all(statusFilter, feedbackLimit);
  } else {
    rows = db
      .prepare(
        `SELECT ${selectCols.join(', ')}
         FROM feedback_items
         ORDER BY id DESC
         LIMIT ?`,
      )
      .all(feedbackLimit);
  }

  console.log(
    `Total stored: ${Number(totalFb?.c ?? 0)} (open: ${openCount}, closed: ${closedCount}) | Filter: ${statusFilter} | Showing: ${rows.length}`,
  );
  console.log('id | status | created_at | category | quwan_id | map_id | step | imgs | message | note');
  if (rows.length === 0) {
    console.log(
      statusFilter === 'all'
        ? '(no feedback submissions yet)'
        : `(no feedback submissions matching status=${statusFilter})`,
    );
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
      const st = hasStatus && r.status === 'closed' ? '[closed]' : '[open]';
      const noteText = hasResolutionNote ? cleanCell(r.resolution_note, 60) : '-';
      console.log(
        [
          r.id,
          st,
          fmtTime(r.created_at),
          cleanCell(r.category, 12),
          cleanCell(r.quwan_id, 12),
          cleanCell(r.map_id, 18),
          r.tutorial_step === null || r.tutorial_step === undefined ? '-' : r.tutorial_step,
          cleanCell(imgLabel, 48),
          cleanCell(r.message, 120),
          noteText,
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

read -r -d '' UPDATE_NODE_SCRIPT <<'EOF' || true
const { DatabaseSync } = require('node:sqlite');

const dbPath = process.argv[1];
const action = process.argv[2];
const idsCsv = process.argv[3] || '';
const hasNote = process.argv[4] === '1';
const noteB64 = process.argv[5] || '';
const sendMail = process.argv[6] === '1';

const targetStatus = action === 'close' ? 'closed' : 'open';
const rawIds = idsCsv
  .split(',')
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isSafeInteger(n) && n > 0);
const ids = Array.from(new Set(rawIds));
if (ids.length === 0) {
  console.error('Error: at least one positive integer feedback ID is required.');
  process.exit(1);
}

function sanitizeSingleLine(raw, maxLen) {
  if (typeof raw !== 'string') return null;
  let cleaned = '';
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    if (code === 0x09 || code === 0x0a || code === 0x0d) {
      cleaned += ' ';
    } else if (code >= 0x20 && code !== 0x7f) {
      cleaned += ch;
    }
  }
  const normalized = cleaned.replace(/\s+/g, ' ').trim();
  if (!normalized) return null;
  return normalized.slice(0, maxLen);
}

function buildSnippet(raw, maxChars) {
  const cleaned = String(raw || '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(cleaned);
  if (chars.length <= maxChars) return cleaned;
  return chars.slice(0, maxChars).join('') + '…';
}

function buildThanksBody(message, note) {
  const snippet = buildSnippet(message, 60);
  const noteSentence = note
    ? `我们的处理说明：${note}。`
    : '我们已认真核实并完成处理！';
  return `亲爱的训练师，感谢你此前通过「意见信箱」反馈：「${snippet}」。${noteSentence}为了感谢你帮助趣丸岛变得更好，冒险协会特别奉上一点小小谢礼，祝你冒险愉快！`;
}

const noteDecoded = hasNote
  ? sanitizeSingleLine(Buffer.from(noteB64, 'base64').toString('utf8'), 300)
  : undefined;

const db = new DatabaseSync(dbPath, { timeout: 5000 });
const hasFbTable = Boolean(
  db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'feedback_items'").get(),
);
if (!hasFbTable) {
  db.close();
  console.error('Error: feedback_items table not initialized yet.');
  process.exit(1);
}

const fbCols = db.prepare('PRAGMA table_info(feedback_items)').all();
if (!fbCols.some((c) => c.name === 'status')) {
  db.exec("ALTER TABLE feedback_items ADD COLUMN status TEXT NOT NULL DEFAULT 'open'");
}
if (!fbCols.some((c) => c.name === 'closed_at')) {
  db.exec('ALTER TABLE feedback_items ADD COLUMN closed_at TEXT');
}
if (!fbCols.some((c) => c.name === 'resolution_note')) {
  db.exec('ALTER TABLE feedback_items ADD COLUMN resolution_note TEXT');
}

if (targetStatus === 'closed' && sendMail) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS player_mails (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      quwan_id TEXT,
      kind TEXT NOT NULL DEFAULT 'feedback_thanks',
      ref_feedback_id INTEGER,
      sender TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      reward_pearls INTEGER NOT NULL DEFAULT 0,
      reward_stamps INTEGER NOT NULL DEFAULT 0,
      reward_vouchers INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      read_at TEXT,
      claimed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_player_mails_user ON player_mails(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_player_mails_quwan ON player_mails(quwan_id, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_player_mails_feedback_unique
      ON player_mails(ref_feedback_id) WHERE ref_feedback_id IS NOT NULL;
  `);
}

const nowIso = new Date().toISOString();
const selectStmt = db.prepare(
  'SELECT id, user_id, quwan_id, status, resolution_note, message FROM feedback_items WHERE id = ? LIMIT 1',
);
const updateStmt = db.prepare(
  'UPDATE feedback_items SET status = ?, closed_at = ?, resolution_note = ? WHERE id = ?',
);
const mailStmt =
  targetStatus === 'closed' && sendMail
    ? db.prepare(`
        INSERT OR IGNORE INTO player_mails (
          user_id, quwan_id, kind, ref_feedback_id, sender, title, body,
          reward_pearls, reward_stamps, reward_vouchers, created_at
        ) VALUES (?, ?, 'feedback_thanks', ?, ?, ?, ?, 1000, 5, 2, ?)
      `)
    : null;

const missing = [];
let updatedCount = 0;
let mailsQueued = 0;

db.exec('BEGIN IMMEDIATE');
try {
  for (const id of ids) {
    const row = selectStmt.get(id);
    if (!row) {
      missing.push(id);
      continue;
    }
    const prevStatus = row.status === 'closed' ? 'closed' : 'open';
    const nextClosedAt = targetStatus === 'closed' ? nowIso : null;
    const nextNote =
      noteDecoded !== undefined
        ? noteDecoded
        : targetStatus === 'closed'
          ? (row.resolution_note ?? null)
          : null;

    updateStmt.run(targetStatus, nextClosedAt, nextNote, id);
    updatedCount += 1;

    let mailStatus = 'n/a';
    if (targetStatus === 'closed') {
      if (!sendMail) {
        mailStatus = 'skipped(--no-mail)';
      } else {
        const userId = row.user_id === null || row.user_id === undefined ? null : Number(row.user_id);
        const quwanId =
          typeof row.quwan_id === 'string' && row.quwan_id.trim().length > 0
            ? row.quwan_id.trim()
            : null;
        if (userId === null && quwanId === null) {
          mailStatus = 'skipped(anonymous)';
        } else {
          const body = buildThanksBody(row.message, nextNote);
          const info = mailStmt.run(
            userId,
            quwanId,
            id,
            '冒险协会 · 意见回音箱',
            '感谢你的反馈！你的建议已处理',
            body,
            nowIso,
          );
          if (Number(info.changes) > 0) {
            mailsQueued += 1;
            mailStatus = 'queued(+1000p/+5s/+2v)';
          } else {
            mailStatus = 'already_sent';
          }
        }
      }
    }

    const msgPreview = buildSnippet(row.message, 48);
    console.log(
      `#${id} [${prevStatus} -> ${targetStatus}] | note=${nextNote ?? '-'} | mail=${mailStatus} | ${msgPreview}`,
    );
  }
  db.exec('COMMIT');
} catch (err) {
  try {
    db.exec('ROLLBACK');
  } catch {}
  db.close();
  throw err;
}

db.close();
console.log(
  `Receipt: updated=${updatedCount}/${ids.length} | status=${targetStatus} | mails_queued=${mailsQueued}${missing.length ? ` | missing=${missing.join(',')}` : ''}`,
);
if (missing.length > 0) {
  console.error(`Warning: feedback ID(s) not found: ${missing.join(', ')}`);
  process.exit(1);
}
EOF

NOTE_B64=""
if [[ "$HAS_NOTE" -eq 1 ]]; then
  NOTE_B64="$(node -e 'process.stdout.write(Buffer.from(process.argv[1], "utf8").toString("base64"))' "$NOTE_TEXT")"
fi

if [[ -n "$LOCAL_DB_PATH" ]]; then
  if [[ ! -f "$LOCAL_DB_PATH" ]]; then
    echo "Error: local SQLite database not found at '$LOCAL_DB_PATH'." >&2
    exit 1
  fi
  if [[ "$ACTION" == "report" ]]; then
    exec node --no-warnings -e "$REPORT_NODE_SCRIPT" "$LOCAL_DB_PATH" "$DAYS" "$FEEDBACK_LIMIT" "$ERROR_LIMIT" "$STATUS_FILTER"
  else
    exec node --no-warnings -e "$UPDATE_NODE_SCRIPT" "$LOCAL_DB_PATH" "$ACTION" "$TARGET_IDS" "$HAS_NOTE" "$NOTE_B64" "$SEND_MAIL"
  fi
fi

if [[ -z "$SSH_HOST" ]]; then
  echo "Error: pass --local <db> (or set SNJLW_DB_PATH) for local mode, or configure SNJLW_DB_SSH_HOST / SNJLW_SSH_HOST (or local/config/loop.json -> dbSshHost) for remote mode." >&2
  exit 1
fi

if [[ "$ACTION" == "report" ]]; then
  SCRIPT_B64="$(printf '%s' "$REPORT_NODE_SCRIPT" | base64 | tr -d '\n')"
  ssh -o BatchMode=yes -o ConnectTimeout=10 "$SSH_HOST" bash -s -- \
    "$SCRIPT_B64" \
    "$REMOTE_HOST_DB" \
    "$CONTAINER_DB" \
    "${CONTAINER_OVERRIDE:-__AUTO__}" \
    "$DAYS" \
    "$FEEDBACK_LIMIT" \
    "$ERROR_LIMIT" \
    "$STATUS_FILTER" <<'REMOTE_EOF'
set -euo pipefail
SCRIPT_B64="$1"
REMOTE_HOST_DB="$2"
CONTAINER_DB="$3"
CONTAINER_OVERRIDE="$4"
DAYS="$5"
FEEDBACK_LIMIT="$6"
ERROR_LIMIT="$7"
STATUS_FILTER="$8"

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

docker exec "$CONTAINER" node --no-warnings -e "$JS_CODE" "$CONTAINER_DB" "$DAYS" "$FEEDBACK_LIMIT" "$ERROR_LIMIT" "$STATUS_FILTER"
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
else
  SCRIPT_B64="$(printf '%s' "$UPDATE_NODE_SCRIPT" | base64 | tr -d '\n')"
  ssh -o BatchMode=yes -o ConnectTimeout=10 "$SSH_HOST" bash -s -- \
    "$SCRIPT_B64" \
    "$REMOTE_HOST_DB" \
    "$CONTAINER_DB" \
    "${CONTAINER_OVERRIDE:-__AUTO__}" \
    "$ACTION" \
    "$TARGET_IDS" \
    "$HAS_NOTE" \
    "$NOTE_B64" \
    "$SEND_MAIL" <<'REMOTE_UPDATE_EOF'
set -euo pipefail
SCRIPT_B64="$1"
REMOTE_HOST_DB="$2"
CONTAINER_DB="$3"
CONTAINER_OVERRIDE="$4"
ACTION="$5"
TARGET_IDS="$6"
HAS_NOTE="$7"
NOTE_B64="$8"
SEND_MAIL="$9"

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

docker exec "$CONTAINER" node --no-warnings -e "$JS_CODE" "$CONTAINER_DB" "$ACTION" "$TARGET_IDS" "$HAS_NOTE" "$NOTE_B64" "$SEND_MAIL"
REMOTE_UPDATE_EOF
fi
