import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeStateHashHex, encodeSnapshot } from '../../../shared/saveCodec/index.ts';
import {
  CONTENT_TYPE_DELTA_BIN,
  CONTENT_TYPE_SNAPSHOT_BIN,
} from '../../../shared/protocol.ts';
import { createFreshSave } from '../../../src/engine/save.ts';
import {
  SAVE_SYNC_ANOMALY_KIND,
  SAVE_SYNC_ANOMALY_SESSION_CAP,
  SAVE_SYNC_ANOMALY_THROTTLE_MS,
  SAVE_SYNC_FALLBACK_ANOMALY_SESSION_CAP,
  SaveSyncManager,
} from '../../../src/engine/saveSync.ts';
import { ApiError, isGatewayNonBusiness400 } from '../../../src/engine/api.ts';
import { browserGlobals, events } from './browser.mjs';
import { settle } from './sync-fixture.mjs';

// Exact 166-byte nginx 400 Bad Request HTML error page (matching production iOS Quark gateway rejections)
const NGINX_166B_400_HTML =
  '<html>\r\n<head><title>400 Bad Request</title></head>\r\n<body>\r\n<center><h1>400 Bad Request</h1></center>\r\n<hr><center>nginx/1.18.0 (Ubuntu)</center>\r\n</body>\r\n</html>\r\n';

assert.equal(Buffer.byteLength(NGINX_166B_400_HTML, 'utf8'), 166);

function makeNginx400Response() {
  return new Response(NGINX_166B_400_HTML, {
    status: 400,
    headers: { 'Content-Type': 'text/html' },
  });
}

function makeEnv(t, handler) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2027, 0, 1, 8, 0, 0) });
  t.mock.method(Math, 'random', () => 0);
  let lsWrites = 0;
  const storage = {
    getItem: () => null,
    setItem: () => {
      lsWrites += 1;
    },
    removeItem: () => {},
  };
  const doc = { ...events(), querySelector: () => null, visibilityState: 'visible' };
  const win = { ...events(), setTimeout, clearTimeout, localStorage: storage };
  const calls = [];
  const fetch = async (url, init = {}) => {
    const headers = new Headers(init.headers ?? {});
    const call = {
      url: String(url),
      method: String(init.method ?? 'GET').toUpperCase(),
      keepalive: Boolean(init.keepalive),
      contentType: (headers.get('content-type') ?? '').toLowerCase(),
      contentEncoding: (headers.get('content-encoding') ?? '').toLowerCase(),
      expectedVersion: headers.get('x-expected-version'),
      writeId: headers.get('x-client-write-id'),
      stateHash: headers.get('x-state-hash'),
      body: init.body,
    };
    calls.push(call);
    return await handler(call, calls.length);
  };
  browserGlobals(t, { window: win, document: doc, fetch });

  const sync = new SaveSyncManager();
  sync.setEnabled(true);
  const perfs = [];
  const anomalies = [];
  sync.setSyncTelemetryHandlers({
    onPerf: (s) => perfs.push(s),
    onAnomaly: (a) => anomalies.push(a),
  });

  const base = createFreshSave(0, '夸克测试员', 'M', '0001 源深镇', 'huoxintu', '10000545');
  const baseHash = computeStateHashHex(base);
  sync.setSlotVersion(0, 1);
  sync.markCloudLoaded(base, 1, baseHash);

  let step = 1;
  const nextSave = (pearlsDelta = 10, extra = {}) => {
    step += 1;
    return {
      ...structuredClone(base),
      pearls: base.pearls + pearlsDelta * step,
      flags: { ...base.flags, tutorialStep: 1 },
      stats: { ...base.stats, battlesWon: step - 1 },
      updatedAt: new Date(Date.UTC(2027, 0, 1, 8, 0, step)).toISOString(),
      ...extra,
    };
  };

  t.after(() => {
    sync.reset();
  });

  return {
    sync,
    base,
    nextSave,
    calls,
    perfs,
    anomalies,
    win,
    doc,
    getLsWrites: () => lsWrites,
    tick: async (ms) => {
      t.mock.timers.tick(ms);
      await settle();
    },
  };
}

test('normal browser keeps PATCH /api/save/:slot with zero extra requests and zero anomalies', async (t) => {
  let version = 1;
  const { sync, nextSave, calls, perfs, anomalies } = makeEnv(t, async (call) => {
    assert.equal(call.method, 'PATCH');
    assert.equal(call.url, '/api/save/0');
    assert.equal(call.contentType, CONTENT_TYPE_DELTA_BIN);
    version += 1;
    return Response.json({
      ok: true,
      slotIndex: 0,
      version,
      updatedAt: new Date().toISOString(),
      stateHash: computeStateHashHex(s1),
    });
  });

  const s1 = nextSave(15);
  assert.equal(await sync.flushSaveNow(s1), true);
  assert.equal(calls.length, 1);
  assert.equal(sync.getWriteTransportMode(), 'patch');
  assert.equal(sync.getSnapshot().status, 'synced');
  assert.equal(sync.getSnapshot().versions[0], 2);
  assert.equal(perfs.length, 1);
  assert.equal(perfs[0].mode, 'delta');
  assert.equal(perfs[0].transport, 'patch');
  assert.equal(anomalies.length, 0);
});

