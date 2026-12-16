/**
 * Clean-Room V2 2014 Manor Orchard Farm (`ManorFarmV2`) & Manor Kitchen (`ManorCookV2`).
 *
 * Strictly adheres to `docs/v2-art-bible.md` and `49_home_farm_ui.jpg`:
 *  - `ManorFarmV2` (`果园种植田`): 6 real `save.v3.farmPlots` sunny garden beds with
 *    live 1-second wall-clock countdown, 4 canonical crops (`berry_exp`, `pearl_melon`,
 *    `iv_peach`, `shiny_herb`), sprout / growing / glowing-ripe visual stages,
 *    50-pearl `-30秒` watering acceleration, single-click harvest & `一键收获`.
 *  - `ManorCookV2` (`庄园厨房`): Cozy 2×2 sunlit recipe showcase backed by verified
 *    `ITEMS` (`potion_high`, `donut_mid`, `ev_fruit`, `dish_levelup`), crackling
 *    campfire hearth preview, and one giant golden `生火烹饪` action plate.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { FarmPlotState } from '../../data/types.ts';
import {
  FARM_CROP_DAILY_CAPS,
  FARM_DAILY_HARVEST_CAP,
  VIP4_FARM_PEARL_MULT,
  WAVE2_FARM_ECONOMICS,
  WAVE2_KITCHEN_RECIPES,
  type Wave2KitchenRecipeDef,
} from '../../data/economyConfig.ts';
import { ITEMS } from '../../data/world.ts';
import {
  batchClaimServerTimers,
  claimServerTimer,
  fetchServerTimers,
  startServerTimer,
} from '../../engine/api.ts';
import { audio } from '../../engine/audio.ts';
import { getVirtualDayKey, recordDailyTask } from '../../engine/save.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import type { RewardGrantItem } from '../overworld/RewardCelebrationV2.tsx';
import {
  ActionPlateButton,
  getSunnyTile9SliceStyle,
} from '../postbattle/OpticalSprite.tsx';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import { cloneV2Save } from '../runtime/v2SaveKernel.ts';
import type { ManorModalBaseProps } from './SummonCircleV2.tsx';
import './ManorV2.css';

export type ManorFarmV2Props = ManorModalBaseProps;
export type ManorCookV2Props = ManorModalBaseProps;

/* ==================== Shared Helpers ==================== */

type CropId = NonNullable<FarmPlotState['cropId']>;

interface FarmCropDef {
  id: CropId;
  name: string;
  growSeconds: number;
  seedCost: number;
  iconPath: string;
  yieldLabel: string;
  rewardPearls?: number;
  rewardItemId?: string;
  rewardItemCount?: number;
  ripeColor: string;
}

const FARM_CROPS: readonly FarmCropDef[] = [
  {
    id: 'berry_exp',
    name: '经验莓',
    growSeconds: 15,
    seedCost: WAVE2_FARM_ECONOMICS.berry_exp.seedCost,
    iconPath: './assets/items/donut_mid.png',
    yieldLabel: '中甜甜圈 ×2',
    rewardItemId: WAVE2_FARM_ECONOMICS.berry_exp.rewardItemId,
    rewardItemCount: WAVE2_FARM_ECONOMICS.berry_exp.rewardItemCount,
    ripeColor: '#F472B6',
  },
  {
    id: 'pearl_melon',
    name: '珍珠瓜',
    growSeconds: 20,
    seedCost: WAVE2_FARM_ECONOMICS.pearl_melon.seedCost,
    iconPath: './assets/v2/overworld/icon_pearl_reward.png',
    yieldLabel: `${WAVE2_FARM_ECONOMICS.pearl_melon.rewardPearls} 珍珠`,
    rewardPearls: WAVE2_FARM_ECONOMICS.pearl_melon.rewardPearls,
    ripeColor: '#FBBF24',
  },
  {
    id: 'iv_peach',
    name: '天赋桃',
    growSeconds: 30,
    seedCost: WAVE2_FARM_ECONOMICS.iv_peach.seedCost,
    iconPath: './assets/items/iv_stone.png',
    yieldLabel: '个体修炼石 ×1',
    rewardItemId: WAVE2_FARM_ECONOMICS.iv_peach.rewardItemId,
    rewardItemCount: WAVE2_FARM_ECONOMICS.iv_peach.rewardItemCount,
    ripeColor: '#38BDF8',
  },
  {
    id: 'shiny_herb',
    name: '闪光草',
    growSeconds: 40,
    seedCost: WAVE2_FARM_ECONOMICS.shiny_herb.seedCost,
    iconPath: './assets/items/ev_fruit.png',
    yieldLabel: '努力果 ×1 + 150珠',
    rewardItemId: WAVE2_FARM_ECONOMICS.shiny_herb.rewardItemId,
    rewardItemCount: WAVE2_FARM_ECONOMICS.shiny_herb.rewardItemCount,
    rewardPearls: WAVE2_FARM_ECONOMICS.shiny_herb.rewardPearls,
    ripeColor: '#4ADE80',
  },
];

function readDailyFlagCount(
  flags: Record<string, string | boolean | number>,
  dayFlagKey: string,
  countKey: string,
  todayKey: string,
): number {
  if (flags[dayFlagKey] !== todayKey) return 0;
  const raw = flags[countKey];
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0;
}

const FARM_CROP_BY_ID: Record<CropId, FarmCropDef> = {
  berry_exp: FARM_CROPS[0]!,
  pearl_melon: FARM_CROPS[1]!,
  iv_peach: FARM_CROPS[2]!,
  shiny_herb: FARM_CROPS[3]!,
};

