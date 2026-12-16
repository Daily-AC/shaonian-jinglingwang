import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type {
  QuotaActivityKey,
  QuotaActivityState,
  QuotaBatchCount,
  QuotaBatchVoucherResponse,
  QuotaConfigMap,
  QuotaConsumeResponse,
  QuotaStateResponse,
  S0CatchupClaimResponse,
  S0CatchupMailPayload,
} from '../../shared/protocol.ts';
import {
  DAY_MS,
  getNextShanghaiMidnightMs,
  getPeriodKeyForMode,
  getResetInMs,
  getShanghaiDateKey,
  getShanghaiDateParts,
  getShanghaiWeekKey,
} from './calendar.ts';
import {
  QUOTA_ACTIVITY_ORDER,
  QUOTA_RUNTIME_CONFIG_KEY,
  S0_CATCHUP_BODY,
  S0_CATCHUP_BOUNDARY_NOTE,
  S0_CATCHUP_DATE,
  S0_CATCHUP_DOUBLE_GROWTH_DAYS,
  S0_CATCHUP_MAIL_ID,
  S0_CATCHUP_SEASON,
  S0_CATCHUP_TITLE,
  S0_CATCHUP_VOUCHER_GRANT,
  cloneDefaultQuotaConfig,
  cloneQuotaRule,
  isQuotaActivityKey,
  isQuotaBatchCount,
  mergeStoredQuotaConfig,
  normalizeQuotaRule,
  validateAdminQuotaUpdateBody,
} from './defaults.ts';

export type QuotaErrorCode =
  | 'INVALID_USER'
  | 'INVALID_ACTIVITY'
  | 'INVALID_COUNT'
  | 'INVALID_CONFIG'
  | 'INVALID_AMOUNT'
  | 'QUOTA_EXCEEDED'
  | 'INSUFFICIENT_VOUCHERS'
  | 'VOUCHER_DISABLED'
  | 'ACTIVITY_UNLIMITED';

export class QuotaError extends Error {
  readonly status: number;
  readonly code: QuotaErrorCode;

  constructor(status: number, code: QuotaErrorCode, message: string) {
    super(message);
    this.name = 'QuotaError';
    this.status = status;
    this.code = code;
  }
}

export interface QuotaStoreOptions {
  /** Clock override returning UTC epoch ms (defaults to `Date.now`). */
  now?: () => number;
  /**
   * Read-cache TTL for `runtime_config` in milliseconds (defaults to `1000` ms
   * for second-level live switching even on external DB edits; writes via
   * `updateQuotaConfig` invalidate immediately). Set to `0` to disable caching.
   */
  configCacheTtlMs?: number;
}

interface RuntimeConfigRow {
  value_json: string;
  updated_at: string;
}

interface QuotaUsageRow {
  activity_key: string;
  period_key: string;
  used_count: number;
  voucher_used: number;
  bonus_plays: number;
}

interface WalletRow {
  voucher_balance: number;
  double_growth_until: string | null;
}

interface CatchupClaimRow {
  vouchers_granted: number;
  double_growth_until: string;
  claimed_at: string;
}

interface TableInfoRow {
  name: string;
}

interface ConfigCacheEntry {
  quotas: QuotaConfigMap;
  updatedAt: string | null;
  cachedAtMs: number;
  expiresAtMs: number;
}

/**
 * Idempotently initializes quota, hot-config, wallet, and S0 catch-up tables on a
 * `node:sqlite` `DatabaseSync` instance. Never alters existing app tables destructively.
 */
