import { performance } from 'node:perf_hooks';
import type { DatabaseSync } from 'node:sqlite';

export const DEFAULT_FLUSH_INTERVAL_MS = 60_000;
export const DEFAULT_MAX_SAMPLES_PER_BUCKET = 2_048;
export const DEFAULT_MAX_ROUTES_PER_BUCKET = 128;
export const DEFAULT_SLOW_QUERY_THRESHOLD_MS = 50;
export const DEFAULT_SLOW_QUERY_MAX_ROWS = 500;
export const DEFAULT_SLOW_QUERY_RETENTION_DAYS = 14;

const MAX_ROUTE_LEN = 96;
const MAX_SLOW_LABEL_LEN = 160;
const OTHER_ROUTE = '/api/:other';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGITS_RE = /^\d+$/;
const LONG_HEX_RE = /^[0-9a-f]{12,}$/i;
const ATTACHMENT_FILE_RE = /^\d{10,}_[0-9a-f]{8,}\.[a-z0-9]{1,8}$/i;
const ROOM_CODE_PARENT_SEGMENTS = new Set(['room', 'rooms', 'match', 'matches', 'pvp', 'invite', 'lobbies']);
const ROOM_CODE_RE = /^(?:(?:rm|room|pvp|m)[_-])?[a-z0-9]{4,16}$/i;
const UPPER_ALNUM_CODE_RE = /^(?=.*[A-Z])(?=.*\d)[A-Z0-9_-]{5,16}$/;
const OPAQUE_TOKEN_RE = /^(?=.*\d)(?=.*[a-z])[a-z0-9_-]{20,}$/i;
const KNOWN_HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

export interface OpsMetricsCollectorOptions {
  flushIntervalMs?: number;
  maxSamplesPerBucket?: number;
  maxRoutesPerBucket?: number;
  now?: () => number;
  onFlushError?: (err: unknown) => void;
}

export interface RecordMetricOptions {
  method?: string;
  timestampMs?: number;
}

export interface FlushOptions {
  /** When true, only flushes buckets strictly older than `nowMs`'s minute. Default `false`. */
  onlyCompletedMinutes?: boolean;
}

export interface SlowQueryOptions {
  /** Strict threshold in milliseconds; queries with `durationMs > thresholdMs` are recorded. Default `50`. */
  thresholdMs?: number;
  /** Maximum rows retained in `slow_queries`. Default `500`. */
  maxRows?: number;
  /** Retention window in days for `slow_queries`. Default `14`. */
  retentionDays?: number;
}

export interface TrackableRequest {
  method?: string;
  url?: string;
}

export interface TrackableResponse {
  statusCode: number;
  once: (event: 'finish', listener: () => void) => unknown;
}

interface BucketAccumulator {
  bucketMinute: string;
  route: string;
  reqCount: number;
  err5xx: number;
  maxMs: number;
  samples: number[];
  seenForReservoir: number;
}

export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

/** Format a UTC epoch timestamp in ms into `'YYYY-MM-DDTHH:MM'`. */
export function formatBucketMinute(tsMs: number): string {
  const safeMs = Number.isFinite(tsMs) ? tsMs : Date.now();
  return new Date(safeMs).toISOString().slice(0, 16);
}

/**
 * Nearest-rank percentile on a numeric slice (`p` in `[0, 1]`).
 * Copies and sorts only if `alreadySorted` is `false`.
 */
export function computePercentile(
  values: readonly number[],
  p: number,
  alreadySorted = true,
): number {
  if (values.length === 0) return 0;
  const sorted = alreadySorted ? values : values.slice().sort((a, b) => a - b);
  const clampedP = Math.max(0, Math.min(1, Number.isFinite(p) ? p : 0));
  const rank = Math.max(1, Math.ceil(clampedP * sorted.length));
  const value = sorted[Math.min(sorted.length - 1, rank - 1)] ?? 0;
  return round2(Math.max(0, value));
}

function sanitizeMethod(raw: string | undefined): string | null {
  if (!raw) return null;
  const upper = raw.trim().toUpperCase();
  return KNOWN_HTTP_METHODS.has(upper) ? upper : null;
}

/**
 * Normalize dynamic route segments (IDs, save slots, room codes, UUIDs, hex tokens,
 * uploaded filenames) to keep `perf_metrics_1m` route cardinality strictly bounded.
 */
