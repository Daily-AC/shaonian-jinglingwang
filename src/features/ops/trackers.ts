import type {
  PvpMatchEndReason,
  PvpMode,
  PvpRoomPhase,
  QuotaActivityKey,
  QuotaPolicyMode,
  TelemetryEventName,
} from '../../../shared/protocol.ts';
import { stripSensitiveTokens, type BreadcrumbTracker } from './breadcrumbs.ts';

/** Decoupled telemetry transport callback (e.g. `(name, meta) => trackEvent(name, { meta })`). */
export type TelemetrySender = (
  eventName: TelemetryEventName,
  meta: Record<string, unknown>,
) => void;

const DEFAULT_MAX_MODAL_DURATION_MS = 2 * 60 * 60 * 1000;

export interface ModalTelemetryTrackerOptions {
  now?: () => number;
  breadcrumbs?: BreadcrumbTracker;
  /** Upper bound clamped onto `durationMs` (protects against sleeping tabs). Default 2h. */
  maxDurationMs?: number;
}

export interface ActiveModalRecord {
  modalKind: string;
  tab?: string;
  openedAtMs: number;
}

export type ModalCloseReason = 'close' | 'switch' | 'unmount';

export interface PvpQueueTelemetryInput {
  action: 'join' | 'cancel' | 'matched' | 'create_room' | 'join_room';
  mode: PvpMode;
  waitMs?: number;
  roomId?: string;
}

export interface PvpMatchEndTelemetryInput {
  mode: PvpMode;
  reason: PvpMatchEndReason;
  result: 'win' | 'loss' | 'draw' | 'cancelled';
  turns: number;
  durationMs: number;
  ratingDelta?: number;
}

export interface PvpDisconnectTelemetryInput {
  mode: PvpMode;
  phase: PvpRoomPhase;
  turn?: number;
  reconnected?: boolean;
  graceMs?: number;
  closeCode?: number;
}

export interface QuotaHitTelemetryInput {
  activityKey: QuotaActivityKey | string;
  policyMode?: QuotaPolicyMode;
  usedCount: number;
  limit: number;
  batchCount?: number;
  source?: string;
}

export interface AssetCdnPickTelemetryInput {
  /** Hostname or URL of the selected mirror (or `'origin'`). Path/query is stripped automatically. */
  host: string;
  mirrorId?: string;
  latencyMs: number | null;
  webp?: boolean;
  reason?: 'probe' | 'cache' | 'manual' | 'origin_fallback';
}

export interface AssetFallbackTelemetryInput {
  /** Failed mirror hostname or URL. Path/query is stripped automatically. */
  fromHost: string;
  /** Target fallback hostname or URL (or `'origin'`). */
  toHost: string;
  fromMirrorId?: string;
  toMirrorId?: string;
  assetKind?: 'image' | 'audio' | 'video' | 'other';
  failures?: number;
  demoted?: boolean;
  latencyMs?: number | null;
}

function clampNonNegInt(value: number, max = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max, Math.round(value)));
}

