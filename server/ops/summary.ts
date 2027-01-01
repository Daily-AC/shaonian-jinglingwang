import crypto from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ErrorBreadcrumb,
  OpsCdnHostStat,
  OpsDailyRollupRow,
  OpsDailyStats,
  OpsErrorFingerprintSummary,
  OpsFtueStepStat,
  OpsHealthSummary,
  OpsModalStat,
  OpsQuotaHitStat,
  OpsRoutePerfSummary,
  OpsSummaryResponse,
  PerfMetric1mRow,
  SlowQueryRow,
} from '../../shared/protocol.ts';
import { formatBucketMinute, round2, type OpsMetricsCollector } from './metrics.ts';
import { LAST_PRUNED_META_KEY } from './prune.ts';
import { getOpsMeta } from './schema.ts';

const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_BREADCRUMB_KINDS: ReadonlySet<ErrorBreadcrumb['kind']> = new Set([
  'action',
  'modal',
  'map',
  'network',
  'battle',
  'ws',
  'console',
  'custom',
]);

/** Known `ActiveModal['kind']` list used to compute 0-click features in daily stats. */
export const DEFAULT_KNOWN_MODALS: readonly string[] = [
  'world_map',
  'party',
  'pokedex',
  'home',
  'shop',
  'battle_center',
  'quiz',
  'heal_machine',
  'goals',
  'guide',
  'manor',
  'settings',
  'museum',
  'summon_circle',
  'hotspring_sign',
  'hunt_3tier',
  'ev_allocator',
  'manor_farm_cook',
  'constellation',
  'quwan_times',
  'activities_hub',
  'daily_activity',
  'egg_hatchery',
  'mailbox',
  'feedback',
  'updates',
  'pvp',
  'story',
];

export interface OpsSummaryOptions {
  /** Rolling perf / slow-query window in minutes (default `60`, clamped `1..1440`). */
  windowMinutes?: number;
  /** Calendar date `YYYY-MM-DD` in `Asia/Shanghai` (UTC+8) for `dailyStats`. Defaults to today (UTC+8). */
  date?: string;
  /** Server process start timestamp in ms (used for `health.uptimeSec`). */
  startedAtMs?: number;
  /** Current online WebSocket count. */
  wsOnlineCount?: number;
  /** Active frontend build identifier (e.g. `index-Ab12Cd.js`). */
  buildId?: string | null;
  /** SQLite database file path (or `':memory:'`) for exact on-disk size including WAL/SHM. */
  dbPath?: string;
  /** Optional override for the known modals catalog used to detect 0-click features. */
  knownModals?: readonly string[];
  /** Maximum top modals returned in `dailyStats.topModals` (default `5`). */
  topModalsLimit?: number;
  /** Maximum slow query rows returned (default `20`). */
  slowQueryLimit?: number;
  /** Maximum error fingerprint groups returned (default `25`). */
  errorFingerprintLimit?: number;
  /** Error lookback window in hours for deduplication (default `24`). */
  errorWindowHours?: number;
  /** Include raw `recentBuckets` rows from `perf_metrics_1m` (default `false`). */
  includeBuckets?: boolean;
  /** Optional collector whose pending samples will be flushed before reading (when `flushPending !== false`). */
  collector?: OpsMetricsCollector;
  flushPending?: boolean;
  /** Container memory limit in MB used to calibrate OOM thresholds (default 384). */
  memLimitMb?: number;
  /** Clock provider for deterministic testing. */
  now?: () => number;
}

export interface AdminOpsHandlerOptions extends Omit<OpsSummaryOptions, 'windowMinutes' | 'date' | 'includeBuckets'> {
  /** Optional explicit admin token override (defaults to `process.env.SNJLW_ADMIN_TOKEN`). */
  adminToken?: string | undefined;
  /** Optional dynamic getter for `wsOnlineCount`. */
  getWsOnlineCount?: () => number;
  /** Optional dynamic getter for `buildId`. */
  getBuildId?: () => string | null;
  defaultWindowMinutes?: number;
}

interface PerfBucketDbRow {
  bucket_minute: string;
  route: string;
  req_count: number;
  err_5xx: number;
  p50_ms: number;
  p95_ms: number;
  max_ms: number;
}

interface SlowQueryDbRow {
  id: number;
  created_at: string;
  label: string;
  duration_ms: number;
}

interface TelemetryErrorDbRow {
  created_at: string;
  session_id: string;
  meta_json: string | null;
}

interface DailyTotalsDbRow {
  total_events: number;
  unique_sessions: number;
  dau: number;
}

interface EventMetaDbRow {
  event_name: string;
  session_id: string;
  tutorial_step: number | null;
  meta_json: string | null;
}

interface RollupDbRow {
  day: string;
  event_name: string;
  dimension: string;
  count: number;
  unique_sessions: number;
}

interface CountDbRow {
  cnt: number;
}

interface PragmaSingleRow {
  page_count?: number;
  page_size?: number;
}

function round4(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10_000) / 10_000;
}

/**
 * Strict fail-closed admin token verification matching `server/app.ts` convention:
 * - Returns `false` when `SNJLW_ADMIN_TOKEN` is unset, empty, or whitespace-only.
 * - Accepts `Authorization: Bearer <token>` or `x-admin-token: <token>`.
 * - Compares SHA-256 digests with `crypto.timingSafeEqual`.
 * - Never echoes or leaks token material.
 */
