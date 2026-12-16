import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BACKUP, CACHE, CONFIG, EDGE, PREF, SIGNATURE, START, browser, flush, readyAfterEvents, router, storage,
} from './browser.mjs';

const png = './assets/ui/cloud.PNG';
const local = './assets/ui/cloud.webp';
const webpEnv = { VITE_ASSET_LOCAL_WEBP: ' 1 ' };
const webpPrefix = 'data:image/webp;base64,';
const expectedOrigin = {
  initialized: true,
  activeMirrorId: 'origin',
  preferredMirrorId: 'auto',
  losslessWebp: false,
  assetVersion: '',
  rankedOrder: ['origin'],
  mirrors: [{ id: 'origin', label: '直连源', ok: true, rttMs: null, failures: 0, demoted: false }],
};

test('an origin-only build initializes once, without any timers, probes or storage writes', async (t) => {
  const r = await router();
  const b = browser(t);
  const picks = [];
  r.setAssetTelemetryHooks({ onPick: event => picks.push(event) });
  assert.deepEqual(r.getAssetRouterSnapshot(), { ...expectedOrigin, initialized: false });
  assert.equal(r.CDN_BASE, '');
  assert.equal(r.assetUrl(png), png);
  const first = r.initAssetRouter();
  assert.equal(first, r.initAssetRouter());
  assert.deepEqual(await readyAfterEvents(r, first), expectedOrigin);
  assert.deepEqual(b.win.__SNJLW_ASSETS__.snapshot(), expectedOrigin);
  assert.deepEqual(b.win.__SNJLW_ASSETS__.candidates(png), [png]);
  assert.deepEqual(r.getMirrorHealthSummary(), {
    hasHealthyExternal: false, workingCount: 1, totalCount: 1, originOnly: true, activeLabel: '直连源',
  });
  assert.deepEqual(picks, [{
    host: 'origin', mirrorId: 'origin', latencyMs: null, webp: false, reason: 'origin_fallback',
  }]);
  assert.deepEqual(b.delays(), []);
  assert.deepEqual(b.urls(), []);
  assert.deepEqual(b.local.writes, []);
});

test('a non-browser import needs neither Image nor document, even during a forced reprobe', async () => {
  const localOnly = await router(webpEnv);
  assert.deepEqual(await readyAfterEvents(localOnly, localOnly.initAssetRouter()), expectedOrigin);
  const remote = await router({ ...CONFIG, ...webpEnv });
  const result = await readyAfterEvents(remote, remote.initAssetRouter({ waitAll: true }));
  assert.deepEqual(result.rankedOrder, ['origin', 'edge', 'backup']);
  assert.equal(result.preferredMirrorId, 'auto');
  assert.equal(result.losslessWebp, false);
  assert.ok(result.mirrors.every(m => !m.ok && m.rttMs === null));
  assert.deepEqual(remote.getMirrorHealthSummary(), {
    hasHealthyExternal: false, workingCount: 0, totalCount: 3, originOnly: true, activeLabel: '直连源',
  });
  assert.equal(remote.setPreferredMirror('edge').activeMirrorId, 'edge');
  assert.equal(remote.setPreferredMirror('missing').preferredMirrorId, 'auto');
});

test('a browser without an image decoder uses unmodified originals', async (t) => {
  const r = await router(webpEnv);
  browser(t, { images: false });
  assert.deepEqual(await readyAfterEvents(r, r.initAssetRouter()), expectedOrigin);
  assert.deepEqual(r.getAssetCandidates(png), [png]);
});

