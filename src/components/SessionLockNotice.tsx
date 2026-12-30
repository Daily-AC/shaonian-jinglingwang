import React, { useRef, useState } from 'react';
import { HandPaintedIcon } from './Icons.tsx';

export interface SessionLockState {
  kind: 'account_replaced' | 'tab_superseded' | 'slot_retired' | 'unconfirmed';
  message: string;
}

interface Props {
  lock: SessionLockState;
  online: boolean;
  onReselect: () => Promise<void>;
  onRelogin: () => void;
  onReload: () => void;
}

export function SessionLockNotice({ lock, online, onReselect, onRelogin, onReload }: Props) {
  const retired = lock.kind === 'slot_retired';
  const replaced = lock.kind === 'account_replaced';
  const superseded = lock.kind === 'tab_superseded';
  const pending = useRef(false);
  const [phase, setPhase] = useState<'ready' | 'checking' | 'retry'>('ready');

  const reselect = async () => {
    if (pending.current) return;
    pending.current = true;
    setPhase('checking');
    try {
      await onReselect();
      setPhase('ready');
    } catch {
      setPhase('retry');
    } finally {
      pending.current = false;
    }
  };

  const description = replaced
    ? '你的账号刚刚在另一台设备登录，当前连接已自动断开，以保护你的冒险进度不被覆盖。'
    : superseded
      ? '你已在另一个浏览器标签页打开了《少年精灵王》。为了防止进度冲突，当前页面已暂停保存。'
      : lock.message;
  const action = replaced ? onRelogin : superseded ? onReload : retired ? reselect : onReselect;
  const checking = retired && phase === 'checking';
  const hint = !online ? '网络已断开，连上后再试。'
    : phase === 'retry' ? '暂时没读到角色，请再试。' : null;
  return (
    <div
      className="sguard-gh-scrim sguard-gh-scrim--lock"
      data-viewport={retired || undefined}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="sguard-lock-title"
      aria-describedby="sguard-lock-desc"
    >
      <div className="sguard-gh-frame">
        <span className="sguard-gh-rivet sguard-gh-rivet--tl" aria-hidden="true" />
        <span className="sguard-gh-rivet sguard-gh-rivet--tr" aria-hidden="true" />
        <span className="sguard-gh-rivet sguard-gh-rivet--bl" aria-hidden="true" />
        <span className="sguard-gh-rivet sguard-gh-rivet--br" aria-hidden="true" />
        <div className={`sguard-gh-header ${replaced ? 'sguard-gh-header--replaced' : 'sguard-gh-header--tab'}`}>
          <span className="sguard-gh-emblem" aria-hidden="true">
            <HandPaintedIcon name="warningSign" size={19} color="#2B1002" />
          </span>
          <h2 id="sguard-lock-title" className="sguard-gh-title">
            {lock.kind === 'unconfirmed' ? '请核对冒险进度' : retired ? '角色已变更'
              : replaced ? '账号已在别处登录' : '已在其他页面打开'}
          </h2>
        </div>
        <div className="sguard-gh-parchment">
          <p id="sguard-lock-desc" className="sguard-gh-body">
            {retired ? description.split('，').map((part, i, parts) => (
              <span key={i}>{part}{i < parts.length - 1 && '，'}</span>
            )) : description}
          </p>
          {retired && hint && <p role="status" className="sguard-gh-body">{hint}</p>}
          <div className="sguard-gh-actions">
            <button
              type="button"
              className="sguard-gh-cta sguard-gh-cta--gold"
              autoFocus={retired}
              aria-disabled={checking || undefined}
              onKeyDown={retired ? event => {
                if (event.key === 'Tab' || (event.repeat && (event.key === 'Enter' || event.key === ' '))) {
                  event.preventDefault();
                }
              } : undefined}
              onClick={action}
            >
              <HandPaintedIcon name={superseded ? 'refresh' : 'exitDoor'} size={18} color="#2B1002" />
              <span>{replaced ? '重新登录' : superseded ? '切回此页并重新加载'
                : checking ? '正在读取角色…' : '重新选择训练师'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
