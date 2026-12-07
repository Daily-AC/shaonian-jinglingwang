import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { getSkill } from '../data/skills.ts';
import {
  ALL_SPECIES,
  getHurtSpriteAssetPath,
  getSpecies,
  getSpriteAssetPath,
  getSpriteShinyFilter,
} from '../data/sprites.ts';
import {
  getBestCounterTypes,
  getTypeEffectiveness,
  isImmuneToStatus,
  STATUS_META,
  TYPE_META,
  WEATHER_META,
} from '../data/typeChart.ts';
import { getNature, ITEMS } from '../data/world.ts';
import type {
  BattleStatKey,
  CostumeBonus,
  ElementType,
  GymRank,
  ItemDef,
  LegendRank,
  LevelUpGain,
  NpcKey,
  SkillCategory,
  SkillDef,
  SkillVfxType,
  SpriteInstance,
  StatKey,
  Stats,
  StatStages,
  StatusEffect,
  TerrainType,
  WeatherType,
} from '../data/types.ts';
import { audio } from '../engine/audio.ts';
import {
  addExp,
  applyStatStage,
  calcBattleExpReward,
  calcBenchExpShare,
  calcCatchChance,
  calcDamage,
  calcEndOfTurnStatus,
  calcPearlReward,
  calcPetCp,
  calcStats,
  canUseItemOnPet,
  checkPreActionStatus,
  createDefaultStages,
  evaluateGymRank,
  evaluateLegendRank,
  evolveSprite,
  expForLevel,
  getDisplaySpeciesId,
  getEffectiveSpeed,
  MAX_LEVEL,
  MAX_PARTY_SIZE,
  pickAiSkill,
  resolveTurnOrder,
} from '../engine/core.ts';
import {
  CrownStrip,
  GoldStatRow,
  ItemSpriteIcon,
  PearlDot,
  resolveHeroCostumeSprite,
  StampBadge,
  UI_ICONS,
  UiIcon,
} from './FlashChrome.tsx';
import { SpriteBallIcon, WeatherBadge } from './Icons.tsx';
import { assetUrl } from '../utils/assetUrl.ts';

// ==================== Public Exported Types ====================

export type BattleMode =
  | 'wild' | 'trainer' | 'gym' | 'boss' | 'legend'
  | 'tianji' | 'brawl' | 'illusion' | 'tower' | 'king';

export interface BattleConfig {
  mode: BattleMode;
  title: string;
  bgImage: string;
  terrain: TerrainType;
  weather: WeatherType;
  enemyTeam: SpriteInstance[];
  enemyTrainerName?: string;
  enemyNpcKey?: NpcKey;
  playerOverrideTeam?: SpriteInstance[];
  canCatch?: boolean;
  canEscape?: boolean;
  forbidItemsAndRun?: boolean;
  hideItems?: boolean;
  isLegendChallenge?: boolean;
  rewardPearls?: number;
  rewardStamps?: number;
  rewardExpMult?: number;
  rewardItems?: { itemId: string; count: number }[];
  gymId?: string;
  introLine?: string;
  winLine?: string;
  hologramEnemy?: boolean;
  forcedTimerEnabled?: boolean;
}

export interface BattleResult {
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
  turns?: number;
  playerDeaths?: number;
  gymRank?: GymRank;
  legendRank?: LegendRank;
  anyLeveledUp?: boolean;
}

export type BattlePhase = 'intro' | 'input' | 'busy' | 'force_switch' | 'result';
export type DockMode = 'skills' | 'log' | 'items' | 'party';

export interface BattleSnapshot {
  phase: BattlePhase;
  dockMode: DockMode;
  turnCount: number;
  weather: WeatherType;
  player: {
    uid: string; speciesId: string; name: string; level: number;
    hp: number; maxHp: number; hpRatio: number; injured: boolean;
    status: StatusEffect; stages: StatStages; isShiny: boolean;
  };
  enemy: {
    uid: string; speciesId: string; name: string; level: number;
    hp: number; maxHp: number; hpRatio: number; injured: boolean;
    status: StatusEffect; stages: StatStages; isShiny: boolean;
  };
  logText: string;
  timerSeconds: number;
  timerEnabled: boolean;
}

export interface BattleDebugHandle {
  forcePlayerLowHp: (ratio?: number) => void;
  forceEnemyLowHp?: (ratio?: number) => void;
  forceLowHp?: (side?: 'player' | 'enemy', ratio?: number) => void;
  triggerCapture?: (ballId?: string) => void;
  triggerVictory?: () => void;
  triggerDefeat?: () => void;
  skipIntro?: () => void;
  getSnapshot: () => BattleSnapshot;
  getState?: () => BattleSnapshot;
}

export interface BattleStageProps {
  config: BattleConfig;
  party: SpriteInstance[];
  inventory: Record<string, number>;
  costumeBonus?: CostumeBonus;
  timerEnabled?: boolean;
  onToggleTimer?: () => void;
  onFinish: (result: BattleResult) => void;
  battleDebugRef?: React.MutableRefObject<BattleDebugHandle | null>;
  debugRef?: React.Ref<BattleDebugHandle>;
  tutorialMode?: 'xiaowu' | 'capture';
  onSkipTutorial?: () => void;
  screenShakeEnabled?: boolean;
  battleTimerEnabled?: boolean;
  heroCostumeId?: string;
  heroGender?: 'boy' | 'girl';
  playerName?: string;
  storageCount?: number;
  hideItems?: boolean;
  battleMode?: BattleMode;
  gymBadgeCount?: number;
  honorVipLevel?: number;
  caughtSpecies?: readonly string[];
  storage?: readonly SpriteInstance[];
}

// ==================== Internal Types & Constants ====================

type BallVariant = 'normal' | 'great' | 'ultra' | 'master';
type IntroStage = 'shutter' | 'vs' | 'throw' | 'done';
type SpritePoseAnim = 'none' | 'windup' | 'lunge' | 'hit' | 'faint' | 'enter' | 'stagger' | 'healBounce';
type ShakeTier = 'none' | 'light' | 'heavy' | 'crit';
type ResultStep = 'summary' | 'skills' | 'evolve';
type BattleItemTab = 'ball' | 'heal' | 'status_pp';
type CaptureSummaryView = 'spotlight' | 'exp';

interface ShieldState { kind: 'guard' | 'holy' | 'focus' | 'charge'; turns: number; reduceRatio: number; }
interface CameraState { dx: number; dy: number; scale: number; rot: number; }
interface DamagePopup {
  id: number; side: 'player' | 'enemy'; text: string; offsetY: number;
  tone: 'normal' | 'strong' | 'weak' | 'immune' | 'crit' | 'heal' | 'buff' | 'debuff' | 'miss';
}
interface VfxOverlayState {
  id: number; kind: SkillVfxType; mode: 'beam' | 'burst';
  color: string; accent: string; fromSide: 'player' | 'enemy'; toSide: 'player' | 'enemy';
}
interface CaptureVisual {
  stage: 'throw' | 'absorb' | 'drop1' | 'drop2' | 'rest' | 'wobble' | 'caught' | 'fail';
  variant: BallVariant; lidDeg: number; wobbleDeg: number; x: number; y: number; flash: boolean;
}
interface MergedGain {
  uid: string; speciesId: string; displaySpeciesId: string; name: string;
  isShiny: boolean; crownGrade: 1 | 2 | 3 | 4 | 5; expGained: number; gain: LevelUpGain | null;
}
interface PendingSkillPrompt { uid: string; spriteName: string; newSkillId: string; }
interface PendingEvoPrompt {
  uid: string; fromSpeciesId: string; toSpeciesId: string; isShiny: boolean;
  stage: 'ready' | 'morphing' | 'done'; beforeStats?: Stats; afterStats?: Stats;
}
interface ResolvedVisual { src: string; hurtMode: 'custom' | 'fallback' | 'none'; shinyFilter?: string; }

const LEFT_DISC = { x: 228, y: 384 };
const RIGHT_DISC = { x: 732, y: 384 };
const LEFT_HIT = { x: 228, y: 274 };
const RIGHT_HIT = { x: 732, y: 274 };
const TURN_TIMER_MAX = 20;
const LOW_HP_RATIO = 0.30;

const STAT_LABELS: Record<StatKey, string> = {
  hp: '体力', atk: '攻击', def: '防御', spatk: '特攻', spdef: '特防', spd: '速度',
};
const BATTLE_STAT_LABELS: Record<BattleStatKey, string> = {
  atk: '攻击', def: '防御', spatk: '特攻', spdef: '特防', spd: '速度',
};
const SHORT_STAT_LABELS: Record<BattleStatKey, string> = {
  atk: '攻', def: '防', spatk: '特攻', spdef: '特防', spd: '速',
};
const ITEM_PAGE_SIZE = 5;
const RAIN_DEF_TYPES: ReadonlySet<ElementType> = new Set(['水', '虫', '钢']);
const STAT_ROWS: readonly StatKey[] = ['hp', 'atk', 'def', 'spatk', 'spdef', 'spd'];
const BALL_VARIANT_MAP: Record<string, BallVariant> = {
  ball_normal: 'normal', ball_great: 'great', ball_ultra: 'ultra', ball_master: 'master',
};
const ITEM_ORDER = [
  'ball_normal', 'ball_great', 'ball_ultra', 'ball_master',
  'potion_small', 'potion_mid', 'potion_high', 'status_cure', 'pp_elixir',
];
const TERRAIN_PALETTES: Record<
  TerrainType,
  { rimTop: string; rimBot: string; core: string; coreEdge: string; rock: string; tuft: string; glow: string }
> = {
  grass:   { rimTop: '#8BE82E', rimBot: '#2D7D12', core: '#E4CD78', coreEdge: '#B99844', rock: '#9E8D68', tuft: '#3EA822', glow: 'rgba(130,232,46,0.28)' },
  ice:     { rimTop: '#96F2FF', rimBot: '#1E7EA6', core: '#E5FBFF', coreEdge: '#8FD9EC', rock: '#6CBEDB', tuft: '#BCEEFF', glow: 'rgba(120,238,255,0.34)' },
  sand:    { rimTop: '#F5C453', rimBot: '#9B6218', core: '#FCE39C', coreEdge: '#CFA045', rock: '#8C6233', tuft: '#C99B3B', glow: 'rgba(245,196,83,0.28)' },
  tech:    { rimTop: '#4BE0FF', rimBot: '#1D466E', core: '#416585', coreEdge: '#233B52', rock: '#7AA6C8', tuft: '#6FF3FF', glow: 'rgba(75,224,255,0.34)' },
  arena:   { rimTop: '#FFE06B', rimBot: '#8A5612', core: '#F3DFAC', coreEdge: '#BC9348', rock: '#9E7D4A', tuft: '#FFD147', glow: 'rgba(255,224,107,0.32)' },
  lotus:   { rimTop: '#56D99C', rimBot: '#166E56', core: '#92E8B8', coreEdge: '#3EA87D', rock: '#4B8A79', tuft: '#FF9EC8', glow: 'rgba(86,217,156,0.28)' },
  volcano: { rimTop: '#FF7C38', rimBot: '#611D0D', core: '#54352C', coreEdge: '#2D1A15', rock: '#784839', tuft: '#FFAA33', glow: 'rgba(255,110,42,0.34)' },
  wood:    { rimTop: '#E6A856', rimBot: '#6E3B10', core: '#F2C98A', coreEdge: '#BD833E', rock: '#8A5322', tuft: '#D99B4E', glow: 'rgba(230,168,86,0.26)' },
};

class AbortWaitError extends Error {
  constructor() { super('aborted'); }
}

const cloneSprite = (s: SpriteInstance): SpriteInstance => ({
  ...s,
  ivs: { ...s.ivs }, evs: { ...s.evs },
  skillIds: [...s.skillIds], skillPps: { ...s.skillPps },
  learnedSkillIds: [...s.learnedSkillIds], charms: [...s.charms],
});

const spriteLabel = (s: SpriteInstance): string => s.nickname?.trim() || getSpecies(s.speciesId).name;
const getHpTier = (r: number): 'high' | 'mid' | 'low' => (r > 0.5 ? 'high' : r > LOW_HP_RATIO ? 'mid' : 'low');
const shieldLabel = (k: ShieldState['kind']): string =>
  k === 'holy' ? '圣盾' : k === 'focus' || k === 'charge' ? '蓄力' : '护盾';

function hasStrongMoveAgainst(sprite: SpriteInstance, enemyTypes: readonly ElementType[]): boolean {
  if (sprite.hp <= 0) return false;
  return sprite.skillIds.some((sid) => {
    const sk = getSkill(sid);
    if (sk.category === '变化' && !sk.halfHp) return false;
    if ((sprite.skillPps[sid] ?? sk.pp) <= 0) return false;
    return getTypeEffectiveness(sk.type, enemyTypes).mult >= 2;
  });
}

function getItemBattleTab(it: ItemDef): BattleItemTab {
  if (it.battleCategory) return it.battleCategory;
  if (it.category === 'ball') return 'ball';
  if (it.cureStatus || it.restorePp) return 'status_pp';
  return 'heal';
}

function getItemShortEffect(it: ItemDef): string {
  if (it.shortEffect) return it.shortEffect;
  if (it.category === 'ball') return it.guaranteedCatch ? '100% 必中' : `捕获率 ${it.catchBonus ?? 1}×`;
  if (it.healRatio) return '体力全满';
  if (it.healHp) return `体力 +${it.healHp}`;
  if (it.cureStatus) return '净化异常';
  if (it.restorePp) return `全PP +${it.restorePp}`;
  return '战斗道具';
}

function getShortBlockReason(reason: string | undefined, hp: number): string {
  if (hp <= 0 || reason?.includes('倒下')) return '已倒下';
  if (reason?.includes('PP')) return 'PP已满';
  if (reason?.includes('体力已满') || reason?.includes('满血')) return '满血';
  if (reason?.includes('无异常')) return '无异常';
  return reason ? reason.slice(0, 6) : '不可用';
}

function formatNatureDelta(natureName: string): string {
  const nat = getNature(natureName);
  if (!nat.plus && !nat.minus) return '均衡';
  const plusTxt = nat.plus ? `+${SHORT_STAT_LABELS[nat.plus]}` : '';
  const minusTxt = nat.minus ? `-${SHORT_STAT_LABELS[nat.minus]}` : '';
  return [plusTxt, minusTxt].filter(Boolean).join('/');
}

interface CounterRecommendation {
  source: 'party' | 'storage' | 'wild';
  speciesId: string;
  displaySpeciesId: string;
  name: string;
  types: readonly ElementType[];
  level?: number;
  isShiny: boolean;
  crownGrade?: number;
  tip: string;
}

function pickRecommendedCounter(
  enemyTypes: readonly ElementType[],
  counterTypes: readonly ElementType[],
  party: readonly SpriteInstance[],
  storage?: readonly SpriteInstance[],
): CounterRecommendation | null {
  const scoreOwned = (pet: SpriteInstance): number => {
    const sp = getSpecies(pet.speciesId);
    const maxTypeMult = Math.max(
      ...sp.types.map((t) => getTypeEffectiveness(t, enemyTypes).mult),
    );
    const maxSkillMult = Math.max(
      1,
      ...pet.skillIds.map((sid) => {
        const sk = getSkill(sid);
        if (sk.category === '变化') return 1;
        return getTypeEffectiveness(sk.type, enemyTypes).mult;
      }),
    );
    const best = Math.max(maxTypeMult, maxSkillMult);
    if (best < 2) return 0;
    return best * 1000 + (maxTypeMult >= 2 ? 200 : 0) + pet.level;
  };

  let bestOwned: { pet: SpriteInstance; source: 'party' | 'storage'; score: number } | null = null;
  for (const pet of party) {
    const sc = scoreOwned(pet);
    if (sc > (bestOwned?.score ?? 0)) bestOwned = { pet, source: 'party', score: sc };
  }
  if (storage?.length) {
    for (const pet of storage) {
      const sc = scoreOwned(pet);
      if (sc > (bestOwned?.score ?? 0)) bestOwned = { pet, source: 'storage', score: sc };
    }
  }
  if (bestOwned) {
    const sp = getSpecies(bestOwned.pet.speciesId);
    return {
      source: bestOwned.source,
      speciesId: bestOwned.pet.speciesId,
      displaySpeciesId: getDisplaySpeciesId(bestOwned.pet),
      name: spriteLabel(bestOwned.pet),
      types: sp.types,
      level: bestOwned.pet.level,
      isShiny: bestOwned.pet.isShiny,
      crownGrade: bestOwned.pet.crownGrade,
      tip: bestOwned.source === 'party' ? '治疗后调至首位出战或喂甜甜圈提升等级！' : '可从随身仓库换入队伍迎战！',
    };
  }

  const wanted = counterTypes.length > 0 ? counterTypes : (['斗', '火', '水', '草'] as ElementType[]);
  const candidates = ALL_SPECIES.filter(
    (sp) => !sp.isLegendary && !sp.isMega && sp.types.some((t) => wanted.includes(t)),
  ).sort((a, b) => {
    const aMult = Math.max(...a.types.map((t) => getTypeEffectiveness(t, enemyTypes).mult));
    const bMult = Math.max(...b.types.map((t) => getTypeEffectiveness(t, enemyTypes).mult));
    if (bMult !== aMult) return bMult - aMult;
    const aBase = a.id === a.baseStageId ? 1 : 0;
    const bBase = b.id === b.baseStageId ? 1 : 0;
    if (bBase !== aBase) return bBase - aBase;
    return b.catchRate - a.catchRate;
  });

  const pick = candidates[0] ?? ALL_SPECIES[0];
  if (!pick) return null;
  return {
    source: 'wild',
    speciesId: pick.id,
    displaySpeciesId: pick.id,
    name: pick.name,
    types: pick.types,
    isShiny: false,
    tip: pick.obtainTip || '可在野外探索收服培育！',
  };
}

function mergeGain(prev: LevelUpGain | null, next: LevelUpGain): LevelUpGain {
  if (!prev) return next;
  return {
    fromLevel: prev.fromLevel,
    toLevel: next.toLevel,
    before: prev.before,
    after: next.after,
    delta: {
      hp: next.after.hp - prev.before.hp, atk: next.after.atk - prev.before.atk,
      def: next.after.def - prev.before.def, spatk: next.after.spatk - prev.before.spatk,
      spdef: next.after.spdef - prev.before.spdef, spd: next.after.spd - prev.before.spd,
    },
    newlyLearnedSkillIds: Array.from(new Set([...prev.newlyLearnedSkillIds, ...next.newlyLearnedSkillIds])),
    canEvolveTo: next.canEvolveTo ?? prev.canEvolveTo,
  };
}

// ==================== Compact Subcomponents (Zero Emoji!) ====================

const ElementBadge: React.FC<{ type: ElementType; size?: number; fontSize?: number }> = ({
  type, size = 24, fontSize,
}) => {
  const m = TYPE_META[type];
  return (
    <span
      title={m.fullName}
      style={{
        width: size, height: size, borderRadius: 4, flexShrink: 0, lineHeight: 1,
        background: `linear-gradient(180deg, ${m.highlight} 0%, ${m.bg} 45%, ${m.border} 100%)`,
        border: '2px solid #1B0904',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.55), 0 1px 0 rgba(0,0,0,0.6)',
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        fontSize: fontSize ?? Math.max(11, Math.round(size * 0.56)), fontWeight: 900, color: '#FFFFFF',
        WebkitTextStroke: '1.6px #1B0904', paintOrder: 'stroke fill',
      }}
    >
      {m.short}
    </span>
  );
};

const StarRow: React.FC<{ metal: 'bronze' | 'silver' | 'gold'; stars: 1 | 2 | 3; align?: 'left' | 'right' }> = ({
  metal, stars, align = 'left',
}) => {
  const litCount = metal === 'gold' ? stars + 2 : metal === 'silver' ? stars + 1 : stars;
  const fill = metal === 'gold' ? '#FFD24C' : metal === 'silver' ? '#DCE8F5' : '#E08A48';
  const stroke = metal === 'gold' ? '#703D02' : metal === 'silver' ? '#3B4B5E' : '#572808';
  return (
    <span style={{ display: 'inline-flex', flexDirection: align === 'right' ? 'row-reverse' : 'row', gap: 2 }}>
      {[0, 1, 2, 3, 4].map((i) => (
        <svg key={i} width="15" height="15" viewBox="0 0 20 20" aria-hidden="true">
          <polygon
            points="10,1.5 12.7,7.1 18.9,7.9 14.3,12.2 15.5,18.4 10,15.3 4.5,18.4 5.7,12.2 1.1,7.9 7.3,7.1"
            fill={i < litCount ? fill : '#251813'} stroke={i < litCount ? stroke : '#0E0704'}
            strokeWidth="1.8" strokeLinejoin="round"
          />
        </svg>
      ))}
    </span>
  );
};