test('Counterexample 1: gateway 166B HTML 400 on PATCH falls back to PUT, remembers PUT in-session, and emits 603', async (t) => {
  let version = 1;
  let latestSave;
  const { sync, nextSave, calls, perfs, anomalies, getLsWrites } = makeEnv(t, async (call) => {
    if (call.method === 'PATCH') {
      return makeNginx400Response();
    }
    assert.equal(call.method, 'PUT');
    assert.equal(call.url, '/api/save/0');
    assert.equal(call.contentType, CONTENT_TYPE_SNAPSHOT_BIN);
    version += 1;
    return Response.json({
      ok: true,
      slotIndex: 0,
      version,
      updatedAt: new Date().toISOString(),
      stateHash: computeStateHashHex(latestSave),
    });
  });

  // Save #1: PATCH 400 (nginx HTML) -> in-place fallback PUT 200
  latestSave = nextSave(20);
  assert.equal(await sync.flushSaveNow(latestSave), true);
  assert.deepEqual(
    calls.map((c) => [c.method, c.url]),
    [
      ['PATCH', '/api/save/0'],
      ['PUT', '/api/save/0'],
    ],
  );
  assert.equal(sync.getSnapshot().status, 'synced');
  assert.equal(sync.getSnapshot().versions[0], 2);
  assert.equal(sync.getWriteTransportMode(), 'put');
  assert.equal(getLsWrites(), 0, 'Session transport memory must NEVER write to localStorage');

  // Verify 603 downgrade anomaly + 506 perf
  assert.equal(anomalies.length, 1);
  assert.equal(anomalies[0].kind, SAVE_SYNC_ANOMALY_KIND.TRANSPORT_FALLBACK);
  assert.equal(anomalies[0].httpStatus, 400);
  assert.equal(anomalies[0].fromChannel, 'patch');
  assert.equal(anomalies[0].toChannel, 'put');
  assert.equal(anomalies[0].reason, 'patch_gateway_400_fallback');
  assert.equal(perfs.length, 1);
  assert.equal(perfs[0].mode, 'snapshot');
  assert.equal(perfs[0].transport, 'put');
  assert.equal(perfs[0].fallbackReason, 'patch_gateway_400_fallback');

  // Save #2 + reconnect: directly uses PUT without ever hitting PATCH 400 again
  latestSave = nextSave(35);
  assert.equal(await sync.flushSaveNow(latestSave), true);
  assert.deepEqual(
    calls.map((c) => [c.method, c.url]),
    [
      ['PATCH', '/api/save/0'],
      ['PUT', '/api/save/0'],
      ['PUT', '/api/save/0'],
    ],
  );
  assert.equal(sync.getSnapshot().versions[0], 3);
  assert.equal(anomalies.length, 1, 'No additional downgrade anomalies once sticky PUT is active');
});

test('Counterexample 2: worst Quark gateway blocks PATCH and PUT with 166B HTML 400 -> POST /api/save/0/sync succeeds, keepalive & backup use POST', async (t) => {
  let version = 1;
  let latestSave;
  const { sync, nextSave, calls, perfs, anomalies, getLsWrites } = makeEnv(t, async (call) => {
    if (call.method === 'PATCH' || call.method === 'PUT') {
      return makeNginx400Response();
    }
    assert.equal(call.method, 'POST');
    assert.equal(call.url, '/api/save/0/sync');
    assert.equal(call.contentType, CONTENT_TYPE_SNAPSHOT_BIN);
    version += 1;
    return Response.json({
      ok: true,
      slotIndex: 0,
      version,
      updatedAt: new Date().toISOString(),
      stateHash: computeStateHashHex(latestSave),
    });
  });

  // Save #1: PATCH 400 -> PUT 400 -> POST /api/save/0/sync 200 in ONE flush, never enters offline
  const statuses = [];
  const offSub = sync.subscribe((snap) => statuses.push(snap.status));
  latestSave = nextSave(25);
  assert.equal(await sync.flushSaveNow(latestSave), true);
  offSub();

  assert.deepEqual(
    calls.map((c) => [c.method, c.url]),
    [
      ['PATCH', '/api/save/0'],
      ['PUT', '/api/save/0'],
      ['POST', '/api/save/0/sync'],
    ],
  );
  assert.equal(statuses.includes('offline'), false, 'Must NEVER flash offline when POST fallback succeeds');
  assert.equal(sync.getSnapshot().status, 'synced');
  assert.equal(sync.getSnapshot().versions[0], 2);
  assert.equal(sync.getWriteTransportMode(), 'post');
  assert.equal(getLsWrites(), 0);

  // Two structured 603 downgrade anomalies: patch->put and put->post
  assert.equal(anomalies.length, 2);
  assert.deepEqual(
    anomalies.map((a) => [a.kind, a.httpStatus, a.fromChannel, a.toChannel]),
    [
      [SAVE_SYNC_ANOMALY_KIND.TRANSPORT_FALLBACK, 400, 'patch', 'put'],
      [SAVE_SYNC_ANOMALY_KIND.TRANSPORT_FALLBACK, 400, 'put', 'post'],
    ],
  );
  assert.equal(perfs.at(-1).transport, 'post');
  assert.equal(perfs.at(-1).fallbackReason, 'patch_put_gateway_400_post_fallback');

  // Save #2: goes straight to POST /api/save/0/sync (zero PATCH / PUT)
  latestSave = nextSave(40);
  assert.equal(await sync.flushSaveNow(latestSave), true);
  assert.deepEqual(calls.at(-1).method, 'POST');
  assert.deepEqual(calls.at(-1).url, '/api/save/0/sync');
  assert.equal(calls.length, 4);
  assert.equal(sync.getSnapshot().versions[0], 3);

  // Save #3: pagehide / unload keepalive goes straight to POST /api/save/0/sync with keepalive: true
  latestSave = nextSave(55);
  assert.equal(sync.flushOnUnload(latestSave), true, 'Unload keepalive must dispatch synchronously over POST');
  await settle();
  assert.equal(calls.length, 5);
  assert.equal(calls.at(-1).method, 'POST');
  assert.equal(calls.at(-1).url, '/api/save/0/sync');
  assert.equal(calls.at(-1).keepalive, true);
  assert.equal(sync.getSnapshot().versions[0], 4);
});

