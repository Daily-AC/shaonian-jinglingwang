import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import {
  DEFAULT_QUOTA_CONFIG, initQuotaSchema, QuotaError, QuotaStore, S0_CATCHUP_BODY,
  S0_CATCHUP_BOUNDARY_NOTE, DAY_MS, WEEK_MS,
} from '../../../server/quota/index.ts';

const friday = Date.parse('2025-01-03T00:00:00+08:00');
const until = '2025-01-16T16:00:00.000Z';
const iso = (ms) => new Date(ms).toISOString();
const raw = (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return db;
};
function prepare(t, now = friday) {
  const db = raw(t);
  const store = new QuotaStore(db, { now: () => now });
  return { db, store };
}
function denied(action, status, code, message) {
  assert.throws(action, (error) => {
    assert.ok(error instanceof QuotaError);
    assert.equal(error.status, status);
    assert.equal(error.code, code);
    assert.equal(error.name, 'QuotaError');
    assert.equal(error.message, message);
    return true;
  });
}
const activity = (change = {}) => ({
  activityKey: 'summon_free', mode: 'daily_cap', periodKey: '2025-01-03', limit: 10,
  usedCount: 0, remaining: 10, voucherUsed: 0, allowVoucher: true, voucherCost: 1, ...change,
});
const quota = (change = {}) => ({
  ok: true, activityKey: 'summon_free', consumed: 1, usedFree: 1, vouchersSpent: 0,
  voucherBalance: 0, serverDate: '2025-01-03', nextResetAt: '2025-01-03T16:00:00.000Z',
  resetInMs: DAY_MS, activity: activity({ usedCount: 1, remaining: 9 }), ...change,
});

