import { test, before, after } from 'node:test';
import gsap from 'gsap';
import assert from 'node:assert/strict';
import { WORLD_MAP_LANDMARKS } from '../../../src/v2/screens/worldMapData.ts';
import { host, sceneModule, quality, signal, settle, art, texts, images, close } from './display.mjs';
import { frames } from './frames.mjs';
// applyQuality resumes the bobbing child. Advance all tweens explicitly, independent of host clock.
before(() => {
  gsap.globalTimeline.pause(0);
});
after(() => {
  gsap.globalTimeline.resume();
  gsap.ticker.sleep();
});

const { mountWorldMapStage: mount, prewarmWorldMapTextures: warm } = await sceneModule('screens/worldMapStage');
function args(h, a = {}, events = []) {
  return {
    hostEl: {},
    currentMapId: 'home',
    activeQuestTargetMapId: 'eco_ice',
    playerGender: 'boy',
    onHoverLandmark: (id) => events.push(['hover', id]),
    onQuickTravelLandmark: (id) => events.push(['quick', id]),
    onTouchTapLandmark: (id) => events.push(['touch', id]),
    onDismissSelection: () => events.push(['dismiss']),
    onReady: (info) => h.ready.push(info),
    onError: (reason) => events.push(['error', reason]),
    ...a,
  };
}
const identifiers = [
  'home',
  'manor',
  'route11',
  'shanbei',
  'lanxing',
  'qijie',
  'eco_bamboo',
  'chunlei',
  'route15',
  'gym_steel',
  'eco_ice',
  'shenshou',
  'battle_center',
];
const paths = (gender) => [
  './assets/v2/world-map/scroll_base.png',
  './assets/v2/onboarding/trainer_' + gender + '_v2.png',
  ...identifiers.map((id) => './assets/v2/world-map/landmarks/' + id + '.png'),
];
async function open(t, environment = {}, initial = {}) {
  const h = host(t, environment);
  const events = [];
  const props = args(h, initial, events);
  const ctrl = await mount(props);
  const camera = h.view.stage.children[0];
  const [shadow, scroll, mask, ambient, landmarks, arc, pin, fx] = camera.children;
  const [trail, bead] = arc.children;
  const [ring, avatar] = pin.children;
  const where = (name) => landmarks.children.find((node) => node.children.at(-1).text === name);
  return {
    h,
    props,
    events,
    ctrl,
    camera,
    shadow,
    scroll,
    mask,
    ambient,
    landmarks,
    arc,
    pin,
    fx,
    trail,
    bead,
    ring,
    avatar,
    where,
  };
}
function recordStep(h, trace, t) {
  for (const tl of h.active) tl.totalProgress(t, false);
  h.view.step(15);
  trace.frame(h.view.stage);
}
test('warming the map requests the same parchment, avatar and thirteen separate landmarks as the display', async (t) => {
  const h = host(t);
  await warm();
  assert.deepEqual(h.requests.splice(0), paths('boy'));
  await warm('girl');
  assert.deepEqual(h.requests.splice(0), paths('girl'));
  for (const playerGender of ['boy', 'girl']) {
    const opts = args(h, { playerGender });
    const ctrl = await mount(opts);
    assert.deepEqual(h.requests.splice(0), paths(playerGender));
    assert.equal(h.view.host, opts.hostEl);
    assert.equal(images(h.view.stage).at(-1).texture.label, paths(playerGender)[1]);
    assert.deepEqual(ctrl.getDiagnostics(), {
      backend: 'webgl',
      loadedLandmarks: 13,
      previewMapId: null,
      currentMapId: 'home',
    });
    ctrl.destroy();
  }
  h.release();
});