export function initQuotaSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS runtime_config (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_quota_usage (
      user_id INTEGER NOT NULL,
      activity_key TEXT NOT NULL,
      period_key TEXT NOT NULL,
      used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
      voucher_used INTEGER NOT NULL DEFAULT 0 CHECK (voucher_used >= 0),
      bonus_plays INTEGER NOT NULL DEFAULT 0 CHECK (bonus_plays >= 0),
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, activity_key, period_key)
    );
    CREATE INDEX IF NOT EXISTS idx_user_quota_usage_period
      ON user_quota_usage(period_key, activity_key);

    CREATE TABLE IF NOT EXISTS user_quota_wallets (
      user_id INTEGER PRIMARY KEY,
      voucher_balance INTEGER NOT NULL DEFAULT 0 CHECK (voucher_balance >= 0),
      double_growth_until TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_catchup_claims (
      user_id INTEGER NOT NULL,
      mail_id TEXT NOT NULL,
      vouchers_granted INTEGER NOT NULL CHECK (vouchers_granted >= 0),
      double_growth_until TEXT NOT NULL,
      claimed_at TEXT NOT NULL,
      PRIMARY KEY (user_id, mail_id)
    );
  `);

  // Additive online migration in case `user_quota_usage` was pre-created without `bonus_plays`.
  const cols = db.prepare('PRAGMA table_info(user_quota_usage)').all() as unknown as TableInfoRow[];
  if (!cols.some((col) => col.name === 'bonus_plays')) {
    db.exec('ALTER TABLE user_quota_usage ADD COLUMN bonus_plays INTEGER NOT NULL DEFAULT 0');
  }
}

function assertValidUserId(userId: number): void {
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new QuotaError(400, 'INVALID_USER', '训练师账号信息无效');
  }
}

/** Use the caller's connection so a mail claim and its credit commit together. */
export function creditVouchersInTransaction(
  db: DatabaseSync,
  userId: number,
  amount: number,
  updatedAt: string,
): number {
  assertValidUserId(userId);
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new QuotaError(400, 'INVALID_AMOUNT', '发放数量必须为正整数');
  }
  const row = db.prepare(`
    INSERT INTO user_quota_wallets (user_id, voucher_balance, double_growth_until, updated_at)
    VALUES (?, ?, NULL, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      voucher_balance = user_quota_wallets.voucher_balance + excluded.voucher_balance,
      updated_at = excluded.updated_at
    RETURNING voucher_balance
  `).get(userId, amount, updatedAt) as { voucher_balance: number } | undefined;
  if (!row) throw new Error('Voucher credit was not applied');
  return row.voucher_balance;
}

function assertValidActivityKey(activityKey: unknown): asserts activityKey is QuotaActivityKey {
  if (!isQuotaActivityKey(activityKey)) {
    throw new QuotaError(400, 'INVALID_ACTIVITY', '未知的活动类型');
  }
}

function assertValidBatchCount(count: unknown): asserts count is QuotaBatchCount {
  if (!isQuotaBatchCount(count)) {
    throw new QuotaError(400, 'INVALID_COUNT', '每次操作次数仅支持 1、10 或 50');
  }
}

function cloneConfigMap(config: QuotaConfigMap): QuotaConfigMap {
  const out = {} as QuotaConfigMap;
  for (const key of QUOTA_ACTIVITY_ORDER) {
    out[key] = cloneQuotaRule(config[key]);
  }
  return out;
}

function isDoubleGrowthActive(untilIso: string | null, nowMs: number): boolean {
  if (!untilIso) return false;
  const parsed = Date.parse(untilIso);
  return Number.isFinite(parsed) && parsed > nowMs;
}

export class QuotaStore {
  private readonly db: DatabaseSync;
  private readonly now: () => number;
  private readonly configCacheTtlMs: number;
  private configCache: ConfigCacheEntry | null = null;

  private readonly stmtGetConfig: StatementSync;
  private readonly stmtUpsertConfig: StatementSync;
  private readonly stmtGetUsage: StatementSync;
  private readonly stmtListUsageByPeriods: StatementSync;
  private readonly stmtAddUsage: StatementSync;
  private readonly stmtGetWallet: StatementSync;
  private readonly stmtDeductWalletVouchers: StatementSync;
  private readonly stmtUpsertWalletCatchup: StatementSync;
  private readonly stmtGetCatchupClaim: StatementSync;
  private readonly stmtInsertCatchupClaim: StatementSync;

  constructor(db: DatabaseSync, options: QuotaStoreOptions = {}) {
    this.db = db;
    this.now = options.now ?? Date.now;
    this.configCacheTtlMs = Math.max(0, options.configCacheTtlMs ?? 1000);

    initQuotaSchema(this.db);

    this.stmtGetConfig = this.db.prepare(
      'SELECT value_json, updated_at FROM runtime_config WHERE key = ?',
    );
    this.stmtUpsertConfig = this.db.prepare(`
      INSERT INTO runtime_config (key, value_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        value_json = excluded.value_json,
        updated_at = excluded.updated_at
    `);
    this.stmtGetUsage = this.db.prepare(`
      SELECT activity_key, period_key, used_count, voucher_used, bonus_plays
      FROM user_quota_usage
      WHERE user_id = ? AND activity_key = ? AND period_key = ?
    `);
    this.stmtListUsageByPeriods = this.db.prepare(`
      SELECT activity_key, period_key, used_count, voucher_used, bonus_plays
      FROM user_quota_usage
      WHERE user_id = ? AND period_key IN (?, ?, ?)
    `);
    this.stmtAddUsage = this.db.prepare(`
      INSERT INTO user_quota_usage (
        user_id, activity_key, period_key, used_count, voucher_used, bonus_plays, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, activity_key, period_key) DO UPDATE SET
        used_count = user_quota_usage.used_count + excluded.used_count,
        voucher_used = user_quota_usage.voucher_used + excluded.voucher_used,
        bonus_plays = user_quota_usage.bonus_plays + excluded.bonus_plays,
        updated_at = excluded.updated_at
    `);
    this.stmtGetWallet = this.db.prepare(
      'SELECT voucher_balance, double_growth_until FROM user_quota_wallets WHERE user_id = ?',
    );
    this.stmtDeductWalletVouchers = this.db.prepare(`
      UPDATE user_quota_wallets
      SET voucher_balance = voucher_balance - ?, updated_at = ?
      WHERE user_id = ? AND voucher_balance >= ?
    `);
    this.stmtUpsertWalletCatchup = this.db.prepare(`
      INSERT INTO user_quota_wallets (user_id, voucher_balance, double_growth_until, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        voucher_balance = user_quota_wallets.voucher_balance + excluded.voucher_balance,
        double_growth_until = excluded.double_growth_until,
        updated_at = excluded.updated_at
    `);
    this.stmtGetCatchupClaim = this.db.prepare(`
      SELECT vouchers_granted, double_growth_until, claimed_at
      FROM user_catchup_claims
      WHERE user_id = ? AND mail_id = ?
    `);
    this.stmtInsertCatchupClaim = this.db.prepare(`
      INSERT OR IGNORE INTO user_catchup_claims (
        user_id, mail_id, vouchers_granted, double_growth_until, claimed_at
      )
      VALUES (?, ?, ?, ?, ?)
    `);
  }

  /** Clears the in-memory `runtime_config` read cache immediately. */
  invalidateConfigCache(): void {
    this.configCache = null;
  }

  private runInImmediateTransaction<T>(fn: () => T, assertSessionActive?: () => void): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      assertSessionActive?.();
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure when SQLite has already aborted the transaction.
      }
      throw err;
    }
  }

  private readConfigFromDb(): { quotas: QuotaConfigMap; updatedAt: string | null } {
    const row = this.stmtGetConfig.get(QUOTA_RUNTIME_CONFIG_KEY) as RuntimeConfigRow | undefined;
    if (!row) {
      return { quotas: cloneDefaultQuotaConfig(), updatedAt: null };
    }
    return {
      quotas: mergeStoredQuotaConfig(row.value_json),
      updatedAt: row.updated_at,
    };
  }

  /** Reads current hot-configurable quota rules (cached briefly; invalidated on write). */
  getQuotaConfig(nowMs: number = this.now()): { quotas: QuotaConfigMap; updatedAt: string | null } {
    if (
      this.configCacheTtlMs > 0 &&
      this.configCache &&
      nowMs >= this.configCache.cachedAtMs &&
      nowMs < this.configCache.expiresAtMs
    ) {
      return {
        quotas: cloneConfigMap(this.configCache.quotas),
        updatedAt: this.configCache.updatedAt,
      };
    }
    const fresh = this.readConfigFromDb();
    if (this.configCacheTtlMs > 0) {
      this.configCache = {
        quotas: cloneConfigMap(fresh.quotas),
        updatedAt: fresh.updatedAt,
        cachedAtMs: nowMs,
        expiresAtMs: nowMs + this.configCacheTtlMs,
      };
    }
    return fresh;
  }

  /** Atomically merges and persists a validated quota config update, invalidating cache immediately. */
  updateQuotaConfig(
    patch: Partial<QuotaConfigMap>,
    nowMs: number = this.now(),
  ): { quotas: QuotaConfigMap; updatedAt: string } {
    const checked = validateAdminQuotaUpdateBody({ quotas: patch });
    if (!checked.ok) {
      throw new QuotaError(400, checked.error, checked.message);
    }

    const updatedAt = new Date(nowMs).toISOString();
    const nextConfig = this.runInImmediateTransaction(() => {
      const current = this.readConfigFromDb().quotas;
      const merged = cloneConfigMap(current);
      for (const key of QUOTA_ACTIVITY_ORDER) {
        const nextRule = checked.patch[key];
        if (nextRule) {
          merged[key] = cloneQuotaRule(nextRule);
        }
      }
      this.stmtUpsertConfig.run(QUOTA_RUNTIME_CONFIG_KEY, JSON.stringify(merged), updatedAt);
      return merged;
    });

    this.invalidateConfigCache();
    return { quotas: nextConfig, updatedAt };
  }

  private readWallet(userId: number): WalletRow {
    const row = this.stmtGetWallet.get(userId) as WalletRow | undefined;
    return row ?? { voucher_balance: 0, double_growth_until: null };
  }

  private readUsage(userId: number, activityKey: QuotaActivityKey, periodKey: string): QuotaUsageRow {
    const row = this.stmtGetUsage.get(userId, activityKey, periodKey) as QuotaUsageRow | undefined;
    return (
      row ?? {
        activity_key: activityKey,
        period_key: periodKey,
        used_count: 0,
        voucher_used: 0,
        bonus_plays: 0,
      }
    );
  }

  private buildActivityState(
    activityKey: QuotaActivityKey,
    config: QuotaConfigMap,
    usage: QuotaUsageRow,
    periodKey: string,
  ): QuotaActivityState {
    const rule = normalizeQuotaRule(activityKey, config[activityKey]);
    if (rule.mode === 'unlimited') {
      return {
        activityKey,
        mode: rule.mode,
        periodKey,
        limit: null,
        usedCount: usage.used_count,
        remaining: null,
        voucherUsed: usage.voucher_used,
        allowVoucher: rule.allowVoucher,
        voucherCost: rule.voucherCost,
      };
    }
    const remaining = Math.max(0, rule.limit + usage.bonus_plays - usage.used_count);
    return {
      activityKey,
      mode: rule.mode,
      periodKey,
      limit: rule.limit,
      usedCount: usage.used_count,
      remaining,
      voucherUsed: usage.voucher_used,
      allowVoucher: rule.allowVoucher,
      voucherCost: rule.voucherCost,
    };
  }

  /** Returns the authoritative Asia/Shanghai calendar and per-activity quota snapshot for a user. */
  getQuotaState(userId: number, nowMs: number = this.now()): QuotaStateResponse {
    assertValidUserId(userId);
    const { quotas } = this.getQuotaConfig(nowMs);
    const wallet = this.readWallet(userId);
    const serverDate = getShanghaiDateKey(nowMs);
    const serverWeek = getShanghaiWeekKey(nowMs);
    const { isoWeekday } = getShanghaiDateParts(nowMs);
    const isWeekend = isoWeekday === 6 || isoWeekday === 7;
    const nextResetMs = getNextShanghaiMidnightMs(nowMs);
    const resetInMs = getResetInMs(nowMs);

    const uniquePeriods = new Set<string>();
    const periodByKey = new Map<QuotaActivityKey, string>();
    for (const key of QUOTA_ACTIVITY_ORDER) {
      const rule = quotas[key];
      const periodKey = getPeriodKeyForMode(rule.mode, nowMs);
      periodByKey.set(key, periodKey);
      uniquePeriods.add(periodKey);
    }

    const periodList = Array.from(uniquePeriods);
    const p0 = periodList[0] ?? serverDate;
    const p1 = periodList[1] ?? p0;
    const p2 = periodList[2] ?? p0;

    // Fetch all active period usage rows for this user in a single indexed SQL query
    // instead of 19 separate per-activity roundtrips.
    const usageRows = this.stmtListUsageByPeriods.all(userId, p0, p1, p2) as unknown as QuotaUsageRow[];
    const usageMap = new Map<string, QuotaUsageRow>();
    for (const row of usageRows) {
      usageMap.set(`${row.activity_key}\0${row.period_key}`, row);
    }

    const activities = {} as Record<QuotaActivityKey, QuotaActivityState>;
    for (const key of QUOTA_ACTIVITY_ORDER) {
      const periodKey = periodByKey.get(key) ?? serverDate;
      const usage: QuotaUsageRow = usageMap.get(`${key}\0${periodKey}`) ?? {
        activity_key: key,
        period_key: periodKey,
        used_count: 0,
        voucher_used: 0,
        bonus_plays: 0,
      };
      activities[key] = this.buildActivityState(key, quotas, usage, periodKey);
    }

    return {
      serverDate,
      serverWeek,
      isWeekend,
      serverTime: nowMs,
      nextResetAt: new Date(nextResetMs).toISOString(),
      resetInMs,
      doubleGrowthUntil: wallet.double_growth_until,
      doubleGrowthActive: isDoubleGrowthActive(wallet.double_growth_until, nowMs),
      voucherBalance: wallet.voucher_balance,
      activities,
    };
  }

  /**
   * Atomically consumes activity plays (`1 | 10 | 50`).
   * - In `unlimited` mode, always succeeds with `vouchersSpent = 0`.
   * - In `daily_cap` / `weekly_cap`, consumes available plays (base cap + voucher-granted plays).
   * - When `useVoucher` is `true` and available plays are short, atomically deducts the required
   *   reset vouchers inside the same `BEGIN IMMEDIATE` transaction (never allowing negative balance
   *   or partial writes on failure).
   */
  consumeQuota(
    userId: number,
    activityKey: QuotaActivityKey,
    count: QuotaBatchCount = 1,
    nowMs: number = this.now(),
    useVoucher = false,
    opts?: { assertSessionActive?: () => void },
  ): QuotaConsumeResponse {
    assertValidUserId(userId);
    assertValidActivityKey(activityKey);
    assertValidBatchCount(count);

    const updatedAt = new Date(nowMs).toISOString();
    const serverDate = getShanghaiDateKey(nowMs);
    const nextResetMs = getNextShanghaiMidnightMs(nowMs);
    const resetInMs = getResetInMs(nowMs);

    return this.runInImmediateTransaction(() => {
      const { quotas } = this.readConfigFromDb();
      const rule = normalizeQuotaRule(activityKey, quotas[activityKey]);
      const periodKey = getPeriodKeyForMode(rule.mode, nowMs);
      const usage = this.readUsage(userId, activityKey, periodKey);

      if (rule.mode === 'unlimited') {
        this.stmtAddUsage.run(userId, activityKey, periodKey, count, 0, 0, updatedAt);
        const nextUsage = this.readUsage(userId, activityKey, periodKey);
        const wallet = this.readWallet(userId);
        return {
          ok: true,
          activityKey,
          consumed: count,
          usedFree: count,
          vouchersSpent: 0,
          voucherBalance: wallet.voucher_balance,
          activity: this.buildActivityState(activityKey, quotas, nextUsage, periodKey),
          serverDate,
          nextResetAt: new Date(nextResetMs).toISOString(),
          resetInMs,
        };
      }

      const available = Math.max(0, rule.limit + usage.bonus_plays - usage.used_count);
      const usedFree = Math.min(available, count);
      const shortfall = count - usedFree;
      let vouchersSpent = 0;

      if (shortfall > 0) {
        if (!useVoucher) {
          const resetHint = rule.mode === 'weekly_cap' ? '下周一零点刷新' : '明日零点刷新';
          const periodLabel = rule.mode === 'weekly_cap' ? '本周' : '今日';
          const message = rule.allowVoucher
            ? `${periodLabel}可用次数不足，可使用活动重置券或等待${resetHint}`
            : `${periodLabel}次数已用完，请等待${resetHint}`;
          throw new QuotaError(409, 'QUOTA_EXCEEDED', message);
        }
        if (!rule.allowVoucher) {
          throw new QuotaError(400, 'VOUCHER_DISABLED', '当前活动暂不支持使用活动重置券');
        }
        vouchersSpent = shortfall * rule.voucherCost;
        const deducted = this.stmtDeductWalletVouchers.run(
          vouchersSpent,
          updatedAt,
          userId,
          vouchersSpent,
        );
        if (Number(deducted.changes) !== 1) {
          throw new QuotaError(
            409,
            'INSUFFICIENT_VOUCHERS',
            `活动重置券不足（需要 ${vouchersSpent} 张）`,
          );
        }
      }

      this.stmtAddUsage.run(
        userId,
        activityKey,
        periodKey,
        count,
        vouchersSpent,
        shortfall,
        updatedAt,
      );

      const nextUsage = this.readUsage(userId, activityKey, periodKey);
      const wallet = this.readWallet(userId);
      return {
        ok: true,
        activityKey,
        consumed: count,
        usedFree,
        vouchersSpent,
        voucherBalance: wallet.voucher_balance,
        activity: this.buildActivityState(activityKey, quotas, nextUsage, periodKey),
        serverDate,
        nextResetAt: new Date(nextResetMs).toISOString(),
        resetInMs,
      };
    }, opts?.assertSessionActive);
  }

  /**
   * Atomically exchanges reset vouchers for `1 | 10 | 50` extra plays on `activityKey`
   * in the current UTC+8 period (`daily_cap` or `weekly_cap`).
   * Refuses `unlimited` activities so players cannot accidentally waste vouchers.
   */
  consumeVoucherBatch(
    userId: number,
    activityKey: QuotaActivityKey,
    count: QuotaBatchCount,
    nowMs: number = this.now(),
    opts?: { assertSessionActive?: () => void },
  ): QuotaBatchVoucherResponse {
    assertValidUserId(userId);
    assertValidActivityKey(activityKey);
    assertValidBatchCount(count);

    const updatedAt = new Date(nowMs).toISOString();

    return this.runInImmediateTransaction(() => {
      const { quotas } = this.readConfigFromDb();
      const rule = normalizeQuotaRule(activityKey, quotas[activityKey]);
      if (rule.mode === 'unlimited') {
        throw new QuotaError(400, 'ACTIVITY_UNLIMITED', '当前活动不限次数，无需消耗活动重置券');
      }
      if (!rule.allowVoucher) {
        throw new QuotaError(400, 'VOUCHER_DISABLED', '当前活动暂不支持使用活动重置券');
      }

      const vouchersSpent = count * rule.voucherCost;
      const deducted = this.stmtDeductWalletVouchers.run(
        vouchersSpent,
        updatedAt,
        userId,
        vouchersSpent,
      );
      if (Number(deducted.changes) !== 1) {
        throw new QuotaError(
          409,
          'INSUFFICIENT_VOUCHERS',
          `活动重置券不足（补充 ${count} 次需要 ${vouchersSpent} 张）`,
        );
      }

      const periodKey = getPeriodKeyForMode(rule.mode, nowMs);
      this.stmtAddUsage.run(userId, activityKey, periodKey, 0, vouchersSpent, count, updatedAt);

      const nextUsage = this.readUsage(userId, activityKey, periodKey);
      const wallet = this.readWallet(userId);
      return {
        ok: true,
        activityKey,
        grantedPlays: count,
        vouchersSpent,
        voucherBalance: wallet.voucher_balance,
        activity: this.buildActivityState(activityKey, quotas, nextUsage, periodKey),
      };
    }, opts?.assertSessionActive);
  }

  /** Atomically credits positive integer reset vouchers to a user wallet and returns the new balance. */
  grantVouchers(userId: number, amount: number, nowMs: number = this.now()): number {
    const updatedAt = new Date(nowMs).toISOString();
    return this.runInImmediateTransaction(() =>
      creditVouchersInTransaction(this.db, userId, amount, updatedAt),
    );
  }

  /** Atomically deducts positive integer reset vouchers from a user wallet, throwing 409 if short. */
  spendVouchers(
    userId: number,
    amount: number,
    nowMs: number = this.now(),
    opts?: { assertSessionActive?: () => void },
  ): { voucherBalance: number } {
    assertValidUserId(userId);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new QuotaError(400, 'INVALID_AMOUNT', '消耗数量必须为正整数');
    }
    const updatedAt = new Date(nowMs).toISOString();
    return this.runInImmediateTransaction(() => {
      const deducted = this.stmtDeductWalletVouchers.run(amount, updatedAt, userId, amount);
      if (Number(deducted.changes) !== 1) {
        throw new QuotaError(
          409,
          'INSUFFICIENT_VOUCHERS',
          `活动重置券不足（需要 ${amount} 张）`,
        );
      }
      return { voucherBalance: this.readWallet(userId).voucher_balance };
    }, opts?.assertSessionActive);
  }

  private buildCatchupPayload(claim: CatchupClaimRow | undefined): S0CatchupMailPayload {
    return {
      mailId: S0_CATCHUP_MAIL_ID,
      season: S0_CATCHUP_SEASON,
      title: S0_CATCHUP_TITLE,
      date: S0_CATCHUP_DATE,
      body: S0_CATCHUP_BODY,
      voucherCount: S0_CATCHUP_VOUCHER_GRANT,
      doubleGrowthDays: S0_CATCHUP_DOUBLE_GROWTH_DAYS,
      doubleGrowthUntil: claim ? claim.double_growth_until : null,
      boundaryNote: S0_CATCHUP_BOUNDARY_NOTE,
      claimed: Boolean(claim),
      claimedAt: claim ? claim.claimed_at : null,
    };
  }

  /** Returns the one-time 「S0 怀旧公测追赶礼」 system mail status for `userId`. */
  getCatchupMail(userId: number): S0CatchupMailPayload {
    assertValidUserId(userId);
    const claim = this.stmtGetCatchupClaim.get(userId, S0_CATCHUP_MAIL_ID) as
      | CatchupClaimRow
      | undefined;
    return this.buildCatchupPayload(claim);
  }

  /**
   * Strictly idempotent one-time claim of 「S0 怀旧公测追赶礼」.
   * First call credits `S0_CATCHUP_VOUCHER_GRANT` reset vouchers and activates/extends
   * the 14-day double growth blessing. Subsequent calls return `alreadyClaimed: true`
   * with zero duplicate grants.
   */
  claimCatchupMail(
    userId: number,
    nowMs: number = this.now(),
    opts?: { assertSessionActive?: () => void },
  ): S0CatchupClaimResponse {
    assertValidUserId(userId);
    const claimedAt = new Date(nowMs).toISOString();

    return this.runInImmediateTransaction(() => {
      const existing = this.stmtGetCatchupClaim.get(userId, S0_CATCHUP_MAIL_ID) as
        | CatchupClaimRow
        | undefined;
      if (existing) {
        const wallet = this.readWallet(userId);
        return {
          ok: true,
          alreadyClaimed: true,
          mail: this.buildCatchupPayload(existing),
          voucherBalance: wallet.voucher_balance,
          doubleGrowthUntil: wallet.double_growth_until,
        };
      }

      const walletBefore = this.readWallet(userId);
      const existingUntilMs = walletBefore.double_growth_until
        ? Date.parse(walletBefore.double_growth_until)
        : Number.NaN;
      const baseMs =
        Number.isFinite(existingUntilMs) && existingUntilMs > nowMs ? existingUntilMs : nowMs;
      const doubleGrowthUntil = new Date(
        baseMs + S0_CATCHUP_DOUBLE_GROWTH_DAYS * DAY_MS,
      ).toISOString();

      const inserted = this.stmtInsertCatchupClaim.run(
        userId,
        S0_CATCHUP_MAIL_ID,
        S0_CATCHUP_VOUCHER_GRANT,
        doubleGrowthUntil,
        claimedAt,
      );

      if (Number(inserted.changes) !== 1) {
        const raced = this.stmtGetCatchupClaim.get(userId, S0_CATCHUP_MAIL_ID) as
          | CatchupClaimRow
          | undefined;
        const wallet = this.readWallet(userId);
        return {
          ok: true,
          alreadyClaimed: true,
          mail: this.buildCatchupPayload(raced),
          voucherBalance: wallet.voucher_balance,
          doubleGrowthUntil: wallet.double_growth_until,
        };
      }

      this.stmtUpsertWalletCatchup.run(
        userId,
        S0_CATCHUP_VOUCHER_GRANT,
        doubleGrowthUntil,
        claimedAt,
      );

      const walletAfter = this.readWallet(userId);
      return {
        ok: true,
        alreadyClaimed: false,
        mail: this.buildCatchupPayload({
          vouchers_granted: S0_CATCHUP_VOUCHER_GRANT,
          double_growth_until: doubleGrowthUntil,
          claimed_at: claimedAt,
        }),
        voucherBalance: walletAfter.voucher_balance,
        doubleGrowthUntil: walletAfter.double_growth_until,
      };
    }, opts?.assertSessionActive);
  }
}
