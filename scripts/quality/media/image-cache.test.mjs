import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BACKUP, CONFIG, EDGE, browser, flush } from './browser.mjs';
import { mediaGraph } from './modules.mjs';

const png = './assets/maps/cloud.png';
const empty = {
  size: 0, capacity: 160, inflight: 0, hits: 0, misses: 0,
  hitRate: 1, decodeSuccesses: 0, decodeFailures: 0,
};
const bitmap = (width = 320) => ({
  src: png, currentSrc: '', complete: true, naturalWidth: width, naturalHeight: 180,
});
const loaded = (image, width = 320) => {
  image.complete = true;
  image.succeed(width, 180);
};

// Each image and decode callback is driven by the test. Once the final
// callback runs, no work should be occupying a decoder slot.
async function assertDecoderIdle(cache) {
  await flush();
  assert.equal(cache.getAssetCacheStats().inflight, 0);
}

test('the decoder is inert without a browser and ignores missing keys or invalid image types', async (t) => {
  const { cache: c } = await mediaGraph();
  c.rememberDecodedImage(png, bitmap());
  assert.equal(await c.predecodeImage(png), null);
  assert.equal(await c.predecodeBatch([png]), 0);
  assert.deepEqual(c.getAssetCacheStats(), empty);
  const b = browser(t, { images: false });
  assert.equal(await c.predecodeImage(png), null);
  assert.equal(c.getDecodedImage(''), null);
  assert.equal(c.hasDecodedImage(''), false);
  for (const path of ['', './assets/audio/theme.mp3', './assets/maps/a.png.js', 'maps/bXpng', 'intro.webp.txt']) {
    c.rememberDecodedImage(path, bitmap());
    assert.equal(c.hasDecodedImage(path), false);
    assert.equal(await c.predecodeImage(path), null);
  }
  c.rememberDecodedImage(png, { ...bitmap(), complete: false });
  c.rememberDecodedImage(png, bitmap(0));
  assert.equal(c.hasDecodedImage(png), false);
  assert.deepEqual(c.getAssetCacheStats(), empty);
  assert.deepEqual(b.urls(), []);
});

test('cached lookups normalize CDN, absolute and local URLs; only retrieval updates hit rates', async t => {
  const { cache: c } = await mediaGraph(CONFIG);
  const b = browser(t);
  const pet = bitmap();
  pet.currentSrc = EDGE + '/maps/cloud.webp?v=r7';
  c.rememberDecodedImage(pet.currentSrc, pet);
  assert.equal(c.hasDecodedImage(png), true);
  assert.equal(c.hasDecodedImage('./assets/maps/missing.png'), false);
  assert.deepEqual(c.getAssetCacheStats(), { ...empty, size: 1 });
  assert.equal(c.getDecodedImage('https://game.invalid/assets/maps/cloud.png#front'), pet);
  assert.equal(c.getDecodedImage(BACKUP + '/maps/other.png'), null);
  const hot = c.predecodeImage('/assets/maps/cloud.png?v=test');
  assert.deepEqual(b.urls(), [], 'a warm alias must not create another image request');
  assert.equal(await hot, pet);
  assert.deepEqual(c.getAssetCacheStats(), { ...empty, size: 1, hits: 2, misses: 1, hitRate: 0.667 });
  assert.deepEqual(b.urls(), []);
  pet.complete = false;
  assert.equal(c.hasDecodedImage(png), false);
  assert.equal(c.getDecodedImage(png), null);
  pet.complete = true;
  pet.naturalWidth = 0;
  assert.equal(c.hasDecodedImage(png), false);
  assert.equal(c.getDecodedImage(png), null);
  const refreshed = c.predecodeImage(png);
  assert.equal(b.requests.length, 1);
  loaded(b.requests[0]);
  await assertDecoderIdle(c);
  assert.equal(await refreshed, b.requests[0]);
  assert.deepEqual(c.getAssetCacheStats(), { ...empty, size: 1, hits: 2, misses: 3, hitRate: 0.4, decodeSuccesses: 1 });
});

