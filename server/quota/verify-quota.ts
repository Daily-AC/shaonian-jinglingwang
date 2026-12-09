import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  VALID_QUOTA_ACTIVITY_KEYS,
  type AdminQuotaConfigResponse,
  type AdminQuotaConfigUpdateResponse,
  type QuotaActivityKey,
  type QuotaBatchCount,
  type QuotaBatchVoucherResponse,
  type QuotaConsumeResponse,
  type QuotaStateResponse,
  type S0CatchupClaimResponse,
  type S0CatchupMailPayload,
} from '../../shared/protocol.ts';
import {
  DAY_MS,
  DEFAULT_QUOTA_CONFIG,
  QUOTA_ACTIVITY_ORDER,
  QUOTA_RUNTIME_CONFIG_KEY,
  QuotaError,
  QuotaStore,
  S0_CATCHUP_BODY,
  S0_CATCHUP_BOUNDARY_NOTE,
  S0_CATCHUP_DOUBLE_GROWTH_DAYS,
  S0_CATCHUP_TITLE,
  S0_CATCHUP_VOUCHER_GRANT,
  createQuotaRouteHandler,
  getNextShanghaiMidnightMs,
  getNextShanghaiWeekStartMs,
  getResetInMs,
  getShanghaiDateKey,
  getShanghaiWeekKey,
  initQuotaSchema,
} from './index.ts';

interface HttpResult<T = unknown> {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: T;
}

async function httpRequest<T = unknown>(
  baseUrl: string,
  method: string,
  pathname: string,
  options: { headers?: Record<string, string>; body?: string } = {},
): Promise<HttpResult<T>> {
  const url = new URL(pathname, baseUrl);
  return await new Promise<HttpResult<T>>((resolve, reject) => {
    const req = http.request(
      url,
      {
        method,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let body: unknown;
          try {
            body = text ? JSON.parse(text) : null;
          } catch {
            body = text;
          }
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: body as T,
          });
        });
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

const checks: Array<{ name: string; fn: () => void | Promise<void> }> = [];

function check(name: string, fn: () => void | Promise<void>): void {
  checks.push({ name, fn });
}

check('UTC+8 calendar midnight rollover boundaries are TZ-independent', () => {
  // 2026-12-08 23:59:59.999+08:00 === 2026-12-08T15:59:59.999Z
  const beforeMidnight = Date.parse('2026-12-08T15:59:59.999Z');
  const exactMidnight = Date.parse('2026-12-08T16:00:00.000Z');
  const afterMidnight = Date.parse('2026-12-08T16:00:00.001Z');

  assert.equal(getShanghaiDateKey(beforeMidnight), '2026-12-08');
  assert.equal(getNextShanghaiMidnightMs(beforeMidnight), exactMidnight);
  assert.equal(getResetInMs(beforeMidnight), 1);

  assert.equal(getShanghaiDateKey(exactMidnight), '2026-12-09');
  assert.equal(getNextShanghaiMidnightMs(exactMidnight), exactMidnight + DAY_MS);
  assert.equal(getResetInMs(exactMidnight), DAY_MS);

  assert.equal(getShanghaiDateKey(afterMidnight), '2026-12-09');
  assert.equal(getResetInMs(afterMidnight), DAY_MS - 1);

  // Month & leap-year boundaries in UTC+8
  assert.equal(getShanghaiDateKey(Date.parse('2024-02-28T16:00:00.000Z')), '2024-02-29');
  assert.equal(getShanghaiDateKey(Date.parse('2024-02-29T16:00:00.000Z')), '2024-03-01');
  assert.equal(getShanghaiDateKey(Date.parse('2026-12-31T15:59:59.000Z')), '2026-12-31');
  assert.equal(getShanghaiDateKey(Date.parse('2026-12-31T16:00:00.000Z')), '2027-01-01');
});

check('UTC+8 ISO week rollover and year-boundary week keys', () => {
  // 2026-12-08 (Tue) is ISO 2026-W50
  assert.equal(getShanghaiWeekKey(Date.parse('2026-12-08T04:00:00.000Z')), '2026-W50');
  // Sunday 2026-12-13 23:59:59.999+08:00 === 2026-12-13T15:59:59.999Z
  const sunEnd = Date.parse('2026-12-13T15:59:59.999Z');
  const monStart = Date.parse('2026-12-13T16:00:00.000Z');
  assert.equal(getShanghaiWeekKey(sunEnd), '2026-W50');
  assert.equal(getShanghaiWeekKey(monStart), '2026-W51');
  assert.equal(getNextShanghaiWeekStartMs(sunEnd), monStart);
  assert.equal(getNextShanghaiWeekStartMs(monStart), monStart + 7 * DAY_MS);

  // Cross-year ISO week edge cases
  assert.equal(getShanghaiWeekKey(Date.parse('2025-12-28T16:00:00.000Z')), '2026-W01'); // Mon 2025-12-29
  assert.equal(getShanghaiWeekKey(Date.parse('2020-12-31T16:00:00.000Z')), '2020-W53'); // Fri 2021-01-01
  assert.equal(getShanghaiWeekKey(Date.parse('2026-12-31T04:00:00.000Z')), '2026-W53'); // Thu 2026-12-31
});

check('Online migration preserves pre-existing user_quota_usage table without bonus_plays', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`
      CREATE TABLE user_quota_usage (
        user_id INTEGER NOT NULL,
        activity_key TEXT NOT NULL,
        period_key TEXT NOT NULL,
        used_count INTEGER NOT NULL DEFAULT 0,
        voucher_used INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, activity_key, period_key)
      );
      INSERT INTO user_quota_usage VALUES (7, 'summon_free', '2026-12-08', 4, 0, '2026-12-08T01:00:00.000Z');
    `);
    initQuotaSchema(db);
    const store = new QuotaStore(db);
    const snap = store.getQuotaState(7, Date.parse('2026-12-08T04:00:00.000Z'));
    assert.equal(snap.activities.summon_free.usedCount, 4);
    assert.equal(snap.activities.summon_free.remaining, DEFAULT_QUOTA_CONFIG.summon_free.limit - 4);
  } finally {
    db.close();
  }
});

