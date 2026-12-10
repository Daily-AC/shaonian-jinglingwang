import React, { useEffect, useMemo, useState } from 'react';
import { FULL_DEX_ARCHIVE, FULL_DEX_TOTAL } from '../data/fullDexArchive.ts';
import { ALL_SPECIES, SPECIES, getSpecies, getSpriteAssetPath, getSpriteShinyFilter } from '../data/sprites.ts';
import { V3_BONUS_SHINY_PATCH } from '../data/spritesV3Imported.ts';
import { ALL_TYPES, CORE_TYPES_16, TYPE_MATRIX, TYPE_META } from '../data/typeChart.ts';
import type { ElementType, SpeciesDef } from '../data/types.ts';
import { ITEMS } from '../data/world.ts';
import { audio } from '../engine/audio.ts';
import {
  CrownStrip,
  FlashModal,
  GhibliSelect,
  HURT_SPRITE_IDS,
  ItemSpriteIcon,
  PearlDot,
  SHINY_HURT_SPRITE_IDS,
} from './FlashChrome.tsx';
import { StarTierBadge, StatRadarChart } from './Icons.tsx';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import '../styles/wave24-2013.css';

export interface PokedexMilestone {
  count: number;
  title: string;
  pearls: number;
  items: Array<{ itemId: string; count: number }>;
  summary: string;
}

export const POKEDEX_MILESTONES: readonly PokedexMilestone[] = [
  { count: 3, title: '初识趣丸岛', pearls: 2500, items: [{ itemId: 'ball_great', count: 5 }], summary: '2,500 珍珠 + 高级球 ×5' },
  { count: 8, title: '精灵收集家', pearls: 6000, items: [{ itemId: 'ball_ultra', count: 5 }, { itemId: 'donut_mid', count: 3 }], summary: '6,000 珍珠 + 超级球 ×5 + 中甜甜圈 ×3' },
  { count: 15, title: '生态区常客', pearls: 12000, items: [{ itemId: 'quality_capsule', count: 1 }], summary: '12,000 珍珠 + 品质胶囊 ×1' },
  { count: 25, title: '图鉴研究员', pearls: 20000, items: [{ itemId: 'quality_capsule', count: 1 }, { itemId: 'ball_master', count: 1 }], summary: '20,000 珍珠 + 品质胶囊 ×1 + 大师球 ×1' },
  { count: 40, title: '少年精灵王', pearls: 45000, items: [{ itemId: 'quality_capsule', count: 2 }, { itemId: 'ball_master', count: 2 }, { itemId: 'mega_core', count: 1 }], summary: '45,000 珍珠 + 品质胶囊 ×2 + 大师球 ×2 + 超进化晶核 ×1' },
] as const;

export type DexTab = 'wiki' | 'archive' | 'helper';
type OwnershipFilter = 'all' | 'owned' | 'unowned';
type WikiFilterChip = 'all' | 'legend' | 'sanguo' | 'shiny' | 'hurt';
type MetalFilter = 'all' | 'bronze' | 'silver' | 'gold';

export interface PokedexModalProps {
  seenIds: string[];
  caughtIds: string[];
  claimedMilestones: number[];
  onClaimMilestone: (milestone: PokedexMilestone) => void;
  onClose: () => void;
  leadType?: ElementType;
  initialTab?: DexTab;
  /** V3 optional 5P shiny collection reward hooks (backward-compatible) */
  ownedShinySpeciesIds?: string[];
  claimedShinyCount?: number;
  onClaimShinyBonus?: () => void;
}

const WIKI_PAGE_SIZE = 18; // 3 cols × 6 rows — keeps DOM ultra-light (< 600 nodes!)
const ARCHIVE_PAGE_SIZE = 30;
const SHINY_BONUS_PEARLS = 5000;

const SANGUO_IDS = new Set(['zhugeliang', 'simayi']);
const SANGUO_REGEX = /三国|诸葛|司马|赵云|赵子龙|关羽|张飞|吕布|刘备|曹操|周瑜|貂蝉|孙权|马超|黄忠/;

const isThreeKingdomsSpecies = (sp: SpeciesDef): boolean =>
  SANGUO_IDS.has(sp.id) || SANGUO_REGEX.test(sp.name) || SANGUO_REGEX.test(sp.bio);

const hasRealShinyArt = (sp: SpeciesDef): boolean =>
  Boolean(sp.hasShinyAsset || V3_BONUS_SHINY_PATCH[sp.id]);

const hasRealHurtArt = (sp: SpeciesDef): boolean =>
  HURT_SPRITE_IDS.has(sp.spriteKey) || HURT_SPRITE_IDS.has(sp.id);

const TYPE_INNATE_NOTE: Partial<Record<ElementType, string>> = {
  火: '火系伙伴天生免疫「烧伤」状态',
  草: '草系伙伴天生免疫「寄生」状态',
  毒: '毒系伙伴天生免疫「中毒」状态',
  钢: '钢系伙伴天生免疫「中毒」状态',
  冰: '冰系伙伴天生免疫「冰冻」状态',
  鬼: '鬼·火双系伙伴同时免疫「烧伤」与「入魔」',
};

const fmtDex = (n: number) => `#${String(n).padStart(3, '0')}`;

function buildEvolutionChain(sp: SpeciesDef): SpeciesDef[] {
  const sameBase = ALL_SPECIES.filter((s) => s.baseStageId === sp.baseStageId);
  if (sameBase.length <= 1) return [sp];
  const ordered: SpeciesDef[] = [];
  const visited = new Set<string>();
  const walk = (node: SpeciesDef | undefined) => {
    if (!node || visited.has(node.id)) return;
    visited.add(node.id);
    ordered.push(node);
    if (node.evolvesTo && SPECIES[node.evolvesTo]) walk(SPECIES[node.evolvesTo]);
    if (node.megaTo && SPECIES[node.megaTo]) walk(SPECIES[node.megaTo]);
  };
  walk(SPECIES[sp.baseStageId] ?? sameBase[0]);
  for (const rest of sameBase) if (!visited.has(rest.id)) ordered.push(rest);
  return ordered;
}

const ElementBadge: React.FC<{ type: ElementType; size?: 'sm' | 'md' | 'lg'; showFull?: boolean }> = ({
  type,
  size = 'md',
  showFull = false,
}) => {
  const m = TYPE_META[type];
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        whiteSpace: 'nowrap',
        padding: size === 'sm' ? '1px 6px' : size === 'lg' ? '4px 12px' : '2px 9px',
        minWidth: size === 'sm' ? 24 : size === 'lg' ? 46 : 30,
        borderRadius: size === 'lg' ? 8 : 6,
        fontSize: size === 'lg' ? 14 : 12,
        fontWeight: 900,
        lineHeight: 1.25,
        background: `linear-gradient(180deg, ${m.highlight} 0%, ${m.bg} 55%, ${m.border} 100%)`,
        border: '1.8px solid #1B0904',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.45), 0 1.5px 0 #1B0904',
        color: m.text,
        textShadow: '0 1px 1px rgba(0,0,0,0.75)',
      }}
    >
      {showFull ? m.fullName : m.short}
    </span>
  );
};

