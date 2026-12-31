import {
  CONTENT_TYPE_DELTA_BIN,
  CONTENT_TYPE_SNAPSHOT_BIN,
} from '../../shared/protocol.ts';
import type {
  ApiErrorResponse,
  AuthMeResponse,
  AuthResponse,
  AuthoritativeActionResponse,
  BlessFriendHomeResponse,
  ChannelStatsResponse,
  FeedbackSubmitRequest,
  FeedbackSubmitResponse,
  FriendVisitSnapshot,
  FriendsListResponse,
  GachaConstellationDrawRequest,
  GachaConstellationDrawResult,
  GachaDragonOrbRequest,
  GachaDragonOrbResult,
  GachaEggShopRequest,
  GachaEggShopResult,
  GachaFlipCardRequest,
  GachaFlipCardResult,
  GachaHuntDrawRequest,
  GachaHuntDrawResult,
  GachaSummonCatchRequest,
  GachaSummonCatchResult,
  GachaSummonRollRequest,
  GachaSummonRollResult,
  GetSaveResponse,
  GetSavesResponse,
  GlobalLeaderboardResponse,
  LeaderboardKind,
  LoginRequest,
  MilestoneMailRefKey,
  PetEvAllocateRequest,
  PetEvAllocateResult,
  PetIvWashRequest,
  PetIvWashResult,
  PetMegaEvolveRequest,
  PetMegaEvolveResult,
  PetNatureRollRequest,
  PetNatureRollResult,
  PetNatureUpgradeRequest,
  PetNatureUpgradeResult,
  PutSaveRequest,
  PutSaveResponse,
  RegisterRequest,
  SaveSlotSummary,
  SaveConflictResponse,
  ServerTimerKind,
  ShopBuyCostumeRequest,
  ShopBuyCostumeResult,
  ShopBuyItemRequest,
  ShopBuyItemResult,
  ShopStampDrawRequest,
  ShopStampDrawResult,
  TelemetryBatchRequest,
  TelemetryBatchResponse,
  TimerBatchClaimRequest,
  TimerBatchClaimResponse,
  TimerBatchStartRequest,
  TimerBatchStartResponse,
  TimerClaimRequest,
  TimerClaimResponse,
  TimerSpeedupRequest,
  TimerSpeedupResponse,
  TimerStartRequest,
  TimerStartResponse,
  TimersListResponse,
  TownMirrorSettingsResponse,
  TownMirrorsResponse,
  TrainerPublicCard,
} from '../../shared/protocol.ts';
import { decodeSnapshotAsync } from '../../shared/saveCodec/codec.ts';
import type { LanternCommand, LanternReply } from '../../shared/lanternRoom.ts';
import type {
  ClaimNewYearNianshouRequest,
  ClaimNewYearNianshouResult,
  NewYearNianshouStatusResponse,
} from '../../shared/newYearNianshou.ts';
import { currentSlotSelection, selectSlotForEffects, withSlotVersion } from './slotEffects.ts';
import type { SaveSlot } from '../data/types.ts';
import {
  getBoundPageAccount,
  getPageAccountEpoch,
  pageAccountHeaders,
  pageAccountHeadersFor,
} from './pageAccount.ts';
import { readClientBuildId } from '../utils/buildId.ts';

export type ApiErrorCode =
  | 'UNAUTHORIZED'
  | 'SESSION_REPLACED'
  | 'INVALID_CREDENTIALS'
  | 'USERNAME_TAKEN'
  | 'QUWAN_ID_TAKEN'
  | 'ACCOUNT_EXISTS'
  | 'VERSION_CONFLICT'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMITED'
  | 'SLOT_EMPTY'
  | 'NETWORK_ERROR'
  | string;

const DEFAULT_SESSION_REPLACED_MESSAGE =
  '你的账号刚刚在另一台设备登录，当前连接已自动断开，以保护你的冒险进度不被覆盖。';

export interface SessionReplacedContext {
  accountId: number | null;
  accountEpoch: number;
}

const sessionReplacedListeners = new Set<
  (message: string, context?: SessionReplacedContext) => void
>();

function isRequestAccountCurrent(
  requestAccountId: number | null,
  requestAccountEpoch: number,
): boolean {
  if (getPageAccountEpoch() !== requestAccountEpoch) return false;
  return getBoundPageAccount() === requestAccountId;
}

/** 当服务端判定当前会话已被新登录顶掉（401 SESSION_REPLACED 或 X-Session-Replaced: 1）时立即通知 */
export function onSessionReplaced(
  cb: (message: string, context?: SessionReplacedContext) => void,
): () => void {
  sessionReplacedListeners.add(cb);
  return () => {
    sessionReplacedListeners.delete(cb);
  };
}

function emitSessionReplaced(message: string, context?: SessionReplacedContext): void {
  const safeMsg = message.trim() || DEFAULT_SESSION_REPLACED_MESSAGE;
  for (const listener of sessionReplacedListeners) {
    try {
      listener(safeMsg, context);
    } catch {
      // Isolate individual listener errors
    }
  }
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly hasServerErrorCode: boolean;
  readonly retryAfterSec?: number;
  readonly conflict?: SaveConflictResponse;
  readonly remainingMs?: number;
  readonly voucherBalance?: number;

  constructor(options: {
    status: number;
    code: ApiErrorCode;
    message: string;
    hasServerErrorCode?: boolean;
    retryAfterSec?: number;
    conflict?: SaveConflictResponse;
    remainingMs?: number;
    voucherBalance?: number;
    accountId?: number | null;
    accountEpoch?: number;
    suppressSessionReplaced?: boolean;
  }) {
    super(options.message);
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.hasServerErrorCode =
      options.hasServerErrorCode !== undefined
        ? options.hasServerErrorCode
        : options.code !== 'HTTP_ERROR' &&
          options.code !== 'NETWORK_ERROR' &&
          options.code.trim().length > 0;
    this.retryAfterSec = options.retryAfterSec;
    this.conflict = options.conflict;
    this.remainingMs = options.remainingMs;
    this.voucherBalance = options.voucherBalance;
    if (
      options.status === 401 &&
      options.code === 'SESSION_REPLACED' &&
      !options.suppressSessionReplaced
    ) {
      const hasContext = options.accountEpoch !== undefined || options.accountId !== undefined;
      const accountEpoch = options.accountEpoch ?? getPageAccountEpoch();
      const accountId =
        options.accountId !== undefined ? options.accountId : getBoundPageAccount();
      if (!hasContext || isRequestAccountCurrent(accountId, accountEpoch)) {
        emitSessionReplaced(options.message, { accountId, accountEpoch });
      }
    }
  }
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError;
}

