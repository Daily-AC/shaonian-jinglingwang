import { test } from 'node:test';
import assert from 'node:assert/strict';
import gsap from 'gsap';
import { Container } from 'pixi.js';
import {
  disposeTimeline,
  isLiveActionTimeline,
  killNodeTreeTweens,
  killTargetTweens,
} from '../../../../src/v2/battle/battleGsapLifecycle.ts';
import { host, attackCue, creature } from './controller.mjs';
import { scene, settle, texture } from './scene.mjs';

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

test('syncFighter replacing a fighter during playAttack hurt-texture load aborts cleanly without touching destroyed visualWrap', async (t) => {
  const { server, mount, timelines, latest } = host(t);
  const ctrl = await mount();
  t.after(() => ctrl.destroy());

  const hurtLoad = Promise.withResolvers();
  server.beforeLoad = (path) => {
    if (path.endsWith('_hurt.png')) return hurtLoad.promise;
    return texture(path);
  };

  let attackSettled = false;
  let attackError = null;
  const attackPromise = ctrl.playAttack(attackCue(), () => {}).then(
    () => {
      attackSettled = true;
    },
    (err) => {
      attackError = err;
    },
  );
  await settle();

  // Replace enemy fighter while playAttack is awaiting hurt texture
  const incoming = creature('mianmianqiu');
  const switchPromise = ctrl.syncFighter('enemy', incoming, true);
  await settle();
  const switchTl = latest();
  switchTl.progress(1, false);
  await switchPromise;

  const timelinesBeforeHurt = timelines.length;
  // Now resolve the stale hurt texture load
  hurtLoad.resolve(texture('./assets/sprites/youyalu_hurt.png'));
  await settle();

  // Advance any non-repeating action timeline that might have mistakenly started
  const newActionTimelines = timelines.slice(timelinesBeforeHurt).filter((tl) => tl.repeat() === 0);
  for (const tl of newActionTimelines) {
    if (tl.parent) tl.progress(1, false);
  }
  await settle();

  assert.ifError(attackError);
  assert.equal(newActionTimelines.length, 0, 'stale attack must not create a timeline for a disposed slot');
  assert.equal(attackSettled, true, 'attack promise must settle instead of hanging');
  await attackPromise;

  const fighters = server.stage.children[0].children[0].children[6].children;
  assert.equal(fighters.length, 2);
  assert.equal(fighters[1].destroyed, false);
  assert.equal(fighters[1].children[1].alpha, 1);
});

test('syncFighter replacing attacker or defender mid-playAttack cancels the active timeline cleanly and settles the promise', async (t) => {
  const { SKILLS } = await import('../../../../src/data/skills.ts');
  for (const scenario of [
    { side: 'enemy', cue: attackCue() },
    { side: 'player', cue: attackCue() },
    { side: 'player', cue: attackCue({ skill: SKILLS.xuqi, damage: 0, statDeltaSummary: '攻击 +1' }) },
  ]) {
    const { server, mount, timelines, latest } = host(t);
    const ctrl = await mount();
    t.after(() => ctrl.destroy());

    let attackSettled = false;
    let attackError = null;
    const attackPromise = ctrl.playAttack(scenario.cue, () => {}).then(
      () => {
        attackSettled = true;
      },
      (err) => {
        attackError = err;
      },
    );
    await settle();
    const atkTl = latest();
    atkTl.time(0.22, false);

    // Replace the fighter mid-attack, triggering disposeSlot
    const incoming = creature('mianmianqiu');
    const switchPromise = ctrl.syncFighter(scenario.side, incoming, true);
    await settle();

    // Old attack timeline must already be killed and its promise settled
    assert.ok(!atkTl.parent, 'disposing an active fighter must kill the in-flight attack timeline');
    if (atkTl.parent) atkTl.progress(1, false);
    await settle();
    assert.ifError(attackError);
    assert.equal(attackSettled, true, 'interrupted playAttack must resolve cleanly');
    await attackPromise;

    // Complete new fighter's switch-in and verify stage state is clean
    const switchTl = timelines.filter((tl) => tl.repeat() === 0).at(-1);
    if (switchTl?.parent) switchTl.progress(1, false);
    await switchPromise;

    const cameraRig = server.stage.children[0];
    assert.equal(cameraRig.scale.x, 1);
    assert.equal(cameraRig.x, 640);
    assert.equal(cameraRig.y, 360);
    const fighters = cameraRig.children[0].children[6].children;
    assert.equal(fighters.length, 2);
    for (const root of fighters) {
      assert.equal(root.destroyed, false);
      const wrap = root.children[1];
      assert.equal(wrap.destroyed, false);
      assert.equal(wrap.x, 0);
      assert.equal(wrap.y, 0);
      assert.equal(wrap.alpha, 1);
    }
  }
});

