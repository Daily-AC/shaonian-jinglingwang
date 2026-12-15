import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getSkill } from '../data/skills.ts';
import { getSpecies, getSpriteAssetPath, getSpriteShinyFilter } from '../data/sprites.ts';
import type {
  CostumeDef,
  ItemDef,
  LevelUpGain,
  SaveSlot,
  SpriteInstance,
  StatKey,
} from '../data/types.ts';
import {
  ALL_ITEMS,
  COSTUMES,
  COSTUMES_BY_ID,
  HONOR_VIP_TIERS,
  ITEMS,
  NATURES,
} from '../data/world.ts';
import {
  actionShopBuyCostume,
  actionShopBuyItem,
  actionShopStampDraw,
  type AuthoritativeActionBridge,
} from '../engine/api.ts';
import type { StampLotteryPrizeResult } from '../../shared/protocol.ts';
import { audio } from '../engine/audio.ts';
import {
  MAX_EV_SINGLE,
  MAX_EV_TOTAL,
  MAX_LEVEL,
  addExp,
  applyEv,
  calcStats,
  canUseItemOnPet,
  expForLevel,
  getDisplaySpeciesId,
  getTotalEvs,
  isSpriteShiny,
  resetEvsToPool,
  toggleDisplayStage,
  upgradeIv,
  useLevelUpDish,
  useQualityCapsule,
} from '../engine/core.ts';
import { ensureV3State, getVirtualDayKey } from '../engine/save.ts';
import {
  CreamItemSlot,
  CrownStrip,
  FlashModal,
  GhibliEmptySlot,
  GoldStatRow,
  ItemSpriteIcon,
  PearlDot,
  StampBadge,
  resolveHeroCostumeSprite,
} from './FlashChrome.tsx';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import { formatCountdown } from '../features/quota/quotaMeta.ts';
import { HandPaintedIcon } from './Icons.tsx';
import { InlineSpinner } from './InlineSpinner.tsx';
import type { QuotaController } from './V3DailyModals.tsx';
import '../styles/wave24-2013.css';

export type ShopAndCostumeTab = 'costume' | 'shop' | 'stamp' | 'bag';

export interface SingleShopModalProps {
  save: SaveSlot;
  quwanId?: string;
  onUpdateSave: (updater: (prev: SaveSlot) => SaveSlot) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
  /** V3 optional cross-modal / handler hooks (all optional w/ built-in fallbacks) */
  onOpenParty?: (uid?: string) => void;
  onOpenHatchery?: () => void;
  onOpenActivities?: () => void;
  onExchangeEgg?: (itemId: 'hotspring_egg_red' | 'hotspring_egg_white', qty: number) => void;
  onSellItem?: (itemId: string, qty: number) => void;
  onClaimBlessing?: () => void;
  quota?: QuotaController;
  authoritativeAction?: AuthoritativeActionBridge;
  onUseItem?: (
    itemId: string,
    petUid: string,
    qty?: number,
    extra?: { evStat?: StatKey; nature?: string },
  ) => void;
}

export interface ShopAndCostumeModalProps extends SingleShopModalProps {
  initialTab?: ShopAndCostumeTab;
}

type ShopCategory = 'supply' | 'growth' | 'sell';
type BagTabKey = 'all' | 'heal' | 'growth' | 'ball' | 'special';
type BatchQtyMode = number | 'fill';
const MAX_BATCH_QTY = 99;

const BAG_PAGE_SIZE = 12; // Exact 4 cols × 3 rows
const HIGH_SPEND_CONFIRM_THRESHOLD = 10000;

const STAT_OPTIONS: ReadonlyArray<{ key: StatKey; label: string; short: string }> = [
  { key: 'hp', label: '体力', short: '体' },
  { key: 'atk', label: '攻击', short: '攻' },
  { key: 'def', label: '防御', short: '防' },
  { key: 'spatk', label: '特攻', short: '特攻' },
  { key: 'spdef', label: '特防', short: '特防' },
  { key: 'spd', label: '速度', short: '速' },
];

const POPULAR_T2_NATURES: ReadonlyArray<{ name: string; tip: string }> = [
  { name: '固执Ⅱ', tip: '+攻 -特攻' },
  { name: '谨慎Ⅱ', tip: '+特攻 -攻' },
  { name: '大胆Ⅱ', tip: '+防 -攻' },
  { name: '淘气Ⅱ', tip: '+防 -特攻' },
  { name: '安静Ⅱ', tip: '+特防 -攻' },
  { name: '慎重Ⅱ', tip: '+特防 -特攻' },
];

const TAG_STYLE: Record<CostumeDef['tag'], { fill: string; text: string }> = {
  初: { fill: '#2563EB', text: '#FFFFFF' },
  活: { fill: '#F59E0B', text: '#2B0F02' },
  永: { fill: '#0891B2', text: '#FFFFFF' },
  稀: { fill: '#16A34A', text: '#FFFFFF' },
  神: { fill: '#DC2626', text: '#FFF9D6' },
};

const HOT_SHOP_IDS = new Set(['ball_ultra', 'potion_high', 'donut_mid', 'quality_capsule', 'dish_levelup']);
const RARE_SELL_IDS = new Set(['ball_master', 'mega_core', 'quality_capsule', 'dragon_orb', 'egg_gold']);
const DONUT_LARGE_EXP = ITEMS.donut_large?.expAmount ?? 10000;

interface StampOffer {
  id: string;
  kind: 'item' | 'charm';
  targetId: string;
  name: string;
  count: number;
  stamps: number;
  badge: string;
  accent: string;
  statLabel?: string;
  desc: string;
}

const BILL_STAMP_OFFERS: readonly StampOffer[] = [
  {
    id: 'st_capsule',
    kind: 'item',
    targetId: 'quality_capsule',
    name: '品质胶囊',
    count: 1,
    stamps: 20,
    badge: '人气热卖',
    accent: '#F59E0B',
    desc: '品质 +1 冠，4 品突破 5 品（4 金 1 彩冠）直接觉醒五皇冠异色！',
  },
  {
    id: 'st_mega',
    kind: 'item',
    targetId: 'mega_core',
    name: '超进化晶核',
    count: 1,
    stamps: 12,
    badge: '觉醒秘宝',
    accent: '#06B6D4',
    desc: '令花冠鹿、火爆兔、烈波王、狒狒头领、磁力巨蟹、亚古斯完成超进化觉醒！',
  },
  {
    id: 'st_master',
    kind: 'item',
    targetId: 'ball_master',
    name: '大师精灵球',
    count: 1,
    stamps: 15,
    badge: '必中传说',
    accent: '#9333EA',
    desc: '100% 必中捕捉任意可捕获精灵，留给传说伙伴或五品异色宠！',
  },
  {
    id: 'st_donut',
    kind: 'item',
    targetId: 'donut_large',
    name: '大甜甜圈 ×2',
    count: 2,
    stamps: 6,
    badge: '练级神器',
    accent: '#EC4899',
    desc: `豪华夹心大甜甜圈，每个 +${DONUT_LARGE_EXP.toLocaleString()} 经验（共 ${(DONUT_LARGE_EXP * 2).toLocaleString()}）！`,
  },
  {
    id: 'st_nature',
    kind: 'item',
    targetId: 'nature_tonic',
    name: '性格培育药剂',
    count: 1,
    stamps: 5,
    badge: '性格升阶',
    accent: '#8B5CF6',
    desc: '将精灵当前性格升阶为【Ⅱ阶 / Ⅲ阶】强化性格或定向培育！',
  },
  {
    id: 'st_charm_atk',
    kind: 'charm',
    targetId: 'charm_atk_3',
    name: '战神炽印',
    count: 1,
    stamps: 10,
    badge: '优秀护符',
    accent: '#F97316',
    statLabel: '攻',
    desc: '镶嵌于护符盘：攻击 +20 且额外 +6%！',
  },
  {
    id: 'st_charm_spatk',
    kind: 'charm',
    targetId: 'charm_spatk_3',
    name: '玄冰星印',
    count: 1,
    stamps: 10,
    badge: '优秀护符',
    accent: '#8B5CF6',
    statLabel: '特',
    desc: '镶嵌于护符盘：特攻 +20 且额外 +6%！',
  },
  {
    id: 'st_charm_spd',
    kind: 'charm',
    targetId: 'charm_spd_3',
    name: '雷羽神印',
    count: 1,
    stamps: 10,
    badge: '优秀护符',
    accent: '#EAB308',
    statLabel: '速',
    desc: '镶嵌于护符盘：速度 +20 且额外 +6%！',
  },
];

interface LotteryPrize {
  itemId: string;
  count: number;
  label: string;
  weight: number;
  rare?: boolean;
}

const STAMP_LOTTERY_POOL: readonly LotteryPrize[] = [
  { itemId: 'quality_capsule', count: 1, label: '品质胶囊 ×1', weight: 22, rare: true },
  { itemId: 'egg_gold', count: 1, label: '黄金精灵蛋 ×1', weight: 16, rare: true },
  { itemId: 'ball_master', count: 1, label: '大师精灵球 ×1', weight: 18, rare: true },
  { itemId: 'mega_core', count: 1, label: '超进化晶核 ×1', weight: 16, rare: true },
  { itemId: 'dish_levelup', count: 2, label: '秘制升级大餐 ×2', weight: 15 },
  { itemId: 'donut_large', count: 4, label: '大甜甜圈 ×4', weight: 13 },
];

const cloneSprite = (s: SpriteInstance): SpriteInstance => ({
  ...s,
  ivs: { ...s.ivs },
  evs: { ...s.evs },
  skillIds: [...s.skillIds],
  skillPps: { ...s.skillPps },
  learnedSkillIds: [...s.learnedSkillIds],
  charms: [...s.charms],
});

/** 亮奶油格左上角超短数字角标（绝不放长文字！） */
function getSlotMicroBadge(item: ItemDef): string {
  switch (item.id) {
    case 'potion_small': return '+45';
    case 'potion_mid': return '+120';
    case 'potion_high': return '全满';
    case 'pp_elixir': return 'PP+10';
    case 'status_cure': return '净化';
    case 'donut_small': return '+400';
    case 'donut_mid': return '+2.2k';
    case 'donut_large': return '+1万';
    case 'dish_levelup': return '+1级';
    case 'ball_normal': return '1.0×';
    case 'ball_great': return '1.6×';
    case 'ball_ultra': return '2.4×';
    case 'ball_master': return '100%';
    case 'ev_fruit': return '+15';
    case 'ev_reset_tonic': return '存池';
    case 'iv_stone': return '天赋+2';
    case 'quality_capsule': return '+1冠';
    case 'nature_tonic': return '性格';
    case 'mega_core': return '超进';
    case 'restore_card': return '幼态';
    case 'hotspring_egg_red': return '2.5k';
    case 'hotspring_egg_white': return '1.2k';
    case 'egg_silver': return '银蛋';
    case 'egg_gold': return '金蛋';
    case 'dragon_orb': return '龙珠';
    default: return item.shortEffect?.slice(0, 5) ?? '';
  }
}

/** 将 canUseItemOnPet 校验原因压缩为卡片上清晰 1 行短标 */
function formatShortReason(reason?: string): string {
  if (!reason) return '不可用';
  if (reason.includes('倒下') || reason.includes('治疗')) return '需治疗仪';
  if (reason.includes('体力已满')) return '已满血';
  if (reason.includes('PP')) return 'PP已满';
  if (reason.includes('61')) return '61级限主宠';
  if (reason.includes('努力值') && reason.includes('上限')) return '努力已满';
  if (reason.includes('暂无努力值')) return '暂无努力';
  if (reason.includes('战斗')) return '仅战内用';
  if (reason.includes('满级')) return '已满级';
  if (reason.includes('五品')) return '已五品';
  if (reason.includes('个体')) return '个体已满';
  if (reason.includes('初始形态')) return '已初始态';
  if (reason.includes('超进化')) return '去精灵背包';
  if (reason.includes('龙珠')) return '去活动大厅';
  return reason;
}

/** 解析道具回收单价 */
function getItemSellPrice(item: ItemDef): number {
  if (typeof item.sellPrice === 'number' && item.sellPrice > 0) return item.sellPrice;
  if (typeof item.exchangePearls === 'number' && item.exchangePearls > 0) return item.exchangePearls;
  return Math.floor(item.pricePearls * 0.5);
}

/** 道具是否支持背包内批量使用（支持 1..99 自定义输入 + 秘制升级大餐批量！） */
function supportsBatchStepper(item: ItemDef): boolean {
  return Boolean(
    item.id.startsWith('potion_') ||
      item.id.startsWith('donut_') ||
      item.levelUpOne ||
      item.id === 'ev_fruit',
  );
}

/** 道具是否为特殊直达道具（无需点选宠物） */
function isDirectActionItem(item: ItemDef): boolean {
  return Boolean(
    item.megaCore ||
      item.id === 'hotspring_egg_red' ||
      item.id === 'hotspring_egg_white' ||
      item.id === 'egg_silver' ||
      item.id === 'egg_gold' ||
      item.dragonOrb,
  );
}

/** 道具是否为仅战斗内使用 */
function isBattleOnlyItem(item: ItemDef): boolean {
  return item.usableInBattle && !item.usableInBag;
}

/** 根据当前性格返回可升阶的下一阶性格名（如 固执 -> 固执Ⅱ -> 固执Ⅲ） */
function getUpgradedNatureName(currentNature: string): string | null {
  if (currentNature === '平常') return null;
  if (currentNature.endsWith('Ⅲ')) return null;
  if (currentNature.endsWith('Ⅱ')) {
    const base = currentNature.slice(0, -1);
    const t3 = `${base}Ⅲ`;
    return NATURES[t3] ? t3 : null;
  }
  const t2 = `${currentNature}Ⅱ`;
  return NATURES[t2] ? t2 : null;
}