test('a pre-bonus wallet migrates in place and retains its historical usage after reopening', (t) => {
  const db = raw(t);
  db.exec(
    "CREATE TABLE user_quota_usage (user_id INTEGER,activity_key TEXT,period_key TEXT," +
    "used_count INTEGER,voucher_used INTEGER,updated_at TEXT,PRIMARY KEY (user_id,activity_key,period_key));" +
    "INSERT INTO user_quota_usage VALUES (1,'summon_free','2025-01-03',3,1,'2025-01-02T17:20:00Z')",
  );
  initQuotaSchema(db);
  const store = new QuotaStore(db);
  assert.deepEqual(store.getQuotaState(1, friday).activities.summon_free,
    activity({ usedCount: 3, voucherUsed: 1, remaining: 7 }));
  assert.equal(db.prepare('SELECT count(*) AS n FROM user_quota_usage').get().n, 1);
  assert.equal(db.prepare('SELECT bonus_plays AS n FROM user_quota_usage').get().n, 0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='idx_user_quota_usage_period'").get().n, 1);
});

test('invalid users, activities, batches and amounts cannot create usage or spend credits', (t) => {
  const { store, db } = prepare(t);
  for (const id of [0, -1, 2.5, NaN, '1']) {
    for (const run of [
      () => store.getQuotaState(id), () => store.getCatchupMail(id), () => store.claimCatchupMail(id),
      () => store.grantVouchers(id, 1), () => store.spendVouchers(id, 1),
      () => store.consumeQuota(id, 'summon_free'), () => store.consumeVoucherBatch(id, 'summon_free', 1),
    ]) denied(run, 400, 'INVALID_USER', '训练师账号信息无效');
  }
  for (const method of ['consumeQuota', 'consumeVoucherBatch']) {
    denied(() => store[method](1, 'unknown', 1), 400, 'INVALID_ACTIVITY', '未知的活动类型');
    denied(() => store[method](1, 'summon_free', 2), 400, 'INVALID_COUNT', '每次操作次数仅支持 1、10 或 50');
  }
  for (const amount of [0, -1, '1', 1.1]) {
    denied(() => store.grantVouchers(1, amount), 400, 'INVALID_AMOUNT', '发放数量必须为正整数');
    denied(() => store.spendVouchers(1, amount), 400, 'INVALID_AMOUNT', '消耗数量必须为正整数');
  }
  for (const table of ['user_quota_usage', 'user_quota_wallets', 'user_catchup_claims']) {
    assert.equal(db.prepare('SELECT count(*) AS n FROM ' + table).get().n, 0);
  }
});

test('hot configuration is cloned, expires on time and invalidates immediately on writes and clock rollback', (t) => {
  t.mock.method(Date, 'now', () => friday);
  const db = raw(t);
  const reader = new QuotaStore(db);
  const other = new QuotaStore(db, { configCacheTtlMs: 0 });
  const change = (n) => ({ summon_free: { mode: 'daily_cap', limit: n } });
  const initial = reader.getQuotaConfig();
  assert.deepEqual(initial, { updatedAt: null, quotas: DEFAULT_QUOTA_CONFIG });
  initial.quotas.summon_free.limit = 98;
  const v1 = other.updateQuotaConfig(change(12));
  assert.equal(v1.updatedAt, iso(friday));
  assert.equal(reader.getQuotaConfig(friday).quotas.summon_free.limit, 10);
  const copy = reader.getQuotaConfig(friday + 998);
  copy.quotas.summon_free.label = 'changed';
  assert.equal(reader.getQuotaConfig(friday + 999).quotas.summon_free.label, '精灵召唤阵');
  assert.deepEqual(reader.getQuotaConfig(friday + 1000), v1);
  const v2 = other.updateQuotaConfig(change(7), friday + 1100);
  assert.deepEqual(reader.getQuotaConfig(friday + 1001), v1);
  assert.deepEqual(reader.getQuotaConfig(friday + 999), v2);
  const v3 = reader.updateQuotaConfig(change(3), friday + 1200);
  assert.equal(v3.updatedAt, iso(friday + 1200));
  assert.deepEqual(reader.getQuotaConfig(friday + 1200), v3);
  assert.deepEqual(other.getQuotaConfig(), v3);
  reader.invalidateConfigCache();
  other.updateQuotaConfig(change(0));
  assert.equal(reader.getQuotaConfig().quotas.summon_free.limit, 0);
  denied(() => reader.updateQuotaConfig({}), 400, 'INVALID_CONFIG', 'quotas 至少需要包含一项活动配置');
  assert.equal(reader.getQuotaConfig().quotas.summon_free.limit, 0);
});

test('daily and weekly quotas reset independently at Shanghai midnight', (t) => {
  const { store } = prepare(t);
  const fridayState = store.getQuotaState(1);
  const { activities, ...status } = fridayState;
  assert.deepEqual(status, {
    serverDate: '2025-01-03', serverWeek: '2025-W01', isWeekend: false, serverTime: friday,
    nextResetAt: '2025-01-03T16:00:00.000Z', resetInMs: DAY_MS,
    doubleGrowthUntil: null, doubleGrowthActive: false, voucherBalance: 0,
  });
  assert.deepEqual(activities.summon_free, activity());
  assert.equal(Object.keys(activities).length, 19);
  assert.deepEqual(store.consumeQuota(1, 'summon_free'), quota());
  assert.equal(store.consumeQuota(1, 'king_road_300k').activity.remaining, 2);
  const saturday = store.getQuotaState(1, friday + DAY_MS);
  assert.equal(saturday.isWeekend, true);
  assert.equal(saturday.activities.summon_free.remaining, 10);
  assert.equal(saturday.activities.king_road_300k.remaining, 2);
  const sunday = store.getQuotaState(1, friday + 3 * DAY_MS - 1);
  assert.equal(sunday.isWeekend, true);
  assert.equal(sunday.resetInMs, 1);
  const monday = store.getQuotaState(1, friday + 3 * DAY_MS);
  assert.equal(monday.serverWeek, '2025-W02');
  assert.equal(monday.activities.king_road_300k.remaining, 3);
  assert.equal(monday.isWeekend, false);
  assert.deepEqual(store.getQuotaState(2), fridayState);
});

test('uncapped activities keep lifetime usage and reject unnecessary voucher purchases', (t) => {
  const { store } = prepare(t);
  store.updateQuotaConfig({ summon_free: { mode: 'unlimited', limit: 0 } });
  store.grantVouchers(1, 100);
  const used = store.consumeQuota(1, 'summon_free', 50, undefined, true);
  const unbounded = activity({ mode: 'unlimited', periodKey: 'lifetime', usedCount: 50, remaining: null, limit: null });
  assert.deepEqual(used, quota({ consumed: 50, usedFree: 50, voucherBalance: 100, activity: unbounded }));
  denied(() => store.consumeVoucherBatch(1, 'summon_free', 10), 400, 'ACTIVITY_UNLIMITED', '当前活动不限次数，无需消耗活动重置券');
  assert.deepEqual(store.getQuotaState(1, friday + WEEK_MS).activities.summon_free, unbounded);
  assert.equal(store.consumeQuota(1, 'summon_free', 1, friday + WEEK_MS).activity.usedCount, 51);
});

test('only the missing plays are charged, and a short wallet never causes a partial debit', (t) => {
  const { store } = prepare(t);
  assert.equal(store.grantVouchers(1, 1), 1);
  assert.equal(store.grantVouchers(1, 4), 5);
  assert.deepEqual(store.spendVouchers(1, 3), { voucherBalance: 2 });
  denied(() => store.spendVouchers(1, 3), 409, 'INSUFFICIENT_VOUCHERS', '活动重置券不足（需要 3 张）');
  denied(() => store.consumeQuota(1, 'king_road_300k', 10), 409, 'QUOTA_EXCEEDED',
    '本周可用次数不足，可使用活动重置券或等待下周一零点刷新');
  denied(() => store.consumeQuota(1, 'king_road_300k', 10, undefined, true), 409, 'INSUFFICIENT_VOUCHERS',
    '活动重置券不足（需要 14 张）');
  assert.equal(store.getQuotaState(1).voucherBalance, 2);
  assert.equal(store.grantVouchers(1, 12), 14);
  const use = store.consumeQuota(1, 'king_road_300k', 10, undefined, true);
  assert.deepEqual(use, quota({
    activityKey: 'king_road_300k', consumed: 10, usedFree: 3, vouchersSpent: 14,
    activity: activity({ activityKey: 'king_road_300k', mode: 'weekly_cap', limit: 3, periodKey: '2025-W01',
      remaining: 0, usedCount: 10, voucherUsed: 14, voucherCost: 2 }),
  }));
  assert.equal(store.getQuotaState(2).voucherBalance, 0);
});

test('exchanged bonus plays stay in their period, and purchased plays cannot be used twice', (t) => {
  const { store } = prepare(t);
  store.grantVouchers(1, 29);
  denied(() => store.consumeVoucherBatch(1, 'king_road_300k', 50), 409, 'INSUFFICIENT_VOUCHERS',
    '活动重置券不足（补充 50 次需要 100 张）');
  const exchange = store.consumeVoucherBatch(1, 'king_road_300k', 10);
  assert.deepEqual(exchange, {
    ok: true, activityKey: 'king_road_300k', grantedPlays: 10, vouchersSpent: 20, voucherBalance: 9,
    activity: activity({ activityKey: 'king_road_300k', mode: 'weekly_cap', limit: 3, periodKey: '2025-W01',
      remaining: 13, usedCount: 0, voucherUsed: 20, voucherCost: 2 }),
  });
  assert.equal(store.consumeQuota(1, 'king_road_300k', 10).usedFree, 10);
  assert.equal(store.getQuotaState(1).activities.king_road_300k.remaining, 3);
  assert.equal(store.getQuotaState(1, friday + WEEK_MS).activities.king_road_300k.remaining, 3);
  assert.equal(store.consumeQuota(1, 'summon_free', 10).activity.remaining, 0);
  denied(() => store.consumeQuota(1, 'summon_free'), 409, 'QUOTA_EXCEEDED',
    '今日可用次数不足，可使用活动重置券或等待明日零点刷新');
  assert.equal(store.consumeQuota(1, 'summon_free', 1, friday, true).voucherBalance, 8);
  assert.equal(store.getQuotaState(1).activities.summon_free.remaining, 0);
});

test('fixed opportunities reject vouchers and preserve the original wallet', (t) => {
  const { store } = prepare(t);
  store.grantVouchers(1, 100);
  for (const [key, message] of [
    ['daily_signin', '今日次数已用完，请等待明日零点刷新'],
    ['quwan_times_star', '本周次数已用完，请等待下周一零点刷新'],
  ]) {
    store.consumeQuota(1, key);
    denied(() => store.consumeQuota(1, key), 409, 'QUOTA_EXCEEDED', message);
    denied(() => store.consumeQuota(1, key, 1, friday, true), 400, 'VOUCHER_DISABLED', '当前活动暂不支持使用活动重置券');
    denied(() => store.consumeVoucherBatch(1, key, 1), 400, 'VOUCHER_DISABLED', '当前活动暂不支持使用活动重置券');
  }
  assert.equal(store.getQuotaState(1).voucherBalance, 100);
});

test('claiming the catch-up mail is idempotent; active blessing time is extended rather than reset', (t) => {
  const { db, store } = prepare(t);
  const mail = {
    mailId: 's0_catchup_v04', season: 'S0', title: 'S0 怀旧公测追赶礼', date: '2026-12-08',
    body: S0_CATCHUP_BODY, boundaryNote: S0_CATCHUP_BOUNDARY_NOTE, voucherCount: 100,
    doubleGrowthDays: 14, doubleGrowthUntil: null, claimed: false, claimedAt: null,
  };
  assert.deepEqual(store.getCatchupMail(1), mail);
  const claimed = { ...mail, claimed: true, claimedAt: iso(friday), doubleGrowthUntil: until };
  const result = { ok: true, alreadyClaimed: false, mail: claimed, voucherBalance: 100, doubleGrowthUntil: until };
  assert.deepEqual(store.claimCatchupMail(1), result);
  assert.deepEqual(store.getCatchupMail(1), claimed);
  assert.deepEqual(store.getCatchupMail(2), mail);
  store.spendVouchers(1, 1);
  db.exec("CREATE TRIGGER reject_duplicate BEFORE INSERT ON user_catchup_claims WHEN NEW.user_id=1 " +
    "BEGIN SELECT RAISE(ABORT, 'a retry must only read the original claim');END");
  assert.deepEqual(new QuotaStore(db).claimCatchupMail(1, friday + DAY_MS), {
    ...result, alreadyClaimed: true, voucherBalance: 99,
  });
  assert.equal(store.getQuotaState(1, Date.parse(until) - 1).doubleGrowthActive, true);
  assert.equal(store.getQuotaState(1, Date.parse(until)).doubleGrowthActive, false);
  for (const [id, active, extension] of [
    [2, iso(friday + 5 * DAY_MS), 5], [3, iso(friday - DAY_MS), 0], [4, 'corrupt-time', 0],
  ]) {
    db.prepare("INSERT INTO user_quota_wallets VALUES (?, 2, ?, '')").run(id, active);
    const receipt = store.claimCatchupMail(id);
    assert.equal(receipt.voucherBalance, 102);
    assert.equal(receipt.doubleGrowthUntil, iso(friday + (14 + extension) * DAY_MS));
  }
});

test('a concurrent earlier claim wins without a second grant', (t) => {
  const { db, store } = prepare(t);
  // Simulate the previous writer becoming visible at INSERT OR IGNORE.
  db.exec(
    "CREATE TRIGGER competing_claim BEFORE INSERT ON user_catchup_claims BEGIN " +
    "INSERT INTO user_catchup_claims VALUES (NEW.user_id,NEW.mail_id,100,'2025-01-16T16:00:00.000Z','2025-01-02T16:00:00.000Z');" +
    "INSERT INTO user_quota_wallets VALUES (NEW.user_id,97,'2025-01-16T16:00:00.000Z','2025-01-02T16:00:00.000Z'); END",
  );
  const seen = store.claimCatchupMail(1, friday + DAY_MS);
  assert.deepEqual(seen, {
    ok: true, alreadyClaimed: true, mail: store.getCatchupMail(1), voucherBalance: 97, doubleGrowthUntil: until,
  });
  assert.equal(seen.mail.claimedAt, iso(friday));
  assert.equal(seen.mail.claimed, true);
});

test('database failures after debiting preserve the wallet and do not hide the initiating error', (t) => {
  const { db, store } = prepare(t);
  store.grantVouchers(1, 50);
  for (const mode of ['ABORT', 'ROLLBACK']) {
    db.exec("CREATE TRIGGER refuse_usage BEFORE INSERT ON user_quota_usage BEGIN SELECT RAISE(" + mode + ", 'refused usage');END");
    assert.throws(() => store.consumeVoucherBatch(1, 'summon_free', 50), /refused usage/);
    assert.throws(() => store.consumeQuota(1, 'ev_wheel', 50, friday, true), /refused usage/);
    const state = store.getQuotaState(1);
    assert.equal(state.voucherBalance, 50);
    assert.deepEqual(state.activities.summon_free, activity());
    assert.equal(state.activities.ev_wheel.remaining, 15);
    db.exec('DROP TRIGGER refuse_usage');
  }
  assert.equal(store.consumeVoucherBatch(1, 'summon_free', 50).voucherBalance, 0);
});
