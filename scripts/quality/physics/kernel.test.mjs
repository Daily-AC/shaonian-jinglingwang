import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFreshSave } from '../../../src/engine/save.ts';
import { applyEv, calcStats, expForLevel } from '../../../src/engine/core.ts';
import { COSTUMES_BY_ID, ITEMS } from '../../../src/data/world.ts';
import { SPECIES } from '../../../src/data/sprites.ts';
import { SKILLS } from '../../../src/data/skills.ts';
import { pet, six, withEntry } from '../engine/fixtures.mjs';
import * as save from '../../../src/v2/runtime/v2SaveKernel.ts';
import { resolveOrbFamily } from '../../../src/v2/postbattle/postBattleTypes.ts';

function party(id = 'huobaotu', lv = 50) {
  const state = createFreshSave(2, '培育样例', 'F', '测试岛', 'youyalu', '00000003');
  state.party = [pet('youyalu', 16), pet(id, lv)];
  state.items = Object.fromEntries(
    [
      'ev_fruit',
      'dish_levelup',
      'pp_elixir',
      'donut_small',
      'potion_mid',
      'potion_small',
      'potion_high',
      'iv_stone',
      'quality_capsule',
      'restore_card',
      'nature_tonic',
      'ev_reset_tonic',
      'egg_gold',
    ].map((id) => [id, 40]),
  );
  // Exercise the serialized shape received on login, including absent optional fields.
  return JSON.parse(JSON.stringify(state));
}

function apply(state, id, opts, expected = 1) {
  const before = structuredClone(state);
  const result = save.applyPetItemToV2Save(state, state.party[1].uid, id, opts);
  assert.deepEqual(state, before);
  assert.equal(result.ok, expected > 0, result.message);
  assert.ok(result.message.trim(), 'a player sees why the item succeeded or failed');
  if (expected > 0) {
    assert.notEqual(result.nextSave, state);
    assert.deepEqual(result.nextSave.items, { ...before.items, [id]: before.items[id] - expected });
    assert.deepEqual(result.nextSave.party[0], before.party[0]);
    assert.equal(result.nextSave.party[1].uid, before.party[1].uid);
    assert.ok(result.feedbackBadge);
  } else assert.equal(result.nextSave, state);
  return result;
}

test('follow selection, dates, rarity and naming stay independent of stage overrides', () => {
  const s = party();
  const [first, other] = s.party;
  assert.equal(save.getV2CostumeBonus(s), COSTUMES_BY_ID.starter_cap.bonus);
  assert.equal(save.getV2CostumeBonus({ equippedCostumeId: 'removed' }), undefined);
  other.nickname = '  晓晓  ';
  assert.equal(save.getV2PetName(other), '晓晓');
  assert.equal(save.getV2PetName({ ...other, nickname: '  ' }), '火爆兔');
  for (const uid of [undefined, 'stale', first.uid])
    assert.equal(save.getV2FollowPet({ ...s, followUid: uid }), first);
  s.followUid = other.uid;
  assert.equal(save.getV2FollowPet(s), other);
  other.displaySpeciesId = 'huoxintu';
  assert.equal(save.getV2FollowSpeciesId(s), 'huoxintu');
  assert.equal(save.getV2FollowPet({ party: [] }), null);
  assert.equal(save.getV2FollowPet({ party: new Array(1) }), null);
  assert.equal(save.getV2FollowSpeciesId({ party: [] }), 'huobaotu');
  assert.equal(save.isV2HighValuePet(other), false);
  for (const patch of [{ isStarter: true }, { crownGrade: 5 }, { isShiny: true }, { level: 100 }])
    assert.equal(save.isV2HighValuePet({ ...other, ...patch }), true);
  assert.equal(save.getV2FriendshipLabel(), '友好');
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(save.getV2FriendshipLabel), [
    '初遇',
    '熟悉',
    '友好',
    '信赖',
    '同心',
    '同心',
  ]);
  assert.equal(save.formatV2CaughtDate(), '趣丸历 214-03-01');
  assert.equal(save.formatV2CaughtDate('214-04-30'), '趣丸历 214-04-30');
  for (const value of ['214-4-30', '2025-12-15', '200-05-10T01:00', '第六周'])
    assert.equal(save.formatV2CaughtDate(value), value);
});

