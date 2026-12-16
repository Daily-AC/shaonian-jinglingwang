import type http from 'node:http';
import zlib from 'node:zlib';
import type {
  AdminQuotaConfigResponse,
  AdminQuotaConfigUpdateResponse,
  QuotaBatchCount,
} from '../../shared/protocol.ts';
import { isAuthorizedQuotaAdmin } from './auth.ts';
import {
  isQuotaActivityKey,
  isQuotaBatchCount,
  validateAdminQuotaUpdateBody,
} from './defaults.ts';
import { QuotaError, type QuotaStore } from './store.ts';

const DEFAULT_MAX_BODY_BYTES = 16 * 1024;

export type QuotaJsonSender = (
  res: http.ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders?: Record<string, string>,
) => void;

export interface QuotaRouteDeps {
  store: QuotaStore;
  /** Returns authenticated user's numeric ID, or `null` if unauthenticated (triggers `401`). */
  getAuthUserId: (req: http.IncomingMessage) => number | null;
  /** Optional post-body session re-verifier (writes 401 and returns false if session changed/revoked mid-upload). */
  recheckAuth?: (req: http.IncomingMessage, res: http.ServerResponse, initialUserId: number) => boolean;
  /** Optional in-transaction session guard called inside SQLite `BEGIN IMMEDIATE` before any write. */
  assertSessionInTx?: (req: http.IncomingMessage, userId: number) => void;
  /**
   * Admin authorization predicate for `/api/admin/config/quotas`.
   * Defaults to fail-closed `isAuthorizedQuotaAdmin` (SHA-256 + `timingSafeEqual` on `SNJLW_ADMIN_TOKEN`).
   */
  isAdmin?: (req: http.IncomingMessage) => boolean;
  /** Clock override returning UTC epoch ms (defaults to `Date.now`). */
  now?: () => number;
  /** Max allowed JSON request body size in bytes (defaults to 16 KB). */
  maxBodyBytes?: number;
  /** Optional custom JSON response helper (defaults to built-in `no-store` UTF-8 JSON writer). */
  sendJson?: QuotaJsonSender;
}

class QuotaPayloadTooLargeError extends Error {
  constructor() {
    super('PAYLOAD_TOO_LARGE');
  }
}

class QuotaInvalidJsonError extends Error {
  constructor() {
    super('INVALID_JSON');
  }
}

function defaultSendJson(
  res: http.ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.byteLength,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

async function readJsonObjectBody(
  req: http.IncomingMessage,
  maxBytes: number,
  options: { allowEmpty: boolean },
): Promise<Record<string, unknown>> {
  const contentLengthHeader = req.headers['content-length'];
  if (typeof contentLengthHeader === 'string') {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      req.resume();
      throw new QuotaPayloadTooLargeError();
    }
  }

  const contentEncoding = String(req.headers['content-encoding'] ?? 'identity')
    .trim()
    .toLowerCase();
  if (contentEncoding !== 'identity' && contentEncoding !== 'gzip') {
    req.resume();
    throw new QuotaInvalidJsonError();
  }

  return await new Promise<Record<string, unknown>>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onError);
      reject(err);
    };

    const onData = (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      total += buf.byteLength;
      if (total > maxBytes) {
        req.pause();
        fail(new QuotaPayloadTooLargeError());
        return;
      }
      chunks.push(buf);
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      let raw = Buffer.concat(chunks);
      if (contentEncoding === 'gzip') {
        try {
          raw = zlib.gunzipSync(raw, { maxOutputLength: maxBytes });
        } catch (err) {
          const isTooLarge =
            err instanceof RangeError ||
            (err as NodeJS.ErrnoException | null)?.code === 'ERR_BUFFER_TOO_LARGE';
          reject(isTooLarge ? new QuotaPayloadTooLargeError() : new QuotaInvalidJsonError());
          return;
        }
      }

      const text = raw.toString('utf8').trim();
      if (!text) {
        if (options.allowEmpty) {
          resolve({});
        } else {
          reject(new QuotaInvalidJsonError());
        }
        return;
      }

      try {
        const parsed = JSON.parse(text) as unknown;
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          reject(new QuotaInvalidJsonError());
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new QuotaInvalidJsonError());
      }
    };

    const onError = (err: Error) => {
      fail(err);
    };

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}

