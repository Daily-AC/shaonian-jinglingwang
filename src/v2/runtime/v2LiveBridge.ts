/**
 * Clean-Room V2 Live Cloud & Server-Authoritative Bridge Types (`v2LiveBridge.ts`).
 *
 * Strictly imports ONLY from `shared/protocol.ts` and `src/engine/api.ts` so every
 * V2 screen stays 100% ESLint clean-room while optionally running against live
 * server-authoritative actions (`/api/actions/*`), daily quotas, and server timers
 * when mounted inside the production client.
 */

import type {
  QuotaActivityKey,
  QuotaBatchCount,
  QuotaBatchVoucherResponse,
  QuotaConsumeResponse,
  QuotaStateResponse,
} from '../../../shared/protocol.ts';
import type { AuthoritativeActionBridge } from '../../engine/api.ts';

export type V2QuotaLoadStatus = 'idle' | 'guest' | 'loading' | 'ready' | 'offline';

export interface V2QuotaController {
  status: V2QuotaLoadStatus;
  state: QuotaStateResponse | null;
  displayDate: string;
  displayResetInMs: number;
  busyActivity: QuotaActivityKey | null;
  consume: (
    key: QuotaActivityKey,
    count?: QuotaBatchCount,
    useVoucher?: boolean,
  ) => Promise<QuotaConsumeResponse | null>;
  useVoucherBatch: (
    key: QuotaActivityKey,
    count: QuotaBatchCount,
  ) => Promise<QuotaBatchVoucherResponse | null>;
  refresh?: () => Promise<void>;
}

export interface V2LiveAuthorityProps {
  /** Authoritative `/api/actions/*` bridge when authenticated on live server. */
  authoritativeAction?: AuthoritativeActionBridge;
  /** Daily quota controller when authenticated on live server. */
  quota?: V2QuotaController;
  /** Whether the user is logged into a live cloud account. */
  isAuthenticated?: boolean;
}

export function isV2QuotaBlocking(quota?: V2QuotaController): boolean {
  return Boolean(
    quota &&
      (quota.status === 'loading' || quota.status === 'offline' || quota.status === 'idle'),
  );
}

export function getV2QuotaBlockingMessage(quota?: V2QuotaController): string {
  if (quota?.status === 'loading' || quota?.status === 'idle') {
    return '正在读取趣丸岛今日次数，请稍候…';
  }
  return '当前网络有点波动，请稍后重试或刷新今日次数！';
}

export function getV2QuotaActivity(
  quota: V2QuotaController | undefined,
  key: QuotaActivityKey,
) {
  return quota?.status === 'ready' ? (quota.state?.activities[key] ?? null) : null;
}

export function isV2QuotaUnready(
  quota: V2QuotaController | undefined,
  key: QuotaActivityKey,
): boolean {
  if (!quota || quota.status === 'guest') return false;
  if (isV2QuotaBlocking(quota)) return true;
  return !quota.state?.activities[key];
}

export function isV2QuotaExhausted(
  quota: V2QuotaController | undefined,
  key: QuotaActivityKey,
): boolean {
  const act = getV2QuotaActivity(quota, key);
  if (!act || act.mode === 'unlimited' || act.remaining === null) return false;
  return act.remaining <= 0;
}
