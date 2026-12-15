import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initOpsSchema, getOpsMeta, setOpsMeta } from '../../../server/ops/schema.ts';
import {
  DEFAULT_TELEMETRY_RETENTION_DAYS, DEFAULT_PERF_RETENTION_DAYS, DEFAULT_PRUNE_SLOW_QUERY_RETENTION_DAYS,
  DEFAULT_PRUNE_INTERVAL_MS, LAST_PRUNED_META_KEY, rollupAndPruneTelemetry, startDailyTelemetryPruner,
} from '../../../server/ops/prune.ts';
import { day, instant, iso, list, metricsDb, schedule, telemetry } from './fixture.mjs';

test('reopening the ops schema preserves rollups, lookups and metadata updates', (t) => {
  const db = metricsDb(t);
  assert.equal(getOpsMeta(db, 'checkpoint'), null);
  setOpsMeta(db, 'checkpoint', 'a', iso(instant));
  initOpsSchema(db);
  assert.equal(getOpsMeta(db, 'checkpoint'), 'a');
  setOpsMeta(db, 'checkpoint', 'b', iso(instant + 1));
  assert.deepEqual(list(db, 'SELECT * FROM ops_meta'), [{ key: 'checkpoint', value: 'b', updated_at: iso(instant + 1) }]);
  const indexes = list(db, "SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%' ORDER BY name");
  assert.deepEqual(indexes.map((item) => item.name), [
    'idx_perf_metrics_1m_bucket', 'idx_slow_queries_created', 'idx_telemetry_daily_rollup_day',
  ]);
});

test('rollups use local days, count unique sessions, retain exact cutoffs and never double count a replay', (t) => {
  const db = metricsDb(t);
  const event = telemetry(db);
  t.mock.method(Date, 'now', () => instant);
  assert.equal(DEFAULT_TELEMETRY_RETENTION_DAYS, 7);
  assert.equal(DEFAULT_PERF_RETENTION_DAYS, 30);
  assert.equal(DEFAULT_PRUNE_SLOW_QUERY_RETENTION_DAYS, 14);
  assert.equal(LAST_PRUNED_META_KEY, 'last_pruned_at');
  const cutoff = instant - 7 * day;
  const before = cutoff - day;
  for (const session of ['a', 'a', 'b']) event(before, 'modal_open', session, { modalKind: 'bag' });
  event(before - 1, 'modal_close', 'a', { modalKind: 'bag' });
  event(before, 'quota_hit', 'b', { activityKey: 'summon_free' });
  event(before, 'asset_cdn_pick', 'b', { host: 'test.invalid' });
  event(before, 'asset_fallback', 'c', { fromHost: 'missing.invalid', host: 'secondary.invalid' });
  event(cutoff - 1, 'asset_fallback', 'd', { host: 'test.invalid' });
  event(before, 'ftue_step', 'b', {}, 0);
  event(before, 'modal_open', 'c', '{');
  event(cutoff, 'modal_open', 'd', { modalKind: 'home' });
  event(cutoff + 1, 'battle_start');
  const perf = db.prepare("INSERT INTO perf_metrics_1m VALUES (?, '/api/test', 1, 0, 1, 1, 1)");
  const slow = db.prepare("INSERT INTO slow_queries(created_at,label,duration_ms) VALUES (?, 'test', 7)");
  for (const offset of [-1, 0]) {
    perf.run(iso(instant - 30 * day + offset).slice(0, 16));
    slow.run(iso(instant - 14 * day + offset));
  }

  const expected = {
    rolledUpRows: 13, deletedRows: 10, deletedSlowQueryRows: 1, deletedPerfRows: 1,
    cutoffIso: iso(cutoff), prunedAt: iso(instant),
  };
  assert.deepEqual(rollupAndPruneTelemetry(db), expected);
  assert.equal(getOpsMeta(db, LAST_PRUNED_META_KEY), iso(instant));
  const rows = list(db, 'SELECT * FROM telemetry_daily_rollup');
  const read = (day, event, dimension = '') => {
    const item = rows.find((r) => r.day === day && r.event_name === event && r.dimension === dimension);
    assert.ok(item, [day, event, dimension].join(' '));
    return [item.count, item.unique_sessions];
  };
  assert.deepEqual(read('2025-03-08', 'modal_open'), [4, 3]);
  assert.deepEqual(read('2025-03-08', 'modal_open', 'modal:bag'), [3, 2]);
  assert.deepEqual(read('2025-03-07', 'modal_close', 'modal:bag'), [1, 1]);
  for (const [event, dimension] of [
    ['quota_hit', 'quota:summon_free'], ['asset_cdn_pick', 'cdn:test.invalid'],
    ['asset_fallback', 'cdn:missing.invalid'], ['asset_fallback', 'cdn:test.invalid'], ['ftue_step', 'ftue:0'],
  ]) assert.deepEqual(read('2025-03-08', event, dimension), [1, 1]);
  assert.deepEqual(list(db, 'SELECT created_at FROM telemetry_events ORDER BY id'), [
    { created_at: iso(cutoff) }, { created_at: iso(cutoff + 1) },
  ]);
  assert.deepEqual(list(db, 'SELECT bucket_minute FROM perf_metrics_1m'), [{ bucket_minute: '2025-02-13T16:00' }]);
  assert.deepEqual(list(db, 'SELECT created_at FROM slow_queries'), [{ created_at: iso(instant - 14 * day) }]);
  assert.deepEqual(rollupAndPruneTelemetry(db), {
    ...expected, rolledUpRows: 0, deletedRows: 0, deletedPerfRows: 0, deletedSlowQueryRows: 0,
  });
  event(before, 'modal_open', 'late', { modalKind: 'bag' });
  assert.equal(rollupAndPruneTelemetry(db).rolledUpRows, 2);
  assert.deepEqual(list(db, "SELECT count, unique_sessions FROM telemetry_daily_rollup WHERE dimension='modal:bag' ORDER BY day"),
    [{ count: 1, unique_sessions: 1 }, { count: 4, unique_sessions: 3 }]);
});

