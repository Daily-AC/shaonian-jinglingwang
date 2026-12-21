import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
import gsap from 'gsap';
import { Container, Rectangle } from 'pixi.js';
import { texture, close, settle } from '../battle/pixi/scene.mjs';
import { browserGlobals, events } from '../engine/browser.mjs';
import { audio } from '../../../src/engine/audio.ts';
import { setV2QualityPreference, setV2ReducedMotionPref } from '../../../src/v2/runtime/qualityManager.ts';

export { close, settle, texture };
let current;

// Only the GPU surface and the media transport are substituted. Scene code
// still builds the real Pixi display graph and the real GSAP animations.
export async function sceneModule(file) {
  const app = new URL('../../../src/v2/runtime/pixiApp.ts', import.meta.url).href;
  const hook = registerHooks({
    resolve(specifier, context, next) {
      const resolved = next(specifier, context);
      return resolved.url === app ? { url: import.meta.url, shortCircuit: true } : resolved;
    },
  });
  try {
    return await import(new URL('../../../src/v2/' + file + '.ts', import.meta.url));
  } finally {
    hook.deregister();
  }
}
export function quality(tier = 'high', reduced = false) {
  return {
    tier,
    preference: tier,
    dprCap: tier === 'high' ? 2 : tier === 'medium' ? 1.5 : 1,
    targetFps: tier === 'low' ? 30 : 60,
    particleDensity: tier === 'high' ? 1 : tier === 'medium' ? 0.55 : 0.25,
    enableShaders: tier !== 'low',
    enableBloom: tier === 'high',
    autoDowngraded: false,
    reducedMotionActive: reduced,
    reducedMotionPref: reduced ? 'on' : 'off',
    motionDurationScale: reduced ? 0.25 : 1,
  };
}

const sizes = new Map();
function size(path) {
  if (!sizes.has(path)) {
    let dims = [128, 160];
    if (path.startsWith('./assets/') && path.endsWith('.png')) {
      try {
        const png = readFileSync('public/' + path);
        if (png.readUInt32BE(0) === 0x89504e47) dims = [png.readUInt32BE(16), png.readUInt32BE(20)];
      } catch {
        /* A synthetic media key can be used for old catalog entries. */
      }
    } else if (path.includes('/maps/')) dims = [1280, 720];
    sizes.set(path, dims);
  }
  return sizes.get(path);
}
export const art = (path) => texture(path, ...size(path));
export async function loadV2Texture(path) {
  const s = current;
  s.requests.push(path);
  return s.load(path);
}
export async function createV2PixiStage(host, opts) {
  const s = current;
  const stage = new Container();
  const ticks = new Set();
  const surface = { stage, host, opts, ticks, destroyed: 0, rendered: 0 };
  const app = {
    stage,
    screen: new Rectangle(0, 0, opts.width, opts.height),
    ticker: {
      add(cb) {
        ticks.add(cb);
      },
      remove(cb) {
        ticks.delete(cb);
      },
    },
    render() {
      surface.rendered++;
    },
    start() {},
    stop() {},
  };
  surface.app = app;
  s.surfaces.push(surface);
  surface.step = (delta = 16, n = 1) => {
    for (let i = 0; i < n; i++) for (const fn of ticks) fn({ deltaMS: delta });
  };
  surface.callbacks = () => [...ticks];
  surface.backend = s.failed ? 'canvas_fallback' : s.backend;
  return {
    app: s.failed ? null : app,
    backend: surface.backend,
    width: opts.width,
    height: opts.height,
    destroy() {
      if (surface.destroyed++) return;
      stage.destroy({ children: true, texture: false });
    },
  };
}

