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
  if (!trimmed) return 'unknown';
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed).host.toLowerCase().slice(0, 64) || 'unknown';
    } catch {
      return 'unknown';
    }
  }
  const head = trimmed.split(/[/?#]/)[0] ?? '';
  return stripSensitiveTokens(head).toLowerCase().slice(0, 64) || 'unknown';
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
