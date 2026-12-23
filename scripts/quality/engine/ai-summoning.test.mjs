import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addSummonCircleExp, createDefaultStages, evaluateGymRank, evaluateLegendRank, pickAiSkill,
  rollDailySummonOffer, SUMMON_ABANDON_EXP_GAIN, SUMMON_EXPAND_COST_PEARLS, SUMMON_EXPAND_EXP_GAIN,
  summonCircleExpCap,
} from '../../../src/engine/core.ts';
import { SKILLS } from '../../../src/data/skills.ts';
import { SPECIES } from '../../../src/data/sprites.ts';
import { pet, usingRolls, withEntry } from './fixtures.mjs';

const actor = () => pet('feifeitouling'); // 300 HP allows exact percentage thresholds.

function choose(skills, { enemy = actor(), player = actor(), hp = enemy.hp, target = player.hp,
  weather = 'clear', rolls = skills.map(() => 0), ...opts } = {}) {
  return usingRolls(rolls, rng => pickAiSkill(
    { ...enemy, hp, skillIds: skills, skillPps: {} }, { ...player, hp: target }, weather, { ...opts, rng },
  ));
}

test('AI falls back to struggle when no move has PP, and uses no random draws on a single legal move', t => {
  const enemy = actor();
  const player = actor();
  t.mock.method(Math, 'random', () => 0.2);
  assert.equal(pickAiSkill({ ...enemy, skillIds: [] }, player, 'clear'), '__struggle__');
  assert.equal(choose(['huohua'], {rolls: []}), 'huohua');
  // Old parties did not persist a PP entry for every equipped move.
  assert.equal(pickAiSkill({ ...enemy, skillIds: ['zhuangji', 'zhuanao'], skillPps: {zhuangji: 5} },
    player, 'clear'), 'zhuanao');
  assert.equal(pickAiSkill({ ...enemy, skillIds: ['zhuangji', 'zhuanao'], skillPps: { zhuangji: 0, zhuanao: 0 } },
    player, 'clear'), '__struggle__');
  assert.equal(choose(['zhuangji', 'zhuanao'], { rolls: [0.5, 0] }), 'zhuanao');
  assert.equal(choose(['zhuangji', 'zhuanao'], { rolls: [0.6, 0] }), 'zhuangji');
  assert.equal(choose(['hudun', 'xuqi']), 'hudun');
  assert.equal(choose(['hudun', 'xuqi'], { rolls: [0, 0.01] }), 'xuqi');
});

// A neutral move with known power provides a competing action just below
// and just above each decision point. The AI itself only returns the chosen ID.
function againstNeutral(skill, power, opts) {
  const probe = { ...SKILLS.zhuangji, id: 'test_neutral', type: '冰' };
  for (const delta of [-0.1, 0.1]) {
    withEntry(SKILLS, probe.id, { ...probe, power: power + delta }, () => {
      const selected = choose([skill, probe.id], opts);
      assert.equal(selected, delta < 0 ? skill : probe.id, skill + ' vs ' + (power + delta));
    });
  }
}

test('counter, recovery and guard priorities change at exact HP boundaries', () => {
  againstNeutral('fuchou_yizhi', 48, { hp: 136 });
  againstNeutral('fuchou_yizhi', 20, { hp: 135 });
  againstNeutral('ziwo_fuyuan', 210, { hp: 104, target: 61 });
  againstNeutral('ziwo_fuyuan', 135, { hp: 104, target: 60 });
  againstNeutral('ziwo_fuyuan', 135, { hp: 105 });
  againstNeutral('ziwo_fuyuan', 32, { hp: 135 });
  assert.equal(choose(['ziwo_fuyuan', 'hudun'], { hp: 195 }), 'hudun');
  assert.equal(choose(['ziwo_fuyuan', 'hudun'], { hp: 194 }), 'ziwo_fuyuan');
  againstNeutral('hudun', 78, { hp: 143 });
  againstNeutral('hudun', 28, { hp: 144 });
  againstNeutral('tongsheng_gongsi', 20);
});

