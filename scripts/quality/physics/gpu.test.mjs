import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Application, Assets, Texture, TextureSource } from 'pixi.js';
import { browserGlobals, events } from '../engine/browser.mjs';
import { setV2QualityPreference, getV2QualityState } from '../../../src/v2/runtime/qualityManager.ts';
const fresh = (name) => import('../../../src/v2/runtime/pixiApp.ts?suite=' + name);
const image = (name) => new Texture({ source: new TextureSource({ width: 32, height: 40 }), label: name });

import { configuredModule, moduleUrl } from '../media/load-router.mjs';
import { setPerfPreference } from '../../../src/engine/perfProfile.ts';
const flush = () => new Promise((resolve) => setImmediate(resolve));
const mobile = { innerWidth: 1194, innerHeight: 768, devicePixelRatio: 3 };
const desktop = { innerWidth: 1536, innerHeight: 864, devicePixelRatio: 2.5 };
const view = { width: 1280, height: 720 };
const canvas = () => ({
  innerHTML: 'existing placeholder',
  children: [],
  appendChild(el) {
    this.children.push(el);
  },
});
const options = (extra = {}) => ({
  ...view,
  backgroundAlpha: 0,
  backgroundColor: 0x0c111d,
  antialias: true,
  autoDensity: true,
  resolution: 2,
  preference: 'webgl',
  powerPreference: 'high-performance',
  ...extra,
});
const safe = options({ antialias: false, resolution: 1, powerPreference: 'low-power' });

function device(
  t,
  { window = desktop, navigator = { gpu: {} }, clock = performance, plan = [], cleanupError = false } = {},
) {
  browserGlobals(t, { window, navigator, performance: clock });
  const configs = [],
    cleaned = [],
    screens = [];
  t.mock.method(Application.prototype, 'init', async function (config) {
    configs.push(config);
    const pref = plan.shift() ?? config.preference;
    if (pref === 'deny') throw Error('device rejected');
    const surface = { canvas: { ...events(), style: {} }, name: pref };
    const ticks = new Set();
    this.renderer = surface;
    this.ticker = { add: (fn) => ticks.add(fn), remove: (fn) => ticks.delete(fn) };
    screens.push({ canvas: surface.canvas, ticks, app: this });
  });
  t.mock.method(Application.prototype, 'destroy', function (...args) {
    cleaned.push(args);
    if (cleanupError) throw Error('renderer cleanup already performed');
    this.stage.destroy({ children: true, texture: false });
  });
  return { configs, cleaned, screens };
}
afterEach(() => {
  setV2QualityPreference('high');
  setPerfPreference('auto');
});

test('desktop tries WebGL by default, mounts a single responsive canvas and recovers from context loss exactly once', async (t) => {
  const d = device(t);
  setV2QualityPreference('high');
  const container = canvas(),
    calls = [];
  const handler = () => calls.push('lost');
  const { createV2PixiStage: mount } = await fresh('desktop');
  const s = await mount(container, { ...view, onContextLost: handler });
  assert.deepEqual(d.configs, [options()]);
  assert.equal(s.backend, 'webgl');
  assert.deepEqual([s.width, s.height], [1280, 720]);
  const surface = d.screens[0];
  assert.ok(s.app === surface.app);
  assert.equal(container.innerHTML, '');
  assert.equal(container.children.length, 1);
  assert.ok(container.children[0] === surface.canvas);
  assert.deepEqual(surface.canvas.style, { width: '100%', height: '100%', display: 'block' });
  assert.equal(surface.ticks.size, 1);
  assert.equal(s.app.ticker.maxFPS, 60);
  assert.equal(surface.canvas.count('webglcontextlost'), 1);
  const event = { preventDefault: () => calls.push('prevent') };
  surface.canvas.dispatch('webglcontextlost', event);
  assert.deepEqual(calls, ['prevent', 'lost']);
  s.destroy();
  s.destroy();
  assert.equal(surface.canvas.count('webglcontextlost'), 0);
  assert.equal(surface.ticks.size, 0);
  surface.canvas.dispatch('webglcontextlost', event);
  assert.deepEqual(calls, ['prevent', 'lost']);
  assert.deepEqual(d.cleaned, [[{ removeView: true }, { children: true, texture: false }]]);
});

