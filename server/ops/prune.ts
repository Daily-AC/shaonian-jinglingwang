import type { DatabaseSync } from 'node:sqlite';
import { formatBucketMinute } from './metrics.ts';
import { setOpsMeta } from './schema.ts';

export const DEFAULT_TELEMETRY_RETENTION_DAYS = 7;
export const DEFAULT_PERF_RETENTION_DAYS = 30;
export const DEFAULT_PRUNE_SLOW_QUERY_RETENTION_DAYS = 14;
export const DEFAULT_PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const LAST_PRUNED_META_KEY = 'last_pruned_at';

export interface TelemetryPruneOptions {
  /** Raw `telemetry_events` retention window in days (default `7`). Rows strictly older are rolled up & deleted. */
  retentionDays?: number;
  /** `perf_metrics_1m` retention window in days (default `30`). */
  perfRetentionDays?: number;
  /** `slow_queries` retention window in days (default `14`). */
  slowQueryRetentionDays?: number;
  /** Clock provider for deterministic testing. */
  now?: () => number;
}

export interface TelemetryPruneResult {
  rolledUpRows: number;
  deletedRows: number;
  deletedPerfRows: number;
  deletedSlowQueryRows: number;
  cutoffIso: string;
  prunedAt: string;
}

export interface DailyPrunerOptions extends TelemetryPruneOptions {
  intervalMs?: number;
  runOnStart?: boolean;
  onPrune?: (result: TelemetryPruneResult) => void;
  onError?: (err: unknown) => void;
}

export interface DailyPrunerHandle {
  runNow: () => TelemetryPruneResult;
  stop: () => void;
}

/**
 * Transactionally roll up raw `telemetry_events` older than `retentionDays` (default 7 days)
 * into `telemetry_daily_rollup`, delete the old raw rows, and prune aged `perf_metrics_1m`
 * (default 30 days) and `slow_queries` (default 14 days).
 *
 * Days are bucketed in `Asia/Shanghai` (UTC+8) to align with the game's daily calendar.
 */
