import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildOpsSummary, listDailyRollups, rollupAndPruneTelemetry } from '../../../server/ops/index.ts';
import { day, instant, metricsDb, telemetry } from './fixture.mjs';

const date = '2025-03-16';
const read = (db, options = {}) => buildOpsSummary(db, {
  now: () => instant, date, knownModals: ['map', 'party', 'shop', 'empty', 'closed'], ...options,
}).dailyStats;
const cdn = (host, pickCount, fallbackCount, hitRate, avgLatencyMs = null) =>
  ({ host, pickCount, fallbackCount, hitRate, avgLatencyMs });
const modal = (modalKind, openCount, closeCount, uniqueSessions, avgDurationMs = null) =>
  ({ modalKind, openCount, closeCount, uniqueSessions, avgDurationMs });
const step = (step, count, uniqueSessions, dropoffRate) => ({ step, count, uniqueSessions, dropoffRate });

test('daily session and account totals keep different denominators; grouping accepts legacy telemetry aliases', (t) => {
  const db = metricsDb(t);
  const add = telemetry(db);
  let count = 0;
  const event = (...args) => { add(instant + count, ...args); count++; };
  add(instant - 1, 'modal_open', 'old', { modalKind: 'excluded' });
  add(instant + day, 'modal_open', 'next', { modalKind: 'other' });
  event('modal_open', 'a', { modalKind: 'party' });
  event('modal_open', 'a', { modalKind: ' ', kind: ' party ' });
  event('modal_open', 'b', { modal: 'party' });
  event('modal_close', 'a', { modalKind: 'party', durationMs: 0 });
  event('modal_close', 'a', { modalKind: 'party', duration_ms: 15.123 });
  event('modal_close', 'a', { modalKind: 'party', durationMs: -1 });
  event('modal_close', 'a', { modalKind: 'closed', durationMs: '4' });
  event('modal_open', 'a', { modalKind: 'shop' });
  event('modal_open', 'b', { modalKind: 'shop' });
  event('modal_open', 'b', { modalKind: 'map' });
  event('modal_open', 'b', { modalKind: 'map' });
  event('modal_open', 'a', { modalKind: 'bag' });
  event('modal_open', 'a', { modalKind: 'bag' });
  event('modal_open', 'c', {});
  event('modal_open', 'c', null);
  event('ftue_step', 'a', { step: 9 }, 0);
  event('ftue_step', 'b', { step: 0 });
  event('ftue_step', 'c', { tutorialStep: 0 });
  event('ftue_step', 'a', { step: 0 });
  event('ftue_step', 'c', {}, 2);
  event('ftue_step', 'b', {}, 2);
  event('ftue_step', 'c', {}, 3);
  event('ftue_step', 'a', {}, 5);
  event('ftue_step', 'b', {}, 5);
  event('ftue_step', 'a', { step: -1 });
  event('ftue_step', 'b', { tutorialStep: 0.5 });
  event('ftue_step', 'b', null);
  for (const [session, meta] of [
    ['a', { activity_key: 'wheel' }], ['b', { activity: 'wheel' }], ['b', { activityKey: 'wheel' }],
    ['c', { activityKey: 'roll' }], ['b', { activityKey: 'roll' }],
    ['c', { activityKey: 'bee' }], ['c', { activityKey: 'bee' }],
    ['a', { activityKey: 'ash' }], ['a', { activityKey: 'ash' }], ['b', {}],
  ]) event('quota_hit', session, meta);
  db.exec("UPDATE telemetry_events SET user_id=1 WHERE session_id IN ('a','b')");
  const actual = read(db);
  assert.equal(actual.date, date);
  assert.equal(actual.dau, 2);
  assert.equal(actual.uniqueSessions, 3);
  assert.equal(actual.totalEvents, count);
  assert.deepEqual(actual.topModals, [
    modal('party', 3, 3, 2, 7.56), modal('shop', 2, 0, 2), modal('bag', 2, 0, 1),
    modal('map', 2, 0, 1), modal('closed', 0, 1, 1),
  ]);
  assert.deepEqual(actual.zeroClickModals, ['empty', 'closed']);
  assert.deepEqual(actual.ftueFunnel, [
    step(0, 4, 3, null), step(2, 2, 2, 0.3333), step(3, 1, 1, 0.5), step(5, 2, 2, 0),
  ]);
  assert.deepEqual(actual.quotaHits, [
    { activityKey: 'wheel', count: 3, uniqueSessions: 2 },
    { activityKey: 'roll', count: 2, uniqueSessions: 2 },
    { activityKey: 'ash', count: 2, uniqueSessions: 1 },
    { activityKey: 'bee', count: 2, uniqueSessions: 1 },
  ]);
  assert.deepEqual(read(db, { topModalsLimit: 1.9 }).topModals, actual.topModals.slice(0, 1));
  assert.deepEqual(read(db, { topModalsLimit: -1 }).topModals, actual.topModals.slice(0, 1));
});

