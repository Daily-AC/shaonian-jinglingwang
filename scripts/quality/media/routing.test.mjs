import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BACKUP, CONFIG, EDGE, browser, readyAfterEvents, router } from './browser.mjs';

const png = './assets/maps/cloud.png';
const edgePng = EDGE + '/maps/cloud.png?v=r7';
const backupPng = BACKUP + '/maps/cloud.png';
const localPng = png + '?v=r7';

test('routes static media only, preserving paths and skipping non-range streams', async () => {
  const media = await router({
    ...CONFIG, VITE_CDN_BASE: 'https://unused.invalid/', VITE_ASSET_VERSION: ' r7  ',
  });
  assert.equal(media.CDN_BASE, EDGE);
  assert.equal(media.ASSET_VERSION, 'r7');
  assert.deepEqual(media.getAssetMirrors(), [
    { id: 'edge', label: 'Edge', baseUrl: EDGE, webp: false, range: true, queryVer: true },
    { id: 'backup', label: 'Backup', baseUrl: BACKUP, webp: false, range: false, queryVer: false },
  ]);
  const paths = [
    'maps/backdrop.jpg', 'sprites/pet.jpeg', 'npcs/healer.JPEG', 'items/bag.GIF',
    'ui/icons.WebP', 'v2/hud/frame.PNG', 'audio/title.woff2', 'video/thumb.png',
    'probe.png', 'probe.webp',
  ];
  for (const rel of paths) {
    const path = './assets/' + rel;
    const fastest = EDGE + '/' + rel + '?v=r7';
    assert.deepEqual(media.getAssetCandidates(path), [fastest, BACKUP + '/' + rel, path + '?v=r7']);
    assert.equal(media.resolveAssetUrl(path), fastest);
    assert.equal(media.assetUrl(path), fastest);
    assert.equal(media.resolveAssetUrl(path, 'https://custom.invalid////'), 'https://custom.invalid/' + rel);
    assert.equal(media.resolveAssetUrl(path, ''), path + '?v=r7');
  }
  for (const rel of ['audio/ui.mp3', 'audio/step.M4a', 'video/level.MP4']) {
    const path = './assets/' + rel;
    assert.deepEqual(media.getAssetCandidates(path), [EDGE + '/' + rel + '?v=r7', path + '?v=r7']);
  }
  media.setPreferredMirror('backup');
  assert.deepEqual(media.getAssetCandidates('./assets/audio/ui.mp3'), [
    BACKUP + '/audio/ui.mp3', EDGE + '/audio/ui.mp3?v=r7', './assets/audio/ui.mp3?v=r7',
  ]);
  for (const path of [
    '', 'x/assets/maps/img.png', '/assets/maps/image.png', 'https://other.invalid/f.jpg',
    './assets/some/file.png', './assets/probeXpng', './assets/probe.jpg', './assets/probe.png.jpg',
    './assets/items.png', './assets/maps/a.js', './assets/ui/data.mjs', './assets/maps/index.html',
    './assets/ui/font.woff', './assets/ui/main.css', './assets/video/data.json', './assets/probe.png?v=r7',
    './assets/maps/imgXpng', './assets/Maps/logo.svg', './assets/maps/clip.mp4.gif.css',
    './assets/sprites/guest.png#id', './assets/ui/a.png.bad',
  ]) {
    assert.deepEqual(media.getAssetCandidates(path), [path], path);
    assert.equal(media.resolveAssetUrl(path), path);
    assert.equal(media.resolveAssetUrl(path, 'https://any.invalid'), path);
  }
});

test('a blank mirror list falls back to a trimmed legacy base and versioned same-origin URL', async () => {
  const media = await router({
    VITE_ASSET_MIRRORS: '   ', VITE_CDN_BASE: '  http://legacy.invalid/image////  ',
    VITE_ASSET_VERSION: 'A / 春',
  });
  assert.equal(media.CDN_BASE, 'http://legacy.invalid/image');
  assert.deepEqual(media.getAssetCandidates(png), [
    'http://legacy.invalid/image/maps/cloud.png', png + '?v=A%20%2F%20%E6%98%A5',
  ]);
  assert.equal(media.getAssetRouterSnapshot().activeMirrorId, 'cdn');
  const queryProxy = await router({
    VITE_ASSET_MIRRORS: 'res|Gateway|https://gw.invalid/fetch?path=|qv',
    VITE_ASSET_VERSION: '42',
  });
  assert.equal(queryProxy.assetUrl(png), 'https://gw.invalid/fetch?path=/maps/cloud.png&v=42');
});