test('syncFighter replacing a fighter during playCapture (load, dissolve, welcome) settles cleanly without null position or filter indexOf crashes', async (t) => {
  const captureCue = (caught) => ({
    ballItemId: 'ball_normal',
    ballAssetPath: './assets/items/ball_normal.png',
    caught,
    shakes: 2,
    onWelcome: () => {},
  });

  // 1. Replace defender while ball texture is still loading
  {
    const { server, mount, timelines, latest } = host(t);
    const ctrl = await mount();
    t.after(() => ctrl.destroy());

    const ballLoad = Promise.withResolvers();
    server.beforeLoad = (path) => (path.includes('ball_') ? ballLoad.promise : texture(path));

    let capSettled = false;
    let capError = null;
    const capPromise = ctrl.playCapture(captureCue(false)).then(
      () => {
        capSettled = true;
      },
      (err) => {
        capError = err;
      },
    );
    await settle();

    const switchPromise = ctrl.syncFighter('enemy', creature('mianmianqiu'), true);
    await settle();
    timelines.filter((tl) => tl.repeat() === 0).at(-1)?.progress(1, false);
    await switchPromise;

    const actionCountBefore = timelines.filter((tl) => tl.repeat() === 0).length;
    ballLoad.resolve(texture('./assets/items/ball_normal.png'));
    await settle();
    assert.ifError(capError);
    assert.equal(timelines.filter((tl) => tl.repeat() === 0).length, actionCountBefore);
    assert.equal(capSettled, true);
    await capPromise;
  }

  // 2. Replace shiny defender mid-capture (during dissolve before breakout rematState & finish)
  {
    const { server, mount, timelines, latest } = host(t);
    const ctrl = await mount();
    t.after(() => ctrl.destroy());

    let skip;
    let capSettled = false;
    let capError = null;
    const capPromise = ctrl
      .playCapture(captureCue(false), (fn) => {
        skip = fn;
      })
      .then(
        () => {
          capSettled = true;
        },
        (err) => {
          capError = err;
        },
      );
    await settle();
    const capTl = latest();
    capTl.time(1.1, false);

    const switchPromise = ctrl.syncFighter('enemy', creature('mianmianqiu'), true);
    await settle();

    assert.ok(!capTl.parent, 'disposing defender must kill active capture timeline');
    // Invoking late skip() or advancing killed timeline must remain completely safe
    skip?.();
    if (capTl.parent) capTl.progress(1, false);
    await settle();

    assert.ifError(capError);
    assert.equal(capSettled, true);
    await capPromise;

    const switchTl = timelines.filter((tl) => tl.repeat() === 0).at(-1);
    if (switchTl?.parent) switchTl.progress(1, false);
    await switchPromise;

    const cameraRig = server.stage.children[0];
    assert.equal(cameraRig.scale.x, 1);
    const fighters = cameraRig.children[0].children[6].children;
    assert.equal(fighters.length, 2);
    assert.equal(fighters[1].destroyed, false);
    assert.equal(fighters[1].children[1].alpha, 1);
  }

  // 3. Replace partner mid-welcomePartner (caught === true)
  {
    const { mount, timelines, latest } = host(t);
    const ctrl = await mount();
    t.after(() => ctrl.destroy());

    let capSettled = false;
    let capError = null;
    const capPromise = ctrl.playCapture(captureCue(true)).then(
      () => {
        capSettled = true;
      },
      (err) => {
        capError = err;
      },
    );
    await settle();
    const capTl = latest();
    capTl.time(3.2, false);

    const switchPromise = ctrl.syncFighter('player', creature('bobo'), true);
    await settle();
    assert.ok(!capTl.parent);
    if (capTl.parent) capTl.progress(1, false);
    await settle();

    assert.ifError(capError);
    assert.equal(capSettled, true);
    await capPromise;

    const switchTl = timelines.filter((tl) => tl.repeat() === 0).at(-1);
    if (switchTl?.parent) switchTl.progress(1, false);
    await switchPromise;
  }
});

