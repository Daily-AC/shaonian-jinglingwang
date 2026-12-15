import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getHuntCostPearls, HUNT_TEMP_BOX_CAP, HUNT_TIERS, rollHunt3Tier } from '../../../src/engine/core.ts';
import { CHARMS } from '../../../src/data/world.ts';
import { usingRolls } from './fixtures.mjs';

const price = {
  charm: [150, 400, 950], pick: [150, 380, 900], train: [150, 380, 900], feast: [100, 300, 800],
};
const state = (tier, round = 1, options = {}) => Object.freeze({
  tier, round, todayTries: 7, lastDay: '2024-01-01', totalExp: 1000, chefPityReady: false,
  tempBox: Object.freeze([{ id: 'earlier' }]), ...options,
});

function expectReward(kind, start, draws, expected, { exp = 0, pity = false, next = 1 } = {}) {
  const result = usingRolls(draws, rng => rollHunt3Tier(kind, start, rng));
  const { id, ...content } = result.loot;
  assert.match(id, /^loot_[a-z\d]+_[a-z\d]+_[a-z\d]+$/);
  assert.deepEqual(content, { kind, ...expected });
  assert.deepEqual(result, {
    ok: true, costPearls: price[kind][start.tier - 1], loot: result.loot, expGained: exp,
    promoted: next !== 1, triggeredPity: pity,
    nextState: {
      ...start, tier: next, round: start.round + 1, todayTries: 8,
      tempBox: [...start.tempBox, result.loot], totalExp: 1000 + exp,
      chefPityReady: kind === 'feast' && [2, 5].includes(start.round),
    },
  });
  return result;
}

test('all four hunts describe every tier, display the amount charged and handle an absent tier', () => {
  assert.deepEqual(Object.keys(HUNT_TIERS).sort(), Object.keys(price).sort());
  for (const [kind, {title, buttonLabel, tiers}] of Object.entries(HUNT_TIERS)) {
    assert.ok(title.trim() && buttonLabel.trim());
    assert.deepEqual(tiers.map(t => t.level), [1, 2, 3]);
    assert.deepEqual(tiers.map(t => t.cost), price[kind]);
    assert.equal(new Set(tiers.map(t => t.name)).size, 3);
    for (const {level, name, cost, hint} of tiers) {
      assert.ok(name.trim() && hint.trim());
      assert.equal(getHuntCostPearls(kind, state(level)), cost);
    }
    assert.equal(getHuntCostPearls(kind, state(0)), price[kind][0]);
  }
});

test('the last available slot can be filled; a full box spends no currency and consumes no randomness', t => {
  assert.equal(HUNT_TEMP_BOX_CAP, 16);
  const tempBox = Object.freeze(Array.from({length: 15}, (_, i) => ({id: 'loot_' + i})));
  t.mock.method(Math, 'random', () => 0.7);
  const oneLeft = rollHunt3Tier('feast', state(1, 2, {tempBox}));
  assert.equal(oneLeft.nextState.tempBox.length, 16);
  assert.equal(oneLeft.costPearls, 100);
  for (const kind of Object.keys(price)) {
    const blocked = usingRolls([], rng => rollHunt3Tier(kind, oneLeft.nextState, rng));
    assert.deepEqual(blocked, {
      ok: false, reason: '暂存箱已满（16/16），请先一键拾取！',
      costPearls: 0, expGained: 0, promoted: false, triggeredPity: false, nextState: oneLeft.nextState,
    });
  }
});

test('tier-one feast schedules the chef on round three, including older saves without a pending gift flag', () => {
  const gift = {
    iconId: 'donut_mid', label: '中甜甜圈（大厨馈赠）', subLabel: '经验 +2,200', rarity: 'good',
    payload: {itemId: 'donut_mid', count: 1, exp: 5000},
  };
  expectReward('feast', state(1, 2), [0.45], {
    iconId: 'donut_small', label: '小甜甜圈', subLabel: '含 5,000 大餐经验', rarity: 'common',
    payload: {itemId: 'donut_small', count: 1, exp: 5000},
  }, {exp: 5000});
  expectReward('feast', state(1, 3), [0], gift, {exp: 5000, pity: true, next: 2});
  expectReward('feast', state(1, 4, {chefPityReady: true}), [0.6], gift, {exp: 5000, pity: true});
});

test('tier-two feast doubles the donut on the gift round or strictly below 30%', () => {
  for (const [round, draws, count] of [[1, [0.299, 0.6], 2], [2, [0.3, 0.6], 1], [3, [0.6], 2]]) {
    expectReward('feast', state(2, round), draws, {
      iconId: 'donut_mid', label: count === 1 ? '中甜甜圈' : '中甜甜圈 ×2', rarity: 'good',
      subLabel: '含 12,000 法国大餐经验', payload: {itemId: 'donut_mid', count, exp: 12000},
    }, {exp: 12000, pity: round === 3});
  }
});