/**
 * 精准识别被网关/代理拦截的非业务 400（例如 iOS 夸克 HTTP/2 PATCH/PUT 被 nginx 直接返回 166B HTML 400，未进入 Node）。
 * 严格排除 401/403/409/412/413/422 以及所有带服务端业务 JSON `error` 错误码的 400。
 */
export function isGatewayNonBusiness400(err: unknown): boolean {
  return isApiError(err) && err.status === 400 && !err.hasServerErrorCode;
}

function defaultCodeForStatus(status: number): ApiErrorCode {
  switch (status) {
    case 401:
      return 'UNAUTHORIZED';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'VERSION_CONFLICT';
    case 413:
      return 'PAYLOAD_TOO_LARGE';
    case 429:
      return 'RATE_LIMITED';
    default:
      return 'HTTP_ERROR';
  }
}

function defaultMessageForStatus(status: number, retryAfterSec?: number): string {
  switch (status) {
    case 401:
      return '请先登录账号，或检查账号密码是否正确';
    case 404:
      return '没找到这个角色哦';
    case 409:
      return '你在别处更新了进度，选一个继续吧';
    case 413:
      return '进度保存遇到一点问题，请稍后再试';
    case 429:
      return retryAfterSec
        ? `操作太快啦，请 ${retryAfterSec} 秒后再试`
        : '操作太快啦，请稍后再试';
    default:
      return '网络开小差啦，请稍后再试';
  }
}

let clientBuildId: string | null | undefined;
let buildChangeNotified = false;
const buildListeners = new Set<() => void>();

/** 服务器换了前端版本（响应头 X-Build-Id 和本页不同）时通知一次 */
export function onServerBuildChanged(listener: () => void): () => void {
  buildListeners.add(listener);
  return () => {
    buildListeners.delete(listener);
  };
}

export function setClientBuildIdForTest(id: string | null): void {
  clientBuildId = id;
  buildChangeNotified = false;
}

function checkServerBuild(res: Response): void {
  const serverBuild = res.headers.get('x-build-id');
  if (clientBuildId === undefined) clientBuildId = readClientBuildId();
  if (!serverBuild || !clientBuildId || serverBuild === clientBuildId || buildChangeNotified) return;
  buildChangeNotified = true;
  for (const listener of buildListeners) listener();
}

export const SAVE_KEEPALIVE_HARD_CAP_BYTES = 48 * 1024;

const utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

export function utf8ByteLength(text: string): number {
  return utf8Encoder ? utf8Encoder.encode(text).byteLength : text.length * 3;
}

function supportsDeflateRawDecompression(): boolean {
  if (typeof globalThis.DecompressionStream !== 'function') return false;
  try {
    new globalThis.DecompressionStream('deflate-raw');
    return true;
  } catch {
    return false;
  }
}

async function requestJson<T>(
  url: string,
  init: RequestInit,
  opts?: { accountId?: number | null; accountEpoch?: number },
): Promise<T> {
  const isAuthEntry = url === '/api/auth/login' || url === '/api/auth/register';
  const requestAccountEpoch = opts?.accountEpoch ?? getPageAccountEpoch();
  const requestAccountId = isAuthEntry
    ? null
    : opts && 'accountId' in opts
      ? (opts.accountId ?? null)
      : getBoundPageAccount();
  const acctHeaders = isAuthEntry
    ? {}
    : opts && 'accountId' in opts
      ? pageAccountHeadersFor(opts.accountId)
      : pageAccountHeaders();
  let res: Response;
  try {
    res = await fetch(url, {
      credentials: 'same-origin',
      ...init,
      headers: {
        ...acctHeaders,
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: '网络开小差啦，请检查网络后再试！',
    });
  }

  checkServerBuild(res);

  let parsed: unknown = null;
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      parsed = await res.json();
    } catch {
      parsed = null;
    }
  } else {
    try {
      const text = await res.text();
      if (text.trim().startsWith('{')) {
        parsed = JSON.parse(text);
      }
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    const retryAfterHeader = res.headers.get('retry-after');
    const parsedRetry = retryAfterHeader ? Number(retryAfterHeader) : NaN;
    const retryAfterSec =
      Number.isFinite(parsedRetry) && parsedRetry > 0 ? Math.ceil(parsedRetry) : undefined;

    const obj =
      typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;

    if (
      res.status === 409 &&
      obj &&
      (obj.error === 'VERSION_CONFLICT' ||
        obj.error === 'BASE_HASH_MISMATCH' ||
        obj.error === 'IDEMPOTENCY_CONFLICT' ||
        obj.error === 'STARTER_PROTECTED')
    ) {
      const conflict = obj as unknown as SaveConflictResponse;
      const headerHash = res.headers.get('x-state-hash');
      if (headerHash && !conflict.serverHash) {
        conflict.serverHash = headerHash;
      }
      throw new ApiError({
        status: 409,
        code: obj.error,
        message:
          obj.error === 'STARTER_PROTECTED'
            ? '伴生主宠受永久保护不可放生，已为你保留云端最新存档'
            : '你在别的地方玩过这个角色啦，选一个继续吧',
        conflict,
      });
    }

    const errBody = obj as Partial<ApiErrorResponse> | null;
    const headerReplaced = res.headers.get('x-session-replaced') === '1';
    const hasServerErrorCode =
      typeof errBody?.error === 'string' && errBody.error.trim().length > 0;
    const rawCode = hasServerErrorCode
      ? errBody!.error!.trim()
      : defaultCodeForStatus(res.status);
    const code: ApiErrorCode =
      res.status === 401 && headerReplaced ? 'SESSION_REPLACED' : rawCode;
    const message =
      typeof errBody?.message === 'string' && errBody.message
        ? errBody.message
        : code === 'SESSION_REPLACED'
          ? DEFAULT_SESSION_REPLACED_MESSAGE
          : defaultMessageForStatus(res.status, retryAfterSec);

    const remainingMs =
      typeof obj?.remainingMs === 'number' && Number.isFinite(obj.remainingMs)
        ? obj.remainingMs
        : undefined;
    const voucherBalance =
      typeof obj?.voucherBalance === 'number' && Number.isFinite(obj.voucherBalance)
        ? obj.voucherBalance
        : undefined;

    throw new ApiError({
      status: res.status,
      code,
      message,
      hasServerErrorCode,
      retryAfterSec,
      remainingMs,
      voucherBalance,
      accountId: requestAccountId,
      accountEpoch: requestAccountEpoch,
      suppressSessionReplaced: isAuthEntry,
    });
  }

  if (!isAuthEntry && res.headers.get('x-session-replaced') === '1') {
    if (isRequestAccountCurrent(requestAccountId, requestAccountEpoch)) {
      const obj =
        typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : null;
      const msg =
        typeof obj?.message === 'string' && obj.message.trim()
          ? obj.message
          : DEFAULT_SESSION_REPLACED_MESSAGE;
      emitSessionReplaced(msg, {
        accountId: requestAccountId,
        accountEpoch: requestAccountEpoch,
      });
    }
  }

  const stateHashHeader = res.headers.get('x-state-hash');
  if (
    stateHashHeader &&
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    !('stateHash' in parsed)
  ) {
    return { ...(parsed as Record<string, unknown>), stateHash: stateHashHeader } as T;
  }

  return parsed as T;
}