test('the map paints in ground order, follows the pointer and distinguishes a touch preview from immediate travel', async (t) => {
  const {
    h,
    ctrl,
    events,
    camera,
    scroll,
    ambient,
    mask,
    landmarks,
    where,
    pin,
    avatar,
    ring,
    arc,
    bead,
    trail,
  } = await open(t, {}, { playerGender: 'girl' });
  const trace = frames();
  assert.deepEqual(h.ready, [{ backend: 'webgl', loadedLandmarks: 13 }]);
  assert.deepEqual(h.view.opts, { width: 1280, height: 720, backgroundAlpha: 0 });
  assert.deepEqual(
    [camera.x, camera.y, camera.pivot.x, camera.pivot.y, camera.alpha, camera.scale.x],
    [640, 360, 640, 360, 0, 0.955],
  );
  assert.deepEqual(
    [scroll.x, scroll.y, scroll.width, scroll.height, scroll.eventMode],
    [0, 0, 1280, 720, 'static'],
  );
  assert.ok(ambient.mask === mask);
  assert.deepEqual(
    texts(landmarks).map((n) => n.text),
    [
      '生态区二',
      '神兽领域',
      '钢烈道馆',
      '15号公路',
      '春雷市',
      '生态区一',
      '扇贝镇',
      '七节镇',
      '蓝星镇',
      '精灵庄园',
      '对战中心',
      '11号公路',
      '源深镇',
    ],
  );
  for (const root of landmarks.children) {
    const [, , halo, building, , name] = root.children;
    assert.equal(root.cursor, 'pointer');
    assert.equal(root.eventMode, 'static');
    assert.ok(root.hitArea.contains(0, 0));
    assert.ok(root.hitArea.radius >= 46);
    assert.equal(halo.visible, name.text === '生态区二');
    assert.deepEqual([name.x, name.y, name.anchor.x, name.anchor.y], [0, 19, 0.5, 0.5]);
    assert.deepEqual([building.alpha, building.scale.x], [0, 0.76]);
    trace.add([
      root.hitArea.x,
      root.hitArea.y,
      root.hitArea.radius,
      name.style.fontFamily,
      name.style.fontWeight,
    ]);
  }
  assert.deepEqual([pin.x, pin.y], [370, 612]);
  assert.ok(avatar.children.at(-1).mask === avatar.children[1]);
  const frame = () => trace.frame(h.view.stage);
  frame();
  recordStep(h, trace, 0.13);
  recordStep(h, trace, 0.45);
  recordStep(h, trace, 0.83);
  recordStep(h, trace, 1);
  assert.equal(camera.alpha, 1);
  assert.equal(camera.scale.x, 1);
  assert.ok(landmarks.children.every((n) => n.children[3].alpha === 1));
  assert.ok(ring.alpha > 0.8);
  const bob = h.timelines[0];
  assert.equal(bob.repeat(), -1);
  assert.equal(bob.yoyo(), true);
  bob.time(0.475, false);
  close(avatar.y, -3);
  frame();
  bob.time(0.95, false);
  close(avatar.y, -6);
  frame();
  const target = where('生态区二');
  const [shadow, glow, halo, building, pill, name] = target.children;
  const width = building.children[0].width;
  close(width, 114);
  signal(scroll);
  assert.deepEqual(events, []);
  for (const type of ['pointerover', 'pointerout']) signal(target, type, 0, 0, { pointerType: 'touch' });
  assert.deepEqual(events, []);
  assert.deepEqual(h.sounds, []);
  signal(target, 'pointerover');
  signal(target, 'pointerout');
  assert.equal(signal(target).stopped, true);
  assert.equal(signal(target, 'pointertap', 0, 0, { pointerType: 'touch' }).stopped, true);
  assert.deepEqual(events, [
    ['hover', 'eco_ice'],
    ['hover', null],
    ['quick', 'eco_ice'],
    ['touch', 'eco_ice'],
  ]);
  assert.deepEqual(h.sounds, ['hover', 'click']);
  ctrl.setPreviewLandmark('eco_ice');
  assert.equal(ctrl.getDiagnostics().previewMapId, 'eco_ice');
  assert.ok(target === landmarks.children.at(-1));
  assert.equal(bead.visible, true);
  signal(scroll);
  assert.deepEqual(events.at(-1), ['dismiss']);
  assert.equal(name.style.fontSize, 15);
  trace.add([name.style.dropShadow, name.style.fontFamily, name.style.fontWeight]);
  const take = (t) => recordStep(h, trace, t);
  take(0.06);
  take(0.48);
  take(0.84);
  take(1);
  assert.equal(building.y, -7);
  close(building.children[0].width, width * 1.12, 0.001);
  assert.equal(glow.alpha, 1);
  close(shadow.scale.x, 1.14);
  assert.equal(pill.context.instructions[0].data.style.color, 0xe57c16);
  assert.equal(arc.alpha, 1);
  assert.ok(trail.context.instructions.length >= 18);
  assert.ok(bead.x > 324 && bead.x < 528 && bead.y < 614);
  h.view.step(50, 32);
  frame();
  ctrl.setQuestTarget('gym_forest');
  h.view.step();
  assert.equal(halo.visible, false);
  ctrl.setQuestTarget(null);
  h.view.step();
  ctrl.setQuestTarget('manor');
  h.view.step();
  assert.equal(where('精灵庄园').children[2].visible, true);
  ctrl.setPreviewLandmark('home');
  take(0.3);
  take(1);
  assert.equal(glow.alpha, 0);
  assert.equal(building.y, 0);
  assert.equal(arc.alpha, 0);
  assert.equal(bead.visible, false);
  assert.equal(name.style.fontSize, 14.5);
  assert.equal(trail.context.instructions.length, 0);
  ctrl.setPreviewLandmark('route11');
  take(0.45);
  take(1);
  assert.equal(trail.context.instructions.length, 18);
  ctrl.setPreviewLandmark('battle_center');
  take(0.5);
  take(1);
  assert.equal(trail.context.instructions.length, 56);
  ctrl.setCurrentMap('manor');
  take(0.3);
  take(0.65);
  take(1);
  assert.deepEqual([pin.x, pin.y], [260, 478]);
  assert.equal(ctrl.getDiagnostics().currentMapId, 'manor');
  ctrl.setPreviewLandmark(null);
  h.play();
  assert.equal(arc.alpha, 0);
  frame();
  const [stale] = h.view.callbacks();
  ctrl.destroy();
  ctrl.destroy();
  stale({ deltaMS: 50 });
  assert.ok(!bob.parent);
  h.release();
  assert.equal(trace.digest(), 'ee9397a85628d989f31478a1e17d851dbb9f81de0c4d4abd75fe6e35330a5e83', 'MAP EARTH');
});

