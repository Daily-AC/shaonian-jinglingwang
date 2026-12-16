/**
 * Wave 2B Economy Anti-Arbitrage & Pacing Single Source of Truth (`src/data/economyConfig.ts`)
 *
 * Centralizes all anti-exploit caps, resale guards, dynamic hot-spring EXP scaling,
 * and King War diminishing returns so runtime UI, gameplay settlement, and automated
 * zero-arbitrage verification (`scripts/verify-wave2b.mjs`) always check one invariant.
 */

import type { CharmDef, FarmPlotState, ItemDef } from './types.ts';
import { expForLevel, HUNT_TIERS } from '../engine/core.ts';

export type FarmCropId = NonNullable<FarmPlotState['cropId']>;

/** Strict daily harvest ceiling across the 6 manor plots (eliminates 390k/hr pearl printing). */
export const FARM_DAILY_HARVEST_CAP = 18;

/** Per-crop daily harvest ceilings for rare growth/IV crops. */
export const FARM_CROP_DAILY_CAPS: Partial<Record<FarmCropId, number>> = {
  iv_peach: 6,
  shiny_herb: 6,
};

/** Daily roll cap for offline/guest Home Feast 3-tier hunt (server quota caps online). */
export const FEAST_DAILY_CAP = 20;

/** VIP4+ manor farm pearl harvest bonus (reduced from 1.25x to 1.15x). */
export const VIP4_FARM_PEARL_MULT = 1.15;

/** Hot Spring soak EXP hard ceiling (eliminates 360k EXP VIP9+DG nuke). */
export const HOT_SPRING_HARD_CAP_EXP = 22_000;

/** Hot Spring soak pearl reward per completion. */
export const HOT_SPRING_PEARL_REWARD = 1_500;

/** Smooth VIP0..VIP9 Hot Spring multipliers (max 1.60x instead of 3.00x). */
export const HOT_SPRING_VIP_MULTS: readonly number[] = [
  1.0, 1.08, 1.15, 1.22, 1.28, 1.34, 1.4, 1.46, 1.52, 1.6,
];

/** Canonical V2 Manor Kitchen recipes with zero resale arbitrage and daily caps. */
export interface Wave2KitchenRecipeDef {
  readonly id: 'honey_pie' | 'sun_risotto' | 'vital_bento' | 'secret_feast';
  readonly name: string;
  readonly itemId: 'potion_high' | 'donut_mid' | 'ev_fruit' | 'dish_levelup';
  readonly count: number;
  readonly costPearls: number;
  readonly dailyCap: number;
  readonly flavorDesc: string;
}

export const WAVE2_KITCHEN_RECIPES: readonly Wave2KitchenRecipeDef[] = [
  {
    id: 'honey_pie',
    name: '蜂蜜水果派',
    itemId: 'potion_high',
    count: 2,
    costPearls: 900,
    dailyCap: 10,
    flavorDesc: '慢火烤出香甜金黄果派，为冒险背包备好两瓶高级恢复药！',
  },
  {
    id: 'sun_risotto',
    name: '阳光经验烩饭',
    itemId: 'donut_mid',
    count: 2,
    costPearls: 1500,
    dailyCap: 10,
    flavorDesc: '用庄园鲜果炖出的暖胃烩饭，出锅收获中甜甜圈 ×2，快速涨经验！',
  },
  {
    id: 'vital_bento',
    name: '活力特训便当',
    itemId: 'ev_fruit',
    count: 1,
    costPearls: 1300,
    dailyCap: 8,
    flavorDesc: '营养满满的特训便当，直接产出一枚珍贵的努力值果实！',
  },
  {
    id: 'secret_feast',
    name: '秘制升级大餐',
    itemId: 'dish_levelup',
    count: 1,
    costPearls: 8800,
    dailyCap: 3,
    flavorDesc: '庄园招牌大菜！精灵享用后无视经验门槛直接提升 1 级！',
  },
] as const;

/** Canonical V2 Manor Farm crop economics (durations stay aligned with server/db.ts). */
export interface Wave2FarmCropEconomics {
  readonly id: FarmCropId;
  readonly seedCost: number;
  readonly rewardPearls: number;
  readonly rewardItemId?: string;
  readonly rewardItemCount?: number;
  readonly dailyCap?: number;
}