test('canonicalization accepts declared origins only, strips query and fragment, and honors native WebP', async (t) => {
  const media = await router(CONFIG);
  const origin = 'https://game.invalid';
  assert.equal(media.identifyMirrorFromUrl(origin + '/assets/maps/cloud.png'), null);
  assert.equal(media.extractCanonicalAssetPath(origin + '/assets/maps/cloud.png'), null);
  browser(t);
  const cases = [
    ['./assets/maps/cloud.png?x=1#2', 'origin'],
    ['/assets/maps/cloud.png#important', 'origin'],
    [origin + '/assets/maps/cloud.png', 'origin'],
    [EDGE + '/maps/cloud.png?size=99', 'edge'],
    [BACKUP + '/maps/cloud.png', 'backup'],
  ];
  for (const [url, id] of cases) {
    assert.equal(media.identifyMirrorFromUrl(url), id);
    assert.equal(media.extractCanonicalAssetPath(url), png);
    const alt = url.replace('.png', '.WeBp');
    assert.equal(media.extractCanonicalAssetPath(alt), png);
    assert.equal(media.extractCanonicalAssetPath(alt, false), './assets/maps/cloud.WeBp');
  }
  for (const url of ['', 'data:image/png;base64,AA==', EDGE + 'plus/maps/cloud.png',
    origin + '/bad/assets/maps/cloud.png', '/other/icon.jpg', 'https://other.invalid/a.png']) {
    assert.equal(media.identifyMirrorFromUrl(url), null);
    assert.equal(media.extractCanonicalAssetPath(url), null);
  }
  for (const url of [EDGE + '/', '/assets/', './assets/', './assets/maps/play.js', EDGE + '/other/a.png']) {
    assert.equal(media.extractCanonicalAssetPath(url), null);
  }
  const localArt = [
    './assets/maps/battle_route11_windmill.75d54a7f.jpg',
    './assets/maps/festival-garden.webp', './assets/maps/festival-night.webp',
    './assets/maps/festival-summit.webp', './assets/sprites/festival-cloud.webp',
    './assets/sprites/festival-lanterns.webp', './assets/ui/festival-lettering.webp',
    './assets/ui/festival-poster.webp',
  ];
  for (const path of localArt) {
    assert.deepEqual(media.getAssetCandidates(path), [path + '?v=r7']);
    assert.equal(media.extractCanonicalAssetPath(path + '?t=0'), path);
    assert.equal(media.getNextAssetFallback(path + '?v=r7'), null);
  }
  assert.equal(media.getAssetCandidates('./assets/maps/map_shanbei.jpg')[0], EDGE + '/maps/map_shanbei.jpg?v=r7');
  for (const rel of ['items/festival-hat.webp', 'maps/festival-.webp', 'ui/festival-7.webp',
    'sprites/festival-Upper.webp', 'maps/festival-dayXwebp', 'maps/festival-a.webp.jpg']) {
    const candidates = media.getAssetCandidates('./assets/' + rel);
    if (rel.endsWith('Xwebp')) assert.equal(media.extractCanonicalAssetPath('./assets/' + rel), null);
    else assert.equal(candidates[0], EDGE + '/' + rel + '?v=r7');
  }
});

test('specific and automatic fallbacks stop at the original asset', async () => {
  const media = await router(CONFIG);
  assert.equal(media.getNextAssetFallback(edgePng), backupPng);
  assert.equal(media.getNextAssetFallback(backupPng), localPng);
  assert.equal(media.getNextAssetFallback(localPng), null);
  assert.equal(media.toLocalAssetFallback(EDGE + '/maps/cloud.png?other=4#test'), backupPng);
  assert.equal(media.getNextAssetFallback('https://other.invalid/guest.png'), null);
  assert.equal(media.getNextAssetFallback(edgePng, './assets/maps/script.mjs'), backupPng);
  assert.equal(media.getNextAssetFallback(edgePng, './assets/npcs/house.png'), './assets/npcs/house.png?v=r7');
  assert.equal(media.getNextAssetFallback('./assets/npcs/house.jpg', png), null);
  assert.equal(media.getNextAssetFallback('https://other.invalid/maps/cloud.png', png), null);
  media.setPreferredMirror('origin');
  assert.deepEqual(media.getAssetCandidates(png), [localPng]);
  assert.equal(media.toLocalAssetFallback(edgePng), localPng);
  assert.equal(media.getNextAssetFallback(backupPng, png), localPng);
});

test('browser comparisons use fully resolved URLs and handle malformed URLs', async (t) => {
  const media = await router(CONFIG);
  browser(t);
  assert.equal(media.getNextAssetFallback('http://[invalid', png), null);
  assert.equal(media.getNextAssetFallback('https://game.invalid/assets/maps/cloud.png?v=r7'), null);
  assert.equal(media.getNextAssetFallback(EDGE + '/maps/cloud.png?other=4'), localPng);
  assert.equal(media.getNextAssetFallback('/assets/maps/cloud.png'), null);
  const img = { src: 'https://game.invalid/assets/maps/cloud.png?v=r7', getAttribute: () => null, dataset: {} };
  assert.equal(media.applyLocalAssetFallback(img), false);
  assert.deepEqual(img.dataset, { assetCanon: png, assetFallbackIdx: '3', cdnFallbackApplied: '1' });
});

