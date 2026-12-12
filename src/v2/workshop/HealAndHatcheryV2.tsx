/**
 * Clean-Room V2 4.3 Sunlit Heal Machine (`HealMachineV2`) & Egg Hatchery (`EggHatcheryV2`).
 *
 * Strictly adheres to `docs/v2-art-bible.md`:
 * - `HealMachineV2`: Sunlit sky-and-gold recovery bay with 5-note glowing chime gems,
 *   3×2 sunlit glass healing pods, live HP/PP restoration (`healParty`), and replay scan.
 * - `EggHatcheryV2`: 3-column sunlit hatchery with Silver (`12,000`) & Gold (`28,000`) eggs,
 *   shaking nest reveal, real newborn `SpriteInstance` insertion via `addV2SpriteToSave`,
 *   and quick switch to Dual-Stump Breeding.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SpriteInstance } from '../../data/types.ts';
import { getSkill } from '../../data/skills.ts';
import {
  ALL_SPECIES,
  getSpecies,
  getSpriteAssetPath,
  getSpriteShinyFilter,
} from '../../data/sprites.ts';
import { COSTUMES_BY_ID } from '../../data/world.ts';
import {
  calcStats,
  createSpriteInstance,
  getDisplaySpeciesId,
  healParty,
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
  resolveV2PedestalPath,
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
  const [runId, setRunId] = useState(1);
  const [phase, setPhase] = useState<'dropping' | 'healing' | 'done'>('dropping');
  const [chimeStep, setChimeStep] = useState(0);
  const [snaps, setSnaps] = useState<HealPodSnap[]>(() => captureHealSnaps(save));

  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-heal-esc', true, onClose, 78);

  const clearTimers = () => {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
  };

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
        onUpdateSave((prev) => {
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
    [onUpdateSave],
  );

  useEffect(() => {
    runHealCycle(runId > 1);
    return clearTimers;
  }, [runId, runHealCycle]);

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
          {/* Canopy Status Strip + 5-Note Chime Gems */}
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

/* ==================== 2. EggHatcheryV2 (`精灵孵蛋室`) ==================== */

const EGG_SILVER_PRICE = 12000;
const EGG_GOLD_PRICE = 28000;

export interface EggHatcheryV2Props {
  save: V2SaveState;
  onUpdateSave: (updater: (prev: V2SaveState) => V2SaveState) => void;
  onOpenBreeding?: () => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

export const EggHatcheryV2: React.FC<EggHatcheryV2Props> = ({
  save,
  onUpdateSave,
  onOpenBreeding,
  onToast,
  onClose,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [selectedTier, setSelectedTier] = useState<'silver' | 'gold'>('gold');
  const [shaking, setShaking] = useState(false);
  const [hatched, setHatched] = useState<{
    sprite: SpriteInstance;
    destination: 'party' | 'storage';
  } | null>(null);
  const shakeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    audio.playSfx('pageFlip');
    return () => {
      if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
    };
  }, []);

  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-hatchery-esc', true, onClose, 78);

  const silverCount = save.items.egg_silver ?? 0;
  const goldCount = save.items.egg_gold ?? 0;

  const silverPool = useMemo(() => {
    const list = ALL_SPECIES.filter((s) => s.starTier.metal === 'silver' && !s.isMega && !s.isLegendary);
    return list.length > 0 ? list : ALL_SPECIES.slice(0, 20);
  }, []);

  const goldPool = useMemo(() => {
    const list = ALL_SPECIES.filter((s) => s.starTier.metal === 'gold' && !s.isMega);
    return list.length > 0 ? list : ALL_SPECIES.slice(0, 20);
  }, []);

  const handleBuyEgg = (tier: 'silver' | 'gold') => {
    if (shaking) return;
    const price = tier === 'silver' ? EGG_SILVER_PRICE : EGG_GOLD_PRICE;
    const key = tier === 'silver' ? 'egg_silver' : 'egg_gold';
    const label = tier === 'silver' ? '白银精灵蛋' : '黄金精灵蛋';
    if (save.pearls < price) {
      onToast(`珍珠不足！购买【${label}】需要 ${price.toLocaleString()} 珍珠。`);
      return;
    }
    onUpdateSave((prev) => ({
      ...prev,
      pearls: prev.pearls - price,
      items: { ...prev.items, [key]: (prev.items[key] ?? 0) + 1 },
    }));
    setSelectedTier(tier);
    audio.playSfx('coin');
    onToast(`购入【${label} ×1】！点击「立即孵化」揭晓新伙伴！`);
  };

