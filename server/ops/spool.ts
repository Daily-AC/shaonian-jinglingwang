/**
 * Zero-DB-Write Bypass Telemetry Spooler, In-Memory Server Probe & Monotonic Alert Cursor.
 *
 * Production default (`SNJLW_TELEMETRY_SINK=spool`):
 * - Strictly ZERO writes to main `snjlw.sqlite` for telemetry, route metrics, or slow queries.
 * - Fixed double-buffer RAM (2 x 128 KiB = 256 KiB) with O(1) swap and async gzip-1 rotation
 *   into an independent `obs-spool` directory bounded by a strict FIFO disk cap (default 64 MiB).
 * - Exposes read-only monotonic cursor `pollAlerts(since, limit)` producing sanitized
 *   `snjlw.alert.v1` envelopes (zero PII, zero secrets, fence-injection hardened).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { CODE_TO_LEGACY_EVENT } from '../../shared/telemetryTaxonomy.ts';
import type { TelemetryEventName } from '../../shared/protocol.ts';

const gzipAsync = promisify(zlib.gzip);

export type TelemetrySinkMode = 'spool' | 'sqlite';

export type AlertSeverity = 'P0' | 'P1' | 'P2';
export type AlertKind =
  | 'service_down'
  | 'oom_pressure'
  | 'process_restart'
  | 'save_sync_anomaly'
  | 'server_5xx_burst'
  | 'sqlite_busy_spike'
  | 'white_screen'
  | 'render_freeze'
  | 'client_error'
  | 'latency_spike'
  | 'cdn_fallback_surge'
  | 'ws_disconnect_surge'
  | 'econ_arbitrage_spike';

export interface AlertBreadcrumbV1 {
  ts: number;
  kind: string;
  message: string;
}

export interface AlertSampleV1 {
  route?: string | null;
  scene?: string | null;
  message?: string;
  stackTop3?: string | null;
  breadcrumbs?: AlertBreadcrumbV1[];
  metrics?: Record<string, number | boolean>;
}

export interface TelemetryAlertEnvelopeV1 {
  schema: 'snjlw.alert.v1';
  seq: number;
  state: 'firing' | 'resolved';
  severity: AlertSeverity;
  kind: AlertKind;
  fingerprint: string;
  buildId: string | null;
  isNew: boolean;
  firstSeenIso: string;
  lastSeenIso: string;
  count1m: number;
  affectedSessions1m: number;
  sample: AlertSampleV1;
}

export interface AlertsPollResponseV1 {
  ok: true;
  bootId: string;
  seq: number;
  cursor: string;
  serverTimeIso: string;
  buildId: string | null;
  uptimeSec: number;
  wsOnlineCount: number;
  rssMb: number;
  events: TelemetryAlertEnvelopeV1[];
}

export interface LegacyTelemetrySpoolEvent {
  eventName: string;
  mapId?: string | null;
  tutorialStep?: number | null;
  metaJson?: string | null;
}

export interface TelemetryV2Policy {
  v: number;
  mode: 'full' | 'slim' | 'err-only' | 'off';
  sr: number;
  gr: number;
  pr: number;
  er: number;
  kill: 0 | 1;
  flush: number;
  errCap: number;
}

export interface TelemetryV2BatchInput {
  sid: string;
  bid?: string | null;
  t0?: number;
  tier?: number;
  mob?: number;
  userId?: number | null;
  ip?: string;
  events: readonly unknown[];
  collectLegacyMirror?: boolean;
}

export interface TelemetryV2MirrorItem {
  eventName: TelemetryEventName;
  mapId: string | null;
  tutorialStep: number | null;
  metaJson: string | null;
}

export interface TelemetryV2IngestResult {
  accepted: number;
  legacyMirror: TelemetryV2MirrorItem[];
}

export interface SpoolReadOnlySnapshot {
  spoolDir: string | null;
  pendingText: string;
  activeSegmentPath: string | null;
  activeSegmentBytes: number;
  flushEpoch: number;
}

export interface OpsSpoolerOptions {
  sinkMode?: TelemetrySinkMode;
  spoolDir?: string | null;
  maxSpoolBytes?: number;
  segmentMaxBytes?: number;
  flushIntervalMs?: number;
  liveBuildId?: string | null;
  memLimitMb?: number;
  hashSalt?: string;
  now?: () => number;
}

const DOUBLE_BUF_BYTES = 128 * 1024;
const FLUSH_THRESHOLD_BYTES = 96 * 1024;
const DEFAULT_SEGMENT_MAX_BYTES = 1024 * 1024; // 1 MiB raw -> ~100 KiB gzipped
const DEFAULT_MAX_SPOOL_BYTES = 64 * 1024 * 1024; // 64 MiB hard FIFO cap
const MAX_ALERT_FINGERPRINTS = 64;
const ALERT_RING_CAP = 256;
const MAX_METRICS_ROUTES = 64;
const MAX_RESERVOIR = 256;

const RE_ZW = /\u00AD|\u034F|\u200D|[\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const RE_SECRET =
  /((?:[?&_]|\b)(?:token|auth|key|secret|pass\w*|pwd|sid|session|cookie|sig)=|\b(?:Bearer\s+|(?:authorization|cookie|x-admin-token)[:=]\s*))[^&#\s)'"\r\n,;]+/gi;
const RE_JWT_OR_EMAIL =
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}\b|\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,16}\b/g;
const RE_ABS_PATH = /(?:\/Users\/[^\s)'":]+|\/home\/[^\s)'":]+|\/srv\/[^\s)'":]+|[A-Za-z]:\\[^\s)'":]+)/g;

const CRITICAL_5XX_ROUTE_RE = /^\/api\/(?:save|saves|auth|actions|pvp)\b/;

export function resolveTelemetrySinkMode(override?: TelemetrySinkMode): TelemetrySinkMode {
  if (override === 'sqlite' || override === 'spool') return override;
  const raw = (process.env.SNJLW_TELEMETRY_SINK ?? '').trim().toLowerCase();
  if (raw === 'sqlite') return 'sqlite';
  return 'spool';
}

export function scrubOpsText(raw: unknown, maxLen = 220, keepNewlines = false): string {
  if (raw === null || raw === undefined) return '';
  const cleaned = String(raw)
    .replace(RE_ZW, '')
    .replace(/\uFF1C/g, '<')
    .replace(/\uFF1E/g, '>')
    .replace(/(?:<\s*){3,}|(?:>\s*){3,}/g, ' ')
    .replace(RE_SECRET, '$1[redacted]')
    .replace(RE_JWT_OR_EMAIL, '[redacted]')
    .replace(RE_ABS_PATH, '[path]');
  const normalized = keepNewlines
    ? cleaned.replace(/\r\n?/g, '\n').trim()
    : cleaned.replace(/\s+/g, ' ').trim();
  return normalized.slice(0, maxLen);
}

function normalizeForFingerprint(raw: string): string {
  return scrubOpsText(raw, 200)
    .replace(/https?:\/\/[^/\s]+|[?#][^\s)'"]*/gi, '')
    .replace(/-[\w-]{6,}\.(m?js|tsx?|css)\b/gi, '.$1')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/:\d+(?::\d+)?\b/g, '')
    .replace(/\b\d+\b/g, '<n>');
}

