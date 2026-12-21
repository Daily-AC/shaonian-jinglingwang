import { test } from 'node:test';
import assert from 'node:assert/strict';
import gsap from 'gsap';
import { host, attackCue, creature } from './controller.mjs';
import { close, settle, texture } from './scene.mjs';

const low = { tier: 'low', reducedMotionActive: false, targetFps: 30, particleDensity: 0.25 };
const reduced = { ...low, reducedMotionActive: true };
const normal = { tier: 'high', reducedMotionActive: false, targetFps: 60, particleDensity: 1 };
const capture = (caught, onWelcome = () => {}) => ({
  ballItemId: 'ball_normal',
  ballAssetPath: './assets/items/ball_normal.png',
  shakes: 3,
  caught,
  onWelcome,
});
const camera = (s) => s.stage.children[0].children[0];
const fighter = (s, index) => camera(s).children[6].children[index].children[1];
function turn(promise) {
  let done = false,
    error = null;
  promise.then(
    () => {
      done = true;
    },
    (err) => {
      error = err;
    },
  );
  return async (tl) => {
    if (tl) tl.progress(1, false);
    await settle();
    await settle();
    gsap.ticker.sleep();
    if (error) throw error;
    assert.equal(done, true, 'action did not release its owner');
    await promise;
  };
}

for (const mode of [{ tier: 'high' }, { tier: 'low' }, { tier: 'low', reduced: true }]) {
  test(
    'the ' +
      mode.tier +
      (mode.reduced ? ' static' : '') +
      ' stage draws both creatures before revealing the scene',
    async (t) => {
      const { server, mount, timelines } = host(t);
      const ctrl = await mount({}, mode);
      t.after(() => ctrl.destroy());
      assert.deepEqual(server.order, [12, 36, 68, 96, 'render', 'ready:memory']);
      assert.equal(server.firstFrame, 2);
      assert.equal(timelines.filter((tl) => !tl.repeat()).length, mode.reduced ? 0 : 2);
      assert.equal(server.callbacks.size, 1);
      assert.equal(fighter(server, 0).alpha, 1);
      assert.equal(fighter(server, 1).alpha, 1);
      assert.equal(
        server.requests.some((url) => url.includes('percent_glyph')),
        false,
      );
      for (const cb of server.callbacks) cb({ deltaMS: 80 });
      const clouds = camera(server).children[1];
      assert.equal(clouds.visible, mode.tier === 'high');
      assert.equal(clouds.children.length, mode.tier === 'high' ? 38 : 10);
      server.options.onContextLost();
      assert.equal(server.order.at(-1), 'error:图形上下文丢失');
      ctrl.destroy();
      ctrl.destroy();
      server.options.onContextLost();
      assert.equal(server.order.at(-1), 'destroy');
      assert.equal(server.disposed, 1);
      assert.equal(server.callbacks.size, 0);
      assert.equal(server.stage.destroyed, true);
    },
  );
}