test('syncFighter interrupting playFaint or an earlier animated switch-in kills stale timelines and settles promises', async (t) => {
  const { mount, latest } = host(t);
  const ctrl = await mount();
  t.after(() => ctrl.destroy());

  let faintSettled = false;
  const faintPromise = ctrl.playFaint('enemy').then(() => {
    faintSettled = true;
  });
  await settle();
  const faintTl = latest();
  faintTl.time(0.1, false);

  const switch1Promise = ctrl.syncFighter('enemy', creature('mianmianqiu'), true);
  await settle();
  assert.ok(!faintTl.parent, 'syncFighter must cancel active playFaint timeline');
  assert.equal(faintSettled, true);
  await faintPromise;

  const switch1Tl = latest();
  switch1Tl.time(0.08, false);
  let switch1Settled = false;
  switch1Promise.then(() => {
    switch1Settled = true;
  });

  const switch2Promise = ctrl.syncFighter('enemy', creature('bobo'), true);
  await settle();
  assert.ok(!switch1Tl.parent, 'overlapping syncFighter must cancel prior switch-in timeline');
  assert.equal(switch1Settled, true);
  await switch1Promise;

  const switch2Tl = latest();
  if (switch2Tl.parent) switch2Tl.progress(1, false);
  await switch2Promise;
});

test('direct attack and capture choreographies survive destroyed fighter nodes without throwing position.set, _position.x or effects.indexOf', async () => {
  // Direct attack choreography when defender is destroyed mid-flight (no slotSignal provided)
  {
    const s = scene({ shiny: true });
    await s.attack('zhuangji');
    s.at(0.22);
    s.fighters.enemy.root.destroy({ children: true });
    assert.ok(!s.timeline.parent, 'destroying fighter root must kill active attack timeline');
    if (s.timeline.parent) s.timeline.progress(1, false);
    await settle();
    assert.ifError(s.error);
    assert.equal(s.completed, true);
  }

  // Direct capture choreography (breakout, shiny enemy with filters) when defender is destroyed mid-flight
  {
    const s = scene({ shiny: true });
    await s.capture(false, 1);
    s.at(1.1);
    s.fighters.enemy.root.destroy({ children: true });
    assert.ok(!s.timeline.parent, 'destroying fighter root must kill active capture timeline');
    if (s.timeline.parent) s.timeline.progress(1, false);
    await settle();
    assert.ifError(s.error);
    assert.equal(s.completed, true);
  }
});

test('applyQuality after destroy is a safe no-op', async (t) => {
  const { mount } = host(t);
  const ctrl = await mount();
  ctrl.destroy();
  assert.doesNotThrow(() => {
    ctrl.applyQuality({ tier: 'low', reducedMotionActive: true, targetFps: 30, particleDensity: 0.25 });
  });
});

