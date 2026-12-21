import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  QuotaActivityKey,
  QuotaBatchCount,
  QuotaBatchVoucherResponse,
  QuotaConsumeResponse,
  QuotaStateResponse,
  S0CatchupClaimResponse,
  S0CatchupMailPayload,
} from '../../../shared/protocol.ts';
import { isApiError } from '../../engine/api.ts';
import { pageAccountHeaders } from '../../engine/pageAccount.ts';
import {
  claimS0CatchupMailApi,
  consumeQuotaApi,
  consumeVoucherBatchApi,
  fetchQuotaState,
  fetchS0CatchupMail,
} from './api.ts';
import { computeApproxIslandClock, setAuthoritativeIslandClock } from './quotaMeta.ts';

type QuotaStateResponseWithClock = QuotaStateResponse & { isWeekend?: boolean };
type QuotaConsumeResponseWithClock = QuotaConsumeResponse & {
  serverTime?: number;
  isWeekend?: boolean;
};

export type QuotaLoadStatus = 'idle' | 'loading' | 'ready' | 'guest' | 'offline';

export interface QuotaHitPayload {
  activityKey: QuotaActivityKey;
  reason: 'quota_exceeded' | 'insufficient_vouchers' | 'voucher_disabled';
  requestedCount: QuotaBatchCount;
  remaining: number | null;
  voucherBalance: number;
}

export interface UseQuotaStateOptions {
  /** Set `false` while logged out so unauthenticated screens stay quiet. Defaults to `true`. */
  enabled?: boolean;
  /** Also hydrate `GET /api/quota/catchup-mail` on mount/refresh. Defaults to `true`. */
  loadCatchupMail?: boolean;
  /** Telemetry hook invoked whenever a player hits a quota cap or lacks vouchers. */
  onQuotaHit?: (payload: QuotaHitPayload) => void;
  /** Invoked when the authoritative island date advances across midnight. */
  onRollover?: (prevDate: string, nextDate: string) => void;
}

export interface UseQuotaStateResult {
  status: QuotaLoadStatus;
  /** Authoritative quota snapshot from `GET /api/quota/state`, or `null` in guest/offline fallback. */
  state: QuotaStateResponse | null;
  /** Read-only display date (`YYYY-MM-DD`); prefers server date and falls back gracefully. */
  displayDate: string;
  /** Read-only ticking countdown in ms to next island midnight. */
  displayResetInMs: number;
  /** Current server-adjusted timestamp ms (for displaying blessing remaining duration). */
  displayNowMs: number;
  /** One-time S0 catch-up mail snapshot if loaded. */
  catchupMail: S0CatchupMailPayload | null;
  /** Activity currently submitting a consume or voucher-batch request, if any. */
  busyActivity: QuotaActivityKey | null;
  /** Whether S0 catch-up mail claim is in flight. */
  claimingMail: boolean;
  /** Friendly Chinese error message from the last failed action, if any. */
  errorMessage: string | null;
  refresh: () => Promise<void>;
  adoptSnapshot: (next: QuotaStateResponse) => void;
  refreshCatchupMail: () => Promise<void>;
  consume: (
    activityKey: QuotaActivityKey,
    count?: QuotaBatchCount,
    useVoucher?: boolean,
  ) => Promise<QuotaConsumeResponse | null>;
  useVoucherBatch: (
    activityKey: QuotaActivityKey,
    count: QuotaBatchCount,
  ) => Promise<QuotaBatchVoucherResponse | null>;
  claimCatchupMail: () => Promise<S0CatchupClaimResponse | null>;
  clearError: () => void;
}

interface ClockAnchor {
  clientReceivedMs: number;
  serverTimeMs: number;
  resetInMs: number;
}

const ROLLOVER_REFETCH_DELAY_MS = 400;
const ROLLOVER_MIN_RETRY_GAP_MS = 10_000;

