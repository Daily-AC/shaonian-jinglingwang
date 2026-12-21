import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EV_STAT_DIVISOR, MAX_EV_SINGLE, MAX_EV_TOTAL, MAX_IV, MAX_LEVEL, MAX_PARTY_SIZE,
  calcCombatPower, calcCrownGrade, calcPetCp, calcStats, calcTrainerCp, calcTrainerCpBreakdown,
  canMoveToStorage, createSpriteInstance, getCrownIvRange, getStarterCounter, getTotalEvs,
  getUnlockedSkillsAtLevel, isMaxIvs, isSpriteShiny, makeUid,
} from '../../../src/engine/core.ts';
import { SPECIES } from '../../../src/data/sprites.ts';
import { ZODIAC_SIGNS } from '../../../src/data/world.ts';
import { pet, six, usingRolls, withEntry } from './fixtures.mjs';

test('identity stays unique for two simultaneous rolls with identical entropy', t => {
  t.mock.method(Date, 'now', () => 12345678);
  t.mock.method(Math, 'random', () => 0.5);
  const first = makeUid().split('_');
  const second = makeUid('egg').split('_');
  assert.equal(first.length, 4);
  assert.equal(first[0], 'sp');
  assert.equal(first[1], (12345678).toString(36));
  assert.equal(first[3], (524287).toString(36));
  assert.deepEqual(second, ['egg', first[1], (parseInt(first[2], 36) + 1).toString(36), first[3]]);
});

test('each crown spans a contiguous interval and uses the floor of all six IVs', () => {
  assert.deepEqual([MAX_LEVEL, MAX_IV, MAX_EV_SINGLE, MAX_EV_TOTAL, EV_STAT_DIVISOR, MAX_PARTY_SIZE],
    [100, 31, 255, 510, 5, 6]);
  const ranges = [[0, 5], [6, 10], [11, 19], [20, 25], [26, 31]];
  for (const [i, [low, high]] of ranges.entries()) {
    assert.deepEqual(getCrownIvRange(i + 1), [low, high]);
    for (let value = low; value <= high; value++) {
      assert.equal(calcCrownGrade(six(value)), i + 1);
    }
    if (low > 0) {
      for (const stat of Object.keys(six(0))) {
        assert.equal(calcCrownGrade({ ...six(low), [stat]: low - 1 }), i);
      }
    }
  }
  assert.equal(isMaxIvs(six(31)), true);
  for (const stat of Object.keys(six(31))) {
    assert.equal(isMaxIvs({ ...six(31), [stat]: 30 }), false);
  }
  for (const [crownGrade, isShiny, expected] of [[4, false, false], [5, false, true], [3, true, true]]) {
    assert.equal(isSpriteShiny({ crownGrade, isShiny }), expected);
  }
});

test('six independent IV draws precede the gender roll, all crown bounds are inclusive', () => {
  const rows = [
    [{}, 4, 25], [{ minIv: 18.8, maxIv: 8.4 }, 8, 19], [{ minIv: -20, maxIv: 60 }, 0, 31],
    [{ isShiny: true, crownTarget: 1 }, 26, 31], [{ crownTarget: 1 }, 0, 5],
    [{ crownTarget: 2 }, 6, 10], [{ crownTarget: 3 }, 11, 19], [{ crownTarget: 4 }, 20, 25],
    [{ crownTarget: 5 }, 26, 31],
  ];
  for (const [options, low, high] of rows) {
    for (const [roll, expected, gender] of [[0, low, 'M'], [0.999999, high, 'F']]) {
      const actor = usingRolls([...Array(6).fill(roll), gender === 'M' ? 0.499 : 0.5],
        rng => createSpriteInstance('huoxintu', 5, { ...options, rng }));
      assert.deepEqual(actor.ivs, six(expected));
      assert.equal(actor.gender, gender);
      assert.equal(actor.isShiny, low === 26 || expected >= 26);
      assert.deepEqual(actor.evs, six(0));
    }
  }
});

