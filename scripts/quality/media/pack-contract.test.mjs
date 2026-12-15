import assert from 'node:assert/strict';
import { test } from 'node:test';
import { storage } from './browser.mjs';
import { mediaGraph } from './modules.mjs';
import { BYTES, READY, boot, entry, moon, payload, requestKey, site, version } from './site.mjs';

test('non-browser imports never materialize a deferred image list', async () => {
  const { cache } = await mediaGraph();
  let reads = 0;
  const paths = [];
  Object.defineProperty(paths, 0, { get() { ++reads; return moon; } });
  assert.equal(await cache.predecodeBatch(paths), 0);
  assert.equal(reads, 0);
});

test('unknown manifest sizes are never certified as zero-byte media, including on a successful transfer', async t => {
  const b = await site(t, { items: [entry(moon, 0)] });
  const result = await b.app.preloadAssets({ pack: 'multiplayer' });
  assert.equal(result.downloadedBytes, 4);
  assert.equal(result.totalBytes, 0);
  assert.equal(result.doneFiles, 1);
  assert.equal(result.networkBytes, 4);
  assert.ok(b.entries.has(requestKey(moon)));
  assert.equal(b.local.getItem(BYTES), null);
  assert.deepEqual(JSON.parse(b.local.getItem(READY)), { multiplayer: version });
});

test('a failed manifest-listed boot file expires its old pack while unrelated downloads remain ready', async t => {
  const local = storage({ [READY]: JSON.stringify({ boot: version, multiplayer: 'independent' }) });
  const b = await site(t, { items: [entry(boot, 7, 'boot')], browser: { local } });
  b.data.media = () => payload(7);
  b.cacheStorage.put = async () => { throw new DOMException('Storage disabled', 'QuotaExceededError'); };
  const snap = await b.app.preloadAssets({ pack: 'map', extraPaths: [boot] });
  assert.equal(snap.networkBytes, 7);
  assert.equal(snap.failedFiles, 0);
  assert.equal(b.local.getItem(BYTES), null);
  assert.deepEqual(JSON.parse(b.local.getItem(READY)), { multiplayer: 'independent' });
});

test('available localStorage alone is insufficient to mark a downloaded pack available offline', async t => {
  const b = await site(t, { supported: false });
  const result = await b.app.preloadAssets({ pack: 'all' });
  assert.equal(result.failedFiles, 0);
  assert.equal(result.totalFiles, result.doneFiles);
  assert.equal(b.local.getItem(READY), null);
  assert.deepEqual(b.local.writes, []);
});

test('without a valid manifest, extra media still downloads but cannot create a readiness marker', async t => {
  const b = await site(t);
  b.data.manifest = null;
  const result = await b.app.preloadAssets({ pack: 'multiplayer', extraPaths: [moon] });
  assert.equal(result.doneFiles, 1);
  assert.equal(result.networkBytes, 4);
  assert.equal(b.entries.size, 1);
  assert.equal(b.local.getItem(BYTES), null);
  assert.equal(b.local.getItem(READY), null);
});
