import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { test } from 'node:test';
import { createAppServer } from '../../../server/app.ts';
import { normalizeRoute } from '../../../server/ops/metrics.ts';
import {
  CONTENT_TYPE_SNAPSHOT_BIN,
} from '../../../shared/protocol.ts';
import {
  computeStateHashHex,
  decodeSnapshot,
  encodeSnapshot,
} from '../../../shared/saveCodec/index.ts';
import { TELEMETRY_CODES, TELEMETRY_FLAGS } from '../../../shared/telemetryTaxonomy.ts';
import { createSpriteInstance } from '../../../src/engine/core.ts';
import { createFreshSave } from '../../../src/engine/save.ts';

function cookieFrom(res) {
  const raw = res.headers.get('set-cookie');
  assert.ok(raw, 'Expected Set-Cookie header');
  return raw.split(';')[0];
}

async function registerAndCreate(baseUrl, username, starterId = 'huoxintu') {
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'Password123!' }),
  });
  assert.equal(regRes.status, 201);
  const cookie = cookieFrom(regRes);
  const regBody = await regRes.json();

  const createRes = await fetch(`${baseUrl}/api/save/0/create`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
      'X-Page-Account': String(regBody.user.id),
    },
    body: JSON.stringify({
      playerName: username.slice(0, 10),
      gender: 'M',
      serverName: '0001 源深镇',
      starterId,
    }),
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  return {
    user: regBody.user,
    cookie,
    save: created.save,
    version: created.version,
    stateHash: createRes.headers.get('x-state-hash'),
  };
}

function makeLargeSave(baseSave, targetBytes = 1_150_000) {
  const big = structuredClone(baseSave);
  const speciesPool = ['youyalu', 'huoxintu', 'boboxiong', 'nanguawawa', 'shuiyuehu'];
  let idx = 1;
  while (Buffer.byteLength(JSON.stringify({ save: big, expectedVersion: 1 }), 'utf8') < targetBytes) {
    for (let j = 0; j < 200; j += 1) {
      const pet = createSpriteInstance(speciesPool[idx % speciesPool.length], 10 + (idx % 50));
      pet.uid = `large_pet_${idx}`;
      pet.nickname = `大档精灵_${idx}`;
      big.storage.push(pet);
      idx += 1;
    }
  }
  big.pearls += 999;
  big.updatedAt = new Date().toISOString();
  return big;
}

const TEST_BUILD_ID = 'index-testbuild.js';

function makeTestDist(tmpDir) {
  const distDir = path.join(tmpDir, 'dist');
  fs.mkdirSync(distDir, { recursive: true });
  fs.writeFileSync(
    path.join(distDir, 'index.html'),
    `<!doctype html><html><body><script type="module" src="/assets/${TEST_BUILD_ID}"></script></body></html>`,
  );
  return distDir;
}

