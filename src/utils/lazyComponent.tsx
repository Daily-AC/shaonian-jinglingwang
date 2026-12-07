import React, { useEffect, useState } from 'react';

const prefetchers: Array<() => Promise<unknown>> = [];
const GIVE_UP_AFTER_TRIES = 3;

/**
 * 首屏用不到的界面（各种弹窗、战斗）不进首包：打开时才加载，加载中先不画。
 * 进游戏后 prefetchLazyComponents 会在空闲时把它们提前拉下来，真正点开时通常已经就绪。
 * 网络抖动导致加载失败时退避重试，不让整个游戏白屏；连续失败（多半是游戏刚更新、旧文件已经没了）就请玩家刷新。
 */
export function lazyComponent<P extends object>(
  load: () => Promise<React.ComponentType<P>>,
): React.FC<P> {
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
  prefetchers.push(loadOnce);

  const Lazy: React.FC<P> = (props) => {
    const [, setReady] = useState(0);
    const [failed, setFailed] = useState(false);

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
    }, []);

    const Component = loaded;
    if (Component) return <Component {...props} />;
    if (!failed) return null;
    return (
      <div
        role="alertdialog"
        aria-label="需要刷新"
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 400,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 14,
          background: 'rgba(30, 7, 2, 0.82)',
          color: '#FFF6C8',
          fontWeight: 700,
          fontSize: 15,
        }}
      >
        <div>游戏刚更新过，刷新一下就好</div>
        <button
          type="button"
          className="flash-btn-primary"
          onClick={() => window.location.reload()}
          style={{ padding: '8px 26px' }}
        >
          刷新
        </button>
      </div>
    );
  };
  return Lazy;
}

export function prefetchLazyComponents(): void {
  for (const prefetch of prefetchers) {
    prefetch().catch(() => {
      // 打开时会再试
    });
  }
}
