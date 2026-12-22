/**
 * Zero-dependency read-only parser & aggregator for 《少年精灵王》 `obs-spool` NDJSON / NDJSON.GZ logs.
 *
 * Self-contained (Node built-ins only) so the exact same code runs both locally and remotely
 * via `docker exec <container> node --input-type=module -e ...`.
 *
 * Strictly READ-ONLY: never creates, modifies, rotates, or deletes any spool file.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/** All 67 v2 taxonomy codes (mirrors shared/telemetryTaxonomy.ts). */
export const TELEMETRY_CODES = Object.freeze({
  // Funnel & pacing (101..120)
  ftue_15s_beat: 101,
  ftue_2m_breakthrough: 102,
  ftue_10m_surprise: 103,
  pacing_stall_detected: 104,
  catch_attempt_outcome: 105,
  level_catchup_sync: 106,
  boot_stage: 110,
  session_start: 111,
  session_end: 112,
  splash_view: 113,
  auth_attempt: 114,
  register_ok: 115,
  login_ok: 116,
  slot_enter: 117,
  starter_pick: 118,
  ftue_step: 119,
  map_enter: 120,

  // Species & battle (200..207)
  species_appear: 200,
  battle_start: 201,
  battle_win: 202,
  battle_catch: 203,
  battle_defeat: 204,
  species_obtain: 205,
  species_evolve: 206,
  species_party_usage: 207,

  // Gameplay & progression (300..331)
  fusion_result: 300,
  rogue_run_start: 301,
  rogue_relic_pick: 302,
  rogue_run_end: 303,
  chain_catch_peak: 304,
  rift_boss_contrib: 305,
  qol_feature_use: 306,
  summon_use: 310,
  hotspring_start: 311,
  hotspring_done: 312,
  hunt_roll: 313,
  modal_open: 320,
  modal_close: 321,
  pvp_queue: 330,
  pvp_match_end: 331,

  // Economy & quotas (401..406)
  econ_faucet: 401,
  econ_sink: 402,
  econ_arbitrage_guard: 403,
  veteran_migration_claim: 404,
  legacy_vault_redeem: 405,
  quota_hit: 406,

  // Client performance & saveSync (500..506)
  web_vitals: 500,
  frame_profile: 501,
  perf_sample: 502,
  resource_perf_agg: 503,
  asset_cdn_pick: 504,
  asset_fallback: 505,
  save_sync_perf: 506,

  // Errors & reliability (600..605)
  client_error: 600,
  white_screen_detected: 601,
  render_freeze: 602,
  save_sync_anomaly: 603,
  asset_load_error_burst: 604,
  ws_disconnect: 605,

  // Server probes (700..704)
  http_route_1m: 700,
  sqlite_lock_stat: 701,
  sqlite_slow_query: 702,
  runtime_health_1m: 703,
  server_unhandled_error: 704,

  // Feedback & experiments (800..802)
  feedback_open: 800,
  feedback_submit: 801,
  release_ab_assign: 802,
});

export const CODE_TO_NAME = Object.freeze(
  Object.fromEntries(Object.entries(TELEMETRY_CODES).map(([name, code]) => [code, name])),
);

export const EVENT_NAME_TO_CODE = Object.freeze({
  ...TELEMETRY_CODES,
  // Legacy v1 event alias
  pvp_disconnect: 605,
  // Server spool object aliases (from server/ops/spool.ts)
  srv_http_1m: 700,
  srv_sqlite_lock: 701,
  srv_slow_sql: 702,
  srv_health_1m: 703,
  srv_500: 704,
});

const RESOURCE_KIND_NAMES = Object.freeze({
  1: 'img',
  2: 'audio',
  3: 'script',
  4: 'link',
  5: 'other',
});

const SAVE_SYNC_MODE_NAMES = Object.freeze({
  1: 'delta',
  2: 'snapshot',
  3: 'other',
});

function round1(n) {
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : 0;
}

