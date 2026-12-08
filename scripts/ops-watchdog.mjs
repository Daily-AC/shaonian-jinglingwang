#!/usr/bin/env node
/**
 * Dual-layer Feishu Ops Watchdog for 《少年精灵王》 v0.4.
 *
 * Pure Node 22 ESM, zero external dependencies.
 * All endpoints, credentials, and webhook targets are loaded strictly from env vars / CLI flags:
 *   SNJLW_BASE_URL             Target server origin (required in live mode; no default hardcoded)
 *   SNJLW_ADMIN_TOKEN          Admin bearer token for /api/admin/ops/summary (never logged)
 *   FEISHU_WEBHOOK_URL         Optional Feishu custom bot webhook URL
 *   FEISHU_WEBHOOK_SECRET      Optional Feishu webhook signing secret (HMAC-SHA256)
 *   OPS_WATCHDOG_STATE_PATH    State file path (default: <tmpdir>/snjlw-ops-watchdog-state.json)
 *   OPS_DIAGNOSE_CMD           Optional Layer-2 read-only agent command (reads JSON packet on stdin)
 *   OPS_WINDOW_MINUTES         Patrol summary window in minutes (default: 15)
 *   OPS_COOLDOWN_MINUTES       Per-fingerprint alert cooldown in minutes (default: 30)
 *   OPS_P95_THRESHOLD_MS       Route P95 latency alert threshold (default: 300)
 *   OPS_SLOW_QUERY_THRESHOLD_MS Slow SQL alert threshold (default: 50)
 *   OPS_RSS_THRESHOLD_MB       Process RSS alert threshold in MB (default: 256)
 *   OPS_5XX_COUNT_THRESHOLD    Total 5xx spike threshold inside window (default: 5)
 *   OPS_5XX_RATE_THRESHOLD     Per-route 5xx rate threshold with >=3 errors (default: 0.05)
 *   OPS_SUSTAINED_P95_STREAK   Consecutive P95 breaches to invoke Layer-2 agent (default: 2)
 *   OPS_DAILY_DIGEST_HOUR      UTC+8 hour (0..23) for auto daily digest, or "off" (default: 9)
 *   OPS_FETCH_TIMEOUT_MS       HTTP request timeout in ms (default: 10000)
 *   OPS_DIAGNOSE_TIMEOUT_MS    Layer-2 command timeout in ms (default: 60000)
 *
 * Usage:
 *   node scripts/ops-watchdog.mjs --dry-run
 *   node scripts/ops-watchdog.mjs --dry-run --daily
 *   node scripts/ops-watchdog.mjs --dry-run --base-url http://127.0.0.1:8795
 *   node scripts/ops-watchdog.mjs
 *   node scripts/ops-watchdog.mjs --daily --date 2026-12-07
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;
const DEFAULT_COOLDOWN_MS = 30 * 60 * 1000;
const MAX_STATE_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_BREADCRUMBS = 15;
const MAX_DIAGNOSE_STDOUT_CHARS = 3_500;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const QUERY_SECRET_RE =
  /([?&](?:access_token|refresh_token|id_token|token|auth|authorization|api_key|apikey|key|secret|password|passwd|pwd|session|session_id|sid|snjlw_sid|cookie|sig|signature|code|webhook)=)([^&#\s)'"]+)/gi;
const BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi;
const HEADER_SECRET_RE =
  /\b((?:authorization|cookie|set-cookie|x-admin-token|feishu_webhook_url|snjlw_admin_token)\s*[:=]\s*)([^\r\n;,'"]{3,})/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,128}\.[A-Za-z]{2,16}\b/g;
const UNIX_HOME_PATH_RE = /\/(?:Users|home|root)\/[^\s:'"),]+/g;
const WIN_HOME_PATH_RE = /[A-Za-z]:\\Users\\[^\s:'"),]+/g;
const PRIVATE_IP_RE =
  /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3})\b/g;
const HOOK_PATH_RE = /(\/hook\/)[A-Za-z0-9_-]{6,}/gi;

export function parseEnvNumber(name, fallback, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

export function loadConfig(argv = process.argv.slice(2)) {
  const args = {
    dryRun: false,
    daily: false,
    jsonOnly: false,
    help: false,
    baseUrl: null,
    date: null,
    windowMinutes: null,
    statePath: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--dry-run') {
      args.dryRun = true;
    } else if (flag === '--daily') {
      args.daily = true;
    } else if (flag === '--json') {
      args.jsonOnly = true;
    } else if (flag === '--help' || flag === '-h') {
      args.help = true;
    } else if (flag === '--base-url' && argv[i + 1]) {
      args.baseUrl = argv[++i];
    } else if (flag.startsWith('--base-url=')) {
      args.baseUrl = flag.slice('--base-url='.length);
    } else if (flag === '--date' && argv[i + 1]) {
      args.date = argv[++i];
    } else if (flag.startsWith('--date=')) {
      args.date = flag.slice('--date='.length);
    } else if (flag === '--window' && argv[i + 1]) {
      args.windowMinutes = Number(argv[++i]);
    } else if (flag.startsWith('--window=')) {
      args.windowMinutes = Number(flag.slice('--window='.length));
    } else if (flag === '--state' && argv[i + 1]) {
      args.statePath = argv[++i];
    } else if (flag.startsWith('--state=')) {
      args.statePath = flag.slice('--state='.length);
    }
  }

  const rawBaseUrl = (args.baseUrl ?? process.env.SNJLW_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const adminToken = (process.env.SNJLW_ADMIN_TOKEN ?? '').trim();
  const webhookUrl = (process.env.FEISHU_WEBHOOK_URL ?? '').trim();
  const webhookSecret = (process.env.FEISHU_WEBHOOK_SECRET ?? '').trim();
  const diagnoseCmd = (process.env.OPS_DIAGNOSE_CMD ?? '').trim();
  const statePath =
    (args.statePath ?? process.env.OPS_WATCHDOG_STATE_PATH ?? '').trim() ||
    path.join(os.tmpdir(), 'snjlw-ops-watchdog-state.json');

  const rawDigestHour = (process.env.OPS_DAILY_DIGEST_HOUR ?? '9').trim().toLowerCase();
  let dailyDigestHour = null;
  if (rawDigestHour !== 'off' && rawDigestHour !== 'none' && rawDigestHour !== '') {
    const parsedHour = Number(rawDigestHour);
    if (Number.isInteger(parsedHour) && parsedHour >= 0 && parsedHour <= 23) {
      dailyDigestHour = parsedHour;
    }
  }

  const windowMinutes =
    typeof args.windowMinutes === 'number' && Number.isFinite(args.windowMinutes)
      ? Math.max(1, Math.min(1440, Math.floor(args.windowMinutes)))
      : Math.floor(parseEnvNumber('OPS_WINDOW_MINUTES', 15, 1, 1440));

  const cooldownMs =
    parseEnvNumber('OPS_COOLDOWN_MINUTES', DEFAULT_COOLDOWN_MS / 60_000, 1, 1440) * 60_000;

  return {
    dryRun: args.dryRun,
    daily: args.daily,
    jsonOnly: args.jsonOnly,
    help: args.help,
    explicitBaseUrl: Boolean(args.baseUrl && args.baseUrl.trim().length > 0),
    baseUrl: rawBaseUrl,
    adminToken,
    webhookUrl,
    webhookSecret,
    diagnoseCmd,
    statePath,
    date: args.date && DATE_RE.test(args.date) ? args.date : null,
    windowMinutes,
    dailyDigestHour,
    fetchTimeoutMs: Math.floor(parseEnvNumber('OPS_FETCH_TIMEOUT_MS', 10_000, 1_000, 60_000)),
    diagnoseTimeoutMs: Math.floor(parseEnvNumber('OPS_DIAGNOSE_TIMEOUT_MS', 60_000, 5_000, 300_000)),
    thresholds: {
      p95Ms: parseEnvNumber('OPS_P95_THRESHOLD_MS', 300, 1),
      slowQueryMs: parseEnvNumber('OPS_SLOW_QUERY_THRESHOLD_MS', 50, 1),
      rssMb: parseEnvNumber('OPS_RSS_THRESHOLD_MB', 256, 16),
      err5xxCount: Math.floor(parseEnvNumber('OPS_5XX_COUNT_THRESHOLD', 5, 1)),
      err5xxRate: parseEnvNumber('OPS_5XX_RATE_THRESHOLD', 0.05, 0.001, 1),
      sustainedP95Streak: Math.floor(parseEnvNumber('OPS_SUSTAINED_P95_STREAK', 2, 1, 20)),
      cooldownMs,
    },
  };
}

export function formatUtc8Date(tsMs) {
  return new Date(tsMs + UTC8_OFFSET_MS).toISOString().slice(0, 10);
}

export function getUtc8Hour(tsMs) {
  return new Date(tsMs + UTC8_OFFSET_MS).getUTCHours();
}

export function formatPct(ratio) {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return '-';
  return `${(ratio * 100).toFixed(1)}%`;
}

export function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${Math.round(bytes)} B`;
}

function stripControlChars(raw, preserveNewlines = false) {
  const str = String(raw ?? '');
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (preserveNewlines && code === 0x0a) {
      out += '\n';
    } else if (code === 0x09 || code === 0x0a || code === 0x0d) {
      out += ' ';
    } else if (code >= 0x20 && code !== 0x7f) {
      out += str[i];
    }
  }
  return out;
}

/**
 * Redact tokens, cookies, credentials, JWTs, emails, local user paths, webhook IDs,
 * and private IPv4 addresses before sending any context to Feishu or a Layer-2 agent.
 */
