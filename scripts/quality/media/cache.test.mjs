import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BACKUP, CACHE, CONFIG, EDGE, PREF, SIGNATURE, START, blocked, browser, cached, flush, readyAfterEvents, restoreCachedRouter, router, storage,
} from './browser.mjs';

const sample = './assets/items/ticket.png';
const local = sample + '?v=r7';
const edge = EDGE + '/items/ticket.png?v=r7';
const backup = BACKUP + '/items/ticket.png';
const ttl = 7_200_000;

test('the cached result is restored at its two-hour boundary with no probes or rewrites', async (t) => {
  const r = await router(CONFIG);
  const b = browser(t, {
    local: storage({ [CACHE]: cached({ ts: START - ttl }), [PREF]: 'unknown' }),
    session: storage({ [CACHE]: cached({ ranked: ['origin'] }) }),
  });
  const picks = [];
  r.setAssetTelemetryHooks({ onPick: info => picks.push(info) });
  assert.deepEqual(await restoreCachedRouter(r, b), {
    initialized: true, activeMirrorId: 'backup', preferredMirrorId: 'auto', losslessWebp: false,
    assetVersion: 'r7', rankedOrder: ['backup', 'edge', 'origin'],
    mirrors: [
      { id: 'edge', label: 'Edge', ok: true, rttMs: 65, failures: 0, demoted: false },
      { id: 'backup', label: 'Backup', ok: true, rttMs: 17, failures: 0, demoted: false },
      { id: 'origin', label: '直连源', ok: true, rttMs: 30, failures: 0, demoted: false },
    ],
  });
  assert.deepEqual(r.getMirrorHealthSummary(), {
    hasHealthyExternal: true, workingCount: 3, totalCount: 3, originOnly: false, activeLabel: 'Backup',
  });
  assert.deepEqual(b.urls(), []);
  assert.deepEqual(b.local.writes, []);
  assert.deepEqual(picks, [{ host: BACKUP, mirrorId: 'backup', latencyMs: 17, webp: false, reason: 'cache' }]);
  assert.deepEqual(r.getAssetCandidates(sample), [backup, edge, local]);
});

for (const [scenario, data] of [
  ['invalid JSON', '{bo'],
  ['no matching media version', cached({ sig: SIGNATURE.replace('r7', 'r6') })],
  ['different host', cached({ sig: SIGNATURE.replace(EDGE, 'https://former.invalid') })],
  ['different id', cached({ sig: SIGNATURE.replace('edge=', 'renamed=') })],
  ['non-numeric timestamp', cached({ ts: String(START) })],
  ['one millisecond too old', cached({ ts: START - ttl - 1 })],
  ['bad ranking format', cached({ ranked: 'backup' })],
  ['retired mirrors only', cached({ ranked: [null, 1, 'removed'] })],
]) {
  test('reprobes on ' + scenario, async (t) => {
    const r = await router(CONFIG);
    const b = browser(t, { local: storage({ [CACHE]: data }) });
    const result = r.initAssetRouter();
    assert.deepEqual(b.urls(), [EDGE + '/probe.png?t=' + START, BACKUP + '/probe.png?t=' + START]);
    b.advance(120);
    b.requests[0].succeed();
    b.requests[1].fail();
    b.requests[2].fail();
    assert.equal((await readyAfterEvents(r, result)).activeMirrorId, 'edge');
    await flush();
    assert.deepEqual(JSON.parse(b.local.getItem(CACHE)), {
      sig: SIGNATURE, ts: START + 120, ranked: ['edge', 'backup', 'origin'],
      rtts: { edge: 120, backup: null, origin: null }, webp: false,
    });
    assert.deepEqual(b.session.writes, []);
  });
}

test('restores partial rankings without duplicates, dropped hosts or incomplete timing tables', async (t) => {
  const r = await router(CONFIG);
  const b = browser(t, { local: storage({ [CACHE]: cached({
    ranked: ['backup', 'deleted', null, 'backup', 7], rtts: 'invalid', webp: 1,
    demoted: ['removed', 0, 'edge', 'origin'],
  }) }) });
  const state = await restoreCachedRouter(r, b);
  assert.deepEqual(b.requests, []);
  assert.deepEqual(state.rankedOrder, ['backup', 'origin', 'edge']);
  assert.deepEqual(state.mirrors.map(m => [m.ok, m.demoted, m.rttMs]), [
    [false, true, null], [false, false, null], [true, false, null],
  ]);
  assert.equal(state.losslessWebp, false);
  assert.deepEqual(r.getAssetCandidates(sample), [backup, local]);
});

test('origin-only cache results rank unknown mirrors behind the direct URL', async (t) => {
  const r = await router({ ...CONFIG, VITE_ASSET_LOCAL_WEBP: '1' });
  const b = browser(t, { local: storage({
    [CACHE]: cached({ ranked: ['origin'], webp: true, rtts: { backup: null, edge: null, origin: 4 } }),
  }) });
  assert.deepEqual((await restoreCachedRouter(r, b)).rankedOrder, ['origin', 'edge', 'backup']);
  assert.deepEqual(b.requests, []);
  assert.deepEqual(r.getAssetCandidates(sample), ['./assets/items/ticket.webp?v=r7', local]);
  assert.deepEqual(r.getMirrorHealthSummary(), {
    hasHealthyExternal: false, workingCount: 1, totalCount: 3, originOnly: true, activeLabel: '直连源',
  });
});

