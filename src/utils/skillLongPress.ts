/**
 * Pure state machine & pointer-event coordinator for battle skill tooltips.
 *
 * Supports:
 * - Desktop mouse hover (`mouseenter` / `mouseleave`) & keyboard focus (`focus` / `blur`) with zero regression
 * - Touch/pen long-press (~380ms) to open & pin tooltip without triggering `click` (prevents accidental casts)
 * - Movement cancellation (> 12px) and multi-touch / pointercancel safety
 * - Suppression of mobile browsers' synthesized mouse/focus events right after touch
 * - Clean reset/dispose on turn change, pet switch, tab change, battle end, or unmount
 */

export const DEFAULT_SKILL_LONG_PRESS_MS = 380;
export const DEFAULT_SKILL_LONG_PRESS_MOVE_PX = 12;
export const DEFAULT_SUPPRESS_CLICK_WINDOW_MS = 800;
export const DEFAULT_RECENT_TOUCH_WINDOW_MS = 650;

export type SkillTooltipSource = 'hover' | 'focus' | 'touch';

export interface SkillTooltipState<K> {
  activeKey: K | null;
  source: SkillTooltipSource | null;
}

export interface PointerLikeEvent {
  pointerId?: number;
  pointerType?: string;
  isPrimary?: boolean;
  clientX: number;
  clientY: number;
}

export interface PointerEndLikeEvent {
  pointerId?: number;
  pointerType?: string;
}

export interface ContextMenuLikeEvent {
  preventDefault: () => void;
}

export interface SkillTooltipControllerOptions<K> {
  longPressMs?: number;
  moveThresholdPx?: number;
  suppressClickWindowMs?: number;
  recentTouchWindowMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  onChange?: (state: SkillTooltipState<K>) => void;
  onLongPressOpen?: (key: K) => void;
}

interface ActiveTouchGesture<K> {
  key: K;
  pointerId: number;
  startX: number;
  startY: number;
  timerHandle: unknown | null;
  triggered: boolean;
}

export interface SkillTooltipController<K> {
  getState: () => SkillTooltipState<K>;
  hasPendingGesture: () => boolean;
  handlePointerDown: (key: K, ev: PointerLikeEvent) => boolean;
  handlePointerMove: (ev: PointerLikeEvent) => void;
  handlePointerUp: (ev?: PointerEndLikeEvent) => void;
  handlePointerCancel: (ev?: PointerEndLikeEvent) => void;
  handleMouseEnter: (key: K) => boolean;
  handleMouseLeave: (key: K) => void;
  handleFocus: (key: K) => void;
  handleBlur: (key: K) => void;
  handleContextMenu: (ev: ContextMenuLikeEvent) => void;
  consumeSuppressedClick: (key: K) => boolean;
  dismiss: () => void;
  dispose: () => void;
}

export function isTouchLikePointerType(pointerType?: string): boolean {
  return pointerType === 'touch' || pointerType === 'pen';
}

