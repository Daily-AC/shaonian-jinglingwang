import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GlProgram, Sprite } from 'pixi.js';
import { audio } from '../../../../src/engine/audio.ts';
import { scene, settle, close, layers } from './scene.mjs';
import { captureCases } from './cases.mjs';
import { throwTimes, renderSamples } from './frames.mjs';
import expected from './reference.json' with { type: 'json' };

const xyz = (item) => [item.x, item.y, item.rotation];
function wide(s, caught) {
  const { cameraRig, cameraRoot } = s.ctx;
  assert.deepEqual(
    [cameraRig.x, cameraRig.y, cameraRig.scale.x, cameraRig.scale.y, cameraRoot.x, cameraRoot.y],
    [640, 360, 1, 1, 0, 0],
  );
  for (const [side, fighter] of Object.entries(s.fighters)) {
    assert.deepEqual(xyz(fighter.visualWrap), [0, 0, 0]);
    assert.deepEqual(
      [
        fighter.visualWrap.scale.x,
        fighter.visualWrap.scale.y,
        fighter.shadow.x,
        fighter.shadow.scale.x,
        fighter.shadow.scale.y,
      ],
      [1, 1, 0, 1, 1],
    );
    const hidden = side === 'enemy' && caught;
    assert.equal(fighter.visualWrap.alpha, hidden ? 0 : 1);
    close(fighter.shadow.alpha, hidden ? 0 : 0.46);
  }
  if (s.permanent) assert.deepEqual(s.fighters.enemy.sprite.filters, [s.permanent]);
}

test('the new companion lands beside the original partner, takes a bow and returns to the roster exactly once', async (t) => {
  const sounds = [];
  t.mock.method(audio, 'playSfx', (id) => sounds.push(id));
  const s = scene();
  await s.capture();
  const guest = s.fighters.enemy,
    host = s.fighters.player;
  const stars = s.ctx.popupLayer.children;
  assert.equal(stars.length, 3);
  for (const [i, light] of stars.entries()) {
    assert.equal(light.texture.label, 'chargeStar');
    assert.deepEqual([light.x, light.y, light.tint], [904 + 40 * i, 377 - (i === 1 ? 10 : 0), 0xffd65e]);
    assert.equal(light.alpha, 0);
  }
  s.at(1.05);
  assert.equal(guest.sprite.filters[0], s.permanent);
  assert.equal(
    guest.sprite.filters.length,
    2,
    'high quality uses a temporary dissolve on top of the existing palette',
  );
  s.at(1.8);
  assert.deepEqual(sounds, ['ballThrow', 'hit', 'ballOpen', 'click', 'hit']);
  for (const [i, time] of [2.03, 2.46, 2.97].entries()) {
    s.at(time);
    assert.equal(stars.filter((x) => x.alpha === 1).length, i + 1);
    assert.equal(sounds.filter((id) => id === 'ballShake').length, i + 1);
  }
  s.at(3.55);
  assert.deepEqual(s.trace, [['ball', './assets/items/ball_normal.png']]);
  s.at(3.57);
  assert.equal(sounds.at(-1), 'catchSuccess');
  assert.deepEqual(s.trace.at(-1), ['welcome']);
  s.at(3.64);
  close(guest.visualWrap.y, -24);
  s.at(3.97);
  close(guest.visualWrap.x, -260);
  close(guest.visualWrap.y, -120);
  close(guest.visualWrap.rotation, 0);
  close(guest.shadow.x, -260);
  close(guest.shadow.alpha, 0);
  assert.deepEqual(guest.sprite.filters, [s.permanent]);
  s.at(4.3);
  close(guest.baseX + guest.visualWrap.x, host.baseX + 88);
  close(host.visualWrap.x, -88);
  close(host.shadow.x, -88);
  close(guest.shadow.alpha, 0.46);
  close(guest.visualWrap.y, 0);
  close(s.ctx.cameraRig.scale.x, 1.24);
  s.at(4.455);
  close(host.visualWrap.y, -24);
  close(host.visualWrap.rotation, 0.06);
  s.at(4.65);
  close(host.visualWrap.y, 0);
  close(host.visualWrap.scale.x, 0.78);
  close(guest.visualWrap.scale.x * guest.sprite.width, 215);
  assert.equal(s.trace.filter((e) => e[0] === 'welcome').length, 1);
  await s.end();
  wide(s, true);
});