test('Counterexample 2b: in-flight foreground save during unload dispatches idempotent keepalive backup via POST when downgraded', async (t) => {
  let version = 1;
  let latestSave;
  const fgStarted = Promise.withResolvers();
  const hold = Promise.withResolvers();
  let holdNextPost = false;

  const { sync, nextSave, calls } = makeEnv(t, async (call) => {
    if (call.method === 'PATCH' || call.method === 'PUT') {
      return makeNginx400Response();
    }
    if (holdNextPost && !call.keepalive) {
      fgStarted.resolve();
      await hold.promise;
    }
    version += 1;
    return Response.json({
      ok: true,
      slotIndex: 0,
      version,
      updatedAt: new Date().toISOString(),
      stateHash: computeStateHashHex(latestSave),
    });
  });

  // Establish sticky POST mode first
  latestSave = nextSave(10);
  assert.equal(await sync.flushSaveNow(latestSave), true);
  assert.equal(sync.getWriteTransportMode(), 'post');
  calls.length = 0;

  // Start a foreground POST write, wait until it is actually in flight, then trigger flushOnUnload
  holdNextPost = true;
  latestSave = nextSave(20);
  const fgPromise = sync.flushSaveNow(latestSave);
  await fgStarted.promise;
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].keepalive, false);

  const carried = sync.flushOnUnload(latestSave);
  assert.equal(carried, true, 'Idempotent keepalive backup must dispatch via POST /api/save/0/sync');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].method, 'POST');
  assert.equal(calls[1].url, '/api/save/0/sync');
  assert.equal(calls[1].keepalive, true);
  assert.equal(calls[1].writeId, calls[0].writeId, 'Backup must reuse exact same X-Client-Write-Id');

  hold.resolve();
  assert.equal(await fgPromise, true);
});

test('Counterexample 2c: proxy blocking binary Content-Type on POST falls back cleanly to JSON POST', async (t) => {
  let version = 1;
  const { sync, nextSave, calls, anomalies } = makeEnv(t, async (call) => {
    if (call.method === 'PATCH' || call.method === 'PUT') {
      return makeNginx400Response();
    }
    if (call.contentType === CONTENT_TYPE_SNAPSHOT_BIN) {
      return makeNginx400Response();
    }
    assert.equal(call.method, 'POST');
    assert.equal(call.url, '/api/save/0/sync');
    assert.ok(call.contentType.includes('application/json'));
    version += 1;
    return Response.json({
      ok: true,
      slotIndex: 0,
      version,
      updatedAt: new Date().toISOString(),
    });
  });

  const s1 = nextSave(10);
  assert.equal(await sync.flushSaveNow(s1), true);
  assert.equal(sync.getWriteTransportMode(), 'post');
  assert.equal(sync.getSnapshot().versions[0], 2);
  assert.equal(calls.length, 4);
  assert.equal(calls[3].method, 'POST');
  assert.ok(calls[3].contentType.includes('application/json'));
  assert.ok(
    anomalies.some((a) => a.fromChannel === 'post_bin' && a.toChannel === 'post_json'),
    'Must record binary->JSON POST fallback anomaly',
  );

  // Next save skips binary PATCH/PUT/POST and sends JSON POST directly
  const s2 = nextSave(20);
  assert.equal(await sync.flushSaveNow(s2), true);
  assert.equal(calls.length, 5);
  assert.equal(calls[4].method, 'POST');
  assert.equal(calls[4].url, '/api/save/0/sync');
  assert.ok(calls[4].contentType.includes('application/json'));
});

test('Counterexample 3: 409 conflict, 401/403 auth, and structured server business JSON 400 NEVER trigger transport downgrade', async (t) => {
  await t.test('3a. Server business JSON 400 on PATCH', async (st) => {
    const { sync, nextSave, calls, anomalies } = makeEnv(st, async () =>
      Response.json(
        { error: 'INVALID_SAVE', message: '存档字段格式不合法' },
        { status: 400 },
      ),
    );
    assert.equal(await sync.flushSaveNow(nextSave(10)), false);
    assert.equal(calls.length, 1, 'Business JSON 400 must NOT retry via PUT/POST');
    assert.equal(calls[0].method, 'PATCH');
    assert.equal(sync.getWriteTransportMode(), 'patch');
    assert.equal(sync.getSnapshot().status, 'offline');
    assert.equal(sync.getSnapshot().lastError, '存档字段格式不合法');
    assert.equal(anomalies.length, 1);
    assert.equal(anomalies[0].kind, SAVE_SYNC_ANOMALY_KIND.WRITE_FAILED);
    assert.equal(anomalies[0].errorCode, 'INVALID_SAVE');
  });

  await t.test('3b. 409 VERSION_CONFLICT on PATCH', async (st) => {
    const { sync, base, nextSave, calls, anomalies } = makeEnv(st, async () =>
      Response.json(
        {
          error: 'VERSION_CONFLICT',
          serverVersion: 5,
          updatedAt: new Date().toISOString(),
          save: base,
        },
        { status: 409 },
      ),
    );
    assert.equal(await sync.flushSaveNow(nextSave(10)), false);
    assert.equal(calls.length, 1, '409 conflict must NOT downgrade transport');
    assert.equal(sync.getSnapshot().status, 'conflict');
    assert.equal(sync.getWriteTransportMode(), 'patch');
    assert.equal(anomalies.length, 0, '409 conflict is not a transport failure anomaly');
  });

  await t.test('3c. 401 UNAUTHORIZED on PATCH', async (st) => {
    let unauthorizedCount = 0;
    const { sync, nextSave, calls, anomalies } = makeEnv(st, async () =>
      Response.json({ error: 'UNAUTHORIZED', message: '请先登录账号' }, { status: 401 }),
    );
    sync.setUnauthorizedHandler(() => {
      unauthorizedCount += 1;
    });
    assert.equal(await sync.flushSaveNow(nextSave(10)), false);
    assert.equal(calls.length, 1, '401 must NOT downgrade transport');
    assert.equal(unauthorizedCount, 1);
    assert.equal(sync.getWriteTransportMode(), 'patch');
    assert.equal(anomalies.length, 0);
  });

  await t.test('3d. 403 FORBIDDEN on PATCH (even HTML 403)', async (st) => {
    const { sync, nextSave, calls, anomalies } = makeEnv(st, async () =>
      new Response('<html>403 Forbidden</html>', {
        status: 403,
        headers: { 'Content-Type': 'text/html' },
      }),
    );
    assert.equal(await sync.flushSaveNow(nextSave(10)), false);
    assert.equal(calls.length, 1, '403 must NEVER downgrade transport');
    assert.equal(sync.getWriteTransportMode(), 'patch');
    assert.equal(sync.getSnapshot().status, 'offline');
    assert.equal(anomalies.length, 1);
    assert.equal(anomalies[0].kind, SAVE_SYNC_ANOMALY_KIND.WRITE_FAILED);
    assert.equal(anomalies[0].httpStatus, 403);
  });

  await t.test('3e. Direct isGatewayNonBusiness400 predicate contract', () => {
    assert.equal(
      isGatewayNonBusiness400(new ApiError({ status: 400, code: 'HTTP_ERROR', message: 'bad', hasServerErrorCode: false })),
      true,
    );
    assert.equal(
      isGatewayNonBusiness400(new ApiError({ status: 400, code: 'INVALID_SAVE', message: 'bad', hasServerErrorCode: true })),
      false,
    );
    assert.equal(
      isGatewayNonBusiness400(new ApiError({ status: 409, code: 'VERSION_CONFLICT', message: 'conflict', hasServerErrorCode: true })),
      false,
    );
    assert.equal(
      isGatewayNonBusiness400(new ApiError({ status: 401, code: 'UNAUTHORIZED', message: 'auth', hasServerErrorCode: false })),
      false,
    );
    assert.equal(
      isGatewayNonBusiness400(new ApiError({ status: 403, code: 'HTTP_ERROR', message: 'forbidden', hasServerErrorCode: false })),
      false,
    );
  });
});

