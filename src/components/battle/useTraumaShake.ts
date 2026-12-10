import { useCallback, useEffect, useRef } from 'react';

export interface TraumaShakeOptions {
  enabled?: boolean;
  /** Trauma units lost per real second (default 2.4 -> ~420ms full decay). */
  decay?: number;
  maxOffsetX?: number;
  maxOffsetY?: number;
  maxRollDeg?: number;
}

/**
 * Persistent Trauma² Camera Shake (Squirrel Eiserloh GDC 2016 pattern).
 * Writes directly to a persistent DOM pivot's `style.transform` via real-time RAF
 * so the battle `<canvas>` and fighter DOM subtree NEVER remount on attack!
 */
export function useTraumaShake<T extends HTMLElement = HTMLDivElement>(
  options: TraumaShakeOptions = {},
) {
  const {
    enabled = true,
    decay = 2.4,
    maxOffsetX = 17,
    maxOffsetY = 12,
    maxRollDeg = 1.9,
  } = options;

  const targetRef = useRef<T | null>(null);
  const traumaRef = useRef(0);
  const timeRef = useRef(0);
  const rafRef = useRef(0);
  const lastTsRef = useRef(0);
  const optsRef = useRef({ enabled, decay, maxOffsetX, maxOffsetY, maxRollDeg });
  optsRef.current = { enabled, decay, maxOffsetX, maxOffsetY, maxRollDeg };

  const stopLoop = useCallback(() => {
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    traumaRef.current = 0;
    const el = targetRef.current;
    if (el) el.style.transform = '';
  }, []);

  const tick = useCallback((now: number) => {
    rafRef.current = 0;
    const el = targetRef.current;
    const cfg = optsRef.current;
    if (!el || !cfg.enabled) {
      traumaRef.current = 0;
      if (el) el.style.transform = '';
      return;
    }

    const dt = Math.min(0.05, Math.max(0.001, (now - lastTsRef.current) / 1000));
    lastTsRef.current = now;

    // Decay in real time so shake never freezes off-centre during hitstop
    traumaRef.current = Math.max(0, traumaRef.current - cfg.decay * dt);
    const trauma = traumaRef.current;

    if (trauma <= 0.001) {
      traumaRef.current = 0;
      el.style.transform = '';
      return;
    }

    const shake = trauma * trauma;
    timeRef.current += dt;
    const t = timeRef.current;
    // Summed sines at incommensurate frequencies: smooth punch, never random buzz
    const ox = cfg.maxOffsetX * shake * (0.65 * Math.sin(t * 44) + 0.35 * Math.cos(t * 73));
    const oy = cfg.maxOffsetY * shake * (0.65 * Math.sin(t * 53) + 0.35 * Math.sin(t * 89));
    const rot = cfg.maxRollDeg * shake * Math.sin(t * 31);

    el.style.transform = `translate3d(${ox.toFixed(2)}px, ${oy.toFixed(2)}px, 0) rotate(${rot.toFixed(2)}deg)`;
    rafRef.current = window.requestAnimationFrame(tick);
  }, []);

  const addTrauma = useCallback(
    (amount: number) => {
      if (!optsRef.current.enabled || amount <= 0) return;
      traumaRef.current = Math.min(1, traumaRef.current + amount);
      if (!rafRef.current && typeof window !== 'undefined') {
        lastTsRef.current = performance.now();
        rafRef.current = window.requestAnimationFrame(tick);
      }
    },
    [tick],
  );

  useEffect(() => {
    if (!enabled) stopLoop();
  }, [enabled, stopLoop]);

  useEffect(() => () => stopLoop(), [stopLoop]);

  return { targetRef, addTrauma, resetShake: stopLoop };
}
