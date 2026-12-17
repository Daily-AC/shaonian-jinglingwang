import type { ElementType, SkillDef, SpeciesDef, Stats } from './types.ts';
import { hasIslandFile, ISLAND_ART } from './exp1Assets.ts';

// Source: supplied 4399 tables (page number, name, category, power, PP).
// Learn levels, secondary effect odds and descriptions are local balance choices.
type Move = [string, '物理' | '特殊' | '变化', number, number, Partial<SkillDef>?];
const down = (...stats: ('atk' | 'def' | 'spatk' | 'spdef' | 'spd')[]): Partial<SkillDef> => ({
  statChanges: stats.map((stat) => ({ stat, target: 'enemy', stages: -1 })),
});
const freeze = { status: { effect: 'freeze', chance: 0.1 } } as const;
const burn = { status: { effect: 'burn', chance: 0.15 } } as const;
const poison = { status: { effect: 'poison', chance: 0.3 } } as const;
export const ISLAND_MOVES: SkillDef[] = [];
function table(page: number, type: ElementType, vfx: SkillDef['vfx'], rows: Move[]) {
  return rows.map(([name, category, power, pp, effect], i) => {
    const id = 'tour_' + page + '_' + i;
    ISLAND_MOVES.push({
      id,
      name,
      category,
      type,
      power,
      pp,
      accuracy: 100,
      vfx,
      verified: true,
      description: power ? type + '系' + category + '攻击，威力 ' + power : '用' + name + '改变战局。',
      ...effect,
    });
    return id;
  });
}
const ice = table(416578, '冰', 'ice', [
  ['冰冻', '特殊', 40, 25, freeze],
  ['扑撞', '物理', 45, 20, freeze],
  ['雪花', '特殊', 50, 20],
  ['冻伤', '特殊', 55, 20, down('spdef', 'spd')],
  ['寒气撞', '物理', 60, 15],
  ['风雪', '特殊', 65, 15],
  ['寒冰之力', '变化', 0, 10, down('spdef', 'spd')],
  ['寒霜之镜', '变化', 0, 10, { ...down('spd'), status: { effect: 'bind', chance: 1 } }],
  ['冰域', '特殊', 90, 5, freeze],
  ['极寒冰焰', '特殊', 130, 5],
]);
const leaf = table(385534, '草', 'leaf', [
  ['粉尘', '特殊', 40, 25],
  ['草之撞', '物理', 45, 25],
  ['花粉击', '特殊', 50, 20],
  ['大吸取', '物理', 45, 20, { drain: 0.5 }],
  ['自然之撞', '物理', 65, 15, { priority: 1 }],
  ['亿万吸取', '物理', 70, 10, { drain: 0.5 }],
  ['化蝶', '物理', 80, 5, { lowHpBoost: true }],
  ['绿草之力', '变化', 0, 10, down('def', 'spdef')],
  ['寄生种子', '变化', 0, 20, { status: { effect: 'leech', chance: 1 } }],
  ['吸星大法', '物理', 80, 10, { drain: 0.5 }],
  ['漫天花雨', '物理', 120, 5],
]);
const venom = table(385524, '毒', 'shadow', [
  ['毒气', '特殊', 40, 25, poison],
  ['毒击', '物理', 45, 25],
  ['空气污染', '特殊', 50, 20],
  ['诡异毒气', '特殊', 55, 20, down('spatk', 'spd')],
  ['毒突', '物理', 60, 15],
  ['雾霾', '特殊', 65, 15],
  ['剧毒之力', '变化', 0, 10, down('spatk', 'spd')],
  ['恶毒缠身', '特殊', 90, 10, poison],
  ['毒物漫天', '特殊', 85, 10, poison],
  ['幽绿毒气', '特殊', 90, 5, { ...poison, ...down('spatk', 'spd') }],
  ['千足乱舞', '特殊', 150, 5],
]);
const fire = table(385827, '火', 'flame', [
  ['火之击打', '特殊', 35, 25, burn],
  ['火之扑击', '物理', 35, 25],
  ['火之猛击', '特殊', 45, 20, burn],
  ['烧尽', '变化', 0, 3, { status: { effect: 'burn', chance: 1 } }],
  ['燃烧之翼', '特殊', 55, 15, burn],
  ['火之扑杀', '物理', 60, 15],
  ['烈焰之力', '变化', 0, 10, down('atk', 'spdef')],
  ['火焰旋涡', '变化', 0, 5, { priority: 1, status: { effect: 'burn', chance: 1 } }],
  ['焰之舞', '特殊', 90, 5, { critStage: 1 }],
  ['爆炎之翼', '特殊', 125, 5],
]);
const fist = table(399819, '斗', 'impact', [
  ['迅猛拳', '物理', 15, 25, { multiHit: [2, 5] }],
  ['强拳', '物理', 40, 25],
  ['泰式拳', '物理', 50, 20],
  ['碎甲拳', '物理', 60, 20, down('def')],
  ['超重拳', '物理', 65, 15],
  ['罗汉神拳', '物理', 70, 15],
  ['斗士气息', '变化', 0, 10, down('def', 'spd')],
  ['武士之魂', '物理', 0, 5, {
    statChanges: [
      { target: 'self', stat: 'def', stages: -1 },
      { target: 'self', stat: 'atk', stages: 2 },
    ],
  }],
  ['格斗奥义', '物理', 90, 5, { critStage: 1 }],
  ['毁灭之拳', '物理', 60, 5, { multiHit: [2, 2] }],
]);

