import { test } from 'node:test';
import assert from 'node:assert/strict';
import { host, sceneModule, quality, close, settle } from './display.mjs';
import { frames } from './frames.mjs';

const { mountProloguePixi } = await sceneModule('ceremony/prologuePixi');
const { mountStarterCeremonyPixi } = await sceneModule('ceremony/starterCeremonyPixi');
const { mountOnboardingHallPixi } = await sceneModule('onboarding/onboardingHallPixi');
const options = { initialStarter: 'huoxintu', initialAct: 0, spotlightSlot: null };
const parts = (s) => s.view.stage.children[0].children;
const rewind = (anim) => {
  anim.progress(0.5, false);
  anim.progress(1, false);
};
function finish(h, ctrl) {
  const tick = h.view.callbacks()[0];
  ctrl.destroy();
  ctrl.destroy();
  h.release();
  tick?.({ deltaMS: 50 });
  ctrl.setQuality(quality('medium'));
  ctrl.setAct?.(0);
  ctrl.setSpotlightSlot?.(0);
  ctrl.sparkleAtPedestal?.(2);
  ctrl.setActiveStarter?.('huoxintu');
  ctrl.pulseEvoSwitch?.('boboxiong');
}

test('prologue acts recolor the sky, recycle rising lights and retire the transient sweep', async (t) => {
  const h = host(t);
  const ctrl = await mountProloguePixi({ ...options, ...h.stageOptions });
  const [halo, stars] = parts(h);
  assert.deepEqual(h.ready, ['webgl']);
  assert.equal(ctrl.backend, 'webgl');
  assert.equal(stars.children.length, 28);
  const trace = frames();
  trace.frame(h.view.stage);
  h.play();
  assert.deepEqual([halo.x, halo.y, halo.alpha, halo.tint], [640, 310, 0.22, 0x70d4ff]);
  const first = stars.children[0],
    startY = first.y;
  h.view.step(300);
  close(halo.rotation, 0.007);
  assert.ok(first.y < startY);
  trace.frame(h.view.stage);
  ctrl.setAct(1);
  h.tweens.at(-1).progress(0.48, false);
  h.view.step(50, 3);
  trace.frame(h.view.stage);
  assert.equal(stars.children.length, 42);
  assert.equal(first.tint, 0xfff3b8);
  h.play();
  assert.deepEqual([halo.y, halo.tint], [260, 0xffe994]);
  ctrl.setAct(2);
  h.play();
  h.view.step(50, 6);
  trace.frame(h.view.stage);
  assert.equal(halo.alpha, 0.34);
  assert.equal(stars.children.length, 56);
  rewind(h.tweens.at(-1));
  ctrl.setQuality(quality('medium'));
  assert.equal(stars.children.length, 42);
  h.view.step(50, 24);
  assert.equal(stars.children.length, 14);
  ctrl.setAct(1);
  assert.equal(stars.children.length, 20);
  ctrl.setQuality(quality('medium'));
  h.play();
  h.view.step(50, 300);
  trace.frame(h.view.stage);
  ctrl.setQuality(quality('medium', true));
  ctrl.setAct(2);
  assert.equal(stars.children.length, 0);
  assert.equal(halo.y, 320);
  ctrl.setQuality(quality('low'));
  ctrl.setAct(1);
  h.view.step(50);
  assert.equal(halo.alpha, 0);
  ctrl.setQuality(quality());
  finish(h, ctrl);
  assert.equal(trace.digest(), '1eea6ed650a86b0ab758ec116d12cac4bf54c1bc34c432ef7d058250c5377668');
});

