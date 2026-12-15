/**
 * Clean-Room V2 2014 Manor Summon Circle (`SummonCircleV2`).
 *
 * Strictly aligned with `docs/v2-art-bible.md` and the original 2013 references:
 *  - State A (`45_zhuangyuan_summon_ui.jpg`): Glowing golden octagram magic parchment
 *    scroll, live `召唤阵 Lv.N` + golden EXP bar, shiny/4P odds readout, daily free
 *    summon / 1,500-pearl re-summon, and `扩建法阵` (200珍珠 = +15经验).
 *  - State B (`summon_circle_5p_2538510885_1.jpg`): 6 staggered sunlit golden-trimmed
 *    info strips (`百科编号`, `精灵名字`, `属性`, `体型`, `性别`, `性格`) + bottom
 *    `精灵简介` box on the left; huge breathing sprite over glowing octagram halo +
 *    5 Crowns (with shimmering Rainbow 5th Crown BEFORE choosing!) + twin bold
 *    `契约收服` / `放弃 (+15经验)` plates on the right.
 */

import React, { useEffect, useMemo, useRef } from 'react';
import {
  ALL_SPECIES,
  getSpecies,
  getSpriteAssetPath,
  getSpriteShinyFilter,
} from '../../data/sprites.ts';
import {
  addSummonCircleExp,
  createSpriteInstance,
  MAX_PARTY_SIZE,
  rollDailySummonOffer,
  SUMMON_ABANDON_EXP_GAIN,
  SUMMON_EXPAND_COST_PEARLS,
  SUMMON_EXPAND_EXP_GAIN,
  summonCircleExpCap,
} from '../../engine/core.ts';
import {
  actionGachaSummonCatch,
  actionGachaSummonRoll,
  type AuthoritativeActionBridge,
} from '../../engine/api.ts';
import { audio } from '../../engine/audio.ts';
import { getVirtualDayKey, recordDailyTask } from '../../engine/save.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import type { RewardCelebrationPayload } from '../overworld/RewardCelebrationV2.tsx';
import {
  ActionPlateButton,
  ElementOrbBadge,
  getSunnyTile9SliceStyle,
  OpticalSprite,
} from '../postbattle/OpticalSprite.tsx';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import {
  getV2QuotaActivity,
  getV2QuotaBlockingMessage,
  isV2QuotaExhausted,
  isV2QuotaUnready,
  type V2QuotaController,
} from '../runtime/v2LiveBridge.ts';
import {
  addV2SpriteToSave,
  cloneV2Save,
  type V2SaveState,
} from '../runtime/v2SaveKernel.ts';
import './ManorV2.css';

export interface ManorModalBaseProps {
  save: V2SaveState;
  quota?: V2QuotaController;
  isAuthenticated?: boolean;
  authoritativeAction?: AuthoritativeActionBridge;
  onSwitchTab?: (tab: 'farm' | 'cook') => void;
  onUpdateSave: (updater: (prev: V2SaveState) => V2SaveState) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
  onRewardCelebration?: (payload: RewardCelebrationPayload) => void;
}

export type SummonCircleV2Props = ManorModalBaseProps;

const SUMMON_MAX_LEVEL = 12;
const RESUMMON_COST_PEARLS = 1500;
const CONTRACT_SPRITE_LEVEL = 10;

const SUMMON_POOL: readonly string[] = ALL_SPECIES.filter(
  (sp) => !sp.isMega && !sp.isLegendary,
).map((sp) => sp.id);

const SummonStripRow: React.FC<{
  label: string;
  indented?: boolean;
  children: React.ReactNode;
}> = ({ label, indented = false, children }) => (
  <div className={`v2-mn-strip-row${indented ? ' v2-mn-strip-row--indent' : ''}`}>
    <div className="v2-mn-strip-blade">
      <img
        src={assetUrl('./assets/v2/postbattle/sunny_strip_cap.png')}
        alt=""
        className="v2-mn-strip-cap"
        aria-hidden="true"
      />
      <span className="v2-mn-strip-label">{label}</span>
    </div>
    <div className="v2-mn-strip-tail">
      <img
        src={assetUrl('./assets/v2/postbattle/sunny_strip_mid.png')}
        alt=""
        className="v2-mn-strip-mid"
        aria-hidden="true"
      />
      <img
        src={assetUrl('./assets/v2/postbattle/sunny_strip_end.png')}
        alt=""
        className="v2-mn-strip-end"
        aria-hidden="true"
      />
      <div className="v2-mn-strip-val">{children}</div>
    </div>
  </div>
);

