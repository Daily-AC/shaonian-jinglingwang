import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BENCH_EXP_SHARE_RATIO, addExp, applyEv, calcBattleExpReward, calcBenchExpShare, calcPearlReward,
  calcStats, canUseItemOnPet, evolveSprite, expForLevel, getDisplaySpeciesId, getTotalEvs,
  healParty, healSprite, resetEvsToPool, toggleDisplayStage, upgradeIv, useLevelUpDish, useQualityCapsule,
} from '../../../src/engine/core.ts';
import { ITEMS } from '../../../src/data/world.ts';
import { SPECIES } from '../../../src/data/sprites.ts';
import { pet, six, withEntry } from './fixtures.mjs';

test('level costs, wild and gym rewards, catch and bench shares round at their own boundaries', () => {
  assert.deepEqual([-1, 1, 2.9, 60, 61, 62, 100, 101].map(expForLevel), [35, 35, 56, 11540, 11920, 12318, 0, 0]);
  const wild = pet('mianmianqiu', 3);
  assert.equal(calcBattleExpReward(wild), 165);
  assert.equal(calcBattleExpReward(wild, false, true), 140);
  assert.equal(calcBattleExpReward(wild, true), 247);
  assert.equal(calcBattleExpReward(wild, true, true), 247);
  assert.equal(calcBattleExpReward({ ...wild, level: -1 }), 40);
  assert.equal(BENCH_EXP_SHARE_RATIO, 0.35);
  assert.deepEqual([-2, 0, 1, 5, 6, 100].map(calcBenchExpShare), [0, 0, 1, 1, 2, 35]);
  assert.deepEqual([calcPearlReward(0), calcPearlReward(3.8), calcPearlReward(3.8, true)], [87, 131, 209]);
});

test('level-up receipt reflects equipped stats, preserves missing HP and teaches skills exactly once', () => {
  const deer = pet('youyalu', 4);
  const outfit = { hpPct: 0.5 };
  deer.hp = 27;
  assert.equal(addExp(deer, -2), null);
  assert.equal(deer.exp, 0);
  assert.equal(addExp(deer, 115.99), null);
  assert.equal(deer.exp, 115);
  const gain = addExp(deer, 1, outfit);
  assert.deepEqual(gain, {
    fromLevel: 4, toLevel: 5,
    before: { hp: 30, atk: 10, def: 10, spatk: 11, spdef: 11, spd: 12 },
    after: { hp: 33, atk: 12, def: 12, spatk: 13, spdef: 13, spd: 14 },
    delta: { hp: 3, atk: 2, def: 2, spatk: 2, spdef: 2, spd: 2 },
    newlyLearnedSkillIds: ['feiye_kuaidao'], canEvolveTo: undefined,
  });
  assert.deepEqual([deer.level, deer.hp, deer.exp], [5, 30, 0]);
  assert.deepEqual(deer.learnedSkillIds, ['zhuangji', 'xiaoye_xiqu', 'shouxialiuqing', 'feiye_kuaidao']);
  assert.deepEqual(deer.skillIds, ['zhuangji', 'xiaoye_xiqu', 'feiye_kuaidao']);
  assert.equal(deer.skillPps.feiye_kuaidao, 20);
  // A player may have equipped a future move from a scroll before its normal level.
  const trained = pet('youyalu', 4, { customSkills: ['feiye_kuaidao'] });
  trained.skillPps.feiye_kuaidao = 9;
  assert.deepEqual(addExp(trained, 116).newlyLearnedSkillIds, []);
  assert.equal(trained.skillPps.feiye_kuaidao, 9);
  assert.deepEqual(trained.skillIds, ['feiye_kuaidao']);
  const restored = pet('youyalu', 4);
  restored.skillIds.push('feiye_kuaidao');
  assert.deepEqual(addExp(restored, 116).newlyLearnedSkillIds, ['feiye_kuaidao']);
  assert.deepEqual(restored.skillIds, ['zhuangji', 'xiaoye_xiqu', 'feiye_kuaidao']);
});