/** Extract only the lowercase host (stripping scheme, path, query params, and secrets). */
export function extractSafeHost(rawUrlOrHost: string): string {
  const trimmed = rawUrlOrHost.trim();
  let host: string;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      host = new URL(trimmed).host;
    } catch {
      return 'unknown';
    }
  } else {
    const [head] = trimmed.split(/[/?#]/, 1);
    host = stripSensitiveTokens(head);
  }
  return host.toLowerCase().slice(0, 64) || 'unknown';
}

/**
 * Stateful modal open/close tracker that automatically pairs `modal_open` with
 * `modal_close` (including clamped `durationMs`) and switches cleanly without leaking timers.
 */
export class ModalTelemetryTracker {
  private readonly send: TelemetrySender;
  private readonly now: () => number;
  private readonly breadcrumbs?: BreadcrumbTracker;
  private readonly maxDurationMs: number;
  private active: ActiveModalRecord | null = null;

  constructor(send: TelemetrySender, options: ModalTelemetryTrackerOptions = {}) {
    this.send = send;
    this.now = options.now ?? Date.now;
    this.breadcrumbs = options.breadcrumbs;
    this.maxDurationMs = Math.max(
      1_000,
      Math.floor(options.maxDurationMs ?? DEFAULT_MAX_MODAL_DURATION_MS),
    );
  }

  getActiveModal(): ActiveModalRecord | null {
    return this.active ? { ...this.active } : null;
  }

  open(modalKind: string, extra?: { tab?: string; source?: string }): void {
    const safeKind = stripSensitiveTokens(modalKind).slice(0, 48);
    if (!safeKind) return;
    const safeTab = extra?.tab ? stripSensitiveTokens(extra.tab).slice(0, 32) : undefined;
    const safeSource = extra?.source ? stripSensitiveTokens(extra.source).slice(0, 32) : undefined;

    if (this.active && this.active.modalKind === safeKind && this.active.tab === safeTab) {
      return;
    }
    if (this.active) {
      this.close(undefined, 'switch');
    }

    this.active = {
      modalKind: safeKind,
      ...(safeTab ? { tab: safeTab } : {}),
      openedAtMs: this.now(),
    };

    const meta: Record<string, unknown> = { modalKind: safeKind };
    if (safeTab) meta.tab = safeTab;
    if (safeSource) meta.source = safeSource;

    this.breadcrumbs?.push(
      'modal',
      safeTab ? `open ${safeKind}:${safeTab}` : `open ${safeKind}`,
      safeSource ? { source: safeSource } : undefined,
    );
    this.send('modal_open', meta);
  }

  close(modalKind?: string, reason: ModalCloseReason = 'close'): number | null {
    if (!this.active) return null;
    if (modalKind && this.active.modalKind !== modalKind) {
      return null;
    }

    const current = this.active;
    this.active = null;

    const durationMs = clampNonNegInt(this.now() - current.openedAtMs, this.maxDurationMs);
    const meta: Record<string, unknown> = {
      modalKind: current.modalKind,
      durationMs,
      reason,
    };
    if (current.tab) meta.tab = current.tab;

    this.breadcrumbs?.push(
      'modal',
      `close ${current.modalKind}`,
      { durationMs, reason },
    );
    this.send('modal_close', meta);
    return durationMs;
  }

  /** Sync with React `activeModal` state (`null` closes; non-null opens or switches). */
  sync(activeModal: { kind: string; tab?: string } | null): void {
    if (!activeModal) {
      this.close(undefined, 'close');
      return;
    }
    this.open(activeModal.kind, activeModal.tab ? { tab: activeModal.tab } : undefined);
  }

  dispose(): void {
    this.close(undefined, 'unmount');
  }
}

export function trackPvpQueue(
  send: TelemetrySender,
  payload: PvpQueueTelemetryInput,
  breadcrumbs?: BreadcrumbTracker,
): void {
  const meta: Record<string, unknown> = {
    action: payload.action,
    mode: payload.mode,
  };
  if (typeof payload.waitMs === 'number' && Number.isFinite(payload.waitMs)) {
    meta.waitMs = clampNonNegInt(payload.waitMs);
  }
  if (payload.roomId) {
    meta.hasRoom = true;
  }
  breadcrumbs?.push('ws', `pvp_queue:${payload.action}`, { mode: payload.mode });
  send('pvp_queue', meta);
}

export function trackPvpMatchEnd(
  send: TelemetrySender,
  payload: PvpMatchEndTelemetryInput,
  breadcrumbs?: BreadcrumbTracker,
): void {
  const meta: Record<string, unknown> = {
    mode: payload.mode,
    reason: payload.reason,
    result: payload.result,
    turns: clampNonNegInt(payload.turns, 999),
    durationMs: clampNonNegInt(payload.durationMs),
  };
  if (typeof payload.ratingDelta === 'number' && Number.isFinite(payload.ratingDelta)) {
    meta.ratingDelta = Math.round(payload.ratingDelta);
  }
  breadcrumbs?.push('battle', `pvp_end:${payload.result}`, {
    mode: payload.mode,
    reason: payload.reason,
    turns: meta.turns as number,
  });
  send('pvp_match_end', meta);
}

export function trackPvpDisconnect(
  send: TelemetrySender,
  payload: PvpDisconnectTelemetryInput,
  breadcrumbs?: BreadcrumbTracker,
): void {
  const meta: Record<string, unknown> = {
    mode: payload.mode,
    phase: payload.phase,
  };
  if (typeof payload.turn === 'number' && Number.isFinite(payload.turn)) {
    meta.turn = clampNonNegInt(payload.turn, 999);
  }
  if (typeof payload.reconnected === 'boolean') {
    meta.reconnected = payload.reconnected;
  }
  if (typeof payload.graceMs === 'number' && Number.isFinite(payload.graceMs)) {
    meta.graceMs = clampNonNegInt(payload.graceMs);
  }
  if (typeof payload.closeCode === 'number' && Number.isInteger(payload.closeCode)) {
    meta.closeCode = payload.closeCode;
  }
  breadcrumbs?.push('ws', `pvp_disconnect:${payload.phase}`, { mode: payload.mode });
  send('pvp_disconnect', meta);
}

export type PvpClientTelemetryEventName = 'pvp_queue' | 'pvp_match_end' | 'pvp_disconnect';

/**
 * Bridge `PvpClientController.onTelemetry` events into typed ops telemetry payloads,
 * preserving valid client-perspective fields while safely normalizing malformed values.
 */
export function forwardPvpClientTelemetry(
  send: TelemetrySender,
  event: PvpClientTelemetryEventName,
  meta?: Record<string, unknown>,
  breadcrumbs?: BreadcrumbTracker,
): void {
  const m = meta ?? {};
  const mode: PvpMode = m.mode === 'casual_free' ? 'casual_free' : 'ranked_fair';
  if (event === 'pvp_queue') {
    const action: PvpQueueTelemetryInput['action'] =
      m.action === 'cancel' ||
      m.action === 'matched' ||
      m.action === 'create_room' ||
      m.action === 'join_room'
        ? m.action
        : 'join';
    trackPvpQueue(
      send,
      {
        action,
        mode,
        waitMs: typeof m.waitMs === 'number' && Number.isFinite(m.waitMs) ? m.waitMs : undefined,
        roomId: typeof m.roomId === 'string' ? m.roomId : undefined,
      },
      breadcrumbs,
    );
  } else if (event === 'pvp_match_end') {
    const reason: PvpMatchEndReason =
      m.reason === 'forfeit' ||
      m.reason === 'disconnect_timeout' ||
      m.reason === 'draw' ||
      m.reason === 'cancelled'
        ? m.reason
        : 'ko';
    const result: PvpMatchEndTelemetryInput['result'] =
      m.result === 'win' ||
      m.result === 'loss' ||
      m.result === 'draw' ||
      m.result === 'cancelled'
        ? m.result
        : reason === 'cancelled'
          ? 'cancelled'
          : 'draw';
    trackPvpMatchEnd(
      send,
      {
        mode,
        reason,
        result,
        turns: typeof m.turns === 'number' && Number.isFinite(m.turns) ? m.turns : 0,
        durationMs:
          typeof m.durationMs === 'number' && Number.isFinite(m.durationMs) ? m.durationMs : 0,
        ratingDelta:
          typeof m.ratingDelta === 'number' && Number.isFinite(m.ratingDelta)
            ? m.ratingDelta
            : undefined,
      },
      breadcrumbs,
    );
  } else if (event === 'pvp_disconnect') {
    const phase: PvpRoomPhase =
      m.phase === 'waiting' || m.phase === 'ended' ? m.phase : 'active';
    trackPvpDisconnect(
      send,
      {
        mode,
        phase,
        turn: typeof m.turn === 'number' && Number.isFinite(m.turn) ? m.turn : undefined,
        reconnected: typeof m.reconnected === 'boolean' ? m.reconnected : undefined,
      },
      breadcrumbs,
    );
  }
}

export function trackQuotaHit(
  send: TelemetrySender,
  payload: QuotaHitTelemetryInput,
  breadcrumbs?: BreadcrumbTracker,
): void {
  const activityKey = stripSensitiveTokens(payload.activityKey).slice(0, 48) || 'unknown';
  const meta: Record<string, unknown> = {
    activityKey,
    usedCount: clampNonNegInt(payload.usedCount),
    limit: clampNonNegInt(payload.limit),
  };
  if (payload.policyMode) meta.policyMode = payload.policyMode;
  if (typeof payload.batchCount === 'number' && Number.isFinite(payload.batchCount)) {
    meta.batchCount = clampNonNegInt(payload.batchCount, 1000);
  }
  if (payload.source) {
    meta.source = stripSensitiveTokens(payload.source).slice(0, 32);
  }
  breadcrumbs?.push('action', `quota_hit:${activityKey}`, {
    usedCount: meta.usedCount as number,
    limit: meta.limit as number,
  });
  send('quota_hit', meta);
}

export function trackAssetCdnPick(
  send: TelemetrySender,
  payload: AssetCdnPickTelemetryInput,
  breadcrumbs?: BreadcrumbTracker,
): void {
  const host = extractSafeHost(payload.host);
  const meta: Record<string, unknown> = {
    host,
    latencyMs:
      typeof payload.latencyMs === 'number' && Number.isFinite(payload.latencyMs)
        ? clampNonNegInt(payload.latencyMs)
        : null,
  };
  if (payload.mirrorId) {
    meta.mirrorId = stripSensitiveTokens(payload.mirrorId).slice(0, 32);
  }
  if (typeof payload.webp === 'boolean') meta.webp = payload.webp;
  if (payload.reason) meta.reason = payload.reason;

  breadcrumbs?.push('network', `cdn_pick:${host}`, {
    latencyMs: (meta.latencyMs as number | null) ?? null,
  });
  send('asset_cdn_pick', meta);
}

export function trackAssetFallback(
  send: TelemetrySender,
  payload: AssetFallbackTelemetryInput,
  breadcrumbs?: BreadcrumbTracker,
): void {
  const fromHost = extractSafeHost(payload.fromHost);
  const toHost = extractSafeHost(payload.toHost);
  const meta: Record<string, unknown> = {
    fromHost,
    toHost,
  };
  if (payload.fromMirrorId) {
    meta.fromMirrorId = stripSensitiveTokens(payload.fromMirrorId).slice(0, 32);
  }
  if (payload.toMirrorId) {
    meta.toMirrorId = stripSensitiveTokens(payload.toMirrorId).slice(0, 32);
  }
  if (payload.assetKind) meta.assetKind = payload.assetKind;
  if (typeof payload.failures === 'number' && Number.isFinite(payload.failures)) {
    meta.failures = clampNonNegInt(payload.failures, 1000);
  }
  if (typeof payload.demoted === 'boolean') meta.demoted = payload.demoted;
  if (typeof payload.latencyMs === 'number' && Number.isFinite(payload.latencyMs)) {
    meta.latencyMs = clampNonNegInt(payload.latencyMs);
  }

  breadcrumbs?.push('network', `cdn_fallback:${fromHost}->${toHost}`, {
    demoted: Boolean(payload.demoted),
  });
  send('asset_fallback', meta);
}

export interface PerfSampleTelemetryInput {
  bootMs?: number | null;
  fcpMs?: number | null;
  avgFps?: number | null;
  lowFpsPct?: number | null;
  slowAssetCount?: number | null;
  maxAssetMs?: number | null;
  activeMirrorId?: string | null;
  mobile?: boolean;
  tier?: string | null;
}

export function trackPerfSample(
  send: TelemetrySender,
  payload: PerfSampleTelemetryInput,
): void {
  const meta: Record<string, unknown> = {};
  if (typeof payload.bootMs === 'number' && Number.isFinite(payload.bootMs)) {
    meta.bootMs = clampNonNegInt(payload.bootMs, 120_000);
  }
  if (typeof payload.fcpMs === 'number' && Number.isFinite(payload.fcpMs)) {
    meta.fcpMs = clampNonNegInt(payload.fcpMs, 120_000);
  }
  if (typeof payload.avgFps === 'number' && Number.isFinite(payload.avgFps)) {
    meta.avgFps = clampNonNegInt(payload.avgFps, 240);
  }
  if (typeof payload.lowFpsPct === 'number' && Number.isFinite(payload.lowFpsPct)) {
    meta.lowFpsPct = clampNonNegInt(payload.lowFpsPct, 100);
  }
  if (typeof payload.slowAssetCount === 'number' && Number.isFinite(payload.slowAssetCount)) {
    meta.slowAssetCount = clampNonNegInt(payload.slowAssetCount, 1000);
  }
  if (typeof payload.maxAssetMs === 'number' && Number.isFinite(payload.maxAssetMs)) {
    meta.maxAssetMs = clampNonNegInt(payload.maxAssetMs, 300_000);
  }
  if (payload.activeMirrorId) {
    meta.mirrorId = stripSensitiveTokens(payload.activeMirrorId).slice(0, 32);
  }
  if (typeof payload.mobile === 'boolean') meta.mobile = payload.mobile;
  if (payload.tier) {
    meta.tier = stripSensitiveTokens(payload.tier).slice(0, 16);
  }
  send('perf_sample', meta);
}

/**
 * Emit one lightweight client performance snapshot per session (~5s after boot):
 * FCP, boot time, 2s RAF frame-rate sample, and slow asset (>2s) count from Resource Timing.
 */
export function scheduleClientPerfSample(
  send: TelemetrySender,
  getContext: () => { bootMs: number; activeMirrorId: string; mobile: boolean; tier: string },
  delayMs = 5_000,
): () => void {
  if (typeof window === 'undefined' || typeof performance === 'undefined') {
    return () => {};
  }
  let cancelled = false;
  let rafId = 0;
  let timerId = 0;

  const collectAndEmit = (avgFps: number | null, lowFpsPct: number | null) => {
    if (cancelled) return;
    let fcpMs: number | null = null;
    let slowAssetCount = 0;
    let maxAssetMs = 0;
    try {
      const paints = performance.getEntriesByType?.('paint') ?? [];
      const fcp = paints.find((e) => e.name === 'first-contentful-paint');
      if (fcp && Number.isFinite(fcp.startTime)) fcpMs = fcp.startTime;
      const resources = performance.getEntriesByType?.('resource') ?? [];
      for (const r of resources) {
        const d = r.duration;
        if (!Number.isFinite(d)) continue;
        if (d > maxAssetMs) maxAssetMs = d;
        if (d >= 2_000) slowAssetCount += 1;
      }
    } catch {
      // Ignore restricted PerformanceTiming environments
    }
    const ctx = getContext();
    trackPerfSample(send, {
      bootMs: ctx.bootMs,
      fcpMs,
      avgFps,
      lowFpsPct,
      slowAssetCount,
      maxAssetMs,
      activeMirrorId: ctx.activeMirrorId,
      mobile: ctx.mobile,
      tier: ctx.tier,
    });
  };

  timerId = window.setTimeout(() => {
    if (cancelled) return;
    if (typeof window.requestAnimationFrame !== 'function' || document.visibilityState === 'hidden') {
      collectAndEmit(null, null);
      return;
    }
    const sampleWindowMs = 2_000;
    let startTs = 0;
    let prevTs = 0;
    let frames = 0;
    let slowFrames = 0;
    const step = (ts: number) => {
      if (cancelled) return;
      if (startTs === 0) {
        startTs = ts;
        prevTs = ts;
      } else {
        const dt = ts - prevTs;
        prevTs = ts;
        if (dt > 0 && dt < 2000) {
          frames += 1;
          if (dt > 40) slowFrames += 1; // < 25 FPS frame
        }
      }
      if (ts - startTs >= sampleWindowMs) {
        const elapsed = Math.max(1, ts - startTs);
        const avgFps = frames > 0 ? Math.round((frames * 1000) / elapsed) : null;
        const lowFpsPct = frames > 0 ? Math.round((slowFrames * 100) / frames) : null;
        collectAndEmit(avgFps, lowFpsPct);
        return;
      }
      rafId = window.requestAnimationFrame(step);
    };
    rafId = window.requestAnimationFrame(step);
  }, delayMs);

  return () => {
    cancelled = true;
    window.clearTimeout(timerId);
    if (rafId && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(rafId);
    }
  };
}
