/**
 * 《少年精灵王》L4 基于性质的随机测试（PBT, fast-check）
 * 覆盖：存档编解码往返不变量、六维面板有限正整数界、伤害公式非负有限界、努力值守恒上限。
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import { ALL_SKILLS } from '../../src/data/skills.ts';
import { ALL_SPECIES, STARTER_IDS } from '../../src/data/sprites.ts';
import { getTypeEffectiveness } from '../../src/data/typeChart.ts';
import { NATURES } from '../../src/data/world.ts';
import {
  applyEv,
  calcCrownGrade,
  calcDamage,
  calcPetCp,
  calcStats,
  createSpriteInstance,
  getTotalEvs,
  MAX_EV_SINGLE,
  MAX_EV_TOTAL,
} from '../../src/engine/core.ts';
import {
  createFreshSave,
  deleteSlot,
  ensureV3State,
  exportSaveJson,
  importSaveJson,
} from '../../src/engine/save.ts';
import type {
  SaveSlot,
  StatKey,
  Stats,
  StatStages,
  StatusEffect,
  WeatherType,
} from '../../src/data/types.ts';

const NATURE_NAMES = Object.keys(NATURES);
const WEATHERS: readonly WeatherType[] = ['sunny', 'clear', 'rain', 'snow', 'moon', 'sand'];
const STATUSES: readonly StatusEffect[] = [
  'none', 'burn', 'poison', 'freeze', 'leech', 'paralyze',
  'confuse', 'mad', 'bruise', 'bind', 'delay', 'sleep', 'stun',
];
const STAT_KEYS: readonly StatKey[] = ['hp', 'atk', 'def', 'spatk', 'spdef', 'spd'];

const arbIvStats: fc.Arbitrary<Stats> = fc.record({
  hp: fc.integer({ min: 0, max: 31 }),
  atk: fc.integer({ min: 0, max: 31 }),
  def: fc.integer({ min: 0, max: 31 }),
  spatk: fc.integer({ min: 0, max: 31 }),
  spdef: fc.integer({ min: 0, max: 31 }),
  spd: fc.integer({ min: 0, max: 31 }),
});

// 生成满足单项 <= 255 且总和 <= 510 的合法努力值六维
const arbValidEvs: fc.Arbitrary<Stats> = fc
  .array(fc.tuple(fc.constantFrom(...STAT_KEYS), fc.integer({ min: 0, max: 255 })), {
    minLength: 0,
    maxLength: 8,
  })
  .map((ops) => {
    const evs: Stats = { hp: 0, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };
    for (const [k, amt] of ops) {
      const total = getTotalEvs(evs);
      const room = Math.min(MAX_EV_SINGLE - evs[k], MAX_EV_TOTAL - total);
      if (room > 0) {
        evs[k] += Math.min(amt, room);
      }
    }
    return evs;
  });

const arbStages: fc.Arbitrary<StatStages> = fc.record({
  atk: fc.integer({ min: -6, max: 6 }),
  def: fc.integer({ min: -6, max: 6 }),
  spatk: fc.integer({ min: -6, max: 6 }),
  spdef: fc.integer({ min: -6, max: 6 }),
  spd: fc.integer({ min: -6, max: 6 }),
});

describe('L4 PBT：存档往返不变量与战斗数值边界', () => {
  test('Save 编解码往返不变量：exportSaveJson -> importSaveJson -> ensureV3State 保持核心身份与数值不变', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<0 | 1 | 2>(0, 1, 2),
        fc.constantFrom<0 | 1 | 2>(0, 1, 2),
        fc.string({ minLength: 1, maxLength: 12 }).filter((s) => s.trim().length > 0),
        fc.constantFrom<'M' | 'F'>('M', 'F'),
        fc.constantFrom(...STARTER_IDS),
        fc.integer({ min: 10000000, max: 99999999 }),
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 0, max: 99 }),
        arbIvStats,
        arbValidEvs,
        (srcSlot, dstSlot, name, gender, starterId, quwanNum, pearls, partyLen, ballCount, ivs, evs) => {
          const save: SaveSlot = createFreshSave(
            srcSlot,
            name,
            gender,
            '0001 源深镇',
            starterId,
            String(quwanNum),
          );
          save.pearls = pearls;
          save.items.ball_normal = ballCount;
          if (save.party[0]) {
            save.party[0].ivs = { ...ivs };
            save.party[0].evs = { ...evs };
            save.party[0].crownGrade = calcCrownGrade(ivs);
          }
          for (let i = 1; i < partyLen; i++) {
            const sp = ALL_SPECIES[i % ALL_SPECIES.length];
            assert.ok(sp);
            save.party.push(createSpriteInstance(sp.id, 10 + i, { ivs, evs, rng: () => 0.5 }));
          }

          const json = exportSaveJson(save);
          const imported = importSaveJson(json, dstSlot);
          assert.equal(imported.ok, true);
          if (!imported.ok) return;

          const hydrated = ensureV3State(imported.slot);
          assert.equal(hydrated.slotIndex, dstSlot);
          assert.equal(hydrated.playerName, save.playerName);
          assert.equal(hydrated.quwanId, save.quwanId);
          assert.equal(hydrated.pearls, pearls);
          assert.equal(hydrated.items.ball_normal, ballCount);
          assert.equal(hydrated.party.length, partyLen);
          assert.deepEqual(hydrated.party[0]?.ivs, { ...ivs });
          assert.deepEqual(hydrated.party[0]?.evs, { ...evs });
          assert.ok(getTotalEvs(hydrated.party[0]?.evs ?? evs) <= MAX_EV_TOTAL);
          assert.ok(hydrated.v3.shells >= 0);
        },
      ),
      { numRuns: 60 },
    );

    deleteSlot(0);
    deleteSlot(1);
    deleteSlot(2);
  });

  test('calcStats 与 calcPetCp 对任意物种/等级/性格/IV/EV 恒产生有限正整数', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ALL_SPECIES),
        fc.integer({ min: 1, max: 100 }),
        fc.constantFrom<'M' | 'F'>('M', 'F'),
        fc.constantFrom(...NATURE_NAMES),
        arbIvStats,
        arbValidEvs,
        (species, level, gender, nature, ivs, evs) => {
          const pet = createSpriteInstance(species.id, level, {
            gender,
            nature,
            ivs,
            evs,
            rng: () => 0.5,
          });
          const stats = calcStats(pet);
          for (const k of STAT_KEYS) {
            const v = stats[k];
            assert.ok(Number.isFinite(v), `${species.id}.${k} 非有限数: ${v}`);
            assert.ok(Number.isInteger(v), `${species.id}.${k} 非整数: ${v}`);
            assert.ok(v >= 1, `${species.id}.${k} 小于 1: ${v}`);
          }
          const cp = calcPetCp(pet);
          assert.ok(Number.isFinite(cp) && Number.isInteger(cp) && cp > 0);
        },
      ),
      { numRuns: 150 },
    );
  });

  test('calcDamage 对任意物种/技能/天气/能力阶数/状态恒产生非负有限伤害，且无效攻击恒返回 1 伤', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ALL_SPECIES),
        fc.constantFrom(...ALL_SPECIES),
        fc.integer({ min: 1, max: 100 }),
        fc.integer({ min: 1, max: 100 }),
        fc.constantFrom(...ALL_SKILLS),
        fc.constantFrom(...WEATHERS),
        arbStages,
        arbStages,
        fc.constantFrom(...STATUSES),
        fc.constantFrom(...STATUSES),
        fc.double({ min: 0, max: 0.9999, noNaN: true }),
        (atkSp, defSp, atkLv, defLv, skill, weather, atkSt, defSt, aStatus, dStatus, roll) => {
          const attacker = createSpriteInstance(atkSp.id, atkLv, { rng: () => 0.5 });
          const defender = createSpriteInstance(defSp.id, defLv, { rng: () => 0.5 });

          const res = calcDamage(attacker, defender, skill, weather, atkSt, defSt, {
            rng: () => roll,
            attackerStatus: aStatus,
            defenderStatus: dStatus,
            lastTakenDamage: 0,
            lastTakenCategory: null,
          });

          assert.ok(Number.isFinite(res.damage), `damage 非有限: ${res.damage}`);
          assert.ok(Number.isInteger(res.damage), `damage 非整数: ${res.damage}`);
          assert.ok(res.damage >= 0, `damage 为负: ${res.damage}`);
          assert.ok(Number.isFinite(res.drainHeal) && res.drainHeal >= 0);
          assert.ok(Number.isFinite(res.recoilDamage) && res.recoilDamage >= 0);

          // 普通攻防招式遇到属性无效时严格返回 1 点伤害
          if (
            !skill.counter &&
            !skill.equalizeHp &&
            skill.category !== '变化' &&
            !skill.halfHp &&
            !(skill.fixedDamage && skill.fixedDamage > 0)
          ) {
            const eff = getTypeEffectiveness(skill.type, defSp.types);
            if (eff.immune) {
              assert.equal(res.immune, true);
              assert.equal(res.damage, 1);
            }
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  test('applyEv 守恒与上限不变量：任意强化序列后单项 <= 255 且总和 <= 510', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(fc.constantFrom(...STAT_KEYS), fc.integer({ min: -50, max: 400 })),
          { minLength: 1, maxLength: 16 },
        ),
        (ops) => {
          const pet = createSpriteInstance('youyalu', 50, { rng: () => 0.5 });
          for (const [stat, amount] of ops) {
            const added = applyEv(pet, stat, amount);
            assert.ok(added >= 0);
            assert.ok(pet.evs[stat] >= 0 && pet.evs[stat] <= MAX_EV_SINGLE);
            assert.ok(getTotalEvs(pet.evs) <= MAX_EV_TOTAL);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
