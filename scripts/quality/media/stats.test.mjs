import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG, EDGE, blocked, flush, readyAfterEvents, storage } from './browser.mjs';
import { BYTES, MEDIA, READY, boot, entry, manifest, moon, movie, requestKey, site, tune, version } from './site.mjs';

test('a map selects only actual sprite variants and safe NPC identifiers, preserving first appearance', async t => {
  const { app } = await site(t, { env: CONFIG });
  const common = {
    bgImage: ' /assets/maps/room.jpg?size=2#night ',
    npcs: ['player', 'narrator', ' trainer-1 ', 'trainer-1', '../admin', 'two words', ' ', 'B_2', undefined]
      .map(npcKey => ({ npcKey })),
    wildSpawns: [' huobaotu ', 'deleted', ' ', undefined, 'huobaotu', 'baibaicao'].map(speciesId => ({ speciesId })),
    displaySprites: [
      { speciesId: 'huobaotu' }, { speciesId: ' huobaotu ', isShiny: true },
      { speciesId: 'deleted' }, { speciesId: ' ' }, {}, { speciesId: 'dianmiemie' },
    ],
  };
  const expected = [
    './assets/maps/room.jpg', './assets/npcs/trainer-1.png', './assets/npcs/B_2.png',
    './assets/sprites/huobaotu.png', './assets/sprites/baibaicao.png', './assets/sprites/huobaotu_shiny.png',
    './assets/sprites/dianmiemie.png',
  ];
  assert.deepEqual(app.getMapAssetPaths(common), expected);
  assert.deepEqual(app.getMapAssetPaths({ ...common, bgImage: EDGE + '/maps/room.jpg#day' }), expected);
  for (const bgImage of ['', '  ', 'https://other.invalid/maps/room.jpg']) {
    assert.deepEqual(app.getMapAssetPaths({ bgImage, npcs: [], wildSpawns: [] }), []);
  }
});

test('the startup pack includes the title, controls and both festival originals exactly once', async t => {
  const { app } = await site(t);
  assert.equal(app.MEDIA_CACHE_NAME, MEDIA);
  assert.equal(app.FESTIVAL_POSTER, './assets/ui/festival-poster.webp');
  assert.equal(app.FESTIVAL_LETTERING, './assets/ui/festival-lettering.webp');
  const [poster, lettering, logo, dock, start, ...links] = app.SPLASH_BOOT_ASSET_PATHS;
  assert.deepEqual([poster, lettering], [app.FESTIVAL_POSTER, app.FESTIVAL_LETTERING]);
  assert.match(logo, /game_logo/);
  assert.match(dock, /dock_base/);
  assert.match(start, /btn_start/);
  assert.deepEqual(links.map(path => /btn_([a-z_]+)\./.exec(path)[1]), [
    'fav_bubble', 'fav_plaque', 'desktop_bubble', 'desktop_plaque',
    'register_bubble', 'register_plaque', 'parents_bubble', 'parents_plaque',
  ]);
  assert.equal(new Set(app.SPLASH_BOOT_ASSET_PATHS).size, 13);
});

test('inspection counts the current pack, ignores videos and bad cache keys, and heals evictions', async t => {
  const b = await site(t);
  const { app } = b;
  const splash = app.SPLASH_BOOT_ASSET_PATHS;
  b.data.manifest = manifest([entry(splash[0], 36, 'boot'), entry(boot, 16, 'boot'),
    entry(moon, 12), entry(tune, 24), entry(movie, 8096, 'video')]);
  const oldKeys = b.cacheStorage.keys;
  b.cacheStorage.keys = async () => [{ url: 'invalid' }, ...await oldKeys()];
  const initial = {
    supported: true, manifestVersion: version, bootTotal: 14, bootCached: 0,
    bootBytes: 52, mpTotal: 2, mpCached: 0, mpBytes: 36,
    allReady: false, mpReady: false, bootReady: false,
  };
  assert.deepEqual(await app.inspectCacheStats(), initial);
  assert.deepEqual(b.opened, [MEDIA]);
  for (const path of [...splash, boot, moon, tune, movie]) b.entries.set(requestKey(path), null);
  assert.deepEqual(await app.inspectCacheStats(), {
    ...initial, bootCached: 14, mpCached: 2, bootReady: true, mpReady: true, allReady: true,
  });
  assert.deepEqual(JSON.parse(b.local.getItem(READY)), { boot: version, multiplayer: version });
  b.entries.delete(requestKey(splash[2]));
  b.entries.delete(requestKey(tune));
  assert.deepEqual(await app.inspectCacheStats(), { ...initial, bootCached: 13, mpCached: 1 });
  assert.equal(b.local.getItem(READY), null);
  b.entries.set(requestKey(tune), null);
  assert.equal((await app.inspectCacheStats()).mpReady, true);
  assert.deepEqual(JSON.parse(b.local.getItem(READY)), { multiplayer: version });
  assert.deepEqual(b.mediaUrls(), []);
  assert.equal(b.fetches().length, 1);
});

