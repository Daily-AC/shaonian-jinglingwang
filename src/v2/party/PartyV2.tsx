/**
 * Clean-Room V2 4.1 Companion Party Handbook (`PartyV2`).
 *
 * Faithful sunny shonen re-creation of 2014 `精灵背包` governed strictly by `docs/v2-art-bible.md`:
 * - Left column: 6 sunlit Pokéball party strips (portrait with shiny tint, gender, Lv, HP bar,
 *   lead ribbon, 1-click "设为首发", drag reorder) + `精灵仓库 (N)` button.
 * - Center stage: Living breathing/bobbing animated `OpticalSprite` on painted elemental pedestal
 *   with 5 gold/rainbow crowns below feet, top intimacy + 6-star checklist trigger, left-edge
 *   3 chunky controls (accurate stage toggle hidden on base stage / 跟随 / 放大·还原),
 *   and bottom Pet Name + Shiny + Element Orbs + CP + EXP + Evolve CTA.
 * - Bottom 4 classic tabs spanning Center + Right: `精灵资料 / 精灵能力 / 精灵技能 / 精灵道具`.
 * - Right folio (4 clean, filled, zero-void views):
 *   1. `info`: 4-row sculpted info stack + 6-star achievement bar + bio/obtain card
 *   2. `stats`: Large luminous 6-axis hexagon SVG radar + 6 stat/IV/EV bars + `分配努力值` CTA
 *   3. `skills`: 4 exact 2.805:1 equipped skill plates + 1-line move/matchup bar + direct
 *      scrollable learnable skill pool with 1-click instant add/swap (zero modal detour!)
 *   4. `items`: Filter pills + 3×3 sunlit item grid + crisp pager + wide bottom action bar
 *      with editable number input + `-`/`+`/`最大` (uncapped donuts & batch level-up dishes)
 *      + painted preset nature pills (zero native `<select>`!).
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { HelpCircle } from 'lucide-react';
import type { ItemDef, SkillDef, SpriteInstance, StatKey, Stats } from '../../data/types.ts';
import { getSkill } from '../../data/skills.ts';
import { getSpecies, getSpriteAssetPath, getSpriteShinyFilter } from '../../data/sprites.ts';
import {
  formatRoute19PartyGuide,
  getRoute19AwakeningForBase,
  getRoute19AwakeningForMega,
} from '../../engine/route19Awakening.ts';
import { ALL_ITEMS, getNature, ITEMS, NATURES } from '../../data/world.ts';
import { audio } from '../../engine/audio.ts';
import {
  calcPetCp,
  calcStats,
  canStoreInStorage,
  canUseItemOnPet,
  expForLevel,
  getDisplaySpeciesId,
  getTotalEvs,
  getUnlockedSkillsAtLevel,
  isMaxIvs,
  isSpriteShiny,
  MAX_EV_SINGLE,
  MAX_EV_TOTAL,
  MAX_IV,
  MAX_LEVEL,
  MAX_PARTY_SIZE,
  toggleDisplayStage,
} from '../../engine/core.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { V2GameButton } from '../kit/V2SurfaceKit.tsx';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import {
  ActionPlateButton,
  ElementOrbBadge,
  getSunnyTile9SliceStyle,
  OpticalSprite,
  SculptedRibbon,
} from '../postbattle/OpticalSprite.tsx';
import {
  applyPetItemChunkedToV2Save,
  applyPetItemToV2Save,
  cloneV2Save,
  computeMaxUsableQty,
  computeV2SixStarChecklist,
  evolvePetInV2Save,
  formatV2CaughtDate,
  getNextUpgradedNature,
  getV2CostumeBonus,
  getV2FriendshipLabel,
  getV2MoveTypeMatchups,
  getV2PetName,
  resolveV2PedestalPath,
  resolveV2SkillPlateFamily,
  V2_STAT_META,
  type V2SaveState,
} from '../runtime/v2SaveKernel.ts';
import { lazyComponent } from '../../utils/lazyComponent.tsx';
import { computePetCpBreakdown } from './petCpBreakdown.ts';
import { SpriteStorageV2 } from './SpriteStorageV2.tsx';
import './PartyV2.css';

const SkillAwakenV2 = lazyComponent(
  () => import('./SkillAwakenV2.tsx'), m => m.SkillAwakenV2,
  { prefetchMode: 'ondemand', label: '正在打开技能替换' },
);

export type PartyV2Tab = 'info' | 'stats' | 'skills' | 'items';

export interface PartyV2Props {
  save: V2SaveState;
  initialTab?: PartyV2Tab;
  initialView?: 'party' | 'storage' | 'skill_awaken';
  initialSelectedUid?: string;
  onUpdateSave: (updater: (prev: V2SaveState) => V2SaveState) => void;
  onRequestMegaEvo?: (pet: SpriteInstance) => void;
  onOpenEvAllocator?: (petUid?: string) => void;
  onOpenCharmBoard?: (petUid: string) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

type ItemSubFilter = 'all' | 'exp' | 'train' | 'heal';

const PARTY_TABS: ReadonlyArray<{ key: PartyV2Tab; label: string }> = [
  { key: 'info', label: '精灵资料' },
  { key: 'stats', label: '精灵能力' },
  { key: 'skills', label: '精灵技能' },
  { key: 'items', label: '精灵道具' },
];

const ITEM_FILTERS: ReadonlyArray<{ key: ItemSubFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'exp', label: '经验' },
  { key: 'train', label: '养成' },
  { key: 'heal', label: '回复' },
];

const STAT_AXIS_LABEL: Record<StatKey, string> = {
  hp: 'HP',
  atk: '攻击',
  def: '防御',
  spatk: '特攻',
  spdef: '特防',
  spd: '速度',
};

const BATTLE_STAT_LABEL: Record<string, string> = {
  atk: '攻击',
  def: '防御',
  spatk: '特攻',
  spdef: '特防',
  spd: '速度',
};

const CORE_NATURE_PRESETS: ReadonlyArray<string> = [
  '固执Ⅱ',
  '谨慎Ⅱ',
  '大胆Ⅱ',
  '淘气Ⅱ',
  '安静Ⅱ',
  '慎重Ⅱ',
  '寂寞Ⅱ',
  '温和Ⅱ',
];

const ITEMS_PER_PAGE = 9;

function isUsablePartyItem(item: ItemDef): boolean {
  return Boolean(
    item.expAmount ||
      item.levelUpOne ||
      item.healHp ||
      item.healRatio ||
      item.restorePp ||
      item.evBoost ||
      item.resetEvToPool ||
      item.ivBoost ||
      item.qualityUpgrade ||
      item.natureTonic ||
      item.id === 'restore_card',
  );
}

function matchesItemSubFilter(item: ItemDef, sub: ItemSubFilter): boolean {
  if (sub === 'all') return true;
  if (sub === 'exp') return Boolean(item.expAmount || item.levelUpOne);
  if (sub === 'heal') return Boolean(item.healHp || item.healRatio || item.restorePp);
  return Boolean(
    item.evBoost ||
      item.resetEvToPool ||
      item.ivBoost ||
      item.qualityUpgrade ||
      item.natureTonic ||
      item.id === 'restore_card',
  );
}

function getHpTier(hp: number, maxHp: number): 'high' | 'mid' | 'low' {
  const ratio = maxHp > 0 ? hp / maxHp : 0;
  if (ratio > 0.5) return 'high';
  if (ratio > 0.25) return 'mid';
  return 'low';
}

function formatNatureDelta(natureName: string): string {
  const nat = getNature(natureName);
  if (nat.plus && nat.minus) {
    const p = BATTLE_STAT_LABEL[nat.plus] ?? nat.plus;
    const m = BATTLE_STAT_LABEL[nat.minus] ?? nat.minus;
    return `${p}+${Math.round((nat.plusMult - 1) * 100)}% ${m}-${Math.round((1 - nat.minusMult) * 100)}%`;
  }
  return '六维均衡成长';
}

function buildNaturePresetChoices(currentNature: string, recommendedNature: string): string[] {
  const out: string[] = [];
  const pushUnique = (name: string | null | undefined) => {
    if (!name || !NATURES[name] || out.includes(name)) return;
    out.push(name);
  };
  pushUnique(getNextUpgradedNature(currentNature));
  const recT2 = `${recommendedNature}Ⅱ`;
  pushUnique(NATURES[recT2] ? recT2 : recommendedNature);
  for (const preset of CORE_NATURE_PRESETS) {
    if (out.length >= 8) break;
    pushUnique(preset);
  }
  return out.slice(0, 8);
}

function resolvePartyMaxBatchQty(
  item: ItemDef,
  pet: V2SaveState['party'][number],
  owned: number,
  evStat: StatKey,
  costumeBonus: ReturnType<typeof getV2CostumeBonus>,
): number {
  if (owned <= 0) return 0;
  // Donuts (#36): clamp to the amount needed for Lv.100, then to owned count.
  if (item.expAmount) {
    return computeMaxUsableQty(item, pet, owned, evStat, costumeBonus);
  }
  // Batch level-up dishes (#35): feed up to Lv.100 in one go
  if (item.levelUpOne) {
    return Math.min(owned, Math.max(0, MAX_LEVEL - pet.level));
  }
  // Batch IV stones until all 6 IVs hit 31
  if (item.ivBoost) {
    if (isMaxIvs(pet.ivs)) return 0;
    const minIv = Math.min(
      pet.ivs.hp,
      pet.ivs.atk,
      pet.ivs.def,
      pet.ivs.spatk,
      pet.ivs.spdef,
      pet.ivs.spd,
    );
    const needed = Math.max(1, Math.ceil((MAX_IV - minIv) / item.ivBoost));
    return Math.min(owned, needed);
  }
  return computeMaxUsableQty(item, pet, owned, evStat, costumeBonus);
}

/** Crisp 5-Crown Quality Row (4 Gold + 1 Rainbow Crystal at Grade 5 / Shiny). */
const PetCrownRow: React.FC<{ grade: number; shiny: boolean }> = ({ grade, shiny }) => {
  const effectiveGrade = shiny ? 5 : Math.max(1, Math.min(5, grade));
  return (
    <div className="v2-pt-crown-row" aria-label={`${effectiveGrade}品皇冠${shiny ? '异色' : ''}`}>
      {[0, 1, 2, 3, 4].map((idx) => {
        const lit = idx < effectiveGrade;
        const isRainbow = idx === 4 && (effectiveGrade >= 5 || shiny);
        const gradId = isRainbow ? 'v2PtCrownRainbow' : `v2PtCrownGold${idx}`;
        return (
          <svg
            key={idx}
            viewBox="0 0 28 22"
            className={`v2-pt-crown-svg${lit ? '' : ' v2-pt-crown-svg--dim'}${isRainbow ? ' v2-pt-crown-svg--rainbow' : ''}`}
            aria-hidden="true"
          >
            <defs>
              {isRainbow ? (
                <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#FF5E99" />
                  <stop offset="28%" stopColor="#FFE047" />
                  <stop offset="56%" stopColor="#4ADE80" />
                  <stop offset="80%" stopColor="#38BDF8" />
                  <stop offset="100%" stopColor="#A855F7" />
                </linearGradient>
              ) : (
                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FFF08A" />
                  <stop offset="55%" stopColor="#FFB800" />
                  <stop offset="100%" stopColor="#C86D05" />
                </linearGradient>
              )}
            </defs>
            <path
              d="M3 18L1.5 6.5L8.2 11.2L14 3.2L19.8 11.2L26.5 6.5L25 18H3Z"
              fill={lit ? `url(#${gradId})` : '#E7D5AE'}
              stroke="#3E1F0D"
              strokeWidth="2.1"
              strokeLinejoin="round"
            />
            <rect
              x="3.5"
              y="17.2"
              width="21"
              height="3.2"
              rx="1.4"
              fill={lit ? (isRainbow ? '#FEF08A' : '#E08A08') : '#D4BE90'}
              stroke="#3E1F0D"
              strokeWidth="1.7"
            />
            {lit && (
              <circle
                cx="14"
                cy="13.2"
                r="2.1"
                fill={isRainbow ? '#FFFFFF' : '#FF5A36'}
                stroke="#3E1F0D"
                strokeWidth="1"
              />
            )}
          </svg>
        );
      })}
    </div>
  );
};