check('Daily and weekly rollover reset remaining without erasing past period history', () => {
  const db = new DatabaseSync(':memory:');
  try {
    let clock = Date.parse('2026-12-13T15:59:00.000Z'); // Sun 2026-12-13 23:59+08 (2026-W50)
    const store = new QuotaStore(db, { now: () => clock });

    store.consumeQuota(1, 'hotspring', 1, clock);
    store.consumeQuota(1, 'king_road_300k', 1, clock);

    assert.throws(
      () => store.consumeQuota(1, 'hotspring', 1, clock),
      (err: unknown) => err instanceof QuotaError && err.code === 'QUOTA_EXCEEDED' && err.status === 409,
    );

    // Advance 2 minutes -> Mon 2026-12-14 00:01+08 (2026-W51)
    clock = Date.parse('2026-12-13T16:01:00.000Z');
    const next = store.getQuotaState(1, clock);
    assert.equal(next.serverDate, '2026-12-14');
    assert.equal(next.serverWeek, '2026-W51');
    assert.equal(next.activities.hotspring.usedCount, 0);
    assert.equal(next.activities.hotspring.remaining, DEFAULT_QUOTA_CONFIG.hotspring.limit);
    assert.equal(next.activities.king_road_300k.usedCount, 0);
    assert.equal(next.activities.king_road_300k.remaining, DEFAULT_QUOTA_CONFIG.king_road_300k.limit);

    // Historical rows remain intact
    const rowCount = db.prepare('SELECT COUNT(*) AS c FROM user_quota_usage WHERE user_id = 1').get() as {
      c: number;
    };
    assert.equal(rowCount.c, 2);
  } finally {
    db.close();
  }
});