const DexSpriteStageImg: React.FC<{
  species: SpeciesDef;
  isShiny: boolean;
  isHurt: boolean;
  maxSize: number;
}> = ({ species, isShiny, isHurt, maxSize }) => {
  const activeKey = `${species.id}:${isShiny ? 's' : 'n'}:${isHurt ? 'h' : 'i'}`;
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const fallback = failedKey === activeKey;

  const key = species.spriteKey;
  const hasHurt = hasRealHurtArt(species);
  const bonusShiny = V3_BONUS_SHINY_PATCH[species.id];

  let src = getSpriteAssetPath(species.id, isShiny);
  let tint = getSpriteShinyFilter(species.id, isShiny, fallback);

  if (isHurt && hasHurt && !fallback) {
    if (isShiny && SHINY_HURT_SPRITE_IDS.has(key)) {
      src = `./assets/sprites/${key}_shiny_hurt.png`;
      tint = undefined;
    } else {
      src = `./assets/sprites/${key}_hurt.png`;
      // Never stack CSS hue-rotate onto a non-shiny _hurt.png
      tint = undefined;
    }
  } else if (isShiny && bonusShiny && !fallback) {
    src = bonusShiny.shinyPath;
    tint = undefined;
  } else if (fallback) {
    src = `./assets/sprites/${key}.png`;
    tint = getSpriteShinyFilter(species.id, isShiny, true);
  }
  const drop = 'drop-shadow(0 6px 8px rgba(15, 5, 2, 0.55))';

  return (
    <img
      key={`${activeKey}:${fallback ? 'fb' : 'raw'}`}
      src={assetUrl(src)}
      alt={species.name}
      draggable={false}
      className={isHurt && hasHurt ? 'sprite-injured-art' : 'sprite-idle'}
      onError={(e) => {
        if (applyLocalAssetFallback(e.currentTarget)) return;
        if (!fallback) setFailedKey(activeKey);
      }}
      style={{
        maxWidth: `min(${maxSize}px, 100%)`,
        maxHeight: `min(${maxSize}px, 100%)`,
        width: 'auto',
        height: 'auto',
        objectFit: 'contain',
        display: 'block',
        userSelect: 'none',
        filter: tint ? `${tint} ${drop}` : drop,
      }}
    />
  );
};