test('Counterexample 4: all channels fail -> controlled offline, zero auto-retry loop, throttled 603 telemetry, manual reconnect recovers', async (t) => {
  let blockPost = true;
  let version = 1;
  let latestSave;

  const { sync, nextSave, calls, anomalies, tick } = makeEnv(t, async (call) => {
    if (call.method === 'PATCH' || call.method === 'PUT') {
      return makeNginx400Response();
    }
    if (blockPost) {
      return makeNginx400Response();
    }
    version += 1;
    return Response.json({
      ok: true,
      slotIndex: 0,
      version,
      updatedAt: new Date().toISOString(),
      stateHash: computeStateHashHex(latestSave),
    });
  });

  const waitForStatus = (target) =>
    new Promise((resolve) => {
      const off = sync.subscribe((snap) => {
        if (snap.status === target) {
          off();
          resolve();
        }
      });
    });

  latestSave = nextSave(10);
  assert.equal(await sync.flushSaveNow(latestSave), false);
  const callsAfterFirstFail = calls.length;
  assert.ok(callsAfterFirstFail <= 4, `Bounded attempts expected, got ${callsAfterFirstFail}`);
  assert.equal(sync.getSnapshot().status, 'offline');
  assert.equal(sync.getWriteTransportMode(), 'patch', 'Must not lock a broken channel before any channel succeeds');

  const failAnomaliesBefore = anomalies.filter((a) => a.kind === SAVE_SYNC_ANOMALY_KIND.WRITE_FAILED);
  assert.equal(failAnomaliesBefore.length, 1);
  assert.equal(failAnomaliesBefore[0].httpStatus, 400);

  // Ticking timers 120s must NOT trigger infinite retry loop on 400
  await tick(120_000);
  assert.equal(calls.length, callsAfterFirstFail, 'Non-transient 400 must NEVER spin automatic retry loops');

  // Repeated manual clicks within 60s window throttle failure 603 telemetry
  const failCountAtStart = anomalies.filter((a) => a.kind === SAVE_SYNC_ANOMALY_KIND.WRITE_FAILED).length;
  assert.equal(await sync.flushSaveNow(latestSave), false);
  assert.equal(await sync.flushSaveNow(latestSave), false);
  const failCountAfterBurst = anomalies.filter((a) => a.kind === SAVE_SYNC_ANOMALY_KIND.WRITE_FAILED).length;
  assert.equal(
    failCountAfterBurst,
    failCountAtStart + 1,
    'After 120s cooldown 1 failure anomaly fires, then immediate repeat is throttled within 60s',
  );

  // Once gateway unblocks POST, manual reconnect (retryNow) immediately recovers and syncs!
  blockPost = false;
  const syncedDone = waitForStatus('synced');
  sync.retryNow();
  await syncedDone;
  assert.equal(sync.getSnapshot().status, 'synced');
  assert.equal(sync.getSnapshot().versions[0], 2);
  assert.equal(sync.getWriteTransportMode(), 'post');
});

test('continuous network outage retries throttle 603 write-failure anomalies to window & session cap', async (t) => {
  const { sync, nextSave, anomalies, tick } = makeEnv(t, async () => {
    throw new TypeError('Failed to fetch');
  });

  // Ensure valid binary snapshot size check doesn't fail
  const s = nextSave(10);
  assert.ok(encodeSnapshot(s).frame.byteLength > 0);
  assert.equal(await sync.flushSaveNow(s), false);
  assert.equal(sync.getSnapshot().status, 'offline');

  const writeFails = () => anomalies.filter((a) => a.kind === SAVE_SYNC_ANOMALY_KIND.WRITE_FAILED);
  assert.equal(writeFails().length, 1);
  assert.equal(writeFails()[0].httpStatus, 0);
  assert.equal(writeFails()[0].errorCode, 'NETWORK_ERROR');

  // Tick 30s (within 60s throttle window): retries occur (2s, 4s, 8s, 16s) but NO duplicate 603 emitted
  await tick(30_000);
  assert.equal(writeFails().length, 1, 'Retries within 60s throttle window must not spam spool');

  // Tick across many minutes -> strictly bounded by SAVE_SYNC_ANOMALY_SESSION_CAP
  for (let i = 0; i < 20; i += 1) {
    await tick(SAVE_SYNC_ANOMALY_THROTTLE_MS + 1000);
  }
  assert.equal(
    writeFails().length,
    SAVE_SYNC_ANOMALY_SESSION_CAP,
    'Continuous offline must cap total failure anomalies per session',
  );
});