export function isAuthorizedOpsAdmin(
  req: http.IncomingMessage,
  explicitExpected?: string,
): boolean {
  const expected = explicitExpected !== undefined ? explicitExpected : process.env.SNJLW_ADMIN_TOKEN;
  if (typeof expected !== 'string' || expected.trim().length === 0) {
    return false;
  }

  let candidate: string | null = null;
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match?.[1]) {
      candidate = match[1].trim();
    }
  }
  if (!candidate) {
    const tokenHeader = req.headers['x-admin-token'];
    if (typeof tokenHeader === 'string' && tokenHeader.trim().length > 0) {
      candidate = tokenHeader.trim();
    }
  }
  if (!candidate) {
    return false;
  }

  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const candidateDigest = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, candidateDigest);
}

/** Measure SQLite storage footprint (db + WAL + SHM on disk, or PRAGMA page size for `:memory:`). */
export function getSqliteDbSizeBytes(db: DatabaseSync, dbPath?: string): number {
  if (dbPath && dbPath !== ':memory:') {
    let total = 0;
    let foundAny = false;
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        const stat = fs.statSync(`${dbPath}${suffix}`);
        if (stat.isFile()) {
          total += stat.size;
          foundAny = true;
        }
      } catch {
        // missing sidecar file is normal
      }
    }
    if (foundAny) return total;
  }

  try {
    const countRow = db.prepare('PRAGMA page_count').get() as PragmaSingleRow | undefined;
    const sizeRow = db.prepare('PRAGMA page_size').get() as PragmaSingleRow | undefined;
    const pages = Number(countRow?.page_count ?? 0);
    const pageSize = Number(sizeRow?.page_size ?? 0);
    if (Number.isFinite(pages) && Number.isFinite(pageSize) && pages >= 0 && pageSize >= 0) {
      return pages * pageSize;
    }
  } catch {
    // ignore pragma error
  }
  return 0;
}

/** Convert epoch ms to `Asia/Shanghai` (UTC+8) `YYYY-MM-DD` string. */
export function formatUtc8Date(tsMs: number): string {
  return new Date(tsMs + UTC8_OFFSET_MS).toISOString().slice(0, 10);
}

function getUtc8DayBoundsIso(dateStr: string): { startIso: string; endIso: string } {
  const startMs = Date.parse(`${dateStr}T00:00:00.000Z`) - UTC8_OFFSET_MS;
  const endMs = startMs + 86_400_000;
  return {
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(endMs).toISOString(),
  };
}

function safeParseMeta(metaJson: string | null): Record<string, unknown> | null {
  if (!metaJson || typeof metaJson !== 'string') return null;
  try {
    const parsed = JSON.parse(metaJson) as unknown;
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { message: String(parsed) };
  } catch {
    return { message: metaJson.slice(0, 240) };
  }
}

function prefixBefore(value: string, delimiter: RegExp): string {
  const index = value.search(delimiter);
  return index < 0 ? value : value.slice(0, index);
}

function normalizeServerErrorText(raw: string): string {
  return raw
    .replace(/https?:\/\/[^\s)'"]+/gi, (url) => {
      const noQuery = prefixBefore(url, /[?#]/);
      const segs = noQuery.split('/').filter(Boolean);
      return segs.slice(-2).join('/');
    })
    .replace(/-[A-Za-z0-9_-]{6,}\.(m?js|ts|tsx)\b/g, '-[hash].$1')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/:\d+(?::\d+)?\b/g, '')
    .replace(/\b[0-9a-f]{10,}\b/gi, '<hex>')
    .replace(/\b\d+\b/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim();
}

function computeFallbackFingerprint(message: string, stack: string | null, source: string | null): string {
  const normMsg = normalizeServerErrorText(message).slice(0, 200);
  const firstFrame = stack
    ? normalizeServerErrorText(
        stack
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
          .slice(0, 3)
          .join(' | '),
      ).slice(0, 240)
    : '';
  const normSource = source ? normalizeServerErrorText(source).slice(0, 120) : '';
  const digest = crypto
    .createHash('sha256')
    .update(`${normMsg}\n${firstFrame}\n${normSource}`, 'utf8')
    .digest('hex')
    .slice(0, 16);
  return `fp_${digest}`;
}

function sanitizeBreadcrumbs(raw: unknown): ErrorBreadcrumb[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: ErrorBreadcrumb[] = [];
  for (const item of raw.slice(-15)) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const rawKind = obj.kind;
    const kind: ErrorBreadcrumb['kind'] =
      typeof rawKind === 'string' && VALID_BREADCRUMB_KINDS.has(rawKind as ErrorBreadcrumb['kind'])
        ? (rawKind as ErrorBreadcrumb['kind'])
        : 'custom';
    const message =
      typeof obj.message === 'string'
        ? obj.message.replace(/\s+/g, ' ').trim().slice(0, 160)
        : '';
    if (!message) continue;
    const ts = typeof obj.ts === 'number' && Number.isFinite(obj.ts) ? Math.floor(obj.ts) : 0;
    const crumb: ErrorBreadcrumb = { ts, kind, message };
    if (typeof obj.data === 'object' && obj.data !== null && !Array.isArray(obj.data)) {
      const cleanData: Record<string, string | number | boolean | null> = {};
      let keys = 0;
      for (const [k, v] of Object.entries(obj.data as Record<string, unknown>)) {
        if (keys >= 8) break;
        if (v === null || typeof v === 'boolean') {
          cleanData[k.slice(0, 32)] = v;
          keys += 1;
        } else if (typeof v === 'number' && Number.isFinite(v)) {
          cleanData[k.slice(0, 32)] = v;
          keys += 1;
        } else if (typeof v === 'string') {
          cleanData[k.slice(0, 32)] = v.slice(0, 80);
          keys += 1;
        }
      }
      if (keys > 0) crumb.data = cleanData;
    }
    out.push(crumb);
  }
  return out.length > 0 ? out : undefined;
}

