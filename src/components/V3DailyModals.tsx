import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  getSpecies,
  getSpriteAssetPath,
  getSpriteShinyFilter,
  SPECIES,
} from '../data/sprites.ts';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import { DreamPortal } from '../v2/island/DreamPortal.tsx';
import { dreamAt } from '../engine/islandTour.ts';
import { MAPS } from '../data/world.ts';
import type { MapId } from '../data/types.ts';
import { trackEvent } from '../engine/telemetry.ts';
import { TYPE_META } from '../data/typeChart.ts';
import type {
  ElementType,
  HuntKind,
  HuntTempLoot,
  MailMessage,
  SaveSlot,
  SpriteInstance,
  WeatherType,
} from '../data/types.ts';
import {
  calcHotSpringSoakExp,
  calcKingWarRewardPearls,
  FEAST_DAILY_CAP,
} from '../data/economyConfig.ts';
import {
  CHARMS_BY_ID,
  COSTUMES_BY_ID,
  DAILY_ACTIVITY_CHESTS,
  DAILY_ACTIVITY_TASKS,
  HONOR_VIP_TIERS,
  ITEMS,
  DREAM_SPACE_POOL,
  QUWAN_TIMES_ISSUES,
  WEATHER_HALL_SPECIES,
  ZODIAC_SIGNS,
} from '../data/world.ts';
import { audio } from '../engine/audio.ts';
import {
  actionGachaConstellationDraw,
  actionGachaDragonOrb,
  actionGachaFlipCard,
  actionGachaHuntDraw,
  type AuthoritativeActionBridge,
  type ServerPlayerMail,
} from '../engine/api.ts';
import {
  addExp,
  calcTrainerCpBreakdown,
  createSpriteInstance,
  getHuntCostPearls,
  HUNT_TEMP_BOX_CAP,
  HUNT_TIERS,
  MAX_PARTY_SIZE,
  rollHunt3Tier,
} from '../engine/core.ts';
import {
  ensureV3State,
  getVirtualDayKey,
  grantHonorPoints,
  recordDailyTask,
  resolveDailyActivityState,
} from '../engine/save.ts';
import type {
  QuotaActivityKey,
  QuotaBatchCount,
  QuotaBatchVoucherResponse,
  QuotaConsumeResponse,
  QuotaStateResponse,
} from '../../shared/protocol.ts';
import type { QuotaHitPayload, QuotaLoadStatus } from '../features/quota/useQuotaState.ts';
import { BatchVoucherBar, QuotaStatusBar } from '../features/quota/QuotaStatusBar.tsx';
import { formatCountdown, getAuthoritativeIslandClock } from '../features/quota/quotaMeta.ts';
import {
  FlashModal,
  GhibliEmptySlot,
  ItemSpriteIcon,
  PearlDot,
  resolveHeroCostumeSprite,
  StampBadge,
} from './FlashChrome.tsx';
import { HandPaintedIcon } from './Icons.tsx';
import { InlineSpinner } from './InlineSpinner.tsx';
import '../styles/trainer-card-ghibli.css';
import '../styles/wave56-2013.css';

// ==================== Shared Types & Helpers ====================

export interface QuotaController {
  status: QuotaLoadStatus;
  state: QuotaStateResponse | null;
  displayDate: string;
  displayResetInMs: number;
  busyActivity: QuotaActivityKey | null;
  consume: (
    key: QuotaActivityKey,
    count?: QuotaBatchCount,
    useVoucher?: boolean,
  ) => Promise<QuotaConsumeResponse | null>;
  useVoucherBatch: (
    key: QuotaActivityKey,
    count: QuotaBatchCount,
  ) => Promise<QuotaBatchVoucherResponse | null>;
  refresh?: () => Promise<void>;
  onQuotaHit?: (payload: QuotaHitPayload) => void;
}

export interface V3PickupToastPayload {
  itemId?: string;
  itemName: string;
  count?: number;
  destination?: 'bag' | 'warehouse';
  iconSrc?: string;
  message?: string;
}

export type V3PickupToastFn = (payload: V3PickupToastPayload) => void;

export interface V3ModalBaseProps {
  save: SaveSlot;
  onUpdateSave: (updater: (prev: SaveSlot) => SaveSlot) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
  quota?: QuotaController;
  authoritativeAction?: AuthoritativeActionBridge;
}

const WEATHER_LABELS: Record<WeatherType, { name: string; color: string; tip: string }> = {
  sunny: { name: '晴朗', color: '#F59E0B', tip: '火/草技能能量活跃' },
  clear: { name: '清风', color: '#38BDF8', tip: '清爽平稳，全系发挥稳定' },
  rain: { name: '雨天', color: '#2563EB', tip: '水/虫/钢系防御强化' },
  snow: { name: '飘雪', color: '#67E8F9', tip: '冰系防御与气势提升' },
  moon: { name: '月夜', color: '#A855F7', tip: '鬼/恶/超系灵力共鸣' },
  sand: { name: '沙暴', color: '#D97706', tip: '地/钢系稳如磐石' },
};

const WEATHER_ROTATION: readonly WeatherType[] = [
  'sunny',
  'rain',
  'snow',
  'moon',
  'sand',
  'clear',
];

function cloneSprite(s: SpriteInstance): SpriteInstance {
  return {
    ...s,
    ivs: { ...s.ivs },
    evs: { ...s.evs },
    skillIds: [...s.skillIds],
    learnedSkillIds: [...s.learnedSkillIds],
    skillPps: { ...s.skillPps },
    charms: [...s.charms],
  };
}

function addSpriteToSave(
  prev: SaveSlot,
  inst: SpriteInstance,
): { next: SaveSlot; destination: 'party' | 'storage' } {
  const seen = prev.seenSpecies.includes(inst.speciesId)
    ? prev.seenSpecies
    : [...prev.seenSpecies, inst.speciesId];
  const caught = prev.caughtSpecies.includes(inst.speciesId)
    ? prev.caughtSpecies
    : [...prev.caughtSpecies, inst.speciesId];
  const destination: 'party' | 'storage' =
    prev.party.length < MAX_PARTY_SIZE ? 'party' : 'storage';
  return {
    destination,
    next: {
      ...prev,
      party: destination === 'party' ? [...prev.party, inst] : prev.party,
      storage: destination === 'storage' ? [...prev.storage, inst] : prev.storage,
      seenSpecies: seen,
      caughtSpecies: caught,
      stats: {
        ...prev.stats,
        wildCaught: prev.stats.wildCaught + 1,
      },
    },
  };
}

async function copyQuwanIdToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const DoubleGrowthBadge: React.FC<{ compact?: boolean }> = ({ compact = false }) => (
  <span className={`tcard-gh-double-pill${compact ? ' tcard-gh-double-pill--compact' : ''}`}>
    <HandPaintedIcon name="star" size={compact ? 12 : 14} color="#7C2D03" />
    <span>2× 双倍成长祝福</span>
  </span>
);

function isQuotaSyncBlocking(quota?: QuotaController): boolean {
  return Boolean(quota && (quota.status === 'loading' || quota.status === 'offline'));
}

function getQuotaBlockingMessage(quota?: QuotaController): string {
  if (quota?.status === 'loading') {
    return '正在读取趣丸岛今日次数，请稍候…';
  }
  return '当前网络有点波动，点右边按钮再试一次吧～';
}

function getQuotaBlockingButtonLabel(quota?: QuotaController): string {
  return quota?.status === 'loading' ? '读取次数中…' : '请先点重试';
}

const CompactQuotaBlockingPill: React.FC<{
  quota?: QuotaController;
  inline?: boolean;
}> = ({ quota, inline = false }) => {
  const [retrying, setRetrying] = useState(false);
  if (!isQuotaSyncBlocking(quota)) return null;

  const handleRetry = async () => {
    if (!quota?.refresh || retrying) return;
    audio.playSfx('click');
    setRetrying(true);
    try {
      await quota.refresh();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div
      role="status"
      data-quota-blocking={quota?.status}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        padding: inline ? '3px 9px' : '5px 10px',
        borderRadius: inline ? 999 : 8,
        background:
          quota?.status === 'loading'
            ? 'linear-gradient(180deg, #FFF7DC 0%, #F4DF9F 100%)'
            : 'linear-gradient(180deg, #FFE8D4 0%, #F8C49E 100%)',
        border: '1.5px solid #1E0B03',
        boxShadow: 'inset 0 1px 0 rgba(255, 255, 244, 0.85)',
        color: '#2B1203',
        fontSize: inline ? 12 : 12.5,
        fontWeight: 900,
        flexShrink: 0,
      }}
    >
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
        {quota?.status === 'loading' ? (
          <InlineSpinner size={13} tone="ink" />
        ) : (
          <HandPaintedIcon name="warningSign" size={14} />
        )}
        <span>{getQuotaBlockingMessage(quota)}</span>
      </span>
      {quota?.status === 'offline' && typeof quota.refresh === 'function' && (
        <button
          type="button"
          className="flash-btn-secondary"
          disabled={retrying}
          onClick={() => void handleRetry()}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            padding: '2px 8px',
            fontSize: 11.5,
            minHeight: 22,
            flexShrink: 0,
          }}
        >
          {retrying && <InlineSpinner size={13} tone="light" />}
          <span>{retrying ? '重试中…' : '重试'}</span>
        </button>
      )}
    </div>
  );
};

const ModalQuotaPanel: React.FC<{
  quota?: QuotaController;
  activityKey: QuotaActivityKey;
  onToast: (msg: string) => void;
  showDoubleGrowth?: boolean;
  compact?: boolean;
}> = ({ quota, activityKey, onToast, showDoubleGrowth = false, compact = false }) => {
  const activity = quota?.status === 'ready' ? (quota.state?.activities[activityKey] ?? null) : null;
  const isQuotaBlocking = isQuotaSyncBlocking(quota);
  const voucherBalance = quota?.state?.voucherBalance ?? 0;
  const doubleGrowthActive = Boolean(quota?.state?.doubleGrowthActive);
  const busy = quota?.busyActivity === activityKey;
  const [retrying, setRetrying] = useState(false);

  const handleUseBatch = async (key: QuotaActivityKey, count: QuotaBatchCount) => {
    if (!quota) return;
    const res = await quota.useVoucherBatch(key, count);
    if (res) {
      audio.playSfx('pickupSweep');
      onToast(
        `已消耗 ${res.vouchersSpent} 张重置券，成功补充 +${res.grantedPlays} 次！（剩余重置券 ${res.voucherBalance} 张）`,
      );
    }
  };

  const handleRetryRefresh = async () => {
    if (!quota?.refresh || retrying) return;
    audio.playSfx('click');
    setRetrying(true);
    try {
      await quota.refresh();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div className={`tcard-gh-quota-wrap${compact ? ' tcard-gh-quota-wrap--compact' : ''}`}>
      {isQuotaBlocking ? (
        <div
          role="status"
          data-quota-blocking={quota?.status}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            padding: compact ? '6px 11px' : '8px 13px',
            borderRadius: 10,
            background:
              quota?.status === 'loading'
                ? 'linear-gradient(180deg, #FFF7DC 0%, #F4DF9F 100%)'
                : 'linear-gradient(180deg, #FFE8D4 0%, #F8C49E 100%)',
            border: '2px solid #1E0B03',
            boxShadow: 'inset 0 1.5px 0 rgba(255, 255, 244, 0.85), 0 2px 0 #1E0B03',
            color: '#2B1203',
            fontSize: 13,
            fontWeight: 900,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
            {quota?.status === 'loading' ? (
              <InlineSpinner size={13} tone="ink" />
            ) : (
              <HandPaintedIcon name="warningSign" size={17} />
            )}
            <span>{getQuotaBlockingMessage(quota)}</span>
          </span>
          {quota?.status === 'offline' && typeof quota.refresh === 'function' && (
            <button
              type="button"
              className="flash-btn-secondary"
              disabled={retrying}
              onClick={() => void handleRetryRefresh()}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                padding: '3px 10px',
                fontSize: 12.5,
                minHeight: 26,
                flexShrink: 0,
              }}
            >
              {retrying && <InlineSpinner size={13} tone="light" />}
              <span>{retrying ? '重试中…' : '重试'}</span>
            </button>
          )}
        </div>
      ) : (
        <QuotaStatusBar
          activity={activity}
          activityKey={activityKey}
          resetInMs={quota?.displayResetInMs}
          style={compact ? { padding: '5px 10px', gap: 5 } : { padding: '7px 12px', gap: 6 }}
        />
      )}
      {!isQuotaBlocking && activity && (
        <BatchVoucherBar
          activity={activity}
          voucherBalance={voucherBalance}
          onUseBatch={handleUseBatch}
          onQuotaHit={quota?.onQuotaHit}
          onMessage={onToast}
          busy={busy}
          style={compact ? { padding: '5px 10px', gap: '5px 10px' } : { padding: '6px 12px', gap: '6px 12px' }}
        />
      )}
      {showDoubleGrowth && doubleGrowthActive && (
        <div className="tcard-gh-double-row">
          <DoubleGrowthBadge compact />
          <span>14 天双倍成长祝福生效中，成长收益自动 ×2！</span>
        </div>
      )}
    </div>
  );
};

const ShellDot: React.FC<{ size?: number }> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" style={{ flexShrink: 0 }}>
    <path
      d="M10 3C14.8 3 18 7 18 11.4C18 14.4 15.2 16.2 12.6 16.5L10 17.6L7.4 16.5C4.8 16.2 2 14.4 2 11.4C2 7 5.2 3 10 3Z"
      fill="#7CE8FF"
      stroke="#1B0904"
      strokeWidth="2"
      strokeLinejoin="round"
    />
    <path d="M10 4.5V15.6M6.5 6.2L8.4 15.2M13.5 6.2L11.6 15.2" stroke="#0E5A7A" strokeWidth="1.4" />
  </svg>
);

const TypePill: React.FC<{ type: ElementType }> = ({ type }) => {
  const meta = TYPE_META[type];
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1px 8px',
        borderRadius: 5,
        background: `linear-gradient(180deg, ${meta.highlight} 0%, ${meta.bg} 55%, ${meta.border} 100%)`,
        border: '1.5px solid #1B0904',
        fontSize: 12,
        fontWeight: 900,
        color: meta.text,
        textShadow: '0 1px 0 #1B0904',
        lineHeight: 1.25,
        whiteSpace: 'nowrap',
      }}
    >
      {meta.short}
    </span>
  );
};

const SpriteArt: React.FC<{
  speciesId: string;
  isShiny?: boolean;
  size: number;
  className?: string;
  style?: React.CSSProperties;
}> = ({ speciesId, isShiny = false, size, className, style }) => {
  const activeKey = `${speciesId}:${isShiny ? 's' : 'n'}`;
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const fallback = failedKey === activeKey;
  const src = assetUrl(
    fallback
      ? getSpriteAssetPath(speciesId, false)
      : getSpriteAssetPath(speciesId, isShiny),
  );
  const filter = getSpriteShinyFilter(speciesId, isShiny, fallback);
  return (
    <img
      key={`${activeKey}:${fallback ? 'fb' : 'raw'}`}
      src={src}
      alt={getSpecies(speciesId).name}
      draggable={false}
      className={className}
      onError={(e) => {
        if (applyLocalAssetFallback(e.currentTarget)) return;
        if (isShiny && !fallback) setFailedKey(activeKey);
      }}
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        filter: [filter, 'drop-shadow(0 5px 6px rgba(18, 6, 2, 0.56))']
          .filter(Boolean)
          .join(' '),
        flexShrink: 0,
        ...style,
      }}
    />
  );
};

const CharmGemIcon: React.FC<{ color: string; size?: number }> = ({ color, size = 34 }) => (
  <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" style={{ flexShrink: 0 }}>
    <polygon
      points="20,4 34,14 29,34 11,34 6,14"
      fill={color}
      stroke="#1B0904"
      strokeWidth="3"
      strokeLinejoin="round"
    />
    <polygon points="20,9 28,16 24,29 16,29 12,16" fill="#FFFFFF" opacity="0.34" />
    <circle cx="15" cy="14" r="2.6" fill="#FFFFFF" opacity="0.85" />
  </svg>
);

const DRAGON_STAR_LAYOUTS: Readonly<Record<1 | 2 | 3 | 4 | 5 | 6 | 7, ReadonlyArray<readonly [number, number]>>> = {
  1: [[24, 24]],
  2: [[17.5, 29.5], [30.5, 18.5]],
  3: [[24, 15.8], [16.4, 29.5], [31.6, 29.5]],
  4: [[17.2, 17.5], [30.8, 17.5], [17.2, 30.5], [30.8, 30.5]],
  5: [[24, 13.8], [33.4, 21.2], [29.8, 32.4], [18.2, 32.4], [14.6, 21.2]],
  6: [[24, 13.2], [33.2, 18.6], [33.2, 29.4], [24, 34.8], [14.8, 29.4], [14.8, 18.6]],
  7: [[24, 24], [24, 13], [33.4, 18.5], [33.4, 29.5], [24, 35], [14.6, 29.5], [14.6, 18.5]],
};

const DRAGON_STAR_RADII: Readonly<Record<1 | 2 | 3 | 4 | 5 | 6 | 7, number>> = {
  1: 6.4,
  2: 5.0,
  3: 4.5,
  4: 4.2,
  5: 3.8,
  6: 3.5,
  7: 3.25,
};

function starPolygonPoints(cx: number, cy: number, outerR: number, innerR: number): string {
  const pts: string[] = [];
  for (let k = 0; k < 10; k += 1) {
    const r = k % 2 === 0 ? outerR : innerR;
    const angle = (-Math.PI / 2) + (k * Math.PI) / 5;
    pts.push(`${(cx + Math.cos(angle) * r).toFixed(2)},${(cy + Math.sin(angle) * r).toFixed(2)}`);
  }
  return pts.join(' ');
}

const DragonOrbSvg: React.FC<{
  stars: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  lit: boolean;
  size?: number;
}> = ({ stars, lit, size = 46 }) => {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const orbGradId = `dorb-bg-${uid}`;
  const sheenGradId = `dorb-sh-${uid}`;
  const coords = DRAGON_STAR_LAYOUTS[stars];
  const outerR = DRAGON_STAR_RADII[stars];
  const innerR = outerR * 0.44;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      role="img"
      aria-label={`${stars}星龙珠`}
      style={{
        display: 'block',
        flexShrink: 0,
        filter: lit
          ? 'drop-shadow(0 0 6px rgba(255, 224, 92, 0.85))'
          : 'drop-shadow(0 1px 2px rgba(0, 0, 0, 0.55))',
      }}
    >
      <defs>
        <radialGradient id={orbGradId} cx="36%" cy="30%" r="68%">
          {lit ? (
            <>
              <stop offset="0%" stopColor="#FFFAD1" />
              <stop offset="28%" stopColor="#FFD23F" />
              <stop offset="68%" stopColor="#F97316" />
              <stop offset="100%" stopColor="#9A2506" />
            </>
          ) : (
            <>
              <stop offset="0%" stopColor="#64748B" />
              <stop offset="45%" stopColor="#334155" />
              <stop offset="100%" stopColor="#0F172A" />
            </>
          )}
        </radialGradient>
        <radialGradient id={sheenGradId} cx="32%" cy="24%" r="48%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity={lit ? 0.72 : 0.24} />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle
        cx="24"
        cy="24"
        r="20.5"
        fill={`url(#${orbGradId})`}
        stroke={lit ? '#2B0C02' : '#1E293B'}
        strokeWidth="2.4"
      />
      <circle
        cx="24"
        cy="24"
        r="18"
        fill="none"
        stroke={lit ? 'rgba(255, 246, 178, 0.45)' : 'rgba(148, 163, 184, 0.22)'}
        strokeWidth="1.2"
      />
      {coords.map(([sx, sy], idx) => (
        <polygon
          key={idx}
          points={starPolygonPoints(sx, sy, outerR, innerR)}
          fill={lit ? '#DC2626' : '#1E293B'}
          stroke={lit ? '#680804' : '#475569'}
          strokeWidth={stars >= 6 ? 0.85 : 1.05}
          strokeLinejoin="round"
        />
      ))}
      <ellipse
        cx="17.5"
        cy="13.8"
        rx="7.5"
        ry="4.2"
        transform="rotate(-24 17.5 13.8)"
        fill={`url(#${sheenGradId})`}
      />
      <path
        d="M 14 36.5 A 14.5 14.5 0 0 0 34.5 35"
        fill="none"
        stroke={lit ? 'rgba(255, 241, 168, 0.52)' : 'rgba(148, 163, 184, 0.16)'}
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
};

// ==================== 2. HotSpringSignModal（15 号公路 · 百万经验泡出来） ====================

export interface HotSpringSignModalProps extends V3ModalBaseProps {
  onEnterHotSpring: (
    speedMode: 'fast30s' | 'classic10m',
    opts?: { quotaConsumed?: boolean },
  ) => void;
}

export const HotSpringSignModal: React.FC<HotSpringSignModalProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  quota,
  onEnterHotSpring,
}) => {
  const hydrated = useMemo(() => ensureV3State(save), [save]);
  const day = quota?.status === 'ready' ? quota.displayDate : getVirtualDayKey(hydrated);
  const hs = hydrated.v3.hotSpring;
  const vipLv = hydrated.v3.honorVip.level;
  const vipTier = HONOR_VIP_TIERS.find((t) => t.level === vipLv);
  const expMult = vipTier ? vipTier.hotSpringExpMult : 1.0;
  const doubleGrowthActive = Boolean(quota?.state?.doubleGrowthActive);
  const expectedExp = calcHotSpringSoakExp(
    hydrated.party[0]?.level ?? 10,
    vipLv,
    doubleGrowthActive,
  );
  const alreadySoaked = hs.lastSoakDay === day;
  const noMonthlyLeft = hs.monthlyRemaining <= 0;
  const [entering, setEntering] = useState(false);

  const isQuotaBlocking = isQuotaSyncBlocking(quota);
  const hotspringAct = quota?.status === 'ready' ? (quota.state?.activities.hotspring ?? null) : null;
  const isQuotaUnready = isQuotaBlocking || Boolean(quota && quota.status !== 'guest' && !hotspringAct);
  const isUnlimited = Boolean(
    hotspringAct && (hotspringAct.mode === 'unlimited' || hotspringAct.remaining === null),
  );
  const serverRemaining = hotspringAct
    ? isUnlimited
      ? Number.POSITIVE_INFINITY
      : Math.max(0, hotspringAct.remaining ?? 0)
    : null;
  const isQuotaExhausted = hotspringAct
    ? !isUnlimited && (serverRemaining ?? 0) <= 0
    : isQuotaUnready
      ? false
      : alreadySoaked;
  const blockedByMonthly = !hotspringAct && !isQuotaUnready && noMonthlyLeft;
  const redEggCount = hydrated.items.hotspring_egg_red ?? 0;
  const whiteEggCount = hydrated.items.hotspring_egg_white ?? 0;
  const heroSprite = resolveHeroCostumeSprite(
    hydrated.gender === 'F' ? 'girl' : 'boy',
    hydrated.equippedCostumeId,
  );

  const handleEnterSpring = async () => {
    if (entering) return;
    if (isQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getQuotaBlockingMessage(quota));
      return;
    }
    if (blockedByMonthly) {
      onToast('本月 30 次温泉泡汤额度已全部泡完啦！');
      return;
    }
    if (isQuotaExhausted) {
      audio.playSfx('errorBuzz');
      onToast('今日温泉泡汤次数已用完，可使用重置券加次或等每日 00:00 刷新！');
      return;
    }
    if (hotspringAct) {
      setEntering(true);
      try {
        const res = await quota!.consume('hotspring', 1);
        if (!res) {
          onToast('今日温泉泡汤次数不足，可使用重置券补充次数哦！');
          return;
        }
      } finally {
        setEntering(false);
      }
    }
    audio.playSfx('splashDuck');
    onEnterHotSpring(hs.speedMode, { quotaConsumed: Boolean(hotspringAct) });
  };

  const setSpeedMode = (mode: 'fast30s' | 'classic10m') => {
    audio.playSfx('click');
    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      return {
        ...h,
        v3: {
          ...h.v3,
          hotSpring: { ...h.v3.hotSpring, speedMode: mode },
        },
      };
    });
  };

  const handleExchangeEgg = (eggId: 'hotspring_egg_red' | 'hotspring_egg_white', all = false) => {
    const unit = eggId === 'hotspring_egg_red' ? 2500 : 1200;
    const label = eggId === 'hotspring_egg_red' ? '温泉红蛋' : '温泉白蛋';
    const owned = hydrated.items[eggId] ?? 0;
    if (owned <= 0) {
      onToast(`背包里还没有${label}哦！泡温泉或点池畔小猴即可获得！`);
      return;
    }
    const qty = all ? owned : 1;
    const totalPearls = qty * unit;
    onUpdateSave((prev) => {
      const cur = prev.items[eggId] ?? 0;
      const take = Math.min(cur, qty);
      if (take <= 0) return prev;
      return {
        ...prev,
        pearls: prev.pearls + take * unit,
        items: { ...prev.items, [eggId]: cur - take },
      };
    });
    audio.playSfx('coin');
    onToast(`兑换成功！${label} ×${qty} → 获得 ${totalPearls.toLocaleString()} 珍珠！`);
  };

  return (
    <FlashModal
      variant="parchment"
      backdropImage="./assets/maps/bg_hotspring_wood.jpg"
      backdropScrim="rgba(34, 18, 6, 0.44)"
      breakingTitle
      title="百万经验泡出来"
      width={796}
      height={616}
      maxHeight={648}
      onClose={onClose}
      headerLeft={
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '4px 12px',
            borderRadius: 10,
            background: 'linear-gradient(180deg, #9C5A25 0%, #6A3711 100%)',
            border: '2.5px solid #1B0904',
            boxShadow: 'inset 0 2px 0 #E6A960, 0 2px 0 #1B0904',
            color: '#FFF9DE',
            fontSize: 13.5,
            fontWeight: 900,
            whiteSpace: 'nowrap',
          }}
          className="tabular"
        >
          <HandPaintedIcon name="sun" size={15} />
          <span>本月剩余 {hs.monthlyRemaining}</span>
        </div>
      }
      headerRight={
        <div className="flash-currency-pill">
          <PearlDot size={16} />
          <span>{hydrated.pearls.toLocaleString()}</span>
        </div>
      }
      bodyStyle={{
        padding: '8px 16px 10px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        gap: 7,
        overflowY: 'auto',
      }}
    >
      <ModalQuotaPanel quota={quota} activityKey="hotspring" onToast={onToast} showDoubleGrowth compact />

      {/* Carved Cedar Bathhouse Signboard: Steam Pool + Poolside Monkey */}
      <div className="w56-spring-board">
        <div className="w56-spring-pool">
          <span className="w56-spring-steam w56-spring-steam--1" aria-hidden="true" />
          <span className="w56-spring-steam w56-spring-steam--2" aria-hidden="true" />
          <span className="w56-spring-steam w56-spring-steam--3" aria-hidden="true" />
          <div style={{ position: 'relative', display: 'inline-flex', flexDirection: 'column', alignItems: 'center' }}>
            <img
              src={assetUrl('./assets/npcs/yellow_duck.png')}
              alt="温泉小黄鸭"
              draggable={false}
              style={{
                width: 40,
                height: 40,
                objectFit: 'contain',
                marginBottom: -38,
                zIndex: 3,
                filter: 'drop-shadow(0 2px 3px rgba(0,0,0,0.45))',
                animation: 'gentleFloat 2.2s ease-in-out infinite',
              }}
            />
            <div className="sn-hotspring-waterline">
              <img
                src={assetUrl(heroSprite)}
                alt={hydrated.playerName}
                draggable={false}
                style={{
                  width: 82,
                  height: 94,
                  objectFit: 'contain',
                  filter: 'drop-shadow(0 4px 5px rgba(0,0,0,0.5))',
                }}
              />
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 2,
              paddingBottom: 8,
            }}
          >
            <img
              src={assetUrl('./assets/npcs/yellow_duck.png')}
              alt="漂浮小黄鸭"
              draggable={false}
              style={{
                width: 44,
                height: 44,
                objectFit: 'contain',
                filter: 'drop-shadow(0 3px 3px rgba(0,0,0,0.45))',
              }}
            />
            <span
              style={{
                fontSize: 12,
                fontWeight: 900,
                color: '#FFE878',
                textShadow: '0 1px 0 #1B0904',
              }}
            >
              头顶鸭鸭泡汤
            </span>
          </div>
        </div>

        {/* Poolside Monkey Easter Egg Card */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '10px 14px',
            borderRadius: 10,
            background: 'rgba(255, 244, 212, 0.94)',
            border: '2.5px solid #1B0904',
            color: '#2B1406',
          }}
        >
          <img
            src={assetUrl('./assets/npcs/spring_monkey.png')}
            alt="池畔小猴"
            draggable={false}
            style={{
              width: 92,
              height: 92,
              objectFit: 'contain',
              flexShrink: 0,
              filter: 'drop-shadow(0 3px 4px rgba(0,0,0,0.35))',
            }}
          />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span
              style={{
                alignSelf: 'flex-start',
                padding: '1px 8px',
                borderRadius: 999,
                background: '#FF8A2B',
                border: '1.5px solid #1B0904',
                color: '#FFFFFF',
                fontSize: 12,
                fontWeight: 900,
              }}
            >
              15 号公路限定彩蛋
            </span>
            <div style={{ fontSize: 13.5, fontWeight: 900, lineHeight: 1.45 }}>
              池畔小猴彩蛋：偶尔会丢出水果、珍珠或温泉红白蛋！
            </div>
            <div style={{ fontSize: 12.5, fontWeight: 800, color: '#6E370E', lineHeight: 1.4, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 5 }}>
              <span>
                累计泡汤 {hs.totalSoaks} 次 · 预计可得{' '}
                <span style={{ whiteSpace: 'nowrap' }}>
                  <strong style={{ color: '#B83A06' }}>{expectedExp.toLocaleString()}</strong> 经验
                </span>
                {vipLv > 0 ? `（VIP ${vipLv} · ${Math.round(expMult * 100)}%）` : ''}
              </span>
              {doubleGrowthActive && <DoubleGrowthBadge compact />}
            </div>
          </div>
        </div>
      </div>

      {/* Clear Large-Font Rule Strip */}
      <div
        className="parchment-box"
        style={{
          padding: '8px 10px',
          fontSize: 13,
          fontWeight: 900,
          lineHeight: 1.45,
          textAlign: 'center',
          color: '#2B1203',
        }}
      >
        泡满可得 <strong style={{ whiteSpace: 'nowrap' }}>60,000 经验</strong>（VIP3+ 双倍{' '}
        <strong style={{ whiteSpace: 'nowrap' }}>120,000</strong>）· 额外掉水果篮/温泉红白蛋/珍珠 ·{' '}
        <span style={{ whiteSpace: 'nowrap' }}>提前退出当日不可再入</span>
      </div>

      {/* Speed Mode Toggle + Primary Enter Button */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: '10px 14px',
          borderRadius: 10,
          background: 'rgba(42, 22, 8, 0.86)',
          border: '2px solid #D99B4E',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 13.5, fontWeight: 900, color: '#FFE8A3', whiteSpace: 'nowrap' }}>
            泡汤节奏：
          </span>
          <button
            type="button"
            className={hs.speedMode === 'fast30s' ? 'flash-btn-green' : 'flash-btn-secondary'}
            onClick={() => setSpeedMode('fast30s')}
            style={{ padding: '7px 14px', fontSize: 13.5 }}
          >
            快速泡汤 · 30 秒
          </button>
          <button
            type="button"
            className={hs.speedMode === 'classic10m' ? 'flash-btn-blue' : 'flash-btn-secondary'}
            onClick={() => setSpeedMode('classic10m')}
            style={{ padding: '7px 14px', fontSize: 13.5 }}
          >
            悠闲泡汤 · 10 分钟
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="sn-btn-slant"
            disabled={entering || isQuotaUnready || isQuotaExhausted || blockedByMonthly}
            onClick={() => void handleEnterSpring()}
            style={{ padding: '9px 26px', fontSize: 15.5, minHeight: 40 }}
          >
            <HandPaintedIcon name="sparkle" size={17} />
            <span>
              {entering
                ? '进入中…'
                : isQuotaUnready
                  ? getQuotaBlockingButtonLabel(quota)
                  : blockedByMonthly
                    ? '本月次数已用完'
                    : isQuotaExhausted
                      ? '今日次数已用完'
                      : '进入温泉'}
            </span>
          </button>
        </div>
      </div>

      {/* Compact Bottom Direct 1-Click Egg Exchange Bar */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 10,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '7px 11px',
            borderRadius: 9,
            background: 'rgba(38, 18, 8, 0.9)',
            border: '2px solid #C96A2C',
          }}
        >
          <ItemSpriteIcon itemId="hotspring_egg_red" size={34} alt="温泉红蛋" glow />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 900, color: '#FFF4D8' }} className="tabular">
              温泉红蛋 ×{redEggCount}
            </div>
            <div style={{ fontSize: 12.5, fontWeight: 800, color: '#FFD36B' }}>
              换 2,500 珍珠 / 个
            </div>
          </div>
          <button
            type="button"
            className="sn-btn-slant"
            disabled={redEggCount <= 0}
            onClick={() => handleExchangeEgg('hotspring_egg_red', false)}
            style={{ padding: '5px 12px', fontSize: 13 }}
          >
            兑换
          </button>
          {redEggCount > 1 && (
            <button
              type="button"
              className="flash-btn-secondary"
              onClick={() => handleExchangeEgg('hotspring_egg_red', true)}
              style={{ padding: '5px 9px', fontSize: 12.5 }}
            >
              全换
            </button>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '7px 11px',
            borderRadius: 9,
            background: 'rgba(38, 18, 8, 0.9)',
            border: '2px solid #D9B066',
          }}
        >
          <ItemSpriteIcon itemId="hotspring_egg_white" size={34} alt="温泉白蛋" glow />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 900, color: '#FFF4D8' }} className="tabular">
              温泉白蛋 ×{whiteEggCount}
            </div>
            <div style={{ fontSize: 12.5, fontWeight: 800, color: '#FFD36B' }}>
              换 1,200 珍珠 / 个
            </div>
          </div>
          <button
            type="button"
            className="sn-btn-slant"
            disabled={whiteEggCount <= 0}
            onClick={() => handleExchangeEgg('hotspring_egg_white', false)}
            style={{ padding: '5px 12px', fontSize: 13 }}
          >
            兑换
          </button>
          {whiteEggCount > 1 && (
            <button
              type="button"
              className="flash-btn-secondary"
              onClick={() => handleExchangeEgg('hotspring_egg_white', true)}
              style={{ padding: '5px 9px', fontSize: 12.5 }}
            >
              全换
            </button>
          )}
        </div>
      </div>
    </FlashModal>
  );
};

