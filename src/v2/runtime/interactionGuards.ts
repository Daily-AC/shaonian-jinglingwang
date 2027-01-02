/**
 * V2 Interaction Guard Primitives (Phase 0.3):
 * - Global ESC Escape Hatch Stack (LIFO, respects IME composition & locked modals)
 * - WCAG Focus Trap & Focus Restoration
 * - Synchronous Async Action Lock (prevents duplicate submissions / double clicks)
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

interface EscapeEntry {
  id: string;
  priority: number;
  onEscape: () => void;
}

const escapeStack: EscapeEntry[] = [];
let keyListenerInstalled = false;

function handleGlobalEscape(e: KeyboardEvent): void {
  if (e.isComposing || e.defaultPrevented) return;
  if (typeof e.key !== 'string' || e.key !== 'Escape') return;
  if (escapeStack.length === 0) return;

  // Dispatch to the highest-priority (and most recently pushed) active handler
  let topIdx = escapeStack.length - 1;
  for (let i = escapeStack.length - 2; i >= 0; i -= 1) {
    if (escapeStack[i]!.priority > escapeStack[topIdx]!.priority) {
      topIdx = i;
    }
  }
  const top = escapeStack[topIdx];
  if (!top) return;
  e.preventDefault();
  e.stopPropagation();
  top.onEscape();
}

function ensureEscapeListener(): void {
  if (keyListenerInstalled || typeof window === 'undefined') return;
  keyListenerInstalled = true;
  window.addEventListener('keydown', handleGlobalEscape, true);
}

/** Register an ESC escape-hatch handler on the global V2 stack while `active` is true. */
export function useV2EscapeHatch(
  id: string,
  active: boolean,
  onEscape: () => void,
  priority = 10,
): void {
  const cbRef = useRef(onEscape);
  cbRef.current = onEscape;

  useEffect(() => {
    if (!active) return undefined;
    ensureEscapeListener();
    const entry: EscapeEntry = {
      id,
      priority,
      onEscape: () => cbRef.current(),
    };
    escapeStack.push(entry);
    return () => {
      const idx = escapeStack.indexOf(entry);
      if (idx >= 0) escapeStack.splice(idx, 1);
    };
  }, [id, active, priority]);
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled])',
  'textarea:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

interface FocusTrapEntry {
  containerRef: RefObject<HTMLElement | null>;
}

const focusTrapStack: FocusTrapEntry[] = [];

function findCoveringUntrappedModal(container: HTMLElement): HTMLElement | null {
  const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]');
  let topCovering: HTMLElement | null = null;
  for (const dlg of dialogs) {
    if (dlg === container || container.contains(dlg) || dlg.contains(container)) continue;
    if (dlg.closest('[inert]') || dlg.getAttribute('aria-hidden') === 'true') continue;
    if ((container.compareDocumentPosition(dlg) & Node.DOCUMENT_POSITION_FOLLOWING) === 0) continue;
    const managedByStack = focusTrapStack.some((item) => {
      const node = item.containerRef.current;
      return node !== null && (node === dlg || node.contains(dlg) || dlg.contains(node));
    });
    if (!managedByStack) topCovering = dlg;
  }
  return topCovering;
}

/** Trap Tab / Shift+Tab inside the top-most active dialog (LIFO) and restore focus on close. */
export function useV2FocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  active: boolean,
): void {
  useEffect(() => {
    if (!active || typeof document === 'undefined') return undefined;
    const entry: FocusTrapEntry = { containerRef };
    focusTrapStack.push(entry);
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = containerRef.current;

    if (root) {
      const autoEl = root.querySelector<HTMLElement>('[data-v2-autofocus="true"]');
      const firstEl = autoEl && !autoEl.closest('[inert]')
        ? autoEl
        : Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
            .find((el) => !el.closest('[inert]'));
      firstEl?.focus();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      if (focusTrapStack[focusTrapStack.length - 1] !== entry) return;
      const container = containerRef.current;
      if (!container) return;
      const scope = findCoveringUntrappedModal(container) ?? container;
      const focusables = Array.from(
        scope.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((el) => el.offsetParent !== null && !el.closest('[inert]'));
      if (focusables.length === 0) return;

      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (e.shiftKey) {
        if (document.activeElement === first || !scope.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last || !scope.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      const idx = focusTrapStack.indexOf(entry);
      const wasTop = idx === focusTrapStack.length - 1;
      if (idx >= 0) focusTrapStack.splice(idx, 1);
      if (wasTop && prevFocused && document.contains(prevFocused) && !prevFocused.closest('[inert]')) {
        prevFocused.focus();
      }
    };
  }, [containerRef, active]);
}

/** Synchronous ref-backed concurrency lock preventing duplicate async clicks/submits. */
export function useV2ActionLock(): {
  busy: boolean;
  runLocked: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
} {
  const lockRef = useRef(false);
  const [busy, setBusy] = useState(false);

  const runLocked = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (lockRef.current) return undefined;
    lockRef.current = true;
    setBusy(true);
    try {
      return await fn();
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  }, []);

  return { busy, runLocked };
}
