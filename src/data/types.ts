/**
 * 《少年精灵王 · 重逢版》核心严格类型定义
 * 所有基础枚举与数据结构均严格依据 2013–2014 一手档案（research/sprites-raw.json, mechanics-and-ui.md, lore-world-maps.md）。
 */

/** 16 基础实证属性 + 2014 暑期新增「圣」系（共 17 系，无独立岩石/妖精系） */
export type ElementType =
  | '普'
  | '斗'
  | '飞'
  | '毒'
  | '地'
  | '虫'
  | '鬼'
  | '钢'
  | '火'
  | '水'
  | '草'
  | '电'
  | '超'
  | '冰'
  | '龙'
  | '恶'
  | '圣';

/** 技能三大分类 */
export type SkillCategory = '物理' | '特殊' | '变化';

/**
 * 异常状态（含原版实证特色状态：入魔 / 瘀伤 / 束缚 / 拖延）
 * - burn: 烧伤（火/鬼火免疫；物攻减半 + 回合末扣血）
 * - poison: 中毒（毒/钢免疫；回合末扣血）
 * - freeze: 冰冻（冰/水冰免疫；无法行动，每回合有概率解冻或受火技解冻）
 * - leech: 寄生（草/草飞免疫；回合末吸取 1/8 最大 HP 给对手）
 * - paralyze: 麻痹（速度降至 50%，25% 几率无法行动）
 * - confuse: 混乱（持续 2~4 回合，33% 几率误伤自己）
 * - mad: 入魔（原版特色！鬼火免疫；配合「灵魂召唤」触发 2× 伤害，且回合末受心魔反噬并降低命中稳定性）
 * - bruise: 瘀伤（原版特色！削弱 50% 回复效果，配合「腥红报复」触发 2× 伤害）
 * - bind: 束缚（原版特色！回合末持续扣 1/10 HP，配合「走你」触发 2× 伤害）
 * - delay: 拖延（原版特色！速度降低 35%，有 30% 几率行动延误跳过回合）
 * - sleep: 睡眠（1~3 回合无法行动，每回合有概率苏醒）
 * - stun: 眩晕（跳过当前 1 回合后自动恢复）
 */
export type StatusEffect =
  | 'none'
  | 'burn'
  | 'poison'
  | 'freeze'
  | 'leech'
  | 'paralyze'
  | 'confuse'
  | 'mad'
  | 'bruise'
  | 'bind'
  | 'delay'
  | 'sleep'
  | 'stun';

/** 战斗/场景天气类型（对应血条正中天气槽） */
export type WeatherType = 'sunny' | 'clear' | 'rain' | 'snow' | 'moon' | 'sand';

/** 场景地形类型（决定原地压暗战斗时的悬浮圆台外观） */
export type TerrainType =
  | 'grass'
  | 'sand'
  | 'ice'
  | 'arena'
  | 'tech'
  | 'lotus'
  | 'volcano'
  | 'wood';

/** 场景氛围粒子类型 */
export type AmbienceType =
  | 'sunmotes'
  | 'petals'
  | 'snow'
  | 'steam'
  | 'bamboo'
  | 'sparks'
  | 'confetti'
  | 'stars'
  | 'dust'
  | 'none';

/** BGM 音源模式（original=实录母带 MP3，synth=内置合成器） */
export type BgmSource = 'original' | 'synth';

/** BGM 曲风标识 */
export type MusicTrackId =
  | 'splash'
  | 'home'
  | 'town'
  | 'route'
  | 'hotspring'
  | 'battle'
  | 'boss'
  | 'gym'
  | 'victory';

/** 音效标识 */
export type SfxId =
  | 'click'
  | 'hover'
  | 'step'
  | 'warp'
  | 'dialogue'
  | 'attack'
  | 'hit'
  | 'crit'
  | 'superEffective'
  | 'immune'
  | 'buff'
  | 'heal'
  | 'ballThrow'
  | 'ballShake'
  | 'catchSuccess'
  | 'levelUp'
  | 'evolve'
  | 'badge'
  | 'coin'
  | 'rouletteTick'
  | 'rouletteWin'
  | 'splashDuck'
  | 'healMachine'
  | 'ballOpen'
  | 'turnBanner'
  | 'hitstopBoom'
  | 'heartPop'
  | 'questUnlock'
  | 'errorBuzz'
  | 'pickupSweep'
  | 'pageFlip'
  | 'shutterWipe'
  | 'victoryFanfare';

/** 技能 Canvas 视觉特效分类 */
export type SkillVfxType =
  | 'flame'
  | 'water'
  | 'leaf'
  | 'ice'
  | 'bolt'
  | 'slash'
  | 'shadow'
  | 'rock'
  | 'steel'
  | 'wind'
  | 'psychic'
  | 'dragon'
  | 'holy'
  | 'impact'
  | 'buff'
  | 'shield'
  | 'heal'
  | 'toxic'
  | 'bug';

/** 六维能力键名 */
export type StatKey = 'hp' | 'atk' | 'def' | 'spatk' | 'spdef' | 'spd';

/** 六维数值表 */
export type Stats = Record<StatKey, number>;

/** 战斗内能力等级升降（HP 不参与阶数升降，范围 -6 ~ +6） */
export type BattleStatKey = Exclude<StatKey, 'hp'>;
export type StatStages = Record<BattleStatKey, number>;