test('multiple levels leave a full move bar unchanged, keep overflow and never revive a fallen partner', () => {
  const partner = pet('youyalu', 8, { customSkills: ['xuqi', 'huohua', 'judu', 'hudun'] });
  const loadout = [...partner.skillIds];
  partner.hp = 0;
  const cost = Array.from({ length: 8 }, (_, i) => expForLevel(8 + i)).reduce((a, b) => a + b);
  const gain = addExp(partner, cost + 17);
  assert.deepEqual([gain.fromLevel, gain.toLevel, gain.canEvolveTo], [8, 16, 'nenyelu']);
  assert.deepEqual(gain.newlyLearnedSkillIds, ['jisheng_zhongzi', 'tengman_shufu']);
  assert.deepEqual(partner.skillIds, loadout);
  assert.deepEqual([partner.hp, partner.exp], [0, 17]);
  assert.equal(partner.skillPps.jisheng_zhongzi, 10);
  assert.equal(partner.skillPps.tengman_shufu, 15);
  partner.hp = 500;
  assert.equal(addExp(partner, 1_241_791).toLevel, 100);
  assert.deepEqual([partner.hp, partner.exp], [262, 0]);
  assert.equal(addExp(partner, 50), null);
  assert.equal(partner.exp, 0);
});

test('a level dish spends only the missing XP even above the donut cap', () => {
  const actor = pet('bobo', 98);
  actor.exp = expForLevel(98) - 1;
  const gain = useLevelUpDish(actor, { hpPct: 1 });
  assert.equal(gain.before.hp, calcStats(pet('bobo', 98)).hp * 2);
  assert.deepEqual([actor.level, actor.exp, gain.canEvolveTo], [99, 0, undefined]);
  assert.equal(useLevelUpDish(actor).toLevel, 100);
  assert.equal(useLevelUpDish(actor), null);
});

test('evolution changes the battle sheet and adds available moves without losing display preferences', () => {
  const deer = pet('nenyelu', 5);
  assert.equal(getDisplaySpeciesId(deer), 'nenyelu');
  assert.equal(toggleDisplayStage(deer), 'youyalu');
  assert.equal(getDisplaySpeciesId(deer), 'youyalu');
  const costume = { hpPct: 1 };
  deer.hp = 20;
  assert.deepEqual(evolveSprite(deer, undefined, costume), {
    ok: true, fromName: '嫩叶鹿', toName: '花冠鹿',
    before: { hp: 46, atk: 12, def: 12, spatk: 14, spdef: 13, spd: 14 },
    after: { hp: 46, atk: 13, def: 13, spatk: 15, spdef: 15, spd: 16 },
    newSkills: ['jisheng_zhongzi'], promotedToShiny5P: false,
  });
  assert.equal(deer.speciesId, 'huaguanlu');
  assert.equal(getDisplaySpeciesId(deer), 'youyalu');
  assert.equal(deer.hp, 20);
  assert.deepEqual(deer.learnedSkillIds, ['zhuangji', 'xiaoye_xiqu', 'feiye_kuaidao', 'shouxialiuqing', 'jisheng_zhongzi']);
  assert.deepEqual(deer.skillIds, ['zhuangji', 'xiaoye_xiqu', 'feiye_kuaidao', 'jisheng_zhongzi']);
  assert.equal(deer.skillPps.jisheng_zhongzi, 10);
  assert.equal(toggleDisplayStage(deer), 'huaguanlu');
  assert.equal(deer.displaySpeciesId, undefined);
  const base = pet('youyalu', 5, { displaySpeciesId: 'huaguanlu' });
  assert.equal(toggleDisplayStage(base), 'youyalu');
  assert.equal(base.displaySpeciesId, undefined);
  const guest = pet('bobo', 3);
  const previous = structuredClone(guest);
  const sheet = calcStats(guest);
  assert.deepEqual(evolveSprite(guest), {
    ok: false, fromName: '波波', toName: '波波', before: sheet, after: sheet,
    newSkills: [], promotedToShiny5P: false,
  });
  assert.deepEqual(guest, previous);
});