test('an older cache without WebP data triggers only the format check', async (t) => {
  const r = await router({ ...CONFIG, VITE_ASSET_MIRRORS: CONFIG.VITE_ASSET_MIRRORS + '|webp' });
  const b = browser(t, { session: storage({ [CACHE]: cached({ webp: undefined }) }) });
  const result = r.initAssetRouter();
  assert.equal(b.requests.length, 1);
  assert.match(b.requests[0].attr, /^data:image\/webp/);
  b.requests[0].succeed();
  assert.equal((await readyAfterEvents(r, result)).losslessWebp, true);
  assert.deepEqual(r.getAssetCandidates(sample), [BACKUP + '/items/ticket.webp', edge, local]);
});

test('no WebP support skips WebP-only mirror PNG requests and keeps its JPEGs available', async (t) => {
  const r = await router({ ...CONFIG, VITE_ASSET_MIRRORS: CONFIG.VITE_ASSET_MIRRORS + '|webp' });
  const b = browser(t, { local: storage({ [CACHE]: cached({ webp: false }) }) });
  assert.equal((await restoreCachedRouter(r, b)).losslessWebp, false);
  assert.deepEqual(b.urls(), []);
  assert.deepEqual(r.getAssetCandidates(sample), [edge, local]);
  assert.deepEqual(r.getAssetCandidates('./assets/ui/a.png.jpg'), [
    BACKUP + '/ui/a.png.jpg', EDGE + '/ui/a.png.jpg?v=r7', './assets/ui/a.png.jpg?v=r7',
  ]);
});

test('manual preference changes are persistent and telemetry cannot veto them', async (t) => {
  const r = await router(CONFIG);
  const b = browser(t, { local: storage({ [CACHE]: cached(), [PREF]: 'origin' }) });
  const events = [];
  r.setAssetTelemetryHooks({ onPick(info) { events.push(info); throw new Error('Telemetry offline'); } });
  const init = await restoreCachedRouter(r, b);
  assert.equal(init.preferredMirrorId, 'origin');
  assert.equal(init.activeMirrorId, 'origin');
  assert.deepEqual(r.getMirrorHealthSummary(), {
    hasHealthyExternal: true, workingCount: 3, totalCount: 3, originOnly: true, activeLabel: '直连源',
  });
  assert.deepEqual(r.getAssetCandidates(sample), [local]);
  const pinned = r.setPreferredMirror('edge');
  assert.equal(b.local.getItem(PREF), 'edge');
  assert.deepEqual(pinned.rankedOrder, ['edge', 'backup', 'origin']);
  assert.deepEqual(r.getAssetCandidates(sample), [edge, backup, local]);
  assert.equal(r.setPreferredMirror('deleted').activeMirrorId, 'backup');
  assert.equal(b.local.getItem(PREF), null);
  assert.equal(r.getAssetRouterSnapshot().preferredMirrorId, 'auto');
  assert.deepEqual(events, [
    { host: 'origin', mirrorId: 'origin', latencyMs: 30, webp: false, reason: 'cache' },
    { host: EDGE, mirrorId: 'edge', latencyMs: 65, webp: false, reason: 'manual' },
    { host: BACKUP, mirrorId: 'backup', latencyMs: 17, webp: false, reason: 'manual' },
  ]);
});

test('session storage can restore and save probe health when local storage is blocked', async (t) => {
  const r = await router(CONFIG);
  const b = browser(t, {
    local: blocked, session: storage({ [CACHE]: cached({ demoted: ['edge'] }) }),
  });
  const init = await restoreCachedRouter(r, b);
  assert.equal(init.preferredMirrorId, 'auto');
  assert.deepEqual(init.rankedOrder, ['backup', 'origin', 'edge']);
  assert.deepEqual(b.urls(), []);
  assert.equal(r.setPreferredMirror('backup').activeMirrorId, 'backup');
  assert.equal(r.setPreferredMirror('auto').preferredMirrorId, 'auto');
  r.recordAssetLoadFailure(backup);
  assert.equal(b.session.writes.length, 0);
  r.recordAssetLoadFailure(backup);
  assert.deepEqual(b.session.writes, [CACHE]);
  assert.deepEqual(JSON.parse(b.session.getItem(CACHE)), {
    sig: SIGNATURE, ts: START, ranked: ['backup', 'edge', 'origin'],
    rtts: { backup: 17, edge: 65, origin: 30 }, webp: false, demoted: ['edge', 'backup'],
  });
  assert.deepEqual(r.getAssetCandidates(sample), [local]);
  r.recordAssetLoadFailure(backup);
  assert.deepEqual(b.session.writes, [CACHE]);
  const reset = r.setPreferredMirror('backup');
  assert.equal(reset.mirrors[1].demoted, false);
  assert.equal(reset.mirrors[1].failures, 0);
  assert.equal(reset.mirrors[0].demoted, true);
});

