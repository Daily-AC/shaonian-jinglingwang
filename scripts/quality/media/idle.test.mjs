import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import { flush } from './browser.mjs';
import { BYTES, READY, awaitAbort, entry, manifest, moon, payload, site, tune, version } from './site.mjs';

const visibilityHandlers = b => getEventListeners(b.doc, 'visibilitychange').length;
const panels = n => Array.from({ length: n }, (_, i) => entry('./assets/ui/cell-' + i + '.png', i + 1));
const ready = b => JSON.parse(b.local.getItem(READY))?.multiplayer;

test('only missing multiplayer entries are warmed; hidden pages pause and visible pages resume', async t => {
  const b = await site(t, { cached: [moon] });
  b.visibility(true);
  const cancel = b.app.startIdleMultiplayerWarmup();
  await flush();
  assert.equal(visibilityHandlers(b), 1);
  assert.deepEqual(b.mediaUrls(), []);
  assert.equal(ready(b), undefined);
  b.visibility(true);
  await flush();
  assert.deepEqual(b.mediaUrls(), []);
  b.visibility(false);
  await flush();
  assert.deepEqual(b.mediaUrls(), [tune]);
  assert.deepEqual(JSON.parse(b.local.getItem(BYTES)), { [tune]: 11 });
  assert.equal(ready(b), version);
  assert.equal(visibilityHandlers(b), 0);
  assert.deepEqual(b.delays(), []);
  cancel();
  cancel();
  assert.equal(ready(b), version);
});

test('a fully cached pack is marked without external traffic or warming a video', async t => {
  const b = await site(t, { cached: [moon, tune] });
  b.app.startIdleMultiplayerWarmup();
  await flush();
  assert.equal(ready(b), version);
  assert.deepEqual(b.mediaUrls(), []);
  assert.equal(visibilityHandlers(b), 0);
});

for (const [concurrency, expected] of [[undefined, 2], [0, 1], [3.8, 3], [99, 4]]) {
  test('idle concurrency ' + String(concurrency) + ' limits work to ' + expected + ' between 120ms yields', async t => {
    const items = panels(8);
    const b = await site(t, { items });
    b.app.startIdleMultiplayerWarmup(concurrency === undefined ? undefined : { concurrency });
    await flush();
    assert.deepEqual(b.mediaUrls(), items.slice(0, expected).map(e => e.path));
    assert.equal(ready(b), undefined);
    assert.deepEqual(b.delays(), Array(expected).fill(120));
    b.advance(119);
    await flush();
    assert.equal(b.mediaUrls().length, expected);
    b.advance(1);
    await flush();
    assert.equal(b.mediaUrls().length, expected * 2);
    for (let frame = 0; frame < 8; ++frame) {
      b.advance(120);
      await flush();
    }
    assert.deepEqual(b.mediaUrls(), items.map(e => e.path));
    assert.deepEqual(b.urls(), []);
    assert.equal(ready(b), version);
    assert.equal(visibilityHandlers(b), 0);
    assert.deepEqual(b.delays(), []);
    assert.deepEqual(JSON.parse(b.local.getItem(BYTES)), Object.fromEntries(items.map(e => [e.path, e.bytes])));
  });
}

test('a timer expiring while hidden pauses the next request, and cancellation frees both wait handles', async t => {
  const b = await site(t);
  const stop = b.app.startIdleMultiplayerWarmup({ concurrency: 1 });
  await flush();
  assert.deepEqual(b.mediaUrls(), [moon]);
  b.visibility(true);
  b.advance(120);
  await flush();
  assert.deepEqual(b.mediaUrls(), [moon]);
  stop();
  stop();
  b.visibility(false);
  await flush();
  assert.deepEqual(b.mediaUrls(), [moon]);
  assert.equal(b.local.getItem(READY), null);
  assert.equal(visibilityHandlers(b), 0);
  assert.deepEqual(b.delays(), []);
});

test('a failed entry is missing on the next warmup and does not discard prior successful bytes', async t => {
  const b = await site(t, { items: [entry(moon, 9), entry(tune, 0)] });
  b.data.media = url => url === moon ? payload(9) : new Response(null, { status: 503 });
  b.app.startIdleMultiplayerWarmup();
  await flush();
  assert.equal(ready(b), undefined);
  assert.deepEqual(JSON.parse(b.local.getItem(BYTES)), { [moon]: 9 });
  b.data.media = () => payload(5);
  b.app.startIdleMultiplayerWarmup();
  await flush();
  assert.deepEqual(b.mediaUrls(), [moon, tune, tune]);
  assert.equal(ready(b), version);
  assert.deepEqual(JSON.parse(b.local.getItem(BYTES)), { [moon]: 9 });
});

