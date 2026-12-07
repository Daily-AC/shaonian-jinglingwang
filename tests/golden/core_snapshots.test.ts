/**
 * 《少年精灵王》L3 黄金快照测试（tests/golden/core_snapshots.test.ts）
 * 校验核心引擎输出在典型输入与边界样本下的确定性黄金快照，防止无声退化。
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ALL_TYPES,
  CORE_TYPES_16,
  getTypeEffectiveness,
  IMMUNE_PAIRS_16,
  TYPE_MATRIX,
} from '../../src/data/typeChart.ts';
import { getSkill } from '../../src/data/skills.ts';
import {
  calcCatchChance,
  calcCrownGrade,
  calcDamage,
  calcPetCp,
  calcStats,
  createDefaultStages,
  createSpriteInstance,
} from '../../src/engine/core.ts';
import { createFreshSave } from '../../src/engine/save.ts';
import type { ElementType, Stats } from '../../src/data/types.ts';

describe('L3 黄金快照：属性矩阵 / 初始存档结构 / 战斗与捕捉边界夹具', () => {
  test('17×17 属性克制矩阵黄金结构与核心不变量', () => {
    const allowedMultipliers = new Set([0, 0.5, 1, 2]);
    const immunePairsFound: string[] = [];

    for (const atk of ALL_TYPES) {
      assert.ok(TYPE_MATRIX[atk], `缺少攻击属性行: ${atk}`);
      for (const def of ALL_TYPES) {
        const mult = TYPE_MATRIX[atk][def];
        assert.ok(
          allowedMultipliers.has(mult),
          `非法克制倍率 ${atk}->${def}=${mult}`,
        );
        if (mult === 0) {
          immunePairsFound.push(`${atk}->${def}`);
        }
      }
    }

    assert.equal(CORE_TYPES_16.length, 16);
    assert.equal(ALL_TYPES.length, 17);
    assert.deepEqual(
      immunePairsFound.sort(),
      IMMUNE_PAIRS_16.map(([a, d]) => `${a}->${d}`).sort(),
    );

    const dualFixtures: Array<{
      atk: ElementType;
      def: [ElementType, ElementType];
      expected: { mult: number; immune: boolean; tag: string };
    }> = [
      { atk: '冰', def: ['草', '飞'], expected: { mult: 4, immune: false, tag: 'strong' } },
      { atk: '火', def: ['水', '龙'], expected: { mult: 0.25, immune: false, tag: 'weak' } },
      { atk: '地', def: ['毒', '飞'], expected: { mult: 0, immune: true, tag: 'immune' } },
      { atk: '电', def: ['水', '飞'], expected: { mult: 4, immune: false, tag: 'strong' } },
      { atk: '圣', def: ['恶', '鬼'], expected: { mult: 2, immune: false, tag: 'strong' } },
      { atk: '普', def: ['普', '水'], expected: { mult: 1, immune: false, tag: 'normal' } },
    ];

    for (const fx of dualFixtures) {
      const got = getTypeEffectiveness(fx.atk, fx.def);
      assert.deepEqual(
        { mult: got.mult, immune: got.immune, tag: got.tag },
        fx.expected,
        `双属性快照偏移: ${fx.atk} vs ${fx.def.join('/')}`,
      );
    }
  });

  test('createFreshSave 规范化黄金结构快照', () => {
    const raw = createFreshSave(0, '小智', 'M', '0001 源深镇', 'youyalu', '10082014');
    const lead = raw.party[0];
    assert.ok(lead);

    const normalized = {
      version: raw.version,
      slotIndex: raw.slotIndex,
      quwanId: raw.quwanId,
      playerName: raw.playerName,
      gender: raw.gender,
      serverName: raw.serverName,
      isDemoMemory: raw.isDemoMemory,
      mapId: raw.mapId,
      pos: raw.pos,
      stamina: raw.stamina,
      maxStamina: raw.maxStamina,
      pearls: raw.pearls,
      stamps: raw.stamps,
      honor: raw.honor,
      reputation: raw.reputation,
      partyCount: raw.party.length,
      storageCount: raw.storage.length,
      starterId: raw.starterId,
      seenSpecies: raw.seenSpecies,
      caughtSpecies: raw.caughtSpecies,
      items: raw.items,
      charmInventory: raw.charmInventory,
      ownedCostumes: raw.ownedCostumes,
      equippedCostumeId: raw.equippedCostumeId,
      badges: raw.badges,
      questIndex: raw.questIndex,
      completedQuests: raw.completedQuests,
      flags: raw.flags,
      leadSnapshot: {
        speciesId: lead.speciesId,
        level: lead.level,
        exp: lead.exp,
        nature: lead.nature,
        crownGrade: lead.crownGrade,
        isStarter: lead.isStarter,
        friendship: lead.friendship,
        caughtMap: lead.caughtMap,
        caughtDate: lead.caughtDate,
      },
      v3Keys: Object.keys(raw.v3 ?? {}).sort(),
    };

    assert.deepEqual(normalized, {
      version: 1,
      slotIndex: 0,
      quwanId: '10082014',
      playerName: '小智',
      gender: 'M',
      serverName: '0001 源深镇',
      isDemoMemory: false,
      mapId: 'home',
      pos: { x: 470, y: 390 },
      stamina: 100,
      maxStamina: 100,
      pearls: 2000,
      stamps: 0,
      honor: 120,
      reputation: 60,
      partyCount: 1,
      storageCount: 0,
      starterId: 'youyalu',
      seenSpecies: ['youyalu'],
      caughtSpecies: ['youyalu'],
      items: {
        ball_normal: 5,
        potion_small: 3,
        donut_small: 1,
      },
      charmInventory: ['charm_hp_1', 'charm_atk_1'],
      ownedCostumes: ['starter_cap'],
      equippedCostumeId: 'starter_cap',
      badges: [],
      questIndex: 0,
      completedQuests: [],
      flags: { tutorialStep: 0 },
      leadSnapshot: {
        speciesId: 'youyalu',
        level: 5,
        exp: 0,
        nature: '平常',
        crownGrade: 3,
        isStarter: true,
        friendship: 3,
        caughtMap: '源深镇',
        caughtDate: '214-03-03',
      },
      v3Keys: [
        'calendarMode',
        'constellation',
        'dailyActivity',
        'dragonOrbClaimedCount',
        'dreamSpace',
        'evPool',
        'farmPlots',
        'flipCard',
        'gymRanks',
        'honorVip',
        'hotSpring',
        'hunts',
        'legendPity',
        'mailbox',
        'quwanTimes',
        'releasedCount',
        'shells',
        'simDayOffset',
        'summonCircle',
        'weatherHall',
      ],
    });
  });

  test('固定种子战斗面板、伤害与捕捉率边界黄金夹具', () => {
    const fixedIvs: Stats = { hp: 20, atk: 20, def: 20, spatk: 20, spdef: 20, spd: 20 };
    const attacker = createSpriteInstance('huobaotu', 50, {
      gender: 'M',
      nature: '固执',
      ivs: fixedIvs,
      evs: { hp: 0, atk: 255, def: 0, spatk: 0, spdef: 0, spd: 255 },
      rng: () => 0.5,
    });
    const defender = createSpriteInstance('huaguanlu', 50, {
      gender: 'F',
      nature: '平常',
      ivs: fixedIvs,
      evs: { hp: 255, atk: 0, def: 100, spatk: 0, spdef: 0, spd: 0 },
      rng: () => 0.5,
    });

    assert.equal(calcCrownGrade(fixedIvs), 4);
    const atkStats = calcStats(attacker);
    const defStats = calcStats(defender);
    const atkCp = calcPetCp(attacker);

    const fireCharge = getSkill('lieyan_chongfeng');
    const dmgNormal = calcDamage(
      attacker,
      defender,
      fireCharge,
      'clear',
      createDefaultStages(),
      createDefaultStages(),
      { forceNoCrit: true, rng: () => 0.5 },
    );
    const dmgSunny = calcDamage(
      attacker,
      defender,
      fireCharge,
      'sunny',
      createDefaultStages(),
      createDefaultStages(),
      { forceNoCrit: true, rng: () => 0.5 },
    );

    assert.deepEqual(
      {
        atkStats,
        defStats,
        atkCp,
        dmgNormal: {
          damage: dmgNormal.damage,
          effectiveness: dmgNormal.effectiveness,
          isStab: dmgNormal.isStab,
          recoilDamage: dmgNormal.recoilDamage,
        },
        dmgSunny: {
          damage: dmgSunny.damage,
          effectiveness: dmgSunny.effectiveness,
        },
      },
      {
        atkStats: { hp: 181, atk: 177, def: 122, spatk: 91, spdef: 100, spd: 124 },
        defStats: { hp: 184, atk: 102, def: 114, spatk: 123, spdef: 118, spd: 128 },
        atkCp: 1465,
        dmgNormal: {
          damage: 169,
          effectiveness: 2,
          isStab: true,
          recoilDamage: 0,
        },
        dmgSunny: {
          damage: 220,
          effectiveness: 2,
        },
      },
    );

    // 捕捉率边界快照：满血普通球下限 clamp(0.06..0.96) vs 残血冰冻高倍球 vs 大师球
    const wildFull = createSpriteInstance('xialulu', 50, { ivs: fixedIvs, rng: () => 0.5 });
    const catchFull = calcCatchChance(wildFull, 1.0, { status: 'none', rng: () => 0.9 });
    assert.deepEqual(catchFull, { chance: 0.06, caught: false, shakes: 1 });

    wildFull.hp = 1;
    const catchLowFrozen = calcCatchChance(wildFull, 2.0, { status: 'freeze', rng: () => 0.05 });
    assert.equal(catchLowFrozen.caught, true);
    assert.equal(catchLowFrozen.shakes, 3);
    assert.ok(catchLowFrozen.chance >= 0.06 && catchLowFrozen.chance <= 0.96);

    const catchMaster = calcCatchChance(wildFull, 999, { rng: () => 0.9999 });
    assert.deepEqual(catchMaster, { chance: 1, caught: true, shakes: 3 });
  });
});
