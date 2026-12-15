import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blocked, flush, storage } from './browser.mjs';
import { globals } from './globals.mjs';
import { mediaGraph } from './modules.mjs';
import { BYTES, MEDIA, READY, awaitAbort, manifest, site, version } from './site.mjs';

test('server rendering needs no manifest, message channel, timers or service worker', async (t) => {
  const graph = await mediaGraph();
  const app = await graph.preloader();
  globals(t, { navigator: undefined, fetch: undefined });
  assert.equal(await app.registerAssetServiceWorker(), false);
  assert.equal(await app.loadAssetManifest(), null);
  assert.equal(app.isPackMarkedReady('multiplayer'), false);
  assert.deepEqual(await app.inspectCacheStats(), {
    supported: false, manifestVersion: null,
    bootTotal: 0, bootCached: 0, bootBytes: 0,
    mpTotal: 0, mpCached: 0, mpBytes: 0, allReady: false, mpReady: false, bootReady: false,
  });
  assert.doesNotThrow(app.startIdleMultiplayerWarmup());
  await app.clearAssetCache();
});

test('registering a worker is confined to secure or loopback origins', async (t) => {
  const { app, win } = await site(t);
  assert.equal(await app.registerAssetServiceWorker(), false);
  globalThis.navigator = undefined;
  assert.equal(await app.registerAssetServiceWorker(), false);
  let registrations = 0;
  globalThis.navigator = { serviceWorker: { register: async () => { ++registrations; return {}; } } };
  delete win.location;
  assert.equal(await app.registerAssetServiceWorker(), false);
  for (const host of ['outside.invalid', 'localhost.invalid', '127.0.0.2']) {
    win.location = new URL('http://' + host + '/');
    assert.equal(await app.registerAssetServiceWorker(), false);
  }
  assert.equal(registrations, 0);
});

for (const origin of ['https://secure.invalid', 'http://127.0.0.1', 'http://localhost', 'http://[::1]']) {
  test('deduplicates registration and informs active and waiting workers at ' + origin, async (t) => {
    const b = await site(t);
    const { app } = b;
    b.win.location = new URL(origin);
    const requests = [];
    const messages = [];
    const receiver = name => ({ postMessage(value) { messages.push([name, value]); } });
    globalThis.navigator.serviceWorker = {
      controller: receiver('controller'),
      async register(script, options) {
        requests.push([script, options]);
        return { waiting: receiver('waiting'), active: receiver('active') };
      },
    };
    await app.loadAssetManifest();
    const p = app.registerAssetServiceWorker();
    assert.equal(p, app.registerAssetServiceWorker());
    assert.equal(await p, true);
    assert.deepEqual(requests, [['./sw.js', { updateViaCache: 'none' }]]);
    assert.deepEqual(messages, [
      ['controller', { type: 'SET_ASSET_VERSION', version }],
      ['waiting', { type: 'SKIP_WAITING' }],
      ['active', { type: 'SET_ASSET_VERSION', version }],
    ]);
  });
}

test('a registration rejection can be retried and the controlling worker can take over', async t => {
  const { app } = await site(t);
  const messages = [];
  let attempts = 0;
  navigator.serviceWorker = {
    async register() {
      if (++attempts === 1) throw Error('blocked');
      return { active: null, waiting: null };
    },
    controller: { postMessage(msg) { messages.push(msg); } },
  };
  assert.equal(await app.registerAssetServiceWorker(), false);
  await app.loadAssetManifest();
  assert.equal(await app.registerAssetServiceWorker(), true);
  assert.equal(attempts, 2);
  assert.deepEqual(messages, [
    { type: 'SET_ASSET_VERSION', version }, { type: 'SET_ASSET_VERSION', version },
  ]);
});

test('discarded worker ports do not affect registration or invalidate a valid manifest', async t => {
  const { app } = await site(t);
  const messages = [];
  const stale = { postMessage(msg) { messages.push(msg); throw Error('retired'); } };
  navigator.serviceWorker = { async register() { return { waiting: stale }; }, controller: stale };
  assert.equal(await app.registerAssetServiceWorker(), true);
  assert.deepEqual(await app.loadAssetManifest(), manifest());
  assert.deepEqual(messages, [
    { type: 'SKIP_WAITING' }, { type: 'SET_ASSET_VERSION', version },
  ]);
});

test('manifest loading shares pending work and honors explicit refreshes and versioned URLs', async t => {
  const b = await site(t, { env: { VITE_ASSET_VERSION: 'v1 / 春' } });
  const { app } = b;
  const first = app.loadAssetManifest();
  assert.equal(first, app.loadAssetManifest());
  assert.deepEqual(b.delays(), [8000]);
  const loaded = await first;
  assert.deepEqual(loaded, manifest());
  assert.equal(loaded, await app.loadAssetManifest());
  assert.deepEqual(b.fetches(), ['./assets-manifest.json?t=v1%20%2F%20%E6%98%A5']);
  assert.equal(b.calls[0].init.method, 'GET');
  assert.equal(b.calls[0].init.credentials, 'same-origin');
  assert.equal(b.calls[0].init.cache, 'no-cache');
  assert.equal(b.calls[0].init.signal.aborted, false);
  b.data.manifest = manifest([], 'fresh');
  assert.deepEqual(await app.loadAssetManifest({ force: true }), manifest([], 'fresh'));
  assert.equal(b.fetches().length, 2);
  assert.deepEqual(b.delays(), []);
  b.advance(9000);
  assert.equal(b.calls[0].init.signal.aborted, false);
});