test('all elements have consistent skill plates, battle pedestals and explicit resisted or immune targets', () => {
  for (const [kind, elements] of Object.entries({
    ice: '冰水',
    grass: '草虫毒',
    sand: '地火斗',
    lotus: '超鬼龙圣飞',
    tech: '普钢电恶',
  }))
    for (const type of elements)
      assert.equal(save.resolveV2PedestalPath(type), './assets/v2/battle/pedestal_' + kind + '.png');
  for (const [kind, elements] of Object.entries({
    fire: '火斗龙',
    water: '水',
    grass: '草虫毒',
    gold: '电圣',
    arcane: '冰超鬼恶飞',
    earth: '地钢普',
  }))
    for (const type of elements) {
      assert.equal(save.resolveV2SkillPlateFamily(type), kind);
      assert.equal(resolveOrbFamily(type), kind);
    }
  assert.deepEqual(save.getV2MoveTypeMatchups('火'), {
    strongAgainst: ['虫', '钢', '草', '冰'],
    weakAgainst: ['火', '水', '龙'],
  });
  assert.deepEqual(save.getV2MoveTypeMatchups('普'), { strongAgainst: [], weakAgainst: ['鬼', '钢'] });
});

test('the six-star checklist lights real level, crown, EV, IV, charm and nature milestones at the exact boundaries', () => {
  const base = pet('mianmianqiu', 39);
  base.evs = { ...six(0), hp: 254 };
  base.charms.fill('charm_hp_1', 0, 5);
  const none = save.computeV2SixStarChecklist(base);
  assert.equal(none.achieved, 0);
  assert.equal(none.items[1].detail, '青铜1星 · 1品皇冠');
  assert.equal(none.items[2].detail, '满个体或 5 品达成');
  assert.equal(none.items[4].detail, '已装备 5 / 6 枚（满 6 枚点亮）');
  assert.equal(none.items.length, 6);
  assert.deepEqual(
    none.items.map((r) => r.key),
    ['level', 'star', 'iv', 'ev', 'charm', 'nature'],
  );
  assert.deepEqual(
    none.items.map((r) => r.label),
    ['等级', '星级', '个体', '努力值', '护符', '性格'],
  );
  const all = save.computeV2SixStarChecklist({
    ...base,
    level: 40,
    crownGrade: 4,
    ivs: six(31),
    charms: Array(6).fill('charm_hp_1'),
    evs: { ...six(0), hp: 255 },
    nature: '固执Ⅱ',
  });
  assert.equal(all.achieved, 6);
  assert.ok(all.items.every((r) => r.met));
  assert.equal(all.items[0].detail, '当前 Lv.40（Lv.40 起点亮）');
  assert.equal(all.items[2].detail, '全项满 31 个体');
  assert.equal(all.items[3].detail, '已分配 255 / 510（≥255 达标）');
  assert.equal(all.items[4].detail, '已装满 6 枚护符');
  assert.equal(all.items[5].detail, '当前性格【固执Ⅱ】');
  const high = save.computeV2SixStarChecklist({ ...base, level: 100, crownGrade: 5, nature: '固执Ⅲ' });
  assert.equal(high.achieved, 4);
  assert.equal(high.items[0].detail, '已满级达成满星');
  assert.equal(save.computeV2SixStarChecklist({ ...base, speciesId: 'huoxintu', nature: '固执' }).achieved, 2);
});

