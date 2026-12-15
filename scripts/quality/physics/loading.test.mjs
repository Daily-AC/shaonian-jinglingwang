import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Texture } from 'pixi.js';
import { host, sceneModule, quality, close, settle, signal } from './display.mjs';
import { frames } from './frames.mjs';

const { mountLoadingPixiStage: mount, getLoadingOrbX } = await sceneModule('onboarding/loadingPixi');
async function open(t, setup = {}, props = {}) {
  const h = host(t, setup);
  const interactions = [];
  const ctrl = await mount({
    ...h.stageOptions,
    initialPercent: 0,
    initialStatus: 'loading',
    onContentReady: () => h.ready.push('content'),
    onInteract: (e) => interactions.push(e),
    ...props,
  });
  const [rail, glow, balls, companion, lights] = h.view.stage.children[0]?.children ?? [];
  const [shadow, pet] = companion?.children ?? [];
  return { h, ctrl, rail, glows: glow?.children, orbs: balls?.children, shadow, pet, lights, interactions };
}

test('backwards progress restores the facing, four landing lights and breathing motion on touchdown', async (t) => {
  const { h, ctrl, pet, lights, shadow } = await open(t, {}, { initialPercent: 50 });
  assert.equal(pet.x, 640);
  assert.equal(lights.children.length, 16);
  const original = pet.scale.x;
  ctrl.setProgress(0, 'loading');
  const hop = h.tweens.at(-1);
  hop.progress(0.5, false);
  close(pet.x, 452);
  close(pet.y, 280);
  assert.ok(pet.scale.x < 0);
  close(shadow.scale.x, 0.42);
  hop.progress(1, false);
  close(pet.x, 264);
  close(pet.y, 342);
  close(pet.scale.x, original);
  close(shadow.alpha, 0.55);
  assert.equal(lights.children.length, 20);
  h.view.step(50, 3);
  assert.notEqual(pet.y, 342);
  h.view.step(50, 23);
  assert.equal(lights.children.length, 16);
  ctrl.destroy();
  h.release();
});

test('repeated cheers and jump retargets finish with a single resting pet and no ghost movement', async (t) => {
  const { ctrl, h, pet, interactions } = await open(t);
  ctrl.setProgress(20, 'loading');
  const hop = h.tweens.at(-1);
  hop.progress(0.15, false);
  ctrl.setProgress(65, 'loading');
  assert.ok(!hop.parent);
  h.play();
  close(pet.x, 734);
  ctrl.triggerCompanionCheer();
  const first = h.tweens.at(-1);
  first.progress(0.35, false);
  assert.ok(pet.y < 315);
  ctrl.triggerCompanionCheer();
  assert.ok(!first.parent);
  h.play();
  close(pet.y, 342);
  h.view.step(50);
  assert.ok(pet.y > 342);
  assert.deepEqual(
    interactions.map((i) => i.starCount),
    [1, 2],
  );
  ctrl.triggerCompanionCheer();
  ctrl.setProgress(32, 'loading');
  const unfinished = h.active;
  ctrl.destroy();
  assert.ok(unfinished.every((x) => !x.parent));
  h.release();
});

