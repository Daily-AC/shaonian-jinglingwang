import { battleBackdrop } from '../data/scenery.ts';
import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { getSkill, STRUGGLE_SKILL, STRUGGLE_SKILL_ID } from '../data/skills.ts';
import {
  ALL_SPECIES,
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
  CaptureReceipt,
  BattleStatKey,
  ElementType,
  GymRank,
  ItemDef,
  LegendRank,
  LevelUpGain,
  SkillDef,
  SpriteInstance,
  StatKey,
  Stats,
  StatStages,
  StatusEffect,
  TerrainType,
  WeatherType,
} from '../data/types.ts';
import { audio } from '../engine/audio.ts';
import { getDecodedImage, predecodeBatch, rememberDecodedImage } from '../engine/assetCache.ts';
import {
  addExp,
  applyStatStage,
  calcBattleExpReward,
  calcCatchChance,
  calcDamage,
  calcEndOfTurnStatus,
  calcPearlReward,
  calcPetCp,
  calcStats,
  calcWave2BattleExpShare,
  canUseItemOnPet,
  checkPreActionStatus,
  cloneSprite,
  createDefaultStages,
  evaluateGymRank,
  evaluateLegendRank,
  evolveSprite,
  expForLevel,
  getDisplaySpeciesId,
  getEffectiveSpeed,
  getSkillRemainingPp,
  hasUsableSkillPp,
  isSpriteShiny,
  MAX_LEVEL,
  MAX_PARTY_SIZE,
  pickAiSkill,
  resolveExecutableSkill,
  resolveTurnOrder,
} from '../engine/core.ts';
import { HD_HEIGHT, HD_WIDTH } from '../engine/stageScale.ts';
import {
  CrownStrip,
  GhibliFrame,
  ItemSpriteIcon,
  PearlDot,
  resolveHeroCostumeSprite,
  StampBadge,
} from './FlashChrome.tsx';
import { HandPaintedIcon, SpriteBallIcon } from './Icons.tsx';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import { getNpcAssetPath } from '../utils/npcAssetPath.ts';
import {
  canChooseGentleStrike,
  cycleBattleSpeed,
  gentleRecoil,
  getBattleHurtPath,
  initialBattleSpeed,
  rememberBattleSpeed,
  startingPlayerStages,
} from '../engine/battleSetup.ts';
import { CaptureChoice, useGentleStrike } from '../v2/battle/CaptureChoice.tsx';
import { BattleArenaCanvas } from './battle/BattleArenaCanvas.tsx';
import { BattleUltimateCutIn } from './battle/BattleUltimateCutIn.tsx';
import { ElementalVfxBurst, resolveElementalVfxFamily } from './battle/ElementalVfxBurst.tsx';
import { useTraumaShake } from './battle/useTraumaShake.ts';
import '../styles/battle-feel-2013.css';
import {
  BattleCommandDeck,
  BattleTopHud,
  ElementBadge,
  getItemShortEffectKid,
  StarRow,
} from './battle/BattleHudDeck.tsx';
import {
  LEFT_DISC,
  LEFT_HIT,
  LOW_HP_RATIO,
  RIGHT_DISC,
  RIGHT_HIT,
  TERRAIN_PALETTES,
  TURN_TIMER_MAX,
  type ArcDamagePopup,
  type BallVariant,
  type BattleConfig,
  type BattleDebugHandle,
  type BattleItemTab,
  type BattleMode,
  type BattlePhase,
  type BattleResult,
  type BattleSnapshot,
  type BattleStageProps,
  type CameraState,
  type CaptureSummaryView,
  type CaptureVisual,
  type DamageTone,
  type DockMode,
  type IntroStage,
  type LastTakenRecord,
  type MergedGain,
  type PendingEvoPrompt,
  type PendingSkillPrompt,
  type ResolvedVisual,
  type ResultStep,
  type ShakeTier,
  type ShieldState,
  type SpritePoseAnim,
  type UltimateCutInState,
  type VfxOverlayState,
} from './battle/types.ts';

export type {
  BattleConfig,
  BattleDebugHandle,
  BattleMode,
  BattlePhase,
  BattleResult,
  BattleSnapshot,
  BattleStageProps,
  DockMode,
};

// ==================== Internal Constants & Helpers ====================

const STAT_LABELS: Record<StatKey, string> = {
  hp: '体力',
  atk: '攻击',
  def: '防御',
  spatk: '特攻',
  spdef: '特防',
  spd: '速度',
};
const BATTLE_STAT_LABELS: Record<BattleStatKey, string> = {
  atk: '攻击',
  def: '防御',
  spatk: '特攻',
  spdef: '特防',
  spd: '速度',
};
const SHORT_STAT_LABELS: Record<BattleStatKey, string> = {
  atk: '攻',
  def: '防',
  spatk: '特攻',
  spdef: '特防',
  spd: '速',
};
const ITEM_PAGE_SIZE = 5;
const RAIN_DEF_TYPES: ReadonlySet<ElementType> = new Set(['水', '虫', '钢']);
const STAT_ROWS: readonly StatKey[] = ['hp', 'atk', 'def', 'spatk', 'spdef', 'spd'];
const BALL_VARIANT_MAP: Record<string, BallVariant> = {
  ball_normal: 'normal',
  ball_great: 'great',
  ball_ultra: 'ultra',
  ball_master: 'master',
};
const ITEM_ORDER = [
  'ball_normal',
  'ball_great',
  'ball_ultra',
  'ball_master',
  'potion_small',
  'potion_mid',
  'potion_high',
  'status_cure',
  'pp_elixir',
];

class AbortWaitError extends Error {
  constructor() {
    super('aborted');
  }
}

const spriteLabel = (s: SpriteInstance): string => s.nickname?.trim() || getSpecies(s.speciesId).name;
const shieldLabel = (k: ShieldState['kind']): string =>
  k === 'holy' ? '圣盾' : k === 'focus' || k === 'charge' ? '蓄力' : '护盾';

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

const INTUITIVE_COUNTER_ORDER: Partial<Record<ElementType, readonly ElementType[]>> = {
  草: ['火', '飞', '冰', '毒', '虫'],
  火: ['水', '地'],
  水: ['草', '电'],
  冰: ['火', '斗', '钢'],
  虫: ['火', '飞'],
  钢: ['火', '斗', '地'],
  电: ['地'],
  地: ['水', '草', '冰'],
  龙: ['冰', '龙'],
  恶: ['圣', '斗', '虫'],
  鬼: ['鬼', '恶'],
};

/**
 * Rank counter types for Defeat Tactical Analysis (GAME-2):
 * - Always keep 4× counters ahead of 2× counters.
 * - When enemy is Grass (`草`), ALWAYS prioritize Fire (`火`) first among equal multipliers!
 */
function rankCounterTypesForTactics(
  enemyTypes: readonly ElementType[],
  rawCounters: readonly ElementType[],
): ElementType[] {
  const unique = Array.from(new Set(rawCounters));
  const preferred: ElementType[] = [];
  if (enemyTypes.includes('草')) preferred.push('火');
  for (const et of enemyTypes) {
    const list = INTUITIVE_COUNTER_ORDER[et];
    if (list) {
      for (const ct of list) {
        if (!preferred.includes(ct)) preferred.push(ct);
      }
    }
  }
  return unique.sort((a, b) => {
    const ma = getTypeEffectiveness(a, enemyTypes).mult;
    const mb = getTypeEffectiveness(b, enemyTypes).mult;
    if (mb !== ma) return mb - ma;
    const pa = preferred.indexOf(a);
    const pb = preferred.indexOf(b);
    if (pa !== -1 || pb !== -1) {
      if (pa === -1) return 1;
      if (pb === -1) return -1;
      if (pa !== pb) return pa - pb;
    }
    return rawCounters.indexOf(a) - rawCounters.indexOf(b);
  });
}

function pickRecommendedCounter(
  enemyTypes: readonly ElementType[],
  counterTypes: readonly ElementType[],
  party: readonly SpriteInstance[],
  storage?: readonly SpriteInstance[],
  activePlayerUid?: string,
): CounterRecommendation | null {
  const orderedCounters = rankCounterTypesForTactics(enemyTypes, counterTypes);
  const primaryType = orderedCounters[0];
  const primaryLabel = primaryType ? `${TYPE_META[primaryType].short}系` : '克制属性';
  const hasOtherBenchPet = party.length > 1;
  const hasAliveBenchPet = party.some((pet) => pet.uid !== activePlayerUid && pet.hp > 0);

  const scoreOwned = (pet: SpriteInstance): number => {
    const sp = getSpecies(pet.speciesId);
    const maxTypeMult = Math.max(...sp.types.map((t) => getTypeEffectiveness(t, enemyTypes).mult));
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
    const matchesPrimary = primaryType && sp.types.includes(primaryType) ? 140 : 0;
    return best * 1000 + (maxTypeMult >= 2 ? 200 : 0) + matchesPrimary + pet.level;
  };

  let bestOwned: { pet: SpriteInstance; source: 'party' | 'storage'; score: number } | null = null;
  // GAME-2: NEVER recommend a fainted sole starter as "换上先发" when there is no other bench pet!
  if (hasOtherBenchPet) {
    for (const pet of party) {
      if (pet.uid === activePlayerUid && pet.hp <= 0) continue;
      if (!hasAliveBenchPet && pet.hp <= 0 && party.length <= 1) continue;
      const sc = scoreOwned(pet);
      if (sc > (bestOwned?.score ?? 0)) bestOwned = { pet, source: 'party', score: sc };
    }
  }
  if (storage?.length) {
    for (const pet of storage) {
      const sc = scoreOwned(pet);
      if (sc > (bestOwned?.score ?? 0)) bestOwned = { pet, source: 'storage', score: sc };
    }
  }
  if (bestOwned) {
    const sp = getSpecies(bestOwned.pet.speciesId);
    const shiny = isSpriteShiny(bestOwned.pet);
    return {
      source: bestOwned.source,
      speciesId: bestOwned.pet.speciesId,
      displaySpeciesId: getDisplaySpeciesId(bestOwned.pet),
      name: spriteLabel(bestOwned.pet),
      types: sp.types,
      level: bestOwned.pet.level,
      isShiny: shiny,
      crownGrade: bestOwned.pet.crownGrade,
      tip:
        bestOwned.source === 'party'
          ? '先在治疗仪满血，再将这位替补克星调至首位出战或喂甜甜圈升级！'
          : '可先去治疗仪恢复，再从随身仓库换入这位克星迎战！',
    };
  }

  const wanted = orderedCounters.length > 0 ? orderedCounters : (['火', '水', '草', '斗'] as ElementType[]);
  const candidates = ALL_SPECIES.filter(
    (sp) => !sp.isLegendary && !sp.isMega && sp.types.some((t) => wanted.includes(t)),
  ).sort((a, b) => {
    const aMult = Math.max(...a.types.map((t) => getTypeEffectiveness(t, enemyTypes).mult));
    const bMult = Math.max(...b.types.map((t) => getTypeEffectiveness(t, enemyTypes).mult));
    if (bMult !== aMult) return bMult - aMult;
    if (primaryType) {
      const aPrimary = a.types.includes(primaryType) ? 1 : 0;
      const bPrimary = b.types.includes(primaryType) ? 1 : 0;
      if (bPrimary !== aPrimary) return bPrimary - aPrimary;
    }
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
    tip: `先回治疗仪恢复并升级主力，或收服${primaryLabel}克星【${pick.name}】助阵！`,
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
      hp: next.after.hp - prev.before.hp,
      atk: next.after.atk - prev.before.atk,
      def: next.after.def - prev.before.def,
      spatk: next.after.spatk - prev.before.spatk,
      spdef: next.after.spdef - prev.before.spdef,
      spd: next.after.spd - prev.before.spd,
    },
    newlyLearnedSkillIds: Array.from(new Set([...prev.newlyLearnedSkillIds, ...next.newlyLearnedSkillIds])),
    canEvolveTo: next.canEvolveTo ?? prev.canEvolveTo,
  };
}

// ==================== Arena Subcomponents ====================

