/**
 * V2 System Guard Overlays (Phase 0.3 — covers all 7 system states cleanly with ESC escape hatch,
 * WCAG focus trap, high-contrast disabled states, and zero legacy V1 UI dependencies).
 */

import React, { useRef } from 'react';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';

export type V2SystemGuardState =
  | { kind: 'none' }
  | {
      kind: 'sync_conflict';
      localUpdatedAt?: string;
      serverUpdatedAt?: string;
      onUseServer: () => void;
      onKeepLocal: () => void;
      onExportBackup?: () => void;
    }
  | {
      kind: 'session_kicked';
      reason?: string;
      onReconnect: () => void;
      onBackLogin: () => void;
    }
  | {
      kind: 'mandatory_update';
      serverBuildId?: string;
      onReload: () => void;
    }
  | {
      kind: 'reward_celebration';
      title: string;
      items: ReadonlyArray<{ label: string; count?: number }>;
      onDismiss: () => void;
    };

export interface V2SystemBannerProps {
  offlineMessage?: string | null;
  onRetryOnline?: () => void;
  duelInvite?: {
    fromNickname: string;
    roomCode?: string;
    onAccept: () => void;
    onDismiss: () => void;
  } | null;
  lazyLoadingLabel?: string | null;
  guard: V2SystemGuardState;
}

export const V2SystemGuards: React.FC<V2SystemBannerProps> = ({
  offlineMessage,
  onRetryOnline,
  duelInvite,
  lazyLoadingLabel,
  guard,
}) => {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const isModalOpen = guard.kind !== 'none';
  const canEscDismiss = guard.kind === 'reward_celebration';

  useV2FocusTrap(dialogRef, isModalOpen);
  useV2EscapeHatch(
    'v2_system_guard',
    canEscDismiss,
    () => {
      if (guard.kind === 'reward_celebration') guard.onDismiss();
    },
    90,
  );

  return (
    <>
      {offlineMessage && (
        <div className="v2-top-banner v2-top-banner--offline" role="status" aria-live="polite">
          <span>{offlineMessage}</span>
          {onRetryOnline && (
            <button type="button" className="v2-banner-btn" onClick={onRetryOnline}>
              重试连接
            </button>
          )}
        </div>
      )}

      {!offlineMessage && duelInvite && (
        <div className="v2-top-banner" role="status" aria-live="polite">
          <span>
            「{duelInvite.fromNickname}」邀请切磋
            {duelInvite.roomCode ? ` · 房号 ${duelInvite.roomCode}` : ''}
          </span>
          <button type="button" className="v2-banner-btn" onClick={duelInvite.onAccept}>
            前往对战
          </button>
          <button
            type="button"
            className="v2-banner-close"
            aria-label="忽略约战邀请"
            onClick={duelInvite.onDismiss}
          >
            关闭
          </button>
        </div>
      )}

      {lazyLoadingLabel && (
        <div className="v2-lazy-pill" role="status" aria-live="polite">
          <span className="v2-spinner" aria-hidden="true" />
          <span>{lazyLoadingLabel}</span>
        </div>
      )}

      {guard.kind === 'sync_conflict' && (
        <div className="v2-guard-backdrop" role="dialog" aria-modal="true" aria-label="存档同步冲突">
          <div ref={dialogRef} className="v2-guard-dialog">
            <div className="v2-guard-kicker">存档保护</div>
            <h2 className="v2-guard-title">检测到云端进度更新</h2>
            <p className="v2-guard-body">
              另一台设备或窗口已更新了本槽位进度。为防止覆盖数据，请选择要保留的版本：
              {guard.serverUpdatedAt ? `（云端时间：${guard.serverUpdatedAt}）` : ''}
            </p>
            <div className="v2-guard-actions">
              {guard.onExportBackup && (
                <button type="button" className="v2-btn v2-btn--secondary" onClick={guard.onExportBackup}>
                  导出本地备份
                </button>
              )}
              <button type="button" className="v2-btn v2-btn--secondary" onClick={guard.onKeepLocal}>
                继续用本地
              </button>
              <button
                type="button"
                data-v2-autofocus="true"
                className="v2-btn v2-btn--primary"
                onClick={guard.onUseServer}
              >
                载入云端最新
              </button>
            </div>
          </div>
        </div>
      )}

      {guard.kind === 'session_kicked' && (
        <div className="v2-guard-backdrop" role="dialog" aria-modal="true" aria-label="账号已在别处登录">
          <div ref={dialogRef} className="v2-guard-dialog">
            <div className="v2-guard-kicker">连接中断</div>
            <h2 className="v2-guard-title">账号已在另一处登录</h2>
            <p className="v2-guard-body">
              {guard.reason || '当前窗口已暂停联网同步，避免双端同时写入损坏存档。'}
            </p>
            <div className="v2-guard-actions">
              <button type="button" className="v2-btn v2-btn--secondary" onClick={guard.onBackLogin}>
                返回登录页
              </button>
              <button
                type="button"
                data-v2-autofocus="true"
                className="v2-btn v2-btn--primary"
                onClick={guard.onReconnect}
              >
                在此处重新接管
              </button>
            </div>
          </div>
        </div>
      )}

      {guard.kind === 'mandatory_update' && (
        <div className="v2-guard-backdrop" role="dialog" aria-modal="true" aria-label="发现新版本">
          <div ref={dialogRef} className="v2-guard-dialog">
            <div className="v2-guard-kicker">版本同步</div>
            <h2 className="v2-guard-title">游戏已发布新版本</h2>
            <p className="v2-guard-body">
              为保证存档与联机协议一致，请刷新页面载入最新版本
              {guard.serverBuildId ? `（${guard.serverBuildId}）` : ''}。
            </p>
            <div className="v2-guard-actions">
              <button
                type="button"
                data-v2-autofocus="true"
                className="v2-btn v2-btn--primary"
                onClick={guard.onReload}
              >
                立即刷新
              </button>
            </div>
          </div>
        </div>
      )}

      {guard.kind === 'reward_celebration' && (
        <div
          className="v2-guard-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={guard.title}
          onClick={(e) => {
            if (e.target === e.currentTarget) guard.onDismiss();
          }}
        >
          <div ref={dialogRef} className="v2-guard-dialog">
            <div className="v2-guard-kicker">获得奖励</div>
            <h2 className="v2-guard-title">{guard.title}</h2>
            <p className="v2-guard-body">
              {guard.items
                .map((it) => (it.count && it.count > 1 ? `${it.label} ×${it.count}` : it.label))
                .join(' · ')}
            </p>
            <div className="v2-guard-actions">
              <button
                type="button"
                data-v2-autofocus="true"
                className="v2-btn v2-btn--primary"
                onClick={guard.onDismiss}
              >
                收下（ESC）
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