test('the quantity picker caps healing, food, EV points and unstackable items before use', () => {
  const p = pet('huobaotu', 99);
  const qty = (id, n = 40) => save.computeMaxUsableQty(ITEMS[id], p, n, 'atk');
  assert.equal(qty('ev_fruit', 0), 0);
  assert.equal(qty('ev_fruit'), 17);
  assert.equal(qty('ev_fruit', 2), 2);
  p.evs.atk = 226;
  assert.equal(qty('ev_fruit'), 2);
  p.evs.hp = 255;
  p.evs.spd = 28;
  assert.equal(qty('ev_fruit'), 1);
  assert.equal(qty('dish_levelup'), 1);
  assert.equal(qty('donut_small'), 20);
  assert.equal(qty('donut_small', 8), 8);
  assert.equal(qty('quality_capsule'), 1);
  assert.equal(qty('quality_capsule', 0), 0);
  assert.equal(qty('quality_capsule', -2), 0);
  p.evs.hp = 0;
  p.hp = calcStats(p).hp;
  assert.equal(qty('potion_small'), 0);
  p.hp -= 91;
  assert.equal(qty('potion_small'), 3);
  assert.equal(qty('potion_high'), 1);
  assert.equal(save.computeMaxUsableQty({ healRatio: 0.25 }, p, 9, 'hp'), 2);
  p.hp = 0;
  assert.equal(qty('potion_mid'), 0);
  p.level = 100;
  assert.equal(qty('donut_small'), 0);
});

test('a rejected action never spends a unit or changes the party; a form switch changes appearance only', () => {
  const s = party();
  for (const [uid, id] of [
    ['missing', 'iv_stone'],
    [s.party[1].uid, 'removed'],
  ]) {
    const r = save.applyPetItemToV2Save(s, uid, id);
    assert.equal(r.ok, false);
    assert.equal(r.nextSave, s);
    assert.match(r.message, /未找到/);
  }
  assert.match(apply(s, 'ball_normal', undefined, 0).message, /背包里没有/);
  assert.match(apply(s, 'egg_gold', {}, 0).message, /暂不支持/);
  assert.match(apply(party('huoxintu'), 'restore_card', {}, 0).message, /初始形态/);
  assert.match(apply(party('huobaotu', 100), 'dish_levelup', { qty: 5 }, 0).message, /已满级/);
  const first = apply(s, 'restore_card', { qty: 20 });
  assert.equal(first.feedbackBadge, '幼体萌态！');
  assert.equal(first.nextSave.party[1].displaySpeciesId, 'huoxintu');
  const normal = apply(first.nextSave, 'restore_card');
  assert.equal(normal.feedbackBadge, '最高形态！');
  assert.equal(normal.nextSave.party[1].speciesId, 'huobaotu');
  assert.equal(normal.nextSave.party[1].level, 50);
});

test('food grants exact experience or merged levels and never overspends at level 100', () => {
  const s = party();
  const food = apply(s, 'donut_small', { qty: 2 }, 2);
  assert.equal(food.nextSave.party[1].exp, 800);
  assert.equal(food.feedbackBadge, 'EXP +800');
  assert.equal(food.levelUpGain, undefined);
  s.party[1].exp = expForLevel(50) - 100;
  const gain = apply(s, 'donut_small');
  assert.equal(gain.levelUpGain.fromLevel, 50);
  assert.equal(gain.levelUpGain.toLevel, 51);
  assert.equal(gain.nextSave.party[1].exp, 300);
  assert.equal(gain.feedbackBadge, '升至 Lv.51！');
  const boosted = apply(party('huobaotu', 98), 'dish_levelup', { qty: 8 }, 2);
  assert.deepEqual([boosted.levelUpGain.fromLevel, boosted.levelUpGain.toLevel], [98, 100]);
  assert.equal(boosted.feedbackBadge, '直升 Lv.100！');
  assert.equal(boosted.nextSave.party[1].exp, 0);
});

test('potions and PP restoration consume only as much as necessary and never revive a fainted partner', () => {
  const s = party(),
    p = s.party[1],
    max = calcStats(p, save.getV2CostumeBonus(s)).hp;
  p.hp = 0;
  assert.match(apply(s, 'potion_small', {}, 0).message, /倒下/);
  p.hp = max;
  assert.match(apply(s, 'potion_high', {}, 0).message, /体力已满/);
  p.hp = max - 80;
  assert.equal(apply(s, 'potion_small', { qty: 99 }, 2).nextSave.party[1].hp, max);
  assert.equal(apply(s, 'potion_small').nextSave.party[1].hp, max - 35);
  assert.equal(apply(s, 'potion_high', { qty: 99 }).feedbackBadge, '体力 +80');
  const [first, second] = p.skillIds;
  p.skillPps[first] = 0;
  delete p.skillPps[second];
  const restored = apply(s, 'pp_elixir', { qty: 20 });
  assert.equal(restored.feedbackBadge, 'PP +10');
  assert.equal(restored.nextSave.party[1].skillPps[first], Math.min(10, SKILLS[first].pp));
  assert.equal(restored.nextSave.party[1].skillPps[second], SKILLS[second].pp);
});