/** 3D Grounded Glowing Arena Pedestal beneath each fighter */
const BattlePlatform: React.FC<{ terrain: TerrainType; x: number; y: number; side: 'left' | 'right' }> = ({
  terrain,
  x,
  y,
  side,
}) => {
  const pal = TERRAIN_PALETTES[terrain] ?? TERRAIN_PALETTES.grass;
  const shadowId = `platShadow_${terrain}_${side}`;
  const haloId = `platHalo_${terrain}_${side}`;
  const topGradId = `platTop_${terrain}_${side}`;
  const rimGradId = `platRim_${terrain}_${side}`;
  const ringStroke = terrain === 'tech' ? '#7CF6FF' : side === 'left' ? '#FFF0A8' : '#FFD68A';
  return (
    <svg
      width="428"
      height="118"
      viewBox="0 0 368 104"
      aria-hidden="true"
      style={{
        position: 'absolute',
        left: x - 214,
        top: y - 50,
        pointerEvents: 'none',
        zIndex: 5,
      }}
    >
      <defs>
        <radialGradient id={shadowId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#140A03" stopOpacity="0.68" />
          <stop offset="56%" stopColor="#140A03" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#140A03" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={haloId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={pal.aura} stopOpacity="0.38" />
          <stop offset="60%" stopColor={pal.rimTop} stopOpacity="0.16" />
          <stop offset="100%" stopColor={pal.rimTop} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={topGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={pal.core} stopOpacity="0.54" />
          <stop offset="100%" stopColor={pal.coreEdge} stopOpacity="0.72" />
        </linearGradient>
        <linearGradient id={rimGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={pal.rimTop} stopOpacity="0.76" />
          <stop offset="100%" stopColor={pal.rimBot} stopOpacity="0.92" />
        </linearGradient>
      </defs>
      {/* Painterly ambient aura bleed */}
      <ellipse cx="184" cy="56" rx="176" ry="38" fill={`url(#${haloId})`} />
      {/* Deep grounded contact shadow beneath 3D bevel */}
      <ellipse cx="184" cy="64" rx="154" ry="30" fill={`url(#${shadowId})`} />
      {/* 3D Perspective Lower Rim Bevel */}
      <ellipse
        cx="184"
        cy="56"
        rx="144"
        ry="28"
        fill={`url(#${rimGradId})`}
        stroke="#1E0B03"
        strokeOpacity="0.58"
        strokeWidth="2"
      />
      {/* 3D Upper Pedestal Face */}
      <ellipse
        cx="184"
        cy="49"
        rx="138"
        ry="25"
        fill={`url(#${topGradId})`}
        stroke={pal.rimTop}
        strokeOpacity="0.72"
        strokeWidth="2"
      />
      {/* Inner recessed energy ring */}
      <ellipse
        className="bf13-pedestal-glow-ring"
        cx="184"
        cy="49"
        rx="116"
        ry="19"
        fill="none"
        stroke={ringStroke}
        strokeWidth="2.2"
      />
      <ellipse
        cx="184"
        cy="49"
        rx="82"
        ry="13"
        fill="none"
        stroke="#FFFDF0"
        strokeOpacity="0.46"
        strokeWidth="1.4"
      />
      {/* 4 cardinal diamond rune ticks */}
      <polygon points="184,26 189,31 184,35 179,31" fill={ringStroke} opacity="0.88" />
      <polygon points="184,72 189,67 184,63 179,67" fill={ringStroke} opacity="0.88" />
      <polygon points="48,49 58,45 64,49 58,53" fill={ringStroke} opacity="0.85" />
      <polygon points="320,49 310,45 304,49 310,53" fill={ringStroke} opacity="0.85" />
    </svg>
  );
};

const BuffChipColumn: React.FC<{
  side: 'player' | 'enemy';
  status: StatusEffect;
  shield: ShieldState | null;
  stages: StatStages;
  blessed?: boolean;
  weather: WeatherType;
  speciesTypes: readonly ElementType[];
}> = ({ side, status, shield, stages, blessed, weather, speciesTypes }) => {
  const entries = (Object.entries(stages) as [BattleStatKey, number][]).filter(([, v]) => v !== 0);
  const hasRainDef = weather === 'rain' && speciesTypes.some((t) => RAIN_DEF_TYPES.has(t));
  if (status === 'none' && !shield && entries.length === 0 && !hasRainDef) return null;
  const isLeft = side === 'player';
  return (
    <div
      data-stat-column={side}
      style={{
        position: 'absolute',
        top: 98,
        left: isLeft ? 16 : undefined,
        right: isLeft ? undefined : 16,
        display: 'flex',
        flexDirection: 'column',
        alignItems: isLeft ? 'flex-start' : 'flex-end',
        gap: 5,
        zIndex: 18,
      }}
    >
      {blessed && <span className="battle-hd-stat-pill battle-hd-stat-pill--buff" role="status" aria-label="大善人的祝福">大善人比尔祝福</span>}
      {status !== 'none' && (
        <span
          className="battle-hd-stat-pill"
          data-status={status}
          title={STATUS_META[status].tip}
          style={{
            background: STATUS_META[status].bg,
            borderColor: '#1E0B03',
            boxShadow: `inset 0 0 0 1.4px ${STATUS_META[status].border}, 0 2px 0 #1E0B03`,
            fontSize: 13,
          }}
        >
          {STATUS_META[status].label}
        </span>
      )}
      {hasRainDef && (
        <span
          className="battle-hd-stat-pill"
          data-rain-def="true"
          title="雨天：水、虫、钢系防御与特防翻倍"
          style={{
            background: 'linear-gradient(180deg, #38BDF8 0%, #0284C7 100%)',
            textShadow: '1px 0 0 #062847, -1px 0 0 #062847, 0 1px 0 #062847, 0 -1px 0 #062847, 0.8px 0.8px 0 #062847, -0.8px 0.8px 0 #062847, 0.8px -0.8px 0 #062847, -0.8px -0.8px 0 #062847',
            fontSize: 13,
          }}
        >
          雨防×2
        </span>
      )}
      {shield && (
        <span
          className="battle-hd-stat-pill"
          style={{
            background: 'linear-gradient(180deg, #3B82F6 0%, #1D4ED8 100%)',
            textShadow: '1px 0 0 #0B1F4A, -1px 0 0 #0B1F4A, 0 1px 0 #0B1F4A, 0 -1px 0 #0B1F4A, 0.8px 0.8px 0 #0B1F4A, -0.8px 0.8px 0 #0B1F4A, 0.8px -0.8px 0 #0B1F4A, -0.8px -0.8px 0 #0B1F4A',
            fontSize: 13,
          }}
        >
          {shieldLabel(shield.kind)} {shield.turns}回合
        </span>
      )}
      {entries.map(([k, v]) => (
        <span
          key={k}
          className={`battle-hd-stat-pill ${v > 0 ? 'battle-hd-stat-pill--buff' : 'battle-hd-stat-pill--debuff'}`}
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

const BattleModalSprite: React.FC<{
  speciesId: string;
  isShiny: boolean;
  alt: string;
  style?: React.CSSProperties;
  extraFilter?: string;
  overrideFilter?: string;
}> = ({ speciesId, isShiny, alt, style, extraFilter, overrideFilter }) => {
  const activeKey = `${speciesId}:${isShiny ? 1 : 0}`;
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const useTintFallback = isShiny && failedKey === activeKey;
  const rawPath = getSpriteAssetPath(speciesId, isShiny && !useTintFallback);
  const src = getDecodedImage(rawPath)?.currentSrc || assetUrl(rawPath);
  const shinyCss = getSpriteShinyFilter(speciesId, isShiny, useTintFallback);
  const filter = overrideFilter ?? ([shinyCss, extraFilter].filter(Boolean).join(' ') || undefined);

  return (
    <img
      key={`${activeKey}:${useTintFallback ? 1 : 0}`}
      src={src}
      alt={alt}
      draggable={false}
      onLoad={(e) => rememberDecodedImage(rawPath, e.currentTarget)}
      onError={(e) => {
        if (applyLocalAssetFallback(e.currentTarget)) return;
        if (isShiny && failedKey !== activeKey) setFailedKey(activeKey);
      }}
      style={{
        ...style,
        filter,
      }}
    />
  );
};

const FighterSprite: React.FC<{
  side: 'player' | 'enemy';
  speciesId: string;
  disc: { x: number; y: number };
  name: string;
  isShiny: boolean;
  visual: ResolvedVisual;
  anim: SpritePoseAnim;
  hitstopFrozen?: boolean;
  absorbing?: boolean;
  hologram?: boolean;
  onError: () => void;
}> = ({ side, speciesId, disc, name, isShiny, visual, anim, hitstopFrozen = false, absorbing, hologram, onError }) => {
  const isPlayer = side === 'player';
  const spriteImgKey = `${speciesId}:${isShiny ? 1 : 0}:${visual.hurtMode}:${visual.shinyFilter ? 'fb' : 'raw'}`;
  const basePoseClass =
    anim === 'faint'
      ? 'battle-hd-pose-faint'
      : anim === 'hit'
        ? isPlayer
          ? 'bf13-pose-hit-left'
          : 'bf13-pose-hit-right'
        : anim === 'lunge'
          ? isPlayer
            ? 'bf13-pose-lunge-right'
            : 'bf13-pose-lunge-left'
          : anim === 'cast'
            ? isPlayer
              ? 'bf13-pose-cast-right'
              : 'bf13-pose-cast-left'
            : anim === 'windup'
              ? isPlayer
                ? 'bf13-pose-windup-left'
                : 'bf13-pose-windup-right'
              : visual.hurtMode === 'custom'
                ? 'sprite-injured-art'
                : visual.hurtMode === 'fallback'
                  ? 'sprite-injured'
                  : 'sprite-idle';
  const poseClass = hitstopFrozen ? `${basePoseClass} bf13-hitstop-freeze` : basePoseClass;

  const innerTransform =
    anim === 'enter'
      ? 'scale(1.08) translateY(-12px)'
      : anim === 'healBounce'
        ? 'translateY(-18px) scale(1.06)'
        : undefined;

  const imgFilters = [
    visual.shinyFilter,
    hologram ? 'hue-rotate(155deg) saturate(1.45) brightness(1.16) opacity(0.86)' : undefined,
    'drop-shadow(0 10px 10px rgba(0,0,0,0.48))',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      style={{
        position: 'absolute',
        left: disc.x,
        top: disc.y + 6,
        width: 360,
        height: 356,
        transform: absorbing ? 'translate(-50%, -185%) scale(0.14)' : 'translate(-50%, -100%)',
        opacity: absorbing ? 0.25 : 1,
        transition: absorbing
          ? 'transform 300ms cubic-bezier(0.55, 0.05, 0.85, 0.4), opacity 300ms ease-in'
          : 'opacity 180ms ease',
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
        pointerEvents: 'none',
        zIndex: 9,
      }}
    >
      {/* Unified elliptical contact shadow */}
      <div
        style={{
          position: 'absolute',
          bottom: -8,
          left: '50%',
          transform: 'translateX(-50%)',
          width: 204,
          height: 34,
          borderRadius: '50%',
          background: 'radial-gradient(ellipse at center, rgba(16,8,2,0.66) 0%, rgba(16,8,2,0) 74%)',
        }}
      />
      {isShiny && (
        <div
          style={{
            position: 'absolute',
            bottom: -12,
            left: '50%',
            transform: 'translateX(-50%)',
            width: 232,
            height: 42,
            borderRadius: '50%',
            border: '2.6px solid #FFE45E',
            boxShadow: '0 0 16px rgba(255,224,90,0.88)',
            opacity: 0.86,
          }}
        />
      )}

      {/* Motion afterimage ghost during 2.5D lunge */}
      {anim === 'lunge' && (
        <div
          aria-hidden="true"
          className={isPlayer ? 'battle-hd-afterimage-right' : 'battle-hd-afterimage-left'}
        >
          <img
            key={`ghost:${spriteImgKey}`}
            src={visual.src}
            alt=""
            draggable={false}
            style={{
              maxWidth: 336,
              maxHeight: 336,
              objectFit: 'contain',
              transform: isPlayer ? 'scaleX(1)' : 'scaleX(-1)',
              filter: [visual.shinyFilter, 'brightness(1.45) sepia(0.35) opacity(0.52)']
                .filter(Boolean)
                .join(' '),
            }}
          />
        </div>
      )}

      <div
        className={poseClass}
        style={{
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'center',
          transform: innerTransform,
          transition: 'transform 120ms cubic-bezier(0.22, 1, 0.36, 1)',
          filter: absorbing
            ? 'brightness(2.4) sepia(1) hue-rotate(8deg) saturate(4)'
            : anim === 'stagger'
              ? 'brightness(2.5) saturate(0.2)'
              : undefined,
        }}
      >
        <img
          key={spriteImgKey}
          src={visual.src}
          alt={name}
          draggable={false}
          data-side={side}
          data-hurt={visual.hurtMode}
          onLoad={(e) => rememberDecodedImage(visual.src, e.currentTarget)}
          onError={onError}
          style={{
            maxWidth: 340,
            maxHeight: 340,
            width: 'auto',
            height: 'auto',
            objectFit: 'contain',
            transform: isPlayer ? 'scaleX(1)' : 'scaleX(-1)',
            filter: imgFilters,
          }}
        />
      </div>

      {/* Fallback sweat droplets ONLY when low HP and no custom _hurt.png */}
      {visual.hurtMode === 'fallback' &&
        [
          { top: 52, offset: 52, size: 17, delay: '0s', fill: '#74E3FF' },
          { top: 78, offset: 32, size: 14, delay: '0.45s', fill: '#BAE6FD' },
        ].map((d, i) => (
          <svg
            key={i}
            width={d.size}
            height={d.size + 4}
            viewBox="0 0 14 18"
            aria-hidden="true"
            style={{
              position: 'absolute',
              top: d.top,
              right: isPlayer ? d.offset : undefined,
              left: isPlayer ? undefined : d.offset,
              animation: `sweatDrop 1.15s ease-in ${d.delay} infinite`,
            }}
          >
            <path
              d="M7 1C7 1 12 7.5 12 11.5C12 14.5 9.8 17 7 17C4.2 17 2 14.5 2 11.5C2 7.5 7 1 7 1Z"
              fill={d.fill}
              stroke="#0C4A6E"
              strokeWidth="1.6"
            />
          </svg>
        ))}
    </div>
  );
};

/** 55-deg hinged mechanical sprite ball + golden equilateral triangle suction beam */
const CaptureBallSvg: React.FC<{ visual: CaptureVisual }> = ({ visual }) => {
  const topFill =
    visual.variant === 'great'
      ? '#2563EB'
      : visual.variant === 'ultra'
        ? '#27272A'
        : visual.variant === 'master'
          ? '#7E22CE'
          : '#E52521';
  const triFill = visual.variant === 'master' ? '#FF5EC4' : '#FFD24C';
  return (
    <div
      data-capture-stage={visual.stage}
      style={{
        position: 'absolute',
        left: visual.x,
        top: visual.y,
        pointerEvents: 'none',
        zIndex: 18,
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
        <svg
          width="310"
          height="275"
          viewBox="0 0 240 210"
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: -155,
            top: 6,
            pointerEvents: 'none',
            filter: 'drop-shadow(0 0 18px rgba(255,214,72,0.95))',
          }}
        >
          <defs>
            <linearGradient id="suctionBeamGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FFFDF5" stopOpacity="0.98" />
              <stop offset="40%" stopColor="#FFD24C" stopOpacity="0.74" />
              <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.08" />
            </linearGradient>
          </defs>
          <g className="bf13-cap-beam">
            <polygon points="120,0 10,202 230,202" fill="url(#suctionBeamGrad)" />
            <polygon points="120,0 60,202 180,202" fill="#FFFDF0" opacity="0.52" />
            <ellipse cx="120" cy="64" rx="44" ry="12" fill="none" stroke="#FFFDF0" strokeWidth="2.8" opacity="0.9" />
            <ellipse cx="120" cy="122" rx="76" ry="18" fill="none" stroke="#FFE266" strokeWidth="2.6" opacity="0.78" />
            <ellipse cx="120" cy="176" rx="102" ry="22" fill="none" stroke="#FFB81C" strokeWidth="2.2" opacity="0.65" />
            <circle cx="94" cy="108" r="5" fill="#FFFDF0" />
            <circle cx="146" cy="92" r="4.5" fill="#FFE866" />
            <circle cx="116" cy="148" r="6" fill="#FFF6B8" />
            <circle cx="156" cy="156" r="4" fill="#FFFDF0" />
          </g>
        </svg>
      )}
      {visual.stage === 'wobble' && (
        <>
          <svg
            key={`dust_l_${visual.shakeStep ?? 0}`}
            className="bf13-cap-dust-l"
            width="44"
            height="32"
            viewBox="0 0 44 32"
            aria-hidden="true"
          >
            <circle cx="18" cy="20" r="10" fill="#FFF3D2" opacity="0.86" />
            <circle cx="30" cy="16" r="8" fill="#FFE8B0" opacity="0.78" />
            <circle cx="10" cy="24" r="6" fill="#FFFFFF" opacity="0.72" />
          </svg>
          <svg
            key={`dust_r_${visual.shakeStep ?? 0}`}
            className="bf13-cap-dust-r"
            width="44"
            height="32"
            viewBox="0 0 44 32"
            aria-hidden="true"
          >
            <circle cx="26" cy="20" r="10" fill="#FFF3D2" opacity="0.86" />
            <circle cx="14" cy="16" r="8" fill="#FFE8B0" opacity="0.78" />
            <circle cx="34" cy="24" r="6" fill="#FFFFFF" opacity="0.72" />
          </svg>
        </>
      )}
      {visual.stage === 'caught' && (
        <svg
          width="240"
          height="240"
          viewBox="0 0 190 190"
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: -120,
            top: -120,
            pointerEvents: 'none',
          }}
        >
          <g className="bf13-cap-ring">
            <circle cx="95" cy="95" r="74" fill="none" stroke="#FFE85E" strokeWidth="7" />
            <circle cx="95" cy="95" r="56" fill="none" stroke="#6CFF80" strokeWidth="4" />
          </g>
          {Array.from({ length: 16 }).map((_, i) => {
            const a = (i * 22.5 * Math.PI) / 180;
            const d = i % 2 === 0 ? 78 : 54;
            return (
              <polygon
                key={i}
                transform={`translate(${95 + Math.cos(a) * d},${95 + Math.sin(a) * d}) scale(${i % 2 === 0 ? 1.05 : 0.7})`}
                points="0,-11 3,-3.5 11,-3 4.8,2 6.8,10 0,5.5 -6.8,10 -4.8,2 -11,-3 -3,-3.5"
                fill={i % 3 === 0 ? '#FFFDF0' : i % 3 === 1 ? '#FFD24C' : '#7CFF87'}
                stroke="#6E3B04"
                strokeWidth="1.5"
              />
            );
          })}
        </svg>
      )}
      {visual.stage === 'fail' && (
        <svg
          width="170"
          height="170"
          viewBox="0 0 150 150"
          aria-hidden="true"
          style={{ position: 'absolute', left: -85, top: -85 }}
        >
          <circle cx="75" cy="75" r="56" fill="#FF4D4D" opacity="0.45" />
          <circle cx="75" cy="75" r="34" fill="#FFF3C4" opacity="0.72" />
        </svg>
      )}
      <svg
        width="64"
        height="64"
        viewBox="0 0 64 64"
        aria-hidden="true"
        style={{
          overflow: 'visible',
          filter: visual.flash
            ? 'brightness(1.75) drop-shadow(0 0 14px #FFE866)'
            : 'drop-shadow(0 5px 8px rgba(0,0,0,0.65))',
        }}
      >
        {visual.lidDeg !== 0 && <ellipse cx="32" cy="32" rx="22" ry="9" fill="#FFF6B8" stroke="#F59E0B" strokeWidth="2.5" />}
        <path d="M 6 32 A 26 26 0 0 0 58 32 Z" fill="#FAF8F5" stroke="#1E110B" strokeWidth="4.5" />
        <rect x="6" y="29" width="52" height="5.5" fill="#1E110B" />
        <g
          style={{
            transformOrigin: '8px 32px',
            transform: `rotate(${visual.lidDeg}deg)`,
            transition: 'transform 160ms cubic-bezier(0.22,1,0.36,1)',
          }}
        >
          <path d="M 6 32 A 26 26 0 0 1 58 32 Z" fill={topFill} stroke="#1E110B" strokeWidth="4.5" />
          <ellipse cx="22" cy="18" rx="7.5" ry="4" transform="rotate(-24 22 18)" fill="rgba(255,255,255,0.45)" />
          {visual.variant === 'ultra' && (
            <path d="M 16 14 L 24 26 L 40 26 L 48 14" fill="none" stroke="#FFD24C" strokeWidth="3.8" strokeLinecap="round" />
          )}
          {visual.variant === 'great' && (
            <path d="M 12 20 L 21 15 M 52 20 L 43 15" stroke="#EF4444" strokeWidth="4" strokeLinecap="round" />
          )}
          <rect x="6" y="27.5" width="52" height="4.5" fill="#1E110B" />
        </g>
        <polygon
          points="32,19 44,40 20,40"
          fill={visual.stage === 'caught' ? '#FFFBE0' : triFill}
          stroke="#1E110B"
          strokeWidth="3.6"
          strokeLinejoin="round"
        />
        <polygon points="32,25 38.5,36.5 25.5,36.5" fill="#FFF9D6" />
      </svg>
    </div>
  );
};

/** Crisp 1280x580 SVG beam & impact burst overlay complementing BattleArenaCanvas particles */
const BattleVfxLayer: React.FC<{ vfx: VfxOverlayState | null }> = ({ vfx }) => {
  if (!vfx) return null;
  const from = vfx.fromSide === 'player' ? LEFT_HIT : RIGHT_HIT;
  const to = vfx.toSide === 'player' ? LEFT_HIT : RIGHT_HIT;
  const dir = to.x > from.x ? 1 : -1;

  if (vfx.mode === 'beam') {
    const midX = (from.x + to.x) / 2;
    const midY = (from.y + to.y) / 2 - 26;
    const boltPts = `${from.x},${from.y} ${from.x + dir * 165},${from.y - 44} ${midX},${midY + 34} ${midX + dir * 165},${to.y - 40} ${to.x},${to.y}`;
    return (
      <svg
        key={vfx.id}
        width="1280"
        height="580"
        viewBox="0 0 1280 580"
        aria-hidden="true"
        style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none', zIndex: 14 }}
      >
        <defs>
          <linearGradient id={`beam_${vfx.id}`} x1={dir > 0 ? '0%' : '100%'} y1="0%" x2={dir > 0 ? '100%' : '0%'} y2="0%">
            <stop offset="0%" stopColor={vfx.accent} stopOpacity="0.25" />
            <stop offset="48%" stopColor={vfx.color} stopOpacity="0.96" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="1" />
          </linearGradient>
        </defs>
        {vfx.kind === 'bolt' ? (
          <>
            <polyline
              points={boltPts}
              fill="none"
              stroke="#FFE85E"
              strokeWidth="22"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity="0.62"
            />
            <polyline
              points={boltPts}
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        ) : (
          <>
            <path
              d={`M ${from.x} ${from.y} Q ${midX} ${midY} ${to.x} ${to.y}`}
              fill="none"
              stroke={`url(#beam_${vfx.id})`}
              strokeWidth="34"
              strokeLinecap="round"
              opacity="0.74"
            />
            <path
              d={`M ${from.x} ${from.y} Q ${midX} ${midY} ${to.x} ${to.y}`}
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="11"
              strokeLinecap="round"
            />
            {[-30, 0, 30].map((dy, i) => (
              <circle
                key={i}
                cx={from.x + (to.x - from.x) * (0.42 + i * 0.22)}
                cy={from.y + dy * 0.7 - 10}
                r={12 - i * 2}
                fill={i === 1 ? '#FFF' : vfx.accent}
                stroke={vfx.color}
                strokeWidth="3"
              />
            ))}
          </>
        )}
      </svg>
    );
  }

  const family = resolveElementalVfxFamily(vfx.kind, vfx.elementType);
  return (
    <ElementalVfxBurst
      id={vfx.id}
      family={family}
      x={to.x}
      y={to.y}
      color={vfx.color}
      accent={vfx.accent}
      isCrit={vfx.isCrit}
      size={vfx.isCrit ? 404 : 360}
    />
  );
};

// ==================== Main BattleStage Component ====================

export const BattleStage: React.FC<BattleStageProps> = ({
  config,
  party,
  inventory,
  costumeBonus,
  billBlessingStages,
  timerEnabled,
  onToggleTimer,
  onFinish,
  confirmCapture,
  battleDebugRef,
  debugRef,
  tutorialMode,
  onSkipTutorial,
  screenShakeEnabled = true,
  battleTimerEnabled,
  heroCostumeId,
  heroGender = 'boy',
  playerName = '少年训练师',
  hideItems,
  battleMode,
  gymBadgeCount = 0,
  honorVipLevel = 0,
  caughtSpecies,
  storage,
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
  const isBossMode =
    resolvedMode === 'boss' ||
    resolvedMode === 'gym' ||
    resolvedMode === 'legend' ||
    Boolean(config.gymId || config.isLegendChallenge);
  const isGymRestricted = Boolean(config.forbidItemsAndRun || (resolvedMode === 'gym' && config.canEscape === false));
  const isTwoHexDuel = !tutorialMode && (isGymRestricted || resolvedMode === 'gym' || resolvedMode === 'trainer');
  const isThreeHexNoItems = !tutorialMode && !isTwoHexDuel && Boolean(hideItems || config.hideItems || isLegendBattle);
  const isTrainerOrGym = resolvedMode !== 'wild';
  const canUseItemsNow =
    tutorialMode === 'xiaowu' ? false : tutorialMode === 'capture' ? true : !isTwoHexDuel && !isThreeHexNoItems;
  const canSwitchNow = !tutorialMode;
  const showEscapeHex = !tutorialMode && !isTwoHexDuel;
  const canEscapeNow = Boolean(showEscapeHex && config.canEscape !== false && !isGymRestricted);
  const canCatchNow = Boolean(config.canCatch && canUseItemsNow && tutorialMode !== 'xiaowu');

  const { armed, toggle: toggleGentle, take: takeGentle } = useGentleStrike();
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
  const [speedMult, setSpeedMult] = useState(initialBattleSpeed);
  const captureMissesRef = useRef(0);
  const [localTimerOn, setLocalTimerOn] = useState<boolean>(
    config.forcedTimerEnabled ?? battleTimerEnabled ?? timerEnabled ?? true,
  );
  const [timerSec, setTimerSec] = useState(TURN_TIMER_MAX);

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
  const [openingStages] = useState(() =>
    startingPlayerStages(billBlessingStages, Boolean(config.playerOverrideTeam?.length)),
  );
  const [pStages, setPStages] = useState<StatStages>(openingStages);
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
  // Start camera zoomed in for dramatic pan-out entry (1.28 -> 1.0)
  const [camera, setCamera] = useState<CameraState>({ dx: -110, dy: -18, scale: 1.28, rot: 0 });
  const [impactCrush, setImpactCrush] = useState(false);
  const [impactFlash, setImpactFlash] = useState(false);
  const [hitstopFrozen, setHitstopFrozen] = useState(false);
  const { targetRef: shakePivotRef, addTrauma, resetShake } = useTraumaShake<HTMLDivElement>({
    enabled: screenShakeEnabled,
  });
  const [vfx, setVfx] = useState<VfxOverlayState | null>(null);
  const [ultimateCutIn, setUltimateCutIn] = useState<UltimateCutInState | null>(null);
  const [popups, setPopups] = useState<ArcDamagePopup[]>([]);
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

  // Live refs for ordered async turn runner
  const pTeamRef = useRef(initialPlayerTeam);
  const eTeamRef = useRef(initialEnemyTeam);
  const pIdxRef = useRef(firstAliveIdx);
  const eIdxRef = useRef(0);
  const pStatusRef = useRef<StatusEffect>('none');
  const eStatusRef = useRef<StatusEffect>('none');
  const pStagesRef = useRef<StatStages>({ ...openingStages });
  const eStagesRef = useRef<StatStages>(createDefaultStages());
  const pShieldRef = useRef<ShieldState | null>(null);
  const eShieldRef = useRef<ShieldState | null>(null);
  const weatherRef = useRef<WeatherType>(config.weather);
  const turnRef = useRef(1);
  const phaseRef = useRef<BattlePhase>('intro');
  const dockRef = useRef<DockMode>('log');
  const speedRef = useRef(speedMult);
  const tieToggleRef = useRef(false);
  const lastTakenRef = useRef<LastTakenRecord>({
    player: { dmg: 0, cat: null },
    enemy: { dmg: 0, cat: null },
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
  const captureReceipt = useRef<CaptureReceipt | null>(null);
  const dexBeforeBattle = useRef(caughtSpecies ?? party.map(pet => pet.speciesId));
  const evoIntervalRef = useRef<number | null>(null);
  const prevLowHpRef = useRef({ player: false, enemy: false });
  const pSleepTurnsRef = useRef(0);
  const eSleepTurnsRef = useRef(0);
  const playerDeathsRef = useRef(0);
  const lastThrownBallIdRef = useRef<string>('ball_normal');
  const dockFeedbackTimerRef = useRef<number | null>(null);
  const popupElsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const popupsRef = useRef<ArcDamagePopup[]>([]);

  const effectiveTimerEnabled =
    config.forcedTimerEnabled ?? battleTimerEnabled ?? timerEnabled ?? localTimerOn;

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);
  useEffect(() => {
    dockRef.current = dockMode;
  }, [dockMode]);
  useEffect(() => {
    popupsRef.current = popups;
  }, [popups]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      skipWaitRef.current?.();
      if (evoIntervalRef.current !== null) window.clearInterval(evoIntervalRef.current);
      if (dockFeedbackTimerRef.current !== null) window.clearTimeout(dockFeedbackTimerRef.current);
    };
  }, []);

  // Parabolic arc physics + spring pop-in (1.4 -> 1.0) RAF loop for floating damage numbers
  useEffect(() => {
    if (popups.length === 0) return;
    let rafId = 0;
    const step = (now: number) => {
      for (const p of popupsRef.current) {
        const el = popupElsRef.current.get(p.id);
        if (!el) continue;
        const elapsedMs = Math.max(0, now - p.createdAt);
        const t = elapsedMs / 1000;
        const x = p.startX + p.vx * t;
        const y = p.startY + p.vy * t + 0.5 * p.gravity * t * t;
        const springP = Math.min(1, elapsedMs / 240);
        const spring = 1 + 0.4 * (1 - springP) * Math.cos(springP * Math.PI * 1.4);
        const fadeStart = p.durationMs - 240;
        const opacity = elapsedMs > fadeStart ? Math.max(0, 1 - (elapsedMs - fadeStart) / 240) : 1;
        el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${spring.toFixed(3)})`;
        el.style.opacity = opacity.toFixed(3);
      }
      if (popupsRef.current.length > 0) {
        rafId = window.requestAnimationFrame(step);
      }
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [popups.length]);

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
      if (!mountedRef.current) {
        reject(new AbortWaitError());
        return;
      }
      let settled = false;
      const done = (aborted: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(tid);
        if (skipWaitRef.current === onSkip) skipWaitRef.current = null;
        if (aborted || !mountedRef.current) reject(new AbortWaitError());
        else resolve();
      };
      const onSkip = () => {
        if (!mountedRef.current) done(true);
        else if (allowSkip) done(false);
      };
      if (allowSkip) skipWaitRef.current = onSkip;
      const tid = window.setTimeout(() => done(false), scaled);
    });
  }, []);

  const syncTeams = useCallback(() => {
    setPlayerTeam(pTeamRef.current.map((s) => ({ ...s, skillPps: { ...s.skillPps }, skillIds: [...s.skillIds] })));
    setEnemyTeam(eTeamRef.current.map((s) => ({ ...s, skillPps: { ...s.skillPps }, skillIds: [...s.skillIds] })));
  }, []);

  const pushPopup = useCallback(
    (side: 'player' | 'enemy', text: string, tone: DamageTone, offsetY = 0, badgeText?: string) => {
      const id = seqRef.current.popup++;
      const base = side === 'player' ? LEFT_HIT : RIGHT_HIT;
      const dir = side === 'enemy' ? 1 : -1;
      const durationMs = 1020;
      const popup: ArcDamagePopup = {
        id,
        side,
        text,
        badgeText,
        tone,
        startX: base.x + (Math.random() - 0.5) * 28,
        startY: base.y - 44 + offsetY,
        vx: dir * (38 + Math.random() * 44),
        vy: -(225 + Math.random() * 52),
        gravity: 540,
        createdAt: performance.now(),
        durationMs,
      };
      setPopups((prev) => [...prev.slice(-6), popup]);
      window.setTimeout(() => {
        if (mountedRef.current) setPopups((p) => p.filter((x) => x.id !== id));
      }, durationMs);
    },
    [],
  );

  const triggerShake = useCallback(
    (tier: ShakeTier) => {
      if (!screenShakeEnabled || tier === 'none') return;
      const amount = tier === 'crit' ? 0.98 : tier === 'heavy' ? 0.72 : 0.42;
      addTrauma(amount);
    },
    [addTrauma, screenShakeEnabled],
  );

  const resetCamera = useCallback(() => {
    setCamera({ dx: 0, dy: 0, scale: 1, rot: 0 });
    setImpactCrush(false);
    setImpactFlash(false);
    setHitstopFrozen(false);
    resetShake();
  }, [resetShake]);

  const getItemCount = useCallback(
    (itemId: string) =>
      Math.max(
        0,
        (inventory[itemId] ?? 0) + (itemId === 'ball_normal' ? bonusTutorialBalls : 0) - (consumed[itemId] ?? 0),
      ),
    [inventory, consumed, bonusTutorialBalls],
  );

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

  const checkLowHpTransition = useCallback(
    (side: 'player' | 'enemy') => {
      const sp = side === 'player' ? pTeamRef.current[pIdxRef.current] : eTeamRef.current[eIdxRef.current];
      if (!sp) return;
      const maxHp = calcStats(sp, side === 'player' ? costumeBonus : undefined).hp;
      const isLow = sp.hp > 0 && sp.hp / Math.max(1, maxHp) <= LOW_HP_RATIO;
      const wasLow = prevLowHpRef.current[side];
      prevLowHpRef.current[side] = isLow;
      const setAnim = side === 'player' ? setPAnim : setEAnim;
      if (!wasLow && isLow) {
        setAnim('stagger');
        window.setTimeout(() => {
          if (mountedRef.current) setAnim((c) => (c === 'stagger' ? 'none' : c));
        }, 125);
      } else if (wasLow && !isLow && sp.hp > 0) {
        setAnim('healBounce');
        window.setTimeout(() => {
          if (mountedRef.current) setAnim((c) => (c === 'healBounce' ? 'none' : c));
        }, 260);
      }
    },
    [costumeBonus],
  );

  const enterPlayerInput = useCallback(
    (banner: boolean, nextDock: DockMode = 'skills') => {
      if (!mountedRef.current) return;
      resetCamera();
      takeGentle();
      setPhase('input');
      phaseRef.current = 'input';
      setDockMode(nextDock);
      dockRef.current = nextDock;
      setTimerSec(TURN_TIMER_MAX);
      setHoveredSkillId(null);
      setHoveredItemId(null);
      setPendingTargetItem(null);
      setConfirmMasterBall(false);
      if (banner) {
        setTurnBannerKey((k) => k + 1);
        setShowTurnBanner(true);
        audio.playSfx('turnBanner');
        window.setTimeout(() => {
          if (mountedRef.current) setShowTurnBanner(false);
        }, Math.round(580 / speedRef.current));
      }
    },
    [resetCamera, takeGentle],
  );

  const awardExpForEnemy = useCallback(
    (enemy: SpriteInstance, isCatch: boolean) => {
      const baseExp = calcBattleExpReward(enemy, isTrainerOrGym, isCatch);
      const mainExp = Math.max(20, Math.round(baseExp * (config.rewardExpMult ?? 1)));
      const highestPartyLv = pTeamRef.current.reduce((m, p) => Math.max(m, p.level), 1);
      const benchExp = calcWave2BattleExpShare(mainExp, highestPartyLv, highestPartyLv, false);
      expTotalRef.current += mainExp;
      if (config.playerOverrideTeam) return { mainExp, benchExp };

      const activeIdx = pIdxRef.current;
      pTeamRef.current.forEach((member, i) => {
        if (member.hp <= 0) return;
        const share = calcWave2BattleExpShare(mainExp, member.level, highestPartyLv, i === activeIdx);
        if (share <= 0) return;
        const gain = addExp(member, share, costumeBonus);
        const prev = gainsMapRef.current[member.uid];
        gainsMapRef.current[member.uid] = {
          uid: member.uid,
          speciesId: member.speciesId,
          displaySpeciesId: getDisplaySpeciesId(member),
          name: spriteLabel(member),
          isShiny: isSpriteShiny(member),
          crownGrade: member.crownGrade,
          expGained: (prev?.expGained ?? 0) + share,
          gain: gain ? mergeGain(prev?.gain ?? null, gain) : (prev?.gain ?? null),
        };
        if (gain?.canEvolveTo) pendingEvoSetRef.current.add(member.uid);
      });
      syncTeams();
      return { mainExp, benchExp };
    },
    [config.playerOverrideTeam, config.rewardExpMult, costumeBonus, isTrainerOrGym, syncTeams],
  );

  const victoryPearls = useCallback(() => {
    const avgLv = eTeamRef.current.reduce((a, s) => a + s.level, 0) / Math.max(1, eTeamRef.current.length);
    return config.rewardPearls ?? calcPearlReward(avgLv, isTrainerOrGym);
  }, [config.rewardPearls, isTrainerOrGym]);

  const openResultScreen = useCallback(
    (finalOutcome: 'win' | 'lose' | 'caught' | 'escape', caught?: SpriteInstance) => {
      resetCamera();
      setUltimateCutIn(null);
      setPendingTargetItem(null);
      setConfirmMasterBall(false);
      setHoveredItemId(null);
      setHoveredSkillId(null);
      if (finalOutcome === 'escape') {
        if (!finishedOnceRef.current) {
          finishedOnceRef.current = true;
          onFinish({
            outcome: 'escape',
            updatedParty: pTeamRef.current.map(cloneSprite),
            consumedItems: { ...consumedRef.current },
            earnedPearls: 0,
            earnedStamps: 0,
            earnedExp: expTotalRef.current,
            earnedItems: [],
            pendingEvolveUids: [],
            turnsPlayed: turnRef.current,
            turns: turnRef.current,
            playerDeaths: playerDeathsRef.current,
            anyLeveledUp: false,
          });
        }
        return;
      }

      const won = finalOutcome === 'win' || finalOutcome === 'caught';
      const computedGymRank = won && isGymBattle ? evaluateGymRank(turnRef.current, playerDeathsRef.current) : undefined;
      const computedLegendRank = won && isLegendBattle ? evaluateLegendRank(turnRef.current, playerDeathsRef.current) : undefined;

      setOutcome(finalOutcome);
      setResultStep('summary');
      setCaptureView('spotlight');
      setCaughtSprite(caught);
      setResultGymRank(computedGymRank);
      setResultLegendRank(computedLegendRank);
      setEarnedPearls(won ? victoryPearls() : 0);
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
            eQueue.push({ uid: sp.uid, fromSpeciesId: sp.speciesId, toSpeciesId: def.evolvesTo, isShiny: isSpriteShiny(sp), stage: 'ready' });
          }
        }
      }
      setSkillQueue(sQueue);
      setEvoQueue(eQueue);
      setPhase('result');
      phaseRef.current = 'result';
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
    },
    [config, isGymBattle, isLegendBattle, victoryPearls, onFinish, resetCamera],
  );

  const commitFinish = useCallback(
    (evoUidsOverride?: string[]) => {
      if (finishedOnceRef.current || !outcome) return;
      finishedOnceRef.current = true;
      audio.playSfx('click');
      if (captureReceipt.current) {
        captureReceipt.current.dismiss(evoUidsOverride ?? pendingEvolveUids);
        return;
      }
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
    },
    [
      caughtSprite,
      earnedExpTotal,
      earnedItems,
      earnedPearls,
      earnedStamps,
      mergedGains,
      onFinish,
      outcome,
      pendingEvolveUids,
      resultGymRank,
      resultLegendRank,
    ],
  );

  const advanceFromSummary = useCallback(() => {
    audio.playSfx('click');
    if (skillQueue.length > 0) setResultStep('skills');
    else if (evoQueue.length > 0) setResultStep('evolve');
    else commitFinish();
  }, [commitFinish, evoQueue.length, skillQueue.length]);

  // Camera zoom-in entry (`scale: 1.28 -> 1.0` with pan ease-out) + Shutter -> VS Clash -> Throw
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
        setCamera({ dx: -110, dy: -18, scale: 1.28, rot: 0 });
        audio.playSfx('shutterWipe');
        await wait(420, true);
        if (!alive || introFastFwdRef.current) return;
        setShowShutter(false);

        // Smooth camera pan across enemy platform
        setCamera({ dx: 68, dy: 8, scale: 1.15, rot: 0 });
        setIntroStage('vs');
        audio.playSfx('turnBanner');
        await wait(620, true);
        if (!alive || introFastFwdRef.current) return;

        // Ease out toward 1.0 as trainer sends out partner
        setCamera({ dx: 0, dy: 0, scale: 1.0, rot: 0 });
        setIntroStage('throw');
        setIntroBallArc(true);
        audio.playSfx('ballThrow');
        await wait(340, true);
        if (!alive || introFastFwdRef.current) return;

        audio.playSfx('ballOpen');
        setIntroBallArc(false);
        setPlayerVisible(true);
        setPAnim('enter');
        setLogText(`去吧，${spriteLabel(pTeamRef.current[pIdxRef.current])}！`);
        await wait(300, true);
        if (!alive || introFastFwdRef.current) return;

        setPAnim('none');
        setIntroStage('done');
        enterPlayerInput(true);
      } catch (err) {
        if (!(err instanceof AbortWaitError)) throw err;
      }
    })();
    return () => {
      alive = false;
    };
  }, [enterPlayerInput, wait]);

  // Single-skill linear async pipeline with Ultimate Cut-In, 2.5D curves, hitstop & arc physics damage
  const executeSingleAttack = useCallback(
    async (side: 'player' | 'enemy', skillId: string, gentle = false): Promise<'ok' | 'defender_fainted' | 'attacker_fainted'> => {
      const attacker = side === 'player' ? pTeamRef.current[pIdxRef.current] : eTeamRef.current[eIdxRef.current];
      const defender = side === 'player' ? eTeamRef.current[eIdxRef.current] : pTeamRef.current[pIdxRef.current];
      if (!attacker || !defender || attacker.hp <= 0 || defender.hp <= 0) return 'ok';

      const defSide: 'player' | 'enemy' = side === 'player' ? 'enemy' : 'player';
      const spareTarget = side === 'player' && (gentle || tutorialMode === 'capture');
      const spareActor = (side === 'enemy' && gentle) || (side === 'player' && tutorialMode === 'capture');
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

      // Pre-action status check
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
            let selfDmg = pre.selfDamage;
            if (spareActor && attacker.hp - selfDmg < 1) {
              selfDmg = Math.max(0, attacker.hp - 1);
            }
            attacker.hp = Math.max(0, attacker.hp - selfDmg);
            syncTeams();
            setAtkAnim('hit');
            audio.playSfx('hit');
            pushPopup(side, `-${selfDmg}`, 'weak');
            await wait(360);
            setAtkAnim('none');
            checkLowHpTransition(side);
            if (attacker.hp <= 0) {
              setAtkAnim('faint');
              setLogText(`【${atkName}】体力耗尽倒下了！`);
              await wait(460);
              return 'attacker_fainted';
            }
          } else {
            await wait(520);
          }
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
      if (sk.id !== STRUGGLE_SKILL_ID) {
        const curPp = getSkillRemainingPp(attacker, sk.id);
        if (curPp > 0) {
          attacker.skillPps[sk.id] = curPp - 1;
          syncTeams();
        }
      }
      setLogText(`【${atkName}】使出了「${sk.name}」！`);

      // Accuracy check
      const accBase = sk.accuracy <= 0 || sk.accuracy >= 999 ? 100 : sk.accuracy;
      const effAcc = atkStatus === 'mad' ? Math.max(45, accBase * 0.85) : accBase;
      const isSelfOnly =
        sk.category === '变化' &&
        !sk.halfHp &&
        !sk.fixedDamage &&
        !sk.counter &&
        !sk.equalizeHp &&
        (!sk.status || sk.status.target === 'self') &&
        !sk.statChanges?.some((c) => c.target === 'enemy');
      if (!isSelfOnly && effAcc < 100 && Math.random() * 100 > effAcc) {
        setAtkAnim('windup');
        await wait(150);
        setAtkAnim('none');
        pushPopup(defSide, '未命中!', 'miss');
        setLogText(`【${atkName}】的「${sk.name}」被灵活躲开了！`);
        await wait(520);
        return 'ok';
      }

      const isDamaging =
        sk.category !== '变化' || Boolean(sk.halfHp || sk.fixedDamage || sk.counter || sk.equalizeHp);

      // 1. Windup squash anticipation
      setAtkAnim('windup');
      audio.playSfx(isDamaging ? 'attack' : sk.healRatio ? 'heal' : 'buff');
      await wait(140, false);

      if (isDamaging) {
        const defShield = side === 'player' ? eShieldRef.current : pShieldRef.current;
        const atkShield = side === 'player' ? pShieldRef.current : eShieldRef.current;
        const res = calcDamage(attacker, defender, sk, weatherRef.current, atkStages, defStages, {
          protectLastHp: tutorialMode === 'capture' || spareTarget,
          attackerStatus: atkStatus,
          defenderStatus: defStatus,
          defenderShieldReduce: defShield?.reduceRatio,
          attackerChargeCrit: atkShield?.kind === 'focus' || atkShield?.kind === 'charge',
          lastTakenDamage: lastTakenRef.current[side].dmg,
          lastTakenCategory: lastTakenRef.current[side].cat,
          attackerCostume: side === 'player' ? costumeBonus : undefined,
          defenderCostume: side === 'player' ? undefined : costumeBonus,
        });

        let dmg = res.damage;
        if (spareTarget && defender.hp - dmg < 1) {
          dmg = Math.max(0, defender.hp - 1);
        }
        // GAME-2: Route 11 capture tutorial NEVER KOs the player's starter (keep HP >= 1)
        const playerSavedByTutorial = tutorialMode === 'capture' && side === 'enemy' && defender.hp - dmg < 1;
        if (playerSavedByTutorial) {
          dmg = Math.max(0, defender.hp - 1);
        }

        const isBossSig = isBossMode && side === 'enemy' && sk.category !== '变化' && sk.power >= 75;
        const isUltimate =
          sk.category !== '变化' && (sk.power >= 95 || res.isCrit || isBossSig);

        // Cinematic Ultimate Cut-In for signature moves, crits & Boss signature moves
        if (isUltimate) {
          setUltimateCutIn({
            id: seqRef.current.vfx++,
            side,
            attackerName: atkName,
            speciesId: attacker.speciesId,
            displaySpeciesId: getDisplaySpeciesId(attacker),
            isShiny: isSpriteShiny(attacker),
            crownGrade: attacker.crownGrade,
            skillName: sk.name,
            skillType: sk.type,
            isBoss: isBossSig,
            isCrit: res.isCrit,
          });
          audio.playSfx('ultimateCharge');
          await wait(780, true);
          audio.playSfx('ultimateRelease');
          setUltimateCutIn(null);
        }

        // 2. Melee lunge + motion afterimage OR special cast stretch + beam + camera push
        const zoomDx = side === 'player' ? -84 : 84;
        const zoomTilt = side === 'player' ? 1.6 : -1.6;
        if (sk.category === '物理') {
          setAtkAnim('lunge');
          setCamera({ dx: zoomDx, dy: 14, scale: 1.22, rot: 0 });
          await wait(195, false);
        } else {
          setAtkAnim('cast');
          setCamera({ dx: zoomDx * 0.72, dy: 8, scale: 1.16, rot: 0 });
          setVfx({
            id: seqRef.current.vfx++,
            kind: sk.vfx,
            elementType: sk.type,
            mode: 'beam',
            color: tMeta.bg,
            accent: tMeta.highlight,
            fromSide: side,
            toSide: defSide,
            power: sk.power,
            isCrit: res.isCrit,
          });
          await wait(200, false);
        }

        // 3. IMPACT: bg value crush + vignette + camera tilt + 9-element burst VFX + real Hitstop Freeze
        const isHeavy = res.isCrit || res.tag === 'strong' || isUltimate;
        setImpactCrush(true);
        setHitstopFrozen(true);
        setCamera({
          dx: zoomDx,
          dy: 10,
          scale: res.isCrit || isUltimate ? 1.25 : res.tag === 'strong' ? 1.22 : 1.18,
          rot: zoomTilt * (res.isCrit || isUltimate ? 1.08 : 0.85),
        });
        setVfx({
          id: seqRef.current.vfx++,
          kind: sk.vfx,
          elementType: sk.type,
          mode: 'burst',
          color: tMeta.bg,
          accent: tMeta.highlight,
          fromSide: side,
          toSide: defSide,
          power: sk.power,
          isCrit: res.isCrit || isUltimate,
        });

        if (isHeavy) {
          if (screenShakeEnabled) setImpactFlash(true);
          audio.playSfx('hitstopBoom');
          audio.playSfx(res.isCrit ? 'crit' : res.tag === 'strong' ? 'superEffective' : 'hitHeavy');
        } else {
          audio.playSfx(res.immune ? 'immune' : 'hit');
        }

        // Real Hitstop Freeze Frames: 65ms normal hit, 115ms crit / super-effective / ultimate
        const hitstopMs = res.isCrit || res.tag === 'strong' || isUltimate ? 115 : 65;
        await wait(Math.min(45, hitstopMs), false);
        setImpactFlash(false);
        if (hitstopMs > 45) await wait(hitstopMs - 45, false);
        setHitstopFrozen(false);

        // 4. RELEASE: Trauma² camera shake + 2-frame white silhouette hit-flash & knockback + comic pop-art damage
        triggerShake(res.isCrit || isUltimate ? 'crit' : res.tag === 'strong' ? 'heavy' : 'light');
        setDefAnim('hit');
        setAtkAnim('none');
        defender.hp = Math.max(0, defender.hp - dmg);
        lastTakenRef.current[defSide] = { dmg, cat: sk.category };
        syncTeams();

        const effMultLabel = res.effectiveness >= 4 ? '×4' : '×2';
        const [popText, popTone, popBadge]: [string, DamageTone, string | undefined] = res.immune
          ? [`-${dmg}`, 'immune', '免疫 · 1伤']
          : res.isCrit
            ? [`-${dmg}`, 'crit', res.tag === 'strong' ? `暴击·克制${effMultLabel}！` : '暴击！']
            : res.tag === 'strong'
              ? [`-${dmg}`, 'strong', `克制${effMultLabel}！`]
              : res.tag === 'weak'
                ? [`-${dmg}`, 'weak', '微弱']
                : [`-${dmg}`, 'normal', undefined];
        pushPopup(defSide, popText, popTone, 0, popBadge);

        const parts: string[] = [];
        if (res.immune) parts.push('攻击无效！固定造成了 1 点伤害！');
        else if (res.note) parts.push(res.note);
        else {
          const effTxt =
            res.effectiveness >= 4
              ? '超级克制，威力翻了四倍！'
              : res.tag === 'strong'
                ? '属性克制，效果拔群！'
                : res.tag === 'weak'
                  ? '效果微弱。'
                  : '';
          parts.push(
            `${res.isCrit ? '会心一击！' : ''}${res.hits > 1 ? `连击 ×${res.hits}，` : ''}对【${defName}】造成 ${dmg} 点伤害！${effTxt}${res.statusBonusTriggered ? '状态联动双倍威力！' : ''}`,
          );
        }
        if (spareTarget && defender.hp === 1 && res.damage > dmg) {
          parts.push('稳稳留住了 1 点体力方便收服！');
        }
        if (playerSavedByTutorial && defender.hp === 1) {
          parts.push('【小武护航】稳稳扛住了攻击，快趁现在扔出精灵球收服吧！');
        }
        setLogText(parts.join(' '));

        await wait(240, false);
        setVfx(null);
        await wait(230);
        setDefAnim('none');
        resetCamera();

        if (sk.type === '火' && defStatus === 'freeze' && defender.hp > 0) {
          setDefStatus('none');
          pushPopup(defSide, '解冻!', 'buff', 26);
        }
        if (res.drainHeal > 0 && attacker.hp > 0) {
          const h = Math.min(atkMaxHp - attacker.hp, res.drainHeal);
          if (h > 0) {
            attacker.hp += h;
            syncTeams();
            audio.playSfx('heal');
            pushPopup(side, `+${h}`, 'heal', -12);
            checkLowHpTransition(side);
          }
        }
        if (res.recoilDamage > 0 && attacker.hp > 0) {
          let recoil = gentle && side === 'player'
            ? gentleRecoil(res.recoilDamage, sk.recoil, dmg)
            : res.recoilDamage;
          if (spareActor && attacker.hp - recoil < 1) {
            recoil = Math.max(0, attacker.hp - 1);
          }
          if (recoil > 0) {
            attacker.hp = Math.max(0, attacker.hp - recoil);
            syncTeams();
            pushPopup(side, `-${recoil}`, 'weak', 20);
            if (defender.hp > 0 && attacker.hp > 0) {
              setLogText(`【${atkName}】承受了 ${recoil} 点反冲伤害！`);
            }
            checkLowHpTransition(side);
          }
        }
        checkLowHpTransition(defSide);

        if (defender.hp <= 0) {
          setDefAnim('faint');
          setLogText(`【${defName}】失去战斗能力！`);
          await wait(500);
          return 'defender_fainted';
        }
        if (attacker.hp <= 0) {
          setAtkAnim('faint');
          setLogText(`【${atkName}】因反冲倒下了！`);
          await wait(460);
          return 'attacker_fainted';
        }
      } else {
        setAtkAnim('none');
        setVfx({
          id: seqRef.current.vfx++,
          kind: sk.healRatio ? 'heal' : sk.shield ? 'shield' : 'buff',
          mode: 'burst',
          color: tMeta.bg,
          accent: tMeta.highlight,
          fromSide: side,
          toSide: isSelfOnly ? side : defSide,
        });
        await wait(280);
        setVfx(null);
      }

      // Secondary effects
      if (sk.healRatio && attacker.hp > 0) {
        let amt = Math.max(1, Math.floor(atkMaxHp * sk.healRatio));
        if (atkStatus === 'bruise') amt = Math.max(1, Math.floor(amt * 0.5));
        const h = Math.min(atkMaxHp - attacker.hp, amt);
        attacker.hp += h;
        syncTeams();
        audio.playSfx('heal');
        pushPopup(side, h > 0 ? `+${h}` : '已满血', 'heal');
        setLogText(h > 0 ? `【${atkName}】回复了 ${h} 点体力！` : `【${atkName}】的体力已经是满的啦！`);
        checkLowHpTransition(side);
        await wait(400);
      }
      if (sk.cleanseSelf && atkStatus !== 'none') {
        setAtkStatus('none');
        pushPopup(side, '净化!', 'heal', 18);
        setLogText(`【${atkName}】清除了身上的异常状态！`);
        await wait(340);
      }
      if (sk.shield) {
        const sh: ShieldState = { ...sk.shield };
        if (side === 'player') {
          pShieldRef.current = sh;
          setPShield(sh);
        } else {
          eShieldRef.current = sh;
          setEShield(sh);
        }
        pushPopup(side, `${shieldLabel(sh.kind)}开启`, 'buff', 12);
        setLogText(`【${atkName}】展开了${shieldLabel(sh.kind)}（${sh.turns} 回合）！`);
        await wait(360);
      }
      if (sk.weather && sk.weather !== weatherRef.current) {
        weatherRef.current = sk.weather;
        setWeather(sk.weather);
        setLogText(`场地天气变为【${WEATHER_META[sk.weather].label}】！`);
        await wait(380);
      }
      if (sk.invertDebuffs) {
        let flipped = false;
        (['atk', 'def', 'spatk', 'spdef', 'spd'] as BattleStatKey[]).forEach((k) => {
          if (atkStages[k] < 0) {
            atkStages[k] = -atkStages[k];
            flipped = true;
          }
        });
        if (flipped) {
          setPStages({ ...pStagesRef.current });
          setEStages({ ...eStagesRef.current });
          pushPopup(side, '能力反转↑', 'buff');
          setLogText(`【${atkName}】将所有下降的能力反转为强化！`);
          await wait(360);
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
            pushPopup(
              isSelf ? side : defSide,
              `${d > 0 ? '↑' : '↓'}${sn}${d > 0 ? `+${d}` : d}`,
              d > 0 ? 'buff' : 'debuff',
              18,
            );
          }
        }
        if (msgs.length > 0) {
          setPStages({ ...pStagesRef.current });
          setEStages({ ...eStagesRef.current });
          audio.playSfx('buff');
          setLogText(`${msgs.join('，')}！`);
          await wait(400);
        }
      }
      if (sk.drainPp && sk.drainPp > 0 && defender.hp > 0) {
        for (const dsid of defender.skillIds) {
          defender.skillPps[dsid] = Math.max(0, (defender.skillPps[dsid] ?? getSkill(dsid).pp) - sk.drainPp);
        }
        syncTeams();
        pushPopup(defSide, `PP -${sk.drainPp}`, 'debuff', 26);
      }
      if (sk.status && defender.hp > 0 && Math.random() <= sk.status.chance) {
        const targetSelf = sk.status.target === 'self';
        const tSp = targetSelf ? attacker : defender;
        const tCur = targetSelf ? atkStatus : defStatus;
        const tTypes = getSpecies(tSp.speciesId).types;
        if (tCur === 'none' && !isImmuneToStatus(tTypes, sk.status.effect)) {
          if (targetSelf) setAtkStatus(sk.status.effect);
          else setDefStatus(sk.status.effect);
          const sl = STATUS_META[sk.status.effect].label;
          pushPopup(targetSelf ? side : defSide, sl, 'debuff', 24);
          setLogText(`【${spriteLabel(tSp)}】陷入了【${sl}】状态！`);
          await wait(400);
        } else if (!isDamaging && isImmuneToStatus(tTypes, sk.status.effect)) {
          setLogText(`【${spriteLabel(tSp)}】天生免疫【${STATUS_META[sk.status.effect].label}】！`);
          await wait(360);
        }
      }
      return 'ok';
    },
    [checkLowHpTransition, costumeBonus, isBossMode, pushPopup, resetCamera, screenShakeEnabled, syncTeams, triggerShake, tutorialMode, wait],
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
      if (config.winLine) {
        setLogText(config.winLine);
        await wait(620);
      }
      openResultScreen('win');
      return 'ended';
    }
    eIdxRef.current = nextIdx;
    setEIdx(nextIdx);
    eStatusRef.current = 'none';
    setEStatus('none');
    eSleepTurnsRef.current = 0;
    eStagesRef.current = createDefaultStages();
    setEStages(createDefaultStages());
    eShieldRef.current = null;
    setEShield(null);
    prevLowHpRef.current.enemy = false;
    setEAnim('enter');
    audio.playSfx('ballOpen');
    setLogText(`${config.enemyTrainerName ?? '对手'}派出了【${spriteLabel(eTeamRef.current[nextIdx])}】！`);
    await wait(500);
    setEAnim('none');
    return 'continued';
  }, [awardExpForEnemy, config.enemyTrainerName, config.playerOverrideTeam, config.winLine, openResultScreen, wait]);

  const handlePlayerFainted = useCallback(async (): Promise<'ended' | 'need_switch'> => {
    playerDeathsRef.current += 1;
    pSleepTurnsRef.current = 0;
    if (!pTeamRef.current.some((s) => s.hp > 0)) {
      setLogText('随身伙伴们都累啦，先回治疗仪休息一下吧！');
      await wait(660);
      openResultScreen('lose');
      return 'ended';
    }
    setPhase('force_switch');
    phaseRef.current = 'force_switch';
    setDockMode('party');
    dockRef.current = 'party';
    setPendingTargetItem(null);
    setConfirmMasterBall(false);
    setLogText('请选择下一位出战伙伴！');
    return 'need_switch';
  }, [openResultScreen, wait]);

  const runEndOfTurnTicks = useCallback(async (gentle = false): Promise<'ok' | 'ended' | 'need_switch'> => {
    for (const side of ['player', 'enemy'] as const) {
      const sp = side === 'player' ? pTeamRef.current[pIdxRef.current] : eTeamRef.current[eIdxRef.current];
      const opp = side === 'player' ? eTeamRef.current[eIdxRef.current] : pTeamRef.current[pIdxRef.current];
      const st = side === 'player' ? pStatusRef.current : eStatusRef.current;
      if (!sp || sp.hp <= 0 || st === 'none') continue;
      const tick = calcEndOfTurnStatus(calcStats(sp, side === 'player' ? costumeBonus : undefined).hp, st);
      let dmg = tick.damage;
      if ((tutorialMode === 'capture' || (gentle && side === 'enemy')) && sp.hp - dmg < 1) {
        dmg = Math.max(0, sp.hp - 1);
      }
      if (dmg <= 0) continue;

      sp.hp = Math.max(0, sp.hp - dmg);
      syncTeams();
      (side === 'player' ? setPAnim : setEAnim)('hit');
      audio.playSfx('hit');
      pushPopup(side, `-${dmg}`, 'weak');
      setLogText(`【${spriteLabel(sp)}】${tick.label}（-${dmg}）！`);
      if (tick.healOpponent > 0 && opp && opp.hp > 0) {
        const heal = gentle ? Math.min(dmg, tick.healOpponent) : tick.healOpponent;
        const h = Math.min(calcStats(opp, side === 'player' ? undefined : costumeBonus).hp - opp.hp, heal);
        if (h > 0) {
          opp.hp += h;
          syncTeams();
          pushPopup(side === 'player' ? 'enemy' : 'player', `+${h}`, 'heal');
          checkLowHpTransition(side === 'player' ? 'enemy' : 'player');
        }
      }
      await wait(420);
      (side === 'player' ? setPAnim : setEAnim)('none');
      checkLowHpTransition(side);
      if (sp.hp <= 0) {
        (side === 'player' ? setPAnim : setEAnim)('faint');
        await wait(420);
        if (side === 'enemy') {
          if ((await handleEnemyFainted()) === 'ended') return 'ended';
        } else {
          return (await handlePlayerFainted()) === 'ended' ? 'ended' : 'need_switch';
        }
      }
    }
    if (pShieldRef.current) {
      pShieldRef.current =
        pShieldRef.current.turns > 1 ? { ...pShieldRef.current, turns: pShieldRef.current.turns - 1 } : null;
      setPShield(pShieldRef.current);
    }
    if (eShieldRef.current) {
      eShieldRef.current =
        eShieldRef.current.turns > 1 ? { ...eShieldRef.current, turns: eShieldRef.current.turns - 1 } : null;
      setEShield(eShieldRef.current);
    }
    return 'ok';
  }, [checkLowHpTransition, costumeBonus, handleEnemyFainted, handlePlayerFainted, pushPopup, syncTeams, tutorialMode, wait]);

  const finishEnemyReplyTurn = useCallback(async (nextDock: DockMode = 'skills') => {
    const eCur = eTeamRef.current[eIdxRef.current];
    const pCur = pTeamRef.current[pIdxRef.current];
    if (eCur && pCur && eCur.hp > 0 && pCur.hp > 0) {
      const aiSid = pickAiSkill(eCur, pCur, weatherRef.current, {
        enemyStatus: eStatusRef.current,
        playerStatus: pStatusRef.current,
        enemyStages: eStagesRef.current,
        playerStages: pStagesRef.current,
      });
      const r = await executeSingleAttack('enemy', aiSid);
      if (r === 'defender_fainted') {
        await handlePlayerFainted();
        return;
      }
      if (r === 'attacker_fainted' && (await handleEnemyFainted()) === 'ended') return;
    }
    if ((await runEndOfTurnTicks()) !== 'ok') return;
    turnRef.current += 1;
    setTurnCount(turnRef.current);
    lastTakenRef.current = { player: { dmg: 0, cat: null }, enemy: { dmg: 0, cat: null } };
    enterPlayerInput(true, nextDock);
  }, [enterPlayerInput, executeSingleAttack, handleEnemyFainted, handlePlayerFainted, runEndOfTurnTicks]);

  const handleUseSkill = useCallback(
    async (skillId: string) => {
      if (phaseRef.current !== 'input') return;
      const pCur = pTeamRef.current[pIdxRef.current];
      const eCur = eTeamRef.current[eIdxRef.current];
      if (!pCur || !eCur) return;
      const resolvedPlayerSkill = resolveExecutableSkill(pCur, skillId);
      if (!resolvedPlayerSkill) {
        audio.playSfx('errorBuzz');
        return;
      }
      const actualPlayerSid = resolvedPlayerSkill.id;
      const gentle = takeGentle();
      audio.playSfx('cardSnap');
      setPhase('busy');
      phaseRef.current = 'busy';
      setDockMode('log');
      dockRef.current = 'log';
      setHoveredSkillId(null);

      try {
        const aiSid = pickAiSkill(eCur, pCur, weatherRef.current, {
          enemyStatus: eStatusRef.current,
          playerStatus: pStatusRef.current,
          enemyStages: eStagesRef.current,
          playerStages: pStagesRef.current,
        });
        const pSpd = getEffectiveSpeed(pCur, pStagesRef.current, pStatusRef.current, costumeBonus);
        const eSpd = getEffectiveSpeed(eCur, eStagesRef.current, eStatusRef.current);
        const order = resolveTurnOrder(
          pSpd,
          resolvedPlayerSkill.priority ?? 0,
          eSpd,
          getSkill(aiSid).priority ?? 0,
          tieToggleRef.current,
        );
        tieToggleRef.current = order.nextTieToggle;

        if (order.wasTie) {
          setLogText(`双方速度不相上下！本回合由【${order.first === 'A' ? spriteLabel(pCur) : spriteLabel(eCur)}】抢先出招！`);
          await wait(500);
        }
        const seq: Array<{ side: 'player' | 'enemy'; sid: string }> =
          order.first === 'A'
            ? [
                { side: 'player', sid: actualPlayerSid },
                { side: 'enemy', sid: aiSid },
              ]
            : [
                { side: 'enemy', sid: aiSid },
                { side: 'player', sid: actualPlayerSid },
              ];

        for (const step of seq) {
          const res = await executeSingleAttack(step.side, step.sid, gentle);
          if (res === 'defender_fainted') {
            if (step.side === 'player') {
              if ((await handleEnemyFainted()) === 'ended') return;
              break;
            }
            await handlePlayerFainted();
            return;
          }
          if (res === 'attacker_fainted') {
            if (step.side === 'player') {
              await handlePlayerFainted();
              return;
            }
            if ((await handleEnemyFainted()) === 'ended') return;
            break;
          }
        }
        if ((await runEndOfTurnTicks(gentle)) !== 'ok') return;
        turnRef.current += 1;
        setTurnCount(turnRef.current);
        lastTakenRef.current = { player: { dmg: 0, cat: null }, enemy: { dmg: 0, cat: null } };
        enterPlayerInput(true);
      } catch (err) {
        if (!(err instanceof AbortWaitError)) throw err;
      }
    },
    [costumeBonus, enterPlayerInput, executeSingleAttack, handleEnemyFainted, handlePlayerFainted, runEndOfTurnTicks, takeGentle, wait],
  );

  const handleThrowBall = useCallback(
    async (item: ItemDef) => {
      if (phaseRef.current !== 'input' || !canCatchNow) return;
      const eCur = eTeamRef.current[eIdxRef.current];
      if (!eCur) return;
      lastThrownBallIdRef.current = item.id;
      setLastThrownBallId(item.id);
      setConfirmMasterBall(false);
      setPendingTargetItem(null);
      setHoveredItemId(null);
      consumeOneItem(item.id);
      setPhase('busy');
      phaseRef.current = 'busy';
      setDockMode('log');
      dockRef.current = 'log';

      const variant: BallVariant = BALL_VARIANT_MAP[item.id] ?? 'normal';
      const eMaxHp = calcStats(eCur).hp;
      const eName = spriteLabel(eCur);
      const isTutGuaranteed = tutorialMode === 'capture' && eCur.hp / Math.max(1, eMaxHp) <= 0.55;
      const roll = calcCatchChance(eCur, item.catchBonus ?? 1, {
        status: eStatusRef.current,
        guaranteed: Boolean(item.guaranteedCatch || isTutGuaranteed),
        maxHp: eMaxHp,
        priorMisses: captureMissesRef.current,
      });

      try {
        setLogText(`扔出了【${item.name}】！`);
        audio.playSfx('ballThrow');
        setCaptureVis({ stage: 'throw', variant, lidDeg: 0, wobbleDeg: -24, x: 290, y: 410, flash: false });
        await wait(24, false);
        setCaptureVis({ stage: 'throw', variant, lidDeg: 0, wobbleDeg: 360, x: RIGHT_DISC.x, y: 248, flash: false });
        await wait(360, false);

        audio.playSfx('ballOpen');
        setCamera({ dx: -64, dy: 8, scale: 1.15, rot: 0 });
        setCaptureVis({ stage: 'absorb', variant, lidDeg: -55, wobbleDeg: 0, x: RIGHT_DISC.x, y: 248, flash: true });
        setEnemyAbsorbing(true);
        await wait(340, false);
        setEnemyHiddenByBall(true);
        setEnemyAbsorbing(false);

        setCaptureVis({ stage: 'drop1', variant, lidDeg: 0, wobbleDeg: 0, x: RIGHT_DISC.x, y: RIGHT_DISC.y - 20, flash: false });
        await wait(155, false);
        setCaptureVis({ stage: 'drop2', variant, lidDeg: 0, wobbleDeg: 10, x: RIGHT_DISC.x, y: RIGHT_DISC.y - 54, flash: false });
        await wait(115, false);
        setCaptureVis({ stage: 'rest', variant, lidDeg: 0, wobbleDeg: 0, x: RIGHT_DISC.x, y: RIGHT_DISC.y - 20, flash: false });
        await wait(175, false);

        const angles = [-25, 27, -29];
        for (let i = 0; i < roll.shakes; i++) {
          audio.playSfx('ballShake');
          addTrauma(0.18);
          setLogText(`精灵球晃动了一下${'.'.repeat(i + 1)}`);
          setCaptureVis((p) => (p ? { ...p, stage: 'wobble', wobbleDeg: angles[i % 3], flash: false, shakeStep: i + 1 } : p));
          await wait(200, false);
          setCaptureVis((p) => (p ? { ...p, stage: 'wobble', wobbleDeg: -angles[i % 3] * 0.48, shakeStep: i + 1 } : p));
          await wait(150, false);
          setCaptureVis((p) => (p ? { ...p, stage: 'rest', wobbleDeg: 0 } : p));
          await wait(220, false);
        }

        if (roll.caught) {
          awardExpForEnemy(eCur, true);
          if (confirmCapture) {
            setLogText('正在记录新伙伴，请稍等…');
            const receipt = await confirmCapture({
              outcome: 'caught',
              updatedParty: pTeamRef.current.map(cloneSprite),
              caughtSprite: cloneSprite(eCur),
              caughtBallId: item.id,
              consumedItems: { ...consumedRef.current },
              earnedPearls: victoryPearls(),
              earnedStamps: config.rewardStamps ?? 0,
              earnedExp: expTotalRef.current,
              earnedItems: config.rewardItems ?? [],
              pendingEvolveUids: Array.from(pendingEvoSetRef.current),
              turnsPlayed: turnRef.current,
              turns: turnRef.current,
              playerDeaths: playerDeathsRef.current,
              anyLeveledUp: Object.values(gainsMapRef.current).some(g => g.gain !== null),
            });
            if (!receipt || !mountedRef.current) return;
            captureReceipt.current = receipt;
          }
          audio.playSfx('catchSuccess');
          addTrauma(0.24);
          setCaptureVis((p) => (p ? { ...p, stage: 'caught', flash: true } : p));
          setLogText(
            pTeamRef.current.length >= MAX_PARTY_SIZE
              ? `队伍已满，【${eName}】已安全送入精灵仓库！`
              : `太棒了！成功收服了【${eName}】！`,
          );
          await wait(860);
          openResultScreen('caught', cloneSprite(eCur));
          return;
        }

        captureMissesRef.current += 1;
        audio.playSfx('immune');
        setCaptureVis((p) => (p ? { ...p, stage: 'fail', lidDeg: -55, flash: true } : p));
        setEnemyHiddenByBall(false);
        setEAnim('enter');
        setLogText(`差一点点！【${eName}】挣脱了精灵球！`);
        await wait(340);
        setCaptureVis(null);
        setEAnim('none');
        resetCamera();
        await wait(200);
        const hasMoreBalls = Object.keys(inventory).some((id) => {
          if (ITEMS[id]?.category !== 'ball') return false;
          const total = (inventory[id] ?? 0) + (id === 'ball_normal' ? bonusBallsRef.current : 0);
          return total - (consumedRef.current[id] ?? 0) > 0;
        }) || bonusBallsRef.current > 0;
        if (hasMoreBalls) {
          setItemTab('ball');
        }
        await finishEnemyReplyTurn(hasMoreBalls ? 'items' : 'skills');
      } catch (err) {
        if (!(err instanceof AbortWaitError)) throw err;
      }
    },
    [addTrauma, awardExpForEnemy, canCatchNow, confirmCapture, config.rewardItems, config.rewardStamps,
      consumeOneItem, finishEnemyReplyTurn, inventory, openResultScreen, resetCamera, tutorialMode, victoryPearls, wait],
  );

  const handleApplyItemToAlly = useCallback(
    async (item: ItemDef, targetIdx: number) => {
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
      setPhase('busy');
      phaseRef.current = 'busy';
      setDockMode('log');
      dockRef.current = 'log';
      try {
        if (item.healHp || item.healRatio) {
          const h = Math.min(maxHp - target.hp, item.healRatio ? Math.ceil(maxHp * item.healRatio) : (item.healHp ?? 0));
          target.hp += h;
          syncTeams();
          setVfx({
            id: seqRef.current.vfx++,
            kind: 'heal',
            mode: 'burst',
            color: '#22C55E',
            accent: '#A7F3D0',
            fromSide: 'player',
            toSide: 'player',
          });
          pushPopup('player', isActive ? `+${h} HP` : `${tName} +${h} HP`, 'heal');
          setLogText(`使用了【${item.name}】，${isActive ? '' : '后备伙伴'}【${tName}】回复了 ${h} 点体力（${target.hp}/${maxHp}）！`);
          if (isActive) checkLowHpTransition('player');
        } else if (item.cureStatus) {
          if (isActive) {
            pStatusRef.current = 'none';
            setPStatus('none');
            pSleepTurnsRef.current = 0;
          }
          setVfx({
            id: seqRef.current.vfx++,
            kind: 'heal',
            mode: 'burst',
            color: '#14B8A6',
            accent: '#99F6E4',
            fromSide: 'player',
            toSide: 'player',
          });
          pushPopup('player', '异常解除', 'heal');
          setLogText(`使用了【${item.name}】，【${tName}】的异常状态已解除！`);
        } else if (item.restorePp) {
          for (const sid of target.skillIds) {
            target.skillPps[sid] = Math.min(getSkill(sid).pp, (target.skillPps[sid] ?? getSkill(sid).pp) + item.restorePp);
          }
          syncTeams();
          setVfx({
            id: seqRef.current.vfx++,
            kind: 'buff',
            mode: 'burst',
            color: '#0EA5E9',
            accent: '#BAE6FD',
            fromSide: 'player',
            toSide: 'player',
          });
          pushPopup('player', isActive ? `PP +${item.restorePp}` : `${tName} PP +${item.restorePp}`, 'buff');
          setLogText(`使用了【${item.name}】，${isActive ? '' : '后备伙伴'}【${tName}】全部技能 PP +${item.restorePp}！`);
        }
        await wait(520);
        setVfx(null);
        await finishEnemyReplyTurn();
      } catch (err) {
        if (!(err instanceof AbortWaitError)) throw err;
      }
    },
    [checkLowHpTransition, consumeOneItem, costumeBonus, finishEnemyReplyTurn, getItemCount, pushPopup, showDockFeedback, syncTeams, wait],
  );

  const handleUseItem = useCallback(
    (item: ItemDef) => {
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
        const hasFaintedAlly = pTeamRef.current.some((ally) => ally.hp <= 0);
        const reasonMsg = item.restorePp
          ? '全队技能 PP 均已满！'
          : item.cureStatus
            ? '全队当前无异常状态！'
            : item.healHp || item.healRatio
              ? hasFaintedAlly
                ? '存活伙伴体力已满，倒下伙伴需先去治疗仪恢复！'
                : '全队当前体力已满！'
              : `全队当前均无法使用【${item.name}】！`;
        showDockFeedback(reasonMsg);
        return;
      }
      audio.playSfx('click');
      clearDockFeedback();
      setConfirmMasterBall(false);
      setHoveredItemId(null);
      setPendingTargetItem(item);
    },
    [canCatchNow, clearDockFeedback, costumeBonus, getItemCount, handleThrowBall, showDockFeedback],
  );

  const handleSwitchSprite = useCallback(
    async (targetIdx: number) => {
      const isForced = phaseRef.current === 'force_switch';
      if ((phaseRef.current !== 'input' && !isForced) || targetIdx === pIdxRef.current) return;
      const target = pTeamRef.current[targetIdx];
      if (!target || target.hp <= 0) return;
      audio.playSfx('ballOpen');
      setPhase('busy');
      phaseRef.current = 'busy';
      setDockMode('log');
      dockRef.current = 'log';
      setPendingTargetItem(null);
      setConfirmMasterBall(false);
      try {
        pIdxRef.current = targetIdx;
        setPIdx(targetIdx);
        pStatusRef.current = 'none';
        setPStatus('none');
        pSleepTurnsRef.current = 0;
        pStagesRef.current = { ...openingStages };
        setPStages(openingStages);
        pShieldRef.current = null;
        setPShield(null);
        prevLowHpRef.current.player = target.hp / Math.max(1, calcStats(target, costumeBonus).hp) <= LOW_HP_RATIO;
        setPAnim('enter');
        setLogText(`回来吧！换上【${spriteLabel(target)}】迎战！`);
        await wait(500);
        setPAnim('none');
        if (isForced) {
          turnRef.current += 1;
          setTurnCount(turnRef.current);
          enterPlayerInput(true);
        } else {
          await finishEnemyReplyTurn();
        }
      } catch (err) {
        if (!(err instanceof AbortWaitError)) throw err;
      }
    },
    [costumeBonus, enterPlayerInput, finishEnemyReplyTurn, openingStages, wait],
  );

  const handleEscape = useCallback(async () => {
    if (phaseRef.current !== 'input' || !canEscapeNow) return;
    audio.playSfx('click');
    setPhase('busy');
    phaseRef.current = 'busy';
    setDockMode('log');
    setLogText('撒腿开溜！安全离开了战斗！');
    try {
      await wait(420);
      openResultScreen('escape');
    } catch (err) {
      if (!(err instanceof AbortWaitError)) throw err;
    }
  }, [canEscapeNow, openResultScreen, wait]);

  // Countdown timer (paused in tutorials!)
  useEffect(() => {
    if (phase !== 'input' || !effectiveTimerEnabled || tutorialMode) return;
    const id = window.setInterval(() => {
      setTimerSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(id);
          const pCur = pTeamRef.current[pIdxRef.current];
          const first = pCur?.skillIds.find((s) => getSkillRemainingPp(pCur, s) > 0) ?? STRUGGLE_SKILL_ID;
          if (pCur && phaseRef.current === 'input') window.setTimeout(() => void handleUseSkill(first), 0);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [effectiveTimerEnabled, handleUseSkill, phase, tutorialMode]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape' && phaseRef.current === 'input' && dockRef.current === 'skills' && takeGentle()) {
        e.preventDefault();
        return;
      }
      if (e.key === 'Escape' && phaseRef.current === 'input' && (dockRef.current === 'items' || dockRef.current === 'party')) {
        e.preventDefault();
        audio.playSfx('click');
        clearDockFeedback();
        if (confirmMasterBall) {
          setConfirmMasterBall(false);
          return;
        }
        if (pendingTargetItem) {
          setPendingTargetItem(null);
          return;
        }
        setDockMode('skills');
        return;
      }
      if (e.key === ' ' || e.key === 'Enter') {
        if (phaseRef.current === 'intro') {
          e.preventDefault();
          skipIntro();
          return;
        }
        if (phaseRef.current === 'busy') {
          e.preventDefault();
          skipWaitRef.current?.();
          return;
        }
        if (phaseRef.current === 'result' && resultStep === 'summary') {
          e.preventDefault();
          advanceFromSummary();
          return;
        }
      }
      if (phaseRef.current === 'input' && dockRef.current === 'skills' && ['1', '2', '3', '4'].includes(e.key)) {
        const pCur = pTeamRef.current[pIdxRef.current];
        if (pCur) {
          const noPpLeft = !hasUsableSkillPp(pCur);
          const sid = pCur.skillIds[Number(e.key) - 1];
          if (noPpLeft && (sid || Number(e.key) === 1)) {
            e.preventDefault();
            void handleUseSkill(STRUGGLE_SKILL_ID);
          } else if (sid && getSkillRemainingPp(pCur, sid) > 0) {
            e.preventDefault();
            void handleUseSkill(sid);
          }
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [advanceFromSummary, clearDockFeedback, confirmMasterBall, handleUseSkill, pendingTargetItem, resultStep, skipIntro, takeGentle]);

  // Debug handle (supports both battleDebugRef and debugRef) — dead-code-eliminated when VITE_PROD_LOCKDOWN=1
  const buildDebugHandle = useCallback((): BattleDebugHandle | null => {
    if (import.meta.env.VITE_PROD_LOCKDOWN !== '1') {
      const makeSnap = (): BattleSnapshot => {
        const p = pTeamRef.current[pIdxRef.current] ?? pTeamRef.current[0];
        const e = eTeamRef.current[eIdxRef.current] ?? eTeamRef.current[0];
        const pMax = calcStats(p, costumeBonus).hp;
        const eMax = calcStats(e).hp;
        return {
          phase: phaseRef.current,
          dockMode: dockRef.current,
          turnCount: turnRef.current,
          weather: weatherRef.current,
          player: {
            uid: p.uid,
            speciesId: p.speciesId,
            name: spriteLabel(p),
            level: p.level,
            hp: p.hp,
            maxHp: pMax,
            hpRatio: p.hp / Math.max(1, pMax),
            injured: p.hp > 0 && p.hp / Math.max(1, pMax) <= LOW_HP_RATIO,
            status: pStatusRef.current,
            stages: { ...pStagesRef.current },
            isShiny: isSpriteShiny(p),
          },
          enemy: {
            uid: e.uid,
            speciesId: e.speciesId,
            name: spriteLabel(e),
            level: e.level,
            hp: e.hp,
            maxHp: eMax,
            hpRatio: e.hp / Math.max(1, eMax),
            injured: e.hp > 0 && e.hp / Math.max(1, eMax) <= LOW_HP_RATIO,
            status: eStatusRef.current,
            stages: { ...eStagesRef.current },
            isShiny: isSpriteShiny(e),
          },
          logText,
          timerSeconds: timerSec,
          timerEnabled: effectiveTimerEnabled,
        };
      };
      const forceSide = (side: 'player' | 'enemy', ratio = 0.22) => {
        const sp = side === 'player' ? pTeamRef.current[pIdxRef.current] : eTeamRef.current[eIdxRef.current];
        if (!sp) return;
        const max = calcStats(sp, side === 'player' ? costumeBonus : undefined).hp;
        sp.hp = Math.max(1, Math.floor(max * Math.max(0.05, Math.min(0.29, ratio))));
        syncTeams();
        checkLowHpTransition(side);
      };
      return {
        forcePlayerLowHp: (r = 0.22) => forceSide('player', r),
        forceEnemyLowHp: (r = 0.22) => forceSide('enemy', r),
        forceLowHp: (s = 'player', r = 0.22) => forceSide(s, r),
        skipIntro,
        setDockMode: (mode: DockMode) => {
          if (phaseRef.current === 'intro') skipIntro();
          setDockMode(mode);
          dockRef.current = mode;
        },
        triggerCapture: (ballId = 'ball_normal') => {
          if (phaseRef.current === 'intro') skipIntro();
          const it = ITEMS[ballId] ?? ITEMS.ball_normal;
          if (it) void handleThrowBall(it);
        },
        triggerVictory: () => {
          eTeamRef.current.forEach((e) => {
            if (e.hp > 0) {
              e.hp = 0;
              awardExpForEnemy(e, false);
            }
          });
          syncTeams();
          openResultScreen('win');
        },
        triggerDefeat: () => {
          pTeamRef.current.forEach((p) => {
            p.hp = 0;
          });
          syncTeams();
          openResultScreen('lose');
        },
        getSnapshot: makeSnap,
        getState: makeSnap,
      };
    }
    return null;
  }, [
    awardExpForEnemy,
    checkLowHpTransition,
    costumeBonus,
    effectiveTimerEnabled,
    handleThrowBall,
    logText,
    openResultScreen,
    skipIntro,
    syncTeams,
    timerSec,
  ]);

  useEffect(() => {
    if (import.meta.env.VITE_PROD_LOCKDOWN !== '1') {
      if (!battleDebugRef) return;
      battleDebugRef.current = buildDebugHandle();
      return () => {
        battleDebugRef.current = null;
      };
    }
    return undefined;
  }, [battleDebugRef, buildDebugHandle]);
  useImperativeHandle(
    debugRef,
    () =>
      import.meta.env.VITE_PROD_LOCKDOWN !== '1'
        ? (buildDebugHandle() as BattleDebugHandle)
        : (null as unknown as BattleDebugHandle),
    [buildDebugHandle],
  );

  const popSkillPrompt = useCallback(
    (replaceIdx: number | null) => {
      const head = skillQueue[0];
      if (head && replaceIdx !== null) {
        const sp = pTeamRef.current.find((m) => m.uid === head.uid);
        if (sp && replaceIdx >= 0 && replaceIdx < sp.skillIds.length) {
          const apply = (pet: SpriteInstance) => {
            pet.skillIds[replaceIdx] = head.newSkillId;
            pet.skillPps[head.newSkillId] = getSkill(head.newSkillId).pp;
          };
          apply(sp);
          captureReceipt.current?.updatePet(sp.uid, apply);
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
    },
    [commitFinish, evoQueue.length, skillQueue, syncTeams],
  );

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
      if (evoIntervalRef.current !== null) {
        window.clearInterval(evoIntervalRef.current);
        evoIntervalRef.current = null;
      }
      if (!mountedRef.current) return;
      const sp = pTeamRef.current.find((m) => m.uid === activeEvo.uid);
      let beforeStats: Stats | undefined;
      let afterStats: Stats | undefined;
      if (sp) {
        const apply = (pet: SpriteInstance) => evolveSprite(pet, activeEvo.toSpeciesId, costumeBonus);
        const res = apply(sp);
        captureReceipt.current?.updatePet(sp.uid, apply);
        beforeStats = res.before;
        afterStats = res.after;
        syncTeams();
        setPendingEvolveUids((prev) => prev.filter((u) => u !== sp.uid));
        const extra = res.newSkills.filter((sid) => !sp.skillIds.includes(sid) && sp.skillIds.length >= 4);
        if (extra.length > 0) {
          setSkillQueue((prev) => [
            ...prev,
            ...extra.map((sid) => ({ uid: sp.uid, spriteName: spriteLabel(sp), newSkillId: sid })),
          ]);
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
  const pIsShiny = isSpriteShiny(activePlayer);
  const eIsShiny = isSpriteShiny(activeEnemy);
  const pStats = calcStats(activePlayer, costumeBonus);
  const eStats = calcStats(activeEnemy);
  const pHpRatio = Math.max(0, Math.min(1, activePlayer.hp / Math.max(1, pStats.hp)));
  const eHpRatio = Math.max(0, Math.min(1, activeEnemy.hp / Math.max(1, eStats.hp)));

  const resolvedBattleBg = battleBackdrop(config.bgImage);

  // Pre-decode battle backdrop + party/enemy sprites into LRU assetCache so frame 1 paints with zero pop-in (LIVE-#37-2)
  useEffect(() => {
    const paths: string[] = [resolvedBattleBg];
    for (const s of [...initialPlayerTeam, ...initialEnemyTeam]) {
      const did = getDisplaySpeciesId(s);
      const shiny = isSpriteShiny(s);
      paths.push(getSpriteAssetPath(did, shiny));
      const hurt = getBattleHurtPath(did, shiny);
      if (hurt) paths.push(hurt);
    }
    void predecodeBatch(paths, 6);
  }, [initialEnemyTeam, initialPlayerTeam, resolvedBattleBg]);

  const resolveSpriteVisual = (displayId: string, isShiny: boolean, isLow: boolean): ResolvedVisual => {
    const sp = getSpecies(displayId);
    const hurtPath = isLow ? getBattleHurtPath(displayId, isShiny) : null;
    if (isLow && hurtPath && !failedHurtKeys[`${displayId}_${isShiny ? 's' : 'n'}`]) {
      return {
        src: getDecodedImage(hurtPath)?.currentSrc || assetUrl(hurtPath),
        hurtMode: 'custom',
        shinyFilter: undefined,
      };
    }
    const useFb = Boolean(failedShinyKeys[displayId]);
    const rawPath = useFb ? `./assets/sprites/${sp.spriteKey}.png` : getSpriteAssetPath(displayId, isShiny);
    return {
      src: getDecodedImage(rawPath)?.currentSrc || assetUrl(rawPath),
      hurtMode: isLow ? 'fallback' : 'none',
      shinyFilter: getSpriteShinyFilter(displayId, isShiny, useFb),
    };
  };

  const pVis = resolveSpriteVisual(pDisplayId, pIsShiny, activePlayer.hp > 0 && pHpRatio <= LOW_HP_RATIO);
  const eVis = resolveSpriteVisual(eDisplayId, eIsShiny, activeEnemy.hp > 0 && eHpRatio <= LOW_HP_RATIO);

  const battleItems = useMemo(
    () =>
      Object.values(ITEMS)
        .filter((it) => it.usableInBattle && (it.category !== 'ball' || canCatchNow))
        .sort(
          (a, b) =>
            (ITEM_ORDER.indexOf(a.id) === -1 ? 99 : ITEM_ORDER.indexOf(a.id)) -
            (ITEM_ORDER.indexOf(b.id) === -1 ? 99 : ITEM_ORDER.indexOf(b.id)),
        ),
    [canCatchNow],
  );

  const activeItemTab: BattleItemTab = !canCatchNow && itemTab === 'ball' ? 'heal' : itemTab;
  const itemTabs = useMemo<Array<{ id: BattleItemTab; label: string }>>(
    () =>
      canCatchNow
        ? [
            { id: 'ball', label: '精灵球' },
            { id: 'heal', label: '药水' },
            { id: 'status_pp', label: '状态/PP' },
          ]
        : [
            { id: 'heal', label: '药水' },
            { id: 'status_pp', label: '状态/PP' },
          ],
    [canCatchNow],
  );
  const tabItems = useMemo(() => battleItems.filter((it) => getItemBattleTab(it) === activeItemTab), [activeItemTab, battleItems]);
  const totalItemPages = Math.max(1, Math.ceil(tabItems.length / ITEM_PAGE_SIZE));
  const safeItemPage = Math.min(itemPage, totalItemPages - 1);
  const pagedItems = tabItems.slice(safeItemPage * ITEM_PAGE_SIZE, (safeItemPage + 1) * ITEM_PAGE_SIZE);
  const hoveredItem = hoveredItemId ? (ITEMS[hoveredItemId] ?? null) : null;

  const totalBallsLeft = ['ball_normal', 'ball_great', 'ball_ultra', 'ball_master'].reduce((a, id) => a + getItemCount(id), 0);
  const offerGentle = canChooseGentleStrike(config, {
    tutorial: Boolean(tutorialMode),
    temporary: Boolean(config.playerOverrideTeam?.length),
    opponents: enemyTeam.length,
    canThrow: canCatchNow && totalBallsLeft > 0,
  });
  const allPpsZero = !hasUsableSkillPp(activePlayer);
  const hoveredOrigSkill = hoveredSkillId ? getSkill(hoveredSkillId) : null;
  const hoveredSkill = hoveredOrigSkill ? (allPpsZero ? STRUGGLE_SKILL : hoveredOrigSkill) : null;
  const heroSpriteSrc = assetUrl(resolveHeroCostumeSprite(heroGender, heroCostumeId));
  const enemyPortraitRaw = config.enemyNpcKey
    ? getNpcAssetPath(config.enemyNpcKey)
    : getSpriteAssetPath(eDisplayId, eIsShiny);
  const enemyPortraitSrc = getDecodedImage(enemyPortraitRaw)?.currentSrc || assetUrl(enemyPortraitRaw);
  const selectedGain = mergedGains.find((g) => g.uid === selectedGainUid) ?? mergedGains[0] ?? null;
  const captureReady = tutorialMode === 'capture' && eHpRatio <= 0.55;

  const hexCount = tutorialMode === 'xiaowu' ? 1 : tutorialMode === 'capture' || isTwoHexDuel ? 2 : isThreeHexNoItems ? 3 : 4;
  // Clean non-clipping positions inside the right cedar-brass command deck (y: 18..140, inside top brass line y=10)
  const hexPos =
    tutorialMode === 'xiaowu'
      ? { fight: { left: 108, top: 46 }, items: { left: 158, top: 18 }, party: { left: 54, top: 80 }, escape: { left: 158, top: 80 } }
      : tutorialMode === 'capture'
        ? { fight: { left: 58, top: 46 }, items: { left: 156, top: 46 }, party: { left: 54, top: 80 }, escape: { left: 158, top: 80 } }
        : isTwoHexDuel
          ? { fight: { left: 58, top: 46 }, items: { left: 158, top: 18 }, party: { left: 156, top: 46 }, escape: { left: 158, top: 80 } }
          : isThreeHexNoItems
            ? { fight: { left: 26, top: 46 }, items: { left: 108, top: 18 }, party: { left: 108, top: 46 }, escape: { left: 190, top: 46 } }
            : { fight: { left: 54, top: 18 }, items: { left: 156, top: 18 }, party: { left: 54, top: 80 }, escape: { left: 156, top: 80 } };

  const battleBgSrc = getDecodedImage(resolvedBattleBg)?.currentSrc || assetUrl(resolvedBattleBg);

  function getItemBattleTab(it: ItemDef): BattleItemTab {
    if (it.battleCategory) return it.battleCategory;
    if (it.category === 'ball') return 'ball';
    if (it.cureStatus || it.restorePp) return 'status_pp';
    return 'heal';
  }

  return (
    <div
      data-battle-phase={phase}
      data-battle-mode={resolvedMode}
      data-hex-count={hexCount}
      className="battle-hd-stage"
      style={{ width: HD_WIDTH, height: HD_HEIGHT }}
    >
      {/* ==================== ARENA + PERSISTENT TRAUMA² SHAKE + CAMERA (GAME-1) ==================== */}
      <div ref={shakePivotRef} className="bf13-shake-pivot">
        <div
          className={`battle-hd-camera ${phase === 'intro' ? 'battle-hd-camera--intro' : ''}`}
          style={{
            transform: `translate(${camera.dx}px, ${camera.dy}px) scale(${camera.scale}) rotate(${camera.rot}deg)`,
          }}
        >
          <img
            src={battleBgSrc}
            alt=""
            draggable={false}
            onLoad={(e) => rememberDecodedImage(resolvedBattleBg, e.currentTarget)}
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
            style={{
              position: 'absolute',
              inset: -34,
              width: 'calc(100% + 68px)',
              height: 'calc(100% + 68px)',
              objectFit: 'cover',
              pointerEvents: 'none',
              transition: 'filter 90ms ease',
              filter: impactCrush ? 'brightness(0.46) saturate(1.18)' : 'brightness(0.92) saturate(1.06)',
            }}
          />

          {weather !== 'clear' && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                pointerEvents: 'none',
                background:
                  weather === 'sunny'
                    ? 'radial-gradient(ellipse at 50% 0%, rgba(255,212,96,0.22) 0%, transparent 62%)'
                    : weather === 'rain'
                      ? 'linear-gradient(180deg, rgba(24,72,130,0.26) 0%, transparent 72%)'
                      : weather === 'snow'
                        ? 'radial-gradient(ellipse at 50% 0%, rgba(186,244,255,0.22) 0%, transparent 65%)'
                        : weather === 'moon'
                          ? 'radial-gradient(ellipse at 70% 10%, rgba(92,68,178,0.28) 0%, transparent 65%)'
                          : 'linear-gradient(180deg, rgba(180,118,36,0.22) 0%, transparent 72%)',
              }}
            />
          )}

          {/* Native 1280x720 DPR>=2 Persistent Dynamic Weather, Clouds/Sunbeams & Elemental Particle Canvas */}
          <BattleArenaCanvas
            weather={weather}
            terrain={config.terrain}
            isBoss={isBossMode}
            vfx={vfx}
            playerFainting={pAnim === 'faint'}
            enemyFainting={eAnim === 'faint'}
            hitstopFrozen={hitstopFrozen}
            bgImage={resolvedBattleBg}
          />

          <BattlePlatform terrain={config.terrain} x={LEFT_DISC.x} y={LEFT_DISC.y} side="left" />
          <BattlePlatform terrain={config.terrain} x={RIGHT_DISC.x} y={RIGHT_DISC.y} side="right" />

          {phase === 'intro' && introStage === 'throw' && (
            <img
              src={heroSpriteSrc}
              alt={playerName}
              draggable={false}
              style={{
                position: 'absolute',
                left: LEFT_DISC.x - 138,
                bottom: HD_HEIGHT - LEFT_DISC.y - 8,
                height: 186,
                objectFit: 'contain',
                pointerEvents: 'none',
                zIndex: 8,
                filter: 'drop-shadow(0 8px 8px rgba(0,0,0,0.6))',
              }}
            />
          )}
          {introBallArc && (
            <div
              style={{
                position: 'absolute',
                left: LEFT_DISC.x - 20,
                top: LEFT_DISC.y - 144,
                animation: 'healBallDrop 320ms cubic-bezier(0.22,1,0.36,1)',
                zIndex: 12,
                pointerEvents: 'none',
              }}
            >
              <SpriteBallIcon size={40} variant="normal" />
            </div>
          )}

          {playerVisible && (
            <FighterSprite
              side="player"
              speciesId={pDisplayId}
              disc={LEFT_DISC}
              name={spriteLabel(activePlayer)}
              isShiny={pIsShiny}
              visual={pVis}
              anim={pAnim}
              hitstopFrozen={hitstopFrozen}
              onError={() => {
                if (pVis.hurtMode === 'custom') {
                  setFailedHurtKeys((m) => ({ ...m, [`${pDisplayId}_${pIsShiny ? 's' : 'n'}`]: true }));
                } else if (pIsShiny && !failedShinyKeys[pDisplayId]) {
                  setFailedShinyKeys((m) => ({ ...m, [pDisplayId]: true }));
                }
              }}
            />
          )}
          {!enemyHiddenByBall && (
            <FighterSprite
              side="enemy"
              speciesId={eDisplayId}
              disc={RIGHT_DISC}
              name={spriteLabel(activeEnemy)}
              isShiny={eIsShiny}
              visual={eVis}
              anim={eAnim}
              hitstopFrozen={hitstopFrozen}
              absorbing={enemyAbsorbing}
              hologram={config.hologramEnemy}
              onError={() => {
                if (eVis.hurtMode === 'custom') {
                  setFailedHurtKeys((m) => ({ ...m, [`${eDisplayId}_${eIsShiny ? 's' : 'n'}`]: true }));
                } else if (eIsShiny && !failedShinyKeys[eDisplayId]) {
                  setFailedShinyKeys((m) => ({ ...m, [eDisplayId]: true }));
                }
              }}
            />
          )}

          <BattleVfxLayer vfx={vfx} />
          {captureVis && <CaptureBallSvg visual={captureVis} />}
        </div>
      </div>

      {/* Boss Crimson-Gold Lightning Rim */}
      {isBossMode && <div className="battle-hd-boss-rim" aria-hidden="true" />}

      {/* Impact vignette & brief warm-white flash */}
      <div className={`battle-impact-vignette ${impactCrush ? 'active' : ''}`} />
      {impactFlash && (
        <div style={{ position: 'absolute', inset: 0, background: '#FFF7DB', opacity: 0.12, pointerEvents: 'none', zIndex: 16 }} />
      )}

      {/* Parabolic Arc-Physics 2013 Comic Pop-Art Floating Damage Numbers */}
      {popups.map((p) => {
        const badgeCls =
          p.tone === 'crit'
            ? 'bf13-dmg-badge--crit'
            : p.tone === 'strong'
              ? 'bf13-dmg-badge--strong'
              : p.tone === 'weak'
                ? 'bf13-dmg-badge--weak'
                : p.tone === 'immune'
                  ? 'bf13-dmg-badge--immune'
                  : '';
        return (
          <div
            key={p.id}
            ref={(el) => {
              if (el) popupElsRef.current.set(p.id, el);
              else popupElsRef.current.delete(p.id);
            }}
            className="battle-hd-arc-dmg tabular"
            style={{
              transform: `translate3d(${p.startX}px, ${p.startY}px, 0) translate(-50%, -50%) scale(1.4)`,
            }}
          >
            <div className="bf13-dmg-wrap">
              {p.badgeText && (
                <span className={`bf13-dmg-badge ${badgeCls}`}>{p.badgeText}</span>
              )}
              <span className={`bf13-dmg-num bf13-dmg-num--${p.tone}`}>{p.text}</span>
            </div>
          </div>
        );
      })}

      {/* ==================== TOP TWIN CEDAR-WOOD & GOLD HP BARS ==================== */}
      <BattleTopHud
        activePlayer={activePlayer}
        activeEnemy={activeEnemy}
        pSpecies={pSpecies}
        eSpecies={eSpecies}
        pDisplayId={pDisplayId}
        eDisplayId={eDisplayId}
        pMaxHp={pStats.hp}
        pHpRatio={pHpRatio}
        eHpRatio={eHpRatio}
        playerTeam={playerTeam}
        enemyTeam={enemyTeam}
        weather={weather}
        turnCount={turnCount}
        speedMult={speedMult}
        onToggleSpeed={() => {
          audio.playSfx('cardSnap');
          const next = cycleBattleSpeed(speedRef.current);
          speedRef.current = next;
          setSpeedMult(next);
          rememberBattleSpeed(next);
        }}
        effectiveTimerEnabled={effectiveTimerEnabled}
        showTimerToggle={!tutorialMode && config.forcedTimerEnabled === undefined}
        onToggleTimer={() => {
          audio.playSfx('cardSnap');
          if (onToggleTimer) onToggleTimer();
          else setLocalTimerOn((v) => !v);
        }}
        isGymRestricted={isGymRestricted}
        isBossMode={isBossMode}
        resolvedMode={resolvedMode}
        spriteLabel={spriteLabel}
      />

      {/* Floating Left & Right Stat-Stage / Status / Weather Pills */}
      <BuffChipColumn
        side="player"
        status={pStatus}
        shield={pShield}
        stages={pStages}
        blessed={openingStages.atk > 0 && activePlayer.hp > 0}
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

      {/* Giant Fiery Center Countdown (640, 256) — outer centering wrapper prevents pulseRing clobbering translate */}
      {phase === 'input' && effectiveTimerEnabled && !tutorialMode && (
        <div
          aria-live="off"
          style={{
            position: 'absolute',
            left: 640,
            top: 256,
            transform: 'translate(-50%,-50%)',
            pointerEvents: 'none',
            zIndex: 17,
          }}
        >
          <div
            style={{
              animation: timerSec <= 5 ? 'pulseRing 0.65s ease-in-out infinite' : undefined,
            }}
          >
            <svg width="124" height="94" viewBox="0 0 110 84" aria-hidden="true">
              <defs>
                <linearGradient id="fieryTimerGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={timerSec <= 5 ? '#FFE299' : '#FFF7A8'} />
                  <stop offset="48%" stopColor={timerSec <= 5 ? '#FF4D2E' : '#FFA51E'} />
                  <stop offset="100%" stopColor={timerSec <= 5 ? '#B80C0C' : '#E03E08'} />
                </linearGradient>
              </defs>
              <text
                x="55"
                y="64"
                textAnchor="middle"
                fontSize="58"
                fontWeight="900"
                stroke="#FFFBE6"
                strokeWidth="12"
                strokeLinejoin="round"
                fill="#FFFBE6"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {timerSec}
              </text>
              <text
                x="55"
                y="64"
                textAnchor="middle"
                fontSize="58"
                fontWeight="900"
                stroke={timerSec <= 5 ? '#5E0606' : '#521802'}
                strokeWidth="6.5"
                strokeLinejoin="round"
                fill="url(#fieryTimerGrad)"
                paintOrder="stroke fill"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {timerSec}
              </text>
            </svg>
          </div>
        </div>
      )}

      {/* Crisp Brief 2013「轮到你啦！」Turn Stamp Banner */}
      {showTurnBanner && (
        <div key={turnBannerKey} className="bf13-turn-stamp-anchor">
          <div
            className="bf13-turn-stamp"
            style={{ animationDuration: `${Math.round(600 / speedMult)}ms` }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style={{ transform: 'skewX(12deg)' }}>
              <polygon points="8,1 15,8 8,15 1,8" fill="#FFF8B8" stroke="#1E0B03" strokeWidth="1.8" />
            </svg>
            <span className="bf13-turn-stamp-txt">轮到你啦！</span>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style={{ transform: 'skewX(12deg)' }}>
              <polygon points="8,1 15,8 8,15 1,8" fill="#FFF8B8" stroke="#1E0B03" strokeWidth="1.8" />
            </svg>
          </div>
        </div>
      )}

      {/* Xiaowu Tutorial Spotlight Banner */}
      {tutorialMode && phase === 'input' && (
        <div style={{ position: 'absolute', left: 22, bottom: 152, zIndex: 24, display: 'flex', alignItems: 'center', gap: 10, maxWidth: 820 }}>
          <div
            style={{
              width: 54,
              height: 54,
              borderRadius: '50%',
              background: 'radial-gradient(circle at 35% 30%,#FFEFA8,#D9851C)',
              border: '2.5px solid #1E0B03',
              boxShadow: '0 3px 0 #1E0B03',
              overflow: 'hidden',
              flexShrink: 0,
            }}
          >
            <img
              src={assetUrl(getNpcAssetPath('xiaowu'))}
              alt="小武"
              draggable={false}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                objectPosition: '50% 6%',
                transform: 'scale(1.12)',
              }}
            />
          </div>
          <div className="parchment-box" style={{ padding: '8px 16px', display: 'flex', alignItems: 'center', gap: 12, fontSize: 14, fontWeight: 900, lineHeight: 1.35 }}>
            <span>
              <strong style={{ color: '#A33307' }}>小武：</strong>
              {tutorialMode === 'xiaowu'
                ? '点下方【战斗】再选带「强」字的技能，双倍伤害超痛！'
                : captureReady
                  ? '好机会！快点右边【道具】，扔出红白三角精灵球收服它！'
                  : '先用技能把对手打到半血以下吧！（放心，不会打晕它哦！）'}
            </span>
            {onSkipTutorial && (
              <button
                type="button"
                onClick={() => {
                  audio.playSfx('click');
                  onSkipTutorial();
                }}
                style={{
                  padding: '2px 10px',
                  fontSize: 12,
                  fontWeight: 800,
                  color: '#633410',
                  background: 'rgba(255,250,224,0.85)',
                  border: '1.5px solid #8A5416',
                  borderRadius: 5,
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                跳过指引
              </button>
            )}
          </div>
        </div>
      )}

      {/* Opaque Skill Tooltip on Hover — clears Xiaowu Guide Bar cleanly (GAME-9) */}
      {phase === 'input' && dockMode === 'skills' && hoveredSkill && (() => {
        const idx = hoveredSkillId ? Math.max(0, activePlayer.skillIds.indexOf(hoveredSkillId)) : 0;
        const left = Math.max(24, Math.min(720, 148 + idx * 230 - 125));
        const isDmg = hoveredSkill.category === '物理' || hoveredSkill.category === '特殊';
        const eff = !allPpsZero && isDmg ? getTypeEffectiveness(hoveredSkill.type, eSpecies.types) : null;
        const tipPpCur =
          hoveredOrigSkill && hoveredOrigSkill.id !== STRUGGLE_SKILL_ID
            ? getSkillRemainingPp(activePlayer, hoveredOrigSkill.id)
            : 0;
        const tipPpMax = hoveredOrigSkill ? hoveredOrigSkill.pp : STRUGGLE_SKILL.pp;
        return (
          <div
            data-testid="battle-skill-tooltip"
            className="bf13-skill-tooltip"
            style={{
              left,
              bottom: tutorialMode ? 228 : 148,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
              <span style={{ fontSize: 16, fontWeight: 900, color: '#FFE45E' }}>{hoveredSkill.name}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <ElementBadge type={hoveredSkill.type} size={20} />
                <span style={{ fontSize: 12.5, fontWeight: 800, color: '#F5D9A6' }}>{hoveredSkill.category}</span>
              </span>
            </div>
            <div
              className="tabular"
              style={{
                display: 'flex',
                gap: 10,
                fontSize: 12.5,
                fontWeight: 800,
                color: '#FFE4A3',
                borderBottom: '1px solid rgba(248, 211, 106, 0.42)',
                paddingBottom: 4,
                marginBottom: 5,
              }}
            >
              <span>威力 {hoveredSkill.power > 0 ? hoveredSkill.power : '无'}</span>
              <span>命中 {hoveredSkill.accuracy >= 999 || hoveredSkill.accuracy <= 0 ? '必中' : `${hoveredSkill.accuracy}%`}</span>
              <span>
                PP {tipPpCur}/{tipPpMax}
              </span>
            </div>
            <div style={{ fontSize: 13, lineHeight: 1.4, color: '#FFF7E8' }}>{hoveredSkill.description}</div>
            {eff && eff.tag !== 'normal' && (
              <div
                style={{
                  marginTop: 5,
                  fontSize: 12.5,
                  fontWeight: 900,
                  color: eff.tag === 'strong' ? '#FF9A3D' : eff.tag === 'weak' ? '#4ADE80' : '#D4B5FF',
                }}
              >
                {eff.tag === 'strong'
                  ? `对【${spriteLabel(activeEnemy)}】${eff.mult}× 克制！`
                  : eff.tag === 'weak'
                    ? `对【${spriteLabel(activeEnemy)}】${eff.mult}× 微弱`
                    : '属性无效 · 固定造成 1 点伤害'}
              </div>
            )}
          </div>
        );
      })()}

      {/* Opaque Parchment Item Tooltip on Hover inside Battle Item Dock */}
      {phase === 'input' && dockMode === 'items' && !pendingTargetItem && !confirmMasterBall && hoveredItem && (() => {
        const idx = Math.max(0, pagedItems.findIndex((x) => x.id === hoveredItem.id));
        const left = Math.max(28, Math.min(680, 140 + idx * 158));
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
          <div
            data-testid="battle-item-tooltip"
            className="bf13-item-tooltip"
            style={{
              left,
              bottom: tutorialMode ? 228 : 148,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 3 }}>
              <span style={{ fontSize: 14.5, fontWeight: 900 }}>{hoveredItem.name}</span>
              <span
                style={{
                  padding: '1px 7px',
                  borderRadius: 4,
                  fontSize: 12,
                  fontWeight: 900,
                  background: '#2A1205',
                  color: isBall ? '#FFE878' : '#86EFAC',
                }}
              >
                {getItemShortEffectKid(hoveredItem)}
              </span>
            </div>
            <div style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.38, color: '#3E1C07' }}>{hoveredItem.description}</div>
            {catchEst !== null && (
              <div style={{ marginTop: 4, fontSize: 12, fontWeight: 900, color: catchEst >= 0.99 ? '#6D28D9' : '#9A3412' }}>
                {catchEst >= 0.99
                  ? '当前必定命中收服！'
                  : `当前预计捕获率：约 ${Math.round(catchEst * 100)}%（压低血量更高）`}
              </div>
            )}
          </div>
        );
      })()}

      {/* Master Ball 1-Tap Inline Confirm Bubble — outer centering wrapper prevents modalPop clobbering translateX */}
      {phase === 'input' && dockMode === 'items' && confirmMasterBall && ITEMS.ball_master && (
        <div
          style={{
            position: 'absolute',
            left: 496,
            bottom: 134,
            transform: 'translateX(-50%)',
            zIndex: 32,
          }}
        >
          <div
            role="alertdialog"
            aria-label="确认抛出大师精灵球"
            data-testid="master-ball-confirm"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '8px 16px',
              borderRadius: 10,
              background: 'linear-gradient(180deg, #4A186E 0%, #260B3B 100%)',
              border: '2.5px solid #FFE45E',
              boxShadow: '0 0 0 2px #1E0B03, 0 8px 18px rgba(0,0,0,0.72)',
              whiteSpace: 'nowrap',
              animation: 'modalPop 180ms cubic-bezier(0.34,1.56,0.64,1)',
            }}
          >
            <ItemSpriteIcon itemId="ball_master" size={34} glow alt="大师精灵球" />
            <span style={{ fontSize: 14.5, fontWeight: 900, color: '#FFF8DC', textShadow: '0 1.5px 0 #1E0B03' }}>
              确定抛出大师精灵球（必定命中）？
            </span>
            <button
              type="button"
              className="battle-hd-btn-slant"
              onClick={() => void handleThrowBall(ITEMS.ball_master)}
              style={{ padding: '4px 14px', minHeight: 28, fontSize: 13 }}
            >
              确认抛出
            </button>
            <button
              type="button"
              className="battle-hd-btn-slant battle-hd-btn-slant--bronze"
              onClick={() => {
                audio.playSfx('click');
                setConfirmMasterBall(false);
              }}
              style={{ padding: '4px 12px', minHeight: 28, fontSize: 13 }}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {/* Inline Dock Feedback Pill — outer centering wrapper prevents modalPop clobbering translateX */}
      {dockFeedback && phase === 'input' && (
        <div
          style={{
            position: 'absolute',
            left: 496,
            bottom: confirmMasterBall ? 192 : 134,
            transform: 'translateX(-50%)',
            zIndex: 33,
            pointerEvents: 'none',
          }}
        >
          <div
            role="status"
            aria-live="polite"
            data-testid="battle-dock-feedback"
            style={{
              padding: '6px 18px',
              borderRadius: 999,
              background: 'linear-gradient(180deg, #8A1E0E 0%, #4A0D05 100%)',
              border: '2px solid #FFE474',
              boxShadow: '0 0 0 2px #1E0B03, 0 5px 12px rgba(0,0,0,0.65)',
              color: '#FFF9E2',
              fontSize: 13.5,
              fontWeight: 900,
              whiteSpace: 'nowrap',
              animation: 'modalPop 160ms cubic-bezier(0.22,1,0.36,1)',
            }}
          >
            {dockFeedback}
          </div>
        </div>
      )}

      {offerGentle && phase === 'input' && dockMode === 'skills' && (
        <CaptureChoice
          hp={activeEnemy.hp}
          armed={armed}
          onToggle={toggleGentle}
          onChooseBall={() => {
            setHoveredSkillId(null);
            setItemTab('ball');
            setItemPage(0);
            setDockMode('items');
          }}
        />
      )}

      {/* ==================== BOTTOM CEDAR-WOOD & GOLD COMMAND DECK (hidden during Victory/Defeat plaques) ==================== */}
      {phase !== 'result' && (
        <BattleCommandDeck
        phase={phase}
        dockMode={dockMode}
        setDockMode={setDockMode}
        activePlayer={activePlayer}
        playerTeam={playerTeam}
        pIdx={pIdx}
        pStatus={pStatus}
        eSpecies={eSpecies}
        eStatus={eStatus}
        eHpRatio={eHpRatio}
        eMaxHp={eStats.hp}
        activeEnemy={activeEnemy}
        allPpsZero={allPpsZero}
        tutorialMode={tutorialMode}
        costumeBonus={costumeBonus}
        canUseItemsNow={canUseItemsNow}
        canSwitchNow={canSwitchNow}
        showEscapeHex={showEscapeHex}
        canEscapeNow={canEscapeNow}
        canCatchNow={canCatchNow}
        captureReady={captureReady}
        hexPos={hexPos}
        logText={logText}
        onSkipIntroOrWait={() => (phaseRef.current === 'intro' ? skipIntro() : skipWaitRef.current?.())}
        onUseSkill={(sid) => void handleUseSkill(sid)}
        setHoveredSkillId={setHoveredSkillId}
        onSwitchSprite={(idx) => void handleSwitchSprite(idx)}
        onEscape={() => void handleEscape()}
        itemTabs={itemTabs}
        activeItemTab={activeItemTab}
        setItemTab={setItemTab}
        pagedItems={pagedItems}
        totalItemPages={totalItemPages}
        safeItemPage={safeItemPage}
        setItemPage={setItemPage}
        getItemCount={getItemCount}
        setHoveredItemId={setHoveredItemId}
        pendingTargetItem={pendingTargetItem}
        setPendingTargetItem={setPendingTargetItem}
        setConfirmMasterBall={setConfirmMasterBall}
        clearDockFeedback={clearDockFeedback}
        onUseItem={handleUseItem}
        onApplyItemToAlly={(it, idx) => void handleApplyItemToAlly(it, idx)}
        totalBallsLeft={totalBallsLeft}
        onClaimTutorialBalls={() => {
          audio.playSfx('coin');
          bonusBallsRef.current += 3;
          setBonusTutorialBalls(bonusBallsRef.current);
        }}
        battlePotionImgFailed={battlePotionImgFailed}
        setBattlePotionImgFailed={setBattlePotionImgFailed}
        resolveSpriteVisual={resolveSpriteVisual}
        spriteLabel={spriteLabel}
      />
      )}

      {/* ==================== CINEMATIC ULTIMATE CUT-IN ==================== */}
      <BattleUltimateCutIn cutIn={ultimateCutIn} />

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

      {/* ==================== PHASE A: VS SPLIT CLASH BANNER (Wild & Boss) ==================== */}
      {phase === 'intro' && introStage === 'vs' && (
        <div
          onClick={skipIntro}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') skipIntro();
          }}
          style={{ position: 'absolute', inset: 0, zIndex: 40, cursor: 'pointer', overflow: 'hidden', background: 'rgba(10,4,2,0.56)' }}
        >
          {isBossMode && (
            <div className="battle-hd-boss-banner">
              {resolvedMode === 'gym' ? '道馆首领挑战 · 全力迎战' : '传说首领降临 · 全力迎战'}
            </div>
          )}

          <div
            style={{
              position: 'absolute',
              left: 0,
              top: 158,
              width: 716,
              height: 274,
              paddingLeft: 56,
              gap: 24,
              background: 'linear-gradient(135deg,#52F3FF 0%,#11DDEF 48%,#078AB5 100%)',
              borderTop: '4px solid #1E0B03',
              borderBottom: '4px solid #1E0B03',
              clipPath: 'polygon(0 0,100% 0,84% 100%,0 100%)',
              animation: 'vsCyanIn 280ms cubic-bezier(0.22,1,0.36,1) forwards',
              display: 'flex',
              alignItems: 'center',
            }}
          >
            <img
              src={heroSpriteSrc}
              alt={playerName}
              draggable={false}
              style={{ height: 242, objectFit: 'contain', filter: 'drop-shadow(0 6px 0 rgba(10,32,48,0.45))' }}
            />
            <div>
              <div style={{ fontSize: 13, fontWeight: 900, color: '#06324A', letterSpacing: '0.06em' }}>训练师出战</div>
              <div style={{ fontSize: 34, fontWeight: 900, color: '#FFF', textShadow: '1.75px 0 0 #072940, -1.75px 0 0 #072940, 0 1.75px 0 #072940, 0 -1.75px 0 #072940, 1.4px 1px 0 #072940, -1.4px 1px 0 #072940, 1.4px -1px 0 #072940, -1.4px -1px 0 #072940, 0 2px 3px rgba(7,41,64,0.75)' }}>
                {playerName}
              </div>
              <div style={{ fontSize: 15, fontWeight: 900, color: '#FFF6B8', textShadow: '0 2px 0 #072940' }}>
                首发 · {spriteLabel(activePlayer)} Lv.{activePlayer.level}
              </div>
            </div>
          </div>

          <div
            style={{
              position: 'absolute',
              right: 0,
              top: 256,
              width: 716,
              height: 274,
              paddingRight: 56,
              gap: 24,
              background: isBossMode
                ? 'linear-gradient(135deg,#FF9E2C 0%,#DC2626 52%,#6E0B04 100%)'
                : 'linear-gradient(135deg,#FF7F2A 0%,#E84109 52%,#991704 100%)',
              borderTop: '4px solid #1E0B03',
              borderBottom: '4px solid #1E0B03',
              clipPath: 'polygon(16% 0,100% 0,100% 100%,0 100%)',
              animation: 'vsOrangeIn 280ms cubic-bezier(0.22,1,0.36,1) forwards',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
            }}
          >
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 13, fontWeight: 900, color: '#FFE499', letterSpacing: '0.08em' }}>
                {resolvedMode === 'gym'
                  ? '道馆挑战'
                  : resolvedMode === 'boss' || resolvedMode === 'legend'
                    ? '传说对决'
                    : resolvedMode === 'wild'
                      ? '野生遭遇'
                      : '竞技对决'}
              </div>
              <div style={{ fontSize: 32, fontWeight: 900, color: '#FFF', textShadow: '1.75px 0 0 #420B02, -1.75px 0 0 #420B02, 0 1.75px 0 #420B02, 0 -1.75px 0 #420B02, 1.4px 1px 0 #420B02, -1.4px 1px 0 #420B02, 1.4px -1px 0 #420B02, -1.4px -1px 0 #420B02, 0 2px 3px rgba(66,11,2,0.75)' }}>
                {config.enemyTrainerName ?? spriteLabel(activeEnemy)}
              </div>
              <div style={{ fontSize: 15, fontWeight: 900, color: '#FFF2A8', textShadow: '0 2px 0 #420B02' }}>
                {spriteLabel(activeEnemy)} Lv.{activeEnemy.level}
              </div>
            </div>
            <img
              src={enemyPortraitSrc}
              alt={config.enemyTrainerName ?? spriteLabel(activeEnemy)}
              draggable={false}
              style={{
                height: 242,
                maxWidth: 224,
                objectFit: 'contain',
                transform: config.enemyNpcKey ? undefined : 'scaleX(-1)',
                filter: 'drop-shadow(0 6px 0 rgba(56,10,2,0.5))',
              }}
            />
          </div>

          <div style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%,-50%)', zIndex: 42 }}>
            <svg
              width="244"
              height="210"
              viewBox="0 0 210 180"
              aria-hidden="true"
              style={{ animation: 'vsBoltPop 320ms cubic-bezier(0.34,1.56,0.64,1) forwards' }}
            >
              <defs>
                <linearGradient id="vsGoldGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FFFDE0" />
                  <stop offset="46%" stopColor="#FFE14D" />
                  <stop offset="100%" stopColor="#E66408" />
                </linearGradient>
              </defs>
              <polygon
                points="128,4 74,78 112,80 68,176 144,92 106,88"
                fill="#FFE85E"
                stroke="#1E0B03"
                strokeWidth="5"
                strokeLinejoin="round"
              />
              <text
                x="105"
                y="120"
                textAnchor="middle"
                fontSize="82"
                fontWeight="900"
                fontStyle="italic"
                fill="url(#vsGoldGrad)"
                stroke="#1E0B03"
                strokeWidth="12"
                paintOrder="stroke fill"
                strokeLinejoin="round"
              >
                VS
              </text>
            </svg>
          </div>
        </div>
      )}

      {/* ==================== POST-BATTLE SUMMARY: 2013 FLAME-GOLD PLAQUES ==================== */}
      {phase === 'result' && resultStep === 'summary' && outcome && (
        <div
          data-testid={`battle-result-${outcome}`}
          className="bf13-result-scrim"
        >
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: 2,
              background: 'linear-gradient(90deg, rgba(255,211,79,0.18) 0%, #FFD34F 22%, #FFF5BE 50%, #FFD34F 78%, rgba(255,211,79,0.18) 100%)',
              pointerEvents: 'none',
            }}
          />

          {outcome === 'lose' ? (() => {
            const counterTypes = rankCounterTypesForTactics(eSpecies.types, getBestCounterTypes(eSpecies.types));
            const topCounters = counterTypes.slice(0, 3);
            const primaryCounter = topCounters[0];
            const bestMult = primaryCounter ? getTypeEffectiveness(primaryCounter, eSpecies.types).mult : 2;
            const rec = pickRecommendedCounter(eSpecies.types, counterTypes, playerTeam, storage, activePlayer.uid);
            const primaryShort = primaryCounter ? `${TYPE_META[primaryCounter].short}系` : '克制';
            return (
              <div
                className="battle-hd-overlay-wrap bf13-plaque-shell"
                role="dialog"
                aria-modal="true"
                aria-label="战术分析"
                data-testid="defeat-tactics-modal"
                style={{ width: 656 }}
              >
                <div className="bf13-crest-ribbon bf13-crest-ribbon--defeat">
                  <HandPaintedIcon name="shield" size={24} color="#FFE878" />
                  <span className="bf13-crest-title">战术分析</span>
                  <span className="bf13-crest-sub">战术复盘 · 下次必胜</span>
                </div>

                <GhibliFrame variant="crimson_gold" className="battle-hd-overlay-card" style={{ width: '100%', padding: '16px 22px 14px' }}>
                  <div style={{ position: 'relative', zIndex: 2, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div
                      data-testid="tactics-equation"
                      style={{
                        alignSelf: 'center',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '5px 18px',
                        borderRadius: 999,
                        background: 'linear-gradient(180deg, #2D0D04 0%, #190602 100%)',
                        border: '2px solid #F5B025',
                        boxShadow: 'inset 0 1px 0 rgba(255,232,140,0.28), 0 2.5px 0 #1E0B03',
                        flexWrap: 'wrap',
                        justifyContent: 'center',
                      }}
                    >
                      {topCounters.length > 0 ? (
                        topCounters.map((ct) => {
                          const m = getTypeEffectiveness(ct, eSpecies.types).mult;
                          return (
                            <span key={ct} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                              <ElementBadge type={ct} size={22} />
                              <span style={{ fontSize: 13.5, fontWeight: 900, color: '#FFE885' }}>
                                {TYPE_META[ct].short}系{m >= 4 ? '(4×)' : ''}
                              </span>
                            </span>
                          );
                        })
                      ) : (
                        <span style={{ fontSize: 13.5, fontWeight: 900, color: '#FFE885' }}>高威力克制</span>
                      )}
                      <span
                        style={{
                          padding: '1px 9px',
                          borderRadius: 4,
                          fontSize: 12.5,
                          fontWeight: 900,
                          background: 'linear-gradient(180deg, #FF6A1A, #C92606)',
                          color: '#FFFDF5',
                          border: '1.5px solid #FFE875',
                        }}
                      >
                        (克) →
                      </span>
                      {eSpecies.types.map((et) => (
                        <span key={et} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          <ElementBadge type={et} size={22} />
                          <span style={{ fontSize: 13.5, fontWeight: 900, color: '#FCA5A5' }}>{TYPE_META[et].short}系</span>
                        </span>
                      ))}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)', gap: 14, alignItems: 'center' }}>
                      <div
                        style={{
                          padding: '12px 12px 10px',
                          borderRadius: 9,
                          background: 'linear-gradient(180deg, rgba(64,26,10,0.92) 0%, rgba(30,10,4,0.96) 100%)',
                          border: '2px solid #F5B025',
                          boxShadow: 'inset 0 1px 0 rgba(255,232,140,0.26)',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: 5,
                          minWidth: 0,
                          textAlign: 'center',
                        }}
                      >
                        <span
                          style={{
                            padding: '1px 10px',
                            borderRadius: 999,
                            fontSize: 12,
                            fontWeight: 900,
                            background: rec?.source === 'party' ? '#166534' : rec?.source === 'storage' ? '#1D4ED8' : '#9A3412',
                            color: '#FFFDF2',
                            border: '1px solid #FFE875',
                          }}
                        >
                          {rec?.source === 'party' ? '替补克星推荐' : rec?.source === 'storage' ? '仓库已有克星' : `推荐收服${primaryShort}克星`}
                        </span>
                        {rec && (
                          <>
                            <BattleModalSprite
                              speciesId={rec.displaySpeciesId}
                              isShiny={rec.isShiny}
                              alt={rec.name}
                              extraFilter="drop-shadow(0 4px 5px rgba(0,0,0,0.6))"
                              style={{ width: 88, height: 88, objectFit: 'contain' }}
                            />
                            <div style={{ display: 'flex', alignItems: 'center', gap: 5, justifyContent: 'center', flexWrap: 'wrap' }}>
                              <span style={{ fontSize: 15.5, fontWeight: 900, color: '#FFE885' }}>{rec.name}</span>
                              {rec.level !== undefined && (
                                <span className="tabular" style={{ fontSize: 13.5, fontWeight: 900, color: '#46B4FF' }}>
                                  Lv.{rec.level}
                                </span>
                              )}
                            </div>
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              {rec.types.map((t) => (
                                <ElementBadge key={t} type={t} size={20} />
                              ))}
                              {rec.crownGrade !== undefined && (
                                <CrownStrip quality={rec.crownGrade} isShiny={rec.isShiny} size={13} showEmpty={false} />
                              )}
                            </div>
                            <div style={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.35, color: '#F5DFBA' }}>{rec.tip}</div>
                          </>
                        )}
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5 }}>
                        <div
                          style={{
                            padding: '6px 12px',
                            borderRadius: 999,
                            background: 'radial-gradient(circle, rgba(255,196,46,0.34) 0%, rgba(168,48,6,0.12) 72%, transparent 100%)',
                            fontSize: 24,
                            fontWeight: 900,
                            fontStyle: 'italic',
                            color: '#FFE65E',
                            textShadow: '1.6px 0 0 #4A1002, -1.6px 0 0 #4A1002, 0 1.6px 0 #4A1002, 0 -1.6px 0 #4A1002, 1.2px 0.9px 0 #4A1002, -1.2px 0.9px 0 #4A1002, 1.2px -0.9px 0 #4A1002, -1.2px -0.9px 0 #4A1002',
                            filter: 'drop-shadow(0 0 10px rgba(255,168,28,0.88))',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          &raquo; 克 &raquo;
                        </div>
                        <span
                          className="tabular"
                          style={{
                            padding: '2px 9px',
                            borderRadius: 4,
                            fontSize: 12.5,
                            fontWeight: 900,
                            background: '#C92606',
                            color: '#FFFDF5',
                            border: '1.5px solid #FFE875',
                          }}
                        >
                          {bestMult}× 伤害
                        </span>
                      </div>

                      <div
                        style={{
                          padding: '12px 12px 10px',
                          borderRadius: 9,
                          background: 'linear-gradient(180deg, rgba(48,18,22,0.92) 0%, rgba(24,8,10,0.96) 100%)',
                          border: '2px solid #DC5B4A',
                          boxShadow: 'inset 0 1px 0 rgba(255,186,174,0.2)',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: 5,
                          minWidth: 0,
                          textAlign: 'center',
                        }}
                      >
                        <span
                          style={{
                            padding: '1px 10px',
                            borderRadius: 999,
                            fontSize: 12,
                            fontWeight: 900,
                            background: '#7F1D1D',
                            color: '#FEE2E2',
                            border: '1px solid #FCA5A5',
                          }}
                        >
                          对手主力
                        </span>
                        <BattleModalSprite
                          speciesId={eDisplayId}
                          isShiny={eIsShiny}
                          alt={spriteLabel(activeEnemy)}
                          extraFilter="drop-shadow(0 4px 5px rgba(0,0,0,0.6))"
                          style={{ width: 88, height: 88, objectFit: 'contain', transform: 'scaleX(-1)' }}
                        />
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, justifyContent: 'center', flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 15.5, fontWeight: 900, color: '#FFF4E6' }}>{spriteLabel(activeEnemy)}</span>
                          <span className="tabular" style={{ fontSize: 13.5, fontWeight: 900, color: '#FDBA74' }}>
                            Lv.{activeEnemy.level}
                          </span>
                        </div>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          {eSpecies.types.map((t) => (
                            <ElementBadge key={t} type={t} size={20} />
                          ))}
                        </div>
                        <StarRow metal={eSpecies.starTier.metal} stars={eSpecies.starTier.stars} />
                      </div>
                    </div>

                    <div className="bf13-defeat-steps">
                      <div className="bf13-defeat-step">
                        <span className="bf13-defeat-step-num">1</span>
                        免费全队满血恢复，不扣珍珠
                      </div>
                      <div className="bf13-defeat-step">
                        <span className="bf13-defeat-step-num">2</span>
                        优先点带橙红「强」标技能
                      </div>
                      <div className="bf13-defeat-step">
                        <span className="bf13-defeat-step-num">3</span>
                        喂甜甜圈升级或收服{primaryShort}克星
                      </div>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'center', gap: 12 }}>
                      <button
                        type="button"
                        className="battle-hd-btn-slant"
                        onClick={() => commitFinish()}
                        style={{ padding: '7px 28px', minHeight: 38, fontSize: 15 }}
                      >
                        前往治疗仪满血恢复
                      </button>
                      <button
                        type="button"
                        className="battle-hd-btn-slant battle-hd-btn-slant--bronze"
                        onClick={() => commitFinish()}
                        style={{ padding: '7px 20px', minHeight: 38, fontSize: 14 }}
                      >
                        返回整理背包
                      </button>
                    </div>
                  </div>
                </GhibliFrame>
              </div>
            );
          })() : outcome === 'caught' && caughtSprite && captureView === 'spotlight' ? (() => {
            const capSp = getSpecies(caughtSprite.speciesId);
            const caughtIsShiny = isSpriteShiny(caughtSprite);
            const ballDef = ITEMS[lastThrownBallId] ?? ITEMS.ball_normal;
            const isNewDex = !dexBeforeBattle.current.includes(caughtSprite.speciesId);
            const sentToStorage = captureReceipt.current
              ? captureReceipt.current.destination === 'storage'
              : playerTeam.length >= MAX_PARTY_SIZE;
            const natDelta = formatNatureDelta(caughtSprite.nature);
            return (
              <div
                className="battle-hd-overlay-wrap bf13-plaque-shell"
                role="dialog"
                aria-modal="true"
                aria-label="收服成功"
                data-testid="capture-success-card"
                data-thrown-ball={lastThrownBallId}
                style={{ width: 620 }}
              >
                <div className="bf13-crest-ribbon bf13-crest-ribbon--victory">
                  <ItemSpriteIcon itemId={lastThrownBallId} size={30} glow alt={ballDef?.name ?? '精灵球'} />
                  <span className="bf13-crest-title">收服成功！</span>
                </div>

                <GhibliFrame variant="crimson_gold" className="battle-hd-overlay-card" style={{ width: '100%', padding: '16px 22px 14px' }}>
                  <div style={{ position: 'relative', zIndex: 2, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div
                      style={{
                        position: 'relative',
                        minHeight: 214,
                        padding: '12px 16px',
                        borderRadius: 10,
                        background: caughtIsShiny
                          ? 'radial-gradient(ellipse at 50% 46%, rgba(255,232,120,0.44) 0%, rgba(168,85,247,0.22) 48%, rgba(28,8,2,0.88) 82%)'
                          : 'radial-gradient(ellipse at 50% 46%, rgba(255,214,102,0.36) 0%, rgba(154,68,14,0.22) 52%, rgba(28,8,2,0.86) 84%)',
                        border: '2px solid #D98A1C',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 5,
                      }}
                    >
                      <div
                        data-testid="capture-thrown-ball-badge"
                        style={{
                          position: 'absolute',
                          left: 12,
                          top: 12,
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: 2,
                          padding: '5px 9px',
                          borderRadius: 8,
                          background: 'rgba(28, 9, 3, 0.86)',
                          border: '1.5px solid #E6931B',
                        }}
                      >
                        <ItemSpriteIcon itemId={lastThrownBallId} size={48} glow alt={ballDef?.name ?? '精灵球'} />
                        <span style={{ fontSize: 12, fontWeight: 900, color: '#FFE885', whiteSpace: 'nowrap' }}>
                          {ballDef?.name ?? '精灵球'}
                        </span>
                      </div>

                      <div style={{ position: 'absolute', right: 12, top: 12, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 5 }}>
                        {isNewDex && (
                          <span
                            data-testid="capture-new-badge"
                            style={{
                              padding: '2px 10px',
                              borderRadius: 6,
                              background: 'linear-gradient(180deg, #FFF57A 0%, #FF8A00 100%)',
                              border: '2px solid #1E0B03',
                              boxShadow: '0 2px 0 #1E0B03',
                              fontSize: 13,
                              fontWeight: 900,
                              fontStyle: 'italic',
                              color: '#6E0C02',
                              animation: 'newPulse 1.5s ease-in-out infinite',
                            }}
                          >
                            首次收录图鉴！
                          </span>
                        )}
                        {caughtIsShiny && (
                          <span
                            style={{
                              padding: '2px 9px',
                              borderRadius: 5,
                              fontSize: 12,
                              fontWeight: 900,
                              background: 'linear-gradient(90deg, #FF5EC4, #4CE8FF, #FFE14D)',
                              color: '#1E0B03',
                              border: '1.5px solid #1E0B03',
                            }}
                          >
                            五品异色稀有!
                          </span>
                        )}
                      </div>

                      <BattleModalSprite
                        speciesId={getDisplaySpeciesId(caughtSprite)}
                        isShiny={caughtIsShiny}
                        alt={spriteLabel(caughtSprite)}
                        extraFilter="drop-shadow(0 8px 10px rgba(0,0,0,0.65))"
                        style={{
                          width: 162,
                          height: 162,
                          objectFit: 'contain',
                          animation: 'gentleFloat 2.1s ease-in-out infinite',
                        }}
                      />

                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                        <span className="battle-hd-stroke" style={{ fontSize: 22, fontWeight: 900, color: '#FFE885' }}>
                          {spriteLabel(caughtSprite)}
                        </span>
                        <span
                          className="battle-hd-stroke"
                          style={{ fontSize: 18, fontWeight: 900, color: caughtSprite.gender === 'M' ? '#4CE3FF' : '#FF78A8' }}
                        >
                          {caughtSprite.gender === 'M' ? '♂' : '♀'}
                        </span>
                        <span className="battle-hd-stroke tabular" style={{ fontSize: 18, fontWeight: 900, color: '#46B4FF' }}>
                          Lv.{caughtSprite.level}
                        </span>
                        <CrownStrip quality={caughtSprite.crownGrade} isShiny={caughtIsShiny} size={18} />
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
                      {capSp.types.map((t) => (
                        <span
                          key={t}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            padding: '2px 9px 2px 4px',
                            borderRadius: 6,
                            background: '#250D04',
                            border: '1.5px solid #B56924',
                            fontSize: 13,
                            fontWeight: 900,
                            color: '#FFF4D8',
                          }}
                        >
                          <ElementBadge type={t} size={20} />
                          {TYPE_META[t].fullName}
                        </span>
                      ))}
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          padding: '3px 11px',
                          borderRadius: 6,
                          background: 'linear-gradient(180deg, #6FD4FF 0%, #2B9BE8 56%, #1462AD 100%)',
                          border: '1.8px solid #1E0B03',
                          boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.55)',
                          fontSize: 13,
                          fontWeight: 900,
                          color: '#FFFFFF',
                          textShadow: '1px 0 0 #07284A, -1px 0 0 #07284A, 0 1px 0 #07284A, 0 -1px 0 #07284A, 0.8px 0.8px 0 #07284A, -0.8px 0.8px 0 #07284A, 0.8px -0.8px 0 #07284A, -0.8px -0.8px 0 #07284A',
                        }}
                      >
                        性格 {caughtSprite.nature}（{natDelta}）
                      </span>
                      <span
                        style={{
                          padding: '3px 11px',
                          borderRadius: 6,
                          background: sentToStorage ? '#1E3A5F' : '#14532D',
                          border: `1.5px solid ${sentToStorage ? '#7DD3FC' : '#86EFAC'}`,
                          fontSize: 13,
                          fontWeight: 900,
                          color: '#FFFDF5',
                        }}
                      >
                        {sentToStorage
                          ? '队伍已满，已送入精灵仓库'
                          : '已加入出战队伍'}
                      </span>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        marginTop: 2,
                        paddingTop: 6,
                        borderTop: '1px solid rgba(230,147,27,0.42)',
                      }}
                    >
                      <div className="bf13-loot-grid" style={{ flex: 1 }}>
                        {earnedPearls > 0 && (
                          <span className="bf13-loot-slot">
                            <PearlDot size={15} />+{earnedPearls} 珍珠
                          </span>
                        )}
                        {earnedStamps > 0 && (
                          <span className="bf13-loot-slot">
                            <StampBadge size={15} />+{earnedStamps} 邮票
                          </span>
                        )}
                        {earnedItems.map((ri) => (
                          <span key={ri.itemId} className="bf13-loot-slot">
                            <ItemSpriteIcon itemId={ri.itemId} size={18} />
                            {ITEMS[ri.itemId]?.name ?? ri.itemId} ×{ri.count}
                          </span>
                        ))}
                      </div>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                        {mergedGains.length > 0 && (
                          <button
                            type="button"
                            className="battle-hd-btn-slant battle-hd-btn-slant--bronze"
                            onClick={() => {
                              audio.playSfx('pageTurn');
                              setCaptureView('exp');
                            }}
                            style={{ padding: '5px 14px', minHeight: 34, fontSize: 13 }}
                          >
                            查看经验成长
                          </button>
                        )}
                        <button
                          type="button"
                          className="battle-hd-btn-slant"
                          onClick={advanceFromSummary}
                          style={{ padding: '6px 22px', minHeight: 34, fontSize: 14.5 }}
                        >
                          {skillQueue.length > 0 ? '领悟新技能 ▶' : evoQueue.length > 0 ? '见证进化！ ▶' : '继续冒险'}
                        </button>
                      </div>
                    </div>
                  </div>
                </GhibliFrame>
              </div>
            );
          })() : (() => {
            const livePet = selectedGain ? (playerTeam.find((m) => m.uid === selectedGain.uid) ?? activePlayer) : activePlayer;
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
              ? skillQueue.some((s) => s.uid === selectedGain.uid) || (g?.newlyLearnedSkillIds.length ?? 0) > 0
              : false;
            const displayCp = calcPetCp(livePet, costumeBonus);
            const victoryDisplayId = selectedGain?.displaySpeciesId ?? pDisplayId;
            const victoryIsShiny = selectedGain ? selectedGain.isShiny : isSpriteShiny(livePet);
            const hasLoot =
              earnedPearls > 0 || earnedStamps > 0 || earnedItems.length > 0 || Boolean(resultGymRank) || Boolean(resultLegendRank);

            return (
              <div className="bf13-plaque-shell">
                <div className="bf13-crest-ribbon bf13-crest-ribbon--victory">
                  <HandPaintedIcon name="trophy" size={24} color="#FFFDF0" />
                  <span className="bf13-crest-title">战斗胜利！</span>
                  <span className="bf13-crest-sub">
                    {resultGymRank
                      ? `道馆评级 ${resultGymRank}`
                      : resultLegendRank
                        ? `传说评级 ${resultLegendRank}`
                        : `${turnCount} 回合凯旋`}
                  </span>
                </div>

                <div
                  className="battle-hd-overlay-wrap"
                  role="dialog"
                  aria-modal="true"
                  aria-label="战斗胜利"
                  data-testid="battle-victory-card"
                  style={{ width: 656 }}
                >
                  <GhibliFrame variant="crimson_gold" className="battle-hd-overlay-card battle-hd-overlay-card--victory" style={{ width: '100%' }}>
                    <div style={{ position: 'relative', zIndex: 2, display: 'flex', flexDirection: 'column', gap: 9 }}>
                      {mergedGains.length > 1 && (
                        <div
                          data-testid="victory-pet-switcher"
                          style={{
                            display: 'grid',
                            gridTemplateColumns: `repeat(${mergedGains.length}, minmax(0, 1fr))`,
                            gap: 5,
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
                                onClick={() => {
                                  audio.playSfx('click');
                                  setSelectedGainUid(item.uid);
                                }}
                                style={{
                                  minWidth: 0,
                                  height: 30,
                                  padding: '0 5px',
                                  borderRadius: 6,
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  gap: 4,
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
                                title={`${item.name} +${item.expGained} 经验${didUp ? ` (升至 Lv.${item.gain!.toLevel}!)` : ''}`}
                              >
                                <BattleModalSprite
                                  speciesId={item.displaySpeciesId}
                                  isShiny={item.isShiny}
                                  alt=""
                                  style={{ width: 22, height: 22, objectFit: 'contain', flexShrink: 0 }}
                                />
                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{item.name}</span>
                                {didUp && (
                                  <span style={{ fontSize: 10, fontWeight: 900, color: isSel ? '#14532D' : '#6CFF72', flexShrink: 0 }}>
                                    ▲
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.04fr) minmax(0, 0.96fr)', gap: 16, alignItems: 'center' }}>
                        <div
                          style={{
                            position: 'relative',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: '10px 12px 10px',
                            borderRadius: 9,
                            background: 'radial-gradient(ellipse at 50% 42%, rgba(255,212,110,0.28) 0%, rgba(28,8,2,0.62) 76%)',
                            border: '1.8px solid rgba(245,184,46,0.58)',
                            minHeight: 252,
                            gap: 5,
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', justifyContent: 'center' }}>
                            <span className="battle-hd-stroke" style={{ fontSize: 17.5, fontWeight: 900, color: '#FFE885' }}>
                              {selectedGain?.name ?? spriteLabel(livePet)}
                            </span>
                            <CrownStrip quality={livePet.crownGrade} isShiny={victoryIsShiny} size={14} showEmpty={false} />
                          </div>

                          <div style={{ position: 'relative', width: 170, height: 152, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <BattleModalSprite
                              speciesId={victoryDisplayId}
                              isShiny={victoryIsShiny}
                              alt={selectedGain?.name ?? spriteLabel(livePet)}
                              extraFilter="drop-shadow(0 6px 8px rgba(0,0,0,0.64))"
                              style={{
                                maxWidth: 158,
                                maxHeight: 150,
                                objectFit: 'contain',
                                animation: lvDelta > 0 ? 'gentleFloat 0.9s ease-in-out infinite' : undefined,
                              }}
                            />
                            {petHasNewSkill && (
                              <div
                                style={{
                                  position: 'absolute',
                                  left: '50%',
                                  bottom: 4,
                                  transform: 'translateX(-50%)',
                                  zIndex: 4,
                                  pointerEvents: 'none',
                                }}
                              >
                                <div
                                  className="battle-hd-new-skill-ribbon"
                                  style={{
                                    fontSize: 14,
                                    padding: '4px 18px',
                                    minWidth: 188,
                                  }}
                                >
                                  精灵学会新技能
                                </div>
                              </div>
                            )}
                          </div>

                          {(gymBadgeCount > 0 || honorVipLevel > 0) && (
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                              {gymBadgeCount > 0 && (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 3,
                                    padding: '1px 8px',
                                    borderRadius: 999,
                                    background: 'linear-gradient(180deg, #92400E, #451A03)',
                                    border: '1.2px solid #FDE047',
                                    fontSize: 11.5,
                                    fontWeight: 900,
                                    color: '#FEF08A',
                                  }}
                                >
                                  <HandPaintedIcon name="star" size={11} color="#FFD34F" />
                                  徽章加成
                                </span>
                              )}
                              {honorVipLevel > 0 && (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 3,
                                    padding: '1px 8px',
                                    borderRadius: 999,
                                    background: 'linear-gradient(180deg, #B45309, #78350F)',
                                    border: '1.2px solid #FFF299',
                                    fontSize: 11.5,
                                    fontWeight: 900,
                                    color: '#FFFBE0',
                                  }}
                                >
                                  <HandPaintedIcon name="trophy" size={11} color="#FFD34F" />
                                  荣耀加成
                                </span>
                              )}
                            </div>
                          )}

                          <div
                            className="tabular"
                            style={{
                              fontSize: 21,
                              fontWeight: 900,
                              fontStyle: 'italic',
                              lineHeight: 1.1,
                              color: '#52EAFF',
                              textShadow: '1.4px 0 0 #052248, -1.4px 0 0 #052248, 0 1.4px 0 #052248, 0 -1.4px 0 #052248, 1.1px 0.8px 0 #052248, -1.1px 0.8px 0 #052248, 1.1px -0.8px 0 #052248, -1.1px -0.8px 0 #052248',
                              filter: 'drop-shadow(0 0 6px rgba(56, 216, 255, 0.7))',
                            }}
                          >
                            经验 +{petExpGained}
                          </div>

                          <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 3 }}>
                            <div
                              className="tabular"
                              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, fontWeight: 900, color: '#D6F6FF' }}
                            >
                              <span>升级所需经验</span>
                              <span>{isMaxLv ? '满级' : `${expCur}/${expNext}`}</span>
                            </div>
                            <div
                              data-testid="victory-exp-bar"
                              role="progressbar"
                              aria-label="升级所需经验"
                              aria-valuenow={Math.round(expPct)}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              className="bf13-exp-bar-wrap"
                            >
                              <div
                                className="bf13-exp-bar-fill"
                                style={{ width: `${expPct.toFixed(1)}%` }}
                              >
                                <div className="bf13-exp-bar-sheen" />
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Crisp Stat Ledger with Emerald ▲+N Gain Pills */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 }}>
                          <div className="bf13-stat-row bf13-stat-row--lv">
                            <span className="bf13-stat-label">等级</span>
                            <span className="bf13-stat-right">
                              <span className="bf13-stat-val">Lv.{lvAfter}</span>
                              {lvDelta > 0 && <span className="bf13-gain-pill">▲+{lvDelta}</span>}
                            </span>
                          </div>
                          {STAT_ROWS.map((k) => {
                            const before = g ? g.before[k] : liveStats[k];
                            const after = g ? g.after[k] : liveStats[k];
                            const diff = after - before;
                            return (
                              <div key={k} className="bf13-stat-row">
                                <span className="bf13-stat-label">{STAT_LABELS[k]}</span>
                                <span className="bf13-stat-right">
                                  <span className="bf13-stat-val">{after}</span>
                                  {diff > 0 && <span className="bf13-gain-pill">▲+{diff}</span>}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Treasure Loot Grid + Advance CTA */}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          paddingTop: 6,
                          borderTop: '1px solid rgba(245,184,46,0.45)',
                        }}
                      >
                        {hasLoot ? (
                          <div className="bf13-loot-grid" style={{ flex: 1, minWidth: 0 }}>
                            {earnedPearls > 0 && (
                              <span className="bf13-loot-slot">
                                <PearlDot size={15} />+{earnedPearls} 珍珠
                              </span>
                            )}
                            {earnedStamps > 0 && (
                              <span className="bf13-loot-slot">
                                <StampBadge size={15} />+{earnedStamps} 邮票
                              </span>
                            )}
                            {earnedItems.map((ri) => (
                              <span key={ri.itemId} className="bf13-loot-slot">
                                <ItemSpriteIcon itemId={ri.itemId} size={18} />
                                {ITEMS[ri.itemId]?.name ?? ri.itemId} ×{ri.count}
                              </span>
                            ))}
                            {resultGymRank && (
                              <span
                                data-testid="gym-rank-badge"
                                className="bf13-loot-slot"
                                style={{
                                  background:
                                    resultGymRank === '3A'
                                      ? 'linear-gradient(180deg, #FFF078, #E07B06)'
                                      : resultGymRank === '2A'
                                        ? 'linear-gradient(180deg, #E2E8F0, #64748B)'
                                        : 'linear-gradient(180deg, #F59E0B, #92400E)',
                                  color: '#1E0B03',
                                }}
                              >
                                道馆评级 {resultGymRank}（{turnCount}回合）
                              </span>
                            )}
                            {resultLegendRank && (
                              <span
                                data-testid="legend-rank-badge"
                                className="bf13-loot-slot"
                                style={{
                                  background:
                                    resultLegendRank === 'S'
                                      ? 'linear-gradient(180deg, #FFE45E, #DC2626)'
                                      : 'linear-gradient(180deg, #7DD3FC, #1D4ED8)',
                                  color: '#FFFFFF',
                                }}
                              >
                                传说评级 {resultLegendRank}
                              </span>
                            )}
                          </div>
                        ) : (
                          <div style={{ flex: 1, fontSize: 12.5, fontWeight: 900, color: '#F6DCAA' }}>
                            伙伴们积累了宝贵的实战经验！
                          </div>
                        )}

                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                          {outcome === 'caught' && caughtSprite && (
                            <button
                              type="button"
                              className="battle-hd-btn-slant battle-hd-btn-slant--bronze"
                              onClick={() => {
                                audio.playSfx('pageTurn');
                                setCaptureView('spotlight');
                              }}
                              style={{ padding: '5px 12px', minHeight: 34, fontSize: 13 }}
                            >
                              ◀ 返回收服
                            </button>
                          )}
                          <button
                            type="button"
                            className="battle-hd-btn-slant"
                            onClick={advanceFromSummary}
                            style={{ padding: '6px 24px', minHeight: 36, fontSize: 15 }}
                          >
                            {skillQueue.length > 0 ? '领悟新技能 ▶' : evoQueue.length > 0 ? '见证进化！ ▶' : '继续冒险'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </GhibliFrame>
                </div>

                <div className="battle-hd-flame-cp-banner" data-testid="victory-cp-banner" style={{ fontSize: 18, padding: '3px 32px 4px' }}>
                  战斗力: {displayCp.toLocaleString()}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* ==================== NEW SKILL 4-SLOT REPLACEMENT MODAL (UNIFIED GHIBLI FRAME) ==================== */}
      {phase === 'result' && resultStep === 'skills' && skillQueue[0] && (() => {
        const prompt = skillQueue[0];
        const sp = playerTeam.find((m) => m.uid === prompt.uid);
        const newSk = getSkill(prompt.newSkillId);
        const nm = TYPE_META[newSk.type];
        if (!sp) return null;
        return (
          <div className="ghibli-backdrop" style={{ zIndex: 60 }}>
            <div
              className="battle-hd-overlay-wrap"
              role="dialog"
              aria-modal="true"
              aria-label="精灵学会新技能"
              data-testid="learn-skill-modal"
              style={{ width: 720, maxWidth: '94%' }}
            >
              <GhibliFrame variant="crimson_gold" className="battle-hd-overlay-card" style={{ width: '100%' }}>
                <div style={{ position: 'absolute', top: -22, left: '50%', transform: 'translateX(-50%)', zIndex: 5 }}>
                  <div className="battle-hd-new-skill-ribbon" style={{ fontSize: 19, padding: '6px 34px', minWidth: 256 }}>
                    精灵学会新技能！
                  </div>
                </div>

                <div style={{ position: 'relative', zIndex: 2, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ textAlign: 'center', fontSize: 14.5, fontWeight: 900, color: '#FFE8A3' }}>
                    【{prompt.spriteName}】领悟了新技能「{newSk.name}」！点选下方任意 1 个旧技能进行替换：
                  </div>

                  <div
                    style={{
                      margin: '0 6px',
                      padding: '10px 18px',
                      borderRadius: 9,
                      background: `linear-gradient(180deg, ${nm.highlight} 0%, ${nm.cardBg} 48%, ${nm.border} 100%)`,
                      border: '2.5px solid #FFE85E',
                      boxShadow: '0 0 0 2px #1E0B03, inset 0 1.5px 0 rgba(255,255,245,0.48), 0 4px 10px rgba(0,0,0,0.5)',
                      transform: 'skewX(-6deg)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        transform: 'skewX(6deg)',
                      }}
                    >
                      <ElementBadge type={newSk.type} size={42} fontSize={22} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span className="battle-hd-stroke" style={{ fontSize: 19, fontWeight: 900, color: '#FFF' }}>
                            {newSk.name}
                          </span>
                          <span className="battle-hd-stroke tabular" style={{ fontSize: 13, fontWeight: 800, color: '#FFF4C2' }}>
                            {newSk.category} · 威力{' '}
                            {newSk.power > 0 ? newSk.power : newSk.halfHp ? '半血' : newSk.fixedDamage ? newSk.fixedDamage : '无'} · 命中{' '}
                            {newSk.accuracy >= 999 || newSk.accuracy <= 0 ? '必中' : `${newSk.accuracy}%`} · PP {newSk.pp}
                          </span>
                        </div>
                        <div style={{ fontSize: 13, fontWeight: 800, color: '#FFFDF5', marginTop: 3, lineHeight: 1.4, whiteSpace: 'normal', wordBreak: 'break-word' }}>
                          {newSk.description}
                        </div>
                      </div>
                      <span
                        style={{
                          padding: '3px 10px',
                          borderRadius: 5,
                          flexShrink: 0,
                          background: '#FFE85E',
                          color: '#2B0F02',
                          fontSize: 12,
                          fontWeight: 900,
                          border: '1.8px solid #1E0B03',
                        }}
                      >
                        新招
                      </span>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 11, width: '100%' }}>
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
                            padding: '10px 12px',
                            borderRadius: 8,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            textAlign: 'left',
                            cursor: 'pointer',
                            background: 'linear-gradient(180deg, #4B1D0A 0%, #260D04 100%)',
                            border: `2px solid ${om.highlight}`,
                            boxShadow: 'inset 0 1px 0 rgba(255,232,180,0.18), 0 2px 0 #1E0B03',
                            transition: 'transform 80ms ease, filter 80ms ease',
                          }}
                        >
                          <ElementBadge type={osk.type} size={34} fontSize={17} />
                          <div style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span style={{ fontSize: 14.5, fontWeight: 900, color: '#FFF7E0' }}>{osk.name}</span>
                              {pwrDelta !== null && pwrDelta !== 0 && (
                                <span className="tabular" style={{ fontSize: 11.5, fontWeight: 900, color: pwrDelta > 0 ? '#6CFF72' : '#FDBA74' }}>
                                  {pwrDelta > 0 ? `新技+${pwrDelta}` : `新技${pwrDelta}`}
                                </span>
                              )}
                            </div>
                            <div className="tabular" style={{ fontSize: 12, fontWeight: 800, color: '#F0D5A8', marginTop: 1 }}>
                              {osk.category} · 威力{' '}
                              {osk.power > 0 ? osk.power : osk.halfHp ? '半血' : osk.fixedDamage ? osk.fixedDamage : '无'} · PP {osk.pp}
                            </div>
                            <div
                              style={{
                                fontSize: 12.5,
                                lineHeight: 1.35,
                                color: '#DFC7A2',
                                marginTop: 2,
                                whiteSpace: 'normal',
                                overflowWrap: 'anywhere',
                              }}
                            >
                              {osk.description}
                            </div>
                          </div>
                          <span
                            style={{
                              flexShrink: 0,
                              padding: '5px 12px',
                              borderRadius: 5,
                              background: 'linear-gradient(180deg, #FFE474 0%, #ED9814 55%, #C66A08 100%)',
                              border: '1.8px solid #1E0B03',
                              boxShadow: 'inset 0 1px 0 #FFFDF2, 0 2px 0 #1E0B03',
                              transform: 'skewX(-10deg)',
                              fontSize: 13,
                              fontWeight: 900,
                              color: '#FFFFFF',
                              textShadow: '1px 0 0 #2A0E04, -1px 0 0 #2A0E04, 0 1px 0 #2A0E04, 0 -1px 0 #2A0E04, 0.8px 0.8px 0 #2A0E04, -0.8px 0.8px 0 #2A0E04, 0.8px -0.8px 0 #2A0E04, -0.8px -0.8px 0 #2A0E04',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            <span style={{ display: 'inline-block', transform: 'skewX(10deg)' }}>替换</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'center', marginTop: 2 }}>
                    <button
                      type="button"
                      className="battle-hd-btn-slant battle-hd-btn-slant--bronze"
                      onClick={() => popSkillPrompt(null)}
                      style={{ padding: '6px 24px', minHeight: 34, fontSize: 13.5 }}
                    >
                      暂不替换（记入技能池，可随时在技能唤醒仪替换）
                    </button>
                  </div>
                </div>
              </GhibliFrame>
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
          <div
            data-evo-ceremony="1"
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 62,
              overflow: 'hidden',
              backgroundColor: '#3B2005',
              backgroundImage:
                'radial-gradient(circle at 50% 44%, rgba(255,236,128,0.55) 0%, rgba(168,86,10,0.35) 52%, rgba(36,14,2,0.96) 100%)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 24,
            }}
          >
            <div
              aria-hidden="true"
              data-evo-grid-bg="1"
              style={{
                position: 'absolute',
                inset: -48,
                pointerEvents: 'none',
                zIndex: 0,
                backgroundImage:
                  'repeating-linear-gradient(0deg, rgba(255,224,96,0.22) 0 2px, transparent 2px 48px), repeating-linear-gradient(90deg, rgba(255,224,96,0.22) 0 2px, transparent 2px 48px)',
                backgroundSize: '48px 48px, 48px 48px',
                animation: 'evoGridScroll 1.8s linear infinite',
              }}
            />
            <div
              data-evo-foreground="1"
              style={{
                position: 'relative',
                zIndex: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 16,
              }}
            >
            <div className="battle-hd-title-crown" style={{ fontSize: 24, padding: '7px 42px' }}>
              <span>{activeEvo.stage === 'done' ? '进化成功！' : '进化之光觉醒！'}</span>
            </div>
            <div style={{ position: 'relative', width: 280, height: 280, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {activeEvo.stage === 'done' && (
                <svg width="292" height="292" viewBox="0 0 260 260" aria-hidden="true" style={{ position: 'absolute', inset: -6, pointerEvents: 'none' }}>
                  <circle cx="130" cy="130" r="108" fill="rgba(255,240,150,0.24)" stroke="#FFF299" strokeWidth="4" />
                  {Array.from({ length: 12 }).map((_, i) => {
                    const a = (i * 30 * Math.PI) / 180;
                    return (
                      <polygon
                        key={i}
                        transform={`translate(${130 + Math.cos(a) * 114},${130 + Math.sin(a) * 114})`}
                        points="0,-10 2.8,-3 10,-2.5 4.2,2 6,9.5 0,5 -6,9.5 -4.2,2 -10,-2.5 -2.8,-3"
                        fill={i % 2 === 0 ? '#FFFDF0' : '#FFD24C'}
                        stroke="#6E3B04"
                        strokeWidth="1.4"
                      />
                    );
                  })}
                </svg>
              )}
              <BattleModalSprite
                speciesId={curSpId}
                isShiny={activeEvo.isShiny}
                alt={showNew ? toSp.name : fromSp.name}
                overrideFilter={
                  activeEvo.stage === 'morphing'
                    ? 'brightness(0) invert(1) drop-shadow(0 0 22px #FFF8B2)'
                    : undefined
                }
                extraFilter="drop-shadow(0 10px 14px rgba(0,0,0,0.55))"
                style={{
                  maxWidth: 248,
                  maxHeight: 248,
                  objectFit: 'contain',
                  transition: 'transform 110ms ease',
                  transform:
                    activeEvo.stage === 'morphing'
                      ? evoFlashAlt
                        ? 'scale(1.18)'
                        : 'scale(0.84)'
                      : activeEvo.stage === 'done'
                        ? 'scale(1.06)'
                        : 'scale(1)',
                }}
              />
            </div>
            <div className="parchment-box" style={{ padding: '12px 28px', textAlign: 'center', fontSize: 19, fontWeight: 900 }}>
              {activeEvo.stage === 'ready' && `【${fromSp.name}】浑身散发耀眼金光，准备进化为【${toSp.name}】！`}
              {activeEvo.stage === 'morphing' && `进化进行中…… ${fromSp.name} 正在蜕变！`}
              {activeEvo.stage === 'done' && `恭喜！${fromSp.name} → ${toSp.name}！`}
            </div>
            {activeEvo.stage === 'done' && activeEvo.beforeStats && activeEvo.afterStats && (
              <div style={{ display: 'flex', gap: 9, flexWrap: 'wrap', justifyContent: 'center' }}>
                {STAT_ROWS.map((k) => {
                  const d = activeEvo.afterStats![k] - activeEvo.beforeStats![k];
                  return (
                    <span
                      key={k}
                      className="tabular"
                      style={{
                        padding: '5px 12px',
                        borderRadius: 6,
                        background: '#260E05',
                        border: '2px solid #E6931B',
                        fontSize: 14,
                        fontWeight: 900,
                        color: '#FFE8A3',
                      }}
                    >
                      {STAT_LABELS[k]} {activeEvo.afterStats![k]}
                      {d !== 0 && <span style={{ color: d > 0 ? '#6CFF72' : '#FF8080', marginLeft: 4 }}>{d > 0 ? `(+${d})` : `(${d})`}</span>}
                    </span>
                  );
                })}
              </div>
            )}
            <div style={{ display: 'flex', gap: 14, marginTop: 4 }}>
              {activeEvo.stage === 'ready' && (
                <>
                  <button type="button" className="flash-btn-primary" onClick={startEvolutionMorph}>
                    立即进化！
                  </button>
                  <button type="button" className="flash-btn-secondary" onClick={finishEvolutionStep}>
                    稍后再说
                  </button>
                </>
              )}
              {activeEvo.stage === 'done' && (
                <button type="button" className="flash-btn-green" onClick={finishEvolutionStep}>
                  太棒了！
                </button>
              )}
            </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};

export default BattleStage;