export const WAVE2_FARM_ECONOMICS: Record<FarmCropId, Wave2FarmCropEconomics> = {
  berry_exp: {
    id: 'berry_exp',
    seedCost: 300,
    rewardPearls: 0,
    rewardItemId: 'donut_mid',
    rewardItemCount: 2,
  },
  pearl_melon: {
    id: 'pearl_melon',
    seedCost: 250,
    rewardPearls: 950,
  },
  iv_peach: {
    id: 'iv_peach',
    seedCost: 900,
    rewardPearls: 0,
    rewardItemId: 'iv_stone',
    rewardItemCount: 1,
    dailyCap: 6,
  },
  shiny_herb: {
    id: 'shiny_herb',
    seedCost: 700,
    rewardPearls: 150,
    rewardItemId: 'ev_fruit',
    rewardItemCount: 1,
    dailyCap: 6,
  },
};

/**
 * Dynamic Hot Spring EXP scaling anchored to lead pet level:
 * - Prevents Lv.5 → Lv.35 early-game skip (floor 1,200 EXP)
 * - Caps Lv.99 + VIP9 + double-growth at 22,000 EXP (down from 360,000 EXP)
 */
export function calcHotSpringSoakExp(
  leadLevel: number,
  vipLevel: number,
  doubleGrowthActive: boolean,
): number {
  const safeLv = Math.max(1, Math.min(99, Math.floor(Number.isFinite(leadLevel) ? leadLevel : 10)));
  const safeVip = Math.max(0, Math.min(9, Math.floor(Number.isFinite(vipLevel) ? vipLevel : 0)));
  const levelStepExp = expForLevel(safeLv);
  const baseExp = Math.min(14_000, Math.max(1_200, Math.round(levelStepExp * 0.65)));
  const vipMult = HOT_SPRING_VIP_MULTS[safeVip] ?? 1.0;
  const dgMult = doubleGrowthActive ? 1.45 : 1.0;
  return Math.min(HOT_SPRING_HARD_CAP_EXP, Math.round(baseExp * vipMult * dgMult));
}

const KING_WAR_BASE_PEARLS: readonly [number, number, number, number] = [
  15_000,
  25_000,
  45_000,
  300_000,
];

/**
 * King War stage pearl rewards with diminishing returns after the first career title:
 * - First championship preserves full 300,000-pearl grand prize
 * - Repeat titles decay cleanly (27% -> 10% -> 5%, floor 5,000) to prevent infinite weekly inflation
 */
export function calcKingWarRewardPearls(stageIdx: number, priorTitles: number): number {
  const clampedStage = Math.max(0, Math.min(3, Math.floor(stageIdx)));
  const base = KING_WAR_BASE_PEARLS[clampedStage] ?? 15_000;
  const titles = Math.max(0, Math.floor(Number.isFinite(priorTitles) ? priorTitles : 0));
  if (titles === 0) return base;
  const decay = titles === 1 ? 0.27 : titles === 2 ? 0.1 : 0.05;
  return Math.max(5_000, Math.round(base * decay));
}

/** Anti-arbitrage charm resale price (strictly below expected exploration/hunt acquisition cost). */
export function calcCharmSellPrice(charm: Pick<CharmDef, 'rarity'>): number {
  if (charm.rarity === '优秀') return 500;
  if (charm.rarity === '良好') return 200;
  return 80;
}

export interface ArbitrageAuditViolation {
  readonly route: string;
  readonly costPearls: number;
  readonly resalePearls: number;
  readonly netProfit: number;
}

export interface ArbitrageAuditReport {
  readonly ok: boolean;
  readonly maxArbitrageProfit: number;
  readonly routesChecked: number;
  readonly violations: readonly ArbitrageAuditViolation[];
}

/**
 * Exhaustive zero-arbitrage audit across shop buy->sell, kitchen cook->sell,
 * item-producing farm crops->sell, 3-tier hunt drops->sell, and charm exploration->sell.
 * Every craft/drop-to-resale route must satisfy `resalePearls < costPearls` (`netProfit < 0`).
 */
