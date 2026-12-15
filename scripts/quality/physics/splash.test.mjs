import { createHash } from 'node:crypto';
const digest = (frames) => createHash('sha256').update(JSON.stringify(frames)).digest('hex');
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawingSurface } from '../canvas.mjs';
import { browserGlobals } from '../engine/browser.mjs';
import { mountSplashLiveFx as mount } from '../../../src/v2/onboarding/splashLiveFx.ts';

function surface() {
  const s = drawingSurface();
  s.ctx.setTransform = (...args) => s.trace.push(['transform', ...args]);
  s.ctx.clip = () => s.trace.push(['clip']);
  s.reset();
  return { ...s, width: 0, height: 0, getContext: (kind) => (kind === '2d' ? s.ctx : null) };
}

function launch(t, quality = { tier: 'high', reducedMotionActive: false }) {
  const [sun, orb, fg] = [surface(), surface(), surface()];
  const layers = [sun, orb, fg];
  const pending = new Map();
  let index = 0,
    now = 100;
  const win = {
    devicePixelRatio: 3,
    requestAnimationFrame(cb) {
      const id = ++index;
      pending.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      pending.delete(id);
    },
  };
  let random = 42;
  t.mock.method(Math, 'random', () => {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
    return random / 4294967296;
  });
  browserGlobals(t, { window: win, performance: { now: () => now } });
  const ctrl = mount(sun, orb, fg, quality);
  const reset = () => layers.forEach((s) => s.reset());
  const frame = (delta) => {
    assert.equal(pending.size, 1);
    const [id, cb] = pending.entries().next().value;
    pending.delete(id);
    reset();
    now += delta;
    cb(now);
  };
  return { ctrl, win, pending, sun, orb, fg, layers, reset, frame };
}

test('a missing context on any canvas leaves a usable static splash', () => {
  for (let index = 0; index < 3; index++) {
    const all = [surface(), surface(), surface()];
    all[index].getContext = () => null;
    const ctrl = mount(...all, { tier: 'high', reducedMotionActive: false });
    ctrl.setOrbHovered(true);
    ctrl.triggerBurst();
    ctrl.setQuality({ tier: 'low', reducedMotionActive: true });
    ctrl.destroy();
    assert.ok(all.every((c) => !c.trace.length));
  }
});

test('sun, orb and foreground share logical coordinates and a 4.4 second lighting cycle', (t) => {
  const { ctrl, layers, frame, sun, orb, fg, pending } = launch(t);
  const firstRadius = orb.calls('arc')[0][2];
  for (const layer of layers) {
    assert.deepEqual([layer.width, layer.height], [2560, 1440]);
    assert.deepEqual(layer.calls('transform'), [[2, 0, 0, 2, 0, 0]]);
    assert.deepEqual(layer.calls('clearRect'), [[0, 0, 1280, 720]]);
  }
  assert.equal(sun.calls('clip').length, 1);
  assert.equal(sun.calls('arc').length, 14);
  assert.equal(orb.calls('stroke').length, 3);
  assert.equal(orb.calls('translate').length, 20);
  assert.equal(fg.calls('arc').length, 7);
  const samples = [];
  const sample = () => samples.push(layers.map((c) => c.digest()));
  sample();
  frame(500);
  sample();
  frame(1040);
  sample();
  frame(660);
  sample();
  assert.ok(orb.calls('arc')[0][2] > firstRadius);
  frame(2200);
  sample();
  assert.equal(orb.calls('arc')[0][2], firstRadius);
  frame(21000);
  sample();
  const lastCallback = [...pending.values()][0];
  ctrl.destroy();
  assert.equal(pending.size, 0);
  const before = layers.map((c) => c.trace.length);
  lastCallback(43000);
  assert.deepEqual(
    layers.map((c) => c.trace.length),
    before,
  );
  assert.equal(digest(samples), 'c9a2416561352183eeb76bd75263e02dc0f1742ecf982c3267c41fe1151f291f');
});

test('hover emits intermittent sparks, taps add a burst and suspended frames cannot launch a second loop', (t) => {
  const { ctrl, layers, frame, win, sun, orb, fg, pending, reset } = launch(t);
  const samples = [];
  const sample = () => samples.push(layers.map((c) => c.digest()));
  ctrl.setOrbHovered(true);
  frame(16);
  sample();
  assert.equal(orb.calls('translate').length, 21);
  frame(17);
  sample();
  assert.equal(orb.calls('translate').length, 21);
  ctrl.triggerBurst();
  frame(48);
  sample();
  assert.equal(orb.calls('translate').length, 40);
  for (let i = 0; i < 42; i++) {
    frame(19);
    if (i % 6 === 0) sample();
  }
  ctrl.setOrbHovered(false);
  for (let i = 0; i < 40; i++) frame(21);
  assert.equal(orb.calls('translate').length, 20);
  win.devicePixelRatio = 0;
  ctrl.setQuality({ tier: 'low', reducedMotionActive: false });
  frame(34);
  sample();
  assert.deepEqual([orb.width, orb.height], [1280, 720]);
  assert.equal(sun.calls('arc').length, 8);
  assert.equal(orb.calls('stroke').length, 2);
  assert.ok(orb.calls('shadowBlur').every(([blur]) => blur === 0));
  assert.equal(orb.calls('translate').length, 10);
  const still = { tier: 'high', reducedMotionActive: true },
    normal = { ...still, reducedMotionActive: false };
  ctrl.setQuality(still);
  ctrl.triggerBurst();
  frame(16);
  sample();
  assert.equal(fg.calls('arc').length, 0);
  assert.equal(sun.calls('arc').length, 0);
  assert.equal(pending.size, 0);
  reset();
  ctrl.setQuality(normal);
  assert.equal(pending.size, 1);
  ctrl.setQuality(still);
  ctrl.setQuality(normal);
  assert.equal(pending.size, 1);
  frame(0);
  sample();
  ctrl.setQuality(still);
  frame(20);
  ctrl.destroy();
  ctrl.setQuality(normal);
  assert.equal(pending.size, 0);
  assert.equal(digest(samples), 'b67bfae90f100678d05be990f6f0de31519675bd5a1cdf3422a99cbba7dca2f7');
});

test('reduced motion at startup produces one stable frame even on a fractional pixel ratio', (t) => {
  const q = { tier: 'medium', reducedMotionActive: true };
  const { win, ctrl, layers, pending, reset } = launch(t, q);
  const before = layers.map((c) => c.digest());
  assert.equal(pending.size, 0);
  ctrl.triggerBurst();
  reset();
  ctrl.setQuality(q);
  assert.deepEqual(
    layers.map((c) => c.digest()),
    before,
  );
  win.devicePixelRatio = 1.25;
  reset();
  layers[1].width = 1600;
  ctrl.setQuality(q);
  for (const surface of layers) assert.deepEqual([surface.width, surface.height], [1600, 900]);
  ctrl.destroy();
  assert.equal(pending.size, 0);
});
