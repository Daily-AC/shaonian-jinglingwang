import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flush, storage } from './browser.mjs';
import { BYTES, MEDIA, READY, entry, moon, requestKey, site, tune } from './site.mjs';

async function warmup(t) {
  const keep = { note: 'synthetic-session', settings: 'accessibility', theme: 'light' };
  const data = { ...keep, [READY]: '{}', [BYTES]: '{}' };
  const b = await site(t, { items: [entry(moon), entry(tune)],
    browser: { local: storage(data), session: storage(data) } });
  const live = { complete: true, naturalWidth: 160, naturalHeight: 90, src: moon };
  b.cache.rememberDecodedImage(moon, live);
  const erased = [];
  b.caches.delete = async name => {
    erased.push(name);
    if (name === MEDIA) b.entries.clear();
    return true;
  };

  return {
    ...b,
    check() {
      assert.equal(b.cache.getDecodedImage(moon), live, 'an open scene keeps its decoded picture');
      assert.deepEqual(erased, [MEDIA, 'snjlw-media-old']);
      assert.equal(b.entries.size, 0);
      for (const store of [b.local, b.session]) {
        for (const [name, value] of Object.entries(keep)) assert.equal(store.getItem(name), value);
        assert.equal(store.getItem(BYTES), null, 'stopped workers cannot recreate the byte table');
        assert.equal(store.getItem(READY), null, 'stopped workers cannot mark removed files ready');
      }
      assert.deepEqual(b.delays(), []);
    },
  };
}

test('clearing while the next idle request is paused leaves metadata empty and the current scene visible', async t => {
  const b = await warmup(t);
  b.app.startIdleMultiplayerWarmup({ concurrency: 1 });
  await flush();
  assert.deepEqual(b.mediaUrls(), [moon]);
  assert.deepEqual(b.delays(), [120]);
  await b.app.clearAssetCache();
  b.advance(500);
  await flush();
  assert.deepEqual(b.mediaUrls(), [moon]);
  b.check();
});

test('an enumeration that finishes after clear cannot report the previous media pack as ready', async t => {
  const b = await warmup(t);
  const pending = Promise.withResolvers();
  let enumerating = false;
  b.cacheStorage.keys = () => {
    enumerating = true;
    return pending.promise;
  };
  b.app.startIdleMultiplayerWarmup();
  await flush();
  assert.equal(enumerating, true);
  await b.app.clearAssetCache();
  pending.resolve([moon, tune].map(path => ({ url: requestKey(path) })));
  await flush();
  assert.deepEqual(b.mediaUrls(), []);
  b.check();
});
