import type {
  QuotaActivityKey,
  QuotaBatchCount,
  QuotaPolicyMode,
} from '../../../shared/protocol.ts';

export const QUOTA_BATCH_OPTIONS: readonly QuotaBatchCount[] = [1, 10, 50] as const;

export const QUOTA_ACTIVITY_LABELS: Record<QuotaActivityKey, string> = {
  summon_free: '精灵召唤阵',
  hunt_feast: '小屋大餐与探险',
  ev_wheel: '努力值修炼轮盘',
  hotspring: '温泉沐浴签到',
  king_road_300k: '精灵王之路历练',
  constellation: '十二星座免费星光',
};

const ISLAND_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

/** Formats remaining milliseconds into crisp `HH:MM:SS` text. */
export function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
}

/** Formats `'YYYY-MM-DD'` into kid-friendly Chinese date text. */
export function formatIslandDate(dateKey: string, includeYear = false): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  const [, year, month, day] = match;
  if (includeYear) {
    return `${year}年${Number(month)}月${Number(day)}日`;
  }
  return `${Number(month)}月${Number(day)}日`;
}

/** Human-friendly reset cadence label for an activity quota mode. */
export function getPeriodResetHint(mode: QuotaPolicyMode): string {
  switch (mode) {
    case 'unlimited':
      return '当前不限次数';
    case 'daily_cap':
      return '明日零点刷新';
    case 'weekly_cap':
      return '下周一零点刷新';
  }
}

/** Short period prefix (`今日` / `本周`) for remaining counters. */
export function getPeriodLabel(mode: QuotaPolicyMode): string {
  return mode === 'weekly_cap' ? '本周' : '今日';
}

/** Formats remaining duration of the double-growth blessing, or `null` if inactive. */
export function formatDoubleGrowthRemaining(
  untilIso: string | null,
  nowMs: number = Date.now(),
): string | null {
  if (!untilIso) return null;
  const endMs = Date.parse(untilIso);
  if (!Number.isFinite(endMs) || endMs <= nowMs) return null;
  const diffMs = endMs - nowMs;
  const days = Math.floor(diffMs / DAY_MS);
  if (days >= 1) {
    return `余 ${days} 天`;
  }
  const hours = Math.max(1, Math.ceil(diffMs / (60 * 60 * 1000)));
  return `余 ${hours} 小时`;
}

/**
 * Read-only display fallback used only before the authoritative island clock arrives
 * (e.g. unauthenticated preview or temporary disconnect). Never drives real resets.
 */
export function computeApproxIslandClock(nowMs: number = Date.now()): {
  dateKey: string;
  resetInMs: number;
} {
  const shifted = new Date(nowMs + ISLAND_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = pad2(shifted.getUTCMonth() + 1);
  const day = pad2(shifted.getUTCDate());
  const dayStartMs = Math.floor((nowMs + ISLAND_OFFSET_MS) / DAY_MS) * DAY_MS - ISLAND_OFFSET_MS;
  const resetInMs = Math.max(1000, dayStartMs + DAY_MS - nowMs);
  return {
    dateKey: `${year}-${month}-${day}`,
    resetInMs,
  };
}

/**
 * Deterministically determines whether an Asia/Shanghai `YYYY-MM-DD` date key
 * falls on Saturday or Sunday, completely independent of the client's local timezone.
 */
export function isIslandDateWeekend(dateKey: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    return false;
  }
  const dow = utcDate.getUTCDay();
  return dow === 0 || dow === 6;
}

export interface AuthoritativeIslandClockSnapshot {
  serverDate: string;
  serverTime: number;
  isWeekend?: boolean;
}

export interface AuthoritativeIslandClock {
  authoritative: boolean;
  serverDate: string;
  isWeekend: boolean;
  serverTime: number;
}

interface StoredAuthoritativeClock {
  serverDate: string;
  serverTime: number;
  isWeekend: boolean;
  syncedAtMonotonicMs: number;
}

let authoritativeIslandClock: StoredAuthoritativeClock | null = null;

function readMonotonicClockMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

/**
 * Updates (or clears on guest reset) the shared module-level authoritative island clock
 * populated from server quota snapshots.
 */
export function setAuthoritativeIslandClock(
  snapshot: AuthoritativeIslandClockSnapshot | null,
): void {
  if (!snapshot) {
    authoritativeIslandClock = null;
    return;
  }
  const serverDate = snapshot.serverDate;
  const serverTime = Number.isFinite(snapshot.serverTime) ? snapshot.serverTime : Date.now();
  const isWeekend =
    typeof snapshot.isWeekend === 'boolean'
      ? snapshot.isWeekend
      : isIslandDateWeekend(serverDate);
  authoritativeIslandClock = {
    serverDate,
    serverTime,
    isWeekend,
    syncedAtMonotonicMs: readMonotonicClockMs(),
  };
}

/**
 * Returns the authoritative UTC+8 island calendar clock when synced from the server,
 * or a safe read-only fallback (`authoritative: false`) before sync / in guest mode.
 */
export function getAuthoritativeIslandClock(): AuthoritativeIslandClock {
  if (authoritativeIslandClock) {
    const elapsed = Math.max(0, readMonotonicClockMs() - authoritativeIslandClock.syncedAtMonotonicMs);
    return {
      authoritative: true,
      serverDate: authoritativeIslandClock.serverDate,
      isWeekend: authoritativeIslandClock.isWeekend,
      serverTime: Math.round(authoritativeIslandClock.serverTime + elapsed),
    };
  }
  const nowMs = Date.now();
  const approx = computeApproxIslandClock(nowMs);
  return {
    authoritative: false,
    serverDate: approx.dateKey,
    isWeekend: isIslandDateWeekend(approx.dateKey),
    serverTime: nowMs,
  };
}