test('training respects single and combined EV limits and recycles points once', () => {
  const s = party();
  s.v3.evPool = 25;
  const boosted = apply(s, 'ev_fruit', { qty: 3 }, 3);
  assert.equal(boosted.nextSave.party[1].evs.atk, 45);
  assert.equal(boosted.feedbackBadge, '攻击努力 +45');
  assert.match(apply(s, 'ev_reset_tonic', {}, 0).message, /暂无努力值/);
  s.party[1].evs = { ...six(0), atk: 254, hp: 236 };
  const added = apply(s, 'ev_fruit', { qty: 8, evStat: 'hp' }, 2);
  assert.equal(added.nextSave.party[1].evs.hp, 255);
  assert.equal(added.feedbackBadge, '体力努力 +19');
  assert.ok(added.nextSave.party[1].hp <= calcStats(added.nextSave.party[1], save.getV2CostumeBonus(s)).hp);
  assert.match(apply(added.nextSave, 'ev_fruit', { evStat: 'hp' }, 0).message, /255/);
  const refunded = apply(added.nextSave, 'ev_reset_tonic');
  assert.equal(refunded.feedbackBadge, '回收 509 EV');
  assert.equal(refunded.nextSave.v3.evPool, 534);
  assert.deepEqual(refunded.nextSave.party[1].evs, six(0));
});

test('IV and quality upgrades honor the six-stat ceiling and unlock the fifth crown once', () => {
  const s = party();
  const iv = apply(s, 'iv_stone');
  assert.deepEqual(iv.nextSave.party[1].ivs, six(2));
  assert.equal(iv.feedbackBadge, '全天赋 +2');
  const ordinary = apply(s, 'quality_capsule');
  assert.equal(ordinary.feedbackBadge, '2品皇冠！');
  assert.equal(ordinary.shinyUnlocked, false);
  s.party[1].ivs = six(23);
  s.party[1].crownGrade = 4;
  const shiny = apply(s, 'quality_capsule');
  assert.equal(shiny.shinyUnlocked, true);
  assert.equal(shiny.feedbackBadge, '五品异色觉醒！');
  assert.ok(shiny.nextSave.party[1].isShiny);
  assert.equal(shiny.nextSave.party[1].crownGrade, 5);
  assert.equal(apply(shiny.nextSave, 'quality_capsule', {}, 0).ok, false);
  const old = party();
  Object.assign(old.party[1], { crownGrade: 5, ivs: six(31), isShiny: false });
  assert.equal(apply(old, 'quality_capsule', {}, 0).ok, false);
  old.party[1].ivs.hp = 31;
  old.party[1].ivs.spd = 16;
  const speed = apply(old, 'iv_stone');
  assert.equal(speed.nextSave.party[1].ivs.spd, 18);
  assert.equal(speed.nextSave.party[1].ivs.hp, 31);
});

test('nature tonics honor explicit choices, advance known natures, and handle the last tier', () => {
  for (const [current, next] of [
    ['固执', '固执Ⅱ'],
    ['固执Ⅱ', '固执Ⅲ'],
    ['固执Ⅲ', null],
    ['未知Ⅱ', null],
    ['平常', null],
  ])
    assert.equal(save.getNextUpgradedNature(current), next);
  const s = party();
  assert.equal(apply(s, 'nature_tonic').nextSave.party[1].nature, '固执Ⅱ');
  s.party[1].nature = '温和';
  const upgraded = apply(s, 'nature_tonic');
  assert.equal(upgraded.nextSave.party[1].nature, '温和Ⅱ');
  assert.equal(apply(s, 'nature_tonic', { targetNature: '慎重' }).feedbackBadge, '性格 → 慎重');
});