test('new partners keep saved traits, round IVs, clamp level, and copy gear and EVs', () => {
  const ivs = { hp: -1, atk: 1.5, def: 12.4, spatk: 31.7, spdef: 3.6, spd: 27.5 };
  const evs = { ...six(0), atk: 255, hp: 60 };
  const charms = ['charm_hp_1', null, 'charm_atk_3', null, 'charm_def_1', 'charm_spd_2', 'charm_hp_3'];
  const partner = usingRolls([], rng => createSpriteInstance('huoxintu', 101, {
    nickname: 'Ember', ivs, evs, gender: 'M', nature: '谨慎', isShiny: true, rng, charms,
    caughtMap: 'home', caughtDate: '2024-01-01', isStarter: true, friendship: 5,
    displaySpeciesId: 'huoxintu', customSkills: ['absent', 'zhuangji', 'hudun', 'judu', 'huohua', 'daoren'],
  }));
  assert.match(partner.uid, /^huoxintu_[a-z\d]+_[a-z\d]+_[a-z\d]+$/);
  assert.deepEqual(partner.ivs, { hp: 0, atk: 2, def: 12, spatk: 31, spdef: 4, spd: 28 });
  assert.notEqual(partner.ivs, ivs);
  assert.notEqual(partner.evs, evs);
  assert.notEqual(partner.charms, charms);
  assert.deepEqual(partner.evs, evs);
  assert.deepEqual(partner.charms, charms.slice(0, 6));
  assert.equal(partner.hp, calcStats(partner).hp);
  assert.deepEqual(
    [partner.nickname, partner.gender, partner.nature, partner.level, partner.exp, partner.crownGrade,
     partner.isShiny, partner.friendship, partner.isStarter, partner.caughtDate, partner.caughtMap,
     partner.speciesId, partner.displaySpeciesId],
    ['Ember', 'M', '谨慎', 100, 0, 3, true, 5, true, '2024-01-01', 'home', 'huoxintu', 'huoxintu'],
  );
  assert.deepEqual(partner.skillIds, ['zhuangji', 'hudun', 'judu', 'huohua']);
  assert.deepEqual(partner.learnedSkillIds, ['zhuanao', 'huomiao', 'huohua', 'xuqi', 'lieyan_chongfeng',
    'huoyan_youhuo', 'diyu_zhanche', 'shouxialiuqing', 'zhuangji', 'hudun', 'judu']);
  assert.equal(partner.skillPps.judu, 10);
  assert.equal(partner.skillPps.diyu_zhanche, 5);
});

test('legacy and incomplete skill lists preserve level gates, order and a usable attack', () => {
  const base = pet('youyalu', -8);
  assert.deepEqual([base.level, base.caughtDate, base.friendship, base.nature], [1, '214-03-03', 1, '平常']);
  assert.deepEqual(base.charms, Array(6).fill(null));
  assert.deepEqual(base.skillIds, ['zhuangji', 'xiaoye_xiqu']);
  assert.deepEqual(base.skillPps, { zhuangji: 25, xiaoye_xiqu: 25, shouxialiuqing: 15 });
  assert.deepEqual(getUnlockedSkillsAtLevel('youyalu', 0), ['zhuangji']);
  const starter = pet('youyalu', 13.9, { isStarter: true, customSkills: [], charms: ['charm_def_1'] });
  assert.equal(starter.friendship, 3);
  assert.equal(starter.level, 13);
  assert.deepEqual(starter.charms, ['charm_def_1', null, null, null, null, null]);
  assert.deepEqual(starter.skillIds, ['xiaoye_xiqu', 'feiye_kuaidao', 'jisheng_zhongzi', 'tengman_shufu']);
  assert.deepEqual(pet('huoxintu', 5, {customSkills: ['unknown']}).skillIds, ['zhuangji']);
  const species = { ...SPECIES.bobo, id: 'test_learner', learnset: [] };
  withEntry(SPECIES, species.id, species, () => {
    const empty = pet(species.id, 5);
    assert.deepEqual(empty.skillIds, ['zhuangji']);
    assert.deepEqual(empty.learnedSkillIds, ['zhuangji']);
    species.learnset.push({ level: 1, skillId: 'hudun' }, { level: 3, skillId: 'hudun' },
      { level: 5, skillId: 'unknown' }, { level: 6, skillId: 'zhuanao' });
    assert.deepEqual(getUnlockedSkillsAtLevel(species.id, 5), ['hudun']);
  });
});

