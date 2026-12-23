/**
 * 反馈单 #114 — 跨界面单宠战力时装加成一致性与精灵背包战力构成说明单元测试
 *
 * 覆盖：
 * 1. 穿戴属性加成时装（如王者金冠披风 +6%~+8%）与未穿戴时装时：
 *    - buildDefeatSummary.partyTotalCp 与 calcTrainerCpBreakdown(save).partyCp / PartyV2 单宠战力和完全一致
 *    - computePetCpBreakdown 恒满足 baseAbilityCp + evCp + crownAndShinyCp + costumeDeltaCp === totalCp
 *    - 雄性性别差（除速度外 5 项 +1）、皇冠品级、异色、护符与时装加成动态拆分精准
 * 2. applyEv / evolveSprite 传入 costumeBonus 时与 calcStats/calcPetCp 一致
 * 3. EvAllocatorV2 / BattleSettlementV2 / postBattleTypes / BattleV2 / MegaEvoV2 / V2MegaEvoHost / App / PartyV2 接线核验
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { COSTUMES_BY_ID } from '../../src/data/world.ts';
import {
  applyEv,
  calcPetCp,
  calcStats,
  calcTrainerCpBreakdown,
  createSpriteInstance,
  evolveSprite,
} from '../../src/engine/core.ts';
import { createFreshSave } from '../../src/engine/save.ts';
import { computePetCpBreakdown } from '../../src/v2/party/petCpBreakdown.ts';
import { buildDefeatSummary, cloneSpriteInstance } from '../../src/v2/postbattle/postBattleTypes.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

describe('Feedback #114 — 跨界面单宠战力时装加成一致性', () => {
  test('buildDefeatSummary 传入 costumeBonus 后与 calcTrainerCpBreakdown.partyCp 完全一致，未穿戴时行为不变', () => {
    const save = createFreshSave(0, '测试训练师', 'M', '绿茵服', 'huoxintu');
    const p1 = createSpriteInstance('huobaotu', 50, {
      gender: 'M',
      isStarter: true,
      crownTarget: 5,
      nature: '固执Ⅱ',
    });
    p1.evs = { hp: 40, atk: 180, def: 10, spatk: 0, spdef: 15, spd: 120 };
    p1.charms = ['charm_atk_1', 'charm_hp_1'];

    const p2 = createSpriteInstance('shuiyuehu', 48, {
      gender: 'F',
      crownTarget: 4,
      nature: '温和',
    });
    p2.evs = { hp: 20, atk: 0, def: 30, spatk: 160, spdef: 20, spd: 80 };

    save.party = [p1, p2];
    const enemy = createSpriteInstance('caojingshou', 55, { gender: 'M', crownTarget: 4 });

    // Wearing king_crown (+8% hp/atk/spatk/spd, +6% def/spdef)
    save.equippedCostumeId = 'king_crown';
    const kingBonus = COSTUMES_BY_ID.king_crown?.bonus;
    assert.ok(kingBonus, 'king_crown costume bonus must exist');

    const withCostume = buildDefeatSummary(enemy, save.party, kingBonus);
    const expectedPartyCp = calcTrainerCpBreakdown(save).partyCp;
    assert.equal(withCostume.partyTotalCp, expectedPartyCp);

    const barePartyCp = save.party.reduce((sum, p) => sum + calcPetCp(p), 0);
    assert.ok(withCostume.partyTotalCp > barePartyCp, 'king_crown must visibly increase partyTotalCp');

    // Without costume (undefined): identical to legacy bare calculation
    save.equippedCostumeId = '';
    const withoutCostume = buildDefeatSummary(enemy, save.party, undefined);
    assert.equal(withoutCostume.partyTotalCp, barePartyCp);
    assert.equal(withoutCostume.partyTotalCp, calcTrainerCpBreakdown(save).partyCp);
  });

  test('computePetCpBreakdown 严格守恒且准确拆出基础能力/努力值/皇冠异色/时装/护符/性别差', () => {
    const malePet = createSpriteInstance('huobaotu', 60, {
      gender: 'M',
      crownTarget: 5,
      nature: '固执Ⅱ',
    });
    malePet.isShiny = true;
    malePet.evs = { hp: 30, atk: 200, def: 20, spatk: 0, spdef: 10, spd: 150 };
    malePet.charms = ['charm_atk_1', 'charm_hp_1'];

    const femalePet = cloneSpriteInstance(malePet);
    femalePet.gender = 'F';

    for (const costumeId of ['', 'starter_cap', 'cute_duck', 'king_crown'] as const) {
      const bonus = costumeId ? COSTUMES_BY_ID[costumeId]?.bonus : undefined;
      for (const pet of [malePet, femalePet]) {
        const bd = computePetCpBreakdown(pet, costumeId || undefined);
        const expectedTotal = calcPetCp(pet, bonus);

        assert.equal(bd.totalCp, expectedTotal, `totalCp mismatch for costume=${costumeId}`);
        assert.equal(
          bd.baseAbilityCp + bd.evCp + bd.crownAndShinyCp + bd.costumeDeltaCp,
          bd.totalCp,
          `additive breakdown sum must equal totalCp (costume=${costumeId}, gender=${pet.gender})`,
        );
        assert.equal(bd.evCp, 410);
        assert.equal(bd.crownCp, 5 * 28);
        assert.equal(bd.shinyCp, 65);
        assert.equal(bd.crownAndShinyCp, 205);
        assert.equal(bd.equippedCharmCount, 2);
        assert.ok(bd.charmDeltaCp > 0, '2 equipped charms must report positive charmDeltaCp');

        if (costumeId) {
          assert.equal(bd.costumeName, COSTUMES_BY_ID[costumeId]?.name);
          assert.ok(bd.costumeDeltaCp > 0, `${costumeId} must yield positive costumeDeltaCp`);
          assert.equal(bd.costumeDeltaCp, calcPetCp(pet, bonus) - calcPetCp(pet, undefined));
        } else {
          assert.equal(bd.costumeName, null);
          assert.equal(bd.costumeDeltaCp, 0);
        }

        if (pet.gender === 'M') {
          assert.equal(bd.isMale, true);
          assert.ok(bd.genderDeltaCp > 0, 'male pet must report positive genderDeltaCp');
          assert.equal(bd.genderDeltaCp, calcPetCp(pet, bonus) - calcPetCp(femalePet, bonus));
        } else {
          assert.equal(bd.isMale, false);
          assert.equal(bd.genderDeltaCp, 0);
        }
      }
    }
  });

  test('穿戴时装时 applyEv / evolveSprite 传入 costumeBonus 后六维与战力与 PartyV2 一致', () => {
    const kingBonus = COSTUMES_BY_ID.king_crown?.bonus;
    assert.ok(kingBonus);

    const pet = createSpriteInstance('huobaotu', 50, {
      gender: 'M',
      isStarter: true,
      crownTarget: 4,
      nature: '固执',
    });
    pet.hp = calcStats(pet, kingBonus).hp;

    const added = applyEv(pet, 'hp', 50, kingBonus);
    assert.equal(added, 50);
    assert.equal(pet.hp, calcStats(pet, kingBonus).hp, 'HP EV allocation with costumeBonus keeps full HP synced');

    const evoRes = evolveSprite(pet, 'yanjingtu', kingBonus);
    assert.equal(evoRes.ok, true);
    assert.deepEqual(evoRes.after, calcStats(pet, kingBonus));
    assert.ok(calcPetCp(pet, kingBonus) > calcPetCp(pet, undefined));
  });

  test('源码接线核验：全部已识别正式服入口均正确透传 costumeBonus 且 PartyV2 挂载战力构成面板', () => {
    const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

    const evSrc = read('src/v2/postbattle/EvAllocatorV2.tsx');
    assert.match(evSrc, /costumeBonus\?:\s*CostumeBonus/);
    assert.match(evSrc, /calcStats\(activePet,\s*costumeBonus\)/);
    assert.match(evSrc, /calcStats\(basePet,\s*costumeBonus\)/);
    assert.match(evSrc, /calcPetCp\(activePet,\s*costumeBonus\)/);
    assert.match(evSrc, /calcPetCp\(basePet,\s*costumeBonus\)/);
    assert.match(evSrc, /applyEv\(cloned,\s*statKey,\s*want,\s*costumeBonus\)/);

    const settleSrc = read('src/v2/postbattle/BattleSettlementV2.tsx');
    assert.match(settleSrc, /calcPetCp\(model\.afterPet,\s*summary\.costumeBonus\)/);

    const typesSrc = read('src/v2/postbattle/postBattleTypes.ts');
    assert.match(typesSrc, /calcPetCp\(p,\s*costumeBonus\)/);

    const battleSrc = read('src/v2/battle/BattleV2.tsx');
    assert.match(battleSrc, /buildDefeatSummary\(\s*enemyFighter\.instance,\s*playerParty,\s*playerCostumeBonus,?\s*\)/);

    const megaSrc = read('src/v2/postbattle/MegaEvoV2.tsx');
    assert.match(megaSrc, /calcPetCp\(inst,\s*resolvedCostumeBonus\)/);
    assert.match(megaSrc, /evolveSprite\(inst,\s*candidate\.toSpeciesId,\s*resolvedCostumeBonus\)/);

    const hostSrc = read('src/components/v2hosts/V2MegaEvoHost.tsx');
    assert.match(hostSrc, /costumeBonus=\{costumeBonus\}/);

    const appSrc = read('src/App.tsx');
    assert.match(appSrc, /<EvAllocatorV2[\s\S]{0,420}costumeBonus=\{activeCostumeBonus\}/);
    assert.match(appSrc, /<V2MegaEvoHost[\s\S]{0,420}costumeBonus=\{activeCostumeBonus\}/);

    const partySrc = read('src/v2/party/PartyV2.tsx');
    assert.match(partySrc, /data-v2-cp-info-toggle="true"/);
    assert.match(partySrc, /data-v2-cp-breakdown="true"/);
  });
});