test('known asset size changes force refresh without expiring untracked or unchanged media', async t => {
  const paths = [boot, moon, tune];
  const local = storage({ [BYTES]: JSON.stringify({ [boot]: 7, [moon]: 3, [tune]: 11 }) });
  const b = await site(t, { cached: paths, browser: { local } });
  const { app } = b;
  const stats = await app.inspectCacheStats();
  assert.equal(stats.bootCached, 1);
  assert.equal(stats.mpCached, 1);
  assert.equal(stats.mpReady, false);
  const snap = await app.preloadAssets({ pack: 'multiplayer' });
  assert.equal(snap.cachedHits, 1);
  assert.deepEqual(b.mediaUrls(), [moon]);
  assert.deepEqual(JSON.parse(local.getItem(BYTES)), { [boot]: 7, [moon]: 6, [tune]: 11 });
  const before = local.writes.filter(k => k === BYTES).length;
  const retry = await app.preloadAssets({ pack: 'multiplayer' });
  assert.equal(retry.cachedHits, 2);
  assert.equal(local.writes.filter(k => k === BYTES).length, before);
  assert.equal((await app.inspectCacheStats()).mpReady, true);
});

test('mirror WebP and original pathnames both count as hits; cache keys stay on the game origin', async t => {
  const b = await site(t, { env: { ...CONFIG, VITE_ASSET_LOCAL_WEBP: '1' }, browser: { images: true } });
  const ready = b.router.initAssetRouter();
  b.requests[0].succeed();
  b.requests[1].fail();
  b.requests[2].fail();
  b.advance(121);
  b.requests[3].succeed();
  await readyAfterEvents(b.router, ready);
  b.entries.set(requestKey('./assets/ui/sign.webp'), null);
  assert.equal((await b.app.inspectCacheStats()).bootCached, 1);
  b.entries.delete(requestKey('./assets/ui/sign.webp'));
  b.entries.set(requestKey(boot), null);
  assert.equal((await b.app.inspectCacheStats()).bootCached, 1);
  assert.deepEqual(b.mediaUrls(), []);
});

test('unavailable or malformed storage and missing browser caches do not block game downloads', async t => {
  const b = await site(t, { supported: false, browser: { local: blocked, session: blocked } });
  assert.deepEqual(await b.app.inspectCacheStats(), {
    supported: false, manifestVersion: version, bootTotal: 14, bootCached: 0, bootBytes: 7,
    mpTotal: 2, mpCached: 0, mpBytes: 17, allReady: false, mpReady: false, bootReady: false,
  });
  const snap = await b.app.preloadAssets({ pack: 'multiplayer' });
  assert.deepEqual([snap.doneFiles, snap.cachedHits, snap.failedFiles, snap.networkBytes], [2, 0, 0, 8]);
  assert.equal(b.app.isPackMarkedReady('multiplayer'), false);
  assert.deepEqual(b.opened, []);
});

