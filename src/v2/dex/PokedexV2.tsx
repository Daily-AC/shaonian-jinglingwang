/**
 * Clean-Room V2 4.2 Sunlit Pokedex Handbook (`PokedexV2`).
 *
 * Faithful sunny shonen re-creation of 2013 `29_pokedex_ui.jpg` (Cell 08 of
 * `sheet_ref_pet_and_shops.jpg`):
 * - Tab 1 (`wiki`): 166 playable species with search, ownership/special/element filters,
 *   3×5 sunlit card grid, 6-axis sunny radar chart, OpticalSprite pedestal showcase with
 *   Normal / Shiny / Hurt posture toggles, interactive evolution chain & featured moves
 * - Tab 2 (`archive`): Full 462 historical archive (#001 ~ #488) with instant jump to playable entry
 * - Tab 3 (`helper`): Interactive 17-element type matchup calculator + innate status immunities
 * - Built-in Milestone Rewards sheet (`POKEDEX_MILESTONES`) claiming real pearls & items into `V2SaveState`
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ElementType, SpeciesDef, StatKey, Stats } from '../../data/types.ts';
import { FULL_DEX_ARCHIVE, FULL_DEX_TOTAL } from '../../data/fullDexArchive.ts';
import { getSkill, getSkillsByType } from '../../data/skills.ts';
import {
  ALL_SPECIES,
  getHurtSpriteAssetPath,
  getSpriteAssetPath,
  getSpriteShinyFilter,
  HURT_SPRITE_IDS,
  SPECIES,
} from '../../data/sprites.ts';
import { V3_BONUS_SHINY_PATCH } from '../../data/spritesV3Imported.ts';
import { ALL_TYPES, getTypeEffectiveness, TYPE_META } from '../../data/typeChart.ts';
import { ITEMS } from '../../data/world.ts';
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
  type V2SaveState,
} from '../runtime/v2SaveKernel.ts';
import './PokedexV2.css';

export type PokedexV2Tab = 'wiki' | 'archive' | 'helper' | 'milestones';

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
  onUpdateSave: (updater: (prev: V2SaveState) => V2SaveState) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

type OwnershipFilter = 'all' | 'owned' | 'unowned';
type SpecialFilter = 'all' | 'legend' | 'shiny' | 'hurt';

const FILTER_TYPES: ReadonlyArray<ElementType | 'ALL'> = ['ALL', ...ALL_TYPES];

const TYPE_INNATE_NOTE: Partial<Record<ElementType, string>> = {
  火: '火系天生免疫「烧伤」状态',
  草: '草系天生免疫「寄生」状态',
  毒: '毒系天生免疫「中毒」状态',
  钢: '钢系天生免疫「中毒」状态',
  冰: '冰系天生免疫「冰冻」状态',
  鬼: '鬼·火双系同时免疫「烧伤」与「入魔」',
};

const WIKI_PAGE_SIZE = 12;
const ARCHIVE_PAGE_SIZE = 24;

function buildEvoChain(sp: SpeciesDef): SpeciesDef[] {
  const group = ALL_SPECIES.filter((s) => s.baseStageId === sp.baseStageId);
  if (group.length <= 1) return [sp];
  const out: SpeciesDef[] = [];
  const seen = new Set<string>();
  const walk = (node: SpeciesDef | undefined) => {
    if (!node || seen.has(node.id)) return;
    seen.add(node.id);
    out.push(node);
    if (node.evolvesTo && SPECIES[node.evolvesTo]) walk(SPECIES[node.evolvesTo]);
    if (node.megaTo && SPECIES[node.megaTo]) walk(SPECIES[node.megaTo]);
  };
  walk(SPECIES[sp.baseStageId] ?? group[0]);
  for (const r of group) if (!seen.has(r.id)) out.push(r);
  return out;
}

function hasShinyArt(sp: SpeciesDef): boolean {
  return Boolean(sp.hasShinyAsset || V3_BONUS_SHINY_PATCH[sp.id]);
}

function hasHurtArt(sp: SpeciesDef): boolean {
  return HURT_SPRITE_IDS.has(sp.spriteKey) || HURT_SPRITE_IDS.has(sp.id);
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
      <span className="v2-dx-pill-dot" aria-label={`可领 ${badgeCount} 项`}>
        {badgeCount}
      </span>
    )}
  </button>
);

const DexRadarSvg: React.FC<{ baseStats: Stats; ratios: Stats }> = ({ baseStats, ratios }) => {
  const cx = 104;
  const cy = 84;
  const r = 52;
  const axes: ReadonlyArray<{ key: StatKey; label: string; angle: number }> = [
    { key: 'hp', label: '体力', angle: -Math.PI / 2 },
    { key: 'spatk', label: '特攻', angle: -Math.PI / 6 },
    { key: 'spdef', label: '特防', angle: Math.PI / 6 },
    { key: 'spd', label: '速度', angle: Math.PI / 2 },
    { key: 'def', label: '防御', angle: (5 * Math.PI) / 6 },
    { key: 'atk', label: '攻击', angle: (-5 * Math.PI) / 6 },
  ];
  const pt = (ang: number, f: number): [number, number] => [
    cx + Math.cos(ang) * r * f,
    cy + Math.sin(ang) * r * f,
  ];
  const rings = [1, 0.66, 0.34].map((frac) =>
    axes.map((a) => pt(a.angle, frac).map((v) => v.toFixed(1)).join(',')).join(' '),
  );
  const poly = axes
    .map((a) => pt(a.angle, Math.max(0.24, Math.min(1, ratios[a.key] ?? 0.55))).map((v) => v.toFixed(1)).join(','))
    .join(' ');

  return (
    <svg viewBox="0 0 208 170" className="v2-dx-radar-svg" role="img" aria-label="种族六维分布">
      <defs>
        <linearGradient id="v2DxRadarGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.64" />
          <stop offset="100%" stopColor="#2563EB" stopOpacity="0.42" />
        </linearGradient>
      </defs>
      {rings.map((pts, i) => (
        <polygon
          key={i}
          points={pts}
          fill={i === 0 ? 'rgba(255, 245, 214, 0.72)' : 'none'}
          stroke={i === 0 ? '#D49A3A' : 'rgba(196, 146, 62, 0.45)'}
          strokeWidth={i === 0 ? 1.6 : 1}
        />
      ))}
      {axes.map((a) => {
        const [x, y] = pt(a.angle, 1);
        return <line key={a.key} x1={cx} y1={cy} x2={x} y2={y} stroke="rgba(196, 146, 62, 0.42)" strokeWidth="1" />;
      })}
      <polygon points={poly} fill="url(#v2DxRadarGrad)" stroke="#0284C7" strokeWidth="2" strokeLinejoin="round" />
      {axes.map((a) => {
        const frac = Math.max(0.24, Math.min(1, ratios[a.key] ?? 0.55));
        const [dx, dy] = pt(a.angle, frac);
        const [lx, ly] = pt(a.angle, 1.38);
        return (
          <g key={a.key}>
            <circle cx={dx} cy={dy} r="3.2" fill="#FFB800" stroke="#3E1F0D" strokeWidth="1.2" />
            <text x={lx} y={ly - 3} textAnchor="middle" className="v2-dx-radar-lbl">
              {a.label}
            </text>
            <text x={lx} y={ly + 10} textAnchor="middle" className="v2-dx-radar-val">
              {baseStats[a.key]}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

export const PokedexV2: React.FC<PokedexV2Props> = ({
  save,
  initialTab = 'wiki',
  onUpdateSave,
  onToast,
  onClose,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [tab, setTab] = useState<PokedexV2Tab>(initialTab);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<ElementType | 'ALL'>('ALL');
  const [ownerFilter, setOwnerFilter] = useState<OwnershipFilter>('all');
  const [specialFilter, setSpecialFilter] = useState<SpecialFilter>('all');
  const [wikiPage, setWikiPage] = useState(1);
  const [selectedSpeciesId, setSelectedSpeciesId] = useState<string>('huobaotu');
  const [showShiny, setShowShiny] = useState(false);
  const [showHurt, setShowHurt] = useState(false);

  // Archive tab state
  const [archiveQuery, setArchiveQuery] = useState('');
  const [archiveType, setArchiveType] = useState<ElementType | 'ALL'>('ALL');
  const [archivePage, setArchivePage] = useState(1);

  // Helper tab state
  const [helperType, setHelperType] = useState<ElementType>('火');

  useEffect(() => {
    audio.playSfx('pageFlip');
  }, []);

  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-pokedex-esc', true, onClose, 78);

  const caughtSet = useMemo(() => new Set(save.caughtSpecies), [save.caughtSpecies]);
  const seenSet = useMemo(() => new Set(save.seenSpecies), [save.seenSpecies]);
  const claimedSet = useMemo(() => {
    const out = new Set<number>();
    for (const m of V2_POKEDEX_MILESTONES) {
      if (save.flags[`dex_milestone_${m.count}`]) out.add(m.count);
    }
    return out;
  }, [save.flags]);

  const claimableMilestoneCount = useMemo(
    () =>
      V2_POKEDEX_MILESTONES.filter(
        (m) => save.caughtSpecies.length >= m.count && !claimedSet.has(m.count),
      ).length,
    [save.caughtSpecies.length, claimedSet],
  );

  const filteredWiki = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ALL_SPECIES.filter((sp) => {
      if (typeFilter !== 'ALL' && !sp.types.includes(typeFilter)) return false;
      if (ownerFilter === 'owned' && !caughtSet.has(sp.id)) return false;
      if (ownerFilter === 'unowned' && caughtSet.has(sp.id)) return false;
      if (specialFilter === 'legend' && !sp.isLegendary) return false;
      if (specialFilter === 'shiny' && !hasShinyArt(sp)) return false;
      if (specialFilter === 'hurt' && !hasHurtArt(sp)) return false;
      if (q) {
        const dexStr = String(sp.dexId);
        if (!sp.name.toLowerCase().includes(q) && !dexStr.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => a.dexId - b.dexId);
  }, [query, typeFilter, ownerFilter, specialFilter, caughtSet]);

  const wikiTotalPages = Math.max(1, Math.ceil(filteredWiki.length / WIKI_PAGE_SIZE));
  const clampedWikiPage = Math.min(wikiPage, wikiTotalPages);
  const wikiPageItems = filteredWiki.slice(
    (clampedWikiPage - 1) * WIKI_PAGE_SIZE,
    clampedWikiPage * WIKI_PAGE_SIZE,
  );

  const activeSpecies = useMemo(() => {
    if (SPECIES[selectedSpeciesId]) return SPECIES[selectedSpeciesId]!;
    return filteredWiki[0] ?? ALL_SPECIES[0]!;
  }, [selectedSpeciesId, filteredWiki]);

  const evoChain = useMemo(() => buildEvoChain(activeSpecies), [activeSpecies]);
  const featuredSkills = useMemo(() => {
    const picks = activeSpecies.learnset.slice(-2).reverse();
    return picks.map((l) => getSkill(l.skillId));
  }, [activeSpecies]);

  const filteredArchive = useMemo(() => {
    const q = archiveQuery.trim().toLowerCase();
    return FULL_DEX_ARCHIVE.filter((entry) => {
      if (archiveType !== 'ALL' && !entry.types.includes(archiveType)) return false;
      if (q) {
        const idStr = String(entry.id);
        if (!entry.name.toLowerCase().includes(q) && !idStr.includes(q) && !entry.note.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [archiveQuery, archiveType]);

  const archiveTotalPages = Math.max(1, Math.ceil(filteredArchive.length / ARCHIVE_PAGE_SIZE));
  const clampedArchivePage = Math.min(archivePage, archiveTotalPages);
  const archivePageItems = filteredArchive.slice(
    (clampedArchivePage - 1) * ARCHIVE_PAGE_SIZE,
    clampedArchivePage * ARCHIVE_PAGE_SIZE,
  );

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
    if (save.caughtSpecies.length < m.count || claimedSet.has(m.count)) return;
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      if (next.flags[`dex_milestone_${m.count}`]) return prev;
      next.flags[`dex_milestone_${m.count}`] = true;
      next.pearls += m.pearls;
      for (const it of m.items) {
        next.items[it.itemId] = (next.items[it.itemId] ?? 0) + it.count;
      }
      return next;
    });
    audio.playSfx('badge');
    onToast(`领取图鉴里程碑【${m.title}】！获赠 ${m.summary}！`);
  };

  // Resolve showcase image (normal / shiny / hurt) cleanly
  const showcaseHurt = showHurt && hasHurtArt(activeSpecies);
  const hurtPath = showcaseHurt ? getHurtSpriteAssetPath(activeSpecies.id, showShiny) : null;
  const bonusShiny = showShiny ? V3_BONUS_SHINY_PATCH[activeSpecies.id] : undefined;
  const showcaseSrc = hurtPath
    ? hurtPath
    : bonusShiny
      ? bonusShiny.shinyPath
      : getSpriteAssetPath(activeSpecies.id, showShiny);
  const showcaseFilter = hurtPath || bonusShiny ? undefined : getSpriteShinyFilter(activeSpecies.id, showShiny);

  return (
    <div
      ref={rootRef}
      className="v2-dx-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="精灵宝典"
      data-v2-screen="pokedex"
      data-v2-dex-tab={tab}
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
          <h2 className="v2-dx-ribbon-title">462 精灵宝典</h2>
        </div>

        {/* Breakout Painted Close Button */}
        <button
          type="button"
          className="v2-dx-close-btn"
          aria-label="关闭精灵宝典"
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
        <div className="v2-dx-board" style={getSunnyTile9SliceStyle(24, 18)}>
          {/* Top Navigation Strip: 4 Painted Tabs + Collection Progress Summary */}
          <div className="v2-dx-nav-bar">
            <div className="v2-dx-tabs" role="tablist" aria-label="图鉴分栏">
              <DexPill
                label={`精灵百科 (${ALL_SPECIES.length})`}
                active={tab === 'wiki'}
                onClick={() => {
                  audio.playSfx('click');
                  setTab('wiki');
                }}
                dataAttr={{ 'data-v2-dex-tab-btn': 'wiki' }}
              />
              <DexPill
                label={`历史全典 (${FULL_DEX_TOTAL})`}
                active={tab === 'archive'}
                onClick={() => {
                  audio.playSfx('click');
                  setTab('archive');
                }}
                dataAttr={{ 'data-v2-dex-tab-btn': 'archive' }}
              />
              <DexPill
                label="属性克制助手"
                active={tab === 'helper'}
                onClick={() => {
                  audio.playSfx('click');
                  setTab('helper');
                }}
                dataAttr={{ 'data-v2-dex-tab-btn': 'helper' }}
              />
              <DexPill
                label="收集里程碑"
                active={tab === 'milestones'}
                badgeCount={claimableMilestoneCount}
                onClick={() => {
                  audio.playSfx('click');
                  setTab('milestones');
                }}
                dataAttr={{ 'data-v2-dex-tab-btn': 'milestones' }}
              />
            </div>

            <div className="v2-dx-progress-badge">
              <span>已收服 <strong>{save.caughtSpecies.length}</strong> / {ALL_SPECIES.length}</span>
              <span>·</span>
              <span>已遇见 <strong>{save.seenSpecies.length}</strong></span>
            </div>
          </div>

          {/* TAB 1: Playable Species Encyclopedia (Faithful 2013 Cell 08!) */}
          {tab === 'wiki' && (
            <div className="v2-dx-wiki-wrap">
              {/* Airy 2-Row Filter Bar */}
              <div className="v2-dx-filter-block">
                <div className="v2-dx-filter-row">
                  <div className="v2-dx-search">
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-dx-pill-cap" aria-hidden="true" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-dx-pill-mid" aria-hidden="true" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-dx-pill-cap" aria-hidden="true" />
                    <input
                      type="text"
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setWikiPage(1);
                      }}
                      placeholder="搜精灵名 / 图鉴号"
                      aria-label="搜索图鉴精灵"
                      className="v2-dx-search-input"
                    />
                  </div>

                  <div className="v2-dx-chip-group">
                    {(
                      [
                        { k: 'all', l: '全部' },
                        { k: 'owned', l: '已收服' },
                        { k: 'unowned', l: '未收服' },
                      ] as const
                    ).map((o) => (
                      <DexPill
                        key={o.k}
                        label={o.l}
                        active={ownerFilter === o.k}
                        onClick={() => {
                          audio.playSfx('click');
                          setOwnerFilter(o.k);
                          setWikiPage(1);
                        }}
                      />
                    ))}
                  </div>

                  <div className="v2-dx-chip-group">
                    {(
                      [
                        { k: 'all', l: '不限题材' },
                        { k: 'legend', l: '传说神兽' },
                        { k: 'shiny', l: '异色立绘' },
                        { k: 'hurt', l: '残血姿态' },
                      ] as const
                    ).map((s) => (
                      <DexPill
                        key={s.k}
                        label={s.l}
                        active={specialFilter === s.k}
                        tone="sky"
                        onClick={() => {
                          audio.playSfx('click');
                          setSpecialFilter(s.k);
                          setWikiPage(1);
                        }}
                      />
                    ))}
                  </div>
                </div>

                <div className="v2-dx-filter-row v2-dx-filter-row--elements">
                  {FILTER_TYPES.map((el) => (
                    <DexPill
                      key={el}
                      label={el === 'ALL' ? '全系' : el}
                      active={typeFilter === el}
                      compact
                      onClick={() => {
                        audio.playSfx('click');
                        setTypeFilter(el);
                        setWikiPage(1);
                      }}
                    />
                  ))}
                </div>
              </div>

              {/* 2-Column Split: 3x5 Grid Left + Hero Showcase Right */}
              <div className="v2-dx-wiki-body">
                <div className="v2-dx-grid-pane">
                  <div className="v2-dx-card-grid">
                    {wikiPageItems.map((sp) => {
                      const owned = caughtSet.has(sp.id);
                      const seen = seenSet.has(sp.id) || owned;
                      const isSel = activeSpecies.id === sp.id;
                      return (
                        <button
                          key={sp.id}
                          type="button"
                          data-v2-dex-species={sp.id}
                          className={`v2-dx-species-card${isSel ? ' v2-dx-species-card--sel' : ''}`}
                          style={getSunnyTile9SliceStyle(10, 7)}
                          onClick={() => {
                            audio.playSfx('click');
                            setSelectedSpeciesId(sp.id);
                            setShowShiny(false);
                            setShowHurt(false);
                          }}
                        >
                          <div className="v2-dx-card-top">
                            <span className="v2-dx-card-num">
                              #{String(sp.dexId).padStart(3, '0')}
                            </span>
                            {owned ? (
                              <span className="v2-dx-owned-tag">已收</span>
                            ) : seen ? (
                              <span className="v2-dx-seen-tag">见过</span>
                            ) : null}
                          </div>
                          <img
                            src={assetUrl(getSpriteAssetPath(sp.id, false))}
                            alt={sp.name}
                            className={`v2-dx-card-img${!seen ? ' v2-dx-card-img--unseen' : ''}`}
                            onError={(e) => {
                              applyLocalAssetFallback(e.currentTarget);
                            }}
                          />
                          <span className="v2-dx-card-name">{sp.name}</span>
                        </button>
                      );
                    })}
                  </div>

                  {wikiTotalPages > 1 && (
                    <div className="v2-dx-pager">
                      {clampedWikiPage > 1 && (
                        <DexPill
                          label="‹ 上一页"
                          onClick={() => {
                            audio.playSfx('click');
                            setWikiPage((p) => Math.max(1, p - 1));
                          }}
                        />
                      )}
                      <span className="v2-dx-page-info">
                        第 {clampedWikiPage} / {wikiTotalPages} 页
                      </span>
                      {clampedWikiPage < wikiTotalPages && (
                        <DexPill
                          label="下一页 ›"
                          onClick={() => {
                            audio.playSfx('click');
                            setWikiPage((p) => Math.min(wikiTotalPages, p + 1));
                          }}
                        />
                      )}
                    </div>
                  )}
                </div>

                {/* Right Species Showcase Folio (Exact 2013 Cell 08 Hierarchy!) */}
                <div className="v2-dx-detail-pane" style={getSunnyTile9SliceStyle(16, 12)}>
                  <div className="v2-dx-detail-head">
                    <div className="v2-dx-detail-title">
                      <span className="v2-dx-detail-num">
                        No.{String(activeSpecies.dexId).padStart(3, '0')}
                      </span>
                      <h3>{activeSpecies.name}</h3>
                      <span className="v2-dx-detail-tier">{activeSpecies.starTier.label}</span>
                      <div className="v2-dx-detail-orbs">
                        {activeSpecies.types.map((t) => (
                          <ElementOrbBadge key={t} element={t} size={26} />
                        ))}
                      </div>
                    </div>

                    <div className="v2-dx-form-toggles">
                      <DexPill
                        label="普通"
                        active={!showShiny && !showHurt}
                        dataAttr={{ 'data-v2-dex-posture': 'normal' }}
                        onClick={() => {
                          audio.playSfx('click');
                          setShowShiny(false);
                          setShowHurt(false);
                        }}
                      />
                      <DexPill
                        label="异色"
                        active={showShiny}
                        dataAttr={{ 'data-v2-dex-posture': 'shiny' }}
                        onClick={() => {
                          audio.playSfx('click');
                          setShowShiny((v) => !v);
                        }}
                      />
                      {hasHurtArt(activeSpecies) && (
                        <DexPill
                          label="残血"
                          active={showHurt}
                          tone="sky"
                          dataAttr={{ 'data-v2-dex-posture': 'hurt' }}
                          onClick={() => {
                            audio.playSfx('click');
                            setShowHurt((v) => !v);
                          }}
                        />
                      )}
                    </div>
                  </div>

                  {/* Upper Split: 6-Axis Radar Left + Hero Pedestal Showcase Right */}
                  <div className="v2-dx-showcase-split">
                    <div className="v2-dx-radar-box">
                      <DexRadarSvg
                        baseStats={activeSpecies.baseStats}
                        ratios={activeSpecies.radarRatios}
                      />
                    </div>
                    <div className="v2-dx-stage-box">
                      <div className="v2-dx-stage-halo" aria-hidden="true" />
                      <img
                        src={assetUrl(resolveV2PedestalPath(activeSpecies.types[0]))}
                        alt=""
                        className="v2-dx-stage-pedestal"
                        aria-hidden="true"
                      />
                      <img
                        src={assetUrl(showcaseSrc)}
                        alt={activeSpecies.name}
                        className="v2-dx-stage-sprite"
                        style={showcaseFilter ? { filter: showcaseFilter } : undefined}
                        onError={(e) => {
                          applyLocalAssetFallback(e.currentTarget);
                        }}
                      />
                    </div>
                  </div>

                  {/* Evolution Chain Strip */}
                  <div className="v2-dx-evo-bar">
                    <span className="v2-dx-evo-lbl">进化链</span>
                    <div className="v2-dx-evo-nodes">
                      {evoChain.map((node, i) => (
                        <React.Fragment key={node.id}>
                          {i > 0 && <span className="v2-dx-evo-arrow">▸</span>}
                          <button
                            type="button"
                            className={`v2-dx-evo-chip${node.id === activeSpecies.id ? ' v2-dx-evo-chip--cur' : ''}`}
                            onClick={() => {
                              audio.playSfx('click');
                              setSelectedSpeciesId(node.id);
                            }}
                          >
                            <img
                              src={assetUrl(getSpriteAssetPath(node.id, false))}
                              alt=""
                              className="v2-dx-evo-thumb"
                            />
                            <span>{node.name}</span>
                          </button>
                        </React.Fragment>
                      ))}
                    </div>
                  </div>

                  {/* Bio, Obtain Tip & 2 Signature Skills */}
                  <div className="v2-dx-lore-footer">
                    <div className="v2-dx-lore-text-col">
                      <div className="v2-dx-lore-meta">
                        身高 {activeSpecies.heightM}m · 体重 {activeSpecies.weightKg}kg · 推荐性格{' '}
                        <strong>{activeSpecies.recommendedNature}</strong>
                      </div>
                      <p className="v2-dx-lore-bio">{activeSpecies.bio}</p>
                      <div className="v2-dx-lore-obtain">获取：{activeSpecies.obtainTip}</div>
                    </div>

                    <div className="v2-dx-sig-skills">
                      <span className="v2-dx-sig-lbl">招牌招式</span>
                      {featuredSkills.map((sk) => (
                        <div key={sk.id} className="v2-dx-sig-row">
                          <ElementOrbBadge element={sk.type} size={22} />
                          <strong>{sk.name}</strong>
                          <span className="v2-dx-sig-pwr">威力 {sk.power > 0 ? sk.power : '变化'}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: Full 462 Historical Archive (#001 ~ #488) */}
          {tab === 'archive' && (
            <div className="v2-dx-archive-wrap">
              <div className="v2-dx-filter-block">
                <div className="v2-dx-filter-row">
                  <div className="v2-dx-search">
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-dx-pill-cap" aria-hidden="true" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-dx-pill-mid" aria-hidden="true" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-dx-pill-cap" aria-hidden="true" />
                    <input
                      type="text"
                      value={archiveQuery}
                      onChange={(e) => {
                        setArchiveQuery(e.target.value);
                        setArchivePage(1);
                      }}
                      placeholder="搜全典 462 条精灵 / 编号"
                      aria-label="搜索462历史图鉴"
                      className="v2-dx-search-input"
                    />
                  </div>
                  <span className="v2-dx-archive-hint">
                    共匹配 {filteredArchive.length} 条记录
                  </span>
                </div>
                <div className="v2-dx-filter-row v2-dx-filter-row--elements">
                  {FILTER_TYPES.map((el) => (
                    <DexPill
                      key={el}
                      label={el === 'ALL' ? '全系' : el}
                      active={archiveType === el}
                      compact
                      onClick={() => {
                        audio.playSfx('click');
                        setArchiveType(el);
                        setArchivePage(1);
                      }}
                    />
                  ))}
                </div>
              </div>

              <div className="v2-dx-archive-grid">
                {archivePageItems.map((entry) => {
                  const playable = entry.playableKey ? SPECIES[entry.playableKey] : undefined;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      className={`v2-dx-arch-card${playable ? ' v2-dx-arch-card--live' : ''}`}
                      style={getSunnyTile9SliceStyle(10, 7)}
                      disabled={!playable}
                      onClick={() => {
                        if (!playable) return;
                        audio.playSfx('click');
                        setSelectedSpeciesId(playable.id);
                        setTab('wiki');
                      }}
                    >
                      <div className="v2-dx-arch-top">
                        <span className="v2-dx-card-num">#{String(entry.id).padStart(3, '0')}</span>
                        <ElementOrbBadge element={entry.types[0]} size={20} />
                      </div>
                      <div className="v2-dx-arch-mid">
                        {playable ? (
                          <img
                            src={assetUrl(getSpriteAssetPath(playable.id, false))}
                            alt={entry.name}
                            className="v2-dx-arch-thumb"
                          />
                        ) : (
                          <span className="v2-dx-arch-star">{entry.star}</span>
                        )}
                        <div className="v2-dx-arch-info">
                          <strong>{entry.name}</strong>
                          <span>{playable ? '已实装 · 点看详情' : entry.note !== '-' ? entry.note : '历史原典'}</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {archiveTotalPages > 1 && (
                <div className="v2-dx-pager">
                  {clampedArchivePage > 1 && (
                    <DexPill
                      label="‹ 上一页"
                      onClick={() => {
                        audio.playSfx('click');
                        setArchivePage((p) => Math.max(1, p - 1));
                      }}
                    />
                  )}
                  <span className="v2-dx-page-info">
                    第 {clampedArchivePage} / {archiveTotalPages} 页（共 {filteredArchive.length} 条）
                  </span>
                  {clampedArchivePage < archiveTotalPages && (
                    <DexPill
                      label="下一页 ›"
                      onClick={() => {
                        audio.playSfx('click');
                        setArchivePage((p) => Math.min(archiveTotalPages, p + 1));
                      }}
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: Interactive 17-Type Matchup Helper */}
          {tab === 'helper' && (
            <div className="v2-dx-helper-wrap">
              <div className="v2-dx-helper-picker" role="group" aria-label="选择查询属性">
                {ALL_TYPES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`v2-dx-type-btn${helperType === t ? ' v2-dx-type-btn--sel' : ''}`}
                    style={getSunnyTile9SliceStyle(8, 6)}
                    onClick={() => {
                      audio.playSfx('click');
                      setHelperType(t);
                    }}
                  >
                    <ElementOrbBadge element={t} size={32} />
                    <span>{TYPE_META[t].fullName}</span>
                  </button>
                ))}
              </div>

              <div className="v2-dx-helper-panels">
                <div className="v2-dx-helper-card" style={getSunnyTile9SliceStyle(16, 12)}>
                  <div className="v2-dx-helper-head">
                    <ElementOrbBadge element={helperType} size={32} />
                    <h3>{TYPE_META[helperType].fullName} · 进攻相性</h3>
                  </div>
                  <div className="v2-dx-helper-rows">
                    <div className="v2-dx-helper-row">
                      <span className="v2-dx-hl-tag v2-dx-hl-tag--strong">2× 效果拔群</span>
                      <div className="v2-dx-hl-orbs">
                        {helperAnalysis.atkStrong.length > 0 ? (
                          helperAnalysis.atkStrong.map((e) => (
                            <ElementOrbBadge key={e} element={e} size={28} />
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
                            <ElementOrbBadge key={e} element={e} size={28} />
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
                            <ElementOrbBadge key={e} element={e} size={28} />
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
                            <ElementOrbBadge key={p.type} element={p.type} size={24} />
                          ))
                        ) : (
                          <span className="v2-dx-hl-none">全系等倍覆盖</span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="v2-dx-helper-samples">
                    <div className="v2-dx-helper-samples-lbl">
                      {TYPE_META[helperType].fullName}代表精灵（点看档案）
                    </div>
                    <div className="v2-dx-helper-samples-grid">
                      {ALL_SPECIES.filter((sp) => sp.types.includes(helperType))
                        .slice(0, 4)
                        .map((sp) => (
                          <button
                            key={sp.id}
                            type="button"
                            className="v2-dx-sample-chip"
                            style={getSunnyTile9SliceStyle(8, 6)}
                            onClick={() => {
                              audio.playSfx('click');
                              setSelectedSpeciesId(sp.id);
                              setShowShiny(false);
                              setShowHurt(false);
                              setTab('wiki');
                            }}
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

                <div className="v2-dx-helper-card" style={getSunnyTile9SliceStyle(16, 12)}>
                  <div className="v2-dx-helper-head">
                    <ElementOrbBadge element={helperType} size={32} />
                    <h3>{TYPE_META[helperType].fullName} · 防守弱点与抗性</h3>
                  </div>
                  <div className="v2-dx-helper-rows">
                    <div className="v2-dx-helper-row">
                      <span className="v2-dx-hl-tag v2-dx-hl-tag--danger">2× 怕被克制</span>
                      <div className="v2-dx-hl-orbs">
                        {helperAnalysis.defWeak.length > 0 ? (
                          helperAnalysis.defWeak.map((e) => (
                            <ElementOrbBadge key={e} element={e} size={28} />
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
                            <ElementOrbBadge key={e} element={e} size={28} />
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
                            <ElementOrbBadge key={e} element={e} size={28} />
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
                              <ElementOrbBadge element={sk.type} size={20} />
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
          )}

          {/* TAB 4: Collection Milestones & Real Reward Claiming */}
          {tab === 'milestones' && (
            <div className="v2-dx-milestones-wrap">
              <div className="v2-dx-ms-list">
                {V2_POKEDEX_MILESTONES.map((m) => {
                  const progress = Math.min(save.caughtSpecies.length, m.count);
                  const pct = Math.round((progress / m.count) * 100);
                  const claimed = claimedSet.has(m.count);
                  const canClaim = save.caughtSpecies.length >= m.count && !claimed;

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
                            <span className="v2-dx-seal-txt">待达成 · 差 {m.count - progress} 种</span>
                          </div>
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
  );
};