test('sea glints, drifting clouds, marker and path follow display tier and motion preference', async (t) => {
  const { h, ctrl, ambient, bead, arc, ring, pin, where } = await open(t);
  const trace = frames();
  h.play();
  const sky = ambient.children.slice(10);
  assert.equal(sky.length, 3);
  const [first, second] = sky;
  h.view.step(100);
  close(first.x, 220.475);
  trace.frame(h.view.stage);
  first.x = 1360 - 9.5 * 0.05;
  second.x = 1360;
  h.view.step(50);
  close(first.x, 1360);
  close(second.x, -80);
  h.view.step(50);
  close(first.x, -80);
  ctrl.applyQuality(quality('medium'));
  h.view.step(20);
  assert.equal(ambient.visible, true);
  assert.ok(sky.every((c) => !c.visible));
  ctrl.setPreviewLandmark('manor');
  h.play();
  h.view.step(20);
  assert.equal(bead.visible, true);
  ctrl.applyQuality(quality('low'));
  h.view.step(50);
  assert.equal(h.view.app.ticker.maxFPS, 30);
  assert.equal(ambient.visible, false);
  assert.equal(bead.visible, false);
  ctrl.setPreviewLandmark('chunlei');
  h.play();
  h.view.step();
  assert.equal(bead.visible, false);
  ctrl.applyQuality(quality('high'));
  h.view.step(50);
  assert.equal(bead.visible, true);
  assert.ok(sky.every((c) => c.visible));
  trace.frame(h.view.stage);
  ctrl.applyQuality(quality('high', true));
  h.view.step(50);
  assert.equal(h.view.app.ticker.maxFPS, 60);
  assert.equal(bead.visible, false);
  assert.equal(ambient.visible, true);
  assert.ok(sky.every((c) => !c.visible));
  assert.ok(ambient.children.slice(0, 10).every((g) => g.alpha === 0.22));
  assert.ok(h.timelines[0].paused());
  assert.equal(h.timelines[0].time(), 0);
  close(ring.alpha, 0.825);
  const halo = where('生态区二').children[2];
  close(halo.scale.x, 1.03);
  close(halo.alpha, 0.7);
  ctrl.setCurrentMap('route11');
  assert.deepEqual([pin.x, pin.y], [430, 492]);
  ctrl.setPreviewLandmark('eco_ice');
  h.play();
  assert.equal(arc.alpha, 1);
  assert.equal(bead.visible, false);
  ctrl.setPreviewLandmark(null);
  h.play();
  assert.equal(arc.alpha, 0);
  const fixed = [pin.x, pin.y, ring.alpha, halo.scale.x];
  h.view.step(50, 15);
  assert.deepEqual([pin.x, pin.y, ring.alpha, halo.scale.x], fixed);
  ctrl.applyQuality(quality('high'));
  assert.equal(h.timelines[0].paused(), false);
  h.view.step(20);
  assert.notEqual(ring.alpha, fixed[2]);
  trace.frame(h.view.stage);
  ctrl.destroy();
  h.release();
  assert.equal(trace.digest(), 'e63fe9de4993b37f25923af3cb7a85b7dce8e70313071ccb5e0d21d4040a55ee', 'MAP SKY');
});