test('registering, reading and warm hits refresh LRU position without growing beyond 160 images', async t => {
  const { cache: c } = await mediaGraph();
  const b = browser(t);
  const path = i => './assets/ui/item-' + i + '.jpg';
  for (let i = 0; i < 160; ++i) c.rememberDecodedImage(path(i), bitmap());
  assert.equal(c.getAssetCacheStats().size, 160);
  assert.ok(c.getDecodedImage(path(0)));
  const cached = c.predecodeImage(path(1));
  assert.deepEqual(b.urls(), []);
  assert.ok(await cached);
  const replacement = bitmap(640);
  c.rememberDecodedImage(path(2), replacement);
  assert.equal(c.hasDecodedImage(path(3)), true);
  c.rememberDecodedImage(path(160), bitmap());
  assert.equal(c.hasDecodedImage(path(3)), false);
  assert.equal(c.hasDecodedImage(path(4)), true);
  assert.equal(c.getDecodedImage(path(2)), replacement);
  c.rememberDecodedImage(path(161), bitmap());
  assert.equal(c.hasDecodedImage(path(4)), false);
  assert.equal(c.hasDecodedImage(path(0)), true);
  assert.equal(c.hasDecodedImage(path(1)), true);
  assert.equal(c.getAssetCacheStats().size, 160);
});

test('concurrent format aliases share an in-flight request until asynchronous decode settles', async t => {
  const { cache: c, router } = await mediaGraph(CONFIG);
  const b = browser(t);
  const edge = EDGE + '/maps/cloud.png?v=r7';
  const reserve = BACKUP + '/maps/cloud.png';
  router.recordAssetLoadFailure(edge);
  router.recordAssetLoadFailure(reserve);
  const pending = c.predecodeImage(png);
  assert.equal(c.predecodeImage(BACKUP + '/maps/cloud.webp#repeat'), pending);
  assert.deepEqual(c.getAssetCacheStats(), { ...empty, inflight: 1 });
  assert.deepEqual(b.urls(), [edge]);
  const img = b.requests[0];
  assert.equal(img.decoding, 'async');
  img.currentSrc = reserve;
  const decoder = Promise.withResolvers();
  img.decode = () => decoder.promise;
  loaded(img);
  await flush();
  assert.equal(c.hasDecodedImage(png), false);
  assert.equal(c.predecodeImage(png), pending);
  decoder.resolve();
  await assertDecoderIdle(c);
  assert.equal(await pending, img);
  assert.equal(c.hasDecodedImage(png), true);
  assert.deepEqual(c.getAssetCacheStats(), { ...empty, size: 1, decodeSuccesses: 1 });
  assert.deepEqual(router.getAssetRouterSnapshot().mirrors.map(m => m.failures), [1, 0, 0]);
});

test('a failed decode after a valid load still yields the browser bitmap; a zero-width load can retry', async t => {
  const { cache: c } = await mediaGraph();
  const b = browser(t);
  const failed = c.predecodeImage(png);
  loaded(b.requests[0], 0);
  await assertDecoderIdle(c);
  assert.equal(await failed, null);
  assert.equal(c.getAssetCacheStats().inflight, 0);
  const second = c.predecodeImage(png);
  assert.notEqual(second, failed);
  b.requests[1].decode = async () => { throw Error('No explicit decode support'); };
  loaded(b.requests[1]);
  await assertDecoderIdle(c);
  assert.equal(await second, b.requests[1]);
  assert.equal(c.getDecodedImage(png), b.requests[1]);
  assert.deepEqual(c.getAssetCacheStats(), { ...empty, hits: 1, size: 1, decodeFailures: 1, decodeSuccesses: 1 });
});

for (const failure of ['fallback-load', 'fallback-decode', 'empty', 'unavailable']) {
  test('a failed mirror receives only one local retry: ' + failure, async t => {
    const { cache: c, router } = await mediaGraph(CONFIG);
    const b = browser(t);
    const pending = c.predecodeImage(png);
    assert.deepEqual(b.urls(), [EDGE + '/maps/cloud.png?v=r7']);
    b.requests[0].fail();
    assert.deepEqual(b.urls(), [EDGE + '/maps/cloud.png?v=r7', png]);
    const img = b.requests[1];
    assert.equal(img.decoding, 'async');
    assert.equal(c.predecodeImage(png), pending);
    if (failure === 'unavailable') img.fail();
    else {
      if (failure === 'fallback-decode') {
        img.currentSrc = 'https://game.invalid/assets/maps/cloud.png';
        img.decode = async () => { throw Error('Unsupported explicit decode'); };
      }
      loaded(img, failure === 'empty' ? 0 : 128);
    }
    const ok = failure.startsWith('fallback-');
    await assertDecoderIdle(c);
    assert.equal(await pending, ok ? img : null);
    assert.equal(c.hasDecodedImage(png), ok);
    assert.equal(router.getAssetRouterSnapshot().mirrors[0].failures, 1);
    assert.deepEqual(c.getAssetCacheStats(), {
      ...empty, size: ok ? 1 : 0, decodeFailures: ok ? 0 : 1, decodeSuccesses: ok ? 1 : 0,
    });
    assert.equal(b.requests.length, 2);
  });
}

