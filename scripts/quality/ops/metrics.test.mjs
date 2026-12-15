import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import {
  DEFAULT_FLUSH_INTERVAL_MS, DEFAULT_MAX_ROUTES_PER_BUCKET, DEFAULT_MAX_SAMPLES_PER_BUCKET,
  DEFAULT_SLOW_QUERY_MAX_ROWS, DEFAULT_SLOW_QUERY_RETENTION_DAYS, DEFAULT_SLOW_QUERY_THRESHOLD_MS,
  OpsMetricsCollector, computePercentile, formatBucketMinute, measureSql, recordSlowQuery, round2,
} from '../../../server/ops/metrics.ts';
import { instant, iso, day, list, metricsDb, schedule } from './fixture.mjs';

const clock = () => instant;
const times = (db) => list(db, 'SELECT * FROM perf_metrics_1m ORDER BY bucket_minute,route');
const slows = (db) => list(db, 'SELECT created_at,label,duration_ms FROM slow_queries ORDER BY id');

test('timestamps and nearest-rank durations are finite, clamped and rounded to hundredths', (t) => {
  t.mock.method(Date, 'now', clock);
  assert.equal(formatBucketMinute(NaN), '2025-03-15T16:00');
  assert.equal(formatBucketMinute(instant - 1), '2025-03-15T15:59');
  assert.equal(round2(1.999), 2);
  assert.equal(round2(-1.231), -1.23);
  assert.equal(round2(NaN), 0);
  assert.equal(round2(Infinity), 0);
  assert.equal(computePercentile([], 0.5), 0);
  assert.equal(computePercentile([-1], 0.5), 0);
  assert.equal(computePercentile([undefined], 0.5), 0);
  const sample = Object.freeze([2.222, 3.3351, 10.202, 12.12]);
  for (const [p, expected] of [[NaN, 2.22], [-1, 2.22], [0, 2.22], [0.5, 3.34], [0.51, 10.2], [0.95, 12.12], [3, 12.12]]) {
    assert.equal(computePercentile(sample, p), expected);
    assert.equal(computePercentile(Object.freeze([12.12, 3.3351, 2.222, 10.202]), p, false), expected);
  }
});

test('flush combines split minutes, waits for a completed minute when asked and keeps 5xx counts', (t) => {
  const db = metricsDb(t);
  const metrics = new OpsMetricsCollector(db, { now: clock });
  assert.equal(metrics.flush(), 0);
  metrics.record('/api/stats', NaN, 500);
  metrics.record('/api/stats', Infinity, 503);
  assert.equal(metrics.getPendingCount(), 0);
  const prev = { timestampMs: instant - 1, method: 'get' };
  for (const [ms, code] of [[100, 500], [3.125, 499], [2.12, 200], [-9, 501]]) metrics.record('/api/list', ms, code, prev);
  metrics.record('/api/list', 18, 200, { method: 'GET' });
  metrics.record('/api/future', 11, 200, { timestampMs: instant + 60_000 });
  assert.equal(metrics.getPendingCount(), 6);
  assert.equal(metrics.flush(undefined, { onlyCompletedMinutes: true }), 1);
  assert.deepEqual(times(db), [{
    bucket_minute: '2025-03-15T15:59', route: 'GET /api/list', req_count: 4, err_5xx: 2,
    p50_ms: 2.12, p95_ms: 100, max_ms: 100,
  }]);
  assert.equal(metrics.getPendingCount(), 2);
  assert.equal(metrics.flush(instant, { onlyCompletedMinutes: true }), 0);
  metrics.record('/api/list', 20, 500, prev);
  assert.equal(metrics.flush(instant + 60_000, { onlyCompletedMinutes: true }), 2);
  assert.deepEqual(times(db)[0], {
    bucket_minute: '2025-03-15T15:59', route: 'GET /api/list', req_count: 5, err_5xx: 3,
    p50_ms: 5.7, p95_ms: 84, max_ms: 100,
  });
  assert.equal(metrics.flush(), 1);
  assert.deepEqual(times(db).map((r) => r.bucket_minute), ['2025-03-15T15:59', '2025-03-15T16:00', '2025-03-15T16:01']);
  assert.equal(metrics.getPendingCount(), 0);
});