export function fetchMe(): Promise<AuthMeResponse> {
  return requestJson<AuthMeResponse>('/api/auth/me', {
    method: 'GET',
    cache: 'no-store',
  });
}

export function registerAccount(req: RegisterRequest): Promise<AuthResponse> {
  return requestJson<AuthResponse>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export function loginAccount(req: LoginRequest): Promise<AuthResponse> {
  return requestJson<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export async function logoutAccount(): Promise<void> {
  await requestJson<{ ok: true }>('/api/auth/logout', {
    method: 'POST',
  });
}

export function fetchSaves(): Promise<GetSavesResponse> {
  return requestJson<GetSavesResponse>('/api/saves', {
    method: 'GET',
    cache: 'no-store',
  });
}

export function fetchSaveSlot(slotIndex: 0 | 1 | 2): Promise<GetSaveResponse> {
  return selectSlotForEffects(slotIndex, requestJson<GetSaveResponse>(`/api/save/${slotIndex}`, {
    method: 'GET',
    cache: 'no-store',
  }));
}

/**
 * Binary-first cloud save loader (`Accept: application/vnd.snjlw.save+bin`).
 * Automatically decodes `SNJW` v2 snapshots or falls back transparently to JSON
 * when the browser lacks `DecompressionStream('deflate-raw')` or decoding fails.
 */
export function fetchSaveSlotBinary(slotIndex: 0 | 1 | 2): Promise<GetSaveResponse> {
  const boundAccount = getBoundPageAccount();
  const requestAccountEpoch = getPageAccountEpoch();
  const fetchJsonFallback = async (): Promise<GetSaveResponse> => {
    if (!isRequestAccountCurrent(boundAccount, requestAccountEpoch)) {
      throw new ApiError({
        status: 401,
        code: 'SESSION_REPLACED',
        message: DEFAULT_SESSION_REPLACED_MESSAGE,
        accountId: boundAccount,
        accountEpoch: requestAccountEpoch,
        suppressSessionReplaced: true,
      });
    }
    return requestJson<GetSaveResponse>(
      `/api/save/${slotIndex}`,
      {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      },
      { accountId: boundAccount, accountEpoch: requestAccountEpoch },
    );
  };

  const work = (async (): Promise<GetSaveResponse> => {
    if (!supportsDeflateRawDecompression()) {
      return fetchJsonFallback();
    }

    let res: Response;
    try {
      res = await fetch(`/api/save/${slotIndex}`, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: {
          ...pageAccountHeadersFor(boundAccount),
          Accept: `${CONTENT_TYPE_SNAPSHOT_BIN}, application/json;q=0.9`,
        },
      });
    } catch {
      throw new ApiError({
        status: 0,
        code: 'NETWORK_ERROR',
        message: '网络开小差啦，请检查网络后再试！',
      });
    }

    checkServerBuild(res);
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();

    if (!res.ok) {
      let obj: Record<string, unknown> | null = null;
      try {
        const parsed = (await res.json()) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          obj = parsed as Record<string, unknown>;
        }
      } catch {
        obj = null;
      }
      const headerReplaced = res.headers.get('x-session-replaced') === '1';
      const rawCode =
        typeof obj?.error === 'string' && obj.error ? obj.error : defaultCodeForStatus(res.status);
      const code: ApiErrorCode =
        res.status === 401 && headerReplaced ? 'SESSION_REPLACED' : rawCode;
      const message =
        typeof obj?.message === 'string' && obj.message
          ? obj.message
          : code === 'SESSION_REPLACED'
            ? DEFAULT_SESSION_REPLACED_MESSAGE
            : defaultMessageForStatus(res.status);
      throw new ApiError({
        status: res.status,
        code,
        message,
        accountId: boundAccount,
        accountEpoch: requestAccountEpoch,
      });
    }

    if (res.headers.get('x-session-replaced') === '1') {
      if (isRequestAccountCurrent(boundAccount, requestAccountEpoch)) {
        emitSessionReplaced(DEFAULT_SESSION_REPLACED_MESSAGE, {
          accountId: boundAccount,
          accountEpoch: requestAccountEpoch,
        });
      }
    }

    if (contentType.includes(CONTENT_TYPE_SNAPSHOT_BIN)) {
      try {
        const ab = await res.arrayBuffer();
        const decoded = await decodeSnapshotAsync(new Uint8Array(ab));
        const versionHeader = Number(res.headers.get('x-save-version') ?? '1');
        const version =
          Number.isInteger(versionHeader) && versionHeader >= 0 ? versionHeader : 1;
        const updatedAt = res.headers.get('x-save-updated-at') || decoded.save.updatedAt;
        const stateHash = res.headers.get('x-state-hash') || decoded.stateHashHex;
        return {
          slotIndex,
          version,
          updatedAt,
          stateHash,
          save: decoded.save,
        };
      } catch {
        // Browser runtime failed to decompress/decode binary frame -> smoothly downgrade to JSON GET.
        return fetchJsonFallback();
      }
    }

    const parsed = (await res.json()) as GetSaveResponse;
    const stateHash = res.headers.get('x-state-hash') ?? parsed.stateHash;
    return stateHash ? { ...parsed, stateHash } : parsed;
  })();

  return selectSlotForEffects(slotIndex, work);
}

