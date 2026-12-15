import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import { BACKUP, CONFIG, EDGE, flush, storage } from './browser.mjs';
import { BYTES, READY, awaitAbort, boot, entry, manifest, moon, movie, payload, requestKey, site, tune, version } from './site.mjs';

test('an empty request completes once with no image traffic, even when the manifest is absent', async t => {
  const b = await site(t);
  b.data.manifest = null;
  const states = [];
  const snap = await b.app.preloadAssets({ pack: 'map', onProgress: e => states.push(e) });
  assert.deepEqual(snap, {
    active: false, pack: 'map', title: '正在加载当前场景', totalFiles: 0, doneFiles: 0, cachedHits: 0,
    failedFiles: 0, totalBytes: 0, downloadedBytes: 0, networkBytes: 0, speedBps: 0, percent: 100,
    mirrorLabel: '直连源', originOnly: true, currentFile: '', failedPaths: [],
  });
  assert.deepEqual(states, [snap]);
  assert.deepEqual(b.opened, []);
  assert.deepEqual(b.mediaUrls(), []);
  assert.equal((await b.app.preloadAssets({ pack: 'multiplayer' })).totalFiles, 0);
});

for (const [pack, title] of [
  ['boot', '正在准备基础资源'], ['multiplayer', '正在缓存全图与精灵资源'],
  ['all', '正在下载完整本地资源包'], ['map', '正在加载当前场景'],
]) {
  test('the ' + pack + ' pack prioritizes extras and requests each asset only once', async t => {
    const b = await site(t);
    const extra = './assets/maps/first.jpg';
    const chosen = [extra, moon];
    if (pack === 'boot' || pack === 'all') chosen.push(...b.app.SPLASH_BOOT_ASSET_PATHS, boot);
    if (pack === 'multiplayer' || pack === 'all') chosen.push(tune);
    const snap = await b.app.preloadAssets({
      pack, concurrency: 1,
      extraPaths: ['  ', extra + '?v=5', ' ' + moon + '#a ', '/assets/maps/moon.jpg', extra, 'data:text/plain,ignored'],
    });
    assert.deepEqual(b.mediaUrls(), chosen);
    assert.equal(snap.title, title);
    assert.equal(snap.totalFiles, chosen.length);
    assert.equal(snap.doneFiles, chosen.length);
    assert.equal(snap.networkBytes, chosen.length * 4);
    assert.equal(snap.totalBytes, 6 + (chosen.includes(boot) ? 7 : 0) + (chosen.includes(tune) ? 11 : 0));
    assert.equal(snap.percent, 100);
    assert.equal(snap.currentFile, '');
    assert.equal(snap.mirrorLabel, '直连源');
    assert.equal(snap.originOnly, true);
    assert.ok(!b.mediaUrls().includes(movie));
    const stored = b.local.getItem(READY);
    const expected = pack === 'map' ? null : pack === 'all' ? { boot: version, multiplayer: version } : { [pack]: version };
    assert.deepEqual(stored ? JSON.parse(stored) : null, expected);
    assert.equal(JSON.parse(b.local.getItem(BYTES))[moon], 6);
    assert.equal(JSON.parse(b.local.getItem(BYTES))[extra], undefined);
    assert.deepEqual(b.delays(), []);
  });
}