const MagicOctagramSvg: React.FC = () => (
  <svg
    viewBox="0 0 200 200"
    className="v2-mn-octagram-svg"
    aria-hidden="true"
  >
    <defs>
      <radialGradient id="v2MnOctCore" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#FFFDF2" stopOpacity="0.95" />
        <stop offset="55%" stopColor="#FDE047" stopOpacity="0.45" />
        <stop offset="100%" stopColor="#F59E0B" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="v2MnOctStroke" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#FFF7B2" />
        <stop offset="50%" stopColor="#FFB800" />
        <stop offset="100%" stopColor="#D97706" />
      </linearGradient>
    </defs>
    <circle cx="100" cy="100" r="92" fill="url(#v2MnOctCore)" />
    <circle cx="100" cy="100" r="88" fill="none" stroke="url(#v2MnOctStroke)" strokeWidth="3.2" />
    <circle cx="100" cy="100" r="76" fill="none" stroke="#FFF3B0" strokeWidth="1.6" strokeDasharray="5 5" />
    <polygon
      points="100,14 161,39 186,100 161,161 100,186 39,161 14,100 39,39"
      fill="none"
      stroke="url(#v2MnOctStroke)"
      strokeWidth="2.8"
      strokeLinejoin="round"
    />
    <polygon
      points="100,20 176,100 100,180 24,100"
      fill="none"
      stroke="#FFE066"
      strokeWidth="2.4"
      strokeLinejoin="round"
    />
    <polygon
      points="44,44 156,44 156,156 44,156"
      fill="none"
      stroke="#FFE066"
      strokeWidth="2.4"
      strokeLinejoin="round"
    />
    <circle cx="100" cy="100" r="46" fill="none" stroke="#F59E0B" strokeWidth="2.2" />
    <circle cx="100" cy="100" r="34" fill="rgba(255, 250, 224, 0.52)" stroke="#FFF7B2" strokeWidth="1.8" />
    {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => {
      const rad = (deg * Math.PI) / 180;
      const cx = 100 + Math.cos(rad) * 82;
      const cy = 100 + Math.sin(rad) * 82;
      return (
        <circle
          key={deg}
          cx={cx.toFixed(1)}
          cy={cy.toFixed(1)}
          r={deg % 90 === 0 ? 5.2 : 3.4}
          fill={deg % 90 === 0 ? '#FFFDF0' : '#FFE066'}
          stroke="#B45309"
          strokeWidth="1.4"
        />
      );
    })}
  </svg>
);

