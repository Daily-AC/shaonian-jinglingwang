import type { QuotaPolicyMode } from '../../shared/protocol.ts';

/** Fixed UTC+8 offset for Asia/Shanghai (China has no DST since 1991). */
export const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const WEEK_MS = 7 * DAY_MS;

export interface ShanghaiDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** ISO-8601 weekday: 1 = Monday .. 7 = Sunday */
  isoWeekday: number;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function assertFiniteMs(nowMs: number): number {
  if (!Number.isFinite(nowMs)) {
    throw new RangeError(`Invalid timestamp ms: ${String(nowMs)}`);
  }
  return nowMs;
}

/**
 * Extracts wall-clock date parts in Asia/Shanghai (UTC+8) using pure fixed-offset
 * UTC arithmetic so results are completely independent of the host OS timezone.
 */
export function getShanghaiDateParts(nowMs: number = Date.now()): ShanghaiDateParts {
  const shifted = new Date(assertFiniteMs(nowMs) + SHANGHAI_OFFSET_MS);
  const utcDay = shifted.getUTCDay();
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
    isoWeekday: utcDay === 0 ? 7 : utcDay,
  };
}

/** Returns `'YYYY-MM-DD'` in Asia/Shanghai (UTC+8). */
export function getShanghaiDateKey(nowMs: number = Date.now()): string {
  const { year, month, day } = getShanghaiDateParts(nowMs);
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

/** Returns ISO-8601 week key `'YYYY-Www'` (e.g. `'2026-W50'`) in Asia/Shanghai (UTC+8). */
export function getShanghaiWeekKey(nowMs: number = Date.now()): string {
  const { year, month, day, isoWeekday } = getShanghaiDateParts(nowMs);
  // Shift to Thursday of the same ISO week to determine the ISO week-numbering year.
  const thursdayUtcMs = Date.UTC(year, month - 1, day + (4 - isoWeekday));
  const thursday = new Date(thursdayUtcMs);
  const isoYear = thursday.getUTCFullYear();
  const jan1UtcMs = Date.UTC(isoYear, 0, 1);
  const dayOfYear = Math.floor((thursdayUtcMs - jan1UtcMs) / DAY_MS) + 1;
  const weekNo = Math.ceil(dayOfYear / 7);
  return `${String(isoYear).padStart(4, '0')}-W${pad2(weekNo)}`;
}

/**
 * Returns the UTC epoch milliseconds of the start (`00:00:00.000+08:00`) of the
 * Asia/Shanghai natural day containing `nowMs`.
 */
export function getShanghaiDayStartMs(nowMs: number = Date.now()): number {
  const ms = assertFiniteMs(nowMs);
  const shiftedDayIndex = Math.floor((ms + SHANGHAI_OFFSET_MS) / DAY_MS);
  return shiftedDayIndex * DAY_MS - SHANGHAI_OFFSET_MS;
}

/**
 * Returns the UTC epoch milliseconds of the next Asia/Shanghai midnight (`00:00:00.000+08:00`).
 * Strictly greater than `nowMs` (at exact midnight it returns `+24h`).
 */
export function getNextShanghaiMidnightMs(nowMs: number = Date.now()): number {
  return getShanghaiDayStartMs(nowMs) + DAY_MS;
}

/**
 * Returns the UTC epoch milliseconds of the next ISO Monday `00:00:00.000+08:00`.
 * Strictly greater than `nowMs`.
 */
export function getNextShanghaiWeekStartMs(nowMs: number = Date.now()): number {
  const { isoWeekday } = getShanghaiDateParts(nowMs);
  const daysUntilNextMonday = 8 - isoWeekday;
  return getShanghaiDayStartMs(nowMs) + daysUntilNextMonday * DAY_MS;
}

/** Returns remaining milliseconds until next Asia/Shanghai midnight (`1..86_400_000`). */
export function getResetInMs(nowMs: number = Date.now()): number {
  const ms = assertFiniteMs(nowMs);
  return Math.max(1, getNextShanghaiMidnightMs(ms) - ms);
}

/** Returns the authoritative period key for a quota policy mode at `nowMs`. */
export function getPeriodKeyForMode(mode: QuotaPolicyMode, nowMs: number = Date.now()): string {
  switch (mode) {
    case 'daily_cap':
      return getShanghaiDateKey(nowMs);
    case 'weekly_cap':
      return getShanghaiWeekKey(nowMs);
    case 'unlimited':
      return 'lifetime';
  }
}