test('a new metric arriving during a flush keeps the minute route budget until it too is flushed', (t) => {
  const db = metricsDb(t);
  const metrics = new OpsMetricsCollector(db, { now: clock, maxRoutesPerBucket: 2 });
  for (let i = 0; i < 8; i++) metrics.record('/x/item' + i, i, 200);
  metrics.record('/x/item7', 12, 202);
  db.function('observe_insert', () => {
    metrics.record('/x/extra', 1, 200, { method: 'GET' });
    return 0;
  });
  db.exec("CREATE TEMP TRIGGER observe AFTER INSERT ON perf_metrics_1m WHEN NEW.route='/x/item0' BEGIN SELECT observe_insert(); END");
  assert.equal(metrics.flush(), 8);
  assert.equal(metrics.getPendingCount(), 1);
  db.exec('DROP TRIGGER observe');
  metrics.record('/x/overflow', 12, 500);
  metrics.record('/x/other', 11, 404, { method: 'GET' });
  assert.equal(metrics.flush(), 2);
  const rows = times(db);
  assert.equal(rows.length, 10);
  assert.equal(rows.find((row) => row.route === '/x/item7').req_count, 2);
  assert.equal(rows.find((row) => row.route === '/api/:other').err_5xx, 1);
  assert.equal(rows.find((row) => row.route === 'GET /api/:other').req_count, 2);
  metrics.record('/x/fresh', 2, 200);
  metrics.flush();
  assert.ok(times(db).some((row) => row.route === '/x/fresh'));
});

test('the latency reservoir is bounded and repeatable even after the sampling limit', (t) => {
  assert.equal(DEFAULT_MAX_SAMPLES_PER_BUCKET, 2048);
  assert.equal(DEFAULT_MAX_ROUTES_PER_BUCKET, 128);
  for (const [limit, count, median, tail] of [
    [1, 33, 16, 32], [32.5, 45, 18, 44], [32, 99, 33, 94], [undefined, 4096, 1860, 3888],
  ]) {
    const db = metricsDb(t);
    const metrics = new OpsMetricsCollector(db, { maxSamplesPerBucket: limit, now: clock });
    for (let i = 1; i <= count; i++) metrics.record('/play', i, 200);
    assert.equal(metrics.flush(), 1);
    const [row] = times(db);
    assert.deepEqual([row.req_count, row.p50_ms, row.p95_ms, row.max_ms], [count, median, tail, count]);
  }
});

test('finish is tracked once, with explicit paths replacing request URLs and monotonic durations', (t) => {
  const db = metricsDb(t);
  t.mock.method(Date, 'now', clock);
  let elapsed = 0;
  t.mock.method(performance, 'now', () => elapsed);
  const stats = new OpsMetricsCollector(db);
  for (const [req, path] of [[{}, undefined], [{ method: 'put', url: '/api/saves/2' }, undefined], [{ url: '/unused' }, '/chosen']]) {
    const response = new EventEmitter();
    stats.trackRequest(req, response, path);
    elapsed += 14.226;
    response.statusCode = 500;
    response.emit('finish');
    response.emit('finish');
  }
  assert.equal(stats.getPendingCount(), 3);
  stats.stop();
  const rows = times(db);
  assert.deepEqual(rows.map((r) => r.route), ['/', '/chosen', 'PUT /api/saves/:slot']);
  assert.ok(rows.every((r) => r.max_ms === 14.23 && r.req_count === 1 && r.err_5xx === 1));
});

test('flush and stop errors leave buffered observations available for a retry', (t) => {
  const db = metricsDb(t);
  const { handles, cancelled } = schedule(t);
  const errors = [];
  const stats = new OpsMetricsCollector(db, { onFlushError: (err) => errors.push(err), now: clock });
  stats.record('/ok', 10, 200);
  stats.record('/retry', 20, 502);
  stats.startPeriodicFlush();
  assert.equal(DEFAULT_FLUSH_INTERVAL_MS, 60_000);
  assert.equal(handles[0].ms, DEFAULT_FLUSH_INTERVAL_MS);
  assert.equal(handles[0].unref.mock.callCount(), 1);
  stats.startPeriodicFlush(1);
  assert.equal(handles[1].ms, 1000);
  assert.deepEqual(cancelled, [handles[0]]);
  assert.equal(stats.getPendingCount(), 2);
  for (const mode of ['ABORT', 'ROLLBACK']) {
    db.exec("CREATE TEMP TRIGGER fail BEFORE INSERT ON perf_metrics_1m WHEN NEW.route='/retry' " +
      "BEGIN SELECT RAISE(" + mode + ", 'failed to write');END");
    handles[1].run();
    assert.equal(stats.getPendingCount(), 2);
    assert.deepEqual(times(db), []);
    stats.stop();
    db.exec('DROP TRIGGER fail');
  }
  assert.equal(errors.length, 4);
  assert.ok(errors.every((e) => /failed to write/.test(e.message)));
  assert.deepEqual(cancelled, [handles[0], handles[1]]);
  assert.equal(stats.flush(), 2);
  assert.equal(times(db).length, 2);
});