test('mega friendship threshold upgrades IVs only once, retains stronger values and never revives', () => {
  const deer = pet('huaguanlu', 36, {
    friendship: 5, ivs: { ...six(10), spd: 31 }, displaySpeciesId: 'nenyelu',
  });
  const bar = [...deer.skillIds];
  deer.hp = 7;
  const evolved = evolveSprite(deer);
  assert.equal(evolved.promotedToShiny5P, true);
  assert.deepEqual([deer.speciesId, deer.displaySpeciesId, deer.crownGrade, deer.isShiny],
    ['caojingshou', undefined, 5, true]);
  assert.deepEqual(deer.ivs, { ...six(28), spd: 31 });
  assert.equal(deer.hp, 7 + evolved.after.hp - evolved.before.hp);
  assert.ok(deer.hp > 7);
  assert.ok(evolved.newSkills.includes('ziran_laolong'));
  assert.deepEqual(deer.skillIds, bar);
  for (const friendship of [4, undefined]) {
    const partner = pet('huaguanlu');
    partner.friendship = friendship;
    partner.hp = 0;
    assert.equal(evolveSprite(partner).promotedToShiny5P, false);
    assert.deepEqual([partner.hp, partner.isShiny, partner.crownGrade], [0, false, 1]);
  }
  const shiny = pet('huaguanlu', 36, { friendship: 5, ivs: six(26) });
  assert.equal(evolveSprite(shiny, 'caojingshou').promotedToShiny5P, false);
  assert.deepEqual(shiny.ivs, six(28));
  const stale = pet('huaguanlu', 36, { friendship: 6, ivs: six(26) });
  stale.isShiny = false;
  withEntry(SPECIES, 'caojingshou', { ...SPECIES.caojingshou, isMega: false },
    () => assert.equal(evolveSprite(stale).promotedToShiny5P, true));
  const normal = pet('youyalu', 32, { friendship: 5 });
  evolveSprite(normal, 'huaguanlu');
  assert.deepEqual([normal.speciesId, normal.isShiny], ['huaguanlu', false]);
});

test('healing restores all learned moves and also recovers equipped moves on older partners', () => {
  const a = pet(), b = pet();
  a.learnedSkillIds = ['zhuangji'];
  a.skillIds = ['judu'];
  a.skillPps = { zhuangji: 0, judu: 0 };
  a.hp = b.hp = 0;
  healSprite(a);
  assert.equal(a.hp, 262);
  assert.deepEqual(a.skillPps, { zhuangji: 25, judu: 10 });
  healParty([a, b], { hpPct: 0.5 });
  assert.deepEqual([a.hp, b.hp], [393, 393]);
});

test('IV upgrades truncate, respect a lower training cap and unlock shiny only on promotion', () => {
  const partner = pet('youyalu', 80, { ivs: { ...six(26), hp: 25 } });
  assert.deepEqual(upgradeIv(partner, 'hp', 1.99), { before: 25, after: 26, crownedUp: true, unlockedShiny: true });
  assert.deepEqual(upgradeIv(partner, 'hp', 1, 25), { before: 26, after: 26, crownedUp: false, unlockedShiny: false });
  assert.equal(upgradeIv(partner, 'hp', 8, 28.8).after, 28);
  assert.equal(upgradeIv(partner, 'hp', 9, NaN).after, 31);
  assert.equal(upgradeIv(partner, 'hp', -1.7).after, 30);
  assert.equal(upgradeIv(partner, 'hp', -40).after, 0);
  assert.equal(partner.isShiny, true);
  partner.ivs.atk = 12.9;
  assert.deepEqual(upgradeIv(partner, 'atk', Infinity), {
    before: 12, after: 12, crownedUp: false, unlockedShiny: false,
  });
  partner.ivs.atk = -1;
  assert.equal(upgradeIv(partner, 'atk', 1).before, 0);
  partner.ivs.atk = 40;
  assert.equal(upgradeIv(partner, 'atk', 1, 44).before, 31);
});

