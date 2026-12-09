import {
  VALID_QUOTA_ACTIVITY_KEYS,
  VALID_QUOTA_POLICY_MODES,
  type QuotaActivityKey,
  type QuotaBatchCount,
  type QuotaConfigMap,
  type QuotaPolicyMode,
  type QuotaRuleConfig,
} from '../../shared/protocol.ts';

export const QUOTA_RUNTIME_CONFIG_KEY = 'quotas';

export const QUOTA_ACTIVITY_ORDER: readonly QuotaActivityKey[] = [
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
] as const;

export const VALID_QUOTA_BATCH_COUNTS: ReadonlySet<QuotaBatchCount> = new Set<QuotaBatchCount>([
  1,
  10,
  50,
]);

export const MAX_QUOTA_LIMIT = 100_000;
export const MAX_VOUCHER_COST = 1_000;
export const MAX_RULE_LABEL_LENGTH = 48;

const ALLOWED_RULE_KEYS: ReadonlySet<string> = new Set([
  'mode',
  'limit',
  'label',
  'allowVoucher',
  'voucherCost',
]);

/**
 * Balanced default quota policy aligned with classic daily/weekly pacing.
 * Every rule can be hot-switched at runtime via `PUT /api/admin/config/quotas`.
 */
export const DEFAULT_QUOTA_CONFIG: QuotaConfigMap = {
  summon_free: {
    mode: 'daily_cap',
    limit: 10,
    label: '精灵召唤阵',
    allowVoucher: true,
    voucherCost: 1,
  },
  hunt_feast: {
    mode: 'daily_cap',
    limit: 20,
    label: '小屋大餐与探险',
    allowVoucher: true,
    voucherCost: 1,
  },
  ev_wheel: {
    mode: 'daily_cap',
    limit: 15,
    label: '努力值修炼轮盘',
    allowVoucher: true,
    voucherCost: 1,
  },
  hotspring: {
    mode: 'daily_cap',
    limit: 1,
    label: '温泉沐浴签到',
    allowVoucher: true,
    voucherCost: 1,
  },
  king_road_300k: {
    mode: 'weekly_cap',
    limit: 3,
    label: '精灵王之路历练',
    allowVoucher: true,
    voucherCost: 2,
  },
  constellation: {
    mode: 'daily_cap',
    limit: 3,
    label: '十二星座免费星光',
    allowVoucher: true,
    voucherCost: 1,
  },
  daily_signin: {
    mode: 'daily_cap',
    limit: 1,
    label: '每日签到礼',
    allowVoucher: false,
    voucherCost: 1,
  },
  thermometer: {
    mode: 'daily_cap',
    limit: 1,
    label: '今日幸运体温计',
    allowVoucher: false,
    voucherCost: 1,
  },
  illusion: {
    mode: 'daily_cap',
    limit: 3,
    label: '幻影空间挑战',
    allowVoucher: true,
    voucherCost: 1,
  },
  iv_upgrade: {
    mode: 'daily_cap',
    limit: 5,
    label: '个体值突破修炼',
    allowVoucher: true,
    voucherCost: 1,
  },
  nature_roll: {
    mode: 'daily_cap',
    limit: 3,
    label: '精灵性格重塑',
    allowVoucher: true,
    voucherCost: 1,
  },
  quiz_round: {
    mode: 'daily_cap',
    limit: 3,
    label: '精灵博士知识问答',
    allowVoucher: true,
    voucherCost: 1,
  },
  bill_blessing: {
    mode: 'daily_cap',
    limit: 1,
    label: '比尔的每日祝福',
    allowVoucher: false,
    voucherCost: 1,
  },
  flip_card: {
    mode: 'daily_cap',
    limit: 4,
    label: '幸运翻牌抽奖',
    allowVoucher: true,
    voucherCost: 1,
  },
  dream_space: {
    mode: 'daily_cap',
    limit: 3,
    label: '幻梦空间试炼',
    allowVoucher: true,
    voucherCost: 1,
  },
  monkey_gift: {
    mode: 'daily_cap',
    limit: 10,
    label: '温泉小猴赠礼',
    allowVoucher: false,
    voucherCost: 1,
  },
  daily_activity_chest: {
    mode: 'daily_cap',
    limit: 4,
    label: '每日活跃宝箱',
    allowVoucher: false,
    voucherCost: 1,
  },
  honor_vip_sign: {
    mode: 'daily_cap',
    limit: 1,
    label: '荣耀训练师每日签到',
    allowVoucher: false,
    voucherCost: 1,
  },
  quwan_times_star: {
    mode: 'weekly_cap',
    limit: 1,
    label: '趣丸时报本周之星',
    allowVoucher: false,
    voucherCost: 1,
  },
};

