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

/** Trap Tab / Shift+Tab inside an open dialog and restore focus on close. */
export function useV2FocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  active: boolean,
): void {
  useEffect(() => {
    if (!active || typeof document === 'undefined') return undefined;
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = containerRef.current;

    if (root) {
      const autoEl = root.querySelector<HTMLElement>('[data-v2-autofocus="true"]');
      const firstEl = autoEl ?? root.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      firstEl?.focus();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !containerRef.current) return;
      const focusables = Array.from(
        containerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((el) => el.offsetParent !== null);
      if (focusables.length === 0) return;

      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (e.shiftKey) {
        if (document.activeElement === first || !containerRef.current.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last || !containerRef.current.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (prevFocused && document.contains(prevFocused)) {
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