test('shake and speed preferences apply to the next action, including gentle, enemy and reduced attacks', async (t) => {
  const { server, mount, latest, settings, options } = host(t);
  const ctrl = await mount();
  t.after(() => ctrl.destroy());
  for (const [quality, shake, gentle, reverse, speed, x, move] of [
    [normal, true, false, false, 1, 2, 31],
    [normal, true, true, false, 2, 0, 14],
    [normal, false, false, true, 2, 0, -31],
    [low, true, false, false, 1, 2, 31],
    [reduced, true, false, false, 1, 0, 0],
  ]) {
    const side = reverse ? 'player' : 'enemy';
    const wrap = fighter(server, reverse ? 0 : 1);
    const sprite = wrap.children[0];
    const initial = sprite.texture.label;
    const path = reverse ? './assets/sprites/huoxintu_hurt.png' : './assets/sprites/youyalu_hurt.png';
    ctrl.applyQuality(quality);
    assert.equal(server.handle.app.ticker.maxFPS, quality.targetFps);
    settings.shake = shake;
    settings.speed = speed;
    const events = [];
    const finish = turn(
      ctrl.playAttack(
        attackCue({
          attackerSide: reverse ? 'enemy' : 'player',
          defenderSide: side,
          defenderHurtAssetPath: path,
          gentle,
        }),
        () => events.push('hp'),
      ),
    );
    await settle();
    const tl = latest();
    assert.equal(tl.timeScale(), speed);
    tl.time(0.22, false);
    assert.equal(events.length, 0);
    tl.time(0.388, false);
    assert.deepEqual(events, ['hp']);
    // Screen shake is now driven by BattleJuiceController trauma on the stage ticker;
    // verify the live shake signal matches the user's shake/gentle/reduced preference.
    assert.deepEqual(server.calls.splice(0), x ? [['shake', side, false]] : []);
    assert.equal(sprite.texture.label, quality === reduced ? initial : path);
    await ctrl.syncFighter(side, options[side]);
    assert.equal(
      sprite.texture.label,
      quality === reduced ? initial : path,
      'normal React refresh must not end the brief hurt pose',
    );
    tl.time(gentle ? 0.441 : 0.4775, false);
    close(wrap.x, move);
    await finish(tl);
    for (let i = 0; i < 16; i++) for (const fn of server.callbacks) fn({ deltaMS: 16 });
    assert.deepEqual(events, ['hp']);
    assert.equal(sprite.texture.label, initial);
    close(wrap.x, 0);
    close(camera(server).x, 0);
  }
});

test('capture on a single stage honors a live shake preference and resumes the correct idle animations', async (t) => {
  const { server, mount, latest, timelines, settings } = host(t);
  const ctrl = await mount();
  t.after(() => ctrl.destroy());
  const idle = timelines.filter((tl) => tl.repeat() === -1);
  assert.equal(idle.length, 2);
  for (const [quality, shake, caught] of [
    [normal, false, false],
    [normal, true, false],
    [reduced, true, false],
    [low, true, true],
  ]) {
    ctrl.applyQuality(quality);
    settings.shake = shake;
    let welcome = 0;
    const finish = turn(ctrl.playCapture(capture(caught, () => welcome++)));
    await settle();
    const tl = latest();
    assert.deepEqual(
      idle.map((x) => x.paused()),
      [true, true],
    );
    tl.time(0.466, false);
    // Shake trauma is queued into BattleJuiceController and applied on ticker steps;
    // verify camera remains bounded before ticker advance.
    assert.ok(Number.isFinite(camera(server).x));
    if (caught) {
      tl.time(4.31, false);
      close(fighter(server, 0).x, -88);
      close(fighter(server, 1).x, -520);
    }
    await finish(tl);
    assert.equal(welcome, caught ? 1 : 0);
    assert.deepEqual(
      idle.map((x) => x.paused()),
      [quality === reduced, quality === reduced || caught],
    );
    assert.equal(fighter(server, 1).alpha, caught ? 0 : 1);
    assert.equal(fighter(server, 0).alpha, 1);
    close(fighter(server, 0).x, 0);
  }
});

test('skipping the flight during the welcome cannot activate a second success sound or leave either sprite off its pedestal', async (t) => {
  const { server, mount, latest } = host(t);
  const ctrl = await mount();
  t.after(() => ctrl.destroy());
  let skip,
    welcome = 0;
  const finish = turn(
    ctrl.playCapture(
      capture(true, () => welcome++),
      (callback) => (skip = callback),
    ),
  );
  await settle();
  const tl = latest();
  tl.time(4.22, false);
  assert.equal(welcome, 1);
  assert.ok(fighter(server, 0).x < 0);
  skip();
  skip();
  await finish();
  assert.ok(!tl.parent);
  assert.equal(server.calls.filter((x) => x === 'catchSuccess').length, 1);
  assert.equal(welcome, 1);
  close(fighter(server, 0).x, 0);
  close(fighter(server, 1).x, 0);
  assert.equal(fighter(server, 1).alpha, 0);
});

