import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import gsap from 'gsap';
import { browserGlobals, events } from '../engine/browser.mjs';
import { setPerfPreference } from '../../../src/engine/perfProfile.ts';
const qualityKey = 'snjlw_v2_quality_pref_v1';
const motionKey = 'snjlw_v2_reduced_motion_v1';
const reduceQuery = '(prefers-reduced-motion: reduce)';
const fresh = (name) => import('../../../src/v2/runtime/qualityManager.ts?device=' + name);
const full = {
  preference: 'auto',
  tier: 'high',
  dprCap: 2,
  targetFps: 60,
  particleDensity: 1,
  enableShaders: true,
  enableBloom: true,
  reducedMotionPref: 'system',
  reducedMotionActive: false,
  motionDurationScale: 1,
  autoDowngraded: false,
};
const regular = { ...full, tier: 'medium', dprCap: 1.5, particleDensity: 0.55, enableBloom: false };
const lite = {
  ...full,
  tier: 'low',
  dprCap: 1,
  targetFps: 30,
  particleDensity: 0.25,
  enableBloom: false,
  enableShaders: false,
};
const storage = (m) => ({ getItem: (key) => m.get(key) ?? null, setItem: (k, v) => m.set(k, v) });
afterEach(() => {
  gsap.globalTimeline.clear();
  gsap.ticker.sleep();
  setPerfPreference('auto');
});

test('without browser facilities the renderer has safe defaults and still honors manual settings', async (t) => {
  browserGlobals(t, { window: undefined });
  const q = await fresh('worker');
  const lag = t.mock.method(gsap.ticker, 'lagSmoothing');
  q.initV2QualityManager();
  q.initV2QualityManager();
  assert.equal(lag.mock.callCount(), 1);
  assert.deepEqual(lag.mock.calls[0].arguments, [500, 33]);
  assert.deepEqual(q.getV2QualityState(), full);
  for (const spec of [regular, lite, full])
    assert.deepEqual(q.setV2QualityPreference(spec.tier), { ...spec, preference: spec.tier });
  const reduced = q.setV2ReducedMotionPref('on');
  assert.deepEqual(reduced, {
    ...full,
    preference: 'high',
    reducedMotionPref: 'on',
    reducedMotionActive: true,
    motionDurationScale: 0.25,
  });
  const tl = q.createV2Timeline({ paused: true, repeat: 1 });
  assert.equal(tl.paused(), true);
  assert.equal(tl.repeat(), 1);
  assert.equal(tl.timeScale(), 4);
  tl.kill();
  q.setV2ReducedMotionPref('off');
  const regularTl = q.createV2Timeline();
  assert.equal(regularTl.timeScale(), 1);
  regularTl.kill();
});

test('persisted device and accessibility preferences survive reload and malformed values fall back to automatic settings', async (t) => {
  const values = new Map();
  const window = { localStorage: storage(values) };
  browserGlobals(t, { window });
  const initial = await fresh('no-storage');
  initial.initV2QualityManager();
  assert.deepEqual(initial.getV2QualityState(), full);
  for (const [tier, motion, base] of [
    ['high', 'on', full],
    ['low', 'off', lite],
    ['medium', 'system', regular],
    ['auto', 'system', full],
  ]) {
    initial.setV2QualityPreference(tier);
    initial.setV2ReducedMotionPref(motion);
    assert.equal(values.get(qualityKey), tier);
    assert.equal(values.get(motionKey), motion);
    const q = await fresh('restore-' + tier);
    assert.deepEqual(q.getV2QualityState(), {
      ...base,
      preference: tier,
      reducedMotionPref: motion,
      reducedMotionActive: motion === 'on',
      motionDurationScale: motion === 'on' ? 0.25 : 1,
    });
  }
  values.set(qualityKey, 'highly');
  values.set(motionKey, 'none');
  assert.deepEqual((await fresh('bad')).getV2QualityState(), full);
  delete window.localStorage;
  const privateView = await fresh('private-mode');
  assert.equal(privateView.setV2QualityPreference('low').tier, 'low');
  assert.ok(privateView.setV2ReducedMotionPref('on').reducedMotionActive);
});

