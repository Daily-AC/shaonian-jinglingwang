import React, { useState } from 'react';
import type {
  QuotaActivityKey,
  QuotaActivityState,
  QuotaBatchCount,
} from '../../../shared/protocol.ts';
import { ItemSpriteIcon } from '../../components/FlashChrome.tsx';
import { HandPaintedIcon } from '../../components/Icons.tsx';
import { audio } from '../../engine/audio.ts';
import {
  QUOTA_ACTIVITY_LABELS,
  QUOTA_BATCH_OPTIONS,
  formatCountdown,
  getPeriodLabel,
  getPeriodResetHint,
} from './quotaMeta.ts';
import type { QuotaHitPayload } from './useQuotaState.ts';
import '../../styles/quota-ghibli.css';

/** Thick-inked pocket clock glyph for countdown chips. */
const ResetClockGlyph: React.FC<{ size?: number }> = ({ size = 15 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    aria-hidden="true"
    style={{ flexShrink: 0, display: 'inline-block', verticalAlign: 'middle' }}
  >
    <circle cx="12" cy="12.5" r="8.5" fill="#FFFDF2" stroke="#1E0B03" strokeWidth="2.2" />
    <path d="M9.5 2.5H14.5M12 2.5V4" stroke="#1E0B03" strokeWidth="2.2" strokeLinecap="round" />
    <path
      d="M12 7.8V12.5L15.4 14.4"
      fill="none"
      stroke="#C26B10"
      strokeWidth="2.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="12" cy="12.5" r="1.4" fill="#1E0B03" />
  </svg>
);

export interface QuotaStatusBarProps {
  /** Authoritative activity quota state, or `null` while loading/offline. */
  activity: QuotaActivityState | null;
  /** Optional activity key fallback when `activity` is `null`. */
  activityKey?: QuotaActivityKey;
  /** Optional custom Chinese label overriding the default activity name. */
  label?: string;
  /** Optional ticking countdown in ms to show next reset right in the bar. */
  resetInMs?: number;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Clean warm parchment strip showing a big remaining-count pill,
 * a rounded segmented/smooth meadow-green or warm-gold progress bar,
 * and a clear reset countdown (`距离刷新 xx:xx:xx`).
 */
export const QuotaStatusBar: React.FC<QuotaStatusBarProps> = ({
  activity,
  activityKey,
  label,
  resetInMs,
  className = '',
  style,
}) => {
  const resolvedKey = activity?.activityKey ?? activityKey;
  const displayName = label ?? (resolvedKey ? QUOTA_ACTIVITY_LABELS[resolvedKey] : '活动次数');

  if (!activity) {
    return (
      <div className={`quota-gh-status${className ? ` ${className}` : ''}`} style={style}>
        <div className="quota-gh-status-top">
          <span className="quota-gh-status-left">
            <span className="quota-gh-status-name">
              <HandPaintedIcon name="sparkle" size={18} />
              <span>{displayName}</span>
            </span>
            <span className="quota-gh-status-pill quota-gh-status-pill--guest">
              登录后同步今日次数
            </span>
          </span>

          {typeof resetInMs === 'number' && (
            <span className="quota-gh-status-reset quota-gh-tabular">
              <ResetClockGlyph size={15} />
              <span>距离刷新</span>
              <span className="quota-gh-status-timer">{formatCountdown(resetInMs)}</span>
            </span>
          )}
        </div>
      </div>
    );
  }

  const isUnlimited = activity.mode === 'unlimited' || activity.remaining === null;
  const limit = Math.max(0, activity.limit ?? 0);
  const remaining = Math.max(0, activity.remaining ?? 0);
  const isExhausted = !isUnlimited && remaining <= 0;
  const ratio = !isUnlimited && limit > 0 ? Math.min(1, remaining / limit) : 1;
  const isLow = !isUnlimited && !isExhausted && ratio <= 0.35;
  const hasBonus = !isUnlimited && limit > 0 && remaining > limit;
  const periodLabel = getPeriodLabel(activity.mode);
  const resetHint = getPeriodResetHint(activity.mode);
  const showLiveTimer = activity.mode === 'daily_cap' && typeof resetInMs === 'number';
  const useSegments = !isUnlimited && limit > 0 && limit <= 10;

  return (
    <div
      className={`quota-gh-status${isExhausted ? ' quota-gh-status--exhausted' : ''}${className ? ` ${className}` : ''}`}
      style={style}
    >
      <div className="quota-gh-status-top">
        <span className="quota-gh-status-left">
          <span className="quota-gh-status-name">
            <HandPaintedIcon
              name={isUnlimited ? 'star' : isExhausted ? 'moon' : 'sun'}
              size={18}
            />
            <span>{displayName}</span>
          </span>

          {isUnlimited ? (
            <span className="quota-gh-status-pill quota-gh-status-pill--unlimited">
              <HandPaintedIcon name="sparkle" size={15} color="#FFF8B8" />
              <span>不限次数畅玩！</span>
            </span>
          ) : isExhausted ? (
            <span className="quota-gh-status-pill quota-gh-status-pill--empty quota-gh-tabular">
              <span>{periodLabel}玩完啦</span>
              <span className="quota-gh-status-num">0 / {limit} 次</span>
            </span>
          ) : (
            <span
              className={`quota-gh-status-pill ${isLow ? 'quota-gh-status-pill--low' : 'quota-gh-status-pill--ok'} quota-gh-tabular`}
            >
              <span>{periodLabel}还能玩</span>
              <span className="quota-gh-status-num">
                {remaining} / {limit}
              </span>
              <span>次</span>
            </span>
          )}
        </span>

        <span className="quota-gh-status-reset quota-gh-tabular">
          <ResetClockGlyph size={15} />
          {showLiveTimer ? (
            <>
              <span>距离刷新</span>
              <span className="quota-gh-status-timer">{formatCountdown(resetInMs)}</span>
            </>
          ) : (
            <span>{activity.mode === 'unlimited' ? '随时都能玩' : resetHint}</span>
          )}
        </span>
      </div>

      {!isUnlimited && limit > 0 && (
        <div
          className="quota-gh-bar-row"
          role="progressbar"
          aria-label={`${displayName}${periodLabel}剩余次数`}
          aria-valuemin={0}
          aria-valuemax={limit}
          aria-valuenow={Math.min(remaining, limit)}
        >
          {useSegments ? (
            <div className="quota-gh-bar-segments">
              {Array.from({ length: limit }, (_, idx) => {
                const filled = idx < remaining;
                const fillMod = !filled
                  ? ''
                  : isLow
                    ? ' quota-gh-bar-seg--gold'
                    : ' quota-gh-bar-seg--meadow';
                return <span key={idx} className={`quota-gh-bar-seg${fillMod}`} />;
              })}
            </div>
          ) : (
            <div className="quota-gh-bar-track">
              <div
                className={`quota-gh-bar-fill ${
                  hasBonus
                    ? 'quota-gh-bar-fill--bonus'
                    : isLow
                      ? 'quota-gh-bar-fill--gold'
                      : 'quota-gh-bar-fill--meadow'
                }`}
                style={{ width: `${Math.round(ratio * 100)}%` }}
              />
            </div>
          )}

          {activity.voucherUsed > 0 && (
            <span className="quota-gh-bar-used-tag quota-gh-tabular">
              已用券 {activity.voucherUsed} 张
            </span>
          )}
        </div>
      )}
    </div>
  );
};

export interface BatchVoucherBarProps {
  /** Authoritative activity quota state. */
  activity: QuotaActivityState | null;
  /** Player's current reset voucher balance. */
  voucherBalance: number;
  /** Async handler invoked when the player chooses a valid `QuotaBatchCount` (`1 | 10 | 50`). */
  onUseBatch: (activityKey: QuotaActivityKey, count: QuotaBatchCount) => Promise<unknown> | void;
  /** Telemetry callback emitted when player lacks enough vouchers or voucher use is unavailable. */
  onQuotaHit?: (payload: QuotaHitPayload) => void;
  /** Optional toast/status callback for user feedback messages. */
  onMessage?: (msg: string) => void;
  /** Disables action buttons while a request is already in flight. */
  busy?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Cheerful tactile gold batch-voucher bar (`×1 / ×10 / ×50`, matching backend `QuotaBatchCount`).
 * Uses unmistakable recessed silver disabled styling when out of vouchers, while still showing
 * a friendly hint and reporting telemetry if tapped.
 */
export const BatchVoucherBar: React.FC<BatchVoucherBarProps> = ({
  activity,
  voucherBalance,
  onUseBatch,
  onQuotaHit,
  onMessage,
  busy = false,
  className = '',
  style,
}) => {
  const [inlineHint, setInlineHint] = useState<string | null>(null);

  if (!activity) {
    return null;
  }

  if (activity.mode === 'unlimited') {
    return (
      <div className={`quota-gh-voucher${className ? ` ${className}` : ''}`} style={style}>
        <span className="quota-gh-voucher-info quota-gh-tabular">
          <ItemSpriteIcon itemId="restore_card" size={28} alt="活动重置券" />
          <span>重置券</span>
          <span className="quota-gh-voucher-count">{voucherBalance}</span>
          <span>张</span>
        </span>
        <span className="quota-gh-voucher-free-tag">
          <HandPaintedIcon name="check" size={14} color="#2A7A10" />
          <span>现在不限次，不用花券哦~</span>
        </span>
      </div>
    );
  }

  const unitCost = Math.max(1, activity.voucherCost);

  const handleClick = (count: QuotaBatchCount) => {
    if (busy) return;
    if (!activity.allowVoucher) {
      const msg = '这个活动暂时不能用券，等明天零点刷新吧~';
      setInlineHint(msg);
      onMessage?.(msg);
      onQuotaHit?.({
        activityKey: activity.activityKey,
        reason: 'voucher_disabled',
        requestedCount: count,
        remaining: activity.remaining,
        voucherBalance,
      });
      return;
    }

    const totalCost = count * unitCost;
    if (voucherBalance < totalCost) {
      const needMore = totalCost - voucherBalance;
      const msg = `重置券不够啦！加 ${count} 次要 ${totalCost} 张，还差 ${needMore} 张哦~`;
      setInlineHint(msg);
      onMessage?.(msg);
      onQuotaHit?.({
        activityKey: activity.activityKey,
        reason: 'insufficient_vouchers',
        requestedCount: count,
        remaining: activity.remaining,
        voucherBalance,
      });
      return;
    }

    audio.playSfx('cardSnap');
    setInlineHint(null);
    void onUseBatch(activity.activityKey, count);
  };

  return (
    <div className={`quota-gh-voucher${className ? ` ${className}` : ''}`} style={style}>
      <span className="quota-gh-voucher-info quota-gh-tabular">
        <ItemSpriteIcon itemId="restore_card" size={28} alt="活动重置券" />
        <span>用券连刷 · 剩余</span>
        <span className="quota-gh-voucher-count">{voucherBalance}</span>
        <span>张</span>
        {unitCost > 1 && <span className="quota-gh-voucher-sub">（每次 {unitCost} 张）</span>}
      </span>

      <div className="quota-gh-voucher-actions">
        {QUOTA_BATCH_OPTIONS.map((count) => {
          const totalCost = count * unitCost;
          const canAfford = activity.allowVoucher && voucherBalance >= totalCost;
          const btnClasses = [
            'quota-gh-voucher-btn',
            'quota-gh-tabular',
            count === 1 ? 'quota-gh-voucher-btn--single' : '',
            !canAfford ? 'quota-gh-voucher-btn--unavailable' : '',
          ]
            .filter(Boolean)
            .join(' ');

          return (
            <button
              key={count}
              type="button"
              className={btnClasses}
              disabled={busy}
              aria-disabled={busy || !canAfford}
              onClick={() => handleClick(count)}
              title={
                !activity.allowVoucher
                  ? '这个活动暂时不能用券'
                  : canAfford
                    ? `花 ${totalCost} 张重置券，立刻加 ${count} 次！`
                    : `需要 ${totalCost} 张重置券（当前只有 ${voucherBalance} 张）`
              }
            >
              <span>×{count} {count === 1 ? '加次' : '连刷'}</span>
              {unitCost > 1 && <span className="quota-gh-voucher-cost">{totalCost}券</span>}
            </button>
          );
        })}
      </div>

      {inlineHint && (
        <div className="quota-gh-voucher-feedback" role="status">
          <HandPaintedIcon name="warningSign" size={16} />
          <span>{inlineHint}</span>
        </div>
      )}
    </div>
  );
};