check('Hot runtime_config live switching (daily_cap / unlimited / weekly_cap) + TTL refresh', () => {
  const db = new DatabaseSync(':memory:');
  try {
    let clock = Date.parse('2026-12-08T08:00:00.000Z');
    const store = new QuotaStore(db, { now: () => clock, configCacheTtlMs: 1000 });

    // Consume 10 free summons (hits default daily cap of 10)
    const c1 = store.consumeQuota(10, 'summon_free', 10, clock);
    assert.equal(c1.activity.remaining, 0);
    assert.equal(c1.activity.periodKey, '2026-12-08');

    // Switch live to unlimited -> takes effect immediately (0 ms)
    store.updateQuotaConfig(
      { summon_free: { mode: 'unlimited', limit: 0, allowVoucher: true, voucherCost: 1 } },
      clock,
    );
    const sUnlim = store.getQuotaState(10, clock);
    assert.equal(sUnlim.activities.summon_free.mode, 'unlimited');
    assert.equal(sUnlim.activities.summon_free.limit, null);
    assert.equal(sUnlim.activities.summon_free.remaining, null);
    assert.equal(sUnlim.activities.summon_free.periodKey, 'lifetime');

    const cUnlim = store.consumeQuota(10, 'summon_free', 50, clock);
    assert.equal(cUnlim.consumed, 50);
    assert.equal(cUnlim.vouchersSpent, 0);
    assert.equal(cUnlim.activity.usedCount, 50);

    // Switch live to weekly_cap -> period switches to ISO week key
    store.updateQuotaConfig(
      { summon_free: { mode: 'weekly_cap', limit: 15, allowVoucher: true, voucherCost: 1 } },
      clock,
    );
    const sWeek = store.getQuotaState(10, clock);
    assert.equal(sWeek.activities.summon_free.mode, 'weekly_cap');
    assert.equal(sWeek.activities.summon_free.periodKey, '2026-W50');
    assert.equal(sWeek.activities.summon_free.remaining, 15);

    // Switch back to daily_cap -> original daily usage (10) preserved!
    store.updateQuotaConfig(
      { summon_free: { mode: 'daily_cap', limit: 12, allowVoucher: true, voucherCost: 1 } },
      clock,
    );
    const sDay = store.getQuotaState(10, clock);
    assert.equal(sDay.activities.summon_free.usedCount, 10);
    assert.equal(sDay.activities.summon_free.remaining, 2);

    // Simulate direct external SQLite edit -> picked up after 1s TTL
    const ext = {
      ...sDay.activities,
      summon_free: { mode: 'daily_cap', limit: 25, allowVoucher: true, voucherCost: 1 },
    };
    db.prepare('UPDATE runtime_config SET value_json = ? WHERE key = ?').run(
      JSON.stringify({ summon_free: ext.summon_free }),
      QUOTA_RUNTIME_CONFIG_KEY,
    );
    assert.equal(store.getQuotaState(10, clock + 200).activities.summon_free.limit, 12);
    clock += 1001;
    assert.equal(store.getQuotaState(10, clock).activities.summon_free.limit, 25);
  } finally {
    db.close();
  }
});