test('the spotlight moves between the three characters, fades on clear and obeys reduced motion', async (t) => {
  const h = host(t);
  const ctrl = await mountOnboardingHallPixi({ ...h.stageOptions, spotlightSlot: 0 });
  const [lamp, stars] = parts(h);
  assert.deepEqual([lamp.x, lamp.y, lamp.alpha, stars.children.length], [278, 494, 0.28, 20]);
  const trace = frames();
  trace.frame(h.view.stage);
  ctrl.setSpotlightSlot(1);
  h.tweens.at(-1).progress(0.4, false);
  h.view.step(50);
  trace.frame(h.view.stage);
  h.play();
  assert.equal(lamp.x, 640);
  assert.equal(stars.children.length, 28);
  rewind(h.tweens.at(-1));
  h.view.step(50, 5);
  trace.frame(h.view.stage);
  ctrl.setQuality(quality('medium'));
  ctrl.sparkleAtPedestal(0);
  assert.equal(stars.children.length, 22);
  ctrl.setSpotlightSlot(null);
  h.play();
  assert.equal(lamp.alpha, 0);
  h.view.step(50, 320);
  assert.equal(stars.children.length, 10);
  trace.frame(h.view.stage);
  ctrl.setQuality(quality('medium'));
  ctrl.setQuality(quality('medium', true));
  ctrl.setSpotlightSlot(2);
  assert.deepEqual([lamp.x, lamp.alpha, stars.children.length], [1002, 0.28, 0]);
  ctrl.setSpotlightSlot(null);
  h.play();
  assert.equal(lamp.alpha, 0);
  ctrl.setQuality(quality('low'));
  ctrl.setSpotlightSlot(0);
  ctrl.sparkleAtPedestal(1);
  h.play();
  assert.equal(lamp.alpha, 0);
  assert.equal(stars.children.length, 0);
  ctrl.setQuality(quality());
  ctrl.setSpotlightSlot(1);
  finish(h, ctrl);
  assert.equal(trace.digest(), '2c296f931dad37a4b06bba12b8bd3ca1d8e81693aa7e86bd6f540b1a4c44ccc9');
});

test('the chosen partner receives a single pact animation while other pedestals stay separate', async (t) => {
  const h = host(t);
  const ctrl = await mountStarterCeremonyPixi({ ...h.stageOptions, ...options });
  const [pedestal, sparks, pact] = parts(h);
  const [corona, seal] = pedestal.children;
  const trace = frames();
  trace.frame(h.view.stage);
  assert.deepEqual([pedestal.x, pedestal.y, pedestal.scale.y, sparks.children.length], [299, 523, 0.36, 24]);
  h.view.step(200);
  close(seal.rotation, 0.0275);
  trace.frame(h.view.stage);
  ctrl.setActiveStarter('boboxiong');
  ctrl.pulseEvoSwitch('boboxiong');
  h.tweens.at(-1).progress(0.5, false);
  h.view.step(50, 3);
  trace.frame(h.view.stage);
  h.play();
  rewind(h.tweens.at(-1));
  assert.deepEqual([pedestal.x, pedestal.y, corona.tint, seal.tint], [641, 525, 0x4ad6ff, 0xd4f8ff]);
  let ended = 0;
  const result = ctrl.playPactCelebration('boboxiong').then(() => ended++);
  assert.deepEqual([pact.x, pact.y, pact.alpha, sparks.children.length], [641, 439, 0.95, 76]);
  const timeline = h.timelines.at(-1);
  timeline.time(0.45, false);
  h.view.step(50, 8);
  trace.frame(h.view.stage);
  assert.ok(pact.width > 300);
  assert.equal(ended, 0);
  timeline.time(0.7, false);
  trace.frame(h.view.stage);
  h.play();
  await settle();
  assert.equal(ended, 1);
  await result;
  close(pact.width, 390);
  close(pact.rotation, Math.PI * 0.72);
  assert.equal(pact.alpha, 0);
  ctrl.setQuality(quality('medium'));
  ctrl.setQuality(quality('medium'));
  h.view.step(50, 300);
  trace.frame(h.view.stage);
  assert.equal(sparks.children.length, 12);
  ctrl.setActiveStarter('youyalu');
  ctrl.pulseEvoSwitch('youyalu');
  const second = ctrl.playPactCelebration('youyalu');
  h.play();
  await second;
  assert.equal(sparks.children.length, 37);
  ctrl.setQuality(quality('medium', true));
  assert.equal(sparks.children.length, 25);
  ctrl.setActiveStarter('huoxintu');
  assert.equal(pedestal.x, 299);
  h.view.step(50, 22);
  assert.equal(sparks.children.length, 0);
  const reduced = ctrl.playPactCelebration('huoxintu').then(() => ended++);
  h.tick(259);
  await settle();
  assert.equal(ended, 1);
  h.tick(1);
  await settle();
  assert.equal(ended, 2);
  await reduced;
  assert.equal(ended, 2);
  ctrl.setQuality(quality('low'));
  ctrl.pulseEvoSwitch('huoxintu');
  ctrl.setActiveStarter('youyalu');
  assert.deepEqual([corona.alpha, seal.alpha, pedestal.x, pedestal.y], [0, 0, 981, 523]);
  const low = ctrl.playPactCelebration('youyalu').then(() => ended++);
  h.tick(260);
  await settle();
  assert.equal(ended, 3);
  await low;
  ctrl.setQuality(quality());
  ctrl.setActiveStarter('boboxiong');
  finish(h, ctrl);
  const old = ctrl.playPactCelebration('youyalu').then(() => ended++);
  h.tick(260);
  await settle();
  assert.equal(ended, 4);
  await old;
  assert.equal(trace.digest(), '350a3f38894bed93c31bbed2706d7538d7374bc5953d370d5c3747601c65b230');
});