test('rejects unrelated prefixes, nested asset-like names and executable suffixes', async () => {
  const r = await router(CONFIG);
  assert.deepEqual(r.parseMirrorSpecs('xhttps://example.invalid'), []);
  assert.deepEqual(r.parseMirrorSpecs('', '//archive.invalid/https://other.invalid'), []);
  assert.deepEqual(r.parseMirrorSpecs('one|https://archive.invalid/https://other.invalid'), [
    { id: 'one', label: 'one', baseUrl: 'https://archive.invalid/https://other.invalid', webp: false, range: false, queryVer: false },
  ]);
  for (const name of [
    'other./assets/maps/festival-air.webp', './assets/drafts/./assets/maps/festival-air.webp',
    './ASSETS/ui/logo.png', './assets/ui/logo.png.exe', './assets/ui/movie.mp4.json',
  ]) {
    assert.deepEqual(r.getAssetCandidates(name), [name]);
    assert.equal(r.resolveAssetUrl(name, 'https://proxy.invalid/'), name);
  }
  const poster = './assets/video/landing.mp4.png';
  assert.deepEqual(r.getAssetCandidates(poster), [
    EDGE + '/video/landing.mp4.png?v=r7', BACKUP + '/video/landing.mp4.png', poster + '?v=r7',
  ]);
  for (const name of ['cloud.webp.png', 'cloud.png.jpg', 'cloud.webp.jpg']) {
    const path = './assets/ui/' + name;
    assert.equal(r.extractCanonicalAssetPath(path), path);
  }
  assert.equal(r.extractCanonicalAssetPath('./assets/ui/cloud.webp.webp'), './assets/ui/cloud.webp.png');
});

test('honors an explicit legacy default, but disables routing on invalid explicit mirror syntax', async () => {
  const legacy = await router({ VITE_CDN_BASE: 'https://legacy.invalid////' });
  assert.equal(legacy.assetUrl(png), 'https://legacy.invalid/maps/cloud.png');
  const disabled = await router({ VITE_ASSET_MIRRORS: 'invalid', VITE_CDN_BASE: ' https://legacy.invalid//// ' });
  assert.equal(disabled.CDN_BASE, 'https://legacy.invalid');
  assert.equal(disabled.assetUrl(png), png);
});

test('a media context without a document location still handles relative aliases', async t => {
  const r = await router(CONFIG);
  const b = browser(t);
  delete b.win.location;
  assert.equal(r.getNextAssetFallback(EDGE + '/maps/cloud.png#unused'), backupPng);
  assert.equal(r.identifyMirrorFromUrl('https://game.invalid/assets/ui/icon.png'), null);
  assert.equal(r.extractCanonicalAssetPath('https://game.invalid/assets/ui/icon.png'), null);
  assert.equal(r.identifyMirrorFromUrl('/assets/ui/icon.png'), 'origin');
});

test('neither the shape nor the length of an unrelated origin implies membership', async t => {
  const r = await router(CONFIG);
  browser(t);
  assert.equal(r.extractCanonicalAssetPath('https://fake.invalid/assets/maps/cloud.png'), null);
  assert.equal(r.extractCanonicalAssetPath('https://game.invalid/others/maps/cloud.png'), null);
  assert.equal(r.extractCanonicalAssetPath('https://game.invalid/assets/maps/cloud.png'), png);
});

test('only the terminal PNG extension can be upgraded', async (t) => {
  const r = await router({ VITE_ASSET_LOCAL_WEBP: '1' });
  const b = browser(t);
  const ready = r.initAssetRouter();
  b.requests[0].succeed();
  await readyAfterEvents(r, ready);
  const path = './assets/maps/scene.png.png';
  assert.deepEqual(r.getAssetCandidates(path), ['./assets/maps/scene.png.webp', path]);
  assert.deepEqual(r.getAssetCandidates('./assets/maps/scene.png.jpg'), ['./assets/maps/scene.png.jpg']);
});

test('an explicitly pinned mirror can be restored to automatic ranking without dropping any IDs', async () => {
  const r = await router({ VITE_ASSET_MIRRORS: 'edge|' + EDGE + ', auto|' + BACKUP });
  assert.deepEqual(r.getAssetRouterSnapshot().rankedOrder, ['edge', 'auto', 'origin']);
  assert.deepEqual(r.setPreferredMirror('origin').rankedOrder, ['origin', 'edge', 'auto']);
  assert.deepEqual(r.setPreferredMirror('auto').rankedOrder, ['edge', 'auto', 'origin']);
});

test('a malformed mirror URL can advance on an exact match but cannot alias another request', async t => {
  const bad = 'https://[invalid';
  const r = await router({ VITE_ASSET_MIRRORS: 'one|' + bad + ',backup|' + BACKUP });
  browser(t);
  const invalid = bad + '/maps/cloud.png';
  assert.equal(r.getNextAssetFallback(invalid), backupPng);
  assert.equal(r.getNextAssetFallback(invalid + '?alternate=true'), png);
});
