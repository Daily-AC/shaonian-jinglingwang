import { quota } from './kit.mjs';

// Keep the displayed date, returned period and remaining quota consistent.
export function readyQuota(limits, overrides = {}) {
  const base = quota('ready');
  const activities = {};
  for (const [activityKey, remaining] of Object.entries(limits)) {
    const limit = remaining === null ? null : Math.max(1, remaining);
    activities[activityKey] = {
      activityKey, periodKey: base.displayDate, mode: remaining === null ? 'unlimited' : 'daily_cap',
      limit, remaining, usedCount: limit === null ? 0 : limit - remaining,
      voucherUsed: 0, allowVoucher: false, voucherCost: 1,
    };
  }
  return {
    ...base,
    state: {
      serverDate: base.displayDate, serverWeek: '2023-W13', serverTime: Date.now(),
      nextResetAt: '2023-03-28T16:00:00.000Z', resetInMs: base.displayResetInMs,
      doubleGrowthUntil: null, doubleGrowthActive: false, voucherBalance: 0, activities,
    },
    ...overrides,
  };
}
