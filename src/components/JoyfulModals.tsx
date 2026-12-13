import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { COSTUMES_BY_ID, ITEMS, PLAYER_GOALS } from '../data/world.ts';
import { getSkill } from '../data/skills.ts';
import { getSpecies, getSpriteAssetPath, getSpriteShinyFilter } from '../data/sprites.ts';
import { IMMUNE_PAIRS_16, TYPE_META } from '../data/typeChart.ts';
import type { ElementType, GoalDef, SaveSlot, SpriteInstance } from '../data/types.ts';
import { calcStats, getDisplaySpeciesId, healParty } from '../engine/core.ts';
import { audio } from '../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import {
  FlashModal,
  PearlDot,
  StampBadge,
  UiIcon,
} from './FlashChrome.tsx';
import { HandPaintedIcon, SpriteBallIcon } from './Icons.tsx';
import '../styles/heal-machine-ghibli.css';
import '../styles/wave56-2013.css';

// ==================== 1. HealMachineModal（精灵治疗仪） ====================

export interface HealMachineModalProps {
  save: SaveSlot;
  onUpdateSave: (updater: (prev: SaveSlot) => SaveSlot) => void;
  onToast?: (msg: string) => void;
  onClose: () => void;
}

interface HealPodSnapshot {
  hp: number;
  maxHp: number;
  hpRatio: number;
  pp: number;
  maxPp: number;
  ppRatio: number;
  hadStatus: boolean;
  wasFainted: boolean;
  neededHeal: boolean;
}

function capturePartyHealSnapshots(save: SaveSlot): HealPodSnapshot[] {
  const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
  return save.party.map((sp) => {
    const maxHp = Math.max(1, calcStats(sp, costumeBonus).hp);
    const curHp = Math.max(0, Math.min(maxHp, sp.hp));
    const maxPp = Math.max(
      1,
      sp.skillIds.reduce((sum, sid) => sum + Math.max(1, getSkill(sid).pp), 0),
    );
    const curPp = Math.max(
      0,
      Math.min(
        maxPp,
        sp.skillIds.reduce((sum, sid) => {
          const sk = getSkill(sid);
          return sum + Math.max(0, Math.min(sk.pp, sp.skillPps[sid] ?? sk.pp));
        }, 0),
      ),
    );
    const rawStatus = (sp as SpriteInstance & { status?: string }).status;
    const hadStatus = Boolean(rawStatus && rawStatus !== 'none');
    const wasFainted = curHp <= 0;
    const neededHeal = curHp < maxHp || curPp < maxPp || hadStatus;
    return {
      hp: curHp,
      maxHp,
      hpRatio: curHp / maxHp,
      pp: curPp,
      maxPp,
      ppRatio: curPp / maxPp,
      hadStatus,
      wasFainted,
      neededHeal,
    };
  });
}

const HealPodSprite: React.FC<{
  speciesId: string;
  isShiny: boolean;
  alt: string;
  ready: boolean;
  bobDelayMs: number;
}> = ({ speciesId, isShiny, alt, ready, bobDelayMs }) => {
  const activeKey = `${speciesId}:${isShiny ? 1 : 0}`;
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const useTintFallback = isShiny && failedKey === activeKey;
  const src = assetUrl(getSpriteAssetPath(speciesId, isShiny && !useTintFallback));
  const shinyCss = getSpriteShinyFilter(speciesId, isShiny, useTintFallback);

  return (
    <img
      key={`${activeKey}:${useTintFallback ? 'fb' : 'raw'}`}
      src={src}
      alt={alt}
      draggable={false}
      className={`heal-gh-sprite-img${ready ? ' is-ready' : ''}`}
      onError={(e) => {
        if (applyLocalAssetFallback(e.currentTarget)) return;
        if (isShiny && failedKey !== activeKey) setFailedKey(activeKey);
      }}
      style={{
        animationDelay: ready ? `${bobDelayMs}ms` : undefined,
        filter: [shinyCss, 'drop-shadow(0 3px 4px rgba(18, 62, 34, 0.36))']
          .filter(Boolean)
          .join(' '),
      }}
    />
  );
};