const SummonCrownRow: React.FC<{ quality: 1 | 2 | 3 | 4 | 5; isShiny: boolean }> = ({
  quality,
  isShiny,
}) => {
  const effectiveGrade = isShiny ? 5 : quality;
  return (
    <div className="v2-mn-crown-row" aria-label={`${effectiveGrade}品皇冠`}>
      {Array.from({ length: 5 }).map((_, i) => {
        const lit = i < effectiveGrade;
        const isRainbowFifth = effectiveGrade >= 5 && i === 4;
        const gradId = `v2MnRainbowCrown_${i}`;
        return (
          <svg
            key={i}
            width="28"
            height="28"
            viewBox="0 0 28 28"
            className={`v2-mn-crown-svg${isRainbowFifth ? ' v2-mn-crown-svg--rainbow' : ''}`}
            aria-hidden="true"
          >
            {isRainbowFifth && (
              <defs>
                <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#FF4D6D" />
                  <stop offset="28%" stopColor="#FFD93D" />
                  <stop offset="56%" stopColor="#4ADE80" />
                  <stop offset="80%" stopColor="#38BDF8" />
                  <stop offset="100%" stopColor="#C084FC" />
                </linearGradient>
              </defs>
            )}
            {isRainbowFifth && (
              <g stroke="#FBBF24" strokeWidth="1.5" strokeLinecap="round" opacity="0.88">
                <line x1="14" y1="1.5" x2="14" y2="4.5" />
                <line x1="3" y1="6" x2="5.5" y2="8" />
                <line x1="25" y1="6" x2="22.5" y2="8" />
              </g>
            )}
            <path
              d="M3.5 21.5 L5.2 9.2 L10.6 14 L14 6.4 L17.4 14 L22.8 9.2 L24.5 21.5 Z"
              fill={
                isRainbowFifth
                  ? `url(#${gradId})`
                  : lit
                    ? '#FFD54F'
                    : '#E8DAC0'
              }
              stroke={isRainbowFifth ? '#581C87' : lit ? '#7C3A06' : '#B99B6B'}
              strokeWidth="1.9"
              strokeLinejoin="round"
            />
            <rect
              x="4.5"
              y="19.5"
              width="19"
              height="3.2"
              rx="1.2"
              fill={isRainbowFifth ? '#FFF5B8' : lit ? '#F59E0B' : '#D9C6A0'}
              stroke={isRainbowFifth ? '#581C87' : lit ? '#7C3A06' : '#B99B6B'}
              strokeWidth="1.3"
            />
            {lit && (
              <circle
                cx="14"
                cy="15.2"
                r="2.1"
                fill={isRainbowFifth ? '#FFFFFF' : '#FF5A36'}
              />
            )}
          </svg>
        );
      })}
    </div>
  );
};

