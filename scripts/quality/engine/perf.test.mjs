import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  WORLD_WIDTH,
  WORLD_HEIGHT,
  HD_WIDTH,
  HD_HEIGHT,
  HD_SCALE_X,
  HD_SCALE_Y,
  ENTITY_SCALE,
  worldToHd,
  hdToWorld,
  computeStageScale,
  getRenderDpr,
} from '../../../src/engine/stageScale.ts';
import * as shared from '../../../src/engine/perfProfile.ts';
import { browserGlobals, events } from './browser.mjs';

function browser(t, extra = {}) {
  const storage = new Map();
  const attrs = new Map();
  const writes = [];
  const pointer = { ...events(), matches: false };
  const root = {
    getAttribute: (key) => attrs.get(key),
    setAttribute(key, value) {
      attrs.set(key, value);
      writes.push(key);
    },
  };
  const window = {
    ...events(),
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 2,
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
    matchMedia: (q) => (q === '(pointer: coarse)' ? pointer : { matches: false }),
    ...extra,
  };
  const navigator = { userAgent: 'Desktop', maxTouchPoints: 0, hardwareConcurrency: 8 };
  browserGlobals(t, { window, navigator, document: { documentElement: root } });
  return { window, navigator, storage, attrs, writes, pointer };
}

test('world coordinates invert exactly at center and stage scale rounds down at the device boundaries', () => {
  assert.deepEqual([WORLD_WIDTH, WORLD_HEIGHT, HD_WIDTH, HD_HEIGHT], [960, 560, 1280, 720]);
  assert.deepEqual([HD_SCALE_X, HD_SCALE_Y, ENTITY_SCALE], [4 / 3, 9 / 7, 9 / 7]);
  assert.deepEqual(worldToHd(480, 280), { x: 640, y: 360 });
  assert.deepEqual(hdToWorld(1280, 720), { x: 960, y: 560 });
  for (const [x, y] of [
    [123, 345],
    [0, 0],
    [-8, 4.25],
  ]) {
    const hd = worldToHd(x, y);
    const world = hdToWorld(hd.x, hd.y);
    assert.ok(Math.abs(world.x - x) < 1e-9 && Math.abs(world.y - y) < 1e-9);
  }
  for (const [w, h, pad, expected] of [
    [1280, 900, undefined, 1],
    [1920, 720, undefined, 1],
    [1296, 736, undefined, 1],
    [1440, 900, 0, 1.125],
    [1440, 900, 16, 1.1125],
    [1920, 1080, 0, 1.5],
    [390, 844, undefined, 0.3046],
    [844, 390, undefined, 0.5416],
    [375, 812, undefined, 0.2929],
    [10, 10, undefined, 0.2],
    [NaN, 430, undefined, 1],
    [Infinity, Infinity, undefined, 1],
  ])
    assert.equal(computeStageScale(w, h, pad), expected);
  for (let width = 256; width <= 1024; width++) {
    const scaled = computeStageScale(width, 900) * 1280;
    assert.ok(scaled <= width + 1e-9 && width - scaled < 0.128, 'width ' + width);
  }
});

test('non-browser renderers use the HD default without a storage or DOM dependency', (t) => {
  browserGlobals(t, { window: undefined, navigator: undefined, document: undefined });
  assert.equal(shared.PERF_STORAGE_KEY, 'snjlw_perf_mode_v1');
  assert.equal(getRenderDpr(), 2);
  assert.equal(shared.resolvePerfTier('auto', true), 'balanced');
  assert.deepEqual(shared.getPerfSnapshot(), {
    preference: 'auto',
    tier: 'ultra',
    isMobile: false,
    orientation: 'landscape',
    targetFps: 60,
    frameIntervalMs: 16.67,
    dprCap: 2,
    effectiveDpr: 2,
    reduceParticles: false,
    reduceShadows: false,
    stageScale: 1,
  });
  const release = shared.initPerfProfile();
  assert.equal(shared.setPerfPreference('balanced').tier, 'balanced');
  release();
  shared.setPerfPreference('auto');
});

