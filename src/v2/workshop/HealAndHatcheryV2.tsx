/**
 * Clean-Room V2 Sunlit Heal Machine (`HealMachineV2`) & Pure Egg Hatchery (`EggHatcheryV2`).
 *
 * Strictly adheres to `docs/v2-art-bible.md`:
 * - `HealMachineV2`: Sunlit sky-and-gold recovery bay with 6 glowing chime gems,
 *   3×2 sunlit glass healing pods, live HP/PP restoration (`healParty`), and replay scan.
 * - `EggHatcheryV2`: PURE egg incubation & hatching ONLY (ZERO egg buying!).
 *   Up to 4 glowing warm nest slots backed by real elapsed wall-clock progress
 *   (`egg.createdAt` / `eggStartMs_<uid>` vs `Date.now()`), ticking every second while
 *   open and advancing naturally in the background when closed.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EggInstance } from '../../data/types.ts';
import { getSkill } from '../../data/skills.ts';
import {
  ALL_SPECIES,
  getSpecies,
  getSpriteAssetPath,
  getSpriteShinyFilter,
} from '../../data/sprites.ts';
import { COSTUMES_BY_ID } from '../../data/world.ts';
import {
  calcCrownGrade,
  calcStats,
  createSpriteInstance,
  getDisplaySpeciesId,
  healParty,
  makeUid,
} from '../../engine/core.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import {
  ActionPlateButton,
  getSunnyTile9SliceStyle,
} from '../postbattle/OpticalSprite.tsx';
import {
  addV2SpriteToSave,
  cloneV2Save,
  getV2PetName,
  type V2SaveState,
} from '../runtime/v2SaveKernel.ts';
import './WorkshopV2.css';

/* ==================== 1. HealMachineV2 (`精灵治疗仪`) ==================== */

export interface HealMachineV2Props {
  save: V2SaveState;
  onUpdateSave: (updater: (prev: V2SaveState) => V2SaveState) => void;
  onClose: () => void;
}

interface HealPodSnap {
  uid: string;
  hp: number;
  maxHp: number;
  pp: number;
  maxPp: number;
  neededHeal: boolean;
  wasFainted: boolean;
}

function captureHealSnaps(save: V2SaveState): HealPodSnap[] {
  const bonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
  return save.party.map((sp) => {
    const maxHp = Math.max(1, calcStats(sp, bonus).hp);
    const maxPp = Math.max(
      1,
      sp.skillIds.reduce((sum, sid) => sum + Math.max(1, getSkill(sid).pp), 0),
    );
    const curPp = sp.skillIds.reduce(
      (sum, sid) => sum + Math.max(0, sp.skillPps[sid] ?? getSkill(sid).pp),
      0,
    );
    return {
      uid: sp.uid,
      hp: sp.hp,
      maxHp,
      pp: curPp,
      maxPp,
      neededHeal: sp.hp < maxHp || curPp < maxPp,
      wasFainted: sp.hp <= 0,
    };
  });
}