export function redactSensitiveText(raw, { preserveNewlines = false, maxLen = 800 } = {}) {
  const cleaned = stripControlChars(raw, preserveNewlines)
    .replace(QUERY_SECRET_RE, '$1[redacted]')
    .replace(BEARER_RE, '$1[redacted]')
    .replace(HEADER_SECRET_RE, '$1[redacted]')
    .replace(JWT_RE, '[jwt]')
    .replace(HOOK_PATH_RE, '$1[redacted]')
    .replace(EMAIL_RE, '[email]')
    .replace(UNIX_HOME_PATH_RE, '/<local-path>')
    .replace(WIN_HOME_PATH_RE, '<local-path>')
    .replace(PRIVATE_IP_RE, '[private-ip]');

  if (preserveNewlines) {
    return cleaned
      .split('\n')
      .map((line) => line.replace(/ +/g, ' ').trim())
      .filter(Boolean)
      .join('\n')
      .slice(0, maxLen);
  }
  return cleaned.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function createEmptyState() {
  return {
    version: 1,
    alertCooldowns: {},
    seenErrorFingerprints: {},
    p95Streaks: {},
    lastDailyDigestDate: null,
    updatedAt: null,
  };
}

export function loadWatchdogState(statePath) {
  try {
    if (!fs.existsSync(statePath)) return createEmptyState();
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return createEmptyState();
    return {
      version: 1,
      alertCooldowns:
        parsed.alertCooldowns && typeof parsed.alertCooldowns === 'object'
          ? { ...parsed.alertCooldowns }
          : {},
      seenErrorFingerprints:
        parsed.seenErrorFingerprints && typeof parsed.seenErrorFingerprints === 'object'
          ? { ...parsed.seenErrorFingerprints }
          : {},
      p95Streaks:
        parsed.p95Streaks && typeof parsed.p95Streaks === 'object' ? { ...parsed.p95Streaks } : {},
      lastDailyDigestDate:
        typeof parsed.lastDailyDigestDate === 'string' ? parsed.lastDailyDigestDate : null,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
    };
  } catch {
    return createEmptyState();
  }
}

export function saveWatchdogState(statePath, state, nowMs = Date.now()) {
  const cutoff = nowMs - MAX_STATE_AGE_MS;
  const prunedCooldowns = {};
  for (const [k, ts] of Object.entries(state.alertCooldowns ?? {})) {
    if (typeof ts === 'number' && Number.isFinite(ts) && ts >= cutoff) {
      prunedCooldowns[k] = ts;
    }
  }
  const prunedSeen = {};
  for (const [k, ts] of Object.entries(state.seenErrorFingerprints ?? {})) {
    if (typeof ts === 'number' && Number.isFinite(ts) && ts >= cutoff) {
      prunedSeen[k] = ts;
    }
  }
  const payload = {
    version: 1,
    alertCooldowns: prunedCooldowns,
    seenErrorFingerprints: prunedSeen,
    p95Streaks: state.p95Streaks ?? {},
    lastDailyDigestDate: state.lastDailyDigestDate ?? null,
    updatedAt: new Date(nowMs).toISOString(),
  };

  fs.mkdirSync(path.dirname(path.resolve(statePath)), { recursive: true });
  const tmpPath = `${statePath}.${process.pid}.${nowMs}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, statePath);
}

/**
 * Layer-1 deterministic threshold evaluation (0 LLM tokens).
 * Returns alerts, newly discovered error fingerprints, sustained P95 anomalies,
 * and the updated in-memory state (without mutating the input state object).
 */
export function evaluatePatrol({ healthResult, summary, state, thresholds, nowMs = Date.now() }) {
  const nextState = {
    version: 1,
    alertCooldowns: { ...(state.alertCooldowns ?? {}) },
    seenErrorFingerprints: { ...(state.seenErrorFingerprints ?? {}) },
    p95Streaks: { ...(state.p95Streaks ?? {}) },
    lastDailyDigestDate: state.lastDailyDigestDate ?? null,
    updatedAt: new Date(nowMs).toISOString(),
  };

  const candidates = [];
  const newErrors = [];
  const sustainedSlowRoutes = [];

  // 1. Health endpoint check
  if (!healthResult || !healthResult.ok || healthResult.status !== 200) {
    candidates.push({
      fingerprint: `health:${healthResult?.status ?? 'unreachable'}`,
      kind: 'health',
      severity: 'critical',
      title: 'Health Check 异常',
      detail: redactSensitiveText(
        healthResult?.error
          ? `HTTP ${healthResult.status ?? 0}: ${healthResult.error}`
          : `/api/health 返回 HTTP ${healthResult?.status ?? 'unknown'}`,
        { maxLen: 220 },
      ),
    });
  }

  if (summary && typeof summary === 'object') {
    const routes = Array.isArray(summary.routePerf) ? summary.routePerf : [];
    const slowQueries = Array.isArray(summary.slowQueries) ? summary.slowQueries : [];
    const errors = Array.isArray(summary.errorFingerprints) ? summary.errorFingerprints : [];
    const rssMb = Number(summary.health?.rssMb ?? summary.rssMb ?? 0);

    // 2. 5xx spike check (aggregate + per-route rate)
    const total5xx = routes.reduce((acc, r) => acc + Number(r.err5xx ?? 0), 0);
    const spikeRoutes = routes.filter(
      (r) =>
        Number(r.err5xx ?? 0) >= thresholds.err5xxCount ||
        (Number(r.err5xx ?? 0) >= 3 && Number(r.err5xxRate ?? 0) >= thresholds.err5xxRate),
    );
    if (total5xx >= thresholds.err5xxCount || spikeRoutes.length > 0) {
      const top5xx = routes
        .filter((r) => Number(r.err5xx ?? 0) > 0)
        .sort((a, b) => Number(b.err5xx) - Number(a.err5xx))
        .slice(0, 3)
        .map((r) => `\`${r.route}\` (${r.err5xx}/${r.reqCount}, ${formatPct(r.err5xxRate)})`)
        .join('；');
      const keyRoute = spikeRoutes[0]?.route ?? 'aggregate';
      candidates.push({
        fingerprint: `5xx:${keyRoute}`,
        kind: '5xx_spike',
        severity: total5xx >= thresholds.err5xxCount * 2 ? 'critical' : 'warning',
        title: `5xx 突增（窗口内共 ${total5xx} 次）`,
        detail: top5xx || `窗口内 5xx 达到 ${total5xx} 次（阈值 ${thresholds.err5xxCount}）`,
      });
    }

    // 3. Route P95 latency > threshold + consecutive streak tracking
    const breachedRoutes = new Set();
    for (const r of routes) {
      const p95 = Number(r.p95Ms ?? 0);
      if (p95 > thresholds.p95Ms) {
        breachedRoutes.add(r.route);
        const streak = Number(nextState.p95Streaks[r.route] ?? 0) + 1;
        nextState.p95Streaks[r.route] = streak;
        candidates.push({
          fingerprint: `p95:${r.route}`,
          kind: 'p95_high',
          severity: streak >= thresholds.sustainedP95Streak ? 'critical' : 'warning',
          title: `接口 P95 超限: ${r.route}`,
          detail: `P95=${p95}ms（阈值 ${thresholds.p95Ms}ms）| P50=${r.p50Ms}ms | max=${r.maxMs}ms | req=${r.reqCount} | 连续 ${streak} 次`,
          route: r.route,
          streak,
        });
        if (streak >= thresholds.sustainedP95Streak) {
          sustainedSlowRoutes.push({
            route: r.route,
            p95Ms: p95,
            p50Ms: Number(r.p50Ms ?? 0),
            maxMs: Number(r.maxMs ?? 0),
            reqCount: Number(r.reqCount ?? 0),
            err5xx: Number(r.err5xx ?? 0),
            streak,
          });
        }
      }
    }
    for (const trackedRoute of Object.keys(nextState.p95Streaks)) {
      if (!breachedRoutes.has(trackedRoute)) {
        delete nextState.p95Streaks[trackedRoute];
      }
    }

    // 4. New unseen client_error fingerprints
    for (const err of errors) {
      const fp = String(err.fingerprint ?? '').trim();
      if (!fp) continue;
      const alreadySeen = Object.prototype.hasOwnProperty.call(
        state.seenErrorFingerprints ?? {},
        fp,
      );
      const isNew = !alreadySeen || err.isNew === true;
      nextState.seenErrorFingerprints[fp] = nowMs;
      if (isNew) {
        const cleanMsg = redactSensitiveText(err.sampleMessage ?? 'Unknown client error', {
          maxLen: 200,
        });
        candidates.push({
          fingerprint: `err:${fp}`,
          kind: 'new_client_error',
          severity: Number(err.uniqueSessions ?? 0) >= 3 ? 'critical' : 'warning',
          title: `新前端错误指纹: ${fp}`,
          detail: `${cleanMsg}（${err.count} 次 / ${err.uniqueSessions} 会话，build=${err.sampleBuildId ?? 'unknown'}）`,
          errorFingerprint: fp,
        });
        if (!alreadySeen) {
          newErrors.push(err);
        }
      }
    }

    // 5. Slow SQL queries > threshold
    const overThresholdSlow = slowQueries.filter(
      (q) => Number(q.durationMs ?? 0) > thresholds.slowQueryMs,
    );
    if (overThresholdSlow.length > 0) {
      const worstByLabel = new Map();
      for (const q of overThresholdSlow) {
        const label = redactSensitiveText(q.label ?? 'unknown', { maxLen: 120 });
        const dur = Number(q.durationMs ?? 0);
        const existing = worstByLabel.get(label);
        if (!existing || dur > existing.durationMs) {
          worstByLabel.set(label, { label, durationMs: dur, count: (existing?.count ?? 0) + 1 });
        } else {
          existing.count += 1;
        }
      }
      for (const entry of worstByLabel.values()) {
        candidates.push({
          fingerprint: `slow_sql:${entry.label}`,
          kind: 'slow_query',
          severity: entry.durationMs >= thresholds.slowQueryMs * 4 ? 'critical' : 'warning',
          title: `慢查询: ${entry.label}`,
          detail: `最高 ${entry.durationMs}ms（阈值 ${thresholds.slowQueryMs}ms，窗口内 ${entry.count} 次）`,
        });
      }
    }

    // 6. RSS memory > threshold
    if (Number.isFinite(rssMb) && rssMb > thresholds.rssMb) {
      candidates.push({
        fingerprint: 'memory:rss_high',
        kind: 'rss_high',
        severity: rssMb > thresholds.rssMb * 1.5 ? 'critical' : 'warning',
        title: `进程内存 RSS 偏高 (${rssMb.toFixed(1)} MB)`,
        detail: `当前 RSS ${rssMb.toFixed(1)} MB 超过阈值 ${thresholds.rssMb} MB（DB ${formatBytes(summary.dbSizeBytes)}）`,
      });
    }
  }

  // Apply 30-minute per-fingerprint cooldown
  const cooldownMs = thresholds.cooldownMs ?? DEFAULT_COOLDOWN_MS;
  const activeAlerts = [];
  const suppressedAlerts = [];

  for (const alert of candidates) {
    const lastSent = nextState.alertCooldowns[alert.fingerprint];
    if (typeof lastSent === 'number' && nowMs - lastSent < cooldownMs) {
      suppressedAlerts.push({
        fingerprint: alert.fingerprint,
        kind: alert.kind,
        lastSentAt: new Date(lastSent).toISOString(),
        remainingSec: Math.max(1, Math.ceil((cooldownMs - (nowMs - lastSent)) / 1000)),
      });
    } else {
      activeAlerts.push(alert);
      nextState.alertCooldowns[alert.fingerprint] = nowMs;
    }
  }

  const activeErrorFpSet = new Set(
    activeAlerts.filter((a) => a.kind === 'new_client_error').map((a) => a.errorFingerprint),
  );
  const activeSlowRouteSet = new Set(
    activeAlerts.filter((a) => a.kind === 'p95_high').map((a) => a.route),
  );

  // Only trigger Layer-2 diagnosis for alerts that actually escaped cooldown
  const diagNewErrors = newErrors.filter((e) => activeErrorFpSet.has(e.fingerprint));
  const diagSustainedRoutes = sustainedSlowRoutes.filter((r) => activeSlowRouteSet.has(r.route));

  return {
    candidates,
    activeAlerts,
    suppressedAlerts,
    diagNewErrors,
    diagSustainedRoutes,
    shouldInvokeLayer2: diagNewErrors.length > 0 || diagSustainedRoutes.length > 0,
    nextState,
  };
}