/** 物种稀有度星级（9 档：青铜/白银/黄金 1~3 星） */
export interface StarTier {
  metal: 'bronze' | 'silver' | 'gold';
  stars: 1 | 2 | 3;
  label: string;
}

/** 技能能力升降词条 */
export interface SkillStatChange {
  target: 'self' | 'enemy';
  stat: BattleStatKey;
  stages: number;
  chance?: number; // 0~1，默认 1
}

/** 技能定义 */
export interface SkillDef {
  id: string;
  name: string;
  type: ElementType;
  category: SkillCategory;
  power: number;
  accuracy: number; // 1~100，0 或 999 表示必中
  pp: number;
  description: string;
  vfx: SkillVfxType;
  /** 先制度（默认 0，先制技为 +1 或 +2，反击技可为 -1） */
  priority?: number;
  /** 能力等级变化 */
  statChanges?: SkillStatChange[];
  /** 附加异常状态 */
  status?: {
    effect: Exclude<StatusEffect, 'none'>;
    chance: number; // 0~1
    target?: 'enemy' | 'self';
  };
  /** 吸血比例（如 0.5 表示回复造成伤害的 50%） */
  drain?: number;
  /** 回复自身最大 HP 比例（如 0.5 表示回复 50%） */
  healRatio?: number;
  /** 净化自身异常状态 */
  cleanseSelf?: boolean;
  /** 反击双倍返伤（如「复仇意志」「汉莫拉比」；若对手用变化技则固定 1 伤） */
  counter?: 'any' | 'physical';
  /** 固定扣除目标当前血量比例（如花冠鹿「制裁」打 1/2 血，下限 1） */
  halfHp?: boolean;
  /** 固定伤害（如「泯灭」40、「灵魂干涉」无视防御） */
  fixedDamage?: number;
  /** 平分双方当前 HP（如「同生共死」） */
  equalizeHp?: boolean;
  /** 无法致死（如「赎罪之境」至少留 1 HP） */
  leaveOneHp?: boolean;
  /** 开启护盾/圣盾回合数 */
  shield?: {
    kind: 'guard' | 'holy' | 'focus' | 'charge';
    turns: number;
    reduceRatio: number; // 减伤比例，例如 0.45
  };
  /** 会心一击阶数（0 普通，1 高会心 25%，2 必暴 100%） */
  critStage?: 0 | 1 | 2;
  /** 改变战斗天气 */
  weather?: WeatherType;
  /** 对指定异常状态目标伤害翻倍（如「走你」→束缚、「腥红报复」→瘀伤、「灵魂召唤」→入魔、「凌冰环」→冰冻、「麻痹电斩」→麻痹、「毒上加毒」→中毒） */
  bonusVsStatus?: {
    effect: Exclude<StatusEffect, 'none'>;
    mult: number;
    drainOnBonus?: number;
  };
  /** 多段攻击次数提示（例如 [2, 3]） */
  multiHit?: [number, number];
  /** 反冲伤害比例（基于造成伤害，如 0.25） */
  recoil?: number;
  /** 削减目标全部技能 1 点 PP */
  drainPp?: number;
  /** 残血增伤（HP 越低威力越高，如「虫皇的挽歌」） */
  lowHpBoost?: boolean;
  /** 反转自身被削弱的能力等级 */
  invertDebuffs?: boolean;
  /** 是否为一手存档实证原版技能名 */
  verified?: boolean;
}

/** 升级习得技能条目 */
export interface LearnsetEntry {
  level: number;
  skillId: string;
}

/** 精灵物种静态定义 */
export interface SpeciesDef {
  /** 对应 public/assets/sprites/<key>.png 的精确键名 */
  id: string;
  spriteKey: string;
  /** 官方图鉴编号（1~488） */
  dexId: number;
  name: string;
  types: [ElementType] | [ElementType, ElementType];
  starTier: StarTier;
  /** 六维雷达图比例（直接取自 7k7k 图鉴卡像素实测，0~1） */
  radarRatios: Stats;
  /** 种族值（经 Lv.100 实机锚点校准） */
  baseStats: Stats;
  /** 常规升级进化目标 */
  evolvesTo?: string;
  evolveLevel?: number;
  /** 超进化目标（需消耗超进化晶核或仪式触发） */
  megaTo?: string;
  /** 该进化链的幼体基础形态 ID（用于背包「幼体 / 最高形态」外观切换） */
  baseStageId: string;
  /** 是否为超进化形态 */
  isMega?: boolean;
  /** 是否为神兽/传说/世界BOSS */
  isLegendary?: boolean;
  /** 升级技能表 */
  learnset: LearnsetEntry[];
  /** 基础捕捉率（3~255，越大越容易抓） */
  catchRate: number;
  /** 基础经验产出 */
  expYield: number;
  /** 体重 (kg) 与身高 (m) */
  weightKg: number;
  heightM: number;
  /** 图鉴简介 */
  bio: string;
  /** 获取方式提示 */
  obtainTip: string;
  /** 推荐性格 */
  recommendedNature: string;
  /** 是否存在独立的 <spriteKey>_shiny.png 透明异色图 */
  hasShinyAsset: boolean;
  /** 无独立异色图时的 CSS 滤镜兜底（如紫火火爆兔、棕色波波熊） */
  shinyTintFilter?: string;
  /** 异色形态说明 */
  shinyNote?: string;
  /** 创角三选一展示用 1~5 星评分（仅御三家） */
  starterStars?: Stats;
}

