import type { TelemetryEventInput, TelemetryEventName } from '../../shared/protocol.ts';
import { BreadcrumbTracker } from '../features/ops/breadcrumbs.ts';
import { attachGlobalErrorCapture } from '../features/ops/errors.ts';
import { readClientBuildId } from '../utils/buildId.ts';
import { sendTelemetryBatchApi } from './api.ts';

const SESSION_STORAGE_KEY = 'snjlw_telemetry_sid';
// 每个请求都要穿过家里到香港的窄隧道：攒久一点、攒多一点再发，关页面时会补发
const FLUSH_INTERVAL_MS = 15_000;
const FLUSH_BATCH_THRESHOLD = 20;
const MAX_BATCH_SIZE = 25;
const MAX_QUEUE_SIZE = 100;
const MAX_RECENT_ERRORS = 5;
const MAX_ERROR_TEXT_LEN = 300;
const MAX_CLIENT_ERROR_EVENTS = 8;

export interface TrackEventPayload {
  mapId?: string | null;
  tutorialStep?: number | null;
  meta?: Record<string, unknown> | null;
}

let cachedSessionId: string | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let errorCaptureInitialized = false;
let pageHideInitialized = false;

const eventQueue: TelemetryEventInput[] = [];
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

function canSendOverNetwork(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const protocol = window.location?.protocol;
    if (protocol === 'file:') return false;
  } catch {
    return false;
  }
  return true;
}

function clearFlushTimer(): void {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
}

function scheduleFlush(): void {
  if (flushTimer !== null) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushTelemetry(false);
  }, FLUSH_INTERVAL_MS);
}

function ensurePageHideListener(): void {
  if (pageHideInitialized || typeof window === 'undefined') return;
  pageHideInitialized = true;
  window.addEventListener('pagehide', () => {
    flushTelemetry(true);
  });
}

function dispatchBatch(events: TelemetryEventInput[], useBeacon: boolean): void {
  if (events.length === 0 || !canSendOverNetwork()) return;
  const buildId = readClientBuildId();
  const payload = {
    sessionId: getTelemetrySessionId(),
    ...(buildId ? { buildId } : {}),
    events,
  };

  if (useBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      const serialized = JSON.stringify(payload);
      const blob = new Blob([serialized], { type: 'text/plain;charset=UTF-8' });
      if (navigator.sendBeacon('/api/telemetry', blob)) {
        return;
      }
    } catch {
      // fall through to keepalive fetch
    }
  }

  try {
    void sendTelemetryBatchApi(payload, { keepalive: useBeacon }).catch(() => {
      // silently swallow offline / server-unavailable errors
    });
  } catch {
    // silently swallow synchronous errors
  }
}

export function flushTelemetry(useBeacon = false): void {
  clearFlushTimer();
  if (eventQueue.length === 0) return;

  if (useBeacon) {
    while (eventQueue.length > 0) {
      const chunk = eventQueue.splice(0, MAX_BATCH_SIZE);
      dispatchBatch(chunk, true);
    }
    return;
  }

  const batch = eventQueue.splice(0, MAX_BATCH_SIZE);
  dispatchBatch(batch, false);
  if (eventQueue.length > 0) {
    scheduleFlush();
  }
}

export function trackEvent(eventName: TelemetryEventName, payload?: TrackEventPayload): void {
  const entry: TelemetryEventInput = {
    eventName,
  };
  if (payload?.mapId !== undefined && payload.mapId !== null && payload.mapId !== '') {
    entry.mapId = payload.mapId;
  }
  if (
    typeof payload?.tutorialStep === 'number' &&
    Number.isInteger(payload.tutorialStep)
  ) {
    entry.tutorialStep = payload.tutorialStep;
  }
  if (payload?.meta && typeof payload.meta === 'object' && !Array.isArray(payload.meta)) {
    entry.meta = payload.meta;
  }

  if (eventQueue.length >= MAX_QUEUE_SIZE) {
    eventQueue.shift();
  }
  eventQueue.push(entry);

  ensurePageHideListener();

  if (eventQueue.length >= FLUSH_BATCH_THRESHOLD) {
    flushTelemetry(false);
  } else {
    scheduleFlush();
  }
}

function normalizeErrorText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, MAX_ERROR_TEXT_LEN);
}

export function initTelemetryErrorCapture(getBuildId?: () => string | null): void {
  if (errorCaptureInitialized || typeof window === 'undefined') {
    return;
  }
  errorCaptureInitialized = true;
  ensurePageHideListener();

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
