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