test('breakout restores the palette, anchor and shadow without playing the success signal', async (t) => {
  const sounds = [];
  t.mock.method(audio, 'playSfx', (id) => sounds.push(id));
  const s = scene();
  await s.capture(false, 2, 'ball_ultra');
  s.at(1.1);
  assert.equal(s.fighters.enemy.sprite.filters.length, 2);
  s.at(2.98);
  assert.deepEqual(sounds.slice(-3), ['ballShake', 'ballShake', 'hit']);
  assert.equal(s.ctx.vfxLayer.children.find((x) => x.texture?.label === 'sealRing').tint, 0xef4444);
  s.at(3.4);
  assert.deepEqual(s.fighters.enemy.sprite.filters, [s.permanent]);
  assert.equal(
    s.trace.some((e) => e[0] === 'welcome'),
    false,
  );
  await s.end();
  wide(s, false);
});

test('reduced motion uses one static ball, no camera travel, and a single verdict sound', async (t) => {
  const sounds = [];
  t.mock.method(audio, 'playSfx', (id) => sounds.push(id));
  for (const caught of [true, false]) {
    const s = scene({ reduced: true, shake: true });
    await s.capture(caught);
    assert.equal(s.ctx.vfxLayer.children.length, 1);
    const [ball] = s.ctx.vfxLayer.children;
    assert.ok(ball instanceof Sprite);
    assert.equal(ball.width, 56);
    assert.deepEqual([ball.x, ball.y, ball.anchor.x, ball.anchor.y], [944, 385, 0.5, 0.5]);
    s.at(0.6);
    close(ball.alpha, 1);
    close(s.fighters.enemy.visualWrap.alpha, 0.16);
    assert.deepEqual([s.ctx.cameraRig.x, s.ctx.cameraRig.y, s.ctx.cameraRig.scale.x], [640, 360, 1]);
    assert.deepEqual(sounds, []);
    s.at(0.8);
    assert.deepEqual(sounds.splice(0), [caught ? 'catchSuccess' : 'ballShake']);
    await s.end();
    wide(s, caught);
  }
});

test('skip works both before the first frame and mid-flight; stale callbacks cannot play the whole sequence', async (t) => {
  const sounds = [];
  t.mock.method(audio, 'playSfx', (id) => sounds.push(id));
  for (const immediate of [false, true]) {
    const s = scene();
    if (immediate)
      s.ctx.onTimelineReady = (skip) => {
        s.skip = skip;
        skip();
      };
    await s.capture(true);
    if (!immediate) {
      s.at(0.13);
      assert.deepEqual(sounds.splice(0), ['ballThrow']);
      s.ctx.cameraRoot.position.set(3.25, -1.5);
      s.skip();
    }
    await settle();
    assert.equal(s.completed, true);
    assert.equal(sounds.length, 0);
    for (const key of layers) assert.equal(s.ctx[key].children.length, 0);
    assert.ok(!s.timeline.parent, 'finished action must leave the parent timeline');
    assert.equal(
      s.trace.some((e) => e[0] === 'welcome'),
      false,
    );
    wide(s, true);
    // The next owner's transform must not be reset by a late completion.
    assert.equal(getEventListeners(s.abort.signal, 'abort').length, 0);
    const staleKill = t.mock.method(s.timeline, 'kill');
    s.fighters.player.visualWrap.x = 11;
    s.skip();
    s.timeline.eventCallback('onComplete')?.();
    assert.equal(s.fighters.player.visualWrap.x, 11);
    assert.equal(staleKill.mock.callCount(), 0);
  }
});