test('CDN summaries use selected host latency first, fall back to failed attempts, and drop full URLs', (t) => {
  const db = metricsDb(t);
  const add = telemetry(db);
  const selected = (meta) => add(instant, 'asset_cdn_pick', 'a', meta);
  const failed = (meta) => add(instant, 'asset_fallback', 'a', meta);
  selected({ host: ' https://A.invalid/assets/icon.png?from=app ', latencyMs: 0 });
  selected({ mirrorId: 'A.invalid#id', rttMs: 25.127 });
  failed({ fromHost: 'a.invalid', host: 'other.invalid', latencyMs: 77 });
  selected({ host: 'b.invalid/path' });
  selected({ host: 'c.invalid?x=9', latencyMs: -1 });
  selected({ host: 'd.invalid', latency_ms: 45 });
  failed({ fromMirrorId: ' B.invalid ', latency_ms: 17 });
  failed({ host: 'b.invalid', rttMs: 11 });
  failed({ host: 'c.invalid' });
  failed({ host: 'http://d.invalid/a', latency_ms: 18 });
  failed({ mirrorId: 'only.invalid', latencyMs: 88 });
  failed({ host: 'http://[bad' });
  failed({});
  selected(null);
  assert.deepEqual(read(db).cdnStats, [
    cdn('a.invalid', 2, 1, 0.6667, 12.56), cdn('b.invalid', 1, 2, 0.3333, 14),
    cdn('c.invalid', 1, 1, 0.5), cdn('d.invalid', 1, 1, 0.5, 45),
    cdn('http://[bad', 0, 1, 0), cdn('only.invalid', 0, 1, 0, 88),
  ]);
});

test('raw and rolled-up summaries keep activity labels bounded, including distinct no-open modals', (t) => {
  const db = metricsDb(t);
  const add = telemetry(db);
  const long = 'x'.repeat(90);
  add(instant, 'modal_open', 'a', { modalKind: long });
  add(instant, 'quota_hit', 'b', { activityKey: long });
  add(instant, 'asset_cdn_pick', 'c', { host: long });
  const raw = read(db);
  assert.equal(raw.topModals[0].modalKind, 'x'.repeat(48));
  assert.equal(raw.quotaHits[0].activityKey, 'x'.repeat(48));
  assert.equal(raw.cdnStats[0].host, 'x'.repeat(64));
  rollupAndPruneTelemetry(db, { now: () => instant + 9 * day });
  const historical = read(db);
  assert.deepEqual(historical.topModals, raw.topModals);
  assert.deepEqual(historical.cdnStats, raw.cdnStats);
  assert.deepEqual(historical.quotaHits, raw.quotaHits);
  assert.equal(historical.totalEvents, raw.totalEvents);
});

