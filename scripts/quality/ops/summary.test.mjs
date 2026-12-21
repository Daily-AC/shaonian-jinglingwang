import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import {
  buildOpsSummary, createAdminOpsSummaryHandler, DEFAULT_KNOWN_MODALS, formatUtc8Date, getSqliteDbSizeBytes,
  handleAdminOpsSummary, isAuthorizedOpsAdmin, OpsMetricsCollector, setOpsMeta,
} from '../../../server/ops/index.ts';
import { day, instant, iso, metricsDb, telemetry } from './fixture.mjs';

delete process.env.SNJLW_ADMIN_TOKEN;
const clock = () => instant;
const mb = 1024 ** 2;
const sample = (db, options = {}) => buildOpsSummary(db, { now: clock, ...options });

test('storage reports include real database, WAL and SHM files, with safe PRAGMA fallbacks', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ops-local-'));
  const path = join(dir, 'metrics.sqlite');
  const db = new DatabaseSync(path);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  db.exec('PRAGMA journal_mode=WAL;CREATE TABLE sample(id INTEGER);INSERT INTO sample VALUES(9)');
  const exact = [path, path + '-wal', path + '-shm'].reduce((sum, file) => sum + statSync(file).size, 0);
  const pages = db.prepare('PRAGMA page_count').get().page_count;
  const pageSize = db.prepare('PRAGMA page_size').get().page_size;
  assert.equal(getSqliteDbSizeBytes(db, path), exact);
  for (const alternate of [undefined, ':memory:', dir, join(dir, 'absent')]) {
    assert.equal(getSqliteDbSizeBytes(db, alternate), pages * pageSize);
  }
  const unsupported = (row) => ({ prepare: () => ({ get: () => row }) });
  for (const result of [
    undefined, {}, { page_count: 'bad', page_size: 2 }, { page_count: 1, page_size: NaN },
    { page_count: -2, page_size: 5 }, { page_count: 3, page_size: -9 },
  ]) assert.equal(getSqliteDbSizeBytes(unsupported(result)), 0);
  const closed = new DatabaseSync(':memory:');
  closed.close();
  assert.equal(getSqliteDbSizeBytes(closed), 0);
});

test('empty totals reflect server time, resource units, defaults and the exact local midnight', (t) => {
  const db = metricsDb(t);
  telemetry(db);
  t.mock.method(Date, 'now', clock);
  t.mock.method(process, 'memoryUsage', () => ({ rss: 128.236 * mb, heapUsed: 53.431 * mb }));
  t.mock.method(process, 'uptime', () => 19.9);
  assert.equal(formatUtc8Date(instant - 1), '2025-03-15');
  assert.equal(formatUtc8Date(instant), '2025-03-16');
  const result = buildOpsSummary(db);
  const dbSizeBytes = getSqliteDbSizeBytes(db);
  assert.deepEqual(result, {
    ok: true, generatedAt: iso(instant), windowMinutes: 60, rssMb: 128.24, dbSizeBytes,
    routePerf: [], slowQueries: [], errorFingerprints: [],
    health: {
      ok: true, status: 'healthy', uptimeSec: 19, wsOnlineCount: 0, buildId: null,
      nodeVersion: process.version, rssMb: 128.24, heapUsedMb: 53.43, dbSizeBytes,
      telemetryRowCount: 0, lastPrunedAt: null,
    },
    dailyStats: {
      date: '2025-03-16', dau: 0, uniqueSessions: 0, totalEvents: 0, topModals: [],
      zeroClickModals: [
        'world_map', 'party', 'pokedex', 'home', 'shop', 'battle_center', 'quiz', 'heal_machine',
        'goals', 'guide', 'manor', 'settings', 'museum', 'summon_circle', 'hotspring_sign', 'hunt_3tier',
        'ev_allocator', 'manor_farm_cook', 'constellation', 'quwan_times', 'activities_hub', 'daily_activity',
        'egg_hatchery', 'mailbox', 'feedback', 'updates', 'pvp', 'story',
      ],
      ftueFunnel: [], quotaHits: [], cdnStats: [],
    },
  });
  assert.deepEqual(result.dailyStats.zeroClickModals, DEFAULT_KNOWN_MODALS);
  for (const invalid of ['not-a-date', '02025-01-02', '2025-01-022', '2025-1-1', 0, null]) {
    assert.equal(sample(db, { date: invalid }).dailyStats.date, '2025-03-16');
  }
  assert.equal(sample(db, { date: '2024-12-01' }).dailyStats.date, '2024-12-01');
  const drift = sample(db, { startedAtMs: instant + 9999, wsOnlineCount: -3 });
  assert.equal(drift.health.uptimeSec, 0);
  assert.equal(drift.health.wsOnlineCount, 0);
  assert.equal(sample(db, { startedAtMs: Infinity }).health.uptimeSec, 19);
});

