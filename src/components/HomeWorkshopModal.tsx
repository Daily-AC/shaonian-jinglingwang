import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ADVANCED_NATURES_T3,
  ALL_GYMS,
  BASIC_NATURES_12,
  BREEDING_RECIPES,
  CHARMS,
  CHARMS_BY_ID,
  COSTUMES_BY_ID,
  getNature,
  GYMS_24_ARCHIVE,
} from '../data/world.ts';
import {
  getSpecies,
  getSpriteAssetPath,
  getSpriteShinyFilter,
} from '../data/sprites.ts';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import { TYPE_META } from '../data/typeChart.ts';
import type {
  BreedingRecipe,
  EggInstance,
  ElementType,
  SaveSlot,
  SpriteInstance,
  StatKey,
} from '../data/types.ts';
import {
  applyEv,
  calcCrownGrade,
  calcStats,
  createSpriteInstance,
  getDisplaySpeciesId,
  getTotalEvs,
  healParty,
  isMaxIvs,
  makeUid,
  MAX_EV_SINGLE,
  MAX_EV_TOTAL,
  MAX_IV,
  MAX_PARTY_SIZE,
  useQualityCapsule,
} from '../engine/core.ts';
import { audio } from '../engine/audio.ts';
import {
  FlashModal,
  GhibliEmptySlot,
  GoldStatRow,
  PearlDot,
  QualityCrowns,
  StampBadge,
  UiIcon,
} from './FlashChrome.tsx';
import { HandPaintedIcon } from './Icons.tsx';
import { InlineSpinner } from './InlineSpinner.tsx';
import type { QuotaActivityKey, QuotaBatchCount } from '../../shared/protocol.ts';
import {
  actionPetIvWash,
  actionPetNatureRoll,
  actionPetNatureUpgrade,
  claimServerTimer,
  fetchServerTimers,
  isApiError,
  speedupServerTimer,
  startServerTimer,
  type AuthoritativeActionBridge,
} from '../engine/api.ts';
import { BatchVoucherBar, QuotaStatusBar } from '../features/quota';
import {
  computeApproxIslandClock,
  formatCountdown,
  formatIslandDate,
  getAuthoritativeIslandClock,
} from '../features/quota/quotaMeta.ts';
import type { QuotaController } from './V3DailyModals.tsx';
import '../styles/wave56-2013.css';

export type HomeWorkshopTab =
  | 'wheel'
  | 'iv'
  | 'nature'
  | 'charm'
  | 'breed'
  | 'daily'
  | 'badges';

export interface HomePanelProps {
  save: SaveSlot;
  onUpdateSave: (updater: (prev: SaveSlot) => SaveSlot) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
  initialSpriteUid?: string;
  onSwitchWorkshop?: (target: HomeWorkshopTab) => void;
  onOpenCharmHunt?: () => void;
  quota?: QuotaController;
  isAuthenticated?: boolean;
  authoritativeAction?: AuthoritativeActionBridge;
}

export interface HomeWorkshopModalProps extends HomePanelProps {
  initialTab?: HomeWorkshopTab;
}

const STAT_META: ReadonlyArray<{
  key: StatKey;
  label: string;
  short: string;
  color: string;
  dark: string;
}> = [
  { key: 'hp', label: '体力', short: '体', color: '#4ADE80', dark: '#15803D' },
  { key: 'atk', label: '攻击', short: '攻', color: '#FB923C', dark: '#C2410C' },
  { key: 'def', label: '防御', short: '防', color: '#FACC15', dark: '#A16207' },
  { key: 'spatk', label: '特攻', short: '特攻', color: '#C084FC', dark: '#7E22CE' },
  { key: 'spdef', label: '特防', short: '特防', color: '#38BDF8', dark: '#0369A1' },
  { key: 'spd', label: '速度', short: '速', color: '#FB7185', dark: '#BE123C' },
];

const STAT_LABEL_MAP: Record<StatKey, string> = {
  hp: '体力',
  atk: '攻击',
  def: '防御',
  spatk: '特攻',
  spdef: '特防',
  spd: '速度',
};

const WHEEL_COST_PEARLS = 1200;
const DAILY_FREE_WHEEL = 2;
const GUEST_WHEEL_DAILY_LIMIT = 15;
const IV_NUDGE_COST = 800;
const NATURE_ROLL_COST = 400;
const NATURE_T2_COST = 4500;
const BREED_FEE_PEARLS = 3000;
const MAX_INCUBATOR_SLOTS = 3;
const EGG_HATCH_SECONDS = 12;

function isWorkshopQuotaBlocking(quota?: QuotaController): boolean {
  return Boolean(
    quota &&
      (quota.status === 'loading' || quota.status === 'offline' || quota.status === 'idle'),
  );
}

function getWorkshopQuotaBlockingMsg(quota?: QuotaController): string {
  if (quota?.status === 'loading' || quota?.status === 'idle') {
    return '正在读取趣丸岛今日次数，请稍候…';
  }
  return '当前网络有点波动，点右边按钮再试一次吧～';
}

function getWorkshopQuotaBlockingBtnLabel(quota?: QuotaController): string {
  return quota?.status === 'loading' || quota?.status === 'idle' ? '读取次数中…' : '请先点重试';
}

function readWorkshopMonotonicMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

const WorkshopQuotaStrip: React.FC<{
  quota?: QuotaController;
  activityKey: QuotaActivityKey;
  onToast: (msg: string) => void;
  onVoucherSuccess?: (remaining: number | null) => void;
  showVoucherOnlyWhenExhausted?: boolean;
}> = ({
  quota,
  activityKey,
  onToast,
  onVoucherSuccess,
  showVoucherOnlyWhenExhausted = true,
}) => {
  const [retrying, setRetrying] = useState(false);

  if (!quota || quota.status === 'guest') return null;

  const isBlocking = isWorkshopQuotaBlocking(quota);
  const activity = quota.status === 'ready' ? (quota.state?.activities[activityKey] ?? null) : null;
  const isUnready = isBlocking || !activity;
  const isLoading = quota.status === 'loading' || quota.status === 'idle';
  const isUnlimited = Boolean(
    activity && (activity.mode === 'unlimited' || activity.remaining === null),
  );
  const remaining = activity
    ? isUnlimited
      ? Number.POSITIVE_INFINITY
      : Math.max(0, activity.remaining ?? 0)
    : 0;
  const isExhausted = Boolean(activity && !isUnlimited && remaining <= 0);
  const showVoucherBar = Boolean(
    !isUnready &&
      activity &&
      activity.allowVoucher &&
      (!showVoucherOnlyWhenExhausted || isExhausted),
  );
  const voucherBalance = quota.state?.voucherBalance ?? 0;
  const busy = quota.busyActivity === activityKey;

  const handleRetry = async () => {
    if (!quota.refresh || retrying) return;
    audio.playSfx('click');
    setRetrying(true);
    try {
      await quota.refresh();
    } finally {
      setRetrying(false);
    }
  };

  const handleUseBatch = async (key: QuotaActivityKey, count: QuotaBatchCount) => {
    const res = await quota.useVoucherBatch(key, count);
    if (res) {
      onVoucherSuccess?.(res.activity.remaining);
      audio.playSfx('pickupSweep');
      onToast(
        `已消耗 ${res.vouchersSpent} 张重置券，成功补充 +${res.grantedPlays} 次！（剩余重置券 ${res.voucherBalance} 张）`,
      );
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flexShrink: 0 }}>
      {isUnready ? (
        <div
          role="status"
          data-quota-blocking={quota.status}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            padding: '5px 10px',
            borderRadius: 9,
            background: isLoading
              ? 'linear-gradient(180deg, #FFF7DC 0%, #F4DF9F 100%)'
              : 'linear-gradient(180deg, #FFE8D4 0%, #F8C49E 100%)',
            border: '2px solid #1E0B03',
            boxShadow: 'inset 0 1.5px 0 rgba(255, 255, 244, 0.85), 0 2px 0 #1E0B03',
            color: '#2B1203',
            fontSize: 12.5,
            fontWeight: 900,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            {isLoading ? (
              <InlineSpinner size={13} tone="ink" />
            ) : (
              <HandPaintedIcon name="warningSign" size={16} />
            )}
            <span>{getWorkshopQuotaBlockingMsg(quota)}</span>
          </span>
          {!isLoading && typeof quota.refresh === 'function' && (
            <button
              type="button"
              className="flash-btn-secondary"
              disabled={retrying}
              onClick={() => void handleRetry()}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                padding: '2px 10px',
                fontSize: 12,
                minHeight: 24,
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
          resetInMs={quota.displayResetInMs}
          style={{ padding: '4px 10px', gap: 4 }}
        />
      )}
      {showVoucherBar && activity && (
        <BatchVoucherBar
          activity={activity}
          voucherBalance={voucherBalance}
          onUseBatch={handleUseBatch}
          onQuotaHit={quota.onQuotaHit}
          onMessage={onToast}
          busy={busy}
          style={{ padding: '4px 10px', gap: '4px 8px' }}
        />
      )}
    </div>
  );
};

interface SigninDayDef {
  day: number;
  title: string;
  sub: string;
  pearls?: number;
  stamps?: number;
  items?: Array<{ itemId: string; count: number }>;
  highlight?: boolean;
  accent: string;
}

const SIGNIN_7_DAYS: readonly SigninDayDef[] = [
  {
    day: 1,
    title: '新人见面礼',
    sub: '8,000 珍珠 + 高级球 ×3',
    pearls: 8000,
    items: [{ itemId: 'ball_great', count: 3 }],
    accent: '#38BDF8',
  },
  {
    day: 2,
    title: '甜甜圈补给',
    sub: '中甜甜圈 ×4 + 邮票 ×3',
    stamps: 3,
    items: [{ itemId: 'donut_mid', count: 4 }],
    accent: '#F472B6',
  },
  {
    day: 3,
    title: '努力特训日',
    sub: '10,000 珍珠 + 努力果 ×3',
    pearls: 10000,
    items: [{ itemId: 'ev_fruit', count: 3 }],
    accent: '#84CC16',
  },
  {
    day: 4,
    title: '性格培育礼',
    sub: '性格药剂 ×1 + 超级球 ×3',
    items: [
      { itemId: 'nature_tonic', count: 1 },
      { itemId: 'ball_ultra', count: 3 },
    ],
    accent: '#A78BFA',
  },
  {
    day: 5,
    title: '五冠冲刺礼',
    sub: '品质胶囊 ×1 + 大甜甜圈 ×2',
    items: [
      { itemId: 'quality_capsule', count: 1 },
      { itemId: 'donut_large', count: 2 },
    ],
    accent: '#F59E0B',
  },
  {
    day: 6,
    title: '传说捕获礼',
    sub: '大师精灵球 ×1 + 邮票 ×5',
    stamps: 5,
    items: [{ itemId: 'ball_master', count: 1 }],
    accent: '#C084FC',
  },
  {
    day: 7,
    title: '超进化盛典',
    sub: '超进化晶核 ×1 + 品质胶囊 ×1 + 25,000 珍珠',
    pearls: 25000,
    items: [
      { itemId: 'mega_core', count: 1 },
      { itemId: 'quality_capsule', count: 1 },
    ],
    highlight: true,
    accent: '#FFD24C',
  },
];

// ==================== Shared Inline Micro-Components ====================

const TypePill: React.FC<{ type: ElementType }> = ({ type }) => {
  const meta = TYPE_META[type];
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1px 7px',
        borderRadius: 5,
        background: `linear-gradient(180deg, ${meta.highlight} 0%, ${meta.bg} 55%, ${meta.border} 100%)`,
        border: '1.5px solid #1B0904',
        fontSize: 12,
        fontWeight: 900,
        color: meta.text,
        textShadow: '0 1px 0 #1B0904',
        lineHeight: 1.25,
      }}
    >
      {meta.short}
    </span>
  );
};

const CapsuleIcon: React.FC<{ size?: number }> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" style={{ flexShrink: 0 }}>
    <rect
      x="2.5"
      y="5.5"
      width="15"
      height="9"
      rx="4.5"
      transform="rotate(-28 10 10)"
      fill="#FFF5CC"
      stroke="#1B0904"
      strokeWidth="2"
    />
    <path
      d="M 4.4 13.4 A 4.5 4.5 0 0 1 6.8 6.4 L 10.6 4.4 L 14.8 12.2 L 11 14.2 Z"
      fill="#F59E0B"
      stroke="#1B0904"
      strokeWidth="1.5"
      opacity="0.92"
    />
    <circle cx="8" cy="8.5" r="1.4" fill="#FFFFFF" />
  </svg>
);

const PotionIcon: React.FC<{ size?: number }> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" style={{ flexShrink: 0 }}>
    <rect x="7.5" y="2.5" width="5" height="3.2" rx="1" fill="#FDE68A" stroke="#1B0904" strokeWidth="1.6" />
    <path
      d="M7.5 5.5 L12.5 5.5 L16 12.5 A4.8 4.8 0 0 1 11.6 17.5 L8.4 17.5 A4.8 4.8 0 0 1 4 12.5 Z"
      fill="#A855F7"
      stroke="#1B0904"
      strokeWidth="1.8"
      strokeLinejoin="round"
    />
    <circle cx="8.2" cy="12" r="1.5" fill="#F5D0FE" />
  </svg>
);

const GoldStarIcon: React.FC<{ size?: number }> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" style={{ flexShrink: 0 }}>
    <polygon
      points="10,1.6 12.6,7.1 18.6,7.9 14.2,12.1 15.3,18.1 10,15.2 4.7,18.1 5.8,12.1 1.4,7.9 7.4,7.1"
      fill="#FFE24D"
      stroke="#1B0904"
      strokeWidth="1.7"
      strokeLinejoin="round"
    />
  </svg>
);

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
        filter: [filter, 'drop-shadow(0 4px 5px rgba(18, 6, 2, 0.55))']
          .filter(Boolean)
          .join(' '),
        flexShrink: 0,
        ...style,
      }}
    />
  );
};

const PartyPickerRail: React.FC<{
  party: readonly SpriteInstance[];
  selectedUid: string;
  onSelect: (uid: string) => void;
  renderSub?: (sp: SpriteInstance) => React.ReactNode;
}> = ({ party, selectedUid, onSelect, renderSub }) => (
  <div
    className="flash-inset"
    style={{
      width: 178,
      flexShrink: 0,
      padding: 8,
      display: 'flex',
      flexDirection: 'column',
      gap: 6,
      overflowY: 'auto',
    }}
  >
    <div
      style={{
        fontSize: 12,
        fontWeight: 900,
        color: '#FFE4A3',
        padding: '0 4px 2px',
        letterSpacing: '0.03em',
      }}
    >
      选择随身精灵 ({party.length}/6)
    </div>
    {party.map((sp) => {
      const def = getSpecies(sp.speciesId);
      const dispId = getDisplaySpeciesId(sp);
      const active = sp.uid === selectedUid;
      return (
        <button
          key={sp.uid}
          type="button"
          onClick={() => {
            audio.playSfx('click');
            onSelect(sp.uid);
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 8px',
            borderRadius: 7,
            textAlign: 'left',
            background: active
              ? 'linear-gradient(180deg, #FFE48A 0%, #E79B22 100%)'
              : 'linear-gradient(180deg, #431B10 0%, #2D1008 100%)',
            border: active ? '2.5px solid #1B0904' : '2px solid #754018',
            boxShadow: active
              ? 'inset 0 2px 0 rgba(255,253,230,0.8), 0 2px 0 #1B0904'
              : '0 2px 0 #1B0904',
            color: active ? '#2B1002' : '#FFF6E4',
            transition: 'transform 70ms ease, border-color 70ms ease',
          }}
        >
          <div
            style={{
              width: 42,
              height: 42,
              borderRadius: 6,
              background: active ? 'rgba(255,255,255,0.55)' : '#1E0A05',
              border: '1.5px solid #1B0904',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <SpriteArt speciesId={dispId} isShiny={sp.isShiny} size={38} />
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div
              style={{
                fontSize: 13,
                fontWeight: 900,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {sp.nickname || def.name}
            </div>
            <div
              style={{
                fontSize: 12,
                fontWeight: 800,
                color: active ? '#5A2604' : '#E3C698',
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                marginTop: 1,
              }}
            >
              <span className="tabular">Lv.{sp.level}</span>
              {sp.isShiny && (
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 900,
                    color: active ? '#9A1B66' : '#FF8DE0',
                  }}
                >
                  异色
                </span>
              )}
            </div>
            {renderSub ? (
              <div style={{ marginTop: 2 }}>{renderSub(sp)}</div>
            ) : (
              <div style={{ marginTop: 2 }}>
                <QualityCrowns grade={sp.crownGrade} size={11} />
              </div>
            )}
          </div>
        </button>
      );
    })}
  </div>
);

function useSelectedPartySprite(party: readonly SpriteInstance[], initialUid?: string) {
  const [selectedUid, setSelectedUid] = useState<string>(
    () => initialUid ?? party[0]?.uid ?? '',
  );
  useEffect(() => {
    if (initialUid && party.some((p) => p.uid === initialUid)) {
      setSelectedUid(initialUid);
    }
  }, [initialUid, party]);

  const sprite = useMemo(
    () => party.find((p) => p.uid === selectedUid) ?? party[0],
    [party, selectedUid],
  );
  return { sprite, selectedUid: sprite?.uid ?? '', setSelectedUid };
}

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

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeSectorPath(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number,
): string {
  const start = polarToCartesian(cx, cy, r, startDeg);
  const end = polarToCartesian(cx, cy, r, endDeg);
  return `M ${cx} ${cy} L ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 0 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)} Z`;
}

const WORKSHOP_QUICK_ITEMS: ReadonlyArray<{ id: HomeWorkshopTab; label: string }> = [
  { id: 'wheel', label: '努力转' },
  { id: 'iv', label: '个体' },
  { id: 'nature', label: '性格' },
  { id: 'charm', label: '护符' },
  { id: 'breed', label: '繁殖' },
  { id: 'badges', label: '徽章墙' },
];

const WorkshopQuickSwitchStrip: React.FC<{
  active: HomeWorkshopTab;
  onSwitch?: (target: HomeWorkshopTab) => void;
  rightSlot?: React.ReactNode;
}> = ({ active, onSwitch, rightSlot }) => {
  if (!onSwitch && !rightSlot) return null;
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: '3px 6px',
        borderRadius: 7,
        background: 'rgba(22, 10, 5, 0.72)',
        border: '1.5px solid #B8721E',
        flexShrink: 0,
        flexWrap: 'wrap',
      }}
    >
      {onSwitch &&
        WORKSHOP_QUICK_ITEMS.map((item) => {
          const isCur = item.id === active;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (isCur) return;
                audio.playSfx('click');
                onSwitch(item.id);
              }}
              style={{
                padding: '3px 12px',
                borderRadius: 5,
                fontSize: 13,
                fontWeight: 900,
                whiteSpace: 'nowrap',
                background: isCur
                  ? 'linear-gradient(180deg, #FFF08A 0%, #F5A61C 62%, #C96B08 100%)'
                  : 'linear-gradient(180deg, #4B2212 0%, #2D1107 100%)',
                border: isCur ? '2px solid #1B0904' : '1.5px solid #8F521B',
                color: isCur ? '#2A0E04' : '#FCE7BE',
                boxShadow: isCur ? 'inset 0 1px 0 #FFFEE0, 0 1px 0 #1B0904' : undefined,
                transition: 'transform 70ms ease, filter 70ms ease, border-color 70ms ease',
              }}
            >
              {item.label}
            </button>
          );
        })}
      {rightSlot && <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>{rightSlot}</div>}
    </div>
  );
};

// ==================== 1. EvWheelModal（大家努力转） ====================

