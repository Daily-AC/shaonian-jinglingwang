import type {
  ApiErrorResponse,
  QuotaBatchVoucherRequest,
  QuotaBatchVoucherResponse,
  QuotaConsumeRequest,
  QuotaConsumeResponse,
  QuotaStateResponse,
  S0CatchupClaimResponse,
  S0CatchupMailPayload,
} from '../../../shared/protocol.ts';
import { pageAccountHeaders } from '../../engine/pageAccount.ts';
import { ApiError } from '../../engine/api.ts';

async function requestQuotaJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      credentials: 'same-origin',
      ...init,
      headers: {
        ...pageAccountHeaders(),
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: '网络开小差啦，请稍后再试！',
    });
  }

  let parsed: unknown = null;
  try {
    const text = await res.text();
    if (text.trim().startsWith('{')) {
      parsed = JSON.parse(text);
    }
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    const errBody = (parsed && typeof parsed === 'object' ? parsed : null) as
      | Partial<ApiErrorResponse>
      | null;
    const code =
      typeof errBody?.error === 'string' && errBody.error.length > 0
        ? errBody.error
        : res.status === 401
          ? 'UNAUTHORIZED'
          : 'HTTP_ERROR';
    const message =
      typeof errBody?.message === 'string' && errBody.message.length > 0
        ? errBody.message
        : res.status === 401
          ? '请先登录账号后再查看活动次数哦'
          : '暂时无法连接趣玩岛，请稍后再试';
    throw new ApiError({ status: res.status, code, message });
  }

  return parsed as T;
}

export function fetchQuotaState(): Promise<QuotaStateResponse> {
  return requestQuotaJson<QuotaStateResponse>('/api/quota/state', { method: 'GET' });
}

export function consumeQuotaApi(req: QuotaConsumeRequest): Promise<QuotaConsumeResponse> {
  return requestQuotaJson<QuotaConsumeResponse>('/api/quota/consume', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export function consumeVoucherBatchApi(
  req: QuotaBatchVoucherRequest,
): Promise<QuotaBatchVoucherResponse> {
  return requestQuotaJson<QuotaBatchVoucherResponse>('/api/quota/voucher/batch', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export function fetchS0CatchupMail(): Promise<S0CatchupMailPayload> {
  return requestQuotaJson<S0CatchupMailPayload>('/api/quota/catchup-mail', { method: 'GET' });
}

export function claimS0CatchupMailApi(): Promise<S0CatchupClaimResponse> {
  return requestQuotaJson<S0CatchupClaimResponse>('/api/quota/catchup-mail/claim', {
    method: 'POST',
    body: '{}',
  });
}