  const handleHatchEgg = (tier: 'silver' | 'gold') => {
    if (shaking) return;
    const key = tier === 'silver' ? 'egg_silver' : 'egg_gold';
    if ((save.items[key] ?? 0) <= 0) {
      onToast(`背包里还没有${tier === 'silver' ? '白银' : '黄金'}精灵蛋，请先购买！`);
      return;
    }
    setSelectedTier(tier);
    setHatched(null);
    setShaking(true);
    audio.playSfx('ballShake');

    shakeTimerRef.current = window.setTimeout(() => {
      shakeTimerRef.current = null;
      const pool = tier === 'silver' ? silverPool : goldPool;
      const picked = pool[Math.floor(Math.random() * pool.length)]!;
      const isShiny = Math.random() < (tier === 'gold' ? 0.22 : 0.1);
      const crown: 1 | 2 | 3 | 4 | 5 = isShiny ? 5 : tier === 'gold' ? 4 : 3;
      const newborn = createSpriteInstance(picked.id, tier === 'gold' ? 15 : 10, {
        crownTarget: crown,
        isShiny,
        caughtMap: '精灵孵蛋室',
        caughtDate: '214-03-03',
      });
      const dest: 'party' | 'storage' = save.party.length < 6 ? 'party' : 'storage';
      onUpdateSave((prev) => {
        if ((prev.items[key] ?? 0) <= 0) return prev;
        const added = addV2SpriteToSave(prev, newborn);
        return {
          ...added.nextSave,
          items: { ...added.nextSave.items, [key]: Math.max(0, (added.nextSave.items[key] ?? 1) - 1) },
        };
      });
      setShaking(false);
      setHatched({ sprite: newborn, destination: dest });
      audio.playSfx(isShiny ? 'victoryFanfare' : 'catchSuccess');
      onToast(
        `咔嚓破壳！${isShiny ? '【五品异色】' : ''}${picked.name}（${crown}品）已加入${dest === 'party' ? '随身队伍' : '精灵仓库'}！`,
      );
    }, 520);
  };

