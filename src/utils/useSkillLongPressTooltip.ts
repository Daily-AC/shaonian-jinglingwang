import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import {
  createSkillTooltipController,
  type SkillTooltipController,
  type SkillTooltipSource,
  type SkillTooltipState,
} from './skillLongPress.ts';

export interface UseSkillLongPressTooltipOptions<K> {
  /** Threshold in milliseconds before a touch hold opens the tooltip. Defaults to 380ms. */
  longPressMs?: number;
  /** Movement tolerance in CSS pixels before cancelling long-press. Defaults to 12px. */
  moveThresholdPx?: number;
  /** Optional sound/feedback callback for desktop mouse hover. */
  onHoverEnter?: (key: K) => void;
  /** Optional sound/feedback callback when touch long-press opens the tooltip. */
  onLongPressOpen?: (key: K) => void;
  /** Optional external state sync (e.g. for BattleStage's sibling tooltip layer). */
  onActiveKeyChange?: (key: K | null) => void;
  /** Any battle state keys that should immediately close tooltips & cancel timers when changed. */
  resetDeps?: readonly unknown[];
}

export interface SkillWrapInteractionProps {
  'data-skill-tip-key': string;
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerCancel: (e: React.PointerEvent<HTMLElement>) => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onContextMenu: (e: React.MouseEvent<HTMLElement>) => void;
}

export interface SkillButtonInteractionProps {
  onFocus: () => void;
  onBlur: () => void;
  onContextMenu: (e: React.MouseEvent<HTMLButtonElement>) => void;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
}

export interface UseSkillLongPressTooltipResult<K> {
  activeKey: K | null;
  source: SkillTooltipSource | null;
  dismiss: () => void;
  getWrapProps: (key: K) => SkillWrapInteractionProps;
  getButtonProps: (key: K, onActivate: () => void) => SkillButtonInteractionProps;
}

const EMPTY_RESET_DEPS: readonly unknown[] = [];