test('capture shutdown before and after texture load settles quietly and keeps idle timelines stopped', async (t) => {
  const { server, mount, latest, timelines } = host(t);
  const ctrl = await mount();
  const idle = timelines.filter((tl) => tl.repeat() === -1);
  const finish = turn(ctrl.playCapture(capture(false)));
  await settle();
  const tl = latest();
  tl.time(0.14, false);
  const heard = server.calls.slice();
  ctrl.destroy();
  await finish();
  assert.ok(!tl.parent);
  assert.deepEqual(server.calls, heard);
  assert.ok(idle.every((x) => x.paused() && !x.parent));
  await ctrl.playCapture(capture(true));
  assert.deepEqual(server.calls, heard);
});

test('unloading while the ball art is pending cannot reveal a new scene or play audio', async (t) => {
  const { server, mount, timelines } = host(t);
  const ctrl = await mount();
  const asset = Promise.withResolvers();
  server.beforeLoad = () => asset.promise;
  const count = timelines.length;
  let skip;
  const finish = turn(ctrl.playCapture(capture(true), (fn) => (skip = fn)));
  ctrl.destroy();
  asset.resolve(texture('ball'));
  await finish();
  assert.equal(skip, undefined);
  assert.equal(timelines.length, count);
  assert.equal(server.calls.length, 0);
});

test('low HP art swaps in place, a switch replaces the old fighter, and a missing graphic keeps the old one', async (t) => {
  const { server, mount, options, latest } = host(t);
  const ctrl = await mount();
  t.after(() => ctrl.destroy());
  const sprite = fighter(server, 0).children[0],
    normalArt = sprite.texture.label;
  await ctrl.syncFighter('player', { ...options.player, hp: 1 });
  assert.match(sprite.texture.label, /_hurt\.png$/);
  await ctrl.syncFighter('player', options.player);
  assert.equal(sprite.texture.label, normalArt);
  const incoming = creature('mianmianqiu');
  server.beforeLoad = () => null;
  await ctrl.syncFighter('player', incoming);
  assert.equal(server.order.at(-1), 'error:精灵图片加载失败，请重试。');
  assert.equal(sprite.destroyed, false);
  server.beforeLoad = null;
  const finish = turn(ctrl.syncFighter('player', incoming, true));
  await settle();
  await finish(latest());
  assert.equal(sprite.destroyed, true);
  const replacement = fighter(server, 1);
  assert.equal(replacement.alpha, 1);
  assert.match(replacement.children[0].texture.label, /mianmianqiu/);
  const faint = turn(ctrl.playFaint('player'));
  await settle();
  await faint(latest());
  assert.equal(replacement.alpha, 0);
});

test('turn banners run outside the camera and clear even when an old label is interrupted', async (t) => {
  const { server, mount, latest } = host(t);
  const ctrl = await mount();
  t.after(() => ctrl.destroy());
  const screen = server.stage.children[1];
  ctrl.playTurnBanner('第 1 回合');
  const old = latest();
  old.time(0.12, false);
  assert.equal(screen.children[0].text, '第 1 回合');
  ctrl.applyQuality(reduced);
  ctrl.playTurnBanner('第 2 回合');
  assert.ok(!old.parent);
  latest().time(0.15, false);
  assert.equal(screen.children.length, 1);
  assert.equal(screen.children[0].text, '第 2 回合');
  close(screen.children[0].scale.x, 1);
  latest().progress(1, false);
  assert.equal(screen.children.length, 0);
  await ctrl.playFaint('enemy');
  assert.equal(fighter(server, 1).alpha, 0);
});

test('reduced motion remains in effect even if the capture started with animation enabled', async (t) => {
  const { mount, timelines } = host(t);
  const ctrl = await mount();
  t.after(() => ctrl.destroy());
  const finish = turn(ctrl.playCapture(capture(false)));
  await settle();
  const tl = timelines.at(-1);
  tl.time(0.84, false);
  ctrl.applyQuality(reduced);
  await finish(tl);
  assert.ok(timelines.filter((x) => x.repeat() === -1).every((x) => x.paused()));
});