/** 计算实际消耗数量（防止溢出浪费，突破 10 个上限至 99！） */
function computeBatchCount(
  item: ItemDef,
  pet: SpriteInstance,
  owned: number,
  mode: BatchQtyMode,
  evStat: StatKey,
  costumeBonus: CostumeDef['bonus'] | undefined,
): number {
  if (owned <= 0) return 0;
  const maxHp = calcStats(pet, costumeBonus).hp;
  const cappedOwned = Math.min(owned, MAX_BATCH_QTY);
  const req = mode === 'fill' ? cappedOwned : Math.max(1, Math.min(MAX_BATCH_QTY, Math.floor(mode)));

  if (item.healRatio) return pet.hp > 0 && pet.hp < maxHp ? 1 : 0;
  if (item.healHp) {
    if (pet.hp <= 0 || pet.hp >= maxHp) return 0;
    const needed = Math.ceil((maxHp - pet.hp) / item.healHp);
    if (mode === 'fill') return Math.max(1, Math.min(cappedOwned, needed));
    return Math.max(1, Math.min(cappedOwned, req, needed));
  }
  if (item.levelUpOne) {
    const remain = MAX_LEVEL - pet.level;
    if (remain <= 0) return 0;
    if (mode === 'fill') return Math.max(1, Math.min(cappedOwned, remain));
    return Math.max(1, Math.min(cappedOwned, req, remain));
  }
  if (item.expAmount && item.id.startsWith('donut_')) {
    if (pet.level >= MAX_LEVEL) return 0;
    if (pet.level >= 61 && !pet.isStarter) return 0;
    if (mode === 'fill') {
      const remain = Math.max(1, expForLevel(pet.level) - pet.exp);
      const needed = Math.ceil(remain / item.expAmount);
      return Math.max(1, Math.min(cappedOwned, needed));
    }
    const sim = cloneSprite(pet);
    let used = 0;
    const cap = Math.min(cappedOwned, req);
    for (let i = 0; i < cap; i++) {
      if (sim.level >= MAX_LEVEL) break;
      if (sim.level >= 61 && !sim.isStarter) break;
      addExp(sim, item.expAmount, costumeBonus);
      used += 1;
    }
    return used;
  }
  if (item.evBoost) {
    const room = Math.min(MAX_EV_TOTAL - getTotalEvs(pet.evs), MAX_EV_SINGLE - pet.evs[evStat]);
    if (room <= 0) return 0;
    const needed = Math.ceil(room / item.evBoost);
    if (mode === 'fill') return Math.max(1, Math.min(cappedOwned, needed));
    return Math.max(1, Math.min(cappedOwned, req, needed));
  }
  return 1;
}

/** 批量连续使用秘制升级大餐，合并为一次成长结算并绝不浪费满级后的份数 */
function applyBatchLevelUpDishesBag(
  pet: SpriteInstance,
  count: number,
  costumeBonus: CostumeDef['bonus'] | undefined,
): { used: number; gain: LevelUpGain | null } {
  const fromLevel = pet.level;
  const before = calcStats(pet, costumeBonus);
  let used = 0;
  let canEvolveTo: string | undefined;
  const newlyLearnedSkillIds: string[] = [];

  for (let i = 0; i < count; i++) {
    if (pet.level >= MAX_LEVEL) break;
    const step = useLevelUpDish(pet, costumeBonus);
    if (!step) break;
    used += 1;
    if (step.canEvolveTo) canEvolveTo = step.canEvolveTo;
    for (const sk of step.newlyLearnedSkillIds) {
      if (!newlyLearnedSkillIds.includes(sk)) newlyLearnedSkillIds.push(sk);
    }
  }
  if (used <= 0) return { used: 0, gain: null };
  const after = calcStats(pet, costumeBonus);
  return {
    used,
    gain: {
      fromLevel,
      toLevel: pet.level,
      before,
      after,
      delta: {
        hp: after.hp - before.hp,
        atk: after.atk - before.atk,
        def: after.def - before.def,
        spatk: after.spatk - before.spatk,
        spdef: after.spdef - before.spdef,
        spd: after.spd - before.spd,
      },
      newlyLearnedSkillIds,
      canEvolveTo,
    },
  };
}

/** 优秀护符手绘厚描边徽章 SVG（替代 lucide 线框，零 404） */
const CharmMedallionSvg: React.FC<{ accent: string; label: string; size?: number }> = ({
  accent,
  label,
  size = 44,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 48 48"
    aria-hidden="true"
    style={{
      width: size,
      height: size,
      flexShrink: 0,
      filter: 'drop-shadow(0 0 6px rgba(255,232,140,0.65)) drop-shadow(0 2px 2px rgba(0,0,0,0.5))',
    }}
  >
    <polygon
      points="24,4 30,14 42,14 35,24 42,34 30,34 24,44 18,34 6,34 13,24 6,14 18,14"
      fill="#FFE878"
      stroke="#1B0904"
      strokeWidth="3"
      strokeLinejoin="round"
    />
    <circle cx="24" cy="24" r="12" fill={accent} stroke="#1B0904" strokeWidth="2.5" />
    <ellipse cx="20" cy="18" rx="4" ry="2.2" transform="rotate(-24 20 18)" fill="#FFFFFF" opacity="0.55" />
    <text
      x="24"
      y="29"
      textAnchor="middle"
      fontSize="13"
      fontWeight="900"
      fill="#FFFDF6"
      stroke="#1B0904"
      strokeWidth="2.5"
      style={{ paintOrder: 'stroke fill' }}
    >
      {label}
    </text>
  </svg>
);

const StarburstTag: React.FC<{ tag: CostumeDef['tag'] }> = ({ tag }) => (
  <div
    style={{
      position: 'absolute',
      top: 6,
      left: 6,
      width: 34,
      height: 34,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 3,
    }}
  >
    <svg width="34" height="34" viewBox="0 0 36 36" aria-hidden="true" style={{ position: 'absolute', inset: 0 }}>
      <polygon
        points="18,1 22,8 30,5 28,13 35,18 28,23 30,31 22,28 18,35 14,28 6,31 8,23 1,18 8,13 6,5 14,8"
        fill={TAG_STYLE[tag].fill}
        stroke="#1B0904"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
    </svg>
    <span style={{ position: 'relative', zIndex: 1, fontSize: 13, fontWeight: 900, color: TAG_STYLE[tag].text, lineHeight: 1 }}>
      {tag}
    </span>
  </div>
);

const ShopPetSpriteImg: React.FC<{
  speciesId: string;
  isShiny: boolean;
  alt: string;
  maxWidth: number;
  maxHeight: number;
  className?: string;
  extraFilter?: string;
  style?: React.CSSProperties;
}> = ({
  speciesId,
  isShiny,
  alt,
  maxWidth,
  maxHeight,
  className,
  extraFilter,
  style,
}) => {
  const activeKey = `${speciesId}:${isShiny ? 1 : 0}`;
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const useFallback = failedKey === activeKey;
  const src = assetUrl(getSpriteAssetPath(speciesId, isShiny && !useFallback));
  const shinyFilter = getSpriteShinyFilter(speciesId, isShiny, useFallback);
  const computedFilter = [shinyFilter, extraFilter].filter(Boolean).join(' ') || undefined;

  return (
    <img
      key={`${speciesId}:${isShiny ? 1 : 0}:${useFallback ? 'fb' : 'raw'}`}
      src={src}
      alt={alt}
      draggable={false}
      className={className}
      onError={(e) => {
        if (applyLocalAssetFallback(e.currentTarget)) return;
        if (isShiny && !useFallback) setFailedKey(activeKey);
      }}
      style={{
        maxWidth,
        maxHeight,
        objectFit: 'contain',
        filter: computedFilter,
        ...style,
      }}
    />
  );
};

/** 紧凑原版 2013 EXP 升级成长浮层（7 行 <GoldStatRow> + 亮绿 ▲ +N，零死灰 '—'！） */
interface LevelUpOverlayState {
  petName: string;
  displaySpeciesId: string;
  isShiny: boolean;
  expGained: number;
  gain: LevelUpGain;
}

const InlineLevelUpOverlay: React.FC<{
  data: LevelUpOverlayState;
  onClose: () => void;
}> = ({ data, onClose }) => {
  const { gain, petName, displaySpeciesId, isShiny, expGained } = data;
  const lvDiff = gain.toLevel - gain.fromLevel;
  const evolveTargetName = gain.canEvolveTo ? getSpecies(gain.canEvolveTo).name : null;

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 30,
        background:
          'linear-gradient(180deg, rgba(26, 10, 3, 0.34) 0%, rgba(20, 7, 2, 0.74) 24px, rgba(18, 6, 2, 0.82) 100%)',
        borderRadius: '0 0 9px 9px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 14,
        animation: 'fadeIn 140ms ease-out',
      }}
      onClick={onClose}
    >
      <div
        className="flash-subcard"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 548,
          maxWidth: '100%',
          padding: '13px 16px',
          background: 'linear-gradient(180deg, #54210A 0%, #2B0D04 100%)',
          border: '3px solid #FFD34F',
          boxShadow: 'inset 0 1px 0 rgba(255,248,196,0.5), 0 0 26px rgba(255,186,42,0.55), 0 6px 0 #1B0904',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          animation: 'modalPop 220ms cubic-bezier(0.34, 1.56, 0.64, 1)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <span className="flash-gold-ribbon" style={{ fontSize: 15, padding: '4px 18px 4px 12px' }}>
            升级啦！伙伴变强了！
          </span>
          <span
            className="tabular"
            style={{
              padding: '3px 12px',
              borderRadius: 99,
              background: '#0D3B66',
              border: '2px solid #6FE6FF',
              color: '#D8F8FF',
              fontSize: 13,
              fontWeight: 900,
            }}
          >
            {expGained > 0 ? `EXP +${expGained.toLocaleString()}` : `秘制大餐 +${lvDiff} 级`}
          </span>
        </div>

        <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
          {/* Left hero cheer */}
          <div
            className="flash-inset"
            style={{
              width: 204,
              flexShrink: 0,
              padding: '8px 8px',
              background: 'radial-gradient(ellipse at 50% 48%, #7C3F16 0%, #381508 60%, #1C0803 100%)',
              border: '2px solid #E6931B',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <div style={{ fontSize: 15, fontWeight: 900, color: '#FFFDF4' }}>{petName}</div>
            <div style={{ position: 'relative', width: 152, height: 146, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  bottom: 4,
                  width: 122,
                  height: 20,
                  borderRadius: '50%',
                  background: 'radial-gradient(ellipse, rgba(255,232,120,0.85) 0%, transparent 72%)',
                }}
              />
              <ShopPetSpriteImg
                speciesId={displaySpeciesId}
                isShiny={isShiny}
                alt={petName}
                maxWidth={144}
                maxHeight={140}
                className="sprite-idle"
                extraFilter="drop-shadow(0 5px 8px rgba(0,0,0,0.6))"
                style={{ position: 'relative', zIndex: 2 }}
              />
            </div>
            <div className="tabular" style={{ fontSize: 15, fontWeight: 900, color: '#6FE6FF' }}>
              Lv.{gain.fromLevel} → Lv.{gain.toLevel}
            </div>
            {gain.newlyLearnedSkillIds.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, width: '100%' }}>
                <div className="sn-new-skill-ribbon" style={{ fontSize: 13, minWidth: 0, padding: '3px 14px' }}>
                  学会新技能！
                </div>
                <div style={{ fontSize: 13, fontWeight: 900, color: '#A5F0FF', textAlign: 'center', lineHeight: 1.3 }}>
                  {gain.newlyLearnedSkillIds.map((sid) => `「${getSkill(sid).name}」`).join(' ')}
                </div>
              </div>
            )}
            {evolveTargetName && (
              <div
                style={{
                  padding: '3px 9px',
                  borderRadius: 6,
                  background: '#5C3206',
                  border: '1.5px solid #FFE85E',
                  color: '#FFF3A8',
                  fontSize: 13,
                  fontWeight: 900,
                  textAlign: 'center',
                }}
              >
                可进化 → {evolveTargetName}
              </div>
            )}
          </div>

          {/* Right 7 GoldStatRows */}
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
            <GoldStatRow label="等级" value={`Lv.${gain.toLevel}`} delta={lvDiff} isLevel />
            <GoldStatRow label="体力" value={gain.after.hp} delta={gain.delta.hp} />
            <GoldStatRow label="攻击" value={gain.after.atk} delta={gain.delta.atk} />
            <GoldStatRow label="防御" value={gain.after.def} delta={gain.delta.def} />
            <GoldStatRow label="特攻" value={gain.after.spatk} delta={gain.delta.spatk} />
            <GoldStatRow label="特防" value={gain.after.spdef} delta={gain.delta.spdef} />
            <GoldStatRow label="速度" value={gain.after.spd} delta={gain.delta.spd} />
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 2 }}>
          <button type="button" className="sn-btn-slant" onClick={onClose} style={{ padding: '6px 28px', fontSize: 14 }}>
            太棒了！
          </button>
        </div>
      </div>
    </div>
  );
};