test('CORS media gets a clean same-origin cache entry without authorization, redirection or arbitrary headers', async t => {
  const b = await site(t, { env: CONFIG });
  const src = EDGE + '/maps/moon.jpg?v=r7';
  const remote = new Response(Uint8Array.from([1, 3, 7]), {
    headers: { 'Content-Type': ' image/jpeg ', 'X-Unrelated': 'discard', 'Content-Length': '999' },
  });
  b.data.media = () => remote;
  const snap = await b.app.preloadAssets({
    pack: 'map', extraPaths: [EDGE + '/maps/moon.jpg#sky', BACKUP + '/maps/moon.jpg', moon],
  });
  assert.deepEqual(b.mediaUrls(), [src]);
  assert.equal(snap.mirrorLabel, 'Edge');
  assert.equal(snap.originOnly, false);
  assert.equal(snap.totalBytes, 6);
  assert.equal(snap.downloadedBytes, 6);
  assert.equal(snap.networkBytes, 3);
  const { init } = b.calls[1];
  assert.deepEqual({ ...init, signal: null }, {
    method: 'GET', mode: 'cors', credentials: 'omit', cache: 'default', signal: null,
  });
  const [{ req, res }] = b.puts;
  assert.equal(req.url, requestKey(moon));
  assert.equal(req.method, 'GET');
  assert.notEqual(res, remote);
  assert.equal(res.status, 200);
  assert.equal(res.redirected, false);
  assert.deepEqual(Object.fromEntries(res.headers), { 'content-length': '3', 'content-type': 'image/jpeg' });
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [1, 3, 7]);
  const retry = await b.app.preloadAssets({ pack: 'map', extraPaths: [moon] });
  assert.equal(retry.cachedHits, 1);
  assert.equal(retry.networkBytes, 0);
});

test('missing content types use media-specific fallback MIME and clean canonical cache keys', async t => {
  const b = await site(t);
  const examples = [
    ['sprite.PNG','image/png'], ['frame.jpg','image/jpeg'], ['frame.JPEG','image/jpeg'],
    ['card.webp','image/webp'], ['loop.gif','image/gif'], ['ambient.mp3','audio/mpeg'],
    ['note.m4a','audio/mp4'], ['opening.mp4','video/mp4'], ['display.woff2','font/woff2'],
    ['other','application/octet-stream'], ['sheet.bin','application/octet-stream'],
  ];
  const paths = examples.map(([name]) => './assets/ui/' + name);
  const result = await b.app.preloadAssets({ pack: 'map', extraPaths: paths.map(p => p + '?v=7#x'), concurrency: 1 });
  assert.equal(result.failedFiles, 0);
  assert.equal(result.doneFiles, examples.length);
  assert.equal(result.totalBytes, 0);
  assert.equal(result.networkBytes, examples.length * 4);
  assert.equal(result.downloadedBytes, result.networkBytes);
  assert.deepEqual(b.mediaUrls(), paths);
  assert.deepEqual(b.puts.map(x => [x.req.url, x.res.headers.get('content-type')]),
    examples.map(([name,type]) => [requestKey('./assets/ui/' + name), type]));
  assert.deepEqual(b.calls.slice(1).map(x => x.init.mode), paths.map(() => 'same-origin'));
  assert.ok(b.calls.slice(1).every(x => x.init.credentials === 'same-origin' && x.init.method === 'GET'));
  assert.equal(b.local.getItem(BYTES), null);
});

for (const [reason, invalid] of [
  ['redirect/login HTML', () => new Response('sign in', { headers: { 'Content-Type': 'Text/HTML; charset=UTF-8' } })],
  ['missing file', () => new Response(null, { status: 404 })],
  ['partial range', () => new Response('partial', { status: 206 })],
  ['opaque body', () => ({ ok: true, status: 200, type: 'opaque' })],
  ['unreadable body', () => ({ ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => { throw Error('read error'); } })],
  ['no body', () => payload(0)],
  ['connection loss', () => Promise.reject(Error('offline'))],
]) {
  test('a mirror returning ' + reason + ' cannot poison an offline pack', async t => {
    const b = await site(t, { env: CONFIG });
    b.data.media = url => url.startsWith(EDGE) ? invalid() : payload(6);
    const result = await b.app.preloadAssets({ pack: 'map', extraPaths: [moon] });
    assert.deepEqual(b.mediaUrls(), [EDGE + '/maps/moon.jpg?v=r7', BACKUP + '/maps/moon.jpg']);
    assert.deepEqual(b.router.getAssetRouterSnapshot().mirrors.map(m => m.failures), [1, 0, 0]);
    assert.equal(result.networkBytes, 6);
    assert.equal(result.failedFiles, 0);
    assert.equal(b.puts.length, 1);
    assert.equal(b.puts[0].req.url, requestKey(moon));
    assert.equal(b.puts[0].res.headers.get('content-type'), 'image/jpeg');
  });
}