test('aborting after a throw resolves without replaying the verdict or touching a destroyed scene', async (t) => {
  const sounds = [];
  t.mock.method(audio, 'playSfx', (id) => sounds.push(id));
  const s = scene();
  let before;
  s.abort.signal.addEventListener('abort', () => {
    before = xyz(s.fighters.enemy.visualWrap);
    // A queued render can still run between the abort event and timeline teardown.
    s.at(3.99);
  });
  await s.capture(true);
  s.at(3.91);
  const heard = sounds.slice();
  s.abort.abort();
  await settle();
  assert.equal(s.completed, true);
  assert.ok(!s.timeline.parent, 'finished action must leave the parent timeline');
  assert.deepEqual(xyz(s.fighters.enemy.visualWrap), before);
  s.skip();
  s.timeline.eventCallback('onComplete')?.();
  assert.deepEqual(sounds, heard);
  assert.deepEqual(xyz(s.fighters.enemy.visualWrap), before);
});

test('missing fighter, texture and canceled loads bail out; absent optional art or filters still settle', async (t) => {
  t.mock.method(audio, 'playSfx', () => {});
  for (const kind of ['actor', 'texture', 'aborted']) {
    const s = scene();
    if (kind === 'actor') s.ctx.getDefender = () => null;
    if (kind === 'texture') s.ctx.loadBallTexture = async () => null;
    if (kind === 'aborted') s.abort.abort();
    await s.capture(false);
    assert.equal(s.completed, true);
    assert.equal(s.timeline, null);
  }
  const absent = [
    'beamFunnel',
    'sealRing',
    'starBurst',
    'breakBurst',
    'trailComet',
    'groundShock',
    'chargeStar',
  ];
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));
  const noFriend = scene({ missing: absent });
  noFriend.ctx.getPartner = () => null;
  await noFriend.capture(true, 2);
  assert.equal(noFriend.ctx.popupLayer.children.length, 0);
  await noFriend.end();
  const noStars = scene({ missing: absent, tier: 'low' });
  await noStars.capture(true, 1);
  await noStars.end();
  wide(noStars, true);
  t.mock.method(GlProgram, 'from', () => {
    throw new Error('no shader support');
  });
  const fallback = scene({ missing: absent, shake: false, shiny: false });
  await fallback.capture(false, 2);
  fallback.at(1);
  assert.equal(fallback.fighters.enemy.sprite.filters?.length ?? 0, 0);
  await fallback.end();
  wide(fallback, false);
  assert.deepEqual(warnings, []);
});

test('capture frame regressions include all ball colors, shake counts and quality tiers', async (t) => {
  t.mock.method(audio, 'playSfx', () => {});
  for (const [name, [options, ...args]] of Object.entries(captureCases)) {
    const s = scene(options);
    await s.capture(...args);
    assert.equal(await renderSamples(s, throwTimes), expected['capture-' + name], name);
  }
});

test('half particle density uses nine motes for each arrival or breakout', async (t) => {
  t.mock.method(audio, 'playSfx', () => {});
  for (const caught of [true, false]) {
    const bursts = [];
    const s = scene({ density: 0.5 });
    s.ctx.juice = new Proxy(
      {
        particles: {
          spawnBurst(cfg) {
            bursts.push(cfg);
          },
        },
      },
      {
        get(target, prop) {
          return prop in target ? target[prop] : () => {};
        },
      },
    );
    await s.capture(caught);
    await s.end();
    const expectedX = caught ? 336 : 944,
      expectedY = caught ? 406 : 462;
    const matched = bursts.filter((b) => b.x === expectedX && b.y === expectedY);
    assert.ok(matched.length >= 1, 'expected pooled particle burst at arrival/breakout');
    assert.equal(matched[0].count, 9);
    wide(s, caught);
  }
});
