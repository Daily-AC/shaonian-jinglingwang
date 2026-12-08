import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { OpsSummaryResponse } from '../../shared/protocol.ts';
import {
  DEFAULT_KNOWN_MODALS,
  OpsMetricsCollector,
  buildOpsSummary,
  computePercentile,
  createAdminOpsSummaryHandler,
  formatBucketMinute,
  initOpsSchema,
  listDailyRollups,
  measureSql,
  normalizeRoute,
  recordSlowQuery,
  rollupAndPruneTelemetry,
} from './index.ts';

function createTelemetryTable(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS telemetry_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      session_id TEXT NOT NULL,
      user_id INTEGER,
      quwan_id TEXT,
      event_name TEXT NOT NULL,
      map_id TEXT,
      tutorial_step INTEGER,
      meta_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_telemetry_created_at ON telemetry_events(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_telemetry_event_created ON telemetry_events(event_name, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_telemetry_session ON telemetry_events(session_id);
  `);
}

function testPercentiles(): void {
  assert.equal(computePercentile([], 0.5), 0);
  assert.equal(computePercentile([42], 0.95), 42);
  assert.equal(computePercentile([10, 20, 30, 40, 50], 0.5), 30);
  assert.equal(computePercentile([10, 20, 30, 40, 50], 0.95), 50);

  const oneToHundred = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(computePercentile(oneToHundred, 0.5), 50);
  assert.equal(computePercentile(oneToHundred, 0.95), 95);
  assert.equal(computePercentile(oneToHundred, 1.0), 100);

  const unsorted = [90, 10, 50, 30, 70];
  assert.equal(computePercentile(unsorted, 0.5, false), 50);
}

function testRouteNormalization(): void {
  assert.equal(normalizeRoute('/api/saves/0', 'PUT'), 'PUT /api/saves/:slot');
  assert.equal(normalizeRoute('/api/saves/2?v=123'), '/api/saves/:slot');
  assert.equal(normalizeRoute('/api/users/987654/profile', 'GET'), 'GET /api/users/:id/profile');
  assert.equal(
    normalizeRoute('/api/pvp/rooms/AB12CD/state', 'GET'),
    'GET /api/pvp/rooms/:code/state',
  );
  assert.equal(
    normalizeRoute('/api/matches/550e8400-e29b-41d4-a716-446655440000', 'GET'),
    'GET /api/matches/:id',
  );
  assert.equal(
    normalizeRoute('/api/sessions/deadbeefcafe0123456789abcdef', 'DELETE'),
    'DELETE /api/sessions/:token',
  );
  assert.equal(
    normalizeRoute('/api/admin/feedback/attachments/1733640000000_0123456789abcdef.png', 'GET'),
    'GET /api/admin/feedback/attachments/:file',
  );
  assert.equal(normalizeRoute('//api//health///?check=1#top', 'get'), 'GET /api/health');
  assert.equal(normalizeRoute('/api/pvp/queue', 'POST'), 'POST /api/pvp/queue');
}

function testMetricsCollectorAndUpsert(): void {
  const db = new DatabaseSync(':memory:');
  try {
    initOpsSchema(db);
    initOpsSchema(db); // idempotent re-run

    const baseMs = Date.parse('2026-12-08T08:00:15.000Z');
    const collector = new OpsMetricsCollector(db, { now: () => baseMs });

    // 100 requests 1..100ms split across two flushes inside the same minute
    for (let i = 1; i <= 50; i++) {
      collector.record('/api/saves/0', i, i === 50 ? 500 : 200, { method: 'PUT' });
    }
    assert.equal(collector.getPendingCount(), 50);
    assert.equal(collector.flush(), 1);
    assert.equal(collector.getPendingCount(), 0);

    const firstRow = db
      .prepare('SELECT * FROM perf_metrics_1m WHERE route = ?')
      .get('PUT /api/saves/:slot') as {
      bucket_minute: string;
      req_count: number;
      err_5xx: number;
      p50_ms: number;
      p95_ms: number;
      max_ms: number;
    };
    assert.equal(firstRow.bucket_minute, formatBucketMinute(baseMs));
    assert.equal(firstRow.req_count, 50);
    assert.equal(firstRow.err_5xx, 1);
    assert.equal(firstRow.p50_ms, 25);
    assert.equal(firstRow.p95_ms, 48);
    assert.equal(firstRow.max_ms, 50);

    // Second flush into same minute combines via upsert
    for (let i = 51; i <= 100; i++) {
      collector.record('/api/saves/1', i, i === 100 ? 503 : 200, { method: 'PUT' });
    }
    assert.equal(collector.flush(), 1);

    const mergedRow = db
      .prepare('SELECT * FROM perf_metrics_1m WHERE route = ?')
      .get('PUT /api/saves/:slot') as {
      req_count: number;
      err_5xx: number;
      p50_ms: number;
      p95_ms: number;
      max_ms: number;
    };
    assert.equal(mergedRow.req_count, 100);
    assert.equal(mergedRow.err_5xx, 2);
    assert.equal(mergedRow.max_ms, 100);
    assert.ok(mergedRow.p50_ms <= mergedRow.p95_ms && mergedRow.p95_ms <= mergedRow.max_ms);

    // Verify exact single-flush 1..100ms route math
    for (let i = 1; i <= 100; i++) {
      collector.record('/api/telemetry', i, 202, { method: 'POST' });
    }
    collector.flush();
    const exactRow = db
      .prepare('SELECT * FROM perf_metrics_1m WHERE route = ?')
      .get('POST /api/telemetry') as { p50_ms: number; p95_ms: number; max_ms: number };
    assert.equal(exactRow.p50_ms, 50);
    assert.equal(exactRow.p95_ms, 95);
    assert.equal(exactRow.max_ms, 100);

    // Periodic timer starts and stops cleanly without leaking refs
    collector.startPeriodicFlush(60_000);
    collector.stop();
  } finally {
    db.close();
  }
}

function testSlowQueryThresholdAndRetention(): void {
  const db = new DatabaseSync(':memory:');
  try {
    initOpsSchema(db);
    const fixedNow = () => Date.parse('2026-12-08T08:00:00.000Z');

    assert.equal(recordSlowQuery(db, 'fast_49', 49, fixedNow), false);
    assert.equal(recordSlowQuery(db, 'boundary_50', 50, fixedNow), false);
    assert.equal(recordSlowQuery(db, 'slow_50_1', 50.1, fixedNow), true);
    assert.equal(recordSlowQuery(db, 'slow_51', 51, fixedNow), true);

    const rows = (
      db
        .prepare('SELECT label, duration_ms FROM slow_queries ORDER BY id ASC')
        .all() as unknown as Array<{ label: string; duration_ms: number }>
    ).map((r) => ({ label: r.label, duration_ms: r.duration_ms }));
    assert.deepEqual(rows, [
      { label: 'slow_50_1', duration_ms: 50.1 },
      { label: 'slow_51', duration_ms: 51 },
    ]);

    // measureSql records slow sync operations and ignores fast ones
    const fastVal = measureSql(db, 'sql_fast', () => 123, fixedNow);
    assert.equal(fastVal, 123);
    const slowVal = measureSql(
      db,
      'sql_slow_forced',
      () => {
        const until = Date.now() + 58;
        while (Date.now() < until) {
          // short busy-wait to exceed 50ms threshold deterministically
        }
        return 'ok';
      },
      fixedNow,
    );
    assert.equal(slowVal, 'ok');

    const countAfterMeasure = (
      db.prepare('SELECT COUNT(*) AS cnt FROM slow_queries').get() as { cnt: number }
    ).cnt;
    assert.equal(countAfterMeasure, 3);

    // Verify maxRows cap (minimum 10)
    for (let i = 0; i < 15; i++) {
      recordSlowQuery(db, `burst_${i}`, 60 + i, fixedNow, { maxRows: 10 });
    }
    const cappedCount = (
      db.prepare('SELECT COUNT(*) AS cnt FROM slow_queries').get() as { cnt: number }
    ).cnt;
    assert.equal(cappedCount, 10);
  } finally {
    db.close();
  }
}

function testTelemetryRollupAndPrune(): void {
  const db = new DatabaseSync(':memory:');
  try {
    createTelemetryTable(db);
    initOpsSchema(db);

    const nowMs = Date.parse('2026-12-08T10:00:00.000Z');
    const insertEvt = db.prepare(`
      INSERT INTO telemetry_events (created_at, session_id, user_id, event_name, tutorial_step, meta_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const d10 = new Date(nowMs - 10 * 86_400_000).toISOString();
    const d8 = new Date(nowMs - 8 * 86_400_000).toISOString();
    const d6 = new Date(nowMs - 6 * 86_400_000).toISOString();
    const d1 = new Date(nowMs - 1 * 86_400_000).toISOString();

    // Old (> 7d) rows — must roll up and delete
    insertEvt.run(d10, 's_old_1', 1, 'modal_open', null, JSON.stringify({ modalKind: 'party' }));
    insertEvt.run(d10, 's_old_2', 2, 'modal_open', null, JSON.stringify({ modalKind: 'party' }));
    insertEvt.run(d10, 's_old_1', 1, 'quota_hit', null, JSON.stringify({ activityKey: 'summon_free' }));
    insertEvt.run(d8, 's_old_3', 3, 'ftue_step', 2, null);
    insertEvt.run(d8, 's_old_3', 3, 'client_error', null, '{malformed-json-safe');

    // Fresh (<= 7d) rows — must remain untouched
    insertEvt.run(d6, 's_keep_1', 10, 'login_ok', null, null);
    insertEvt.run(d1, 's_keep_2', 11, 'battle_win', null, null);

    // Old perf bucket (> 30d) + fresh perf bucket
    db.prepare(`
      INSERT INTO perf_metrics_1m (bucket_minute, route, req_count, err_5xx, p50_ms, p95_ms, max_ms)
      VALUES (?, 'GET /api/health', 10, 0, 1, 2, 3),
             (?, 'GET /api/health', 5, 0, 1, 2, 3)
    `).run(
      formatBucketMinute(nowMs - 35 * 86_400_000),
      formatBucketMinute(nowMs - 2 * 86_400_000),
    );

    const res = rollupAndPruneTelemetry(db, { now: () => nowMs });
    assert.equal(res.deletedRows, 5);
    assert.ok(res.rolledUpRows >= 4);
    assert.equal(res.deletedPerfRows, 1);
    assert.equal(res.cutoffIso, new Date(nowMs - 7 * 86_400_000).toISOString());

    const remainingRaw = (
      db.prepare('SELECT COUNT(*) AS cnt FROM telemetry_events').get() as { cnt: number }
    ).cnt;
    assert.equal(remainingRaw, 2);

    const rollups = listDailyRollups(db, 30);
    const totalRolledCount = rollups.reduce((acc, r) => acc + r.count, 0);
    assert.equal(totalRolledCount, 5);

    // Querying rolled-up historical date returns dailyStats fallback
    const oldSummary = buildOpsSummary(db, { date: '2026-11-28', now: () => nowMs });
    assert.equal(oldSummary.dailyStats.totalEvents, 3);
    assert.equal(oldSummary.dailyStats.topModals[0]?.modalKind, 'party');
    assert.equal(oldSummary.dailyStats.topModals[0]?.openCount, 2);
    assert.equal(oldSummary.dailyStats.quotaHits[0]?.activityKey, 'summon_free');
    assert.equal(oldSummary.health.lastPrunedAt, res.prunedAt);

    // Idempotent second run deletes 0 rows
    const res2 = rollupAndPruneTelemetry(db, { now: () => nowMs });
    assert.equal(res2.deletedRows, 0);
    assert.equal(res2.rolledUpRows, 0);
  } finally {
    db.close();
  }
}

async function fetchJson(
  url: string,
  options: { method?: string; headers?: Record<string, string> } = {},
): Promise<{ status: number; text: string; json: unknown }> {
  const res = await fetch(url, {
    method: options.method ?? 'GET',
    headers: options.headers,
  });
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text) as unknown };
}