test('the health threshold distinguishes critical rates from low-volume errors and isolated latency', (t) => {
  const db = metricsDb(t);
  telemetry(db);
  let rss = 64;
  t.mock.method(process, 'memoryUsage', () => ({ rss: rss * mb, heapUsed: 42 * mb }));
  const health = (status) => {
    const { health } = sample(db);
    assert.equal(health.status, status);
    assert.equal(health.ok, status !== 'critical');
  };
  for (const [n, status] of [[279.99, 'healthy'], [280, 'degraded'], [329.99, 'degraded'], [330, 'critical']]) {
    rss = n;
    health(status);
  }
  rss = 64;
  for (const [requests, failures, p95, status] of [
    [5, 0, 300, 'healthy'], [1, 0, 301, 'degraded'], [10, 1, 5, 'degraded'],
    [4, 4, 5, 'degraded'], [51, 5, 5, 'degraded'], [50, 5, 5, 'critical'], [50, 6, 5, 'critical'],
  ]) {
    db.prepare("INSERT OR REPLACE INTO perf_metrics_1m VALUES ('2025-03-15T16:00','/check',?,?,1,?,700)")
      .run(requests, failures, p95);
    health(status);
  }
  db.exec("DELETE FROM perf_metrics_1m;INSERT INTO slow_queries(created_at,label,duration_ms) VALUES ('2025-03-15T16:00:00.000Z','slow',99)");
  health('degraded');
});

test('route summaries weight buckets, constrain invalid percentiles, preserve ties and honor window boundaries', (t) => {
  const db = metricsDb(t);
  const add = telemetry(db);
  add(instant, 'first');
  add(instant - 1, 'previous');
  setOpsMeta(db, 'last_pruned_at', iso(instant - 55), iso(instant));
  const put = db.prepare('INSERT INTO perf_metrics_1m VALUES (?,?,?,?,?,?,?)');
  put.run('2025-03-15T15:29', '/expired', 100, 22, 10, 120, 150);
  put.run('2025-03-15T15:30', '/weighted', 2, 1, 10, 20, 25);
  put.run('2025-03-15T15:50', '/weighted', 1, 0, 20, 45, 60);
  put.run('2025-03-15T15:50', '/other', 1, 0, 50, 20, 30);
  put.run('2025-03-15T15:50', '/b', 4, 0, 11, 10, 40);
  put.run('2025-03-15T15:51', '/a', 4, 0, 9, 11, 22);
  put.run('2025-03-15T15:50', '/zero', 0, 0, 4, 7, 15);
  const query = db.prepare('INSERT INTO slow_queries(created_at,label,duration_ms) VALUES (?,?,?)');
  query.run(iso(instant - 1_800_001), 'expired', 150);
  query.run(iso(instant - 1_800_000), 'in', 66.333);
  query.run(iso(instant), 'last', 127.5551);

  const report = sample(db, {
    windowMinutes: 30.7, startedAtMs: instant - 5602, wsOnlineCount: 8.9,
    buildId: 'local', includeBuckets: true, knownModals: [],
  });
  assert.equal(report.windowMinutes, 30);
  assert.equal(report.health.uptimeSec, 5);
  assert.equal(report.health.wsOnlineCount, 8);
  assert.equal(report.health.buildId, 'local');
  assert.equal(report.health.telemetryRowCount, 2);
  assert.equal(report.dailyStats.totalEvents, 1);
  assert.equal(report.health.lastPrunedAt, iso(instant - 55));
  assert.deepEqual(report.routePerf.map((r) => r.route), ['/other', '/weighted', '/a', '/b', '/zero']);
  assert.deepEqual(report.routePerf[1], {
    route: '/weighted', reqCount: 3, err5xx: 1, err5xxRate: 0.3333, p50Ms: 13.33, p95Ms: 28.33, maxMs: 60,
  });
  assert.deepEqual(report.routePerf[4], {
    route: '/zero', reqCount: 0, err5xx: 0, err5xxRate: 0, p50Ms: 0, p95Ms: 0, maxMs: 15,
  });
  assert.equal(report.routePerf[0].p50Ms, 30);
  assert.equal(report.routePerf[0].p95Ms, 30);
  assert.equal(report.routePerf[3].p95Ms, 11);
  assert.equal(report.recentBuckets.length, 6);
  assert.deepEqual(report.recentBuckets[0], {
    bucketMinute: '2025-03-15T15:51', route: '/a', reqCount: 4, err5xx: 0, p50Ms: 9, p95Ms: 11, maxMs: 22,
  });
  assert.deepEqual(report.slowQueries, [
    { id: 3, createdAt: iso(instant), label: 'last', durationMs: 127.56 },
    { id: 2, createdAt: iso(instant - 1_800_000), label: 'in', durationMs: 66.33 },
  ]);
  assert.equal(sample(db, { slowQueryLimit: 0 }).slowQueries.length, 1);
  assert.equal(sample(db, { windowMinutes: 0 }).windowMinutes, 1);
  assert.equal(sample(db, { windowMinutes: 1500 }).windowMinutes, 1440);
  assert.equal(sample(db, { windowMinutes: NaN }).windowMinutes, 60);
});

