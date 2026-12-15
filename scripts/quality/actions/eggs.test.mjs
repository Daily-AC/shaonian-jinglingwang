import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SPECIES } from '../../../src/data/sprites.ts';
import { day, draws, fraction, game, refuses } from './fixture.mjs';

test('the egg shop validates inventory, capacity, tier and exact price before charging', (t) => {
  const { get, send, edit } = game(t);
  const shop = (action, tier) => send('gachaEggShop', { action, tier });
  refuses(() => shop('break', 'silver'), 'INVALID_ACTION', 400, '请选择购买精灵蛋或孵化精灵蛋哦！');
  refuses(() => shop('buy', 'bronze'), 'INVALID_TIER', 400, '精灵蛋仅支持白银精灵蛋或黄金精灵蛋哦！');
  for (const [tier, cost, label] of [['silver', 12000, '白银精灵蛋'], ['gold', 28000, '黄金精灵蛋']]) {
    const itemId = 'egg_' + tier;
    edit((save) => { delete save.items[itemId]; save.pearls = cost - 1; });
    const initial = get();
    refuses(() => shop('buy', tier), 'INSUFFICIENT_PEARLS', 409,
      '珍珠不太够哦！购买【' + label + '】需要 ' + cost.toLocaleString() + ' 珍珠。');
    refuses(() => shop('hatch', tier), 'INSUFFICIENT_ITEMS', 409,
      '背包里还没有【' + label + '】哦，先购买一颗再孵化吧！');
    assert.deepEqual(get(), initial);
    edit((save) => { save.pearls = cost; });
    const bought = shop('buy', tier);
    assert.deepEqual(bought.result, { action: 'buy', tier, itemId, costPearls: cost, remainingPearls: 0, eggCount: 1 });
    assert.equal(bought.save.items[itemId], 1);
    edit((save) => { save.items[itemId] = 49; save.pearls = cost; });
    assert.equal(shop('buy', tier).save.items[itemId], 50);
    refuses(() => shop('buy', tier), 'STACK_LIMIT_REACHED', 409, '【' + label + '】已经装满啦（上限 50 颗）！');
  }
});

test('every silver and gold pool position reaches a distinct eligible species, with no lost full-team hatch', (t) => {
  const { send, get } = game(t, (s) => { s.items.egg_silver = 30; s.items.egg_gold = 69; });
  const draw = draws(t);
  let total = 0;
  for (const [tier, size, level, first, last] of [
    ['silver', 30, 10, 'haodouxiong', 'dumate'], ['gold', 69, 15, 'youyalu', 'simayi'],
  ]) {
    const itemId = 'egg_' + tier;
    const seen = new Set();
    for (let index = 0; index < size; index++) {
      draw([0, size, index], fraction(990000));
      const { result, save } = send('gachaEggShop', { tier, action: 'hatch' });
      const pet = result.sprite;
      const definition = SPECIES[pet.speciesId];
      assert.equal(result.tier, tier);
      assert.equal(result.action, 'hatch');
      assert.equal(result.speciesName, definition.name);
      assert.equal(result.isShiny, false);
      assert.equal(result.eggCount, size - index - 1);
      assert.equal(result.itemId, itemId);
      assert.equal(save.items[itemId], result.eggCount);
      assert.equal(definition.starTier.metal, tier);
      assert.ok(!definition.isMega);
      if (tier === 'silver') assert.ok(!definition.isLegendary);
      if (index === 0) assert.equal(pet.speciesId, first);
      if (index === size - 1) assert.equal(pet.speciesId, last);
      assert.equal(pet.level, level);
      assert.equal(pet.caughtMap, '孵蛋室');
      assert.equal(pet.caughtDate, day);
      assert.ok(save.caughtSpecies.includes(pet.speciesId));
      assert.ok(save.seenSpecies.includes(pet.speciesId));
      assert.equal(result.destination, total < 5 ? 'party' : 'storage');
      assert.equal(save[result.destination].at(-1).uid, pet.uid);
      assert.equal(save.stats.wildCaught, ++total);
      seen.add(pet.speciesId);
    }
    assert.equal(seen.size, size);
    if (tier === 'gold') assert.ok(seen.has('ailuosi'));
  }
  const save = get().save;
  assert.equal(save.party.length, 6);
  assert.equal(save.storage.length, 94);
  assert.deepEqual(save.v3.dailyActivity.completedIds, ['act_catch']);
  assert.equal(save.caughtSpecies.length, 99);
});