check('Atomic x1 / x10 / x50 voucher batch & rollback on insufficient balance', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const t = Date.parse('2026-12-08T08:00:00.000Z');
    const store = new QuotaStore(db, { now: () => t });

    // Grant 61 vouchers (enough for 50 + 10 + 1 = 61)
    assert.equal(store.grantVouchers(2, 61, t), 61);

    // Exhaust free cap (10) on summon_free
    store.consumeQuota(2, 'summon_free', 10, t);

    // Batch x50
    const b50 = store.consumeVoucherBatch(2, 'summon_free', 50, t);
    assert.equal(b50.grantedPlays, 50);
    assert.equal(b50.vouchersSpent, 50);
    assert.equal(b50.voucherBalance, 11);
    assert.equal(b50.activity.remaining, 50);
    assert.equal(b50.activity.voucherUsed, 50);

    // Batch x10
    const b10 = store.consumeVoucherBatch(2, 'summon_free', 10, t);
    assert.equal(b10.voucherBalance, 1);
    assert.equal(b10.activity.remaining, 60);

    // Attempt batch x10 with only 1 voucher -> rejected, zero partial mutation
    assert.throws(
      () => store.consumeVoucherBatch(2, 'summon_free', 10, t),
      (err: unknown) => err instanceof QuotaError && err.code === 'INSUFFICIENT_VOUCHERS',
    );
    assert.equal(store.getQuotaState(2, t).voucherBalance, 1);
    assert.equal(store.getQuotaState(2, t).activities.summon_free.remaining, 60);

    // Batch x1 consumes last voucher cleanly (balance hits 0, never negative)
    const b1 = store.consumeVoucherBatch(2, 'summon_free', 1, t);
    assert.equal(b1.voucherBalance, 0);
    assert.equal(b1.activity.remaining, 61);

    // Attempt batch x1 at 0 balance -> rejected
    assert.throws(
      () => store.consumeVoucherBatch(2, 'summon_free', 1, t),
      (err: unknown) => err instanceof QuotaError && err.code === 'INSUFFICIENT_VOUCHERS',
    );
    assert.equal(store.getQuotaState(2, t).voucherBalance, 0);

    // Invalid batch counts rejected
    for (const bad of [0, -1, 2, 5, 25, 100, 1.5]) {
      assert.throws(
        () => store.consumeVoucherBatch(2, 'summon_free', bad as QuotaBatchCount, t),
        (err: unknown) => err instanceof QuotaError && err.code === 'INVALID_COUNT',
      );
    }

    // voucherCost = 2 (king_road_300k): 3 free + 5 vouchers -> consume 10 with useVoucher must ROLLBACK!
    store.grantVouchers(2, 5, t);
    assert.throws(
      () => store.consumeQuota(2, 'king_road_300k', 10, t, true),
      (err: unknown) => err instanceof QuotaError && err.code === 'INSUFFICIENT_VOUCHERS',
    );
    const afterRollback = store.getQuotaState(2, t);
    assert.equal(afterRollback.voucherBalance, 5);
    assert.equal(afterRollback.activities.king_road_300k.usedCount, 0);
    assert.equal(afterRollback.activities.king_road_300k.remaining, 3);

    // Grant 9 more -> total 14 vouchers = 7 shortfall * 2 cost -> succeeds atomically
    store.grantVouchers(2, 9, t);
    const mixed = store.consumeQuota(2, 'king_road_300k', 10, t, true);
    assert.equal(mixed.consumed, 10);
    assert.equal(mixed.usedFree, 3);
    assert.equal(mixed.vouchersSpent, 14);
    assert.equal(mixed.voucherBalance, 0);
    assert.equal(mixed.activity.usedCount, 10);
    assert.equal(mixed.activity.remaining, 0);
    assert.equal(mixed.activity.voucherUsed, 14);

    // Refuse wasting vouchers on unlimited activity
    store.grantVouchers(2, 10, t);
    store.updateQuotaConfig(
      { ev_wheel: { mode: 'unlimited', limit: 0, allowVoucher: true, voucherCost: 1 } },
      t,
    );
    assert.throws(
      () => store.consumeVoucherBatch(2, 'ev_wheel', 1, t),
      (err: unknown) => err instanceof QuotaError && err.code === 'ACTIVITY_UNLIMITED',
    );
    assert.equal(store.getQuotaState(2, t).voucherBalance, 10);

    // Refuse when allowVoucher is false
    store.updateQuotaConfig(
      { hotspring: { mode: 'daily_cap', limit: 1, allowVoucher: false, voucherCost: 1 } },
      t,
    );
    assert.throws(
      () => store.consumeVoucherBatch(2, 'hotspring', 1, t),
      (err: unknown) => err instanceof QuotaError && err.code === 'VOUCHER_DISABLED',
    );
  } finally {
    db.close();
  }
});

