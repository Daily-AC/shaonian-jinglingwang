import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { createAppServer } from '../../../server/app.ts';
import { readPlayerSpoolEvents } from '../../../server/ops/index.ts';
import { CONTENT_TYPE_DELTA_BIN } from '../../../shared/protocol.ts';
import { encodeDelta } from '../../../shared/saveCodec/index.ts';

function httpRaw(baseUrl, method, reqPath, headers = {}, payload = null) {
  const url = new URL(reqPath, baseUrl);
  const reqHeaders = { ...headers };
  if (payload !== null && !reqHeaders['content-length']) {
    reqHeaders['content-length'] = String(Buffer.byteLength(payload));
  }
  const t0 = performance.now();
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers: reqHeaders }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(Buffer.from(c)));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let body = {};
        try {
          body = JSON.parse(raw);
        } catch {
          // keep empty
        }
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body,
          raw,
          ms: performance.now() - t0,
        });
      });
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

function httpJson(baseUrl, method, reqPath, headers = {}, bodyObj = undefined) {
  const payload = bodyObj === undefined ? null : Buffer.from(JSON.stringify(bodyObj), 'utf8');
  const reqHeaders = { ...headers };
  if (payload !== null && !reqHeaders['content-type']) {
    reqHeaders['content-type'] = 'application/json';
  }
  return httpRaw(baseUrl, method, reqPath, reqHeaders, payload);
}