export const EvWheelModal: React.FC<HomePanelProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  initialSpriteUid,
  onSwitchWorkshop,
  quota,
}) => {
  const { sprite, selectedUid, setSelectedUid } = useSelectedPartySprite(
    save.party,
    initialSpriteUid,
  );
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [spinSubmitting, setSpinSubmitting] = useState(false);
  const [lastHit, setLastHit] = useState<{ stat: StatKey; added: number; rolled: number } | null>(
    null,
  );
  const rafRef = useRef<number | null>(null);
  const rotationRef = useRef(0);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  if (!sprite) return null;

  const isQuotaBlocking = isWorkshopQuotaBlocking(quota);
  const quotaAct = quota?.status === 'ready' ? (quota.state?.activities.ev_wheel ?? null) : null;
  const isQuotaUnready = isQuotaBlocking || Boolean(quota && quota.status !== 'guest' && !quotaAct);
  const isUnlimited = Boolean(
    quotaAct && (quotaAct.mode === 'unlimited' || quotaAct.remaining === null),
  );
  const wheelDayKey = quota?.status === 'ready' ? quota.displayDate : save.daily.dateKey;
  const freeFlagKey = `evWheelFree_${wheelDayKey}`;
  const freeUsed = Number(save.flags[freeFlagKey] ?? 0);
  const freeLeft = Math.max(0, DAILY_FREE_WHEEL - freeUsed);
  const spinsFlagKey = `evWheelSpins_${wheelDayKey}`;
  const localSpinsUsed = Math.max(0, Number(save.flags[spinsFlagKey] ?? 0));
  const localSpinsLeft = Math.max(0, GUEST_WHEEL_DAILY_LIMIT - localSpinsUsed);
  const effectiveLimit = quotaAct ? (quotaAct.limit ?? GUEST_WHEEL_DAILY_LIMIT) : GUEST_WHEEL_DAILY_LIMIT;
  const effectiveRemaining = quotaAct
    ? isUnlimited
      ? Number.POSITIVE_INFINITY
      : Math.max(0, quotaAct.remaining ?? 0)
    : localSpinsLeft;
  const isExhausted = !isQuotaUnready && !isUnlimited && effectiveRemaining <= 0;
  const showQuotaStrip = Boolean(quota && quota.status !== 'guest');
  const showVoucherBar = Boolean(quotaAct && isExhausted && quotaAct.allowVoucher);
  const wheelSize = showVoucherBar ? 212 : showQuotaStrip ? 242 : 276;

  const fruitCount = save.items.ev_fruit ?? 0;
  const totalEv = getTotalEvs(sprite.evs);
  const isTotalMaxed = totalEv >= MAX_EV_TOTAL;
  const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
  const spName = sprite.nickname || getSpecies(sprite.speciesId).name;

  const handleSpin = async (useFruit = false) => {
    if (spinning || spinSubmitting || isTotalMaxed) return;
    const eligibleIndices = STAT_META.map((m, idx) => ({ idx, val: sprite.evs[m.key] }))
      .filter((x) => x.val < MAX_EV_SINGLE)
      .map((x) => x.idx);
    if (eligibleIndices.length === 0) return;

    if (isQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getWorkshopQuotaBlockingMsg(quota));
      return;
    }
    if (isExhausted) {
      audio.playSfx('errorBuzz');
      onToast('今日努力值转盘次数已用完，可使用重置券补充次数或明日 00:00 再来哦！');
      return;
    }

    const isFree = !useFruit && freeLeft > 0;
    if (useFruit && fruitCount <= 0) {
      onToast('背包里还没有努力值果实哦！');
      return;
    }
    if (!useFruit && !isFree && save.pearls < WHEEL_COST_PEARLS) {
      onToast(`珍珠不足！转动一次需要 ${WHEEL_COST_PEARLS.toLocaleString()} 珍珠。`);
      return;
    }

    let nextServerRemaining: number | null = null;
    if (quotaAct) {
      setSpinSubmitting(true);
      try {
        const qRes = await quota!.consume('ev_wheel', 1);
        if (!qRes) {
          onToast('今日努力值转盘次数不足，可使用重置券补充次数哦！');
          return;
        }
        nextServerRemaining = qRes.activity.remaining;
      } finally {
        setSpinSubmitting(false);
      }
    }

    const sectorIdx = eligibleIndices[Math.floor(Math.random() * eligibleIndices.length)];
    const targetStat = STAT_META[sectorIdx].key;
    const roll = Math.random();
    const rolledGain: 12 | 18 | 24 = roll < 0.16 ? 24 : roll < 0.5 ? 18 : 12;

    // Sector i is centered at (-90 + i*60) deg; rotate clockwise to place it under -90 deg pointer
    const baseMod = (360 - sectorIdx * 60) % 360;
    const jitter = (Math.random() * 2 - 1) * 14;
    const startRot = rotationRef.current;
    const curMod = ((startRot % 360) + 360) % 360;
    let deltaMod = (baseMod + jitter - curMod + 720) % 360;
    if (deltaMod < 40) deltaMod += 360;
    const endRot = startRot + 360 * 5 + deltaMod;

    // Deduct cost upfront & mirror local spin counter
    onUpdateSave((prev) => {
      const nextFlags: SaveSlot['flags'] = { ...prev.flags };
      if (isFree) {
        nextFlags[freeFlagKey] = Number(prev.flags[freeFlagKey] ?? 0) + 1;
      }
      if (quotaAct) {
        if (nextServerRemaining !== null) {
          const cap = quotaAct.limit ?? GUEST_WHEEL_DAILY_LIMIT;
          nextFlags[spinsFlagKey] = Math.max(0, cap - nextServerRemaining);
        }
      } else {
        nextFlags[spinsFlagKey] = Number(prev.flags[spinsFlagKey] ?? 0) + 1;
      }
      return {
        ...prev,
        pearls: !useFruit && !isFree ? prev.pearls - WHEEL_COST_PEARLS : prev.pearls,
        items: useFruit
          ? { ...prev.items, ev_fruit: Math.max(0, (prev.items.ev_fruit ?? 0) - 1) }
          : prev.items,
        flags: nextFlags,
      };
    });

    setSpinning(true);
    setLastHit(null);
    audio.playSfx('click');

    const startTime = performance.now();
    const duration = 1850;
    let lastSectorTick = Math.floor(startRot / 60);
    const targetUid = sprite.uid;

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      // Smooth quartic ease-out physical deceleration
      const eased = 1 - Math.pow(1 - t, 4);
      const cur = startRot + (endRot - startRot) * eased;
      rotationRef.current = cur;
      setRotation(cur);

      const tickIdx = Math.floor(cur / 60);
      if (tickIdx !== lastSectorTick) {
        lastSectorTick = tickIdx;
        audio.playSfx('rouletteTick');
      }

      if (t < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        rafRef.current = null;
        setSpinning(false);
        let actualAdded = 0;
        onUpdateSave((prev) => {
          const nextParty = prev.party.map((m) => {
            if (m.uid !== targetUid) return m;
            const copy = cloneSprite(m);
            actualAdded = applyEv(copy, targetStat, rolledGain, costumeBonus);
            return copy;
          });
          return {
            ...prev,
            party: nextParty,
            stats: { ...prev.stats, evWheelSpins: prev.stats.evWheelSpins + 1 },
          };
        });
        const shown = Math.min(
          rolledGain,
          MAX_EV_SINGLE - sprite.evs[targetStat],
          MAX_EV_TOTAL - totalEv,
        );
        setLastHit({ stat: targetStat, added: actualAdded || shown, rolled: rolledGain });
        audio.playSfx('rouletteWin');
        onToast(`转盘停在【${STAT_LABEL_MAP[targetStat]}】！${spName} 努力值 +${actualAdded || shown}！`);
      }
    };

    rafRef.current = requestAnimationFrame(step);
  };

  return (
    <FlashModal
      title="大家努力转"
      icon="wheel"
      variant="wood_spring"
      backdropImage="./assets/maps/bg_wheel_forest.jpg"
      backdropScrim="rgba(16, 28, 12, 0.36)"
      onClose={onClose}
      width={856}
      height={showQuotaStrip ? 536 : 516}
      headerLeft={
        <span
          className="tabular"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '3px 10px',
            borderRadius: 999,
            background: '#220903',
            border: '1.5px solid #D98A1C',
            color: '#FFE88A',
            fontSize: 13,
            fontWeight: 900,
            whiteSpace: 'nowrap',
          }}
        >
          {isQuotaUnready && quota?.status !== 'offline' && <InlineSpinner size={13} tone="gold" />}
          <span>
            {isQuotaUnready
              ? quota?.status === 'offline'
                ? '网络波动'
                : '读取次数中…'
              : isUnlimited
                ? '今日不限次数'
                : `${effectiveLimit} 次/日 · 余 ${effectiveRemaining}`}
          </span>
        </span>
      }
      headerRight={
        <div className="flash-currency-pill">
          <PearlDot size={16} />
          <span>{save.pearls.toLocaleString()}</span>
        </div>
      }
      bodyStyle={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '7px 12px 10px', overflow: 'hidden' }}
    >
      <WorkshopQuickSwitchStrip active="wheel" onSwitch={onSwitchWorkshop} />
      <WorkshopQuotaStrip
        quota={quota}
        activityKey="ev_wheel"
        onToast={onToast}
        onVoucherSuccess={(nextRem) => {
          if (nextRem !== null) {
            onUpdateSave((prev) => ({
              ...prev,
              flags: { ...prev.flags, [spinsFlagKey]: Math.max(0, effectiveLimit - nextRem) },
            }));
          }
        }}
      />
      <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 12, overflow: 'hidden' }}>
      <PartyPickerRail
        party={save.party}
        selectedUid={selectedUid}
        onSelect={(uid) => {
          if (spinning) return;
          setSelectedUid(uid);
          setLastHit(null);
        }}
        renderSub={(sp) => (
          <span style={{ fontSize: 12, fontWeight: 800, opacity: 0.88 }} className="tabular">
            努力 {getTotalEvs(sp.evs)}/{MAX_EV_TOTAL}
          </span>
        )}
      />

      {/* Center Giant 6-Sector Spinning SVG Wheel */}
      <div
        className="flash-subcard"
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '5px 10px',
          position: 'relative',
          gap: 5,
          background: 'rgba(18, 36, 14, 0.44)',
          borderColor: '#A7D86C',
        }}
      >
        <div style={{ position: 'relative', width: wheelSize, height: wheelSize, flexShrink: 0 }}>
          {/* Fixed Red Top Pointer at 12 o'clock */}
          <svg
            width="40"
            height="36"
            viewBox="0 0 42 38"
            aria-hidden="true"
            style={{
              position: 'absolute',
              top: -8,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 5,
              filter: 'drop-shadow(0 3px 3px rgba(0,0,0,0.65))',
            }}
          >
            <polygon
              points="21,35 5,8 37,8"
              fill="#EE2E24"
              stroke="#1B0904"
              strokeWidth="3.5"
              strokeLinejoin="round"
            />
            <polygon points="21,28 11,11 31,11" fill="#FF7366" />
            <circle cx="21" cy="10" r="5.5" fill="#FFE26A" stroke="#1B0904" strokeWidth="2.4" />
          </svg>

          <svg
            width={wheelSize}
            height={wheelSize}
            viewBox="0 0 300 300"
            role="img"
            aria-label="六维努力值转盘"
            style={{
              display: 'block',
              filter: 'drop-shadow(0 8px 14px rgba(12, 4, 1, 0.72))',
            }}
          >
            <defs>
              <radialGradient id="evHubGrad" cx="35%" cy="30%" r="70%">
                <stop offset="0%" stopColor="#FFFAD1" />
                <stop offset="52%" stopColor="#FFC83D" />
                <stop offset="100%" stopColor="#B85C08" />
              </radialGradient>
              <radialGradient id="evRimGrad" cx="50%" cy="20%" r="80%">
                <stop offset="0%" stopColor="#FFE680" />
                <stop offset="55%" stopColor="#D67F12" />
                <stop offset="100%" stopColor="#6E3107" />
              </radialGradient>
            </defs>

            {/* Outer thick metallic bezel */}
            <circle cx="150" cy="150" r="142" fill="url(#evRimGrad)" stroke="#1B0904" strokeWidth="5" />
            {/* 12 rim studs */}
            {Array.from({ length: 12 }).map((_, i) => {
              const p = polarToCartesian(150, 150, 134, i * 30 - 90);
              const lit = spinning ? (i + Math.floor(rotation / 30)) % 2 === 0 : i % 2 === 0;
              return (
                <circle
                  key={i}
                  cx={p.x}
                  cy={p.y}
                  r="4.2"
                  fill={lit ? '#FFFAD1' : '#8A4809'}
                  stroke="#1B0904"
                  strokeWidth="1.4"
                />
              );
            })}

            {/* Rotating 6-sector disc */}
            <g transform={`rotate(${rotation.toFixed(2)} 150 150)`}>
              {STAT_META.map((st, idx) => {
                const startDeg = -120 + idx * 60;
                const endDeg = startDeg + 60;
                const midDeg = startDeg + 30;
                const centerPos = polarToCartesian(150, 150, 82, midDeg);
                const maxed = sprite.evs[st.key] >= MAX_EV_SINGLE;
                const isLanded = !spinning && lastHit?.stat === st.key;
                return (
                  <g key={st.key}>
                    <path
                      d={describeSectorPath(150, 150, 125, startDeg, endDeg)}
                      fill={maxed ? '#5B4338' : st.color}
                      stroke={isLanded ? '#FFF394' : '#1B0904'}
                      strokeWidth={isLanded ? '4.4' : '3.2'}
                      strokeLinejoin="round"
                    />
                    {/* Glossy inner highlight arc */}
                    <path
                      d={describeSectorPath(150, 150, 117, startDeg + 3, endDeg - 3)}
                      fill="#FFFFFF"
                      opacity={isLanded ? 0.28 : maxed ? 0.05 : 0.16}
                    />
                    {/* Always-upright counter-rotated sector label badge */}
                    <g
                      transform={`rotate(${(-rotation).toFixed(2)} ${centerPos.x.toFixed(2)} ${centerPos.y.toFixed(2)})`}
                    >
                      <text
                        x={centerPos.x}
                        y={centerPos.y - 8}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize="16"
                        fontWeight="900"
                        fill="#FFFDF5"
                        stroke="#1B0904"
                        strokeWidth="4.2"
                        style={{ paintOrder: 'stroke fill' }}
                      >
                        {st.label}
                      </text>
                      <text
                        x={centerPos.x}
                        y={centerPos.y + 10}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize="11.5"
                        fontWeight="900"
                        fill={maxed ? '#D6C2B2' : '#FFF7C2'}
                        stroke="#1B0904"
                        strokeWidth="2.8"
                        style={{ paintOrder: 'stroke fill' }}
                      >
                        {maxed ? '已满' : '+12~24'}
                      </text>
                    </g>
                  </g>
                );
              })}
              <circle cx="150" cy="150" r="125" fill="none" stroke="#1B0904" strokeWidth="3.5" />
            </g>

            {/* Glossy center gold hub */}
            <circle
              cx="150"
              cy="150"
              r="32"
              fill="url(#evHubGrad)"
              stroke="#1B0904"
              strokeWidth="4"
              style={{
                cursor:
                  spinning || spinSubmitting || isTotalMaxed || isQuotaUnready || isExhausted
                    ? 'default'
                    : 'pointer',
                opacity: isQuotaUnready || isExhausted ? 0.65 : 1,
              }}
              onClick={() => void handleSpin(false)}
            />
            <circle cx="150" cy="150" r="24" fill="none" stroke="#FFF6C8" strokeWidth="2" opacity="0.7" />
            <text
              x="150"
              y="151"
              textAnchor="middle"
              dominantBaseline="central"
              fontSize="15"
              fontWeight="900"
              fill="#3B1204"
              style={{ pointerEvents: 'none' }}
            >
              {spinning || spinSubmitting ? '旋转中' : isExhausted ? '用完' : 'GO!'}
            </text>
          </svg>
        </div>

        {/* Cheerful result banner */}
        <div
          className="parchment-box"
          style={{
            width: '100%',
            padding: '6px 12px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            fontSize: 13,
            fontWeight: 900,
            minHeight: 34,
          }}
        >
          {spinning ? (
            <>
              <HandPaintedIcon name="refresh" size={17} color="#B45309" />
              <span>指针飞转中……会落在哪项能力呢？</span>
            </>
          ) : lastHit ? (
            <>
              <HandPaintedIcon name="sparkle" size={18} color="#C2410C" />
              <span>
                太棒了！【{STAT_LABEL_MAP[lastHit.stat]}】努力值{' '}
                <strong style={{ color: '#B91C1C', fontSize: 15 }}>+{lastHit.added}</strong>
                {lastHit.rolled === 24 ? '（超大暴击！）' : lastHit.rolled === 18 ? '（幸运加成！）' : ''}
              </span>
            </>
          ) : (
            <span>每次转动随机获得 +12 / +18 / +24 努力值，已满项会自动避开！</span>
          )}
        </div>
      </div>

      {/* Right Column: Cobalt-Steel EV Showcase & 6 Crisp EV Bars */}
      <div
        className="w56-evc-console"
        style={{
          width: 256,
          flex: 'none',
          flexShrink: 0,
          minHeight: 0,
          overflow: 'hidden',
          padding: '7px 9px',
          gap: 4,
        }}
      >
        <div className="w56-evc-showcase" style={{ padding: '5px 8px', gap: 9, flexShrink: 0 }}>
          <div
            className={`w56-evc-pedestal${sprite.isShiny ? ' w56-evc-pedestal--shiny' : ''}`}
            style={{ width: 56, height: 56 }}
          >
            <SpriteArt speciesId={getDisplaySpeciesId(sprite)} isShiny={sprite.isShiny} size={48} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <span
                style={{
                  fontSize: 13.5,
                  fontWeight: 900,
                  color: '#FFF6D8',
                  lineHeight: 1.2,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {spName}
              </span>
              {sprite.isShiny && (
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 900,
                    padding: '0 5px',
                    borderRadius: 999,
                    background: '#FFE85E',
                    color: '#2B1002',
                    flexShrink: 0,
                  }}
                >
                  异色
                </span>
              )}
            </div>
            <div style={{ fontSize: 12, fontWeight: 800, color: '#8AE4FF', marginTop: 1 }} className="tabular">
              总努力 {totalEv} / {MAX_EV_TOTAL}
            </div>
            <div
              style={{
                marginTop: 3,
                height: 6,
                borderRadius: 99,
                background: '#081226',
                border: '1.4px solid #3567A8',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${Math.min(100, (totalEv / MAX_EV_TOTAL) * 100)}%`,
                  height: '100%',
                  background: 'linear-gradient(90deg, #58D8FF, #FFE24D)',
                  transition: 'width 260ms ease',
                }}
              />
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: 1, minHeight: 0, justifyContent: 'center' }}>
          {STAT_META.map((st) => {
            const val = sprite.evs[st.key];
            const pct = Math.min(100, (val / MAX_EV_SINGLE) * 100);
            const hit = lastHit?.stat === st.key;
            return (
              <div
                key={st.key}
                style={{
                  padding: '2px 7px',
                  borderRadius: 6,
                  background: hit ? 'rgba(255, 224, 90, 0.2)' : 'rgba(20, 7, 3, 0.45)',
                  border: hit ? '1.5px solid #FFE85E' : '1.5px solid #5A2D12',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: 12,
                    fontWeight: 900,
                    lineHeight: 1.15,
                    marginBottom: 2,
                  }}
                >
                  <span style={{ color: st.color }}>{st.label}</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }} className="tabular">
                    {hit && (
                      <span style={{ color: '#FFE85E', fontSize: 12, fontWeight: 900 }}>
                        +{lastHit.added}
                      </span>
                    )}
                    <span style={{ color: val >= MAX_EV_SINGLE ? '#FFE85E' : '#FFF4DC' }}>
                      {val} / {MAX_EV_SINGLE}
                    </span>
                  </span>
                </div>
                <div
                  style={{
                    height: 7,
                    borderRadius: 99,
                    background: '#160804',
                    border: '1.5px solid #1B0904',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      width: `${pct}%`,
                      height: '100%',
                      background: `linear-gradient(180deg, ${st.color} 0%, ${st.dark} 100%)`,
                      transition: 'width 280ms ease',
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          className="flash-btn-primary"
          disabled={spinning || spinSubmitting || isTotalMaxed || isQuotaUnready || isExhausted}
          onClick={() => void handleSpin(false)}
          style={{ width: '100%', padding: '6px 10px', fontSize: 13, flexShrink: 0 }}
        >
          {spinning || spinSubmitting || (isQuotaUnready && quota?.status !== 'offline') ? (
            <InlineSpinner size={13} tone="ink" />
          ) : (
            <HandPaintedIcon name="refresh" size={15} />
          )}
          <span>
            {isTotalMaxed
              ? '努力值已全部满额'
              : spinning || spinSubmitting
              ? '转动中…'
              : isQuotaUnready
              ? getWorkshopQuotaBlockingBtnLabel(quota)
              : isExhausted
              ? '今日次数已用完'
              : freeLeft > 0
              ? `转动转盘（今日免费 ${freeLeft}）`
              : `转动转盘（${WHEEL_COST_PEARLS.toLocaleString()} 珍珠）`}
          </span>
        </button>

        {fruitCount > 0 && !isTotalMaxed && (
          <button
            type="button"
            className="flash-btn-green"
            disabled={spinning || spinSubmitting || isQuotaUnready || isExhausted}
            onClick={() => void handleSpin(true)}
            style={{ width: '100%', padding: '4px 10px', fontSize: 12, flexShrink: 0 }}
          >
            {isQuotaUnready && quota?.status !== 'offline' ? (
              <InlineSpinner size={13} tone="light" />
            ) : (
              <HandPaintedIcon name="sparkle" size={14} />
            )}
            <span>
              {isQuotaUnready
                ? getWorkshopQuotaBlockingBtnLabel(quota)
                : isExhausted
                ? '今日次数已用完'
                : `用努力值果实转（余 ${fruitCount}）`}
            </span>
          </button>
        )}
      </div>
      </div>
    </FlashModal>
  );
};

// ==================== 2. IvUpgradeModal（天赋强化） ====================

export const IvUpgradeModal: React.FC<HomePanelProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  initialSpriteUid,
  onSwitchWorkshop,
  quota,
  authoritativeAction,
}) => {
  const { sprite, selectedUid, setSelectedUid } = useSelectedPartySprite(
    save.party,
    initialSpriteUid,
  );
  const [deltas, setDeltas] = useState<Partial<Record<StatKey, number>>>({});
  const [shinyBurst, setShinyBurst] = useState(false);
  const [washBusy, setWashBusy] = useState(false);
  const washBusyRef = useRef(false);
  const selectedUidRef = useRef(selectedUid);
  selectedUidRef.current = selectedUid;

  if (!sprite) return null;

  const isQuotaBlocking = isWorkshopQuotaBlocking(quota);
  const quotaAct = quota?.status === 'ready' ? (quota.state?.activities.iv_upgrade ?? null) : null;
  const isQuotaUnready = isQuotaBlocking || Boolean(quota && quota.status !== 'guest' && !quotaAct);
  const isUnlimited = Boolean(
    quotaAct && (quotaAct.mode === 'unlimited' || quotaAct.remaining === null),
  );
  const effectiveLimit = quotaAct ? (quotaAct.limit ?? 5) : 5;
  const effectiveRemaining = quotaAct
    ? isUnlimited
      ? Number.POSITIVE_INFINITY
      : Math.max(0, quotaAct.remaining ?? 0)
    : Math.max(0, save.daily.ivAttemptsLeft);
  const isExhausted = !isQuotaUnready && !isUnlimited && effectiveRemaining <= 0;
  const showQuotaStrip = Boolean(quota && quota.status !== 'guest');
  const showVoucherBar = Boolean(quotaAct && isExhausted && quotaAct.allowVoucher);
  const pedestalSize = showVoucherBar ? 146 : showQuotaStrip ? 162 : 186;
  const showcaseSpriteSize = showVoucherBar ? 144 : showQuotaStrip ? 160 : 176;

  const def = getSpecies(sprite.speciesId);
  const spName = sprite.nickname || def.name;
  const capsuleCount = save.items.quality_capsule ?? 0;
  const stoneCount = save.items.iv_stone ?? 0;
  const avgIv = Math.floor(
    (sprite.ivs.hp +
      sprite.ivs.atk +
      sprite.ivs.def +
      sprite.ivs.spatk +
      sprite.ivs.spdef +
      sprite.ivs.spd) /
      6,
  );
  const allMax = isMaxIvs(sprite.ivs);
  const allAtLeast25 = STAT_META.every((m) => sprite.ivs[m.key] >= 25);
  const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
  const stats = calcStats(sprite, costumeBonus);

  const handleWashBoost = async () => {
    if (washBusy || washBusyRef.current) return;
    // Validate pet / item / currency BEFORE consuming any server quota play!
    if (allMax) {
      onToast(`${spName} 已经是全六维 31 满天赋啦！`);
      return;
    }
    const useStone = stoneCount > 0;
    if (!useStone && allAtLeast25) {
      onToast('常规强化已达 25 上限！使用「个体修炼石」或「品质胶囊」可突破至 31 满值！');
      return;
    }
    if (!useStone && save.pearls < IV_NUDGE_COST) {
      onToast(`珍珠不足！需要 ${IV_NUDGE_COST} 珍珠或 1 颗个体修炼石。`);
      return;
    }
    if (isQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getWorkshopQuotaBlockingMsg(quota));
      return;
    }
    if (isExhausted) {
      audio.playSfx('errorBuzz');
      onToast('今日天赋强化次数已用完，可使用重置券补充次数或明日 00:00 再来强化哦！');
      return;
    }

    if (authoritativeAction?.enabled) {
      const targetUid = sprite.uid;
      washBusyRef.current = true;
      setWashBusy(true);
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionPetIvWash({ slotIndex, expectedVersion, spriteUid: targetUid }),
        );
        if (!res) return;
        const { gains, crownedUp, unlockedShiny, newCrownGrade, usedStone } = res.result;
        if (selectedUidRef.current === targetUid) {
          setDeltas(gains);
          if (unlockedShiny) {
            setShinyBurst(true);
          }
        }
        if (unlockedShiny) {
          audio.playSfx('evolve');
          onToast(`彩虹绽放！${spName} 晋升五品皇冠，觉醒异色稀有形态！`);
        } else if (crownedUp) {
          audio.playSfx('levelUp');
          onToast(`太棒了！${spName} 晋升至 ${newCrownGrade} 品皇冠！`);
        } else {
          audio.playSfx('buff');
          onToast(
            usedStone
              ? `消耗个体修炼石，${spName} 全天赋 +2！`
              : `${spName} 的天赋稳步提升了！`,
          );
        }
      } finally {
        washBusyRef.current = false;
        setWashBusy(false);
      }
      return;
    }

    let nextServerRemaining: number | null = null;
    if (quotaAct) {
      setWashBusy(true);
      try {
        const qRes = await quota!.consume('iv_upgrade', 1);
        if (!qRes) {
          onToast('今日天赋强化次数不足，可使用重置券补充次数哦！');
          return;
        }
        nextServerRemaining = qRes.activity.remaining;
      } finally {
        setWashBusy(false);
      }
    }

    // Compute exact deterministic gains synchronously before state updater
    const nextIvs = { ...sprite.ivs };
    const gainMap: Partial<Record<StatKey, number>> = {};

    if (useStone) {
      for (const st of STAT_META) {
        const cur = nextIvs[st.key];
        const next = Math.min(MAX_IV, cur + 2);
        if (next > cur) {
          nextIvs[st.key] = next;
          gainMap[st.key] = next - cur;
        }
      }
    } else {
      // Gentle upward nudge: strictly positive, never lowers a kid's pet!
      const candidates = STAT_META.filter((st) => nextIvs[st.key] < 25).sort(
        (a, b) => nextIvs[a.key] - nextIvs[b.key],
      );
      const pickCount = Math.min(candidates.length, 3 + (Math.random() < 0.4 ? 1 : 0));
      for (let i = 0; i < pickCount; i++) {
        const st = candidates[i];
        const bump = 1 + Math.floor(Math.random() * 3); // +1 ~ +3
        const next = Math.min(25, nextIvs[st.key] + bump);
        if (next > nextIvs[st.key]) {
          gainMap[st.key] = next - nextIvs[st.key];
          nextIvs[st.key] = next;
        }
      }
    }

    const nextCrown = calcCrownGrade(nextIvs);
    const nextShiny = sprite.isShiny || nextCrown === 5;
    const crownedUp = nextCrown > sprite.crownGrade;
    const unlockedShiny = !sprite.isShiny && nextShiny;

    const targetUid = sprite.uid;
    onUpdateSave((prev) => {
      const nextParty = prev.party.map((m) => {
        if (m.uid !== targetUid) return m;
        const copy = cloneSprite(m);
        const beforeHp = calcStats(copy, costumeBonus).hp;
        copy.ivs = { ...nextIvs };
        copy.crownGrade = nextCrown;
        copy.isShiny = nextShiny;
        const afterHp = calcStats(copy, costumeBonus).hp;
        if (copy.hp > 0) {
          copy.hp = Math.min(afterHp, copy.hp + Math.max(0, afterHp - beforeHp));
        }
        return copy;
      });

      return {
        ...prev,
        pearls: useStone ? prev.pearls : prev.pearls - IV_NUDGE_COST,
        items: useStone
          ? { ...prev.items, iv_stone: Math.max(0, (prev.items.iv_stone ?? 0) - 1) }
          : prev.items,
        daily: {
          ...prev.daily,
          ivAttemptsLeft: quotaAct
            ? nextServerRemaining === null
              ? prev.daily.ivAttemptsLeft
              : Math.max(0, nextServerRemaining)
            : Math.max(0, prev.daily.ivAttemptsLeft - 1),
        },
        party: nextParty,
      };
    });

    setDeltas(gainMap);
    if (unlockedShiny) {
      setShinyBurst(true);
      audio.playSfx('evolve');
      onToast(`彩虹绽放！${spName} 晋升五品皇冠，觉醒异色稀有形态！`);
    } else if (crownedUp) {
      audio.playSfx('levelUp');
      onToast(`太棒了！${spName} 的品质皇冠提升了！`);
    } else {
      audio.playSfx('buff');
      onToast(useStone ? `消耗个体修炼石，${spName} 全天赋 +2！` : `${spName} 的天赋稳步提升了！`);
    }
  };

  const handleUseCapsule = () => {
    if (capsuleCount <= 0) {
      onToast('还没有品质胶囊！可在商店购买，或用 20 张邮票找比尔兑换。');
      return;
    }
    if (allMax) {
      onToast(`${spName} 已经是五品全满 31 个体啦！`);
      return;
    }

    const previewCopy = cloneSprite(sprite);
    const check = useQualityCapsule(previewCopy, costumeBonus);
    if (!check.ok) {
      onToast(check.message);
      return;
    }

    const gainMap: Partial<Record<StatKey, number>> = {};
    for (const st of STAT_META) {
      const diff = previewCopy.ivs[st.key] - sprite.ivs[st.key];
      if (diff > 0) gainMap[st.key] = diff;
    }

    const targetUid = sprite.uid;
    onUpdateSave((prev) => ({
      ...prev,
      items: {
        ...prev.items,
        quality_capsule: Math.max(0, (prev.items.quality_capsule ?? 0) - 1),
      },
      party: prev.party.map((m) => {
        if (m.uid !== targetUid) return m;
        const copy = cloneSprite(m);
        useQualityCapsule(copy, costumeBonus);
        return copy;
      }),
    }));

    setDeltas(gainMap);
    if (check.unlockedShiny) {
      setShinyBurst(true);
      audio.playSfx('evolve');
    } else {
      audio.playSfx('badge');
    }
    onToast(check.message);
  };

  return (
    <FlashModal
      title="天赋强化"
      icon="goal"
      variant="crimson"
      onClose={onClose}
      width={856}
      height={showQuotaStrip ? 536 : 518}
      headerLeft={
        <span
          className="tabular"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '3px 10px',
            borderRadius: 999,
            background: '#220903',
            border: '1.5px solid #D98A1C',
            color: '#FFE88A',
            fontSize: 13,
            fontWeight: 900,
            whiteSpace: 'nowrap',
          }}
        >
          {isQuotaUnready && quota?.status !== 'offline' && <InlineSpinner size={13} tone="gold" />}
          <span>
            {isQuotaUnready
              ? quota?.status === 'offline'
                ? '网络波动'
                : '读取次数中…'
              : isUnlimited
                ? '今日不限次数'
                : `${effectiveLimit} 次/日 · 余 ${effectiveRemaining}`}
          </span>
        </span>
      }
      headerRight={
        <>
          <div className="flash-currency-pill">
            <PearlDot size={16} />
            <span>{save.pearls.toLocaleString()}</span>
          </div>
          <div className="flash-currency-pill">
            <CapsuleIcon size={16} />
            <span>胶囊 ×{capsuleCount}</span>
          </div>
        </>
      }
      bodyStyle={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '7px 12px 10px', overflow: 'hidden' }}
    >
      <WorkshopQuickSwitchStrip active="iv" onSwitch={onSwitchWorkshop} />
      <WorkshopQuotaStrip
        quota={quota}
        activityKey="iv_upgrade"
        onToast={onToast}
        onVoucherSuccess={(nextRem) => {
          if (nextRem !== null) {
            onUpdateSave((prev) => ({
              ...prev,
              daily: { ...prev.daily, ivAttemptsLeft: Math.max(0, nextRem) },
            }));
          }
        }}
      />
      <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 12, overflow: 'hidden' }}>
      <PartyPickerRail
        party={save.party}
        selectedUid={selectedUid}
        onSelect={(uid) => {
          setSelectedUid(uid);
          setDeltas({});
          setShinyBurst(false);
        }}
      />

      {/* Center Big Sprite Showcase + Rainbow Shiny Awakening */}
      <div
        className="flash-subcard"
        style={{
          width: 256,
          flexShrink: 0,
          minHeight: 0,
          padding: showVoucherBar ? 10 : 12,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
          position: 'relative',
          overflow: 'hidden',
          background:
            shinyBurst || sprite.crownGrade === 5
              ? 'radial-gradient(circle at 50% 42%, rgba(255, 118, 212, 0.34) 0%, rgba(76, 232, 255, 0.22) 38%, #281009 78%)'
              : 'radial-gradient(circle at 50% 42%, rgba(255, 208, 76, 0.2) 0%, #281009 74%)',
        }}
      >
        <div style={{ textAlign: 'center', width: '100%' }}>
          <div style={{ fontSize: 17, fontWeight: 900, color: '#FFFDF0' }} className="stroke-text">
            {spName}
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 5, marginTop: 3 }}>
            {def.types.map((t) => (
              <TypePill key={t} type={t} />
            ))}
            <span
              style={{
                padding: '1px 8px',
                borderRadius: 5,
                background: '#1C0904',
                border: '1.5px solid #B8741A',
                fontSize: 12,
                fontWeight: 900,
                color: '#FFE499',
              }}
              className="tabular"
            >
              Lv.{sprite.level}
            </span>
          </div>
        </div>

        {/* Pedestal + Sprite */}
        <div
          style={{
            position: 'relative',
            width: pedestalSize,
            height: pedestalSize,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          {(shinyBurst || sprite.isShiny) && (
            <div
              style={{
                position: 'absolute',
                width: Math.max(120, pedestalSize - 14),
                height: Math.max(120, pedestalSize - 14),
                borderRadius: '50%',
                border: '2.5px solid rgba(255, 226, 106, 0.85)',
                boxShadow: '0 0 24px rgba(255, 118, 212, 0.55), inset 0 0 18px rgba(76, 232, 255, 0.45)',
                animation: 'pulseRing 1.8s ease-in-out infinite',
                pointerEvents: 'none',
              }}
            />
          )}
          <div
            style={{
              position: 'absolute',
              bottom: 10,
              width: Math.max(110, pedestalSize - 40),
              height: 26,
              borderRadius: '50%',
              background: sprite.isShiny
                ? 'radial-gradient(ellipse, #FF8DE0 0%, #4CE8FF 55%, transparent 78%)'
                : 'radial-gradient(ellipse, #FFD24C 0%, #9E520A 60%, transparent 78%)',
              opacity: 0.6,
            }}
          />
          <SpriteArt
            speciesId={getDisplaySpeciesId(sprite)}
            isShiny={sprite.isShiny}
            size={showcaseSpriteSize}
            className="sprite-idle"
          />
        </div>

        {/* Awakening Ribbon */}
        {shinyBurst && (
          <div
            className="flash-gold-ribbon"
            style={{
              background: 'linear-gradient(90deg, #FF70C8, #FFE45C, #58E8FF)',
              color: '#2B0B1E',
              padding: '3px 12px',
              borderRadius: 99,
              clipPath: 'none',
              border: '2px solid #1B0904',
              animation: 'stampSlam 420ms ease-out',
            }}
          >
            <HandPaintedIcon name="sparkle" size={14} />
            <span>异色稀有形态觉醒！</span>
          </div>
        )}

        <div
          style={{
            width: '100%',
            padding: showVoucherBar ? '6px 8px' : '8px 8px',
            borderRadius: 8,
            background: '#1C0905',
            border: '2px solid #965715',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <QualityCrowns grade={sprite.crownGrade} size={20} />
          <div style={{ fontSize: 12.5, fontWeight: 900, color: '#FFE88A' }} className="tabular">
            {sprite.crownGrade} 品皇冠 · 均天赋 {avgIv} / {MAX_IV}
          </div>
          {allMax && (
            <div style={{ fontSize: 12, fontWeight: 900, color: '#7CE8FF' }}>
              全满 31 极品 · 彩虹脚环已点亮
            </div>
          )}
        </div>
      </div>

      {/* Right Column: 6 IV Bars + Two Clear Primary Actions */}
      <div
        className="flash-subcard"
        style={{
          flex: 1,
          minHeight: 0,
          overflow: 'hidden',
          padding: '6px 11px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: 4,
        }}
      >
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, flexShrink: 0 }}>
          <GoldStatRow
            label="均天赋"
            value={
              <span style={{ whiteSpace: 'nowrap', fontSize: 12.5 }}>
                {avgIv}/{MAX_IV} · {sprite.crownGrade}品
              </span>
            }
          />
          <GoldStatRow
            label="今日次数"
            isLevel
            value={
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  whiteSpace: 'nowrap',
                  fontSize: 12.5,
                }}
              >
                {isQuotaUnready && quota?.status !== 'offline' && <InlineSpinner size={13} tone="gold" />}
                <span>
                  {isQuotaUnready
                    ? quota?.status === 'offline'
                      ? '点重试'
                      : '读取中…'
                    : isUnlimited
                      ? '不限次'
                      : `余 ${effectiveRemaining}/${effectiveLimit} 次`}
                </span>
              </span>
            }
          />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          {STAT_META.map((st) => {
            const iv = sprite.ivs[st.key];
            const pct = Math.min(100, (iv / MAX_IV) * 100);
            const delta = deltas[st.key];
            const isPerfect = iv >= MAX_IV;
            return (
              <div
                key={st.key}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: showVoucherBar ? '2px 8px' : '3px 9px',
                  borderRadius: 7,
                  background: isPerfect
                    ? 'rgba(255, 224, 90, 0.16)'
                    : 'rgba(18, 6, 3, 0.45)',
                  border: isPerfect ? '2px solid #FFD24C' : '1.5px solid #5E3012',
                }}
              >
                <div style={{ width: 42, fontSize: 12.5, fontWeight: 900, color: st.color }}>
                  {st.label}
                </div>
                <div
                  style={{
                    flex: 1,
                    height: showVoucherBar ? 11 : 12,
                    borderRadius: 99,
                    background: '#160804',
                    border: '2px solid #1B0904',
                    overflow: 'hidden',
                    position: 'relative',
                  }}
                >
                  <div
                    style={{
                      width: `${pct}%`,
                      height: '100%',
                      background: isPerfect
                        ? 'linear-gradient(90deg, #FFE85E 0%, #FF9F1C 100%)'
                        : `linear-gradient(180deg, ${st.color} 0%, ${st.dark} 100%)`,
                      transition: 'width 280ms ease',
                    }}
                  />
                </div>
                <div
                  style={{
                    width: 92,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'flex-end',
                    gap: 4,
                    fontSize: 12.5,
                    fontWeight: 900,
                  }}
                  className="tabular"
                >
                  {delta ? (
                    <span style={{ color: '#86EFAC', fontSize: 12 }}>+{delta}</span>
                  ) : null}
                  <span style={{ color: isPerfect ? '#FFE85E' : '#FFF7E4' }}>
                    {iv}/{MAX_IV}
                  </span>
                  {isPerfect && <GoldStarIcon size={14} />}
                </div>
                <div
                  style={{
                    width: 48,
                    textAlign: 'right',
                    fontSize: 12,
                    fontWeight: 800,
                    color: '#DFC49A',
                  }}
                  className="tabular"
                >
                  值 {stats[st.key]}
                </div>
              </div>
            );
          })}
        </div>

        <div
          className="parchment-box"
          style={{
            padding: '4px 10px',
            fontSize: 12,
            fontWeight: 800,
            lineHeight: 1.3,
            flexShrink: 0,
          }}
        >
          天赋强化只会稳步变强，绝不倒扣！<strong>4 品</strong>（均 20+）用{' '}
          <strong>品质胶囊</strong> 升至 <strong>5 品</strong>（4金+1彩冠）即可觉醒{' '}
          <strong style={{ color: '#A21CAF' }}>异色稀有形态</strong>！
          {stoneCount > 0 && (
            <span style={{ color: '#0369A1' }}> · 当前持有个体修炼石 ×{stoneCount}</span>
          )}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, flexShrink: 0 }}>
          <button
            type="button"
            className="flash-btn-blue"
            disabled={
              allMax ||
              (stoneCount === 0 && allAtLeast25) ||
              washBusy ||
              isQuotaUnready ||
              isExhausted
            }
            onClick={() => void handleWashBoost()}
            style={{ padding: '6px 8px', fontSize: 13, flexDirection: 'column', gap: 1 }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              {washBusy || (isQuotaUnready && quota?.status !== 'offline') ? (
                <InlineSpinner size={13} tone="light" />
              ) : (
                <HandPaintedIcon name="sparkle" size={14} />
              )}
              {washBusy ? '强化中…' : '洗炼强化天赋'}
            </span>
            <span style={{ fontSize: 12, fontWeight: 800, opacity: 0.94, whiteSpace: 'nowrap' }}>
              {isQuotaUnready
                ? getWorkshopQuotaBlockingBtnLabel(quota)
                : isExhausted
                ? '今日次数已用完'
                : stoneCount > 0
                ? '修炼石×1 · 全项+2'
                : allAtLeast25
                ? '已达 25 · 请用修炼石'
                : `${IV_NUDGE_COST} 珍珠 · 稳步提升`}
            </span>
          </button>

          <button
            type="button"
            className="flash-btn-primary"
            disabled={allMax || capsuleCount <= 0}
            onClick={handleUseCapsule}
            style={{ padding: '6px 8px', fontSize: 13, flexDirection: 'column', gap: 1 }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <HandPaintedIcon name="star" size={14} />
              品质胶囊升品
            </span>
            <span style={{ fontSize: 12, fontWeight: 800, opacity: 0.95, whiteSpace: 'nowrap' }}>
              {allMax
                ? '已达五品全满 31'
                : capsuleCount <= 0
                ? '余 0 · 20邮票可找比尔换'
                : sprite.crownGrade === 4
                ? '4品 → 5品 觉醒异色！'
                : sprite.crownGrade === 5
                ? '冲刺全六维 31 满值！'
                : `${sprite.crownGrade}品 → ${sprite.crownGrade + 1}品（余 ${capsuleCount}）`}
            </span>
          </button>
        </div>
      </div>
      </div>
    </FlashModal>
  );
};

// ==================== 3. NatureModal（性格培育） ====================

export const NatureModal: React.FC<HomePanelProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  initialSpriteUid,
  onSwitchWorkshop,
  quota,
  authoritativeAction,
}) => {
  const { sprite, selectedUid, setSelectedUid } = useSelectedPartySprite(
    save.party,
    initialSpriteUid,
  );
  const [pulse, setPulse] = useState(false);
  const [showTier3, setShowTier3] = useState(false);
  const [rollBusy, setRollBusy] = useState(false);
  const [upgradeBusy, setUpgradeBusy] = useState(false);
  const actionBusyRef = useRef(false);

  if (!sprite) return null;

  const isQuotaBlocking = isWorkshopQuotaBlocking(quota);
  const quotaAct = quota?.status === 'ready' ? (quota.state?.activities.nature_roll ?? null) : null;
  const isQuotaUnready = isQuotaBlocking || Boolean(quota && quota.status !== 'guest' && !quotaAct);
  const isUnlimited = Boolean(
    quotaAct && (quotaAct.mode === 'unlimited' || quotaAct.remaining === null),
  );
  const guestNatureLeft = Math.max(0, save.daily.natureAttemptsLeft);
  const effectiveLimit = quotaAct ? (quotaAct.limit ?? 3) : Math.max(3, guestNatureLeft);
  const effectiveRemaining = quotaAct
    ? isUnlimited
      ? Number.POSITIVE_INFINITY
      : Math.max(0, quotaAct.remaining ?? 0)
    : guestNatureLeft;
  const isExhausted = !isQuotaUnready && !isUnlimited && effectiveRemaining <= 0;
  const showQuotaStrip = Boolean(quota && quota.status !== 'guest');
  const showVoucherBar = Boolean(quotaAct && isExhausted && quotaAct.allowVoucher);

  const def = getSpecies(sprite.speciesId);
  const spName = sprite.nickname || def.name;
  const curNature = getNature(sprite.nature);
  const baseName = curNature.name.replace(/[ⅡⅢ]/g, '');
  const isTier2 = curNature.tier === 2;
  const isTier3 = curNature.tier === 3;
  const tonicCount = save.items.nature_tonic ?? 0;

  const triggerPulse = () => {
    setPulse(true);
    window.setTimeout(() => setPulse(false), 380);
  };

  const handleRollNature = async () => {
    if (rollBusy || upgradeBusy || actionBusyRef.current) return;
    // Validate pearls BEFORE consuming server quota!
    if (save.pearls < NATURE_ROLL_COST) {
      onToast(`珍珠不足！随机培育性格需要 ${NATURE_ROLL_COST} 珍珠。`);
      return;
    }
    if (isQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(getWorkshopQuotaBlockingMsg(quota));
      return;
    }
    if (isExhausted) {
      audio.playSfx('errorBuzz');
      onToast('今日性格随机培育次数已用完，可使用重置券补充次数或明日 00:00 再来哦！');
      return;
    }

    if (authoritativeAction?.enabled) {
      actionBusyRef.current = true;
      setRollBusy(true);
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionPetNatureRoll({ slotIndex, expectedVersion, spriteUid: sprite.uid }),
        );
        if (!res) return;
        const rolledNature = getNature(res.result.newNature);
        const statDetail =
          rolledNature.plus && rolledNature.minus
            ? `（↑${STAT_LABEL_MAP[rolledNature.plus]} ↓${STAT_LABEL_MAP[rolledNature.minus]}）`
            : '';
        audio.playSfx('buff');
        triggerPulse();
        onToast(`${spName} 培育出新性格【${res.result.newNature}】${statDetail}！`);
      } finally {
        actionBusyRef.current = false;
        setRollBusy(false);
      }
      return;
    }

    let nextServerRemaining: number | null = null;
    if (quotaAct) {
      setRollBusy(true);
      try {
        const qRes = await quota!.consume('nature_roll', 1);
        if (!qRes) {
          onToast('今日性格培育次数不足，可使用重置券补充次数哦！');
          return;
        }
        nextServerRemaining = qRes.activity.remaining;
      } finally {
        setRollBusy(false);
      }
    }

    const pool = BASIC_NATURES_12.filter((n) => n.plus !== null && n.name !== baseName);
    const picked = pool[Math.floor(Math.random() * pool.length)];
    const targetUid = sprite.uid;

    onUpdateSave((prev) => ({
      ...prev,
      pearls: prev.pearls - NATURE_ROLL_COST,
      daily: {
        ...prev.daily,
        natureAttemptsLeft: quotaAct
          ? nextServerRemaining === null
            ? prev.daily.natureAttemptsLeft
            : Math.max(0, nextServerRemaining)
          : Math.max(0, prev.daily.natureAttemptsLeft - 1),
      },
      party: prev.party.map((m) =>
        m.uid === targetUid ? { ...cloneSprite(m), nature: picked.name } : m,
      ),
    }));
    audio.playSfx('buff');
    triggerPulse();
    onToast(
      `${spName} 培育出新性格【${picked.name}】（↑${STAT_LABEL_MAP[picked.plus!]} ↓${STAT_LABEL_MAP[picked.minus!]}）！`,
    );
  };

  const handleUpgradeTier2 = async () => {
    if (rollBusy || upgradeBusy || actionBusyRef.current) return;
    if (isTier2 || isTier3) {
      onToast(`${spName} 已经是进阶性格【${curNature.name}】啦！`);
      return;
    }
    const useTonic = tonicCount > 0;
    if (!useTonic && save.pearls < NATURE_T2_COST) {
      onToast(`需要 1 瓶性格培育药剂或 ${NATURE_T2_COST.toLocaleString()} 珍珠！`);
      return;
    }

    if (authoritativeAction?.enabled) {
      actionBusyRef.current = true;
      setUpgradeBusy(true);
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionPetNatureUpgrade({ slotIndex, expectedVersion, spriteUid: sprite.uid }),
        );
        if (!res) return;
        audio.playSfx('levelUp');
        triggerPulse();
        onToast(`进阶成功！${spName} 领悟了高级性格【${res.result.newNature}】（+14% / -8%）！`);
      } finally {
        actionBusyRef.current = false;
        setUpgradeBusy(false);
      }
      return;
    }

    const chosenBase =
      curNature.plus !== null
        ? curNature.name
        : def.recommendedNature.replace('Ⅱ', '') || '固执';
    const nextName = `${chosenBase}Ⅱ`;
    const targetUid = sprite.uid;

    onUpdateSave((prev) => ({
      ...prev,
      pearls: useTonic ? prev.pearls : prev.pearls - NATURE_T2_COST,
      items: useTonic
        ? { ...prev.items, nature_tonic: Math.max(0, (prev.items.nature_tonic ?? 0) - 1) }
        : prev.items,
      party: prev.party.map((m) =>
        m.uid === targetUid ? { ...cloneSprite(m), nature: nextName } : m,
      ),
    }));
    audio.playSfx('levelUp');
    triggerPulse();
    onToast(`进阶成功！${spName} 领悟了高级性格【${nextName}】（+14% / -8%）！`);
  };

  return (
    <FlashModal
      title="性格培育"
      icon="guide"
      variant="crimson"
      onClose={onClose}
      width={862}
      height={showQuotaStrip ? 536 : 512}
      headerLeft={
        <span
          className="tabular"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '3px 10px',
            borderRadius: 999,
            background: '#220903',
            border: '1.5px solid #D98A1C',
            color: '#FFE88A',
            fontSize: 13,
            fontWeight: 900,
            whiteSpace: 'nowrap',
          }}
        >
          {isQuotaUnready && quota?.status !== 'offline' && <InlineSpinner size={13} tone="gold" />}
          <span>
            {isQuotaUnready
              ? quota?.status === 'offline'
                ? '网络波动'
                : '读取次数中…'
              : isUnlimited
                ? '今日不限次数'
                : `${effectiveLimit} 次/日 · 余 ${effectiveRemaining}`}
          </span>
        </span>
      }
      headerRight={
        <>
          <div className="flash-currency-pill">
            <PearlDot size={16} />
            <span>{save.pearls.toLocaleString()}</span>
          </div>
          <div className="flash-currency-pill">
            <PotionIcon size={16} />
            <span>药剂 ×{tonicCount}</span>
          </div>
        </>
      }
      bodyStyle={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '7px 12px 10px', overflow: 'hidden' }}
    >
      <WorkshopQuickSwitchStrip
        active="nature"
        onSwitch={onSwitchWorkshop}
        rightSlot={
          <button
            type="button"
            className={showTier3 ? 'flash-btn-primary' : 'flash-btn-secondary'}
            onClick={() => {
              audio.playSfx('click');
              setShowTier3((v) => !v);
            }}
            style={{ padding: '3px 10px', fontSize: 12.5 }}
          >
            {showTier3 ? '查看 12 基础性格' : `预览 Ⅲ 阶巅峰性格 (${ADVANCED_NATURES_T3.length})`}
          </button>
        }
      />
      <WorkshopQuotaStrip
        quota={quota}
        activityKey="nature_roll"
        onToast={onToast}
        onVoucherSuccess={(nextRem) => {
          if (nextRem !== null) {
            onUpdateSave((prev) => ({
              ...prev,
              daily: { ...prev.daily, natureAttemptsLeft: Math.max(0, nextRem) },
            }));
          }
        }}
      />
      <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 12, overflow: 'hidden' }}>
      <PartyPickerRail
        party={save.party}
        selectedUid={selectedUid}
        onSelect={setSelectedUid}
        renderSub={(sp) => (
          <span style={{ fontSize: 12, fontWeight: 900, opacity: 0.9 }}>
            性格 · {sp.nature}
          </span>
        )}
      />

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: showVoucherBar ? 5 : 7, minWidth: 0, minHeight: 0 }}>
        {/* Top Current Nature Spotlight */}
        <div
          className="flash-subcard"
          style={{
            padding: showVoucherBar ? '6px 11px' : '8px 12px',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            flexShrink: 0,
          }}
        >
          <div
            style={{
              width: showVoucherBar ? 82 : 90,
              height: showVoucherBar ? 82 : 90,
              borderRadius: 10,
              background: 'radial-gradient(circle, rgba(102,220,255,0.22), #1A0804 76%)',
              border: '2px solid #8A5216',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <SpriteArt
              speciesId={getDisplaySpeciesId(sprite)}
              isShiny={sprite.isShiny}
              size={showVoucherBar ? 76 : 84}
              className="sprite-idle"
            />
          </div>

          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 17, fontWeight: 900, color: '#FFFDF0' }}>{spName}</span>
              <div
                style={{
                  minWidth: 168,
                  transform: pulse ? 'scale(1.06)' : 'scale(1)',
                  transition: 'transform 160ms ease',
                }}
              >
                <GoldStatRow label="性格" isNature value={curNature.name} />
              </div>
              {(isTier2 || isTier3) && (
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: 5,
                    background: isTier3
                      ? 'linear-gradient(180deg, #FFE45E, #D97706)'
                      : 'linear-gradient(180deg, #E879F9, #9333EA)',
                    border: '1.5px solid #1B0904',
                    fontSize: 12,
                    fontWeight: 900,
                    color: isTier3 ? '#2B0F02' : '#FFFFFF',
                  }}
                >
                  {isTier3 ? 'Ⅲ阶巅峰' : 'Ⅱ阶强化'}
                </span>
              )}
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 14,
                marginTop: 7,
                fontSize: 14,
                fontWeight: 900,
              }}
            >
              {curNature.plus && curNature.minus ? (
                <>
                  <span style={{ color: '#4ADE80', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    <HandPaintedIcon name="chevronDown" size={15} color="#4ADE80" style={{ transform: 'rotate(180deg)' }} />
                    {STAT_LABEL_MAP[curNature.plus]} +{Math.round((curNature.plusMult - 1) * 100)}%
                  </span>
                  <span style={{ color: '#FB7185', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    <HandPaintedIcon name="chevronDown" size={15} color="#FB7185" />
                    {STAT_LABEL_MAP[curNature.minus]} -{Math.round((1 - curNature.minusMult) * 100)}%
                  </span>
                </>
              ) : (
                <span style={{ color: '#FFE4A3' }}>六维均衡 · 无增减修正</span>
              )}
              <span
                style={{
                  marginLeft: 'auto',
                  fontSize: 12.5,
                  fontWeight: 800,
                  color: '#FFE88A',
                  background: '#1C0904',
                  padding: '2px 9px',
                  borderRadius: 99,
                  border: '1.5px solid #A86416',
                }}
              >
                推荐：{def.recommendedNature}
              </span>
            </div>

            <div style={{ fontSize: 12.5, color: '#E3C89E', marginTop: 4, fontWeight: 700 }}>
              12 种初级性格不影响速度 · Ⅲ 阶巅峰（+18%/-10%）含胆小Ⅲ / 开朗Ⅲ / 保守Ⅲ / 勇敢Ⅲ！
            </div>
          </div>
        </div>

        {/* Clean 12-Nature Grid OR Tier-III Preview Grid */}
        {showTier3 ? (
          <div
            style={{
              flex: 1,
              display: 'grid',
              gridTemplateColumns: 'repeat(5, 1fr)',
              gap: 6,
              overflowY: 'auto',
              alignContent: 'start',
            }}
          >
            {ADVANCED_NATURES_T3.map((nat) => {
              const isSpd = nat.plus === 'spd' || nat.minus === 'spd';
              const active = curNature.name === nat.name;
              return (
                <div
                  key={nat.name}
                  style={{
                    padding: '6px 8px',
                    borderRadius: 7,
                    background: active
                      ? 'linear-gradient(180deg, #FFF2B2 0%, #F2B134 100%)'
                      : isSpd
                        ? 'linear-gradient(180deg, #27345E 0%, #17203D 100%)'
                        : 'linear-gradient(180deg, #421A2B 0%, #260D17 100%)',
                    border: active
                      ? '2.5px solid #1B0904'
                      : isSpd
                        ? '1.5px solid #38BDF8'
                        : '1.5px solid #C084FC',
                    color: active ? '#2B1002' : '#FFF7E8',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 3,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: 13.5, fontWeight: 900 }}>{nat.name}</span>
                    {isSpd && (
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 900,
                          padding: '0 4px',
                          borderRadius: 3,
                          background: '#38BDF8',
                          color: '#082F49',
                        }}
                      >
                        速
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 12, fontWeight: 800, display: 'flex', gap: 4 }}>
                    {nat.plus && (
                      <span style={{ color: active ? '#14532D' : '#6EE7B7' }}>
                        ↑{STAT_LABEL_MAP[nat.plus]}18%
                      </span>
                    )}
                    {nat.minus && (
                      <span style={{ color: active ? '#991B1B' : '#FDA4AF' }}>
                        ↓{STAT_LABEL_MAP[nat.minus]}10%
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            display: 'grid',
            gridTemplateColumns: 'repeat(4, 1fr)',
            gap: 5,
            alignContent: 'stretch',
          }}
        >
          {BASIC_NATURES_12.map((nat) => {
            const active = nat.name === baseName;
            const isRec = def.recommendedNature.includes(nat.name);
            return (
              <div
                key={nat.name}
                style={{
                  padding: showVoucherBar ? '3px 7px' : '4px 8px',
                  borderRadius: 7,
                  background: active
                    ? 'linear-gradient(180deg, #FFF2B2 0%, #F2B134 100%)'
                    : 'linear-gradient(180deg, #3C180E 0%, #270E07 100%)',
                  border: active
                    ? '2.5px solid #1B0904'
                    : isRec
                    ? '2px solid #FACC15'
                    : '1.5px solid #6F3B15',
                  boxShadow: active
                    ? 'inset 0 2px 0 rgba(255,255,235,0.85), 0 2px 0 #1B0904'
                    : '0 2px 0 #1B0904',
                  color: active ? '#2B1002' : '#FFF7E8',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 14, fontWeight: 900 }}>
                    {nat.name}
                    {active && isTier2 ? 'Ⅱ' : ''}
                  </span>
                  {isRec && (
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 900,
                        padding: '0 5px',
                        borderRadius: 4,
                        background: active ? '#2B1002' : '#FFD24C',
                        color: active ? '#FFE866' : '#2B1002',
                      }}
                    >
                      荐
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 12, fontWeight: 800, display: 'flex', gap: 6, marginTop: 2 }}>
                  {nat.plus && nat.minus ? (
                    <>
                      <span style={{ color: active ? '#14532D' : '#6EE7B7' }}>
                        ↑{STAT_LABEL_MAP[nat.plus]}
                      </span>
                      <span style={{ color: active ? '#991B1B' : '#FDA4AF' }}>
                        ↓{STAT_LABEL_MAP[nat.minus]}
                      </span>
                    </>
                  ) : (
                    <span style={{ color: active ? '#5C2C07' : '#D9BE94' }}>均衡无偏</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        )}

        {/* Compact Tier-III Nature Teaser Strip */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '4px 9px',
            borderRadius: 6,
            background: 'rgba(28, 12, 34, 0.78)',
            border: '1.5px solid #A855F7',
            fontSize: 12,
            fontWeight: 800,
            color: '#F3E8FF',
            overflowX: 'auto',
          }}
        >
          <span style={{ color: '#FFE878', fontWeight: 900, whiteSpace: 'nowrap' }}>Ⅲ阶预告 (+18%/-10%):</span>
          {ADVANCED_NATURES_T3.slice(-4).map((t3) => (
            <span
              key={t3.name}
              style={{
                padding: '1px 7px',
                borderRadius: 999,
                background: '#3B1854',
                border: '1px solid #D8B4FE',
                whiteSpace: 'nowrap',
              }}
            >
              {t3.name} ↑{t3.plus ? STAT_LABEL_MAP[t3.plus] : ''}
            </span>
          ))}
        </div>

        {/* Two Action Buttons */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, flexShrink: 0 }}>
          <button
            type="button"
            className="flash-btn-primary"
            disabled={rollBusy || upgradeBusy || isQuotaUnready || isExhausted}
            onClick={() => void handleRollNature()}
            style={{ padding: '7px 14px', fontSize: 13.5 }}
          >
            {rollBusy || (isQuotaUnready && quota?.status !== 'offline') ? (
              <InlineSpinner size={13} tone="ink" />
            ) : (
              <HandPaintedIcon name="refresh" size={16} />
            )}
            <span>
              {rollBusy
                ? '培育中…'
                : isQuotaUnready
                  ? getWorkshopQuotaBlockingBtnLabel(quota)
                  : isExhausted
                    ? '今日次数已用完'
                    : `随机培育性格（${NATURE_ROLL_COST} 珍珠）`}
            </span>
          </button>
          <button
            type="button"
            className="flash-btn-blue"
            disabled={isTier2 || isTier3 || rollBusy || upgradeBusy}
            onClick={() => void handleUpgradeTier2()}
            style={{ padding: '7px 14px', fontSize: 13.5 }}
          >
            <HandPaintedIcon name="sparkle" size={17} />
            <span>
              {upgradeBusy
                ? '进阶中…'
                : isTier3
                  ? '已达巅峰性格Ⅲ'
                  : isTier2
                    ? '已达进阶性格Ⅱ'
                    : tonicCount > 0
                      ? `进阶性格Ⅱ（药剂 ×1）`
                      : `进阶性格Ⅱ（${NATURE_T2_COST.toLocaleString()} 珍珠）`}
            </span>
          </button>
        </div>
      </div>
      </div>
    </FlashModal>
  );
};

// ==================== 4. CharmBoardModal（六芒星护符盘） ====================

const HEX_ANGLES = [-90, -30, 30, 90, 150, 210] as const;

export const CharmBoardModal: React.FC<HomePanelProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  initialSpriteUid,
  onSwitchWorkshop,
  onOpenCharmHunt,
}) => {
  const { sprite, selectedUid, setSelectedUid } = useSelectedPartySprite(
    save.party,
    initialSpriteUid,
  );
  const [activeSlot, setActiveSlot] = useState<number>(0);

  const ownedGrouped = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const cid of save.charmInventory) {
      if (CHARMS_BY_ID[cid]) counts[cid] = (counts[cid] ?? 0) + 1;
    }
    return Object.entries(counts).map(([id, count]) => ({ charm: CHARMS_BY_ID[id], count }));
  }, [save.charmInventory]);

  const slots = useMemo<(string | null)[]>(
    () => Array.from({ length: 6 }, (_, i) => sprite?.charms[i] ?? null),
    [sprite],
  );

  const bonusSummary = useMemo(() => {
    const flat: Partial<Record<StatKey, number>> = {};
    const pct: Partial<Record<StatKey, number>> = {};
    for (const cid of slots) {
      if (!cid) continue;
      const c = CHARMS_BY_ID[cid];
      if (!c) continue;
      flat[c.stat] = (flat[c.stat] ?? 0) + c.flatBonus;
      if (c.pctBonus) pct[c.stat] = (pct[c.stat] ?? 0) + c.pctBonus;
    }
    return STAT_META.filter((m) => (flat[m.key] ?? 0) > 0 || (pct[m.key] ?? 0) > 0).map((m) => {
      const f = flat[m.key] ?? 0;
      const p = Math.round((pct[m.key] ?? 0) * 100);
      return `${m.label} +${f}${p > 0 ? `(+${p}%)` : ''}`;
    });
  }, [slots]);

  if (!sprite) return null;

  const spName = sprite.nickname || getSpecies(sprite.speciesId).name;
  const equippedCharmId = slots[activeSlot];
  const equippedCharm = equippedCharmId ? CHARMS_BY_ID[equippedCharmId] : null;

  const handleEquipCharm = (charmId: string) => {
    const cDef = CHARMS_BY_ID[charmId];
    if (!cDef) return;
    const targetUid = sprite.uid;
    const slotIdx = activeSlot;

    onUpdateSave((prev) => {
      const inv = [...prev.charmInventory];
      const idx = inv.indexOf(charmId);
      if (idx === -1) return prev;
      inv.splice(idx, 1);

      const nextParty = prev.party.map((m) => {
        if (m.uid !== targetUid) return m;
        const copy = cloneSprite(m);
        while (copy.charms.length < 6) copy.charms.push(null);
        const old = copy.charms[slotIdx];
        if (old) inv.push(old);
        copy.charms[slotIdx] = charmId;
        return copy;
      });
      return { ...prev, charmInventory: inv, party: nextParty };
    });
    audio.playSfx('buff');
    onToast(`已在第 ${slotIdx + 1} 槽镶嵌【${cDef.name}】！`);
  };

  const handleUnequipSlot = (slotIdx: number) => {
    const cid = slots[slotIdx];
    if (!cid) return;
    const targetUid = sprite.uid;
    onUpdateSave((prev) => {
      const inv = [...prev.charmInventory, cid];
      const nextParty = prev.party.map((m) => {
        if (m.uid !== targetUid) return m;
        const copy = cloneSprite(m);
        copy.charms[slotIdx] = null;
        return copy;
      });
      return { ...prev, charmInventory: inv, party: nextParty };
    });
    audio.playSfx('click');
    onToast(`已卸下【${CHARMS_BY_ID[cid]?.name ?? '护符'}】，放回护符袋！`);
  };

  const handleBuyCharm = (charmId: string) => {
    const cDef = CHARMS_BY_ID[charmId];
    if (!cDef) return;
    if (save.pearls < cDef.pricePearls) {
      onToast(`珍珠不足！购买【${cDef.name}】需要 ${cDef.pricePearls.toLocaleString()} 珍珠。`);
      return;
    }
    const autoEquip = !slots[activeSlot];
    const targetUid = sprite.uid;
    const slotIdx = activeSlot;

    onUpdateSave((prev) => {
      if (autoEquip) {
        const nextParty = prev.party.map((m) => {
          if (m.uid !== targetUid) return m;
          const copy = cloneSprite(m);
          while (copy.charms.length < 6) copy.charms.push(null);
          copy.charms[slotIdx] = charmId;
          return copy;
        });
        return { ...prev, pearls: prev.pearls - cDef.pricePearls, party: nextParty };
      }
      return {
        ...prev,
        pearls: prev.pearls - cDef.pricePearls,
        charmInventory: [...prev.charmInventory, charmId],
      };
    });
    audio.playSfx('coin');
    onToast(
      autoEquip
        ? `购入并自动镶嵌【${cDef.name}】到第 ${slotIdx + 1} 槽！`
        : `购入【${cDef.name}】，已收入护符袋！`,
    );
  };

  const triA = [0, 2, 4]
    .map((i) => {
      const p = polarToCartesian(150, 150, 108, HEX_ANGLES[i]);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');
  const triB = [1, 3, 5]
    .map((i) => {
      const p = polarToCartesian(150, 150, 108, HEX_ANGLES[i]);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <FlashModal
      title="六芒星护符盘"
      icon="challenge"
      variant="crimson"
      onClose={onClose}
      width={868}
      height={510}
      headerRight={
        <div className="flash-currency-pill">
          <PearlDot size={16} />
          <span>{save.pearls.toLocaleString()}</span>
        </div>
      }
      bodyStyle={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '8px 12px 11px', overflow: 'hidden' }}
    >
      <WorkshopQuickSwitchStrip
        active="charm"
        onSwitch={onSwitchWorkshop}
        rightSlot={
          onOpenCharmHunt ? (
            <button
              type="button"
              className="sn-btn-slant"
              onClick={() => {
                audio.playSfx('click');
                onOpenCharmHunt();
              }}
              style={{ padding: '3px 14px', fontSize: 13, minHeight: 26 }}
            >
              前往护符三阶探险 →
            </button>
          ) : undefined
        }
      />
      <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 12, overflow: 'hidden' }}>
      <PartyPickerRail
        party={save.party}
        selectedUid={selectedUid}
        onSelect={setSelectedUid}
        renderSub={(sp) => {
          const filled = sp.charms.filter(Boolean).length;
          return (
            <span style={{ fontSize: 12, fontWeight: 800, opacity: 0.9 }} className="tabular">
              护符 {filled} / 6
            </span>
          );
        }}
      />

      {/* Center Glowing Hexagram Constellation */}
      <div
        className="flash-subcard"
        style={{
          width: 326,
          flexShrink: 0,
          padding: 10,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
          background:
            'radial-gradient(circle at 50% 45%, #2D1F4A 0%, #1C0D26 52%, #190905 100%)',
        }}
      >
        <div style={{ fontSize: 13.5, fontWeight: 900, color: '#FFE899' }}>
          {spName} 的六芒星法阵（点选星槽）
        </div>

        <div style={{ position: 'relative', width: 300, height: 300 }}>
          <svg
            width="300"
            height="300"
            viewBox="0 0 300 300"
            style={{ position: 'absolute', inset: 0 }}
            aria-hidden="true"
          >
            <circle cx="150" cy="150" r="126" fill="none" stroke="rgba(255,216,102,0.34)" strokeWidth="2" />
            <circle
              cx="150"
              cy="150"
              r="112"
              fill="rgba(76, 46, 128, 0.22)"
              stroke="#F7C948"
              strokeWidth="2.4"
              strokeDasharray="6 4"
            />
            <polygon
              points={triA}
              fill="rgba(255, 210, 76, 0.08)"
              stroke="#FFD24C"
              strokeWidth="2.8"
              strokeLinejoin="round"
            />
            <polygon
              points={triB}
              fill="rgba(96, 200, 255, 0.08)"
              stroke="#7CE3FF"
              strokeWidth="2.8"
              strokeLinejoin="round"
            />
            <circle cx="150" cy="150" r="68" fill="rgba(22, 10, 34, 0.72)" stroke="#E6931B" strokeWidth="2.5" />
          </svg>

          {/* Center sprite */}
          <div
            style={{
              position: 'absolute',
              left: '50%',
              top: '50%',
              transform: 'translate(-50%, -50%)',
              pointerEvents: 'none',
            }}
          >
            <SpriteArt
              speciesId={getDisplaySpeciesId(sprite)}
              isShiny={sprite.isShiny}
              size={132}
              className="sprite-idle"
            />
          </div>

          {/* 6 Clickable Glowing Socket Nodes */}
          {HEX_ANGLES.map((deg, idx) => {
            const p = polarToCartesian(150, 150, 108, deg);
            const cid = slots[idx];
            const charm = cid ? CHARMS_BY_ID[cid] : null;
            const isSel = idx === activeSlot;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  audio.playSfx('click');
                  setActiveSlot(idx);
                }}
                title={charm ? `${charm.name}（点击查看/更换）` : `第 ${idx + 1} 槽（空）`}
                style={{
                  position: 'absolute',
                  left: p.x - 28,
                  top: p.y - 28,
                  width: 56,
                  height: 56,
                  borderRadius: '50%',
                  background: charm
                    ? `radial-gradient(circle at 35% 30%, #FFFFFF 0%, ${charm.color} 46%, #1D0B06 100%)`
                    : 'radial-gradient(circle, #3F2458 0%, #1B0E28 100%)',
                  border: isSel ? '3.5px solid #FFE85E' : '2.5px solid #1B0904',
                  boxShadow: isSel
                    ? '0 0 16px #FFE85E, 0 3px 0 #1B0904'
                    : charm
                    ? `0 0 10px ${charm.color}, 0 3px 0 #1B0904`
                    : 'inset 0 2px 6px rgba(0,0,0,0.7)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#FFFDF5',
                  fontWeight: 900,
                  fontSize: 12,
                  lineHeight: 1.1,
                  transition: 'transform 80ms ease, box-shadow 80ms ease',
                }}
              >
                {charm ? (
                  <>
                    <span className="stroke-text">{STAT_LABEL_MAP[charm.stat]}</span>
                    <span style={{ fontSize: 12 }} className="stroke-text tabular">
                      +{charm.flatBonus}
                    </span>
                  </>
                ) : (
                  <span style={{ color: '#D8B4FE', fontSize: 13 }}>槽{idx + 1}</span>
                )}
              </button>
            );
          })}
        </div>

        {/* Live Total Bonus Strip */}
        <div
          className="flash-inset"
          style={{
            width: '100%',
            padding: '7px 10px',
            fontSize: 12.5,
            fontWeight: 800,
            color: bonusSummary.length > 0 ? '#FFE88A' : '#D5B992',
            textAlign: 'center',
            lineHeight: 1.35,
          }}
        >
          {bonusSummary.length > 0
            ? `已生效：${bonusSummary.join(' · ')}`
            : '镶嵌护符即可实时提升精灵六维面板！'}
        </div>
      </div>

      {/* Right Column: Selected Slot + Owned Inventory + 1-Click Shop */}
      <div
        className="flash-subcard"
        style={{
          flex: 1,
          minWidth: 0,
          padding: 10,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          overflow: 'hidden',
        }}
      >
        {/* Active slot banner */}
        <div
          className="parchment-box"
          style={{
            padding: '7px 10px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexShrink: 0,
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 900 }}>
            第 {activeSlot + 1} 槽：
            {equippedCharm ? (
              <span style={{ color: '#7C2D12' }}>
                {equippedCharm.name}（{STAT_LABEL_MAP[equippedCharm.stat]} +{equippedCharm.flatBonus}
                {equippedCharm.pctBonus ? ` / +${Math.round(equippedCharm.pctBonus * 100)}%` : ''}）
              </span>
            ) : (
              <span style={{ color: '#633410' }}>空槽 · 点击下方镶嵌或购买</span>
            )}
          </div>
          {equippedCharm && (
            <button
              type="button"
              className="flash-btn-danger"
              onClick={() => handleUnequipSlot(activeSlot)}
              style={{ padding: '4px 10px', fontSize: 12, flexShrink: 0 }}
            >
              卸下
            </button>
          )}
        </div>

        <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, paddingRight: 2 }}>
          {/* Owned Charms */}
          <div>
            <div style={{ fontSize: 12.5, fontWeight: 900, color: '#86EFAC', marginBottom: 5 }}>
              护符袋（已拥有 {save.charmInventory.length} 枚）
            </div>
            {ownedGrouped.length === 0 ? (
              <div
                className="flash-inset"
                style={{ padding: '8px 10px', fontSize: 12.5, color: '#D5B992' }}
              >
                护符袋空空的，可以直接在下方一键购入护符！
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {ownedGrouped.map(({ charm, count }) => (
                  <div
                    key={charm.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '6px 9px',
                      borderRadius: 6,
                      background: '#220C06',
                      border: `1.5px solid ${charm.color}`,
                    }}
                  >
                    <span
                      style={{
                        width: 14,
                        height: 14,
                        borderRadius: '50%',
                        background: charm.color,
                        border: '1.5px solid #1B0904',
                        flexShrink: 0,
                      }}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 900 }}>
                        {charm.name} <span style={{ color: '#FFE88A' }}>×{count}</span>
                      </div>
                      <div style={{ fontSize: 12, color: '#D9BE94' }}>
                        {charm.rarity} · {STAT_LABEL_MAP[charm.stat]} +{charm.flatBonus}
                        {charm.pctBonus ? ` · +${Math.round(charm.pctBonus * 100)}%` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="flash-btn-green"
                      onClick={() => handleEquipCharm(charm.id)}
                      style={{ padding: '4px 10px', fontSize: 12.5 }}
                    >
                      镶嵌
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 1-Click Buy Charms */}
          <div>
            <div style={{ fontSize: 12.5, fontWeight: 900, color: '#FFE499', marginBottom: 5 }}>
              护符商店（空槽购买自动镶嵌！）
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {CHARMS.map((charm) => {
                const canAfford = save.pearls >= charm.pricePearls;
                return (
                  <div
                    key={charm.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '6px 9px',
                      borderRadius: 6,
                      background: '#2B1008',
                      border: '1.5px solid #6E3A14',
                    }}
                  >
                    <span
                      style={{
                        width: 14,
                        height: 14,
                        borderRadius: '50%',
                        background: charm.color,
                        border: '1.5px solid #1B0904',
                        flexShrink: 0,
                      }}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 900, display: 'flex', gap: 5, alignItems: 'center' }}>
                        <span>{charm.name}</span>
                        <span
                          style={{
                            fontSize: 12,
                            color:
                              charm.rarity === '优秀'
                                ? '#FACC15'
                                : charm.rarity === '良好'
                                ? '#67E8F9'
                                : '#D5B992',
                          }}
                        >
                          [{charm.rarity}]
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: '#D9BE94' }}>
                        {STAT_LABEL_MAP[charm.stat]} +{charm.flatBonus}
                        {charm.pctBonus ? ` · +${Math.round(charm.pctBonus * 100)}%` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="flash-btn-primary"
                      disabled={!canAfford}
                      onClick={() => handleBuyCharm(charm.id)}
                      style={{ padding: '4px 10px', fontSize: 12 }}
                    >
                      <PearlDot size={12} />
                      <span className="tabular">{charm.pricePearls.toLocaleString()}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
      </div>
    </FlashModal>
  );
};

