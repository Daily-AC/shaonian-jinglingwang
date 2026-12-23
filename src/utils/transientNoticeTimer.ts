export interface TransientNoticeTimerHost<TTimer = number> {
  setTimeout: (callback: () => void, ms: number) => TTimer;
  clearTimeout: (handle: TTimer) => void;
}

export interface TransientNoticeTimerRef<TTimer = number> {
  current: TTimer | null;
}

export interface ShowTransientNoticeOptions<TValue, TTimer = number> {
  timerRef: TransientNoticeTimerRef<TTimer>;
  value: TValue;
  durationMs: number;
  setValue: (next: TValue | null) => void;
  playSfx?: () => void;
  onSfxError?: (error: unknown) => void;
  timers?: TransientNoticeTimerHost<TTimer>;
}

const DEFAULT_TIMER_HOST: TransientNoticeTimerHost<number> = {
  setTimeout: (callback, ms) =>
    typeof window !== 'undefined' && typeof window.setTimeout === 'function'
      ? window.setTimeout(callback, ms)
      : (globalThis.setTimeout(callback, ms) as unknown as number),
  clearTimeout: (handle) => {
    if (typeof window !== 'undefined' && typeof window.clearTimeout === 'function') {
      window.clearTimeout(handle);
    } else {
      globalThis.clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
    }
  },
};

export function clearTransientNoticeTimer<TTimer = number>(
  timerRef: TransientNoticeTimerRef<TTimer>,
  timers: TransientNoticeTimerHost<TTimer> = DEFAULT_TIMER_HOST as unknown as TransientNoticeTimerHost<TTimer>,
): void {
  if (timerRef.current !== null) {
    const prev = timerRef.current;
    timerRef.current = null;
    timers.clearTimeout(prev);
  }
}

export function dismissTransientNotice<TValue, TTimer = number>(
  timerRef: TransientNoticeTimerRef<TTimer>,
  setValue: (next: TValue | null) => void,
  timers: TransientNoticeTimerHost<TTimer> = DEFAULT_TIMER_HOST as unknown as TransientNoticeTimerHost<TTimer>,
): void {
  clearTransientNoticeTimer(timerRef, timers);
  setValue(null);
}

/**
 * Show a single-slot transient notice with a guarded auto-clear timer:
 * 1. Cancel any previous pending timer first.
 * 2. Update visible state and arm the new auto-clear timer BEFORE playing SFX.
 * 3. Isolate non-fatal SFX errors so audio failures can never leave a notice stuck.
 */
export function showTransientNotice<TValue, TTimer = number>({
  timerRef,
  value,
  durationMs,
  setValue,
  playSfx,
  onSfxError,
  timers = DEFAULT_TIMER_HOST as unknown as TransientNoticeTimerHost<TTimer>,
}: ShowTransientNoticeOptions<TValue, TTimer>): void {
  clearTransientNoticeTimer(timerRef, timers);
  setValue(value);

  const safeDurationMs = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0;
  let fired = false;
  let scheduledHandle: TTimer | null = null;
  const handle = timers.setTimeout(() => {
    fired = true;
    if (scheduledHandle === null || timerRef.current === scheduledHandle) {
      timerRef.current = null;
      setValue(null);
    }
  }, safeDurationMs);
  scheduledHandle = handle;
  if (!fired) {
    timerRef.current = handle;
  }

  if (playSfx) {
    try {
      playSfx();
    } catch (error) {
      onSfxError?.(error);
    }
  }
}
