import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BACKUP, CACHE, CONFIG, EDGE, browser, cached, restoreCachedRouter, router, storage } from './browser.mjs';

const imgPath = './assets/maps/cloud.png';
const current = EDGE + '/maps/cloud.png?v=r7';
const reserve = BACKUP + '/maps/cloud.png';
const direct = imgPath + '?v=r7';

async function session(t, options = {}) {
  const r = await router({ ...CONFIG, ...options });
  const b = browser(t, { local: storage({
    [CACHE]: cached({ ranked: ['edge', 'backup', 'origin'], webp: true }),
  }) });
  const events = [];
  r.setAssetTelemetryHooks({ onFallback: entry => events.push(entry) });
  await restoreCachedRouter(r, b);
  return { r, b, events };
}

test('global image listeners stop propagation only while another candidate is available', async (t) => {
  const { r, b, events } = await session(t);
  assert.equal(b.fire('error', {}), 0);
  assert.equal(b.fire('load', null), 0);
  for (const src of [null, 'https://unrelated.invalid/image.webp', EDGE + '/maps/script.js?v=r7',
    './assets/items/icon.png?v=r7', './assets/ui/festival-poster.webp?v=r7']) {
    const node = new b.Img(src);
    assert.equal(b.fire('error', node), 0);
    assert.equal(node.attr, src);
  }
  const img = new b.Img(current);
  assert.equal(b.fire('error', img), 1);
  assert.equal(img.attr, reserve);
  assert.deepEqual(img.dataset, { assetCanon: imgPath, assetFallbackIdx: '1', cdnFallbackApplied: '0' });
  assert.equal(b.fire('error', img), 1);
  assert.equal(img.attr, direct);
  assert.deepEqual(img.dataset, { assetCanon: imgPath, assetFallbackIdx: '2', cdnFallbackApplied: '1' });
  assert.equal(b.fire('error', img), 0);
  assert.deepEqual(events, [
    { fromHost: EDGE, toHost: BACKUP, fromMirrorId: 'edge', toMirrorId: 'backup', failures: 1, demoted: false },
    { fromHost: BACKUP, toHost: 'origin', fromMirrorId: 'backup', toMirrorId: 'origin', failures: 1, demoted: false },
  ]);
  assert.deepEqual(r.getAssetRouterSnapshot().mirrors.map(m => m.failures), [1, 1, 0]);
  b.fire('load', img);
  b.fire('load', new b.Img('https://unknown.invalid/file.jpg'));
  b.fire('load', new b.Img(current));
  assert.deepEqual(r.getAssetRouterSnapshot().mirrors.map(m => m.failures), [0, 1, 0]);
  const other = new b.Img(reserve);
  other.getAttribute = () => null;
  b.fire('load', other);
  assert.deepEqual(r.getAssetRouterSnapshot().mirrors.map(m => m.failures), [0, 0, 0]);
});

test('the listener can skip the failed mirror and report demotion even after a previous success', async (t) => {
  const { r, b, events } = await session(t);
  const img = new b.Img(current);
  img.getAttribute = () => null;
  r.recordAssetLoadFailure(current);
  r.recordAssetLoadSuccess(current);
  r.recordAssetLoadFailure(current);
  assert.equal(r.assetUrl(imgPath), current);
  assert.equal(b.fire('error', img), 1);
  assert.equal(img.attr, direct);
  assert.deepEqual(events, [
    { fromHost: EDGE, toHost: 'origin', fromMirrorId: 'edge', toMirrorId: 'origin', failures: 2, demoted: true },
  ]);
  const state = r.getAssetRouterSnapshot();
  assert.equal(state.activeMirrorId, 'backup');
  assert.deepEqual(state.rankedOrder, ['backup', 'origin', 'edge']);
  assert.equal(r.getNextAssetFallback(current), direct);
  assert.equal(b.fire('error', img), 0);
  assert.deepEqual(JSON.parse(b.local.getItem(CACHE)).demoted, ['edge']);
});