test('historical days read dimensions without adding them twice to daily totals', (t) => {
  const db = metricsDb(t);
  telemetry(db);
  const add = db.prepare('INSERT INTO telemetry_daily_rollup VALUES (?,?,?,?,?)');
  for (const row of [
    ['modal_open', '', 14, 7], ['modal_close', '', 8, 6], ['other', '', 9, 8],
    ['modal_open', 'modal:party', 3, 1], ['modal_close', 'modal:party', 2, 2],
    ['modal_open', 'modal:bag', 3, 2], ['modal_open', 'modal:map', 3, 2],
    ['modal_open', 'modal:shop', 5, 3], ['modal_close', 'modal:closed', 1, 1],
    ['unknown', 'modal:hidden', 12, 1],
    ['ftue_step', 'ftue:2', 3, 1], ['ftue_step', 'ftue:0', 9, 6], ['ftue_step', 'ftue:3', 4, 3],
    ['ftue_step', 'ftue:4', 0, 0], ['ftue_step', 'ftue:5', 1, 1], ['ftue_step', 'ftue:not-a-number', 1, 1],
    ['quota_hit', 'quota:more', 3, 1], ['quota_hit', 'quota:aa', 2, 1], ['quota_hit', 'quota:bb', 2, 2],
    ['asset_cdn_pick', 'cdn:Example.invalid', 2, 2], ['asset_fallback', 'cdn:example.invalid', 1, 1],
    ['asset_cdn_pick', 'cdn:next', 1, 1], ['asset_cdn_pick', 'cdn:another', 1, 1],
    ['asset_fallback', 'cdn:other', 2, 1], ['unknown', 'cdn:empty', 12, 1], ['unknown', 'unexpected', 1, 1],
  ]) add.run(date, ...row);
  add.run('2025-03-15', 'outside', '', 10, 4);
  assert.deepEqual(read(db), {
    date, dau: 8, uniqueSessions: 8, totalEvents: 31,
    topModals: [
      modal('shop', 5, 0, 3), modal('bag', 3, 0, 2), modal('map', 3, 0, 2),
      modal('party', 3, 2, 1), modal('closed', 0, 1, 0),
    ],
    zeroClickModals: ['empty', 'closed'],
    ftueFunnel: [
      step(0, 9, 6, null), step(2, 3, 1, 0.8333), step(3, 4, 3, 0),
      step(4, 0, 0, 1), step(5, 1, 1, null),
    ],
    quotaHits: [
      { activityKey: 'more', count: 3, uniqueSessions: 1 },
      { activityKey: 'aa', count: 2, uniqueSessions: 1 },
      { activityKey: 'bb', count: 2, uniqueSessions: 2 },
    ],
    cdnStats: [
      cdn('example.invalid', 2, 1, 0.6667), cdn('another', 1, 0, 1),
      cdn('next', 1, 0, 1), cdn('other', 0, 2, 0), cdn('empty', 0, 0, 0),
    ],
  });
  assert.deepEqual(read(db, { topModalsLimit: 1 }).topModals, [modal('shop', 5, 0, 3)]);
  assert.deepEqual(listDailyRollups(db), [
    { day: date, eventName: 'modal_open', count: 14, uniqueSessions: 7 },
    { day: date, eventName: 'other', count: 9, uniqueSessions: 8 },
    { day: date, eventName: 'modal_close', count: 8, uniqueSessions: 6 },
    { day: '2025-03-15', eventName: 'outside', count: 10, uniqueSessions: 4 },
  ]);
  db.exec(
    "WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<1000) " +
    "INSERT INTO telemetry_daily_rollup SELECT '2024-01-01','x'||n,'',1,1 FROM ids",
  );
  assert.equal(listDailyRollups(db, 0).length, 32);
  assert.equal(listDailyRollups(db, 3.8).length, 96);
  assert.equal(listDailyRollups(db, NaN).length, 960);
  assert.equal(listDailyRollups(db, 365).length, 1004);
});

test('unsupported aggregate values and legacy event collations do not invent player activity', (t) => {
  const db = metricsDb(t);
  db.exec(
    'CREATE TABLE telemetry_events (id INTEGER PRIMARY KEY,created_at TEXT NOT NULL,session_id TEXT NOT NULL,' +
    'user_id INTEGER,event_name TEXT COLLATE NOCASE NOT NULL,tutorial_step INTEGER,meta_json TEXT)',
  );
  const missing = {
    prepare(sql) {
      const stmt = db.prepare(sql);
      return { get: () => undefined, all: (...args) => stmt.all(...args) };
    },
  };
  const empty = buildOpsSummary(missing, { now: () => instant });
  assert.equal(empty.health.telemetryRowCount, 0);
  assert.equal(empty.dailyStats.totalEvents, 0);
  assert.equal(empty.dailyStats.dau, 0);
  assert.equal(empty.dailyStats.uniqueSessions, 0);
  db.exec(
    "INSERT INTO telemetry_events VALUES(1,'2025-03-15T16:00:00.000Z','sample',NULL,'MODAL_OPEN',NULL,'{}')",
  );
  const old = read(db);
  assert.equal(old.totalEvents, 1);
  assert.deepEqual(old.topModals, []);
  assert.deepEqual(old.cdnStats, []);
  db.exec("INSERT INTO telemetry_daily_rollup VALUES ('2025-03-15','asset_cdn_pick','cdn:overflow',1e999,0)");
  const overflow = read(db, { date: '2025-03-15' });
  assert.equal(overflow.cdnStats[0].hitRate, 0);
});

test('legacy host delimiters and out-of-order tutorial entries retain their original grouping', (t) => {
  const db = metricsDb(t);
  const push = telemetry(db);
  for (const host of ['?missing', '/no-host', '#missing', 'MyHost/path', 'MYHOST?x', 'myhost#hint']) {
    push(instant, 'asset_cdn_pick', 'a', { host });
  }
  push(instant, 'asset_fallback', 'b', { host: 'myhost' });
  for (const [name, n] of [['a', 3], ['b', 5], ['a', 0], ['b', 0], ['c', 0]]) {
    push(instant, 'ftue_step', name, {}, n);
  }
  const result = read(db);
  assert.deepEqual(result.cdnStats, [cdn('myhost', 3, 1, 0.75), cdn('', 3, 0, 1)]);
  assert.deepEqual(result.ftueFunnel, [step(0, 3, 3, null), step(3, 1, 1, 0.6667), step(5, 1, 1, 0)]);
});
