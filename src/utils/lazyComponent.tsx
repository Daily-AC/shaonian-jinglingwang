import React, { useEffect, useState } from 'react';
import { LazyModalLoadingOverlay } from '../components/InlineSpinner.tsx';

export interface LazyComponentOptions {
  /** Shared module loader used for deduplicated idle prefetching. */
  prefetch?: () => Promise<unknown>;
  /**
   * `'idle'` (default) allows low-concurrency post-login idle prefetching;
   * `'ondemand'` strictly defers loading until the user opens the feature (never prefetched).
   */
  prefetchMode?: 'idle' | 'ondemand';
  /** Render a stage loading card while an uncached modal/stage bundle loads. Default: true. */
  overlay?: boolean;
  /** Friendly loading title shown after delayMs. */
  label?: string;
  /** Friendly loading subtitle shown after delayMs. */
  sublabel?: string;
  /** Delay before showing the loading card so already-cached chunks never flash. Default: 120. */
  delayMs?: number;
}

const prefetchers = new Set<() => Promise<unknown>>();
const prefetchedInFlight = new WeakSet<() => Promise<unknown>>();
const prefetchedDone = new WeakSet<() => Promise<unknown>>();
const GIVE_UP_AFTER_TRIES = 3;
const MAX_PREFETCH_CONCURRENCY = 2;
let prefetchPumpRunning = false;

function shouldSkipBackgroundPrefetch(): boolean {
  if (typeof document !== 'undefined' && document.hidden) return true;
  if (typeof navigator !== 'undefined') {
    const conn = (navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }).connection;
    if (conn?.saveData) return true;
    if (conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') return true;
  }
  return false;
}

function scheduleIdleStep(cb: () => void, timeoutMs = 2000): void {
  if (typeof window === 'undefined') return;
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => cb(), { timeout: timeoutMs });
  } else {
    window.setTimeout(cb, 180);
  }
}

/**
 * 将模块加载函数加入空闲预取队列，按函数引用自动去重。
 */
export function registerPrefetcher(loader: () => Promise<unknown>): void {
  prefetchers.add(loader);
}

/**
 * 首屏用不到的界面（各种弹窗、战斗）不进首包：打开时按需加载，加载稍慢时展示友好的过渡卡片。
 * 进游戏后 prefetchLazyComponents 会在空闲时把唯一模块提前拉下来，真正点开时通常已经就绪。
 * 网络抖动导致加载失败时退避重试，不让整个游戏白屏；连续失败时提供“再试一次”与“刷新页面”。
 */