export function normalizeRoute(rawPathOrRoute: string, method?: string): string {
  let resolvedMethod = sanitizeMethod(method);
  let rawPath = rawPathOrRoute.trim();

  if (!resolvedMethod) {
    const spaceIdx = rawPath.indexOf(' ');
    if (spaceIdx > 0) {
      const maybeMethod = sanitizeMethod(rawPath.slice(0, spaceIdx));
      if (maybeMethod) {
        resolvedMethod = maybeMethod;
        rawPath = rawPath.slice(spaceIdx + 1).trim();
      }
    }
  }

  const hashIdx = rawPath.indexOf('#');
  if (hashIdx >= 0) rawPath = rawPath.slice(0, hashIdx);
  const queryIdx = rawPath.indexOf('?');
  if (queryIdx >= 0) rawPath = rawPath.slice(0, queryIdx);

  if (rawPath.startsWith('http://') || rawPath.startsWith('https://')) {
    try {
      rawPath = new URL(rawPath).pathname;
    } catch {
      rawPath = '/';
    }
  }

  const collapsed = rawPath.replace(/\/{2,}/g, '/');
  const trimmed = collapsed.length > 1 ? collapsed.replace(/\/+$/, '') : collapsed || '/';
  const parts = trimmed.split('/').filter(Boolean);

  if (parts.length === 0) {
    return resolvedMethod ? `${resolvedMethod} /` : '/';
  }

  const normalized: string[] = [];
  for (let i = 0; i < parts.length && normalized.length < 8; i++) {
    const rawSeg = parts[i] ?? '';
    const seg = rawSeg.trim();
    const prev = (normalized[i - 1] ?? '').toLowerCase();
    const prev2 = (normalized[i - 2] ?? '').toLowerCase();

    if (!seg) continue;

    if (prev === 'attachments') {
      normalized.push(':file');
    } else if (prev === 'saves' && prev2 === 'api' && DIGITS_RE.test(seg)) {
      normalized.push(':slot');
    } else if (UUID_RE.test(seg)) {
      normalized.push(':id');
    } else if (ATTACHMENT_FILE_RE.test(seg)) {
      normalized.push(':file');
    } else if (DIGITS_RE.test(seg)) {
      normalized.push(':id');
    } else if (LONG_HEX_RE.test(seg)) {
      normalized.push(':token');
    } else if (
      ROOM_CODE_PARENT_SEGMENTS.has(prev) &&
      seg !== 'queue' &&
      seg !== 'state' &&
      seg !== 'history' &&
      seg !== 'leaderboard' &&
      seg !== 'ratings' &&
      seg !== 'create' &&
      seg !== 'join' &&
      (/\d/.test(seg) || seg.length >= 6) &&
      ROOM_CODE_RE.test(seg)
    ) {
      normalized.push(':code');
    } else if (UPPER_ALNUM_CODE_RE.test(seg)) {
      normalized.push(':code');
    } else if (OPAQUE_TOKEN_RE.test(seg)) {
      normalized.push(':token');
    } else if (seg.startsWith(':')) {
      normalized.push(seg.slice(0, 24));
    } else {
      normalized.push(seg.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 32));
    }
  }

  const joined = `/${normalized.join('/')}`.slice(0, MAX_ROUTE_LEN);
  return resolvedMethod ? `${resolvedMethod} ${joined}`.slice(0, MAX_ROUTE_LEN) : joined;
}

function sanitizeLabel(raw: string, maxLen: number): string {
  const collapsed = raw.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!collapsed) return 'unknown';
  return collapsed.slice(0, maxLen);
}

/**
 * In-memory per-minute HTTP latency & 5xx collector that flushes aggregated
 * P50 / P95 / max metrics into `perf_metrics_1m` with zero external middleware.
 */
export class OpsMetricsCollector {
  private readonly db: DatabaseSync;
  private readonly flushIntervalMs: number;
  private readonly maxSamplesPerBucket: number;
  private readonly maxRoutesPerBucket: number;
  private readonly now: () => number;
  private readonly onFlushError?: (err: unknown) => void;
  private readonly buckets = new Map<string, BucketAccumulator>();
  private readonly routesPerMinute = new Map<string, Set<string>>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(db: DatabaseSync, options: OpsMetricsCollectorOptions = {}) {
    this.db = db;
    this.flushIntervalMs = Math.max(
      1_000,
      Math.floor(options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS),
    );
    this.maxSamplesPerBucket = Math.max(
      32,
      Math.floor(options.maxSamplesPerBucket ?? DEFAULT_MAX_SAMPLES_PER_BUCKET),
    );
    this.maxRoutesPerBucket = Math.max(
      8,
      Math.floor(options.maxRoutesPerBucket ?? DEFAULT_MAX_ROUTES_PER_BUCKET),
    );
    this.now = options.now ?? Date.now;
    this.onFlushError = options.onFlushError;
  }