test('evolution and acquisition protect IDs and update the dex once whether in party or storage', () => {
  const s = party('huoxintu', 16);
  const evolve = save.evolvePetInV2Save;
  assert.equal(evolve(s, 'missing').nextSave, s);
  assert.equal(evolve(s, 'missing').message, '未找到精灵。');
  assert.equal(evolve(s, s.party[0].uid).ok, true);
  const target = s.party[1];
  target.level = 15;
  assert.equal(evolve(s, target.uid).message, '尚未达到进化等级。');
  assert.equal(evolve(s, target.uid).ok, false);
  target.level = 16;
  const result = evolve(s, target.uid);
  assert.equal(result.ok, true);
  assert.match(result.message, /火芯兔.*进化/);
  assert.equal(result.nextSave.party[1].speciesId, 'huoweitu');
  assert.ok(result.nextSave.caughtSpecies.includes('huoweitu'));
  assert.ok(result.nextSave.seenSpecies.includes('huoweitu'));
  s.caughtSpecies.push('huoweitu');
  s.seenSpecies.push('huoweitu');
  assert.equal(evolve(s, target.uid).nextSave.seenSpecies.filter((id) => id === 'huoweitu').length, 1);
  assert.equal(evolve(s, target.uid).nextSave.caughtSpecies.filter((id) => id === 'huoweitu').length, 1);
  assert.equal(evolve(party(), 'missing').ok, false);
  withEntry(SPECIES, 'huoxintu', { ...SPECIES.huoxintu, evolveLevel: undefined }, () =>
    assert.equal(evolve(s, target.uid).ok, false),
  );
  const base = party();
  assert.equal(evolve(base, base.party[1].uid).ok, false);
  const joined = save.addV2SpriteToSave(base, pet('bobo'));
  assert.equal(joined.destination, 'party');
  assert.equal(joined.nextSave.stats.wildCaught, 1);
  assert.ok(joined.nextSave.caughtSpecies.includes('bobo'));
  assert.ok(joined.nextSave.seenSpecies.includes('bobo'));
  for (const id of ['xialulu', 'shuiyuehu', 'shandianliequan']) joined.nextSave.party.push(pet(id));
  const sent = save.addV2SpriteToSave(joined.nextSave, pet('bobo'));
  assert.equal(sent.destination, 'storage');
  assert.equal(sent.nextSave.storage.length, 1);
  assert.equal(sent.nextSave.stats.wildCaught, 2);
  assert.equal(sent.nextSave.seenSpecies.filter((id) => id === 'bobo').length, 1);
  assert.equal(sent.nextSave.caughtSpecies.filter((id) => id === 'bobo').length, 1);
});

test('the V2 preview is independent on every entry, with six partners, training points and two eggs', () => {
  const first = save.createV2ActiveSave(),
    second = save.createV2ActiveSave();
  assert.equal(first.party.length, 6);
  assert.equal(first.storage.length, 9);
  assert.equal(first.eggs.length, 2);
  assert.equal(first.v3.evPool, 60);
  assert.equal(first.mapId, 'home');
  assert.deepEqual(first.party[0].evs, { hp: 80, atk: 180, def: 40, spatk: 0, spdef: 20, spd: 60 });
  assert.equal(first.charmInventory.length, 4);
  assert.deepEqual(
    [first.items.ev_fruit, first.items.iv_stone, first.items.quality_capsule, first.items.nature_tonic],
    [10, 6, 4, 5],
  );
  first.party[0].hp = 0;
  first.items.restore_card = 0;
  first.eggs.pop();
  assert.ok(second.party[0].hp > 0);
  assert.equal(second.items.restore_card, 2);
  assert.equal(second.eggs.length, 2);
});

