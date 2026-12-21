import React from 'react';
import type { S0CatchupMailPayload } from '../../../shared/protocol.ts';
import { ItemSpriteIcon, UiIcon } from '../../components/FlashChrome.tsx';
import { Sparkle } from 'lucide-react';
import { CalendarDeskScene } from '../../components/scenes/CalendarDeskScene.tsx';
import { Art, SceneAction } from '../../components/scenes/Scene.tsx';
import { useV2ActionLock } from '../../v2/runtime/interactionGuards.ts';
import type { UseQuotaStateResult } from './useQuotaState.ts';
import { InlineSpinner } from '../../components/InlineSpinner.tsx';
import { audio } from '../../engine/audio.ts';
import { formatDoubleGrowthRemaining, formatIslandDate } from './quotaMeta.ts';
import '../../styles/quota-ghibli.css';
import './S0CatchupMail.css';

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
  entry: 'island_calendar' | 's0_catchup';
  quota: UseQuotaStateResult;
  stamps: number;
  donuts: number;
  signedIn: boolean;
  statusText: string | null;
  onClaim: () => Promise<void>;
  onClose: () => void;
}

const prizes = {
  stamps: './assets/v2/overworld/icon_stamp_reward.png',
  vouchers: './assets/items/restore_card.png',
  donuts: './assets/items/donut_small.png',
  growth: './assets/ui/hud_nature_heart.png',
};

function Prize({ kind, children }: { kind: keyof typeof prizes; children: React.ReactNode }) {
  const stacked = kind === 'stamps' || kind === 'vouchers';
  return (
    <div className="supply-prize" data-good={kind}>
      <div aria-hidden="true">
        {stacked && <><Art path={prizes[kind]} /><Art path={prizes[kind]} /></>}
        <Art path={prizes[kind]} />
        {[14, 18, 9, 8].map(size => <Sparkle key={size} size={size} className="sc-glint" />)}
      </div>
      <span>{children}</span>
    </div>
  );
}

export function S0CatchupMailModal({
  entry, quota, stamps, donuts, signedIn, statusText, onClaim, onClose,
}: S0CatchupMailModalProps) {
  const { busy, runLocked } = useV2ActionLock();
  const { catchupMail: mail, state, status, displayDate, displayResetInMs, displayNowMs } = quota;
  const [connected, setConnected] = React.useState(navigator.onLine);
  React.useEffect(() => {
    const lost = () => setConnected(false);
    const restored = () => { setConnected(true); void quota.refresh(); };
    window.addEventListener('offline', lost);
    window.addEventListener('online', restored);
    return () => {
      window.removeEventListener('offline', lost);
      window.removeEventListener('online', restored);
    };
  }, [quota.refresh]);

  const offline = !signedIn || !connected || status === 'offline' || status === 'guest';
  const ready = !offline && status === 'ready' && !!state;
  const pending = busy || quota.claimingMail;
  const claimed = ready && mail?.claimed === true;
  const eligible = ready && mail?.claimed === false && mail.voucherCount > 0 && mail.doubleGrowthDays > 0;
  const remaining = formatDoubleGrowthRemaining(state?.doubleGrowthUntil ?? null, displayNowMs);
  const message = !signedIn || status === 'guest' ? '离线预览 · 登录后查看补给'
    : offline ? '离线预览 · 联网后再试'
    : !ready || pending ? '正在同步补给…'
    : !mail ? '补给尚未同步'
    : !eligible ? '暂未满足领取条件'
    : statusText && quota.errorMessage ? statusText : null;
  const retry = signedIn && connected && !pending &&
    (status === 'offline' || (ready && (!mail || (eligible && message))));

  return (
    <CalendarDeskScene entry={entry} date={displayDate} resetInMs={displayResetInMs} online={ready} onClose={onClose}>
      <section className="supply-box" aria-label="冒险补给">
        {/* Only vouchers and growth are granted. The left column is the player's existing inventory. */}
        <Prize kind="stamps">现有邮票 ×{stamps}</Prize>
        <Prize kind="vouchers">
          {eligible ? '重置券 +' + mail.voucherCount : '现有重置券 ' + (ready ? '×' + state.voucherBalance : '—')}
        </Prize>
        <Prize kind="donuts">现有小甜甜圈 ×{donuts}</Prize>
        <Prize kind="growth">
          双倍成长 {eligible ? mail.doubleGrowthDays + '天' : ready ? remaining ?? '未开启' : '—'}
        </Prize>
        <div className="supply-action" aria-live="polite">
          {claimed ? <strong className="supply-seal">已收下</strong>
            : message ? <span>{message}{retry &&
              <button type="button" onClick={() => void runLocked(quota.refresh)}>刷新</button>}</span>
            : <SceneAction plate="gift" onClick={() => void runLocked(onClaim)}>领冒险礼物</SceneAction>}
        </div>
      </section>
    </CalendarDeskScene>
  );
}