/** 可选融合/词条扩展骨架（老档缺省为 undefined，零字节开销、零影响既有逻辑） */
export interface PetAffix {
  id: string;
  lv: number;
}

export interface PetRogueFusionMeta {
  gen?: number;
  pA?: number | string;
  pB?: number | string;
  passives?: string[];
  affixes?: PetAffix[];
  mut?: number;
  awake?: number;
}

/** 玩家拥有的精灵实例 */
export interface SpriteInstance {
  uid: string;
  speciesId: string;
  nickname?: string;
  level: number;
  /** 当前等级内经验值（或相对当前级起点的累积值；升级时扣除所需经验） */
  exp: number;
  gender: 'M' | 'F';
  hp: number;
  /** 个体值（天赋），每项 0~31 */
  ivs: Stats;
  /** 努力值（学习力），每项 0~255，总计上限 510（5 EV = 1 能力，1 EV = 1 战力） */
  evs: Stats;
  /** 性格名称（如 '平常' | '固执' | '固执Ⅱ' | '固执Ⅲ'） */
  nature: string;
  /** 品阶皇冠（1~5；5 品 = 4 金 + 1 彩 = 异色稀有形态） */
  crownGrade: 1 | 2 | 3 | 4 | 5;
  /** 是否为异色稀有形态 */
  isShiny: boolean;
  /** 外观展示形态 ID（支持 Lv.100 切换显示幼体萌态！） */
  displaySpeciesId?: string;
  /** 当前装备的 1~4 个主动技能 ID */
  skillIds: string[];
  /** 各技能当前剩余 PP */
  skillPps: Record<string, number>;
  /** 已掌握的全部技能池（供技能唤醒仪自由替换） */
  learnedSkillIds: string[];
  /** 六芒星护符盘（固定 6 槽，null 表示空槽） */
  charms: (string | null)[];
  /** 是否为主宠（原版铁律：不可放回仓库！） */
  isStarter?: boolean;
  /** 亲密度（0~5 红心） */
  friendship?: number;
  caughtMap?: string;
  caughtDate?: string;
  /** 可选融合/词条扩展（老档缺省 undefined，零字节开销） */
  rf?: PetRogueFusionMeta;
}

/** 15 张可探索地图 ID（含源深镇 · 精灵庄园） */
export type MapId =
  | 'home'
  | 'manor'
  | 'route11'
  | 'shanbei'
  | 'gym_victory'
  | 'lanxing'
  | 'qijie'
  | 'chunlei'
  | 'gym_forest'
  | 'route15'
  | 'eco_bamboo'
  | 'eco_ice'
  | 'battle_center'
  | 'gym_steel'
  | 'shenshou'
  | import('./exp1Assets.ts').IslandId;

/** 严格限定的 NPC 与道馆馆主立绘键名 */
export type NpcKey =
  | 'xiaowu'
  | 'mo'
  | 'emily'
  | 'jiggs'
  | 'celia'
  | 'drzhang'
  | 'drj'
  | 'bill'
  | 'nicola'
  | 'mark'
  | 'sean'
  | 'allen'
  | 'jenny'
  | 'rock'
  | typeof import('./exp1Assets.ts').LEADERS[number]
  | 'gym_ourola';

/** 传送阵类型 */
export type PortalKind = 'wild' | 'vs' | 'gym' | 'warp';

/** 地图传送阵定义（960×560 逻辑坐标系） */
export interface PortalDef {
  id: string;
  label: string;
  kind: PortalKind;
  x: number;
  y: number;
  radius: number;
  targetMap: MapId;
  targetX: number;
  targetY: number;
  color: string;
  requiresBadgeCount?: number;
  lockedHint?: string;
}

/** NPC 交互动作类型 */
export type NpcActionType =
  | 'dialogue'
  | 'gym'
  | 'quest'
  | 'heal'
  | 'shop'
  | 'stamp_exchange'
  | 'mega_lab'
  | 'home_workshop'
  | 'quiz'
  | 'tianji'
  | 'brawl'
  | 'illusion'
  | 'tower'
  | 'king_war'
  | 'boss_challenge'
  | 'museum'
  | 'island';

/** 地图 NPC 定义 */
export interface NpcDef {
  id: string;
  name: string;
  title: string; // 如 '<道馆馆主>' '<大善人>' '<劲敌>'
  npcKey: NpcKey;
  x: number;
  y: number;
  facing?: 'left' | 'right';
  action: NpcActionType;
  gymId?: string;
  bossSpeciesId?: string;
  bossLevel?: number;
  quote: string;
  lines: DialogueLine[];
  badgeHint?: string;
}

/** 野外明雷刷怪定义 */
export interface WildSpawnDef {
  speciesId: string;
  minLevel: number;
  maxLevel: number;
  weight: number;
  /** 异色（5品彩虹环）刷新概率，生态区显著提高 */
  shinyChance?: number;
  /** 可选固定巡逻锚点（否则在安全区随机分布） */
  anchor?: { x: number; y: number };
}

/** 地图可点击彩蛋定义 */
export interface MapEasterEggDef {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  text: string;
  rewardPearls?: number;
  rewardStamps?: number;
}

/** 地图可行走安全区（960×560 逻辑坐标） */
export interface WalkBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** 可选多边形顶点（若提供则同时约束点在多边形内） */
  polygon?: Array<{ x: number; y: number }>;
  /** 禁止踏入的障碍矩形 */
  blocked?: Array<{ x: number; y: number; w: number; h: number }>;
}