test('capsules advance through the crown ladder, repair missing shiny flags and cap at 31', () => {
  const deer = pet();
  deer.hp = 12;
  for (const [grade, iv, message] of [
    [2, 7, '品质成功提升至【2 品皇冠】！'], [3, 12, '品质成功提升至【3 品皇冠】！'],
    [4, 21, '品质成功提升至【4 品皇冠】！'],
    [5, 28, '璀璨彩虹绽放！突破至【五品·4金1彩冠】，觉醒异色稀有形态！'],
    [5, 31, '六维个体全部突破至 31 满值！跟随时将绽放彩虹脚环！'],
  ]) {
    assert.deepEqual(useQualityCapsule(deer, { hpPct: 1 }), {
      ok: true, newCrown: grade, unlockedShiny: iv === 28, message,
    });
    assert.equal(deer.hp, 12 + iv * 2);
    assert.deepEqual(deer.ivs, six(iv));
    assert.equal(deer.isShiny, grade === 5);
  }
  assert.deepEqual(useQualityCapsule(deer), {
    ok: false, newCrown: 5, unlockedShiny: false, message: '这只精灵已经是五品全满 31 个体异色极品啦！',
  });
  const stale = pet('mianmianqiu', 5, { ivs: { ...six(26), def: 31 } });
  stale.hp = 0;
  stale.isShiny = false;
  assert.equal(useQualityCapsule(stale).unlockedShiny, true);
  assert.equal(stale.hp, 0);
  assert.deepEqual(stale.ivs, { ...six(28), def: 31 });
});

test('EV allocation caps by stat and total; reset refunds every point and clamps HP', () => {
  const deer = pet();
  assert.deepEqual(resetEvsToPool(deer), { refunded: 0 });
  for (const value of [Infinity, -1, NaN, 0, 0.9]) assert.equal(applyEv(deer, 'hp', value), 0);
  assert.equal(applyEv(deer, 'hp', 5.8, { hpPct: 1 }), 5);
  assert.equal(deer.hp, 264);
  assert.equal(applyEv(deer, 'hp', 268), 250);
  assert.equal(applyEv(deer, 'hp', 2), 0);
  assert.equal(deer.hp, 313);
  assert.equal(applyEv(deer, 'def', 252), 252);
  assert.equal(applyEv(deer, 'atk', 7), 3);
  assert.equal(applyEv(deer, 'spd', 1), 0);
  assert.equal(getTotalEvs(deer.evs), 510);
  assert.deepEqual(resetEvsToPool(deer), { refunded: 510 });
  assert.deepEqual(deer.evs, six(0));
  assert.equal(deer.hp, 262);
  deer.hp = 0;
  assert.equal(applyEv(deer, 'hp', 5), 5);
  assert.equal(deer.hp, 0);
  assert.deepEqual(resetEvsToPool(deer), { refunded: 5 });
  assert.equal(deer.hp, 0);
});

