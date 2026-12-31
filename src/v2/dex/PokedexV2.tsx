/**
 * Clean-Room V2 Sunlit Single-Screen Pokedex (`PokedexV2`).
 *
 * Faithful sunny shonen re-creation of 2014 `xiaowu_小屋图鉴攻略_2_182913.jpg`
 * governed by `docs/v2-art-bible.md`:
 * - Single-screen 3-column showcase (NO cluttered 4-tab mega-header):
 *   - Top compact counter strip: `已收录 X / Y 可玩`, `原版档案 N`,
 *     deduplicated `五品异色 S 种`, plus two auxiliary
 *     popover triggers (`属性克制速查` & `收集奖励`).
 *   - Left (~29%): Compact meta strip (`No.XXX`, element orbs, weight/height) +
 *     BIG luminous 6-axis SVG hexagon radar (`HP / 攻击 / 防御 / 特攻 / 特防 / 速度`).
 *   - Center (~38%): Clean form toggle (`普通形态 | 异色形态` + `受击态` when
 *     available), bold name + clickable evolution chain chips, huge breathing
 *     sprite on painted elemental pedestal + tilted `尚未捕获` comic stamp when
 *     unowned, and bottom star tier medallion (`黄金 / 白银 / 青铜`).
 *   - Right (~33%): 3 sunlit painted sections (`精灵简介`, `获得途径`, `特色技能`
 *     with 2 big hand-painted elemental `skill_plate_*.png` cards or classic
 *     archive note for archive-only entries).
 *   - Bottom: Horizontal 9-portrait carousel (`◀` / `▶` + keyboard ArrowLeft/Right)
 *     and single clean filter strip (`全部 / 未拥有 / 黄金级别 / 白银级别 / 青铜级别 /
 *     按系别筛选` 17-type popover + search input).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ElementType, SkillDef, SpeciesDef, StatKey, Stats } from '../../data/types.ts';
import { EVENT_LIMITED_SPECIES_IDS } from '../../data/eventSpecies.ts';
import { FULL_DEX_ARCHIVE, FULL_DEX_TOTAL } from '../../data/fullDexArchive.ts';
import { getSkill, getSkillsByType } from '../../data/skills.ts';
import {
  PLAYABLE_SPECIES as ALL_SPECIES,
  getHurtSpriteAssetPath,
  getSpriteAssetPath,
  getSpriteShinyFilter,
  hasHurtSpriteAsset,
  SPECIES,
} from '../../data/sprites.ts';
import { V3_BONUS_SHINY_PATCH } from '../../data/spritesV3Imported.ts';
import { ALL_TYPES, getTypeEffectiveness, TYPE_META } from '../../data/typeChart.ts';
import { COMBO_BONUSES, ITEMS } from '../../data/world.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import {
  ActionPlateButton,
  ElementOrbBadge,
  getSunnyTile9SliceStyle,
} from '../postbattle/OpticalSprite.tsx';
import {
  cloneV2Save,
  resolveV2PedestalPath,
  resolveV2SkillPlateFamily,
  type V2SaveState,
} from '../runtime/v2SaveKernel.ts';
import {
  buildDexCollectionSets,
  computeDexDisplaySummary,
  filterDexEntries,
  filterVisibleDexEntries,
  getHeldLocation,
  getMissingShinyHoldCopy,
  getMissingShinyHoldState,
  isHiddenLimitedSpecies,
  type DexOwnershipFilter,
  type DexScopeMode,
  type DexTierFilter,
} from './pokedexFilters.ts';
import {
  buildSpeciesEvoChain,
  formatRoute19PokedexGuide,
} from '../../engine/route19Awakening.ts';
import './PokedexV2.css';

export type PokedexV2Tab = 'wiki' | 'archive' | 'helper' | 'milestones' | 'combos';

export interface V2DexMilestone {
  count: number;
  title: string;
  pearls: number;
  items: ReadonlyArray<{ itemId: string; count: number }>;
  summary: string;
}

export const V2_POKEDEX_MILESTONES: readonly V2DexMilestone[] = [
  {
    count: 3,
    title: '初识趣丸岛',
    pearls: 2500,
    items: [{ itemId: 'ball_great', count: 5 }],
    summary: '2,500 珍珠 + 高级精灵球 ×5',
  },
  {
    count: 8,
    title: '精灵收集家',
    pearls: 6000,
    items: [
      { itemId: 'ball_ultra', count: 5 },
      { itemId: 'donut_mid', count: 3 },
    ],
    summary: '6,000 珍珠 + 超级精灵球 ×5 + 中甜甜圈 ×3',
  },
  {
    count: 15,
    title: '生态区常客',
    pearls: 12000,
    items: [{ itemId: 'quality_capsule', count: 1 }],
    summary: '12,000 珍珠 + 品质胶囊 ×1',
  },
  {
    count: 25,
    title: '图鉴研究员',
    pearls: 20000,
    items: [
      { itemId: 'quality_capsule', count: 1 },
      { itemId: 'ball_master', count: 1 },
    ],
    summary: '20,000 珍珠 + 品质胶囊 ×1 + 大师精灵球 ×1',
  },
  {
    count: 40,
    title: '少年精灵王',
    pearls: 45000,
    items: [
      { itemId: 'quality_capsule', count: 2 },
      { itemId: 'ball_master', count: 2 },
      { itemId: 'mega_core', count: 1 },
    ],
    summary: '45,000 珍珠 + 品质胶囊 ×2 + 大师精灵球 ×2 + 超进化晶核 ×1',
  },
];

export interface PokedexV2Props {
  save: V2SaveState;
  initialTab?: PokedexV2Tab;
  claimedShinyCount?: number;
  onClaimShinyBonus?: () => void;
  onUpdateSave: (updater: (prev: V2SaveState) => V2SaveState) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

type DexAuxOverlay = null | 'helper' | 'milestones' | 'combos';

interface UnifiedDexEntry {
  key: string;
  dexId: number;
  name: string;
  types: readonly ElementType[];
  metal: 'bronze' | 'silver' | 'gold';
  stars: 1 | 2 | 3;
  starLabel: string;
  archiveNote: string;
  species?: SpeciesDef;
}

const CAROUSEL_PAGE_SIZE = 9;

const TYPE_INNATE_NOTE: Partial<Record<ElementType, string>> = {
  火: '火系天生免疫「烧伤」状态',
  草: '草系天生免疫「寄生」状态',
  毒: '毒系天生免疫「中毒」状态',
  钢: '钢系天生免疫「中毒」状态',
  冰: '冰系天生免疫「冰冻」状态',
  鬼: '鬼·火双系同时免疫「烧伤」与「入魔」',
};

const UNIFIED_DEX_CATALOG: readonly UnifiedDexEntry[] = (() => {
  const seenSpeciesIds = new Set<string>();
  const list: UnifiedDexEntry[] = [];

  for (const arch of FULL_DEX_ARCHIVE) {
    const sp = arch.playableKey ? SPECIES[arch.playableKey] : undefined;
    if (sp) {
      seenSpeciesIds.add(sp.id);
      list.push({
        key: sp.id,
        dexId: arch.id,
        name: sp.name,
        types: sp.types,
        metal: sp.starTier.metal,
        stars: sp.starTier.stars,
        starLabel: sp.starTier.label,
        archiveNote: arch.note,
        species: sp,
      });
    } else {
      list.push({
        key: `arch_${arch.id}`,
        dexId: arch.id,
        name: arch.name,
        types: arch.types,
        metal: arch.metal,
        stars: arch.stars,
        starLabel: arch.star,
        archiveNote: arch.note,
      });
    }
  }

  for (const sp of ALL_SPECIES) {
    if (seenSpeciesIds.has(sp.id)) continue;
    list.push({
      key: sp.id,
      dexId: sp.dexId,
      name: sp.name,
      types: sp.types,
      metal: sp.starTier.metal,
      stars: sp.starTier.stars,
      starLabel: sp.starTier.label,
      archiveNote: '-',
      species: sp,
    });
  }

  list.sort((a, b) => a.dexId - b.dexId);
  return list;
})();

const UNIFIED_BY_KEY: Readonly<Record<string, UnifiedDexEntry>> = Object.fromEntries(
  UNIFIED_DEX_CATALOG.map((e) => [e.key, e]),
);

const PLAYABLE_DEX_CATALOG: readonly UnifiedDexEntry[] = UNIFIED_DEX_CATALOG.filter(
  (e) => e.species !== undefined,
);

const VALID_SPECIES_ID_SET: ReadonlySet<string> = new Set(Object.keys(SPECIES));

const PLAYABLE_SPECIES_IDS: readonly string[] = PLAYABLE_DEX_CATALOG.map(
  (e) => e.species!.id,
);

function buildEvoChain(sp: SpeciesDef): SpeciesDef[] {
  return buildSpeciesEvoChain(sp);
}

function hasHurtArt(sp: SpeciesDef): boolean {
  return hasHurtSpriteAsset(sp.id);
}

const DexPill: React.FC<{
  label: string;
  active?: boolean;
  tone?: 'cream' | 'sky';
  compact?: boolean;
  badgeCount?: number;
  onClick: () => void;
  dataAttr?: Record<string, string>;
}> = ({ label, active = false, tone = 'cream', compact = false, badgeCount, onClick, dataAttr }) => (
  <button
    type="button"
    className={`v2-dx-pill${active ? ' v2-dx-pill--active' : ''}${active && tone === 'sky' ? ' v2-dx-pill--active-sky' : ''}${compact ? ' v2-dx-pill--compact' : ''}`}
    onClick={onClick}
    {...dataAttr}
  >
    <span className="v2-dx-pill-art" aria-hidden="true">
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-dx-pill-cap" />
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-dx-pill-mid" />
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-dx-pill-cap" />
    </span>
    <span className="v2-dx-pill-txt">{label}</span>
    {typeof badgeCount === 'number' && badgeCount > 0 && (
      <span className="v2-dx-pill-dot v2-dx-pill-dot--glow" aria-label={`可领 ${badgeCount} 项`}>
        {badgeCount}
      </span>
    )}
  </button>
);

const DexHexRadarSvg: React.FC<{
  baseStats?: Stats;
  ratios?: Stats;
}> = ({ baseStats, ratios }) => {
  const cx = 132;
  const cy = 123;
  const r = 70;

  const axes: ReadonlyArray<{
    key: StatKey;
    label: string;
    angle: number;
    badgeX: number;
    badgeY: number;
    valY: number;
    accent: string;
  }> = [
    { key: 'hp', label: 'HP', angle: -Math.PI / 2, badgeX: 132, badgeY: 16, valY: 34, accent: '#E04F33' },
    { key: 'spatk', label: '特攻', angle: -Math.PI / 6, badgeX: 232, badgeY: 75, valY: 93, accent: '#D97706' },
    { key: 'spdef', label: '特防', angle: Math.PI / 6, badgeX: 232, badgeY: 158, valY: 176, accent: '#0D9488' },
    { key: 'spd', label: '速度', angle: Math.PI / 2, badgeX: 132, badgeY: 213, valY: 231, accent: '#0284C7' },
    { key: 'def', label: '防御', angle: (5 * Math.PI) / 6, badgeX: 32, badgeY: 158, valY: 176, accent: '#16A34A' },
    { key: 'atk', label: '攻击', angle: (-5 * Math.PI) / 6, badgeX: 32, badgeY: 75, valY: 93, accent: '#EA580C' },
  ];

  const pt = (ang: number, f: number): [number, number] => [
    cx + Math.cos(ang) * r * f,
    cy + Math.sin(ang) * r * f,
  ];

  const rings = [1, 0.68, 0.36].map((frac) =>
    axes.map((a) => pt(a.angle, frac).map((v) => v.toFixed(1)).join(',')).join(' '),
  );

  const statPoly = axes
    .map((a) => {
      const frac = ratios ? Math.max(0.24, Math.min(1, ratios[a.key] ?? 0.55)) : 0.55;
      return pt(a.angle, frac).map((v) => v.toFixed(1)).join(',');
    })
    .join(' ');

  return (
    <svg viewBox="0 0 264 246" className="v2-dx-hex-svg" role="img" aria-label="精灵六维能力分布">
      <defs>
        <radialGradient id="v2DxHexBackdrop" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stopColor="#FFF7D6" stopOpacity="0.96" />
          <stop offset="72%" stopColor="#FCE7A8" stopOpacity="0.72" />
          <stop offset="100%" stopColor="#F5C75E" stopOpacity="0.48" />
        </radialGradient>
        <linearGradient id="v2DxHexFill" x1="0" y1="0" x2="0.2" y2="1">
          <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.78" />
          <stop offset="55%" stopColor="#2563EB" stopOpacity="0.62" />
          <stop offset="100%" stopColor="#1D4ED8" stopOpacity="0.54" />
        </linearGradient>
      </defs>

      {/* Luminous warm gold outer aura ring */}
      <polygon
        points={rings[0]}
        fill="none"
        stroke="rgba(255, 184, 0, 0.45)"
        strokeWidth="6"
        strokeLinejoin="round"
      />

      {/* Concentric hexagon web */}
      {rings.map((pts, i) => (
        <polygon
          key={i}
          points={pts}
          fill={i === 0 ? 'url(#v2DxHexBackdrop)' : 'none'}
          stroke={i === 0 ? '#D97706' : 'rgba(180, 118, 28, 0.42)'}
          strokeWidth={i === 0 ? 2.2 : 1.15}
          strokeLinejoin="round"
        />
      ))}

      {/* 6 radial spokes */}
      {axes.map((a) => {
        const [x, y] = pt(a.angle, 1);
        return (
          <line
            key={a.key}
            x1={cx}
            y1={cy}
            x2={x}
            y2={y}
            stroke="rgba(180, 118, 28, 0.44)"
            strokeWidth="1.2"
          />
        );
      })}

      {baseStats && (
        <polygon
          points={statPoly}
          fill="url(#v2DxHexFill)"
          stroke="#0284C7"
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
      )}

      {/* Vertex gems & bold readable axis pills + numeric values */}
      {axes.map((a) => {
        const frac = ratios ? Math.max(0.24, Math.min(1, ratios[a.key] ?? 0.55)) : 0.55;
        const [dx, dy] = pt(a.angle, frac);
        const valText = baseStats ? String(baseStats[a.key]) : '—';
        return (
          <g key={a.key}>
            {baseStats && <circle cx={dx} cy={dy} r="3.8" fill="#FFB800" stroke="#3E1F0D" strokeWidth="1.5" />}
            <rect
              x={a.badgeX - 22}
              y={a.badgeY - 10}
              width="44"
              height="19"
              rx="9.5"
              fill={a.accent}
              stroke="#3E1F0D"
              strokeWidth="1.4"
            />
            <text x={a.badgeX} y={a.badgeY + 3.8} textAnchor="middle" className="v2-dx-hex-lbl">
              {a.label}
            </text>
            <text x={a.badgeX} y={a.valY + 4} textAnchor="middle" className="v2-dx-hex-val">
              {valText}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

const UnownedComicStamp: React.FC<{ text: string; variant?: 'unowned' | 'archive' }> = ({
  text,
  variant = 'unowned',
}) => (
  <div
    className={`v2-dx-stamp-wrap${variant === 'archive' ? ' v2-dx-stamp-wrap--archive' : ''}`}
    aria-label={text}
  >
    <svg viewBox="0 0 128 58" className="v2-dx-stamp-svg" aria-hidden="true">
      <defs>
        <linearGradient id={variant === 'archive' ? 'v2DxStampArch' : 'v2DxStampLime'} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={variant === 'archive' ? '#FFE57F' : '#D9F99D'} />
          <stop offset="100%" stopColor={variant === 'archive' ? '#F59E0B' : '#84CC16'} />
        </linearGradient>
      </defs>
      <ellipse
        cx="64"
        cy="29"
        rx="58"
        ry="23"
        fill={`url(#${variant === 'archive' ? 'v2DxStampArch' : 'v2DxStampLime'})`}
        stroke="#3E1F0D"
        strokeWidth="3.2"
      />
      <ellipse
        cx="64"
        cy="29"
        rx="51"
        ry="17"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="1.8"
        strokeDasharray="6 3"
        opacity="0.88"
      />
      <text x="64" y="35" textAnchor="middle" className="v2-dx-stamp-txt">
        {text}
      </text>
    </svg>
  </div>
);

const DexSkillPlate: React.FC<{ skill: SkillDef }> = ({ skill }) => {
  const fam = resolveV2SkillPlateFamily(skill.type);
  const plateSrc = assetUrl(`./assets/v2/battle/skill_plate_${fam}.png`);
  return (
    <div className={`v2-dx-sk-plate${fam === 'gold' ? ' v2-dx-sk-plate--gold' : ''}`}>
      <img src={plateSrc} alt="" className="v2-dx-sk-plate-bg" aria-hidden="true" />
      <div className="v2-dx-sk-orb-col">
        <ElementOrbBadge element={skill.type} size={28} />
        <span className="v2-dx-sk-cat">{skill.category}</span>
      </div>
      <div className="v2-dx-sk-info-col">
        <strong className="v2-dx-sk-name">{skill.name}</strong>
        <div className="v2-dx-sk-stat-line">
          <span>威力</span>
          <strong>{skill.power > 0 ? skill.power : '变化'}</strong>
        </div>
        <div className="v2-dx-sk-stat-line">
          <span>PP</span>
          <strong>
            {skill.pp}/{skill.pp}
          </strong>
        </div>
      </div>
    </div>
  );
};

export const PokedexV2: React.FC<PokedexV2Props> = ({
  save,
  initialTab = 'wiki',
  claimedShinyCount,
  onClaimShinyBonus,
  onUpdateSave,
  onToast,
  onClose,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [scopeMode, setScopeMode] = useState<DexScopeMode>(() =>
    initialTab === 'archive' ? 'archive' : 'playable',
  );
  const [activeOverlay, setActiveOverlay] = useState<DexAuxOverlay>(() =>
    initialTab === 'helper'
      ? 'helper'
      : initialTab === 'milestones'
        ? 'milestones'
        : initialTab === 'combos'
          ? 'combos'
          : null,
  );

  // Filter state
  const [ownershipFilter, setOwnershipFilter] = useState<DexOwnershipFilter>('all');
  const [tierFilter, setTierFilter] = useState<DexTierFilter>('all');
  const [typeFilter, setTypeFilter] = useState<ElementType | 'ALL'>('ALL');
  const [query, setQuery] = useState('');
  const [typePopoverOpen, setTypePopoverOpen] = useState(false);

  // Selected creature + posture + carousel page
  const [selectedKey, setSelectedKey] = useState<string>('huobaotu');
  const [carouselPage, setCarouselPage] = useState<number>(1);
  const [showShiny, setShowShiny] = useState<boolean>(false);
  const [showHurt, setShowHurt] = useState<boolean>(false);

  // Matchup helper state
  const [helperType, setHelperType] = useState<ElementType>('火');

  useEffect(() => {
    audio.playSfx('pageFlip');
  }, []);

  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-pokedex-esc', true, onClose, 78);
  useV2EscapeHatch(
    'v2-pokedex-sub-esc',
    activeOverlay !== null,
    () => setActiveOverlay(null),
    80,
  );
  useV2EscapeHatch(
    'v2-pokedex-type-pop-esc',
    typePopoverOpen,
    () => setTypePopoverOpen(false),
    82,
  );

  // Accurately deduplicated owned, held (party/storage), and 5-crown shiny sets (#68, #116)
  const dexCollections = useMemo(
    () => buildDexCollectionSets(save, VALID_SPECIES_ID_SET),
    [save],
  );
  const { ownedSpeciesSet, ownedShinySpeciesSet } = dexCollections;

  const dexDisplay = useMemo(
    () => computeDexDisplaySummary(PLAYABLE_SPECIES_IDS, dexCollections, EVENT_LIMITED_SPECIES_IDS),
    [dexCollections],
  );
  const missingShinySummary = dexDisplay.missingShinySummary;
  const standardPlayableTotal = dexDisplay.standardTotal || ALL_SPECIES.length;

  const ownedCount = dexDisplay.ownedTotalCount;
  const shinyOwnedCount = ownedShinySpeciesSet.size;
  const effectiveClaimedShinyCount =
    claimedShinyCount ?? Number(save.flags.claimedShinyBonusCount ?? 0);
  const claimableShinyDelta = Math.max(0, shinyOwnedCount - effectiveClaimedShinyCount);

  const claimedSet = useMemo(() => {
    const out = new Set<number>();
    const rawCsv = String(save.flags.pokedexMilestones ?? '');
    if (rawCsv) {
      for (const token of rawCsv.split(',')) {
        const n = Number(token.trim());
        if (Number.isFinite(n) && n > 0) out.add(n);
      }
    }
    for (const m of V2_POKEDEX_MILESTONES) {
      if (save.flags[`dex_milestone_${m.count}`]) out.add(m.count);
    }
    return out;
  }, [save.flags]);

  const claimableMilestones = useMemo(
    () => V2_POKEDEX_MILESTONES.filter((m) => ownedCount >= m.count && !claimedSet.has(m.count)),
    [ownedCount, claimedSet],
  );
  const totalClaimableBadges =
    claimableMilestones.length + (onClaimShinyBonus && claimableShinyDelta > 0 ? 1 : 0);

  const comboSummary = useMemo(() => {
    const items = COMBO_BONUSES.map((cb) => {
      const members = cb.memberIds.map((id) => {
        const sp = SPECIES[id];
        return {
          id,
          name: sp?.name ?? id,
          owned: ownedSpeciesSet.has(id),
        };
      });
      const ownedMembers = members.filter((m) => m.owned).length;
      const active = members.length > 0 && ownedMembers === members.length;
      return {
        def: cb,
        members,
        ownedMembers,
        missingCount: members.length - ownedMembers,
        active,
      };
    });
    const activeCount = items.filter((item) => item.active).length;
    const totalBonusPower = items.reduce((sum, item) => sum + (item.active ? item.def.bonusPower : 0), 0);
    const maxBonusPower = items.reduce((sum, item) => sum + item.def.bonusPower, 0);
    return { items, activeCount, totalBonusPower, maxBonusPower };
  }, [ownedSpeciesSet]);

  // Filtered carousel entries (search spans all 462+ entries automatically so any creature is found;
  // unowned limited event species remain hidden from normal players so denominator stays 206)
  const filteredEntries = useMemo(() => {
    const q = query.trim();
    const rawPool = q || scopeMode === 'archive' ? UNIFIED_DEX_CATALOG : PLAYABLE_DEX_CATALOG;
    const visiblePool = filterVisibleDexEntries(rawPool, dexCollections, EVENT_LIMITED_SPECIES_IDS);
    return filterDexEntries(
      visiblePool,
      { ownershipFilter, tierFilter, typeFilter, query },
      dexCollections,
    );
  }, [query, scopeMode, typeFilter, tierFilter, ownershipFilter, dexCollections]);

  const totalPages = Math.max(1, Math.ceil(filteredEntries.length / CAROUSEL_PAGE_SIZE));
  const clampedPage = Math.min(Math.max(1, carouselPage), totalPages);
  const pageEntries = useMemo(
    () =>
      filteredEntries.slice(
        (clampedPage - 1) * CAROUSEL_PAGE_SIZE,
        clampedPage * CAROUSEL_PAGE_SIZE,
      ),
    [filteredEntries, clampedPage],
  );

  const activeEntry: UnifiedDexEntry = useMemo(() => {
    const inFiltered = filteredEntries.find((e) => e.key === selectedKey);
    if (inFiltered) return inFiltered;
    if (filteredEntries[0]) return filteredEntries[0];
    return UNIFIED_BY_KEY[selectedKey] ?? PLAYABLE_DEX_CATALOG[0]!;
  }, [filteredEntries, selectedKey]);

  const activeSpecies = activeEntry.species;
  const isActiveOwned = activeSpecies ? ownedSpeciesSet.has(activeSpecies.id) : false;
  const isActiveShinyOwned = activeSpecies ? ownedShinySpeciesSet.has(activeSpecies.id) : false;
  const isUnshinyView = ownershipFilter === 'unshiny';
  const activeMissingShinyState = activeSpecies
    ? getMissingShinyHoldState(activeSpecies.id, dexCollections)
    : null;
  const activeHeldLocation = activeSpecies
    ? getHeldLocation(activeSpecies.id, dexCollections)
    : null;
  const activeMissingShinyCopy = activeMissingShinyState
    ? getMissingShinyHoldCopy(activeMissingShinyState, activeHeldLocation)
    : null;

  const evoChain = useMemo(
    () => (activeSpecies ? buildEvoChain(activeSpecies) : []),
    [activeSpecies],
  );
  const activeRoute19Guide = useMemo(
    () => (activeSpecies ? formatRoute19PokedexGuide(activeSpecies.id) : null),
    [activeSpecies],
  );

  const featuredSkills = useMemo(() => {
    if (!activeSpecies) return [];
    const picks = activeSpecies.learnset.slice(-2).reverse();
    return picks.map((l) => getSkill(l.skillId));
  }, [activeSpecies]);

  const archiveSameTypeSamples = useMemo(() => {
    if (activeSpecies) return [];
    const primary = activeEntry.types[0];
    return ALL_SPECIES.filter(
      (s) =>
        s.types.includes(primary) &&
        !isHiddenLimitedSpecies(s.id, dexCollections, EVENT_LIMITED_SPECIES_IDS),
    ).slice(0, 2);
  }, [activeSpecies, activeEntry.types, dexCollections]);

  const selectEntryAndSync = useCallback(
    (targetKey: string, list: readonly UnifiedDexEntry[]) => {
      setSelectedKey(targetKey);
      setShowHurt(false);
      const idx = list.findIndex((e) => e.key === targetKey);
      if (idx >= 0) {
        setCarouselPage(Math.floor(idx / CAROUSEL_PAGE_SIZE) + 1);
      }
    },
    [],
  );

  const jumpToSpeciesId = useCallback(
    (speciesId: string) => {
      audio.playSfx('click');
      setShowHurt(false);
      setShowShiny(false);
      setActiveOverlay(null);
      const idxInCur = filteredEntries.findIndex((e) => e.key === speciesId);
      if (idxInCur >= 0) {
        setSelectedKey(speciesId);
        setCarouselPage(Math.floor(idxInCur / CAROUSEL_PAGE_SIZE) + 1);
        return;
      }
      // Reset blocking filters so the target species appears cleanly in the carousel
      setOwnershipFilter('all');
      setTierFilter('all');
      setTypeFilter('ALL');
      setQuery('');
      setScopeMode('playable');
      setSelectedKey(speciesId);
      const idx = PLAYABLE_DEX_CATALOG.findIndex((e) => e.key === speciesId);
      setCarouselPage(idx >= 0 ? Math.floor(idx / CAROUSEL_PAGE_SIZE) + 1 : 1);
    },
    [filteredEntries],
  );

  const stepPage = useCallback(
    (delta: number) => {
      if (totalPages <= 1) return;
      audio.playSfx('click');
      setCarouselPage((prev) => {
        const next = prev + delta;
        if (next < 1) return totalPages;
        if (next > totalPages) return 1;
        return next;
      });
    },
    [totalPages],
  );

  // Keyboard ArrowLeft / ArrowRight carousel navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeOverlay !== null || typePopoverOpen) return;
      if (document.activeElement === searchInputRef.current) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (filteredEntries.length === 0) return;

      e.preventDefault();
      const curIdx = filteredEntries.findIndex((item) => item.key === activeEntry.key);
      const delta = e.key === 'ArrowRight' ? 1 : -1;
      const baseIdx = curIdx >= 0 ? curIdx : 0;
      const nextIdx = (baseIdx + delta + filteredEntries.length) % filteredEntries.length;
      const nextItem = filteredEntries[nextIdx];
      if (!nextItem) return;
      audio.playSfx('click');
      selectEntryAndSync(nextItem.key, filteredEntries);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeOverlay, typePopoverOpen, filteredEntries, activeEntry.key, selectEntryAndSync]);

  // Matchup helper computations
  const helperAnalysis = useMemo(() => {
    const atkStrong: ElementType[] = [];
    const atkWeak: ElementType[] = [];
    const atkImmune: ElementType[] = [];
    const defWeak: ElementType[] = [];
    const defResist: ElementType[] = [];
    const defImmune: ElementType[] = [];

    for (const other of ALL_TYPES) {
      const atkRes = getTypeEffectiveness(helperType, [other]);
      if (atkRes.immune) atkImmune.push(other);
      else if (atkRes.mult > 1) atkStrong.push(other);
      else if (atkRes.mult < 1) atkWeak.push(other);

      const defRes = getTypeEffectiveness(other, [helperType]);
      if (defRes.immune) defImmune.push(other);
      else if (defRes.mult > 1) defWeak.push(other);
      else if (defRes.mult < 1) defResist.push(other);
    }
    return { atkStrong, atkWeak, atkImmune, defWeak, defResist, defImmune };
  }, [helperType]);

  const helperCoverage = useMemo(() => {
    const blocked = [...helperAnalysis.atkWeak, ...helperAnalysis.atkImmune];
    const scored = ALL_TYPES.filter((t) => t !== helperType)
      .map((cand) => ({
        type: cand,
        hits: blocked.filter((b) => {
          const r = getTypeEffectiveness(cand, [b]);
          return !r.immune && r.mult > 1;
        }).length,
      }))
      .filter((x) => x.hits > 0)
      .sort((a, b) => b.hits - a.hits)
      .slice(0, 3);
    return {
      strongCount: helperAnalysis.atkStrong.length,
      blockedCount: blocked.length,
      partners: scored,
    };
  }, [helperAnalysis, helperType]);

  const handleClaimMilestone = (m: V2DexMilestone) => {
    if (ownedCount < m.count || claimedSet.has(m.count)) return;
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const existingCsv = String(next.flags.pokedexMilestones ?? '')
        .split(',')
        .map((x) => Number(x.trim()))
        .filter((x) => Number.isFinite(x) && x > 0);
      if (next.flags[`dex_milestone_${m.count}`] || existingCsv.includes(m.count)) return prev;
      next.flags[`dex_milestone_${m.count}`] = true;
      next.flags.pokedexMilestones = Array.from(new Set([...existingCsv, m.count])).join(',');
      next.pearls += m.pearls;
      for (const it of m.items) {
        next.items[it.itemId] = (next.items[it.itemId] ?? 0) + it.count;
      }
      return next;
    });
    audio.playSfx('badge');
    onToast(`已领取图鉴收集奖励【${m.title}】！获赠 ${m.summary}！`);
  };

  const handleClaimAllMilestones = () => {
    if (claimableMilestones.length === 0) return;
    const targets = [...claimableMilestones];
    let pearlsTotal = 0;
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const existingCsv = new Set(
        String(next.flags.pokedexMilestones ?? '')
          .split(',')
          .map((x) => Number(x.trim()))
          .filter((x) => Number.isFinite(x) && x > 0),
      );
      for (const m of targets) {
        if (next.flags[`dex_milestone_${m.count}`] || existingCsv.has(m.count)) continue;
        next.flags[`dex_milestone_${m.count}`] = true;
        existingCsv.add(m.count);
        next.pearls += m.pearls;
        pearlsTotal += m.pearls;
        for (const it of m.items) {
          next.items[it.itemId] = (next.items[it.itemId] ?? 0) + it.count;
        }
      }
      next.flags.pokedexMilestones = Array.from(existingCsv).join(',');
      return next;
    });
    audio.playSfx('badge');
    const pSum = pearlsTotal || targets.reduce((acc, m) => acc + m.pearls, 0);
    onToast(`已领取 ${targets.length} 项图鉴收集奖励！共获赠 ${pSum.toLocaleString()} 珍珠与限定好礼！`);
  };

  // Resolve showcase sprite source & shiny CSS filter
  const canHurt = Boolean(activeSpecies && hasHurtArt(activeSpecies));
  const showcaseHurt = Boolean(showHurt && canHurt && activeSpecies);
  const hurtPath =
    showcaseHurt && activeSpecies ? getHurtSpriteAssetPath(activeSpecies.id, showShiny) : null;
  const bonusShiny =
    showShiny && activeSpecies ? V3_BONUS_SHINY_PATCH[activeSpecies.id] : undefined;
  const showcaseSrc = activeSpecies
    ? hurtPath
      ? hurtPath
      : bonusShiny
        ? bonusShiny.shinyPath
        : getSpriteAssetPath(activeSpecies.id, showShiny)
    : null;
  const showcaseFilter =
    activeSpecies && !hurtPath && !bonusShiny
      ? getSpriteShinyFilter(activeSpecies.id, showShiny)
      : undefined;

  const baseStatTotal = activeSpecies
    ? activeSpecies.baseStats.hp +
      activeSpecies.baseStats.atk +
      activeSpecies.baseStats.def +
      activeSpecies.baseStats.spatk +
      activeSpecies.baseStats.spdef +
      activeSpecies.baseStats.spd
    : null;

  const effectiveTabAttr: PokedexV2Tab =
    activeOverlay === 'helper'
      ? 'helper'
      : activeOverlay === 'milestones'
        ? 'milestones'
        : activeOverlay === 'combos'
          ? 'combos'
          : scopeMode === 'archive'
            ? 'archive'
            : 'wiki';

  const resetFilters = () => {
    audio.playSfx('click');
    setOwnershipFilter('all');
    setTierFilter('all');
    setTypeFilter('ALL');
    setQuery('');
    setTypePopoverOpen(false);
    setCarouselPage(1);
  };

  return (
    <div
      ref={rootRef}
      className="v2-dx-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="精灵图鉴"
      data-v2-screen="pokedex"
      data-v2-dex-tab={effectiveTabAttr}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-dx-shell">
        {/* Breakout Curved Scroll Ribbon Header */}
        <div className="v2-dx-ribbon-header" aria-hidden="true">
          <img
            src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
            alt=""
            className="v2-dx-ribbon-img"
          />
          <h2 className="v2-dx-ribbon-title">精灵图鉴</h2>
        </div>

        {/* Breakout Painted Close Button */}
        <button
          type="button"
          className="v2-dx-close-btn"
          aria-label="关闭精灵图鉴"
          data-v2-autofocus="true"
          onClick={() => {
            audio.playSfx('click');
            onClose();
          }}
        >
          <img
            src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
            alt=""
            className="v2-dx-close-img"
          />
        </button>

        {/* Sunlit 9-Slice Main Board */}
        <div className="v2-dx-board v2-dx-board--single" style={getSunnyTile9SliceStyle(24, 18)}>
          {/* 1. Top Compact Counter Strip + ONLY 2 Auxiliary Popover Triggers */}
          <div className="v2-dx-top-strip">
            <div className="v2-dx-counters" role="group" aria-label="图鉴收集统计">
              <button
                type="button"
                className={`v2-dx-counter-chip v2-dx-counter-chip--sky${scopeMode === 'playable' ? ' v2-dx-counter-chip--active-sky' : ''}`}
                data-v2-dex-scope="playable"
                onClick={() => {
                  audio.playSfx('click');
                  setScopeMode('playable');
                  setCarouselPage(1);
                }}
              >
                <span className="v2-dx-counter-k">已收录</span>
                <strong className="v2-dx-counter-v">
                  {dexDisplay.counterText}
                </strong>
              </button>

              <button
                type="button"
                className={`v2-dx-counter-chip${scopeMode === 'archive' ? ' v2-dx-counter-chip--active' : ''}`}
                data-v2-dex-scope="archive"
                onClick={() => {
                  audio.playSfx('click');
                  setScopeMode('archive');
                  setCarouselPage(1);
                }}
              >
                <span className="v2-dx-counter-k">原版档案</span>
                <strong className="v2-dx-counter-v">
                  {FULL_DEX_TOTAL}
                </strong>
              </button>

              <div className="v2-dx-counter-chip v2-dx-counter-chip--shiny">
                <img
                  src={assetUrl('./assets/v2/battle/hud_star_rainbow.png')}
                  alt=""
                  className="v2-dx-counter-ic"
                  aria-hidden="true"
                />
                <span className="v2-dx-counter-k">五品异色</span>
                <strong className="v2-dx-counter-v">
                  {shinyOwnedCount} 种
                </strong>
              </div>

              {isUnshinyView && (
                <div
                  className="v2-dx-counter-chip v2-dx-counter-chip--gap"
                  data-v2-dex-missing-shiny-summary="true"
                  aria-label={`缺五品异色分布：在库 ${missingShinySummary.heldNonShiny}，未在库 ${missingShinySummary.caughtNotHeld}，未收服 ${missingShinySummary.uncaught}`}
                >
                  <span className="v2-dx-gap-item v2-dx-gap-item--held">
                    <i className="v2-dx-gap-dot" aria-hidden="true" />
                    在库 <strong>{missingShinySummary.heldNonShiny}</strong>
                  </span>
                  <span className="v2-dx-gap-sep" aria-hidden="true">·</span>
                  <span className="v2-dx-gap-item v2-dx-gap-item--logged">
                    <i className="v2-dx-gap-dot" aria-hidden="true" />
                    未在库 <strong>{missingShinySummary.caughtNotHeld}</strong>
                  </span>
                  <span className="v2-dx-gap-sep" aria-hidden="true">·</span>
                  <span className="v2-dx-gap-item v2-dx-gap-item--uncaught">
                    <i className="v2-dx-gap-dot" aria-hidden="true" />
                    未收服 <strong>{missingShinySummary.uncaught}</strong>
                  </span>
                </div>
              )}
            </div>

            <div className="v2-dx-aux-triggers">
              <DexPill
                label={`组合羁绊 ${comboSummary.activeCount}/${COMBO_BONUSES.length}`}
                active={activeOverlay === 'combos'}
                onClick={() => {
                  audio.playSfx('click');
                  setTypePopoverOpen(false);
                  setActiveOverlay((cur) => (cur === 'combos' ? null : 'combos'));
                }}
                dataAttr={{ 'data-v2-dex-tab-btn': 'combos' }}
              />
              <DexPill
                label="属性克制速查"
                tone="sky"
                active={activeOverlay === 'helper'}
                onClick={() => {
                  audio.playSfx('click');
                  setTypePopoverOpen(false);
                  setActiveOverlay((cur) => (cur === 'helper' ? null : 'helper'));
                }}
                dataAttr={{ 'data-v2-dex-tab-btn': 'helper' }}
              />
              <DexPill
                label="收集奖励"
                active={activeOverlay === 'milestones'}
                badgeCount={totalClaimableBadges}
                onClick={() => {
                  audio.playSfx('click');
                  setTypePopoverOpen(false);
                  setActiveOverlay((cur) => (cur === 'milestones' ? null : 'milestones'));
                }}
                dataAttr={{ 'data-v2-dex-tab-btn': 'milestones' }}
              />
            </div>
          </div>

          {/* 2. Main 3-Column Single-Screen Showcase */}
          <div className="v2-dx-stage-grid">
            {/* LEFT COLUMN (~29%): Compact Meta Strip + BIG Luminous 6-Axis Hexagon Radar */}
            <div className="v2-dx-col-left" style={getSunnyTile9SliceStyle(12, 8)}>
              <div className="v2-dx-meta-strip">
                <span className="v2-dx-meta-no">
                  No.{activeEntry.dexId ? String(activeEntry.dexId).padStart(3, '0') : '待考'}
                </span>
                <div className="v2-dx-meta-orbs">
                  {activeEntry.types.map((t) => (
                    <ElementOrbBadge key={t} element={t} size={24} />
                  ))}
                </div>
                <span className="v2-dx-meta-size">
                  {activeSpecies
                    ? `${activeSpecies.weightKg}kg / ${activeSpecies.heightM}m`
                    : '体型未知'}
                </span>
              </div>

              <div className="v2-dx-radar-head">
                <span className="v2-dx-radar-title">{activeSpecies ? '能力分布' : '能力未知'}</span>
                <span className="v2-dx-radar-sum">
                  {baseStatTotal !== null ? `种族总和 ${baseStatTotal}` : activeEntry.starLabel}
                </span>
              </div>

              <div className="v2-dx-hex-wrap">
                <DexHexRadarSvg
                  baseStats={activeSpecies?.baseStats}
                  ratios={activeSpecies?.radarRatios}
                />
              </div>
            </div>

            {/* CENTER COLUMN (~38%): Form Toggles + Name/Evo + Huge Pedestal Sprite + Star Tier */}
            <div className="v2-dx-col-center">
              <div className="v2-dx-posture-row">
                {activeSpecies ? (
                  <>
                    <DexPill
                      label="普通形态"
                      active={!showShiny && !showHurt}
                      onClick={() => {
                        audio.playSfx('click');
                        setShowShiny(false);
                        setShowHurt(false);
                      }}
                      dataAttr={{ 'data-v2-dex-posture': 'normal' }}
                    />
                    <DexPill
                      label={isActiveShinyOwned ? '异色形态 ✦' : '异色形态'}
                      active={showShiny}
                      onClick={() => {
                        audio.playSfx('click');
                        setShowShiny((v) => !v);
                      }}
                      dataAttr={{ 'data-v2-dex-posture': 'shiny' }}
                    />
                    {canHurt && (
                      <DexPill
                        label="受击态"
                        tone="sky"
                        active={showHurt}
                        onClick={() => {
                          audio.playSfx('click');
                          setShowHurt((v) => !v);
                        }}
                        dataAttr={{ 'data-v2-dex-posture': 'hurt' }}
                      />
                    )}
                  </>
                ) : (
                  <span className="v2-dx-archive-ribbon">精灵图鉴手记</span>
                )}
              </div>

              <div className="v2-dx-identity-block">
                <div className="v2-dx-name-row">
                  <span className="v2-dx-name-k">名字</span>
                  <h3 className="v2-dx-name-main">{activeEntry.name}</h3>
                  {isActiveShinyOwned ? (
                    <span className="v2-dx-status-tag v2-dx-status-tag--shiny">5品异色</span>
                  ) : isUnshinyView && activeMissingShinyState && activeMissingShinyCopy ? (
                    <span
                      className={`v2-dx-status-tag v2-dx-status-tag--${activeMissingShinyState}`}
                      data-v2-dex-status-hold={activeMissingShinyState}
                    >
                      {activeMissingShinyCopy.statusTag}
                    </span>
                  ) : isActiveOwned ? (
                    <span className="v2-dx-status-tag v2-dx-status-tag--owned">已拥有</span>
                  ) : null}
                </div>

                {activeSpecies && evoChain.length > 1 ? (
                  <div className="v2-dx-evo-strip" aria-label="进化链快速切换">
                    {evoChain.map((node, idx) => (
                      <React.Fragment key={node.id}>
                        {idx > 0 && <span className="v2-dx-evo-sep" aria-hidden="true">▸</span>}
                        <button
                          type="button"
                          className={`v2-dx-evo-pill${node.id === activeSpecies.id ? ' v2-dx-evo-pill--cur' : ''}`}
                          onClick={() => jumpToSpeciesId(node.id)}
                        >
                          <img
                            src={assetUrl(getSpriteAssetPath(node.id, false))}
                            alt=""
                            className="v2-dx-evo-ico"
                            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                          />
                          <span>{node.name}</span>
                        </button>
                      </React.Fragment>
                    ))}
                  </div>
                ) : (
                  <div className="v2-dx-evo-note">
                    {activeSpecies && EVENT_LIMITED_SPECIES_IDS.has(activeSpecies.id) && (
                      <span className="v2-dx-limited-tag" data-v2-dex-limited="true">
                        元旦限定 · 纪念收录
                      </span>
                    )}
                    {activeSpecies
                      ? `${activeSpecies.isLegendary ? '传说神兽' : '独立形态'} · 推荐性格【${activeSpecies.recommendedNature}】`
                      : activeEntry.types.map((t) => TYPE_META[t].fullName).join(' / ')}
                  </div>
                )}
              </div>

              {/* HUGE Breathing Showcase Sprite on Painted Pedestal */}
              <div className="v2-dx-pedestal-stage">
                <div
                  className={`v2-dx-pedestal-halo${showShiny ? ' v2-dx-pedestal-halo--shiny' : ''}`}
                  aria-hidden="true"
                />
                <img
                  src={assetUrl(resolveV2PedestalPath(activeEntry.types[0]))}
                  alt=""
                  className="v2-dx-pedestal-base"
                  aria-hidden="true"
                />

                {!isActiveOwned && (
                  <UnownedComicStamp
                    text={activeSpecies ? '尚未捕获' : '暂不可得'}
                    variant={activeSpecies ? 'unowned' : 'archive'}
                  />
                )}

                {showcaseSrc ? (
                  <img
                    key={`${activeEntry.key}-${showShiny ? 's' : 'n'}-${showcaseHurt ? 'h' : 'i'}`}
                    src={assetUrl(showcaseSrc)}
                    alt={activeEntry.name}
                    className={`v2-dx-hero-sprite${showcaseHurt ? ' v2-dx-hero-sprite--hurt' : ''}`}
                    style={showcaseFilter ? { filter: showcaseFilter } : undefined}
                    onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                  />
                ) : (
                  <div className="v2-dx-archive-emblem">
                    <ElementOrbBadge element={activeEntry.types[0]} size={72} />
                    <span>暂无画像</span>
                  </div>
                )}
              </div>

              {/* Bottom Star Tier Medallion */}
              <div className={`v2-dx-star-plate v2-dx-star-plate--${activeEntry.metal}`}>
                <span className="v2-dx-star-icons" aria-hidden="true">
                  {Array.from({ length: activeEntry.stars }).map((_, idx) => (
                    <img
                      key={idx}
                      src={assetUrl('./assets/v2/battle/hud_star_gold.png')}
                      alt=""
                      className={`v2-dx-star-ic v2-dx-star-ic--${activeEntry.metal}`}
                    />
                  ))}
                </span>
                <strong className="v2-dx-star-lbl">{activeEntry.starLabel}</strong>
                {activeSpecies?.isMega && <span className="v2-dx-star-sub">超进化</span>}
                {activeSpecies?.isLegendary && <span className="v2-dx-star-sub">传说</span>}
              </div>
            </div>

            {/* RIGHT COLUMN (~33%): 3 Sunlit Painted Sections (简介 / 获得途径 / 特色技能) */}
            <div
              className={`v2-dx-col-right${activeRoute19Guide ? ' v2-dx-col-right--route19' : ''}${activeRoute19Guide && isUnshinyView && activeMissingShinyState && !activeRoute19Guide.replaceBaseObtainTip ? ' v2-dx-col-right--route19-stacked' : ''}`}
            >
              <div className="v2-dx-rsec v2-dx-rsec--bio" style={getSunnyTile9SliceStyle(10, 6)}>
                <div className="v2-dx-rsec-rail">精灵简介</div>
                <div className="v2-dx-rsec-body">
                  <p className="v2-dx-rsec-text">
                    {activeSpecies
                      ? activeSpecies.bio
                      : `${activeEntry.name}属于${activeEntry.types.map((t) => TYPE_META[t].fullName).join('和')}，是${activeEntry.starLabel}精灵。${activeEntry.archiveNote !== '-' ? `图鉴笔记：${activeEntry.archiveNote}。` : ''}`}
                  </p>
                </div>
              </div>

              <div className="v2-dx-rsec v2-dx-rsec--obtain" style={getSunnyTile9SliceStyle(10, 6)}>
                <div className="v2-dx-rsec-rail v2-dx-rsec-rail--sky">获得途径</div>
                <div className="v2-dx-rsec-body v2-dx-rsec-body--obtain">
                  {isUnshinyView && activeSpecies && activeMissingShinyState && activeMissingShinyCopy && (
                    <div
                      className={`v2-dx-hold-banner v2-dx-hold-banner--${activeMissingShinyState}`}
                      data-v2-dex-detail-hold-state={activeMissingShinyState}
                    >
                      <span className="v2-dx-hold-pill">{activeMissingShinyCopy.statusTag}</span>
                      <span className="v2-dx-hold-hint">{activeMissingShinyCopy.detailHint}</span>
                    </div>
                  )}
                  {(!activeRoute19Guide || !activeRoute19Guide.replaceBaseObtainTip) && (
                    <p className="v2-dx-rsec-text v2-dx-rsec-text--obtain">
                      {activeSpecies
                        ? activeSpecies.obtainTip
                        : `现在还不能获得${activeEntry.name}。`}
                    </p>
                  )}
                  {activeRoute19Guide && (
                    <div
                      className="v2-dx-route19-banner"
                      data-v2-dex-route19-guide={activeRoute19Guide.role}
                    >
                      <span className="v2-dx-route19-pill">{activeRoute19Guide.badgeLabel}</span>
                      <span className="v2-dx-route19-txt">{activeRoute19Guide.text}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="v2-dx-rsec v2-dx-rsec--skills" style={getSunnyTile9SliceStyle(10, 6)}>
                <div className="v2-dx-rsec-rail v2-dx-rsec-rail--gold">特色技能</div>
                <div className="v2-dx-rsec-body v2-dx-rsec-body--skills">
                  {activeSpecies ? (
                    <div className="v2-dx-sk-stack">
                      {featuredSkills.map((sk) => (
                        <DexSkillPlate key={sk.id} skill={sk} />
                      ))}
                    </div>
                  ) : (
                    <div className="v2-dx-arch-skill-note">
                      <p className="v2-dx-arch-note-copy">
                        {archiveSameTypeSamples.length > 0
                          ? '招式还是个谜，看看同系伙伴吧！'
                          : '还不知道它会哪些招式。'}
                      </p>
                      <div className="v2-dx-arch-jump-row">
                        {archiveSameTypeSamples.map((sp) => (
                          <button
                            key={sp.id}
                            type="button"
                            className="v2-dx-arch-jump-btn"
                            style={getSunnyTile9SliceStyle(8, 5)}
                            onClick={() => jumpToSpeciesId(sp.id)}
                          >
                            <img
                              src={assetUrl(getSpriteAssetPath(sp.id, false))}
                              alt=""
                              className="v2-dx-arch-jump-img"
                              onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                            />
                            <span>{sp.name}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 3. Bottom Horizontal 9-Portrait Carousel */}
          <div className="v2-dx-carousel-bar">
            <button
              type="button"
              className="v2-dx-arrow-btn"
              style={getSunnyTile9SliceStyle(11, 7)}
              aria-label="上一页精灵"
              disabled={totalPages <= 1}
              onClick={() => stepPage(-1)}
            >
              <span className="v2-dx-arrow-glyph" aria-hidden="true">◀</span>
            </button>

            {pageEntries.length > 0 ? (
              <div className="v2-dx-strip-grid" role="listbox" aria-label="精灵头像列表">
                {pageEntries.map((entry) => {
                  const isSel = activeEntry.key === entry.key;
                  const owned = entry.species ? ownedSpeciesSet.has(entry.species.id) : false;
                  const shinyOwned = entry.species
                    ? ownedShinySpeciesSet.has(entry.species.id)
                    : false;
                  const holdState =
                    isUnshinyView && entry.species
                      ? getMissingShinyHoldState(entry.species.id, dexCollections)
                      : null;
                  const holdCopy = holdState ? getMissingShinyHoldCopy(holdState) : null;
                  return (
                    <button
                      key={entry.key}
                      type="button"
                      role="option"
                      aria-selected={isSel}
                      data-v2-dex-species={entry.key}
                      data-v2-dex-hold-state={holdState ?? undefined}
                      className={`v2-dx-slot${isSel ? ' v2-dx-slot--active' : ''}${owned ? ' v2-dx-slot--owned' : ''}${holdState ? ` v2-dx-slot--${holdState}` : ''}`}
                      style={getSunnyTile9SliceStyle(9, 6)}
                      onClick={() => {
                        audio.playSfx('click');
                        setSelectedKey(entry.key);
                        setShowHurt(false);
                      }}
                    >
                      <div className="v2-dx-slot-head">
                        <span className="v2-dx-slot-no">
                          #{entry.dexId ? String(entry.dexId).padStart(3, '0') : '待考'}
                        </span>
                        {holdState && holdCopy ? (
                          <span className={`v2-dx-slot-hold v2-dx-slot-hold--${holdState}`}>
                            {holdCopy.slotBadge}
                          </span>
                        ) : shinyOwned ? (
                          <img
                            src={assetUrl('./assets/v2/battle/hud_star_rainbow.png')}
                            alt="异色已藏"
                            className="v2-dx-slot-shiny"
                          />
                        ) : owned ? (
                          <span className="v2-dx-slot-own-dot">已</span>
                        ) : !entry.species ? (
                          <span className="v2-dx-slot-arch-dot">典</span>
                        ) : null}
                      </div>

                      {entry.species ? (
                        <img
                          src={assetUrl(getSpriteAssetPath(entry.species.id, false))}
                          alt={entry.name}
                          className={`v2-dx-slot-img${!owned ? ' v2-dx-slot-img--unowned' : holdState === 'caught_not_held' ? ' v2-dx-slot-img--logged' : ''}`}
                          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                        />
                      ) : (
                        <div className="v2-dx-slot-orb">
                          <ElementOrbBadge element={entry.types[0]} size={30} />
                        </div>
                      )}

                      <span className="v2-dx-slot-name">{entry.name}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="v2-dx-strip-empty">
                <span>没有找到符合筛选条件的精灵</span>
                <DexPill label="重置筛选" onClick={resetFilters} />
              </div>
            )}

            <button
              type="button"
              className="v2-dx-arrow-btn"
              style={getSunnyTile9SliceStyle(11, 7)}
              aria-label="下一页精灵"
              disabled={totalPages <= 1}
              onClick={() => stepPage(1)}
            >
              <span className="v2-dx-arrow-glyph" aria-hidden="true">▶</span>
            </button>
          </div>

          {/* 4. Bottom Clean Filter & Search Strip */}
          <div className="v2-dx-filter-strip">
            <div className="v2-dx-filter-btns" role="group" aria-label="图鉴筛选">
              <DexPill
                label="全部"
                compact
                active={ownershipFilter === 'all' && tierFilter === 'all' && typeFilter === 'ALL' && !query}
                onClick={resetFilters}
                dataAttr={{ 'data-v2-dex-filter': 'all' }}
              />
              <DexPill
                label="未拥有"
                compact
                active={ownershipFilter === 'unowned'}
                onClick={() => {
                  audio.playSfx('click');
                  setOwnershipFilter((cur) => (cur === 'unowned' ? 'all' : 'unowned'));
                  setCarouselPage(1);
                }}
                dataAttr={{ 'data-v2-dex-filter': 'unowned' }}
              />
              <DexPill
                label={`五品异色 (${shinyOwnedCount})`}
                compact
                active={ownershipFilter === 'shiny'}
                onClick={() => {
                  audio.playSfx('click');
                  setOwnershipFilter((cur) => (cur === 'shiny' ? 'all' : 'shiny'));
                  setCarouselPage(1);
                }}
                dataAttr={{ 'data-v2-dex-filter': 'shiny' }}
              />
              <DexPill
                label={`缺五品异色 (${missingShinySummary.totalMissing})`}
                compact
                active={ownershipFilter === 'unshiny'}
                onClick={() => {
                  audio.playSfx('click');
                  setOwnershipFilter((cur) => (cur === 'unshiny' ? 'all' : 'unshiny'));
                  setCarouselPage(1);
                }}
                dataAttr={{ 'data-v2-dex-filter': 'unshiny' }}
              />
              <DexPill
                label="黄金级别"
                compact
                active={tierFilter === 'gold'}
                onClick={() => {
                  audio.playSfx('click');
                  setTierFilter((cur) => (cur === 'gold' ? 'all' : 'gold'));
                  setCarouselPage(1);
                }}
                dataAttr={{ 'data-v2-dex-filter': 'gold' }}
              />
              <DexPill
                label="白银级别"
                compact
                active={tierFilter === 'silver'}
                onClick={() => {
                  audio.playSfx('click');
                  setTierFilter((cur) => (cur === 'silver' ? 'all' : 'silver'));
                  setCarouselPage(1);
                }}
                dataAttr={{ 'data-v2-dex-filter': 'silver' }}
              />
              <DexPill
                label="青铜级别"
                compact
                active={tierFilter === 'bronze'}
                onClick={() => {
                  audio.playSfx('click');
                  setTierFilter((cur) => (cur === 'bronze' ? 'all' : 'bronze'));
                  setCarouselPage(1);
                }}
                dataAttr={{ 'data-v2-dex-filter': 'bronze' }}
              />
              <DexPill
                label={typeFilter === 'ALL' ? '按系别筛选 ▾' : `系别: ${typeFilter} ▾`}
                tone="sky"
                compact
                active={typeFilter !== 'ALL' || typePopoverOpen}
                onClick={() => {
                  audio.playSfx('click');
                  setTypePopoverOpen((v) => !v);
                }}
                dataAttr={{ 'data-v2-dex-filter': 'type-picker' }}
              />
            </div>

            <div className="v2-dx-filter-right">
              <span className="v2-dx-page-readout">
                第 {clampedPage} / {totalPages} 页
              </span>

              <div className="v2-dx-search-box">
                <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-dx-pill-cap" aria-hidden="true" />
                <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-dx-pill-mid" aria-hidden="true" />
                <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-dx-pill-cap" aria-hidden="true" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setCarouselPage(1);
                  }}
                  placeholder="搜索精灵名或编号"
                  aria-label="搜索精灵名或编号"
                  className="v2-dx-search-input"
                />
                {query && (
                  <button
                    type="button"
                    className="v2-dx-search-clear"
                    aria-label="清空搜索"
                    onClick={() => {
                      audio.playSfx('click');
                      setQuery('');
                      setCarouselPage(1);
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* 17-Type Filter Popover (ZERO raw <select>) */}
          {typePopoverOpen && (
            <div
              className="v2-dx-pop-scrim"
              onClick={(e) => {
                if (e.target === e.currentTarget) setTypePopoverOpen(false);
              }}
            >
              <div
                className="v2-dx-type-popover"
                style={getSunnyTile9SliceStyle(16, 12)}
                role="dialog"
                aria-label="按系别筛选精灵"
              >
                <div className="v2-dx-pop-head">
                  <strong>选择精灵系别（17系）</strong>
                  <div className="v2-dx-pop-actions">
                    <DexPill
                      label="显示全系"
                      active={typeFilter === 'ALL'}
                      onClick={() => {
                        audio.playSfx('click');
                        setTypeFilter('ALL');
                        setTypePopoverOpen(false);
                        setCarouselPage(1);
                      }}
                    />
                    <DexPill
                      label="收起"
                      tone="sky"
                      onClick={() => {
                        audio.playSfx('click');
                        setTypePopoverOpen(false);
                      }}
                    />
                  </div>
                </div>
                <div className="v2-dx-type-pop-grid">
                  {ALL_TYPES.map((el) => (
                    <button
                      key={el}
                      type="button"
                      className={`v2-dx-type-btn${typeFilter === el ? ' v2-dx-type-btn--sel' : ''}`}
                      style={getSunnyTile9SliceStyle(8, 5)}
                      onClick={() => {
                        audio.playSfx('click');
                        setTypeFilter(el);
                        setTypePopoverOpen(false);
                        setCarouselPage(1);
                      }}
                    >
                      <ElementOrbBadge element={el} size={28} />
                      <span>{TYPE_META[el].fullName}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Auxiliary Sub-Overlay 1: Type Matchup Quick-Reference (`属性克制速查`) */}
          {activeOverlay === 'helper' && (
            <div
              className="v2-dx-sub-scrim"
              data-v2-dex-overlay="helper"
              onClick={(e) => {
                if (e.target === e.currentTarget) setActiveOverlay(null);
              }}
            >
              <div className="v2-dx-sub-sheet" style={getSunnyTile9SliceStyle(20, 14)}>
                <div className="v2-dx-sub-head">
                  <div className="v2-dx-sub-title-row">
                    <ElementOrbBadge element={helperType} size={28} />
                    <h3>属性克制速查 · {TYPE_META[helperType].fullName}</h3>
                  </div>
                  <DexPill
                    label="返回图鉴"
                    tone="sky"
                    onClick={() => {
                      audio.playSfx('click');
                      setActiveOverlay(null);
                    }}
                  />
                </div>

                <div className="v2-dx-helper-wrap">
                  <div className="v2-dx-helper-picker" role="group" aria-label="选择查询属性">
                    {ALL_TYPES.map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`v2-dx-type-btn${helperType === t ? ' v2-dx-type-btn--sel' : ''}`}
                        style={getSunnyTile9SliceStyle(8, 5)}
                        onClick={() => {
                          audio.playSfx('click');
                          setHelperType(t);
                        }}
                      >
                        <ElementOrbBadge element={t} size={26} />
                        <span>{TYPE_META[t].fullName}</span>
                      </button>
                    ))}
                  </div>

                  <div className="v2-dx-helper-panels">
                    <div className="v2-dx-helper-card" style={getSunnyTile9SliceStyle(14, 10)}>
                      <div className="v2-dx-helper-head">
                        <ElementOrbBadge element={helperType} size={28} />
                        <h3>{TYPE_META[helperType].fullName} · 进攻相性</h3>
                      </div>
                      <div className="v2-dx-helper-rows">
                        <div className="v2-dx-helper-row">
                          <span className="v2-dx-hl-tag v2-dx-hl-tag--strong">2× 效果拔群</span>
                          <div className="v2-dx-hl-orbs">
                            {helperAnalysis.atkStrong.length > 0 ? (
                              helperAnalysis.atkStrong.map((e) => (
                                <ElementOrbBadge key={e} element={e} size={25} />
                              ))
                            ) : (
                              <span className="v2-dx-hl-none">无克制属性</span>
                            )}
                          </div>
                        </div>
                        <div className="v2-dx-helper-row">
                          <span className="v2-dx-hl-tag v2-dx-hl-tag--weak">0.5× 伤害微弱</span>
                          <div className="v2-dx-hl-orbs">
                            {helperAnalysis.atkWeak.length > 0 ? (
                              helperAnalysis.atkWeak.map((e) => (
                                <ElementOrbBadge key={e} element={e} size={25} />
                              ))
                            ) : (
                              <span className="v2-dx-hl-none">无微弱属性</span>
                            )}
                          </div>
                        </div>
                        <div className="v2-dx-helper-row">
                          <span className="v2-dx-hl-tag v2-dx-hl-tag--imm">固定 1 伤</span>
                          <div className="v2-dx-hl-orbs">
                            {helperAnalysis.atkImmune.length > 0 ? (
                              helperAnalysis.atkImmune.map((e) => (
                                <ElementOrbBadge key={e} element={e} size={25} />
                              ))
                            ) : (
                              <span className="v2-dx-hl-none">无无效对象</span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="v2-dx-coverage-strip" style={getSunnyTile9SliceStyle(7, 5)}>
                        <div className="v2-dx-coverage-col">
                          <span className="v2-dx-coverage-k">打击覆盖</span>
                          <strong className="v2-dx-coverage-v">
                            克制 {helperCoverage.strongCount} 系 · 盲点 {helperCoverage.blockedCount} 系
                          </strong>
                        </div>
                        <div className="v2-dx-coverage-partners">
                          <span className="v2-dx-coverage-k">最佳补盲搭档</span>
                          <div className="v2-dx-hl-orbs">
                            {helperCoverage.partners.length > 0 ? (
                              helperCoverage.partners.map((p) => (
                                <ElementOrbBadge key={p.type} element={p.type} size={22} />
                              ))
                            ) : (
                              <span className="v2-dx-hl-none">全系等倍覆盖</span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="v2-dx-helper-samples">
                        <div className="v2-dx-helper-samples-lbl">
                          {TYPE_META[helperType].fullName}代表精灵（点看图鉴）
                        </div>
                        <div className="v2-dx-helper-samples-grid">
                          {ALL_SPECIES.filter(
                            (sp) =>
                              sp.types.includes(helperType) &&
                              !isHiddenLimitedSpecies(
                                sp.id,
                                dexCollections,
                                EVENT_LIMITED_SPECIES_IDS,
                              ),
                          )
                            .slice(0, 4)
                            .map((sp) => (
                              <button
                                key={sp.id}
                                type="button"
                                className="v2-dx-sample-chip"
                                style={getSunnyTile9SliceStyle(8, 5)}
                                onClick={() => jumpToSpeciesId(sp.id)}
                              >
                                <img
                                  src={assetUrl(getSpriteAssetPath(sp.id, false))}
                                  alt={sp.name}
                                  className="v2-dx-sample-img"
                                  onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                                />
                                <span>{sp.name}</span>
                              </button>
                            ))}
                        </div>
                      </div>
                    </div>

                    <div className="v2-dx-helper-card" style={getSunnyTile9SliceStyle(14, 10)}>
                      <div className="v2-dx-helper-head">
                        <ElementOrbBadge element={helperType} size={28} />
                        <h3>{TYPE_META[helperType].fullName} · 防守弱点与抗性</h3>
                      </div>
                      <div className="v2-dx-helper-rows">
                        <div className="v2-dx-helper-row">
                          <span className="v2-dx-hl-tag v2-dx-hl-tag--danger">2× 怕被克制</span>
                          <div className="v2-dx-hl-orbs">
                            {helperAnalysis.defWeak.length > 0 ? (
                              helperAnalysis.defWeak.map((e) => (
                                <ElementOrbBadge key={e} element={e} size={25} />
                              ))
                            ) : (
                              <span className="v2-dx-hl-none">无属性弱点</span>
                            )}
                          </div>
                        </div>
                        <div className="v2-dx-helper-row">
                          <span className="v2-dx-hl-tag v2-dx-hl-tag--resist">0.5× 受到减半</span>
                          <div className="v2-dx-hl-orbs">
                            {helperAnalysis.defResist.length > 0 ? (
                              helperAnalysis.defResist.map((e) => (
                                <ElementOrbBadge key={e} element={e} size={25} />
                              ))
                            ) : (
                              <span className="v2-dx-hl-none">无抗性属性</span>
                            )}
                          </div>
                        </div>
                        <div className="v2-dx-helper-row">
                          <span className="v2-dx-hl-tag v2-dx-hl-tag--imm">只受 1 伤</span>
                          <div className="v2-dx-hl-orbs">
                            {helperAnalysis.defImmune.length > 0 ? (
                              helperAnalysis.defImmune.map((e) => (
                                <ElementOrbBadge key={e} element={e} size={25} />
                              ))
                            ) : (
                              <span className="v2-dx-hl-none">无免疫来袭</span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="v2-dx-helper-skills">
                        <div className="v2-dx-helper-samples-lbl">
                          {TYPE_META[helperType].fullName}招牌招式一览
                        </div>
                        <div className="v2-dx-helper-skills-grid">
                          {getSkillsByType(helperType)
                            .slice()
                            .sort((a, b) => b.power - a.power)
                            .slice(0, 3)
                            .map((sk) => (
                              <div
                                key={sk.id}
                                className="v2-dx-helper-sk-card"
                                style={getSunnyTile9SliceStyle(7, 5)}
                              >
                                <div className="v2-dx-helper-sk-top">
                                  <ElementOrbBadge element={sk.type} size={18} />
                                  <strong>{sk.name}</strong>
                                </div>
                                <span className="v2-dx-helper-sk-meta">
                                  {sk.category} · {sk.power > 0 ? `威力 ${sk.power}` : `PP ${sk.pp}`}
                                </span>
                              </div>
                            ))}
                        </div>
                      </div>
                      {TYPE_INNATE_NOTE[helperType] && (
                        <div className="v2-dx-innate-note">✦ {TYPE_INNATE_NOTE[helperType]}</div>
                      )}
                      <div className="v2-dx-tactic-tip">
                        <strong>✦ 实战配队要点：</strong>
                        {helperAnalysis.atkStrong.length > 0
                          ? `面对 ${helperAnalysis.atkStrong.map((t) => `${t}系`).join('、')} 可打出 2× 压制`
                          : '主打稳定等倍输出'}
                        {helperAnalysis.defWeak.length > 0
                          ? `；注意联防 ${helperAnalysis.defWeak.map((t) => `${t}系`).join('、')} 招式。`
                          : '；属性弱点极少，适合作为队伍联防核心。'}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Auxiliary Sub-Overlay 3: Combo Bonds Roster (`组合羁绊清单`) */}
          {activeOverlay === 'combos' && (
            <div
              className="v2-dx-sub-scrim"
              data-v2-dex-overlay="combos"
              onClick={(e) => {
                if (e.target === e.currentTarget) setActiveOverlay(null);
              }}
            >
              <div className="v2-dx-sub-sheet" style={getSunnyTile9SliceStyle(20, 14)}>
                <div className="v2-dx-sub-head">
                  <div className="v2-dx-sub-title-row">
                    <img
                      src={assetUrl('./assets/v2/battle/hud_star_gold.png')}
                      alt=""
                      className="v2-dx-sub-ic"
                      aria-hidden="true"
                    />
                    <h3>精灵组合羁绊</h3>
                    <span className="v2-dx-sub-progress">
                      已激活 <strong>{comboSummary.activeCount}</strong> / {COMBO_BONUSES.length} 组
                    </span>
                    <span className="v2-dx-sub-progress v2-dx-combo-total-pill">
                      总战力加成 <strong>+{comboSummary.totalBonusPower}</strong> / {comboSummary.maxBonusPower}
                    </span>
                  </div>
                  <div className="v2-dx-sub-actions">
                    <DexPill
                      label="返回图鉴"
                      tone="sky"
                      onClick={() => {
                        audio.playSfx('click');
                        setActiveOverlay(null);
                      }}
                    />
                  </div>
                </div>

                <div className="v2-dx-combos-wrap">
                  <div className="v2-dx-combo-grid">
                    {comboSummary.items.map(({ def, members, ownedMembers, missingCount, active }) => (
                      <div
                        key={def.id}
                        data-v2-dex-combo={def.id}
                        data-v2-dex-combo-active={active ? 'true' : 'false'}
                        className={`v2-dx-combo-card${active ? ' v2-dx-combo-card--active' : ''}`}
                        style={getSunnyTile9SliceStyle(12, 8)}
                      >
                        <div className="v2-dx-combo-head">
                          <div className="v2-dx-combo-title-group">
                            <strong>{def.name}</strong>
                            <span className="v2-dx-combo-power">+{def.bonusPower} 战力</span>
                          </div>
                          <span
                            className={`v2-dx-combo-state${active ? ' v2-dx-combo-state--on' : ''}`}
                          >
                            {active ? '已激活' : `差 ${missingCount} 只（${ownedMembers}/${members.length}）`}
                          </span>
                        </div>
                        <p className="v2-dx-combo-desc">{def.description}</p>
                        <div className="v2-dx-combo-members">
                          {members.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              className={`v2-dx-combo-member${m.owned ? ' v2-dx-combo-member--owned' : ''}`}
                              style={getSunnyTile9SliceStyle(8, 5)}
                              onClick={() => jumpToSpeciesId(m.id)}
                            >
                              <img
                                src={assetUrl(getSpriteAssetPath(m.id, false))}
                                alt={m.name}
                                className={`v2-dx-combo-sprite${m.owned ? '' : ' v2-dx-combo-sprite--missing'}`}
                                onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                              />
                              <span className="v2-dx-combo-member-name">{m.name}</span>
                              <span
                                className={`v2-dx-combo-member-tag${m.owned ? ' v2-dx-combo-member-tag--owned' : ''}`}
                              >
                                {m.owned ? '已拥有' : '未拥有'}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Auxiliary Sub-Overlay 2: Collection Milestones (`收集奖励`) */}
          {activeOverlay === 'milestones' && (
            <div
              className="v2-dx-sub-scrim"
              data-v2-dex-overlay="milestones"
              onClick={(e) => {
                if (e.target === e.currentTarget) setActiveOverlay(null);
              }}
            >
              <div className="v2-dx-sub-sheet" style={getSunnyTile9SliceStyle(20, 14)}>
                <div className="v2-dx-sub-head">
                  <div className="v2-dx-sub-title-row">
                    <img
                      src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')}
                      alt=""
                      className="v2-dx-sub-ic"
                      aria-hidden="true"
                    />
                    <h3>图鉴收集奖励</h3>
                    <span className="v2-dx-sub-progress">
                      当前已收服 <strong>{dexDisplay.ownedStandardCount}</strong> / {standardPlayableTotal} 种
                      {dexDisplay.ownedLimitedCount > 0 ? `（含限定 +${dexDisplay.ownedLimitedCount}）` : ''}
                    </span>
                  </div>
                  <div className="v2-dx-sub-actions">
                    {claimableMilestones.length >= 2 && (
                      <ActionPlateButton
                        tone="gold"
                        size="sm"
                        label={`一键领取 (${claimableMilestones.length})`}
                        onClick={handleClaimAllMilestones}
                      />
                    )}
                    <DexPill
                      label="返回图鉴"
                      tone="sky"
                      onClick={() => {
                        audio.playSfx('click');
                        setActiveOverlay(null);
                      }}
                    />
                  </div>
                </div>

                <div className="v2-dx-milestones-wrap">
                  <div className="v2-dx-ms-list">
                    {onClaimShinyBonus && (
                      <div
                        className={`v2-dx-ms-card${claimableShinyDelta > 0 ? ' v2-dx-ms-card--ready' : ''}`}
                        style={getSunnyTile9SliceStyle(11, 8)}
                      >
                        <div className="v2-dx-ms-left">
                          <div className="v2-dx-ms-head">
                            <strong>五品异色收藏赏金</strong>
                            <span className="v2-dx-ms-req">
                              已收藏 {shinyOwnedCount} 种 · 已领 {effectiveClaimedShinyCount} 种
                            </span>
                          </div>
                          <div className="v2-dx-ms-rewards">
                            <span className="v2-dx-ms-reward-pill">
                              <img
                                src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')}
                                alt=""
                                className="v2-dx-ms-ic"
                              />
                              每收藏 1 种五品异色 +5,000 珍珠
                            </span>
                          </div>
                        </div>
                        <div className="v2-dx-ms-right">
                          {claimableShinyDelta > 0 ? (
                            <ActionPlateButton
                              tone="gold"
                              size="sm"
                              label={`领取 +${(claimableShinyDelta * 5000).toLocaleString()}`}
                              dataAttrs={{ 'data-v2-dex-claim-shiny': 'true' }}
                              onClick={() => {
                                audio.playSfx('badge');
                                onClaimShinyBonus();
                              }}
                            />
                          ) : (
                            <div className="v2-dx-seal v2-dx-seal--done">
                              <span className="v2-dx-pill-art" aria-hidden="true">
                                <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-dx-pill-cap" />
                                <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-dx-pill-mid" />
                                <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-dx-pill-cap" />
                              </span>
                              <span className="v2-dx-seal-txt">
                                {shinyOwnedCount > 0 ? '✓ 已领齐' : '待收集'}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                    {V2_POKEDEX_MILESTONES.map((m) => {
                      const progress = Math.min(ownedCount, m.count);
                      const pct = Math.round((progress / m.count) * 100);
                      const claimed = claimedSet.has(m.count);
                      const canClaim = ownedCount >= m.count && !claimed;

                      return (
                        <div
                          key={m.count}
                          className={`v2-dx-ms-card${canClaim ? ' v2-dx-ms-card--ready' : ''}`}
                          style={getSunnyTile9SliceStyle(11, 8)}
                        >
                          <div className="v2-dx-ms-left">
                            <div className="v2-dx-ms-head">
                              <strong>{m.title}</strong>
                              <span className="v2-dx-ms-req">
                                收服 {progress} / {m.count} 种精灵
                              </span>
                            </div>
                            <div className="v2-dx-bar-track">
                              <div className="v2-dx-bar-fill" style={{ width: `${pct}%` }} />
                            </div>
                            <div className="v2-dx-ms-rewards">
                              <span className="v2-dx-ms-reward-pill">
                                <img
                                  src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')}
                                  alt=""
                                  className="v2-dx-ms-ic"
                                />
                                {m.pearls.toLocaleString()} 珍珠
                              </span>
                              {m.items.map((it) => {
                                const def = ITEMS[it.itemId];
                                return (
                                  <span key={it.itemId} className="v2-dx-ms-reward-pill">
                                    {def?.iconPath && (
                                      <img
                                        src={assetUrl(def.iconPath)}
                                        alt=""
                                        className="v2-dx-ms-ic"
                                      />
                                    )}
                                    {def?.name ?? it.itemId} ×{it.count}
                                  </span>
                                );
                              })}
                            </div>
                          </div>

                          <div className="v2-dx-ms-right">
                            {claimed ? (
                              <div className="v2-dx-seal v2-dx-seal--done">
                                <span className="v2-dx-pill-art" aria-hidden="true">
                                  <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-dx-pill-cap" />
                                  <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-dx-pill-mid" />
                                  <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-dx-pill-cap" />
                                </span>
                                <span className="v2-dx-seal-txt">✓ 已领取</span>
                              </div>
                            ) : canClaim ? (
                              <ActionPlateButton
                                tone="gold"
                                size="sm"
                                label="领取奖励"
                                dataAttrs={{ 'data-v2-dex-claim': String(m.count) }}
                                onClick={() => handleClaimMilestone(m)}
                              />
                            ) : (
                              <div className="v2-dx-seal v2-dx-seal--lock">
                                <span className="v2-dx-pill-art" aria-hidden="true">
                                  <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-dx-pill-cap" />
                                  <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-dx-pill-mid" />
                                  <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-dx-pill-cap" />
                                </span>
                                <span className="v2-dx-seal-txt">差 {m.count - progress} 种</span>
                              </div>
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
        </div>
      </div>
    </div>
  );
};