test('both storages can be unavailable while fresh measurements continue to work', async (t) => {
  const r = await router(CONFIG);
  const b = browser(t, { local: blocked, session: blocked });
  const ready = r.initAssetRouter({ waitAll: true });
  b.advance(120);
  b.requests[0].succeed();
  b.requests[1].fail();
  b.requests[2].fail();
  const state = await readyAfterEvents(r, ready);
  await flush();
  assert.equal(state.activeMirrorId, 'edge');
  assert.equal(state.preferredMirrorId, 'auto');
  assert.deepEqual(r.getAssetCandidates(sample), [edge, local]);
});

test('an unsuccessful cache serialization cannot undo a circuit break', async (t) => {
  const r = await router(CONFIG);
  const b = browser(t, { local: storage({ [CACHE]: cached() }) });
  await restoreCachedRouter(r, b);
  const stringify = t.mock.method(JSON, 'stringify', () => { throw new Error('Serialization failed'); });
  try {
    r.recordAssetLoadFailure(backup);
    r.recordAssetLoadFailure(backup);
    assert.equal(stringify.mock.callCount(), 1);
  } finally {
    stringify.mock.restore();
  }
  assert.deepEqual(b.local.writes, []);
  assert.deepEqual(b.session.writes, []);
  assert.equal(r.getAssetRouterSnapshot().activeMirrorId, 'edge');
});

test('re-saved probe data omits malformed or retired demotion records', async t => {
  const r = await router(CONFIG);
  const b = browser(t, { local: storage({ [CACHE]: cached({
    ranked: ['origin', 'backup', 'edge', 'backup'],
    demoted: ['edge', 'origin', 'removed', 17],
  }) }) });
  r.recordAssetLoadFailure(backup);
  r.recordAssetLoadFailure(backup);
  assert.deepEqual(b.local.writes, []);
  const state = await restoreCachedRouter(r, b);
  assert.equal(state.mirrors[1].demoted, false);
  // Reachability-first CDN: healthy non-demoted external mirror ('backup') stays ahead of 'origin'
  assert.deepEqual(state.rankedOrder, ['backup', 'origin', 'edge']);
  assert.deepEqual(b.win.__SNJLW_ASSETS__.snapshot(), state);
  r.recordAssetLoadFailure(backup);
  const rewritten = JSON.parse(b.local.getItem(CACHE));
  assert.deepEqual(rewritten.demoted, ['edge', 'backup']);
  assert.deepEqual(rewritten.ranked, ['origin', 'backup', 'edge']);
});

test('a new probe drops stale RTTs and immediately caches partial measurements when its deadline expires', async t => {
  const r = await router(CONFIG);
  const b = browser(t, { local: storage({ [CACHE]: cached() }) });
  await restoreCachedRouter(r, b);
  const retry = r.reprobeAssetMirrors(200);
  const measuring = r.getAssetRouterSnapshot();
  assert.deepEqual(measuring.mirrors.map(m => [m.ok, m.rttMs]), [[false, null], [false, null], [true, null]]);
  b.advance(70);
  b.requests[0].succeed();
  await flush();
  assert.equal(r.getAssetRouterSnapshot().activeMirrorId, 'edge');
  b.advance(130);
  await flush();
  assert.deepEqual(JSON.parse(b.local.getItem(CACHE)).rtts, { edge: 70 });
  assert.equal((await retry).activeMirrorId, 'edge');
  b.advance(1200);
  await flush();
  assert.deepEqual(JSON.parse(b.local.getItem(CACHE)).rtts, { edge: 70, backup: null, origin: null });
});

test('a failed manual recheck preserves the preceding mirror order while origin is pinned', async t => {
  const r = await router(CONFIG);
  const b = browser(t, { local: storage({ [CACHE]: cached(), [PREF]: 'origin' }) });
  await restoreCachedRouter(r, b);
  const retry = r.reprobeAssetMirrors();
  b.advance(120);
  for (const img of b.requests) img.fail();
  await flush();
  assert.deepEqual(b.delays(), []);
  const state = await retry;
  assert.deepEqual(state.rankedOrder, ['origin', 'backup', 'edge']);
  assert.equal(r.getMirrorHealthSummary().workingCount, 0);
  assert.deepEqual(b.local.writes, []);
});

test('a pinned failing mirror is tried first but never counted as a healthy connection', async t => {
  const r = await router(CONFIG);
  const b = browser(t, { local: storage({ [PREF]: 'edge', [CACHE]: cached({
    rtts: { edge: null, backup: null, origin: 9 },
  }) }) });
  await restoreCachedRouter(r, b);
  assert.deepEqual(r.getAssetCandidates(sample), [edge, local]);
  assert.deepEqual(r.getMirrorHealthSummary(), {
    activeLabel: 'Edge', hasHealthyExternal: false, workingCount: 1, totalCount: 3, originOnly: false,
  });
  r.setPreferredMirror('auto');
  assert.deepEqual(r.getAssetCandidates(sample), [local]);
  assert.equal(r.getMirrorHealthSummary().originOnly, true);
});
