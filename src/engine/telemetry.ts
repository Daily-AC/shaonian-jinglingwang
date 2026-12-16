import type { TelemetryEventName } from '../../shared/protocol.ts';
import {
  LEGACY_EVENT_CODES,
  TELEMETRY_FLAGS,
  TELEMETRY_SCENES,
  type TelemetrySceneName,
} from '../../shared/telemetryTaxonomy.ts';
import { BreadcrumbTracker } from '../features/ops/breadcrumbs.ts';
import { attachGlobalErrorCapture } from '../features/ops/errors.ts';
import { readClientBuildId } from '../utils/buildId.ts';
import { createTelemetry, type TelemetryClient } from './telemetrySdk.ts';

const SESSION_STORAGE_KEY = 'snjlw_telemetry_sid';
const DEFAULT_FLUSH_INTERVAL_MS = 12_000;
const MAX_RECENT_ERRORS = 5;
const MAX_ERROR_TEXT_LEN = 300;
const MAX_CLIENT_ERROR_EVENTS = 8;

export interface TrackEventPayload {
  mapId?: string | null;
  tutorialStep?: number | null;
  meta?: Record<string, unknown> | null;
}

let cachedSessionId: string | null = null;
let sdkInstance: TelemetryClient | null = null;
let errorCaptureInitialized = false;

const recentErrorRing: string[] = [];

/** Shared 15-step rolling breadcrumb ring attached to `client_error` reports. */
export const opsBreadcrumbs = new BreadcrumbTracker({ maxItems: 15 });