check('S0 catch-up mail claim is strictly idempotent and copy passes hygiene checks', () => {
  const forbiddenMeta =
    /重逢版|重逢号|重逢之约|回忆直通车|时光博物馆|7k7k|4399|停服|关服|老玩家|原版实证|原版铁律|原版特色|狂按 F5|Web Audio|snjlw_save_v1|青木镇|内容农场|营销号|2013|2014|UTC\+8|SQLite|token|API|重构/i;
  for (const text of [S0_CATCHUP_TITLE, S0_CATCHUP_BODY, S0_CATCHUP_BOUNDARY_NOTE]) {
    assert.ok(!text.includes('**') && !text.includes('`'), `Unexpected markdown in copy: ${text}`);
    assert.ok(!forbiddenMeta.test(text), `Forbidden jargon/meta word in copy: ${text}`);
  }

  const db = new DatabaseSync(':memory:');
  try {
    const t0 = Date.parse('2026-12-08T08:00:00.000Z');
    const store = new QuotaStore(db, { now: () => t0 });

    const before = store.getCatchupMail(42);
    assert.equal(before.claimed, false);
    assert.equal(before.voucherCount, S0_CATCHUP_VOUCHER_GRANT);
    assert.equal(before.doubleGrowthDays, S0_CATCHUP_DOUBLE_GROWTH_DAYS);

    const first = store.claimCatchupMail(42, t0);
    assert.equal(first.ok, true);
    assert.equal(first.alreadyClaimed, false);
    assert.equal(first.voucherBalance, S0_CATCHUP_VOUCHER_GRANT);
    assert.equal(first.mail.claimed, true);
    const expectedUntil = new Date(t0 + S0_CATCHUP_DOUBLE_GROWTH_DAYS * DAY_MS).toISOString();
    assert.equal(first.doubleGrowthUntil, expectedUntil);

    // Spend 10 vouchers, then try claiming again twice -> balance must stay 90, no double grant!
    store.consumeVoucherBatch(42, 'summon_free', 10, t0 + 1000);
    const second = store.claimCatchupMail(42, t0 + 5000);
    const third = store.claimCatchupMail(42, t0 + 99_000);
    assert.equal(second.alreadyClaimed, true);
    assert.equal(second.voucherBalance, S0_CATCHUP_VOUCHER_GRANT - 10);
    assert.equal(second.doubleGrowthUntil, expectedUntil);
    assert.equal(third.alreadyClaimed, true);
    assert.equal(third.voucherBalance, S0_CATCHUP_VOUCHER_GRANT - 10);

    // Active before expiry, inactive after expiry
    assert.equal(store.getQuotaState(42, t0 + 13 * DAY_MS).doubleGrowthActive, true);
    assert.equal(store.getQuotaState(42, t0 + 14 * DAY_MS + 1).doubleGrowthActive, false);
  } finally {
    db.close();
  }
});