export function useSkillLongPressTooltip<K extends string | number>(
  options: UseSkillLongPressTooltipOptions<K> = {},
): UseSkillLongPressTooltipResult<K> {
  const {
    longPressMs,
    moveThresholdPx,
    onHoverEnter,
    onLongPressOpen,
    onActiveKeyChange,
    resetDeps = EMPTY_RESET_DEPS,
  } = options;
  const [tipState, setTipState] = useState<SkillTooltipState<K>>({
    activeKey: null,
    source: null,
  });

  const onHoverEnterRef = useRef(onHoverEnter);
  const onLongPressOpenRef = useRef(onLongPressOpen);
  const onActiveKeyChangeRef = useRef(onActiveKeyChange);
  useEffect(() => {
    onHoverEnterRef.current = onHoverEnter;
    onLongPressOpenRef.current = onLongPressOpen;
    onActiveKeyChangeRef.current = onActiveKeyChange;
  }, [onHoverEnter, onLongPressOpen, onActiveKeyChange]);

  const controllerRef = useRef<SkillTooltipController<K> | null>(null);
  const ensureController = useCallback((): SkillTooltipController<K> => {
    if (controllerRef.current === null) {
      controllerRef.current = createSkillTooltipController<K>({
        longPressMs,
        moveThresholdPx,
        onChange: (next) => {
          setTipState(next);
          onActiveKeyChangeRef.current?.(next.activeKey);
        },
        onLongPressOpen: (key) => {
          onLongPressOpenRef.current?.(key);
        },
      });
    }
    return controllerRef.current;
  }, [longPressMs, moveThresholdPx]);

  const removeWindowGestureListenersRef = useRef<(() => void) | null>(null);

  const detachWindowGestureListeners = useCallback(() => {
    removeWindowGestureListenersRef.current?.();
    removeWindowGestureListenersRef.current = null;
  }, []);

  const attachWindowGestureListeners = useCallback(() => {
    if (typeof window === 'undefined') return;
    detachWindowGestureListeners();
    const ctrl = ensureController();

    const onMove = (ev: PointerEvent) => {
      ctrl.handlePointerMove(ev);
      if (!ctrl.hasPendingGesture()) detachWindowGestureListeners();
    };
    const onUp = (ev: PointerEvent) => {
      ctrl.handlePointerUp(ev);
      if (!ctrl.hasPendingGesture()) detachWindowGestureListeners();
    };
    const onCancel = (ev: PointerEvent) => {
      ctrl.handlePointerCancel(ev);
      if (!ctrl.hasPendingGesture()) detachWindowGestureListeners();
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp, { passive: true });
    window.addEventListener('pointercancel', onCancel, { passive: true });

    removeWindowGestureListenersRef.current = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  }, [detachWindowGestureListeners, ensureController]);

  const dismiss = useCallback(() => {
    detachWindowGestureListeners();
    controllerRef.current?.dismiss();
  }, [detachWindowGestureListeners]);

  // Dismiss pinned touch tooltip when tapping outside the active skill slot, pressing Escape,
  // or losing window focus/visibility.
  useEffect(() => {
    if (tipState.source !== 'touch' || tipState.activeKey === null) return undefined;
    if (typeof document === 'undefined' || typeof window === 'undefined') return undefined;

    const activeAttrVal = String(tipState.activeKey);
    const onDocPointerDown = (ev: PointerEvent) => {
      const target = ev.target instanceof Element ? ev.target : null;
      const wrap = target?.closest('[data-skill-tip-key]');
      if (wrap?.getAttribute('data-skill-tip-key') === activeAttrVal) {
        return;
      }
      dismiss();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        dismiss();
      }
    };
    const onWindowBlur = () => dismiss();
    const onVisibilityChange = () => {
      if (document.hidden) dismiss();
    };

    document.addEventListener('pointerdown', onDocPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      document.removeEventListener('pointerdown', onDocPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [dismiss, tipState.activeKey, tipState.source]);

  // Reset timers and tooltip state whenever battle turn / pet / tab / lock state changes.
  const prevResetDepsRef = useRef<readonly unknown[] | null>(null);
  useEffect(() => {
    const prev = prevResetDepsRef.current;
    if (prev === null) {
      prevResetDepsRef.current = [...resetDeps];
      return;
    }
    const changed =
      prev.length !== resetDeps.length ||
      resetDeps.some((dep, idx) => !Object.is(dep, prev[idx]));
    if (!changed) return;
    prevResetDepsRef.current = [...resetDeps];
    dismiss();
  }, [dismiss, resetDeps]);

  // Guaranteed cleanup on unmount (and StrictMode remount safety).
  useEffect(() => {
    return () => {
      detachWindowGestureListeners();
      controllerRef.current?.dispose();
      controllerRef.current = null;
    };
  }, [detachWindowGestureListeners]);

  const getWrapProps = useCallback(
    (key: K): SkillWrapInteractionProps => ({
      'data-skill-tip-key': String(key),
      onPointerDown: (e) => {
        const started = ensureController().handlePointerDown(key, e);
        if (started) {
          attachWindowGestureListeners();
        }
      },
      onPointerMove: (e) => {
        const ctrl = ensureController();
        ctrl.handlePointerMove(e);
        if (!ctrl.hasPendingGesture()) {
          detachWindowGestureListeners();
        }
      },
      onPointerUp: (e) => {
        const ctrl = ensureController();
        ctrl.handlePointerUp(e);
        if (!ctrl.hasPendingGesture()) {
          detachWindowGestureListeners();
        }
      },
      onPointerCancel: (e) => {
        const ctrl = ensureController();
        ctrl.handlePointerCancel(e);
        if (!ctrl.hasPendingGesture()) {
          detachWindowGestureListeners();
        }
      },
      onMouseEnter: () => {
        if (ensureController().handleMouseEnter(key)) {
          onHoverEnterRef.current?.(key);
        }
      },
      onMouseLeave: () => {
        ensureController().handleMouseLeave(key);
      },
      onContextMenu: (e) => {
        ensureController().handleContextMenu(e);
      },
    }),
    [attachWindowGestureListeners, detachWindowGestureListeners, ensureController],
  );

  const getButtonProps = useCallback(
    (key: K, onActivate: () => void): SkillButtonInteractionProps => ({
      onFocus: () => {
        ensureController().handleFocus(key);
      },
      onBlur: () => {
        ensureController().handleBlur(key);
      },
      onContextMenu: (e) => {
        ensureController().handleContextMenu(e);
      },
      onClick: (e) => {
        if (ensureController().consumeSuppressedClick(key)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        dismiss();
        onActivate();
      },
    }),
    [dismiss, ensureController],
  );

  return {
    activeKey: tipState.activeKey,
    source: tipState.source,
    dismiss,
    getWrapProps,
    getButtonProps,
  };
}