function sendQuotaError(sendJson: QuotaJsonSender, res: http.ServerResponse, err: unknown): void {
  if (err instanceof QuotaPayloadTooLargeError) {
    sendJson(res, 413, { error: 'PAYLOAD_TOO_LARGE', message: '请求体大小超出限制' });
    return;
  }
  if (err instanceof QuotaInvalidJsonError) {
    sendJson(res, 400, { error: 'INVALID_JSON', message: '请求内容格式无效' });
    return;
  }
  if (err instanceof QuotaError) {
    sendJson(res, err.status, { error: err.code, message: err.message });
    return;
  }
  if (err instanceof Error && err.name === 'SessionAuthError') {
    const code = (err as { code?: string }).code === 'SESSION_REPLACED' ? 'SESSION_REPLACED' : 'UNAUTHORIZED';
    sendJson(res, 401, {
      error: code,
      message:
        code === 'SESSION_REPLACED'
          ? '你的账号已在另一处登录，当前连接已断开'
          : '请先登录账号',
    });
    return;
  }
  sendJson(res, 500, { error: 'INTERNAL_ERROR', message: '服务暂时开小差了，请稍后再试' });
}

export type QuotaRouteHandler = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
) => Promise<boolean>;

/**
 * Creates a clean HTTP route dispatcher handling all Lane B quota endpoints:
 * - `GET  /api/quota/state`
 * - `POST /api/quota/consume`
 * - `POST /api/quota/voucher/batch`
 * - `GET  /api/quota/catchup-mail`
 * - `POST /api/quota/catchup-mail/claim`
 * - `GET  /api/admin/config/quotas` (fail-closed 403)
 * - `PUT  /api/admin/config/quotas` (fail-closed 403 + strict 400 schema validation)
 *
 * Returns `true` if `pathname` matched a quota route (response sent), or `false` otherwise.
 */