for (const [scenario, supported] of [
  ['valid', true], ['wrong-width', false], ['wrong-height', false], ['error', false], ['timeout', false],
]) {
  test('WebP detection with ' + scenario + ' response', async (t) => {
    const r = await router(webpEnv);
    const b = browser(t);
    const wait = r.initAssetRouter();
    assert.equal(b.requests.length, 1);
    const probe = b.requests[0];
    assert.ok(probe.attr.startsWith(webpPrefix));
    const bytes = Buffer.from(probe.attr.slice(webpPrefix.length), 'base64');
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
    assert.equal(bytes.toString('ascii', 8, 16), 'WEBPVP8L');
    assert.deepEqual(b.delays(), [180]);
    if (scenario === 'valid') probe.succeed();
    if (scenario === 'wrong-width') probe.succeed(2, 1);
    if (scenario === 'wrong-height') probe.succeed(1, 2);
    if (scenario === 'error') probe.fail();
    if (scenario === 'timeout') b.advance(180);
    const state = await readyAfterEvents(r, wait);
    assert.deepEqual(state, { ...expectedOrigin, losslessWebp: supported });
    assert.deepEqual(b.delays(), []);
    assert.deepEqual(r.getAssetCandidates(png), supported ? [local, png] : [png]);
    assert.deepEqual(r.getAssetCandidates('./assets/ui/x.jpg'), ['./assets/ui/x.jpg']);
  });
}

test('the first mirror can unblock startup while slower probes settle and persist in the background', async (t) => {
  const r = await router(CONFIG);
  const b = browser(t);
  const picks = [];
  r.setAssetTelemetryHooks({ onPick: event => picks.push(event) });
  const wait = r.initAssetRouter();
  assert.deepEqual(b.urls(), [EDGE + '/probe.png?t=' + START, BACKUP + '/probe.png?t=' + START]);
  assert.deepEqual(b.delays(), [120, 650, 2200, 2200]);
  assert.ok(b.requests.every(img => img.decoding === 'async'));
  const [edge, backup] = b.requests;
  const clear = t.mock.method(b.win, 'clearTimeout');
  const duplicate = backup.onerror;
  b.advance(33.7);
  backup.succeed();
  assert.equal(clear.mock.callCount(), 1);
  duplicate(); // A queued error must not clear a timer whose ID may have been reused.
  assert.equal(clear.mock.callCount(), 1);
  const ready = await readyAfterEvents(r, wait);
  assert.deepEqual(ready, {
    initialized: true,
    activeMirrorId: 'backup', preferredMirrorId: 'auto', losslessWebp: false, assetVersion: 'r7',
    rankedOrder: ['backup', 'edge', 'origin'],
    mirrors: [
      { id: 'edge', label: 'Edge', ok: false, rttMs: null, failures: 0, demoted: false },
      { id: 'backup', label: 'Backup', ok: true, rttMs: 34, failures: 0, demoted: false },
      { id: 'origin', label: '直连源', ok: true, rttMs: null, failures: 0, demoted: false },
    ],
  });
  assert.deepEqual(picks, [
    { host: BACKUP, mirrorId: 'backup', latencyMs: 34, webp: false, reason: 'probe' },
  ]);
  assert.equal(backup.onload, null);
  assert.equal(backup.onerror, null);
  assert.equal(b.local.getItem(CACHE), null);
  b.advance(86.3);
  assert.equal(b.requests[2].attr, './assets/probe.png?t=' + START);
  b.advance(2);
  b.requests[2].succeed();
  edge.fail();
  await flush();
  assert.deepEqual(b.delays(), []);
  assert.deepEqual(JSON.parse(b.local.getItem(CACHE)), {
    sig: SIGNATURE, ts: START + 122, ranked: ['backup', 'origin', 'edge'],
    rtts: { backup: 34, origin: 2, edge: null }, webp: false,
  });
  assert.deepEqual(r.getMirrorHealthSummary(), {
    hasHealthyExternal: true, workingCount: 2, totalCount: 3, originOnly: false, activeLabel: 'Backup',
  });
  assert.equal(picks.length, 1);
});