  record(
    routeOrPath: string,
    durationMs: number,
    statusCode: number,
    options?: RecordMetricOptions,
  ): void {
    if (!Number.isFinite(durationMs)) return;
    const safeDuration = Math.max(0, durationMs);
    const tsMs = options?.timestampMs ?? this.now();
    const bucketMinute = formatBucketMinute(tsMs);

    let route = normalizeRoute(routeOrPath, options?.method);
    let minuteRoutes = this.routesPerMinute.get(bucketMinute);
    if (!minuteRoutes) {
      minuteRoutes = new Set<string>();
      this.routesPerMinute.set(bucketMinute, minuteRoutes);
    }
    if (!minuteRoutes.has(route)) {
      if (minuteRoutes.size >= this.maxRoutesPerBucket) {
        const prefix = sanitizeMethod(options?.method);
        route = prefix ? `${prefix} ${OTHER_ROUTE}` : OTHER_ROUTE;
      }
      minuteRoutes.add(route);
    }

    const key = `${bucketMinute}\0${route}`;
    let acc = this.buckets.get(key);
    if (!acc) {
      acc = {
        bucketMinute,
        route,
        reqCount: 0,
        err5xx: 0,
        maxMs: 0,
        samples: [],
        seenForReservoir: 0,
      };
      this.buckets.set(key, acc);
    }

    acc.reqCount += 1;
    if (statusCode >= 500) {
      acc.err5xx += 1;
    }
    if (safeDuration > acc.maxMs) {
      acc.maxMs = safeDuration;
    }

    acc.seenForReservoir += 1;
    if (acc.samples.length < this.maxSamplesPerBucket) {
      acc.samples.push(safeDuration);
    } else {
      // Deterministic stride replacement bounds memory while preserving spread
      const replaceIdx = (acc.seenForReservoir * 2654435761) >>> 0;
      const slot = replaceIdx % acc.seenForReservoir;
      if (slot < this.maxSamplesPerBucket) {
        acc.samples[slot] = safeDuration;
      }
    }
  }

  /** Attach a minimal `'finish'` listener to measure a single HTTP request. */
  trackRequest(req: TrackableRequest, res: TrackableResponse, pathname?: string): void {
    const start = performance.now();
    const routeInput = pathname ?? req.url ?? '/';
    const method = req.method;
    res.once('finish', () => {
      const elapsed = performance.now() - start;
      this.record(routeInput, elapsed, res.statusCode, { method });
    });
  }

  getPendingCount(): number {
    let total = 0;
    for (const acc of this.buckets.values()) {
      total += acc.reqCount;
    }
    return total;
  }