// ==================== S0 Catch-up Mail Constants ====================

export const S0_CATCHUP_MAIL_ID = 's0_catchup_v04';
export const S0_CATCHUP_SEASON = 'S0' as const;
export const S0_CATCHUP_TITLE = 'S0 怀旧公测追赶礼';
export const S0_CATCHUP_DATE = '2026-12-08';
export const S0_CATCHUP_VOUCHER_GRANT = 100;
export const S0_CATCHUP_DOUBLE_GROWTH_DAYS = 14;

export const S0_CATCHUP_BODY =
  '亲爱的精灵训练师：欢迎来到焕新节奏的趣玩岛！从现在开始，全岛的每日与每周活动将按统一的趣玩岛时间在零点准时刷新。为了让每一位小伙伴都能轻松追上进度、不用一遍遍重复点击，冒险协会特别为你准备了 100 张活动重置券（支持一次使用 10 张或 50 张批量补充次数）以及连续 14 天的双倍成长祝福！';

export const S0_CATCHUP_BOUNDARY_NOTE =
  '冒险守护说明：此前已经收服的精灵伙伴、攒下的珍珠、护符与背包道具全部完整保留，不会做任何扣减或清空，请放心继续你的趣玩岛之旅。';

// ==================== Validation & Normalization ====================

export function isQuotaActivityKey(value: unknown): value is QuotaActivityKey {
  return typeof value === 'string' && VALID_QUOTA_ACTIVITY_KEYS.has(value as QuotaActivityKey);
}

export function isQuotaPolicyMode(value: unknown): value is QuotaPolicyMode {
  return typeof value === 'string' && VALID_QUOTA_POLICY_MODES.has(value as QuotaPolicyMode);
}

export function isQuotaBatchCount(value: unknown): value is QuotaBatchCount {
  return typeof value === 'number' && Number.isInteger(value) && VALID_QUOTA_BATCH_COUNTS.has(value as QuotaBatchCount);
}

export function cloneQuotaRule(rule: QuotaRuleConfig): QuotaRuleConfig {
  return {
    mode: rule.mode,
    limit: rule.limit,
    label: rule.label,
    allowVoucher: rule.allowVoucher ?? true,
    voucherCost: rule.voucherCost ?? 1,
  };
}

export function cloneDefaultQuotaConfig(): QuotaConfigMap {
  const out = {} as QuotaConfigMap;
  for (const key of QUOTA_ACTIVITY_ORDER) {
    out[key] = cloneQuotaRule(DEFAULT_QUOTA_CONFIG[key]);
  }
  return out;
}

export interface NormalizedQuotaRule {
  mode: QuotaPolicyMode;
  limit: number;
  label: string;
  allowVoucher: boolean;
  voucherCost: number;
}

export function normalizeQuotaRule(
  activityKey: QuotaActivityKey,
  rule: QuotaRuleConfig,
): NormalizedQuotaRule {
  const fallback = DEFAULT_QUOTA_CONFIG[activityKey];
  return {
    mode: rule.mode,
    limit: rule.limit,
    label:
      typeof rule.label === 'string' && rule.label.trim().length > 0
        ? rule.label.trim().slice(0, MAX_RULE_LABEL_LENGTH)
        : (fallback.label ?? activityKey),
    allowVoucher: rule.allowVoucher ?? fallback.allowVoucher ?? true,
    voucherCost: rule.voucherCost ?? fallback.voucherCost ?? 1,
  };
}