check('HTTP routes: 401 auth, fail-closed 403 admin checks, 400 validation, live switching & full flow', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-quota-verify-'));
  const dbPath = path.join(tmpDir, 'quota.sqlite');
  const db = new DatabaseSync(dbPath, { timeout: 5000 });
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');

  const prevEnvToken = process.env.SNJLW_ADMIN_TOKEN;
  const runtimeAdminSecret = crypto.randomBytes(18).toString('hex');
  const fakeWrongSecret = crypto.randomBytes(18).toString('hex');
  let clock = Date.parse('2026-12-08T15:59:50.000Z'); // 10s before UTC+8 midnight

  const store = new QuotaStore(db, { now: () => clock });
  const handleQuota = createQuotaRouteHandler({
    store,
    now: () => clock,
    getAuthUserId: (req) => {
      const uid = req.headers['x-test-user'];
      if (typeof uid !== 'string') return null;
      const n = Number(uid);
      return Number.isInteger(n) && n > 0 ? n : null;
    },
  });

  const server = http.createServer((req, res) => {
    const rawUrl = req.url ?? '/';
    const q = rawUrl.indexOf('?');
    const pathname = q >= 0 ? rawUrl.slice(0, q) : rawUrl;
    void handleQuota(req, res, pathname).then((handled) => {
      if (!handled) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'NOT_FOUND' }));
      }
    });
  });

  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // 1. Player routes reject unauthenticated calls with 401
    for (const [method, route] of [
      ['GET', '/api/quota/state'],
      ['POST', '/api/quota/consume'],
      ['POST', '/api/quota/voucher/batch'],
      ['GET', '/api/quota/catchup-mail'],
      ['POST', '/api/quota/catchup-mail/claim'],
    ] as const) {
      const r = await httpRequest(baseUrl, method, route, {
        body: method === 'POST' ? '{}' : undefined,
      });
      assert.equal(r.status, 401, `${method} ${route} should require auth`);
    }

    // 2. Admin routes fail-closed 403 when SNJLW_ADMIN_TOKEN is unset / empty / whitespace
    delete process.env.SNJLW_ADMIN_TOKEN;
    assert.equal((await httpRequest(baseUrl, 'GET', '/api/admin/config/quotas')).status, 403);
    assert.equal(
      (
        await httpRequest(baseUrl, 'GET', '/api/admin/config/quotas', {
          headers: { Authorization: `Bearer ${runtimeAdminSecret}` },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await httpRequest(baseUrl, 'PUT', '/api/admin/config/quotas', {
          headers: { 'x-admin-token': runtimeAdminSecret },
          body: JSON.stringify({ quotas: { summon_free: { mode: 'unlimited', limit: 0 } } }),
        })
      ).status,
      403,
    );

    process.env.SNJLW_ADMIN_TOKEN = '';
    assert.equal(
      (
        await httpRequest(baseUrl, 'GET', '/api/admin/config/quotas', {
          headers: { 'x-admin-token': '' },
        })
      ).status,
      403,
    );

    process.env.SNJLW_ADMIN_TOKEN = '   ';
    assert.equal(
      (
        await httpRequest(baseUrl, 'GET', '/api/admin/config/quotas', {
          headers: { Authorization: 'Bearer    ' },
        })
      ).status,
      403,
    );

    // 3. Admin routes fail-closed 403 with wrong or missing token when env is set
    process.env.SNJLW_ADMIN_TOKEN = runtimeAdminSecret;
    assert.equal((await httpRequest(baseUrl, 'GET', '/api/admin/config/quotas')).status, 403);
    assert.equal(
      (
        await httpRequest(baseUrl, 'GET', '/api/admin/config/quotas', {
          headers: { Authorization: `Bearer ${fakeWrongSecret}` },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await httpRequest(baseUrl, 'PUT', '/api/admin/config/quotas', {
          headers: { 'x-admin-token': fakeWrongSecret },
          body: JSON.stringify({ quotas: { summon_free: { mode: 'unlimited', limit: 0 } } }),
        })
      ).status,
      403,
    );

    // 4. Admin GET succeeds via Bearer and x-admin-token
    const adminGet1 = await httpRequest<AdminQuotaConfigResponse>(
      baseUrl,
      'GET',
      '/api/admin/config/quotas',
      { headers: { Authorization: `Bearer ${runtimeAdminSecret}` } },
    );
    assert.equal(adminGet1.status, 200);
    assert.equal(adminGet1.body.ok, true);
    assert.equal(adminGet1.body.quotas.summon_free.limit, DEFAULT_QUOTA_CONFIG.summon_free.limit);

    const adminGet2 = await httpRequest<AdminQuotaConfigResponse>(
      baseUrl,
      'GET',
      '/api/admin/config/quotas',
      { headers: { 'x-admin-token': runtimeAdminSecret } },
    );
    assert.equal(adminGet2.status, 200);

    // 5. Malformed PUT bodies strictly return 400
    const badPayloads = [
      '',
      'not-json',
      '[]',
      '{}',
      JSON.stringify({ quotas: {} }),
      JSON.stringify({ quotas: { unknown_key: { mode: 'daily_cap', limit: 5 } } }),
      JSON.stringify({ quotas: { summon_free: { mode: 'yearly_cap', limit: 5 } } }),
      JSON.stringify({ quotas: { summon_free: { mode: 'daily_cap', limit: -1 } } }),
      JSON.stringify({ quotas: { summon_free: { mode: 'daily_cap', limit: 3.5 } } }),
      JSON.stringify({ quotas: { summon_free: { mode: 'daily_cap', limit: 5, extra: true } } }),
      JSON.stringify({ quotas: { summon_free: { mode: 'daily_cap', limit: 5, voucherCost: 0 } } }),
      JSON.stringify({ quotas: { summon_free: { mode: 'daily_cap', limit: 5 } }, bogus: 1 }),
    ];
    for (const rawBody of badPayloads) {
      const badRes = await httpRequest(baseUrl, 'PUT', '/api/admin/config/quotas', {
        headers: { 'x-admin-token': runtimeAdminSecret, 'Content-Type': 'application/json' },
        body: rawBody,
      });
      assert.equal(badRes.status, 400, `Expected 400 for body: ${rawBody}`);
    }

    // 6. Full authenticated player flow + S0 catch-up + batch vouchers + midnight rollover + live config switch
    const playerHeaders = { 'x-test-user': '99', 'Content-Type': 'application/json' };
    const mailBefore = await httpRequest<S0CatchupMailPayload>(
      baseUrl,
      'GET',
      '/api/quota/catchup-mail',
      { headers: playerHeaders },
    );
    assert.equal(mailBefore.status, 200);
    assert.equal(mailBefore.body.claimed, false);

    const claim1 = await httpRequest<S0CatchupClaimResponse>(
      baseUrl,
      'POST',
      '/api/quota/catchup-mail/claim',
      { headers: playerHeaders },
    );
    assert.equal(claim1.status, 200);
    assert.equal(claim1.body.alreadyClaimed, false);
    assert.equal(claim1.body.voucherBalance, S0_CATCHUP_VOUCHER_GRANT);

    const claim2 = await httpRequest<S0CatchupClaimResponse>(
      baseUrl,
      'POST',
      '/api/quota/catchup-mail/claim',
      { headers: playerHeaders },
    );
    assert.equal(claim2.status, 200);
    assert.equal(claim2.body.alreadyClaimed, true);
    assert.equal(claim2.body.voucherBalance, S0_CATCHUP_VOUCHER_GRANT);

    const consumeOk = await httpRequest<QuotaConsumeResponse>(
      baseUrl,
      'POST',
      '/api/quota/consume',
      {
        headers: playerHeaders,
        body: JSON.stringify({ activityKey: 'summon_free', count: 10 }),
      },
    );
    assert.equal(consumeOk.status, 200);
    assert.equal(consumeOk.body.activity.remaining, 0);
    assert.equal(consumeOk.body.resetInMs, 10_000);

    const consumeHit = await httpRequest(baseUrl, 'POST', '/api/quota/consume', {
      headers: playerHeaders,
      body: JSON.stringify({ activityKey: 'summon_free', count: 1 }),
    });
    assert.equal(consumeHit.status, 409);

    const batchRes = await httpRequest<QuotaBatchVoucherResponse>(
      baseUrl,
      'POST',
      '/api/quota/voucher/batch',
      {
        headers: playerHeaders,
        body: JSON.stringify({ activityKey: 'summon_free', count: 50 }),
      },
    );
    assert.equal(batchRes.status, 200);
    assert.equal(batchRes.body.grantedPlays, 50);
    assert.equal(batchRes.body.voucherBalance, S0_CATCHUP_VOUCHER_GRANT - 50);
    assert.equal(batchRes.body.activity.remaining, 50);

    // Live switch summon_free -> unlimited via admin PUT
    const adminPut = await httpRequest<AdminQuotaConfigUpdateResponse>(
      baseUrl,
      'PUT',
      '/api/admin/config/quotas',
      {
        headers: { Authorization: `Bearer ${runtimeAdminSecret}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          quotas: { summon_free: { mode: 'unlimited', limit: 0, allowVoucher: true, voucherCost: 1 } },
        }),
      },
    );
    assert.equal(adminPut.status, 200);
    assert.equal(adminPut.body.quotas.summon_free.mode, 'unlimited');

    // Roll clock past UTC+8 midnight (2026-12-09 00:00:05+08)
    clock += 15_000;
    const stateAfter = await httpRequest<QuotaStateResponse>(
      baseUrl,
      'GET',
      '/api/quota/state',
      { headers: playerHeaders },
    );
    assert.equal(stateAfter.status, 200);
    assert.equal(stateAfter.body.serverDate, '2026-12-09');
    assert.equal(stateAfter.body.doubleGrowthActive, true);
    assert.equal(stateAfter.body.activities.summon_free.mode, 'unlimited');
    assert.equal(stateAfter.body.activities.summon_free.limit, null);
    assert.equal(stateAfter.body.activities.summon_free.remaining, null);
    assert.equal(stateAfter.headers['cache-control'], 'no-store');
    assert.equal(stateAfter.headers['x-content-type-options'], 'nosniff');

    // Unsupported HTTP method -> 405
    const badMethod = await httpRequest(baseUrl, 'DELETE', '/api/quota/state', {
      headers: playerHeaders,
    });
    assert.equal(badMethod.status, 405);
  } finally {
    if (prevEnvToken === undefined) {
      delete process.env.SNJLW_ADMIN_TOKEN;
    } else {
      process.env.SNJLW_ADMIN_TOKEN = prevEnvToken;
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

check('All 19 authoritative quota keys exist and non-voucher activities reject voucher batches', () => {
  const expected19: readonly QuotaActivityKey[] = [
    'summon_free',
    'hunt_feast',
    'ev_wheel',
    'hotspring',
    'king_road_300k',
    'constellation',
    'daily_signin',
    'thermometer',
    'illusion',
    'iv_upgrade',
    'nature_roll',
    'quiz_round',
    'bill_blessing',
    'flip_card',
    'dream_space',
    'monkey_gift',
    'daily_activity_chest',
    'honor_vip_sign',
    'quwan_times_star',
  ];

  assert.equal(QUOTA_ACTIVITY_ORDER.length, 19);
  assert.equal(VALID_QUOTA_ACTIVITY_KEYS.size, 19);
  assert.deepEqual([...QUOTA_ACTIVITY_ORDER], [...expected19]);

  const db = new DatabaseSync(':memory:');
  try {
    const t = Date.parse('2026-12-09T04:00:00.000Z');
    const store = new QuotaStore(db, { now: () => t });
    store.grantVouchers(77, 20, t);

    const state = store.getQuotaState(77, t);
    assert.equal(Object.keys(DEFAULT_QUOTA_CONFIG).length, 19);
    assert.equal(Object.keys(state.activities).length, 19);

    for (const key of expected19) {
      assert.ok(DEFAULT_QUOTA_CONFIG[key], `Missing DEFAULT_QUOTA_CONFIG[${key}]`);
      assert.ok(state.activities[key], `Missing state.activities[${key}]`);
      assert.equal(state.activities[key].mode, DEFAULT_QUOTA_CONFIG[key].mode);
      assert.equal(state.activities[key].limit, DEFAULT_QUOTA_CONFIG[key].limit);
      assert.equal(state.activities[key].remaining, DEFAULT_QUOTA_CONFIG[key].limit);
      assert.equal(state.activities[key].allowVoucher, DEFAULT_QUOTA_CONFIG[key].allowVoucher);
    }

    assert.equal(state.activities.quwan_times_star.mode, 'weekly_cap');
    assert.equal(state.activities.quwan_times_star.periodKey, state.serverWeek);

    const nonVoucherKeys: readonly QuotaActivityKey[] = [
      'daily_signin',
      'thermometer',
      'bill_blessing',
      'monkey_gift',
      'daily_activity_chest',
      'honor_vip_sign',
      'quwan_times_star',
    ];
    for (const key of nonVoucherKeys) {
      assert.throws(
        () => store.consumeVoucherBatch(77, key, 1, t),
        (err: unknown) => err instanceof QuotaError && err.code === 'VOUCHER_DISABLED' && err.status === 400,
      );
    }
    assert.equal(store.getQuotaState(77, t).voucherBalance, 20);

    // Verify spendVouchers atomic deduction & rejection when short
    const spent = store.spendVouchers(77, 5, t);
    assert.equal(spent.voucherBalance, 15);
    assert.throws(
      () => store.spendVouchers(77, 16, t),
      (err: unknown) => err instanceof QuotaError && err.code === 'INSUFFICIENT_VOUCHERS' && err.status === 409,
    );
    assert.equal(store.getQuotaState(77, t).voucherBalance, 15);
  } finally {
    db.close();
  }
});

let passed = 0;
for (const entry of checks) {
  await entry.fn();
  passed += 1;
  console.log(`PASS [${passed}/${checks.length}] ${entry.name}`);
}
console.log(`All ${passed}/${checks.length} quota verification checks passed.`);