  /**
   * Flush buffered per-minute metrics into `perf_metrics_1m` inside a single transaction.
   * When the same `(bucket_minute, route)` was already flushed earlier, counts are summed,
   * `max_ms` takes the maximum, and `p50_ms` / `p95_ms` combine via request-weighted average
   * while maintaining `p50_ms <= p95_ms <= max_ms`.
   */
  flush(nowMs?: number, options?: FlushOptions): number {
    if (this.buckets.size === 0) return 0;

    const onlyCompleted = options?.onlyCompletedMinutes === true;
    const currentBucket = onlyCompleted ? formatBucketMinute(nowMs ?? this.now()) : null;

    const toFlush: Array<[string, BucketAccumulator]> = [];
    for (const entry of this.buckets.entries()) {
      if (currentBucket !== null && entry[1].bucketMinute >= currentBucket) {
        continue;
      }
      toFlush.push(entry);
    }
    if (toFlush.length === 0) return 0;

    const upsertStmt = this.db.prepare(
      `
      INSERT INTO perf_metrics_1m (
        bucket_minute, route, req_count, err_5xx, p50_ms, p95_ms, max_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(bucket_minute, route) DO UPDATE SET
        req_count = perf_metrics_1m.req_count + excluded.req_count,
        err_5xx = perf_metrics_1m.err_5xx + excluded.err_5xx,
        p50_ms = ROUND(
          (perf_metrics_1m.p50_ms * perf_metrics_1m.req_count + excluded.p50_ms * excluded.req_count)
          / (perf_metrics_1m.req_count + excluded.req_count),
          2
        ),
        p95_ms = ROUND(
          MIN(
            MAX(perf_metrics_1m.max_ms, excluded.max_ms),
            MAX(
              (perf_metrics_1m.p50_ms * perf_metrics_1m.req_count + excluded.p50_ms * excluded.req_count)
                / (perf_metrics_1m.req_count + excluded.req_count),
              (perf_metrics_1m.p95_ms * perf_metrics_1m.req_count + excluded.p95_ms * excluded.req_count)
                / (perf_metrics_1m.req_count + excluded.req_count)
            )
          ),
          2
        ),
        max_ms = ROUND(MAX(perf_metrics_1m.max_ms, excluded.max_ms), 2)
    `,
    );

    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const [, acc] of toFlush) {
        const sorted = acc.samples.slice().sort((a, b) => a - b);
        const maxMs = round2(acc.maxMs);
        const p50Ms = Math.min(maxMs, computePercentile(sorted, 0.5, true));
        const p95Ms = Math.min(maxMs, Math.max(p50Ms, computePercentile(sorted, 0.95, true)));
        upsertStmt.run(
          acc.bucketMinute,
          acc.route,
          acc.reqCount,
          acc.err5xx,
          p50Ms,
          p95Ms,
          maxMs,
        );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback failure
      }
      throw err;
    }

    const flushedMinutes = new Set<string>();
    for (const [key, acc] of toFlush) {
      this.buckets.delete(key);
      flushedMinutes.add(acc.bucketMinute);
    }
    for (const minute of flushedMinutes) {
      let stillPresent = false;
      for (const acc of this.buckets.values()) {
        if (acc.bucketMinute === minute) {
          stillPresent = true;
          break;
        }
      }
      if (!stillPresent) {
        this.routesPerMinute.delete(minute);
      }
    }

    return toFlush.length;
  }

  startPeriodicFlush(intervalMs?: number): void {
    this.stop(false);
    const ms = Math.max(1_000, Math.floor(intervalMs ?? this.flushIntervalMs));
    this.timer = setInterval(() => {
      try {
        this.flush();
      } catch (err) {
        this.onFlushError?.(err);
      }
    }, ms);
    this.timer.unref();
  }

  stop(flushBeforeStop = true): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (flushBeforeStop) {
      try {
        this.flush();
      } catch (err) {
        this.onFlushError?.(err);
      }
    }
  }
}

/**
 * Record a SQL query into `slow_queries` strictly when `durationMs > thresholdMs` (default 50ms).
 * Automatically enforces age + row-count retention so the table stays bounded.
 * Returns `true` when recorded, `false` when below threshold or invalid.
 */
export function recordSlowQuery(
  db: DatabaseSync,
  label: string,
  durationMs: number,
  now: () => number = Date.now,
  options: SlowQueryOptions = {},
): boolean {
  const thresholdMs =
    typeof options.thresholdMs === 'number' && Number.isFinite(options.thresholdMs)
      ? Math.max(0, options.thresholdMs)
      : DEFAULT_SLOW_QUERY_THRESHOLD_MS;

  if (!Number.isFinite(durationMs) || durationMs <= thresholdMs) {
    return false;
  }

  const nowMs = now();
  const createdAt = new Date(nowMs).toISOString();
  const safeLabel = sanitizeLabel(label, MAX_SLOW_LABEL_LEN);
  const safeDuration = round2(durationMs);

  const maxRows = Math.max(10, Math.floor(options.maxRows ?? DEFAULT_SLOW_QUERY_MAX_ROWS));
  const retentionDays = Math.max(
    1,
    Math.floor(options.retentionDays ?? DEFAULT_SLOW_QUERY_RETENTION_DAYS),
  );
  const cutoffIso = new Date(nowMs - retentionDays * 86_400_000).toISOString();

  db.prepare(
    'INSERT INTO slow_queries (created_at, label, duration_ms) VALUES (?, ?, ?)',
  ).run(createdAt, safeLabel, safeDuration);

  db.prepare('DELETE FROM slow_queries WHERE created_at < ?').run(cutoffIso);
  db.prepare(
    `
    DELETE FROM slow_queries
    WHERE id NOT IN (
      SELECT id FROM slow_queries ORDER BY id DESC LIMIT ?
    )
  `,
  ).run(maxRows);

  return true;
}

/**
 * Execute a synchronous SQLite operation and record it into `slow_queries`
 * if elapsed duration strictly exceeds `thresholdMs` (default 50ms).
 */
export function measureSql<T>(
  db: DatabaseSync,
  label: string,
  fn: () => T,
  now: () => number = Date.now,
  options: SlowQueryOptions = {},
): T {
  const start = performance.now();
  try {
    return fn();
  } finally {
    const elapsed = performance.now() - start;
    recordSlowQuery(db, label, elapsed, now, options);
  }
}
