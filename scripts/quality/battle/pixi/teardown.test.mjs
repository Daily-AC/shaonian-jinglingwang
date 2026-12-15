import { test } from 'node:test';
import assert from 'node:assert/strict';
import { host, attackCue } from './controller.mjs';
import { settle } from './scene.mjs';

test('tearing down after impact cannot mutate destroyed fighters and the turn promise settles', async (t) => {
  const { server, mount, latest } = host(t);
  const ctrl = await mount();
  let done = false,
    applied = 0;
  const completion = ctrl
    .playAttack(attackCue(), () => {
      applied++;
    })
    .then(() => {
      done = true;
    });
  await settle();
  const tl = latest();
  assert.equal(tl.repeat(), 0);
  tl.time(0.4775, false);
  assert.equal(applied, 1);
  ctrl.destroy();
  assert.equal(server.stage.destroyed, true);
  if (tl.parent) tl.progress(1, false);
  await settle();
  assert.equal(done, true);
  await completion;
  assert.equal(applied, 1);
  assert.equal(server.disposed, 1);
});

for (const variant of ['ordinary', 'support', 'reduced']) {
  test('unmount before ' + variant + ' impact prevents a late HP commit', async (t) => {
    const { server, mount, latest } = host(t);
    const ctrl = await mount();
    if (variant === 'reduced')
      ctrl.applyQuality({ tier: 'low', reducedMotionActive: true, targetFps: 30, particleDensity: 0.3 });
    const { SKILLS } = await import('../../../../src/data/skills.ts');
    const cue =
      variant === 'support'
        ? attackCue({ skill: SKILLS.xuqi, damage: 0, statDeltaSummary: '攻击 +1' })
        : attackCue();
    let done = false,
      applied = 0;
    const completion = ctrl
      .playAttack(cue, () => {
        applied++;
      })
      .then(() => {
        done = true;
      });
    await settle();
    const tl = latest();
    tl.time(0.1, false);
    ctrl.destroy();
    assert.equal(server.stage.destroyed, true);
    if (tl.parent) tl.progress(1, false);
    await settle();
    assert.equal(done, true);
    assert.equal(applied, 0);
    await completion;
  });
}

test('teardown while the hurt texture is loading cannot start a second timeline', async (t) => {
  const { server, mount, timelines } = host(t);
  const ctrl = await mount();
  const load = Promise.withResolvers();
  server.beforeLoad = () => load.promise;
  const count = timelines.length;
  let applied = 0,
    done = false,
    failed;
  const completion = ctrl
    .playAttack(attackCue(), () => {
      applied++;
    })
    .then(
      () => {
        done = true;
      },
      (err) => {
        failed = err;
      },
    );
  await settle();
  assert.equal(timelines.length, count);
  ctrl.destroy();
  load.resolve(null);
  await settle();
  assert.ifError(failed);
  assert.equal(timelines.length, count);
  assert.equal(done, true);
  assert.equal(applied, 0);
  await completion;
});

test('teardown during playFaint or animated switch-in kills active GSAP timelines cleanly without null-position crashes', async (t) => {
  const { server, mount, latest } = host(t);
  const ctrl = await mount();

  // Case 1: destroy() mid-playFaint
  let faintSettled = false;
  const faintPromise = ctrl.playFaint('enemy').then(() => {
    faintSettled = true;
  });
  await settle();
  const faintTl = latest();
  faintTl.time(0.1, false);
  ctrl.destroy();
  assert.equal(server.stage.destroyed, true);
  if (faintTl.parent) faintTl.progress(1, false);
  await settle();
  assert.equal(faintSettled, true);
  await faintPromise;

  // Case 2: destroy() mid-animated syncFighter switch-in
  const second = host(t);
  const ctrl2 = await second.mount();
  const { createSpriteInstance } = await import('../../../../src/engine/core.ts');
  const incoming = createSpriteInstance('bobo', 20, { crownTarget: 3 });
  let switchSettled = false;
  const switchPromise = ctrl2.syncFighter('player', incoming, true, 120).then(() => {
    switchSettled = true;
  });
  await settle();
  const switchTl = second.latest();
  switchTl.time(0.08, false);
  ctrl2.destroy();
  assert.equal(second.server.stage.destroyed, true);
  if (switchTl.parent) switchTl.progress(1, false);
  await settle();
  assert.equal(switchSettled, true);
  await switchPromise;
});