function extractParsedClientError(metaJson: string | null): {
  fingerprint: string;
  message: string;
  buildId: string | null;
  stack: string | null;
  breadcrumbs: ErrorBreadcrumb[] | undefined;
} {
  const meta = safeParseMeta(metaJson);
  let rawMessage = 'Unknown client error';
  if (typeof meta?.message === 'string' && meta.message.trim().length > 0) {
    rawMessage = meta.message.trim();
  } else if (typeof meta?._truncated === 'string' && meta._truncated.trim().length > 0) {
    const msgMatch = /"message"\s*:\s*"([^"]{1,240})/.exec(meta._truncated);
    rawMessage = msgMatch?.[1] ? msgMatch[1] : meta._truncated.slice(0, 240);
  }

  const stack =
    typeof meta?.stack === 'string' && meta.stack.trim().length > 0
      ? meta.stack.trim().slice(0, 600)
      : null;
  const source =
    typeof meta?.source === 'string' && meta.source.trim().length > 0
      ? meta.source.trim().slice(0, 160)
      : null;

  let buildId: string | null = null;
  if (typeof meta?.buildId === 'string' && meta.buildId.trim().length > 0) {
    buildId = meta.buildId.trim().slice(0, 64);
  } else if (typeof meta?._truncated === 'string') {
    const buildMatch = /"buildId"\s*:\s*"([^"]{1,64})"/.exec(meta._truncated);
    if (buildMatch?.[1]) buildId = buildMatch[1];
  }

  let fingerprint: string | null = null;
  if (
    typeof meta?.fingerprint === 'string' &&
    /^[a-zA-Z0-9_:-]{4,64}$/.test(meta.fingerprint.trim())
  ) {
    fingerprint = meta.fingerprint.trim();
  } else if (typeof meta?._truncated === 'string') {
    const fpMatch = /"fingerprint"\s*:\s*"([a-zA-Z0-9_:-]{4,64})"/.exec(meta._truncated);
    if (fpMatch?.[1]) fingerprint = fpMatch[1];
  }

  const resolvedFp = fingerprint ?? computeFallbackFingerprint(rawMessage, stack, source);
  const sampleMessage = rawMessage.replace(/\s+/g, ' ').trim().slice(0, 240);
  const breadcrumbs = sanitizeBreadcrumbs(meta?.breadcrumbs);

  return { fingerprint: resolvedFp, message: sampleMessage, buildId, stack, breadcrumbs };
}

function readStringField(obj: Record<string, unknown> | null, ...keys: string[]): string | null {
  if (!obj) return null;
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.length > 0) return trimmed;
    }
  }
  return null;
}

function readFiniteNonNegNumber(obj: Record<string, unknown> | null, ...keys: string[]): number | null {
  if (!obj) return null;
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      return val;
    }
  }
  return null;
}