const WATER_COST_PEARLS = 50;
const WATER_REDUCE_MS = 10_000;
const FARM_PLOT_COUNT = 6;

function normalizeFarmPlots(plots: readonly FarmPlotState[] | undefined): FarmPlotState[] {
  const result: FarmPlotState[] = [];
  for (let i = 0; i < FARM_PLOT_COUNT; i += 1) {
    const existing = plots?.find((p) => p.plotId === i) ?? plots?.[i];
    if (existing) {
      result.push({
        plotId: i,
        cropId: existing.cropId ?? null,
        plantedAt: existing.plantedAt ?? 0,
        readyAt: existing.readyAt ?? 0,
      });
    } else {
      result.push({ plotId: i, cropId: null, plantedAt: 0, readyAt: 0 });
    }
  }
  return result;
}

function formatCountdown(sec: number): string {
  const clamped = Math.max(0, Math.ceil(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return m > 0 ? `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${s}秒`;
}

const MnPillButton: React.FC<{
  label: string;
  disabled?: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
}> = ({ label, disabled = false, onClick }) => (
  <button
    type="button"
    disabled={disabled}
    className="v2-mn-pill"
    onClick={onClick}
  >
    <span className="v2-mn-pill-art" aria-hidden="true">
      <img
        src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
        alt=""
        className="v2-mn-pill-cap"
      />
      <img
        src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
        alt=""
        className="v2-mn-pill-mid"
      />
      <img
        src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
        alt=""
        className="v2-mn-pill-cap"
      />
    </span>
    <span className="v2-mn-pill-txt">{label}</span>
  </button>
);

const SoilStarsSvg: React.FC<{ count?: number }> = ({ count = 5 }) => (
  <span className="v2-mn-soil-stars" aria-label={`土地品质 ${count} 星`}>
    {Array.from({ length: 5 }).map((_, i) => (
      <svg key={i} width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
        <polygon
          points="10,1.6 12.6,6.8 18.4,7.6 14.2,11.6 15.2,17.4 10,14.6 4.8,17.4 5.8,11.6 1.6,7.6 7.4,6.8"
          fill={i < count ? '#FBBF24' : '#E5D3A8'}
          stroke={i < count ? '#7C3A06' : '#A68855'}
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
      </svg>
    ))}
  </span>
);

const GardenPlotMoundSvg: React.FC<{
  stage: 'empty' | 'sprout' | 'growing' | 'ripe';
  ripeColor?: string;
}> = ({ stage, ripeColor = '#FBBF24' }) => (
  <svg viewBox="0 0 156 68" className="v2-mn-plot-mound" aria-hidden="true">
    {/* Warm diamond sunlit garden bed (tribute to 49_home_farm_ui.jpg) */}
    <polygon
      points="78,16 148,40 78,64 8,40"
      fill="#C9973E"
      stroke="#5C3210"
      strokeWidth="2.4"
      strokeLinejoin="round"
    />
    <polygon
      points="78,20 138,40 78,59 18,40"
      fill="#DFAF52"
    />
    {/* Rich dark soil pit */}
    <ellipse
      cx="78"
      cy="39"
      rx="38"
      ry="13"
      fill="#5C3210"
      stroke="#3E1F0D"
      strokeWidth="2"
    />
    <ellipse cx="78" cy="38" rx="31" ry="9.5" fill="#784218" />

    {stage === 'empty' && (
      <g opacity="0.72">
        <line x1="78" y1="32" x2="78" y2="44" stroke="#FDE68A" strokeWidth="2.4" strokeLinecap="round" />
        <line x1="72" y1="38" x2="84" y2="38" stroke="#FDE68A" strokeWidth="2.4" strokeLinecap="round" />
      </g>
    )}

    {stage === 'sprout' && (
      <g>
        <path d="M78 39 Q78 24 78 19" stroke="#15803D" strokeWidth="3" strokeLinecap="round" fill="none" />
        <path d="M78 25 Q66 15 62 24 Q70 30 78 26 Z" fill="#4ADE80" stroke="#14532D" strokeWidth="1.8" />
        <path d="M78 24 Q90 14 94 23 Q86 29 78 25 Z" fill="#22C55E" stroke="#14532D" strokeWidth="1.8" />
      </g>
    )}

    {stage === 'growing' && (
      <g>
        <path d="M78 40 L78 20" stroke="#78350F" strokeWidth="4.2" strokeLinecap="round" />
        <circle cx="67" cy="21" r="11" fill="#22C55E" stroke="#14532D" strokeWidth="2" />
        <circle cx="89" cy="21" r="11" fill="#16A34A" stroke="#14532D" strokeWidth="2" />
        <circle cx="78" cy="14" r="12.5" fill="#4ADE80" stroke="#14532D" strokeWidth="2" />
        <circle cx="74" cy="11" r="3" fill="#BBF7D0" />
      </g>
    )}

    {stage === 'ripe' && (
      <g>
        <ellipse cx="78" cy="36" rx="44" ry="16" fill={ripeColor} opacity="0.28" />
        <path d="M78 40 L78 22" stroke="#78350F" strokeWidth="4.2" strokeLinecap="round" />
        <circle cx="64" cy="24" r="10.5" fill="#22C55E" stroke="#14532D" strokeWidth="2" />
        <circle cx="92" cy="24" r="10.5" fill="#16A34A" stroke="#14532D" strokeWidth="2" />
        <circle cx="78" cy="18" r="12" fill="#4ADE80" stroke="#14532D" strokeWidth="2" />
        <circle cx="65" cy="25" r="3.6" fill={ripeColor} stroke="#3E1F0D" strokeWidth="1.4" />
        <circle cx="90" cy="24" r="3.6" fill={ripeColor} stroke="#3E1F0D" strokeWidth="1.4" />
      </g>
    )}
  </svg>
);

/* ==================== 1. ManorFarmV2 (`果园种植田`) ==================== */

export const ManorFarmV2: React.FC<ManorFarmV2Props> = ({
  save,
  isAuthenticated = false,
  onSwitchTab,
  onUpdateSave,
  onClose,
  onToast,
  onRewardCelebration,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const saveRef = useRef(save);
  saveRef.current = save;
  const farmBusyRef = useRef(false);
  const [selectedCropId, setSelectedCropId] = useState<CropId>('berry_exp');
  const [now, setNow] = useState<number>(() => Date.now());
  const serverOffsetMsRef = useRef<number>(0);

  useEffect(() => {
    try {
      audio.playSfx('pageFlip');
    } catch {
      // ignore
    }
    const timer = window.setInterval(() => {
      setNow(Date.now() + serverOffsetMsRef.current);
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return undefined;
    let cancelled = false;
    void fetchServerTimers(saveRef.current.slotIndex, 'farm_plot')
      .then((res) => {
        if (cancelled) return;
        if (typeof res.serverTime === 'number' && Number.isFinite(res.serverTime)) {
          serverOffsetMsRef.current = res.serverTime - Date.now();
          setNow(res.serverTime);
        }
        const byPlot = new Map<number, { startedAt: number; readyAt: number }>();
        for (const t of res.timers) {
          const m = /^plot_(\d+)$/.exec(t.refKey);
          if (m) byPlot.set(Number(m[1]), { startedAt: t.startedAtMs, readyAt: t.readyAtMs });
        }
        if (byPlot.size === 0) return;
        onUpdateSave((prev) => {
          const next = cloneV2Save(prev);
          const nextPlots = normalizeFarmPlots(next.v3.farmPlots);
          let changed = false;
          for (const [plotId, rec] of byPlot.entries()) {
            const p = nextPlots[plotId];
            if (p && p.cropId && (p.readyAt !== rec.readyAt || p.plantedAt !== rec.startedAt)) {
              nextPlots[plotId] = { ...p, plantedAt: rec.startedAt, readyAt: rec.readyAt };
              changed = true;
            }
          }
          if (!changed) return prev;
          next.v3.farmPlots = nextPlots;
          return next;
        });
      })
      .catch(() => {
        // Keep local wall clock fallback when offline
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, save.slotIndex, onUpdateSave]);

  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-manor-farm-esc', true, onClose, 78);

  const plots = useMemo(() => normalizeFarmPlots(save.v3.farmPlots), [save.v3.farmPlots]);
  const selectedCrop = FARM_CROP_BY_ID[selectedCropId];
  const todayKey = getVirtualDayKey(save);
  const todayHarvests = readDailyFlagCount(save.flags, 'w2FarmDay', 'w2FarmHarvests', todayKey);
  const remainingDailyHarvests = Math.max(0, FARM_DAILY_HARVEST_CAP - todayHarvests);
  const vipFarmMult = (save.v3.honorVip?.level ?? 0) >= 4 ? VIP4_FARM_PEARL_MULT : 1.0;

  const { plantedCount, ripeIds } = useMemo(() => {
    let planted = 0;
    const ripe: number[] = [];
    for (const p of plots) {
      if (p.cropId) {
        planted += 1;
        if (Math.ceil((p.readyAt - now) / 1000) <= 0) {
          ripe.push(p.plotId);
        }
      }
    }
    return { plantedCount: planted, ripeIds: ripe };
  }, [plots, now]);

  const handlePlant = async (plotId: number) => {
    if (farmBusyRef.current) return;
    const crop = selectedCrop;
    if (todayHarvests + plantedCount >= FARM_DAILY_HARVEST_CAP) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      onToast(`今日阳光果园收获额度已达上限（${FARM_DAILY_HARVEST_CAP} 次），明天再来播种吧！`);
      return;
    }
    const perCropCap = FARM_CROP_DAILY_CAPS[crop.id];
    if (perCropCap !== undefined) {
      const harvestedThisCrop = readDailyFlagCount(
        save.flags,
        'w2FarmDay',
        `w2FarmCrop_${crop.id}`,
        todayKey,
      );
      const plantedThisCrop = plots.filter((p) => p.cropId === crop.id).length;
      if (harvestedThisCrop + plantedThisCrop >= perCropCap) {
        try {
          audio.playSfx('errorBuzz');
        } catch {
          // ignore
        }
        onToast(`【${crop.name}】每日限种 ${perCropCap} 株，今日额度已满！`);
        return;
      }
    }
    if (save.pearls < crop.seedCost) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      onToast(`珍珠不足！播种【${crop.name}】需要 ${crop.seedCost} 珍珠。`);
      return;
    }
    let plantedAt = Date.now() + serverOffsetMsRef.current;
    let readyAt = plantedAt + crop.growSeconds * 1000;
    if (isAuthenticated) {
      farmBusyRef.current = true;
      try {
        const res = await startServerTimer({
          slotIndex: save.slotIndex,
          kind: 'farm_plot',
          refKey: `plot_${plotId}`,
          durationMs: crop.growSeconds * 1000,
          meta: { cropId: crop.id },
        });
        if (typeof res.serverTime === 'number' && Number.isFinite(res.serverTime)) {
          serverOffsetMsRef.current = res.serverTime - Date.now();
        }
        plantedAt = res.timer.startedAtMs;
        readyAt = res.timer.readyAtMs;
      } catch {
        onToast('网络有点波动，暂时没能播下种子，请稍后再试！');
        return;
      } finally {
        farmBusyRef.current = false;
      }
    }
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const nextPlots = normalizeFarmPlots(next.v3.farmPlots);
      const target = nextPlots[plotId];
      if (!target || target.cropId) return prev;
      next.pearls = Math.max(0, next.pearls - crop.seedCost);
      nextPlots[plotId] = {
        plotId,
        cropId: crop.id,
        plantedAt,
        readyAt,
      };
      next.v3.farmPlots = nextPlots;
      return recordDailyTask(next, 'act_farm').save;
    });
    setNow(plantedAt);
    try {
      audio.playSfx('buff');
    } catch {
      // ignore
    }
    const actualWaitSec = Math.max(1, Math.round((readyAt - plantedAt) / 1000));
    onToast(`在 ${plotId + 1} 号田播下了【${crop.name}】，${actualWaitSec} 秒后即可收获！`);
  };

  const handleWater = (plotId: number, e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const plot = plots[plotId];
    if (!plot || !plot.cropId) return;
    if (save.pearls < WATER_COST_PEARLS) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      onToast(`珍珠不足！浇水加速需要 ${WATER_COST_PEARLS} 珍珠。`);
      return;
    }
    const currentNow = Date.now();
    const nextReadyAt = Math.max(currentNow, plot.readyAt - WATER_REDUCE_MS);
    const becameRipe = nextReadyAt <= currentNow;
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const nextPlots = normalizeFarmPlots(next.v3.farmPlots);
      const target = nextPlots[plotId];
      if (!target || !target.cropId) return prev;
      next.pearls = Math.max(0, next.pearls - WATER_COST_PEARLS);
      nextPlots[plotId] = {
        ...target,
        readyAt: Math.max(currentNow, target.readyAt - WATER_REDUCE_MS),
      };
      next.v3.farmPlots = nextPlots;
      return next;
    });
    setNow(currentNow);
    try {
      audio.playSfx(becameRipe ? 'badge' : 'heal');
    } catch {
      // ignore
    }
    onToast(
      becameRipe
        ? `${plotId + 1} 号田浇水后立刻成熟啦，点击就能收获！`
        : `给 ${plotId + 1} 号田浇了晴光泉水，生长倒计时减少 ${Math.round(WATER_REDUCE_MS / 1000)} 秒！`,
    );
  };

  const harvestPlotIds = async (targetIds: readonly number[]) => {
    if (targetIds.length === 0 || farmBusyRef.current) return;
    let verifiedIds = [...targetIds];
    if (isAuthenticated) {
      farmBusyRef.current = true;
      try {
        if (targetIds.length === 1) {
          await claimServerTimer({
            slotIndex: save.slotIndex,
            kind: 'farm_plot',
            refKey: `plot_${targetIds[0]}`,
          });
        } else {
          const res = await batchClaimServerTimers({
            slotIndex: save.slotIndex,
            items: targetIds.map((id) => ({ kind: 'farm_plot' as const, refKey: `plot_${id}` })),
          });
          const claimedSet = new Set(
            (res.timers ?? [])
              .map((rec) => {
                const m = /^plot_(\d+)$/.exec(rec.refKey);
                return m ? Number(m[1]) : -1;
              })
              .filter((n) => n >= 0),
          );
          if (claimedSet.size > 0) {
            verifiedIds = targetIds.filter((id) => claimedSet.has(id));
          }
        }
      } catch {
        // Fallback smoothly for legacy locally planted plots that have no server timer row
      } finally {
        farmBusyRef.current = false;
      }
    }
    const idSet = new Set(verifiedIds);
    const harvestBudget = Math.max(0, FARM_DAILY_HARVEST_CAP - todayHarvests);
    if (harvestBudget <= 0) {
      onToast(`今日果园收获已达上限（${FARM_DAILY_HARVEST_CAP}/${FARM_DAILY_HARVEST_CAP}），明日 00:00 刷新！`);
      return;
    }
    let totalPearls = 0;
    const itemCounts: Record<string, number> = {};
    const harvestedIds = new Set<number>();
    const harvestedCropCounts: Partial<Record<CropId, number>> = {};
    let harvestedNum = 0;

    for (const p of plots) {
      if (!idSet.has(p.plotId) || !p.cropId) continue;
      if (harvestedNum >= harvestBudget) break;
      const crop = FARM_CROP_BY_ID[p.cropId];
      if (!crop) continue;
      harvestedNum += 1;
      harvestedIds.add(p.plotId);
      harvestedCropCounts[crop.id] = (harvestedCropCounts[crop.id] ?? 0) + 1;
      if (crop.rewardPearls) {
        totalPearls += Math.round(crop.rewardPearls * vipFarmMult);
      }
      if (crop.rewardItemId && crop.rewardItemCount) {
        itemCounts[crop.rewardItemId] = (itemCounts[crop.rewardItemId] ?? 0) + crop.rewardItemCount;
      }
    }
    if (harvestedNum === 0) return;

    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const nextPlots = normalizeFarmPlots(next.v3.farmPlots);
      for (const p of nextPlots) {
        if (harvestedIds.has(p.plotId) && p.cropId) {
          p.cropId = null;
          p.plantedAt = 0;
          p.readyAt = 0;
        }
      }
      next.v3.farmPlots = nextPlots;
      next.pearls += totalPearls;
      for (const [itemId, count] of Object.entries(itemCounts)) {
        next.items[itemId] = (next.items[itemId] ?? 0) + count;
      }
      const dayNow = getVirtualDayKey(next);
      const prevCount = readDailyFlagCount(next.flags, 'w2FarmDay', 'w2FarmHarvests', dayNow);
      if (next.flags.w2FarmDay !== dayNow) {
        next.flags.w2FarmDay = dayNow;
        next.flags.w2FarmHarvests = 0;
        next.flags.w2FarmCrop_berry_exp = 0;
        next.flags.w2FarmCrop_pearl_melon = 0;
        next.flags.w2FarmCrop_iv_peach = 0;
        next.flags.w2FarmCrop_shiny_herb = 0;
      }
      next.flags.w2FarmHarvests = prevCount + harvestedNum;
      for (const [cid, cnt] of Object.entries(harvestedCropCounts)) {
        const key = `w2FarmCrop_${cid}`;
        const prevCropCnt = readDailyFlagCount(next.flags, 'w2FarmDay', key, dayNow);
        next.flags[key] = prevCropCnt + (cnt ?? 0);
      }
      return recordDailyTask(next, 'act_farm').save;
    });

    try {
      audio.playSfx('pickupSweep');
    } catch {
      // ignore
    }

    const grantItems: RewardGrantItem[] = [];
    for (const [itemId, count] of Object.entries(itemCounts)) {
      const def = ITEMS[itemId];
      grantItems.push({
        kind: 'item',
        label: def?.name ?? itemId,
        amountText: `×${count}`,
        iconPath: def?.iconPath ?? `./assets/items/${itemId}.png`,
      });
    }
    if (totalPearls > 0) {
      grantItems.push({
        kind: 'pearl',
        label: '珍珠',
        amountText: `+${totalPearls.toLocaleString()}`,
      });
    }

    if (onRewardCelebration) {
      onRewardCelebration({
        heading: harvestedNum > 1 ? '果园大丰收！' : '果园收获成功！',
        subtitle: `本次共收获 ${harvestedNum} 块阳光农田的作物！`,
        items: grantItems,
      });
    } else {
      const summary = grantItems.map((it) => `${it.label} ${it.amountText}`).join('、');
      onToast(`果园大丰收！获得 ${summary}！`);
    }
  };

  return (
    <div
      ref={rootRef}
      className="v2-mn-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="果园种植田"
      data-v2-screen="manor_farm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-mn-shell v2-mn-shell--farm">
        <div className="v2-mn-ribbon" aria-hidden="true">
          <img
            src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
            alt=""
            className="v2-mn-ribbon-img"
          />
          <h2 className="v2-mn-ribbon-title">果园种植田</h2>
        </div>

        <button
          type="button"
          className="v2-mn-close-btn"
          aria-label="关闭果园种植田"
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

        <div className="v2-mn-board" style={getSunnyTile9SliceStyle(24, 18)}>
          {/* Top Bar: Soil Stars + Ripe Status + Harvest All + Pearls */}
          <div className="v2-mn-topbar">
            <div className="v2-mn-top-left">
              <span className="v2-mn-gold-chip">
                晴光沃土 <SoilStarsSvg count={5} />
              </span>
              <span className="v2-mn-status-chip">
                在种 <strong>{plantedCount}</strong> / {FARM_PLOT_COUNT} 块 · 今日余 <strong>{remainingDailyHarvests}</strong>/{FARM_DAILY_HARVEST_CAP}
              </span>
              {ripeIds.length > 0 && (
                <span className="v2-mn-ripe-chip">✦ {ripeIds.length} 块可收获</span>
              )}
            </div>

            <div className="v2-mn-top-right">
              {onSwitchTab && (
                <MnPillButton
                  label="前往庄园厨房 →"
                  onClick={() => {
                    audio.playSfx('click');
                    onSwitchTab('cook');
                  }}
                />
              )}
              <ActionPlateButton
                tone="gold"
                size="sm"
                label="一键收获"
                disabled={ripeIds.length === 0}
                className="v2-mn-cta-sm"
                dataAttrs={{ 'data-v2-mn-harvest-all': 'true' }}
                onClick={() => void harvestPlotIds(ripeIds)}
              />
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

          {/* 3×2 Sunny Garden Plot Grid */}
          <div className="v2-mn-farm-grid">
            {plots.map((plot) => {
              const crop = plot.cropId ? FARM_CROP_BY_ID[plot.cropId] : null;
              const remainingSec = crop
                ? Math.max(0, Math.ceil((plot.readyAt - now) / 1000))
                : 0;
              const isRipe = Boolean(crop && remainingSec <= 0);
              const recordedSpanMs = plot.readyAt > plot.plantedAt ? plot.readyAt - plot.plantedAt : 0;
              const totalMs = recordedSpanMs > 0 ? recordedSpanMs : crop ? crop.growSeconds * 1000 : 1;
              const elapsedMs = crop ? Math.max(0, totalMs - Math.max(0, plot.readyAt - now)) : 0;
              const pct = isRipe
                ? 100
                : Math.min(99, Math.max(0, Math.round((elapsedMs / totalMs) * 100)));
              const stage: 'empty' | 'sprout' | 'growing' | 'ripe' = !crop
                ? 'empty'
                : isRipe
                  ? 'ripe'
                  : pct < 50
                    ? 'sprout'
                    : 'growing';

              const onPlotActivate = () => {
                if (!crop) {
                  handlePlant(plot.plotId);
                } else if (isRipe) {
                  harvestPlotIds([plot.plotId]);
                } else {
                  onToast(
                    isAuthenticated
                      ? `${plot.plotId + 1} 号田【${crop.name}】正在阳光下生长，还需 ${formatCountdown(remainingSec)} 成熟！`
                      : `${plot.plotId + 1} 号田【${crop.name}】还需 ${formatCountdown(remainingSec)}，可点浇水加速！`,
                  );
                }
              };

              return (
                <div
                  key={plot.plotId}
                  role="button"
                  tabIndex={0}
                  className={`v2-mn-plot-card${isRipe ? ' v2-mn-plot-card--ripe' : ''}`}
                  style={getSunnyTile9SliceStyle(11, 7)}
                  data-v2-mn-plot={plot.plotId}
                  onClick={onPlotActivate}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onPlotActivate();
                    }
                  }}
                >
                  <div className="v2-mn-plot-head">
                    <span className="v2-mn-plot-title">
                      {crop ? `${plot.plotId + 1}号 · ${crop.name}` : `${plot.plotId + 1}号 阳光田`}
                    </span>
                    <span
                      className={`v2-mn-plot-badge${isRipe ? ' v2-mn-plot-badge--ripe' : ''}`}
                    >
                      {!crop
                        ? '空闲'
                        : isRipe
                          ? '✦ 已成熟'
                          : formatCountdown(remainingSec)}
                    </span>
                  </div>

                  <div className="v2-mn-plot-visual">
                    <GardenPlotMoundSvg stage={stage} ripeColor={crop?.ripeColor} />
                    {crop && (
                      <img
                        src={assetUrl(crop.iconPath)}
                        alt={crop.name}
                        className={`v2-mn-plot-crop-ic${isRipe ? ' v2-mn-plot-crop-ic--ripe' : ''}`}
                      />
                    )}
                  </div>

                  <div className="v2-mn-plot-foot">
                    {!crop ? (
                      <span className="v2-mn-plot-empty-cta">
                        + 点击播种【{selectedCrop.name}】
                      </span>
                    ) : isRipe ? (
                      <span className="v2-mn-plot-ripe-cta">
                        点击收获 · {crop.yieldLabel}
                      </span>
                    ) : (
                      <>
                        <div className="v2-mn-plot-grow-bar">
                          <div className="v2-mn-bar-track">
                            <div
                              className="v2-mn-bar-fill v2-mn-bar-fill--green"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                        {!isAuthenticated ? (
                          <MnPillButton
                            label={`浇水 -${Math.round(WATER_REDUCE_MS / 1000)}秒 (50珠)`}
                            onClick={(e) => handleWater(plot.plotId, e)}
                          />
                        ) : (
                          <span className="v2-mn-plot-growing-tag">阳光生长中</span>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Bottom Seed Selection Bar */}
          <div className="v2-mn-seed-bar">
            {FARM_CROPS.map((crop) => {
              const active = crop.id === selectedCropId;
              return (
                <button
                  key={crop.id}
                  type="button"
                  className={`v2-mn-seed-btn${active ? ' v2-mn-seed-btn--active' : ''}`}
                  style={getSunnyTile9SliceStyle(10, 6)}
                  data-v2-mn-seed={crop.id}
                  onClick={() => {
                    try {
                      audio.playSfx('click');
                    } catch {
                      // ignore
                    }
                    setSelectedCropId(crop.id);
                  }}
                >
                  <img
                    src={assetUrl(crop.iconPath)}
                    alt={crop.name}
                    className="v2-mn-seed-ic"
                  />
                  <div className="v2-mn-seed-info">
                    <div className="v2-mn-seed-top">
                      <span className="v2-mn-seed-name">{crop.name}</span>
                      <span className="v2-mn-seed-time">{crop.growSeconds}秒</span>
                    </div>
                    <span className="v2-mn-seed-yield">{crop.yieldLabel}</span>
                    <span className="v2-mn-seed-cost">{crop.seedCost} 珍珠</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

/* ==================== 2. ManorCookV2 (`庄园厨房`) ==================== */

type CookRecipeDef = Wave2KitchenRecipeDef;

const COOK_RECIPES: readonly CookRecipeDef[] = WAVE2_KITCHEN_RECIPES;

const CampfireHearthSvg: React.FC = () => (
  <svg viewBox="0 0 210 158" className="v2-mn-campfire-svg" aria-hidden="true">
    {/* Rising warm steam wisps */}
    <g className="v2-mn-campfire-steam" stroke="#FFFDF4" strokeWidth="3" strokeLinecap="round" fill="none" opacity="0.82">
      <path d="M84 52 Q78 38 86 24" />
      <path d="M106 48 Q112 32 104 16" />
      <path d="M128 54 Q134 40 126 26" />
    </g>

    {/* Wooden Tripod */}
    <line x1="105" y1="22" x2="38" y2="140" stroke="#78350F" strokeWidth="6" strokeLinecap="round" />
    <line x1="105" y1="22" x2="172" y2="140" stroke="#78350F" strokeWidth="6" strokeLinecap="round" />
    <line x1="105" y1="22" x2="105" y2="62" stroke="#5C3210" strokeWidth="3" strokeDasharray="4 3" />

    {/* Hanging Iron Pot */}
    <path
      d="M66 72 C64 102 78 114 105 114 C132 114 146 102 144 72 Z"
      fill="#4B362A"
      stroke="#2D1B10"
      strokeWidth="3"
      strokeLinejoin="round"
    />
    <ellipse cx="105" cy="72" rx="40" ry="11" fill="#FDE68A" stroke="#2D1B10" strokeWidth="2.8" />
    <ellipse cx="105" cy="73" rx="33" ry="7.2" fill="#F59E0B" />
    <circle cx="92" cy="72" r="4" fill="#FFF7D6" opacity="0.85" />
    <circle cx="116" cy="74" r="3" fill="#FFF7D6" opacity="0.85" />

    {/* Firewood Logs */}
    <rect x="66" y="132" width="78" height="12" rx="6" fill="#9A5322" stroke="#3E1F0D" strokeWidth="2.2" transform="rotate(-7 105 138)" />
    <rect x="66" y="132" width="78" height="12" rx="6" fill="#B4622A" stroke="#3E1F0D" strokeWidth="2.2" transform="rotate(8 105 138)" />

    {/* Crackling Flame */}
    <g className="v2-mn-campfire-flame">
      <path
        d="M105 98 C122 114 128 130 116 140 C108 144 102 144 94 140 C82 130 88 114 105 98 Z"
        fill="#FF5A36"
        stroke="#7C2D12"
        strokeWidth="2"
      />
      <path
        d="M105 110 C115 120 118 132 110 138 C105 140 105 140 100 138 C92 132 95 120 105 110 Z"
        fill="#FDE047"
      />
    </g>

    {/* Hearth Stones */}
    <ellipse cx="52" cy="144" rx="14" ry="8" fill="#D6C4A3" stroke="#5C3210" strokeWidth="2" />
    <ellipse cx="158" cy="144" rx="14" ry="8" fill="#D6C4A3" stroke="#5C3210" strokeWidth="2" />
    <ellipse cx="80" cy="148" rx="13" ry="7" fill="#C7B28E" stroke="#5C3210" strokeWidth="2" />
    <ellipse cx="130" cy="148" rx="13" ry="7" fill="#C7B28E" stroke="#5C3210" strokeWidth="2" />
  </svg>
);

export const ManorCookV2: React.FC<ManorCookV2Props> = ({
  save,
  onSwitchTab,
  onUpdateSave,
  onClose,
  onToast,
  onRewardCelebration,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const sizzleTimerRef = useRef<number | null>(null);
  const [selectedId, setSelectedId] = useState<string>(COOK_RECIPES[0]!.id);
  const [sizzling, setSizzling] = useState(false);

  useEffect(() => {
    try {
      audio.playSfx('pageFlip');
    } catch {
      // ignore
    }
    return () => {
      if (sizzleTimerRef.current !== null) {
        window.clearTimeout(sizzleTimerRef.current);
      }
    };
  }, []);

  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-manor-cook-esc', true, onClose, 78);

  const selectedRecipe = useMemo(
    () => COOK_RECIPES.find((r) => r.id === selectedId) ?? COOK_RECIPES[0]!,
    [selectedId],
  );
  const selectedItemDef = ITEMS[selectedRecipe.itemId];
  const selectedIcon = selectedItemDef?.iconPath ?? `./assets/items/${selectedRecipe.itemId}.png`;
  const cookDayKey = getVirtualDayKey(save);
  const selectedCookUsed = readDailyFlagCount(
    save.flags,
    'w2CookDay',
    `w2Cook_${selectedRecipe.id}`,
    cookDayKey,
  );
  const selectedCookRemain = Math.max(0, selectedRecipe.dailyCap - selectedCookUsed);
  const canAfford = save.pearls >= selectedRecipe.costPearls && selectedCookRemain > 0;

  const handleCook = () => {
    if (selectedCookRemain <= 0) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      onToast(`今日【${selectedRecipe.name}】限烹 ${selectedRecipe.dailyCap} 份已售罄，明天再开火吧！`);
      return;
    }
    if (save.pearls < selectedRecipe.costPearls) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      onToast(
        `珍珠不足！烹制【${selectedRecipe.name}】需要 ${selectedRecipe.costPearls.toLocaleString()} 珍珠。`,
      );
      return;
    }

    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const dayNow = getVirtualDayKey(next);
      const countKey = `w2Cook_${selectedRecipe.id}`;
      const usedNow = readDailyFlagCount(next.flags, 'w2CookDay', countKey, dayNow);
      if (usedNow >= selectedRecipe.dailyCap || next.pearls < selectedRecipe.costPearls) {
        return prev;
      }
      if (next.flags.w2CookDay !== dayNow) {
        next.flags.w2CookDay = dayNow;
        for (const r of COOK_RECIPES) {
          next.flags[`w2Cook_${r.id}`] = 0;
        }
      }
      next.flags[countKey] = usedNow + 1;
      next.pearls = Math.max(0, next.pearls - selectedRecipe.costPearls);
      next.items[selectedRecipe.itemId] =
        (next.items[selectedRecipe.itemId] ?? 0) + selectedRecipe.count;
      return next;
    });

    setSizzling(true);
    if (sizzleTimerRef.current !== null) window.clearTimeout(sizzleTimerRef.current);
    sizzleTimerRef.current = window.setTimeout(() => setSizzling(false), 520);

    try {
      audio.playSfx('badge');
    } catch {
      // ignore
    }

    const itemName = selectedItemDef?.name ?? selectedRecipe.name;
    if (onRewardCelebration) {
      onRewardCelebration({
        heading: '热腾腾出锅啦！',
        subtitle: `【${selectedRecipe.name}】香气四溢，已放入你的道具背包！`,
        items: [
          {
            kind: 'item',
            label: itemName,
            amountText: `×${selectedRecipe.count}`,
            iconPath: selectedIcon,
          },
        ],
      });
    } else {
      onToast(`烹饪成功！获得了 ${itemName} ×${selectedRecipe.count}！`);
    }
  };

  return (
    <div
      ref={rootRef}
      className="v2-mn-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="庄园厨房"
      data-v2-screen="manor_cook"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-mn-shell v2-mn-shell--cook">
        <div className="v2-mn-ribbon" aria-hidden="true">
          <img
            src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
            alt=""
            className="v2-mn-ribbon-img"
          />
          <h2 className="v2-mn-ribbon-title">庄园厨房</h2>
        </div>

        <button
          type="button"
          className="v2-mn-close-btn"
          aria-label="关闭庄园厨房"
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

        <div className="v2-mn-board" style={getSunnyTile9SliceStyle(24, 18)}>
          <div className="v2-mn-topbar">
            <div className="v2-mn-top-left">
              <span className="v2-mn-sec-title">篝火小厨 · 亲手烹制冒险补给</span>
              <span className="v2-mn-status-chip">
                已选：<strong>{selectedRecipe.name}</strong>
              </span>
            </div>
            <div className="v2-mn-top-right">
              {onSwitchTab && (
                <MnPillButton
                  label="前往果园种植田 →"
                  onClick={() => {
                    audio.playSfx('click');
                    onSwitchTab('farm');
                  }}
                />
              )}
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

          <div className="v2-mn-cook-layout">
            {/* Left: 2×2 Recipe Cards */}
            <div className="v2-mn-recipe-grid">
              {COOK_RECIPES.map((recipe) => {
                const itemDef = ITEMS[recipe.itemId];
                const iconPath = itemDef?.iconPath ?? `./assets/items/${recipe.itemId}.png`;
                const owned = save.items[recipe.itemId] ?? 0;
                const active = recipe.id === selectedRecipe.id;
                return (
                  <button
                    key={recipe.id}
                    type="button"
                    className={`v2-mn-recipe-card${active ? ' v2-mn-recipe-card--active' : ''}`}
                    style={getSunnyTile9SliceStyle(12, 8)}
                    data-v2-mn-recipe={recipe.id}
                    onClick={() => {
                      try {
                        audio.playSfx('click');
                      } catch {
                        // ignore
                      }
                      setSelectedId(recipe.id);
                    }}
                  >
                    <div className="v2-mn-recipe-head">
                      <img src={assetUrl(iconPath)} alt={recipe.name} className="v2-mn-recipe-ic" />
                      <span className="v2-mn-owned-tag">背包 {owned}</span>
                    </div>

                    <div>
                      <div className="v2-mn-recipe-name">{recipe.name}</div>
                      <div className="v2-mn-recipe-out">
                        产出：{itemDef?.name ?? recipe.itemId} ×{recipe.count}
                      </div>
                    </div>

                    <div className="v2-mn-recipe-foot">
                      <span className="v2-mn-effect-tag">
                        {itemDef?.shortEffect ?? '冒险补给'}
                      </span>
                      <span className="v2-mn-recipe-price">
                        <img
                          src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')}
                          alt=""
                          className="v2-mn-curr-ic"
                        />
                        {recipe.costPearls.toLocaleString()}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Right: Campfire Hearth Preview + Giant Golden CTA */}
            <div className="v2-mn-campfire-col" style={getSunnyTile9SliceStyle(14, 10)}>
              <div
                className={`v2-mn-campfire-stage${sizzling ? ' v2-mn-campfire-stage--sizzle' : ''}`}
              >
                <div className="v2-mn-campfire-glow" aria-hidden="true" />
                <img
                  src={assetUrl(selectedIcon)}
                  alt={selectedRecipe.name}
                  className="v2-mn-campfire-preview-ic v2-mn-breathe"
                />
                <CampfireHearthSvg />
              </div>

              <div className="v2-mn-cook-detail">
                <span className="v2-mn-cook-detail-title">
                  {selectedRecipe.name === selectedItemDef?.name
                    ? `${selectedRecipe.name} ×${selectedRecipe.count}`
                    : `${selectedRecipe.name}（${selectedItemDef?.name ?? selectedRecipe.itemId} ×${selectedRecipe.count}）`}
                </span>
                <p className="v2-mn-cook-detail-desc">{selectedRecipe.flavorDesc}</p>
              </div>

              <div className="v2-mn-action-col">
                <ActionPlateButton
                  tone="gold"
                  size="md"
                  label="生火烹饪"
                  disabled={!canAfford}
                  className="v2-mn-cta-med"
                  dataAttrs={{ 'data-v2-mn-cook-btn': 'true' }}
                  onClick={handleCook}
                />
                <span className="v2-mn-cook-cost-note">
                  {selectedCookRemain <= 0
                    ? `今日限额 ${selectedRecipe.dailyCap}/${selectedRecipe.dailyCap} 已烹完`
                    : save.pearls >= selectedRecipe.costPearls
                      ? `消耗 ${selectedRecipe.costPearls.toLocaleString()} 珍珠 · 今日余 ${selectedCookRemain}/${selectedRecipe.dailyCap}`
                      : `还差 ${(selectedRecipe.costPearls - save.pearls).toLocaleString()} 珍珠`}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