test('the collector flushes only when requested before generating a report', (t) => {
  const db = metricsDb(t);
  telemetry(db);
  const collector = new OpsMetricsCollector(db, { now: clock });
  collector.record('/health', 12.111, 200);
  assert.equal(sample(db, { collector, flushPending: false }).routePerf.length, 0);
  assert.equal(collector.getPendingCount(), 1);
  assert.equal(sample(db, { collector }).routePerf[0].p50Ms, 12.11);
  assert.equal(collector.getPendingCount(), 0);
});

test('admin reporting accepts the two local credential carriers and fails closed before reading state', (t) => {
  const db = metricsDb(t);
  const add = telemetry(db);
  const local = randomBytes(16).toString('hex');
  const bearer = { authorization: ' bEaReR   ' + local + '  ' };
  const secondary = { 'x-admin-token': ' ' + local + ' ' };
  for (const unknown of ['', ' ', '\t', 5, null, undefined]) {
    assert.equal(isAuthorizedOpsAdmin({ headers: bearer }, unknown), false);
  }
  for (const headers of [
    {}, { authorization: 'Basic ' + local }, { authorization: 'XBearer ' + local },
    { authorization: 'Bearer' + local }, { authorization: 'Bearer ' + local + 'x' },
    { authorization: [local] }, { 'x-admin-token': '   ' }, { 'x-admin-token': [local] },
    { ...secondary, authorization: 'Bearer incorrect' },
  ]) assert.equal(isAuthorizedOpsAdmin({ headers }, local), false);
  assert.equal(isAuthorizedOpsAdmin({ headers: secondary }, local), true);
  assert.equal(isAuthorizedOpsAdmin({ headers: bearer }, local), true);
  assert.equal(isAuthorizedOpsAdmin({ headers: { ...secondary, authorization: 'Bearer  ' } }, local), true);
  process.env.SNJLW_ADMIN_TOKEN = local;
  try {
    assert.equal(isAuthorizedOpsAdmin({ headers: bearer }), true);
    assert.equal(isAuthorizedOpsAdmin({ headers: bearer }, ''), false);
  } finally {
    delete process.env.SNJLW_ADMIN_TOKEN;
  }

  const dial = (handler, req, expected) => {
    const sent = [];
    const res = { writeHead: (code, meta) => sent.push(code, meta), end: (body) => sent.push(body) };
    handler(req, res);
    assert.equal(sent.length, 3);
    const [status, headers, body] = sent;
    assert.equal(status, expected);
    assert.deepEqual(headers, {
      'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.byteLength,
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    });
    return JSON.parse(body.toString('utf8'));
  };
  const unconfigured = createAdminOpsSummaryHandler(db);
  assert.deepEqual(dial(unconfigured, { headers: bearer }, 403), { error: 'forbidden' });
  assert.deepEqual(dial((req, res) => handleAdminOpsSummary(req, res, db), { headers: {} }, 403), { error: 'forbidden' });
  const read = createAdminOpsSummaryHandler(db, {
    now: clock, adminToken: local, getWsOnlineCount: () => 4, getBuildId: () => 'newest',
    defaultWindowMinutes: 120, topModalsLimit: 2, wsOnlineCount: 9, buildId: 'older',
  });
  assert.deepEqual(dial(read, { headers: bearer, method: 'PUT' }, 405), { error: 'METHOD_NOT_ALLOWED' });
  for (const modalKind of ['bag', 'party', 'shop']) add(instant, 'modal_open', 'reader', { modalKind });
  const defaultReport = dial(read, { headers: secondary }, 200);
  assert.equal(defaultReport.windowMinutes, 120);
  assert.equal(defaultReport.dailyStats.topModals.length, 2);
  assert.equal(defaultReport.health.wsOnlineCount, 4);
  assert.equal(defaultReport.health.buildId, 'newest');
  assert.equal('recentBuckets' in defaultReport, false);
  for (const [input, expected] of [['bad', 120], ['9.8', 9], ['-6', 1], ['1441', 1440]]) {
    const data = dial(read, { method: 'get', headers: bearer, url: '?window=' + input + '&buckets=TRUE&topModals=1&date=bad' }, 200);
    assert.equal(data.windowMinutes, expected);
    assert.equal(data.dailyStats.topModals.length, 1);
    assert.deepEqual(data.recentBuckets, []);
  }
  const fixed = createAdminOpsSummaryHandler(db, { now: clock, adminToken: local, buildId: 'fixed', wsOnlineCount: 7 });
  const past = dial(fixed, { headers: secondary, url: '/summary?buckets=1&date=2025-03-15' }, 200);
  assert.equal(past.dailyStats.date, '2025-03-15');
  assert.deepEqual(past.recentBuckets, []);
  assert.equal(past.health.wsOnlineCount, 7);
  assert.equal(past.health.buildId, 'fixed');
  assert.equal(dial(fixed, { method: 'GET', headers: secondary, url: '/summary' }, 200).windowMinutes, 60);
});