function copyFrameForFetch(frame: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(frame.byteLength));
  copy.set(frame);
  return copy;
}

function sendBinarySaveSnapshot(
  url: string,
  method: 'PUT' | 'POST',
  frame: Uint8Array,
  meta: { expectedVersion?: number; clientWriteId?: string; stateHash?: string } = {},
  opts?: { keepalive?: boolean; accountId?: number | null; accountEpoch?: number },
): Promise<PutSaveResponse> {
  const headers: Record<string, string> = {
    'Content-Type': CONTENT_TYPE_SNAPSHOT_BIN,
  };
  if (meta.expectedVersion !== undefined) {
    headers['X-Expected-Version'] = String(meta.expectedVersion);
  }
  if (meta.clientWriteId) {
    headers['X-Client-Write-Id'] = meta.clientWriteId;
  }
  if (meta.stateHash) {
    headers['X-State-Hash'] = meta.stateHash;
  }
  const allowKeepalive =
    Boolean(opts?.keepalive) && frame.byteLength <= SAVE_KEEPALIVE_HARD_CAP_BYTES;
  const reqOpts =
    opts && ('accountId' in opts || 'accountEpoch' in opts)
      ? {
          ...('accountId' in opts ? { accountId: opts.accountId } : {}),
          ...(opts.accountEpoch !== undefined ? { accountEpoch: opts.accountEpoch } : {}),
        }
      : undefined;
  return requestJson<PutSaveResponse>(
    url,
    {
      method,
      headers,
      body: copyFrameForFetch(frame),
      keepalive: allowKeepalive,
    },
    reqOpts,
  );
}

/** Upload full binary `SNJW` v2 snapshot via `PUT /api/save/:slot`. */
export async function putSaveSnapshot(
  slotIndex: 0 | 1 | 2,
  frame: Uint8Array,
  meta: { expectedVersion?: number; clientWriteId?: string; stateHash?: string } = {},
  opts?: { keepalive?: boolean; accountId?: number | null; accountEpoch?: number },
): Promise<PutSaveResponse> {
  return sendBinarySaveSnapshot(`/api/save/${slotIndex}`, 'PUT', frame, meta, opts);
}

/** Compatibility fallback: upload full binary `SNJW` v2 snapshot via `POST /api/save/:slot/sync`. */
export async function postSaveSnapshot(
  slotIndex: 0 | 1 | 2,
  frame: Uint8Array,
  meta: { expectedVersion?: number; clientWriteId?: string; stateHash?: string } = {},
  opts?: { keepalive?: boolean; accountId?: number | null; accountEpoch?: number },
): Promise<PutSaveResponse> {
  return sendBinarySaveSnapshot(`/api/save/${slotIndex}/sync`, 'POST', frame, meta, opts);
}

