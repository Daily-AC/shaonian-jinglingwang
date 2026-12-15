import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flush, storage } from './browser.mjs';
import { BYTES, READY, entry, moon, payload, requestKey, site, tune, version } from './site.mjs';

async function fullDisk() {
  throw new DOMException('Disk full', 'QuotaExceededError');
}

test('a write rejection still decodes the downloaded picture without claiming offline readiness', async t => {
  const b = await site(t, { items: [entry(moon, 8)], browser: { images: true } });
  b.data.media = () => payload(8, 'image/jpeg');
  b.cacheStorage.put = fullDisk;
  const pending = b.app.preloadAssets({ pack: 'multiplayer', decodeImages: true });
  await flush();
  assert.deepEqual(b.urls(), [moon]);
  const [image] = b.requests;
  image.complete = true;
  image.succeed(16, 9);
  const result = await pending;
  assert.deepEqual([result.doneFiles, result.failedFiles, result.percent, result.networkBytes], [1, 0, 100, 8]);
  assert.equal(b.cache.getDecodedImage(moon), image);
  assert.equal(b.entries.size, 0);
  assert.equal(b.app.isPackMarkedReady('multiplayer'), false, 'a RAM-only picture is not persisted');
  assert.equal(b.local.getItem(BYTES), null);
});

test('an old cached picture retains its byte count until a replacement is actually stored', async t => {
  const oldImage = payload(4);
  const local = storage({
    [BYTES]: JSON.stringify({ [moon]: 4 }),
    [READY]: JSON.stringify({ boot: 'independent', multiplayer: version }),
  });
  const b = await site(t, { items: [entry(moon, 8)], browser: { local } });
  b.entries.set(requestKey(moon), oldImage);
  const save = b.cacheStorage.put;
  b.data.media = () => payload(8);
  b.cacheStorage.put = fullDisk;
  const first = await b.app.preloadAssets({ pack: 'multiplayer' });
  assert.equal(first.cachedHits, 0);
  assert.equal(first.networkBytes, 8);
  assert.equal(b.entries.get(requestKey(moon)), oldImage);
  assert.equal(JSON.parse(local.getItem(BYTES))[moon], 4, 'the old on-disk bytes must stay old');
  assert.deepEqual(JSON.parse(local.getItem(READY)), { boot: 'independent' });
  assert.equal((await b.app.inspectCacheStats()).mpReady, false);

  b.cacheStorage.put = save;
  const second = await b.app.preloadAssets({ pack: 'multiplayer' });
  assert.equal(second.cachedHits, 0);
  assert.equal(second.networkBytes, 8);
  assert.equal(JSON.parse(local.getItem(BYTES))[moon], 8);
  assert.equal(JSON.parse(local.getItem(READY)).multiplayer, version);
  assert.equal((await b.app.inspectCacheStats()).mpReady, true);
  const third = await b.app.preloadAssets({ pack: 'multiplayer' });
  assert.equal(third.cachedHits, 1);
  assert.equal(third.networkBytes, 0);
  assert.deepEqual(b.mediaUrls(), [moon, moon]);
  assert.equal(b.deleted.length, 0);
});

for (const rejected of ['boot', 'multiplayer']) {
  test('a failed ' + rejected + ' write leaves the other completed pack available', async t => {
    const b = await site(t, { items: [entry(moon), entry(tune)] });
    const blockedPath = rejected === 'boot' ? b.app.FESTIVAL_POSTER : moon;
    const save = b.cacheStorage.put;
    b.cacheStorage.put = (request, image) =>
      request.url === requestKey(blockedPath) ? fullDisk() : save(request, image);
    const result = await b.app.preloadAssets({ pack: 'all' });
    assert.equal(result.failedFiles, 0);
    assert.equal(result.doneFiles, result.totalFiles);
    assert.equal(b.entries.size, result.totalFiles - 1);
    const other = rejected === 'multiplayer' ? 'boot' : 'multiplayer';
    assert.deepEqual(JSON.parse(b.local.getItem(READY)), { [other]: version });
    assert.equal(JSON.parse(b.local.getItem(BYTES))[tune], 4);
    assert.equal(JSON.parse(b.local.getItem(BYTES))[blockedPath], undefined);
  });
}

test('an idle refresh does not label an obsolete cached file as updated after a quota failure', async t => {
  const local = storage({
    [BYTES]: JSON.stringify({ [moon]: 4 }),
    [READY]: JSON.stringify({ multiplayer: version }),
  });
  const b = await site(t, { items: [entry(moon, 8)], cached: [moon], browser: { local } });
  b.cacheStorage.put = fullDisk;
  b.data.media = () => payload(8);
  b.app.startIdleMultiplayerWarmup();
  await flush();
  assert.deepEqual(b.mediaUrls(), [moon]);
  assert.equal(JSON.parse(local.getItem(BYTES))[moon], 4);
  assert.equal(local.getItem(READY), null);
  assert.equal((await b.app.inspectCacheStats()).mpReady, false);
});