test('mobile detection respects pointer, viewport, mobile webviews and restricted media queries', (t) => {
  const { window, navigator, pointer } = browser(t);
  assert.equal(shared.detectIsMobileDevice(), false);
  pointer.matches = true;
  assert.equal(shared.detectIsMobileDevice(), true);
  pointer.matches = false;
  window.innerHeight = 620;
  assert.equal(shared.detectIsMobileDevice(), false);
  navigator.maxTouchPoints = 1;
  assert.equal(shared.detectIsMobileDevice(), true);
  window.innerHeight = 621;
  assert.equal(shared.detectIsMobileDevice(), false);
  window.innerWidth = 0;
  assert.equal(shared.detectIsMobileDevice(), false);
  window.innerWidth = 1440;
  window.innerHeight = undefined;
  assert.equal(shared.detectIsMobileDevice(), false);
  window.matchMedia = () => {
    throw new Error('unsupported');
  };
  for (const ua of ['Android', 'iphone', 'iPad', 'iPod', 'Mobile', 'HarmonyOS', 'MicroMessenger', 'QQ/10']) {
    navigator.userAgent = 'browser ' + ua;
    assert.equal(shared.detectIsMobileDevice(), true, ua);
  }
  navigator.userAgent = 'QQ';
  assert.equal(shared.detectIsMobileDevice(), false);
  window.matchMedia = undefined;
  navigator.userAgent = undefined;
  assert.equal(shared.detectIsMobileDevice(), false);
  delete globalThis.navigator;
  assert.equal(shared.detectIsMobileDevice(), false);
});

test('automatic profiles use the smaller dimension and low core count independently', (t) => {
  const { window, navigator } = browser(t);
  for (const [width, height, cores, tier] of [
    [430, 800, 12, 'saver'],
    [800, 430, 12, 'saver'],
    [431, 800, 5, 'balanced'],
    [800, 431, 4, 'saver'],
    [800, 610, 1, 'saver'],
    [720, 720, 0, 'balanced'],
    [720, 720, -1, 'balanced'],
    [0, 0, '4', 'balanced'],
    [640, 480, undefined, 'balanced'],
  ]) {
    window.innerWidth = width;
    window.innerHeight = height;
    navigator.hardwareConcurrency = cores;
    assert.equal(shared.resolvePerfTier('auto', true), tier);
    assert.equal(shared.resolvePerfTier('auto', false), 'ultra');
    assert.equal(shared.resolvePerfTier('ultra', true), 'ultra');
  }
  assert.equal(shared.detectScreenOrientation(), 'landscape');
  window.innerWidth = 480;
  assert.equal(shared.detectScreenOrientation(), 'landscape');
  window.innerHeight = 481;
  assert.equal(shared.detectScreenOrientation(), 'portrait');
});

test('DPR quantizes to eighths and clamps separately on low- and high-density screens', (t) => {
  const { window, pointer } = browser(t);
  pointer.matches = true;
  for (const [mode, raw, minimum, cap, effective] of [
    ['saver', 1, 0.875, 1.125, 1.125],
    ['saver', 2, 1, 1.375, 1.375],
    ['balanced', 1, 1, 1.5, 1.5],
    ['balanced', 2, 1.125, 1.625, 1.625],
    ['ultra', 1, 1.25, 2, 2],
    ['ultra', 3, 1.25, 2, 2],
  ]) {
    window.devicePixelRatio = raw;
    const snapshot = shared.setPerfPreference(mode);
    assert.equal(snapshot.preference, mode);
    assert.equal(snapshot.dprCap, cap);
    assert.equal(snapshot.targetFps, mode === 'ultra' ? 60 : 30);
    assert.equal(snapshot.frameIntervalMs, mode === 'ultra' ? 16.67 : 33.33);
    assert.equal(snapshot.reduceParticles, mode !== 'ultra');
    assert.equal(snapshot.reduceShadows, mode !== 'ultra');
    assert.equal(getRenderDpr(0.1), minimum);
    assert.equal(getRenderDpr(8), effective);
  }
  shared.setPerfPreference('balanced');
  window.devicePixelRatio = 2;
  assert.equal(getRenderDpr(0.65625), 1.375);
  assert.equal(getRenderDpr(0.65), 1.25);
  for (const dpr of [NaN, 0, -1, Infinity, undefined]) {
    window.devicePixelRatio = dpr;
    assert.equal(shared.getPerfSnapshot().dprCap, 1.625);
  }
  pointer.matches = false;
  assert.equal(shared.getPerfSnapshot().reduceShadows, false);
  shared.setPerfPreference('ultra');
  assert.equal(getRenderDpr(0.1), 2);
  shared.setPerfPreference('auto');
});

