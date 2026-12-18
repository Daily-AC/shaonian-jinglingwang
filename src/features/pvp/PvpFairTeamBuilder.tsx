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
import { ADVANCED_NATURES_T2, ADVANCED_NATURES_T3, BASIC_NATURES_12, NATURES } from '../../data/world.ts';
import { audio } from '../../engine/audio.ts';
import { calcStats, getTotalEvs } from '../../engine/core.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { V2GameButton, V2TabsBar } from '../../v2/kit/V2SurfaceKit.tsx';
import { useV2EscapeHatch } from '../../v2/runtime/interactionGuards.ts';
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

const EFFORT_PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  evs: Stats;
}> = [
  {
    id: 'atk_fast',
    label: '物攻快攻',
    evs: { hp: 0, atk: 255, def: 0, spatk: 0, spdef: 0, spd: 255 },
  },
  {
    id: 'spa_burst',
    label: '特攻爆发',
    evs: { hp: 0, atk: 0, def: 0, spatk: 255, spdef: 0, spd: 255 },
  },
  {
    id: 'hp_tank',
    label: '体力肉盾',
    evs: { hp: 255, atk: 0, def: 125, spatk: 0, spdef: 130, spd: 0 },
  },
  {
    id: 'balanced',
    label: '均衡',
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
      a.baseStats.hp +
      a.baseStats.atk +
      a.baseStats.def +
      a.baseStats.spatk +
      a.baseStats.spdef +
      a.baseStats.spd;
    const sumB =
      b.baseStats.hp +
      b.baseStats.atk +
      b.baseStats.def +
      b.baseStats.spatk +
      b.baseStats.spdef +
      b.baseStats.spd;
    return sumB - sumA;
  });

  const preferredTypes: ElementType[] = ['电', '冰', '龙', '钢', '飞', '超'];
  for (const want of preferredTypes) {
    if (base.length >= MAX_TEAM_SLOTS) break;
    const hit = ranked.find(
      (sp) => !pickedIds.has(sp.id) && sp.types.includes(want) && getClientLegalSkillPool(sp.id, 100).length > 0,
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
      loading="lazy"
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
  const [editor, setEditor] = useState<'skills' | 'effort' | 'details'>('skills');
  const [savedFlash, setSavedFlash] = useState(false);

  const safeIdx = Math.min(Math.max(0, selectedSlot), Math.max(0, team.length - 1));
  const activeEntry = team[safeIdx] ?? team[0];

  useEffect(() => {
    setSwapSkillIndex(null);
  }, [safeIdx, activeEntry?.speciesId]);

  useV2EscapeHatch('fair-skill', swapSkillIndex !== null, () => setSwapSkillIndex(null), 80);
  useEffect(() => {
    if (!savedFlash) return;
    const timer = window.setTimeout(() => setSavedFlash(false), 1800);
    return () => window.clearTimeout(timer);
  }, [savedFlash]);

  const teamSpeciesSet = useMemo(() => new Set(team.map((t) => t.speciesId)), [team]);

  const filteredSpecies = useMemo(() => {
    const q = query.trim();
    return ALL_SPECIES.filter((sp) => {
      if (typeFilter !== 'all' && !sp.types.includes(typeFilter)) return false;
      if (q && !sp.name.includes(q) && !String(sp.dexId).includes(q)) return false;
      return true;
    }).sort((a, b) => {
      const totalA =
        a.baseStats.hp +
        a.baseStats.atk +
        a.baseStats.def +
        a.baseStats.spatk +
        a.baseStats.spdef +
        a.baseStats.spd;
      const totalB =
        b.baseStats.hp +
        b.baseStats.atk +
        b.baseStats.def +
        b.baseStats.spatk +
        b.baseStats.spdef +
        b.baseStats.spd;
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
    () => (activeEntry ? calcStats(buildPreviewInstance({ ...activeEntry, evs: ZERO_EVS })) : null),
    [activeEntry],
  );

  const activeSpecies = activeEntry ? getSpecies(activeEntry.speciesId) : null;

  const natureOptions = useMemo(() => {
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
      ALL_SPECIES.find((s) => !teamSpeciesSet.has(s.id) && getClientLegalSkillPool(s.id, 100).length > 0) ??
      ALL_SPECIES[0];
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
  };

  return (
    <div className="isle-stack ring-builder">
      <div className="ring-slots" aria-label="出战精灵槽位">
        {Array.from({ length: MAX_TEAM_SLOTS }, (_, idx) => {
          const entry = team[idx];
          if (!entry)
            return (
              <button
                key={idx}
                className="isle-tile"
                type="button"
                onClick={handleAddSlot}
                aria-label={`添加第 ${idx + 1} 位伙伴`}
              >
                ＋ 空位 {idx + 1}
              </button>
            );
          const name = getSpecies(entry.speciesId).name;
          return (
            <button
              key={idx}
              className="isle-tile"
              type="button"
              aria-pressed={safeIdx === idx}
              onClick={() => {
                audio.playSfx('cardSnap');
                setSelectedSlot(idx);
              }}
            >
              <SpriteThumb speciesId={entry.speciesId} size={53} isShiny={entry.isShiny} />
              {entry.nickname || name}
            </button>
          );
        })}
      </div>
      <div className="ring-grid ring-workbench">
        <section className="isle-stack" aria-label="挑选精灵">
          <div className="isle-row">
            <input
              className="isle-field"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜精灵名字或编号…"
              aria-label="搜索精灵"
            />
            <select
              className="isle-field"
              aria-label="按属性筛选精灵"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.currentTarget.value as ElementType | 'all')}
            >
              <option value="all">全部属性</option>
              {ALL_TYPES.map((t) => (
                <option key={t} value={t}>
                  {TYPE_META[t].fullName}
                </option>
              ))}
            </select>
          </div>
          <div className="isle-scroll ring-picker" key={typeFilter + query}>
            {!filteredSpecies.length && <small>没有找到这只精灵，换个名字试试。</small>}
            {filteredSpecies.map((sp) => (
              <button
                key={sp.id}
                type="button"
                className="isle-tile"
                aria-pressed={activeEntry.speciesId === sp.id}
                onClick={() => handlePickSpecies(sp.id)}
              >
                <SpriteThumb speciesId={sp.id} size={62} />
                <b>{sp.name}</b>
                <small>
                  {sp.types.join(' / ')}
                  {teamSpeciesSet.has(sp.id) && ' · 在队'}
                </small>
              </button>
            ))}
          </div>
        </section>
        <section className="isle-stack isle-sheet" aria-label="编辑出战精灵">
          {swapSkillIndex !== null ? (
            <>
              <div className="isle-row">
                <b>
                  给 {activeSpecies.name} 换第 {swapSkillIndex + 1} 个招式
                </b>
                <V2GameButton className="isle-compact" tone="wood" onClick={() => setSwapSkillIndex(null)}>
                  返回
                </V2GameButton>
              </div>
              <div className="ring-grid isle-scroll">
                {legalSkills.map((sid) => {
                  const skill = getSkill(sid);
                  const slot = activeEntry.skillIds.indexOf(sid);
                  return (
                    <button
                      type="button"
                      key={sid}
                      className="isle-tile"
                      aria-pressed={slot >= 0}
                      onClick={() => handleAssignSkill(swapSkillIndex, sid)}
                    >
                      <b>
                        {skill.name}
                        {slot >= 0 && ` · 已带 #${slot + 1}`}
                      </b>
                      <small>
                        {skill.type} · {skill.category} · {formatSkillPower(sid)}
                      </small>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <V2TabsBar
                label="精灵培养"
                tabs={[
                  { id: 'skills', label: '招式' },
                  { id: 'details', label: '性格与外观' },
                  { id: 'effort', label: '努力分配' },
                ]}
                value={editor}
                onChange={setEditor}
              />
              {editor === 'skills' ? (
                <>
                  <div className="isle-row">
                    <b>{activeSpecies.name} · Lv.100</b>
                    <small>点招式替换</small>
                  </div>
                  <div className="ring-grid">
                    {[0, 1, 2, 3].map((idx) => {
                      const sid = activeEntry.skillIds[idx];
                      const sk = sid ? getSkill(sid) : null;
                      return (
                        <button
                          key={idx}
                          className="isle-tile"
                          type="button"
                          onClick={() => setSwapSkillIndex(idx)}
                          aria-description={sk?.description}
                        >
                          {sk ? (
                            <>
                              <b>{sk.name}</b>
                              <small>
                                {sk.type} · {sk.category} · {formatSkillPower(sid)}
                              </small>
                            </>
                          ) : (
                            '＋ 选招式'
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <small aria-label="100级能力值">
                    {PVP_STAT_META.map((s) => `${s.short} ${computedStats[s.key]}`).join('　')}
                  </small>
                </>
              ) : editor === 'details' ? (
                <>
                  <div className="isle-row">
                    <SpriteThumb
                      speciesId={activeEntry.speciesId}
                      isShiny={activeEntry.isShiny}
                      size={68}
                      alt={activeSpecies.name}
                    />
                    <strong>{activeSpecies.name}</strong>
                    <V2GameButton
                      tone="wood"
                      className="isle-compact"
                      aria-label="切换异色外观"
                      aria-pressed={!!activeEntry.isShiny}
                      onClick={() => patchActive((c) => ({ ...c, isShiny: !c.isShiny }))}
                    >
                      {activeEntry.isShiny ? '异色' : '原色'}
                    </V2GameButton>
                    <V2GameButton
                      tone="wood"
                      className="isle-compact"
                      aria-label="切换雄雌"
                      onClick={() => patchActive((c) => ({ ...c, gender: c.gender === 'F' ? 'M' : 'F' }))}
                    >
                      {activeEntry.gender === 'F' ? '雌' : '雄'}
                    </V2GameButton>
                  </div>
                  <select
                    className="isle-field"
                    aria-label="选择性格"
                    value={activeEntry.nature}
                    onChange={(e) => patchActive((c) => ({ ...c, nature: e.currentTarget.value }))}
                  >
                    {natureOptions.map((n) => (
                      <option key={n.value} value={n.value}>
                        {n.label}
                      </option>
                    ))}
                  </select>
                  <div className="isle-row">
                    <V2GameButton
                      tone="wood"
                      className="isle-compact"
                      disabled={safeIdx === 0}
                      onClick={() => handleMoveSlot(safeIdx, -1)}
                    >
                      往前移一位
                    </V2GameButton>
                    <V2GameButton
                      tone="wood"
                      className="isle-compact"
                      disabled={safeIdx === team.length - 1}
                      onClick={() => handleMoveSlot(safeIdx, 1)}
                    >
                      往后移一位
                    </V2GameButton>
                    <V2GameButton
                      tone="wood"
                      className="isle-compact"
                      disabled={team.length <= 1}
                      aria-label={`移出 ${activeSpecies.name}`}
                      onClick={() => handleRemoveSlot(safeIdx)}
                    >
                      移出队伍
                    </V2GameButton>
                  </div>
                </>
              ) : (
                <div className="isle-scroll">
                  <div className="isle-row">
                    {activeSpecies.name} · {usedEvTotal}/{PVP_MAX_EV_TOTAL} · 余 {remainEv}
                    <V2GameButton
                      className="isle-compact"
                      tone="wood"
                      onClick={() => patchActive((c) => ({ ...c, evs: { ...ZERO_EVS } }))}
                    >
                      全部清零
                    </V2GameButton>
                  </div>
                  <V2TabsBar
                    label="推荐努力分配"
                    tabs={EFFORT_PRESETS}
                    value={EFFORT_PRESETS.find((p) => evsEqual(p.evs, activeEntry.evs))?.id ?? ''}
                    onChange={(id) => {
                      const preset = EFFORT_PRESETS.find((p) => p.id === id);
                      if (preset) patchActive((c) => ({ ...c, evs: { ...preset.evs } }));
                    }}
                  />
                  {PVP_STAT_META.map(({ key, label }) => {
                    const val = activeEntry.evs[key];
                    return (
                      <div key={key} className="ring-ev">
                        <b>{label}</b>
                        <input
                          type="range"
                          min={0}
                          max={PVP_MAX_EV_SINGLE}
                          value={val}
                          aria-label={`${label}努力分配`}
                          onChange={(e) => handleSetEv(key, Number(e.currentTarget.value))}
                        />
                        <input
                          type="number"
                          className="isle-field"
                          min={0}
                          max={PVP_MAX_EV_SINGLE}
                          value={val}
                          aria-label={`${label}努力值数字输入`}
                          onChange={(e) => handleSetEv(key, Number(e.currentTarget.value))}
                        />
                        <button
                          type="button"
                          className="isle-tile"
                          disabled={val <= 0}
                          onClick={() => handleSetEv(key, val - 10)}
                          aria-label={`减少${label}`}
                        >
                          −
                        </button>
                        <button
                          type="button"
                          className="isle-tile"
                          disabled={val >= PVP_MAX_EV_SINGLE}
                          onClick={() => handleSetEv(key, val + 10)}
                          aria-label={`增加${label}`}
                        >
                          ＋
                        </button>
                        <small>
                          {computedStats[key]} (+{computedStats[key] - baseZeroEvStats[key]})
                        </small>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>
      </div>
      <div className="isle-actions">
        <V2GameButton tone="wood" onClick={handleQuickBuild}>
          一键配好队
        </V2GameButton>
        <V2GameButton onClick={handleSave}>{savedFlash ? '已保存！' : '保存队伍'}</V2GameButton>
        {onStartMatch && (
          <V2GameButton
            tone="wood"
            onClick={() => {
              saveFairTeam(team);
              onStartMatch();
            }}
          >
            去开战
          </V2GameButton>
        )}
      </div>
    </div>
  );
};