test('explicit WebGPU requires a capable browser, honors custom dimensions and applies the low-power tier', async (t) => {
  const d = device(t, { window: { ...desktop, matchMedia: (q) => ({ matches: q === '(pointer: coarse)' }) } });
  setV2QualityPreference('high');
  const { createV2PixiStage: mount } = await fresh('gpu');
  const custom = { width: 640, height: 320, backgroundColor: 0, backgroundAlpha: 0.74 };
  const a = await mount(canvas(), { ...custom, preferWebGpu: true });
  assert.deepEqual(d.configs, [options({ ...custom, preference: 'webgpu', resolution: 1.5 })]);
  assert.equal(a.backend, 'webgpu');
  assert.deepEqual([a.width, a.height], [640, 320]);
  let prevented = false;
  a.app.canvas.dispatch('webglcontextlost', {
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  a.destroy();
  delete navigator.gpu;
  setV2QualityPreference('low');
  const b = await mount(canvas(), { ...view, preferWebGpu: true });
  assert.deepEqual(d.configs[1], safe);
  assert.equal(b.backend, 'webgl');
  assert.equal(b.app.ticker.maxFPS, 30);
  b.destroy();
});

test('the 768px boundary, missing viewport data, low DPR and an absent browser all use safe resolutions', async (t) => {
  const init = t.mock.method(Application.prototype, 'init', async function (cfg) {
    this.renderer = { name: 'webgl', canvas: { style: {}, ...events() } };
    this.ticker = { add() {}, remove() {} };
  });
  t.mock.method(Application.prototype, 'destroy', function () {
    this.stage.destroy({ children: true });
  });
  browserGlobals(t, { navigator: undefined, window: undefined });
  const { createV2PixiStage: mount } = await fresh('breakpoints');
  const samples = [
    [undefined, 1],
    [{ ...mobile, innerHeight: 769 }, 2],
    [mobile, 1.5],
    [{ ...mobile, innerHeight: 1000, innerWidth: 767 }, 1.5],
    [{ innerHeight: 0, innerWidth: 0, devicePixelRatio: 3 }, 1.5],
    [{ ...desktop, devicePixelRatio: 0 }, 1],
    [{ ...desktop, devicePixelRatio: 0.875 }, 0.875],
    [{ ...desktop, matchMedia: () => ({ matches: false }) }, 2],
  ];
  for (const [win, resolution] of samples) {
    if (win) globalThis.window = win;
    setV2QualityPreference('high');
    const s = await mount(canvas(), { ...view, preferWebGpu: true });
    assert.deepEqual(init.mock.calls.at(-1).arguments, [options({ resolution })]);
    s.destroy();
  }
});

test('an initialization error is isolated per attempt and retries WebGL at native resolution before reporting GPU failure', async (t) => {
  const d = device(t, { plan: ['deny', 'deny', 'webgl', 'deny', 'deny', 'deny'], cleanupError: true });
  const { createV2PixiStage: mount } = await fresh('retry');
  setV2QualityPreference('high');
  const s = await mount(canvas(), { ...view, preferWebGpu: true });
  assert.equal(s.backend, 'webgl');
  assert.deepEqual(d.configs, [options({ preference: 'webgpu' }), options(), safe]);
  assert.deepEqual(d.cleaned, [[true], [true]]);
  let prevented = 0,
    lost = 0;
  const stale = s.app.canvas;
  stale.removeEventListener = () => {
    throw Error('surface gone');
  };
  s.app.ticker.remove = () => {
    throw Error('ticker gone');
  };
  s.destroy();
  s.destroy();
  stale.dispatch('webglcontextlost', {
    preventDefault() {
      prevented++;
    },
  });
  assert.deepEqual([prevented, lost], [1, 0]);
  assert.equal(d.cleaned.length, 3);
  const parent = canvas();
  const fallback = await mount(parent, { ...view, preferWebGpu: true, onContextLost: () => lost++ });
  assert.equal(fallback.app, null);
  assert.equal(fallback.backend, 'canvas_fallback');
  assert.deepEqual([fallback.width, fallback.height], [1280, 720]);
  assert.equal(parent.innerHTML, 'existing placeholder');
  assert.equal(parent.children.length, 0);
  assert.equal(d.cleaned.length, 6);
  fallback.destroy();
});

test('a stale context event may be suppressed but cannot tell an unmounted owner to rebuild', async (t) => {
  device(t);
  const { createV2PixiStage: mount } = await fresh('losing');
  const seen = [];
  const s = await mount(canvas(), { ...view, onContextLost: () => seen.push('reset') });
  const surface = s.app.canvas;
  const unbind = t.mock.method(surface, 'removeEventListener', () => {});
  s.destroy();
  assert.equal(unbind.mock.callCount(), 1);
  surface.dispatch('webglcontextlost', {
    preventDefault() {
      seen.push('prevent');
    },
  });
  assert.deepEqual(seen, ['prevent']);
});

test('windowless clocks and sampled FPS adapt only after three consecutive sub-36 FPS seconds', async (t) => {
  let now = 100;
  const d = device(t, { clock: { now: () => now } });
  setPerfPreference('ultra');
  setV2QualityPreference('auto');
  const { createV2PixiStage: mount } = await fresh('adaptive');
  const s = await mount(canvas(), view);
  assert.equal(getV2QualityState().autoDowngraded, false);
  const deliver = (frames, elapsed) => {
    const tick = s.app.ticker;
    assert.equal(tick.maxFPS, 60);
    now += elapsed;
    for (let k = 0; k < frames; k++) dTick();
  };
  const [dTick] = d.screens.at(-1).ticks;
  deliver(34, 999);
  deliver(1, 1);
  assert.equal(getV2QualityState().autoDowngraded, false);
  deliver(33, 999);
  deliver(1, 1);
  assert.equal(getV2QualityState().autoDowngraded, false);
  deliver(35, 999);
  deliver(1, 1);
  assert.equal(getV2QualityState().autoDowngraded, false);
  deliver(34, 999);
  deliver(1, 1);
  deliver(59, 999);
  deliver(1, 1001);
  assert.equal(getV2QualityState().autoDowngraded, false);
  deliver(34, 999);
  deliver(1, 1);
  assert.equal(getV2QualityState().autoDowngraded, true);
  assert.equal(getV2QualityState().tier, 'medium');
  s.destroy();
  setV2QualityPreference('high');
  const next = await mount(canvas(), view);
  const [tick] = d.screens.at(-1).ticks;
  delete globalThis.performance;
  t.mock.method(Date, 'now', () => now + 1000);
  tick();
  next.destroy();
  const dated = await mount(canvas(), view);
  const [other] = d.screens.at(-1).ticks;
  now += 1010;
  other();
  dated.destroy();
});

function artwork(t) {
  const all = [];
  t.after(() => {
    for (const tex of all) if (!tex.destroyed) tex.destroy(true);
  });
  return (name) => {
    const tex = image(name);
    all.push(tex);
    return tex;
  };
}
test('texture requests coalesce by trimmed key, empty input is ignored, destroyed assets are requested again', async (t) => {
  const tex = artwork(t),
    gate = Promise.withResolvers();
  const loader = t.mock.method(Assets, 'load', (url) =>
    url === 'later' ? gate.promise : Promise.resolve(tex(url)),
  );
  const { loadV2Texture: load, getV2TextureCacheSize: size } = await fresh('join');
  assert.equal(size(), 0);
  assert.equal(await load('  '), null);
  const first = load(' later '),
    second = load('later');
  assert.equal(loader.mock.callCount(), 1);
  assert.equal(size(), 0);
  gate.resolve(tex('first'));
  const [a, b] = await Promise.all([first, second]);
  assert.ok(a === b);
  assert.equal(size(), 1);
  assert.ok((await load('later')) === a);
  assert.equal(loader.mock.callCount(), 1);
  const img = await load('sprite');
  img.destroy(true);
  const reloaded = await load('sprite');
  assert.ok(reloaded !== img);
  assert.equal(size(), 2);
  assert.equal(loader.mock.callCount(), 3);
});

test('the cache evicts the least recently used texture at the 161st distinct key, never its shared source', async (t) => {
  const tex = artwork(t);
  const loader = t.mock.method(Assets, 'load', async (url) => tex(url));
  const { loadV2Texture: load, getV2TextureCacheSize: size } = await fresh('lru');
  const list = [];
  for (let i = 0; i < 160; i++) list.push(await load('tile-' + i));
  assert.equal(size(), 160);
  assert.ok(list.every((x) => !x.destroyed));
  const second = list[1],
    source = second.source;
  const destroy = t.mock.method(second, 'destroy');
  const fail = t.mock.method(list[2], 'destroy', () => {
    throw Error('eviction race');
  });
  assert.ok((await load('tile-0')) === list[0]);
  await load('tile-160');
  assert.deepEqual(destroy.mock.calls[0].arguments, [false]);
  assert.equal(second.destroyed, true);
  assert.equal(source.destroyed, false);
  assert.equal(list[0].destroyed, false);
  await load('tile-161');
  assert.equal(fail.mock.callCount(), 1);
  assert.equal(size(), 160);
  fail.mock.restore();
  await load('tile-1');
  assert.equal(loader.mock.callCount(), 163);
  assert.ok(list[3].destroyed);
  source.destroy();
});

test('timeouts, a disabled deadline, late success, late failure and a stale timer all preserve the first result', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const times = t.mock.method(globalThis, 'setTimeout');
  const tex = artwork(t),
    requests = [];
  const loader = t.mock.method(Assets, 'load', (url) => {
    const gate = Promise.withResolvers();
    requests.push(gate);
    return gate.promise;
  });
  const { loadV2Texture: load, getV2TextureCacheSize: size } = await fresh('timeouts');
  for (const mode of ['success', 'failure']) {
    let done = false;
    const result = load('same').then((v) => {
      done = true;
      return v;
    });
    t.mock.timers.tick(4499);
    await flush();
    assert.equal(done, false);
    t.mock.timers.tick(1);
    assert.equal(await result, null);
    if (mode === 'success') requests.at(-1).resolve(tex('late'));
    else requests.at(-1).reject(new Error('late'));
    await flush();
    assert.equal(size(), 0);
  }
  for (const timeout of [0, -1, Infinity, NaN]) {
    const value = tex('nodeadline');
    let loaded = false;
    const response = load('same-' + timeout, timeout).then((v) => {
      loaded = true;
      return v;
    });
    t.mock.timers.tick(5000);
    await flush();
    assert.equal(loaded, false);
    requests.at(-1).resolve(value);
    assert.ok((await response) === value);
  }
  assert.equal(times.mock.callCount(), 2);
  const early = load('same', 100);
  const [timer, duration] = times.mock.calls.at(-1).arguments;
  assert.equal(duration, 100);
  requests.at(-1).resolve(tex('valid'));
  const value = await early;
  timer();
  assert.equal(value.label, 'valid');
  assert.ok((await load('same')) === value);
  assert.equal(loader.mock.callCount(), 7);
});

test('an image decode fallback keeps CORS settings, retries failures and ignores already delivered events', async (t) => {
  const images = [];
  class OfflineImage {
    constructor() {
      images.push(this);
      this.naturalWidth = 64;
    }
  }
  browserGlobals(t, { Image: OfflineImage });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tex = artwork(t);
  const loader = t.mock.method(Assets, 'load', async () => {
    throw new Error('codec');
  });
  const from = t.mock.method(Texture, 'from', (img) => {
    if (img.mode === 'invalid') return null;
    if (img.mode === 'throw') throw Error('decode');
    const next = tex(img.src);
    if (img.mode === 'destroyed') next.destroy(true);
    return next;
  });
  const { loadV2Texture: load, getV2TextureCacheSize: size } = await fresh('fallback');
  for (const mode of ['error', 'timeout', 'zero', 'invalid', 'destroyed', 'throw', 'revoked', 'success']) {
    const pending = load('portrait', 60);
    await flush();
    const img = images.at(-1);
    img.mode = mode;
    assert.equal(img.src, 'portrait');
    assert.equal(img.crossOrigin, 'anonymous');
    assert.equal(img.decoding, 'async');
    const late = img.onerror;
    if (mode === 'error') img.onerror();
    else if (mode === 'timeout') {
      t.mock.timers.tick(60);
    } else {
      if (mode === 'zero') img.naturalWidth = 0;
      img.onload();
      if (mode === 'revoked') from.mock.calls.at(-1).result.destroy(true);
    }
    assert.equal(img.onload, null);
    assert.equal(img.onerror, null);
    late();
    const actual = await pending;
    if (mode === 'success') {
      assert.equal(actual.label, 'portrait');
      assert.equal(size(), 1);
      assert.ok((await load('portrait')) === actual);
    } else {
      assert.equal(actual, null);
      assert.equal(size(), 0);
    }
  }
  assert.equal(loader.mock.callCount(), 8);
  assert.equal(from.mock.callCount(), 5);
});

test('unavailable images or unusable spritesheets fail softly, then a healthy result can load on a retry', async (t) => {
  browserGlobals(t, { Image: undefined });
  const tex = artwork(t);
  const dead = tex('gone');
  dead.destroy(true);
  const sheet = { textures: { idle: 'frame' } };
  const results = [
    Promise.resolve(null),
    Promise.resolve(dead),
    new Error('offline'),
    null,
    new Error('offline'),
    sheet,
  ];
  t.mock.method(Assets, 'load', async () => {
    const next = results.shift();
    if (next instanceof Error) throw next;
    return next;
  });
  const { loadV2Texture: load, loadV2Spritesheet: sheetLoad } = await fresh('bad');
  assert.equal(await load('empty'), null);
  assert.equal(await load('destroyed'), null);
  assert.equal(await load('failed'), null);
  assert.equal(await sheetLoad('empty.json'), null);
  assert.equal(await sheetLoad('./assets/v2/fail.json'), null);
  assert.ok((await sheetLoad('./assets/v2/ok.json')) === sheet);
  assert.equal(await sheetLoad(null), null);
});

test('real mirror routing fails back to the origin and demotes a repeatedly unavailable media host', async (t) => {
  browserGlobals(t, { Image: undefined });
  const tex = artwork(t);
  const url = moduleUrl('../../../src/utils/assetUrl.ts');
  const routes = await configuredModule(url, { VITE_CDN_BASE: 'https://warm.invalid/local' });
  const p = await configuredModule(
    moduleUrl('../../../src/v2/runtime/pixiApp.ts'),
    {},
    { '../../utils/assetUrl.ts': url },
  );
  const asked = [];
  let succeed = false;
  t.mock.method(Assets, 'load', async (key) => {
    asked.push(key);
    if (key.includes('warm.invalid') && !succeed) throw Error('unavailable');
    return tex(key);
  });
  for (const [id, success] of [
    ['one', false],
    ['two', true],
    ['three', false],
    ['four', false],
    ['five', false],
  ]) {
    succeed = success;
    const path = './assets/sprites/' + id + '.png';
    const cdn = 'https://warm.invalid/local/sprites/' + id + '.png';
    const next = await p.loadV2Texture(path);
    assert.equal(next.label, success ? cdn : path);
    assert.deepEqual(asked.splice(0), success ? [cdn] : id === 'five' ? [path] : [cdn, path]);
  }
  assert.deepEqual(routes.getAssetCandidates('./assets/sprites/sky.png'), ['./assets/sprites/sky.png']);
});