export const HealMachineModal: React.FC<HealMachineModalProps> = ({
  save,
  onUpdateSave,
  onToast: _onToast,
  onClose,
}) => {
  const [runId, setRunId] = useState(1);
  const [phase, setPhase] = useState<'dropping' | 'healing' | 'done'>('dropping');
  const [chimeStep, setChimeStep] = useState(0);
  const [snapshots, setSnapshots] = useState<HealPodSnapshot[]>(() =>
    capturePartyHealSnapshots(save),
  );
  const timersRef = useRef<number[]>([]);

  const clearTimers = () => {
    for (const t of timersRef.current) window.clearTimeout(t);
    timersRef.current = [];
  };

  const startHealCycle = useCallback(
    (snap: HealPodSnapshot[], isReplay: boolean) => {
      clearTimers();
      setSnapshots(snap);
      setChimeStep(0);
      setPhase(isReplay ? 'healing' : 'dropping');

      const dropFinishMs = isReplay ? 0 : Math.max(220, save.party.length * 85 + 140);

      // Dismissing the animation immediately must not cancel treatment.
      if (snap.some(pet => pet.neededHeal)) {
        onUpdateSave((prev) => {
          const nextParty = prev.party.map((m) => ({
            ...m,
            skillPps: { ...m.skillPps },
          }));
          healParty(nextParty, COSTUMES_BY_ID[prev.equippedCostumeId]?.bonus);
          return { ...prev, party: nextParty };
        });
      }

      const beginHealing = () => {
        setPhase('healing');
        audio.playSfx('healMachine');
        for (let step = 1; step <= 5; step++) {
          const ct = window.setTimeout(() => setChimeStep(step), (step - 1) * 125);
          timersRef.current.push(ct);
        }
      };

      if (dropFinishMs === 0) {
        beginHealing();
      } else {
        const t1 = window.setTimeout(beginHealing, dropFinishMs);
        timersRef.current.push(t1);
      }

      const t2 = window.setTimeout(() => {
        setChimeStep(5);
        setPhase('done');
      }, dropFinishMs + 740);

      timersRef.current.push(t2);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onUpdateSave, save.party.length],
  );

  useEffect(() => {
    startHealCycle(snapshots, runId > 1);
    return clearTimers;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  const handleHealAgain = () => {
    audio.playSfx('click');
    setSnapshots(capturePartyHealSnapshots(save));
    setRunId((n) => n + 1);
  };

  const restored = phase === 'healing' || phase === 'done';
  const curedCount = snapshots.filter((s) => s.hadStatus).length;
  const revivedCount = snapshots.filter((s) => s.wasFainted).length;
  const partyCount = save.party.length;

  return (
    <FlashModal
      title="精灵治疗仪"
      icon="heal"
      variant="blue_steel"
      onClose={onClose}
      width={664}
      height={448}
      bodyClassName="heal-gh-body"
    >
      {/* Cobalt Azure-Brass Station Canopy Header + 5-Note Chime Gems */}
      <div className="heal-gh-canopy">
        <div className="heal-gh-canopy-left">
          <div className={`heal-gh-crest-orb${phase === 'healing' ? ' is-active' : ''}`} aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 20 20">
              <path
                d="M8 2.5 H12 V8 H17.5 V12 H12 V17.5 H8 V12 H2.5 V8 H8 Z"
                fill="#FFFFFF"
                stroke="#0B2D52"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <span className={`heal-gh-status-text${phase === 'done' ? ' is-ready' : ''}`}>
            {phase === 'dropping'
              ? '正在将精灵球安放入蔚蓝玻璃治疗舱……'
              : phase === 'healing'
                ? '叮咚～青蓝扫描光波充能回复中！'
                : '全队体力与 PP 已完全回复！'}
          </span>
        </div>

        <div className="heal-gh-chimes" aria-label="五音治疗能量指示">
          {[1, 2, 3, 4, 5].map((n) => (
            <span
              key={`${runId}-chime-${n}`}
              className={`heal-gh-chime-gem${chimeStep >= n ? ' is-active' : ''}`}
            />
          ))}
        </div>
      </div>

      {/* 6 Sunlit Glass Healing Pods (3x2 Grid) */}
      <div className={`heal-gh-bay${phase === 'healing' ? ' is-active' : ''}`}>
        {phase === 'healing' && <div key={`wave-${runId}`} className="heal-gh-wave" aria-hidden="true" />}

        {Array.from({ length: 6 }).map((_, idx) => {
          const sp = save.party[idx];
          if (!sp) {
            return (
              <div key={`empty-${idx}`} className="heal-gh-pod is-empty">
                <div className="heal-gh-empty-cradle" aria-hidden="true">
                  <div style={{ opacity: 0.45 }}>
                    <SpriteBallIcon size={26} variant="dim" />
                  </div>
                </div>
                <span className="heal-gh-empty-label">空闲舱位 {idx + 1}</span>
              </div>
            );
          }

          const snap = snapshots[idx];
          const maxHp = snap?.maxHp ?? Math.max(1, calcStats(sp, COSTUMES_BY_ID[save.equippedCostumeId]?.bonus).hp);
          const maxPp =
            snap?.maxPp ??
            Math.max(1, sp.skillIds.reduce((sum, sid) => sum + Math.max(1, getSkill(sid).pp), 0));
          const displayHp = restored ? maxHp : (snap?.hp ?? sp.hp);
          const displayPp = restored ? maxPp : (snap?.pp ?? maxPp);
          const hpPct = restored ? 100 : Math.round((snap?.hpRatio ?? 1) * 100);
          const ppPct = restored ? 100 : Math.round((snap?.ppRatio ?? 1) * 100);
          const hpTier = hpPct >= 55 ? 'high' : hpPct >= 25 ? 'mid' : 'low';
          const dispSpeciesId = getDisplaySpeciesId(sp);
          const petName = sp.nickname?.trim() || getSpecies(sp.speciesId).name;

          return (
            <div
              key={`${sp.uid}-${idx}`}
              className={`heal-gh-pod is-filled${restored ? ' is-ready' : ''}`}
            >
              <div className="heal-gh-dome">
                <span className="heal-gh-lv-pill tabular">Lv.{sp.level}</span>
                {sp.isShiny && (
                  <span className="heal-gh-shiny-badge" title="异色伙伴">
                    <svg width="11" height="11" viewBox="0 0 20 20" aria-hidden="true">
                      <polygon
                        points="10,1.5 12.6,7.2 18.8,7.9 14.1,12.1 15.4,18.3 10,15.1 4.6,18.3 5.9,12.1 1.2,7.9 7.4,7.2"
                        fill="#FFFDF0"
                        stroke="#78350F"
                        strokeWidth="1.5"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                )}

                <div className="heal-gh-dome-ring" aria-hidden="true" />
                <div
                  key={`${runId}-sprite-${sp.uid}`}
                  className="heal-gh-sprite-holder"
                  style={{ animationDelay: `${idx * 65}ms` }}
                >
                  <HealPodSprite
                    speciesId={dispSpeciesId}
                    isShiny={sp.isShiny}
                    alt={petName}
                    ready={restored}
                    bobDelayMs={idx * 160}
                  />
                </div>

                {restored && snap?.hadStatus && (
                  <span className="heal-gh-cured-tag">异常已清除</span>
                )}
                {restored && !snap?.hadStatus && snap?.wasFainted && (
                  <span className="heal-gh-cured-tag">元气复苏</span>
                )}

                {restored && (
                  <>
                    <span
                      key={`${runId}-sp1-${idx}`}
                      className="heal-gh-sparkle"
                      style={{ top: 10, left: 26, animationDelay: `${idx * 60}ms` }}
                      aria-hidden="true"
                    >
                      <HandPaintedIcon name="sparkle" size={13} color="#38E8FF" />
                    </span>
                    <span
                      key={`${runId}-sp2-${idx}`}
                      className="heal-gh-sparkle"
                      style={{ top: 14, right: 24, animationDelay: `${idx * 60 + 140}ms` }}
                      aria-hidden="true"
                    >
                      <HandPaintedIcon name="heart" size={12} color="#FF72A6" />
                    </span>
                  </>
                )}
              </div>

              <div className="heal-gh-name-row">
                <span className="heal-gh-pet-name">{petName}</span>
                <span className="heal-gh-state-tag">
                  {phase === 'done'
                    ? snap?.neededHeal
                      ? '已回满'
                      : '元气满满'
                    : phase === 'healing'
                      ? '回复中'
                      : '就位'}
                </span>
              </div>

              <div className="heal-gh-bars">
                <div className="heal-gh-bar-row">
                  <span className="heal-gh-bar-lbl">HP</span>
                  <div className="heal-gh-bar-track">
                    <div
                      className={`heal-gh-bar-fill heal-gh-bar-fill--${hpTier}`}
                      style={{ width: `${hpPct}%` }}
                    />
                    <span className="heal-gh-bar-val tabular">
                      {displayHp}/{maxHp}
                    </span>
                  </div>
                </div>
                <div className="heal-gh-bar-row">
                  <span className="heal-gh-bar-lbl">PP</span>
                  <div className="heal-gh-bar-track heal-gh-bar-track--pp">
                    <div
                      className="heal-gh-bar-fill heal-gh-bar-fill--pp"
                      style={{ width: `${ppPct}%` }}
                    />
                    <span className="heal-gh-bar-val tabular">
                      {displayPp}/{maxPp}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Bottom Summary & Action Buttons */}
      <div className="heal-gh-footer">
        <div className="heal-gh-tip-pill tabular">
          <HandPaintedIcon name="sparkle" size={15} color={phase === 'done' ? '#38E8FF' : '#F8D36A'} />
          <span>
            {phase === 'done'
              ? `已悉心照料 ${partyCount} 位伙伴${curedCount > 0 ? ` · 清除 ${curedCount} 项异常` : ''}${revivedCount > 0 ? ` · ${revivedCount} 位重振精神` : ''}`
              : `正在同步 ${partyCount} 位伙伴的生命与招式能量……`}
          </span>
        </div>

        <div className="heal-gh-actions">
          <button
            type="button"
            className="flash-btn-secondary"
            disabled={phase !== 'done'}
            onClick={handleHealAgain}
            style={{
              padding: '7px 14px',
              fontSize: 13,
              ...(phase !== 'done'
                ? {
                    opacity: 1,
                    background: 'linear-gradient(180deg, #3A4B66 0%, #253349 100%)',
                    color: '#D5E5F8',
                    borderColor: '#5B7499',
                    textShadow: 'none',
                  }
                : {}),
            }}
          >
            再次治疗
          </button>
          <button
            type="button"
            className="flash-btn-green"
            onClick={() => {
              audio.playSfx('click');
              onClose();
            }}
            style={{ padding: '8px 22px', fontSize: 14.5 }}
          >
            元气出发！
          </button>
        </div>
      </div>
    </FlashModal>
  );
};

// ==================== 2. GoalsModal（训练师目标） ====================

export interface GoalsModalProps {
  save: SaveSlot;
  onUpdateSave: (updater: (prev: SaveSlot) => SaveSlot) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

function getGoalProgress(save: SaveSlot, metric: GoalDef['metric']): number {
  switch (metric) {
    case 'wildCaught':
      return save.stats.wildCaught;
    case 'caughtSpecies':
      return save.caughtSpecies.length;
    case 'badges':
      return save.badges.length;
    case 'battlesWon':
      return save.stats.battlesWon;
    case 'towerBestFloor':
      return save.stats.towerBestFloor;
    case 'tianjiCleared':
      return save.stats.tianjiCleared;
    case 'hotSpringTicks':
      return save.stats.hotSpringTicks;
    case 'evWheelSpins':
      return save.stats.evWheelSpins;
    case 'megaEvolutions':
      return save.stats.megaEvolutions;
    case 'shinyOwned':
      return [...save.party, ...save.storage].filter((s) => s.isShiny).length;
    case 'kingWarTitles':
      return save.stats.kingWarTitles;
  }
}

const GOAL_CAT_COLOR: Record<GoalDef['category'], string> = {
  冒险: '#38BDF8',
  收集: '#4ADE80',
  道馆: '#F59E0B',
  养成: '#C084FC',
  挑战: '#FB7185',
};

const OFFICIAL_TITLE_LADDER: readonly string[] = [
  '初来乍到',
  '超新星',
  '梦想追逐者',
  '独当一面',
  '重量级冠军',
  '小有名气',
  '超级大腕',
  '风云人物',
  '大明星',
  '精灵王',
];

function computeTitleTierIndex(
  completedCount: number,
  totalGoals: number,
  kingWarTitles: number,
): number {
  if (kingWarTitles > 0) return OFFICIAL_TITLE_LADDER.length - 1;
  if (totalGoals <= 1) return completedCount > 0 ? OFFICIAL_TITLE_LADDER.length - 1 : 0;
  const ratio = Math.max(0, Math.min(1, completedCount / totalGoals));
  return Math.min(
    OFFICIAL_TITLE_LADDER.length - 1,
    Math.floor(ratio * (OFFICIAL_TITLE_LADDER.length - 1) + 1e-6),
  );
}

export const GoalsModal: React.FC<GoalsModalProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
}) => {
  const enriched = useMemo(() => {
    return PLAYER_GOALS.map((g) => {
      const current = getGoalProgress(save, g.metric);
      const claimed = Boolean(save.flags[`goal_claimed_${g.id}`]);
      const completed = current >= g.target;
      const claimable = completed && !claimed;
      return { goal: g, current, claimed, completed, claimable };
    }).sort((a, b) => {
      if (a.claimable !== b.claimable) return a.claimable ? -1 : 1;
      if (a.claimed !== b.claimed) return a.claimed ? 1 : -1;
      return b.current / b.goal.target - a.current / a.goal.target;
    });
  }, [save]);

  const claimedCount = enriched.filter((e) => e.claimed).length;
  const completedCount = enriched.filter((e) => e.completed || e.claimed).length;
  const claimableList = enriched.filter((e) => e.claimable);
  const tierIdx = computeTitleTierIndex(
    completedCount,
    PLAYER_GOALS.length,
    save.stats.kingWarTitles,
  );
  const currentTitle = OFFICIAL_TITLE_LADDER[tierIdx];
  const nextTitle =
    tierIdx < OFFICIAL_TITLE_LADDER.length - 1 ? OFFICIAL_TITLE_LADDER[tierIdx + 1] : null;
  const ladderPct =
    save.stats.kingWarTitles > 0
      ? 100
      : Math.round((completedCount / Math.max(1, PLAYER_GOALS.length)) * 100);
  const goalsNeededForNext = nextTitle
    ? Math.max(
        1,
        Math.ceil(((tierIdx + 1) / (OFFICIAL_TITLE_LADDER.length - 1)) * PLAYER_GOALS.length) -
          completedCount,
      )
    : 0;

  const claimGoals = (goals: GoalDef[]) => {
    if (goals.length === 0) return;
    let totalPearls = 0;
    let totalStamps = 0;

    onUpdateSave((prev) => {
      const nextItems = { ...prev.items };
      const nextFlags = { ...prev.flags };
      let pAdd = 0;
      let sAdd = 0;

      for (const g of goals) {
        const key = `goal_claimed_${g.id}`;
        if (nextFlags[key]) continue;
        if (getGoalProgress(prev, g.metric) < g.target) continue;
        nextFlags[key] = true;
        pAdd += g.rewardPearls;
        sAdd += g.rewardStamps ?? 0;
        if (g.rewardItems) {
          for (const it of g.rewardItems) {
            nextItems[it.itemId] = (nextItems[it.itemId] ?? 0) + it.count;
          }
        }
      }
      totalPearls = pAdd;
      totalStamps = sAdd;

      return {
        ...prev,
        pearls: prev.pearls + pAdd,
        stamps: prev.stamps + sAdd,
        items: nextItems,
        flags: nextFlags,
      };
    });

    audio.playSfx('questUnlock');
    const summaryPearls =
      totalPearls || goals.reduce((acc, g) => acc + g.rewardPearls, 0);
    const summaryStamps =
      totalStamps || goals.reduce((acc, g) => acc + (g.rewardStamps ?? 0), 0);
    onToast(
      goals.length === 1
        ? `达成目标【${goals[0].title}】！获赠 ${summaryPearls.toLocaleString()} 珍珠${summaryStamps > 0 ? ` + ${summaryStamps} 邮票` : ''}！`
        : `一键领取 ${goals.length} 项奖励！共获 ${summaryPearls.toLocaleString()} 珍珠${summaryStamps > 0 ? ` + ${summaryStamps} 邮票` : ''}！`,
    );
  };

  return (
    <FlashModal
      title="训练师目标"
      icon="goal"
      variant="crimson"
      onClose={onClose}
      width={816}
      height={514}
      headerRight={
        <>
          <div className="flash-currency-pill">
            <span>
              已领 {claimedCount}/{PLAYER_GOALS.length}
            </span>
          </div>
          <div className="flash-currency-pill">
            <PearlDot size={15} />
            <span>{save.pearls.toLocaleString()}</span>
          </div>
        </>
      }
      bodyStyle={{
        padding: '10px 13px 12px',
        display: 'flex',
        flexDirection: 'column',
        gap: 9,
        overflow: 'hidden',
      }}
    >
      {/* Official 10-Tier Title Ladder Progress Bar (2×5 connected grid: zero truncation, >= 13px!) */}
      <div
        className="flash-subcard"
        style={{
          padding: '8px 12px 9px',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          flexShrink: 0,
          background: 'linear-gradient(180deg, #4B1D0D 0%, #2B0F06 100%)',
          border: '2.5px solid #D99226',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <HandPaintedIcon name="star" size={17} color="#FFE45E" />
            <span style={{ fontSize: 13.5, fontWeight: 900, color: '#FFE8A3' }}>
              十阶荣誉称号
            </span>
            <span
              style={{
                padding: '1px 10px',
                borderRadius: 999,
                background: 'linear-gradient(180deg, #FFF19A 0%, #F59E0B 100%)',
                border: '1.8px solid #1B0904',
                fontSize: 13,
                fontWeight: 900,
                color: '#2B0F02',
                whiteSpace: 'nowrap',
              }}
            >
              {currentTitle} · 第 {tierIdx + 1}/10 阶
            </span>
          </div>
          <span
            className="tabular"
            style={{ fontSize: 13, fontWeight: 800, color: '#FDE68A', whiteSpace: 'nowrap' }}
          >
            {nextTitle
              ? `再达成 ${goalsNeededForNext} 项晋升【${nextTitle}】`
              : '已登顶趣丸岛最高荣耀！'}
          </span>
        </div>

        {/* Continuous Golden Progress Track */}
        <div
          style={{
            height: 8,
            borderRadius: 99,
            background: '#170703',
            border: '1.5px solid #1B0904',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              width: `${Math.max(8, ladderPct)}%`,
              height: '100%',
              background: 'linear-gradient(90deg, #F59E0B 0%, #FFE85E 60%, #86EFAC 100%)',
              transition: 'width 320ms ease',
            }}
          />
        </div>

        {/* 10 Crisp Official Titles (2 Rows × 5 Columns) */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
            gap: '5px 8px',
          }}
        >
          {OFFICIAL_TITLE_LADDER.map((tName, idx) => {
            const isCurrent = idx === tierIdx;
            const isReached = idx < tierIdx;
            return (
              <div
                key={tName}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 4,
                  padding: '2.5px 6px',
                  borderRadius: 6,
                  background: isCurrent
                    ? 'linear-gradient(180deg, #FFE866 0%, #E88212 100%)'
                    : isReached
                    ? 'linear-gradient(180deg, #1E5D34 0%, #143D23 100%)'
                    : '#1F0B05',
                  border: isCurrent
                    ? '2px solid #FFFBE0'
                    : isReached
                    ? '1.5px solid #4ADE80'
                    : '1.5px solid #6E3A16',
                  boxShadow: isCurrent ? '0 0 10px rgba(255, 224, 90, 0.55)' : undefined,
                  fontSize: 13,
                  fontWeight: 900,
                  color: isCurrent ? '#2B0D02' : isReached ? '#BBF7D0' : '#D2B38A',
                  whiteSpace: 'nowrap',
                }}
              >
                <span className="tabular" style={{ opacity: isCurrent ? 0.88 : 0.72 }}>
                  {idx + 1}.
                </span>
                <span>{tName}</span>
                {idx < OFFICIAL_TITLE_LADDER.length - 1 && (
                  <span aria-hidden="true" style={{ opacity: 0.45, marginLeft: 1 }}>
                    ›
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Top Sunny Summary Banner */}
      <div
        className="parchment-box"
        style={{
          padding: '7px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 900 }}>
          <HandPaintedIcon name="trophy" size={18} color="#C2410C" />
          <span>
            {claimableList.length > 0
              ? `太棒啦！你有 ${claimableList.length} 项成长奖励可以领取！`
              : '完成趣丸岛上的各项小目标，晋升称号并赢取珍珠、邮票与稀有精灵球！'}
          </span>
        </div>
        {claimableList.length > 1 && (
          <button
            type="button"
            className="flash-btn-green"
            onClick={() => claimGoals(claimableList.map((x) => x.goal))}
            style={{ padding: '5px 14px', fontSize: 13, flexShrink: 0 }}
          >
            <HandPaintedIcon name="sparkle" size={15} />
            <span>全部领取 ({claimableList.length})</span>
          </button>
        )}
      </div>

      {/* Scrollable Goals List */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          paddingRight: 3,
        }}
      >
        {enriched.map(({ goal, current, claimed, claimable }) => {
          const pct = Math.min(100, (current / Math.max(1, goal.target)) * 100);
          const catColor = GOAL_CAT_COLOR[goal.category];
          return (
            <div
              key={goal.id}
              className="flash-subcard"
              style={{
                padding: '10px 14px',
                display: 'flex',
                alignItems: 'center',
                gap: 14,
                background: claimable
                  ? 'linear-gradient(90deg, rgba(255, 226, 102, 0.24) 0%, #3A1A0C 100%)'
                  : claimed
                  ? 'linear-gradient(180deg, #212D1E 0%, #162114 100%)'
                  : undefined,
                border: claimable
                  ? '2.5px solid #FFE85E'
                  : claimed
                  ? '2px solid #4ADE80'
                  : '2px solid #7A4316',
                boxShadow: claimable
                  ? '0 0 14px rgba(255, 224, 90, 0.36), 0 2px 0 #1B0904'
                  : undefined,
                opacity: claimed ? 0.8 : 1,
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                  <span
                    style={{
                      padding: '1px 8px',
                      borderRadius: 4,
                      background: catColor,
                      color: '#1B0904',
                      border: '1.5px solid #1B0904',
                      fontSize: 13,
                      fontWeight: 900,
                    }}
                  >
                    {goal.category}
                  </span>
                  <span style={{ fontSize: 15, fontWeight: 900, color: '#FFFDF0' }}>
                    {goal.title}
                  </span>
                  <span style={{ fontSize: 13, fontWeight: 700, color: '#E2C69B' }}>
                    — {goal.description}
                  </span>
                </div>

                {/* Big Sunny Progress Bar */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 7 }}>
                  <div
                    style={{
                      flex: 1,
                      height: 12,
                      borderRadius: 99,
                      background: '#160804',
                      border: '1.8px solid #1B0904',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${pct}%`,
                        height: '100%',
                        background:
                          claimable || claimed
                            ? 'linear-gradient(90deg, #4ADE80, #A3E635)'
                            : `linear-gradient(90deg, #FFE26A, ${catColor})`,
                        transition: 'width 280ms ease',
                      }}
                    />
                  </div>
                  <span
                    style={{
                      minWidth: 62,
                      textAlign: 'right',
                      fontSize: 13,
                      fontWeight: 900,
                      color: claimable || claimed ? '#86EFAC' : '#FFE899',
                    }}
                    className="tabular"
                  >
                    {Math.min(current, goal.target)} / {goal.target}
                  </span>
                </div>

                {/* Clear Reward Pills */}
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 7 }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '2px 8px',
                      borderRadius: 99,
                      background: '#1C0904',
                      border: '1.5px solid #B8741A',
                      fontSize: 13,
                      fontWeight: 900,
                      color: '#FFE866',
                    }}
                    className="tabular"
                  >
                    <PearlDot size={13} /> {goal.rewardPearls.toLocaleString()}
                  </span>
                  {goal.rewardStamps ? (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '2px 8px',
                        borderRadius: 99,
                        background: '#1C0904',
                        border: '1.5px solid #E8624D',
                        fontSize: 13,
                        fontWeight: 900,
                        color: '#FFC2B8',
                      }}
                      className="tabular"
                    >
                      <StampBadge size={13} /> ×{goal.rewardStamps}
                    </span>
                  ) : null}
                  {goal.rewardItems?.map((it) => (
                    <span
                      key={it.itemId}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '2px 8px',
                        borderRadius: 99,
                        background: '#1C0904',
                        border: '1.5px solid #67B8E8',
                        fontSize: 13,
                        fontWeight: 900,
                        color: '#CBEFFF',
                      }}
                    >
                      {ITEMS[it.itemId]?.name ?? it.itemId} ×{it.count}
                    </span>
                  ))}
                </div>
              </div>

              {/* Action Button */}
              <div style={{ flexShrink: 0 }}>
                {claimed ? (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '7px 14px',
                      borderRadius: 8,
                      background: '#14532D',
                      border: '2px solid #4ADE80',
                      color: '#BBF7D0',
                      fontSize: 13,
                      fontWeight: 900,
                    }}
                  >
                    <HandPaintedIcon name="check" size={15} color="#86EFAC" /> 已领取
                  </span>
                ) : claimable ? (
                  <button
                    type="button"
                    className="flash-btn-primary"
                    onClick={() => claimGoals([goal])}
                    style={{
                      padding: '9px 16px',
                      fontSize: 13.5,
                      animation: 'gentleFloat 1.4s ease-in-out infinite',
                      boxShadow: '0 0 16px rgba(255, 224, 90, 0.72), 0 3px 0 #1B0904',
                    }}
                  >
                    <HandPaintedIcon name="sparkle" size={15} />
                    <span>领取奖励</span>
                  </button>
                ) : (
                  <span
                    style={{
                      display: 'inline-flex',
                      padding: '7px 14px',
                      borderRadius: 8,
                      background: '#220C06',
                      border: '1.5px solid #633414',
                      color: '#C7A97F',
                      fontSize: 13,
                      fontWeight: 800,
                    }}
                  >
                    进行中
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </FlashModal>
  );
};

// ==================== 3. GuideScrollModal（新手指引） ====================

export interface GuideScrollModalProps {
  onClose: () => void;
  tutorialSkipped?: boolean;
  onRestartTutorial?: () => void;
  onToast?: (msg: string) => void;
}

type GuideTab = 'start' | 'types' | 'catch' | 'keys';

const MiniTypeChip: React.FC<{ type: ElementType }> = ({ type }) => {
  const m = TYPE_META[type];
  return (
    <span
      style={{
        display: 'inline-flex',
        padding: '2px 8px',
        borderRadius: 5,
        background: `linear-gradient(180deg, ${m.highlight} 0%, ${m.bg} 55%, ${m.border} 100%)`,
        border: '1.8px solid #1B0904',
        fontSize: 13,
        fontWeight: 900,
        color: '#FFFFFF',
        textShadow: '0 1px 0 #1B0904',
      }}
    >
      {m.fullName}
    </span>
  );
};

export const GuideScrollModal: React.FC<GuideScrollModalProps> = ({
  onClose,
  onRestartTutorial,
  onToast,
}) => {
  const [tab, setTab] = useState<GuideTab>('start');

  return (
    <FlashModal
      title="新手指引"
      icon="guide"
      variant="parchment"
      onClose={onClose}
      width={784}
      height={492}
      bodyStyle={{
        padding: 13,
        display: 'flex',
        flexDirection: 'column',
        gap: 11,
        overflow: 'hidden',
      }}
      footer={
        <>
          <button
            type="button"
            className="flash-btn-secondary"
            onClick={() => {
              audio.playSfx('click');
              if (onRestartTutorial) {
                onRestartTutorial();
                onClose();
              } else {
                onToast?.('教学指引已重新亮起！跟随右下角小武箭头出发吧！');
              }
            }}
            style={{ padding: '6px 14px', fontSize: 13 }}
          >
            <HandPaintedIcon name="refresh" size={14} />
            <span>重新开启教学指引</span>
          </button>
          <button
            type="button"
            className="flash-btn-green"
            onClick={() => {
              audio.playSfx('click');
              onClose();
            }}
            style={{ padding: '7px 22px', fontSize: 14 }}
          >
            我知道啦！
          </button>
        </>
      }
    >
      {/* 4 Crisp Handbook Tabs styled for warm honey parchment scroll */}
      <div style={{ display: 'flex', gap: 8, flexShrink: 0, flexWrap: 'wrap' }}>
        {(
          [
            { id: 'start', label: '冒险起步' },
            { id: 'types', label: '属性口诀' },
            { id: 'catch', label: '捕捉与进化' },
            { id: 'keys', label: '快捷键' },
          ] as const
        ).map((t) => {
          const isActive = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                audio.playSfx('click');
                setTab(t.id);
              }}
              style={{
                fontSize: 14,
                fontWeight: 900,
                padding: '7px 18px',
                borderRadius: 9,
                background: isActive
                  ? 'linear-gradient(180deg, #FFE46B 0%, #F08514 58%, #C44705 100%)'
                  : 'linear-gradient(180deg, #FFF7DB 0%, #E8C77A 100%)',
                border: '2.4px solid #1B0904',
                boxShadow: isActive
                  ? 'inset 0 2px 0 #FFFCE0, 0 3px 0 #1B0904'
                  : 'inset 0 1.5px 0 #FFFDF2, 0 2px 0 #6B3A0E',
                color: isActive ? '#FFFDF5' : '#3B1604',
                textShadow: isActive ? '0 1.5px 0 #3B1002' : 'none',
                cursor: 'pointer',
                transition: 'transform 80ms ease, filter 80ms ease',
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      <div style={{ flex: 1, overflowY: 'auto', paddingRight: 2 }}>
        {tab === 'start' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 11 }}>
            {[
              {
                icon: 'compass' as const,
                title: '跟着地图逛趣丸岛',
                text: '点底部大罗盘打开世界地图，从源深镇出发，一路挑战 11 号公路、扇贝镇和 6 座道馆！',
              },
              {
                icon: 'heal' as const,
                title: '体力低了去治疗仪',
                text: '战斗完血量不够时，点扇贝镇发光的精灵治疗仪，或回小屋领温度计，全队立刻满血复活！',
              },
              {
                icon: 'manor' as const,
                title: '没行动力？来庄园玩！',
                text: '行动力不足时，去「庄园 · 排排看」玩一局三消，每局恢复 +25 行动力还送闪亮珍珠！',
              },
              {
                icon: 'challenge' as const,
                title: '去对战中心练级赢票',
                text: '大乱斗 0 行动力消耗，幻象战 2.5 倍经验，田忌赛马和梦幻之塔还能赢取邮票换胶囊！',
              },
            ].map((card) => (
              <div
                key={card.title}
                className="parchment-box"
                style={{
                  padding: '14px 16px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 13,
                }}
              >
                <UiIcon name={card.icon} size={54} />
                <div>
                  <div style={{ fontSize: 15.5, fontWeight: 900, color: '#2B1002' }}>
                    {card.title}
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 800, color: '#5A2B0A', marginTop: 4, lineHeight: 1.48 }}>
                    {card.text}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'types' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
            {/* Visual multiplier legend */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
              <div className="parchment-box" style={{ padding: '10px 13px', textAlign: 'center' }}>
                <span
                  style={{
                    display: 'inline-block',
                    padding: '3px 12px',
                    borderRadius: 6,
                    background: '#EE4812',
                    border: '2px solid #1B0904',
                    color: '#FFFFFF',
                    fontSize: 14,
                    fontWeight: 900,
                  }}
                >
                  强 2×
                </span>
                <div style={{ fontSize: 13, fontWeight: 800, marginTop: 6 }}>
                  属性克制！双属性叠加最高 4×！
                </div>
              </div>
              <div className="parchment-box" style={{ padding: '10px 13px', textAlign: 'center' }}>
                <span
                  style={{
                    display: 'inline-block',
                    padding: '3px 12px',
                    borderRadius: 6,
                    background: '#44729B',
                    border: '2px solid #1B0904',
                    color: '#FFFFFF',
                    fontSize: 14,
                    fontWeight: 900,
                  }}
                >
                  弱 0.5×
                </span>
                <div style={{ fontSize: 13, fontWeight: 800, marginTop: 6 }}>
                  伤害减半，建议换克制技能！
                </div>
              </div>
              <div className="parchment-box" style={{ padding: '10px 13px', textAlign: 'center' }}>
                <span
                  style={{
                    display: 'inline-block',
                    padding: '3px 12px',
                    borderRadius: 6,
                    background: '#6E5894',
                    border: '2px solid #1B0904',
                    color: '#FFFFFF',
                    fontSize: 14,
                    fontWeight: 900,
                  }}
                >
                  1伤
                </span>
                <div style={{ fontSize: 13, fontWeight: 800, marginTop: 6 }}>
                  攻击无效时固定造成 1 点伤害！
                </div>
              </div>
            </div>

            {/* Starter triangle */}
            <div className="flash-subcard" style={{ padding: '11px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-around', gap: 10 }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <MiniTypeChip type="火" />
                <span style={{ color: '#FFE85E', fontWeight: 900 }}>→ 强 2× →</span>
                <MiniTypeChip type="草" />
              </div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <MiniTypeChip type="草" />
                <span style={{ color: '#FFE85E', fontWeight: 900 }}>→ 强 2× →</span>
                <MiniTypeChip type="水" />
              </div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <MiniTypeChip type="水" />
                <span style={{ color: '#FFE85E', fontWeight: 900 }}>→ 强 2× →</span>
                <MiniTypeChip type="火" />
              </div>
            </div>

            {/* 7 Immune Pairs */}
            <div className="parchment-box" style={{ padding: '11px 14px' }}>
              <div style={{ fontSize: 14, fontWeight: 900, color: '#3B1204', marginBottom: 8 }}>
                记住这 7 对「1伤」无效组合（没有独立岩石系，岩铠宠归属地面系！）：
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {IMMUNE_PAIRS_16.map(([atk, def]) => (
                  <span
                    key={`${atk}_${def}`}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '4px 10px',
                      borderRadius: 7,
                      background: 'rgba(60, 26, 12, 0.12)',
                      border: '1.5px solid #8A5116',
                      fontSize: 13,
                      fontWeight: 900,
                    }}
                  >
                    <MiniTypeChip type={atk} />
                    <span>→</span>
                    <MiniTypeChip type={def} />
                    <span style={{ color: '#6E2B99' }}>= 1伤</span>
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'catch' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 11 }}>
            {[
              {
                icon: 'party' as const,
                title: '打到残血再丢球！',
                text: '把野生精灵打到黄血或红血，或施加冰冻/束缚状态，捕捉成功率会翻倍提升！',
              },
              {
                icon: 'goal' as const,
                title: '五品皇冠 = 异色形态',
                text: '攒够 20 张邮票找比尔换【品质胶囊】，让 4 品精灵升至 5 品（4金+1彩冠）觉醒稀有异色！',
              },
              {
                icon: 'egg' as const,
                title: '双树桩孵出稀有二代',
                text: '两只 Lv.20+ 伙伴放上小屋树桩共鸣产蛋，不仅高天赋起点，还有高概率孵出异色！',
              },
              {
                icon: 'wheel' as const,
                title: '性格与努力值小秘诀',
                text: '12 种初级性格不影响速度；每天来小屋免费转 2 次「大家努力转」，战力涨得飞快！',
              },
            ].map((c) => (
              <div
                key={c.title}
                className="parchment-box"
                style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 13 }}
              >
                <UiIcon name={c.icon} size={52} />
                <div>
                  <div style={{ fontSize: 15.5, fontWeight: 900, color: '#2B1002' }}>{c.title}</div>
                  <div style={{ fontSize: 13, fontWeight: 800, color: '#5A2B0A', marginTop: 4, lineHeight: 1.48 }}>
                    {c.text}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'keys' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 9 }}>
            {[
              { k: 'WASD / 方向键', d: '控制主角在趣丸岛自由走动（也可以直接用鼠标点地面！）' },
              { k: 'Space / E', d: '和身旁最近的 NPC 对话、或启动治疗仪与设施' },
              { k: 'M', d: '一键打开世界大地图，快速传送' },
              { k: 'P', d: '打开随身精灵背包与精灵仓库' },
              { k: 'B', d: '打开道具背包，喂甜甜圈或用药' },
              { k: 'K', d: '打开精灵图鉴，查看收录进度' },
              { k: 'H', d: '一键飞回源深镇 · 我的小屋' },
              { k: '1 – 4', d: '战斗中快速点击第 1~4 张技能卡' },
              { k: 'Esc', d: '快速关闭当前打开的弹窗' },
            ].map((row) => (
              <div
                key={row.k}
                className="parchment-box"
                style={{
                  padding: '10px 13px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 11,
                }}
              >
                <kbd
                  style={{
                    padding: '4px 10px',
                    borderRadius: 6,
                    background: '#2B1002',
                    border: '2px solid #E6931B',
                    color: '#FFE85E',
                    fontSize: 13,
                    fontWeight: 900,
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  {row.k}
                </kbd>
                <span style={{ fontSize: 13, fontWeight: 800, color: '#3B1604' }}>{row.d}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </FlashModal>
  );
};

// ==================== 4. ManorMiniGameModal（庄园 · 六角蜂巢排排看，蓝钢街机风） ====================

export interface ManorMiniGameModalProps {
  save: SaveSlot;
  onUpdateSave: (updater: (prev: SaveSlot) => SaveSlot) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

const HEX_RADIUS = 3; // 4-5-6-7-6-5-4 = 37 枚经典六角蜂巢格
const HEX_TILE_W = 54;
const HEX_TILE_H = 60;
const HEX_DX = 57;
const HEX_DY = 47;
const HEX_BOARD_W = 440;
const HEX_BOARD_H = 398;
const HEX_CLIP = 'polygon(50% 0%, 95% 25%, 95% 75%, 50% 100%, 5% 75%, 5% 25%)';

const GEM_TYPES = 5;
const TOTAL_MOVES = 12;
const STAMINA_BONUS = 25;

type GemKind = 0 | 1 | 2 | 3 | 4;

interface GemMeta {
  kind: GemKind;
  name: string;
  bgTop: string;
  bgBot: string;
  glow: string;
}

const GEM_META: readonly GemMeta[] = [
  { kind: 0, name: '火红菱', bgTop: '#FF9870', bgBot: '#B71C1C', glow: '#FF7043' },
  { kind: 1, name: '水蓝滴', bgTop: '#7AE2FF', bgBot: '#01579B', glow: '#38BDF8' },
  { kind: 2, name: '草绿叶', bgTop: '#9CF254', bgBot: '#1B5E20', glow: '#4ADE80' },
  { kind: 3, name: '电黄星', bgTop: '#FFF380', bgBot: '#C66A00', glow: '#FFE14D' },
  { kind: 4, name: '超粉心', bgTop: '#FFA8DC', bgBot: '#9B115F', glow: '#F472B6' },
];

interface HexCellCoord {
  key: string;
  q: number;
  r: number;
  cx: number;
  cy: number;
  rowLabel: number;
  colLabel: number;
}

const HEX_NEIGHBOR_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, -1],
  [-1, 1],
];

// 3 条六角主轴（水平、左上→右下、右上→左下）
const HEX_LINE_AXES: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [0, 1],
  [-1, 1],
];

function hexKey(q: number, r: number): string {
  return `${q},${r}`;
}

const HEX_CELLS: readonly HexCellCoord[] = (() => {
  const list: HexCellCoord[] = [];
  for (let r = -HEX_RADIUS; r <= HEX_RADIUS; r += 1) {
    const qMin = Math.max(-HEX_RADIUS, -HEX_RADIUS - r);
    const qMax = Math.min(HEX_RADIUS, HEX_RADIUS - r);
    let colIdx = 1;
    for (let q = qMin; q <= qMax; q += 1) {
      const cx = HEX_BOARD_W / 2 + (q + r * 0.5) * HEX_DX;
      const cy = HEX_BOARD_H / 2 + r * HEX_DY;
      list.push({
        key: hexKey(q, r),
        q,
        r,
        cx,
        cy,
        rowLabel: r + HEX_RADIUS + 1,
        colLabel: colIdx,
      });
      colIdx += 1;
    }
  }
  return list;
})();

const HEX_CELL_MAP: ReadonlyMap<string, HexCellCoord> = new Map(
  HEX_CELLS.map((cell) => [cell.key, cell]),
);

const HEX_Q_COLUMNS: ReadonlyArray<readonly string[]> = (() => {
  const cols: string[][] = [];
  for (let q = -HEX_RADIUS; q <= HEX_RADIUS; q += 1) {
    const rMin = Math.max(-HEX_RADIUS, -HEX_RADIUS - q);
    const rMax = Math.min(HEX_RADIUS, HEX_RADIUS - q);
    const keys: string[] = [];
    for (let r = rMin; r <= rMax; r += 1) keys.push(hexKey(q, r));
    cols.push(keys);
  }
  return cols;
})();

type HexBoard = Record<string, GemKind>;

const GemSvg: React.FC<{ kind: GemKind; size?: number }> = ({ kind, size = 34 }) => {
  switch (kind) {
    case 0: // 火红菱 (Diamond)
      return (
        <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
          <polygon
            points="20,4 35,20 20,36 5,20"
            fill="#FF4A2E"
            stroke="#1B0904"
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
          <polygon points="20,9 29,20 20,25 11,20" fill="#FFAB8A" opacity="0.9" />
          <circle cx="17" cy="14" r="2.2" fill="#FFFDF5" />
        </svg>
      );
    case 1: // 水蓝滴 (Teardrop)
      return (
        <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
          <path
            d="M20 4 C20 4 33 17 33 25 C33 32 27.2 36.5 20 36.5 C12.8 36.5 7 32 7 25 C7 17 20 4 20 4 Z"
            fill="#1EA8FF"
            stroke="#1B0904"
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
          <ellipse cx="15.2" cy="22.5" rx="3.2" ry="5.5" transform="rotate(-14 15.2 22.5)" fill="#CFF4FF" opacity="0.92" />
        </svg>
      );
    case 2: // 草绿叶 (Rounded leaf with vein)
      return (
        <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
          <path
            d="M33 7 C20 6 9 13 8 27 C8 30 9.5 32 12 32 C26 32 34 21 33 7 Z"
            fill="#4CD42A"
            stroke="#1B0904"
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
          <path
            d="M9 33 L26 15"
            stroke="#1B0904"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path d="M16 25 L16 19 M21 20 L26 20" stroke="#D9FFC7" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
    case 3: // 电黄星 (5-point bold star)
      return (
        <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
          <polygon
            points="20,4 24.9,14 36,15.6 28,23.3 29.9,34.4 20,29.1 10.1,34.4 12,23.3 4,15.6 15.1,14"
            fill="#FFD426"
            stroke="#1B0904"
            strokeWidth="2.7"
            strokeLinejoin="round"
          />
          <polygon
            points="20,10 22.7,15.8 29,16.7 24.5,21 25.5,27 20,24 14.5,27 15.5,21 11,16.7 17.3,15.8"
            fill="#FFF9BF"
            opacity="0.78"
          />
        </svg>
      );
    case 4: // 超粉心 (Faceted heart)
      return (
        <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
          <path
            d="M20 35 C20 35 5.5 25.6 5.5 15.5 C5.5 10.4 9.4 6.5 14.2 6.5 C17.1 6.5 19.1 8.1 20 10.1 C20.9 8.1 22.9 6.5 25.8 6.5 C30.6 6.5 34.5 10.4 34.5 15.5 C34.5 25.6 20 35 20 35 Z"
            fill="#F458B4"
            stroke="#1B0904"
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
          <circle cx="13.8" cy="14" r="3" fill="#FFD9F0" opacity="0.94" />
        </svg>
      );
  }
};

function randGem(): GemKind {
  return Math.floor(Math.random() * GEM_TYPES) as GemKind;
}

function areHexAdjacent(keyA: string, keyB: string): boolean {
  const a = HEX_CELL_MAP.get(keyA);
  const b = HEX_CELL_MAP.get(keyB);
  if (!a || !b) return false;
  const dq = b.q - a.q;
  const dr = b.r - a.r;
  return HEX_NEIGHBOR_DIRS.some(([d0, d1]) => d0 === dq && d1 === dr);
}

function findHexMatches(board: HexBoard): Set<string> {
  const hits = new Set<string>();
  for (const cell of HEX_CELLS) {
    const kind = board[cell.key];
    for (const [dq, dr] of HEX_LINE_AXES) {
      const prevKey = hexKey(cell.q - dq, cell.r - dr);
      if (HEX_CELL_MAP.has(prevKey) && board[prevKey] === kind) continue;
      const run: string[] = [cell.key];
      let cq = cell.q + dq;
      let cr = cell.r + dr;
      while (true) {
        const nk = hexKey(cq, cr);
        if (!HEX_CELL_MAP.has(nk) || board[nk] !== kind) break;
        run.push(nk);
        cq += dq;
        cr += dr;
      }
      if (run.length >= 3) {
        for (const k of run) hits.add(k);
      }
    }
  }
  return hits;
}

function findFirstValidHexMove(board: HexBoard): [string, string] | null {
  for (const cell of HEX_CELLS) {
    for (const [dq, dr] of HEX_LINE_AXES) {
      const nk = hexKey(cell.q + dq, cell.r + dr);
      if (!HEX_CELL_MAP.has(nk) || board[cell.key] === board[nk]) continue;
      const swapped: HexBoard = { ...board, [cell.key]: board[nk], [nk]: board[cell.key] };
      if (findHexMatches(swapped).size > 0) return [cell.key, nk];
    }
  }
  return null;
}

function createPlayableHexBoard(): HexBoard {
  for (let attempt = 0; attempt < 90; attempt += 1) {
    const b: HexBoard = {};
    for (const cell of HEX_CELLS) {
      let g = randGem();
      let guard = 0;
      while (guard < 24) {
        let createsLine = false;
        for (const [dq, dr] of HEX_LINE_AXES) {
          const p1 = hexKey(cell.q - dq, cell.r - dr);
          const p2 = hexKey(cell.q - dq * 2, cell.r - dr * 2);
          if (b[p1] === g && b[p2] === g) {
            createsLine = true;
            break;
          }
        }
        if (!createsLine) break;
        g = randGem();
        guard += 1;
      }
      b[cell.key] = g;
    }
    if (findHexMatches(b).size === 0 && findFirstValidHexMove(b) !== null) {
      return b;
    }
  }
  // 确定性保底开局（零初始连消且保证中心有可交换 3 连）
  const fb: HexBoard = {};
  for (const cell of HEX_CELLS) {
    const val = (((cell.q * 2 + cell.r * 3) % GEM_TYPES) + GEM_TYPES) % GEM_TYPES;
    fb[cell.key] = val as GemKind;
  }
  fb[hexKey(-1, 0)] = 0;
  fb[hexKey(0, 0)] = 1;
  fb[hexKey(1, 0)] = 0;
  fb[hexKey(0, 1)] = 0;
  return fb;
}

function collapseAndRefillHex(board: HexBoard, matched: Set<string>): HexBoard {
  const next: HexBoard = { ...board };
  for (const colKeys of HEX_Q_COLUMNS) {
    const kept: GemKind[] = [];
    for (let i = colKeys.length - 1; i >= 0; i -= 1) {
      const k = colKeys[i];
      if (!matched.has(k)) kept.push(next[k]);
    }
    while (kept.length < colKeys.length) kept.push(randGem());
    for (let i = colKeys.length - 1; i >= 0; i -= 1) {
      next[colKeys[i]] = kept[colKeys.length - 1 - i];
    }
  }
  return next;
}

export const ManorMiniGameModal: React.FC<ManorMiniGameModalProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
}) => {
  const [board, setBoard] = useState<HexBoard>(() => createPlayableHexBoard());
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [hintPair, setHintPair] = useState<Set<string>>(() => new Set());
  const [popping, setPopping] = useState<Set<string>>(() => new Set());
  const [invalidPair, setInvalidPair] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [movesLeft, setMovesLeft] = useState(TOTAL_MOVES);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [statusNote, setStatusNote] = useState('点选相邻六角格互换，任意三轴凑齐 3 颗即可连消！');
  const [roundDone, setRoundDone] = useState(false);
  const [settledReward, setSettledReward] = useState<{ pearls: number; stamina: number } | null>(
    null,
  );

  const timersRef = useRef<number[]>([]);
  const scoreRef = useRef(0);
  const awardedRef = useRef(false);

  const clearTimers = () => {
    for (const t of timersRef.current) window.clearTimeout(t);
    timersRef.current = [];
  };

  useEffect(() => clearTimers, []);

  const schedule = (fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
  };

  const finishRound = (finalScore: number) => {
    if (awardedRef.current) return;
    awardedRef.current = true;
    const earnedPearls = Math.max(400, finalScore * 3);
    const actualStaminaGain = Math.min(STAMINA_BONUS, Math.max(0, save.maxStamina - save.stamina));

    onUpdateSave((prev) => ({
      ...prev,
      pearls: prev.pearls + earnedPearls,
      stamina: Math.min(prev.maxStamina, prev.stamina + STAMINA_BONUS),
    }));

    setSettledReward({ pearls: earnedPearls, stamina: STAMINA_BONUS });
    setRoundDone(true);
    setBusy(false);
    audio.playSfx('rouletteWin');
    onToast(
      `排排看结算！获得 ${earnedPearls.toLocaleString()} 珍珠，行动力恢复 +${actualStaminaGain || STAMINA_BONUS}！`,
    );
  };

  const resolveCascade = (startBoard: HexBoard, remainingMoves: number, depth = 1) => {
    const matches = findHexMatches(startBoard);
    if (matches.size === 0) {
      setPopping(new Set());
      setCombo(0);
      if (remainingMoves <= 0) {
        finishRound(scoreRef.current);
        return;
      }
      if (findFirstValidHexMove(startBoard) === null) {
        const fresh = createPlayableHexBoard();
        setBoard(fresh);
        setStatusNote('蜂巢已无可消组合，自动为你重新洗牌啦！');
        audio.playSfx('buff');
      }
      setBusy(false);
      return;
    }

    const mult = depth;
    const pts = matches.size * 28 * mult + (matches.size >= 4 ? (matches.size - 3) * 40 : 0);
    scoreRef.current += pts;
    setScore(scoreRef.current);
    setCombo(depth);
    setPopping(matches);
    setStatusNote(
      depth >= 2
        ? `连击 ×${depth}！三轴消除 ${matches.size} 颗宝石，+${pts} 分！`
        : `漂亮！消除 ${matches.size} 颗宝石，+${pts} 分！`,
    );
    audio.playSfx(depth >= 2 ? 'coin' : 'heartPop');

    schedule(() => {
      const refilled = collapseAndRefillHex(startBoard, matches);
      setPopping(new Set());
      setBoard(refilled);
      schedule(() => {
        resolveCascade(refilled, remainingMoves, depth + 1);
      }, 170);
    }, 240);
  };

  const handleTileClick = (key: string) => {
    if (busy || roundDone) return;
    setHintPair(new Set());
    if (!selectedKey) {
      audio.playSfx('click');
      setSelectedKey(key);
      return;
    }
    if (selectedKey === key) {
      audio.playSfx('click');
      setSelectedKey(null);
      return;
    }

    if (!areHexAdjacent(selectedKey, key)) {
      audio.playSfx('click');
      setSelectedKey(key);
      return;
    }

    const keyA = selectedKey;
    const keyB = key;
    setSelectedKey(null);
    setBusy(true);

    const swapped: HexBoard = { ...board, [keyA]: board[keyB], [keyB]: board[keyA] };
    const matches = findHexMatches(swapped);

    if (matches.size === 0) {
      setBoard(swapped);
      setInvalidPair(new Set([keyA, keyB]));
      setStatusNote('无法凑成三轴 3 连线，已自动还原（不扣步数）！');
      audio.playSfx('immune');
      schedule(() => {
        setBoard(board);
        setInvalidPair(new Set());
        setBusy(false);
      }, 240);
      return;
    }

    const nextMoves = Math.max(0, movesLeft - 1);
    setMovesLeft(nextMoves);
    setBoard(swapped);
    schedule(() => {
      resolveCascade(swapped, nextMoves, 1);
    }, 90);
  };

  const handleShowHint = () => {
    if (busy || roundDone) return;
    audio.playSfx('click');
    const move = findFirstValidHexMove(board);
    if (move) {
      setHintPair(new Set(move));
      setSelectedKey(null);
      setStatusNote('金光闪烁的两枚六角格可以互换消除哦！');
    } else {
      setBoard(createPlayableHexBoard());
      setStatusNote('已为你刷新全新蜂巢棋盘！');
    }
  };

  const handleNewGame = () => {
    clearTimers();
    audio.playSfx('click');
    scoreRef.current = 0;
    awardedRef.current = false;
    setBoard(createPlayableHexBoard());
    setSelectedKey(null);
    setHintPair(new Set());
    setPopping(new Set());
    setInvalidPair(new Set());
    setBusy(false);
    setMovesLeft(TOTAL_MOVES);
    setScore(0);
    setCombo(0);
    setRoundDone(false);
    setSettledReward(null);
    setStatusNote('新一局蜂巢排排看开始！凑齐 3 颗赢珍珠与行动力！');
  };

  const estPearls = Math.max(400, score * 3);

  return (
    <FlashModal
      title="庄园 · 排排看"
      icon="manor"
      variant="blue_steel"
      onClose={onClose}
      width={754}
      height={514}
      headerRight={
        <>
          <div className="flash-currency-pill" style={{ color: movesLeft <= 3 ? '#FDA4AF' : '#86EFAC' }}>
            <span>剩余 {movesLeft} 步</span>
          </div>
          <div className="flash-currency-pill">
            <span>得分 {score}</span>
          </div>
        </>
      }
      bodyStyle={{
        padding: '10px 14px',
        display: 'flex',
        alignItems: 'center',
        gap: 13,
        overflow: 'hidden',
      }}
    >
      {/* Left: Authentic 37-Cell Amber-Rimmed Hexagonal Honeycomb Board */}
      <div
        className="sn-steel-well"
        style={{
          position: 'relative',
          width: HEX_BOARD_W,
          height: HEX_BOARD_H,
          flexShrink: 0,
          borderRadius: 14,
          border: '2.5px solid #45C2FF',
          background:
            'radial-gradient(ellipse at 50% 48%, rgba(28, 120, 205, 0.56) 0%, rgba(8, 38, 82, 0.88) 70%, rgba(4, 20, 48, 0.96) 100%)',
          boxShadow:
            'inset 0 0 24px rgba(69, 194, 255, 0.28), 0 0 0 2.5px #1B0904, 0 5px 14px rgba(0, 12, 30, 0.65)',
          overflow: 'hidden',
        }}
      >
        {HEX_CELLS.map((cell) => {
          const kind = board[cell.key];
          const meta = GEM_META[kind];
          const isSel = selectedKey === cell.key;
          const isHint = hintPair.has(cell.key);
          const isPop = popping.has(cell.key);
          const isBad = invalidPair.has(cell.key);

          const rimBg = isSel
            ? 'linear-gradient(180deg, #FFFFFF 0%, #FFF176 52%, #FFAB00 100%)'
            : isBad
            ? 'linear-gradient(180deg, #FF8A80 0%, #D50000 100%)'
            : isHint
            ? 'linear-gradient(180deg, #FFFDF0 0%, #5CE8FF 52%, #FFE14D 100%)'
            : 'linear-gradient(180deg, #FFE678 0%, #F59216 54%, #9E3E03 100%)';

          const dropFilter = isSel
            ? 'drop-shadow(0 0 8px #FFE85E) drop-shadow(0 2px 0 #1B0904)'
            : isPop
            ? 'drop-shadow(0 0 12px #FFFDE0)'
            : isHint
            ? 'drop-shadow(0 0 8px #5CE8FF) drop-shadow(0 2px 0 #1B0904)'
            : 'drop-shadow(0 2px 1px rgba(4, 14, 34, 0.85))';

          return (
            <button
              key={cell.key}
              type="button"
              aria-label={`${meta.name} 第${cell.rowLabel}行第${cell.colLabel}格`}
              onClick={() => handleTileClick(cell.key)}
              style={{
                position: 'absolute',
                left: cell.cx - HEX_TILE_W / 2,
                top: cell.cy - HEX_TILE_H / 2,
                width: HEX_TILE_W,
                height: HEX_TILE_H,
                padding: 0,
                background: 'transparent',
                border: 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                filter: dropFilter,
                transform: isPop
                  ? 'scale(1.18)'
                  : isSel
                  ? 'scale(1.09) translateY(-2px)'
                  : isHint
                  ? 'scale(1.05)'
                  : 'scale(1)',
                opacity: isPop ? 0.42 : 1,
                zIndex: isSel || isPop ? 4 : isHint ? 3 : 1,
                transition: 'transform 125ms ease, opacity 170ms ease, filter 120ms ease',
                cursor: busy || roundDone ? 'default' : 'pointer',
              }}
            >
              {/* 外层琥珀金六角蜂巢框 */}
              <span
                style={{
                  width: '100%',
                  height: '100%',
                  clipPath: HEX_CLIP,
                  background: rimBg,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 3.5,
                }}
              >
                {/* 内层晶亮元素宝石六角槽 */}
                <span
                  style={{
                    position: 'relative',
                    width: '100%',
                    height: '100%',
                    clipPath: HEX_CLIP,
                    background: `radial-gradient(circle at 38% 28%, ${meta.bgTop} 0%, ${meta.bgBot} 88%)`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {/* 顶部高光弧 */}
                  <span
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      top: 3,
                      left: '22%',
                      width: '56%',
                      height: '28%',
                      borderRadius: '50%',
                      background:
                        'linear-gradient(180deg, rgba(255,255,255,0.58) 0%, rgba(255,255,255,0) 100%)',
                      pointerEvents: 'none',
                    }}
                  />
                  <GemSvg kind={kind} size={31} />
                </span>
              </span>
            </button>
          );
        })}

        {/* Floating Combo Pop */}
        {combo >= 2 && !roundDone && (
          <div
            style={{
              position: 'absolute',
              top: 10,
              left: '50%',
              transform: 'translateX(-50%)',
              padding: '3px 14px',
              borderRadius: 999,
              background: 'linear-gradient(180deg, #FFE85E 0%, #F97316 100%)',
              border: '2.4px solid #1B0904',
              boxShadow: '0 0 16px rgba(255, 224, 90, 0.85), 0 3px 0 #1B0904',
              fontSize: 15,
              fontWeight: 900,
              color: '#2B0D02',
              whiteSpace: 'nowrap',
              pointerEvents: 'none',
              zIndex: 6,
            }}
          >
            连击 ×{combo}！
          </div>
        )}

        {/* Cheerful Round Complete Overlay */}
        {roundDone && settledReward && (
          <div
            style={{
              position: 'absolute',
              inset: 10,
              borderRadius: 12,
              background: 'rgba(6, 22, 48, 0.9)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 18,
              animation: 'fadeIn 200ms ease-out',
              zIndex: 8,
            }}
          >
            <div
              className="parchment-box"
              style={{
                width: '100%',
                padding: '20px 18px',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 11,
              }}
            >
              <UiIcon name="manor" size={56} />
              <div style={{ fontSize: 21, fontWeight: 900, color: '#3B1204' }}>
                蜂巢排排看完成！
              </div>
              <div style={{ fontSize: 15, fontWeight: 900, color: '#7C2D12' }} className="tabular">
                最终得分：<strong>{score}</strong> 分
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                <span className="flash-currency-pill" style={{ padding: '6px 14px', fontSize: 14 }}>
                  <PearlDot size={16} /> +{settledReward.pearls.toLocaleString()} 珍珠
                </span>
                <span
                  className="flash-currency-pill"
                  style={{ padding: '6px 14px', fontSize: 14, color: '#86EFAC' }}
                >
                  <HandPaintedIcon name="sparkle" size={16} /> 行动力 +{settledReward.stamina}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
                <button
                  type="button"
                  className="flash-btn-primary"
                  onClick={handleNewGame}
                  style={{ padding: '9px 20px', fontSize: 14.5 }}
                >
                  <HandPaintedIcon name="refresh" size={16} />
                  <span>再来一局</span>
                </button>
                <button
                  type="button"
                  className="flash-btn-green"
                  onClick={onClose}
                  style={{ padding: '9px 18px', fontSize: 14.5 }}
                >
                  <span>收好奖励</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Right Sidebar: Live Score, Combo, Gem Legend, Hint & Stamina Gauge */}
      <div
        style={{
          flex: 1,
          height: HEX_BOARD_H,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          minWidth: 0,
          overflow: 'hidden',
        }}
      >
        <div
          className="parchment-box"
          style={{ padding: '6px 10px', textAlign: 'center', flexShrink: 0 }}
        >
          <div style={{ fontSize: 13, fontWeight: 900, color: '#7C2D12' }}>当前得分</div>
          <div
            style={{ fontSize: 24, fontWeight: 900, color: '#3B1204', lineHeight: 1.1 }}
            className="tabular"
          >
            {score}
          </div>
          {combo >= 2 ? (
            <div
              style={{
                marginTop: 2,
                display: 'inline-block',
                padding: '1px 10px',
                borderRadius: 99,
                background: '#DC2626',
                border: '1.5px solid #1B0904',
                color: '#FFE85E',
                fontSize: 13,
                fontWeight: 900,
              }}
            >
              连击 ×{combo}！
            </div>
          ) : (
            <div style={{ fontSize: 13, fontWeight: 800, color: '#633410', marginTop: 1 }}>
              {TOTAL_MOVES} 步 · 三轴连消翻倍
            </div>
          )}
        </div>

        {/* Estimated Reward Card */}
        <div
          className="sn-steel-well"
          style={{
            padding: '7px 11px',
            display: 'flex',
            flexDirection: 'column',
            gap: 3,
            flexShrink: 0,
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 900, color: '#BAE6FD' }}>本局预计奖励</div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13, fontWeight: 900 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: '#FFE866' }}>
              <PearlDot size={14} /> 珍珠
            </span>
            <span className="tabular" style={{ color: '#FFF8D8' }}>
              +{estPearls.toLocaleString()}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13, fontWeight: 900 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: '#86EFAC' }}>
              <HandPaintedIcon name="sparkle" size={14} /> 行动力
            </span>
            <span className="tabular" style={{ color: '#86EFAC' }}>
              +{STAMINA_BONUS}
            </span>
          </div>
          <div style={{ fontSize: 12.5, color: '#CBD5E1', fontWeight: 800 }} className="tabular">
            当前行动力：{save.stamina} / {save.maxStamina}
          </div>
        </div>

        {/* 5 Distinct Shape/Color Gems Legend */}
        <div
          className="sn-steel-well"
          style={{
            padding: '6px 10px',
            display: 'flex',
            flexDirection: 'column',
            gap: 3,
            flexShrink: 0,
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 900, color: '#BAE6FD' }}>六角蜂巢 · 五系宝石</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2px 4px' }}>
            {GEM_META.map((g) => (
              <div
                key={g.kind}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: 13,
                  fontWeight: 800,
                  color: '#F0F9FF',
                  whiteSpace: 'nowrap',
                }}
              >
                <GemSvg kind={g.kind} size={18} />
                <span>{g.name}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Cheerful Tip Box */}
        <div
          className="sn-steel-well"
          style={{
            padding: '6px 10px',
            fontSize: 13,
            fontWeight: 800,
            color: '#FFE89E',
            lineHeight: 1.32,
            flex: 1,
            minHeight: 0,
            display: 'flex',
            alignItems: 'center',
          }}
        >
          {statusNote}
        </div>

        <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
          <button
            type="button"
            className="flash-btn-primary"
            disabled={busy || roundDone}
            onClick={handleShowHint}
            style={{ flex: 1, padding: '6px 10px', fontSize: 13.5 }}
          >
            <HandPaintedIcon name="sparkle" size={15} />
            <span>提示</span>
          </button>
          <button
            type="button"
            className="flash-btn-secondary"
            onClick={handleNewGame}
            style={{ flex: 1, padding: '6px 10px', fontSize: 13.5 }}
          >
            <HandPaintedIcon name="refresh" size={15} />
            <span>重开</span>
          </button>
        </div>
      </div>
    </FlashModal>
  );
};

/** 兼容别名导出 */
export const ManorMatch3Modal = ManorMiniGameModal;