test('killTargetTweens and killNodeTreeTweens cleanly kill uninitialized single- and multi-target timeline tweens before Container.destroy', () => {
  // 1. Single-target uninitialized timeline tweens (where GSAP 3.14/3.15 killTweensOf([node, node.scale]) leaks)
  {
    const wrap = new Container();
    const child = new Container();
    wrap.addChild(child);
    const tl = gsap.timeline();
    tl.to(wrap, { x: 120, y: 260, duration: 0.2 }, 0.35);
    tl.to(wrap.scale, { x: 1.2, y: 0.8, duration: 0.1 }, 0.45);
    tl.to(child, { rotation: 2.5, duration: 0.15 }, 0.5);

    killNodeTreeTweens(wrap);
    wrap.destroy({ children: true });

    assert.doesNotThrow(() => {
      tl.totalTime(0.4);
      tl.totalTime(0.6);
    });
    disposeTimeline(tl);
    assert.equal(isLiveActionTimeline(tl), false);
    assert.equal(tl.getChildren().length, 0);
  }

  // 2. Uninitialized multi-target tween [node, sibling] killed safely when one target is destroyed
  {
    const a = new Container();
    const b = new Container();
    const tl = gsap.timeline();
    tl.to([a, b], { alpha: 0, duration: 0.2 }, 0.3);

    killTargetTweens(a, a.scale);
    a.destroy({ children: true });

    assert.doesNotThrow(() => {
      tl.totalTime(0.45);
    });
    disposeTimeline(tl);
    b.destroy({ children: true });
  }

  // 3. Already-initialized multi-target tween preserves sibling animation while protecting destroyed target
  {
    const a = new Container();
    const b = new Container();
    const tl = gsap.timeline();
    tl.to([a, b], { alpha: 0, duration: 0.4 }, 0);
    tl.totalTime(0.1);

    killTargetTweens(a, a.scale);
    a.destroy({ children: true });

    assert.doesNotThrow(() => {
      tl.totalTime(0.4);
    });
    assert.equal(b.alpha, 0);
    disposeTimeline(tl);
    b.destroy({ children: true });
  }
});

test('skipping a missed capture mid-bounce or mid-shake cannot be resurrected by enemy hitstop or speed changes', async (t) => {
  for (const skipSec of [0.58, 1.34, 1.98]) {
    const { server, mount, latest, settings } = host(t);
    const ctrl = await mount();
    t.after(() => ctrl.destroy());

    let skip;
    let capSettled = false;
    const capPromise = ctrl
      .playCapture(
        {
          ballItemId: 'ball_normal',
          ballAssetPath: './assets/items/ball_normal.png',
          caught: false,
          shakes: 2,
          onWelcome: () => {},
        },
        (fn) => {
          skip = fn;
        },
      )
      .then(() => {
        capSettled = true;
      });
    await settle();
    const capTl = latest();
    // Simulate a live, initialized timeline running on globalTimeline (production RAF order)
    capTl.paused(false);
    capTl.time(skipSec, false);
    assert.equal(isLiveActionTimeline(capTl), true);

    // Player skips capture mid-flight -> destroys ballWrap & settles promise
    skip();
    await settle();
    await capPromise;
    assert.equal(capSettled, true);
    assert.equal(capTl.parent, null, 'skipped capture timeline must detach from globalTimeline');
    assert.equal(capTl.getChildren().length, 0, 'skipped capture timeline must clear all child tweens');

    // Enemy counter-attack lands and triggers hitstop (simTimeScale 1.0 -> 0.08 -> 1.0)
    // plus player toggles 2x speed while stage ticker pumps onTick
    let hpApplied = 0;
    const atkPromise = ctrl.playAttack(
      attackCue({
        attackerSide: 'enemy',
        defenderSide: 'player',
        defenderHurtAssetPath: './assets/sprites/huoxintu_hurt.png',
      }),
      () => {
        hpApplied++;
      },
    );
    await settle();
    const atkTl = latest();
    atkTl.paused(false);
    // Advance enemy attack right onto impact so BattleJuiceController.triggerHitstop fires
    atkTl.time(0.39, false);
    assert.equal(hpApplied, 1);

    const tBase = gsap.globalTimeline.rawTime();
    assert.doesNotThrow(() => {
      // Tick stage through hitstop slow-down, 2x speed toggle, and recovery
      for (const cb of server.callbacks) cb({ deltaMS: 16 });
      settings.speed = 2;
      for (const cb of server.callbacks) cb({ deltaMS: 16 });
      gsap.globalTimeline.render(tBase + 0.25, false, true);
      settings.speed = 1;
      for (let i = 0; i < 6; i++) {
        for (const cb of server.callbacks) cb({ deltaMS: 20 });
      }
      gsap.globalTimeline.render(tBase + 0.9, false, true);
      gsap.globalTimeline.render(tBase + 1.8, false, true);
    });

    assert.equal(capTl.parent, null, 'hitstop and speed modulation must never resurrect killed capture timeline');
    if (atkTl.parent) atkTl.progress(1, false);
    await settle();
    await atkPromise;
  }
});