/** 1. 时尚服装任你拿（2013 炫蓝聚光灯换装台 · 3×2 全身真实换装立绘，移除无关趣丸号栏） */
export const CostumeRoomModal: React.FC<SingleShopModalProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  authoritativeAction,
}) => {
  const heroGender: 'boy' | 'girl' = save.gender === 'F' ? 'girl' : 'boy';
  const [buyingCostumeId, setBuyingCostumeId] = useState<string | null>(null);
  const buyingCostumeRef = useRef(false);

  const equippedCostume = COSTUMES_BY_ID[save.equippedCostumeId] ?? COSTUMES[0];

  const { totalCharm, totalCostumeCp } = useMemo(() => {
    const owned = new Set(save.ownedCostumes.length > 0 ? save.ownedCostumes : ['starter_cap']);
    let sum = 0;
    for (const id of owned) sum += COSTUMES_BY_ID[id]?.charmValue ?? 0;
    const charm = Math.max(COSTUMES_BY_ID[save.equippedCostumeId]?.charmValue ?? 120, sum);
    return { totalCharm: charm, totalCostumeCp: Math.floor(charm * 0.2) };
  }, [save.ownedCostumes, save.equippedCostumeId]);

  const handleAction = async (c: CostumeDef) => {
    if (save.equippedCostumeId === c.id || buyingCostumeRef.current) return;
    if (save.ownedCostumes.includes(c.id) || c.pricePearls === 0) {
      onUpdateSave((prev) => ({
        ...prev,
        ownedCostumes: prev.ownedCostumes.includes(c.id) ? prev.ownedCostumes : [...prev.ownedCostumes, c.id],
        equippedCostumeId: c.id,
      }));
      audio.playSfx('buff');
      onToast(`已换上【${c.name}】！（${c.bonusLabel}）`);
      return;
    }

    const canBuyWithPearls = save.pearls >= c.pricePearls;
    const canBuyWithStamps = Boolean(!canBuyWithPearls && c.priceStamps && save.stamps >= c.priceStamps);
    if (!canBuyWithPearls && !canBuyWithStamps) {
      audio.playSfx('errorBuzz');
      onToast(`珍珠不足！购买【${c.name}】需要 ${c.pricePearls.toLocaleString()} 珍珠。`);
      return;
    }

    if (authoritativeAction?.enabled) {
      buyingCostumeRef.current = true;
      setBuyingCostumeId(c.id);
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionShopBuyCostume({ slotIndex, expectedVersion, costumeId: c.id }),
        );
        if (!res) return;
        audio.playSfx('levelUp');
        if (res.result.currency === 'stamps') {
          onToast(`用 ${res.result.cost} 张邮票换上【${res.result.costumeName}】！`);
        } else {
          onToast(
            `成功购买并穿上【${res.result.costumeName}】！装扮战力 +${Math.floor(c.charmValue * 0.2)}`,
          );
        }
      } finally {
        buyingCostumeRef.current = false;
        setBuyingCostumeId(null);
      }
      return;
    }

    if (canBuyWithPearls) {
      onUpdateSave((prev) => ({
        ...prev,
        pearls: prev.pearls - c.pricePearls,
        ownedCostumes: [...prev.ownedCostumes, c.id],
        equippedCostumeId: c.id,
      }));
      audio.playSfx('rouletteWin');
      onToast(`成功购买并穿上【${c.name}】！装扮战力 +${Math.floor(c.charmValue * 0.2)}`);
      return;
    }
    if (canBuyWithStamps && c.priceStamps) {
      onUpdateSave((prev) => ({
        ...prev,
        stamps: prev.stamps - c.priceStamps!,
        ownedCostumes: [...prev.ownedCostumes, c.id],
        equippedCostumeId: c.id,
      }));
      audio.playSfx('rouletteWin');
      onToast(`用 ${c.priceStamps} 张邮票换上【${c.name}】！`);
    }
  };

  return (
    <FlashModal
      title="时尚服装任你拿"
      icon="costume"
      variant="blue_steel"
      width={896}
      height={568}
      onClose={onClose}
      headerLeft={
        <span
          className="flash-currency-pill tabular"
          style={{ background: '#072A4D', borderColor: '#6EE7FF', color: '#E0FAFF' }}
        >
          装扮战力 +{totalCostumeCp}
        </span>
      }
      headerRight={
        <>
          <span className="flash-currency-pill">
            <PearlDot size={16} />
            {save.pearls.toLocaleString()}
          </span>
          <span
            className="flash-currency-pill tabular"
            style={{ background: '#0B3560', borderColor: '#FFD34F', color: '#FFF0A0' }}
          >
            总魅力 {totalCharm}
          </span>
        </>
      }
      bodyStyle={{
        padding: '10px 14px 12px',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '4px 10px',
          borderRadius: 8,
          background: 'rgba(6, 26, 52, 0.72)',
          border: '1.6px solid #3AA8F0',
          flexShrink: 0,
        }}
      >
        <span style={{ fontSize: 12.5, fontWeight: 900, color: '#C8F4FF' }}>
          当前穿戴：<strong style={{ color: '#FFE866' }}>{equippedCostume?.name ?? '冒险帽'}</strong>
          <span style={{ marginLeft: 8, color: '#9BE0FF', fontWeight: 800 }}>
            {equippedCostume?.bonusLabel ?? ''}
          </span>
        </span>
        <span className="tabular" style={{ fontSize: 12, fontWeight: 900, color: '#FFE499' }}>
          已收集 {Math.max(1, save.ownedCostumes.length)} / {COSTUMES.length} 套
        </span>
      </div>

      <div className="w24-costume-stage">
        {COSTUMES.map((c) => {
          const equipped = save.equippedCostumeId === c.id;
          const owned = save.ownedCostumes.includes(c.id) || c.pricePearls === 0;
          const useStampBtn = Boolean(
            save.pearls < c.pricePearls && c.priceStamps && save.stamps >= c.priceStamps,
          );
          const canAfford = owned || save.pearls >= c.pricePearls || useStampBtn;
          const cpAdd = Math.floor(c.charmValue * 0.2);

          return (
            <div
              key={c.id}
              className={`w24-costume-card ${equipped ? 'is-active' : ''}`}
            >
              <div className="w24-costume-beam" aria-hidden="true" />
              <StarburstTag tag={c.tag} />
              <span
                className="tabular"
                style={{
                  position: 'absolute',
                  top: 7,
                  right: 7,
                  zIndex: 3,
                  padding: '2px 7px',
                  borderRadius: 99,
                  background: '#06203E',
                  border: '1.6px solid #72EAFF',
                  color: '#C8F7FF',
                  fontSize: 11.5,
                  fontWeight: 900,
                }}
              >
                装扮战力 +{cpAdd}
              </span>

              <div
                style={{
                  position: 'relative',
                  flex: 1,
                  minHeight: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingBottom: 4,
                  zIndex: 2,
                }}
              >
                <div className="w24-costume-plinth" aria-hidden="true" />
                <img
                  src={assetUrl(resolveHeroCostumeSprite(heroGender, c.id))}
                  alt={c.name}
                  draggable={false}
                  style={{
                    position: 'relative',
                    zIndex: 2,
                    maxHeight: 'min(156px, 100%)',
                    width: 'auto',
                    objectFit: 'contain',
                    filter: 'drop-shadow(0 6px 8px rgba(4,16,38,0.75))',
                  }}
                />
                <span
                  className="tabular"
                  style={{
                    position: 'absolute',
                    right: 2,
                    bottom: 4,
                    zIndex: 3,
                    padding: '2px 8px',
                    borderRadius: 99,
                    background: 'linear-gradient(180deg, #FFF394 0%, #E89614 100%)',
                    border: '1.8px solid #160502',
                    color: '#2B0F02',
                    fontSize: 11.5,
                    fontWeight: 900,
                  }}
                >
                  魅力 {c.charmValue}
                </span>
              </div>

              <div style={{ textAlign: 'center', position: 'relative', zIndex: 2, marginTop: 2 }}>
                <div
                  style={{
                    fontSize: 14,
                    fontWeight: 900,
                    color: '#FFFFFF',
                    lineHeight: 1.2,
                    textShadow: '0 1.5px 0 #041A33',
                  }}
                >
                  {c.name}
                </div>
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: 800,
                    color: '#FFF2A8',
                    margin: '2px 0 5px',
                    lineHeight: 1.25,
                    whiteSpace: 'normal',
                  }}
                >
                  {c.bonusLabel}
                </div>
                {equipped ? (
                  <button
                    type="button"
                    disabled
                    className="flash-btn-green"
                    style={{ width: '100%', padding: '5px 8px', fontSize: 13, filter: 'none', opacity: 0.96 }}
                  >
                    ✓ 已穿戴
                  </button>
                ) : owned ? (
                  <button
                    type="button"
                    className="sn-btn-slant"
                    disabled={buyingCostumeId !== null}
                    onClick={() => void handleAction(c)}
                    style={{ width: '100%', padding: '5px 10px', fontSize: 13 }}
                  >
                    换上这件
                  </button>
                ) : (
                  <button
                    type="button"
                    className="sn-btn-slant"
                    disabled={!canAfford || buyingCostumeId !== null}
                    onClick={() => void handleAction(c)}
                    style={{ width: '100%', padding: '5px 10px', fontSize: 13 }}
                  >
                    {buyingCostumeId === c.id ? (
                      useStampBtn ? '兑换中…' : '购买中…'
                    ) : useStampBtn ? (
                      <>
                        <StampBadge size={14} /> {c.priceStamps} 邮票兑换
                      </>
                    ) : (
                      <>
                        <PearlDot size={14} /> {c.pricePearls.toLocaleString()} 购买
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </FlashModal>
  );
};

/** 2. 道具商城（暖棕 4px 点阵 ShopDotCard + ×1/×5 + >=10,000 珍珠内联确认 + 卖出回收） */
export const ItemShopModal: React.FC<SingleShopModalProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  onSellItem,
  authoritativeAction,
}) => {
  const [cat, setCat] = useState<ShopCategory>('supply');
  const [buyQty, setBuyQty] = useState<1 | 5>(1);
  const [sellQty, setSellQty] = useState<1 | 5>(1);
  const [buying, setBuying] = useState(false);
  const buyingRef = useRef(false);
  const [pendingConfirm, setPendingConfirm] = useState<
    | { mode: 'buy'; item: ItemDef; qty: number; total: number }
    | { mode: 'sell'; item: ItemDef; qty: number; total: number }
    | null
  >(null);

  const supplyItems = useMemo(
    () =>
      ALL_ITEMS.filter(
        (i) => i.pricePearls > 0 && (i.category === 'ball' || i.category === 'heal'),
      ),
    [],
  );

  const growthItems = useMemo(
    () =>
      ALL_ITEMS.filter(
        (i) => i.pricePearls > 0 && (i.category === 'growth' || i.category === 'special'),
      ),
    [],
  );

  const sellableItems = useMemo(
    () =>
      ALL_ITEMS.filter((i) => (save.items[i.id] ?? 0) > 0 && getItemSellPrice(i) > 0),
    [save.items],
  );

  const executeBuy = async (item: ItemDef, actual: number) => {
    if (buyingRef.current) return;
    const cost = item.pricePearls * actual;
    if (save.pearls < cost) {
      audio.playSfx('errorBuzz');
      onToast(`珍珠不足！购买 ${actual} 个【${item.name}】需要 ${cost.toLocaleString()} 珍珠。`);
      return;
    }

    if (authoritativeAction?.enabled) {
      buyingRef.current = true;
      setBuying(true);
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionShopBuyItem({ slotIndex, expectedVersion, itemId: item.id, count: actual }),
        );
        setPendingConfirm(null);
        if (!res) return;
        audio.playSfx('coin');
        onToast(
          `成功购买【${res.result.itemName}】×${res.result.count}（-${res.result.totalCost.toLocaleString()} 珍珠）！`,
        );
      } finally {
        buyingRef.current = false;
        setBuying(false);
      }
      return;
    }

    onUpdateSave((prev) => {
      const cap = item.stackCap ?? item.stackLimit;
      const cur = prev.items[item.id] ?? 0;
      const take = Math.min(actual, Math.max(0, cap - cur));
      const finalCost = item.pricePearls * take;
      if (take <= 0 || prev.pearls < finalCost) return prev;
      return {
        ...prev,
        pearls: prev.pearls - finalCost,
        items: { ...prev.items, [item.id]: cur + take },
      };
    });
    setPendingConfirm(null);
    audio.playSfx('coin');
    onToast(`成功购买【${item.name}】×${actual}（-${cost.toLocaleString()} 珍珠）！`);
  };

  const requestBuy = (item: ItemDef, qty: number) => {
    if (buyingRef.current) return;
    const owned = save.items[item.id] ?? 0;
    const cap = item.stackCap ?? item.stackLimit;
    if (owned >= cap) {
      audio.playSfx('errorBuzz');
      onToast(`【${item.name}】已达背包上限（${cap}）！`);
      return;
    }
    const actual = Math.min(qty, cap - owned);
    const total = item.pricePearls * actual;
    if (save.pearls < total) {
      audio.playSfx('errorBuzz');
      onToast(`珍珠不足！需要 ${total.toLocaleString()} 珍珠。`);
      return;
    }
    if (total >= HIGH_SPEND_CONFIRM_THRESHOLD) {
      audio.playSfx('click');
      setPendingConfirm({ mode: 'buy', item, qty: actual, total });
      return;
    }
    void executeBuy(item, actual);
  };

  const executeSell = (item: ItemDef, actual: number) => {
    const unit = getItemSellPrice(item);
    const total = unit * actual;
    if (onSellItem) {
      onSellItem(item.id, actual);
    } else {
      onUpdateSave((prev) => {
        const cur = prev.items[item.id] ?? 0;
        const take = Math.min(actual, cur);
        if (take <= 0) return prev;
        return {
          ...prev,
          pearls: prev.pearls + unit * take,
          items: { ...prev.items, [item.id]: cur - take },
        };
      });
    }
    setPendingConfirm(null);
    audio.playSfx('coin');
    onToast(`已回收【${item.name}】×${actual}，获得 +${total.toLocaleString()} 珍珠！`);
  };

  const requestSell = (item: ItemDef, qty: number) => {
    const owned = save.items[item.id] ?? 0;
    if (owned <= 0) return;
    const actual = Math.min(qty, owned);
    const total = getItemSellPrice(item) * actual;
    if (RARE_SELL_IDS.has(item.id) || total >= HIGH_SPEND_CONFIRM_THRESHOLD) {
      audio.playSfx('click');
      setPendingConfirm({ mode: 'sell', item, qty: actual, total });
      return;
    }
    executeSell(item, actual);
  };

  const activeBuyList = cat === 'supply' ? supplyItems : growthItems;

  return (
    <FlashModal
      title="道具商城"
      icon="shop"
      variant="crimson"
      width={888}
      height={514}
      onClose={onClose}
      headerRight={
        <span className="flash-currency-pill tabular">
          <PearlDot size={16} />
          {save.pearls.toLocaleString()}
        </span>
      }
      bodyStyle={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 9, overflow: 'hidden' }}
    >
      {/* Tabs + Quantity Toggle */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexShrink: 0, flexWrap: 'wrap' }}>
        <div className="sn-tabs">
          {(
            [
              ['supply', `补给与球 (${supplyItems.length})`],
              ['growth', `培育与特产 (${growthItems.length})`],
              ['sell', `卖出回收 (${sellableItems.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`sn-tab ${cat === id ? 'active' : ''}`}
              onClick={() => {
                audio.playSfx('click');
                setCat(id);
                setPendingConfirm(null);
              }}
              style={{ padding: '6px 16px', fontSize: 13 }}
            >
              {label}
            </button>
          ))}
        </div>

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span style={{ fontSize: 13, fontWeight: 800, color: '#FFE4A3' }}>
            {cat === 'sell' ? '单次卖出：' : '快捷数量：'}
          </span>
          {([1, 5] as const).map((q) => {
            const active = cat === 'sell' ? sellQty === q : buyQty === q;
            return (
              <button
                key={q}
                type="button"
                onClick={() => {
                  audio.playSfx('click');
                  if (cat === 'sell') setSellQty(q);
                  else setBuyQty(q);
                }}
                style={{
                  padding: '4px 12px',
                  borderRadius: 6,
                  fontSize: 13,
                  fontWeight: 900,
                  background: active
                    ? 'linear-gradient(180deg, #FFE878 0%, #E89614 100%)'
                    : '#2F1208',
                  color: active ? '#2A0E04' : '#FFE4A3',
                  border: active ? '2px solid #FFF5BE' : '1.8px solid #8A5218',
                  boxShadow: '0 2px 0 #1B0904',
                }}
              >
                ×{q}
              </button>
            );
          })}
        </div>
      </div>

      {/* Inline High-Spend / Rare-Sell Confirmation Bar (ZERO native confirm!) */}
      {pendingConfirm && (
        <div
          role="alert"
          style={{
            flexShrink: 0,
            padding: '8px 14px',
            borderRadius: 8,
            background:
              pendingConfirm.mode === 'buy'
                ? 'linear-gradient(90deg, #5B2406 0%, #7C3409 50%, #5B2406 100%)'
                : 'linear-gradient(90deg, #4F1420 0%, #701C2C 50%, #4F1420 100%)',
            border: '2.5px solid #FFE85E',
            boxShadow: '0 0 14px rgba(255,216,76,0.45), 0 3px 0 #1B0904',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 14, fontWeight: 900, color: '#FFFDF4' }}>
            <ItemSpriteIcon itemId={pendingConfirm.item.id} size={28} />
            <span>
              {pendingConfirm.mode === 'buy'
                ? `确认花费 ${pendingConfirm.total.toLocaleString()} 珍珠购买 ${pendingConfirm.qty} 个【${pendingConfirm.item.name}】？`
                : `确认回收 ${pendingConfirm.qty} 个珍贵道具【${pendingConfirm.item.name}】，换取 ${pendingConfirm.total.toLocaleString()} 珍珠？`}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="sn-btn-slant"
              disabled={buying}
              onClick={() => {
                if (pendingConfirm.mode === 'buy') {
                  void executeBuy(pendingConfirm.item, pendingConfirm.qty);
                } else {
                  executeSell(pendingConfirm.item, pendingConfirm.qty);
                }
              }}
              style={{ padding: '4px 18px', fontSize: 13 }}
            >
              {buying && pendingConfirm.mode === 'buy' ? '购买中…' : '确认'}
            </button>
            <button
              type="button"
              className="sn-btn-slant sn-btn-slant--bronze"
              disabled={buying}
              onClick={() => {
                audio.playSfx('click');
                setPendingConfirm(null);
              }}
              style={{ padding: '4px 16px', fontSize: 13 }}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {/* Grid body */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          paddingRight: 4,
        }}
      >
        {cat !== 'sell' ? (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: 10,
              alignContent: 'start',
            }}
          >
            {activeBuyList.map((item) => {
              const owned = save.items[item.id] ?? 0;
              const cap = item.stackCap ?? item.stackLimit;
              const unitCost = item.pricePearls;
              const activeCost = unitCost * buyQty;
              const isHot = HOT_SHOP_IDS.has(item.id);
              const canAffordMain = owned < cap && save.pearls >= activeCost;
              const effectTag = item.shortEffect ?? getSlotMicroBadge(item);

              return (
                <div key={item.id} className="w24-shop-card">
                  <div className="w24-shop-card-head">
                    <span className="w24-shop-card-name" title={item.name}>
                      {item.name}
                    </span>
                    <span className={`w24-shop-card-tag ${isHot ? 'w24-shop-card-tag--hot' : ''}`}>
                      {isHot ? `热 · ${effectTag}` : effectTag}
                    </span>
                  </div>

                  <div className="w24-shop-card-body">
                    <div className="w24-shop-card-pedestal">
                      <ItemSpriteIcon itemId={item.id} size={52} />
                    </div>
                    <div className="w24-shop-card-info">
                      <div className="w24-shop-card-desc" title={item.description}>
                        {item.description}
                      </div>
                      <div className="w24-shop-stock-text tabular">
                        持有 {owned}/{cap}
                        {item.minMaxLevelNote ? ` · ${item.minMaxLevelNote}` : ''}
                      </div>
                    </div>
                  </div>

                  <div className="w24-shop-card-foot">
                    <span className="w24-shop-price-tag tabular" title={buyQty === 5 ? `单价 ${unitCost.toLocaleString()} × 5` : undefined}>
                      <PearlDot size={14} />
                      <span>{activeCost.toLocaleString()}</span>
                    </span>
                    <button
                      type="button"
                      className="sn-btn-slant"
                      disabled={!canAffordMain || owned >= cap || buying}
                      onClick={() => requestBuy(item, buyQty)}
                      style={{ padding: '4px 15px', minHeight: 28, fontSize: 12.5, flexShrink: 0 }}
                    >
                      {owned >= cap ? '已满' : `买×${buyQty}`}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : sellableItems.length === 0 ? (
          <div
            className="flash-inset"
            style={{
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 14,
              fontWeight: 800,
              color: '#EAD2AC',
            }}
          >
            背包里暂时没有可回收的道具，泡温泉或冒险可得温泉蛋与补给！
          </div>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: 10,
              alignContent: 'start',
            }}
          >
            {sellableItems.map((item) => {
              const owned = save.items[item.id] ?? 0;
              const unit = getItemSellPrice(item);
              const actualQty = Math.min(sellQty, owned);
              const isOnsenEgg =
                item.id === 'hotspring_egg_red' || item.id === 'hotspring_egg_white';

              return (
                <div key={item.id} className="w24-shop-card">
                  <div className="w24-shop-card-head">
                    <span className="w24-shop-card-name" title={item.name}>
                      {item.name}
                    </span>
                    <span className={`w24-shop-card-tag ${isOnsenEgg ? 'w24-shop-card-tag--hot' : ''}`}>
                      {isOnsenEgg ? '全额兑换' : '50% 回收'}
                    </span>
                  </div>

                  <div className="w24-shop-card-body">
                    <div className="w24-shop-card-pedestal">
                      <ItemSpriteIcon itemId={item.id} size={52} />
                    </div>
                    <div className="w24-shop-card-info">
                      <div className="w24-shop-card-desc" title={item.description}>
                        {item.description}
                      </div>
                      <div className="w24-shop-stock-text tabular">
                        持有 {owned} · 单价 +{unit.toLocaleString()}
                      </div>
                    </div>
                  </div>

                  <div className="w24-shop-card-foot">
                    <span className="w24-shop-price-tag tabular">
                      <PearlDot size={14} />
                      <span>+{(unit * actualQty).toLocaleString()}</span>
                    </span>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      {owned > 1 && (
                        <button
                          type="button"
                          onClick={() => requestSell(item, owned)}
                          style={{
                            padding: '4px 8px',
                            borderRadius: 6,
                            fontSize: 11.5,
                            fontWeight: 900,
                            background: '#5C240E',
                            border: '1.5px solid #F4C453',
                            color: '#FFE88A',
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          全卖
                        </button>
                      )}
                      <button
                        type="button"
                        className="sn-btn-slant"
                        disabled={owned <= 0}
                        onClick={() => requestSell(item, actualQty)}
                        style={{ padding: '4px 13px', minHeight: 28, fontSize: 12.5, flexShrink: 0 }}
                      >
                        卖×{actualQty}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </FlashModal>
  );
};

/** 3. 我的背包（5 页签 + 左 4×3 亮奶油方格分页 + 右详情检视 + 2×3 交互式 6 宠目标条 + 原地升级成长窗） */
export const BagModal: React.FC<SingleShopModalProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  onOpenParty,
  onOpenHatchery,
  onOpenActivities,
  onExchangeEgg,
  onSellItem,
  onUseItem,
}) => {
  const [tab, setTab] = useState<BagTabKey>('all');
  const [page, setPage] = useState(1);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [qtyMode, setQtyMode] = useState<BatchQtyMode>(1);
  const [evStat, setEvStat] = useState<StatKey>('atk');
  const [targetNature, setTargetNature] = useState<string>('固执Ⅱ');
  const [natureUpgradeMode, setNatureUpgradeMode] = useState<'preset' | 'upgrade'>('preset');
  const [petFeedback, setPetFeedback] = useState<
    Record<string, { id: number; text: string; tone: 'green' | 'blue' | 'gold' }>
  >({});
  const [levelUpData, setLevelUpData] = useState<LevelUpOverlayState | null>(null);

  const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
  const evBoostAmt = ITEMS.ev_fruit?.evBoost ?? 15;

  const ownedItems = useMemo(
    () => ALL_ITEMS.filter((it) => (save.items[it.id] ?? 0) > 0),
    [save.items],
  );

  const tabCounts = useMemo(() => {
    const counts: Record<BagTabKey, number> = {
      all: ownedItems.length,
      heal: 0,
      growth: 0,
      ball: 0,
      special: 0,
    };
    for (const it of ownedItems) {
      const cat = it.bagCategory ?? it.category;
      if (cat === 'heal') counts.heal += 1;
      else if (cat === 'growth') counts.growth += 1;
      else if (cat === 'ball') counts.ball += 1;
      else counts.special += 1;
    }
    return counts;
  }, [ownedItems]);

  const filteredItems = useMemo(() => {
    if (tab === 'all') return ownedItems;
    return ownedItems.filter((it) => (it.bagCategory ?? it.category) === tab);
  }, [ownedItems, tab]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / BAG_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = useMemo(
    () => filteredItems.slice((safePage - 1) * BAG_PAGE_SIZE, safePage * BAG_PAGE_SIZE),
    [filteredItems, safePage],
  );

  // Auto-select first item in filtered tab when selection is absent or emptied
  useEffect(() => {
    if (
      selectedItemId &&
      (save.items[selectedItemId] ?? 0) > 0 &&
      filteredItems.some((i) => i.id === selectedItemId)
    ) {
      return;
    }
    setSelectedItemId(filteredItems[0]?.id ?? null);
    setQtyMode(1);
  }, [filteredItems, save.items, selectedItemId]);

  useEffect(() => {
    setPage(1);
  }, [tab]);

  const activeItem =
    selectedItemId && (save.items[selectedItemId] ?? 0) > 0 ? ITEMS[selectedItemId] ?? null : null;
  const activeOwned = activeItem ? (save.items[activeItem.id] ?? 0) : 0;

  const showPetPop = (uid: string, text: string, tone: 'green' | 'blue' | 'gold' = 'green') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setPetFeedback((prev) => ({ ...prev, [uid]: { id, text, tone } }));
    window.setTimeout(() => {
      setPetFeedback((prev) => {
        if (prev[uid]?.id !== id) return prev;
        const next = { ...prev };
        delete next[uid];
        return next;
      });
    }, 1150);
  };

  const handleExchangeOnsenEgg = (
    itemId: 'hotspring_egg_red' | 'hotspring_egg_white',
    qty: number,
  ) => {
    const owned = save.items[itemId] ?? 0;
    const actual = Math.min(qty, owned);
    if (actual <= 0) return;
    const unit = itemId === 'hotspring_egg_red' ? 2500 : 1200;
    const total = unit * actual;
    if (onExchangeEgg) {
      onExchangeEgg(itemId, actual);
    } else if (onSellItem) {
      onSellItem(itemId, actual);
    } else {
      onUpdateSave((prev) => {
        const cur = prev.items[itemId] ?? 0;
        const take = Math.min(actual, cur);
        if (take <= 0) return prev;
        return {
          ...prev,
          pearls: prev.pearls + unit * take,
          items: { ...prev.items, [itemId]: cur - take },
        };
      });
    }
    audio.playSfx('coin');
    onToast(`兑换【${ITEMS[itemId]?.name ?? '温泉蛋'}】×${actual}，获得 +${total.toLocaleString()} 珍珠！`);
  };

  const handleUseOnPet = (pet: SpriteInstance) => {
    if (!activeItem || activeOwned <= 0) return;
    const nm = pet.nickname?.trim() || getSpecies(pet.speciesId).name;
    const check = canUseItemOnPet(activeItem.id, pet, 'bag', {
      costumeBonus,
      targetStat: activeItem.evBoost ? evStat : undefined,
    });
    if (!check.ok) {
      audio.playSfx('errorBuzz');
      onToast(`${nm}：${check.reason ?? '暂时无法使用该道具'}`);
      return;
    }

    const useCount = supportsBatchStepper(activeItem)
      ? computeBatchCount(activeItem, pet, activeOwned, qtyMode, evStat, costumeBonus)
      : 1;
    if (useCount <= 0) {
      audio.playSfx('errorBuzz');
      return;
    }

    if (onUseItem) {
      onUseItem(activeItem.id, pet.uid, useCount, {
        evStat: activeItem.evBoost ? evStat : undefined,
        nature: activeItem.natureTonic ? targetNature : undefined,
      });
      return;
    }

    // 1. 恢复药水（严禁复活 0 HP 濒死宠，已由 canUseItemOnPet 守卫）
    if (activeItem.healHp || activeItem.healRatio) {
      const maxHp = calcStats(pet, costumeBonus).hp;
      const totalAdd = activeItem.healRatio ? maxHp : (activeItem.healHp ?? 0) * useCount;
      const healed = Math.min(maxHp - pet.hp, totalAdd);
      onUpdateSave((prev) => {
        const curQty = prev.items[activeItem.id] ?? 0;
        const take = Math.min(useCount, curQty);
        if (take <= 0) return prev;
        const party = prev.party.map(cloneSprite);
        const t = party.find((p) => p.uid === pet.uid);
        if (!t || t.hp <= 0) return prev;
        const b = COSTUMES_BY_ID[prev.equippedCostumeId]?.bonus;
        const capHp = calcStats(t, b).hp;
        if (t.hp >= capHp) return prev;
        const add = activeItem.healRatio ? capHp : (activeItem.healHp ?? 0) * take;
        t.hp = Math.min(capHp, t.hp + add);
        return { ...prev, party, items: { ...prev.items, [activeItem.id]: curQty - take } };
      });
      audio.playSfx('heal');
      showPetPop(pet.uid, `+${healed} HP`, 'green');
      onToast(`为「${nm}」使用 ${activeItem.name} ×${useCount}，体力 +${healed}！`);
      return;
    }

    // 2. PP 活力剂
    if (activeItem.restorePp) {
      onUpdateSave((prev) => {
        const curQty = prev.items[activeItem.id] ?? 0;
        if (curQty <= 0) return prev;
        const party = prev.party.map(cloneSprite);
        const t = party.find((p) => p.uid === pet.uid);
        if (!t) return prev;
        for (const sid of t.skillIds) {
          const full = getSkill(sid).pp;
          t.skillPps[sid] = Math.min(full, (t.skillPps[sid] ?? full) + activeItem.restorePp!);
        }
        return { ...prev, party, items: { ...prev.items, [activeItem.id]: curQty - 1 } };
      });
      audio.playSfx('heal');
      showPetPop(pet.uid, `PP +${activeItem.restorePp}`, 'blue');
      onToast(`「${nm}」全部招式恢复 +${activeItem.restorePp} PP！`);
      return;
    }

    // 3. 甜甜圈（批量喂食 + 触发真实升级成长窗）
    if (activeItem.expAmount) {
      const totalExp = activeItem.expAmount * useCount;
      const preview = cloneSprite(pet);
      const gain = addExp(preview, totalExp, costumeBonus);
      onUpdateSave((prev) => {
        const curQty = prev.items[activeItem.id] ?? 0;
        const take = Math.min(useCount, curQty);
        if (take <= 0) return prev;
        const party = prev.party.map(cloneSprite);
        const t = party.find((p) => p.uid === pet.uid);
        if (!t) return prev;
        const b = COSTUMES_BY_ID[prev.equippedCostumeId]?.bonus;
        addExp(t, activeItem.expAmount! * take, b);
        const heartInc = (activeItem.id === 'donut_large' ? 1 : 0.35) * take;
        t.friendship = Math.min(5, (t.friendship ?? 3) + heartInc);
        return { ...prev, party, items: { ...prev.items, [activeItem.id]: curQty - take } };
      });
      audio.playSfx(gain ? 'levelUp' : 'heartPop');
      showPetPop(
        pet.uid,
        gain ? `Lv.${gain.toLevel}!` : `+${totalExp.toLocaleString()} EXP`,
        gain ? 'gold' : 'blue',
      );
      if (gain) {
        setLevelUpData({
          petName: nm,
          displaySpeciesId: getDisplaySpeciesId(pet),
          isShiny: isSpriteShiny(pet),
          expGained: totalExp,
          gain,
        });
      } else {
        onToast(`「${nm}」吃下 ${activeItem.name} ×${useCount}，EXP +${totalExp.toLocaleString()}！`);
      }
      return;
    }

    // 4. 秘制升级大餐（支持批量连续升级，自动在 Lv.100 停止不浪费！）
    if (activeItem.levelUpOne) {
      const preview = cloneSprite(pet);
      const { used, gain } = applyBatchLevelUpDishesBag(preview, useCount, costumeBonus);
      if (used <= 0 || !gain) {
        audio.playSfx('errorBuzz');
        onToast(`「${nm}」已达到满级 Lv.${MAX_LEVEL}！`);
        return;
      }
      onUpdateSave((prev) => {
        const curQty = prev.items[activeItem.id] ?? 0;
        const cap = Math.min(used, curQty);
        if (cap <= 0) return prev;
        const party = prev.party.map(cloneSprite);
        const t = party.find((p) => p.uid === pet.uid);
        if (!t) return prev;
        const batch = applyBatchLevelUpDishesBag(
          t,
          cap,
          COSTUMES_BY_ID[prev.equippedCostumeId]?.bonus,
        );
        if (batch.used <= 0) return prev;
        t.friendship = Math.min(5, (t.friendship ?? 3) + 0.6 * batch.used);
        return { ...prev, party, items: { ...prev.items, [activeItem.id]: curQty - batch.used } };
      });
      audio.playSfx('levelUp');
      showPetPop(pet.uid, `Lv.${gain.toLevel}!`, 'gold');
      setLevelUpData({
        petName: nm,
        displaySpeciesId: getDisplaySpeciesId(pet),
        isShiny: isSpriteShiny(pet),
        expGained: 0,
        gain,
      });
      onToast(`「${nm}」享用 ${activeItem.name} ×${used}，直升 Lv.${gain.fromLevel} → Lv.${gain.toLevel}！`);
      return;
    }

    // 5. 努力值果实
    if (activeItem.evBoost) {
      const statLabel = STAT_OPTIONS.find((s) => s.key === evStat)?.label ?? '攻击';
      const room = Math.min(MAX_EV_TOTAL - getTotalEvs(pet.evs), MAX_EV_SINGLE - pet.evs[evStat]);
      const added = Math.min(room, activeItem.evBoost * useCount);
      if (added <= 0) {
        audio.playSfx('errorBuzz');
        return;
      }
      onUpdateSave((prev) => {
        const curQty = prev.items[activeItem.id] ?? 0;
        const take = Math.min(useCount, curQty);
        if (take <= 0) return prev;
        const party = prev.party.map(cloneSprite);
        const t = party.find((p) => p.uid === pet.uid);
        if (!t) return prev;
        const got = applyEv(
          t,
          evStat,
          activeItem.evBoost! * take,
          COSTUMES_BY_ID[prev.equippedCostumeId]?.bonus,
        );
        if (got <= 0) return prev;
        return { ...prev, party, items: { ...prev.items, [activeItem.id]: curQty - take } };
      });
      audio.playSfx('buff');
      showPetPop(pet.uid, `${statLabel}努力 +${added}`, 'green');
      onToast(`「${nm}」的${statLabel}努力值 +${added}（战力 +${added}）！`);
      return;
    }

    // 6. 努力值重置药剂（全额存入小屋努力值分配仪！）
    if (activeItem.resetEvToPool) {
      const preview = cloneSprite(pet);
      const { refunded } = resetEvsToPool(preview, costumeBonus);
      if (refunded <= 0) {
        audio.playSfx('errorBuzz');
        onToast(`「${nm}」暂无努力值可重置！`);
        return;
      }
      onUpdateSave((prev) => {
        const curQty = prev.items[activeItem.id] ?? 0;
        if (curQty <= 0) return prev;
        const base = ensureV3State(prev);
        const party = base.party.map(cloneSprite);
        const t = party.find((p) => p.uid === pet.uid);
        if (!t) return prev;
        const res = resetEvsToPool(t, COSTUMES_BY_ID[base.equippedCostumeId]?.bonus);
        if (res.refunded <= 0) return prev;
        return {
          ...base,
          party,
          items: { ...base.items, [activeItem.id]: curQty - 1 },
          v3: { ...base.v3, evPool: (base.v3.evPool ?? 0) + res.refunded },
        };
      });
      audio.playSfx('buff');
      showPetPop(pet.uid, `存池 +${refunded}`, 'blue');
      onToast(`已清空「${nm}」努力值，全额 ${refunded} 点已存入小屋努力值分配仪！`);
      return;
    }

    // 7. 个体修炼石
    if (activeItem.ivBoost) {
      const preview = cloneSprite(pet);
      let unlockedShiny = false;
      for (const s of STAT_OPTIONS) {
        if (upgradeIv(preview, s.key, activeItem.ivBoost).unlockedShiny) unlockedShiny = true;
      }
      onUpdateSave((prev) => {
        const curQty = prev.items[activeItem.id] ?? 0;
        if (curQty <= 0) return prev;
        const party = prev.party.map(cloneSprite);
        const t = party.find((p) => p.uid === pet.uid);
        if (!t) return prev;
        for (const s of STAT_OPTIONS) upgradeIv(t, s.key, activeItem.ivBoost!);
        return { ...prev, party, items: { ...prev.items, [activeItem.id]: curQty - 1 } };
      });
      audio.playSfx(unlockedShiny ? 'evolve' : 'buff');
      showPetPop(pet.uid, unlockedShiny ? '五品异色！' : `全天赋 +${activeItem.ivBoost}`, 'gold');
      onToast(
        unlockedShiny
          ? `「${nm}」天赋大涨，觉醒五品彩虹皇冠异色形态！`
          : `「${nm}」六维个体各 +${activeItem.ivBoost}！`,
      );
      return;
    }

    // 8. 品质胶囊
    if (activeItem.qualityUpgrade) {
      const res = useQualityCapsule(cloneSprite(pet), costumeBonus);
      if (!res.ok) {
        audio.playSfx('errorBuzz');
        onToast(res.message);
        return;
      }
      onUpdateSave((prev) => {
        const curQty = prev.items[activeItem.id] ?? 0;
        if (curQty <= 0) return prev;
        const party = prev.party.map(cloneSprite);
        const t = party.find((p) => p.uid === pet.uid);
        if (!t) return prev;
        useQualityCapsule(t, COSTUMES_BY_ID[prev.equippedCostumeId]?.bonus);
        return { ...prev, party, items: { ...prev.items, [activeItem.id]: curQty - 1 } };
      });
      audio.playSfx(res.unlockedShiny ? 'evolve' : 'badge');
      showPetPop(pet.uid, res.unlockedShiny ? '五品异色！' : `${res.newCrown}品皇冠!`, 'gold');
      onToast(`「${nm}」${res.message}`);
      return;
    }

    // 9. 性格培育药剂（支持定向 Ⅱ 阶 或 升阶当前性格至 Ⅱ/Ⅲ 阶）
    if (activeItem.natureTonic) {
      const nextNature =
        natureUpgradeMode === 'upgrade' ? getUpgradedNatureName(pet.nature) : targetNature;
      if (!nextNature) {
        audio.playSfx('errorBuzz');
        onToast(
          pet.nature === '平常'
            ? `「${nm}」当前为【平常】，请切换「定向Ⅱ阶」选择一个进阶性格！`
            : `「${nm}」的【${pet.nature}】已达最高Ⅲ阶性格！`,
        );
        return;
      }
      if (pet.nature === nextNature) {
        audio.playSfx('errorBuzz');
        onToast(`「${nm}」已经是【${nextNature}】性格啦！`);
        return;
      }
      onUpdateSave((prev) => {
        const curQty = prev.items[activeItem.id] ?? 0;
        if (curQty <= 0) return prev;
        const party = prev.party.map(cloneSprite);
        const t = party.find((p) => p.uid === pet.uid);
        if (!t) return prev;
        t.nature = nextNature;
        return { ...prev, party, items: { ...prev.items, [activeItem.id]: curQty - 1 } };
      });
      audio.playSfx('buff');
      showPetPop(pet.uid, nextNature, 'blue');
      onToast(`「${nm}」性格已培育为【${nextNature}】！`);
      return;
    }

    // 10. 精灵还原卡
    if (activeItem.restoreBaseForm) {
      const sp = getSpecies(pet.speciesId);
      const isShowingBase = pet.displaySpeciesId === sp.baseStageId;
      onUpdateSave((prev) => {
        const curQty = prev.items[activeItem.id] ?? 0;
        if (curQty <= 0) return prev;
        const party = prev.party.map(cloneSprite);
        const t = party.find((p) => p.uid === pet.uid);
        if (!t) return prev;
        toggleDisplayStage(t);
        return { ...prev, party, items: { ...prev.items, [activeItem.id]: curQty - 1 } };
      });
      audio.playSfx('buff');
      showPetPop(pet.uid, isShowingBase ? '恢复形态' : '幼态切换!', 'blue');
      onToast(
        isShowingBase
          ? `「${nm}」已恢复【${sp.name}】完整外观！`
          : `「${nm}」已切换为【${getSpecies(sp.baseStageId).name}】萌态（等级与实力不变）！`,
      );
    }
  };

  const megaCandidates = useMemo(
    () =>
      save.party.filter((p) => {
        const sp = getSpecies(p.speciesId);
        return Boolean(sp.megaTo && p.level >= 40);
      }),
    [save.party],
  );

  const dragonOrbCount = save.items.dragon_orb ?? 0;

  return (
    <FlashModal
      title="我的背包"
      icon="bag"
      width={896}
      height={516}
      onClose={() => {
        if (levelUpData) {
          setLevelUpData(null);
          return;
        }
        onClose();
      }}
      headerRight={
        <>
          <span className="flash-currency-pill tabular">
            <PearlDot size={16} />
            {save.pearls.toLocaleString()}
          </span>
          <span className="flash-currency-pill tabular">
            <StampBadge size={16} />
            {save.stamps}
          </span>
        </>
      }
      bodyStyle={{
        padding: '9px 13px',
        display: 'flex',
        flexDirection: 'column',
        gap: 9,
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      {/* 5 crisp rounded-top tabs with count badges */}
      <div className="sn-tabs" style={{ flexShrink: 0, gap: 5 }}>
        {(
          [
            ['all', '全部'],
            ['heal', '恢复药水'],
            ['growth', '经验培育'],
            ['ball', '精灵球'],
            ['special', '特殊与蛋'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`sn-tab ${tab === id ? 'active' : ''}`}
            onClick={() => {
              audio.playSfx('click');
              setTab(id);
            }}
            style={{
              padding: '6px 14px',
              fontSize: 13,
              borderRadius: '8px 8px 0 0',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <span>{label}</span>
            <span
              className="tabular"
              style={{
                padding: '0 6px',
                borderRadius: 99,
                fontSize: 12,
                fontWeight: 900,
                background: tab === id ? '#3B1504' : '#1E0A04',
                color: tab === id ? '#FFE878' : '#E3C69D',
                lineHeight: 1.35,
              }}
            >
              {tabCounts[id]}
            </span>
          </button>
        ))}
      </div>

      {/* Two-column authentic RPG split: Left 46% (4×3 CreamItemSlot) | Right 54% (Inspector + 6 pets) */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 12, overflow: 'hidden' }}>
        {/* Left: 4 cols × 3 rows = 12 bright warm-cream square slots + pagination */}
        <div
          className="flash-inset"
          style={{
            width: '46%',
            flexShrink: 0,
            padding: '10px 12px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 8,
            background: 'linear-gradient(180deg, #3A1609 0%, #210A04 100%)',
            borderColor: '#A8621A',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
            <span style={{ fontSize: 13, fontWeight: 900, color: '#FFE49E' }}>
              道具格位（共 {filteredItems.length} 种）
            </span>
            <span style={{ fontSize: 12, fontWeight: 800, color: '#D7BA90' }}>
              点选格子查看详情
            </span>
          </div>

          <div
            style={{
              flex: 1,
              minHeight: 0,
              display: 'grid',
              gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
              gridTemplateRows: 'repeat(3, minmax(0, 1fr))',
              gap: 9,
              alignItems: 'center',
              justifyItems: 'center',
              padding: '2px 0',
            }}
          >
            {Array.from({ length: BAG_PAGE_SIZE }).map((_, idx) => {
              const item = pageItems[idx];
              if (!item) {
                return <CreamItemSlot key={`empty_${idx}`} empty size={80} />;
              }
              const cnt = save.items[item.id] ?? 0;
              return (
                <CreamItemSlot
                  key={item.id}
                  itemId={item.id}
                  size={80}
                  iconSize={46}
                  count={cnt}
                  badge={getSlotMicroBadge(item)}
                  battleOnly={isBattleOnlyItem(item)}
                  selected={activeItem?.id === item.id}
                  title={`${item.name} ×${cnt} · ${item.shortEffect ?? ''}`}
                  alt={item.name}
                  onClick={() => {
                    audio.playSfx('click');
                    setSelectedItemId(item.id);
                    setQtyMode(1);
                  }}
                />
              );
            })}
          </div>

          {/* Pagination bar */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 14,
              flexShrink: 0,
            }}
          >
            <button
              type="button"
              className="sn-btn-slant sn-btn-slant--bronze"
              disabled={safePage <= 1}
              onClick={() => {
                audio.playSfx('pageFlip');
                setPage((p) => Math.max(1, p - 1));
              }}
              aria-label="上一页"
              style={{ padding: '3px 16px', minHeight: 28, fontSize: 14 }}
            >
              ‹
            </button>
            <span
              className="tabular"
              style={{
                fontSize: 13,
                fontWeight: 900,
                color: '#FFE89E',
                minWidth: 64,
                textAlign: 'center',
              }}
            >
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              className="sn-btn-slant sn-btn-slant--bronze"
              disabled={safePage >= totalPages}
              onClick={() => {
                audio.playSfx('pageFlip');
                setPage((p) => Math.min(totalPages, p + 1));
              }}
              aria-label="下一页"
              style={{ padding: '3px 16px', minHeight: 28, fontSize: 14 }}
            >
              ›
            </button>
          </div>
        </div>

        {/* Right: Top Inspector + Bottom 6-Pet Interactive Target Strip */}
        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            overflow: 'hidden',
          }}
        >
          {!activeItem ? (
            <div
              className="flash-subcard"
              style={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
                padding: 24,
                textAlign: 'center',
              }}
            >
              <ItemSpriteIcon itemId="ball_normal" size={56} />
              <div style={{ fontSize: 15, fontWeight: 900, color: '#FFE8A3' }}>
                当前分类还没有道具哦
              </div>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#DEC39B', lineHeight: 1.5 }}>
                可以去「道具商城」补充精灵球、恢复药水与甜甜圈，或在野外冒险、露天温泉收获特产！
              </div>
            </div>
          ) : (
            <>
              {/* Top Inspector Card (full untruncated text) */}
              <div
                className="flash-subcard"
                style={{
                  padding: '9px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 7,
                  flexShrink: 0,
                  borderColor: '#E6931B',
                  background: 'linear-gradient(180deg, #4B200D 0%, #2C1006 100%)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 11 }}>
                  <div
                    style={{
                      width: 68,
                      height: 68,
                      borderRadius: 9,
                      flexShrink: 0,
                      background:
                        'radial-gradient(circle at 50% 45%, #FFF2BC 0%, #EFC56B 58%, #A96B1B 100%)',
                      border: '2.2px solid #1B0904',
                      boxShadow: 'inset 0 2px 0 rgba(255,254,232,0.85), 0 2px 0 #1B0904',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <ItemSpriteIcon itemId={activeItem.id} size={58} alt={activeItem.name} glow />
                  </div>

                  <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {/* Full untruncated item name + count */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 16, fontWeight: 900, color: '#FFFDF4', lineHeight: 1.2 }}>
                        {activeItem.name}
                      </span>
                      <span
                        className="tabular"
                        style={{
                          marginLeft: 'auto',
                          padding: '1px 8px',
                          borderRadius: 6,
                          background: '#1C0903',
                          border: '1.5px solid #B56E1A',
                          color: '#FFE878',
                          fontSize: 13,
                          fontWeight: 900,
                        }}
                      >
                        ×{activeOwned} / {activeItem.stackCap ?? activeItem.stackLimit}
                      </span>
                    </div>

                    {/* Bright gold shortEffect badge FIRST! */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span
                        style={{
                          padding: '2px 10px',
                          borderRadius: 99,
                          background: 'linear-gradient(180deg, #FFE878 0%, #E89614 100%)',
                          border: '1.6px solid #1B0904',
                          color: '#2A0E04',
                          fontSize: 13,
                          fontWeight: 900,
                          lineHeight: 1.2,
                        }}
                      >
                        {activeItem.shortEffect ?? getSlotMicroBadge(activeItem)}
                      </span>
                      {activeItem.minMaxLevelNote && (
                        <span
                          style={{
                            padding: '2px 8px',
                            borderRadius: 99,
                            background: '#3F1B0B',
                            border: '1.4px solid #FF9E2C',
                            color: '#FFD998',
                            fontSize: 12,
                            fontWeight: 800,
                          }}
                        >
                          {activeItem.minMaxLevelNote}
                        </span>
                      )}
                      {isBattleOnlyItem(activeItem) && (
                        <span
                          style={{
                            padding: '2px 8px',
                            borderRadius: 99,
                            background: '#7A160B',
                            border: '1.4px solid #FF8A72',
                            color: '#FFEAE6',
                            fontSize: 12,
                            fontWeight: 900,
                          }}
                        >
                          仅战斗内使用
                        </span>
                      )}
                    </div>

                    {/* Full wrapped description */}
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: '#F2DCC0',
                        lineHeight: 1.38,
                        whiteSpace: 'normal',
                        wordBreak: 'break-word',
                      }}
                    >
                      {activeItem.description}
                    </div>
                  </div>
                </div>

                {/* Editable Batch Stepper (1..99 + quick chips ×1 / ×10 / ×50 / 补满) */}
                {supportsBatchStepper(activeItem) && (() => {
                  const maxAllowed = Math.max(1, Math.min(activeOwned, MAX_BATCH_QTY));
                  const numericVal = qtyMode === 'fill' ? maxAllowed : Math.min(maxAllowed, Math.max(1, qtyMode));
                  return (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 6,
                        paddingTop: 5,
                        borderTop: '1px solid rgba(255,210,112,0.22)',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div className="w24-item-qty-box">
                        <button
                          type="button"
                          className="w24-item-step-btn"
                          disabled={numericVal <= 1}
                          onClick={() => {
                            audio.playSfx('click');
                            setQtyMode(Math.max(1, numericVal - 1));
                          }}
                          aria-label="减少数量"
                        >
                          −
                        </button>
                        <input
                          type="number"
                          className="w24-item-qty-input tabular"
                          aria-label="使用数量"
                          min={1}
                          max={maxAllowed}
                          value={numericVal}
                          onChange={(e) => {
                            const raw = Number.parseInt(e.target.value, 10);
                            if (Number.isNaN(raw)) {
                              setQtyMode(1);
                            } else {
                              setQtyMode(Math.max(1, Math.min(maxAllowed, raw)));
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="w24-item-step-btn"
                          disabled={numericVal >= maxAllowed}
                          onClick={() => {
                            audio.playSfx('click');
                            setQtyMode(Math.min(maxAllowed, numericVal + 1));
                          }}
                          aria-label="增加数量"
                        >
                          +
                        </button>
                      </div>

                      <div style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
                        {([1, 10, 50] as const).map((q) => (
                          <button
                            key={q}
                            type="button"
                            className={`w24-item-chip ${qtyMode === q ? 'is-active' : ''}`}
                            disabled={q > 1 && maxAllowed < 2}
                            onClick={() => {
                              audio.playSfx('click');
                              setQtyMode(Math.min(maxAllowed, q));
                            }}
                          >
                            ×{q}
                          </button>
                        ))}
                        <button
                          type="button"
                          className={`w24-item-chip ${qtyMode === 'fill' ? 'is-active' : ''}`}
                          onClick={() => {
                            audio.playSfx('click');
                            setQtyMode('fill');
                          }}
                        >
                          {activeItem.levelUpOne
                            ? 'MAX'
                            : activeItem.expAmount
                              ? '升1级'
                              : '补满'}
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {/* EV 6-stat pill selector ONLY when ev_fruit is selected */}
                {activeItem.evBoost && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                      flexWrap: 'wrap',
                      paddingTop: 4,
                      borderTop: '1px solid rgba(190,235,99,0.22)',
                    }}
                  >
                    <span
                      title="努力值越高，伙伴越强哦！"
                      style={{ fontSize: 13, fontWeight: 900, color: '#BEEB63', marginRight: 2 }}
                    >
                      +{evBoostAmt} 努力注入：
                    </span>
                    {STAT_OPTIONS.map((s) => (
                      <button
                        key={s.key}
                        type="button"
                        onClick={() => {
                          audio.playSfx('click');
                          setEvStat(s.key);
                        }}
                        style={{
                          padding: '2px 8px',
                          borderRadius: 5,
                          fontSize: 13,
                          fontWeight: 900,
                          background: evStat === s.key ? '#FFD24C' : '#260D05',
                          color: evStat === s.key ? '#2A0E04' : '#FFE4A3',
                          border: evStat === s.key ? '1.6px solid #FFF6C8' : '1.4px solid #7A4316',
                        }}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                )}

                {/* Nature Tonic selector with BOTH + and - labels + upgrade mode */}
                {activeItem.natureTonic && (
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                      paddingTop: 4,
                      borderTop: '1px solid rgba(192,132,252,0.25)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <button
                        type="button"
                        onClick={() => {
                          audio.playSfx('click');
                          setNatureUpgradeMode('preset');
                        }}
                        style={{
                          padding: '2px 9px',
                          borderRadius: 5,
                          fontSize: 12,
                          fontWeight: 900,
                          background: natureUpgradeMode === 'preset' ? '#C084FC' : '#250D06',
                          color: natureUpgradeMode === 'preset' ? '#1B0904' : '#E9D5FF',
                          border: '1.4px solid #A855F7',
                        }}
                      >
                        定向Ⅱ阶
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          audio.playSfx('click');
                          setNatureUpgradeMode('upgrade');
                        }}
                        style={{
                          padding: '2px 9px',
                          borderRadius: 5,
                          fontSize: 12,
                          fontWeight: 900,
                          background: natureUpgradeMode === 'upgrade' ? '#C084FC' : '#250D06',
                          color: natureUpgradeMode === 'upgrade' ? '#1B0904' : '#E9D5FF',
                          border: '1.4px solid #A855F7',
                        }}
                      >
                        升阶当前性格 (Ⅰ→Ⅱ→Ⅲ)
                      </button>
                    </div>
                    {natureUpgradeMode === 'preset' && (
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {POPULAR_T2_NATURES.map((n) => (
                          <button
                            key={n.name}
                            type="button"
                            onClick={() => {
                              audio.playSfx('click');
                              setTargetNature(n.name);
                            }}
                            style={{
                              padding: '2px 7px',
                              borderRadius: 5,
                              fontSize: 12,
                              fontWeight: 900,
                              background: targetNature === n.name ? '#D8B4FE' : '#250D06',
                              color: targetNature === n.name ? '#1B0904' : '#F3E8FF',
                              border: '1.4px solid #8B5CF6',
                            }}
                          >
                            {n.name} ({n.tip})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Special Direct Action Bars (KILLS ALL DEAD-ENDS!) */}
                {activeItem.megaCore && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      paddingTop: 5,
                      borderTop: '1px solid rgba(108,232,255,0.28)',
                    }}
                  >
                    <span style={{ fontSize: 13, fontWeight: 800, color: '#9FF2FF' }}>
                      {megaCandidates.length > 0
                        ? `队内 ${megaCandidates.length} 只 Lv.40+ 伙伴可超进化！`
                        : '将可超进化伙伴升至 Lv.40 即可觉醒'}
                    </span>
                    <button
                      type="button"
                      className="sn-btn-slant"
                      onClick={() => {
                        audio.playSfx('click');
                        if (onOpenParty) {
                          onOpenParty(megaCandidates[0]?.uid);
                        } else {
                          onClose();
                          onToast('请点击底栏「精灵」打开精灵背包，选中 Lv.40+ 伙伴点击「超进化」！');
                        }
                      }}
                      style={{ padding: '4px 14px', fontSize: 13 }}
                    >
                      前往精灵背包超进化 →
                    </button>
                  </div>
                )}

                {(activeItem.id === 'hotspring_egg_red' ||
                  activeItem.id === 'hotspring_egg_white') && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      paddingTop: 5,
                      borderTop: '1px solid rgba(255,211,79,0.28)',
                    }}
                  >
                    <span className="tabular" style={{ fontSize: 13, fontWeight: 800, color: '#FFE99A' }}>
                      全额直换：+{activeItem.id === 'hotspring_egg_red' ? '2,500' : '1,200'} 珍珠/个
                    </span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="sn-btn-slant"
                        onClick={() =>
                          handleExchangeOnsenEgg(
                            activeItem.id as 'hotspring_egg_red' | 'hotspring_egg_white',
                            1,
                          )
                        }
                        style={{ padding: '4px 13px', fontSize: 13 }}
                      >
                        兑换珍珠 (+{activeItem.id === 'hotspring_egg_red' ? '2,500' : '1,200'})
                      </button>
                      {activeOwned > 1 && (
                        <button
                          type="button"
                          className="sn-btn-slant sn-btn-slant--bronze"
                          onClick={() =>
                            handleExchangeOnsenEgg(
                              activeItem.id as 'hotspring_egg_red' | 'hotspring_egg_white',
                              activeOwned,
                            )
                          }
                          style={{ padding: '4px 12px', fontSize: 13 }}
                        >
                          全换×{activeOwned}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {(activeItem.id === 'egg_silver' || activeItem.id === 'egg_gold') && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      paddingTop: 5,
                      borderTop: '1px solid rgba(255,211,79,0.28)',
                    }}
                  >
                    <span style={{ fontSize: 13, fontWeight: 800, color: '#FFE99A' }}>
                      放入小屋双树桩孵蛋室即可孵化稀有精灵！
                    </span>
                    <button
                      type="button"
                      className="sn-btn-slant"
                      onClick={() => {
                        audio.playSfx('click');
                        if (onOpenHatchery) {
                          onOpenHatchery();
                        } else {
                          onClose();
                          onToast('返回「我的小屋」点击双树桩孵蛋室，即可孵化你的精灵蛋！');
                        }
                      }}
                      style={{ padding: '4px 14px', fontSize: 13 }}
                    >
                      前往孵蛋室 →
                    </button>
                  </div>
                )}

                {activeItem.dragonOrb && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      paddingTop: 5,
                      borderTop: '1px solid rgba(255,158,44,0.32)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1 }}>
                      <span className="tabular" style={{ fontSize: 13, fontWeight: 900, color: '#FFD27A' }}>
                        七星龙珠进度 {Math.min(7, dragonOrbCount)}/7
                      </span>
                      <div
                        style={{
                          flex: 1,
                          maxWidth: 110,
                          height: 8,
                          borderRadius: 99,
                          background: '#160703',
                          border: '1px solid #8A4A14',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            width: `${Math.min(100, Math.round((dragonOrbCount / 7) * 100))}%`,
                            height: '100%',
                            background: 'linear-gradient(90deg, #FF7A18, #FFE45E)',
                          }}
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      className="sn-btn-slant"
                      onClick={() => {
                        audio.playSfx('click');
                        if (onOpenActivities) {
                          onOpenActivities();
                        } else {
                          onClose();
                          onToast(`已收集 ${dragonOrbCount}/7 颗七星龙珠！前往活动大厅可兑换黄金 2 星仙女龙！`);
                        }
                      }}
                      style={{ padding: '4px 14px', fontSize: 13 }}
                    >
                      前往活动大厅 →
                    </button>
                  </div>
                )}
              </div>

              {/* Bottom 6-Pet Interactive Target Strip (2 cols × 3 rows) */}
              <div
                className="flash-inset"
                style={{
                  flex: 1,
                  minHeight: 0,
                  padding: '7px 9px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  overflow: 'hidden',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
                  <span style={{ fontSize: 13, fontWeight: 900, color: '#FFE49E' }}>
                    {isDirectActionItem(activeItem)
                      ? '随身队伍状态预览'
                      : isBattleOnlyItem(activeItem)
                        ? '仅限战斗中使用（无法在背包点击）'
                        : '点选下方伙伴立即使用'}
                  </span>
                  {supportsBatchStepper(activeItem) && (
                    <span className="tabular" style={{ fontSize: 12, fontWeight: 800, color: '#A5F0FF' }}>
                      每次使用：
                      {qtyMode === 'fill'
                        ? activeItem.levelUpOne
                          ? '直升满级(MAX)'
                          : '一键补满'
                        : `${Math.min(activeOwned, qtyMode)} 个`}
                    </span>
                  )}
                </div>

                <div
                  style={{
                    flex: 1,
                    minHeight: 0,
                    display: 'grid',
                    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                    gridTemplateRows: 'repeat(3, minmax(0, 1fr))',
                    gap: 6,
                  }}
                >
                  {Array.from({ length: 6 }).map((_, idx) => {
                    const pet = save.party[idx];
                    if (!pet) {
                      return (
                        <GhibliEmptySlot
                          key={`empty_pet_${idx}`}
                          dark
                          label="空位"
                          style={{ borderRadius: 7 }}
                        />
                      );
                    }

                    const nm = pet.nickname?.trim() || getSpecies(pet.speciesId).name;
                    const maxHp = calcStats(pet, costumeBonus).hp;
                    const hpRatio = Math.max(0, Math.min(1, pet.hp / Math.max(1, maxHp)));
                    const disp = getDisplaySpeciesId(pet);
                    const isFainted = pet.hp <= 0;

                    const directItem = isDirectActionItem(activeItem);
                    const check = directItem
                      ? {
                          ok: false,
                          reason: activeItem.megaCore
                            ? '去精灵背包'
                            : activeItem.dragonOrb
                              ? '去活动大厅'
                              : '用上方按钮',
                        }
                      : canUseItemOnPet(activeItem.id, pet, 'bag', {
                          costumeBonus,
                          targetStat: activeItem.evBoost ? evStat : undefined,
                        });
                    const valid = check.ok;
                    const shortReason = valid ? '' : formatShortReason(check.reason);

                    const needExp = pet.level >= MAX_LEVEL ? 0 : expForLevel(pet.level);
                    const expPct =
                      pet.level >= MAX_LEVEL
                        ? 100
                        : Math.min(100, Math.round((pet.exp / Math.max(1, needExp)) * 100));
                    const totalEv = getTotalEvs(pet.evs);
                    const curPpSum = pet.skillIds.reduce(
                      (acc, sid) => acc + (pet.skillPps[sid] ?? getSkill(sid).pp),
                      0,
                    );
                    const maxPpSum = pet.skillIds.reduce(
                      (acc, sid) => acc + getSkill(sid).pp,
                      0,
                    );
                    const ivSum =
                      pet.ivs.hp +
                      pet.ivs.atk +
                      pet.ivs.def +
                      pet.ivs.spatk +
                      pet.ivs.spdef +
                      pet.ivs.spd;

                    const pop = petFeedback[pet.uid];
                    const showExpBar = Boolean(activeItem.expAmount || activeItem.levelUpOne);
                    const showEvInfo = Boolean(activeItem.evBoost || activeItem.resetEvToPool);
                    const showPpInfo = Boolean(activeItem.restorePp);

                    return (
                      <button
                        key={pet.uid}
                        type="button"
                        onClick={() => {
                          if (!directItem) handleUseOnPet(pet);
                        }}
                        disabled={directItem || !valid}
                        style={{
                          position: 'relative',
                          borderRadius: 7,
                          padding: '4px 7px',
                          textAlign: 'left',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 7,
                          minWidth: 0,
                          overflow: 'visible',
                          background: valid
                            ? 'linear-gradient(180deg, #522410 0%, #311207 100%)'
                            : 'linear-gradient(180deg, #2A1B16 0%, #1C120E 100%)',
                          border: valid ? '2px solid #F0A324' : '1.5px solid #594136',
                          boxShadow: valid
                            ? 'inset 0 1px 0 rgba(255,234,166,0.32), 0 2px 0 #1B0904'
                            : 'none',
                          opacity: valid || activeItem.qualityUpgrade ? 1 : 0.62,
                          cursor: valid ? 'pointer' : 'not-allowed',
                          transition: 'border-color 80ms ease, transform 70ms ease',
                        }}
                      >
                        <div
                          style={{
                            width: 42,
                            height: 42,
                            borderRadius: 6,
                            background: '#1A0904',
                            border: `1.5px solid ${valid ? '#9C5C18' : '#4C3930'}`,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          }}
                        >
                          <ShopPetSpriteImg
                            speciesId={disp}
                            isShiny={isSpriteShiny(pet)}
                            alt={nm}
                            maxWidth={38}
                            maxHeight={38}
                            extraFilter={isFainted ? 'brightness(0.75)' : undefined}
                          />
                        </div>

                        <div
                          style={{
                            flex: 1,
                            minWidth: 0,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 2,
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
                            <span
                              style={{
                                fontSize: 13,
                                fontWeight: 900,
                                color: valid ? '#FFFDF4' : '#C7B8AE',
                                lineHeight: 1.15,
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {nm}
                            </span>
                            <span
                              className="tabular"
                              style={{
                                fontSize: 12,
                                fontWeight: 800,
                                color: valid ? '#FFE47A' : '#A6968B',
                                flexShrink: 0,
                              }}
                            >
                              Lv.{pet.level}
                            </span>
                            <CrownStrip
                              quality={pet.crownGrade}
                              isShiny={isSpriteShiny(pet)}
                              size={10}
                              showEmpty={false}
                              style={{ marginLeft: 'auto', flexShrink: 0 }}
                            />
                          </div>

                          {/* Numeric HP + bar */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                            <div
                              style={{
                                flex: 1,
                                height: 6,
                                borderRadius: 99,
                                background: '#120805',
                                overflow: 'hidden',
                              }}
                            >
                              <div
                                className={`hp-fill ${
                                  hpRatio > 0.5 ? 'high' : hpRatio > 0.22 ? 'mid' : 'low'
                                }`}
                                style={{ width: `${Math.round(hpRatio * 100)}%` }}
                              />
                            </div>
                            <span
                              className="tabular"
                              style={{
                                fontSize: 11,
                                fontWeight: 900,
                                color: isFainted ? '#FF8072' : '#D9FFC2',
                                flexShrink: 0,
                              }}
                            >
                              {pet.hp}/{maxHp}
                            </span>
                          </div>

                          {/* Contextual 3rd line */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5, minHeight: 14 }}>
                            {showExpBar ? (
                              <>
                                <div
                                  style={{
                                    flex: 1,
                                    height: 5,
                                    borderRadius: 99,
                                    background: '#0C1624',
                                    overflow: 'hidden',
                                  }}
                                >
                                  <div
                                    style={{
                                      width: `${expPct}%`,
                                      height: '100%',
                                      background:
                                        'linear-gradient(180deg, #72E4FF 0%, #1A84E8 100%)',
                                    }}
                                  />
                                </div>
                                <span
                                  className="tabular"
                                  style={{ fontSize: 11, fontWeight: 800, color: '#9BE9FF', flexShrink: 0 }}
                                >
                                  {pet.level >= MAX_LEVEL ? '满级' : `${expPct}%`}
                                </span>
                              </>
                            ) : showEvInfo ? (
                              <span
                                className="tabular"
                                style={{ fontSize: 11, fontWeight: 800, color: '#C8F574' }}
                              >
                                努力 {totalEv}/{MAX_EV_TOTAL}
                                {activeItem.evBoost
                                  ? ` · ${STAT_OPTIONS.find((s) => s.key === evStat)?.short ?? ''}${pet.evs[evStat]}/${MAX_EV_SINGLE}`
                                  : ''}
                              </span>
                            ) : showPpInfo ? (
                              <span
                                className="tabular"
                                style={{ fontSize: 11, fontWeight: 800, color: '#8EE4FF' }}
                              >
                                PP {curPpSum}/{maxPpSum}
                              </span>
                            ) : activeItem.ivBoost ? (
                              <span
                                className="tabular"
                                style={{ fontSize: 11, fontWeight: 800, color: '#A5E8FF' }}
                              >
                                个体 {ivSum}/186
                              </span>
                            ) : activeItem.natureTonic ? (
                              <span style={{ fontSize: 11, fontWeight: 800, color: '#E2C4FF' }}>
                                性格：{pet.nature}
                              </span>
                            ) : (
                              <span style={{ fontSize: 11, fontWeight: 800, color: '#DFC49D' }}>
                                {isFainted ? '状态：濒死' : `${pet.crownGrade}品 · ${pet.nature}`}
                              </span>
                            )}

                            {!valid && shortReason && (
                              <span
                                style={{
                                  marginLeft: 'auto',
                                  padding: '0 5px',
                                  borderRadius: 4,
                                  background: isFainted ? '#5A1612' : '#3A2C26',
                                  border: `1px solid ${isFainted ? '#FF8072' : '#7D6A60'}`,
                                  color: isFainted ? '#FFD2CC' : '#E3D6CD',
                                  fontSize: 11,
                                  fontWeight: 900,
                                  lineHeight: 1.35,
                                  flexShrink: 0,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {shortReason}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Inline floating green/blue feedback badge right inside top-center of this pet card */}
                        {pop && (
                          <span
                            key={pop.id}
                            className="tabular"
                            style={{
                              position: 'absolute',
                              top: 12,
                              left: '50%',
                              transform: 'translateX(-50%)',
                              zIndex: 10,
                              padding: '1px 10px',
                              borderRadius: 99,
                              background:
                                pop.tone === 'green'
                                  ? 'linear-gradient(180deg, #7EF74A 0%, #249610 100%)'
                                  : pop.tone === 'blue'
                                    ? 'linear-gradient(180deg, #6CE4FF 0%, #1278D8 100%)'
                                    : 'linear-gradient(180deg, #FFF27A 0%, #EC8E10 100%)',
                              border: '1.8px solid #1B0904',
                              boxShadow: '0 2px 6px rgba(0, 0, 0, 0.55)',
                              color: pop.tone === 'gold' ? '#2A0E04' : '#FFFFFF',
                              fontSize: 12,
                              fontWeight: 900,
                              lineHeight: 1.35,
                              whiteSpace: 'nowrap',
                              pointerEvents: 'none',
                              animation: 'petCardPop 1.1s ease-out forwards',
                            }}
                          >
                            {pop.text}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* In-place Level-Up Growth overlay when donuts/dishes trigger a level-up */}
      {levelUpData && (
        <InlineLevelUpOverlay data={levelUpData} onClose={() => setLevelUpData(null)} />
      )}
    </FlashModal>
  );
};

/** 4. 比尔邮票屋（真实 ItemSpriteIcon + 20 邮票抽奖 + 每日免费「大善人祝福」） */
export const BillStampShopModal: React.FC<SingleShopModalProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  onClaimBlessing,
  quota,
  authoritativeAction,
}) => {
  const [lastLottery, setLastLottery] = useState<StampLotteryPrizeResult | null>(null);
  const [blessingBusy, setBlessingBusy] = useState(false);
  const [retryingQuota, setRetryingQuota] = useState(false);
  const [stampBusy, setStampBusy] = useState<'draw' | 'exchange' | null>(null);
  const stampBusyRef = useRef(false);

  const charmCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const cid of save.charmInventory) map[cid] = (map[cid] ?? 0) + 1;
    return map;
  }, [save.charmInventory]);

  const isQuotaBlocking = Boolean(
    quota &&
      (quota.status === 'loading' || quota.status === 'offline' || quota.status === 'idle'),
  );
  const billAct = quota?.status === 'ready' ? (quota.state?.activities.bill_blessing ?? null) : null;
  const isQuotaUnready = isQuotaBlocking || Boolean(quota && quota.status !== 'guest' && !billAct);
  const isLoadingQuota = quota?.status === 'loading' || quota?.status === 'idle';
  const isBillUnlimited = Boolean(
    billAct && (billAct.mode === 'unlimited' || billAct.remaining === null),
  );
  const todayKey = quota?.status === 'ready' ? quota.displayDate : getVirtualDayKey(save);
  const blessingActive = billAct
    ? (!isBillUnlimited && (billAct.remaining ?? 0) <= 0) || save.v3?.billBlessingDay === todayKey
    : isQuotaUnready
      ? false
      : save.v3?.billBlessingDay === todayKey;
  const vipLevel = save.v3?.honorVip?.level ?? 0;
  const vipTier = HONOR_VIP_TIERS.find((t) => t.level === vipLevel);
  const blessingStages = vipTier?.billBlessingStages ?? 1;

  const handleRetryQuota = async () => {
    if (!quota?.refresh || retryingQuota) return;
    audio.playSfx('click');
    setRetryingQuota(true);
    try {
      await quota.refresh();
    } finally {
      setRetryingQuota(false);
    }
  };

  const handleExchange = async (offer: StampOffer) => {
    if (stampBusyRef.current) return;
    if (save.stamps < offer.stamps) {
      audio.playSfx('errorBuzz');
      onToast(`邮票不够哦！兑换【${offer.name}】需要 ${offer.stamps} 张邮票。`);
      return;
    }

    if (authoritativeAction?.enabled) {
      stampBusyRef.current = true;
      setStampBusy('exchange');
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionShopStampDraw({
            slotIndex,
            expectedVersion,
            action: 'exchange',
            offerId: offer.id,
          }),
        );
        if (!res) return;
        const rewardTargetId = res.result.targetId ?? offer.targetId;
        const rewardName = res.result.name ?? offer.name;
        audio.playSfx(rewardTargetId === 'quality_capsule' ? 'badge' : 'coin');
        onToast(`成功兑换【${rewardName}】！已放入你的背包。`);
      } finally {
        stampBusyRef.current = false;
        setStampBusy(null);
      }
      return;
    }

    onUpdateSave((prev) => {
      if (prev.stamps < offer.stamps) return prev;
      return offer.kind === 'charm'
        ? {
            ...prev,
            stamps: prev.stamps - offer.stamps,
            charmInventory: [...prev.charmInventory, offer.targetId],
          }
        : {
            ...prev,
            stamps: prev.stamps - offer.stamps,
            items: {
              ...prev.items,
              [offer.targetId]: (prev.items[offer.targetId] ?? 0) + offer.count,
            },
          };
    });
    audio.playSfx(offer.targetId === 'quality_capsule' ? 'badge' : 'coin');
    onToast(`成功兑换【${offer.name}】！已放入你的背包。`);
  };

  const handleLottery = async (mode: 'single' | 'five' = 'single') => {
    if (stampBusyRef.current) return;
    const draws = mode === 'five' ? 5 : 1;
    const cost = draws * 20;
    if (save.stamps < cost) {
      audio.playSfx('errorBuzz');
      onToast(`幸运抽奖需要 ${cost} 张邮票（当前 ${save.stamps} 张）。`);
      return;
    }

    if (authoritativeAction?.enabled) {
      stampBusyRef.current = true;
      setStampBusy('draw');
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionShopStampDraw({
            slotIndex,
            expectedVersion,
            action: 'draw',
            mode,
          }),
        );
        if (!res) return;
        const prizes =
          res.result.prizes && res.result.prizes.length > 0
            ? res.result.prizes
            : res.result.prize
              ? [res.result.prize]
              : [];
        const picked = res.result.prize ?? prizes[0] ?? null;
        if (picked) {
          setLastLottery(picked);
        }
        audio.playSfx('rouletteWin');
        if (prizes.length > 1) {
          onToast(
            `比尔幸运 ${prizes.length} 连抽命中：${prizes.map((p) => `【${p.label}】`).join('、')}！已放入背包！`,
          );
        } else if (picked) {
          onToast(`比尔幸运抽奖命中【${picked.label}】！已放入背包！`);
        } else {
          onToast('比尔幸运抽奖成功！奖励已放入背包！');
        }
      } finally {
        stampBusyRef.current = false;
        setStampBusy(null);
      }
      return;
    }

    const totalW = STAMP_LOTTERY_POOL.reduce((acc, p) => acc + p.weight, 0);
    let roll = Math.random() * totalW;
    let picked = STAMP_LOTTERY_POOL[0];
    for (const entry of STAMP_LOTTERY_POOL) {
      roll -= entry.weight;
      if (roll <= 0) {
        picked = entry;
        break;
      }
    }
    onUpdateSave((prev) => {
      if (prev.stamps < cost) return prev;
      return {
        ...prev,
        stamps: prev.stamps - cost,
        items: {
          ...prev.items,
          [picked.itemId]: (prev.items[picked.itemId] ?? 0) + picked.count,
        },
      };
    });
    setLastLottery(picked);
    audio.playSfx('rouletteWin');
    onToast(`比尔幸运抽奖命中【${picked.label}】！已放入背包！`);
  };

  const handleBlessing = async () => {
    if (blessingBusy) return;
    if (isQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(
        isLoadingQuota
          ? '正在读取趣丸岛今日祝福状态，请稍候…'
          : '当前网络有点波动，请先点重试按钮再领祝福吧～',
      );
      return;
    }
    if (blessingActive) {
      if (save.v3?.billBlessingDay !== todayKey) {
        onUpdateSave((prev) => {
          const base = ensureV3State(prev);
          return {
            ...base,
            v3: { ...base.v3, billBlessingDay: todayKey },
          };
        });
      }
      audio.playSfx('click');
      onToast(`今日「大善人祝福」（全队攻/特攻 +${blessingStages} 级）已生效！`);
      return;
    }

    let claimedDateKey = todayKey;
    if (billAct) {
      setBlessingBusy(true);
      try {
        const qRes = await quota!.consume('bill_blessing', 1);
        if (!qRes) {
          onToast('今日大善人祝福已经领过啦，明日 00:00 准时刷新哦！');
          return;
        }
        claimedDateKey = qRes.serverDate || quota!.displayDate || todayKey;
      } finally {
        setBlessingBusy(false);
      }
    }

    if (onClaimBlessing) {
      onClaimBlessing();
      return;
    }
    onUpdateSave((prev) => {
      const base = ensureV3State(prev);
      return {
        ...base,
        v3: { ...base.v3, billBlessingDay: claimedDateKey },
      };
    });
    audio.playSfx('badge');
    onToast(`领取成功！今日全队获得「大善人祝福」：攻击/特攻 +${blessingStages} 级！`);
  };

  return (
    <FlashModal
      title="比尔邮票屋"
      icon="goal"
      width={864}
      height={510}
      onClose={onClose}
      headerRight={
        <span className="flash-currency-pill tabular">
          <StampBadge size={16} />
          {save.stamps} 邮票
        </span>
      }
      bodyStyle={{ padding: '10px 14px', display: 'flex', gap: 13, overflow: 'hidden' }}
    >
      {/* Left column: Bill portrait + quote + 每日免费「大善人祝福」 card */}
      <div
        className="flash-inset"
        style={{
          width: 248,
          flexShrink: 0,
          padding: '10px 11px',
          background:
            'radial-gradient(ellipse at 50% 26%, #6D3816 0%, #36160A 58%, #1B0904 100%)',
          border: '2.5px solid #B56E1A',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <div
          style={{
            flex: 1,
            width: '100%',
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'center',
            position: 'relative',
            minHeight: 0,
          }}
        >
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              bottom: 2,
              width: 150,
              height: 22,
              borderRadius: '50%',
              background:
                'radial-gradient(ellipse at center, rgba(255,228,120,0.75) 0%, transparent 72%)',
            }}
          />
          <img
            src={assetUrl('./assets/npcs/bill.png')}
            alt="大善人比尔"
            draggable={false}
            style={{
              position: 'relative',
              zIndex: 2,
              maxHeight: isQuotaUnready ? 124 : billAct ? 136 : 152,
              width: 'auto',
              objectFit: 'contain',
              filter: 'drop-shadow(0 6px 8px rgba(10,3,1,0.6))',
            }}
          />
        </div>
        <span className="flash-gold-ribbon" style={{ fontSize: 13, padding: '3px 16px 3px 11px' }}>
          {'<大善人> 比尔'}
        </span>
        <div
          className="parchment-box"
          style={{ padding: '6px 10px', fontSize: 12.5, fontWeight: 800, lineHeight: 1.38, color: '#2B1203' }}
        >
          「攒够 20 张邮票就能换品质胶囊或抽大奖，别忘了每天免费领祝福哦！」
        </div>

        {/* 大善人祝福 card */}
        <div
          className="flash-subcard"
          data-quota-blocking={isQuotaUnready ? quota?.status : undefined}
          style={{
            width: '100%',
            padding: '7px 10px',
            borderColor: blessingActive ? '#6CE830' : '#FFE85E',
            background: blessingActive
              ? 'linear-gradient(180deg, #1E4212 0%, #12280A 100%)'
              : 'linear-gradient(180deg, #5A280A 0%, #341305 100%)',
            display: 'flex',
            flexDirection: 'column',
            gap: 5,
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <span style={{ fontSize: 13, fontWeight: 900, color: '#FFF6C8' }}>大善人祝福</span>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                padding: '1px 7px',
                borderRadius: 99,
                fontSize: 12,
                fontWeight: 900,
                background: isQuotaUnready ? '#7C3E0E' : blessingActive ? '#2C7014' : '#7A3A0A',
                color: blessingActive ? '#DCFFC8' : '#FFE878',
                border: `1px solid ${blessingActive ? '#7EF74A' : '#FFD34F'}`,
              }}
            >
              {isQuotaUnready && isLoadingQuota && <InlineSpinner size={13} tone="gold" />}
              <span>
                {isQuotaUnready
                  ? isLoadingQuota
                    ? '读取中…'
                    : '网络波动'
                  : blessingActive
                    ? '今日生效中'
                    : '每日免费'}
              </span>
            </span>
          </div>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: '#F2DFC2', lineHeight: 1.3 }}>
            全队开战攻击/特攻 <strong style={{ color: '#FFE85E' }}>+{blessingStages} 级</strong>
            {vipLevel > 0 ? `（VIP${vipLevel} 强化）` : ''}
          </div>
          {isQuotaUnready ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <div
                role="status"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: 12,
                  fontWeight: 800,
                  color: '#FFE4A3',
                  lineHeight: 1.3,
                }}
              >
                {isLoadingQuota ? (
                  <InlineSpinner size={13} tone="gold" />
                ) : (
                  <HandPaintedIcon name="warningSign" size={14} />
                )}
                <span>
                  {isLoadingQuota
                    ? '正在读取今日祝福状态…'
                    : '网络有点波动，点重试后再领吧'}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="flash-btn-secondary"
                  disabled
                  style={{
                    flex: 1,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 5,
                    padding: '5px 8px',
                    fontSize: 12.5,
                  }}
                >
                  {isLoadingQuota && <InlineSpinner size={13} tone="light" />}
                  <span>{isLoadingQuota ? '读取状态中…' : '请先点重试'}</span>
                </button>
                {!isLoadingQuota && typeof quota?.refresh === 'function' && (
                  <button
                    type="button"
                    className="flash-btn-primary"
                    disabled={retryingQuota}
                    onClick={() => void handleRetryQuota()}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 4,
                      padding: '5px 10px',
                      fontSize: 12.5,
                      flexShrink: 0,
                    }}
                  >
                    {retryingQuota && <InlineSpinner size={13} tone="ink" />}
                    <span>{retryingQuota ? '重试中…' : '重试'}</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {billAct && quota?.status === 'ready' && (
                <div
                  className="tabular"
                  style={{ fontSize: 12, fontWeight: 800, color: '#FFE4A3', lineHeight: 1.25 }}
                >
                  每日 00:00 刷新 · 余 {formatCountdown(quota.displayResetInMs)}
                </div>
              )}
              <button
                type="button"
                className={blessingActive ? 'flash-btn-green' : 'sn-btn-slant'}
                disabled={blessingBusy}
                onClick={() => void handleBlessing()}
                style={{
                  width: '100%',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 5,
                  padding: '5px 8px',
                  fontSize: 13,
                }}
              >
                {blessingBusy && <InlineSpinner size={13} tone={blessingActive ? 'light' : 'ink'} />}
                <span>
                  {blessingBusy
                    ? '领取祝福中…'
                    : blessingActive
                      ? '✓ 今日已领取祝福'
                      : '免费领取祝福'}
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Right column: 20-Stamp Lucky Draw + 2-column Stamp Exchange Shelf */}
      <div
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: 9,
          overflow: 'hidden',
        }}
      >
        {/* 20-Stamp Lottery Banner */}
        <div
          className="flash-subcard"
          style={{
            flexShrink: 0,
            padding: '8px 12px',
            borderColor: '#FFE85E',
            background: 'linear-gradient(90deg, #622608 0%, #86380D 52%, #521E07 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <ItemSpriteIcon itemId={lastLottery?.itemId ?? 'egg_gold'} size={44} glow />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 900, color: '#FFF6B8' }}>
                20 邮票幸运抽奖
                {lastLottery && (
                  <span style={{ marginLeft: 8, color: '#7EF74A', fontSize: 13 }}>
                    刚抽中：{lastLottery.label}！
                  </span>
                )}
              </div>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#F5DFC0', lineHeight: 1.3 }}>
                必得稀世豪礼：品质胶囊 / 黄金精灵蛋 / 大师球 / 超进化晶核 / 升级大餐×2
              </div>
            </div>
          </div>
          <button
            type="button"
            className="sn-btn-slant"
            disabled={save.stamps < 20 || stampBusy !== null}
            onClick={() => void handleLottery('single')}
            style={{ padding: '6px 16px', fontSize: 13, flexShrink: 0 }}
          >
            {stampBusy === 'draw' ? (
              '抽奖中…'
            ) : (
              <>
                <StampBadge size={14} /> 抽奖 20
              </>
            )}
          </button>
        </div>

        {/* Exchange grid */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            gap: 9,
            alignContent: 'start',
            paddingRight: 4,
          }}
        >
          {BILL_STAMP_OFFERS.map((o) => {
            const owned =
              o.kind === 'charm' ? (charmCounts[o.targetId] ?? 0) : (save.items[o.targetId] ?? 0);
            const featured = o.targetId === 'quality_capsule';
            const canAfford = save.stamps >= o.stamps;

            return (
              <div
                key={o.id}
                className="flash-subcard"
                style={{
                  padding: '10px 11px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 7,
                  borderColor: featured ? '#FFE85E' : '#9A5A1A',
                  background: featured
                    ? 'linear-gradient(180deg, #5C2910 0%, #341308 100%)'
                    : 'linear-gradient(180deg, #471F0E 0%, #2A1006 100%)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                  {o.kind === 'charm' ? (
                    <CharmMedallionSvg accent={o.accent} label={o.statLabel ?? '印'} size={44} />
                  ) : (
                    <div
                      style={{
                        width: 46,
                        height: 46,
                        borderRadius: 7,
                        background:
                          'linear-gradient(180deg, #FCE7A6 0%, #E8B85B 100%)',
                        border: '1.8px solid #1B0904',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <ItemSpriteIcon itemId={o.targetId} size={38} alt={o.name} glow={featured} />
                    </div>
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 14, fontWeight: 900, color: '#FFFDF4' }}>
                        {o.name}
                      </span>
                      <span
                        style={{
                          padding: '1px 7px',
                          borderRadius: 99,
                          background: featured ? '#D97706' : '#260E06',
                          border: `1.2px solid ${o.accent}`,
                          color: featured ? '#FFFDF4' : '#FFE4A3',
                          fontSize: 12,
                          fontWeight: 900,
                        }}
                      >
                        {o.badge}
                      </span>
                    </div>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: '#EED8B8',
                        marginTop: 3,
                        lineHeight: 1.38,
                      }}
                    >
                      {o.desc}
                    </div>
                  </div>
                </div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginTop: 'auto',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span
                      className="tabular"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        fontSize: 14,
                        fontWeight: 900,
                        color: '#FFE85E',
                      }}
                    >
                      <StampBadge size={15} />
                      {o.stamps} 邮票
                    </span>
                    <span className="tabular" style={{ fontSize: 12, fontWeight: 700, color: '#D6B892' }}>
                      已有 {owned}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="sn-btn-slant sn-btn-slant--single-left"
                    disabled={!canAfford || stampBusy !== null}
                    onClick={() => void handleExchange(o)}
                    style={{ padding: '4px 14px 4px 18px', fontSize: 13 }}
                  >
                    兑换
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </FlashModal>
  );
};

/** 薄分发器：仅渲染请求的单个独立弹窗，不混放跨系统页签 */
export const ShopAndCostumeModal: React.FC<ShopAndCostumeModalProps> = ({
  initialTab = 'costume',
  ...rest
}) => {
  const [activeTab, setActiveTab] = useState<ShopAndCostumeTab>(initialTab);
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  if (activeTab === 'shop') return <ItemShopModal {...rest} />;
  if (activeTab === 'bag') return <BagModal {...rest} />;
  if (activeTab === 'stamp') return <BillStampShopModal {...rest} />;
  return <CostumeRoomModal {...rest} />;
};

export default ShopAndCostumeModal;
