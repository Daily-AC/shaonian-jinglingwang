import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all } from '../dom.mjs';
import {
  ConstellationModal, EvAllocatorModal, HotSpringSignModal, Hunt3TierModal,
} from '../../../src/components/V3DailyModals.tsx';
import { button, choose, fresh, game, text } from './kit.mjs';
import { settle } from './actions.mjs';
import { readyQuota } from './quota.mjs';

test('hot spring mode persists, and the entry callback knows whether a quota has already been paid', async t => {
  const b = game(t, fresh());
  const patch = b.open(HotSpringSignModal, { onEnterHotSpring:b.action('enter') });
  await settle('进入温泉');
  await choose('悠闲泡汤 · 10 分钟');
  await settle('进入温泉');
  assert.equal(b.save.v3.hotSpring.speedMode, 'classic10m');
  const consume = t.mock.fn(async () => ({ ok:true, activity:{ remaining:0 } }));
  patch({ quota:readyQuota({ hotspring:1 }, { consume }) });
  await settle('进入温泉');
  assert.deepEqual(consume.mock.calls.map(c => c.arguments), [['hotspring',1]]);
  assert.deepEqual(b.events, [
    ['enter','fast30s',{ quotaConsumed:false }],
    ['enter','classic10m',{ quotaConsumed:false }],
    ['enter','classic10m',{ quotaConsumed:true }],
  ]);
});

test('the two spring egg counters pay their respective rates and cannot go negative', async t => {
  const save = fresh();
  save.items.hotspring_egg_red = 3;
  save.items.hotspring_egg_white = 2;
  const b = game(t, save);
  b.open(HotSpringSignModal, { onEnterHotSpring:b.action('enter') });
  await choose('兑换');
  assert.equal(b.save.items.hotspring_egg_red, 2);
  assert.equal(b.save.pearls, save.pearls + 2500);
  await choose('全换');
  assert.equal(b.save.items.hotspring_egg_red, 0);
  await choose('全换');
  assert.equal(b.save.items.hotspring_egg_white, 0);
  assert.equal(b.save.pearls, save.pearls + 7500 + 2400);
  assert.ok(all('button').filter(b => b.textContent === '兑换').every(b => b.disabled));
});

test('a feast reserves loot until collection and credits experience once without a second pearl charge', async t => {
  const b = game(t, fresh());
  const start = structuredClone(b.save);
  b.open(Hunt3TierModal, { onPickupToast:b.action('loot') });
  t.mock.method(Math, 'random', () => 0.5);
  const meals = all('button').filter(btn => btn.textContent === '享受大餐');
  await act(async () => { meals.at(-1).click(); });
  assert.equal(b.save.pearls, start.pearls - 100);
  assert.equal(b.save.v3.hunts.feast.tempBox.length, 1);
  assert.equal(b.save.items.donut_small, start.items.donut_small);
  await settle('一键拾取 (1)');
  assert.equal(b.save.v3.hunts.feast.totalExp, 5000);
  assert.equal(b.save.items.donut_small, (start.items.donut_small ?? 0) + 1);
  assert.deepEqual(b.save.v3.hunts.feast.tempBox, []);
  assert.equal(b.save.pearls, start.pearls - 100);
  assert.equal(b.events[0][0], 'loot');
  assert.ok(button('一键拾取 (0)').disabled);
});

test('hunt selection and the effort pool can be traversed in both directions', async t => {
  const b = game(t, fresh());
  b.open(Hunt3TierModal, { onKindChange:b.action('kind'), onOpenEvAllocator:b.action('allocate') });
  await choose('护符探险');
  await choose('上古采摘');
  await choose('精灵修炼');
  await choose(/^打开努力值分配仪/);
  b.open(EvAllocatorModal, { onOpenTrainHunt:b.action('train') });
  await choose(/^去修炼攒池/);
  assert.deepEqual(b.events, [
    ['kind','charm'], ['kind','pick'], ['kind','train'], ['allocate'], ['train'],
  ]);
  assert.equal(b.changes, 0);
});

test('the effort wheel, allocation and reset retain the same pool of points', async t => {
  const start = fresh();
  start.pearls = 3000;
  const b = game(t, start);
  b.open(EvAllocatorModal);
  t.mock.method(Math, 'random', () => 0);
  assert.ok(button('+5').disabled);
  await settle(/^转修炼轮盘/);
  assert.equal(b.save.v3.evPool, 24);
  await settle('+5');
  assert.equal(b.save.v3.evPool, 19);
  await settle('灌满');
  assert.equal(b.save.v3.evPool, 0);
  assert.equal(b.save.party[0].evs.hp, 24);
  await settle(/^购 1 瓶/);
  assert.equal(b.save.items.ev_reset_tonic, 1);
  assert.equal(b.save.pearls, 0);
  await settle(/^使用「努力值重置药剂」/);
  assert.equal(b.save.items.ev_reset_tonic, 0);
  assert.equal(b.save.party[0].evs.hp, 0);
  assert.equal(b.save.v3.evPool, 24);
});

test('when a stat is almost full a large allocation returns all unused points to the pool', async t => {
  const start = fresh();
  start.party[0].evs.hp = 250;
  start.v3.evPool = 24;
  const b = game(t, start);
  b.open(EvAllocatorModal);
  await settle('+15');
  assert.equal(b.save.party[0].evs.hp, 255);
  assert.equal(b.save.v3.evPool, 19);
  assert.ok(button('+5').disabled);
});

test('constellation upgrades disclose the price only after all three daily stars are spent', async t => {
  const b = game(t, fresh());
  const start = b.save.pearls;
  b.open(ConstellationModal);
  for (let left = 2; left >= 0; --left) {
    await settle('激活星辰（免费）');
    b.advance(1000);
    assert.equal(b.save.v3.constellation.todayFreeLeft, left);
    assert.equal(b.save.pearls, start);
  }
  await settle('激活星辰（400 珍珠）');
  assert.equal(b.save.pearls, start - 400);
  assert.deepEqual(b.save.v3.constellation.litStars, [0,1,2,3]);
  assert.match(text(), /全队战力 \+60/);
});