/**
 * Build a strictly sanitized read-only Layer-2 agent diagnosis packet.
 * Only generated when new error fingerprints or sustained P95 anomalies occur.
 */
export function buildDiagnosisPacket({
  newErrors = [],
  sustainedSlowRoutes = [],
  slowQueries = [],
  buildId = null,
  windowMinutes = 15,
  generatedAt = new Date().toISOString(),
}) {
  const triggers = [];
  if (newErrors.length > 0) triggers.push('new_error_fingerprint');
  if (sustainedSlowRoutes.length > 0) triggers.push('sustained_p95_anomaly');

  const sanitizedErrors = newErrors.slice(0, 5).map((err) => {
    const crumbs = Array.isArray(err.sampleBreadcrumbs)
      ? err.sampleBreadcrumbs.slice(-MAX_BREADCRUMBS).map((c) => {
          const item = {
            ts: typeof c.ts === 'number' ? Math.floor(c.ts) : 0,
            kind: redactSensitiveText(c.kind ?? 'custom', { maxLen: 24 }),
            message: redactSensitiveText(c.message ?? '', { maxLen: 160 }),
          };
          if (c.data && typeof c.data === 'object' && !Array.isArray(c.data)) {
            const cleanData = {};
            for (const [k, v] of Object.entries(c.data).slice(0, 8)) {
              const safeKey = redactSensitiveText(k, { maxLen: 32 });
              if (/(?:token|secret|password|cookie|auth|session|key|webhook)/i.test(safeKey)) {
                cleanData[safeKey] = '[redacted]';
              } else if (typeof v === 'string') {
                cleanData[safeKey] = redactSensitiveText(v, { maxLen: 80 });
              } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
                cleanData[safeKey] = v;
              }
            }
            if (Object.keys(cleanData).length > 0) item.data = cleanData;
          }
          return item;
        })
      : [];

    return {
      fingerprint: redactSensitiveText(err.fingerprint ?? '', { maxLen: 64 }),
      count: Number(err.count ?? 0),
      uniqueSessions: Number(err.uniqueSessions ?? 0),
      firstSeenAt: String(err.firstSeenAt ?? ''),
      lastSeenAt: String(err.lastSeenAt ?? ''),
      buildId: err.sampleBuildId ? redactSensitiveText(err.sampleBuildId, { maxLen: 64 }) : null,
      normalizedMessage: redactSensitiveText(err.sampleMessage ?? '', { maxLen: 240 }),
      normalizedStack: err.sampleStack
        ? redactSensitiveText(err.sampleStack, { preserveNewlines: true, maxLen: 600 })
        : null,
      breadcrumbs: crumbs,
    };
  });

  const sanitizedSlowRoutes = sustainedSlowRoutes.slice(0, 5).map((r) => ({
    route: redactSensitiveText(r.route ?? '', { maxLen: 96 }),
    p95Ms: Number(r.p95Ms ?? 0),
    p50Ms: Number(r.p50Ms ?? 0),
    maxMs: Number(r.maxMs ?? 0),
    reqCount: Number(r.reqCount ?? 0),
    err5xx: Number(r.err5xx ?? 0),
    streak: Number(r.streak ?? 0),
  }));

  const sanitizedSlowQueries = slowQueries.slice(0, 10).map((q) => ({
    label: redactSensitiveText(q.label ?? '', { maxLen: 120 }),
    durationMs: Number(q.durationMs ?? 0),
  }));

  const promptLines = [
    '你是《少年精灵王》值守只读诊断助手。禁止修改任何文件、禁止执行写命令或联网请求。',
    '请根据下方已脱敏的异常上下文，输出不超过 20 行 Markdown：',
    '1. 最可能的源码根因（精确到文件与函数假设）；',
    '2. 最小安全修复建议；',
    '3. 一条可直接放入 L1 (`tests/unit`) 或 L2 (`tests/contract`) 的最小回归用例草案。',
    '',
    `触发类型: ${triggers.join(', ') || 'none'} | 窗口: ${windowMinutes}m | buildId: ${buildId ?? 'unknown'}`,
  ];

  if (sanitizedErrors.length > 0) {
    promptLines.push('', '### 新错误指纹');
    for (const err of sanitizedErrors) {
      promptLines.push(
        `- [${err.fingerprint}] (${err.count}次 / ${err.uniqueSessions}会话, build=${err.buildId ?? 'n/a'}): ${err.normalizedMessage}`,
      );
      if (err.normalizedStack) {
        promptLines.push(`  stack: ${err.normalizedStack.replace(/\n/g, ' | ')}`);
      }
      if (err.breadcrumbs.length > 0) {
        const trail = err.breadcrumbs.map((b) => `[${b.kind}] ${b.message}`).join(' -> ');
        promptLines.push(`  breadcrumbs(${err.breadcrumbs.length}): ${trail}`);
      }
    }
  }

  if (sanitizedSlowRoutes.length > 0) {
    promptLines.push('', '### 持续 P95 异常路由');
    for (const r of sanitizedSlowRoutes) {
      promptLines.push(
        `- ${r.route}: P95=${r.p95Ms}ms (P50=${r.p50Ms}ms, max=${r.maxMs}ms, req=${r.reqCount}, 5xx=${r.err5xx}, streak=${r.streak})`,
      );
    }
  }

  if (sanitizedSlowQueries.length > 0) {
    promptLines.push('', '### 关联慢查询 (>50ms)');
    for (const q of sanitizedSlowQueries) {
      promptLines.push(`- ${q.label}: ${q.durationMs}ms`);
    }
  }

  return {
    schemaVersion: 'snjlw-ops-diag-v1',
    mode: 'readonly-root-cause',
    generatedAt,
    windowMinutes,
    buildId: buildId ? redactSensitiveText(buildId, { maxLen: 64 }) : null,
    triggers,
    newErrors: sanitizedErrors,
    sustainedSlowRoutes: sanitizedSlowRoutes,
    recentSlowQueries: sanitizedSlowQueries,
    prompt: promptLines.join('\n'),
  };
}