test('AI avoids redundant statuses, repeated weather, immunity and self-buffs near the ceiling', () => {
  againstNeutral('judu', 68);
  for (const condition of [{ playerStatus: 'leech' }, { player: pet('xiaofatiao_alt') }, { player: pet('dumate') }]) {
    assert.equal(choose(['judu', 'ziwo_fuyuan'], condition), 'ziwo_fuyuan');
  }
  assert.equal(choose(['ziwo_fuyuan', 'shiwan_fute'], {player: pet('zuandishu')}), 'ziwo_fuyuan');
  assert.equal(choose(['judu', 'zhuangji'], { player: pet('diaodenggui'), playerStatus: 'burn' }), 'judu');
  againstNeutral('qiyushu', 44);
  assert.equal(choose(['qiyushu', 'ziwo_fuyuan'], {weather: 'rain'}), 'ziwo_fuyuan');
  againstNeutral('picao_rouhou', 15, { hp: 165 });
  againstNeutral('picao_rouhou', 58, { hp: 166, enemyStages: { ...createDefaultStages(), def: 2 } });
  const enemyStages = { ...createDefaultStages(), def: 3, atk: 3, spd: 3 };
  assert.equal(choose(['moti', 'hudun'], {enemyStages}), 'hudun');
  assert.equal(choose(['picao_rouhou', 'ziwo_fuyuan'], {enemyStages}), 'picao_rouhou');
  assert.equal(choose(['yinfeng', 'hudun'], {enemyStages}), 'yinfeng');
  // Test support effects that do not have standalone stock moves.
  const weak = { ...SKILLS.huomiao, id: 'weak_attack', power: 10 };
  withEntry(SKILLS, weak.id, weak, () =>
    assert.equal(choose(['moti', weak.id], {enemyStages}), weak.id));
  const drawback = { ...SKILLS.moti, id: 'tradeoff', statChanges: [
    {target: 'self', stat: 'def', stages: -1}, {target: 'enemy', stat: 'atk', stages: 1},
  ] };
  withEntry(SKILLS, drawback.id, drawback, () => againstNeutral(drawback.id, 58, {enemyStages}));
  const cleanse = { ...SKILLS.xuanbing_jinghua, id: 'cleanse_only', healRatio: undefined };
  withEntry(SKILLS, cleanse.id, cleanse, () => {
    againstNeutral(cleanse.id, 92, {enemyStatus: 'burn'});
    againstNeutral(cleanse.id, 20, {enemyStatus: 'none'});
    againstNeutral(cleanse.id, 20);
  });
  const self = { ...SKILLS.judu, id: 'self_status', status: { ...SKILLS.judu.status, target: 'self' } };
  withEntry(SKILLS, self.id, self, () => againstNeutral(self.id, 20));
});

test('AI balances speed, weather, HP, drain, reliability, STAB and matching status bonuses', () => {
  againstNeutral('zhicai', 102, { target: 166 });
  againstNeutral('zhicai', 42, { target: 165 });
  againstNeutral('linghun_ganshe', 76.5);
  againstNeutral('xiaoye_xiqu', 45, { hp: 165 });
  againstNeutral('xiaoye_xiqu', 56.25, { hp: 164 });
  againstNeutral('jisu_shexian', 75, { target: 75 });
  againstNeutral('jisu_shexian', 105, { target: 74 });
  againstNeutral('huohua', 71.5, { weather: 'sunny' });
  againstNeutral('diyu_zhanche', 109.25);
  againstNeutral('fuchou_zhiyi', 75, { playerStatus: 'poison' });
  againstNeutral('fuchou_zhiyi', 150, { playerStatus: 'bind' });
  const sure = { ...SKILLS.huohua, id: 'sure_attack', accuracy: 999 };
  withEntry(SKILLS, sure.id, sure, () => againstNeutral(sure.id, 55));
  const slow = { ...SKILLS.huohua, id: 'slow_attack', priority: -1 };
  withEntry(SKILLS, slow.id, slow, () => againstNeutral(slow.id, 55, {target: 1}));
});