/** Upload binary `SNJD` v2 incremental delta via `PATCH /api/save/:slot`. */
export async function patchSaveDelta(
  slotIndex: 0 | 1 | 2,
  frame: Uint8Array,
  opts?: { keepalive?: boolean; accountId?: number | null; accountEpoch?: number },
): Promise<PutSaveResponse> {
  const allowKeepalive =
    Boolean(opts?.keepalive) && frame.byteLength <= SAVE_KEEPALIVE_HARD_CAP_BYTES;
  const reqOpts =
    opts && ('accountId' in opts || 'accountEpoch' in opts)
      ? {
          ...('accountId' in opts ? { accountId: opts.accountId } : {}),
          ...(opts.accountEpoch !== undefined ? { accountEpoch: opts.accountEpoch } : {}),
        }
      : undefined;
  return requestJson<PutSaveResponse>(
    `/api/save/${slotIndex}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': CONTENT_TYPE_DELTA_BIN,
      },
      body: copyFrameForFetch(frame),
      keepalive: allowKeepalive,
    },
    reqOpts,
  );
}

/** 大于这个体积的存档压缩后上传（存档 JSON 压缩比约 4~10 倍） */
const SAVE_GZIP_MIN_BYTES = 8 * 1024;

async function gzipText(text: string): Promise<ArrayBuffer | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
    return await new Response(stream).arrayBuffer();
  } catch {
    return null;
  }
}

async function sendJsonSaveSlot(
  url: string,
  method: 'PUT' | 'POST',
  req: PutSaveRequest,
  opts?: {
    keepalive?: boolean;
    maxKeepaliveBytes?: number;
    accountId?: number | null;
    accountEpoch?: number;
  },
): Promise<PutSaveResponse> {
  const fixedAccountId =
    opts && 'accountId' in opts ? opts.accountId : getBoundPageAccount();
  const startAccountEpoch = opts?.accountEpoch ?? getPageAccountEpoch();
  const json = JSON.stringify(req);
  const jsonBytes = utf8ByteLength(json);
  // Protected L1 contract (`tests/unit/perf_save_sync.test.ts`) requires omitting `maxKeepaliveBytes`
  // to preserve raw `{ keepalive: true }` passthrough; any explicit `maxKeepaliveBytes` is strictly
  // clamped to `<= SAVE_KEEPALIVE_HARD_CAP_BYTES` (48 KiB), and all production callers in `src/`
  // (enforced by `scripts/verify-wave1b.mjs`) must supply `maxKeepaliveBytes`.
  const effectiveKeepaliveCap =
    opts?.maxKeepaliveBytes !== undefined
      ? Math.min(SAVE_KEEPALIVE_HARD_CAP_BYTES, Math.max(0, opts.maxKeepaliveBytes))
      : undefined;
  const allowKeepalive =
    Boolean(opts?.keepalive) &&
    (effectiveKeepaliveCap === undefined || jsonBytes <= effectiveKeepaliveCap);
  // keepalive 请求在关页面时发出，等不了异步压缩，保持原文
  const gz = !allowKeepalive && json.length >= SAVE_GZIP_MIN_BYTES ? await gzipText(json) : null;
  if (gz) {
    if (getPageAccountEpoch() !== startAccountEpoch) {
      throw new ApiError({
        status: 401,
        code: 'SESSION_REPLACED',
        message: DEFAULT_SESSION_REPLACED_MESSAGE,
        accountId: fixedAccountId,
        accountEpoch: startAccountEpoch,
        suppressSessionReplaced: true,
      });
    }
    try {
      return await requestJson<PutSaveResponse>(
        url,
        {
          method,
          body: gz,
          headers: { 'Content-Encoding': 'gzip' },
        },
        { accountId: fixedAccountId, accountEpoch: startAccountEpoch },
      );
    } catch (err) {
      // 服务器不认压缩请求体（例如回滚到了旧后端），或 POST 兜底遇网关拒收 gzip：改发原文（先确认未切号）
      const retryUncompressed =
        (isApiError(err) && err.status === 400 && String(err.code) === 'INVALID_JSON') ||
        (method === 'POST' && isGatewayNonBusiness400(err));
      if (!retryUncompressed) throw err;
      if (getPageAccountEpoch() !== startAccountEpoch) {
        throw new ApiError({
          status: 401,
          code: 'SESSION_REPLACED',
          message: DEFAULT_SESSION_REPLACED_MESSAGE,
          accountId: fixedAccountId,
          accountEpoch: startAccountEpoch,
          suppressSessionReplaced: true,
        });
      }
    }
  }
  return requestJson<PutSaveResponse>(
    url,
    {
      method,
      body: json,
      keepalive: allowKeepalive,
    },
    { accountId: fixedAccountId, accountEpoch: startAccountEpoch },
  );
}

export async function putSaveSlot(
  slotIndex: 0 | 1 | 2,
  req: PutSaveRequest,
  opts?: {
    keepalive?: boolean;
    maxKeepaliveBytes?: number;
    accountId?: number | null;
    accountEpoch?: number;
  },
): Promise<PutSaveResponse> {
  return sendJsonSaveSlot(`/api/save/${slotIndex}`, 'PUT', req, opts);
}

/** Compatibility fallback: upload JSON save snapshot via `POST /api/save/:slot/sync`. */
export async function postSaveSlot(
  slotIndex: 0 | 1 | 2,
  req: PutSaveRequest,
  opts?: {
    keepalive?: boolean;
    maxKeepaliveBytes?: number;
    accountId?: number | null;
    accountEpoch?: number;
  },
): Promise<PutSaveResponse> {
  return sendJsonSaveSlot(`/api/save/${slotIndex}/sync`, 'POST', req, opts);
}

export interface CreateServerSaveSlotRequest {
  playerName: string;
  gender: 'M' | 'F';
  serverName: string;
  starterId: 'youyalu' | 'huoxintu' | 'boboxiong';
}

export interface CreateServerSaveSlotResponse {
  ok: true;
  slotIndex: 0 | 1 | 2;
  version: number;
  updatedAt: string;
  stateHash?: string;
  save: SaveSlot;
}

export function createServerSaveSlot(
  slotIndex: 0 | 1 | 2,
  input: CreateServerSaveSlotRequest,
): Promise<CreateServerSaveSlotResponse> {
  return selectSlotForEffects(slotIndex, requestJson<CreateServerSaveSlotResponse>(`/api/save/${slotIndex}/create`, {
    method: 'POST',
    body: JSON.stringify(input),
  }));
}

export async function deleteSaveSlot(
  slotIndex: 0 | 1 | 2,
  expected?: SaveSlotSummary,
  opts?: { accountId?: number | null; accountEpoch?: number },
): Promise<void> {
  // Never obtain a fresh tag during confirmation. It might already refer to
  // a *different* trainer in this slot, even with the same name and version.
  if (expected && (expected.slotIndex !== slotIndex || !expected.deleteTag)) {
    throw new ApiError({ status: 428, code: 'SLOT_CHECK_REQUIRED', message: '请刷新页面，再选择要删除的角色。' });
  }
  const reqOpts =
    opts && ('accountId' in opts || 'accountEpoch' in opts)
      ? {
          ...('accountId' in opts ? { accountId: opts.accountId } : {}),
          ...(opts.accountEpoch !== undefined ? { accountEpoch: opts.accountEpoch } : {}),
        }
      : undefined;
  const reply = await requestJson<{ ok: true }>(
    `/api/save/${slotIndex}`,
    {
      method: 'DELETE',
      headers: { 'If-Match': expected?.deleteTag ?? '""' },
    },
    reqOpts,
  );
  if (reply?.ok !== true) {
    throw new ApiError({ status: 0, code: 'NETWORK_ERROR', message: '请刷新页面，查看角色是否已删除。' });
  }
}

export function submitFeedbackApi(
  payload: FeedbackSubmitRequest,
): Promise<FeedbackSubmitResponse> {
  return requestJson<FeedbackSubmitResponse>('/api/feedback', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function sendTelemetryBatchApi(
  payload: TelemetryBatchRequest,
  opts?: { keepalive?: boolean },
): Promise<TelemetryBatchResponse> {
  return requestJson<TelemetryBatchResponse>('/api/telemetry', {
    method: 'POST',
    body: JSON.stringify(payload),
    keepalive: Boolean(opts?.keepalive),
  });
}

export interface ServerPlayerMail {
  id: number;
  userId?: number | null;
  quwanId?: string | null;
  kind: string;
  refFeedbackId: number | null;
  refKey?: string | null;
  sender: string;
  title: string;
  body: string;
  rewardPearls: number;
  rewardStamps: number;
  rewardVouchers: number;
  createdAt: string;
  readAt: string | null;
  claimedAt: string | null;
}

export interface FetchPlayerMailsResponse {
  ok: true;
  mails: ServerPlayerMail[];
  unreadCount: number;
}

export interface MarkServerMailReadResponse {
  ok: true;
  mail: ServerPlayerMail;
}

export interface ClaimServerMailUpdatedSlot {
  slotIndex: 0 | 1 | 2;
  version: number;
  pearls: number;
  stamps: number;
}

export interface ClaimServerMailResponse {
  ok: true;
  mail: ServerPlayerMail;
  newlyClaimed: boolean;
  granted: {
    pearls: number;
    stamps: number;
    vouchers: number;
  };
  voucherBalance: number;
  updatedSlot?: ClaimServerMailUpdatedSlot | null;
}

export function fetchPlayerMails(limit = 50): Promise<FetchPlayerMailsResponse> {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const qs = safeLimit !== 50 ? `?limit=${safeLimit}` : '';
  return requestJson<FetchPlayerMailsResponse>(`/api/mails${qs}`, {
    method: 'GET',
    cache: 'no-store',
  });
}

export function markServerMailRead(id: number): Promise<MarkServerMailReadResponse> {
  return requestJson<MarkServerMailReadResponse>(`/api/mails/${id}/read`, {
    method: 'POST',
  });
}

function requestSlotEffect<T>(slotIndex: 0 | 1 | 2 | undefined, url: string, init: RequestInit): Promise<T> {
  return withSlotVersion(slotIndex, (headers) => requestJson<T>(url, { ...init, headers }));
}

export function requestLanternRoom(
  slotIndex: 0 | 1 | 2,
  command: LanternCommand,
  signal?: AbortSignal,
): Promise<LanternReply> {
  return requestSlotEffect(slotIndex, '/api/lantern/room', {
    method: 'POST',
    body: JSON.stringify({ ...command, slotIndex }),
    signal,
  });
}

// A verification read is not a character selection: do not rebind the
// selected slot to a newer generation after a lost response.
export function readSlotForCredit(slotIndex: 0 | 1 | 2): Promise<GetSaveResponse> {
  return requestSlotEffect<GetSaveResponse>(slotIndex, `/api/save/${slotIndex}`, {
    method: 'GET',
    cache: 'no-store',
  });
}

export function claimServerMail(
  id: number,
  slotIndex?: 0 | 1 | 2,
): Promise<ClaimServerMailResponse> {
  return requestSlotEffect<ClaimServerMailResponse>(slotIndex, `/api/mails/${id}/claim`, {
    method: 'POST',
    body: JSON.stringify(slotIndex !== undefined ? { slotIndex } : {}),
  });
}

export interface DeliverMilestoneMailResponse {
  ok: true;
  mail: ServerPlayerMail;
  newlyCreated: boolean;
}

export function deliverMilestoneMail(
  refKey: MilestoneMailRefKey,
  opts?: { title?: string; body?: string },
): Promise<DeliverMilestoneMailResponse> {
  return requestJson<DeliverMilestoneMailResponse>('/api/mails/milestone', {
    method: 'POST',
    body: JSON.stringify({
      refKey,
      ...(opts?.title !== undefined ? { title: opts.title } : {}),
      ...(opts?.body !== undefined ? { body: opts.body } : {}),
    }),
  });
}

export function fetchServerTimers(
  slotIndex: 0 | 1 | 2,
  kind?: ServerTimerKind,
): Promise<TimersListResponse> {
  const qs = new URLSearchParams({ slotIndex: String(slotIndex) });
  if (kind) {
    qs.set('kind', kind);
  }
  return requestSlotEffect<TimersListResponse>(slotIndex, `/api/timers?${qs.toString()}`, {
    method: 'GET',
    cache: 'no-store',
  });
}

export function startServerTimer(req: TimerStartRequest): Promise<TimerStartResponse> {
  return requestSlotEffect<TimerStartResponse>(req.slotIndex, '/api/timers/start', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export function batchStartServerTimers(
  req: TimerBatchStartRequest,
): Promise<TimerBatchStartResponse> {
  return requestSlotEffect<TimerBatchStartResponse>(req.slotIndex, '/api/timers/batch-start', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export function claimServerTimer(req: TimerClaimRequest): Promise<TimerClaimResponse> {
  return requestSlotEffect<TimerClaimResponse>(req.slotIndex, '/api/timers/claim', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export function batchClaimServerTimers(
  req: TimerBatchClaimRequest,
): Promise<TimerBatchClaimResponse> {
  return requestSlotEffect<TimerBatchClaimResponse>(req.slotIndex, '/api/timers/batch-claim', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export function speedupServerTimer(req: TimerSpeedupRequest): Promise<TimerSpeedupResponse> {
  return requestSlotEffect<TimerSpeedupResponse>(req.slotIndex, '/api/timers/speedup', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export function cancelServerTimer(req: TimerClaimRequest): Promise<{ ok: true }> {
  return requestSlotEffect<{ ok: true }>(req.slotIndex, '/api/timers/cancel', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

// ==================== v0.4.5 Phase 3A: Social, Friends, Visits, Channels & Leaderboards ====================

export function fetchChannelStats(): Promise<ChannelStatsResponse> {
  return requestJson<ChannelStatsResponse>('/api/channels/stats', {
    method: 'GET',
    cache: 'no-store',
  });
}

export function fetchTrainerCard(quwanId: string): Promise<{ ok: true; card: TrainerPublicCard }> {
  return requestJson<{ ok: true; card: TrainerPublicCard }>(
    `/api/trainer/${encodeURIComponent(quwanId)}`,
    {
      method: 'GET',
      cache: 'no-store',
    },
  );
}

export function fetchTownMirrors(mapId: string): Promise<TownMirrorsResponse> {
  return requestJson<TownMirrorsResponse>(
    `/api/world/mirrors?mapId=${encodeURIComponent(mapId)}`,
    {
      method: 'GET',
      cache: 'no-store',
    },
  );
}

export function fetchTownMirrorSetting(): Promise<TownMirrorSettingsResponse> {
  return requestJson<TownMirrorSettingsResponse>('/api/settings/town-mirror', {
    method: 'GET',
    cache: 'no-store',
  });
}

export function updateTownMirrorSetting(
  allowTownMirror: boolean,
): Promise<TownMirrorSettingsResponse> {
  return requestJson<TownMirrorSettingsResponse>('/api/settings/town-mirror', {
    method: 'POST',
    body: JSON.stringify({ allowTownMirror }),
  });
}

export function fetchFriends(): Promise<FriendsListResponse> {
  return requestJson<FriendsListResponse>('/api/friends', {
    method: 'GET',
    cache: 'no-store',
  });
}

export function sendFriendRequestApi(
  quwanId: string,
): Promise<{ ok: true; status: 'pending' | 'accepted' }> {
  return requestJson<{ ok: true; status: 'pending' | 'accepted' }>('/api/friends/request', {
    method: 'POST',
    body: JSON.stringify({ quwanId }),
  });
}

export function respondFriendRequestApi(
  quwanId: string,
  accept: boolean,
): Promise<{ ok: true; status: 'accepted' | 'declined' }> {
  return requestJson<{ ok: true; status: 'accepted' | 'declined' }>('/api/friends/respond', {
    method: 'POST',
    body: JSON.stringify({ quwanId, accept }),
  });
}

export function removeFriendApi(quwanId: string): Promise<{ ok: true }> {
  return requestJson<{ ok: true }>(`/api/friends/${encodeURIComponent(quwanId)}`, {
    method: 'DELETE',
  });
}

export function sendDuelInviteApi(
  quwanId: string,
  roomCode: string,
): Promise<{ ok: true; delivered: boolean }> {
  return requestJson<{ ok: true; delivered: boolean }>('/api/friends/duel-invite', {
    method: 'POST',
    body: JSON.stringify({ quwanId, roomCode }),
  });
}

export function fetchFriendVisit(quwanId: string): Promise<{ ok: true; visit: FriendVisitSnapshot }> {
  return requestJson<{ ok: true; visit: FriendVisitSnapshot }>(
    `/api/visit/${encodeURIComponent(quwanId)}`,
    {
      method: 'GET',
      cache: 'no-store',
    },
  );
}

export function blessFriendHomeApi(
  quwanId: string,
  action: 'water_farm' | 'like_home',
  slotIndex?: 0 | 1 | 2,
): Promise<BlessFriendHomeResponse> {
  return requestSlotEffect<BlessFriendHomeResponse>(
    slotIndex,
    `/api/visit/${encodeURIComponent(quwanId)}/bless`,
    {
      method: 'POST',
      body: JSON.stringify({
        action,
        ...(slotIndex !== undefined ? { slotIndex } : {}),
      }),
    },
  );
}

export function fetchGlobalLeaderboards(
  kind: LeaderboardKind,
  limit?: number,
): Promise<GlobalLeaderboardResponse> {
  const qs = new URLSearchParams({ kind });
  if (limit !== undefined && Number.isFinite(limit)) {
    qs.set('limit', String(Math.max(1, Math.min(50, Math.floor(limit)))));
  }
  return requestJson<GlobalLeaderboardResponse>(`/api/leaderboards?${qs.toString()}`, {
    method: 'GET',
    cache: 'no-store',
  });
}

// ==================== v0.4.6 Phase 3B: Authoritative Economy, Gacha & Pet Actions ====================

function postAuthoritativeAction<TReq, TResult>(
  path: string,
  req: TReq,
  signal?: AbortSignal,
): Promise<AuthoritativeActionResponse<TResult>> {
  return requestJson<AuthoritativeActionResponse<TResult>>(path, {
    method: 'POST',
    body: JSON.stringify(req),
    ...(signal && { signal }),
  });
}

// The festival keeps its exits locked until a write settles. Put the same
// bound on these requests as on the room connection, including body reads.
async function postFestivalAction<TResult>(
  path: string,
  request: unknown,
): Promise<AuthoritativeActionResponse<TResult>> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 10_000);
  try {
    return await postAuthoritativeAction<unknown, TResult>(path, request, controller.signal);
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export function setFestivalPhoto(
  slot: { slotIndex: 0 | 1 | 2; expectedVersion?: number },
  choice: import('../../shared/festival.ts').PhotoChoice,
): Promise<AuthoritativeActionResponse<{ hung: boolean }>> {
  return postFestivalAction('/api/actions/festival/photo', { ...slot, ...choice });
}

export function finishFestivalPlay(
  slot: { slotIndex: 0 | 1 | 2; expectedVersion?: number },
  play: import('../../shared/festival.ts').FestivalPlay,
): Promise<AuthoritativeActionResponse<import('../../shared/festival.ts').FestivalResult>> {
  return postFestivalAction('/api/actions/festival/play', { ...slot, play });
}

export function actionShopBuyItem(
  req: ShopBuyItemRequest,
): Promise<AuthoritativeActionResponse<ShopBuyItemResult>> {
  return postAuthoritativeAction('/api/actions/shop/buy-item', req);
}

export function actionShopBuyCostume(
  req: ShopBuyCostumeRequest,
): Promise<AuthoritativeActionResponse<ShopBuyCostumeResult>> {
  return postAuthoritativeAction('/api/actions/shop/buy-costume', req);
}

export function actionShopStampDraw(
  req: ShopStampDrawRequest,
): Promise<AuthoritativeActionResponse<ShopStampDrawResult>> {
  return postAuthoritativeAction('/api/actions/shop/stamp-draw', req);
}

export function actionGachaSummonRoll(
  req: GachaSummonRollRequest,
): Promise<AuthoritativeActionResponse<GachaSummonRollResult>> {
  return postAuthoritativeAction('/api/actions/gacha/summon-roll', req);
}

export function actionGachaSummonCatch(
  req: GachaSummonCatchRequest,
): Promise<AuthoritativeActionResponse<GachaSummonCatchResult>> {
  return postAuthoritativeAction('/api/actions/gacha/summon-catch', req);
}

export function actionGachaHuntDraw(
  req: GachaHuntDrawRequest,
): Promise<AuthoritativeActionResponse<GachaHuntDrawResult>> {
  return postAuthoritativeAction('/api/actions/gacha/hunt-draw', req);
}

export function actionGachaEggShop(
  req: GachaEggShopRequest,
): Promise<AuthoritativeActionResponse<GachaEggShopResult>> {
  return postAuthoritativeAction('/api/actions/gacha/egg-shop', req);
}

export function actionGachaDragonOrb(
  req: GachaDragonOrbRequest,
): Promise<AuthoritativeActionResponse<GachaDragonOrbResult>> {
  return postAuthoritativeAction('/api/actions/gacha/dragon-orb', req);
}

export function actionGachaConstellationDraw(
  req: GachaConstellationDrawRequest,
): Promise<AuthoritativeActionResponse<GachaConstellationDrawResult>> {
  return postAuthoritativeAction('/api/actions/gacha/constellation-draw', req);
}

export function actionGachaFlipCard(
  req: GachaFlipCardRequest,
): Promise<AuthoritativeActionResponse<GachaFlipCardResult>> {
  return postAuthoritativeAction('/api/actions/gacha/flip-card', req);
}

export function actionPetIvWash(
  req: PetIvWashRequest,
): Promise<AuthoritativeActionResponse<PetIvWashResult>> {
  return postAuthoritativeAction('/api/actions/pet/iv-wash', req);
}

export function actionPetNatureRoll(
  req: PetNatureRollRequest,
): Promise<AuthoritativeActionResponse<PetNatureRollResult>> {
  return postAuthoritativeAction('/api/actions/pet/nature-roll', req);
}

export function actionPetNatureUpgrade(
  req: PetNatureUpgradeRequest,
): Promise<AuthoritativeActionResponse<PetNatureUpgradeResult>> {
  return postAuthoritativeAction('/api/actions/pet/nature-upgrade', req);
}

export function actionPetEvAllocate(
  req: PetEvAllocateRequest,
): Promise<AuthoritativeActionResponse<PetEvAllocateResult>> {
  return postAuthoritativeAction('/api/actions/pet/ev-allocate', req);
}

import type { TourCommand, TourResult } from './islandTour.ts';
export function actionTour(
  req: TourCommand & {slotIndex: 0 | 1 | 2; expectedVersion?: number},
): Promise<AuthoritativeActionResponse<TourResult>> {
  return postAuthoritativeAction('/api/actions/island',req);
}

export function actionPetMegaEvolve(
  req: PetMegaEvolveRequest,
): Promise<AuthoritativeActionResponse<PetMegaEvolveResult>> {
  return postAuthoritativeAction('/api/actions/pet/mega-evolve', req);
}

/** 2027 元旦限定年兽活动状态查询（只读，资格窗内自动幂等锁定账号资格） */
export function fetchNewYearNianshouStatus(): Promise<NewYearNianshouStatusResponse> {
  return requestJson<NewYearNianshouStatusResponse>('/api/events/newyear-nianshou', {
    method: 'GET',
    cache: 'no-store',
  });
}

/** 2027 元旦限定年兽权威领取（自动附带 X-Slot-Version 槽位版本防已删角色串领） */
export function actionEventClaimNianshou(
  req: ClaimNewYearNianshouRequest,
): Promise<AuthoritativeActionResponse<ClaimNewYearNianshouResult>> {
  const activeSel = currentSlotSelection();
  if (activeSel && activeSel.slotIndex === req.slotIndex) {
    return withSlotVersion(req.slotIndex, (slotHeaders) =>
      requestJson<AuthoritativeActionResponse<ClaimNewYearNianshouResult>>(
        '/api/actions/event/claim-nianshou',
        {
          method: 'POST',
          headers: slotHeaders,
          body: JSON.stringify(req),
        },
      ),
    );
  }
  return postAuthoritativeAction('/api/actions/event/claim-nianshou', req);
}

/**
 * Shared frontend bridge that flushes any unsaved local state, sends an
 * authoritative `/api/actions/*` request with current `slotIndex`/`expectedVersion`,
 * adopts the returned authoritative server `save`/`version`/`quotaState`, and
 * handles `409 VERSION_CONFLICT` or business errors uniformly.
 */
export interface AuthoritativeActionBridge {
  enabled: boolean;
  run: <TResult>(
    exec: (ctx: {
      slotIndex: 0 | 1 | 2;
      expectedVersion?: number;
    }) => Promise<AuthoritativeActionResponse<TResult>>,
  ) => Promise<AuthoritativeActionResponse<TResult> | null>;
}