export function createQuotaRouteHandler(deps: QuotaRouteDeps): QuotaRouteHandler {
  const { store, getAuthUserId } = deps;
  const isAdmin = deps.isAdmin ?? ((req: http.IncomingMessage) => isAuthorizedQuotaAdmin(req));
  const now = deps.now ?? Date.now;
  const maxBodyBytes = deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const sendJson = deps.sendJson ?? defaultSendJson;

  return async (req, res, pathname): Promise<boolean> => {
    const method = (req.method ?? 'GET').toUpperCase();

    if (pathname === '/api/quota/state') {
      if (method !== 'GET') {
        sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', message: '不支持的请求方式' }, { Allow: 'GET' });
        return true;
      }
      const userId = getAuthUserId(req);
      if (userId === null) {
        sendJson(res, 401, { error: 'UNAUTHORIZED', message: '请先登录账号' });
        return true;
      }
      try {
        sendJson(res, 200, store.getQuotaState(userId, now()));
      } catch (err) {
        sendQuotaError(sendJson, res, err);
      }
      return true;
    }

    if (pathname === '/api/quota/consume') {
      if (method !== 'POST') {
        sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', message: '不支持的请求方式' }, { Allow: 'POST' });
        return true;
      }
      const userId = getAuthUserId(req);
      if (userId === null) {
        sendJson(res, 401, { error: 'UNAUTHORIZED', message: '请先登录账号' });
        return true;
      }
      try {
        const body = await readJsonObjectBody(req, maxBodyBytes, { allowEmpty: false });
        if (deps.recheckAuth) {
          if (!deps.recheckAuth(req, res, userId)) return true;
        } else if (getAuthUserId(req) !== userId) {
          sendJson(res, 401, { error: 'UNAUTHORIZED', message: '请先登录账号' });
          return true;
        }
        if (!isQuotaActivityKey(body.activityKey)) {
          sendJson(res, 400, { error: 'INVALID_ACTIVITY', message: '请指定有效的活动类型' });
          return true;
        }
        let count: QuotaBatchCount = 1;
        if (body.count !== undefined) {
          if (!isQuotaBatchCount(body.count)) {
            sendJson(res, 400, { error: 'INVALID_COUNT', message: '单次消耗仅支持 1、10 或 50 次' });
            return true;
          }
          count = body.count;
        }
        if (body.useVoucher !== undefined && typeof body.useVoucher !== 'boolean') {
          sendJson(res, 400, { error: 'INVALID_REQUEST', message: 'useVoucher 必须为布尔值' });
          return true;
        }
        const useVoucher = body.useVoucher === true;
        const assertSessionActive = deps.assertSessionInTx
          ? () => deps.assertSessionInTx!(req, userId)
          : undefined;
        const result = store.consumeQuota(userId, body.activityKey, count, now(), useVoucher, {
          assertSessionActive,
        });
        sendJson(res, 200, result);
      } catch (err) {
        sendQuotaError(sendJson, res, err);
      }
      return true;
    }

    if (pathname === '/api/quota/voucher/batch') {
      if (method !== 'POST') {
        sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', message: '不支持的请求方式' }, { Allow: 'POST' });
        return true;
      }
      const userId = getAuthUserId(req);
      if (userId === null) {
        sendJson(res, 401, { error: 'UNAUTHORIZED', message: '请先登录账号' });
        return true;
      }
      try {
        const body = await readJsonObjectBody(req, maxBodyBytes, { allowEmpty: false });
        if (deps.recheckAuth) {
          if (!deps.recheckAuth(req, res, userId)) return true;
        } else if (getAuthUserId(req) !== userId) {
          sendJson(res, 401, { error: 'UNAUTHORIZED', message: '请先登录账号' });
          return true;
        }
        if (!isQuotaActivityKey(body.activityKey)) {
          sendJson(res, 400, { error: 'INVALID_ACTIVITY', message: '请指定有效的活动类型' });
          return true;
        }
        if (!isQuotaBatchCount(body.count)) {
          sendJson(res, 400, { error: 'INVALID_COUNT', message: '批量使用重置券仅支持 1、10 或 50 次' });
          return true;
        }
        const assertSessionActive = deps.assertSessionInTx
          ? () => deps.assertSessionInTx!(req, userId)
          : undefined;
        const result = store.consumeVoucherBatch(userId, body.activityKey, body.count, now(), {
          assertSessionActive,
        });
        sendJson(res, 200, result);
      } catch (err) {
        sendQuotaError(sendJson, res, err);
      }
      return true;
    }

    if (pathname === '/api/quota/catchup-mail') {
      if (method !== 'GET') {
        sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', message: '不支持的请求方式' }, { Allow: 'GET' });
        return true;
      }
      const userId = getAuthUserId(req);
      if (userId === null) {
        sendJson(res, 401, { error: 'UNAUTHORIZED', message: '请先登录账号' });
        return true;
      }
      try {
        sendJson(res, 200, store.getCatchupMail(userId));
      } catch (err) {
        sendQuotaError(sendJson, res, err);
      }
      return true;
    }

    if (pathname === '/api/quota/catchup-mail/claim') {
      if (method !== 'POST') {
        sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', message: '不支持的请求方式' }, { Allow: 'POST' });
        return true;
      }
      const userId = getAuthUserId(req);
      if (userId === null) {
        sendJson(res, 401, { error: 'UNAUTHORIZED', message: '请先登录账号' });
        return true;
      }
      try {
        // Allow empty body so simple POST requests work seamlessly.
        await readJsonObjectBody(req, maxBodyBytes, { allowEmpty: true });
        if (deps.recheckAuth) {
          if (!deps.recheckAuth(req, res, userId)) return true;
        } else if (getAuthUserId(req) !== userId) {
          sendJson(res, 401, { error: 'UNAUTHORIZED', message: '请先登录账号' });
          return true;
        }
        const assertSessionActive = deps.assertSessionInTx
          ? () => deps.assertSessionInTx!(req, userId)
          : undefined;
        sendJson(res, 200, store.claimCatchupMail(userId, now(), { assertSessionActive }));
      } catch (err) {
        sendQuotaError(sendJson, res, err);
      }
      return true;
    }

    if (pathname === '/api/admin/config/quotas') {
      if (!isAdmin(req)) {
        sendJson(res, 403, { error: 'forbidden' });
        return true;
      }

      if (method === 'GET') {
        try {
          const { quotas, updatedAt } = store.getQuotaConfig(now());
          const payload: AdminQuotaConfigResponse = {
            ok: true,
            quotas,
            updatedAt,
          };
          sendJson(res, 200, payload);
        } catch (err) {
          sendQuotaError(sendJson, res, err);
        }
        return true;
      }

      if (method === 'PUT') {
        try {
          const body = await readJsonObjectBody(req, maxBodyBytes, { allowEmpty: false });
          const checked = validateAdminQuotaUpdateBody(body);
          if (!checked.ok) {
            sendJson(res, 400, { error: checked.error, message: checked.message });
            return true;
          }
          const { quotas, updatedAt } = store.updateQuotaConfig(checked.patch, now());
          const payload: AdminQuotaConfigUpdateResponse = {
            ok: true,
            quotas,
            updatedAt,
          };
          sendJson(res, 200, payload);
        } catch (err) {
          sendQuotaError(sendJson, res, err);
        }
        return true;
      }

      sendJson(
        res,
        405,
        { error: 'METHOD_NOT_ALLOWED', message: '不支持的请求方式' },
        { Allow: 'GET, PUT' },
      );
      return true;
    }

    return false;
  };
}