test('a failed WebP upgrade recovers its PNG without reporting an origin change', async (t) => {
  const { r, b, events } = await session(t, { VITE_ASSET_LOCAL_WEBP: '1' });
  const img = new b.Img(reserve);
  assert.equal(b.fire('error', img), 1);
  assert.equal(img.attr, './assets/maps/cloud.webp?v=r7');
  assert.equal(img.dataset.cdnFallbackApplied, '0');
  assert.equal(b.fire('error', img), 1);
  assert.equal(img.attr, direct);
  assert.equal(img.dataset.cdnFallbackApplied, '1');
  assert.equal(events.length, 1);
  assert.equal(events[0].fromMirrorId, 'backup');
  assert.equal(events[0].toMirrorId, 'origin');
  assert.equal(r.getAssetRouterSnapshot().mirrors[2].failures, 0);
});

test('a local WebP retry survives the removal of its only mirror by another image', async (t) => {
  const r = await router({
    VITE_ASSET_MIRRORS: 'edge|' + EDGE, VITE_ASSET_LOCAL_WEBP: '1',
  });
  const b = browser(t, { local: storage({
    [CACHE]: cached({ sig: '|edge=' + EDGE, ranked: ['edge', 'origin'], webp: true, rtts: { edge: 3, origin: 4 } }),
  }) });
  await restoreCachedRouter(r, b);
  const img = new b.Img(EDGE + '/maps/cloud.png');
  assert.equal(b.fire('error', img), 1);
  assert.equal(img.attr, './assets/maps/cloud.webp');
  assert.equal(img.dataset.cdnFallbackApplied, '0');
  r.recordAssetLoadFailure(EDGE + '/maps/other.png');
  assert.deepEqual(r.getAssetCandidates(imgPath), ['./assets/maps/cloud.webp', imgPath]);
  assert.equal(b.fire('error', img), 1);
  assert.equal(img.attr, imgPath);
  assert.equal(b.fire('error', img), 0);
  assert.deepEqual(b.urls(), ['./assets/maps/cloud.webp', imgPath]);
});

test('when a ranking changes mid-flight the next slot can already be the failed URL', async (t) => {
  const { r, b, events } = await session(t);
  r.setPreferredMirror('backup');
  const img = new b.Img(reserve);
  // A primary selection and an earlier fallback selection can exchange places.
  img.dataset = { assetCanon: imgPath, assetFallbackIdx: '0' };
  r.setPreferredMirror('auto');
  assert.equal(r.applyLocalAssetFallback(img), true);
  assert.equal(img.attr, direct);
  assert.equal(img.dataset.assetFallbackIdx, '2');
  assert.equal(events.length, 1);
  assert.equal(events[0].fromMirrorId, 'backup');
});

test('a rewritten source falls back using the resolved src and tolerates telemetry failure', async (t) => {
  const { r, b } = await session(t);
  const events = [];
  r.setAssetTelemetryHooks({ onFallback(event) {
    events.push(event);
    throw new Error('Telemetry unavailable');
  } });
  const img = new b.Img(current);
  img.getAttribute = () => 'unresolved';
  assert.equal(r.applyLocalAssetFallback(img), true);
  assert.equal(img.attr, reserve);
  assert.deepEqual(events, [{
    fromHost: 'unresolved', toHost: BACKUP, fromMirrorId: undefined, toMirrorId: 'backup',
    failures: undefined, demoted: false,
  }]);
});

test('telemetry preserves an unrecognized gateway URL without inventing a mirror identity', async (t) => {
  const r = await router({
    VITE_ASSET_MIRRORS: 'edge|' + EDGE + ',gw|Proxy|https://gw.invalid/fetch?asset=',
  });
  const b = browser(t);
  const events = [];
  r.setAssetTelemetryHooks({ onFallback: e => events.push(e) });
  const img = new b.Img(EDGE + '/maps/cloud.png');
  assert.equal(r.applyLocalAssetFallback(img), true);
  assert.equal(img.attr, 'https://gw.invalid/fetch?asset=/maps/cloud.png');
  assert.deepEqual(events, [{
    fromHost: EDGE, toHost: img.attr, fromMirrorId: 'edge', toMirrorId: undefined, failures: 1, demoted: false,
  }]);
});