export const SummonCircleV2: React.FC<SummonCircleV2Props> = ({
  save,
  quota,
  authoritativeAction,
  onUpdateSave,
  onClose,
  onToast,
  onRewardCelebration,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const summonBusyRef = useRef(false);

  useEffect(() => {
    try {
      audio.playSfx('pageFlip');
    } catch {
      // ignore
    }
  }, []);

  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-manor-summon-esc', true, onClose, 78);

  const circle = save.v3.summonCircle;
  const summonQuotaAct = getV2QuotaActivity(quota, 'summon_free');
  const summonQuotaUnready = isV2QuotaUnready(quota, 'summon_free');
  const summonQuotaExhausted = isV2QuotaExhausted(quota, 'summon_free');
  const todayKey = quota?.status === 'ready' ? quota.displayDate : getVirtualDayKey(save);
  const expCap = summonCircleExpCap(circle.level);
  const isMaxLevel = circle.level >= SUMMON_MAX_LEVEL;
  const expPct = isMaxLevel ? 100 : Math.min(100, Math.round((circle.exp / Math.max(1, expCap)) * 100));

  const freeAvailable = summonQuotaAct
    ? !summonQuotaExhausted
    : circle.lastSummonDay !== todayKey;
  const activeOffer =
    circle.todayOffer && !circle.todayOffer.claimed && !circle.todayOffer.abandoned
      ? circle.todayOffer
      : null;

  const shinyChance = Math.min(0.28, 0.04 + (Math.max(1, circle.level) - 1) * 0.03);
  const q4Chance = Math.min(0.42, 0.16 + (Math.max(1, circle.level) - 1) * 0.04);

  const offerSpecies = useMemo(
    () => (activeOffer ? getSpecies(activeOffer.speciesId) : null),
    [activeOffer],
  );

  const handleSummon = async () => {
    if (activeOffer || summonBusyRef.current) return;
    if (freeAvailable && summonQuotaUnready) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      onToast(getV2QuotaBlockingMessage(quota));
      return;
    }
    if (!freeAvailable && save.pearls < RESUMMON_COST_PEARLS) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      onToast(`珍珠不足！再次启动召唤阵需要 ${RESUMMON_COST_PEARLS.toLocaleString()} 珍珠。`);
      return;
    }

    if (authoritativeAction?.enabled) {
      summonBusyRef.current = true;
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionGachaSummonRoll({
            slotIndex,
            expectedVersion,
            action: 'roll',
            tier: freeAvailable ? 'free' : 'pearl',
          }),
        );
        if (!res || !res.result.offer) return;
        const rolledOffer = res.result.offer;
        const nextName = res.result.speciesName ?? getSpecies(rolledOffer.speciesId).name;
        try {
          audio.playSfx(rolledOffer.isShiny ? 'rouletteWin' : 'questUnlock');
        } catch {
          // ignore
        }
        if (rolledOffer.isShiny) {
          onToast(`光芒大盛！召唤阵唤出了五品彩冠异色【${nextName}】！`);
        } else {
          onToast(`法阵亮起！新伙伴【${nextName}】降临召唤阵！`);
        }
      } finally {
        summonBusyRef.current = false;
      }
      return;
    }

    const rolled = rollDailySummonOffer(circle.level, SUMMON_POOL);
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      if (!freeAvailable) {
        next.pearls = Math.max(0, next.pearls - RESUMMON_COST_PEARLS);
      }
      next.v3.summonCircle = {
        ...next.v3.summonCircle,
        lastSummonDay: todayKey,
        todayOffer: rolled,
      };
      return recordDailyTask(next, 'act_summon').save;
    });

    try {
      audio.playSfx(rolled.isShiny ? 'rouletteWin' : 'questUnlock');
    } catch {
      // ignore
    }

    if (rolled.isShiny) {
      const sp = getSpecies(rolled.speciesId);
      onToast(`光芒大盛！召唤阵唤出了五品彩冠异色【${sp.name}】！`);
    }
  };

  const handleExpand = async () => {
    if (summonBusyRef.current) return;
    if (isMaxLevel) {
      onToast(`召唤阵已达满级 Lv.${SUMMON_MAX_LEVEL}！`);
      return;
    }
    if (save.pearls < SUMMON_EXPAND_COST_PEARLS) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      onToast(`珍珠不足！扩建法阵需要 ${SUMMON_EXPAND_COST_PEARLS} 珍珠。`);
      return;
    }

    if (authoritativeAction?.enabled) {
      summonBusyRef.current = true;
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionGachaSummonRoll({
            slotIndex,
            expectedVersion,
            action: 'expand',
          }),
        );
        if (!res) return;
        const r = res.result;
        try {
          audio.playSfx(r.leveledUp ? 'levelUp' : 'buff');
        } catch {
          // ignore
        }
        onToast(
          r.leveledUp
            ? `扩建成功！召唤阵升至 Lv.${r.level}，五品彩冠异色概率提升！`
            : `扩建成功！法阵经验 +${SUMMON_EXPAND_EXP_GAIN}（${r.exp}/${r.cap}）。`,
        );
      } finally {
        summonBusyRef.current = false;
      }
      return;
    }

    const preview = addSummonCircleExp(circle, SUMMON_EXPAND_EXP_GAIN, SUMMON_MAX_LEVEL);
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      next.pearls = Math.max(0, next.pearls - SUMMON_EXPAND_COST_PEARLS);
      const res = addSummonCircleExp(
        next.v3.summonCircle,
        SUMMON_EXPAND_EXP_GAIN,
        SUMMON_MAX_LEVEL,
      );
      next.v3.summonCircle = res.state;
      return next;
    });

    try {
      audio.playSfx(preview.leveledUp ? 'levelUp' : 'buff');
    } catch {
      // ignore
    }
    onToast(
      preview.leveledUp
        ? `扩建成功！召唤阵升至 Lv.${preview.state.level}，五品彩冠异色概率提升！`
        : `扩建成功！法阵经验 +${SUMMON_EXPAND_EXP_GAIN}（${preview.state.exp}/${preview.cap}）。`,
    );
  };

  const handleContract = async () => {
    if (!activeOffer || !offerSpecies || summonBusyRef.current) return;
    if (authoritativeAction?.enabled) {
      summonBusyRef.current = true;
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionGachaSummonCatch({
            slotIndex,
            expectedVersion,
            action: 'contract',
            ballId: 'free_heart',
          }),
        );
        if (!res) return;
        const r = res.result;
        if (r.caught && r.sprite) {
          const destLabel = r.destination === 'party' ? '已加入随身背包' : '队伍已满，已送入精灵仓库';
          try {
            audio.playSfx('catchSuccess');
          } catch {
            // ignore
          }
          if (onRewardCelebration) {
            onRewardCelebration({
              heading: r.isShiny ? '五品异色契约达成！' : '精灵契约达成！',
              subtitle: `【${r.speciesName}】回应了召唤阵的呼唤，${destLabel}！`,
              items: [
                {
                  kind: 'sprite',
                  label: r.isShiny ? `异色 ${r.speciesName}` : r.speciesName,
                  amountText: `Lv.${r.sprite.level} · ${r.sprite.crownGrade}品`,
                  iconPath: getSpriteAssetPath(r.sprite.speciesId, r.isShiny),
                  shinyFilter: getSpriteShinyFilter(r.sprite.speciesId, r.isShiny, false),
                },
              ],
            });
          } else {
            onToast(`契约成功！获得了 Lv.${r.sprite.level} ${r.speciesName}（${destLabel}）！`);
          }
        } else {
          onToast(`【${r.speciesName}】挣脱光环溜走啦，下次再来试试吧！`);
        }
      } finally {
        summonBusyRef.current = false;
      }
      return;
    }

    const isShinyOffer = activeOffer.isShiny || activeOffer.quality >= 5;
    const newborn = createSpriteInstance(activeOffer.speciesId, CONTRACT_SPRITE_LEVEL, {
      gender: activeOffer.gender === 'male' ? 'M' : 'F',
      nature: activeOffer.natureId || '平常',
      crownTarget: activeOffer.quality,
      isShiny: isShinyOffer,
      caughtMap: '精灵庄园 · 召唤阵',
      caughtDate: todayKey,
    });

    const dest: 'party' | 'storage' = save.party.length < MAX_PARTY_SIZE ? 'party' : 'storage';
    onUpdateSave((prev) => {
      const added = addV2SpriteToSave(prev, newborn);
      const next = added.nextSave;
      next.v3.summonCircle = {
        ...next.v3.summonCircle,
        lastSummonDay: todayKey,
        todayOffer: { ...activeOffer, claimed: true },
        totalContracted: next.v3.summonCircle.totalContracted + 1,
      };
      return recordDailyTask(next, 'act_summon').save;
    });

    try {
      audio.playSfx('catchSuccess');
    } catch {
      // ignore
    }

    const destLabel = dest === 'party' ? '已加入随身背包' : '队伍已满，已送入精灵仓库';
    if (onRewardCelebration) {
      onRewardCelebration({
        heading: isShinyOffer ? '五品异色契约达成！' : '精灵契约达成！',
        subtitle: `【${offerSpecies.name}】回应了召唤阵的呼唤，${destLabel}！`,
        items: [
          {
            kind: 'sprite',
            label: isShinyOffer ? `异色 ${offerSpecies.name}` : offerSpecies.name,
            amountText: `Lv.${CONTRACT_SPRITE_LEVEL} · ${newborn.crownGrade}品`,
            iconPath: getSpriteAssetPath(offerSpecies.id, isShinyOffer),
            shinyFilter: getSpriteShinyFilter(offerSpecies.id, isShinyOffer, false),
          },
        ],
      });
    } else {
      onToast(`契约成功！获得了 Lv.${CONTRACT_SPRITE_LEVEL} ${offerSpecies.name}（${destLabel}）！`);
    }
  };

  const handleAbandon = async () => {
    if (!activeOffer || !offerSpecies || summonBusyRef.current) return;
    if (authoritativeAction?.enabled) {
      summonBusyRef.current = true;
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionGachaSummonCatch({
            slotIndex,
            expectedVersion,
            action: 'abandon',
          }),
        );
        if (!res) return;
        const r = res.result;
        try {
          audio.playSfx(r.circleLeveledUp ? 'levelUp' : 'coin');
        } catch {
          // ignore
        }
        onToast(
          r.circleLeveledUp
            ? `目送【${r.speciesName}】离开，法阵经验 +${r.expGained ?? SUMMON_ABANDON_EXP_GAIN}，升至 Lv.${r.circleLevel ?? circle.level}！`
            : `目送【${r.speciesName}】离开，召唤阵经验 +${r.expGained ?? SUMMON_ABANDON_EXP_GAIN}！`,
        );
      } finally {
        summonBusyRef.current = false;
      }
      return;
    }

    const preview = addSummonCircleExp(circle, SUMMON_ABANDON_EXP_GAIN, SUMMON_MAX_LEVEL);
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const res = addSummonCircleExp(
        next.v3.summonCircle,
        SUMMON_ABANDON_EXP_GAIN,
        SUMMON_MAX_LEVEL,
      );
      next.v3.summonCircle = {
        ...res.state,
        lastSummonDay: todayKey,
        todayOffer: null,
      };
      return recordDailyTask(next, 'act_summon').save;
    });

    try {
      audio.playSfx(preview.leveledUp ? 'levelUp' : 'coin');
    } catch {
      // ignore
    }
    onToast(
      preview.leveledUp
        ? `目送【${offerSpecies.name}】离开，法阵经验 +${SUMMON_ABANDON_EXP_GAIN}，升至 Lv.${preview.state.level}！`
        : `目送【${offerSpecies.name}】离开，召唤阵经验 +${SUMMON_ABANDON_EXP_GAIN}！`,
    );
  };

  const offerSpritePath =
    activeOffer && offerSpecies
      ? getSpriteAssetPath(offerSpecies.id, activeOffer.isShiny || activeOffer.quality >= 5)
      : '';
  const offerIsShiny = Boolean(activeOffer && (activeOffer.isShiny || activeOffer.quality >= 5));

  return (
    <div
      ref={rootRef}
      className="v2-mn-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="精灵召唤阵"
      data-v2-screen="summon_circle"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-mn-shell v2-mn-shell--summon">
        {/* Top Sculpted Ribbon */}
        <div className="v2-mn-ribbon" aria-hidden="true">
          <img
            src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
            alt=""
            className="v2-mn-ribbon-img"
          />
          <h2 className="v2-mn-ribbon-title">精灵召唤阵</h2>
        </div>

        {/* Circular Painted Close Medallion */}
        <button
          type="button"
          className="v2-mn-close-btn"
          aria-label="关闭精灵召唤阵"
          data-v2-autofocus="true"
          onClick={() => {
            try {
              audio.playSfx('click');
            } catch {
              // ignore
            }
            onClose();
          }}
        >
          <img
            src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
            alt=""
            className="v2-mn-close-img"
          />
        </button>

        {/* Sunlit 9-Slice Main Board */}
        <div className="v2-mn-board" style={getSunnyTile9SliceStyle(24, 18)}>
          {/* Top Bar: Level + Golden EXP Bar + Contracted Count + Pearls */}
          <div className="v2-mn-topbar">
            <div className="v2-mn-top-left">
              <span className="v2-mn-gold-chip">
                召唤阵 <strong>Lv.{circle.level}</strong>
              </span>
              <div className="v2-mn-exp-group">
                <div className="v2-mn-exp-bar-wrap">
                  <div className="v2-mn-exp-meta">
                    <span>法阵经验</span>
                    <span>{isMaxLevel ? '已满级' : `${circle.exp} / ${expCap}`}</span>
                  </div>
                  <div className="v2-mn-bar-track">
                    <div
                      className="v2-mn-bar-fill v2-mn-bar-fill--gold"
                      style={{ width: `${expPct}%` }}
                    />
                  </div>
                </div>
              </div>
              <span className="v2-mn-status-chip">
                已契约 <strong>{circle.totalContracted}</strong> 只
              </span>
            </div>

            <div className="v2-mn-top-right">
              <span className="v2-mn-curr-chip">
                <img
                  src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')}
                  alt=""
                  className="v2-mn-curr-ic"
                />
                <strong>{save.pearls.toLocaleString()}</strong>
              </span>
            </div>
          </div>

          {/* State A: Magic Scroll (No Active Pending Offer) */}
          {!activeOffer || !offerSpecies ? (
            <div className="v2-mn-scroll-stage" style={getSunnyTile9SliceStyle(14, 10)}>
              <div className="v2-mn-scroll-parchment">
                <div className="v2-mn-octagram-box">
                  <div className="v2-mn-octagram-aura" aria-hidden="true" />
                  <img
                    src={assetUrl('./assets/v2/ceremony/pact_seal_ring.png')}
                    alt=""
                    className="v2-mn-octagram-ring-img"
                    aria-hidden="true"
                  />
                  <MagicOctagramSvg />
                  <img
                    src={assetUrl('./assets/v2/overworld/spot_summon.png')}
                    alt=""
                    className="v2-mn-octagram-core v2-mn-breathe"
                    aria-hidden="true"
                  />
                </div>

                <div className="v2-mn-scroll-copy">
                  <h3 className="v2-mn-scroll-heading">八芒星召唤卷轴 · 蓄势待发</h3>
                  <p className="v2-mn-scroll-desc">
                    每天可免费开启一次召唤阵，在缔结契约前就能直接看到精灵的品阶皇冠与异色闪光！若暂不契约，放弃还能为法阵注入经验。
                  </p>
                  <div className="v2-mn-odds-row">
                    <span className="v2-mn-odds-pill v2-mn-odds-pill--rainbow">
                      当前等级 5 品彩冠异色概率 {Math.round(shinyChance * 100)}%
                    </span>
                    <span className="v2-mn-odds-pill">
                      4 品高潜质概率 {Math.round(q4Chance * 100)}%
                    </span>
                  </div>
                </div>
              </div>

              <div className="v2-mn-scroll-actions">
                <div className="v2-mn-action-col">
                  <ActionPlateButton
                    tone="gold"
                    size={freeAvailable ? 'md' : 'sm'}
                    label={
                      freeAvailable
                        ? '今日免费召唤'
                        : `珍珠再召唤 (${RESUMMON_COST_PEARLS.toLocaleString()})`
                    }
                    className="v2-mn-cta-wide"
                    dataAttrs={{ 'data-v2-mn-summon': 'true' }}
                    onClick={handleSummon}
                  />
                  <span className="v2-mn-action-hint">
                    {freeAvailable
                      ? '今日免费机会可用 · 契约后自动 Lv.10'
                      : `今日免费已用 · 消耗 ${RESUMMON_COST_PEARLS.toLocaleString()} 珍珠继续召唤`}
                  </span>
                </div>

                <div className="v2-mn-action-col">
                  <ActionPlateButton
                    tone="sapphire"
                    size="sm"
                    label={
                      isMaxLevel
                        ? '法阵已达满级'
                        : `扩建法阵 (${SUMMON_EXPAND_COST_PEARLS}珍珠)`
                    }
                    disabled={isMaxLevel}
                    className="v2-mn-cta-wide"
                    dataAttrs={{ 'data-v2-mn-expand': 'true' }}
                    onClick={handleExpand}
                  />
                  <span className="v2-mn-action-hint">
                    {isMaxLevel
                      ? '已解锁最高稀有度与彩冠概率'
                      : `消耗 ${SUMMON_EXPAND_COST_PEARLS} 珍珠 · 法阵经验 +${SUMMON_EXPAND_EXP_GAIN}`}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            /* State B: Active Summon Offer (1:1 to 2013 summon_circle_5p_2538510885_1.jpg) */
            <div className="v2-mn-offer-grid">
              {/* Left Column: 6 Staggered Golden Strips + Bio Box */}
              <div className="v2-mn-offer-left">
                <div className="v2-mn-stagger-list">
                  <SummonStripRow label="百科编号">
                    <span>{String(offerSpecies.dexId).padStart(3, '0')}</span>
                    <span className="v2-mn-tier-tag">{offerSpecies.starTier.label}</span>
                  </SummonStripRow>

                  <SummonStripRow label="精灵名字" indented>
                    <span>{offerSpecies.name}</span>
                    {offerIsShiny && <span className="v2-mn-shiny-mini">✦ 异色稀宠</span>}
                  </SummonStripRow>

                  <SummonStripRow label="属性">
                    {offerSpecies.types.map((el) => (
                      <ElementOrbBadge key={el} element={el} size={24} />
                    ))}
                    <span>{offerSpecies.types.join(' / ')}系</span>
                  </SummonStripRow>

                  <SummonStripRow label="体型" indented>
                    <span>
                      {offerSpecies.weightKg}kg / {offerSpecies.heightM}m
                    </span>
                  </SummonStripRow>

                  <SummonStripRow label="性别">
                    <span
                      className={
                        activeOffer.gender === 'male' ? 'v2-mn-gender-m' : 'v2-mn-gender-f'
                      }
                    >
                      {activeOffer.gender === 'male' ? '♂ 雄性' : '♀ 雌性'}
                    </span>
                  </SummonStripRow>

                  <SummonStripRow label="性格" indented>
                    <span>{activeOffer.natureId || '平常'}</span>
                  </SummonStripRow>
                </div>

                <div className="v2-mn-bio-card" style={getSunnyTile9SliceStyle(10, 7)}>
                  <div className="v2-mn-bio-badge" aria-hidden="true">
                    <span>简</span>
                    <span>介</span>
                  </div>
                  <p className="v2-mn-bio-text">{offerSpecies.bio}</p>
                </div>
              </div>

              {/* Right Column: Huge Breathing Sprite + Octagram Halo + 5 Crowns + Twin CTAs */}
              <div className="v2-mn-offer-right" style={getSunnyTile9SliceStyle(14, 10)}>
                <div
                  className={`v2-mn-quality-banner${offerIsShiny ? ' v2-mn-quality-banner--rainbow' : ''}`}
                >
                  {offerIsShiny
                    ? '✦ 五品彩冠 · 异色稀宠降临！✦'
                    : `${activeOffer.quality} 品皇冠潜质 · Lv.${CONTRACT_SPRITE_LEVEL} 契约`}
                </div>

                <div className="v2-mn-pet-stage">
                  <div
                    className={`v2-mn-pet-aura${offerIsShiny ? ' v2-mn-pet-aura--shiny' : ''}`}
                    aria-hidden="true"
                  />
                  <img
                    src={assetUrl('./assets/v2/ceremony/pact_seal_ring.png')}
                    alt=""
                    className="v2-mn-pet-back-ring"
                    aria-hidden="true"
                  />
                  <img
                    src={assetUrl('./assets/v2/postbattle/mega_rune_circle.png')}
                    alt=""
                    className="v2-mn-pet-floor-rune"
                    aria-hidden="true"
                  />
                  {offerIsShiny && (
                    <img
                      src={assetUrl('./assets/v2/story/emote_sparkle.png')}
                      alt=""
                      className="v2-mn-pet-sparkle"
                      aria-hidden="true"
                    />
                  )}
                  <div className="v2-mn-pet-sprite-wrap v2-mn-breathe">
                    <OpticalSprite
                      canonicalPath={offerSpritePath}
                      alt={offerSpecies.name}
                      targetHeight={156}
                      maxCanvasHeight={184}
                      speciesId={offerSpecies.id}
                      isShiny={offerIsShiny}
                    />
                  </div>
                </div>

                {/* 5 Crowns Row (Rainbow 5th Crown Visible BEFORE Choosing!) */}
                <SummonCrownRow quality={activeOffer.quality} isShiny={offerIsShiny} />

                {/* Twin Action Plates */}
                <div className="v2-mn-offer-cta-row">
                  <ActionPlateButton
                    tone="gold"
                    size="sm"
                    label="契约收服"
                    className="v2-mn-cta-pair"
                    dataAttrs={{ 'data-v2-mn-contract': 'true' }}
                    onClick={handleContract}
                  />
                  <ActionPlateButton
                    tone="sapphire"
                    size="sm"
                    label={`放弃 (+${SUMMON_ABANDON_EXP_GAIN}经验)`}
                    className="v2-mn-cta-pair"
                    dataAttrs={{ 'data-v2-mn-abandon': 'true' }}
                    onClick={handleAbandon}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default SummonCircleV2;