test('a failed origin increments the file failure count without spending download bytes', async t => {
  const b = await site(t);
  b.data.media = url => url === moon ? payload(0) : new Response('offline', { headers: { 'Content-Type': 'text/html' } });
  const snapshots = [];
  const r = await b.app.preloadAssets({ pack: 'multiplayer', title: '同行', concurrency: 1, onProgress: s => snapshots.push(s) });
  assert.deepEqual(r, {
    active: false, pack: 'multiplayer', title: '同行', totalFiles: 2, doneFiles: 2, cachedHits: 0,
    failedFiles: 2, totalBytes: 17, downloadedBytes: 0, networkBytes: 0, speedBps: 0, percent: 0,
    mirrorLabel: '直连源', originOnly: true, currentFile: '', failedPaths: [moon, tune],
  });
  assert.deepEqual(snapshots[2].failedPaths, [moon]);
  assert.deepEqual(snapshots[0].failedPaths, []);
  assert.equal(snapshots.at(-1), r);
  assert.equal(b.puts.length, 0);
  assert.equal(b.local.getItem(BYTES), null);
  assert.equal(b.local.getItem(READY), null);
});

test('reported progress distinguishes verified cache bytes, bytes transferred, and the rolling transfer rate', async t => {
  const b = await site(t, { cached: [moon] });
  const events = [];
  b.data.media = () => { b.advance(90); return payload(5); };
  const result = await b.app.preloadAssets({ pack: 'multiplayer', onProgress: e => events.push(e) });
  assert.deepEqual(events.map(e => [
    e.active, e.doneFiles, e.cachedHits, e.downloadedBytes, e.networkBytes, e.speedBps, e.percent, e.currentFile,
  ]), [
    [true, 1, 1, 6, 0, 0, 35, ''],
    [true, 1, 1, 6, 0, 0, 35, 'audio/ring.mp3'],
    [true, 2, 1, 17, 5, 20, 100, 'audio/ring.mp3'],
    [false, 2, 1, 17, 5, 0, 100, ''],
  ]);
  assert.equal(result.networkBytes, 5);
  assert.equal(result.doneFiles, 2);
  assert.deepEqual(JSON.parse(b.local.getItem(BYTES)), { [moon]: 6, [tune]: 11 });
});

test('when file sizes are unknown, progress uses item count and evicts only samples older than 2.5 seconds', async t => {
  const b = await site(t, { browser: { highRes: false } });
  const paths = ['a', 'b', 'c', 'd'].map(v => './assets/ui/' + v + '.jpg');
  const events = [];
  const timings = [[0, 3], [500, 7], [2000, 5], [2501, 0]];
  b.data.media = url => { const [ms, bytes] = timings[paths.indexOf(url)]; b.advance(ms); return payload(bytes); };
  await b.app.preloadAssets({ pack: 'map', extraPaths: paths, concurrency: 1, onProgress: e => events.push(e) });
  assert.deepEqual(events.filter((_, i) => i > 0 && i % 2 === 0).map(e => [e.percent, e.speedBps]), [
    [25,12], [50,20], [75,6], [100,0],
  ]);
  assert.equal(events.at(-1).failedFiles, 1);
  assert.equal(events.at(-1).networkBytes, 15);
});

test('progress updates for 12 assets are unthrottled; 13 use the 80ms cadence', async t => {
  const b = await site(t);
  const spots = Array.from({ length: 13 }, (_, i) => './assets/ui/list-' + i + '.jpg');
  const callbacks = [];
  const run = extraPaths => b.app.preloadAssets({
    pack: 'map', extraPaths, concurrency: 1, onProgress: snap => callbacks.push([snap.active, snap.doneFiles]),
  });
  await run(spots.slice(0, 12));
  assert.equal(callbacks.length, 26);
  callbacks.length = 0;
  b.entries.clear();
  let n = 0;
  b.data.media = () => { b.advance(++n === 1 ? 79 : n === 2 ? 1 : 0); return payload(); };
  await run(spots);
  assert.deepEqual(callbacks, [[true, 0], [true, 2], [false, 13]]);
});