/** 场景功能交互热点（如庄园召唤阵、厨房、游艺板、果园） */
export interface MapHotspotDef {
  id: string;
  label: string;
  subtitle?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  radius?: number;
  color?: string;
  action: 'summon_altar' | 'manor_cook' | 'manor_games' | 'manor_farm' | string;
}

/** 地图可点击展示精灵（如神兽山顶法阵悬浮的夏鲁鲁与传说试炼） */
export interface MapDisplaySprite {
  id: string;
  speciesId: string;
  label: string;
  level: number;
  x: number;
  y: number;
  scale?: number;
  isBoss?: boolean;
  isShiny?: boolean;
}

/** 地图静态定义 */
export interface MapDef {
  id: MapId;
  name: string;
  subtitle: string;
  regionTag: string;
  bgImage: string;
  musicTrack: MusicTrackId;
  terrain: TerrainType;
  weather: WeatherType;
  ambience: AmbienceType;
  walkBounds: WalkBounds;
  spawnPoint: { x: number; y: number };
  portals: PortalDef[];
  npcs: NpcDef[];
  wildSpawns: WildSpawnDef[];
  maxVisibleWild: number;
  wildAnchors?: Array<{ x: number; y: number }>;
  /** 是否允许城镇明雷点击进入幻梦空间捕捉 */
  isTownDreamCatch?: boolean;
  /** 世界大地图上的百分比定位（0~100，精准对齐 2013 趣丸岛拓扑） */
  worldMapPos: { x: number; y: number };
  /** 是否在世界大地图显示快捷入口图标 */
  showOnWorldMap: boolean;
  worldMapCategory: 'home' | 'town' | 'route' | 'eco' | 'center' | 'legend' | 'gym';
  /** 15 号公路露天温泉池区域（进入自动头顶小黄鸭冒泡挂机得经验！） */
  hotSpringRect?: { x: number; y: number; w: number; h: number };
  /** 场景可点击趣味互动点/彩蛋 */
  easterEggs?: MapEasterEggDef[];
  /** 场景常驻功能交互热点（如庄园召唤阵/厨房/游艺板/果园） */
  hotspots?: MapHotspotDef[];
  /** 场景定点悬浮/镇守精灵（可直接点击挑战与收服） */
  displaySprites?: MapDisplaySprite[];
  /** 进入场景顶部提示 */
  arrivalTip?: string;
}

/** 对话选项 */
export interface DialogueChoice {
  label: string;
  sublabel?: string;
  flag?: string;
  value?: string;
  titleReward?: string;
  rewardItems?: Array<{ itemId: string; count: number }>;
  replyLines?: DialogueLine[];
}

/** 单条剧情对话 */
export interface DialogueLine {
  speaker: string;
  speakerTitle?: string;
  npcKey?: NpcKey | 'player' | 'narrator';
  text: string;
  mood?: 'normal' | 'happy' | 'serious' | 'excited' | 'shock';
  choices?: DialogueChoice[];
}

/** 道馆挑战精灵配置 */
export interface GymTeamMember {
  speciesId: string;
  level: number;
  isShiny?: boolean;
  customSkills?: string[];
}

/** 可深度挑战的道馆定义 */
export interface GymDef {
  id: string;
  order: number;
  name: string;
  city: string;
  mapId: MapId;
  leaderName: string;
  leaderTitle: string;
  npcKey: NpcKey;
  faction: 'illuminati' | 'elite'; // 光照会 vs 极英团
  element: ElementType;
  badgeId: string;
  badgeName: string;
  badgeColor: string;
  aceSpeciesId: string;
  recommendedLevel: number;
  quote: string;
  bio: string;
  introLines: DialogueLine[];
  victoryLines: DialogueLine[];
  defeatLines: DialogueLine[];
  team: GymTeamMember[];
  rewardPearls: number;
  rewardStamps: number;
  rewardItems?: Array<{ itemId: string; count: number }>;
  /** 原版剧情道馆战禁止使用道具与逃跑 */
  forbidItemsAndRun: boolean;
}

/** 24 道馆完整历史纪念名录条目 */
export interface GymArchiveEntry {
  order: number;
  gymName: string;
  city: string;
  leader: string;
  faction: '光照会·初代' | '极英团·二代';
  aceSprite: string;
  megaSprite: string;
  element: ElementType;
  badgeName: string;
  playableGymId?: string;
}

/** 主线任务步骤定义（8 幕完整剧情） */
export interface QuestStepDef {
  id: string;
  act: number;
  chapterCode: string; // 如 '引子' '序章' '第1章' '第2章第7节'
  title: string;
  summary: string;
  objective: string;
  targetMap: MapId;
  targetNpcId?: string;
  /** 触发条件说明 */
  condition:
    | { type: 'talk'; npcId: string }
    | { type: 'visit'; mapId: MapId }
    | { type: 'catch_count'; count: number }
    | { type: 'badge'; badgeId: string }
    | { type: 'mega_evolve' }
    | { type: 'defeat_boss'; speciesId: string }
    | { type: 'choice'; flag: string };
  introDialogue: DialogueLine[];
  completeDialogue: DialogueLine[];
  rewards: {
    pearls: number;
    stamps?: number;
    expAll?: number;
    items?: Array<{ itemId: string; count: number }>;
    /** 触发第 2 章原版福利：赠送克制初始主宠的第二只主宠！ */
    grantCounterStarter?: boolean;
  };
}

