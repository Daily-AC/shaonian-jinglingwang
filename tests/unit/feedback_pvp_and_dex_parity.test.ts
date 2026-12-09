/**
 * 《少年精灵王》反馈箱全量修复回归测试 — 玩法 / PVP / 图鉴获取 / 野外刷新 / Canvas 兼容
 * 覆盖 Feedback #14, #15, #18, 遥测 roundRect 报错及举一反三项。
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PVP_MAX_EV_SINGLE,
  PVP_MAX_EV_TOTAL,
  type PvpFairBuildEntry,
} from '../../shared/protocol.ts';
import {
  getLegalSkillPool,
  isLegalDisplaySpecies,
  validateFairBuilds,
  validateRoster,
} from '../../server/pvp/roster.ts';
import {
  applyEv,
  createSpriteInstance,
  MAX_EV_SINGLE,
  MAX_EV_TOTAL,
  shouldAutoHealAfterBattle,
  upgradeIv,
} from '../../src/engine/core.ts';
import {
  getGuaranteedWildSpeciesIds,
  pickRespawnWildSpawn,
  resolveWildSpawnAnchors,
  sampleWeightedWildSpawns,
} from '../../src/engine/wildSpawns.ts';
import { ALL_SPECIES, SPECIES, STARTER_IDS } from '../../src/data/sprites.ts';
import { V3_ROUTE_ENCOUNTER_POOLS } from '../../src/data/spritesV3Imported.ts';
import { ALL_MAPS, BREEDING_RECIPES, ITEMS, MAPS, QUWAN_TIMES_ISSUES } from '../../src/data/world.ts';
import {
  clampCasualPartyForPvp,
  countCasualEvOverflowPets,
  createDefaultFairTeam,
} from '../../src/features/pvp/pvpClient.ts';
import { getClientLegalSkillPool } from '../../src/features/pvp/pvpCopy.ts';
import { roundedRectPath, type CanvasPath2DLike } from '../../src/utils/canvasHelpers.ts';

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('Feedback #15 — PVP 努力值 255 统一与全规则一致性', () => {
  test('PVP_MAX_EV_SINGLE 与 core.ts MAX_EV_SINGLE 严格统一为 255 / 510', () => {
    assert.equal(PVP_MAX_EV_SINGLE, 255);
    assert.equal(MAX_EV_SINGLE, 255);
    assert.equal(PVP_MAX_EV_TOTAL, 510);
    assert.equal(MAX_EV_TOTAL, 510);
  });

  test('自由友谊赛允许满 255 单项努力值（如 体力255 + 攻击255），拦截 256 与总和 > 510', () => {
    const pet1 = createSpriteInstance('huobaotu', 100);
    pet1.evs = { hp: 255, atk: 255, def: 0, spatk: 0, spdef: 0, spd: 0 };
    const pet2 = createSpriteInstance('feifeitouling', 100);
    pet2.evs = { hp: 255, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 255 };

    const okRes = validateRoster([pet1, pet2], 'casual_free');
    assert.equal(okRes.ok, true, `预期 255/255 自由友谊赛通过，实际失败: ${JSON.stringify(okRes)}`);
    if (okRes.ok) {
      assert.equal(okRes.normalizedParty[0]?.evs.hp, 255);
      assert.equal(okRes.normalizedParty[1]?.evs.hp, 255);
    }

    assert.equal(countCasualEvOverflowPets([pet1, pet2]), 0);
    const clamped = clampCasualPartyForPvp([pet1, pet2]);
    assert.equal(clamped[0]?.evs.hp, 255);
    assert.equal(clamped[0]?.evs.atk, 255);

    const badSingle = createSpriteInstance('huobaotu', 100);
    badSingle.evs = { hp: 256, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };
    const resSingle = validateRoster([badSingle], 'casual_free');
    assert.equal(resSingle.ok, false);
    if (!resSingle.ok) {
      assert.ok(
        resSingle.errors.some((e) => e.code === 'EV_OUT_OF_RANGE' && e.message.includes('0~255')),
      );
    }

    const badTotal = createSpriteInstance('huobaotu', 100);
    badTotal.evs = { hp: 255, atk: 255, def: 1, spatk: 0, spdef: 0, spd: 0 };
    const resTotal = validateRoster([badTotal], 'casual_free');
    assert.equal(resTotal.ok, false);
    if (!resTotal.ok) {
      assert.ok(resTotal.errors.some((e) => e.code === 'EV_TOTAL_EXCEEDED'));
    }

    const badFloat = createSpriteInstance('huobaotu', 100);
    badFloat.evs = { hp: 254.5, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };
    const resFloat = validateRoster([badFloat], 'casual_free');
    assert.equal(resFloat.ok, false);
  });

  test('公平排位赛默认配队与 255/255/0 配点通过校验，256 被拒绝', () => {
    const defaults = createDefaultFairTeam();
    const defRes = validateFairBuilds(defaults);
    assert.equal(defRes.ok, true);

    const entry: PvpFairBuildEntry = {
      ...defaults[0],
      evs: { hp: 255, atk: 255, def: 0, spatk: 0, spdef: 0, spd: 0 },
    };
    const res255 = validateFairBuilds([entry]);
    assert.equal(res255.ok, true);

    const badEntry: PvpFairBuildEntry = {
      ...defaults[0],
      evs: { hp: 256, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 },
    };
    const res256 = validateFairBuilds([badEntry]);
    assert.equal(res256.ok, false);
  });

  test('core.ts applyEv 与 upgradeIv 防御性截断小数，杜绝非整数污染存档', () => {
    const pet = createSpriteInstance('youyalu', 50);
    pet.evs = { hp: 0, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };
    applyEv(pet, 'hp', 12.9);
    assert.equal(Number.isInteger(pet.evs.hp), true);
    assert.equal(pet.evs.hp, 12);

    pet.ivs = { hp: 10, atk: 10, def: 10, spatk: 10, spdef: 10, spd: 10 };
    upgradeIv(pet, 'hp', 3.8);
    assert.equal(pet.ivs.hp, 13);
    for (const v of Object.values(pet.ivs)) {
      assert.equal(Number.isInteger(v), true);
    }
  });

  test('客户端与服务端 166 只精灵合法技能池在 Lv.1 / Lv.100 100% 一致', () => {
    for (const sp of ALL_SPECIES) {
      for (const lv of [1, 100]) {
        const srv = new Set(getLegalSkillPool(sp.id, lv));
        const cli = new Set(getClientLegalSkillPool(sp.id, lv));
        assert.deepEqual(cli, srv, `${sp.id} Lv.${lv} 客户端/服务端合法技能池不一致`);
        assert.ok(srv.size >= 1, `${sp.id} Lv.${lv} 至少应有 1 个合法技能`);
      }
    }
  });
});

describe('Feedback #18 — 扇贝镇狒狒头领、全图野外权重刷新与 166 只精灵可达性', () => {
  test('扇贝镇每次进图必刷狒狒头领，且 30 次随机种子下野生精灵与诊所、GO 剧情区、彼此零重叠', () => {
    const shanbei = MAPS.shanbei;
    assert.ok(shanbei.wildSpawns.some((s) => s.speciesId === 'feifeitouling'));
    const guaranteed = getGuaranteedWildSpeciesIds('shanbei');
    assert.deepEqual(guaranteed, ['feifeitouling']);

    const healEgg = shanbei.easterEggs?.find((e) => e.id === 'egg_sb_heal_machine');
    assert.ok(healEgg, '扇贝镇应存在精灵治疗仪热点');
    const shanbeiFellow = { x: 642, y: 422 };

    for (let seed = 1; seed <= 30; seed += 1) {
      const rng = mulberry32(20261209 + seed * 97);
      const picked = sampleWeightedWildSpawns(
        shanbei.wildSpawns,
        shanbei.maxVisibleWild,
        rng,
        guaranteed,
      );
      assert.equal(picked[0]?.speciesId, 'feifeitouling', `seed=${seed} 扇贝镇首格应必刷狒狒头领`);
      const placed = resolveWildSpawnAnchors(shanbei, picked, shanbeiFellow);
      assert.equal(placed.length, shanbei.maxVisibleWild);

      for (const p of placed) {
        // Must clear clinic heal_machine label
        const dxHeal = p.x - (healEgg.x + healEgg.w / 2);
        const dyHeal = p.y - (healEgg.y + healEgg.h / 2 + 12);
        assert.ok(
          Math.hypot(dxHeal / 80, dyHeal / 70) >= 1,
          `seed=${seed} ${p.speciesId} (${p.x},${p.y}) 压挡精灵治疗仪热点`,
        );
        // Must clear bottom-right GO 剧情 HUD
        assert.equal(
          p.x > 775 && p.y > 395,
          false,
          `seed=${seed} ${p.speciesId} (${p.x},${p.y}) 落入右下 GO 剧情 HUD 遮挡区`,
        );
      }
      // Pairwise spacing: never stack head onto upper Lv.X nameplate
      for (let i = 0; i < placed.length; i += 1) {
        for (let j = i + 1; j < placed.length; j += 1) {
          const a = placed[i];
          const b = placed[j];
          assert.equal(
            Math.abs(a.x - b.x) < 88 && Math.abs(a.y - b.y) < 72,
            false,
            `seed=${seed} ${a.speciesId}(${a.x},${a.y}) 与 ${b.speciesId}(${b.x},${b.y}) 名牌重叠`,
          );
        }
      }
    }
  });

  test('sampleWeightedWildSpawns：11 号公路首格必出棉棉球，且全 10 张野外地图所有物种均可刷出', () => {
    const rng = mulberry32(1337);
    const r11 = MAPS.route11;
    for (let trial = 0; trial < 20; trial += 1) {
      const picked = sampleWeightedWildSpawns(r11.wildSpawns, r11.maxVisibleWild, rng, ['mianmianqiu']);
      assert.equal(picked[0]?.speciesId, 'mianmianqiu');
      assert.equal(new Set(picked.map((p) => p.speciesId)).size, picked.length);
    }

    for (const map of ALL_MAPS) {
      if (!map.wildSpawns.length || map.maxVisibleWild <= 0) continue;
      const seen = new Set<string>();
      for (let trial = 0; trial < 240; trial += 1) {
        const drawn = sampleWeightedWildSpawns(
          map.wildSpawns,
          map.maxVisibleWild,
          rng,
          map.id === 'route11' ? ['mianmianqiu'] : undefined,
        );
        for (const d of drawn) seen.add(d.speciesId);
      }
      for (const s of map.wildSpawns) {
        assert.ok(
          seen.has(s.speciesId),
          `地图 ${map.id} 的野生精灵 ${s.speciesId} 在 240 次权重抽样中从未出现`,
        );
      }
    }
  });

  test('pickRespawnWildSpawn 优先补刷当前场上未显示的物种', () => {
    const rng = mulberry32(42);
    const shenshou = MAPS.shenshou;
    const visible = new Set(['yadi', 'yaqi', 'yifulin']);
    const next = pickRespawnWildSpawn(shenshou.wildSpawns, visible, 'yadi', rng);
    assert.ok(next !== null);
    assert.equal(visible.has(next.speciesId), false);
  });

  test('全部 166 只精灵的 evolvesTo / megaTo 进化链 baseStageId 100% 一致，且 PVP 展示形态校验通过', () => {
    for (const sp of ALL_SPECIES) {
      if (sp.evolvesTo) {
        const target = SPECIES[sp.evolvesTo];
        assert.ok(target, `${sp.id}.evolvesTo=${sp.evolvesTo} 不存在`);
        assert.equal(
          target.baseStageId,
          sp.baseStageId,
          `进化链 baseStageId 断裂: ${sp.id}(${sp.baseStageId}) -> ${target.id}(${target.baseStageId})`,
        );
        assert.equal(isLegalDisplaySpecies(target.id, sp.baseStageId), true);
      }
      if (sp.megaTo) {
        const mega = SPECIES[sp.megaTo];
        assert.ok(mega, `${sp.id}.megaTo=${sp.megaTo} 不存在`);
        assert.equal(
          isLegalDisplaySpecies(mega.id, sp.baseStageId),
          true,
          `超进化展示形态校验失败: ${sp.id}(${sp.baseStageId}) -> ${mega.id}(${mega.baseStageId})`,
        );
      }
    }
  });

  test('召唤阵池无重复物种、mega_core 文案包含磁力巨蟹、全部 166 只精灵均可真实获得', () => {
    const summonSeen = new Set<string>();
    for (const key of ['manor_summon_lv1', 'manor_summon_lv2', 'manor_summon_lv3', 'manor_summon_lv4']) {
      for (const id of V3_ROUTE_ENCOUNTER_POOLS[key] ?? []) {
        assert.equal(summonSeen.has(id), false, `召唤阵池存在重复物种: ${id} (${key})`);
        summonSeen.add(id);
      }
    }

    assert.ok(ITEMS.mega_core.description.includes('磁力巨蟹'));

    // Reachability check across ALL live acquisition sources:
    const reachable = new Set<string>([...STARTER_IDS]);
    for (const map of ALL_MAPS) {
      for (const ws of map.wildSpawns) reachable.add(ws.speciesId);
      for (const ds of map.displaySprites ?? []) reachable.add(ds.speciesId);
    }
    for (const key of [
      'manor_summon_lv1',
      'manor_summon_lv2',
      'manor_summon_lv3',
      'manor_summon_lv4',
      'manor_summon_legend',
    ]) {
      for (const id of V3_ROUTE_ENCOUNTER_POOLS[key] ?? []) reachable.add(id);
    }
    for (const issue of QUWAN_TIMES_ISSUES) {
      reachable.add(issue.featuredSpeciesId);
    }
    for (const recipe of BREEDING_RECIPES) {
      reachable.add(recipe.resultSpeciesId);
    }
    // Silver/Gold egg pools (matching core.ts silverPool & goldPool rules):
    for (const sp of ALL_SPECIES) {
      if (!sp.isMega && (sp.starTier.metal === 'silver' || sp.starTier.metal === 'gold')) {
        reachable.add(sp.id);
      }
    }
    // Propagate evolution & mega-evolution closure:
    let changed = true;
    while (changed) {
      changed = false;
      for (const sp of ALL_SPECIES) {
        if (!reachable.has(sp.id)) continue;
        if (sp.evolvesTo && !reachable.has(sp.evolvesTo)) {
          reachable.add(sp.evolvesTo);
          changed = true;
        }
        if (sp.megaTo && !reachable.has(sp.megaTo)) {
          reachable.add(sp.megaTo);
          changed = true;
        }
      }
    }

    const unreachable = ALL_SPECIES.filter((sp) => !reachable.has(sp.id)).map((sp) => sp.id);
    assert.deepEqual(unreachable, [], `存在玩家无法通过任何游戏途径获得的精灵: ${unreachable.join(', ')}`);
  });
});

describe('Feedback #14 — 战后自动回复开关策略与遥测 roundRect 兼容', () => {
  test('shouldAutoHealAfterBattle 覆盖战败/小武教学、开关开启/关闭与耐力挑战豁免', () => {
    assert.equal(shouldAutoHealAfterBattle({ enabled: false, outcome: 'lose' }), true);
    assert.equal(
      shouldAutoHealAfterBattle({ enabled: false, outcome: 'win', tutorialMode: 'xiaowu' }),
      true,
    );
    assert.equal(shouldAutoHealAfterBattle({ enabled: false, outcome: 'win' }), false);
    assert.equal(shouldAutoHealAfterBattle({ enabled: true, outcome: 'win' }), true);
    assert.equal(shouldAutoHealAfterBattle({ enabled: true, outcome: 'caught' }), true);
    assert.equal(shouldAutoHealAfterBattle({ enabled: true, outcome: 'escape' }), true);
    // Endurance gauntlet modes keep classic HP persistence rules:
    assert.equal(
      shouldAutoHealAfterBattle({ enabled: true, outcome: 'win', centerSubMode: 'tower' }),
      false,
    );
    assert.equal(
      shouldAutoHealAfterBattle({ enabled: true, outcome: 'win', centerSubMode: 'king' }),
      false,
    );
    assert.equal(
      shouldAutoHealAfterBattle({ enabled: true, outcome: 'win', centerSubMode: 'tianji' }),
      false,
    );
  });

  test('roundedRectPath 在无 ctx.roundRect 的老旧 Safari/WebView 上零异常绘制闭合路径', () => {
    const ops: string[] = [];
    const mockCtx: CanvasPath2DLike = {
      moveTo(x, y) {
        ops.push(`M ${x},${y}`);
      },
      lineTo(x, y) {
        ops.push(`L ${x},${y}`);
      },
      quadraticCurveTo(cpx, cpy, x, y) {
        ops.push(`Q ${cpx},${cpy} ${x},${y}`);
      },
      closePath() {
        ops.push('Z');
      },
    };

    roundedRectPath(mockCtx, 10, 20, 100, 40, 10);
    assert.equal(ops[0], 'M 20,20');
    assert.equal(ops[ops.length - 1], 'Z');
    assert.equal(ops.filter((o) => o.startsWith('Q ')).length, 4);

    // Oversized radius clamps safely to min(w,h)/2; negative dimensions normalize cleanly:
    ops.length = 0;
    roundedRectPath(mockCtx, 50, 50, -40, -20, [99, 0, 5, 10]);
    assert.equal(ops[0], 'M 20,30');
    assert.equal(ops[ops.length - 1], 'Z');
  });
});
