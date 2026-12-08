import React from 'react';
import { GhibliFrame, ItemSpriteIcon } from '../../components/FlashChrome.tsx';
import { HandPaintedIcon } from '../../components/Icons.tsx';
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

/** Thick-inked hand-painted gift box glyph for the catch-up shortcut button. */
const HandGiftGlyph: React.FC<{ size?: number }> = ({ size = 17 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    aria-hidden="true"
    style={{ flexShrink: 0, display: 'inline-block', verticalAlign: 'middle' }}
  >
    <rect x="4" y="10" width="16" height="10.5" rx="2.2" fill="#E84A2E" stroke="#1E0B03" strokeWidth="2.1" />
    <rect x="2.8" y="7" width="18.4" height="4.2" rx="1.6" fill="#FF6B4E" stroke="#1E0B03" strokeWidth="2.1" />
    <rect x="10.4" y="7" width="3.2" height="13.5" fill="#FFE66D" stroke="#1E0B03" strokeWidth="1.6" />
    <path
      d="M12 7C9.5 7 7 5.8 7.4 4.1C7.8 2.6 10.2 3.2 12 7ZM12 7C14.5 7 17 5.8 16.6 4.1C16.2 2.6 13.8 3.2 12 7Z"
      fill="#FFE66D"
      stroke="#1E0B03"
      strokeWidth="1.9"
      strokeLinejoin="round"
    />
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
    <GhibliFrame variant="wood_parchment" showRivets className="quota-gh-cal-frame" style={style}>
      <div className="quota-gh-cal-head">
        <span className="quota-gh-cal-title">
          <HandPaintedIcon name="calendar" size={22} />
          <span>趣丸岛日历</span>
        </span>
        <span className="quota-gh-cal-date-tag quota-gh-tabular">
          <HandPaintedIcon name="sun" size={16} />
          <span>{fullDate}</span>
        </span>
      </div>

      <div className="quota-gh-cal-paper">
        <div className="quota-gh-cal-main">
          <div className="quota-gh-cal-clock-card" aria-live="off">
            <HandPaintedIcon name="sunrise" size={28} />
            <div className="quota-gh-cal-clock-text">
              <span className="quota-gh-cal-clock-label">距离明天刷新</span>
              <span className="quota-gh-cal-clock-value quota-gh-tabular">{countdownText}</span>
            </div>
          </div>

          {(doubleGrowthActive ||
            typeof voucherBalance === 'number' ||
            (hasUnclaimedCatchupMail && onOpenCatchupMail)) && (
            <div className="quota-gh-cal-badges">
              {doubleGrowthActive && (
                <span className="quota-gh-cal-blessing">
                  <HandPaintedIcon name="star" size={18} color="#FFF8D2" />
                  <span>双倍成长开启中！</span>
                  {blessingLeft && (
                    <span className="quota-gh-cal-blessing-sub quota-gh-tabular">
                      {blessingLeft}
                    </span>
                  )}
                </span>
              )}

              {typeof voucherBalance === 'number' && (
                <span className="quota-gh-cal-voucher quota-gh-tabular">
                  <ItemSpriteIcon itemId="restore_card" size={24} alt="重置券" />
                  <span>重置券 {voucherBalance} 张</span>
                </span>
              )}

              {hasUnclaimedCatchupMail && onOpenCatchupMail && (
                <button
                  type="button"
                  className="quota-gh-cal-gift-btn"
                  onClick={() => {
                    audio.playSfx('cardSnap');
                    onOpenCatchupMail();
                  }}
                >
                  <HandGiftGlyph size={18} />
                  <span>领冒险礼物！</span>
                </button>
              )}
            </div>
          )}
        </div>

        <p className="quota-gh-cal-note">
          {offlineHint
            ? '登录后就能看到今天的活动次数和重置券啦~'
            : '每天零点会自动刷新全岛次数，今天玩完明天还能继续玩！'}
        </p>
      </div>
    </GhibliFrame>
  );
};