/** 道具分类 */
export type ItemCategory = 'ball' | 'heal' | 'growth' | 'special';

/** 道具定义 */
export interface ItemDef {
  id: string;
  name: string;
  category: ItemCategory;
  pricePearls: number;
  priceStamps?: number;
  description: string;
  accentColor: string;
  /** 捕捉球倍率（大师球为 999） */
  catchBonus?: number;
  guaranteedCatch?: boolean;
  /** 回血量或回血比例 */
  healHp?: number;
  healRatio?: number;
  /** 恢复全部技能 PP 点数 */
  restorePp?: number;
  /** 解除所有异常状态 */
  cureStatus?: boolean;
  /** 甜甜圈经验值 */
  expAmount?: number;
  /** 品质胶囊：直接将品质提升 +1 冠（4→5 品解锁异色稀有形态！） */
  qualityUpgrade?: boolean;
  /** 性格培育药剂：随机/定向培育高级 Ⅱ 阶性格 */
  natureTonic?: boolean;
  /** 超进化晶核 */
  megaCore?: boolean;
  /** 个体强化石 */
  ivBoost?: number;
  /** 努力值果实 */
  evBoost?: number;
  /** 直接提升 1 级（如庄园烹饪「秘制升级大餐」） */
  levelUpOne?: boolean;
  /** 清空单宠努力值并全额存入小屋努力值分配仪 */
  resetEvToPool?: boolean;
  /** 保留当前等级，还原/切换初始形态外观 */
  restoreBaseForm?: boolean;
  /** 精灵蛋稀有度（孵蛋室随机孵化） */
  eggTier?: 'silver' | 'gold';
  /** 可直接兑换的珍珠数（如温泉红蛋/白蛋） */
  exchangePearls?: number;
  /** 七星龙珠（集齐 7 颗兑换黄金 2 星仙女龙） */
  dragonOrb?: boolean;
  /** 简明效果徽章（如 '体力 +45'、'经验 +2,200'、'直接 +1 级'） */
  shortEffect?: string;
  /** 商店回收单价（默认约为购入价的 50%） */
  sellPrice?: number;
  /** 手绘 PNG 图标相对路径（如 './assets/items/potion_small.png'） */
  iconPath?: string;
  /** 显式单格堆叠上限（如中型甜甜圈 200） */
  stackCap?: number;
  /** 战斗内快捷道具栏分组 */
  battleCategory?: 'ball' | 'heal' | 'status_pp';
  /** 背包页签分组 */
  bagCategory?: 'heal' | 'growth' | 'ball' | 'special';
  /** 等级使用门槛提示（如甜甜圈 61 级上限说明） */
  minMaxLevelNote?: string;
  usableInBattle: boolean;
  usableInBag: boolean;
  stackLimit: number;
}

/** 服装实战加成（百分比，如 0.05 表示 +5%） */
export interface CostumeBonus {
  hpPct?: number;
  atkPct?: number;
  defPct?: number;
  spatkPct?: number;
  spdefPct?: number;
  spdPct?: number;
}

/** 制衣间装扮定义（含真实实战属性加成 & Canvas 换装渲染参数） */
export interface CostumeDef {
  id: string;
  name: string;
  tag: '初' | '活' | '稀' | '永' | '神';
  charmValue: number; // 魅力值
  pricePearls: number;
  priceStamps?: number;
  description: string;
  bonus: CostumeBonus;
  bonusLabel: string;
  palette: {
    hat: string;
    hatTrim: string;
    coat: string;
    coatTrim: string;
    pants: string;
    cape?: string;
    accessory: 'cap' | 'duck' | 'shades' | 'knight_crest' | 'penguin_hood' | 'gold_crown';
  };
}

/** 护符稀有度 */
export type CharmRarity = '普通' | '良好' | '优秀';

/** 护符定义（嵌入六芒星 6 槽） */
export interface CharmDef {
  id: string;
  name: string;
  rarity: CharmRarity;
  stat: StatKey;
  flatBonus: number;
  pctBonus?: number;
  pricePearls: number;
  color: string;
  description: string;
}

/** 繁殖配方定义 */
export interface BreedingRecipe {
  id: string;
  parentA: string;
  parentB: string;
  sameSpeciesOnly: boolean;
  minLevel: number;
  resultSpeciesId: string;
  resultLabel: string;
  generationNote: string;
  hatchSteps: number; // 或秒数（在小屋孵蛋室倒计时/步数加速）
  shinyBonusChance: number;
  historicalRef: string;
}

/** 孵蛋室中的精灵蛋实例 */
export interface EggInstance {
  uid: string;
  recipeId: string;
  speciesId: string;
  label: string;
  progress: number; // 0 ~ maxProgress
  maxProgress: number;
  guaranteedShiny?: boolean;
  minIvFloor: number;
  createdAt: string;
}

/** 趣味答题题库条目 */
export interface QuizQuestion {
  id: string;
  category: '属性克制' | '趣丸见闻' | '世界观剧情' | '精灵档案' | '养成机制';
  question: string;
  options: [string, string, string, string];
  answerIndex: 0 | 1 | 2 | 3;
  explanation: string;
  rewardPearls: number;
}

/** 渐进式功能解锁键 */
export type FeatureGateKey =
  | 'bag_sprite'
  | 'guide_scroll'
  | 'world_map'
  | 'home_workshop'
  | 'costume_person'
  | 'shop'
  | 'pokedex'
  | 'quiz'
  | 'battle_center'
  | 'zhuangyuan'
  | 'iv_nature'
  | 'charm_board'
  | 'breeding'
  | 'mega_evo';

