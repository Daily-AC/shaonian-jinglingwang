/**
 * 《少年精灵王》16×16 实证属性克制矩阵 + 「圣」系温和扩展
 *
 * 一手来源：
 * - research/sprites-raw.json -> type_system.matrix_16x16
 * - 7k7k 2013 原版数值矩阵图 (refs/type_chart_2013.jpg)
 * - 7k7k 2014 修订版单属性克制与状态免疫表 (refs/type_chart_2014.png)
 * - 7k7k 2014-02 双属性示例表 (refs/type_chart_dual_2014.png)
 *
 * 勘误与独特规则：
 * 1. 已校正 2014 彩图漏印：草 → 虫 = 0.5×（依据 2013 原矩阵图及 2013-04-15 官方主宠攻略）。
 * 2. 原版 7 对「攻击无效」矩阵值为 0，在伤害计算中严格转为 **固定 1 点伤害（非 0 点！）**：
 *    普→鬼、斗→鬼、毒→钢、地→飞、鬼→普、电→地、超→恶。
 * 3. 无独立「岩石」系（岩石类宠归入地系）；无「妖精」系；沿用 Gen2~5 钢系抗鬼/恶规则。
 * 4. 「圣」系为 2014-08 新增第 17 属性，原版 2014-08-30 新克制表 (667591.html) 未入 Wayback 存档，
 *    此处仅提供温和平衡扩展（攻恶/鬼 1.5×→按原版档位设为 2× 仅对恶、其余保持 1×，防恶/鬼 0.5×），
 *    并显式标注非 2014 原图实证，绝不冒充官方原表。
 */

import type { ElementType, StatusEffect } from './types.ts';

export const CORE_TYPES_16: readonly ElementType[] = [
  '普', '斗', '飞', '毒', '地', '虫', '鬼', '钢',
  '火', '水', '草', '电', '超', '冰', '龙', '恶',
] as const;

export const ALL_TYPES: readonly ElementType[] = [
  ...CORE_TYPES_16,
  '圣',
] as const;

/** 属性视觉元数据（高饱和 2013 官方克制表色系，白字深描边确保对比度清晰） */
export interface TypeMeta {
  type: ElementType;
  short: string;
  fullName: string;
  bg: string;
  border: string;
  highlight: string;
  text: string;
  cardBg: string; // 战斗斜切技能卡底色
}

export const TYPE_META: Record<ElementType, TypeMeta> = {
  普: { type: '普', short: '普', fullName: '普通系', bg: '#C89B4B', border: '#6E4A12', highlight: '#F6DF9C', text: '#FFFFFF', cardBg: '#B8893A' },
  斗: { type: '斗', short: '斗', fullName: '格斗系', bg: '#B93822', border: '#6A1C10', highlight: '#EB745D', text: '#FFFFFF', cardBg: '#C4432C' },
  飞: { type: '飞', short: '飞', fullName: '飞行系', bg: '#4E82C8', border: '#274978', highlight: '#8FB9F0', text: '#FFFFFF', cardBg: '#558ED4' },
  毒: { type: '毒', short: '毒', fullName: '毒系',   bg: '#8C3CA8', border: '#4D1B61', highlight: '#C67AE0', text: '#FFFFFF', cardBg: '#9745B3' },
  地: { type: '地', short: '地', fullName: '地面系', bg: '#B47B2B', border: '#684311', highlight: '#E5B263', text: '#FFFFFF', cardBg: '#BF8633' },
  虫: { type: '虫', short: '虫', fullName: '虫系',   bg: '#6D9519', border: '#3B5409', highlight: '#A8CF4C', text: '#FFFFFF', cardBg: '#78A31F' },
  鬼: { type: '鬼', short: '鬼', fullName: '鬼系',   bg: '#594287', border: '#2D1E4D', highlight: '#9279C4', text: '#FFFFFF', cardBg: '#644C94' },
  钢: { type: '钢', short: '钢', fullName: '钢系',   bg: '#5B84A6', border: '#2B4861', highlight: '#A8D0EC', text: '#FFFFFF', cardBg: '#50789A' },
  火: { type: '火', short: '火', fullName: '火系',   bg: '#D44817', border: '#7D2206', highlight: '#FF8A54', text: '#FFFFFF', cardBg: '#DE521F' },
  水: { type: '水', short: '水', fullName: '水系',   bg: '#1E7BC4', border: '#0D4370', highlight: '#63B5F5', text: '#FFFFFF', cardBg: '#2587D1' },
  草: { type: '草', short: '草', fullName: '草系',   bg: '#349830', border: '#175415', highlight: '#76D46F', text: '#FFFFFF', cardBg: '#3DA638' },
  电: { type: '电', short: '电', fullName: '电系',   bg: '#C28B0A', border: '#6E4C02', highlight: '#FFE066', text: '#FFFFFF', cardBg: '#D1990F' },
  超: { type: '超', short: '超', fullName: '超能系', bg: '#C93A75', border: '#731A3F', highlight: '#F781B0', text: '#FFFFFF', cardBg: '#D64580' },
  冰: { type: '冰', short: '冰', fullName: '冰系',   bg: '#2494A3', border: '#10515B', highlight: '#6FE0ED', text: '#FFFFFF', cardBg: '#33AAB9' },
  龙: { type: '龙', short: '龙', fullName: '龙系',   bg: '#4F46C4', border: '#262075', highlight: '#8F88F7', text: '#FFFFFF', cardBg: '#5B52D1' },
  恶: { type: '恶', short: '恶', fullName: '恶系',   bg: '#4E3468', border: '#241436', highlight: '#9573B8', text: '#FFFFFF', cardBg: '#462D5E' },
  圣: { type: '圣', short: '圣', fullName: '圣系',   bg: '#C47B14', border: '#6E4104', highlight: '#FFE48A', text: '#FFFFFF', cardBg: '#D48A1E' },
};

