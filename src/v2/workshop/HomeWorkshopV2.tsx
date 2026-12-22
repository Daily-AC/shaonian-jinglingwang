/**
 * Clean-Room V2 Focused 2014 Single-Purpose Home Mini-Windows (`HomeWorkshopV2`).
 *
 * Each `initialTab` opens as its OWN compact, airy, single-purpose 2014 sunlit window
 * (ZERO 7-tab top mega-bar!), strictly aligned with `docs/v2-art-bible.md` and the
 * original 2014 single-purpose windows:
 *  1. `wheel`  (`大家努力转`): Grass mascot `youyalu.png` + Effort Pool + big 6-wedge spin wheel
 *  2. `iv`     (`个体强化`):   `◀` / `▶` pet showcase + 1–5 Crown progress + 6 IV bars + Capsule
 *  3. `nature` (`性格培育`):   `◀` / `▶` breathing pet + stacked plaques + compact `性格一览` popover
 *  4. `charm`  (`护符探险`):   2×8 owned charm grid + 3 arrow-linked explore zones + 6-slot hex equip drawer
 *  5. `breed`  (`双树桩繁殖`): Sunlit meadow + ♂/♀ stumps + central `接蛋口` + full scrollable Lv.20+ picker
 *  6. `badges` (`道馆勋章墙`): scrollable gym shields + toggleable 24-gym historical ledger
 *  7. `daily`  (`每日福利`):   Lucky Thermometer (+1,500 Pearls + full heal) + 7-Day Sign-in stamp row
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  BreedingRecipe,
  CharmDef,
  EggInstance,
  SpriteInstance,
  StatKey,
} from '../../data/types.ts';
import { calcCharmSellPrice } from '../../data/economyConfig.ts';
import {
  ADVANCED_NATURES_T3,
  ALL_GYMS,
  PLAYABLE_GYMS,
  GYMS_24_ARCHIVE,
  BASIC_NATURES_12,
  ALL_BREEDING_RECIPES,
  CHARMS,
  CHARMS_BY_ID,
  COSTUMES_BY_ID,
  getNature,
} from '../../data/world.ts';
import {
  getSpecies,
  getSpriteAssetPath,
  getSpriteShinyFilter,
} from '../../data/sprites.ts';
import {
  calcCrownGrade,
  calcStats,
  getDisplaySpeciesId,
  healParty,
  isMaxIvs,
  makeUid,
  MAX_IV,
  useQualityCapsule,
} from '../../engine/core.ts';
import {
  actionPetIvWash,
  actionPetNatureRoll,
  actionPetNatureUpgrade,
  type AuthoritativeActionBridge,
} from '../../engine/api.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import {
  getV2QuotaActivity,
  getV2QuotaBlockingMessage,
  isV2QuotaExhausted,
  isV2QuotaUnready,
  type V2QuotaController,
} from '../runtime/v2LiveBridge.ts';
import {
  ActionPlateButton,
  ElementOrbBadge,
  getSunnyTile9SliceStyle,
} from '../postbattle/OpticalSprite.tsx';
import {
  cloneV2Save,
  getV2CostumeBonus,
  getV2PetName,
  resolveV2PedestalPath,
  type V2SaveState,
} from '../runtime/v2SaveKernel.ts';
import './WorkshopV2.css';

export type HomeWorkshopV2Tab =
  | 'wheel'
  | 'iv'
  | 'nature'
  | 'charm'
  | 'breed'
  | 'badges'
  | 'daily';

export interface HomeWorkshopV2Props {
  save: V2SaveState;
  initialTab?: HomeWorkshopV2Tab;
  initialSpriteUid?: string;
  quota?: V2QuotaController;
  isAuthenticated?: boolean;
  authoritativeAction?: AuthoritativeActionBridge;
  onUpdateSave: (updater: (prev: V2SaveState) => V2SaveState) => void;
  onOpenEvAllocator?: () => void;
  charmUnlocked: boolean;
  onOpenCharm?: () => void;
  onOpenHatchery?: () => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

const WINDOW_TITLE: Record<HomeWorkshopV2Tab, string> = {
  wheel: '大家努力转',
  iv: '个体强化',
  nature: '性格培育',
  charm: '护符探险',
  breed: '双树桩繁殖',
  badges: '道馆勋章墙',
  daily: '每日福利',
};

const STAT_META: ReadonlyArray<{
  key: StatKey;
  label: string;
  color: string;
  dark: string;
}> = [
  { key: 'hp', label: '体力', color: '#4ADE80', dark: '#15803D' },
  { key: 'atk', label: '攻击', color: '#FB923C', dark: '#C2410C' },
  { key: 'def', label: '防御', color: '#FACC15', dark: '#A16207' },
  { key: 'spatk', label: '特攻', color: '#C084FC', dark: '#7E22CE' },
  { key: 'spdef', label: '特防', color: '#38BDF8', dark: '#0369A1' },
  { key: 'spd', label: '速度', color: '#FB7185', dark: '#BE123C' },
];

const STAT_LABEL_MAP: Record<StatKey, string> = {
  hp: '体力',
  atk: '攻击',
  def: '防御',
  spatk: '特攻',
  spdef: '特防',
  spd: '速度',
};

const STAT_SHORT_MAP: Record<StatKey, string> = {
  hp: '体',
  atk: '攻',
  def: '防',
  spatk: '特',
  spdef: '抗',
  spd: '速',
};

/** 2014 Effort Wheel 6 bright sunlit wedges (`+3 / +6 / +9 / +15 大奖`) */
interface WheelWedgeDef {
  id: string;
  gain: number;
  label: string;
  sub: string;
  fill: string;
  accent: string;
  weight: number;
  jackpot?: boolean;
}

const EFFORT_WHEEL_WEDGES: readonly WheelWedgeDef[] = [
  { id: 'w0', gain: 3, label: '+3', sub: '努力值', fill: '#FFB800', accent: '#FFF6B8', weight: 24 },
  { id: 'w1', gain: 6, label: '+6', sub: '努力值', fill: '#2B9AF3', accent: '#D8F1FF', weight: 20 },
  { id: 'w2', gain: 9, label: '+9', sub: '努力值', fill: '#F97316', accent: '#FFE0B5', weight: 15 },
  { id: 'w3', gain: 3, label: '+3', sub: '努力值', fill: '#4ADE80', accent: '#DCFCE7', weight: 24 },
  { id: 'w4', gain: 6, label: '+6', sub: '努力值', fill: '#38BDF8', accent: '#E0F2FE', weight: 12 },
  { id: 'w5', gain: 15, label: '+15', sub: '超级大奖', fill: '#FF5A36', accent: '#FFE499', weight: 5, jackpot: true },
];

/** 2014 3-Zone Charm Exploration (`秘林入口 → 晶洞深处 → 五毒圣窟`) */
interface CharmZoneDef {
  tier: 1 | 2 | 3;
  name: string;
  costPearls: number;
  imagePath: string;
  badgeText?: string;
  desc: string;
  advanceChance: number;
  weights: { common: number; good: number; rare: number };
}

const CHARM_ZONES: readonly CharmZoneDef[] = [
  {
    tier: 1,
    name: '秘林入口',
    costPearls: 800,
    imagePath: './assets/maps/map_eco_bamboo.jpg',
    desc: '微风轻拂的翠绿林径，常藏着散落的普通与良好护符。',
    advanceChance: 0.58,
    weights: { common: 0.65, good: 0.3, rare: 0.05 },
  },
  {
    tier: 2,
    name: '晶洞深处',
    costPearls: 1800,
    imagePath: './assets/maps/map_eco_ice.jpg',
    desc: '水晶折射阳光的奇幻岩洞，良好护符出现概率大幅提升！',
    advanceChance: 0.48,
    weights: { common: 0.28, good: 0.52, rare: 0.2 },
  },
  {
    tier: 3,
    name: '五毒圣窟',
    costPearls: 3600,
    imagePath: './assets/maps/map_shenshou.jpg',
    badgeText: '稀有护符概率 3 倍！',
    desc: '传说中的神秘宝窟，极易探寻到璀璨的优秀神印护符！',
    advanceChance: 0.28,
    weights: { common: 0.1, good: 0.35, rare: 0.55 },
  },
];

const WHEEL_COST_PEARLS = 1200;
const DAILY_FREE_WHEEL = 2;
const IV_NUDGE_COST = 800;
const NATURE_DAILY_DISCOUNT_LIMIT = 3;
const NATURE_DISCOUNT_COST = 100;
const NATURE_ROLL_COST = 400;
const NATURE_T2_COST = 4500;
const BREED_FEE_PEARLS = 3000;
const MAX_HATCHERY_NESTS = 4;
const MAX_CHARM_BAG_SLOTS = 16;
const HEX_ANGLES = [-90, -30, 30, 90, 150, 210] as const;

interface SigninDayDef {
  day: number;
  title: string;
  sub: string;
  lines: readonly [string, string];
  pearls?: number;
  stamps?: number;
  items?: ReadonlyArray<{ itemId: string; count: number }>;
  highlight?: boolean;
  iconPath: string;
}

const SIGNIN_7_DAYS: readonly SigninDayDef[] = [
  {
    day: 1,
    title: '新人见面礼',
    sub: '8,000 珍珠 + 高级球 ×3',
    lines: ['8,000 珍珠', '高级球 ×3'],
    pearls: 8000,
    items: [{ itemId: 'ball_great', count: 3 }],
    iconPath: './assets/items/ball_great.png',
  },
  {
    day: 2,
    title: '甜甜圈补给',
    sub: '中甜甜圈 ×4 + 邮票 ×3',
    lines: ['中甜甜圈 ×4', '邮票 ×3'],
    stamps: 3,
    items: [{ itemId: 'donut_mid', count: 4 }],
    iconPath: './assets/items/donut_mid.png',
  },
  {
    day: 3,
    title: '努力特训日',
    sub: '10,000 珍珠 + 努力果 ×3',
    lines: ['10,000 珍珠', '努力果 ×3'],
    pearls: 10000,
    items: [{ itemId: 'ev_fruit', count: 3 }],
    iconPath: './assets/items/ev_fruit.png',
  },
  {
    day: 4,
    title: '性格培育礼',
    sub: '性格药剂 ×1 + 超级球 ×3',
    lines: ['性格药剂 ×1', '超级球 ×3'],
    items: [
      { itemId: 'nature_tonic', count: 1 },
      { itemId: 'ball_ultra', count: 3 },
    ],
    iconPath: './assets/items/nature_tonic.png',
  },
  {
    day: 5,
    title: '五冠冲刺礼',
    sub: '品质胶囊 ×1 + 大甜甜圈 ×2',
    lines: ['品质胶囊 ×1', '大甜甜圈 ×2'],
    items: [
      { itemId: 'quality_capsule', count: 1 },
      { itemId: 'donut_large', count: 2 },
    ],
    iconPath: './assets/items/quality_capsule.png',
  },
  {
    day: 6,
    title: '传说捕获礼',
    sub: '大师球 ×1 + 邮票 ×5',
    lines: ['大师球 ×1', '邮票 ×5'],
    stamps: 5,
    items: [{ itemId: 'ball_master', count: 1 }],
    iconPath: './assets/items/ball_master.png',
  },
  {
    day: 7,
    title: '超进化盛典',
    sub: '超进化晶核 + 25,000 珍珠',
    lines: ['超进化晶核 ×1', '25,000 珍珠'],
    pearls: 25000,
    items: [
      { itemId: 'mega_core', count: 1 },
      { itemId: 'quality_capsule', count: 1 },
    ],
    highlight: true,
    iconPath: './assets/items/mega_core.png',
  },
];

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeSectorPath(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number,
): string {
  const start = polarToCartesian(cx, cy, r, startDeg);
  const end = polarToCartesian(cx, cy, r, endDeg);
  return `M ${cx} ${cy} L ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 0 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)} Z`;
}

function pickWeightedWedgeIndex(): number {
  const total = EFFORT_WHEEL_WEDGES.reduce((sum, w) => sum + w.weight, 0);
  let roll = Math.random() * total;
  for (let i = 0; i < EFFORT_WHEEL_WEDGES.length; i++) {
    roll -= EFFORT_WHEEL_WEDGES[i]!.weight;
    if (roll <= 0) return i;
  }
  return 0;
}

function rollCharmForZone(zone: CharmZoneDef): CharmDef {
  const r = Math.random();
  const rarity: '普通' | '良好' | '优秀' =
    r < zone.weights.rare
      ? '优秀'
      : r < zone.weights.rare + zone.weights.good
        ? '良好'
        : '普通';
  const pool = CHARMS.filter((c) => c.rarity === rarity);
  const list = pool.length > 0 ? pool : CHARMS;
  return list[Math.floor(Math.random() * list.length)]!;
}

function areSpritesCompatible(a: SpriteInstance, b: SpriteInstance): {
  ok: boolean;
  recipe: BreedingRecipe | null;
} {
  if (a.uid === b.uid || a.level < 20 || b.level < 20) return { ok: false, recipe: null };
  for (const r of ALL_BREEDING_RECIPES) {
    const match =
      (a.speciesId === r.parentA && b.speciesId === r.parentB) ||
      (a.speciesId === r.parentB && b.speciesId === r.parentA);
    if (match && a.level >= r.minLevel && b.level >= r.minLevel) {
      return { ok: true, recipe: r };
    }
  }
  const sameLine = getSpecies(a.speciesId).baseStageId === getSpecies(b.speciesId).baseStageId;
  return { ok: sameLine, recipe: null };
}