test('slow queries use a strict threshold, bounded labels and both age and count retention', (t) => {
  const db = metricsDb(t);
  t.mock.method(Date, 'now', clock);
  assert.equal(DEFAULT_SLOW_QUERY_THRESHOLD_MS, 50);
  assert.equal(DEFAULT_SLOW_QUERY_MAX_ROWS, 500);
  assert.equal(DEFAULT_SLOW_QUERY_RETENTION_DAYS, 14);
  for (const duration of [50, NaN, -10, Infinity]) assert.equal(recordSlowQuery(db, 'skip', duration), false);
  assert.equal(recordSlowQuery(db, 'unused', 0, clock, { thresholdMs: -1 }), false);
  assert.equal(recordSlowQuery(db, ' n\ra\n\tb  query ', 50.166), true);
  assert.equal(recordSlowQuery(db, '  ', 0.1, clock, { thresholdMs: 0 }), true);
  assert.equal(recordSlowQuery(db, 'x'.repeat(180), 51, clock, { thresholdMs: Infinity }), true);
  assert.deepEqual(slows(db), [
    { created_at: iso(instant), label: 'n a b query', duration_ms: 50.17 },
    { created_at: iso(instant), label: 'unknown', duration_ms: 0.1 },
    { created_at: iso(instant), label: 'x'.repeat(160), duration_ms: 51 },
  ]);
  assert.equal(recordSlowQuery(db, 'edge', 70, () => instant + 14 * day), true);
  assert.equal(slows(db).length, 4);
  assert.equal(recordSlowQuery(db, 'expired', 70, () => instant + 14 * day + 1), true);
  assert.deepEqual(slows(db).map((r) => r.label), ['edge', 'expired']);
  for (let i = 1; i <= 14; i++) recordSlowQuery(db, 'test' + i, 6, () => instant + 16 * day,
    { thresholdMs: 5, maxRows: 1, retentionDays: 0 });
  assert.deepEqual(slows(db).map((r) => r.label), Array.from({ length: 10 }, (_, i) => 'test' + (i + 5)));
});

test('slow operations preserve results and propagate original exceptions', (t) => {
  const db = metricsDb(t);
  t.mock.method(Date, 'now', clock);
  let ms = 8;
  t.mock.method(performance, 'now', () => ms);
  assert.equal(measureSql(db, 'query', () => { ms += 61; return 5; }), 5);
  const failure = new Error('query failed');
  assert.throws(() => measureSql(db, 'failed', () => { ms += 2; throw failure; }, clock, { thresholdMs: 1 }),
    (e) => e === failure);
  assert.deepEqual(slows(db).map((row) => [row.label, row.duration_ms]), [['query', 61], ['failed', 2]]);
});

test('an empty flush needs no clock or transaction and partial flushes free only completed route budgets', (t) => {
  const db = metricsDb(t);
  const stopped = new OpsMetricsCollector(db, { now: () => { throw Error('clock unavailable'); } });
  assert.equal(stopped.flush(undefined, { onlyCompletedMinutes: true }), 0);
  const stats = new OpsMetricsCollector(db, { now: clock, maxRoutesPerBucket: 8 });
  stats.record('/current', 1, 200);
  db.exec('BEGIN IMMEDIATE');
  try {
    assert.equal(stats.flush(instant, { onlyCompletedMinutes: true }), 0);
  } finally {
    db.exec('ROLLBACK');
  }
  for (let i = 0; i < 8; i++) stats.record('/old/group' + i, 1, 200, { timestampMs: instant - 1 });
  assert.equal(stats.flush(instant, { onlyCompletedMinutes: true }), 8);
  stats.record('/late', 1, 200, { timestampMs: instant - 1 });
  stats.stop();
  assert.ok(times(db).some((row) => row.route === '/late'));
});

test('a disabled reporting callback cannot turn a background storage fault into an uncaught exception', (t) => {
  const db = metricsDb(t);
  const { handles } = schedule(t);
  const stats = new OpsMetricsCollector(db, { now: clock });
  stats.startPeriodicFlush();
  stats.record('/a', 20, 200);
  db.exec('DROP TABLE perf_metrics_1m');
  assert.doesNotThrow(handles[0].run);
  assert.doesNotThrow(() => stats.stop());
  assert.equal(stats.getPendingCount(), 1);
});