test('denied persistent storage, old media query APIs and invalid queries do not prevent play', async (t) => {
  const denied = () => {
    throw Error('private storage');
  };
  const window = { localStorage: { getItem: denied, setItem: denied }, matchMedia: denied };
  browserGlobals(t, { window });
  const q = await fresh('denied');
  q.initV2QualityManager();
  assert.deepEqual(q.getV2QualityState(), full);
  assert.equal(q.setV2QualityPreference('low').tier, 'low');
  assert.ok(q.setV2ReducedMotionPref('on').reducedMotionActive);
  window.matchMedia = (query) => ({ matches: query === reduceQuery });
  const legacy = await fresh('legacy');
  legacy.initV2QualityManager();
  assert.deepEqual(legacy.getV2QualityState(), {
    ...full,
    reducedMotionActive: true,
    motionDurationScale: 0.25,
  });
  assert.equal(legacy.setV2ReducedMotionPref('off').reducedMotionActive, false);
});

test('listeners receive one consistent state per change, follow real legacy profile updates and can unsubscribe independently', async (t) => {
  const media = { ...events(), matches: false };
  const window = { matchMedia: (query) => (query === reduceQuery ? media : { matches: false }) };
  browserGlobals(t, { window });
  setPerfPreference('ultra');
  const q = await fresh('preferences');
  const changes = [];
  let notified = 0;
  const broken = q.subscribeV2Quality(() => {
    if (notified++) throw Error('broken modal');
  });
  const stop = q.subscribeV2Quality((state) => changes.push(state));
  q.initV2QualityManager();
  assert.equal(media.count('change'), 1);
  assert.deepEqual(changes, [full]);
  setPerfPreference('balanced');
  assert.deepEqual(changes, [full, regular]);
  assert.equal(notified, 2);
  setPerfPreference('saver');
  assert.deepEqual(changes.at(-1), lite);
  setPerfPreference('ultra');
  assert.deepEqual(changes.at(-1), full);
  media.matches = true;
  media.dispatch('change');
  assert.deepEqual(changes.at(-1), { ...full, reducedMotionActive: true, motionDurationScale: 0.25 });
  media.dispatch('change');
  assert.equal(changes.length, 5);
  q.setV2ReducedMotionPref('on');
  assert.equal(changes.length, 6);
  q.setV2ReducedMotionPref('on');
  media.matches = false;
  media.dispatch('change');
  assert.equal(changes.length, 6);
  const locked = q.setV2QualityPreference('high');
  assert.equal(changes.length, 7);
  assert.equal(locked.reducedMotionActive, true);
  setPerfPreference('saver');
  assert.equal(changes.length, 7);
  q.setV2QualityPreference('auto');
  assert.equal(changes.length, 8);
  stop();
  broken();
  q.setV2ReducedMotionPref('off');
  q.setV2QualityPreference('medium');
  assert.equal(changes.length, 8);
  assert.equal(notified, 8);
});

test('only three consecutive low FPS samples trigger a single automatic downgrade', async (t) => {
  browserGlobals(t, { window: {} });
  for (const [legacy, base, result] of [
    ['ultra', full, regular],
    ['balanced', regular, lite],
    ['saver', lite, lite],
  ]) {
    setPerfPreference(legacy);
    const q = await fresh('thermal-' + legacy);
    assert.deepEqual(q.getV2QualityState(), base);
    const feed = (...ns) => ns.forEach((n) => q.reportV2SampledFps(n));
    feed(12, 22, 36, 16, 18, 0, 8, 10, -1, 32, 35, 48, 35, 35.9);
    assert.deepEqual(q.getV2QualityState(), base);
    feed(0.1);
    const down = { ...result, autoDowngraded: true };
    assert.deepEqual(q.getV2QualityState(), down);
    feed(34, 13, 22, 120);
    assert.deepEqual(q.getV2QualityState(), down);
    assert.deepEqual(q.setV2QualityPreference('auto'), down);
    assert.deepEqual(q.setV2QualityPreference('high'), { ...full, preference: 'high' });
    feed(15, 20, 30, 31);
    assert.deepEqual(q.getV2QualityState(), { ...full, preference: 'high' });
    q.setV2QualityPreference('auto');
    feed(35, 35);
    assert.deepEqual(q.getV2QualityState(), base);
    feed(35);
    assert.deepEqual(q.getV2QualityState(), down);
  }
});