test('travel follows a crisp arc, recovers the departure pin on cancellation and clears all trails on arriving', async (t) => {
  const { h, ctrl, pin, arc, ring, avatar, fx, camera, where } = await open(t);
  h.play();
  ctrl.cancelTravelTransition();
  const trace = frames();
  const capture = () => trace.frame(h.view.stage);
  for (const [id, x, y] of [
    ['shenshou', 1024, 168],
    ['route11', 423, 500],
    ['route11', 423, 500],
  ]) {
    const start = [pin.x, pin.y];
    let arrived = false;
    const flight = ctrl.playTravelTransition(id).then(() => {
      arrived = true;
    });
    const tl = h.timelines.at(-1);
    const [head, ...rest] = fx.children;
    assert.equal(fx.children.length, 8);
    assert.equal(camera.scale.x, 1);
    assert.equal(arc.alpha, 0);
    assert.deepEqual([head.x, head.y], [start[0], start[1] - 14]);
    assert.ok(h.timelines[0].paused());
    capture();
    trace.add(tl.duration());
    for (const time of [
      0.015, 0.044, 0.055, 0.072, 0.098, 0.12, 0.179, 0.203, 0.242, 0.303, 0.382, 0.398, 0.441, 0.47, 0.51,
      0.545, 0.595, 0.64, 0.685, 0.714,
    ]) {
      if (time >= tl.duration()) continue;
      tl.time(time, false);
      if (time === 0.055) {
        close(avatar.scale.x, 1.16);
        close(avatar.scale.y, 0.84);
      }
      if (time === 0.203) {
        assert.ok(head.alpha > 0.8);
        assert.ok(rest[4].alpha > 0 && rest[4].alpha < head.alpha);
      }
      capture();
    }
    assert.equal(arrived, false);
    tl.progress(1, false);
    await flight;
    assert.equal(arrived, true);
    assert.equal(fx.children.length, 0);
    assert.deepEqual([pin.x, pin.y], [x, y]);
    assert.deepEqual([avatar.y, avatar.scale.x, avatar.scale.y, ring.alpha], [0, 1, 1, 1]);
    assert.equal(h.timelines[0].paused(), false);
    capture();
    ctrl.setCurrentMap(id);
    h.play();
    capture();
    assert.ok(where('神兽领域').children[3].scale.x > 0);
  }
  let cancelledArrival = false;
  ctrl.playTravelTransition('eco_ice').then(() => {
    cancelledArrival = true;
  });
  const old = h.timelines.at(-1);
  old.progress(0.4, false);
  assert.notEqual(pin.x, 430);
  assert.ok(pin.y < 492);
  ctrl.cancelTravelTransition();
  assert.deepEqual(
    [pin.x, pin.y, avatar.y, avatar.scale.x, ring.alpha, fx.children.length],
    [430, 492, 0, 1, 1, 0],
  );
  assert.ok(!old.parent);
  await settle();
  assert.equal(cancelledArrival, false);
  const later = ctrl.playTravelTransition('home');
  h.timelines.at(-1).progress(0.3, false);
  ctrl.applyQuality(quality('high', true));
  h.play();
  await later;
  assert.equal(h.timelines[0].paused(), true);
  assert.equal(fx.children.length, 0);
  await ctrl.playTravelTransition('manor');
  assert.equal(fx.children.length, 0);
  ctrl.cancelTravelTransition();
  assert.equal(h.timelines[0].paused(), true);
  ctrl.applyQuality(quality());
  ctrl.playTravelTransition('home');
  ctrl.applyQuality(quality('low', true));
  ctrl.cancelTravelTransition();
  assert.equal(h.timelines[0].paused(), true);
  ctrl.destroy();
  await ctrl.playTravelTransition('manor');
  h.release();
  assert.equal(trace.digest(), 'c7f86e7f31b883864ddeb2d0ed2835d2807d436600591d767f8dddbbd347b7d6', 'MAP AIR');
});