// 393829 lists the family together. Keep its listed powers, and treat
// nonzero damage rows printed as 变 as attacks in the live battle engine.
const rabbit = table(393829, '斗', 'impact', [
  ['连踢', '物理', 20, 15, { multiHit: [2, 5] }],
  ['沙弥拳', '物理', 40, 25],
  ['小无相功', '变化', 0, 20, down('def')],
  ['碎甲踢', '特殊', 60, 20, down('def', 'spd')],
  ['超重踢', '物理', 65, 15],
  ['猫蝉拳', '变化', 0, 10, { fixedDamage: 55 }],
  ['气功', '变化', 0, 10, down('atk', 'spd')],
  ['狡兔三窟', '变化', 0, 1, { halfHp: true }],
  ['混乱拳', '物理', 80, 10, { status: { effect: 'confuse', chance: .15 } }],
  ['地裂', '物理', 115, 5],
]);
const snow = table(389948, '冰', 'ice', [
  ['寒冷扑击', '物理', 40, 25, freeze],
  ['扑撞', '物理', 45, 20],
  ['雪花', '特殊', 50, 20],
  ['寒气撞', '物理', 60, 15],
  ['裂冰击', '物理', 60, 15, { bonusVsStatus: { effect: 'freeze', mult: 2 } }],
  ['寒冰扑击', '物理', 70, 15, freeze],
  ['冰霜之力', '变化', 0, 15, down('atk', 'spd')],
  ['冰霜震击', '物理', 85, 10, down('def')],
  ['绝对零度', '变化', 0, 1, { status: { effect: 'freeze', chance: 1 } }],
  ['冰冰撞', '物理', 120, 5, { status: { effect: 'bind', chance: .1 } }],
]);