/** 实证 7 对攻击无效组合（游戏中固定造成 1 点伤害） */
export const IMMUNE_PAIRS_16: ReadonlyArray<readonly [ElementType, ElementType]> = [
  ['普', '鬼'],
  ['斗', '鬼'],
  ['毒', '钢'],
  ['地', '飞'],
  ['鬼', '普'],
  ['电', '地'],
  ['超', '恶'],
] as const;

/**
 * 完整 17×17 属性克制矩阵
 * - 前 16×16 逐格精确同步自 research/sprites-raw.json (`type_system.matrix_16x16`)
 * - 校正项：`草 → 虫 = 0.5`
 * - 「圣」系行/列：2014-08 原表未入 Wayback 存档，此处为温和扩展（不引入额外无效对，保持对核心 16 系零干扰）
 */
export const TYPE_MATRIX: Record<ElementType, Record<ElementType, number>> = {
  普: { 普: 1, 斗: 1, 飞: 1, 毒: 1, 地: 1, 虫: 1, 鬼: 0, 钢: 0.5, 火: 1, 水: 1, 草: 1, 电: 1, 超: 1, 冰: 1, 龙: 1, 恶: 1, 圣: 1 },
  斗: { 普: 2, 斗: 1, 飞: 0.5, 毒: 0.5, 地: 1, 虫: 0.5, 鬼: 0, 钢: 2, 火: 1, 水: 1, 草: 1, 电: 1, 超: 0.5, 冰: 2, 龙: 1, 恶: 2, 圣: 1 },
  飞: { 普: 1, 斗: 2, 飞: 1, 毒: 1, 地: 1, 虫: 2, 鬼: 1, 钢: 0.5, 火: 1, 水: 1, 草: 2, 电: 0.5, 超: 1, 冰: 1, 龙: 1, 恶: 1, 圣: 1 },
  毒: { 普: 1, 斗: 1, 飞: 1, 毒: 0.5, 地: 0.5, 虫: 1, 鬼: 0.5, 钢: 0, 火: 1, 水: 1, 草: 2, 电: 1, 超: 1, 冰: 1, 龙: 1, 恶: 1, 圣: 1 },
  地: { 普: 1, 斗: 1, 飞: 0, 毒: 2, 地: 1, 虫: 0.5, 鬼: 1, 钢: 2, 火: 2, 水: 1, 草: 0.5, 电: 2, 超: 1, 冰: 1, 龙: 1, 恶: 1, 圣: 1 },
  虫: { 普: 1, 斗: 0.5, 飞: 0.5, 毒: 0.5, 地: 1, 虫: 1, 鬼: 0.5, 钢: 0.5, 火: 0.5, 水: 1, 草: 2, 电: 1, 超: 2, 冰: 1, 龙: 1, 恶: 2, 圣: 1 },
  鬼: { 普: 0, 斗: 1, 飞: 1, 毒: 1, 地: 1, 虫: 1, 鬼: 2, 钢: 0.5, 火: 1, 水: 1, 草: 1, 电: 1, 超: 2, 冰: 1, 龙: 1, 恶: 0.5, 圣: 0.5 },
  钢: { 普: 1, 斗: 1, 飞: 1, 毒: 1, 地: 1, 虫: 1, 鬼: 1, 钢: 0.5, 火: 0.5, 水: 0.5, 草: 1, 电: 0.5, 超: 1, 冰: 2, 龙: 1, 恶: 1, 圣: 1 },
  火: { 普: 1, 斗: 1, 飞: 1, 毒: 1, 地: 1, 虫: 2, 鬼: 1, 钢: 2, 火: 0.5, 水: 0.5, 草: 2, 电: 1, 超: 1, 冰: 2, 龙: 0.5, 恶: 1, 圣: 1 },
  水: { 普: 1, 斗: 1, 飞: 1, 毒: 1, 地: 2, 虫: 1, 鬼: 1, 钢: 1, 火: 2, 水: 0.5, 草: 0.5, 电: 1, 超: 1, 冰: 1, 龙: 0.5, 恶: 1, 圣: 1 },
  草: { 普: 1, 斗: 1, 飞: 0.5, 毒: 0.5, 地: 2, 虫: 0.5, 鬼: 1, 钢: 0.5, 火: 0.5, 水: 2, 草: 0.5, 电: 1, 超: 1, 冰: 1, 龙: 0.5, 恶: 1, 圣: 1 },
  电: { 普: 1, 斗: 1, 飞: 2, 毒: 1, 地: 0, 虫: 1, 鬼: 1, 钢: 1, 火: 1, 水: 2, 草: 0.5, 电: 0.5, 超: 1, 冰: 1, 龙: 0.5, 恶: 1, 圣: 1 },
  超: { 普: 1, 斗: 2, 飞: 1, 毒: 2, 地: 1, 虫: 1, 鬼: 1, 钢: 0.5, 火: 1, 水: 1, 草: 1, 电: 1, 超: 0.5, 冰: 1, 龙: 1, 恶: 0, 圣: 1 },
  冰: { 普: 1, 斗: 1, 飞: 2, 毒: 1, 地: 2, 虫: 1, 鬼: 1, 钢: 0.5, 火: 0.5, 水: 0.5, 草: 2, 电: 1, 超: 1, 冰: 0.5, 龙: 2, 恶: 1, 圣: 1 },
  龙: { 普: 1, 斗: 1, 飞: 1, 毒: 1, 地: 1, 虫: 1, 鬼: 1, 钢: 0.5, 火: 1, 水: 1, 草: 1, 电: 1, 超: 1, 冰: 1, 龙: 2, 恶: 1, 圣: 1 },
  恶: { 普: 1, 斗: 0.5, 飞: 1, 毒: 1, 地: 1, 虫: 1, 鬼: 2, 钢: 0.5, 火: 1, 水: 1, 草: 1, 电: 1, 超: 2, 冰: 1, 龙: 1, 恶: 0.5, 圣: 0.5 },
  // 2014-08「圣」系原表未入 Wayback 存档，此处为温和平衡扩展（仅标注，不冒充原版实证）
  圣: { 普: 1, 斗: 1, 飞: 1, 毒: 1, 地: 1, 虫: 1, 鬼: 1, 钢: 0.5, 火: 1, 水: 1, 草: 1, 电: 1, 超: 1, 冰: 1, 龙: 1, 恶: 2, 圣: 0.5 },
};