export function createSkillTooltipController<K>(
  options: SkillTooltipControllerOptions<K> = {},
): SkillTooltipController<K> {
  const longPressMs = options.longPressMs ?? DEFAULT_SKILL_LONG_PRESS_MS;
  const moveThresholdPx = options.moveThresholdPx ?? DEFAULT_SKILL_LONG_PRESS_MOVE_PX;
  const moveThresholdSq = moveThresholdPx * moveThresholdPx;
  const suppressClickWindowMs = options.suppressClickWindowMs ?? DEFAULT_SUPPRESS_CLICK_WINDOW_MS;
  const recentTouchWindowMs = options.recentTouchWindowMs ?? DEFAULT_RECENT_TOUCH_WINDOW_MS;
  const now = options.now ?? (() => Date.now());
  const setTimer = options.setTimer ?? ((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms));
  const clearTimer =
    options.clearTimer ?? ((handle: unknown) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>));

  let hoverKey: K | null = null;
  let hoverSource: 'hover' | 'focus' | null = null;
  let pinnedKey: K | null = null;
  let activeGesture: ActiveTouchGesture<K> | null = null;
  let suppressedClick: { key: K; until: number } | null = null;
  let lastTouchAt = Number.NEGATIVE_INFINITY;
  let disposed = false;
  let lastNotifiedKey: K | null = null;
  let lastNotifiedSource: SkillTooltipSource | null = null;

  const getState = (): SkillTooltipState<K> => {
    if (pinnedKey !== null) {
      return { activeKey: pinnedKey, source: 'touch' };
    }
    if (hoverKey !== null) {
      return { activeKey: hoverKey, source: hoverSource };
    }
    return { activeKey: null, source: null };
  };

  const emitIfChanged = () => {
    if (disposed) return;
    const next = getState();
    if (next.activeKey === lastNotifiedKey && next.source === lastNotifiedSource) return;
    lastNotifiedKey = next.activeKey;
    lastNotifiedSource = next.source;
    options.onChange?.(next);
  };

  const isRecentTouch = (): boolean => now() - lastTouchAt <= recentTouchWindowMs;

  const clearPendingTimer = () => {
    if (activeGesture && activeGesture.timerHandle !== null) {
      clearTimer(activeGesture.timerHandle);
      activeGesture.timerHandle = null;
    }
  };

  const cancelActiveGesture = () => {
    clearPendingTimer();
    activeGesture = null;
  };

  const handlePointerDown = (key: K, ev: PointerLikeEvent): boolean => {
    if (disposed) return false;

    if (!isTouchLikePointerType(ev.pointerType)) {
      if (pinnedKey !== null && pinnedKey !== key) {
        pinnedKey = null;
        emitIfChanged();
      }
      return false;
    }

    lastTouchAt = now();

    // Multi-touch (second finger) cancels any in-flight long-press to avoid pinch/gesture misfires
    if (ev.isPrimary === false) {
      cancelActiveGesture();
      return false;
    }

    // Starting a new touch gesture invalidates any stale click suppression from an earlier gesture
    suppressedClick = null;
    cancelActiveGesture();

    if (pinnedKey !== null && pinnedKey !== key) {
      pinnedKey = null;
    }
    hoverKey = null;
    hoverSource = null;
    emitIfChanged();

    const gesture: ActiveTouchGesture<K> = {
      key,
      pointerId: ev.pointerId ?? 0,
      startX: ev.clientX,
      startY: ev.clientY,
      timerHandle: null,
      triggered: false,
    };
    activeGesture = gesture;

    gesture.timerHandle = setTimer(() => {
      if (disposed || activeGesture !== gesture) return;
      gesture.timerHandle = null;
      gesture.triggered = true;
      pinnedKey = key;
      suppressedClick = { key, until: now() + suppressClickWindowMs };
      lastTouchAt = now();
      emitIfChanged();
      options.onLongPressOpen?.(key);
    }, longPressMs);

    return true;
  };

  const handlePointerMove = (ev: PointerLikeEvent): void => {
    if (!activeGesture || activeGesture.triggered) return;
    if (ev.pointerId !== undefined && ev.pointerId !== activeGesture.pointerId) return;

    const dx = ev.clientX - activeGesture.startX;
    const dy = ev.clientY - activeGesture.startY;
    if (dx * dx + dy * dy > moveThresholdSq) {
      cancelActiveGesture();
    }
  };

  const finishPointer = (ev?: PointerEndLikeEvent): void => {
    if (ev && isTouchLikePointerType(ev.pointerType)) {
      lastTouchAt = now();
    }
    if (!activeGesture) return;
    if (ev?.pointerId !== undefined && ev.pointerId !== activeGesture.pointerId) return;

    const wasTriggered = activeGesture.triggered;
    const gestureKey = activeGesture.key;
    cancelActiveGesture();

    if (wasTriggered) {
      // Refresh suppression window at release time so holding longer than `suppressClickWindowMs`
      // still blocks the synthesized `click` emitted upon finger lift.
      suppressedClick = { key: gestureKey, until: now() + suppressClickWindowMs };
      lastTouchAt = now();
    }
  };

  const handleMouseEnter = (key: K): boolean => {
    if (disposed || isRecentTouch()) return false;
    hoverKey = key;
    hoverSource = 'hover';
    emitIfChanged();
    return true;
  };

  const handleMouseLeave = (key: K): void => {
    if (disposed || isRecentTouch()) return;
    if (hoverKey === key) {
      hoverKey = null;
      hoverSource = null;
      emitIfChanged();
    }
  };

  const handleFocus = (key: K): void => {
    if (disposed || isRecentTouch()) return;
    hoverKey = key;
    hoverSource = 'focus';
    emitIfChanged();
  };

  const handleBlur = (key: K): void => {
    if (disposed) return;
    if (hoverKey === key) {
      hoverKey = null;
      hoverSource = null;
      emitIfChanged();
    }
  };

  const handleContextMenu = (ev: ContextMenuLikeEvent): void => {
    ev.preventDefault();
  };

  const consumeSuppressedClick = (key: K): boolean => {
    if (activeGesture && activeGesture.triggered && activeGesture.key === key) {
      suppressedClick = null;
      return true;
    }
    if (suppressedClick !== null) {
      const currentNow = now();
      if (suppressedClick.key === key && currentNow <= suppressedClick.until) {
        suppressedClick = null;
        return true;
      }
      if (currentNow > suppressedClick.until) {
        suppressedClick = null;
      }
    }
    return false;
  };

  const dismiss = (): void => {
    cancelActiveGesture();
    suppressedClick = null;
    hoverKey = null;
    hoverSource = null;
    pinnedKey = null;
    emitIfChanged();
  };

  const dispose = (): void => {
    disposed = true;
    cancelActiveGesture();
    suppressedClick = null;
    hoverKey = null;
    hoverSource = null;
    pinnedKey = null;
  };

  return {
    getState,
    hasPendingGesture: () => activeGesture !== null,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp: finishPointer,
    handlePointerCancel: finishPointer,
    handleMouseEnter,
    handleMouseLeave,
    handleFocus,
    handleBlur,
    handleContextMenu,
    consumeSuppressedClick,
    dismiss,
    dispose,
  };
}
