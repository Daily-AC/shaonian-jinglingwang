/**
 * Unified Clean-Room V2 Battle Contract & Playable Presets (1.2 `battle_*` + `pvp_battle`).
 *
 * Strictly imports ONLY read-only domain data & engine math (`src/data/*`, `src/engine/core.ts`).
 * Single unified data model powers Wild, Gym, Legendary Boss, and PVP battles.
 */

import { WINDMILL_ARENA } from '../../data/scenery.ts';
import type {
  CostumeBonus,
  ElementType,
  GymRank,
  LegendRank,
  SkillDef,
  SpriteInstance,
  StatStages,
  StatusEffect,
  TerrainType,
  WeatherType,
} from '../../data/types.ts';
import { getHurtSpriteAssetPath, getSpecies, SHINY_HURT_SPRITE_IDS } from '../../data/sprites.ts';
import { ITEMS } from '../../data/world.ts';
import { createDefaultStages, createSpriteInstance } from '../../engine/core.ts';

export type V2BattleMode = 'wild' | 'gym' | 'boss' | 'pvp';
export type V2BattleKind =
  | 'wild'
  | 'trainer'
  | 'gym'
  | 'boss'
  | 'legend'
  | 'tianji'
  | 'brawl'
  | 'illusion'
  | 'tower'
  | 'king'
  | 'pvp';
export type V2BattleTerrain = 'grass' | 'sand' | 'ice' | 'tech' | 'lotus';
export type V2BattleTrayTab = 'fight' | 'bag' | 'party';

export function mapDomainTerrainToV2(terrain?: TerrainType): V2BattleTerrain {
  switch (terrain) {
    case 'ice':
      return 'ice';
    case 'sand':
    case 'volcano':
      return 'sand';
    case 'arena':
    case 'tech':
      return 'tech';
    case 'lotus':
      return 'lotus';
    case 'grass':
    case 'wood':
    default:
      return 'grass';
  }
}

export interface V2BattleCompleteResult {
  outcome: 'win' | 'lose' | 'caught' | 'escape';
  updatedParty: SpriteInstance[];
  caughtSprite?: SpriteInstance;
  caughtBallId?: string;
  consumedItems: Record<string, number>;
  earnedPearls: number;
  earnedStamps: number;
  earnedExp: number;
  earnedItems: { itemId: string; count: number }[];
  pendingEvolveUids: string[];
  turnsPlayed: number;
  turns: number;
  playerDeaths: number;
  gymRank?: GymRank;
  legendRank?: LegendRank;
  anyLeveledUp: boolean;
}

export interface V2BattleBagSlot {
  itemId: string;
  count: number;
}

export interface V2BattleFighter {
  instance: SpriteInstance;
  stages: StatStages;
  status: StatusEffect;
  shieldReduce: number;
  lastTakenDamage: number;
  lastTakenCategory: SkillDef['category'] | null;
}

export interface V2BattlePreset {
  id: string;
  label: string;
  title: string;
  subtitle: string;
  mode: V2BattleMode;
  battleKind?: V2BattleKind;
  firstGymTip?: string;
  terrain: V2BattleTerrain;
  bgImage: string;
  weather: WeatherType;
  opponentTrainerName: string | null;
  canCatch?: boolean;
  forbidItems: boolean;
  forbidRun: boolean;
  turnTimerSec: number | null;
  costumeBonus?: CostumeBonus;
  billBlessingStages?: number;
  rewardPearls?: number;
  rewardStamps?: number;
  rewardExpMult?: number;
  rewardItems?: ReadonlyArray<{ itemId: string; count: number }>;
  tutorialMode?: 'xiaowu' | 'capture';
  hologramEnemy?: boolean;
  isOverrideTeam?: boolean;
  buildPlayerParty: () => SpriteInstance[];
  buildEnemyParty: () => SpriteInstance[];
  initialBag: readonly V2BattleBagSlot[];
}

// The first-catch lesson protects both participants only while a capture
// is possible. Consult actual consumption even within the current turn.
export function captureHpFloor(
  preset: V2BattlePreset,
  consumed: Readonly<Record<string, number>>,
): 0 | 1 {
  if (preset.tutorialMode !== 'capture' || !(preset.canCatch ?? preset.mode === 'wild') || preset.forbidItems) return 0;
  return preset.initialBag.some(({ itemId, count }) =>
    ITEMS[itemId]?.category === 'ball' && count > (consumed[itemId] ?? 0),
  ) ? 1 : 0;
}

