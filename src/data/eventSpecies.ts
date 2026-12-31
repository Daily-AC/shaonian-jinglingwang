/**
 * 2027 元旦限定原创神兽「年兽」独立活动物种池与专属技能池。
 *
 * 兼容性红线：
 * - 本文件仅合入 `SPECIES`、`PLAYABLE_SPECIES` 与 `SKILLS`，绝不并入 `ALL_SPECIES`（保持 166）
 *   或 `ALL_SKILLS`（保持 145），也不修改 Epoch-1 二进制字典 `dictionaryData.ts`。
 * - `nianshou`（#544）与 4 个元旦专属技能均走 `dictId = 0` UTF-8 溢出编解码，100% 兼容老存档。
 */

import type { SkillDef, SpeciesDef } from './types.ts';

export const EVENT_SKILLS: readonly SkillDef[] = [
  {
    id: 'suiyan_shenpao',
    name: '岁焰神咆',
    type: '火',
    category: '物理',
    power: 135,
    accuracy: 95,
    pp: 5,
    critStage: 1,
    status: { effect: 'burn', chance: 0.3 },
    description:
      '年兽招牌绝技！携岁末天火发出震天咆哮猛扑对手，容易击中要害并有 30% 几率令目标灼伤。',
    vfx: 'flame',
  },
  {
    id: 'ruiguang_dishi',
    name: '瑞光涤世',
    type: '圣',
    category: '物理',
    power: 120,
    accuracy: 999,
    pp: 10,
    cleanseSelf: true,
    statChanges: [{ target: 'enemy', stat: 'def', stages: -1, chance: 0.3 }],
    description:
      '引动新年瑞光照彻战场，必定命中目标并净化自身异常状态，有 30% 几率令对手防御下降 1 级。',
    vfx: 'holy',
  },
  {
    id: 'wanxiang_gengxin',
    name: '万象更新',
    type: '圣',
    category: '变化',
    power: 0,
    accuracy: 100,
    pp: 10,
    statChanges: [
      { target: 'self', stat: 'atk', stages: 2 },
      { target: 'self', stat: 'spd', stages: 1 },
    ],
    description: '辞旧迎新蓄势爆发！令自身攻击大幅提升 2 级、速度提升 1 级。',
    vfx: 'buff',
  },
  {
    id: 'baozhu_jingsui',
    name: '爆竹惊岁',
    type: '火',
    category: '物理',
    power: 80,
    accuracy: 100,
    pp: 15,
    priority: 1,
    description: '先制出招！如新春爆竹般疾闪突袭，抢先以炽烈火花重击对手。',
    vfx: 'flame',
  },
] as const;

export const EVENT_SPECIES: readonly SpeciesDef[] = [
  {
    id: 'nianshou',
    spriteKey: 'nianshou',
    dexId: 544,
    name: '年兽',
    types: ['火', '圣'],
    starTier: { metal: 'gold', stars: 3, label: '黄金3星' },
    radarRatios: {
      hp: 0.786,
      atk: 0.952,
      def: 0.745,
      spatk: 0.717,
      spdef: 0.731,
      spd: 0.841,
    },
    baseStats: {
      hp: 114,
      atk: 138,
      def: 108,
      spatk: 104,
      spdef: 106,
      spd: 122,
    },
    baseStageId: 'nianshou',
    isLegendary: true,
    learnset: [
      { level: 1, skillId: 'lieyan_chongfeng' },
      { level: 1, skillId: 'hudun' },
      { level: 5, skillId: 'baozhu_jingsui' },
      { level: 12, skillId: 'longzhua' },
      { level: 24, skillId: 'lieri_yanyang' },
      { level: 32, skillId: 'dizhen' },
      { level: 40, skillId: 'wanxiang_gengxin' },
      { level: 48, skillId: 'ruiguang_dishi' },
      { level: 56, skillId: 'suiyan_shenpao' },
    ],
    catchRate: 12,
    expYield: 330,
    weightKg: 136,
    heightM: 2.3,
    bio: '只在岁首钟声里现身的贺岁神兽，身披炽烈流火与圣金瑞纹。传说它驱散旧岁寒霜、护佑勇者同行，一声长啸便能点燃整片星夜。',
    obtainTip: '2027 元旦盛典限时馈赠获得（元旦期间登录即可锁定资格并免费迎回满配五品异色年兽）。',
    recommendedNature: '固执Ⅲ',
    hasShinyAsset: true,
    shinyTintFilter: 'hue-rotate(18deg) saturate(1.24) brightness(1.06)',
    shinyNote: '五皇冠鎏金瑞焰限定异色形态',
  },
] as const;

/** 拥有独立残血受伤立绘的活动限定精灵集合（与核心 HURT_SPRITE_IDS 隔离，不改核心 18 只数量） */
export const EVENT_HURT_SPRITE_IDS: ReadonlySet<string> = new Set(['nianshou']);

/** 拥有独立异色残血受伤立绘的活动限定精灵集合 */
export const EVENT_SHINY_HURT_SPRITE_IDS: ReadonlySet<string> = new Set(['nianshou']);

/** 未拥有时在图鉴总分母与缺异色列表中隐藏的限时活动物种集合 */
export const EVENT_LIMITED_SPECIES_IDS: ReadonlySet<string> = new Set(
  EVENT_SPECIES.map((sp) => sp.id),
);
