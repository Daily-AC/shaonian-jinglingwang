import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSpriteInstance,
  pickAiSkill,
  rollDailySummonOffer,
  rollHunt3Tier,
} from '../../../src/engine/core.ts';

function usingRolls(values, action) {
  let i = 0;
  const result = action(() => {
    assert.ok(i < values.length, 'unexpected random draw');
    return values[i++];
  });
  assert.equal(i, values.length, 'the next action should start on the next roll');
  return result;
}

test('AI weighs healing against type matchups and ignores exhausted moves', () => {
  const rabbit = createSpriteInstance('huoxintu', 18, {
    customSkills: ['ziwo_fuyuan', 'huohua', 'shiwan_fute'],
    rng: () => 0,
  });
  const grass = createSpriteInstance('youyalu', 18, { rng: () => 0 });
  const choose = (target, rolls) => usingRolls(rolls, rng =>
    pickAiSkill(rabbit, target, 'clear', { rng }));
  assert.equal(choose(grass, [0.9, 0, 0.9]), 'huohua');
  rabbit.hp = 1;
  assert.equal(choose(grass, [0, 0.9, 0]), 'ziwo_fuyuan');
  rabbit.skillPps.ziwo_fuyuan = 0;
  assert.equal(choose(grass, [0, 0.9]), 'huohua');
  assert.equal(choose(createSpriteInstance('zuandishu', 18), [0, 0.9]), 'huohua');
  rabbit.skillPps.huohua = 0;
  assert.equal(choose(grass, []), 'shiwan_fute');
});

test('summoning uses three draws: species, crown at exact boundaries, then independent gender', () => {
  // Each table row straddles a cumulative quality threshold at level 1.
  for (const [threshold, higher] of [[0.04, 5], [0.2, 4], [0.54, 3], [0.76, 2]]) {
    for (const [roll, quality, gender] of [
      [threshold - Number.EPSILON, higher, 'male'],
      [threshold, higher - 1, 'female'],
    ]) {
      const offer = usingRolls([0.45, roll, gender === 'male' ? 0.499 : 0.5],
        rng => rollDailySummonOffer(1, ['unknown', 'xiaoshun'], rng));
      assert.deepEqual(offer, {
        speciesId: 'xiaoshun', quality, isShiny: quality === 5, gender, natureId: '平常',
        claimed: false, abandoned: false,
      });
    }
  }
});

test('fruit hunts promote strictly below 45% and 35%, then always reset after tier three', () => {
  for (const [tier, chance, nextTier, cost] of [
    [1, 0.449, 2, 150], [1, 0.45, 1, 150], [2, 0.349, 3, 380],
    [2, 0.35, 1, 380], [3, undefined, 1, 900],
  ]) {
    const state = Object.freeze({
      tier, round: 2, todayTries: 4, lastDay: '2024-01-01', tempBox: Object.freeze([]),
      totalExp: 6000, chefPityReady: false,
    });
    const result = usingRolls(chance === undefined ? [0] : [0, chance],
      rng => rollHunt3Tier('pick', state, rng));
    assert.deepEqual(result, {
      ok: true, costPearls: cost, expGained: 0, triggeredPity: false, promoted: nextTier > 1,
      loot: result.loot,
      nextState: { ...state, tier: nextTier, round: 3, todayTries: 5, tempBox: [result.loot] },
    });
    assert.equal(result.loot.payload.ivBonus, [1, 2, 4][tier - 1]);
  }
});