test('a stalled network does not block startup or cache offline results for two hours', async (t) => {
  const r = await router(CONFIG);
  const b = browser(t);
  const seen = [];
  r.setAssetTelemetryHooks({ onPick: e => seen.push(e.reason) });
  const pending = r.initAssetRouter({ timeoutMs: 1500 });
  assert.deepEqual(b.delays(), [120, 1500, 2700, 2700]);
  b.advance(1499);
  await flush();
  assert.equal(r.getAssetRouterSnapshot().initialized, false);
  b.advance(1);
  const ready = await readyAfterEvents(r, pending);
  // Mirrors are still pending (not failed), so reachability-first keeps external CDN first without false origin_fallback
  assert.deepEqual(ready.rankedOrder, ['edge', 'backup', 'origin']);
  assert.deepEqual(seen, ['probe']);
  b.advance(1320);
  await flush();
  assert.equal(b.local.getItem(CACHE), null);
  assert.equal(b.session.getItem(CACHE), null);
  assert.equal(r.getMirrorHealthSummary().workingCount, 0);
  assert.ok(b.requests.every(img => !img.onload && !img.onerror));
  assert.deepEqual(b.delays(), []);
});

test('late responses keep reachable CDN active and record measured RTT', async (t) => {
  const r = await router(CONFIG);
  const b = browser(t);
  const ready = r.initAssetRouter({ timeoutMs: 50 });
  b.advance(50);
  assert.equal((await readyAfterEvents(r, ready)).activeMirrorId, 'edge');
  b.advance(31);
  b.requests[0].succeed();
  b.advance(39);
  b.requests[1].fail();
  b.requests[2].fail();
  await flush();
  const state = r.getAssetRouterSnapshot();
  assert.equal(state.activeMirrorId, 'edge');
  assert.equal(state.mirrors[0].rttMs, 81);
  assert.deepEqual(r.getAssetCandidates(png), [EDGE + '/ui/cloud.PNG?v=r7', png + '?v=r7']);
  assert.equal(r.getMirrorHealthSummary().workingCount, 1);
  assert.deepEqual(JSON.parse(b.local.getItem(CACHE)).rtts, { edge: 81, backup: null, origin: null });
});

test('zero handicap starts the origin probe instantly while reachability-first keeps external CDN ahead of origin', async (t) => {
  const r = await router({ ...CONFIG, VITE_ASSET_ORIGIN_HANDICAP_MS: '0' });
  const b = browser(t, { highRes: false });
  const ready = r.initAssetRouter();
  assert.equal(b.requests.length, 3);
  b.requests[2].succeed();
  const state = await readyAfterEvents(r, ready);
  assert.equal(state.activeMirrorId, 'edge');
  assert.equal(state.mirrors[2].rttMs, 1);
  b.advance(20);
  b.requests[0].succeed();
  b.requests[1].succeed(0);
  await flush();
  assert.deepEqual(b.delays(), []);
  assert.deepEqual(r.getAssetRouterSnapshot().mirrors.map(m => m.rttMs), [20, null, 1]);
  assert.deepEqual(r.getMirrorHealthSummary(), {
    hasHealthyExternal: true, workingCount: 2, totalCount: 3, originOnly: false, activeLabel: 'Edge',
  });
  assert.deepEqual(r.getAssetCandidates(png), [EDGE + '/ui/cloud.PNG?v=r7', png + '?v=r7']);
  r.setPreferredMirror('origin');
  assert.equal(r.getMirrorHealthSummary().originOnly, true);
  assert.deepEqual(r.getAssetCandidates(png), [png + '?v=r7']);
});