test('depleted or damaged entries and retired catalog flags cannot charge an unusable item', () => {
  const state = party();
  const actor = state.party[1];
  actor.hp = NaN;
  assert.match(apply(state, 'potion_small', {}, 0).message, /治疗仪/);
  actor.hp = 4;
  withEntry(ITEMS, 'potion_high', { ...ITEMS.potion_high, healRatio: 0.001 }, () => {
    assert.equal(apply(state, 'potion_high', {}, 0).ok, false);
  });
  withEntry(ITEMS, 'restore_card', { ...ITEMS.restore_card, restoreBaseForm: undefined }, () => {
    assert.match(apply(party('huoxintu'), 'restore_card', {}, 0).message, /初始形态/);
  });
  actor.evs.hp = NaN;
  assert.match(apply(state, 'ev_reset_tonic', {}, 0).message, /没有可回收/);
  actor.evs.hp = 0;
  withEntry(ITEMS, 'ev_fruit', { ...ITEMS.ev_fruit, evBoost: -1 }, () => {
    withEntry(save.V2_STAT_META, 1, { key: 'atk', short: '攻' }, () => {
      assert.equal(apply(state, 'ev_fruit', {}, 0).message, '能力或总努力值已达上限！');
    });
  });
  assert.equal(apply(state, 'dish_levelup', { qty: NaN }, 0).ok, false);
});

test('an older save with excess experience reaches the level ceiling before a second dish is consumed', () => {
  const state = party('huobaotu', 98);
  state.party[1].exp = expForLevel(98) + expForLevel(99) + 5;
  const result = apply(state, 'dish_levelup', { qty: 2 }, 1);
  assert.equal(result.nextSave.party[1].level, 100);
  assert.equal(result.levelUpGain.fromLevel, 98);
});

test('the preview records distinct caught and seen species and keeps the two hatch batches separate', () => {
  const s = save.createV2ActiveSave();
  assert.equal(s.playerName, '星焰少年');
  const last = s.storage.slice(-5);
  assert.deepEqual(
    last.map(({ speciesId, level, gender, nature, crownGrade, friendship, caughtMap, caughtDate, isShiny }) => [
      speciesId,
      level,
      gender,
      nature,
      crownGrade,
      friendship,
      caughtMap,
      caughtDate,
      isShiny,
    ]),
    [
      ['xialulu', 100, 'M', '固执Ⅲ', 5, 5, '神兽山巅', '214-03-01', true],
      ['shuiyuehu', 38, 'F', '保守', 4, 4, '蓝星镇湖畔', '214-02-11', false],
      ['caojingshou', 42, 'M', '大胆', 4, 4, '11 号公路', '214-02-05', false],
      ['huoxintu', 22, 'M', '开朗', 3, 3, '源深镇', '214-02-18', false],
      ['boboxiong', 16, 'F', '淘气', 3, 3, '精灵庄园', '214-02-19', false],
    ],
  );
  assert.deepEqual(last[0].ivs, six(31));
  assert.deepEqual(last[0].evs, { hp: 60, atk: 255, def: 45, spatk: 0, spdef: 30, spd: 120 });
  for (const { speciesId } of last)
    for (const dex of [s.seenSpecies, s.caughtSpecies])
      assert.equal(dex.filter((id) => id === speciesId).length, 1, speciesId);
  assert.deepEqual(s.eggs, [
    {
      uid: 'egg_v2_01',
      recipeId: 'breed_kele',
      speciesId: 'kele',
      label: '冰晶灵蛋',
      progress: 80,
      maxProgress: 100,
      minIvFloor: 20,
      createdAt: '214-03-01',
    },
    {
      uid: 'egg_v2_02',
      recipeId: 'breed_dragon',
      speciesId: 'baoshilong',
      label: '璀璨龙蛋',
      progress: 35,
      maxProgress: 100,
      guaranteedShiny: true,
      minIvFloor: 26,
      createdAt: '214-03-02',
    },
  ]);
});

test('the six training columns and available nature choices stay labeled and advance only to allowed tiers', () => {
  assert.deepEqual(
    save.V2_STAT_META.map((x) => [x.key, x.label, x.short]),
    [
      ['hp', '体力', '体'],
      ['atk', '攻击', '攻'],
      ['def', '防御', '防'],
      ['spatk', '特攻', '特攻'],
      ['spdef', '特防', '特防'],
      ['spd', '速度', '速'],
    ],
  );
  const types = '固执 寂寞 顽皮 谨慎 温和 马虎 大胆 淘气 无虑 安静 慎重'.split(' ');
  assert.deepEqual(save.V2_PRESET_NATURES, ['平常', ...types, ...types.map((type) => type + 'Ⅱ')]);
  for (const type of types) {
    assert.equal(save.getNextUpgradedNature(type), type + 'Ⅱ');
    assert.equal(save.getNextUpgradedNature(type + 'Ⅱ'), type + 'Ⅲ');
    assert.equal(save.getNextUpgradedNature(type + 'Ⅲ'), null);
  }
});