test('scale estimation, invalid overrides and listener deduplication handle even rapid resizes', async (t) => {
  const { window, pointer } = browser(t, { innerWidth: 640, innerHeight: 700 });
  const p = await import('../../../src/engine/perfProfile.ts?scale');
  assert.equal(p.getCurrentStageScale(), 0.5);
  window.innerHeight = 180;
  assert.equal(p.getCurrentStageScale(), 0.25);
  window.innerHeight = 8;
  assert.equal(p.getCurrentStageScale(), 0.2);
  window.innerHeight = window.innerWidth = 0;
  assert.equal(p.getCurrentStageScale(), 1);
  pointer.matches = true;
  p.setPerfPreference('balanced');
  const seen = [];
  const ignore = p.subscribePerfProfile(() => {
    throw new Error('failed subscriber');
  });
  const off = p.subscribePerfProfile((s) => seen.push(s.stageScale));
  p.setCurrentStageScale(0.75);
  p.setCurrentStageScale(0.75);
  p.setCurrentStageScale(0.7505);
  assert.deepEqual(seen, [0.75]);
  assert.equal(p.getCurrentStageScale(), 0.7505);
  for (const scale of [0, -1, NaN, Infinity]) {
    p.setCurrentStageScale(scale);
    assert.equal(p.getCurrentStageScale(), 0.7505);
    assert.equal(p.computeEffectiveCanvasDpr(scale), 1.5);
  }
  p.setCurrentStageScale(0.01);
  p.setCurrentStageScale(5);
  assert.deepEqual(seen, [0.75, 0.1, 4]);
  off();
  ignore();
  p.setCurrentStageScale(1);
  assert.deepEqual(seen, [0.75, 0.1, 4]);
});

test('browser settings preserve a local choice after storage denial, then accept a new stored choice', async (t) => {
  const { window, storage } = browser(t);
  storage.set(shared.PERF_STORAGE_KEY, 'saver');
  const p = await import('../../../src/engine/perfProfile.ts?storage');
  assert.equal(p.getPerfPreference(), 'saver');
  storage.set(shared.PERF_STORAGE_KEY, 'balanced');
  assert.equal(p.getPerfPreference(), 'balanced');
  storage.set(shared.PERF_STORAGE_KEY, 'invalid');
  assert.equal(p.getPerfPreference(), 'balanced');
  const usable = window.localStorage;
  window.localStorage = {
    setItem() {
      throw new Error('quota');
    },
    getItem() {
      return 'auto';
    },
  };
  assert.equal(p.setPerfPreference('ultra').tier, 'ultra');
  assert.equal(p.getPerfPreference(), 'ultra');
  window.localStorage = usable;
  p.setPerfPreference('invalid');
  assert.equal(storage.get(shared.PERF_STORAGE_KEY), 'auto');
  storage.set(shared.PERF_STORAGE_KEY, 'saver');
  assert.equal(p.getPerfPreference(), 'saver');
  window.localStorage = {
    getItem() {
      throw new Error('private');
    },
  };
  assert.equal(p.getPerfPreference(), 'saver');
  window.localStorage = undefined;
  assert.equal(p.setPerfPreference('balanced').preference, 'balanced');
  assert.equal(p.getPerfPreference(), 'balanced');
});

test('resize, orientation, storage and coarse-pointer events update attributes once and unsubscribe on exit', async (t) => {
  const { window, pointer, attrs, writes, storage } = browser(t);
  const p = await import('../../../src/engine/perfProfile.ts?events');
  const seen = [];
  const off = p.subscribePerfProfile((s) => seen.push([s.tier, s.orientation, s.isMobile]));
  const release = p.initPerfProfile();
  assert.deepEqual(
    [...attrs],
    [
      ['data-perf', 'ultra'],
      ['data-mobile', '0'],
      ['data-orientation', 'landscape'],
    ],
  );
  assert.equal(writes.length, 3);
  window.dispatch('resize');
  assert.equal(writes.length, 3);
  assert.equal(seen.length, 1);
  window.innerWidth = 580;
  window.dispatch('orientationchange');
  assert.equal(attrs.get('data-orientation'), 'portrait');
  pointer.matches = true;
  pointer.dispatch('change');
  assert.equal(attrs.get('data-mobile'), '1');
  assert.equal(attrs.get('data-perf'), 'balanced');
  window.innerWidth = 320;
  window.dispatch('resize');
  assert.equal(attrs.get('data-perf'), 'saver');
  storage.set(p.PERF_STORAGE_KEY, 'ultra');
  window.dispatch('storage', { key: 'different' });
  assert.equal(seen.length, 4);
  window.dispatch('storage', { key: p.PERF_STORAGE_KEY });
  assert.equal(attrs.get('data-perf'), 'ultra');
  storage.clear();
  window.dispatch('storage', { key: null });
  assert.deepEqual(seen, [
    ['ultra', 'landscape', false],
    ['ultra', 'portrait', false],
    ['balanced', 'portrait', true],
    ['saver', 'portrait', true],
    ['ultra', 'portrait', true],
    ['saver', 'portrait', true],
  ]);
  release();
  off();
  for (const event of ['resize', 'storage', 'orientationchange']) assert.equal(window.count(event), 0);
  assert.equal(pointer.count('change'), 0);
});