test('shiny and crown boundaries are strict for both egg metals', (t) => {
  const { send } = game(t, (s) => { s.items.egg_silver = 5; s.items.egg_gold = 5; });
  const draw = draws(t);
  for (const [tier, samples, grade] of [
    ['gold', [179999], 5], ['gold', [180000, 599999], 4], ['gold', [180000, 600000], 3],
    ['silver', [79999], 5], ['silver', [80000, 399999], 4],
    ['silver', [80000, 400000, 749999], 3], ['silver', [80000, 400000, 750000], 2],
  ]) {
    draw([0, tier === 'gold' ? 69 : 30, 2], ...samples.map(fraction));
    const { result } = send('gachaEggShop', { tier, action: 'hatch' });
    assert.equal(result.crownGrade, grade);
    assert.equal(result.sprite.crownGrade, grade);
    assert.equal(result.isShiny, grade === 5);
    assert.equal(result.sprite.isShiny, grade === 5);
  }
});

test('two missed orb searches force the next to succeed, and summoning deducts exactly seven', (t) => {
  const { get, edit, send } = game(t);
  const draw = draws(t);
  const collect = () => send('gachaDragonOrb', { action: 'collect' });
  refuses(() => send('gachaDragonOrb', { action: 'other' }), 'INVALID_ACTION');
  refuses(() => send('gachaDragonOrb'), 'INSUFFICIENT_ORBS', 409, '还需要集齐 7 颗七星龙珠才能召唤仙女龙哦（当前 0/7 颗）！');
  for (const missCount of [1, 2]) {
    draw(fraction(640000));
    const miss = collect();
    assert.deepEqual(miss.result, {
      action: 'collect', hit: false, guaranteed: false, pearlsSpent: 1500, consolationPearls: 500,
      bonusDonuts: 2, dragonOrbs: 0, missCount,
    });
    assert.equal(miss.save.pearls, 100000 - 1000 * missCount);
    assert.equal(miss.save.items.donut_small, 1 + 2 * missCount);
  }
  assert.deepEqual(collect().result, {
    action: 'collect', hit: true, guaranteed: true, pearlsSpent: 1500, consolationPearls: 0,
    bonusDonuts: 0, dragonOrbs: 1, missCount: 0,
  });
  assert.equal(get().save.pearls, 96500);
  for (let i = 2; i <= 14; i++) {
    draw(fraction(639999));
    const { result } = collect();
    assert.equal(result.guaranteed, false);
    assert.equal(result.dragonOrbs, i);
  }
  for (const [sample, grade, claimedCount] of [[159999, 5, 1], [160000, 4, 2]]) {
    draw(fraction(sample));
    const { result, save } = send('gachaDragonOrb');
    assert.equal(result.action, 'summon');
    assert.equal(result.claimedCount, claimedCount);
    assert.equal(result.sprite.speciesId, 'xiannvlong');
    assert.equal(result.sprite.level, 40);
    assert.equal(result.sprite.caughtMap, '七星神龙许愿坛');
    assert.equal(result.sprite.caughtDate, day);
    assert.equal(result.speciesName, '仙女龙');
    assert.equal(result.destination, 'party');
    assert.equal(result.isShiny, grade === 5);
    assert.equal(result.crownGrade, grade);
    assert.equal(result.dragonOrbs, 14 - 7 * claimedCount);
    assert.equal(save.items.dragon_orb, result.dragonOrbs);
  }
  edit((s) => { s.pearls = 1499; });
  refuses(collect, 'INSUFFICIENT_PEARLS', 409);
  edit((s) => { s.pearls = 1500; delete s.items.donut_small; });
  draw(fraction(990000));
  assert.equal(collect().save.items.donut_small, 2);
});