  const hatchedSp = hatched ? getSpecies(hatched.sprite.speciesId) : null;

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
          {/* Top Currency + Quick Breeding Switch */}
          <div className="v2-wk-nav">
            <span className="v2-wk-sec-title">孵化白银 / 黄金稀有精灵蛋 · 最高 5 品异色觉醒</span>
            <div className="v2-wk-currency-bar">
              <span className="v2-wk-curr-chip">
                <img src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')} alt="" className="v2-wk-curr-ic" />
                <strong>{save.pearls.toLocaleString()}</strong>
              </span>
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
                  <span className="v2-wk-pill-txt">去双树桩生蛋 →</span>
                </button>
              )}
            </div>
          </div>

          {/* 3-Column Hatchery Stage */}
          <div className="v2-wk-hatch-grid">
            {/* Left: Silver Egg */}
            <div
              className={`v2-wk-egg-col${selectedTier === 'silver' ? ' v2-wk-egg-col--sel' : ''}`}
              style={getSunnyTile9SliceStyle(14, 10)}
            >
              <div className="v2-wk-egg-col-head">
                <h3>白银精灵蛋</h3>
                <span>白银稀有宠 · 10% 异色</span>
              </div>
              <img src={assetUrl('./assets/items/egg_silver.png')} alt="白银精灵蛋" className="v2-wk-egg-hero-ic" />
              <div className="v2-wk-egg-owned">持有 ×<strong>{silverCount}</strong></div>
              <div className="v2-wk-egg-btns">
                <ActionPlateButton
                  tone="sapphire"
                  size="sm"
                  label={`购入 ${EGG_SILVER_PRICE.toLocaleString()}`}
                  disabled={save.pearls < EGG_SILVER_PRICE || shaking}
                  onClick={() => handleBuyEgg('silver')}
                />
                <ActionPlateButton
                  tone="gold"
                  size="sm"
                  label="立即孵化"
                  dataAttrs={{ 'data-v2-hatch-silver': 'true' }}
                  disabled={silverCount <= 0 || shaking}
                  onClick={() => handleHatchEgg('silver')}
                />
              </div>
            </div>

            {/* Center: Warm Hatching Nest & Burst Reveal */}
            <div className="v2-wk-hatch-center" style={getSunnyTile9SliceStyle(16, 12)}>
              <div className="v2-wk-egg-col-head">
                <h3>
                  {hatched && hatchedSp
                    ? `破壳诞生 · ${hatchedSp.name}`
                    : selectedTier === 'gold'
                      ? '中央暖巢 · 黄金精灵蛋'
                      : '中央暖巢 · 白银精灵蛋'}
                </h3>
                <span>
                  {hatched && hatchedSp
                    ? `${hatched.sprite.crownGrade}品皇冠新伙伴`
                    : selectedTier === 'gold'
                      ? '珍稀黄金池 · 22% 异色觉醒'
                      : '经典白银池 · 10% 异色觉醒'}
                </span>
              </div>
              <div className="v2-wk-hatch-pedestal">
                <div className="v2-wk-stage-halo" aria-hidden="true" />
                <img
                  src={assetUrl(
                    hatchedSp ? resolveV2PedestalPath(hatchedSp.types[0]) : './assets/v2/battle/pedestal_grass.png',
                  )}
                  alt=""
                  className="v2-wk-stage-pedestal"
                  aria-hidden="true"
                />
                <div className="v2-wk-egg-ground-shadow" aria-hidden="true" />
                {hatched && hatchedSp ? (
                  <img
                    src={assetUrl(getSpriteAssetPath(hatchedSp.id, hatched.sprite.isShiny))}
                    alt={hatchedSp.name}
                    className="v2-wk-stage-sprite"
                    style={{
                      filter: getSpriteShinyFilter(hatchedSp.id, hatched.sprite.isShiny, false) || undefined,
                    }}
                    onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                  />
                ) : (
                  <img
                    src={assetUrl(
                      selectedTier === 'gold' ? './assets/items/egg_gold.png' : './assets/items/egg_silver.png',
                    )}
                    alt="待孵化精灵蛋"
                    className={`v2-wk-nest-egg${shaking ? ' v2-wk-nest-egg--shake' : ''}`}
                  />
                )}
              </div>

              {hatched && hatchedSp ? (
                <div className="v2-wk-hatch-reveal">
                  <strong>
                    {hatched.sprite.isShiny ? '✦ 五品异色 · ' : ''}
                    {hatchedSp.name} Lv.{hatched.sprite.level}
                  </strong>
                  <span>
                    {hatched.sprite.crownGrade}品皇冠 · 已加入{hatched.destination === 'party' ? '随身队伍' : '精灵仓库'}！
                  </span>
                </div>
              ) : (
                <div className="v2-wk-hatch-reveal">
                  <strong>{shaking ? '咔嚓咔嚓……即将破壳！' : '温暖孵蛋巢准备就绪'}</strong>
                  <span>选择左侧白银蛋或右侧黄金蛋开启破壳惊喜！</span>
                </div>
              )}
            </div>

            {/* Right: Gold Egg */}
            <div
              className={`v2-wk-egg-col${selectedTier === 'gold' ? ' v2-wk-egg-col--sel' : ''}`}
              style={getSunnyTile9SliceStyle(14, 10)}
            >
              <div className="v2-wk-egg-col-head">
                <h3>黄金精灵蛋</h3>
                <span>黄金珍稀宠 · 22% 异色</span>
              </div>
              <img src={assetUrl('./assets/items/egg_gold.png')} alt="黄金精灵蛋" className="v2-wk-egg-hero-ic" />
              <div className="v2-wk-egg-owned">持有 ×<strong>{goldCount}</strong></div>
              <div className="v2-wk-egg-btns">
                <ActionPlateButton
                  tone="sapphire"
                  size="sm"
                  label={`购入 ${EGG_GOLD_PRICE.toLocaleString()}`}
                  disabled={save.pearls < EGG_GOLD_PRICE || shaking}
                  onClick={() => handleBuyEgg('gold')}
                />
                <ActionPlateButton
                  tone="gold"
                  size="sm"
                  label="立即孵化"
                  dataAttrs={{ 'data-v2-hatch-gold': 'true' }}
                  disabled={goldCount <= 0 || shaking}
                  onClick={() => handleHatchEgg('gold')}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