export function lazyComponent<P extends object>(
  load: () => Promise<React.ComponentType<P>>,
  options?: LazyComponentOptions,
): React.FC<P>;
export function lazyComponent<M, P extends object>(
  loadModule: () => Promise<M>,
  pick: (mod: M) => React.ComponentType<P>,
  options?: Omit<LazyComponentOptions, 'prefetch'>,
): React.FC<P>;
export function lazyComponent<M, P extends object>(
  loadOrModule: (() => Promise<React.ComponentType<P>>) | (() => Promise<M>),
  pickOrOptions?: ((mod: M) => React.ComponentType<P>) | LazyComponentOptions,
  maybeOptions?: Omit<LazyComponentOptions, 'prefetch'>,
): React.FC<P> {
  const isModulePicker = typeof pickOrOptions === 'function';
  const options: LazyComponentOptions = isModulePicker
    ? (maybeOptions ?? {})
    : (pickOrOptions ?? {});
  const load: () => Promise<React.ComponentType<P>> = isModulePicker
    ? () => (loadOrModule as () => Promise<M>)().then(pickOrOptions)
    : (loadOrModule as () => Promise<React.ComponentType<P>>);

  const showOverlay = options.overlay ?? true;
  const loadingLabel = options.label ?? '正在打开…';
  const loadingSublabel = options.sublabel ?? '马上就好哦';
  const delayMs = options.delayMs ?? 120;

  let loaded: React.ComponentType<P> | null = null;
  let pending: Promise<React.ComponentType<P>> | null = null;

  const loadOnce = (): Promise<React.ComponentType<P>> => {
    if (loaded) return Promise.resolve(loaded);
    if (!pending) {
      pending = load().then(
        (component) => {
          loaded = component;
          return component;
        },
        (err: unknown) => {
          pending = null;
          throw err;
        },
      );
    }
    return pending;
  };

  if (options.prefetchMode !== 'ondemand') {
    const prefetcher: () => Promise<unknown> = isModulePicker
      ? (loadOrModule as () => Promise<unknown>)
      : (options.prefetch ?? loadOnce);
    registerPrefetcher(prefetcher);
  }

  const Lazy: React.FC<P> = (props) => {
    const [, setReady] = useState(0);
    const [failed, setFailed] = useState(false);
    const [retryTick, setRetryTick] = useState(0);

    useEffect(() => {
      if (loaded) return undefined;
      let alive = true;
      let timer: number | undefined;
      const attempt = (tries: number) => {
        loadOnce().then(
          () => {
            if (alive) setReady((n) => n + 1);
          },
          () => {
            if (!alive) return;
            if (tries + 1 >= GIVE_UP_AFTER_TRIES) {
              setFailed(true);
              return;
            }
            timer = window.setTimeout(() => attempt(tries + 1), Math.min(8000, 1000 * 2 ** tries));
          },
        );
      };
      attempt(0);
      return () => {
        alive = false;
        if (timer !== undefined) window.clearTimeout(timer);
      };
    }, [retryTick]);

    const Component = loaded;
    if (Component) return <Component {...props} />;

    const maybeOnClose =
      'onClose' in props && typeof (props as { onClose?: unknown }).onClose === 'function'
        ? (props as { onClose: () => void }).onClose
        : undefined;

    if (!failed) {
      if (!showOverlay) return null;
      return (
        <LazyModalLoadingOverlay
          label={loadingLabel}
          sublabel={loadingSublabel}
          delayMs={delayMs}
          onCancel={maybeOnClose}
        />
      );
    }

    return (
      <div className="fux-lazy-backdrop" role="alertdialog" aria-label="界面暂时没打开">
        <div
          className="fux-lazy-card"
          style={{ flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 12, maxWidth: 340 }}
        >
          <div className="fux-lazy-copy" style={{ alignItems: 'center' }}>
            <div className="fux-lazy-title">这个界面暂时没打开</div>
            <div className="fux-lazy-sub">网络有点慢，或趣丸岛刚刚更新过哦</div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="flash-btn-primary"
              onClick={() => {
                setFailed(false);
                setRetryTick((n) => n + 1);
              }}
              style={{ padding: '6px 18px', fontSize: 13 }}
            >
              再试一次
            </button>
            <button
              type="button"
              className="flash-btn-secondary"
              onClick={() => window.location.reload()}
              style={{ padding: '6px 16px', fontSize: 13 }}
            >
              刷新页面
            </button>
            {maybeOnClose && (
              <button
                type="button"
                className="fux-lazy-cancel"
                onClick={maybeOnClose}
                style={{ marginLeft: 0 }}
              >
                先逛逛
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };
  return Lazy;
}

export function prefetchLazyComponents(): void {
  if (prefetchPumpRunning || shouldSkipBackgroundPrefetch()) return;
  const queue = Array.from(prefetchers).filter(
    (fn) => !prefetchedDone.has(fn) && !prefetchedInFlight.has(fn),
  );
  if (queue.length === 0) return;

  prefetchPumpRunning = true;
  let cursor = 0;
  let inFlight = 0;

  const pump = () => {
    if (shouldSkipBackgroundPrefetch()) {
      prefetchPumpRunning = false;
      return;
    }
    while (inFlight < MAX_PREFETCH_CONCURRENCY && cursor < queue.length) {
      const fn = queue[cursor++];
      if (prefetchedDone.has(fn) || prefetchedInFlight.has(fn)) continue;
      prefetchedInFlight.add(fn);
      inFlight += 1;
      fn()
        .then(() => {
          prefetchedDone.add(fn);
        })
        .catch(() => {
          // 打开或下次空闲时会再试
        })
        .finally(() => {
          prefetchedInFlight.delete(fn);
          inFlight -= 1;
          if (cursor < queue.length) {
            scheduleIdleStep(pump, 1500);
          } else if (inFlight === 0) {
            prefetchPumpRunning = false;
          }
        });
    }
    if (inFlight === 0 && cursor >= queue.length) {
      prefetchPumpRunning = false;
    }
  };

  scheduleIdleStep(pump, 1500);
}