for (const [handicap, delay, leader] of [
  ['-10', 120, 'edge'], ['?', 120, 'edge'], ['33', 33, 'edge'], ['360', 120, 'edge'],
]) {
  test('ranks using handicap ' + handicap + ' and caps only the initial delay', async (t) => {
    const r = await router({ ...CONFIG, VITE_ASSET_ORIGIN_HANDICAP_MS: handicap });
    const b = browser(t);
    const done = r.initAssetRouter({ waitAll: true, timeoutMs: 800 });
    assert.deepEqual(b.delays(), [delay, 800, 1200, 1200]);
    b.advance(delay);
    assert.deepEqual(b.urls().slice(-1), ['./assets/probe.png?t=' + START]);
    b.advance(8);
    b.requests[2].succeed();
    await flush();
    assert.equal(r.getAssetRouterSnapshot().initialized, false);
    b.advance(250 - delay - 8);
    b.requests[0].succeed();
    b.advance(5);
    b.requests[1].succeed();
    const state = await readyAfterEvents(r, done);
    assert.equal(state.activeMirrorId, leader);
    assert.deepEqual(state.mirrors.map(m => m.rttMs), [250, 255, 8]);
    assert.equal(b.local.writes[0], CACHE);
    assert.deepEqual(b.delays(), []);
  });
}

test('forced reprobes bypass previous measurements, clear failures and keep one pair of listeners', async (t) => {
  const r = await router(CONFIG);
  const b = browser(t, { local: storage({ [PREF]: 'backup' }) });
  const ready = r.initAssetRouter();
  b.requests[0].succeed();
  b.requests[1].succeed();
  assert.equal((await readyAfterEvents(r, ready)).preferredMirrorId, 'backup');
  b.advance(120);
  b.requests[2].fail();
  await flush();
  r.recordAssetLoadFailure(EDGE + '/a.png');
  r.recordAssetLoadFailure(EDGE + '/a.png');
  assert.equal(r.getAssetRouterSnapshot().mirrors[0].demoted, true);
  const retry = b.win.__SNJLW_ASSETS__.reprobe();
  assert.notEqual(retry, ready);
  assert.deepEqual(b.delays(), [120, 2400, 2400, 2400]);
  const [, , , edge, backup] = b.requests;
  b.advance(8);
  edge.succeed();
  b.advance(16);
  backup.succeed();
  b.advance(96);
  await flush();
  assert.equal(b.local.writes.length > 0, true);
  b.requests[5].succeed();
  await flush();
  assert.deepEqual(b.delays(), []);
  const state = await retry;
  assert.deepEqual(state.rankedOrder, ['backup', 'edge', 'origin']);
  assert.deepEqual(state.mirrors.map(m => [m.rttMs, m.failures, m.demoted]), [
    [8, 0, false], [24, 0, false], [1, 0, false],
  ]);
  assert.equal(b.listeners.error.length, 1);
  assert.equal(b.listeners.load.length, 1);
  assert.deepEqual(b.delays(), []);
  assert.equal(b.win.__SNJLW_ASSETS__.setMirror('auto').activeMirrorId, 'edge');
});

test('startup honors a pinned external mirror even if the initial probe window expires', async (t) => {
  const r = await router(CONFIG);
  const b = browser(t, { local: storage({ [PREF]: 'backup' }) });
  const ready = r.initAssetRouter({ waitAll: true, timeoutMs: 60 });
  b.advance(60);
  const state = await readyAfterEvents(r, ready);
  assert.equal(state.preferredMirrorId, 'backup');
  assert.deepEqual(state.rankedOrder, ['backup', 'edge', 'origin']);
  b.advance(1400);
  await flush();
  assert.equal(b.local.getItem(CACHE), null);
  assert.deepEqual(r.getAssetCandidates(png), [BACKUP + '/ui/cloud.PNG', png + '?v=r7']);
});

