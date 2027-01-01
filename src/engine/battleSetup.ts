import type { StatStages } from '../data/types.ts';
import {
  EVENT_HURT_SPRITE_IDS,
  EVENT_SHINY_HURT_SPRITE_IDS,
} from '../data/eventSpecies.ts';
import {
  getHurtSpriteAssetPath,
  getSpecies,
  HURT_SPRITE_IDS as CORE_HURT_SPRITE_IDS,
  SHINY_HURT_SPRITE_IDS as CORE_SHINY_HURT_SPRITE_IDS,
} from '../data/sprites.ts';
import { createDefaultStages } from './core.ts';

/** 战斗场景可用的独立残血立绘集合（合入活动限定物种如 nianshou，不改动核心 18 只集合） */
export const HURT_SPRITE_IDS: ReadonlySet<string> = new Set([
  ...CORE_HURT_SPRITE_IDS,
  ...EVENT_HURT_SPRITE_IDS,
]);

/** 战斗场景可用的独立异色残血立绘集合（含 huobaotu 与 nianshou） */
export const SHINY_HURT_SPRITE_IDS: ReadonlySet<string> = new Set([
  ...CORE_SHINY_HURT_SPRITE_IDS,
  ...EVENT_SHINY_HURT_SPRITE_IDS,
]);

/** Shared player-facing rule note shown on every reachable in-battle switch panel. */
export const BATTLE_SWITCH_STAGE_RESET_TIP = '精灵下场会重置能力升降，持久异常状态保留';

/** Rebuild on each entry. This is an opening bonus, not a permanent stat change. */
export function startingPlayerStages(blessing = 0, excluded = false): StatStages {
  const bonus = excluded ? 0 : Math.min(6, Math.max(0, blessing));
  return { ...createDefaultStages(), atk: bonus, spatk: bonus };
}

export interface BillBlessingQuotaHint {
  mode?: string;
  remaining?: number | null;
}

/**
 * Single source of truth for whether Bill's daily blessing ("大善人的祝福") applies
 * and how many opening ATK/SPATK stages it grants. Keeps shop state and battle entry aligned
 * across real-day UTC+8 quotas, multi-slot sync lag, and offline simulated days.
 */
export function resolveBillBlessingStages(
  save:
    | {
        v3?: {
          billBlessingDay?: string | null;
          honorVip?: { level?: number };
        };
      }
    | null
    | undefined,
  todayKey: string,
  billQuota?: BillBlessingQuotaHint | null,
): number {
  if (!save) return 0;
  const quotaClaimedToday = Boolean(
    billQuota &&
      billQuota.mode !== 'unlimited' &&
      billQuota.remaining !== null &&
      billQuota.remaining !== undefined &&
      billQuota.remaining <= 0,
  );
  const activeToday =
    (Boolean(todayKey) && save.v3?.billBlessingDay === todayKey) || quotaClaimedToday;
  if (!activeToday) return 0;
  const vipLv = save.v3?.honorVip?.level ?? 0;
  if (vipLv >= 2) return 3;
  if (vipLv >= 1) return 2;
  return 1;
}

/** Keep the dedicated shiny palette even when no matching injured pose exists. */
export function getBattleHurtPath(speciesId: string, shiny: boolean): string | null {
  if (shiny && !SHINY_HURT_SPRITE_IDS.has(getSpecies(speciesId).spriteKey)) return null;
  return getHurtSpriteAssetPath(speciesId, shiny);
}

export type BattleSpeed = 1 | 2 | 4;

const BATTLE_SPEED_PREFERENCE = 'snjlw_battle_speed_v1';
let sessionSpeed: BattleSpeed | undefined;

export function cycleBattleSpeed(speed: BattleSpeed): BattleSpeed {
  if (speed === 1) return 2;
  if (speed === 2) return 4;
  return 1;
}

export function initialBattleSpeed(): BattleSpeed {
  if (sessionSpeed !== undefined) return sessionSpeed;
  try {
    const raw = window.localStorage.getItem(BATTLE_SPEED_PREFERENCE);
    if (raw === '4') return 4;
    if (raw === '2') return 2;
    return 1;
  } catch {
    return 1;
  }
}

export function rememberBattleSpeed(speed: BattleSpeed): void {
  sessionSpeed = speed;
  try {
    window.localStorage.setItem(BATTLE_SPEED_PREFERENCE, String(speed));
  } catch {
    // The page still remembers the choice when storage is blocked or full.
  }
}

/** One ordinary wild opponent, the player's team and an available ball are all required. */
export function canChooseGentleStrike(
  encounter: { mode: string; allowGentleStrike?: boolean; canCatch?: boolean },
  opts: { tutorial: boolean; temporary: boolean; opponents: number; canThrow: boolean },
): boolean {
  return encounter.mode === 'wild' && encounter.allowGentleStrike === true &&
    encounter.canCatch === true && !opts.tutorial && !opts.temporary &&
    opts.opponents === 1 && opts.canThrow;
}

/** With a controlled blow, scale damage-based recoil to HP actually removed. */
export function gentleRecoil(recoil: number, ratio: number | undefined, damage: number): number {
  if (!ratio || !recoil) return recoil;
  return damage > 0 ? Math.min(recoil, Math.max(1, Math.floor(damage * ratio))) : 0;
}