export const PokedexModal: React.FC<PokedexModalProps> = ({
  seenIds,
  caughtIds,
  claimedMilestones,
  onClaimMilestone,
  onClose,
  leadType = '火',
  initialTab = 'wiki',
  ownedShinySpeciesIds,
  claimedShinyCount = 0,
  onClaimShinyBonus,
}) => {
  const [tab, setTab] = useState<DexTab>(initialTab);
  const [ownershipFilter, setOwnershipFilter] = useState<OwnershipFilter>('all');
  const [wikiQuery, setWikiQuery] = useState('');
  const [chip, setChip] = useState<WikiFilterChip>('all');
  const [metalFilter, setMetalFilter] = useState<MetalFilter>('all');
  const [typeFilter, setTypeFilter] = useState<ElementType | 'ALL'>('ALL');
  const [wikiPage, setWikiPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string>(
    caughtIds[0] && SPECIES[caughtIds[0]] ? caughtIds[0] : ALL_SPECIES[0].id,
  );
  const [showShiny, setShowShiny] = useState(false);
  const [showHurt, setShowHurt] = useState(false);
  const [showRewards, setShowRewards] = useState(false);

  const [archiveQuery, setArchiveQuery] = useState('');
  const [archiveType, setArchiveType] = useState<ElementType | 'ALL'>('ALL');
  const [archivePlayableOnly, setArchivePlayableOnly] = useState(false);
  const [archivePage, setArchivePage] = useState(1);

  const [helperType, setHelperType] = useState<ElementType>(leadType);
  const [includeHoly, setIncludeHoly] = useState(false);
  const [showFullMatrix, setShowFullMatrix] = useState(false);
  const [hoverCell, setHoverCell] = useState<{
    atk: ElementType;
    def: ElementType;
    mult: number;
  } | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const seenSet = useMemo(() => new Set(seenIds), [seenIds]);
  const caughtSet = useMemo(() => new Set(caughtIds), [caughtIds]);
  const ownedShinySet = useMemo(() => new Set(ownedShinySpeciesIds ?? []), [ownedShinySpeciesIds]);
  const caughtCount = useMemo(
    () => ALL_SPECIES.filter((s) => caughtSet.has(s.id)).length,
    [caughtSet],
  );
  const ownedShinyCount = ownedShinySet.size;
  const unclaimedShinyCount = Math.max(0, ownedShinyCount - claimedShinyCount);

  const playableLookup = useMemo(() => {
    const byDex = new Map<number, string>();
    for (const sp of ALL_SPECIES) {
      if (!byDex.has(sp.dexId)) byDex.set(sp.dexId, sp.id);
    }
    return { byDex };
  }, []);

  const resolvePlayable = (e: (typeof FULL_DEX_ARCHIVE)[number]) =>
    (e.playableKey && SPECIES[e.playableKey] ? e.playableKey : undefined) ??
    playableLookup.byDex.get(e.id);

  const archivePlayableCount = useMemo(
    () =>
      new Set(
        FULL_DEX_ARCHIVE.map((e) => resolvePlayable(e)).filter((k): k is string => Boolean(k)),
      ).size,
    [playableLookup],
  );

  const archiveOwnCounts = useMemo(() => {
    const pool = archivePlayableOnly
      ? FULL_DEX_ARCHIVE.filter((e) => Boolean(resolvePlayable(e)))
      : FULL_DEX_ARCHIVE;
    let owned = 0;
    for (const e of pool) {
      const pid = resolvePlayable(e);
      if (pid && caughtSet.has(pid)) owned += 1;
    }
    return { all: pool.length, owned, unowned: pool.length - owned };
  }, [archivePlayableOnly, caughtSet, playableLookup]);

  const selected = getSpecies(selectedId);
  const selectedHasHurt = hasRealHurtArt(selected);
  const selectedHasShinyPng = hasRealShinyArt(selected);
  const selectedHasShinyHurt = SHINY_HURT_SPRITE_IDS.has(selected.spriteKey);
  useEffect(() => {
    if (!selectedHasHurt && showHurt) {
      setShowHurt(false);
    } else if (showShiny && showHurt && !selectedHasShinyHurt) {
      setShowHurt(false);
    }
  }, [selectedHasHurt, selectedHasShinyHurt, showHurt, showShiny]);

  const sortedPlayable = useMemo(
    () => [...ALL_SPECIES].sort((a, b) => a.dexId - b.dexId),
    [],
  );

  const chipCounts = useMemo(() => {
    let owned = 0;
    let legend = 0;
    let sanguo = 0;
    let shiny = 0;
    let hurt = 0;
    for (const sp of sortedPlayable) {
      if (caughtSet.has(sp.id)) owned += 1;
      if (sp.isLegendary) legend += 1;
      if (isThreeKingdomsSpecies(sp)) sanguo += 1;
      if (hasRealShinyArt(sp)) shiny += 1;
      if (hasRealHurtArt(sp)) hurt += 1;
    }
    return {
      all: sortedPlayable.length,
      owned,
      unowned: sortedPlayable.length - owned,
      legend,
      sanguo,
      shiny,
      hurt,
    };
  }, [sortedPlayable, caughtSet]);

  const filteredWiki = useMemo(() => {
    const q = wikiQuery.trim().toLowerCase();
    return sortedPlayable.filter((sp) => {
      if (ownershipFilter === 'owned' && !caughtSet.has(sp.id)) return false;
      if (ownershipFilter === 'unowned' && caughtSet.has(sp.id)) return false;
      if (chip === 'legend' && !sp.isLegendary) return false;
      if (chip === 'sanguo' && !isThreeKingdomsSpecies(sp)) return false;
      if (chip === 'shiny' && !hasRealShinyArt(sp)) return false;
      if (chip === 'hurt' && !hasRealHurtArt(sp)) return false;
      if (metalFilter !== 'all' && sp.starTier.metal !== metalFilter) return false;
      if (typeFilter !== 'ALL' && !sp.types.includes(typeFilter)) return false;
      return (
        !q ||
        sp.name.toLowerCase().includes(q) ||
        String(sp.dexId).includes(q) ||
        fmtDex(sp.dexId).includes(q)
      );
    });
  }, [sortedPlayable, wikiQuery, ownershipFilter, chip, metalFilter, typeFilter, caughtSet]);

  useEffect(() => {
    setWikiPage(1);
  }, [wikiQuery, ownershipFilter, chip, metalFilter, typeFilter]);

  const wikiTotalPages = Math.max(1, Math.ceil(filteredWiki.length / WIKI_PAGE_SIZE));
  const safeWikiPage = Math.min(wikiPage, wikiTotalPages);
  const pagedWiki = useMemo(
    () => filteredWiki.slice((safeWikiPage - 1) * WIKI_PAGE_SIZE, safeWikiPage * WIKI_PAGE_SIZE),
    [filteredWiki, safeWikiPage],
  );

  const jumpToWikiSpecies = (speciesId: string, resetFilters = false) => {
    setSelectedId(speciesId);
    setShowShiny(false);
    setShowHurt(false);
    if (resetFilters) {
      setWikiQuery('');
      setOwnershipFilter('all');
      setChip('all');
      setMetalFilter('all');
      setTypeFilter('ALL');
      const idx = sortedPlayable.findIndex((s) => s.id === speciesId);
      if (idx >= 0) setWikiPage(Math.floor(idx / WIKI_PAGE_SIZE) + 1);
    } else {
      const idx = filteredWiki.findIndex((s) => s.id === speciesId);
      if (idx >= 0) setWikiPage(Math.floor(idx / WIKI_PAGE_SIZE) + 1);
    }
    setTab('wiki');
  };

  const filteredArchive = useMemo(() => {
    const q = archiveQuery.trim().toLowerCase();
    return FULL_DEX_ARCHIVE.filter((e) => {
      const pid = resolvePlayable(e);
      const isOwned = Boolean(pid && caughtSet.has(pid));
      if (archivePlayableOnly && !pid) return false;
      if (ownershipFilter === 'owned' && !isOwned) return false;
      if (ownershipFilter === 'unowned' && isOwned) return false;
      if (archiveType !== 'ALL' && !e.types.includes(archiveType)) return false;
      return (
        !q ||
        e.name.toLowerCase().includes(q) ||
        String(e.id).includes(q) ||
        fmtDex(e.id).includes(q) ||
        e.note.toLowerCase().includes(q)
      );
    });
  }, [archiveQuery, archiveType, archivePlayableOnly, ownershipFilter, caughtSet, playableLookup]);

  useEffect(() => {
    setArchivePage(1);
  }, [archiveQuery, archiveType, archivePlayableOnly, ownershipFilter]);

  const totalArchivePages = Math.max(1, Math.ceil(filteredArchive.length / ARCHIVE_PAGE_SIZE));
  const safeArchivePage = Math.min(archivePage, totalArchivePages);
  const pagedArchive = useMemo(
    () =>
      filteredArchive.slice(
        (safeArchivePage - 1) * ARCHIVE_PAGE_SIZE,
        safeArchivePage * ARCHIVE_PAGE_SIZE,
      ),
    [filteredArchive, safeArchivePage],
  );

  const claimableCount = useMemo(
    () =>
      POKEDEX_MILESTONES.filter(
        (m) => caughtCount >= m.count && !claimedMilestones.includes(m.count),
      ).length,
    [caughtCount, claimedMilestones],
  );

  const evoChain = useMemo(() => buildEvolutionChain(selected), [selected]);
  const bst = Object.values(selected.baseStats).reduce((a, b) => a + b, 0);

  const activeTypes = includeHoly ? ALL_TYPES : CORE_TYPES_16;
  const safeHelper: ElementType = !includeHoly && helperType === '圣' ? '火' : helperType;
  const helperGroups = useMemo(() => {
    const strong: ElementType[] = [];
    const weak: ElementType[] = [];
    const oneDmg: ElementType[] = [];
    const afraidOf: ElementType[] = [];
    for (const t of activeTypes) {
      const m = TYPE_MATRIX[safeHelper][t];
      if (m >= 2) strong.push(t);
      else if (m === 0) oneDmg.push(t);
      else if (m < 1) weak.push(t);
      if (TYPE_MATRIX[t][safeHelper] >= 2) afraidOf.push(t);
    }
    return { strong, weak, oneDmg, afraidOf };
  }, [safeHelper, activeTypes]);

  const totalPendingRewards = claimableCount + (onClaimShinyBonus && unclaimedShinyCount > 0 ? 1 : 0);

  return (
    <FlashModal
      title="精灵图鉴"
      icon="pokedex"
      variant="blue_steel"
      bodyClassName="w24-dex-body"
      width={912}
      height={522}
      headerLeft={
        <button
          type="button"
          onClick={() => {
            audio.playSfx('click');
            setShowRewards(true);
          }}
          title="极品收集奖励：每收服 1 只 5 品异色精灵奖励 +5,000 珍珠！"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '3px 10px',
            borderRadius: 999,
            background: 'linear-gradient(90deg, #1E1A58 0%, #114A82 100%)',
            border: '2px solid #72EAFF',
            boxShadow: '0 0 8px rgba(108,232,255,0.45)',
            color: '#FFF6D6',
            fontSize: 12,
            fontWeight: 900,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          <PearlDot size={13} />
          <span>极品收集 · 5品异色 +5,000</span>
        </button>
      }
      headerRight={
        <span className="flash-currency-pill tabular">
          已收服 {caughtCount} / {ALL_SPECIES.length}
        </span>
      }
      onClose={() => {
        if (showRewards) {
          setShowRewards(false);
          return;
        }
        onClose();
      }}
      bodyStyle={{
        padding: '8px 12px 9px',
        display: 'flex',
        flexDirection: 'column',
        gap: 7,
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      {/* Top 3 tabs + 1-click [全部 | 已拥有 | 未拥有] segmented filter + contextual action */}
      <div className="w24-dex-topbar">
        <div className="sn-tabs">
          <button
            type="button"
            className={`sn-tab ${tab === 'wiki' ? 'active' : ''}`}
            onClick={() => {
              audio.playSfx('click');
              setTab('wiki');
            }}
          >
            趣丸图鉴 ({ALL_SPECIES.length})
          </button>
          <button
            type="button"
            className={`sn-tab ${tab === 'archive' ? 'active' : ''}`}
            onClick={() => {
              audio.playSfx('click');
              setTab('archive');
            }}
          >
            {FULL_DEX_TOTAL} 全图鉴档案
          </button>
          <button
            type="button"
            className={`sn-tab ${tab === 'helper' ? 'active' : ''}`}
            onClick={() => {
              audio.playSfx('click');
              setTab('helper');
            }}
          >
            属性小助手
          </button>
        </div>

        {(tab === 'wiki' || tab === 'archive') && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <div className="w24-dex-own-seg" role="tablist" aria-label="按拥有状态筛选">
              {(
                [
                  [
                    'all',
                    '全部',
                    tab === 'wiki' ? chipCounts.all : archiveOwnCounts.all,
                  ],
                  [
                    'owned',
                    '已拥有',
                    tab === 'wiki' ? chipCounts.owned : archiveOwnCounts.owned,
                  ],
                  [
                    'unowned',
                    '未拥有',
                    tab === 'wiki' ? chipCounts.unowned : archiveOwnCounts.unowned,
                  ],
                ] as const
              ).map(([id, label, count]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={ownershipFilter === id}
                  className={`w24-dex-own-btn ${ownershipFilter === id ? 'is-active' : ''}`}
                  onClick={() => {
                    audio.playSfx('click');
                    setOwnershipFilter(id);
                  }}
                >
                  {label} <span className="tabular">({count})</span>
                </button>
              ))}
            </div>

            {tab === 'wiki' && (
              <button
                type="button"
                className={totalPendingRewards > 0 ? 'sn-btn-slant' : 'flash-btn-blue'}
                onClick={() => {
                  audio.playSfx('click');
                  setShowRewards((v) => !v);
                }}
                style={{
                  padding: '4px 15px',
                  minHeight: 30,
                  fontSize: 12.5,
                  whiteSpace: 'nowrap',
                  color: '#2E1403',
                  textShadow: 'none',
                  WebkitTextStroke: '0',
                }}
              >
                收集奖励{totalPendingRewards > 0 ? ` (${totalPendingRewards}可领!)` : ''}
              </button>
            )}
          </div>
        )}

        {tab === 'helper' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 13,
                fontWeight: 800,
                color: '#B8ECFF',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={includeHoly}
                onChange={(e) => {
                  audio.playSfx('click');
                  setIncludeHoly(e.target.checked);
                }}
                style={{ width: 15, height: 15, accentColor: '#FFD24C' }}
              />
              <span>显示「圣」系</span>
            </label>
            <button
              type="button"
              className="flash-btn-blue"
              onClick={() => {
                audio.playSfx('click');
                setShowFullMatrix((v) => !v);
              }}
              style={{ padding: '4px 12px', fontSize: 13 }}
            >
              {showFullMatrix ? '返回属性小助手' : '查看完整克制表'}
            </button>
          </div>
        )}
      </div>

      {/* TAB 1: 可玩图鉴 (ALL_SPECIES.length = 166) — PAGINATED 18/page */}
      {tab === 'wiki' && (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 10, overflow: 'hidden' }}>
          {/* Left filter + paginated 3-col sprite grid */}
          <div
            className="w24-dex-panel"
            style={{
              width: 364,
              flexShrink: 0,
              padding: '7px 8px',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              overflow: 'visible',
            }}
          >
            {/* Unified single-row Search + Type + Metal bar */}
            <div style={{ display: 'flex', gap: 5, flexShrink: 0, alignItems: 'center' }}>
              <input
                type="text"
                className="w24-dex-input"
                value={wikiQuery}
                onChange={(e) => setWikiQuery(e.target.value)}
                placeholder="搜名字 / 编号..."
                style={{ flex: 1, minWidth: 0 }}
              />
              <GhibliSelect
                value={typeFilter}
                onChange={(val) => setTypeFilter(val as ElementType | 'ALL')}
                ariaLabel="按属性筛选"
                style={{ minWidth: 88, width: 88 }}
                options={[
                  { value: 'ALL', label: '全属性' },
                  ...ALL_TYPES.map((t) => ({ value: t, label: TYPE_META[t].fullName })),
                ]}
              />
              <GhibliSelect
                value={metalFilter}
                onChange={(val) => setMetalFilter(val as MetalFilter)}
                ariaLabel="按星级筛选"
                style={{ minWidth: 72, width: 72 }}
                options={[
                  { value: 'all', label: '全星' },
                  { value: 'bronze', label: '青铜' },
                  { value: 'silver', label: '白银' },
                  { value: 'gold', label: '黄金' },
                ]}
              />
            </div>

            {/* 5 category filter chips in 1 clean strip */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
                gap: 4,
                flexShrink: 0,
              }}
            >
              {(
                [
                  ['all', '全类', chipCounts.all],
                  ['legend', '传说', chipCounts.legend],
                  ['sanguo', '三国', chipCounts.sanguo],
                  ['shiny', '异色', chipCounts.shiny],
                  ['hurt', '残血', chipCounts.hurt],
                ] as const
              ).map(([id, label, count]) => {
                const active = chip === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      audio.playSfx('click');
                      setChip(id);
                      setShowShiny(id === 'shiny');
                      setShowHurt(id === 'hurt');
                    }}
                    style={{
                      padding: '3px 2px',
                      borderRadius: 6,
                      fontSize: 11,
                      fontWeight: 900,
                      background: active
                        ? id === 'shiny'
                          ? 'linear-gradient(90deg, #FF74C7 0%, #FFE45E 50%, #4CE8FF 100%)'
                          : 'linear-gradient(180deg, #FFE878 0%, #E89614 100%)'
                        : '#082242',
                      color: active ? '#1F0B02' : '#B8E8FF',
                      border: active ? '1.6px solid #160502' : '1.4px solid #2A74B4',
                      whiteSpace: 'nowrap',
                      cursor: 'pointer',
                    }}
                  >
                    {label}
                    <span className="tabular" style={{ opacity: active ? 0.85 : 0.72, marginLeft: 1 }}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Paginated 3-col sprite grid (larger +35% sprite thumbnails!) */}
            <div
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: 'auto',
                display: 'grid',
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                gap: 5,
                alignContent: 'start',
                paddingRight: 2,
              }}
            >
              {pagedWiki.map((sp) => {
                const isSel = sp.id === selected.id;
                const isCaught = caughtSet.has(sp.id);
                const isSeen = isCaught || seenSet.has(sp.id);
                const isShinyChip = chip === 'shiny';
                const cardImgSrc = assetUrl(
                  isShinyChip && V3_BONUS_SHINY_PATCH[sp.id]
                    ? V3_BONUS_SHINY_PATCH[sp.id].shinyPath
                    : getSpriteAssetPath(sp.id, isShinyChip && sp.hasShinyAsset),
                );

                return (
                  <button
                    key={sp.id}
                    type="button"
                    className={`w24-dex-card ${isSel ? 'is-selected' : ''}`}
                    onClick={() => {
                      audio.playSfx('click');
                      setSelectedId(sp.id);
                      setShowHurt(chip === 'hurt' && hasRealHurtArt(sp));
                      setShowShiny(chip === 'shiny');
                    }}
                    style={
                      !isSel && isCaught
                        ? { borderColor: '#E8A830' }
                        : !isSel && !isSeen
                          ? { background: '#051529', borderColor: '#17436B' }
                          : undefined
                    }
                  >
                    <div
                      style={{
                        width: '100%',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '0 2px',
                      }}
                    >
                      <span className="tabular" style={{ fontSize: 10.5, fontWeight: 800, color: '#8CCEF4' }}>
                        #{sp.dexId}
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        {hasRealShinyArt(sp) && (
                          <span
                            title="五品异色形态"
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: '50%',
                              background: '#4CE8FF',
                              boxShadow: '0 0 5px #4CE8FF',
                              display: 'inline-block',
                            }}
                          />
                        )}
                        {isCaught && (
                          <svg width="10" height="9" viewBox="0 0 12 11" aria-label="已收服">
                            <polygon points="6,0.8 11.2,10 0.8,10" fill="#FFD24C" stroke="#160502" strokeWidth="1.4" />
                          </svg>
                        )}
                      </span>
                    </div>
                    <div
                      style={{
                        width: 68,
                        height: 58,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        opacity: isSeen ? 1 : 0.68,
                        filter: isSeen ? undefined : 'saturate(0.52) brightness(0.86)',
                      }}
                    >
                      <img
                        key={`${sp.id}:${isShinyChip ? 's' : 'n'}`}
                        src={cardImgSrc}
                        alt={sp.name}
                        loading="lazy"
                        draggable={false}
                        onError={(e) => {
                          applyLocalAssetFallback(e.currentTarget);
                        }}
                        style={{ maxWidth: 62, maxHeight: 56, objectFit: 'contain' }}
                      />
                    </div>
                    <span
                      style={{
                        fontSize: 11.5,
                        fontWeight: 900,
                        color: isSel ? '#FFF8CC' : isSeen ? '#EDF8FF' : '#8EB5D6',
                        lineHeight: 1.15,
                        textAlign: 'center',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        maxWidth: '100%',
                      }}
                    >
                      {sp.name}
                    </span>
                  </button>
                );
              })}

              {chip === 'sanguo' && (
                <button
                  type="button"
                  onClick={() => {
                    audio.playSfx('click');
                    setArchiveQuery('三国');
                    setArchivePlayableOnly(false);
                    setTab('archive');
                  }}
                  style={{
                    gridColumn: '1 / -1',
                    marginTop: 4,
                    padding: '6px 8px',
                    borderRadius: 6,
                    background: '#0D3664',
                    border: '1.5px solid #48B6FF',
                    color: '#FFE88A',
                    fontSize: 12,
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  查看 {FULL_DEX_TOTAL} 全档案中的赵子龙等三国名将 →
                </button>
              )}

              {pagedWiki.length === 0 && (
                <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: 26, color: '#9BD4F6', fontSize: 13, fontWeight: 700 }}>
                  {ownershipFilter === 'unowned'
                    ? '当前筛选下没有未拥有的精灵！'
                    : ownershipFilter === 'owned'
                      ? '当前筛选下还没有已收服的精灵'
                      : '没有找到匹配的精灵'}
                </div>
              )}
            </div>

            {/* Wiki Pagination bar */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
                paddingTop: 4,
                borderTop: '1px solid rgba(72, 182, 255, 0.25)',
                flexShrink: 0,
              }}
            >
              <button
                type="button"
                className="flash-btn-blue"
                disabled={safeWikiPage <= 1}
                onClick={() => {
                  audio.playSfx('pageFlip');
                  setWikiPage((p) => Math.max(1, p - 1));
                }}
                style={{ padding: '2px 10px', fontSize: 12 }}
              >
                ‹ 上页
              </button>
              <span className="tabular" style={{ fontSize: 12, fontWeight: 900, color: '#BCEEFF' }}>
                {safeWikiPage}/{wikiTotalPages} 页 · 共 {filteredWiki.length} 只
              </span>
              <button
                type="button"
                className="flash-btn-blue"
                disabled={safeWikiPage >= wikiTotalPages}
                onClick={() => {
                  audio.playSfx('pageFlip');
                  setWikiPage((p) => Math.min(wikiTotalPages, p + 1));
                }}
                style={{ padding: '2px 10px', fontSize: 12 }}
              >
                下页 ›
              </button>
            </div>
          </div>

          {/* Right cobalt blue-steel hero spotlight card + <StatRadarChart> */}
          <div
            className="w24-dex-panel"
            style={{
              flex: 1,
              minWidth: 0,
              padding: '8px 11px',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              overflow: 'hidden',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', flexShrink: 0 }}>
              <span className="tabular" style={{ fontSize: 14, fontWeight: 900, color: '#7CEEFF' }}>
                {fmtDex(selected.dexId)}
              </span>
              <span className="stroke-text" style={{ fontSize: 19, fontWeight: 900, color: '#FFFDF4' }}>
                {selected.name}
              </span>
              {selected.types.map((t) => (
                <ElementBadge key={t} type={t} />
              ))}
              <StarTierBadge
                metal={selected.starTier.metal}
                stars={selected.starTier.stars}
                label={selected.starTier.label}
              />
              {selected.isLegendary && (
                <span
                  style={{
                    padding: '1px 7px',
                    borderRadius: 99,
                    background: '#7A1A0E',
                    border: '1.4px solid #FFD34F',
                    color: '#FFF4A8',
                    fontSize: 11,
                    fontWeight: 900,
                  }}
                >
                  传说
                </span>
              )}
              <span
                style={{
                  marginLeft: 'auto',
                  padding: '2px 9px',
                  borderRadius: 99,
                  fontSize: 11.5,
                  fontWeight: 900,
                  background: caughtSet.has(selected.id)
                    ? '#523406'
                    : seenSet.has(selected.id)
                      ? '#104476'
                      : '#061A34',
                  border: `1.5px solid ${
                    caughtSet.has(selected.id)
                      ? '#FFD24C'
                      : seenSet.has(selected.id)
                        ? '#60C5FF'
                        : '#2C6A9E'
                  }`,
                  color: caughtSet.has(selected.id)
                    ? '#FFE97D'
                    : seenSet.has(selected.id)
                      ? '#C2EEFF'
                      : '#9AC2E4',
                }}
              >
                {caughtSet.has(selected.id) ? '已收服' : seenSet.has(selected.id) ? '已遇见' : '未拥有'}
              </span>
            </div>

            <div style={{ display: 'flex', gap: 9, alignItems: 'stretch', flex: 1, minHeight: 0 }}>
              {/* Cobalt scanline spotlight sprite showcase (+28% larger showcase!) */}
              <div
                className="w24-dex-showcase"
                style={{
                  width: 266,
                  flexShrink: 0,
                  padding: '5px 8px 5px',
                  borderColor: showShiny ? '#6CEEFF' : showHurt ? '#FF7566' : '#3AA8F0',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 2,
                }}
              >
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'center', flexShrink: 0, zIndex: 2 }}>
                  <button
                    type="button"
                    onClick={() => {
                      audio.playSfx('click');
                      setShowShiny(false);
                      setShowHurt(false);
                    }}
                    style={{
                      padding: '2px 9px',
                      borderRadius: 99,
                      fontSize: 11.5,
                      fontWeight: 900,
                      background: !showShiny && !showHurt ? '#FFD24C' : '#082344',
                      color: !showShiny && !showHurt ? '#1F0B02' : '#B8E8FF',
                      border: '1.5px solid #041020',
                      cursor: 'pointer',
                    }}
                  >
                    普通
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      audio.playSfx('click');
                      const next = !showShiny;
                      setShowShiny(next);
                      if (next && !selectedHasShinyHurt) {
                        setShowHurt(false);
                      }
                    }}
                    style={{
                      padding: '2px 9px',
                      borderRadius: 99,
                      fontSize: 11.5,
                      fontWeight: 900,
                      background: showShiny
                        ? 'linear-gradient(90deg, #FF74C7, #4CE8FF)'
                        : '#082344',
                      color: showShiny ? '#160502' : '#94EEFF',
                      border: '1.5px solid #041020',
                      cursor: 'pointer',
                    }}
                  >
                    ★ 异色形态
                  </button>
                  {selectedHasHurt && (
                    <button
                      type="button"
                      onClick={() => {
                        audio.playSfx('click');
                        const next = !showHurt;
                        setShowHurt(next);
                        if (next && !selectedHasShinyHurt) {
                          setShowShiny(false);
                        }
                      }}
                      style={{
                        padding: '2px 9px',
                        borderRadius: 99,
                        fontSize: 11.5,
                        fontWeight: 900,
                        background: showHurt ? '#FF6B57' : '#082344',
                        color: showHurt ? '#FFFDF6' : '#FFC2BA',
                        border: '1.5px solid #041020',
                        cursor: 'pointer',
                      }}
                    >
                      残血姿态
                    </button>
                  )}
                </div>

                <div
                  style={{
                    flex: 1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    minHeight: 0,
                    width: '100%',
                    zIndex: 2,
                  }}
                >
                  <DexSpriteStageImg
                    species={selected}
                    isShiny={showShiny}
                    isHurt={showHurt}
                    maxSize={216}
                  />
                </div>

                <div
                  style={{
                    fontSize: 11.5,
                    fontWeight: 800,
                    color: showShiny ? '#9AF2FF' : showHurt ? '#FFC2B8' : '#BCE6FF',
                    textAlign: 'center',
                    lineHeight: 1.25,
                    zIndex: 2,
                  }}
                >
                  {showHurt
                    ? '体力较低 · 疲惫姿态'
                    : showShiny
                      ? `${selectedHasShinyPng ? '五品异色 · ' : ''}${selected.shinyNote ?? '五品彩虹皇冠'}`
                      : `身高 ${selected.heightM}m · 体重 ${selected.weightKg}kg · 推荐${selected.recommendedNature}`}
                </div>
              </div>

              {/* Official shared <StatRadarChart> */}
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 2,
                  minWidth: 0,
                }}
              >
                <div style={{ width: 196, height: 180, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                  <div style={{ transform: 'scale(0.84)', transformOrigin: 'center center' }}>
                    <StatRadarChart
                      ratios={selected.radarRatios}
                      values={selected.baseStats}
                      size={214}
                    />
                  </div>
                </div>
                <span className="flash-gold-ribbon tabular" style={{ fontSize: 12.5, padding: '2px 15px 2px 11px' }}>
                  种族总和：{bst}
                </span>
              </div>
            </div>

            {/* Evolution Chain */}
            <div
              style={{
                padding: '4px 9px',
                borderRadius: 8,
                background: 'rgba(4, 18, 36, 0.72)',
                border: '1.5px solid #2A74B4',
                display: 'flex',
                alignItems: 'center',
                gap: evoChain.length >= 4 ? 3 : 6,
                overflowX: 'auto',
                flexShrink: 0,
              }}
            >
              <span style={{ fontSize: 11.5, fontWeight: 900, color: '#7CEEFF', flexShrink: 0 }}>
                进化链
              </span>
              {evoChain.map((node, i) => {
                const prev = i > 0 ? evoChain[i - 1] : null;
                const evoLabel =
                  prev?.megaTo === node.id
                    ? '超进化'
                    : prev?.evolveLevel
                      ? `Lv.${prev.evolveLevel}`
                      : '';
                const dense = evoChain.length >= 4;
                return (
                  <React.Fragment key={node.id}>
                    {i > 0 && (
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          flexShrink: 0,
                          color: '#FFD24C',
                        }}
                      >
                        <span style={{ fontSize: dense ? 11 : 13, fontWeight: 900, lineHeight: 1 }}>→</span>
                        {evoLabel && (
                          <span style={{ fontSize: dense ? 9.5 : 10.5, fontWeight: 800, color: '#B8ECFF', lineHeight: 1.05 }}>
                            {evoLabel}
                          </span>
                        )}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        audio.playSfx('click');
                        jumpToWikiSpecies(node.id, false);
                      }}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: dense ? 3 : 5,
                        padding: dense ? '2px 5px' : '2px 8px',
                        borderRadius: 7,
                        background: node.id === selected.id ? '#15508E' : '#082242',
                        border:
                          node.id === selected.id ? '2px solid #FFE85E' : '1.5px solid #2A74B4',
                        color: '#FFFDF4',
                        fontSize: dense ? 11 : 12,
                        fontWeight: 900,
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                        cursor: 'pointer',
                      }}
                    >
                      <img
                        src={assetUrl(getSpriteAssetPath(node.id, false))}
                        alt={node.name}
                        draggable={false}
                        style={{ width: 28, height: 28, objectFit: 'contain' }}
                      />
                      <span>{node.name}</span>
                    </button>
                  </React.Fragment>
                );
              })}
            </div>

            {/* Deep Cobalt Bio & Obtain Tip Plate */}
            <div className="w24-dex-bio-plate">
              <div style={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.38, color: '#E8F6FF' }}>
                {selected.bio}
              </div>
              <div style={{ fontSize: 12.5, fontWeight: 900, color: '#FFE478' }}>
                栖息获取：{selected.obtainTip}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Collapsible 收集奖励 + 极品五品异色奖励 drawer */}
      {showRewards && (
        <div
          style={{
            position: 'absolute',
            inset: 8,
            zIndex: 14,
            background: 'linear-gradient(180deg, #0C325E 0%, #05172E 100%)',
            border: '3px solid #6EE4FF',
            borderRadius: 10,
            padding: '12px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: 9,
            boxShadow: '0 10px 28px rgba(0,0,0,0.82)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="flash-gold-ribbon" style={{ fontSize: 15 }}>
                图鉴收集奖励
              </span>
              <span className="tabular" style={{ fontSize: 13, fontWeight: 800, color: '#BCEEFF' }}>
                已收服 {caughtCount} / {ALL_SPECIES.length} 种精灵
              </span>
            </div>
            <button
              type="button"
              className="flash-btn-blue"
              onClick={() => setShowRewards(false)}
              style={{ padding: '4px 12px', fontSize: 13 }}
            >
              ✕ 收起
            </button>
          </div>

          {/* 极品收集奖励 featured card: 每收服 1 只 5 品异色 +5,000 珍珠 */}
          <div
            className="w24-dex-panel"
            style={{
              padding: '10px 14px',
              borderColor: '#4CE8FF',
              background: 'linear-gradient(90deg, #321552 0%, #114378 52%, #24194A 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 15, fontWeight: 900, color: '#8BF2FF' }}>
                  极品收集奖励
                </span>
                <CrownStrip quality={5} isShiny size={15} />
              </div>
              <div style={{ fontSize: 13, fontWeight: 800, color: '#FFF4D6' }}>
                每收服 1 只 5 品异色精灵，奖励{' '}
                <strong style={{ color: '#FFE85E' }}>+{SHINY_BONUS_PEARLS.toLocaleString()} 珍珠</strong>！
                {ownedShinySpeciesIds !== undefined && (
                  <span className="tabular" style={{ marginLeft: 8, color: '#9FF2FF' }}>
                    （当前拥有 {ownedShinyCount} 只五品异色）
                  </span>
                )}
              </div>
            </div>
            {onClaimShinyBonus && unclaimedShinyCount > 0 ? (
              <button
                type="button"
                className="sn-btn-slant"
                onClick={() => {
                  audio.playSfx('badge');
                  onClaimShinyBonus();
                }}
                style={{ padding: '6px 16px', fontSize: 13, flexShrink: 0 }}
              >
                领取 +{(unclaimedShinyCount * SHINY_BONUS_PEARLS).toLocaleString()}
              </button>
            ) : (
              <span
                className="tabular"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '5px 12px',
                  borderRadius: 99,
                  background: '#081B34',
                  border: '1.5px solid #6FE6FF',
                  color: '#D4F8FF',
                  fontSize: 13,
                  fontWeight: 900,
                  flexShrink: 0,
                }}
              >
                <PearlDot size={14} /> +5,000 / 只
              </span>
            )}
          </div>

          <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {POKEDEX_MILESTONES.map((m) => {
              const claimed = claimedMilestones.includes(m.count);
              const ready = caughtCount >= m.count && !claimed;
              return (
                <div
                  key={m.count}
                  className="w24-dex-panel"
                  style={{
                    padding: '9px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    borderColor: ready ? '#FFE85E' : claimed ? '#4E9A2A' : '#2A74B4',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="tabular" style={{ fontSize: 15, fontWeight: 900, color: '#FFD24C' }}>
                        收服 {m.count} 种
                      </span>
                      <span style={{ fontSize: 14, fontWeight: 900, color: '#FFFDF4' }}>
                        {m.title}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <span className="tabular" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13, fontWeight: 800, color: '#FFE878' }}>
                        <PearlDot size={14} /> {m.pearls.toLocaleString()}
                      </span>
                      {m.items.map((it) => (
                        <span
                          key={it.itemId}
                          className="tabular"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            padding: '1px 7px',
                            borderRadius: 6,
                            background: '#051529',
                            border: '1px solid #3088CE',
                            fontSize: 13,
                            fontWeight: 800,
                            color: '#D6F2FF',
                          }}
                        >
                          <ItemSpriteIcon itemId={it.itemId} size={20} />
                          {ITEMS[it.itemId]?.name ?? it.itemId} ×{it.count}
                        </span>
                      ))}
                    </div>
                  </div>
                  {claimed ? (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        padding: '6px 14px',
                        borderRadius: 7,
                        background: '#164616',
                        border: '1.8px solid #6CE830',
                        color: '#DCFFC8',
                        fontSize: 13,
                        fontWeight: 900,
                        flexShrink: 0,
                      }}
                    >
                      ✓ 已领取
                    </span>
                  ) : ready ? (
                    <button
                      type="button"
                      className="flash-btn-green"
                      onClick={() => {
                        audio.playSfx('badge');
                        onClaimMilestone(m);
                      }}
                      style={{ padding: '7px 18px', fontSize: 13, flexShrink: 0 }}
                    >
                      领取奖励
                    </button>
                  ) : (
                    <span className="tabular" style={{ fontSize: 13, fontWeight: 800, color: '#9BC8EA', flexShrink: 0 }}>
                      还差 {m.count - caughtCount} 种
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: 462 全图鉴档案 — PAGINATED 30 rows/page, deep cobalt blue-steel table */}
      {tab === 'archive' && (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 8, overflow: 'hidden' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, flexWrap: 'nowrap' }}>
            <input
              type="text"
              className="w24-dex-input"
              value={archiveQuery}
              onChange={(e) => setArchiveQuery(e.target.value)}
              placeholder="搜精灵名 / 编号 / 备注（如：三国）..."
              style={{ flex: 1, minWidth: 180, maxWidth: 280, height: 32 }}
            />
            <GhibliSelect
              value={archiveType}
              onChange={(val) => setArchiveType(val as ElementType | 'ALL')}
              ariaLabel="按属性筛选全图鉴"
              style={{ minWidth: 110, width: 110 }}
              options={[
                { value: 'ALL', label: '全部属性' },
                ...ALL_TYPES.map((t) => ({ value: t, label: TYPE_META[t].fullName })),
              ]}
            />
            <button
              type="button"
              className={archivePlayableOnly ? 'flash-btn-primary' : 'flash-btn-blue'}
              onClick={() => {
                audio.playSfx('click');
                setArchivePlayableOnly((v) => !v);
              }}
              title={`462 全图鉴档案中有 ${archivePlayableCount} 种岛上已实装精灵（另含 2 只特别编号名将，总计 ${ALL_SPECIES.length} 种）`}
              style={{ height: 32, padding: '0 12px', fontSize: 12.5, whiteSpace: 'nowrap' }}
            >
              {archivePlayableOnly
                ? `仅看岛上现身 (${archivePlayableCount})`
                : `岛上现身 (${archivePlayableCount}/${FULL_DEX_TOTAL})`}
            </button>
            <span className="tabular" style={{ marginLeft: 'auto', fontSize: 13, fontWeight: 800, color: '#BCEEFF', whiteSpace: 'nowrap' }}>
              共 {filteredArchive.length} 条
            </span>
          </div>

          <div className="w24-dex-panel" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr
                  style={{
                    position: 'sticky',
                    top: 0,
                    background: '#0D3664',
                    borderBottom: '2px solid #3AA8F0',
                    color: '#FFE48A',
                    fontSize: 13,
                    fontWeight: 900,
                    textAlign: 'left',
                    zIndex: 2,
                  }}
                >
                  <th style={{ padding: '6px 10px', width: 74 }}>编号</th>
                  <th style={{ padding: '6px 10px', width: 148 }}>精灵名称</th>
                  <th style={{ padding: '6px 10px', width: 108 }}>属性</th>
                  <th style={{ padding: '6px 10px', width: 108 }}>星级</th>
                  <th style={{ padding: '6px 10px' }}>栖息与特征备注</th>
                  <th style={{ padding: '6px 10px', width: 120, textAlign: 'right' }}>收录状态</th>
                </tr>
              </thead>
              <tbody>
                {pagedArchive.map((e) => {
                  const pid = resolvePlayable(e);
                  const caught = pid ? caughtSet.has(pid) : false;
                  return (
                    <tr
                      key={e.id}
                      onClick={
                        pid
                          ? () => {
                              audio.playSfx('click');
                              jumpToWikiSpecies(pid, true);
                            }
                          : undefined
                      }
                      style={{
                        borderBottom: '1px solid rgba(56, 152, 220, 0.24)',
                        cursor: pid ? 'pointer' : 'default',
                        background: pid
                          ? caught
                            ? 'rgba(255, 210, 76, 0.14)'
                            : 'rgba(56, 189, 248, 0.11)'
                          : 'transparent',
                      }}
                    >
                      <td className="tabular" style={{ padding: '6px 10px', fontWeight: 800, color: pid ? '#7CEEFF' : '#85B3DA' }}>
                        {fmtDex(e.id)}
                      </td>
                      <td style={{ padding: '6px 10px', fontWeight: 900, color: pid ? '#FFF7CC' : '#CFE6FA' }}>
                        {e.name}
                      </td>
                      <td style={{ padding: '6px 10px' }}>
                        <span style={{ display: 'inline-flex', gap: 4 }}>
                          {e.types.map((t) => (
                            <ElementBadge key={t} type={t} size="sm" />
                          ))}
                        </span>
                      </td>
                      <td
                        style={{
                          padding: '6px 10px',
                          fontSize: 13,
                          fontWeight: 800,
                          color:
                            e.metal === 'gold'
                              ? '#FFD24C'
                              : e.metal === 'silver'
                                ? '#DCE6F2'
                                : '#E3A472',
                        }}
                      >
                        {e.star}
                      </td>
                      <td style={{ padding: '6px 10px', color: pid ? '#E2F3FF' : '#95BADB' }}>
                        {e.note === '-' ? '趣丸岛精灵档案' : e.note}
                      </td>
                      <td style={{ padding: '6px 10px', textAlign: 'right' }}>
                        {pid ? (
                          <span
                            style={{
                              display: 'inline-block',
                              padding: '2px 9px',
                              borderRadius: 99,
                              fontSize: 12,
                              fontWeight: 900,
                              background: caught ? '#5E3B06' : '#0E4378',
                              border: `1.5px solid ${caught ? '#FFE85E' : '#58C4FF'}`,
                              color: caught ? '#FFF7B8' : '#D2F2FF',
                            }}
                          >
                            {caught ? '已收服 →' : '查看百科 →'}
                          </span>
                        ) : (
                          <span style={{ fontSize: 12, fontWeight: 700, color: '#6E95B8' }}>
                            档案收录
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {pagedArchive.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ padding: 32, textAlign: 'center', color: '#9BD4F6', fontSize: 14 }}>
                      没有找到符合条件的图鉴记录
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12, flexShrink: 0 }}>
            <button
              type="button"
              className="flash-btn-blue"
              disabled={safeArchivePage <= 1}
              onClick={() => {
                audio.playSfx('pageFlip');
                setArchivePage((p) => Math.max(1, p - 1));
              }}
              style={{ padding: '4px 14px', fontSize: 13 }}
            >
              ‹ 上一页
            </button>
            <span className="tabular" style={{ fontSize: 13, fontWeight: 900, color: '#BCEEFF', minWidth: 136, textAlign: 'center' }}>
              第 {safeArchivePage} / {totalArchivePages} 页
            </span>
            <button
              type="button"
              className="flash-btn-blue"
              disabled={safeArchivePage >= totalArchivePages}
              onClick={() => {
                audio.playSfx('pageFlip');
                setArchivePage((p) => Math.min(totalArchivePages, p + 1));
              }}
              style={{ padding: '4px 14px', fontSize: 13 }}
            >
              下一页 ›
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: 交互式属性小助手 */}
      {tab === 'helper' && !showFullMatrix && (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 10, overflow: 'hidden' }}>
          <div className="w24-dex-panel" style={{ padding: '10px 12px', flexShrink: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 900, color: '#BCEEFF', marginBottom: 8 }}>
              点选任意一个属性，马上看它克谁、怕谁！
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: includeHoly
                  ? 'repeat(9, minmax(0, 1fr))'
                  : 'repeat(8, minmax(0, 1fr))',
                gap: 7,
              }}
            >
              {activeTypes.map((t) => {
                const active = t === safeHelper;
                const m = TYPE_META[t];
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      audio.playSfx('click');
                      setHelperType(t);
                    }}
                    style={{
                      height: 36,
                      borderRadius: 8,
                      color: '#FFFFFF',
                      fontSize: 14,
                      fontWeight: 900,
                      background: `linear-gradient(180deg, ${m.highlight} 0%, ${m.bg} 55%, ${m.border} 100%)`,
                      border: active ? '3px solid #FFF275' : '2px solid #041020',
                      boxShadow: active
                        ? '0 0 0 2px #041020, 0 0 14px rgba(255,232,94,0.72)'
                        : 'inset 0 1px 0 rgba(255,255,255,0.4), 0 2px 0 #041020',
                      textShadow: '0 1.5px 1px rgba(0,0,0,0.75)',
                      transform: active ? 'translateY(-2px) scale(1.04)' : 'none',
                      transition: 'transform 80ms ease',
                      cursor: 'pointer',
                    }}
                  >
                    {m.fullName.replace('系', '')}
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
              <ElementBadge type={safeHelper} size="lg" showFull />
              <span style={{ fontSize: 14, fontWeight: 900, color: '#FFFDF4' }}>的对战小抄</span>
              {TYPE_INNATE_NOTE[safeHelper] && (
                <span
                  style={{
                    marginLeft: 'auto',
                    padding: '3px 10px',
                    borderRadius: 99,
                    background: '#0D3664',
                    border: '1.5px solid #48B6FF',
                    color: '#FFE499',
                    fontSize: 13,
                    fontWeight: 800,
                  }}
                >
                  {TYPE_INNATE_NOTE[safeHelper]}
                </span>
              )}
            </div>
            {(
              [
                {
                  title: '打谁超痛 (2×)',
                  list: helperGroups.strong,
                  empty: '对所有属性均为普通或微弱伤害',
                  bg: 'linear-gradient(90deg, rgba(224,72,24,0.42) 0%, rgba(12,42,78,0.88) 100%)',
                  border: '#FF6B3D',
                  color: '#FFD6C4',
                },
                {
                  title: '打谁微弱 (0.5×)',
                  list: helperGroups.weak,
                  empty: '没有打不动（0.5×）的属性',
                  bg: 'linear-gradient(90deg, rgba(64,132,198,0.42) 0%, rgba(10,34,64,0.88) 100%)',
                  border: '#6AA7D8',
                  color: '#D4EEFF',
                },
                {
                  title: '固定 1 点伤害',
                  list: helperGroups.oneDmg,
                  empty: '没有攻击无效（固定 1 伤）的对手',
                  bg: 'linear-gradient(90deg, rgba(126,74,186,0.44) 0%, rgba(18,32,66,0.88) 100%)',
                  border: '#B985FF',
                  color: '#EBD6FF',
                },
                {
                  title: '害怕什么系 (被 2×)',
                  list: helperGroups.afraidOf,
                  empty: '目前没有双倍克制它的属性！',
                  bg: 'linear-gradient(90deg, rgba(214,146,20,0.42) 0%, rgba(14,38,68,0.88) 100%)',
                  border: '#FFD24C',
                  color: '#FFF0B8',
                },
              ] as const
            ).map((row) => (
              <div
                key={row.title}
                style={{
                  flex: 1,
                  padding: '8px 14px',
                  borderRadius: 9,
                  background: row.bg,
                  border: `2px solid ${row.border}`,
                  boxShadow: '0 2px 0 #041020',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 14,
                }}
              >
                <div style={{ width: 156, flexShrink: 0, fontSize: 15, fontWeight: 900, color: row.color }}>
                  {row.title}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                  {row.list.length > 0 ? (
                    row.list.map((t) => <ElementBadge key={t} type={t} size="lg" showFull />)
                  ) : (
                    <span style={{ fontSize: 13, fontWeight: 700, color: '#B4D8F2' }}>
                      {row.empty}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Optional Full Matrix */}
      {tab === 'helper' && showFullMatrix && (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 6, overflow: 'hidden' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: 13,
              fontWeight: 800,
              color: '#BCEEFF',
              flexShrink: 0,
            }}
          >
            <span>行 = 攻击方 · 列 = 防御方（2 = 超痛 · ½ = 微弱 · 1伤 = 固定1点）</span>
            <span style={{ color: '#FFF6C8' }}>
              {hoverCell
                ? `${TYPE_META[hoverCell.atk].fullName} → ${TYPE_META[hoverCell.def].fullName}：${
                    hoverCell.mult === 2
                      ? '2× 超痛'
                      : hoverCell.mult === 0.5
                        ? '0.5× 微弱'
                        : hoverCell.mult === 0
                          ? '固定 1 点伤害'
                          : '1× 普通'
                  }`
                : '悬停格子可看详细倍率'}
            </span>
          </div>
          <div className="w24-dex-panel" style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: 6 }}>
            <table style={{ borderCollapse: 'collapse', margin: '0 auto', fontSize: 12 }}>
              <thead>
                <tr>
                  <th style={{ padding: '2px 4px', color: '#BCEEFF', fontWeight: 900 }}>攻\防</th>
                  {activeTypes.map((d) => (
                    <th key={d} style={{ padding: 2 }}>
                      <ElementBadge type={d} size="sm" />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {activeTypes.map((atkT) => (
                  <tr key={atkT}>
                    <td style={{ padding: 2 }}>
                      <ElementBadge type={atkT} size="sm" />
                    </td>
                    {activeTypes.map((defT) => {
                      const mult = TYPE_MATRIX[atkT][defT];
                      const hi = hoverCell && (hoverCell.atk === atkT || hoverCell.def === defT);
                      return (
                        <td
                          key={defT}
                          onMouseEnter={() => setHoverCell({ atk: atkT, def: defT, mult })}
                          onMouseLeave={() => setHoverCell(null)}
                          style={{
                            width: 44,
                            height: 21,
                            textAlign: 'center',
                            fontWeight: 900,
                            background:
                              mult === 2
                                ? '#C83B12'
                                : mult === 0.5
                                  ? '#255685'
                                  : mult === 0
                                    ? '#653C96'
                                    : hi
                                      ? '#154476'
                                      : '#061B36',
                            color: mult === 1 ? '#5280AC' : '#FFFFFF',
                            border: hi ? '1px solid #FFD24C' : '1px solid #153A63',
                          }}
                        >
                          {mult === 2 ? '2' : mult === 0.5 ? '½' : mult === 0 ? '1伤' : '·'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </FlashModal>
  );
};

export default PokedexModal;