test('manifest failures never poison the next attempt, even with broken storage or no network', async t => {
  const b = await site(t, { browser: { local: blocked, session: blocked } });
  const { app } = b;
  for (const invalid of [
    null, { ...manifest(), version: 1 }, { ...manifest(), version: '' },
    { ...manifest(), entries: {} }, { ...manifest(), packs: null },
  ]) {
    b.data.manifest = invalid;
    assert.equal(await app.loadAssetManifest(), null);
  }
  b.data.fetchManifest = () => new Response('no', { status: 404 });
  assert.equal(await app.loadAssetManifest(), null);
  b.data.fetchManifest = () => new Response('{');
  assert.equal(await app.loadAssetManifest(), null);
  b.data.fetchManifest = () => Promise.reject(Error('disconnected'));
  assert.equal(await app.loadAssetManifest(), null);
  b.data.fetchManifest = (_url, { signal }) => awaitAbort(signal);
  const pending = app.loadAssetManifest();
  b.advance(7999);
  assert.equal(b.calls.at(-1).init.signal.aborted, false);
  b.advance(1);
  assert.equal(await pending, null);
  assert.equal(b.calls.at(-1).init.signal.aborted, true);
  b.data.fetchManifest = () => Response.json(manifest());
  assert.deepEqual(await app.loadAssetManifest(), manifest());
  assert.equal(b.fetches().length, 10);
  assert.ok(b.fetches().every(url => url === './assets-manifest.json'));
  assert.deepEqual(b.delays(), []);
});

test('clearing local assets removes only the media prefix and sends a message to the live controller', async t => {
  const data = { [READY]: '{}', [BYTES]: '{"test":4}', keep: 'preference' };
  const b = await site(t, { browser: { local: storage(data), session: storage(data) } });
  await b.app.loadAssetManifest();
  const posted = [];
  let receiver;
  class Channel {
    port1 = { onmessage: null };
    port2 = {};
    constructor() { receiver = this; }
  }
  globals(t, { MessageChannel: Channel });
  navigator.serviceWorker = { controller: {
    postMessage(msg, ports) { posted.push([msg, ports]); },
  } };
  const done = t.mock.fn();
  const result = b.app.clearAssetCache().then(done);
  await flush();
  assert.equal(done.mock.callCount(), 0, 'the worker has not acknowledged the clear yet');
  assert.deepEqual(b.deleted, [MEDIA, 'snjlw-media-old']);
  for (const place of [b.local, b.session]) {
    assert.equal(place.getItem(READY), null);
    assert.equal(place.getItem(BYTES), null);
    assert.equal(place.getItem('keep'), 'preference');
  }
  assert.deepEqual(posted, [[{ type: 'CLEAR_MEDIA_CACHE' }, [receiver.port2]]]);
  assert.deepEqual(b.delays(), [1500]);
  const reply = receiver.port1.onmessage;
  reply({ data: { ok: true } });
  await flush();
  assert.equal(done.mock.callCount(), 1, 'the acknowledgement must release the caller');
  await result;
  assert.equal(receiver.port1.onmessage, null);
  assert.deepEqual(b.delays(), []);
  reply({ data: null });
  navigator.serviceWorker.controller = null;
  await b.app.loadAssetManifest();
  assert.equal(b.fetches().length, 2);
  await b.app.clearAssetCache();
  assert.equal(posted.length, 1);
});

for (const response of ['timeout', 'broken', 'empty', 'unsupported', 'unsupported-throw']) {
  test('clear tolerates ' + response + ' messaging and inaccessible cache storage', async t => {
    const b = await site(t, { browser: { local: blocked, session: blocked } });
    b.caches.keys = async () => { throw Error('blocked'); };
    let posts = 0;
    let channel;
    class PortPair {
      constructor() { channel = this; }
      port1 = {};
      port2 = {};
    }
    globals(t, { MessageChannel: response.startsWith('unsupported') ? undefined : PortPair });
    navigator.serviceWorker = { controller: {
      postMessage(msg) {
        ++posts;
        assert.deepEqual(msg, { type: 'CLEAR_MEDIA_CACHE' });
        if (response === 'broken' || response === 'unsupported-throw') throw Error('lost port');
        if (response === 'empty') channel.port1.onmessage({ data: undefined });
      },
    } };
    const done = t.mock.fn();
    const cleared = b.app.clearAssetCache().then(done);
    await flush();
    if (response === 'timeout') {
      assert.deepEqual(b.delays(), [1500]);
      assert.equal(done.mock.callCount(), 0);
      b.advance(1500);
      await flush();
    }
    assert.equal(done.mock.callCount(), 1, 'cache clearing must complete after the terminal worker event');
    await cleared;
    assert.equal(posts, 1);
    assert.deepEqual(b.delays(), []);
    if (channel) assert.equal(channel.port1.onmessage, null);
  });
}
