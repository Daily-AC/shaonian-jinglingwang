import React from 'react';
import type { S0CatchupMailPayload } from '../../../shared/protocol.ts';
import { ItemSpriteIcon, UiIcon, UnifiedModal } from '../../components/FlashChrome.tsx';
import { HandPaintedIcon } from '../../components/Icons.tsx';
import { InlineSpinner } from '../../components/InlineSpinner.tsx';
import { audio } from '../../engine/audio.ts';
import { formatDoubleGrowthRemaining, formatIslandDate } from './quotaMeta.ts';
import '../../styles/quota-ghibli.css';

const DEFAULT_FRIENDLY_LETTER = '欢迎回到趣丸岛！这是送给你的冒险补给礼物~';
const DEFAULT_SAFE_NOTE = '你以前的精灵、珍珠和背包道具全部完整保留，放心冒险吧！';

/** Illustrated scalloped crimson-gold (or meadow-green claimed) wax seal badge. */
const WaxSealEmblem: React.FC<{ claimed?: boolean; size?: number }> = ({
  claimed = false,
  size = 64,
}) => {
  const outerFill = claimed ? '#3C9E18' : '#C72B1C';
  const rimStroke = '#1E0B03';
  const innerRing = claimed ? '#D8FFAE' : '#FFE07A';
  const emblemFill = claimed ? '#F2FFE0' : '#FFF1A6';
  const emblemStroke = claimed ? '#164A06' : '#5E1108';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
      style={{ flexShrink: 0, display: 'block' }}
    >
      {/* Trailing silk ribbons behind seal */}
      <polygon
        points="21,44 12,61 21,57 27,62 31,46"
        fill={claimed ? '#2E7E12' : '#961C10'}
        stroke={rimStroke}
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <polygon
        points="43,44 52,61 43,57 37,62 33,46"
        fill={claimed ? '#48B820' : '#D93B28'}
        stroke={rimStroke}
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      {/* Scalloped wax body */}
      <circle cx="32" cy="29" r="23" fill={outerFill} stroke={rimStroke} strokeWidth="2.8" />
      <circle cx="32" cy="29" r="18.2" fill="none" stroke={innerRing} strokeWidth="2.2" />
      <circle
        cx="32"
        cy="29"
        r="14.5"
        fill={claimed ? '#2A7A10' : '#9F1F12'}
        stroke={innerRing}
        strokeWidth="1.2"
        opacity="0.72"
      />
      {/* Glossy top-left wax highlight */}
      <ellipse
        cx="23"
        cy="19"
        rx="5.5"
        ry="2.8"
        transform="rotate(-32 23 19)"
        fill="#FFFFFF"
        opacity="0.34"
      />
      {claimed ? (
        <path
          d="M23 29.5L29.5 36L41.5 22.5"
          fill="none"
          stroke={emblemFill}
          strokeWidth="4.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <polygon
          points="32,16.5 35.6,24.2 44,25.2 37.8,31 39.4,39.3 32,35.2 24.6,39.3 26.2,31 20,25.2 28.4,24.2"
          fill={emblemFill}
          stroke={emblemStroke}
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
};

/** Thick-inked gift box emblem for the big golden CTA button. */
const GiftBoxEmblem: React.FC<{ size?: number }> = ({ size = 22 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    aria-hidden="true"
    style={{ flexShrink: 0, display: 'inline-block' }}
  >
    <rect x="4" y="10" width="16" height="10.5" rx="2.2" fill="#E84A2E" stroke="#1E0B03" strokeWidth="2.1" />
    <rect x="2.8" y="7" width="18.4" height="4.2" rx="1.6" fill="#FF6B4E" stroke="#1E0B03" strokeWidth="2.1" />
    <rect x="10.4" y="7" width="3.2" height="13.5" fill="#FFF2A8" stroke="#1E0B03" strokeWidth="1.6" />
    <path
      d="M12 7C9.5 7 7 5.8 7.4 4.1C7.8 2.6 10.2 3.2 12 7ZM12 7C14.5 7 17 5.8 16.6 4.1C16.2 2.6 13.8 3.2 12 7Z"
      fill="#FFF2A8"
      stroke="#1E0B03"
      strokeWidth="1.9"
      strokeLinejoin="round"
    />
  </svg>
);

export interface S0CatchupMailCardProps {
  mail: S0CatchupMailPayload;
  claiming?: boolean;
  onOpen?: () => void;
  onClaim?: () => Promise<unknown> | void;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Warm illustrated welcome-back gift postcard for MailboxModal or daily hubs.
 * High-contrast dark ink on cream parchment, large readable badges (≥ 12.5px).
 */
export const S0CatchupMailCard: React.FC<S0CatchupMailCardProps> = ({
  mail,
  claiming = false,
  onOpen,
  onClaim,
  className = '',
  style,
}) => {
  return (
    <div
      className={`quota-gh-card${mail.claimed ? ' quota-gh-card--claimed' : ''}${className ? ` ${className}` : ''}`}
      style={style}
    >
      <div
        className={`quota-gh-ribbon${mail.claimed ? ' quota-gh-ribbon--claimed' : ''}`}
        aria-hidden="true"
      />

      <div className="quota-gh-card-inner">
        <div className="quota-gh-card-head">
          <div className="quota-gh-card-title-wrap">
            <WaxSealEmblem claimed={mail.claimed} size={38} />
            <div className="quota-gh-card-titles">
              <span className="quota-gh-card-title">{mail.title}</span>
              <span className="quota-gh-card-sender quota-gh-tabular">
                趣丸岛冒险协会 · {formatIslandDate(mail.date, true)}
              </span>
            </div>
          </div>

          <span
            className={`quota-gh-card-tag ${mail.claimed ? 'quota-gh-card-tag--done' : 'quota-gh-card-tag--new'}`}
          >
            {mail.claimed ? '已领完 ✓' : '有礼物！'}
          </span>
        </div>

        <div className="quota-gh-card-gifts quota-gh-tabular">
          <span className="quota-gh-card-gift-chip">
            <span className="quota-gh-card-gift-left">
              <ItemSpriteIcon itemId="restore_card" size={28} alt="活动重置券" />
              <span>活动重置券</span>
            </span>
            <span className="quota-gh-card-gift-qty">×{mail.voucherCount}</span>
          </span>

          <span className="quota-gh-card-gift-chip">
            <span className="quota-gh-card-gift-left">
              <UiIcon name="blessingStar" size={28} alt="双倍成长祝福" />
              <span>双倍成长</span>
            </span>
            <span className="quota-gh-card-gift-qty">{mail.doubleGrowthDays}天</span>
          </span>
        </div>

        {(onOpen || (onClaim && !mail.claimed)) && (
          <div className="quota-gh-card-actions">
            {onOpen && (
              <button
                type="button"
                className="quota-gh-card-btn-open"
                onClick={() => {
                  audio.playSfx('cardSnap');
                  onOpen();
                }}
              >
                打开信件
              </button>
            )}
            {onClaim && !mail.claimed && (
              <button
                type="button"
                className="quota-gh-card-btn-claim"
                disabled={claiming}
                onClick={() => {
                  audio.playSfx('cardSnap');
                  void onClaim();
                }}
              >
                {claiming ? <InlineSpinner size={14} tone="ink" /> : <GiftBoxEmblem size={17} />}
                <span>{claiming ? '领取中...' : '一键领取！'}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export interface S0CatchupMailModalProps {
  mail: S0CatchupMailPayload;
  claiming?: boolean;
  /** Optional server-adjusted clock ms to display remaining double-growth blessing days. */
  nowMs?: number;
  /** Current voucher balance after claim, shown in the modal footer. */
  voucherBalance?: number;
  /** Optional inline feedback text (e.g. error or freshly claimed notice). */
  statusText?: string | null;
  onClaim: () => Promise<unknown> | void;
  onClose: () => void;
}

/**
 * Full warm illustrated gift-postcard modal wrapped cleanly inside `UnifiedModal`
 * (`modalId="s0_catchup"`, `variant="wood_parchment"`, `width={680}`).
 */
export const S0CatchupMailModal: React.FC<S0CatchupMailModalProps> = ({
  mail,
  claiming = false,
  nowMs,
  voucherBalance,
  statusText,
  onClaim,
  onClose,
}) => {
  const blessingLeft = mail.claimed
    ? formatDoubleGrowthRemaining(mail.doubleGrowthUntil, nowMs)
    : null;

  // Keep postcard text joyfully concise for 8-year-old readers (1 warm sentence).
  const trimmedBody = mail.body.trim();
  const warmLetter =
    trimmedBody.length > 0 && trimmedBody.length <= 42 ? trimmedBody : DEFAULT_FRIENDLY_LETTER;

  const trimmedBoundary = mail.boundaryNote.trim();
  const safeNote =
    trimmedBoundary.length > 0 && trimmedBoundary.length <= 36
      ? trimmedBoundary
      : DEFAULT_SAFE_NOTE;

  const isWarnStatus = Boolean(
    statusText && /(失败|错误|不足|无法|稍后|重试|网络|登录)/.test(statusText),
  );

  return (
    <UnifiedModal
      modalId="s0_catchup"
      variant="wood_parchment"
      width={680}
      title="精灵邮箱 · 冒险补给礼"
      icon="mailbox"
      onClose={onClose}
      bodyClassName="quota-gh-modal-body"
      footer={
        <>
          <span className="quota-gh-modal-foot-text quota-gh-tabular">
            每位训练师限领一次
            {typeof voucherBalance === 'number' ? ` · 现有重置券 ${voucherBalance} 张` : ''}
          </span>
          <span className="quota-gh-modal-foot-hint">按 Esc 关闭</span>
        </>
      }
    >
      <div className="quota-gh-postcard">
        <div
          className={`quota-gh-ribbon${mail.claimed ? ' quota-gh-ribbon--claimed' : ''}`}
          aria-hidden="true"
        />

        <div className="quota-gh-postcard-inner">
          <div className="quota-gh-postcard-top">
            <div className="quota-gh-postcard-head-left">
              <span
                className={`quota-gh-postcard-kicker${mail.claimed ? ' quota-gh-postcard-kicker--claimed' : ''}`}
              >
                <HandPaintedIcon name={mail.claimed ? 'star' : 'sparkle'} size={14} color="#FFE87A" />
                <span>{mail.claimed ? '礼物已收入背包' : '协会特别礼物'}</span>
              </span>
              <h3 className="quota-gh-postcard-heading">{mail.title}</h3>
              <div className="quota-gh-postcard-meta quota-gh-tabular">
                来自：趣丸岛冒险协会 · {formatIslandDate(mail.date, true)}
              </div>
            </div>

            <div className="quota-gh-postcard-seal">
              <WaxSealEmblem claimed={mail.claimed} size={68} />
            </div>
          </div>

          <p className="quota-gh-postcard-letter">{warmLetter}</p>

          <div className="quota-gh-gift-grid">
            <div
              className={`quota-gh-gift-tile${mail.claimed ? ' quota-gh-gift-tile--claimed' : ''}`}
            >
              <div className="quota-gh-gift-pedestal quota-gh-gift-pedestal--gold">
                <ItemSpriteIcon
                  itemId="restore_card"
                  size={54}
                  glow={!mail.claimed}
                  alt="活动重置券"
                />
                <span className="quota-gh-gift-badge quota-gh-gift-badge--gold quota-gh-tabular">
                  ×{mail.voucherCount}
                </span>
              </div>
              <div className="quota-gh-gift-copy">
                <div className="quota-gh-gift-name">活动重置券</div>
                <div className="quota-gh-gift-desc">用来一键补充活动次数！</div>
              </div>
            </div>

            <div
              className={`quota-gh-gift-tile${mail.claimed ? ' quota-gh-gift-tile--claimed' : ''}`}
            >
              <div className="quota-gh-gift-pedestal quota-gh-gift-pedestal--sky">
                <UiIcon name="blessingStar" size={54} alt="双倍成长祝福" />
                <span className="quota-gh-gift-badge quota-gh-gift-badge--sky quota-gh-tabular">
                  ×{mail.doubleGrowthDays}天
                </span>
              </div>
              <div className="quota-gh-gift-copy">
                <div className="quota-gh-gift-name">双倍成长祝福</div>
                <div className="quota-gh-gift-desc quota-gh-tabular">
                  {blessingLeft ? `开启中（${blessingLeft}）` : '领完立刻双倍成长！'}
                </div>
              </div>
            </div>
          </div>

          <div className="quota-gh-safe-note">
            <HandPaintedIcon name="shield" size={19} color="#64D8FF" />
            <span>{safeNote}</span>
          </div>

          {statusText && (
            <div
              className={`quota-gh-status-toast${isWarnStatus ? ' quota-gh-status-toast--warn' : ''}`}
              role="status"
            >
              <HandPaintedIcon
                name={isWarnStatus ? 'warningSign' : 'sparkle'}
                size={16}
                color={isWarnStatus ? '#FACC15' : '#FFE14D'}
              />
              <span>{statusText}</span>
            </div>
          )}

          <div className="quota-gh-postcard-cta-row">
            {mail.claimed ? (
              <>
                <div className="quota-gh-claimed-stamp" role="status">
                  <span>已领完 ✓</span>
                </div>
                <button
                  type="button"
                  className="quota-gh-done-close-btn"
                  onClick={() => {
                    audio.playSfx('uiClose');
                    onClose();
                  }}
                >
                  去冒险！
                </button>
              </>
            ) : (
              <button
                type="button"
                className="quota-gh-claim-btn"
                disabled={claiming}
                onClick={() => {
                  audio.playSfx('cardSnap');
                  void onClaim();
                }}
              >
                {claiming ? <InlineSpinner size={14} tone="ink" /> : <GiftBoxEmblem size={24} />}
                <span>{claiming ? '正在放进背包...' : '一键领取礼物！'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </UnifiedModal>
  );
};
