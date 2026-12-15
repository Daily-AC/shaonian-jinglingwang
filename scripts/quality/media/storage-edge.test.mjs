import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG, EDGE, flush, storage } from './browser.mjs';
import { BYTES, READY, entry, manifest, moon, payload, requestKey, site, tune, version } from './site.mjs';

test('a non-browser load can fetch assets in batches of four without timers or persistent storage', async t => {
  const b = await site(t);
  delete globalThis.window;
  globalThis.setTimeout = undefined;
  const held = Promise.withResolvers();
  b.data.media = async () => { await held.promise; return payload(); };
  const extraPaths = Array.from({ length: 5 }, (_, i) => './assets/ui/star-' + i + '.png');
  const pending = b.app.preloadAssets({ pack: 'map', extraPaths, decodeImages: true });
  await flush();
  assert.equal(b.mediaUrls().length, 4);
  held.resolve();
  const snap = await pending;
  assert.equal(snap.doneFiles, 5);
  assert.equal(snap.failedFiles, 0);
  assert.deepEqual(b.mediaUrls(), extraPaths);
  assert.deepEqual(b.opened, []);
  assert.deepEqual(b.puts, []);
});

test('losing the document after a cache write cannot prevent completion', async t => {
  const b = await site(t, { items: [entry(moon, 4)] });
  const real = b.cacheStorage.put;
  b.cacheStorage.put = async (req, res) => {
    await real(req, res);
    delete globalThis.window;
  };
  const snap = await b.app.preloadAssets({ pack: 'multiplayer' });
  assert.equal(snap.doneFiles, 1);
  assert.equal(snap.networkBytes, 4);
  assert.equal(b.puts.length, 1);
  assert.deepEqual(b.local.writes, []);
});

test('a partial WebView location permits only direct asset pathnames during a cache scan', async t => {
  const b = await site(t, {
    cached: [moon, tune, './assets/ui/c.png'],
    items: [entry(moon), entry('/assets/audio/ring.mp3'), entry('https://other.invalid/assets/ui/c.png')],
  });
  b.win.location = { origin: 'https://game.invalid' };
  const stats = await b.app.inspectCacheStats();
  assert.equal(stats.mpTotal, 3);
  assert.equal(stats.mpCached, 2);
  assert.equal(stats.mpReady, false);
});

test('malformed URL bases and nonmedia entries are never written to Cache Storage', async t => {
  const raw = EDGE + '/ui/ignored.js';
  const b = await site(t, {
    env: CONFIG, cached: [moon, './assets/ui/ignored.js'], items: [entry(raw), entry(moon)],
  });
  const initial = await b.app.inspectCacheStats();
  assert.equal(initial.mpTotal, 2);
  assert.equal(initial.mpCached, 1);
  b.win.location = { origin: 'https://game.invalid', href: '::invalid::' };
  const stats = await b.app.inspectCacheStats();
  assert.equal(stats.mpCached, 0);
  const result = await b.app.preloadAssets({ pack: 'map', extraPaths: [moon] });
  assert.equal(result.networkBytes, 4);
  assert.equal(result.cachedHits, 0);
  assert.deepEqual(b.puts, []);
  assert.equal(b.entries.get(requestKey(moon)), null);
  assert.deepEqual(b.mediaUrls(), [EDGE + '/maps/moon.jpg?v=r7']);
});

test('unknown sizes may count as cache hits without writing invented byte metadata', async t => {
  const b = await site(t, { cached: [moon, tune], items: [entry(moon, 0)] });
  const result = await b.app.preloadAssets({ pack: 'map', extraPaths: [moon, tune] });
  assert.equal(result.cachedHits, 2);
  assert.equal(result.networkBytes, 0);
  assert.equal(result.percent, 100);
  assert.equal(b.local.getItem(BYTES), null);
  assert.deepEqual(b.mediaUrls(), []);
});

test('registration before loading the manifest waits for an actual version before messaging a worker', async t => {
  const { app } = await site(t);
  const messages = [];
  const active = { postMessage: message => messages.push(message) };
  navigator.serviceWorker = { controller: active, register: async () => ({ active }) };
  assert.equal(await app.registerAssetServiceWorker(), true);
  assert.deepEqual(messages, []);
  await app.loadAssetManifest();
  assert.deepEqual(messages, [{ type: 'SET_ASSET_VERSION', version }]);
});

test('a blocked background verification is nonfatal and a later explicit rescan can recover', async t => {
  const seed = storage({ [READY]: JSON.stringify({ multiplayer: version }) });
  const b = await site(t, { browser: { local: seed } });
  const pending = Promise.withResolvers();
  b.data.fetchManifest = () => pending.promise;
  assert.equal(b.app.isPackMarkedReady('multiplayer'), true);
  Object.defineProperty(b.win, 'caches', { configurable: true, get() { throw Error('Access revoked'); } });
  pending.resolve(Response.json(manifest()));
  await flush();
  assert.equal(seed.getItem(READY), JSON.stringify({ multiplayer: version }));
  Object.defineProperty(b.win, 'caches', { value: b.caches });
  assert.equal((await b.app.inspectCacheStats()).mpReady, false);
  assert.equal(b.app.isPackMarkedReady('multiplayer'), false);
});