test('a nine-orb progress rail clamps both ends, distinguishes failure and can retry', async (t) => {
  const { h, ctrl, glows, orbs, rail, pet } = await open(t, { reduced: true }, { initialPercent: -1 });
  assert.deepEqual(h.ready, ['webgl', 'content']);
  const positions = [264, 358, 452, 546, 640, 734, 828, 922, 1016];
  assert.equal(getLoadingOrbX(-20), 264);
  assert.equal(getLoadingOrbX(41), 1016);
  assert.deepEqual(
    orbs.map((o) => o.x),
    positions,
  );
  assert.deepEqual(
    glows.map((o) => o.x),
    positions,
  );
  for (const o of orbs) {
    assert.equal(o.y, 382);
    assert.equal(o.cursor, 'pointer');
    assert.equal(o.eventMode, 'static');
    for (const sprite of o.children) close(sprite.width, 78);
  }
  assert.equal(rail.children[1].context.instructions.length, 0);
  const active = orbs[4];
  ctrl.setProgress(50, 'loading');
  h.view.step(20);
  assert.equal(pet.x, 640);
  close(pet.y, 342);
  assert.equal(active.children[0].alpha, 1);
  close(active.children[1].alpha, 0.53);
  close(glows[4].alpha, 0.65);
  close(glows[0].alpha, 0.73);
  const base = rail.children[1].context.instructions[0];
  assert.equal(base.data.style.color, 0xffb72b);
  assert.deepEqual(base.data.path.instructions[0].data.slice(0, 4), [264, 379, 376, 6]);
  ctrl.setProgress(55, 'error');
  h.view.step(20);
  assert.equal(rail.children[1].context.instructions[0].data.style.color, 0xf97316);
  close(active.children[1].alpha, 0.35);
  assert.equal(glows[4].tint, 0xff7040);
  signal(active, 'pointerover');
  close(active.scale.x, 1.06);
  signal(active, 'pointerout');
  close(active.scale.x, 1);
  ctrl.setProgress(101, 'complete');
  h.view.step(50);
  assert.ok(orbs.every((o) => o.children[0].alpha === 0 && o.children[1].alpha === 1));
  assert.equal(pet.x, 1016);
  assert.equal(h.later.length, 0);
  ctrl.reset();
  assert.equal(pet.x, 264);
  assert.equal(rail.children[1].context.instructions.length, 0);
  ctrl.destroy();
  h.release();
});

test('orbs, the sky and a cycling companion report only user-initiated stars, even when effects complete', async (t) => {
  const { h, ctrl, orbs, glows, lights, pet, interactions } = await open(t, {}, { initialPercent: 25 });
  const trace = frames();
  assert.equal(h.view.stage.eventMode, 'static');
  trace.frame(h.view.stage);
  h.view.step(100);
  trace.frame(h.view.stage);
  const first = orbs[0];
  signal(first, 'pointerover');
  h.play();
  close(first.scale.x, 1.09);
  assert.equal(signal(first).stopped, true);
  h.view.step(50, 3);
  trace.frame(h.view.stage);
  h.play();
  close(first.scale.x, 1.09);
  signal(first, 'pointerout');
  h.play();
  close(first.scale.x, 1);
  const end = h.tweens.at(-1);
  end.progress(0.3, false);
  end.progress(1, false);
  ctrl.triggerOrbBurst(-1);
  ctrl.triggerOrbBurst(8);
  signal(h.view.stage, 'pointertap', 750, 180);
  assert.deepEqual(interactions, [
    { kind: 'orb', starCount: 1, orbIndex: 0 },
    { kind: 'orb', starCount: 2, orbIndex: 8 },
    { kind: 'sky', starCount: 3, orbIndex: 2 },
  ]);
  h.view.step(50, 6);
  trace.frame(h.view.stage);
  assert.ok(glows[1].rotation > 0 && glows[2].rotation < 0);
  for (const [i, name] of ['幼芽鹿', '波波熊', '火心兔'].entries()) {
    for (let k = 0; k < 3; k++) {
      assert.equal(signal(pet).stopped, true);
      h.play();
    }
    assert.deepEqual(interactions.at(-1), { kind: 'companion', companionName: name, starCount: 6 + i * 3 });
    assert.match(pet.texture.label, [/youyalu/, /boboxiong/, /huoxintu/][i]);
    trace.frame(h.view.stage);
    h.view.step(50, 25);
  }
  assert.equal(lights.children.length, 16);
  ctrl.setProgress(85, 'loading');
  h.play();
  h.view.step(50, 5);
  ctrl.setProgress(100, 'complete');
  assert.equal(h.later.length, 10);
  ctrl.setProgress(100, 'complete');
  assert.equal(h.later.length, 10);
  h.trigger();
  h.play();
  h.view.step(50, 4);
  trace.frame(h.view.stage);
  assert.equal(interactions.length, 12);
  assert.ok(lights.children.length <= 68);
  ctrl.reset();
  ctrl.setProgress(44, 'complete');
  assert.equal(h.later.length, 10);
  const [tick] = h.view.callbacks();
  ctrl.destroy();
  ctrl.destroy();
  h.trigger();
  tick({ deltaMS: 50 });
  ctrl.triggerCompanionCheer();
  ctrl.triggerOrbBurst(3);
  ctrl.setQuality(quality());
  ctrl.reset();
  ctrl.setProgress(70, 'loading');
  assert.equal(interactions.length, 12);
  h.release();
  assert.equal(trace.digest(), 'dfa3963f4a51907358b58ffe25f80889419dd6729e92ba7c986446e3f5432fc1');
});