// ==================== 3. Hunt3TierModal（小屋统一三阶猎命养成引擎） ====================

export interface Hunt3TierModalProps extends V3ModalBaseProps {
  initialKind?: HuntKind;
  kind?: HuntKind;
  onKindChange?: (kind: HuntKind) => void;
  onOpenEvAllocator?: () => void;
  onPickupToast?: V3PickupToastFn;
}

const HUNT_NAV: ReadonlyArray<{
  kind: HuntKind;
  label: string;
  defaultTicker: string;
  tierCards: readonly [
    { name: string; sub: string; icon: string; accent: string },
    { name: string; sub: string; icon: string; accent: string },
    { name: string; sub: string; icon: string; accent: string },
  ];
}> = [
  {
    kind: 'feast',
    label: '享受大餐',
    defaultTicker: '第 3 轮触发大厨馈赠，必得中甜甜圈！拾取时经验直接发给首宠！',
    tierCards: [
      { name: '土耳其大餐', sub: '5,000 EXP + 小甜甜圈', icon: 'donut_small', accent: '#F59E0B' },
      { name: '法国大餐', sub: '12,000 EXP + 中甜甜圈', icon: 'donut_mid', accent: '#F472B6' },
      { name: '中国大餐', sub: '25,000 EXP + 大甜甜圈/升级菜', icon: 'dish_levelup', accent: '#EF4444' },
    ],
  },
  {
    kind: 'charm',
    label: '护符探险',
    defaultTicker: '递进闯入五毒窟，稀有优秀护符概率提升 3 倍！',
    tierCards: [
      { name: '森林', sub: '产出普通 / 良好护符', icon: 'ev_fruit', accent: '#22C55E' },
      { name: '矿洞', sub: '良好护符概率显著提升', icon: 'iv_stone', accent: '#38BDF8' },
      { name: '五毒窟', sub: '稀有护符概率 ×3！', icon: 'mega_core', accent: '#A855F7' },
    ],
  },
  {
    kind: 'pick',
    label: '上古采摘',
    defaultTicker: '采摘五色个体果（白/粉/黄/绿/蓝），拾取化为个体修炼石！',
    tierCards: [
      { name: '低枝嫩果', sub: '白 / 粉色个体果', icon: 'iv_stone', accent: '#84CC16' },
      { name: '树冠彩果', sub: '黄 / 绿色高品果', icon: 'iv_stone', accent: '#FACC15' },
      { name: '上古圣果', sub: '蓝色极品个体果 ×2！', icon: 'quality_capsule', accent: '#38BDF8' },
    ],
  },
  {
    kind: 'train',
    label: '精灵修炼',
    defaultTicker: '修炼产出努力值球，一键拾取存入「努力值分配仪」自由分配！',
    tierCards: [
      { name: '晨跑热身', sub: '产出 +3~6 努力值入池', icon: 'ev_fruit', accent: '#4ADE80' },
      { name: '瀑下冥想', sub: '产出 +6~12 努力值入池', icon: 'ev_fruit', accent: '#38BDF8' },
      { name: '大师特训', sub: '产出 +14~24 努力值入池！', icon: 'ev_reset_tonic', accent: '#F97316' },
    ],
  },
];