test('page-unload keepalive NETWORK_ERROR abort does not emit false-positive 603 alert, while keepalive HTTP 500 does', async (t) => {
  await t.test('keepalive network abort (status 0) is suppressed', async (st) => {
    const { sync, nextSave, anomalies } = makeEnv(st, async () => {
      throw new TypeError('Failed to fetch');
    });
    assert.equal(await sync.flushSave(nextSave(10), { keepalive: true }), false);
    assert.equal(
      anomalies.filter((a) => a.kind === SAVE_SYNC_ANOMALY_KIND.WRITE_FAILED).length,
      0,
      'Unloading page keepalive network abort must not fire false P0 603 alert',
    );
  });

  await t.test('keepalive HTTP 500 still emits 603 write-failure anomaly', async (st) => {
    const { sync, nextSave, anomalies } = makeEnv(st, async () =>
      Response.json({ error: 'INTERNAL_ERROR', message: 'boom' }, { status: 500 }),
    );
    assert.equal(await sync.flushSave(nextSave(10), { keepalive: true }), false);
    const fails = anomalies.filter((a) => a.kind === SAVE_SYNC_ANOMALY_KIND.WRITE_FAILED);
    assert.equal(fails.length, 1);
    assert.equal(fails[0].httpStatus, 500);
  });

  await t.test('visible-tab beforeunload abort suppresses NETWORK_ERROR 603, and pageshow re-enables reporting', async (st) => {
    const hold = Promise.withResolvers();
    let holdFirst = true;
    const { sync, nextSave, anomalies, win, doc } = makeEnv(st, async () => {
      if (holdFirst) {
        holdFirst = false;
        await hold.promise;
      }
      throw new TypeError('Failed to fetch');
    });
    assert.equal(doc.visibilityState, 'visible');
    const latest = nextSave(12);
    const detach = sync.attachLifecycleFlush(() => latest, () => true);
    try {
      const pending = sync.flushSaveNow(latest);
      // Visible tab F5 reload fires beforeunload while foreground fetch is in flight
      win.dispatch('beforeunload');
      hold.resolve();
      assert.equal(await pending, false);
      assert.equal(
        anomalies.filter((a) => a.kind === SAVE_SYNC_ANOMALY_KIND.WRITE_FAILED).length,
        0,
        'Visible-tab beforeunload network abort must NOT emit 603',
      );

      // Once pageshow fires (e.g. bfcache restore / stay on page), real foreground NETWORK_ERROR reports normally
      win.dispatch('pageshow');
      assert.equal(await sync.flushSaveNow(nextSave(14)), false);
      const fails = anomalies.filter((a) => a.kind === SAVE_SYNC_ANOMALY_KIND.WRITE_FAILED);
      assert.equal(fails.length, 1);
      assert.equal(fails[0].httpStatus, 0);
    } finally {
      detach();
    }
  });
});

test('Blocker 1: kind=4 TRANSPORT_FALLBACK obeys per-session cap even under prolonged outage + repeated manual retries', async (t) => {
  const { sync, nextSave, anomalies, tick } = makeEnv(t, async () => makeNginx400Response());
  const slot = nextSave(10);

  for (let i = 0; i < 10; i += 1) {
    assert.equal(await sync.flushSaveNow(slot), false);
    await tick(SAVE_SYNC_ANOMALY_THROTTLE_MS + 1000);
  }

  const fallbackAnomalies = anomalies.filter(
    (a) => a.kind === SAVE_SYNC_ANOMALY_KIND.TRANSPORT_FALLBACK,
  );
  assert.equal(
    fallbackAnomalies.length,
    SAVE_SYNC_FALLBACK_ANOMALY_SESSION_CAP,
    `kind=4 anomalies must be strictly capped at ${SAVE_SYNC_FALLBACK_ANOMALY_SESSION_CAP} per session`,
  );
});

test('Medium 3: manual reconnect (retryNow + /api/health -> markOnlineRecovered) sends strictly 1 round (4 requests), not 2 rounds (8 requests)', async (t) => {
  const waitNextOfflineEmit = (sync) =>
    new Promise((resolve) => {
      let initial = true;
      let off = () => {};
      off = sync.subscribe((snap) => {
        if (initial) {
          initial = false;
          return;
        }
        if (snap.status === 'offline') {
          off();
          resolve();
        }
      });
    });

  await t.test('concurrent in-flight retryNow deduplicates follow-up markOnlineRecovered/retryNow', async (st) => {
    const firstAttemptStarted = Promise.withResolvers();
    const firstAttemptGate = Promise.withResolvers();
    let gateUsed = false;
    const { sync, nextSave, calls } = makeEnv(st, async () => {
      if (gateUsed) {
        gateUsed = false;
        firstAttemptStarted.resolve();
        await firstAttemptGate.promise;
      }
      return makeNginx400Response();
    });

    const slot = nextSave(10);
    assert.equal(await sync.flushSaveNow(slot), false);
    assert.equal(sync.getSnapshot().status, 'offline');
    calls.length = 0;

    // Simulate clicking "立即重新连接": retryNow() starts round 1, then while request #1 is in flight,
    // both /api/health 200 (markOnlineRecovered) and a duplicate retryNow() fire.
    gateUsed = true;
    const roundDone = waitNextOfflineEmit(sync);
    sync.retryNow();
    await firstAttemptStarted.promise;
    sync.markOnlineRecovered();
    sync.retryNow();
    firstAttemptGate.resolve();
    await roundDone;
    await settle();

    assert.equal(
      calls.length,
      4,
      `Expected exactly 1 round (4 requests: PATCH/PUT/POST-bin/POST-json), got ${calls.length}`,
    );
  });

  await t.test('concurrent in-flight retryNow also deduplicates markOnlineRecovered after transient 503 failure', async (st) => {
    const firstAttemptStarted = Promise.withResolvers();
    const firstAttemptGate = Promise.withResolvers();
    let gateUsed = false;
    const { sync, nextSave, calls } = makeEnv(st, async () => {
      if (gateUsed) {
        gateUsed = false;
        firstAttemptStarted.resolve();
        await firstAttemptGate.promise;
      }
      return Response.json({ error: 'SERVICE_UNAVAILABLE', message: 'busy' }, { status: 503 });
    });

    const slot = nextSave(10);
    assert.equal(await sync.flushSaveNow(slot), false);
    assert.equal(sync.getSnapshot().status, 'offline');
    calls.length = 0;

    gateUsed = true;
    const roundDone = waitNextOfflineEmit(sync);
    sync.retryNow();
    await firstAttemptStarted.promise;
    sync.markOnlineRecovered();
    sync.retryNow();
    firstAttemptGate.resolve();
    await roundDone;
    await settle();

    assert.equal(calls.length, 1, `Expected strictly 1 transient retry request, got ${calls.length}`);
  });

  await t.test('fast 400 completion before /api/health 200 does not trigger a duplicate 2nd round', async (st) => {
    let unblockPost = false;
    let version = 1;
    let slot;
    const { sync, nextSave, calls, tick } = makeEnv(st, async (call) => {
      if (unblockPost && call.method === 'POST') {
        version += 1;
        return Response.json({
          ok: true,
          slotIndex: 0,
          version,
          updatedAt: new Date().toISOString(),
          stateHash: computeStateHashHex(slot),
        });
      }
      return makeNginx400Response();
    });

    slot = nextSave(10);
    assert.equal(await sync.flushSaveNow(slot), false);
    calls.length = 0;

    // Click #1: retryNow() finishes fast (4 requests, all 400), then /api/health 200 fires markOnlineRecovered()
    const roundDone = waitNextOfflineEmit(sync);
    sync.retryNow();
    await roundDone;
    await settle();
    assert.equal(calls.length, 4);

    sync.markOnlineRecovered();
    await tick(100);
    await settle();
    assert.equal(calls.length, 4, 'markOnlineRecovered after fast non-transient 400 must not fire a 2nd round');

    // Subsequent explicit user click once POST recovers MUST still retry and succeed
    unblockPost = true;
    const synced = new Promise((resolve) => {
      const off = sync.subscribe((snap) => {
        if (snap.status === 'synced') {
          off();
          resolve();
        }
      });
    });
    sync.retryNow();
    await synced;
    assert.equal(sync.getSnapshot().status, 'synced');
    assert.equal(sync.getWriteTransportMode(), 'post');
  });
});