const RunBootIcon: React.FC<{ size?: number }> = ({ size = 26 }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" style={{ filter: 'drop-shadow(0 2px 2px rgba(0,0,0,0.55))' }}>
    <path d="M4 13H11M2 18H9M5 23H10" stroke="#A7F3FF" strokeWidth="2.4" strokeLinecap="round" />
    <path d="M14 7H22L21 17L28 19.5C29.5 20.2 30 22 29.5 24.5H12.5V16.5L14 7Z" fill="#F2A444" stroke="#1B0904" strokeWidth="2.4" strokeLinejoin="round" />
    <rect x="12.5" y="23" width="17" height="3.2" rx="1.2" fill="#FFF2C2" stroke="#1B0904" strokeWidth="1.6" />
    <path d="M19 11H22M18.5 14H21.5" stroke="#FFF6D6" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

const SkillEffShield: React.FC<{ mult: number }> = ({ mult }) => {
  if (mult === 0) {
    return (
      <span
        data-eff-badge="immune"
        title="属性无效 · 固定造成 1 点伤害"
        style={{
          position: 'absolute',
          top: -12,
          left: -6,
          zIndex: 5,
          minWidth: 32,
          height: 24,
          padding: '0 6px',
          borderRadius: 5,
          background: 'linear-gradient(180deg, #A855F7 0%, #7E22CE 58%, #4C1D95 100%)',
          border: '2px solid #1B0904',
          boxShadow: 'inset 0 0 0 1.2px #E9D5FF, 0 2px 0 #1B0904',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 12,
          fontWeight: 900,
          color: '#FFFFFF',
          WebkitTextStroke: '1.8px #1B0904',
          paintOrder: 'stroke fill',
          pointerEvents: 'none',
        }}
      >
        1伤
      </span>
    );
  }
  if (mult >= 2) {
    return (
      <span
        data-eff-badge="strong"
        title={mult >= 4 ? '4× 超级克制！' : '2× 属性克制！'}
        style={{
          position: 'absolute',
          top: -15,
          left: -7,
          zIndex: 5,
          width: mult >= 4 ? 36 : 30,
          height: 30,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          filter: 'drop-shadow(0 2px 0 #1B0904) drop-shadow(0 0 5px rgba(255, 112, 24, 0.72))',
          pointerEvents: 'none',
        }}
      >
        <svg width="100%" height="100%" viewBox="0 0 34 32" aria-hidden="true" style={{ position: 'absolute', inset: 0 }}>
          <polygon
            points="17,1.5 32,11 28.5,30 5.5,30 2,11"
            fill="#EE3E0C"
            stroke="#1B0904"
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
          <polygon
            points="17,4.2 29.2,12 26.4,27.6 7.6,27.6 4.8,12"
            fill="none"
            stroke="#FFE875"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
        <span
          style={{
            position: 'relative',
            zIndex: 1,
            marginTop: 4,
            fontSize: mult >= 4 ? 11 : 13,
            fontWeight: 900,
            lineHeight: 1,
            color: '#FFFFFF',
            WebkitTextStroke: '2px #1B0904',
            paintOrder: 'stroke fill',
          }}
        >
          {mult >= 4 ? '4×强' : '强'}
        </span>
      </span>
    );
  }
  if (mult > 0 && mult < 1) {
    return (
      <span
        data-eff-badge="weak"
        title={mult <= 0.25 ? '0.25× 效果极微弱' : '0.5× 效果微弱'}
        style={{
          position: 'absolute',
          top: -14,
          left: -7,
          zIndex: 5,
          width: 30,
          height: 30,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          filter: 'drop-shadow(0 2px 0 #1B0904)',
          pointerEvents: 'none',
        }}
      >
        <svg width="100%" height="100%" viewBox="0 0 34 32" aria-hidden="true" style={{ position: 'absolute', inset: 0 }}>
          <polygon
            points="5.5,2 28.5,2 32,21 17,30.5 2,21"
            fill="#22C55E"
            stroke="#1B0904"
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
          <polygon
            points="7.6,4.4 26.4,4.4 29.2,20 17,27.8 4.8,20"
            fill="#15803D"
            fillOpacity="0.48"
            stroke="#BBF7D0"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
        <span
          style={{
            position: 'relative',
            zIndex: 1,
            marginBottom: 4,
            fontSize: 13,
            fontWeight: 900,
            lineHeight: 1,
            color: '#FFFFFF',
            WebkitTextStroke: '2px #1B0904',
            paintOrder: 'stroke fill',
          }}
        >
          弱
        </span>
      </span>
    );
  }
  return null;
};

const BattlePlatform: React.FC<{ terrain: TerrainType; x: number; y: number; side: 'left' | 'right' }> = ({
  terrain, x, y, side,
}) => {
  const pal = TERRAIN_PALETTES[terrain] ?? TERRAIN_PALETTES.grass;
  const gid = `plat_${terrain}_${side}`;
  return (
    <svg
      width="332" height="92" viewBox="0 0 332 92" aria-hidden="true"
      style={{
        position: 'absolute', left: x - 166, top: y - 44, pointerEvents: 'none',
        filter: `drop-shadow(0 8px 10px rgba(0,0,0,0.52)) drop-shadow(0 0 12px ${pal.glow})`,
      }}
    >
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={pal.rimTop} />
          <stop offset="68%" stopColor={pal.rimBot} />
          <stop offset="100%" stopColor="#1A120C" />
        </linearGradient>
      </defs>
      <ellipse cx="166" cy="54" rx="154" ry="30" fill="#18120C" opacity="0.72" />
      <ellipse cx="166" cy="48" rx="154" ry="31" fill={`url(#${gid})`} stroke="#1B0904" strokeWidth="3" />
      <ellipse cx="166" cy="43" rx="146" ry="26" fill={pal.rimTop} opacity="0.88" />
      <ellipse cx="166" cy="43" rx="108" ry="18" fill={pal.core} stroke={pal.coreEdge} strokeWidth="2.5" />
      {terrain === 'tech' && <ellipse cx="166" cy="43" rx="78" ry="12" fill="none" stroke="#8CF6FF" strokeWidth="1.6" strokeDasharray="10 6" />}
      {terrain === 'arena' && <ellipse cx="166" cy="43" rx="82" ry="13" fill="none" stroke="#E0A526" strokeWidth="2" />}
      <polygon points="34,48 48,28 64,46 56,54 38,54" fill={pal.rock} stroke="#1B0904" strokeWidth="2.2" strokeLinejoin="round" />
      <polygon points="50,49 62,36 74,50" fill={pal.tuft} stroke="#1B0904" strokeWidth="2" strokeLinejoin="round" />
      <polygon points="274,48 286,27 302,49 288,54" fill={pal.rock} stroke="#1B0904" strokeWidth="2.2" strokeLinejoin="round" />
      <polygon points="258,50 272,35 282,50" fill={pal.tuft} stroke="#1B0904" strokeWidth="2" strokeLinejoin="round" />
      <path d="M22 44L30 34L36 45M296 44L304 33L312 45" fill={pal.tuft} stroke="#1B0904" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  );
};

const BuffChipColumn: React.FC<{
  side: 'player' | 'enemy';
  status: StatusEffect;
  shield: ShieldState | null;
  stages: StatStages;
  weather: WeatherType;
  speciesTypes: readonly ElementType[];
}> = ({ side, status, shield, stages, weather, speciesTypes }) => {
  const entries = (Object.entries(stages) as [BattleStatKey, number][]).filter(([, v]) => v !== 0);
  const hasRainDef = weather === 'rain' && speciesTypes.some((t) => RAIN_DEF_TYPES.has(t));
  if (status === 'none' && !shield && entries.length === 0 && !hasRainDef) return null;
  const isLeft = side === 'player';
  return (
    <div
      data-stat-column={side}
      style={{
        position: 'absolute',
        top: 84,
        left: isLeft ? 10 : undefined,
        right: isLeft ? undefined : 10,
        display: 'flex',
        flexDirection: 'column',
        alignItems: isLeft ? 'flex-start' : 'flex-end',
        gap: 5,
        zIndex: 18,
      }}
    >
      {status !== 'none' && (
        <span
          className="sn-stat-pill"
          data-status={status}
          title={STATUS_META[status].tip}
          style={{
            background: STATUS_META[status].bg,
            borderColor: '#1B0904',
            boxShadow: `inset 0 0 0 1.4px ${STATUS_META[status].border}, 0 2px 0 #1B0904`,
            fontSize: 13,
          }}
        >
          {STATUS_META[status].label}
        </span>
      )}
      {hasRainDef && (
        <span
          className="sn-stat-pill"
          data-rain-def="true"
          title="雨天：水、虫、钢系防御与特防翻倍"
          style={{
            background: 'linear-gradient(180deg, #38BDF8 0%, #0284C7 100%)',
            WebkitTextStroke: '2px #062847',
            fontSize: 13,
          }}
        >
          雨防×2
        </span>
      )}
      {shield && (
        <span
          className="sn-stat-pill"
          style={{
            background: 'linear-gradient(180deg, #3B82F6 0%, #1D4ED8 100%)',
            WebkitTextStroke: '2px #0B1F4A',
            fontSize: 13,
          }}
        >
          {shieldLabel(shield.kind)} {shield.turns}T
        </span>
      )}
      {entries.map(([k, v]) => (
        <span
          key={k}
          className={`sn-stat-pill ${v > 0 ? 'is-buff' : 'is-debuff'}`}
          title={`${BATTLE_STAT_LABELS[k]}${v > 0 ? '提升' : '下降'} ${Math.abs(v)} 级`}
        >
          {SHORT_STAT_LABELS[k]}
          {v > 0 ? '↑' : '↓'}
          {Math.abs(v)}
        </span>
      ))}
    </div>
  );
};

const FighterSprite: React.FC<{
  side: 'player' | 'enemy';
  disc: { x: number; y: number };
  name: string;
  isShiny: boolean;
  visual: ResolvedVisual;
  anim: SpritePoseAnim;
  absorbing?: boolean;
  hologram?: boolean;
  onError: () => void;
}> = ({ side, disc, name, isShiny, visual, anim, absorbing, hologram, onError }) => {
  const isPlayer = side === 'player';
  const poseClass =
    anim === 'faint' ? 'sprite-faint'
      : anim === 'hit' ? 'sprite-hit'
        : anim === 'lunge' ? (isPlayer ? 'sprite-lunge-right' : 'sprite-lunge-left')
          : visual.hurtMode === 'custom' ? 'sprite-injured-art'
            : visual.hurtMode === 'fallback' ? 'sprite-injured'
              : 'sprite-idle';
  const innerTransform =
    anim === 'windup' ? `translateX(${isPlayer ? -12 : 12}px) scaleX(1.08) scaleY(0.9)`
      : anim === 'enter' ? 'scale(1.06) translateY(-8px)'
        : anim === 'healBounce' ? 'translateY(-14px) scale(1.05)'
          : undefined;
  const imgFilters = [
    visual.shinyFilter,
    hologram ? 'hue-rotate(155deg) saturate(1.45) brightness(1.16) opacity(0.86)' : undefined,
    'drop-shadow(0 6px 6px rgba(0,0,0,0.42))',
  ].filter(Boolean).join(' ');

  return (
    <div style={{
      position: 'absolute', left: disc.x, top: disc.y + 4, width: 224, height: 224,
      transform: absorbing ? 'translate(-50%, -185%) scale(0.14)' : 'translate(-50%, -100%)',
      opacity: absorbing ? 0.25 : 1,
      transition: absorbing
        ? 'transform 300ms cubic-bezier(0.55, 0.05, 0.85, 0.4), opacity 300ms ease-in'
        : 'opacity 180ms ease',
      display: 'flex', alignItems: 'flex-end', justifyContent: 'center', pointerEvents: 'none', zIndex: 9,
    }}>
      {/* Unified elliptical single-light contact shadow */}
      <div style={{
        position: 'absolute', bottom: -6, left: '50%', transform: 'translateX(-50%)',
        width: 128, height: 24, borderRadius: '50%',
        background: 'radial-gradient(ellipse at center, rgba(16,8,2,0.62) 0%, rgba(16,8,2,0) 74%)',
      }} />
      {isShiny && (
        <div style={{
          position: 'absolute', bottom: -10, left: '50%', transform: 'translateX(-50%)',
          width: 148, height: 30, borderRadius: '50%',
          border: '2.5px solid #FFE45E', boxShadow: '0 0 12px rgba(255,224,90,0.85)', opacity: 0.8,
        }} />
      )}
      <div
        className={poseClass}
        style={{
          display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
          transform: innerTransform,
          transition: 'transform 120ms cubic-bezier(0.22, 1, 0.36, 1)',
          filter: absorbing
            ? 'brightness(2.4) sepia(1) hue-rotate(8deg) saturate(4)'
            : anim === 'stagger' ? 'brightness(2.5) saturate(0.2)' : undefined,
        }}
      >
        <img
          src={visual.src} alt={name} draggable={false}
          data-side={side} data-hurt={visual.hurtMode} onError={onError}
          style={{
            maxWidth: 214, maxHeight: 214, objectFit: 'contain',
            // All sprite PNGs natively face RIGHT -> player stays 1, enemy mirrors -1
            transform: isPlayer ? 'scaleX(1)' : 'scaleX(-1)',
            filter: imgFilters,
          }}
        />
      </div>
      {/* Fallback sweat droplets ONLY when low HP and no custom _hurt.png */}
      {visual.hurtMode === 'fallback' && [
        { top: 34, offset: 36, size: 14, delay: '0s', fill: '#74E3FF' },
        { top: 52, offset: 22, size: 11, delay: '0.45s', fill: '#BAE6FD' },
      ].map((d, i) => (
        <svg
          key={i} width={d.size} height={d.size + 4} viewBox="0 0 14 18" aria-hidden="true"
          style={{
            position: 'absolute', top: d.top,
            right: isPlayer ? d.offset : undefined, left: isPlayer ? undefined : d.offset,
            animation: `sweatDrop 1.15s ease-in ${d.delay} infinite`,
          }}
        >
          <path d="M7 1C7 1 12 7.5 12 11.5C12 14.5 9.8 17 7 17C4.2 17 2 14.5 2 11.5C2 7.5 7 1 7 1Z" fill={d.fill} stroke="#0C4A6E" strokeWidth="1.6" />
        </svg>
      ))}
    </div>
  );
};

/** 55-deg hinged mechanical sprite ball + golden equilateral triangle suction beam */
const CaptureBallSvg: React.FC<{ visual: CaptureVisual }> = ({ visual }) => {
  const topFill =
    visual.variant === 'great' ? '#2563EB'
      : visual.variant === 'ultra' ? '#27272A'
        : visual.variant === 'master' ? '#7E22CE' : '#E52521';
  const triFill = visual.variant === 'master' ? '#FF5EC4' : '#FFD24C';
  return (
    <div
      data-capture-stage={visual.stage}
      style={{
        position: 'absolute', left: visual.x, top: visual.y, pointerEvents: 'none', zIndex: 18,
        transform: `translate(-50%, -50%) rotate(${visual.wobbleDeg}deg)`,
        transition:
          visual.stage === 'throw'
            ? 'left 340ms cubic-bezier(0.22,0.9,0.3,1), top 340ms cubic-bezier(0.18,1.35,0.45,1), transform 340ms linear'
            : visual.stage === 'drop1' || visual.stage === 'drop2' || visual.stage === 'rest'
              ? 'top 150ms cubic-bezier(0.55,0.05,0.75,0.95), transform 120ms ease-out'
              : 'transform 130ms cubic-bezier(0.34,1.56,0.64,1)',
      }}
    >
      {visual.stage === 'absorb' && (
        <svg width="240" height="210" viewBox="0 0 240 210" aria-hidden="true" style={{
          position: 'absolute', left: -120, top: 4, pointerEvents: 'none',
          filter: 'drop-shadow(0 0 14px rgba(255,214,72,0.9))',
        }}>
          <defs>
            <linearGradient id="suctionBeamGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FFFBE0" stopOpacity="0.96" />
              <stop offset="45%" stopColor="#FFD24C" stopOpacity="0.68" />
              <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.08" />
            </linearGradient>
          </defs>
          <polygon points="120,0 16,196 224,196" fill="url(#suctionBeamGrad)" />
          <polygon points="120,0 64,196 176,196" fill="#FFFDF0" opacity="0.45" />
          <polygon points="120,24 94,70 146,70" fill="none" stroke="#FFF9D6" strokeWidth="2.2" opacity="0.85" />
          <polygon points="120,54 78,128 162,128" fill="none" stroke="#FFE266" strokeWidth="2" opacity="0.65" />
          <circle cx="96" cy="112" r="4" fill="#FFFDF0" />
          <circle cx="144" cy="96" r="3.5" fill="#FFE866" />
          <circle cx="116" cy="148" r="5" fill="#FFF6B8" />
        </svg>
      )}
      {visual.stage === 'caught' && (
        <svg width="190" height="190" viewBox="0 0 190 190" aria-hidden="true" style={{
          position: 'absolute', left: -95, top: -95, pointerEvents: 'none',
          animation: 'modalPop 360ms cubic-bezier(0.22,1,0.36,1)',
        }}>
          {Array.from({ length: 12 }).map((_, i) => {
            const a = (i * 30 * Math.PI) / 180;
            const d = i % 2 === 0 ? 72 : 52;
            return (
              <polygon
                key={i}
                transform={`translate(${95 + Math.cos(a) * d},${95 + Math.sin(a) * d}) scale(${i % 2 === 0 ? 1 : 0.72})`}
                points="0,-11 3,-3.5 11,-3 4.8,2 6.8,10 0,5.5 -6.8,10 -4.8,2 -11,-3 -3,-3.5"
                fill={i % 3 === 0 ? '#FFFDF0' : '#FFD24C'} stroke="#6E3B04" strokeWidth="1.5"
              />
            );
          })}
        </svg>
      )}
      {visual.stage === 'fail' && (
        <svg width="150" height="150" viewBox="0 0 150 150" aria-hidden="true" style={{ position: 'absolute', left: -75, top: -75 }}>
          <circle cx="75" cy="75" r="56" fill="#FF4D4D" opacity="0.45" />
          <circle cx="75" cy="75" r="34" fill="#FFF3C4" opacity="0.72" />
        </svg>
      )}
      <svg width="56" height="56" viewBox="0 0 64 64" aria-hidden="true" style={{
        overflow: 'visible',
        filter: visual.flash ? 'brightness(1.75) drop-shadow(0 0 14px #FFE866)' : 'drop-shadow(0 4px 6px rgba(0,0,0,0.65))',
      }}>
        {visual.lidDeg !== 0 && <ellipse cx="32" cy="32" rx="22" ry="9" fill="#FFF6B8" stroke="#F59E0B" strokeWidth="2.5" />}
        <path d="M 6 32 A 26 26 0 0 0 58 32 Z" fill="#FAF8F5" stroke="#1E110B" strokeWidth="4.5" />
        <rect x="6" y="29" width="52" height="5.5" fill="#1E110B" />
        <g style={{ transformOrigin: '8px 32px', transform: `rotate(${visual.lidDeg}deg)`, transition: 'transform 160ms cubic-bezier(0.22,1,0.36,1)' }}>
          <path d="M 6 32 A 26 26 0 0 1 58 32 Z" fill={topFill} stroke="#1E110B" strokeWidth="4.5" />
          <ellipse cx="22" cy="18" rx="7.5" ry="4" transform="rotate(-24 22 18)" fill="rgba(255,255,255,0.45)" />
          {visual.variant === 'ultra' && <path d="M 16 14 L 24 26 L 40 26 L 48 14" fill="none" stroke="#FFD24C" strokeWidth="3.8" strokeLinecap="round" />}
          {visual.variant === 'great' && <path d="M 12 20 L 21 15 M 52 20 L 43 15" stroke="#EF4444" strokeWidth="4" strokeLinecap="round" />}
          <rect x="6" y="27.5" width="52" height="4.5" fill="#1E110B" />
        </g>
        <polygon points="32,19 44,40 20,40" fill={visual.stage === 'caught' ? '#FFFBE0' : triFill} stroke="#1E110B" strokeWidth="3.6" strokeLinejoin="round" />
        <polygon points="32,25 38.5,36.5 25.5,36.5" fill="#FFF9D6" />
      </svg>
    </div>
  );
};

/** Distinct 17-element beam & impact burst VFX layer */
const BattleVfxLayer: React.FC<{ vfx: VfxOverlayState | null }> = ({ vfx }) => {
  if (!vfx) return null;
  const from = vfx.fromSide === 'player' ? LEFT_HIT : RIGHT_HIT;
  const to = vfx.toSide === 'player' ? LEFT_HIT : RIGHT_HIT;
  const dir = to.x > from.x ? 1 : -1;

  if (vfx.mode === 'beam') {
    const midX = (from.x + to.x) / 2;
    const midY = (from.y + to.y) / 2 - 18;
    const boltPts = `${from.x},${from.y} ${from.x + dir * 120},${from.y - 36} ${midX},${midY + 28} ${midX + dir * 125},${to.y - 32} ${to.x},${to.y}`;
    return (
      <svg key={vfx.id} width="960" height="440" viewBox="0 0 960 440" aria-hidden="true" style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none', zIndex: 14 }}>
        <defs>
          <linearGradient id={`beam_${vfx.id}`} x1={dir > 0 ? '0%' : '100%'} y1="0%" x2={dir > 0 ? '100%' : '0%'} y2="0%">
            <stop offset="0%" stopColor={vfx.accent} stopOpacity="0.25" />
            <stop offset="48%" stopColor={vfx.color} stopOpacity="0.96" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="1" />
          </linearGradient>
        </defs>
        {vfx.kind === 'bolt' ? (
          <>
            <polyline points={boltPts} fill="none" stroke="#FFE85E" strokeWidth="18" strokeLinecap="round" strokeLinejoin="round" opacity="0.62" />
            <polyline points={boltPts} fill="none" stroke="#FFFFFF" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
          </>
        ) : (
          <>
            <path d={`M ${from.x} ${from.y} Q ${midX} ${midY} ${to.x} ${to.y}`} fill="none" stroke={`url(#beam_${vfx.id})`} strokeWidth="28" strokeLinecap="round" opacity="0.74" />
            <path d={`M ${from.x} ${from.y} Q ${midX} ${midY} ${to.x} ${to.y}`} fill="none" stroke="#FFFFFF" strokeWidth="9" strokeLinecap="round" />
            {[-24, 0, 24].map((dy, i) => (
              <circle key={i} cx={from.x + (to.x - from.x) * (0.42 + i * 0.22)} cy={from.y + dy * 0.7 - 8} r={10 - i * 2} fill={i === 1 ? '#FFF' : vfx.accent} stroke={vfx.color} strokeWidth="3" />
            ))}
          </>
        )}
      </svg>
    );
  }

  const isSupport = vfx.kind === 'heal' || vfx.kind === 'buff' || vfx.kind === 'shield';
  const starPts = (n: number, rOut: number, rIn: number, phase = 0) =>
    Array.from({ length: n * 2 }).map((_, i) => {
      const a = (i * Math.PI) / n + phase;
      const r = i % 2 === 0 ? rOut : rIn;
      return `${(140 + Math.cos(a) * r).toFixed(1)},${(140 + Math.sin(a) * r).toFixed(1)}`;
    }).join(' ');

  return (
    <svg key={vfx.id} width="280" height="280" viewBox="0 0 280 280" aria-hidden="true" style={{
      position: 'absolute', left: to.x - 140, top: to.y - 140, pointerEvents: 'none', zIndex: 15,
      animation: 'modalPop 180ms cubic-bezier(0.22,1,0.36,1)',
    }}>
      {isSupport ? (
        <>
          <ellipse cx="140" cy="186" rx="92" ry="26" fill={vfx.accent} opacity="0.45" stroke={vfx.color} strokeWidth="4" />
          {vfx.kind === 'shield' ? (
            <polygon points="140,48 212,86 212,172 140,214 68,172 68,86" fill={vfx.accent} fillOpacity="0.28" stroke="#FFFBE0" strokeWidth="6" />
          ) : Array.from({ length: 8 }).map((_, i) => {
            const px = 72 + i * 20;
            const py = 180 - ((i * 37) % 105);
            return vfx.kind === 'heal'
              ? <path key={i} d={`M ${px} ${py - 10} V ${py + 10} M ${px - 10} ${py} H ${px + 10}`} stroke={i % 2 === 0 ? '#7CFF80' : '#FFF'} strokeWidth="4.5" strokeLinecap="round" />
              : <polygon key={i} points={`${px},${py - 14} ${px + 10},${py + 4} ${px + 4},${py + 4} ${px + 4},${py + 14} ${px - 4},${py + 14} ${px - 4},${py + 4} ${px - 10},${py + 4}`} fill={i % 2 === 0 ? '#FFE866' : vfx.accent} stroke="#1B0904" strokeWidth="1.5" />;
          })}
        </>
      ) : (
        <>
          <circle cx="140" cy="140" r="102" fill="none" stroke={vfx.accent} strokeWidth="8" strokeDasharray="24 12" opacity="0.88" />
          <polygon points={starPts(8, 116, 46)} fill={vfx.color} fillOpacity="0.84" stroke="#1B0904" strokeWidth="3.5" strokeLinejoin="round" />
          <polygon points={starPts(6, 64, 26, 0.14)} fill="#FFFDF2" />
          {(vfx.kind === 'slash' || vfx.kind === 'shadow' || vfx.kind === 'steel') && (
            <>
              <path d="M 60 66 L 222 214" stroke="#FFF" strokeWidth="10" strokeLinecap="round" />
              <path d="M 88 52 L 236 186" stroke={vfx.accent} strokeWidth="6" strokeLinecap="round" />
            </>
          )}
          {vfx.kind === 'ice' && <polygon points={starPts(6, 98, 72)} fill="none" stroke="#E0FBFF" strokeWidth="4" />}
          {(vfx.kind === 'psychic' || vfx.kind === 'holy') && <circle cx="140" cy="140" r="76" fill="none" stroke="#FFF9D6" strokeWidth="5" opacity="0.85" />}
          {Array.from({ length: 8 }).map((_, i) => {
            const a = (i * Math.PI) / 4 + 0.25;
            return <circle key={i} cx={140 + Math.cos(a) * 124} cy={140 + Math.sin(a) * 124} r={i % 2 === 0 ? 7.5 : 5} fill={i % 2 === 0 ? vfx.accent : '#FFF'} stroke="#1B0904" strokeWidth="2" />;
          })}
        </>
      )}
    </svg>
  );
};

// ==================== Main BattleStage Component ====================

export const BattleStage: React.FC<BattleStageProps> = ({
  config, party, inventory, costumeBonus, timerEnabled, onToggleTimer,
  onFinish, battleDebugRef, debugRef, tutorialMode, onSkipTutorial,
  screenShakeEnabled = true, battleTimerEnabled, heroCostumeId,
  heroGender = 'boy', playerName = '少年训练师', storageCount,
  hideItems, battleMode, gymBadgeCount = 0, honorVipLevel = 0,
  caughtSpecies, storage,
}) => {
  const initialPlayerTeam = useMemo(
    () => (config.playerOverrideTeam?.length ? config.playerOverrideTeam : party).map(cloneSprite),
    [config.playerOverrideTeam, party],
  );
  const initialEnemyTeam = useMemo(() => config.enemyTeam.map(cloneSprite), [config.enemyTeam]);
  const firstAliveIdx = Math.max(0, initialPlayerTeam.findIndex((s) => s.hp > 0));

  const resolvedMode: BattleMode = battleMode ?? config.mode;
  const isGymBattle = resolvedMode === 'gym' || Boolean(config.gymId);
  const isLegendBattle = resolvedMode === 'legend' || Boolean(config.isLegendChallenge);
  const isGymRestricted = Boolean(config.forbidItemsAndRun || (resolvedMode === 'gym' && config.canEscape === false));
  const isTwoHexDuel = !tutorialMode && (isGymRestricted || resolvedMode === 'gym' || resolvedMode === 'trainer');
  const isThreeHexNoItems = !tutorialMode && !isTwoHexDuel && Boolean(hideItems || config.hideItems || isLegendBattle);
  const isTrainerOrGym = resolvedMode !== 'wild';
  const canUseItemsNow =
    tutorialMode === 'xiaowu' ? false
      : tutorialMode === 'capture' ? true
        : !isTwoHexDuel && !isThreeHexNoItems;
  const canSwitchNow = !tutorialMode;
  const showEscapeHex = !tutorialMode && !isTwoHexDuel;
  const canEscapeNow = Boolean(showEscapeHex && config.canEscape !== false && !isGymRestricted);
  const canCatchNow = Boolean(config.canCatch && canUseItemsNow && tutorialMode !== 'xiaowu');

  const [playerTeam, setPlayerTeam] = useState<SpriteInstance[]>(initialPlayerTeam);
  const [enemyTeam, setEnemyTeam] = useState<SpriteInstance[]>(initialEnemyTeam);
  const [pIdx, setPIdx] = useState(firstAliveIdx);
  const [eIdx, setEIdx] = useState(0);
  const [phase, setPhase] = useState<BattlePhase>('intro');
  const [introStage, setIntroStage] = useState<IntroStage>('shutter');
  const [showShutter, setShowShutter] = useState(true);
  const [shutterImgFailed, setShutterImgFailed] = useState(false);
  const [battlePotionImgFailed, setBattlePotionImgFailed] = useState(false);
  const [dockMode, setDockMode] = useState<DockMode>('log');
  const [turnCount, setTurnCount] = useState(1);
  const [weather, setWeather] = useState<WeatherType>(config.weather);
  const [speedMult, setSpeedMult] = useState<1 | 2>(1);
  const [localTimerOn, setLocalTimerOn] = useState<boolean>(
    config.forcedTimerEnabled ?? battleTimerEnabled ?? timerEnabled ?? true,
  );
  const [timerSec, setTimerSec] = useState(TURN_TIMER_MAX);

  // V3 tabbed item dock + inline 6-slot ally target picker + Master Ball confirm + inline feedback pill
  const [itemTab, setItemTab] = useState<BattleItemTab>(canCatchNow ? 'ball' : 'heal');
  const [itemPage, setItemPage] = useState(0);
  const [hoveredItemId, setHoveredItemId] = useState<string | null>(null);
  const [pendingTargetItem, setPendingTargetItem] = useState<ItemDef | null>(null);
  const [confirmMasterBall, setConfirmMasterBall] = useState(false);
  const [dockFeedback, setDockFeedback] = useState<string | null>(null);
  const [lastThrownBallId, setLastThrownBallId] = useState<string>('ball_normal');
  const [captureView, setCaptureView] = useState<CaptureSummaryView>('spotlight');
  const [resultGymRank, setResultGymRank] = useState<GymRank | undefined>(undefined);
  const [resultLegendRank, setResultLegendRank] = useState<LegendRank | undefined>(undefined);

  const [pStatus, setPStatus] = useState<StatusEffect>('none');
  const [eStatus, setEStatus] = useState<StatusEffect>('none');
  const [pStages, setPStages] = useState<StatStages>(createDefaultStages);
  const [eStages, setEStages] = useState<StatStages>(createDefaultStages);
  const [pShield, setPShield] = useState<ShieldState | null>(null);
  const [eShield, setEShield] = useState<ShieldState | null>(null);

  const [logText, setLogText] = useState(config.introLine ?? `${config.title} 开始了！`);
  const [hoveredSkillId, setHoveredSkillId] = useState<string | null>(null);
  const [showTurnBanner, setShowTurnBanner] = useState(false);
  const [turnBannerKey, setTurnBannerKey] = useState(0);
  const [pAnim, setPAnim] = useState<SpritePoseAnim>('none');
  const [eAnim, setEAnim] = useState<SpritePoseAnim>('none');
  const [playerVisible, setPlayerVisible] = useState(false);
  const [enemyHiddenByBall, setEnemyHiddenByBall] = useState(false);
  const [enemyAbsorbing, setEnemyAbsorbing] = useState(false);
  const [introBallArc, setIntroBallArc] = useState(false);
  const [camera, setCamera] = useState<CameraState>({ dx: 0, dy: 0, scale: 1, rot: 0 });
  const [impactCrush, setImpactCrush] = useState(false);
  const [impactFlash, setImpactFlash] = useState(false);
  const [shakeTier, setShakeTier] = useState<ShakeTier>('none');
  const [shakeSeq, setShakeSeq] = useState(0);
  const [vfx, setVfx] = useState<VfxOverlayState | null>(null);
  const [popups, setPopups] = useState<DamagePopup[]>([]);
  const [captureVis, setCaptureVis] = useState<CaptureVisual | null>(null);
  const [failedHurtKeys, setFailedHurtKeys] = useState<Record<string, boolean>>({});
  const [failedShinyKeys, setFailedShinyKeys] = useState<Record<string, boolean>>({});
  const [consumed, setConsumed] = useState<Record<string, number>>({});
  const [bonusTutorialBalls, setBonusTutorialBalls] = useState(0);

  // Result & growth ceremonies
  const [outcome, setOutcome] = useState<'win' | 'lose' | 'caught' | 'escape' | null>(null);
  const [resultStep, setResultStep] = useState<ResultStep>('summary');
  const [caughtSprite, setCaughtSprite] = useState<SpriteInstance | undefined>(undefined);
  const [mergedGains, setMergedGains] = useState<MergedGain[]>([]);
  const [selectedGainUid, setSelectedGainUid] = useState<string | null>(null);
  const [earnedPearls, setEarnedPearls] = useState(0);
  const [earnedStamps, setEarnedStamps] = useState(0);
  const [earnedExpTotal, setEarnedExpTotal] = useState(0);
  const [earnedItems, setEarnedItems] = useState<{ itemId: string; count: number }[]>([]);
  const [pendingEvolveUids, setPendingEvolveUids] = useState<string[]>([]);
  const [skillQueue, setSkillQueue] = useState<PendingSkillPrompt[]>([]);
  const [evoQueue, setEvoQueue] = useState<PendingEvoPrompt[]>([]);
  const [evoFlashAlt, setEvoFlashAlt] = useState(false);

  // Live refs for ordered async turn runner (prevents stale closures & races)
  const pTeamRef = useRef(initialPlayerTeam);
  const eTeamRef = useRef(initialEnemyTeam);
  const pIdxRef = useRef(firstAliveIdx);
  const eIdxRef = useRef(0);
  const pStatusRef = useRef<StatusEffect>('none');
  const eStatusRef = useRef<StatusEffect>('none');
  const pStagesRef = useRef<StatStages>(createDefaultStages());
  const eStagesRef = useRef<StatStages>(createDefaultStages());
  const pShieldRef = useRef<ShieldState | null>(null);
  const eShieldRef = useRef<ShieldState | null>(null);
  const weatherRef = useRef<WeatherType>(config.weather);
  const turnRef = useRef(1);
  const phaseRef = useRef<BattlePhase>('intro');
  const dockRef = useRef<DockMode>('log');
  const speedRef = useRef<1 | 2>(1);
  const tieToggleRef = useRef(false);
  const lastTakenRef = useRef<{ player: { dmg: number; cat: SkillCategory | null }; enemy: { dmg: number; cat: SkillCategory | null } }>({
    player: { dmg: 0, cat: null }, enemy: { dmg: 0, cat: null },
  });
  const gainsMapRef = useRef<Record<string, MergedGain>>({});
  const expTotalRef = useRef(0);
  const pendingEvoSetRef = useRef<Set<string>>(new Set());
  const consumedRef = useRef<Record<string, number>>({});
  const bonusBallsRef = useRef(0);
  const seqRef = useRef({ popup: 1, vfx: 1 });
  const mountedRef = useRef(true);
  const skipWaitRef = useRef<(() => void) | null>(null);
  const introFastFwdRef = useRef(false);
  const finishedOnceRef = useRef(false);
  const evoIntervalRef = useRef<number | null>(null);
  const prevLowHpRef = useRef({ player: false, enemy: false });
  const pSleepTurnsRef = useRef(0);
  const eSleepTurnsRef = useRef(0);
  const playerDeathsRef = useRef(0);
  const lastThrownBallIdRef = useRef<string>('ball_normal');
  const dockFeedbackTimerRef = useRef<number | null>(null);

  const effectiveTimerEnabled =
    config.forcedTimerEnabled ?? battleTimerEnabled ?? timerEnabled ?? localTimerOn;

  useEffect(() => { speedRef.current = speedMult; }, [speedMult]);
  useEffect(() => { phaseRef.current = phase; }, [phase]);
  useEffect(() => { dockRef.current = dockMode; }, [dockMode]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      skipWaitRef.current?.();
      if (evoIntervalRef.current !== null) window.clearInterval(evoIntervalRef.current);
      if (dockFeedbackTimerRef.current !== null) window.clearTimeout(dockFeedbackTimerRef.current);
    };
  }, []);

  const clearDockFeedback = useCallback(() => {
    if (dockFeedbackTimerRef.current !== null) {
      window.clearTimeout(dockFeedbackTimerRef.current);
      dockFeedbackTimerRef.current = null;
    }
    setDockFeedback(null);
  }, []);

  const showDockFeedback = useCallback((msg: string) => {
    setDockFeedback(msg);
    if (dockFeedbackTimerRef.current !== null) {
      window.clearTimeout(dockFeedbackTimerRef.current);
    }
    dockFeedbackTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setDockFeedback(null);
      dockFeedbackTimerRef.current = null;
    }, 2200);
  }, []);

  const wait = useCallback((ms: number, allowSkip = true): Promise<void> => {
    const scaled = Math.max(16, Math.round(ms / speedRef.current));
    return new Promise((resolve, reject) => {
      if (!mountedRef.current) { reject(new AbortWaitError()); return; }
      let settled = false;
      const done = (aborted: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(tid);
        if (skipWaitRef.current === onSkip) skipWaitRef.current = null;
        if (aborted || !mountedRef.current) reject(new AbortWaitError());
        else resolve();
      };
      const onSkip = () => { if (!mountedRef.current) done(true); else if (allowSkip) done(false); };
      if (allowSkip) skipWaitRef.current = onSkip;
      const tid = window.setTimeout(() => done(false), scaled);
    });
  }, []);

  const syncTeams = useCallback(() => {
    setPlayerTeam(pTeamRef.current.map((s) => ({ ...s, skillPps: { ...s.skillPps }, skillIds: [...s.skillIds] })));
    setEnemyTeam(eTeamRef.current.map((s) => ({ ...s, skillPps: { ...s.skillPps }, skillIds: [...s.skillIds] })));
  }, []);

  const pushPopup = useCallback((side: 'player' | 'enemy', text: string, tone: DamagePopup['tone'], offsetY = 0) => {
    const id = seqRef.current.popup++;
    setPopups((prev) => [...prev.slice(-6), { id, side, text, tone, offsetY }]);
    window.setTimeout(() => { if (mountedRef.current) setPopups((p) => p.filter((x) => x.id !== id)); }, 980);
  }, []);

  const triggerShake = useCallback((tier: ShakeTier) => {
    if (!screenShakeEnabled || tier === 'none') return;
    setShakeTier('none');
    window.requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      setShakeSeq((n) => n + 1);
      setShakeTier(tier);
    });
  }, [screenShakeEnabled]);

  const resetCamera = useCallback(() => {
    setCamera({ dx: 0, dy: 0, scale: 1, rot: 0 });
    setImpactCrush(false);
    setImpactFlash(false);
  }, []);

  const getItemCount = useCallback((itemId: string) =>
    Math.max(0, (inventory[itemId] ?? 0) + (itemId === 'ball_normal' ? bonusTutorialBalls : 0) - (consumed[itemId] ?? 0)),
  [inventory, consumed, bonusTutorialBalls]);

  const consumeOneItem = useCallback((itemId: string) => {
    if (itemId === 'ball_normal' && bonusBallsRef.current > 0) {
      bonusBallsRef.current -= 1;
      setBonusTutorialBalls(bonusBallsRef.current);
      return;
    }
    const next = { ...consumedRef.current, [itemId]: (consumedRef.current[itemId] ?? 0) + 1 };
    consumedRef.current = next;
    setConsumed(next);
  }, []);

  const checkLowHpTransition = useCallback((side: 'player' | 'enemy') => {
    const sp = side === 'player' ? pTeamRef.current[pIdxRef.current] : eTeamRef.current[eIdxRef.current];
    if (!sp) return;
    const maxHp = calcStats(sp, side === 'player' ? costumeBonus : undefined).hp;
    const isLow = sp.hp > 0 && sp.hp / Math.max(1, maxHp) <= LOW_HP_RATIO;
    const wasLow = prevLowHpRef.current[side];
    prevLowHpRef.current[side] = isLow;
    const setAnim = side === 'player' ? setPAnim : setEAnim;
    if (!wasLow && isLow) {
      setAnim('stagger');
      window.setTimeout(() => { if (mountedRef.current) setAnim((c) => (c === 'stagger' ? 'none' : c)); }, 125);
    } else if (wasLow && !isLow && sp.hp > 0) {
      setAnim('healBounce');
      window.setTimeout(() => { if (mountedRef.current) setAnim((c) => (c === 'healBounce' ? 'none' : c)); }, 260);
    }
  }, [costumeBonus]);

  const enterPlayerInput = useCallback((banner: boolean) => {
    if (!mountedRef.current) return;
    resetCamera();
    setPhase('input'); phaseRef.current = 'input';
    setDockMode('skills'); dockRef.current = 'skills';
    setTimerSec(TURN_TIMER_MAX);
    setHoveredSkillId(null);
    setHoveredItemId(null);
    setPendingTargetItem(null);
    setConfirmMasterBall(false);
    if (banner) {
      setTurnBannerKey((k) => k + 1);
      setShowTurnBanner(true);
      audio.playSfx('turnBanner');
      window.setTimeout(() => { if (mountedRef.current) setShowTurnBanner(false); }, Math.round(580 / speedRef.current));
    }
  }, [resetCamera]);

  // EXP reward (catch = 85%, alive bench = 35% shared!)
  const awardExpForEnemy = useCallback((enemy: SpriteInstance, isCatch: boolean) => {
    const baseExp = calcBattleExpReward(enemy, isTrainerOrGym, isCatch);
    const mainExp = Math.max(20, Math.round(baseExp * (config.rewardExpMult ?? 1)));
    const benchExp = calcBenchExpShare(mainExp);
    expTotalRef.current += mainExp;
    if (config.playerOverrideTeam) return { mainExp, benchExp };

    const activeIdx = pIdxRef.current;
    pTeamRef.current.forEach((member, i) => {
      if (member.hp <= 0) return;
      const share = i === activeIdx ? mainExp : benchExp;
      if (share <= 0) return;
      const gain = addExp(member, share, costumeBonus);
      const prev = gainsMapRef.current[member.uid];
      gainsMapRef.current[member.uid] = {
        uid: member.uid, speciesId: member.speciesId, displaySpeciesId: getDisplaySpeciesId(member),
        name: spriteLabel(member), isShiny: member.isShiny, crownGrade: member.crownGrade,
        expGained: (prev?.expGained ?? 0) + share,
        gain: gain ? mergeGain(prev?.gain ?? null, gain) : (prev?.gain ?? null),
      };
      if (gain?.canEvolveTo) pendingEvoSetRef.current.add(member.uid);
    });
    syncTeams();
    return { mainExp, benchExp };
  }, [config.playerOverrideTeam, config.rewardExpMult, costumeBonus, isTrainerOrGym, syncTeams]);

  const openResultScreen = useCallback((finalOutcome: 'win' | 'lose' | 'caught' | 'escape', caught?: SpriteInstance) => {
    resetCamera();
    setPendingTargetItem(null);
    setConfirmMasterBall(false);
    setHoveredItemId(null);
    setHoveredSkillId(null);
    if (finalOutcome === 'escape') {
      if (!finishedOnceRef.current) {
        finishedOnceRef.current = true;
        onFinish({
          outcome: 'escape', updatedParty: pTeamRef.current.map(cloneSprite),
          consumedItems: { ...consumedRef.current }, earnedPearls: 0, earnedStamps: 0,
          earnedExp: expTotalRef.current, earnedItems: [], pendingEvolveUids: [],
          turnsPlayed: turnRef.current, turns: turnRef.current,
          playerDeaths: playerDeathsRef.current, anyLeveledUp: false,
        });
      }
      return;
    }

    const won = finalOutcome === 'win' || finalOutcome === 'caught';
    const avgLv = eTeamRef.current.reduce((a, s) => a + s.level, 0) / Math.max(1, eTeamRef.current.length);
    const computedGymRank = won && isGymBattle ? evaluateGymRank(turnRef.current, playerDeathsRef.current) : undefined;
    const computedLegendRank = won && isLegendBattle ? evaluateLegendRank(turnRef.current, playerDeathsRef.current) : undefined;

    setOutcome(finalOutcome);
    setResultStep('summary');
    setCaptureView('spotlight');
    setCaughtSprite(caught);
    setResultGymRank(computedGymRank);
    setResultLegendRank(computedLegendRank);
    setEarnedPearls(won ? (config.rewardPearls ?? calcPearlReward(avgLv, isTrainerOrGym)) : 0);
    setEarnedStamps(won ? (config.rewardStamps ?? 0) : 0);
    setEarnedExpTotal(expTotalRef.current);
    setEarnedItems(won ? (config.rewardItems ?? []) : []);
    setLogText(
      finalOutcome === 'caught'
        ? `收服成功！【${caught ? spriteLabel(caught) : '新伙伴'}】成为了你的冒险同伴！`
        : finalOutcome === 'win'
          ? '战斗胜利！'
          : '全队体力耗尽，查看战术分析后再来挑战吧！',
    );

    const list = Object.values(gainsMapRef.current);
    setMergedGains(list);
    setSelectedGainUid((list.find((g) => g.gain !== null) ?? list[0])?.uid ?? null);

    const evoUids = Array.from(pendingEvoSetRef.current);
    setPendingEvolveUids(evoUids);

    const sQueue: PendingSkillPrompt[] = [];
    const eQueue: PendingEvoPrompt[] = [];
    if (won && !config.playerOverrideTeam) {
      for (const item of list) {
        if (!item.gain) continue;
        const sp = pTeamRef.current.find((m) => m.uid === item.uid);
        if (!sp || sp.skillIds.length < 4) continue;
        for (const sid of item.gain.newlyLearnedSkillIds) {
          if (!sp.skillIds.includes(sid)) sQueue.push({ uid: sp.uid, spriteName: spriteLabel(sp), newSkillId: sid });
        }
      }
      for (const uid of evoUids) {
        const sp = pTeamRef.current.find((m) => m.uid === uid);
        const def = sp ? getSpecies(sp.speciesId) : null;
        if (sp && def?.evolvesTo && def.evolveLevel && sp.level >= def.evolveLevel) {
          eQueue.push({ uid: sp.uid, fromSpeciesId: sp.speciesId, toSpeciesId: def.evolvesTo, isShiny: sp.isShiny, stage: 'ready' });
        }
      }
    }
    setSkillQueue(sQueue);
    setEvoQueue(eQueue);
    setPhase('result'); phaseRef.current = 'result';
    setDockMode('log');

    const anyLeveledUp = list.some((g) => g.gain !== null);
    if (finalOutcome === 'win') {
      audio.playSfx('victoryFanfare');
    }
    if (won && anyLeveledUp) {
      window.setTimeout(() => {
        if (mountedRef.current) audio.playSfx('levelUp');
      }, finalOutcome === 'win' ? 280 : 120);
    }
  }, [config, isGymBattle, isLegendBattle, isTrainerOrGym, onFinish, resetCamera]);

  const commitFinish = useCallback((evoUidsOverride?: string[]) => {
    if (finishedOnceRef.current || !outcome) return;
    finishedOnceRef.current = true;
    audio.playSfx('click');
    const anyLeveledUp = mergedGains.some((g) => g.gain !== null);
    onFinish({
      outcome,
      updatedParty: pTeamRef.current.map(cloneSprite),
      caughtSprite,
      caughtBallId: outcome === 'caught' ? lastThrownBallIdRef.current : undefined,
      consumedItems: { ...consumedRef.current },
      earnedPearls,
      earnedStamps,
      earnedExp: earnedExpTotal,
      earnedItems,
      pendingEvolveUids: evoUidsOverride ?? pendingEvolveUids,
      turnsPlayed: turnRef.current,
      turns: turnRef.current,
      playerDeaths: playerDeathsRef.current,
      gymRank: resultGymRank,
      legendRank: resultLegendRank,
      anyLeveledUp,
    });
  }, [
    caughtSprite, earnedExpTotal, earnedItems, earnedPearls, earnedStamps,
    mergedGains, onFinish, outcome, pendingEvolveUids, resultGymRank, resultLegendRank,
  ]);

  const advanceFromSummary = useCallback(() => {
    audio.playSfx('click');
    if (skillQueue.length > 0) setResultStep('skills');
    else if (evoQueue.length > 0) setResultStep('evolve');
    else commitFinish();
  }, [commitFinish, evoQueue.length, skillQueue.length]);

  // Opening sequence: Comic Diagonal Shutter (~420ms, halved at 2×) -> VS clash -> trainer ball throw -> turn banner
  const skipIntro = useCallback(() => {
    if (phaseRef.current !== 'intro') return;
    introFastFwdRef.current = true;
    setShowShutter(false);
    setIntroStage('done');
    setIntroBallArc(false);
    setPlayerVisible(true);
    skipWaitRef.current?.();
    enterPlayerInput(true);
  }, [enterPlayerInput]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        setShowShutter(true);
        setIntroStage('shutter');
        setPlayerVisible(false);
        audio.playSfx('shutterWipe');
        await wait(420, true);
        if (!alive || introFastFwdRef.current) return;
        setShowShutter(false);

        setIntroStage('vs');
        audio.playSfx('turnBanner');
        await wait(620, true);
        if (!alive || introFastFwdRef.current) return;

        setIntroStage('throw'); setIntroBallArc(true);
        audio.playSfx('ballThrow');
        await wait(340, true);
        if (!alive || introFastFwdRef.current) return;

        audio.playSfx('ballOpen');
        setIntroBallArc(false); setPlayerVisible(true); setPAnim('enter');
        setLogText(`去吧，${spriteLabel(pTeamRef.current[pIdxRef.current])}！`);
        await wait(300, true);
        if (!alive || introFastFwdRef.current) return;

        setPAnim('none'); setIntroStage('done');
        enterPlayerInput(true);
      } catch (err) {
        if (!(err instanceof AbortWaitError)) throw err;
      }
    })();
    return () => { alive = false; };
  }, [enterPlayerInput, wait]);

  // Single-skill linear async pipeline with Darkest-Dungeon style hitstop & camera juice
  const executeSingleAttack = useCallback(
    async (side: 'player' | 'enemy', skillId: string): Promise<'ok' | 'defender_fainted' | 'attacker_fainted'> => {
      const attacker = side === 'player' ? pTeamRef.current[pIdxRef.current] : eTeamRef.current[eIdxRef.current];
      const defender = side === 'player' ? eTeamRef.current[eIdxRef.current] : pTeamRef.current[pIdxRef.current];
      if (!attacker || !defender || attacker.hp <= 0 || defender.hp <= 0) return 'ok';

      const defSide: 'player' | 'enemy' = side === 'player' ? 'enemy' : 'player';
      const atkName = spriteLabel(attacker);
      const defName = spriteLabel(defender);
      const atkMaxHp = calcStats(attacker, side === 'player' ? costumeBonus : undefined).hp;
      const atkStatus = side === 'player' ? pStatusRef.current : eStatusRef.current;
      const defStatus = side === 'player' ? eStatusRef.current : pStatusRef.current;
      const setAtkStatus = (s: StatusEffect) => {
        if (side === 'player') {
          pStatusRef.current = s;
          setPStatus(s);
          if (s !== 'sleep') pSleepTurnsRef.current = 0;
        } else {
          eStatusRef.current = s;
          setEStatus(s);
          if (s !== 'sleep') eSleepTurnsRef.current = 0;
        }
      };
      const setDefStatus = (s: StatusEffect) => {
        if (side === 'player') {
          eStatusRef.current = s;
          setEStatus(s);
          eSleepTurnsRef.current = 0;
        } else {
          pStatusRef.current = s;
          setPStatus(s);
          pSleepTurnsRef.current = 0;
        }
      };
      const atkStages = side === 'player' ? pStagesRef.current : eStagesRef.current;
      const defStages = side === 'player' ? eStagesRef.current : pStagesRef.current;
      const setAtkAnim = side === 'player' ? setPAnim : setEAnim;
      const setDefAnim = side === 'player' ? setEAnim : setPAnim;

      // Pre-action status check (properly supports freeze, paralyze, delay, confuse, sleep 1~3T, AND stun skip+clear!)
      if (atkStatus !== 'none') {
        const sleepElapsed = side === 'player' ? pSleepTurnsRef.current : eSleepTurnsRef.current;
        const pre = checkPreActionStatus(
          atkStatus,
          atkMaxHp,
          Math.random,
          atkStatus === 'sleep' ? sleepElapsed : undefined,
        );
        if (pre.clearedStatus) {
          setAtkStatus('none');
        } else if (atkStatus === 'sleep') {
          if (side === 'player') pSleepTurnsRef.current += 1;
          else eSleepTurnsRef.current += 1;
        }
        if (!pre.canAct) {
          setLogText(`【${atkName}】${pre.message ?? '暂时无法行动！'}`);
          if (atkStatus === 'sleep' || atkStatus === 'stun') {
            pushPopup(side, atkStatus === 'sleep' ? '睡眠中' : '眩晕跳过', 'debuff', 12);
          }
          if (pre.selfDamage > 0) {
            attacker.hp = Math.max(0, attacker.hp - pre.selfDamage);
            syncTeams(); setAtkAnim('hit'); audio.playSfx('hit');
            pushPopup(side, `-${pre.selfDamage}`, 'weak');
            await wait(360); setAtkAnim('none'); checkLowHpTransition(side);
            if (attacker.hp <= 0) { setAtkAnim('faint'); setLogText(`【${atkName}】体力耗尽倒下了！`); await wait(460); return 'attacker_fainted'; }
          } else { await wait(520); }
          return 'ok';
        }
        if (pre.clearedStatus) {
          pushPopup(side, atkStatus === 'sleep' ? '苏醒!' : '恢复!', 'buff', 12);
          setLogText(`【${atkName}】${pre.message ?? '恢复了正常状态！'}`);
          await wait(500);
        }
      }

      const sk: SkillDef = getSkill(skillId);
      const tMeta = TYPE_META[sk.type];
      const curPp = attacker.skillPps[sk.id] ?? sk.pp;
      if (curPp > 0) { attacker.skillPps[sk.id] = curPp - 1; syncTeams(); }
      setLogText(`【${atkName}】使出了「${sk.name}」！`);

      // Accuracy check
      const accBase = sk.accuracy <= 0 || sk.accuracy >= 999 ? 100 : sk.accuracy;
      const effAcc = atkStatus === 'mad' ? Math.max(45, accBase * 0.85) : accBase;
      const isSelfOnly = sk.category === '变化' && !sk.halfHp && !sk.fixedDamage && !sk.counter && !sk.equalizeHp &&
        (!sk.status || sk.status.target === 'self') && !sk.statChanges?.some((c) => c.target === 'enemy');
      if (!isSelfOnly && effAcc < 100 && Math.random() * 100 > effAcc) {
        setAtkAnim('windup'); await wait(150); setAtkAnim('none');
        pushPopup(defSide, '未命中!', 'miss');
        setLogText(`【${atkName}】的「${sk.name}」被灵活躲开了！`);
        await wait(520); return 'ok';
      }

      const isDamaging = sk.category !== '变化' || Boolean(sk.halfHp || sk.fixedDamage || sk.counter || sk.equalizeHp);
      // 1. Windup squash
      setAtkAnim('windup');
      audio.playSfx(isDamaging ? 'attack' : sk.healRatio ? 'heal' : 'buff');
      await wait(140, false);

      if (isDamaging) {
        const defShield = side === 'player' ? eShieldRef.current : pShieldRef.current;
        const atkShield = side === 'player' ? pShieldRef.current : eShieldRef.current;
        const res = calcDamage(attacker, defender, sk, weatherRef.current, atkStages, defStages, {
          attackerStatus: atkStatus, defenderStatus: defStatus,
          defenderShieldReduce: defShield?.reduceRatio,
          attackerChargeCrit: atkShield?.kind === 'focus' || atkShield?.kind === 'charge',
          lastTakenDamage: lastTakenRef.current[side].dmg,
          lastTakenCategory: lastTakenRef.current[side].cat,
          attackerCostume: side === 'player' ? costumeBonus : undefined,
          defenderCostume: side === 'player' ? undefined : costumeBonus,
        });

        // Capture tutorial locks enemy at HP >= 1 so player cannot accidentally KO it!
        let dmg = res.damage;
        if (tutorialMode === 'capture' && side === 'player' && defender.hp - dmg < 1) {
          dmg = Math.max(0, defender.hp - 1);
        }

        // 2. Melee lunge OR special beam + camera push
        const zoomDx = side === 'player' ? -64 : 64;
        const zoomTilt = side === 'player' ? 1.5 : -1.5;
        if (sk.category === '物理') {
          setAtkAnim('lunge');
          setCamera({ dx: zoomDx, dy: 12, scale: 1.22, rot: 0 });
          await wait(195, false);
        } else {
          setAtkAnim('none');
          setCamera({ dx: zoomDx * 0.72, dy: 8, scale: 1.16, rot: 0 });
          setVfx({ id: seqRef.current.vfx++, kind: sk.vfx, mode: 'beam', color: tMeta.bg, accent: tMeta.highlight, fromSide: side, toSide: defSide });
          await wait(200, false);
        }

        // 3. IMPACT: bg value crush + vignette + snappy camera tilt + burst VFX + hitstop freeze
        const isHeavy = res.isCrit || res.tag === 'strong';
        setImpactCrush(true);
        setCamera({ dx: zoomDx, dy: 10, scale: res.isCrit ? 1.24 : res.tag === 'strong' ? 1.22 : 1.18, rot: zoomTilt * (res.isCrit ? 1.05 : 0.85) });
        setVfx({ id: seqRef.current.vfx++, kind: sk.vfx, mode: 'burst', color: tMeta.bg, accent: tMeta.highlight, fromSide: side, toSide: defSide });

        if (isHeavy) {
          setImpactFlash(true);
          audio.playSfx('hitstopBoom');
          audio.playSfx(res.isCrit ? 'crit' : 'superEffective');
        } else {
          audio.playSfx(res.immune ? 'immune' : 'hit');
        }
        const hitstopMs = res.isCrit ? 165 : res.tag === 'strong' ? 110 : 55;
        await wait(Math.min(45, hitstopMs), false);
        setImpactFlash(false);
        if (hitstopMs > 45) await wait(hitstopMs - 45, false);

        // 4. RELEASE: shake + stagger white flash + delayed white HP trail + prefix popup
        triggerShake(res.isCrit ? 'crit' : res.tag === 'strong' ? 'heavy' : 'light');
        setDefAnim('hit'); setAtkAnim('none');
        defender.hp = Math.max(0, defender.hp - dmg);
        lastTakenRef.current[defSide] = { dmg, cat: sk.category };
        syncTeams();

        const [popText, popTone]: [string, DamagePopup['tone']] =
          res.immune ? [`免疫 -${dmg}`, 'immune']
            : res.isCrit ? [`暴击 -${dmg}`, 'crit']
              : res.tag === 'strong' ? [`克制 -${dmg}`, 'strong']
                : res.tag === 'weak' ? [`微弱 -${dmg}`, 'weak']
                  : [`-${dmg}`, 'normal'];
        pushPopup(defSide, popText, popTone);

        const parts: string[] = [];
        if (res.immune) parts.push('攻击无效！固定造成了 1 点伤害！');
        else if (res.note) parts.push(res.note);
        else {
          const effTxt = res.effectiveness >= 4 ? '超级克制，威力翻了四倍！'
            : res.tag === 'strong' ? '属性克制，效果拔群！'
              : res.tag === 'weak' ? '效果微弱。' : '';
          parts.push(`${res.isCrit ? '会心一击！' : ''}${res.hits > 1 ? `连击 ${res.hits} 次，` : ''}对【${defName}】造成 ${dmg} 点伤害！${effTxt}${res.statusBonusTriggered ? '状态连携双倍威力！' : ''}`);
        }
        if (tutorialMode === 'capture' && side === 'player' && defender.hp === 1 && res.damage > dmg) {
          parts.push('稳稳留住了 1 点体力方便收服！');
        }
        setLogText(parts.join(' '));

        await wait(240, false); setVfx(null);
        await wait(230); setDefAnim('none'); resetCamera();

        if (sk.type === '火' && defStatus === 'freeze' && defender.hp > 0) {
          setDefStatus('none'); pushPopup(defSide, '解冻!', 'buff', 26);
        }
        if (res.drainHeal > 0 && attacker.hp > 0) {
          const h = Math.min(atkMaxHp - attacker.hp, res.drainHeal);
          if (h > 0) { attacker.hp += h; syncTeams(); audio.playSfx('heal'); pushPopup(side, `+${h}`, 'heal', -12); checkLowHpTransition(side); }
        }
        if (res.recoilDamage > 0 && attacker.hp > 0) {
          attacker.hp = Math.max(0, attacker.hp - res.recoilDamage);
          syncTeams(); pushPopup(side, `-${res.recoilDamage}`, 'weak', 20); checkLowHpTransition(side);
        }
        checkLowHpTransition(defSide);

        if (defender.hp <= 0) { setDefAnim('faint'); setLogText(`【${defName}】失去战斗能力！`); await wait(500); return 'defender_fainted'; }
        if (attacker.hp <= 0) { setAtkAnim('faint'); setLogText(`【${atkName}】因反冲倒下了！`); await wait(460); return 'attacker_fainted'; }
      } else {
        setAtkAnim('none');
        setVfx({
          id: seqRef.current.vfx++, kind: sk.healRatio ? 'heal' : sk.shield ? 'shield' : 'buff',
          mode: 'burst', color: tMeta.bg, accent: tMeta.highlight, fromSide: side, toSide: isSelfOnly ? side : defSide,
        });
        await wait(280); setVfx(null);
      }

      // Secondary effects
      if (sk.healRatio && attacker.hp > 0) {
        let amt = Math.max(1, Math.floor(atkMaxHp * sk.healRatio));
        if (atkStatus === 'bruise') amt = Math.max(1, Math.floor(amt * 0.5));
        const h = Math.min(atkMaxHp - attacker.hp, amt);
        attacker.hp += h; syncTeams(); audio.playSfx('heal');
        pushPopup(side, h > 0 ? `+${h}` : '已满血', 'heal');
        setLogText(h > 0 ? `【${atkName}】回复了 ${h} 点体力！` : `【${atkName}】的体力已经是满的啦！`);
        checkLowHpTransition(side); await wait(400);
      }
      if (sk.cleanseSelf && atkStatus !== 'none') {
        setAtkStatus('none'); pushPopup(side, '净化!', 'heal', 18);
        setLogText(`【${atkName}】清除了身上的异常状态！`); await wait(340);
      }
      if (sk.shield) {
        const sh: ShieldState = { ...sk.shield };
        if (side === 'player') { pShieldRef.current = sh; setPShield(sh); } else { eShieldRef.current = sh; setEShield(sh); }
        pushPopup(side, `${shieldLabel(sh.kind)}开启`, 'buff', 12);
        setLogText(`【${atkName}】展开了${shieldLabel(sh.kind)}（${sh.turns} 回合）！`); await wait(360);
      }
      if (sk.weather && sk.weather !== weatherRef.current) {
        weatherRef.current = sk.weather; setWeather(sk.weather);
        setLogText(`场地天气变为【${WEATHER_META[sk.weather].label}】！`); await wait(380);
      }
      if (sk.invertDebuffs) {
        let flipped = false;
        (['atk', 'def', 'spatk', 'spdef', 'spd'] as BattleStatKey[]).forEach((k) => {
          if (atkStages[k] < 0) { atkStages[k] = -atkStages[k]; flipped = true; }
        });
        if (flipped) {
          setPStages({ ...pStagesRef.current }); setEStages({ ...eStagesRef.current });
          pushPopup(side, '能力反转↑', 'buff'); setLogText(`【${atkName}】将所有下降的能力反转为强化！`); await wait(360);
        }
      }
      if (sk.statChanges?.length) {
        const msgs: string[] = [];
        for (const ch of sk.statChanges) {
          if (Math.random() > (ch.chance ?? 1)) continue;
          const isSelf = ch.target === 'self';
          const d = applyStatStage(isSelf ? atkStages : defStages, ch.stat, ch.stages);
          if (d !== 0) {
            const sn = BATTLE_STAT_LABELS[ch.stat];
            msgs.push(`【${isSelf ? atkName : defName}】${sn}${d > 0 ? '提升' : '下降'}${Math.abs(d)}级`);
            pushPopup(isSelf ? side : defSide, `${d > 0 ? '↑' : '↓'}${sn}${d > 0 ? `+${d}` : d}`, d > 0 ? 'buff' : 'debuff', 18);
          }
        }
        if (msgs.length > 0) {
          setPStages({ ...pStagesRef.current }); setEStages({ ...eStagesRef.current });
          audio.playSfx('buff'); setLogText(`${msgs.join('，')}！`); await wait(400);
        }
      }
      if (sk.drainPp && sk.drainPp > 0 && defender.hp > 0) {
        for (const dsid of defender.skillIds) defender.skillPps[dsid] = Math.max(0, (defender.skillPps[dsid] ?? getSkill(dsid).pp) - sk.drainPp);
        syncTeams(); pushPopup(defSide, `PP -${sk.drainPp}`, 'debuff', 26);
      }
      if (sk.status && defender.hp > 0 && Math.random() <= sk.status.chance) {
        const targetSelf = sk.status.target === 'self';
        const tSp = targetSelf ? attacker : defender;
        const tCur = targetSelf ? atkStatus : defStatus;
        const tTypes = getSpecies(tSp.speciesId).types;
        if (tCur === 'none' && !isImmuneToStatus(tTypes, sk.status.effect)) {
          if (targetSelf) setAtkStatus(sk.status.effect); else setDefStatus(sk.status.effect);
          const sl = STATUS_META[sk.status.effect].label;
          pushPopup(targetSelf ? side : defSide, sl, 'debuff', 24);
          setLogText(`【${spriteLabel(tSp)}】陷入了【${sl}】状态！`); await wait(400);
        } else if (!isDamaging && isImmuneToStatus(tTypes, sk.status.effect)) {
          setLogText(`【${spriteLabel(tSp)}】天生免疫【${STATUS_META[sk.status.effect].label}】！`); await wait(360);
        }
      }
      return 'ok';
    },
    [checkLowHpTransition, costumeBonus, pushPopup, resetCamera, syncTeams, triggerShake, tutorialMode, wait],
  );

  const handleEnemyFainted = useCallback(async (): Promise<'ended' | 'continued'> => {
    const fallen = eTeamRef.current[eIdxRef.current];
    const { mainExp, benchExp } = awardExpForEnemy(fallen, false);
    const benchCnt = pTeamRef.current.filter((m, i) => i !== pIdxRef.current && m.hp > 0).length;
    setLogText(
      benchCnt > 0 && !config.playerOverrideTeam
        ? `击败了【${spriteLabel(fallen)}】！主战获得 ${mainExp} 经验，后备伙伴共享 ${benchExp} 经验！`
        : `击败了【${spriteLabel(fallen)}】！获得 ${mainExp} 经验！`,
    );
    await wait(660);

    const nextIdx = eTeamRef.current.findIndex((s, i) => i !== eIdxRef.current && s.hp > 0);
    if (nextIdx === -1) {
      if (config.winLine) { setLogText(config.winLine); await wait(620); }
      openResultScreen('win');
      return 'ended';
    }
    eIdxRef.current = nextIdx; setEIdx(nextIdx);
    eStatusRef.current = 'none'; setEStatus('none');
    eSleepTurnsRef.current = 0;
    eStagesRef.current = createDefaultStages(); setEStages(createDefaultStages());
    eShieldRef.current = null; setEShield(null);
    prevLowHpRef.current.enemy = false;
    setEAnim('enter'); audio.playSfx('ballOpen');
    setLogText(`${config.enemyTrainerName ?? '对手'}派出了【${spriteLabel(eTeamRef.current[nextIdx])}】！`);
    await wait(500); setEAnim('none');
    return 'continued';
  }, [awardExpForEnemy, config.enemyTrainerName, config.playerOverrideTeam, config.winLine, openResultScreen, wait]);

  const handlePlayerFainted = useCallback(async (): Promise<'ended' | 'need_switch'> => {
    playerDeathsRef.current += 1;
    pSleepTurnsRef.current = 0;
    if (!pTeamRef.current.some((s) => s.hp > 0)) {
      setLogText('随身伙伴们都累啦，先回治疗仪休息一下吧！');
      await wait(660); openResultScreen('lose'); return 'ended';
    }
    setPhase('force_switch'); phaseRef.current = 'force_switch';
    setDockMode('party'); dockRef.current = 'party';
    setPendingTargetItem(null);
    setConfirmMasterBall(false);
    setLogText('请选择下一位出战伙伴！');
    return 'need_switch';
  }, [openResultScreen, wait]);

  const runEndOfTurnTicks = useCallback(async (): Promise<'ok' | 'ended' | 'need_switch'> => {
    for (const side of ['player', 'enemy'] as const) {
      const sp = side === 'player' ? pTeamRef.current[pIdxRef.current] : eTeamRef.current[eIdxRef.current];
      const opp = side === 'player' ? eTeamRef.current[eIdxRef.current] : pTeamRef.current[pIdxRef.current];
      const st = side === 'player' ? pStatusRef.current : eStatusRef.current;
      if (!sp || sp.hp <= 0 || st === 'none') continue;
      const tick = calcEndOfTurnStatus(calcStats(sp, side === 'player' ? costumeBonus : undefined).hp, st);
      let dmg = tick.damage;
      if (tutorialMode === 'capture' && side === 'enemy' && sp.hp - dmg < 1) dmg = Math.max(0, sp.hp - 1);
      if (dmg <= 0) continue;

      sp.hp = Math.max(0, sp.hp - dmg); syncTeams();
      (side === 'player' ? setPAnim : setEAnim)('hit'); audio.playSfx('hit');
      pushPopup(side, `-${dmg}`, 'weak');
      setLogText(`【${spriteLabel(sp)}】${tick.label}（-${dmg}）！`);
      if (tick.healOpponent > 0 && opp && opp.hp > 0) {
        const h = Math.min(calcStats(opp, side === 'player' ? undefined : costumeBonus).hp - opp.hp, tick.healOpponent);
        if (h > 0) { opp.hp += h; syncTeams(); pushPopup(side === 'player' ? 'enemy' : 'player', `+${h}`, 'heal'); checkLowHpTransition(side === 'player' ? 'enemy' : 'player'); }
      }
      await wait(420); (side === 'player' ? setPAnim : setEAnim)('none'); checkLowHpTransition(side);
      if (sp.hp <= 0) {
        (side === 'player' ? setPAnim : setEAnim)('faint'); await wait(420);
        if (side === 'enemy') { if ((await handleEnemyFainted()) === 'ended') return 'ended'; }
        else return (await handlePlayerFainted()) === 'ended' ? 'ended' : 'need_switch';
      }
    }
    if (pShieldRef.current) { pShieldRef.current = pShieldRef.current.turns > 1 ? { ...pShieldRef.current, turns: pShieldRef.current.turns - 1 } : null; setPShield(pShieldRef.current); }
    if (eShieldRef.current) { eShieldRef.current = eShieldRef.current.turns > 1 ? { ...eShieldRef.current, turns: eShieldRef.current.turns - 1 } : null; setEShield(eShieldRef.current); }
    return 'ok';
  }, [checkLowHpTransition, costumeBonus, handleEnemyFainted, handlePlayerFainted, pushPopup, syncTeams, tutorialMode, wait]);

  const finishEnemyReplyTurn = useCallback(async () => {
    const eCur = eTeamRef.current[eIdxRef.current];
    const pCur = pTeamRef.current[pIdxRef.current];
    if (eCur && pCur && eCur.hp > 0 && pCur.hp > 0) {
      const aiSid = pickAiSkill(eCur, pCur, weatherRef.current, {
        enemyStatus: eStatusRef.current, playerStatus: pStatusRef.current,
        enemyStages: eStagesRef.current, playerStages: pStagesRef.current,
      });
      const r = await executeSingleAttack('enemy', aiSid);
      if (r === 'defender_fainted') { await handlePlayerFainted(); return; }
      if (r === 'attacker_fainted' && (await handleEnemyFainted()) === 'ended') return;
    }
    if ((await runEndOfTurnTicks()) !== 'ok') return;
    turnRef.current += 1; setTurnCount(turnRef.current);
    lastTakenRef.current = { player: { dmg: 0, cat: null }, enemy: { dmg: 0, cat: null } };
    enterPlayerInput(true);
  }, [enterPlayerInput, executeSingleAttack, handleEnemyFainted, handlePlayerFainted, runEndOfTurnTicks]);

  // Action: Skill
  const handleUseSkill = useCallback(async (skillId: string) => {
    if (phaseRef.current !== 'input') return;
    const pCur = pTeamRef.current[pIdxRef.current];
    const eCur = eTeamRef.current[eIdxRef.current];
    if (!pCur || !eCur) return;
    audio.playSfx('click');
    setPhase('busy'); phaseRef.current = 'busy';
    setDockMode('log'); dockRef.current = 'log';
    setHoveredSkillId(null);

    try {
      const aiSid = pickAiSkill(eCur, pCur, weatherRef.current, {
        enemyStatus: eStatusRef.current, playerStatus: pStatusRef.current,
        enemyStages: eStagesRef.current, playerStages: pStagesRef.current,
      });
      const pSpd = getEffectiveSpeed(pCur, pStagesRef.current, pStatusRef.current, costumeBonus);
      const eSpd = getEffectiveSpeed(eCur, eStagesRef.current, eStatusRef.current);
      const order = resolveTurnOrder(pSpd, getSkill(skillId).priority ?? 0, eSpd, getSkill(aiSid).priority ?? 0, tieToggleRef.current);
      tieToggleRef.current = order.nextTieToggle;

      if (order.wasTie) {
        setLogText(`双方速度不相上下！本回合由【${order.first === 'A' ? spriteLabel(pCur) : spriteLabel(eCur)}】抢先出招！`);
        await wait(500);
      }
      const seq: Array<{ side: 'player' | 'enemy'; sid: string }> =
        order.first === 'A' ? [{ side: 'player', sid: skillId }, { side: 'enemy', sid: aiSid }]
          : [{ side: 'enemy', sid: aiSid }, { side: 'player', sid: skillId }];

      for (const step of seq) {
        const res = await executeSingleAttack(step.side, step.sid);
        if (res === 'defender_fainted') {
          if (step.side === 'player') { if ((await handleEnemyFainted()) === 'ended') return; break; }
          await handlePlayerFainted(); return;
        }
        if (res === 'attacker_fainted') {
          if (step.side === 'player') { await handlePlayerFainted(); return; }
          if ((await handleEnemyFainted()) === 'ended') return; break;
        }
      }
      if ((await runEndOfTurnTicks()) !== 'ok') return;
      turnRef.current += 1; setTurnCount(turnRef.current);
      lastTakenRef.current = { player: { dmg: 0, cat: null }, enemy: { dmg: 0, cat: null } };
      enterPlayerInput(true);
    } catch (err) {
      if (!(err instanceof AbortWaitError)) throw err;
    }
  }, [costumeBonus, enterPlayerInput, executeSingleAttack, handleEnemyFainted, handlePlayerFainted, runEndOfTurnTicks, wait]);

  // Action: Capture Ball Throw (55-deg mechanical lid open + golden triangle suction beam)
  const handleThrowBall = useCallback(async (item: ItemDef) => {
    if (phaseRef.current !== 'input' || !canCatchNow) return;
    const eCur = eTeamRef.current[eIdxRef.current];
    if (!eCur) return;
    lastThrownBallIdRef.current = item.id;
    setLastThrownBallId(item.id);
    setConfirmMasterBall(false);
    setPendingTargetItem(null);
    setHoveredItemId(null);
    consumeOneItem(item.id);
    setPhase('busy'); phaseRef.current = 'busy';
    setDockMode('log'); dockRef.current = 'log';

    const variant: BallVariant = BALL_VARIANT_MAP[item.id] ?? 'normal';
    const eMaxHp = calcStats(eCur).hp;
    const eName = spriteLabel(eCur);
    const isTutGuaranteed = tutorialMode === 'capture' && eCur.hp / Math.max(1, eMaxHp) <= 0.55;
    const roll = calcCatchChance(eCur, item.catchBonus ?? 1, {
      status: eStatusRef.current, guaranteed: Boolean(item.guaranteedCatch || isTutGuaranteed), maxHp: eMaxHp,
    });

    try {
      setLogText(`扔出了【${item.name}】！`);
      audio.playSfx('ballThrow');
      setCaptureVis({ stage: 'throw', variant, lidDeg: 0, wobbleDeg: -24, x: 220, y: 320, flash: false });
      await wait(24, false);
      setCaptureVis({ stage: 'throw', variant, lidDeg: 0, wobbleDeg: 360, x: RIGHT_DISC.x, y: 192, flash: false });
      await wait(360, false);

      // Open hinged upper lid 55 degrees & project golden triangle suction beam!
      audio.playSfx('ballOpen');
      setCamera({ dx: -48, dy: 6, scale: 1.14, rot: 0 });
      setCaptureVis({ stage: 'absorb', variant, lidDeg: -55, wobbleDeg: 0, x: RIGHT_DISC.x, y: 192, flash: true });
      setEnemyAbsorbing(true);
      await wait(340, false);
      setEnemyHiddenByBall(true); setEnemyAbsorbing(false);

      // Double bounce drop onto right disc
      setCaptureVis({ stage: 'drop1', variant, lidDeg: 0, wobbleDeg: 0, x: RIGHT_DISC.x, y: RIGHT_DISC.y - 16, flash: false });
      await wait(155, false);
      setCaptureVis({ stage: 'drop2', variant, lidDeg: 0, wobbleDeg: 10, x: RIGHT_DISC.x, y: RIGHT_DISC.y - 44, flash: false });
      await wait(115, false);
      setCaptureVis({ stage: 'rest', variant, lidDeg: 0, wobbleDeg: 0, x: RIGHT_DISC.x, y: RIGHT_DISC.y - 16, flash: false });
      await wait(175, false);

      // 3 suspense heartbeat wobbles
      const angles = [-22, 24, -26];
      for (let i = 0; i < roll.shakes; i++) {
        audio.playSfx('ballShake');
        setLogText(`精灵球晃动了一下${'.'.repeat(i + 1)}`);
        setCaptureVis((p) => (p ? { ...p, stage: 'wobble', wobbleDeg: angles[i % 3], flash: false } : p));
        await wait(200, false);
        setCaptureVis((p) => (p ? { ...p, stage: 'wobble', wobbleDeg: -angles[i % 3] * 0.45 } : p));
        await wait(150, false);
        setCaptureVis((p) => (p ? { ...p, stage: 'rest', wobbleDeg: 0 } : p));
        await wait(220, false);
      }

      if (roll.caught) {
        audio.playSfx('catchSuccess');
        setCaptureVis((p) => (p ? { ...p, stage: 'caught', flash: true } : p));
        setLogText(pTeamRef.current.length >= MAX_PARTY_SIZE
          ? `队伍已满，【${eName}】已安全送入精灵仓库！`
          : `太棒了！成功收服了【${eName}】！`);
        awardExpForEnemy(eCur, true);
        await wait(860);
        openResultScreen('caught', cloneSprite(eCur));
        return;
      }

      audio.playSfx('immune');
      setCaptureVis((p) => (p ? { ...p, stage: 'fail', lidDeg: -55, flash: true } : p));
      setEnemyHiddenByBall(false); setEAnim('enter');
      setLogText(`差一点点！【${eName}】挣脱了精灵球！`);
      await wait(340);
      setCaptureVis(null); setEAnim('none'); resetCamera();
      await wait(200);
      await finishEnemyReplyTurn();
    } catch (err) {
      if (!(err instanceof AbortWaitError)) throw err;
    }
  }, [awardExpForEnemy, canCatchNow, consumeOneItem, finishEnemyReplyTurn, openResultScreen, resetCamera, tutorialMode, wait]);

  // Action: Apply potion / status cure / PP elixir to ANY of the 6 ally slots (active OR bench!)
  const handleApplyItemToAlly = useCallback(async (item: ItemDef, targetIdx: number) => {
    if (phaseRef.current !== 'input') return;
    if (getItemCount(item.id) <= 0) {
      audio.playSfx('errorBuzz');
      showDockFeedback(`【${item.name}】已经用完啦！`);
      return;
    }
    const target = pTeamRef.current[targetIdx];
    if (!target) return;
    const isActive = targetIdx === pIdxRef.current;
    const maxHp = calcStats(target, costumeBonus).hp;
    const petStatus: StatusEffect = isActive ? pStatusRef.current : 'none';
    const check = canUseItemOnPet(item.id, target, 'battle', {
      currentHp: target.hp,
      maxHp,
      status: petStatus,
    });
    if (!check.ok) {
      audio.playSfx('errorBuzz');
      showDockFeedback(`【${spriteLabel(target)}】${check.reason ?? '当前无法使用该道具'}！`);
      return;
    }

    const tName = spriteLabel(target);
    setPendingTargetItem(null);
    setHoveredItemId(null);
    setDockFeedback(null);
    consumeOneItem(item.id);
    audio.playSfx('heal');
    setPhase('busy'); phaseRef.current = 'busy';
    setDockMode('log'); dockRef.current = 'log';
    try {
      if (item.healHp || item.healRatio) {
        const h = Math.min(maxHp - target.hp, item.healRatio ? Math.ceil(maxHp * item.healRatio) : (item.healHp ?? 0));
        target.hp += h;
        syncTeams();
        setVfx({ id: seqRef.current.vfx++, kind: 'heal', mode: 'burst', color: '#22C55E', accent: '#A7F3D0', fromSide: 'player', toSide: 'player' });
        pushPopup('player', isActive ? `+${h} HP` : `${tName} +${h} HP`, 'heal');
        setLogText(`使用了【${item.name}】，${isActive ? '' : '后备伙伴'}【${tName}】回复了 ${h} 点体力（${target.hp}/${maxHp}）！`);
        if (isActive) checkLowHpTransition('player');
      } else if (item.cureStatus) {
        if (isActive) {
          pStatusRef.current = 'none';
          setPStatus('none');
          pSleepTurnsRef.current = 0;
        }
        setVfx({ id: seqRef.current.vfx++, kind: 'heal', mode: 'burst', color: '#14B8A6', accent: '#99F6E4', fromSide: 'player', toSide: 'player' });
        pushPopup('player', '异常解除', 'heal');
        setLogText(`使用了【${item.name}】，【${tName}】的异常状态已解除！`);
      } else if (item.restorePp) {
        for (const sid of target.skillIds) {
          target.skillPps[sid] = Math.min(getSkill(sid).pp, (target.skillPps[sid] ?? getSkill(sid).pp) + item.restorePp);
        }
        syncTeams();
        setVfx({ id: seqRef.current.vfx++, kind: 'buff', mode: 'burst', color: '#0EA5E9', accent: '#BAE6FD', fromSide: 'player', toSide: 'player' });
        pushPopup('player', isActive ? `PP +${item.restorePp}` : `${tName} PP +${item.restorePp}`, 'buff');
        setLogText(`使用了【${item.name}】，${isActive ? '' : '后备伙伴'}【${tName}】全部技能 PP +${item.restorePp}！`);
      }
      await wait(520);
      setVfx(null);
      await finishEnemyReplyTurn();
    } catch (err) {
      if (!(err instanceof AbortWaitError)) throw err;
    }
  }, [checkLowHpTransition, consumeOneItem, costumeBonus, finishEnemyReplyTurn, getItemCount, pushPopup, showDockFeedback, syncTeams, wait]);

  // Action: Click item card in tabbed battle item dock
  const handleUseItem = useCallback((item: ItemDef) => {
    if (phaseRef.current !== 'input') return;
    if (getItemCount(item.id) <= 0) {
      audio.playSfx('errorBuzz');
      showDockFeedback(`【${item.name}】已用完，可在道具商城补充！`);
      return;
    }
    if (item.category === 'ball') {
      if (!canCatchNow) {
        audio.playSfx('errorBuzz');
        showDockFeedback('本场对决无法使用精灵球！');
        return;
      }
      if (item.id === 'ball_master') {
        audio.playSfx('click');
        clearDockFeedback();
        setConfirmMasterBall(true);
        setHoveredItemId(null);
        return;
      }
      clearDockFeedback();
      void handleThrowBall(item);
      return;
    }
    const eligibleCount = pTeamRef.current.reduce((acc, ally, idx) => {
      const aMax = calcStats(ally, costumeBonus).hp;
      const st: StatusEffect = idx === pIdxRef.current ? pStatusRef.current : 'none';
      return acc + (canUseItemOnPet(item.id, ally, 'battle', { currentHp: ally.hp, maxHp: aMax, status: st }).ok ? 1 : 0);
    }, 0);
    if (eligibleCount === 0) {
      audio.playSfx('errorBuzz');
      const reasonMsg = item.restorePp
        ? '全队技能 PP 均已满！'
        : item.cureStatus
          ? '全队当前无异常状态！'
          : (item.healHp || item.healRatio)
            ? '全队当前体力已满！'
            : `全队当前均无法使用【${item.name}】！`;
      showDockFeedback(reasonMsg);
      return;
    }
    audio.playSfx('click');
    clearDockFeedback();
    setConfirmMasterBall(false);
    setHoveredItemId(null);
    setPendingTargetItem(item);
  }, [canCatchNow, clearDockFeedback, costumeBonus, getItemCount, handleThrowBall, showDockFeedback]);

  // Action: Switch active sprite
  const handleSwitchSprite = useCallback(async (targetIdx: number) => {
    const isForced = phaseRef.current === 'force_switch';
    if ((phaseRef.current !== 'input' && !isForced) || targetIdx === pIdxRef.current) return;
    const target = pTeamRef.current[targetIdx];
    if (!target || target.hp <= 0) return;
    audio.playSfx('ballOpen');
    setPhase('busy'); phaseRef.current = 'busy';
    setDockMode('log'); dockRef.current = 'log';
    setPendingTargetItem(null);
    setConfirmMasterBall(false);
    try {
      pIdxRef.current = targetIdx; setPIdx(targetIdx);
      pStatusRef.current = 'none'; setPStatus('none');
      pSleepTurnsRef.current = 0;
      pStagesRef.current = createDefaultStages(); setPStages(createDefaultStages());
      pShieldRef.current = null; setPShield(null);
      prevLowHpRef.current.player = target.hp / Math.max(1, calcStats(target, costumeBonus).hp) <= LOW_HP_RATIO;
      setPAnim('enter');
      setLogText(`回来吧！换上【${spriteLabel(target)}】迎战！`);
      await wait(500); setPAnim('none');
      if (isForced) {
        turnRef.current += 1; setTurnCount(turnRef.current);
        enterPlayerInput(true);
      } else {
        await finishEnemyReplyTurn();
      }
    } catch (err) {
      if (!(err instanceof AbortWaitError)) throw err;
    }
  }, [costumeBonus, enterPlayerInput, finishEnemyReplyTurn, wait]);

  const handleEscape = useCallback(async () => {
    if (phaseRef.current !== 'input' || !canEscapeNow) return;
    audio.playSfx('click');
    setPhase('busy'); phaseRef.current = 'busy'; setDockMode('log');
    setLogText('撒腿开溜！安全离开了战斗！');
    try { await wait(420); openResultScreen('escape'); } catch (err) { if (!(err instanceof AbortWaitError)) throw err; }
  }, [canEscapeNow, openResultScreen, wait]);

  // Countdown timer (paused in tutorials!)
  useEffect(() => {
    if (phase !== 'input' || !effectiveTimerEnabled || tutorialMode) return;
    const id = window.setInterval(() => {
      setTimerSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(id);
          const pCur = pTeamRef.current[pIdxRef.current];
          const first = pCur?.skillIds.find((s) => (pCur.skillPps[s] ?? getSkill(s).pp) > 0) ?? pCur?.skillIds[0];
          if (first && phaseRef.current === 'input') window.setTimeout(() => void handleUseSkill(first), 0);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [effectiveTimerEnabled, handleUseSkill, phase, tutorialMode]);

  // Keyboard shortcuts: 1-4 skills, Space/Enter skip/advance, Esc back to skills
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape' && phaseRef.current === 'input' && (dockRef.current === 'items' || dockRef.current === 'party')) {
        e.preventDefault();
        audio.playSfx('click');
        clearDockFeedback();
        if (confirmMasterBall) { setConfirmMasterBall(false); return; }
        if (pendingTargetItem) { setPendingTargetItem(null); return; }
        setDockMode('skills');
        return;
      }
      if (e.key === ' ' || e.key === 'Enter') {
        if (phaseRef.current === 'intro') { e.preventDefault(); skipIntro(); return; }
        if (phaseRef.current === 'busy') { e.preventDefault(); skipWaitRef.current?.(); return; }
        if (phaseRef.current === 'result' && resultStep === 'summary') { e.preventDefault(); advanceFromSummary(); return; }
      }
      if (phaseRef.current === 'input' && dockRef.current === 'skills' && ['1', '2', '3', '4'].includes(e.key)) {
        const pCur = pTeamRef.current[pIdxRef.current];
        const sid = pCur?.skillIds[Number(e.key) - 1];
        if (sid && ((pCur.skillPps[sid] ?? getSkill(sid).pp) > 0 || pCur.skillIds.every((id) => (pCur.skillPps[id] ?? getSkill(id).pp) <= 0))) {
          e.preventDefault(); void handleUseSkill(sid);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [advanceFromSummary, confirmMasterBall, handleUseSkill, pendingTargetItem, resultStep, skipIntro]);

  // Debug handle (supports both battleDebugRef and debugRef)
  const buildDebugHandle = useCallback((): BattleDebugHandle => {
    const makeSnap = (): BattleSnapshot => {
      const p = pTeamRef.current[pIdxRef.current] ?? pTeamRef.current[0];
      const e = eTeamRef.current[eIdxRef.current] ?? eTeamRef.current[0];
      const pMax = calcStats(p, costumeBonus).hp;
      const eMax = calcStats(e).hp;
      return {
        phase: phaseRef.current, dockMode: dockRef.current, turnCount: turnRef.current, weather: weatherRef.current,
        player: { uid: p.uid, speciesId: p.speciesId, name: spriteLabel(p), level: p.level, hp: p.hp, maxHp: pMax, hpRatio: p.hp / Math.max(1, pMax), injured: p.hp > 0 && p.hp / Math.max(1, pMax) <= LOW_HP_RATIO, status: pStatusRef.current, stages: { ...pStagesRef.current }, isShiny: p.isShiny },
        enemy: { uid: e.uid, speciesId: e.speciesId, name: spriteLabel(e), level: e.level, hp: e.hp, maxHp: eMax, hpRatio: e.hp / Math.max(1, eMax), injured: e.hp > 0 && e.hp / Math.max(1, eMax) <= LOW_HP_RATIO, status: eStatusRef.current, stages: { ...eStagesRef.current }, isShiny: e.isShiny },
        logText, timerSeconds: timerSec, timerEnabled: effectiveTimerEnabled,
      };
    };
    const forceSide = (side: 'player' | 'enemy', ratio = 0.22) => {
      const sp = side === 'player' ? pTeamRef.current[pIdxRef.current] : eTeamRef.current[eIdxRef.current];
      if (!sp) return;
      const max = calcStats(sp, side === 'player' ? costumeBonus : undefined).hp;
      sp.hp = Math.max(1, Math.floor(max * Math.max(0.05, Math.min(0.29, ratio))));
      syncTeams(); checkLowHpTransition(side);
    };
    return {
      forcePlayerLowHp: (r = 0.22) => forceSide('player', r),
      forceEnemyLowHp: (r = 0.22) => forceSide('enemy', r),
      forceLowHp: (s = 'player', r = 0.22) => forceSide(s, r),
      skipIntro,
      triggerCapture: (ballId = 'ball_normal') => {
        if (phaseRef.current === 'intro') skipIntro();
        const it = ITEMS[ballId] ?? ITEMS.ball_normal;
        if (it) void handleThrowBall(it);
      },
      triggerVictory: () => {
        eTeamRef.current.forEach((e) => { if (e.hp > 0) { e.hp = 0; awardExpForEnemy(e, false); } });
        syncTeams(); openResultScreen('win');
      },
      triggerDefeat: () => {
        pTeamRef.current.forEach((p) => { p.hp = 0; });
        syncTeams(); openResultScreen('lose');
      },
      getSnapshot: makeSnap, getState: makeSnap,
    };
  }, [awardExpForEnemy, checkLowHpTransition, costumeBonus, effectiveTimerEnabled, handleThrowBall, logText, openResultScreen, skipIntro, syncTeams, timerSec]);

  useEffect(() => {
    if (!battleDebugRef) return;
    battleDebugRef.current = buildDebugHandle();
    return () => { battleDebugRef.current = null; };
  }, [battleDebugRef, buildDebugHandle]);
  useImperativeHandle(debugRef, () => buildDebugHandle(), [buildDebugHandle]);

  // Skill replacement & Golden-Grid Evolution ceremony transitions
  const popSkillPrompt = useCallback((replaceIdx: number | null) => {
    const head = skillQueue[0];
    if (head && replaceIdx !== null) {
      const sp = pTeamRef.current.find((m) => m.uid === head.uid);
      if (sp && replaceIdx >= 0 && replaceIdx < sp.skillIds.length) {
        sp.skillIds[replaceIdx] = head.newSkillId;
        sp.skillPps[head.newSkillId] = getSkill(head.newSkillId).pp;
        syncTeams();
      }
      audio.playSfx('levelUp');
    } else {
      audio.playSfx('click');
    }
    const rest = skillQueue.slice(1);
    setSkillQueue(rest);
    if (rest.length === 0) {
      if (evoQueue.length > 0) setResultStep('evolve');
      else commitFinish();
    }
  }, [commitFinish, evoQueue.length, skillQueue, syncTeams]);

  const activeEvo = evoQueue[0] ?? null;
  const startEvolutionMorph = useCallback(() => {
    if (!activeEvo || activeEvo.stage !== 'ready') return;
    audio.playSfx('evolve');
    setEvoQueue((q) => q.map((x, i) => (i === 0 ? { ...x, stage: 'morphing' } : x)));
    let ticks = 0;
    evoIntervalRef.current = window.setInterval(() => {
      ticks += 1;
      setEvoFlashAlt((v) => !v);
      if (ticks < 10) return;
      if (evoIntervalRef.current !== null) { window.clearInterval(evoIntervalRef.current); evoIntervalRef.current = null; }
      if (!mountedRef.current) return;
      const sp = pTeamRef.current.find((m) => m.uid === activeEvo.uid);
      let beforeStats: Stats | undefined;
      let afterStats: Stats | undefined;
      if (sp) {
        const res = evolveSprite(sp, activeEvo.toSpeciesId, costumeBonus);
        beforeStats = res.before; afterStats = res.after;
        syncTeams();
        setPendingEvolveUids((prev) => prev.filter((u) => u !== sp.uid));
        const extra = res.newSkills.filter((sid) => !sp.skillIds.includes(sid) && sp.skillIds.length >= 4);
        if (extra.length > 0) {
          setSkillQueue((prev) => [...prev, ...extra.map((sid) => ({ uid: sp.uid, spriteName: spriteLabel(sp), newSkillId: sid }))]);
        }
      }
      setEvoFlashAlt(false);
      audio.playSfx('catchSuccess');
      setEvoQueue((q) => q.map((x, i) => (i === 0 ? { ...x, stage: 'done', beforeStats, afterStats } : x)));
    }, 115);
  }, [activeEvo, costumeBonus, syncTeams]);

  const finishEvolutionStep = useCallback(() => {
    audio.playSfx('click');
    const rest = evoQueue.slice(1);
    setEvoQueue(rest);
    if (rest.length === 0) {
      if (skillQueue.length > 0) setResultStep('skills');
      else commitFinish();
    }
  }, [commitFinish, evoQueue, skillQueue.length]);

  // Derived active visuals
  const activePlayer = playerTeam[pIdx] ?? playerTeam[0];
  const activeEnemy = enemyTeam[eIdx] ?? enemyTeam[0];
  const pSpecies = getSpecies(activePlayer.speciesId);
  const eSpecies = getSpecies(activeEnemy.speciesId);
  const pDisplayId = getDisplaySpeciesId(activePlayer);
  const eDisplayId = getDisplaySpeciesId(activeEnemy);
  const pStats = calcStats(activePlayer, costumeBonus);
  const eStats = calcStats(activeEnemy);
  const pHpRatio = Math.max(0, Math.min(1, activePlayer.hp / Math.max(1, pStats.hp)));
  const eHpRatio = Math.max(0, Math.min(1, activeEnemy.hp / Math.max(1, eStats.hp)));
  const pNeedExp = expForLevel(activePlayer.level);
  const pExpRatio = activePlayer.level >= MAX_LEVEL ? 1 : Math.max(0, Math.min(1, activePlayer.exp / Math.max(1, pNeedExp)));

  const resolveSpriteVisual = (displayId: string, isShiny: boolean, isLow: boolean): ResolvedVisual => {
    const sp = getSpecies(displayId);
    const hurtPath = isLow ? getHurtSpriteAssetPath(displayId, isShiny) : null;
    if (isLow && hurtPath && !failedHurtKeys[`${displayId}_${isShiny ? 's' : 'n'}`]) {
      // huobaotu shiny has its own genuine huobaotu_shiny_hurt.png -> no CSS filter
      const needFilter = isShiny && sp.spriteKey !== 'huobaotu';
      return { src: assetUrl(hurtPath), hurtMode: 'custom', shinyFilter: needFilter ? getSpriteShinyFilter(displayId, true, true) : undefined };
    }
    const useFb = Boolean(failedShinyKeys[displayId]);
    return {
      src: assetUrl(useFb ? `./assets/sprites/${sp.spriteKey}.png` : getSpriteAssetPath(displayId, isShiny)),
      hurtMode: isLow ? 'fallback' : 'none',
      shinyFilter: getSpriteShinyFilter(displayId, isShiny, useFb),
    };
  };

  const pVis = resolveSpriteVisual(pDisplayId, activePlayer.isShiny, activePlayer.hp > 0 && pHpRatio <= LOW_HP_RATIO);
  const eVis = resolveSpriteVisual(eDisplayId, activeEnemy.isShiny, activeEnemy.hp > 0 && eHpRatio <= LOW_HP_RATIO);

  const battleItems = useMemo(() =>
    Object.values(ITEMS)
      .filter((it) => it.usableInBattle && (it.category !== 'ball' || canCatchNow))
      .sort((a, b) => (ITEM_ORDER.indexOf(a.id) === -1 ? 99 : ITEM_ORDER.indexOf(a.id)) - (ITEM_ORDER.indexOf(b.id) === -1 ? 99 : ITEM_ORDER.indexOf(b.id))),
  [canCatchNow]);

  const activeItemTab: BattleItemTab = !canCatchNow && itemTab === 'ball' ? 'heal' : itemTab;
  const itemTabs = useMemo<Array<{ id: BattleItemTab; label: string }>>(
    () => (
      canCatchNow
        ? [
            { id: 'ball', label: '精灵球' },
            { id: 'heal', label: '药水' },
            { id: 'status_pp', label: '状态/PP' },
          ]
        : [
            { id: 'heal', label: '药水' },
            { id: 'status_pp', label: '状态/PP' },
          ]
    ),
    [canCatchNow],
  );
  const tabItems = useMemo(
    () => battleItems.filter((it) => getItemBattleTab(it) === activeItemTab),
    [activeItemTab, battleItems],
  );
  const totalItemPages = Math.max(1, Math.ceil(tabItems.length / ITEM_PAGE_SIZE));
  const safeItemPage = Math.min(itemPage, totalItemPages - 1);
  const pagedItems = tabItems.slice(safeItemPage * ITEM_PAGE_SIZE, (safeItemPage + 1) * ITEM_PAGE_SIZE);
  const hoveredItem = hoveredItemId ? (ITEMS[hoveredItemId] ?? null) : null;

  const totalBallsLeft = ['ball_normal', 'ball_great', 'ball_ultra', 'ball_master'].reduce((a, id) => a + getItemCount(id), 0);
  const hoveredSkill = hoveredSkillId ? getSkill(hoveredSkillId) : null;
  const heroSpriteSrc = assetUrl(resolveHeroCostumeSprite(heroGender, heroCostumeId));
  const enemyPortraitSrc = assetUrl(
    config.enemyNpcKey ? `./assets/npcs/${config.enemyNpcKey}.png` : getSpriteAssetPath(eDisplayId, activeEnemy.isShiny),
  );
  const shakeClass = shakeTier === 'none' ? '' : `battle-shake-${shakeTier}`;
  const selectedGain = mergedGains.find((g) => g.uid === selectedGainUid) ?? mergedGains[0] ?? null;
  const captureReady = tutorialMode === 'capture' && eHpRatio <= 0.55;
  const allPpsZero = activePlayer.skillIds.every((sid) => (activePlayer.skillPps[sid] ?? getSkill(sid).pp) <= 0);

  const hexCount = tutorialMode === 'xiaowu'
    ? 1
    : tutorialMode === 'capture' || isTwoHexDuel
      ? 2
      : isThreeHexNoItems
        ? 3
        : 4;
  const hexPos =
    tutorialMode === 'xiaowu'
      ? { fight: { left: 68, top: 32 }, items: { left: 68, top: -8 }, party: { left: 68, top: 68 }, escape: { left: 126, top: 32 } }
      : tutorialMode === 'capture'
        ? { fight: { left: 32, top: 46 }, items: { left: 96, top: 14 }, party: { left: 68, top: 68 }, escape: { left: 126, top: 32 } }
        : isTwoHexDuel
          ? { fight: { left: 32, top: 18 }, items: { left: 68, top: -8 }, party: { left: 96, top: 54 }, escape: { left: 126, top: 32 } }
          : { fight: { left: 10, top: 32 }, items: { left: 68, top: -8 }, party: { left: 68, top: 68 }, escape: { left: 126, top: 32 } };

  return (
    <div
      data-battle-phase={phase}
      data-battle-mode={resolvedMode}
      data-hex-count={hexCount}
      style={{ position: 'absolute', inset: 0, width: 960, height: 560, zIndex: 30, overflow: 'hidden', background: '#130703', userSelect: 'none' }}
    >
      {/* ==================== ARENA + SHAKE + CAMERA ==================== */}
      <div key={`shake_${shakeSeq}`} className={shakeClass} style={{ position: 'absolute', inset: 0 }}>
        <div style={{
          position: 'absolute', inset: 0, transformOrigin: '50% 50%',
          transform: `translate(${camera.dx}px, ${camera.dy}px) scale(${camera.scale}) rotate(${camera.rot}deg)`,
          transition: 'transform 190ms cubic-bezier(0.22,1,0.36,1)',
        }}>
          <img
            src={assetUrl(config.bgImage)} alt="" draggable={false}
            style={{
              position: 'absolute', inset: -28, width: 'calc(100% + 56px)', height: 'calc(100% + 56px)',
              objectFit: 'cover', pointerEvents: 'none', transition: 'filter 90ms ease',
              filter: impactCrush ? 'brightness(0.36) saturate(1.12)' : 'brightness(0.54) saturate(0.95)',
            }}
          />
          {weather !== 'clear' && (
            <div style={{
              position: 'absolute', inset: 0, pointerEvents: 'none',
              background:
                weather === 'sunny' ? 'radial-gradient(ellipse at 50% 0%, rgba(255,200,72,0.24) 0%, transparent 62%)'
                  : weather === 'rain' ? 'linear-gradient(180deg, rgba(24,72,130,0.24) 0%, transparent 72%)'
                    : weather === 'snow' ? 'radial-gradient(ellipse at 50% 0%, rgba(186,244,255,0.2) 0%, transparent 65%)'
                      : weather === 'moon' ? 'radial-gradient(ellipse at 70% 10%, rgba(92,68,178,0.28) 0%, transparent 65%)'
                        : 'linear-gradient(180deg, rgba(180,118,36,0.22) 0%, transparent 72%)',
            }} />
          )}

          <BattlePlatform terrain={config.terrain} x={LEFT_DISC.x} y={LEFT_DISC.y} side="left" />
          <BattlePlatform terrain={config.terrain} x={RIGHT_DISC.x} y={RIGHT_DISC.y} side="right" />

          {phase === 'intro' && introStage === 'throw' && (
            <img src={heroSpriteSrc} alt={playerName} draggable={false} style={{
              position: 'absolute', left: LEFT_DISC.x - 108, bottom: 560 - LEFT_DISC.y - 6, height: 152,
              objectFit: 'contain', pointerEvents: 'none', zIndex: 8, filter: 'drop-shadow(0 6px 6px rgba(0,0,0,0.6))',
            }} />
          )}
          {introBallArc && (
            <div style={{ position: 'absolute', left: LEFT_DISC.x - 18, top: LEFT_DISC.y - 118, animation: 'healBallDrop 320ms cubic-bezier(0.22,1,0.36,1)', zIndex: 12, pointerEvents: 'none' }}>
              <SpriteBallIcon size={36} variant="normal" />
            </div>
          )}

          {playerVisible && (
            <FighterSprite
              side="player" disc={LEFT_DISC} name={spriteLabel(activePlayer)}
              isShiny={activePlayer.isShiny} visual={pVis} anim={pAnim}
              onError={() => {
                if (pVis.hurtMode === 'custom') setFailedHurtKeys((m) => ({ ...m, [`${pDisplayId}_${activePlayer.isShiny ? 's' : 'n'}`]: true }));
                else if (activePlayer.isShiny && !failedShinyKeys[pDisplayId]) setFailedShinyKeys((m) => ({ ...m, [pDisplayId]: true }));
              }}
            />
          )}
          {!enemyHiddenByBall && (
            <FighterSprite
              side="enemy" disc={RIGHT_DISC} name={spriteLabel(activeEnemy)}
              isShiny={activeEnemy.isShiny} visual={eVis} anim={eAnim}
              absorbing={enemyAbsorbing} hologram={config.hologramEnemy}
              onError={() => {
                if (eVis.hurtMode === 'custom') setFailedHurtKeys((m) => ({ ...m, [`${eDisplayId}_${activeEnemy.isShiny ? 's' : 'n'}`]: true }));
                else if (activeEnemy.isShiny && !failedShinyKeys[eDisplayId]) setFailedShinyKeys((m) => ({ ...m, [eDisplayId]: true }));
              }}
            />
          )}

          <BattleVfxLayer vfx={vfx} />
          {captureVis && <CaptureBallSvg visual={captureVis} />}
        </div>
      </div>

      {/* Comic impact vignette & brief warm-white flash */}
      <div className={`battle-impact-vignette ${impactCrush ? 'active' : ''}`} />
      {impactFlash && <div style={{ position: 'absolute', inset: 0, background: '#FFF7DB', opacity: 0.48, pointerEvents: 'none', zIndex: 16 }} />}

      {/* Bold prefix floating damage popups */}
      {popups.map((p) => {
        const toneColor: Record<DamagePopup['tone'], string> = {
          crit: '#FFE44D', strong: '#FF9826', weak: '#9CC4E4', immune: '#D6B8FF',
          heal: '#6CFF78', buff: '#7CE8FF', debuff: '#FF8A9A', miss: '#E5E7EB', normal: '#FFF9DE',
        };
        const fontSize = p.tone === 'crit' ? 38 : p.tone === 'strong' ? 35 : p.tone === 'normal' ? 32 : p.tone === 'heal' ? 30 : p.tone === 'immune' ? 28 : 24;
        return (
          <div key={p.id} className="dmg-pop tabular" style={{
            left: p.side === 'player' ? LEFT_HIT.x : RIGHT_HIT.x,
            top: (p.side === 'player' ? LEFT_HIT.y : RIGHT_HIT.y) - 42 + p.offsetY,
            color: toneColor[p.tone], fontSize, zIndex: 22, whiteSpace: 'nowrap',
            WebkitTextStroke: p.tone === 'crit' ? '4.5px #7F0909' : '3.6px #1B0802',
          }}>
            {p.text}
          </div>
        );
      })}

      {/* ==================== TOP TWIN 32° SLANTED HP BARS ==================== */}
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 78, zIndex: 20, pointerEvents: 'none', background: 'linear-gradient(180deg, rgba(14,7,4,0.72) 0%, rgba(14,7,4,0) 100%)' }}>
        {/* Left (Player) */}
        <div style={{ position: 'absolute', left: 4, top: 4, width: 428 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, height: 22, paddingLeft: 2 }}>
            <span className="stroke-text tabular" style={{ fontSize: 15, fontWeight: 900, color: '#FFE85E' }}>Lv.{activePlayer.level}</span>
            <span className="stroke-text" style={{ fontSize: 14, fontWeight: 900, color: activePlayer.gender === 'M' ? '#4CE3FF' : '#FF78A8' }}>{activePlayer.gender === 'M' ? '♂' : '♀'}</span>
            {pSpecies.types.map((t) => <ElementBadge key={t} type={t} size={21} />)}
            {activePlayer.isShiny && (
              <span style={{ padding: '0 5px', fontSize: 10, fontWeight: 900, color: '#2B0F02', background: 'linear-gradient(180deg,#FFF59E,#FFB81C)', border: '1.5px solid #1B0904', borderRadius: 4 }}>异色</span>
            )}
            <div style={{ marginLeft: 'auto', marginRight: 16 }}><StarRow metal={pSpecies.starTier.metal} stars={pSpecies.starTier.stars} /></div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 3, marginTop: 2 }}>
            <div style={{
              width: 92, height: 24, flexShrink: 0, padding: '0 4px', overflow: 'hidden', borderRadius: 4,
              background: 'linear-gradient(180deg,#7A2B18,#441309)', border: '2px solid #1B0904', boxShadow: 'inset 0 0 0 1.5px #E6931B',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <span className="stroke-text" style={{ fontSize: 13, fontWeight: 900, color: '#FFE885', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {spriteLabel(activePlayer)}
              </span>
            </div>
            <div className="hp-bar-slant-left" style={{ flex: 1, height: 22 }}>
              <div className="hp-trail" style={{ left: 0, width: `${(pHpRatio * 100).toFixed(2)}%` }} />
              <div className={`hp-fill ${getHpTier(pHpRatio)}`} style={{ width: `${(pHpRatio * 100).toFixed(2)}%` }} />
              <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 6, background: 'rgba(255,255,255,0.28)' }} />
              <span className="tabular" style={{
                position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 14, fontWeight: 900, fontStyle: 'italic', color: '#FFF', WebkitTextStroke: '2.8px #1B0904', paintOrder: 'stroke fill',
              }}>
                {activePlayer.hp}/{pStats.hp}
              </span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3, paddingLeft: 2 }}>
            <div style={{ display: 'inline-flex', gap: 3 }}>
              {Array.from({ length: 6 }).map((_, i) => <SpriteBallIcon key={i} size={14} variant={!playerTeam[i] ? 'dim' : playerTeam[i].hp <= 0 ? 'fainted' : 'normal'} />)}
            </div>
            <div style={{ flex: 1, height: 6, marginRight: 18, background: '#121A24', border: '1.5px solid #1B0904', clipPath: 'polygon(0 0,100% 0,calc(100% - 5px) 100%,0 100%)', overflow: 'hidden' }}>
              <div style={{ width: `${(pExpRatio * 100).toFixed(1)}%`, height: '100%', background: 'linear-gradient(180deg,#6CEBFF,#1280C8)', transition: 'width 420ms cubic-bezier(0.22,1,0.36,1)' }} />
            </div>
          </div>
        </div>

        {/* Center Pill: Weather/Round + 1x/2x Speed Toggle */}
        <div style={{ position: 'absolute', left: '50%', top: 4, transform: 'translateX(-50%)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, pointerEvents: 'auto' }}>
          <div title={WEATHER_META[weather].effectTip} style={{
            minWidth: 88, height: 28, padding: '0 8px', borderRadius: 14, whiteSpace: 'nowrap',
            background: 'linear-gradient(180deg,#422614,#1E0E07)', border: '2px solid #1B0904',
            boxShadow: 'inset 0 0 0 1.5px #E6931B, 0 2px 6px rgba(0,0,0,0.55)',
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5, fontSize: 12, fontWeight: 900, color: '#FFE885',
          }}>
            {weather !== 'clear' ? (<><WeatherBadge weather={weather} size={20} /><span>{WEATHER_META[weather].short} · T{turnCount}</span></>) : <span className="tabular">第 {turnCount} 回合</span>}
          </div>
          <div style={{ display: 'inline-flex', gap: 4 }}>
            <button type="button" aria-label="切换战斗倍速" onClick={() => { audio.playSfx('click'); setSpeedMult((v) => (v === 1 ? 2 : 1)); }} style={{
              padding: '1px 8px', height: 20, borderRadius: 10, fontSize: 11, fontWeight: 900, border: '1.8px solid #1B0904',
              background: speedMult === 2 ? 'linear-gradient(180deg,#FFF275,#F59E0B)' : 'linear-gradient(180deg,#3D352E,#1F1A16)',
              color: speedMult === 2 ? '#2B0F02' : '#FFE4A3', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.35)',
            }}>
              {speedMult}×
            </button>
            {!tutorialMode && config.forcedTimerEnabled === undefined && (
              <button type="button" aria-label="切换回合倒计时" onClick={() => { audio.playSfx('click'); if (onToggleTimer) onToggleTimer(); else setLocalTimerOn((v) => !v); }} style={{
                padding: '1px 6px', height: 20, borderRadius: 10, fontSize: 10, fontWeight: 800, border: '1.8px solid #1B0904',
                background: effectiveTimerEnabled ? 'linear-gradient(180deg,#3D2B1E,#21160F)' : '#26221F',
                color: effectiveTimerEnabled ? '#FFE4A3' : '#8A7B6A',
              }}>
                {effectiveTimerEnabled ? '计时开' : '计时关'}
              </button>
            )}
          </div>
        </div>

        {/* Right (Enemy — NO numeric HP for authentic suspense!) */}
        <div style={{ position: 'absolute', right: 4, top: 4, width: 428 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, height: 22, paddingRight: 2 }}>
            <div style={{ marginLeft: 16 }}><StarRow metal={eSpecies.starTier.metal} stars={eSpecies.starTier.stars} align="right" /></div>
            <div style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              {activeEnemy.isShiny && (
                <span style={{ padding: '0 5px', fontSize: 10, fontWeight: 900, color: '#2B0F02', background: 'linear-gradient(180deg,#FFF59E,#FFB81C)', border: '1.5px solid #1B0904', borderRadius: 4 }}>异色</span>
              )}
              {eSpecies.types.map((t) => <ElementBadge key={t} type={t} size={21} />)}
              <span className="stroke-text" style={{ fontSize: 14, fontWeight: 900, color: activeEnemy.gender === 'M' ? '#4CE3FF' : '#FF78A8' }}>{activeEnemy.gender === 'M' ? '♂' : '♀'}</span>
              <span className="stroke-text tabular" style={{ fontSize: 15, fontWeight: 900, color: '#FFE85E' }}>Lv.{activeEnemy.level}</span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 3, marginTop: 2 }}>
            <div className="hp-bar-slant-right" style={{ flex: 1, height: 22 }}>
              <div className="hp-trail" style={{ right: 0, width: `${(eHpRatio * 100).toFixed(2)}%` }} />
              <div className={`hp-fill ${getHpTier(eHpRatio)}`} style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: `${(eHpRatio * 100).toFixed(2)}%` }} />
              <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 6, background: 'rgba(255,255,255,0.28)' }} />
            </div>
            <div style={{
              width: 92, height: 24, flexShrink: 0, padding: '0 4px', overflow: 'hidden', borderRadius: 4,
              background: 'linear-gradient(180deg,#258BE0,#0E4D94)', border: '2px solid #1B0904', boxShadow: 'inset 0 0 0 1.5px #89DCFF',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <span className="stroke-text" style={{ fontSize: 13, fontWeight: 900, color: '#FFF', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {spriteLabel(activeEnemy)}
              </span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, marginTop: 3, paddingRight: 2 }}>
            {isGymRestricted && (
              <span style={{ padding: '1px 7px', fontSize: 10, fontWeight: 900, color: '#FFE8A3', background: '#38130B', border: '1.5px solid #E6931B', borderRadius: 4 }}>
                道馆考核 · 禁道具/逃跑
              </span>
            )}
            <div style={{ display: 'inline-flex', gap: 3 }}>
              {Array.from({ length: 6 }).map((_, i) => <SpriteBallIcon key={i} size={14} variant={!enemyTeam[i] ? 'dim' : enemyTeam[i].hp <= 0 ? 'fainted' : 'normal'} />)}
            </div>
          </div>
        </div>
      </div>

      {/* Floating Left & Right Stage-Margin Stat-Stage / Status / Weather Pills */}
      <BuffChipColumn
        side="player"
        status={pStatus}
        shield={pShield}
        stages={pStages}
        weather={weather}
        speciesTypes={pSpecies.types}
      />
      <BuffChipColumn
        side="enemy"
        status={eStatus}
        shield={eShield}
        stages={eStages}
        weather={weather}
        speciesTypes={eSpecies.types}
      />

      {/* Giant Fiery Center Countdown (480, 200) */}
      {phase === 'input' && effectiveTimerEnabled && !tutorialMode && (
        <div aria-live="off" style={{
          position: 'absolute', left: 480, top: 200, transform: 'translate(-50%,-50%)', pointerEvents: 'none', zIndex: 17,
          animation: timerSec <= 5 ? 'pulseRing 0.65s ease-in-out infinite' : undefined,
        }}>
          <svg width="110" height="84" viewBox="0 0 110 84" aria-hidden="true">
            <defs>
              <linearGradient id="fieryTimerGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={timerSec <= 5 ? '#FFE299' : '#FFF7A8'} />
                <stop offset="48%" stopColor={timerSec <= 5 ? '#FF4D2E' : '#FFA51E'} />
                <stop offset="100%" stopColor={timerSec <= 5 ? '#B80C0C' : '#E03E08'} />
              </linearGradient>
            </defs>
            <text x="55" y="64" textAnchor="middle" fontSize="56" fontWeight="900" stroke="#FFFBE6" strokeWidth="12" strokeLinejoin="round" fill="#FFFBE6" style={{ fontVariantNumeric: 'tabular-nums' }}>{timerSec}</text>
            <text x="55" y="64" textAnchor="middle" fontSize="56" fontWeight="900" stroke={timerSec <= 5 ? '#5E0606' : '#521802'} strokeWidth="6.5" strokeLinejoin="round" fill="url(#fieryTimerGrad)" paintOrder="stroke fill" style={{ fontVariantNumeric: 'tabular-nums' }}>{timerSec}</text>
          </svg>
        </div>
      )}

      {/* Sweeping Fiery「轮到你啦！」Banner */}
      {showTurnBanner && (
        <div key={turnBannerKey} style={{
          position: 'absolute', left: '50%', top: 146, zIndex: 25, pointerEvents: 'none', padding: '7px 46px',
          background: 'linear-gradient(90deg,#9C1C08 0%,#F48312 30%,#FFE45E 50%,#F48312 70%,#9C1C08 100%)',
          borderTop: '3px solid #FFF8C4', borderBottom: '3px solid #3B1002', boxShadow: '0 6px 18px rgba(0,0,0,0.62)',
          animation: `turnSweep ${Math.round(560 / speedMult)}ms cubic-bezier(0.22,1,0.36,1) forwards`,
        }}>
          <span style={{ fontSize: 26, fontWeight: 900, letterSpacing: '0.12em', color: '#FFFDF5', WebkitTextStroke: '3.6px #3B1002', paintOrder: 'stroke fill', textShadow: '0 3px 0 #1B0904', whiteSpace: 'nowrap' }}>
            轮到你啦！
          </span>
        </div>
      )}

      {/* Xiaowu Tutorial Spotlight Banner */}
      {tutorialMode && phase === 'input' && (
        <div style={{ position: 'absolute', left: 16, bottom: 128, zIndex: 24, display: 'flex', alignItems: 'center', gap: 8, maxWidth: 680 }}>
          <div style={{ width: 48, height: 48, borderRadius: '50%', background: 'radial-gradient(circle at 35% 30%,#FFEFA8,#D9851C)', border: '2.5px solid #1B0904', boxShadow: '0 3px 0 #1B0904', overflow: 'hidden', flexShrink: 0 }}>
            <img src={assetUrl('./assets/npcs/xiaowu.png')} alt="小武" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center top' }} />
          </div>
          <div className="parchment-box" style={{ padding: '7px 14px', display: 'flex', alignItems: 'center', gap: 12, fontSize: 13, fontWeight: 900, lineHeight: 1.35 }}>
            <span>
              <strong style={{ color: '#A33307' }}>小武：</strong>
              {tutorialMode === 'xiaowu'
                ? '点下方【战斗】再选带「强」字的技能，双倍伤害超痛！'
                : captureReady
                  ? '好机会！快点右边【道具】，扔出红白三角精灵球收服它！'
                  : '先用技能把对手打到半血以下吧！（放心，不会打晕它哦！）'}
            </span>
            {onSkipTutorial && (
              <button type="button" onClick={() => { audio.playSfx('click'); onSkipTutorial(); }} style={{
                padding: '2px 8px', fontSize: 11, fontWeight: 800, color: '#633410',
                background: 'rgba(255,250,224,0.8)', border: '1.5px solid #8A5416', borderRadius: 4, whiteSpace: 'nowrap', flexShrink: 0,
              }}>
                跳过指引
              </button>
            )}
          </div>
        </div>
      )}

      {/* Opaque Comic Skill Tooltip on Hover */}
      {phase === 'input' && dockMode === 'skills' && hoveredSkill && (() => {
        const idx = Math.max(0, activePlayer.skillIds.indexOf(hoveredSkill.id));
        const left = Math.max(18, Math.min(520, 114 + idx * 168 - 110));
        const isDmg = hoveredSkill.category === '物理' || hoveredSkill.category === '特殊';
        const eff = isDmg ? getTypeEffectiveness(hoveredSkill.type, eSpecies.types) : null;
        return (
          <div style={{
            position: 'absolute', left, bottom: 112, width: 244, padding: '9px 12px', zIndex: 28, pointerEvents: 'none',
            background: 'linear-gradient(180deg,#33170A,#1C0B04)', border: '2px solid #E6931B', borderRadius: 6,
            boxShadow: '0 0 0 2px #1B0904, 0 6px 14px rgba(0,0,0,0.68)',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
              <span style={{ fontSize: 15, fontWeight: 900, color: '#FFE45E' }}>{hoveredSkill.name}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <ElementBadge type={hoveredSkill.type} size={18} />
                <span style={{ fontSize: 12, fontWeight: 800, color: '#F5D9A6' }}>{hoveredSkill.category}</span>
              </span>
            </div>
            <div className="tabular" style={{ display: 'flex', gap: 10, fontSize: 12, fontWeight: 800, color: '#FFE4A3', borderBottom: '1px solid #6E3B10', paddingBottom: 4, marginBottom: 5 }}>
              <span>威力 {hoveredSkill.power > 0 ? hoveredSkill.power : '无'}</span>
              <span>命中 {hoveredSkill.accuracy >= 999 || hoveredSkill.accuracy <= 0 ? '必中' : `${hoveredSkill.accuracy}%`}</span>
              <span>PP {activePlayer.skillPps[hoveredSkill.id] ?? hoveredSkill.pp}/{hoveredSkill.pp}</span>
            </div>
            <div style={{ fontSize: 13, lineHeight: 1.4, color: '#FFF7E8' }}>{hoveredSkill.description}</div>
            {eff && eff.tag !== 'normal' && (
              <div style={{ marginTop: 5, fontSize: 12, fontWeight: 900, color: eff.tag === 'strong' ? '#FF9A3D' : eff.tag === 'weak' ? '#4ADE80' : '#D4B5FF' }}>
                {eff.tag === 'strong' ? `对【${spriteLabel(activeEnemy)}】${eff.mult}× 克制！` : eff.tag === 'weak' ? `对【${spriteLabel(activeEnemy)}】${eff.mult}× 微弱` : '属性无效 · 固定造成 1 点伤害'}
              </div>
            )}
          </div>
        );
      })()}

      {/* Opaque Parchment Item Tooltip on Hover inside Battle Item Dock */}
      {phase === 'input' && dockMode === 'items' && !pendingTargetItem && !confirmMasterBall && hoveredItem && (() => {
        const idx = Math.max(0, pagedItems.findIndex((x) => x.id === hoveredItem.id));
        const left = Math.max(24, Math.min(474, 112 + idx * 124));
        const isBall = hoveredItem.category === 'ball';
        const catchEst = isBall
          ? calcCatchChance(activeEnemy, hoveredItem.catchBonus ?? 1, {
              status: eStatus,
              guaranteed: Boolean(hoveredItem.guaranteedCatch || (tutorialMode === 'capture' && eHpRatio <= 0.55)),
              maxHp: eStats.hp,
              rng: () => 0.5,
            }).chance
          : null;
        return (
          <div style={{
            position: 'absolute', left, bottom: 112, width: 256, padding: '8px 12px', zIndex: 28, pointerEvents: 'none',
            background: 'linear-gradient(180deg, #FFF5D4 0%, #F4D58D 100%)',
            border: '2px solid #5C2808', borderRadius: 7,
            boxShadow: '0 0 0 1.5px #1B0904, 0 6px 14px rgba(0,0,0,0.58)',
            color: '#2A1205',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 3 }}>
              <span style={{ fontSize: 14, fontWeight: 900 }}>{hoveredItem.name}</span>
              <span style={{
                padding: '1px 7px', borderRadius: 4, fontSize: 12, fontWeight: 900,
                background: '#2A1205', color: isBall ? '#FFE878' : '#86EFAC',
              }}>
                {getItemShortEffect(hoveredItem)}
              </span>
            </div>
            <div style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.38, color: '#3E1C07' }}>
              {hoveredItem.description}
            </div>
            {catchEst !== null && (
              <div style={{ marginTop: 4, fontSize: 12, fontWeight: 900, color: catchEst >= 0.99 ? '#6D28D9' : '#9A3412' }}>
                {catchEst >= 0.99 ? '当前预计捕获率：100% 必中！' : `当前预计捕获率：约 ${Math.round(catchEst * 100)}%（压低血量更高）`}
              </div>
            )}
          </div>
        );
      })()}

      {/* Master Ball 1-Tap Inline Confirm Bubble */}
      {phase === 'input' && dockMode === 'items' && confirmMasterBall && ITEMS.ball_master && (
        <div
          role="alertdialog"
          aria-label="确认抛出大师精灵球"
          data-testid="master-ball-confirm"
          style={{
            position: 'absolute',
            left: 380,
            bottom: 112,
            transform: 'translateX(-50%)',
            zIndex: 32,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '8px 14px',
            borderRadius: 9,
            background: 'linear-gradient(180deg, #4A186E 0%, #260B3B 100%)',
            border: '2.5px solid #FFE45E',
            boxShadow: '0 0 0 2px #1B0904, 0 8px 18px rgba(0,0,0,0.72)',
            whiteSpace: 'nowrap',
            animation: 'modalPop 180ms cubic-bezier(0.34,1.56,0.64,1)',
          }}
        >
          <ItemSpriteIcon itemId="ball_master" size={34} glow alt="大师精灵球" />
          <span style={{ fontSize: 14, fontWeight: 900, color: '#FFF8DC', textShadow: '0 1.5px 0 #1B0904' }}>
            确定抛出大师精灵球（100% 必中）？
          </span>
          <button
            type="button"
            className="sn-btn-slant"
            onClick={() => void handleThrowBall(ITEMS.ball_master)}
            style={{ padding: '4px 14px', minHeight: 28, fontSize: 13 }}
          >
            确认抛出
          </button>
          <button
            type="button"
            className="sn-btn-slant sn-btn-slant--bronze"
            onClick={() => { audio.playSfx('click'); setConfirmMasterBall(false); }}
            style={{ padding: '4px 12px', minHeight: 28, fontSize: 13 }}
          >
            取消
          </button>
        </div>
      )}

      {/* Crisp Inline Dock Feedback Pill (auto-clears in 2.2s — NEVER writes silently to unmounted parchment!) */}
      {dockFeedback && phase === 'input' && (
        <div
          role="status"
          aria-live="polite"
          data-testid="battle-dock-feedback"
          style={{
            position: 'absolute',
            left: 380,
            bottom: confirmMasterBall ? 168 : 112,
            transform: 'translateX(-50%)',
            zIndex: 33,
            padding: '6px 16px',
            borderRadius: 999,
            background: 'linear-gradient(180deg, #8A1E0E 0%, #4A0D05 100%)',
            border: '2px solid #FFE474',
            boxShadow: '0 0 0 2px #1B0904, 0 5px 12px rgba(0,0,0,0.65)',
            color: '#FFF9E2',
            fontSize: 13,
            fontWeight: 900,
            whiteSpace: 'nowrap',
            pointerEvents: 'none',
            animation: 'modalPop 160ms cubic-bezier(0.22,1,0.36,1)',
          }}
        >
          {dockFeedback}
        </div>
      )}

      {/* ==================== BOTTOM COMMAND DECK (y=438..560) ==================== */}
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 122, zIndex: 21, pointerEvents: 'none' }}>
        <svg width="960" height="122" viewBox="0 0 960 122" aria-hidden="true" style={{ position: 'absolute', left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="deckMetalGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#3D342C" />
              <stop offset="46%" stopColor="#211C17" />
              <stop offset="100%" stopColor="#110E0B" />
            </linearGradient>
          </defs>
          <polygon points="0,4 46,24 756,24 790,10 960,10 960,122 0,122" fill="url(#deckMetalGrad)" stroke="#1B0904" strokeWidth="3" />
          <polyline points="0,6 46,25.5 756,25.5 790,11.5 960,11.5" fill="none" stroke="#E6931B" strokeWidth="2.8" />
          <polyline points="0,8.5 46,28 756,28" fill="none" stroke="#6E3A0C" strokeWidth="1.5" />
        </svg>

        {/* Left Command Zone */}
        <div style={{ position: 'absolute', left: 22, bottom: 4, width: 718, height: 98, display: 'flex', alignItems: 'center', pointerEvents: 'auto' }}>
          {/* 4 Right-Tilted `\` Skill Cards with Dual `强` (orange-red up) / `弱` (green down) / `1伤` (violet) Shields */}
          {dockMode === 'skills' && phase === 'input' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12, width: '100%', padding: '0 8px' }}>
              {[0, 1, 2, 3].map((slot) => {
                const sid = activePlayer.skillIds[slot];
                if (!sid) {
                  return (
                    <div key={slot} style={{ height: 82, transform: 'skewX(14deg)', background: 'rgba(18,13,10,0.72)', border: '2px dashed #593E28', borderRadius: 5, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#7A6248', fontSize: 13, fontWeight: 700 }}>
                      <span style={{ transform: 'skewX(-14deg)' }}>空槽</span>
                    </div>
                  );
                }
                const sk = getSkill(sid);
                const meta = TYPE_META[sk.type];
                const pp = activePlayer.skillPps[sid] ?? sk.pp;
                const disabled = pp <= 0 && !allPpsZero;
                const isDamagingCard = sk.category === '物理' || sk.category === '特殊';
                const eff = isDamagingCard ? getTypeEffectiveness(sk.type, eSpecies.types) : null;
                return (
                  <div key={sid} style={{ position: 'relative', minWidth: 0 }}>
                    {eff && (eff.mult >= 2 || (eff.mult > 0 && eff.mult < 1) || eff.mult === 0) && (
                      <SkillEffShield mult={eff.mult} />
                    )}
                    <button
                      type="button" className="skill-card-v2" disabled={disabled}
                      onMouseEnter={() => { setHoveredSkillId(sid); audio.playSfx('hover'); }}
                      onMouseLeave={() => setHoveredSkillId((c) => (c === sid ? null : c))}
                      onFocus={() => setHoveredSkillId(sid)}
                      onBlur={() => setHoveredSkillId((c) => (c === sid ? null : c))}
                      onClick={() => void handleUseSkill(sid)}
                      style={{
                        width: '100%', height: 82,
                        background: `linear-gradient(180deg, ${meta.highlight} 0%, ${meta.cardBg} 42%, ${meta.border} 100%)`,
                        animation: tutorialMode === 'xiaowu' && eff?.tag === 'strong' && !disabled ? 'spotlightPulse 1.1s ease-in-out infinite' : undefined,
                      }}
                    >
                      <div className="skill-card-v2-inner">
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                          <ElementBadge type={sk.type} size={34} fontSize={19} />
                          <span className="stroke-text" style={{ fontSize: 11, fontWeight: 900, color: '#FFF7E0', lineHeight: 1 }}>{sk.category}</span>
                        </div>
                        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                          <div className="stroke-text" style={{ fontSize: 15, fontWeight: 900, color: '#FFF', lineHeight: 1.15, whiteSpace: 'nowrap' }}>{sk.name}</div>
                          <div className="tabular stroke-text" style={{ fontSize: 12, fontWeight: 800, color: '#FFF4C8', lineHeight: 1.1 }}>威力 {sk.power > 0 ? sk.power : sk.halfHp ? '半血' : sk.fixedDamage ? sk.fixedDamage : '变化'}</div>
                          <div className="tabular stroke-text" style={{ fontSize: 12, fontWeight: 800, color: pp <= 2 ? '#FF9494' : '#E8F6FF', lineHeight: 1.1 }}>PP {pp}/{sk.pp}</div>
                        </div>
                        <span style={{ position: 'absolute', right: -2, bottom: -1, fontSize: 10, fontWeight: 900, color: 'rgba(255,248,214,0.72)' }}>{slot + 1}</span>
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Bench 6-Slot Switch Strip (pre-marked glowing `强` on effective bench sprites!) */}
          {dockMode === 'party' && (
            <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 3 }}>
              {phase === 'force_switch' && <div style={{ fontSize: 12, fontWeight: 900, color: '#FFE45E', paddingLeft: 6 }}>当前伙伴已倒下，请选择下一位出战精灵！</div>}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 7, width: '100%' }}>
                {Array.from({ length: 6 }).map((_, i) => {
                  const m = playerTeam[i];
                  const h = phase === 'force_switch' ? 72 : 82;
                  if (!m) {
                    return (
                      <div key={i} style={{ height: h, transform: 'skewX(8deg)', background: 'rgba(18,12,9,0.72)', border: '1.5px dashed #4E3422', borderRadius: 5, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6E5440', fontSize: 11 }}>
                        <span style={{ transform: 'skewX(-8deg)' }}>空位</span>
                      </div>
                    );
                  }
                  const mMax = calcStats(m, costumeBonus).hp;
                  const mRatio = Math.max(0, Math.min(1, m.hp / Math.max(1, mMax)));
                  const isActive = i === pIdx;
                  const isDead = m.hp <= 0;
                  const isStrong = !isActive && !isDead && hasStrongMoveAgainst(m, eSpecies.types);
                  const thumb = resolveSpriteVisual(getDisplaySpeciesId(m), m.isShiny, m.hp > 0 && mRatio <= LOW_HP_RATIO);
                  return (
                    <div key={m.uid} style={{ position: 'relative' }}>
                      {isStrong && (
                        <span title="拥有 2× 以上克制技能！" style={{
                          position: 'absolute', top: -9, right: -2, zIndex: 5, padding: '1px 5px', borderRadius: 4,
                          background: 'linear-gradient(180deg,#FF6526,#C21F06)', border: '1.8px solid #FFF275',
                          fontSize: 11, fontWeight: 900, color: '#FFF', boxShadow: '0 0 8px rgba(255,102,34,0.85), 0 2px 0 #1B0904', pointerEvents: 'none',
                        }}>
                          强
                        </span>
                      )}
                      <button type="button" disabled={isActive || isDead} onClick={() => void handleSwitchSprite(i)} style={{
                        width: '100%', height: h, transform: 'skewX(8deg)', padding: '3px 5px', borderRadius: 5,
                        background: isActive ? 'linear-gradient(180deg,#8F5614,#4A2807)' : isDead ? '#221C1A' : 'linear-gradient(180deg,#4B2816,#27120A)',
                        border: `2px solid ${isActive ? '#FFE45E' : isStrong ? '#FF7833' : '#945B1E'}`,
                        boxShadow: '0 3px 0 #1B0904', opacity: isDead ? 0.5 : 1, cursor: isActive || isDead ? 'not-allowed' : 'pointer',
                      }}>
                        <div style={{ transform: 'skewX(-8deg)', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'space-between' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 3, width: '100%' }}>
                            <img src={thumb.src} alt={spriteLabel(m)} draggable={false} style={{ width: 32, height: 32, objectFit: 'contain', filter: [thumb.shinyFilter, isDead ? 'grayscale(1)' : undefined].filter(Boolean).join(' ') }} />
                            <div style={{ minWidth: 0, textAlign: 'left', flex: 1 }}>
                              <div style={{ fontSize: 11, fontWeight: 900, color: '#FFF6DC', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{spriteLabel(m)}</div>
                              <div className="tabular" style={{ fontSize: 10, fontWeight: 800, color: '#FFE082' }}>Lv.{m.level}</div>
                            </div>
                          </div>
                          <div style={{ width: '100%', height: 7, background: '#140C08', border: '1px solid #000', borderRadius: 3, overflow: 'hidden' }}>
                            <div className={`hp-fill ${getHpTier(mRatio)}`} style={{ width: `${(mRatio * 100).toFixed(0)}%` }} />
                          </div>
                          <div className="tabular" style={{ fontSize: 10, fontWeight: 800, color: isActive ? '#FFE85E' : isDead ? '#FF8A8A' : '#E6D0B2' }}>
                            {isActive ? '出战中' : isDead ? '已倒下' : `${m.hp}/${mMax}`}
                          </div>
                        </div>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* V3 Rebuilt In-Battle Item Dock (ZERO horizontal overflow + Tabbed Cream Cards + Inline 6-Slot Ally Target Picker!) */}
          {dockMode === 'items' && phase === 'input' && (
            pendingTargetItem ? (
              <div
                data-testid="battle-item-target-bar"
                style={{ width: '100%', height: 96, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', overflow: 'hidden' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, height: 22, padding: '0 2px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <ItemSpriteIcon itemId={pendingTargetItem.id} size={18} alt={pendingTargetItem.name} />
                    <span style={{ fontSize: 13, fontWeight: 900, color: '#FFE878', whiteSpace: 'nowrap' }}>
                      选择【{pendingTargetItem.name}】目标（{getItemShortEffect(pendingTargetItem)} · 含后备伙伴）
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label="返回道具"
                    onClick={() => { audio.playSfx('click'); clearDockFeedback(); setPendingTargetItem(null); }}
                    style={{
                      padding: '1px 10px', height: 21, borderRadius: 4, flexShrink: 0,
                      background: 'linear-gradient(180deg, #6B3618 0%, #3A1A09 100%)',
                      border: '1.5px solid #E6931B', color: '#FFF4D2', fontSize: 12, fontWeight: 900,
                      cursor: 'pointer', whiteSpace: 'nowrap',
                    }}
                  >
                    ◀ 返回道具
                  </button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 6, width: '100%' }}>
                  {Array.from({ length: 6 }).map((_, i) => {
                    const m = playerTeam[i];
                    if (!m) {
                      return (
                        <div key={i} style={{
                          height: 70, borderRadius: 6, background: 'rgba(18,12,9,0.72)',
                          border: '1.5px dashed #4E3422', display: 'flex', alignItems: 'center',
                          justifyContent: 'center', color: '#6E5440', fontSize: 12, fontWeight: 700,
                        }}>
                          空位
                        </div>
                      );
                    }
                    const isActive = i === pIdx;
                    const mMax = calcStats(m, costumeBonus).hp;
                    const mRatio = Math.max(0, Math.min(1, m.hp / Math.max(1, mMax)));
                    const totalPp = m.skillIds.reduce((a, sid) => a + (m.skillPps[sid] ?? getSkill(sid).pp), 0);
                    const totalMaxPp = m.skillIds.reduce((a, sid) => a + getSkill(sid).pp, 0);
                    const petStatus: StatusEffect = isActive ? pStatus : 'none';
                    const check = canUseItemOnPet(pendingTargetItem.id, m, 'battle', {
                      currentHp: m.hp, maxHp: mMax, status: petStatus,
                    });
                    const isDead = m.hp <= 0;
                    const thumb = resolveSpriteVisual(getDisplaySpeciesId(m), m.isShiny, m.hp > 0 && mRatio <= LOW_HP_RATIO);
                    const healPreview = check.ok && (pendingTargetItem.healHp || pendingTargetItem.healRatio)
                      ? Math.min(mMax, m.hp + (pendingTargetItem.healRatio ? Math.ceil(mMax * pendingTargetItem.healRatio) : (pendingTargetItem.healHp ?? 0)))
                      : m.hp;
                    const healPreviewRatio = Math.max(0, Math.min(1, healPreview / Math.max(1, mMax)));
                    const blockTag = !check.ok ? getShortBlockReason(check.reason, m.hp) : null;
                    return (
                      <button
                        key={m.uid}
                        type="button"
                        aria-disabled={!check.ok}
                        data-target-slot={i}
                        data-target-valid={check.ok ? 'true' : 'false'}
                        onClick={() => void handleApplyItemToAlly(pendingTargetItem, i)}
                        style={{
                          position: 'relative',
                          width: '100%',
                          minWidth: 0,
                          height: 70,
                          padding: '4px 6px',
                          borderRadius: 6,
                          overflow: 'hidden',
                          boxSizing: 'border-box',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                          textAlign: 'left',
                          background: check.ok
                            ? 'linear-gradient(180deg, #FFF0C2 0%, #F4CE7A 64%, #DFAC47 100%)'
                            : 'linear-gradient(180deg, #3A3431 0%, #241F1D 100%)',
                          border: `2px solid ${check.ok ? (isActive ? '#22C55E' : '#FFE45E') : '#5B524D'}`,
                          boxShadow: check.ok
                            ? 'inset 0 1px 0 rgba(255,253,236,0.85), 0 2px 0 #1B0904'
                            : '0 2px 0 #1B0904',
                          opacity: check.ok ? 1 : 0.72,
                          cursor: check.ok ? 'pointer' : 'not-allowed',
                          transition: 'transform 80ms ease, filter 80ms ease',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0, width: '100%' }}>
                          <img
                            src={thumb.src}
                            alt={spriteLabel(m)}
                            draggable={false}
                            style={{
                              width: 26, height: 26, objectFit: 'contain', flexShrink: 0,
                              filter: [thumb.shinyFilter, (!check.ok || isDead) ? 'grayscale(0.92)' : undefined].filter(Boolean).join(' '),
                            }}
                          />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{
                              fontSize: 12, fontWeight: 900, lineHeight: 1.15,
                              color: check.ok ? '#2A1205' : '#D2C8C0',
                              whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                            }}>
                              {spriteLabel(m)}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 3, marginTop: 1 }}>
                              <span className="tabular" style={{ fontSize: 10, fontWeight: 900, color: check.ok ? '#6E340B' : '#A69A90' }}>
                                Lv.{m.level}
                              </span>
                              {isActive && (
                                <span style={{
                                  padding: '0 3px', borderRadius: 3, fontSize: 9, fontWeight: 900, lineHeight: 1.3,
                                  background: '#B81D0D', color: '#FFF8D6', border: '1px solid #1B0904',
                                }}>
                                  出战
                                </span>
                              )}
                              {petStatus !== 'none' && (
                                <span style={{
                                  padding: '0 3px', borderRadius: 3, fontSize: 9, fontWeight: 900, lineHeight: 1.3,
                                  background: STATUS_META[petStatus].bg, color: '#FFF',
                                }}>
                                  {STATUS_META[petStatus].label}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div style={{ position: 'relative', width: '100%', height: 6, background: '#1A110C', border: '1px solid #1B0904', borderRadius: 3, overflow: 'hidden' }}>
                          {healPreviewRatio > mRatio && (
                            <div style={{
                              position: 'absolute', left: 0, top: 0, bottom: 0,
                              width: `${(healPreviewRatio * 100).toFixed(0)}%`,
                              background: '#86EFAC', opacity: 0.72,
                            }} />
                          )}
                          <div className={`hp-fill ${getHpTier(mRatio)}`} style={{ position: 'relative', zIndex: 1, width: `${(mRatio * 100).toFixed(0)}%` }} />
                        </div>

                        <div className="tabular" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, fontSize: 10, fontWeight: 900, lineHeight: 1.1 }}>
                          <span style={{ color: check.ok ? '#2A1205' : '#BFB4AB' }}>{m.hp}/{mMax}</span>
                          {blockTag ? (
                            <span style={{
                              padding: '1px 4px', borderRadius: 3, fontSize: 10, fontWeight: 900,
                              background: '#1B0D09', color: isDead ? '#FCA5A5' : '#FDE68A',
                              border: `1px solid ${isDead ? '#DC2626' : '#92672A'}`,
                              whiteSpace: 'nowrap',
                            }}>
                              {blockTag}
                            </span>
                          ) : (
                            <span style={{ color: pendingTargetItem.restorePp ? '#0369A1' : '#166534', whiteSpace: 'nowrap' }}>
                              PP {totalPp}/{totalMaxPp}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div
                data-testid="battle-item-dock"
                style={{ width: '100%', height: 92, display: 'flex', alignItems: 'stretch', gap: 8, overflow: 'hidden' }}
              >
                {/* Left Vertical Pill Tabs: [精灵球] [药水] [状态/PP] */}
                <div style={{ width: 82, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 4, justifyContent: 'center' }}>
                  {itemTabs.map((tab) => {
                    const active = activeItemTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          audio.playSfx('pageFlip');
                          clearDockFeedback();
                          setItemTab(tab.id);
                          setItemPage(0);
                          setConfirmMasterBall(false);
                          setHoveredItemId(null);
                        }}
                        style={{
                          flex: 1,
                          minHeight: 26,
                          padding: '0 6px',
                          borderRadius: 999,
                          fontSize: 13,
                          fontWeight: 900,
                          whiteSpace: 'nowrap',
                          cursor: 'pointer',
                          border: `2px solid ${active ? '#FFF3B0' : '#7A4315'}`,
                          background: active
                            ? 'linear-gradient(180deg, #FFE878 0%, #F9B212 52%, #C86A08 100%)'
                            : 'linear-gradient(180deg, #4B230F 0%, #261006 100%)',
                          color: active ? '#2A0E04' : '#F5D6A2',
                          boxShadow: active
                            ? 'inset 0 1px 0 rgba(255,255,235,0.85), 0 2px 0 #1B0904'
                            : '0 1.5px 0 #1B0904',
                          transition: 'filter 80ms ease, transform 80ms ease',
                        }}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>

                {/* Right Cream Item Cards (NO horizontal scroll; explicit < / > buttons when > 5 items!) */}
                <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 6, overflow: 'hidden' }}>
                  {totalItemPages > 1 && (
                    <button
                      type="button"
                      aria-label="上一页道具"
                      disabled={safeItemPage <= 0}
                      onClick={() => { audio.playSfx('pageFlip'); clearDockFeedback(); setItemPage((p) => Math.max(0, p - 1)); }}
                      style={{
                        width: 24, height: 74, flexShrink: 0, borderRadius: 6,
                        background: safeItemPage > 0 ? 'linear-gradient(180deg, #FFE474, #C8720C)' : '#2B2420',
                        border: '2px solid #1B0904', color: safeItemPage > 0 ? '#2A0E04' : '#7A6E66',
                        fontSize: 15, fontWeight: 900, cursor: safeItemPage > 0 ? 'pointer' : 'not-allowed',
                      }}
                    >
                      ‹
                    </button>
                  )}

                  {tutorialMode === 'capture' && activeItemTab === 'ball' && totalBallsLeft === 0 ? (
                    <button
                      type="button"
                      className="flash-btn-primary"
                      onClick={() => { audio.playSfx('coin'); bonusBallsRef.current += 3; setBonusTutorialBalls(bonusBallsRef.current); }}
                      style={{ height: 78, padding: '8px 18px', fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 10 }}
                    >
                      <ItemSpriteIcon itemId="ball_normal" size={34} alt="普通精灵球" />
                      <span>小武补给：免费领 +3 普通精灵球</span>
                    </button>
                  ) : (
                    <div
                      style={{
                        flex: 1,
                        minWidth: 0,
                        display: 'grid',
                        gridTemplateColumns: `repeat(${Math.max(4, Math.min(ITEM_PAGE_SIZE, pagedItems.length))}, minmax(0, 1fr))`,
                        gap: 8,
                        overflow: 'hidden',
                      }}
                    >
                      {pagedItems.map((it) => {
                        const cnt = getItemCount(it.id);
                        const isBall = it.category === 'ball';
                        const isEmpty = cnt <= 0;
                        const glow = captureReady && isBall && !isEmpty;
                        const effectText = getItemShortEffect(it);
                        const eligibleCount = isBall
                          ? 1
                          : playerTeam.reduce((acc, ally, idx) => {
                              const aMax = calcStats(ally, costumeBonus).hp;
                              const st: StatusEffect = idx === pIdx ? pStatus : 'none';
                              return acc + (canUseItemOnPet(it.id, ally, 'battle', { currentHp: ally.hp, maxHp: aMax, status: st }).ok ? 1 : 0);
                            }, 0);
                        const noEligible = !isBall && !isEmpty && eligibleCount === 0;
                        const isUnavailable = isEmpty || noEligible;
                        return (
                          <button
                            key={it.id}
                            type="button"
                            aria-disabled={isUnavailable}
                            data-battle-item={it.id}
                            onMouseEnter={() => { setHoveredItemId(it.id); audio.playSfx('hover'); }}
                            onMouseLeave={() => setHoveredItemId((c) => (c === it.id ? null : c))}
                            onFocus={() => setHoveredItemId(it.id)}
                            onBlur={() => setHoveredItemId((c) => (c === it.id ? null : c))}
                            onClick={() => handleUseItem(it)}
                            style={{
                              position: 'relative',
                              width: '100%',
                              minWidth: 0,
                              height: 86,
                              padding: '4px 6px 5px',
                              borderRadius: 7,
                              boxSizing: 'border-box',
                              overflow: 'hidden',
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              background: isEmpty
                                ? 'linear-gradient(180deg, #CFC8C2 0%, #A9A19B 100%)'
                                : noEligible
                                  ? 'linear-gradient(180deg, #DCD4CB 0%, #BFB5AA 58%, #A59A8F 100%)'
                                  : 'linear-gradient(180deg, #FFF3CC 0%, #F6D484 58%, #E2AF4A 100%)',
                              border: `2px solid ${glow ? '#FFF275' : isUnavailable ? '#6A615B' : '#7A3E10'}`,
                              boxShadow: isUnavailable
                                ? 'inset 0 1px 0 rgba(255,255,255,0.35), 0 2px 0 #1B0904'
                                : 'inset 0 2px 0 rgba(255,253,238,0.88), inset 0 -2px 0 rgba(138,75,20,0.38), 0 2px 0 #1B0904',
                              opacity: isEmpty ? 0.62 : noEligible ? 0.78 : 1,
                              cursor: isUnavailable ? 'not-allowed' : 'pointer',
                              animation: glow ? 'spotlightPulse 1.05s ease-in-out infinite' : undefined,
                              transition: 'transform 80ms ease, filter 80ms ease',
                            }}
                          >
                            {/* Crisp ×N count badge */}
                            <span
                              className="tabular"
                              style={{
                                position: 'absolute',
                                top: 2,
                                right: 5,
                                fontSize: 13,
                                fontWeight: 900,
                                lineHeight: 1.1,
                                color: isEmpty ? '#F1ECE8' : '#FFFDF5',
                                WebkitTextStroke: '2.6px #1B0904',
                                paintOrder: 'stroke fill',
                              }}
                            >
                              ×{cnt}
                            </span>

                            {/* Optional subtle status hint when no pet currently needs this supply */}
                            {!isBall && !isEmpty && eligibleCount === 0 && (
                              <span
                                style={{
                                  position: 'absolute',
                                  top: 3,
                                  left: 4,
                                  padding: '0 4px',
                                  borderRadius: 3,
                                  fontSize: 9.5,
                                  fontWeight: 900,
                                  background: 'rgba(42,18,5,0.82)',
                                  color: '#FDE68A',
                                  lineHeight: 1.35,
                                }}
                              >
                                全队满
                              </span>
                            )}

                            <ItemSpriteIcon
                              itemId={it.id}
                              size={40}
                              alt={it.name}
                              style={
                                isEmpty
                                  ? { filter: 'grayscale(0.95) opacity(0.7)' }
                                  : noEligible
                                    ? { filter: 'grayscale(0.65) opacity(0.84)' }
                                    : undefined
                              }
                            />

                            <div
                              style={{
                                fontSize: 13,
                                fontWeight: 900,
                                lineHeight: 1.1,
                                color: isEmpty ? '#3B3430' : '#2A1205',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {it.name}
                            </div>

                            <span
                              style={{
                                padding: '1px 6px',
                                borderRadius: 4,
                                background: isEmpty ? '#59524D' : '#2D1306',
                                border: `1px solid ${isEmpty ? '#877F79' : '#B87324'}`,
                                fontSize: 11.5,
                                fontWeight: 900,
                                lineHeight: 1.25,
                                color: isEmpty
                                  ? '#E5DFDA'
                                  : isBall
                                    ? (it.guaranteedCatch ? '#F0ABFC' : '#FFE878')
                                    : activeItemTab === 'status_pp'
                                      ? '#7DD3FC'
                                      : '#86EFAC',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {isEmpty ? '已用完' : effectText}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {totalItemPages > 1 && (
                    <button
                      type="button"
                      aria-label="下一页道具"
                      disabled={safeItemPage >= totalItemPages - 1}
                      onClick={() => { audio.playSfx('pageFlip'); clearDockFeedback(); setItemPage((p) => Math.min(totalItemPages - 1, p + 1)); }}
                      style={{
                        width: 24, height: 74, flexShrink: 0, borderRadius: 6,
                        background: safeItemPage < totalItemPages - 1 ? 'linear-gradient(180deg, #FFE474, #C8720C)' : '#2B2420',
                        border: '2px solid #1B0904', color: safeItemPage < totalItemPages - 1 ? '#2A0E04' : '#7A6E66',
                        fontSize: 15, fontWeight: 900, cursor: safeItemPage < totalItemPages - 1 ? 'pointer' : 'not-allowed',
                      }}
                    >
                      ›
                    </button>
                  )}
                </div>
              </div>
            )
          )}

          {/* Warm Honey-Parchment Narration Box */}
          {(dockMode === 'log' || (phase !== 'input' && phase !== 'force_switch')) && (
            <button type="button" className="parchment-box" onClick={() => (phaseRef.current === 'intro' ? skipIntro() : skipWaitRef.current?.())} style={{
              width: '100%', height: 78, padding: '10px 18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, textAlign: 'left',
            }}>
              <span style={{ fontSize: 15, fontWeight: 900, lineHeight: 1.5, color: '#2B1203' }}>{logText}</span>
              <span style={{ fontSize: 12, fontWeight: 800, color: '#7A4310', whiteSpace: 'nowrap', flexShrink: 0 }}>
                {phase === 'intro' ? '点击跳过 ▶' : phase === 'busy' ? '空格快进 ▶' : ''}
              </span>
            </button>
          )}
        </div>

        {/* Right Zone: Authentic 4 / 3 / 2 / 1 Staggered Honeycomb HEXAGON Buttons */}
        <div style={{ position: 'absolute', right: 4, bottom: 2, width: 204, height: 132, pointerEvents: 'auto' }}>
          {canUseItemsNow && (
            <div style={{ position: 'absolute', left: hexPos.items.left, top: hexPos.items.top }}>
              <div className={`hex-btn-wrap ${dockMode === 'items' ? 'active' : ''} ${phase !== 'input' ? 'disabled' : ''}`} style={{ animation: captureReady && dockMode !== 'items' && phase === 'input' ? 'pulseRing 0.9s ease-in-out infinite' : undefined }}>
                <button
                  type="button"
                  className="hex-btn"
                  disabled={phase !== 'input'}
                  onClick={() => {
                    audio.playSfx('click');
                    clearDockFeedback();
                    setPendingTargetItem(null);
                    setConfirmMasterBall(false);
                    setHoveredItemId(null);
                    setItemPage(0);
                    setDockMode((m) => {
                      const next = m === 'items' ? 'skills' : 'items';
                      if (next === 'items') {
                        setItemTab(canCatchNow ? 'ball' : 'heal');
                      }
                      return next;
                    });
                  }}
                >
                  {battlePotionImgFailed ? (
                    <ItemSpriteIcon itemId="potion_small" size={26} />
                  ) : (
                    <img
                      src={assetUrl(UI_ICONS.battlePotion)}
                      width={28}
                      height={28}
                      alt=""
                      draggable={false}
                      onError={() => setBattlePotionImgFailed(true)}
                      style={{
                        width: 28,
                        height: 28,
                        objectFit: 'contain',
                        flexShrink: 0,
                        filter: 'drop-shadow(0 0 4px rgba(88, 255, 118, 0.72)) drop-shadow(0 2px 2px rgba(0,0,0,0.55))',
                      }}
                    />
                  )}
                  <span className="stroke-text" style={{ fontSize: 12, color: '#FFE875', marginTop: -2 }}>道具</span>
                </button>
              </div>
            </div>
          )}
          <div style={{ position: 'absolute', left: hexPos.fight.left, top: hexPos.fight.top }}>
            <div className={`hex-btn-wrap ${dockMode === 'skills' && phase === 'input' ? 'active' : ''} ${phase !== 'input' ? 'disabled' : ''}`}>
              <button
                type="button"
                className="hex-btn"
                disabled={phase !== 'input'}
                onClick={() => {
                  audio.playSfx('click');
                  clearDockFeedback();
                  setPendingTargetItem(null);
                  setConfirmMasterBall(false);
                  setDockMode('skills');
                }}
              >
                <UiIcon name="challenge" size={26} />
                <span className="stroke-text" style={{ fontSize: 12, color: '#FFE875', marginTop: -2 }}>战斗</span>
              </button>
            </div>
          </div>
          {canSwitchNow && (
            <div style={{ position: 'absolute', left: hexPos.party.left, top: hexPos.party.top }}>
              <div className={`hex-btn-wrap ${dockMode === 'party' ? 'active' : ''} ${phase !== 'input' && phase !== 'force_switch' ? 'disabled' : ''}`}>
                <button
                  type="button"
                  className="hex-btn"
                  disabled={phase !== 'input' && phase !== 'force_switch'}
                  onClick={() => {
                    audio.playSfx('click');
                    clearDockFeedback();
                    setPendingTargetItem(null);
                    setConfirmMasterBall(false);
                    setDockMode((m) => (phase === 'force_switch' ? 'party' : m === 'party' ? 'skills' : 'party'));
                  }}
                >
                  <UiIcon name="party" size={26} />
                  <span className="stroke-text" style={{ fontSize: 12, color: '#FFE875', marginTop: -2 }}>精灵</span>
                </button>
              </div>
            </div>
          )}
          {showEscapeHex && (
            <div style={{ position: 'absolute', left: hexPos.escape.left, top: hexPos.escape.top }}>
              <div className={`hex-btn-wrap ${phase !== 'input' || !canEscapeNow ? 'disabled' : ''}`} title={canEscapeNow ? '逃离战斗' : '本场对决不可逃跑'}>
                <button type="button" className="hex-btn" disabled={phase !== 'input' || !canEscapeNow} onClick={() => void handleEscape()}>
                  <RunBootIcon size={26} />
                  <span className="stroke-text" style={{ fontSize: 12, color: '#FFE875', marginTop: -2 }}>逃跑</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ==================== COMIC-PANEL DIAGONAL SHUTTER WIPE INTRO (~420ms) ==================== */}
      {showShutter && phase === 'intro' && (
        <div
          className="sn-battle-shutter"
          data-testid="battle-shutter"
          style={{
            zIndex: 48,
            animationDuration: `${Math.round(420 / speedMult)}ms`,
          }}
        >
          {!shutterImgFailed && (
            <img
              src={assetUrl('./assets/ui/battle_shutter.jpg')}
              alt=""
              draggable={false}
              onError={() => setShutterImgFailed(true)}
              style={{
                position: 'absolute',
                inset: '-8% -12%',
                width: '124%',
                height: '116%',
                objectFit: 'cover',
                opacity: 0.78,
                pointerEvents: 'none',
                animation: `battleShutterWipe ${Math.round(420 / speedMult)}ms cubic-bezier(0.22,1,0.36,1) forwards`,
              }}
            />
          )}
        </div>
      )}

      {/* ==================== PHASE A: VS SPLIT CLASH BANNER ==================== */}
      {phase === 'intro' && introStage === 'vs' && (
        <div
          onClick={skipIntro} role="button" tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') skipIntro(); }}
          style={{ position: 'absolute', inset: 0, zIndex: 40, cursor: 'pointer', overflow: 'hidden', background: 'rgba(10,4,2,0.56)' }}
        >
          <div style={{
            position: 'absolute', left: 0, top: 126, width: 540, height: 230, paddingLeft: 42, gap: 18,
            background: 'linear-gradient(135deg,#52F3FF 0%,#11DDEF 48%,#078AB5 100%)',
            borderTop: '4px solid #1B0904', borderBottom: '4px solid #1B0904',
            clipPath: 'polygon(0 0,100% 0,84% 100%,0 100%)',
            animation: 'vsCyanIn 280ms cubic-bezier(0.22,1,0.36,1) forwards', display: 'flex', alignItems: 'center',
          }}>
            <img src={heroSpriteSrc} alt={playerName} draggable={false} style={{ height: 204, objectFit: 'contain', filter: 'drop-shadow(0 6px 0 rgba(10,32,48,0.45))' }} />
            <div>
              <div style={{ fontSize: 12, fontWeight: 900, color: '#06324A', letterSpacing: '0.06em' }}>训练师出战</div>
              <div style={{ fontSize: 28, fontWeight: 900, color: '#FFF', WebkitTextStroke: '3.5px #072940', paintOrder: 'stroke fill' }}>{playerName}</div>
              <div style={{ fontSize: 13, fontWeight: 900, color: '#FFF6B8', textShadow: '0 2px 0 #072940' }}>首发 · {spriteLabel(activePlayer)} Lv.{activePlayer.level}</div>
            </div>
          </div>
          <div style={{
            position: 'absolute', right: 0, top: 196, width: 540, height: 230, paddingRight: 42, gap: 18,
            background: 'linear-gradient(135deg,#FF7F2A 0%,#E84109 52%,#991704 100%)',
            borderTop: '4px solid #1B0904', borderBottom: '4px solid #1B0904',
            clipPath: 'polygon(16% 0,100% 0,100% 100%,0 100%)',
            animation: 'vsOrangeIn 280ms cubic-bezier(0.22,1,0.36,1) forwards', display: 'flex', alignItems: 'center', justifyContent: 'flex-end',
          }}>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 12, fontWeight: 900, color: '#FFE499', letterSpacing: '0.08em' }}>
                {resolvedMode === 'gym' ? '道馆挑战' : (resolvedMode === 'boss' || resolvedMode === 'legend') ? '传说对决' : resolvedMode === 'wild' ? '野生遭遇' : '竞技对决'}
              </div>
              <div style={{ fontSize: 26, fontWeight: 900, color: '#FFF', WebkitTextStroke: '3.5px #420B02', paintOrder: 'stroke fill' }}>
                {config.enemyTrainerName ?? spriteLabel(activeEnemy)}
              </div>
              <div style={{ fontSize: 13, fontWeight: 900, color: '#FFF2A8', textShadow: '0 2px 0 #420B02' }}>{spriteLabel(activeEnemy)} Lv.{activeEnemy.level}</div>
            </div>
            <img src={enemyPortraitSrc} alt={config.enemyTrainerName ?? spriteLabel(activeEnemy)} draggable={false} style={{
              height: 204, maxWidth: 190, objectFit: 'contain', transform: config.enemyNpcKey ? undefined : 'scaleX(-1)',
              filter: 'drop-shadow(0 6px 0 rgba(56,10,2,0.5))',
            }} />
          </div>
          <div style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%,-50%)', zIndex: 42 }}>
            <svg width="210" height="180" viewBox="0 0 210 180" aria-hidden="true" style={{ animation: 'vsBoltPop 320ms cubic-bezier(0.34,1.56,0.64,1) forwards' }}>
              <defs>
                <linearGradient id="vsGoldGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FFFDE0" />
                  <stop offset="46%" stopColor="#FFE14D" />
                  <stop offset="100%" stopColor="#E66408" />
                </linearGradient>
              </defs>
              <polygon points="128,4 74,78 112,80 68,176 144,92 106,88" fill="#FFE85E" stroke="#1B0904" strokeWidth="5" strokeLinejoin="round" />
              <text x="105" y="120" textAnchor="middle" fontSize="82" fontWeight="900" fontStyle="italic" fill="url(#vsGoldGrad)" stroke="#1B0904" strokeWidth="12" paintOrder="stroke fill" strokeLinejoin="round">VS</text>
            </svg>
          </div>
        </div>
      )}

      {/* ==================== POST-BATTLE SUMMARY: VICTORY EXP / CAPTURE SPOTLIGHT / DEFEAT TACTICS ==================== */}
      {phase === 'result' && resultStep === 'summary' && outcome && (
        <div
          data-testid={`battle-result-${outcome}`}
          style={{
            position: 'absolute',
            top: 76,
            left: 0,
            right: 0,
            bottom: 92,
            zIndex: 55,
            background: 'rgba(0, 0, 0, 0.56)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {/* Two authentic full-width 1px gold frame rules */}
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: 1,
              background: 'linear-gradient(90deg, rgba(255,211,79,0.18) 0%, #FFD34F 22%, #FFF5BE 50%, #FFD34F 78%, rgba(255,211,79,0.18) 100%)',
              pointerEvents: 'none',
            }}
          />
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              bottom: 0,
              left: 0,
              right: 0,
              height: 1,
              background: 'linear-gradient(90deg, rgba(255,211,79,0.18) 0%, #FFD34F 22%, #FFF5BE 50%, #FFD34F 78%, rgba(255,211,79,0.18) 100%)',
              pointerEvents: 'none',
            }}
          />

          {outcome === 'lose' ? (() => {
            const counterTypes = getBestCounterTypes(eSpecies.types);
            const topCounters = counterTypes.slice(0, 3);
            const primaryCounter = topCounters[0];
            const bestMult = primaryCounter ? getTypeEffectiveness(primaryCounter, eSpecies.types).mult : 2;
            const rec = pickRecommendedCounter(eSpecies.types, counterTypes, playerTeam, storage);
            return (
              <div
                className="flash-modal-box flash-modal-box--crimson"
                role="dialog"
                aria-modal="true"
                aria-label="战术分析"
                data-testid="defeat-tactics-modal"
                style={{
                  width: 556,
                  height: 'auto',
                  marginTop: 14,
                  padding: '20px 20px 12px',
                  animation: 'modalPop 240ms cubic-bezier(0.34,1.56,0.64,1)',
                }}
              >
                <div className="flash-modal-clip" aria-hidden="true">
                  <div className="flash-modal-sheen" />
                </div>

                {/* Flame-gold breaking-out title */}
                <div style={{ position: 'absolute', top: -22, left: '50%', transform: 'translateX(-50%)', zIndex: 5 }}>
                  <div className="flash-breaking-title" style={{ color: '#FFE875', fontSize: 27 }}>
                    <span>战术分析</span>
                  </div>
                </div>

                <div style={{ position: 'relative', zIndex: 2, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {/* Type Counter Equation Pill: [推荐系] (克) → [敌方系] */}
                  <div
                    data-testid="tactics-equation"
                    style={{
                      alignSelf: 'center',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 7,
                      padding: '4px 16px',
                      borderRadius: 999,
                      background: 'linear-gradient(180deg, #2D0D04 0%, #190602 100%)',
                      border: '1.8px solid #E6931B',
                      boxShadow: 'inset 0 1px 0 rgba(255,232,140,0.28), 0 2px 0 #1B0904',
                      flexWrap: 'wrap',
                      justifyContent: 'center',
                    }}
                  >
                    {topCounters.length > 0 ? topCounters.map((ct) => {
                      const m = getTypeEffectiveness(ct, eSpecies.types).mult;
                      return (
                        <span key={ct} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          <ElementBadge type={ct} size={22} />
                          <span style={{ fontSize: 13, fontWeight: 900, color: '#FFE885' }}>
                            {TYPE_META[ct].short}系{m >= 4 ? '(4×)' : ''}
                          </span>
                        </span>
                      );
                    }) : (
                      <span style={{ fontSize: 13, fontWeight: 900, color: '#FFE885' }}>高威力克制</span>
                    )}
                    <span style={{
                      padding: '1px 7px', borderRadius: 4, fontSize: 12, fontWeight: 900,
                      background: 'linear-gradient(180deg, #FF6A1A, #C92606)', color: '#FFFDF5',
                      border: '1.5px solid #FFE875',
                    }}>
                      (克) →
                    </span>
                    {eSpecies.types.map((et) => (
                      <span key={et} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <ElementBadge type={et} size={22} />
                        <span style={{ fontSize: 13, fontWeight: 900, color: '#FCA5A5' }}>{TYPE_META[et].short}系</span>
                      </span>
                    ))}
                  </div>

                  {/* 3-Column Matchup: Counter Pet  >> 克 >>  Enemy Ace */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)', gap: 12, alignItems: 'center' }}>
                    {/* Left: Recommended Counter Pet (owned or wild, ZERO paywall!) */}
                    <div style={{
                      padding: '10px 10px 8px',
                      borderRadius: 8,
                      background: 'linear-gradient(180deg, rgba(64,26,10,0.92) 0%, rgba(30,10,4,0.96) 100%)',
                      border: '2px solid #F5B025',
                      boxShadow: 'inset 0 1px 0 rgba(255,232,140,0.26)',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 4,
                      minWidth: 0,
                      textAlign: 'center',
                    }}>
                      <span style={{
                        padding: '1px 9px', borderRadius: 999, fontSize: 11.5, fontWeight: 900,
                        background: rec?.source === 'party' ? '#166534' : rec?.source === 'storage' ? '#1D4ED8' : '#9A3412',
                        color: '#FFFDF2', border: '1px solid #FFE875',
                      }}>
                        {rec?.source === 'party' ? '队伍已有克星' : rec?.source === 'storage' ? '仓库已有克星' : '推荐收服克星'}
                      </span>
                      {rec && (
                        <>
                          <img
                            src={assetUrl(getSpriteAssetPath(rec.displaySpeciesId, rec.isShiny))}
                            alt={rec.name}
                            draggable={false}
                            style={{
                              width: 78, height: 78, objectFit: 'contain',
                              filter: [getSpriteShinyFilter(rec.displaySpeciesId, rec.isShiny), 'drop-shadow(0 4px 5px rgba(0,0,0,0.6))'].filter(Boolean).join(' '),
                            }}
                          />
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5, justifyContent: 'center', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: 15, fontWeight: 900, color: '#FFE885' }}>{rec.name}</span>
                            {rec.level !== undefined && (
                              <span className="tabular" style={{ fontSize: 13, fontWeight: 900, color: '#46B4FF' }}>Lv.{rec.level}</span>
                            )}
                          </div>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            {rec.types.map((t) => <ElementBadge key={t} type={t} size={19} />)}
                            {rec.crownGrade !== undefined && <CrownStrip quality={rec.crownGrade} isShiny={rec.isShiny} size={12} showEmpty={false} />}
                          </div>
                          <div style={{ fontSize: 12, fontWeight: 700, lineHeight: 1.32, color: '#F5DFBA' }}>
                            {rec.tip}
                          </div>
                        </>
                      )}
                    </div>

                    {/* Center: Glowing Amber >> 克 >> Emblem */}
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                      <div style={{
                        padding: '6px 12px',
                        borderRadius: 999,
                        background: 'radial-gradient(circle, rgba(255,196,46,0.34) 0%, rgba(168,48,6,0.12) 72%, transparent 100%)',
                        fontSize: 22,
                        fontWeight: 900,
                        fontStyle: 'italic',
                        color: '#FFE65E',
                        WebkitTextStroke: '3.2px #4A1002',
                        paintOrder: 'stroke fill',
                        filter: 'drop-shadow(0 0 10px rgba(255,168,28,0.88))',
                        whiteSpace: 'nowrap',
                      }}>
                        &raquo; 克 &raquo;
                      </div>
                      <span className="tabular" style={{
                        padding: '1px 8px', borderRadius: 4, fontSize: 12, fontWeight: 900,
                        background: '#C92606', color: '#FFFDF5', border: '1.5px solid #FFE875',
                      }}>
                        {bestMult}× 伤害
                      </span>
                    </div>

                    {/* Right: Enemy Ace */}
                    <div style={{
                      padding: '10px 10px 8px',
                      borderRadius: 8,
                      background: 'linear-gradient(180deg, rgba(48,18,22,0.92) 0%, rgba(24,8,10,0.96) 100%)',
                      border: '2px solid #DC5B4A',
                      boxShadow: 'inset 0 1px 0 rgba(255,186,174,0.2)',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 4,
                      minWidth: 0,
                      textAlign: 'center',
                    }}>
                      <span style={{
                        padding: '1px 9px', borderRadius: 999, fontSize: 11.5, fontWeight: 900,
                        background: '#7F1D1D', color: '#FEE2E2', border: '1px solid #FCA5A5',
                      }}>
                        对手主力
                      </span>
                      <img
                        src={assetUrl(getSpriteAssetPath(eDisplayId, activeEnemy.isShiny))}
                        alt={spriteLabel(activeEnemy)}
                        draggable={false}
                        style={{
                          width: 78, height: 78, objectFit: 'contain',
                          transform: 'scaleX(-1)',
                          filter: [getSpriteShinyFilter(eDisplayId, activeEnemy.isShiny), 'drop-shadow(0 4px 5px rgba(0,0,0,0.6))'].filter(Boolean).join(' '),
                        }}
                      />
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, justifyContent: 'center', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 15, fontWeight: 900, color: '#FFF4E6' }}>{spriteLabel(activeEnemy)}</span>
                        <span className="tabular" style={{ fontSize: 13, fontWeight: 900, color: '#FDBA74' }}>Lv.{activeEnemy.level}</span>
                      </div>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        {eSpecies.types.map((t) => <ElementBadge key={t} type={t} size={19} />)}
                      </div>
                      <StarRow metal={eSpecies.starTier.metal} stars={eSpecies.starTier.stars} />
                    </div>
                  </div>

                  {/* Bottom Kid-Friendly Tip + CTA */}
                  <div style={{
                    padding: '6px 12px',
                    borderRadius: 6,
                    background: 'rgba(28, 9, 3, 0.85)',
                    border: '1px solid #9A551C',
                    textAlign: 'center',
                    fontSize: 13,
                    fontWeight: 800,
                    color: '#FFF2CC',
                    lineHeight: 1.38,
                  }}>
                    使用克制属性技能（带橙红「强」标）更容易获胜！本次不会扣除珍珠，全队将免费恢复满血。
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'center' }}>
                    <button
                      type="button"
                      className="sn-btn-slant"
                      onClick={() => commitFinish()}
                      style={{ padding: '7px 28px', minHeight: 34, fontSize: 15 }}
                    >
                      回去治疗恢复
                    </button>
                  </div>
                </div>
              </div>
            );
          })() : outcome === 'caught' && caughtSprite && captureView === 'spotlight' ? (() => {
            const capSp = getSpecies(caughtSprite.speciesId);
            const ballDef = ITEMS[lastThrownBallId] ?? ITEMS.ball_normal;
            const isNewDex = caughtSpecies
              ? !caughtSpecies.includes(caughtSprite.speciesId)
              : !party.some((p) => p.speciesId === caughtSprite.speciesId);
            const sentToStorage = playerTeam.length >= MAX_PARTY_SIZE;
            const natDelta = formatNatureDelta(caughtSprite.nature);
            return (
              <div
                className="flash-modal-box flash-modal-box--crimson"
                role="dialog"
                aria-modal="true"
                aria-label="收服成功"
                data-testid="capture-success-card"
                data-thrown-ball={lastThrownBallId}
                style={{
                  width: 560,
                  height: 'auto',
                  marginTop: 14,
                  padding: '20px 20px 12px',
                  animation: 'modalPop 240ms cubic-bezier(0.34,1.56,0.64,1)',
                }}
              >
                <div className="flash-modal-clip" aria-hidden="true">
                  <div className="flash-modal-sheen" />
                </div>

                {/* Breaking-out title with ACTUAL thrown ball */}
                <div style={{ position: 'absolute', top: -24, left: '50%', transform: 'translateX(-50%)', zIndex: 5 }}>
                  <div className="flash-breaking-title" style={{ fontSize: 26 }}>
                    <ItemSpriteIcon itemId={lastThrownBallId} size={30} glow alt={ballDef?.name ?? '精灵球'} />
                    <span>收服成功！</span>
                  </div>
                </div>

                <div style={{ position: 'relative', zIndex: 2, display: 'flex', flexDirection: 'column', gap: 9 }}>
                  {/* Hero 70% Spotlight on Newly Captured Pet */}
                  <div style={{
                    position: 'relative',
                    minHeight: 196,
                    padding: '10px 14px',
                    borderRadius: 10,
                    background: caughtSprite.isShiny
                      ? 'radial-gradient(ellipse at 50% 46%, rgba(255,232,120,0.44) 0%, rgba(168,85,247,0.22) 48%, rgba(28,8,2,0.88) 82%)'
                      : 'radial-gradient(ellipse at 50% 46%, rgba(255,214,102,0.36) 0%, rgba(154,68,14,0.22) 52%, rgba(28,8,2,0.86) 84%)',
                    border: '2px solid #D98A1C',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 4,
                  }}>
                    {/* Top-left: Actual Thrown Ball Badge */}
                    <div
                      data-testid="capture-thrown-ball-badge"
                      style={{
                        position: 'absolute',
                        left: 10,
                        top: 10,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: 2,
                        padding: '5px 8px',
                        borderRadius: 8,
                        background: 'rgba(28, 9, 3, 0.86)',
                        border: '1.5px solid #E6931B',
                      }}
                    >
                      <ItemSpriteIcon itemId={lastThrownBallId} size={46} glow alt={ballDef?.name ?? '精灵球'} />
                      <span style={{ fontSize: 11.5, fontWeight: 900, color: '#FFE885', whiteSpace: 'nowrap' }}>
                        {ballDef?.name ?? '精灵球'}
                      </span>
                    </div>

                    {/* Top-right: NEW! Dex Stamp + Shiny tag */}
                    <div style={{ position: 'absolute', right: 12, top: 10, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 5 }}>
                      {isNewDex && (
                        <span
                          data-testid="capture-new-badge"
                          style={{
                            padding: '2px 10px',
                            borderRadius: 6,
                            background: 'linear-gradient(180deg, #FFF57A 0%, #FF8A00 100%)',
                            border: '2px solid #1B0904',
                            boxShadow: '0 2px 0 #1B0904',
                            fontSize: 13,
                            fontWeight: 900,
                            fontStyle: 'italic',
                            color: '#6E0C02',
                            animation: 'newPulse 1.5s ease-in-out infinite',
                          }}
                        >
                          NEW! 图鉴收录
                        </span>
                      )}
                      {caughtSprite.isShiny && (
                        <span style={{
                          padding: '2px 9px', borderRadius: 5, fontSize: 12, fontWeight: 900,
                          background: 'linear-gradient(90deg, #FF5EC4, #4CE8FF, #FFE14D)',
                          color: '#1B0904', border: '1.5px solid #1B0904',
                        }}>
                          五品异色稀有!
                        </span>
                      )}
                    </div>

                    {/* Large Spotlight Sprite */}
                    <img
                      src={assetUrl(getSpriteAssetPath(caughtSprite.speciesId, caughtSprite.isShiny))}
                      alt={spriteLabel(caughtSprite)}
                      draggable={false}
                      style={{
                        width: 146,
                        height: 146,
                        objectFit: 'contain',
                        animation: 'gentleFloat 2.1s ease-in-out infinite',
                        filter: [
                          getSpriteShinyFilter(caughtSprite.speciesId, caughtSprite.isShiny),
                          'drop-shadow(0 8px 10px rgba(0,0,0,0.62))',
                        ].filter(Boolean).join(' '),
                      }}
                    />

                    {/* Name + Gender + Lv + Crowns */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                      <span className="stroke-text" style={{ fontSize: 21, fontWeight: 900, color: '#FFF4BE' }}>
                        {spriteLabel(caughtSprite)}
                      </span>
                      <span className="stroke-text" style={{ fontSize: 17, fontWeight: 900, color: caughtSprite.gender === 'M' ? '#4CE3FF' : '#FF78A8' }}>
                        {caughtSprite.gender === 'M' ? '♂' : '♀'}
                      </span>
                      <span className="stroke-text tabular" style={{ fontSize: 17, fontWeight: 900, color: '#46B4FF' }}>
                        Lv.{caughtSprite.level}
                      </span>
                      <CrownStrip quality={caughtSprite.crownGrade} isShiny={caughtSprite.isShiny} size={18} />
                    </div>
                  </div>

                  {/* Appraisal Chips: Type + Sky-blue 性格 pill + Destination badge */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {capSp.types.map((t) => (
                      <span key={t} style={{
                        display: 'inline-flex', alignItems: 'center', gap: 4,
                        padding: '2px 9px 2px 4px', borderRadius: 6,
                        background: '#250D04', border: '1.5px solid #B56924',
                        fontSize: 13, fontWeight: 900, color: '#FFF4D8',
                      }}>
                        <ElementBadge type={t} size={20} />
                        {TYPE_META[t].fullName}
                      </span>
                    ))}
                    <span
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: 5,
                        padding: '3px 11px', borderRadius: 6,
                        background: 'linear-gradient(180deg, #6FD4FF 0%, #2B9BE8 56%, #1462AD 100%)',
                        border: '1.8px solid #1B0904',
                        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.55)',
                        fontSize: 13, fontWeight: 900, color: '#FFFFFF',
                        WebkitTextStroke: '1.6px #07284A', paintOrder: 'stroke fill',
                      }}
                    >
                      性格 {caughtSprite.nature}（{natDelta}）
                    </span>
                    <span style={{
                      padding: '3px 11px', borderRadius: 6,
                      background: sentToStorage ? '#1E3A5F' : '#14532D',
                      border: `1.5px solid ${sentToStorage ? '#7DD3FC' : '#86EFAC'}`,
                      fontSize: 13, fontWeight: 900, color: '#FFFDF5',
                    }}>
                      {sentToStorage
                        ? `已送入随身仓库${storageCount !== undefined ? `（第 ${storageCount + 1} 只）` : ''}`
                        : '已加入出战队伍'}
                    </span>
                  </div>

                  {/* Bottom Inline Rewards + Toggle EXP + CTA (zero overlapping floating loot toast!) */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 2, paddingTop: 6, borderTop: '1px solid rgba(230,147,27,0.42)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      {earnedPearls > 0 && (
                        <span className="flash-currency-pill" style={{ fontSize: 13 }}>
                          <PearlDot size={15} />+{earnedPearls} 珍珠
                        </span>
                      )}
                      {earnedStamps > 0 && (
                        <span className="flash-currency-pill" style={{ fontSize: 13 }}>
                          <StampBadge size={15} />+{earnedStamps} 邮票
                        </span>
                      )}
                      {earnedItems.map((ri) => (
                        <span key={ri.itemId} className="flash-currency-pill" style={{ fontSize: 12, gap: 4 }}>
                          <ItemSpriteIcon itemId={ri.itemId} size={18} />
                          {ITEMS[ri.itemId]?.name ?? ri.itemId} ×{ri.count}
                        </span>
                      ))}
                    </div>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                      {mergedGains.length > 0 && (
                        <button
                          type="button"
                          className="sn-btn-slant sn-btn-slant--bronze"
                          onClick={() => { audio.playSfx('pageFlip'); setCaptureView('exp'); }}
                          style={{ padding: '5px 14px', minHeight: 32, fontSize: 13 }}
                        >
                          查看经验成长
                        </button>
                      )}
                      <button
                        type="button"
                        className="sn-btn-slant"
                        onClick={advanceFromSummary}
                        style={{ padding: '6px 20px', minHeight: 32, fontSize: 14 }}
                      >
                        {skillQueue.length > 0 ? '领悟新技能 ▶' : evoQueue.length > 0 ? '见证进化！ ▶' : '继续冒险'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })() : (() => {
            // Rebuilt Authentic Victory EXP Card (476×344 native proportion family, scaled crisply for 960×560)
            const livePet = selectedGain
              ? (playerTeam.find((m) => m.uid === selectedGain.uid) ?? activePlayer)
              : activePlayer;
            const liveStats = calcStats(livePet, costumeBonus);
            const g = selectedGain?.gain ?? null;
            const lvBefore = g ? g.fromLevel : livePet.level;
            const lvAfter = g ? g.toLevel : livePet.level;
            const lvDelta = lvAfter - lvBefore;
            const needExp = expForLevel(livePet.level);
            const isMaxLv = livePet.level >= MAX_LEVEL;
            const expCur = isMaxLv ? 1 : livePet.exp;
            const expNext = isMaxLv ? 1 : Math.max(1, needExp);
            const expPct = isMaxLv ? 100 : Math.max(0, Math.min(100, (expCur / expNext) * 100));
            const petExpGained = selectedGain?.expGained ?? earnedExpTotal;
            const petHasNewSkill = selectedGain
              ? (skillQueue.some((s) => s.uid === selectedGain.uid) || (g?.newlyLearnedSkillIds.length ?? 0) > 0)
              : false;
            const displayCp = calcPetCp(livePet, costumeBonus);
            const spriteSrc = assetUrl(getSpriteAssetPath(selectedGain?.displaySpeciesId ?? pDisplayId, selectedGain?.isShiny ?? livePet.isShiny));
            const spriteFilter = getSpriteShinyFilter(selectedGain?.displaySpeciesId ?? pDisplayId, selectedGain?.isShiny ?? livePet.isShiny);

            return (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                <div
                  className="flash-modal-box flash-modal-box--crimson"
                  role="dialog"
                  aria-modal="true"
                  aria-label="战斗胜利"
                  data-testid="battle-victory-card"
                  style={{
                    width: 564,
                    height: 'auto',
                    padding: '10px 16px 10px',
                    animation: 'modalPop 240ms cubic-bezier(0.34,1.56,0.64,1)',
                  }}
                >
                  <div className="flash-modal-clip" aria-hidden="true">
                    <div className="flash-modal-sheen" />
                  </div>

                  <div style={{ position: 'relative', zIndex: 2, display: 'flex', flexDirection: 'column', gap: 7 }}>
                    {/* Single-row pet switcher strip when > 1 pet gained EXP (STRICTLY 1 row, NEVER wraps 5+1!) */}
                    {mergedGains.length > 1 && (
                      <div
                        data-testid="victory-pet-switcher"
                        style={{
                          display: 'grid',
                          gridTemplateColumns: `repeat(${mergedGains.length}, minmax(0, 1fr))`,
                          gap: 4,
                          width: '100%',
                        }}
                      >
                        {mergedGains.map((item) => {
                          const isSel = selectedGain?.uid === item.uid;
                          const didUp = item.gain !== null;
                          return (
                            <button
                              key={item.uid}
                              type="button"
                              onClick={() => { audio.playSfx('click'); setSelectedGainUid(item.uid); }}
                              style={{
                                minWidth: 0,
                                height: 28,
                                padding: '0 4px',
                                borderRadius: 5,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 3,
                                cursor: 'pointer',
                                overflow: 'hidden',
                                background: isSel
                                  ? 'linear-gradient(180deg, #FFE878 0%, #F9B212 52%, #C86A08 100%)'
                                  : 'linear-gradient(180deg, #4B220E 0%, #261006 100%)',
                                border: `1.5px solid ${isSel ? '#FFF4BE' : didUp ? '#4ADE80' : '#8A4B14'}`,
                                color: isSel ? '#2A0E04' : '#F8E3BD',
                                fontSize: 12,
                                fontWeight: 900,
                                whiteSpace: 'nowrap',
                              }}
                              title={`${item.name} +${item.expGained} EXP${didUp ? ` (升至 Lv.${item.gain!.toLevel}!)` : ''}`}
                            >
                              <img
                                src={assetUrl(getSpriteAssetPath(item.displaySpeciesId, item.isShiny))}
                                alt=""
                                draggable={false}
                                style={{ width: 20, height: 20, objectFit: 'contain', flexShrink: 0 }}
                              />
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{item.name}</span>
                              {didUp && (
                                <span style={{
                                  fontSize: 9.5, fontWeight: 900, color: isSel ? '#14532D' : '#6CFF72', flexShrink: 0,
                                }}>
                                  ▲
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Main 2-Column EXP & 7-Stat Layout (Left ~50% | Right ~46%) */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.04fr) minmax(0, 0.96fr)', gap: 14, alignItems: 'center' }}>
                      {/* Left Half: Pet Sprite + New-Skill Ribbon + Bonus Badges + Electric-Blue EXP + Real Progress Bar */}
                      <div style={{
                        position: 'relative',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '6px 10px 8px',
                        borderRadius: 8,
                        background: 'radial-gradient(ellipse at 50% 42%, rgba(255,212,110,0.22) 0%, rgba(28,8,2,0.55) 76%)',
                        border: '1.5px solid rgba(230,147,27,0.45)',
                        minHeight: 222,
                        gap: 4,
                      }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', justifyContent: 'center' }}>
                          <span className="stroke-text" style={{ fontSize: 16, fontWeight: 900, color: '#FFE885' }}>
                            {selectedGain?.name ?? spriteLabel(livePet)}
                          </span>
                          <CrownStrip quality={livePet.crownGrade} isShiny={livePet.isShiny} size={13} showEmpty={false} />
                        </div>

                        <div style={{ position: 'relative', width: 132, height: 112, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <img
                            src={spriteSrc}
                            alt={selectedGain?.name ?? spriteLabel(livePet)}
                            draggable={false}
                            style={{
                              maxWidth: 116,
                              maxHeight: 112,
                              objectFit: 'contain',
                              animation: lvDelta > 0 ? 'gentleFloat 0.9s ease-in-out infinite' : undefined,
                              filter: [spriteFilter, 'drop-shadow(0 5px 6px rgba(0,0,0,0.62))'].filter(Boolean).join(' '),
                            }}
                          />
                          {petHasNewSkill && (
                            <div
                              className="sn-new-skill-ribbon"
                              style={{
                                position: 'absolute',
                                left: '50%',
                                bottom: 6,
                                transform: 'translateX(-50%)',
                                fontSize: 14,
                                padding: '4px 18px',
                                minWidth: 184,
                              }}
                            >
                              精灵学会新技能
                            </div>
                          )}
                        </div>

                        {/* Optional EXP Bonus Badges (Gym 4-star +12% & VIP Gold Crown +10%) */}
                        {(gymBadgeCount > 0 || honorVipLevel > 0) && (
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                            {gymBadgeCount > 0 && (
                              <span style={{
                                display: 'inline-flex', alignItems: 'center', gap: 3,
                                padding: '1px 7px', borderRadius: 999,
                                background: 'linear-gradient(180deg, #92400E, #451A03)',
                                border: '1.2px solid #FDE047', fontSize: 11, fontWeight: 900, color: '#FEF08A',
                              }}>
                                <svg width="11" height="11" viewBox="0 0 20 20" aria-hidden="true">
                                  <polygon points="10,1 12.6,7 19,7.6 14.2,12 15.6,18.4 10,15 4.4,18.4 5.8,12 1,7.6 7.4,7" fill="#FFD34F" stroke="#1B0904" strokeWidth="1.5" />
                                </svg>
                                徽章 +12%
                              </span>
                            )}
                            {honorVipLevel > 0 && (
                              <span style={{
                                display: 'inline-flex', alignItems: 'center', gap: 3,
                                padding: '1px 7px', borderRadius: 999,
                                background: 'linear-gradient(180deg, #B45309, #78350F)',
                                border: '1.2px solid #FFF299', fontSize: 11, fontWeight: 900, color: '#FFFBE0',
                              }}>
                                <svg width="12" height="10" viewBox="0 0 22 18" aria-hidden="true">
                                  <path d="M2 15L1 5L6.5 9.5L11 2.5L15.5 9.5L21 5L20 15H2Z" fill="#FFD34F" stroke="#1B0904" strokeWidth="1.6" />
                                </svg>
                                VIP +10%
                              </span>
                            )}
                          </div>
                        )}

                        {/* Electric-Blue Bold EXP +XXXX */}
                        <div
                          className="tabular"
                          style={{
                            fontSize: 19,
                            fontWeight: 900,
                            fontStyle: 'italic',
                            lineHeight: 1.1,
                            color: '#52EAFF',
                            WebkitTextStroke: '2.8px #052248',
                            paintOrder: 'stroke fill',
                            filter: 'drop-shadow(0 0 6px rgba(56, 216, 255, 0.7))',
                          }}
                        >
                          EXP +{petExpGained}
                        </div>

                        {/* REAL Glowing Electric-Blue 升级所需经验 Progress Bar */}
                        <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 3 }}>
                          <div className="tabular" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, fontWeight: 900, color: '#D6F6FF' }}>
                            <span>升级所需经验</span>
                            <span>{isMaxLv ? 'MAX' : `${expCur}/${expNext}`}</span>
                          </div>
                          <div
                            data-testid="victory-exp-bar"
                            role="progressbar"
                            aria-label="升级所需经验"
                            aria-valuenow={Math.round(expPct)}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            style={{
                              width: '100%',
                              height: 12,
                              borderRadius: 999,
                              background: '#08172B',
                              border: '1.8px solid #5CE1FF',
                              boxShadow: 'inset 0 2px 4px rgba(0,0,0,0.72), 0 0 8px rgba(42,196,255,0.42)',
                              overflow: 'hidden',
                            }}
                          >
                            <div
                              style={{
                                width: `${expPct.toFixed(1)}%`,
                                height: '100%',
                                borderRadius: 999,
                                background: 'linear-gradient(180deg, #A8F8FF 0%, #24B4FF 48%, #0C63D4 100%)',
                                boxShadow: '0 0 10px rgba(72, 224, 255, 0.92)',
                                transition: 'width 460ms cubic-bezier(0.22,1,0.36,1)',
                              }}
                            />
                          </div>
                        </div>
                      </div>

                      {/* Right Half: 7 Authentic GoldStatRow Rows (STRICTLY ZERO dead gray dashes!) */}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                        <GoldStatRow
                          label="等级"
                          value={lvAfter}
                          isLevel
                          delta={lvDelta > 0 ? lvDelta : undefined}
                        />
                        {STAT_ROWS.map((k) => {
                          const before = g ? g.before[k] : liveStats[k];
                          const after = g ? g.after[k] : liveStats[k];
                          const diff = after - before;
                          return (
                            <GoldStatRow
                              key={k}
                              label={STAT_LABELS[k]}
                              value={after}
                              delta={diff > 0 ? diff : undefined}
                            />
                          );
                        })}
                      </div>
                    </div>

                    {/* Card Bottom Bar: Rewards + Gym/Legend Rank + Slanted CTA */}
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      paddingTop: 6,
                      borderTop: '1px solid rgba(230,147,27,0.42)',
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', minWidth: 0 }}>
                        {earnedPearls > 0 && (
                          <span className="flash-currency-pill" style={{ fontSize: 13 }}>
                            <PearlDot size={15} />+{earnedPearls} 珍珠
                          </span>
                        )}
                        {earnedStamps > 0 && (
                          <span className="flash-currency-pill" style={{ fontSize: 13 }}>
                            <StampBadge size={15} />+{earnedStamps} 邮票
                          </span>
                        )}
                        {earnedItems.map((ri) => (
                          <span key={ri.itemId} className="flash-currency-pill" style={{ fontSize: 12, gap: 4 }}>
                            <ItemSpriteIcon itemId={ri.itemId} size={18} />
                            {ITEMS[ri.itemId]?.name ?? ri.itemId} ×{ri.count}
                          </span>
                        ))}
                        {resultGymRank && (
                          <span
                            data-testid="gym-rank-badge"
                            style={{
                              padding: '2px 9px',
                              borderRadius: 5,
                              background: resultGymRank === '3A'
                                ? 'linear-gradient(180deg, #FFF078, #E07B06)'
                                : resultGymRank === '2A'
                                  ? 'linear-gradient(180deg, #E2E8F0, #64748B)'
                                  : 'linear-gradient(180deg, #F59E0B, #92400E)',
                              border: '1.8px solid #1B0904',
                              fontSize: 12,
                              fontWeight: 900,
                              color: '#1B0904',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            道馆评级 {resultGymRank}（{turnCount}回合）
                          </span>
                        )}
                        {resultLegendRank && (
                          <span
                            data-testid="legend-rank-badge"
                            style={{
                              padding: '2px 9px',
                              borderRadius: 5,
                              background: resultLegendRank === 'S'
                                ? 'linear-gradient(180deg, #FFE45E, #DC2626)'
                                : 'linear-gradient(180deg, #7DD3FC, #1D4ED8)',
                              border: '1.8px solid #1B0904',
                              fontSize: 12,
                              fontWeight: 900,
                              color: '#FFFFFF',
                              WebkitTextStroke: '1.5px #1B0904',
                              paintOrder: 'stroke fill',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            传说评级 {resultLegendRank}
                          </span>
                        )}
                      </div>

                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        {outcome === 'caught' && caughtSprite && (
                          <button
                            type="button"
                            className="sn-btn-slant sn-btn-slant--bronze"
                            onClick={() => { audio.playSfx('pageFlip'); setCaptureView('spotlight'); }}
                            style={{ padding: '5px 12px', minHeight: 30, fontSize: 13 }}
                          >
                            ◀ 返回收服
                          </button>
                        )}
                        <button
                          type="button"
                          className="sn-btn-slant"
                          onClick={advanceFromSummary}
                          style={{ padding: '6px 20px', minHeight: 32, fontSize: 14 }}
                        >
                          {skillQueue.length > 0 ? '领悟新技能 ▶' : evoQueue.length > 0 ? '见证进化！ ▶' : '继续冒险'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Fiery Gold 战斗力 Stamp Banner (cleanly tucked right below the card with zero overlap!) */}
                <div
                  className="sn-flame-cp-banner"
                  data-testid="victory-cp-banner"
                  style={{ fontSize: 17, padding: '2px 28px 3px' }}
                >
                  战斗力: {displayCp.toLocaleString()}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* ==================== NEW SKILL 4-SLOT REPLACEMENT MODAL (P0 Grid Blowout FIXED!) ==================== */}
      {phase === 'result' && resultStep === 'skills' && skillQueue[0] && (() => {
        const prompt = skillQueue[0];
        const sp = playerTeam.find((m) => m.uid === prompt.uid);
        const newSk = getSkill(prompt.newSkillId);
        const nm = TYPE_META[newSk.type];
        if (!sp) return null;
        return (
          <div className="flash-backdrop" style={{ zIndex: 60 }}>
            <div
              className="flash-modal-box flash-modal-box--crimson"
              role="dialog"
              aria-modal="true"
              aria-label="精灵学会新技能"
              data-testid="learn-skill-modal"
              style={{
                width: 676,
                maxWidth: '94%',
                height: 'auto',
                padding: '24px 20px 16px',
                animation: 'modalPop 220ms cubic-bezier(0.34,1.56,0.64,1)',
              }}
            >
              <div className="flash-modal-clip" aria-hidden="true">
                <div className="flash-modal-sheen" />
              </div>

              <div style={{ position: 'absolute', top: -22, left: '50%', transform: 'translateX(-50%)', zIndex: 5 }}>
                <div className="sn-new-skill-ribbon" style={{ fontSize: 18, padding: '6px 32px', minWidth: 240 }}>
                  精灵学会新技能！
                </div>
              </div>

              <div style={{ position: 'relative', zIndex: 2, display: 'flex', flexDirection: 'column', gap: 11 }}>
                <div style={{ textAlign: 'center', fontSize: 14, fontWeight: 900, color: '#FFE8A3' }}>
                  【{prompt.spriteName}】领悟了新技能「{newSk.name}」！点选下方任意 1 个旧技能进行替换：
                </div>

                {/* Top Full-Width Slanted Type-Colored Card Showing the NEW Skill */}
                <div
                  style={{
                    padding: '10px 16px',
                    borderRadius: 7,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    background: `linear-gradient(180deg, ${nm.highlight} 0%, ${nm.cardBg} 48%, ${nm.border} 100%)`,
                    border: '2.5px solid #FFE85E',
                    boxShadow: '0 0 0 2px #1B0904, 0 4px 10px rgba(0,0,0,0.5)',
                    clipPath: 'polygon(10px 0, 100% 0, calc(100% - 10px) 100%, 0 100%)',
                  }}
                >
                  <ElementBadge type={newSk.type} size={40} fontSize={21} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className="stroke-text" style={{ fontSize: 18, fontWeight: 900, color: '#FFF' }}>{newSk.name}</span>
                      <span className="stroke-text tabular" style={{ fontSize: 13, fontWeight: 800, color: '#FFF4C2' }}>
                        {newSk.category} · 威力 {newSk.power > 0 ? newSk.power : newSk.halfHp ? '半血' : newSk.fixedDamage ? newSk.fixedDamage : '无'} · 命中 {newSk.accuracy >= 999 || newSk.accuracy <= 0 ? '必中' : `${newSk.accuracy}%`} · PP {newSk.pp}
                      </span>
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 800, color: '#FFFDF5', marginTop: 3, lineHeight: 1.4, whiteSpace: 'normal', wordBreak: 'break-word' }}>
                      {newSk.description}
                    </div>
                  </div>
                  <span style={{
                    padding: '3px 9px', borderRadius: 4, flexShrink: 0,
                    background: '#FFE85E', color: '#2B0F02', fontSize: 12, fontWeight: 900,
                    border: '1.8px solid #1B0904',
                  }}>
                    NEW
                  </span>
                </div>

                {/* 4 Existing Skills: STRICT repeat(2, minmax(0, 1fr)) + minWidth: 0 + overflow: hidden */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, width: '100%' }}>
                  {sp.skillIds.map((oldId, idx) => {
                    const osk = getSkill(oldId);
                    const om = TYPE_META[osk.type];
                    const pwrDelta = newSk.power > 0 && osk.power > 0 ? newSk.power - osk.power : null;
                    return (
                      <button
                        key={oldId}
                        type="button"
                        data-replace-slot={idx}
                        onClick={() => popSkillPrompt(idx)}
                        style={{
                          width: '100%',
                          minWidth: 0,
                          overflow: 'hidden',
                          boxSizing: 'border-box',
                          padding: '9px 11px',
                          borderRadius: 7,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 9,
                          textAlign: 'left',
                          cursor: 'pointer',
                          background: 'linear-gradient(180deg, #4B1D0A 0%, #260D04 100%)',
                          border: `2px solid ${om.highlight}`,
                          boxShadow: 'inset 0 1px 0 rgba(255,232,180,0.18), 0 2px 0 #1B0904',
                          transition: 'transform 80ms ease, filter 80ms ease',
                        }}
                      >
                        <ElementBadge type={osk.type} size={32} fontSize={16} />
                        <div style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span style={{ fontSize: 14, fontWeight: 900, color: '#FFF7E0' }}>{osk.name}</span>
                            {pwrDelta !== null && pwrDelta !== 0 && (
                              <span className="tabular" style={{
                                fontSize: 11, fontWeight: 900,
                                color: pwrDelta > 0 ? '#6CFF72' : '#FDBA74',
                              }}>
                                {pwrDelta > 0 ? `新技+${pwrDelta}` : `新技${pwrDelta}`}
                              </span>
                            )}
                          </div>
                          <div className="tabular" style={{ fontSize: 12, fontWeight: 800, color: '#F0D5A8', marginTop: 1 }}>
                            {osk.category} · 威力 {osk.power > 0 ? osk.power : osk.halfHp ? '半血' : osk.fixedDamage ? osk.fixedDamage : '无'} · PP {osk.pp}
                          </div>
                          <div style={{
                            fontSize: 12.5,
                            lineHeight: 1.35,
                            color: '#DFC7A2',
                            marginTop: 2,
                            whiteSpace: 'normal',
                            overflowWrap: 'anywhere',
                          }}>
                            {osk.description}
                          </div>
                        </div>
                        <span
                          style={{
                            flexShrink: 0,
                            padding: '5px 11px',
                            borderRadius: 4,
                            background: 'linear-gradient(180deg, #FFE474 0%, #ED9814 55%, #C66A08 100%)',
                            border: '1.5px solid #1B0904',
                            clipPath: 'polygon(6px 0, 100% 0, calc(100% - 6px) 100%, 0 100%)',
                            fontSize: 13,
                            fontWeight: 900,
                            color: '#FFFFFF',
                            WebkitTextStroke: '1.8px #2A0E04',
                            paintOrder: 'stroke fill',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          替换
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div style={{ display: 'flex', justifyContent: 'center', marginTop: 2 }}>
                  <button
                    type="button"
                    className="sn-btn-slant sn-btn-slant--bronze"
                    onClick={() => popSkillPrompt(null)}
                    style={{ padding: '6px 22px', minHeight: 32, fontSize: 13 }}
                  >
                    暂不替换（记入技能池，可随时在技能唤醒仪替换）
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ==================== GOLDEN-GRID EVOLUTION CEREMONY ==================== */}
      {phase === 'result' && resultStep === 'evolve' && activeEvo && (() => {
        const fromSp = getSpecies(activeEvo.fromSpeciesId);
        const toSp = getSpecies(activeEvo.toSpeciesId);
        const showNew = activeEvo.stage === 'done' || (activeEvo.stage === 'morphing' && evoFlashAlt);
        const curSpId = showNew ? toSp.id : fromSp.id;
        return (
          <div style={{
            position: 'absolute', inset: 0, zIndex: 62, backgroundColor: '#3B2005',
            backgroundImage: 'radial-gradient(circle at 50% 44%, rgba(255,236,128,0.55) 0%, rgba(168,86,10,0.35) 52%, rgba(36,14,2,0.96) 100%), repeating-linear-gradient(0deg, rgba(255,224,96,0.22) 0 2px, transparent 2px 48px), repeating-linear-gradient(90deg, rgba(255,224,96,0.22) 0 2px, transparent 2px 48px)',
            backgroundSize: '100% 100%, 48px 48px, 48px 48px',
            animation: 'evoGridScroll 1.8s linear infinite',
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, padding: 20,
          }}>
            <div className="flash-title-crown" style={{ fontSize: 22, padding: '6px 38px' }}>
              <span>{activeEvo.stage === 'done' ? '进化成功！' : '进化之光觉醒！'}</span>
            </div>
            <div style={{ position: 'relative', width: 248, height: 248, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {activeEvo.stage === 'done' && (
                <svg width="260" height="260" viewBox="0 0 260 260" aria-hidden="true" style={{ position: 'absolute', inset: -6, pointerEvents: 'none' }}>
                  <circle cx="130" cy="130" r="108" fill="rgba(255,240,150,0.24)" stroke="#FFF299" strokeWidth="4" strokeDasharray="14 10" />
                  {Array.from({ length: 12 }).map((_, i) => {
                    const a = (i * 30 * Math.PI) / 180;
                    return <polygon key={i} transform={`translate(${130 + Math.cos(a) * 114},${130 + Math.sin(a) * 114})`} points="0,-10 2.8,-3 10,-2.5 4.2,2 6,9.5 0,5 -6,9.5 -4.2,2 -10,-2.5 -2.8,-3" fill={i % 2 === 0 ? '#FFFDF0' : '#FFD24C'} stroke="#6E3B04" strokeWidth="1.4" />;
                  })}
                </svg>
              )}
              <img src={assetUrl(getSpriteAssetPath(curSpId, activeEvo.isShiny))} alt={showNew ? toSp.name : fromSp.name} style={{
                maxWidth: 218, maxHeight: 218, objectFit: 'contain', transition: 'transform 110ms ease',
                transform: activeEvo.stage === 'morphing' ? (evoFlashAlt ? 'scale(1.18)' : 'scale(0.84)') : activeEvo.stage === 'done' ? 'scale(1.06)' : 'scale(1)',
                filter: activeEvo.stage === 'morphing'
                  ? 'brightness(0) invert(1) drop-shadow(0 0 22px #FFF8B2)'
                  : [getSpriteShinyFilter(curSpId, activeEvo.isShiny), 'drop-shadow(0 10px 14px rgba(0,0,0,0.55))'].filter(Boolean).join(' '),
              }} />
            </div>
            <div className="parchment-box" style={{ padding: '10px 26px', textAlign: 'center', fontSize: 18, fontWeight: 900 }}>
              {activeEvo.stage === 'ready' && `【${fromSp.name}】浑身散发耀眼金光，准备进化为【${toSp.name}】！`}
              {activeEvo.stage === 'morphing' && `进化进行中…… ${fromSp.name} 正在蜕变！`}
              {activeEvo.stage === 'done' && `恭喜！${fromSp.name} → ${toSp.name}！`}
            </div>
            {activeEvo.stage === 'done' && activeEvo.beforeStats && activeEvo.afterStats && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                {STAT_ROWS.map((k) => {
                  const d = activeEvo.afterStats![k] - activeEvo.beforeStats![k];
                  return (
                    <span key={k} className="tabular" style={{ padding: '4px 10px', borderRadius: 6, background: '#260E05', border: '2px solid #E6931B', fontSize: 13, fontWeight: 900, color: '#FFE8A3' }}>
                      {STAT_LABELS[k]} {activeEvo.afterStats![k]}
                      {d !== 0 && (
                        <span style={{ color: d > 0 ? '#6CFF72' : '#FF8080', marginLeft: 4 }}>{d > 0 ? `(+${d})` : `(${d})`}</span>
                      )}
                    </span>
                  );
                })}
              </div>
            )}
            <div style={{ display: 'flex', gap: 12, marginTop: 4 }}>
              {activeEvo.stage === 'ready' && (
                <>
                  <button type="button" className="flash-btn-primary" onClick={startEvolutionMorph}>立即进化！</button>
                  <button type="button" className="flash-btn-secondary" onClick={finishEvolutionStep}>稍后再说</button>
                </>
              )}
              {activeEvo.stage === 'done' && (
                <button type="button" className="flash-btn-green" onClick={finishEvolutionStep}>太棒了！</button>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
};

export default BattleStage;
