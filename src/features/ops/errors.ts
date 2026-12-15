import type {
  ClientErrorMeta,
  ErrorBreadcrumb,
  TelemetryEventName,
} from '../../../shared/protocol.ts';
import {
  DEFAULT_MAX_BREADCRUMBS,
  sanitizeBreadcrumbEntry,
  stripSensitiveTokens,
  type BreadcrumbTracker,
} from './breadcrumbs.ts';

const MAX_ERROR_MESSAGE_LEN = 260;
const MAX_ERROR_STACK_LEN = 800;
const MAX_ERROR_SOURCE_LEN = 160;
const MAX_ERROR_NAME_LEN = 48;
const DEFAULT_MAX_CAPTURED_EVENTS = 12;
const DEFAULT_DEDUPE_WINDOW_MS = 5_000;

const EXTENSION_URL_RE =
  /(?:chrome-extension|moz-extension|safari-extension|safari-web-extension|ms-browser-extension|edge-extension|opera-extension|extension|webkit-masked-url):\/\//i;

const SCRIPT_ERROR_RE = /^(?:Uncaught\s+)?Script error\.?$/i;

const RESIZE_OBSERVER_RE =
  /ResizeObserver loop (?:limit exceeded|completed with undelivered notifications)/i;

const THIRD_PARTY_INJECTED_MESSAGE_RE =
  /(?:Ad loaded,\s*but response or ad data is empty|WeixinJSBridge is not defined|vivoNewsDetailPage|Object Not Found Matching Id:|Non-Error promise rejection captured with value:\s*undefined)/i;

const THIRD_PARTY_INJECTED_HOST_RE =
  /(?:googlesyndication\.com|doubleclick\.net|googleadservices\.com|adservice\.google|translate\.googleapis\.com|translate\.google\.|immersive-translate|caiyunapp\.com|fanyi\.youdao\.com|hm\.baidu\.com|bdstatic\.com\/hm\.js|ucbrowser|baiduboxapp)/i;

export interface NoiseCheckInput {
  message?: string | null;
  source?: string | null;
  stack?: string | null;
  name?: string | null;
}

export interface ClientErrorInput {
  message: string;
  name?: string;
  stack?: string;
  source?: string;
  lineno?: number;
  colno?: number;
  kind?: ClientErrorMeta['kind'];
  breadcrumbs?: readonly ErrorBreadcrumb[];
}

export interface GlobalErrorEventTarget {
  addEventListener: (type: string, listener: (event: any) => void) => void;
  removeEventListener: (type: string, listener: (event: any) => void) => void;
}

export interface GlobalErrorCaptureOptions {
  send: (eventName: TelemetryEventName, meta: Record<string, unknown>) => void;
  breadcrumbs?: BreadcrumbTracker;
  buildId?: string | null;
  getBuildId?: () => string | null;
  maxEvents?: number;
  dedupeWindowMs?: number;
  onCaptured?: (meta: ClientErrorMeta) => void;
  target?: GlobalErrorEventTarget;
  now?: () => number;
}

/**
 * Filter known third-party noise that originates outside our own bundle:
 * - Cross-origin opaque `Script error.`
 * - Browser extension URLs (`chrome-extension://`, `moz-extension://`, `safari-extension://`, `safari-web-extension://`, etc.)
 * - Benign `ResizeObserver loop` browser warnings
 * - Injected ad-network / translator / in-app WebView bridge scripts
 */
export function isNoiseClientError(input: NoiseCheckInput): boolean {
  const message = (input.message ?? '').trim();
  const name = (input.name ?? '').trim();
  const source = (input.source ?? '').trim();
  const stack = (input.stack ?? '').trim();

  if (SCRIPT_ERROR_RE.test(message)) return true;
  if (RESIZE_OBSERVER_RE.test(message)) return true;
  if (THIRD_PARTY_INJECTED_MESSAGE_RE.test(message)) return true;
  if (
    !stack &&
    !source &&
    (name === 'AbortError' || /^AbortError(?::|$)/i.test(message)) &&
    (!message || /aborted/i.test(message))
  ) {
    return true;
  }

  if (
    EXTENSION_URL_RE.test(source) ||
    EXTENSION_URL_RE.test(stack) ||
    EXTENSION_URL_RE.test(message)
  ) {
    return true;
  }

  if (
    THIRD_PARTY_INJECTED_HOST_RE.test(source) ||
    THIRD_PARTY_INJECTED_HOST_RE.test(stack) ||
    THIRD_PARTY_INJECTED_HOST_RE.test(message)
  ) {
    return true;
  }

  return false;
}