export interface TypeEffectivenessResult {
  mult: number;
  immune: boolean;
  tag: 'strong' | 'weak' | 'immune' | 'normal';
  label: string;
}

/**
 * 计算攻击属性对单/双防御属性的综合克制倍率。
 * 双属性倍率相乘（如 冰 → 草/飞 = 4.0×；火 → 水/龙 = 0.25×；任一属性无效则 immune=true，伤害公式固定判 1 伤）。
 */
export function getTypeEffectiveness(
  atkType: ElementType,
  defTypes: readonly ElementType[],
): TypeEffectivenessResult {
  let mult = 1;
  for (const dt of defTypes) {
    const m = TYPE_MATRIX[atkType][dt];
    mult *= m;
  }

  if (mult === 0) {
    return {
      mult: 0,
      immune: true,
      tag: 'immune',
      label: '攻击无效（固定 1 伤）',
    };
  }
  if (mult >= 4) {
    return {
      mult,
      immune: false,
      tag: 'strong',
      label: '超级克制！4× 效果拔群',
    };
  }
  if (mult > 1) {
    return {
      mult,
      immune: false,
      tag: 'strong',
      label: '效果拔群',
    };
  }
  if (mult <= 0.25) {
    return {
      mult,
      immune: false,
      tag: 'weak',
      label: '效果极微弱',
    };
  }
  if (mult < 1) {
    return {
      mult,
      immune: false,
      tag: 'weak',
      label: '效果微弱',
    };
  }
  return {
    mult: 1,
    immune: false,
    tag: 'normal',
    label: '',
  };
}

/**
 * 为「战术分析」战败界面计算克制目标的最佳进攻属性列表（按倍率降序：4× 优先于 2×）。
 */