test('IV training preserves existing damage and cannot over-heal a party with stale max HP', () => {
  for (const wound of [26, 0, -7]) {
    const state = party('huobaotu', 90),
      p = state.party[1],
      bonus = save.getV2CostumeBonus(state);
    const initial = calcStats(p, bonus).hp;
    p.hp = initial - wound;
    const trained = apply(state, 'iv_stone').nextSave.party[1];
    const after = calcStats(trained, bonus).hp;
    assert.ok(after > initial);
    assert.equal(trained.hp, after - Math.max(0, wound));
  }
  const s = party('huobaotu', 60);
  const p = s.party[1];
  p.ivs.hp = 31;
  p.hp = calcStats(p, save.getV2CostumeBonus(s)).hp - 18;
  assert.equal(apply(s, 'iv_stone').nextSave.party[1].hp, p.hp);
});

test('a requested dish quantity below the level cap grants exactly that number of levels', () => {
  const s = party('huobaotu', 42);
  s.party[1].nickname = '  萝卜 ';
  const next = apply(s, 'dish_levelup', { qty: 3 }, 3);
  assert.equal(next.levelUpGain.toLevel, 45);
  assert.equal(next.levelUpGain.fromLevel, 42);
  assert.match(next.message, /萝卜.*×3.*45/);
  const single = apply(s, 'dish_levelup');
  assert.equal(single.nextSave.party[1].level, 43);
});

test('a retired stat label falls back to a readable prompt before charging the item', () => {
  const s = party();
  withEntry(save.V2_STAT_META, 1, { key: 'removed', label: '旧项' }, () => {
    const r = apply(s, 'ev_fruit');
    assert.match(r.message, /能力努力值 \+15/);
    assert.equal(r.feedbackBadge, '能力努力 +15');
  });
});

test('an EV fruit increases maximum HP exactly once and cannot revive a fainted companion', () => {
  const s = party('huobaotu', 90),
    pet = s.party[1],
    bonus = save.getV2CostumeBonus(s);
  assert.equal(calcStats(pet, bonus).hp, 303);
  for (const [hp, expected] of [
    [277, 280],
    [0, 0],
    [1, 4],
    [303, 306],
    [311, 306],
  ]) {
    pet.hp = hp;
    const next = apply(s, 'ev_fruit', { evStat: 'hp' }).nextSave;
    assert.equal(next.party[1].evs.hp, 15);
    assert.equal(calcStats(next.party[1], bonus).hp, 306);
    assert.equal(next.party[1].hp, expected);
  }
});
test('EV training agrees with the shared action at every costume bonus and both EV limits', () => {
  for (const outfit of [...Object.keys(COSTUMES_BY_ID), 'retired'])
    for (const stat of ['hp', 'atk']) {
      for (const [level, start, totalOther, count] of [
        [36, 0, 0, 2],
        [90, 254, 0, 1],
        [90, 14, 495, 1],
      ]) {
        const s = party('huobaotu', level),
          p = s.party[1];
        s.equippedCostumeId = outfit;
        p.evs = {
          ...six(0),
          [stat]: start,
          def: Math.min(totalOther, 255),
          spd: Math.max(totalOther - 255, 0),
        };
        const bonus = save.getV2CostumeBonus(s);
        p.hp = calcStats(p, bonus).hp - 12;
        const expected = structuredClone(p);
        const added = applyEv(expected, stat, 15 * count, bonus);
        const result = apply(s, 'ev_fruit', { evStat: stat, qty: 2 }, count);
        assert.deepEqual(result.nextSave.party[1].evs, expected.evs);
        assert.equal(result.nextSave.party[1].hp, expected.hp);
        assert.ok(result.feedbackBadge.endsWith('+' + added));
        assert.deepEqual(result.nextSave.v3, s.v3);
        assert.equal(result.nextSave.pearls, s.pearls);
        assert.equal(result.nextSave.stamina, s.stamina);
      }
    }
});
