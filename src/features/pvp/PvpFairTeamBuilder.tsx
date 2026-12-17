import React, { useEffect, useMemo, useState } from 'react';
import { getSkill } from '../../data/skills.ts';
import {
  PLAYABLE_SPECIES as ALL_SPECIES,
  getSpecies,
  getSpriteAssetPath,
  getSpriteShinyFilter,
} from '../../data/sprites.ts';
import { ALL_TYPES, TYPE_META } from '../../data/typeChart.ts';
import type { ElementType, NatureDef, SpriteInstance, StatKey, Stats } from '../../data/types.ts';
import {
  ADVANCED_NATURES_T2,
  ADVANCED_NATURES_T3,
  BASIC_NATURES_12,
  NATURES,
} from '../../data/world.ts';
import { audio } from '../../engine/audio.ts';
import { calcStats, getTotalEvs } from '../../engine/core.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import {
  GhibliEmptySlot,
  GhibliSelect,
  GhibliSlider,
  GhibliToggle,
  type GhibliSelectOption,
} from '../../components/FlashChrome.tsx';
import { HandPaintedIcon, SpriteBallIcon } from '../../components/Icons.tsx';
import {
  PVP_MAX_EV_SINGLE,
  PVP_MAX_EV_TOTAL,
  PVP_MAX_IV,
  type PvpFairBuildEntry,
} from '../../../shared/protocol.ts';
import { createDefaultFairTeam, saveFairTeam } from './pvpClient.ts';
import { PVP_STAT_META, getClientLegalSkillPool } from './pvpCopy.ts';

export interface PvpFairTeamBuilderProps {
  team: PvpFairBuildEntry[];
  onChangeTeam: (next: PvpFairBuildEntry[]) => void;
  onStartMatch?: () => void;
  onSaveTeam?: () => void;
}

const MAX_TEAM_SLOTS = 6;
const ZERO_EVS: Stats = { hp: 0, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };
const EV_STAT_ORDER: readonly StatKey[] = ['hp', 'atk', 'def', 'spatk', 'spdef', 'spd'];
const QUICK_TYPES: readonly ElementType[] = ['火', '水', '草', '电', '冰', '龙'];
const MORE_TYPES: readonly ElementType[] = ALL_TYPES.filter((t) => !QUICK_TYPES.includes(t));

const EFFORT_PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  sub: string;
  evs: Stats;
}> = [
  {
    id: 'atk_fast',
    label: '物攻快攻',
    sub: '攻+速',
    evs: { hp: 0, atk: 255, def: 0, spatk: 0, spdef: 0, spd: 255 },
  },
  {
    id: 'spa_burst',
    label: '特攻爆发',
    sub: '特攻+速',
    evs: { hp: 0, atk: 0, def: 0, spatk: 255, spdef: 0, spd: 255 },
  },
  {
    id: 'hp_tank',
    label: '体力肉盾',
    sub: '体+双防',
    evs: { hp: 255, atk: 0, def: 125, spatk: 0, spdef: 130, spd: 0 },
  },
  {
    id: 'balanced',
    label: '均衡',
    sub: '六维平均',
    evs: { hp: 85, atk: 85, def: 85, spatk: 85, spdef: 85, spd: 85 },
  },
];

function evsEqual(a: Stats, b: Stats): boolean {
  return (
    a.hp === b.hp &&
    a.atk === b.atk &&
    a.def === b.def &&
    a.spatk === b.spatk &&
    a.spdef === b.spdef &&
    a.spd === b.spd
  );
}

function makeFreshEntry(speciesId: string): PvpFairBuildEntry {
  const sp = getSpecies(speciesId);
  const pool = getClientLegalSkillPool(speciesId, 100);
  const isPhys = sp.baseStats.atk >= sp.baseStats.spatk;
  const nature = NATURES[sp.recommendedNature] ? sp.recommendedNature : isPhys ? '固执' : '谨慎';
  return {
    speciesId: sp.id,
    gender: 'M',
    nature,
    evs: isPhys
      ? { hp: 0, atk: 255, def: 0, spatk: 0, spdef: 0, spd: 255 }
      : { hp: 0, atk: 0, def: 0, spatk: 255, spdef: 0, spd: 255 },
    skillIds: pool.slice(-4),
    isShiny: false,
  };
}