export const Hunt3TierModal: React.FC<Hunt3TierModalProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  quota,
  authoritativeAction,
  initialKind = 'feast',
  kind: propKind,
  onKindChange,
  onOpenEvAllocator,
  onPickupToast,
}) => {
  const [activeKind, setActiveKind] = useState<HuntKind>(propKind ?? initialKind);
  const [ticker, setTicker] = useState<string>('');
  const [hoveredLoot, setHoveredLoot] = useState<HuntTempLoot | null>(null);
  const [rolling, setRolling] = useState(false);

  useEffect(() => {
    if (propKind) setActiveKind(propKind);
  }, [propKind]);

  const hydrated = useMemo(() => ensureV3State(save), [save]);
  const mod = hydrated.v3.hunts[activeKind];
  const cfg = HUNT_TIERS[activeKind];
  const navMeta = HUNT_NAV.find((n) => n.kind === activeKind) ?? HUNT_NAV[0];
  const cost = getHuntCostPearls(activeKind, mod);
  const vipLv = hydrated.v3.honorVip.level;
  const canQuickBurst = vipLv >= 2;
  const leadPet = hydrated.party[0];
  const leadName = leadPet ? leadPet.nickname || getSpecies(leadPet.speciesId).name : '首宠';

  const isQuotaBlocking = isQuotaSyncBlocking(quota);
  const huntAct = quota?.status === 'ready' ? (quota.state?.activities.hunt_feast ?? null) : null;
  const isQuotaUnready = isQuotaBlocking || Boolean(quota && quota.status !== 'guest' && !huntAct);
  const isUnlimited = Boolean(
    huntAct && (huntAct.mode === 'unlimited' || huntAct.remaining === null),
  );
  const serverRemaining = huntAct
    ? isUnlimited
      ? Number.POSITIVE_INFINITY
      : Math.max(0, huntAct.remaining ?? 0)
    : null;
  const isExhausted = Boolean(huntAct && !isUnlimited && (serverRemaining ?? 0) <= 0);
  const doubleGrowthActive = Boolean(quota?.state?.doubleGrowthActive);

  const switchKind = (next: HuntKind) => {
    audio.playSfx('click');
    setActiveKind(next);
    setTicker('');
    setHoveredLoot(null);
    onKindChange?.(next);
  };

  const handleRoll = async (count = 1) => {
    if (rolling) return;
    if (isQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getQuotaBlockingMessage(quota));
      return;
    }
    if (mod.tempBox.length >= HUNT_TEMP_BOX_CAP) {
      audio.playSfx('errorBuzz');
      onToast('暂存箱已满（16/16），请先点击「一键拾取」！');
      return;
    }
    if (hydrated.pearls < cost) {
      audio.playSfx('errorBuzz');
      onToast(`珍珠不足！本轮需要 ${cost.toLocaleString()} 珍珠。`);
      return;
    }
    if (huntAct && isExhausted) {
      audio.playSfx('errorBuzz');
      onToast('今日小屋大餐与探险次数已用完，可使用重置券加次或等每日 00:00 刷新！');
      return;
    }

    if (authoritativeAction?.enabled) {
      setRolling(true);
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionGachaHuntDraw({
            slotIndex,
            expectedVersion,
            kind: activeKind,
            action: 'draw',
            count,
            depositToBox: true,
          }),
        );
        if (!res) return;
        const r = res.result;
        const nextBoxLen = ensureV3State(res.save).v3.hunts[r.kind].tempBox.length;
        const dgTag = r.doubleGrowthApplied ? '（双倍成长 2×！）' : '';
        trackEvent('hunt_roll', {
          mapId: 'home',
          meta: { kind: r.kind, count: r.rolledCount },
        });
        if (r.promoted) {
          audio.playSfx('rouletteWin');
          const promotedName = navMeta.tierCards[r.nextTier - 1]?.name ?? `第 ${r.nextTier} 阶`;
          setTicker(
            r.rolledCount > 1
              ? `一键速成 ×${r.rolledCount} 完成！当前跃升至【${promotedName}】！${dgTag}`
              : `收获「${r.rewardLabel}」！好运爆棚，晋升至【${promotedName}】！${dgTag}`,
          );
        } else if (r.triggeredPity) {
          audio.playSfx('levelUp');
          setTicker(`大厨馈赠触发！必得「${r.rewardLabel}」！${dgTag}`);
        } else {
          audio.playSfx('coin');
          setTicker(
            r.rolledCount > 1
              ? `一键速成 ×${r.rolledCount} 完成，消耗 ${r.costPearls.toLocaleString()} 珍珠！${dgTag}`
              : `获得「${r.rewardLabel}」，已放入上方暂存箱（${nextBoxLen}/16）！${dgTag}`,
          );
        }
      } finally {
        setRolling(false);
      }
      return;
    }

    let curState = mod;
    let curPearls = hydrated.pearls;
    let rolledCount = 0;
    let promotedAny = false;
    let pityAny = false;
    let lastLootLabel = '';

    const localFeastRemain =
      activeKind === 'feast' && !huntAct
        ? Math.max(0, FEAST_DAILY_CAP - curState.todayTries)
        : count;
    if (activeKind === 'feast' && !huntAct && localFeastRemain <= 0) {
      audio.playSfx('errorBuzz');
      onToast(`今日小屋大餐已享用满 ${FEAST_DAILY_CAP} 次，明天再来品尝吧！`);
      return;
    }

    const maxByQuota = huntAct
      ? isUnlimited
        ? count
        : Math.min(count, Math.max(0, serverRemaining ?? 0))
      : Math.min(count, localFeastRemain);

    setRolling(true);
    try {
      for (let i = 0; i < maxByQuota; i++) {
        const stepCost = getHuntCostPearls(activeKind, curState);
        if (curPearls < stepCost || curState.tempBox.length >= HUNT_TEMP_BOX_CAP) break;
        if (huntAct) {
          const qRes = await quota!.consume('hunt_feast', 1);
          if (!qRes) {
            if (rolledCount === 0) {
              onToast('今日小屋大餐与探险次数不足，可使用重置券补充次数哦！');
            }
            break;
          }
        }
        const res = rollHunt3Tier(activeKind, curState);
        if (!res.ok) break;
        curPearls -= res.costPearls;
        curState = res.nextState;
        rolledCount += 1;
        if (res.promoted) promotedAny = true;
        if (res.triggeredPity) pityAny = true;
        if (res.loot) lastLootLabel = res.loot.label;
      }
    } finally {
      setRolling(false);
    }

    if (rolledCount === 0) return;

    const finalState = curState;
    const spent = hydrated.pearls - curPearls;
    const capturedKind = activeKind;
    trackEvent('hunt_roll', {
      mapId: 'home',
      meta: { kind: capturedKind, count: rolledCount },
    });
    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      const nextSave: SaveSlot = {
        ...h,
        pearls: Math.max(0, h.pearls - spent),
        v3: {
          ...h.v3,
          hunts: {
            ...h.v3.hunts,
            [capturedKind]: finalState,
          },
        },
      };
      return recordDailyTask(nextSave, 'act_hunt').save;
    });

    if (promotedAny) {
      audio.playSfx('rouletteWin');
      const promotedName = navMeta.tierCards[finalState.tier - 1]?.name ?? `第 ${finalState.tier} 阶`;
      setTicker(
        rolledCount > 1
          ? `一键速成 ×${rolledCount} 完成！当前跃升至【${promotedName}】！`
          : `收获「${lastLootLabel}」！好运爆棚，晋升至【${promotedName}】！`,
      );
    } else if (pityAny) {
      audio.playSfx('levelUp');
      setTicker(`大厨馈赠触发！必得「${lastLootLabel}」！`);
    } else {
      audio.playSfx('coin');
      setTicker(
        rolledCount > 1
          ? `一键速成 ×${rolledCount} 完成，消耗 ${spent.toLocaleString()} 珍珠！`
          : `获得「${lastLootLabel}」，已放入上方暂存箱（${finalState.tempBox.length}/16）！`,
      );
    }
  };

  const handlePickupAll = async () => {
    if (rolling) return;
    if (mod.tempBox.length === 0) {
      onToast('暂存箱还是空的，快先来一轮吧！');
      return;
    }
    if (authoritativeAction?.enabled) {
      setRolling(true);
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionGachaHuntDraw({
            slotIndex,
            expectedVersion,
            kind: activeKind,
            action: 'pickup',
          }),
        );
        if (!res) return;
        const r = res.result;
        const sumItemUnits = Object.values(r.rewards.items).reduce((acc, n) => acc + n, 0);
        const firstIcon = Object.keys(r.rewards.items)[0] ?? 'donut_mid';
        const sumExp = r.rewards.expGained;
        const sumEv = r.rewards.evGained;
        const sumCharms = r.rewards.charms.length;
        setHoveredLoot(null);
        audio.playSfx('pickupSweep');
        const summaryParts: string[] = [];
        if (sumItemUnits > 0) summaryParts.push(`道具 ×${sumItemUnits}`);
        if (sumExp > 0) {
          summaryParts.push(
            `${leadName} 经验 +${sumExp.toLocaleString()}${r.doubleGrowthApplied ? '（双倍成长 ×2）' : ''}`,
          );
        }
        if (sumCharms > 0) summaryParts.push(`护符 ×${sumCharms}`);
        if (sumEv > 0) {
          summaryParts.push(
            `努力值池 +${sumEv}${r.doubleGrowthApplied ? '（双倍成长 ×2）' : ''}`,
          );
        }
        const summary = summaryParts.join(' · ') || `战利品 ×${r.loots.length}`;
        setTicker(`一键拾取成功：${summary}！`);
        onPickupToast?.({
          itemId: sumEv > 0 ? 'ev_fruit' : firstIcon,
          itemName: `${cfg.title}战利品`,
          count: r.loots.length,
          message: `一键拾取：${summary}！`,
        });
        onToast(`一键拾取完成！${summary}`);
      } finally {
        setRolling(false);
      }
      return;
    }
    const itemsToCollect = [...mod.tempBox];
    const capturedKind = activeKind;
    let sumExp = 0;
    let sumEv = 0;
    let sumCharms = 0;
    let sumItemUnits = 0;
    let firstIcon = 'donut_mid';

    const expMult = doubleGrowthActive ? 2 : 1;
    for (const entry of itemsToCollect) {
      const p = entry.payload;
      if (typeof p.exp === 'number') sumExp += p.exp * expMult;
      if (typeof p.evPool === 'number') sumEv += p.evPool;
      if (typeof p.charmId === 'string') sumCharms += 1;
      if (typeof p.itemId === 'string') {
        firstIcon = p.itemId;
        sumItemUnits += typeof p.count === 'number' ? p.count : 1;
      }
    }

    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      const box = h.v3.hunts[capturedKind].tempBox;
      if (box.length === 0) return prev;
      const nextItems = { ...h.items };
      const nextCharms = [...h.charmInventory];
      let evGain = 0;
      let expGain = 0;

      for (const entry of box) {
        const p = entry.payload;
        if (typeof p.itemId === 'string') {
          const addCount = typeof p.count === 'number' ? p.count : 1;
          nextItems[p.itemId] = (nextItems[p.itemId] ?? 0) + addCount;
        }
        if (typeof p.charmId === 'string') {
          nextCharms.push(p.charmId);
        }
        if (typeof p.evPool === 'number') {
          evGain += p.evPool;
        }
        if (typeof p.exp === 'number') {
          expGain += p.exp * expMult;
        }
      }

      const costumeBonus = COSTUMES_BY_ID[h.equippedCostumeId]?.bonus;
      const nextParty =
        expGain > 0 && h.party.length > 0
          ? h.party.map((sp, idx) => {
              if (idx !== 0) return sp;
              const copy = cloneSprite(sp);
              addExp(copy, expGain, costumeBonus);
              return copy;
            })
          : h.party;

      return {
        ...h,
        items: nextItems,
        charmInventory: nextCharms,
        party: nextParty,
        v3: {
          ...h.v3,
          evPool: h.v3.evPool + evGain,
          hunts: {
            ...h.v3.hunts,
            [capturedKind]: { ...h.v3.hunts[capturedKind], tempBox: [] },
          },
        },
      };
    });

    setHoveredLoot(null);
    audio.playSfx('pickupSweep');
    const summaryParts: string[] = [];
    if (sumItemUnits > 0) summaryParts.push(`道具 ×${sumItemUnits}`);
    if (sumExp > 0) {
      summaryParts.push(
        `${leadName} 经验 +${sumExp.toLocaleString()}${doubleGrowthActive ? '（双倍成长 ×2）' : ''}`,
      );
    }
    if (sumCharms > 0) summaryParts.push(`护符 ×${sumCharms}`);
    if (sumEv > 0) summaryParts.push(`努力值池 +${sumEv}`);
    const summary = summaryParts.join(' · ') || `战利品 ×${itemsToCollect.length}`;
    setTicker(`一键拾取成功：${summary}！`);
    onPickupToast?.({
      itemId: sumEv > 0 ? 'ev_fruit' : firstIcon,
      itemName: `${cfg.title}战利品`,
      count: itemsToCollect.length,
      message: `一键拾取：${summary}！`,
    });
    onToast(`一键拾取完成！${summary}`);
  };

  return (
    <FlashModal
      variant="crimson"
      width={856}
      height={632}
      maxHeight={652}
      title={cfg.title}
      icon="feast"
      onClose={onClose}
      headerLeft={
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <div
            style={{
              padding: '3px 10px',
              borderRadius: 6,
              background: '#1E0803',
              border: '1.5px solid #E59822',
              color: '#FFE577',
              fontSize: 13,
              fontWeight: 900,
              letterSpacing: '0.05em',
              whiteSpace: 'nowrap',
            }}
            className="tabular"
          >
            {activeKind === 'feast'
              ? `累积经验: ${String(mod.totalExp).padStart(7, '0')}`
              : activeKind === 'train'
                ? `努力池: ${hydrated.v3.evPool} · 今日 ${mod.todayTries} 次`
                : `今日次数: ${String(mod.todayTries).padStart(3, '0')}`}
          </div>
          {doubleGrowthActive && (activeKind === 'feast' || activeKind === 'train') && (
            <DoubleGrowthBadge compact />
          )}
        </div>
      }
      headerRight={
        <div className="flash-currency-pill">
          <PearlDot size={16} />
          <span>{hydrated.pearls.toLocaleString()}</span>
        </div>
      }
      bodyStyle={{
        padding: '7px 14px 9px',
        display: 'flex',
        flexDirection: 'column',
        gap: 5,
        overflowY: 'auto',
      }}
    >
      {/* 4-Module Switcher Pills */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
        {HUNT_NAV.map((tab) => {
          const active = tab.kind === activeKind;
          const cnt = hydrated.v3.hunts[tab.kind].tempBox.length;
          return (
            <button
              key={tab.kind}
              type="button"
              className={`sn-tab ${active ? 'active' : ''}`}
              onClick={() => switchKind(tab.kind)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '5px 13px',
                fontSize: 13.5,
              }}
            >
              <span>{tab.label}</span>
              {cnt > 0 && (
                <span
                  className="tabular"
                  style={{
                    padding: '0 6px',
                    borderRadius: 999,
                    background: active ? '#2A0E04' : '#FF7A14',
                    color: active ? '#FFE878' : '#FFFFFF',
                    fontSize: 12,
                    fontWeight: 900,
                  }}
                >
                  {cnt}
                </span>
              )}
            </button>
          );
        })}

        {activeKind === 'train' && onOpenEvAllocator && (
          <button
            type="button"
            className="flash-btn-blue"
            onClick={() => {
              audio.playSfx('click');
              onOpenEvAllocator();
            }}
            style={{ marginLeft: 'auto', padding: '5px 12px', fontSize: 13 }}
          >
            打开努力值分配仪 →
          </button>
        )}
      </div>

      {/* Server Quota & Batch Voucher Strip */}
      <ModalQuotaPanel
        quota={quota}
        activityKey="hunt_feast"
        onToast={onToast}
        showDoubleGrowth={activeKind === 'feast' || activeKind === 'train'}
        compact
      />

      {/* Flavor Ticker */}
      <div
        style={{
          padding: '4px 12px',
          borderRadius: 6,
          background: 'linear-gradient(90deg, rgba(28,8,3,0.92), rgba(74,24,6,0.92), rgba(28,8,3,0.92))',
          border: '1.5px solid #D98A1C',
          color: '#FFEFA8',
          fontSize: 13,
          fontWeight: 800,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexShrink: 0,
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <HandPaintedIcon name="sparkle" size={15} color="#FFD34F" />
          <span>{ticker || navMeta.defaultTicker}</span>
        </span>
        {activeKind === 'feast' && (
          <span
            className="tabular"
            style={{
              fontSize: 12.5,
              fontWeight: 900,
              color: mod.round % 3 === 0 ? '#7CFF7A' : '#FFD36B',
              whiteSpace: 'nowrap',
            }}
          >
            {mod.round % 3 === 0 ? '★ 本轮大厨馈赠！' : `距大厨馈赠：${3 - (mod.round % 3)} 轮`}
          </span>
        )}
      </div>

      {/* 8 x 2 = 16-Slot Temporary Loot Box */}
      <div
        className="flash-inset"
        style={{
          padding: '6px 10px',
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
          flexShrink: 0,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 13,
            fontWeight: 900,
            color: '#FFE499',
          }}
        >
          <span className="tabular">
            暂存箱（{mod.tempBox.length} / {HUNT_TEMP_BOX_CAP}）
          </span>
          <span style={{ color: hoveredLoot ? '#8EFFA8' : '#E5C694', fontWeight: 800 }}>
            {hoveredLoot
              ? `${hoveredLoot.label} — ${hoveredLoot.subLabel}`
              : '悬停格子查看战利品详情，满 16 格前记得一键拾取！'}
          </span>
        </div>

        <div className="sn-hunt-grid-16" style={{ gap: 4, maxHeight: 82 }}>
          {Array.from({ length: HUNT_TEMP_BOX_CAP }).map((_, idx) => {
            const loot = mod.tempBox[idx];
            if (!loot) {
              return <div key={idx} className="sn-hunt-slot" style={{ height: 37, aspectRatio: 'auto' }} aria-hidden="true" />;
            }
            const charmDef = loot.kind === 'charm' ? CHARMS_BY_ID[loot.iconId] : undefined;
            return (
              <div
                key={loot.id}
                className={`sn-hunt-slot is-filled rarity-${loot.rarity}`}
                style={{ height: 37, aspectRatio: 'auto', cursor: 'pointer' }}
                title={`${loot.label} · ${loot.subLabel}`}
                onMouseEnter={() => setHoveredLoot(loot)}
                onMouseLeave={() => setHoveredLoot((cur) => (cur?.id === loot.id ? null : cur))}
              >
                {charmDef ? (
                  <CharmGemIcon color={charmDef.color} size={30} />
                ) : (
                  <ItemSpriteIcon itemId={loot.iconId} size={32} alt={loot.label} />
                )}
                <span
                  style={{
                    position: 'absolute',
                    bottom: 2,
                    right: 3,
                    padding: '0 4px',
                    borderRadius: 3,
                    background: 'rgba(27, 9, 4, 0.84)',
                    color:
                      loot.rarity === 'rare'
                        ? '#F0ABFC'
                        : loot.rarity === 'good'
                          ? '#7DD3FC'
                          : '#FEF08A',
                    fontSize: 10.5,
                    fontWeight: 900,
                    lineHeight: 1.25,
                  }}
                >
                  {loot.rarity === 'rare' ? '稀' : loot.rarity === 'good' ? '良' : '普'}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Middle 3-Tier Progression Cards + Bold Glowing Amber ▶ Arrows */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          alignItems: 'stretch',
          justifyContent: 'center',
          gap: 10,
          padding: '6px 2px 4px',
        }}
      >
        {cfg.tiers.map((tierCfg, idx) => {
          const card = navMeta.tierCards[idx];
          const isCurrent = mod.tier === tierCfg.level;
          return (
            <React.Fragment key={tierCfg.level}>
              <div
                style={{
                  flex: 1,
                  minWidth: 0,
                  position: 'relative',
                  borderRadius: 10,
                  padding: '8px 10px 9px',
                  boxSizing: 'border-box',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 3,
                  background: isCurrent
                    ? 'linear-gradient(180deg, #6E2B0D 0%, #3F1404 100%)'
                    : 'linear-gradient(180deg, #34211A 0%, #1F120E 100%)',
                  border: isCurrent ? '3px solid #FFD34F' : '2px solid #6B4A3A',
                  boxShadow: isCurrent
                    ? '0 0 14px rgba(255, 200, 56, 0.42), inset 0 2px 0 rgba(255, 248, 198, 0.35), 0 3px 0 #1B0904'
                    : 'inset 0 2px 6px rgba(0,0,0,0.55)',
                  filter: isCurrent ? 'none' : 'grayscale(0.9) brightness(0.75)',
                  transition: 'transform 120ms ease, filter 120ms ease, border-color 120ms ease',
                  transform: isCurrent ? 'scale(1.01)' : 'scale(0.99)',
                }}
              >
                {isCurrent && (
                  <span
                    style={{
                      position: 'absolute',
                      top: -10,
                      right: 10,
                      padding: '1px 8px',
                      borderRadius: 5,
                      background: 'linear-gradient(180deg, #FFE866 0%, #F59E0B 100%)',
                      border: '2px solid #1B0904',
                      color: '#2B0F02',
                      fontSize: 12,
                      fontWeight: 900,
                      transform: 'rotate(5deg)',
                      boxShadow: '0 2px 0 #1B0904',
                    }}
                  >
                    当前
                  </span>
                )}

                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 900,
                    lineHeight: 1.2,
                    color: isCurrent ? '#FFD86E' : '#C9B8AE',
                  }}
                >
                  第 {tierCfg.level} 阶
                </div>

                <div
                  style={{
                    width: 48,
                    height: 48,
                    flexShrink: 0,
                    borderRadius: '50%',
                    background: `radial-gradient(circle, ${card.accent}55 0%, rgba(20,7,3,0.9) 74%)`,
                    border: `2px solid ${isCurrent ? '#FFD34F' : '#6A564A'}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <ItemSpriteIcon itemId={card.icon} size={34} alt={card.name} glow={isCurrent} />
                </div>

                <div style={{ textAlign: 'center', paddingBottom: 2 }}>
                  <div style={{ fontSize: 14.5, fontWeight: 900, lineHeight: 1.2, color: '#FFFDF2' }}>{card.name}</div>
                  <div
                    style={{
                      fontSize: 12.5,
                      fontWeight: 800,
                      lineHeight: 1.25,
                      color: isCurrent ? '#FFE6A8' : '#C4B3A8',
                      marginTop: 2,
                    }}
                  >
                    {card.sub}
                  </div>
                </div>

                <div
                  className="tabular"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '2px 10px',
                    borderRadius: 999,
                    background: '#1C0802',
                    border: '1.5px solid #B86E1B',
                    fontSize: 12.5,
                    fontWeight: 900,
                    lineHeight: 1.25,
                    color: '#FFE478',
                    flexShrink: 0,
                  }}
                >
                  <PearlDot size={12} />
                  <span>{tierCfg.cost} 珍珠</span>
                </div>
              </div>

              {idx < 2 && (
                <div
                  aria-hidden="true"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 24,
                    fontWeight: 900,
                    color: mod.tier > tierCfg.level ? '#FFE866' : '#E59822',
                    textShadow: '0 0 8px rgba(255, 198, 48, 0.8), 0 2px 0 #1B0904',
                    flexShrink: 0,
                  }}
                >
                  ▶
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>

      {/* Bottom Action Bar */}
      <div
        className="flash-subcard"
        style={{
          padding: '7px 12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexShrink: 0,
        }}
      >
        <div style={{ flex: 1, minWidth: 160 }}>
          <div style={{ fontSize: 13, fontWeight: 900, color: '#FFE89C' }}>
            当前：{navMeta.tierCards[mod.tier - 1]?.name}
          </div>
          <div style={{ fontSize: 12.5, fontWeight: 800, color: '#E8CCA0' }}>
            {cfg.tiers[mod.tier - 1]?.hint}
          </div>
        </div>

        <button
          type="button"
          className="sn-btn-slant"
          disabled={rolling || isQuotaUnready || isExhausted || hydrated.pearls < cost || mod.tempBox.length >= HUNT_TEMP_BOX_CAP}
          onClick={() => void handleRoll(1)}
          style={{ padding: '7px 22px', fontSize: 15, minHeight: 38 }}
        >
          <HandPaintedIcon name="flame" size={18} />
          <span>
            {rolling
              ? '进行中…'
              : isQuotaUnready
                ? getQuotaBlockingButtonLabel(quota)
                : isExhausted
                  ? '今日次数已用完'
                  : cfg.buttonLabel}
          </span>
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexShrink: 0 }}>
          <div
            className="tabular"
            style={{
              textAlign: 'right',
              fontSize: 12.5,
              fontWeight: 900,
              color: '#FFE4A3',
              lineHeight: 1.3,
              marginRight: 2,
            }}
          >
            <div>第 {mod.round} 轮</div>
            <div style={{ color: '#FFD34F' }}>消耗 {cost} 珍珠</div>
          </div>

          <button
            type="button"
            className="flash-btn-green"
            disabled={rolling || mod.tempBox.length === 0}
            onClick={() => void handlePickupAll()}
            style={{ padding: '7px 12px', fontSize: 13 }}
          >
            一键拾取 ({mod.tempBox.length})
          </button>

          <button
            type="button"
            className="flash-btn-blue"
            disabled={rolling || isQuotaUnready || isExhausted || !canQuickBurst || hydrated.pearls < cost || mod.tempBox.length >= HUNT_TEMP_BOX_CAP}
            onClick={() => void handleRoll(5)}
            title={
              isQuotaUnready
                ? getQuotaBlockingMessage(quota)
                : isExhausted
                  ? '今日次数已用完，可使用上方重置券补充！'
                  : canQuickBurst
                    ? '连续进行最多 5 轮！'
                    : '荣誉 VIP 2 免费解锁一键速成！'
            }
            style={{ padding: '7px 11px', fontSize: 13 }}
          >
            {!canQuickBurst && <HandPaintedIcon name="shield" size={14} />}
            <span>一键速成</span>
          </button>
        </div>
      </div>
    </FlashModal>
  );
};

// ==================== 6. ConstellationModal（小屋 · 十二星座） ====================

export type ConstellationModalProps = V3ModalBaseProps;

const EXTRA_STAR_COST_PEARLS = 400;

export const ConstellationModal: React.FC<ConstellationModalProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  quota,
  authoritativeAction,
}) => {
  const hydrated = useMemo(() => ensureV3State(save), [save]);
  const cons = hydrated.v3.constellation;
  const [viewIndex, setViewIndex] = useState<number>(() =>
    Math.min(ZODIAC_SIGNS.length - 1, Math.max(0, cons.signIndex)),
  );
  const [lighting, setLighting] = useState(false);

  useEffect(() => {
    setViewIndex(Math.min(ZODIAC_SIGNS.length - 1, Math.max(0, cons.signIndex)));
  }, [cons.signIndex]);

  const sign = ZODIAC_SIGNS[viewIndex] ?? ZODIAC_SIGNS[0];
  const isCompletedPast = viewIndex < cons.signIndex;
  const isLockedFuture = viewIndex > cons.signIndex;
  const isCurrentSign = viewIndex === cons.signIndex;
  const litSet = useMemo(
    () =>
      isCompletedPast
        ? new Set(sign.stars.map((s) => s.index))
        : isCurrentSign
          ? new Set(cons.litStars)
          : new Set<number>(),
    [isCompletedPast, isCurrentSign, cons.litStars, sign.stars],
  );
  const nextStar = isCurrentSign ? sign.stars.find((s) => !litSet.has(s.index)) ?? null : null;
  const allCurLit = isCurrentSign && litSet.size >= sign.stars.length;
  const hasNextZodiac = cons.signIndex < ZODIAC_SIGNS.length - 1;

  const vipLv = hydrated.v3.honorVip.level;
  const maxFree = 3 + (vipLv >= 5 ? 1 : 0);
  const isQuotaBlocking = isQuotaSyncBlocking(quota);
  const constAct = quota?.status === 'ready' ? (quota.state?.activities.constellation ?? null) : null;
  const isQuotaUnready = isQuotaBlocking || Boolean(quota && quota.status !== 'guest' && !constAct);
  const isConstUnlimited = Boolean(
    constAct && (constAct.mode === 'unlimited' || constAct.remaining === null),
  );
  const freeLeft = constAct
    ? isConstUnlimited
      ? Number.POSITIVE_INFINITY
      : Math.max(0, constAct.remaining ?? 0)
    : isQuotaUnready
      ? 0
      : cons.todayFreeLeft;
  const hasFreeStar = !isQuotaUnready && (isConstUnlimited || freeLeft > 0);
  const cpBreakdown = useMemo(() => calcTrainerCpBreakdown(hydrated), [hydrated]);

  const totalReducePct = useMemo(() => {
    let pct = 0;
    for (let i = 0; i < cons.signIndex && i < ZODIAC_SIGNS.length; i++) {
      pct += ZODIAC_SIGNS[i].stars.length * ZODIAC_SIGNS[i].lowGradeReducePerStar;
    }
    const cur = ZODIAC_SIGNS[cons.signIndex];
    if (cur) pct += cons.litStars.length * cur.lowGradeReducePerStar;
    return Number(pct.toFixed(1));
  }, [cons.signIndex, cons.litStars]);

  const handleLightStar = async (starIdx?: number) => {
    if (!isCurrentSign || !nextStar || lighting) return;
    if (isQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getQuotaBlockingMessage(quota));
      return;
    }
    if (starIdx !== undefined && starIdx !== nextStar.index) {
      onToast(`请按星脉顺序点亮下一颗星：【${nextStar.label}】！`);
      return;
    }
    const useFree = hasFreeStar;
    if (!useFree && hydrated.pearls < EXTRA_STAR_COST_PEARLS) {
      onToast(
        `今日免费星光已用完，加点需要 ${EXTRA_STAR_COST_PEARLS} 珍珠，也可用重置券补充或等每日 00:00 刷新！`,
      );
      return;
    }
    if (authoritativeAction?.enabled) {
      setLighting(true);
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionGachaConstellationDraw({
            slotIndex,
            expectedVersion,
            action: 'light',
            signIndex: cons.signIndex,
            starIndex: nextStar.index,
            usePearls: !useFree,
          }),
        );
        if (!res) return;
        const r = res.result;
        audio.playSfx(r.completedSign ? 'evolve' : 'buff');
        onToast(
          r.completedSign
            ? `星宫圆满！【${r.signName}】全部点亮，全队额外获得 +${r.signCompleteBonusCp} 战力！`
            : `点亮【${r.starLabel ?? nextStar.label}】！全队战力 +${r.bonusCp}！`,
        );
      } finally {
        setLighting(false);
      }
      return;
    }
    if (useFree && constAct) {
      setLighting(true);
      try {
        const res = await quota!.consume('constellation', 1);
        if (!res) {
          onToast('今日免费星光次数不足，可使用重置券或珍珠继续点亮！');
          return;
        }
      } finally {
        setLighting(false);
      }
    }
    const targetIdx = nextStar.index;
    const targetLabel = nextStar.label;
    const targetCp = nextStar.bonusCp;
    const willComplete = litSet.size + 1 >= sign.stars.length;

    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      const cur = h.v3.constellation;
      if (cur.litStars.includes(targetIdx)) return prev;
      if (!useFree && h.pearls < EXTRA_STAR_COST_PEARLS) return prev;
      const nextLit = [...cur.litStars, targetIdx];
      return recordDailyTask(
        {
          ...h,
          pearls: useFree ? h.pearls : h.pearls - EXTRA_STAR_COST_PEARLS,
          daily: {
            ...h.daily,
            constellationStars: h.daily.constellationStars + 1,
          },
          v3: {
            ...h.v3,
            constellation: {
              ...cur,
              litStars: nextLit,
              todayFreeLeft: constAct
                ? cur.todayFreeLeft
                : useFree
                  ? Math.max(0, cur.todayFreeLeft - 1)
                  : 0,
            },
          },
        },
        'act_constellation',
      ).save;
    });
    audio.playSfx(willComplete ? 'evolve' : 'buff');
    onToast(
      willComplete
        ? `星宫圆满！【${sign.name}】全部点亮，全队额外获得 +${sign.bonusCpComplete} 战力！`
        : `点亮【${targetLabel}】！全队战力 +${targetCp}！`,
    );
  };

  const handleAdvanceSign = async () => {
    if (!allCurLit || !hasNextZodiac || lighting) return;
    if (authoritativeAction?.enabled) {
      setLighting(true);
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionGachaConstellationDraw({
            slotIndex,
            expectedVersion,
            action: 'advance',
          }),
        );
        if (!res) return;
        audio.playSfx('badge');
        onToast(`踏入新星宫：【${res.result.signName}】已开启！`);
      } finally {
        setLighting(false);
      }
      return;
    }
    const nextDef = ZODIAC_SIGNS[cons.signIndex + 1];
    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      return {
        ...h,
        v3: {
          ...h.v3,
          constellation: {
            ...h.v3.constellation,
            signIndex: Math.min(ZODIAC_SIGNS.length - 1, h.v3.constellation.signIndex + 1),
            litStars: [],
          },
        },
      };
    });
    audio.playSfx('badge');
    onToast(`踏入新星宫：【${nextDef.name}】已开启！`);
  };

  return (
    <FlashModal
      variant="crimson"
      backdropImage="./assets/maps/bg_constellation_sky.jpg"
      backdropScrim="rgba(10, 14, 42, 0.42)"
      width={844}
      height={624}
      maxHeight={650}
      title="小屋 · 十二星座"
      icon="goal"
      onClose={onClose}
      headerLeft={
        <span
          className="tabular"
          style={{
            padding: '3px 10px',
            borderRadius: 999,
            background: '#161B44',
            border: '1.5px solid #7CE8FF',
            color: '#C2F6FF',
            fontSize: 13,
            fontWeight: 900,
          }}
        >
          全队战力 +{cpBreakdown.constellationCp}
        </span>
      }
      headerRight={
        <div className="flash-currency-pill">
          <PearlDot size={16} />
          <span>{hydrated.pearls.toLocaleString()}</span>
        </div>
      }
      bodyStyle={{
        padding: '8px 14px 9px',
        display: 'flex',
        flexDirection: 'column',
        gap: 7,
        overflowY: 'auto',
      }}
    >
      {/* Zodiac Switcher Pills with Bespoke SVG Constellation Emblems */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {ZODIAC_SIGNS.map((z, idx) => {
          const active = idx === viewIndex;
          const done = idx < cons.signIndex || (idx === cons.signIndex && cons.litStars.length >= z.stars.length);
          const locked = idx > cons.signIndex;
          const emblemColor = active ? '#2B1002' : z.accentColor;
          return (
            <button
              key={z.id}
              type="button"
              className={`sn-tab ${active ? 'active' : ''}`}
              onClick={() => {
                audio.playSfx('click');
                setViewIndex(idx);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 13.5,
                padding: '5px 13px',
              }}
            >
              <svg width="15" height="15" viewBox="0 0 20 20" aria-hidden="true">
                {z.id === 'aries' ? (
                  <path
                    d="M3.5 8.5C3.5 5 6.5 3.5 8.5 5.5C9.5 6.5 10 8.5 10 16.5M16.5 8.5C16.5 5 13.5 3.5 11.5 5.5C10.5 6.5 10 8.5 10 16.5"
                    fill="none"
                    stroke={emblemColor}
                    strokeWidth="2.1"
                    strokeLinecap="round"
                  />
                ) : z.id === 'taurus' ? (
                  <>
                    <path
                      d="M4.5 3.8C4.5 7 7 8.8 10 8.8C13 8.8 15.5 7 15.5 3.8"
                      fill="none"
                      stroke={emblemColor}
                      strokeWidth="2.1"
                      strokeLinecap="round"
                    />
                    <circle cx="10" cy="13.2" r="4.3" fill="none" stroke={emblemColor} strokeWidth="2.1" />
                  </>
                ) : z.id === 'gemini' ? (
                  <path
                    d="M4.5 4.2Q10 6.5 15.5 4.2M4.5 15.8Q10 13.5 15.5 15.8M7.6 5.4V14.6M12.4 5.4V14.6"
                    fill="none"
                    stroke={emblemColor}
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                ) : z.id === 'cancer' ? (
                  <>
                    <circle cx="6.2" cy="7.2" r="2.5" fill="none" stroke={emblemColor} strokeWidth="1.9" />
                    <path d="M8.5 5.6C12 4.4 15.2 5.8 16.5 8.6" fill="none" stroke={emblemColor} strokeWidth="1.9" strokeLinecap="round" />
                    <circle cx="13.8" cy="12.8" r="2.5" fill="none" stroke={emblemColor} strokeWidth="1.9" />
                    <path d="M11.5 14.4C8 15.6 4.8 14.2 3.5 11.4" fill="none" stroke={emblemColor} strokeWidth="1.9" strokeLinecap="round" />
                  </>
                ) : (
                  <polygon
                    points="10,2 12.4,7.4 18,8 13.8,12 15,17.6 10,14.6 5,17.6 6.2,12 2,8 7.6,7.4"
                    fill={emblemColor}
                  />
                )}
              </svg>
              <span>{z.name}</span>
              {done && <HandPaintedIcon name="check" size={14} color={active ? '#14532D' : '#86EFAC'} />}
              {locked && <HandPaintedIcon name="shield" size={13} />}
            </button>
          );
        })}
        <span
          className="tabular"
          style={{
            marginLeft: 'auto',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '4px 10px',
            borderRadius: 999,
            background: 'rgba(14, 22, 56, 0.85)',
            border: '1.5px solid #FFD34F',
            color: '#FFE88A',
            fontSize: 13,
            fontWeight: 900,
          }}
        >
          <span>今日免费激活剩余:</span>
          {isQuotaUnready && quota?.status === 'loading' && <InlineSpinner size={13} tone="gold" />}
          <span>
            {isQuotaUnready
              ? quota?.status === 'loading'
                ? '读取中…'
                : '暂不可用'
              : constAct
                ? isConstUnlimited
                  ? '不限次'
                  : `${freeLeft} / ${constAct.limit ?? 3}`
                : `${cons.todayFreeLeft} / ${maxFree}`}
          </span>
        </span>
      </div>

      {/* Server Quota & Batch Voucher Strip */}
      <ModalQuotaPanel quota={quota} activityKey="constellation" onToast={onToast} compact />

      {/* Main Split: Interactive SVG Star Map + Info Panel */}
      <div style={{ flex: 1, display: 'flex', gap: 12, minHeight: 280 }}>
        {/* Midnight Nebula Star Map */}
        <div
          className="w56-astro-sky"
          style={{
            border: `2.5px solid ${sign.accentColor}`,
          }}
        >
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="xMidYMid meet"
            style={{ width: '100%', height: '100%', display: 'block' }}
            role="img"
            aria-label={`${sign.name}星图`}
          >
            {/* Twinkling midnight nebula background stars */}
            {[
              [8, 14], [19, 82], [31, 12], [45, 88], [58, 14],
              [72, 18], [86, 78], [92, 52], [11, 44], [66, 86],
              [24, 34], [80, 32], [52, 26], [36, 74], [88, 16],
            ].map(([bx, by], i) => (
              <circle
                key={i}
                cx={bx}
                cy={by}
                r={i % 3 === 0 ? 0.72 : 0.45}
                fill={i % 4 === 0 ? '#FFE89C' : '#E0F2FE'}
                className="w56-astro-twinkle"
                style={{ animationDelay: `${(i % 5) * 0.45}s` }}
              />
            ))}

            {/* Connected edges */}
            {sign.edges.map(([a, b], i) => {
              const sa = sign.stars[a];
              const sb = sign.stars[b];
              if (!sa || !sb) return null;
              const bothLit = litSet.has(a) && litSet.has(b);
              return (
                <line
                  key={i}
                  x1={sa.x}
                  y1={sa.y}
                  x2={sb.x}
                  y2={sb.y}
                  stroke={bothLit ? '#FFE866' : 'rgba(148, 197, 255, 0.42)'}
                  strokeWidth={bothLit ? 1.15 : 0.65}
                  strokeDasharray={bothLit ? undefined : '1.8 1.5'}
                  strokeLinecap="round"
                />
              );
            })}

            {/* Interactive star nodes */}
            {sign.stars.map((node) => {
              const lit = litSet.has(node.index);
              const isNext = nextStar?.index === node.index;
              return (
                <g
                  key={node.index}
                  onClick={() => void handleLightStar(node.index)}
                  style={{ cursor: isNext ? 'pointer' : 'default' }}
                >
                  {isNext && (
                    <circle
                      cx={node.x}
                      cy={node.y}
                      r="5.6"
                      fill="rgba(76, 232, 255, 0.24)"
                      stroke="#58F0FF"
                      strokeWidth="0.9"
                    />
                  )}
                  {lit && (
                    <circle
                      cx={node.x}
                      cy={node.y}
                      r="4.6"
                      fill="rgba(255, 224, 90, 0.28)"
                    />
                  )}
                  <circle
                    cx={node.x}
                    cy={node.y}
                    r={lit ? 2.8 : isNext ? 2.9 : 2.1}
                    fill={lit ? '#FFE866' : isNext ? '#66F0FF' : '#4A5B82'}
                    stroke="#0B1026"
                    strokeWidth="0.7"
                  />
                  {lit && (
                    <circle cx={node.x - 0.6} cy={node.y - 0.6} r="0.8" fill="#FFFFFF" />
                  )}
                  <text
                    x={node.x}
                    y={node.y + (node.y > 72 ? -4.8 : 6.4)}
                    textAnchor="middle"
                    fontSize="3.3"
                    fontWeight="900"
                    fill={lit ? '#FFF7B8' : isNext ? '#8FF6FF' : '#A6BCE0'}
                    stroke="#0A0E24"
                    strokeWidth="0.9"
                    style={{ paintOrder: 'stroke fill', pointerEvents: 'none' }}
                  >
                    {node.label}
                  </text>
                </g>
              );
            })}
          </svg>

          <div
            style={{
              position: 'absolute',
              top: 10,
              left: 12,
              padding: '3px 10px',
              borderRadius: 999,
              background: 'rgba(10, 14, 38, 0.85)',
              border: `1.5px solid ${sign.accentColor}`,
              color: '#FFFFFF',
              fontSize: 13,
              fontWeight: 900,
            }}
          >
            {sign.name} · {sign.elementTag}（{litSet.size}/{sign.stars.length}）
          </div>
        </div>

        {/* Right Control & Bonus Column */}
        <div
          className="flash-subcard"
          style={{
            width: 266,
            flexShrink: 0,
            padding: 13,
            background: 'rgba(18, 22, 54, 0.92)',
            borderColor: '#7C9CE6',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 16, fontWeight: 900, color: '#FFE88A', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <HandPaintedIcon name="sparkle" size={16} color={sign.accentColor} />
              <span>{sign.name}祝福</span>
            </div>
            <div style={{ fontSize: 13, fontWeight: 800, color: '#DCE8FF', lineHeight: 1.5 }}>
              {sign.description}
            </div>

            <div
              style={{
                padding: '9px 11px',
                borderRadius: 8,
                background: 'rgba(8, 12, 32, 0.82)',
                border: '1.5px solid #4A66B0',
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
                fontSize: 13.5,
                fontWeight: 900,
              }}
              className="tabular"
            >
              <div style={{ color: '#7CE8FF' }}>
                一品出现率 -{totalReducePct}%
              </div>
              <div style={{ color: '#FFE866' }}>
                全队战力 +{cpBreakdown.constellationCp}
              </div>
              <div style={{ fontSize: 12.5, color: '#BBD0F5', fontWeight: 800 }}>
                本宫圆满奖励：额外 +{sign.bonusCpComplete} 战力
              </div>
            </div>

            {nextStar && (
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 8,
                  background: 'rgba(76, 232, 255, 0.14)',
                  border: '1.5px solid #58F0FF',
                  fontSize: 13,
                  fontWeight: 900,
                  color: '#E0FCFF',
                }}
              >
                下一颗星：{nextStar.label}（战力 +{nextStar.bonusCp}）
              </div>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            {isLockedFuture ? (
              <div
                style={{
                  padding: '10px',
                  borderRadius: 8,
                  background: 'rgba(255,255,255,0.08)',
                  color: '#CBD5E1',
                  fontSize: 13,
                  fontWeight: 900,
                  textAlign: 'center',
                }}
              >
                点亮上一座星宫后解锁
              </div>
            ) : isCompletedPast ? (
              <div
                style={{
                  padding: '10px',
                  borderRadius: 8,
                  background: 'rgba(74, 222, 128, 0.18)',
                  border: '1.5px solid #4ADE80',
                  color: '#BBF7D0',
                  fontSize: 13.5,
                  fontWeight: 900,
                  textAlign: 'center',
                }}
              >
                ✦ 本星宫已永久圆满！
              </div>
            ) : allCurLit ? (
              hasNextZodiac ? (
                <button
                  type="button"
                  className="sn-btn-slant"
                  disabled={lighting}
                  onClick={() => void handleAdvanceSign()}
                  style={{ width: '100%', padding: '10px 14px', fontSize: 15 }}
                >
                  <HandPaintedIcon name="star" size={16} color="#FFFFFF" />
                  <span>{lighting ? '开启中…' : '开启下一星宫 →'}</span>
                </button>
              ) : (
                <div
                  style={{
                    padding: '10px',
                    borderRadius: 8,
                    background: 'rgba(255, 224, 90, 0.2)',
                    border: '1.5px solid #FFE85E',
                    color: '#FFF9C4',
                    fontSize: 13.5,
                    fontWeight: 900,
                    textAlign: 'center',
                  }}
                >
                  ✦ 全部星宫均已点亮！
                </div>
              )
            ) : (
              <>
                <button
                  type="button"
                  className="sn-btn-slant"
                  disabled={lighting || isQuotaUnready || (!hasFreeStar && hydrated.pearls < EXTRA_STAR_COST_PEARLS)}
                  onClick={() => void handleLightStar()}
                  style={{ width: '100%', padding: '10px 14px', fontSize: 15, minHeight: 42 }}
                >
                  <HandPaintedIcon name="sparkle" size={16} />
                  <span>
                    {lighting
                      ? '点亮中…'
                      : isQuotaUnready
                        ? getQuotaBlockingButtonLabel(quota)
                        : hasFreeStar
                          ? '激活星辰（免费）'
                          : `激活星辰（${EXTRA_STAR_COST_PEARLS} 珍珠）`}
                  </span>
                </button>
                {!isQuotaUnready && !hasFreeStar && (
                  <div
                    style={{
                      padding: '5px 8px',
                      borderRadius: 7,
                      background: 'rgba(10, 14, 38, 0.78)',
                      border: '1.4px solid #5D7CD8',
                      color: '#CFE3FF',
                      fontSize: 12,
                      fontWeight: 800,
                      textAlign: 'center',
                      lineHeight: 1.35,
                    }}
                  >
                    每日 00:00 刷新免费星光，或用上方重置券加次
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </FlashModal>
  );
};

// ==================== 7. QuwanTimesModal（《趣丸时报》每周小明星） ====================

export interface QuwanTimesModalProps extends V3ModalBaseProps {
  onPickupToast?: V3PickupToastFn;
}

function resolveWeeklyIssueByWeekKey(weekKey: string): (typeof QUWAN_TIMES_ISSUES)[number] {
  const match = /^(\d{4})-W(\d{1,2})$/.exec(weekKey.trim());
  if (match) {
    const year = Number(match[1]);
    const week = Number(match[2]);
    const serial = year * 53 + week;
    const idx =
      ((serial % QUWAN_TIMES_ISSUES.length) + QUWAN_TIMES_ISSUES.length) %
      QUWAN_TIMES_ISSUES.length;
    return QUWAN_TIMES_ISSUES[idx] ?? QUWAN_TIMES_ISSUES[0];
  }
  let hash = 0;
  for (let i = 0; i < weekKey.length; i += 1) {
    hash = (hash * 31 + weekKey.charCodeAt(i)) >>> 0;
  }
  return QUWAN_TIMES_ISSUES[hash % QUWAN_TIMES_ISSUES.length] ?? QUWAN_TIMES_ISSUES[0];
}

export const QuwanTimesModal: React.FC<QuwanTimesModalProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  quota,
  onPickupToast,
}) => {
  const hydrated = useMemo(() => ensureV3State(save), [save]);
  const qt = hydrated.v3.quwanTimes;
  const isOnlineQuota = Boolean(quota && quota.status !== 'guest');
  const isQuotaBlocking = isQuotaSyncBlocking(quota);
  const starAct =
    quota?.status === 'ready' ? (quota.state?.activities.quwan_times_star ?? null) : null;
  const isStarQuotaUnready =
    isQuotaBlocking || Boolean(quota && quota.status !== 'guest' && !starAct);
  const isStarUnlimited = Boolean(
    starAct && (starAct.mode === 'unlimited' || starAct.remaining === null),
  );

  const activeWeekKey = quota?.state?.serverWeek || getAuthoritativeIslandClock().serverWeek;
  const currentIssueDef = useMemo(() => {
    if (isOnlineQuota) {
      return resolveWeeklyIssueByWeekKey(activeWeekKey);
    }
    return QUWAN_TIMES_ISSUES.find((i) => i.issueNo === qt.issueNo) ?? QUWAN_TIMES_ISSUES[0];
  }, [isOnlineQuota, activeWeekKey, qt.issueNo]);
  const currentIssueNo = currentIssueDef.issueNo;

  const [page, setPage] = useState<1 | 2>(1);
  const [viewingIssueNo, setViewingIssueNo] = useState<number>(currentIssueNo);
  const [heartBurst, setHeartBurst] = useState(false);
  const [catchingStar, setCatchingStar] = useState(false);
  const manualIssueSelectRef = useRef(false);

  useEffect(() => {
    if (!manualIssueSelectRef.current) {
      setViewingIssueNo(currentIssueNo);
    }
  }, [currentIssueNo]);

  useEffect(() => {
    if (!isOnlineQuota || isStarQuotaUnready) return;
    if (qt.weekKey === activeWeekKey && qt.issueNo === currentIssueNo) return;
    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      const prevQt = h.v3.quwanTimes;
      if (prevQt.weekKey === activeWeekKey && prevQt.issueNo === currentIssueNo) return prev;
      const weekChanged = prevQt.weekKey !== activeWeekKey;
      return {
        ...h,
        v3: {
          ...h.v3,
          quwanTimes: {
            weekKey: activeWeekKey,
            issueNo: currentIssueNo,
            featuredSpeciesId: currentIssueDef.featuredSpeciesId,
            teasedP1: weekChanged ? false : prevQt.teasedP1,
            claimedP2: weekChanged ? false : prevQt.claimedP2,
          },
        },
      };
    });
  }, [
    isOnlineQuota,
    isStarQuotaUnready,
    qt.weekKey,
    qt.issueNo,
    activeWeekKey,
    currentIssueNo,
    currentIssueDef.featuredSpeciesId,
    onUpdateSave,
  ]);

  const issue =
    QUWAN_TIMES_ISSUES.find((i) => i.issueNo === viewingIssueNo) ?? QUWAN_TIMES_ISSUES[0];
  const isCurrentIssue = issue.issueNo === currentIssueNo;
  const starSpecies = getSpecies(issue.featuredSpeciesId);
  const teasedThisWeek = isOnlineQuota ? qt.weekKey === activeWeekKey && qt.teasedP1 : qt.teasedP1;
  const localClaimedThisWeek = isOnlineQuota
    ? qt.weekKey === activeWeekKey && qt.claimedP2
    : qt.claimedP2;
  const starClaimedThisWeek = starAct
    ? (!isStarUnlimited && (starAct.remaining ?? 1) <= 0) || localClaimedThisWeek
    : isStarQuotaUnready
      ? false
      : localClaimedThisWeek;

  const handleFlip = (nextPage: 1 | 2) => {
    if (nextPage === page) return;
    audio.playSfx('pageFlip');
    setPage(nextPage);
  };

  const handleTeaseP1 = () => {
    audio.playSfx('heartPop');
    setHeartBurst(true);
    window.setTimeout(() => setHeartBurst(false), 680);
    if (!isCurrentIssue) {
      onToast(`这是往期第 ${issue.issueNo} 期档案，切回本期第 ${currentIssueNo} 期就能免费扑抓小明星哦！`);
      return;
    }
    if (starClaimedThisWeek) {
      onToast(`你已经把本期的 ${issue.starName} 抱回家啦，下周一 00:00 刷新新一期哦！`);
      return;
    }
    if (!teasedThisWeek) {
      onUpdateSave((prev) => {
        const h = ensureV3State(prev);
        return {
          ...h,
          v3: {
            ...h.v3,
            quwanTimes: {
              ...h.v3.quwanTimes,
              weekKey: isOnlineQuota ? activeWeekKey : h.v3.quwanTimes.weekKey,
              issueNo: currentIssueNo,
              featuredSpeciesId: currentIssueDef.featuredSpeciesId,
              teasedP1: true,
            },
          },
        };
      });
    }
    onToast(`${issue.starName} 溜到第 2 页「本周关注」啦，快翻页扑抓！`);
  };

  const handleCatchP2 = async () => {
    if (!isCurrentIssue || !teasedThisWeek || catchingStar) return;
    if (isStarQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getQuotaBlockingMessage(quota));
      return;
    }
    if (starClaimedThisWeek) {
      onToast('本周小明星已经抱回家啦，下周一 00:00 刷新新一期哦！');
      return;
    }
    if (starAct) {
      setCatchingStar(true);
      try {
        const res = await quota!.consume('quwan_times_star', 1);
        if (!res) {
          onToast('本周小明星已经领过啦，下周一 00:00 刷新新一期哦！');
          return;
        }
      } finally {
        setCatchingStar(false);
      }
    }
    const isShiny = Math.random() < 0.08;
    const crown: 1 | 2 | 3 | 4 | 5 = isShiny ? 5 : Math.random() < 0.35 ? 4 : 3;
    const catchDay =
      quota?.status === 'ready' ? quota.displayDate : getVirtualDayKey(hydrated);
    const newbie = createSpriteInstance(starSpecies.id, 12, {
      crownTarget: crown,
      isShiny,
      caughtMap: `趣丸时报 · 第 ${issue.issueNo} 期`,
      caughtDate: catchDay,
    });
    const destIsParty = hydrated.party.length < MAX_PARTY_SIZE;
    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      const prevClaimedSameWeek = isOnlineQuota
        ? h.v3.quwanTimes.weekKey === activeWeekKey && h.v3.quwanTimes.claimedP2
        : h.v3.quwanTimes.claimedP2;
      if (prevClaimedSameWeek && !isStarUnlimited) return prev;
      const added = addSpriteToSave(h, newbie);
      return recordDailyTask(
        {
          ...added.next,
          v3: {
            ...h.v3,
            quwanTimes: {
              ...h.v3.quwanTimes,
              weekKey: isOnlineQuota ? activeWeekKey : h.v3.quwanTimes.weekKey,
              issueNo: currentIssueNo,
              featuredSpeciesId: currentIssueDef.featuredSpeciesId,
              teasedP1: true,
              claimedP2: true,
            },
          },
        },
        'act_catch',
      ).save;
    });
    audio.playSfx('catchSuccess');
    onPickupToast?.({
      itemName: `${isShiny ? '五品异色 ' : ''}${starSpecies.name}`,
      destination: destIsParty ? 'bag' : 'warehouse',
      iconSrc: getSpriteAssetPath(starSpecies.id, isShiny),
      message: `扑抓成功！${starSpecies.name} 已加入${destIsParty ? '随身队伍' : '精灵仓库'}！`,
    });
    onToast(
      `扑抓成功！本周小明星【${starSpecies.name}】（${crown}品${isShiny ? '异色！' : ''}）已免费带走！`,
    );
  };

  return (
    <FlashModal
      variant="parchment"
      width={822}
      height={504}
      title="趣丸时报"
      icon="times"
      onClose={onClose}
      headerLeft={
        <span
          style={{
            padding: '2px 10px',
            borderRadius: 5,
            background: '#6B2C0A',
            color: '#FFF6D8',
            fontSize: 13,
            fontWeight: 900,
          }}
        >
          第 {issue.issueNo} 期 {isCurrentIssue ? '· 本周' : '· 往期'}
        </span>
      }
      headerRight={
        <span
          style={{
            padding: '2px 10px',
            borderRadius: 5,
            background: '#4E2208',
            color: '#FFE8A3',
            fontSize: 13,
            fontWeight: 900,
          }}
          className="tabular"
        >
          第 {page} 页 / 共 2 页
        </span>
      }
      bodyStyle={{
        padding: '10px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: 9,
        color: '#2B1406',
        overflow: 'hidden',
      }}
    >
      {/* Classic 2013 Comic Newspaper Masthead */}
      <div className="w56-news-masthead">
        <span style={{ fontSize: 12.5, fontWeight: 900, color: '#4A1D06' }}>
          趣丸岛官方精灵周刊
        </span>
        <span
          style={{
            fontSize: 22,
            fontWeight: 900,
            letterSpacing: '0.12em',
            color: '#2B1003',
          }}
        >
          趣丸时报 · 第 {issue.issueNo} 期
        </span>
        <span style={{ fontSize: 12.5, fontWeight: 900, color: '#4A1D06' }}>
          {page === 1 ? '头版头条' : '本周关注'} · 下周一 00:00 刷新
        </span>
      </div>

      <CompactQuotaBlockingPill quota={quota} />

      {/* Main Newspaper Spread */}
      {page === 1 ? (
        <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '1.25fr 0.95fr', gap: 14, minHeight: 0 }}>
          {/* Headlines Column */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, overflowY: 'auto' }}>
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 8,
                background: '#FFF7DF',
                border: '2px solid #5A2C0E',
                boxShadow: '2px 2px 0 rgba(59, 26, 8, 0.28)',
              }}
            >
              <div style={{ fontSize: 18, fontWeight: 900, color: '#8F1D0A', lineHeight: 1.25 }}>
                {issue.headline}
              </div>
              <div style={{ fontSize: 13.5, fontWeight: 800, color: '#4E2208', marginTop: 4 }}>
                {issue.subHeadline}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {[
                '美草鹿降临闯关中心！达到 S 级评价（倒下 ≤ 4 只且回合 ≤ 12）即可直接抱回家！',
                '15 号公路温泉产出红白蛋！红蛋换 2,500 珍珠、白蛋换 1,200 珍珠，小猴还会抛礼！',
                '166 只精灵全员集结！探索公路、生态区与庄园召唤阵点亮完整图鉴！',
                ...issue.newsItems,
              ]
                .slice(0, 4)
                .map((line, i) => (
                  <div
                    key={i}
                    style={{
                      padding: '6px 10px',
                      borderRadius: 6,
                      background: 'rgba(255, 250, 232, 0.78)',
                      borderLeft: '4px solid #C94A14',
                      fontSize: 13,
                      fontWeight: 800,
                      lineHeight: 1.4,
                      color: '#2B1406',
                    }}
                  >
                    ● {line}
                  </div>
                ))}
            </div>
          </div>

          {/* Interactive Star of the Week Tease Box */}
          <div
            style={{
              borderRadius: 10,
              padding: 12,
              background: 'linear-gradient(180deg, #FFF5D2 0%, #F4D28A 100%)',
              border: '2.5px solid rgba(143, 56, 12, 0.72)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'space-between',
              position: 'relative',
            }}
          >
            <span
              style={{
                padding: '2px 12px',
                borderRadius: 999,
                background: '#D93B16',
                border: '2px solid #1B0904',
                color: '#FFFFFF',
                fontSize: 13,
                fontWeight: 900,
              }}
            >
              ★ 本周小明星 · {issue.starName}
            </span>

            {/* Speech Bubble */}
            <div
              style={{
                padding: '6px 12px',
                borderRadius: 12,
                background: '#FFFFFF',
                border: '2px solid #1B0904',
                fontSize: 13,
                fontWeight: 900,
                color: '#2B1203',
                textAlign: 'center',
                boxShadow: '0 2px 0 rgba(27,9,4,0.25)',
              }}
            >
              {isCurrentIssue && starClaimedThisWeek
                ? '我已经加入你的队伍啦，一起去冒险吧！'
                : isCurrentIssue && teasedThisWeek
                  ? '它溜到第 2 页啦，快翻页扑抓！'
                  : '点我逗逗它！'}
            </div>

            <button
              type="button"
              onClick={handleTeaseP1}
              style={{
                position: 'relative',
                padding: 8,
                borderRadius: '50%',
                background: 'radial-gradient(circle, rgba(255,255,255,0.75) 0%, transparent 72%)',
                cursor: 'pointer',
              }}
              aria-label={`逗一逗 ${issue.starName}`}
            >
              {heartBurst && (
                <HandPaintedIcon
                  name="heart"
                  size={34}
                  color="#FF4769"
                  style={{
                    position: 'absolute',
                    top: -6,
                    right: 6,
                    animation: 'dmgFloat 700ms ease-out forwards',
                    zIndex: 4,
                  }}
                />
              )}
              <SpriteArt
                speciesId={starSpecies.id}
                size={148}
                className="sprite-idle"
                style={{
                  opacity: isCurrentIssue && teasedThisWeek && !starClaimedThisWeek ? 0.35 : 1,
                  transition: 'opacity 200ms ease, transform 120ms ease',
                }}
              />
            </button>

            {isCurrentIssue && teasedThisWeek && !starClaimedThisWeek ? (
              <button
                type="button"
                className="sn-btn-slant"
                onClick={() => handleFlip(2)}
                style={{ padding: '7px 18px', fontSize: 14 }}
              >
                <span>翻到第 2 页扑抓它！ ▶</span>
              </button>
            ) : (
              <div style={{ fontSize: 12.5, fontWeight: 800, color: '#6E320C' }}>
                第 {String(issue.issueNo).padStart(3, '0')} 期 · 点击精灵互动
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Page 2: 本周关注 Spotlight Box + Trivia */
        <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '1fr 1.1fr', gap: 14, minHeight: 0 }}>
          {/* Top-Left Spotlight Peeking Box */}
          <div
            style={{
              borderRadius: 10,
              padding: 14,
              background: 'linear-gradient(180deg, #FFF8E1 0%, #F1CA78 100%)',
              border: '3px solid #6E2D0A',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span
                style={{
                  padding: '2px 10px',
                  borderRadius: 4,
                  background: '#2B5EA8',
                  border: '1.5px solid #1B0904',
                  color: '#FFFFFF',
                  fontSize: 13,
                  fontWeight: 900,
                }}
              >
                本周关注 · 角落特写
              </span>
              <span style={{ fontSize: 12.5, fontWeight: 900, color: '#6E320C' }}>
                {starSpecies.name}
              </span>
            </div>

            {isCurrentIssue && starClaimedThisWeek ? (
              <>
                <SpriteArt speciesId={starSpecies.id} size={136} />
                <div
                  style={{
                    padding: '6px 16px',
                    borderRadius: 8,
                    background: '#DCFCE7',
                    border: '2px solid #15803D',
                    color: '#14532D',
                    fontSize: 14,
                    fontWeight: 900,
                  }}
                >
                  ✓ 本周小明星已免费收服！（下周一 00:00 刷新）
                </div>
              </>
            ) : isCurrentIssue && teasedThisWeek ? (
              <>
                <div style={{ fontSize: 13, fontWeight: 900, color: '#9A2B0A', textAlign: 'center' }}>
                  {issue.catchHint}
                </div>
                <SpriteArt speciesId={starSpecies.id} size={146} className="sprite-idle" />
                <button
                  type="button"
                  className="sn-btn-slant"
                  disabled={catchingStar || isStarQuotaUnready}
                  onClick={() => void handleCatchP2()}
                  style={{ padding: '10px 24px', fontSize: 15.5, minHeight: 42 }}
                >
                  <HandPaintedIcon name="sparkle" size={17} />
                  <span>
                    {catchingStar
                      ? '扑抓中…'
                      : isStarQuotaUnready
                        ? getQuotaBlockingButtonLabel(quota)
                        : '扑抓！免费带走'}
                  </span>
                </button>
              </>
            ) : isCurrentIssue ? (
              <>
                <GhibliEmptySlot
                  style={{
                    width: 140,
                    height: 140,
                    borderRadius: '50%',
                    padding: 12,
                    color: '#7C431C',
                    fontSize: 13.5,
                    fontWeight: 900,
                  }}
                >
                  纸页沙沙作响…
                  <br />
                  好像还没溜过来！
                </GhibliEmptySlot>
                <div style={{ fontSize: 13, fontWeight: 800, color: '#5A2C0E', textAlign: 'center' }}>
                  先回第 1 页点一点小明星，它就会溜到第 2 页等你扑抓哦！
                </div>
                <button
                  type="button"
                  className="flash-btn-primary"
                  onClick={() => handleFlip(1)}
                  style={{ padding: '7px 16px', fontSize: 13.5 }}
                >
                  ← 回第 1 页逗它
                </button>
              </>
            ) : (
              <>
                <SpriteArt speciesId={starSpecies.id} size={136} />
                <div style={{ fontSize: 13, fontWeight: 800, color: '#5A2C0E', textAlign: 'center' }}>
                  往期典藏特刊（{issue.starName}）
                </div>
                <button
                  type="button"
                  className="flash-btn-blue"
                  onClick={() => {
                    manualIssueSelectRef.current = false;
                    setViewingIssueNo(currentIssueNo);
                    handleFlip(1);
                  }}
                  style={{ padding: '7px 14px', fontSize: 13 }}
                >
                  切换回本期（第 {currentIssueNo} 期）
                </button>
              </>
            )}
          </div>

          {/* Right: Star Species File */}
          <div
            style={{
              borderRadius: 10,
              padding: 14,
              background: '#FFF9E8',
              border: '2px solid #6E3A14',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 17, fontWeight: 900, color: '#3B1404' }}>
                  小明星档案 · {starSpecies.name}
                </span>
                {starSpecies.types.map((t) => (
                  <TypePill key={t} type={t} />
                ))}
              </div>
              <div style={{ fontSize: 13, fontWeight: 800, color: '#6E320C', marginTop: 4 }}>
                “{issue.teaseQuote}”
              </div>
            </div>

            <div style={{ fontSize: 13.5, fontWeight: 800, lineHeight: 1.55, color: '#2B1406' }}>
              {starSpecies.bio}
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 6,
                padding: '8px 10px',
                borderRadius: 8,
                background: 'rgba(138, 72, 18, 0.12)',
                fontSize: 13,
                fontWeight: 900,
              }}
              className="tabular"
            >
              <div>体力 {starSpecies.baseStats.hp}</div>
              <div>攻击 {starSpecies.baseStats.atk}</div>
              <div>防御 {starSpecies.baseStats.def}</div>
              <div>特攻 {starSpecies.baseStats.spatk}</div>
              <div>特防 {starSpecies.baseStats.spdef}</div>
              <div>速度 {starSpecies.baseStats.spd}</div>
            </div>

            <div style={{ fontSize: 12.5, fontWeight: 800, color: '#5A2C0E' }}>
              推荐性格：{starSpecies.recommendedNature} · 稀有度：{starSpecies.starTier.label}
            </div>
          </div>
        </div>
      )}

      {/* Bottom Archive Pills + Page Flip Controls */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          borderTop: '2px solid rgba(92, 46, 12, 0.35)',
          paddingTop: 7,
        }}
      >
        <button
          type="button"
          className="flash-btn-secondary"
          disabled={page === 1}
          onClick={() => handleFlip(1)}
          style={{ padding: '5px 12px', fontSize: 13 }}
        >
          <HandPaintedIcon name="chevronDown" size={15} style={{ transform: 'rotate(90deg)' }} />
          <span>上一页</span>
        </button>

        <div style={{ display: 'flex', gap: 4, alignItems: 'center', overflowX: 'auto', padding: '0 4px' }}>
          {QUWAN_TIMES_ISSUES.map((it) => {
            const active = it.issueNo === viewingIssueNo;
            const isCur = it.issueNo === currentIssueNo;
            return (
              <button
                key={it.issueNo}
                type="button"
                onClick={() => {
                  audio.playSfx('pageFlip');
                  manualIssueSelectRef.current = it.issueNo !== currentIssueNo;
                  setViewingIssueNo(it.issueNo);
                  setPage(1);
                }}
                style={{
                  padding: '3px 8px',
                  borderRadius: 5,
                  fontSize: 12,
                  fontWeight: 900,
                  background: active ? '#8F2D0A' : isCur ? '#FFE47A' : 'rgba(92,46,12,0.14)',
                  color: active ? '#FFFDF5' : '#2B1203',
                  border: active ? '1.5px solid #1B0904' : '1px solid #8F5220',
                  whiteSpace: 'nowrap',
                }}
                className="tabular"
              >
                {it.issueNo}期{isCur ? '★' : ''}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="flash-btn-primary"
          disabled={page === 2}
          onClick={() => handleFlip(2)}
          style={{ padding: '5px 12px', fontSize: 13 }}
        >
          <span>下一页</span>
          <HandPaintedIcon name="chevronDown" size={15} style={{ transform: 'rotate(-90deg)' }} />
        </button>
      </div>
    </FlashModal>
  );
};

// ==================== 8. ActivitiesHubModal（活动与传说挑战大厅） ====================

export type ActivityHubTab = 'meicaolu' | 'dragon' | 'weather' | 'flip' | 'dream' | 'king_road';

export interface ActivitiesHubModalProps extends V3ModalBaseProps {
  initialTab?: ActivityHubTab;
  now?: number;
  onVisitDream?: (id: MapId) => void;
  onOpenTour?: (id: import('../data/exp1Assets.ts').IslandId) => void;
  onStartLegendBattle?: (opts: {
    speciesId: string;
    level: number;
    weakened: boolean;
    weather: WeatherType;
  }) => void;
  onStartWeatherBattle?: (opts: {
    speciesId: string;
    level: number;
    weather: WeatherType;
  }) => void;
  onStartDreamBattle?: (opts: {
    speciesId: string;
    level: number;
    weakenRatio: number;
  }) => void;
  onStartKingRoadBattle?: (stageIndex: number) => void;
  onPickupToast?: V3PickupToastFn;
}

const MEICAOLU_COUNTERS = [
  'yanjingtu',
  'huobaotu',
  'kelebing',
  'feiyibao',
  'duwoniu',
  'huotouniu',
] as const;

const FLIP_ORB_REWARDS = [1500, 2000, 2500, 3000, 3500, 4200, 5000, 6000, 8000] as const;
const DRAGON_ORB_COST = 1500;
const MEICAOLU_WEAKEN_STAMPS = 100;

export const ActivitiesHubModal: React.FC<ActivitiesHubModalProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  quota,
  authoritativeAction,
  initialTab = 'meicaolu',
  now, onVisitDream, onOpenTour,
  onStartLegendBattle,
  onStartWeatherBattle,
  onStartDreamBattle,
  onStartKingRoadBattle,
  onPickupToast,
}) => {
  const [tab, setTab] = useState<ActivityHubTab>(initialTab);
  const [weakenBoss, setWeakenBoss] = useState(false);
  const [kingRoadBusy, setKingRoadBusy] = useState(false);
  // The previous modal must not start a fight after a new encounter or login.
  const activePanel = useRef(false);
  useEffect(() => {
    activePanel.current = true;
    return () => { activePanel.current = false; };
  }, []);
  const [flipBusy, setFlipBusy] = useState(false);
  const [dreamBusy, setDreamBusy] = useState(false);
  const [dragonBusy, setDragonBusy] = useState(false);

  // Dream space timing-needle state
  const [needlePos, setNeedlePos] = useState(12);
  const [classicDream, setClassicDream] = useState(false);
  // Hosts without map navigation can still offer the standalone needle trial.
  const portal = typeof now === 'number' && Number.isFinite(now) && onVisitDream && onOpenTour
    ? { now, travel: onVisitDream, onRoutes: onOpenTour }
    : null;
  const [dreamRunning, setDreamRunning] = useState(false);
  const [dreamResult, setDreamResult] = useState<'none' | 'bullseye' | 'weakened' | 'miss'>('none');
  const needleRef = useRef(12);
  const dirRef = useRef(1);
  const rafRef = useRef<number | null>(null);
  const dreamAttemptPaidRef = useRef(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (!dreamRunning || tab !== 'dream') {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      let next = needleRef.current + dirRef.current * dt * 112;
      if (next >= 96) {
        next = 96;
        dirRef.current = -1;
      } else if (next <= 4) {
        next = 4;
        dirRef.current = 1;
      }
      needleRef.current = next;
      setNeedlePos(next);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [dreamRunning, tab]);

  const hydrated = useMemo(() => ensureV3State(save), [save]);
  const vipLv = hydrated.v3.honorVip.level;
  const pity = hydrated.v3.legendPity.meicaolu ?? { attempts: 0, clearedS: false, claimed: false };
  const dragonOrbs = hydrated.items.dragon_orb ?? 0;
  const wh = hydrated.v3.weatherHall;
  const flip = hydrated.v3.flipCard;
  const dream = hydrated.v3.dreamSpace;
  const dreamSpecies = getSpecies(SPECIES[dream.featuredSpeciesId] ? dream.featuredSpeciesId : 'shuiyuehu');

  const activeWeatherSpeciesId =
    WEATHER_HALL_SPECIES[wh.featuredIndex % WEATHER_HALL_SPECIES.length];
  const activeWeatherSpecies = getSpecies(activeWeatherSpeciesId);
  const weatherMeta = WEATHER_LABELS[wh.currentWeather] ?? WEATHER_LABELS.sunny;

  const flipDailyCap = Math.max(flip.todayLeft + flip.flipped.length, 3 + (vipLv >= 7 ? 1 : 0));
  const doubleGrowthActive = Boolean(quota?.state?.doubleGrowthActive);

  const isQuotaBlocking = isQuotaSyncBlocking(quota);
  const kingRoadAct =
    quota?.status === 'ready' ? (quota.state?.activities.king_road_300k ?? null) : null;
  const isKingQuotaUnready =
    isQuotaBlocking || Boolean(quota && quota.status !== 'guest' && !kingRoadAct);
  const isKingUnlimited = Boolean(
    kingRoadAct && (kingRoadAct.mode === 'unlimited' || kingRoadAct.remaining === null),
  );
  const kingServerRemaining = kingRoadAct
    ? isKingUnlimited
      ? Number.POSITIVE_INFINITY
      : Math.max(0, kingRoadAct.remaining ?? 0)
    : null;
  const kingWeekKey = quota?.state?.serverWeek ?? hydrated.v3.honorVip.weekKey;
  const localKingFlagKey = `kingRoadWeek_${kingWeekKey}`;
  const localKingUsed = Number(hydrated.flags[localKingFlagKey] ?? 0);
  const kingLeft = kingRoadAct
    ? (kingServerRemaining ?? 0)
    : Math.max(0, 3 - localKingUsed);
  const isKingExhausted = kingRoadAct
    ? !isKingUnlimited && (kingServerRemaining ?? 0) <= 0
    : isKingQuotaUnready
      ? false
      : localKingUsed >= 3;
  const curKingStage = Math.max(0, Math.min(3, Number(hydrated.flags.kingRound ?? 0)));

  const flipAct =
    quota?.status === 'ready' ? (quota.state?.activities.flip_card ?? null) : null;
  const isFlipQuotaUnready =
    isQuotaBlocking || Boolean(quota && quota.status !== 'guest' && !flipAct);
  const isFlipUnlimited = Boolean(
    flipAct && (flipAct.mode === 'unlimited' || flipAct.remaining === null),
  );
  const flipServerRemaining = flipAct
    ? isFlipUnlimited
      ? Number.POSITIVE_INFINITY
      : Math.max(0, flipAct.remaining ?? 0)
    : null;
  const effectiveFlipLeft = flipAct
    ? (flipServerRemaining ?? 0)
    : isFlipQuotaUnready
      ? 0
      : flip.todayLeft;
  const effectiveFlipCap = flipAct
    ? Math.max(flipAct.limit ?? 4, isFlipUnlimited ? 4 : (flipServerRemaining ?? 0))
    : flipDailyCap;
  const isFlipExhausted = flipAct
    ? !isFlipUnlimited && (flipServerRemaining ?? 0) <= 0
    : isFlipQuotaUnready
      ? false
      : flip.todayLeft <= 0;

  const dreamAct =
    quota?.status === 'ready' ? (quota.state?.activities.dream_space ?? null) : null;
  const isDreamQuotaUnready =
    isQuotaBlocking || Boolean(quota && quota.status !== 'guest' && !dreamAct);
  const isDreamUnlimited = Boolean(
    dreamAct && (dreamAct.mode === 'unlimited' || dreamAct.remaining === null),
  );
  const dreamServerRemaining = dreamAct
    ? isDreamUnlimited
      ? Number.POSITIVE_INFINITY
      : Math.max(0, dreamAct.remaining ?? 0)
    : null;
  const effectiveDreamLeft = dreamAct
    ? (dreamServerRemaining ?? 0)
    : isDreamQuotaUnready
      ? 0
      : dream.triesLeft;
  const effectiveDreamCap = dreamAct
    ? Math.max(dreamAct.limit ?? 3, isDreamUnlimited ? 3 : (dreamServerRemaining ?? 0))
    : 3;
  const isDreamExhausted = dreamAct
    ? !isDreamUnlimited && (dreamServerRemaining ?? 0) <= 0
    : isDreamQuotaUnready
      ? false
      : dream.triesLeft <= 0;

  const handleStartKingRoad = async () => {
    if (kingRoadBusy) return;
    if (isKingQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getQuotaBlockingMessage(quota));
      return;
    }
    if (onStartKingRoadBattle && !hydrated.party.some((p) => p.hp > 0)) {
      audio.playSfx('errorBuzz');
      onToast('队伍体力耗尽啦，先打开治疗仪恢复体力再来挑战精灵王之路吧！');
      return;
    }
    if (isKingExhausted) {
      audio.playSfx('errorBuzz');
      onToast('本周精灵王之路历练次数已用完，可使用重置券加次或等下周一 00:00 刷新！');
      return;
    }
    if (kingRoadAct) {
      setKingRoadBusy(true);
      try {
        const res = await quota!.consume('king_road_300k', 1);
        if (!activePanel.current) return;
        if (!res) {
          onToast('本周精灵王之路历练次数不足，可使用重置券补充次数哦！');
          return;
        }
      } finally {
        setKingRoadBusy(false);
      }
    } else {
      onUpdateSave((prev) => ({
        ...prev,
        flags: {
          ...prev.flags,
          [localKingFlagKey]: Number(prev.flags[localKingFlagKey] ?? 0) + 1,
        },
      }));
    }
    audio.playSfx('shutterWipe');
    if (onStartKingRoadBattle) {
      onStartKingRoadBattle(curKingStage);
    } else {
      const pearlBonus = 15000;
      const expBonus = doubleGrowthActive ? 20000 : 10000;
      onUpdateSave((prev) => {
        const h = ensureV3State(prev);
        const costumeBonus = COSTUMES_BY_ID[h.equippedCostumeId]?.bonus;
        const nextParty = h.party.map((sp, idx) => {
          if (idx !== 0) return sp;
          const copy = cloneSprite(sp);
          addExp(copy, expBonus, costumeBonus);
          return copy;
        });
        return {
          ...h,
          pearls: h.pearls + pearlBonus,
          stamps: h.stamps + 2,
          party: nextParty,
        };
      });
      onToast(
        `完成精灵王之路历练！获得 ${pearlBonus.toLocaleString()} 珍珠 · 2 邮票 · 首宠 +${expBonus.toLocaleString()} 经验！`,
      );
    }
  };

  // ---- Meicaolu Handlers ----
  const handleChallengeMeicaolu = () => {
    if (weakenBoss && hydrated.stamps < MEICAOLU_WEAKEN_STAMPS) {
      onToast(`邮票不足！能力削弱需要 ${MEICAOLU_WEAKEN_STAMPS} 张邮票。`);
      return;
    }
    if (weakenBoss) {
      onUpdateSave((prev) => ({
        ...prev,
        stamps: Math.max(0, prev.stamps - MEICAOLU_WEAKEN_STAMPS),
      }));
    }
    audio.playSfx('shutterWipe');
    if (onStartLegendBattle) {
      onStartLegendBattle({
        speciesId: 'meicaolu',
        level: weakenBoss ? 48 : 60,
        weakened: weakenBoss,
        weather: 'sunny',
      });
    } else {
      onToast('美草鹿传说挑战入口就绪！前往对战中心即可迎战！');
    }
  };

  const handleClaimMeicaoluPity = () => {
    if (pity.attempts < 20 || pity.claimed) return;
    const isShiny = Math.random() < 0.2;
    const pet = createSpriteInstance('meicaolu', 36, {
      crownTarget: isShiny ? 5 : 4,
      isShiny,
      caughtMap: '传说试炼 · 幸运蓄力',
      caughtDate: getVirtualDayKey(hydrated),
    });
    const destIsParty = hydrated.party.length < MAX_PARTY_SIZE;
    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      const added = addSpriteToSave(h, pet);
      return recordDailyTask(
        {
          ...added.next,
          v3: {
            ...h.v3,
            legendPity: {
              ...h.v3.legendPity,
              meicaolu: { ...(h.v3.legendPity.meicaolu ?? { attempts: 20, clearedS: false }), claimed: true },
            },
          },
        },
        'act_catch',
      ).save;
    });
    audio.playSfx('victoryFanfare');
    onPickupToast?.({
      itemName: `${isShiny ? '异色五品 ' : ''}美草鹿`,
      destination: destIsParty ? 'bag' : 'warehouse',
      iconSrc: getSpriteAssetPath('meicaolu', isShiny),
    });
    onToast(`幸运蓄力圆满！传说精灵【美草鹿】已加入${destIsParty ? '随身队伍' : '精灵仓库'}！`);
  };

  // ---- Dragon Orb Handlers ----
  const handleRollDragonOrb = async () => {
    if (dragonBusy) return;
    if (hydrated.pearls < DRAGON_ORB_COST) {
      onToast(`珍珠不足！寻珠一次需要 ${DRAGON_ORB_COST.toLocaleString()} 珍珠。`);
      return;
    }
    if (authoritativeAction?.enabled) {
      setDragonBusy(true);
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionGachaDragonOrb({
            slotIndex,
            expectedVersion,
            action: 'collect',
          }),
        );
        if (!res) return;
        const r = res.result;
        if (r.hit) {
          audio.playSfx('rouletteWin');
          onPickupToast?.({
            itemId: 'dragon_orb',
            itemName: '七星龙珠',
            count: 1,
          });
          onToast(
            r.guaranteed
              ? `幸运光芒闪耀！寻得【七星龙珠 ×1】（当前 ${r.dragonOrbs}/7）！`
              : `好运降临！寻得【七星龙珠 ×1】（当前 ${r.dragonOrbs}/7）！`,
          );
        } else {
          audio.playSfx('coin');
          const remain = Math.max(1, 3 - (r.missCount ?? 1));
          onToast(
            `差一点摸到龙珠！获得安抚礼：${r.consolationPearls ?? 500} 珍珠 + 小甜甜圈 ×${r.bonusDonuts ?? 2}（再寻 ${remain} 次必得龙珠！）`,
          );
        }
      } finally {
        setDragonBusy(false);
      }
      return;
    }
    const misses = Number(hydrated.flags.dragonOrbMiss ?? 0);
    const guaranteed = misses >= 2;
    const hit = guaranteed || Math.random() < 0.64;
    onUpdateSave((prev) => {
      if (prev.pearls < DRAGON_ORB_COST) return prev;
      if (hit) {
        return {
          ...prev,
          pearls: prev.pearls - DRAGON_ORB_COST,
          items: { ...prev.items, dragon_orb: (prev.items.dragon_orb ?? 0) + 1 },
          flags: { ...prev.flags, dragonOrbMiss: 0 },
        };
      }
      return {
        ...prev,
        pearls: prev.pearls - DRAGON_ORB_COST + 500,
        items: { ...prev.items, donut_small: (prev.items.donut_small ?? 0) + 2 },
        flags: { ...prev.flags, dragonOrbMiss: misses + 1 },
      };
    });
    if (hit) {
      audio.playSfx('rouletteWin');
      onPickupToast?.({
        itemId: 'dragon_orb',
        itemName: '七星龙珠',
        count: 1,
      });
      onToast(
        guaranteed
          ? `幸运光芒闪耀！寻得【七星龙珠 ×1】（当前 ${dragonOrbs + 1}/7）！`
          : `好运降临！寻得【七星龙珠 ×1】（当前 ${dragonOrbs + 1}/7）！`,
      );
    } else {
      audio.playSfx('coin');
      onToast(`差一点摸到龙珠！获得安抚礼：500 珍珠 + 小甜甜圈 ×2（再寻 ${2 - misses} 次必得龙珠！）`);
    }
  };

  const handleSummonFairyDragon = async () => {
    if (dragonBusy || dragonOrbs < 7) return;
    if (authoritativeAction?.enabled) {
      setDragonBusy(true);
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionGachaDragonOrb({
            slotIndex,
            expectedVersion,
            action: 'summon',
          }),
        );
        if (!res) return;
        const r = res.result;
        const destIsParty = r.destination === 'party';
        const isShiny = Boolean(r.isShiny ?? r.sprite?.isShiny);
        const name = r.speciesName ?? '仙女龙';
        audio.playSfx('victoryFanfare');
        onPickupToast?.({
          itemName: `${isShiny ? '五品异色 ' : ''}${name}`,
          destination: destIsParty ? 'bag' : 'warehouse',
          iconSrc: getSpriteAssetPath(r.sprite?.speciesId ?? 'xiannvlong', isShiny),
        });
        onToast(
          `七星连珠！黄金 2 星【${isShiny ? '五品异色·' : ''}${name}】降临并加入${destIsParty ? '随身队伍' : '精灵仓库'}！`,
        );
      } finally {
        setDragonBusy(false);
      }
      return;
    }
    const isShiny = Math.random() < 0.16;
    const pet = createSpriteInstance('xiannvlong', 40, {
      crownTarget: isShiny ? 5 : 4,
      isShiny,
      caughtMap: '七星神龙许愿坛',
      caughtDate: getVirtualDayKey(hydrated),
    });
    const destIsParty = hydrated.party.length < MAX_PARTY_SIZE;
    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      if ((h.items.dragon_orb ?? 0) < 7) return prev;
      const added = addSpriteToSave(h, pet);
      return recordDailyTask(
        {
          ...added.next,
          items: { ...h.items, dragon_orb: (h.items.dragon_orb ?? 0) - 7 },
          v3: {
            ...h.v3,
            dragonOrbClaimedCount: (h.v3.dragonOrbClaimedCount ?? 0) + 1,
          },
        },
        'act_catch',
      ).save;
    });
    audio.playSfx('victoryFanfare');
    onPickupToast?.({
      itemName: '仙女龙',
      destination: destIsParty ? 'bag' : 'warehouse',
      iconSrc: getSpriteAssetPath('xiannvlong', isShiny),
    });
    onToast(`七星连珠！黄金 2 星【仙女龙】降临并加入${destIsParty ? '随身队伍' : '精灵仓库'}！`);
  };

  // ---- Weather Hall Handlers ----
  const handleClaimWeatherMilestone = (m: 3 | 6 | 9) => {
    if (wh.wins < m || wh.claimedMilestones.includes(m)) return;
    if (m === 3 || m === 6) {
      onUpdateSave((prev) => {
        const h = ensureV3State(prev);
        if (h.v3.weatherHall.claimedMilestones.includes(m)) return prev;
        return {
          ...h,
          items: { ...h.items, donut_mid: (h.items.donut_mid ?? 0) + 5 },
          v3: {
            ...h.v3,
            weatherHall: {
              ...h.v3.weatherHall,
              claimedMilestones: [...h.v3.weatherHall.claimedMilestones, m],
            },
          },
        };
      });
      audio.playSfx('pickupSweep');
      onPickupToast?.({ itemId: 'donut_mid', itemName: '中甜甜圈', count: 5 });
      onToast(`领取 ${m} 胜里程碑奖励：中甜甜圈 ×5！`);
      return;
    }
    // 9 wins -> claim featured classic species and rotate to next!
    const isShiny = Math.random() < 0.14;
    const pet = createSpriteInstance(activeWeatherSpeciesId, 30, {
      crownTarget: isShiny ? 5 : 4,
      isShiny,
      caughtMap: '绝版精灵气象馆',
      caughtDate: getVirtualDayKey(hydrated),
    });
    const destIsParty = hydrated.party.length < MAX_PARTY_SIZE;
    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      const added = addSpriteToSave(h, pet);
      const nextIdx = (h.v3.weatherHall.featuredIndex + 1) % WEATHER_HALL_SPECIES.length;
      const nextWeather = WEATHER_ROTATION[nextIdx % WEATHER_ROTATION.length];
      return recordDailyTask(
        {
          ...added.next,
          v3: {
            ...h.v3,
            weatherHall: {
              wins: 0,
              claimedMilestones: [],
              featuredIndex: nextIdx,
              currentWeather: nextWeather,
            },
          },
        },
        'act_catch',
      ).save;
    });
    audio.playSfx('victoryFanfare');
    onPickupToast?.({
      itemName: activeWeatherSpecies.name,
      destination: destIsParty ? 'bag' : 'warehouse',
      iconSrc: getSpriteAssetPath(activeWeatherSpeciesId, isShiny),
    });
    onToast(`9 胜达成！绝版精灵【${activeWeatherSpecies.name}】已免费领走，下一期已轮换！`);
  };

  // ---- Flip Card Handlers ----
  const handleResetFlipBoard = async () => {
    if (flipBusy || isFlipQuotaUnready || isFlipExhausted) return;
    if (authoritativeAction?.enabled) {
      setFlipBusy(true);
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionGachaFlipCard({
            slotIndex,
            expectedVersion,
            action: 'reset',
          }),
        );
        if (!res) return;
        audio.playSfx('buff');
        onToast('星光板已焕新，继续翻开星光琥珀球吧！');
      } finally {
        setFlipBusy(false);
      }
      return;
    }
    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      return {
        ...h,
        v3: {
          ...h.v3,
          flipCard: {
            ...h.v3.flipCard,
            flipped: [],
            revealedValues: [],
          },
        },
      };
    });
    audio.playSfx('buff');
    onToast('星光板已焕新，继续翻开星光琥珀球吧！');
  };

  const handleFlipOrb = async (idx: number) => {
    if (flipBusy || flip.flipped.includes(idx)) return;
    if (isFlipQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getQuotaBlockingMessage(quota));
      return;
    }
    if (isFlipExhausted) {
      audio.playSfx('errorBuzz');
      onToast(
        flipAct
          ? '今日翻牌次数已用完，可使用重置券加次或等每日 00:00 刷新！'
          : '今日翻牌次数已用完，每日 00:00 刷新，明天再来继续吧！',
      );
      return;
    }
    if (authoritativeAction?.enabled) {
      setFlipBusy(true);
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionGachaFlipCard({
            slotIndex,
            expectedVersion,
            action: 'flip',
            cardIndex: idx,
          }),
        );
        if (!res) return;
        const r = res.result;
        audio.playSfx(r.expReward >= 5000 ? 'rouletteWin' : 'coin');
        if (r.bonusItems.donut_mid > 0) {
          onPickupToast?.({
            itemId: 'donut_mid',
            itemName: '中甜甜圈',
            count: r.bonusItems.donut_mid,
          });
        } else if (r.bonusItems.donut_large > 0) {
          onPickupToast?.({
            itemId: 'donut_large',
            itemName: '大甜甜圈',
            count: r.bonusItems.donut_large,
          });
        }
        onToast(
          `翻开星光球！首宠获得 +${r.expReward.toLocaleString()} 经验${r.doubleGrowthApplied ? '（双倍成长祝福 ×2！）' : ''}${r.bonusItems.donut_mid > 0 ? ' · 额外赠中甜甜圈 ×1！' : r.bonusItems.donut_large > 0 ? ' · 额外赠大甜甜圈 ×1！' : '！'}`,
        );
      } finally {
        setFlipBusy(false);
      }
      return;
    }
    let mirroredRemaining: number | null = null;
    if (flipAct) {
      setFlipBusy(true);
      try {
        const qRes = await quota!.consume('flip_card', 1);
        if (!qRes) {
          onToast('今日翻牌次数不足，可使用重置券补充次数哦！');
          return;
        }
        mirroredRemaining =
          qRes.activity.mode === 'unlimited' || qRes.activity.remaining === null
            ? 99
            : Math.max(0, qRes.activity.remaining);
      } finally {
        setFlipBusy(false);
      }
    }
    const baseReward = FLIP_ORB_REWARDS[Math.floor(Math.random() * FLIP_ORB_REWARDS.length)];
    const reward = doubleGrowthActive ? baseReward * 2 : baseReward;
    const nextFlippedCount = flip.flipped.length + 1;
    const bonusMid = nextFlippedCount === 3 ? 1 : 0;
    const bonusLarge = nextFlippedCount === 6 ? 1 : 0;

    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      const f = h.v3.flipCard;
      if (f.flipped.includes(idx)) return prev;
      if (!flipAct && f.todayLeft <= 0) return prev;
      const nextRev = Array.from({ length: 12 }, (_, i) => f.revealedValues[i] ?? 0);
      nextRev[idx] = reward;
      const costumeBonus = COSTUMES_BY_ID[h.equippedCostumeId]?.bonus;
      const nextParty =
        h.party.length > 0
          ? h.party.map((sp, pi) => {
              if (pi !== 0) return sp;
              const copy = cloneSprite(sp);
              addExp(copy, reward, costumeBonus);
              return copy;
            })
          : h.party;
      return recordDailyTask(
        {
          ...h,
          party: nextParty,
          items: {
            ...h.items,
            donut_mid: (h.items.donut_mid ?? 0) + bonusMid,
            donut_large: (h.items.donut_large ?? 0) + bonusLarge,
          },
          v3: {
            ...h.v3,
            flipCard: {
              ...f,
              lastDay: quota?.status === 'ready' ? quota.displayDate : f.lastDay,
              todayLeft: mirroredRemaining !== null ? mirroredRemaining : Math.max(0, f.todayLeft - 1),
              totalLeft: Math.max(0, f.totalLeft - 1),
              flipped: [...f.flipped, idx],
              revealedValues: nextRev,
              earnedExp: f.earnedExp + reward,
            },
          },
        },
        'act_flipcard',
      ).save;
    });
    audio.playSfx(reward >= 5000 ? 'rouletteWin' : 'coin');
    onToast(
      `翻开星光球！首宠获得 +${reward.toLocaleString()} 经验${doubleGrowthActive ? '（双倍成长祝福 ×2！）' : ''}${bonusMid ? ' · 额外赠中甜甜圈 ×1！' : bonusLarge ? ' · 额外赠大甜甜圈 ×1！' : '！'}`,
    );
  };

  // ---- Dream Space Handlers ----
  const handleStartDreamNeedle = async () => {
    if (dreamBusy) return;
    if (isDreamQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getQuotaBlockingMessage(quota));
      return;
    }
    if (isDreamExhausted) {
      audio.playSfx('errorBuzz');
      onToast(
        dreamAct
          ? '今日怀旧幻梦试炼次数已用完，可使用重置券加次或等每日 00:00 刷新！'
          : '今日怀旧幻梦试炼次数已用完，每日 00:00 刷新，明天再来继续吧！',
      );
      return;
    }
    if (dreamAct) {
      setDreamBusy(true);
      try {
        const qRes = await quota!.consume('dream_space', 1);
        if (!qRes) {
          onToast('今日怀旧幻梦试炼次数不足，可使用重置券补充次数哦！');
          return;
        }
        const mirroredRemaining =
          qRes.activity.mode === 'unlimited' || qRes.activity.remaining === null
            ? 99
            : Math.max(0, qRes.activity.remaining);
        dreamAttemptPaidRef.current = true;
        onUpdateSave((prev) => {
          const h = ensureV3State(prev);
          return {
            ...h,
            v3: {
              ...h.v3,
              dreamSpace: {
                ...h.v3.dreamSpace,
                lastDay: qRes.serverDate,
                triesLeft: mirroredRemaining,
              },
            },
          };
        });
      } finally {
        setDreamBusy(false);
      }
    } else {
      dreamAttemptPaidRef.current = false;
    }
    setDreamResult('none');
    needleRef.current = 8;
    dirRef.current = 1;
    setNeedlePos(8);
    setDreamRunning(true);
    audio.playSfx('click');
  };

  const handleStopDreamNeedle = useCallback(() => {
    if (!dreamRunning) return;
    setDreamRunning(false);
    const pos = needleRef.current;
    const isBullseye = pos >= 46 && pos <= 54;
    const isGreen = pos >= 38 && pos <= 62;
    const alreadyPaidServer = dreamAttemptPaidRef.current;

    if (isBullseye) {
      dreamAttemptPaidRef.current = false;
      setDreamResult('bullseye');
      const isShiny = Math.random() < 0.16;
      const pet = createSpriteInstance(dreamSpecies.id, 18, {
        crownTarget: isShiny ? 5 : 4,
        isShiny,
        caughtMap: '幻梦空间 · 完美共鸣',
        caughtDate: quota?.status === 'ready' ? quota.displayDate : getVirtualDayKey(hydrated),
      });
      const destIsParty = hydrated.party.length < MAX_PARTY_SIZE;
      onUpdateSave((prev) => {
        const h = ensureV3State(prev);
        const added = addSpriteToSave(h, pet);
        const nextPick =
          DREAM_SPACE_POOL[Math.floor(Math.random() * DREAM_SPACE_POOL.length)];
        return recordDailyTask(
          {
            ...added.next,
            v3: {
              ...h.v3,
              dreamSpace: {
                ...h.v3.dreamSpace,
                triesLeft: alreadyPaidServer
                  ? h.v3.dreamSpace.triesLeft
                  : Math.max(0, h.v3.dreamSpace.triesLeft - 1),
                featuredSpeciesId: nextPick,
              },
            },
          },
          'act_catch',
        ).save;
      });
      audio.playSfx('catchSuccess');
      onPickupToast?.({
        itemName: dreamSpecies.name,
        destination: destIsParty ? 'bag' : 'warehouse',
        iconSrc: getSpriteAssetPath(dreamSpecies.id, isShiny),
      });
      onToast(`完美金心共鸣！免费收服【${dreamSpecies.name}】！`);
    } else if (isGreen) {
      setDreamResult('weakened');
      audio.playSfx('rouletteWin');
      onToast(`命中绿区！【${dreamSpecies.name}】已大幅虚弱，可直接尝试免费捕捉或进入对战！`);
    } else {
      dreamAttemptPaidRef.current = false;
      setDreamResult('miss');
      const bonusDonut = vipLv >= 2 ? 'donut_mid' : 'donut_small';
      onUpdateSave((prev) => {
        const h = ensureV3State(prev);
        return {
          ...h,
          pearls: h.pearls + 300,
          items: { ...h.items, [bonusDonut]: (h.items[bonusDonut] ?? 0) + 1 },
          v3: {
            ...h.v3,
            dreamSpace: {
              ...h.v3.dreamSpace,
              triesLeft: alreadyPaidServer
                ? h.v3.dreamSpace.triesLeft
                : Math.max(0, h.v3.dreamSpace.triesLeft - 1),
            },
          },
        };
      });
      audio.playSfx('buff');
      onToast(
        `差一点点！获得幻梦安抚礼：300 珍珠 + ${vipLv >= 2 ? '中甜甜圈' : '小甜甜圈'} ×1！`,
      );
    }
  }, [dreamRunning, dreamSpecies, hydrated, onPickupToast, onToast, onUpdateSave, quota, vipLv]);

  useEffect(() => {
    if (!dreamRunning || tab !== 'dream') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        handleStopDreamNeedle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dreamRunning, tab, handleStopDreamNeedle]);

  const handleDreamQuickCatch = async () => {
    if (dreamResult !== 'weakened' || dreamBusy) return;
    if (isDreamQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getQuotaBlockingMessage(quota));
      return;
    }
    let alreadyPaidServer = dreamAttemptPaidRef.current;
    let mirroredRemaining: number | null = null;
    if (dreamAct && !alreadyPaidServer) {
      if (isDreamExhausted) {
        audio.playSfx('errorBuzz');
        onToast('今日怀旧幻梦试炼次数已用完，可使用重置券加次或等每日 00:00 刷新！');
        return;
      }
      setDreamBusy(true);
      try {
        const qRes = await quota!.consume('dream_space', 1);
        if (!qRes) {
          onToast('今日怀旧幻梦试炼次数不足，可使用重置券补充次数哦！');
          return;
        }
        alreadyPaidServer = true;
        mirroredRemaining =
          qRes.activity.mode === 'unlimited' || qRes.activity.remaining === null
            ? 99
            : Math.max(0, qRes.activity.remaining);
      } finally {
        setDreamBusy(false);
      }
    }
    dreamAttemptPaidRef.current = false;

    const ok = Math.random() < 0.78;
    const nextPick = DREAM_SPACE_POOL[Math.floor(Math.random() * DREAM_SPACE_POOL.length)];
    if (ok) {
      const pet = createSpriteInstance(dreamSpecies.id, 18, {
        crownTarget: Math.random() < 0.35 ? 4 : 3,
        caughtMap: '幻梦空间',
        caughtDate: quota?.status === 'ready' ? quota.displayDate : getVirtualDayKey(hydrated),
      });
      const destIsParty = hydrated.party.length < MAX_PARTY_SIZE;
      onUpdateSave((prev) => {
        const h = ensureV3State(prev);
        const added = addSpriteToSave(h, pet);
        return recordDailyTask(
          {
            ...added.next,
            v3: {
              ...h.v3,
              dreamSpace: {
                ...h.v3.dreamSpace,
                triesLeft:
                  mirroredRemaining !== null
                    ? mirroredRemaining
                    : alreadyPaidServer
                      ? h.v3.dreamSpace.triesLeft
                      : Math.max(0, h.v3.dreamSpace.triesLeft - 1),
                featuredSpeciesId: nextPick,
              },
            },
          },
          'act_catch',
        ).save;
      });
      audio.playSfx('catchSuccess');
      onPickupToast?.({
        itemName: dreamSpecies.name,
        destination: destIsParty ? 'bag' : 'warehouse',
        iconSrc: getSpriteAssetPath(dreamSpecies.id),
      });
      onToast(`捕捉成功！【${dreamSpecies.name}】加入${destIsParty ? '随身队伍' : '精灵仓库'}！`);
    } else {
      onUpdateSave((prev) => {
        const h = ensureV3State(prev);
        return {
          ...h,
          pearls: h.pearls + 450,
          items: { ...h.items, donut_mid: (h.items.donut_mid ?? 0) + 1 },
          v3: {
            ...h.v3,
            dreamSpace: {
              ...h.v3.dreamSpace,
              triesLeft:
                mirroredRemaining !== null
                  ? mirroredRemaining
                  : alreadyPaidServer
                    ? h.v3.dreamSpace.triesLeft
                    : Math.max(0, h.v3.dreamSpace.triesLeft - 1),
            },
          },
        };
      });
      audio.playSfx('ballShake');
      onToast(`${dreamSpecies.name} 害羞地溜回梦境，留下 450 珍珠与中甜甜圈 ×1！`);
    }
    setDreamResult('none');
  };

  const handleEnterDreamBattle = async () => {
    if (!onStartDreamBattle || dreamBusy) return;
    if (isDreamQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getQuotaBlockingMessage(quota));
      return;
    }
    let alreadyPaidServer = dreamAttemptPaidRef.current;
    let mirroredRemaining: number | null = null;
    if (dreamAct && !alreadyPaidServer) {
      if (isDreamExhausted) {
        audio.playSfx('errorBuzz');
        onToast('今日怀旧幻梦试炼次数已用完，可使用重置券加次或等每日 00:00 刷新！');
        return;
      }
      setDreamBusy(true);
      try {
        const qRes = await quota!.consume('dream_space', 1);
        if (!qRes) {
          onToast('今日怀旧幻梦试炼次数不足，可使用重置券补充次数哦！');
          return;
        }
        alreadyPaidServer = true;
        mirroredRemaining =
          qRes.activity.mode === 'unlimited' || qRes.activity.remaining === null
            ? 99
            : Math.max(0, qRes.activity.remaining);
      } finally {
        setDreamBusy(false);
      }
    }
    dreamAttemptPaidRef.current = false;
    setDreamResult('none');
    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      return {
        ...h,
        v3: {
          ...h.v3,
          dreamSpace: {
            ...h.v3.dreamSpace,
            triesLeft:
              mirroredRemaining !== null
                ? mirroredRemaining
                : alreadyPaidServer
                  ? h.v3.dreamSpace.triesLeft
                  : Math.max(0, h.v3.dreamSpace.triesLeft - 1),
          },
        },
      };
    });
    onStartDreamBattle({
      speciesId: dreamSpecies.id,
      level: 18,
      weakenRatio: 0.35,
    });
  };

  const NAV_CARDS: ReadonlyArray<{ id: ActivityHubTab; title: string; sub: string; badge?: string }> = [
    { id: 'meicaolu', title: '美草鹿传说', sub: '#339 仙女鹿', badge: `${pity.attempts}/20` },
    { id: 'dragon', title: '七星神龙', sub: '#255 仙女龙', badge: `${Math.min(7, dragonOrbs)}/7` },
    { id: 'weather', title: '绝版气象馆', sub: '9 宠轮盘', badge: `${wh.wins}/9胜` },
    {
      id: 'flip',
      title: '经验翻翻乐',
      sub: '4×3 星光球',
      badge: isFlipQuotaUnready
        ? quota?.status === 'loading'
          ? '读取中'
          : '待重试'
        : isFlipUnlimited
          ? '不限'
          : `余${effectiveFlipLeft}`,
    },
    {
      id: 'dream',
      title: '幻梦空间',
      sub: portal ? '红圈 · ' + MAPS[dreamAt(portal.now).map].name : '怀旧试炼 · 独立额度',
    },
    {
      id: 'king_road',
      title: '精灵王之路',
      sub: '30万历练',
      badge: isKingQuotaUnready
        ? quota?.status === 'loading'
          ? '读取中'
          : '待重试'
        : isKingUnlimited
          ? '不限'
          : `余${kingLeft}`,
    },
  ];

  return (
    <FlashModal
      variant="blue_steel"
      width={896}
      height={620}
      maxHeight={648}
      title="活动与传说挑战大厅"
      icon="challenge"
      onClose={onClose}
      headerRight={
        <>
          <div className="flash-currency-pill">
            <PearlDot size={15} />
            <span>{hydrated.pearls.toLocaleString()}</span>
          </div>
          <div className="flash-currency-pill">
            <StampBadge size={15} />
            <span>{hydrated.stamps}</span>
          </div>
        </>
      }
      bodyStyle={{
        padding: '8px 13px 10px',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        overflowY: 'auto',
      }}
    >
      {/* 6-Card Top Nav */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 6 }}>
        {NAV_CARDS.map((card) => {
          const active = card.id === tab;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => {
                audio.playSfx('click');
                setDreamRunning(false);
                if (!dreamBusy && dreamResult !== 'weakened') setClassicDream(false);
                setTab(card.id);
              }}
              style={{
                padding: '6px 9px',
                borderRadius: 8,
                textAlign: 'left',
                background: active
                  ? 'linear-gradient(180deg, #FFE878 0%, #F59E0B 100%)'
                  : 'linear-gradient(180deg, #1E3A68 0%, #102344 100%)',
                border: active ? '2.5px solid #1B0904' : '2px solid #4A78B8',
                boxShadow: active
                  ? 'inset 0 1.5px 0 #FFFCE0, 0 2px 0 #1B0904'
                  : '0 2px 0 #09152B',
                color: active ? '#2A0E04' : '#EAF4FF',
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
                transition: 'transform 70ms ease, filter 70ms ease',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                <span style={{ fontSize: 13.5, fontWeight: 900, whiteSpace: 'nowrap' }}>
                  {card.title}
                </span>
                {card.badge && (
                  <span
                    className="tabular"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 3,
                      fontSize: 11.5,
                      fontWeight: 900,
                      padding: '0 5px',
                      borderRadius: 999,
                      background: active ? '#2A0E04' : '#0B1A34',
                      color: '#FFE866',
                    }}
                  >
                    {card.badge === '读取中' && <InlineSpinner size={11} tone="gold" />}
                    <span>{card.badge}</span>
                  </span>
                )}
              </div>
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 800,
                  color: active ? '#5C2804' : '#A9C8F0',
                }}
              >
                {card.sub}
              </div>
            </button>
          );
        })}
      </div>

      {/* Focused Single-Theme Stage */}
      {tab === 'meicaolu' && (
        <div
          style={{
            flex: 1,
            display: 'grid',
            gridTemplateColumns: '1.08fr 1fr',
            gap: 12,
            minHeight: 0,
          }}
        >
          {/* Left: Huge Normal + Shiny Preview */}
          <div
            style={{
              borderRadius: 11,
              padding: '12px 14px',
              background:
                'radial-gradient(circle at 50% 42%, rgba(74, 222, 128, 0.34) 0%, rgba(16, 56, 36, 0.92) 72%)',
              border: '2.5px solid #4ADE80',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span
                style={{
                  padding: '2px 10px',
                  borderRadius: 999,
                  background: '#143B24',
                  border: '1.5px solid #86EFAC',
                  color: '#DCFCE7',
                  fontSize: 13,
                  fontWeight: 900,
                }}
              >
                No.339 美草鹿 · 传说试炼
              </span>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '2px 10px',
                  borderRadius: 999,
                  background: '#7C4A03',
                  border: '1.5px solid #FFE866',
                  color: '#FFF9C4',
                  fontSize: 12.5,
                  fontWeight: 900,
                }}
              >
                <HandPaintedIcon name="sun" size={14} color="#FFE866" />
                <span>晴朗天气</span>
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'center', gap: 10 }}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                <img
                  src={assetUrl('./assets/sprites/meicaolu.png')}
                  alt="美草鹿"
                  draggable={false}
                  className="sprite-idle"
                  style={{
                    width: 190,
                    height: 190,
                    objectFit: 'contain',
                    filter: 'drop-shadow(0 6px 8px rgba(0,0,0,0.5))',
                  }}
                />
                <span style={{ fontSize: 13, fontWeight: 900, color: '#DCFCE7' }}>普通形态</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                <img
                  src={assetUrl('./assets/sprites/meicaolu_shiny.png')}
                  alt="异色美草鹿"
                  draggable={false}
                  style={{
                    width: 162,
                    height: 162,
                    objectFit: 'contain',
                    filter: 'drop-shadow(0 0 12px rgba(255, 224, 96, 0.7))',
                  }}
                />
                <span style={{ fontSize: 13, fontWeight: 900, color: '#FFE878' }}>五品异色形态</span>
              </div>
            </div>

            <div style={{ width: '100%' }}>
              <div style={{ fontSize: 12.5, fontWeight: 900, color: '#BBF7D0', marginBottom: 4 }}>
                推荐克制精灵（火 / 冰 / 飞 / 毒）
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 5 }}>
                {MEICAOLU_COUNTERS.map((cid) => {
                  const cs = getSpecies(cid);
                  return (
                    <div
                      key={cid}
                      title={`${cs.name}（${cs.types.join('/')}）`}
                      style={{
                        padding: '3px 2px',
                        borderRadius: 6,
                        background: 'rgba(10, 32, 20, 0.82)',
                        border: '1.5px solid #4ADE80',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: 1,
                      }}
                    >
                      <SpriteArt speciesId={cid} size={36} />
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 900,
                          color: '#ECFDF5',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {cs.name}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right: Rules + 0/20 Pity + Weaken Toggle + Challenge CTA */}
          <div
            style={{
              borderRadius: 11,
              padding: 14,
              background: 'rgba(12, 28, 56, 0.9)',
              border: '2px solid #5D92D8',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 20, fontWeight: 900, color: '#FFFDF0' }} className="stroke-text">
                  美草鹿传说挑战
                </span>
                <TypePill type="草" />
              </div>
              <div style={{ fontSize: 13, fontWeight: 800, color: '#CFE3FF', marginTop: 6, lineHeight: 1.5 }}>
                守护翡翠森林的传说草系精灵，招牌先手秘技「以直报怨」与「制裁」！
              </div>
            </div>

            <div
              className="parchment-box"
              style={{
                padding: '9px 12px',
                fontSize: 13.5,
                fontWeight: 900,
                lineHeight: 1.5,
              }}
            >
              <div>★ S 级评价直得规则：</div>
              <div style={{ color: '#9A2406' }}>倒下 ≤ 4 只且 12 回合内获胜即可获得！</div>
              <div style={{ fontSize: 12.5, color: '#5A2C0E', marginTop: 2 }}>
                每次挑战不论胜负均累计 1 次幸运蓄力，满 20 次必领美草鹿！
              </div>
            </div>

            {/* 0 / 20 Pity Bar */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 13.5,
                  fontWeight: 900,
                  color: '#FFE88A',
                }}
                className="tabular"
              >
                <span>传说幸运蓄力</span>
                <span>{Math.min(20, pity.attempts)} / 20</span>
              </div>
              <div
                style={{
                  height: 20,
                  borderRadius: 999,
                  background: '#09152B',
                  border: '2px solid #1B0904',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${Math.min(100, (pity.attempts / 20) * 100)}%`,
                    height: '100%',
                    background: 'linear-gradient(90deg, #34D399 0%, #FFE85E 100%)',
                    transition: 'width 240ms ease',
                  }}
                />
              </div>
            </div>

            {/* 100 Stamp Weaken Toggle */}
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 9,
                padding: '8px 11px',
                borderRadius: 8,
                background: weakenBoss ? 'rgba(255, 211, 79, 0.2)' : 'rgba(9, 21, 43, 0.72)',
                border: weakenBoss ? '2px solid #FFD34F' : '1.5px solid #4A78B8',
                cursor: 'pointer',
                fontSize: 13,
                fontWeight: 900,
                color: '#FFF6D8',
              }}
            >
              <input
                type="checkbox"
                checked={weakenBoss}
                onChange={(e) => {
                  audio.playSfx('click');
                  setWeakenBoss(e.target.checked);
                }}
                style={{ width: 17, height: 17, accentColor: '#F59E0B' }}
              />
              <StampBadge size={16} />
              <span style={{ flex: 1 }}>
                100 邮票能力削弱（降至 Lv.48 · 持有 {hydrated.stamps} 张）
              </span>
            </label>

            <div style={{ display: 'flex', gap: 10 }}>
              {pity.attempts >= 20 && !pity.claimed && (
                <button
                  type="button"
                  className="flash-btn-green"
                  onClick={handleClaimMeicaoluPity}
                  style={{ flex: 1, padding: '11px 12px', fontSize: 14.5 }}
                >
                  <HandPaintedIcon name="trophy" size={17} />
                  <span>蓄力领取美草鹿</span>
                </button>
              )}
              <button
                type="button"
                className="sn-btn-slant"
                onClick={handleChallengeMeicaolu}
                style={{ flex: 1.3, padding: '12px 18px', fontSize: 16.5, minHeight: 46 }}
              >
                <HandPaintedIcon name="sparkle" size={18} />
                <span>挑战美草鹿</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'dragon' && (
        <div
          style={{
            flex: 1,
            display: 'grid',
            gridTemplateColumns: '0.92fr 1.2fr',
            gap: 14,
            minHeight: 0,
          }}
        >
          <div
            style={{
              borderRadius: 11,
              padding: 14,
              background:
                'radial-gradient(circle at 50% 42%, rgba(255, 162, 224, 0.34) 0%, rgba(44, 18, 66, 0.94) 76%)',
              border: '2.5px solid #F472B6',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 17, fontWeight: 900, color: '#FFE8F8' }}>No.255 仙女龙</span>
              <TypePill type="龙" />
            </div>
            <img
              src={assetUrl('./assets/sprites/xiannvlong.png')}
              alt="仙女龙"
              draggable={false}
              className="sprite-idle"
              style={{
                width: 218,
                height: 218,
                objectFit: 'contain',
                filter: 'drop-shadow(0 0 18px rgba(255, 186, 92, 0.65))',
              }}
            />
            <div style={{ fontSize: 13, fontWeight: 900, color: '#FFD88A', textAlign: 'center' }}>
              黄金 2 星传说神龙 · 已召唤 {hydrated.v3.dragonOrbClaimedCount ?? 0} 次
            </div>
          </div>

          <div
            style={{
              borderRadius: 11,
              padding: 16,
              background: 'rgba(12, 26, 54, 0.9)',
              border: '2px solid #F59E0B',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <div>
              <div style={{ fontSize: 18, fontWeight: 900, color: '#FFE878' }}>
                七星神龙许愿坛（已集齐 {Math.min(7, dragonOrbs)} / 7 颗）
              </div>
              <div style={{ fontSize: 13.5, fontWeight: 800, color: '#D4E6FF', marginTop: 4 }}>
                当前共持有七星龙珠 <strong style={{ color: '#FFE866' }}>{dragonOrbs}</strong> 颗 ·
                每连续 2 次未中，第 3 次寻珠 <strong>100% 必得缺失龙珠！</strong>
              </div>
            </div>

            {/* 7 Glowing Dragon Ball Slots */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 8 }}>
              {Array.from({ length: 7 }).map((_, i) => {
                const lit = i < dragonOrbs;
                return (
                  <div
                    key={i}
                    style={{
                      padding: '10px 4px',
                      borderRadius: 10,
                      background: lit
                        ? 'radial-gradient(circle, rgba(255, 188, 48, 0.45) 0%, #3E1A04 82%)'
                        : '#0C1730',
                      border: lit ? '2.5px solid #FFE85E' : '2px solid rgba(74, 106, 155, 0.72)',
                      boxShadow: lit ? '0 0 14px rgba(255, 178, 36, 0.65)' : undefined,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    <DragonOrbSvg
                      stars={(i + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7}
                      lit={lit}
                      size={46}
                    />
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 900,
                        color: lit ? '#FFE878' : '#7E98BF',
                      }}
                    >
                      {i + 1}星
                    </span>
                  </div>
                );
              })}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.08fr', gap: 10 }}>
              <button
                type="button"
                className="flash-btn-blue"
                disabled={dragonBusy || hydrated.pearls < DRAGON_ORB_COST}
                onClick={() => void handleRollDragonOrb()}
                style={{ padding: '11px 12px', fontSize: 14.5, minHeight: 46, whiteSpace: 'nowrap' }}
              >
                <PearlDot size={16} />
                <span>{dragonBusy ? '寻珠中…' : `珍珠寻珠 (${DRAGON_ORB_COST.toLocaleString()})`}</span>
              </button>
              <button
                type="button"
                className="sn-btn-slant"
                disabled={dragonBusy || dragonOrbs < 7}
                onClick={() => void handleSummonFairyDragon()}
                style={{ padding: '11px 14px', fontSize: 15, minHeight: 46, whiteSpace: 'nowrap' }}
              >
                <HandPaintedIcon name="sparkle" size={18} />
                <span>{dragonBusy ? '召唤中…' : '集齐 7 龙珠 · 召唤仙女龙'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'weather' && (
        <div
          style={{
            flex: 1,
            display: 'grid',
            gridTemplateColumns: '1.05fr 1fr',
            gap: 12,
            minHeight: 0,
          }}
        >
          {/* Left: 9-Petal Circular Wheel Layout */}
          <div
            style={{
              borderRadius: 11,
              position: 'relative',
              background:
                'radial-gradient(circle at 50% 50%, rgba(56, 189, 248, 0.25) 0%, #0C1C3A 76%)',
              border: '2.5px solid #38BDF8',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
            }}
          >
            {/* Outer ring */}
            <div
              style={{
                position: 'relative',
                width: 318,
                height: 318,
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  inset: 28,
                  borderRadius: '50%',
                  border: '2.5px solid rgba(255, 224, 112, 0.5)',
                }}
              />
              {WEATHER_HALL_SPECIES.map((sid, idx) => {
                const angleRad = ((idx * 40 - 90) * Math.PI) / 180;
                const cx = 159 + Math.cos(angleRad) * 124;
                const cy = 159 + Math.sin(angleRad) * 124;
                const isCur = idx === wh.featuredIndex % WEATHER_HALL_SPECIES.length;
                const sp = getSpecies(sid);
                return (
                  <button
                    key={sid}
                    type="button"
                    title={`点击切换查看：${sp.name}`}
                    onClick={() => {
                      audio.playSfx('click');
                      onUpdateSave((prev) => {
                        const h = ensureV3State(prev);
                        return {
                          ...h,
                          v3: {
                            ...h.v3,
                            weatherHall: {
                              ...h.v3.weatherHall,
                              featuredIndex: idx,
                              currentWeather: WEATHER_ROTATION[idx % WEATHER_ROTATION.length],
                            },
                          },
                        };
                      });
                    }}
                    style={{
                      position: 'absolute',
                      left: cx - 31,
                      top: cy - 31,
                      width: 62,
                      height: 62,
                      borderRadius: '50%',
                      background: isCur
                        ? 'radial-gradient(circle, #FFF3B0 0%, #F59E0B 100%)'
                        : 'rgba(18, 40, 78, 0.92)',
                      border: isCur ? '3px solid #1B0904' : '2px solid #5D92D8',
                      boxShadow: isCur ? '0 0 14px rgba(255, 224, 90, 0.85)' : undefined,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      zIndex: isCur ? 4 : 2,
                      transition: 'transform 90ms ease',
                      transform: isCur ? 'scale(1.1)' : 'scale(1)',
                    }}
                  >
                    <SpriteArt speciesId={sid} size={46} />
                  </button>
                );
              })}

              {/* Center Active Featured Sprite */}
              <div
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  transform: 'translate(-50%, -50%)',
                  width: 152,
                  height: 152,
                  borderRadius: '50%',
                  background: 'radial-gradient(circle, rgba(255,232,120,0.32), #0D2042 75%)',
                  border: '3px solid #FFD34F',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <SpriteArt speciesId={activeWeatherSpeciesId} size={114} className="sprite-idle" />
                <span style={{ fontSize: 12, fontWeight: 900, color: '#FFE878', marginTop: -6 }}>
                  {activeWeatherSpecies.name}
                </span>
              </div>
            </div>
          </div>

          {/* Right: 9-Win Progress Bar & Milestones */}
          <div
            style={{
              borderRadius: 11,
              padding: 14,
              background: 'rgba(12, 28, 56, 0.9)',
              border: '2px solid #5D92D8',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 19, fontWeight: 900, color: '#FFFDF0' }}>
                  当期：{activeWeatherSpecies.name}
                </span>
                {activeWeatherSpecies.types.map((t) => (
                  <TypePill key={t} type={t} />
                ))}
                <span
                  style={{
                    marginLeft: 'auto',
                    padding: '2px 10px',
                    borderRadius: 999,
                    background: weatherMeta.color,
                    border: '1.5px solid #1B0904',
                    color: '#FFFFFF',
                    fontSize: 12.5,
                    fontWeight: 900,
                  }}
                >
                  {weatherMeta.name}
                </span>
              </div>
              <div style={{ fontSize: 13, fontWeight: 800, color: '#CBE1FF', marginTop: 5 }}>
                天气效果：{weatherMeta.tip} · 点击左侧任意花瓣可自由选择目标绝版精灵！
              </div>
            </div>

            {/* 9-Win Track */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div
                className="tabular"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 14,
                  fontWeight: 900,
                  color: '#FFE878',
                }}
              >
                <span>绝版气象馆胜场进度</span>
                <span>{Math.min(9, wh.wins)} / 9 胜</span>
              </div>
              <div
                style={{
                  height: 20,
                  borderRadius: 999,
                  background: '#09152B',
                  border: '2px solid #1B0904',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${Math.min(100, (wh.wins / 9) * 100)}%`,
                    height: '100%',
                    background: 'linear-gradient(90deg, #38BDF8 0%, #FFE85E 100%)',
                    transition: 'width 240ms ease',
                  }}
                />
              </div>
            </div>

            {/* 3 / 6 / 9 Milestone Cards */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
              {([3, 6, 9] as const).map((m) => {
                const claimed = wh.claimedMilestones.includes(m);
                const ready = wh.wins >= m && !claimed;
                return (
                  <div
                    key={m}
                    style={{
                      padding: '9px 8px',
                      borderRadius: 9,
                      background: ready
                        ? 'rgba(255, 224, 90, 0.2)'
                        : claimed
                          ? 'rgba(74, 222, 128, 0.14)'
                          : '#0B1A34',
                      border: ready
                        ? '2px solid #FFE85E'
                        : claimed
                          ? '1.5px solid #4ADE80'
                          : '1.5px solid #4A78B8',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 5,
                      textAlign: 'center',
                    }}
                  >
                    <span style={{ fontSize: 13, fontWeight: 900, color: '#FFE88A' }}>{m} 胜</span>
                    {m === 9 ? (
                      <SpriteArt speciesId={activeWeatherSpeciesId} size={42} />
                    ) : (
                      <ItemSpriteIcon itemId="donut_mid" size={38} alt="中甜甜圈" />
                    )}
                    <span style={{ fontSize: 12, fontWeight: 800, color: '#EAF4FF' }}>
                      {m === 9 ? activeWeatherSpecies.name : '中甜甜圈 ×5'}
                    </span>
                    <button
                      type="button"
                      className={ready ? 'flash-btn-green' : 'flash-btn-secondary'}
                      disabled={!ready}
                      onClick={() => handleClaimWeatherMilestone(m)}
                      style={{ padding: '3px 10px', fontSize: 12, width: '100%' }}
                    >
                      {claimed ? '已领' : ready ? '领取' : '未达'}
                    </button>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              className="sn-btn-slant"
              onClick={() => {
                audio.playSfx('shutterWipe');
                if (onStartWeatherBattle) {
                  onStartWeatherBattle({
                    speciesId: activeWeatherSpeciesId,
                    level: Math.max(20, (hydrated.party[0]?.level ?? 25) - 2),
                    weather: wh.currentWeather,
                  });
                } else {
                  onToast(`已锁定气象馆目标：${activeWeatherSpecies.name}！`);
                }
              }}
              style={{ width: '100%', padding: '12px 18px', fontSize: 16, minHeight: 46 }}
            >
              <HandPaintedIcon name="sparkle" size={18} />
              <span>挑战 {activeWeatherSpecies.name}（赢取胜场！）</span>
            </button>
          </div>
        </div>
      )}

      {tab === 'flip' && (
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            gap: 7,
            minHeight: 0,
          }}
        >
          <ModalQuotaPanel quota={quota} activityKey="flip_card" onToast={onToast} compact />

          <div
            style={{
              flex: 1,
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 8,
              padding: '8px 12px',
              borderRadius: 11,
              background: 'radial-gradient(circle at 50% 25%, #24457E 0%, #0D1E3D 82%)',
              border: '2px solid #5D92D8',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 16, fontWeight: 900, color: '#FFE878' }}>
                  经验翻翻乐（4×3 星光琥珀球）
                </span>
                <span
                  className="tabular"
                  style={{
                    padding: '2px 10px',
                    borderRadius: 999,
                    background: '#09152B',
                    border: '1.5px solid #FFD34F',
                    color: '#FFE878',
                    fontSize: 12.5,
                    fontWeight: 900,
                  }}
                >
                  {isFlipQuotaUnready
                    ? getQuotaBlockingButtonLabel(quota)
                    : isFlipUnlimited
                      ? '不限次数'
                      : `今日剩余 ${effectiveFlipLeft} / ${effectiveFlipCap}`}
                </span>
                {doubleGrowthActive && <DoubleGrowthBadge compact />}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="tabular" style={{ fontSize: 13, fontWeight: 900, color: '#86EFAC' }}>
                  累计获得经验：{flip.earnedExp.toLocaleString()}
                </span>
                {flip.flipped.length >= 12 && !isFlipExhausted && !isFlipQuotaUnready && (
                  <button
                    type="button"
                    className="flash-btn-primary"
                    disabled={flipBusy}
                    onClick={() => void handleResetFlipBoard()}
                    style={{ padding: '3px 10px', fontSize: 12 }}
                  >
                    换一板星光球
                  </button>
                )}
                {isFlipExhausted && (
                  <span
                    style={{
                      padding: '2px 9px',
                      borderRadius: 999,
                      background: '#09152B',
                      border: '1.5px solid #5D92D8',
                      color: '#CFE3FF',
                      fontSize: 12,
                      fontWeight: 900,
                    }}
                  >
                    {flipAct ? '可用上方重置券加次或明日零点刷新' : '每日 00:00 刷新，明天再来继续吧！'}
                  </span>
                )}
              </div>
            </div>

            {/* 4x3 Grid of 12 Glowing Amber Orbs */}
            <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
              {Array.from({ length: 12 }).map((_, idx) => {
                const isOpen = flip.flipped.includes(idx);
                const val = flip.revealedValues[idx] ?? 0;
                const disabled = isOpen || flipBusy || isFlipQuotaUnready || isFlipExhausted;
                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={disabled}
                    onClick={() => void handleFlipOrb(idx)}
                    style={{
                      borderRadius: 11,
                      background: isOpen
                        ? 'linear-gradient(180deg, #FFF7CC 0%, #F5B82E 100%)'
                        : 'radial-gradient(circle at 38% 30%, #FFE88A 0%, #F59E0B 48%, #9A3F06 100%)',
                      border: isOpen ? '2.5px solid #1B0904' : '2.5px solid #FFE878',
                      boxShadow: isOpen
                        ? 'inset 0 2px 0 #FFFFFF, 0 2px 0 #1B0904'
                        : '0 0 12px rgba(255, 194, 48, 0.42), inset 0 4px 8px rgba(255,255,255,0.45), 0 3px 0 #1B0904',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 2,
                      color: '#2B0F02',
                      opacity: !isOpen && disabled ? 0.58 : 1,
                      transition: 'transform 90ms ease, filter 90ms ease',
                    }}
                  >
                    {isOpen ? (
                      <>
                        <span style={{ fontSize: 12, fontWeight: 900, color: '#7C2D12' }}>经验爆发</span>
                        <span className="tabular" style={{ fontSize: 17.5, fontWeight: 900, color: '#B82E06' }}>
                          +{val.toLocaleString()}
                        </span>
                      </>
                    ) : (
                      <>
                        <HandPaintedIcon name="sparkle" size={22} color="#FFFDF5" />
                        <span style={{ fontSize: 13, fontWeight: 900, color: '#FFFDF5' }} className="stroke-text">
                          {flipBusy ? '翻开中…' : '点我翻开'}
                        </span>
                      </>
                    )}
                  </button>
                );
              })}
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontSize: 12.5,
                fontWeight: 900,
                color: '#D8EAFF',
                gap: 8,
              }}
            >
              <span>
                单球奖励：
                {doubleGrowthActive ? '+3,000 ~ +16,000 经验（双倍成长 ×2，直发首宠）' : '+1,500 ~ +8,000 经验（直发首宠）'}
              </span>
              <span style={{ color: '#FFE878' }}>
                本板里程碑：翻 3 球赠「中甜甜圈 ×1」· 翻 6 球赠「大甜甜圈 ×1」
              </span>
            </div>
          </div>
        </div>
      )}

      {tab === 'dream' && portal && !classicDream && (
        <DreamPortal save={save} {...portal} onClassic={() => setClassicDream(true)} />
      )}
      {tab === 'dream' && (!portal || classicDream) && (
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            gap: 7,
            minHeight: 0,
          }}
        >
          <ModalQuotaPanel quota={quota} activityKey="dream_space" onToast={onToast} compact />

          <div
            style={{
              flex: 1,
              minHeight: 0,
              borderRadius: 11,
              padding: '9px 16px',
              background:
                'radial-gradient(circle at 50% 35%, #4C1D95 0%, #24104A 56%, #120826 100%)',
              border: '2.5px solid #C084FC',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
            }}
          >
            <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontSize: 16, fontWeight: 900, color: '#F5D0FE' }}>
                怀旧幻梦试炼（独立额度）
                {portal && (
                  <button type="button" className="flash-btn-secondary"
                    disabled={dreamRunning || dreamBusy || dreamResult === 'weakened'}
                    onClick={() => setClassicDream(false)}>返回红圈</button>
                )}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  className="tabular"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '2px 10px',
                    borderRadius: 999,
                    background: '#1C0938',
                    border: '1.5px solid #E879F9',
                    color: '#FAE8FF',
                    fontSize: 12.5,
                    fontWeight: 900,
                  }}
                >
                  {isDreamQuotaUnready && quota?.status === 'loading' && (
                    <InlineSpinner size={13} tone="gold" />
                  )}
                  <span>
                    {isDreamQuotaUnready
                      ? getQuotaBlockingButtonLabel(quota)
                      : isDreamUnlimited
                        ? '不限次数'
                        : `今日剩余 ${effectiveDreamLeft} / ${effectiveDreamCap} 次`}
                  </span>
                </span>
                <button
                  type="button"
                  className="flash-btn-secondary"
                  disabled={dreamRunning || dreamBusy || dreamResult === 'weakened'}
                  onClick={() => {
                    const next =
                      DREAM_SPACE_POOL[
                        (DREAM_SPACE_POOL.indexOf(dreamSpecies.id as (typeof DREAM_SPACE_POOL)[number]) + 1) %
                          DREAM_SPACE_POOL.length
                      ];
                    onUpdateSave((prev) => {
                      const h = ensureV3State(prev);
                      return {
                        ...h,
                        v3: { ...h.v3, dreamSpace: { ...h.v3.dreamSpace, featuredSpeciesId: next } },
                      };
                    });
                    setDreamResult('none');
                    audio.playSfx('click');
                  }}
                  style={{ padding: '4px 10px', fontSize: 12 }}
                >
                  换一只精灵
                </button>
              </div>
            </div>

            {/* Floating Mystery Pet in Nebula Ring */}
            <div
              style={{
                position: 'relative',
                width: 204,
                height: 158,
                borderRadius: '50%',
                background: 'radial-gradient(circle, rgba(232,121,249,0.34), transparent 72%)',
                border: '2.5px solid rgba(245, 208, 254, 0.65)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <SpriteArt speciesId={dreamSpecies.id} size={138} className="sprite-idle" />
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: -12 }}>
                <span style={{ fontSize: 13.5, fontWeight: 900, color: '#FFFFFF' }} className="stroke-text">
                  {dreamSpecies.name}
                </span>
                {dreamSpecies.types.map((t) => (
                  <TypePill key={t} type={t} />
                ))}
              </div>
            </div>

            {/* Interactive Oscillating Timing-Needle Bar */}
            <div style={{ width: '100%', maxWidth: 580, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div
                style={{
                  position: 'relative',
                  height: 26,
                  borderRadius: 999,
                  background: '#16082E',
                  border: '3px solid #1B0904',
                  boxShadow: 'inset 0 2px 6px rgba(0,0,0,0.7), 0 0 12px rgba(192,132,252,0.45)',
                  overflow: 'hidden',
                }}
              >
                {/* Green sweet-spot zone (38% ~ 62%) */}
                <div
                  style={{
                    position: 'absolute',
                    left: '38%',
                    width: '24%',
                    top: 0,
                    bottom: 0,
                    background: 'linear-gradient(180deg, #86EFAC 0%, #22C55E 100%)',
                  }}
                />
                {/* Gold bullseye zone (46% ~ 54%) */}
                <div
                  style={{
                    position: 'absolute',
                    left: '46%',
                    width: '8%',
                    top: 0,
                    bottom: 0,
                    background: 'linear-gradient(180deg, #FFF7AE 0%, #F59E0B 100%)',
                  }}
                />
                {/* Moving Needle */}
                <div
                  style={{
                    position: 'absolute',
                    left: `calc(${needlePos.toFixed(1)}% - 5px)`,
                    top: -2,
                    bottom: -2,
                    width: 10,
                    borderRadius: 4,
                    background: '#FFFFFF',
                    border: '2px solid #1B0904',
                    boxShadow: '0 0 10px #FFFFFF',
                  }}
                />
              </div>
              <div style={{ textAlign: 'center', fontSize: 12.5, fontWeight: 900, color: '#E9D5FF' }}>
                指针停在 <span style={{ color: '#86EFAC' }}>绿色区</span> 削弱精灵 · 命中正中{' '}
                <span style={{ color: '#FFE866' }}>金色心区</span> 直接 100% 免费收服！
              </div>
            </div>

            {/* Dream Action Buttons */}
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              {dreamResult === 'weakened' ? (
                <>
                  <button
                    type="button"
                    className="sn-btn-slant"
                    disabled={dreamBusy || isDreamQuotaUnready}
                    onClick={() => void handleDreamQuickCatch()}
                    style={{ padding: '8px 20px', fontSize: 14.5 }}
                  >
                    {dreamBusy ? (
                      <InlineSpinner size={13} tone="ink" />
                    ) : (
                      <HandPaintedIcon name="sparkle" size={16} />
                    )}
                    <span>{dreamBusy ? '捕捉中…' : '直接免费捕捉（高成功率！）'}</span>
                  </button>
                  {onStartDreamBattle && (
                    <button
                      type="button"
                      className="flash-btn-blue"
                      disabled={dreamBusy || isDreamQuotaUnready}
                      onClick={() => void handleEnterDreamBattle()}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '8px 16px',
                        fontSize: 14,
                      }}
                    >
                      {dreamBusy && <InlineSpinner size={13} tone="light" />}
                      <span>{dreamBusy ? '进入中…' : '进入虚弱对战（剩 35% 血）'}</span>
                    </button>
                  )}
                </>
              ) : dreamRunning ? (
                <button
                  type="button"
                  className="sn-btn-slant"
                  onClick={handleStopDreamNeedle}
                  style={{ padding: '9px 30px', fontSize: 15.5, minHeight: 40 }}
                >
                  <HandPaintedIcon name="sparkle" size={17} />
                  <span>锁定星光！</span>
                </button>
              ) : isDreamExhausted ? (
                <div
                  style={{
                    padding: '7px 16px',
                    borderRadius: 999,
                    background: 'rgba(28, 9, 56, 0.9)',
                    border: '2px solid #C084FC',
                    color: '#F5D0FE',
                    fontSize: 13,
                    fontWeight: 900,
                  }}
                >
                  {dreamAct
                    ? '今日怀旧幻梦试炼次数已用完，可用上方重置券加次或明日零点刷新！'
                    : '每日 00:00 刷新，明天再来继续吧！'}
                </div>
              ) : (
                <button
                  type="button"
                  className="sn-btn-slant"
                  disabled={dreamBusy || isDreamQuotaUnready}
                  onClick={() => void handleStartDreamNeedle()}
                  style={{ padding: '9px 28px', fontSize: 15.5, minHeight: 40 }}
                >
                  {dreamBusy || (isDreamQuotaUnready && quota?.status === 'loading') ? (
                    <InlineSpinner size={13} tone="ink" />
                  ) : (
                    <HandPaintedIcon name="sparkle" size={17} />
                  )}
                  <span>
                    {dreamBusy
                      ? '开启共鸣中…'
                      : isDreamQuotaUnready
                        ? getQuotaBlockingButtonLabel(quota)
                        : '开始星光共鸣'}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'king_road' && (
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            minHeight: 0,
          }}
        >
          <ModalQuotaPanel
            quota={quota}
            activityKey="king_road_300k"
            onToast={onToast}
            showDoubleGrowth
            compact
          />

          <div
            style={{
              flex: 1,
              display: 'grid',
              gridTemplateColumns: '1.08fr 1fr',
              gap: 12,
              minHeight: 0,
            }}
          >
            {/* Left: 300,000 Pearl Grand Road & 4-Stage Ladder */}
            <div
              style={{
                borderRadius: 11,
                padding: '12px 14px',
                background:
                  'radial-gradient(circle at 50% 24%, rgba(255, 208, 76, 0.28) 0%, #16264B 72%)',
                border: '2.5px solid #FFD34F',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ fontSize: 18, fontWeight: 900, color: '#FFE878' }} className="stroke-text">
                  精灵王之路 · 30万历练
                </span>
                <span
                  className="tabular"
                  style={{
                    padding: '2px 10px',
                    borderRadius: 999,
                    background: '#3B1907',
                    border: '1.5px solid #FFD34F',
                    color: '#FFF2B2',
                    fontSize: 12.5,
                    fontWeight: 900,
                  }}
                >
                  已加冕 {hydrated.stats.kingWarTitles} 次
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 7 }}>
                {[
                  { idx: 0, name: '12 强赛' },
                  { idx: 1, name: '6 强赛' },
                  { idx: 2, name: '半决赛' },
                  { idx: 3, name: '总决赛' },
                ].map((stage) => {
                  const stagePrize = calcKingWarRewardPearls(stage.idx, hydrated.stats.kingWarTitles);
                  const done = stage.idx < curKingStage;
                  const active = stage.idx === curKingStage;
                  return (
                    <div
                      key={stage.idx}
                      style={{
                        padding: '8px 6px',
                        borderRadius: 9,
                        textAlign: 'center',
                        background: active
                          ? 'linear-gradient(180deg, #6E2B0D 0%, #3F1404 100%)'
                          : done
                            ? 'rgba(34, 197, 94, 0.2)'
                            : 'rgba(10, 22, 48, 0.82)',
                        border: active
                          ? '2px solid #FFE85E'
                          : done
                            ? '1.5px solid #4ADE80'
                            : '1.5px solid #4A78B8',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                      }}
                    >
                      <span style={{ fontSize: 13, fontWeight: 900, color: active ? '#FFE878' : '#EAF4FF' }}>
                        {stage.name}
                      </span>
                      <span className="tabular" style={{ fontSize: 12, fontWeight: 900, color: '#FFD36B' }}>
                        {stagePrize.toLocaleString()} 珠
                      </span>
                      <span style={{ fontSize: 12, fontWeight: 800, color: done ? '#86EFAC' : active ? '#FFF6C8' : '#94A3B8' }}>
                        {done ? '✓ 已过关' : active ? '当前关' : '待解锁'}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div
                className="parchment-box"
                style={{
                  padding: '8px 12px',
                  fontSize: 13,
                  fontWeight: 900,
                  lineHeight: 1.5,
                  color: '#2B1203',
                }}
              >
                <div>★ 每周精灵王历练：挑战四轮巅峰淘汰赛，登顶总决赛独享 300,000 珍珠与【王者金冠披风】！</div>
                <div style={{ fontSize: 12.5, color: '#5C2D0C', marginTop: 2 }}>
                  每场历练额外赠 2 张邮票与大量战斗经验，下周一 00:00 自动刷新次数。
                </div>
              </div>
            </div>

            {/* Right: Challenge CTA */}
            <div
              style={{
                borderRadius: 11,
                padding: '12px 14px',
                background: 'rgba(12, 28, 56, 0.92)',
                border: '2px solid #5D92D8',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <HandPaintedIcon name="trophy" size={20} color="#FFE85E" />
                  <span style={{ fontSize: 17, fontWeight: 900, color: '#FFFDF0' }}>
                    第 {curKingStage + 1} 轮 · {['12强淘汰赛', '6强精英赛', '巅峰半决赛', '30万珍珠总决赛'][curKingStage]}
                  </span>
                </div>
                <div style={{ fontSize: 13, fontWeight: 800, color: '#CFE3FF', marginTop: 6, lineHeight: 1.5 }}>
                  做好准备了吗？出战最强主力阵容迎战精灵王候补强敌！每消耗 1 次每周历练次数即可开启一轮正式淘汰赛。
                </div>
              </div>

              <div
                style={{
                  padding: '8px 11px',
                  borderRadius: 8,
                  background: '#09152B',
                  border: '1.5px solid #4A78B8',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  fontSize: 13,
                  fontWeight: 900,
                  color: '#FFE88A',
                }}
                className="tabular"
              >
                <div>
                  本轮胜出奖金：{calcKingWarRewardPearls(curKingStage, hydrated.stats.kingWarTitles).toLocaleString()} 珍珠
                </div>
                <div style={{ color: '#9AF2FF' }}>
                  附赠奖励：精灵邮票 ×{curKingStage === 3 ? 8 : 2} · 经验倍率 {doubleGrowthActive ? '3.0×（含双倍祝福）' : '1.5×'}
                </div>
              </div>

              <button
                type="button"
                className="sn-btn-slant"
                disabled={kingRoadBusy || isKingQuotaUnready || isKingExhausted}
                onClick={() => void handleStartKingRoad()}
                style={{ width: '100%', padding: '11px 18px', fontSize: 16, minHeight: 44 }}
              >
                <HandPaintedIcon name="trophy" size={18} />
                <span>
                  {kingRoadBusy
                    ? '匹配强敌中…'
                    : isKingQuotaUnready
                      ? getQuotaBlockingButtonLabel(quota)
                      : isKingExhausted
                        ? '本周历练次数已用完'
                        : '开启本周精灵王历练'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </FlashModal>
  );
};

// ==================== 9. DailyActivityAndVipModal（每日活跃度 & 荣誉 VIP1–9） ====================

export interface DailyActivityAndVipModalProps extends V3ModalBaseProps {
  quwanId?: string;
  initialTab?: 'activity' | 'vip';
  onNavigateTask?: (taskId: string) => void;
  onPickupToast?: V3PickupToastFn;
}

const CHEST_BONUS_META: Record<number, { shells: number; honor: number }> = {
  25: { shells: 10, honor: 15 },
  50: { shells: 20, honor: 25 },
  75: { shells: 35, honor: 40 },
  100: { shells: 60, honor: 60 },
};

export const DailyActivityAndVipModal: React.FC<DailyActivityAndVipModalProps> = ({
  save,
  quwanId,
  onUpdateSave,
  onToast,
  onClose,
  quota,
  initialTab = 'activity',
  onNavigateTask,
  onPickupToast,
}) => {
  const hydrated = useMemo(() => ensureV3State(save), [save]);
  const effectiveQuwanId = quwanId || hydrated.quwanId;
  const canonicalActivityDay = quota?.status === 'ready' ? quota.displayDate : undefined;
  const day = canonicalActivityDay ?? getVirtualDayKey(hydrated);
  const act = resolveDailyActivityState(hydrated, canonicalActivityDay);
  const hv = hydrated.v3.honorVip;
  const [tab, setTab] = useState<'activity' | 'vip'>(initialTab);
  const [selectedVipLv, setSelectedVipLv] = useState<number>(() =>
    Math.min(9, Math.max(1, hv.level || 1)),
  );
  const [copiedId, setCopiedId] = useState(false);
  const [signingHonor, setSigningHonor] = useState(false);
  const [claimingChestThreshold, setClaimingChestThreshold] = useState<number | null>(null);

  const isQuotaBlocking = isQuotaSyncBlocking(quota);
  const chestAct =
    quota?.status === 'ready' ? (quota.state?.activities.daily_activity_chest ?? null) : null;
  const isChestQuotaUnready =
    isQuotaBlocking || Boolean(quota && quota.status !== 'guest' && !chestAct);
  const isChestUnlimited = Boolean(
    chestAct && (chestAct.mode === 'unlimited' || chestAct.remaining === null),
  );
  const chestServerRemaining = chestAct
    ? isChestUnlimited
      ? Number.POSITIVE_INFINITY
      : Math.max(0, chestAct.remaining ?? 0)
    : null;
  const isChestQuotaExhausted = Boolean(
    chestAct && !isChestUnlimited && (chestServerRemaining ?? 0) <= 0,
  );

  const vipSignAct =
    quota?.status === 'ready' ? (quota.state?.activities.honor_vip_sign ?? null) : null;
  const isVipSignQuotaUnready =
    isQuotaBlocking || Boolean(quota && quota.status !== 'guest' && !vipSignAct);
  const isVipSignUnlimited = Boolean(
    vipSignAct && (vipSignAct.mode === 'unlimited' || vipSignAct.remaining === null),
  );

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (!copiedId) return undefined;
    const t = window.setTimeout(() => setCopiedId(false), 1800);
    return () => window.clearTimeout(t);
  }, [copiedId]);

  const handleCopyQuwanId = () => {
    audio.playSfx('click');
    void copyQuwanIdToClipboard(effectiveQuwanId).then((ok) => {
      if (ok) {
        setCopiedId(true);
        onToast(`已复制趣丸号：${effectiveQuwanId}`);
      } else {
        onToast(`请手动记下趣丸号：${effectiveQuwanId}`);
      }
    });
  };

  const localSignedToday = hv.lastSignDay === day;
  const signedHonorToday = vipSignAct
    ? (!isVipSignUnlimited && (vipSignAct.remaining ?? 1) <= 0) || localSignedToday
    : isVipSignQuotaUnready
      ? false
      : localSignedToday;
  const nextTier = HONOR_VIP_TIERS.find((t) => t.level === hv.level + 1);
  const viewTier = HONOR_VIP_TIERS.find((t) => t.level === selectedVipLv) ?? HONOR_VIP_TIERS[0];
  const progressPct = Math.min(100, act.score);

  const handleDailyHonorSign = async () => {
    if (signingHonor) return;
    if (isVipSignQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getQuotaBlockingMessage(quota));
      return;
    }
    if (signedHonorToday) {
      onToast('今天已经完成荣誉签到啦，明天再来吧！');
      return;
    }
    if (vipSignAct) {
      setSigningHonor(true);
      try {
        const res = await quota!.consume('honor_vip_sign', 1);
        if (!res) {
          onToast('今天已经完成荣誉签到啦，明日零点刷新再来吧！');
          return;
        }
      } finally {
        setSigningHonor(false);
      }
    }
    const extraStamp = hv.level >= 3 ? 1 : 0;
    const shellBag = 15 + hv.level * 5;
    let promotedTo = 0;
    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      const curDay = quota?.status === 'ready' ? quota.displayDate : getVirtualDayKey(h);
      if (h.v3.honorVip.lastSignDay === curDay && !isVipSignUnlimited) return prev;
      const g = grantHonorPoints(
        {
          ...h,
          pearls: h.pearls + 1500,
          stamps: h.stamps + extraStamp,
          v3: {
            ...h.v3,
            shells: h.v3.shells + shellBag,
            honorVip: {
              ...h.v3.honorVip,
              lastSignDay: curDay,
              totalSignDays: h.v3.honorVip.totalSignDays + 1,
            },
          },
        },
        30,
      );
      if (g.leveledUp) promotedTo = g.newLevel;
      return recordDailyTask(g.save, 'act_signin', canonicalActivityDay).save;
    });
    audio.playSfx(promotedTo > 0 ? 'victoryFanfare' : 'badge');
    onToast(
      `荣誉签到成功！+30 荣誉积分 · +${shellBag} 贝壳 · +1,500 珍珠${extraStamp ? ' · VIP 赠邮票 ×1' : ''}！`,
    );
  };

  const handleClaimChest = async (threshold: number) => {
    if (claimingChestThreshold !== null) return;
    const chest = DAILY_ACTIVITY_CHESTS.find((c) => c.threshold === threshold);
    if (!chest) return;
    if (act.score < threshold || act.claimedChests.includes(threshold)) return;
    if (isChestQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getQuotaBlockingMessage(quota));
      return;
    }
    if (isChestQuotaExhausted) {
      audio.playSfx('errorBuzz');
      onToast('今日活跃宝箱领取次数已用完，明日零点刷新再来吧！');
      return;
    }
    if (chestAct) {
      setClaimingChestThreshold(threshold);
      try {
        const res = await quota!.consume('daily_activity_chest', 1);
        if (!res) {
          onToast('今日活跃宝箱领取次数已用完，明日零点刷新再来吧！');
          return;
        }
      } finally {
        setClaimingChestThreshold(null);
      }
    }
    const extra = CHEST_BONUS_META[threshold] ?? { shells: 10, honor: 15 };
    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      const curAct = resolveDailyActivityState(h, canonicalActivityDay);
      if (curAct.claimedChests.includes(threshold)) return prev;
      const nextItems = { ...h.items };
      for (const it of chest.items ?? []) {
        nextItems[it.itemId] = (nextItems[it.itemId] ?? 0) + it.count;
      }
      const updated: SaveSlot = {
        ...h,
        pearls: h.pearls + chest.pearls,
        stamps: h.stamps + chest.stamps,
        reputation: h.reputation + chest.reputation,
        items: nextItems,
        v3: {
          ...h.v3,
          shells: h.v3.shells + extra.shells,
          dailyActivity: {
            ...curAct,
            claimedChests: [...curAct.claimedChests, threshold],
          },
        },
      };
      return grantHonorPoints(updated, extra.honor).save;
    });
    audio.playSfx('pickupSweep');
    onPickupToast?.({
      itemId: chest.items?.[0]?.itemId ?? 'donut_mid',
      itemName: chest.label,
      message: `开启【${chest.label}】：+${chest.pearls} 珍珠 · +${extra.shells} 贝壳 · +${extra.honor} 荣誉！`,
    });
    onToast(
      `开启【${chest.label}】！获得 ${chest.pearls.toLocaleString()} 珍珠、${chest.stamps} 邮票、${extra.shells} 贝壳、${extra.honor} 荣誉积分！`,
    );
  };

  return (
    <FlashModal
      variant="crimson"
      width={858}
      height={506}
      title="每日活跃度 & 荣誉 VIP"
      icon="signin"
      onClose={onClose}
      headerLeft={
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '3px 10px',
            borderRadius: 999,
            background: '#220903',
            border: '1.5px solid #FFE85E',
            color: '#FFE878',
            fontSize: 13,
            fontWeight: 900,
          }}
        >
          <HandPaintedIcon name="star" size={14} color="#FFE85E" />
          <span>{hv.level > 0 ? `荣誉 VIP ${hv.level}` : '见习训练师'}</span>
        </div>
      }
      headerRight={
        <>
          <div className="flash-currency-pill">
            <ShellDot size={15} />
            <span>{hydrated.v3.shells.toLocaleString()}</span>
          </div>
          <div className="flash-currency-pill">
            <PearlDot size={15} />
            <span>{hydrated.pearls.toLocaleString()}</span>
          </div>
        </>
      }
      bodyStyle={{
        padding: '10px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 9,
        overflow: 'hidden',
      }}
    >
      {/* 2 Clean Tabs */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button
          type="button"
          className={`sn-tab ${tab === 'activity' ? 'active' : ''}`}
          onClick={() => {
            audio.playSfx('click');
            setTab('activity');
          }}
          style={{ fontSize: 13.5 }}
        >
          每日活跃度（{act.score}/100）
        </button>
        <button
          type="button"
          className={`sn-tab ${tab === 'vip' ? 'active' : ''}`}
          onClick={() => {
            audio.playSfx('click');
            setTab('vip');
          }}
          style={{ fontSize: 13.5 }}
        >
          荣誉 VIP
        </button>
        <div
          className="tcard-gh-bar--compact"
          style={{ marginLeft: 'auto' }}
          aria-label="训练师名片"
        >
          <span className="tcard-gh-name--sm" title={hydrated.playerName}>
            训练师 {hydrated.playerName}
          </span>
          <span className="tcard-gh-id-chip tcard-gh-id-chip--sm tcard-gh-tabular">
            趣丸号 {effectiveQuwanId}
          </span>
          <button
            type="button"
            className={`tcard-gh-copy-btn${copiedId ? ' tcard-gh-copy-btn--copied' : ''}`}
            onClick={handleCopyQuwanId}
            aria-label="复制趣丸号"
            title={`点击复制趣丸号 ${effectiveQuwanId}`}
          >
            {copiedId ? '已复制 ✓' : '复制'}
          </button>
        </div>
      </div>

      {tab === 'activity' ? (
        <>
          {/* Horizontal Progress Track 0 -> 100 + 4 Clickable Treasure Chests */}
          <div
            className="flash-subcard"
            style={{
              padding: '10px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: 9,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontSize: 14.5, fontWeight: 900, color: '#FFE878', whiteSpace: 'nowrap' }} className="tabular">
                今日活跃度：{act.score} / 100
              </span>
              {isQuotaBlocking ? (
                <CompactQuotaBlockingPill quota={quota} inline />
              ) : quota?.status === 'ready' && chestAct ? (
                <span
                  className="tabular"
                  style={{
                    padding: '2px 10px',
                    borderRadius: 999,
                    background: '#220903',
                    border: '1.5px solid #D99226',
                    color: '#FFE8A3',
                    fontSize: 12,
                    fontWeight: 900,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {isChestUnlimited
                    ? '宝箱不限次'
                    : `今日可领宝箱 ${chestServerRemaining} / ${chestAct.limit ?? 4}`}
                  {' · '}距刷新 {formatCountdown(quota.displayResetInMs)}
                </span>
              ) : (
                <span style={{ fontSize: 13, fontWeight: 800, color: '#F3D6A4' }}>
                  点击达标宝箱领取珍珠、邮票、贝壳、甜甜圈与荣誉 VIP 积分！
                </span>
              )}
            </div>

            <div
              style={{
                height: 16,
                borderRadius: 999,
                background: '#1C0803',
                border: '2px solid #1B0904',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${progressPct}%`,
                  height: '100%',
                  background: 'linear-gradient(90deg, #FF7A14 0%, #FACC15 55%, #4ADE80 100%)',
                  transition: 'width 260ms ease',
                }}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
              {DAILY_ACTIVITY_CHESTS.map((chest) => {
                const claimed = act.claimedChests.includes(chest.threshold);
                const ready =
                  act.score >= chest.threshold &&
                  !claimed &&
                  !isChestQuotaUnready &&
                  !isChestQuotaExhausted;
                const extra = CHEST_BONUS_META[chest.threshold] ?? { shells: 10, honor: 15 };
                return (
                  <button
                    key={chest.threshold}
                    type="button"
                    disabled={!ready || claimingChestThreshold !== null}
                    onClick={() => void handleClaimChest(chest.threshold)}
                    style={{
                      padding: '6px 9px',
                      borderRadius: 8,
                      background: ready
                        ? 'linear-gradient(180deg, #FFE878 0%, #E89314 100%)'
                        : claimed
                          ? 'rgba(74, 222, 128, 0.16)'
                          : 'rgba(26, 9, 4, 0.8)',
                      border: ready
                        ? '2.5px solid #1B0904'
                        : claimed
                          ? '1.5px solid #4ADE80'
                          : '1.5px solid #754018',
                      color: ready ? '#2A0E04' : '#FFF4D8',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 7,
                      textAlign: 'left',
                    }}
                  >
                    <HandPaintedIcon name="trophy" size={22} color={ready ? '#8F1D0A' : claimed ? '#86EFAC' : '#F5B82E'} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 900 }} className="tabular">
                        {chest.threshold} 分 · {claimed ? '已领' : ready ? '点我领!' : '未达'}
                      </div>
                      <div
                        style={{
                          fontSize: 11,
                          fontWeight: 800,
                          color: ready ? '#5A2404' : '#DFC394',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {chest.pearls.toLocaleString()}珠·{extra.shells}贝·+{extra.honor}荣誉
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Checklist of All Daily Activity Tasks */}
          <div
            className="flash-inset"
            style={{
              flex: 1,
              padding: 9,
              overflowY: 'auto',
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 7,
              alignContent: 'start',
            }}
          >
            {DAILY_ACTIVITY_TASKS.map((task) => {
              const done = act.completedIds.includes(task.id);
              return (
                <div
                  key={task.id}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: done ? 'rgba(34, 197, 94, 0.14)' : '#2F1208',
                    border: done ? '1.5px solid #4ADE80' : '1.5px solid #7A4218',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span
                        style={{
                          fontSize: 11.5,
                          fontWeight: 900,
                          padding: '0 6px',
                          borderRadius: 4,
                          background: '#1C0802',
                          border: '1px solid #B86E1B',
                          color: '#FFE499',
                        }}
                      >
                        {task.category}
                      </span>
                      <span style={{ fontSize: 13.5, fontWeight: 900, color: '#FFF8E4' }}>
                        {task.title}
                      </span>
                    </div>
                    <div
                      className="tabular"
                      style={{ fontSize: 12.5, fontWeight: 800, color: '#E8CCA0', marginTop: 2 }}
                    >
                      +{task.points} 活跃 · +{task.honorPoints} 荣誉积分
                    </div>
                  </div>

                  {done ? (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '4px 10px',
                        borderRadius: 999,
                        background: '#15803D',
                        border: '1.5px solid #1B0904',
                        color: '#FFFFFF',
                        fontSize: 12.5,
                        fontWeight: 900,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <HandPaintedIcon name="check" size={14} color="#86EFAC" />
                      已完成
                    </span>
                  ) : task.id === 'act_signin' ? (
                    <button
                      type="button"
                      className="flash-btn-primary"
                      disabled={signedHonorToday || signingHonor || isVipSignQuotaUnready}
                      onClick={() => void handleDailyHonorSign()}
                      style={{ padding: '5px 11px', fontSize: 12.5, whiteSpace: 'nowrap' }}
                    >
                      {signingHonor
                        ? '签到中…'
                        : isVipSignQuotaUnready
                          ? getQuotaBlockingButtonLabel(quota)
                          : signedHonorToday
                            ? '今日已签'
                            : '立即签到'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="flash-btn-blue"
                      onClick={() => {
                        audio.playSfx('click');
                        if (onNavigateTask) onNavigateTask(task.id);
                        else onToast(`前往提示：${task.description}`);
                      }}
                      style={{ padding: '5px 11px', fontSize: 12.5, whiteSpace: 'nowrap' }}
                    >
                      前往 →
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      ) : (
        /* Free Honor VIP 1-9 Tab */
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 9, minHeight: 0 }}>
          <CompactQuotaBlockingPill quota={quota} />

          {/* Prominent Zero-Pay Banner + Progress */}
          <div
            className="flash-subcard"
            style={{
              padding: '10px 14px',
              background:
                'linear-gradient(90deg, rgba(96, 28, 12, 0.96) 0%, rgba(132, 48, 12, 0.96) 50%, rgba(96, 28, 12, 0.96) 100%)',
              borderColor: '#FFD34F',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 14,
            }}
          >
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span
                  style={{
                    padding: '2px 10px',
                    borderRadius: 999,
                    background: '#16A34A',
                    border: '1.5px solid #1B0904',
                    color: '#FFFFFF',
                    fontSize: 12.5,
                    fontWeight: 900,
                  }}
                >
                  完成日常任务与声望积累即可免费升级
                </span>
                <span style={{ fontSize: 15, fontWeight: 900, color: '#FFE878' }} className="tabular">
                  当前：{hv.level > 0 ? `荣誉 VIP ${hv.level}` : '见习训练师'} · 积分 {hv.points}
                  {nextTier ? ` / ${nextTier.requiredPoints}` : '（已满级！）'}
                </span>
                {quota?.status === 'ready' && (
                  <span
                    className="tabular"
                    style={{
                      padding: '1px 8px',
                      borderRadius: 999,
                      background: '#220903',
                      border: '1px solid #D99226',
                      color: '#FFE8A3',
                      fontSize: 11.5,
                      fontWeight: 900,
                    }}
                  >
                    距刷新 {formatCountdown(quota.displayResetInMs)}
                  </span>
                )}
              </div>
              <div
                style={{
                  height: 16,
                  borderRadius: 999,
                  background: '#1C0803',
                  border: '2px solid #1B0904',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${
                      nextTier
                        ? Math.min(100, Math.round((hv.points / nextTier.requiredPoints) * 100))
                        : 100
                    }%`,
                    height: '100%',
                    background: 'linear-gradient(90deg, #F59E0B 0%, #FFE85E 100%)',
                    transition: 'width 240ms ease',
                  }}
                />
              </div>
            </div>

            <button
              type="button"
              className="sn-btn-slant"
              disabled={signedHonorToday || signingHonor || isVipSignQuotaUnready}
              onClick={() => void handleDailyHonorSign()}
              style={{ padding: '10px 18px', fontSize: 14, flexShrink: 0 }}
            >
              <HandPaintedIcon name="star" size={16} />
              <span>
                {signingHonor
                  ? '签到中…'
                  : isVipSignQuotaUnready
                    ? getQuotaBlockingButtonLabel(quota)
                    : signedHonorToday
                      ? '今日已签到'
                      : '每日签到 (+30积分+贝壳包)'}
              </span>
            </button>
          </div>

          {/* Horizontal VIP 1-9 Selector */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(9, 1fr)', gap: 6 }}>
            {HONOR_VIP_TIERS.map((tier) => {
              const unlocked = hv.level >= tier.level;
              const selected = selectedVipLv === tier.level;
              return (
                <button
                  key={tier.level}
                  type="button"
                  onClick={() => {
                    audio.playSfx('click');
                    setSelectedVipLv(tier.level);
                  }}
                  style={{
                    padding: '7px 4px',
                    borderRadius: 8,
                    background: selected
                      ? 'linear-gradient(180deg, #FFE878 0%, #E59010 100%)'
                      : unlocked
                        ? 'linear-gradient(180deg, #4B2A14 0%, #2E1508 100%)'
                        : '#210C05',
                    border: selected
                      ? '2.5px solid #1B0904'
                      : unlocked
                        ? `2px solid ${tier.accentColor}`
                        : '1.5px solid #5E3418',
                    color: selected ? '#2A0E04' : unlocked ? '#FFF8DF' : '#BCA48C',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 2,
                  }}
                >
                  <span style={{ fontSize: 13.5, fontWeight: 900 }}>VIP {tier.level}</span>
                  <span style={{ fontSize: 11.5, fontWeight: 800 }}>
                    {unlocked ? '已解锁' : `${tier.requiredPoints}分`}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Selected Tier Perks Detail Card */}
          <div
            className="parchment-box"
            style={{
              flex: 1,
              padding: '14px 18px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span
                  style={{
                    padding: '3px 12px',
                    borderRadius: 999,
                    background: viewTier.accentColor,
                    border: '2px solid #1B0904',
                    color: '#1B0904',
                    fontSize: 15,
                    fontWeight: 900,
                  }}
                >
                  {viewTier.title}
                </span>
                <span style={{ fontSize: 13.5, fontWeight: 900, color: '#5A2C0E' }} className="tabular">
                  所需荣誉积分：{viewTier.requiredPoints}
                </span>
              </div>
              <span
                style={{
                  padding: '3px 12px',
                  borderRadius: 999,
                  background: hv.level >= viewTier.level ? '#15803D' : '#7C2D12',
                  color: '#FFFFFF',
                  fontSize: 13,
                  fontWeight: 900,
                }}
              >
                {hv.level >= viewTier.level
                  ? '✓ 已永久解锁'
                  : `还差 ${Math.max(0, viewTier.requiredPoints - hv.points)} 积分`}
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
              {[
                { label: '温泉经验倍率', value: `${Math.round(viewTier.hotSpringExpMult * 100)}%` },
                { label: '每周必中捕捉', value: `${viewTier.weeklyGuaranteedCatches} 次` },
                { label: '每日贝壳礼包', value: `${15 + viewTier.level * 5} 贝壳` },
                { label: '猎命每日加次', value: `+${viewTier.extraHuntTries} 次` },
              ].map((stat) => (
                <div
                  key={stat.label}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: 'rgba(255, 252, 238, 0.85)',
                    border: '2px solid #9E631B',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontSize: 12.5, fontWeight: 800, color: '#6E370E' }}>{stat.label}</div>
                  <div className="tabular" style={{ fontSize: 18, fontWeight: 900, color: '#9A2406', marginTop: 2 }}>
                    {stat.value}
                  </div>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <div style={{ fontSize: 13.5, fontWeight: 900, color: '#4E2005' }}>
                本阶专属永久特权：
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {viewTier.perks.map((perk) => (
                  <span
                    key={perk}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '4px 11px',
                      borderRadius: 999,
                      background: '#FFF7D6',
                      border: '1.5px solid #8F5216',
                      fontSize: 13,
                      fontWeight: 900,
                      color: '#2B1203',
                    }}
                  >
                    <HandPaintedIcon name="shield" size={14} color="#B45309" />
                    {perk}
                  </span>
                ))}
                {viewTier.level >= 2 && (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '4px 11px',
                      borderRadius: 999,
                      background: '#DBEAFE',
                      border: '1.5px solid #1D4ED8',
                      fontSize: 13,
                      fontWeight: 900,
                      color: '#1E3A8A',
                    }}
                  >
                    <HandPaintedIcon name="sparkle" size={14} />
                    猎命一键速成已解锁
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </FlashModal>
  );
};

// ==================== 11. MailBoxModal（新消息 · 精灵邮箱） ====================

export interface MailBoxModalProps extends V3ModalBaseProps {
  onPickupToast?: V3PickupToastFn;
  serverMails?: ServerPlayerMail[];
  onReadServerMail?: (mail: ServerPlayerMail) => void | Promise<void>;
  onClaimServerMail?: (mail: ServerPlayerMail) => Promise<boolean> | boolean;
}

function hasServerMailReward(mail: ServerPlayerMail): boolean {
  return mail.rewardPearls > 0 || mail.rewardStamps > 0 || mail.rewardVouchers > 0;
}

function isServerMailUnclaimed(mail: ServerPlayerMail): boolean {
  return !mail.claimedAt && hasServerMailReward(mail);
}

function formatServerMailDate(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) {
    return iso.slice(0, 10);
  }
  const d = new Date(parsed);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}

function isLocalMailSupersededByServer(
  localMail: MailMessage,
  serverRefKeys: ReadonlySet<string>,
): boolean {
  if (serverRefKeys.size === 0) return false;
  if (localMail.id === 'mail_welcome_yuanshen' && serverRefKeys.has('welcome_yuanshen')) {
    return true;
  }
  if (
    localMail.id.startsWith('mail_legend_meicaolu_') &&
    serverRefKeys.has('legend_clear_meicaolu')
  ) {
    return true;
  }
  if (localMail.id.startsWith('mail_weather_3_') && serverRefKeys.has('weather_wins_3')) {
    return true;
  }
  if (localMail.id.startsWith('mail_weather_6_') && serverRefKeys.has('weather_wins_6')) {
    return true;
  }
  if (localMail.id.startsWith('mail_weather_9_') && serverRefKeys.has('weather_wins_9')) {
    return true;
  }
  return false;
}

function getServerMailBadgeLabel(kind: string): string {
  if (kind === 'feedback_thanks') return '反馈谢礼';
  if (kind === 'welcome') return '启程贺信';
  if (kind === 'milestone') return '里程碑贺礼';
  return '官方回信';
}

export const MailBoxModal: React.FC<MailBoxModalProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  onPickupToast,
  serverMails = [],
  onReadServerMail,
  onClaimServerMail,
}) => {
  const hydrated = useMemo(() => ensureV3State(save), [save]);
  const serverRefKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const m of serverMails) {
      if (m.refKey) keys.add(m.refKey);
    }
    return keys;
  }, [serverMails]);
  const localMails = useMemo(
    () => hydrated.v3.mailbox.filter((m) => !isLocalMailSupersededByServer(m, serverRefKeys)),
    [hydrated.v3.mailbox, serverRefKeys],
  );

  const pickDefaultKey = (srv: ServerPlayerMail[], loc: MailMessage[]): string => {
    const urgentSrv = srv.find((m) => !m.readAt || isServerMailUnclaimed(m));
    if (urgentSrv) return `srv:${urgentSrv.id}`;
    if (srv[0]) return `srv:${srv[0].id}`;
    const unreadLoc = loc.find((m) => !m.read);
    if (unreadLoc) return `loc:${unreadLoc.id}`;
    if (loc[0]) return `loc:${loc[0].id}`;
    return '';
  };

  const [selectedKey, setSelectedKey] = useState<string>(() => pickDefaultKey(serverMails, localMails));
  const [claimingServerId, setClaimingServerId] = useState<number | null>(null);
  const [claimingAll, setClaimingAll] = useState(false);
  const manualSelectRef = useRef(false);

  // If official server mails hydrate asynchronously after modal open, focus the newest unread/unclaimed one
  useEffect(() => {
    if (manualSelectRef.current) return;
    const urgentSrv = serverMails.find((m) => !m.readAt || isServerMailUnclaimed(m));
    if (urgentSrv) {
      setSelectedKey(`srv:${urgentSrv.id}`);
      return;
    }
    if (!selectedKey && (serverMails.length > 0 || localMails.length > 0)) {
      setSelectedKey(pickDefaultKey(serverMails, localMails));
    }
  }, [serverMails, localMails, selectedKey]);

  const currentServerMail: ServerPlayerMail | null = useMemo(() => {
    if (selectedKey.startsWith('srv:')) {
      const id = Number(selectedKey.slice(4));
      const found = serverMails.find((m) => m.id === id);
      if (found) return found;
    }
    if (!selectedKey.startsWith('loc:') && serverMails[0]) {
      return serverMails[0];
    }
    return null;
  }, [selectedKey, serverMails]);

  const currentLocalMail: MailMessage | null = useMemo(() => {
    if (currentServerMail) return null;
    if (selectedKey.startsWith('loc:')) {
      const id = selectedKey.slice(4);
      const found = localMails.find((m) => m.id === id);
      if (found) return found;
    }
    return localMails[0] ?? null;
  }, [currentServerMail, selectedKey, localMails]);

  // Automatically mark an official server mail as read when viewed
  useEffect(() => {
    if (!currentServerMail || currentServerMail.readAt) return;
    void onReadServerMail?.(currentServerMail);
  }, [currentServerMail, onReadServerMail]);

  const totalMailCount = serverMails.length + localMails.length;
  const unreadServerCount = serverMails.filter((m) => !m.readAt || isServerMailUnclaimed(m)).length;
  const unreadLocalCount = localMails.filter((m) => !m.read).length;
  const unreadCount = unreadServerCount + unreadLocalCount;

  const unclaimedServerMails = serverMails.filter(isServerMailUnclaimed);
  const unclaimedLocalCount = localMails.filter(
    (m) => !m.rewardClaimed && ((m.rewardPearls ?? 0) > 0 || Boolean(m.itemIcon)),
  ).length;
  const unclaimedCount = unclaimedServerMails.length + unclaimedLocalCount;

  const markLocalRead = (id: string) => {
    const target = localMails.find((m) => m.id === id);
    if (!target || target.read) return;
    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      return {
        ...h,
        v3: {
          ...h.v3,
          mailbox: h.v3.mailbox.map((m) => (m.id === id ? { ...m, read: true } : m)),
        },
      };
    });
  };

  const handleClaimLocalMail = (mail: MailMessage) => {
    if (mail.rewardClaimed) return;
    const pearls = mail.rewardPearls ?? 0;
    const itemId = mail.itemIcon && ITEMS[mail.itemIcon] ? mail.itemIcon : undefined;
    if (pearls <= 0 && !itemId) return;

    onUpdateSave((prev) => {
      const h = ensureV3State(prev);
      const found = h.v3.mailbox.find((m) => m.id === mail.id);
      if (!found || found.rewardClaimed) return prev;
      return {
        ...h,
        pearls: h.pearls + pearls,
        items: itemId ? { ...h.items, [itemId]: (h.items[itemId] ?? 0) + 1 } : h.items,
        v3: {
          ...h.v3,
          mailbox: h.v3.mailbox.map((m) =>
            m.id === mail.id ? { ...m, read: true, rewardClaimed: true } : m,
          ),
        },
      };
    });
    audio.playSfx('pickupSweep');
    const parts: string[] = [];
    if (pearls > 0) parts.push(`${pearls.toLocaleString()} 珍珠`);
    if (itemId) parts.push(`${ITEMS[itemId].name} ×1`);
    onPickupToast?.({
      itemId,
      itemName: itemId ? ITEMS[itemId].name : '邮件珍珠',
      message: `已领取邮件附件：${parts.join(' + ')}！`,
    });
    onToast(`领取附件成功！获得 ${parts.join(' + ')}！`);
  };

  const handleClaimServerMailClick = async (mail: ServerPlayerMail) => {
    if (!onClaimServerMail || claimingServerId !== null || !isServerMailUnclaimed(mail)) return;
    setClaimingServerId(mail.id);
    try {
      await onClaimServerMail(mail);
    } finally {
      setClaimingServerId((cur) => (cur === mail.id ? null : cur));
    }
  };

  const handleClaimAll = async () => {
    if (unclaimedCount === 0 || claimingAll) return;
    setClaimingAll(true);
    try {
      if (unclaimedLocalCount > 0) {
        // Compute claimed pearls & itemized rewards synchronously from current state
        // (never depend on React 18 batched state updater executing before onToast!)
        let claimedPearls = 0;
        const claimedItemMap: Record<string, number> = {};
        for (const m of hydrated.v3.mailbox) {
          if (isLocalMailSupersededByServer(m, serverRefKeys) || m.rewardClaimed) continue;
          const mp = m.rewardPearls ?? 0;
          if (mp > 0) claimedPearls += mp;
          if (m.itemIcon && ITEMS[m.itemIcon]) {
            claimedItemMap[m.itemIcon] = (claimedItemMap[m.itemIcon] ?? 0) + 1;
          }
        }

        onUpdateSave((prev) => {
          const h = ensureV3State(prev);
          const nextItems = { ...h.items };
          let p = 0;
          const nextMails = h.v3.mailbox.map((m) => {
            if (isLocalMailSupersededByServer(m, serverRefKeys)) return m;
            if (m.rewardClaimed) return { ...m, read: true };
            const mp = m.rewardPearls ?? 0;
            const mi = m.itemIcon && ITEMS[m.itemIcon] ? m.itemIcon : undefined;
            if (mp > 0) p += mp;
            if (mi) {
              nextItems[mi] = (nextItems[mi] ?? 0) + 1;
            }
            return { ...m, read: true, rewardClaimed: true };
          });
          return {
            ...h,
            pearls: h.pearls + p,
            items: nextItems,
            v3: { ...h.v3, mailbox: nextMails },
          };
        });
        audio.playSfx('pickupSweep');
        if (unclaimedServerMails.length === 0) {
          const parts: string[] = [];
          if (claimedPearls > 0) parts.push(`+${claimedPearls.toLocaleString()} 珍珠`);
          for (const [itemId, qty] of Object.entries(claimedItemMap)) {
            parts.push(`${ITEMS[itemId]?.name ?? itemId} ×${qty}`);
          }
          onToast(
            parts.length > 0
              ? `一键领取完成！获得 ${parts.join('、')}！`
              : '一键领取完成！所有邮件已阅读！',
          );
        }
      }
      if (onClaimServerMail && unclaimedServerMails.length > 0) {
        for (const srvMail of unclaimedServerMails) {
          await onClaimServerMail(srvMail);
        }
      }
    } finally {
      setClaimingAll(false);
    }
  };

  return (
    <FlashModal
      variant="parchment"
      width={784}
      height={480}
      title="新消息 · 精灵邮箱"
      icon="times"
      onClose={onClose}
      headerLeft={
        <span
          className="tabular"
          style={{
            padding: '2px 10px',
            borderRadius: 999,
            background: '#6B2C0A',
            color: '#FFF6D8',
            fontSize: 13,
            fontWeight: 900,
          }}
        >
          未读 {unreadCount} / 共 {totalMailCount} 封
        </span>
      }
      headerRight={
        unclaimedCount > 0 ? (
          <button
            type="button"
            className="flash-btn-green"
            disabled={claimingAll || claimingServerId !== null}
            onClick={() => void handleClaimAll()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 5,
              padding: '4px 12px',
              fontSize: 12.5,
            }}
          >
            {claimingAll && <InlineSpinner size={14} tone="light" />}
            <span>{claimingAll ? '领取中…' : `一键领附件 (${unclaimedCount})`}</span>
          </button>
        ) : undefined
      }
      bodyStyle={{
        padding: '12px 14px',
        display: 'grid',
        gridTemplateColumns: '286px 1fr',
        gap: 12,
        color: '#2B1406',
        overflow: 'hidden',
      }}
    >
      {/* Left: Letter List (Official Server Mails on Top + Local Adventure Mails Below) */}
      <div
        style={{
          borderRadius: 10,
          padding: 8,
          background: 'rgba(120, 62, 16, 0.14)',
          border: '2px solid #8F5216',
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        {totalMailCount === 0 ? (
          <div style={{ padding: 20, textAlign: 'center', fontSize: 13.5, fontWeight: 800, color: '#6E370E' }}>
            邮箱空空如也，去挑战道馆或传说精灵吧！
          </div>
        ) : (
          <>
            {serverMails.map((mail) => {
              const active = currentServerMail?.id === mail.id;
              const unclaimed = isServerMailUnclaimed(mail);
              const needsAttention = !mail.readAt || unclaimed;
              const isThanks = mail.kind === 'feedback_thanks';
              return (
                <button
                  key={`srv:${mail.id}`}
                  type="button"
                  onClick={() => {
                    audio.playSfx('click');
                    manualSelectRef.current = true;
                    setSelectedKey(`srv:${mail.id}`);
                    if (!mail.readAt) {
                      void onReadServerMail?.(mail);
                    }
                  }}
                  style={{
                    padding: '9px 10px',
                    borderRadius: 8,
                    textAlign: 'left',
                    background: active
                      ? 'linear-gradient(180deg, #FFFDF0 0%, #FFEEC2 100%)'
                      : unclaimed
                        ? 'linear-gradient(180deg, #FFF8E0 0%, #FBE2A8 100%)'
                        : 'rgba(255, 248, 224, 0.72)',
                    border: active
                      ? '2.5px solid #9E1F10'
                      : unclaimed
                        ? '2px solid #C85016'
                        : '1.5px solid #B67B38',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 8,
                    position: 'relative',
                    boxShadow: active ? '0 2px 0 rgba(143, 45, 10, 0.28)' : 'none',
                  }}
                >
                  <HandPaintedIcon
                    name="mailbox"
                    size={18}
                    color={needsAttention ? '#C93B16' : '#8F5216'}
                    style={{ marginTop: 2, flexShrink: 0 }}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 3, flexWrap: 'wrap' }}>
                      <span
                        style={{
                          padding: '1px 6px',
                          borderRadius: 999,
                          background: 'linear-gradient(180deg, #C93A1D 0%, #8E1B0A 100%)',
                          border: '1px solid #1E0B03',
                          color: '#FFF6D4',
                          fontSize: 10.5,
                          fontWeight: 900,
                          lineHeight: 1.25,
                          letterSpacing: '0.03em',
                        }}
                      >
                        {getServerMailBadgeLabel(mail.kind)}
                      </span>
                      {mail.claimedAt && hasServerMailReward(mail) && (
                        <span
                          style={{
                            padding: '1px 5px',
                            borderRadius: 4,
                            background: 'rgba(22, 163, 74, 0.16)',
                            border: '1px solid #15803D',
                            color: '#166534',
                            fontSize: 10.5,
                            fontWeight: 900,
                            lineHeight: 1.2,
                          }}
                        >
                          已领取 ✓
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 13.5, fontWeight: 900, color: '#2B1203', lineHeight: 1.3 }}>
                      {mail.title}
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        fontSize: 11.5,
                        fontWeight: 800,
                        color: '#6E370E',
                        marginTop: 3,
                        gap: 6,
                      }}
                    >
                      <span className="tabular">{formatServerMailDate(mail.createdAt).slice(0, 10)}</span>
                      {unclaimed && (
                        <span style={{ color: '#B82E06', fontWeight: 900 }}>
                          {isThanks ? '含谢礼!' : '含贺礼!'}
                        </span>
                      )}
                    </div>
                  </div>
                  {needsAttention && (
                    <span
                      style={{
                        width: 9,
                        height: 9,
                        borderRadius: '50%',
                        background: '#EF4444',
                        border: '1.5px solid #1B0904',
                        position: 'absolute',
                        top: 6,
                        right: 6,
                      }}
                    />
                  )}
                </button>
              );
            })}

            {localMails.map((mail) => {
              const active = currentLocalMail?.id === mail.id;
              const hasGift =
                !mail.rewardClaimed && ((mail.rewardPearls ?? 0) > 0 || Boolean(mail.itemIcon));
              return (
                <button
                  key={`loc:${mail.id}`}
                  type="button"
                  onClick={() => {
                    audio.playSfx('click');
                    manualSelectRef.current = true;
                    setSelectedKey(`loc:${mail.id}`);
                    markLocalRead(mail.id);
                  }}
                  style={{
                    padding: '9px 10px',
                    borderRadius: 8,
                    textAlign: 'left',
                    background: active ? '#FFF9E2' : 'rgba(255, 248, 224, 0.62)',
                    border: active ? '2.5px solid #8F2D0A' : '1.5px solid #B67B38',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 8,
                    position: 'relative',
                  }}
                >
                  {mail.read ? (
                    <HandPaintedIcon name="mailbox" size={18} color="#8F5216" style={{ marginTop: 2, flexShrink: 0 }} />
                  ) : (
                    <HandPaintedIcon name="mailbox" size={18} color="#C93B16" style={{ marginTop: 2, flexShrink: 0 }} />
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 900, color: '#2B1203', lineHeight: 1.3 }}>
                      {mail.title}
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        fontSize: 12,
                        fontWeight: 800,
                        color: '#6E370E',
                        marginTop: 3,
                      }}
                    >
                      <span>{mail.date}</span>
                      {hasGift && (
                        <span style={{ color: '#B82E06', fontWeight: 900 }}>含附件!</span>
                      )}
                    </div>
                  </div>
                  {!mail.read && (
                    <span
                      style={{
                        width: 9,
                        height: 9,
                        borderRadius: '50%',
                        background: '#EF4444',
                        border: '1.5px solid #1B0904',
                        position: 'absolute',
                        top: 6,
                        right: 6,
                      }}
                    />
                  )}
                </button>
              );
            })}
          </>
        )}
      </div>

      {/* Right: Reading Pane */}
      <div
        style={{
          borderRadius: 10,
          padding: '16px 18px',
          background: '#FFFBF0',
          border: '2.5px solid #7C431C',
          boxShadow: 'inset 0 2px 6px rgba(124, 67, 28, 0.14)',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: 12,
          overflowY: 'auto',
        }}
      >
        {currentServerMail ? (
          <>
            <div>
              <div
                style={{
                  borderBottom: '2px solid rgba(110, 62, 22, 0.28)',
                  paddingBottom: 10,
                  marginBottom: 12,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '2px 9px',
                      borderRadius: 999,
                      background: 'linear-gradient(180deg, #D94022 0%, #8E1B0A 100%)',
                      border: '1.5px solid #1E0B03',
                      boxShadow: 'inset 0 1px 0 rgba(255, 245, 200, 0.5)',
                      color: '#FFF6D4',
                      fontSize: 11.5,
                      fontWeight: 900,
                      letterSpacing: '0.04em',
                    }}
                  >
                    <HandPaintedIcon name="star" size={12} color="#FFE484" />
                    <span>
                      {currentServerMail.kind === 'welcome'
                        ? '启程贺信'
                        : currentServerMail.kind === 'milestone'
                          ? '里程碑贺礼'
                          : '官方回信'}
                    </span>
                  </span>
                  {currentServerMail.kind === 'feedback_thanks' && (
                    <span
                      style={{
                        padding: '2px 8px',
                        borderRadius: 999,
                        background: 'linear-gradient(180deg, #FFF3B0 0%, #F5B82E 100%)',
                        border: '1.5px solid #1E0B03',
                        color: '#3B1404',
                        fontSize: 11.5,
                        fontWeight: 900,
                      }}
                    >
                      反馈谢礼
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 18.5, fontWeight: 900, color: '#3B1404', lineHeight: 1.3 }}>
                  {currentServerMail.title}
                </div>
                <div
                  className="tabular"
                  style={{ fontSize: 12.5, fontWeight: 800, color: '#7C431C', marginTop: 4 }}
                >
                  发件人：{currentServerMail.sender} · {formatServerMailDate(currentServerMail.createdAt)}
                </div>
              </div>
              <div
                style={{
                  fontSize: 14.5,
                  fontWeight: 800,
                  lineHeight: 1.75,
                  color: '#2B1406',
                  whiteSpace: 'pre-wrap',
                }}
              >
                {currentServerMail.body}
              </div>
            </div>

            {hasServerMailReward(currentServerMail) && (
              <div
                style={{
                  padding: '11px 14px',
                  borderRadius: 10,
                  background: 'linear-gradient(180deg, #FCEEC8 0%, #F6D88C 100%)',
                  border: '2px solid #9E5918',
                  boxShadow: 'inset 0 1px 0 rgba(255, 253, 240, 0.85)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {currentServerMail.rewardPearls > 0 && (
                    <span
                      className="tabular"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '3px 9px',
                        borderRadius: 999,
                        background: '#FFFDF5',
                        border: '1.5px solid #9E5918',
                        fontSize: 13.5,
                        fontWeight: 900,
                        color: '#7C2D12',
                      }}
                    >
                      <PearlDot size={15} />
                      <span>{currentServerMail.rewardPearls.toLocaleString()} 珍珠</span>
                    </span>
                  )}
                  {currentServerMail.rewardStamps > 0 && (
                    <span
                      className="tabular"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '3px 9px',
                        borderRadius: 999,
                        background: '#FFFDF5',
                        border: '1.5px solid #9E5918',
                        fontSize: 13.5,
                        fontWeight: 900,
                        color: '#7C2D12',
                      }}
                    >
                      <StampBadge size={15} />
                      <span>{currentServerMail.rewardStamps} 邮票</span>
                    </span>
                  )}
                  {currentServerMail.rewardVouchers > 0 && (
                    <span
                      className="tabular"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '3px 9px',
                        borderRadius: 999,
                        background: '#FFFDF5',
                        border: '1.5px solid #9E5918',
                        fontSize: 13.5,
                        fontWeight: 900,
                        color: '#7C2D12',
                      }}
                    >
                      <HandPaintedIcon name="sparkle" size={15} color="#D97706" />
                      <span>{currentServerMail.rewardVouchers} 重置券</span>
                    </span>
                  )}
                </div>

                {currentServerMail.claimedAt ? (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '6px 14px',
                      borderRadius: 8,
                      background: 'rgba(22, 163, 74, 0.14)',
                      border: '2px solid #15803D',
                      color: '#166534',
                      fontSize: 13.5,
                      fontWeight: 900,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    已领取 ✓
                  </span>
                ) : (
                  <button
                    type="button"
                    className="sn-btn-slant"
                    disabled={claimingServerId === currentServerMail.id || claimingAll}
                    onClick={() => void handleClaimServerMailClick(currentServerMail)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6,
                      padding: '8px 18px',
                      fontSize: 14,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {claimingServerId === currentServerMail.id && (
                      <InlineSpinner size={14} tone="ink" />
                    )}
                    <span>
                      {claimingServerId === currentServerMail.id
                        ? '领取中…'
                        : currentServerMail.kind === 'feedback_thanks'
                          ? '领取谢礼'
                          : '领取贺礼'}
                    </span>
                  </button>
                )}
              </div>
            )}
          </>
        ) : currentLocalMail ? (
          <>
            <div>
              <div
                style={{
                  borderBottom: '2px solid rgba(110, 62, 22, 0.28)',
                  paddingBottom: 9,
                  marginBottom: 12,
                }}
              >
                <div style={{ fontSize: 19, fontWeight: 900, color: '#3B1404' }}>
                  {currentLocalMail.title}
                </div>
                <div style={{ fontSize: 12.5, fontWeight: 800, color: '#7C431C', marginTop: 3 }}>
                  发件时间：{currentLocalMail.date} · 趣丸岛精灵协会信箱
                </div>
              </div>
              <div
                style={{
                  fontSize: 14.5,
                  fontWeight: 800,
                  lineHeight: 1.75,
                  color: '#2B1406',
                  whiteSpace: 'pre-wrap',
                }}
              >
                {currentLocalMail.body}
              </div>
            </div>

            {((currentLocalMail.rewardPearls ?? 0) > 0 || (currentLocalMail.itemIcon && ITEMS[currentLocalMail.itemIcon])) && (
              <div
                style={{
                  padding: '10px 14px',
                  borderRadius: 9,
                  background: '#F9E8BE',
                  border: '2px solid #B67B38',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  {(currentLocalMail.rewardPearls ?? 0) > 0 && (
                    <span
                      className="tabular"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        fontSize: 14,
                        fontWeight: 900,
                        color: '#7C2D12',
                      }}
                    >
                      <PearlDot size={18} />
                      <span>+{currentLocalMail.rewardPearls!.toLocaleString()} 珍珠</span>
                    </span>
                  )}
                  {currentLocalMail.itemIcon && ITEMS[currentLocalMail.itemIcon] && (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        fontSize: 14,
                        fontWeight: 900,
                        color: '#7C2D12',
                      }}
                    >
                      <ItemSpriteIcon
                        itemId={currentLocalMail.itemIcon}
                        size={30}
                        alt={ITEMS[currentLocalMail.itemIcon].name}
                      />
                      <span>{ITEMS[currentLocalMail.itemIcon].name} ×1</span>
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  className={currentLocalMail.rewardClaimed ? 'flash-btn-secondary' : 'sn-btn-slant'}
                  disabled={Boolean(currentLocalMail.rewardClaimed)}
                  onClick={() => handleClaimLocalMail(currentLocalMail)}
                  style={{ padding: '8px 18px', fontSize: 14 }}
                >
                  {currentLocalMail.rewardClaimed ? '✓ 已领取附件' : '领取附件'}
                </button>
              </div>
            )}
          </>
        ) : (
          <div style={{ margin: 'auto', fontSize: 14, fontWeight: 800, color: '#7C431C' }}>
            选择左侧信件查看内容
          </div>
        )}
      </div>
    </FlashModal>
  );
};
