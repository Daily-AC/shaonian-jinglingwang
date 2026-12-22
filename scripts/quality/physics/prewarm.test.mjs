import { test } from 'node:test';
import assert from 'node:assert/strict';
import { host, sceneModule, art, settle } from './display.mjs';
import { MAPS } from '../../../src/data/world.ts';
const {
  prewarmOverworldScene: warm,
  isOverworldSceneWarm: isWarm,
  scheduleIdleWorldPrefetch: idle,
  getHeroRigManifestPath,
  getHeroWalkPaths,
  getSpeciesRigManifestPath,
  getNpcAssetPath,
  OVERWORLD_SHARED_BADGE_PATHS,
} = await sceneModule('runtime/scenePrewarmer');

const orbit = './assets/v2/overworld/';
const shared = [
  'spot_heal',
  'spot_workshop',
  'spot_wardrobe',
  'spot_summon',
  'spot_play',
  'spot_explore',
  'icon_pearl_reward',
].map((name) => orbit + name + '.png');
const frames = (gender) =>
  ['f_idle', 'f_step1', 'f_step2', 'b_idle', 'b_step1'].map(
    (part) => orbit + 'hero_' + gender + '_v2_' + part + '.png',
  );
const sprites = (names) => names.split(' ').map((name) => './assets/sprites/' + name + '.png');
const rig = (model, parts) => parts.split(' ').map((name) => './assets/v2/rigs/' + model + '/' + name + '.png');
const effects = [orbit + 'portal_ring.png', './assets/v2/loading/loading_spark_star.png', ...shared];

test('home prepares each rig layer and shared badge once, counting progress only after each resource resolves', async (t) => {
  const delay = Promise.withResolvers();
  const pending = './assets/v2/rigs/huobaotu/head.png';
  const h = host(t, { load: (path) => (path === pending ? delay.promise : art(path)) });
  assert.equal(getHeroRigManifestPath('boy'), './assets/v2/rigs/hero_boy/rig.json');
  assert.equal(getHeroRigManifestPath('girl'), null);
  assert.equal(getSpeciesRigManifestPath('huobaotu'), './assets/v2/rigs/huobaotu/rig.json');
  assert.equal(getSpeciesRigManifestPath('huoxintu'), null);
  assert.equal(getNpcAssetPath('xiaowu'), orbit + 'npc_xiaowu_v2.png');
  assert.equal(getNpcAssetPath('jenny'), orbit + 'npc_jenny_v2.png');
  assert.equal(getNpcAssetPath('mark'), './assets/npcs/mark.png');
  assert.deepEqual(getHeroWalkPaths('girl'), frames('girl'));
  assert.deepEqual(getHeroWalkPaths('boy'), frames('boy'));
  assert.deepEqual(OVERWORLD_SHARED_BADGE_PATHS, shared);
  const expected = [
    './assets/maps/map_home_ghibli.jpg',
    ...frames('boy'),
    ...sprites('huobaotu'),
    ...effects,
    orbit + 'npc_xiaowu_v2.png',
    ...rig('hero_boy', 'arm_back leg_back leg_front torso arm_front head'),
    ...rig(
      'huobaotu',
      'tail_flame mane_flame arm_back leg_back torso leg_front arm_front chest_ruff ear_back ear_front head',
    ),
  ];
  const events = [];
  const key = ['home', 'boy', 'huobaotu'];
  const done = warm(...key, (n, total) => events.push([n, total]));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.requests, expected);
  assert.equal(events.length, 34);
  assert.deepEqual(events.at(-1), [33, 34]);
  assert.equal(isWarm(...key), false);
  delay.resolve(art(pending));
  await done;
  assert.deepEqual(
    events,
    Array.from({ length: 35 }, (_, n) => [n, 34]),
  );
  assert.equal(isWarm(...key), true);
  for (const wrong of [
    ['route11', 'boy', 'huobaotu'],
    ['home', 'girl', 'huobaotu'],
    ['home', 'boy', 'huoxintu'],
  ])
    assert.equal(isWarm(...wrong), false);
});

test('outdoor maps include wild and display creatures and share a duplicate follower texture', async (t) => {
  const h = host(t);
  await warm('old_location', 'girl', 'xiaoshun');
  assert.equal(isWarm('old_location', 'girl', 'xiaoshun'), false);
  assert.equal(h.requests.length, 0);
  await warm('route11', 'girl', 'xiaoshun');
  assert.deepEqual(h.requests.splice(0), [
    './assets/maps/map_route11_ghibli.jpg',
    ...frames('girl'),
    ...sprites('xiaoshun'),
    ...effects,
    './assets/npcs/bill.png',
    ...sprites('mianmianqiu bobo zuandishu baibaicao haqicao linglingmie feiyinu akuyao heizichong'),
  ]);
  assert.ok(isWarm('route11', 'girl', 'xiaoshun'));
  await warm('shenshou', 'girl', 'youyalu');
  assert.deepEqual(h.requests, [
    './assets/maps/map_shenshou.jpg',
    ...frames('girl'),
    ...sprites('youyalu'),
    ...effects,
    orbit + 'npc_xiaowu_v2.png',
    './assets/npcs/nicola.png',
    './assets/npcs/mo.png',
    ...sprites(
      'yadi yaqi yifulin cuisite baoshilong yanjiagui qiakesi gangtiejialulu jiediwusi baersa jiedi jienuosi youmolong moyanlong zhenyadi zhenyaqi yanyan rubi lulu xiaobaijiao lima xiaofenghuo xiakuku meicaolu xialulu liehunshou huopushou yitenuosi',
    ),
  ]);
  assert.ok(isWarm('shenshou', 'girl', 'youyalu'));
});

