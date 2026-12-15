import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  QUOTA_RUNTIME_CONFIG_KEY, DEFAULT_QUOTA_CONFIG, QUOTA_ACTIVITY_ORDER, VALID_QUOTA_BATCH_COUNTS,
  MAX_QUOTA_LIMIT, MAX_VOUCHER_COST, MAX_RULE_LABEL_LENGTH, cloneQuotaRule, cloneDefaultQuotaConfig,
  isQuotaActivityKey, isQuotaBatchCount, isQuotaPolicyMode, normalizeQuotaRule, validateAdminQuotaUpdateBody,
  mergeStoredQuotaConfig, S0_CATCHUP_MAIL_ID, S0_CATCHUP_SEASON, S0_CATCHUP_TITLE, S0_CATCHUP_DATE,
  S0_CATCHUP_VOUCHER_GRANT, S0_CATCHUP_DOUBLE_GROWTH_DAYS, S0_CATCHUP_BODY, S0_CATCHUP_BOUNDARY_NOTE,
} from '../../../server/quota/defaults.ts';

const daily = { mode: 'daily_cap', limit: 10 };
const patch = (rule) => validateAdminQuotaUpdateBody({ quotas: { summon_free: rule } });
const invalid = (message) => ({ ok: false, error: 'INVALID_CONFIG', message });

test('the published rates and weekly exceptions agree with the activity order', () => {
  const rates = [
    ['summon_free', 10], ['hunt_feast', 20], ['ev_wheel', 15], ['hotspring', 1],
    ['king_road_300k', 3], ['constellation', 3], ['daily_signin', 1], ['thermometer', 1],
    ['illusion', 3], ['iv_upgrade', 5], ['nature_roll', 3], ['quiz_round', 3], ['bill_blessing', 1],
    ['flip_card', 4], ['dream_space', 3], ['monkey_gift', 10], ['daily_activity_chest', 4],
    ['honor_vip_sign', 1], ['quwan_times_star', 1],
  ];
  const fixed = new Set([
    'daily_signin', 'thermometer', 'bill_blessing', 'monkey_gift',
    'daily_activity_chest', 'honor_vip_sign', 'quwan_times_star',
  ]);
  assert.equal(QUOTA_RUNTIME_CONFIG_KEY, 'quotas');
  assert.deepEqual(QUOTA_ACTIVITY_ORDER, rates.map(([id]) => id));
  assert.deepEqual(Object.keys(DEFAULT_QUOTA_CONFIG), QUOTA_ACTIVITY_ORDER);
  for (const [id, cap] of rates) {
    const rule = DEFAULT_QUOTA_CONFIG[id];
    assert.equal(isQuotaActivityKey(id), true);
    assert.equal(rule.limit, cap);
    assert.equal(rule.mode, ['king_road_300k', 'quwan_times_star'].includes(id) ? 'weekly_cap' : 'daily_cap');
    assert.equal(rule.allowVoucher, !fixed.has(id));
    assert.equal(rule.voucherCost, id === 'king_road_300k' ? 2 : 1);
    assert.match(rule.label, /[\u4e00-\u9fff]/);
  }
  assert.deepEqual(validateAdminQuotaUpdateBody({ quotas: DEFAULT_QUOTA_CONFIG }), { ok: true, patch: DEFAULT_QUOTA_CONFIG });
});

test('only supported activities, policies and batch counts enter the store', () => {
  assert.deepEqual([...VALID_QUOTA_BATCH_COUNTS], [1, 10, 50]);
  for (const n of [1, 10, 50]) assert.equal(isQuotaBatchCount(n), true);
  for (const mode of ['daily_cap', 'weekly_cap', 'unlimited']) assert.equal(isQuotaPolicyMode(mode), true);
  for (const bad of ['1', 1.1, 0, -1, true, [], {}, null, undefined, 'daily', 'toString', 'unknown', NaN]) {
    assert.equal(isQuotaActivityKey(bad), false);
    assert.equal(isQuotaPolicyMode(bad), false);
    assert.equal(isQuotaBatchCount(bad), false);
  }
});

test('a missing optional field uses the selected activity defaults, without sharing mutable rules', () => {
  const copy = cloneDefaultQuotaConfig();
  assert.deepEqual(copy, DEFAULT_QUOTA_CONFIG);
  copy.daily_signin.limit = 99;
  assert.equal(cloneDefaultQuotaConfig().daily_signin.limit, 1);
  assert.deepEqual(cloneQuotaRule(daily), { ...daily, label: undefined, allowVoucher: true, voucherCost: 1 });
  assert.deepEqual(normalizeQuotaRule('daily_signin', { ...daily, label: '  ' }), {
    ...daily, label: '每日签到礼', allowVoucher: false, voucherCost: 1,
  });
  assert.deepEqual(normalizeQuotaRule('king_road_300k', daily), {
    ...daily, label: '精灵王之路历练', allowVoucher: true, voucherCost: 2,
  });
  const custom = { ...daily, label: ' x' + '中'.repeat(60), allowVoucher: false, voucherCost: 3 };
  assert.deepEqual(normalizeQuotaRule('summon_free', custom), { ...custom, label: 'x' + '中'.repeat(47) });
  assert.deepEqual(cloneQuotaRule(custom), custom);

  // A newly registered activity can have only its required mode and limit.
  const original = DEFAULT_QUOTA_CONFIG.summon_free;
  try {
    DEFAULT_QUOTA_CONFIG.summon_free = { ...daily };
    const minimal = { ...daily, label: 'summon_free', allowVoucher: true, voucherCost: 1 };
    assert.deepEqual(normalizeQuotaRule('summon_free', daily), minimal);
    assert.deepEqual(patch(daily), { ok: true, patch: { summon_free: minimal } });
  } finally {
    DEFAULT_QUOTA_CONFIG.summon_free = original;
  }
});