function normalizeUrlToStablePath(rawUrl: string): string {
  const [noQuery] = rawUrl.split(/[?#]/, 1);
  const cleaned = noQuery.replace(/^https?:\/\/[^/]+/i, '');
  const segs = cleaned.split('/').filter(Boolean);
  const tail = segs.slice(-2).join('/');
  return tail.replace(/-[A-Za-z0-9_-]{6,}\.(m?js|ts|tsx|css)\b/gi, '-[hash].$1');
}

/** Strip query/hash, hosts, bundle content hashes, UUIDs, hex tokens, and volatile numbers. */
export function normalizeErrorMessage(raw: string, maxLen = 220): string {
  const redacted = stripSensitiveTokens(raw);
  return redacted
    .replace(/https?:\/\/[^\s)'"]+/gi, (match) => normalizeUrlToStablePath(match))
    .replace(/-[A-Za-z0-9_-]{6,}\.(m?js|ts|tsx|css)\b/gi, '-[hash].$1')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/:\d+(?::\d+)?\b/g, '')
    .replace(/\b[0-9a-f]{10,}\b/gi, '<hex>')
    .replace(/\b\d+\b/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/** Normalize a single JS stack trace frame so line/col/chunk-hash shifts coalesce. */
export function normalizeStackFrame(rawLine: string): string {
  return stripSensitiveTokens(rawLine)
    .replace(/https?:\/\/[^\s)'"]+/gi, (match) => normalizeUrlToStablePath(match))
    .replace(/\?[^\s)'":]+/g, '')
    .replace(/#[^\s)'":]+/g, '')
    .replace(/-[A-Za-z0-9_-]{6,}\.(m?js|ts|tsx)\b/gi, '-[hash].$1')
    .replace(/:\d+(?::\d+)?(?=\)|\s|$)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeErrorStack(
  raw: string | null | undefined,
  maxFrames = 3,
): string {
  if (!raw) return '';
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  // Skip leading duplicate `Error: msg` header line when stack frames follow
  const frames = lines.filter((line) => /^(?:at\s+|[^@\s]*@)/.test(line));
  const selected = (frames.length > 0 ? frames : lines.slice(1)).slice(0, maxFrames);
  return selected.map(normalizeStackFrame).filter(Boolean).join(' | ');
}

function sanitizeSourceLocation(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = stripSensitiveTokens(raw).trim();
  if (!trimmed) return undefined;
  const [withoutQuery] = trimmed.split(/[?#]/, 1);
  if (/^https?:\/\//i.test(withoutQuery)) {
    const noHost = withoutQuery.replace(/^https?:\/\/[^/]+/i, '');
    const segs = noHost.split('/').filter(Boolean);
    return segs.slice(-3).join('/').slice(0, MAX_ERROR_SOURCE_LEN) || undefined;
  }
  return withoutQuery.slice(0, MAX_ERROR_SOURCE_LEN) || undefined;
}

/**
 * Synchronous, BigInt-free dual 32-bit FNV-1a hash returning 16 lowercase hex chars.
 * Deterministic across browsers (including older Android WebViews) and Node.
 */
function dualFnv1aHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x050c5d1f;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    h1 ^= code & 0xff;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (code ^ (i & 0xff)) & 0xff;
    h2 = Math.imul(h2, 0x01000193);
    if (code > 0xff) {
      const hi = (code >>> 8) & 0xff;
      h1 ^= hi;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= hi;
      h2 = Math.imul(h2, 0x01000193);
    }
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${part1}${part2}`;
}

/**
 * Generate a deterministic fingerprint (`fp_<16hex>`) after stripping volatile
 * line/col numbers, query strings, bundle hostnames, chunk hashes, and numeric IDs.
 */
export function computeErrorFingerprint(
  message: string,
  stack?: string | null,
  source?: string | null,
): string {
  const normMsg = normalizeErrorMessage(message);
  const normStack = normalizeErrorStack(stack, 3);
  const normSource = source ? normalizeUrlToStablePath(stripSensitiveTokens(source)) : '';
  const canonical = `${normMsg}\n${normStack}\n${normSource}`;
  return `fp_${dualFnv1aHex(canonical)}`;
}

/**
 * Produce a sanitized `ClientErrorMeta` payload matching `shared/protocol.ts`.
 */
export function createClientErrorMeta(
  input: ClientErrorInput,
  buildId: string | null = null,
): ClientErrorMeta {
  const cleanMessage =
    stripSensitiveTokens(input.message || 'Unknown error').slice(0, MAX_ERROR_MESSAGE_LEN) ||
    'Unknown error';
  const cleanName = input.name
    ? stripSensitiveTokens(input.name).slice(0, MAX_ERROR_NAME_LEN)
    : undefined;
  const cleanStack = input.stack
    ? stripSensitiveTokens(input.stack, true).slice(0, MAX_ERROR_STACK_LEN)
    : undefined;
  const cleanSource = sanitizeSourceLocation(input.source);
  const safeBuildId =
    typeof buildId === 'string' && buildId.trim().length > 0
      ? stripSensitiveTokens(buildId).slice(0, 64)
      : null;

  const breadcrumbs: ErrorBreadcrumb[] = [];
  if (input.breadcrumbs && input.breadcrumbs.length > 0) {
    for (const raw of input.breadcrumbs.slice(-DEFAULT_MAX_BREADCRUMBS)) {
      const sanitized = sanitizeBreadcrumbEntry(raw);
      if (sanitized) breadcrumbs.push(sanitized);
    }
  }

  const fingerprint = computeErrorFingerprint(cleanMessage, cleanStack, cleanSource);

  const meta: ClientErrorMeta = {
    message: cleanMessage,
    buildId: safeBuildId,
    fingerprint,
    breadcrumbs,
    kind: input.kind ?? 'manual',
  };
  if (cleanName) meta.name = cleanName;
  if (cleanStack) meta.stack = cleanStack;
  if (cleanSource) meta.source = cleanSource;
  if (typeof input.lineno === 'number' && Number.isInteger(input.lineno) && input.lineno > 0) {
    meta.lineno = input.lineno;
  }
  if (typeof input.colno === 'number' && Number.isInteger(input.colno) && input.colno > 0) {
    meta.colno = input.colno;
  }

  return meta;
}

function extractRejectionInfo(reason: unknown): {
  name?: string;
  message: string;
  stack?: string;
} {
  if (reason instanceof Error) {
    const name = reason.name || 'Error';
    const msg = reason.message ? `${name}: ${reason.message}` : name;
    return { name, message: msg, stack: reason.stack };
  }
  if (typeof reason === 'object' && reason !== null) {
    const obj = reason as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name : undefined;
    const stack = typeof obj.stack === 'string' ? obj.stack : undefined;
    if (typeof obj.message === 'string' && obj.message.trim()) {
      return { name, message: obj.message, stack };
    }
    try {
      return { name, message: JSON.stringify(reason), stack };
    } catch {
      return { name, message: 'Unhandled rejection (object)', stack };
    }
  }
  return { message: String(reason ?? 'Unhandled rejection') };
}

/**
 * Attach global `error` and `unhandledrejection` listeners with noise filtering,
 * rolling 15-step breadcrumbs, deterministic fingerprinting, and storm deduplication.
 * Returns an idempotent cleanup `dispose()` function.
 */
export function attachGlobalErrorCapture(options: GlobalErrorCaptureOptions): () => void {
  const target: GlobalErrorEventTarget | undefined =
    options.target ?? (typeof window !== 'undefined' ? window : undefined);
  if (!target) {
    return () => {
      // no-op outside browser environment
    };
  }

  const maxEvents = Math.max(1, Math.floor(options.maxEvents ?? DEFAULT_MAX_CAPTURED_EVENTS));
  const dedupeWindowMs = Math.max(0, Math.floor(options.dedupeWindowMs ?? DEFAULT_DEDUPE_WINDOW_MS));
  const now = options.now ?? Date.now;
  const recentFingerprints = new Map<string, number>();
  let sentCount = 0;
  let disposed = false;

  const emitIfAllowed = (input: ClientErrorInput): void => {
    if (disposed || sentCount >= maxEvents) return;
    if (isNoiseClientError(input)) return;

    const resolvedBuildId =
      options.getBuildId !== undefined ? options.getBuildId() : (options.buildId ?? null);
    const meta = createClientErrorMeta(
      {
        ...input,
        breadcrumbs: input.breadcrumbs ?? options.breadcrumbs?.snapshot() ?? [],
      },
      resolvedBuildId,
    );

    const nowMs = now();
    const prevTs = recentFingerprints.get(meta.fingerprint);
    if (prevTs !== undefined && nowMs - prevTs < dedupeWindowMs) {
      return;
    }
    recentFingerprints.set(meta.fingerprint, nowMs);
    sentCount += 1;

    options.onCaptured?.(meta);
    options.send('client_error', meta as unknown as Record<string, unknown>);
  };

  const onError = (event: Partial<ErrorEvent>): void => {
    const err = event.error instanceof Error ? event.error : null;
    const message =
      err && err.message
        ? `${err.name || 'Error'}: ${err.message}`
        : typeof event.message === 'string' && event.message.length > 0
          ? event.message
          : 'Script error.';
    emitIfAllowed({
      kind: 'error',
      name: err?.name,
      message,
      stack: err?.stack,
      source: typeof event.filename === 'string' ? event.filename : undefined,
      lineno: typeof event.lineno === 'number' ? event.lineno : undefined,
      colno: typeof event.colno === 'number' ? event.colno : undefined,
    });
  };

  const onUnhandledRejection = (event: Partial<PromiseRejectionEvent>): void => {
    const info = extractRejectionInfo(event.reason);
    emitIfAllowed({
      kind: 'unhandledrejection',
      name: info.name,
      message: info.message,
      stack: info.stack,
    });
  };

  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onUnhandledRejection);

  return () => {
    if (disposed) return;
    disposed = true;
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onUnhandledRejection);
  };
}