function createRandomSessionId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `s_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    }
  } catch {
    // fall back to pseudo-random id
  }
  const rand = Math.random().toString(36).slice(2, 12);
  const ts = Date.now().toString(36);
  return `s_${ts}_${rand}`.slice(0, 32);
}

export function getTelemetrySessionId(): string {
  if (cachedSessionId) {
    return cachedSessionId;
  }
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const existing = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (existing && /^[a-zA-Z0-9_.:-]{6,64}$/.test(existing)) {
        cachedSessionId = existing;
        return cachedSessionId;
      }
      const generated = createRandomSessionId();
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, generated);
      cachedSessionId = generated;
      return cachedSessionId;
    }
  } catch {
    // sessionStorage unavailable (e.g. restricted iframe / private mode)
  }
  cachedSessionId = createRandomSessionId();
  return cachedSessionId;
}

export function getRecentClientErrors(): string[] {
  return recentErrorRing.slice();
}

/** Lazily obtain the singleton lightweight v2 columnar Telemetry SDK targeting `POST /api/t`. */
export function getTelemetrySdk(): TelemetryClient {
  if (!sdkInstance) {
    sdkInstance = createTelemetry({
      endpoint: '/api/t',
      sessionId: getTelemetrySessionId(),
      buildId: readClientBuildId() || 'unknown',
      flushIntervalMs: DEFAULT_FLUSH_INTERVAL_MS,
      maxErrors: MAX_CLIENT_ERROR_EVENTS,
      autoAttach: true,
      // Global error listeners are coordinated via initTelemetryErrorCapture() so FeedbackModal's
      // recentErrorRing and client_error emission share a single capture path with zero duplicates.
      autoAttachErrors: false,
    });
  }
  return sdkInstance;
}

export function emitTelemetryV2(
  code: number,
  i1 = 0,
  i2 = 0,
  f1 = 0,
  ext?: Record<string, unknown> | string | null,
  flags = 0,
): boolean {
  let extStr: string | null = null;
  if (typeof ext === 'string') {
    extStr = ext;
  } else if (ext && typeof ext === 'object' && !Array.isArray(ext)) {
    try {
      extStr = JSON.stringify(ext);
    } catch {
      return false;
    }
  }
  return getTelemetrySdk().emit(code, i1, i2, f1, extStr, flags);
}

export function recordTelemetryFrame(dtMs: number): void {
  if (!sdkInstance) return;
  sdkInstance.onFrame(dtMs);
}

export function profileTelemetryOp(opId: number, durationMs: number): void {
  if (!sdkInstance) return;
  sdkInstance.profileOp(opId, durationMs);
}

export function setTelemetryScene(scene: TelemetrySceneName | number): void {
  const code = typeof scene === 'number' ? scene : TELEMETRY_SCENES[scene];
  getTelemetrySdk().setScene(code);
}

export function setTelemetryPerfTier(tier: 'saver' | 'balanced' | 'ultra' | 0 | 1 | 2, mobile?: boolean): void {
  const numTier: 0 | 1 | 2 =
    typeof tier === 'number' ? tier : tier === 'saver' ? 0 : tier === 'balanced' ? 1 : 2;
  getTelemetrySdk().setPerfTier(numTier, mobile);
}

export function flushTelemetry(useBeacon = false): void {
  if (!sdkInstance) return;
  sdkInstance.flush(useBeacon);
}

export function trackEvent(eventName: TelemetryEventName, payload?: TrackEventPayload): void {
  const code = LEGACY_EVENT_CODES[eventName];
  if (!code) return;

  const hasStep = typeof payload?.tutorialStep === 'number' && Number.isInteger(payload.tutorialStep);
  const tutorialStep = hasStep ? payload!.tutorialStep! : 0;

  let extObj: Record<string, unknown> | null = null;
  if (payload?.meta && typeof payload.meta === 'object' && !Array.isArray(payload.meta)) {
    extObj = { ...payload.meta };
  }
  if (payload?.mapId !== undefined && payload.mapId !== null && payload.mapId !== '') {
    extObj = extObj ? { ...extObj, mapId: payload.mapId } : { mapId: payload.mapId };
  }
  if (hasStep && code !== 119) {
    extObj = extObj ? { ...extObj, tutorialStep } : { tutorialStep };
  }

  let extStr: string | null = null;
  if (extObj) {
    try {
      extStr = JSON.stringify(extObj);
    } catch {
      // Reject non-serializable cyclic payloads cleanly without leaking broken requests.
      return;
    }
  }

  const flags =
    eventName === 'client_error'
      ? TELEMETRY_FLAGS.PRIORITY_IMMEDIATE | TELEMETRY_FLAGS.HAS_BREADCRUMBS
      : 0;
  getTelemetrySdk().emit(code, tutorialStep, 0, 0, extStr, flags);
}

function normalizeErrorText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, MAX_ERROR_TEXT_LEN);
}

export function initTelemetryErrorCapture(getBuildId?: () => string | null): void {
  if (errorCaptureInitialized || typeof window === 'undefined') {
    return;
  }
  errorCaptureInitialized = true;
  const sdk = getTelemetrySdk();
  const resolvedBuildId = (getBuildId ?? readClientBuildId)();
  if (resolvedBuildId) {
    sdk.setBuildId(resolvedBuildId);
  }

  attachGlobalErrorCapture({
    send: (eventName, meta) => {
      trackEvent(eventName, { meta });
    },
    breadcrumbs: opsBreadcrumbs,
    getBuildId: getBuildId ?? readClientBuildId,
    maxEvents: MAX_CLIENT_ERROR_EVENTS,
    onCaptured: (meta) => {
      const loc = meta.source
        ? ` @ ${meta.source}${meta.lineno ? `:${meta.lineno}` : ''}${meta.colno ? `:${meta.colno}` : ''}`
        : '';
      const prefix = meta.kind === 'unhandledrejection' ? 'Rejection: ' : '';
      const concise = normalizeErrorText(`${prefix}${meta.message}${loc}`);
      if (!concise) return;
      recentErrorRing.push(concise);
      while (recentErrorRing.length > MAX_RECENT_ERRORS) {
        recentErrorRing.shift();
      }
    },
  });
}