/** Build a balanced, type-diverse 6-partner recommended team using verified legal moves. */
function createRecommendedFullTeam(): PvpFairBuildEntry[] {
  const base = createDefaultFairTeam();
  const pickedIds = new Set(base.map((b) => b.speciesId));
  const pickedTypes = new Set<ElementType>();
  for (const entry of base) {
    for (const t of getSpecies(entry.speciesId).types) pickedTypes.add(t);
  }

  const ranked = [...ALL_SPECIES].sort((a, b) => {
    const sumA =
      a.baseStats.hp + a.baseStats.atk + a.baseStats.def + a.baseStats.spatk + a.baseStats.spdef + a.baseStats.spd;
    const sumB =
      b.baseStats.hp + b.baseStats.atk + b.baseStats.def + b.baseStats.spatk + b.baseStats.spdef + b.baseStats.spd;
    return sumB - sumA;
  });

  const preferredTypes: ElementType[] = ['电', '冰', '龙', '钢', '飞', '超'];
  for (const want of preferredTypes) {
    if (base.length >= MAX_TEAM_SLOTS) break;
    const hit = ranked.find(
      (sp) =>
        !pickedIds.has(sp.id) &&
        sp.types.includes(want) &&
        getClientLegalSkillPool(sp.id, 100).length > 0,
    );
    if (hit) {
      base.push(makeFreshEntry(hit.id));
      pickedIds.add(hit.id);
      for (const t of hit.types) pickedTypes.add(t);
    }
  }

  for (const sp of ranked) {
    if (base.length >= MAX_TEAM_SLOTS) break;
    if (pickedIds.has(sp.id)) continue;
    if (getClientLegalSkillPool(sp.id, 100).length === 0) continue;
    if (sp.types.every((t) => pickedTypes.has(t)) && base.length < MAX_TEAM_SLOTS) continue;
    base.push(makeFreshEntry(sp.id));
    pickedIds.add(sp.id);
    for (const t of sp.types) pickedTypes.add(t);
  }

  return base.slice(0, MAX_TEAM_SLOTS);
}

function buildPreviewInstance(entry: PvpFairBuildEntry): SpriteInstance {
  return {
    uid: `preview_${entry.speciesId}`,
    speciesId: entry.speciesId,
    nickname: entry.nickname,
    level: 100,
    exp: 0,
    gender: entry.gender ?? 'M',
    hp: 1,
    ivs: {
      hp: PVP_MAX_IV,
      atk: PVP_MAX_IV,
      def: PVP_MAX_IV,
      spatk: PVP_MAX_IV,
      spdef: PVP_MAX_IV,
      spd: PVP_MAX_IV,
    },
    evs: { ...entry.evs },
    nature: entry.nature,
    crownGrade: 5,
    isShiny: Boolean(entry.isShiny),
    skillIds: [...entry.skillIds],
    skillPps: {},
    learnedSkillIds: [...entry.skillIds],
    charms: [null, null, null, null, null, null],
  };
}

function formatSkillPower(skillId: string): string {
  const sk = getSkill(skillId);
  if (sk.power > 0) return `威力 ${sk.power}`;
  if (sk.halfHp) return '威力 半血';
  if (sk.counter) return '威力 反击';
  if (sk.fixedDamage) return `威力 ${sk.fixedDamage}`;
  return '威力 -';
}

function formatKidNatureLabel(n: NatureDef, isRecommended: boolean): string {
  const star = isRecommended ? '★ ' : '';
  const tierTag = n.tier === 3 ? '巅峰·' : n.tier === 2 ? '进阶·' : '';
  if (!n.plus || !n.minus) return `${star}${n.name}（均衡）`;
  const plusShort = PVP_STAT_META.find((s) => s.key === n.plus)?.short ?? '';
  const minusShort = PVP_STAT_META.find((s) => s.key === n.minus)?.short ?? '';
  const pctPlus = Math.round((n.plusMult - 1) * 100);
  const pctMinus = Math.round((1 - n.minusMult) * 100);
  return `${star}${tierTag}${n.name}（+${pctPlus}%${plusShort} / -${pctMinus}%${minusShort}）`;
}

const MiniTypeChip: React.FC<{ type: ElementType; size?: number; fontSize?: number }> = ({
  type,
  size = 21,
  fontSize = 12,
}) => {
  const m = TYPE_META[type];
  return (
    <span
      title={m.fullName}
      className="pvp-gh-type-badge"
      style={{
        width: size,
        height: size,
        fontSize,
        background: `linear-gradient(180deg, ${m.highlight} 0%, ${m.bg} 46%, ${m.border} 100%)`,
      }}
    >
      {m.short}
    </span>
  );
};

const SpriteThumb: React.FC<{
  speciesId: string;
  isShiny?: boolean;
  size: number;
  alt?: string;
}> = ({ speciesId, isShiny = false, size, alt = '' }) => {
  const activeKey = `${speciesId}:${isShiny ? 1 : 0}`;
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const useFallback = failedKey === activeKey;

  const rawPath = getSpriteAssetPath(speciesId, isShiny && !useFallback);
  const shinyFilter = getSpriteShinyFilter(speciesId, isShiny, useFallback);

  return (
    <img
      key={`${activeKey}:${useFallback ? 1 : 0}`}
      src={assetUrl(rawPath)}
      alt={alt}
      width={size}
      height={size}
      draggable={false}
      onError={(e) => {
        if (applyLocalAssetFallback(e.currentTarget)) return;
        if (isShiny && !useFallback) {
          setFailedKey(activeKey);
        }
      }}
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        flexShrink: 0,
        filter: shinyFilter,
      }}
    />
  );
};