test('reads a valid session record when local storage is corrupt; only one verification runs per clear', async t => {
  const b = await site(t, { browser: {
    local: storage({ [READY]: 'not JSON' }),
    session: storage({ [READY]: JSON.stringify({ boot: version, multiplayer: version }) }),
  } });
  assert.equal(b.app.isPackMarkedReady('boot'), true);
  assert.equal(b.app.isPackMarkedReady('multiplayer'), true);
  await flush();
  assert.deepEqual(b.opened, [MEDIA]);
  assert.equal(b.app.isPackMarkedReady('boot'), false);
  assert.equal(b.app.isPackMarkedReady('multiplayer'), false);
  assert.equal(b.session.getItem(READY), null);
  await b.app.clearAssetCache();
  b.local.setItem(READY, JSON.stringify({ boot: version }));
  assert.equal(b.app.isPackMarkedReady('boot'), true);
  await flush();
  assert.deepEqual(b.opened, [MEDIA, MEDIA]);
  assert.equal(b.app.isPackMarkedReady('boot'), false);
});

test('only a matching build prefix counts before the exact manifest is available', async t => {
  const b = await site(t, { env: { VITE_ASSET_VERSION: 'r7' }, supported: false });
  const mark = value => b.local.setItem(READY, JSON.stringify({ boot: value }));
  for (const [value, valid] of [['r7', true], ['r7-preview', true], ['r71', false], ['r6', false], [4, false], ['', false]]) {
    mark(value);
    assert.equal(b.app.isPackMarkedReady('boot'), valid);
  }
  assert.deepEqual(b.fetches(), []);
  await b.app.loadAssetManifest();
  mark('r7-preview');
  assert.equal(b.app.isPackMarkedReady('boot'), false);
  mark(version);
  assert.equal(b.app.isPackMarkedReady('boot'), true);
  assert.equal(b.app.isPackMarkedReady('multiplayer'), false);
});

test('storage recovery skips arrays, nonobjects, nonfinite or negative sizes and keeps zeroes', async t => {
  const b = await site(t, { cached: [moon, tune] });
  for (const raw of ['[]', '2', 'null', '{"boot":true,"multiplayer":-2}']) {
    b.local.setItem(READY, raw);
    assert.equal(b.app.isPackMarkedReady('boot'), false);
    assert.equal(b.app.isPackMarkedReady('multiplayer'), false);
  }
  for (const raw of ['[]', 'false', 'null', '{"./assets/maps/moon.jpg":-1}',
    '{"./assets/maps/moon.jpg":"6"}', '{"./assets/maps/moon.jpg":1e500}']) {
    b.local.setItem(BYTES, raw);
    assert.equal((await b.app.inspectCacheStats()).mpCached, 2);
  }
  b.local.setItem(BYTES, JSON.stringify({ [moon]: 0, [tune]: 11 }));
  assert.equal((await b.app.inspectCacheStats()).mpCached, 1);
  b.data.manifest = manifest([entry(moon, 0)]);
  await b.app.loadAssetManifest({ force: true });
  assert.equal((await b.app.inspectCacheStats()).mpCached, 1);
});

test('cache access exceptions fall back to a clean scan or a session-local marker', async t => {
  const b = await site(t, { items: [entry(moon)], browser: { local: blocked } });
  b.entries.set(requestKey(moon), null);
  assert.equal((await b.app.inspectCacheStats()).mpReady, true);
  assert.deepEqual(JSON.parse(b.session.getItem(READY)), { multiplayer: version });
  b.cacheStorage.keys = async () => { throw Error('unreadable'); };
  assert.equal((await b.app.inspectCacheStats()).mpReady, false);
  assert.equal(b.session.getItem(READY), null);
  b.caches.open = async () => { throw Error('cannot open'); };
  assert.equal((await b.app.inspectCacheStats()).mpCached, 0);
  Object.defineProperty(b.win, 'localStorage', { get() { throw Error('denied'); } });
  Object.defineProperty(b.win, 'sessionStorage', { get() { throw Error('denied'); } });
  assert.equal(b.app.isPackMarkedReady('multiplayer'), false);
  assert.equal((await b.app.inspectCacheStats()).mpReady, false);
});

test('corrupt records cannot publish a ready flag when serialization is unavailable', async t => {
  const b = await site(t, { cached: [moon, tune] });
  await b.app.loadAssetManifest();
  const bad = t.mock.method(JSON, 'stringify', () => { throw Error('No serialization'); });
  let result;
  try {
    result = await b.app.inspectCacheStats();
  } finally {
    bad.mock.restore();
  }
  assert.equal(result.mpReady, true);
  assert.deepEqual(b.local.writes, []);
  assert.deepEqual(b.session.writes, []);
});
