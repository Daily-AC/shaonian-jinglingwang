import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ShopAndCostumeModal } from '../../../src/components/ShopAndCostumeModal.tsx';
import { button, choose, demo, game, text } from './kit.mjs';

function bag(t, setup = () => {}, actions = {}) {
  const save = demo();
  setup(save);
  const b = game(t, save);
  b.open(ShopAndCostumeModal, { initialTab:'bag', ...actions });
  return b;
}

test('bag paging and filters keep battle-only supplies and fainted pets out of the healing flow', async t => {
  const b = bag(t, s => {
    s.party[1].hp = 66;
    s.party[2].hp = 0;
  });
  assert.ok(button('上一页').disabled);
  await choose('下一页');
  assert.ok(button('下一页').disabled);
  await choose('上一页');
  await choose(/^精灵球4/);
  await choose(/^大师精灵球/);
  assert.match(text(), /仅限战斗中使用/);
  assert.ok(button(/^可乐冰/).disabled);
  await choose(/^恢复药水5/);
  assert.ok(button(/^火爆兔/).disabled);
  assert.ok(button(/^蛮斗熊猫/).disabled);
  await choose('补满');
  await choose(/^可乐冰/);
  assert.equal(b.save.items.potion_small, 12);
  assert.equal(b.save.party[1].hp, 164);
  assert.equal(b.save.party[2].hp, 0);
  assert.match(b.toasts.at(-1), /恢复药 ×3.*体力 \+98/);
  assert.ok(button(/^可乐冰/).disabled);
  assert.equal(b.changes, 1);
});

test('quantity changes pass the selected pet and intended amount to the inventory bridge', async t => {
  const used = [];
  const b = bag(t, s => { s.party[2].hp = 1; }, { onUseItem:(...args) => used.push(args) });
  await choose(/^恢复药水/);
  await choose('增加数量');
  await choose('增加数量');
  await choose('减少数量');
  await choose(/^蛮斗熊猫/);
  await choose(/^特殊与蛋/);
  await choose(/^性格培育药剂/);
  await choose(/^大胆Ⅱ/);
  await choose(/^爱洛斯/);
  assert.deepEqual(used, [
    ['potion_small', b.save.party[2].uid, 2, { evStat:undefined, nature:undefined }],
    ['nature_tonic', b.save.party[5].uid, 1, { evStat:undefined, nature:'大胆Ⅱ' }],
  ]);
  assert.equal(b.changes, 0);
});

test('the last crown awakens shiny appearance and disables a second capsule immediately', async t => {
  const b = bag(t);
  await choose(/^特殊与蛋/);
  await choose(/^品质胶囊/);
  assert.ok(button(/^火爆兔/).disabled);
  const before = b.save.party[3];
  assert.equal(before.crownGrade, 4);
  await choose(/^花冠鹿/);
  assert.equal(b.save.party[3].uid, before.uid);
  assert.equal(b.save.party[3].crownGrade, 5);
  assert.equal(b.save.party[3].isShiny, true);
  assert.equal(b.save.items.quality_capsule, 3);
  assert.ok(button(/^花冠鹿/).disabled);
  assert.equal(b.changes, 1);
});

test('a spring egg is redeemable for its face value and a golden egg opens the hatchery intact', async t => {
  const visits = [];
  const b = bag(t, s => {
    Object.assign(s.items, { hotspring_egg_red:3, hotspring_egg_white:2, egg_gold:1 });
  }, { onOpenHatchery:() => visits.push('hatchery') });
  const start = b.save.pearls;
  await choose(/^特殊与蛋/);
  await choose(/^温泉红蛋/);
  await choose('全换×3');
  assert.equal(b.save.pearls, start + 7500);
  assert.equal(b.save.items.hotspring_egg_red, 0);
  await choose(/^温泉白蛋/);
  await choose('兑换珍珠 (+1,200)');
  assert.equal(b.save.pearls, start + 8700);
  assert.equal(b.save.items.hotspring_egg_white, 1);
  await choose(/^黄金精灵蛋/);
  await choose(/^前往孵蛋室/);
  assert.deepEqual(visits, ['hatchery']);
  assert.equal(b.save.items.egg_gold, 1);
  assert.equal(b.changes, 2);
});

test('PP recovery restores equipped skills only up to their individual limits', async t => {
  const b = bag(t, s => {
    const target = s.party[1];
    for (const id of target.skillIds) target.skillPps[id] = 0;
  });
  const original = b.save.party[1];
  await choose(/^恢复药水/);
  await choose(/^PP 活力剂/);
  await choose(/^可乐冰/);
  const result = b.save.party[1];
  assert.deepEqual(result.skillIds.map(id => result.skillPps[id]), [5,10,5,10]);
  assert.equal(result.skillPps.bingshuang_zhili, original.skillPps.bingshuang_zhili);
  assert.equal(b.save.items.pp_elixir, 7);
  b.advance(1150);
  assert.equal(b.changes, 1);
});

test('the EV selector and IV stone honor the total and per-stat limits for one pet', async t => {
  const b = bag(t, s => { s.party[1].evs.spatk = 201; });
  const sibling = structuredClone(b.save.party[0]);
  await choose(/^经验培育/);
  await choose(/^努力值果实/);
  await choose('特攻');
  await choose('补满');
  await choose(/^可乐冰/);
  assert.equal(b.save.party[1].evs.spatk, 220);
  assert.equal(b.save.items.ev_fruit, 8);
  assert.ok(button(/^可乐冰/).disabled);
  await choose(/^个体修炼石/);
  await choose(/^可乐冰/);
  assert.deepEqual(b.save.party[1].ivs, { hp:31, atk:29, def:30, spatk:31, spdef:31, spd:31 });
  assert.equal(b.save.items.iv_stone, 5);
  assert.deepEqual(b.save.party[0], sibling);
});