test('Regression: retryNow() invoked synchronously or in a microtask from offline subscribe callback is never swallowed and stays strictly serial', async (t) => {
  await t.test('synchronous retryNow() inside subscribe(offline) callback succeeds with zero concurrent overlap', async (st) => {
    let failNext = true;
    let activeFetches = 0;
    let maxConcurrent = 0;
    let version = 1;
    let slot;
    const { sync, nextSave, calls } = makeEnv(st, async () => {
      activeFetches += 1;
      maxConcurrent = Math.max(maxConcurrent, activeFetches);
      try {
        if (failNext) {
          failNext = false;
          throw new TypeError('Failed to fetch');
        }
        version += 1;
        return Response.json({
          ok: true,
          slotIndex: 0,
          version,
          updatedAt: new Date().toISOString(),
          stateHash: computeStateHashHex(slot),
        });
      } finally {
        activeFetches -= 1;
      }
    });

    slot = nextSave(25);
    let retried = false;
    const off = sync.subscribe((snap) => {
      if (snap.status === 'offline' && !retried) {
        retried = true;
        // Synchronous call inside emit(), before outer run() finally clears inFlight
        sync.retryNow();
        // Immediate duplicate call while queued behind settling inFlight must also dedupe
        sync.retryNow();
      }
    });
    try {
      const ok = await sync.confirmCheckpoint(slot, (s) => s.pearls === slot.pearls);
      assert.equal(ok, true, 'confirmCheckpoint must settle true when sync subscriber calls retryNow()');
    } finally {
      off();
    }
    assert.equal(sync.getSnapshot().status, 'synced');
    assert.equal(maxConcurrent, 1, 'Retry must serialize behind settling inFlight with zero concurrent overlap');
    assert.equal(calls.length, 2, `Expected 1 failed attempt + 1 serial retry, got ${calls.length}`);
  });

  await t.test('microtask retryNow() after awaiting offline promise (verify-slot-credits pattern) succeeds serially', async (st) => {
    let failNext = true;
    let activeFetches = 0;
    let maxConcurrent = 0;
    let version = 1;
    let slot;
    const { sync, nextSave, calls } = makeEnv(st, async () => {
      activeFetches += 1;
      maxConcurrent = Math.max(maxConcurrent, activeFetches);
      try {
        if (failNext) {
          failNext = false;
          throw new TypeError('test connection lost');
        }
        version += 1;
        return Response.json({
          ok: true,
          slotIndex: 0,
          version,
          updatedAt: new Date().toISOString(),
          stateHash: computeStateHashHex(slot),
        });
      } finally {
        activeFetches -= 1;
      }
    });

    slot = nextSave(30);
    const offline = Promise.withResolvers();
    const off = sync.subscribe((snap) => {
      if (snap.status === 'offline') offline.resolve();
    });
    const confirmed = sync.confirmCheckpoint(slot, (s) => s.pearls === slot.pearls);
    await offline.promise;
    off();
    // Exact microtask window before outer run() finally clears this.inFlight
    sync.retryNow();
    sync.markOnlineRecovered();
    assert.equal(await confirmed, true, 'Microtask retryNow() must not be swallowed during inFlight settlement');
    assert.equal(sync.getSnapshot().status, 'synced');
    assert.equal(maxConcurrent, 1, 'Microtask retry must serialize behind settling inFlight');
    assert.equal(calls.length, 2, `Expected 1 failed attempt + 1 serial retry, got ${calls.length}`);
  });

  await t.test('duplicate retryNow() during settling window when retry also fails 400 sends strictly 1 round (4 requests)', async (st) => {
    const { sync, nextSave, calls } = makeEnv(st, async () => makeNginx400Response());
    const slot = nextSave(15);

    const offline = Promise.withResolvers();
    let initial = true;
    const off = sync.subscribe((snap) => {
      if (initial) {
        initial = false;
        return;
      }
      if (snap.status === 'offline') offline.resolve();
    });
    const first = sync.flushSaveNow(slot);
    await offline.promise;
    off();
    assert.equal(calls.length, 4);
    calls.length = 0;

    // Duplicate retryNow() in the exact microtask before first run() finally executes
    const secondOffline = new Promise((resolve) => {
      let skipInit = true;
      let unsub = () => {};
      unsub = sync.subscribe((snap) => {
        if (skipInit) {
          skipInit = false;
          return;
        }
        if (snap.status === 'offline') {
          unsub();
          resolve();
        }
      });
    });
    sync.retryNow();
    sync.retryNow();
    sync.markOnlineRecovered();
    await first;
    await secondOffline;
    await settle();

    assert.equal(
      calls.length,
      4,
      `Expected strictly 1 retry round (4 requests) despite duplicate calls during settlement, got ${calls.length}`,
    );
  });
});