export function getBestCounterTypes(enemyTypes: readonly ElementType[]): ElementType[] {
  if (!enemyTypes || enemyTypes.length === 0) return [];
  const scored: Array<{ type: ElementType; mult: number; order: number }> = [];
  ALL_TYPES.forEach((t, idx) => {
    const { mult } = getTypeEffectiveness(t, enemyTypes);
    if (mult > 1) {
      scored.push({ type: t, mult, order: idx });
    }
  });
  scored.sort((a, b) => (b.mult !== a.mult ? b.mult - a.mult : a.order - b.order));
  return scored.map((s) => s.type);
}

/**
 * 判断目标属性是否天生免疫某异常状态（严格依据 2014 官方克制表 & 双属性表）：
 * - 火系（含鬼·火）：免疫 烧伤
 * - 草系（含草·飞）：免疫 寄生
 * - 毒系 / 钢系：免疫 中毒
 * - 冰系（含水·冰）：免疫 冰冻
 * - 鬼·火双属性（鬼火系）：免疫 烧伤 与 入魔
 */
export function isImmuneToStatus(
  defTypes: readonly ElementType[],
  status: StatusEffect,
): boolean {
  if (status === 'none') return false;
  const has = (t: ElementType) => defTypes.includes(t);

  switch (status) {
    case 'burn':
      return has('火');
    case 'leech':
      return has('草');
    case 'poison':
      return has('毒') || has('钢');
    case 'freeze':
      return has('冰');
    case 'mad':
      return has('鬼') && has('火');
    default:
      return false;
  }
}

/** 异常状态中文显示与徽章色 */
export const STATUS_META: Record<
  Exclude<StatusEffect, 'none'>,
  { label: string; bg: string; border: string; tip: string }
> = {
  burn:     { label: '烧伤', bg: '#C83B12', border: '#FFE0B2', tip: '物攻减半，回合末灼伤 1/12 体力' },
  poison:   { label: '中毒', bg: '#7E2B9E', border: '#F3D1FF', tip: '回合末损失 1/8 体力' },
  freeze:   { label: '冰冻', bg: '#1B8DA1', border: '#CCF7FF', tip: '无法行动，每回合有概率破冰' },
  leech:    { label: '寄生', bg: '#2E8A29', border: '#D2FFD0', tip: '回合末被吸取 1/8 体力给对手' },
  paralyze: { label: '麻痹', bg: '#C48A06', border: '#FFF2B2', tip: '速度减半，25% 几率无法出招' },
  confuse:  { label: '混乱', bg: '#B84A85', border: '#FFD6EB', tip: '33% 几率误伤自己' },
  mad:      { label: '入魔', bg: '#4E2A70', border: '#E4C2FF', tip: '心魔反噬 1/12 体力，受「灵魂召唤」双倍伤害' },
  bruise:   { label: '瘀伤', bg: '#9C2634', border: '#FFC7CE', tip: '回血减半，受「腥红报复」双倍伤害' },
  bind:     { label: '束缚', bg: '#5A6D1F', border: '#E5F7A3', tip: '回合末扣 1/10 体力，受「走你」双倍伤害' },
  delay:    { label: '拖延', bg: '#3B5875', border: '#CCE5FF', tip: '速度降低 35%，30% 几率延误出招' },
  sleep:    { label: '睡眠', bg: '#475569', border: '#E2E8F0', tip: '陷入沉睡 1~3 回合无法行动，随后逐渐苏醒' },
  stun:     { label: '眩晕', bg: '#B45309', border: '#FDE68A', tip: '眩晕跳过本回合出招，随后自动恢复清醒' },
};

/** 天气中文显示与战斗加成说明 */
export const WEATHER_META: Record<
  'sunny' | 'clear' | 'rain' | 'snow' | 'moon' | 'sand',
  { label: string; short: string; color: string; effectTip: string }
> = {
  sunny: { label: '烈日晴空', short: '晴', color: '#F59E0B', effectTip: '火系威力 ×1.3，水系威力 ×0.8' },
  clear: { label: '微风晴朗', short: '微风', color: '#60A5FA', effectTip: '风和日丽的趣丸岛上午，无属性偏移' },
  rain:  { label: '骤雨微凉', short: '雨', color: '#38BDF8', effectTip: '水系威力 ×1.3，火系威力 ×0.8；水、虫、钢系双防翻倍' },
  snow:  { label: '纷飞冰雪', short: '雪', color: '#67E8F9', effectTip: '冰系威力 ×1.25' },
  moon:  { label: '幽蓝月夜', short: '月', color: '#A78BFA', effectTip: '鬼系与恶系威力 ×1.25' },
  sand:  { label: '热浪沙尘', short: '沙', color: '#D97706', effectTip: '地系与钢系威力 ×1.2' },
};