test('batch decoding deduplicates aliases, filters non-images and respects two-worker backpressure', async t => {
  const { cache: c } = await mediaGraph();
  const b = browser(t);
  const direct = 'https://other.invalid/panel.GIF?size=small';
  assert.equal(await c.predecodeBatch([]), 0);
  const rejectedBatch = c.predecodeBatch(['', 'intro.mp4', 'theme.mp3']);
  const audio = c.predecodeImage('theme.mp3');
  const blank = c.predecodeImage('');
  assert.deepEqual(b.urls(), [], 'invalid media must not enter the decode queue');
  assert.equal(await rejectedBatch, 0);
  assert.equal(await audio, null);
  assert.equal(await blank, null);
  const batch = c.predecodeBatch([
    '', 'intro.mp4', png, './assets/maps/cloud.webp', '/assets/maps/cloud.png?x=3',
    direct, 'https://other.invalid/panel.GIF#again', 'portrait.JPEG', 'scene.png.js',
  ], 2);
  assert.deepEqual(b.urls(), [png, direct]);
  b.requests[0].fail();
  await flush();
  assert.deepEqual(b.urls(), [png, direct, 'portrait.JPEG']);
  loaded(b.requests[1]);
  loaded(b.requests[2]);
  await assertDecoderIdle(c);
  assert.deepEqual(b.urls(), [png, direct, 'portrait.JPEG']);
  assert.equal(await batch, 2);
  assert.equal(c.hasDecodedImage('https://other.invalid/panel.GIF#anchor'), true);
  assert.deepEqual(c.getAssetCacheStats(), { ...empty, size: 2, decodeSuccesses: 2, decodeFailures: 1 });
});

test('the default batch has four workers and zero requested workers still make progress', async t => {
  const { cache: c } = await mediaGraph();
  const b = browser(t);
  const batch = c.predecodeBatch(['a.png', 'b.jpg', 'c.webp', 'd.jpeg', 'e.gif']);
  assert.deepEqual(b.urls(), ['a.png', 'b.jpg', 'c.webp', 'd.jpeg']);
  b.requests.slice(0, 4).forEach(img => loaded(img));
  await flush();
  loaded(b.requests[4]);
  await assertDecoderIdle(c);
  assert.equal(await batch, 5);
  const serial = c.predecodeBatch(['f.png', 'g.png'], 0);
  assert.equal(b.requests.length, 6);
  loaded(b.requests[5]);
  await flush();
  loaded(b.requests[6]);
  await assertDecoderIdle(c);
  assert.equal(await serial, 2);
});

function frameLoop(t) {
  const b = browser(t);
  let now = 101;
  let id = 0;
  const callbacks = new Map();
  const cancelled = [];
  b.advance(now);
  b.win.requestAnimationFrame = fn => {
    callbacks.set(++id, fn);
    return id;
  };
  b.win.cancelAnimationFrame = handle => {
    callbacks.delete(handle);
    cancelled.push(handle);
  };
  return {
    cancelled, callbacks,
    next(ms) {
      assert.equal(callbacks.size, 1);
      const [handle, tick] = callbacks.entries().next().value;
      callbacks.delete(handle);
      now += ms;
      tick(now);
    },
  };
}