export function useQuotaState(options: UseQuotaStateOptions = {}): UseQuotaStateResult {
  const { enabled = true, loadCatchupMail = true, onQuotaHit, onRollover } = options;

  const [status, setStatus] = useState<QuotaLoadStatus>(enabled ? 'loading' : 'guest');
  const [state, setState] = useState<QuotaStateResponse | null>(null);
  const [catchupMail, setCatchupMail] = useState<S0CatchupMailPayload | null>(null);
  const [busyActivity, setBusyActivity] = useState<QuotaActivityKey | null>(null);
  const [claimingMail, setClaimingMail] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const initialClock = computeApproxIslandClock();
  const [displayDate, setDisplayDate] = useState<string>(initialClock.dateKey);
  const [displayResetInMs, setDisplayResetInMs] = useState<number>(initialClock.resetInMs);
  const [displayNowMs, setDisplayNowMs] = useState<number>(() => Date.now());

  const anchorRef = useRef<ClockAnchor | null>(null);
  const lastServerDateRef = useRef<string | null>(null);
  const lastRolloverRefetchMsRef = useRef<number>(0);
  const rolloverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // App keeps this hook mounted across logins. Even the same account returning
  // to the game starts a new session, while a normal refresh keeps its receipts.
  const account = pageAccountHeaders()['X-Page-Account'];
  const session = useMemo(() => ({ enabled, account }), [enabled, account]);
  const activeSession = useRef<typeof session | null>(null);
  const isCurrent = useCallback(
    () =>
      session.enabled &&
      activeSession.current === session &&
      pageAccountHeaders()['X-Page-Account'] === session.account,
    [session],
  );

  useLayoutEffect(() => {
    activeSession.current = session;
    setBusyActivity(null);
    setClaimingMail(false);
    anchorRef.current = null;
    lastServerDateRef.current = null;
    setAuthoritativeIslandClock(null);
    setState(null);
    setCatchupMail(null);
    setStatus(session.enabled ? 'loading' : 'guest');
    setErrorMessage(null);
    return () => { activeSession.current = null; };
  }, [session]);

  const refreshId = useRef(0);
  const onQuotaHitRef = useRef(onQuotaHit);
  const onRolloverRef = useRef(onRollover);
  onQuotaHitRef.current = onQuotaHit;
  onRolloverRef.current = onRollover;

  const applyServerSnapshot = useCallback((next: QuotaStateResponse) => {
    if (!isCurrent()) return;
    // A later grant or debit wins over any outstanding read of the previous quota.
    refreshId.current++;
    const clientNow = Date.now();
    anchorRef.current = {
      clientReceivedMs: clientNow,
      serverTimeMs: next.serverTime,
      resetInMs: next.resetInMs,
    };
    const nextWithClock = next as QuotaStateResponseWithClock;
    setAuthoritativeIslandClock({
      serverDate: next.serverDate,
      serverWeek: next.serverWeek,
      serverTime: next.serverTime,
      ...(typeof nextWithClock.isWeekend === 'boolean'
        ? { isWeekend: nextWithClock.isWeekend }
        : {}),
    });
    const prevDate = lastServerDateRef.current;
    lastServerDateRef.current = next.serverDate;
    setState(next);
    setDisplayDate(next.serverDate);
    setDisplayResetInMs(next.resetInMs);
    setDisplayNowMs(next.serverTime);
    setStatus('ready');
    setErrorMessage(null);
    if (prevDate && prevDate !== next.serverDate) {
      onRolloverRef.current?.(prevDate, next.serverDate);
    }
  }, [isCurrent]);

  const refreshCatchupMail = useCallback(async () => {
    if (!isCurrent()) return;
    try {
      const mail = await fetchS0CatchupMail();
      if (isCurrent()) {
        setCatchupMail(mail);
      }
    } catch {
      // Non-fatal: keep existing catch-up mail snapshot on transient errors or guest state.
    }
  }, [isCurrent]);

  const refresh = useCallback(async () => {
    if (!isCurrent()) return;
    const request = ++refreshId.current;

    setStatus((prev) => (prev === 'ready' ? 'ready' : 'loading'));
    try {
      const next = await fetchQuotaState();
      if (!isCurrent() || request !== refreshId.current) return;
      applyServerSnapshot(next);
      if (loadCatchupMail) {
        void refreshCatchupMail();
      }
    } catch (err) {
      if (!isCurrent() || request !== refreshId.current) return;
      if (isApiError(err) && err.status === 401) {
        anchorRef.current = null;
        lastServerDateRef.current = null;
        setAuthoritativeIslandClock(null);
        setState(null);
        setCatchupMail(null);
        setStatus('guest');
        setErrorMessage(null);
        return;
      }
      setStatus('offline');
      setErrorMessage(isApiError(err) ? err.message : '暂时无法刷新活动次数，请稍后再试');
    }
  }, [applyServerSnapshot, isCurrent, loadCatchupMail, refreshCatchupMail]);

  useEffect(() => {
    void refresh();
    return () => {
      if (rolloverTimerRef.current !== null) {
        clearTimeout(rolloverTimerRef.current);
        rolloverTimerRef.current = null;
      }
    };
  }, [refresh]);

  // Display-only 1-second countdown ticker; automatically refetches from server on midnight rollover
  // and immediately re-syncs displayNowMs when returning from background (keeps top-of-hour Dream town synced).
  useEffect(() => {
    const syncClockNow = () => {
      const clientNow = Date.now();
      const anchor = anchorRef.current;
      if (anchor) {
        const elapsed = Math.max(0, clientNow - anchor.clientReceivedMs);
        const remaining = Math.max(0, anchor.resetInMs - elapsed);
        setDisplayResetInMs(remaining);
        setDisplayNowMs(anchor.serverTimeMs + elapsed);

        if (
          remaining === 0 &&
          enabled &&
          rolloverTimerRef.current === null &&
          clientNow - lastRolloverRefetchMsRef.current >= ROLLOVER_MIN_RETRY_GAP_MS
        ) {
          lastRolloverRefetchMsRef.current = clientNow;
          rolloverTimerRef.current = setTimeout(() => {
            rolloverTimerRef.current = null;
            void refresh();
          }, ROLLOVER_REFETCH_DELAY_MS);
        }
        return;
      }

      const approx = computeApproxIslandClock(clientNow);
      setDisplayDate(approx.dateKey);
      setDisplayResetInMs(approx.resetInMs);
      setDisplayNowMs(clientNow);
    };

    const id = setInterval(syncClockNow, 1000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        syncClockNow();
      }
    };
    const onPageShow = () => syncClockNow();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onPageShow);

    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [enabled, refresh]);

  const stateRef = useRef<QuotaStateResponse | null>(state);
  stateRef.current = state;

  const consume = useCallback(
    async (
      activityKey: QuotaActivityKey,
      count: QuotaBatchCount = 1,
      useVoucher = false,
    ): Promise<QuotaConsumeResponse | null> => {
      if (!isCurrent() || busyActivity !== null) return null;
      setBusyActivity(activityKey);
      setErrorMessage(null);
      try {
        const res = await consumeQuotaApi({ activityKey, count, useVoucher });
        if (!isCurrent()) return null;
        const clientNow = Date.now();
        const prevAnchor = anchorRef.current;
        const estimatedServerNow = prevAnchor
          ? prevAnchor.serverTimeMs + Math.max(0, clientNow - prevAnchor.clientReceivedMs)
          : clientNow;
        const resWithClock = res as QuotaConsumeResponseWithClock;
        const authoritativeServerNow =
          typeof resWithClock.serverTime === 'number' && Number.isFinite(resWithClock.serverTime)
            ? resWithClock.serverTime
            : estimatedServerNow;
        anchorRef.current = {
          clientReceivedMs: clientNow,
          serverTimeMs: authoritativeServerNow,
          resetInMs: res.resetInMs,
        };
        setAuthoritativeIslandClock({
          serverDate: res.serverDate,
          serverTime: authoritativeServerNow,
          ...(typeof resWithClock.isWeekend === 'boolean'
            ? { isWeekend: resWithClock.isWeekend }
            : {}),
        });
        const prevDate = lastServerDateRef.current;
        lastServerDateRef.current = res.serverDate;
        setDisplayDate(res.serverDate);
        setDisplayResetInMs(res.resetInMs);
        setDisplayNowMs(authoritativeServerNow);
        if (prevDate && prevDate !== res.serverDate) {
          onRolloverRef.current?.(prevDate, res.serverDate);
        }
        setState((prev) =>
          prev
            ? {
                ...prev,
                serverDate: res.serverDate,
                nextResetAt: res.nextResetAt,
                resetInMs: res.resetInMs,
                voucherBalance: res.voucherBalance,
                activities: {
                  ...prev.activities,
                  [res.activityKey]: res.activity,
                },
              }
            : prev,
        );
        return res;
      } catch (err) {
        if (!isCurrent()) return null;
        if (isApiError(err)) {
          setErrorMessage(err.message);
          const cur = stateRef.current;
          const act = cur?.activities[activityKey];
          if (err.code === 'QUOTA_EXCEEDED') {
            onQuotaHitRef.current?.({
              activityKey,
              reason: 'quota_exceeded',
              requestedCount: count,
              remaining: act?.remaining ?? 0,
              voucherBalance: cur?.voucherBalance ?? 0,
            });
          } else if (err.code === 'INSUFFICIENT_VOUCHERS') {
            onQuotaHitRef.current?.({
              activityKey,
              reason: 'insufficient_vouchers',
              requestedCount: count,
              remaining: act?.remaining ?? 0,
              voucherBalance: cur?.voucherBalance ?? 0,
            });
          } else if (err.code === 'VOUCHER_DISABLED') {
            onQuotaHitRef.current?.({
              activityKey,
              reason: 'voucher_disabled',
              requestedCount: count,
              remaining: act?.remaining ?? 0,
              voucherBalance: cur?.voucherBalance ?? 0,
            });
          }
          if (err.status === 401) {
            anchorRef.current = null;
            lastServerDateRef.current = null;
            setAuthoritativeIslandClock(null);
            setStatus('guest');
          }
        } else {
          setErrorMessage('操作未能完成，请稍后再试');
        }
        return null;
      } finally {
        if (isCurrent()) {
          setBusyActivity(null);
        }
      }
    },
    [busyActivity, isCurrent],
  );

  const useVoucherBatch = useCallback(
    async (
      activityKey: QuotaActivityKey,
      count: QuotaBatchCount,
    ): Promise<QuotaBatchVoucherResponse | null> => {
      if (!isCurrent() || busyActivity !== null) return null;
      setBusyActivity(activityKey);
      setErrorMessage(null);
      try {
        const res = await consumeVoucherBatchApi({ activityKey, count });
        if (!isCurrent()) return null;
        setState((prev) =>
          prev
            ? {
                ...prev,
                voucherBalance: res.voucherBalance,
                activities: {
                  ...prev.activities,
                  [res.activityKey]: res.activity,
                },
              }
            : prev,
        );
        return res;
      } catch (err) {
        if (!isCurrent()) return null;
        if (isApiError(err)) {
          setErrorMessage(err.message);
          const cur = stateRef.current;
          const act = cur?.activities[activityKey];
          if (err.code === 'INSUFFICIENT_VOUCHERS') {
            onQuotaHitRef.current?.({
              activityKey,
              reason: 'insufficient_vouchers',
              requestedCount: count,
              remaining: act?.remaining ?? 0,
              voucherBalance: cur?.voucherBalance ?? 0,
            });
          } else if (err.code === 'VOUCHER_DISABLED') {
            onQuotaHitRef.current?.({
              activityKey,
              reason: 'voucher_disabled',
              requestedCount: count,
              remaining: act?.remaining ?? 0,
              voucherBalance: cur?.voucherBalance ?? 0,
            });
          }
        } else {
          setErrorMessage('补充次数失败，请稍后再试');
        }
        return null;
      } finally {
        if (isCurrent()) {
          setBusyActivity(null);
        }
      }
    },
    [busyActivity, isCurrent],
  );

  const claimCatchupMail = useCallback(async (): Promise<S0CatchupClaimResponse | null> => {
    if (!isCurrent() || claimingMail) return null;
    setClaimingMail(true);
    setErrorMessage(null);
    try {
      const res = await claimS0CatchupMailApi();
      if (!isCurrent()) return null;
      setCatchupMail(res.mail);
      const clientNow = Date.now();
      const curAnchor = anchorRef.current;
      const estimatedServerNow = curAnchor
        ? curAnchor.serverTimeMs + Math.max(0, clientNow - curAnchor.clientReceivedMs)
        : clientNow;
      setState((prev) =>
        prev
          ? {
              ...prev,
              voucherBalance: res.voucherBalance,
              doubleGrowthUntil: res.doubleGrowthUntil,
              doubleGrowthActive:
                res.doubleGrowthUntil !== null &&
                Date.parse(res.doubleGrowthUntil) > estimatedServerNow,
            }
          : prev,
      );
      return res;
    } catch (err) {
      if (!isCurrent()) return null;
      setErrorMessage(isApiError(err) ? err.message : '领取追赶礼失败，请稍后再试');
      return null;
    } finally {
      if (isCurrent()) {
        setClaimingMail(false);
      }
    }
  }, [claimingMail, isCurrent]);

  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  return {
    status,
    state,
    displayDate,
    displayResetInMs,
    displayNowMs,
    catchupMail,
    busyActivity,
    claimingMail,
    errorMessage,
    refresh,
    adoptSnapshot: applyServerSnapshot,
    refreshCatchupMail,
    consume,
    useVoucherBatch,
    claimCatchupMail,
    clearError,
  };
}