test('Regression R2: bumpSyncEpoch clears queuedRetryTarget across setAccountId / freeze / 412 / 401 and oversized keepalive deduplicates retryNow', async (t) => {
  const waitNextSyncedEmit = (sync) =>
    new Promise((resolve) => {
      let initial = true;
      let off = () => {};
      off = sync.subscribe((snap) => {
        if (initial) {
          initial = false;
          return;
        }
        if (snap.status === 'synced') {
          off();
          resolve();
        }
      });
    });

  await t.test('setAccountId() while retryNow is queued clears queuedRetryTarget so follow-up retryNow succeeds without reset()', async (st) => {
    const firstStarted = Promise.withResolvers();
    const firstGate = Promise.withResolvers();
    let holdFirst = true;
    let version = 1;
    let slot;
    const { sync, nextSave, calls } = makeEnv(st, async () => {
      if (holdFirst) {
        holdFirst = false;
        firstStarted.resolve();
        await firstGate.promise;
        throw new TypeError('stale network abort');
      }
      version += 1;
      return Response.json({
        ok: true,
        slotIndex: 0,
        version,
        updatedAt: new Date().toISOString(),
        stateHash: computeStateHashHex(slot),
      });
    });

    slot = nextSave(10);
    // Start a small keepalive write so inFlightKeepalive=true and retryNow() populates queuedRetryTarget=slot
    const kp = sync.flushSave(slot, { keepalive: true });
    await firstStarted.promise;
    sync.retryNow();

    // Switching account bumps syncEpoch without calling reset(); queuedRetryTarget must NOT leak
    sync.setAccountId(9001);
    firstGate.resolve();
    await kp;
    await settle();

    calls.length = 0;
    sync.scheduleSave(slot);
    const synced = waitNextSyncedEmit(sync);
    sync.retryNow();
    await synced;
    assert.equal(calls.length, 1, 'Legitimate retryNow() after setAccountId() must not be swallowed by stale queuedRetryTarget');
    assert.equal(sync.getSnapshot().status, 'synced');
  });

  await t.test('freeze()/unfreeze() while retryNow is queued clears queuedRetryTarget so follow-up retryNow succeeds without reset()', async (st) => {
    const firstStarted = Promise.withResolvers();
    const firstGate = Promise.withResolvers();
    let holdFirst = true;
    let version = 1;
    let slot;
    const { sync, nextSave, calls } = makeEnv(st, async () => {
      if (holdFirst) {
        holdFirst = false;
        firstStarted.resolve();
        await firstGate.promise;
        throw new TypeError('frozen abort');
      }
      version += 1;
      return Response.json({
        ok: true,
        slotIndex: 0,
        version,
        updatedAt: new Date().toISOString(),
        stateHash: computeStateHashHex(slot),
      });
    });

    slot = nextSave(12);
    const kp = sync.flushSave(slot, { keepalive: true });
    await firstStarted.promise;
    sync.retryNow();

    sync.freeze('TEMP_FREEZE');
    firstGate.resolve();
    await kp;
    await settle();

    sync.unfreeze();
    calls.length = 0;
    sync.scheduleSave(slot);
    const synced = waitNextSyncedEmit(sync);
    sync.retryNow();
    await synced;
    assert.equal(calls.length, 1, 'Legitimate retryNow() after freeze()+unfreeze() must not be swallowed');
    assert.equal(sync.getSnapshot().status, 'synced');
  });

  await t.test('412 SLOT_RETIRED (handleRetiredSlot -> freeze) clears inFlightRequestActive and queuedRetryTarget', async (st) => {
    const firstStarted = Promise.withResolvers();
    const firstGate = Promise.withResolvers();
    let holdFirst = true;
    const { sync, nextSave } = makeEnv(st, async () => {
      if (holdFirst) {
        holdFirst = false;
        firstStarted.resolve();
        await firstGate.promise;
        return Response.json({ error: 'SLOT_RETIRED', message: '该角色已删除' }, { status: 412 });
      }
      return Response.json({ ok: true, slotIndex: 0, version: 2, updatedAt: new Date().toISOString() });
    });

    const slot = nextSave(13);
    const kp = sync.flushSave(slot, { keepalive: true });
    await firstStarted.promise;
    sync.retryNow();

    firstGate.resolve();
    await kp;
    await settle();
    assert.equal(sync.isFrozen(), true);
    assert.equal(sync.getSnapshot().status, 'idle');
  });

  await t.test('401 UNAUTHORIZED (handleUnauthorized) clears queuedRetryTarget so post-reauth retryNow succeeds without reset()', async (st) => {
    const firstStarted = Promise.withResolvers();
    const firstGate = Promise.withResolvers();
    let holdFirst = true;
    let version = 1;
    let slot;
    const { sync, nextSave, calls } = makeEnv(st, async () => {
      if (holdFirst) {
        holdFirst = false;
        firstStarted.resolve();
        await firstGate.promise;
        return Response.json({ error: 'UNAUTHORIZED', message: '登录已过期' }, { status: 401 });
      }
      version += 1;
      return Response.json({
        ok: true,
        slotIndex: 0,
        version,
        updatedAt: new Date().toISOString(),
        stateHash: computeStateHashHex(slot),
      });
    });

    slot = nextSave(14);
    const kp = sync.flushSave(slot, { keepalive: true });
    await firstStarted.promise;
    sync.retryNow();

    firstGate.resolve();
    await kp;
    await settle();
    assert.equal(sync.getSnapshot().status, 'offline');
    assert.equal(sync.getSnapshot().lastError, '登录已过期');

    // Re-authenticate & re-enable without calling reset(), re-submitting the same save reference
    sync.setEnabled(true);
    calls.length = 0;
    sync.scheduleSave(slot);
    const synced = waitNextSyncedEmit(sync);
    sync.retryNow();
    await synced;
    assert.equal(calls.length, 1, 'Legitimate retryNow() after 401 re-enable must not be swallowed');
    assert.equal(sync.getSnapshot().status, 'synced');
  });

  await t.test('oversized (>48KiB) keepalive downgraded to regular write deduplicates concurrent retryNow()', async (st) => {
    const firstStarted = Promise.withResolvers();
    const firstGate = Promise.withResolvers();
    let version = 1;
    let bigSlot;
    const { sync, nextSave, calls } = makeEnv(st, async () => {
      if (calls.length === 1) {
        firstStarted.resolve();
        await firstGate.promise;
      }
      version += 1;
      return Response.json({
        ok: true,
        slotIndex: 0,
        version,
        updatedAt: new Date().toISOString(),
        stateHash: computeStateHashHex(bigSlot),
      });
    });

    // Build an oversized save whose SNJW binary snapshot exceeds the 48 KiB keepalive cap
    bigSlot = nextSave(20, {
      foundEasterEggs: Array.from({ length: 1600 }, (_, i) => `egg_oversized_keepalive_padding_${i}_${'x'.repeat(32)}`),
    });
    // Force full snapshot path (no baseline match) so payload > 48 KiB triggers keepalive->regular downgrade
    sync.markCloudLoaded(nextSave(1), 1, '0000000000000000');
    const encodedSize = encodeSnapshot(bigSlot).frame.byteLength;
    assert.ok(encodedSize > 48 * 1024, `Expected oversized snapshot > 48KiB, got ${encodedSize}B`);

    const unloadPromise = sync.flushSave(bigSlot, { keepalive: true });
    await firstStarted.promise;
    assert.equal(calls.length, 1);
    assert.equal(calls[0].keepalive, false, 'Oversized >48KiB unload write must downgrade to non-keepalive');

    // Concurrent retryNow() while downgraded regular write is in flight must dedupe (zero duplicate requests)
    sync.retryNow();
    sync.retryNow();
    firstGate.resolve();
    assert.equal(await unloadPromise, true);
    await settle();

    assert.equal(calls.length, 1, `Expected strictly 1 request during oversized keepalive downgrade, got ${calls.length}`);
    assert.equal(sync.getSnapshot().status, 'synced');
  });

  await t.test('stale Account A keepalive failure after reset() never clobbers Account B in-flight retryNow deduplication', async (st) => {
    const acctAStarted = Promise.withResolvers();
    const acctAGate = Promise.withResolvers();
    const acctBStarted = Promise.withResolvers();
    const acctBGate = Promise.withResolvers();
    let stage = 'A';
    let bCalls = 0;

    const { sync, nextSave } = makeEnv(st, async () => {
      if (stage === 'A') {
        stage = 'B';
        acctAStarted.resolve();
        await acctAGate.promise;
        throw new TypeError('Account A stale keepalive failed');
      }
      bCalls += 1;
      if (bCalls === 1) {
        acctBStarted.resolve();
        await acctBGate.promise;
      }
      return makeNginx400Response();
    });

    // Account A dispatches a keepalive write
    sync.setAccountId(101);
    const slotA = nextSave(10);
    const kpA = sync.flushSave(slotA, { keepalive: true });
    await acctAStarted.promise;

    // Switch account via reset() -> Account B starts an all-400 foreground write
    sync.reset();
    sync.setEnabled(true);
    sync.setAccountId(202);
    const baseB = createFreshSave(0, '账号B测试员', 'F', '0001 源深镇', 'youyalu', '20000202');
    sync.setSlotVersion(0, 1);
    sync.markCloudLoaded(baseB, 1, computeStateHashHex(baseB));
    const slotB = { ...structuredClone(baseB), pearls: baseB.pearls + 50 };
    const flushB = sync.flushSaveNow(slotB);
    await acctBStarted.promise;

    // Account A's stale keepalive rejects while Account B's request #1 is actively in flight
    acctAGate.resolve();
    await kpA;
    await settle();

    // Account B calls retryNow() while its write is still in flight -> must stay deduplicated (strictly 1 round = 4 requests)
    sync.retryNow();
    sync.retryNow();
    acctBGate.resolve();
    assert.equal(await flushB, false);
    await settle();

    assert.equal(
      bCalls,
      4,
      `Account A stale keepalive must NOT clobber Account B inFlightRequestActive (expected 4 requests, got ${bCalls})`,
    );
  });

  await t.test('external stale-generation 412 SLOT_RETIRED via handleRetiredSlot never clobbers new character in-flight retryNow deduplication', async (st) => {
    const newCharStarted = Promise.withResolvers();
    const newCharGate = Promise.withResolvers();
    let newCharCalls = 0;

    const { sync } = makeEnv(st, async () => {
      newCharCalls += 1;
      if (newCharCalls === 1) {
        newCharStarted.resolve();
        await newCharGate.promise;
      }
      return makeNginx400Response();
    });

    // Load a new character on slot 0 (adoptServerVersion bumps slotGen so stale sentGen=0 belongs to old character)
    const newRoleBase = createFreshSave(0, '新角色测试员', 'M', '0001 源深镇', 'boboxiong', '30000303');
    sync.adoptServerVersion(0, 1, newRoleBase);
    sync.markCloudLoaded(newRoleBase, 1, computeStateHashHex(newRoleBase));
    const newRoleSave = { ...structuredClone(newRoleBase), pearls: newRoleBase.pearls + 77 };

    const flushNew = sync.flushSaveNow(newRoleSave);
    await newCharStarted.promise;

    // External stale-generation 412 SLOT_RETIRED arrives for old character (sentGen=0)
    const retiredErr = new ApiError({ message: '该角色已删除', status: 412, code: 'SLOT_RETIRED' });
    assert.equal(sync.handleRetiredSlot(retiredErr, 0, 0), true);

    // New character's active write must remain protected by inFlightRequestActive (strictly 1 round = 4 requests)
    sync.retryNow();
    sync.retryNow();
    newCharGate.resolve();
    assert.equal(await flushNew, false);
    await settle();

    assert.equal(
      newCharCalls,
      4,
      `Stale-generation handleRetiredSlot(412) must NOT clobber new character inFlightRequestActive (expected 4 requests, got ${newCharCalls})`,
    );
  });
});