const WkPill: React.FC<{
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  dataAttr?: Record<string, string>;
}> = ({ label, active = false, disabled = false, onClick, dataAttr }) => (
  <button
    type="button"
    disabled={disabled}
    className={`v2-wk-pill${active ? ' v2-wk-pill--active' : ''}`}
    onClick={onClick}
    {...dataAttr}
  >
    <span className="v2-wk-pill-art" aria-hidden="true">
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-wk-pill-cap" />
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-wk-pill-mid" />
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-wk-pill-cap" />
    </span>
    <span className="v2-wk-pill-txt">{label}</span>
  </button>
);

const WkSpriteThumb: React.FC<{ speciesId: string; isShiny?: boolean; size: number; flipX?: boolean }> = ({
  speciesId,
  isShiny = false,
  size,
  flipX = false,
}) => {
  const src = assetUrl(getSpriteAssetPath(speciesId, isShiny));
  const flt = getSpriteShinyFilter(speciesId, isShiny, false);
  return (
    <img
      src={src}
      alt={getSpecies(speciesId).name}
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        filter: flt || undefined,
        transform: flipX ? 'scaleX(-1)' : undefined,
      }}
      onError={(e) => applyLocalAssetFallback(e.currentTarget)}
    />
  );
};

const CrownRow: React.FC<{ grade: number; size?: number }> = ({ grade, size = 18 }) => (
  <span className="v2-wk-crowns" aria-label={`${grade}品皇冠`}>
    {Array.from({ length: 5 }).map((_, i) => {
      const lit = i < grade;
      const isRainbow = grade >= 5 && i === 4;
      return (
        <svg key={i} width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
          <path
            d="M2.5 15 L3.8 6.5 L7.8 10 L10 4.5 L12.2 10 L16.2 6.5 L17.5 15 Z"
            fill={isRainbow ? '#FF6B9D' : lit ? '#FFD54F' : '#E7D8B6'}
            stroke={lit ? '#7C3A06' : '#B99B6B'}
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      );
    })}
  </span>
);

import { islandBadge } from '../../data/exp1Assets.ts';
const GYM_BADGE_ART: Record<string, string> = {
  badge_victory: './assets/v2/badges/badge_victory.png',
  badge_flame: './assets/v2/badges/badge_flame.png',
  badge_earth: './assets/v2/badges/badge_earth.png',
  badge_forest: './assets/v2/badges/badge_forest.png',
  badge_steel: './assets/v2/badges/badge_steel.png',
  badge_elite_earth: './assets/v2/badges/badge_elite_earth.png',
};

const GymBadgeEmblem: React.FC<{ badgeId: string; badgeName: string; earned: boolean }> = ({
  badgeId,
  badgeName,
  earned,
}) => (
  <img
    src={assetUrl(GYM_BADGE_ART[badgeId] ?? islandBadge(badgeId))}
    alt={badgeName}
    width={60}
    height={60}
    draggable={false}
    className={`v2-wk-badge-emblem${earned ? ' v2-wk-badge-emblem--earned' : ' v2-wk-badge-emblem--locked'}`}
  />
);

const CharmGemSvg: React.FC<{ color: string; stat: StatKey; size?: number }> = ({
  color,
  stat,
  size = 24,
}) => (
  <svg width={size} height={size} viewBox="0 0 28 28" aria-hidden="true" className="v2-wk-gem-svg">
    <polygon
      points="14,2 25,8.5 25,19.5 14,26 3,19.5 3,8.5"
      fill={color}
      stroke="#3E1F0D"
      strokeWidth="2.2"
      strokeLinejoin="round"
    />
    <polygon points="14,4.5 22.5,9.5 14,13.5 5.5,9.5" fill="#FFFFFF" opacity="0.34" />
    <text
      x="14"
      y="16.2"
      textAnchor="middle"
      dominantBaseline="central"
      fontSize="11.5"
      fontWeight="900"
      fill="#FFFFFF"
      stroke="#3E1F0D"
      strokeWidth="2.6"
      style={{ paintOrder: 'stroke fill' }}
    >
      {STAT_SHORT_MAP[stat]}
    </text>
  </svg>
);

const TreeStumpSvg: React.FC<{ glow?: boolean; large?: boolean }> = ({ glow = false, large = true }) => (
  <svg
    width={large ? 170 : 104}
    height={large ? 66 : 44}
    viewBox="0 0 170 66"
    aria-hidden="true"
    className="v2-wk-stump-svg"
  >
    <ellipse cx="85" cy="54" rx="74" ry="10" fill="rgba(48, 32, 10, 0.24)" />
    <path
      d="M22 22 L30 50 C44 60 126 60 140 50 L148 22 Z"
      fill="#B87435"
      stroke="#3E1F0D"
      strokeWidth="3"
      strokeLinejoin="round"
    />
    <path d="M52 28 L48 52 M85 30 L85 55 M118 28 L122 52" stroke="#7A4416" strokeWidth="2.4" strokeLinecap="round" />
    <ellipse cx="85" cy="22" rx="64" ry="16" fill="#F8DC9E" stroke="#3E1F0D" strokeWidth="3" />
    <ellipse
      cx="85"
      cy="22"
      rx="46"
      ry="11"
      fill={glow ? 'rgba(255, 224, 102, 0.48)' : 'none'}
      stroke={glow ? '#F59E0B' : '#C58B42'}
      strokeWidth="2"
      strokeDasharray={glow ? '6 4' : undefined}
    />
    <ellipse cx="85" cy="22" rx="26" ry="6" fill="none" stroke={glow ? '#FF5A36' : '#C58B42'} strokeWidth="1.6" />
    <path d="M22 46 Q29 33 40 45 Q31 53 22 46 Z" fill="#4ADE80" stroke="#3E1F0D" strokeWidth="2" />
    <path d="M130 45 Q141 33 149 46 Q139 53 130 45 Z" fill="#4ADE80" stroke="#3E1F0D" strokeWidth="2" />
  </svg>
);

const EggStumpSvg: React.FC<{ active: boolean }> = ({ active }) => (
  <svg width="96" height="58" viewBox="0 0 96 58" aria-hidden="true" className="v2-wk-egg-stump-svg">
    <ellipse cx="48" cy="49" rx="40" ry="7" fill="rgba(48, 32, 10, 0.24)" />
    <path
      d="M24 22 L20 45 C30 52 66 52 76 45 L72 22 Z"
      fill="#A4622A"
      stroke="#3E1F0D"
      strokeWidth="2.6"
      strokeLinejoin="round"
    />
    <ellipse
      cx="48"
      cy="22"
      rx="26"
      ry="9"
      fill={active ? '#FFE680' : '#EED19A'}
      stroke="#3E1F0D"
      strokeWidth="2.4"
    />
    <ellipse cx="22" cy="40" rx="8" ry="5" fill="#F97316" stroke="#3E1F0D" strokeWidth="1.8" />
    <ellipse cx="75" cy="39" rx="7" ry="4.5" fill="#FB7185" stroke="#3E1F0D" strokeWidth="1.8" />
    <circle cx="34" cy="46" r="4" fill="#FFFDF5" stroke="#3E1F0D" strokeWidth="1.4" />
  </svg>
);