/** 左上角「即将开启」新手教学阶梯定义 */
export interface TutorialStepDef {
  step: number;
  title: string;
  upcomingLabel: string;
  badgeText: string;
  hint: string;
  targetMap?: MapId;
  unlocks: FeatureGateKey[];
}

/** 功能解锁元数据 */
export interface FeatureUnlockMeta {
  key: FeatureGateKey;
  name: string;
  shortLabel: string;
  unlockCondition: string;
  previewText: string;
  requiredStep: number;
}

/** 顶栏「目标」成就奖励条目 */
export interface GoalDef {
  id: string;
  title: string;
  description: string;
  category: '冒险' | '收集' | '道馆' | '养成' | '挑战';
  target: number;
  metric:
    | 'wildCaught'
    | 'caughtSpecies'
    | 'badges'
    | 'battlesWon'
    | 'towerBestFloor'
    | 'tianjiCleared'
    | 'hotSpringTicks'
    | 'evWheelSpins'
    | 'megaEvolutions'
    | 'shinyOwned'
    | 'kingWarTitles';
  rewardPearls: number;
  rewardStamps?: number;
  rewardItems?: Array<{ itemId: string; count: number }>;
}

/** 性格定义（支持 Ⅰ / Ⅱ / Ⅲ 三阶） */
export interface NatureDef {
  name: string;
  tier: 1 | 2 | 3;
  plus: BattleStatKey | null;
  minus: BattleStatKey | null;
  plusMult: number; // 初级 1.10，Ⅱ阶 1.14，Ⅲ阶 1.18
  minusMult: number; // 初级 0.90，Ⅱ阶 0.92，Ⅲ阶 0.90
  note: string;
}

/** 服务器列表条目 */
export interface ServerDef {
  code: string; // '0001'
  name: string; // '源深镇'
  stars: 1 | 2 | 3 | 4;
  kind: 'normal' | 'friend' | 'quiet';
  tag?: string;
}

/** 2013 完整图鉴档案条目（来自 full_dex_index_1_to_488，共 462 条） */
export interface ArchiveDexEntry {
  id: number;
  name: string;
  type: string;
  types: ElementType[];
  star: string;
  metal: 'bronze' | 'silver' | 'gold';
  stars: 1 | 2 | 3;
  note: string;
  /** 若已在重逢版实装可玩，则指向 SpeciesDef.id */
  playableKey?: string;
}

/** 战斗力组合加成 */
export interface ComboBonusDef {
  id: string;
  name: string;
  memberIds: string[];
  bonusPower: number;
  statPctAll: number;
  description: string;
}

/** 角色存档槽位（3 槽本地持久化） */
export interface SaveSlot {
  version: number;
  slotIndex: 0 | 1 | 2;
  quwanId: string; // 8 位趣丸号（如 33377160）
  playerName: string;
  gender: 'M' | 'F';
  serverName: string;
  createdAt: string;
  updatedAt: string;
  playSeconds: number;
  isDemoMemory?: boolean;

  /** 当前所在地图与坐标 */
  mapId: MapId;
  pos: { x: number; y: number };

  /** 资源与数值 */
  stamina: number; // 行动力 0~100
  maxStamina: number;
  pearls: number; // 珍珠（核心软通货）
  stamps: number; // 邮票（20邮票换品质胶囊）
  honor: number; // 荣誉值
  reputation: number; // 声望

  /** 精灵队伍（最多 6 只）与仓库 */
  party: SpriteInstance[];
  storage: SpriteInstance[];
  /** 当前跟随的首宠 UID（默认 party[0].uid） */
  followUid: string;
  /** 初始选择的主宠 ID（用于第 2 章赠送克制副主宠） */
  starterId: 'youyalu' | 'huoxintu' | 'boboxiong';

  /** 图鉴记录（speciesId 数组） */
  seenSpecies: string[];
  caughtSpecies: string[];

  /** 背包道具与护符库存 */
  items: Record<string, number>;
  charmInventory: string[];

  /** 服装 */
  ownedCostumes: string[];
  equippedCostumeId: string;

  /** 徽章与主线进度 */
  badges: string[];
  questIndex: number; // 当前进行中的主线索引（0~7，8=全通关）
  completedQuests: string[];
  /** 剧情选择与彩蛋标记（如 philosophy: 'pokeball' | 'contract'） */
  flags: Record<string, string | boolean | number>;
  foundEasterEggs: string[];

  /** 孵蛋室 */
  eggs: EggInstance[];

  /** 日常/签到/对战中心记录 */
  daily: {
    dateKey: string; // YYYY-MM-DD
    signedIn: boolean;
    thermometerClaimed: boolean;
    constellationStars: number; // 今日激活星座祝福（0~3，降低遇 1 品率）
    illusionLeft: number; // 幻象大作战每日 3 次
    ivAttemptsLeft: number; // 每日免费/常规个体强化次数
    natureAttemptsLeft: number; // 每日性格培育次数
    guaranteedCatchesLeft: number; // 每周必中捕捉次数（致敬原版 VIP2 5次）
    quizAnsweredIds: string[];
  };

  /** 战绩统计 */
  stats: {
    battlesWon: number;
    wildCaught: number;
    bossesDefeated: string[];
    towerBestFloor: number;
    tianjiCleared: number; // 0~7（6学员+马克）
    kingWarTitles: number;
    hotSpringTicks: number;
    evWheelSpins: number;
    megaEvolutions: number;
  };