test('older atlas entries can be shown without optical metadata or an avatar, while missing destinations stay inert', async (t) => {
  const older = {
    ...WORLD_MAP_LANDMARKS[0],
    id: 'gym_forest',
    x: 240,
    y: 281,
    shortName: '林',
    displayWidth: 64,
  };
  WORLD_MAP_LANDMARKS.push(older);
  t.after(() => {
    WORLD_MAP_LANDMARKS.pop();
  });
  const { h, ctrl, pin, avatar, arc, fx, where } = await open(
    t,
    { missing: (p) => p.endsWith('trainer_boy_v2.png') || p.endsWith('/manor.png') },
    { currentMapId: 'manor' },
  );
  assert.deepEqual(h.ready, [{ backend: 'webgl', loadedLandmarks: 13 }]);
  assert.equal(where('精灵庄园'), undefined);
  assert.equal(images(avatar).length, 0);
  assert.equal(avatar.children.length, 2);
  assert.equal(pin.visible, false);
  const forest = where('林').children[3].children[0];
  close(forest.anchor.x, 0.5);
  close(forest.anchor.y, 0.88);
  ctrl.setPreviewLandmark('home');
  h.play();
  assert.equal(arc.alpha, 0);
  const flight = ctrl.playTravelTransition('home');
  h.play();
  await flight;
  ctrl.setCurrentMap('home');
  h.play();
  assert.equal(pin.visible, true);
  ctrl.setPreviewLandmark('manor');
  h.play();
  assert.equal(arc.alpha, 0);
  await ctrl.playTravelTransition('manor');
  assert.equal(fx.children.length, 0);
  ctrl.destroy();
  h.release();
});

test('reduced motion skips the intro and flight, even when the avatar is visible', async (t) => {
  const { h, ctrl, camera, landmarks, pin, fx } = await open(t, { reduced: true });
  assert.equal(camera.alpha, 1);
  assert.equal(camera.scale.x, 1);
  assert.ok(landmarks.children.every((model) => model.children[3].alpha === 1));
  assert.equal(h.timelines.length, 1);
  ctrl.applyQuality(quality('medium', true));
  ctrl.setCurrentMap('eco_ice');
  assert.deepEqual([pin.x, pin.y], [578, 120]);
  await ctrl.playTravelTransition('home');
  assert.equal(fx.children.length, 0);
  ctrl.destroy();
  h.release();
});

test('hardware and parchment failures report a useful retry reason and leave safe controls', async (t) => {
  const h = host(t, { failed: true, missing: (p) => p.endsWith('scroll_base.png') });
  const events = [];
  for (const gpu of [false, true]) {
    h.failed = !gpu;
    const ctrl = await mount(args(h, { currentMapId: 'manor' }, events));
    assert.equal(h.requests.length, gpu ? 15 : 0);
    ctrl.setPreviewLandmark('home');
    ctrl.setCurrentMap('route11');
    ctrl.setQuestTarget('home');
    ctrl.applyQuality(quality());
    await ctrl.playTravelTransition('home');
    ctrl.cancelTravelTransition();
    assert.deepEqual(ctrl.getDiagnostics(), {
      backend: 'canvas_fallback',
      loadedLandmarks: 0,
      previewMapId: null,
      currentMapId: 'manor',
    });
    ctrl.destroy();
    assert.equal(h.view.ticks.size, 0);
    if (gpu) assert.ok(h.view.stage.destroyed);
  }
  assert.deepEqual(events, [
    ['error', '无法初始化图形渲染上下文，请检查浏览器硬件加速或点击重试。'],
    ['error', '世界地图卷轴底图载入失败，请检查网络后重试。'],
  ]);
  assert.deepEqual(h.ready, []);
});

test('a cancelled owner can safely dispose a map mounted after the parchment finished loading', async (t) => {
  const gate = Promise.withResolvers();
  const h = host(t, { load: (p) => (p.endsWith('/scroll_base.png') ? gate.promise : art(p)) });
  const late = mount(args(h)).then((ctrl) => ctrl.destroy());
  await settle();
  assert.equal(h.ready.length, 0);
  assert.equal(h.view.ticks.size, 0);
  gate.resolve(art(paths('boy')[0]));
  await late;
  h.release();
});

test('leaving during a map change frees the moving pin and the landmark zooms before the next frame', async (t) => {
  const { h, ctrl, pin } = await open(t);
  h.play();
  ctrl.setPreviewLandmark('eco_ice');
  ctrl.setCurrentMap('route15');
  for (const task of h.active) task.progress(0.12, false);
  const jobs = h.active;
  assert.ok(jobs.length > 0);
  ctrl.destroy();
  assert.equal(pin.destroyed, true);
  assert.doesNotThrow(() => h.play());
  assert.equal(jobs.filter((job) => job.parent).length, 0);
  h.release();
});

test('a second destination with motion disabled supersedes the previous moving marker', async (t) => {
  const { h, ctrl, pin } = await open(t);
  h.play();
  ctrl.setCurrentMap('route15');
  for (const task of h.active) task.progress(0.4, false);
  assert.notEqual(pin.x, 370);
  ctrl.applyQuality(quality('low', true));
  ctrl.setCurrentMap('eco_ice');
  assert.deepEqual([pin.x, pin.y], [578, 120]);
  h.play();
  assert.deepEqual([pin.x, pin.y], [578, 120]);
  ctrl.destroy();
  h.release();
});