test('stats apply nature, gender, additive charm percentages, flat gear, then costume rounding', () => {
  const deer = pet();
  assert.deepEqual(calcStats({ ...deer, level: 200, charms: undefined }),
    { hp: 262, atk: 147, def: 147, spatk: 177, spdef: 165, spd: 191 });
  assert.deepEqual(calcStats({ ...deer, level: 0, charms: [] }),
    { hp: 12, atk: 6, def: 6, spatk: 6, spdef: 6, spd: 6 });
  const buck = pet('youyalu', 100, { gender: 'M', nature: '谨慎' });
  assert.deepEqual(calcStats(buck), { hp: 263, atk: 133, def: 148, spatk: 195, spdef: 166, spd: 191 });
  buck.charms = ['charm_hp_1', 'charm_hp_3', 'charm_atk_3', 'charm_spd_2', null, 'missing'];
  assert.deepEqual(calcStats(buck), { hp: 318, atk: 160, def: 148, spatk: 195, spdef: 166, spd: 210 });
  const gear = { hpPct: 0.1, atkPct: 0.2, defPct: 0.3, spatkPct: 0.4, spdefPct: 0.5, spdPct: 0.6 };
  assert.deepEqual(calcStats(buck, gear), { hp: 349, atk: 192, def: 192, spatk: 273, spdef: 249, spd: 336 });
  buck.charms = ['charm_hp_3', 'charm_hp_3'];
  assert.equal(calcStats(buck, {hpPct: 0.1}).hp, 385);
  const middle = pet('youyalu', 63, { ivs: six(14), evs: six(34) });
  assert.deepEqual(calcStats({ ...middle, level: 63.9 }, {}),
    { hp: 181, atk: 107, def: 107, spatk: 125, spdef: 118, spd: 134 });
});

test('every effort point contributes one CP independently of five-point stat rounding', () => {
  const deer = pet();
  assert.equal(calcPetCp(deer), 1265);
  assert.equal(calcCombatPower(deer, { hpPct: 0.02, spdPct: 0.02 }), 1275);
  for (const stat of Object.keys(deer.evs)) {
    for (const points of [1, 4, 5, 16, 255]) {
      const trained = { ...deer, evs: { ...deer.evs, [stat]: points } };
      assert.equal(getTotalEvs(trained.evs), points);
      assert.equal(calcCombatPower(trained), 1265 + points);
      assert.equal(calcStats(trained)[stat] - calcStats(deer)[stat], Math.floor(points / 5));
    }
  }
  assert.equal(calcCombatPower({ ...deer, crownGrade: 5, isShiny: true }), 1265 + 112 + 65);
});

test('trainer CP counts each unlocked combo once across bag, storage and dex, including legacy saves', () => {
  const base = { party: [pet()], storage: [], caughtSpecies: [], ownedCostumes: [] };
  assert.deepEqual(calcTrainerCpBreakdown(base), {
    total: 1265, partyCp: 1265, comboCp: 0, costumeCp: 0, constellationCp: 0, releasedCp: 0, activityCp: 0,
  });
  const save = {
    ...base, storage: [pet('huoxintu')], caughtSpecies: ['boboxiong', 'boboxiong', 'ailuosi', 'tisitan'],
    equippedCostumeId: 'starter_cap', ownedCostumes: ['starter_cap', 'cute_duck', 'missing'],
    v3: { constellation: { signIndex: 1, litStars: [0, 0, 7] }, releasedCount: 5.9,
      dailyActivity: { claimedChests: [75, 100, 100] } },
  };
  assert.deepEqual(calcTrainerCpBreakdown(save), {
    total: 2587, partyCp: 1275, comboCp: 780, costumeCp: 102, constellationCp: 430, releasedCp: 5, activityCp: 95,
  });
  assert.equal(calcTrainerCp(save), 2587);
  assert.equal(calcTrainerCp({ ...base, party: [pet(), pet()], v3: {releasedCount: -2} }), 2530);
  const constellation = (signIndex, litStars) => calcTrainerCpBreakdown({
    ...base, v3: { constellation: {signIndex, litStars} },
  }).constellationCp;
  assert.equal(constellation(0, [0, 1, 2, 3, 4, 5, 6, 7, 8, 8]), 166);
  assert.equal(constellation(1, [0, 1, 2, 3, 4, 5, 6, 7]), 780);
  assert.equal(constellation(4, []), 1768);
  assert.equal(constellation(6, []), 1768);
  withEntry(ZODIAC_SIGNS, 1, undefined, () => assert.equal(constellation(2, []), 380));
});

test('starter counter order and storage restrictions survive a larger party', () => {
  assert.deepEqual(['youyalu', 'huoxintu', 'boboxiong'].map(getStarterCounter), ['huoxintu', 'boboxiong', 'youyalu']);
  const starter = pet('youyalu', 5, { isStarter: true });
  const guest = pet('xiaoshun', 1);
  assert.deepEqual(canMoveToStorage(starter, [starter, guest]),
    { ok: false, reason: '初始主宠是你最初的命定伙伴，舍不得离开你，不能放回仓库哦！' });
  assert.deepEqual(canMoveToStorage(guest, [guest]),
    { ok: false, reason: '随身背包至少需要保留 1 只出战精灵！' });
  assert.deepEqual(canMoveToStorage(guest, [starter, guest]), { ok: true });
});