test('re-entering playCapture or destroying stage mid-bounce and mid-shake leaves zero errors and zero dangling timelines', async (t) => {
  // 1. Re-entrant playCapture mid-Beat 4 drop cancels first capture cleanly before starting second
  {
    const { server, mount, latest, timelines } = host(t);
    const ctrl = await mount();
    t.after(() => ctrl.destroy());
    const idle = timelines.filter((tl) => tl.repeat() === -1);

    const cue = (caught) => ({
      ballItemId: 'ball_normal',
      ballAssetPath: './assets/items/ball_normal.png',
      caught,
      shakes: 2,
      onWelcome: () => {},
    });

    let firstSettled = false;
    const firstPromise = ctrl.playCapture(cue(false)).then(() => {
      firstSettled = true;
    });
    await settle();
    const firstTl = latest();
    firstTl.paused(false);
    firstTl.time(1.34, false);

    // Re-enter playCapture while first capture is mid-drop
    const secondPromise = ctrl.playCapture(cue(true));
    await settle();
    assert.equal(firstSettled, true, 'first capture promise must settle on re-entry');
    await firstPromise;
    assert.equal(firstTl.parent, null, 're-entry must kill previous capture timeline');
    assert.equal(firstTl.getChildren().length, 0, 're-entry must clear previous capture timeline');
    assert.ok(
      idle.every((x) => x.paused()),
      'first capture finally must not unpause idle breathing while second capture is active',
    );

    const secondTl = latest();
    assert.notEqual(secondTl, firstTl);
    for (const cb of server.callbacks) cb({ deltaMS: 16 });
    secondTl.progress(1, false);
    await settle();
    await secondPromise;
    assert.equal(secondTl.parent, null);
    assert.equal(secondTl.getChildren().length, 0);
  }

  // 2. Stage destroy mid-Beat 4 drop and mid-Beat 5 shake leaves zero live timelines and survives ticker/GSAP advances
  for (const destroyAt of [1.34, 2.02]) {
    const { mount, latest } = host(t);
    const ctrl = await mount();

    let settled = false;
    const p = ctrl
      .playCapture({
        ballItemId: 'ball_great',
        ballAssetPath: './assets/items/ball_great.png',
        caught: false,
        shakes: 3,
        onWelcome: () => {},
      })
      .then(() => {
        settled = true;
      });
    await settle();
    const capTl = latest();
    capTl.paused(false);
    capTl.time(destroyAt, false);

    ctrl.destroy();
    await settle();
    await p;
    assert.equal(settled, true);
    assert.equal(capTl.parent, null);
    assert.equal(capTl.getChildren().length, 0);
    const remainingActionTimelines = gsap.globalTimeline
      .getChildren(false, false, true)
      .filter((tl) => tl.repeat() === 0);
    assert.equal(remainingActionTimelines.length, 0, 'destroy must leave zero dangling action timelines');

    const tBase = gsap.globalTimeline.rawTime();
    assert.doesNotThrow(() => {
      gsap.globalTimeline.render(tBase + 0.5, false, true);
      gsap.globalTimeline.render(tBase + 2.0, false, true);
    });
  }
});