test('quality switches reduce ambient counts, cap bursts and keep the held companion aligned', async (t) => {
  const { h, ctrl, lights, pet } = await open(t, { random: () => 0 });
  h.view.step(50, 101);
  assert.ok(lights.children.every((p) => p.y > 590));
  ctrl.setQuality(quality('medium'));
  assert.equal(lights.children.length, 8);
  ctrl.setQuality(quality('medium'));
  ctrl.triggerOrbBurst(0);
  assert.equal(lights.children.length, 13);
  for (let n = 0; n < 10; n++) ctrl.triggerOrbBurst(3);
  assert.equal(lights.children.length, 32);
  h.view.step(50, 24);
  ctrl.setQuality(quality('low'));
  assert.equal(lights.children.length, 0);
  for (let n = 0; n < 12; n++) ctrl.triggerOrbBurst(4);
  assert.equal(lights.children.length, 12);
  h.view.step(50, 20);
  ctrl.setQuality(quality('low', true));
  ctrl.triggerCompanionCheer();
  assert.equal(lights.children.length, 0);
  ctrl.setQuality(quality('high'));
  ctrl.setProgress(15, 'loading');
  h.tweens.at(-1).progress(0.002, false);
  ctrl.setProgress(0, 'loading');
  close(pet.x, 264);
  ctrl.destroy();
  h.release();
});

test('an unavailable GPU or missing images do not block the loading screen controls', async (t) => {
  const { h, ctrl } = await open(t, { failed: true });
  assert.deepEqual(h.ready, ['canvas_fallback']);
  assert.equal(ctrl.backend, 'canvas_fallback');
  ctrl.setProgress(50, 'error');
  ctrl.triggerCompanionCheer();
  ctrl.setQuality(quality());
  ctrl.triggerOrbBurst(0);
  ctrl.reset();
  ctrl.destroy();
  h.failed = false;
  h.load = async () => null;
  const next = await mount({ ...h.stageOptions, initialPercent: 100, initialStatus: 'complete' });
  const [, glows, balls, actors, lights] = h.view.stage.children[0].children;
  assert.equal(glows.children.length, 9);
  assert.equal(balls.children.length, 9);
  assert.ok(actors.children[1].texture === Texture.EMPTY);
  next.triggerCompanionCheer();
  next.triggerOrbBurst(0);
  h.play();
  h.view.step();
  assert.equal(lights.children.length, 0);
  next.destroy();
  h.release();
});

test('preloaded completion is silent; a later retry celebrates once and quality changes preserve ongoing taps', async (t) => {
  const { h, ctrl, lights } = await open(t, {}, { initialStatus: 'complete', initialPercent: 100 });
  assert.equal(h.later.length, 0);
  ctrl.setProgress(100, 'complete');
  assert.equal(h.later.length, 0);
  ctrl.triggerOrbBurst(4);
  assert.equal(lights.children.length, 23);
  const burst = lights.children.slice(-7);
  ctrl.setQuality(quality('medium'));
  assert.equal(lights.children.length, 15);
  assert.ok(burst.every((s) => s.parent === lights));
  h.view.step(50, 25);
  assert.equal(lights.children.length, 8);
  ctrl.reset();
  ctrl.setProgress(100, 'loading');
  assert.equal(h.later.length, 10);
  ctrl.setProgress(100, 'complete');
  assert.equal(h.later.length, 10);
  ctrl.destroy();
  h.trigger();
  h.release();
});

test('an owner that left before the companion loaded can still dispose the completed stage', async (t) => {
  const gate = Promise.withResolvers();
  const h = host(t, { load: () => gate.promise });
  let delivered = false;
  const pending = mount({ ...h.stageOptions, initialPercent: 0, initialStatus: 'loading' }).then((ctrl) => {
    delivered = true;
    ctrl.destroy();
  });
  await settle();
  assert.deepEqual(h.ready, ['webgl']);
  assert.equal(delivered, false);
  gate.resolve(null);
  await pending;
  assert.equal(delivered, true);
  h.release();
});