function seedFrozenTelemetryTable(rawDb, rowCount, freezeMs) {
  const startMs = freezeMs - 14 * 86_400_000;
  const stepMs = (freezeMs - startMs) / rowCount;
  const events = ['map_enter', 'modal_open', 'modal_close', 'battle_start', 'battle_win', 'perf_sample', 'client_error'];
  const metaSample = JSON.stringify({ kind: 'sample', message: 'frozen_err_payload', mapId: 'manor', source: 'seed' });

  rawDb.exec('BEGIN IMMEDIATE');
  try {
    const ins = rawDb.prepare(
      `INSERT INTO telemetry_events (
        created_at, session_id, user_id, quwan_id, event_name, map_id, tutorial_step, meta_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (let i = 0; i < rowCount; i += 1) {
      const ts = new Date(startMs + Math.floor(i * stepMs)).toISOString();
      const ev = events[i % events.length];
      const qid = i % 100 === 0 ? '20261201' : `2026${String(1000 + (i % 400)).padStart(4, '0')}`;
      ins.run(ts, `sess_${i % 500}`, (i % 400) + 1, qid, ev, 'manor', 6, metaSample);
    }
    rawDb.exec('COMMIT');
  } catch (err) {
    rawDb.exec('ROLLBACK');
    throw err;
  }
}

test('80k frozen telemetry_events: zero SCAN telemetry_events before & after ANALYZE, fast short-circuit & bounded historical window', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-item56-plan-'));
  const dbPath = path.join(tmpDir, 'frozen.sqlite');
  const spoolDir = path.join(tmpDir, 'obs-spool');
  const freezeMs = Date.parse('2026-12-17T03:01:41.780Z');
  let nowMs = Date.parse('2027-01-02T03:14:23.000Z');

  const prevDiagTok = process.env.SNJLW_DIAG_BOT_TOKEN;
  const prevAdminTok = process.env.SNJLW_ADMIN_TOKEN;
  process.env.SNJLW_DIAG_BOT_TOKEN = 'item56-diag-tok';
  process.env.SNJLW_ADMIN_TOKEN = 'item56-admin-tok';

  const app = createAppServer({
    dbPath,
    assetArchiveDir: null,
    telemetrySink: 'spool',
    spoolDir,
    now: () => nowMs,
  });

  t.after(async () => {
    await app.close();
    if (prevDiagTok === undefined) delete process.env.SNJLW_DIAG_BOT_TOKEN;
    else process.env.SNJLW_DIAG_BOT_TOKEN = prevDiagTok;
    if (prevAdminTok === undefined) delete process.env.SNJLW_ADMIN_TOKEN;
    else process.env.SNJLW_ADMIN_TOKEN = prevAdminTok;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const created = app.db.createUser({ username: 'item56_u1', password: 'Password123!' });
  assert.equal(created.ok, true);
  const targetUser = created.user;
  const rawDb = app.db.getRawDb();

  // Seed 80,000 frozen rows ending at 2026-12-17T03:01:41.780Z
  seedFrozenTelemetryTable(rawDb, 80_000, freezeMs);
  // Insert a known historical row right before freeze for targetUser so historical query verifies real output
  rawDb
    .prepare(
      `INSERT INTO telemetry_events (created_at, session_id, user_id, quwan_id, event_name, map_id, tutorial_step, meta_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      new Date(freezeMs - 60_000).toISOString(),
      'hist_sess_1',
      targetUser.id,
      targetUser.quwanId,
      'map_enter',
      'manor',
      6,
      JSON.stringify({ source: 'historical_test' }),
    );

  const sinceRecent = new Date(nowMs - 24 * 3_600_000).toISOString();
  const sinceHistorical = new Date(freezeMs - 72 * 3_600_000).toISOString();
  const since24hHist = new Date(freezeMs - 24 * 3_600_000).toISOString();

  const auditedQueries = [
    {
      name: 'MAX(created_at) short-circuit',
      sql: 'SELECT MAX(created_at) AS latest FROM telemetry_events',
      args: [],
    },
    {
      name: 'botDiag bounded single-pass (recent)',
      sql: `SELECT id, created_at, session_id, event_name, map_id, tutorial_step, meta_json
            FROM (
              SELECT id, created_at, session_id, quwan_id, event_name, map_id, tutorial_step, meta_json
              FROM telemetry_events
              WHERE created_at >= ?
              ORDER BY created_at DESC
              LIMIT 20000
            )
            WHERE quwan_id = ?`,
      args: [sinceRecent, targetUser.quwanId],
    },
    {
      name: 'botDiag bounded single-pass (historical window crossing freeze)',
      sql: `SELECT id, created_at, session_id, event_name, map_id, tutorial_step, meta_json
            FROM (
              SELECT id, created_at, session_id, quwan_id, event_name, map_id, tutorial_step, meta_json
              FROM telemetry_events
              WHERE created_at >= ?
              ORDER BY created_at DESC
              LIMIT 20000
            )
            WHERE quwan_id = ?`,
      args: [sinceHistorical, targetUser.quwanId],
    },
    {
      name: 'botDiag overflow probe',
      sql: `SELECT 1 AS over FROM telemetry_events WHERE created_at >= ? ORDER BY created_at DESC LIMIT 1 OFFSET 20000`,
      args: [sinceHistorical],
    },
    {
      name: 'botDiag game recentErrors15m',
      sql: `SELECT COUNT(*) AS err_count, COUNT(DISTINCT session_id) AS affected_sessions
            FROM telemetry_events
            WHERE event_name = 'client_error' AND created_at >= ?`,
      args: [sinceRecent],
    },
    {
      name: 'db.getTelemetrySummary byEvent (GROUP BY +event_name)',
      sql: `SELECT event_name, COUNT(*) AS count, COUNT(DISTINCT session_id) AS unique_sessions,
                   SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS last_24h_count
            FROM telemetry_events
            WHERE created_at >= ?
            GROUP BY +event_name
            ORDER BY count DESC, event_name ASC`,
      args: [since24hHist, sinceHistorical],
    },
    {
      name: 'db.getTelemetrySummary recentClientErrors',
      sql: `SELECT id, created_at, session_id, quwan_id, map_id, tutorial_step, meta_json
            FROM telemetry_events
            WHERE event_name = 'client_error' AND created_at >= ?
            ORDER BY created_at DESC, id DESC
            LIMIT 10`,
      args: [sinceHistorical],
    },
    {
      name: 'ops.summary recent client_error',
      sql: `SELECT created_at, session_id, meta_json
            FROM telemetry_events
            WHERE event_name = 'client_error' AND created_at >= ?
            ORDER BY created_at ASC, id ASC`,
      args: [since24hHist],
    },
  ];

  // Verify EXPLAIN QUERY PLAN both BEFORE and AFTER ANALYZE
  for (const phase of ['before ANALYZE', 'after ANALYZE']) {
    if (phase === 'after ANALYZE') rawDb.exec('ANALYZE');
    for (const q of auditedQueries) {
      const details = rawDb.prepare(`EXPLAIN QUERY PLAN ${q.sql}`).all(...q.args).map((r) => String(r.detail));
      assert.ok(
        details.some((d) => d.includes('SEARCH telemetry_events USING')),
        `[${phase}] ${q.name} must use SEARCH index, got: ${details.join(' | ')}`,
      );
      assert.ok(
        details.every((d) => !/^SCAN telemetry_events\b/.test(d)),
        `[${phase}] ${q.name} must NEVER SCAN telemetry_events, got: ${details.join(' | ')}`,
      );
    }
  }

  const { url } = await app.listen(0, '127.0.0.1');
  const diagHeaders = { authorization: 'Bearer item56-diag-tok' };
  const adminHeaders = { authorization: 'Bearer item56-admin-tok' };

  // Warmup once
  await httpJson(url, 'GET', '/api/health');

  // 1. Recent window on frozen table: short-circuits SQLite in < 20ms
  const frozenRes = await httpJson(url, 'GET', `/api/bot/diag/player/${targetUser.quwanId}/events?hours=24`, diagHeaders);
  assert.equal(frozenRes.status, 200);
  assert.equal(frozenRes.body.ok, true);
  assert.equal(frozenRes.body.totalEvents, 0);
  assert.equal(frozenRes.body.sourceMeta.sqliteShortCircuited, true);
  assert.ok(frozenRes.ms < 50, `frozen short-circuit expected <50ms, got ${frozenRes.ms.toFixed(2)}ms`);

  // 2. Also verify hours=720 (clamped to 72) does NOT bypass short-circuit at 2027-01-02
  const longHoursRes = await httpJson(url, 'GET', `/api/bot/diag/player/${targetUser.quwanId}/events?hours=720`, diagHeaders);
  assert.equal(longHoursRes.status, 200);
  assert.equal(longHoursRes.body.windowHours, 72);
  assert.equal(longHoursRes.body.sourceMeta.sqliteShortCircuited, true);

  // 3. Historical window crossing BEFORE freeze date (2026-12-18): bypasses short-circuit safely with bounded index search
  nowMs = freezeMs + 24 * 3_600_000;
  const histRes = await httpJson(url, 'GET', `/api/bot/diag/player/${targetUser.quwanId}/events?hours=720`, diagHeaders);
  assert.equal(histRes.status, 200);
  assert.equal(histRes.body.sourceMeta.sqliteShortCircuited, false);
  assert.equal(histRes.body.totalEvents, 1);
  assert.equal(histRes.body.recentEvents[0].eventName, 'map_enter');
  assert.equal(histRes.body.recentEvents[0].mapId, 'manor');
  assert.ok(histRes.ms < 100, `bounded historical query expected <100ms, got ${histRes.ms.toFixed(2)}ms`);

  // 4. Restore incident clock and verify admin/telemetry/summary + admin/ops/summary + bot/diag/game stay fast on frozen 80k table
  nowMs = Date.parse('2027-01-02T03:14:23.000Z');
  const [gameRes, telSumRes, opsSumRes] = await Promise.all([
    httpJson(url, 'GET', '/api/bot/diag/game', diagHeaders),
    httpJson(url, 'GET', '/api/admin/telemetry/summary?days=7', adminHeaders),
    httpJson(url, 'GET', '/api/admin/ops/summary', adminHeaders),
  ]);
  assert.equal(gameRes.status, 200);
  assert.equal(telSumRes.status, 200);
  assert.equal(telSumRes.body.totalEvents, 0);
  assert.equal(opsSumRes.status, 200);
  assert.deepEqual(opsSumRes.body.errorFingerprints, []);
  assert.ok(opsSumRes.ms < 100, `ops/summary on frozen 80k table expected <100ms, got ${opsSumRes.ms.toFixed(2)}ms`);
});

test('concurrent /api/health and GET/PATCH /api/save/0 stay unblocked during multi-file obs-spool scan + 80k frozen SQLite', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-item56-conc-'));
  const dbPath = path.join(tmpDir, 'conc.sqlite');
  const spoolDir = path.join(tmpDir, 'obs-spool');
  const freezeMs = Date.parse('2026-12-17T03:01:41.780Z');
  const nowMs = Date.parse('2027-01-02T03:14:23.000Z');

  const prevDiagTok = process.env.SNJLW_DIAG_BOT_TOKEN;
  process.env.SNJLW_DIAG_BOT_TOKEN = 'item56-conc-tok';

  const app = createAppServer({
    dbPath,
    assetArchiveDir: null,
    telemetrySink: 'spool',
    spoolDir,
    now: () => nowMs,
  });

  t.after(async () => {
    await app.close();
    if (prevDiagTok === undefined) delete process.env.SNJLW_DIAG_BOT_TOKEN;
    else process.env.SNJLW_DIAG_BOT_TOKEN = prevDiagTok;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // Register player & create slot 0 so GET/PATCH /api/save/0 are authentic real paths
  const { url } = await app.listen(0, '127.0.0.1');
  const reg = await httpJson(url, 'POST', '/api/auth/register', {}, {
    username: 'conc_player_01',
    password: 'Password123!',
  });
  assert.equal(reg.status, 201);
  const authToken = reg.body.token;
  const userId = reg.body.user.id;
  const quwanId = reg.body.user.quwanId;
  const playerHeaders = { authorization: `Bearer ${authToken}` };

  const createdSlot = await httpJson(url, 'POST', '/api/save/0/create', playerHeaders, {
    playerName: '并发测试员',
    gender: 'M',
    starterId: 'huoxintu',
    serverName: '0001 源深镇',
  });
  assert.equal(createdSlot.status, 201);

  // Seed 80,000 frozen rows in telemetry_events
  seedFrozenTelemetryTable(app.db.getRawDb(), 80_000, freezeMs);

  // Seed 5 compressed `.ndjson.gz` spool files + 1 `.ndjson` active file (~24,000 total lines)
  const targetBucket = app.spooler.getUserBucket(userId);
  const otherBucket = app.spooler.getUserBucket(userId + 777);
  for (let f = 0; f < 5; f += 1) {
    const lines = [];
    for (let i = 0; i < 4000; i += 1) {
      const ts = nowMs - f * 3_600_000 - i * 200;
      const hit = i === 10 || i === 200;
      lines.push(
        JSON.stringify([
          ts,
          hit ? `sid_target_${f}` : `sid_other_${i % 40}`,
          hit ? targetBucket : otherBucket,
          'v0.8.2',
          2,
          0,
          i === 10 ? 600 : 120,
          0,
          0,
          0,
          0,
          JSON.stringify({ mapId: 'manor', msg: i === 10 ? `err_file_${f}` : undefined, pad: 'a'.repeat(80) }),
        ]),
      );
    }
    fs.writeFileSync(
      path.join(spoolDir, `spool-2027010200000${f}-0000${f}.ndjson.gz`),
      zlib.gzipSync(Buffer.from(`${lines.join('\n')}\n`, 'utf8'), { level: 1 }),
    );
  }

  // Warmup HTTP & save read
  const initialSave = await httpJson(url, 'GET', '/api/save/0', playerHeaders);
  assert.equal(initialSave.status, 200);
  const saveObj = initialSave.body.save;
  const baseVersion = initialSave.body.version;
  await httpJson(url, 'GET', '/api/health');

  // Fire bot diag events concurrently with /api/health, GET /api/save/0, and real binary PATCH /api/save/0
  const nextSave = { ...saveObj, playSeconds: (saveObj.playSeconds ?? 0) + 5 };
  const deltaEncoded = encodeDelta(saveObj, nextSave, { expectedVersion: baseVersion });
  const deltaBuf = Buffer.from(
    deltaEncoded.frame.buffer,
    deltaEncoded.frame.byteOffset,
    deltaEncoded.frame.byteLength,
  );

  const eld = monitorEventLoopDelay({ resolution: 5 });
  eld.enable();

  const diagHeaders = { authorization: 'Bearer item56-conc-tok' };
  const diagPromise = httpJson(url, 'GET', `/api/bot/diag/player/${quwanId}/events?hours=24`, diagHeaders);
  const healthPromises = Array.from({ length: 6 }, () => httpJson(url, 'GET', '/api/health'));
  const getSavePromise = httpJson(url, 'GET', '/api/save/0', playerHeaders);
  const patchSavePromise = httpRaw(
    url,
    'PATCH',
    '/api/save/0',
    {
      ...playerHeaders,
      'content-type': CONTENT_TYPE_DELTA_BIN,
    },
    deltaBuf,
  );

  const [diagRes, getSaveRes, patchSaveRes, ...healthResList] = await Promise.all([
    diagPromise,
    getSavePromise,
    patchSavePromise,
    ...healthPromises,
  ]);
  eld.disable();

  assert.equal(diagRes.status, 200);
  assert.equal(diagRes.body.source, 'spool');
  assert.equal(diagRes.body.totalEvents, 10);
  assert.equal(diagRes.body.clientErrors.length, 5);
  assert.equal(diagRes.body.sourceMeta.sqliteShortCircuited, true);
  assert.equal(diagRes.body.sourceMeta.spoolFilesScanned, 5);

  assert.equal(getSaveRes.status, 200);
  assert.equal(patchSaveRes.status, 200);
  for (const h of healthResList) {
    assert.equal(h.status, 200);
  }

  const maxHealthMs = Math.max(...healthResList.map((h) => h.ms));
  const maxEldMs = eld.max / 1e6;
  assert.ok(diagRes.ms < 500, `diag spool scan should stay bounded (<500ms), got ${diagRes.ms.toFixed(2)}ms`);
  assert.ok(maxHealthMs < 50, `concurrent /api/health max latency must be <50ms, got ${maxHealthMs.toFixed(2)}ms`);
  assert.ok(getSaveRes.ms < 50, `concurrent GET /api/save/0 must be <50ms, got ${getSaveRes.ms.toFixed(2)}ms`);
  assert.ok(patchSaveRes.ms < 50, `concurrent PATCH /api/save/0 must be <50ms, got ${patchSaveRes.ms.toFixed(2)}ms`);
  assert.ok(maxEldMs < 50, `event loop max delay must be <50ms, got ${maxEldMs.toFixed(2)}ms`);
});

test('obs-spool live player events: pending buffer -> active .ndjson -> rotated .ndjson.gz -> cross-restart salt persistence, privacy & read-only invariant', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-item56-e2e-'));
  const dbPath = path.join(tmpDir, 'e2e.sqlite');
  const spoolDir = path.join(tmpDir, 'obs-spool');
  const nowMs = Date.parse('2027-01-02T03:14:23.000Z');

  const prevDiagTok = process.env.SNJLW_DIAG_BOT_TOKEN;
  process.env.SNJLW_DIAG_BOT_TOKEN = 'item56-e2e-tok';
  const diagHeaders = { authorization: 'Bearer item56-e2e-tok' };

  let app1 = createAppServer({
    dbPath,
    assetArchiveDir: null,
    telemetrySink: 'spool',
    spoolDir,
    now: () => nowMs,
  });
  let app2 = null;

  t.after(async () => {
    await app1?.close();
    await app2?.close();
    if (prevDiagTok === undefined) delete process.env.SNJLW_DIAG_BOT_TOKEN;
    else process.env.SNJLW_DIAG_BOT_TOKEN = prevDiagTok;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const { url: url1 } = await app1.listen(0, '127.0.0.1');
  const regA = await httpJson(url1, 'POST', '/api/auth/register', {}, {
    username: 'secret_pii_alice_01',
    password: 'Password123!',
  });
  const regB = await httpJson(url1, 'POST', '/api/auth/register', {}, {
    username: 'secret_pii_bob_02',
    password: 'Password123!',
  });
  assert.equal(regA.status, 201);
  assert.equal(regB.status, 201);

  const tokenA = regA.body.token;
  const quwanA = regA.body.user.quwanId;
  const tokenB = regB.body.token;

  // Player A posts v2 events to /api/t (still only in pending activeBuf!)
  const postA = await httpJson(
    url1,
    'POST',
    '/api/t',
    { authorization: `Bearer ${tokenA}` },
    {
      v: 2,
      sid: 'sess_alice_secret_raw_1',
      bid: 'v0.8.2',
      t0: nowMs - 5_000,
      tier: 2,
      mob: 0,
      ev: [
        [0, 120, 0, 0, 0, 0, JSON.stringify({ mapId: 'manor', source: 'portal' })],
        [
          1000,
          600,
          1,
          1,
          7,
          1,
          JSON.stringify({
            name: 'TypeError',
            msg: 'Cannot read manor https://snjlw.z10.dev/x?token=TOP_SECRET_TOK Bearer SUPER_SECRET_JWT',
            mapId: 'manor',
            tutorialStep: 6,
          }),
        ],
        [2000, 603, 1, 5, 502, 0, JSON.stringify({ reason: 'save_retry_failed', status: 502 })],
      ],
    },
  );
  assert.equal(postA.status, 202);

  // Player B posts unrelated events (must NOT appear in Player A diagnostics)
  const postB = await httpJson(
    url1,
    'POST',
    '/api/t',
    { authorization: `Bearer ${tokenB}` },
    {
      v: 2,
      sid: 'sess_bob_raw_2',
      bid: 'v0.8.2',
      t0: nowMs - 4_000,
      tier: 2,
      mob: 0,
      ev: [[0, 120, 0, 0, 0, 0, JSON.stringify({ mapId: 'route11', source: 'bob_only' })]],
    },
  );
  assert.equal(postB.status, 202);

  // Verify 0 writes to SQLite telemetry_events
  const sqliteRows = app1.db.getRawDb().prepare('SELECT COUNT(*) AS n FROM telemetry_events').get().n;
  assert.equal(sqliteRows, 0);

  // 1. Before disk flush: pending buffer snapshot makes events immediately visible
  const evPending = await httpJson(url1, 'GET', `/api/bot/diag/player/${quwanA}/events?hours=24`, diagHeaders);
  assert.equal(evPending.status, 200);
  assert.equal(evPending.headers['cache-control'], 'no-store');
  assert.equal(evPending.body.source, 'spool');
  assert.equal(evPending.body.totalEvents, 3);
  assert.equal(evPending.body.distinctSessions, 1);
  assert.deepEqual(evPending.body.eventCounts, { map_enter: 1, client_error: 1, save_sync_anomaly: 1 });
  assert.equal(evPending.body.clientErrors.length, 2);
  assert.equal(evPending.body.recentEvents[0].eventName, 'save_sync_anomaly');
  assert.equal(evPending.body.recentEvents[2].eventName, 'map_enter');
  assert.equal(evPending.body.recentEvents[2].mapName, '源深镇 · 精灵庄园');

  // Strict privacy / redaction assertions
  assert.equal(evPending.raw.includes('TOP_SECRET_TOK'), false, 'must redact URL token query');
  assert.equal(evPending.raw.includes('SUPER_SECRET_JWT'), false, 'must redact Bearer secret');
  assert.equal(evPending.raw.includes('sess_alice_secret_raw_1'), false, 'must never leak raw sid');
  assert.equal(evPending.raw.includes('secret_pii_alice_01'), false, 'must never leak username');
  assert.equal(evPending.raw.includes('bob_only'), false, 'must isolate other players');
  assert.equal(evPending.raw.includes(spoolDir), false, 'must never leak server filesystem spoolDir path');

  // Also check /api/bot/diag/game reflects live 15m client_error count from spooler
  const gameLive = await httpJson(url1, 'GET', '/api/bot/diag/game', diagHeaders);
  assert.equal(gameLive.status, 200);
  assert.deepEqual(gameLive.body.recentErrors15m, { count: 1, affectedSessions: 1 });

  // 2. Flush to active `.ndjson` (not yet rotated) -> exact same 3 events, no duplicates
  await app1.spooler.flushBuffer(false);
  const evActive = await httpJson(url1, 'GET', `/api/bot/diag/player/${quwanA}/events?hours=24`, diagHeaders);
  assert.equal(evActive.status, 200);
  assert.equal(evActive.body.totalEvents, 3);
  assert.equal(evActive.body.sourceMeta.spoolFilesScanned, 1);

  // 3. Rotate to `.ndjson.gz` and verify read-only invariant (directory state identical before & after read)
  await app1.spooler.flushBuffer(true);
  const snapshotDir = () =>
    fs
      .readdirSync(spoolDir)
      .sort()
      .map((name) => {
        const st = fs.statSync(path.join(spoolDir, name));
        return { name, size: st.size, mtimeMs: st.mtimeMs };
      });
  const beforeFiles = snapshotDir();
  assert.ok(beforeFiles.some((f) => f.name.endsWith('.ndjson.gz')));

  const evGz = await httpJson(url1, 'GET', `/api/bot/diag/player/${quwanA}/events?hours=24`, diagHeaders);
  assert.equal(evGz.status, 200);
  assert.equal(evGz.body.totalEvents, 3);
  assert.deepEqual(snapshotDir(), beforeFiles, 'bot diag read MUST NOT mutate spoolDir');

  // 4. Restart server against same dbPath & spoolDir: persisted `spool_hash_salt` keeps player events readable!
  await app1.close();
  app1 = null;

  app2 = createAppServer({
    dbPath,
    assetArchiveDir: null,
    telemetrySink: 'spool',
    spoolDir,
    now: () => nowMs + 10_000,
  });
  const { url: url2 } = await app2.listen(0, '127.0.0.1');
  const evAfterRestart = await httpJson(url2, 'GET', `/api/bot/diag/player/${quwanA}/events?hours=24`, diagHeaders);
  assert.equal(evAfterRestart.status, 200);
  assert.equal(evAfterRestart.body.source, 'spool');
  assert.equal(evAfterRestart.body.totalEvents, 3);
  assert.equal(evAfterRestart.body.clientErrors.length, 2);
});

test('obs-spool reader edge cases: missing dir, empty dir, corrupt JSON & truncated gzip, budget caps, mtime filter & rotation dedup', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-item56-edge-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const nowMs = Date.now();
  const sinceMs = nowMs - 24 * 3_600_000;
  const bucket = 'a1b2c3d4e5f6';

  // 1. Missing directory -> graceful degradation, zero crash
  const missingRes = await readPlayerSpoolEvents({
    spoolDir: path.join(tmpDir, 'does-not-exist'),
    userBucket: bucket,
    sinceMs,
    untilMs: nowMs,
    limit: 30,
  });
  assert.equal(missingRes.available, false);
  assert.equal(missingRes.degradedReason, 'dir_missing');
  assert.equal(missingRes.totalEvents, 0);

  // 2. Empty directory -> available, 0 events
  const emptyDir = path.join(tmpDir, 'empty');
  fs.mkdirSync(emptyDir, { recursive: true });
  const emptyRes = await readPlayerSpoolEvents({
    spoolDir: emptyDir,
    userBucket: bucket,
    sinceMs,
    untilMs: nowMs,
    limit: 30,
  });
  assert.equal(emptyRes.available, true);
  assert.equal(emptyRes.degradedReason, null);
  assert.equal(emptyRes.totalEvents, 0);
  assert.equal(emptyRes.filesScanned, 0);

  // 3. Mix of active .ndjson (with bad JSON lines), valid .ndjson.gz, completely corrupt .ndjson.gz,
  //    half-truncated .ndjson.gz, old mtime file, and sidecar .sha256 / .tmp files
  const mixedDir = path.join(tmpDir, 'mixed');
  fs.mkdirSync(mixedDir, { recursive: true });

  const validV2Line = JSON.stringify([
    nowMs - 1000,
    'sid_1',
    bucket,
    'v0.8.2',
    2,
    0,
    120,
    0,
    0,
    0,
    0,
    JSON.stringify({ mapId: 'manor' }),
  ]);
  const validLegacyLine = JSON.stringify({
    t: nowMs - 2000,
    ev: 'client_error',
    sid: 'sid_2',
    u: bucket,
    map: 'route11',
    step: 3,
    meta: JSON.stringify({ kind: 'error', message: 'legacy_err' }),
  });
  const badMatchingJson = `{"u":"${bucket}", BROKEN_JSON`;

  fs.writeFileSync(
    path.join(mixedDir, 'active-20270102030000-00001.ndjson'),
    `${badMatchingJson}\nnot json at all\n${validV2Line}\n`,
  );
  const fullGzBuf = zlib.gzipSync(Buffer.from(`${validLegacyLine}\n`, 'utf8'));
  fs.writeFileSync(path.join(mixedDir, 'spool-20270102020000-00001.ndjson.gz'), fullGzBuf);
  fs.writeFileSync(path.join(mixedDir, 'spool-20270102020000-00001.ndjson.gz.sha256'), 'deadbeef  file\n');
  fs.writeFileSync(path.join(mixedDir, '.spool-tmp.ndjson.gz.tmp'), 'ignore me');

  // Corrupt non-gzip file
  fs.writeFileSync(path.join(mixedDir, 'spool-20270102010000-00002.ndjson.gz'), Buffer.from('not-a-gzip-stream'));

  // Half-truncated gzip stream (slice valid gzip in half)
  const bigValidLines = Array.from({ length: 200 }, (_, i) =>
    JSON.stringify([nowMs - 5000 - i, 'sid_trunc', bucket, 'v0.8.2', 2, 0, 120, 0, 0, 0, 0, `{"mapId":"manor","n":${i}}`]),
  ).join('\n');
  const bigGz = zlib.gzipSync(Buffer.from(`${bigValidLines}\n`, 'utf8'));
  fs.writeFileSync(
    path.join(mixedDir, 'spool-20270102005000-00003.ndjson.gz'),
    bigGz.subarray(0, Math.floor(bigGz.length / 2)),
  );

  // Old file whose mtime is 5 days before query window (must be skipped via mtime filter)
  const oldFilePath = path.join(mixedDir, 'spool-20261220000000-00000.ndjson.gz');
  fs.writeFileSync(oldFilePath, fullGzBuf);
  const oldDate = new Date(nowMs - 5 * 86_400_000);
  fs.utimesSync(oldFilePath, oldDate, oldDate);

  const mixedRes = await readPlayerSpoolEvents({
    spoolDir: mixedDir,
    userBucket: bucket,
    sinceMs,
    untilMs: nowMs,
    limit: 30,
  });
  assert.equal(mixedRes.available, true);
  assert.ok(mixedRes.totalEvents >= 2, `expected at least 2 valid events, got ${mixedRes.totalEvents}`);
  assert.equal(mixedRes.corruptFiles, 2, 'must count both non-gzip and truncated gzip as corruptFiles');
  assert.equal(mixedRes.malformedLines, 1, 'must count malformed matching JSON line');
  assert.equal(mixedRes.filesSkipped, 1, 'must skip old-mtime spool file before opening');
  assert.equal(mixedRes.clientErrors.length, 1);

  // 4. Budget caps: maxFiles & maxLines & maxRawBytes trigger clean truncation without throwing
  const budgetDir = path.join(tmpDir, 'budget');
  fs.mkdirSync(budgetDir, { recursive: true });
  for (let i = 0; i < 6; i += 1) {
    fs.writeFileSync(
      path.join(budgetDir, `spool-2027010200000${i}-0000${i}.ndjson.gz`),
      zlib.gzipSync(Buffer.from(`${validV2Line}\n${validV2Line}\n`, 'utf8')),
    );
  }
  const cappedFiles = await readPlayerSpoolEvents({
    spoolDir: budgetDir,
    userBucket: bucket,
    sinceMs,
    untilMs: nowMs,
    limit: 30,
    maxFiles: 2,
  });
  assert.equal(cappedFiles.truncated, true);
  assert.equal(cappedFiles.truncatedReason, 'max_files');
  assert.equal(cappedFiles.filesScanned, 2);
  assert.equal(cappedFiles.totalEvents, 4);

  const cappedLines = await readPlayerSpoolEvents({
    spoolDir: budgetDir,
    userBucket: bucket,
    sinceMs,
    untilMs: nowMs,
    limit: 30,
    maxLines: 3,
  });
  assert.equal(cappedLines.truncated, true);
  assert.equal(cappedLines.truncatedReason, 'max_lines');
  assert.equal(cappedLines.totalEvents, 3);

  const cappedBytes = await readPlayerSpoolEvents({
    spoolDir: budgetDir,
    userBucket: bucket,
    sinceMs,
    untilMs: nowMs,
    limit: 30,
    maxRawBytes: 1024,
  });
  assert.equal(cappedBytes.truncated, true);
  assert.equal(cappedBytes.truncatedReason, 'max_bytes');
  assert.ok(cappedBytes.totalEvents >= 1);

  // 5. Rotation race deduplication: active-*.ndjson vanished & spool-*.ndjson.gz appeared before readdir
  const raceDir = path.join(tmpDir, 'race');
  fs.mkdirSync(raceDir, { recursive: true });
  fs.writeFileSync(
    path.join(raceDir, 'spool-20270102031000-00001.ndjson.gz'),
    zlib.gzipSync(Buffer.from(`${validV2Line}\n`, 'utf8')),
  );
  const raceRes = await readPlayerSpoolEvents({
    spoolDir: raceDir,
    userBucket: bucket,
    sinceMs,
    untilMs: nowMs,
    limit: 30,
    pendingText: `${validV2Line}\n`,
    activeSegmentPath: path.join(raceDir, 'active-20270102031000-00001.ndjson'),
    activeSegmentBytes: 0,
  });
  assert.equal(raceRes.totalEvents, 1, 'must not double-count pendingText when active segment already rotated to .ndjson.gz');
});

test('botDiag gracefully degrades with HTTP 200 if async spool reader rejects unexpectedly', async (t) => {
  const { createBotDiagRouteHandler } = await import('../../../server/botDiag.ts');
  const { AppDatabase } = await import('../../../server/db.ts');
  const db = new AppDatabase(':memory:');
  t.after(() => db.close());
  const created = db.createUser({ username: 'degrade_u1', password: 'Password123!' });
  assert.equal(created.ok, true);

  let captured = null;
  const handler = createBotDiagRouteHandler({
    rawDb: db.getRawDb(),
    isAuthorized: () => true,
    consumeRateLimit: () => ({ allowed: true }),
    sendJson: (_res, status, payload, headers) => {
      captured = { status, payload, headers };
    },
    startedAtMs: Date.now() - 1000,
    now: () => Date.now(),
    getWsOnlineCount: () => 0,
    getBuildId: () => 'test-build',
    readPlayerSpoolEvents: async () => {
      throw new Error('simulated EIO disk fault');
    },
  });

  const handled = await handler(
    {},
    {},
    'GET',
    `/api/bot/diag/player/${created.user.quwanId}/events`,
    new URLSearchParams('hours=24'),
  );
  assert.equal(handled, true);
  assert.equal(captured.status, 200);
  assert.equal(captured.payload.ok, true);
  assert.equal(captured.payload.totalEvents, 0);
  assert.match(captured.payload.sourceMeta.note, /安全降级/);
});
