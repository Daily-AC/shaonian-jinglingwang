#!/usr/bin/env node
/**
 * Unified read-only incremental inbox collector for 《少年精灵王》 Inner Loop.
 * Merges 4 sources:
 *   1. QQ group messages via scripts/pull-qq-group.sh --json (OneBot v11)
 *   2. In-game feedback_items (+ optional screenshot rsync via --pull-images)
 *   3. Production `obs-spool` real-time telemetry, client errors & funnel/perf signals (primary)
 *   4. SQLite `users` + fallback `telemetry_events` (when --skip-spool or local DB without --spool-dir)
 *
 * Config precedence: env vars > local/config/loop.json > defaults (zero-config ready).
 * Cursor safety: NEVER advances cursor unless --commit-cursor is explicitly passed,
 * and NEVER advances a source's cursor when that source failed to fetch.
 *
 * Usage:
 *   node scripts/loop/collect-inbox.mjs                        # Read-only incremental Markdown digest
 *   node scripts/loop/collect-inbox.mjs --pull-images          # Also sync feedback screenshots
 *   node scripts/loop/collect-inbox.mjs --out report.md        # Write digest to file
 *   node scripts/loop/collect-inbox.mjs --json                 # Output structured JSON
 *   node scripts/loop/collect-inbox.mjs --all                  # Ignore cursor (show full window)
 *   node scripts/loop/collect-inbox.mjs --open-only            # Filter feedback items to status='open'
 *   node scripts/loop/collect-inbox.mjs --commit-cursor        # Persist new high-water IDs
 *   node scripts/loop/collect-inbox.mjs --skip-qq              # Skip QQ source
 *   node scripts/loop/collect-inbox.mjs --skip-db              # Skip SQLite source
 *   node scripts/loop/collect-inbox.mjs --skip-spool           # Skip obs-spool source (fallback to SQLite)
 *   node scripts/loop/collect-inbox.mjs --spool-dir /path      # Use local obs-spool directory
 *   node scripts/loop/collect-inbox.mjs --hours 24             # Override obs-spool window in hours
 *   SNJLW_DB_PATH=/tmp/test.sqlite node scripts/loop/collect-inbox.mjs --skip-qq
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  collectSpoolSummary,
  renderSpoolSummaryMarkdown,
  validateContainerName,
  validateRemotePath,
  validateSshHost,
} from './summarize-spool.mjs';
import {
  computeBackoffDelayMs,
  createSshSession,
  isTransientSshError,
  sleepSyncMs,
} from './ssh-resilience.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

function resolveCommonRoot() {
  try {
    const common = execFileSync('git', ['-C', repoRoot, 'rev-parse', '--git-common-dir'], {
      encoding: 'utf8',
      timeout: 5000,
    }).trim();
    return path.resolve(repoRoot, common, '..');
  } catch {
    return repoRoot;
  }
}

const commonRoot = resolveCommonRoot();

function readLocalConfig() {
  for (const base of [repoRoot, commonRoot]) {
    const cfgPath = path.join(base, 'local/config/loop.json');
    if (!fs.existsSync(cfgPath)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (parsed && typeof parsed === 'object') return parsed;
    } catch (err) {
      console.error(`Warning: ignoring invalid ${cfgPath}: ${err.message}`);
    }
  }
  return {};
}

const localCfg = readLocalConfig();

const opts = {
  dbSshHost: process.env.SNJLW_DB_SSH_HOST || process.env.SNJLW_SSH_HOST || localCfg.dbSshHost || localCfg.sshHost || '',
  qqSshHost: process.env.QQ_SSH_HOST || process.env.SNJLW_SSH_HOST || localCfg.qqSshHost || localCfg.sshHost || '',
  groupId: String(process.env.QQ_GROUP_ID || localCfg.groupId || ''),
  qqCount: Number(process.env.QQ_COUNT || localCfg.qqCount || 100),
  feedbackLimit: Number(process.env.FEEDBACK_LIMIT || localCfg.feedbackLimit || 50),
  errorLimit: Number(process.env.ERROR_LIMIT || localCfg.errorLimit || 30),
  days: Number(process.env.DAYS || localCfg.days || 7),
  hours: 0,
  dbPath: process.env.SNJLW_DB_PATH || '',
  spoolDir: process.env.SNJLW_SPOOL_DIR || '',
  remoteHostDb: process.env.SNJLW_REMOTE_HOST_DB || localCfg.remoteHostDb || '/srv/data/snjlw/snjlw.sqlite',
  containerDb: process.env.SNJLW_CONTAINER_DB || localCfg.containerDb || '/data/snjlw.sqlite',
  remoteSpoolDir: process.env.SNJLW_REMOTE_SPOOL_DIR || localCfg.remoteSpoolDir || '',
  containerSpoolDir: process.env.SNJLW_CONTAINER_SPOOL_DIR || localCfg.containerSpoolDir || '',
  containerOverride: process.env.SNJLW_CONTAINER || localCfg.container || '',
  sshFallbackHost: undefined,
  sshProxyJump: undefined,
  sshMaxRetries: undefined,
  cursorPath: path.resolve(commonRoot, process.env.LOOP_CURSOR_PATH || localCfg.cursorPath || '.shots/loop-cursor.json'),
  imageDir: path.resolve(commonRoot, localCfg.imageDir || '.shots/player_feedback_imgs'),
  botUserIds: new Set(
    (Array.isArray(localCfg.botUserIds) ? localCfg.botUserIds : []).map((x) => String(x)),
  ),
  all: false,
  openOnly: false,
  commitCursor: false,
  pullImages: false,
  skipQq: false,
  skipDb: false,
  skipSpool: false,
  asJson: false,
  quiet: false,
  outFile: '',
};

const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '-h' || a === '--help') {
    const src = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8');
    const match = src.match(/\/\*\*([\s\S]*?)\*\//);
    if (match) {
      console.log(
        match[1]
          .split('\n')
          .map((l) => l.replace(/^\s*\* ?/, ''))
          .join('\n')
          .trim(),
      );
    }
    process.exit(0);
  } else if (a === '--all') {
    opts.all = true;
  } else if (a === '--open-only') {
    opts.openOnly = true;
  } else if (a === '--commit-cursor') {
    opts.commitCursor = true;
  } else if (a === '--pull-images') {
    opts.pullImages = true;
    if (argv[i + 1] && !argv[i + 1].startsWith('-')) {
      opts.imageDir = path.resolve(argv[++i]);
    }
  } else if (a === '--skip-qq') {
    opts.skipQq = true;
  } else if (a === '--skip-db') {
    opts.skipDb = true;
  } else if (a === '--skip-spool') {
    opts.skipSpool = true;
  } else if (a === '--spool-dir') {
    opts.spoolDir = path.resolve(argv[++i] || '');
  } else if (a === '--hours') {
    opts.hours = Number(argv[++i]);
  } else if (a === '--json') {
    opts.asJson = true;
  } else if (a === '--quiet') {
    opts.quiet = true;
  } else if (a === '--group') {
    opts.groupId = String(argv[++i] || '');
  } else if (a === '--qq-count') {
    opts.qqCount = Number(argv[++i]);
  } else if (a === '--feedback-limit') {
    opts.feedbackLimit = Number(argv[++i]);
  } else if (a === '--error-limit') {
    opts.errorLimit = Number(argv[++i]);
  } else if (a === '--days') {
    opts.days = Number(argv[++i]);
  } else if (a === '--cursor') {
    opts.cursorPath = path.resolve(argv[++i] || '');
  } else if (a === '--out') {
    opts.outFile = path.resolve(argv[++i] || '');
  } else if (a === '--ssh-fallback-host') {
    opts.sshFallbackHost = String(argv[++i] || '');
  } else if (a === '--ssh-proxy-jump') {
    opts.sshProxyJump = String(argv[++i] || '');
  } else if (a === '--ssh-retries') {
    opts.sshMaxRetries = Number(argv[++i]);
  } else {
    console.error(`Unknown option: ${a} (try --help)`);
    process.exit(1);
  }
}

for (const [k, v] of [
  ['qqCount', opts.qqCount],
  ['feedbackLimit', opts.feedbackLimit],
  ['errorLimit', opts.errorLimit],
  ['days', opts.days],
]) {
  if (!Number.isInteger(v) || v <= 0) {
    console.error(`Error: ${k} must be a positive integer (got ${v})`);
    process.exit(1);
  }
}
if (opts.hours !== 0 && (!Number.isFinite(opts.hours) || opts.hours <= 0)) {
  console.error(`Error: hours must be a positive number (got ${opts.hours})`);
  process.exit(1);
}
if (!opts.skipQq && !/^\d+$/.test(opts.groupId)) {
  console.error('Error: configure QQ_GROUP_ID (or local/config/loop.json -> groupId) or pass --skip-qq.');
  process.exit(1);
}
if (!opts.skipDb && !opts.dbPath && !opts.dbSshHost) {
  console.error('Error: set SNJLW_DB_PATH or SNJLW_DB_SSH_HOST (or local/config/loop.json -> dbSshHost), or pass --skip-db.');
  process.exit(1);
}

const MAX_SEEN_QQ_IDS = 500;
const QQ_CLOCK_SKEW_SEC = 60;

function parseCstTimeSec(str) {
  if (typeof str !== 'string' || !str.trim()) return 0;
  const iso = str.trim().replace(' ', 'T') + '+08:00';
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

function loadCursor(p) {
  const empty = {
    lastQqTime: null,
    seenQqMessageIds: [],
    lastFeedbackId: 0,
    lastErrorId: 0,
    updatedAt: null,
  };
  if (!fs.existsSync(p)) return empty;
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    return {
      lastQqTime: typeof raw.lastQqTime === 'string' && raw.lastQqTime ? raw.lastQqTime : null,
      seenQqMessageIds: Array.isArray(raw.seenQqMessageIds)
        ? raw.seenQqMessageIds.map((x) => String(x)).slice(-MAX_SEEN_QQ_IDS)
        : [],
      lastFeedbackId: Number(raw.lastFeedbackId || 0),
      lastErrorId: Number(raw.lastErrorId || 0),
      updatedAt: raw.updatedAt ?? null,
    };
  } catch {
    return empty;
  }
}

function fetchQqMessages() {
  const pullScript = path.join(repoRoot, 'scripts/pull-qq-group.sh');
  const qqSshHost = opts.qqSshHost ? validateSshHost(opts.qqSshHost) : '';
  const stdout = execFileSync(
    pullScript,
    ['--group', opts.groupId, '--count', String(opts.qqCount), '--json'],
    {
      cwd: repoRoot,
      env: { ...process.env, ...(qqSshHost ? { QQ_SSH_HOST: qqSshHost } : {}) },
      encoding: 'utf8',
      timeout: 25000,
      maxBuffer: 8 * 1024 * 1024,
    },
  );
  const parsed = JSON.parse(stdout);
  if (!Array.isArray(parsed)) throw new Error('QQ puller returned non-array JSON');
  return parsed;
}

const DB_INLINE_JS = `
const { DatabaseSync } = require('node:sqlite');
const __args = process.argv[1] === '-' ? process.argv.slice(2) : process.argv.slice(1);
const dbPath = __args[0];
const days = Math.max(1, Math.min(90, Number(__args[1] || 7)));
const fbLimit = Math.max(1, Math.min(200, Number(__args[2] || 50)));
const errLimit = Math.max(1, Math.min(200, Number(__args[3] || 30)));
const openOnly = __args[4] === '1';
const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
function hasTable(name) {
  return Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name));
}
const nowMs = Date.now();
const sinceIso = new Date(nowMs - days * 86400000).toISOString();
const since24hIso = new Date(nowMs - 86400000).toISOString();

let feedback = [];
let maxFeedbackId = 0;
if (hasTable('feedback_items')) {
  const cols = db.prepare('PRAGMA table_info(feedback_items)').all();
  const hasNickname = cols.some((c) => c.name === 'nickname');
  const hasAttach = cols.some((c) => c.name === 'attachments_json');
  const hasStatus = cols.some((c) => c.name === 'status');
  const hasClosedAt = cols.some((c) => c.name === 'closed_at');
  const hasResolutionNote = cols.some((c) => c.name === 'resolution_note');
  const mx = db.prepare('SELECT MAX(id) AS m FROM feedback_items').get();
  maxFeedbackId = Number(mx?.m || 0);
  const selectCols = [
    'id',
    'created_at',
    'category',
    'quwan_id',
    ...(hasNickname ? ['nickname'] : []),
    'map_id',
    'tutorial_step',
    'message',
    ...(hasAttach ? ['attachments_json'] : []),
    ...(hasStatus ? ['status'] : []),
    ...(hasClosedAt ? ['closed_at'] : []),
    ...(hasResolutionNote ? ['resolution_note'] : []),
  ];
  const whereClause = openOnly && hasStatus ? " WHERE status = 'open'" : '';
  const rows = db.prepare(
    'SELECT ' + selectCols.join(', ') +
    ' FROM feedback_items' + whereClause + ' ORDER BY id DESC LIMIT ?'
  ).all(fbLimit);
  feedback = rows.reverse().map((r) => {
    let attachments = [];
    if (hasAttach && r.attachments_json) {
      try {
        const arr = JSON.parse(r.attachments_json);
        if (Array.isArray(arr)) attachments = arr.map((x) => x.filename).filter(Boolean);
      } catch {}
    }
    return {
      id: Number(r.id),
      created_at: r.created_at,
      category: r.category,
      quwan_id: r.quwan_id,
      nickname: hasNickname ? (r.nickname ?? null) : null,
      map_id: r.map_id,
      tutorial_step: r.tutorial_step,
      message: r.message,
      attachments,
      status: hasStatus && r.status === 'closed' ? 'closed' : 'open',
      closed_at: hasClosedAt ? (r.closed_at ?? null) : null,
      resolution_note: hasResolutionNote ? (r.resolution_note ?? null) : null,
    };
  });
}

let errors = [];
let maxErrorId = 0;
let pulse = { totalEvents: 0, events24h: 0, uniqueSessions: 0, registeredUsers: 0 };
if (hasTable('users')) {
  const u = db.prepare('SELECT COUNT(*) AS c FROM users').get();
  pulse.registeredUsers = Number(u?.c || 0);
}
if (hasTable('telemetry_events')) {
  const t = db.prepare(
    'SELECT COUNT(*) AS total, SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS h24, COUNT(DISTINCT session_id) AS sess FROM telemetry_events WHERE created_at >= ?'
  ).get(since24hIso, sinceIso);
  pulse.totalEvents = Number(t?.total || 0);
  pulse.events24h = Number(t?.h24 || 0);
  pulse.uniqueSessions = Number(t?.sess || 0);
  const mx = db.prepare("SELECT MAX(id) AS m FROM telemetry_events WHERE event_name = 'client_error'").get();
  maxErrorId = Number(mx?.m || 0);
  const rows = db.prepare(
    "SELECT id, created_at, session_id, quwan_id, map_id, tutorial_step, meta_json FROM telemetry_events WHERE event_name = 'client_error' AND created_at >= ? ORDER BY id DESC LIMIT ?"
  ).all(sinceIso, errLimit);
  errors = rows.reverse().map((r) => {
    let detail = r.meta_json || '';
    try {
      const p = JSON.parse(r.meta_json);
      if (p && typeof p.message === 'string') {
        detail = p.kind ? '[' + p.kind + '] ' + p.message : p.message;
      }
    } catch {}
    return {
      id: Number(r.id),
      created_at: r.created_at,
      session_id: r.session_id,
      quwan_id: r.quwan_id,
      map_id: r.map_id,
      tutorial_step: r.tutorial_step,
      detail,
    };
  });
}
db.close();
console.log(JSON.stringify({ maxFeedbackId, maxErrorId, pulse, feedback, errors }));
`;

let dbSshSession = null;

function getDbSshSession() {
  if (dbSshSession) return dbSshSession;
  dbSshSession = createSshSession({
    host: opts.dbSshHost,
    sshFallbackHost: opts.sshFallbackHost,
    sshProxyJump: opts.sshProxyJump,
    maxRetries: opts.sshMaxRetries,
    localCfg,
  });
  return dbSshSession;
}

function fetchDbSnapshot() {
  if (opts.dbPath) {
    if (!fs.existsSync(opts.dbPath)) {
      throw new Error(`Local SQLite DB not found: ${opts.dbPath}`);
    }
    const stdout = execFileSync(
      process.execPath,
      [
        '--no-warnings',
        '-e',
        DB_INLINE_JS,
        opts.dbPath,
        String(opts.days),
        String(opts.feedbackLimit),
        String(opts.errorLimit),
        opts.openOnly ? '1' : '0',
      ],
      { encoding: 'utf8', timeout: 15000, maxBuffer: 8 * 1024 * 1024 },
    );
    return JSON.parse(stdout);
  }

  validateSshHost(opts.dbSshHost);
  const remoteHostDb = validateRemotePath(opts.remoteHostDb, 'remoteHostDb');
  const containerDb = validateRemotePath(opts.containerDb, 'containerDb');
  const containerOverride = validateContainerName(opts.containerOverride || '__AUTO__');
  const daysNum = Math.max(1, Math.min(90, Math.trunc(Number(opts.days) || 7)));
  const fbLimitNum = Math.max(1, Math.min(200, Math.trunc(Number(opts.feedbackLimit) || 50)));
  const errLimitNum = Math.max(1, Math.min(200, Math.trunc(Number(opts.errorLimit) || 30)));
  const openOnlyFlag = opts.openOnly ? '1' : '0';

  const jsB64 = Buffer.from(DB_INLINE_JS, 'utf8').toString('base64');
  const remoteHostDbB64 = Buffer.from(remoteHostDb, 'utf8').toString('base64');
  const containerDbB64 = Buffer.from(containerDb, 'utf8').toString('base64');
  const containerOverrideB64 = Buffer.from(containerOverride, 'utf8').toString('base64');
  const remoteScript = `
set -euo pipefail
REMOTE_HOST_DB="$(base64 -d <<'__SNJLW_REMOTE_DB_B64__'
${remoteHostDbB64}
__SNJLW_REMOTE_DB_B64__
)"
CONTAINER_DB="$(base64 -d <<'__SNJLW_CONTAINER_DB_B64__'
${containerDbB64}
__SNJLW_CONTAINER_DB_B64__
)"
CONTAINER_OVERRIDE="$(base64 -d <<'__SNJLW_CONTAINER_B64__'
${containerOverrideB64}
__SNJLW_CONTAINER_B64__
)"
JS_CODE="$(base64 -d <<'__SNJLW_DB_JS_B64__'
${jsB64}
__SNJLW_DB_JS_B64__
)"
if [[ -n "$CONTAINER_OVERRIDE" && "$CONTAINER_OVERRIDE" != "__AUTO__" ]]; then
  if [[ ! "$CONTAINER_OVERRIDE" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ ]]; then
    echo "Error: invalid container name" >&2
    exit 1
  fi
fi
DATA_DIR="$(dirname -- "$REMOTE_HOST_DB")"
CONTAINER="$CONTAINER_OVERRIDE"
if [[ -z "$CONTAINER" || "$CONTAINER" == "__AUTO__" ]]; then
  CONTAINER=""
  for cid in $(docker ps -q); do
    if docker inspect --format '{{range .Mounts}}{{.Source}} {{end}}' "$cid" 2>/dev/null | grep -Fq -- "$DATA_DIR"; then
      CONTAINER="$(docker inspect --format '{{.Name}}' "$cid" | sed 's|^/||')"
      break
    fi
  done
fi
if [[ -z "$CONTAINER" ]]; then
  CONTAINER="$(docker ps --format '{{.Names}}' | grep -iE 'snjlw|shaonian|jingling' | head -n 1 || true)"
fi
if [[ -z "$CONTAINER" ]]; then
  echo "Error: snjlw container not found on $(hostname)" >&2
  exit 1
fi
if [[ ! "$CONTAINER" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ ]]; then
  echo "Error: invalid container name" >&2
  exit 1
fi
docker exec -i "$CONTAINER" node --no-warnings - "$CONTAINER_DB" "${daysNum}" "${fbLimitNum}" "${errLimitNum}" "${openOnlyFlag}" <<<"$JS_CODE"
`;
  const session = getDbSshSession();
  const { stdout } = session.exec(['bash', '-s'], {
    input: remoteScript,
    encoding: 'utf8',
    timeout: 25000,
    maxBuffer: 8 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

function syncFeedbackImages() {
  if (opts.dbPath) {
    return { synced: false, note: 'local DB mode (skipped remote rsync)' };
  }
  validateSshHost(opts.dbSshHost);
  const remoteHostDb = validateRemotePath(opts.remoteHostDb, 'remoteHostDb');
  const remoteUploads = validateRemotePath(
    `${path.posix.dirname(remoteHostDb)}/feedback_uploads`,
    'remoteUploads',
  );
  fs.mkdirSync(opts.imageDir, { recursive: true });
  const uploadsB64 = Buffer.from(remoteUploads, 'utf8').toString('base64');
  const checkScript = `
set -euo pipefail
REMOTE_UPLOADS="$(base64 -d <<'__SNJLW_UPLOADS_B64__'
${uploadsB64}
__SNJLW_UPLOADS_B64__
)"
if [[ -d "$REMOTE_UPLOADS" ]]; then
  echo "EXISTS"
else
  echo "MISSING"
fi
`;
  const session = getDbSshSession();
  const { stdout: checkOut } = session.exec(['bash', '-s'], {
    input: checkScript,
    encoding: 'utf8',
    timeout: 12000,
  });
  if (checkOut.trim() !== 'EXISTS') {
    return { synced: false, note: 'no remote feedback_uploads directory yet' };
  }
  const { host, rsh } = session.buildRsyncTransport();
  const maxAttempts = 1 + session.config.maxRetries;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      execFileSync('rsync', ['-a', '-e', rsh, '--', `${host}:${remoteUploads}/`, `${opts.imageDir}/`], {
        timeout: 45000,
      });
      break;
    } catch (err) {
      if (!isTransientSshError(err, { allowRsyncExitCodes: true }) || attempt >= maxAttempts) {
        throw err;
      }
      sleepSyncMs(
        computeBackoffDelayMs(attempt, {
          backoffMs: session.config.backoffMs,
          backoffMaxMs: session.config.backoffMaxMs,
          jitterMs: session.config.jitterMs,
        }),
      );
    }
  }
  const count = fs.readdirSync(opts.imageDir).filter((f) => !f.startsWith('.')).length;
  return { synced: true, dir: opts.imageDir, totalFiles: count };
}

const collectedAt = new Date().toISOString();
const prevCursor = loadCursor(opts.cursorPath);
const nextCursor = { ...prevCursor };
const sourceErrors = [];

let qqAll = [];
let qqNew = [];
let qqOk = false;

if (!opts.skipQq) {
  try {
    qqAll = fetchQqMessages();
    qqOk = true;
    // Note: NapCat message_id is a non-monotonic 32-bit hash, so track high-water CST timestamp + rolling ID set.
    const prevSeen = new Set(prevCursor.seenQqMessageIds);
    const prevTimeSec = parseCstTimeSec(prevCursor.lastQqTime);
    let maxTimeStr = prevCursor.lastQqTime;
    let maxTimeSec = prevTimeSec;
    const mergedSeen = [...prevCursor.seenQqMessageIds];
    const mergedSet = new Set(mergedSeen);
    for (const m of qqAll) {
      const idStr = m.message_id !== undefined && m.message_id !== null ? String(m.message_id) : '';
      if (idStr && !mergedSet.has(idStr)) {
        mergedSet.add(idStr);
        mergedSeen.push(idStr);
      }
      const ts = parseCstTimeSec(m.time);
      if (ts > maxTimeSec) {
        maxTimeSec = ts;
        maxTimeStr = m.time;
      }
    }
    nextCursor.lastQqTime = maxTimeStr;
    nextCursor.seenQqMessageIds = mergedSeen.slice(-MAX_SEEN_QQ_IDS);
    const isInitial = prevCursor.lastQqTime === null && prevSeen.size === 0;
    qqNew = opts.all || isInitial
      ? qqAll
      : qqAll.filter((m) => {
          const idStr = m.message_id !== undefined && m.message_id !== null ? String(m.message_id) : '';
          if (idStr && prevSeen.has(idStr)) return false;
          const ts = parseCstTimeSec(m.time);
          return prevTimeSec === 0 || ts >= prevTimeSec - QQ_CLOCK_SKEW_SEC;
        });
  } catch (err) {
    sourceErrors.push({ source: 'qq_group', message: String(err.message || err).trim() });
  }
}

let dbOk = false;
let sqlitePulse = null;
let feedbackNew = [];
let sqliteErrorsNew = [];
let imageSync = null;

let spoolOk = false;
let spoolSummary = null;
const shouldCollectSpool =
  !opts.skipSpool && (Boolean(opts.spoolDir) || (!opts.dbPath && Boolean(opts.dbSshHost)));
let spoolAttempted = false;
let spoolFallbackReason = '';
let sshStats = null;

try {
  if (!opts.skipDb) {
    try {
      const snap = fetchDbSnapshot();
      dbOk = true;
      sqlitePulse = snap.pulse;
      if (snap.maxFeedbackId > nextCursor.lastFeedbackId) {
        nextCursor.lastFeedbackId = snap.maxFeedbackId;
      }
      if (snap.maxErrorId > nextCursor.lastErrorId) {
        nextCursor.lastErrorId = snap.maxErrorId;
      }
      feedbackNew = opts.all
        ? snap.feedback
        : snap.feedback.filter((r) => r.id > prevCursor.lastFeedbackId);
      if (opts.openOnly) {
        feedbackNew = feedbackNew.filter((r) => r.status === 'open');
      }
      sqliteErrorsNew = opts.all
        ? snap.errors
        : snap.errors.filter((r) => r.id > prevCursor.lastErrorId);

      if (opts.pullImages) {
        const hasAnyNewAttach = feedbackNew.some((r) => r.attachments.length > 0);
        if (hasAnyNewAttach || opts.all) {
          try {
            imageSync = syncFeedbackImages();
          } catch (err) {
            sourceErrors.push({ source: 'feedback_images', message: String(err.message || err).trim() });
          }
        } else {
          imageSync = { synced: false, note: 'no new screenshot attachments' };
        }
      }
    } catch (err) {
      sourceErrors.push({ source: 'sqlite_db', message: String(err.message || err).trim() });
    }
  }

  if (opts.skipSpool) {
    spoolFallbackReason = 'skipped via --skip-spool';
  } else if (!shouldCollectSpool) {
    spoolFallbackReason = 'local DB mode without --spool-dir';
  } else {
    spoolAttempted = true;
    try {
      const useRemoteSpool = !opts.spoolDir;
      spoolSummary = collectSpoolSummary({
        spoolDir: opts.spoolDir || '',
        dbSshHost: opts.dbSshHost,
        remoteHostDb: opts.remoteHostDb,
        containerDb: opts.containerDb,
        remoteSpoolDir: opts.remoteSpoolDir,
        containerSpoolDir: opts.containerSpoolDir,
        containerOverride: opts.containerOverride,
        sshFallbackHost: opts.sshFallbackHost,
        sshProxyJump: opts.sshProxyJump,
        sshMaxRetries: opts.sshMaxRetries,
        localCfg,
        ...(useRemoteSpool ? { sshSession: getDbSshSession() } : {}),
        hours: opts.hours,
        days: opts.days,
        errorLimit: opts.errorLimit,
      });
      spoolOk = true;
    } catch (err) {
      spoolFallbackReason = 'obs-spool collection failed';
      sourceErrors.push({ source: 'obs_spool', message: String(err.message || err).trim() });
    }
  }
} finally {
  if (dbSshSession) {
    sshStats = dbSshSession.getStats();
    dbSshSession.close();
  }
}

const telemetrySource = spoolOk ? 'spool' : dbOk ? 'sqlite_fallback' : 'none';
const qqFailed = !opts.skipQq && !qqOk;
const dbFailed = !opts.skipDb && !dbOk;
const spoolFailed = spoolAttempted && !spoolOk;
const errorsFailed = spoolFailed || (!spoolOk && dbFailed);

let pulse = null;
if (spoolOk && spoolSummary) {
  pulse = {
    source: 'spool',
    registeredUsers: sqlitePulse ? sqlitePulse.registeredUsers : null,
    totalEvents: spoolSummary.pulse.window.totalEvents,
    clientEvents: spoolSummary.pulse.window.clientEvents,
    serverEvents: spoolSummary.pulse.window.serverEvents,
    events24h: spoolSummary.pulse.last24h.totalEvents,
    clientEvents24h: spoolSummary.pulse.last24h.clientEvents,
    uniqueSessions: spoolSummary.pulse.window.uniqueSessions,
    uniqueSessions24h: spoolSummary.pulse.last24h.uniqueSessions,
    errorEvents24h: spoolSummary.pulse.last24h.errorEvents,
    errorSessionRatePct24h: spoolSummary.pulse.last24h.errorSessionRatePct,
    last24h: spoolSummary.pulse.last24h,
    last7d: spoolSummary.pulse.last7d,
    sqliteFallback: sqlitePulse,
  };
} else if (dbOk && sqlitePulse) {
  pulse = {
    source: 'sqlite_fallback',
    fallbackReason: spoolFallbackReason,
    spoolFailed,
    registeredUsers: sqlitePulse.registeredUsers,
    // Never masquerade a failed obs-spool read as 0 live activity.
    totalEvents: spoolFailed ? null : sqlitePulse.totalEvents,
    events24h: spoolFailed ? null : sqlitePulse.events24h,
    uniqueSessions: spoolFailed ? null : sqlitePulse.uniqueSessions,
    sqliteFallback: sqlitePulse,
  };
}

const hasCoreSourceFailure = sourceErrors.some((e) => e.source !== 'feedback_images');
let cursorCommitted = false;
if (opts.commitCursor && !hasCoreSourceFailure) {
  const payload = {
    lastQqTime: qqOk ? nextCursor.lastQqTime : prevCursor.lastQqTime,
    seenQqMessageIds: qqOk ? nextCursor.seenQqMessageIds : prevCursor.seenQqMessageIds,
    lastFeedbackId: dbOk ? nextCursor.lastFeedbackId : prevCursor.lastFeedbackId,
    lastErrorId: dbOk ? nextCursor.lastErrorId : prevCursor.lastErrorId,
    updatedAt: collectedAt,
  };
  fs.mkdirSync(path.dirname(opts.cursorPath), { recursive: true });
  fs.writeFileSync(opts.cursorPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  cursorCommitted = true;
}

const qqAnnotated = qqNew.map((m) => ({
  ...m,
  isBot: opts.botUserIds.has(String(m.user_id)),
  isEmpty: !m.text || !m.text.trim(),
}));

const qqSubstantive = qqAnnotated.filter((m) => !m.isEmpty && !m.isBot);

// Group duplicate SQLite fallback client errors by normalized detail text.
const sqliteErrorGroupsMap = new Map();
for (const e of sqliteErrorsNew) {
  const key = (e.detail || '(empty)').replace(/\s+/g, ' ').trim();
  const prev = sqliteErrorGroupsMap.get(key) || { detail: key, count: 0, latestId: e.id, latestAt: e.created_at, sampleMap: e.map_id };
  prev.count += 1;
  if (e.id > prev.latestId) {
    prev.latestId = e.id;
    prev.latestAt = e.created_at;
    prev.sampleMap = e.map_id;
  }
  sqliteErrorGroupsMap.set(key, prev);
}
const sqliteErrorGroups = [...sqliteErrorGroupsMap.values()].sort((a, b) => b.count - a.count || b.latestId - a.latestId);

const activeErrorCount = spoolOk
  ? spoolSummary.errors.total
  : errorsFailed
    ? null
    : sqliteErrorsNew.length;
const activeErrorUniqueGroups = spoolOk
  ? spoolSummary.errors.uniqueFingerprints
  : errorsFailed
    ? null
    : sqliteErrorGroups.length;
const activeErrorGroups = spoolOk
  ? spoolSummary.errors.ranking
  : errorsFailed
    ? []
    : sqliteErrorGroups;

const feedbackByCategory = {};
for (const fb of feedbackNew) {
  const cat = String(fb.category || 'unknown');
  feedbackByCategory[cat] = (feedbackByCategory[cat] || 0) + 1;
}

const result = {
  collectedAt,
  mode: opts.all ? 'full-window' : 'incremental',
  openOnly: opts.openOnly,
  groupId: opts.groupId,
  telemetrySource,
  spoolFallbackReason: spoolOk ? null : spoolFallbackReason,
  qqFailed,
  dbFailed,
  spoolFailed,
  cursorPath: opts.cursorPath,
  cursorCommitted,
  prevCursor,
  nextCursor,
  counts: {
    qqNewTotal: qqFailed ? null : qqNew.length,
    qqSubstantive: qqFailed ? null : qqSubstantive.length,
    feedbackNew: dbFailed ? null : feedbackNew.length,
    feedbackByCategory: dbFailed ? null : feedbackByCategory,
    errorsNew: activeErrorCount,
    errorUniqueGroups: activeErrorUniqueGroups,
    spoolErrors: spoolOk ? spoolSummary.errors.total : null,
    spoolErrorUniqueGroups: spoolOk ? spoolSummary.errors.uniqueFingerprints : null,
    sqliteErrorsNew: dbOk ? sqliteErrorsNew.length : null,
    sqliteErrorUniqueGroups: dbOk ? sqliteErrorGroups.length : null,
    totalActionable:
      (qqFailed ? 0 : qqSubstantive.length) +
      (dbFailed ? 0 : feedbackNew.length) +
      (activeErrorCount ?? 0),
  },
  pulse,
  spoolSummary,
  ssh: sshStats,
  imageSync,
  sourceErrors,
  feedback: feedbackNew,
  errorGroups: activeErrorGroups,
  sqliteErrorGroups,
  errors: sqliteErrorsNew,
  qqMessages: qqAnnotated,
};

const FEEDBACK_CATEGORY_LABELS = {
  ui: 'ui（画面遮挡）',
  bug: 'bug（遇到问题）',
  suggestion: 'suggestion（玩法建议）',
  praise: 'praise（夸夸岛主）',
  archaeology: 'archaeology（考古素材投稿）',
};

function formatFeedbackCategory(cat) {
  const key = String(cat ?? '').trim();
  if (!key) return '-';
  return FEEDBACK_CATEGORY_LABELS[key] || key;
}

function formatFeedbackAccount(fb) {
  const qid = fb.quwan_id ? String(fb.quwan_id).trim() : '';
  const nick = fb.nickname ? String(fb.nickname).trim() : '';
  if (qid && nick) return `${qid} (${nick})`;
  return qid || nick || '-';
}

function escMd(s) {
  return String(s ?? '-').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim() || '-';
}

function renderMarkdown(r) {
  const lines = [];
  lines.push(`# 《少年精灵王》内循环收件箱摘要`);
  lines.push('');
  lines.push(
    `- 采集时间（UTC）：\`${r.collectedAt}\` | 模式：\`${r.mode}\` | 遥测数据源：\`${r.telemetrySource}\`${r.spoolFallbackReason ? `（${r.spoolFallbackReason}）` : ''}`,
  );
  lines.push(
    `- 游标：\`${r.cursorPath}\`（${
      r.cursorCommitted
        ? '已推进保存'
        : opts.commitCursor && hasCoreSourceFailure
          ? '冻结未推进（存在采集失败源）'
          : '只读未推进；评审落盘后传 --commit-cursor 推进'
    }）`,
  );
  lines.push(
    `  - QQ \`lastQqTime\`：\`${r.prevCursor.lastQqTime ?? 'none'}\`（已见 ${r.prevCursor.seenQqMessageIds.length} 条）→ \`${r.nextCursor.lastQqTime ?? 'none'}\`（已见 ${r.nextCursor.seenQqMessageIds.length} 条）`,
  );
  lines.push(`  - 意见信箱 \`lastFeedbackId\`：\`${r.prevCursor.lastFeedbackId}\` → \`${r.nextCursor.lastFeedbackId}\``);
  lines.push(`  - SQLite 报错游标 \`lastErrorId\`：\`${r.prevCursor.lastErrorId}\` → \`${r.nextCursor.lastErrorId}\``);
  const feedbackSummaryText = r.dbFailed
    ? '**采集失败（未知，严禁视作无新增）**'
    : `**${r.counts.feedbackNew ?? 0}** 条`;
  const errSummaryText =
    r.spoolFailed || r.counts.errorsNew === null
      ? '**采集失败（未知，严禁视作无新增 / 0 报错）**'
      : `**${r.counts.errorsNew ?? 0}** 条（${r.counts.errorUniqueGroups ?? 0} 类 · 数据源 \`${r.telemetrySource}\`）`;
  const qqSummaryText = r.qqFailed
    ? '**采集失败（未知，严禁视作无新增）**'
    : `**${r.counts.qqSubstantive ?? 0}** 条（原始 ${r.counts.qqNewTotal ?? 0} 条）`;
  lines.push(
    `- 新增统计：意见信箱 ${feedbackSummaryText} · 客户端报错 ${errSummaryText} · QQ 群有效消息 ${qqSummaryText}`,
  );
  if (r.pulse) {
    if (r.pulse.source === 'spool') {
      const regText = r.pulse.registeredUsers !== null ? `注册角色 **${r.pulse.registeredUsers}** · ` : '';
      lines.push(
        `- 线上脉搏（数据源 \`spool\` · 近 ${r.spoolSummary.meta.windowHours}h）：${regText}24h 独立会话 **${r.pulse.last24h.uniqueSessions}** / 事件 **${r.pulse.last24h.totalEvents}**（错误率 **${r.pulse.last24h.errorSessionRatePct}%**）· 近 7 天独立会话 **${r.pulse.last7d.uniqueSessions}** / 事件 **${r.pulse.last7d.totalEvents}**`,
      );
    } else if (r.pulse.spoolFailed) {
      lines.push(
        `- 线上脉搏（\`obs-spool\` **采集失败**，严禁视作 0 活跃）：注册角色 **${r.pulse.registeredUsers}** · SQLite 历史回退值仅作参考（\`telemetry_events\` 在 spool 模式下可能已停写：total=${r.pulse.sqliteFallback.totalEvents}, 24h=${r.pulse.sqliteFallback.events24h}）`,
      );
    } else {
      lines.push(
        `- 线上脉搏（数据源 \`sqlite_fallback\` · ${r.pulse.fallbackReason} · 近 ${opts.days} 天）：注册角色 **${r.pulse.registeredUsers}** · 独立会话 **${r.pulse.uniqueSessions}** · 总埋点 **${r.pulse.totalEvents}**（24h: **${r.pulse.events24h}**）`,
      );
    }
  }
  if (r.ssh) {
    const routeText = r.ssh.routeLabel || r.ssh.primaryHost;
    const extra = [];
    if (r.ssh.usedFallback) extra.push('已切换备选路径');
    if (r.ssh.totalRetries > 0) extra.push(`重试 ${r.ssh.totalRetries} 次`);
    if (r.ssh.controlMaster) extra.push(`连接复用 ${r.ssh.reusedCalls}/${r.ssh.calls}`);
    lines.push(`- SSH 通道：\`${routeText}\`${extra.length ? `（${extra.join(' · ')}）` : ''}`);
  }
  if (r.imageSync) {
    lines.push(
      r.imageSync.synced
        ? `- 反馈截图：已同步至 \`${r.imageSync.dir}\`（共 ${r.imageSync.totalFiles} 张）`
        : `- 反馈截图：${r.imageSync.note}`,
    );
  }
  if (r.sourceErrors.length > 0) {
    lines.push('');
    lines.push('## 数据源警告（失败源游标未推进）');
    for (const se of r.sourceErrors) {
      lines.push(`- **${se.source}**：${escMd(se.message)}`);
    }
  }

  lines.push('');
  if (r.dbFailed) {
    lines.push(`## 1. 游戏内意见信箱（采集失败 · 未知${opts.openOnly ? ' · 仅 open' : ''}）`);
    lines.push(
      '_**警告**：`sqlite_db` 采集失败（未知，严禁视作无新增），请优先排查上方「数据源警告」中的 `sqlite_db` 错误。_',
    );
  } else {
    lines.push(`## 1. 游戏内意见信箱（${r.feedback.length} 条${opts.openOnly ? ' · 仅 open' : ''}）`);
    if (r.feedback.length === 0) {
      lines.push('_（无新增反馈）_');
    } else {
      const catBreakdown = Object.entries(r.counts.feedbackByCategory || {})
        .map(([k, v]) => `${escMd(formatFeedbackCategory(k))} ×${v}`)
        .join(' · ');
      if (catBreakdown) {
        lines.push(`- 分类汇总：${catBreakdown}`);
        lines.push('');
      }
      lines.push('| ID | 状态 | 时间 (UTC) | 分类 | 趣丸号 / 昵称 | 地图 / 步数 | 截图 | 内容 |');
      lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
      for (const fb of r.feedback) {
        const imgs = fb.attachments.length > 0 ? fb.attachments.join(', ') : '-';
        const noteSuffix = fb.resolution_note ? ` [备注: ${fb.resolution_note}]` : '';
        lines.push(
          `| ${fb.id} | ${escMd(fb.status || 'open')} | ${escMd(fb.created_at).slice(0, 19)} | ${escMd(formatFeedbackCategory(fb.category))} | ${escMd(formatFeedbackAccount(fb))} | ${escMd(fb.map_id)} / ${fb.tutorial_step ?? '-'} | ${escMd(imgs)} | ${escMd(fb.message + noteSuffix)} |`,
        );
      }
    }
  }

  lines.push('');
  if (r.telemetrySource === 'spool' && r.spoolSummary) {
    lines.push('## 2. 实时遥测、报错与大 Feature 优化信号（数据源：obs-spool）');
    lines.push('');
    lines.push(renderSpoolSummaryMarkdown(r.spoolSummary, '##').trimEnd());
    if (r.sqliteErrorGroups.length > 0) {
      lines.push('');
      lines.push(
        `> 附注：SQLite 历史回退表（\`telemetry_events\`，spool 模式下可能已停写）另有 ${r.counts.sqliteErrorsNew} 条 / ${r.counts.sqliteErrorUniqueGroups} 类未过游标旧报错。`,
      );
    }
  } else if (r.spoolFailed) {
    lines.push('## 2. 客户端报错与遥测脉搏（obs-spool 采集失败）');
    lines.push(
      '_**警告**：`obs-spool` 采集失败，无法判定当前线上实时报错为 0 或活跃为 0，请优先排查上方「数据源警告」中的 `obs_spool` 错误。_',
    );
    if (r.sqliteErrorGroups.length > 0) {
      lines.push('');
      lines.push(`### SQLite 历史回退报错（${r.errors.length} 条 / ${r.sqliteErrorGroups.length} 类，可能滞后）`);
      lines.push('| 次数 | 最新 ID | 最新时间 (UTC) | 地图 | 报错摘要 |');
      lines.push('| --- | --- | --- | --- | --- |');
      for (const g of r.sqliteErrorGroups) {
        lines.push(
          `| ${g.count} | ${g.latestId} | ${escMd(g.latestAt).slice(0, 19)} | ${escMd(g.sampleMap)} | ${escMd(g.detail.slice(0, 160))} |`,
        );
      }
    }
  } else if (r.dbFailed) {
    lines.push('## 2. 客户端报错聚类（sqlite_db 采集失败 · 未知）');
    lines.push(
      '_**警告**：`sqlite_db` 采集失败（未知，严禁视作无新增），请优先排查上方「数据源警告」中的 `sqlite_db` 错误。_',
    );
  } else {
    lines.push(
      `## 2. 客户端报错聚类（数据源：sqlite_fallback · ${r.errors.length} 条 / ${r.sqliteErrorGroups.length} 类）`,
    );
    if (r.sqliteErrorGroups.length === 0) {
      lines.push('_（无新增报错）_');
    } else {
      lines.push('| 次数 | 最新 ID | 最新时间 (UTC) | 地图 | 报错摘要 |');
      lines.push('| --- | --- | --- | --- | --- |');
      for (const g of r.sqliteErrorGroups) {
        lines.push(
          `| ${g.count} | ${g.latestId} | ${escMd(g.latestAt).slice(0, 19)} | ${escMd(g.sampleMap)} | ${escMd(g.detail.slice(0, 160))} |`,
        );
      }
    }
  }

  lines.push('');
  if (r.qqFailed) {
    lines.push(`## 3. QQ 群 ${r.groupId} 新增消息（采集失败 · 未知）`);
    lines.push(
      '_**警告**：`qq_group` 采集失败（未知，严禁视作无新增），请优先排查上方「数据源警告」中的 `qq_group` 错误。_',
    );
  } else {
    lines.push(`## 3. QQ 群 ${r.groupId} 新增消息（${r.counts.qqSubstantive ?? 0} 条有效）`);
    if (qqSubstantive.length === 0) {
      lines.push('_（无新增有效群消息）_');
    } else {
      for (const m of qqSubstantive) {
        const t = String(m.time || '').slice(5, 16);
        lines.push(`- \`[${t}]\` **${escMd(m.sender)}** (#${m.message_id}): ${escMd(m.text)}`);
      }
    }
  }
  lines.push('');
  return lines.join('\n');
}

const output = opts.asJson ? JSON.stringify(result, null, 2) + '\n' : renderMarkdown(result);

if (opts.outFile) {
  fs.mkdirSync(path.dirname(opts.outFile), { recursive: true });
  fs.writeFileSync(opts.outFile, output, 'utf8');
}

if (!opts.quiet) {
  process.stdout.write(output);
}

// Exit 2 if every enabled source failed so callers can notice outages.
const enabledSources =
  (opts.skipQq ? 0 : 1) + (opts.skipDb ? 0 : 1) + (shouldCollectSpool ? 1 : 0);
if (enabledSources > 0 && sourceErrors.filter((e) => e.source !== 'feedback_images').length >= enabledSources) {
  process.exit(2);
}