export interface V2BattleAttackCue {
  attackerSide: 'player' | 'enemy';
  defenderSide: 'player' | 'enemy';
  attackerIsShiny?: boolean;
  defenderMaxHp?: number;
  defenderHurtAssetPath?: string | null;
  skill: SkillDef;
  damage: number;
  healAmount: number;
  isCrit: boolean;
  effectivenessTag: 'strong' | 'weak' | 'immune' | 'normal';
  effectivenessLabel: string;
  statDeltaSummary?: string;
  statusApplied?: Exclude<StatusEffect, 'none'> | null;
}

/**
 * Species whose raw PNG sprite art naturally faces LEFT (verified visually against sprite sheet).
 * All other sprites naturally face RIGHT.
 */
const NATURALLY_LEFT_FACING: ReadonlySet<string> = new Set([
  'bobo',
  'zhenyagusi',
]);

/**
 * Resolve a hurt sprite ONLY when its palette matches the fighter's shiny state.
 * Prevents shiny fighters without dedicated `*_shiny_hurt.png` art (e.g. shiny huoxintu)
 * from briefly flipping back to their normal colorway on hit or low HP.
 */
export function resolveSafeV2HurtAssetPath(speciesId: string, isShiny: boolean): string | null {
  const sp = getSpecies(speciesId);
  if (isShiny && !SHINY_HURT_SPRITE_IDS.has(sp.spriteKey)) {
    return null;
  }
  return getHurtSpriteAssetPath(speciesId, isShiny);
}

/** Resolve horizontal flip so left fighter always faces RIGHT and right fighter always faces LEFT. */
export function resolveBattleSpriteFlip(speciesId: string, side: 'player' | 'enemy'): boolean {
  const sp = getSpecies(speciesId);
  const facesLeft = NATURALLY_LEFT_FACING.has(sp.spriteKey);
  if (side === 'player') {
    return facesLeft;
  }
  return !facesLeft;
}

export function createBattleFighter(instance: SpriteInstance): V2BattleFighter {
  return {
    instance,
    stages: createDefaultStages(),
    status: 'none',
    shieldReduce: 0,
    lastTakenDamage: 0,
    lastTakenCategory: null,
  };
}

export function buildStandardPlayerParty(): SpriteInstance[] {
  return [
    createSpriteInstance('huobaotu', 38, {
      gender: 'M',
      isStarter: true,
      crownTarget: 5,
      nature: '固执',
    }),
    createSpriteInstance('kelebing', 40, {
      gender: 'F',
      crownTarget: 4,
      nature: '谨慎',
    }),
    createSpriteInstance('shuiyuehu', 39, {
      gender: 'F',
      crownTarget: 4,
      nature: '温和',
    }),
    createSpriteInstance('mandouxiongmao', 38, {
      gender: 'M',
      crownTarget: 4,
      nature: '固执',
    }),
    createSpriteInstance('caojingshou', 40, {
      gender: 'M',
      crownTarget: 4,
      nature: '大胆',
    }),
    createSpriteInstance('shandianliequan', 37, {
      gender: 'M',
      crownTarget: 3,
      nature: '顽皮',
    }),
  ];
}

const DEFAULT_BATTLE_BAG: readonly V2BattleBagSlot[] = [
  { itemId: 'ball_normal', count: 8 },
  { itemId: 'ball_great', count: 5 },
  { itemId: 'ball_ultra', count: 3 },
  { itemId: 'ball_master', count: 1 },
  { itemId: 'potion_mid', count: 4 },
  { itemId: 'pp_elixir', count: 3 },
  { itemId: 'status_cure', count: 4 },
];