test('two foreground loads keep background traffic paused until both release their slots', async t => {
  const b = await site(t);
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const a = './assets/maps/a.jpg';
  const z = './assets/maps/z.jpg';
  b.data.media = url => url === a ? first.promise : url === z ? second.promise : payload();
  const one = b.app.preloadAssets({ pack: 'map', extraPaths: [a] });
  const two = b.app.preloadAssets({ pack: 'map', extraPaths: [z] });
  await flush();
  b.app.startIdleMultiplayerWarmup();
  await flush();
  assert.deepEqual(b.mediaUrls(), [a, z]);
  first.resolve(payload());
  await one;
  await flush();
  assert.deepEqual(b.mediaUrls(), [a, z]);
  assert.equal(ready(b), undefined);
  second.resolve(payload());
  await two;
  await flush();
  assert.deepEqual(b.mediaUrls(), [a, z, moon, tune]);
  assert.equal(ready(b), version);
});

test('an in-flight warmup gives way to a replacement; cancelling the old handle does not cancel its successor', async t => {
  const b = await site(t);
  const oldFetches = [];
  b.data.media = (_url, { signal }) => { oldFetches.push(signal); return awaitAbort(signal); };
  const older = b.app.startIdleMultiplayerWarmup();
  await flush();
  assert.equal(oldFetches.length, 2);
  assert.ok(oldFetches.every(signal => !signal.aborted));
  b.data.media = () => payload();
  b.visibility(true);
  b.app.startIdleMultiplayerWarmup();
  await flush();
  assert.ok(oldFetches.every(signal => signal.aborted));
  assert.equal(visibilityHandlers(b), 1);
  older();
  b.visibility(false);
  await flush();
  assert.deepEqual(b.mediaUrls(), [moon, tune, moon, tune]);
  assert.equal(ready(b), version);
  assert.equal(visibilityHandlers(b), 0);
  assert.deepEqual(b.delays(), []);
});

test('immediate cancellation or a blocked manifest never opens the cache', async t => {
  const b = await site(t);
  const pending = Promise.withResolvers();
  b.data.fetchManifest = () => pending.promise;
  const stop = b.app.startIdleMultiplayerWarmup();
  stop();
  pending.resolve(Response.json(manifest()));
  await flush();
  assert.deepEqual(b.opened, []);
  assert.deepEqual(b.mediaUrls(), []);
  assert.equal(visibilityHandlers(b), 0);
  await b.app.clearAssetCache();
  b.data.fetchManifest = () => new Response(null, { status: 503 });
  b.app.startIdleMultiplayerWarmup();
  await flush();
  assert.deepEqual(b.opened, []);
  assert.equal(ready(b), undefined);
});

test('failed cache creation, delayed cache open and missing storage release resources', async t => {
  const b = await site(t);
  const pending = Promise.withResolvers();
  let opens = 0;
  b.caches.open = () => { ++opens; return pending.promise; };
  const stop = b.app.startIdleMultiplayerWarmup();
  await flush();
  assert.equal(opens, 1);
  stop();
  pending.resolve(b.cacheStorage);
  await flush();
  assert.deepEqual(b.mediaUrls(), []);
  b.caches.open = () => Promise.reject(Error('blocked'));
  b.app.startIdleMultiplayerWarmup();
  await flush();
  assert.deepEqual(b.mediaUrls(), []);
  delete b.win.caches;
  b.app.startIdleMultiplayerWarmup();
  await flush();
  assert.equal(visibilityHandlers(b), 0);
  assert.equal(ready(b), undefined);
});

test('after a foreground progress listener throws, a subsequent idle pass can still finish', async t => {
  const b = await site(t);
  await assert.rejects(b.app.preloadAssets({
    pack: 'multiplayer', onProgress() { throw Error('replaced UI'); },
  }), /replaced UI/);
  b.app.startIdleMultiplayerWarmup();
  await flush();
  assert.deepEqual(b.mediaUrls(), [moon, tune]);
  assert.equal(ready(b), version);
});