  /** V3 扩展存档状态（向后兼容旧档，由 ensureV3State 惰性补全） */
  v3?: V3SaveExtension;
  /** V4 可选隔离扩展命名空间（老档缺省 undefined，零字节开销） */
  v4?: V4SaveExtension;
}

// ==================== V3 扩展系统类型定义 ====================

/** 小屋统一三阶猎命引擎模块类型 */
export type HuntKind = 'charm' | 'pick' | 'train' | 'feast';

/** 猎命 2×8=16 格暂存箱掉落物 */
export interface HuntTempLoot {
  id: string;
  kind: HuntKind;
  label: string;
  subLabel: string;
  rarity: 'common' | 'good' | 'rare';
  iconId: string;
  payload: Record<string, number | string>;
}

/** 单个猎命模块持久状态 */
export interface HuntModuleState {
  tier: 1 | 2 | 3;
  round: number;
  todayTries: number;
  lastDay: string;
  tempBox: HuntTempLoot[];
  totalExp: number;
  chefPityReady: boolean;
}

/** 庄园召唤阵每日免费精灵 */
export interface SummonOffer {
  speciesId: string;
  gender: 'male' | 'female';
  natureId: string;
  quality: 1 | 2 | 3 | 4 | 5;
  isShiny: boolean;
  claimed: boolean;
  abandoned: boolean;
}

/** 庄园召唤阵持久状态 */
export interface SummonCircleState {
  level: number;
  exp: number;
  lastSummonDay: string;
  todayOffer: SummonOffer | null;
  totalContracted: number;
}

/** 15 号公路露天温泉状态 */
export interface HotSpringState {
  lastSoakDay: string;
  monthlyRemaining: number;
  monthKey: string;
  totalSoaks: number;
  speedMode: 'fast30s' | 'classic10m';
  monkeyCaughtToday: number;
}

/** 庄园/小屋果园种植地块状态 */
export interface FarmPlotState {
  plotId: number;
  cropId: 'berry_exp' | 'pearl_melon' | 'iv_peach' | 'shiny_herb' | null;
  plantedAt: number;
  readyAt: number;
}

/** 小屋星座祝福状态 */
export interface ConstellationState {
  signIndex: number;
  litStars: number[];
  lastDay: string;
  todayFreeLeft: number;
}

/** 《趣丸时报》每周小明星状态 */
export interface QuwanTimesState {
  weekKey: string;
  teasedP1: boolean;
  claimedP2: boolean;
  featuredSpeciesId: string;
  issueNo: number;
}

/** 幻梦空间每日捕捉状态 */
export interface DreamSpaceState {
  lastDay: string;
  triesLeft: number;
  featuredSpeciesId: string;
}

/** 传说精灵 S 级评价 + 0/20 保底记录 */
export interface LegendPityEntry {
  attempts: number;
  clearedS: boolean;
  claimed: boolean;
}

/** 绝版精灵气象馆状态 */
export interface WeatherHallState {
  wins: number;
  claimedMilestones: number[];
  featuredIndex: number;
  currentWeather: WeatherType;
}

/** 庄园翻牌小游戏状态 */
export interface FlipCardState {
  lastDay: string;
  todayLeft: number;
  totalLeft: number;
  flipped: number[];
  revealedValues: number[];
  earnedExp: number;
}

/** 每日活跃度状态 */
export interface DailyActivityState {
  day: string;
  score: number;
  completedIds: string[];
  claimedChests: number[];
}

/** 零氪荣誉 VIP1–9 状态 */
export interface HonorVipState {
  level: number;
  points: number;
  lastSignDay: string;
  totalSignDays: number;
  weeklyGuaranteedCatchLeft: number;
  weekKey: string;
}

/** 小屋邮箱消息 */
export interface MailMessage {
  id: string;
  title: string;
  date: string;
  body: string;
  read: boolean;
  itemIcon?: string;
  rewardPearls?: number;
  rewardClaimed?: boolean;
}

/** 道馆回合评级（≤13回合且≤2阵亡=3A） */
export type GymRank = '3A' | '2A' | 'A';

/** 传说挑战评级（≤4阵亡且≤12回合=S） */
export type LegendRank = 'S' | 'A' | 'B';

/** V3 完整存档扩展包 */
export interface V3SaveExtension {
  /** 单机「休息到明天」虚拟天数偏移 */
  simDayOffset: number;
  /** 贝壳（原称金币，合并为单一半硬通货） */
  shells: number;
  /** 小屋努力值分配仪储存池 */
  evPool: number;
  /** 爱心大放生累计数量，仅供统计 */
  releasedCount: number;
  /** 四大三阶猎命养成模块 */
  hunts: Record<HuntKind, HuntModuleState>;
  /** 庄园精灵召唤阵 */
  summonCircle: SummonCircleState;
  /** 15 号公路露天温泉 */
  hotSpring: HotSpringState;
  /** 果园种植地块（6 块） */
  farmPlots: FarmPlotState[];
  /** 小屋星座祝福 */
  constellation: ConstellationState;
  /** 趣丸时报每周小明星 */
  quwanTimes: QuwanTimesState;
  /** 幻梦空间 */
  dreamSpace: DreamSpaceState;
  /** 传说精灵 S 级与保底进度 */
  legendPity: Record<string, LegendPityEntry>;
  /** 绝版精灵气象馆 */
  weatherHall: WeatherHallState;
  /** 庄园翻牌 */
  flipCard: FlipCardState;
  /** 每日活跃度 */
  dailyActivity: DailyActivityState;
  /** 免费荣誉 VIP1–9 */
  honorVip: HonorVipState;
  /** 小屋邮箱 */
  mailbox: MailMessage[];
  /** 各道馆历史最高评级 */
  gymRanks: Record<string, GymRank>;
  /** 比尔大善人祝福生效日期 */
  billBlessingDay?: string;
  /** 顶部历法显示模式 */
  calendarMode?: 'quwan' | 'gregorian';
  /** 七星龙珠兑换次数 */
  dragonOrbClaimedCount?: number;
}