test('bag and battle use the same protection against wasted heals, restoratives and training', () => {
  const deer = pet('youyalu', 61);
  function check(item, rejection, context = 'bag', options) {
    const before = structuredClone(deer);
    const expected = rejection ? { ok: false, reason: rejection } : { ok: true };
    assert.deepEqual(canUseItemOnPet(item, deer, context, options), expected, item);
    assert.deepEqual(deer, before);
  }
  check('missing', '未知道具');
  check('ball_normal', '仅野外战斗中使用');
  check('ball_master', null, 'battle');
  check('mega_core', '请在精灵面板点击「超进化」');
  withEntry(ITEMS, 'mega_core', { ...ITEMS.mega_core, megaCore: false },
    () => check('mega_core', '请在精灵面板点击「超进化」'));
  check('potion_high', '体力已满', 'battle');
  check('potion_small', '已倒下，请先去治疗仪', 'bag', {currentHp: 0});
  check('potion_mid', null, 'battle', {currentHp: 8, maxHp: 9});
  check('potion_high', '体力已满', 'bag', {currentHp: 8, maxHp: 8});
  check('potion_small', null, 'bag', {costumeBonus: { hpPct: 1 }});
  check('pp_elixir', '所有技能 PP 已满');
  deer.skillPps.zhuangji = 0;
  check('pp_elixir', '所有技能 PP 已满');
  delete deer.skillPps.daoren;
  check('pp_elixir', '所有技能 PP 已满');
  deer.skillPps.daoren = 9;
  check('pp_elixir', null, 'battle');
  deer.skillIds = [];
  check('pp_elixir', '所有技能 PP 已满');
  check('status_cure', '仅战斗中使用');
  check('status_cure', '当前无异常状态', 'battle');
  check('status_cure', null, 'battle', {status: 'burn'});
  check('status_cure', null, 'bag', {status: 'poison'});
  const snack = { ...ITEMS.donut_small, id: 'training_berry' };
  withEntry(ITEMS, snack.id, snack, () => check(snack.id));
  check('donut_mid', '战斗中无法使用该道具', 'battle');
  check('donut_large', '61级后仅主宠可用甜甜圈（请用大餐/温泉）');
  check('donut_small', null, 'bag', {enforceDonutLv61: false});
  deer.level = 60;
  check('donut_small');
  deer.level = 61;
  deer.isStarter = true;
  check('donut_small');
  check('dish_levelup');
  deer.level = 100;
  check('donut_mid', '已满级');
  check('dish_levelup', '已满级');
  check('ev_reset_tonic', '暂无努力值可重置');
  check('ev_fruit');
  deer.evs.def = 255;
  check('ev_fruit', '该项努力值已达 255 上限', 'bag', {targetStat: 'def'});
  check('ev_fruit', null, 'bag', {targetStat: 'atk'});
  check('ev_reset_tonic');
  deer.evs.atk = 255;
  check('ev_fruit', '努力值总和已达 510 上限');
  check('iv_stone');
  check('quality_capsule');
  deer.isShiny = true;
  check('quality_capsule');
  deer.isShiny = false;
  deer.ivs = six(31);
  check('iv_stone', '六维个体已全部满值');
  deer.crownGrade = 5;
  check('quality_capsule');
  deer.isShiny = true;
  check('quality_capsule', '已达五品异色上限');
  check('restore_card', '当前已是初始形态');
  deer.speciesId = 'nenyelu';
  check('restore_card');
  check('dragon_orb', '请在活动中心集齐 7 颗兑换仙女龙');
  check('nature_tonic');
});

test('rejected growth paths leave a shared, read-only party snapshot entirely untouched', () => {
  const maxed = Object.freeze({ ...pet(), exp: 1 });
  const young = Object.freeze(pet('youyalu', 4));
  assert.equal(addExp(maxed, 1), null);
  assert.equal(addExp(young, 0), null);
  assert.equal(useLevelUpDish(maxed), null);
  assert.deepEqual(resetEvsToPool(young), {refunded: 0});
  const capped = Object.freeze({ ...pet(), evs: Object.freeze({ ...six(0), def: 255 }) });
  assert.equal(applyEv(capped, 'def', 1), 0);
  assert.equal(applyEv(capped, 'spd', 0), 0);
  // Other stats must not clamp HP from an outfit bonus when the caller is
  // assigning points without that outfit's optional sheet.
  const buffed = pet();
  healSprite(buffed, {hpPct: 1});
  assert.equal(applyEv(buffed, 'spd', 1), 1);
  assert.equal(buffed.hp, 524);
});

test('non-promoting IV changes and incomplete shiny flags do not create duplicate rewards', () => {
  const ordinary = pet();
  assert.deepEqual(upgradeIv(ordinary, 'hp', 1), { before: 0, after: 1, crownedUp: false, unlockedShiny: false });
  assert.equal(ordinary.isShiny, false);
  assert.equal(ordinary.crownGrade, 1);
  ordinary.hp = 0;
  assert.equal(useQualityCapsule(ordinary).newCrown, 2);
  assert.equal(ordinary.hp, 0);
  const alreadyRare = pet('huaguanlu', 40, { isShiny: true, friendship: 5 });
  assert.equal(evolveSprite(alreadyRare).promotedToShiny5P, true);
  assert.equal(alreadyRare.crownGrade, 5);
  const old = pet('youyalu', 80, { ivs: six(31) });
  old.isShiny = false;
  assert.equal(useQualityCapsule(old).unlockedShiny, true);
  assert.equal(old.isShiny, true);
  const evolved = pet('huaguanlu', 32, {friendship: 5});
  assert.equal(evolveSprite(evolved, 'youyalu').promotedToShiny5P, false);
  assert.equal(evolved.speciesId, 'youyalu');
  assert.equal(evolved.isShiny, false);
});