test('sampling ignores hidden, non-positive and frozen frames and stops cleanly', async t => {
  const { cache: c } = await mediaGraph();
  c.startPerfMonitor();
  c.stopPerfMonitor();
  const defaults = { running: false, fps: 60, avgFrameMs: 16.67, p95FrameMs: 16.67,
    totalFrames: 0, jank32Count: 0, jank50Count: 0, cache: empty };
  assert.deepEqual(c.getPerfSnapshot(), defaults);
  const f = frameLoop(t);
  c.startPerfMonitor();
  c.startPerfMonitor();
  assert.deepEqual(c.getPerfSnapshot(), { ...defaults, running: true });
  document.hidden = true;
  f.next(150);
  document.hidden = false;
  f.next(0);
  f.next(-2);
  f.next(250);
  assert.equal(c.getPerfSnapshot().totalFrames, 0);
  f.next(4);
  assert.equal(c.getPerfSnapshot().fps, 120);
  for (const ms of [32, 33, 50, 51]) f.next(ms);
  const snapshot = c.getPerfSnapshot();
  assert.deepEqual(snapshot, { ...defaults, running: true, totalFrames: 5, avgFrameMs: 34, p95FrameMs: 51,
    fps: 29, jank32Count: 3, jank50Count: 1 });
  const [id, stale] = f.callbacks.entries().next().value;
  c.stopPerfMonitor();
  c.stopPerfMonitor();
  stale(400);
  assert.deepEqual(f.cancelled, [id]);
  assert.equal(f.callbacks.size, 0);
  assert.deepEqual(c.getPerfSnapshot(), { ...snapshot, running: false });
});

test('the 60-sample rolling window and lifetime frame counters have different scopes', async t => {
  const { cache: c } = await mediaGraph();
  const f = frameLoop(t);
  delete globalThis.document;
  c.startPerfMonitor();
  f.next(200);
  for (let dt = 60; dt >= 1; --dt) f.next(dt);
  assert.deepEqual(c.getPerfSnapshot(), {
    running: true, totalFrames: 61, avgFrameMs: 30.5, p95FrameMs: 58, fps: 33,
    jank32Count: 29, jank50Count: 11, cache: empty,
  });
  f.next(10.126);
  assert.equal(c.getPerfSnapshot().avgFrameMs, 29.67);
  c.stopPerfMonitor();
});

test('a WebView without animation frames does not register a background timer', async t => {
  const { cache: c } = await mediaGraph();
  const b = browser(t);
  c.startPerfMonitor();
  assert.equal(c.getPerfSnapshot().running, false);
  assert.deepEqual(b.delays(), []);
});

test('a worker providing Image without window cannot begin an image request', async t => {
  const { cache: c } = await mediaGraph();
  const before = Object.getOwnPropertyDescriptor(globalThis, 'Image');
  t.after(() => {
    if (before) Object.defineProperty(globalThis, 'Image', before);
    else delete globalThis.Image;
  });
  globalThis.Image = class { constructor() { throw Error('unexpected image constructor'); } };
  assert.equal(await c.predecodeImage(png), null);
  assert.equal(await c.predecodeBatch([png]), 0);
  assert.deepEqual(c.getAssetCacheStats(), empty);
});

test('noncanonical external URLs never get a second request with their query removed', async t => {
  const { cache: c } = await mediaGraph(CONFIG);
  const b = browser(t);
  const external = 'https://third.invalid/poster.jpg?size=small';
  const pending = c.predecodeImage(external);
  b.requests[0].fail();
  assert.deepEqual(b.urls(), [external]);
  await assertDecoderIdle(c);
  assert.equal(await pending, null);
  const other = '  relative.jpg  ';
  c.rememberDecodedImage(other, bitmap());
  assert.equal(c.hasDecodedImage(other), true);
  assert.equal(c.getAssetCacheStats().decodeFailures, 1);
});

test('retry decodes remain pending until the browser releases the local bitmap', async t => {
  const { cache: c } = await mediaGraph(CONFIG);
  const b = browser(t);
  const pending = c.predecodeImage(png);
  b.requests[0].fail();
  const retry = b.requests[1];
  const decode = Promise.withResolvers();
  retry.decode = () => decode.promise;
  loaded(retry);
  await flush();
  assert.equal(c.hasDecodedImage(png), false);
  assert.equal(c.getAssetCacheStats().inflight, 1);
  decode.resolve();
  await assertDecoderIdle(c);
  assert.equal(await pending, retry);
  assert.equal(c.getAssetCacheStats().inflight, 0);
  assert.equal(c.getDecodedImage(png), retry);
});

test('stopping a sampler during page teardown is safe even after window is removed', async t => {
  const { cache: c } = await mediaGraph();
  const f = frameLoop(t);
  c.startPerfMonitor();
  delete globalThis.window;
  c.stopPerfMonitor();
  f.next(16);
  assert.equal(f.callbacks.size, 0);
  assert.equal(c.getPerfSnapshot().running, false);
});