// ==================== V4 可选隔离扩展类型骨架 ====================

export interface V4FusionState {
  count: number;
  pity: number;
  unlockedBitset: string;
  recent: Array<[number, number, number]>;
}

export interface V4TowerState {
  bestFloor: number;
  bestScore: number;
  meta: Record<string, number>;
  run: Record<string, unknown> | null;
}

export interface V4ChainState {
  target: string;
  streak: number;
  best: number;
  anomalies: number;
}

export interface V4RiftState {
  seasonId: string;
  bossId: string;
  dmg: number;
  hits: number;
  /** 服务端权威字段，客户端不得篡改 */
  claimedMask: number;
}

export interface V4CampState {
  /** 服务端权威字段，客户端不得篡改 */
  lastClaimAt: number;
  petUids: string[];
  lv: number;
}

export interface V4QolState {
  speed: 1 | 2 | 4 | 8;
  autoSkill: boolean;
  camp: V4CampState;
}

export interface IslandProgress {
  day: number;
  tree: number;
  stars: number;
  digs: number;
  bounty: number;
  dream: number;
  /** 当日通过活动重置券补充的红圈幻梦空间额外次数（跨日零点自动清零，仅服务端权威写入） */
  dreamBonus?: number;
  week: number;
  fossils: number;
  awakened: number;
}

export interface V4SaveExtension {
  island?: IslandProgress;
  ver: number;
  essence: number;
  riftCoins: number;
  domainShards: Record<string, number>;
  fusion: V4FusionState;
  tower: V4TowerState;
  chain: V4ChainState;
  rift: V4RiftState;
  qol: V4QolState;
}

/** 星座静态星图节点 */
export interface ZodiacStarNode {
  index: number;
  x: number; // 0~100 百分比
  y: number; // 0~100 百分比
  label: string;
  bonusCp: number;
}

/** 星座静态定义 */
export interface ZodiacSignDef {
  id: string;
  name: string;
  symbol: string;
  elementTag: string;
  lowGradeReducePerStar: number; // 每点亮1星降低遇到1品精灵概率（百分比）
  bonusCpComplete: number;
  accentColor: string;
  description: string;
  stars: ZodiacStarNode[];
  edges: ReadonlyArray<readonly [number, number]>;
}

/** 每日活跃度任务静态定义 */
export interface DailyActivityTaskDef {
  id: string;
  title: string;
  description: string;
  points: number;
  honorPoints: number;
  category: '家园' | '冒险' | '对战' | '休闲';
  shortcutLabel: string;
}

/** 每日活跃度宝箱静态定义 */
export interface DailyActivityChestDef {
  threshold: number;
  label: string;
  pearls: number;
  stamps: number;
  reputation: number;
  bonusCp: number;
  items?: Array<{ itemId: string; count: number }>;
}

/** 免费荣誉 VIP 阶梯静态定义 */
export interface HonorVipTierDef {
  level: number;
  title: string;
  requiredPoints: number;
  accentColor: string;
  hotSpringExpMult: number;
  weeklyGuaranteedCatches: number;
  billBlessingStages: number;
  extraHuntTries: number;
  perks: string[];
}

/** 《趣丸时报》周刊静态定义 */
export interface QuwanTimesIssueDef {
  issueNo: number;
  headline: string;
  subHeadline: string;
  starName: string;
  /** 对应可玩 speciesId（若未实装则映射最贴近的可玩精灵） */
  featuredSpeciesId: string;
  /** 原刊档案名（用于报面故事介绍） */
  archiveDexId: number;
  teaseQuote: string;
  catchHint: string;
  newsItems: string[];
}

// A post-battle choice can change one saved partner. It must never replay
// the capture or overwrite the experience and items granted by the quest.
export interface CaptureReceipt {
  destination: 'party' | 'storage';
  dismiss: (pendingEvolutions?: string[]) => void;
  updatePet: (uid: string, change: (pet: SpriteInstance) => void) => void;
}

/** 升级属性成长结果（供原版金条升级弹窗展示） */
export interface LevelUpGain {
  fromLevel: number;
  toLevel: number;
  before: Stats;
  after: Stats;
  delta: Stats;
  newlyLearnedSkillIds: string[];
  canEvolveTo?: string;
}

/** 伤害计算结果 */
export interface DamageResult {
  damage: number;
  effectiveness: number;
  immune: boolean;
  tag: 'strong' | 'weak' | 'immune' | 'normal';
  effectivenessLabel: string;
  isCrit: boolean;
  isStab: boolean;
  hits: number;
  shieldBlocked: boolean;
  statusBonusTriggered?: Exclude<StatusEffect, 'none'>;
  drainHeal: number;
  recoilDamage: number;
  note?: string;
}