test('short frames show the hover ramp, hop curves, breathing and the return to a quiet state', async (t) => {
  const { h, ctrl, pet, shadow, orbs, lights, glows, rail } = await open(t, {}, { initialPercent: 33 });
  assert.deepEqual(h.view.opts, { width: 1280, height: 720, backgroundAlpha: 0 });
  assert.equal(pet.eventMode, 'static');
  assert.equal(pet.cursor, 'pointer');
  const trace = frames();
  const take = (fraction, delta = 17) => {
    if (fraction !== null) for (const tw of h.active) tw.totalProgress(fraction, false);
    h.view.step(delta);
    trace.frame(h.view.stage);
  };
  ctrl.setProgress(35, 'loading');
  assert.equal(h.later.length, 0);
  const target = orbs[3];
  signal(target, 'pointerover');
  take(0.35);
  take(1);
  const hover = h.tweens.at(-1);
  const released = t.mock.method(hover, 'kill');
  signal(target);
  take(0.04);
  take(0.38);
  take(0.83);
  take(1);
  signal(target, 'pointerout');
  take(0.38);
  take(1);
  ctrl.setProgress(55, 'error');
  take(0.2);
  take(0.47);
  take(0.75);
  take(1);
  assert.equal(glows[4].tint, 0xff7040);
  assert.ok(pet.scale.x > 0);
  close(shadow.scale.x, 1);
  ctrl.setProgress(40, 'loading');
  take(0.12);
  take(0.28);
  take(0.67);
  take(1);
  signal(pet);
  take(0.2);
  take(0.38);
  take(0.72);
  take(1);
  ctrl.setProgress(100, 'complete');
  assert.equal(h.later.length, 10);
  trace.add(h.later.map((tween) => tween.delay()));
  const [cheer] = h.later.splice(-1);
  const before = h.tweens.length;
  cheer.totalTime(0.001, false);
  assert.ok(h.tweens.length > before);
  take(0.18);
  h.trigger();
  take(0.5);
  take(1);
  for (let i = 0; i < 28; i++) h.view.step(50);
  assert.equal(lights.children.length, 16);
  ctrl.setProgress(98, 'loading');
  take(null);
  ctrl.reset();
  assert.equal(pet.x, 264);
  ctrl.setProgress(25 / 94, 'loading');
  assert.equal(rail.children[1].context.instructions.length, 0);
  ctrl.setProgress(0.27, 'loading');
  assert.equal(rail.children[1].context.instructions.length, 2);
  ctrl.setProgress(50, 'loading');
  take(0.35);
  ctrl.reset();
  assert.equal(pet.x, 264);
  assert.equal(rail.children[1].context.instructions.length, 0);
  ctrl.destroy();
  assert.equal(released.mock.callCount(), 0);
  h.release();
  assert.equal(trace.digest(), '3f397a683fbc34161d2f1d834a6148f02911fae4711221aedd7568d132b255f5');
});

test('wave effects are silent on warm entry and stop immediately on exit; absent optional art preserves the prior skin', async (t) => {
  const h = host(t, { missing: (path) => path.endsWith('youyalu.png') });
  for (const [initialPercent, initialStatus] of [
    [100, 'loading'],
    [0, 'complete'],
    [47, 'complete'],
  ]) {
    const ctrl = await mount({ host: {}, quality: quality(), initialPercent, initialStatus });
    assert.equal(h.later.length, 0);
    const stage = h.view.stage;
    const [, glows, orbs, actors] = stage.children[0].children;
    const current = actors.children[1];
    const first = current.texture;
    for (let i = 0; i < 3; i++) signal(current);
    assert.ok(current.texture === first);
    ctrl.reset();
    h.play();
    ctrl.setProgress(100, 'loading');
    assert.equal(h.later.length, 10);
    signal(stage, 'pointertap', 500, 200);
    for (const node of orbs.children) assert.equal(node.children[1].alpha, 1);
    const count = h.tweens.length;
    ctrl.destroy();
    h.trigger();
    assert.equal(h.tweens.length, count);
    assert.ok(glows.destroyed);
  }
  h.release();
});