/**
 * Invoke optional Layer-2 agent command safely by passing the sanitized JSON packet strictly on stdin.
 * Never interpolates untrusted alert text into the command string.
 */
async function runLayer2Diagnosis(diagnoseCmd, packet, timeoutMs) {
  return await new Promise((resolve) => {
    const child = spawn(diagnoseCmd, {
      shell: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        SNJLW_ADMIN_TOKEN: '',
        FEISHU_WEBHOOK_URL: '',
        FEISHU_WEBHOOK_SECRET: '',
        OPS_DIAGNOSE_READONLY: '1',
      },
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      resolve({ ok: false, output: null, error: `diagnose command timed out after ${timeoutMs}ms` });
    }, timeoutMs);
    timer.unref();

    child.stdout.on('data', (chunk) => {
      if (stdout.length < MAX_DIAGNOSE_STDOUT_CHARS * 2) {
        stdout += chunk.toString('utf8');
      }
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 1024) {
        stderr += chunk.toString('utf8');
      }
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, output: null, error: String(err.message ?? err) });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const cleaned = redactSensitiveText(stdout, {
        preserveNewlines: true,
        maxLen: MAX_DIAGNOSE_STDOUT_CHARS,
      });
      if (code === 0 && cleaned) {
        resolve({ ok: true, output: cleaned, error: null });
      } else {
        resolve({
          ok: false,
          output: cleaned || null,
          error: `exit code ${code}${stderr.trim() ? `: ${redactSensitiveText(stderr, { maxLen: 200 })}` : ''}`,
        });
      }
    });

    child.stdin.end(JSON.stringify(packet));
  });
}

