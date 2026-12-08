import type { DatabaseSync } from 'node:sqlite';

interface OpsMetaRow {
  value: string;
}

/**
 * Initialize observability tables on an existing `node:sqlite` `DatabaseSync` instance.
 * Safe to call repeatedly (fully idempotent).
 */
export function initOpsSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS perf_metrics_1m (
      bucket_minute TEXT NOT NULL,
      route TEXT NOT NULL,
      req_count INTEGER NOT NULL,
      err_5xx INTEGER NOT NULL,
      p50_ms REAL NOT NULL,
      p95_ms REAL NOT NULL,
      max_ms REAL NOT NULL,
      PRIMARY KEY (bucket_minute, route)
    );
    CREATE INDEX IF NOT EXISTS idx_perf_metrics_1m_bucket
      ON perf_metrics_1m(bucket_minute DESC);

    CREATE TABLE IF NOT EXISTS slow_queries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      label TEXT NOT NULL,
      duration_ms REAL NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_slow_queries_created
      ON slow_queries(created_at DESC);

    CREATE TABLE IF NOT EXISTS telemetry_daily_rollup (
      day TEXT NOT NULL,
      event_name TEXT NOT NULL,
      dimension TEXT NOT NULL DEFAULT '',
      count INTEGER NOT NULL DEFAULT 0,
      unique_sessions INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, event_name, dimension)
    );
    CREATE INDEX IF NOT EXISTS idx_telemetry_daily_rollup_day
      ON telemetry_daily_rollup(day DESC);

    CREATE TABLE IF NOT EXISTS ops_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

export function getOpsMeta(db: DatabaseSync, key: string): string | null {
  const row = db
    .prepare('SELECT value FROM ops_meta WHERE key = ?')
    .get(key) as OpsMetaRow | undefined;
  return typeof row?.value === 'string' ? row.value : null;
}

export function setOpsMeta(
  db: DatabaseSync,
  key: string,
  value: string,
  updatedAtIso: string,
): void {
  db.prepare(
    `
    INSERT INTO ops_meta (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      updated_at = excluded.updated_at
  `,
  ).run(key, value, updatedAtIso);
}