test('a changed preference during a retry never sends an image back to its failed primary', async t => {
  const r = await router({ VITE_ASSET_MIRRORS: CONFIG.VITE_ASSET_MIRRORS + ',extra|https://third.invalid' });
  const b = browser(t);
  const img = new b.Img(EDGE + '/maps/cloud.png');
  assert.equal(r.applyLocalAssetFallback(img), true);
  assert.equal(img.attr, reserve);
  r.setPreferredMirror('backup');
  assert.equal(r.applyLocalAssetFallback(img), true);
  assert.equal(img.attr, 'https://third.invalid/maps/cloud.png');
  r.setPreferredMirror('auto');
  r.recordAssetLoadSuccess(EDGE + '/maps/other.png');
  img.src = EDGE + '/maps/other.png';
  assert.equal(r.applyLocalAssetFallback(img), true);
  assert.equal(img.attr, BACKUP + '/maps/other.png');
  assert.equal(img.dataset.assetFallbackIdx, '1');
});

test('an incomplete cursor or stale element attribute cannot send a request to a known failed URL', async t => {
  const { r, b } = await session(t);
  const first = new b.Img(current);
  first.dataset.assetCanon = imgPath;
  assert.equal(r.applyLocalAssetFallback(first), true);
  assert.equal(first.attr, reserve);
  const last = new b.Img(current);
  last.getAttribute = name => name === 'src' ? reserve : null;
  assert.equal(r.applyLocalAssetFallback(last), true);
  assert.equal(last.attr, direct);
});

test('canonical failures always reach the element handler, including before versions are attached', async t => {
  const { b, r, events } = await session(t);
  for (const src of [imgPath, direct, 'https://game.invalid/assets/ui/card.png']) {
    const img = new b.Img(src);
    assert.equal(b.fire('error', img), 0);
    assert.deepEqual(img.dataset, {});
    assert.equal(img.attr, src);
    r.recordAssetLoadFailure(src);
  }
  for (const src of ['https://unrelated.invalid/card.webp', '', 'https://outside.invalid/card.png']) {
    const img = new b.Img(current);
    img.getAttribute = () => src;
    assert.equal(b.fire('error', img), 0);
    assert.equal(img.attr, current);
    r.recordAssetLoadFailure(src);
  }
  assert.deepEqual(events, []);
  assert.deepEqual(b.urls(), []);
  assert.deepEqual(b.local.writes, []);
});

test('origin success is not counted as a mirror failure reset in telemetry', async t => {
  const { r, b, events } = await session(t);
  r.recordAssetLoadSuccess(imgPath);
  const img = new b.Img(current);
  img.getAttribute = name => name === 'src' ? imgPath : null;
  assert.equal(r.applyLocalAssetFallback(img), true);
  assert.deepEqual(events, [{
    fromHost: 'origin', toHost: BACKUP, fromMirrorId: 'origin', toMirrorId: 'backup',
    failures: undefined, demoted: false,
  }]);
});

test('a listener prefers the supplied attribute when the resolved URL no longer matches', async t => {
  const { r, b } = await session(t);
  const img = new b.Img(current);
  img.getAttribute = name => name === 'src' ? direct : null;
  assert.equal(b.fire('error', img), 0);
  assert.equal(img.attr, current);
  r.recordAssetLoadFailure(current);
  b.fire('load', img);
  assert.equal(r.getAssetRouterSnapshot().mirrors[0].failures, 1);
  img.getAttribute = () => null;
  b.fire('load', img);
  assert.equal(r.getAssetRouterSnapshot().mirrors[0].failures, 0);
});
