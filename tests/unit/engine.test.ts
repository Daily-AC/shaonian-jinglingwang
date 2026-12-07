/**
 * 《少年精灵王》L1 密封单元测试：
 * 1. 完整迁移 scripts/test-engine.ts 的 30 组核心引擎与数据完整性断言至 node:test。
 * 2. 补充 save.ts（calcHonorVipLevel / ensureV3State / exportSaveJson / importSaveJson / 3槽存取 / createFreshSave）四象限单元测试。
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ALL_TYPES,
  CORE_TYPES_16,
  getBestCounterTypes,
  getTypeEffectiveness,
  IMMUNE_PAIRS_16,
  isImmuneToStatus,
  STATUS_META,
  TYPE_MATRIX,
  TYPE_META,
  WEATHER_META,
} from '../../src/data/typeChart.ts';
import { ALL_SKILLS, getSkill, SKILLS } from '../../src/data/skills.ts';
import {
  ALL_SPECIES,
  COUNTER_STARTER,
  getHurtSpriteAssetPath,
  getSpriteAssetPath,
  HURT_SPRITE_IDS,
  SPECIES,
  STARTER_IDS,
} from '../../src/data/sprites.ts';
import { FULL_DEX_ARCHIVE, FULL_DEX_TOTAL } from '../../src/data/fullDexArchive.ts';
import {
  ADVANCED_NATURES_T3,
  ALL_GYMS,
  ALL_ITEMS,
  ALL_MAPS,
  BASIC_NATURES_12,
  BREEDING_RECIPES,
  CHARMS,
  COMBO_BONUSES,
  COSTUMES,
  DAILY_ACTIVITY_CHESTS,
  DAILY_ACTIVITY_TASKS,
  FEATURE_UNLOCK_META,
  GYMS,
  GYMS_24_ARCHIVE,
  HONOR_VIP_TIERS,
  ITEMS,
  MAIN_QUESTS,
  MAPS,
  MUSEUM_ARCHIVE,
  NATURES,
  PLAYER_GOALS,
  QUIZ_QUESTIONS,
  QUWAN_TIMES_ISSUES,
  SERVERS,
  TUTORIAL_STEPS,
  ZODIAC_SIGNS,
} from '../../src/data/world.ts';
import {
  addExp,
  addSummonCircleExp,
  applyEv,
  BENCH_EXP_SHARE_RATIO,
  calcBattleExpReward,
  calcBenchExpShare,
  calcCatchChance,
  calcCrownGrade,
  calcDamage,
  calcPearlReward,
  calcPetCp,
  calcStats,
  calcTrainerCp,
  calcTrainerCpBreakdown,
  canMoveToStorage,
  canUseItemOnPet,
  checkPreActionStatus,
  createDefaultStages,
  createSpriteInstance,
  EV_STAT_DIVISOR,
  evaluateGymRank,
  evaluateLegendRank,
  evolveSprite,
  expForLevel,
  getHuntCostPearls,
  getStarterCounter,
  getTotalEvs,
  healSprite,
  HUNT_TEMP_BOX_CAP,
  isMaxIvs,
  MAX_EV_SINGLE,
  MAX_EV_TOTAL,
  pickAiSkill,
  resetEvsToPool,
  resolveTurnOrder,
  resolveTurnOrderByTurn,
  rollDailySummonOffer,
  rollHunt3Tier,
  SUMMON_EXPAND_COST_PEARLS,
  SUMMON_EXPAND_EXP_GAIN,
  summonCircleExpCap,
  toggleDisplayStage,
  useLevelUpDish,
  useQualityCapsule,
} from '../../src/engine/core.ts';
import {
  advanceVirtualDay,
  calcHonorVipLevel,
  createDemoMemorySave,
  createFreshSave,
  deleteSlot,
  ensureV3State,
  exportSaveJson,
  getVirtualDayKey,
  grantHonorPoints,
  importSaveJson,
  loadSaveStore,
  migrateSave,
  recordDailyTask,
  refreshDailyIfNeeded,
  saveSlot,
} from '../../src/engine/save.ts';
import { audio, ORIGINAL_BGM_URLS } from '../../src/engine/audio.ts';
import type { ElementType, NpcKey, SaveSlot, SkillDef, Stats, SummonCircleState } from '../../src/data/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '../..');

describe('《少年精灵王》引擎与数据完整性 30 组核心断言', () => {
  // 1. 16×16 实证矩阵逐格校验（对照 research/sprites-raw.json）
  test('1. 16×16 属性矩阵与 research/sprites-raw.json 256/256 逐格一致', () => {
    const raw = JSON.parse(
      fs.readFileSync(path.join(projectRoot, 'research/sprites-raw.json'), 'utf-8'),
    ) as {
      type_system: { matrix_16x16: Record<string, Record<string, number>> };
    };
    const src = raw.type_system.matrix_16x16;
    let zeroCount = 0;
    for (const a of CORE_TYPES_16) {
      for (const d of CORE_TYPES_16) {
        assert.equal(TYPE_MATRIX[a][d], src[a]?.[d], `矩阵不匹配: ${a} -> ${d}`);
        if (TYPE_MATRIX[a][d] === 0) zeroCount += 1;
      }
    }
    assert.equal(zeroCount, 7, '16×16 矩阵应恰好有 7 对无效关系');
    assert.equal(TYPE_MATRIX['草']['虫'], 0.5, '校正项：草 → 虫 必须为 0.5');
    for (const t of ALL_TYPES) {
      assert.ok(TYPE_META[t], `缺少 TYPE_META: ${t}`);
    }
  });

  // 2. 全部 7 对无效攻击固定造成 1 点伤害（非 0！）
  test('2. 全部 7 对攻击无效组合在伤害公式中严格固定返回 1 点伤害', () => {
    assert.equal(IMMUNE_PAIRS_16.length, 7);
    const typeToSpecies: Record<string, string> = {
      鬼: 'diaodenggui',
      钢: 'jiqiaomoling',
      飞: 'xialulu',
      普: 'feifeiwang',
      地: 'tisitan',
      恶: 'baersa',
    };
    for (const [atkType, defType] of IMMUNE_PAIRS_16) {
      const eff = getTypeEffectiveness(atkType, [defType]);
      assert.equal(eff.mult, 0, `${atkType}→${defType} 倍率应为 0`);
      assert.equal(eff.immune, true, `${atkType}→${defType} immune 应为 true`);
      assert.equal(eff.tag, 'immune');

      const defSpecies = typeToSpecies[defType];
      assert.ok(defSpecies, `缺少测试物种映射: ${defType}`);
      const attacker = createSpriteInstance('huobaotu', 100, { isShiny: true });
      const defender = createSpriteInstance(defSpecies, 5, { crownTarget: 1 });
      const fakeStrongSkill: SkillDef = {
        id: `test_${atkType}`,
        name: `测试${atkType}大招`,
        type: atkType,
        category: '物理',
        power: 150,
        accuracy: 100,
        pp: 5,
        description: '',
        vfx: 'impact',
      };
      const res = calcDamage(
        attacker,
        defender,
        fakeStrongSkill,
        'clear',
        createDefaultStages(),
        createDefaultStages(),
        () => 0.99,
      );
      assert.equal(res.immune, true, `${atkType}→${defType} res.immune`);
      assert.equal(res.damage, 1, `${atkType}→${defType} 伤害必须固定为 1（而非 ${res.damage}）`);
    }

    const groundAttacker = createSpriteInstance('tisitan', 80);
    const yifulin = createSpriteInstance('yifulin', 40); // ['毒', '飞']
    const eqRes = calcDamage(
      groundAttacker,
      yifulin,
      getSkill('dizhen'),
      'sand',
      createDefaultStages(),
      createDefaultStages(),
      () => 0.5,
    );
    assert.equal(eqRes.immune, true);
    assert.equal(eqRes.damage, 1, '地 → 毒/飞 双属性必须固定 1 伤');
  });

  // 3. 双属性 4× / 0.25×
  test('3. 双属性克制倍率 4× 与 0.25× 计算准确', () => {
    const iceVsGrassFly = getTypeEffectiveness('冰', ['草', '飞']);
    assert.equal(iceVsGrassFly.mult, 4);
    assert.equal(iceVsGrassFly.tag, 'strong');

    const fireVsWaterDragon = getTypeEffectiveness('火', ['水', '龙']);
    assert.equal(fireVsWaterDragon.mult, 0.25);
    assert.equal(fireVsWaterDragon.tag, 'weak');

    const fightVsDarkDragon = getTypeEffectiveness('斗', ['恶', '龙']);
    assert.equal(fightVsDarkDragon.mult, 2);

    const psyVsDarkDragon = getTypeEffectiveness('超', ['恶', '龙']);
    assert.equal(psyVsDarkDragon.mult, 0);
    assert.equal(psyVsDarkDragon.immune, true);
  });

  // 4. 天生状态免疫
  test('4. 天生异常状态免疫（火免烧、草免寄生、毒/钢免毒、冰免冻、鬼火免入魔）', () => {
    assert.equal(isImmuneToStatus(['火'], 'burn'), true);
    assert.equal(isImmuneToStatus(['水'], 'burn'), false);
    assert.equal(isImmuneToStatus(['草'], 'leech'), true);
    assert.equal(isImmuneToStatus(['草', '飞'], 'leech'), true);
    assert.equal(isImmuneToStatus(['毒'], 'poison'), true);
    assert.equal(isImmuneToStatus(['钢'], 'poison'), true);
    assert.equal(isImmuneToStatus(['毒', '飞'], 'poison'), true);
    assert.equal(isImmuneToStatus(['冰'], 'freeze'), true);
    assert.equal(isImmuneToStatus(['水', '冰'], 'freeze'), true);
    assert.equal(isImmuneToStatus(['鬼', '火'], 'burn'), true);
    assert.equal(isImmuneToStatus(['鬼', '火'], 'mad'), true);
    assert.equal(isImmuneToStatus(['鬼'], 'mad'), false, '单鬼系不免疫入魔，仅鬼·火免疫');
    assert.equal(isImmuneToStatus(['火'], 'mad'), false);
  });

  // 5. 同速交替先手
  test('5. 同速交替先手（非纯随机）与先制度优先', () => {
    let toggle = false;
    const seq: Array<'A' | 'B'> = [];
    for (let i = 0; i < 4; i++) {
      const r = resolveTurnOrder(100, 0, 100, 0, toggle);
      assert.equal(r.wasTie, true);
      seq.push(r.first);
      toggle = r.nextTieToggle;
    }
    assert.deepEqual(seq, ['A', 'B', 'A', 'B']);

    const prioRes = resolveTurnOrder(40, 1, 220, 0, true);
    assert.equal(prioRes.first, 'A');
    assert.equal(prioRes.wasTie, false);
    assert.equal(prioRes.nextTieToggle, true);

    const spdRes = resolveTurnOrder(80, 0, 120, 0, false);
    assert.equal(spdRes.first, 'B');
  });

  // 6. 雄性除速度外 5 项 +1 原版细节 & 12 初级性格不含速度
  test('6. 雄性除速度外 5 项能力严格 +1，12 种初级性格不含速度修正', () => {
    const fixedIvs: Stats = { hp: 20, atk: 20, def: 20, spatk: 20, spdef: 20, spd: 20 };
    const male = createSpriteInstance('huobaotu', 50, { gender: 'M', nature: '平常', ivs: fixedIvs });
    const female = createSpriteInstance('huobaotu', 50, { gender: 'F', nature: '平常', ivs: fixedIvs });
    const ms = calcStats(male);
    const fs = calcStats(female);
    assert.equal(ms.hp - fs.hp, 1);
    assert.equal(ms.atk - fs.atk, 1);
    assert.equal(ms.def - fs.def, 1);
    assert.equal(ms.spatk - fs.spatk, 1);
    assert.equal(ms.spdef - fs.spdef, 1);
    assert.equal(ms.spd - fs.spd, 0, '速度项男女相等！');

    assert.equal(BASIC_NATURES_12.length, 12);
    for (const n of BASIC_NATURES_12) {
      assert.notEqual(n.plus, 'spd', `初级性格 ${n.name} 不应加速度`);
      assert.notEqual(n.minus, 'spd', `初级性格 ${n.name} 不应减速度`);
    }
    const cautious = NATURES['谨慎'];
    assert.ok(cautious);
    assert.equal(cautious.plus, 'spatk');
    assert.equal(cautious.minus, 'atk');

    const fresh = createSpriteInstance('xiaoshun', 5);
    assert.equal(fresh.nature, '平常', '新入手精灵默认性格应为 平常');
  });

  // 7. 特色技能机制
  test('7. 原版特色技能与状态连携伤害验证', () => {
    const bear = createSpriteInstance('liebowang', 45, { nature: '平常' });
    const rabbit = createSpriteInstance('huobaotu', 45, { nature: '平常' });

    const counterVsStatus = calcDamage(
      bear, rabbit, getSkill('fuchou_yizhi'), 'clear',
      createDefaultStages(), createDefaultStages(),
      { lastTakenDamage: 0, lastTakenCategory: '变化' },
    );
    assert.equal(counterVsStatus.damage, 1);

    const counterVsHit = calcDamage(
      bear, rabbit, getSkill('fuchou_yizhi'), 'clear',
      createDefaultStages(), createDefaultStages(),
      { lastTakenDamage: 87, lastTakenCategory: '物理' },
    );
    assert.equal(counterVsHit.damage, 174);

    const hamVsSpec = calcDamage(
      bear, rabbit, getSkill('hanmolabi'), 'clear',
      createDefaultStages(), createDefaultStages(),
      { lastTakenDamage: 80, lastTakenCategory: '特殊' },
    );
    assert.equal(hamVsSpec.damage, 1);
    const hamVsPhys = calcDamage(
      bear, rabbit, getSkill('hanmolabi'), 'clear',
      createDefaultStages(), createDefaultStages(),
      { lastTakenDamage: 80, lastTakenCategory: '物理' },
    );
    assert.equal(hamVsPhys.damage, 160);

    rabbit.hp = 150;
    const deer = createSpriteInstance('huaguanlu', 45);
    const zhicai = calcDamage(
      deer, rabbit, getSkill('zhicai'), 'clear',
      createDefaultStages(), createDefaultStages(),
    );
    assert.equal(zhicai.damage, 75);

    const tisi = createSpriteInstance('tisitan', 80);
    const weak = createSpriteInstance('xiaoshun', 5);
    weak.hp = 20;
    const shuzui = calcDamage(
      tisi, weak, getSkill('shuzui_zhijing'), 'sand',
      createDefaultStages(), createDefaultStages(),
      { forceNoCrit: true, rng: () => 0.5 },
    );
    assert.equal(shuzui.damage, 19, '赎罪之境必须至少留 1 点 HP');

    const zhake = createSpriteInstance('zhake', 45);
    const normalHit = calcDamage(
      zhake, bear, getSkill('xinghong_baofu'), 'clear',
      createDefaultStages(), createDefaultStages(),
      { forceNoCrit: true, rng: () => 0.5, defenderStatus: 'none' },
    );
    const bruiseHit = calcDamage(
      zhake, bear, getSkill('xinghong_baofu'), 'clear',
      createDefaultStages(), createDefaultStages(),
      { forceNoCrit: true, rng: () => 0.5, defenderStatus: 'bruise' },
    );
    assert.equal(bruiseHit.statusBonusTriggered, 'bruise');
    assert.ok(bruiseHit.damage > normalHit.damage * 1.85, '瘀伤连携应接近 2 倍伤');
    assert.ok(bruiseHit.drainHeal > 0, '腥红报复触发瘀伤连携应附带吸血');

    const cleanPhys = calcDamage(
      rabbit, bear, getSkill('lieyan_chongfeng'), 'clear',
      createDefaultStages(), createDefaultStages(),
      { forceNoCrit: true, rng: () => 0.5, attackerStatus: 'none' },
    );
    const burnPhys = calcDamage(
      rabbit, bear, getSkill('lieyan_chongfeng'), 'clear',
      createDefaultStages(), createDefaultStages(),
      { forceNoCrit: true, rng: () => 0.5, attackerStatus: 'burn' },
    );
    assert.ok(burnPhys.damage < cleanPhys.damage * 0.6, '烧伤应使物理伤害大幅减半');

    const shielded = calcDamage(
      rabbit, bear, getSkill('lieyan_chongfeng'), 'clear',
      createDefaultStages(), createDefaultStages(),
      { forceNoCrit: true, rng: () => 0.5, defenderShieldReduce: 0.5 },
    );
    assert.equal(shielded.shieldBlocked, true);
    assert.ok(shielded.damage <= Math.ceil(cleanPhys.damage * 0.51));
  });

  // 8. 主宠禁入仓库
  test('8. 主宠 (isStarter) 不可放回仓库，且随身至少保留 1 只精灵', () => {
    const starter = createSpriteInstance('huoxintu', 10, { isStarter: true });
    const wild = createSpriteInstance('xiaoshun', 8);
    assert.equal(canMoveToStorage(starter, [starter, wild]).ok, false);
    assert.equal(canMoveToStorage(wild, [wild]).ok, false);
    assert.equal(canMoveToStorage(wild, [starter, wild]).ok, true);
  });

  // 9. 皇冠品阶与 5 品异色 & 品质胶囊
  test('9. 品阶皇冠区间 (0~5→1, 6~10→2, 11~19→3, 20~25→4, 26~31→5) 与品质胶囊 4→5 异色觉醒', () => {
    const mk = (v: number): Stats => ({ hp: v, atk: v, def: v, spatk: v, spdef: v, spd: v });
    assert.equal(calcCrownGrade(mk(0)), 1);
    assert.equal(calcCrownGrade(mk(5)), 1);
    assert.equal(calcCrownGrade(mk(6)), 2);
    assert.equal(calcCrownGrade(mk(10)), 2);
    assert.equal(calcCrownGrade(mk(11)), 3);
    assert.equal(calcCrownGrade(mk(19)), 3);
    assert.equal(calcCrownGrade(mk(20)), 4);
    assert.equal(calcCrownGrade(mk(25)), 4);
    assert.equal(calcCrownGrade(mk(26)), 5);
    assert.equal(calcCrownGrade(mk(31)), 5);
    assert.equal(isMaxIvs(mk(31)), true);
    assert.equal(isMaxIvs({ ...mk(31), spd: 30 }), false);

    const shiny = createSpriteInstance('kelebing', 30, { isShiny: true });
    assert.equal(shiny.crownGrade, 5);
    assert.equal(shiny.isShiny, true);
    assert.ok(Object.values(shiny.ivs).every((v) => v >= 26 && v <= 31));

    const tier4 = createSpriteInstance('huobaotu', 40, { ivs: mk(23), isShiny: false });
    assert.equal(tier4.crownGrade, 4);
    assert.equal(tier4.isShiny, false);
    const up = useQualityCapsule(tier4);
    assert.equal(up.ok, true);
    assert.equal(up.newCrown, 5);
    assert.equal(up.unlockedShiny, true);
    assert.equal(tier4.isShiny, true);

    applyEv(tier4, 'atk', 300);
    applyEv(tier4, 'hp', 300);
    applyEv(tier4, 'spd', 100);
    assert.equal(tier4.evs.atk, 255);
    assert.equal(tier4.evs.hp, 255);
    assert.equal(tier4.evs.spd, 0);
    assert.equal(getTotalEvs(tier4.evs), 510);
  });

  // 10. 升级成长差值 & 进化 & 幼体外观切换
  test('10. 升级成长差值精确等于 after - before，进化与幼体形态切换正常', () => {
    const s = createSpriteInstance('youyalu', 14, { isStarter: true });
    const needed = expForLevel(14) + expForLevel(15) + 10;
    const gain = addExp(s, needed);
    assert.ok(gain);
    assert.equal(gain.fromLevel, 14);
    assert.equal(gain.toLevel, 16);
    assert.equal(gain.canEvolveTo, 'nenyelu');
    for (const k of ['hp', 'atk', 'def', 'spatk', 'spdef', 'spd'] as const) {
      assert.equal(gain.delta[k], gain.after[k] - gain.before[k]);
      assert.ok(gain.delta[k] > 0);
    }
    const evo = evolveSprite(s);
    assert.equal(evo.ok, true);
    assert.equal(s.speciesId, 'nenyelu');
    assert.equal(s.isStarter, true, '进化后主宠锁定必须保留');

    const disp1 = toggleDisplayStage(s);
    assert.equal(disp1, 'youyalu');
    assert.equal(s.displaySpeciesId, 'youyalu');
    const disp2 = toggleDisplayStage(s);
    assert.equal(disp2, 'nenyelu');
    assert.equal(s.displaySpeciesId, undefined);
  });

  // 11. 克制副主宠映射
  test('11. 第 2 章第 7 节克制副主宠映射严格还原（草→火、火→水、水→草）', () => {
    assert.deepEqual(STARTER_IDS, ['youyalu', 'huoxintu', 'boboxiong']);
    assert.equal(getStarterCounter('youyalu'), 'huoxintu');
    assert.equal(getStarterCounter('huoxintu'), 'boboxiong');
    assert.equal(getStarterCounter('boboxiong'), 'youyalu');
    assert.equal(COUNTER_STARTER.huoxintu, 'boboxiong');
  });

  // 12. 捕捉率 & AI 选招
  test('12. 大师球必中、压血+异常提升捕捉率、AI 避开免疫攻击', () => {
    const target = createSpriteInstance('xialulu', 50);
    const full = calcCatchChance(target, 1.0, { status: 'none', rng: () => 0.99 });
    target.hp = 5;
    const lowFrozen = calcCatchChance(target, 1.6, { status: 'freeze', rng: () => 0.99 });
    assert.ok(lowFrozen.chance > full.chance * 2);

    const master = calcCatchChance(target, 999, { rng: () => 0.9999 });
    assert.equal(master.caught, true);
    assert.equal(master.chance, 1);
    assert.equal(master.shakes, 3);

    const aiMon = createSpriteInstance('ailuosi', 40, {
      customSkills: ['shiwan_fute', 'wuying_xiangzhu'],
    });
    const groundPlayer = createSpriteInstance('tisitan', 40);
    for (let i = 0; i < 10; i++) {
      const pick = pickAiSkill(aiMon, groundPlayer, 'clear', { rng: () => 0.5 });
      assert.equal(pick, 'wuying_xiangzhu', 'AI 应避开对地系无效的十万伏特');
    }

    const healer = createSpriteInstance('huaguanlu', 40, {
      customSkills: ['feiye_kuaidao', 'guanghe_zuoyong'],
    });
    healer.hp = Math.floor(calcStats(healer).hp * 0.25);
    assert.equal(
      pickAiSkill(healer, groundPlayer, 'clear', { rng: () => 0.5 }),
      'guanghe_zuoyong',
    );
    healSprite(healer);
    assert.equal(healer.hp, calcStats(healer).hp);
  });

  // 13. 3 槽存档系统 & 预设高阶存档
  test('13. 3 槽存档初始化、写入、删除、导出/导入与预设高阶存档验证', () => {
    const fresh = createFreshSave(0, '小星', 'F', '0001 源深镇', 'huoxintu', '12345678');
    assert.equal(fresh.party.length, 1);
    const freshLead = fresh.party[0];
    assert.ok(freshLead);
    assert.equal(freshLead.isStarter, true);
    assert.equal(freshLead.crownGrade, 3);
    assert.equal(freshLead.nature, '平常');

    const demo = createDemoMemorySave(1);
    assert.equal(demo.playerName, '龙脉之骑士');
    assert.equal(demo.quwanId, '33377160');
    assert.equal(demo.pearls, 120000);
    assert.equal(demo.badges.length, 4);
    assert.equal(demo.party.length, 6);
    assert.equal(demo.storage.length, 4);
    const demoLead = demo.party[0];
    assert.ok(demoLead);
    assert.equal(demoLead.speciesId, 'huobaotu');
    assert.equal(demoLead.level, 48);
    assert.equal(demoLead.isShiny, true);
    assert.ok((demo.items['mega_core'] ?? 0) >= 1);

    saveSlot(fresh);
    saveSlot(demo);
    const store = loadSaveStore();
    assert.equal(store.slots[0]?.playerName, '小星');
    assert.equal(store.slots[1]?.playerName, '龙脉之骑士');
    assert.equal(store.slots[2], null);

    const json = exportSaveJson(demo);
    const imported = importSaveJson(json, 2);
    assert.equal(imported.ok, true);
    if (imported.ok) {
      assert.equal(imported.slot.slotIndex, 2);
      assert.equal(imported.slot.playerName, '龙脉之骑士');
    }
    deleteSlot(2);
    assert.equal(loadSaveStore().slots[2], null);
  });

  // 14. 全量数据一致性检验
  test('14. 全部 166 只精灵 learnset、进化链、技能覆盖与 15 张地图引用 100% 合法', () => {
    assert.equal(ALL_SPECIES.length, 166, `期望 166 只精灵形态，实际 ${ALL_SPECIES.length}`);
    assert.ok(ALL_SKILLS.length >= 90, `期望 ≥90 个技能，实际 ${ALL_SKILLS.length}`);

    const coveredTypes = new Set<ElementType>(ALL_SKILLS.map((s) => s.type));
    for (const t of ALL_TYPES) {
      assert.ok(coveredTypes.has(t), `技能库缺少 ${t} 系技能`);
    }

    for (const sp of ALL_SPECIES) {
      assert.equal(sp.id, sp.spriteKey);
      assert.ok(SPECIES[sp.baseStageId], `${sp.id} baseStageId 无效: ${sp.baseStageId}`);
      if (sp.evolvesTo) {
        assert.ok(SPECIES[sp.evolvesTo], `${sp.id} evolvesTo 无效: ${sp.evolvesTo}`);
        assert.ok((sp.evolveLevel ?? 0) > 1, `${sp.id} 缺少有效 evolveLevel`);
      }
      if (sp.megaTo) {
        assert.ok(SPECIES[sp.megaTo], `${sp.id} megaTo 无效: ${sp.megaTo}`);
      }
      assert.ok(sp.learnset.length >= 5, `${sp.id} learnset 过短`);
      const lv1Count = sp.learnset.filter((e) => e.level <= 1).length;
      const lv5Count = sp.learnset.filter((e) => e.level <= 5).length;
      const lv12Count = sp.learnset.filter((e) => e.level <= 12).length;
      assert.ok(lv1Count >= 2, `${sp.id} Lv.1 至少 2 个技能（实际 ${lv1Count}）`);
      assert.ok(lv5Count >= 3, `${sp.id} Lv.5 至少 3 个技能（实际 ${lv5Count}）`);
      assert.ok(lv12Count >= 4, `${sp.id} Lv.12 至少 4 个技能（实际 ${lv12Count}）`);

      for (const e of sp.learnset) {
        assert.ok(SKILLS[e.skillId], `${sp.id} 包含不存在的技能 ID: ${e.skillId}`);
      }
      assert.ok(getSpriteAssetPath(sp.id, false).endsWith(`${sp.spriteKey}.png`));
      if (sp.hasShinyAsset) {
        assert.ok(getSpriteAssetPath(sp.id, true).endsWith(`${sp.spriteKey}_shiny.png`));
      }
    }

    assert.equal(FULL_DEX_TOTAL, 462);
    for (const entry of FULL_DEX_ARCHIVE) {
      if (entry.playableKey) {
        assert.ok(SPECIES[entry.playableKey], `档案 #${entry.id} playableKey 无效: ${entry.playableKey}`);
      }
    }

    const allowedNpcs = new Set<NpcKey>([
      'xiaowu', 'mo', 'emily', 'jiggs', 'celia', 'drzhang', 'drj',
      'bill', 'nicola', 'mark', 'sean', 'allen', 'jenny', 'rock',
    ]);
    assert.equal(ALL_MAPS.length, 15);
    for (const m of ALL_MAPS) {
      assert.ok(m.bgImage.startsWith('./assets/maps/map_'), `地图背景路径不规范: ${m.bgImage}`);
      for (const p of m.portals) {
        assert.ok(MAPS[p.targetMap], `${m.id} 传送门目标无效: ${p.targetMap}`);
      }
      for (const n of m.npcs) {
        assert.ok(allowedNpcs.has(n.npcKey), `${m.id} NPC 键名越界: ${n.npcKey}`);
        if (n.gymId) assert.ok(GYMS[n.gymId], `${m.id} gymId 无效: ${n.gymId}`);
        if (n.bossSpeciesId) assert.ok(SPECIES[n.bossSpeciesId], `${m.id} bossSpeciesId 无效: ${n.bossSpeciesId}`);
      }
      for (const w of m.wildSpawns) {
        assert.ok(SPECIES[w.speciesId], `${m.id} 刷怪 speciesId 无效: ${w.speciesId}`);
        assert.ok(w.minLevel <= w.maxLevel);
      }
    }
    assert.ok(MAPS.route15?.hotSpringRect, '15 号公路必须配置温泉池区域');

    assert.equal(ALL_GYMS.length, 6);
    for (const g of ALL_GYMS) {
      assert.ok(MAPS[g.mapId]);
      assert.ok(SPECIES[g.aceSpeciesId]);
      for (const tm of g.team) {
        assert.ok(SPECIES[tm.speciesId], `道馆 ${g.id} 精灵无效: ${tm.speciesId}`);
      }
    }
    assert.equal(GYMS_24_ARCHIVE.length, 24);
    assert.equal(MAIN_QUESTS.length, 8);
    for (const q of MAIN_QUESTS) {
      assert.ok(MAPS[q.targetMap]);
      for (const r of q.rewards.items ?? []) {
        assert.ok(ITEMS[r.itemId], `任务 ${q.id} 奖励道具无效: ${r.itemId}`);
      }
    }
    assert.ok(ALL_ITEMS.length >= 15);
    assert.equal(COSTUMES.length, 6);
    assert.equal(CHARMS.length, 10);
    assert.equal(BREEDING_RECIPES.length, 8);
    for (const br of BREEDING_RECIPES) {
      assert.ok(SPECIES[br.parentA] && SPECIES[br.parentB] && SPECIES[br.resultSpeciesId]);
    }
    for (const cb of COMBO_BONUSES) {
      for (const mid of cb.memberIds) assert.ok(SPECIES[mid]);
    }
    assert.equal(QUIZ_QUESTIONS.length, 15);
    assert.equal(SERVERS.length, 8);
    assert.ok(MUSEUM_ARCHIVE.timeline.length >= 8);
    assert.ok(MUSEUM_ARCHIVE.memories.length >= 6);

    audio.playBgm('splash');
    audio.playSfx('click');
    assert.equal(audio.getState().track, 'splash');
    audio.toggleMute();
    assert.equal(audio.getState().muted, true);
    audio.stopBgm();
  });

  // 15. 必含招牌技能 & 磁盘美术资产 1:1 零缺失校验
  test('15. 全部必含实证技能存在，且 15 地图 / 14 NPC / 71 精灵 / 异色 PNG 100% 匹配磁盘文件', () => {
    const skillNames = new Set(ALL_SKILLS.map((s) => s.name));
    const mustHave = [
      '玄冰三界', '许愿之降', '粒子冲击', '无影相助', '九幽无双', '周郎之魂',
      '地狱战车', '复仇意志', '制裁', '寄生种子', '光合作用', '刀刃',
      '放弃治疗', '发条么么哒', '从碗里出去', '纳尼', '隔山打牛',
      '火苗', '火花', '烈焰冲锋', '水枪', '高压水炮', '冰锥', '飞叶快刀',
      '十万伏特', '铁尾', '暗影球', '龙息', '龙爪', '真气弹', '地震', '岩崩',
      '十字剪', '空气斩', '剧毒', '精神强念', '护盾', '凝神', '蓄气', '汉莫拉比',
      '恶魔低语', '重拳瘀伤', '藤蔓束缚', '时光拖延',
    ];
    for (const name of mustHave) {
      assert.ok(skillNames.has(name), `缺少必含技能: ${name}`);
    }
    assert.equal(skillNames.size, ALL_SKILLS.length, '存在重复技能名');

    for (const m of ALL_MAPS) {
      const p = path.join(projectRoot, 'public', m.bgImage.replace(/^\.\//, ''));
      assert.ok(fs.existsSync(p), `缺少地图背景文件: ${p}`);
    }
    const npcs = new Set(ALL_MAPS.flatMap((m) => m.npcs.map((n) => n.npcKey)));
    for (const k of npcs) {
      const p = path.join(projectRoot, 'public/assets/npcs', `${k}.png`);
      assert.ok(fs.existsSync(p), `缺少 NPC 立绘文件: ${p}`);
    }
    for (const sp of ALL_SPECIES) {
      const p = path.join(projectRoot, 'public/assets/sprites', `${sp.spriteKey}.png`);
      assert.ok(fs.existsSync(p), `缺少精灵立绘文件: ${p}`);
      if (sp.hasShinyAsset) {
        const ps = path.join(projectRoot, 'public/assets/sprites', `${sp.spriteKey}_shiny.png`);
        assert.ok(fs.existsSync(ps), `缺少异色立绘文件: ${ps}`);
      }
    }
  });

  // 16. V2 新经验曲线、捕捉 85% 经验、后备 35% 共享经验
  test('16. V2 经验曲线：Lv.5→6=155，11 号公路 Lv.5→9 ≤ 4 战，捕捉 85% 与后备 35% 共享', () => {
    assert.equal(expForLevel(5), 155);
    assert.equal(expForLevel(6), 200);
    assert.equal(expForLevel(7), 251);
    assert.equal(expForLevel(8), 308);
    assert.equal(expForLevel(100), 0);
    assert.ok(expForLevel(80) > expForLevel(60) * 2, 'Lv.60 后长线曲线应平滑递增');

    const route11 = MAPS.route11;
    assert.ok(route11);
    for (const w of route11.wildSpawns) {
      assert.ok(w.minLevel >= 3 && w.maxLevel <= 5, `11 号公路 ${w.speciesId} 等级应为 Lv.3~5`);
      const starter = createSpriteInstance('huoxintu', 5, { isStarter: true });
      const wild = createSpriteInstance(w.speciesId, 5);
      const expPerWin = calcBattleExpReward(wild, false, false);
      for (let i = 0; i < 4; i++) {
        addExp(starter, expPerWin);
      }
      assert.ok(
        starter.level >= 9,
        `4 场 Lv.5 ${w.speciesId}（单场 ${expPerWin} EXP）后应达 Lv.9，实际 Lv.${starter.level}`,
      );

      const sp = SPECIES[w.speciesId];
      assert.ok(sp);
      const catchExp = calcBattleExpReward(wild, false, true);
      assert.equal(catchExp, Math.max(40, Math.floor(Math.floor((sp.expYield * 7) / 2.35) * 0.85)));
    }

    assert.equal(BENCH_EXP_SHARE_RATIO, 0.35);
    assert.equal(calcBenchExpShare(200), 70);
    assert.equal(calcBenchExpShare(0), 0);
    assert.ok(calcPearlReward(10, true) > calcPearlReward(10, false));
  });

  // 17. V2 超进化 4+1 宠六维严格正向增长 + 异色滤镜 + 独立受伤立绘路径
  test('17. 超进化精灵六维全部严格正向提升，幼芽鹿异色滤镜与残血受伤立绘路径正确', () => {
    const megaPairs: Array<[string, string]> = [
      ['huaguanlu', 'caojingshou'],
      ['huobaotu', 'yanjingtu'],
      ['liebowang', 'shuijingxiong'],
      ['feifeitouling', 'feifeiwang'],
      ['yagusi', 'zhenyagusi'],
    ];
    const keys = ['hp', 'atk', 'def', 'spatk', 'spdef', 'spd'] as const;
    for (const [baseId, megaId] of megaPairs) {
      const base = SPECIES[baseId];
      const mega = SPECIES[megaId];
      assert.ok(base && mega);
      let totalGain = 0;
      for (const k of keys) {
        const diff = mega.baseStats[k] - base.baseStats[k];
        assert.ok(diff > 0, `${baseId} → ${megaId} 的 ${k} 必须严格正向增长（当前 ${diff}）`);
        totalGain += diff;
        assert.ok(mega.radarRatios[k] > 0 && mega.radarRatios[k] <= 0.98, `${megaId} radarRatios.${k} 越界`);
      }
      assert.ok(totalGain >= 50, `${baseId} → ${megaId} 总种族增量应 ≥ 50（当前 ${totalGain}）`);
    }

    assert.equal(
      SPECIES.youyalu?.shinyTintFilter,
      'hue-rotate(-48deg) saturate(1.22) brightness(1.06)',
    );

    assert.equal(HURT_SPRITE_IDS.size, 18);
    assert.equal(getHurtSpriteAssetPath('youyalu'), './assets/sprites/youyalu_hurt.png');
    assert.equal(getHurtSpriteAssetPath('huobaotu', false), './assets/sprites/huobaotu_hurt.png');
    assert.equal(getHurtSpriteAssetPath('huobaotu', true), './assets/sprites/huobaotu_shiny_hurt.png');
    assert.equal(getHurtSpriteAssetPath('baoshilong'), null);
  });

  // 18. V2 数值统一、章节递增、尼古拉哲学抉择、目标与教学阶梯、零裸 Markdown & 零元叙事
  test('18. 数值唯一真源、章节递增、尼古拉抉择与纯沉浸零Markdown文案', () => {
    assert.equal(WEATHER_META.clear.short, '微风');
    assert.equal(ITEMS.ev_fruit?.evBoost, 15);
    assert.ok(ITEMS.ev_fruit?.description.includes('+15'));
    assert.equal(ITEMS.donut_small?.expAmount, 400);
    assert.equal(ITEMS.donut_mid?.expAmount, 2200);
    assert.equal(ITEMS.donut_large?.expAmount, 10000);

    assert.equal(GYMS.gym_victory?.recommendedLevel, 9);
    assert.equal(GYMS.gym_flame?.recommendedLevel, 15);
    assert.equal(GYMS.gym_earth?.recommendedLevel, 22);
    assert.equal(GYMS.gym_forest?.recommendedLevel, 29);
    assert.equal(GYMS.gym_steel?.recommendedLevel, 38);
    assert.equal(GYMS.gym_elite_nicola?.recommendedLevel, 45);

    const rock = MAPS.battle_center?.npcs.find((n) => n.id === 'npc_rock');
    assert.ok(rock && rock.quote.includes('300,000 珍珠') && !rock.quote.includes('30,000 珍珠'));

    const defSave = createFreshSave(0, '', 'M', '0001 源深镇', 'youyalu');
    assert.equal(defSave.playerName, '小精灵师');
    assert.equal(defSave.flags.tutorialStep, 0);
    assert.equal(defSave.pearls, 2000);
    assert.equal(defSave.items.ball_normal, 5);
    assert.equal(defSave.items.potion_small, 3);
    assert.equal(defSave.items.donut_small, 1);

    assert.deepEqual(
      MAIN_QUESTS.map((q) => q.chapterCode),
      ['序章', '第1章', '第2章', '第2章第7节', '第3章', '第4章', '第5章', '终章'],
    );
    const q4 = MAIN_QUESTS.find((q) => q.id === 'q4_second_starter');
    assert.ok(q4 && q4.targetMap === 'lanxing' && q4.rewards.grantCounterStarter);
    assert.ok(q4.completeDialogue.some((l) => l.text.includes('Lv.12') && l.text.includes('四品')));

    const q7 = MAIN_QUESTS.find((q) => q.id === 'q7_elite_philosophy');
    assert.ok(q7);
    assert.equal(q7.condition.type, 'choice');
    if (q7.condition.type === 'choice') {
      assert.equal(q7.condition.flag, 'philosophy');
    }
    const choices = q7.introDialogue[0]?.choices ?? [];
    assert.equal(choices.length, 2);
    assert.ok(choices.every((c) => (c.replyLines?.length ?? 0) >= 1 && c.flag === 'philosophy'));

    assert.equal(PLAYER_GOALS.length, 10);
    for (const goal of PLAYER_GOALS) {
      for (const ri of goal.rewardItems ?? []) {
        assert.ok(ITEMS[ri.itemId], `目标 ${goal.id} 奖励道具无效: ${ri.itemId}`);
      }
    }
    assert.ok(TUTORIAL_STEPS.length >= 6);
    assert.ok(Object.keys(FEATURE_UNLOCK_META).length >= 14);

    const texts: Array<{ where: string; text: string }> = [];
    for (const sp of ALL_SPECIES) {
      texts.push({ where: `species:${sp.id}.bio`, text: sp.bio });
      texts.push({ where: `species:${sp.id}.obtainTip`, text: sp.obtainTip });
      if (sp.shinyNote) texts.push({ where: `species:${sp.id}.shinyNote`, text: sp.shinyNote });
    }
    for (const it of ALL_ITEMS) texts.push({ where: `item:${it.id}`, text: it.description });
    for (const c of COSTUMES) texts.push({ where: `costume:${c.id}`, text: c.description });
    for (const b of BREEDING_RECIPES) {
      texts.push({ where: `breed:${b.id}.note`, text: b.generationNote });
      texts.push({ where: `breed:${b.id}.ref`, text: b.historicalRef });
    }
    for (const cb of COMBO_BONUSES) texts.push({ where: `combo:${cb.id}`, text: cb.description });
    for (const n of Object.values(NATURES)) texts.push({ where: `nature:${n.name}`, text: n.note });
    for (const st of Object.values(STATUS_META)) texts.push({ where: `status:${st.label}`, text: st.tip });
    for (const g of ALL_GYMS) {
      texts.push({ where: `gym:${g.id}.bio`, text: g.bio });
      texts.push({ where: `gym:${g.id}.quote`, text: g.quote });
      for (const l of [...g.introLines, ...g.victoryLines, ...g.defeatLines]) {
        texts.push({ where: `gym:${g.id}.line`, text: l.text });
      }
    }
    for (const m of ALL_MAPS) {
      texts.push({ where: `map:${m.id}.subtitle`, text: m.subtitle });
      if (m.arrivalTip) texts.push({ where: `map:${m.id}.tip`, text: m.arrivalTip });
      for (const n of m.npcs) {
        texts.push({ where: `npc:${n.id}.title`, text: n.title });
        texts.push({ where: `npc:${n.id}.quote`, text: n.quote });
        for (const l of n.lines) texts.push({ where: `npc:${n.id}.line`, text: l.text });
      }
      for (const egg of m.easterEggs ?? []) {
        texts.push({ where: `egg:${egg.id}.title`, text: egg.title });
        texts.push({ where: `egg:${egg.id}.text`, text: egg.text });
      }
    }
    for (const q of MAIN_QUESTS) {
      texts.push({ where: `quest:${q.id}.code`, text: q.chapterCode });
      texts.push({ where: `quest:${q.id}.summary`, text: q.summary });
      texts.push({ where: `quest:${q.id}.obj`, text: q.objective });
      for (const l of [...q.introDialogue, ...q.completeDialogue]) {
        texts.push({ where: `quest:${q.id}.line`, text: l.text });
        for (const ch of l.choices ?? []) {
          texts.push({ where: `quest:${q.id}.choice`, text: ch.label });
          for (const rl of ch.replyLines ?? []) {
            texts.push({ where: `quest:${q.id}.reply`, text: rl.text });
          }
        }
      }
    }
    for (const qz of QUIZ_QUESTIONS) {
      texts.push({ where: `quiz:${qz.id}.cat`, text: qz.category });
      texts.push({ where: `quiz:${qz.id}.q`, text: qz.question });
      texts.push({ where: `quiz:${qz.id}.exp`, text: qz.explanation });
      for (const opt of qz.options) texts.push({ where: `quiz:${qz.id}.opt`, text: opt });
    }

    const forbiddenMeta =
      /重逢版|重逢号|重逢之约|回忆直通车|时光博物馆|7k7k|4399|停服|关服|老玩家|原版实证|原版铁律|原版特色|狂按 F5|Web Audio|snjlw_save_v1|青木镇|内容农场|营销号|2013|2014/;
    for (const { where, text } of texts) {
      assert.ok(!text.includes('**') && !text.includes('`'), `发现裸 Markdown (${where}): ${text}`);
      assert.ok(!forbiddenMeta.test(text), `发现元叙事禁词 (${where}): ${text}`);
    }
  });

  // 19. V2 传送阵避开底栏罗盘、神兽山晴空、温泉岸水分离
  test('19. 15 张地图传送阵避开底栏罗盘，温泉刷怪锚点岸水分离，神兽山晴空并挂载 4 只展示 BOSS', () => {
    for (const m of ALL_MAPS) {
      for (const p of m.portals) {
        const distV1 = Math.hypot(p.x - 392, p.y - 506);
        assert.ok(
          distV1 > 72,
          `${m.id} 传送阵 ${p.id} (${p.x},${p.y}) 距底栏罗盘仅 ${distV1.toFixed(1)}px（需 > 72px）`,
        );
        const distV2 = Math.hypot(p.x - 480, p.y - 526);
        assert.ok(
          distV2 > 72,
          `${m.id} 传送阵 ${p.id} (${p.x},${p.y}) 距居中罗盘仅 ${distV2.toFixed(1)}px（需 > 72px）`,
        );
      }
    }

    const route15 = MAPS.route15;
    assert.ok(route15?.hotSpringRect);
    const hr = route15.hotSpringRect;
    for (const w of route15.wildSpawns) {
      assert.ok(w.anchor, `route15 ${w.speciesId} 缺少陆地 anchor`);
      const inPool =
        w.anchor.x >= hr.x &&
        w.anchor.x <= hr.x + hr.w &&
        w.anchor.y >= hr.y &&
        w.anchor.y <= hr.y + hr.h;
      assert.equal(inPool, false, `route15 ${w.speciesId} anchor (${w.anchor.x},${w.anchor.y}) 落入温泉水面`);
    }

    assert.equal(MAPS.home?.musicTrack, 'home');
    assert.equal(MAPS.shenshou?.weather, 'clear');
    assert.equal(
      MAPS.shenshou?.npcs.some((n) => n.id === 'npc_museum_keeper'),
      false,
    );
    const dispIds = (MAPS.shenshou?.displaySprites ?? []).map((d) => d.speciesId);
    assert.deepEqual(dispIds, ['xialulu', 'liehunshou', 'huopushou', 'yitenuosi']);
  });

  // 20. V2 双源母带化原版 BGM 资产与 6 个新 SFX 校验
  test('20. 双源母带 MP3 文件齐全，AudioEngine 支持 original/synth 切换与 6 个新 SFX 安全触发', () => {
    const uniqueUrls = new Set(Object.values(ORIGINAL_BGM_URLS).filter(Boolean) as string[]);
    assert.equal(uniqueUrls.size, 3);
    for (const u of uniqueUrls) {
      const abs = path.join(projectRoot, 'public', u.replace(/^\.\//, ''));
      assert.ok(fs.existsSync(abs), `缺少 BGM MP3 文件: ${abs}`);
    }
    assert.equal(ORIGINAL_BGM_URLS.splash, './assets/audio/bgm_piano.mp3');
    assert.equal(ORIGINAL_BGM_URLS.home, './assets/audio/bgm_piano.mp3');
    assert.equal(ORIGINAL_BGM_URLS.town, './assets/audio/bgm_overworld.mp3');
    assert.equal(ORIGINAL_BGM_URLS.route, './assets/audio/bgm_overworld.mp3');
    assert.equal(ORIGINAL_BGM_URLS.gym, './assets/audio/bgm_overworld.mp3');
    assert.equal(ORIGINAL_BGM_URLS.battle, './assets/audio/bgm_battle.mp3');
    assert.equal(ORIGINAL_BGM_URLS.boss, './assets/audio/bgm_battle.mp3');
    assert.equal(ORIGINAL_BGM_URLS.hotspring, null);
    assert.equal(ORIGINAL_BGM_URLS.victory, null);

    assert.equal(audio.getState().bgmSource, 'original');
    audio.setBgmSource('synth');
    assert.equal(audio.getState().bgmSource, 'synth');
    audio.setBgmSource('original');
    assert.equal(audio.getState().bgmSource, 'original');
    audio.setMuted(false);
    audio.playBgm('home');
    assert.equal(audio.getState().track, 'home');
    for (const sfx of ['healMachine', 'ballOpen', 'turnBanner', 'hitstopBoom', 'heartPop', 'questUnlock'] as const) {
      audio.playSfx(sfx);
    }
    audio.stopBgm();
  });

  // 21. V3 努力值 255 上限 / 5 EV = 1 能力 / 1 EV = 1 战力 & 训练师 CP 拆解
  test('21. V3 努力值规则：MAX_EV_SINGLE=255、5 EV = 1 能力值、严格 1 EV = 1 战力', () => {
    assert.equal(MAX_EV_SINGLE, 255);
    assert.equal(MAX_EV_TOTAL, 510);
    assert.equal(EV_STAT_DIVISOR, 5);

    const fixedIvs: Stats = { hp: 20, atk: 20, def: 20, spatk: 20, spdef: 20, spd: 20 };
    const pet = createSpriteInstance('huobaotu', 100, { gender: 'F', nature: '平常', ivs: fixedIvs });
    const s0 = calcStats(pet);
    const cp0 = calcPetCp(pet);

    applyEv(pet, 'atk', 1);
    assert.equal(calcStats(pet).atk - s0.atk, 0, '1 EV 不足 5 暂不加面板');
    assert.equal(calcPetCp(pet) - cp0, 1, '1 EV 必须精确 +1 战力');

    applyEv(pet, 'atk', 4);
    assert.equal(calcStats(pet).atk - s0.atk, 1, '5 EV 在 Lv.100 精确 +1 能力');
    assert.equal(calcPetCp(pet) - cp0, 5, '5 EV 必须精确 +5 战力');

    applyEv(pet, 'atk', 55);
    assert.equal(calcStats(pet).atk - s0.atk, 12, '60 EV 在 Lv.100 精确 +12 能力');
    assert.equal(calcPetCp(pet) - cp0, 60, '60 EV 必须精确 +60 战力');

    applyEv(pet, 'atk', 300);
    assert.equal(pet.evs.atk, 255);
    assert.equal(calcStats(pet).atk - s0.atk, 51, '255 EV 在 Lv.100 精确 +51 能力');

    applyEv(pet, 'hp', 300);
    assert.equal(pet.evs.hp, 255);
    assert.equal(calcStats(pet).hp - s0.hp, 51, '255 HP EV 在 Lv.100 精确 +51 体力');
    assert.equal(calcPetCp(pet) - cp0, 510, '510 EV 必须精确 +510 战力');

    const save = ensureV3State(createDemoMemorySave(0));
    save.v3.releasedCount = 17;
    save.v3.constellation.litStars = [0, 1, 2, 3];
    save.v3.dailyActivity.claimedChests = [25];
    const bd = calcTrainerCpBreakdown(save);
    assert.equal(bd.releasedCp, 17);
    assert.equal(bd.constellationCp, 12 + 14 + 16 + 18);
    assert.equal(bd.activityCp, 10);
    assert.ok(bd.comboCp >= 300);
    assert.ok(bd.costumeCp > 0);
    assert.equal(calcTrainerCp(save), bd.total);
  });

  // 22. V3 canUseItemOnPet 全场景防呆守卫
  test('22. V3 canUseItemOnPet 严格拦截无效道具使用，且 61 级甜甜圈规则主宠豁免', () => {
    const wild = createSpriteInstance('xiaoshun', 61, { isStarter: false, crownTarget: 4 });
    const starter = createSpriteInstance('huobaotu', 75, { isStarter: true, crownTarget: 5 });

    assert.equal(canUseItemOnPet('potion_small', wild, 'bag').ok, false);
    assert.equal(canUseItemOnPet('potion_mid', wild, 'battle').ok, false);
    wild.hp = 0;
    const deadRes = canUseItemOnPet('potion_high', wild, 'bag');
    assert.equal(deadRes.ok, false);
    assert.ok(deadRes.reason?.includes('治疗仪'));
    wild.hp = 10;
    assert.equal(canUseItemOnPet('potion_small', wild, 'bag').ok, true);
    assert.equal(canUseItemOnPet('potion_high', wild, 'battle').ok, true);

    assert.equal(canUseItemOnPet('pp_elixir', wild, 'bag').ok, false);
    const firstSkill = wild.skillIds[0];
    assert.ok(firstSkill);
    wild.skillPps[firstSkill] = Math.max(0, (wild.skillPps[firstSkill] ?? 1) - 1);
    assert.equal(canUseItemOnPet('pp_elixir', wild, 'bag').ok, true);

    assert.equal(canUseItemOnPet('status_cure', wild, 'bag').ok, false);
    assert.equal(canUseItemOnPet('status_cure', wild, 'battle', { status: 'none' }).ok, false);
    assert.equal(canUseItemOnPet('status_cure', wild, 'battle', { status: 'sleep' }).ok, true);

    const lv61Deny = canUseItemOnPet('donut_mid', wild, 'bag');
    assert.equal(lv61Deny.ok, false);
    assert.ok(lv61Deny.reason?.includes('61级'));
    assert.equal(canUseItemOnPet('donut_mid', wild, 'bag', { enforceDonutLv61: false }).ok, true);
    assert.equal(canUseItemOnPet('donut_large', starter, 'bag').ok, true);

    const lv60Wild = createSpriteInstance('xiaoshun', 60, { isStarter: false });
    assert.equal(canUseItemOnPet('donut_small', lv60Wild, 'bag').ok, true);

    const lv99 = createSpriteInstance('kelebing', 99, { isStarter: false });
    assert.equal(canUseItemOnPet('dish_levelup', lv99, 'bag').ok, true);
    const gain = useLevelUpDish(lv99);
    assert.ok(gain && gain.fromLevel === 99 && gain.toLevel === 100);
    assert.equal(canUseItemOnPet('dish_levelup', lv99, 'bag').ok, false);
    assert.equal(canUseItemOnPet('donut_small', lv99, 'bag', { enforceDonutLv61: false }).ok, false);

    assert.equal(canUseItemOnPet('ev_reset_tonic', wild, 'bag').ok, false);
    applyEv(wild, 'atk', 255);
    assert.equal(canUseItemOnPet('ev_fruit', wild, 'bag', { targetStat: 'atk' }).ok, false);
    assert.equal(canUseItemOnPet('ev_fruit', wild, 'bag', { targetStat: 'hp' }).ok, true);
    assert.equal(canUseItemOnPet('ev_reset_tonic', wild, 'bag').ok, true);
    const refunded = resetEvsToPool(wild);
    assert.equal(refunded.refunded, 255);
    assert.equal(getTotalEvs(wild.evs), 0);

    assert.equal(canUseItemOnPet('quality_capsule', starter, 'bag').ok, false);
    assert.equal(canUseItemOnPet('quality_capsule', wild, 'bag').ok, true);
    assert.equal(ITEMS.mega_core?.usableInBag, false);
    const megaCheck = canUseItemOnPet('mega_core', starter, 'bag');
    assert.equal(megaCheck.ok, false);
    assert.ok(megaCheck.reason?.includes('超进化'));
  });

  // 23. V3 雨天水/虫/钢双防 ×2 实证规则
  test('23. V3 雨天天气：水/虫/钢系防御与特防 ×2，非上述属性不受影响', () => {
    const atk = createSpriteInstance('feifeiwang', 60, { nature: '平常' });
    const physSkill = getSkill('zhuangji');
    const specSkill = getSkill('jingshen_qiangnian');

    for (const defId of ['liebowang', 'wushitanglang', 'jiqiaomoling'] as const) {
      const def = createSpriteInstance(defId, 60, { nature: '平常' });
      const clearPhys = calcDamage(atk, def, physSkill, 'clear', createDefaultStages(), createDefaultStages(), { forceNoCrit: true, rng: () => 0.5 });
      const rainPhys = calcDamage(atk, def, physSkill, 'rain', createDefaultStages(), createDefaultStages(), { forceNoCrit: true, rng: () => 0.5 });
      assert.ok(rainPhys.damage < clearPhys.damage * 0.6, `雨天 ${defId} 物防应翻倍 (${clearPhys.damage} -> ${rainPhys.damage})`);

      const clearSpec = calcDamage(atk, def, specSkill, 'clear', createDefaultStages(), createDefaultStages(), { forceNoCrit: true, rng: () => 0.5 });
      const rainSpec = calcDamage(atk, def, specSkill, 'rain', createDefaultStages(), createDefaultStages(), { forceNoCrit: true, rng: () => 0.5 });
      assert.ok(rainSpec.damage < clearSpec.damage * 0.6, `雨天 ${defId} 特防应翻倍 (${clearSpec.damage} -> ${rainSpec.damage})`);
    }

    const normalDef = createSpriteInstance('feifeitouling', 60, { nature: '平常' });
    const clearNorm = calcDamage(atk, normalDef, physSkill, 'clear', createDefaultStages(), createDefaultStages(), { forceNoCrit: true, rng: () => 0.5 });
    const rainNorm = calcDamage(atk, normalDef, physSkill, 'rain', createDefaultStages(), createDefaultStages(), { forceNoCrit: true, rng: () => 0.5 });
    assert.equal(rainNorm.damage, clearNorm.damage);
  });

  // 24. V3 睡眠 & 眩晕异常状态 + 以直报怨等新技能
  test('24. V3 sleep（1~3回合苏醒）与 stun（跳过1回合即解除）状态机制及新技能校验', () => {
    assert.ok(STATUS_META.sleep && STATUS_META.stun);
    const s0 = checkPreActionStatus('sleep', 200, () => 0.0, 0);
    assert.equal(s0.canAct, false);
    assert.equal(s0.clearedStatus, false);
    const s1Still = checkPreActionStatus('sleep', 200, () => 0.9, 1);
    assert.equal(s1Still.canAct, false);
    assert.equal(s1Still.clearedStatus, false);
    const s1Wake = checkPreActionStatus('sleep', 200, () => 0.1, 1);
    assert.equal(s1Wake.canAct, true);
    assert.equal(s1Wake.clearedStatus, true);
    const s3Wake = checkPreActionStatus('sleep', 200, () => 0.99, 3);
    assert.equal(s3Wake.canAct, true);
    assert.equal(s3Wake.clearedStatus, true);

    const stunRes = checkPreActionStatus('stun', 200, () => 0.99);
    assert.equal(stunRes.canAct, false);
    assert.equal(stunRes.clearedStatus, true);

    const yzby = getSkill('yizhibaoyuan');
    assert.equal(yzby.name, '以直报怨');
    assert.equal(yzby.type, '草');
    assert.equal(yzby.statChanges?.length, 5);
    assert.equal(getSkill('cuimian_fen').status?.effect, 'sleep');
    assert.equal(getSkill('chenshui_zhige').status?.effect, 'sleep');
    assert.equal(getSkill('zhendang_zhongji').status?.effect, 'stun');

    assert.equal(resolveTurnOrderByTurn(120, 0, 120, 0, 0).first, 'A');
    assert.equal(resolveTurnOrderByTurn(120, 0, 120, 0, 1).first, 'B');
    assert.equal(resolveTurnOrderByTurn(120, 0, 120, 0, 2).first, 'A');
    assert.equal(resolveTurnOrderByTurn(120, 0, 120, 0, 3).first, 'B');
  });

  // 25. V3 道馆 3A/2A/A & 传说 S/A/B 评级 + 战术分析克制排序
  test('25. V3 道馆 3A/2A/A、传说 S/A/B 评级与 getBestCounterTypes 排序', () => {
    assert.equal(evaluateGymRank(13, 2), '3A');
    assert.equal(evaluateGymRank(9, 0), '3A');
    assert.equal(evaluateGymRank(13, 3), '2A');
    assert.equal(evaluateGymRank(14, 0), '2A');
    assert.equal(evaluateGymRank(18, 5), '2A');
    assert.equal(evaluateGymRank(19, 0), 'A');

    assert.equal(evaluateLegendRank(12, 4), 'S');
    assert.equal(evaluateLegendRank(10, 1), 'S');
    assert.equal(evaluateLegendRank(13, 2), 'A');
    assert.equal(evaluateLegendRank(10, 5), 'A');
    assert.equal(evaluateLegendRank(20, 5), 'B');

    const counters = getBestCounterTypes(['草', '飞']);
    assert.equal(counters[0], '冰', '冰系对草/飞 4× 必须排第一位');
    assert.ok(counters.includes('火') && counters.includes('飞') && counters.includes('毒'));
  });

  // 26. V3 满亲密（同心 5 心）超进化直接晋升 5 品异色
  test('26. V3 满亲密 (friendship >= 5) 超进化必升五品异色，未满亲密保持原品阶', () => {
    const mk = (v: number): Stats => ({ hp: v, atk: v, def: v, spatk: v, spdef: v, spd: v });
    const lowBond = createSpriteInstance('huaguanlu', 45, { ivs: mk(15), friendship: 3, isShiny: false });
    const resLow = evolveSprite(lowBond, 'caojingshou');
    assert.equal(resLow.ok, true);
    assert.equal(lowBond.speciesId, 'caojingshou');
    assert.equal(lowBond.crownGrade, 3);
    assert.equal(lowBond.isShiny, false);
    assert.equal(resLow.promotedToShiny5P, false);

    const fullBond = createSpriteInstance('huaguanlu', 45, { ivs: mk(18), friendship: 5, isShiny: false });
    const resFull = evolveSprite(fullBond, 'caojingshou');
    assert.equal(resFull.ok, true);
    assert.equal(fullBond.speciesId, 'caojingshou');
    assert.equal(fullBond.crownGrade, 5);
    assert.equal(fullBond.isShiny, true);
    assert.equal(resFull.promotedToShiny5P, true);
    assert.equal(calcCrownGrade(fullBond.ivs), 5);
  });

  // 27. V3 庄园召唤阵经验曲线
  test('27. V3 庄园召唤阵 Lv.1=90 / Lv.3=180、200珍珠=+15 EXP 及 rollDailySummonOffer', () => {
    assert.equal(SUMMON_EXPAND_COST_PEARLS, 200);
    assert.equal(SUMMON_EXPAND_EXP_GAIN, 15);
    assert.equal(summonCircleExpCap(1), 90);
    assert.equal(summonCircleExpCap(2), 135);
    assert.equal(summonCircleExpCap(3), 180);
    assert.equal(summonCircleExpCap(4), 225);

    let circle: SummonCircleState = { level: 1, exp: 0, lastSummonDay: '', todayOffer: null, totalContracted: 0 };
    for (let i = 0; i < 6; i++) {
      const r = addSummonCircleExp(circle, SUMMON_EXPAND_EXP_GAIN);
      circle = r.state;
    }
    assert.equal(circle.level, 2, '6 次扩建 (6×15=90) 应恰好升至 Lv.2');
    assert.equal(circle.exp, 0);

    const pool = ['xiaoshun', 'kele', 'huoxintu', 'ailuosi', 'xiannvlong'];
    const offer = rollDailySummonOffer(1, pool, () => 0.01);
    assert.ok(pool.includes(offer.speciesId));
    assert.equal(offer.quality, 5);
    assert.equal(offer.isShiny, true);
    assert.equal(offer.natureId, '平常');
    assert.equal(offer.claimed, false);
    assert.equal(offer.abandoned, false);
  });

  // 28. V3 统一三阶猎命引擎
  test('28. V3 三阶猎命引擎：16 格暂存箱上限、大餐首轮 100 珍珠/5000 EXP、五毒窟与采摘/修炼', () => {
    assert.equal(HUNT_TEMP_BOX_CAP, 16);
    let feast = ensureV3State(createFreshSave(0, '测', 'M', '0001 源深镇', 'youyalu')).v3.hunts.feast;
    assert.equal(getHuntCostPearls('feast', feast), 100, '小屋大餐 R1 必须为 100 珍珠');

    const r1 = rollHunt3Tier('feast', feast, () => 0.9);
    assert.equal(r1.ok, true);
    assert.equal(r1.costPearls, 100);
    assert.equal(r1.expGained, 5000);
    assert.equal(r1.nextState.tempBox.length, 1);

    const r2 = rollHunt3Tier('feast', r1.nextState, () => 0.9);
    assert.equal(r2.nextState.chefPityReady, true);
    const r3 = rollHunt3Tier('feast', r2.nextState, () => 0.9);
    assert.equal(r3.triggeredPity, true);
    assert.equal(r3.loot?.iconId, 'donut_mid');

    feast = r3.nextState;
    while (feast.tempBox.length < 16) {
      const step = rollHunt3Tier('feast', feast, () => 0.6);
      assert.equal(step.ok, true);
      feast = step.nextState;
    }
    assert.equal(feast.tempBox.length, 16);
    const overflow = rollHunt3Tier('feast', feast, () => 0.5);
    assert.equal(overflow.ok, false);
    assert.ok(overflow.reason?.includes('16/16'));

    const baseV3 = ensureV3State(createFreshSave(0, '测', 'F', '0001 源深镇', 'boboxiong')).v3;
    for (const kind of ['charm', 'pick', 'train'] as const) {
      const res = rollHunt3Tier(kind, baseV3.hunts[kind], () => 0.1);
      assert.equal(res.ok, true);
      assert.ok(res.loot);
      assert.equal(res.promoted, true, `${kind} 低 roll 应从 1 阶跃迁至 2 阶`);
      assert.equal(res.nextState.tier, 2);
    }
  });

  // 29. V3 存档惰性迁移 ensureV3State、虚拟跨日 advanceVirtualDay、免费 VIP1–9 与活跃度幂等
  test('29. V3 存档迁移无损兼容旧档，休息到明天刷新日常并保留暂存箱，荣誉 VIP 与活跃度正常', () => {
    const legacy = createFreshSave(0, '怀旧号', 'M', '0001 源深镇', 'huoxintu');
    delete legacy.v3;
    const migrated = ensureV3State(legacy);
    assert.equal(migrated.playerName, '怀旧号');
    assert.equal(migrated.v3.simDayOffset, 0);
    assert.equal(migrated.v3.farmPlots.length, 6);
    assert.equal(migrated.v3.constellation.todayFreeLeft, 3);
    assert.ok(migrated.v3.mailbox.length >= 1);

    const day0 = getVirtualDayKey(migrated);
    const t1 = recordDailyTask(migrated, 'act_summon');
    assert.equal(t1.addedPoints, 15);
    assert.equal(t1.alreadyCompleted, false);
    const t1Dup = recordDailyTask(t1.save, 'act_summon');
    assert.equal(t1Dup.addedPoints, 0);
    assert.equal(t1Dup.alreadyCompleted, true);

    const vipUp = grantHonorPoints(t1Dup.save, 1500);
    assert.equal(vipUp.leveledUp, true);
    assert.equal(vipUp.newLevel, 9);

    const huntRoll = rollHunt3Tier('feast', vipUp.save.v3.hunts.feast, () => 0.9);
    vipUp.save.v3.hunts.feast = huntRoll.nextState;
    vipUp.save.v3.summonCircle.level = 3;
    vipUp.save.v3.summonCircle.todayOffer = rollDailySummonOffer(3, ['kele']);
    vipUp.save.v3.farmPlots[0] = { plotId: 0, cropId: 'berry_exp', plantedAt: 1, readyAt: 9999999999999 };
    vipUp.save.stamina = 20;

    const tomorrow = advanceVirtualDay(vipUp.save);
    assert.equal(tomorrow.v3.simDayOffset, 1);
    assert.notEqual(getVirtualDayKey(tomorrow), day0);
    assert.equal(tomorrow.stamina, 70);
    assert.equal(tomorrow.daily.ivAttemptsLeft, 5);
    assert.equal(tomorrow.v3.dailyActivity.score, 0);
    assert.equal(tomorrow.v3.summonCircle.todayOffer, null, '跨日清空旧召唤精灵待重刷');
    assert.equal(tomorrow.v3.summonCircle.level, 3, '跨日保留召唤阵等级');
    assert.equal(tomorrow.v3.hunts.feast.todayTries, 0);
    assert.equal(tomorrow.v3.hunts.feast.tempBox.length, 1, '跨日绝不丢失暂存箱战利品');
    assert.equal(tomorrow.v3.farmPlots[0]?.readyAt, 0, '跨日已播作物成熟');
  });

  // 30. V3 勘误与新增静态表完整校验
  test('30. V3 勘误与新静态表：选服0007-0008、Ⅲ阶性格、25道具、14档案bonus、庄园热点、15号公路传送门、5新SFX', () => {
    assert.equal(SERVERS.find((s) => s.code === '0007')?.name, '嫩叶鹿');
    assert.equal(SERVERS.find((s) => s.code === '0008')?.name, '花冠鹿');

    assert.equal(SPECIES.caojingshou?.name, '草晶兽');

    assert.ok(ADVANCED_NATURES_T3.length >= 15);
    for (const name of ['固执Ⅲ', '谨慎Ⅲ', '胆小Ⅲ', '保守Ⅲ', '开朗Ⅲ', '勇敢Ⅲ']) {
      const n = NATURES[name];
      assert.ok(n && n.tier === 3 && n.plusMult === 1.18 && n.minusMult === 0.9, `缺少或错误Ⅲ阶性格: ${name}`);
    }

    assert.equal(ALL_ITEMS.length, 25);
    assert.equal(ITEMS.donut_mid?.stackCap, 200);
    for (const it of ALL_ITEMS) {
      assert.ok(it.shortEffect && it.shortEffect.length > 0, `道具缺少 shortEffect: ${it.id}`);
      assert.equal(typeof it.sellPrice, 'number', `道具缺少 sellPrice: ${it.id}`);
      assert.equal(it.iconPath, `./assets/items/${it.id}.png`, `道具 iconPath 不规范: ${it.id}`);
      assert.ok(it.bagCategory, `道具缺少 bagCategory: ${it.id}`);
    }

    const bonusMap: Record<number, string> = {
      255: 'xiannvlong',
      275: 'leiyunao',
      290: 'jiediwusi',
      294: 'nanguawawa',
      295: 'nanguafeijiang',
      299: 'chenjinghu',
      310: 'liyangui',
      311: 'kaiyangui',
      326: 'yanxiaohu',
      329: 'yanjiagui',
      331: 'qiakesi',
      344: 'gangtiejialulu',
      345: 'xiaobingxiang',
      346: 'bingzhumaoxiang',
    };
    for (const [dexIdStr, key] of Object.entries(bonusMap)) {
      const entry = FULL_DEX_ARCHIVE.find((e) => e.id === Number(dexIdStr));
      assert.ok(entry, `缺少档案 #${dexIdStr}`);
      assert.equal(entry.playableKey, key, `档案 #${dexIdStr} playableKey 应为 ${key}`);
    }

    assert.ok(MAPS.manor);
    assert.equal(MAPS.manor.bgImage, './assets/maps/map_manor.jpg');
    const hsIds = (MAPS.manor.hotspots ?? []).map((h) => h.id);
    assert.deepEqual(hsIds, ['summon_altar', 'manor_cook', 'manor_games', 'manor_farm']);
    assert.ok(MAPS.home?.portals.some((p) => p.targetMap === 'manor'));
    assert.ok(MAPS.manor.portals.some((p) => p.targetMap === 'home'));

    const r15Cl = MAPS.route15?.portals.find((p) => p.id === 'p_r15_to_cl');
    assert.ok(r15Cl && r15Cl.y <= 260, '15 号公路春雷市传送门应避开右下角 GO 剧情卡片');
    const hr = MAPS.route15?.hotSpringRect;
    assert.ok(hr);
    const clInPool =
      r15Cl.x >= hr.x && r15Cl.x <= hr.x + hr.w && r15Cl.y >= hr.y && r15Cl.y <= hr.y + hr.h;
    assert.equal(clInPool, false);

    assert.ok(ZODIAC_SIGNS.length >= 4 && (ZODIAC_SIGNS[0]?.stars.length ?? 0) === 10);
    const totalActPts = DAILY_ACTIVITY_TASKS.reduce((s, t) => s + t.points, 0);
    assert.ok(totalActPts >= 100);
    assert.deepEqual(DAILY_ACTIVITY_CHESTS.map((c) => c.threshold), [25, 50, 75, 100]);
    assert.equal(HONOR_VIP_TIERS.length, 9);
    assert.equal(QUWAN_TIMES_ISSUES.length, 11);
    for (const iss of QUWAN_TIMES_ISSUES) {
      assert.ok(SPECIES[iss.featuredSpeciesId], `趣丸时报第 ${iss.issueNo} 期 featuredSpeciesId 无效: ${iss.featuredSpeciesId}`);
    }

    const forbiddenMeta =
      /重逢版|重逢号|重逢之约|回忆直通车|时光博物馆|7k7k|4399|停服|关服|老玩家|原版实证|原版铁律|原版特色|狂按 F5|Web Audio|snjlw_save_v1|青木镇|内容农场|营销号|2013|2014/;
    const v3Texts = [
      ...ZODIAC_SIGNS.map((z) => z.description),
      ...DAILY_ACTIVITY_TASKS.flatMap((t) => [t.title, t.description]),
      ...HONOR_VIP_TIERS.flatMap((v) => v.perks),
      ...QUWAN_TIMES_ISSUES.flatMap((q) => [q.headline, q.subHeadline, q.teaseQuote, q.catchHint, ...q.newsItems]),
      ...ALL_ITEMS.map((i) => i.shortEffect ?? ''),
    ];
    for (const txt of v3Texts) {
      assert.ok(!txt.includes('**') && !txt.includes('`'), `V3 文案含裸 Markdown: ${txt}`);
      assert.ok(!forbiddenMeta.test(txt), `V3 文案含元叙事禁词: ${txt}`);
    }

    for (const sfx of ['errorBuzz', 'pickupSweep', 'pageFlip', 'shutterWipe', 'victoryFanfare'] as const) {
      audio.playSfx(sfx);
    }
  });
});

describe('save.ts 四象限单元测试', () => {
  test('calcHonorVipLevel 覆盖零/负值、全部 9 档阈值两侧与小数截断', () => {
    assert.equal(calcHonorVipLevel(-100), 0);
    assert.equal(calcHonorVipLevel(0), 0);
    assert.equal(calcHonorVipLevel(39.9), 0);

    for (let i = 0; i < HONOR_VIP_TIERS.length; i++) {
      const tier = HONOR_VIP_TIERS[i];
      assert.ok(tier);
      assert.equal(calcHonorVipLevel(tier.requiredPoints - 1), i);
      assert.equal(calcHonorVipLevel(tier.requiredPoints), tier.level);
      assert.equal(calcHonorVipLevel(tier.requiredPoints + 0.8), tier.level);
    }

    assert.equal(calcHonorVipLevel(1400), 9);
    assert.equal(calcHonorVipLevel(999999), 9);
  });

  test('exportSaveJson 与 importSaveJson 往返、槽位重映射及异常输入拦截', () => {
    const base = createFreshSave(0, '测试训练师', 'M', '0001 源深镇', 'youyalu', '88776655');
    base.pearls = 9876;
    const exported = exportSaveJson(base);
    const parsed = JSON.parse(exported) as { format: string; version: number; slot: SaveSlot };
    assert.equal(parsed.format, 'snjlw_reunion_backup');
    assert.equal(parsed.slot.quwanId, '88776655');

    // 正常往返 + 槽位重映射 0 -> 2
    const okRes = importSaveJson(exported, 2);
    assert.equal(okRes.ok, true);
    if (okRes.ok) {
      assert.equal(okRes.slot.slotIndex, 2);
      assert.equal(okRes.slot.playerName, '测试训练师');
      assert.equal(okRes.slot.pearls, 9876);
      assert.ok(okRes.slot.v3);
    }

    // 直接传入裸 SaveSlot JSON 也应兼容
    const directRes = importSaveJson(JSON.stringify(base), 1);
    assert.equal(directRes.ok, true);
    if (directRes.ok) {
      assert.equal(directRes.slot.slotIndex, 1);
    }

    // 非法输入：损坏 JSON / 缺关键字段 / 空队伍
    assert.equal(importSaveJson('{bad-json', 0).ok, false);
    assert.equal(importSaveJson('', 0).ok, false);
    assert.equal(importSaveJson(JSON.stringify({ playerName: '无队伍', party: [], mapId: 'home' }), 0).ok, false);
    assert.equal(importSaveJson(JSON.stringify({ party: base.party, mapId: 'home' }), 0).ok, false);
    assert.equal(importSaveJson(JSON.stringify({ playerName: '缺地图', party: base.party }), 0).ok, false);

    // 清理测试写入槽位
    deleteSlot(0);
    deleteSlot(1);
    deleteSlot(2);
  });

  test('ensureV3State / migrateSave 对缺失、越界与畸形扩展字段安全兜底', () => {
    const legacy = createFreshSave(0, '迁移测试', 'F', '0002 扇贝镇', 'boboxiong', '11223344');
    const brokenRaw = {
      ...legacy,
      v3: {
        simDayOffset: -5,
        shells: -42.7,
        evPool: -1,
        releasedCount: -99,
        farmPlots: [],
        constellation: { signIndex: 0, litStars: 'not-array' as unknown as number[], lastDay: '2026-01-01', todayFreeLeft: 3 },
        mailbox: 'invalid' as unknown as [],
      },
    } as unknown as SaveSlot;

    const fixed = migrateSave(brokenRaw);
    assert.equal(fixed.v3.simDayOffset, 0);
    assert.equal(fixed.v3.shells, 0);
    assert.equal(fixed.v3.evPool, 0);
    assert.equal(fixed.v3.releasedCount, 0);
    assert.equal(fixed.v3.farmPlots.length, 6);
    assert.deepEqual(fixed.v3.constellation.litStars, []);
    assert.ok(Array.isArray(fixed.v3.mailbox) && fixed.v3.mailbox.length >= 1);
    assert.equal(fixed.playerName, '迁移测试');
  });

  test('3 槽读写、删除后 lastSlotIndex 回退与 refreshDailyIfNeeded 同日幂等/跨日刷新', () => {
    deleteSlot(0);
    deleteSlot(1);
    deleteSlot(2);

    const s0 = createFreshSave(0, '零号', 'M', '0001 源深镇', 'youyalu');
    const s2 = createFreshSave(2, '二号', 'F', '0002 扇贝镇', 'huoxintu');
    saveSlot(s0);
    saveSlot(s2);

    let store = loadSaveStore();
    assert.equal(store.lastSlotIndex, 2);
    assert.equal(store.slots[0]?.playerName, '零号');
    assert.equal(store.slots[1], null);
    assert.equal(store.slots[2]?.playerName, '二号');

    // 删除当前选中槽 2，应回退到存在的槽 0
    store = deleteSlot(2);
    assert.equal(store.slots[2], null);
    assert.equal(store.lastSlotIndex, 0);

    // 同日刷新幂等，不重复加体力
    const lowStamina: SaveSlot = { ...s0, stamina: 35 };
    const sameDay = refreshDailyIfNeeded(lowStamina);
    assert.equal(sameDay.stamina, 35);

    // 跨日刷新恢复 +50 体力并重置每日签到
    const yesterdaySave: SaveSlot = {
      ...s0,
      stamina: 35,
      daily: { ...s0.daily, dateKey: '2020-01-01', signedIn: true, ivAttemptsLeft: 0 },
    };
    const refreshed = refreshDailyIfNeeded(yesterdaySave);
    assert.equal(refreshed.stamina, 85);
    assert.equal(refreshed.daily.signedIn, false);
    assert.equal(refreshed.daily.ivAttemptsLeft, 5);

    deleteSlot(0);
    store = loadSaveStore();
    assert.equal(store.lastSlotIndex, null);
  });

  test('createFreshSave 对空昵称、超长昵称、非数字趣丸号与空服务器名规范化', () => {
    const clean = createFreshSave(1, '   ', 'M', '', 'boboxiong', 'abc');
    assert.equal(clean.slotIndex, 1);
    assert.equal(clean.playerName, '小精灵师');
    assert.equal(clean.serverName, '0001 源深镇');
    assert.match(clean.quwanId, /^\d{8}$/);

    const longName = createFreshSave(0, '一二三四五六七八九十甲乙丙丁', 'F', '0007 嫩叶鹿', 'youyalu', '99887766');
    assert.equal(longName.playerName.length, 12);
    assert.equal(longName.quwanId, '99887766');
    assert.equal(longName.serverName, '0007 嫩叶鹿');
  });
});