const LuckyThermometerSvg: React.FC<{ full?: boolean }> = ({ full = true }) => (
  <svg width="52" height="52" viewBox="0 0 52 52" aria-hidden="true" className="v2-wk-thermo-svg">
    <circle cx="26" cy="26" r="24" fill="#FFF7D4" stroke="#D69C3C" strokeWidth="2.4" />
    <path
      d="M21.5 9.5 C21.5 7 23.5 5 26 5 C28.5 5 30.5 7 30.5 9.5 V29.2 A9.5 9.5 0 1 1 21.5 29.2 Z"
      fill="#FFFDF5"
      stroke="#3E1F0D"
      strokeWidth="2.3"
      strokeLinejoin="round"
    />
    <rect x="24" y={full ? 10 : 18} width="4" height={full ? 24 : 16} rx="2" fill="#FF5A36" />
    <circle cx="26" cy="36.5" r="6" fill="#FF5A36" />
    <circle cx="24" cy="34.5" r="2" fill="#FFE09C" />
    <path d="M33.5 12 H37 M33.5 17 H36.5 M33.5 22 H37" stroke="#8F4710" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

const ZoneArrowSvg: React.FC<{ lit?: boolean }> = ({ lit = true }) => (
  <svg width="26" height="34" viewBox="0 0 26 34" aria-hidden="true" className="v2-wk-zone-arrow">
    <polygon
      points="4,3 23,17 4,31"
      fill={lit ? '#FFB800' : '#E5D3A8'}
      stroke="#3E1F0D"
      strokeWidth="2.4"
      strokeLinejoin="round"
    />
    <polygon points="7,9 17,17 7,25" fill={lit ? '#FFF3B0' : '#F3E7C8'} opacity="0.7" />
  </svg>
);

export const HomeWorkshopV2: React.FC<HomeWorkshopV2Props> = ({
  save,
  initialTab = 'wheel',
  initialSpriteUid,
  quota,
  authoritativeAction,
  onUpdateSave,
  onOpenEvAllocator,
  charmUnlocked,
  onOpenCharm,
  onOpenHatchery,
  onToast,
  onClose,
}) => {
  const mode: HomeWorkshopV2Tab = initialTab;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const actionBusyRef = useRef(false);
  const [petIdx, setPetIdx] = useState<number>(() => {
    if (!initialSpriteUid) return 0;
    const idx = save.party.findIndex((p) => p.uid === initialSpriteUid);
    return idx >= 0 ? idx : 0;
  });

  // Wheel state (`大家努力转`)
  const [wheelRot, setWheelRot] = useState(0);
  const wheelRotRef = useRef(0);
  const wheelRafRef = useRef<number | null>(null);
  const [wheelSpinning, setWheelSpinning] = useState(false);
  const [wheelResult, setWheelResult] = useState<{ gain: number; jackpot: boolean } | null>(null);

  // IV state (`个体强化`)
  const [ivDeltas, setIvDeltas] = useState<Partial<Record<StatKey, number>>>({});

  // Nature state (`性格培育`)
  const [naturePopoverOpen, setNaturePopoverOpen] = useState(false);
  const [natureShowT3, setNatureShowT3] = useState(false);

  // Charm exploration & equip drawer state (`护符探险`)
  const [selectedBagSlot, setSelectedBagSlot] = useState<number | null>(null);
  const [lastFoundCharm, setLastFoundCharm] = useState<{ charm: CharmDef; advanced: boolean } | null>(null);
  const [charmEquipOpen, setCharmEquipOpen] = useState(false);
  const [activeCharmSlot, setActiveCharmSlot] = useState<number>(0);

  // Breeding state (`双树桩繁殖`)
  const allSprites = useMemo(() => [...save.party, ...save.storage], [save.party, save.storage]);
  const eligibleBreeders = useMemo(
    () => allSprites.filter((s) => s.level >= 20),
    [allSprites],
  );
  const [parentAUid, setParentAUid] = useState<string>(() => {
    const first = [...save.party, ...save.storage].find((s) => s.level >= 20);
    return first?.uid ?? '';
  });
  const [parentBUid, setParentBUid] = useState<string>(() => {
    const pool = [...save.party, ...save.storage].filter((s) => s.level >= 20);
    const first = pool[0];
    if (first) {
      const compat = pool.find((s) => s.uid !== first.uid && areSpritesCompatible(first, s).ok);
      if (compat) return compat.uid;
    }
    return pool[1]?.uid ?? '';
  });
  const [pickingParent, setPickingParent] = useState<'A' | 'B' | null>(null);

  // Badges state (`道馆勋章墙`)
  const [showAll24Gyms, setShowAll24Gyms] = useState(false);

  useEffect(() => {
    audio.playSfx('pageFlip');
    return () => {
      if (wheelRafRef.current !== null) cancelAnimationFrame(wheelRafRef.current);
    };
  }, []);

  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-workshop-esc', true, () => {
    if (naturePopoverOpen) {
      setNaturePopoverOpen(false);
      return;
    }
    if (pickingParent) {
      setPickingParent(null);
      return;
    }
    if (charmEquipOpen) {
      setCharmEquipOpen(false);
      return;
    }
    onClose();
  }, 78);

  const partyLen = save.party.length;
  const safePetIdx = partyLen > 0 ? ((petIdx % partyLen) + partyLen) % partyLen : 0;
  const sprite = save.party[safePetIdx] ?? null;
  const costumeBonus = getV2CostumeBonus(save);

  const stepPet = (dir: -1 | 1) => {
    if (partyLen <= 1) return;
    audio.playSfx('click');
    setPetIdx((cur) => (cur + dir + partyLen) % partyLen);
    setIvDeltas({});
  };

  /* ==================== 1. Effort Wheel (`大家努力转`) ==================== */
  const wheelQuotaAct = getV2QuotaActivity(quota, 'ev_wheel');
  const wheelQuotaUnready = isV2QuotaUnready(quota, 'ev_wheel');
  const wheelQuotaExhausted = isV2QuotaExhausted(quota, 'ev_wheel');
  const wheelDayKey = quota?.status === 'ready' ? quota.displayDate : save.daily.dateKey;
  const wheelFreeKey = `evWheelFree_${wheelDayKey}`;
  const wheelFreeLeft = Math.max(0, DAILY_FREE_WHEEL - Number(save.flags[wheelFreeKey] ?? 0));
  const evFruitCount = save.items.ev_fruit ?? 0;

  const handleSpinWheel = async (useFruit: boolean) => {
    if (wheelSpinning || actionBusyRef.current) return;
    if (wheelQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getV2QuotaBlockingMessage(quota));
      return;
    }
    if (wheelQuotaExhausted) {
      audio.playSfx('errorBuzz');
      onToast('今日努力值转盘次数已用完，可使用重置券加次或明日 00:00 再来哦！');
      return;
    }
    const isFree = !useFruit && wheelFreeLeft > 0;
    if (useFruit && evFruitCount <= 0) {
      onToast('背包里没有努力值果实了，可在道具商城购买！');
      return;
    }
    if (!useFruit && !isFree && save.pearls < WHEEL_COST_PEARLS) {
      onToast(`珍珠不足！转动一次需要 ${WHEEL_COST_PEARLS.toLocaleString()} 珍珠。`);
      return;
    }

    if (wheelQuotaAct && quota) {
      actionBusyRef.current = true;
      try {
        const qRes = await quota.consume('ev_wheel', 1);
        if (!qRes) {
          onToast('今日努力值转盘次数不足，可使用重置券补充次数哦！');
          return;
        }
      } finally {
        actionBusyRef.current = false;
      }
    }

    const wedgeIdx = useFruit ? 5 : pickWeightedWedgeIndex();
    const wedge = EFFORT_WHEEL_WEDGES[wedgeIdx]!;
    const baseMod = (360 - wedgeIdx * 60) % 360;
    const jitter = (Math.random() * 2 - 1) * 14;
    const startRot = wheelRotRef.current;
    const curMod = ((startRot % 360) + 360) % 360;
    let deltaMod = (baseMod + jitter - curMod + 720) % 360;
    if (deltaMod < 40) deltaMod += 360;
    const endRot = startRot + 360 * 4 + deltaMod;

    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      if (isFree) {
        next.flags[wheelFreeKey] = Number(next.flags[wheelFreeKey] ?? 0) + 1;
      } else if (useFruit) {
        next.items.ev_fruit = Math.max(0, (next.items.ev_fruit ?? 0) - 1);
      } else {
        next.pearls = Math.max(0, next.pearls - WHEEL_COST_PEARLS);
      }
      return next;
    });

    setWheelSpinning(true);
    setWheelResult(null);
    audio.playSfx('click');

    const startTime = performance.now();
    const duration = 1280;
    let lastTick = Math.floor(startRot / 60);

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 4);
      const cur = startRot + (endRot - startRot) * eased;
      wheelRotRef.current = cur;
      setWheelRot(cur);

      const tick = Math.floor(cur / 60);
      if (tick !== lastTick) {
        lastTick = tick;
        audio.playSfx('rouletteTick');
      }

      if (t < 1) {
        wheelRafRef.current = requestAnimationFrame(step);
      } else {
        wheelRafRef.current = null;
        setWheelSpinning(false);
        onUpdateSave((prev) => {
          const next = cloneV2Save(prev);
          next.v3.evPool = (next.v3.evPool ?? 0) + wedge.gain;
          next.stats.evWheelSpins += 1;
          return next;
        });
        setWheelResult({ gain: wedge.gain, jackpot: Boolean(wedge.jackpot) });
        audio.playSfx('rouletteWin');
        onToast(
          wedge.jackpot
            ? `超级大奖！努力值池 +${wedge.gain} 点，快去分配给伙伴吧！`
            : `转盘停在【+${wedge.gain} 努力值】！已存入努力值池！`,
        );
      }
    };
    wheelRafRef.current = requestAnimationFrame(step);
  };

  /* ==================== 2. IV Upgrade (`个体强化`) ==================== */
  const ivQuotaUnready = isV2QuotaUnready(quota, 'iv_upgrade');
  const ivQuotaExhausted = isV2QuotaExhausted(quota, 'iv_upgrade');
  const ivStoneCount = save.items.iv_stone ?? 0;
  const capsuleCount = save.items.quality_capsule ?? 0;

  const handleIvBoost = async () => {
    if (!sprite || actionBusyRef.current) return;
    const petName = getV2PetName(sprite);
    if (ivQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getV2QuotaBlockingMessage(quota));
      return;
    }
    if (ivQuotaExhausted) {
      audio.playSfx('errorBuzz');
      onToast('今日个体强化次数已用完，可使用重置券补充次数或明日 00:00 再来哦！');
      return;
    }
    if (isMaxIvs(sprite.ivs)) {
      onToast(`${petName} 已经是全六维 31 满个体啦！`);
      return;
    }
    const useStone = ivStoneCount > 0;
    const allAtLeast25 = STAT_META.every((m) => sprite.ivs[m.key] >= 25);
    if (!useStone && allAtLeast25) {
      onToast('常规强化已达 25 上限！请使用「个体修炼石」或「品质胶囊」突破至 31 满值！');
      return;
    }
    if (!useStone && save.pearls < IV_NUDGE_COST) {
      onToast(`珍珠不足！常规强化需要 ${IV_NUDGE_COST} 珍珠。`);
      return;
    }

    const targetUid = sprite.uid;
    if (authoritativeAction?.enabled) {
      actionBusyRef.current = true;
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionPetIvWash({ slotIndex, expectedVersion, spriteUid: targetUid }),
        );
        if (!res) return;
        const r = res.result;
        setIvDeltas(r.gains);
        audio.playSfx(r.unlockedShiny ? 'evolve' : 'buff');
        onToast(
          r.unlockedShiny
            ? `彩虹绽放！${petName} 晋升五品皇冠，觉醒稀有异色形态！`
            : r.usedStone
              ? `消耗个体修炼石，${petName} 全六维个体 +2！`
              : `${petName} 的个体天赋稳步提升了！`,
        );
      } finally {
        actionBusyRef.current = false;
      }
      return;
    }

    const nextIvs = { ...sprite.ivs };
    const gains: Partial<Record<StatKey, number>> = {};
    if (useStone) {
      for (const st of STAT_META) {
        const cur = nextIvs[st.key];
        const nv = Math.min(MAX_IV, cur + 2);
        if (nv > cur) {
          nextIvs[st.key] = nv;
          gains[st.key] = nv - cur;
        }
      }
    } else {
      const cands = STAT_META.filter((st) => nextIvs[st.key] < 25).sort(
        (a, b) => nextIvs[a.key] - nextIvs[b.key],
      );
      for (let i = 0; i < Math.min(cands.length, 3); i++) {
        const st = cands[i]!;
        const nv = Math.min(25, nextIvs[st.key] + 2);
        if (nv > nextIvs[st.key]) {
          gains[st.key] = nv - nextIvs[st.key];
          nextIvs[st.key] = nv;
        }
      }
    }
    const nextCrown = calcCrownGrade(nextIvs);
    const nextShiny = sprite.isShiny || nextCrown >= 5;
    const unlockedShiny = !sprite.isShiny && nextShiny;

    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const target = next.party.find((m) => m.uid === targetUid);
      if (target) {
        const beforeHp = calcStats(target, getV2CostumeBonus(next)).hp;
        target.ivs = { ...nextIvs };
        target.crownGrade = nextCrown;
        target.isShiny = nextShiny;
        const afterHp = calcStats(target, getV2CostumeBonus(next)).hp;
        if (target.hp > 0) target.hp = Math.min(afterHp, target.hp + Math.max(0, afterHp - beforeHp));
      }
      if (useStone) next.items.iv_stone = Math.max(0, (next.items.iv_stone ?? 0) - 1);
      else next.pearls = Math.max(0, next.pearls - IV_NUDGE_COST);
      return next;
    });
    setIvDeltas(gains);
    audio.playSfx(unlockedShiny ? 'evolve' : 'buff');
    onToast(
      unlockedShiny
        ? `彩虹绽放！${petName} 晋升五品皇冠，觉醒稀有异色形态！`
        : useStone
          ? `消耗个体修炼石，${petName} 全六维个体 +2！`
          : `${petName} 的个体天赋稳步提升了！`,
    );
  };

  const handleUseQualityCapsule = () => {
    if (!sprite) return;
    const petName = getV2PetName(sprite);
    if (capsuleCount <= 0) {
      onToast('背包里没有品质胶囊！可在道具商城或找比尔用邮票兑换。');
      return;
    }
    if (isMaxIvs(sprite.ivs)) {
      onToast(`${petName} 已经是五品全满 31 个体啦！`);
      return;
    }
    const preview = cloneV2Save(save);
    const prevTarget = preview.party.find((m) => m.uid === sprite.uid);
    if (!prevTarget) return;
    const check = useQualityCapsule(prevTarget, costumeBonus);
    if (!check.ok) {
      onToast(check.message);
      return;
    }
    const gains: Partial<Record<StatKey, number>> = {};
    for (const st of STAT_META) {
      const diff = prevTarget.ivs[st.key] - sprite.ivs[st.key];
      if (diff > 0) gains[st.key] = diff;
    }
    const targetUid = sprite.uid;
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const t = next.party.find((m) => m.uid === targetUid);
      if (t) useQualityCapsule(t, getV2CostumeBonus(next));
      next.items.quality_capsule = Math.max(0, (next.items.quality_capsule ?? 0) - 1);
      return next;
    });
    setIvDeltas(gains);
    audio.playSfx('evolve');
    onToast(`品质胶囊生效！${petName} 跃升 ${prevTarget.crownGrade} 品皇冠${prevTarget.isShiny ? ' · 异色觉醒' : ''}！`);
  };

  /* ==================== 3. Nature Cultivation (`性格培育`) ==================== */
  const natureQuotaUnready = isV2QuotaUnready(quota, 'nature_roll');
  const natureQuotaExhausted = isV2QuotaExhausted(quota, 'nature_roll');
  const natureTonicCount = save.items.nature_tonic ?? 0;
  const natureDayKey = quota?.status === 'ready' ? quota.displayDate : save.daily.dateKey;
  const natureDiscountKey = `natureDiscount_${natureDayKey}`;
  const natureDiscountUsed = Number(save.flags[natureDiscountKey] ?? 0);
  const natureDiscountLeft = Math.max(0, NATURE_DAILY_DISCOUNT_LIMIT - natureDiscountUsed);
  const currentNatureRollCost = natureDiscountLeft > 0 ? NATURE_DISCOUNT_COST : NATURE_ROLL_COST;
  const curNature = sprite ? getNature(sprite.nature) : null;

  const handleRollNature = async () => {
    if (!sprite || actionBusyRef.current) return;
    if (natureQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getV2QuotaBlockingMessage(quota));
      return;
    }
    if (natureQuotaExhausted) {
      audio.playSfx('errorBuzz');
      onToast('今日性格重塑次数已用完，可使用重置券加次或明日 00:00 再来哦！');
      return;
    }
    if (save.pearls < currentNatureRollCost) {
      onToast(`珍珠不足！培育性格需要 ${currentNatureRollCost} 珍珠。`);
      return;
    }
    const targetUid = sprite.uid;
    const petName = getV2PetName(sprite);
    if (authoritativeAction?.enabled) {
      actionBusyRef.current = true;
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionPetNatureRoll({ slotIndex, expectedVersion, spriteUid: targetUid }),
        );
        if (!res) return;
        const pickedDef = getNature(res.result.newNature);
        audio.playSfx('buff');
        onToast(
          pickedDef.plus && pickedDef.minus
            ? `${petName} 培育出新性格【${pickedDef.name}】（↑${STAT_LABEL_MAP[pickedDef.plus]} ↓${STAT_LABEL_MAP[pickedDef.minus]}）！`
            : `${petName} 培育出新性格【${res.result.newNature}】！`,
        );
      } finally {
        actionBusyRef.current = false;
      }
      return;
    }
    const nowNature = getNature(sprite.nature);
    const baseName = nowNature.name.replace(/[ⅡⅢ]/g, '');
    const pool = BASIC_NATURES_12.filter((n) => n.plus !== null && n.name !== baseName);
    const picked = pool[Math.floor(Math.random() * pool.length)]!;
    const usedDiscount = natureDiscountLeft > 0;

    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      next.pearls = Math.max(0, next.pearls - currentNatureRollCost);
      if (usedDiscount) {
        next.flags[natureDiscountKey] = Number(next.flags[natureDiscountKey] ?? 0) + 1;
      }
      const t = next.party.find((m) => m.uid === targetUid);
      if (t) t.nature = picked.name;
      return next;
    });
    audio.playSfx('buff');
    onToast(
      `${petName} 培育出新性格【${picked.name}】（↑${STAT_LABEL_MAP[picked.plus!]} ↓${STAT_LABEL_MAP[picked.minus!]}）！`,
    );
  };

  const handleUpgradeNatureT2 = async () => {
    if (!sprite || actionBusyRef.current) return;
    const nowNature = getNature(sprite.nature);
    const petName = getV2PetName(sprite);
    if (nowNature.tier >= 2) {
      onToast(`${petName} 已经是高阶性格【${nowNature.name}】啦！`);
      return;
    }
    const useTonic = natureTonicCount > 0;
    if (!useTonic && save.pearls < NATURE_T2_COST) {
      onToast(`需要 1 瓶性格药剂或 ${NATURE_T2_COST.toLocaleString()} 珍珠！`);
      return;
    }
    const targetUid = sprite.uid;
    if (authoritativeAction?.enabled) {
      actionBusyRef.current = true;
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionPetNatureUpgrade({ slotIndex, expectedVersion, spriteUid: targetUid }),
        );
        if (!res) return;
        audio.playSfx('levelUp');
        onToast(`进阶成功！${petName} 领悟高阶性格【${res.result.newNature}】（+14% / -8%）！`);
      } finally {
        actionBusyRef.current = false;
      }
      return;
    }
    const spDef = getSpecies(sprite.speciesId);
    const chosenBase =
      nowNature.plus !== null ? nowNature.name : spDef.recommendedNature.replace(/[ⅡⅢ]/g, '') || '固执';
    const nextName = `${chosenBase}Ⅱ`;

    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      if (useTonic) next.items.nature_tonic = Math.max(0, (next.items.nature_tonic ?? 0) - 1);
      else next.pearls = Math.max(0, next.pearls - NATURE_T2_COST);
      const t = next.party.find((m) => m.uid === targetUid);
      if (t) t.nature = nextName;
      return next;
    });
    audio.playSfx('levelUp');
    onToast(`进阶成功！${petName} 领悟高阶性格【${nextName}】（+14% / -8%）！`);
  };

  /* ==================== 4. Charm Exploration & Hexagram Equip (`护符探险`) ==================== */
  const charmTier: 1 | 2 | 3 = save.v3.hunts.charm.tier ?? 1;
  const activeZone = CHARM_ZONES.find((z) => z.tier === charmTier) ?? CHARM_ZONES[0]!;
  const charmSlots = useMemo<(string | null)[]>(
    () => Array.from({ length: 6 }, (_, i) => sprite?.charms[i] ?? null),
    [sprite],
  );
  const ownedBagCharms = useMemo(
    () =>
      save.charmInventory
        .map((cid, idx) => ({ idx, charm: CHARMS_BY_ID[cid] ?? null }))
        .filter((x): x is { idx: number; charm: CharmDef } => x.charm !== null),
    [save.charmInventory],
  );
  const selectedBagEntry =
    selectedBagSlot !== null ? ownedBagCharms[selectedBagSlot] ?? null : null;

  const charmBonusSummary = useMemo(() => {
    const flat: Partial<Record<StatKey, number>> = {};
    const pct: Partial<Record<StatKey, number>> = {};
    for (const cid of charmSlots) {
      if (!cid) continue;
      const c = CHARMS_BY_ID[cid];
      if (!c) continue;
      flat[c.stat] = (flat[c.stat] ?? 0) + c.flatBonus;
      if (c.pctBonus) pct[c.stat] = (pct[c.stat] ?? 0) + c.pctBonus;
    }
    return STAT_META.filter((m) => (flat[m.key] ?? 0) > 0 || (pct[m.key] ?? 0) > 0).map((m) => {
      const f = flat[m.key] ?? 0;
      const p = Math.round((pct[m.key] ?? 0) * 100);
      return `${m.label} +${f}${p > 0 ? `(+${p}%)` : ''}`;
    });
  }, [charmSlots]);

  const handleExploreCharm = () => {
    if (ownedBagCharms.length >= MAX_CHARM_BAG_SLOTS) {
      onToast('16 格护符袋已满！请先点击护符装备给精灵或出售腾出空间。');
      return;
    }
    if (save.pearls < activeZone.costPearls) {
      onToast(`珍珠不足！探索【${activeZone.name}】需要 ${activeZone.costPearls.toLocaleString()} 珍珠。`);
      return;
    }
    const found = rollCharmForZone(activeZone);
    let nextTier: 1 | 2 | 3 = activeZone.tier;
    let advanced = false;
    if (activeZone.tier === 1) {
      if (Math.random() < activeZone.advanceChance) {
        nextTier = 2;
        advanced = true;
      }
    } else if (activeZone.tier === 2) {
      if (Math.random() < activeZone.advanceChance) {
        nextTier = 3;
        advanced = true;
      } else {
        nextTier = 1;
      }
    } else {
      nextTier = Math.random() < activeZone.advanceChance ? 3 : 1;
    }

    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      next.pearls = Math.max(0, next.pearls - activeZone.costPearls);
      next.charmInventory.push(found.id);
      next.v3.hunts.charm.tier = nextTier;
      next.v3.hunts.charm.todayTries += 1;
      return next;
    });
    setLastFoundCharm({ charm: found, advanced });
    audio.playSfx(found.rarity === '优秀' ? 'rouletteWin' : 'buff');
    onToast(
      `在【${activeZone.name}】寻得${found.rarity === '优秀' ? '稀有' : ''}【${found.name}】（${STAT_LABEL_MAP[found.stat]} +${found.flatBonus}）${advanced ? `！发现通往【${CHARM_ZONES[nextTier - 1]!.name}】的秘道！` : '！'}`,
    );
  };

  const handleSellCharmAtIndex = (bagIndex: number) => {
    const entry = ownedBagCharms[bagIndex];
    if (!entry) return;
    const sellPrice = calcCharmSellPrice(entry.charm);
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      if (entry.idx >= 0 && entry.idx < next.charmInventory.length) {
        next.charmInventory.splice(entry.idx, 1);
        next.pearls += sellPrice;
      }
      return next;
    });
    setSelectedBagSlot(null);
    audio.playSfx('coin');
    onToast(`出售【${entry.charm.name}】，换回 +${sellPrice.toLocaleString()} 珍珠！`);
  };

  const handleSellCommonCharms = () => {
    const commons = ownedBagCharms.filter((e) => e.charm.rarity === '普通');
    if (commons.length === 0) {
      onToast('当前护符袋里没有可一键出售的普通护符！');
      return;
    }
    const gain = commons.reduce((sum, e) => sum + calcCharmSellPrice(e.charm), 0);
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      next.charmInventory = next.charmInventory.filter((cid) => CHARMS_BY_ID[cid]?.rarity !== '普通');
      next.pearls += gain;
      return next;
    });
    setSelectedBagSlot(null);
    audio.playSfx('coin');
    onToast(`已一键出售 ${commons.length} 枚普通护符，共获得 +${gain.toLocaleString()} 珍珠！`);
  };

  const handleEquipCharm = (charmId: string) => {
    if (!sprite) return;
    const cDef = CHARMS_BY_ID[charmId];
    if (!cDef) return;
    const targetUid = sprite.uid;
    const emptyIdx = charmSlots.findIndex((c) => !c);
    const slotIdx = !charmSlots[activeCharmSlot]
      ? activeCharmSlot
      : emptyIdx >= 0
        ? emptyIdx
        : activeCharmSlot;

    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const idx = next.charmInventory.indexOf(charmId);
      if (idx === -1) return prev;
      next.charmInventory.splice(idx, 1);
      const t = next.party.find((m) => m.uid === targetUid);
      if (t) {
        while (t.charms.length < 6) t.charms.push(null);
        const old = t.charms[slotIdx];
        if (old) next.charmInventory.push(old);
        t.charms[slotIdx] = charmId;
      }
      return next;
    });
    setActiveCharmSlot(slotIdx);
    audio.playSfx('buff');
    onToast(`已为 ${getV2PetName(sprite)} 第 ${slotIdx + 1} 星槽镶嵌【${cDef.name}】！`);
  };

  const handleUnequipCharm = (slotIdx: number) => {
    if (!sprite) return;
    const cid = charmSlots[slotIdx];
    if (!cid) return;
    const targetUid = sprite.uid;
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      next.charmInventory.push(cid);
      const t = next.party.find((m) => m.uid === targetUid);
      if (t) t.charms[slotIdx] = null;
      return next;
    });
    audio.playSfx('click');
    onToast(`已卸下【${CHARMS_BY_ID[cid]?.name ?? '护符'}】，放回护符袋！`);
  };

  /* ==================== 5. Dual-Stump Breeding (`双树桩繁殖`) ==================== */
  const parentA = allSprites.find((s) => s.uid === parentAUid) ?? null;
  const parentB = allSprites.find((s) => s.uid === parentBUid) ?? null;

  const breedCheck = useMemo(() => {
    if (!parentA || !parentB) return { ok: false, recipe: null as BreedingRecipe | null };
    return areSpritesCompatible(parentA, parentB);
  }, [parentA, parentB]);

  const matchedRecipe = breedCheck.recipe;
  const canBreed = breedCheck.ok;

  const sortedPickerSprites = useMemo(() => {
    const otherParent = pickingParent === 'A' ? parentB : parentA;
    const wantGender: 'M' | 'F' = pickingParent === 'B' ? 'F' : 'M';
    return [...eligibleBreeders].sort((a, b) => {
      const aCompat = otherParent ? areSpritesCompatible(a, otherParent).ok : false;
      const bCompat = otherParent ? areSpritesCompatible(b, otherParent).ok : false;
      if (aCompat !== bCompat) return aCompat ? -1 : 1;
      const aGen = a.gender === wantGender ? 1 : 0;
      const bGen = b.gender === wantGender ? 1 : 0;
      if (aGen !== bGen) return bGen - aGen;
      return b.level - a.level;
    });
  }, [eligibleBreeders, parentA, parentB, pickingParent]);

  const handleStartBreed = () => {
    if (!parentA || !parentB) {
      onToast('请先点击左右树桩，各选一只 Lv.20+ 的精灵！');
      return;
    }
    if (save.eggs.length >= MAX_HATCHERY_NESTS) {
      onToast('孵蛋室 4 个暖巢已满！请先前往孵蛋室破壳一颗精灵蛋。');
      return;
    }
    if (!canBreed) {
      onToast('请挑选同一进化链或经典配方组合的两只 Lv.20+ 精灵！');
      return;
    }
    if (save.pearls < BREED_FEE_PEARLS) {
      onToast(`珍珠不足！双树桩繁殖需要 ${BREED_FEE_PEARLS.toLocaleString()} 珍珠。`);
      return;
    }
    const resultSpeciesId = matchedRecipe
      ? matchedRecipe.resultSpeciesId
      : getSpecies(parentA.speciesId).baseStageId;
    const shinyChance = matchedRecipe ? matchedRecipe.shinyBonusChance : 0.18;
    const minIvFloor = matchedRecipe ? (matchedRecipe.id === 'breed_dragon' ? 24 : 20) : 16;
    const hatchSeconds = matchedRecipe ? Math.max(30, matchedRecipe.hatchSteps) : 45;
    const label = matchedRecipe ? matchedRecipe.resultLabel : `${getSpecies(resultSpeciesId).name} 精灵蛋`;
    const nowMs = Date.now();
    const newEgg: EggInstance = {
      uid: makeUid('egg'),
      recipeId: matchedRecipe?.id ?? 'generic',
      speciesId: resultSpeciesId,
      label,
      progress: 0,
      maxProgress: hatchSeconds,
      guaranteedShiny: Math.random() < shinyChance,
      minIvFloor,
      createdAt: new Date(nowMs).toISOString(),
    };
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      next.pearls = Math.max(0, next.pearls - BREED_FEE_PEARLS);
      next.eggs.push(newEgg);
      next.flags[`eggStartMs_${newEgg.uid}`] = nowMs;
      return next;
    });
    audio.playSfx('heartPop');
    onToast(`树桩共鸣成功！获得【${label}】，已送往精灵孵蛋室升温！`);
  };

  /* ==================== 7. Daily Rewards (`每日福利`) ==================== */
  const thermoQuotaAct = getV2QuotaActivity(quota, 'thermometer');
  const signinQuotaAct = getV2QuotaActivity(quota, 'daily_signin');
  const thermoQuotaUnready = isV2QuotaUnready(quota, 'thermometer');
  const signinQuotaUnready = isV2QuotaUnready(quota, 'daily_signin');
  const claimedSigninDays = Math.max(0, Math.min(7, Number(save.flags.signinStreak ?? 0)));
  const nextSigninDay = claimedSigninDays >= 7 ? 7 : claimedSigninDays + 1;

  const handleClaimThermometer = async () => {
    if (actionBusyRef.current || save.daily.thermometerClaimed) return;
    if (thermoQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getV2QuotaBlockingMessage(quota));
      return;
    }
    let claimedDateKey: string | null = null;
    if (thermoQuotaAct && quota) {
      actionBusyRef.current = true;
      try {
        const qRes = await quota.consume('thermometer', 1);
        if (!qRes) {
          onToast('今日幸运体温计已经领过啦，明日 00:00 准时刷新哦！');
          return;
        }
        claimedDateKey = qRes.serverDate || quota.displayDate;
      } finally {
        actionBusyRef.current = false;
      }
    }
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      healParty(next.party, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus);
      next.pearls += 1500;
      next.stamina = next.maxStamina;
      if (claimedDateKey) next.daily.dateKey = claimedDateKey;
      next.daily.thermometerClaimed = true;
      return next;
    });
    audio.playSfx('healMachine');
    onToast('已领取阳光体温礼！获得 +1,500 珍珠，全队体力、PP 与行动力已回满！');
  };

  const handleClaimSigninDay = async () => {
    if (actionBusyRef.current || save.daily.signedIn) return;
    if (signinQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getV2QuotaBlockingMessage(quota));
      return;
    }
    let claimedDateKey: string | null = null;
    if (signinQuotaAct && quota) {
      actionBusyRef.current = true;
      try {
        const qRes = await quota.consume('daily_signin', 1);
        if (!qRes) {
          onToast('今日签到礼已经领过啦，明日 00:00 准时刷新哦！');
          return;
        }
        claimedDateKey = qRes.serverDate || quota.displayDate;
      } finally {
        actionBusyRef.current = false;
      }
    }
    const reward = SIGNIN_7_DAYS[nextSigninDay - 1]!;
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      next.pearls += reward.pearls ?? 0;
      next.stamps += reward.stamps ?? 0;
      if (reward.items) {
        for (const it of reward.items) {
          next.items[it.itemId] = (next.items[it.itemId] ?? 0) + it.count;
        }
      }
      if (claimedDateKey) next.daily.dateKey = claimedDateKey;
      next.daily.signedIn = true;
      next.flags.signinStreak = nextSigninDay;
      return next;
    });
    audio.playSfx('badge');
    onToast(`第 ${nextSigninDay} 天签到成功！获得 ${reward.sub}！`);
  };

  /* ---- Shared Hexagram geometry for Charm Equip Drawer ---- */
  const triA = [0, 2, 4]
    .map((i) => {
      const p = polarToCartesian(120, 120, 86, HEX_ANGLES[i]!);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');
  const triB = [1, 3, 5]
    .map((i) => {
      const p = polarToCartesian(120, 120, 86, HEX_ANGLES[i]!);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');

  const gyms = save.badges.includes('badge_steel') ? PLAYABLE_GYMS : ALL_GYMS;
  const showPearlCurrency = mode !== 'badges';
  const showStampCurrency = mode === 'daily';

  return (
    <div
      ref={rootRef}
      className="v2-wk-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={WINDOW_TITLE[mode]}
      data-v2-screen="workshop"
      data-v2-wk-tab={mode}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`v2-wk-shell v2-wk-shell--${mode}`}>
        {/* Top Sculpted Single-Purpose Ribbon Header */}
        <div className="v2-wk-ribbon" aria-hidden="true">
          <img
            src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
            alt=""
            className="v2-wk-ribbon-img"
          />
          <h2 className="v2-wk-ribbon-title">{WINDOW_TITLE[mode]}</h2>
        </div>

        {/* Circular Painted Close Button */}
        <button
          type="button"
          className="v2-wk-close-btn"
          aria-label={`关闭${WINDOW_TITLE[mode]}`}
          data-v2-autofocus="true"
          onClick={() => {
            audio.playSfx('click');
            onClose();
          }}
        >
          <img src={assetUrl('./assets/v2/overworld/btn_close_round.png')} alt="" className="v2-wk-close-img" />
        </button>

        {/* Sunlit 9-Slice Main Board */}
        <div className="v2-wk-board" style={getSunnyTile9SliceStyle(24, 18)}>
          {/* ==================== 1. 大家努力转 (`wheel`) ==================== */}
          {mode === 'wheel' && (
            <div className="v2-wk-pane">
              <div className="v2-wk-topbar">
                <div className="v2-wk-top-left">
                  <span className="v2-wk-status-chip">
                    今日免费：<strong>{wheelFreeLeft}</strong> 次
                  </span>
                  <span className="v2-wk-status-chip">
                    努力果 ×<strong>{evFruitCount}</strong>
                  </span>
                </div>
                {showPearlCurrency && (
                  <div className="v2-wk-currency-bar">
                    <span className="v2-wk-curr-chip">
                      <img src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')} alt="" className="v2-wk-curr-ic" />
                      <strong>{save.pearls.toLocaleString()}</strong>
                    </span>
                  </div>
                )}
              </div>

              <div className="v2-wk-wheel-layout">
                {/* Left: Cheerful Grass Mascot + Effort Pool + Go Allocate */}
                <div className="v2-wk-wheel-mascot-col" style={getSunnyTile9SliceStyle(14, 10)}>
                  <div className="v2-wk-mascot-stage">
                    <div className="v2-wk-stage-halo" aria-hidden="true" />
                    <img
                      src={assetUrl('./assets/v2/battle/pedestal_grass.png')}
                      alt=""
                      className="v2-wk-mascot-pedestal"
                      aria-hidden="true"
                    />
                    <img
                      src={assetUrl('./assets/sprites/youyalu.png')}
                      alt="幼芽鹿"
                      className="v2-wk-mascot-sprite v2-wk-breathe"
                      onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                    />
                  </div>

                  <div className="v2-wk-pool-plaque" style={getSunnyTile9SliceStyle(10, 7)}>
                    <span className="v2-wk-pool-lbl">当前努力值池</span>
                    <strong className="v2-wk-pool-num">{save.v3.evPool}</strong>
                  </div>

                  {onOpenEvAllocator && (
                    <ActionPlateButton
                      tone="sapphire"
                      size="sm"
                      label="去分配努力值"
                      onClick={() => {
                        audio.playSfx('click');
                        onOpenEvAllocator();
                      }}
                    />
                  )}
                  {charmUnlocked && onOpenCharm && (
                    <ActionPlateButton
                      tone="gold"
                      size="sm"
                      label="打开六芒星护符盘"
                      onClick={() => {
                        audio.playSfx('click');
                        onOpenCharm();
                      }}
                    />
                  )}

                  <div className="v2-wk-tip-bar">
                    {wheelSpinning
                      ? '转盘飞转中……好运马上降临！'
                      : wheelResult
                        ? `恭喜获得 +${wheelResult.gain} 努力值${wheelResult.jackpot ? '（超级大奖！）' : '！'}`
                        : '转动转盘赢取努力值，存入努力池自由分配！'}
                  </div>
                </div>

                {/* Right: Big Joyful 2014 Effort Wheel + Centered 开始 Orb */}
                <div className="v2-wk-wheel-center-col" style={getSunnyTile9SliceStyle(14, 10)}>
                  <div className="v2-wk-big-wheel-wrap">
                    <svg width="42" height="36" viewBox="0 0 42 38" className="v2-wk-pointer" aria-hidden="true">
                      <polygon
                        points="21,36 5,7 37,7"
                        fill="#FF5A36"
                        stroke="#3E1F0D"
                        strokeWidth="3.2"
                        strokeLinejoin="round"
                      />
                      <polygon points="21,27 11,10 31,10" fill="#FF9A7B" />
                      <circle cx="21" cy="10" r="5" fill="#FFE26A" stroke="#3E1F0D" strokeWidth="2.2" />
                    </svg>

                    <svg width="304" height="304" viewBox="0 0 300 300" role="img" aria-label="大家努力转转盘">
                      <defs>
                        <radialGradient id="wkBigRimGrad" cx="45%" cy="22%" r="80%">
                          <stop offset="0%" stopColor="#FFF099" />
                          <stop offset="55%" stopColor="#F59E0B" />
                          <stop offset="100%" stopColor="#9A4809" />
                        </radialGradient>
                        <radialGradient id="wkStartOrbGrad" cx="35%" cy="28%" r="72%">
                          <stop offset="0%" stopColor="#FFFDE0" />
                          <stop offset="48%" stopColor="#FFD13B" />
                          <stop offset="100%" stopColor="#D96B08" />
                        </radialGradient>
                      </defs>
                      <circle cx="150" cy="150" r="144" fill="url(#wkBigRimGrad)" stroke="#3E1F0D" strokeWidth="4.8" />
                      {Array.from({ length: 12 }).map((_, i) => {
                        const p = polarToCartesian(150, 150, 135, i * 30 - 90);
                        return (
                          <circle
                            key={i}
                            cx={p.x}
                            cy={p.y}
                            r="4.6"
                            fill={i % 2 === 0 ? '#FFFDF0' : '#FFE066'}
                            stroke="#3E1F0D"
                            strokeWidth="1.4"
                          />
                        );
                      })}

                      <g transform={`rotate(${wheelRot.toFixed(2)} 150 150)`}>
                        {EFFORT_WHEEL_WEDGES.map((w, idx) => {
                          const startDeg = -120 + idx * 60;
                          const endDeg = startDeg + 60;
                          const pos = polarToCartesian(150, 150, 86, startDeg + 30);
                          return (
                            <g key={w.id}>
                              <path
                                d={describeSectorPath(150, 150, 125, startDeg, endDeg)}
                                fill={w.fill}
                                stroke="#3E1F0D"
                                strokeWidth="3.2"
                                strokeLinejoin="round"
                              />
                              <g transform={`rotate(${(-wheelRot).toFixed(2)} ${pos.x.toFixed(2)} ${pos.y.toFixed(2)})`}>
                                <text
                                  x={pos.x}
                                  y={pos.y - 8}
                                  textAnchor="middle"
                                  dominantBaseline="central"
                                  fontSize={w.jackpot ? '22' : '24'}
                                  fontWeight="900"
                                  fill="#FFFDF5"
                                  stroke="#3E1F0D"
                                  strokeWidth="4.6"
                                  style={{ paintOrder: 'stroke fill' }}
                                >
                                  {w.label}
                                </text>
                                <text
                                  x={pos.x}
                                  y={pos.y + 14}
                                  textAnchor="middle"
                                  dominantBaseline="central"
                                  fontSize="11.5"
                                  fontWeight="900"
                                  fill={w.accent}
                                  stroke="#3E1F0D"
                                  strokeWidth="2.8"
                                  style={{ paintOrder: 'stroke fill' }}
                                >
                                  {w.sub}
                                </text>
                              </g>
                            </g>
                          );
                        })}
                        <circle cx="150" cy="150" r="125" fill="none" stroke="#3E1F0D" strokeWidth="3.4" />
                      </g>

                      {/* Bold Centered Golden 开始 Spin Orb */}
                      <g
                        role="button"
                        tabIndex={0}
                        aria-label="开始转动大家努力转"
                        data-v2-wk-spin="true"
                        style={{ cursor: wheelSpinning ? 'default' : 'pointer' }}
                        onClick={() => handleSpinWheel(false)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleSpinWheel(false);
                          }
                        }}
                      >
                        <circle
                          cx="150"
                          cy="150"
                          r="38"
                          fill="url(#wkStartOrbGrad)"
                          stroke="#3E1F0D"
                          strokeWidth="4"
                        />
                        <circle cx="150" cy="150" r="32" fill="none" stroke="#FFF8C8" strokeWidth="2" opacity="0.85" />
                        <text
                          x="150"
                          y="151"
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize="20"
                          fontWeight="900"
                          fill="#FFFDF5"
                          stroke="#7C2D04"
                          strokeWidth="4.2"
                          style={{ paintOrder: 'stroke fill', pointerEvents: 'none' }}
                        >
                          {wheelSpinning ? '旋转' : '开始'}
                        </text>
                      </g>
                    </svg>
                  </div>

                  <div className="v2-wk-wheel-cost-row">
                    <span className="v2-wk-cost-pill">
                      <img src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')} alt="" className="v2-wk-curr-ic" />
                      {wheelFreeLeft > 0 ? (
                        <strong>今日免费（剩 {wheelFreeLeft} 次）</strong>
                      ) : (
                        <>消耗珍珠：<strong>{WHEEL_COST_PEARLS.toLocaleString()}</strong></>
                      )}
                    </span>
                    <WkPill
                      label={`努力值果实 +15 (×${evFruitCount})`}
                      disabled={wheelSpinning || evFruitCount <= 0}
                      onClick={() => void handleSpinWheel(true)}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ==================== 2. 个体强化 (`iv`) ==================== */}
          {mode === 'iv' && sprite && (
            <div className="v2-wk-pane">
              <div className="v2-wk-topbar">
                <div className="v2-wk-top-left">
                  <span className="v2-wk-status-chip">
                    个体修炼石 ×<strong>{ivStoneCount}</strong>
                  </span>
                  <span className="v2-wk-status-chip">
                    品质胶囊 ×<strong>{capsuleCount}</strong>
                  </span>
                </div>
                <div className="v2-wk-currency-bar">
                  <span className="v2-wk-curr-chip">
                    <img src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')} alt="" className="v2-wk-curr-ic" />
                    <strong>{save.pearls.toLocaleString()}</strong>
                  </span>
                </div>
              </div>

              <div className="v2-wk-two-col">
                {/* Left: ◀ [Big Breathing Pet + 1~5 Crown Progress] ▶ */}
                <div className="v2-wk-hero-col" style={getSunnyTile9SliceStyle(14, 10)}>
                  <div className="v2-wk-hero-top">
                    <div className="v2-wk-hero-title-row">
                      <ElementOrbBadge element={getSpecies(sprite.speciesId).types[0]} size={24} />
                      <h3 className="v2-wk-pet-title">{getV2PetName(sprite)}</h3>
                      <span className="v2-wk-lv-tag">Lv.{sprite.level}</span>
                    </div>
                    <span className="v2-wk-avg-pill">
                      均天赋 <strong>{Math.floor(STAT_META.reduce((s, m) => s + sprite.ivs[m.key], 0) / 6)}</strong>/31
                    </span>
                  </div>

                  <div className="v2-wk-crown-banner">
                    <CrownRow grade={sprite.crownGrade} size={20} />
                    <span className="v2-wk-crown-lbl">
                      {sprite.crownGrade} 品皇冠{sprite.isShiny ? ' · 异色觉醒' : ''}
                    </span>
                  </div>

                  <div className="v2-wk-carousel-stage">
                    <button
                      type="button"
                      className="v2-wk-arrow-btn"
                      aria-label="切换上一只精灵"
                      disabled={partyLen <= 1}
                      onClick={() => stepPet(-1)}
                    >
                      ◀
                    </button>

                    <div className="v2-wk-pedestal-stage">
                      <div className="v2-wk-stage-halo" aria-hidden="true" />
                      <img
                        src={assetUrl(resolveV2PedestalPath(getSpecies(sprite.speciesId).types[0]))}
                        alt=""
                        className="v2-wk-stage-pedestal"
                        aria-hidden="true"
                      />
                      <div className="v2-wk-ground-shadow" aria-hidden="true" />
                      <img
                        src={assetUrl(getSpriteAssetPath(getDisplaySpeciesId(sprite), sprite.isShiny))}
                        alt={getV2PetName(sprite)}
                        className="v2-wk-stage-sprite v2-wk-breathe"
                        style={{
                          filter: getSpriteShinyFilter(getDisplaySpeciesId(sprite), sprite.isShiny, false) || undefined,
                        }}
                        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                      />
                    </div>

                    <button
                      type="button"
                      className="v2-wk-arrow-btn"
                      aria-label="切换下一只精灵"
                      disabled={partyLen <= 1}
                      onClick={() => stepPet(1)}
                    >
                      ▶
                    </button>
                  </div>

                  <div className="v2-wk-tip-bar">
                    队伍 {safePetIdx + 1}/{partyLen} · 均天赋达 26 即晋升 5 品彩冠觉醒异色！
                  </div>
                </div>

                {/* Right: 6 Crisp IV Progress Bars (0–31) + Action Buttons */}
                <div className="v2-wk-gauge-col" style={getSunnyTile9SliceStyle(14, 10)}>
                  <div className="v2-wk-sec-title">六维个体天赋（0 ~ 31）</div>

                  <div className="v2-wk-stat-list">
                    {STAT_META.map((st) => {
                      const val = sprite.ivs[st.key];
                      const pct = Math.min(100, (val / MAX_IV) * 100);
                      const d = ivDeltas[st.key] ?? 0;
                      return (
                        <div key={st.key} className={`v2-wk-stat-row${d > 0 ? ' v2-wk-stat-row--hit' : ''}`}>
                          <div className="v2-wk-stat-top">
                            <span className="v2-wk-stat-lbl">{st.label}</span>
                            <span className="v2-wk-stat-val">
                              {d > 0 && <em className="v2-wk-delta">+{d}</em>}
                              {val} / {MAX_IV}
                            </span>
                          </div>
                          <div className="v2-wk-bar-track">
                            <div
                              className="v2-wk-bar-fill"
                              style={{
                                width: `${pct}%`,
                                background:
                                  val >= 26
                                    ? 'linear-gradient(90deg, #fbbf24 0%, #f59e0b 100%)'
                                    : `linear-gradient(90deg, ${st.color} 0%, ${st.dark} 100%)`,
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="v2-wk-btn-row">
                    <ActionPlateButton
                      tone="sapphire"
                      size="sm"
                      label={ivStoneCount > 0 ? '修炼石 +2' : '个体强化'}
                      dataAttrs={{ 'data-v2-wk-iv-boost': 'true' }}
                      disabled={isMaxIvs(sprite.ivs)}
                      onClick={handleIvBoost}
                    />
                    <ActionPlateButton
                      tone="gold"
                      size="sm"
                      label="品质胶囊"
                      disabled={capsuleCount <= 0 || isMaxIvs(sprite.ivs)}
                      onClick={handleUseQualityCapsule}
                    />
                  </div>
                  <div className="v2-wk-tip-bar">
                    {ivStoneCount > 0
                      ? '优先消耗个体修炼石（全六维 +2），品质胶囊直升 5 品异色'
                      : `常规强化消耗 ${IV_NUDGE_COST} 珍珠；品质胶囊直升 5 品异色`}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ==================== 3. 性格培育 (`nature`) ==================== */}
          {mode === 'nature' && sprite && curNature && (
            <div className="v2-wk-pane v2-wk-pane--rel">
              <div className="v2-wk-topbar">
                <div className="v2-wk-top-left">
                  <span className="v2-wk-status-chip">
                    特惠次数：<strong>{natureDiscountLeft}</strong>/{NATURE_DAILY_DISCOUNT_LIMIT}
                  </span>
                  <span className="v2-wk-status-chip">
                    性格药剂 ×<strong>{natureTonicCount}</strong>
                  </span>
                  <WkPill
                    label="性格一览"
                    active={naturePopoverOpen}
                    onClick={() => {
                      audio.playSfx('click');
                      setNaturePopoverOpen((v) => !v);
                    }}
                  />
                </div>
                <div className="v2-wk-currency-bar">
                  <span className="v2-wk-curr-chip">
                    <img src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')} alt="" className="v2-wk-curr-ic" />
                    <strong>{save.pearls.toLocaleString()}</strong>
                  </span>
                </div>
              </div>

              <div className="v2-wk-nature-main">
                {/* Left: ◀ BIG Breathing Pet ▶ (Mirrors 2014 1797014255204_fdf2cff1af451e8a.jpg) */}
                <div className="v2-wk-nature-pet-box" style={getSunnyTile9SliceStyle(14, 10)}>
                  <div className="v2-wk-carousel-stage v2-wk-carousel-stage--tall">
                    <button
                      type="button"
                      className="v2-wk-arrow-btn"
                      aria-label="上一只精灵"
                      disabled={partyLen <= 1}
                      onClick={() => stepPet(-1)}
                    >
                      ◀
                    </button>

                    <div className="v2-wk-pedestal-stage">
                      <div className="v2-wk-stage-halo" aria-hidden="true" />
                      <img
                        src={assetUrl(resolveV2PedestalPath(getSpecies(sprite.speciesId).types[0]))}
                        alt=""
                        className="v2-wk-stage-pedestal"
                        aria-hidden="true"
                      />
                      <div className="v2-wk-ground-shadow" aria-hidden="true" />
                      <img
                        src={assetUrl(getSpriteAssetPath(getDisplaySpeciesId(sprite), sprite.isShiny))}
                        alt={getV2PetName(sprite)}
                        className="v2-wk-stage-sprite v2-wk-stage-sprite--big v2-wk-breathe"
                        style={{
                          filter: getSpriteShinyFilter(getDisplaySpeciesId(sprite), sprite.isShiny, false) || undefined,
                        }}
                        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                      />
                    </div>

                    <button
                      type="button"
                      className="v2-wk-arrow-btn"
                      aria-label="下一只精灵"
                      disabled={partyLen <= 1}
                      onClick={() => stepPet(1)}
                    >
                      ▶
                    </button>
                  </div>

                  <div className="v2-wk-nature-pet-foot">
                    <ElementOrbBadge element={getSpecies(sprite.speciesId).types[0]} size={24} />
                    <strong>{getV2PetName(sprite)}</strong>
                    <span className="v2-wk-lv-tag">Lv.{sprite.level}</span>
                    <span className="v2-wk-pet-counter">{safePetIdx + 1}/{partyLen}</span>
                  </div>
                </div>

                {/* Right: Clean Stacked Plaques (当前性格 + 新手推荐性格 + 本次花费珍珠) */}
                <div className="v2-wk-nature-plaques">
                  <div className="v2-wk-plaque" style={getSunnyTile9SliceStyle(12, 9)}>
                    <span className="v2-wk-plaque-kicker">精灵当前性格</span>
                    <div className="v2-wk-plaque-val-row">
                      <strong className="v2-wk-plaque-big">{curNature.name}</strong>
                      <span className="v2-wk-tier-tag">
                        {curNature.tier === 3 ? 'Ⅲ阶传说' : curNature.tier === 2 ? 'Ⅱ阶高阶' : 'Ⅰ阶基础'}
                      </span>
                    </div>
                    <div className="v2-wk-nat-effect-row">
                      {curNature.plus && curNature.minus ? (
                        <>
                          <span className="v2-wk-eff-up">
                            ↑{STAT_LABEL_MAP[curNature.plus]} +{Math.round((curNature.plusMult - 1) * 100)}%
                          </span>
                          <span className="v2-wk-eff-dn">
                            ↓{STAT_LABEL_MAP[curNature.minus]} -{Math.round((1 - curNature.minusMult) * 100)}%
                          </span>
                        </>
                      ) : (
                        <span className="v2-wk-eff-flat">六维均衡 · 无能力减益</span>
                      )}
                    </div>
                  </div>

                  <div className="v2-wk-plaque v2-wk-plaque--rec" style={getSunnyTile9SliceStyle(11, 8)}>
                    <span className="v2-wk-plaque-kicker">新手推荐性格</span>
                    <strong className="v2-wk-rec-val">{getSpecies(sprite.speciesId).recommendedNature}</strong>
                  </div>

                  <div className="v2-wk-plaque v2-wk-plaque--cost" style={getSunnyTile9SliceStyle(11, 8)}>
                    <span className="v2-wk-plaque-kicker">本次花费珍珠</span>
                    <div className="v2-wk-cost-inline">
                      <img src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')} alt="" className="v2-wk-curr-ic" />
                      <strong>{currentNatureRollCost.toLocaleString()}</strong>
                      {natureDiscountLeft > 0 && <span className="v2-wk-discount-tag">今日特惠</span>}
                    </div>
                  </div>
                </div>
              </div>

              {/* Bottom Single Focused CTA Row + 1 Concise Tip */}
              <div className="v2-wk-bottom-cta">
                <div className="v2-wk-btn-row">
                  <ActionPlateButton
                    tone="gold"
                    size="md"
                    label="培养性格"
                    dataAttrs={{ 'data-v2-wk-nature-roll': 'true' }}
                    onClick={handleRollNature}
                  />
                  {curNature.tier < 2 ? (
                    <ActionPlateButton
                      tone="sapphire"
                      size="sm"
                      label={natureTonicCount > 0 ? '药剂进阶Ⅱ阶' : '进阶高阶性格'}
                      onClick={handleUpgradeNatureT2}
                    />
                  ) : (
                    <span className="v2-wk-maxed-plate">✓ 已达高阶性格</span>
                  )}
                </div>
                <div className="v2-wk-tip-bar">
                  不同性格会影响精灵的能力成长；进阶Ⅱ阶高阶性格可获得 +14% / -8% 强力修正！
                </div>
              </div>

              {/* Compact Popover: 性格一览 */}
              {naturePopoverOpen && (
                <div
                  className="v2-wk-submodal-mask"
                  onClick={(e) => {
                    if (e.target === e.currentTarget) setNaturePopoverOpen(false);
                  }}
                >
                  <div className="v2-wk-submodal" style={getSunnyTile9SliceStyle(18, 12)}>
                    <div className="v2-wk-wheel-head">
                      <span className="v2-wk-sec-title">
                        {natureShowT3 ? 'Ⅲ阶传说性格一览（+18% / -10%）' : '12 基础性格一览（+10% / -10%）'}
                      </span>
                      <div className="v2-wk-top-left">
                        <WkPill
                          label={natureShowT3 ? '基础 12 性格' : 'Ⅲ阶传说性格'}
                          active={natureShowT3}
                          onClick={() => {
                            audio.playSfx('click');
                            setNatureShowT3((v) => !v);
                          }}
                        />
                        <WkPill
                          label="关闭"
                          onClick={() => {
                            audio.playSfx('click');
                            setNaturePopoverOpen(false);
                          }}
                        />
                      </div>
                    </div>
                    <div className="v2-wk-nature-pop-grid">
                      {(natureShowT3 ? ADVANCED_NATURES_T3.slice(0, 12) : BASIC_NATURES_12).map((n) => {
                        const isCur = curNature.name.replace(/[ⅡⅢ]/g, '') === n.name.replace(/[ⅡⅢ]/g, '');
                        return (
                          <div
                            key={n.name}
                            className={`v2-wk-nat-tile${isCur ? ' v2-wk-nat-tile--cur' : ''}`}
                            style={getSunnyTile9SliceStyle(7, 5)}
                          >
                            <strong>{n.name}</strong>
                            <span>
                              {n.plus && n.minus
                                ? `↑${STAT_LABEL_MAP[n.plus]} ↓${STAT_LABEL_MAP[n.minus]}`
                                : '均衡无减益'}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ==================== 4. 护符探险 (`charm`) ==================== */}
          {mode === 'charm' && (
            <div className="v2-wk-pane v2-wk-pane--rel">
              <div className="v2-wk-topbar">
                <div className="v2-wk-top-left">
                  <span className="v2-wk-status-chip">
                    护符袋：<strong>{ownedBagCharms.length}</strong> / {MAX_CHARM_BAG_SLOTS}
                  </span>
                  <WkPill label="一键售普通" onClick={handleSellCommonCharms} />
                </div>
                <div className="v2-wk-currency-bar">
                  <span className="v2-wk-curr-chip">
                    <img src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')} alt="" className="v2-wk-curr-ic" />
                    <strong>{save.pearls.toLocaleString()}</strong>
                  </span>
                </div>
              </div>

              {/* Top: 2×8 = 16 Owned Charm Inventory Slots (Mirrors 2014 xiaowu_小屋护符攻略_2_255c58.jpg) */}
              <div className="v2-wk-charm-grid-16" style={getSunnyTile9SliceStyle(10, 7)}>
                {Array.from({ length: MAX_CHARM_BAG_SLOTS }).map((_, idx) => {
                  const entry = ownedBagCharms[idx];
                  const isSel = selectedBagSlot === idx;
                  if (!entry) {
                    return (
                      <div key={`slot-${idx}`} className="v2-wk-bag-slot v2-wk-bag-slot--empty">
                        <span className="v2-wk-bag-slot-ghost" aria-hidden="true">◇</span>
                      </div>
                    );
                  }
                  const { charm } = entry;
                  return (
                    <button
                      key={`slot-${idx}-${charm.id}`}
                      type="button"
                      className={`v2-wk-bag-slot v2-wk-bag-slot--filled v2-wk-bag-slot--${
                        charm.rarity === '优秀' ? 'rare' : charm.rarity === '良好' ? 'good' : 'common'
                      }${isSel ? ' v2-wk-bag-slot--sel' : ''}`}
                      onClick={() => {
                        audio.playSfx('click');
                        setSelectedBagSlot((cur) => (cur === idx ? null : idx));
                      }}
                    >
                      <CharmGemSvg color={charm.color} stat={charm.stat} size={23} />
                      <span className="v2-wk-bag-slot-name">{charm.name.slice(0, 2)}</span>
                    </button>
                  );
                })}
              </div>

              {/* Selected Charm Quick Action Strip (or last find banner) */}
              {selectedBagEntry ? (
                <div className="v2-wk-charm-selbar">
                  <div className="v2-wk-charm-sel-info">
                    <CharmGemSvg color={selectedBagEntry.charm.color} stat={selectedBagEntry.charm.stat} size={22} />
                    <strong>{selectedBagEntry.charm.name}</strong>
                    <span>
                      [{selectedBagEntry.charm.rarity}] {STAT_LABEL_MAP[selectedBagEntry.charm.stat]} +
                      {selectedBagEntry.charm.flatBonus}
                      {selectedBagEntry.charm.pctBonus
                        ? ` (+${Math.round(selectedBagEntry.charm.pctBonus * 100)}%)`
                        : ''}
                    </span>
                  </div>
                  <div className="v2-wk-top-left">
                    <WkPill
                      label="去镶嵌"
                      active
                      onClick={() => {
                        audio.playSfx('click');
                        setCharmEquipOpen(true);
                      }}
                    />
                    <WkPill
                      label={`出售 (+${Math.max(300, Math.round(selectedBagEntry.charm.pricePearls * 0.5))})`}
                      onClick={() => handleSellCharmAtIndex(selectedBagSlot!)}
                    />
                  </div>
                </div>
              ) : (
                <div className="v2-wk-charm-selbar v2-wk-charm-selbar--hint">
                  {lastFoundCharm ? (
                    <span>
                      ✦ 刚刚寻得【{lastFoundCharm.charm.name}】（{STAT_LABEL_MAP[lastFoundCharm.charm.stat]} +
                      {lastFoundCharm.charm.flatBonus}）！点击上方护符格可镶嵌或出售。
                    </span>
                  ) : (
                    <span>点击上方护符格即可装备或出售；深入五毒圣窟，稀有护符爆率提升 3 倍！</span>
                  )}
                </div>
              )}

              {/* Middle: 3 Sunlit Exploration Zone Cards Connected by Golden Arrows */}
              <div className="v2-wk-zone-track">
                {CHARM_ZONES.map((zone, idx) => {
                  const isActive = zone.tier === charmTier;
                  return (
                    <React.Fragment key={zone.tier}>
                      <div
                        className={`v2-wk-zone-card${isActive ? ' v2-wk-zone-card--active' : ' v2-wk-zone-card--idle'}`}
                        style={getSunnyTile9SliceStyle(10, 7)}
                      >
                        {zone.badgeText && <span className="v2-wk-zone-rare-badge">{zone.badgeText}</span>}
                        <div className="v2-wk-zone-thumb">
                          <img
                            src={assetUrl(zone.imagePath)}
                            alt={zone.name}
                            className="v2-wk-zone-img"
                          />
                          {isActive && (
                            <span className="v2-wk-zone-avatar">
                              <img src={assetUrl('./assets/sprites/youyalu.png')} alt="" />
                            </span>
                          )}
                        </div>
                        <div className="v2-wk-zone-meta">
                          <strong>{zone.name}</strong>
                          <span>{zone.costPearls.toLocaleString()} 珍珠</span>
                        </div>
                      </div>
                      {idx < CHARM_ZONES.length - 1 && <ZoneArrowSvg lit={charmTier > zone.tier} />}
                    </React.Fragment>
                  );
                })}
              </div>

              {/* Bottom: Active Zone Hint + ONE GIANT 探险寻符 CTA + Equip Drawer Toggle */}
              <div className="v2-wk-charm-footer">
                <div className="v2-wk-zone-desc">
                  <strong>当前：{activeZone.name} · 消耗 {activeZone.costPearls.toLocaleString()} 珍珠</strong>
                  <span>{activeZone.desc}</span>
                </div>
                <div className="v2-wk-btn-row">
                  <ActionPlateButton
                    tone="gold"
                    size="md"
                    label="探险寻符"
                    dataAttrs={{ 'data-v2-wk-explore-charm': 'true' }}
                    onClick={handleExploreCharm}
                  />
                  <ActionPlateButton
                    tone="sapphire"
                    size="sm"
                    className="v2-wk-cta-wide"
                    label="给精灵装备护符"
                    onClick={() => {
                      audio.playSfx('click');
                      setCharmEquipOpen(true);
                    }}
                  />
                </div>
              </div>

              {/* Clean 6-Slot Hexagram Equip Drawer Overlay */}
              {charmEquipOpen && sprite && (
                <div
                  className="v2-wk-submodal-mask"
                  onClick={(e) => {
                    if (e.target === e.currentTarget) setCharmEquipOpen(false);
                  }}
                >
                  <div className="v2-wk-submodal v2-wk-submodal--wide" style={getSunnyTile9SliceStyle(18, 12)}>
                    <div className="v2-wk-wheel-head">
                      <div className="v2-wk-top-left">
                        <button
                          type="button"
                          className="v2-wk-arrow-btn v2-wk-arrow-btn--sm"
                          aria-label="上一只精灵"
                          disabled={partyLen <= 1}
                          onClick={() => stepPet(-1)}
                        >
                          ◀
                        </button>
                        <span className="v2-wk-sec-title">
                          {getV2PetName(sprite)} · 六芒星护符盘（{charmSlots.filter(Boolean).length}/6）
                        </span>
                        <button
                          type="button"
                          className="v2-wk-arrow-btn v2-wk-arrow-btn--sm"
                          aria-label="下一只精灵"
                          disabled={partyLen <= 1}
                          onClick={() => stepPet(1)}
                        >
                          ▶
                        </button>
                      </div>
                      <WkPill
                        label="返回探险"
                        onClick={() => {
                          audio.playSfx('click');
                          setCharmEquipOpen(false);
                        }}
                      />
                    </div>

                    <div className="v2-wk-equip-grid">
                      {/* Left: 6-Slot Hexagram Constellation */}
                      <div className="v2-wk-equip-left">
                        <div className="v2-wk-hex-wrap">
                          <svg width="240" height="240" viewBox="0 0 240 240" className="v2-wk-hex-svg" aria-hidden="true">
                            <defs>
                              <radialGradient id="wkHexGlow2" cx="50%" cy="50%" r="50%">
                                <stop offset="0%" stopColor="#FFF7CC" />
                                <stop offset="55%" stopColor="#E1F2FF" />
                                <stop offset="100%" stopColor="#FFFDF4" stopOpacity="0.1" />
                              </radialGradient>
                            </defs>
                            <circle cx="120" cy="120" r="106" fill="url(#wkHexGlow2)" stroke="#D99B43" strokeWidth="2.4" />
                            <circle cx="120" cy="120" r="86" fill="none" stroke="#5BB5F5" strokeWidth="1.8" strokeDasharray="6 4" />
                            <polygon points={triA} fill="rgba(255, 224, 130, 0.24)" stroke="#D97706" strokeWidth="2.2" />
                            <polygon points={triB} fill="rgba(125, 211, 252, 0.22)" stroke="#0284C7" strokeWidth="2.2" />
                          </svg>

                          <div className="v2-wk-hex-center">
                            <WkSpriteThumb speciesId={getDisplaySpeciesId(sprite)} isShiny={sprite.isShiny} size={68} />
                          </div>

                          {HEX_ANGLES.map((ang, idx) => {
                            const pos = polarToCartesian(120, 120, 86, ang);
                            const cid = charmSlots[idx];
                            const cDef = cid ? CHARMS_BY_ID[cid] : null;
                            const isSel = activeCharmSlot === idx;
                            return (
                              <button
                                key={idx}
                                type="button"
                                className={`v2-wk-hex-node${isSel ? ' v2-wk-hex-node--sel' : ''}`}
                                style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
                                aria-label={`星槽 ${idx + 1}${cDef ? `：${cDef.name}` : '（空）'}`}
                                onClick={() => {
                                  audio.playSfx('click');
                                  setActiveCharmSlot(idx);
                                }}
                              >
                                {cDef ? (
                                  <>
                                    <CharmGemSvg color={cDef.color} stat={cDef.stat} size={22} />
                                    <span className="v2-wk-hex-lbl">{cDef.name.slice(0, 2)}</span>
                                  </>
                                ) : (
                                  <span className="v2-wk-hex-empty">槽 {idx + 1}</span>
                                )}
                              </button>
                            );
                          })}
                        </div>

                        <div className="v2-wk-charm-summary">
                          <span>
                            {charmBonusSummary.length > 0
                              ? `加成：${charmBonusSummary.join(' · ')}`
                              : '点选左侧星槽，再点击右侧护符镶嵌！'}
                          </span>
                          {charmSlots[activeCharmSlot] && (
                            <WkPill
                              label={`卸下槽 ${activeCharmSlot + 1}`}
                              onClick={() => handleUnequipCharm(activeCharmSlot)}
                            />
                          )}
                        </div>
                      </div>

                      {/* Right: Scrollable Owned Charms List */}
                      <div className="v2-wk-equip-right">
                        <div className="v2-wk-sec-title">护符袋（点击镶嵌到星槽 {activeCharmSlot + 1}）</div>
                        <div className="v2-wk-equip-list">
                          {ownedBagCharms.length > 0 ? (
                            ownedBagCharms.map(({ idx, charm }) => (
                              <button
                                key={`${idx}-${charm.id}`}
                                type="button"
                                className="v2-wk-charm-item"
                                style={getSunnyTile9SliceStyle(7, 5)}
                                data-v2-wk-equip-charm={charm.id}
                                onClick={() => handleEquipCharm(charm.id)}
                              >
                                <CharmGemSvg color={charm.color} stat={charm.stat} size={24} />
                                <div className="v2-wk-charm-txt">
                                  <strong>{charm.name}</strong>
                                  <span>
                                    {STAT_LABEL_MAP[charm.stat]} +{charm.flatBonus}
                                    {charm.pctBonus ? ` (+${Math.round(charm.pctBonus * 100)}%)` : ''}
                                  </span>
                                </div>
                                <span className="v2-wk-charm-act">镶嵌</span>
                              </button>
                            ))
                          ) : (
                            <div className="v2-wk-empty-note">护符袋空空的，先回外面探险寻符吧！</div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ==================== 5. 双树桩繁殖 (`breed`) ==================== */}
          {mode === 'breed' && (
            <div className="v2-wk-pane v2-wk-pane--rel">
              <div className="v2-wk-topbar">
                <div className="v2-wk-top-left">
                  <span className="v2-wk-preview-banner">
                    {matchedRecipe
                      ? `本期繁殖预览：${matchedRecipe.resultLabel}`
                      : canBreed && parentA
                        ? `同族共鸣预览：${getSpecies(getSpecies(parentA.speciesId).baseStageId).name} 精灵蛋`
                        : `本期推荐配方：${ALL_BREEDING_RECIPES[0]!.resultLabel}`}
                  </span>
                </div>
                <div className="v2-wk-currency-bar">
                  <span className="v2-wk-status-chip">
                    暖巢：<strong>{save.eggs.length}</strong>/{MAX_HATCHERY_NESTS}
                  </span>
                  <span className="v2-wk-curr-chip">
                    <img src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')} alt="" className="v2-wk-curr-ic" />
                    <strong>{save.pearls.toLocaleString()}</strong>
                  </span>
                </div>
              </div>

              {/* Sunlit Green Meadow Dual-Stump Stage (Mirrors 2014 xiaowu_小屋繁殖攻略_2_a54cb8.jpg) */}
              <div className="v2-wk-meadow-stage" style={getSunnyTile9SliceStyle(12, 8)}>
                <img
                  src={assetUrl('./assets/maps/bg_breed_meadow.jpg')}
                  alt=""
                  className="v2-wk-meadow-bg"
                  aria-hidden="true"
                />
                <div className="v2-wk-meadow-scrim" aria-hidden="true" />

                <div className="v2-wk-meadow-grid">
                  {/* Left: ♂ 雄性 Tree Stump Pedestal */}
                  <button
                    type="button"
                    className="v2-wk-stump-pedestal"
                    data-v2-wk-pick-parent="A"
                    onClick={() => {
                      audio.playSfx('click');
                      setPickingParent('A');
                    }}
                  >
                    <span className="v2-wk-gender-badge v2-wk-gender-badge--male">♂ 雄性树桩</span>
                    <div className="v2-wk-stump-visual">
                      {parentA && (
                        <div className="v2-wk-stump-pet v2-wk-breathe">
                          <WkSpriteThumb
                            speciesId={getDisplaySpeciesId(parentA)}
                            isShiny={parentA.isShiny}
                            size={108}
                          />
                        </div>
                      )}
                      <TreeStumpSvg glow={canBreed} />
                    </div>
                    <div className="v2-wk-stump-plate">
                      {parentA ? (
                        <>
                          <strong>{getV2PetName(parentA)}</strong>
                          <span>Lv.{parentA.level} · {parentA.crownGrade}品 · 点击更换</span>
                        </>
                      ) : (
                        <>
                          <strong>点击挑选精灵</strong>
                          <span>需 Lv.20+</span>
                        </>
                      )}
                    </div>
                  </button>

                  {/* Center: Glowing 接蛋口 Egg Stump */}
                  <div className="v2-wk-egg-port">
                    <span className="v2-wk-port-title">接蛋口</span>
                    <div className="v2-wk-egg-port-stage">
                      {canBreed && (
                        <img
                          src={assetUrl(
                            matchedRecipe ? './assets/items/egg_gold.png' : './assets/items/egg_silver.png',
                          )}
                          alt="待产出精灵蛋"
                          className="v2-wk-port-egg v2-wk-breathe"
                        />
                      )}
                      <EggStumpSvg active={canBreed} />
                    </div>
                    <div className="v2-wk-port-note">
                      {matchedRecipe
                        ? `异色率 ${Math.round(matchedRecipe.shinyBonusChance * 100)}%`
                        : canBreed
                          ? '同族共鸣 · 18% 异色'
                          : '选同族或配方双亲'}
                    </div>
                  </div>

                  {/* Right: ♀ 雌性 Tree Stump Pedestal */}
                  <button
                    type="button"
                    className="v2-wk-stump-pedestal"
                    data-v2-wk-pick-parent="B"
                    onClick={() => {
                      audio.playSfx('click');
                      setPickingParent('B');
                    }}
                  >
                    <span className="v2-wk-gender-badge v2-wk-gender-badge--female">♀ 雌性树桩</span>
                    <div className="v2-wk-stump-visual">
                      {parentB && (
                        <div className="v2-wk-stump-pet v2-wk-breathe">
                          <WkSpriteThumb
                            speciesId={getDisplaySpeciesId(parentB)}
                            isShiny={parentB.isShiny}
                            size={108}
                            flipX
                          />
                        </div>
                      )}
                      <TreeStumpSvg glow={canBreed} />
                    </div>
                    <div className="v2-wk-stump-plate">
                      {parentB ? (
                        <>
                          <strong>{getV2PetName(parentB)}</strong>
                          <span>Lv.{parentB.level} · {parentB.crownGrade}品 · 点击更换</span>
                        </>
                      ) : (
                        <>
                          <strong>点击挑选精灵</strong>
                          <span>需 Lv.20+</span>
                        </>
                      )}
                    </div>
                  </button>
                </div>
              </div>

              {/* Bottom CTA: Fee + ONE GIANT 开始繁殖 CTA + 前往孵蛋室 */}
              <div className="v2-wk-breed-footer">
                <span className="v2-wk-cost-pill">
                  <img src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')} alt="" className="v2-wk-curr-ic" />
                  繁殖费用：<strong>{BREED_FEE_PEARLS.toLocaleString()}</strong>
                </span>
                <div className="v2-wk-btn-row">
                  <ActionPlateButton
                    tone="gold"
                    size="md"
                    label="开始繁殖"
                    dataAttrs={{ 'data-v2-wk-start-breed': 'true' }}
                    disabled={!canBreed || save.eggs.length >= MAX_HATCHERY_NESTS}
                    onClick={handleStartBreed}
                  />
                  {onOpenHatchery && (
                    <ActionPlateButton
                      tone="sapphire"
                      size="sm"
                      label="前往孵蛋室"
                      onClick={() => {
                        audio.playSfx('click');
                        onOpenHatchery();
                      }}
                    />
                  )}
                </div>
              </div>

              {/* Full Scrollable Lv.20+ Parent Picker (ALL party & storage pets — ZERO truncation!) */}
              {pickingParent && (
                <div
                  className="v2-wk-submodal-mask"
                  onClick={(e) => {
                    if (e.target === e.currentTarget) setPickingParent(null);
                  }}
                >
                  <div className="v2-wk-submodal v2-wk-submodal--wide" style={getSunnyTile9SliceStyle(18, 12)}>
                    <div className="v2-wk-wheel-head">
                      <span className="v2-wk-sec-title">
                        挑选{pickingParent === 'A' ? '雄性树桩' : '雌性树桩'}精灵（全部 Lv.20+ 共 {sortedPickerSprites.length} 只）
                      </span>
                      <WkPill
                        label="返回"
                        onClick={() => {
                          audio.playSfx('click');
                          setPickingParent(null);
                        }}
                      />
                    </div>

                    <div className="v2-wk-picker-scroll">
                      {sortedPickerSprites.length > 0 ? (
                        sortedPickerSprites.map((s) => {
                          const otherParent = pickingParent === 'A' ? parentB : parentA;
                          const compat = otherParent ? areSpritesCompatible(s, otherParent).ok : false;
                          const inParty = save.party.some((p) => p.uid === s.uid);
                          const isOther = otherParent?.uid === s.uid;
                          const isPicked =
                            (pickingParent === 'A' && s.uid === parentAUid) ||
                            (pickingParent === 'B' && s.uid === parentBUid);
                          return (
                            <button
                              key={s.uid}
                              type="button"
                              disabled={isOther}
                              className={`v2-wk-pick-card${isPicked ? ' v2-wk-pick-card--sel' : ''}${compat ? ' v2-wk-pick-card--compat' : ''}`}
                              style={getSunnyTile9SliceStyle(8, 6)}
                              onClick={() => {
                                audio.playSfx('click');
                                if (pickingParent === 'A') setParentAUid(s.uid);
                                else setParentBUid(s.uid);
                                setPickingParent(null);
                              }}
                            >
                              <div className="v2-wk-pick-top">
                                <span className={`v2-wk-pick-gen${s.gender === 'F' ? ' v2-wk-pick-gen--f' : ''}`}>
                                  {s.gender === 'F' ? '♀' : '♂'}
                                </span>
                                <span className="v2-wk-pick-src">{inParty ? '随身' : '仓库'}</span>
                              </div>
                              <WkSpriteThumb speciesId={getDisplaySpeciesId(s)} isShiny={s.isShiny} size={46} />
                              <strong className="v2-wk-pick-name">{getV2PetName(s)}</strong>
                              <span className="v2-wk-pick-lv">Lv.{s.level} · {s.crownGrade}品</span>
                              {compat && <span className="v2-wk-pick-tag">✦ 可共鸣</span>}
                            </button>
                          );
                        })
                      ) : (
                        <div className="v2-wk-empty-note">暂无 Lv.20+ 的精灵，快去野外历练升级吧！</div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ==================== 6. 道馆勋章墙 (`badges`) ==================== */}
          {mode === 'badges' && (
            <div className="v2-wk-pane">
              <div className="v2-wk-topbar">
                <span className="v2-wk-sec-title">
                  趣丸岛主线道馆勋章 · 已点亮 {save.badges.length} / {gyms.length} 枚
                </span>
                <WkPill
                  label={showAll24Gyms ? '返回6馆勋章墙' : '查看24道馆历史名录'}
                  active={showAll24Gyms}
                  onClick={() => {
                    audio.playSfx('click');
                    setShowAll24Gyms((v) => !v);
                  }}
                />
              </div>

              {!showAll24Gyms ? (
                <>
                  <div className="v2-wk-gym-grid">
                    {gyms.map((gym) => {
                      const earned = save.badges.includes(gym.badgeId);
                      return (
                        <div
                          key={gym.id}
                          className={`v2-wk-gym-card${earned ? ' v2-wk-gym-card--earned' : ''}`}
                          style={getSunnyTile9SliceStyle(12, 8)}
                        >
                          <GymBadgeEmblem badgeId={gym.badgeId} badgeName={gym.badgeName} earned={earned} />
                          <div className="v2-wk-gym-info">
                            <div className="v2-wk-gym-head">
                              <strong>{gym.badgeName}</strong>
                              <ElementOrbBadge element={gym.element} size={20} />
                            </div>
                            <div className="v2-wk-gym-leader">
                              {gym.name.replace(/^极英团·/, '')} · Lv.{gym.recommendedLevel}
                            </div>
                            <div className="v2-wk-gym-city">
                              {gym.leaderTitle} <strong>{gym.leaderName}</strong>
                            </div>
                            <div className={`v2-wk-gym-status${earned ? ' v2-wk-gym-status--ok' : ''}`}>
                              {earned ? '✓ 已点亮' : '待挑战'}
                            </div>
                          </div>
                          <div className="v2-wk-gym-ace" aria-hidden="true">
                            <WkSpriteThumb speciesId={gym.aceSpeciesId} size={46} />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="v2-wk-badges-foot" style={getSunnyTile9SliceStyle(9, 6)}>
                    <span>✦ 集齐 6 枚趣丸岛主线道馆勋章，即可踏入「王者之战」巅峰荣誉殿堂！</span>
                    <strong>{save.badges.length} / {gyms.length}</strong>
                  </div>
                </>
              ) : (
                <div className="v2-wk-24-grid">
                  {[
                    { title: '光照会 · 初代 12 馆', list: GYMS_24_ARCHIVE.filter((g) => g.faction === '光照会·初代') },
                    { title: '极英团 · 二代 12 馆', list: GYMS_24_ARCHIVE.filter((g) => g.faction === '极英团·二代') },
                  ].map((grp) => (
                    <div key={grp.title} className="v2-wk-24-col" style={getSunnyTile9SliceStyle(12, 8)}>
                      <div className="v2-wk-sec-title">{grp.title}</div>
                      <div className="v2-wk-24-list">
                        {grp.list.map((g) => {
                          const playable = g.playableGymId
                            ? gyms.find((x) => x.id === g.playableGymId)
                            : undefined;
                          const won = playable ? save.badges.includes(playable.badgeId) : false;
                          return (
                            <div key={g.order} className="v2-wk-24-row">
                              <span className="v2-wk-24-num">#{g.order}</span>
                              <ElementOrbBadge element={g.element} size={18} />
                              <strong>{g.badgeName}</strong>
                              <span className="v2-wk-24-city">{g.city} · {g.leader}</span>
                              <span className={`v2-wk-24-st${won ? ' v2-wk-24-st--ok' : ''}`}>
                                {won ? '已获' : playable ? '可挑战' : '巡礼中'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ==================== 7. 每日福利 (`daily`) ==================== */}
          {mode === 'daily' && (
            <div className="v2-wk-pane">
              <div className="v2-wk-topbar">
                <span className="v2-wk-sec-title">
                  7 日阳光签到 · 已累计 {claimedSigninDays} / 7 天
                </span>
                <div className="v2-wk-currency-bar">
                  <span className="v2-wk-curr-chip">
                    <img src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')} alt="" className="v2-wk-curr-ic" />
                    <strong>{save.pearls.toLocaleString()}</strong>
                  </span>
                  {showStampCurrency && (
                    <span className="v2-wk-curr-chip">
                      <img src={assetUrl('./assets/v2/overworld/icon_stamp_reward.png')} alt="" className="v2-wk-curr-ic" />
                      <strong>{save.stamps}</strong>
                    </span>
                  )}
                </div>
              </div>

              {/* Top: Lucky Thermometer (+1,500 Pearls + Full Party Heal) */}
              <div className="v2-wk-thermo-card" style={getSunnyTile9SliceStyle(12, 9)}>
                <div className="v2-wk-thermo-left">
                  <LuckyThermometerSvg full={!save.daily.thermometerClaimed} />
                  <div>
                    <div className="v2-wk-sec-title">阳光幸运体温计 · 每日必领</div>
                    <div className="v2-wk-thermo-sub">
                      领取 +1,500 珍珠，并立刻回满全队体力、技能 PP 与行动力！
                    </div>
                  </div>
                </div>
                <div className="v2-wk-thermo-right">
                  {save.daily.thermometerClaimed ? (
                    <span className="v2-wk-done-seal">✓ 今日已领取</span>
                  ) : (
                    <ActionPlateButton
                      tone="gold"
                      size="sm"
                      label="领取体温礼"
                      dataAttrs={{ 'data-v2-wk-claim-thermo': 'true' }}
                      onClick={handleClaimThermometer}
                    />
                  )}
                </div>
              </div>

              {/* Bottom: 7-Day Sign-in Stamp Row */}
              <div className="v2-wk-signin-head">
                <span className="v2-wk-sec-title">每日签到盖章领豪礼</span>
                {save.daily.signedIn ? (
                  <span className="v2-wk-done-seal">✓ 今日已签到</span>
                ) : (
                  <ActionPlateButton
                    tone="gold"
                    size="sm"
                    label={`第 ${nextSigninDay} 天签到`}
                    dataAttrs={{ 'data-v2-wk-claim-signin': 'true' }}
                    onClick={handleClaimSigninDay}
                  />
                )}
              </div>

              <div className="v2-wk-signin-grid">
                {SIGNIN_7_DAYS.map((d) => {
                  const done = d.day <= claimedSigninDays;
                  const isNext = d.day === nextSigninDay && !save.daily.signedIn;
                  return (
                    <button
                      key={d.day}
                      type="button"
                      disabled={!isNext}
                      className={`v2-wk-day-card${d.highlight ? ' v2-wk-day-card--hero' : ''}${isNext ? ' v2-wk-day-card--next' : ''}${done ? ' v2-wk-day-card--done' : ''}`}
                      style={getSunnyTile9SliceStyle(10, 7)}
                      onClick={() => {
                        if (isNext) handleClaimSigninDay();
                      }}
                    >
                      <span className="v2-wk-day-num">第 {d.day} 天</span>
                      <img src={assetUrl(d.iconPath)} alt={d.title} className="v2-wk-day-ic" />
                      <strong className="v2-wk-day-title">{d.title}</strong>
                      <div className="v2-wk-day-lines">
                        <span>{d.lines[0]}</span>
                        <span>{d.lines[1]}</span>
                      </div>
                      <div className="v2-wk-day-foot">
                        {done ? (
                          <span className="v2-wk-day-tag">✓ 已签</span>
                        ) : isNext ? (
                          <span className="v2-wk-day-tag v2-wk-day-tag--hot">点击签到</span>
                        ) : (
                          <span className="v2-wk-day-tag v2-wk-day-tag--wait">第 {d.day} 日</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