test('Counterexample 5: POST /api/save/:slot/sync security, CAS 409, >1.1MB payload, dual-write summary_json/payload_bin, and legacy save round-trip', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-post-save-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const spoolDir = path.join(tmpDir, 'obs-spool');
  const alertsToken = 'test-alerts-secret-token';
  const app = createAppServer({
    dbPath,
    distDir: makeTestDist(tmpDir),
    spoolDir,
    telemetrySink: 'spool',
    alertsToken,
    heartbeatIntervalMs: 0,
  });
  t.after(async () => {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
  const { url } = await app.listen(0, '127.0.0.1');

  // 1. Unauthenticated -> 401 UNAUTHORIZED
  {
    const res = await fetch(`${url}/api/save/0/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ save: {}, expectedVersion: 1 }),
    });
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.error, 'UNAUTHORIZED');
  }

  const acctA = await registerAndCreate(url, 'quark_user_a');
  const acctB = await registerAndCreate(url, 'quark_user_b');

  // 2. Invalid slots -> 400 INVALID_SLOT
  for (const badSlot of ['9', '-1', 'abc', '3']) {
    const res = await fetch(`${url}/api/save/${badSlot}/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: acctA.cookie,
        'X-Page-Account': String(acctA.user.id),
      },
      body: JSON.stringify({ save: acctA.save, expectedVersion: 1 }),
    });
    assert.equal(res.status, 400, `Expected 400 for slot=${badSlot}`);
    const body = await res.json();
    assert.equal(body.error, 'INVALID_SLOT');
  }

  // 3. Cross-account X-Page-Account mismatch -> 401 SESSION_REPLACED
  {
    const res = await fetch(`${url}/api/save/0/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: acctB.cookie,
        'X-Page-Account': String(acctA.user.id),
      },
      body: JSON.stringify({ save: acctA.save, expectedVersion: 1 }),
    });
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.error, 'SESSION_REPLACED');
  }

  // 4. Cross-account role payload submitted under User B's own slot 0 -> 412 SLOT_RETIRED (never corrupts A or B)
  {
    const res = await fetch(`${url}/api/save/0/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: acctB.cookie,
        'X-Page-Account': String(acctB.user.id),
      },
      body: JSON.stringify({ save: acctA.save, expectedVersion: 1 }),
    });
    assert.equal(res.status, 412);
    const body = await res.json();
    assert.equal(body.error, 'SLOT_RETIRED');
  }

  // 5. Unsupported Content-Type -> 415
  {
    const res = await fetch(`${url}/api/save/0/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        Cookie: acctA.cookie,
        'X-Page-Account': String(acctA.user.id),
      },
      body: new Uint8Array([1, 2, 3]),
    });
    assert.equal(res.status, 415);
  }

  // 6. Binary SNJW snapshot write via POST /api/save/0/sync -> 200, updates version & dual-writes payload_bin + summary_json
  const updatedA1 = {
    ...structuredClone(acctA.save),
    pearls: acctA.save.pearls + 321,
    flags: { ...acctA.save.flags, tutorialStep: 1 },
    stats: { ...acctA.save.stats, battlesWon: 1 },
    updatedAt: new Date(Date.now() + 2000).toISOString(),
  };
  const snapA1 = encodeSnapshot(updatedA1);
  const writeIdA1 = '0123456789abcdef0123456789abcdef';
  {
    const res = await fetch(`${url}/api/save/0/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': CONTENT_TYPE_SNAPSHOT_BIN,
        'X-Expected-Version': '1',
        'X-Client-Write-Id': writeIdA1,
        'X-State-Hash': snapA1.stateHashHex,
        Cookie: acctA.cookie,
        'X-Page-Account': String(acctA.user.id),
      },
      body: snapA1.frame,
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.version, 2);
    assert.equal(res.headers.get('x-save-version'), '2');
    assert.equal(res.headers.get('x-state-hash'), body.stateHash);

    // Idempotent replay with same writeId + hash returns deduped=true at version 2
    const dedupeRes = await fetch(`${url}/api/save/0/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': CONTENT_TYPE_SNAPSHOT_BIN,
        'X-Expected-Version': '1',
        'X-Client-Write-Id': writeIdA1,
        'X-State-Hash': snapA1.stateHashHex,
        Cookie: acctA.cookie,
        'X-Page-Account': String(acctA.user.id),
      },
      body: snapA1.frame,
    });
    assert.equal(dedupeRes.status, 200);
    const dedupeBody = await dedupeRes.json();
    assert.equal(dedupeBody.deduped, true);
    assert.equal(dedupeBody.version, 2);
  }

  // 7. Optimistic lock baseVersion conflict -> 409 VERSION_CONFLICT (both binary & JSON)
  {
    const staleBin = encodeSnapshot({ ...structuredClone(updatedA1), pearls: updatedA1.pearls + 1 });
    const resBin = await fetch(`${url}/api/save/0/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': CONTENT_TYPE_SNAPSHOT_BIN,
        'X-Expected-Version': '1',
        'X-Client-Write-Id': 'fedcba9876543210fedcba9876543210',
        Cookie: acctA.cookie,
        'X-Page-Account': String(acctA.user.id),
      },
      body: staleBin.frame,
    });
    assert.equal(resBin.status, 409);
    const conflictBin = await resBin.json();
    assert.equal(conflictBin.error, 'VERSION_CONFLICT');
    assert.equal(conflictBin.serverVersion, 2);
    assert.ok(resBin.headers.get('x-state-hash'));

    const resJson = await fetch(`${url}/api/save/0/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: acctA.cookie,
        'X-Page-Account': String(acctA.user.id),
      },
      body: JSON.stringify({ save: updatedA1, expectedVersion: 1 }),
    });
    assert.equal(resJson.status, 409);
    const conflictJson = await resJson.json();
    assert.equal(conflictJson.error, 'VERSION_CONFLICT');
    assert.equal(conflictJson.serverVersion, 2);
  }

  // 8. Large payload (> 1.1 MB JSON and large binary SNJW) succeeds & dual-writes payload_bin + summary_json
  {
    const hugeSave = makeLargeSave(updatedA1, 1_150_000);
    const jsonPayload = JSON.stringify({ save: hugeSave, expectedVersion: 2 });
    const jsonByteLen = Buffer.byteLength(jsonPayload, 'utf8');
    assert.ok(jsonByteLen > 1_100_000, `Expected > 1.1MB payload, got ${jsonByteLen}`);

    const res = await fetch(`${url}/api/save/0/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: acctA.cookie,
        'X-Page-Account': String(acctA.user.id),
      },
      body: jsonPayload,
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.version, 3);

    const row = app.db
      .getRawDb()
      .prepare('SELECT version, pearls, payload_bin, state_hash, summary_json FROM saves WHERE user_id = ? AND slot_index = 0')
      .get(acctA.user.id);
    assert.equal(row.version, 3);
    assert.equal(row.pearls, hugeSave.pearls);
    assert.ok(row.payload_bin instanceof Uint8Array && row.payload_bin.byteLength > 0, 'payload_bin must be dual-written');
    assert.ok(typeof row.state_hash === 'string' && row.state_hash.length === 16, 'state_hash must be dual-written');
    assert.ok(typeof row.summary_json === 'string' && row.summary_json.length > 0, 'summary_json must be dual-written');
    const summary = JSON.parse(row.summary_json);
    assert.equal(summary.version, 3);
    assert.equal(summary.trainer.playerName, acctA.save.playerName);
    assert.ok(summary.trainer.totalPower > 0, 'summary_json trainer.totalPower must be computed');
    const decodedBin = decodeSnapshot(row.payload_bin);
    assert.equal(decodedBin.save.storage.length, hugeSave.storage.length);
  }

  // 9. Legacy save row (payload_bin=NULL, state_hash=NULL, summary_json=NULL) -> POST sync -> re-login lossless read!
  {
    const legacySave = createFreshSave(1, '旧版老玩家', 'F', '0001 源深镇', 'boboxiong', acctB.user.quwanId);
    legacySave.pearls = 8888;
    legacySave.badges = ['badge_yuanshen'];
    const legacyJson = JSON.stringify(legacySave);
    app.db
      .getRawDb()
      .prepare(
        `INSERT INTO saves (
          user_id, slot_index, version, player_name, server_name, map_id, starter_id,
          pearls, badge_count, updated_at, payload_json, payload_bin, state_hash,
          last_write_id, last_write_hash, last_write_overrides, summary_json, dual_write_gen, row_rev
        ) VALUES (?, 1, 7, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, NULL, 0, 1)`,
      )
      .run(
        acctB.user.id,
        legacySave.playerName,
        legacySave.serverName,
        legacySave.mapId,
        legacySave.starterId,
        legacySave.pearls,
        legacySave.badges.length,
        legacySave.updatedAt,
        legacyJson,
      );

    // Update legacy save via binary POST /api/save/1/sync
    const upgradedLegacy = {
      ...structuredClone(legacySave),
      pearls: 9123,
      flags: { ...legacySave.flags, tutorialStep: 2 },
      stats: { ...legacySave.stats, battlesWon: 3 },
      updatedAt: new Date(Date.now() + 5000).toISOString(),
    };
    const snapLegacy = encodeSnapshot(upgradedLegacy);
    const postRes = await fetch(`${url}/api/save/1/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': CONTENT_TYPE_SNAPSHOT_BIN,
        'X-Expected-Version': '7',
        'X-State-Hash': snapLegacy.stateHashHex,
        Cookie: acctB.cookie,
        'X-Page-Account': String(acctB.user.id),
      },
      body: snapLegacy.frame,
    });
    assert.equal(postRes.status, 200);
    const postBody = await postRes.json();
    assert.equal(postBody.version, 8);

    // Verify dual-write columns populated on the legacy row
    const dbRow = app.db
      .getRawDb()
      .prepare('SELECT version, pearls, payload_bin, state_hash, summary_json FROM saves WHERE user_id = ? AND slot_index = 1')
      .get(acctB.user.id);
    assert.equal(dbRow.version, 8);
    assert.equal(dbRow.pearls, 9123);
    assert.ok(dbRow.payload_bin instanceof Uint8Array && dbRow.payload_bin.byteLength > 0);
    assert.ok(typeof dbRow.state_hash === 'string' && dbRow.state_hash.length === 16);
    const legacySummary = JSON.parse(dbRow.summary_json);
    assert.equal(legacySummary.version, 8);
    assert.equal(legacySummary.trainer.playerName, '旧版老玩家');
    assert.equal(legacySummary.trainer.badgeCount, 1);

    // Re-login fresh session and read back via GET /api/saves, GET JSON, and GET binary SNJW
    const loginRes = await fetch(`${url}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'quark_user_b', password: 'Password123!' }),
    });
    assert.equal(loginRes.status, 200);
    const freshCookie = cookieFrom(loginRes);
    const loginBody = await loginRes.json();
    assert.equal(loginBody.slots[1].version, 8);
    assert.equal(loginBody.slots[1].pearls, 9123);
    assert.equal(loginBody.slots[1].playerName, '旧版老玩家');

    const getJsonRes = await fetch(`${url}/api/save/1`, {
      headers: { Cookie: freshCookie, Accept: 'application/json' },
    });
    assert.equal(getJsonRes.status, 200);
    const getJsonBody = await getJsonRes.json();
    assert.equal(getJsonBody.version, 8);
    assert.equal(getJsonBody.save.pearls, 9123);
    assert.deepEqual(getJsonBody.save.badges, ['badge_yuanshen']);
    assert.equal(getJsonBody.save.stats.battlesWon, 3);
    assert.equal(getJsonBody.save.party[0].uid, legacySave.party[0].uid);

    const getBinRes = await fetch(`${url}/api/save/1`, {
      headers: { Cookie: freshCookie, Accept: CONTENT_TYPE_SNAPSHOT_BIN },
    });
    assert.equal(getBinRes.status, 200);
    assert.ok((getBinRes.headers.get('content-type') ?? '').includes(CONTENT_TYPE_SNAPSHOT_BIN));
    const decodedRelogin = decodeSnapshot(new Uint8Array(await getBinRes.arrayBuffer()));
    assert.equal(decodedRelogin.save.pearls, 9123);
    assert.equal(computeStateHashHex(decodedRelogin.save), getBinRes.headers.get('x-state-hash'));
  }

  // 10. Observability:
  //   a) Single-session kind=4 (self-healing fallback) & kind=3 (keepalive oversized) NEVER page P0
  //   b) Single-session replaying 12 historical kind=5 httpStatus=0 events NEVER pages P0
  //   c) Single-session kind=5 httpStatus=400/500 terminal failure triggers strictly 1 P0 (server-clock 30s cooldown)
  //   d) srv_http_1m normalizes all /api/save/{0,1,2,9,abc,...}/sync into a single POST /api/save/:slot/sync bucket
  {
    const nowMs = Date.now();
    // 10a. Single session kind=4 & kind=3 -> recorded in spool, ZERO alerts in pollAlerts
    const tSelfHeal = await fetch(`${url}/api/t`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: acctA.cookie,
      },
      body: JSON.stringify({
        v: 2,
        sid: 's_quark_self_heal',
        bid: TEST_BUILD_ID,
        t0: nowMs,
        ev: [
          [
            0,
            TELEMETRY_CODES.save_sync_anomaly,
            TELEMETRY_FLAGS.PRIORITY_IMMEDIATE,
            4,
            400,
            512,
            JSON.stringify({
              slot: 0,
              msg: 'Save transport fallback patch->put (HTTP 400, reason=patch_gateway_400_fallback)',
              reason: 'patch_gateway_400_fallback',
              from: 'patch',
              to: 'put',
            }),
          ],
          [
            50,
            TELEMETRY_CODES.save_sync_anomaly,
            TELEMETRY_FLAGS.PRIORITY_IMMEDIATE,
            4,
            400,
            1024,
            JSON.stringify({
              slot: 0,
              msg: 'Save transport fallback put->post (HTTP 400, reason=patch_put_gateway_400_post_fallback)',
              reason: 'patch_put_gateway_400_post_fallback',
              from: 'put',
              to: 'post',
            }),
          ],
          [
            100,
            TELEMETRY_CODES.save_sync_anomaly,
            TELEMETRY_FLAGS.PRIORITY_IMMEDIATE,
            3,
            0,
            52000,
            JSON.stringify({ slot: 0, msg: 'Keepalive snapshot exceeded 48KiB (52000B)' }),
          ],
        ],
      }),
    });
    assert.equal(tSelfHeal.status, 202);

    // 10b. Single session offline 12 minutes replaying 12 historical kind=5 httpStatus=0 events in 1 batch -> ZERO P0 alerts
    const tOfflineReplay = await fetch(`${url}/api/t`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: acctA.cookie,
      },
      body: JSON.stringify({
        v: 2,
        sid: 's_offline_replay_12m',
        bid: TEST_BUILD_ID,
        t0: nowMs - 12 * 60_000,
        ev: Array.from({ length: 12 }, (_, idx) => [
          idx * 60_000,
          TELEMETRY_CODES.save_sync_anomaly,
          TELEMETRY_FLAGS.PRIORITY_IMMEDIATE,
          5,
          0,
          400,
          JSON.stringify({
            slot: 0,
            msg: 'Save write failed via patch (HTTP 0, code=NETWORK_ERROR)',
            reason: 'write_failed',
            code: 'NETWORK_ERROR',
          }),
        ]),
      }),
    });
    assert.equal(tOfflineReplay.status, 202);

    const pollBeforeFatal = await (
      await fetch(`${url}/api/internal/alerts/poll`, {
        headers: { Authorization: `Bearer ${alertsToken}` },
      })
    ).json();
    assert.equal(
      pollBeforeFatal.events.filter((e) => e.kind === 'save_sync_anomaly').length,
      0,
      'Single-session kind=4, kind=3, and 12x kind=5(status=0) replay must emit ZERO alerts (P0=0)',
    );

    // 10c. Single session replaying 12 historical terminal failures (kind=5, httpStatus=400) in 1 batch -> strictly 1 P0!
    const tFatalReplay = await fetch(`${url}/api/t`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: acctA.cookie,
      },
      body: JSON.stringify({
        v: 2,
        sid: 's_fatal_400_replay',
        bid: TEST_BUILD_ID,
        t0: nowMs - 12 * 60_000,
        ev: Array.from({ length: 12 }, (_, idx) => [
          idx * 60_000,
          TELEMETRY_CODES.save_sync_anomaly,
          TELEMETRY_FLAGS.PRIORITY_IMMEDIATE,
          5,
          400,
          512,
          JSON.stringify({
            slot: 0,
            msg: 'Save write failed via post (HTTP 400, code=HTTP_ERROR)',
            reason: 'write_failed',
            code: 'HTTP_ERROR',
          }),
        ]),
      }),
    });
    assert.equal(tFatalReplay.status, 202);

    // Distinct fingerprint: terminal kind=5 httpStatus=500 -> immediately triggers 1 P0
    const tFatal500 = await fetch(`${url}/api/t`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: acctA.cookie,
      },
      body: JSON.stringify({
        v: 2,
        sid: 's_fatal_500_single',
        bid: TEST_BUILD_ID,
        t0: nowMs,
        ev: [
          [
            0,
            TELEMETRY_CODES.save_sync_anomaly,
            TELEMETRY_FLAGS.PRIORITY_IMMEDIATE,
            5,
            500,
            512,
            JSON.stringify({
              slot: 0,
              msg: 'Save write failed via post (HTTP 500, code=INTERNAL_ERROR)',
              reason: 'write_failed',
              code: 'INTERNAL_ERROR',
            }),
          ],
        ],
      }),
    });
    assert.equal(tFatal500.status, 202);

    const pollAfterFatal = await (
      await fetch(`${url}/api/internal/alerts/poll`, {
        headers: { Authorization: `Bearer ${alertsToken}` },
      })
    ).json();
    const anomalyAlerts = pollAfterFatal.events.filter((e) => e.kind === 'save_sync_anomaly');
    assert.equal(
      anomalyAlerts.length,
      2,
      'Expected strictly 1 P0 from 12x replayed HTTP 400 batch + 1 P0 from HTTP 500',
    );
    assert.ok(anomalyAlerts.every((e) => e.severity === 'P0'));
    assert.ok(anomalyAlerts.some((e) => /HTTP 400/.test(e.sample.message)));
    assert.ok(anomalyAlerts.some((e) => /HTTP 500/.test(e.sample.message)));

    // 10d. Anti-high-cardinality: send 70 distinct invalid /api/save/<junk>/sync paths (> MAX_METRICS_ROUTES=64)
    for (let i = 0; i < 70; i += 1) {
      const r = await fetch(`${url}/api/save/badslot_${i}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: acctA.cookie },
        body: '{}',
      });
      assert.equal(r.status, 400);
    }

    // Flush spool and verify all POST /api/save/*/sync collapse into ONE bucket `POST /api/save/:slot/sync`
    app.spooler.flushRouteBucketsToSpool();
    await app.spooler.flushBuffer(true);
    const gzFiles = fs.readdirSync(spoolDir).filter((f) => f.endsWith('.ndjson.gz'));
    assert.ok(gzFiles.length >= 1, 'Expected rotated spool segment');
    const allLines = gzFiles
      .flatMap((f) => zlib.gunzipSync(fs.readFileSync(path.join(spoolDir, f))).toString('utf8').trim().split('\n'))
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    const httpRows = allLines.filter((row) => !Array.isArray(row) && row.ev === 'srv_http_1m');
    const postSaveBuckets = httpRows.filter((row) => row.route.startsWith('POST /api/save/'));
    const syncBuckets = postSaveBuckets.filter((row) => row.route.endsWith('/sync'));
    assert.equal(syncBuckets.length, 1, `All POST /api/save/*/sync must normalize into 1 bucket, got: ${JSON.stringify(syncBuckets)}`);
    assert.equal(syncBuckets[0].route, 'POST /api/save/:slot/sync');
    assert.ok(syncBuckets[0].req >= 75, `Expected aggregated req count >= 75, got ${syncBuckets[0].req}`);
    assert.equal(
      httpRows.some((row) => row.route === '/api/:other'),
      false,
      'Normalized /api/save/:slot/sync must NOT overflow MAX_METRICS_ROUTES into /api/:other',
    );
    // Verify kind=4 events are still persisted into spool even when they do not page P0
    const spoolKind4 = allLines.filter((row) => Array.isArray(row) && row[6] === 603 && row[8] === 4);
    assert.equal(spoolKind4.length, 2, 'Self-healing kind=4 events must still be persisted in obs-spool');
  }
});

test('Blocker 2: normalizeRoute collapses singular /api/save/<slot> (numeric & invalid) without breaking /api/saves/<seg>', () => {
  for (const [input, method, expected] of [
    ['/api/save/0/sync', 'POST', 'POST /api/save/:slot/sync'],
    ['/api/save/1/sync', 'POST', 'POST /api/save/:slot/sync'],
    ['/api/save/2/sync', 'POST', 'POST /api/save/:slot/sync'],
    ['/api/save/9/sync', 'POST', 'POST /api/save/:slot/sync'],
    ['/api/save/abc/sync', 'POST', 'POST /api/save/:slot/sync'],
    ['/api/save/-1/sync', 'POST', 'POST /api/save/:slot/sync'],
    ['/api/save/0', 'PATCH', 'PATCH /api/save/:slot'],
    ['/api/save/2', 'PUT', 'PUT /api/save/:slot'],
    ['/api/save/abc', 'GET', 'GET /api/save/:slot'],
    ['/api/save/0/create', 'POST', 'POST /api/save/:slot/create'],
    ['/api/saves/0', 'PUT', 'PUT /api/saves/:slot'],
    ['/api/saves/a1', 'GET', 'GET /api/saves/a1'],
  ]) {
    assert.equal(normalizeRoute(input, method), expected, `${method} ${input}`);
  }
});

test('Blocker 1: kind=5 httpStatus=0 escalates only on multi-session thresholds (>=2 P1, >=5 P0)', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-603-grade-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const spoolDir = path.join(tmpDir, 'obs-spool');
  let clockMs = Date.UTC(2027, 0, 1, 9, 0, 0);
  const alertsToken = 'grade-token';
  const app = createAppServer({
    dbPath,
    distDir: makeTestDist(tmpDir),
    spoolDir,
    telemetrySink: 'spool',
    alertsToken,
    heartbeatIntervalMs: 0,
    now: () => clockMs,
  });
  t.after(async () => {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
  const { url } = await app.listen(0, '127.0.0.1');
  const acct = await registerAndCreate(url, 'grade_user_1');

  const sendNetDrop = async (sid) => {
    const r = await fetch(`${url}/api/t`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: acct.cookie },
      body: JSON.stringify({
        v: 2,
        sid,
        bid: TEST_BUILD_ID,
        t0: clockMs,
        ev: [
          [
            0,
            TELEMETRY_CODES.save_sync_anomaly,
            TELEMETRY_FLAGS.PRIORITY_IMMEDIATE,
            5,
            0,
            300,
            JSON.stringify({ slot: 0, msg: 'Save write failed via patch (HTTP 0, code=NETWORK_ERROR)' }),
          ],
        ],
      }),
    });
    assert.equal(r.status, 202);
  };

  // 1 session -> 0 alerts
  await sendNetDrop('s_drop_1');
  let poll = await (await fetch(`${url}/api/internal/alerts/poll`, { headers: { Authorization: `Bearer ${alertsToken}` } })).json();
  assert.equal(poll.events.length, 0);

  // 2nd distinct session -> P1
  await sendNetDrop('s_drop_2');
  poll = await (await fetch(`${url}/api/internal/alerts/poll`, { headers: { Authorization: `Bearer ${alertsToken}` } })).json();
  assert.equal(poll.events.length, 1);
  assert.equal(poll.events[0].severity, 'P1');

  // Advance 31s past server cooldown (still inside 60s window), reach 5 distinct sessions -> P0
  clockMs += 31_000;
  await sendNetDrop('s_drop_3');
  await sendNetDrop('s_drop_4');
  await sendNetDrop('s_drop_5');
  poll = await (await fetch(`${url}/api/internal/alerts/poll`, { headers: { Authorization: `Bearer ${alertsToken}` } })).json();
  assert.equal(poll.events.at(-1).severity, 'P0');
  assert.equal(poll.events.at(-1).affectedSessions1m, 5);
});

test('POST /api/save/:slot/sync slow SQL (>50ms) emits srv_slow_sql (702) in spool mode', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-post-slowsql-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const spoolDir = path.join(tmpDir, 'obs-spool');
  const app = createAppServer({
    dbPath,
    distDir: makeTestDist(tmpDir),
    spoolDir,
    telemetrySink: 'spool',
    heartbeatIntervalMs: 0,
  });
  t.after(async () => {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
  const { url } = await app.listen(0, '127.0.0.1');
  const acct = await registerAndCreate(url, 'slow_sql_user');

  // Wrap db.upsertSaveSlot to simulate a >50ms SQLite write lock
  const origUpsert = app.db.upsertSaveSlot.bind(app.db);
  app.db.upsertSaveSlot = (...args) => {
    const start = Date.now();
    while (Date.now() - start < 65) {
      // busy-wait > 50ms threshold for measureSql
    }
    return origUpsert(...args);
  };

  const res = await fetch(`${url}/api/save/0/sync`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: acct.cookie,
      'X-Page-Account': String(acct.user.id),
    },
    body: JSON.stringify({
      save: { ...structuredClone(acct.save), pearls: acct.save.pearls + 5 },
      expectedVersion: 1,
    }),
  });
  assert.equal(res.status, 200);

  await app.spooler.flushBuffer(true);
  const gzFiles = fs.readdirSync(spoolDir).filter((f) => f.endsWith('.ndjson.gz'));
  const allLines = gzFiles
    .flatMap((f) => zlib.gunzipSync(fs.readFileSync(path.join(spoolDir, f))).toString('utf8').trim().split('\n'))
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  assert.ok(
    allLines.some((row) => !Array.isArray(row) && row.ev === 'srv_slow_sql' && row.label === 'save.upsertSlot' && row.ms > 50),
    'Slow POST /api/save/:slot/sync write must emit srv_slow_sql (702) with label save.upsertSlot',
  );
});