for (const [tag, open] of [
  ['prologue', mountProloguePixi],
  ['starter', mountStarterCeremonyPixi],
  ['hall', mountOnboardingHallPixi],
]) {
  test(tag + ' can boot without a GPU and its public controls remain safe', async (t) => {
    const h = host(t, { failed: true });
    const ctrl = await open({ ...h.stageOptions, ...options });
    assert.deepEqual(h.ready, ['canvas_fallback']);
    assert.equal(ctrl.backend, 'canvas_fallback');
    assert.deepEqual(h.requests, []);
    ctrl.setAct?.(1);
    ctrl.setQuality(quality());
    ctrl.setActiveStarter?.('huoxintu');
    ctrl.pulseEvoSwitch?.('youyalu');
    await ctrl.playPactCelebration?.('huoxintu');
    ctrl.setSpotlightSlot?.(2);
    ctrl.sparkleAtPedestal?.(0);
    ctrl.destroy();
    h.release();
  });

  test(tag + ' handles missing decorative art and keeps low-quality screens clear', async (t) => {
    const h = host(t, { missing: () => true, tier: 'low' });
    const ctrl = await open({ ...h.stageOptions, ...options });
    const [, lights] = parts(h);
    assert.equal(lights.children.length, 0);
    if (tag === 'prologue') assert.equal(parts(h)[0].alpha, 0);
    if (tag === 'starter') assert.ok(parts(h)[0].children.every((x) => x.alpha === 0));
    if (tag === 'hall') assert.equal(parts(h)[0].alpha, 0);
    ctrl.setQuality(quality());
    ctrl.setSpotlightSlot?.(2);
    ctrl.sparkleAtPedestal?.(1);
    ctrl.setAct?.(1);
    ctrl.pulseEvoSwitch?.('huoxintu');
    h.play();
    h.view.step();
    assert.equal(lights.children.length, 0);
    finish(h, ctrl);
  });
}

test('leaving during a texture load can dispose the completed stage without leaving a ticker behind', async (t) => {
  const gate = Promise.withResolvers();
  const h = host(t, { load: () => gate.promise });
  const waiting = [mountProloguePixi, mountStarterCeremonyPixi, mountOnboardingHallPixi].map((open) =>
    open({ ...options, ...h.stageOptions }),
  );
  let delivered = 0;
  const done = waiting.map(async (pending) => {
    const ctrl = await pending;
    delivered++;
    ctrl.destroy();
  });
  await settle();
  assert.deepEqual(h.ready, ['webgl', 'webgl', 'webgl']);
  assert.equal(delivered, 0);
  gate.resolve(null);
  await Promise.all(done);
  assert.equal(delivered, 3);
  h.release();
});