export function rollupAndPruneTelemetry(
  db: DatabaseSync,
  options: TelemetryPruneOptions = {},
): TelemetryPruneResult {
  const nowMs = (options.now ?? Date.now)();
  const retentionDays = Math.max(
    1,
    Math.floor(options.retentionDays ?? DEFAULT_TELEMETRY_RETENTION_DAYS),
  );
  const perfRetentionDays = Math.max(
    1,
    Math.floor(options.perfRetentionDays ?? DEFAULT_PERF_RETENTION_DAYS),
  );
  const slowQueryRetentionDays = Math.max(
    1,
    Math.floor(options.slowQueryRetentionDays ?? DEFAULT_PRUNE_SLOW_QUERY_RETENTION_DAYS),
  );

  const cutoffIso = new Date(nowMs - retentionDays * 86_400_000).toISOString();
  const perfCutoffBucket = formatBucketMinute(nowMs - perfRetentionDays * 86_400_000);
  const slowCutoffIso = new Date(nowMs - slowQueryRetentionDays * 86_400_000).toISOString();
  const prunedAt = new Date(nowMs).toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    // 1. Base daily event counts (dimension = '')
    const baseRollupRes = db
      .prepare(
        `
        INSERT INTO telemetry_daily_rollup (day, event_name, dimension, count, unique_sessions)
        SELECT
          substr(datetime(created_at, '+8 hours'), 1, 10) AS day,
          event_name,
          '' AS dimension,
          COUNT(*) AS count,
          COUNT(DISTINCT session_id) AS unique_sessions
        FROM telemetry_events
        WHERE created_at < ?
        GROUP BY substr(datetime(created_at, '+8 hours'), 1, 10), event_name
        ON CONFLICT(day, event_name, dimension) DO UPDATE SET
          count = telemetry_daily_rollup.count + excluded.count,
          unique_sessions = telemetry_daily_rollup.unique_sessions + excluded.unique_sessions
      `,
      )
      .run(cutoffIso);

    // 2. Key dimensional breakdowns (modalKind, quota activityKey, CDN host, FTUE step)
    const dimRollupRes = db
      .prepare(
        `
        INSERT INTO telemetry_daily_rollup (day, event_name, dimension, count, unique_sessions)
        SELECT day, event_name, dimension, COUNT(*) AS count, COUNT(DISTINCT session_id) AS unique_sessions
        FROM (
          SELECT
            substr(datetime(created_at, '+8 hours'), 1, 10) AS day,
            event_name,
            session_id,
            CASE
              WHEN event_name IN ('modal_open', 'modal_close')
                AND meta_json IS NOT NULL AND json_valid(meta_json)
                AND typeof(json_extract(meta_json, '$.modalKind')) = 'text'
                AND length(json_extract(meta_json, '$.modalKind')) > 0
                THEN 'modal:' || substr(json_extract(meta_json, '$.modalKind'), 1, 48)
              WHEN event_name = 'quota_hit'
                AND meta_json IS NOT NULL AND json_valid(meta_json)
                AND typeof(json_extract(meta_json, '$.activityKey')) = 'text'
                AND length(json_extract(meta_json, '$.activityKey')) > 0
                THEN 'quota:' || substr(json_extract(meta_json, '$.activityKey'), 1, 48)
              WHEN event_name = 'asset_cdn_pick'
                AND meta_json IS NOT NULL AND json_valid(meta_json)
                AND typeof(json_extract(meta_json, '$.host')) = 'text'
                AND length(json_extract(meta_json, '$.host')) > 0
                THEN 'cdn:' || substr(json_extract(meta_json, '$.host'), 1, 64)
              WHEN event_name = 'asset_fallback'
                AND meta_json IS NOT NULL AND json_valid(meta_json)
                AND typeof(COALESCE(json_extract(meta_json, '$.fromHost'), json_extract(meta_json, '$.host'))) = 'text'
                AND length(COALESCE(json_extract(meta_json, '$.fromHost'), json_extract(meta_json, '$.host'))) > 0
                THEN 'cdn:' || substr(COALESCE(json_extract(meta_json, '$.fromHost'), json_extract(meta_json, '$.host')), 1, 64)
              WHEN event_name = 'ftue_step' AND tutorial_step IS NOT NULL
                THEN 'ftue:' || CAST(tutorial_step AS TEXT)
              ELSE NULL
            END AS dimension
          FROM telemetry_events
          WHERE created_at < ?
        )
        WHERE dimension IS NOT NULL
        GROUP BY day, event_name, dimension
        ON CONFLICT(day, event_name, dimension) DO UPDATE SET
          count = telemetry_daily_rollup.count + excluded.count,
          unique_sessions = telemetry_daily_rollup.unique_sessions + excluded.unique_sessions
      `,
      )
      .run(cutoffIso);

    // 3. Delete rolled-up raw rows (> retentionDays)
    const delTelemetryRes = db
      .prepare('DELETE FROM telemetry_events WHERE created_at < ?')
      .run(cutoffIso);

    // 4. Prune old minute-level performance buckets (> perfRetentionDays)
    const delPerfRes = db
      .prepare('DELETE FROM perf_metrics_1m WHERE bucket_minute < ?')
      .run(perfCutoffBucket);

    // 5. Prune old slow queries (> slowQueryRetentionDays)
    const delSlowRes = db
      .prepare('DELETE FROM slow_queries WHERE created_at < ?')
      .run(slowCutoffIso);

    // 6. Record last prune timestamp
    setOpsMeta(db, LAST_PRUNED_META_KEY, prunedAt, prunedAt);

    db.exec('COMMIT');

    return {
      rolledUpRows: Number(baseRollupRes.changes) + Number(dimRollupRes.changes),
      deletedRows: Number(delTelemetryRes.changes),
      deletedPerfRows: Number(delPerfRes.changes),
      deletedSlowQueryRows: Number(delSlowRes.changes),
      cutoffIso,
      prunedAt,
    };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback failure
    }
    throw err;
  }
}

/**
 * Start a background daily scheduler with `.unref()` so it never prevents clean exit.
 */
export function startDailyTelemetryPruner(
  db: DatabaseSync,
  options: DailyPrunerOptions = {},
): DailyPrunerHandle {
  const intervalMs = Math.max(
    60_000,
    Math.floor(options.intervalMs ?? DEFAULT_PRUNE_INTERVAL_MS),
  );

  const runNow = (): TelemetryPruneResult => {
    const res = rollupAndPruneTelemetry(db, options);
    options.onPrune?.(res);
    return res;
  };

  if (options.runOnStart) {
    try {
      runNow();
    } catch (err) {
      options.onError?.(err);
    }
  }

  const timer = setInterval(() => {
    try {
      runNow();
    } catch (err) {
      options.onError?.(err);
    }
  }, intervalMs);
  timer.unref();

  return {
    runNow,
    stop: () => {
      clearInterval(timer);
    },
  };
}