async function testAdminHttpHandlerAndSummaryShape(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-ops-test-'));
  const dbPath = path.join(tmpDir, 'ops.sqlite');
  const db = new DatabaseSync(dbPath);
  const originalEnvToken = process.env.SNJLW_ADMIN_TOKEN;

  try {
    db.exec('PRAGMA journal_mode = WAL;');
    createTelemetryTable(db);
    initOpsSchema(db);

    const nowMs = Date.parse('2026-12-08T10:30:00.000Z'); // 2026-12-08 18:30 UTC+8
    const collector = new OpsMetricsCollector(db, { now: () => nowMs });
    collector.record('/api/saves/0', 120, 200, { method: 'PUT' });
    collector.record('/api/saves/0', 380, 200, { method: 'PUT' });
    collector.record('/api/saves/0', 420, 500, { method: 'PUT' });
    collector.record('/api/health', 4, 200, { method: 'GET' });
    collector.flush();

    recordSlowQuery(db, 'saves.upsert', 78.4, () => nowMs - 60_000);

    const ins = db.prepare(`
      INSERT INTO telemetry_events (created_at, session_id, user_id, event_name, tutorial_step, meta_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const tRecent = new Date(nowMs - 5 * 60_000).toISOString();
    const tEarlier = new Date(nowMs - 3 * 3_600_000).toISOString();
    const tOldPrior = new Date(nowMs - 36 * 3_600_000).toISOString();

    // Modals (6 distinct modals -> topModals must cap at 5; untouched modals appear in zeroClickModals)
    const modalCounts: Array<[string, number]> = [
      ['summon_circle', 6],
      ['party', 5],
      ['pokedex', 4],
      ['world_map', 3],
      ['shop', 2],
      ['settings', 1],
    ];
    for (const [kind, count] of modalCounts) {
      for (let i = 0; i < count; i++) {
        ins.run(tRecent, `sess_${i}`, i + 1, 'modal_open', null, JSON.stringify({ modalKind: kind }));
      }
    }
    ins.run(tRecent, 'sess_0', 1, 'modal_close', null, JSON.stringify({ modalKind: 'summon_circle', durationMs: 4000 }));
    ins.run(tRecent, 'sess_1', 2, 'modal_close', null, JSON.stringify({ modalKind: 'summon_circle', durationMs: 6000 }));

    // FTUE funnel
    for (let i = 0; i < 4; i++) ins.run(tRecent, `f_${i}`, null, 'ftue_step', 1, null);
    for (let i = 0; i < 3; i++) ins.run(tRecent, `f_${i}`, null, 'ftue_step', 2, null);
    for (let i = 0; i < 1; i++) ins.run(tRecent, `f_${i}`, null, 'ftue_step', 3, null);

    // Quota hits
    ins.run(tRecent, 'sess_0', 1, 'quota_hit', null, JSON.stringify({ activityKey: 'summon_free' }));
    ins.run(tRecent, 'sess_1', 2, 'quota_hit', null, JSON.stringify({ activityKey: 'summon_free' }));
    ins.run(tRecent, 'sess_0', 1, 'quota_hit', null, JSON.stringify({ activityKey: 'hunt_feast' }));

    // CDN stats
    ins.run(tRecent, 'sess_0', 1, 'asset_cdn_pick', null, JSON.stringify({ host: 'cdn-a.example', latencyMs: 40 }));
    ins.run(tRecent, 'sess_1', 2, 'asset_cdn_pick', null, JSON.stringify({ host: 'cdn-a.example', latencyMs: 60 }));
    ins.run(tRecent, 'sess_2', 3, 'asset_cdn_pick', null, JSON.stringify({ host: 'cdn-a.example', latencyMs: 80 }));
    ins.run(tRecent, 'sess_3', 4, 'asset_fallback', null, JSON.stringify({ fromHost: 'cdn-a.example', toHost: 'origin' }));

    // Client errors: 1 new fingerprint (2 occurrences), 1 returning historical fingerprint
    const newErrMeta = {
      fingerprint: 'fp_deadbeef00001111',
      message: 'TypeError: cannot read hp of undefined',
      buildId: 'index-TestBuild.js',
      stack: 'TypeError: cannot read hp\n  at renderBattle (assets/index-TestBuild.js:12:34)',
      breadcrumbs: [
        { ts: nowMs - 10_000, kind: 'modal', message: 'open battle_center' },
        { ts: nowMs - 2_000, kind: 'battle', message: 'cast skill 1' },
      ],
    };
    ins.run(tRecent, 'sess_0', 1, 'client_error', null, JSON.stringify(newErrMeta));
    ins.run(tRecent, 'sess_1', 2, 'client_error', null, JSON.stringify(newErrMeta));
    ins.run(tOldPrior, 'sess_old', 9, 'client_error', null, JSON.stringify({ fingerprint: 'fp_legacy_0001', message: 'Old err', buildId: 'index-Prev.js' }));
    ins.run(tEarlier, 'sess_2', 3, 'client_error', null, JSON.stringify({ fingerprint: 'fp_legacy_0001', message: 'Old err', buildId: 'index-TestBuild.js' }));

    const handler = createAdminOpsSummaryHandler(db, {
      dbPath,
      startedAtMs: nowMs - 120_000,
      getWsOnlineCount: () => 17,
      getBuildId: () => 'index-TestBuild.js',
      collector,
      now: () => nowMs,
    });

    const server = http.createServer((req, res) => {
      if ((req.url ?? '').startsWith('/api/admin/ops/summary')) {
        handler(req, res);
        return;
      }
      res.writeHead(404).end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}/api/admin/ops/summary`;

    try {
      // 1. Unset env token -> fail-closed 403
      delete process.env.SNJLW_ADMIN_TOKEN;
      const rUnset = await fetchJson(base, { headers: { Authorization: 'Bearer anything' } });
      assert.equal(rUnset.status, 403);

      // 2. Empty / whitespace env token -> fail-closed 403
      process.env.SNJLW_ADMIN_TOKEN = '   ';
      const rEmpty = await fetchJson(base, { headers: { 'x-admin-token': '   ' } });
      assert.equal(rEmpty.status, 403);

      // 3. Generate ephemeral runtime test token (never hardcoded)
      const runtimeToken = crypto.randomBytes(16).toString('hex');
      process.env.SNJLW_ADMIN_TOKEN = runtimeToken;

      const rMissing = await fetchJson(base);
      assert.equal(rMissing.status, 403);

      const wrongToken = `${runtimeToken}-wrong`;
      const rWrong = await fetchJson(base, { headers: { Authorization: `Bearer ${wrongToken}` } });
      assert.equal(rWrong.status, 403);
      assert.equal(rWrong.text.includes(runtimeToken), false);
      assert.equal(rWrong.text.includes(wrongToken), false);

      // 4. Valid Bearer token -> 200 with full OpsSummaryResponse
      const rOk = await fetchJson(`${base}?window=60&buckets=1`, {
        headers: { Authorization: `Bearer ${runtimeToken}` },
      });
      assert.equal(rOk.status, 200);
      assert.equal(rOk.text.includes(runtimeToken), false);

      const body = rOk.json as OpsSummaryResponse;
      assert.equal(body.ok, true);
      assert.equal(body.windowMinutes, 60);
      assert.equal(body.health.uptimeSec, 120);
      assert.equal(body.health.wsOnlineCount, 17);
      assert.equal(body.health.buildId, 'index-TestBuild.js');
      assert.equal(body.health.status, 'degraded'); // p95 > 300 & 5xx & slow query
      assert.ok(body.dbSizeBytes > 0 && body.dbSizeBytes === body.health.dbSizeBytes);
      assert.ok(body.rssMb > 0 && body.rssMb === body.health.rssMb);
      assert.equal(body.routePerf.length, 2);
      assert.equal(body.routePerf[0]?.route, 'PUT /api/saves/:slot');
      assert.equal(body.routePerf[0]?.err5xx, 1);
      assert.equal(body.recentBuckets?.length, 2);
      assert.equal(body.slowQueries.length, 1);
      assert.equal(body.slowQueries[0]?.label, 'saves.upsert');

      // Error fingerprints
      assert.equal(body.errorFingerprints.length, 2);
      const fpNew = body.errorFingerprints.find((e) => e.fingerprint === 'fp_deadbeef00001111');
      assert.ok(fpNew);
      assert.equal(fpNew.count, 2);
      assert.equal(fpNew.uniqueSessions, 2);
      assert.equal(fpNew.isNew, true);
      assert.equal(fpNew.sampleBreadcrumbs?.length, 2);
      const fpOld = body.errorFingerprints.find((e) => e.fingerprint === 'fp_legacy_0001');
      assert.ok(fpOld);
      assert.equal(fpOld.isNew, false);

      // Daily stats
      assert.equal(body.dailyStats.date, '2026-12-08');
      assert.equal(body.dailyStats.dau, 10); // 6 users + 4 anonymous FTUE sessions
      assert.equal(body.dailyStats.topModals.length, 5);
      assert.equal(body.dailyStats.topModals[0]?.modalKind, 'summon_circle');
      assert.equal(body.dailyStats.topModals[0]?.avgDurationMs, 5000);
      assert.equal(body.dailyStats.zeroClickModals.includes('settings'), false); // 1 open excluded from top 5 but NOT 0-click
      assert.equal(body.dailyStats.zeroClickModals.includes('museum'), true);
      assert.equal(body.dailyStats.zeroClickModals.length, DEFAULT_KNOWN_MODALS.length - 6);

      assert.equal(body.dailyStats.ftueFunnel.length, 3);
      assert.equal(body.dailyStats.ftueFunnel[0]?.dropoffRate, null);
      assert.equal(body.dailyStats.ftueFunnel[1]?.dropoffRate, 0.25); // 4 -> 3
      assert.equal(body.dailyStats.ftueFunnel[2]?.dropoffRate, 0.6667); // 3 -> 1

      assert.equal(body.dailyStats.quotaHits[0]?.activityKey, 'summon_free');
      assert.equal(body.dailyStats.quotaHits[0]?.count, 2);

      assert.equal(body.dailyStats.cdnStats[0]?.host, 'cdn-a.example');
      assert.equal(body.dailyStats.cdnStats[0]?.pickCount, 3);
      assert.equal(body.dailyStats.cdnStats[0]?.fallbackCount, 1);
      assert.equal(body.dailyStats.cdnStats[0]?.hitRate, 0.75);
      assert.equal(body.dailyStats.cdnStats[0]?.avgLatencyMs, 60);

      // 5. Valid x-admin-token header -> 200
      const rHeader = await fetchJson(base, { headers: { 'x-admin-token': runtimeToken } });
      assert.equal(rHeader.status, 200);

      // 6. Non-GET method with valid token -> 405
      const rPost = await fetchJson(base, {
        method: 'POST',
        headers: { Authorization: `Bearer ${runtimeToken}` },
      });
      assert.equal(rPost.status, 405);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
  } finally {
    if (originalEnvToken === undefined) {
      delete process.env.SNJLW_ADMIN_TOKEN;
    } else {
      process.env.SNJLW_ADMIN_TOKEN = originalEnvToken;
    }
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  testPercentiles();
  console.log('PASS: percentile math (P50 / P95 / max)');

  testRouteNormalization();
  console.log('PASS: route normalization (IDs, slots, UUIDs, hex tokens, room codes, files)');

  testMetricsCollectorAndUpsert();
  console.log('PASS: OpsMetricsCollector buffering, flush, and same-minute upsert');

  testSlowQueryThresholdAndRetention();
  console.log('PASS: slow query >50ms threshold (49/50 ignored, 50.1/51 logged) + retention cap');

  testTelemetryRollupAndPrune();
  console.log('PASS: >7d telemetry rollup & raw prune (<=7d preserved) + 30d perf prune');

  await testAdminHttpHandlerAndSummaryShape();
  console.log('PASS: admin /api/admin/ops/summary fail-closed 403 & OpsSummaryResponse shape');

  console.log('ALL server/ops checks passed (6/6).');
}

void main().catch((err: unknown) => {
  console.error('FAIL:', err);
  process.exit(1);
});