test('a new map does not become warm on a failed request', async (t) => {
  const h = host(t, {
    load: async () => {
      throw Error('offline');
    },
  });
  const row = ['manor', 'girl', 'boboxiong'];
  await assert.rejects(warm(...row), /offline/);
  assert.equal(isWarm(...row), false);
  h.load = art;
  await warm(...row);
  assert.ok(isWarm(...row));
});

test('a cancellable idle callback waits 650 ms before scheduling and uses the current avatar without hidden preloads', async (t) => {
  const h = host(t);
  const queue = [],
    stopped = [];
  h.win.requestIdleCallback = (cb, opts) => {
    queue.push({ cb, opts });
    return queue.length - 1;
  };
  h.win.cancelIdleCallback = (id) => stopped.push(id);
  const stop = idle('home', 'girl');
  h.tick(649);
  assert.equal(queue.length, 0);
  h.tick(1);
  assert.equal(queue.length, 1);
  assert.deepEqual(queue[0].opts, { timeout: 2400 });
  assert.equal(h.requests.length, 0);
  stop();
  assert.deepEqual(stopped, [0]);
  queue[0].cb();
  await settle();
  assert.equal(h.requests.length, 0);
  const next = idle('home', 'girl');
  h.tick(650);
  queue[1].cb();
  assert.equal(h.requests.length, 15);
  assert.equal(h.requests[1], './assets/v2/onboarding/trainer_girl_v2.png');
  next();
  await settle();
  assert.equal(h.requests.length, 15);
  assert.deepEqual(stopped, [0, 1]);
  delete h.win.cancelIdleCallback;
  const third = idle('home', 'boy');
  h.tick(650);
  third();
  queue[2].cb();
  await settle();
  assert.equal(h.requests.length, 15);
});

test('a cancelled timer, including a callback that was already queued, cannot start late requests', async (t) => {
  const h = host(t);
  const timers = [];
  h.win.setTimeout = (cb, ms) => {
    timers.push([cb, ms]);
    return 5;
  };
  const clear = t.mock.method(h.win, 'clearTimeout', () => {});
  const stop = idle('route11', 'boy');
  assert.equal(timers[0][1], 650);
  stop();
  assert.deepEqual(clear.mock.calls[0].arguments, [5]);
  timers[0][0]();
  await settle();
  assert.equal(h.requests.length, 0);
});

test('without idle callbacks the parchment loads first, then valid adjacent vistas load sequentially with duplicates removed', async (t) => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const { manor, route11, battle_center: center } = MAPS;
  const h = host(t, {
    load: (path) =>
      path === manor.bgImage ? first.promise : path === route11.bgImage ? second.promise : art(path),
  });
  const original = MAPS.home;
  MAPS.home = {
    ...original,
    portals: [...original.portals, original.portals[0], { targetMap: 'closed_location' }],
  };
  t.after(() => {
    MAPS.home = original;
  });
  const stop = idle('home', 'boy');
  h.tick(649);
  assert.equal(h.requests.length, 0);
  h.tick(1);
  assert.equal(h.requests[0], './assets/v2/world-map/scroll_base.png');
  assert.equal(h.requests[1], './assets/v2/onboarding/trainer_boy_v2.png');
  assert.equal(h.requests.length, 15);
  await settle();
  assert.deepEqual(h.requests.slice(15), [manor.bgImage]);
  first.resolve(art(manor.bgImage));
  await settle();
  assert.deepEqual(h.requests.slice(15), [manor.bgImage, route11.bgImage]);
  second.resolve(art(route11.bgImage));
  await settle();
  assert.deepEqual(h.requests.slice(15), [manor.bgImage, route11.bgImage, center.bgImage]);
  stop();
  h.requests.splice(0);
  const other = idle('removed_map', 'girl');
  h.tick(650);
  await settle();
  assert.equal(h.requests.length, 15);
  other();
});

test('cancelling a prefetch in the middle of an adjacent vista prevents the second neighbor', async (t) => {
  const gate = Promise.withResolvers(),
    background = MAPS.manor.bgImage;
  const h = host(t, { load: (path) => (path === background ? gate.promise : art(path)) });
  const stop = idle('home', 'boy');
  h.tick(650);
  await settle();
  assert.deepEqual(h.requests.slice(15), [background]);
  stop();
  gate.resolve(art(background));
  await settle();
  assert.deepEqual(h.requests.slice(15), [background]);
});