function round2(n) {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function percentile(values, p) {
  if (!values || values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return round1(sorted[idx]);
}

function safeJsonObject(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function computeFallbackFingerprint(code, message, source = '') {
  const norm = `${code}:${String(message || '').replace(/\b\d+\b/g, '<n>').replace(/\s+/g, ' ').trim().slice(0, 180)}|${String(source || '').slice(0, 96)}`;
  return `fp_${crypto.createHash('sha256').update(norm, 'utf8').digest('hex').slice(0, 16)}`;
}

/**
 * Parse a single NDJSON line from `obs-spool`.
 * Supports:
 * - v2 columnar array rows: `[ts, sid, userBucket, bid, tier, mob, code, flags, i1, i2, f1, ext?]`
 * - server / legacy object rows: `{ t, ev, sid?, u?, bid?, map?, step?, meta?, route?, req?, ... }`
 */
export function parseSpoolLine(rawLine) {
  if (typeof rawLine !== 'string') return { ok: false, reason: 'non_string' };
  const trimmed = rawLine.trim();
  if (!trimmed) return { ok: false, reason: 'empty', ignore: true };

  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }

  if (Array.isArray(parsed)) {
    if (parsed.length < 11) return { ok: false, reason: 'short_v2_tuple' };
    const ts = Number(parsed[0]);
    const code = Number(parsed[6]) | 0;
    if (!Number.isFinite(ts) || ts <= 0 || code <= 0) {
      return { ok: false, reason: 'invalid_v2_fields' };
    }
    const extRaw = parsed.length >= 12 ? parsed[11] : null;
    const extObj = safeJsonObject(extRaw);
    return {
      ok: true,
      event: {
        ts,
        code,
        eventName: CODE_TO_NAME[code] || `code_${code}`,
        sid: typeof parsed[1] === 'string' ? parsed[1] : '',
        userBucket: typeof parsed[2] === 'string' ? parsed[2] : '',
        buildId: typeof parsed[3] === 'string' && parsed[3] ? parsed[3] : 'unknown',
        tier: Number.isFinite(Number(parsed[4])) ? Number(parsed[4]) : null,
        mobile: Number(parsed[5]) ? 1 : 0,
        flags: Number(parsed[7]) | 0,
        i1: Number(parsed[8]) | 0,
        i2: Number(parsed[9]) | 0,
        f1: Number.isFinite(Number(parsed[10])) ? Number(parsed[10]) : 0,
        extRaw: typeof extRaw === 'string' ? extRaw : null,
        ext: extObj,
        isServer: code >= 700 && code < 800,
        format: 'v2',
      },
    };
  }

  if (parsed && typeof parsed === 'object') {
    const ts = Number(parsed.t ?? parsed.ts ?? 0);
    const evName = typeof parsed.ev === 'string' ? parsed.ev.trim() : '';
    const codeFromField = Number(parsed.code || 0) | 0;
    const mappedCode = codeFromField > 0 ? codeFromField : (EVENT_NAME_TO_CODE[evName] ?? 0);
    if (!Number.isFinite(ts) || ts <= 0 || (!evName && mappedCode <= 0)) {
      return { ok: false, reason: 'invalid_obj_fields' };
    }
    const metaObj = safeJsonObject(parsed.meta);
    const mergedExt = {
      ...(metaObj || {}),
      ...(parsed.map !== undefined ? { mapId: parsed.map } : {}),
      ...(parsed.step !== undefined ? { tutorialStep: parsed.step } : {}),
      ...(parsed.route !== undefined ? { route: parsed.route } : {}),
      ...(parsed.req !== undefined ? { req: parsed.req } : {}),
      ...(parsed.e4 !== undefined ? { e4: parsed.e4 } : {}),
      ...(parsed.e5 !== undefined ? { e5: parsed.e5 } : {}),
      ...(parsed.p50Us !== undefined ? { p50Us: parsed.p50Us } : {}),
      ...(parsed.p95Us !== undefined ? { p95Us: parsed.p95Us } : {}),
      ...(parsed.maxUs !== undefined ? { maxUs: parsed.maxUs } : {}),
      ...(parsed.label !== undefined ? { label: parsed.label } : {}),
      ...(parsed.ms !== undefined ? { ms: parsed.ms } : {}),
      ...(parsed.fp !== undefined ? { fp: parsed.fp } : {}),
      ...(parsed.msg !== undefined ? { msg: parsed.msg } : {}),
      ...(parsed.stack !== undefined ? { stack: parsed.stack } : {}),
    };
    const isServer = mappedCode >= 700 && mappedCode < 800 || evName.startsWith('srv_');
    return {
      ok: true,
      event: {
        ts,
        code: mappedCode,
        eventName: CODE_TO_NAME[mappedCode] || evName || `code_${mappedCode}`,
        sid: typeof parsed.sid === 'string' ? parsed.sid : '',
        userBucket: typeof parsed.u === 'string' ? parsed.u : '',
        buildId: typeof parsed.bid === 'string' && parsed.bid ? parsed.bid : 'unknown',
        tier: null,
        mobile: 0,
        flags: 0,
        i1: Number.isFinite(Number(parsed.step)) ? Number(parsed.step) : 0,
        i2: 0,
        f1: Number.isFinite(Number(parsed.ms)) ? Number(parsed.ms) : 0,
        extRaw: typeof parsed.meta === 'string' ? parsed.meta : null,
        ext: Object.keys(mergedExt).length > 0 ? mergedExt : null,
        isServer,
        format: isServer ? 'server_obj' : 'legacy_obj',
      },
    };
  }

  return { ok: false, reason: 'unsupported_json_type' };
}

function createPulseAcc() {
  return {
    totalEvents: 0,
    clientEvents: 0,
    serverEvents: 0,
    sessions: new Set(),
    users: new Set(),
    mobileSessions: new Set(),
    errorEvents: 0,
    errorSessions: new Set(),
  };
}

function recordPulse(acc, ev) {
  acc.totalEvents += 1;
  if (ev.isServer) {
    acc.serverEvents += 1;
  } else {
    acc.clientEvents += 1;
    if (ev.sid) {
      acc.sessions.add(ev.sid);
      if (ev.mobile) acc.mobileSessions.add(ev.sid);
    }
    if (ev.userBucket) acc.users.add(ev.userBucket);
    if (ev.code >= 600 && ev.code <= 605) {
      acc.errorEvents += 1;
      if (ev.sid) acc.errorSessions.add(ev.sid);
    }
  }
}

function finalizePulse(acc) {
  const uniqueSessions = acc.sessions.size;
  const errorSessions = acc.errorSessions.size;
  return {
    totalEvents: acc.totalEvents,
    clientEvents: acc.clientEvents,
    serverEvents: acc.serverEvents,
    uniqueSessions,
    uniqueUsers: acc.users.size,
    mobileSessions: acc.mobileSessions.size,
    errorEvents: acc.errorEvents,
    errorSessions,
    errorSessionRatePct: uniqueSessions > 0 ? round2((errorSessions * 100) / uniqueSessions) : 0,
    errorEventRatePct: acc.clientEvents > 0 ? round2((acc.errorEvents * 100) / acc.clientEvents) : 0,
  };
}

export function createSpoolAggregator(options = {}) {
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const hasExplicitHours = Number.isFinite(options.hours) && options.hours > 0;
  const windowHours = hasExplicitHours ? options.hours : (Number.isFinite(options.days) && options.days > 0 ? options.days * 24 : 7 * 24);
  const windowDays = round2(windowHours / 24);
  const errorLimit = Number.isInteger(options.errorLimit) && options.errorLimit > 0 ? options.errorLimit : 30;

  const sinceWindowMs = nowMs - windowHours * 3600_000;
  const since24hMs = nowMs - 24 * 3600_000;
  const since7dMs = nowMs - 7 * 24 * 3600_000;

  let totalLines = 0;
  let parsedEvents = 0;
  let inWindowEvents = 0;
  let outOfWindowEvents = 0;
  let badLines = 0;
  let minTs = Infinity;
  let maxTs = 0;

  const pulseWindow = createPulseAcc();
  const pulse24h = createPulseAcc();
  const pulse7d = createPulseAcc();

  const buildStats = new Map(); // bid -> { events, sessions }
  const codeBreakdown = new Map(); // code -> { code, name, count, sessions }

  // 1. Client errors (600) & reliability (601..605)
  const errorGroups = new Map(); // fp -> detail
  const stabilityCounts = {
    client_error: { count: 0, sessions: new Set() },
    white_screen_detected: { count: 0, sessions: new Set() },
    render_freeze: { count: 0, sessions: new Set() },
    save_sync_anomaly: { count: 0, sessions: new Set() },
    asset_load_error_burst: { count: 0, sessions: new Set() },
    ws_disconnect: { count: 0, sessions: new Set() },
  };
  const reliabilitySamples = [];

  // 2. Funnel & pacing (101..120)
  const funnelEvents = new Map(); // name -> { code, count, sessions }
  const ftueSteps = new Map(); // step -> { count, sessions }
  const mapVisits = new Map(); // mapId -> { count, sessions }
  const pacingStalls = [];
  const catchOutcomes = new Map(); // outcome -> count

  // 3. Gameplay & modals (200..207, 300..331)
  const battleCounts = new Map(); // name -> { count, sessions }
  const gameplayCounts = new Map(); // name -> { count, sessions }
  const modalMap = new Map(); // modalKind -> { opens, closes, sessions, durations, reasons }
  const pvpSummary = { queueActions: {}, matchResults: {}, matchEndReasons: {}, turns: [], durations: [] };

  // 4. Performance (500..506)
  const vitals = { fcp: [], lcp: [], cls: [], inp: [], ttfb: [] };
  const frameStats = {
    samples: 0,
    mobileSamples: 0,
    lowFpsSamples: 0,
    fpsValues: [],
    p50Values: [],
    p95Values: [],
    p99Values: [],
    maxMsValues: [],
    jankPctValues: [],
    longTasksTotal: 0,
    tbtMsTotal: 0,
    heapMbValues: [],
    ops: new Map(), // opId -> { count, weightedSum, maxMs }
  };
  const perfSamples = { count: 0, bootMs: [], fcpMs: [], avgFps: [], lowFpsPct: [], slowAssetCountTotal: 0 };
  const resourcePerf = {
    samples: 0,
    totalAssets: 0,
    slowAssets: 0,
    maxAssetMs: 0,
    cacheHitSum: 0,
    byKind: new Map(), // kindName -> { count, slow, maxMs, kb }
  };
  const cdnPicks = new Map(); // host -> { count, latencies }
  const cdnFallbacks = new Map(); // from->to -> { count, demotedCount, assetKinds }
  const saveSyncPerf = {
    count: 0,
    non2xx: 0,
    modes: {},
    rtts: [],
    bytes: [],
    fallbackReasons: {},
  };

  // 5. Server probes (700..704)
  const httpRoutes = new Map(); // route -> { req, e4, e5, p50MsMax, p95MsMax, maxMs, buckets }
  const slowQueries = new Map(); // label -> { count, totalMs, maxMs }
  let slowQueryTotal = 0;
  const serverErrors = new Map(); // fp -> { fp, route, msg, count, latestAt }
  let serverErrorTotal = 0;
  let sqliteLockEvents = 0;
  let runtimeHealthEvents = 0;

  function incCountSessions(map, key, code, sid) {
    let rec = map.get(key);
    if (!rec) {
      rec = { code, count: 0, sessions: new Set() };
      map.set(key, rec);
    }
    rec.count += 1;
    if (sid) rec.sessions.add(sid);
  }

  function addEvent(ev) {
    parsedEvents += 1;
    if (ev.ts < minTs) minTs = ev.ts;
    if (ev.ts > maxTs) maxTs = ev.ts;

    if (ev.ts >= since24hMs && ev.ts <= nowMs + 86_400_000) {
      recordPulse(pulse24h, ev);
    }
    if (ev.ts >= since7dMs && ev.ts <= nowMs + 86_400_000) {
      recordPulse(pulse7d, ev);
    }
    if (ev.ts < sinceWindowMs) {
      outOfWindowEvents += 1;
      return;
    }

    inWindowEvents += 1;
    recordPulse(pulseWindow, ev);

    // Build stats
    let bRec = buildStats.get(ev.buildId);
    if (!bRec) {
      bRec = { buildId: ev.buildId, events: 0, sessions: new Set() };
      buildStats.set(ev.buildId, bRec);
    }
    bRec.events += 1;
    if (ev.sid) bRec.sessions.add(ev.sid);

    // Code breakdown
    let cRec = codeBreakdown.get(ev.code);
    if (!cRec) {
      cRec = { code: ev.code, name: ev.eventName, count: 0, sessions: new Set() };
      codeBreakdown.set(ev.code, cRec);
    }
    cRec.count += 1;
    if (ev.sid) cRec.sessions.add(ev.sid);

    const ext = ev.ext || {};

    // Funnel & pacing (101..120)
    if (ev.code >= 101 && ev.code <= 120) {
      incCountSessions(funnelEvents, ev.eventName, ev.code, ev.sid);
      if (ev.code === 119) {
        const step = Number.isInteger(ext.tutorialStep) ? ext.tutorialStep : ev.i1;
        let sRec = ftueSteps.get(step);
        if (!sRec) {
          sRec = { step, count: 0, sessions: new Set() };
          ftueSteps.set(step, sRec);
        }
        sRec.count += 1;
        if (ev.sid) sRec.sessions.add(ev.sid);
      } else if (ev.code === 120) {
        const mapId = typeof ext.mapId === 'string' && ext.mapId ? ext.mapId : 'unknown';
        let mRec = mapVisits.get(mapId);
        if (!mRec) {
          mRec = { mapId, count: 0, sessions: new Set() };
          mapVisits.set(mapId, mRec);
        }
        mRec.count += 1;
        if (ev.sid) mRec.sessions.add(ev.sid);
      } else if (ev.code === 104) {
        if (pacingStalls.length < 50) {
          pacingStalls.push({
            at: new Date(ev.ts).toISOString(),
            sid: ev.sid || null,
            step: ext.tutorialStep ?? ev.i1,
            stallSec: ev.f1 || ext.stallSec || 0,
            mapId: ext.mapId || null,
            reason: ext.reason || ext.stage || null,
          });
        }
      } else if (ev.code === 105) {
        const outcome = String(ext.outcome ?? ext.result ?? ev.i1);
        catchOutcomes.set(outcome, (catchOutcomes.get(outcome) || 0) + 1);
      }
      return;
    }

    // Species & battle (200..207)
    if (ev.code >= 200 && ev.code <= 207) {
      incCountSessions(battleCounts, ev.eventName, ev.code, ev.sid);
      return;
    }

    // Gameplay & modals (300..331)
    if (ev.code >= 300 && ev.code <= 331) {
      incCountSessions(gameplayCounts, ev.eventName, ev.code, ev.sid);
      if (ev.code === 320 || ev.code === 321) {
        const kind = typeof ext.modalKind === 'string' && ext.modalKind ? ext.modalKind : 'unknown';
        let mRec = modalMap.get(kind);
        if (!mRec) {
          mRec = { modalKind: kind, opens: 0, closes: 0, sessions: new Set(), durations: [], reasons: {} };
          modalMap.set(kind, mRec);
        }
        if (ev.sid) mRec.sessions.add(ev.sid);
        if (ev.code === 320) {
          mRec.opens += 1;
        } else {
          mRec.closes += 1;
          const dur = Number(ext.durationMs);
          if (Number.isFinite(dur) && dur >= 0) mRec.durations.push(dur);
          const reason = typeof ext.reason === 'string' && ext.reason ? ext.reason : 'unknown';
          mRec.reasons[reason] = (mRec.reasons[reason] || 0) + 1;
        }
      } else if (ev.code === 330) {
        const action = typeof ext.action === 'string' ? ext.action : 'unknown';
        pvpSummary.queueActions[action] = (pvpSummary.queueActions[action] || 0) + 1;
      } else if (ev.code === 331) {
        const res = typeof ext.result === 'string' ? ext.result : 'unknown';
        const reason = typeof ext.reason === 'string' ? ext.reason : 'unknown';
        pvpSummary.matchResults[res] = (pvpSummary.matchResults[res] || 0) + 1;
        pvpSummary.matchEndReasons[reason] = (pvpSummary.matchEndReasons[reason] || 0) + 1;
        if (Number.isFinite(Number(ext.turns))) pvpSummary.turns.push(Number(ext.turns));
        if (Number.isFinite(Number(ext.durationMs))) pvpSummary.durations.push(Number(ext.durationMs));
      }
      return;
    }

    // Performance (500..506)
    if (ev.code === 500) {
      if (ev.i1 > 0) vitals.fcp.push(ev.i1);
      if (ev.i2 > 0) vitals.lcp.push(ev.i2);
      if (ev.f1 >= 0) vitals.cls.push(round2(ev.f1 / 1000));
      if (Number.isFinite(Number(ext.inpMs)) && Number(ext.inpMs) > 0) vitals.inp.push(Number(ext.inpMs));
      if (Number.isFinite(Number(ext.ttfbMs)) && Number(ext.ttfbMs) > 0) vitals.ttfb.push(Number(ext.ttfbMs));
      return;
    }
    if (ev.code === 501) {
      const fps = (ev.i1 >>> 8) & 255;
      const jankPct = (ev.i1 >>> 16) & 255;
      const ltN = ev.i2 & 4095;
      const ltTbt = ev.i2 >>> 12;
      frameStats.samples += 1;
      if (ev.mobile) frameStats.mobileSamples += 1;
      if (fps > 0) {
        frameStats.fpsValues.push(fps);
        if (fps < 30) frameStats.lowFpsSamples += 1;
      }
      frameStats.jankPctValues.push(jankPct);
      frameStats.longTasksTotal += ltN;
      frameStats.tbtMsTotal += ltTbt;
      if (ev.f1 > 0) frameStats.p95Values.push(ev.f1);
      if (Number.isFinite(Number(ext.p50))) frameStats.p50Values.push(Number(ext.p50));
      if (Number.isFinite(Number(ext.p99))) frameStats.p99Values.push(Number(ext.p99));
      if (Number.isFinite(Number(ext.maxMs))) frameStats.maxMsValues.push(Number(ext.maxMs));
      if (Number.isFinite(Number(ext.heapMB)) && Number(ext.heapMB) > 0) frameStats.heapMbValues.push(Number(ext.heapMB));
      if (Array.isArray(ext.ops)) {
        for (const op of ext.ops) {
          if (!Array.isArray(op) || op.length < 4) continue;
          const [opId, cnt, avgMs, maxMs] = op.map(Number);
          if (!Number.isFinite(opId) || !Number.isFinite(cnt) || cnt <= 0) continue;
          let oRec = frameStats.ops.get(opId);
          if (!oRec) {
            oRec = { opId, count: 0, weightedSum: 0, maxMs: 0 };
            frameStats.ops.set(opId, oRec);
          }
          oRec.count += cnt;
          oRec.weightedSum += cnt * (Number.isFinite(avgMs) ? avgMs : 0);
          if (Number.isFinite(maxMs) && maxMs > oRec.maxMs) oRec.maxMs = maxMs;
        }
      }
      return;
    }
    if (ev.code === 502) {
      perfSamples.count += 1;
      if (Number.isFinite(Number(ext.bootMs))) perfSamples.bootMs.push(Number(ext.bootMs));
      if (Number.isFinite(Number(ext.fcpMs))) perfSamples.fcpMs.push(Number(ext.fcpMs));
      if (Number.isFinite(Number(ext.avgFps))) perfSamples.avgFps.push(Number(ext.avgFps));
      if (Number.isFinite(Number(ext.lowFpsPct))) perfSamples.lowFpsPct.push(Number(ext.lowFpsPct));
      if (Number.isFinite(Number(ext.slowAssetCount))) perfSamples.slowAssetCountTotal += Number(ext.slowAssetCount);
      return;
    }
    if (ev.code === 503) {
      const kindId = ev.i1 & 15;
      const kindName = RESOURCE_KIND_NAMES[kindId] || 'other';
      const count = (ev.i1 >>> 4) & 4095;
      const slow = (ev.i1 >>> 16) & 4095;
      const kb = Math.max(0, ev.i2);
      const cachePct = ev.f1;
      const maxMs = Number.isFinite(Number(ext.maxMs)) ? Number(ext.maxMs) : 0;
      resourcePerf.samples += 1;
      resourcePerf.totalAssets += count;
      resourcePerf.slowAssets += slow;
      if (maxMs > resourcePerf.maxAssetMs) resourcePerf.maxAssetMs = maxMs;
      resourcePerf.cacheHitSum += cachePct;
      let kRec = resourcePerf.byKind.get(kindName);
      if (!kRec) {
        kRec = { kind: kindName, count: 0, slow: 0, maxMs: 0, transferKb: 0 };
        resourcePerf.byKind.set(kindName, kRec);
      }
      kRec.count += count;
      kRec.slow += slow;
      kRec.transferKb += kb;
      if (maxMs > kRec.maxMs) kRec.maxMs = maxMs;
      return;
    }
    if (ev.code === 504) {
      const host = typeof ext.host === 'string' && ext.host ? ext.host : 'unknown';
      let rec = cdnPicks.get(host);
      if (!rec) {
        rec = { host, count: 0, latencies: [] };
        cdnPicks.set(host, rec);
      }
      rec.count += 1;
      if (Number.isFinite(Number(ext.latencyMs))) rec.latencies.push(Number(ext.latencyMs));
      return;
    }
    if (ev.code === 505) {
      const fromHost = typeof ext.fromHost === 'string' && ext.fromHost ? ext.fromHost : 'unknown';
      const toHost = typeof ext.toHost === 'string' && ext.toHost ? ext.toHost : 'unknown';
      const key = `${fromHost} -> ${toHost}`;
      let rec = cdnFallbacks.get(key);
      if (!rec) {
        rec = { pair: key, fromHost, toHost, count: 0, demotedCount: 0, assetKinds: {} };
        cdnFallbacks.set(key, rec);
      }
      rec.count += 1;
      if (ext.demoted) rec.demotedCount += 1;
      const ak = typeof ext.assetKind === 'string' && ext.assetKind ? ext.assetKind : 'other';
      rec.assetKinds[ak] = (rec.assetKinds[ak] || 0) + 1;
      return;
    }
    if (ev.code === 506) {
      saveSyncPerf.count += 1;
      const modeName = SAVE_SYNC_MODE_NAMES[ev.i1 & 15] || 'other';
      const status = ev.i1 >>> 4;
      saveSyncPerf.modes[modeName] = (saveSyncPerf.modes[modeName] || 0) + 1;
      if (status > 0 && (status < 200 || status >= 300)) saveSyncPerf.non2xx += 1;
      if (ev.f1 >= 0) saveSyncPerf.rtts.push(ev.f1);
      if (ev.i2 >= 0) saveSyncPerf.bytes.push(ev.i2);
      if (typeof ext.fallbackReason === 'string' && ext.fallbackReason) {
        saveSyncPerf.fallbackReasons[ext.fallbackReason] =
          (saveSyncPerf.fallbackReasons[ext.fallbackReason] || 0) + 1;
      }
      return;
    }

    // Errors & reliability (600..605)
    if (ev.code >= 600 && ev.code <= 605) {
      const bucket = stabilityCounts[ev.eventName];
      if (bucket) {
        bucket.count += 1;
        if (ev.sid) bucket.sessions.add(ev.sid);
      }
      const msg =
        (typeof ext.msg === 'string' && ext.msg.trim()) ||
        (typeof ext.message === 'string' && ext.message.trim()) ||
        (ev.extRaw ? ev.extRaw.slice(0, 180) : `${ev.eventName} (i1=${ev.i1}, i2=${ev.i2})`);
      const src =
        (typeof ext.src === 'string' && ext.src) ||
        (typeof ext.source === 'string' && ext.source) ||
        '';
      const fp =
        (typeof ext.fp === 'string' && ext.fp.trim()) ||
        (typeof ext.fingerprint === 'string' && ext.fingerprint.trim()) ||
        computeFallbackFingerprint(ev.code, msg, src);

      if (ev.code === 600) {
        let g = errorGroups.get(fp);
        if (!g) {
          g = {
            fingerprint: fp,
            code: ev.code,
            eventName: ev.eventName,
            message: msg.slice(0, 240),
            count: 0,
            sessions: new Set(),
            builds: new Set(),
            firstTs: ev.ts,
            latestTs: ev.ts,
            sampleSource: src || null,
            sampleMap: typeof ext.mapId === 'string' ? ext.mapId : null,
          };
          errorGroups.set(fp, g);
        }
        g.count += 1;
        if (ev.sid) g.sessions.add(ev.sid);
        if (ev.buildId) g.builds.add(ev.buildId);
        if (ev.ts < g.firstTs) g.firstTs = ev.ts;
        if (ev.ts > g.latestTs) {
          g.latestTs = ev.ts;
          if (msg) g.message = msg.slice(0, 240);
          if (src) g.sampleSource = src;
        }
      } else if (reliabilitySamples.length < 50) {
        reliabilitySamples.push({
          at: new Date(ev.ts).toISOString(),
          code: ev.code,
          eventName: ev.eventName,
          fingerprint: fp,
          buildId: ev.buildId,
          sid: ev.sid || null,
          i1: ev.i1,
          i2: ev.i2,
          f1: ev.f1,
          message: msg.slice(0, 180),
        });
      }
      return;
    }

    // Server probes (700..704)
    if (ev.code === 700) {
      const route = typeof ext.route === 'string' && ext.route ? ext.route : 'unknown';
      const req = Number.isFinite(Number(ext.req)) ? Number(ext.req) : 1;
      const e4 = Number.isFinite(Number(ext.e4)) ? Number(ext.e4) : 0;
      const e5 = Number.isFinite(Number(ext.e5)) ? Number(ext.e5) : 0;
      const p50Ms = Number.isFinite(Number(ext.p50Us)) ? Number(ext.p50Us) / 1000 : 0;
      const p95Ms = Number.isFinite(Number(ext.p95Us)) ? Number(ext.p95Us) / 1000 : 0;
      const maxMs = Number.isFinite(Number(ext.maxUs)) ? Number(ext.maxUs) / 1000 : 0;
      let rRec = httpRoutes.get(route);
      if (!rRec) {
        rRec = { route, req: 0, e4: 0, e5: 0, p50MsMax: 0, p95MsMax: 0, maxMs: 0, buckets: 0 };
        httpRoutes.set(route, rRec);
      }
      rRec.req += req;
      rRec.e4 += e4;
      rRec.e5 += e5;
      rRec.buckets += 1;
      if (p50Ms > rRec.p50MsMax) rRec.p50MsMax = p50Ms;
      if (p95Ms > rRec.p95MsMax) rRec.p95MsMax = p95Ms;
      if (maxMs > rRec.maxMs) rRec.maxMs = maxMs;
      return;
    }
    if (ev.code === 701) {
      sqliteLockEvents += 1;
      return;
    }
    if (ev.code === 702) {
      slowQueryTotal += 1;
      const label = typeof ext.label === 'string' && ext.label ? ext.label : 'unknown';
      const ms = Number.isFinite(Number(ext.ms)) ? Number(ext.ms) : ev.f1;
      let qRec = slowQueries.get(label);
      if (!qRec) {
        qRec = { label, count: 0, totalMs: 0, maxMs: 0 };
        slowQueries.set(label, qRec);
      }
      qRec.count += 1;
      qRec.totalMs += ms;
      if (ms > qRec.maxMs) qRec.maxMs = ms;
      return;
    }
    if (ev.code === 703) {
      runtimeHealthEvents += 1;
      return;
    }
    if (ev.code === 704) {
      serverErrorTotal += 1;
      const route = typeof ext.route === 'string' && ext.route ? ext.route : '/api/unknown';
      const msg = typeof ext.msg === 'string' && ext.msg ? ext.msg : 'Unhandled server error';
      const fp =
        (typeof ext.fp === 'string' && ext.fp) || computeFallbackFingerprint(704, `${route}:${msg}`);
      let sRec = serverErrors.get(fp);
      if (!sRec) {
        sRec = { fingerprint: fp, route, message: msg.slice(0, 200), count: 0, latestTs: ev.ts };
        serverErrors.set(fp, sRec);
      }
      sRec.count += 1;
      if (ev.ts > sRec.latestTs) sRec.latestTs = ev.ts;
    }
  }

  function ingestLine(line) {
    if (typeof line !== 'string' || !line.trim()) return;
    totalLines += 1;
    const res = parseSpoolLine(line);
    if (!res.ok) {
      if (!res.ignore) badLines += 1;
      return;
    }
    addEvent(res.event);
  }

  function ingestText(text) {
    const lines = String(text || '').split(/\r?\n/);
    for (const line of lines) {
      ingestLine(line);
    }
  }

  function finalize(fileMeta = {}) {
    const errorRanking = [...errorGroups.values()]
      .sort((a, b) => b.count - a.count || b.sessions.size - a.sessions.size || b.latestTs - a.latestTs)
      .slice(0, errorLimit)
      .map((g) => ({
        fingerprint: g.fingerprint,
        code: g.code,
        eventName: g.eventName,
        message: g.message,
        count: g.count,
        affectedSessions: g.sessions.size,
        builds: [...g.builds].sort(),
        firstAt: new Date(g.firstTs).toISOString(),
        latestAt: new Date(g.latestTs).toISOString(),
        sampleSource: g.sampleSource,
        sampleMap: g.sampleMap,
      }));

    const modalRows = [...modalMap.values()]
      .sort((a, b) => b.opens - a.opens || b.closes - a.closes)
      .map((m) => ({
        modalKind: m.modalKind,
        opens: m.opens,
        closes: m.closes,
        uniqueSessions: m.sessions.size,
        avgDurationMs:
          m.durations.length > 0
            ? Math.round(m.durations.reduce((s, x) => s + x, 0) / m.durations.length)
            : 0,
        p95DurationMs: Math.round(percentile(m.durations, 0.95)),
        maxDurationMs: m.durations.length > 0 ? Math.round(Math.max(...m.durations)) : 0,
        exitReasons: m.reasons,
      }));

    const httpRouteRows = [...httpRoutes.values()]
      .sort((a, b) => b.e5 - a.e5 || b.maxMs - a.maxMs || b.req - a.req)
      .map((r) => ({
        route: r.route,
        req: r.req,
        e4: r.e4,
        e5: r.e5,
        error5xxRatePct: r.req > 0 ? round2((r.e5 * 100) / r.req) : 0,
        p50MsMax: round1(r.p50MsMax),
        p95MsMax: round1(r.p95MsMax),
        maxMs: round1(r.maxMs),
      }));

    const slowQueryRows = [...slowQueries.values()]
      .sort((a, b) => b.count - a.count || b.maxMs - a.maxMs)
      .map((q) => ({
        label: q.label,
        count: q.count,
        avgMs: round1(q.totalMs / q.count),
        maxMs: round1(q.maxMs),
      }));

    const serverErrorRows = [...serverErrors.values()]
      .sort((a, b) => b.count - a.count || b.latestTs - a.latestTs)
      .map((s) => ({
        fingerprint: s.fingerprint,
        route: s.route,
        message: s.message,
        count: s.count,
        latestAt: new Date(s.latestTs).toISOString(),
      }));

    const fpsAvg =
      frameStats.fpsValues.length > 0
        ? round1(frameStats.fpsValues.reduce((s, x) => s + x, 0) / frameStats.fpsValues.length)
        : 0;
    const jankAvg =
      frameStats.jankPctValues.length > 0
        ? round1(frameStats.jankPctValues.reduce((s, x) => s + x, 0) / frameStats.jankPctValues.length)
        : 0;

    return {
      schema: 'snjlw.spool.summary.v1',
      meta: {
        source: 'spool',
        spoolDir: fileMeta.spoolDir ?? null,
        filesRead: fileMeta.filesRead ?? 0,
        ndjsonFiles: fileMeta.ndjsonFiles ?? 0,
        gzFiles: fileMeta.gzFiles ?? 0,
        corruptFiles: fileMeta.corruptFiles ?? [],
        totalLines,
        parsedEvents,
        inWindowEvents,
        outOfWindowEvents,
        badLines,
        minTsIso: Number.isFinite(minTs) ? new Date(minTs).toISOString() : null,
        maxTsIso: maxTs > 0 ? new Date(maxTs).toISOString() : null,
        windowHours,
        windowDays,
        collectedAt: new Date(nowMs).toISOString(),
      },
      pulse: {
        window: finalizePulse(pulseWindow),
        last24h: finalizePulse(pulse24h),
        last7d: finalizePulse(pulse7d),
        builds: [...buildStats.values()]
          .sort((a, b) => b.events - a.events)
          .map((b) => ({ buildId: b.buildId, events: b.events, uniqueSessions: b.sessions.size })),
      },
      errors: {
        total: stabilityCounts.client_error.count,
        uniqueFingerprints: errorGroups.size,
        affectedSessions: stabilityCounts.client_error.sessions.size,
        ranking: errorRanking,
      },
      signals: {
        funnel: {
          events: [...funnelEvents.entries()]
            .sort((a, b) => a[1].code - b[1].code)
            .map(([name, rec]) => ({ code: rec.code, name, count: rec.count, uniqueSessions: rec.sessions.size })),
          ftueStepDistribution: [...ftueSteps.values()]
            .sort((a, b) => a.step - b.step)
            .map((s) => ({ step: s.step, count: s.count, uniqueSessions: s.sessions.size })),
          topMaps: [...mapVisits.values()]
            .sort((a, b) => b.count - a.count)
            .slice(0, 20)
            .map((m) => ({ mapId: m.mapId, count: m.count, uniqueSessions: m.sessions.size })),
          stallsCount: pacingStalls.length,
          stalls: pacingStalls,
          catchOutcomes: Object.fromEntries(catchOutcomes.entries()),
        },
        gameplayAndModals: {
          battleEvents: [...battleCounts.entries()]
            .sort((a, b) => a[1].code - b[1].code)
            .map(([name, rec]) => ({ code: rec.code, name, count: rec.count, uniqueSessions: rec.sessions.size })),
          gameplayEvents: [...gameplayCounts.entries()]
            .sort((a, b) => a[1].code - b[1].code)
            .map(([name, rec]) => ({ code: rec.code, name, count: rec.count, uniqueSessions: rec.sessions.size })),
          modals: modalRows,
          pvp: {
            queueActions: pvpSummary.queueActions,
            matchResults: pvpSummary.matchResults,
            matchEndReasons: pvpSummary.matchEndReasons,
            avgTurns:
              pvpSummary.turns.length > 0
                ? round1(pvpSummary.turns.reduce((s, x) => s + x, 0) / pvpSummary.turns.length)
                : 0,
            avgDurationMs:
              pvpSummary.durations.length > 0
                ? Math.round(pvpSummary.durations.reduce((s, x) => s + x, 0) / pvpSummary.durations.length)
                : 0,
          },
        },
        performance: {
          webVitals: {
            samples: Math.max(vitals.fcp.length, vitals.lcp.length, vitals.ttfb.length),
            fcpP50Ms: percentile(vitals.fcp, 0.5),
            fcpP95Ms: percentile(vitals.fcp, 0.95),
            lcpP50Ms: percentile(vitals.lcp, 0.5),
            lcpP95Ms: percentile(vitals.lcp, 0.95),
            clsP95: percentile(vitals.cls, 0.95),
            inpP95Ms: percentile(vitals.inp, 0.95),
            ttfbP50Ms: percentile(vitals.ttfb, 0.5),
          },
          frameProfile: {
            samples: frameStats.samples,
            mobileSamples: frameStats.mobileSamples,
            lowFpsSamples: frameStats.lowFpsSamples,
            lowFpsSamplePct:
              frameStats.samples > 0 ? round1((frameStats.lowFpsSamples * 100) / frameStats.samples) : 0,
            avgFps: fpsAvg,
            p50FrameMs: percentile(frameStats.p50Values, 0.5),
            p95FrameMs: percentile(frameStats.p95Values, 0.95),
            p99FrameMs: percentile(frameStats.p99Values, 0.99),
            maxFrameMs: frameStats.maxMsValues.length > 0 ? round1(Math.max(...frameStats.maxMsValues)) : 0,
            avgJankPct: jankAvg,
            longTasksTotal: frameStats.longTasksTotal,
            tbtMsTotal: frameStats.tbtMsTotal,
            heapP95Mb: percentile(frameStats.heapMbValues, 0.95),
            topSlowOps: [...frameStats.ops.values()]
              .map((o) => ({
                opId: o.opId,
                count: o.count,
                avgMs: round1(o.weightedSum / o.count),
                maxMs: round1(o.maxMs),
              }))
              .sort((a, b) => b.maxMs - a.maxMs || b.avgMs - a.avgMs)
              .slice(0, 10),
          },
          perfSamples: {
            count: perfSamples.count,
            bootP50Ms: percentile(perfSamples.bootMs, 0.5),
            bootP95Ms: percentile(perfSamples.bootMs, 0.95),
            avgFpsP50: percentile(perfSamples.avgFps, 0.5),
            slowAssetCountTotal: perfSamples.slowAssetCountTotal,
          },
          resourcePerf: {
            samples: resourcePerf.samples,
            totalAssets: resourcePerf.totalAssets,
            slowAssets: resourcePerf.slowAssets,
            slowAssetRatePct:
              resourcePerf.totalAssets > 0
                ? round2((resourcePerf.slowAssets * 100) / resourcePerf.totalAssets)
                : 0,
            maxAssetMs: round1(resourcePerf.maxAssetMs),
            avgCacheHitPct:
              resourcePerf.samples > 0 ? round1(resourcePerf.cacheHitSum / resourcePerf.samples) : 0,
            byKind: [...resourcePerf.byKind.values()].sort((a, b) => b.slow - a.slow || b.count - a.count),
          },
          cdn: {
            picks: [...cdnPicks.values()]
              .sort((a, b) => b.count - a.count)
              .map((c) => ({
                host: c.host,
                count: c.count,
                p50LatencyMs: percentile(c.latencies, 0.5),
                p95LatencyMs: percentile(c.latencies, 0.95),
              })),
            fallbackTotal: [...cdnFallbacks.values()].reduce((s, x) => s + x.count, 0),
            fallbacks: [...cdnFallbacks.values()].sort((a, b) => b.count - a.count),
          },
          saveSyncPerf: {
            count: saveSyncPerf.count,
            non2xx: saveSyncPerf.non2xx,
            modes: saveSyncPerf.modes,
            rttP50Ms: percentile(saveSyncPerf.rtts, 0.5),
            rttP95Ms: percentile(saveSyncPerf.rtts, 0.95),
            rttMaxMs: saveSyncPerf.rtts.length > 0 ? round1(Math.max(...saveSyncPerf.rtts)) : 0,
            bytesP95: Math.round(percentile(saveSyncPerf.bytes, 0.95)),
            fallbackReasons: saveSyncPerf.fallbackReasons,
          },
        },
        stability: {
          counts: Object.fromEntries(
            Object.entries(stabilityCounts).map(([k, v]) => [
              k,
              { count: v.count, uniqueSessions: v.sessions.size },
            ]),
          ),
          samples: reliabilitySamples,
        },
        serverProbes: {
          httpTotalReq: httpRouteRows.reduce((s, r) => s + r.req, 0),
          httpTotal4xx: httpRouteRows.reduce((s, r) => s + r.e4, 0),
          httpTotal5xx: httpRouteRows.reduce((s, r) => s + r.e5, 0),
          httpRoutes: httpRouteRows.slice(0, 25),
          slowQueryTotal,
          slowQueries: slowQueryRows.slice(0, 20),
          serverErrorTotal,
          serverErrors: serverErrorRows.slice(0, 20),
          sqliteLockEvents,
          runtimeHealthEvents,
        },
      },
      codeBreakdown: [...codeBreakdown.values()]
        .sort((a, b) => a.code - b.code)
        .map((c) => ({ code: c.code, name: c.name, count: c.count, uniqueSessions: c.sessions.size })),
    };
  }

  return { ingestLine, ingestText, finalize };
}

/**
 * Strictly read-only scan of a local `obs-spool` directory containing `*.ndjson` and `*.ndjson.gz`.
 */
export function summarizeSpoolDirectory(spoolDir, options = {}) {
  if (!spoolDir || !fs.existsSync(spoolDir)) {
    throw new Error(`obs-spool directory not found: ${spoolDir}`);
  }
  const st = fs.statSync(spoolDir);
  if (!st.isDirectory()) {
    throw new Error(`obs-spool path is not a directory: ${spoolDir}`);
  }

  const entries = fs
    .readdirSync(spoolDir)
    .filter((name) => !name.startsWith('.') && (name.endsWith('.ndjson') || name.endsWith('.ndjson.gz')))
    .sort();

  const agg = createSpoolAggregator(options);
  let ndjsonFiles = 0;
  let gzFiles = 0;
  const corruptFiles = [];

  for (const name of entries) {
    const full = path.join(spoolDir, name);
    try {
      const buf = fs.readFileSync(full);
      if (name.endsWith('.ndjson.gz')) {
        gzFiles += 1;
        const text = zlib.gunzipSync(buf).toString('utf8');
        agg.ingestText(text);
      } else {
        ndjsonFiles += 1;
        agg.ingestText(buf.toString('utf8'));
      }
    } catch (err) {
      corruptFiles.push({ file: name, message: String(err?.message || err).slice(0, 160) });
    }
  }

  return agg.finalize({
    spoolDir,
    filesRead: entries.length - corruptFiles.length,
    ndjsonFiles,
    gzFiles,
    corruptFiles,
  });
}

function escMdCell(s) {
  return String(s ?? '-').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim() || '-';
}

export function renderSpoolSummaryMarkdown(summary, headingPrefix = '##') {
  const h1 = headingPrefix === '#' ? '#' : headingPrefix;
  const h2 = `${h1}#`;
  const m = summary.meta;
  const p24 = summary.pulse.last24h;
  const p7d = summary.pulse.last7d;
  const pw = summary.pulse.window;
  const lines = [];

  if (headingPrefix === '#') {
    lines.push('# 《少年精灵王》obs-spool 离线只读聚合报告');
    lines.push('');
  }

  lines.push(
    `- 数据源：\`obs-spool\`（目录 \`${m.spoolDir ?? 'remote'}\` · 文件 **${m.filesRead}** 个 [${m.ndjsonFiles} ndjson + ${m.gzFiles} gz${m.corruptFiles.length ? ` · 损坏 ${m.corruptFiles.length}` : ''}] · 窗口 **${m.windowHours}h / ${m.windowDays}d**）`,
  );
  lines.push(
    `- 覆盖时间（UTC）：\`${m.minTsIso ?? 'none'}\` → \`${m.maxTsIso ?? 'none'}\` · 解析 **${m.parsedEvents}** 条（窗口内 **${m.inWindowEvents}** · 窗外 ${m.outOfWindowEvents} · 坏行 **${m.badLines}**）`,
  );
  lines.push(
    `- 24h 活跃脉搏：总事件 **${p24.totalEvents}**（客户端 ${p24.clientEvents} / 服务端 ${p24.serverEvents}）· 独立会话 **${p24.uniqueSessions}**（移动端 ${p24.mobileSessions}）· 报错 **${p24.errorEvents}** 条（会话错误率 **${p24.errorSessionRatePct}%**）`,
  );
  lines.push(
    `- 近 7 天脉搏：总事件 **${p7d.totalEvents}**（客户端 ${p7d.clientEvents} / 服务端 ${p7d.serverEvents}）· 独立会话 **${p7d.uniqueSessions}** · 报错 **${p7d.errorEvents}** 条（会话错误率 **${p7d.errorSessionRatePct}%**）`,
  );
  if (summary.pulse.builds.length > 0) {
    const buildTxt = summary.pulse.builds
      .slice(0, 5)
      .map((b) => `\`${b.buildId}\` (${b.uniqueSessions} 会话 / ${b.events} 事件)`)
      .join(' · ');
    lines.push(`- 活跃构建版本（窗口内 ${pw.uniqueSessions} 会话）：${buildTxt}`);
  }

  // Client errors ranking
  lines.push('');
  lines.push(
    `${h2} 客户端报错排行（${summary.errors.total} 条 / ${summary.errors.uniqueFingerprints} 指纹 / ${summary.errors.affectedSessions} 会话）`,
  );
  if (summary.errors.ranking.length === 0) {
    lines.push('_（窗口内无 600 client_error 上报）_');
  } else {
    lines.push('| 次数 | 影响会话 | 指纹 | 版本 | 最近时间 (UTC) | 报错摘要 |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const e of summary.errors.ranking) {
      lines.push(
        `| ${e.count} | ${e.affectedSessions} | \`${escMdCell(e.fingerprint)}\` | ${escMdCell(e.builds.join(','))} | ${escMdCell(e.latestAt).slice(0, 19)} | ${escMdCell(e.message.slice(0, 140))} |`,
      );
    }
  }

  // Big Feature Signals
  const sig = summary.signals;
  lines.push('');
  lines.push(`${h2} 大 Feature 优化信号`);

  // Funnel
  const funnelParts = sig.funnel.events.map((e) => `${e.name}(${e.code})=${e.count}/${e.uniqueSessions}sess`);
  lines.push(
    `- **新手与漏斗 (101..120)**：${funnelParts.length ? funnelParts.join(' · ') : '无数据'}；卡点 \`pacing_stall_detected\` **${sig.funnel.stallsCount}** 次`,
  );
  if (sig.funnel.ftueStepDistribution.length > 0) {
    lines.push(
      `  - FTUE 步数分布：${sig.funnel.ftueStepDistribution.map((s) => `step${s.step}=${s.count}(${s.uniqueSessions}sess)`).join(' · ')}`,
    );
  }
  if (sig.funnel.topMaps.length > 0) {
    lines.push(
      `  - Top 地图访问：${sig.funnel.topMaps.slice(0, 8).map((x) => `${x.mapId}=${x.count}(${x.uniqueSessions}sess)`).join(' · ')}`,
    );
  }

  // Gameplay & Modals
  const battleParts = sig.gameplayAndModals.battleEvents.map((e) => `${e.name}=${e.count}`);
  const gpParts = sig.gameplayAndModals.gameplayEvents
    .filter((e) => e.code !== 320 && e.code !== 321)
    .map((e) => `${e.name}=${e.count}`);
  lines.push(
    `- **战斗与玩法 (200..331)**：战斗[${battleParts.join(', ') || '无'}] · 玩法[${gpParts.join(', ') || '无'}]`,
  );
  if (sig.gameplayAndModals.modals.length > 0) {
    lines.push('');
    lines.push('| 弹窗 (modalKind) | 打开 | 关闭 | 会话 | 平均停留 | P95 停留 | 退出原因 |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const md of sig.gameplayAndModals.modals.slice(0, 12)) {
      const reasons = Object.entries(md.exitReasons)
        .map(([k, v]) => `${k}:${v}`)
        .join(', ');
      lines.push(
        `| ${escMdCell(md.modalKind)} | ${md.opens} | ${md.closes} | ${md.uniqueSessions} | ${(md.avgDurationMs / 1000).toFixed(1)}s | ${(md.p95DurationMs / 1000).toFixed(1)}s | ${escMdCell(reasons)} |`,
      );
    }
  }

  // Performance
  const fp = sig.performance.frameProfile;
  const rp = sig.performance.resourcePerf;
  const ss = sig.performance.saveSyncPerf;
  lines.push('');
  lines.push(
    `- **帧耗时与性能 (500..506)**：帧样本 **${fp.samples}**（移动端 ${fp.mobileSamples}）· 均 FPS **${fp.avgFps}** · 低帧(<30fps) **${fp.lowFpsSamples}** (${fp.lowFpsSamplePct}%) · 帧耗时 p50/p95/p99/max = **${fp.p50FrameMs}/${fp.p95FrameMs}/${fp.p99FrameMs}/${fp.maxFrameMs}ms** · 平均 jank **${fp.avgJankPct}%** · 长任务 ${fp.longTasksTotal} (TBT ${fp.tbtMsTotal}ms)`,
  );
  lines.push(
    `  - 资源加载 (503)：总计 **${rp.totalAssets}** · 慢资源(>1.5s) **${rp.slowAssets}** (${rp.slowAssetRatePct}%) · 最大耗时 **${rp.maxAssetMs}ms** · 平均缓存命中 **${rp.avgCacheHitPct}%**`,
  );
  lines.push(
    `  - CDN 选路/回退 (504/505)：选路 ${sig.performance.cdn.picks.map((c) => `${c.host}(${c.count})`).join(', ') || '无'} · 回退 **${sig.performance.cdn.fallbackTotal}** 次`,
  );
  lines.push(
    `  - 存档同步 (506)：共 **${ss.count}** 次（非 2xx: **${ss.non2xx}**）· RTT p50/p95/max = **${ss.rttP50Ms}/${ss.rttP95Ms}/${ss.rttMaxMs}ms** · P95 体积 ${ss.bytesP95}B`,
  );

  // Stability
  const stSummary = Object.entries(sig.stability.counts)
    .map(([k, v]) => `${k}=${v.count}(${v.uniqueSessions}sess)`)
    .join(' · ');
  lines.push(`- **稳定性异常 (600..605)**：${stSummary}`);

  // Server probes
  const sp = sig.serverProbes;
  lines.push(
    `- **服务端探针 (700..704)**：HTTP 请求 **${sp.httpTotalReq}**（4xx: ${sp.httpTotal4xx} · 5xx: **${sp.httpTotal5xx}**）· 慢 SQL **${sp.slowQueryTotal}** · 未捕获 500 **${sp.serverErrorTotal}** · SQLite 锁事件 ${sp.sqliteLockEvents}`,
  );
  if (sp.httpRoutes.length > 0) {
    const hotRoutes = sp.httpRoutes
      .slice(0, 6)
      .map((r) => `\`${r.route}\`(${r.req}req, 5xx=${r.e5}, p95=${r.p95MsMax}ms, max=${r.maxMs}ms)`)
      .join(' · ');
    lines.push(`  - 热点/慢路由 Top：${hotRoutes}`);
  }
  lines.push('');
  return lines.join('\n');
}