test('legacy media query listeners and broken WebView APIs tear down cleanly', async (t) => {
  const { window } = browser(t);
  const p = await import('../../../src/engine/perfProfile.ts?legacy');
  let listener;
  const legacy = {
    matches: false,
    addListener(fn) {
      listener = fn;
    },
    removeListener(fn) {
      assert.equal(fn, listener);
      listener = undefined;
    },
  };
  window.matchMedia = () => legacy;
  const cleanup = p.initPerfProfile();
  assert.equal(typeof listener, 'function');
  listener();
  cleanup();
  assert.equal(listener, undefined);
  legacy.removeListener = () => {
    throw new Error('detached');
  };
  p.initPerfProfile()();
  for (const media of [
    undefined,
    () => ({ matches: false }),
    () => {
      throw new Error('missing API');
    },
  ]) {
    window.matchMedia = media;
    p.initPerfProfile()();
  }
});

test('stage padding also applies when height is limiting', () => {
  assert.equal(computeStageScale(1920, 736, 16), 1);
  assert.equal(computeStageScale(1920, 736), 1);
});

test('an SSR preference preserves the non-browser DPR and can hydrate from storage later', async (t) => {
  browserGlobals(t, { window: undefined });
  const p = await import('../../../src/engine/perfProfile.ts?hydration');
  assert.equal(p.setPerfPreference('saver').effectiveDpr, 2);
  globalThis.window = {
    innerWidth: 900,
    innerHeight: 500,
    devicePixelRatio: 2,
    localStorage: { getItem: () => 'auto' },
  };
  assert.equal(p.getPerfPreference(), 'auto');
  globalThis.window.localStorage = undefined;
  assert.equal(p.setPerfPreference('balanced').effectiveDpr, 1.375);
  globalThis.window.localStorage = { getItem: () => 'auto' };
  assert.equal(p.getPerfPreference(), 'auto');
});

test('initial and explicit notifications are synchronous, resize listeners are passive and failed bindings do not detach', async (t) => {
  const { window, storage } = browser(t);
  const p = await import('../../../src/engine/perfProfile.ts?subscriptions');
  const added = [];
  const attach = window.addEventListener;
  window.addEventListener = (name, fn, options) => {
    added.push([name, options]);
    attach(name, fn, options);
  };
  let detached = 0;
  window.matchMedia = () => ({
    matches: false,
    addEventListener() {
      throw new Error('blocked');
    },
    removeEventListener() {
      detached++;
    },
  });
  const seen = [];
  const off = p.subscribePerfProfile((s) => seen.push(s.preference));
  const release = p.initPerfProfile();
  assert.deepEqual(seen, ['auto']);
  assert.deepEqual(added, [
    ['resize', { passive: true }],
    ['orientationchange', { passive: true }],
    ['storage', undefined],
  ]);
  const profile = p.setPerfPreference('saver');
  assert.equal(profile.effectiveDpr, 1.375);
  assert.equal(profile.isMobile, false);
  assert.deepEqual(seen, ['auto', 'saver']);
  storage.set(p.PERF_STORAGE_KEY, '');
  assert.equal(p.getPerfPreference(), 'saver');
  storage.set(p.PERF_STORAGE_KEY, 'auto');
  assert.equal(p.getPerfPreference(), 'auto');
  release();
  off();
  assert.equal(detached, 0);
});
