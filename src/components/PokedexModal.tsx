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
  HURT_SPRITE_IDS,
  ItemSpriteIcon,
  PearlDot,
  SHINY_HURT_SPRITE_IDS,
} from './FlashChrome.tsx';
import { StarTierBadge, StatRadarChart } from './Icons.tsx';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';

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
type WikiFilterChip = 'all' | 'owned' | 'legend' | 'sanguo' | 'shiny' | 'hurt';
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
      tint = isShiny
        ? (species.shinyTintFilter ?? 'hue-rotate(180deg) saturate(1.3) brightness(1.06)')
        : undefined;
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
        maxWidth: maxSize,
        maxHeight: maxSize,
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
    const byName = new Map<string, string>();
    for (const sp of ALL_SPECIES) {
      if (!byDex.has(sp.dexId)) byDex.set(sp.dexId, sp.id);
      if (!byName.has(sp.name)) byName.set(sp.name, sp.id);
    }
    return { byDex, byName };
  }, []);

  const resolvePlayable = (e: (typeof FULL_DEX_ARCHIVE)[number]) =>
    (e.playableKey && SPECIES[e.playableKey] ? e.playableKey : undefined) ??
    playableLookup.byName.get(e.name) ??
    playableLookup.byDex.get(e.id);

  const archivePlayableCount = useMemo(
    () => FULL_DEX_ARCHIVE.filter((e) => Boolean(resolvePlayable(e))).length,
    [playableLookup],
  );

  const selected = getSpecies(selectedId);
  const selectedHasHurt = hasRealHurtArt(selected);
  const selectedHasShinyPng = hasRealShinyArt(selected);
  useEffect(() => {
    if (!selectedHasHurt && showHurt) setShowHurt(false);
  }, [selectedHasHurt, showHurt]);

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
    return { all: sortedPlayable.length, owned, legend, sanguo, shiny, hurt };
  }, [sortedPlayable, caughtSet]);

  const filteredWiki = useMemo(() => {
    const q = wikiQuery.trim().toLowerCase();
    return sortedPlayable.filter((sp) => {
      if (chip === 'owned' && !caughtSet.has(sp.id)) return false;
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
  }, [sortedPlayable, wikiQuery, chip, metalFilter, typeFilter, caughtSet]);

  useEffect(() => {
    setWikiPage(1);
  }, [wikiQuery, chip, metalFilter, typeFilter]);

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
      if (archivePlayableOnly && !resolvePlayable(e)) return false;
      if (archiveType !== 'ALL' && !e.types.includes(archiveType)) return false;
      return (
        !q ||
        e.name.toLowerCase().includes(q) ||
        String(e.id).includes(q) ||
        fmtDex(e.id).includes(q) ||
        e.note.toLowerCase().includes(q)
      );
    });
  }, [archiveQuery, archiveType, archivePlayableOnly, playableLookup]);

  useEffect(() => {
    setArchivePage(1);
  }, [archiveQuery, archiveType, archivePlayableOnly]);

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
            background: 'linear-gradient(90deg, #4E1850 0%, #1F3C66 100%)',
            border: '2px solid #72EAFF',
            boxShadow: '0 0 8px rgba(108,232,255,0.42)',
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
        gap: 8,
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      {/* Top 3 tabs + contextual action */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexShrink: 0,
        }}
      >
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

        {tab === 'wiki' && (
          <button
            type="button"
            className={totalPendingRewards > 0 ? 'sn-btn-slant' : 'flash-btn-secondary'}
            onClick={() => {
              audio.playSfx('click');
              setShowRewards((v) => !v);
            }}
            style={{ padding: '5px 15px', minHeight: 29, fontSize: 13 }}
          >
            收集奖励{totalPendingRewards > 0 ? ` (${totalPendingRewards}可领!)` : ''}
          </button>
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
                color: '#FFE4A3',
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
        <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 11, overflow: 'hidden' }}>
          {/* Left filter + paginated 3-col sprite grid */}
          <div
            className="flash-inset"
            style={{
              width: 348,
              flexShrink: 0,
              padding: '7px 8px',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              overflow: 'hidden',
            }}
          >
            {/* Search + Type + Metal */}
            <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
              <input
                type="text"
                value={wikiQuery}
                onChange={(e) => setWikiQuery(e.target.value)}
                placeholder="搜名字 / 编号..."
                style={{
                  flex: 1,
                  minWidth: 0,
                  height: 30,
                  padding: '0 8px',
                  borderRadius: 6,
                  background: '#120603',
                  border: '1.8px solid #7A4316',
                  color: '#FFF9EE',
                  fontSize: 13,
                  fontWeight: 700,
                }}
              />
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as ElementType | 'ALL')}
                aria-label="按属性筛选"
                style={{
                  width: 82,
                  height: 30,
                  padding: '0 4px',
                  borderRadius: 6,
                  background: '#120603',
                  border: '1.8px solid #7A4316',
                  color: '#FFE4A3',
                  fontSize: 12,
                  fontWeight: 800,
                }}
              >
                <option value="ALL">全属性</option>
                {ALL_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {TYPE_META[t].fullName}
                  </option>
                ))}
              </select>
              <select
                value={metalFilter}
                onChange={(e) => setMetalFilter(e.target.value as MetalFilter)}
                aria-label="按星级筛选"
                style={{
                  width: 68,
                  height: 30,
                  padding: '0 4px',
                  borderRadius: 6,
                  background: '#120603',
                  border: '1.8px solid #7A4316',
                  color: '#FFE4A3',
                  fontSize: 12,
                  fontWeight: 800,
                }}
              >
                <option value="all">全星</option>
                <option value="bronze">青铜</option>
                <option value="silver">白银</option>
                <option value="gold">黄金</option>
              </select>
            </div>

            {/* 6 crisp filter chips: 全部 / 已拥有 / 传说 / 三国 / 5P异色 / 残血姿态 */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                gap: 4,
                flexShrink: 0,
              }}
            >
              {(
                [
                  ['all', '全部', chipCounts.all],
                  ['owned', '已拥有', chipCounts.owned],
                  ['legend', '传说', chipCounts.legend],
                  ['sanguo', '三国', chipCounts.sanguo],
                  ['shiny', '5P异色', chipCounts.shiny],
                  ['hurt', '残血姿态', chipCounts.hurt],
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
                      padding: '3px 4px',
                      borderRadius: 5,
                      fontSize: 12,
                      fontWeight: 900,
                      background: active
                        ? id === 'shiny'
                          ? 'linear-gradient(90deg, #FF74C7 0%, #FFE45E 50%, #4CE8FF 100%)'
                          : 'linear-gradient(180deg, #FFF085 0%, #E89A16 100%)'
                        : '#32140B',
                      color: active ? '#260C03' : '#FFE4A3',
                      border: active ? '1.6px solid #1B0904' : '1.4px solid #6E3B16',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {label} <span className="tabular">({count})</span>
                  </button>
                );
              })}
            </div>

            {/* Paginated 3-col sprite grid (max 18 cards/page -> ultra-light DOM!) */}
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
                    onClick={() => {
                      audio.playSfx('click');
                      setSelectedId(sp.id);
                      setShowHurt(chip === 'hurt' && hasRealHurtArt(sp));
                      setShowShiny(chip === 'shiny');
                    }}
                    style={{
                      padding: '4px 3px',
                      borderRadius: 7,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 1.5,
                      background: isSel
                        ? 'linear-gradient(180deg, #753816 0%, #4A1E0A 100%)'
                        : isCaught
                          ? 'linear-gradient(180deg, #421E11 0%, #2B1109 100%)'
                          : '#210D07',
                      border: isSel
                        ? '2.2px solid #FFE85E'
                        : isCaught
                          ? '1.6px solid #B9721D'
                          : '1.4px solid #522A14',
                      transition: 'border-color 70ms ease',
                    }}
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
                      <span className="tabular" style={{ fontSize: 11, fontWeight: 800, color: '#D8BD95' }}>
                        #{sp.dexId}
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                        {hasRealShinyArt(sp) && (
                          <span
                            title="五品异色形态"
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: '50%',
                              background: '#4CE8FF',
                              display: 'inline-block',
                            }}
                          />
                        )}
                        {isCaught && (
                          <svg width="10" height="9" viewBox="0 0 12 11" aria-label="已收服">
                            <polygon points="6,0.8 11.2,10 0.8,10" fill="#FFD24C" stroke="#1B0904" strokeWidth="1.4" />
                          </svg>
                        )}
                      </span>
                    </div>
                    <div
                      style={{
                        width: 50,
                        height: 44,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        opacity: isSeen ? 1 : 0.62,
                        filter: isSeen ? undefined : 'saturate(0.5) brightness(0.86)',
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
                        style={{ maxWidth: 46, maxHeight: 42, objectFit: 'contain' }}
                      />
                    </div>
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 900,
                        color: isSel ? '#FFF8CC' : isSeen ? '#FFF4E2' : '#C5AA88',
                        lineHeight: 1.15,
                        textAlign: 'center',
                        whiteSpace: 'normal',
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
                    marginTop: 6,
                    padding: '6px 8px',
                    borderRadius: 6,
                    background: '#381B0B',
                    border: '1.5px dashed #E6931B',
                    color: '#FFE88A',
                    fontSize: 12,
                    fontWeight: 800,
                  }}
                >
                  查看 {FULL_DEX_TOTAL} 全档案中的赵子龙等三国名将 →
                </button>
              )}

              {pagedWiki.length === 0 && (
                <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: 26, color: '#D5B992', fontSize: 13 }}>
                  没有找到匹配的精灵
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
                borderTop: '1px solid rgba(255,211,79,0.2)',
                flexShrink: 0,
              }}
            >
              <button
                type="button"
                className="flash-btn-secondary"
                disabled={safeWikiPage <= 1}
                onClick={() => {
                  audio.playSfx('pageFlip');
                  setWikiPage((p) => Math.max(1, p - 1));
                }}
                style={{ padding: '2px 10px', fontSize: 12 }}
              >
                ‹ 上页
              </button>
              <span className="tabular" style={{ fontSize: 12, fontWeight: 900, color: '#FFE499' }}>
                {safeWikiPage}/{wikiTotalPages} 页 · 共 {filteredWiki.length} 只
              </span>
              <button
                type="button"
                className="flash-btn-secondary"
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

          {/* Right hero spotlight card + <StatRadarChart> */}
          <div
            className="flash-subcard"
            style={{
              flex: 1,
              minWidth: 0,
              padding: '9px 13px',
              display: 'flex',
              flexDirection: 'column',
              gap: 7,
              overflow: 'hidden',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap', flexShrink: 0 }}>
              <span className="tabular" style={{ fontSize: 14, fontWeight: 900, color: '#FFD24C' }}>
                {fmtDex(selected.dexId)}
              </span>
              <span className="stroke-text" style={{ fontSize: 20, fontWeight: 900, color: '#FFFDF4' }}>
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
                  fontSize: 12,
                  fontWeight: 900,
                  background: caughtSet.has(selected.id)
                    ? '#4E3105'
                    : seenSet.has(selected.id)
                      ? '#123A5C'
                      : '#2A140D',
                  border: `1.5px solid ${
                    caughtSet.has(selected.id)
                      ? '#FFD24C'
                      : seenSet.has(selected.id)
                        ? '#60C5FF'
                        : '#704528'
                  }`,
                  color: caughtSet.has(selected.id)
                    ? '#FFE97D'
                    : seenSet.has(selected.id)
                      ? '#B8EBFF'
                      : '#CFAF89',
                }}
              >
                {caughtSet.has(selected.id) ? '已收服' : seenSet.has(selected.id) ? '已遇见' : '未遇见'}
              </span>
            </div>

            <div style={{ display: 'flex', gap: 10, alignItems: 'stretch', flex: 1, minHeight: 0 }}>
              {/* Spotlight sprite preview w/ 普通 / 异色形态 / 残血姿态 toggles */}
              <div
                className="flash-inset"
                style={{
                  width: 244,
                  flexShrink: 0,
                  padding: '7px 8px 6px',
                  background:
                    'radial-gradient(ellipse at 50% 52%, #6B3614 0%, #341509 58%, #1A0804 100%)',
                  borderColor: showShiny ? '#4CE8FF' : showHurt ? '#FF7566' : '#9E5E18',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'center' }}>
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
                      fontSize: 12,
                      fontWeight: 900,
                      background: !showShiny && !showHurt ? '#FFD24C' : '#2C1209',
                      color: !showShiny && !showHurt ? '#2B0F02' : '#FFE4A3',
                      border: '1.5px solid #1B0904',
                    }}
                  >
                    普通
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      audio.playSfx('click');
                      setShowShiny((v) => !v);
                    }}
                    style={{
                      padding: '2px 9px',
                      borderRadius: 99,
                      fontSize: 12,
                      fontWeight: 900,
                      background: showShiny
                        ? 'linear-gradient(90deg, #FF74C7, #4CE8FF)'
                        : '#2C1209',
                      color: showShiny ? '#1B0904' : '#B5F3FF',
                      border: '1.5px solid #1B0904',
                    }}
                  >
                    ★ 异色形态
                  </button>
                  {selectedHasHurt && (
                    <button
                      type="button"
                      onClick={() => {
                        audio.playSfx('click');
                        setShowHurt((v) => !v);
                      }}
                      style={{
                        padding: '2px 9px',
                        borderRadius: 99,
                        fontSize: 12,
                        fontWeight: 900,
                        background: showHurt ? '#FF6B57' : '#2C1209',
                        color: showHurt ? '#FFFDF6' : '#FFC2BA',
                        border: '1.5px solid #1B0904',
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
                  }}
                >
                  <DexSpriteStageImg
                    species={selected}
                    isShiny={showShiny}
                    isHurt={showHurt}
                    maxSize={138}
                  />
                </div>

                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 800,
                    color: showShiny ? '#9AF2FF' : showHurt ? '#FFC2B8' : '#E8CFA8',
                    textAlign: 'center',
                    lineHeight: 1.25,
                  }}
                >
                  {showHurt
                    ? '体力较低 · 疲惫姿态'
                    : showShiny
                      ? `${selectedHasShinyPng ? '五品异色 · ' : ''}${selected.shinyNote ?? '五品彩虹皇冠'}`
                      : `身高 ${selected.heightM}m · 体重 ${selected.weightKg}kg · 推荐${selected.recommendedNature}`}
                </div>
              </div>

              {/* Official shared <StatRadarChart> from Icons.tsx */}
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
                <div style={{ width: 204, height: 184, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                  <div style={{ transform: 'scale(0.86)', transformOrigin: 'center center' }}>
                    <StatRadarChart
                      ratios={selected.radarRatios}
                      values={selected.baseStats}
                      size={214}
                    />
                  </div>
                </div>
                <span className="flash-gold-ribbon tabular" style={{ fontSize: 13, padding: '2px 16px 2px 12px' }}>
                  种族总和：{bst}
                </span>
              </div>
            </div>

            {/* Evolution Chain */}
            <div
              className="flash-inset"
              style={{
                padding: '5px 9px',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                overflowX: 'auto',
                flexShrink: 0,
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 900, color: '#FFD24C', flexShrink: 0 }}>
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
                        <span style={{ fontSize: 13, fontWeight: 900, lineHeight: 1 }}>→</span>
                        {evoLabel && (
                          <span style={{ fontSize: 11, fontWeight: 800, color: '#FFE4A3', lineHeight: 1.1 }}>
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
                        gap: 5,
                        padding: '2px 8px',
                        borderRadius: 7,
                        background: node.id === selected.id ? '#683114' : '#2C1209',
                        border:
                          node.id === selected.id ? '2px solid #FFE85E' : '1.5px solid #7A4316',
                        color: '#FFFDF4',
                        fontSize: 12,
                        fontWeight: 900,
                        flexShrink: 0,
                      }}
                    >
                      <img
                        src={assetUrl(getSpriteAssetPath(node.id, false))}
                        alt={node.name}
                        draggable={false}
                        style={{ width: 26, height: 26, objectFit: 'contain' }}
                      />
                      <span>{node.name}</span>
                    </button>
                  </React.Fragment>
                );
              })}
            </div>

            {/* Bio & Obtain Tip */}
            <div
              className="parchment-box"
              style={{
                padding: '6px 11px',
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
                flexShrink: 0,
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.38, color: '#2B1203' }}>
                {selected.bio}
              </div>
              <div style={{ fontSize: 13, fontWeight: 900, color: '#6B2F06' }}>
                栖息获取：{selected.obtainTip}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Collapsible 收集奖励 + 极品5P异色奖励 drawer */}
      {showRewards && (
        <div
          style={{
            position: 'absolute',
            inset: 8,
            zIndex: 14,
            background: 'linear-gradient(180deg, #3A1408 0%, #1C0803 100%)',
            border: '3px solid #FFD24C',
            borderRadius: 10,
            padding: '12px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: 9,
            boxShadow: '0 10px 28px rgba(0,0,0,0.8)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="flash-gold-ribbon" style={{ fontSize: 15 }}>
                图鉴收集奖励
              </span>
              <span className="tabular" style={{ fontSize: 13, fontWeight: 800, color: '#FFE4A3' }}>
                已收服 {caughtCount} / {ALL_SPECIES.length} 种精灵
              </span>
            </div>
            <button
              type="button"
              className="flash-btn-secondary"
              onClick={() => setShowRewards(false)}
              style={{ padding: '4px 12px', fontSize: 13 }}
            >
              ✕ 收起
            </button>
          </div>

          {/* 极品收集奖励 featured card: 每收服 1 只 5 品异色 +5,000 珍珠 */}
          <div
            className="flash-subcard"
            style={{
              padding: '10px 14px',
              borderColor: '#4CE8FF',
              background: 'linear-gradient(90deg, #3A154A 0%, #15365E 52%, #2B1740 100%)',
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
                  background: '#0F223D',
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
                  className="flash-subcard"
                  style={{
                    padding: '9px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    borderColor: ready ? '#FFE85E' : claimed ? '#4E9A2A' : '#7A4316',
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
                            background: '#220B05',
                            border: '1px solid #8A5218',
                            fontSize: 13,
                            fontWeight: 800,
                            color: '#F5E0C0',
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
                        background: '#1E460E',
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
                    <span className="tabular" style={{ fontSize: 13, fontWeight: 800, color: '#CFAF89', flexShrink: 0 }}>
                      还差 {m.count - caughtCount} 种
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: 462 全图鉴档案 — PAGINATED 30 rows/page, playable species highlighted in warm gold */}
      {tab === 'archive' && (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 8, overflow: 'hidden' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, flexWrap: 'wrap' }}>
            <input
              type="text"
              value={archiveQuery}
              onChange={(e) => setArchiveQuery(e.target.value)}
              placeholder="搜精灵名 / 编号 / 备注（如：三国）..."
              style={{
                flex: 1,
                minWidth: 180,
                maxWidth: 270,
                height: 33,
                padding: '0 10px',
                borderRadius: 6,
                background: '#160703',
                border: '2px solid #8A5218',
                color: '#FFF9EE',
                fontSize: 13,
                fontWeight: 700,
              }}
            />
            <select
              value={archiveType}
              onChange={(e) => setArchiveType(e.target.value as ElementType | 'ALL')}
              aria-label="按属性筛选全图鉴"
              style={{
                height: 33,
                padding: '0 10px',
                borderRadius: 6,
                background: '#160703',
                border: '2px solid #8A5218',
                color: '#FFE4A3',
                fontSize: 13,
                fontWeight: 800,
              }}
            >
              <option value="ALL">全部属性</option>
              {ALL_TYPES.map((t) => (
                <option key={t} value={t}>
                  {TYPE_META[t].fullName}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={archivePlayableOnly ? 'flash-btn-primary' : 'flash-btn-secondary'}
              onClick={() => {
                audio.playSfx('click');
                setArchivePlayableOnly((v) => !v);
              }}
              style={{ height: 33, padding: '0 12px', fontSize: 13 }}
            >
              {archivePlayableOnly
                ? `仅看已开放 (${archivePlayableCount})`
                : `岛上现身 (${archivePlayableCount}/${FULL_DEX_TOTAL})`}
            </button>
            <span className="tabular" style={{ marginLeft: 'auto', fontSize: 13, fontWeight: 800, color: '#FFE4A3' }}>
              共 {filteredArchive.length} 条
            </span>
          </div>

          <div className="flash-inset" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr
                  style={{
                    position: 'sticky',
                    top: 0,
                    background: '#38160C',
                    borderBottom: '2px solid #B56E1A',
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
                        borderBottom: '1px solid #3C1B0F',
                        cursor: pid ? 'pointer' : 'default',
                        background: pid
                          ? caught
                            ? 'rgba(255, 210, 76, 0.16)'
                            : 'rgba(232, 152, 24, 0.12)'
                          : 'transparent',
                      }}
                    >
                      <td className="tabular" style={{ padding: '6px 10px', fontWeight: 800, color: pid ? '#FFD970' : '#DFC399' }}>
                        {fmtDex(e.id)}
                      </td>
                      <td style={{ padding: '6px 10px', fontWeight: 900, color: pid ? '#FFF5B8' : '#E3CEB0' }}>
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
                      <td style={{ padding: '6px 10px', color: pid ? '#F2DDB8' : '#CFAF89' }}>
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
                              background: caught ? '#664006' : '#522C08',
                              border: `1.5px solid ${caught ? '#FFE85E' : '#F0A324'}`,
                              color: caught ? '#FFF7B8' : '#FFE499',
                            }}
                          >
                            {caught ? '已收服 →' : '查看百科 →'}
                          </span>
                        ) : (
                          <span style={{ fontSize: 12, fontWeight: 700, color: '#9E8262' }}>
                            档案收录
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {pagedArchive.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ padding: 32, textAlign: 'center', color: '#D5B992', fontSize: 14 }}>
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
              className="flash-btn-secondary"
              disabled={safeArchivePage <= 1}
              onClick={() => {
                audio.playSfx('pageFlip');
                setArchivePage((p) => Math.max(1, p - 1));
              }}
              style={{ padding: '4px 14px', fontSize: 13 }}
            >
              ‹ 上一页
            </button>
            <span className="tabular" style={{ fontSize: 13, fontWeight: 900, color: '#FFE89E', minWidth: 136, textAlign: 'center' }}>
              第 {safeArchivePage} / {totalArchivePages} 页
            </span>
            <button
              type="button"
              className="flash-btn-secondary"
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
          <div className="flash-inset" style={{ padding: '10px 12px', flexShrink: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 900, color: '#FFE89E', marginBottom: 8 }}>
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
                      border: active ? '3px solid #FFF275' : '2px solid #1B0904',
                      boxShadow: active
                        ? '0 0 0 2px #1B0904, 0 0 14px rgba(255,232,94,0.72)'
                        : 'inset 0 1px 0 rgba(255,255,255,0.4), 0 2px 0 #1B0904',
                      textShadow: '0 1.5px 1px rgba(0,0,0,0.75)',
                      transform: active ? 'translateY(-2px) scale(1.04)' : 'none',
                      transition: 'transform 80ms ease',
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
                    background: '#381B0C',
                    border: '1.5px solid #D98A1A',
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
                  bg: 'linear-gradient(90deg, rgba(224,72,24,0.42) 0%, rgba(74,22,10,0.85) 100%)',
                  border: '#FF6B3D',
                  color: '#FFD6C4',
                },
                {
                  title: '打谁微弱 (0.5×)',
                  list: helperGroups.weak,
                  empty: '没有打不动（0.5×）的属性',
                  bg: 'linear-gradient(90deg, rgba(64,114,158,0.42) 0%, rgba(28,36,48,0.88) 100%)',
                  border: '#6AA7D8',
                  color: '#D4EEFF',
                },
                {
                  title: '固定 1 点伤害',
                  list: helperGroups.oneDmg,
                  empty: '没有攻击无效（固定 1 伤）的对手',
                  bg: 'linear-gradient(90deg, rgba(126,74,186,0.44) 0%, rgba(42,22,62,0.88) 100%)',
                  border: '#B985FF',
                  color: '#EBD6FF',
                },
                {
                  title: '害怕什么系 (被 2×)',
                  list: helperGroups.afraidOf,
                  empty: '目前没有双倍克制它的属性！',
                  bg: 'linear-gradient(90deg, rgba(214,146,20,0.42) 0%, rgba(62,34,10,0.88) 100%)',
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
                  boxShadow: '0 2px 0 #1B0904',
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
                    <span style={{ fontSize: 13, fontWeight: 700, color: '#DEC9AA' }}>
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
              color: '#FFE4A3',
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
          <div className="flash-inset" style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: 6 }}>
            <table style={{ borderCollapse: 'collapse', margin: '0 auto', fontSize: 12 }}>
              <thead>
                <tr>
                  <th style={{ padding: '2px 4px', color: '#FFE4A3', fontWeight: 900 }}>攻\防</th>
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
                                  ? '#2B4E6E'
                                  : mult === 0
                                    ? '#653C96'
                                    : hi
                                      ? '#3A1C11'
                                      : '#1B0B06',
                            color: mult === 1 ? '#6A4C3A' : '#FFFFFF',
                            border: hi ? '1px solid #FFD24C' : '1px solid #361A0E',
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