export function host(
  t,
  { tier = 'high', reduced = false, failed = false, missing = () => false, random, load, manifests } = {},
) {
  // The stage is a small fixed viewport. Reject runaway particle emitters
  // while they are growing, before the test machine runs out of memory.
  const attach = Container.prototype.addChild;
  t.mock.method(Container.prototype, 'addChild', function (...children) {
    assert.ok(this.children.length + children.length <= 1024, 'unbounded display list');
    return attach.apply(this, children);
  });
  const timers = t.mock.timers;
  timers.enable({ apis: ['setTimeout', 'Date'], now: 1700000000000 });
  const win = {
    ...events(),
    setTimeout,
    clearTimeout,
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
  };
  const requests = [],
    sounds = [],
    tweens = [],
    timelines = [],
    later = [],
    surfaces = [],
    ready = [];
  let seed = 174;
  const rng = t.mock.method(
    Math,
    'random',
    random ??
      (() => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      }),
  );
  browserGlobals(t, {
    window: win,
    fetch: async (path) => {
      if (manifests) return manifests(path);
      if (path === './assets/v2/rigs/hero_boy/rig.json' || path === './assets/v2/rigs/huobaotu/rig.json')
        return Response.json(JSON.parse(readFileSync('public/' + path, 'utf8')));
      return new Response(null, { status: 404 });
    },
  });
  t.mock.method(audio, 'playSfx', (id) => sounds.push(id));
  t.mock.method(audio, 'playBgm', (id) => sounds.push(id));
  setV2QualityPreference(tier);
  setV2ReducedMotionPref(reduced ? 'on' : 'off');
  const original = gsap.timeline.bind(gsap),
    to = gsap.to.bind(gsap),
    fromTo = gsap.fromTo.bind(gsap),
    delay = gsap.delayedCall.bind(gsap);
  t.mock.method(gsap, 'timeline', (vars) => {
    const tl = original({ ...vars, paused: true });
    timelines.push(tl);
    return tl;
  });
  t.mock.method(gsap, 'to', (target, vars) => {
    const tw = to(target, { ...vars, paused: true });
    tweens.push(tw);
    return tw;
  });
  t.mock.method(gsap, 'fromTo', (target, a, b) => {
    const tw = fromTo(target, a, { ...b, paused: true });
    tweens.push(tw);
    return tw;
  });
  t.mock.method(gsap, 'delayedCall', (time, ...args) => {
    const task = delay(time, ...args).pause();
    later.push(task);
    return task;
  });
  const stageOptions = {
    host: {},
    quality: quality(tier, reduced),
    onBackendReady: (backend) => ready.push(backend),
  };
  current = {
    backend: 'webgl',
    surfaces,
    ready,
    stageOptions,
    failed,
    rng,
    win,
    sounds,
    requests,
    tweens,
    timelines,
    later,
    load: load ?? ((path) => (missing(path) ? null : art(path))),
    get view() {
      return surfaces.at(-1);
    },
    tick(ms) {
      timers.tick(ms);
    },
    get active() {
      return [...timelines, ...tweens].filter((tl) => tl.parent && tl.repeat() !== -1 && tl.totalProgress() < 1);
    },
    play() {
      for (const tl of this.active) tl.totalProgress(1, false);
      gsap.ticker.sleep();
    },
    trigger() {
      for (const task of later.splice(0)) if (task.parent) task.totalTime(0.001, false);
    },
    release() {
      assert.ok(surfaces.length);
      for (const scene of surfaces) {
        assert.equal(scene.destroyed, 1);
        assert.equal(scene.ticks.size, 0);
        assert.ok(scene.stage.destroyed);
      }
    },
  };
  return current;
}
export const tree = (root) => [root, ...(root.children ?? []).flatMap(tree)];
export const images = (root) => tree(root).filter((n) => n.texture?.label);
export const labeled = (root, part) => images(root).filter((n) => n.texture.label.includes(part));
export const texts = (root) => tree(root).filter((n) => typeof n.text === 'string');
export const signal = (target, type = 'pointertap', x = 0, y = 0, extra = {}) => {
  const event = {
    global: { x, y },
    pointerType: 'mouse',
    stopPropagation() {
      this.stopped = true;
    },
    ...extra,
  };
  target.emit(type, event);
  return event;
};