export const PvpFairTeamBuilder: React.FC<PvpFairTeamBuilderProps> = ({
  team,
  onChangeTeam,
  onStartMatch,
  onSaveTeam,
}) => {
  const [selectedSlot, setSelectedSlot] = useState(0);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | ElementType>('all');
  const [swapSkillIndex, setSwapSkillIndex] = useState<number | null>(null);
  const [showTweak, setShowTweak] = useState(true);
  const [savedFlash, setSavedFlash] = useState(false);

  const safeIdx = Math.min(Math.max(0, selectedSlot), Math.max(0, team.length - 1));
  const activeEntry = team[safeIdx] ?? team[0];

  useEffect(() => {
    setSwapSkillIndex(null);
  }, [safeIdx, activeEntry?.speciesId]);

  useEffect(() => {
    if (swapSkillIndex === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setSwapSkillIndex(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [swapSkillIndex]);

  const teamSpeciesSet = useMemo(() => new Set(team.map((t) => t.speciesId)), [team]);

  const filteredSpecies = useMemo(() => {
    const q = query.trim();
    return ALL_SPECIES.filter((sp) => {
      if (typeFilter !== 'all' && !sp.types.includes(typeFilter)) return false;
      if (q && !sp.name.includes(q) && !String(sp.dexId).includes(q)) return false;
      return true;
    }).sort((a, b) => {
      const totalA =
        a.baseStats.hp + a.baseStats.atk + a.baseStats.def + a.baseStats.spatk + a.baseStats.spdef + a.baseStats.spd;
      const totalB =
        b.baseStats.hp + b.baseStats.atk + b.baseStats.def + b.baseStats.spatk + b.baseStats.spdef + b.baseStats.spd;
      return totalB - totalA;
    });
  }, [query, typeFilter]);

  const legalSkills = useMemo(
    () => (activeEntry ? getClientLegalSkillPool(activeEntry.speciesId, 100) : []),
    [activeEntry],
  );

  const computedStats = useMemo(
    () => (activeEntry ? calcStats(buildPreviewInstance(activeEntry)) : null),
    [activeEntry],
  );

  const baseZeroEvStats = useMemo(
    () =>
      activeEntry
        ? calcStats(buildPreviewInstance({ ...activeEntry, evs: ZERO_EVS }))
        : null,
    [activeEntry],
  );

  const moreTypeOptions = useMemo<ReadonlyArray<GhibliSelectOption<'more' | ElementType>>>(
    () => [
      { value: 'more', label: '更多属性' },
      ...MORE_TYPES.map((t) => ({ value: t, label: TYPE_META[t].fullName })),
    ],
    [],
  );

  const activeSpecies = activeEntry ? getSpecies(activeEntry.speciesId) : null;

  const natureOptions = useMemo<ReadonlyArray<GhibliSelectOption<string>>>(() => {
    const rec = activeSpecies?.recommendedNature ?? '';
    const allNatures = [...BASIC_NATURES_12, ...ADVANCED_NATURES_T2, ...ADVANCED_NATURES_T3];
    return allNatures.map((n) => ({
      value: n.name,
      label: formatKidNatureLabel(n, n.name === rec),
    }));
  }, [activeSpecies?.recommendedNature]);

  if (!activeEntry || !computedStats || !baseZeroEvStats || !activeSpecies) return null;

  const usedEvTotal = getTotalEvs(activeEntry.evs);
  const remainEv = Math.max(0, PVP_MAX_EV_TOTAL - usedEvTotal);
  const isMoreTypeActive = typeFilter !== 'all' && MORE_TYPES.includes(typeFilter);

  const patchActive = (updater: (cur: PvpFairBuildEntry) => PvpFairBuildEntry) => {
    const next = team.map((item, idx) => (idx === safeIdx ? updater(item) : item));
    onChangeTeam(next);
  };

  const handlePickSpecies = (speciesId: string) => {
    audio.playSfx('cardSnap');
    if (speciesId === activeEntry.speciesId) return;
    patchActive(() => makeFreshEntry(speciesId));
  };

  const handleAddSlot = () => {
    if (team.length >= MAX_TEAM_SLOTS) return;
    audio.playSfx('cardSnap');
    const nextSp =
      ALL_SPECIES.find(
        (s) => !teamSpeciesSet.has(s.id) && getClientLegalSkillPool(s.id, 100).length > 0,
      ) ?? ALL_SPECIES[0];
    if (!nextSp) return;
    const next = [...team, makeFreshEntry(nextSp.id)];
    onChangeTeam(next);
    setSelectedSlot(next.length - 1);
  };

  const handleRemoveSlot = (idx: number) => {
    if (team.length <= 1) return;
    audio.playSfx('click');
    const next = team.filter((_, i) => i !== idx);
    onChangeTeam(next);
    setSelectedSlot(Math.min(safeIdx, next.length - 1));
  };

  const handleMoveSlot = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= team.length) return;
    audio.playSfx('cardSnap');
    const next = [...team];
    const tmp = next[idx];
    const swap = next[target];
    if (!tmp || !swap) return;
    next[idx] = swap;
    next[target] = tmp;
    onChangeTeam(next);
    setSelectedSlot(target);
  };

  const handleAssignSkill = (slotIdx: number, nextSkillId: string) => {
    audio.playSfx('cardSnap');
    patchActive((cur) => {
      const copy = [...cur.skillIds];
      const dupIdx = copy.indexOf(nextSkillId);
      if (dupIdx !== -1 && dupIdx !== slotIdx) {
        // Swap positions cleanly so unique moves are always preserved
        const prevAtSlot = copy[slotIdx];
        if (prevAtSlot) {
          copy[dupIdx] = prevAtSlot;
          copy[slotIdx] = nextSkillId;
        } else {
          copy.splice(dupIdx, 1);
          copy.push(nextSkillId);
        }
      } else if (slotIdx < copy.length) {
        copy[slotIdx] = nextSkillId;
      } else if (copy.length < 4) {
        copy.push(nextSkillId);
      }
      return { ...cur, skillIds: copy.slice(0, 4) };
    });
    setSwapSkillIndex(null);
  };

  const handleSetEv = (stat: StatKey, rawValue: number) => {
    if (!Number.isFinite(rawValue)) return;
    const clampedTarget = Math.max(0, Math.min(PVP_MAX_EV_SINGLE, Math.floor(rawValue)));
    patchActive((cur) => {
      const nextEvs: Stats = { ...cur.evs, [stat]: clampedTarget };
      let overflow = getTotalEvs(nextEvs) - PVP_MAX_EV_TOTAL;
      if (overflow > 0) {
        // Smoothly borrow deficit from highest other EV stats so dragging any slider ALWAYS responds at 510/510!
        while (overflow > 0) {
          const activeOthers = EV_STAT_ORDER.filter((k) => k !== stat && nextEvs[k] > 0);
          if (activeOthers.length === 0) break;
          activeOthers.sort((a, b) => nextEvs[b] - nextEvs[a]);
          const topVal = nextEvs[activeOthers[0]];
          const tied = activeOthers.filter((k) => nextEvs[k] === topVal);
          const nextLowerKey = activeOthers.find((k) => nextEvs[k] < topVal);
          const gap = nextLowerKey !== undefined ? topVal - nextEvs[nextLowerKey] : topVal;
          const maxBatch = gap * tied.length;
          if (overflow >= maxBatch && nextLowerKey !== undefined) {
            for (const k of tied) nextEvs[k] -= gap;
            overflow -= maxBatch;
          } else {
            const baseCut = Math.floor(overflow / tied.length);
            let remCut = overflow % tied.length;
            for (const k of tied) {
              const cut = Math.min(nextEvs[k], baseCut + (remCut > 0 ? 1 : 0));
              if (remCut > 0) remCut -= 1;
              nextEvs[k] -= cut;
              overflow -= cut;
            }
          }
        }
      }
      return {
        ...cur,
        evs: nextEvs,
      };
    });
  };

  const handleQuickBuild = () => {
    audio.playSfx('badge');
    const rec = createRecommendedFullTeam();
    onChangeTeam(rec);
    saveFairTeam(rec);
    setSelectedSlot(0);
    setSwapSkillIndex(null);
  };

  const handleSave = () => {
    audio.playSfx('coin');
    saveFairTeam(team);
    setSavedFlash(true);
    onSaveTeam?.();
    window.setTimeout(() => setSavedFlash(false), 1800);
  };

  return (
    <div className="pvp-gh-builder">
      {/* Top: 6 Big Floating Pokeball Team Slots on Warm Wood Tray */}
      <div className="pvp-gh-tray">
        <div className="pvp-gh-slots-row" role="list" aria-label="出战精灵槽位">
          {Array.from({ length: MAX_TEAM_SLOTS }, (_, idx) => {
            const entry = team[idx];
            if (!entry) {
              return (
                <button
                  key={`empty_${idx}`}
                  type="button"
                  className="pvp-gh-slot pvp-gh-slot--empty"
                  onClick={handleAddSlot}
                  title="点一下添加一位新伙伴"
                  aria-label={`添加第 ${idx + 1} 位伙伴`}
                >
                  <SpriteBallIcon size={26} variant="dim" />
                  <span className="pvp-gh-slot-empty-label">+ 空位 {idx + 1}</span>
                </button>
              );
            }
            const sp = getSpecies(entry.speciesId);
            const active = idx === safeIdx;
            return (
              <div
                key={`${entry.speciesId}_${idx}`}
                role="button"
                tabIndex={0}
                aria-pressed={active}
                className={`pvp-gh-slot${active ? ' pvp-gh-slot--active' : ''}`}
                onClick={() => {
                  audio.playSfx('cardSnap');
                  setSelectedSlot(idx);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedSlot(idx);
                  }
                }}
                title={`第 ${idx + 1} 位：${sp.name}（点击编辑）`}
              >
                <span className="pvp-gh-slot-idx pvp-gh-num">{idx + 1}</span>
                {team.length > 1 && (
                  <button
                    type="button"
                    className="pvp-gh-slot-rm"
                    aria-label={`移出 ${sp.name}`}
                    title="移出队伍"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveSlot(idx);
                    }}
                  >
                    <HandPaintedIcon name="close" size={11} color="#FFFFFF" />
                  </button>
                )}
                <SpriteThumb speciesId={entry.speciesId} isShiny={entry.isShiny} size={46} alt={sp.name} />
                <span className="pvp-gh-slot-name">{sp.name}</span>
              </div>
            );
          })}
        </div>

        <div className="pvp-gh-tray-actions">
          <button
            type="button"
            className="pvp-gh-btn pvp-gh-btn--meadow pvp-gh-btn--sm"
            onClick={handleQuickBuild}
            title="自动配出一支 6 只属性互补的强力队伍"
          >
            <HandPaintedIcon name="sparkle" size={14} color="#FFFCE0" />
            一键配好队
          </button>
          <button
            type="button"
            className="pvp-gh-btn pvp-gh-btn--gold pvp-gh-btn--sm"
            onClick={handleSave}
          >
            <HandPaintedIcon name="check" size={14} color="#1E0B03" />
            {savedFlash ? '已保存！' : '保存队伍'}
          </button>
        </div>
      </div>

      {/* Bottom 2-Column Airy Layout */}
      <div className="pvp-gh-builder-cols">
        {/* Left: Attribute Filter Pills + Large Sprite Picker Cards */}
        <section className="pvp-gh-parch-panel" aria-label="挑选精灵">
          <div className="pvp-gh-panel-bar">
            <div className="pvp-gh-filter-row" role="group" aria-label="按属性筛选精灵">
              <button
                type="button"
                className={`pvp-gh-type-pill${typeFilter === 'all' ? ' pvp-gh-type-pill--active' : ''}`}
                style={
                  typeFilter === 'all'
                    ? {
                        background: 'linear-gradient(180deg, #FFF3A8 0%, #F5B82E 100%)',
                        color: '#1E0B03',
                      }
                    : undefined
                }
                onClick={() => {
                  audio.playSfx('cardSnap');
                  setTypeFilter('all');
                }}
              >
                全部
              </button>
              {QUICK_TYPES.map((t) => {
                const m = TYPE_META[t];
                const isOn = typeFilter === t;
                return (
                  <button
                    key={t}
                    type="button"
                    className={`pvp-gh-type-pill${isOn ? ' pvp-gh-type-pill--active' : ''}`}
                    style={
                      isOn
                        ? {
                            background: `linear-gradient(180deg, ${m.highlight} 0%, ${m.bg} 55%, ${m.border} 100%)`,
                            color: '#FFFFFF',
                            WebkitTextStroke: '1.6px #1E0B03',
                            paintOrder: 'stroke fill',
                          }
                        : undefined
                    }
                    onClick={() => {
                      audio.playSfx('cardSnap');
                      setTypeFilter(isOn ? 'all' : t);
                    }}
                  >
                    {t}
                  </button>
                );
              })}
              <GhibliSelect<'more' | ElementType>
                ariaLabel="更多属性筛选"
                value={isMoreTypeActive ? typeFilter : 'more'}
                options={moreTypeOptions}
                onChange={(next) => {
                  setTypeFilter(next === 'more' ? 'all' : next);
                }}
                style={{ minWidth: 94, width: 102, marginLeft: 'auto' }}
              />
            </div>

            <div className="pvp-gh-search-row">
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜精灵名字或编号…"
                aria-label="搜索精灵"
                className="pvp-gh-search-input"
              />
              {query && (
                <button
                  type="button"
                  className="pvp-gh-btn pvp-gh-btn--wood pvp-gh-btn--sm"
                  style={{ height: 30, padding: '0 10px' }}
                  onClick={() => setQuery('')}
                >
                  清空
                </button>
              )}
              <span className="pvp-gh-count-chip pvp-gh-num">共 {filteredSpecies.length} 只</span>
            </div>
          </div>

          <div className="pvp-gh-picker-scroll">
            {filteredSpecies.length === 0 ? (
              <GhibliEmptySlot style={{ minHeight: 180, gap: 8 }}>
                <SpriteBallIcon size={34} variant="dim" />
                <span style={{ fontSize: 16, fontWeight: 900, color: '#2C1506' }}>
                  没找到这只精灵
                </span>
                <span style={{ fontSize: 14, fontWeight: 800, color: '#6E3E16' }}>
                  换个名字或点「全部」看看吧！
                </span>
              </GhibliEmptySlot>
            ) : (
              <div className="pvp-gh-picker-grid">
                {filteredSpecies.map((sp) => {
                  const isCurrent = sp.id === activeEntry.speciesId;
                  const inTeam = teamSpeciesSet.has(sp.id);
                  return (
                    <button
                      key={sp.id}
                      type="button"
                      className={[
                        'pvp-gh-picker-card',
                        isCurrent ? 'pvp-gh-picker-card--selected' : '',
                        !isCurrent && inTeam ? 'pvp-gh-picker-card--in-team' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      onClick={() => handlePickSpecies(sp.id)}
                    >
                      {isCurrent ? (
                        <span className="pvp-gh-picker-tag pvp-gh-picker-tag--cur">编辑中</span>
                      ) : inTeam ? (
                        <span className="pvp-gh-picker-tag">在队中</span>
                      ) : null}
                      <div className="pvp-gh-picker-art">
                        <SpriteThumb speciesId={sp.id} size={58} alt={sp.name} />
                      </div>
                      <span className="pvp-gh-picker-name">{sp.name}</span>
                      <span className="pvp-gh-picker-types">
                        {sp.types.map((t) => (
                          <MiniTypeChip key={t} type={t} size={20} fontSize={12} />
                        ))}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Right: Active Slot Clean Editor OR Inline Legal Skill Swap Grid */}
        <section className="pvp-gh-parch-panel" aria-label="编辑当前精灵">
          {swapSkillIndex !== null ? (
            <>
              <div className="pvp-gh-pool-head">
                <span className="pvp-gh-pool-title">
                  给 {activeSpecies.name} 换第 {swapSkillIndex + 1} 个招式
                </span>
                <button
                  type="button"
                  className="pvp-gh-btn pvp-gh-btn--gold pvp-gh-btn--sm"
                  style={{ height: 30, padding: '0 11px' }}
                  onClick={() => {
                    audio.playSfx('click');
                    setSwapSkillIndex(null);
                  }}
                >
                  ◀ 返回
                </button>
              </div>
              <div className="pvp-gh-pool-scroll">
                {legalSkills.map((sid) => {
                  const sk = getSkill(sid);
                  const equippedAt = activeEntry.skillIds.indexOf(sid);
                  const isEquipped = equippedAt !== -1;
                  return (
                    <button
                      key={sid}
                      type="button"
                      className={`pvp-gh-pool-item${isEquipped ? ' pvp-gh-pool-item--equipped' : ''}`}
                      onClick={() => handleAssignSkill(swapSkillIndex, sid)}
                    >
                      <div className="pvp-gh-row">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                          <MiniTypeChip type={sk.type} size={22} fontSize={12} />
                          <span
                            style={{
                              fontSize: 15,
                              fontWeight: 900,
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {sk.name}
                          </span>
                        </span>
                        {isEquipped && (
                          <span
                            style={{
                              fontSize: 12,
                              fontWeight: 900,
                              color: '#166534',
                              whiteSpace: 'nowrap',
                              flexShrink: 0,
                            }}
                          >
                            已带 #{equippedAt + 1}
                          </span>
                        )}
                      </div>
                      <div className="pvp-gh-row" style={{ fontSize: 12.5, fontWeight: 900, color: '#7C4415' }}>
                        <span>
                          {sk.category} · {formatSkillPower(sid)}
                        </span>
                        <span className="pvp-gh-num">PP {sk.pp}</span>
                      </div>
                      <div className="pvp-gh-pool-desc">{sk.description}</div>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="pvp-gh-editor">
              {/* Identity & Reorder & Shiny */}
              <div className="pvp-gh-editor-head">
                <div className="pvp-gh-editor-portrait">
                  <SpriteThumb
                    speciesId={activeEntry.speciesId}
                    isShiny={activeEntry.isShiny}
                    size={44}
                    alt={activeSpecies.name}
                  />
                </div>
                <div className="pvp-gh-editor-info">
                  <div className="pvp-gh-editor-name-row">
                    <span className="pvp-gh-editor-name">{activeSpecies.name}</span>
                    {activeSpecies.types.map((t) => (
                      <MiniTypeChip key={t} type={t} size={22} fontSize={12} />
                    ))}
                  </div>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span className="pvp-gh-editor-lv">第 {safeIdx + 1} 位 · 100 级</span>
                    <span className="pvp-gh-sub-hint">满天赋公平</span>
                  </div>
                </div>
                <div className="pvp-gh-editor-tools">
                  <button
                    type="button"
                    className="pvp-gh-icon-sq"
                    disabled={safeIdx === 0}
                    onClick={() => handleMoveSlot(safeIdx, -1)}
                    title="往前移一位"
                    aria-label="往前移一位"
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    className="pvp-gh-icon-sq"
                    disabled={safeIdx === team.length - 1}
                    onClick={() => handleMoveSlot(safeIdx, 1)}
                    title="往后移一位"
                    aria-label="往后移一位"
                  >
                    ›
                  </button>
                  <GhibliToggle
                    on={Boolean(activeEntry.isShiny)}
                    onLabel="异色"
                    offLabel="原色"
                    ariaLabel="切换异色外观"
                    onClick={() => patchActive((c) => ({ ...c, isShiny: !c.isShiny }))}
                  />
                </div>
              </div>

              {/* Nature GhibliSelect + Gender */}
              <div className="pvp-gh-row">
                <span className="pvp-gh-field-label">性格</span>
                <GhibliSelect<string>
                  ariaLabel="选择性格"
                  value={activeEntry.nature}
                  options={natureOptions}
                  onChange={(nextNature) => patchActive((c) => ({ ...c, nature: nextNature }))}
                  style={{ flex: 1, minWidth: 0 }}
                />
                <button
                  type="button"
                  className={`pvp-gh-gender-btn ${
                    (activeEntry.gender ?? 'M') === 'F'
                      ? 'pvp-gh-gender-btn--f'
                      : 'pvp-gh-gender-btn--m'
                  }`}
                  onClick={() => {
                    audio.playSfx('cardSnap');
                    patchActive((c) => ({ ...c, gender: (c.gender ?? 'M') === 'M' ? 'F' : 'M' }));
                  }}
                  title="点击切换雄雌"
                >
                  {(activeEntry.gender ?? 'M') === 'F' ? '雌 ♀' : '雄 ♂'}
                </button>
              </div>

              {/* 4 Big Colored Elemental Skill Chips */}
              <div className="pvp-gh-row">
                <span className="pvp-gh-field-label">出战招式（{activeEntry.skillIds.length}/4）</span>
                <span className="pvp-gh-sub-hint">点任意招式可更换</span>
              </div>
              <div className="pvp-gh-chip-grid">
                {[0, 1, 2, 3].map((slotIdx) => {
                  const sid = activeEntry.skillIds[slotIdx];
                  if (!sid) {
                    return (
                      <button
                        key={`sk_empty_${slotIdx}`}
                        type="button"
                        onClick={() => {
                          audio.playSfx('cardSnap');
                          setSwapSkillIndex(slotIdx);
                        }}
                        style={{ padding: 0, textAlign: 'center' }}
                      >
                        <GhibliEmptySlot label="+ 选招式" style={{ height: 50, fontSize: 13.5 }} />
                      </button>
                    );
                  }
                  const sk = getSkill(sid);
                  const m = TYPE_META[sk.type];
                  return (
                    <button
                      key={`${sid}_${slotIdx}`}
                      type="button"
                      className="pvp-gh-skill-chip"
                      style={{
                        background: `linear-gradient(180deg, ${m.highlight} 0%, ${m.cardBg} 46%, ${m.border} 100%)`,
                      }}
                      title={sk.description}
                      onClick={() => {
                        audio.playSfx('cardSnap');
                        setSwapSkillIndex(slotIdx);
                      }}
                    >
                      <MiniTypeChip type={sk.type} size={28} fontSize={14} />
                      <span className="pvp-gh-skill-chip-main">
                        <span className="pvp-gh-skill-chip-name">{sk.name}</span>
                        <span className="pvp-gh-skill-chip-meta pvp-gh-num">
                          {sk.category} · {formatSkillPower(sid)}
                        </span>
                      </span>
                      <span className="pvp-gh-skill-chip-swap">换</span>
                    </button>
                  );
                })}
              </div>

              {/* 4 One-Tap Kid-Friendly Effort Presets + Expandable Micro-Tweak */}
              <div className="pvp-gh-row">
                <span className="pvp-gh-field-label">
                  努力分配{' '}
                  <span className="pvp-gh-sub-hint pvp-gh-num">
                    ({usedEvTotal}/{PVP_MAX_EV_TOTAL})
                  </span>
                </span>
                <button
                  type="button"
                  className={`pvp-gh-pill${showTweak ? ' pvp-gh-pill--active' : ''}`}
                  style={{ height: 27, padding: '0 11px', fontSize: 12.5 }}
                  aria-expanded={showTweak}
                  onClick={() => {
                    audio.playSfx('cardSnap');
                    setShowTweak((v) => !v);
                  }}
                >
                  {showTweak ? '收起微调 ▲' : '微调 ▼'}
                </button>
              </div>
              <div className="pvp-gh-preset-grid">
                {EFFORT_PRESETS.map((preset) => {
                  const isActive = evsEqual(activeEntry.evs, preset.evs);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className={`pvp-gh-preset${isActive ? ' pvp-gh-preset--active' : ''}`}
                      onClick={() => {
                        audio.playSfx('cardSnap');
                        patchActive((c) => ({ ...c, evs: { ...preset.evs } }));
                      }}
                    >
                      <span className="pvp-gh-preset-title">{preset.label}</span>
                      <span className="pvp-gh-preset-sub">{preset.sub}</span>
                    </button>
                  );
                })}
              </div>

              {showTweak && (
                <div className="pvp-gh-tweak-box" role="region" aria-label="努力分配微调">
                  <div className="pvp-gh-ev-meter-row">
                    <div className="pvp-gh-ev-meter-head pvp-gh-num">
                      <span>
                        总努力 {usedEvTotal}/{PVP_MAX_EV_TOTAL} · 余 {remainEv}
                      </span>
                      <span className="pvp-gh-ev-meter-tip">满额拖动自动从高项匀出</span>
                    </div>
                    <div className="pvp-gh-ev-meter-track" aria-hidden="true">
                      <div
                        className="pvp-gh-ev-meter-fill"
                        style={{
                          width: `${Math.min(100, (usedEvTotal / PVP_MAX_EV_TOTAL) * 100)}%`,
                        }}
                      />
                    </div>
                    <button
                      type="button"
                      className="pvp-gh-icon-sq"
                      style={{ width: 'auto', padding: '0 8px', height: 24, fontSize: 12 }}
                      onClick={() => {
                        audio.playSfx('click');
                        patchActive((c) => ({
                          ...c,
                          evs: { ...ZERO_EVS },
                        }));
                      }}
                    >
                      全部清零
                    </button>
                  </div>
                  {PVP_STAT_META.map((st) => {
                    const val = activeEntry.evs[st.key];
                    const finalVal = computedStats[st.key];
                    const evDelta = Math.max(0, finalVal - baseZeroEvStats[st.key]);
                    return (
                      <div key={st.key} className="pvp-gh-ev-line">
                        <span>{st.label}</span>
                        <GhibliSlider
                          value={val}
                          min={0}
                          max={PVP_MAX_EV_SINGLE}
                          step={1}
                          ariaLabel={`${st.label}努力分配`}
                          formatValue={(v) => String(Math.round(v))}
                          onChange={(next) => handleSetEv(st.key, next)}
                        />
                        <input
                          type="number"
                          min={0}
                          max={PVP_MAX_EV_SINGLE}
                          step={1}
                          value={val}
                          aria-label={`${st.label}努力值数字输入`}
                          className="pvp-gh-ev-input pvp-gh-num"
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === '') {
                              handleSetEv(st.key, 0);
                              return;
                            }
                            const parsed = Number(raw);
                            if (Number.isFinite(parsed)) {
                              handleSetEv(st.key, parsed);
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="pvp-gh-icon-sq"
                          style={{ width: 24, height: 24, fontSize: 13 }}
                          disabled={val <= 0}
                          onClick={() => handleSetEv(st.key, val - 10)}
                          aria-label={`减少${st.label}`}
                        >
                          -
                        </button>
                        <button
                          type="button"
                          className="pvp-gh-icon-sq"
                          style={{ width: 24, height: 24, fontSize: 13 }}
                          disabled={val >= PVP_MAX_EV_SINGLE}
                          onClick={() => handleSetEv(st.key, val + 10)}
                          aria-label={`增加${st.label}`}
                        >
                          +
                        </button>
                        <span className="pvp-gh-ev-final pvp-gh-num" title="100级实际能力值（括号内为努力值加成）">
                          {finalVal}
                          <span className={`pvp-gh-ev-delta${evDelta > 0 ? ' pvp-gh-ev-delta--pos' : ''}`}>
                            (+{evDelta})
                          </span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Compact Bottom Live Stats Strip + Start Match Shortcut */}
              <div className="pvp-gh-stats-strip">
                <div className="pvp-gh-stat-pills pvp-gh-num" aria-label="100级能力值">
                  <span className="pvp-gh-stat-mini">体 {computedStats.hp}</span>
                  <span className="pvp-gh-stat-mini">攻 {computedStats.atk}</span>
                  <span className="pvp-gh-stat-mini">防 {computedStats.def}</span>
                  <span className="pvp-gh-stat-mini">特攻 {computedStats.spatk}</span>
                  <span className="pvp-gh-stat-mini">特防 {computedStats.spdef}</span>
                  <span className="pvp-gh-stat-mini">速 {computedStats.spd}</span>
                </div>
                {onStartMatch && (
                  <button
                    type="button"
                    className="pvp-gh-btn pvp-gh-btn--gold pvp-gh-btn--sm"
                    onClick={() => {
                      audio.playSfx('cardSnap');
                      saveFairTeam(team);
                      onStartMatch();
                    }}
                  >
                    <HandPaintedIcon name="sword" size={14} />
                    去开战
                  </button>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