test('a slow media response times out independently and leaves each outer signal reusable', async t => {
  const b = await site(t, { items: [entry(moon)] });
  const source = new AbortController();
  b.data.media = (_url, init) => awaitAbort(init.signal);
  const request = b.app.preloadAssets({ pack: 'multiplayer', signal: source.signal });
  await flush();
  assert.equal(getEventListeners(source.signal, 'abort').length, 1);
  assert.deepEqual(b.delays(), [12000]);
  b.advance(11999);
  assert.equal(b.calls.at(-1).init.signal.aborted, false);
  b.advance(1);
  assert.equal(b.calls.at(-1).init.signal.aborted, true);
  const result = await request;
  assert.equal(source.signal.aborted, false);
  assert.equal(result.failedFiles, 1);
  assert.deepEqual(result.failedPaths, [moon]);
  assert.equal(getEventListeners(source.signal, 'abort').length, 0);
  assert.equal(b.local.getItem(READY), null);
  assert.deepEqual(b.delays(), []);
});

for (const phase of ['before', 'between', 'inflight', 'failed-candidate']) {
  test('a user cancellation ' + phase + ' neither marks assets ready nor reports a failed item', async t => {
    const b = await site(t);
    const source = new AbortController();
    if (phase === 'before') source.abort();
    b.data.media = (_url, init) => {
      if (phase === 'failed-candidate') {
        source.abort();
        return new Response(null, { status: 503 });
      }
      return awaitAbort(init.signal);
    };
    const request = b.app.preloadAssets({ pack: 'multiplayer', concurrency: 1, signal: source.signal,
      onProgress(e) { if (e.currentFile && phase === 'between') source.abort(); } });
    await flush();
    if (phase === 'before' || phase === 'between') {
      assert.deepEqual(b.mediaUrls(), [], 'cancelling before transfer must not start a download');
    }
    if (phase === 'inflight') {
      assert.deepEqual(b.delays(), [12000]);
      source.abort();
      assert.equal(b.calls.at(-1).init.signal.aborted, true);
    }
    assert.equal(source.signal.aborted, true, 'the selected cancellation point must be reached');
    const result = await request;
    assert.equal(result.failedFiles, 0);
    assert.equal(result.doneFiles, 0);
    assert.equal(result.percent, 0);
    assert.equal(b.mediaUrls().length, ['inflight','failed-candidate'].includes(phase) ? 1 : 0);
    assert.deepEqual(b.delays(), []);
    assert.equal(b.local.getItem(READY), null);
  });
}

for (const [mode, workers] of [['desktop',6], ['narrow',4], ['coarse',4], ['broken',4], ['serial',1], ['fraction',2]]) {
  test('foreground worker limit in ' + mode + ' mode is ' + workers, async t => {
    const b = await site(t);
    if (mode === 'narrow') b.win.innerWidth = 900;
    if (mode === 'coarse') b.win.matchMedia = query => ({ matches: query === '(pointer: coarse)' });
    if (mode === 'broken') b.win.matchMedia = () => { throw Error('unsupported'); };
    const pending = Promise.withResolvers();
    b.data.media = () => pending.promise.then(() => payload());
    const paths = Array.from({ length: 9 }, (_, i) => './assets/sprites/' + i + '.png');
    const request = b.app.preloadAssets({ pack: 'map', extraPaths: paths,
      concurrency: mode === 'fraction' ? 2.8 : mode === 'serial' ? 0 : undefined });
    await flush();
    assert.equal(b.mediaUrls().length, workers);
    pending.resolve();
    const result = await request;
    assert.equal(result.doneFiles, 9);
    assert.deepEqual(b.mediaUrls(), paths);
  });
}

test('decode on demand affects visible images only and never starts audio or video playback', async t => {
  const b = await site(t, { browser: { images: true } });
  const pending = b.app.preloadAssets({ pack: 'map', extraPaths: [moon, tune, movie], decodeImages: true });
  await flush();
  assert.deepEqual(b.urls(), [moon]);
  b.requests[0].complete = true;
  b.requests[0].succeed(20, 10);
  const result = await pending;
  assert.equal(result.doneFiles, 3);
  assert.equal(b.cache.hasDecodedImage(moon), true);
  assert.equal(b.cache.hasDecodedImage(movie), false);
});