export const HealMachineV2: React.FC<HealMachineV2Props> = ({ save, onUpdateSave, onClose }) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const timersRef = useRef<number[]>([]);
  const onUpdateSaveRef = useRef(onUpdateSave);
  onUpdateSaveRef.current = onUpdateSave;
  const [runId, setRunId] = useState(1);
  const [phase, setPhase] = useState<'dropping' | 'healing' | 'done'>('dropping');
  const [chimeStep, setChimeStep] = useState(0);
  const [snaps, setSnaps] = useState<HealPodSnap[]>(() => captureHealSnaps(save));

  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-heal-esc', true, onClose, 78);

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
  }, []);

  const runHealCycle = useCallback(
    (isReplay: boolean) => {
      clearTimers();
      setChimeStep(0);
      setPhase(isReplay ? 'healing' : 'dropping');
      const dropDelay = isReplay ? 0 : 280;

      const startScan = () => {
        setPhase('healing');
        try {
          audio.playSfx('healMachine');
        } catch {
          // ignore
        }
        onUpdateSaveRef.current((prev) => {
          const next = cloneV2Save(prev);
          healParty(next.party, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus);
          return next;
        });
        for (let step = 1; step <= 6; step++) {
          timersRef.current.push(window.setTimeout(() => setChimeStep(step), (step - 1) * 95));
        }
      };

      if (dropDelay === 0) startScan();
      else timersRef.current.push(window.setTimeout(startScan, dropDelay));

      timersRef.current.push(
        window.setTimeout(() => {
          setChimeStep(6);
          setPhase('done');
        }, dropDelay + 680),
      );
    },
    [clearTimers],
  );

  useEffect(() => {
    runHealCycle(runId > 1);
    return clearTimers;
  }, [clearTimers, runId, runHealCycle]);

  const restored = phase === 'healing' || phase === 'done';

  return (
    <div
      ref={rootRef}
      className="v2-wk-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="精灵治疗仪"
      data-v2-screen="heal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-wk-shell v2-wk-shell--heal">
        <div className="v2-wk-ribbon" aria-hidden="true">
          <img
            src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
            alt=""
            className="v2-wk-ribbon-img"
          />
          <h2 className="v2-wk-ribbon-title">精灵治疗仪</h2>
        </div>

        <button
          type="button"
          className="v2-wk-close-btn"
          aria-label="关闭精灵治疗仪"
          data-v2-autofocus="true"
          onClick={() => {
            audio.playSfx('click');
            onClose();
          }}
        >
          <img src={assetUrl('./assets/v2/overworld/btn_close_round.png')} alt="" className="v2-wk-close-img" />
        </button>

        <div className="v2-wk-board v2-wk-board--heal" style={getSunnyTile9SliceStyle(24, 18)}>
          {/* Canopy Status Strip + 6-Note Chime Gems */}
          <div className="v2-wk-heal-canopy" style={getSunnyTile9SliceStyle(12, 8)}>
            <div className="v2-wk-heal-status">
              <span className="v2-wk-heal-cross" aria-hidden="true">+</span>
              <strong>
                {phase === 'dropping'
                  ? '正在将精灵球安放入晴空玻璃治疗舱……'
                  : phase === 'healing'
                    ? '叮咚～翠蓝扫描光波充能回复中！'
                    : '全队体力、技能 PP 与异常状态已完全回复！'}
              </strong>
            </div>
            <div className="v2-wk-chimes" aria-label="六舱充能指示灯">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <span
                  key={n}
                  className={`v2-wk-chime${(phase === 'done' ? 6 : chimeStep) >= n ? ' v2-wk-chime--on' : ''}`}
                />
              ))}
            </div>
          </div>

          {/* 3x2 Sunlit Healing Pods */}
          <div className="v2-wk-pod-grid">
            {Array.from({ length: 6 }).map((_, idx) => {
              const sp = save.party[idx];
              if (!sp) {
                return (
                  <div
                    key={`empty-${idx}`}
                    className="v2-wk-pod v2-wk-pod--empty"
                    style={getSunnyTile9SliceStyle(12, 8)}
                  >
                    <img
                      src={assetUrl('./assets/items/ball_normal.png')}
                      alt=""
                      className="v2-wk-pod-empty-ball"
                    />
                    <span>空闲治疗舱 {idx + 1}</span>
                  </div>
                );
              }
              const snap = snaps[idx];
              const maxHp = snap?.maxHp ?? Math.max(1, calcStats(sp, COSTUMES_BY_ID[save.equippedCostumeId]?.bonus).hp);
              const maxPp = snap?.maxPp ?? 40;
              const curHp = restored ? maxHp : (snap?.hp ?? sp.hp);
              const curPp = restored ? maxPp : (snap?.pp ?? maxPp);
              const hpPct = Math.round((curHp / Math.max(1, maxHp)) * 100);
              const dispId = getDisplaySpeciesId(sp);
              const shinyFilter = getSpriteShinyFilter(dispId, sp.isShiny, false);

              return (
                <div
                  key={sp.uid}
                  className={`v2-wk-pod${restored ? ' v2-wk-pod--ready' : ''}`}
                  style={getSunnyTile9SliceStyle(12, 8)}
                >
                  <div className="v2-wk-pod-top">
                    <span className="v2-wk-pod-lv">Lv.{sp.level}</span>
                    <span className={`v2-wk-pod-tag${restored ? ' v2-wk-pod-tag--ok' : ''}`}>
                      {phase === 'done'
                        ? snap?.neededHeal
                          ? '已回满'
                          : '元气满满'
                        : '扫描充能'}
                    </span>
                  </div>
                  <div className="v2-wk-pod-dome">
                    <img
                      src={assetUrl(getSpriteAssetPath(dispId, sp.isShiny))}
                      alt={getV2PetName(sp)}
                      className="v2-wk-pod-sprite"
                      style={shinyFilter ? { filter: shinyFilter } : undefined}
                      onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                    />
                  </div>
                  <div className="v2-wk-pod-name">{getV2PetName(sp)}</div>
                  <div className="v2-wk-pod-bars">
                    <div className="v2-wk-bar-track">
                      <div className="v2-wk-bar-fill v2-wk-bar-fill--hp" style={{ width: `${hpPct}%` }} />
                    </div>
                    <div className="v2-wk-pod-nums">
                      <span>HP {curHp}/{maxHp}</span>
                      <span>PP {curPp}/{maxPp}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="v2-wk-heal-footer">
            <ActionPlateButton
              tone="sapphire"
              size="sm"
              label="再次扫描"
              dataAttrs={{ 'data-v2-heal-again': 'true' }}
              onClick={() => {
                audio.playSfx('click');
                setSnaps(captureHealSnaps(save));
                setRunId((n) => n + 1);
              }}
            />
            <ActionPlateButton
              tone="gold"
              size="sm"
              label="继续冒险"
              onClick={() => {
                audio.playSfx('click');
                onClose();
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

/* ==================== 2. EggHatcheryV2 (`精灵孵蛋室` — PURE HATCHING ONLY!) ==================== */

const MAX_NEST_SLOTS = 4;

export interface EggHatcheryV2Props {
  save: V2SaveState;
  onUpdateSave: (updater: (prev: V2SaveState) => V2SaveState) => void;
  onOpenBreeding?: () => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

const WarmStrawNestSvg: React.FC<{ empty?: boolean; glow?: boolean; large?: boolean }> = ({
  empty = false,
  glow = false,
  large = false,
}) => (
  <svg
    width={large ? 156 : 108}
    height={large ? 54 : 38}
    viewBox="0 0 108 38"
    aria-hidden="true"
    className="v2-wk-hatch-nest-svg"
  >
    <ellipse cx="54" cy="30" rx="46" ry="7.5" fill={glow ? 'rgba(245, 158, 11, 0.34)' : 'rgba(96, 56, 16, 0.2)'} />
    <path
      d="M11 18 C16 34 92 34 97 18 C83 26 25 26 11 18 Z"
      fill={empty ? '#E9D39F' : '#DFAC4E'}
      stroke="#5C3210"
      strokeWidth="2.4"
      strokeLinejoin="round"
    />
    <ellipse
      cx="54"
      cy="18"
      rx="43"
      ry="10"
      fill={empty ? '#F6E8C1' : '#F7D884'}
      stroke="#5C3210"
      strokeWidth="2.4"
    />
    <ellipse cx="54" cy="18" rx="28" ry="5.6" fill={empty ? '#E7CFA0' : '#E2A43B'} />
  </svg>
);

function parseIsoStartMs(raw: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T/.test(raw)) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function resolveEggStartMs(
  egg: EggInstance,
  flags: Record<string, string | boolean | number>,
  fallbackNowMs: number,
): number {
  const flagKey = `eggStartMs_${egg.uid}`;
  const stored = flags[flagKey];
  if (typeof stored === 'number' && Number.isFinite(stored)) return stored;
  const parsed = parseIsoStartMs(egg.createdAt);
  if (parsed !== null) return parsed;
  return fallbackNowMs - Math.max(0, egg.progress) * 1000;
}

function computeEggWallState(
  egg: EggInstance,
  flags: Record<string, string | boolean | number>,
  nowMs: number,
): {
  current: number;
  max: number;
  pct: number;
  remainSec: number;
  ready: boolean;
} {
  const max = Math.max(1, egg.maxProgress);
  if (egg.progress >= max) {
    return { current: max, max, pct: 100, remainSec: 0, ready: true };
  }
  const startMs = resolveEggStartMs(egg, flags, nowMs);
  const elapsedSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const current = Math.min(max, Math.max(egg.progress, elapsedSec));
  const remainSec = Math.max(0, max - current);
  const pct = Math.min(100, Math.round((current / max) * 100));
  return { current, max, pct, remainSec, ready: current >= max };
}

function formatCountdown(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const EggHatcheryV2: React.FC<EggHatcheryV2Props> = ({
  save,
  onUpdateSave,
  onOpenBreeding,
  onToast,
  onClose,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [hatchingUid, setHatchingUid] = useState<string | null>(null);
  const hatchTimerRef = useRef<number | null>(null);

  useEffect(() => {
    audio.playSfx('pageFlip');
    return () => {
      if (hatchTimerRef.current !== null) window.clearTimeout(hatchTimerRef.current);
    };
  }, []);

  // Anchor any incubating eggs lacking a persisted wall-clock timestamp so progress advances naturally even while closed
  useEffect(() => {
    const missing = save.eggs.filter((egg) => {
      const stored = save.flags[`eggStartMs_${egg.uid}`];
      return !(typeof stored === 'number' && Number.isFinite(stored));
    });
    if (missing.length === 0) return;
    const anchorNow = Date.now();
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      let changed = false;
      for (const egg of next.eggs) {
        const key = `eggStartMs_${egg.uid}`;
        if (typeof next.flags[key] !== 'number' || !Number.isFinite(next.flags[key])) {
          const parsed = parseIsoStartMs(egg.createdAt);
          next.flags[key] = parsed !== null ? parsed : anchorNow - Math.max(0, egg.progress) * 1000;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [save.eggs, save.flags, onUpdateSave]);

  // Live 1-second wall-clock ticker while hatchery is open
  useEffect(() => {
    if (save.eggs.length === 0) return undefined;
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [save.eggs.length]);

  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-hatchery-esc', true, onClose, 78);

  const bagSilverCount = save.items.egg_silver ?? 0;
  const bagGoldCount = save.items.egg_gold ?? 0;

  const silverPool = useMemo(() => {
    const list = ALL_SPECIES.filter((s) => s.starTier.metal === 'silver' && !s.isMega && !s.isLegendary);
    return list.length > 0 ? list : ALL_SPECIES.slice(0, 20);
  }, []);

  const goldPool = useMemo(() => {
    const list = ALL_SPECIES.filter((s) => s.starTier.metal === 'gold' && !s.isMega);
    return list.length > 0 ? list : ALL_SPECIES.slice(0, 20);
  }, []);

  /** Place an already-owned bag egg (bought in Shop or won in events) into a free warm nest — ZERO buying here! */
  const handlePlaceBagEgg = (tier: 'silver' | 'gold') => {
    if (hatchingUid) return;
    if (save.eggs.length >= MAX_NEST_SLOTS) {
      onToast('4 个孵蛋暖巢已满！请先破壳一颗精灵蛋。');
      return;
    }
    const itemKey = tier === 'gold' ? 'egg_gold' : 'egg_silver';
    if ((save.items[itemKey] ?? 0) <= 0) return;

    const pool = tier === 'gold' ? goldPool : silverPool;
    const picked = pool[Math.floor(Math.random() * pool.length)]!;
    const isShiny = Math.random() < (tier === 'gold' ? 0.22 : 0.1);
    const now = Date.now();
    const newEgg: EggInstance = {
      uid: makeUid('egg'),
      recipeId: tier === 'gold' ? 'bag_gold' : 'bag_silver',
      speciesId: picked.id,
      label: tier === 'gold' ? '黄金精灵蛋' : '白银精灵蛋',
      progress: 0,
      maxProgress: tier === 'gold' ? 40 : 30,
      guaranteedShiny: isShiny,
      minIvFloor: tier === 'gold' ? 22 : 16,
      createdAt: new Date(now).toISOString(),
    };

    onUpdateSave((prev) => {
      if ((prev.items[itemKey] ?? 0) <= 0 || prev.eggs.length >= MAX_NEST_SLOTS) return prev;
      const next = cloneV2Save(prev);
      next.items[itemKey] = Math.max(0, (next.items[itemKey] ?? 1) - 1);
      next.eggs.push(newEgg);
      next.flags[`eggStartMs_${newEgg.uid}`] = now;
      return next;
    });
    setNowMs(now);
    audio.playSfx('heartPop');
    onToast(`已将背包中的【${newEgg.label}】轻放入暖巢开始升温！`);
  };

  const handleSpeedUpEgg = (egg: EggInstance) => {
    if (hatchingUid) return;
    const state = computeEggWallState(egg, save.flags, Date.now());
    if (state.ready) return;
    const boostSec = Math.max(20, Math.ceil(state.max * 0.35));
    const now = Date.now();
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const target = next.eggs.find((e) => e.uid === egg.uid);
      if (!target) return prev;
      const key = `eggStartMs_${egg.uid}`;
      const curStart = resolveEggStartMs(target, next.flags, now);
      next.flags[key] = curStart - boostSec * 1000;
      const nextProg = Math.min(target.maxProgress, state.current + boostSec);
      target.progress = nextProg;
      return next;
    });
    setNowMs(now);
    audio.playSfx('buff');
    onToast(`暖巢升温加速！${egg.label} 孵化进度大幅前进！`);
  };

  const handleHatchEgg = (egg: EggInstance) => {
    if (hatchingUid) return;
    const state = computeEggWallState(egg, save.flags, Date.now());
    if (!state.ready) {
      onToast('精灵蛋还在升温中，点击「加速孵化」可让蛋壳更快破开！');
      return;
    }
    setHatchingUid(egg.uid);
    audio.playSfx('ballShake');

    hatchTimerRef.current = window.setTimeout(() => {
      hatchTimerRef.current = null;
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
        caughtMap: '精灵孵蛋室',
        caughtDate: '214-03-03',
      });
      const dest: 'party' | 'storage' = save.party.length < 6 ? 'party' : 'storage';
      onUpdateSave((prev) => {
        if (!prev.eggs.some((e) => e.uid === egg.uid)) return prev;
        const added = addV2SpriteToSave(prev, newborn);
        const next = cloneV2Save(added.nextSave);
        next.eggs = next.eggs.filter((e) => e.uid !== egg.uid);
        delete next.flags[`eggStartMs_${egg.uid}`];
        return next;
      });
      setHatchingUid(null);
      const sp = getSpecies(egg.speciesId);
      audio.playSfx(isShiny ? 'victoryFanfare' : 'catchSuccess');
      onToast(
        `咔嚓破壳！${isShiny ? '【五品异色】' : ''}${sp.name}（${newborn.crownGrade}品）已加入${dest === 'party' ? '随身队伍' : '精灵仓库'}！`,
      );
    }, 420);
  };

  const readyCount = save.eggs.filter((e) => computeEggWallState(e, save.flags, nowMs).ready).length;

  return (
    <div
      ref={rootRef}
      className="v2-wk-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="精灵孵蛋室"
      data-v2-screen="hatchery"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-wk-shell v2-wk-shell--hatchery">
        <div className="v2-wk-ribbon" aria-hidden="true">
          <img
            src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
            alt=""
            className="v2-wk-ribbon-img"
          />
          <h2 className="v2-wk-ribbon-title">精灵孵蛋室</h2>
        </div>

        <button
          type="button"
          className="v2-wk-close-btn"
          aria-label="关闭精灵孵蛋室"
          data-v2-autofocus="true"
          onClick={() => {
            audio.playSfx('click');
            onClose();
          }}
        >
          <img src={assetUrl('./assets/v2/overworld/btn_close_round.png')} alt="" className="v2-wk-close-img" />
        </button>

        <div className="v2-wk-board v2-wk-board--hatchery" style={getSunnyTile9SliceStyle(24, 18)}>
          {/* Clean Top Strip — Pure Incubation Status + Breeding Shortcut (ZERO egg buying!) */}
          <div className="v2-wk-topbar">
            <div className="v2-wk-top-left">
              <span className="v2-wk-status-chip">
                暖巢孵蛋槽：<strong>{save.eggs.length}</strong> / {MAX_NEST_SLOTS}
              </span>
              {readyCount > 0 && (
                <span className="v2-wk-ready-chip">✦ {readyCount} 颗可破壳！</span>
              )}
            </div>
            {onOpenBreeding && (
              <button
                type="button"
                className="v2-wk-pill"
                onClick={() => {
                  audio.playSfx('click');
                  onOpenBreeding();
                }}
              >
                <span className="v2-wk-pill-art" aria-hidden="true">
                  <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-wk-pill-cap" />
                  <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-wk-pill-mid" />
                  <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-wk-pill-cap" />
                </span>
                <span className="v2-wk-pill-txt">前往双树桩繁殖 →</span>
              </button>
            )}
          </div>

          {save.eggs.length === 0 ? (
            /* Warm Inviting Empty-Nest Centerpiece when 0 Eggs in Nests */
            <div className="v2-wk-empty-hatch" style={getSunnyTile9SliceStyle(16, 12)}>
              <div className="v2-wk-empty-nest-hero">
                <div className="v2-wk-stage-halo" aria-hidden="true" />
                <WarmStrawNestSvg empty large />
              </div>
              <h3 className="v2-wk-empty-hatch-title">阳光孵蛋暖巢正空闲着呢！</h3>
              <p className="v2-wk-empty-hatch-sub">
                快去「双树桩繁殖」让 Lv.20+ 的精灵伙伴共鸣产蛋，蛋宝宝放入暖巢后离线也会自动升温成长！
              </p>
              <div className="v2-wk-btn-row">
                {onOpenBreeding && (
                  <ActionPlateButton
                    tone="gold"
                    size="md"
                    label="前往双树桩繁殖"
                    onClick={() => {
                      audio.playSfx('click');
                      onOpenBreeding();
                    }}
                  />
                )}
                {bagGoldCount > 0 && (
                  <ActionPlateButton
                    tone="sapphire"
                    size="sm"
                    className="v2-wk-cta-wide"
                    label={`放入黄金蛋 ×${bagGoldCount}`}
                    onClick={() => handlePlaceBagEgg('gold')}
                  />
                )}
                {bagGoldCount === 0 && bagSilverCount > 0 && (
                  <ActionPlateButton
                    tone="sapphire"
                    size="sm"
                    className="v2-wk-cta-wide"
                    label={`放入白银蛋 ×${bagSilverCount}`}
                    onClick={() => handlePlaceBagEgg('silver')}
                  />
                )}
              </div>
            </div>
          ) : (
            /* 2×2 Glowing Warm Nest Grid (Up to 4 Real-Time Incubating Eggs) */
            <>
              <div className="v2-wk-nest-grid-4">
                {Array.from({ length: MAX_NEST_SLOTS }).map((_, idx) => {
                  const egg = save.eggs[idx];
                  if (!egg) {
                    return (
                      <div
                        key={`nest-empty-${idx}`}
                        className="v2-wk-nest-card v2-wk-nest-card--empty"
                        style={getSunnyTile9SliceStyle(12, 9)}
                      >
                        <div className="v2-wk-nest-visual">
                          <WarmStrawNestSvg empty />
                        </div>
                        <div className="v2-wk-nest-empty-txt">
                          <strong>空闲暖巢 {idx + 1}</strong>
                          <span>双树桩产蛋后将自动入巢升温</span>
                        </div>
                        {(bagGoldCount > 0 || bagSilverCount > 0) && (
                          <button
                            type="button"
                            className="v2-wk-pill"
                            onClick={() => handlePlaceBagEgg(bagGoldCount > 0 ? 'gold' : 'silver')}
                          >
                            <span className="v2-wk-pill-art" aria-hidden="true">
                              <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-wk-pill-cap" />
                              <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-wk-pill-mid" />
                              <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-wk-pill-cap" />
                            </span>
                            <span className="v2-wk-pill-txt">
                              {bagGoldCount > 0 ? `放入黄金蛋 (×${bagGoldCount})` : `放入白银蛋 (×${bagSilverCount})`}
                            </span>
                          </button>
                        )}
                      </div>
                    );
                  }

                  const st = computeEggWallState(egg, save.flags, nowMs);
                  const isGoldVisual = Boolean(egg.guaranteedShiny) || egg.recipeId.includes('gold') || egg.recipeId === 'breed_dragon';
                  const isShaking = hatchingUid === egg.uid;

                  return (
                    <div
                      key={egg.uid}
                      className={`v2-wk-nest-card${st.ready ? ' v2-wk-nest-card--ready' : ''}`}
                      style={getSunnyTile9SliceStyle(12, 9)}
                    >
                      <div className="v2-wk-nest-visual">
                        <div className={`v2-wk-nest-glow${st.ready ? ' v2-wk-nest-glow--ready' : ''}`} aria-hidden="true" />
                        <img
                          src={assetUrl(isGoldVisual ? './assets/items/egg_gold.png' : './assets/items/egg_silver.png')}
                          alt={egg.label}
                          className={`v2-wk-nest-egg-img${isShaking ? ' v2-wk-nest-egg--shake' : st.ready ? ' v2-wk-nest-egg--ready' : ''}`}
                        />
                        <WarmStrawNestSvg glow={st.ready} />
                      </div>

                      <div className="v2-wk-nest-info">
                        <div className="v2-wk-nest-head">
                          <strong>{egg.label}</strong>
                          <span className={`v2-wk-nest-badge${st.ready ? ' v2-wk-nest-badge--ready' : ''}`}>
                            {egg.guaranteedShiny ? '✦ 异色共鸣' : `保底天赋 ${egg.minIvFloor}+`}
                          </span>
                        </div>

                        <div className="v2-wk-nest-prog-row">
                          <span>{st.ready ? '暖巢满格 · 可以破壳啦！' : `升温中 · 剩余 ${formatCountdown(st.remainSec)}`}</span>
                          <strong>{st.pct}%</strong>
                        </div>

                        <div className="v2-wk-bar-track">
                          <div
                            className={`v2-wk-bar-fill ${st.ready ? 'v2-wk-bar-fill--hp' : 'v2-wk-bar-fill--gold'}`}
                            style={{ width: `${st.pct}%` }}
                          />
                        </div>

                        <div className="v2-wk-nest-actions">
                          {st.ready ? (
                            <ActionPlateButton
                              tone="gold"
                              size="sm"
                              label="立即破壳！"
                              disabled={hatchingUid !== null}
                              dataAttrs={{ 'data-v2-hatch-egg': egg.uid }}
                              onClick={() => handleHatchEgg(egg)}
                            />
                          ) : (
                            <ActionPlateButton
                              tone="sapphire"
                              size="sm"
                              label="加速孵化"
                              disabled={hatchingUid !== null}
                              dataAttrs={{ 'data-v2-speed-egg': egg.uid }}
                              onClick={() => handleSpeedUpEgg(egg)}
                            />
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="v2-wk-tip-bar">
                ✦ 暖巢实时恒温计时，关闭孵蛋室去冒险也会持续升温，满 100% 即可点击「立即破壳！」迎接新伙伴！
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
