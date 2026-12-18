import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  getSpecies,
  getSpriteAssetPath,
  getSpriteShinyFilter,
  SPECIES,
} from '../data/sprites.ts';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import { DreamPortal } from '../v2/island/DreamPortal.tsx';
import type { MapId } from '../data/types.ts';
import { trackEvent } from '../engine/telemetry.ts';
import type {
  HuntKind,
  MailMessage,
  SaveSlot,
  SpriteInstance,
  WeatherType,
} from '../data/types.ts';
import {
  calcHotSpringSoakExp,
  FEAST_DAILY_CAP,
} from '../data/economyConfig.ts';
import {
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
import { BatchVoucherBar } from '../features/quota/QuotaStatusBar.tsx';
import { getAuthoritativeIslandClock, getPeriodLabel, getPeriodResetHint, QUOTA_ACTIVITY_LABELS } from '../features/quota/quotaMeta.ts';
import {
  FlashModal,
  ItemSpriteIcon,
  PearlDot,
  StampBadge,
} from './FlashChrome.tsx';
import { HandPaintedIcon } from './Icons.tsx';
import { InlineSpinner } from './InlineSpinner.tsx';
import '../styles/trainer-card-ghibli.css';
import '../styles/wave56-2013.css';
import {
  W3ActivityHubView,
  W3ConstellationView,
  W3DailyActivityView,
  W3Disclosure,
  W3HotSpringView,
  W3HuntView,
  W3QuwanTimesView,
} from './W3DailyViews.tsx';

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
}> = ({ quota }) => {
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
    <div className="w3-daily-quota" role="status" data-quota-blocking={quota?.status}>
      {quota?.status === 'loading' && <InlineSpinner size={15} tone="ink" />}
      <span>{getQuotaBlockingMessage(quota)}</span>
      {quota?.status === 'offline' && quota.refresh && (
        <button type="button" className="w3-daily-inline-button" disabled={retrying} onClick={() => void handleRetry()}>
          {retrying ? '重试中…' : '重试'}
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
  showRemaining?: boolean;
}> = ({ quota, activityKey, onToast, showDoubleGrowth, showRemaining = true }) => {
  if (isQuotaSyncBlocking(quota)) return <CompactQuotaBlockingPill quota={quota} />;
  const state = quota?.status === 'ready' ? quota.state : null;
  const activity = state?.activities[activityKey];
  if (!activity || !state) return (
    <div className="w3-daily-quota">
      {state ? '暂时无法读取活动次数' : '登录后同步活动次数'}
      {state && quota?.refresh && <button type="button" className="w3-daily-inline-button" onClick={() => void quota.refresh?.()}>重试</button>}
    </div>
  );
  const unlimited = activity.mode === 'unlimited' || activity.remaining === null;
  if (!showRemaining && unlimited && !(showDoubleGrowth && state.doubleGrowthActive)) return null;
  const canRefill = activity.allowVoucher && !unlimited;
  const reset = getPeriodResetHint(activity.mode);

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

  return (
    <div className="w3-daily-quota">
      {showRemaining && (
        <strong>
          {QUOTA_ACTIVITY_LABELS[activityKey]} · {unlimited ? '不限次数' :
            `${getPeriodLabel(activity.mode)}剩余 ${activity.remaining} / ${activity.limit} 次`}
        </strong>
      )}
      {!unlimited && <span>{reset}</span>}
      {showDoubleGrowth && state.doubleGrowthActive && <strong>双倍成长中</strong>}
      {canRefill && (
        <W3Disclosure refill label={`使用重置券 · 持有 ${state.voucherBalance} 张`}>
          <BatchVoucherBar
            activity={activity}
            voucherBalance={state.voucherBalance}
            onUseBatch={handleUseBatch}
            onQuotaHit={quota?.onQuotaHit}
            onMessage={onToast}
            busy={quota?.busyActivity === activityKey}
            style={{ padding: '5px 10px', gap: '5px 10px' }}
          />
        </W3Disclosure>
      )}
    </div>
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
    <W3HotSpringView
      monthlyRemaining={hs.monthlyRemaining}
      pearls={hydrated.pearls}
      expectedExp={expectedExp}
      totalSoaks={hs.totalSoaks}
      redEggCount={redEggCount}
      whiteEggCount={whiteEggCount}
      speedMode={hs.speedMode}
      entering={entering}
      quota={<ModalQuotaPanel quota={quota} activityKey="hotspring" onToast={onToast} showDoubleGrowth />}
      blockedLabel={isQuotaUnready ? getQuotaBlockingButtonLabel(quota) : blockedByMonthly ? '本月次数已用完' : isQuotaExhausted ? '今日次数已用完' : undefined}
      onEnter={() => void handleEnterSpring()}
      onSpeed={setSpeedMode}
      onExchange={handleExchangeEgg}
      onClose={onClose}
    />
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
              : `获得「${r.rewardLabel}」，已放入暂存箱（${nextBoxLen}/16）！${dgTag}`,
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
          : `获得「${lastLootLabel}」，已放入暂存箱（${finalState.tempBox.length}/16）！`,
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
    <W3HuntView
      activeKind={activeKind}
      onKindChange={switchKind}
      ticker={ticker}
      tierIcon={navMeta.tierCards[mod.tier - 1]?.icon ?? 'donut_small'}
      blockedLabel={isQuotaUnready ? getQuotaBlockingButtonLabel(quota) : isExhausted ? '今日次数已用完'
        : mod.tempBox.length >= HUNT_TEMP_BOX_CAP ? '请先拾取战利品' : hydrated.pearls < cost ? '珍珠不足' : undefined}
      quota={<ModalQuotaPanel quota={quota} activityKey="hunt_feast" onToast={onToast} showDoubleGrowth={activeKind === 'feast' || activeKind === 'train'} />}
      title={cfg.title}
      tierName={navMeta.tierCards[mod.tier - 1]?.name ?? cfg.title}
      tierHint={cfg.tiers[mod.tier - 1]?.hint ?? navMeta.defaultTicker}
      cost={cost}
      round={mod.round}
      tempBoxCount={mod.tempBox.length}
      tempBoxCap={HUNT_TEMP_BOX_CAP}
      rolling={rolling}
      canQuickBurst={canQuickBurst}
      pearls={hydrated.pearls}
      onRoll={() => void handleRoll(1)}
      onQuick={() => void handleRoll(5)}
      onPickup={() => void handlePickupAll()}
      onOpenEv={onOpenEvAllocator}
      onClose={onClose}
    />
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
    <W3ConstellationView
      sign={sign}
      signs={ZODIAC_SIGNS}
      lit={litSet}
      nextStar={nextStar}
      cost={hasFreeStar ? 0 : EXTRA_STAR_COST_PEARLS}
      blockedLabel={isQuotaUnready ? getQuotaBlockingButtonLabel(quota) : undefined}
      isLocked={isLockedFuture}
      isCompleted={isCompletedPast}
      allLit={allCurLit}
      hasNext={hasNextZodiac}
      lighting={lighting}
      quota={<ModalQuotaPanel quota={quota} activityKey="constellation" onToast={onToast} />}
      pearls={hydrated.pearls}
      onSign={setViewIndex}
      onLight={() => void handleLightStar()}
      onAdvance={() => void handleAdvanceSign()}
      onClose={onClose}
    />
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
    <W3QuwanTimesView
      page={page}
      issue={issue}
      currentIssueNo={currentIssueNo}
      issues={QUWAN_TIMES_ISSUES}
      onIssue={(no) => {
        manualIssueSelectRef.current = no !== currentIssueNo;
        setViewingIssueNo(no);
        setPage(1);
      }}
      blocked={isStarQuotaUnready}
      speciesSrc={getSpriteAssetPath(starSpecies.id)}
      teased={teasedThisWeek}
      claimed={starClaimedThisWeek}
      catching={catchingStar}
      quota={<CompactQuotaBlockingPill quota={quota} />}
      onPage={(next) => handleFlip(next)}
      onTease={handleTeaseP1}
      onCatch={() => void handleCatchP2()}
      onClose={onClose}
    />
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

  const nextFlipIndex = Array.from({ length: 12 }, (_, index) => index).find((index) => !flip.flipped.includes(index)) ?? 0;
  const quotaKey = tab === 'king_road' ? 'king_road_300k' : tab === 'flip' ? 'flip_card'
    : tab === 'dream' && (!portal || classicDream) ? 'dream_space' : null;
  const dreamAction =
    dreamResult === 'weakened'
      ? { label: dreamBusy ? '捕捉中…' : '直接免费捕捉', onClick: () => void handleDreamQuickCatch(), disabled: dreamBusy || isDreamQuotaUnready }
      : dreamRunning
        ? { label: '锁定星光！', onClick: handleStopDreamNeedle, disabled: false }
        : { label: dreamBusy ? '开启共鸣中…' : isDreamQuotaUnready ? getQuotaBlockingButtonLabel(quota) : isDreamExhausted ? '今日次数已用完' : '开始星光共鸣', onClick: () => void handleStartDreamNeedle(), disabled: dreamBusy || isDreamQuotaUnready || isDreamExhausted };

  return (
    <W3ActivityHubView
      tab={tab}
      onTabChange={(next) => {
        audio.playSfx('click');
        setDreamRunning(false);
        if (!dreamBusy && dreamResult !== 'weakened') setClassicDream(false);
        setTab(next);
      }}
      quota={quotaKey && quota?.status === 'ready'
        ? <ModalQuotaPanel key={quotaKey} quota={quota} activityKey={quotaKey} onToast={onToast} showDoubleGrowth showRemaining={false} />
        : <CompactQuotaBlockingPill quota={quota} />}
      onClose={onClose}
      meicaolu={{
        hero: <SpriteArt speciesId="meicaolu" size={168} />,
        caption: weakenBoss ? '美草鹿 · Lv.48' : '美草鹿 · Lv.60',
        progress: Math.min(20, pity.attempts),
        action: pity.attempts >= 20 && !pity.claimed ? { label: '蓄力领取美草鹿', onClick: handleClaimMeicaoluPity } : {
          label: weakenBoss ? '挑战（已削弱）' : '挑战美草鹿',
          onClick: handleChallengeMeicaolu,
          disabled: weakenBoss && hydrated.stamps < MEICAOLU_WEAKEN_STAMPS,
        },
        details: (
          <>
            <p>每次挑战累计 1 次幸运蓄力，20 次必领美草鹿。</p>
            <label className="w3-daily-check">
              <input type="checkbox" checked={weakenBoss} onChange={(e) => setWeakenBoss(e.target.checked)} />
              <span>消耗 100 邮票，将挑战等级降至 Lv.48（持有 {hydrated.stamps} 张）</span>
            </label>
            {pity.attempts >= 20 && !pity.claimed && (
              <button type="button" className="w3-daily-inline-button" onClick={handleChallengeMeicaolu}
                disabled={weakenBoss && hydrated.stamps < MEICAOLU_WEAKEN_STAMPS}>继续挑战</button>
            )}
            <p>推荐伙伴 · {MEICAOLU_COUNTERS.map((id) => getSpecies(id).name).join('、')}</p>
          </>
        ),
      }}
      dragon={{
        hero: <SpriteArt speciesId="xiannvlong" size={168} />,
        caption: '仙女龙',
        extra: (
          <div className="w3-dragon-orbs">
            {([1, 2, 3, 4, 5, 6, 7] as const).map((stars) => (
              <DragonOrbSvg key={stars} stars={stars} lit={stars <= dragonOrbs} size={38} />
            ))}
          </div>
        ),
        progress: Math.min(7, dragonOrbs),
        action: dragonOrbs >= 7
          ? { label: dragonBusy ? '召唤中…' : '召唤仙女龙', onClick: () => void handleSummonFairyDragon(), disabled: dragonBusy }
          : { label: dragonBusy ? '寻珠中…' : `珍珠寻珠（${DRAGON_ORB_COST.toLocaleString()}）`, onClick: () => void handleRollDragonOrb(), disabled: dragonBusy || hydrated.pearls < DRAGON_ORB_COST },
        details: (
          <>
            <p>每连续 2 次未中，第 3 次寻珠必得缺失龙珠。</p>
            <p>持有 {hydrated.pearls.toLocaleString()} 珍珠</p>
          </>
        ),
      }}
      weather={{
        hero: <SpriteArt speciesId={activeWeatherSpeciesId} size={168} />,
        caption: `${activeWeatherSpecies.name} · ${weatherMeta.name}`,
        progress: Math.min(9, wh.wins),
        extra: (
          <div className="w3-weather-milestones">
            {([3, 6, 9] as const).map((m) => {
              const claimed = wh.claimedMilestones.includes(m);
              const ready = wh.wins >= m && !claimed;
              return (
                <button key={m} type="button" className="w3-daily-inline-button"
                  disabled={!ready} onClick={() => handleClaimWeatherMilestone(m)}>
                  {m} 胜 · {claimed ? '已领' : ready ? '领取' : '未达'}
                </button>
              );
            })}
          </div>
        ),
        action: { label: `挑战 ${activeWeatherSpecies.name}`, onClick: () => { audio.playSfx('shutterWipe'); onStartWeatherBattle?.({ speciesId: activeWeatherSpeciesId, level: Math.max(20, (hydrated.party[0]?.level ?? 25) - 2), weather: wh.currentWeather }); }, disabled: false },
        details: <p>赢得 3 / 6 胜领取中甜甜圈 ×5，赢得 9 胜领取当期绝版精灵。</p>,
      }}
      flip={{
        hero: hydrated.party[0] ? <SpriteArt speciesId={hydrated.party[0].speciesId} size={168} /> :
          <ItemSpriteIcon itemId="donut_mid" size={120} alt="经验甜甜圈" />,
        caption: hydrated.party[0] ? `首宠 · ${getSpecies(hydrated.party[0].speciesId).name}` : '经验翻翻乐',
        progress: isFlipQuotaUnready ? null : effectiveFlipLeft,
        max: effectiveFlipCap,
        action: {
          label: flipBusy ? '翻开中…' : isFlipQuotaUnready ? getQuotaBlockingButtonLabel(quota)
            : isFlipExhausted ? '今日次数已用完' : flip.flipped.length >= 12 ? '换一板星光球' : '翻开下一颗星光球',
          onClick: () => void (flip.flipped.length >= 12 ? handleResetFlipBoard() : handleFlipOrb(nextFlipIndex)),
          disabled: flipBusy || isFlipQuotaUnready || isFlipExhausted,
        },
        details: (
          <>
            <p>{doubleGrowthActive ? '双倍成长祝福生效中，每球奖励翻倍。' : '单球奖励 1,500 ~ 8,000 经验。'}</p>
            <div className="w3-flip-grid">
              {Array.from({ length: 12 }, (_, index) => {
                const open = flip.flipped.includes(index);
                return (
                  <button key={index} type="button" className="w3-flip-orb"
                    disabled={open || flipBusy || isFlipQuotaUnready || isFlipExhausted}
                    onClick={() => void handleFlipOrb(index)}>
                    {open ? `+${(flip.revealedValues[index] ?? 0).toLocaleString()}` : '翻开'}
                  </button>
                );
              })}
            </div>
          </>
        ),
      }}
      dream={{
        hero: <SpriteArt speciesId={dreamSpecies.id} size={168} />,
        caption: dreamSpecies.name,
        extra: (
          <div className="w3-dream-meter" aria-label="星光共鸣判定区">
            <span style={{ left: `${needlePos}%` }} />
          </div>
        ),
        progress: isDreamQuotaUnready ? null : effectiveDreamLeft,
        max: effectiveDreamCap,
        action: dreamAction,
        details: (
          <>
            <p>指针停在绿色区会削弱精灵，命中正中金色心区可直接免费收服。</p>
            <button type="button" className="w3-daily-inline-button" disabled={dreamRunning || dreamBusy || dreamResult === 'weakened'} onClick={() => { const next = DREAM_SPACE_POOL[(DREAM_SPACE_POOL.indexOf(dreamSpecies.id as (typeof DREAM_SPACE_POOL)[number]) + 1) % DREAM_SPACE_POOL.length]; onUpdateSave((prev) => ({ ...prev, v3: { ...ensureV3State(prev).v3, dreamSpace: { ...ensureV3State(prev).v3.dreamSpace, featuredSpeciesId: next } } })); setDreamResult('none'); }}>换一只精灵</button>
            {dreamResult === 'weakened' && onStartDreamBattle && <button type="button" className="w3-daily-inline-button" disabled={dreamBusy || isDreamQuotaUnready} onClick={() => void handleEnterDreamBattle()}>进入虚弱对战</button>}
          </>
        ),
        portal: portal && !classicDream ? <DreamPortal save={save} {...portal} onClassic={() => setClassicDream(true)} /> : undefined,
      }}
      kingRoad={{
        hero: <img src={assetUrl('./assets/v2/overworld/mini_rank.png')} width={112} height={112} alt="精灵王奖杯"
          onError={(e) => applyLocalAssetFallback(e.currentTarget)} />,
        caption: `第 ${curKingStage + 1} 轮 · ${['12 强赛', '6 强赛', '半决赛', '总决赛'][curKingStage]}`,
        progress: isKingQuotaUnready ? null : kingLeft,
        max: Math.max(kingRoadAct?.limit ?? 3, kingLeft),
        action: { label: kingRoadBusy ? '匹配强敌中…' : isKingQuotaUnready ? getQuotaBlockingButtonLabel(quota) : isKingExhausted ? '本周次数已用完' : '开启本周精灵王历练', onClick: () => void handleStartKingRoad(), disabled: kingRoadBusy || isKingQuotaUnready || isKingExhausted },
        details: (
          <>
            <p>四轮淘汰赛，登顶总决赛赢取 300,000 珍珠与王者金冠披风。</p>
            <p>当前阶段：{['12 强赛', '6 强赛', '半决赛', '总决赛'][curKingStage]}。</p>
          </>
        ),
      }}
    />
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
    <W3DailyActivityView
      tab={tab}
      onTabChange={(next) => {
        audio.playSfx('click');
        setTab(next);
      }}
      quota={<CompactQuotaBlockingPill quota={quota} />}
      score={act.score}
      onCopyId={handleCopyQuwanId}
      copiedId={copiedId}
      signBlocked={isVipSignQuotaUnready}
      chestBlocked={isChestQuotaExhausted ? '今日次数已用完' : isChestQuotaUnready ? getQuotaBlockingButtonLabel(quota) : undefined}
      chests={DAILY_ACTIVITY_CHESTS.map((chest) => ({
        threshold: chest.threshold,
        label: `${chest.pearls.toLocaleString()} 珍珠 · ${chest.stamps} 邮票`,
        ready: act.score >= chest.threshold && !act.claimedChests.includes(chest.threshold) && !isChestQuotaUnready && !isChestQuotaExhausted,
        claimed: act.claimedChests.includes(chest.threshold),
        claiming: claimingChestThreshold === chest.threshold,
      }))}
      tasks={DAILY_ACTIVITY_TASKS.map((task) => ({
        id: task.id,
        title: task.title,
        description: task.description,
        points: task.points,
        done: act.completedIds.includes(task.id),
        signIn: task.id === 'act_signin',
      }))}
      signedToday={signedHonorToday}
      signing={signingHonor}
      onSign={() => void handleDailyHonorSign()}
      onClaimChest={(threshold) => void handleClaimChest(threshold)}
      onTask={(taskId) => {
        audio.playSfx('click');
        if (onNavigateTask) onNavigateTask(taskId);
        else {
          const task = DAILY_ACTIVITY_TASKS.find((entry) => entry.id === taskId);
          onToast(`前往提示：${task?.description ?? '完成对应活动即可获得活跃度。'}`);
        }
      }}
      onClose={onClose}
      vip={{
        level: hv.level,
        points: hv.points,
        nextPoints: nextTier?.requiredPoints,
        selected: selectedVipLv,
        tiers: HONOR_VIP_TIERS.map((tier) => ({
          level: tier.level,
          title: tier.title,
          requiredPoints: tier.requiredPoints,
          perks: tier.perks,
        })),
        onSelect: setSelectedVipLv,
      }}
    />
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
