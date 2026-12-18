import React from 'react';
import { ItemSpriteIcon } from '../../components/FlashChrome.tsx';
import { HandPaintedIcon } from '../../components/Icons.tsx';
import { V2GameButton, V2PaperCard } from '../../v2/kit/V2SurfaceKit.tsx';
import { audio } from '../../engine/audio.ts';
import {
  formatCountdown,
  formatDoubleGrowthRemaining,
  formatIslandDate,
} from './quotaMeta.ts';
import '../../styles/quota-ghibli.css';

/** Thick-inked hand-painted pocket clock glyph matching Icons.tsx stroke style. */
const HandClockGlyph: React.FC<{ size?: number }> = ({ size = 16 }) => (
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

export interface QuotaCountdownPillProps {
  /** Authoritative date key `'YYYY-MM-DD'` (from `useQuotaState().displayDate`). */
  serverDate: string;
  /** Remaining milliseconds until next island midnight (`useQuotaState().displayResetInMs`). */
  resetInMs: number;
  /** Whether the 14-day double-growth blessing is currently active. */
  doubleGrowthActive?: boolean;
  /** Optional ISO expiry timestamp for double-growth blessing tooltip. */
  doubleGrowthUntil?: string | null;
  /** Optional server-adjusted clock ms for blessing duration formatting. */
  nowMs?: number;
  /** Compact mode hides the date text for tight modal footers. */
  compact?: boolean;
  /** Optional suffix hint, e.g. `'距离刷新'`. */
  resetLabel?: string;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Sunny Ghibli warm cream-and-wood countdown pill showing friendly island time
 * and a clear midnight refresh timer (plus golden star badge during double growth).
 */
export const QuotaCountdownPill: React.FC<QuotaCountdownPillProps> = ({
  serverDate,
  resetInMs,
  doubleGrowthActive = false,
  doubleGrowthUntil = null,
  nowMs,
  compact = false,
  resetLabel = '距离刷新',
  className = '',
  style,
}) => {
  const countdownText = formatCountdown(resetInMs);
  const dateText = formatIslandDate(serverDate, false);
  const fullDate = formatIslandDate(serverDate, true);
  const blessingLeft = doubleGrowthActive
    ? formatDoubleGrowthRemaining(doubleGrowthUntil, nowMs)
    : null;

  return (
    <span
      className={`quota-gh-pill${compact ? ' quota-gh-pill--compact' : ''}${className ? ` ${className}` : ''}`}
      style={style}
      title={`趣丸岛 ${fullDate} · ${resetLabel} ${countdownText}`}
    >
      {!compact && (
        <>
          <span className="quota-gh-pill-date quota-gh-tabular">
            <HandPaintedIcon name="sunrise" size={16} />
            <span>趣丸岛 {dateText}</span>
          </span>
          <span className="quota-gh-pill-dot" aria-hidden="true" />
        </>
      )}

      <span className="quota-gh-pill-reset">
        <HandClockGlyph size={15} />
        <span>{resetLabel}</span>
      </span>

      <span className="quota-gh-pill-clock quota-gh-tabular">{countdownText}</span>

      {doubleGrowthActive && (
        <span
          className="quota-gh-pill-star"
          title={blessingLeft ? `双倍成长开启中！（${blessingLeft}）` : '双倍成长开启中！'}
        >
          <HandPaintedIcon name="star" size={14} color="#FFF4B8" />
          <span>{compact ? '双倍成长！' : '双倍成长开启中！'}</span>
        </span>
      )}
    </span>
  );
};

export interface IslandCalendarWidgetProps {
  /** Authoritative date key `'YYYY-MM-DD'`. */
  serverDate: string;
  /** Remaining milliseconds until next island midnight. */
  resetInMs: number;
  /** Whether the double-growth blessing is currently active. */
  doubleGrowthActive?: boolean;
  /** ISO expiry timestamp for the double-growth blessing. */
  doubleGrowthUntil?: string | null;
  /** Server-adjusted current timestamp ms. */
  nowMs?: number;
  /** Player's remaining reset voucher balance (optional). */
  voucherBalance?: number;
  /** When `true`, renders a quick golden button to open the S0 catch-up mail modal. */
  hasUnclaimedCatchupMail?: boolean;
  onOpenCatchupMail?: () => void;
  /** Optional friendly note for offline / guest read-only display. */
  offlineHint?: boolean;
  style?: React.CSSProperties;
}

/**
 * Warm cedar-wood and cream-parchment sunny island calendar plaque.
 * Big kid-friendly typography, zero cramped sub-rows.
 */
export const IslandCalendarWidget: React.FC<IslandCalendarWidgetProps> = ({
  serverDate,
  resetInMs,
  doubleGrowthActive = false,
  doubleGrowthUntil = null,
  nowMs,
  voucherBalance,
  hasUnclaimedCatchupMail = false,
  onOpenCatchupMail,
  offlineHint = false,
  style,
}) => {
  const fullDate = formatIslandDate(serverDate, true);
  const countdownText = formatCountdown(resetInMs);
  const blessingLeft = doubleGrowthActive
    ? formatDoubleGrowthRemaining(doubleGrowthUntil, nowMs)
    : null;

  return (
    <div style={style}>
      <V2PaperCard
        heading={fullDate}
        illustration={<ItemSpriteIcon itemId="restore_card" size={84} alt="活动重置券" />}
        meta={[`距离零点刷新 ${countdownText}`, offlineHint ? '登录后可查看重置券' :
          typeof voucherBalance === 'number' ? `持有重置券 ${voucherBalance} 张` : undefined]}
        action={
          <>
            {doubleGrowthActive && (
              <span className="quota-gh-cal-blessing">
                <HandPaintedIcon name="star" size={18} color="#FFF8D2" />
                双倍成长开启中 {blessingLeft}
              </span>
            )}
            {hasUnclaimedCatchupMail && onOpenCatchupMail && (
              <V2GameButton onClick={() => {
                audio.playSfx('cardSnap');
                onOpenCatchupMail();
              }}>领冒险礼物！</V2GameButton>
            )}
          </>
        }
      />
    </div>
  );
};