test('retention is rounded down, clamped to a full day and rolled back on storage failure', (t) => {
  const db = metricsDb(t);
  const event = telemetry(db);
  const old = instant - 2 * day;
  event(old, 'ftue_step', 'a', {}, 1);
  event(instant - day, 'battle_start');
  db.exec(
    "INSERT INTO perf_metrics_1m VALUES ('2025-03-14T15:59','/a',1,0,1,1,1);" +
    "INSERT INTO slow_queries(created_at,label,duration_ms) VALUES ('2025-03-14T15:59:59.999Z','x',66);",
  );
  const opts = { now: () => instant, retentionDays: 0, perfRetentionDays: 1.9, slowQueryRetentionDays: -1 };
  for (const mode of ['ABORT', 'ROLLBACK']) {
    db.exec("CREATE TRIGGER fail_prune BEFORE DELETE ON telemetry_events BEGIN SELECT RAISE(" + mode + ",'test rollback'); END");
    assert.throws(() => rollupAndPruneTelemetry(db, opts), /test rollback/);
    assert.equal(getOpsMeta(db, LAST_PRUNED_META_KEY), null);
    assert.deepEqual(list(db, 'SELECT * FROM telemetry_daily_rollup'), []);
    assert.equal(list(db, 'SELECT event_name FROM telemetry_events').length, 2);
    db.exec('DROP TRIGGER fail_prune');
  }
  assert.deepEqual(rollupAndPruneTelemetry(db, opts), {
    rolledUpRows: 2, deletedRows: 1, deletedPerfRows: 1, deletedSlowQueryRows: 1,
    cutoffIso: iso(instant - day), prunedAt: iso(instant),
  });
});

test('daily pruning can recover after an unavailable event table and stop without leaving a timer', (t) => {
  const { handles, cancelled } = schedule(t);
  const db = metricsDb(t);
  const errors = [];
  const receipts = [];
  const job = startDailyTelemetryPruner(db, {
    intervalMs: 10, runOnStart: true, onError: (err) => errors.push(err), onPrune: (r) => receipts.push(r),
    now: () => instant,
  });
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /telemetry_events/);
  assert.equal(handles.length, 1);
  assert.equal(handles[0].unref.mock.callCount(), 1);
  assert.equal(handles[0].ms, 60_000);
  handles[0].run();
  assert.equal(errors.length, 2);
  const event = telemetry(db);
  event(instant - 8 * day, 'battle_start');
  handles[0].run();
  assert.equal(receipts[0].deletedRows, 1);
  assert.deepEqual(job.runNow(), receipts[1]);
  assert.equal(receipts[1].deletedRows, 0);
  job.stop();
  assert.deepEqual(cancelled, [handles[0]]);

  const idle = startDailyTelemetryPruner(db);
  assert.equal(handles[1].ms, day);
  assert.equal(DEFAULT_PRUNE_INTERVAL_MS, day);
  idle.stop();
  const atLaunch = startDailyTelemetryPruner(db, { intervalMs: 75_432.9, runOnStart: true, onPrune: (r) => receipts.push(r) });
  assert.equal(receipts.length, 3);
  assert.equal(handles[2].ms, 75_432);
  atLaunch.stop();
});

test('without callbacks, scheduled failures stay contained and manual pruning waits for a request', (t) => {
  const { handles } = schedule(t);
  const db = metricsDb(t);
  const eager = startDailyTelemetryPruner(db, { runOnStart: true });
  assert.doesNotThrow(handles[0].run);
  eager.stop();
  const event = telemetry(db);
  event(instant - 9 * day, 'battle_start');
  const manual = startDailyTelemetryPruner(db, { now: () => instant });
  assert.equal(getOpsMeta(db, LAST_PRUNED_META_KEY), null);
  assert.equal(manual.runNow().deletedRows, 1);
  manual.stop();
});
