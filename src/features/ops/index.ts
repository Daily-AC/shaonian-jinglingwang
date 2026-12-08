export type {
  ClientErrorMeta,
  ErrorBreadcrumb,
  TelemetryEventName,
} from '../../../shared/protocol.ts';

export {
  BreadcrumbTracker,
  DEFAULT_MAX_BREADCRUMBS,
  MAX_BREADCRUMB_DATA_KEYS,
  MAX_BREADCRUMB_KEY_LEN,
  MAX_BREADCRUMB_MESSAGE_LEN,
  MAX_BREADCRUMB_VALUE_LEN,
  collapseControlChars,
  sanitizeBreadcrumbData,
  sanitizeBreadcrumbEntry,
  stripSensitiveTokens,
  type BreadcrumbTrackerOptions,
} from './breadcrumbs.ts';

export {
  attachGlobalErrorCapture,
  computeErrorFingerprint,
  createClientErrorMeta,
  isNoiseClientError,
  normalizeErrorMessage,
  normalizeErrorStack,
  normalizeStackFrame,
  type ClientErrorInput,
  type GlobalErrorCaptureOptions,
  type GlobalErrorEventTarget,
  type NoiseCheckInput,
} from './errors.ts';

export {
  ModalTelemetryTracker,
  extractSafeHost,
  trackAssetCdnPick,
  trackAssetFallback,
  trackPvpDisconnect,
  trackPvpMatchEnd,
  trackPvpQueue,
  trackQuotaHit,
  type ActiveModalRecord,
  type AssetCdnPickTelemetryInput,
  type AssetFallbackTelemetryInput,
  type ModalCloseReason,
  type ModalTelemetryTrackerOptions,
  type PvpDisconnectTelemetryInput,
  type PvpMatchEndTelemetryInput,
  type PvpQueueTelemetryInput,
  type QuotaHitTelemetryInput,
  type TelemetrySender,
} from './trackers.ts';
