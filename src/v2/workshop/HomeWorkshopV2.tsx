/**
 * Clean-Room V2 4.3 Sunlit Home Cultivation Workshop (`HomeWorkshopV2`).
 *
 * Full 7-tab sunlit shonen overhaul of V1 `HomeWorkshopModal.tsx` governed strictly
 * by `docs/v2-art-bible.md`:
 *  1. `wheel`  (努力转盘): Animated 6-sector sunlit SVG roulette wheel + 6 EV bars + EV Allocator jump
 *  2. `iv`     (品质升星): 6-IV天赋 bars + 1-5 Crown showcase + IV Stone / Pearl boost + Quality Capsule 5★ Shiny
 *  3. `nature` (性格培育): Nature modifiers + random roll + Tier-II upgrade + 12-basic / Tier-III catalog
 *  4. `charm`  (六芒护符): Sunlit golden-sky 6-slot Hexagram SVG constellation + owned charm bag & instant shop
 *  5. `breed`  (双树桩繁殖): Dual Lv.20+ parent picker + `BREEDING_RECIPES` + 3-slot Warm Incubator & Hatchery jump
 *  6. `badges` (勋章墙): 6 Main Gym shields (`ALL_GYMS`) + toggleable full 24-Gym Historical Ledger (`GYMS_24_ARCHIVE`)
 *  7. `daily`  (每日福利): Sunlit Lucky Thermometer (+1,500 Pearls + full party heal) + 7-Day Sign-in Rewards
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  BreedingRecipe,
  EggInstance,
  StatKey,
} from '../../data/types.ts';
import {
  ADVANCED_NATURES_T3,
  ALL_GYMS,
  BASIC_NATURES_12,
  BREEDING_RECIPES,
  CHARMS,
  CHARMS_BY_ID,
  COSTUMES_BY_ID,
  getNature,
  GYMS_24_ARCHIVE,
} from '../../data/world.ts';
import {
  getSpecies,
  getSpriteAssetPath,
  getSpriteShinyFilter,
} from '../../data/sprites.ts';
import {
  applyEv,
  calcCrownGrade,
  calcStats,
  createSpriteInstance,
  getDisplaySpeciesId,
  getTotalEvs,
  healParty,
  isMaxIvs,
  makeUid,
  MAX_EV_SINGLE,
  MAX_EV_TOTAL,
  MAX_IV,
  useQualityCapsule,
} from '../../engine/core.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import {
  ActionPlateButton,
  ElementOrbBadge,
  getSunnyTile9SliceStyle,
} from '../postbattle/OpticalSprite.tsx';
import {
  addV2SpriteToSave,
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
  onUpdateSave: (updater: (prev: V2SaveState) => V2SaveState) => void;
  onOpenEvAllocator?: () => void;
  onOpenHatchery?: () => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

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

const WHEEL_COST_PEARLS = 1200;
const DAILY_FREE_WHEEL = 2;
const IV_NUDGE_COST = 800;
const NATURE_ROLL_COST = 400;
const NATURE_T2_COST = 4500;
const BREED_FEE_PEARLS = 3000;
const MAX_INCUBATOR_SLOTS = 3;
const EGG_HATCH_SECONDS = 12;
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

const TAB_ITEMS: ReadonlyArray<{ id: HomeWorkshopV2Tab; label: string }> = [
  { id: 'wheel', label: '努力转盘' },
  { id: 'iv', label: '品质升星' },
  { id: 'nature', label: '性格培育' },
  { id: 'charm', label: '六芒护符' },
  { id: 'breed', label: '双树桩繁殖' },
  { id: 'badges', label: '勋章墙' },
  { id: 'daily', label: '每日福利' },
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

const WkPill: React.FC<{
  label: string;
  active?: boolean;
  onClick: () => void;
  dataAttr?: Record<string, string>;
}> = ({ label, active = false, onClick, dataAttr }) => (
  <button
    type="button"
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

const WkSpriteThumb: React.FC<{ speciesId: string; isShiny?: boolean; size: number }> = ({
  speciesId,
  isShiny = false,
  size,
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
      }}
      onError={(e) => applyLocalAssetFallback(e.currentTarget)}
    />
  );
};

const CrownRow: React.FC<{ grade: number; size?: number }> = ({ grade, size = 16 }) => (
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

const GymShieldSvg: React.FC<{ color: string; earned: boolean }> = ({ color, earned }) => (
  <svg width="52" height="58" viewBox="0 0 46 52" aria-hidden="true" className="v2-wk-shield-svg">
    <path
      d="M23 3 L41 10 V26 C41 37 33 44.5 23 49 C13 44.5 5 37 5 26 V10 Z"
      fill={earned ? color : '#E8D9B5'}
      stroke={earned ? '#3E1F0D' : '#9E7C4E'}
      strokeWidth="2.4"
      strokeLinejoin="round"
    />
    <path
      d="M23 7.5 L36.5 12.8 V25.4 C36.5 34.2 30.2 40.3 23 44 C15.8 40.3 9.5 34.2 9.5 25.4 V12.8 Z"
      fill={earned ? '#FFFFFF' : '#F4E9CE'}
      opacity={earned ? 0.24 : 0.45}
    />
    <polygon
      points="23,14 25.6,20.5 32.5,21.1 27.3,25.6 28.9,32.3 23,28.7 17.1,32.3 18.7,25.6 13.5,21.1 20.4,20.5"
      fill={earned ? '#FFE76B' : '#CBB386'}
      stroke={earned ? '#5A2604' : '#9E7C4E'}
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
  </svg>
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

const TreeStumpSvg: React.FC = () => (
  <svg width="116" height="44" viewBox="0 0 116 44" aria-hidden="true" className="v2-wk-stump-svg">
    <ellipse cx="58" cy="36" rx="50" ry="7.5" fill="rgba(78, 44, 14, 0.22)" />
    <path
      d="M16 14 L22 33 C30 39 86 39 94 33 L100 14 Z"
      fill="#B87435"
      stroke="#3E1F0D"
      strokeWidth="2.4"
      strokeLinejoin="round"
    />
    <path d="M36 18 L34 34 M58 19 L58 36 M80 18 L82 34" stroke="#7A4416" strokeWidth="2" strokeLinecap="round" />
    <ellipse cx="58" cy="14" rx="42" ry="11" fill="#F2D196" stroke="#3E1F0D" strokeWidth="2.4" />
    <ellipse cx="58" cy="14" rx="28" ry="6.5" fill="none" stroke="#C58B42" strokeWidth="1.6" />
    <ellipse cx="58" cy="14" rx="14" ry="3.2" fill="rgba(78, 44, 14, 0.22)" />
    <path d="M18 30 Q22 22 29 29 Q24 34 18 30 Z" fill="#5CB85C" stroke="#3E1F0D" strokeWidth="1.6" />
    <path d="M88 29 Q94 21 100 29 Q94 34 88 29 Z" fill="#5CB85C" stroke="#3E1F0D" strokeWidth="1.6" />
  </svg>
);

const StrawNestSvg: React.FC<{ empty?: boolean }> = ({ empty = false }) => (
  <svg width="64" height="24" viewBox="0 0 64 24" aria-hidden="true" className="v2-wk-nest-svg">
    <ellipse cx="32" cy="18" rx="28" ry="5" fill="rgba(96, 56, 16, 0.18)" />
    <path
      d="M7 11 C10 21 54 21 57 11 C49 16 15 16 7 11 Z"
      fill={empty ? '#E9D39F' : '#DFAC4E'}
      stroke="#5C3210"
      strokeWidth="2"
      strokeLinejoin="round"
    />
    <ellipse
      cx="32"
      cy="11"
      rx="25"
      ry="6"
      fill={empty ? '#F6E8C1' : '#F3CE79'}
      stroke="#5C3210"
      strokeWidth="2"
    />
    <ellipse cx="32" cy="11" rx="16" ry="3.4" fill={empty ? '#E7CFA0' : '#D99B38'} />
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

export const HomeWorkshopV2: React.FC<HomeWorkshopV2Props> = ({
  save,
  initialTab = 'wheel',
  onUpdateSave,
  onOpenEvAllocator,
  onOpenHatchery,
  onToast,
  onClose,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [tab, setTab] = useState<HomeWorkshopV2Tab>(initialTab);
  const [selectedUid, setSelectedUid] = useState<string>(() => save.party[0]?.uid ?? '');

  // EV Wheel state
  const [wheelRot, setWheelRot] = useState(0);
  const wheelRotRef = useRef(0);
  const wheelRafRef = useRef<number | null>(null);
  const [wheelSpinning, setWheelSpinning] = useState(false);
  const [wheelHit, setWheelHit] = useState<{ stat: StatKey; added: number; rolled: number } | null>(null);

  // IV state
  const [ivDeltas, setIvDeltas] = useState<Partial<Record<StatKey, number>>>({});

  // Nature state
  const [natureShowT3, setNatureShowT3] = useState(false);

  // Charm state
  const [activeCharmSlot, setActiveCharmSlot] = useState<number>(0);
  const [charmPage, setCharmPage] = useState<number>(1);

  // Breeding state
  const allSprites = useMemo(() => [...save.party, ...save.storage], [save.party, save.storage]);
  const [parentAUid, setParentAUid] = useState<string>(() => save.party[0]?.uid ?? '');
  const [parentBUid, setParentBUid] = useState<string>(() => {
    const lead = save.party[0];
    if (lead) {
      const leadBase = getSpecies(lead.speciesId).baseStageId;
      const kin = [...save.party, ...save.storage].find(
        (s) => s.uid !== lead.uid && s.level >= 20 && getSpecies(s.speciesId).baseStageId === leadBase,
      );
      if (kin) return kin.uid;
    }
    return save.party.find((p, i) => i > 0 && p.level >= 20)?.uid ?? save.storage.find((s) => s.level >= 20)?.uid ?? '';
  });
  const [pickingParent, setPickingParent] = useState<'A' | 'B' | null>(null);

  // Badges Wall state
  const [showAll24Gyms, setShowAll24Gyms] = useState(false);

  useEffect(() => {
    audio.playSfx('pageFlip');
    return () => {
      if (wheelRafRef.current !== null) cancelAnimationFrame(wheelRafRef.current);
    };
  }, []);

  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-workshop-esc', true, onClose, 78);

  const sprite = useMemo(
    () => save.party.find((p) => p.uid === selectedUid) ?? save.party[0] ?? null,
    [save.party, selectedUid],
  );
  const costumeBonus = getV2CostumeBonus(save);

  // Local 1-second warm incubator ticker while on breed tab
  const hasGrowingEgg = save.eggs.some((e) => e.progress < e.maxProgress);
  useEffect(() => {
    if (tab !== 'breed' || !hasGrowingEgg) return undefined;
    const id = window.setInterval(() => {
      onUpdateSave((prev) => {
        if (!prev.eggs.some((e) => e.progress < e.maxProgress)) return prev;
        return {
          ...prev,
          eggs: prev.eggs.map((e) =>
            e.progress < e.maxProgress ? { ...e, progress: Math.min(e.maxProgress, e.progress + 1) } : e,
          ),
        };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [tab, hasGrowingEgg, onUpdateSave]);

  /* ---- Tab 1: EV Wheel Actions ---- */
  const wheelFreeKey = `evWheelFree_${save.daily.dateKey}`;
  const wheelFreeLeft = Math.max(0, DAILY_FREE_WHEEL - Number(save.flags[wheelFreeKey] ?? 0));
  const evFruitCount = save.items.ev_fruit ?? 0;

  const handleSpinWheel = (useFruit: boolean) => {
    if (!sprite || wheelSpinning) return;
    const totalEv = getTotalEvs(sprite.evs);
    if (totalEv >= MAX_EV_TOTAL) {
      onToast(`${getV2PetName(sprite)} 的总努力值已达 ${MAX_EV_TOTAL} 上限！`);
      return;
    }
    const eligible = STAT_META.map((m, idx) => ({ idx, val: sprite.evs[m.key] }))
      .filter((x) => x.val < MAX_EV_SINGLE)
      .map((x) => x.idx);
    if (eligible.length === 0) return;

    const isFree = !useFruit && wheelFreeLeft > 0;
    if (useFruit && evFruitCount <= 0) {
      onToast('背包里没有努力值果实了，可在道具商城购买！');
      return;
    }
    if (!useFruit && !isFree && save.pearls < WHEEL_COST_PEARLS) {
      onToast(`珍珠不足！转动一次需要 ${WHEEL_COST_PEARLS.toLocaleString()} 珍珠。`);
      return;
    }

    const sectorIdx = eligible[Math.floor(Math.random() * eligible.length)]!;
    const targetStat = STAT_META[sectorIdx]!.key;
    const roll = Math.random();
    const rolledGain: 12 | 18 | 24 = roll < 0.2 ? 24 : roll < 0.55 ? 18 : 12;

    const baseMod = (360 - sectorIdx * 60) % 360;
    const jitter = (Math.random() * 2 - 1) * 12;
    const startRot = wheelRotRef.current;
    const curMod = ((startRot % 360) + 360) % 360;
    let deltaMod = (baseMod + jitter - curMod + 720) % 360;
    if (deltaMod < 40) deltaMod += 360;
    const endRot = startRot + 360 * 4 + deltaMod;
    const targetUid = sprite.uid;
    const petName = getV2PetName(sprite);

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
    setWheelHit(null);
    audio.playSfx('click');

    const startTime = performance.now();
    const duration = 1200;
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
        let added = 0;
        onUpdateSave((prev) => {
          const next = cloneV2Save(prev);
          const target = next.party.find((m) => m.uid === targetUid);
          if (target) {
            added = applyEv(target, targetStat, rolledGain, getV2CostumeBonus(next));
          }
          next.stats.evWheelSpins += 1;
          return next;
        });
        const shown = added || Math.min(rolledGain, MAX_EV_SINGLE - sprite.evs[targetStat], MAX_EV_TOTAL - totalEv);
        setWheelHit({ stat: targetStat, added: shown, rolled: rolledGain });
        audio.playSfx('rouletteWin');
        onToast(`转盘停在【${STAT_LABEL_MAP[targetStat]}】！${petName} 努力值 +${shown}！`);
      }
    };
    wheelRafRef.current = requestAnimationFrame(step);
  };

  /* ---- Tab 2: IV Upgrade & Quality Capsule Actions ---- */
  const ivStoneCount = save.items.iv_stone ?? 0;
  const capsuleCount = save.items.quality_capsule ?? 0;

  const handleIvBoost = () => {
    if (!sprite) return;
    const petName = getV2PetName(sprite);
    if (isMaxIvs(sprite.ivs)) {
      onToast(`${petName} 已经是全六维 31 满天赋啦！`);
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
    const targetUid = sprite.uid;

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
          ? `消耗个体修炼石，${petName} 全六维天赋 +2！`
          : `${petName} 的天赋稳步提升了！`,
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
      onToast(`${petName} 已经是五品全满 31 天赋啦！`);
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

  /* ---- Tab 3: Nature Cultivation Actions ---- */
  const natureTonicCount = save.items.nature_tonic ?? 0;

  const handleRollNature = () => {
    if (!sprite) return;
    if (save.pearls < NATURE_ROLL_COST) {
      onToast(`珍珠不足！随机培育性格需要 ${NATURE_ROLL_COST} 珍珠。`);
      return;
    }
    const curNature = getNature(sprite.nature);
    const baseName = curNature.name.replace(/[ⅡⅢ]/g, '');
    const pool = BASIC_NATURES_12.filter((n) => n.plus !== null && n.name !== baseName);
    const picked = pool[Math.floor(Math.random() * pool.length)]!;
    const targetUid = sprite.uid;
    const petName = getV2PetName(sprite);

    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      next.pearls = Math.max(0, next.pearls - NATURE_ROLL_COST);
      const t = next.party.find((m) => m.uid === targetUid);
      if (t) t.nature = picked.name;
      return next;
    });
    audio.playSfx('buff');
    onToast(
      `${petName} 培育出新性格【${picked.name}】（↑${STAT_LABEL_MAP[picked.plus!]} ↓${STAT_LABEL_MAP[picked.minus!]}）！`,
    );
  };

  const handleUpgradeNatureT2 = () => {
    if (!sprite) return;
    const curNature = getNature(sprite.nature);
    const petName = getV2PetName(sprite);
    if (curNature.tier >= 2) {
      onToast(`${petName} 已经是进阶性格【${curNature.name}】啦！`);
      return;
    }
    const useTonic = natureTonicCount > 0;
    if (!useTonic && save.pearls < NATURE_T2_COST) {
      onToast(`需要 1 瓶性格培育药剂或 ${NATURE_T2_COST.toLocaleString()} 珍珠！`);
      return;
    }
    const spDef = getSpecies(sprite.speciesId);
    const chosenBase =
      curNature.plus !== null ? curNature.name : spDef.recommendedNature.replace('Ⅱ', '') || '固执';
    const nextName = `${chosenBase}Ⅱ`;
    const targetUid = sprite.uid;

    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      if (useTonic) next.items.nature_tonic = Math.max(0, (next.items.nature_tonic ?? 0) - 1);
      else next.pearls = Math.max(0, next.pearls - NATURE_T2_COST);
      const t = next.party.find((m) => m.uid === targetUid);
      if (t) t.nature = nextName;
      return next;
    });
    audio.playSfx('levelUp');
    onToast(`进阶成功！${petName} 领悟高级性格【${nextName}】（+14% / -8%）！`);
  };

  /* ---- Tab 4: Hexagram Charm Board Actions ---- */
  const charmSlots = useMemo<(string | null)[]>(
    () => Array.from({ length: 6 }, (_, i) => sprite?.charms[i] ?? null),
    [sprite],
  );
  const ownedCharmsGrouped = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const cid of save.charmInventory) {
      if (CHARMS_BY_ID[cid]) counts[cid] = (counts[cid] ?? 0) + 1;
    }
    return Object.entries(counts).map(([id, count]) => ({ charm: CHARMS_BY_ID[id]!, count }));
  }, [save.charmInventory]);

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

  const handleEquipCharm = (charmId: string) => {
    if (!sprite) return;
    const cDef = CHARMS_BY_ID[charmId];
    if (!cDef) return;
    const targetUid = sprite.uid;
    const slotIdx = activeCharmSlot;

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
    audio.playSfx('buff');
    onToast(`已在第 ${slotIdx + 1} 星槽镶嵌【${cDef.name}】！`);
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

  const handleBuyCharm = (charmId: string) => {
    if (!sprite) return;
    const cDef = CHARMS_BY_ID[charmId];
    if (!cDef) return;
    if (save.pearls < cDef.pricePearls) {
      onToast(`珍珠不足！购买【${cDef.name}】需要 ${cDef.pricePearls.toLocaleString()} 珍珠。`);
      return;
    }
    const autoEquip = !charmSlots[activeCharmSlot];
    const targetUid = sprite.uid;
    const slotIdx = activeCharmSlot;
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      next.pearls = Math.max(0, next.pearls - cDef.pricePearls);
      if (autoEquip) {
        const t = next.party.find((m) => m.uid === targetUid);
        if (t) {
          while (t.charms.length < 6) t.charms.push(null);
          t.charms[slotIdx] = charmId;
        }
      } else {
        next.charmInventory.push(charmId);
      }
      return next;
    });
    audio.playSfx('coin');
    onToast(
      autoEquip
        ? `购入并自动镶嵌【${cDef.name}】到第 ${slotIdx + 1} 星槽！`
        : `购入【${cDef.name}】，已收入护符袋！`,
    );
  };

  /* ---- Tab 5: Dual-Stump Breeding & Warm Incubator Actions ---- */
  const parentA = allSprites.find((s) => s.uid === parentAUid) ?? null;
  const parentB = allSprites.find((s) => s.uid === parentBUid) ?? null;

  const matchedRecipe = useMemo<BreedingRecipe | null>(() => {
    if (!parentA || !parentB) return null;
    for (const r of BREEDING_RECIPES) {
      const match =
        (parentA.speciesId === r.parentA && parentB.speciesId === r.parentB) ||
        (parentA.speciesId === r.parentB && parentB.speciesId === r.parentA);
      if (match && parentA.level >= r.minLevel && parentB.level >= r.minLevel) return r;
    }
    return null;
  }, [parentA, parentB]);

  const canBreed = Boolean(
    parentA &&
      parentB &&
      parentA.uid !== parentB.uid &&
      parentA.level >= 20 &&
      parentB.level >= 20 &&
      (matchedRecipe !== null ||
        getSpecies(parentA.speciesId).baseStageId === getSpecies(parentB.speciesId).baseStageId),
  );

  const handleStartBreed = () => {
    if (!parentA || !parentB) {
      onToast('请先在左右两座树桩上各选一只 Lv.20+ 的精灵！');
      return;
    }
    if (save.eggs.length >= MAX_INCUBATOR_SLOTS) {
      onToast('3 个暖巢孵蛋槽已满，先破壳一颗精灵蛋吧！');
      return;
    }
    if (!canBreed) {
      onToast('请选择配方组合或同一进化链的 Lv.20+ 双亲精灵！');
      return;
    }
    if (save.pearls < BREED_FEE_PEARLS) {
      onToast(`珍珠不足！共鸣产蛋需要 ${BREED_FEE_PEARLS.toLocaleString()} 珍珠。`);
      return;
    }
    const resultSpeciesId = matchedRecipe
      ? matchedRecipe.resultSpeciesId
      : getSpecies(parentA.speciesId).baseStageId;
    const shinyChance = matchedRecipe ? matchedRecipe.shinyBonusChance : 0.18;
    const minIvFloor = matchedRecipe ? (matchedRecipe.id === 'breed_dragon' ? 24 : 20) : 16;
    const label = matchedRecipe ? matchedRecipe.resultLabel : `${getSpecies(resultSpeciesId).name} 精灵蛋`;
    const newEgg: EggInstance = {
      uid: makeUid('egg'),
      recipeId: matchedRecipe?.id ?? 'generic',
      speciesId: resultSpeciesId,
      label,
      progress: 0,
      maxProgress: EGG_HATCH_SECONDS,
      guaranteedShiny: Math.random() < shinyChance,
      minIvFloor,
      createdAt: new Date().toISOString(),
    };
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      next.pearls = Math.max(0, next.pearls - BREED_FEE_PEARLS);
      next.eggs.push(newEgg);
      return next;
    });
    audio.playSfx('heartPop');
    onToast(`树桩共鸣成功！获得了【${label}】，已放入暖巢！`);
  };

  const handleWarmEgg = (eggUid: string) => {
    onUpdateSave((prev) => ({
      ...prev,
      eggs: prev.eggs.map((e) =>
        e.uid === eggUid ? { ...e, progress: Math.min(e.maxProgress, e.progress + 25) } : e,
      ),
    }));
    audio.playSfx('buff');
    onToast('温暖照料生效，孵化进度大幅前进！');
  };

  const handleHatchIncubatorEgg = (egg: EggInstance) => {
    if (egg.progress < egg.maxProgress) {
      onToast('蛋壳还在升温中，点击「温暖照料」可加速孵化！');
      return;
    }
    const floor = egg.minIvFloor ?? 18;
    const rollIv = () => Math.min(31, floor + Math.floor(Math.random() * Math.max(1, 32 - floor)));
    const ivs = {
      hp: rollIv(),
      atk: rollIv(),
      def: rollIv(),
      spatk: rollIv(),
      spdef: rollIv(),
      spd: rollIv(),
    };
    const isShiny = Boolean(egg.guaranteedShiny) || calcCrownGrade(ivs) >= 5;
    const newborn = createSpriteInstance(egg.speciesId, 10, {
      ivs,
      isShiny,
      caughtMap: '小屋暖巢',
      caughtDate: '214-03-03',
    });
    const dest: 'party' | 'storage' = save.party.length < 6 ? 'party' : 'storage';
    onUpdateSave((prev) => {
      const res = addV2SpriteToSave(prev, newborn);
      return {
        ...res.nextSave,
        eggs: res.nextSave.eggs.filter((e) => e.uid !== egg.uid),
      };
    });
    audio.playSfx(isShiny ? 'victoryFanfare' : 'catchSuccess');
    onToast(
      `咔嚓破壳！${isShiny ? '【五品异色】' : ''}${getSpecies(egg.speciesId).name} 已加入${dest === 'party' ? '随身队伍' : '精灵仓库'}！`,
    );
  };

  /* ---- Tab 7: Daily Rewards Actions ---- */
  const claimedSigninDays = Math.max(0, Math.min(7, Number(save.flags.signinStreak ?? 0)));
  const nextSigninDay = claimedSigninDays >= 7 ? 7 : claimedSigninDays + 1;

  const handleClaimThermometer = () => {
    if (save.daily.thermometerClaimed) return;
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      healParty(next.party, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus);
      next.pearls += 1500;
      next.stamina = next.maxStamina;
      next.daily.thermometerClaimed = true;
      return next;
    });
    audio.playSfx('healMachine');
    onToast('阳光满格！获赠 +1,500 珍珠，全队体力、PP 与行动力已完全回满！');
  };

  const handleClaimSigninDay = () => {
    if (save.daily.signedIn) return;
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
      next.daily.signedIn = true;
      next.flags.signinStreak = nextSigninDay;
      return next;
    });
    audio.playSfx('badge');
    onToast(`第 ${nextSigninDay} 天签到成功！获赠 ${reward.sub}！`);
  };

  const needsPartyRail = tab === 'wheel' || tab === 'iv' || tab === 'nature' || tab === 'charm';
  const curNature = sprite ? getNature(sprite.nature) : null;
  const triA = [0, 2, 4]
    .map((i) => {
      const p = polarToCartesian(136, 136, 98, HEX_ANGLES[i]!);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');
  const triB = [1, 3, 5]
    .map((i) => {
      const p = polarToCartesian(136, 136, 98, HEX_ANGLES[i]!);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div
      ref={rootRef}
      className="v2-wk-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="小屋精灵工坊"
      data-v2-screen="workshop"
      data-v2-wk-tab={tab}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-wk-shell">
        {/* Top Sculpted Ribbon Header */}
        <div className="v2-wk-ribbon" aria-hidden="true">
          <img
            src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
            alt=""
            className="v2-wk-ribbon-img"
          />
          <h2 className="v2-wk-ribbon-title">小屋精灵工坊</h2>
        </div>

        {/* Circular Painted Close Button */}
        <button
          type="button"
          className="v2-wk-close-btn"
          aria-label="关闭精灵工坊"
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
          {/* Top Navigation Strip: 7 Painted Tabs + Live Currency Readout */}
          <div className="v2-wk-nav">
            <div className="v2-wk-tabs" role="tablist" aria-label="工坊分栏">
              {TAB_ITEMS.map((t) => (
                <WkPill
                  key={t.id}
                  label={t.label}
                  active={tab === t.id}
                  dataAttr={{ 'data-v2-wk-tab-btn': t.id }}
                  onClick={() => {
                    if (wheelSpinning) return;
                    audio.playSfx('click');
                    setTab(t.id);
                  }}
                />
              ))}
            </div>
            <div className="v2-wk-currency-bar">
              <span className="v2-wk-curr-chip">
                <img src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')} alt="" className="v2-wk-curr-ic" />
                <strong>{save.pearls.toLocaleString()}</strong>
              </span>
              <span className="v2-wk-curr-chip">
                <img src={assetUrl('./assets/v2/overworld/icon_stamp_reward.png')} alt="" className="v2-wk-curr-ic" />
                <strong>{save.stamps}</strong>
              </span>
            </div>
          </div>

          {/* Main Workspace */}
          <div className={`v2-wk-body${needsPartyRail ? ' v2-wk-body--split' : ''}`}>
            {/* Shared Left Party Rail for Pet-Centric Tabs */}
            {needsPartyRail && (
              <div className="v2-wk-party-rail" style={getSunnyTile9SliceStyle(14, 10)}>
                <div className="v2-wk-rail-head">随身伙伴 ({save.party.length}/6)</div>
                <div className="v2-wk-rail-list">
                  {save.party.map((sp) => {
                    const isSel = sp.uid === sprite?.uid;
                    const dispId = getDisplaySpeciesId(sp);
                    return (
                      <button
                        key={sp.uid}
                        type="button"
                        className={`v2-wk-rail-card${isSel ? ' v2-wk-rail-card--sel' : ''}`}
                        style={getSunnyTile9SliceStyle(9, 6)}
                        onClick={() => {
                          if (wheelSpinning) return;
                          audio.playSfx('click');
                          setSelectedUid(sp.uid);
                          setWheelHit(null);
                          setIvDeltas({});
                        }}
                      >
                        <div className="v2-wk-rail-thumb">
                          <WkSpriteThumb speciesId={dispId} isShiny={sp.isShiny} size={40} />
                        </div>
                        <div className="v2-wk-rail-info">
                          <div className="v2-wk-rail-name">{getV2PetName(sp)}</div>
                          <div className="v2-wk-rail-sub">
                            <span>Lv.{sp.level}</span>
                            {tab === 'wheel' && <span>EV {getTotalEvs(sp.evs)}/510</span>}
                            {tab === 'iv' && <span>{sp.crownGrade}品</span>}
                            {tab === 'nature' && <span>{sp.nature}</span>}
                            {tab === 'charm' && <span>护符 {sp.charms.filter(Boolean).length}/6</span>}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* ==================== TAB 1: EV WHEEL (`努力转盘`) ==================== */}
            {tab === 'wheel' && sprite && (
              <div className="v2-wk-two-col">
                <div className="v2-wk-wheel-stage" style={getSunnyTile9SliceStyle(16, 12)}>
                  <div className="v2-wk-wheel-head">
                    <span className="v2-wk-sec-title">大家努力转 · 今日免费 {wheelFreeLeft} 次</span>
                    <span className="v2-wk-sub-badge">努力果 ×{evFruitCount}</span>
                  </div>

                  <div className="v2-wk-wheel-wrap">
                    <svg width="36" height="32" viewBox="0 0 42 38" className="v2-wk-pointer" aria-hidden="true">
                      <polygon
                        points="21,35 5,8 37,8"
                        fill="#EE2E24"
                        stroke="#3E1F0D"
                        strokeWidth="3.2"
                        strokeLinejoin="round"
                      />
                      <polygon points="21,27 11,11 31,11" fill="#FF7C6E" />
                      <circle cx="21" cy="10" r="5" fill="#FFE26A" stroke="#3E1F0D" strokeWidth="2.2" />
                    </svg>
                    <svg width="266" height="266" viewBox="0 0 300 300" role="img" aria-label="六维努力值转盘">
                      <defs>
                        <radialGradient id="wkHubGrad" cx="35%" cy="30%" r="70%">
                          <stop offset="0%" stopColor="#FFFAD1" />
                          <stop offset="55%" stopColor="#FFC83D" />
                          <stop offset="100%" stopColor="#B85C08" />
                        </radialGradient>
                        <radialGradient id="wkRimGrad" cx="50%" cy="20%" r="80%">
                          <stop offset="0%" stopColor="#FFE680" />
                          <stop offset="60%" stopColor="#E08B1B" />
                          <stop offset="100%" stopColor="#8C440C" />
                        </radialGradient>
                      </defs>
                      <circle cx="150" cy="150" r="142" fill="url(#wkRimGrad)" stroke="#3E1F0D" strokeWidth="4.5" />
                      {Array.from({ length: 12 }).map((_, i) => {
                        const p = polarToCartesian(150, 150, 134, i * 30 - 90);
                        return (
                          <circle
                            key={i}
                            cx={p.x}
                            cy={p.y}
                            r="4"
                            fill={i % 2 === 0 ? '#FFFCE0' : '#A65B12'}
                            stroke="#3E1F0D"
                            strokeWidth="1.2"
                          />
                        );
                      })}
                      <g transform={`rotate(${wheelRot.toFixed(2)} 150 150)`}>
                        {STAT_META.map((st, idx) => {
                          const startDeg = -120 + idx * 60;
                          const endDeg = startDeg + 60;
                          const pos = polarToCartesian(150, 150, 82, startDeg + 30);
                          const maxed = sprite.evs[st.key] >= MAX_EV_SINGLE;
                          const landed = !wheelSpinning && wheelHit?.stat === st.key;
                          return (
                            <g key={st.key}>
                              <path
                                d={describeSectorPath(150, 150, 124, startDeg, endDeg)}
                                fill={maxed ? '#D2C1A3' : st.color}
                                stroke={landed ? '#FFF59D' : '#3E1F0D'}
                                strokeWidth={landed ? '4.2' : '2.8'}
                                strokeLinejoin="round"
                              />
                              <g transform={`rotate(${(-wheelRot).toFixed(2)} ${pos.x.toFixed(2)} ${pos.y.toFixed(2)})`}>
                                <text
                                  x={pos.x}
                                  y={pos.y - 7}
                                  textAnchor="middle"
                                  dominantBaseline="central"
                                  fontSize="16"
                                  fontWeight="900"
                                  fill="#FFFDF5"
                                  stroke="#3E1F0D"
                                  strokeWidth="4"
                                  style={{ paintOrder: 'stroke fill' }}
                                >
                                  {st.label}
                                </text>
                                <text
                                  x={pos.x}
                                  y={pos.y + 11}
                                  textAnchor="middle"
                                  dominantBaseline="central"
                                  fontSize="11.5"
                                  fontWeight="900"
                                  fill="#FFF7C2"
                                  stroke="#3E1F0D"
                                  strokeWidth="2.6"
                                  style={{ paintOrder: 'stroke fill' }}
                                >
                                  {maxed ? '已满' : '+12~24'}
                                </text>
                              </g>
                            </g>
                          );
                        })}
                        <circle cx="150" cy="150" r="124" fill="none" stroke="#3E1F0D" strokeWidth="3.2" />
                      </g>
                      <circle
                        cx="150"
                        cy="150"
                        r="31"
                        fill="url(#wkHubGrad)"
                        stroke="#3E1F0D"
                        strokeWidth="3.5"
                        style={{ cursor: wheelSpinning ? 'default' : 'pointer' }}
                        onClick={() => handleSpinWheel(false)}
                      />
                      <text
                        x="150"
                        y="151"
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize="15"
                        fontWeight="900"
                        fill="#3E1F0D"
                        style={{ pointerEvents: 'none' }}
                      >
                        {wheelSpinning ? '旋转中' : 'GO!'}
                      </text>
                    </svg>
                  </div>

                  <div className="v2-wk-result-strip">
                    {wheelSpinning
                      ? '指针飞转中……即将揭晓加成属性！'
                      : wheelHit
                        ? `命中【${STAT_LABEL_MAP[wheelHit.stat]}】！努力值 +${wheelHit.added}${wheelHit.rolled === 24 ? '（超级暴击！）' : ''}`
                        : '每次转动随机 +12 / +18 / +24，已满 255 的属性自动避开！'}
                  </div>

                  <div className="v2-wk-btn-row">
                    <ActionPlateButton
                      tone="gold"
                      size="sm"
                      label={wheelFreeLeft > 0 ? `免费转动 (${wheelFreeLeft})` : `转动 (${WHEEL_COST_PEARLS})`}
                      dataAttrs={{ 'data-v2-wk-spin': 'true' }}
                      disabled={wheelSpinning || getTotalEvs(sprite.evs) >= MAX_EV_TOTAL}
                      onClick={() => handleSpinWheel(false)}
                    />
                    <ActionPlateButton
                      tone="sapphire"
                      size="sm"
                      label={`用努力果 (×${evFruitCount})`}
                      disabled={wheelSpinning || evFruitCount <= 0 || getTotalEvs(sprite.evs) >= MAX_EV_TOTAL}
                      onClick={() => handleSpinWheel(true)}
                    />
                  </div>
                </div>

                {/* Right EV Gauge Column */}
                <div className="v2-wk-gauge-col" style={getSunnyTile9SliceStyle(16, 12)}>
                  <div className="v2-wk-pet-mini-head">
                    <WkSpriteThumb speciesId={getDisplaySpeciesId(sprite)} isShiny={sprite.isShiny} size={54} />
                    <div className="v2-wk-pet-mini-meta">
                      <strong>{getV2PetName(sprite)}</strong>
                      <span>总努力 {getTotalEvs(sprite.evs)} / {MAX_EV_TOTAL}</span>
                      <div className="v2-wk-bar-track">
                        <div
                          className="v2-wk-bar-fill v2-wk-bar-fill--gold"
                          style={{ width: `${Math.min(100, (getTotalEvs(sprite.evs) / MAX_EV_TOTAL) * 100)}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="v2-wk-stat-list">
                    {STAT_META.map((st) => {
                      const val = sprite.evs[st.key];
                      const pct = Math.min(100, (val / MAX_EV_SINGLE) * 100);
                      const isHit = wheelHit?.stat === st.key;
                      return (
                        <div key={st.key} className={`v2-wk-stat-row${isHit ? ' v2-wk-stat-row--hit' : ''}`}>
                          <div className="v2-wk-stat-top">
                            <span className="v2-wk-stat-lbl">{st.label}</span>
                            <span className="v2-wk-stat-val">
                              {isHit && <em className="v2-wk-delta">+{wheelHit.added}</em>}
                              {val} / {MAX_EV_SINGLE}
                            </span>
                          </div>
                          <div className="v2-wk-bar-track">
                            <div
                              className="v2-wk-bar-fill"
                              style={{
                                width: `${pct}%`,
                                background: `linear-gradient(90deg, ${st.color} 0%, ${st.dark} 100%)`,
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {onOpenEvAllocator && (
                    <div className="v2-wk-col-foot">
                      <span className="v2-wk-pool-note">努力池余量：{save.v3.evPool} 点</span>
                      <ActionPlateButton
                        tone="sapphire"
                        size="sm"
                        label="打开精准分配仪"
                        onClick={onOpenEvAllocator}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ==================== TAB 2: IV CROWN UPGRADE (`品质升星`) ==================== */}
            {tab === 'iv' && sprite && (
              <div className="v2-wk-two-col">
                <div className="v2-wk-showcase-card" style={getSunnyTile9SliceStyle(16, 12)}>
                  <div className="v2-wk-iv-head">
                    <div>
                      <h3 className="v2-wk-pet-title">{getV2PetName(sprite)}</h3>
                      <div className="v2-wk-iv-sub">
                        <CrownRow grade={sprite.crownGrade} size={18} />
                        <span className="v2-wk-crown-lbl">
                          {sprite.crownGrade} 品皇冠{sprite.isShiny ? ' · 异色形态' : ''}
                        </span>
                      </div>
                    </div>
                    <div className="v2-wk-avg-pill">
                      均天赋 <strong>{Math.floor(STAT_META.reduce((s, m) => s + sprite.ivs[m.key], 0) / 6)}</strong> / 31
                    </div>
                  </div>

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
                      className="v2-wk-stage-sprite"
                      style={{
                        filter: getSpriteShinyFilter(getDisplaySpeciesId(sprite), sprite.isShiny, false) || undefined,
                      }}
                      onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                    />
                  </div>

                  <div className="v2-wk-result-strip">
                    六维均天赋达 26 即晋升 5 品彩冠，觉醒异色形态！
                  </div>
                </div>

                <div className="v2-wk-gauge-col" style={getSunnyTile9SliceStyle(16, 12)}>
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

                  <div className="v2-wk-iv-actions">
                    <div className="v2-wk-mat-row">
                      <span>修炼石 ×<strong>{ivStoneCount}</strong></span>
                      <span>品质胶囊 ×<strong>{capsuleCount}</strong></span>
                    </div>
                    <div className="v2-wk-btn-row">
                      <ActionPlateButton
                        tone="sapphire"
                        size="sm"
                        label={ivStoneCount > 0 ? '修炼石全项 +2' : `强化 (${IV_NUDGE_COST})`}
                        dataAttrs={{ 'data-v2-wk-iv-boost': 'true' }}
                        disabled={isMaxIvs(sprite.ivs)}
                        onClick={handleIvBoost}
                      />
                      <ActionPlateButton
                        tone="gold"
                        size="sm"
                        label={`品质胶囊 (×${capsuleCount})`}
                        disabled={capsuleCount <= 0 || isMaxIvs(sprite.ivs)}
                        onClick={handleUseQualityCapsule}
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ==================== TAB 3: NATURE CULTIVATION (`性格培育`) ==================== */}
            {tab === 'nature' && sprite && curNature && (
              <div className="v2-wk-two-col">
                <div className="v2-wk-showcase-card" style={getSunnyTile9SliceStyle(16, 12)}>
                  <div className="v2-wk-iv-head">
                    <div>
                      <h3 className="v2-wk-pet-title">{getV2PetName(sprite)}</h3>
                      <span className="v2-wk-sub-badge">
                        推荐性格：{getSpecies(sprite.speciesId).recommendedNature}
                      </span>
                    </div>
                    <div className="v2-wk-nature-badge">
                      <strong>{curNature.name}</strong>
                      <span>
                        {curNature.tier === 3 ? 'Ⅲ阶传说' : curNature.tier === 2 ? 'Ⅱ阶高级' : 'Ⅰ阶基础'}
                      </span>
                    </div>
                  </div>

                  <div className="v2-wk-nature-hero">
                    <div className="v2-wk-nature-stage">
                      <div className="v2-wk-nature-halo" aria-hidden="true" />
                      <img
                        src={assetUrl(resolveV2PedestalPath(getSpecies(sprite.speciesId).types[0]))}
                        alt=""
                        className="v2-wk-nature-pedestal"
                        aria-hidden="true"
                      />
                      <div className="v2-wk-nature-shadow" aria-hidden="true" />
                      <img
                        src={assetUrl(getSpriteAssetPath(getDisplaySpeciesId(sprite), sprite.isShiny))}
                        alt={getV2PetName(sprite)}
                        className="v2-wk-nature-sprite"
                        style={{
                          filter: getSpriteShinyFilter(getDisplaySpeciesId(sprite), sprite.isShiny, false) || undefined,
                        }}
                        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                      />
                    </div>
                  </div>

                  <div className="v2-wk-nature-mods">
                    <div className="v2-wk-mod-box v2-wk-mod-box--up">
                      <span className="v2-wk-mod-k">优势能力</span>
                      <strong>
                        {curNature.plus
                          ? `${STAT_LABEL_MAP[curNature.plus]} +${Math.round((curNature.plusMult - 1) * 100)}%`
                          : '六维均衡无修正'}
                      </strong>
                    </div>
                    <div className="v2-wk-mod-box v2-wk-mod-box--dn">
                      <span className="v2-wk-mod-k">弱势能力</span>
                      <strong>
                        {curNature.minus
                          ? `${STAT_LABEL_MAP[curNature.minus]} -${Math.round((1 - curNature.minusMult) * 100)}%`
                          : '无减益项'}
                      </strong>
                    </div>
                  </div>

                  <div className="v2-wk-mat-row">
                    <span>随机培育：{NATURE_ROLL_COST} 珍珠 / 次</span>
                    <span>性格药剂 ×<strong>{natureTonicCount}</strong></span>
                  </div>

                  <div className="v2-wk-btn-row">
                    <ActionPlateButton
                      tone="sapphire"
                      size="sm"
                      label={`随机培育 (${NATURE_ROLL_COST})`}
                      dataAttrs={{ 'data-v2-wk-nature-roll': 'true' }}
                      onClick={handleRollNature}
                    />
                    {curNature.tier >= 2 ? (
                      <div className="v2-wk-maxed-plate">✓ 已达高阶性格</div>
                    ) : (
                      <ActionPlateButton
                        tone="gold"
                        size="sm"
                        label={natureTonicCount > 0 ? '药剂进阶Ⅱ阶' : `进阶Ⅱ阶`}
                        onClick={handleUpgradeNatureT2}
                      />
                    )}
                  </div>
                </div>

                {/* Right Nature Reference Atlas */}
                <div className="v2-wk-gauge-col" style={getSunnyTile9SliceStyle(16, 12)}>
                  <div className="v2-wk-wheel-head">
                    <span className="v2-wk-sec-title">
                      {natureShowT3 ? 'Ⅲ阶性格一览（+18% / -6%）' : '12 基础性格一览（+10% / -10%）'}
                    </span>
                    <WkPill
                      label={natureShowT3 ? '看基础 12 性格' : '看 Ⅲ 阶传说性格'}
                      active={natureShowT3}
                      onClick={() => {
                        audio.playSfx('click');
                        setNatureShowT3((v) => !v);
                      }}
                    />
                  </div>

                  <div className="v2-wk-nature-grid">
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

            {/* ==================== TAB 4: HEXAGRAM CHARM BOARD (`六芒护符`) ==================== */}
            {tab === 'charm' && sprite && (
              <div className="v2-wk-two-col">
                <div className="v2-wk-charm-stage" style={getSunnyTile9SliceStyle(16, 12)}>
                  <div className="v2-wk-wheel-head">
                    <span className="v2-wk-sec-title">{getV2PetName(sprite)} · 六芒星护符盘</span>
                    <span className="v2-wk-sub-badge">已镶嵌 {charmSlots.filter(Boolean).length} / 6</span>
                  </div>

                  <div className="v2-wk-hex-wrap">
                    <svg width="272" height="272" viewBox="0 0 272 272" className="v2-wk-hex-svg" aria-hidden="true">
                      <defs>
                        <radialGradient id="wkHexGlow" cx="50%" cy="50%" r="50%">
                          <stop offset="0%" stopColor="#FFF7CC" />
                          <stop offset="55%" stopColor="#E1F2FF" />
                          <stop offset="100%" stopColor="#FFFDF4" stopOpacity="0.1" />
                        </radialGradient>
                      </defs>
                      <circle cx="136" cy="136" r="118" fill="url(#wkHexGlow)" stroke="#D99B43" strokeWidth="2.4" />
                      <circle cx="136" cy="136" r="98" fill="none" stroke="#5BB5F5" strokeWidth="1.8" strokeDasharray="6 4" />
                      <polygon points={triA} fill="rgba(255, 224, 130, 0.22)" stroke="#D97706" strokeWidth="2.2" />
                      <polygon points={triB} fill="rgba(125, 211, 252, 0.20)" stroke="#0284C7" strokeWidth="2.2" />
                    </svg>

                    <div className="v2-wk-hex-center">
                      <WkSpriteThumb speciesId={getDisplaySpeciesId(sprite)} isShiny={sprite.isShiny} size={76} />
                    </div>

                    {HEX_ANGLES.map((ang, idx) => {
                      const pos = polarToCartesian(136, 136, 98, ang);
                      const cid = charmSlots[idx];
                      const cDef = cid ? CHARMS_BY_ID[cid] : null;
                      const isSel = activeCharmSlot === idx;
                      return (
                        <button
                          key={idx}
                          type="button"
                          className={`v2-wk-hex-node${isSel ? ' v2-wk-hex-node--sel' : ''}${cDef ? ' v2-wk-hex-node--filled' : ''}`}
                          style={{
                            left: `${pos.x}px`,
                            top: `${pos.y}px`,
                          }}
                          aria-label={`星槽 ${idx + 1}${cDef ? `：${cDef.name}` : '（空）'}`}
                          onClick={() => {
                            audio.playSfx('click');
                            setActiveCharmSlot(idx);
                          }}
                        >
                          {cDef ? (
                            <>
                              <CharmGemSvg color={cDef.color} stat={cDef.stat} size={23} />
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
                    {charmBonusSummary.length > 0 ? (
                      <span>生效加成：{charmBonusSummary.join(' · ')}</span>
                    ) : (
                      <span>点选星槽，从右侧护符袋或商店一键镶嵌！</span>
                    )}
                    {charmSlots[activeCharmSlot] && (
                      <WkPill
                        label={`卸下槽 ${activeCharmSlot + 1}`}
                        onClick={() => handleUnequipCharm(activeCharmSlot)}
                      />
                    )}
                  </div>
                </div>

                {/* Right Owned Charm Bag (3-per-page — zero sliced bottom row!) + Quick Shop */}
                <div className="v2-wk-gauge-col" style={getSunnyTile9SliceStyle(16, 12)}>
                  {(() => {
                    const perPage = 3;
                    const totalPages = Math.max(1, Math.ceil(ownedCharmsGrouped.length / perPage));
                    const curPage = Math.min(charmPage, totalPages);
                    const slice = ownedCharmsGrouped.slice((curPage - 1) * perPage, curPage * perPage);
                    return (
                      <>
                        <div className="v2-wk-wheel-head">
                          <span className="v2-wk-sec-title">
                            护符袋（点选镶嵌至星槽 {activeCharmSlot + 1}）
                          </span>
                          {totalPages > 1 && (
                            <div className="v2-wk-mini-pager">
                              {curPage > 1 && (
                                <button
                                  type="button"
                                  className="v2-wk-arrow-circle"
                                  aria-label="上一页护符"
                                  onClick={() => {
                                    audio.playSfx('click');
                                    setCharmPage((p) => Math.max(1, p - 1));
                                  }}
                                >
                                  ‹
                                </button>
                              )}
                              <span className="v2-wk-mini-pg-txt">{curPage}/{totalPages}</span>
                              {curPage < totalPages && (
                                <button
                                  type="button"
                                  className="v2-wk-arrow-circle"
                                  aria-label="下一页护符"
                                  onClick={() => {
                                    audio.playSfx('click');
                                    setCharmPage((p) => Math.min(totalPages, p + 1));
                                  }}
                                >
                                  ›
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                        <div className="v2-wk-charm-bag">
                          {slice.length > 0 ? (
                            slice.map(({ charm, count }) => (
                              <button
                                key={charm.id}
                                type="button"
                                className="v2-wk-charm-item"
                                style={getSunnyTile9SliceStyle(8, 6)}
                                data-v2-wk-equip-charm={charm.id}
                                onClick={() => handleEquipCharm(charm.id)}
                              >
                                <CharmGemSvg color={charm.color} stat={charm.stat} size={26} />
                                <div className="v2-wk-charm-txt">
                                  <strong>{charm.name} ×{count}</strong>
                                  <span>
                                    {STAT_LABEL_MAP[charm.stat]} +{charm.flatBonus}
                                    {charm.pctBonus ? ` (+${Math.round(charm.pctBonus * 100)}%)` : ''}
                                  </span>
                                </div>
                                <span className="v2-wk-charm-act">镶嵌</span>
                              </button>
                            ))
                          ) : (
                            <div className="v2-wk-empty-note">护符袋空空如也，可在下方直购！</div>
                          )}
                        </div>
                      </>
                    );
                  })()}

                  <div className="v2-wk-sec-title">工坊直购护符</div>
                  <div className="v2-wk-charm-shop">
                    {CHARMS.slice(0, 6).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="v2-wk-charm-shop-card"
                        style={getSunnyTile9SliceStyle(7, 5)}
                        onClick={() => handleBuyCharm(c.id)}
                      >
                        <CharmGemSvg color={c.color} stat={c.stat} size={24} />
                        <div className="v2-wk-charm-txt">
                          <strong>{c.name}</strong>
                          <span>{c.pricePearls.toLocaleString()} 珍珠</span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* ==================== TAB 5: DUAL-STUMP BREEDING (`双树桩繁殖`) ==================== */}
            {tab === 'breed' && (
              <div className="v2-wk-breed-wrap">
                <div className="v2-wk-breed-top">
                  {/* Left Dual-Stump Resonance Stage */}
                  <div className="v2-wk-breed-stage" style={getSunnyTile9SliceStyle(16, 12)}>
                    <div className="v2-wk-wheel-head">
                      <span className="v2-wk-sec-title">双树桩共鸣产蛋（Lv.20+）</span>
                      {onOpenHatchery && (
                        <WkPill
                          label="前往精灵孵蛋室 →"
                          onClick={() => {
                            audio.playSfx('click');
                            onOpenHatchery();
                          }}
                        />
                      )}
                    </div>

                    <div className="v2-wk-stump-row">
                      {(['A', 'B'] as const).map((slot) => {
                        const p = slot === 'A' ? parentA : parentB;
                        return (
                          <button
                            key={slot}
                            type="button"
                            className={`v2-wk-stump-card${pickingParent === slot ? ' v2-wk-stump-card--sel' : ''}`}
                            style={getSunnyTile9SliceStyle(12, 8)}
                            onClick={() => {
                              audio.playSfx('click');
                              setPickingParent((cur) => (cur === slot ? null : slot));
                            }}
                          >
                            <span className="v2-wk-stump-tag">树桩 {slot}</span>
                            <div className="v2-wk-stump-stage">
                              {p && (
                                <div className="v2-wk-stump-pet">
                                  <WkSpriteThumb speciesId={getDisplaySpeciesId(p)} isShiny={p.isShiny} size={66} />
                                </div>
                              )}
                              <TreeStumpSvg />
                            </div>
                            {p ? (
                              <>
                                <strong>{getV2PetName(p)}</strong>
                                <span className="v2-wk-stump-meta">Lv.{p.level} · {p.crownGrade}品</span>
                              </>
                            ) : (
                              <span className="v2-wk-empty-note">点击挑选双亲</span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {!pickingParent && (
                      <div className="v2-wk-recipe-bar">
                        <span className="v2-wk-recipe-lbl">经典秘方</span>
                        {BREEDING_RECIPES.slice(0, 3).map((r) => (
                          <span key={r.id} className="v2-wk-recipe-chip">
                            {getSpecies(r.parentA).name} + {getSpecies(r.parentB).name} → {r.resultLabel}
                          </span>
                        ))}
                      </div>
                    )}

                    {pickingParent ? (
                      <div className="v2-wk-parent-picker">
                        {allSprites
                          .filter((s) => s.level >= 20)
                          .slice(0, 8)
                          .map((s) => (
                            <button
                              key={s.uid}
                              type="button"
                              className="v2-wk-pick-chip"
                              style={getSunnyTile9SliceStyle(7, 5)}
                              onClick={() => {
                                audio.playSfx('click');
                                if (pickingParent === 'A') setParentAUid(s.uid);
                                else setParentBUid(s.uid);
                                setPickingParent(null);
                              }}
                            >
                              <WkSpriteThumb speciesId={getDisplaySpeciesId(s)} isShiny={s.isShiny} size={32} />
                              <span>{getV2PetName(s)}</span>
                            </button>
                          ))}
                      </div>
                    ) : (
                      <div className="v2-wk-result-strip">
                        {matchedRecipe
                          ? `✦ 触发稀有配方：${matchedRecipe.resultLabel}（异色率 ${Math.round(matchedRecipe.shinyBonusChance * 100)}%）`
                          : canBreed
                            ? `✦ 同族共鸣：可产下 ${getSpecies(getSpecies(parentA!.speciesId).baseStageId).name} 精灵蛋`
                            : '点击树桩挑选同一进化链或经典配方组合的双亲精灵！'}
                      </div>
                    )}

                    <div className="v2-wk-btn-row">
                      <span className="v2-wk-breed-fee">共鸣费用：{BREED_FEE_PEARLS.toLocaleString()} 珍珠</span>
                      <ActionPlateButton
                        tone="gold"
                        size="sm"
                        label="共鸣产蛋"
                        disabled={!canBreed || save.eggs.length >= MAX_INCUBATOR_SLOTS}
                        onClick={handleStartBreed}
                      />
                    </div>
                  </div>

                  {/* Right 3-Slot Warm Incubator Nest */}
                  <div className="v2-wk-nest-col" style={getSunnyTile9SliceStyle(16, 12)}>
                    <div className="v2-wk-wheel-head">
                      <span className="v2-wk-sec-title">暖巢孵蛋槽 ({save.eggs.length} / {MAX_INCUBATOR_SLOTS})</span>
                      <span className="v2-wk-sub-badge">自动升温中</span>
                    </div>

                    <div className="v2-wk-egg-list">
                      {Array.from({ length: MAX_INCUBATOR_SLOTS }).map((_, i) => {
                        const egg = save.eggs[i];
                        if (!egg) {
                          return (
                            <div key={`empty-${i}`} className="v2-wk-egg-card v2-wk-egg-card--empty" style={getSunnyTile9SliceStyle(10, 7)}>
                              <div className="v2-wk-nest-holder">
                                <StrawNestSvg empty />
                              </div>
                              <div className="v2-wk-egg-empty-copy">
                                <strong>空闲暖巢槽位 {i + 1}</strong>
                                <span>共鸣产蛋后将自动安放入巢升温</span>
                              </div>
                            </div>
                          );
                        }
                        const pct = Math.min(100, Math.round((egg.progress / Math.max(1, egg.maxProgress)) * 100));
                        const ready = egg.progress >= egg.maxProgress;
                        return (
                          <div key={egg.uid} className="v2-wk-egg-card" style={getSunnyTile9SliceStyle(10, 7)}>
                            <div className="v2-wk-nest-holder">
                              <img
                                src={assetUrl(egg.guaranteedShiny ? './assets/items/egg_gold.png' : './assets/items/egg_silver.png')}
                                alt={egg.label}
                                className="v2-wk-egg-ic"
                              />
                              <StrawNestSvg />
                            </div>
                            <div className="v2-wk-egg-meta">
                              <div className="v2-wk-egg-top">
                                <strong>{egg.label}</strong>
                                <span>{ready ? '可以破壳！' : `${pct}%`}</span>
                              </div>
                              <div className="v2-wk-bar-track">
                                <div className="v2-wk-bar-fill v2-wk-bar-fill--gold" style={{ width: `${pct}%` }} />
                              </div>
                            </div>
                            <div className="v2-wk-egg-act">
                              {ready ? (
                                <ActionPlateButton
                                  tone="gold"
                                  size="sm"
                                  label="立即破壳"
                                  dataAttrs={{ 'data-v2-wk-hatch-egg': egg.uid }}
                                  onClick={() => handleHatchIncubatorEgg(egg)}
                                />
                              ) : (
                                <WkPill
                                  label="温暖 +25%"
                                  dataAttr={{ 'data-v2-wk-warm-egg': egg.uid }}
                                  onClick={() => handleWarmEgg(egg.uid)}
                                />
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ==================== TAB 6: BADGES WALL (`勋章荣誉墙`) ==================== */}
            {tab === 'badges' && (
              <div className="v2-wk-badges-wrap">
                <div className="v2-wk-wheel-head">
                  <span className="v2-wk-sec-title">
                    趣丸岛道馆勋章陈列墙 · 已点亮 {save.badges.length} / {ALL_GYMS.length}（历史 24 馆）
                  </span>
                  <WkPill
                    label={showAll24Gyms ? '返回 6 馆勋章陈列' : '展开全部 24 馆历史名录'}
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
                      {ALL_GYMS.map((gym) => {
                        const earned = save.badges.includes(gym.badgeId);
                        return (
                          <div
                            key={gym.id}
                            className={`v2-wk-gym-card${earned ? ' v2-wk-gym-card--earned' : ''}`}
                            style={getSunnyTile9SliceStyle(14, 10)}
                          >
                            <GymShieldSvg color={gym.badgeColor} earned={earned} />
                            <div className="v2-wk-gym-info">
                              <div className="v2-wk-gym-head">
                                <strong>{gym.badgeName}</strong>
                                <ElementOrbBadge element={gym.element} size={22} />
                              </div>
                              <div className="v2-wk-gym-leader v2-wk-nowrap">
                                {gym.name.replace(/^极英团·/, '')} · {gym.city.replace(/（逆袭线）/, '（逆袭）')} Lv.{gym.recommendedLevel}
                              </div>
                              <div className="v2-wk-gym-city">
                                {gym.leaderTitle} <strong className="v2-wk-nowrap">{gym.leaderName}</strong>
                              </div>
                              <div className={`v2-wk-gym-status${earned ? ' v2-wk-gym-status--ok' : ''}`}>
                                {earned ? '✓ 已点亮 · 荣誉加冕' : '待挑战 · 前往摘星'}
                              </div>
                            </div>
                            <div className="v2-wk-gym-ace" aria-hidden="true">
                              <WkSpriteThumb speciesId={gym.aceSpeciesId} size={50} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div className="v2-wk-badges-foot" style={getSunnyTile9SliceStyle(10, 7)}>
                      <span>✦ 集齐全部 6 枚趣丸岛主线道馆勋章，即可踏入「王者之战」巅峰荣誉殿堂！</span>
                      <strong>当前荣誉进度：{save.badges.length} / {ALL_GYMS.length}</strong>
                    </div>
                  </>
                ) : (
                  <div className="v2-wk-24-grid">
                    {[
                      { title: '光照会 · 初代 12 馆', list: GYMS_24_ARCHIVE.filter((g) => g.faction === '光照会·初代') },
                      { title: '极英团 · 二代 12 馆', list: GYMS_24_ARCHIVE.filter((g) => g.faction === '极英团·二代') },
                    ].map((grp) => (
                      <div key={grp.title} className="v2-wk-24-col" style={getSunnyTile9SliceStyle(14, 10)}>
                        <div className="v2-wk-sec-title">{grp.title}</div>
                        <div className="v2-wk-24-list">
                          {grp.list.map((g) => {
                            const playable = g.playableGymId
                              ? ALL_GYMS.find((x) => x.id === g.playableGymId)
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

            {/* ==================== TAB 7: DAILY REWARDS (`每日福利`) ==================== */}
            {tab === 'daily' && (
              <div className="v2-wk-daily-wrap">
                {/* Sunlit Lucky Thermometer Banner */}
                <div className="v2-wk-thermo-card" style={getSunnyTile9SliceStyle(14, 10)}>
                  <div className="v2-wk-thermo-left">
                    <LuckyThermometerSvg full={!save.daily.thermometerClaimed} />
                    <div>
                      <div className="v2-wk-sec-title">阳光幸运体温计 · 每日必领</div>
                      <div className="v2-wk-thermo-sub">
                        每日一键领取 +1,500 珍珠，并立刻回满全队体力、招式 PP 与今日行动力！
                      </div>
                    </div>
                  </div>
                  <div className="v2-wk-thermo-right">
                    {save.daily.thermometerClaimed ? (
                      <span className="v2-wk-done-seal">✓ 今日已测满格</span>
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

                {/* 7-Day Sign-in Grid */}
                <div className="v2-wk-signin-head">
                  <span className="v2-wk-sec-title">
                    7 日启程签到豪礼（已累计 {claimedSigninDays} / 7 天）
                  </span>
                  {save.daily.signedIn ? (
                    <span className="v2-wk-done-seal">✓ 今日已签到</span>
                  ) : (
                    <ActionPlateButton
                      tone="gold"
                      size="sm"
                      label={`领取第 ${nextSigninDay} 天`}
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
                      <div
                        key={d.day}
                        className={`v2-wk-day-card${d.highlight ? ' v2-wk-day-card--hero' : ''}${isNext ? ' v2-wk-day-card--next' : ''}${done ? ' v2-wk-day-card--done' : ''}`}
                        style={getSunnyTile9SliceStyle(11, 8)}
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
                            <span className="v2-wk-day-tag">✓ 已领</span>
                          ) : isNext ? (
                            <span className="v2-wk-day-tag v2-wk-day-tag--hot">今日可领</span>
                          ) : (
                            <span className="v2-wk-day-tag v2-wk-day-tag--wait">第 {d.day} 日解锁</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