// ==================== 5. BreedingModal（双树桩孵蛋室） ====================

const WoodStump: React.FC<{
  label: string;
  sprite: SpriteInstance | null;
  active: boolean;
  onClick: () => void;
}> = ({ label, sprite, active, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    style={{
      width: 152,
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      gap: 4,
      padding: '8px 6px 6px',
      borderRadius: 10,
      background: active ? 'rgba(255, 224, 102, 0.16)' : 'rgba(22, 10, 5, 0.35)',
      border: active ? '2.5px solid #FFE85E' : '2px solid #754018',
      transition: 'transform 80ms ease, border-color 80ms ease',
    }}
  >
    <div style={{ height: 78, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {sprite ? (
        <SpriteArt
          speciesId={getDisplaySpeciesId(sprite)}
          isShiny={sprite.isShiny}
          size={74}
          className="sprite-idle"
        />
      ) : (
        <span style={{ fontSize: 13, fontWeight: 900, color: '#FFE4A3' }}>点击选精灵</span>
      )}
    </div>
    {/* Cozy warm wooden tree stump SVG */}
    <svg width="118" height="36" viewBox="0 0 118 36" aria-hidden="true">
      <path
        d="M16 12 L102 12 L112 32 C92 36 26 36 6 32 Z"
        fill="#7C431C"
        stroke="#1B0904"
        strokeWidth="2.8"
        strokeLinejoin="round"
      />
      <path d="M34 15 L30 31 M58 16 L58 32 M84 15 L89 31" stroke="#4F260B" strokeWidth="2.2" />
      <ellipse cx="59" cy="12" rx="44" ry="9" fill="#E8B872" stroke="#1B0904" strokeWidth="2.6" />
      <ellipse cx="59" cy="12" rx="31" ry="5.5" fill="none" stroke="#B67B38" strokeWidth="1.6" />
      <ellipse cx="59" cy="12" rx="16" ry="2.8" fill="none" stroke="#B67B38" strokeWidth="1.4" />
    </svg>
    <div style={{ fontSize: 12.5, fontWeight: 900, color: '#FFF6D8' }}>
      {sprite ? `${sprite.nickname || getSpecies(sprite.speciesId).name} Lv.${sprite.level}` : label}
    </div>
  </button>
);

export const BreedingModal: React.FC<HomePanelProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  onSwitchWorkshop,
  quota,
  isAuthenticated,
}) => {
  const useServerTimers = Boolean(isAuthenticated || (quota && quota.status !== 'guest'));
  const allSprites = useMemo(() => [...save.party, ...save.storage], [save.party, save.storage]);
  const [parentAUid, setParentAUid] = useState<string>('');
  const [parentBUid, setParentBUid] = useState<string>('');
  const [pickingSlot, setPickingSlot] = useState<'A' | 'B' | null>(null);
  const [hatchedBanner, setHatchedBanner] = useState<{
    sprite: SpriteInstance;
    dest: 'party' | 'storage';
  } | null>(null);
  const [serverTimers, setServerTimers] = useState<
    Record<string, { startedAtMs: number; readyAtMs: number }>
  >({});
  const [timersLoaded, setTimersLoaded] = useState<boolean>(() => !useServerTimers);
  const [timersError, setTimersError] = useState<boolean>(false);
  const [timerRetryNonce, setTimerRetryNonce] = useState<number>(0);
  const [nowTickMs, setNowTickMs] = useState<number>(() => getAuthoritativeIslandClock().serverTime);
  const [breedBusy, setBreedBusy] = useState<boolean>(false);
  const [busyEggUid, setBusyEggUid] = useState<string | null>(null);

  const eggsRef = useRef(save.eggs);
  eggsRef.current = save.eggs;
  const clockAnchorRef = useRef<{ serverTimeMs: number; monoMs: number } | null>(null);

  const getServerNowMs = (): number => {
    const islandClock = getAuthoritativeIslandClock();
    if (islandClock.authoritative) {
      return islandClock.serverTime;
    }
    const anchor = clockAnchorRef.current;
    if (anchor) {
      const elapsed = Math.max(0, readWorkshopMonotonicMs() - anchor.monoMs);
      return Math.round(anchor.serverTimeMs + elapsed);
    }
    return Date.now();
  };

  // Hydrate authoritative server egg_hatch timers & auto-register legacy growing eggs
  useEffect(() => {
    if (!useServerTimers) {
      setServerTimers({});
      setTimersLoaded(true);
      setTimersError(false);
      return;
    }

    let cancelled = false;
    setTimersError(false);

    const loadTimers = async () => {
      try {
        const res = await fetchServerTimers(save.slotIndex, 'egg_hatch');
        if (cancelled) return;
        clockAnchorRef.current = {
          serverTimeMs: res.serverTime,
          monoMs: readWorkshopMonotonicMs(),
        };
        setNowTickMs(res.serverTime);

        const map: Record<string, { startedAtMs: number; readyAtMs: number }> = {};
        for (const t of res.timers) {
          if (t.claimedAt === null) {
            map[t.refKey] = { startedAtMs: t.startedAtMs, readyAtMs: t.readyAtMs };
          }
        }

        // Auto-register any existing growing egg from an older save so claimServerTimer succeeds when mature
        const missingGrowingEggs = eggsRef.current.filter(
          (egg) => !map[egg.uid] && egg.progress < egg.maxProgress,
        );
        for (const egg of missingGrowingEggs) {
          if (cancelled) return;
          try {
            const started = await startServerTimer({
              slotIndex: save.slotIndex,
              kind: 'egg_hatch',
              refKey: egg.uid,
              durationMs: Math.max(12_000, egg.maxProgress * 1000),
              meta: { speciesId: egg.speciesId },
            });
            if (cancelled) return;
            clockAnchorRef.current = {
              serverTimeMs: started.serverTime,
              monoMs: readWorkshopMonotonicMs(),
            };
            setNowTickMs(started.serverTime);
            map[egg.uid] = {
              startedAtMs: started.timer.startedAtMs,
              readyAtMs: started.timer.readyAtMs,
            };
          } catch {
            // Keep loading remaining eggs gracefully
          }
        }

        if (!cancelled) {
          setServerTimers(map);
          setTimersLoaded(true);
          setTimersError(false);
        }
      } catch (err) {
        if (cancelled) return;
        if (isApiError(err) && err.status === 401) {
          setTimersLoaded(true);
          setTimersError(false);
          return;
        }
        setTimersLoaded(true);
        setTimersError(true);
      }
    };

    void loadTimers();
    return () => {
      cancelled = true;
    };
  }, [useServerTimers, save.slotIndex, save.eggs.length, timerRetryNonce]);

  // Smooth 1-second authoritative server countdown ticker in server mode
  const hasAnyEgg = save.eggs.length > 0;
  useEffect(() => {
    if (!useServerTimers || !hasAnyEgg) return;
    setNowTickMs(getServerNowMs());
    const id = window.setInterval(() => {
      setNowTickMs(getServerNowMs());
    }, 1000);
    return () => window.clearInterval(id);
  }, [useServerTimers, hasAnyEgg]);

  // Gentle 1-second local egg incubation ticker in guest mode while open
  const hasGrowingEgg = save.eggs.some((e) => e.progress < e.maxProgress);
  useEffect(() => {
    if (useServerTimers || !hasGrowingEgg) return;
    const id = window.setInterval(() => {
      onUpdateSave((prev) => {
        if (!prev.eggs.some((e) => e.progress < e.maxProgress)) return prev;
        return {
          ...prev,
          eggs: prev.eggs.map((e) =>
            e.progress < e.maxProgress ? { ...e, progress: Math.min(e.maxProgress, e.progress + 1) } : e,
          ),
        };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [useServerTimers, hasGrowingEgg, onUpdateSave]);

  const parentA = allSprites.find((s) => s.uid === parentAUid) ?? null;
  const parentB = allSprites.find((s) => s.uid === parentBUid) ?? null;

  const matchedRecipe = useMemo<BreedingRecipe | null>(() => {
    if (!parentA || !parentB) return null;
    for (const r of BREEDING_RECIPES) {
      const aMatch =
        (parentA.speciesId === r.parentA && parentB.speciesId === r.parentB) ||
        (parentA.speciesId === r.parentB && parentB.speciesId === r.parentA);
      if (aMatch && parentA.level >= r.minLevel && parentB.level >= r.minLevel) {
        return r;
      }
    }
    return null;
  }, [parentA, parentB]);

  const canGenericBreed =
    parentA !== null &&
    parentB !== null &&
    parentA.uid !== parentB.uid &&
    parentA.level >= 20 &&
    parentB.level >= 20 &&
    (matchedRecipe !== null ||
      getSpecies(parentA.speciesId).baseStageId === getSpecies(parentB.speciesId).baseStageId);

  const slotsFull = save.eggs.length >= MAX_INCUBATOR_SLOTS;
  const voucherBalance = quota?.state?.voucherBalance;

  const handleBreed = async () => {
    if (breedBusy) return;
    if (!parentA || !parentB) {
      onToast('请先在左右两座树桩上各选一只 Lv.20+ 的精灵！');
      return;
    }
    if (parentA.uid === parentB.uid) {
      onToast('需要两只不同的精灵才能共鸣产蛋哦！');
      return;
    }
    if (slotsFull) {
      onToast('3 个孵蛋槽已满，先孵化一颗精灵蛋吧！');
      return;
    }
    if (!canGenericBreed) {
      onToast('请选择配方组合或同一进化链的 Lv.20+ 双亲精灵！');
      return;
    }
    if (save.pearls < BREED_FEE_PEARLS) {
      onToast(`珍珠不足！共鸣产蛋需要 ${BREED_FEE_PEARLS.toLocaleString()} 珍珠。`);
      return;
    }

    const resultSpeciesId = matchedRecipe
      ? matchedRecipe.resultSpeciesId
      : getSpecies(parentA.speciesId).baseStageId;
    const shinyChance = matchedRecipe ? matchedRecipe.shinyBonusChance : 0.18;
    const minIvFloor = matchedRecipe ? (matchedRecipe.id === 'breed_dragon' ? 24 : 20) : 16;
    const guaranteedShiny = Math.random() < shinyChance;
    const label = matchedRecipe
      ? matchedRecipe.resultLabel
      : `${getSpecies(resultSpeciesId).name} 精灵蛋`;

    const newEgg: EggInstance = {
      uid: makeUid('egg'),
      recipeId: matchedRecipe?.id ?? 'generic',
      speciesId: resultSpeciesId,
      label,
      progress: 0,
      maxProgress: EGG_HATCH_SECONDS,
      guaranteedShiny,
      minIvFloor,
      createdAt: new Date().toISOString(),
    };

    if (useServerTimers) {
      setBreedBusy(true);
      try {
        const started = await startServerTimer({
          slotIndex: save.slotIndex,
          kind: 'egg_hatch',
          refKey: newEgg.uid,
          durationMs: EGG_HATCH_SECONDS * 1000,
          meta: { speciesId: resultSpeciesId },
        });
        clockAnchorRef.current = {
          serverTimeMs: started.serverTime,
          monoMs: readWorkshopMonotonicMs(),
        };
        setNowTickMs(started.serverTime);
        setServerTimers((prev) => ({
          ...prev,
          [newEgg.uid]: {
            startedAtMs: started.timer.startedAtMs,
            readyAtMs: started.timer.readyAtMs,
          },
        }));
      } catch (err) {
        audio.playSfx('errorBuzz');
        onToast(
          isApiError(err) ? err.message : '网络开小差啦，暂时没能开始孵蛋，请稍后再试！',
        );
        return;
      } finally {
        setBreedBusy(false);
      }
    }

    onUpdateSave((prev) => ({
      ...prev,
      pearls: prev.pearls - BREED_FEE_PEARLS,
      eggs: [...prev.eggs, newEgg],
    }));
    audio.playSfx('heartPop');
    onToast(`树桩共鸣成功！获得了【${label}】，已放入暖巢孵蛋槽！`);
  };

  const handleSpeedUp = async (eggUid: string) => {
    if (!useServerTimers || busyEggUid !== null) return;
    setBusyEggUid(eggUid);
    try {
      const res = await speedupServerTimer({
        slotIndex: save.slotIndex,
        kind: 'egg_hatch',
        refKey: eggUid,
      });
      clockAnchorRef.current = {
        serverTimeMs: res.serverTime,
        monoMs: readWorkshopMonotonicMs(),
      };
      setNowTickMs(res.serverTime);
      setServerTimers((prev) => ({
        ...prev,
        [eggUid]: {
          startedAtMs: res.timer.startedAtMs,
          readyAtMs: res.timer.readyAtMs,
        },
      }));
      onUpdateSave((prev) => ({
        ...prev,
        eggs: prev.eggs.map((e) => (e.uid === eggUid ? { ...e, progress: e.maxProgress } : e)),
      }));
      void quota?.refresh?.();
      audio.playSfx('buff');
      onToast('消耗 1 张重置券完成暖风加速！精灵蛋正在轻轻晃动，快点击破壳而出吧！');
    } catch (err) {
      if (isApiError(err) && err.code === 'INSUFFICIENT_VOUCHERS') {
        audio.playSfx('errorBuzz');
        onToast('活动重置券不足！等待自然孵化完成即可免费破壳哦～');
        return;
      }
      if (isApiError(err) && err.code === 'TIMER_ALREADY_READY') {
        const nowMs = getServerNowMs();
        setServerTimers((prev) => ({
          ...prev,
          [eggUid]: {
            startedAtMs: prev[eggUid]?.startedAtMs ?? nowMs,
            readyAtMs: nowMs,
          },
        }));
        onToast('精灵蛋已经孵化成熟啦，无需消耗重置券，直接点击破壳而出吧！');
        return;
      }
      audio.playSfx('errorBuzz');
      onToast(
        isApiError(err) ? err.message : '网络开小差啦，稍后再试或等待自然孵化吧！',
      );
    } finally {
      setBusyEggUid(null);
    }
  };

  const handleHatch = async (egg: EggInstance) => {
    if (busyEggUid !== null) return;

    if (useServerTimers) {
      setBusyEggUid(egg.uid);
      try {
        const claimed = await claimServerTimer({
          slotIndex: save.slotIndex,
          kind: 'egg_hatch',
          refKey: egg.uid,
        });
        clockAnchorRef.current = {
          serverTimeMs: claimed.serverTime,
          monoMs: readWorkshopMonotonicMs(),
        };
        setNowTickMs(claimed.serverTime);
      } catch (err) {
        if (isApiError(err) && err.code === 'TIMER_NOT_READY') {
          const remMs = Math.max(1000, err.remainingMs ?? 1000);
          const waitSec = Math.ceil(remMs / 1000);
          const nowMs = getServerNowMs();
          setServerTimers((prev) => ({
            ...prev,
            [egg.uid]: {
              startedAtMs: prev[egg.uid]?.startedAtMs ?? nowMs - EGG_HATCH_SECONDS * 1000 + remMs,
              readyAtMs: nowMs + remMs,
            },
          }));
          audio.playSfx('errorBuzz');
          onToast(`精灵蛋还在温暖孵化中，再等约 ${waitSec} 秒就能破壳啦！`);
          return;
        }
        if (isApiError(err) && err.code === 'TIMER_ALREADY_CLAIMED') {
          audio.playSfx('errorBuzz');
          onToast('这颗精灵蛋已经破壳过啦！');
          return;
        }
        const isLegacyReadyFallback =
          isApiError(err) && err.code === 'TIMER_NOT_FOUND' && egg.progress >= egg.maxProgress;
        if (!isLegacyReadyFallback) {
          audio.playSfx('errorBuzz');
          onToast(
            isApiError(err) ? err.message : '网络开小差啦，暂时没能打开蛋壳，请稍后再试！',
          );
          return;
        }
      } finally {
        setBusyEggUid(null);
      }

      setServerTimers((prev) => {
        if (!(egg.uid in prev)) return prev;
        const next = { ...prev };
        delete next[egg.uid];
        return next;
      });
    } else if (egg.progress < egg.maxProgress) {
      audio.playSfx('errorBuzz');
      onToast(`精灵蛋还在自然孵化中，约 ${Math.max(1, egg.maxProgress - egg.progress)} 秒后破壳！`);
      return;
    }

    const newborn = createSpriteInstance(egg.speciesId, 5, {
      isShiny: egg.guaranteedShiny,
      minIv: egg.minIvFloor,
      maxIv: 31,
      caughtMap: '我的小屋 · 孵蛋室',
    });
    const goesToParty = save.party.length < MAX_PARTY_SIZE;

    onUpdateSave((prev) => {
      const toParty = prev.party.length < MAX_PARTY_SIZE;
      const nextSeen = prev.seenSpecies.includes(newborn.speciesId)
        ? prev.seenSpecies
        : [...prev.seenSpecies, newborn.speciesId];
      const nextCaught = prev.caughtSpecies.includes(newborn.speciesId)
        ? prev.caughtSpecies
        : [...prev.caughtSpecies, newborn.speciesId];
      return {
        ...prev,
        eggs: prev.eggs.filter((e) => e.uid !== egg.uid),
        party: toParty ? [...prev.party, newborn] : prev.party,
        storage: toParty ? prev.storage : [...prev.storage, newborn],
        seenSpecies: nextSeen,
        caughtSpecies: nextCaught,
      };
    });

    audio.playSfx('evolve');
    setHatchedBanner({ sprite: newborn, dest: goesToParty ? 'party' : 'storage' });
    const spName = getSpecies(newborn.speciesId).name;
    onToast(
      goesToParty
        ? `破壳啦！${newborn.isShiny ? '【异色五品】' : ''}${spName} 已加入随身队伍！`
        : `破壳啦！随身队伍已满 6/6，${spName} 已送入精灵仓库！`,
    );
  };

  const findRecipePair = (r: BreedingRecipe): [SpriteInstance, SpriteInstance] | null => {
    const first = allSprites.find((s) => s.speciesId === r.parentA && s.level >= r.minLevel);
    if (!first) return null;
    const second = allSprites.find(
      (s) => s.uid !== first.uid && s.speciesId === r.parentB && s.level >= r.minLevel,
    );
    return second ? [first, second] : null;
  };

  return (
    <FlashModal
      title="双树桩孵蛋室"
      icon="egg"
      variant="wood_spring"
      backdropImage="./assets/maps/bg_breed_meadow.jpg"
      backdropScrim="rgba(14, 34, 16, 0.22)"
      onClose={onClose}
      width={872}
      height={512}
      headerRight={
        <>
          <div className="flash-currency-pill">
            <PearlDot size={16} />
            <span>{save.pearls.toLocaleString()}</span>
          </div>
          <div className="flash-currency-pill">
            <span>蛋槽 {save.eggs.length}/{MAX_INCUBATOR_SLOTS}</span>
          </div>
        </>
      }
      bodyStyle={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '8px 12px 11px', overflow: 'hidden' }}
    >
      <WorkshopQuickSwitchStrip active="breed" onSwitch={onSwitchWorkshop} />
      <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 12, overflow: 'hidden' }}>
      {/* Left/Center: Cozy Twin Tree Stumps + Recipes / Picker */}
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {/* Twin Stumps Stage: Male ♂ left (~20%), Egg Nest center (50%), Female ♀ right (~80%) */}
        <div
          className="flash-subcard"
          style={{
            padding: '8px 12px',
            background: 'rgba(20, 48, 22, 0.36)',
            borderColor: '#A7DF72',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr auto 1fr',
              alignItems: 'center',
              justifyItems: 'center',
              gap: 8,
            }}
          >
            <div style={{ justifySelf: 'start', paddingLeft: '4%', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
              <span
                style={{
                  padding: '1px 8px',
                  borderRadius: 999,
                  background: '#0369A1',
                  border: '1.5px solid #1B0904',
                  color: '#E0F2FE',
                  fontSize: 11.5,
                  fontWeight: 900,
                }}
              >
                ♂ 雄性亲代
              </span>
              <WoodStump
                label="♂ 左树桩（亲代 A）"
                sprite={parentA}
                active={pickingSlot === 'A'}
                onClick={() => {
                  audio.playSfx('click');
                  setPickingSlot((prev) => (prev === 'A' ? null : 'A'));
                }}
              />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5 }}>
              <div
                style={{
                  width: 52,
                  height: 52,
                  borderRadius: '50%',
                  background: canGenericBreed
                    ? 'radial-gradient(circle, #FFE88A 0%, #FF70A6 68%, #D91E63 100%)'
                    : 'rgba(38, 20, 10, 0.85)',
                  border: '2.5px solid #1B0904',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: canGenericBreed ? '0 0 16px rgba(255,224,102,0.85)' : undefined,
                }}
                title="暖巢蛋窝"
              >
                <HandPaintedIcon name="heart" size={24} color={canGenericBreed ? '#FFFDF5' : '#FBCFE8'} />
              </div>
              <button
                type="button"
                className="sn-btn-slant"
                disabled={!canGenericBreed || slotsFull || breedBusy}
                onClick={() => void handleBreed()}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 5,
                  padding: '6px 14px',
                  fontSize: 13.5,
                }}
              >
                {breedBusy && <InlineSpinner size={13} tone="ink" />}
                <span>{breedBusy ? '产蛋中…' : '共鸣产蛋'}</span>
              </button>
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 900,
                  color: '#FFF6C8',
                  background: 'rgba(27,9,4,0.72)',
                  padding: '1px 7px',
                  borderRadius: 999,
                }}
                className="tabular"
              >
                {BREED_FEE_PEARLS.toLocaleString()} 珍珠
              </span>
            </div>

            <div style={{ justifySelf: 'end', paddingRight: '4%', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
              <span
                style={{
                  padding: '1px 8px',
                  borderRadius: 999,
                  background: '#BE185D',
                  border: '1.5px solid #1B0904',
                  color: '#FCE7F3',
                  fontSize: 11.5,
                  fontWeight: 900,
                }}
              >
                ♀ 雌性亲代
              </span>
              <WoodStump
                label="♀ 右树桩（亲代 B）"
                sprite={parentB}
                active={pickingSlot === 'B'}
                onClick={() => {
                  audio.playSfx('click');
                  setPickingSlot((prev) => (prev === 'B' ? null : 'B'));
                }}
              />
            </div>
          </div>

          <div
            className="parchment-box"
            style={{
              padding: '6px 10px',
              fontSize: 12.5,
              fontWeight: 800,
              textAlign: 'center',
            }}
          >
            {matchedRecipe
              ? `配方共鸣：${matchedRecipe.resultLabel}（异色几率 ${Math.round(matchedRecipe.shinyBonusChance * 100)}%）`
              : canGenericBreed && parentA
              ? `同系共鸣：可孕育【${getSpecies(getSpecies(parentA.speciesId).baseStageId).name}】高个体精灵蛋！`
              : '点击两座木桩挑选 Lv.20+ 同系精灵，或直接从下方谱系一键上桩！'}
          </div>
        </div>

        {/* Inline Picker OR Recipe Book */}
        <div
          className="flash-inset"
          style={{
            flex: 1,
            padding: 9,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          {pickingSlot ? (
            <>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 2,
                }}
              >
                <span style={{ fontSize: 13, fontWeight: 900, color: '#FFE866' }}>
                  为{pickingSlot === 'A' ? '左树桩 A' : '右树桩 B'} 选择精灵（需 Lv.20+）
                </span>
                <button
                  type="button"
                  className="flash-btn-secondary"
                  onClick={() => setPickingSlot(null)}
                  style={{ padding: '3px 10px', fontSize: 12 }}
                >
                  看配方谱系
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                {allSprites.map((sp) => {
                  const tooLow = sp.level < 20;
                  const usedOther =
                    (pickingSlot === 'A' && sp.uid === parentBUid) ||
                    (pickingSlot === 'B' && sp.uid === parentAUid);
                  return (
                    <button
                      key={sp.uid}
                      type="button"
                      disabled={tooLow || usedOther}
                      onClick={() => {
                        audio.playSfx('click');
                        if (pickingSlot === 'A') setParentAUid(sp.uid);
                        else setParentBUid(sp.uid);
                        setPickingSlot(null);
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '5px 7px',
                        borderRadius: 6,
                        background: '#33150C',
                        border: '1.5px solid #8A4F1A',
                        opacity: tooLow || usedOther ? 0.45 : 1,
                        textAlign: 'left',
                      }}
                    >
                      <SpriteArt speciesId={getDisplaySpeciesId(sp)} isShiny={sp.isShiny} size={32} />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 900, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {sp.nickname || getSpecies(sp.speciesId).name}
                        </div>
                        <div style={{ fontSize: 12, color: tooLow ? '#FDA4AF' : '#FFE4A3' }} className="tabular">
                          Lv.{sp.level} {usedOther ? '已上桩' : ''}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <div style={{ fontSize: 13, fontWeight: 900, color: '#FFE499' }}>
                双树桩繁育谱系（共 {BREEDING_RECIPES.length} 条）
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                {BREEDING_RECIPES.map((r) => {
                  const pair = findRecipePair(r);
                  const nameA = getSpecies(r.parentA).name;
                  const nameB = getSpecies(r.parentB).name;
                  const resName = getSpecies(r.resultSpeciesId).name;
                  return (
                    <div
                      key={r.id}
                      style={{
                        padding: '7px 9px',
                        borderRadius: 7,
                        background: pair ? 'rgba(74, 222, 128, 0.14)' : '#260F08',
                        border: pair ? '1.5px solid #4ADE80' : '1.5px solid #5F3214',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <SpriteArt speciesId={r.resultSpeciesId} size={38} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 900, color: '#FFF6D8' }}>
                          → {resName}
                        </div>
                        <div style={{ fontSize: 12, color: '#D9BE94' }}>
                          {nameA} + {nameB} (Lv.{r.minLevel}+)
                        </div>
                      </div>
                      {pair && (
                        <button
                          type="button"
                          className="flash-btn-green"
                          onClick={() => {
                            audio.playSfx('click');
                            setParentAUid(pair[0].uid);
                            setParentBUid(pair[1].uid);
                          }}
                          style={{ padding: '4px 8px', fontSize: 12 }}
                        >
                          上桩
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Right Column: 3 Glowing Nest Incubator Slots */}
      <div
        className="flash-subcard"
        style={{
          width: 312,
          flexShrink: 0,
          padding: 12,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <div style={{ fontSize: 14, fontWeight: 900, color: '#FFE899' }}>
            暖巢孵化槽（{save.eggs.length} / {MAX_INCUBATOR_SLOTS}）
          </div>
          {useServerTimers && typeof voucherBalance === 'number' && (
            <span
              className="tabular"
              style={{
                padding: '2px 8px',
                borderRadius: 999,
                background: '#220903',
                border: '1.5px solid #D98A1C',
                color: '#FFE88A',
                fontSize: 12,
                fontWeight: 900,
                whiteSpace: 'nowrap',
              }}
            >
              重置券 {voucherBalance} 张
            </span>
          )}
        </div>

        {useServerTimers && timersError && (
          <div
            role="status"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              padding: '5px 9px',
              borderRadius: 8,
              background: 'linear-gradient(180deg, #FFE8D4 0%, #F8C49E 100%)',
              border: '2px solid #1E0B03',
              color: '#2B1203',
              fontSize: 12,
              fontWeight: 900,
            }}
          >
            <span>暖巢计时读取波动，点右边重试</span>
            <button
              type="button"
              className="flash-btn-secondary"
              onClick={() => {
                audio.playSfx('click');
                setTimerRetryNonce((n) => n + 1);
              }}
              style={{ padding: '2px 9px', fontSize: 12, minHeight: 24, flexShrink: 0 }}
            >
              重试
            </button>
          </div>
        )}

        {hatchedBanner && (
          <div
            className="parchment-box"
            style={{
              padding: '9px 11px',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              animation: 'modalPop 240ms ease-out',
            }}
          >
            <SpriteArt
              speciesId={hatchedBanner.sprite.speciesId}
              isShiny={hatchedBanner.sprite.isShiny}
              size={52}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13.5, fontWeight: 900, color: '#7C2D12' }}>
                新伙伴破壳！{getSpecies(hatchedBanner.sprite.speciesId).name}
              </div>
              <QualityCrowns grade={hatchedBanner.sprite.crownGrade} size={13} />
              <div style={{ fontSize: 12, fontWeight: 800, color: '#5A2B0A', marginTop: 2 }}>
                {hatchedBanner.dest === 'party'
                  ? '已加入随身精灵队伍！'
                  : '队伍已满 6/6，已送入精灵仓库！'}
              </div>
            </div>
            <button
              type="button"
              className="flash-btn-secondary"
              onClick={() => setHatchedBanner(null)}
              style={{ padding: '4px 8px', fontSize: 12 }}
            >
              好
            </button>
          </div>
        )}

        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 9 }}>
          {Array.from({ length: MAX_INCUBATOR_SLOTS }).map((_, idx) => {
            const egg = save.eggs[idx];
            if (!egg) {
              return (
                <GhibliEmptySlot
                  key={idx}
                  dark
                  label={`空暖巢 #${idx + 1} · 等待精灵蛋`}
                  style={{ flex: 1 }}
                />
              );
            }
            const timer = useServerTimers ? serverTimers[egg.uid] : undefined;
            const isEggBusy = busyEggUid === egg.uid;
            let ready: boolean;
            let pct: number;
            let statusLabel: string;

            if (useServerTimers) {
              if (!timersLoaded) {
                ready = false;
                pct = 0;
                statusLabel = '读取计时中…';
              } else if (timer) {
                const totalMs = Math.max(1000, timer.readyAtMs - timer.startedAtMs);
                const remainingMs = Math.max(0, timer.readyAtMs - nowTickMs);
                ready = remainingMs <= 0;
                pct = ready
                  ? 100
                  : Math.min(99, Math.max(0, ((totalMs - remainingMs) / totalMs) * 100));
                statusLabel = ready ? '即将破壳！' : `约 ${Math.ceil(remainingMs / 1000)} 秒`;
              } else if (timersError) {
                ready = false;
                pct = Math.min(100, (egg.progress / Math.max(1, egg.maxProgress)) * 100);
                statusLabel = '网络波动';
              } else if (egg.progress >= egg.maxProgress) {
                // Legacy pre-v0.4.4 egg that was already 100% ready
                ready = true;
                pct = 100;
                statusLabel = '即将破壳！';
              } else {
                ready = false;
                pct = Math.min(99, (egg.progress / Math.max(1, egg.maxProgress)) * 100);
                statusLabel = `约 ${Math.max(1, egg.maxProgress - egg.progress)} 秒`;
              }
            } else {
              ready = egg.progress >= egg.maxProgress;
              pct = Math.min(100, (egg.progress / Math.max(1, egg.maxProgress)) * 100);
              statusLabel = ready ? '即将破壳！' : `约 ${Math.max(1, egg.maxProgress - egg.progress)} 秒`;
            }

            return (
              <div
                key={egg.uid}
                style={{
                  flex: 1,
                  padding: '10px 11px',
                  borderRadius: 9,
                  background: ready
                    ? 'linear-gradient(180deg, rgba(255,228,112,0.28) 0%, #3B1A0D 100%)'
                    : 'linear-gradient(180deg, #3A1A0E 0%, #240D06 100%)',
                  border: ready ? '2.5px solid #FFE85E' : '2px solid #8A511A',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <div
                  style={{
                    width: 58,
                    height: 62,
                    borderRadius: 10,
                    background: 'radial-gradient(circle, rgba(255,220,120,0.28), #1C0A04 75%)',
                    border: '2px solid #754016',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <UiIcon
                    name="egg"
                    size={44}
                    style={{
                      animation: ready
                        ? 'ballWobble 0.7s ease-in-out infinite'
                        : 'gentleFloat 2.2s ease-in-out infinite',
                    }}
                  />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 900,
                      color: '#FFF8DF',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {egg.label}
                  </div>
                  <div
                    style={{
                      marginTop: 5,
                      height: 10,
                      borderRadius: 99,
                      background: '#160804',
                      border: '1.5px solid #1B0904',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${pct}%`,
                        height: '100%',
                        background: ready
                          ? 'linear-gradient(90deg, #86EFAC, #22C55E)'
                          : 'linear-gradient(90deg, #FFE26A, #F97316)',
                        transition: 'width 260ms ease',
                      }}
                    />
                  </div>
                  <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span style={{ fontSize: 12, fontWeight: 800, color: '#FFE4A3' }} className="tabular">
                      {statusLabel}
                    </span>
                    {ready ? (
                      <button
                        type="button"
                        className="flash-btn-green"
                        disabled={isEggBusy || busyEggUid !== null}
                        onClick={() => void handleHatch(egg)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          padding: '4px 11px',
                          fontSize: 12.5,
                        }}
                      >
                        {isEggBusy && <InlineSpinner size={13} tone="light" />}
                        <span>{isEggBusy ? '破壳中…' : '破壳而出！'}</span>
                      </button>
                    ) : useServerTimers ? (
                      <button
                        type="button"
                        className="flash-btn-primary"
                        disabled={!timersLoaded || timersError || !timer || isEggBusy || busyEggUid !== null}
                        onClick={() => void handleSpeedUp(egg.uid)}
                        title={
                          typeof voucherBalance === 'number'
                            ? `消耗 1 张活动重置券立刻成熟（当前持有 ${voucherBalance} 张）`
                            : '消耗 1 张活动重置券立刻成熟'
                        }
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          padding: '4px 9px',
                          fontSize: 12,
                        }}
                      >
                        {isEggBusy && <InlineSpinner size={13} tone="ink" />}
                        <span>{isEggBusy ? '加速中…' : '重置券加速 (1券)'}</span>
                      </button>
                    ) : (
                      <span
                        title="登录账号后可用 1 张重置券加速"
                        style={{
                          padding: '3px 8px',
                          borderRadius: 6,
                          background: '#1E0B05',
                          border: '1.5px solid #754018',
                          color: '#E3C698',
                          fontSize: 12,
                          fontWeight: 800,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        自然孵化中…
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      </div>
    </FlashModal>
  );
};

// ==================== 6. DailyRewardModal（每日福利） ====================

export const DailyRewardModal: React.FC<HomePanelProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  quota,
}) => {
  const [thermoBusy, setThermoBusy] = useState(false);
  const [signinBusy, setSigninBusy] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [guestClock, setGuestClock] = useState(() => computeApproxIslandClock());

  const hasLiveQuotaClock = Boolean(quota && quota.status === 'ready');
  useEffect(() => {
    if (hasLiveQuotaClock) return;
    setGuestClock(computeApproxIslandClock());
    const id = window.setInterval(() => {
      setGuestClock(computeApproxIslandClock());
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasLiveQuotaClock]);

  const isQuotaBlocking = isWorkshopQuotaBlocking(quota);
  const signinAct = quota?.status === 'ready' ? (quota.state?.activities.daily_signin ?? null) : null;
  const thermoAct = quota?.status === 'ready' ? (quota.state?.activities.thermometer ?? null) : null;
  const isSigninUnready = isQuotaBlocking || Boolean(quota && quota.status !== 'guest' && !signinAct);
  const isThermoUnready = isQuotaBlocking || Boolean(quota && quota.status !== 'guest' && !thermoAct);
  const isAnyQuotaUnready = isSigninUnready || isThermoUnready;
  const isLoadingQuota = quota?.status === 'loading' || quota?.status === 'idle';
  const signinUnlimited = Boolean(
    signinAct && (signinAct.mode === 'unlimited' || signinAct.remaining === null),
  );
  const thermoUnlimited = Boolean(
    thermoAct && (thermoAct.mode === 'unlimited' || thermoAct.remaining === null),
  );

  const displayDate = quota?.status === 'ready' ? quota.displayDate : guestClock.dateKey;
  const displayResetInMs = quota?.status === 'ready' ? quota.displayResetInMs : guestClock.resetInMs;

  const claimedDays = Math.max(0, Math.min(7, Number(save.flags.signinStreak ?? 0)));
  const nextDay = claimedDays >= 7 ? 7 : claimedDays + 1;

  const thermoClaimed = thermoAct
    ? !thermoUnlimited && (thermoAct.remaining ?? 0) <= 0
    : isThermoUnready
      ? false
      : save.daily.thermometerClaimed;

  const signedToday = signinAct
    ? !signinUnlimited && (signinAct.remaining ?? 0) <= 0
    : isSigninUnready
      ? false
      : save.daily.signedIn;

  const handleRetryQuota = async () => {
    if (!quota?.refresh || retrying) return;
    audio.playSfx('click');
    setRetrying(true);
    try {
      await quota.refresh();
    } finally {
      setRetrying(false);
    }
  };

  const handleClaimThermo = async () => {
    if (thermoBusy || thermoClaimed) return;
    if (isThermoUnready) {
      audio.playSfx('errorBuzz');
      onToast(getWorkshopQuotaBlockingMsg(quota));
      return;
    }
    let claimedDateKey: string | null = null;
    if (thermoAct) {
      setThermoBusy(true);
      try {
        const qRes = await quota!.consume('thermometer', 1);
        if (!qRes) {
          onToast('今日幸运体温计已经领过啦，明日 00:00 准时刷新哦！');
          return;
        }
        claimedDateKey = qRes.serverDate || quota!.displayDate;
      } finally {
        setThermoBusy(false);
      }
    }
    onUpdateSave((prev) => {
      const healedParty = prev.party.map((m) => cloneSprite(m));
      healParty(healedParty, COSTUMES_BY_ID[prev.equippedCostumeId]?.bonus);
      return {
        ...prev,
        pearls: prev.pearls + 1500,
        stamina: prev.maxStamina,
        party: healedParty,
        daily: {
          ...prev.daily,
          ...(claimedDateKey ? { dateKey: claimedDateKey } : {}),
          thermometerClaimed: true,
        },
      };
    });
    audio.playSfx('healMachine');
    onToast('阳光满格！获得 +1,500 珍珠，全队体力、PP 与行动力已完全回满！');
  };

  const handleQuickRest = () => {
    onUpdateSave((prev) => {
      const healedParty = prev.party.map((m) => cloneSprite(m));
      healParty(healedParty, COSTUMES_BY_ID[prev.equippedCostumeId]?.bonus);
      return { ...prev, party: healedParty };
    });
    audio.playSfx('heal');
    onToast('在温暖的小屋小憩片刻，全队体力与 PP 已恢复！');
  };

  const handleClaimSignin = async () => {
    if (signinBusy || signedToday) return;
    if (isSigninUnready) {
      audio.playSfx('errorBuzz');
      onToast(getWorkshopQuotaBlockingMsg(quota));
      return;
    }
    let claimedDateKey: string | null = null;
    if (signinAct) {
      setSigninBusy(true);
      try {
        const qRes = await quota!.consume('daily_signin', 1);
        if (!qRes) {
          onToast('今日签到礼已经领过啦，明日 00:00 准时刷新哦！');
          return;
        }
        claimedDateKey = qRes.serverDate || quota!.displayDate;
      } finally {
        setSigninBusy(false);
      }
    }
    const reward = SIGNIN_7_DAYS[nextDay - 1];
    onUpdateSave((prev) => {
      const nextItems = { ...prev.items };
      if (reward.items) {
        for (const it of reward.items) {
          nextItems[it.itemId] = (nextItems[it.itemId] ?? 0) + it.count;
        }
      }
      return {
        ...prev,
        pearls: prev.pearls + (reward.pearls ?? 0),
        stamps: prev.stamps + (reward.stamps ?? 0),
        items: nextItems,
        daily: {
          ...prev.daily,
          ...(claimedDateKey ? { dateKey: claimedDateKey } : {}),
          signedIn: true,
        },
        flags: { ...prev.flags, signinStreak: nextDay },
      };
    });
    audio.playSfx('badge');
    onToast(`第 ${nextDay} 天签到成功！获得 ${reward.sub}！`);
  };

  return (
    <FlashModal
      title="每日福利"
      icon="signin"
      onClose={onClose}
      width={836}
      height={isAnyQuotaUnready ? 536 : 522}
      headerRight={
        <>
          <div className="flash-currency-pill">
            <PearlDot size={16} />
            <span>{save.pearls.toLocaleString()}</span>
          </div>
          <div className="flash-currency-pill">
            <StampBadge size={16} />
            <span>{save.stamps}</span>
          </div>
        </>
      }
      bodyStyle={{ display: 'flex', flexDirection: 'column', gap: 9, padding: '10px 14px', overflow: 'hidden' }}
    >
      {/* Compact Island-Date & Daily Reset Countdown Strip */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: '5px 12px',
          borderRadius: 9,
          background: 'linear-gradient(180deg, #FFF7DD 0%, #F4DDA3 100%)',
          border: '2px solid #1E0B03',
          boxShadow: 'inset 0 1.5px 0 rgba(255,255,244,0.9), 0 2px 0 #1E0B03',
          color: '#2B1203',
          fontSize: 12.5,
          fontWeight: 900,
          flexShrink: 0,
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <HandPaintedIcon name="calendar" size={15} color="#9A4204" />
          <span className="tabular">趣丸岛 {formatIslandDate(displayDate, true)}</span>
          <span style={{ color: '#7C3E0E', fontWeight: 800 }}>· 趣丸岛每日 00:00 准时刷新</span>
        </span>
        <span
          className="tabular"
          style={{
            padding: '2px 9px',
            borderRadius: 999,
            background: '#2E1305',
            border: '1.5px solid #1E0B03',
            color: '#FFF4B8',
            fontSize: 12.5,
            fontWeight: 900,
            whiteSpace: 'nowrap',
          }}
        >
          距离刷新 {formatCountdown(displayResetInMs)}
        </span>
      </div>

      {isAnyQuotaUnready && (
        <div
          role="status"
          data-quota-blocking={quota?.status}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            padding: '5px 11px',
            borderRadius: 9,
            background: isLoadingQuota
              ? 'linear-gradient(180deg, #FFF7DC 0%, #F4DF9F 100%)'
              : 'linear-gradient(180deg, #FFE8D4 0%, #F8C49E 100%)',
            border: '2px solid #1E0B03',
            boxShadow: 'inset 0 1.5px 0 rgba(255,255,244,0.85), 0 2px 0 #1E0B03',
            color: '#2B1203',
            fontSize: 12.5,
            fontWeight: 900,
            flexShrink: 0,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {isLoadingQuota ? (
              <InlineSpinner size={13} tone="ink" />
            ) : (
              <HandPaintedIcon name="warningSign" size={16} />
            )}
            <span>{getWorkshopQuotaBlockingMsg(quota)}</span>
          </span>
          {!isLoadingQuota && typeof quota?.refresh === 'function' && (
            <button
              type="button"
              className="flash-btn-secondary"
              disabled={retrying}
              onClick={() => void handleRetryQuota()}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                padding: '2px 10px',
                fontSize: 12,
                minHeight: 24,
                flexShrink: 0,
              }}
            >
              {retrying && <InlineSpinner size={13} tone="light" />}
              <span>{retrying ? '重试中…' : '重试'}</span>
            </button>
          )}
        </div>
      )}

      {/* Top Sunny Card: 小屋晴雨温度计 */}
      <div
        className="parchment-box"
        style={{
          padding: '10px 15px',
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          flexShrink: 0,
          background:
            'linear-gradient(135deg, #FFF7CC 0%, #FFE082 55%, #F6B94D 100%)',
        }}
      >
        <div
          style={{
            width: 62,
            height: 62,
            borderRadius: 12,
            background: 'radial-gradient(circle, #FFFDF0 0%, #FFD56A 100%)',
            border: '2.5px solid #1B0904',
            boxShadow: '0 3px 0 #1B0904',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <UiIcon name="thermo" size={46} />
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <HandPaintedIcon name="sun" size={18} />
            <span style={{ fontSize: 16.5, fontWeight: 900, color: '#3B1402' }}>
              小屋晴雨温度计
            </span>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                padding: '1px 8px',
                borderRadius: 99,
                fontSize: 12,
                fontWeight: 900,
                background: isThermoUnready ? '#9A5510' : thermoClaimed ? '#166534' : '#DC2626',
                color: '#FFFFFF',
                border: '1.5px solid #1B0904',
              }}
            >
              {isThermoUnready && isLoadingQuota && <InlineSpinner size={13} tone="light" />}
              <span>
                {isThermoUnready
                  ? isLoadingQuota
                    ? '读取中…'
                    : '网络波动'
                  : thermoClaimed
                    ? '阳光 100°C · 已领取'
                    : '今日可领'}
              </span>
            </span>
          </div>

          <div style={{ fontSize: 12.5, fontWeight: 800, color: '#5A2906', marginTop: 2 }}>
            一键注满今日晴朗阳光：奖励 <strong>+1,500 珍珠</strong>，并让{' '}
            <strong>全队体力 / PP / 行动力全部回满</strong>！
          </div>

          {/* Bright red-gold mercury bar */}
          <div
            style={{
              marginTop: 6,
              height: 14,
              borderRadius: 99,
              background: '#2B1105',
              border: '2.5px solid #1B0904',
              padding: 2,
              position: 'relative',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: thermoClaimed ? '100%' : '62%',
                height: '100%',
                borderRadius: 99,
                background: 'linear-gradient(90deg, #FF3B30 0%, #FF8A1C 58%, #FFE85E 100%)',
                boxShadow: 'inset 0 2px 0 rgba(255,255,255,0.55)',
                transition: 'width 420ms ease',
              }}
            />
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 5, flexShrink: 0 }}>
          <button
            type="button"
            className={thermoClaimed ? 'flash-btn-secondary' : 'flash-btn-primary'}
            disabled={thermoClaimed || thermoBusy || isThermoUnready}
            onClick={() => void handleClaimThermo()}
            style={{ padding: '8px 16px', fontSize: 13.5, minWidth: 148 }}
          >
            {thermoBusy || (isThermoUnready && isLoadingQuota) ? (
              <InlineSpinner size={13} tone="ink" />
            ) : (
              <HandPaintedIcon name="flame" size={16} />
            )}
            <span>
              {thermoBusy
                ? '领取中…'
                : isThermoUnready
                  ? getWorkshopQuotaBlockingBtnLabel(quota)
                  : thermoClaimed
                    ? '今日已领取'
                    : '注满阳光领取'}
            </span>
          </button>
          {thermoClaimed && (
            <button
              type="button"
              className="flash-btn-green"
              onClick={handleQuickRest}
              style={{ padding: '4px 12px', fontSize: 12 }}
            >
              小屋免费回血
            </button>
          )}
        </div>
      </div>

      {/* Bottom Festive Grid: 七日游签到礼 */}
      <div
        className="flash-subcard"
        style={{
          flex: 1,
          minHeight: 0,
          padding: '10px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="flash-gold-ribbon" style={{ fontSize: 14 }}>
              七日游签到礼
            </span>
            <span style={{ fontSize: 13, fontWeight: 800, color: '#FFE4A3' }} className="tabular">
              已累计签到 {claimedDays} / 7 天
            </span>
          </div>
          <button
            type="button"
            className="flash-btn-green"
            disabled={signedToday || signinBusy || isSigninUnready}
            onClick={() => void handleClaimSignin()}
            style={{ padding: '6px 16px', fontSize: 13.5 }}
          >
            {signinBusy || (isSigninUnready && isLoadingQuota) ? (
              <InlineSpinner size={13} tone="light" />
            ) : (
              <HandPaintedIcon name="check" size={15} />
            )}
            <span>
              {signinBusy
                ? '签到中…'
                : isSigninUnready
                  ? getWorkshopQuotaBlockingBtnLabel(quota)
                  : signedToday
                    ? '今日已签到'
                    : `领取第 ${nextDay} 天好礼`}
            </span>
          </button>
        </div>

        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'grid',
            gridTemplateColumns: 'repeat(4, 1fr)',
            gridTemplateRows: '1fr 1fr',
            gap: 8,
          }}
        >
          {SIGNIN_7_DAYS.map((d) => {
            const done = d.day <= claimedDays;
            const isToday = !signedToday && !isSigninUnready && d.day === nextDay;
            const spanTwo = d.day === 7;
            return (
              <button
                key={d.day}
                type="button"
                disabled={!isToday || signinBusy}
                onClick={isToday ? () => void handleClaimSignin() : undefined}
                style={{
                  gridColumn: spanTwo ? 'span 2' : undefined,
                  padding: '8px 11px',
                  borderRadius: 9,
                  textAlign: 'left',
                  position: 'relative',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  cursor: isToday ? 'pointer' : 'default',
                  background: done
                    ? 'linear-gradient(180deg, #273422 0%, #172115 100%)'
                    : isToday
                    ? 'linear-gradient(180deg, #FFF3B0 0%, #F5B027 100%)'
                    : spanTwo
                    ? 'linear-gradient(135deg, #5A2410 0%, #371308 100%)'
                    : 'linear-gradient(180deg, #421C10 0%, #2B1008 100%)',
                  border: isToday
                    ? '3px solid #1B0904'
                    : done
                    ? '2px solid #4ADE80'
                    : spanTwo
                    ? '2.5px solid #FFD24C'
                    : '2px solid #804819',
                  boxShadow: isToday
                    ? '0 0 14px rgba(255, 224, 90, 0.7), 0 3px 0 #1B0904'
                    : '0 2px 0 #1B0904',
                  color: isToday ? '#2B1002' : '#FFF7E8',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span
                    style={{
                      padding: '1px 8px',
                      borderRadius: 5,
                      fontSize: 12,
                      fontWeight: 900,
                      background: isToday ? '#2B1002' : d.accent,
                      color: isToday ? '#FFE85E' : '#1B0904',
                      border: '1.5px solid #1B0904',
                    }}
                  >
                    第 {d.day} 天
                  </span>
                  {done && (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 3,
                        fontSize: 12,
                        fontWeight: 900,
                        color: '#86EFAC',
                      }}
                    >
                      <HandPaintedIcon name="check" size={14} color="#86EFAC" /> 已领
                    </span>
                  )}
                  {isToday && (
                    <span style={{ fontSize: 12, fontWeight: 900, color: '#B91C1C' }}>
                      点我领取！
                    </span>
                  )}
                </div>

                <div style={{ marginTop: 4 }}>
                  <div style={{ fontSize: 14.5, fontWeight: 900 }}>{d.title}</div>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 800,
                      color: isToday ? '#5A2604' : '#FFE4A3',
                      marginTop: 2,
                      lineHeight: 1.28,
                    }}
                  >
                    {d.sub}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </FlashModal>
  );
};

// ==================== 7. BadgesWallModal（勋章荣誉墙） ====================

const ShieldBadgeSvg: React.FC<{ color: string; earned: boolean; label: string }> = ({
  color,
  earned,
  label,
}) => (
  <svg width="64" height="70" viewBox="0 0 64 70" aria-hidden="true" style={{ flexShrink: 0 }}>
    <defs>
      <linearGradient id={`sh_${label}`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor={earned ? '#FFF6C8' : '#4C352E'} />
        <stop offset="45%" stopColor={earned ? color : '#31201C'} />
        <stop offset="100%" stopColor={earned ? '#261006' : '#1A100D'} />
      </linearGradient>
    </defs>
    <path
      d="M32 4 L56 14 L52 44 C50 55 41 62 32 66 C23 62 14 55 12 44 L8 14 Z"
      fill={`url(#sh_${label})`}
      stroke={earned ? '#FFE26A' : '#5E4236'}
      strokeWidth="3.2"
      strokeLinejoin="round"
    />
    <path
      d="M32 10 L50 18 L47 42 C45 51 39 56 32 60 C25 56 19 51 17 42 L14 18 Z"
      fill="none"
      stroke="#1B0904"
      strokeWidth="2"
    />
    <polygon
      points="32,20 36,29 46,30 39,37 41,47 32,42 23,47 25,37 18,30 28,29"
      fill={earned ? '#FFE85E' : '#43302A'}
      stroke="#1B0904"
      strokeWidth="2"
      strokeLinejoin="round"
    />
  </svg>
);

export const BadgesWallModal: React.FC<HomePanelProps> = ({ save, onClose, onSwitchWorkshop }) => {
  const [showAll24, setShowAll24] = useState(false);

  const illuminati = useMemo(
    () => GYMS_24_ARCHIVE.filter((g) => g.faction === '光照会·初代'),
    [],
  );
  const elite = useMemo(
    () => GYMS_24_ARCHIVE.filter((g) => g.faction === '极英团·二代'),
    [],
  );

  return (
    <FlashModal
      title="勋章荣誉墙"
      icon="goal"
      onClose={onClose}
      width={860}
      height={502}
      headerRight={
        <div className="flash-currency-pill">
          <HandPaintedIcon name="shield" size={15} color="#FFE85E" />
          <span>已获 {save.badges.length} / 24</span>
        </div>
      }
      bodyStyle={{
        padding: 14,
        background:
          'radial-gradient(ellipse at 50% 20%, #681722 0%, #3E0B13 58%, #220509 100%)',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      {/* 6 Active Main Gym Ribbons on Rich Crimson Velvet */}
      <WorkshopQuickSwitchStrip active="badges" onSwitch={onSwitchWorkshop} />
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: 11,
        }}
      >
        {ALL_GYMS.map((gym) => {
          const earned = save.badges.includes(gym.badgeId);
          return (
            <div
              key={gym.id}
              style={{
                padding: '12px 13px',
                borderRadius: 10,
                background: earned
                  ? 'linear-gradient(180deg, rgba(255, 224, 120, 0.22) 0%, rgba(56, 12, 18, 0.92) 100%)'
                  : 'linear-gradient(180deg, rgba(32, 8, 12, 0.78) 0%, rgba(20, 4, 7, 0.92) 100%)',
                border: earned ? '2.5px solid #FFD24C' : '2px solid #6E3339',
                boxShadow: earned
                  ? '0 0 14px rgba(255, 210, 76, 0.35), inset 0 2px 0 rgba(255,248,200,0.35), 0 3px 0 #160406'
                  : 'inset 0 2px 8px rgba(0,0,0,0.55)',
                display: 'flex',
                alignItems: 'center',
                gap: 11,
              }}
            >
              <ShieldBadgeSvg color={gym.badgeColor} earned={earned} label={gym.id} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <span
                    style={{
                      fontSize: 15,
                      fontWeight: 900,
                      color: earned ? '#FFF3B8' : '#C9A8A8',
                    }}
                  >
                    {gym.badgeName}
                  </span>
                  <TypePill type={gym.element} />
                </div>
                <div style={{ fontSize: 12.5, fontWeight: 800, color: '#F3D4B0', marginTop: 3 }}>
                  {gym.name} · {gym.leaderName}
                </div>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 800,
                    color: earned ? '#86EFAC' : '#D9B6B6',
                    marginTop: 4,
                  }}
                >
                  {earned
                    ? '已点亮 · 荣誉加冕'
                    : `前往 ${gym.city}（推荐 Lv.${gym.recommendedLevel}）`}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Expand Toggle for Full 24 Gyms Ledger */}
      <div style={{ display: 'flex', justifyContent: 'center' }}>
        <button
          type="button"
          className="flash-btn-secondary"
          onClick={() => {
            audio.playSfx('click');
            setShowAll24((v) => !v);
          }}
          style={{ padding: '7px 20px', fontSize: 13.5 }}
        >
          <HandPaintedIcon name="chevronDown" size={16} color="#FFF7DF" style={{ transform: showAll24 ? 'rotate(180deg)' : 'rotate(0deg)' }} />
          <span>{showAll24 ? '收起全部 24 馆名录' : '展开全部 24 馆名录（12 光照会 + 12 极英团）'}</span>
        </button>
      </div>

      {showAll24 && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 12,
          }}
        >
          {[
            { title: '光照会 · 12 道馆', list: illuminati, ribbon: 'flash-gold-ribbon' },
            { title: '极英团 · 12 道馆', list: elite, ribbon: 'flash-blue-ribbon' },
          ].map((group) => (
            <div
              key={group.title}
              className="parchment-box"
              style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 6 }}
            >
              <div>
                <span className={group.ribbon}>{group.title}</span>
              </div>
              {group.list.map((g) => {
                const playable = g.playableGymId
                  ? ALL_GYMS.find((x) => x.id === g.playableGymId)
                  : undefined;
                const won = playable ? save.badges.includes(playable.badgeId) : false;
                return (
                  <div
                    key={g.order}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 7,
                      padding: '4px 7px',
                      borderRadius: 6,
                      background: won ? 'rgba(34, 197, 94, 0.22)' : 'rgba(92, 46, 12, 0.08)',
                      border: won ? '1.5px solid #15803D' : '1px solid rgba(92, 46, 12, 0.24)',
                      fontSize: 12.5,
                      fontWeight: 800,
                    }}
                  >
                    <span style={{ width: 24, color: '#7C2D12', fontWeight: 900 }} className="tabular">
                      #{g.order}
                    </span>
                    <TypePill type={g.element} />
                    <span style={{ fontWeight: 900, color: '#2B1203' }}>{g.badgeName}</span>
                    <span style={{ color: '#5A2C0A' }}>
                      {g.city}·{g.leader}
                    </span>
                    <span
                      style={{
                        marginLeft: 'auto',
                        fontSize: 12,
                        fontWeight: 900,
                        color: won ? '#166534' : playable ? '#B45309' : '#78512A',
                      }}
                    >
                      {won ? '已获' : playable ? '可挑战' : '巡礼中'}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {!showAll24 && (
        <div
          className="parchment-box"
          style={{
            padding: '10px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 13.5,
            fontWeight: 800,
            marginTop: 'auto',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <HandPaintedIcon name="sparkle" size={17} color="#B45309" />
            趣丸岛共有 6 座开放挑战的活跃道馆，以及 24 馆完整巡礼名录！
          </span>
          <span style={{ color: '#7C2D12', fontWeight: 900 }}>
            加油收集全部勋章！
          </span>
        </div>
      )}
    </FlashModal>
  );
};

// ==================== Thin Dispatcher（零跨系统标签栏！） ====================

export const HomeWorkshopModal: React.FC<HomeWorkshopModalProps> = ({
  initialTab = 'wheel',
  save,
  onUpdateSave,
  onToast,
  onClose,
  initialSpriteUid,
  onSwitchWorkshop,
  onOpenCharmHunt,
  quota,
  isAuthenticated,
  authoritativeAction,
}) => {
  const [activeTab, setActiveTab] = useState<HomeWorkshopTab>(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const panelProps: HomePanelProps = {
    save,
    onUpdateSave,
    onToast,
    onClose,
    initialSpriteUid,
    onSwitchWorkshop: (target) => {
      setActiveTab(target);
      onSwitchWorkshop?.(target);
    },
    onOpenCharmHunt,
    quota,
    isAuthenticated,
    authoritativeAction,
  };

  switch (activeTab) {
    case 'iv':
      return <IvUpgradeModal {...panelProps} />;
    case 'nature':
      return <NatureModal {...panelProps} />;
    case 'charm':
      return <CharmBoardModal {...panelProps} />;
    case 'breed':
      return <BreedingModal {...panelProps} />;
    case 'daily':
      return <DailyRewardModal {...panelProps} />;
    case 'badges':
      return <BadgesWallModal {...panelProps} />;
    case 'wheel':
    default:
      return <EvWheelModal {...panelProps} />;
  }
};