test('gym and legend medals require both the turn and casualty cutoffs', () => {
  for (const [turns, deaths, expected] of [[13, 2, '3A'], [14, 2, '2A'], [13, 3, '2A'],
    [18, 9, '2A'], [19, 0, 'A']]) assert.equal(evaluateGymRank(turns, deaths), expected);
  for (const [turns, deaths, expected] of [[12, 4, 'S'], [13, 4, 'A'], [12, 5, 'A'],
    [18, 5, 'A'], [19, 0, 'B'], [1, 6, 'B']]) assert.equal(evaluateLegendRank(turns, deaths), expected);
});

test('summoning experience accumulates through multiple levels, honors custom limits and caps at 12', () => {
  assert.deepEqual([SUMMON_EXPAND_COST_PEARLS, SUMMON_EXPAND_EXP_GAIN, SUMMON_ABANDON_EXP_GAIN], [200, 15, 15]);
  assert.deepEqual([-4, 1, 2.8, 3, 12].map(summonCircleExpCap), [90, 90, 135, 180, 585]);
  const initial = Object.freeze({ level: 1, exp: 0, todayOffer: {speciesId: 'bobo'} });
  for (const [gain, limit, level, exp, cap] of [
    [89.99, undefined, 1, 89, 90],
    [90, undefined, 2, 0, 135],
    [234, undefined, 3, 9, 180],
    [400, 2, 2, 135, 135],
    [229, 3, 3, 4, 180],
    [9999, undefined, 12, 585, 585],
  ]) {
    assert.deepEqual(addSummonCircleExp(initial, gain, limit), {
      state: { ...initial, level, exp }, leveledUp: level > 1, levelsGained: level - 1, cap,
    });
  }
  const update = (level, exp, gain) => addSummonCircleExp({level, exp}, gain).state;
  assert.deepEqual(update(0, -2, 3.9), {level: 1, exp: 3});
  assert.deepEqual(update(1.6, 15.8, -2), {level: 1, exp: 15});
  assert.deepEqual(update(1, 75, 15), {level: 2, exp: 0});
  assert.deepEqual(update(12, 585, 1), {level: 12, exp: 585});
});

test('summon metal weight and quality thresholds change with circle level without changing the submitted pool', t => {
  const pool = Object.freeze(['huoxintu', 'kele', 'no-such-species', 'xiaoshun']);
  for (const [level, gold, silver, total] of [[0, 3, 10, 35], [5.8, 17, 20, 53], [12, 41.5, 37.5, 85]]) {
    for (const [at, name] of [
      [0, 'huoxintu'], [gold, 'huoxintu'], [gold + 0.01, 'kele'],
      [gold + silver, 'kele'], [gold + silver + 0.01, 'xiaoshun'], [total - 0.01, 'xiaoshun'],
    ]) {
      const offer = usingRolls([at / total, 0.2, 0.5], rng => rollDailySummonOffer(level, pool, rng));
      assert.equal(offer.speciesId, name);
    }
  }
  for (const [level, roll, quality] of [[3, 0.09, 5], [3, 0.11, 4], [3, 0.33, 4], [3, 0.36, 3],
    [12, 0.279, 5], [12, 0.28, 4], [12, 0.699, 4], [12, 0.70, 3]]) {
    assert.equal(usingRolls([0, roll, 0.4], rng => rollDailySummonOffer(level, pool, rng)).quality, quality);
  }
  for (const [roll, species] of [[0, 'xiaoshun'], [0.4, 'mianmianqiu'], [0.6, 'bobo'], [0.9, 'kele']]) {
    assert.equal(rollDailySummonOffer(1, ['unknown'], () => roll).speciesId, species);
  }
  t.mock.method(Math, 'random', () => 0);
  assert.equal(rollDailySummonOffer(1, []).speciesId, 'xiaoshun');
});

test('an incomplete default catalog retains the other summons and an out-of-range roll uses the first candidate', () => {
  withEntry(SPECIES, 'xiaoshun', undefined, () => {
    const offer = usingRolls([0.2, 0.5, 0.3], rng => rollDailySummonOffer(1, [], rng));
    assert.equal(offer.speciesId, 'mianmianqiu');
  });
  const offer = usingRolls([1.1, 0.6, 0.1], rng => rollDailySummonOffer(1, ['kele', 'bobo'], rng));
  assert.equal(offer.speciesId, 'kele');
  assert.equal(rollDailySummonOffer(1, [], () => NaN).speciesId, 'xiaoshun');
});