// The original card used 522, already assigned to 诸葛亮. Use 543 in this catalog.
// Epoch 1 must still encode xueshenwei as a string so legacy readers can open new saves.
const SNOW_GUARD_DEX = 543;
type Key = keyof typeof ISLAND_ART;
export const AWAKENINGS: readonly [string, string][] = [
  ['feifeitouling', 'feifeiwang'],
  ['juanjuanmao', 'orig_382'],
  ['jianjiashou', 'orig_184'],
  ['nainaihua', 'orig_204'],
  ['cilijuxie', 'ciligange'],
  ['shandianliequan', 'orig_167'],
  ['orig_059', 'lianpaoyu'],
  ['orig_061', 'orig_192'],
  ['orig_076', 'orig_434'],
  ['wushitanglang', 'orig_147'],
  ['xueweishi', 'xueshenwei'],
  ['orig_081', 'orig_228'],
];
type Six = [number, number, number, number, number, number];
function stats([hp, atk, def, spatk, spdef, spd]: Six): Stats {
  return { hp, atk, def, spatk, spdef, spd };
}
// Calibrated estimates from the supplied species audit. For the forms
// with 4399 charts, ratios are measured on those charts (no numeric base stats).
function pet(
  id: Key,
  name: string,
  type: ElementType,
  values: Six,
  moves: string[],
  fallback: string,
  radar?: Six,
): SpeciesDef {
  const parent = AWAKENINGS.find((pair) => pair[1] === id)?.[0];
  const dream = ['orig_161', 'orig_162', 'orig_400'].includes(id);
  const art = ISLAND_ART[id];
  return {
    id,
    name,
    types: [type],
    dexId: id === 'xueshenwei' ? SNOW_GUARD_DEX : Number(id.slice(5)),
    spriteKey: hasIslandFile('sprites/' + art + '.png') ? art : fallback,
    baseStageId: parent ?? id,
    isMega: Boolean(parent),
    hasShinyAsset: false,
    starTier: id === 'xueshenwei'
      ? { metal: 'gold', stars: 1, label: '黄金1星' }
      : id === 'orig_400'
      ? { metal: 'silver', stars: 1, label: '白银1星' }
      : parent || id === 'orig_025' || id === 'orig_026'
      ? { metal: 'silver', stars: 3, label: '白银3星' }
      : ['orig_033', 'orig_034', 'orig_035', 'orig_082', 'orig_083'].includes(id)
      ? { metal: 'bronze', stars: 1, label: '青铜1星' }
      : { metal: 'bronze', stars: 3, label: '青铜3星' },
    baseStats: stats(values),
    radarRatios: stats(radar ?? values.map((n) => n / 145) as Six),
    learnset: moves.map((skillId, i) => ({ level: 1 + i * 6, skillId })),
    catchRate: parent ? 35 : 90,
    expYield: parent ? 261 : 175,
    weightKg: 42,
    heightM: 1.3,
    recommendedNature: '平常',
    bio: name + '擅长用' + type + '系招式迎战。',
    obtainTip: parent ? '在19号公路向张博士挑战觉醒试炼。' : dream ? '在幻梦红圈里相遇。' : '在环岛公路的草丛里相遇。',
  };
}
function young(id: Key, name: string, type: ElementType, values: Six, moves: string[], fallback: string, evolvesTo: string) {
  return { ...pet(id, name, type, values, moves, fallback), evolvesTo, evolveLevel: 28, expYield: 100 };
}
export const EXP1_SPECIES: SpeciesDef[] = [
  young(
    'orig_029',
    '小电犬',
    '电',
    [65, 65, 69, 87, 79, 81],
    ['dianguang_shihuo', 'jisu_shexian', 'shiwan_fute'],
    'shandianliequan',
    'shandianliequan',
  ),
  young('orig_060', '毛头燕', '飞', [62, 88, 65, 88, 65, 84], ['fengji', 'jisu_shexian', 'kongqi_zhan'], 'kongka', 'orig_061'),
  young(
    'orig_075',
    '小袋鼠',
    '斗',
    [70, 86, 68, 42, 52, 59],
    ['zhuanao', 'geshan_daniu', 'ningshen'],
    'haodouxiong',
    'orig_076',
  ),
  young('orig_078', '雪毛球', '冰', [63, 77, 62, 86, 87, 77], ['bingzhui', 'mantian_piaoxue', 'hudun'], 'kele', 'xueweishi'),
  young('orig_080', '小毒虫', '毒', [65, 75, 87, 84, 63, 79], ['duqi', 'judu', 'du_shang_jiadu'], 'heizichong', 'orig_081'),
  pet(
    'orig_059',
    '炮弹鱼',
    '水',
    [95, 63, 76, 98, 97, 68],
    ['zhuanao', 'shuizhi_nuzhua', 'fuchou_yizhi', 'shuiqiang'],
    'lianpaoyu',
  ),
  pet('orig_061', '侠客燕', '飞', [89, 91, 73, 91, 80, 107], [
    'fengji',
    'jisu_shexian',
    'hudun',
    'kongqi_zhan',
    'zhoulang_zhihun',
  ], 'fukongyi'),
  pet('orig_076', '连踢袋鼠', '斗', [99, 124, 95, 60, 74, 84], [
    'zhuanao',
    'nani',
    'geshan_daniu',
    'ningshen',
    'zhendang_zhongji',
    'qiankun_po',
  ], 'haodouxiong'),
  pet('orig_081', '剧毒蜈蚣', '毒', [87, 84, 87, 94, 98, 84], [
    'duqi',
    'ziwo_fuyuan',
    'du_shang_jiadu',
    'jingshen_qiangnian',
    'judu',
  ], 'duzhuzhu'),
  pet('orig_147', '龙牙刀螂', '虫', [90, 115, 90, 105, 115, 108], [
    'chongyao',
    'shufu_zhiyan',
    'chelun_zhua',
    'chonghuang_wange',
  ], 'wushitanglang'),
  pet('orig_167', '雷霆战犬', '电', [92, 92, 98, 119, 109, 112], [
    'dianguang_shihuo',
    'jisu_shexian',
    'shiwan_fute',
    'dianci_pao',
  ], 'shandianliequan'),
  pet('orig_184', '硬甲龙', '地', [110, 99, 113, 95, 92, 113], [
    'dizhibo',
    'zhuangji',
    'dadi_xuanwo',
    'shachen_bao',
    'tisitan_zhinu',
  ], 'jianjiashou'),
  pet('orig_192', '青羽大鹏', '飞', [104, 107, 85, 107, 93, 126], [
    'zhuanao',
    'xuqi',
    'kongqi_zhan',
    'zhoulang_zhihun',
    'fengbao_qinxi',
  ], 'feiyibao'),
  pet('orig_204', '露露蔷薇', '草', [98, 105, 95, 105, 107, 112], leaf, 'nainaihua', [.67, .75, .69, .76, .8, .60]),
  pet('orig_228', '毒千足', '毒', [102, 97, 101, 110, 115, 97], venom, 'jixiewuduxie', [.73, .72, .62, .70, .59, .72]),
  pet('orig_382', '焰猞猁', '火', [96, 119, 92, 121, 92, 103], fire, 'juanjuanmao', [.74, .76, .65, .71, .63, .74]),
  pet('orig_434', '武士袋鼠', '斗', [116, 140, 115, 69, 86, 102], fist, 'mandouxiongmao', [.77, .80, .68, .64, .62, .77]),
  pet('xueshenwei', '雪神卫', '冰', [105, 103, 115, 112, 118, 103], ice, 'xueweishi', [.72, .70, .69, .79, .78, .73]),
  young(
    'orig_025',
    '温河马',
    '水',
    [86, 55, 77, 87, 96, 50],
    ['shuiqiang', 'hudun', 'gaoya_shuipao', 'haixiao'],
    'bobo',
    'orig_026',
  ),
  pet(
    'orig_026',
    '河马老大',
    '水',
    [107, 67, 97, 110, 119, 65],
    ['shuiqiang', 'hudun', 'haiyang_botao', 'haixiao'],
    'boboxiong',
  ),
  {
    ...young(
      'orig_033',
      '蜥蜥',
      '草',
      [65, 59, 53, 54, 58, 41],
      ['zhicai', 'guanghe_zuoyong', 'tengman_shufu'],
      'youyalu',
      'orig_034',
    ),
    evolveLevel: 16,
  },
  {
    ...young(
      'orig_034',
      '水草蜥',
      '草',
      [78, 72, 66, 66, 68, 49],
      ['xiaoye_xiqu', 'ziran_laolong', 'feiye_kuaidao'],
      'nenyelu',
      'orig_035',
    ),
    evolveLevel: 32,
  },
  pet(
    'orig_035',
    '绿岩蜥怪',
    '草',
    [88, 81, 76, 75, 78, 56],
    ['feiye_kuaidao', 'guanghe_zuoyong', 'xuqi', 'xiaoye_xiqu'],
    'huaguanlu',
  ),
  {
    ...young('orig_042', '腾腾', '地', [64, 73, 71, 38, 49, 41], ['zhuangji', 'xuqi', 'dizhen'], 'zuandishu', 'orig_043'),
    evolveLevel: 16,
  },
  {
    ...young(
      'orig_043',
      '图腾小子',
      '地',
      [79, 94, 93, 44, 60, 51],
      ['xiaodiji', 'picao_rouhou', 'dizhen', 'ningshen'],
      'jianjiashou',
      'orig_044',
    ),
    evolveLevel: 32,
  },
  pet(
    'orig_044',
    '图腾勇士',
    '地',
    [96, 115, 108, 51, 74, 60],
    ['dizhen', 'zhuanao', 'shanggu_xuemai', 'dizhibo'],
    'jianjiashou',
  ),
  young(
    'orig_082',
    '蛮火牛',
    '火',
    [55, 61, 47, 65, 51, 56],
    ['jisu_shexian', 'xuqi', 'baolie_nuyan'],
    'huofuxiong',
    'orig_083',
  ),
  pet(
    'orig_083',
    '火爆牛',
    '火',
    [73, 83, 65, 90, 70, 73],
    ['huomiao', 'zhuangji', 'ningshen', 'xuqi', 'shanggu_xuemai'],
    'huopushou',
  ),
  {
    ...young(
      'orig_140',
      '小火狐',
      '火',
      [54, 54, 46, 82, 59, 75],
      ['huomiao', 'lieri_yanyang', 'ziwo_fuyuan', 'jingshen_qiangnian'],
      'juanjuanmao',
      'orig_141',
    ),
    evolveLevel: 34,
  },
  pet(
    'orig_141',
    '焰火狐',
    '火',
    [71, 73, 64, 113, 82, 103],
    ['diyu_zhanche', 'lieri_yanyang', 'xuqi', 'baolie_nuyan'],
    'yanjingtu',
  ),
  {
    ...young(
      'orig_196',
      '霜珠儿',
      '冰',
      [61, 49, 54, 83, 60, 62],
      ['bingshuang_zhiwu', 'mantian_piaoxue', 'chaoneng_bingfeng'],
      'kele',
      'orig_197',
    ),
    evolveLevel: 34,
  },
  pet(
    'orig_197',
    '霜浮萍',
    '冰',
    [81, 67, 72, 114, 84, 85],
    ['xuanbing_sanjie', 'ningshen', 'chaoneng_bingfeng', 'xuqi'],
    'kelebing',
  ),
  pet('orig_400', '雪娃娃', '冰', [82, 62, 72, 128, 91, 94], snow, 'kele', [.71, .73, .6, .77, .62, .73]),
  { ...young('orig_410', '蒙面丸', '斗', [62, 92, 56, 38, 54, 76], rabbit, 'haodouxiong', 'orig_411'), evolveLevel: 26 },
  pet('orig_411', '侠盗兔', '斗', [82, 124, 74, 48, 70, 101], rabbit, 'mandouxiongmao', [.77, .73, .71, .59, .52, .74]),
  young('orig_058', '子弹鱼', '水', [74, 84, 79, 70, 65, 79], ['shuiqiang', 'liushui_zhili', 'hudun'], 'bobo', 'orig_059'),
  young(
    'orig_069',
    '小钢鲨',
    '钢',
    [71, 69, 94, 45, 68, 38],
    ['fatiao_memeda', 'picao_rouhou', 'tiewei'],
    'gangchilongyu',
    'orig_070',
  ),
  pet('orig_070', '钢戟鲨', '钢', [94, 91, 122, 60, 90, 44], [
    'fatiao_memeda',
    'jisu_shexian',
    'xuanfeng_zhuan',
    'duanzui_zhiren',
  ], 'gangchilongyu'),
  {
    ...young(
      'orig_161',
      '蛰尾蟒',
      '毒',
      [58, 52, 62, 73, 74, 61],
      ['judu_zhiyi', 'zhuanao', 'sadan_qiyue', 'duren_zhan'],
      'dukuoyu',
      'orig_162',
    ),
    evolveLevel: 34,
  },
  pet(
    'orig_162',
    '毒斑蟒',
    '毒',
    [79, 68, 80, 96, 95, 79],
    ['duren_zhan', 'judu_zhiyi', 'sadan_qiyue', 'fentian_judu'],
    'duwoniu',
  ),
];

// Party skill inheritance must match on both sides of PvP, including lab-only paths.
export function preEvolutionMap(forms: readonly SpeciesDef[]) {
  const parents = new Map<string, string[]>();
  function add(base: string, target?: string) {
    if (!target) return;
    const list = parents.get(target) ?? [];
    if (!list.includes(base)) list.push(base);
    parents.set(target, list);
  }
  for (const s of forms) {
    add(s.id, s.evolvesTo);
    add(s.id, s.megaTo);
  }
  for (const [base, mega] of AWAKENINGS) add(base, mega);
  return parents;
}