/** Luminous 6-Axis Hexagon SVG Radar Chart (honoring `modal_13_pet_bag_radar_wuyang.png`). */
const SunnyStatRadarChart: React.FC<{ stats: Stats; ratios: Stats; evs: Stats }> = ({
  stats,
  ratios,
  evs,
}) => {
  const cx = 178;
  const cy = 118;
  const radius = 74;
  const axes: ReadonlyArray<{
    key: StatKey;
    label: string;
    angle: number;
    badgeX: number;
    badgeY: number;
    valY: number;
  }> = [
    { key: 'hp', label: 'HP', angle: -Math.PI / 2, badgeX: 178, badgeY: 13, valY: 36 },
    { key: 'spatk', label: '特攻', angle: -Math.PI / 6, badgeX: 300, badgeY: 70, valY: 94 },
    { key: 'spdef', label: '特防', angle: Math.PI / 6, badgeX: 300, badgeY: 158, valY: 182 },
    { key: 'spd', label: '速度', angle: Math.PI / 2, badgeX: 178, badgeY: 206, valY: 229 },
    { key: 'def', label: '防御', angle: (5 * Math.PI) / 6, badgeX: 56, badgeY: 158, valY: 182 },
    { key: 'atk', label: '攻击', angle: (-5 * Math.PI) / 6, badgeX: 56, badgeY: 70, valY: 94 },
  ];

  const pt = (angle: number, frac: number): [number, number] => [
    cx + Math.cos(angle) * radius * frac,
    cy + Math.sin(angle) * radius * frac,
  ];

  const ringPolys = [1, 0.67, 0.34].map((r) =>
    axes.map((a) => pt(a.angle, r).map((v) => v.toFixed(1)).join(',')).join(' '),
  );

  const statFraction = (key: StatKey): number => {
    const baseRatio = ratios[key] ?? 0.55;
    const evBoost = (evs[key] / MAX_EV_SINGLE) * 0.14;
    return Math.max(0.24, Math.min(1, baseRatio + evBoost));
  };

  const dataPoly = axes
    .map((a) => pt(a.angle, statFraction(a.key)).map((v) => v.toFixed(1)).join(','))
    .join(' ');

  return (
    <svg
      viewBox="0 0 356 236"
      className="v2-pt-radar-svg"
      role="img"
      aria-label="精灵六维能力雷达图"
    >
      <defs>
        <radialGradient id="v2PtRadarBg" cx="50%" cy="50%" r="58%">
          <stop offset="0%" stopColor="#FFFDF2" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#FDEAB8" stopOpacity="0.82" />
        </radialGradient>
        <linearGradient id="v2PtRadarFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.72" />
          <stop offset="100%" stopColor="#2563EB" stopOpacity="0.48" />
        </linearGradient>
        <linearGradient id="v2PtAxisBadge" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFE580" />
          <stop offset="100%" stopColor="#F5A623" />
        </linearGradient>
      </defs>

      {ringPolys.map((pts, i) => (
        <polygon
          key={i}
          points={pts}
          fill={i === 0 ? 'url(#v2PtRadarBg)' : 'none'}
          stroke={i === 0 ? '#D98E24' : 'rgba(196, 146, 62, 0.45)'}
          strokeWidth={i === 0 ? 2.4 : 1.1}
          strokeLinejoin="round"
        />
      ))}

      {axes.map((a) => {
        const [x, y] = pt(a.angle, 1);
        return (
          <line
            key={a.key}
            x1={cx}
            y1={cy}
            x2={x}
            y2={y}
            stroke="rgba(196, 146, 62, 0.55)"
            strokeWidth="1.2"
          />
        );
      })}

      <polygon
        points={dataPoly}
        fill="url(#v2PtRadarFill)"
        stroke="#0284C7"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />

      {axes.map((a) => {
        const [dx, dy] = pt(a.angle, statFraction(a.key));
        return (
          <g key={a.key}>
            <circle cx={dx} cy={dy} r="4" fill="#FFB800" stroke="#3E1F0D" strokeWidth="1.6" />
            <rect
              x={a.badgeX - 24}
              y={a.badgeY - 10}
              width="48"
              height="20"
              rx="10"
              fill="url(#v2PtAxisBadge)"
              stroke="#6B3810"
              strokeWidth="1.5"
            />
            <text
              x={a.badgeX}
              y={a.badgeY + 4}
              textAnchor="middle"
              className="v2-pt-radar-lbl"
            >
              {a.label}
            </text>
            <text
              x={a.badgeX}
              y={a.valY}
              textAnchor="middle"
              className="v2-pt-radar-val"
            >
              {stats[a.key]}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

// Touch browsers can retarget a compatibility click after a popover closes on
// pointerdown. Only accept a pointer that started and finished on this button.
function useCharmPress() {
  const press = useRef<{ id: number; button: HTMLButtonElement; released: boolean } | null>(null);
  const inside = (event: React.PointerEvent<HTMLButtonElement>) => {
    const button = event.currentTarget;
    return button.contains(button.ownerDocument.elementFromPoint(event.clientX, event.clientY));
  };
  const track = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (press.current?.id !== event.pointerId) return;
    if (press.current.button !== event.currentTarget || !inside(event)) press.current = null;
    else if (event.type === 'pointerup') press.current.released = true;
  };
  return {
    onPointerDown(event: React.PointerEvent<HTMLButtonElement>) {
      press.current = event.isPrimary && event.button === 0 && inside(event)
        ? { id: event.pointerId, button: event.currentTarget, released: false }
        : null;
    },
    onPointerMove: track,
    onPointerUp: track,
    onPointerCancel() { press.current = null; },
    accept(event: React.MouseEvent<HTMLButtonElement>) {
      const start = press.current;
      press.current = null;
      const native = event.nativeEvent;
      // Keyboard and assistive activation have no preceding pointer sequence.
      if (event.detail === 0 && !('pointerType' in native && native.pointerType)) return true;
      if (!start?.released || start.button !== event.currentTarget) return false;
      return !('pointerId' in native) || start.id === native.pointerId;
    },
  };
}

export const PartyV2: React.FC<PartyV2Props> = ({
  save,
  initialTab = 'info',
  initialView = 'party',
  initialSelectedUid,
  onUpdateSave,
  onRequestMegaEvo,
  onOpenEvAllocator,
  onOpenCharmBoard,
  onToast,
  onClose,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const charmHintId = React.useId();
  const { accept: acceptCharmClick, ...charmHandlers } = useCharmPress();
  const [selectedUid, setSelectedUid] = useState<string>(() => {
    if (initialSelectedUid && save.party.some((p) => p.uid === initialSelectedUid)) {
      return initialSelectedUid;
    }
    return save.followUid ?? save.party[0]?.uid ?? '';
  });
  // Route legacy `initialView === 'skill_awaken'` directly into the 1-step `skills` tab
  const [tab, setTab] = useState<PartyV2Tab>(
    initialView === 'skill_awaken' ? 'skills' : initialTab,
  );
  const [awakenUid, setAwakenUid] = useState<string | null>(null);
  const [showStorage, setShowStorage] = useState(initialView === 'storage');
  const [showSixStar, setShowSixStar] = useState(false);
  const [hoverSixStar, setHoverSixStar] = useState(false);
  const [showCpInfo, setShowCpInfo] = useState(false);
  const [hoverCpInfo, setHoverCpInfo] = useState(false);
  const cpBtnRef = useRef<HTMLButtonElement | null>(null);
  const cpPopRef = useRef<HTMLDivElement | null>(null);
  const [heroZoomed, setHeroZoomed] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [selectedSkillSlot, setSelectedSkillSlot] = useState<number>(0);
  const [hoverSkillId, setHoverSkillId] = useState<string | null>(null);

  // Items tab state
  const [itemFilter, setItemFilter] = useState<ItemSubFilter>('all');
  const [itemPage, setItemPage] = useState(1);
  const [selectedItemId, setSelectedItemId] = useState<string>('donut_small');
  const [itemQty, setItemQty] = useState(1);
  const [qtyText, setQtyText] = useState('1');
  const [evStat, setEvStat] = useState<StatKey>('atk');
  const [targetNature, setTargetNature] = useState<string>('固执Ⅱ');
  const [feedbackPop, setFeedbackPop] = useState<{ seq: number; text: string } | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  const selected = useMemo(
    () => save.party.find((p) => p.uid === selectedUid) ?? save.party[0] ?? null,
    [save.party, selectedUid],
  );

  useEffect(() => {
    audio.playSfx('pageFlip');
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
        feedbackTimerRef.current = null;
      }
    };
  }, []);

  // Sync pet-specific selections when switching party members
  useEffect(() => {
    if (!selected) return;
    const sp = getSpecies(selected.speciesId);
    const presets = buildNaturePresetChoices(selected.nature, sp.recommendedNature);
    setTargetNature(presets[0] ?? '固执Ⅱ');
    setSelectedSkillSlot(0);
    setHoverSkillId(null);
    setItemQty(1);
    setQtyText('1');
  }, [selected?.uid]);

  const showAwaken = selected?.uid === awakenUid;
  useV2FocusTrap(rootRef, !showStorage && !showAwaken);
  useV2EscapeHatch(
    'v2-party-esc',
    !showStorage,
    () => {
      if (showAwaken) {
        setAwakenUid(null);
      } else if (showCpInfo) {
        setShowCpInfo(false);
        setHoverCpInfo(false);
      } else if (showSixStar) {
        setShowSixStar(false);
      } else {
        onClose();
      }
    },
    78,
  );

  useEffect(() => {
    if (!showCpInfo) return undefined;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (cpPopRef.current?.contains(target) || cpBtnRef.current?.contains(target)) {
        return;
      }
      setShowCpInfo(false);
      setHoverCpInfo(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [showCpInfo]);

  const popBadge = (text: string) => {
    const seq = Date.now();
    setFeedbackPop({ seq, text });
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      feedbackTimerRef.current = null;
      setFeedbackPop((cur) => (cur && cur.seq === seq ? null : cur));
    }, 1800);
  };

  const costumeBonus = getV2CostumeBonus(save);

  // Usable pet items sorted with owned first
  const usableItems = useMemo(() => {
    return ALL_ITEMS.filter((it) => isUsablePartyItem(it) && matchesItemSubFilter(it, itemFilter))
      .sort((a, b) => (save.items[b.id] ?? 0) - (save.items[a.id] ?? 0));
  }, [itemFilter, save.items]);

  const itemTotalPages = Math.max(1, Math.ceil(usableItems.length / ITEMS_PER_PAGE));
  const clampedItemPage = Math.min(itemPage, itemTotalPages);
  const pageItemSlots = useMemo(() => {
    const slice = usableItems.slice(
      (clampedItemPage - 1) * ITEMS_PER_PAGE,
      clampedItemPage * ITEMS_PER_PAGE,
    );
    return Array.from({ length: ITEMS_PER_PAGE }, (_, idx) => slice[idx] ?? null);
  }, [usableItems, clampedItemPage]);

  const activeItem: ItemDef | null = useMemo(() => {
    if (selectedItemId && ITEMS[selectedItemId] && usableItems.some((u) => u.id === selectedItemId)) {
      return ITEMS[selectedItemId]!;
    }
    return usableItems[0] ?? null;
  }, [selectedItemId, usableItems]);

  const learnableSkillIds = useMemo(() => {
    if (!selected) return [];
    const unlocked = Array.from(
      new Set([
        ...selected.learnedSkillIds,
        ...getUnlockedSkillsAtLevel(selected.speciesId, selected.level),
      ]),
    );
    return unlocked.filter((id) => !selected.skillIds.includes(id));
  }, [selected]);

  if (!selected) return null;

  const sp = getSpecies(selected.speciesId);
  const dispId = getDisplaySpeciesId(selected);
  const shiny = isSpriteShiny(selected);
  const petName = getV2PetName(selected);
  const stats = calcStats(selected, costumeBonus);
  const cp = calcPetCp(selected, costumeBonus);
  const cpBreakdown = computePetCpBreakdown(selected, save.equippedCostumeId);
  const expCap = expForLevel(selected.level);
  const expPct =
    selected.level >= MAX_LEVEL
      ? 100
      : Math.min(100, Math.round((selected.exp / Math.max(1, expCap)) * 100));
  const isFollowing = (save.followUid ?? save.party[0]?.uid) === selected.uid;
  const hasEarlierStage = sp.id !== sp.baseStageId;
  const isShowingBaby = hasEarlierStage && dispId === sp.baseStageId;
  const canEvolve = Boolean(sp.evolvesTo && selected.level >= (sp.evolveLevel ?? 999));
  const canMegaEvolve = Boolean(sp.megaTo && selected.level >= 40 && onRequestMegaEvo);
  const route19Base = getRoute19AwakeningForBase(sp.id);
  const route19Mega = getRoute19AwakeningForMega(sp.id);
  const route19PartyGuide = formatRoute19PartyGuide(save, selected);
  const hideBareRoute19Obtain = Boolean(
    route19Mega &&
      !route19Mega.alsoSupportsMegaCore &&
      sp.obtainTip.includes('19号公路') &&
      sp.obtainTip.includes('张博士'),
  );
  const storeCheck = canStoreInStorage(selected, save.party);
  const sixStar = computeV2SixStarChecklist(selected);
  const totalEv = getTotalEvs(selected.evs);
  const ivSum =
    selected.ivs.hp +
    selected.ivs.atk +
    selected.ivs.def +
    selected.ivs.spatk +
    selected.ivs.spdef +
    selected.ivs.spd;
  const equippedCharms = selected.charms.filter(Boolean).length;
  const naturePresets = buildNaturePresetChoices(selected.nature, sp.recommendedNature);
  const effectiveTargetNature = naturePresets.includes(targetNature)
    ? targetNature
    : (naturePresets[0] ?? '固执Ⅱ');

  const handleSwapPartyOrder = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    if (fromIdx >= save.party.length || toIdx >= save.party.length) return;
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const a = next.party[fromIdx];
      const b = next.party[toIdx];
      if (!a || !b) return prev;
      next.party[fromIdx] = b;
      next.party[toIdx] = a;
      if (fromIdx === 0 || toIdx === 0) {
        next.followUid = next.party[0]?.uid;
      }
      return next;
    });
    audio.playSfx('click');
    onToast(toIdx === 0 || fromIdx === 0 ? '已更新首发伙伴！' : '已调整随身出战顺序！');
  };

  const handleToggleFollow = () => {
    if (selected.hp <= 0) {
      audio.playSfx('errorBuzz');
      onToast(`「${petName}」体力耗尽，请先前往治疗仪恢复后再跟随！`);
      return;
    }
    if (isFollowing) {
      const leadUid = save.party[0]?.uid;
      if (leadUid && leadUid !== selected.uid) {
        onUpdateSave((prev) => {
          const next = cloneV2Save(prev);
          next.followUid = next.party[0]?.uid;
          return next;
        });
        audio.playSfx('click');
        popBadge('已恢复首发跟随');
        onToast(`已恢复首发伙伴随身跟随。`);
      } else {
        audio.playSfx('heartPop');
        popBadge('正在随身跟随！');
      }
      return;
    }
    const targetUid = selected.uid;
    onUpdateSave((prev) => {
      if (!prev.party.some((p) => p.uid === targetUid)) return prev;
      const next = cloneV2Save(prev);
      next.followUid = targetUid;
      return next;
    });
    audio.playSfx('buff');
    popBadge('已设为随身跟随！');
    onToast(`「${petName}」已设为大世界随身跟随伙伴！`);
  };

  const handleToggleStage = () => {
    if (!hasEarlierStage) return;
    const nextToBaby = !isShowingBaby;
    const targetUid = selected.uid;
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const t = next.party.find((p) => p.uid === targetUid);
      if (!t) return prev;
      toggleDisplayStage(t);
      return next;
    });
    audio.playSfx('buff');
    popBadge(nextToBaby ? '已切换幼体态！' : '已切换最终态！');
    onToast(
      nextToBaby
        ? `外观已切换为「${getSpecies(sp.baseStageId).name}」幼体态（实力不变）！`
        : `已恢复「${sp.name}」最终形态！`,
    );
  };

  const handleEvolve = () => {
    const targetUid = selected.uid;
    const preview = evolvePetInV2Save(save, targetUid);
    if (!preview.ok) {
      audio.playSfx('errorBuzz');
      onToast(preview.message);
      return;
    }
    // Always re-apply strictly on latest `prev` so deferred replay never clobbers authoritative fields (pearls/items).
    onUpdateSave((prev) => {
      const applied = evolvePetInV2Save(prev, targetUid);
      return applied.ok ? applied.nextSave : prev;
    });
    audio.playSfx('evolve');
    popBadge(`进化为 ${preview.nextName ?? ''}！`);
    onToast(preview.message);
  };

  const handleQuickDeposit = () => {
    const chk = canStoreInStorage(selected, save.party);
    if (!chk.ok) {
      audio.playSfx('errorBuzz');
      onToast(chk.reason);
      return;
    }
    const curIdx = save.party.findIndex((p) => p.uid === selected.uid);
    const remainingParty = save.party.filter((p) => p.uid !== selected.uid);
    const nextSelected =
      remainingParty[Math.min(Math.max(0, curIdx), remainingParty.length - 1)] ??
      remainingParty[0] ??
      null;
    const targetUid = selected.uid;
    onUpdateSave((prev) => {
      const idx = prev.party.findIndex((p) => p.uid === targetUid);
      if (idx === -1 || prev.party.length <= 1) return prev;
      const next = cloneV2Save(prev);
      next.storage.unshift(...next.party.splice(idx, 1));
      if (next.followUid === targetUid) {
        next.followUid = next.party[0]?.uid;
      }
      return next;
    });
    if (nextSelected) {
      setSelectedUid(nextSelected.uid);
    }
    setShowSixStar(false);
    audio.playSfx('click');
    onToast(`「${petName}」已放入精灵仓库！`);
  };

  // 1-step direct skill add or replace into highlighted slot
  const handleDirectSwapSkill = (newSkillId: string) => {
    if (selected.skillIds.includes(newSkillId)) return;
    const newSk = getSkill(newSkillId);
    const hasOpenSlot = selected.skillIds.length < 4;
    const targetIdx = Math.max(0, Math.min(selectedSkillSlot, Math.max(0, selected.skillIds.length - 1)));
    const replacedId = hasOpenSlot ? null : (selected.skillIds[targetIdx] ?? null);

    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const t = next.party.find((p) => p.uid === selected.uid);
      if (!t || t.skillIds.includes(newSkillId)) return prev;
      if (t.skillIds.length < 4) {
        t.skillIds.push(newSkillId);
      } else {
        const idx = Math.max(0, Math.min(targetIdx, t.skillIds.length - 1));
        const prevId = t.skillIds[idx];
        if (prevId && !t.learnedSkillIds.includes(prevId)) {
          t.learnedSkillIds.push(prevId);
        }
        t.skillIds[idx] = newSkillId;
      }
      if (!t.learnedSkillIds.includes(newSkillId)) {
        t.learnedSkillIds.push(newSkillId);
      }
      if (t.skillPps[newSkillId] === undefined) {
        t.skillPps[newSkillId] = newSk.pp;
      }
      return next;
    });
    audio.playSfx('buff');
    popBadge(hasOpenSlot ? `装配 ${newSk.name}` : `替换 ${newSk.name}`);
    onToast(
      replacedId
        ? `已用【${newSk.name}】替换【${getSkill(replacedId).name}】！`
        : `「${petName}」已装配【${newSk.name}】！`,
    );
  };

  const activeItemOwned = activeItem ? (save.items[activeItem.id] ?? 0) : 0;
  const activeItemMaxQty = activeItem
    ? resolvePartyMaxBatchQty(activeItem, selected, activeItemOwned, evStat, costumeBonus)
    : 0;
  const isBatchableItem = Boolean(
    activeItem &&
      (activeItem.expAmount ||
        activeItem.levelUpOne ||
        activeItem.evBoost ||
        activeItem.healHp ||
        activeItem.healRatio ||
        activeItem.ivBoost),
  );
  const clampedQty = Math.max(1, Math.min(itemQty, Math.max(1, activeItemMaxQty)));
  const activeItemCheck = activeItem
    ? canUseItemOnPet(activeItem.id, selected, 'bag', {
        enforceDonutLv61: false,
        targetStat: evStat,
        costumeBonus,
      })
    : { ok: false, reason: '请选择道具' };
  const isNatureItem = Boolean(
    activeItem && (activeItem.natureTonic || activeItem.id === 'nature_potion'),
  );

  const commitQty = (nextNum: number) => {
    const cap = Math.max(1, activeItemMaxQty);
    const safe = Math.max(1, Math.min(cap, Math.floor(Number.isFinite(nextNum) ? nextNum : 1)));
    setItemQty(safe);
    setQtyText(String(safe));
  };

  const handleUseSelectedItem = () => {
    if (!activeItem) return;
    const targetUid = selected.uid;
    const itemId = activeItem.id;
    const chosenEvStat = evStat;
    const chosenTargetNature = effectiveTargetNature;
    const requested = Math.max(1, Math.min(clampedQty, Math.max(1, activeItemMaxQty)));

    // Support uncapped donuts (#36) and multi-stone IV boost cleanly via chunked canonical calls
    const needsChunkLoop =
      (Boolean(activeItem.expAmount) && requested > 20) ||
      (Boolean(activeItem.ivBoost) && requested > 1);

    if (!needsChunkLoop) {
      const preview = applyPetItemToV2Save(save, targetUid, itemId, {
        qty: requested,
        evStat: chosenEvStat,
        targetNature: chosenTargetNature,
      });
      if (!preview.ok) {
        audio.playSfx('errorBuzz');
        onToast(preview.message);
        return;
      }
      // Strictly apply against live `prev` so deferred replay preserves concurrent authoritative receipts.
      onUpdateSave((prev) => {
        const applied = applyPetItemToV2Save(prev, targetUid, itemId, {
          qty: requested,
          evStat: chosenEvStat,
          targetNature: chosenTargetNature,
        });
        return applied.ok ? applied.nextSave : prev;
      });
      audio.playSfx(preview.shinyUnlocked ? 'evolve' : preview.levelUpGain ? 'levelUp' : 'buff');
      if (preview.feedbackBadge) popBadge(preview.feedbackBadge);
      onToast(preview.message);
      commitQty(1);
      return;
    }

    const previewChunk = applyPetItemChunkedToV2Save(save, targetUid, itemId, requested, {
      evStat: chosenEvStat,
      targetNature: chosenTargetNature,
    });
    if (previewChunk.totalUsed <= 0) {
      audio.playSfx('errorBuzz');
      onToast(previewChunk.lastError || '当前无法使用该道具。');
      return;
    }

    const { totalUsed, startLevel, finalLevel, anyLevelUp } = previewChunk;
    onUpdateSave((prev) => {
      const applied = applyPetItemChunkedToV2Save(prev, targetUid, itemId, requested, {
        evStat: chosenEvStat,
        targetNature: chosenTargetNature,
      });
      return applied.totalUsed > 0 ? applied.nextSave : prev;
    });
    audio.playSfx(anyLevelUp ? 'levelUp' : 'buff');

    if (activeItem.expAmount) {
      const totalExp = activeItem.expAmount * totalUsed;
      const msg =
        finalLevel > startLevel
          ? `「${petName}」吃下 ${activeItem.name} ×${totalUsed}，升至 Lv.${finalLevel}！`
          : `「${petName}」吃下 ${activeItem.name} ×${totalUsed}，经验 +${totalExp.toLocaleString()}！`;
      popBadge(finalLevel > startLevel ? `升至 Lv.${finalLevel}！` : `EXP +${totalExp.toLocaleString()}`);
      onToast(msg);
    } else if (activeItem.ivBoost) {
      const totalBoost = activeItem.ivBoost * totalUsed;
      popBadge(`全天赋 +${totalBoost}`);
      onToast(`「${petName}」使用 ${activeItem.name} ×${totalUsed}，全六维个体提升！`);
    }
    commitQty(1);
  };

  const safeSelectedSkillSlot = Math.min(
    selectedSkillSlot,
    Math.max(0, selected.skillIds.length - 1),
  );
  const inspectedSkill: SkillDef | null =
    tab === 'skills'
      ? getSkill(
          hoverSkillId ??
            selected.skillIds[safeSelectedSkillSlot] ??
            selected.skillIds[0] ??
            'zhuangji',
        )
      : null;
  const inspectedMatchups =
    inspectedSkill && inspectedSkill.category !== '变化'
      ? getV2MoveTypeMatchups(inspectedSkill.type)
      : null;
  const nextLearnEntry = sp.learnset.find((e) => e.level > selected.level);
  const sixStarOpen = showSixStar || hoverSixStar;
  const cpInfoOpen = showCpInfo || hoverCpInfo;

  return (
    <>
      {!showStorage && !showAwaken && (
        <div
          ref={rootRef}
          className="v2-pt-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="精灵背包"
          data-v2-screen="party"
          data-v2-party-tab={tab}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <div className="v2-pt-shell v2-pt-shell--party" data-modal="party">
            {tab === 'skills' && (
              <button
                type="button"
                className="v2-pt-chip v2-pt-awaken-entry"
                onClick={() => setAwakenUid(selected.uid)}
              >
                <span className="v2-pt-chip-art" aria-hidden="true">
                  {(['l', 'm', 'r'] as const).map((part) => (
                    <img
                      key={part}
                      src={assetUrl(`./assets/v2/onboarding/sunny_pill_${part}.png`)}
                      alt=""
                      className={part === 'm' ? 'v2-pt-chip-mid' : 'v2-pt-chip-cap'}
                    />
                  ))}
                </span>
                <span className="v2-pt-chip-txt">技能替换</span>
              </button>
            )}
            {/* Breakout Curved Scroll Header */}
            <div className="v2-pt-ribbon-header" aria-hidden="true">
              <img
                src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
                alt=""
                className="v2-pt-ribbon-img"
              />
              <h2 className="v2-pt-ribbon-title">精灵背包</h2>
            </div>

            {/* Breakout Painted Close Button */}
            <button
              type="button"
              className="v2-pt-close-btn"
              aria-label="关闭精灵背包"
              data-v2-autofocus="true"
              onClick={() => {
                audio.playSfx('click');
                onClose();
              }}
            >
              <img
                src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
                alt=""
                className="v2-pt-close-img"
              />
            </button>

            {/* Main Sunlit 9-Slice Board: Left 6 Strips + Right Showcase & 4 Classic Bottom Tabs */}
            <div className="v2-pt-board v2-pt-board--party" style={getSunnyTile9SliceStyle(22, 14)}>
              {/* Left Column: 6 Party Strips + Storage CTA */}
              <div className="v2-pt-roster-col">
                <div className="v2-pt-roster-list" role="listbox" aria-label="随身出战队伍">
                  {Array.from({ length: MAX_PARTY_SIZE }, (_, idx) => {
                    const pet = save.party[idx];
                    if (!pet) {
                      return (
                        <button
                          key={`empty-party-${idx}`}
                          type="button"
                          className="v2-pt-roster-card v2-pt-roster-card--empty"
                          style={getSunnyTile9SliceStyle(11, 7)}
                          onClick={() => {
                            audio.playSfx('click');
                            setShowStorage(true);
                          }}
                        >
                          <img
                            src={assetUrl('./assets/v2/battle/hud_ball_fainted.png')}
                            alt=""
                            className="v2-pt-roster-ball v2-pt-roster-ball--empty"
                            aria-hidden="true"
                          />
                          <span className="v2-pt-roster-empty-txt">+ 从仓库补充伙伴</span>
                        </button>
                      );
                    }
                    const pDisp = getDisplaySpeciesId(pet);
                    const pShiny = isSpriteShiny(pet);
                    const pShinyFilter = getSpriteShinyFilter(pDisp, pShiny);
                    const pStats = calcStats(pet, costumeBonus);
                    const pHpPct = Math.min(100, Math.round((pet.hp / Math.max(1, pStats.hp)) * 100));
                    const isSel = pet.uid === selected.uid;
                    const isLead = idx === 0;
                    const isFollowPet = (save.followUid ?? save.party[0]?.uid) === pet.uid;
                    const ballAsset =
                      pet.hp <= 0
                        ? './assets/v2/battle/hud_ball_fainted.png'
                        : isSel || isLead
                          ? './assets/v2/battle/hud_ball_active.png'
                          : './assets/v2/battle/hud_ball_alive.png';

                    return (
                      <div
                        key={pet.uid}
                        role="option"
                        aria-selected={isSel}
                        tabIndex={0}
                        draggable
                        data-v2-party-slot={idx}
                        onDragStart={() => setDragIdx(idx)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          if (dragIdx !== null) handleSwapPartyOrder(dragIdx, idx);
                          setDragIdx(null);
                        }}
                        className={`v2-pt-roster-card${isSel ? ' v2-pt-roster-card--active' : ''}`}
                        style={getSunnyTile9SliceStyle(11, 7)}
                        onClick={() => {
                          audio.playSfx('click');
                          setSelectedUid(pet.uid);
                          setShowSixStar(false);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedUid(pet.uid);
                          }
                        }}
                      >
                        <img
                          src={assetUrl(ballAsset)}
                          alt=""
                          className="v2-pt-roster-ball"
                          aria-hidden="true"
                        />

                        <div className="v2-pt-roster-art">
                          <span
                            className={`v2-pt-roster-glow${isSel ? ' v2-pt-roster-glow--active' : ''}`}
                            aria-hidden="true"
                          />
                          <img
                            src={assetUrl(getSpriteAssetPath(pDisp, pShiny))}
                            alt={getV2PetName(pet)}
                            className="v2-pt-roster-img"
                            style={
                              pShinyFilter
                                ? {
                                    filter: `${pShinyFilter} drop-shadow(0 2px 3px rgba(62, 31, 13, 0.3))`,
                                  }
                                : undefined
                            }
                          />
                        </div>

                        <div className="v2-pt-roster-info">
                          <div className="v2-pt-roster-top">
                            <span className="v2-pt-roster-name">
                              {getV2PetName(pet)}
                              <em
                                className={
                                  pet.gender === 'F' ? 'v2-pt-gender-f' : 'v2-pt-gender-m'
                                }
                              >
                                {pet.gender === 'F' ? '♀' : '♂'}
                              </em>
                            </span>
                            <span className="v2-pt-roster-lv">Lv.{pet.level}</span>
                          </div>

                          <div className="v2-pt-hp-track">
                            <div
                              className={`v2-pt-hp-fill v2-pt-hp-fill--${getHpTier(pet.hp, pStats.hp)}`}
                              style={{ width: `${pHpPct}%` }}
                            />
                          </div>

                          <div className="v2-pt-roster-bot">
                            <span className="v2-pt-roster-hp">
                              {Math.min(pet.hp, pStats.hp)}/{pStats.hp}
                            </span>
                            {isLead ? (
                              isFollowPet && <span className="v2-pt-lead-pill">跟随中</span>
                            ) : (
                              <button
                                type="button"
                                className="v2-pt-lead-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSwapPartyOrder(idx, 0);
                                }}
                              >
                                设为首发
                              </button>
                            )}
                          </div>
                        </div>

                        {isLead && (
                          <span className="v2-pt-lead-ribbon" aria-label="首发伙伴">
                            <img
                              src={assetUrl('./assets/v2/onboarding/sunny_name_ribbon.png')}
                              alt=""
                              className="v2-pt-lead-ribbon-img"
                              aria-hidden="true"
                            />
                            <span className="v2-pt-lead-ribbon-txt">首发</span>
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="v2-pt-roster-footer">
                  <ActionPlateButton
                    tone="sapphire"
                    size="sm"
                    label={`精灵仓库 (${save.storage.length})`}
                    dataAttrs={{ 'data-v2-open-storage': 'true' }}
                    onClick={() => {
                      audio.playSfx('click');
                      setShowStorage(true);
                    }}
                  />
                </div>
              </div>

              {/* Right Main Area: Center Stage + Detail Folio above the 4 Classic Bottom Tabs */}
              <div className="v2-pt-main-area">
                <div className="v2-pt-main-split">
                  {/* Center Stage: Living Animated Hero */}
                  <div className="v2-pt-stage-col" style={getSunnyTile9SliceStyle(15, 10)}>
                    {/* Top Strip: Intimacy + 6-Star Indicator */}
                    <div className="v2-pt-stage-top">
                      <span className="v2-pt-friendship">
                        亲密：{getV2FriendshipLabel(selected.friendship)}
                      </span>
                      <button
                        type="button"
                        className="v2-pt-stars-btn"
                        aria-label="查看六星评定规则"
                        data-v2-sixstar-toggle="true"
                        onMouseEnter={() => setHoverSixStar(true)}
                        onMouseLeave={() => setHoverSixStar(false)}
                        onClick={() => {
                          audio.playSfx('click');
                          setShowCpInfo(false);
                          setHoverCpInfo(false);
                          setShowSixStar((v) => !v);
                        }}
                      >
                        {Array.from({ length: 6 }, (_, i) => {
                          const lit = i < sixStar.achieved;
                          const rainbow = shiny && i === 5 && lit;
                          return (
                            <img
                              key={i}
                              src={assetUrl(
                                rainbow
                                  ? './assets/v2/battle/hud_star_rainbow.png'
                                  : './assets/v2/battle/hud_star_gold.png',
                              )}
                              alt=""
                              className={`v2-pt-star-ic${lit ? '' : ' v2-pt-star-ic--dim'}`}
                            />
                          );
                        })}
                        <span className="v2-pt-star-score">{sixStar.achieved}/6</span>
                      </button>
                    </div>

                    {/* Left Edge: ONLY 3 Chunky Controls (Stage Toggle / 跟随 / 放大·还原) */}
                    <div className="v2-pt-shortcuts">
                      {hasEarlierStage && (
                        <button
                          type="button"
                          className={`v2-pt-shortcut-pill v2-pt-chip--sky${isShowingBaby ? ' v2-pt-shortcut-pill--on' : ''}`}
                          data-v2-stage-toggle="true"
                          onClick={handleToggleStage}
                        >
                          <span className="v2-pt-chip-art" aria-hidden="true">
                            <img
                              src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
                              alt=""
                              className="v2-pt-chip-cap"
                            />
                            <img
                              src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
                              alt=""
                              className="v2-pt-chip-mid"
                            />
                            <img
                              src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
                              alt=""
                              className="v2-pt-chip-cap"
                            />
                          </span>
                          <span className="v2-pt-chip-txt">
                            {isShowingBaby ? '切换最终态' : '切换幼体态'}
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        className={`v2-pt-shortcut-pill${isFollowing ? ' v2-pt-shortcut-pill--on' : ''}`}
                        data-v2-follow-toggle="true"
                        onClick={handleToggleFollow}
                      >
                        <span className="v2-pt-chip-art" aria-hidden="true">
                          <img
                            src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
                            alt=""
                            className="v2-pt-chip-cap"
                          />
                          <img
                            src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
                            alt=""
                            className="v2-pt-chip-mid"
                          />
                          <img
                            src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
                            alt=""
                            className="v2-pt-chip-cap"
                          />
                        </span>
                        <span className="v2-pt-chip-txt">
                          {isFollowing ? '已跟随' : '跟随'}
                        </span>
                      </button>

                      <button
                        type="button"
                        className={`v2-pt-shortcut-pill v2-pt-chip--sky${heroZoomed ? ' v2-pt-shortcut-pill--on' : ''}`}
                        data-v2-zoom-toggle="true"
                        onClick={() => {
                          audio.playSfx('click');
                          setHeroZoomed((v) => !v);
                        }}
                      >
                        <span className="v2-pt-chip-art" aria-hidden="true">
                          <img
                            src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
                            alt=""
                            className="v2-pt-chip-cap"
                          />
                          <img
                            src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
                            alt=""
                            className="v2-pt-chip-mid"
                          />
                          <img
                            src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
                            alt=""
                            className="v2-pt-chip-cap"
                          />
                        </span>
                        <span className="v2-pt-chip-txt">
                          {heroZoomed ? '还原' : '放大'}
                        </span>
                      </button>
                    </div>

                    {/* Living Animated Hero Pedestal + 5 Gold/Rainbow Crowns */}
                    <div className="v2-pt-hero-stage">
                      <div className="v2-pt-hero-halo" aria-hidden="true" />
                      <img
                        src={assetUrl(resolveV2PedestalPath(sp.types[0]))}
                        alt=""
                        className="v2-pt-hero-pedestal"
                        aria-hidden="true"
                      />
                      <div
                        className={`v2-pt-hero-zoom-wrap${heroZoomed ? ' v2-pt-hero-zoom-wrap--zoomed' : ''}`}
                      >
                        <div className="v2-pt-hero-breathe">
                          <OpticalSprite
                            canonicalPath={getSpriteAssetPath(dispId, shiny)}
                            speciesId={dispId}
                            isShiny={shiny}
                            alt={petName}
                            targetHeight={172}
                            maxCanvasHeight={196}
                            className="v2-pt-hero-sprite"
                          />
                        </div>
                      </div>
                      <PetCrownRow grade={selected.crownGrade} shiny={shiny} />
                      {feedbackPop && (
                        <div key={feedbackPop.seq} className="v2-pt-feedback-pop">
                          {feedbackPop.text}
                        </div>
                      )}
                    </div>

                    {/* Bottom Hero Metadata: Name, Shiny, Orbs, CP, EXP, Evolve */}
                    <div className="v2-pt-stage-footer">
                      <div className="v2-pt-hero-title-row">
                        <div className="v2-pt-hero-name-group">
                          <span className="v2-pt-hero-name">{petName}</span>
                          {shiny && <span className="v2-pt-shiny-tag">异色</span>}
                          <div className="v2-pt-hero-types">
                            {sp.types.map((t) => (
                              <ElementOrbBadge key={t} element={t} size={26} />
                            ))}
                          </div>
                        </div>
                        <button
                          ref={cpBtnRef}
                          type="button"
                          className={`v2-pt-cp-badge v2-pt-cp-badge--btn${cpInfoOpen ? ' v2-pt-cp-badge--open' : ''}`}
                          aria-label="查看单宠战力构成说明"
                          aria-expanded={cpInfoOpen}
                          aria-controls="v2-pt-cp-breakdown-pop"
                          data-v2-cp-info-toggle="true"
                          onPointerEnter={(e) => {
                            if (e.pointerType === 'mouse') setHoverCpInfo(true);
                          }}
                          onPointerLeave={(e) => {
                            if (e.pointerType === 'mouse') setHoverCpInfo(false);
                          }}
                          onClick={() => {
                            audio.playSfx('click');
                            setShowSixStar(false);
                            setHoverCpInfo(false);
                            setShowCpInfo((v) => !v);
                          }}
                        >
                          <span className="v2-pt-cp-lbl">战力</span>
                          <strong className="v2-pt-cp-val">{cp}</strong>
                          <span className="v2-pt-cp-q" aria-hidden="true">
                            <HelpCircle size={13} strokeWidth={2.5} />
                          </span>
                        </button>
                      </div>

                      <div className="v2-pt-exp-row">
                        <div className="v2-pt-exp-meta">
                          <span className="v2-pt-exp-lbl">Lv.{selected.level}</span>
                          <span className="v2-pt-exp-num">
                            {selected.level >= MAX_LEVEL
                              ? '已满级'
                              : `经验 ${selected.exp}/${expCap}`}
                          </span>
                        </div>
                        <div className="v2-pt-exp-track">
                          <div className="v2-pt-exp-fill" style={{ width: `${expPct}%` }} />
                        </div>
                      </div>

                      <div className="v2-pt-evolve-wrap">
                        {canEvolve && (
                          <ActionPlateButton
                            tone="gold"
                            size="sm"
                            label={`立即进化 · ${getSpecies(sp.evolvesTo!).name}`}
                            onClick={handleEvolve}
                          />
                        )}
                        {!canEvolve && canMegaEvolve && sp.megaTo && onRequestMegaEvo && (
                          <ActionPlateButton
                            tone="gold"
                            size="sm"
                            label={`超进化觉醒 · ${getSpecies(sp.megaTo).name}`}
                            dataAttrs={{ 'data-v2-mega-evo-btn': 'true' }}
                            onClick={() => onRequestMegaEvo(selected)}
                          />
                        )}
                        <ActionPlateButton
                          tone="sapphire"
                          size="sm"
                          label={storeCheck.ok ? '放入仓库' : '需留 1 只出战'}
                          disabled={!storeCheck.ok}
                          dataAttrs={{ 'data-v2-party-deposit': 'true' }}
                          onClick={handleQuickDeposit}
                        />
                      </div>
                      {!storeCheck.ok && (
                        <div className="v2-pt-deposit-hint" role="status">
                          {storeCheck.reason}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right Column: 4 Clean, Filled, Zero-Void Tab Views */}
                  <div className="v2-pt-detail-body" style={getSunnyTile9SliceStyle(15, 10)}>
                    {/* Single-Pet Combat Power Breakdown Folio (Feedback #114) */}
                    {cpInfoOpen && (
                      <div
                        ref={cpPopRef}
                        id="v2-pt-cp-breakdown-pop"
                        role="region"
                        aria-label="单宠战力构成说明"
                        data-v2-cp-breakdown="true"
                        className="v2-pt-cp-pop"
                        style={getSunnyTile9SliceStyle(14, 10)}
                      >
                        <div className="v2-pt-cp-pop-head">
                          <div className="v2-pt-cp-pop-title">
                            <strong>战力构成</strong>
                            <span className="v2-pt-cp-pop-total">{cpBreakdown.totalCp}</span>
                          </div>
                          {showCpInfo && (
                            <button
                              type="button"
                              className="v2-pt-chip"
                              data-v2-cp-info-close="true"
                              onClick={() => {
                                audio.playSfx('click');
                                setShowCpInfo(false);
                                setHoverCpInfo(false);
                              }}
                            >
                              <span className="v2-pt-chip-art" aria-hidden="true">
                                <img
                                  src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
                                  alt=""
                                  className="v2-pt-chip-cap"
                                />
                                <img
                                  src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
                                  alt=""
                                  className="v2-pt-chip-mid"
                                />
                                <img
                                  src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
                                  alt=""
                                  className="v2-pt-chip-cap"
                                />
                              </span>
                              <span className="v2-pt-chip-txt">关闭</span>
                            </button>
                          )}
                        </div>

                        <div className="v2-pt-cp-pop-list">
                          <div className="v2-pt-cp-row">
                            <div className="v2-pt-cp-row-main">
                              <span className="v2-pt-cp-row-lbl">基础能力</span>
                              <span className="v2-pt-cp-row-sub">
                                Lv.{selected.level} · 个体 {ivSum}/186 · {selected.nature} · 护符{' '}
                                {cpBreakdown.equippedCharmCount}/6
                                {cpBreakdown.charmDeltaCp > 0
                                  ? `（含护符 +${cpBreakdown.charmDeltaCp}）`
                                  : ''}
                              </span>
                            </div>
                            <strong className="v2-pt-cp-row-val">{cpBreakdown.baseAbilityCp}</strong>
                          </div>

                          <div className="v2-pt-cp-row">
                            <div className="v2-pt-cp-row-main">
                              <span className="v2-pt-cp-row-lbl">努力值特训</span>
                              <span className="v2-pt-cp-row-sub">
                                已分配 {totalEv}/{MAX_EV_TOTAL} · 每点努力值提升 1 点战力
                              </span>
                            </div>
                            <strong className="v2-pt-cp-row-val">+{cpBreakdown.evCp}</strong>
                          </div>

                          <div className="v2-pt-cp-row v2-pt-cp-row--accent">
                            <div className="v2-pt-cp-row-main">
                              <span className="v2-pt-cp-row-lbl">皇冠与异色</span>
                              <span className="v2-pt-cp-row-sub">
                                {cpBreakdown.crownGrade}品皇冠 +{cpBreakdown.crownCp}
                                {cpBreakdown.isShiny
                                  ? ` · 异色觉醒 +${cpBreakdown.shinyCp}`
                                  : ' · 异色觉醒额外 +65'}
                              </span>
                            </div>
                            <strong className="v2-pt-cp-row-val">
                              +{cpBreakdown.crownAndShinyCp}
                            </strong>
                          </div>

                          <div
                            className={`v2-pt-cp-row${cpBreakdown.costumeDeltaCp > 0 ? ' v2-pt-cp-row--costume' : ''}`}
                          >
                            <div className="v2-pt-cp-row-main">
                              <span className="v2-pt-cp-row-lbl">穿着时装（仅冒险）</span>
                              <span className="v2-pt-cp-row-sub">
                                {cpBreakdown.costumeName
                                  ? cpBreakdown.costumeBonusLabel?.trim()
                                    ? `${cpBreakdown.costumeName}（${cpBreakdown.costumeBonusLabel.trim()}）`
                                    : cpBreakdown.costumeName
                                  : '当前未穿戴属性时装'}
                              </span>
                            </div>
                            <strong className="v2-pt-cp-row-val">
                              +{cpBreakdown.costumeDeltaCp}
                            </strong>
                          </div>
                        </div>

                        <div className="v2-pt-cp-pop-note">
                          <span
                            className={`v2-pt-cp-gender-tag${cpBreakdown.isMale ? ' v2-pt-cp-gender-tag--m' : ' v2-pt-cp-gender-tag--f'}`}
                          >
                            {cpBreakdown.isMale ? '♂ 雄性' : '♀ 雌性'}
                          </span>
                          <p className="v2-pt-cp-note-txt">
                            {cpBreakdown.isMale
                              ? `雄性除速度外 5 项能力各 +1，已计入基础能力（约 +${cpBreakdown.genderDeltaCp} 战力）。`
                              : '雄性除速度外 5 项能力各 +1，同种精灵因性别不同也会有小幅战力差。'}
                          </p>
                        </div>
                      </div>
                    )}

                    {/* 2014 Six-Star Rating Checklist Overlay (click or hover stars) */}
                    {sixStarOpen && (
                      <div className="v2-pt-sixstar-pop" style={getSunnyTile9SliceStyle(14, 10)}>
                        <div className="v2-pt-sixstar-head">
                          <strong>六星养成评定（{sixStar.achieved}/6）</strong>
                          {showSixStar && (
                            <button
                              type="button"
                              className="v2-pt-chip"
                              onClick={() => setShowSixStar(false)}
                            >
                              <span className="v2-pt-chip-art" aria-hidden="true">
                                <img
                                  src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
                                  alt=""
                                  className="v2-pt-chip-cap"
                                />
                                <img
                                  src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
                                  alt=""
                                  className="v2-pt-chip-mid"
                                />
                                <img
                                  src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
                                  alt=""
                                  className="v2-pt-chip-cap"
                                />
                              </span>
                              <span className="v2-pt-chip-txt">关闭</span>
                            </button>
                          )}
                        </div>
                        <div className="v2-pt-sixstar-list">
                          {sixStar.items.map((row) => (
                            <div
                              key={row.key}
                              className={`v2-pt-sixstar-row${row.met ? ' v2-pt-sixstar-row--met' : ''}`}
                            >
                              <span className="v2-pt-sixstar-left">
                                <img
                                  src={assetUrl('./assets/v2/battle/hud_star_gold.png')}
                                  alt=""
                                  className={`v2-pt-sixstar-ic${row.met ? '' : ' v2-pt-sixstar-ic--off'}`}
                                />
                                <span className="v2-pt-sixstar-lbl">{row.label}</span>
                              </span>
                              <span className="v2-pt-sixstar-det">{row.detail}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* TAB 1: INFO (`精灵资料`) */}
                    {tab === 'info' && (
                      <div
                        className={`v2-pt-info-pane${route19PartyGuide ? ' v2-pt-info-pane--route19' : ''}`}
                      >
                        <div className="v2-pt-info-ribbons">
                          <SculptedRibbon label="编号">
                            <span className="v2-pt-ribbon-val">
                              No.{String(sp.dexId).padStart(3, '0')} · {sp.starTier.label} · {sp.types.join('/')}系
                            </span>
                          </SculptedRibbon>

                          <SculptedRibbon label="体型">
                            <span className="v2-pt-ribbon-val">
                              {sp.heightM}m / {sp.weightKg}kg · {selected.crownGrade}品皇冠 · 天赋 {ivSum}/186
                            </span>
                          </SculptedRibbon>

                          <SculptedRibbon label="性格">
                            <span className="v2-pt-nature-inline-wrap">
                              <span className="v2-pt-nature-sky-pill">
                                <img
                                  src={assetUrl('./assets/v2/story/story_nameplate_sky.png')}
                                  alt=""
                                  className="v2-pt-nature-sky-bg"
                                  aria-hidden="true"
                                />
                                <span className="v2-pt-nature-sky-txt">{selected.nature}</span>
                              </span>
                              <span className="v2-pt-nature-meta">
                                {formatNatureDelta(selected.nature)} · 推荐{sp.recommendedNature}
                              </span>
                            </span>
                          </SculptedRibbon>

                          <SculptedRibbon label="进化">
                            <span className="v2-pt-ribbon-val">
                              {sp.evolvesTo
                                ? `Lv.${sp.evolveLevel ?? '?'} → ${getSpecies(sp.evolvesTo).name}`
                                : sp.megaTo
                                  ? `超进化 → ${getSpecies(sp.megaTo).name}`
                                  : route19Base
                                    ? `觉醒超进化 → ${route19Base.megaName}`
                                    : route19Mega
                                      ? '已觉醒形态'
                                      : '已达最终形态'}
                              {' · '}相遇 {selected.caughtMap ?? '源深镇'}
                            </span>
                          </SculptedRibbon>
                        </div>

                        {/* 6-Star Achievement Progress Strip */}
                        <div className="v2-pt-sixbar-card" style={getSunnyTile9SliceStyle(11, 7)}>
                          <div className="v2-pt-sixbar-head">
                            <span className="v2-pt-sixbar-title">
                              六星达成进度 <strong>{sixStar.achieved} / 6</strong>
                            </span>
                            <button
                              type="button"
                              className="v2-pt-chip v2-pt-chip--sky"
                              onClick={() => {
                                audio.playSfx('click');
                                setShowSixStar(true);
                              }}
                            >
                              <span className="v2-pt-chip-art" aria-hidden="true">
                                <img
                                  src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
                                  alt=""
                                  className="v2-pt-chip-cap"
                                />
                                <img
                                  src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
                                  alt=""
                                  className="v2-pt-chip-mid"
                                />
                                <img
                                  src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
                                  alt=""
                                  className="v2-pt-chip-cap"
                                />
                              </span>
                              <span className="v2-pt-chip-txt">查看条件</span>
                            </button>
                          </div>
                          <div className="v2-pt-sixbar-track">
                            <div
                              className="v2-pt-sixbar-fill"
                              style={{ width: `${Math.round((sixStar.achieved / 6) * 100)}%` }}
                            />
                          </div>
                          <div className="v2-pt-sixbar-chips">
                            {sixStar.items.map((item) => (
                              <span
                                key={item.key}
                                className={`v2-pt-sixbar-chip${item.met ? ' v2-pt-sixbar-chip--met' : ''}`}
                              >
                                {item.label}
                              </span>
                            ))}
                          </div>
                        </div>

                        {/* Bio & Obtain Card filling bottom cleanly */}
                        <div
                          className="v2-pt-bio-card"
                          style={getSunnyTile9SliceStyle(
                            route19PartyGuide ? 10 : 12,
                            route19PartyGuide ? 6 : 8,
                          )}
                        >
                          <div className="v2-pt-bio-meta">
                            <span>相遇日期：{formatV2CaughtDate(selected.caughtDate)}</span>
                            {onOpenCharmBoard ? (
                              <V2GameButton
                                key={selected.uid}
                                tone="wood"
                                className="v2-pt-charm-link"
                                hidden={cpInfoOpen || sixStarOpen}
                                aria-label="打开护符盘"
                                aria-describedby={charmHintId}
                                {...charmHandlers}
                                onClick={(event) => {
                                  if (!acceptCharmClick(event)) return;
                                  audio.playSfx('click');
                                  onOpenCharmBoard(selected.uid);
                                }}
                              >
                                <span id={charmHintId} className="v2-pt-charm-label">
                                  <span className="v2-pt-charm-owner">
                                    <img src={assetUrl(getSpriteAssetPath(dispId, shiny))} alt="" draggable={false}
                                      style={{ filter: getSpriteShinyFilter(dispId, shiny) }} />
                                    <span>{petName}</span>
                                  </span>
                                  打开六芒星护符盘 {equippedCharms}/6
                                </span>
                                <span aria-hidden="true"> ›</span>
                              </V2GameButton>
                            ) : (
                              <span>护符：{equippedCharms}/6</span>
                            )}
                          </div>
                          <p className="v2-pt-bio-text">{sp.bio}</p>
                          {!hideBareRoute19Obtain && (
                            <div className="v2-pt-bio-obtain">
                              <strong>获取途径：</strong>
                              <span>{sp.obtainTip}</span>
                            </div>
                          )}
                          {route19PartyGuide && (
                            <div
                              className={`v2-pt-route19-strip v2-pt-route19-strip--${route19PartyGuide.tone}`}
                              data-v2-party-route19-guide={route19PartyGuide.tone}
                            >
                              <span className="v2-pt-route19-pill">{route19PartyGuide.badgeLabel}</span>
                              <span className="v2-pt-route19-txt">{route19PartyGuide.text}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* TAB 2: STATS (`精灵能力`) */}
                    {tab === 'stats' && (
                      <div className="v2-pt-stats-pane">
                        <div className="v2-pt-radar-box">
                          <SunnyStatRadarChart
                            stats={stats}
                            ratios={sp.radarRatios}
                            evs={selected.evs}
                          />
                        </div>

                        <div className="v2-pt-ev-section">
                          <div className="v2-pt-ev-head">
                            <span className="v2-pt-ev-title">
                              能力与努力值（总 EV {totalEv}/{MAX_EV_TOTAL}）
                            </span>
                            {onOpenEvAllocator && (
                              <button
                                type="button"
                                className="v2-pt-chip v2-pt-chip--sky"
                                onClick={() => {
                                  audio.playSfx('click');
                                  onOpenEvAllocator(selected.uid);
                                }}
                              >
                                <span className="v2-pt-chip-art" aria-hidden="true">
                                  <img
                                    src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
                                    alt=""
                                    className="v2-pt-chip-cap"
                                  />
                                  <img
                                    src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
                                    alt=""
                                    className="v2-pt-chip-mid"
                                  />
                                  <img
                                    src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
                                    alt=""
                                    className="v2-pt-chip-cap"
                                  />
                                </span>
                                <span className="v2-pt-chip-txt">分配努力值</span>
                              </button>
                            )}
                          </div>
                          <div className="v2-pt-ev-grid">
                            {V2_STAT_META.map((sm) => {
                              const evVal = selected.evs[sm.key];
                              const ivVal = selected.ivs[sm.key];
                              const pct = Math.min(100, Math.round((evVal / MAX_EV_SINGLE) * 100));
                              return (
                                <div key={sm.key} className="v2-pt-ev-row">
                                  <div className="v2-pt-ev-meta">
                                    <span className="v2-pt-ev-lbl">
                                      {STAT_AXIS_LABEL[sm.key]}{' '}
                                      <strong className="v2-pt-ev-stat">{stats[sm.key]}</strong>
                                    </span>
                                    <span className="v2-pt-ev-num">
                                      <em className={ivVal >= MAX_IV ? 'v2-pt-iv-max' : 'v2-pt-iv-std'}>
                                        IV {ivVal}
                                      </em>
                                      {' · '}EV {evVal}
                                    </span>
                                  </div>
                                  <div className="v2-pt-ev-track">
                                    <div className="v2-pt-ev-fill" style={{ width: `${pct}%` }} />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* TAB 3: SKILLS (`精灵技能` — 1-STEP KID-PROOF DIRECT SWAP!) */}
                    {tab === 'skills' && (
                      <div className="v2-pt-skills-pane">
                        <div className="v2-pt-skills-stack">
                          {[0, 1, 2, 3].map((slotIdx) => {
                            const sid = selected.skillIds[slotIdx];
                            const isSelectedSkill = slotIdx === safeSelectedSkillSlot;
                            if (!sid) {
                              return (
                                <button
                                  key={`empty-sk-${slotIdx}`}
                                  type="button"
                                  data-v2-party-skill-slot={slotIdx}
                                  className={`v2-pt-empty-slot${isSelectedSkill ? ' v2-pt-empty-slot--active' : ''}`}
                                  style={getSunnyTile9SliceStyle(11, 7)}
                                  onClick={() => {
                                    audio.playSfx('click');
                                    setSelectedSkillSlot(slotIdx);
                                  }}
                                >
                                  <span>空招式槽 {slotIdx + 1}</span>
                                </button>
                              );
                            }
                            const sk = getSkill(sid);
                            const ppLeft = selected.skillPps[sid] ?? sk.pp;
                            const fam = resolveV2SkillPlateFamily(sk.type);
                            const shortEl = sk.type.length <= 1 ? sk.type : sk.type.slice(0, 1);

                            return (
                              <button
                                key={`${sid}-${slotIdx}`}
                                type="button"
                                data-v2-party-skill-slot={slotIdx}
                                className={`v2-pt-skplate v2-pt-skplate--list${isSelectedSkill ? ' v2-pt-skplate--selected' : ' v2-pt-skplate--idle'}${fam === 'gold' ? ' v2-pt-skplate--gold' : ''}`}
                                onMouseEnter={() => setHoverSkillId(sid)}
                                onMouseLeave={() => setHoverSkillId(null)}
                                onClick={() => {
                                  audio.playSfx('click');
                                  setSelectedSkillSlot(slotIdx);
                                }}
                              >
                                <img
                                  src={assetUrl(`./assets/v2/battle/skill_plate_${fam}.png`)}
                                  alt=""
                                  className="v2-pt-skplate-img"
                                  aria-hidden="true"
                                />
                                <span className="v2-pt-skplate-orb">
                                  <span className="v2-pt-skplate-el">{shortEl}</span>
                                  <span className="v2-pt-skplate-cat">{sk.category}</span>
                                </span>
                                <span className="v2-pt-skplate-info">
                                  <span className="v2-pt-skplate-name">{sk.name}</span>
                                  <span className="v2-pt-skplate-row">
                                    <span className="v2-pt-skplate-k">威力</span>
                                    <span className="v2-pt-skplate-v">
                                      {sk.power > 0 ? sk.power : '—'}
                                    </span>
                                  </span>
                                  <span className="v2-pt-skplate-row">
                                    <span className="v2-pt-skplate-k">PP</span>
                                    <span className="v2-pt-skplate-v">
                                      {ppLeft}/{sk.pp}
                                    </span>
                                  </span>
                                </span>
                                {isSelectedSkill && (
                                  <span className="v2-pt-skplate-selbadge">
                                    <img
                                      src={assetUrl('./assets/v2/onboarding/sunny_name_ribbon.png')}
                                      alt=""
                                      className="v2-pt-skplate-eqstamp-bg"
                                      aria-hidden="true"
                                    />
                                    <span className="v2-pt-skplate-eqstamp-txt">替换位</span>
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>

                        {/* Concise 1-Line Move Power / PP / Type-Matchup Strip */}
                        {inspectedSkill && (
                          <div className="v2-pt-skill-strip">
                            <div className="v2-pt-skill-strip-main">
                              <ElementOrbBadge element={inspectedSkill.type} size={20} />
                              <strong className="v2-pt-skill-strip-nm">{inspectedSkill.name}</strong>
                              {Boolean(inspectedSkill.priority && inspectedSkill.priority !== 0) && (
                                <span className="v2-pt-skill-detail-prio">
                                  {inspectedSkill.priority! > 0
                                    ? `先制+${inspectedSkill.priority}`
                                    : `后制${inspectedSkill.priority}`}
                                </span>
                              )}
                              <span className="v2-pt-skill-strip-kv">
                                {inspectedSkill.category} · 威{inspectedSkill.power > 0 ? inspectedSkill.power : '变化'} · 命
                                {inspectedSkill.accuracy === 0 || inspectedSkill.accuracy >= 999
                                  ? '必中'
                                  : `${inspectedSkill.accuracy}%`}{' '}
                                · PP {selected.skillPps[inspectedSkill.id] ?? inspectedSkill.pp}/{inspectedSkill.pp}
                              </span>
                            </div>
                            <p className="v2-pt-skill-strip-desc">{inspectedSkill.description}</p>
                            {inspectedMatchups && (
                              <div className="v2-pt-skill-strip-sub">
                                <span className="v2-pt-matchup-strong">
                                  克制：
                                  {inspectedMatchups.strongAgainst.length > 0
                                    ? inspectedMatchups.strongAgainst.slice(0, 5).join('·')
                                    : '无'}
                                </span>
                                <span className="v2-pt-matchup-weak">
                                  微弱：
                                  {inspectedMatchups.weakAgainst.length > 0
                                    ? inspectedMatchups.weakAgainst.slice(0, 5).join('·')
                                    : '无'}
                                </span>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Direct Scrollable Learnable Skill Pool (1-Click Add / Replace!) */}
                        <div className="v2-pt-learn-section">
                          <div className="v2-pt-learn-head">
                            <span className="v2-pt-learn-title">
                              可学技能池（点技能直接
                              {selected.skillIds.length < 4
                                ? '装配'
                                : `替换第 ${safeSelectedSkillSlot + 1} 格`}
                              ）
                            </span>
                            <span className="v2-pt-learn-count">{learnableSkillIds.length} 招可用</span>
                          </div>

                          {learnableSkillIds.length > 0 ? (
                            <div className="v2-pt-learn-pool">
                              {learnableSkillIds.map((sid) => {
                                const sk = getSkill(sid);
                                return (
                                  <button
                                    key={sid}
                                    type="button"
                                    data-v2-learn-skill={sid}
                                    className="v2-pt-learn-card"
                                    style={getSunnyTile9SliceStyle(9, 6)}
                                    onMouseEnter={() => setHoverSkillId(sid)}
                                    onMouseLeave={() => setHoverSkillId(null)}
                                    onClick={() => handleDirectSwapSkill(sid)}
                                  >
                                    <ElementOrbBadge element={sk.type} size={24} />
                                    <span className="v2-pt-learn-meta">
                                      <span className="v2-pt-learn-nm">{sk.name}</span>
                                      <span className="v2-pt-learn-stat">
                                        {sk.category} · 威{sk.power > 0 ? sk.power : '—'} · PP{sk.pp}
                                      </span>
                                    </span>
                                    <span className="v2-pt-learn-act">
                                      {selected.skillIds.length < 4 ? '装配' : '替换'}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="v2-pt-learn-empty" style={getSunnyTile9SliceStyle(11, 7)}>
                              <span>当前等级可学技能已全部上阵</span>
                              {nextLearnEntry && (
                                <span className="v2-pt-learn-next">
                                  Lv.{nextLearnEntry.level} 将领悟【{getSkill(nextLearnEntry.skillId).name}】
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* TAB 4: ITEMS (`精灵道具` — ZERO NATIVE `<select>`, ZERO VERTICAL CRUSH!) */}
                    {tab === 'items' && (
                      <div className="v2-pt-items-pane">
                        {/* Filter Pills + Crisp Non-Wrapping Pagination */}
                        <div className="v2-pt-items-head">
                          <div className="v2-pt-items-filters">
                            {ITEM_FILTERS.map((f) => (
                              <button
                                key={f.key}
                                type="button"
                                className={`v2-pt-chip${itemFilter === f.key ? ' v2-pt-chip--active' : ''}`}
                                onClick={() => {
                                  audio.playSfx('click');
                                  setItemFilter(f.key);
                                  setItemPage(1);
                                }}
                              >
                                <span className="v2-pt-chip-art" aria-hidden="true">
                                  <img
                                    src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
                                    alt=""
                                    className="v2-pt-chip-cap"
                                  />
                                  <img
                                    src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
                                    alt=""
                                    className="v2-pt-chip-mid"
                                  />
                                  <img
                                    src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
                                    alt=""
                                    className="v2-pt-chip-cap"
                                  />
                                </span>
                                <span className="v2-pt-chip-txt">{f.label}</span>
                              </button>
                            ))}
                          </div>
                          {itemTotalPages > 1 && (
                            <div className="v2-pt-items-pager">
                              <button
                                type="button"
                                className="v2-pt-pager-btn"
                                disabled={clampedItemPage <= 1}
                                onClick={() => {
                                  audio.playSfx('click');
                                  setItemPage((p) => Math.max(1, p - 1));
                                }}
                              >
                                上一页
                              </button>
                              <span className="v2-pt-pager-num">
                                {clampedItemPage}/{itemTotalPages}
                              </span>
                              <button
                                type="button"
                                className="v2-pt-pager-btn"
                                disabled={clampedItemPage >= itemTotalPages}
                                onClick={() => {
                                  audio.playSfx('click');
                                  setItemPage((p) => Math.min(itemTotalPages, p + 1));
                                }}
                              >
                                下一页
                              </button>
                            </div>
                          )}
                        </div>

                        {/* Clean 3×3 Sunlit Item Grid */}
                        <div className="v2-pt-item-grid">
                          {pageItemSlots.map((it, idx) => {
                            if (!it) {
                              return (
                                <div
                                  key={`empty-item-${idx}`}
                                  className="v2-pt-item-cell v2-pt-item-cell--empty"
                                  style={getSunnyTile9SliceStyle(9, 6)}
                                />
                              );
                            }
                            const owned = save.items[it.id] ?? 0;
                            const isSel = activeItem?.id === it.id;
                            return (
                              <button
                                key={it.id}
                                type="button"
                                data-v2-party-item={it.id}
                                className={`v2-pt-item-cell${isSel ? ' v2-pt-item-cell--sel' : ''}${owned <= 0 ? ' v2-pt-item-cell--zero' : ''}`}
                                style={getSunnyTile9SliceStyle(9, 6)}
                                onClick={() => {
                                  audio.playSfx('click');
                                  setSelectedItemId(it.id);
                                  setItemQty(1);
                                  setQtyText('1');
                                }}
                              >
                                <span className="v2-pt-item-qty">×{owned}</span>
                                {it.iconPath && (
                                  <img
                                    src={assetUrl(it.iconPath)}
                                    alt={it.name}
                                    className="v2-pt-item-img"
                                  />
                                )}
                                <span className="v2-pt-item-nm">{it.name}</span>
                              </button>
                            );
                          })}
                        </div>

                        {/* Wide Bottom Action Bar (Editable Number Input + Painted Nature Pills) */}
                        {activeItem && (
                          <div className="v2-pt-item-action" style={getSunnyTile9SliceStyle(11, 7)}>
                            {/* Horizontal Item Header Row */}
                            <div className="v2-pt-item-action-head">
                              <strong className="v2-pt-item-action-name">{activeItem.name}</strong>
                              <span className="v2-pt-item-action-eff">
                                {activeItem.shortEffect || activeItem.description}
                              </span>
                              <span className="v2-pt-item-action-owned">
                                持有 ×{activeItemOwned}
                              </span>
                            </div>

                            {/* Optional EV Stat Sub-Picker */}
                            {activeItem.evBoost && (
                              <div className="v2-pt-sub-picker" role="group" aria-label="选择努力值属性">
                                {V2_STAT_META.map((sm) => (
                                  <button
                                    key={sm.key}
                                    type="button"
                                    className={`v2-pt-chip v2-pt-chip--compact${evStat === sm.key ? ' v2-pt-chip--active' : ''}`}
                                    onClick={() => {
                                      audio.playSfx('click');
                                      setEvStat(sm.key);
                                      commitQty(1);
                                    }}
                                  >
                                    <span className="v2-pt-chip-art" aria-hidden="true">
                                      <img
                                        src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
                                        alt=""
                                        className="v2-pt-chip-cap"
                                      />
                                      <img
                                        src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
                                        alt=""
                                        className="v2-pt-chip-mid"
                                      />
                                      <img
                                        src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
                                        alt=""
                                        className="v2-pt-chip-cap"
                                      />
                                    </span>
                                    <span className="v2-pt-chip-txt">{STAT_AXIS_LABEL[sm.key]}</span>
                                  </button>
                                ))}
                              </div>
                            )}

                            {/* Painted Preset Nature Pills (ZERO native `<select>`!) */}
                            {isNatureItem && (
                              <div className="v2-pt-nature-picker-wrap">
                                <div className="v2-pt-nature-picker-hint">
                                  目标性格：<strong>{effectiveTargetNature}</strong>（
                                  {formatNatureDelta(effectiveTargetNature)}）
                                </div>
                                <div className="v2-pt-nature-grid" role="group" aria-label="选择目标性格">
                                  {naturePresets.map((n) => (
                                    <button
                                      key={n}
                                      type="button"
                                      data-v2-nature-pill={n}
                                      className={`v2-pt-chip v2-pt-chip--nature${effectiveTargetNature === n ? ' v2-pt-chip--active' : ''}`}
                                      onClick={() => {
                                        audio.playSfx('click');
                                        setTargetNature(n);
                                      }}
                                    >
                                      <span className="v2-pt-chip-art" aria-hidden="true">
                                        <img
                                          src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
                                          alt=""
                                          className="v2-pt-chip-cap"
                                        />
                                        <img
                                          src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
                                          alt=""
                                          className="v2-pt-chip-mid"
                                        />
                                        <img
                                          src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
                                          alt=""
                                          className="v2-pt-chip-cap"
                                        />
                                      </span>
                                      <span className="v2-pt-chip-txt">{n}</span>
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* Wide Bottom Row: Quantity Controls (- / input / + / 最大) + Use CTA */}
                            <div className="v2-pt-item-action-bar">
                              {isBatchableItem && activeItemOwned > 0 && activeItemCheck.ok ? (
                                <div className="v2-pt-qty-controls">
                                  <button
                                    type="button"
                                    className="v2-pt-qty-btn"
                                    aria-label="减少使用数量"
                                    disabled={clampedQty <= 1}
                                    onClick={() => commitQty(clampedQty - 1)}
                                  >
                                    −
                                  </button>
                                  <input
                                    type="number"
                                    min={1}
                                    max={Math.max(1, activeItemMaxQty)}
                                    value={qtyText}
                                    aria-label="道具使用数量"
                                    data-v2-party-qty-input="true"
                                    className="v2-pt-qty-input"
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      setQtyText(raw);
                                      const parsed = parseInt(raw, 10);
                                      if (!Number.isNaN(parsed) && parsed >= 1) {
                                        setItemQty(Math.min(Math.max(1, activeItemMaxQty), parsed));
                                      }
                                    }}
                                    onBlur={() => commitQty(parseInt(qtyText, 10) || 1)}
                                  />
                                  <button
                                    type="button"
                                    className="v2-pt-qty-btn"
                                    aria-label="增加使用数量"
                                    disabled={clampedQty >= activeItemMaxQty}
                                    onClick={() => commitQty(clampedQty + 1)}
                                  >
                                    +
                                  </button>
                                  <button
                                    type="button"
                                    className="v2-pt-chip v2-pt-chip--max"
                                    data-v2-party-qty-max="true"
                                    disabled={activeItemMaxQty <= 1 || clampedQty >= activeItemMaxQty}
                                    onClick={() => {
                                      audio.playSfx('click');
                                      commitQty(activeItemMaxQty);
                                    }}
                                  >
                                    <span className="v2-pt-chip-art" aria-hidden="true">
                                      <img
                                        src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
                                        alt=""
                                        className="v2-pt-chip-cap"
                                      />
                                      <img
                                        src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
                                        alt=""
                                        className="v2-pt-chip-mid"
                                      />
                                      <img
                                        src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
                                        alt=""
                                        className="v2-pt-chip-cap"
                                      />
                                    </span>
                                    <span className="v2-pt-chip-txt">最大</span>
                                  </button>
                                </div>
                              ) : (
                                <span className="v2-pt-item-reason">
                                  {activeItemOwned <= 0
                                    ? '可前往道具商店补充'
                                    : !activeItemCheck.ok
                                      ? activeItemCheck.reason ?? '当前不可使用'
                                      : '单次生效道具'}
                                </span>
                              )}

                              <ActionPlateButton
                                tone="gold"
                                size="sm"
                                label={activeItemOwned > 0 ? '使用道具' : '数量不足'}
                                disabled={activeItemOwned <= 0 || !activeItemCheck.ok}
                                dataAttrs={{ 'data-v2-party-use-item': 'true' }}
                                onClick={handleUseSelectedItem}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* 4 Big Classic Bottom Tabs (`精灵资料 / 精灵能力 / 精灵技能 / 精灵道具`) */}
                <div className="v2-pt-tabs-bar" role="tablist" aria-label="精灵详情页签">
                  {PARTY_TABS.map((t) => {
                    const active = tab === t.key;
                    return (
                      <button
                        key={t.key}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-v2-party-tab-btn={t.key}
                        className={`v2-pt-tab-btn${active ? ' v2-pt-tab-btn--active' : ''}`}
                        onClick={() => {
                          audio.playSfx('click');
                          setTab(t.key);
                          setShowSixStar(false);
                          setShowCpInfo(false);
                          setHoverCpInfo(false);
                        }}
                      >
                        <span className="v2-pt-chip-art" aria-hidden="true">
                          <img
                            src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
                            alt=""
                            className="v2-pt-chip-cap"
                          />
                          <img
                            src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
                            alt=""
                            className="v2-pt-chip-mid"
                          />
                          <img
                            src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
                            alt=""
                            className="v2-pt-chip-cap"
                          />
                        </span>
                        <span className="v2-pt-tab-txt">{t.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {showAwaken && (
        <SkillAwakenV2
          sprite={selected}
          initialSlot={selectedSkillSlot}
          onToast={onToast}
          onClose={() => setAwakenUid(null)}
          onApplySkills={(ids, pps) => onUpdateSave((prev) => {
            const pet = prev.party.find(p => p.uid === awakenUid);
            if (!pet || ids.length < 1 || ids.length > 4 || new Set(ids).size !== ids.length) return prev;
            const learned = new Set([...pet.learnedSkillIds, ...pet.skillIds]);
            const available = new Set([...learned, ...getUnlockedSkillsAtLevel(pet.speciesId, pet.level)]);
            if (ids.some(id => !available.has(id) || getSkill(id).id !== id)) return prev;
            const skillPps = { ...pet.skillPps };
            for (const id of ids) {
              learned.add(id);
              // A stale modal must never restore PP consumed since it opened.
              skillPps[id] ??= Math.min(pps[id] ?? getSkill(id).pp, getSkill(id).pp);
            }
            const updated = { ...pet, skillIds: [...ids], learnedSkillIds: [...learned], skillPps };
            return { ...prev, party: prev.party.map(p => p === pet ? updated : p) };
          })}
        />
      )}

      {/* Sub-Overlay: Sprite Storage Vault (`SpriteStorageV2`) */}
      {showStorage && (
        <SpriteStorageV2
          save={save}
          onUpdateSave={onUpdateSave}
          onToast={onToast}
          onClose={() => setShowStorage(false)}
        />
      )}
    </>
  );
};