test('reject unknown fields and malformed structures rather than accepting a partial update', () => {
  const parse = validateAdminQuotaUpdateBody;
  for (const body of [null, false, 3, 'yes', []]) {
    assert.deepEqual(parse(body), invalid('请求体必须为 JSON 对象'));
  }
  for (const quotas of [undefined, null, [], false, 1, 'yes']) {
    assert.deepEqual(parse({ quotas }), invalid('缺少有效的 quotas 配置对象'));
  }
  assert.deepEqual(parse({ quotas: {} }), invalid('quotas 至少需要包含一项活动配置'));
  assert.deepEqual(parse({ quotas: { summon_free: daily }, extra: true }), invalid('不支持的顶层字段: extra'));
  assert.deepEqual(parse({ quotas: { summon_free: daily, unknown: daily } }), invalid('未知的活动键: unknown'));
  for (const rule of [null, false, 'x', []]) assert.deepEqual(patch(rule), invalid('活动 summon_free 的规则必须是对象'));
  assert.deepEqual(patch({ ...daily, reset: true }), invalid('活动 summon_free 包含不支持的字段: reset'));
  assert.deepEqual(patch({ ...daily, mode: 'permanent' }), invalid('活动 summon_free 的 mode 必须为 unlimited、daily_cap 或 weekly_cap'));
});

test('policy limits, voucher charges and trimmed labels are checked at both boundaries', () => {
  assert.equal(MAX_QUOTA_LIMIT, 100_000);
  assert.equal(MAX_VOUCHER_COST, 1_000);
  assert.equal(MAX_RULE_LABEL_LENGTH, 48);
  for (const limit of [undefined, null, '2', -1, 1.5, 100_001, Infinity]) {
    assert.deepEqual(patch({ ...daily, limit }), invalid('活动 summon_free 的 limit 必须为 0 到 100000 之间的整数'));
  }
  for (const voucherCost of [null, '2', 0, 1.5, 1_001, Infinity]) {
    assert.deepEqual(patch({ ...daily, voucherCost }), invalid('活动 summon_free 的 voucherCost 必须为 1 到 1000 之间的整数'));
  }
  for (const label of ['', '  ', '灯'.repeat(49)]) {
    assert.deepEqual(patch({ ...daily, label }), invalid('活动 summon_free 的 label 长度必须为 1 到 48 字'));
  }
  assert.deepEqual(patch({ ...daily, label: false }), invalid('活动 summon_free 的 label 必须是字符串'));
  assert.deepEqual(patch({ ...daily, allowVoucher: 1 }), invalid('活动 summon_free 的 allowVoucher 必须是布尔值'));
  for (const rule of [
    { mode: 'unlimited', limit: 0, label: 'A', allowVoucher: false, voucherCost: 1 },
    { mode: 'weekly_cap', limit: 100_000, label: '灯'.repeat(48), allowVoucher: true, voucherCost: 1_000 },
  ]) {
    assert.deepEqual(patch({ ...rule, label: ' ' + rule.label + ' ' }), { ok: true, patch: { summon_free: rule } });
  }
});

test('loading corrupt configuration keeps valid rules and defaults only malformed activities', () => {
  for (const raw of ['{', '', 'null', '[]', '42', 'false', '{}']) {
    assert.deepEqual(mergeStoredQuotaConfig(raw), DEFAULT_QUOTA_CONFIG);
  }
  const override = { mode: 'unlimited', limit: 0, label: '周末', allowVoucher: false, voucherCost: 5 };
  const data = { summon_free: override, daily_signin: { ...daily, limit: -4 }, unknown: daily };
  const merged = mergeStoredQuotaConfig(JSON.stringify(data));
  assert.deepEqual(merged, { ...DEFAULT_QUOTA_CONFIG, summon_free: override });
  merged.summon_free.limit = 99;
  assert.equal(DEFAULT_QUOTA_CONFIG.summon_free.limit, 10);
});

test('the seasonal mail promises the same grant and duration as the actual award', () => {
  assert.equal(S0_CATCHUP_MAIL_ID, 's0_catchup_v04');
  assert.equal(S0_CATCHUP_SEASON, 'S0');
  assert.equal(S0_CATCHUP_TITLE, 'S0 怀旧公测追赶礼');
  assert.equal(S0_CATCHUP_DATE, '2026-12-08');
  assert.equal(S0_CATCHUP_VOUCHER_GRANT, 100);
  assert.equal(S0_CATCHUP_DOUBLE_GROWTH_DAYS, 14);
  assert.ok(S0_CATCHUP_BODY.includes(S0_CATCHUP_VOUCHER_GRANT + ' 张活动重置券'));
  assert.ok(S0_CATCHUP_BODY.includes(S0_CATCHUP_DOUBLE_GROWTH_DAYS + ' 天的双倍成长'));
  assert.match(S0_CATCHUP_BOUNDARY_NOTE, /完整保留/);
});