/** Build a Feishu interactive webhook alert card (`msg_type: 'interactive'`). */
export function buildFeishuAlertCard({
  alerts,
  suppressedCount = 0,
  summary,
  diagnosisText = null,
  generatedAt = new Date().toISOString(),
  windowMinutes = 15,
}) {
  const hasCritical = alerts.some((a) => a.severity === 'critical');
  const template = hasCritical ? 'red' : 'orange';
  const badge = hasCritical ? 'CRITICAL' : 'WARNING';

  const alertLines = alerts.map((a) => {
    const tag = a.severity === 'critical' ? '[严重]' : '[告警]';
    return `**${tag} ${a.title}**\n${a.detail}\n指纹: \`${a.fingerprint}\``;
  });

  const elements = [
    {
      tag: 'markdown',
      content: alertLines.join('\n\n'),
    },
  ];

  if (summary?.health) {
    const h = summary.health;
    elements.push({ tag: 'hr' });
    elements.push({
      tag: 'markdown',
      content:
        `**运行快照**（窗口 ${windowMinutes}m）\n` +
        `状态: \`${h.status}\` | RSS: **${Number(h.rssMb ?? summary.rssMb ?? 0).toFixed(1)} MB** | ` +
        `DB: **${formatBytes(h.dbSizeBytes ?? summary.dbSizeBytes ?? 0)}** | ` +
        `在线 WS: **${h.wsOnlineCount ?? 0}** | ` +
        `原始埋点: **${h.telemetryRowCount ?? 0}** 行 | ` +
        `Build: \`${h.buildId ?? 'n/a'}\``,
    });
  }

  if (diagnosisText) {
    elements.push({ tag: 'hr' });
    elements.push({
      tag: 'markdown',
      content: `**Layer-2 自动根因诊断 & 回归草案**\n${redactSensitiveText(diagnosisText, {
        preserveNewlines: true,
        maxLen: 2_500,
      })}`,
    });
  }

  elements.push({
    tag: 'note',
    elements: [
      {
        tag: 'plain_text',
        content: `时间 ${generatedAt} | 触发 ${alerts.length} 项 | 30m 冷却抑制 ${suppressedCount} 项 | Layer-1 0-token Patrol`,
      },
    ],
  });

  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true, enable_forward: true },
      header: {
        template,
        title: {
          tag: 'plain_text',
          content: `[${badge}] 少年精灵王运维巡检告警 (${alerts.length} 项)`,
        },
      },
      elements,
    },
  };
}

/** Build the daily player & performance digest Feishu interactive card. */
export function buildFeishuDailyDigestCard({ summary, generatedAt = new Date().toISOString() }) {
  const daily = summary.dailyStats ?? {};
  const routes = Array.isArray(summary.routePerf) ? summary.routePerf : [];
  const health = summary.health ?? {};

  const topModals = (Array.isArray(daily.topModals) ? daily.topModals : []).slice(0, 5);
  const topModalLines =
    topModals.length > 0
      ? topModals.map((m, i) => {
          const avgSec =
            typeof m.avgDurationMs === 'number'
              ? `，均停 ${(m.avgDurationMs / 1000).toFixed(1)}s`
              : '';
          return `${i + 1}. \`${m.modalKind}\` — **${m.openCount}** 次（${m.uniqueSessions} 会话${avgSec}）`;
        })
      : ['（无弹窗打开数据）'];

  const zeroClick = Array.isArray(daily.zeroClickModals) ? daily.zeroClickModals : [];
  const zeroClickText =
    zeroClick.length > 0
      ? zeroClick.slice(0, 12).map((k) => `\`${k}\``).join('、') +
        (zeroClick.length > 12 ? ` 等共 ${zeroClick.length} 个` : '')
      : '无（全部已知功能均有点击）';

  const ftue = Array.isArray(daily.ftueFunnel) ? daily.ftueFunnel : [];
  const firstStepSessions = ftue[0]?.uniqueSessions ?? 0;
  const ftueLines =
    ftue.length > 0
      ? ftue.map((s) => {
          const conv = firstStepSessions > 0 ? formatPct(s.uniqueSessions / firstStepSessions) : '-';
          const drop = s.dropoffRate !== null && s.dropoffRate !== undefined ? `，流失 ${formatPct(s.dropoffRate)}` : '';
          return `- Step ${s.step}: **${s.uniqueSessions}** 会话（累计转化 ${conv}${drop}）`;
        })
      : ['（无新手引导数据）'];

  const slowRoutes = routes
    .slice()
    .sort((a, b) => Number(b.p95Ms ?? 0) - Number(a.p95Ms ?? 0))
    .slice(0, 5);
  const slowRouteLines =
    slowRoutes.length > 0
      ? slowRoutes.map(
          (r, i) =>
            `${i + 1}. \`${r.route}\` — P95 **${r.p95Ms}ms** / P50 ${r.p50Ms}ms / max ${r.maxMs}ms（${r.reqCount} req，5xx: ${r.err5xx}）`,
        )
      : ['（无接口性能数据）'];

  const quotas = (Array.isArray(daily.quotaHits) ? daily.quotaHits : []).slice(0, 5);
  const quotaLines =
    quotas.length > 0
      ? quotas.map(
          (q, i) =>
            `${i + 1}. \`${q.activityKey}\` — 触发 **${q.count}** 次（${q.uniqueSessions} 会话）`,
        )
      : ['（无配额上限触发）'];

  const cdnStats = Array.isArray(daily.cdnStats) ? daily.cdnStats : [];
  const cdnLines =
    cdnStats.length > 0
      ? cdnStats.map((c) => {
          const lat = typeof c.avgLatencyMs === 'number' ? `${c.avgLatencyMs}ms` : 'n/a';
          const fallbackRate =
            c.pickCount + c.fallbackCount > 0
              ? formatPct(c.fallbackCount / (c.pickCount + c.fallbackCount))
              : '0.0%';
          return `- \`${c.host}\`: 命中 **${c.pickCount}** / 回退 **${c.fallbackCount}**（命中率 ${formatPct(c.hitRate)}，回退率 ${fallbackRate}，均延迟 ${lat}）`;
        })
      : ['（无 CDN 探测数据）'];

  const dateLabel = daily.date ?? formatUtc8Date(Date.now() - 86_400_000);

  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true, enable_forward: true },
      header: {
        template: 'blue',
        title: {
          tag: 'plain_text',
          content: `少年精灵王 · 玩家与性能日报 (${dateLabel})`,
        },
      },
      elements: [
        {
          tag: 'markdown',
          content:
            `**核心概览**\n` +
            `DAU: **${daily.dau ?? 0}** | 独立会话: **${daily.uniqueSessions ?? 0}** | ` +
            `总事件: **${daily.totalEvents ?? 0}** | ` +
            `错误指纹: **${(summary.errorFingerprints ?? []).length}** | ` +
            `慢查询: **${(summary.slowQueries ?? []).length}**\n` +
            `RSS: **${Number(health.rssMb ?? summary.rssMb ?? 0).toFixed(1)} MB** | ` +
            `DB: **${formatBytes(health.dbSizeBytes ?? summary.dbSizeBytes ?? 0)}** | ` +
            `原始埋点: **${health.telemetryRowCount ?? 0}** 行`,
        },
        { tag: 'hr' },
        {
          tag: 'markdown',
          content: `**最热功能 Top 5**\n${topModalLines.join('\n')}\n\n**0 点击功能**\n${zeroClickText}`,
        },
        { tag: 'hr' },
        {
          tag: 'markdown',
          content: `**FTUE 新手漏斗**\n${ftueLines.join('\n')}`,
        },
        { tag: 'hr' },
        {
          tag: 'markdown',
          content: `**慢接口 Top 5 (按 P95)**\n${slowRouteLines.join('\n')}`,
        },
        { tag: 'hr' },
        {
          tag: 'markdown',
          content: `**限次痛点 (quota_hit)**\n${quotaLines.join('\n')}\n\n**静态资源 CDN 命中与回退**\n${cdnLines.join('\n')}`,
        },
        {
          tag: 'note',
          elements: [
            {
              tag: 'plain_text',
              content: `统计日 ${dateLabel} (UTC+8) | 生成于 ${generatedAt} | 上次裁剪: ${health.lastPrunedAt ?? '未记录'}`,
            },
          ],
        },
      ],
    },
  };
}