function normalizeHostLabel(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      return new URL(trimmed).host.toLowerCase().slice(0, 64);
    } catch {
      return trimmed.slice(0, 64);
    }
  }
  return prefixBefore(trimmed, /[/?#]/).toLowerCase().slice(0, 64);
}

/** Query daily base rollup rows (`dimension = ''`) for historical trend reporting. */
export function listDailyRollups(db: DatabaseSync, days = 30): OpsDailyRollupRow[] {
  const clamped = Math.max(1, Math.min(365, Math.floor(Number.isFinite(days) ? days : 30)));
  const rows = db
    .prepare(
      `
      SELECT day, event_name, dimension, count, unique_sessions
      FROM telemetry_daily_rollup
      WHERE dimension = ''
      ORDER BY day DESC, count DESC, event_name ASC
      LIMIT ?
    `,
    )
    .all(clamped * 32) as unknown as RollupDbRow[];

  return rows.map((row) => ({
    day: row.day,
    eventName: row.event_name,
    count: Number(row.count),
    uniqueSessions: Number(row.unique_sessions),
  }));
}

type StepTotals = { count: number } & ({ sessions: Set<string> } | { uniqueSessions: number });

function buildFtueFunnel(steps: ReadonlyMap<number, StepTotals>): OpsFtueStepStat[] {
  let previous = 0;
  return [...steps.entries()].sort(([a], [b]) => a - b).map(([step, stat]) => {
    const uniqueSessions = 'sessions' in stat ? stat.sessions.size : stat.uniqueSessions;
    const dropoffRate = previous > 0 ? round4(Math.max(0, (previous - uniqueSessions) / previous)) : null;
    previous = uniqueSessions;
    return { step, count: stat.count, uniqueSessions, dropoffRate };
  });
}

function buildDailyStatsFromRollup(
  db: DatabaseSync,
  date: string,
  knownModals: readonly string[],
  topModalsLimit: number,
): OpsDailyStats {
  const rows = db
    .prepare(
      `
      SELECT day, event_name, dimension, count, unique_sessions
      FROM telemetry_daily_rollup
      WHERE day = ?
    `,
    )
    .all(date) as unknown as RollupDbRow[];

  let totalEvents = 0;
  let maxUniqueSessions = 0;
  const modalMap = new Map<string, OpsModalStat>();
  const ftueMap = new Map<number, { count: number; uniqueSessions: number }>();
  const quotaMap = new Map<string, OpsQuotaHitStat>();
  const cdnMap = new Map<string, { pickCount: number; fallbackCount: number }>();

  for (const row of rows) {
    const count = Number(row.count);
    const uniqueSessions = Number(row.unique_sessions);
    if (row.dimension === '') {
      totalEvents += count;
      if (uniqueSessions > maxUniqueSessions) maxUniqueSessions = uniqueSessions;
      continue;
    }

    if (row.dimension.startsWith('modal:')) {
      const modalKind = row.dimension.slice('modal:'.length);
      let entry = modalMap.get(modalKind);
      if (!entry) {
        entry = { modalKind, openCount: 0, closeCount: 0, uniqueSessions: 0, avgDurationMs: null };
        modalMap.set(modalKind, entry);
      }
      if (row.event_name === 'modal_open') {
        entry.openCount += count;
        entry.uniqueSessions = Math.max(entry.uniqueSessions, uniqueSessions);
      } else if (row.event_name === 'modal_close') {
        entry.closeCount += count;
      }
    } else if (row.dimension.startsWith('ftue:') && row.event_name === 'ftue_step') {
      const step = Number(row.dimension.slice('ftue:'.length));
      if (Number.isInteger(step)) {
        ftueMap.set(step, { count, uniqueSessions });
      }
    } else if (row.dimension.startsWith('quota:') && row.event_name === 'quota_hit') {
      const activityKey = row.dimension.slice('quota:'.length);
      quotaMap.set(activityKey, { activityKey, count, uniqueSessions });
    } else if (row.dimension.startsWith('cdn:')) {
      const host = normalizeHostLabel(row.dimension.slice('cdn:'.length));
      let entry = cdnMap.get(host);
      if (!entry) {
        entry = { pickCount: 0, fallbackCount: 0 };
        cdnMap.set(host, entry);
      }
      if (row.event_name === 'asset_cdn_pick') entry.pickCount += count;
      if (row.event_name === 'asset_fallback') entry.fallbackCount += count;
    }
  }

  const topModals = [...modalMap.values()]
    .filter((m) => m.openCount > 0 || m.closeCount > 0)
    .sort((a, b) => b.openCount - a.openCount || b.uniqueSessions - a.uniqueSessions || a.modalKind.localeCompare(b.modalKind))
    .slice(0, topModalsLimit);

  const zeroClickModals = knownModals.filter((k) => (modalMap.get(k)?.openCount ?? 0) === 0);

  const ftueFunnel = buildFtueFunnel(ftueMap);

  const quotaHits = [...quotaMap.values()].sort(
    (a, b) => b.count - a.count || a.activityKey.localeCompare(b.activityKey),
  );

  const cdnStats: OpsCdnHostStat[] = [...cdnMap.entries()]
    .map(([host, stat]) => {
      const total = stat.pickCount + stat.fallbackCount;
      return {
        host,
        pickCount: stat.pickCount,
        fallbackCount: stat.fallbackCount,
        hitRate: total > 0 ? round4(stat.pickCount / total) : 0,
        avgLatencyMs: null,
      };
    })
    .sort((a, b) => b.pickCount - a.pickCount || b.fallbackCount - a.fallbackCount || a.host.localeCompare(b.host));

  return {
    date,
    dau: maxUniqueSessions,
    uniqueSessions: maxUniqueSessions,
    totalEvents,
    topModals,
    zeroClickModals,
    ftueFunnel,
    quotaHits,
    cdnStats,
  };
}

function buildDailyStats(
  db: DatabaseSync,
  date: string,
  knownModals: readonly string[],
  topModalsLimit: number,
): OpsDailyStats {
  const { startIso, endIso } = getUtc8DayBoundsIso(date);

  const totalsRow = db
    .prepare(
      `
      SELECT
        COUNT(*) AS total_events,
        COUNT(DISTINCT session_id) AS unique_sessions,
        COUNT(DISTINCT COALESCE('u:' || CAST(user_id AS TEXT), 's:' || session_id)) AS dau
      FROM telemetry_events
      WHERE created_at >= ? AND created_at < ?
    `,
    )
    .get(startIso, endIso) as DailyTotalsDbRow | undefined;

  const totalEvents = Number(totalsRow?.total_events ?? 0);
  if (totalEvents === 0) {
    // Fall back to rolled-up daily history when querying dates older than 7-day raw retention
    const rollupCount = db
      .prepare('SELECT COUNT(*) AS cnt FROM telemetry_daily_rollup WHERE day = ?')
      .get(date) as CountDbRow | undefined;
    if (Number(rollupCount?.cnt ?? 0) > 0) {
      return buildDailyStatsFromRollup(db, date, knownModals, topModalsLimit);
    }
    return {
      date,
      dau: 0,
      uniqueSessions: 0,
      totalEvents: 0,
      topModals: [],
      zeroClickModals: [...knownModals],
      ftueFunnel: [],
      quotaHits: [],
      cdnStats: [],
    };
  }

  const detailRows = db
    .prepare(
      `
      SELECT event_name, session_id, tutorial_step, meta_json
      FROM telemetry_events
      WHERE created_at >= ? AND created_at < ?
        AND event_name IN (
          'modal_open', 'modal_close', 'ftue_step', 'quota_hit', 'asset_cdn_pick', 'asset_fallback'
        )
    `,
    )
    .all(startIso, endIso) as unknown as EventMetaDbRow[];

  const modalAcc = new Map<
    string,
    { openCount: number; closeCount: number; sessions: Set<string>; durationSum: number; durationCount: number }
  >();
  const ftueAcc = new Map<number, { count: number; sessions: Set<string> }>();
  const quotaAcc = new Map<string, { count: number; sessions: Set<string> }>();
  const cdnAcc = new Map<
    string,
    {
      pickCount: number;
      fallbackCount: number;
      pickLatencySum: number;
      pickLatencyCount: number;
      fallbackLatencySum: number;
      fallbackLatencyCount: number;
    }
  >();

  for (const row of detailRows) {
    const meta = safeParseMeta(row.meta_json);

    if (row.event_name === 'modal_open' || row.event_name === 'modal_close') {
      const modalKind = readStringField(meta, 'modalKind', 'kind', 'modal');
      if (!modalKind) continue;
      const safeKind = modalKind.slice(0, 48);
      let entry = modalAcc.get(safeKind);
      if (!entry) {
        entry = { openCount: 0, closeCount: 0, sessions: new Set(), durationSum: 0, durationCount: 0 };
        modalAcc.set(safeKind, entry);
      }
      entry.sessions.add(row.session_id);
      if (row.event_name === 'modal_open') {
        entry.openCount += 1;
      } else {
        entry.closeCount += 1;
        const durationMs = readFiniteNonNegNumber(meta, 'durationMs', 'duration_ms');
        if (durationMs !== null) {
          entry.durationSum += durationMs;
          entry.durationCount += 1;
        }
      }
    } else if (row.event_name === 'ftue_step') {
      let step: number | null =
        typeof row.tutorial_step === 'number' && Number.isInteger(row.tutorial_step)
          ? row.tutorial_step
          : null;
      if (step === null) {
        const metaStep = readFiniteNonNegNumber(meta, 'step', 'tutorialStep');
        if (metaStep !== null && Number.isInteger(metaStep)) {
          step = metaStep;
        }
      }
      if (step === null) continue;
      let entry = ftueAcc.get(step);
      if (!entry) {
        entry = { count: 0, sessions: new Set() };
        ftueAcc.set(step, entry);
      }
      entry.count += 1;
      entry.sessions.add(row.session_id);
    } else if (row.event_name === 'quota_hit') {
      const activityKey = readStringField(meta, 'activityKey', 'activity_key', 'activity');
      if (!activityKey) continue;
      const safeKey = activityKey.slice(0, 48);
      let entry = quotaAcc.get(safeKey);
      if (!entry) {
        entry = { count: 0, sessions: new Set() };
        quotaAcc.set(safeKey, entry);
      }
      entry.count += 1;
      entry.sessions.add(row.session_id);
    } else if (row.event_name === 'asset_cdn_pick' || row.event_name === 'asset_fallback') {
      const rawHost =
        row.event_name === 'asset_fallback'
          ? readStringField(meta, 'fromHost', 'host', 'fromMirrorId', 'mirrorId')
          : readStringField(meta, 'host', 'mirrorId');
      if (!rawHost) continue;
      const host = normalizeHostLabel(rawHost);
      let entry = cdnAcc.get(host);
      if (!entry) {
        entry = {
          pickCount: 0,
          fallbackCount: 0,
          pickLatencySum: 0,
          pickLatencyCount: 0,
          fallbackLatencySum: 0,
          fallbackLatencyCount: 0,
        };
        cdnAcc.set(host, entry);
      }
      const latencyMs = readFiniteNonNegNumber(meta, 'latencyMs', 'rttMs', 'latency_ms');
      if (row.event_name === 'asset_cdn_pick') {
        entry.pickCount += 1;
        if (latencyMs !== null) {
          entry.pickLatencySum += latencyMs;
          entry.pickLatencyCount += 1;
        }
      } else {
        entry.fallbackCount += 1;
        if (latencyMs !== null) {
          entry.fallbackLatencySum += latencyMs;
          entry.fallbackLatencyCount += 1;
        }
      }
    }
  }

  const allModalStats: OpsModalStat[] = [...modalAcc.entries()].map(([modalKind, stat]) => ({
    modalKind,
    openCount: stat.openCount,
    closeCount: stat.closeCount,
    uniqueSessions: stat.sessions.size,
    avgDurationMs: stat.durationCount > 0 ? round2(stat.durationSum / stat.durationCount) : null,
  }));

  const topModals = allModalStats
    .sort((a, b) => b.openCount - a.openCount || b.uniqueSessions - a.uniqueSessions || a.modalKind.localeCompare(b.modalKind))
    .slice(0, topModalsLimit);

  const zeroClickModals = knownModals.filter((kind) => (modalAcc.get(kind)?.openCount ?? 0) === 0);

  const ftueFunnel = buildFtueFunnel(ftueAcc);

  const quotaHits: OpsQuotaHitStat[] = [...quotaAcc.entries()]
    .map(([activityKey, stat]) => ({
      activityKey,
      count: stat.count,
      uniqueSessions: stat.sessions.size,
    }))
    .sort((a, b) => b.count - a.count || b.uniqueSessions - a.uniqueSessions || a.activityKey.localeCompare(b.activityKey));

  const cdnStats: OpsCdnHostStat[] = [...cdnAcc.entries()]
    .map(([host, stat]) => {
      const total = stat.pickCount + stat.fallbackCount;
      const avgLatencyMs =
        stat.pickLatencyCount > 0
          ? round2(stat.pickLatencySum / stat.pickLatencyCount)
          : stat.fallbackLatencyCount > 0
            ? round2(stat.fallbackLatencySum / stat.fallbackLatencyCount)
            : null;
      return {
        host,
        pickCount: stat.pickCount,
        fallbackCount: stat.fallbackCount,
        // Raw host groups are created by one pick or fallback and always have a sample.
        hitRate: round4(stat.pickCount / total),
        avgLatencyMs,
      };
    })
    .sort((a, b) => b.pickCount - a.pickCount || b.fallbackCount - a.fallbackCount || a.host.localeCompare(b.host));

  return {
    date,
    dau: Number(totalsRow?.dau ?? 0),
    uniqueSessions: Number(totalsRow?.unique_sessions ?? 0),
    totalEvents,
    topModals,
    zeroClickModals,
    ftueFunnel,
    quotaHits,
    cdnStats,
  };
}

/** Build the complete `OpsSummaryResponse` snapshot from SQLite + runtime stats. */
export function buildOpsSummary(
  db: DatabaseSync,
  options: OpsSummaryOptions = {},
): OpsSummaryResponse {
  const nowMs = (options.now ?? Date.now)();
  if (options.collector && options.flushPending !== false) {
    options.collector.flush(nowMs);
  }

  const windowMinutes = Math.max(
    1,
    Math.min(1_440, Math.floor(Number.isFinite(options.windowMinutes) ? (options.windowMinutes as number) : 60)),
  );
  const topModalsLimit = Math.max(1, Math.min(50, Math.floor(options.topModalsLimit ?? 5)));
  const slowQueryLimit = Math.max(1, Math.min(100, Math.floor(options.slowQueryLimit ?? 20)));
  const errorFingerprintLimit = Math.max(
    1,
    Math.min(100, Math.floor(options.errorFingerprintLimit ?? 25)),
  );
  const errorWindowHours = Math.max(1, Math.min(168, Math.floor(options.errorWindowHours ?? 24)));
  const knownModals = options.knownModals ?? DEFAULT_KNOWN_MODALS;
  const date =
    typeof options.date === 'string' && DATE_RE.test(options.date)
      ? options.date
      : formatUtc8Date(nowMs);

  const windowStartMs = nowMs - windowMinutes * 60_000;
  const windowStartIso = new Date(windowStartMs).toISOString();
  const cutoffBucket = formatBucketMinute(windowStartMs);

  // 1. Route performance summary over `windowMinutes`
  const bucketRows = db
    .prepare(
      `
      SELECT bucket_minute, route, req_count, err_5xx, p50_ms, p95_ms, max_ms
      FROM perf_metrics_1m
      WHERE bucket_minute >= ?
      ORDER BY bucket_minute DESC, route ASC
    `,
    )
    .all(cutoffBucket) as unknown as PerfBucketDbRow[];

  const routeMap = new Map<
    string,
    { reqCount: number; err5xx: number; p50Weighted: number; p95Weighted: number; maxMs: number }
  >();
  for (const row of bucketRows) {
    const reqCount = Number(row.req_count);
    const err5xx = Number(row.err_5xx);
    const p50 = Number(row.p50_ms);
    const p95 = Number(row.p95_ms);
    const maxMs = Number(row.max_ms);

    let acc = routeMap.get(row.route);
    if (!acc) {
      acc = { reqCount: 0, err5xx: 0, p50Weighted: 0, p95Weighted: 0, maxMs: 0 };
      routeMap.set(row.route, acc);
    }
    acc.reqCount += reqCount;
    acc.err5xx += err5xx;
    acc.p50Weighted += p50 * reqCount;
    acc.p95Weighted += p95 * reqCount;
    if (maxMs > acc.maxMs) acc.maxMs = maxMs;
  }

  const routePerf: OpsRoutePerfSummary[] = [...routeMap.entries()]
    .map(([route, acc]) => {
      const maxMs = round2(acc.maxMs);
      const p50Ms = acc.reqCount > 0 ? Math.min(maxMs, round2(acc.p50Weighted / acc.reqCount)) : 0;
      const p95Ms =
        acc.reqCount > 0
          ? Math.min(maxMs, Math.max(p50Ms, round2(acc.p95Weighted / acc.reqCount)))
          : 0;
      return {
        route,
        reqCount: acc.reqCount,
        err5xx: acc.err5xx,
        err5xxRate: acc.reqCount > 0 ? round4(acc.err5xx / acc.reqCount) : 0,
        p50Ms,
        p95Ms,
        maxMs,
      };
    })
    .sort((a, b) => b.p95Ms - a.p95Ms || b.reqCount - a.reqCount || a.route.localeCompare(b.route));

  // 2. Recent slow queries (> 50ms) inside window
  const slowRows = db
    .prepare(
      `
      SELECT id, created_at, label, duration_ms
      FROM slow_queries
      WHERE created_at >= ?
      ORDER BY id DESC
      LIMIT ?
    `,
    )
    .all(windowStartIso, slowQueryLimit) as unknown as SlowQueryDbRow[];

  const slowQueries: SlowQueryRow[] = slowRows.map((row) => ({
    id: Number(row.id),
    createdAt: row.created_at,
    label: row.label,
    durationMs: round2(Number(row.duration_ms)),
  }));

  // 3. Deduplicated recent client_error fingerprints (+ historical check for `isNew`)
  const errSinceIso = new Date(
    nowMs - Math.max(windowMinutes * 60_000, errorWindowHours * 3_600_000),
  ).toISOString();
  const latestTelemetryRow = db
    .prepare('SELECT MAX(created_at) AS latest FROM telemetry_events')
    .get() as { latest: string | null } | undefined;
  const latestTelemetryCreatedAt =
    typeof latestTelemetryRow?.latest === 'string' && latestTelemetryRow.latest.length > 0
      ? latestTelemetryRow.latest
      : null;

  const errorRows: TelemetryErrorDbRow[] =
    latestTelemetryCreatedAt !== null && latestTelemetryCreatedAt >= errSinceIso
      ? (db
          .prepare(
            `
            SELECT created_at, session_id, meta_json
            FROM telemetry_events
            WHERE event_name = 'client_error' AND created_at >= ?
            ORDER BY created_at ASC, id ASC
          `,
          )
          .all(errSinceIso) as unknown as TelemetryErrorDbRow[])
      : [];

  const fpMap = new Map<
    string,
    {
      count: number;
      sessions: Set<string>;
      firstSeenAt: string;
      lastSeenAt: string;
      sampleMessage: string;
      sampleBuildId: string | null;
      sampleStack: string | null;
      sampleBreadcrumbs: ErrorBreadcrumb[] | undefined;
    }
  >();

  for (const row of errorRows) {
    const parsed = extractParsedClientError(row.meta_json);
    let acc = fpMap.get(parsed.fingerprint);
    if (!acc) {
      acc = {
        count: 0,
        sessions: new Set(),
        firstSeenAt: row.created_at,
        lastSeenAt: row.created_at,
        sampleMessage: parsed.message,
        sampleBuildId: parsed.buildId,
        sampleStack: parsed.stack,
        sampleBreadcrumbs: parsed.breadcrumbs,
      };
      fpMap.set(parsed.fingerprint, acc);
    }
    acc.count += 1;
    acc.sessions.add(row.session_id);
    if (row.created_at < acc.firstSeenAt) acc.firstSeenAt = row.created_at;
    if (row.created_at >= acc.lastSeenAt) {
      acc.lastSeenAt = row.created_at;
      acc.sampleMessage = parsed.message;
      if (parsed.buildId) acc.sampleBuildId = parsed.buildId;
      if (parsed.stack) acc.sampleStack = parsed.stack;
      if (parsed.breadcrumbs) acc.sampleBreadcrumbs = parsed.breadcrumbs;
    }
  }

  // Only scan prior historical `client_error` rows when at least one recent error candidate could be `isNew`.
  // Prevents full historical error-row scans + JSON parsing on frozen `telemetry_events` tables.
  const historicalFingerprints = new Set<string>();
  const needsPriorFingerprintCheck = [...fpMap.values()].some(
    (acc) => acc.firstSeenAt >= windowStartIso,
  );
  if (needsPriorFingerprintCheck) {
    const priorErrorRows = db
      .prepare(
        `
        SELECT created_at, session_id, meta_json
        FROM telemetry_events
        WHERE event_name = 'client_error' AND created_at < ?
      `,
      )
      .all(errSinceIso) as unknown as TelemetryErrorDbRow[];
    for (const row of priorErrorRows) {
      historicalFingerprints.add(extractParsedClientError(row.meta_json).fingerprint);
    }
  }

  const errorFingerprints: OpsErrorFingerprintSummary[] = [...fpMap.entries()]
    .map(([fingerprint, acc]) => {
      const item: OpsErrorFingerprintSummary = {
        fingerprint,
        count: acc.count,
        uniqueSessions: acc.sessions.size,
        firstSeenAt: acc.firstSeenAt,
        lastSeenAt: acc.lastSeenAt,
        sampleMessage: acc.sampleMessage,
        sampleBuildId: acc.sampleBuildId,
        isNew: !historicalFingerprints.has(fingerprint) && acc.firstSeenAt >= windowStartIso,
      };
      if (acc.sampleStack !== null) item.sampleStack = acc.sampleStack;
      if (acc.sampleBreadcrumbs !== undefined) item.sampleBreadcrumbs = acc.sampleBreadcrumbs;
      return item;
    })
    .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt) || b.count - a.count)
    .slice(0, errorFingerprintLimit);

  // 4. Daily player & feature stats
  const dailyStats = buildDailyStats(db, date, knownModals, topModalsLimit);

  // 5. Health & memory summary
  const mem = process.memoryUsage();
  const rssMb = round2(mem.rss / (1024 * 1024));
  const heapUsedMb = round2(mem.heapUsed / (1024 * 1024));
  const dbSizeBytes = getSqliteDbSizeBytes(db, options.dbPath);
  const telemetryCountRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM telemetry_events')
    .get() as CountDbRow | undefined;
  const telemetryRowCount = Number(telemetryCountRow?.cnt ?? 0);
  const lastPrunedAt = getOpsMeta(db, LAST_PRUNED_META_KEY);
  const uptimeSec =
    typeof options.startedAtMs === 'number' && Number.isFinite(options.startedAtMs)
      ? Math.max(0, Math.floor((nowMs - options.startedAtMs) / 1000))
      : Math.max(0, Math.floor(process.uptime()));

  const hasCritical5xx = routePerf.some((r) => r.err5xx >= 5 && r.err5xxRate >= 0.1);
  const hasAny5xx = routePerf.some((r) => r.err5xx > 0);
  const hasSlowP95 = routePerf.some((r) => r.p95Ms > 300);

  // Calibrated OOM thresholds for 384m container (P1 >= 280M degraded, P0 >= 330M critical)
  // or 256m container (P1 >= 180M, P0 >= 220M), replacing legacy unreachable 512M threshold.
  const envMemLimit = Number(process.env.SNJLW_MEM_LIMIT_MB ?? 384);
  const memLimitMb =
    options.memLimitMb ?? (Number.isFinite(envMemLimit) && envMemLimit > 0 ? envMemLimit : 384);
  const oomP1Mb = memLimitMb <= 256 ? 180 : 280;
  const oomP0Mb = memLimitMb <= 256 ? 220 : 330;

  let status: OpsHealthSummary['status'] = 'healthy';
  if (hasCritical5xx || rssMb >= oomP0Mb) {
    status = 'critical';
  } else if (rssMb >= oomP1Mb || hasSlowP95 || hasAny5xx || slowQueries.length > 0) {
    status = 'degraded';
  }

  const health: OpsHealthSummary = {
    ok: status !== 'critical',
    status,
    uptimeSec,
    wsOnlineCount: Math.max(0, Math.floor(options.wsOnlineCount ?? 0)),
    buildId: options.buildId ?? null,
    nodeVersion: process.version,
    rssMb,
    heapUsedMb,
    dbSizeBytes,
    telemetryRowCount,
    lastPrunedAt,
  };

  const response: OpsSummaryResponse = {
    ok: true,
    generatedAt: new Date(nowMs).toISOString(),
    windowMinutes,
    health,
    rssMb,
    dbSizeBytes,
    routePerf,
    slowQueries,
    errorFingerprints,
    dailyStats,
  };

  if (options.includeBuckets) {
    const recentBuckets: PerfMetric1mRow[] = bucketRows.map((row) => ({
      bucketMinute: row.bucket_minute,
      route: row.route,
      reqCount: Number(row.req_count),
      err5xx: Number(row.err_5xx),
      p50Ms: round2(Number(row.p50_ms)),
      p95Ms: round2(Number(row.p95_ms)),
      maxMs: round2(Number(row.max_ms)),
    }));
    response.recentBuckets = recentBuckets;
  }

  return response;
}