export type QuotaPatchValidationResult =
  | { ok: true; patch: Partial<QuotaConfigMap> }
  | { ok: false; error: 'INVALID_CONFIG'; message: string };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateRuleObject(
  activityKey: QuotaActivityKey,
  raw: unknown,
): { ok: true; rule: QuotaRuleConfig } | { ok: false; message: string } {
  if (!isPlainRecord(raw)) {
    return { ok: false, message: `活动 ${activityKey} 的规则必须是对象` };
  }

  for (const field of Object.keys(raw)) {
    if (!ALLOWED_RULE_KEYS.has(field)) {
      return { ok: false, message: `活动 ${activityKey} 包含不支持的字段: ${field}` };
    }
  }

  if (!isQuotaPolicyMode(raw.mode)) {
    return {
      ok: false,
      message: `活动 ${activityKey} 的 mode 必须为 unlimited、daily_cap 或 weekly_cap`,
    };
  }

  if (
    typeof raw.limit !== 'number' ||
    !Number.isInteger(raw.limit) ||
    raw.limit < 0 ||
    raw.limit > MAX_QUOTA_LIMIT
  ) {
    return {
      ok: false,
      message: `活动 ${activityKey} 的 limit 必须为 0 到 ${MAX_QUOTA_LIMIT} 之间的整数`,
    };
  }

  const fallback = DEFAULT_QUOTA_CONFIG[activityKey];
  let label = fallback.label ?? activityKey;
  if (raw.label !== undefined) {
    if (typeof raw.label !== 'string') {
      return { ok: false, message: `活动 ${activityKey} 的 label 必须是字符串` };
    }
    const trimmed = raw.label.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_RULE_LABEL_LENGTH) {
      return {
        ok: false,
        message: `活动 ${activityKey} 的 label 长度必须为 1 到 ${MAX_RULE_LABEL_LENGTH} 字`,
      };
    }
    label = trimmed;
  }

  let allowVoucher = fallback.allowVoucher ?? true;
  if (raw.allowVoucher !== undefined) {
    if (typeof raw.allowVoucher !== 'boolean') {
      return { ok: false, message: `活动 ${activityKey} 的 allowVoucher 必须是布尔值` };
    }
    allowVoucher = raw.allowVoucher;
  }

  let voucherCost = fallback.voucherCost ?? 1;
  if (raw.voucherCost !== undefined) {
    if (
      typeof raw.voucherCost !== 'number' ||
      !Number.isInteger(raw.voucherCost) ||
      raw.voucherCost < 1 ||
      raw.voucherCost > MAX_VOUCHER_COST
    ) {
      return {
        ok: false,
        message: `活动 ${activityKey} 的 voucherCost 必须为 1 到 ${MAX_VOUCHER_COST} 之间的整数`,
      };
    }
    voucherCost = raw.voucherCost;
  }

  return {
    ok: true,
    rule: {
      mode: raw.mode,
      limit: raw.limit,
      label,
      allowVoucher,
      voucherCost,
    },
  };
}

/**
 * Strictly validates a `PUT /api/admin/config/quotas` request body.
 * Requires `{ quotas: { [activityKey]: QuotaRuleConfig, ... } }` with at least one valid entry
 * and rejects unknown keys or out-of-range fields.
 */
export function validateAdminQuotaUpdateBody(raw: unknown): QuotaPatchValidationResult {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: 'INVALID_CONFIG', message: '请求体必须为 JSON 对象' };
  }

  for (const topKey of Object.keys(raw)) {
    if (topKey !== 'quotas') {
      return { ok: false, error: 'INVALID_CONFIG', message: `不支持的顶层字段: ${topKey}` };
    }
  }

  const rawQuotas = raw.quotas;
  if (!isPlainRecord(rawQuotas)) {
    return { ok: false, error: 'INVALID_CONFIG', message: '缺少有效的 quotas 配置对象' };
  }

  const entries = Object.entries(rawQuotas);
  if (entries.length === 0) {
    return { ok: false, error: 'INVALID_CONFIG', message: 'quotas 至少需要包含一项活动配置' };
  }

  const patch: Partial<QuotaConfigMap> = {};
  for (const [key, value] of entries) {
    if (!isQuotaActivityKey(key)) {
      return { ok: false, error: 'INVALID_CONFIG', message: `未知的活动键: ${key}` };
    }
    const checked = validateRuleObject(key, value);
    if (!checked.ok) {
      return { ok: false, error: 'INVALID_CONFIG', message: checked.message };
    }
    patch[key] = checked.rule;
  }

  return { ok: true, patch };
}

/**
 * Defensively parses stored JSON from `runtime_config` and merges valid rules
 * over `DEFAULT_QUOTA_CONFIG`.
 */
export function mergeStoredQuotaConfig(rawJson: string): QuotaConfigMap {
  const merged = cloneDefaultQuotaConfig();
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return merged;
  }
  if (!isPlainRecord(parsed)) {
    return merged;
  }
  for (const key of QUOTA_ACTIVITY_ORDER) {
    const candidate = parsed[key];
    if (candidate === undefined) continue;
    const checked = validateRuleObject(key, candidate);
    if (checked.ok) {
      merged[key] = checked.rule;
    }
  }
  return merged;
}