function buildSignedWebhookPayload(cardPayload, webhookSecret) {
  if (!webhookSecret) return cardPayload;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const stringToSign = `${timestamp}\n${webhookSecret}`;
  const sign = crypto.createHmac('sha256', stringToSign).digest('base64');
  return { timestamp, sign, ...cardPayload };
}

async function postFeishuWebhook(webhookUrl, webhookSecret, cardPayload, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref();
  try {
    const body = buildSignedWebhookPayload(cardPayload, webhookSecret);
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Feishu webhook HTTP ${res.status}: ${redactSensitiveText(text, { maxLen: 160 })}`);
    }
    return { ok: true, status: res.status };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonWithTimeout(url, headers, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref();
  try {
    const res = await fetch(url, { method: 'GET', headers, signal: controller.signal });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, json, error: res.ok ? null : text.slice(0, 160) };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      json: null,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Realistic synthetic sample data for zero-env `--dry-run` self-demonstration. */
export function buildSyntheticDryRunFixture(nowMs = Date.now()) {
  const nowIso = new Date(nowMs).toISOString();
  const date = formatUtc8Date(nowMs - 86_400_000);

  const healthResult = {
    ok: true,
    status: 200,
    json: { ok: true, uptimeSec: 86_420, wsOnlineCount: 34 },
    error: null,
  };

  // Deliberately include fake sensitive patterns in sample error strings to verify Layer-2 redaction
  const summary = {
    ok: true,
    generatedAt: nowIso,
    windowMinutes: 15,
    rssMb: 274.5,
    dbSizeBytes: 22_334_668,
    health: {
      ok: true,
      status: 'degraded',
      uptimeSec: 86_420,
      wsOnlineCount: 34,
      buildId: 'index-DryRun04.js',
      nodeVersion: process.version,
      rssMb: 274.5,
      heapUsedMb: 118.2,
      dbSizeBytes: 22_334_668,
      telemetryRowCount: 47_588,
      lastPrunedAt: new Date(nowMs - 14 * 3_600_000).toISOString(),
    },
    routePerf: [
      { route: 'PUT /api/saves/:slot', reqCount: 184, err5xx: 1, err5xxRate: 0.0054, p50Ms: 68.4, p95Ms: 412.6, maxMs: 690.2 },
      { route: 'POST /api/pvp/queue', reqCount: 80, err5xx: 6, err5xxRate: 0.075, p50Ms: 31.2, p95Ms: 195.0, maxMs: 340.5 },
      { route: 'POST /api/telemetry', reqCount: 612, err5xx: 0, err5xxRate: 0, p50Ms: 11.8, p95Ms: 48.2, maxMs: 112.0 },
      { route: 'GET /api/saves', reqCount: 142, err5xx: 0, err5xxRate: 0, p50Ms: 9.5, p95Ms: 38.7, maxMs: 79.1 },
      { route: 'GET /api/health', reqCount: 180, err5xx: 0, err5xxRate: 0, p50Ms: 1.2, p95Ms: 3.1, maxMs: 6.4 },
    ],
    slowQueries: [
      { id: 102, createdAt: new Date(nowMs - 120_000).toISOString(), label: 'saves.upsertSlot', durationMs: 84.2 },
      { id: 101, createdAt: new Date(nowMs - 420_000).toISOString(), label: 'telemetry.dailySummary', durationMs: 63.5 },
    ],
    errorFingerprints: [
      {
        fingerprint: 'fp_9a4c12e8b0317f22',
        count: 7,
        uniqueSessions: 4,
        firstSeenAt: new Date(nowMs - 6 * 60_000).toISOString(),
        lastSeenAt: new Date(nowMs - 45_000).toISOString(),
        sampleMessage: 'TypeError: Cannot read properties of undefined (reading hp) for player@example.invalid ?token=sample_secret_value',
        sampleBuildId: 'index-DryRun04.js',
        sampleStack:
          'TypeError: Cannot read properties of undefined\n' +
          '  at resolvePvpTurn (assets/index-DryRun04.js:412:19)\n' +
          '  at dispatchWsFrame (file:///home/demo/app/src/features/pvp/client.ts:88:7)',
        sampleBreadcrumbs: [
          { ts: nowMs - 90_000, kind: 'map', message: 'enter battle_plaza' },
          { ts: nowMs - 60_000, kind: 'modal', message: 'open pvp' },
          { ts: nowMs - 48_000, kind: 'ws', message: 'pvp_queue:matched Authorization: Bearer demo_jwt_placeholder' },
          { ts: nowMs - 46_000, kind: 'battle', message: 'cast skill index=2', data: { turn: 4, token: 'should_redact' } },
        ],
        isNew: true,
      },
      {
        fingerprint: 'fp_2b7e5510a94d8c01',
        count: 3,
        uniqueSessions: 2,
        firstSeenAt: new Date(nowMs - 40 * 60_000).toISOString(),
        lastSeenAt: new Date(nowMs - 10 * 60_000).toISOString(),
        sampleMessage: 'RangeError: AudioContext buffer decode failed',
        sampleBuildId: 'index-DryRun04.js',
        isNew: true,
      },
    ],
    dailyStats: {
      date,
      dau: 128,
      uniqueSessions: 149,
      totalEvents: 47_588,
      topModals: [
        { modalKind: 'summon_circle', openCount: 412, closeCount: 405, uniqueSessions: 121, avgDurationMs: 38_400 },
        { modalKind: 'party', openCount: 289, closeCount: 285, uniqueSessions: 114, avgDurationMs: 22_150 },
        { modalKind: 'world_map', openCount: 241, closeCount: 239, uniqueSessions: 109, avgDurationMs: 6_320 },
        { modalKind: 'hunt_3tier', openCount: 176, closeCount: 172, uniqueSessions: 88, avgDurationMs: 29_800 },
        { modalKind: 'pokedex', openCount: 134, closeCount: 131, uniqueSessions: 74, avgDurationMs: 41_200 },
      ],
      zeroClickModals: ['museum', 'quiz', 'egg_hatchery'],
      ftueFunnel: [
        { step: 0, count: 162, uniqueSessions: 162, dropoffRate: null },
        { step: 1, count: 159, uniqueSessions: 159, dropoffRate: 0.0185 },
        { step: 2, count: 156, uniqueSessions: 156, dropoffRate: 0.0189 },
        { step: 3, count: 118, uniqueSessions: 118, dropoffRate: 0.2436 },
        { step: 4, count: 112, uniqueSessions: 112, dropoffRate: 0.0508 },
      ],
      quotaHits: [
        { activityKey: 'summon_free', count: 94, uniqueSessions: 45 },
        { activityKey: 'hunt_feast', count: 38, uniqueSessions: 27 },
        { activityKey: 'ev_wheel', count: 19, uniqueSessions: 14 },
      ],
      cdnStats: [
        { host: 'cdn-primary.example', pickCount: 1_120, fallbackCount: 18, hitRate: 0.9842, avgLatencyMs: 44.6 },
        { host: 'cdn-backup.example', pickCount: 245, fallbackCount: 29, hitRate: 0.8942, avgLatencyMs: 92.3 },
        { host: 'origin', pickCount: 47, fallbackCount: 0, hitRate: 1.0, avgLatencyMs: 148.0 },
      ],
    },
  };

  // Seed state: one fingerprint inside 30m cooldown, one route already on P95 streak=1
  const seedState = {
    version: 1,
    alertCooldowns: {
      'err:fp_2b7e5510a94d8c01': nowMs - 12 * 60_000, // alerted 12m ago -> 18m remaining
      'p95:PUT /api/saves/:slot': nowMs - 45 * 60_000, // expired 45m ago -> allowed again
    },
    seenErrorFingerprints: {
      fp_2b7e5510a94d8c01: nowMs - 40 * 60_000,
    },
    p95Streaks: {
      'PUT /api/saves/:slot': 1, // becomes streak=2 -> sustained P95 anomaly!
    },
    lastDailyDigestDate: null,
    updatedAt: new Date(nowMs - 5 * 60_000).toISOString(),
  };

  return { healthResult, summary, seedState };
}

function printUsage() {
  console.log(
    [
      'Usage: node scripts/ops-watchdog.mjs [options]',
      '',
      'Options:',
      '  --dry-run            Evaluate without posting to Feishu or running OPS_DIAGNOSE_CMD',
      '                       (uses synthetic fixture if no --base-url + SNJLW_ADMIN_TOKEN)',
      '  --daily              Generate/send the daily player & performance digest card',
      '  --date YYYY-MM-DD    Override digest date (UTC+8; default: yesterday)',
      '  --window MINUTES     Patrol summary window minutes (default: 15)',
      '  --base-url URL       Override SNJLW_BASE_URL for this invocation',
      '  --state PATH         Override OPS_WATCHDOG_STATE_PATH',
      '  --json               Print single JSON document only',
      '  -h, --help           Show this help',
      '',
      'Environment variables (never hardcoded):',
      '  SNJLW_BASE_URL, SNJLW_ADMIN_TOKEN, FEISHU_WEBHOOK_URL, FEISHU_WEBHOOK_SECRET,',
      '  OPS_WATCHDOG_STATE_PATH, OPS_DIAGNOSE_CMD, OPS_WINDOW_MINUTES, OPS_COOLDOWN_MINUTES,',
      '  OPS_P95_THRESHOLD_MS, OPS_SLOW_QUERY_THRESHOLD_MS, OPS_RSS_THRESHOLD_MB,',
      '  OPS_5XX_COUNT_THRESHOLD, OPS_5XX_RATE_THRESHOLD, OPS_SUSTAINED_P95_STREAK,',
      '  OPS_DAILY_DIGEST_HOUR',
    ].join('\n'),
  );
}

async function runDryRun(config, nowMs) {
  const canInspectLive =
    config.explicitBaseUrl && config.baseUrl.length > 0 && config.adminToken.length > 0;

  let mode = 'synthetic';
  let healthResult;
  let summary;
  let seedState;

  if (canInspectLive) {
    mode = 'live-readonly';
    healthResult = await fetchJsonWithTimeout(
      `${config.baseUrl}/api/health`,
      {},
      config.fetchTimeoutMs,
    );
    const targetDate = config.date ?? formatUtc8Date(nowMs - 86_400_000);
    const summaryUrl = config.daily
      ? `${config.baseUrl}/api/admin/ops/summary?window=1440&date=${encodeURIComponent(targetDate)}`
      : `${config.baseUrl}/api/admin/ops/summary?window=${config.windowMinutes}`;
    const summaryRes = await fetchJsonWithTimeout(
      summaryUrl,
      { Authorization: `Bearer ${config.adminToken}` },
      config.fetchTimeoutMs,
    );
    if (!summaryRes.ok || !summaryRes.json) {
      throw new Error(`Failed to fetch ${summaryUrl}: HTTP ${summaryRes.status}`);
    }
    summary = summaryRes.json;
    seedState = loadWatchdogState(config.statePath);
  } else {
    const fixture = buildSyntheticDryRunFixture(nowMs);
    healthResult = fixture.healthResult;
    summary = fixture.summary;
    seedState = fixture.seedState;
  }

  const pass1 = evaluatePatrol({
    healthResult,
    summary,
    state: seedState,
    thresholds: config.thresholds,
    nowMs,
  });

  // Simulate +5m (inside 30m cooldown) and +31m (after cooldown expiry) for dedupe verification
  const pass2WithinCooldown = evaluatePatrol({
    healthResult,
    summary,
    state: pass1.nextState,
    thresholds: config.thresholds,
    nowMs: nowMs + 5 * 60_000,
  });
  const pass3AfterCooldown = evaluatePatrol({
    healthResult,
    summary,
    state: pass2WithinCooldown.nextState,
    thresholds: config.thresholds,
    nowMs: nowMs + config.thresholds.cooldownMs + 60_000,
  });

  const diagnosisPacket = pass1.shouldInvokeLayer2
    ? buildDiagnosisPacket({
        newErrors: pass1.diagNewErrors,
        sustainedSlowRoutes: pass1.diagSustainedRoutes,
        slowQueries: summary.slowQueries ?? [],
        buildId: summary.health?.buildId ?? null,
        windowMinutes: summary.windowMinutes ?? config.windowMinutes,
        generatedAt: new Date(nowMs).toISOString(),
      })
    : null;

  const serializedDiag = diagnosisPacket ? JSON.stringify(diagnosisPacket) : '';
  const redactionCheck = diagnosisPacket
    ? {
        passed:
          !serializedDiag.includes('sample_secret_value') &&
          !serializedDiag.includes('demo_jwt_placeholder') &&
          !serializedDiag.includes('should_redact') &&
          !serializedDiag.includes('player@example.invalid') &&
          !serializedDiag.includes('/home/demo/'),
      }
    : { passed: true };

  const alertCard =
    pass1.activeAlerts.length > 0
      ? buildFeishuAlertCard({
          alerts: pass1.activeAlerts,
          suppressedCount: pass1.suppressedAlerts.length,
          summary,
          diagnosisText: diagnosisPacket
            ? '[dry-run 占位] 已生成脱敏诊断包，未调用 OPS_DIAGNOSE_CMD。'
            : null,
          generatedAt: new Date(nowMs).toISOString(),
          windowMinutes: summary.windowMinutes ?? config.windowMinutes,
        })
      : null;

  const dailyDigestCard = buildFeishuDailyDigestCard({
    summary,
    generatedAt: new Date(nowMs).toISOString(),
  });

  const report = config.daily
    ? {
        ok: true,
        dryRun: true,
        mode,
        dailyOnly: true,
        dailyDigestCard,
      }
    : {
        ok: true,
        dryRun: true,
        mode,
        thresholds: config.thresholds,
        evaluation: {
          candidateCount: pass1.candidates.length,
          activeAlertCount: pass1.activeAlerts.length,
          suppressedAlertCount: pass1.suppressedAlerts.length,
          activeAlerts: pass1.activeAlerts,
          suppressedAlerts: pass1.suppressedAlerts,
          shouldInvokeLayer2: pass1.shouldInvokeLayer2,
        },
        cooldownDedupeCheck: {
          cooldownMinutes: config.thresholds.cooldownMs / 60_000,
          pass1Emitted: pass1.activeAlerts.length,
          pass1Suppressed: pass1.suppressedAlerts.length,
          pass2AtPlus5mEmitted: pass2WithinCooldown.activeAlerts.length,
          pass2AtPlus5mSuppressed: pass2WithinCooldown.suppressedAlerts.length,
          pass3AfterExpiryEmitted: pass3AfterCooldown.activeAlerts.length,
        },
        redactionCheck,
        alertCard,
        dailyDigestCard,
        layer2DiagnosisPacket: diagnosisPacket,
      };

  console.log(JSON.stringify(report, null, 2));
}

async function runLive(config, nowMs) {
  if (!config.baseUrl) {
    console.error('[ops-watchdog] missing SNJLW_BASE_URL (or pass --base-url, or use --dry-run)');
    process.exitCode = 1;
    return;
  }
  if (!config.adminToken) {
    console.error('[ops-watchdog] missing SNJLW_ADMIN_TOKEN (refusing unauthenticated live patrol)');
    process.exitCode = 1;
    return;
  }

  const state = loadWatchdogState(config.statePath);
  const authHeaders = { Authorization: `Bearer ${config.adminToken}` };

  // 1. Daily digest only mode (`--daily`)
  if (config.daily) {
    const targetDate = config.date ?? formatUtc8Date(nowMs - 86_400_000);
    const digestRes = await fetchJsonWithTimeout(
      `${config.baseUrl}/api/admin/ops/summary?window=1440&date=${encodeURIComponent(targetDate)}`,
      authHeaders,
      config.fetchTimeoutMs,
    );
    if (!digestRes.ok || !digestRes.json) {
      console.error(`[ops-watchdog] failed to fetch daily summary: HTTP ${digestRes.status}`);
      process.exitCode = 1;
      return;
    }
    const card = buildFeishuDailyDigestCard({
      summary: digestRes.json,
      generatedAt: new Date(nowMs).toISOString(),
    });
    let delivered = false;
    if (config.webhookUrl) {
      await postFeishuWebhook(config.webhookUrl, config.webhookSecret, card, config.fetchTimeoutMs);
      delivered = true;
    }
    state.lastDailyDigestDate = targetDate;
    saveWatchdogState(config.statePath, state, nowMs);
    console.log(JSON.stringify({ ok: true, daily: true, date: targetDate, delivered }, null, 2));
    return;
  }

  // 2. Layer-1 deterministic patrol
  const healthResult = await fetchJsonWithTimeout(
    `${config.baseUrl}/api/health`,
    {},
    config.fetchTimeoutMs,
  );
  const summaryRes = await fetchJsonWithTimeout(
    `${config.baseUrl}/api/admin/ops/summary?window=${config.windowMinutes}`,
    authHeaders,
    config.fetchTimeoutMs,
  );
  const summary = summaryRes.ok && summaryRes.json ? summaryRes.json : null;

  const evalResult = evaluatePatrol({
    healthResult,
    summary,
    state,
    thresholds: config.thresholds,
    nowMs,
  });

  if (!summary && healthResult.ok) {
    const fp = `summary_http:${summaryRes.status}`;
    const lastSent = evalResult.nextState.alertCooldowns[fp];
    if (typeof lastSent === 'number' && nowMs - lastSent < config.thresholds.cooldownMs) {
      evalResult.suppressedAlerts.push({
        fingerprint: fp,
        kind: 'summary_error',
        lastSentAt: new Date(lastSent).toISOString(),
        remainingSec: Math.max(
          1,
          Math.ceil((config.thresholds.cooldownMs - (nowMs - lastSent)) / 1000),
        ),
      });
    } else {
      evalResult.activeAlerts.push({
        fingerprint: fp,
        kind: 'summary_error',
        severity: 'critical',
        title: 'Ops Summary 接口请求失败',
        detail: `/api/admin/ops/summary 返回 HTTP ${summaryRes.status}`,
      });
      evalResult.nextState.alertCooldowns[fp] = nowMs;
    }
  }

  let diagnosisText = null;
  let layer2Status = 'skipped';
  if (evalResult.shouldInvokeLayer2 && config.diagnoseCmd) {
    const packet = buildDiagnosisPacket({
      newErrors: evalResult.diagNewErrors,
      sustainedSlowRoutes: evalResult.diagSustainedRoutes,
      slowQueries: summary?.slowQueries ?? [],
      buildId: summary?.health?.buildId ?? null,
      windowMinutes: summary?.windowMinutes ?? config.windowMinutes,
      generatedAt: new Date(nowMs).toISOString(),
    });
    const diagRes = await runLayer2Diagnosis(config.diagnoseCmd, packet, config.diagnoseTimeoutMs);
    diagnosisText = diagRes.output ?? `诊断命令未返回结果 (${diagRes.error ?? 'unknown'})`;
    layer2Status = diagRes.ok ? 'ok' : 'error';
  }

  let alertDelivered = false;
  if (evalResult.activeAlerts.length > 0 && config.webhookUrl) {
    const alertCard = buildFeishuAlertCard({
      alerts: evalResult.activeAlerts,
      suppressedCount: evalResult.suppressedAlerts.length,
      summary,
      diagnosisText,
      generatedAt: new Date(nowMs).toISOString(),
      windowMinutes: config.windowMinutes,
    });
    await postFeishuWebhook(
      config.webhookUrl,
      config.webhookSecret,
      alertCard,
      config.fetchTimeoutMs,
    );
    alertDelivered = true;
  }

  // 3. Scheduled UTC+8 daily digest check
  let dailyDigestDelivered = false;
  const yesterdayUtc8 = formatUtc8Date(nowMs - 86_400_000);
  if (
    config.dailyDigestHour !== null &&
    getUtc8Hour(nowMs) === config.dailyDigestHour &&
    evalResult.nextState.lastDailyDigestDate !== yesterdayUtc8
  ) {
    const digestRes = await fetchJsonWithTimeout(
      `${config.baseUrl}/api/admin/ops/summary?window=1440&date=${encodeURIComponent(yesterdayUtc8)}`,
      authHeaders,
      config.fetchTimeoutMs,
    );
    if (digestRes.ok && digestRes.json) {
      const digestCard = buildFeishuDailyDigestCard({
        summary: digestRes.json,
        generatedAt: new Date(nowMs).toISOString(),
      });
      if (config.webhookUrl) {
        await postFeishuWebhook(
          config.webhookUrl,
          config.webhookSecret,
          digestCard,
          config.fetchTimeoutMs,
        );
        dailyDigestDelivered = true;
      }
      evalResult.nextState.lastDailyDigestDate = yesterdayUtc8;
    }
  }

  saveWatchdogState(config.statePath, evalResult.nextState, nowMs);

  console.log(
    JSON.stringify(
      {
        ok: true,
        generatedAt: new Date(nowMs).toISOString(),
        healthStatus: healthResult.status,
        activeAlerts: evalResult.activeAlerts.length,
        suppressedAlerts: evalResult.suppressedAlerts.length,
        alertDelivered,
        layer2Status,
        dailyDigestDelivered,
      },
      null,
      2,
    ),
  );
}

async function main() {
  const config = loadConfig();
  if (config.help) {
    printUsage();
    return;
  }
  const nowMs = Date.now();
  if (config.dryRun) {
    await runDryRun(config, nowMs);
  } else {
    await runLive(config, nowMs);
  }
}

const isMain =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main().catch((err) => {
    console.error('[ops-watchdog] fatal:', redactSensitiveText(err instanceof Error ? err.message : String(err)));
    process.exit(1);
  });
}