test('WebP-enabled mirrors receive the alternate probe and origin wins when both fail', async (t) => {
  const r = await router({
    ...CONFIG, ...webpEnv, VITE_ASSET_MIRRORS: CONFIG.VITE_ASSET_MIRRORS + '|webp',
  });
  const b = browser(t);
  const ready = r.initAssetRouter({ waitAll: true });
  assert.deepEqual(b.urls().slice(1), [EDGE + '/probe.png?t=' + START, BACKUP + '/probe.webp?t=' + START]);
  b.requests[0].succeed();
  b.requests[1].fail();
  b.requests[2].fail();
  b.advance(121);
  b.requests[3].succeed();
  const state = await readyAfterEvents(r, ready);
  assert.equal(state.losslessWebp, true);
  assert.equal(state.activeMirrorId, 'origin');
  assert.deepEqual(r.getAssetCandidates(png), [local + '?v=r7', png + '?v=r7']);
  assert.deepEqual(r.getAssetCandidates('./assets/ui/card.jpg'), ['./assets/ui/card.jpg?v=r7']);
  r.setPreferredMirror('backup');
  assert.deepEqual(r.getAssetCandidates(png), [
    BACKUP + '/ui/cloud.webp', local + '?v=r7', png + '?v=r7',
  ]);
});

test('a finished recheck preserves external CDN priority across overlapping delayed origin probes', async (t) => {
  const r = await router({ VITE_ASSET_MIRRORS: 'edge|' + EDGE, VITE_ASSET_ORIGIN_HANDICAP_MS: '0' });
  const b = browser(t);
  const picks = [];
  r.setAssetTelemetryHooks({ onPick: event => picks.push(event) });

  const first = r.initAssetRouter({ timeoutMs: 15 });
  b.advance(15);
  assert.equal((await readyAfterEvents(r, first)).activeMirrorId, 'edge');
  const second = r.reprobeAssetMirrors(30);
  const [firstMirror, firstOrigin, secondMirror, secondOrigin] = b.requests;
  b.advance(1);
  firstOrigin.succeed();
  await flush();
  b.advance(29);
  assert.equal((await second).activeMirrorId, 'edge');
  b.advance(25);
  secondMirror.succeed();
  await flush();
  secondOrigin.fail();
  await flush();
  assert.equal(r.getAssetRouterSnapshot().activeMirrorId, 'edge');
  assert.equal(r.getAssetRouterSnapshot().mirrors[0].rttMs, 55);
  assert.equal(picks.at(-1)?.reason, 'probe');
  firstMirror.succeed();
  await flush();
  assert.deepEqual(b.delays(), []);
});

test('a failed first response cannot win the startup race', async t => {
  const r = await router(CONFIG);
  const b = browser(t);
  const ready = r.initAssetRouter();
  b.requests[0].fail();
  await flush();
  assert.equal(r.getAssetRouterSnapshot().initialized, false);
  b.advance(42);
  b.requests[1].succeed();
  assert.equal((await readyAfterEvents(r, ready)).activeMirrorId, 'backup');
  b.advance(120);
  b.requests[2].fail();
  await flush();
  assert.deepEqual(b.delays(), []);
});

test('a worker with an Image shim but no window cannot initiate a WebP DOM check', async t => {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'Image');
  t.after(() => {
    if (prev) Object.defineProperty(globalThis, 'Image', prev);
    else delete globalThis.Image;
  });
  globalThis.Image = class { constructor() { throw Error('unexpected browser request'); } };
  const r = await router(webpEnv);
  assert.deepEqual(await readyAfterEvents(r, r.initAssetRouter()), expectedOrigin);
});

test('origin probe records RTT during an in-progress manual probe without preempting reachable CDN', async t => {
  const r = await router({ ...CONFIG, VITE_ASSET_ORIGIN_HANDICAP_MS: '0' });
  const b = browser(t);
  const done = r.reprobeAssetMirrors();
  b.advance(14);
  b.requests[2].succeed();
  await flush();
  assert.equal(r.getAssetRouterSnapshot().mirrors[2].rttMs, 14);
  assert.equal(r.getAssetRouterSnapshot().activeMirrorId, 'edge');
  b.advance(6);
  b.requests[0].succeed();
  b.requests[1].fail();
  assert.equal((await readyAfterEvents(r, done)).activeMirrorId, 'edge');
});