export const V2_BATTLE_PRESETS: readonly V2BattlePreset[] = [
  {
    id: 'wild',
    label: '野外遭遇',
    title: '11号公路 · 野外遭遇',
    subtitle: '可投球捕捉 / 使用道具 / 切换精灵 / 撤退',
    mode: 'wild',
    terrain: 'grass',
    bgImage: WINDMILL_ARENA,
    weather: 'sunny',
    opponentTrainerName: null,
    forbidItems: false,
    forbidRun: false,
    turnTimerSec: null,
    buildPlayerParty: buildStandardPlayerParty,
    buildEnemyParty: () => [
      createSpriteInstance('caojingshou', 42, { gender: 'M', crownTarget: 4 }),
    ],
    initialBag: DEFAULT_BATTLE_BAG,
  },
  {
    id: 'gym',
    label: '道馆考核',
    title: '森林道馆 · 希莉娅',
    subtitle: '正式道馆规则：禁止道具与逃跑',
    mode: 'gym',
    terrain: 'lotus',
    bgImage: './assets/maps/map_gym_forest.jpg',
    weather: 'clear',
    opponentTrainerName: '馆主 希莉娅',
    forbidItems: true,
    forbidRun: true,
    turnTimerSec: null,
    buildPlayerParty: buildStandardPlayerParty,
    buildEnemyParty: () => [
      createSpriteInstance('mianmianqiu', 32, { gender: 'F', crownTarget: 3 }),
      createSpriteInstance('nenyelu', 35, { gender: 'F', crownTarget: 4 }),
      createSpriteInstance('nainaihua', 38, { gender: 'F', crownTarget: 4 }),
    ],
    initialBag: DEFAULT_BATTLE_BAG,
  },
  {
    id: 'boss',
    label: '传说 BOSS',
    title: '神兽山巅 · 天空霸主 夏鲁鲁',
    subtitle: '纷飞冰雪天气 · 冰系威力 ×1.25',
    mode: 'boss',
    terrain: 'ice',
    bgImage: './assets/maps/map_shenshou.jpg',
    weather: 'snow',
    opponentTrainerName: '天空霸主',
    forbidItems: false,
    forbidRun: false,
    turnTimerSec: null,
    buildPlayerParty: buildStandardPlayerParty,
    buildEnemyParty: () => [
      createSpriteInstance('xialulu', 46, { gender: 'M', crownTarget: 5 }),
    ],
    initialBag: DEFAULT_BATTLE_BAG,
  },
  {
    id: 'pvp',
    label: 'PVP 竞技',
    title: '王者之战 · 联机竞技场',
    subtitle: '15 秒回合限时 · 认输需二次确认',
    mode: 'pvp',
    terrain: 'tech',
    bgImage: './assets/maps/battle_pvp_arena_ghibli.jpg',
    weather: 'clear',
    opponentTrainerName: '对手 · 龙脉之骑士',
    forbidItems: true,
    forbidRun: false,
    turnTimerSec: 15,
    buildPlayerParty: buildStandardPlayerParty,
    buildEnemyParty: () => [
      createSpriteInstance('cilijuxie', 40, { gender: 'M', crownTarget: 4 }),
      createSpriteInstance('feifeitouling', 40, { gender: 'M', crownTarget: 4 }),
      createSpriteInstance('huobaotu', 42, { gender: 'M', crownTarget: 5 }),
    ],
    initialBag: [],
  },
];

export const V2_BATTLE_PRESET_BY_ID: Record<V2BattleMode, V2BattlePreset> = {
  wild: V2_BATTLE_PRESETS[0]!,
  gym: V2_BATTLE_PRESETS[1]!,
  boss: V2_BATTLE_PRESETS[2]!,
  pvp: V2_BATTLE_PRESETS[3]!,
};

export type V2ElementVfxFamily =
  | 'fire'
  | 'water'
  | 'grass'
  | 'electric'
  | 'ice'
  | 'earth'
  | 'steel'
  | 'arcane'
  | 'physical';

export function resolveVfxFamily(el: ElementType): V2ElementVfxFamily {
  switch (el) {
    case '火':
      return 'fire';
    case '水':
      return 'water';
    case '草':
    case '虫':
      return 'grass';
    case '电':
      return 'electric';
    case '冰':
      return 'ice';
    case '地':
      return 'earth';
    case '钢':
      return 'steel';
    case '超':
    case '鬼':
    case '恶':
    case '龙':
    case '毒':
    case '圣':
      return 'arcane';
    case '普':
    case '斗':
    case '飞':
    default:
      return 'physical';
  }
}
