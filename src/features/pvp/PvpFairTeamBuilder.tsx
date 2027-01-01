import React, { useMemo, useRef, useState } from 'react';
import { getSkill } from '../../data/skills.ts';
import {
  PLAYABLE_SPECIES as ALL_SPECIES,
  getSpecies,
} from '../../data/sprites.ts';
import { ALL_TYPES, TYPE_META } from '../../data/typeChart.ts';
import type { ElementType, NatureDef, SpriteInstance, StatKey, Stats } from '../../data/types.ts';
import { ADVANCED_NATURES_T2, ADVANCED_NATURES_T3, BASIC_NATURES_12, NATURES } from '../../data/world.ts';
import { audio } from '../../engine/audio.ts';
import { calcStats, getTotalEvs } from '../../engine/core.ts';
import { Art } from '../../components/scenes/Scene.tsx';
import { useWideLandscapeStageWidth } from '../../utils/stageViewportFit.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../../v2/runtime/interactionGuards.ts';
import { BuilderPet, FairBuilderStage, type Sheet } from './FairBuilderStage.tsx';
import './FairBuilderScene.css';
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
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [candidate, setCandidate] = useState<string>();
  const sceneRef = useRef<HTMLDivElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  useWideLandscapeStageWidth(sceneRef, '--fb-stage-width');
  const safeIdx = Math.min(selectedSlot, team.length - 1);
  const activeEntry = team[safeIdx];
  const adding = selectedSlot >= team.length;

  const open = (index: number, next: Sheet) => {
    audio.playSfx('cardSnap');
    setSelectedSlot(index);
    setQuery('');
    setTypeFilter('all');
    setCandidate(undefined);
    setSwapSkillIndex(null);
    setSheet(next);
  };
  const close = () => {
    if (swapSkillIndex !== null) setSwapSkillIndex(null);
    else setSheet(null);
  };
  useV2FocusTrap(drawer, sheet !== null);
  useV2EscapeHatch('fair-scroll', sheet !== null, close, 80);

  const teamSpeciesSet = useMemo(() => new Set(team.map((t) => t.speciesId)), [team]);

  const filteredSpecies = useMemo(() => {
    if (sheet !== 'pick') return [];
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
  }, [query, typeFilter, sheet]);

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

  const confirmPick = () => {
    if (!candidate || teamSpeciesSet.has(candidate)) return;
    const entry = makeFreshEntry(candidate);
    if (!entry.skillIds.length) return;
    audio.playSfx('cardSnap');
    if (adding) {
      // Match payloads are dense arrays. A later empty pedestal fills the first vacancy.
      onChangeTeam([...team, entry]);
      setSelectedSlot(team.length);
    } else {
      patchActive(() => entry);
    }
    setSheet(null);
  };

  const handleRemoveSlot = (idx: number) => {
    if (team.length <= 1) return;
    audio.playSfx('click');
    const next = team.filter((_, i) => i !== idx);
    onChangeTeam(next);
    setSelectedSlot(Math.min(safeIdx, next.length - 1));
    setSheet(null);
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
    if (!legalSkills.includes(nextSkillId)) return;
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

  const handleSave = () => {
    audio.playSfx('coin');
    saveFairTeam(team);
    onSaveTeam?.();
    setSheet(null);
  };
  const choosing = sheet === 'pick';
  const title = choosing ? (adding ? '添加第 ' + (team.length + 1) : '替换第 ' + (selectedSlot + 1)) + ' 位'
    : swapSkillIndex !== null ? '换第 ' + (swapSkillIndex + 1) + ' 招' : activeSpecies.name;
  const tabs = [['skills', '招式'], ['details', '性格与外观'], ['effort', '努力分配']] as const;

  return (
    <div ref={sceneRef} className="sc-scene fb-scene" data-scene="fair-builder" data-open={!!sheet}>
      <FairBuilderStage team={team} slot={sheet ? selectedSlot : safeIdx} opened={!!sheet} open={open}
        save={handleSave} start={onStartMatch} quick={() => {
          audio.playSfx('badge');
          onChangeTeam(createRecommendedFullTeam());
          setSelectedSlot(0);
        }} />
      {sheet && <div className="fb-overlay" onClick={e => { if (e.target === e.currentTarget) close(); }}>
        <div className="fb-drawer" ref={drawer} role="dialog" aria-modal="true" aria-label={title}>
          <Art className="fb-scroll" path="./assets/v3-scenes/b2-builder-scroll.webp" />
          <div className="fb-page">
            <h3 data-v2-autofocus="true" tabIndex={-1}>{title}</h3>
            <Art className="fb-rule" path="./assets/v3-scenes/b2-settings-rule.webp" />
            {choosing ? <>
              <div className="fb-filters">
                <input type="search" value={query} placeholder="名字或编号" aria-label="搜索精灵"
                  onChange={e => { setQuery(e.currentTarget.value); setCandidate(undefined); }} />
                <select aria-label="按属性筛选精灵" value={typeFilter}
                  onChange={e => { setTypeFilter(e.currentTarget.value as ElementType | 'all'); setCandidate(undefined); }}>
                  <option value="all">全部属性</option>
                  {ALL_TYPES.map(t => <option key={t} value={t}>{TYPE_META[t].fullName}</option>)}
                </select>
              </div>
              <div className="fb-list fb-cards" key={typeFilter + query} aria-label="挑选精灵">
                {!filteredSpecies.length && <span>没找到，换个名字试试。</span>}
                {filteredSpecies.map(sp => {
                  const present = teamSpeciesSet.has(sp.id);
                  const selected = candidate === sp.id;
                  return <button type="button" key={sp.id} className="fb-card" aria-pressed={selected}
                    disabled={present || getClientLegalSkillPool(sp.id).length === 0}
                    onClick={() => { audio.playSfx('cardSnap'); setCandidate(sp.id); }}>
                    <Art className="fb-frame" path="./assets/v3-scenes/b2-builder-slot.webp" />
                    <BuilderPet id={sp.id} />
                    <b>{sp.name}</b>
                    {present && <small>在队</small>}
                    {selected && <Art className="fb-star" path="./assets/v3-scenes/b2-builder-star.webp" />}
                  </button>;
                })}
              </div>
            </> : swapSkillIndex !== null ? (
              <div className="fb-list fb-skills" key="pool" aria-label="可学招式">
                {legalSkills.map(id => {
                  const skill = getSkill(id);
                  const at = activeEntry.skillIds.indexOf(id);
                  return <button type="button" key={id} className="fb-btn" aria-pressed={at >= 0}
                    title={skill.description} onClick={() => handleAssignSkill(swapSkillIndex, id)}>
                    <b>{skill.name}{at >= 0 && ' · ' + (at + 1)}</b>
                    <small>{skill.type} · {skill.category} · {formatSkillPower(id)}</small>
                  </button>;
                })}
              </div>
            ) : <>
              <nav aria-label="精灵培养">
                {tabs.map(([id, label]) => <button type="button" key={id} className="fb-btn"
                  aria-pressed={sheet === id} onClick={() => setSheet(id)}>{label}</button>)}
              </nav>
              <div className="fb-list" key={sheet}>
                {sheet === 'skills' ? <>
                  <p>100 级 · 点招式替换</p>
                  <div className="fb-skills">
                    {[0, 1, 2, 3].map(i => {
                      const id = activeEntry.skillIds[i];
                      const skill = id && getSkill(id);
                      return <button type="button" key={i} className="fb-btn" onClick={() => setSwapSkillIndex(i)}
                        aria-description={skill ? skill.description : undefined}>
                        {skill ? <><b>{skill.name}</b>
                          <small>{skill.type} · {skill.category} · {formatSkillPower(id)}</small></> : '选招式'}
                      </button>;
                    })}
                  </div>
                  <p aria-label="100级能力值" className="fb-stats">
                    {PVP_STAT_META.map(s => <span key={s.key}>{s.label} {computedStats[s.key]}</span>)}
                  </p>
                </> : sheet === 'details' ? <>
                  <div className="fb-appearance">
                    <BuilderPet id={activeEntry.speciesId} shiny={activeEntry.isShiny} />
                    <button type="button" className="fb-btn" aria-label="切换异色外观" aria-pressed={!!activeEntry.isShiny}
                      onClick={() => patchActive(c => ({ ...c, isShiny: !c.isShiny }))}>{activeEntry.isShiny ? '异色' : '原色'}</button>
                    <button type="button" className="fb-btn" aria-label="切换雄雌"
                      onClick={() => patchActive(c => ({ ...c, gender: c.gender === 'F' ? 'M' : 'F' }))}>
                      {activeEntry.gender === 'F' ? '雌' : '雄'}
                    </button>
                  </div>
                  <select aria-label="选择性格" value={activeEntry.nature} onChange={e => {
                    const nature = e.currentTarget.value;
                    patchActive(c => ({ ...c, nature }));
                  }}>
                    {natureOptions.map(n => <option key={n.value} value={n.value}>{n.label}</option>)}
                  </select>
                  <div className="fb-order">
                    <button type="button" className="fb-btn" disabled={!safeIdx} onClick={() => handleMoveSlot(safeIdx, -1)}>往前移一位</button>
                    <button type="button" className="fb-btn" disabled={safeIdx === team.length - 1}
                      onClick={() => handleMoveSlot(safeIdx, 1)}>往后移一位</button>
                    <button type="button" className="fb-btn" disabled={team.length <= 1} aria-label={'移出 ' + activeSpecies.name}
                      onClick={() => handleRemoveSlot(safeIdx)}>移出队伍</button>
                  </div>
                </> : <>
                  <div className="fb-total">{usedEvTotal}/{PVP_MAX_EV_TOTAL} · 余 {remainEv}
                    <button type="button" className="fb-btn" onClick={() => patchActive(c => ({ ...c, evs: { ...ZERO_EVS } }))}>全部清零</button>
                  </div>
                  <div className="fb-presets" role="group" aria-label="推荐努力分配">
                    {EFFORT_PRESETS.map(p => <button type="button" className="fb-btn" key={p.id}
                      aria-pressed={evsEqual(p.evs, activeEntry.evs)}
                      onClick={() => patchActive(c => ({ ...c, evs: { ...p.evs } }))}>{p.label}</button>)}
                  </div>
                  {PVP_STAT_META.map(({ key, label }) => {
                    const val = activeEntry.evs[key];
                    return <div className="fb-ev" key={key}>
                      <b>{label}</b>
                      <span className="fb-rail"><input type="range" aria-label={label + '努力分配'} min={0} max={PVP_MAX_EV_SINGLE}
                        value={val} onChange={e => handleSetEv(key, Number(e.currentTarget.value))} /></span>
                      <input type="number" inputMode="numeric" aria-label={label + '努力值数字输入'} min={0}
                        max={PVP_MAX_EV_SINGLE} value={val} onFocus={e => e.target.select()}
                        onChange={e => handleSetEv(key, Number(e.currentTarget.value))} />
                      <button type="button" className="fb-btn" aria-label={'减少' + label} disabled={!val}
                        onClick={() => handleSetEv(key, val - 10)}>−</button>
                      <button type="button" className="fb-btn" aria-label={'增加' + label} disabled={val >= PVP_MAX_EV_SINGLE}
                        onClick={() => handleSetEv(key, val + 10)}>＋</button>
                      <small>{computedStats[key]} (+{computedStats[key] - baseZeroEvStats[key]})</small>
                    </div>;
                  })}
                </>}
              </div>
            </>}
            <footer>
              {swapSkillIndex !== null ? <button type="button" className="fb-btn" onClick={close}>返回</button> : choosing ? <>
                <button type="button" className="fb-btn" onClick={close}>取消</button>
                <button type="button" className="fb-btn fb-gold" disabled={!candidate || teamSpeciesSet.has(candidate)}
                  onClick={confirmPick}>{adding ? '确认添加' : '确认替换'}</button>
              </> : <>
                <button type="button" className="fb-btn" onClick={() => open(safeIdx, 'pick')}>换精灵</button>
                <button type="button" className="fb-btn fb-gold" onClick={handleSave}>保存队伍</button>
              </>}
            </footer>
          </div>
        </div>
      </div>}
    </div>
  );
};