function sendOpsJson(
  res: http.ServerResponse,
  status: number,
  payload: unknown,
): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.byteLength,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function parseQueryParams(rawUrl: string | undefined): URLSearchParams {
  if (!rawUrl) return new URLSearchParams();
  const qIdx = rawUrl.indexOf('?');
  return qIdx >= 0 ? new URLSearchParams(rawUrl.slice(qIdx + 1)) : new URLSearchParams();
}

function parseClampedInt(raw: string | null, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

/**
 * HTTP handler for `GET /api/admin/ops/summary`.
 * Strictly fail-closed (`403`) whenever `SNJLW_ADMIN_TOKEN` is unset, empty, or mismatched.
 */
export function handleAdminOpsSummary(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  db: DatabaseSync,
  options: AdminOpsHandlerOptions = {},
): void {
  if (!isAuthorizedOpsAdmin(req, options.adminToken)) {
    sendOpsJson(res, 403, { error: 'forbidden' });
    return;
  }

  const method = (req.method ?? 'GET').toUpperCase();
  if (method !== 'GET') {
    sendOpsJson(res, 405, { error: 'METHOD_NOT_ALLOWED' });
    return;
  }

  const params = parseQueryParams(req.url);
  const defaultWindow = options.defaultWindowMinutes ?? 60;
  const windowMinutes = parseClampedInt(params.get('window'), defaultWindow, 1, 1_440);
  const topModalsLimit = parseClampedInt(
    params.get('topModals'),
    options.topModalsLimit ?? 5,
    1,
    50,
  );
  const rawDate = params.get('date');
  const date = rawDate && DATE_RE.test(rawDate) ? rawDate : undefined;
  const bucketsRaw = (params.get('buckets') ?? '').toLowerCase();
  const includeBuckets = bucketsRaw === '1' || bucketsRaw === 'true';

  const summary = buildOpsSummary(db, {
    ...options,
    windowMinutes,
    topModalsLimit,
    date,
    includeBuckets,
    wsOnlineCount: options.getWsOnlineCount ? options.getWsOnlineCount() : options.wsOnlineCount,
    buildId: options.getBuildId ? options.getBuildId() : options.buildId,
  });

  sendOpsJson(res, 200, summary);
}

/** Convenience factory returning a bound `(req, res) => void` handler for `server/app.ts`. */
export function createAdminOpsSummaryHandler(
  db: DatabaseSync,
  options: AdminOpsHandlerOptions = {},
): (req: http.IncomingMessage, res: http.ServerResponse) => void {
  return (req, res) => {
    handleAdminOpsSummary(req, res, db, options);
  };
}