test('tier-three feast awards one level dish or a large donut without taking a promotion roll', () => {
  for (const [round, roll, itemId, label, subLabel] of [
    [3, 0.219, 'dish_levelup', '秘制升级大餐', '直接 +1 级！'],
    [5, 0.22, 'donut_large', '大甜甜圈', '含 25,000 中国大餐经验'],
  ]) {
    expectReward('feast', state(3, round), [roll], {
      iconId: itemId, label, subLabel, rarity: 'rare', payload: {itemId, count: 1, exp: 25000},
    }, {exp: 25000, pity: round === 3});
  }
});

test('charm rarity cutoff rolls select a real charm of that rarity', () => {
  const drops = {
    common: ['charm_hp_1', '生机护符', '普通护符 · +12'],
    good: ['charm_spdef_2', '澄心护符', '良好护符 · +14'],
    rare: ['charm_hp_3', '生命圣印', '优秀护符 · +28'],
  };
  for (const [tier, rare, good] of [[1, 0.04, 0.28], [2, 0.12, 0.54], [3, 0.36, 0.8]]) {
    for (const [roll, rarity] of [[rare - 0.001, 'rare'], [rare, 'good'], [good - 0.001, 'good'], [good, 'common']]) {
      const [iconId, label, subLabel] = drops[rarity];
      expectReward('charm', state(tier), tier === 3 ? [roll, 0] : [roll, 0, 0.9], {
        iconId, label, subLabel, rarity, payload: {charmId: iconId},
      });
    }
  }
  expectReward('charm', state(3), [0.9, 0.9999], {
    iconId: 'charm_spatk_1', label: '星芒护符', subLabel: '普通护符 · +8',
    rarity: 'common', payload: {charmId: 'charm_spatk_1'},
  });
  expectReward('charm', state(3), [0.3, 0.9999], {
    iconId: 'charm_spd_3', label: '雷羽神印', subLabel: '优秀护符 · +20',
    rarity: 'rare', payload: {charmId: 'charm_spd_3'},
  });
});

test('incomplete charm catalogs can still award common loot, while empty catalogs fail before changing state', () => {
  const original = CHARMS.slice();
  const pending = state(3);
  try {
    CHARMS.splice(0, CHARMS.length, original[0]);
    for (const roll of [0.05, 0.5]) {
      assert.equal(rollHunt3Tier('charm', pending, () => roll).loot.payload.charmId, 'charm_hp_1');
    }
    CHARMS.splice(0);
    assert.throws(() => rollHunt3Tier('charm', pending, () => 0.9), /Missing charm definition for hunt roll/);
    assert.equal(pending.tempBox.length, 1);
  } finally {
    CHARMS.splice(0, CHARMS.length, ...original);
  }
});

test('fruit harvest keeps counts, colors and IV bonus together at the midpoint of each tier', () => {
  for (const [tier, ivBonus, rarity, first, second, firstCount, secondCount] of [
    [1, 1, 'common', '白色个体果', '粉色个体果', 1, 1],
    [2, 2, 'good', '黄色个体果', '绿色个体果', 1, 2],
    [3, 4, 'rare', '蓝色极品个体果', '个体修炼石 ×2', 2, 2],
  ]) {
    for (const [roll, label, count] of [[0.499, first, firstCount], [0.5, second, secondCount]]) {
      expectReward('pick', state(tier), tier === 3 ? [roll] : [roll, 0.9], {
        iconId: 'iv_stone', label, subLabel: '全个体 +' + ivBonus,
        rarity, payload: {itemId: 'iv_stone', count, ivBonus},
      });
    }
  }
});

test('training multipliers respect both thresholds and high tiers add to the EV pool', () => {
  for (const [tier, draws, stat, label, mult, evPool, rarity] of [
    [1, [0.249, 0.2, 0.55, 0.8], 'atk', '攻击', 1, 3, 'common'],
    [1, [0.25, 0.2, 0.549, 0.8], 'spatk', '特攻', 2, 6, 'good'],
    [1, [0.5, 0.199, 0.8], 'def', '防御', 3, 9, 'rare'],
    [2, [0.75, 0.2, 0.55, 0.8], 'spdef', '特防', 1, 6, 'good'],
    [3, [0.25, 0.2, 0.54], 'spatk', '特攻', 2, 20, 'rare'],
    [3, [0.01, 0.199], 'atk', '攻击', 3, 30, 'rare'],
  ]) {
    expectReward('train', state(tier), draws, {
      iconId: 'ev_fruit', label: label + '修炼球 ×' + mult, subLabel: '努力值池 +' + evPool,
      rarity, payload: {evPool, stat},
    });
  }
});

test('legacy random providers returning the upper endpoint still select the first fruit or training item', () => {
  const fruit = usingRolls([1], rng => rollHunt3Tier('pick', state(3), rng));
  assert.equal(fruit.loot.label, '蓝色极品个体果');
  const train = usingRolls([1, 0.9, 0.9], rng => rollHunt3Tier('train', state(3), rng));
  assert.deepEqual(train.loot.payload, {stat: 'atk', evPool: 10});
});