test('one tap on low quality creates two particles and switching reduced motion during loading removes the ambient layer', async (t) => {
  const { h, ctrl, orbs, pet, lights, glows } = await open(t, { tier: 'low' });
  ctrl.triggerOrbBurst(3);
  assert.equal(lights.children.length, 2);
  h.play();
  h.view.step(50, 25);
  ctrl.setQuality(quality('high'));
  assert.equal(lights.children.length, 16);
  const before = lights.children[0];
  ctrl.setQuality(quality('high'));
  assert.ok(before === lights.children[0]);
  ctrl.setQuality(quality('high', true));
  assert.equal(lights.children.length, 0);
  const count = h.tweens.length;
  ctrl.triggerCompanionCheer();
  ctrl.triggerOrbBurst(2);
  ctrl.setProgress(66, 'loading');
  const original = glows.map((glow) => [glow.x, glow.y, glow.rotation]);
  h.view.step(17, 40);
  assert.equal(h.tweens.length, count);
  assert.equal(pet.x, 734);
  assert.deepEqual(
    glows.map((glow) => [glow.x, glow.y, glow.rotation]),
    original,
  );
  assert.ok(orbs.every((node) => Number.isFinite(node.x)));
  ctrl.setQuality(quality());
  ctrl.setProgress(90, 'loading');
  const hop = h.tweens.at(-1);
  hop.progress(0.001, false);
  const previous = h.tweens.length;
  ctrl.setProgress(66, 'loading');
  assert.equal(h.tweens.length, previous);
  ctrl.destroy();
  ctrl.setQuality(quality('medium'));
  h.release();
});

test('restarting while the companion is in flight cannot land on the old progress marker', async (t) => {
  const { h, ctrl, pet, shadow, interactions } = await open(t, {}, { initialPercent: 90 });
  const scale = [pet.scale.x, pet.scale.y];
  ctrl.setProgress(38, 'loading');
  h.tweens.at(-1).progress(0.45, false);
  assert.ok(pet.x > 546 && pet.x < 1016 && pet.scale.x < 0);
  ctrl.triggerCompanionCheer();
  const jump = h.tweens.at(-1);
  jump.progress(0.25, false);
  assert.ok(pet.y < 327);
  ctrl.reset();
  assert.equal(pet.x, 264);
  for (const task of h.active) task.totalProgress(0.68, false);
  assert.deepEqual([pet.x, pet.y, shadow.x], [264, 342, 264]);
  h.play();
  assert.deepEqual([pet.x, pet.y, pet.scale.x, pet.scale.y], [264, 342, ...scale]);
  ctrl.setProgress(23, 'loading');
  h.play();
  assert.equal(pet.x, 452);
  ctrl.triggerCompanionCheer();
  assert.deepEqual(
    interactions.map((e) => e.starCount),
    [1, 2],
  );
  ctrl.destroy();
  h.release();
});
test('an instant retarget before takeoff or under reduced motion cannot resume a superseded hop', async (t) => {
  const { h, ctrl, pet } = await open(t);
  const base = pet.scale.x;
  ctrl.setProgress(15, 'loading');
  h.tweens.at(-1).progress(0.002, false);
  ctrl.setProgress(0, 'loading');
  h.play();
  assert.equal(pet.x, 264);
  ctrl.setProgress(65, 'loading');
  h.tweens.at(-1).progress(0.31, false);
  ctrl.setQuality(quality('medium', true));
  ctrl.setProgress(44, 'loading');
  h.play();
  assert.deepEqual([pet.x, pet.y, pet.scale.x], [546, 342, base]);
  ctrl.destroy();
  h.release();
});
test('restarting while completion is queued discards the old wave and preserves one new celebration', async (t) => {
  const { h, ctrl, pet, interactions } = await open(t);
  ctrl.setProgress(100, 'complete');
  assert.equal(h.later.length, 10);
  ctrl.reset();
  h.play();
  const count = h.tweens.length;
  h.trigger();
  assert.equal(h.tweens.length, count);
  assert.equal(pet.x, 264);
  ctrl.setProgress(100, 'complete');
  assert.equal(h.later.length, 10);
  const current = h.tweens.length;
  h.trigger();
  assert.ok(h.tweens.length > current);
  h.play();
  assert.equal(pet.x, 1016);
  assert.deepEqual(interactions, []);
  ctrl.destroy();
  h.release();
});