export function auditZeroArbitrage(
  items: Record<string, ItemDef>,
): ArbitrageAuditReport {
  const violations: ArbitrageAuditViolation[] = [];
  let maxProfit = Number.NEGATIVE_INFINITY;
  let routesChecked = 0;

  const check = (route: string, costPearls: number, resalePearls: number) => {
    routesChecked += 1;
    const netProfit = Number((resalePearls - costPearls).toFixed(2));
    if (netProfit > maxProfit) maxProfit = netProfit;
    if (netProfit >= 0) {
      violations.push({ route, costPearls, resalePearls, netProfit });
    }
  };

  // 1. Direct shop buy -> sell
  for (const item of Object.values(items)) {
    if (item.pricePearls > 0) {
      check(`shop:${item.id}`, item.pricePearls, item.sellPrice ?? 0);
    }
  }

  // 2. Manor Kitchen recipes -> sell
  for (const r of WAVE2_KITCHEN_RECIPES) {
    const sell = (items[r.itemId]?.sellPrice ?? 0) * r.count;
    check(`kitchen:${r.id}`, r.costPearls, sell);
  }

  // 3. Manor Farm item-producing crops -> sell (pearl_melon is direct capped yield, checked separately)
  for (const crop of Object.values(WAVE2_FARM_ECONOMICS)) {
    if (crop.rewardItemId && crop.rewardItemCount) {
      const sell = (items[crop.rewardItemId]?.sellPrice ?? 0) * crop.rewardItemCount + crop.rewardPearls;
      check(`farm:${crop.id}`, crop.seedCost, sell);
    }
  }

  // 4. Legacy Manor Kitchen dish_levelup -> sell (800 pearls + 3 crops)
  check('legacy_kitchen:dish_levelup', 800, items.dish_levelup?.sellPrice ?? 0);

  // 5. Home Feast 3-tier hunt drops -> sell (every single round incl. pity must be < 0)
  check('hunt:feast_t1_normal', HUNT_TIERS.feast.tiers[0].cost, items.donut_small?.sellPrice ?? 0);
  check('hunt:feast_t1_pity', HUNT_TIERS.feast.tiers[0].cost, items.donut_mid?.sellPrice ?? 0);
  check('hunt:feast_t2_double', HUNT_TIERS.feast.tiers[1].cost, (items.donut_mid?.sellPrice ?? 0) * 2);
  check('hunt:feast_t3_donut', HUNT_TIERS.feast.tiers[2].cost, items.donut_large?.sellPrice ?? 0);
  check('hunt:feast_t3_dish', HUNT_TIERS.feast.tiers[2].cost, items.dish_levelup?.sellPrice ?? 0);

  // 6. Ancient Tree Pick 3-tier hunt drops -> sell
  check('hunt:pick_t1', HUNT_TIERS.pick.tiers[0].cost, items.iv_stone?.sellPrice ?? 0);
  check('hunt:pick_t2_max', HUNT_TIERS.pick.tiers[1].cost, (items.iv_stone?.sellPrice ?? 0) * 2);
  check('hunt:pick_t3_max', HUNT_TIERS.pick.tiers[2].cost, (items.iv_stone?.sellPrice ?? 0) * 2);

  // 7. Charm hunt expected resale value (legacy 3-tier + V2 3-zone)
  const sellC = calcCharmSellPrice({ rarity: '普通' });
  const sellG = calcCharmSellPrice({ rarity: '良好' });
  const sellR = calcCharmSellPrice({ rarity: '优秀' });
  check('hunt:charm_t1_ev', HUNT_TIERS.charm.tiers[0].cost, 0.72 * sellC + 0.24 * sellG + 0.04 * sellR);
  check('hunt:charm_t2_ev', HUNT_TIERS.charm.tiers[1].cost, 0.46 * sellC + 0.42 * sellG + 0.12 * sellR);
  check('hunt:charm_t3_ev', HUNT_TIERS.charm.tiers[2].cost, 0.2 * sellC + 0.44 * sellG + 0.36 * sellR);
  check('v2_charm:zone1_ev', 800, 0.65 * sellC + 0.3 * sellG + 0.05 * sellR);
  check('v2_charm:zone2_ev', 1800, 0.28 * sellC + 0.52 * sellG + 0.2 * sellR);
  check('v2_charm:zone3_ev', 3600, 0.1 * sellC + 0.35 * sellG + 0.55 * sellR);

  return {
    ok: violations.length === 0,
    maxArbitrageProfit: maxProfit,
    routesChecked,
    violations,
  };
}
