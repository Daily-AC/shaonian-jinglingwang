import type { ErrorBreadcrumb } from '../../../shared/protocol.ts';

export const DEFAULT_MAX_BREADCRUMBS = 15;
export const MAX_BREADCRUMB_MESSAGE_LEN = 160;
export const MAX_BREADCRUMB_DATA_KEYS = 8;
export const MAX_BREADCRUMB_VALUE_LEN = 80;
export const MAX_BREADCRUMB_KEY_LEN = 32;

const SENSITIVE_KEY_RE =
  /(?:^|[_.-])(token|secret|password|passwd|pwd|auth|authorization|cookie|session|sid|apikey|api_key|key|sig|signature|webhook)(?:$|[_.-])/i;

const QUERY_SECRET_RE =
  /([?&](?:access_token|refresh_token|id_token|token|auth|authorization|api_key|apikey|key|secret|password|passwd|pwd|session|session_id|sid|snjlw_sid|cookie|sig|signature|code|webhook)=)([^&#\s)'"]+)/gi;

const BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi;
const HEADER_SECRET_RE = /\b((?:authorization|cookie|set-cookie|x-admin-token)\s*[:=]\s*)([^\r\n;,'"]{4,})/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,128}\.[A-Za-z]{2,16}\b/g;
const VALID_KINDS: ReadonlySet<ErrorBreadcrumb['kind']> = new Set([
  'action',
  'modal',
  'map',
  'network',
  'battle',
  'ws',
  'console',
  'custom',
]);

export interface BreadcrumbTrackerOptions {
  /** Maximum number of breadcrumbs kept in the rolling buffer (default `15`, clamped `1..50`). */
  maxItems?: number;
  /** Maximum characters per breadcrumb message (default `160`). */
  maxMessageLen?: number;
  /** Optional clock provider for deterministic tests. */
  now?: () => number;
}

/** Collapse ASCII control chars to spaces without triggering `no-control-regex`. */
export function collapseControlChars(raw: string, preserveNewlines = false): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (preserveNewlines && code === 0x0a) {
      out += '\n';
    } else if (code === 0x09 || code === 0x0a || code === 0x0d) {
      out += ' ';
    } else if (code >= 0x20 && code !== 0x7f) {
      out += raw[i];
    }
  }
  return out;
}

/**
 * Strip query tokens, Bearer credentials, cookies, JWTs, and email addresses
 * from arbitrary diagnostic strings before buffering or reporting.
 */
export function stripSensitiveTokens(raw: string, preserveNewlines = false): string {
  const cleaned = collapseControlChars(raw, preserveNewlines)
    .replace(QUERY_SECRET_RE, '$1[redacted]')
    .replace(BEARER_RE, '$1[redacted]')
    .replace(HEADER_SECRET_RE, '$1[redacted]')
    .replace(JWT_RE, '[jwt]')
    .replace(EMAIL_RE, '[email]');

  if (preserveNewlines) {
    return cleaned
      .split('\n')
      .map((line) => line.replace(/ +/g, ' ').trim())
      .filter((line) => line.length > 0)
      .join('\n');
  }
  return cleaned.replace(/\s+/g, ' ').trim();
}

export function sanitizeBreadcrumbData(
  data?: Record<string, unknown>,
): Record<string, string | number | boolean | null> | undefined {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return undefined;
  }
  const result: Record<string, string | number | boolean | null> = {};
  let count = 0;
  for (const [rawKey, val] of Object.entries(data)) {
    if (count >= MAX_BREADCRUMB_DATA_KEYS) break;
    const key = collapseControlChars(rawKey).trim().slice(0, MAX_BREADCRUMB_KEY_LEN);
    if (!key) continue;

    if (val === null || typeof val === 'boolean') {
      result[key] = val;
      count += 1;
    } else if (SENSITIVE_KEY_RE.test(key)) {
      result[key] = '[redacted]';
      count += 1;
    } else if (typeof val === 'number') {
      if (Number.isFinite(val)) {
        result[key] = val;
        count += 1;
      }
    } else if (typeof val === 'string') {
      result[key] = stripSensitiveTokens(val).slice(0, MAX_BREADCRUMB_VALUE_LEN);
      count += 1;
    }
  }
  return count > 0 ? result : undefined;
}

export function sanitizeBreadcrumbEntry(
  raw: ErrorBreadcrumb,
  maxMessageLen = MAX_BREADCRUMB_MESSAGE_LEN,
): ErrorBreadcrumb | null {
  const kind: ErrorBreadcrumb['kind'] = VALID_KINDS.has(raw.kind) ? raw.kind : 'custom';
  const message = stripSensitiveTokens(String(raw.message ?? '')).slice(0, maxMessageLen);
  if (!message) return null;
  const ts = typeof raw.ts === 'number' && Number.isFinite(raw.ts) ? Math.floor(raw.ts) : 0;
  const cleanData = sanitizeBreadcrumbData(raw.data);
  return cleanData ? { ts, kind, message, data: cleanData } : { ts, kind, message };
}

/**
 * 15-step rolling breadcrumb ring buffer with string truncation and secret redaction.
 */
export class BreadcrumbTracker {
  private readonly maxItems: number;
  private readonly maxMessageLen: number;
  private readonly now: () => number;
  private readonly items: ErrorBreadcrumb[] = [];

  constructor(options: BreadcrumbTrackerOptions = {}) {
    this.maxItems = Math.max(
      1,
      Math.min(50, Math.floor(options.maxItems ?? DEFAULT_MAX_BREADCRUMBS)),
    );
    this.maxMessageLen = Math.max(
      24,
      Math.min(400, Math.floor(options.maxMessageLen ?? MAX_BREADCRUMB_MESSAGE_LEN)),
    );
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.items.length;
  }

  push(
    kind: ErrorBreadcrumb['kind'],
    message: string,
    data?: Record<string, unknown>,
  ): ErrorBreadcrumb {
    const safeKind: ErrorBreadcrumb['kind'] = VALID_KINDS.has(kind) ? kind : 'custom';
    const cleanMsg = stripSensitiveTokens(message).slice(0, this.maxMessageLen) || safeKind;
    const cleanData = sanitizeBreadcrumbData(data);
    const entry: ErrorBreadcrumb = cleanData
      ? { ts: Math.floor(this.now()), kind: safeKind, message: cleanMsg, data: cleanData }
      : { ts: Math.floor(this.now()), kind: safeKind, message: cleanMsg };

    if (this.items.length >= this.maxItems) {
      this.items.shift();
    }
    this.items.push(entry);
    return entry.data ? { ...entry, data: { ...entry.data } } : { ...entry };
  }

  snapshot(): ErrorBreadcrumb[] {
    return this.items.map((item) =>
      item.data ? { ...item, data: { ...item.data } } : { ...item },
    );
  }

  clear(): void {
    this.items.length = 0;
  }
}