export function computeOpsFingerprint(
  message: string,
  stack = '',
  source = '',
): string {
  const top3 = stack
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^(?:at\s+|[^@\s]*@)/.test(l))
    .slice(0, 3)
    .map(normalizeForFingerprint)
    .join('|');
  const canonical = `${normalizeForFingerprint(message)}\n${top3}\n${normalizeForFingerprint(source)}`;
  const hex = crypto.createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 16);
  return `fp_${hex}`;
}

function hashShort(salt: string, val: string): string {
  if (!val) return '';
  return crypto.createHash('sha256').update(`${salt}:${val}`, 'utf8').digest('hex').slice(0, 12);
}

function subnetOf(ip: string): string {
  const clean = ip.replace(/^::ffff:/, '').trim();
  if (!clean) return 'unknown';
  if (clean.includes(':')) return clean.split(':').slice(0, 4).join(':');
  const parts = clean.split('.');
  return parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}.0/24` : 'unknown';
}

function round1(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : 0;
}

function pctSorted(arr: readonly number[], p: number): number {
  if (arr.length === 0) return 0;
  const idx = Math.min(arr.length - 1, Math.max(0, Math.ceil(arr.length * p) - 1));
  return Math.round((arr[idx] ?? 0) * 100) / 100;
}

function sanitizeAlertBreadcrumbs(raw: unknown): AlertBreadcrumbV1[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: AlertBreadcrumbV1[] = [];
  for (const item of raw.slice(-15)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const msg = scrubOpsText(obj.message ?? obj.m ?? '', 160);
    if (!msg) continue;
    const kind = scrubOpsText(obj.kind ?? obj.k ?? 'custom', 24) || 'custom';
    const tsRaw = Number(obj.ts ?? obj.t ?? 0);
    const ts = Number.isFinite(tsRaw) ? Math.floor(tsRaw) : 0;
    out.push({ ts, kind, message: msg });
  }
  return out.length > 0 ? out : undefined;
}

interface RouteBucket {
  req: number;
  e4: number;
  e5: number;
  maxUs: number;
  us: number[];
}

interface FpWindowState {
  windowStart: number;
  firstSeen: number;
  lastSeen: number;
  count1m: number;
  sessions: Set<string>;
  subnets: Set<string>;
  authSessions: Set<string>;
  liveBuildHits: number;
  staleBuildHits: number;
  lastAlertEmit: number;
  lastAlertSeverity: AlertSeverity | null;
}

function alertSeverityRank(sev: AlertSeverity | null): number {
  if (sev === 'P0') return 3;
  if (sev === 'P1') return 2;
  if (sev === 'P2') return 1;
  return 0;
}

export class OpsTelemetrySpooler {
  readonly sinkMode: TelemetrySinkMode;
  readonly spoolDir: string | null;
  readonly bootId: string;
  readonly memLimitMb: number;

  private readonly maxSpoolBytes: number;
  private readonly segmentMaxBytes: number;
  private readonly salt: string;
  private readonly now: () => number;
  private readonly startedAtMs: number;
  private liveBuildId: string | null;

  private readonly bufA = Buffer.allocUnsafe(DOUBLE_BUF_BYTES);
  private readonly bufB = Buffer.allocUnsafe(DOUBLE_BUF_BYTES);
  private activeBuf: Buffer;
  private activeLen = 0;
  private inFlightBuf: Buffer | null = null;
  private inFlightLen = 0;
  private flushEpoch = 0;
  private flushing = false;
  private flushPromise: Promise<void> | null = null;
  private segSeq = 0;
  private segBytes = 0;
  private segPath: string | null = null;

  private ingestedEvents = 0;
  private droppedEvents = 0;
  private evictedSegments = 0;
  private mainDbWrites = 0;

  private readonly routeBuckets = new Map<string, RouteBucket>();
  private readonly fpWindow = new Map<string, FpWindowState>();
  private readonly seenBuildsFp = new Set<string>();
  private readonly alertRing: TelemetryAlertEnvelopeV1[] = [];
  private readonly recentClientErrors15m: Array<{ ts: number; sid: string }> = [];
  private alertSeq = 0;
  private lastOomAlertAtMs = 0;

  private readonly policy: TelemetryV2Policy = {
    v: 1,
    mode: 'full',
    sr: 100,
    gr: 100,
    pr: 25,
    er: 100,
    kill: 0,
    flush: 12,
    errCap: 12,
  };
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private closed = false;

  constructor(options: OpsSpoolerOptions = {}) {
    this.sinkMode = resolveTelemetrySinkMode(options.sinkMode);
    this.spoolDir = options.spoolDir ?? null;
    if (this.spoolDir) {
      fs.mkdirSync(this.spoolDir, { recursive: true });
    }
    this.maxSpoolBytes = Math.max(64 * 1024, options.maxSpoolBytes ?? DEFAULT_MAX_SPOOL_BYTES);
    this.segmentMaxBytes = Math.max(4 * 1024, options.segmentMaxBytes ?? DEFAULT_SEGMENT_MAX_BYTES);
    this.liveBuildId = options.liveBuildId ?? null;
    const envMem = Number(process.env.SNJLW_MEM_LIMIT_MB ?? 384);
    this.memLimitMb =
      options.memLimitMb ?? (Number.isFinite(envMem) && envMem > 0 ? Math.floor(envMem) : 384);
    this.salt = options.hashSalt ?? crypto.randomBytes(16).toString('hex');
    this.bootId = crypto.randomBytes(6).toString('hex');
    this.now = options.now ?? Date.now;
    this.startedAtMs = this.now();
    this.activeBuf = this.bufA;

    const flushMs = options.flushIntervalMs ?? 5_000;
    if (flushMs > 0 && this.spoolDir) {
      this.flushTimer = setInterval(() => {
        void this.flushBuffer(false);
      }, flushMs);
      this.flushTimer.unref();
    }
  }

  getControlHeader(): string {
    const p = this.policy;
    return `v=${p.v};mode=${p.mode};sr=${p.sr};gr=${p.gr};pr=${p.pr};er=${p.er};kill=${p.kill};flush=${p.flush};errCap=${p.errCap}`;
  }

  updatePolicy(patch: Partial<Omit<TelemetryV2Policy, 'v'>>): void {
    Object.assign(this.policy, patch);
    this.policy.v += 1;
  }

  getOomThresholdsMb(): { p1Mb: number; p0Mb: number } {
    return this.memLimitMb <= 256 ? { p1Mb: 180, p0Mb: 220 } : { p1Mb: 280, p0Mb: 330 };
  }

  /** Deterministically compute the opaque 12-hex `userBucket` written to obs-spool for `userId`. */
  getUserBucket(userId: number): string {
    if (!Number.isSafeInteger(userId) || userId <= 0) return '';
    return hashShort(this.salt, `u:${userId}`);
  }

  /**
   * Capture a strictly read-only snapshot of buffered lines not yet persisted to `active-*.ndjson`,
   * alongside the exact byte offset already persisted to the active segment.
   * Never mutates buffers, triggers flushes, rotates files, or touches disk.
   */
  getReadOnlySnapshot(): SpoolReadOnlySnapshot {
    const inFlightText =
      this.inFlightBuf && this.inFlightLen > 0
        ? this.inFlightBuf.subarray(0, this.inFlightLen).toString('utf8')
        : '';
    const activeText =
      this.activeLen > 0 ? this.activeBuf.subarray(0, this.activeLen).toString('utf8') : '';
    return {
      spoolDir: this.spoolDir,
      pendingText: inFlightText && activeText ? `${inFlightText}${activeText}` : inFlightText || activeText,
      activeSegmentPath: this.segPath,
      activeSegmentBytes: this.segBytes,
      flushEpoch: this.flushEpoch,
    };
  }

  private recordRecentClientError15m(ts: number, sidHash: string): void {
    const cutoff = ts - 15 * 60_000;
    this.pruneRecentClientErrors15m(cutoff);
    this.recentClientErrors15m.push({ ts, sid: sidHash });
    if (this.recentClientErrors15m.length > 4096) {
      this.recentClientErrors15m.splice(0, this.recentClientErrors15m.length - 4096);
    }
  }

  private pruneRecentClientErrors15m(cutoffMs: number): void {
    let dropCount = 0;
    while (
      dropCount < this.recentClientErrors15m.length &&
      this.recentClientErrors15m[dropCount]!.ts < cutoffMs
    ) {
      dropCount += 1;
    }
    if (dropCount > 0) {
      this.recentClientErrors15m.splice(0, dropCount);
    }
  }

  /** Read-only O(k) in-memory count of `client_error` events received in the last 15 minutes. */
  getRecentClientErrors15m(nowMs?: number): { count: number; affectedSessions: number } {
    const cutoff = (nowMs ?? this.now()) - 15 * 60_000;
    this.pruneRecentClientErrors15m(cutoff);
    if (this.recentClientErrors15m.length === 0) {
      return { count: 0, affectedSessions: 0 };
    }
    const sessions = new Set<string>();
    for (const item of this.recentClientErrors15m) {
      if (item.sid) sessions.add(item.sid);
    }
    return {
      count: this.recentClientErrors15m.length,
      affectedSessions: sessions.size,
    };
  }

  private appendLine(line: string): boolean {
    if (this.closed) return false;
    if (!this.spoolDir) {
      // Pure in-memory mode (e.g., `:memory:` test DBs)
      return true;
    }
    const byteLen = Buffer.byteLength(line, 'utf8');
    if (byteLen > DOUBLE_BUF_BYTES) {
      this.droppedEvents += 1;
      return false;
    }
    if (this.activeLen + byteLen > DOUBLE_BUF_BYTES) {
      if (!this.flushing) {
        void this.flushBuffer(false);
      }
      if (this.activeLen + byteLen > DOUBLE_BUF_BYTES) {
        this.droppedEvents += 1;
        return false;
      }
    }
    this.activeBuf.write(line, this.activeLen, 'utf8');
    this.activeLen += byteLen;
    if (this.activeLen >= FLUSH_THRESHOLD_BYTES && !this.flushing) {
      void this.flushBuffer(false);
    }
    return true;
  }

  /**
   * Ingest a legacy `/api/telemetry` batch into the lock-free spool & real-time alert tee.
   * Performs ZERO SQLite writes.
   */
  ingestLegacyBatch(input: {
    sessionId: string;
    buildId?: string | null;
    userId?: number | null;
    ip?: string;
    events: readonly LegacyTelemetrySpoolEvent[];
  }): number {
    const ts = this.now();
    const sidHash = hashShort(this.salt, input.sessionId.slice(0, 64));
    const subnetHash = hashShort(this.salt, subnetOf(input.ip ?? '127.0.0.1'));
    const userBucket = input.userId ? hashShort(this.salt, `u:${input.userId}`) : '';
    const isAuth = Boolean(input.userId);
    const batchBuildId = input.buildId ? scrubOpsText(input.buildId, 64) : null;

    const lines: string[] = [];
    for (const ev of input.events) {
      let parsedMeta: Record<string, unknown> | null = null;
      if (ev.metaJson) {
        try {
          const obj = JSON.parse(ev.metaJson) as unknown;
          if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
            parsedMeta = obj as Record<string, unknown>;
          }
        } catch {
          parsedMeta = null;
        }
      }
      const evBuildId =
        (typeof parsedMeta?.buildId === 'string' && scrubOpsText(parsedMeta.buildId, 64)) ||
        batchBuildId ||
        this.liveBuildId;

      if (ev.eventName === 'client_error') {
        this.recordRecentClientError15m(ts, sidHash);
        this.observeClientError({
          ts,
          sidHash,
          subnetHash,
          isAuth,
          buildId: evBuildId,
          meta: parsedMeta,
          rawMeta: ev.metaJson ?? null,
        });
      }

      const row = {
        t: ts,
        ev: ev.eventName,
        sid: sidHash,
        u: userBucket || undefined,
        bid: evBuildId ?? undefined,
        map: ev.mapId ?? undefined,
        step: ev.tutorialStep ?? undefined,
        meta: ev.metaJson ? scrubOpsText(ev.metaJson, 1024) : undefined,
      };
      lines.push(JSON.stringify(row));
    }

    if (lines.length > 0) {
      if (this.appendLine(`${lines.join('\n')}\n`)) {
        this.ingestedEvents += lines.length;
      } else {
        this.droppedEvents += Math.max(0, lines.length - 1);
      }
    }
    return lines.length;
  }

  /**
   * Ingest a v2 columnar telemetry batch (`POST /api/t`) into the lock-free bypass spool
   * and real-time alert tee. Strictly strips client bit3 (`SERVER_AUTHORITATIVE`) and performs
   * ZERO writes to main SQLite.
   */
  ingestV2Batch(input: TelemetryV2BatchInput): TelemetryV2IngestResult {
    const nowMs = this.now();
    const sidHash = hashShort(this.salt, input.sid.slice(0, 64));
    const subnetHash = hashShort(this.salt, subnetOf(input.ip ?? '127.0.0.1'));
    const userBucket = input.userId ? hashShort(this.salt, `u:${input.userId}`) : '';
    const isAuth = Boolean(input.userId);
    const bid = scrubOpsText(input.bid || this.liveBuildId || 'unknown', 32) || 'unknown';
    const tier = Number.isFinite(input.tier) ? Math.max(0, Math.min(3, Math.floor(input.tier!))) : 2;
    const mob = input.mob ? 1 : 0;
    const rawT0 = typeof input.t0 === 'number' && Number.isFinite(input.t0) ? Math.floor(input.t0) : nowMs;
    // Clamp client clock skew to +/- 24h to keep spool timestamps clean.
    const t0 = Math.abs(rawT0 - nowMs) <= 86_400_000 ? rawT0 : nowMs;

    const lines: string[] = [];
    const legacyMirror: TelemetryV2MirrorItem[] = [];

    for (const rawTup of input.events) {
      if (!Array.isArray(rawTup) || rawTup.length < 6) continue;
      const dt = Math.max(0, Math.min(3_600_000, Number(rawTup[0]) || 0));
      const code = Number(rawTup[1]) | 0;
      if (code <= 0 || code > 9999) continue;
      // Strip bit3 (SERVER_AUTHORITATIVE = 0x08) from untrusted client payloads.
      const flags = (Number(rawTup[2]) | 0) & 0x07;
      const i1 = Number(rawTup[3]) | 0;
      const i2 = Number(rawTup[4]) | 0;
      const rawF1 = Number(rawTup[5]);
      const f1 = Number.isFinite(rawF1) ? rawF1 : 0;
      const extCap = code >= 600 && code < 700 ? 2048 : 512;
      const ext = typeof rawTup[6] === 'string' ? scrubOpsText(rawTup[6], extCap, code === 600) : null;
      const ts = t0 + dt;

      if (code === 600) {
        this.recordRecentClientError15m(nowMs, sidHash);
      }
      if (code >= 600 && code < 610) {
        this.observeV2ErrorCandidate({
          ts,
          receivedMs: nowMs,
          code,
          bid,
          sidHash,
          subnetHash,
          isAuth,
          i1,
          i2,
          f1,
          ext,
        });
      }

      const row =
        ext !== null
          ? [ts, sidHash, userBucket, bid, tier, mob, code, flags, i1, i2, f1, ext]
          : [ts, sidHash, userBucket, bid, tier, mob, code, flags, i1, i2, f1];
      lines.push(JSON.stringify(row));

      if (input.collectLegacyMirror) {
        const legacyName = CODE_TO_LEGACY_EVENT[code];
        if (legacyName) {
          let mapId: string | null = null;
          let parsedExt: Record<string, unknown> | null = null;
          if (ext) {
            try {
              const obj = JSON.parse(ext) as unknown;
              if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
                parsedExt = obj as Record<string, unknown>;
                if (typeof parsedExt.mapId === 'string' && parsedExt.mapId.trim()) {
                  mapId = parsedExt.mapId.trim().slice(0, 40);
                }
              }
            } catch {
              parsedExt = null;
            }
          }
          const tutorialStep =
            code === 119
              ? i1
              : typeof parsedExt?.tutorialStep === 'number' && Number.isInteger(parsedExt.tutorialStep)
                ? parsedExt.tutorialStep
                : null;
          legacyMirror.push({
            eventName: legacyName,
            mapId,
            tutorialStep,
            metaJson: ext ? ext.slice(0, code === 600 ? 4096 : 512) : null,
          });
        }
      }
    }

    if (lines.length > 0) {
      if (this.appendLine(`${lines.join('\n')}\n`)) {
        this.ingestedEvents += lines.length;
      } else {
        this.droppedEvents += Math.max(0, lines.length - 1);
      }
    }

    return { accepted: lines.length, legacyMirror };
  }

  private observeV2ErrorCandidate(input: {
    ts: number;
    receivedMs: number;
    code: number;
    bid: string;
    sidHash: string;
    subnetHash: string;
    isAuth: boolean;
    i1: number;
    i2: number;
    f1: number;
    ext: string | null;
  }): void {
    let parsed: Record<string, unknown> = {};
    if (input.ext) {
      try {
        const obj = JSON.parse(input.ext) as unknown;
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          parsed = obj as Record<string, unknown>;
        }
      } catch {
        parsed = { msg: scrubOpsText(input.ext, 180) };
      }
    }
    const kindByCode: Record<number, AlertKind> = {
      600: 'client_error',
      601: 'white_screen',
      602: 'render_freeze',
      603: 'save_sync_anomaly',
      604: 'client_error',
      605: 'ws_disconnect_surge',
    };
    const kind: AlertKind = kindByCode[input.code] ?? 'client_error';
    const rawMsg =
      typeof parsed.msg === 'string' && parsed.msg.trim()
        ? parsed.msg
        : typeof parsed.message === 'string' && parsed.message.trim()
          ? parsed.message
          : `${kind} i1=${input.i1}`;
    const rawStack = typeof parsed.stack === 'string' ? parsed.stack : '';
    const rawSource = typeof parsed.src === 'string' ? parsed.src : typeof parsed.source === 'string' ? parsed.source : '';
    const rawFp = typeof parsed.fp === 'string' ? parsed.fp.trim() : '';
    const fp = /^fp_[a-f0-9]{12,32}$/.test(rawFp)
      ? rawFp
      : computeOpsFingerprint(`${kind}:${rawMsg}`, rawStack, rawSource);

    // Anchor sliding window and alert cooldown strictly to server receive clock `receivedMs`
    // so replaying a batch of historical client-timestamped events cannot burst multiple alerts.
    const rec = this.getOrCreateFpWindow(fp, input.receivedMs);
    rec.lastSeen = input.receivedMs;
    rec.count1m += 1;
    rec.sessions.add(input.sidHash);
    rec.subnets.add(input.subnetHash);
    if (input.isAuth) rec.authSessions.add(input.sidHash);

    if (!this.liveBuildId || input.bid === this.liveBuildId) {
      rec.liveBuildHits += 1;
    } else {
      rec.staleBuildHits += 1;
    }

    // Anti-spam check: require >=2 distinct /24 subnets OR >=1 authenticated user session.
    if (rec.subnets.size < 2 && rec.authSessions.size === 0) {
      return;
    }

    const totalHits = rec.liveBuildHits + rec.staleBuildHits;
    const mostlyStale = totalHits >= 1 && rec.staleBuildHits / totalHits > 0.9;
    let severity: AlertSeverity | null = null;
    if (input.code === 603) {
      // kind=3 (keepalive >48KiB fallback) & kind=4 (PATCH->PUT->POST transport downgrade)
      // are self-healing recoveries: recorded in spool, never P0/P1 on single sessions.
      if (input.i1 === 3 || input.i1 === 4) {
        if (rec.sessions.size >= 5) severity = 'P2';
      } else if (input.i2 >= 400) {
        // Genuine gateway/server terminal write failure (4xx/5xx): single session immediately alerts P0.
        severity = mostlyStale ? 'P2' : 'P0';
      } else {
        // kind=5 with httpStatus=0 (client network drop/abort) or non-HTTP anomaly:
        // require multi-session confirmation before paging.
        if (mostlyStale) {
          if (rec.sessions.size >= 2) severity = 'P2';
        } else if (rec.sessions.size >= 5) {
          severity = 'P0';
        } else if (rec.sessions.size >= 2) {
          severity = 'P1';
        }
      }
    } else if (input.code === 601 && rec.sessions.size >= 2) {
      severity = mostlyStale ? 'P2' : 'P0';
    } else if (input.code === 600 || input.code === 602) {
      if (mostlyStale) {
        if (rec.sessions.size >= 2) severity = 'P2';
      } else if (rec.sessions.size >= 5) {
        severity = 'P0';
      } else if (rec.sessions.size >= 2) {
        severity = 'P1';
      }
    }
    if (!severity) return;
    const escalated =
      rec.lastAlertSeverity !== null &&
      alertSeverityRank(severity) > alertSeverityRank(rec.lastAlertSeverity);
    if (rec.lastAlertEmit > 0 && !escalated && input.receivedMs - rec.lastAlertEmit < 30_000) return;
    rec.lastAlertEmit = input.receivedMs;
    rec.lastAlertSeverity = severity;

    const stackTop3 = rawStack
      ? scrubOpsText(rawStack.split(/\r?\n/).slice(0, 3).join('\n'), 600, true)
      : null;
    const breadcrumbs = sanitizeAlertBreadcrumbs(parsed.bc ?? parsed.breadcrumbs);

    this.pushAlertEnvelope({
      severity,
      kind,
      fingerprint: fp,
      buildId: input.bid,
      firstSeenIso: new Date(rec.firstSeen).toISOString(),
      lastSeenIso: new Date(rec.lastSeen).toISOString(),
      count1m: rec.count1m,
      affectedSessions1m: rec.sessions.size,
      sample: {
        message: scrubOpsText(rawMsg, 300),
        ...(rawSource ? { route: scrubOpsText(rawSource, 128) } : {}),
        ...(stackTop3 ? { stackTop3 } : {}),
        ...(breadcrumbs ? { breadcrumbs } : {}),
        metrics: {
          i1: input.i1,
          i2: input.i2,
          f1: input.f1,
          authSessions1m: rec.authSessions.size,
          subnets1m: rec.subnets.size,
        },
      },
    });
  }

  /** Record a server HTTP request span purely in memory (zero DB writes). */
  recordHttpSpan(route: string, durationMs: number, statusCode: number): void {
    const safeRoute = scrubOpsText(route, 96) || '/';
    let bucket = this.routeBuckets.get(safeRoute);
    if (!bucket) {
      const targetKey = this.routeBuckets.size >= MAX_METRICS_ROUTES ? '/api/:other' : safeRoute;
      bucket = this.routeBuckets.get(targetKey);
      if (!bucket) {
        bucket = { req: 0, e4: 0, e5: 0, maxUs: 0, us: [] };
        this.routeBuckets.set(targetKey, bucket);
      }
    }
    const us = Math.max(0, Math.round(durationMs * 1000));
    bucket.req += 1;
    if (statusCode >= 500) bucket.e5 += 1;
    else if (statusCode >= 400) bucket.e4 += 1;
    if (us > bucket.maxUs) bucket.maxUs = us;
    if (bucket.us.length < MAX_RESERVOIR) {
      bucket.us.push(us);
    }
  }

  /** Record a slow SQLite query into the bypass spool (replaces synchronous 3-write DB feedback loop). */
  recordSqlSpan(label: string, durationMs: number, isBusy = false): void {
    const ts = this.now();
    const safeLabel = scrubOpsText(label, 96);
    if (durationMs > 50) {
      const line = JSON.stringify({
        t: ts,
        ev: 'srv_slow_sql',
        bid: this.liveBuildId ?? undefined,
        label: safeLabel,
        ms: Math.round(durationMs * 100) / 100,
      });
      if (this.appendLine(`${line}\n`)) {
        this.ingestedEvents += 1;
      }
    }
    if (isBusy) {
      const fp = computeOpsFingerprint(`sqlite_busy:${safeLabel}`);
      this.observeServerAlert({
        ts,
        kind: 'sqlite_busy_spike',
        severity: 'P0',
        fingerprint: fp,
        route: safeLabel,
        message: `SQLITE_BUSY on ${safeLabel} (${Math.round(durationMs)}ms)`,
        metrics: { durationMs: Math.round(durationMs * 10) / 10 },
      });
    }
  }

  /**
   * Capture unhandled 500 exceptions in `server/app.ts` with sanitized fingerprint + stack top 3.
   * Never exposes PII, cookies, tokens, or local absolute paths.
   */
  recordServer500(route: string, err: unknown): { fingerprint: string; message: string } {
    const ts = this.now();
    const safeRoute = scrubOpsText(route, 128) || '/api/unknown';
    const rawMsg =
      err instanceof Error
        ? `${err.name || 'Error'}: ${err.message || 'Unhandled server error'}`
        : String(err ?? 'Unhandled server error');
    const rawStack = err instanceof Error && typeof err.stack === 'string' ? err.stack : '';

    const message = scrubOpsText(rawMsg, 260) || 'Unhandled server error';
    const stackLines = rawStack
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /^(?:at\s+|[^@\s]*@)/.test(l))
      .slice(0, 3)
      .map((l) => scrubOpsText(l, 180));
    const stackTop3 = stackLines.length > 0 ? stackLines.join('\n').slice(0, 600) : null;
    const fingerprint = computeOpsFingerprint(`http_500:${safeRoute}:${message}`, stackTop3 ?? '', safeRoute);

    // Emit sanitized structured record to spool (zero DB writes)
    const spoolLine = JSON.stringify({
      t: ts,
      ev: 'srv_500',
      bid: this.liveBuildId ?? undefined,
      route: safeRoute,
      fp: fingerprint,
      msg: message,
      stack: stackTop3 ?? undefined,
    });
    if (this.appendLine(`${spoolLine}\n`)) {
      this.ingestedEvents += 1;
    }

    const isCriticalRoute = CRITICAL_5XX_ROUTE_RE.test(safeRoute);
    this.observeServerAlert({
      ts,
      kind: 'server_5xx_burst',
      severity: isCriticalRoute ? 'P0' : 'P1',
      escalateToP0AtCount: 5,
      fingerprint,
      route: safeRoute,
      message,
      stackTop3,
      metrics: { status: 500, criticalRoute: isCriticalRoute },
    });

    return { fingerprint, message };
  }

  private getOrCreateFpWindow(fp: string, ts: number): FpWindowState {
    if (this.fpWindow.size >= MAX_ALERT_FINGERPRINTS && !this.fpWindow.has(fp)) {
      for (const [k, v] of this.fpWindow.entries()) {
        if (ts - v.lastSeen > 60_000) this.fpWindow.delete(k);
      }
      if (this.fpWindow.size >= MAX_ALERT_FINGERPRINTS) {
        const oldest = this.fpWindow.keys().next().value;
        if (oldest !== undefined) this.fpWindow.delete(oldest);
      }
    }
    let rec = this.fpWindow.get(fp);
    if (!rec || ts - rec.windowStart > 60_000) {
      rec = {
        windowStart: ts,
        firstSeen: rec ? rec.firstSeen : ts,
        lastSeen: ts,
        count1m: 0,
        sessions: new Set(),
        subnets: new Set(),
        authSessions: new Set(),
        liveBuildHits: 0,
        staleBuildHits: 0,
        lastAlertEmit: rec ? rec.lastAlertEmit : 0,
        lastAlertSeverity: rec ? rec.lastAlertSeverity : null,
      };
      this.fpWindow.set(fp, rec);
    }
    return rec;
  }

  private observeServerAlert(input: {
    ts: number;
    kind: AlertKind;
    severity: AlertSeverity;
    escalateToP0AtCount?: number;
    fingerprint: string;
    route?: string | null;
    message: string;
    stackTop3?: string | null;
    metrics?: Record<string, number | boolean>;
  }): void {
    const rec = this.getOrCreateFpWindow(input.fingerprint, input.ts);
    rec.lastSeen = input.ts;
    rec.count1m += 1;
    rec.liveBuildHits += 1;

    const severity: AlertSeverity =
      input.escalateToP0AtCount && rec.count1m >= input.escalateToP0AtCount
        ? 'P0'
        : input.severity;

    // Emit first occurrence immediately, then rate-limit duplicate firing per fingerprint to 30s
    // (unless escalated to P0).
    const escalatedNow =
      input.escalateToP0AtCount !== undefined && rec.count1m === input.escalateToP0AtCount;
    if (rec.lastAlertEmit > 0 && !escalatedNow && input.ts - rec.lastAlertEmit < 30_000) {
      return;
    }
    rec.lastAlertEmit = input.ts;

    const sample: AlertSampleV1 = {
      message: scrubOpsText(input.message, 300),
      ...(input.route ? { route: scrubOpsText(input.route, 128) } : {}),
      ...(input.stackTop3 ? { stackTop3: scrubOpsText(input.stackTop3, 600, true) } : {}),
      ...(input.metrics ? { metrics: input.metrics } : {}),
    };

    this.pushAlertEnvelope({
      severity,
      kind: input.kind,
      fingerprint: input.fingerprint,
      buildId: this.liveBuildId,
      firstSeenIso: new Date(rec.firstSeen).toISOString(),
      lastSeenIso: new Date(rec.lastSeen).toISOString(),
      count1m: rec.count1m,
      affectedSessions1m: rec.sessions.size,
      sample,
    });
  }

  private observeClientError(input: {
    ts: number;
    sidHash: string;
    subnetHash: string;
    isAuth: boolean;
    buildId: string | null;
    meta: Record<string, unknown> | null;
    rawMeta: string | null;
  }): void {
    const meta = input.meta;
    const rawMsg =
      typeof meta?.message === 'string' && meta.message.trim()
        ? meta.message
        : input.rawMeta ?? 'Unknown client error';
    const rawStack = typeof meta?.stack === 'string' ? meta.stack : '';
    const rawSource = typeof meta?.source === 'string' ? meta.source : '';
    const rawFp = typeof meta?.fingerprint === 'string' ? meta.fingerprint.trim() : '';
    const fp = /^fp_[a-f0-9]{12,32}$/.test(rawFp)
      ? rawFp
      : computeOpsFingerprint(rawMsg, rawStack, rawSource);

    const rec = this.getOrCreateFpWindow(fp, input.ts);
    rec.lastSeen = input.ts;
    rec.count1m += 1;
    rec.sessions.add(input.sidHash);
    rec.subnets.add(input.subnetHash);
    if (input.isAuth) rec.authSessions.add(input.sidHash);

    if (!this.liveBuildId || input.buildId === this.liveBuildId) {
      rec.liveBuildHits += 1;
    } else {
      rec.staleBuildHits += 1;
    }

    // Anti-spam check: require >=2 distinct /24 subnets OR >=1 authenticated user session
    if (rec.subnets.size < 2 && rec.authSessions.size === 0) {
      return;
    }

    const totalHits = rec.liveBuildHits + rec.staleBuildHits;
    const mostlyStale = totalHits >= 1 && rec.staleBuildHits / totalHits > 0.9;
    let severity: AlertSeverity | null = null;
    if (mostlyStale) {
      if (rec.sessions.size >= 2) severity = 'P2';
    } else if (rec.sessions.size >= 5) {
      severity = 'P0';
    } else if (rec.sessions.size >= 2) {
      severity = 'P1';
    }
    if (!severity) return;
    if (rec.lastAlertEmit > 0 && input.ts - rec.lastAlertEmit < 30_000) return;
    rec.lastAlertEmit = input.ts;

    const stackTop3 = rawStack
      ? scrubOpsText(
          rawStack
            .split(/\r?\n/)
            .slice(0, 3)
            .join('\n'),
          600,
          true,
        )
      : null;
    const breadcrumbs = sanitizeAlertBreadcrumbs(meta?.breadcrumbs);

    this.pushAlertEnvelope({
      severity,
      kind: 'client_error',
      fingerprint: fp,
      buildId: input.buildId,
      firstSeenIso: new Date(rec.firstSeen).toISOString(),
      lastSeenIso: new Date(rec.lastSeen).toISOString(),
      count1m: rec.count1m,
      affectedSessions1m: rec.sessions.size,
      sample: {
        message: scrubOpsText(rawMsg, 300),
        ...(rawSource ? { route: scrubOpsText(rawSource, 128) } : {}),
        ...(stackTop3 ? { stackTop3 } : {}),
        ...(breadcrumbs ? { breadcrumbs } : {}),
        metrics: {
          authSessions1m: rec.authSessions.size,
          subnets1m: rec.subnets.size,
        },
      },
    });
  }

  private pushAlertEnvelope(data: {
    severity: AlertSeverity;
    kind: AlertKind;
    fingerprint: string;
    buildId: string | null;
    firstSeenIso: string;
    lastSeenIso: string;
    count1m: number;
    affectedSessions1m: number;
    sample: AlertSampleV1;
  }): TelemetryAlertEnvelopeV1 {
    const seq = ++this.alertSeq;
    const seenKey = `${data.buildId ?? 'none'}:${data.fingerprint}`;
    const isNew = !this.seenBuildsFp.has(seenKey);
    this.seenBuildsFp.add(seenKey);
    if (this.seenBuildsFp.size > 1024) this.seenBuildsFp.clear();

    const env: TelemetryAlertEnvelopeV1 = {
      schema: 'snjlw.alert.v1',
      seq,
      state: 'firing',
      severity: data.severity,
      kind: data.kind,
      fingerprint: data.fingerprint,
      buildId: data.buildId,
      isNew,
      firstSeenIso: data.firstSeenIso,
      lastSeenIso: data.lastSeenIso,
      count1m: Math.max(1, data.count1m),
      affectedSessions1m: Math.max(0, data.affectedSessions1m),
      sample: data.sample,
    };
    this.alertRing.push(env);
    if (this.alertRing.length > ALERT_RING_CAP) {
      this.alertRing.shift();
    }
    return env;
  }

  /** Check container RSS against calibrated 384m OOM thresholds (P1>=280M / P0>=330M). */
  checkMemoryPressure(wsOnlineCount = 0, rssOverrideMb?: number): number {
    const rssMb = rssOverrideMb ?? round1(process.memoryUsage().rss / 1_048_576);
    const { p1Mb, p0Mb } = this.getOomThresholdsMb();
    const ts = this.now();
    if (rssMb >= p1Mb && ts - this.lastOomAlertAtMs >= 60_000) {
      this.lastOomAlertAtMs = ts;
      if (this.policy.mode === 'full') {
        this.policy.mode = 'err-only';
        this.policy.pr = 0;
        this.policy.v += 1;
      }
      const iso = new Date(ts).toISOString();
      this.pushAlertEnvelope({
        severity: rssMb >= p0Mb ? 'P0' : 'P1',
        kind: 'oom_pressure',
        fingerprint: computeOpsFingerprint(`oom_pressure:${this.memLimitMb}`),
        buildId: this.liveBuildId,
        firstSeenIso: iso,
        lastSeenIso: iso,
        count1m: 1,
        affectedSessions1m: Math.max(0, Math.floor(wsOnlineCount)),
        sample: {
          message: `Container RSS ${rssMb}MB approaching limit ${this.memLimitMb}MB`,
          metrics: { rssMb, memLimitMb: this.memLimitMb, p1Mb, p0Mb },
        },
      });
    }
    return rssMb;
  }

  /**
   * Read-only monotonic cursor poll for `GET /api/internal/alerts/poll?since=<bootId:seq>&limit=<n>`.
   * Strictly conforms to `snjlw.alert.v1` `AlertsPollResponse` schema.
   */
  pollAlerts(opts: {
    sinceCursor?: string;
    limit?: number;
    wsOnlineCount?: number;
    rssOverrideMb?: number;
  } = {}): AlertsPollResponseV1 {
    const wsOnlineCount = Math.max(0, Math.floor(opts.wsOnlineCount ?? 0));
    const rssMb = this.checkMemoryPressure(wsOnlineCount, opts.rssOverrideMb);

    let sinceSeq = 0;
    const rawSince = (opts.sinceCursor ?? '').trim();
    if (rawSince.includes(':')) {
      const [cBoot, cSeq] = rawSince.split(':', 2);
      if (cBoot === this.bootId) {
        const parsed = Number(cSeq);
        if (Number.isFinite(parsed) && parsed > 0) {
          sinceSeq = Math.floor(parsed);
        }
      }
      // Different bootId means server restarted: return events from seq 0 so restart is observed.
    }

    const limit = Math.max(1, Math.min(100, Math.floor(opts.limit ?? 50)));
    const events = this.alertRing.filter((e) => e.seq > sinceSeq).slice(0, limit);
    const nextSeq =
      events.length > 0
        ? events[events.length - 1]!.seq
        : Math.max(0, Math.min(sinceSeq, this.alertSeq) || this.alertSeq);

    const nowMs = this.now();
    return {
      ok: true,
      bootId: this.bootId,
      seq: nextSeq,
      cursor: `${this.bootId}:${nextSeq}`,
      serverTimeIso: new Date(nowMs).toISOString(),
      buildId: this.liveBuildId,
      uptimeSec: Math.max(0, Math.floor((nowMs - this.startedAtMs) / 1000)),
      wsOnlineCount,
      rssMb,
      events,
    };
  }

  /** Flush 1-minute in-memory HTTP latency summary into the bypass spool (zero DB writes). */
  flushRouteBucketsToSpool(): void {
    if (this.routeBuckets.size === 0) return;
    const ts = this.now();
    const lines: string[] = [];
    for (const [route, b] of this.routeBuckets.entries()) {
      b.us.sort((a, c) => a - c);
      lines.push(
        JSON.stringify({
          t: ts,
          ev: 'srv_http_1m',
          bid: this.liveBuildId ?? undefined,
          route,
          req: b.req,
          e4: b.e4,
          e5: b.e5,
          p50Us: pctSorted(b.us, 0.5),
          p95Us: pctSorted(b.us, 0.95),
          maxUs: b.maxUs,
        }),
      );
    }
    this.routeBuckets.clear();
    if (lines.length > 0) {
      this.appendLine(`${lines.join('\n')}\n`);
    }
  }

  async flushBuffer(forceRotate = false): Promise<void> {
    if (!this.spoolDir) return;
    if (this.flushPromise) {
      await this.flushPromise;
      if (!forceRotate && this.activeLen === 0) return;
    }
    const bytesToWrite = this.activeLen;
    if (bytesToWrite === 0 && !forceRotate) return;

    const frozen = this.activeBuf;
    this.activeBuf = this.activeBuf === this.bufA ? this.bufB : this.bufA;
    this.activeLen = 0;
    this.inFlightBuf = bytesToWrite > 0 ? frozen : null;
    this.inFlightLen = bytesToWrite;
    this.flushing = true;

    this.flushPromise = (async () => {
      try {
        if (bytesToWrite > 0) {
          if (!this.segPath) {
            this.segSeq += 1;
            const stamp = new Date(this.now()).toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
            this.segPath = path.join(
              this.spoolDir!,
              `active-${stamp}-${String(this.segSeq).padStart(5, '0')}.ndjson`,
            );
            this.segBytes = 0;
          }
          await fsp.appendFile(this.segPath, frozen.subarray(0, bytesToWrite));
          this.segBytes += bytesToWrite;
          this.inFlightBuf = null;
          this.inFlightLen = 0;
          this.flushEpoch += 1;
        }
        if (this.segPath && (forceRotate || this.segBytes >= this.segmentMaxBytes)) {
          await this.rotateAndCompressSegment();
          this.flushEpoch += 1;
        }
      } catch {
        // Never crash game server due to spool disk error
      } finally {
        this.inFlightBuf = null;
        this.inFlightLen = 0;
        this.flushing = false;
        this.flushPromise = null;
      }
    })();

    return this.flushPromise;
  }

  private async rotateAndCompressSegment(): Promise<void> {
    const rawPath = this.segPath;
    this.segPath = null;
    this.segBytes = 0;
    if (!rawPath || !this.spoolDir || !fs.existsSync(rawPath)) return;

    const rawData = await fsp.readFile(rawPath);
    if (rawData.length === 0) {
      await fsp.unlink(rawPath).catch(() => {});
      return;
    }

    const gzData = await gzipAsync(rawData, { level: 1 });
    const sha256 = crypto.createHash('sha256').update(gzData).digest('hex');
    const baseName = path
      .basename(rawPath)
      .replace(/^active-/, 'spool-')
      .replace(/\.ndjson$/, '.ndjson.gz');
    const tmpPath = path.join(this.spoolDir, `.${baseName}.tmp`);
    const finalPath = path.join(this.spoolDir, baseName);

    await fsp.writeFile(tmpPath, gzData);
    await fsp.rename(tmpPath, finalPath);
    await fsp.writeFile(`${finalPath}.sha256`, `${sha256}  ${baseName}\n`);
    await fsp.unlink(rawPath).catch(() => {});

    await this.enforceDiskQuota();
  }

  private async enforceDiskQuota(): Promise<void> {
    if (!this.spoolDir) return;
    const entries = (await fsp.readdir(this.spoolDir))
      .filter((f) => f.startsWith('spool-') && f.endsWith('.ndjson.gz'))
      .sort();

    const stats: Array<{ full: string; size: number }> = [];
    let total = 0;
    for (const name of entries) {
      const full = path.join(this.spoolDir, name);
      try {
        const st = await fsp.stat(full);
        stats.push({ full, size: st.size });
        total += st.size;
      } catch {
        // File vanished concurrently
      }
    }

    while (total > this.maxSpoolBytes && stats.length > 0) {
      const oldest = stats.shift()!;
      await fsp.unlink(oldest.full).catch(() => {});
      await fsp.unlink(`${oldest.full}.sha256`).catch(() => {});
      total -= oldest.size;
      this.evictedSegments += 1;
    }
  }

  getStats(): {
    sinkMode: TelemetrySinkMode;
    bootId: string;
    ingestedEvents: number;
    droppedEvents: number;
    evictedSegments: number;
    mainDbWrites: number;
    alertRingCount: number;
  } {
    return {
      sinkMode: this.sinkMode,
      bootId: this.bootId,
      ingestedEvents: this.ingestedEvents,
      droppedEvents: this.droppedEvents,
      evictedSegments: this.evictedSegments,
      mainDbWrites: this.mainDbWrites,
      alertRingCount: this.alertRing.length,
    };
  }

  async close(): Promise<void> {
    if (this.closed) return;
    if (this.flushTimer !== null) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    this.flushRouteBucketsToSpool();
    await this.flushBuffer(true);
    this.closed = true;
  }
}

/**
 * Authorize internal alert polling (`GET /api/internal/alerts/poll`).
 * Accepts Bearer token matching `SNJLW_ALERTS_TOKEN` (if set) or `SNJLW_ADMIN_TOKEN`.
 * Strictly fail-closed: returns `'forbidden'` (403) when no token is configured on the server,
 * `'unauthorized'` (401) when token is configured but request header is missing or mismatched.
 */
export function verifyInternalAlertsAuth(
  req: http.IncomingMessage,
  explicitToken?: string,
): 'ok' | 'forbidden' | 'unauthorized' {
  const expected =
    explicitToken !== undefined
      ? explicitToken
      : (process.env.SNJLW_ALERTS_TOKEN?.trim() || process.env.SNJLW_ADMIN_TOKEN?.trim() || '');
  if (!expected) {
    return 'forbidden';
  }

  let candidate: string | null = null;
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match?.[1]) {
      candidate = match[1].trim();
    }
  }
  if (!candidate) {
    const tokenHeader = req.headers['x-admin-token'];
    if (typeof tokenHeader === 'string' && tokenHeader.trim().length > 0) {
      candidate = tokenHeader.trim();
    }
  }
  if (!candidate) {
    return 'unauthorized';
  }

  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const candidateDigest = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, candidateDigest) ? 'ok' : 'unauthorized';
}