for (const [scene, open, budget, radius] of [
  ['intro', mountProloguePixi, 28, 0.21],
  ['pact', mountStarterCeremonyPixi, 24, 0.22],
  ['slots', mountOnboardingHallPixi, 20, 0.2],
]) {
  test(
    scene +
      ' keeps a fixed optical canvas, scales bursts before the first tick and releases expired sparks once',
    async (t) => {
      const h = host(t, { random: () => 0.5 });
      const ctrl = await open({ ...options, quality: quality(), host: {} });
      const [, stars] = parts(h);
      assert.deepEqual(h.view.opts, { width: 1280, height: 720, backgroundAlpha: 0 });
      assert.equal(stars.children.length, budget);
      const steady = stars.children[0];
      ctrl.setQuality(quality());
      assert.ok(steady === stars.children[0]);
      ctrl.setAct?.(1);
      ctrl.pulseEvoSwitch?.('huoxintu');
      ctrl.sparkleAtPedestal?.(1);
      const first = stars.children[budget];
      close(first.scale.x, radius);
      const tear = t.mock.method(first, 'destroy');
      const startY = steady.y;
      h.view.step(16);
      const delta = scene === 'intro' ? 0.24 : scene === 'pact' ? 0.7888 : 0.16;
      close(steady.y, startY - delta);
      const life = scene === 'intro' ? 0.925 : scene === 'pact' ? 0.79 : 0.9;
      const ramp = scene === 'intro' ? 0.15 : scene === 'pact' ? 0.14 : 0.2;
      close(first.alpha, 0.016 / life / ramp);
      h.view.step(50, 30);
      assert.equal(first.destroyed, true);
      assert.equal(tear.mock.callCount(), 1);
      ctrl.setQuality(quality('low'));
      assert.equal(stars.children.length, 0);
      ctrl.setAct?.(0);
      ctrl.setActiveStarter?.('youyalu');
      ctrl.sparkleAtPedestal?.(2);
      const [support] = parts(h);
      const ring = scene === 'pact' ? support.children[1] : support;
      const before = ring.rotation;
      h.view.step(50);
      assert.equal(ring.rotation, before);
      assert.equal(stars.children.length, 0);
      if (scene === 'pact') assert.equal(support.x, 981);
      ctrl.setQuality(quality('medium'));
      h.play();
      assert.equal(stars.children.length, budget / 2);
      if (scene === 'pact') assert.equal(support.children[0].alpha, 0.42);
      if (scene === 'intro') assert.equal(ring.alpha, 0.22);
      ctrl.setQuality(quality('medium', true));
      assert.equal(stars.children.length, 0);
      const stable = ring.rotation;
      h.view.step(40);
      assert.equal(ring.rotation, stable);
      ctrl.setQuality(quality());
      finish(h, ctrl);
    },
  );
  test(
    scene +
      ' cancels pending motion without re-killing finished effects or starting another animation on late input',
    async (t) => {
      const h = host(t);
      const ctrl = await open({ ...options, ...h.stageOptions });
      if (scene === 'slots') ctrl.setSpotlightSlot(0);
      if (scene === 'pact') ctrl.setActiveStarter('boboxiong');
      const old = h.tweens.at(-1);
      h.play();
      const completedKill = t.mock.method(old, 'kill');
      ctrl.setAct?.(2);
      ctrl.setSpotlightSlot?.(1);
      ctrl.setActiveStarter?.('youyalu');
      const pending = h.tweens.at(-1);
      rewind(old);
      if (scene === 'pact') void ctrl.playPactCelebration('youyalu');
      const total = h.tweens.length;
      finish(h, ctrl);
      assert.ok(!pending.parent, 'active tween should be killed');
      assert.equal(completedKill.mock.callCount(), 0, 'completed motion is no longer owned by the stage');
      assert.ok(h.timelines.every((tl) => !tl.parent));
      assert.equal(h.tweens.length, total);
    },
  );
}

test('a hall with no active character fades from the center rather than showing a default slot', async (t) => {
  const h = host(t);
  const ctrl = await mountOnboardingHallPixi({ ...h.stageOptions, spotlightSlot: null });
  const [halo] = parts(h);
  assert.equal(halo.alpha, 0);
  ctrl.setSpotlightSlot(0);
  h.tweens.at(-1).progress(0.5, false);
  close(halo.alpha, 0.245);
  close(halo.x, 323.25);
  h.play();
  ctrl.setSpotlightSlot(null);
  h.tweens.at(-1).progress(0.5, false);
  close(halo.alpha, 0.07);
  h.tweens.at(-1).progress(0.95, false);
  assert.equal(halo.alpha, 0);
  h.play();
  ctrl.setSpotlightSlot(1);
  h.play();
  ctrl.setQuality(quality('low'));
  assert.equal(halo.alpha, 0);
  ctrl.destroy();
  h.release();
});
