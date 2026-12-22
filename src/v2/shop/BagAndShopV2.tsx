/**
 * Clean-Room V2 5.1 Sunlit Bag (`BagV2`), Item Shop (`ItemShopV2`),
 * and Bill Stamp House (`BillStampShopV2`).
 *
 * Strictly adheres to `docs/v2-art-bible.md`:
 * - `BagV2`: paged inventory with separate target and batch controls.
 * - `ItemShopV2`: 3 tabs (`战斗补给`, `养成培育`, `背包回收`), crisp 3×3 zero-scroll paginated
 *   cards with HOT badges, editable purchase quantity, and sunlit inline high-spend/rare-sell confirmation.
 * - `BillStampShopV2`: Grounded painted Bill portrait (`bill.png`) + daily free Blessing
 *   card, 20-Stamp Lucky Draw banner, and 2×4 zero-scroll exchange shelf with faceted
 *   charm jewel emblems.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ItemDef, SpriteInstance, StatKey } from '../../data/types.ts';
import { getSkill } from '../../data/skills.ts';
import { getSpecies, getSpriteAssetPath, getSpriteShinyFilter } from '../../data/sprites.ts';
import { ALL_ITEMS, COSTUMES_BY_ID, HONOR_VIP_TIERS, ITEMS } from '../../data/world.ts';
import {
  calcStats,
  canUseItemOnPet,
  expForLevel,
  getDisplaySpeciesId,
  getTotalEvs,
  isSpriteShiny,
  MAX_LEVEL,
} from '../../engine/core.ts';
import {
  actionShopBuyItem,
  actionShopStampDraw,
  type AuthoritativeActionBridge,
} from '../../engine/api.ts';
import { audio } from '../../engine/audio.ts';
import { getVirtualDayKey } from '../../engine/save.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import {
  getV2QuotaActivity,
  getV2QuotaBlockingMessage,
  isV2QuotaUnready,
  type V2QuotaController,
} from '../runtime/v2LiveBridge.ts';
import {
  ActionPlateButton,
  getSunnyTile9SliceStyle,
} from '../postbattle/OpticalSprite.tsx';
import {
  applyPetItemToV2Save,
  cloneV2Save,
  computeMaxUsableQty,
  getNextUpgradedNature,
  getV2PetName,
  V2_STAT_META,
  type V2SaveState,
} from '../runtime/v2SaveKernel.ts';
import { V2EmptyState, V2GameButton, V2ModalFrame, V2PaperCard, V2TabsBar } from '../kit/V2SurfaceKit.tsx';
import './ShopBagV2.css';

/* ==================== Shared Helpers & Constants ==================== */

type BagTabKey = 'all' | 'heal' | 'growth' | 'ball' | 'special';
type ShopTabKey = 'supply' | 'growth' | 'sell';

const BAG_PAGE_SIZE = 12;
const SHOP_PAGE_SIZE = 9;
const HIGH_SPEND_CONFIRM_THRESHOLD = 10000;

const HOT_SHOP_IDS = new Set([
  'ball_ultra',
  'potion_high',
  'donut_mid',
  'quality_capsule',
  'dish_levelup',
]);

const RARE_SELL_IDS = new Set([
  'ball_master',
  'mega_core',
  'quality_capsule',
  'dragon_orb',
  'egg_gold',
]);

const POPULAR_T2_NATURES: ReadonlyArray<{ name: string; tip: string }> = [
  { name: '固执Ⅱ', tip: '+攻' },
  { name: '谨慎Ⅱ', tip: '+特攻' },
  { name: '大胆Ⅱ', tip: '+防' },
  { name: '淘气Ⅱ', tip: '+物盾' },
  { name: '安静Ⅱ', tip: '+特防' },
  { name: '慎重Ⅱ', tip: '+特盾' },
];

type StampOffer = {
  id: string;
  targetId: string;
  name: string;
  count: number;
  stamps: number;
  badge: string;
  accent: string;
  desc: string;
} & ({ kind: 'item' } | { kind: 'charm'; statLabel: string });

const DONUT_LARGE_EXP = ITEMS.donut_large?.expAmount ?? 10000;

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
    desc: '品质 +1 冠，4 品突破 5 品觉醒五皇冠异色！',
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
    desc: '令花冠鹿、火爆兔、烈波王等觉醒超进化！',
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
    desc: '100% 必中捕捉任意可捕获精灵，神宠首选！',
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
    desc: `豪华夹心点心，共注入 ${(DONUT_LARGE_EXP * 2).toLocaleString()} 点经验！`,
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
    desc: '定向升阶为Ⅱ阶 / Ⅲ阶强化性格！',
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
    desc: '六芒护符盘镶嵌：攻击 +20 且额外 +6%！',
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
    desc: '六芒护符盘镶嵌：特攻 +20 且额外 +6%！',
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
    desc: '六芒护符盘镶嵌：速度 +20 且额外 +6%！',
  },
];

interface LotteryPrize {
  itemId: string;
  count: number;
  label: string;
  weight: number;
}

const STAMP_LOTTERY_POOL: readonly LotteryPrize[] = [
  { itemId: 'quality_capsule', count: 1, label: '品质胶囊 ×1', weight: 22 },
  { itemId: 'egg_gold', count: 1, label: '黄金精灵蛋 ×1', weight: 16 },
  { itemId: 'ball_master', count: 1, label: '大师精灵球 ×1', weight: 18 },
  { itemId: 'mega_core', count: 1, label: '超进化晶核 ×1', weight: 16 },
  { itemId: 'dish_levelup', count: 2, label: '秘制升级大餐 ×2', weight: 15 },
  { itemId: 'donut_large', count: 4, label: '大甜甜圈 ×4', weight: 13 },
];

function itemCount(items: V2SaveState['items'], id: string): number {
  return items[id] ?? 0;
}

function resolveItemIcon(item: ItemDef): string {
  return item.iconPath ?? `./assets/items/${item.id}.png`;
}

function getItemSellPrice(item: ItemDef): number {
  if (typeof item.sellPrice === 'number') return item.sellPrice;
  if (typeof item.exchangePearls === 'number') return item.exchangePearls;
  return item.pricePearls > 0 ? Math.floor(item.pricePearls / 2) : 0;
}

function getSlotMicroBadge(item: ItemDef): string {
  switch (item.id) {
    case 'potion_small':
      return '+45';
    case 'potion_mid':
      return '+120';
    case 'potion_high':
      return '全满';
    case 'pp_elixir':
      return 'PP+10';
    case 'status_cure':
      return '净化';
    case 'donut_small':
      return '+400';
    case 'donut_mid':
      return '+2.2k';
    case 'donut_large':
      return '+1万';
    case 'dish_levelup':
      return '+1级';
    case 'ball_normal':
      return '1.0×';
    case 'ball_great':
      return '1.6×';
    case 'ball_ultra':
      return '2.4×';
    case 'ball_master':
      return '100%';
    case 'ev_fruit':
      return '+15';
    case 'ev_reset_tonic':
      return '存池';
    case 'iv_stone':
      return '天赋+2';
    case 'quality_capsule':
      return '+1冠';
    case 'nature_tonic':
      return '性格';
    case 'mega_core':
      return '超进';
    case 'restore_card':
      return '幼态';
    case 'hotspring_egg_red':
      return '2.5k';
    case 'hotspring_egg_white':
      return '1.2k';
    case 'egg_silver':
      return '白银';
    case 'egg_gold':
      return '黄金';
    case 'dragon_orb':
      return '龙珠';
    default:
      return item.shortEffect ?? '道具';
  }
}

function supportsBatchStepper(item: ItemDef): boolean {
  return Boolean(item.expAmount || item.evBoost || item.healHp || item.levelUpOne);
}

function isDirectActionItem(item: ItemDef): boolean {
  return Boolean(
    item.megaCore ||
      item.dragonOrb ||
      item.id === 'hotspring_egg_red' ||
      item.id === 'hotspring_egg_white' ||
      item.id === 'egg_silver' ||
      item.id === 'egg_gold',
  );
}

function isBattleOnlyItem(item: ItemDef): boolean {
  return Boolean(item.usableInBattle && !item.usableInBag);
}

function petPpLabel(pet: SpriteInstance) {
  const current = pet.skillIds.reduce((n, id) => n + (pet.skillPps[id] ?? getSkill(id).pp), 0);
  const max = pet.skillIds.reduce((n, id) => n + getSkill(id).pp, 0);
  return `PP ${current} / ${max}`;
}

function formatShortReason(reason?: string): string {
  if (!reason) return '不可用';
  if (reason.includes('满血') || reason.includes('体力已满')) return '已满血';
  if (reason.includes('濒死') || reason.includes('昏迷')) return '先去治疗';
  if (reason.includes('PP')) return 'PP已满';
  if (reason.includes('满级')) return '已满级';
  if (reason.includes('61')) return '仅主宠';
  if (reason.includes('努力')) return '努力已满';
  if (reason.includes('个体') || reason.includes('天赋')) return '天赋已满';
  if (reason.includes('5 品') || reason.includes('五品')) return '已满5品';
  if (reason.includes('战斗')) return '仅战斗用';
  if (reason.includes('初始形态')) return '已为幼态';
  return reason.length > 6 ? `${reason.slice(0, 6)}…` : reason;
}

export const ShopPill: React.FC<{
  label: string;
  active?: boolean;
  compact?: boolean;
  disabled?: boolean;
  dataAttr?: Record<string, string>;
  onClick: () => void;
}> = ({ label, active = false, compact = false, disabled = false, dataAttr, onClick }) => (
  <button
    type="button"
    disabled={disabled}
    className={`v2-sh-pill${active ? ' v2-sh-pill--active' : ''}${compact ? ' v2-sh-pill--compact' : ''}`}
    onClick={onClick}
    {...dataAttr}
  >
    <span className="v2-sh-pill-art" aria-hidden="true">
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-sh-pill-cap" draggable={false} />
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-sh-pill-mid" draggable={false} />
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-sh-pill-cap" draggable={false} />
    </span>
    <span className="v2-sh-pill-txt">{label}</span>
  </button>
);

const ShopCharmGemSvg: React.FC<{ color: string; glyph: string; size?: number }> = ({
  color,
  glyph,
  size = 38,
}) => (
  <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" style={{ flexShrink: 0 }}>
    <polygon
      points="20,2 35,11 35,29 20,38 5,29 5,11"
      fill={color}
      stroke="#3E1F0D"
      strokeWidth="2.4"
      strokeLinejoin="round"
    />
    <polygon
      points="20,6 31,13 31,27 20,34 9,27 9,13"
      fill="none"
      stroke="rgba(255,253,240,0.65)"
      strokeWidth="1.5"
    />
    <polygon points="20,6 31,13 20,18 9,13" fill="rgba(255,255,255,0.34)" />
    <text
      x="20"
      y="24.5"
      textAnchor="middle"
      fontSize="13.5"
      fontWeight="900"
      fill="#FFFDF5"
      stroke="#3E1F0D"
      strokeWidth="2.4"
      style={{ paintOrder: 'stroke fill' }}
    >
      {glyph}
    </text>
  </svg>
);

const ShSpriteThumb: React.FC<{
  speciesId: string;
  isShiny: boolean;
}> = ({ speciesId, isShiny }) => {
  const [fallback, setFallback] = useState(false);
  const src = assetUrl(getSpriteAssetPath(speciesId, isShiny && !fallback));
  const filter = getSpriteShinyFilter(speciesId, isShiny, fallback);
  return (
    <img
      src={src}
      alt={getSpecies(speciesId).name}
      draggable={false}
      style={{ filter: filter || undefined }}
      onError={(e) => {
        if (applyLocalAssetFallback(e.currentTarget)) return;
        if (isShiny && !fallback) setFallback(true);
      }}
    />
  );
};

/* ==================== 1. BAG V2 (`随身背包`) ==================== */

export interface BagV2Props {
  save: V2SaveState;
  onUpdateSave: (updater: (prev: V2SaveState) => V2SaveState) => void;
  onOpenParty?: (petUid?: string) => void;
  onOpenHatchery?: () => void;
  onOpenActivities?: () => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

export const BagV2: React.FC<BagV2Props> = ({
  save,
  onUpdateSave,
  onOpenParty,
  onOpenHatchery,
  onOpenActivities,
  onToast,
  onClose,
}) => {
  const [tab, setTab] = useState<BagTabKey>('all');
  const [choosing, setChoosing] = useState(false);
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [qtyMode, setQtyMode] = useState<number | 'fill'>(1);
  const [evStat, setEvStat] = useState<StatKey>('atk');
  const [natureMode, setNatureMode] = useState<'upgrade' | 'preset'>('upgrade');
  const [targetNature, setTargetNature] = useState<string>('固执Ⅱ');
  const [petPops, setPetPops] = useState<Record<string, { id: number; text: string }>>({});

  const flashToast = (msg: string) => {
    onToast(msg);
  };

  const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;

  const ownedItems = useMemo(
    () => ALL_ITEMS.filter((it) => itemCount(save.items, it.id) > 0),
    [save.items],
  );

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

  const activeItem = pageItems.find((item) => item.id === selectedId) ?? pageItems[0];
  const activeOwned = activeItem ? itemCount(save.items, activeItem.id) : 0;
  const numericQty =
    qtyMode === 'fill' ? Math.max(1, activeOwned) : Math.max(1, Math.min(activeOwned || 1, qtyMode));

  const showPetPop = (uid: string, text: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setPetPops((prev) => ({ ...prev, [uid]: { id, text } }));
    window.setTimeout(() => {
      setPetPops((prev) => {
        if (prev[uid]?.id !== id) return prev;
        const next = { ...prev };
        delete next[uid];
        return next;
      });
    }, 1500);
  };

  const handleUseOnPet = (pet: SpriteInstance) => {
    if (!activeItem || activeOwned <= 0 || isDirectActionItem(activeItem)) return;
    const maxUsable = computeMaxUsableQty(activeItem, pet, activeOwned, evStat, costumeBonus);
    const chosenQty = supportsBatchStepper(activeItem)
      ? qtyMode === 'fill'
        ? Math.max(1, maxUsable)
        : Math.max(1, Math.min(qtyMode, maxUsable || 1, activeOwned))
      : 1;

    const chosenNature = activeItem.natureTonic
      ? natureMode === 'preset'
        ? targetNature
        : (getNextUpgradedNature(pet.nature) ?? targetNature)
      : undefined;

    const targetUid = pet.uid;
    const itemId = activeItem.id;
    const chosenEvStat = evStat;
    const preview = applyPetItemToV2Save(save, targetUid, itemId, {
      qty: chosenQty,
      evStat: chosenEvStat,
      targetNature: chosenNature,
    });
    if (!preview.ok) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      flashToast(preview.message);
      return;
    }
    if (!itemCount(preview.nextSave.items, itemId)) selectItem(null);
    // Apply strictly on live `prev` so deferred replay never overwrites authoritative mail/shop receipts.
    onUpdateSave((prev) => {
      const applied = applyPetItemToV2Save(prev, targetUid, itemId, {
        qty: chosenQty,
        evStat: chosenEvStat,
        targetNature: chosenNature,
      });
      return applied.ok ? applied.nextSave : prev;
    });
    try {
      audio.playSfx(preview.levelUpGain ? 'levelUp' : preview.shinyUnlocked ? 'badge' : 'heal');
    } catch {
      // ignore
    }
    if (preview.feedbackBadge) showPetPop(targetUid, preview.feedbackBadge);
    flashToast(preview.message);
  };

  const handleExchangeOnsenEgg = (item: ItemDef, qty: number) => {
    const itemId = item.id;
    const owned = itemCount(save.items, itemId);
    const take = Math.min(qty, owned);
    if (take <= 0) return;
    const unit = itemId === 'hotspring_egg_red' ? 2500 : 1200;
    const total = unit * take;
    onUpdateSave((prev) => {
      const cur = prev.items[itemId] ?? 0;
      const actual = Math.min(take, cur);
      if (actual <= 0) return prev;
      const next = cloneV2Save(prev);
      next.pearls += unit * actual;
      next.items[itemId] = cur - actual;
      return next;
    });
    try {
      audio.playSfx('coin');
    } catch {
      // ignore
    }
    flashToast(`兑换【${item.name}】×${take}，获得 +${total.toLocaleString()} 珍珠！`);
  };

  function selectItem(id: string | null) {
    setSelectedId(id);
    setQtyMode(1);
    setChoosing(false);
  }

  function changePage(next: number) {
    audio.playSfx('click');
    setPage(next);
    selectItem(null);
  }

  function actionFor(item: ItemDef) {
    if (isBattleOnlyItem(item)) return <span className="v2-sh-battle-only">战斗中打开背包使用</span>;
    if (item.id === 'hotspring_egg_red' || item.id === 'hotspring_egg_white') {
      return (
        <div className="v2-sh-exchange">
          <V2GameButton data-v2-bag-exchange-egg="1" onClick={() => handleExchangeOnsenEgg(item, 1)}>
            兑换 1 枚
          </V2GameButton>
          {activeOwned > 1 && (
            <button type="button" onClick={() => handleExchangeOnsenEgg(item, activeOwned)}>全部兑换（{activeOwned} 枚）</button>
          )}
        </div>
      );
    }
    const [label, open]: [string, (() => void) | undefined] = item.megaCore ? ['前往精灵队伍', onOpenParty]
      : item.dragonOrb ? ['前往龙珠召唤', onOpenActivities]
      : item.id === 'egg_silver' || item.id === 'egg_gold' ? ['前往孵化', onOpenHatchery]
      : ['给精灵使用', () => setChoosing(true)];
    return (
      <V2GameButton data-v2-bag-use={item.id} onClick={() => {
        audio.playSfx('click');
        (open ?? onClose)();
      }}>{label}</V2GameButton>
    );
  }

  const showTargets = choosing && activeItem && !isDirectActionItem(activeItem) && !isBattleOnlyItem(activeItem);
  const effect = activeItem?.dragonOrb
    ? `已收集 ${Math.min(activeOwned, 7)} / 7 颗，集齐可召唤仙女龙`
    : activeItem?.megaCore ? '让符合条件的精灵超进化'
    : activeItem?.natureTonic ? '提升当前性格，或选择新的Ⅱ阶性格'
    : activeItem?.shortEffect ?? activeItem?.description;

  return (
    <V2ModalFrame modalId="bag" heading="随身背包" width={1096} height={592}
      closeAttrs={{ 'data-v2-bag-close': '1' }}
      onClose={() => { audio.playSfx('click'); onClose(); }}
      onEscape={showTargets ? () => setChoosing(false) : onClose}>
      {!showTargets && (
        <V2TabsBar label="道具分类" value={tab} dataAttr="data-v2-bag-tab" tabs={[
          { id: 'all', label: '全部' }, { id: 'heal', label: '恢复' },
          { id: 'growth', label: '培养' }, { id: 'ball', label: '精灵球' },
          { id: 'special', label: '特殊' },
        ]} onChange={(id: BagTabKey) => { setTab(id); changePage(1); }} />
      )}
      {!activeItem ? (
        <V2EmptyState heading="这里还没有道具" hint="可以去道具商城逛逛" icon="./assets/v2/overworld/dock_bag.png" />
      ) : !showTargets ? (
        <div className="v2-sh-bag-body">
          <div className="v2-sh-bag-left">
            <div className="v2-sh-bag-grid">
              {pageItems.map((item) => (
                <button type="button" key={item.id} data-v2-bag-item={item.id}
                  aria-pressed={item.id === activeItem.id} className="v2-sh-bag-slot"
                  onClick={() => { audio.playSfx('click'); selectItem(item.id); }}>
                  <img src={assetUrl(resolveItemIcon(item))} alt="" draggable={false}
                    onError={(e) => applyLocalAssetFallback(e.currentTarget)} />
                  <span>{item.name}</span>
                  <span className="v2-sh-slot-qty">×{itemCount(save.items, item.id)}</span>
                </button>
              ))}
            </div>
            {totalPages > 1 && (
              <div className="v2-sh-pager">
                <ShopPill label="上一页" disabled={safePage <= 1} onClick={() => changePage(safePage - 1)} />
                <span className="v2-sh-pager-info">{safePage} / {totalPages}</span>
                <ShopPill label="下一页" disabled={safePage >= totalPages} onClick={() => changePage(safePage + 1)} />
              </div>
            )}
          </div>
          <V2PaperCard heading={activeItem.name}
            illustration={<div className="v2-sh-item-stage">
              <img src={assetUrl('./assets/v2/onboarding/sunny_pedestal_active.png')} alt="" draggable={false} />
              <img src={assetUrl(resolveItemIcon(activeItem))} alt="" draggable={false}
                onError={(e) => applyLocalAssetFallback(e.currentTarget)} />
            </div>}
            meta={effect ? [effect] : undefined} action={actionFor(activeItem)} />
        </div>
      ) : (
        <div className="v2-sh-bag-body">
          <div className="v2-sh-bag-left">
            <div className="v2-sh-target-title">点选精灵，立即使用{activeItem.name}</div>
            <div className="v2-sh-pet-grid">
              {save.party.map((pet) => {
                const check = canUseItemOnPet(activeItem.id, pet, 'bag', {
                  enforceDonutLv61: false, costumeBonus, targetStat: activeItem.evBoost ? evStat : undefined,
                });
                const pop = petPops[pet.uid];
                const stats = calcStats(pet, costumeBonus);
                const status = activeItem.expAmount || activeItem.levelUpOne
                  ? pet.level >= MAX_LEVEL ? '已满级' : `经验 ${pet.exp} / ${expForLevel(pet.level)}`
                  : activeItem.evBoost || activeItem.resetEvToPool ? `努力值 ${getTotalEvs(pet.evs)} / 510`
                  : activeItem.natureTonic ? pet.nature
                  : activeItem.restorePp ? petPpLabel(pet)
                  : `体力 ${pet.hp} / ${stats.hp}`;
                return (
                  <button key={pet.uid} type="button" disabled={!check.ok}
                    className="v2-sh-pet-card" style={getSunnyTile9SliceStyle(12, 8)}
                    data-v2-bag-pet={pet.uid} onClick={() => handleUseOnPet(pet)}>
                    {pop && <span className="v2-sh-pet-pop">{pop.text}</span>}
                    <div className="v2-sh-pet-avatar">
                      <ShSpriteThumb speciesId={getDisplaySpeciesId(pet)} isShiny={isSpriteShiny(pet)} />
                    </div>
                    <div className="v2-sh-pet-info">
                      <strong>{getV2PetName(pet)} · Lv.{pet.level}</strong>
                      <span>{check.ok ? status : formatShortReason(check.reason)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="v2-sh-target-tools" style={getSunnyTile9SliceStyle(16, 9)}>
            <img src={assetUrl(resolveItemIcon(activeItem))} alt="" draggable={false} />
            <strong>{activeItem.name} ×{activeOwned}</strong>
            {supportsBatchStepper(activeItem) && (
              <>
                <div className="v2-sh-qty-group">
                  每次使用
                  <button type="button" className="v2-sh-step-btn" aria-label="减少数量"
                    disabled={numericQty <= 1} onClick={() => setQtyMode(numericQty - 1)}>−</button>
                  <span className="v2-sh-qty-val">{qtyMode === 'fill' ? '补满' : `×${numericQty}`}</span>
                  <button type="button" className="v2-sh-step-btn" aria-label="增加数量"
                    disabled={numericQty >= activeOwned} onClick={() => setQtyMode(numericQty + 1)}>+</button>
                </div>
                <div className="v2-sh-chip-row">
                  {[1, 5, 10].map((q) => (
                    <ShopPill key={q} label={`×${q}`} active={qtyMode === q}
                      onClick={() => setQtyMode(Math.min(activeOwned, q))} />
                  ))}
                  <ShopPill label={activeItem.expAmount ? '一键喂饱' : '补满'} active={qtyMode === 'fill'}
                    onClick={() => setQtyMode('fill')} />
                </div>
              </>
            )}
            {activeItem.evBoost && (
              <div className="v2-sh-options">
                {V2_STAT_META.map((s) => (
                  <ShopPill key={s.key} label={s.label} active={evStat === s.key} onClick={() => setEvStat(s.key)} />
                ))}
              </div>
            )}
            {activeItem.natureTonic && (
              <>
                <div className="v2-sh-chip-row">
                  <ShopPill label="升阶当前" active={natureMode === 'upgrade'} onClick={() => setNatureMode('upgrade')} />
                  <ShopPill label="定向Ⅱ阶" active={natureMode === 'preset'} onClick={() => setNatureMode('preset')} />
                </div>
                {natureMode === 'preset' && (
                  <div className="v2-sh-options">
                    {POPULAR_T2_NATURES.map((n) => (
                      <ShopPill key={n.name} label={n.name} active={targetNature === n.name} onClick={() => setTargetNature(n.name)} />
                    ))}
                  </div>
                )}
              </>
            )}
            <V2GameButton tone="wood" onClick={() => setChoosing(false)}>返回背包</V2GameButton>
          </div>
        </div>
      )}
    </V2ModalFrame>
  );
};

/* ==================== 2. ITEM SHOP V2 (`趣丸道具商城`) ==================== */

export interface ItemShopV2Props {
  save: V2SaveState;
  initialTab?: ShopTabKey;
  authoritativeAction?: AuthoritativeActionBridge;
  onUpdateSave: (updater: (prev: V2SaveState) => V2SaveState) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

export const ItemShopV2: React.FC<ItemShopV2Props> = ({
  save,
  initialTab = 'supply',
  authoritativeAction,
  onUpdateSave,
  onToast,
  onClose,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buyBusyRef = useRef(false);
  const [buyBusy, setBuyBusy] = useState(false);
  const [cat, setCat] = useState<ShopTabKey>(initialTab);
  const [page, setPage] = useState(1);
  // Match the per-transaction limit in server/actions/engine.ts (shopBuyItem).
  const [quantity, setQuantity] = useState('1');
  const buyQty = /^[1-9]\d?$/.test(quantity) ? Number(quantity) : 0;
  const [sellQty, setSellQty] = useState<1 | 5>(1);
  const [pendingConfirm, setPendingConfirm] = useState<
    | { mode: 'buy'; item: ItemDef; qty: number; total: number }
    | { mode: 'sell'; item: ItemDef; qty: number; total: number }
    | null
  >(null);

  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-shop-esc', true, onClose, 76);

  const flashToast = (msg: string) => {
    onToast(msg);
  };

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
    () => ALL_ITEMS.filter((i) => itemCount(save.items, i.id) > 0 && getItemSellPrice(i) > 0),
    [save.items],
  );

  const activeList = cat === 'supply' ? supplyItems : cat === 'growth' ? growthItems : sellableItems;
  const totalPages = Math.max(1, Math.ceil(activeList.length / SHOP_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = useMemo(
    () => activeList.slice((safePage - 1) * SHOP_PAGE_SIZE, safePage * SHOP_PAGE_SIZE),
    [activeList, safePage],
  );

  useEffect(() => {
    setPage(1);
    setPendingConfirm(null);
  }, [cat]);

  function editQuantity(raw: string) {
    setPendingConfirm(null);
    setQuantity(/^\d+$/.test(raw) ? String(Math.min(99, Number(raw))) : raw);
  }

  const executeBuy = async (item: ItemDef, actual: number) => {
    if (buyBusyRef.current || !Number.isInteger(actual) || actual < 1 || actual > 99) return;
    const cost = item.pricePearls * actual;
    if (save.pearls < cost) {
      audio.playSfx('errorBuzz');
      flashToast(`珍珠不足！购买 ${actual} 个【${item.name}】需要 ${cost.toLocaleString()} 珍珠。`);
      return;
    }
    if (authoritativeAction?.enabled) {
      buyBusyRef.current = true;
      setBuyBusy(true);
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionShopBuyItem({
            slotIndex,
            expectedVersion,
            itemId: item.id,
            count: actual,
          }),
        );
        if (!res) return;
        setPendingConfirm(null);
        try {
          audio.playSfx('coin');
        } catch {
          // ignore
        }
        flashToast(
          `成功购买【${res.result.itemName}】×${res.result.count}（-${res.result.totalCost.toLocaleString()} 珍珠）！`,
        );
      } finally {
        buyBusyRef.current = false;
        setBuyBusy(false);
      }
      return;
    }
    onUpdateSave((prev) => {
      const cap = item.stackCap ?? item.stackLimit;
      const cur = prev.items[item.id] ?? 0;
      const take = Math.min(actual, Math.max(0, cap - cur));
      const finalCost = item.pricePearls * take;
      if (take <= 0 || prev.pearls < finalCost) return prev;
      const next = cloneV2Save(prev);
      next.pearls -= finalCost;
      next.items[item.id] = cur + take;
      return next;
    });
    setPendingConfirm(null);
    try {
      audio.playSfx('coin');
    } catch {
      // ignore
    }
    flashToast(`成功购买【${item.name}】×${actual}（-${cost.toLocaleString()} 珍珠）！`);
  };

  const requestBuy = (item: ItemDef, qty: number) => {
    if (buyBusyRef.current) return;
    const owned = itemCount(save.items, item.id);
    const cap = item.stackCap ?? item.stackLimit;
    if (owned >= cap) {
      audio.playSfx('errorBuzz');
      flashToast(`【${item.name}】已达背包上限（${cap}）！`);
      return;
    }
    if (qty <= 0) return;
    const actual = Math.min(qty, cap - owned);
    const total = item.pricePearls * actual;
    if (save.pearls < total) {
      audio.playSfx('errorBuzz');
      flashToast(`珍珠不足！需要 ${total.toLocaleString()} 珍珠。`);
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
    onUpdateSave((prev) => {
      const cur = prev.items[item.id] ?? 0;
      const take = Math.min(actual, cur);
      if (take <= 0) return prev;
      const next = cloneV2Save(prev);
      next.pearls += unit * take;
      next.items[item.id] = cur - take;
      return next;
    });
    setPendingConfirm(null);
    try {
      audio.playSfx('coin');
    } catch {
      // ignore
    }
    flashToast(`已回收【${item.name}】×${actual}，获得 +${total.toLocaleString()} 珍珠！`);
  };

  const requestSell = (item: ItemDef, qty: number) => {
    const owned = itemCount(save.items, item.id);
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

  return (
    <div className="v2-sh-backdrop" data-v2-modal="shop" role="dialog" aria-modal="true" aria-label="趣丸道具商城">
      <div ref={rootRef} className="v2-sh-shell">
        <div className="v2-sh-ribbon">
          <img
            src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
            alt=""
            className="v2-sh-ribbon-img"
            draggable={false}
          />
          <h2 className="v2-sh-ribbon-title">趣丸道具商城</h2>
        </div>

        <button
          type="button"
          className="v2-sh-close-btn"
          aria-label="关闭道具商城"
          data-v2-shop-close="1"
          onClick={() => {
            audio.playSfx('click');
            onClose();
          }}
        >
          <img
            src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
            alt=""
            className="v2-sh-close-img"
            draggable={false}
          />
        </button>

        <div className="v2-sh-board" style={getSunnyTile9SliceStyle(18, 12)}>
          {/* Top Bar */}
          <div className="v2-sh-topbar">
            <div className="v2-sh-tabs">
              {(
                [
                  ['supply', `战斗补给 (${supplyItems.length})`],
                  ['growth', `养成培育 (${growthItems.length})`],
                  ['sell', `背包回收 (${sellableItems.length})`],
                ] as const
              ).map(([id, label]) => (
                <ShopPill
                  key={id}
                  label={label}
                  active={cat === id}
                  dataAttr={{ 'data-v2-shop-tab': id }}
                  onClick={() => {
                    audio.playSfx('click');
                    setCat(id);
                  }}
                />
              ))}
            </div>

            <div className="v2-sh-right-tools">
              <span className="v2-sh-ctrl-label">{cat === 'sell' ? '单次卖出：' : '快捷数量：'}</span>
              {([1, 5] as const).map((q) => (
                <ShopPill
                  key={q}
                  label={`×${q}`}
                  compact
                  active={(cat === 'sell' ? sellQty : buyQty) === q}
                  dataAttr={{ 'data-v2-shop-qty': String(q) }}
                  onClick={() => {
                    audio.playSfx('click');
                    if (cat === 'sell') setSellQty(q);
                    else editQuantity(String(q));
                  }}
                />
              ))}
              {cat !== 'sell' && (
                <div className="v2-sh-qty-group">
                  <button type="button" className="v2-sh-step-btn" aria-label="减少购买数量"
                    disabled={buyQty <= 1} onClick={() => editQuantity(String(buyQty - 1))}>−</button>
                  <input
                    data-v2-shop-input="1"
                    className="v2-sh-buy-qty"
                    type="text" inputMode="numeric" pattern="[0-9]*" aria-label="购买数量，1 至 99"
                    aria-invalid={!buyQty} value={quantity}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => editQuantity(e.currentTarget.value)}
                    onBlur={() => { if (!buyQty) editQuantity('1'); }}
                  />
                  <button type="button" className="v2-sh-step-btn" aria-label="增加购买数量"
                    disabled={buyQty >= 99} onClick={() => editQuantity(String(buyQty + 1))}>+</button>
                </div>
              )}
              <span className="v2-sh-curr-pill">
                <img src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')} alt="" className="v2-sh-curr-icon" draggable={false} />
                {save.pearls.toLocaleString()}
              </span>
            </div>
          </div>

          {/* Inline High-Spend / Rare-Sell Confirmation Strip */}
          {pendingConfirm && (
            <div className="v2-sh-confirm-bar" role="alert">
              <div className="v2-sh-confirm-left">
                <img
                  src={assetUrl(resolveItemIcon(pendingConfirm.item))}
                  alt=""
                  className="v2-sh-confirm-icon"
                  draggable={false}
                />
                <span>
                  {pendingConfirm.mode === 'buy'
                    ? `确认花费 ${pendingConfirm.total.toLocaleString()} 珍珠购入 ${pendingConfirm.qty} 个【${pendingConfirm.item.name}】？`
                    : `确认回收珍贵道具【${pendingConfirm.item.name}】×${pendingConfirm.qty}，换取 +${pendingConfirm.total.toLocaleString()} 珍珠？`}
                </span>
              </div>
              <div className="v2-sh-confirm-btns">
                <button
                  type="button"
                  className="v2-sh-comic-btn"
                  disabled={buyBusy}
                  data-v2-shop-confirm="1"
                  onClick={() => {
                    if (pendingConfirm.mode === 'buy') {
                      void executeBuy(pendingConfirm.item, pendingConfirm.qty);
                    } else {
                      executeSell(pendingConfirm.item, pendingConfirm.qty);
                    }
                  }}
                >
                  {buyBusy ? '处理中…' : '确认'}
                </button>
                <ShopPill
                  label="取消"
                  compact
                  onClick={() => {
                    audio.playSfx('click');
                    setPendingConfirm(null);
                  }}
                />
              </div>
            </div>
          )}

          {/* 3×3 Zero-Scroll Paginated Shop Grid */}
          <div className="v2-sh-shop-wrap">
            {pageItems.length === 0 ? (
              <div className="v2-sh-empty-box" style={getSunnyTile9SliceStyle(14, 10)}>
                背包里暂时没有可回收的道具，泡温泉或冒险可得温泉蛋与补给！
              </div>
            ) : (
              <div className="v2-sh-shop-grid">
                {pageItems.map((item) => {
                  const owned = itemCount(save.items, item.id);
                  const cap = item.stackCap ?? item.stackLimit;
                  if (cat !== 'sell') {
                    const actual = Math.max(0, Math.min(buyQty, cap - owned));
                    const cost = item.pricePearls * actual;
                    const isHot = HOT_SHOP_IDS.has(item.id);
                    const effectTag = item.shortEffect ?? getSlotMicroBadge(item);
                    const canAfford = actual > 0 && save.pearls >= cost;
                    return (
                      <div
                        key={item.id}
                        className="v2-sh-shop-card"
                        style={getSunnyTile9SliceStyle(12, 8)}
                      >
                        <div className="v2-sh-shop-card-head">
                          <span className="v2-sh-shop-name">{item.name}</span>
                          <span className={`v2-sh-tag${isHot ? ' v2-sh-tag--hot' : ''}`}>
                            {isHot ? `热 · ${effectTag}` : effectTag}
                          </span>
                        </div>

                        <div className="v2-sh-shop-card-mid">
                          <div className="v2-sh-shop-well">
                            <img
                              src={assetUrl(resolveItemIcon(item))}
                              alt={item.name}
                              className="v2-sh-shop-icon"
                              draggable={false}
                              onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                            />
                          </div>
                          <div className="v2-sh-shop-copy">
                            <div className="v2-sh-shop-desc">{item.description}</div>
                            <div className="v2-sh-shop-stock">
                              持有 {owned} / {cap}
                            </div>
                          </div>
                        </div>

                        <div className="v2-sh-shop-foot">
                          <span className="v2-sh-price">
                            <img
                              src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')}
                              alt=""
                              className="v2-sh-curr-icon"
                              draggable={false}
                            />
                            {actual ? cost.toLocaleString() : '—'}
                          </span>
                          <button
                            type="button"
                            className="v2-sh-comic-btn"
                            disabled={!canAfford || buyBusy}
                            data-v2-shop-buy={item.id}
                            onClick={() => requestBuy(item, actual)}
                          >
                            {owned >= cap ? '已满' : actual ? `买 ×${actual}` : '填数量'}
                          </button>
                        </div>
                      </div>
                    );
                  }

                  const unit = getItemSellPrice(item);
                  const actualSell = Math.min(sellQty, owned);
                  const isOnsen =
                    item.id === 'hotspring_egg_red' || item.id === 'hotspring_egg_white';
                  return (
                    <div
                      key={item.id}
                      className="v2-sh-shop-card"
                      style={getSunnyTile9SliceStyle(12, 8)}
                    >
                      <div className="v2-sh-shop-card-head">
                        <span className="v2-sh-shop-name">{item.name}</span>
                        <span className={`v2-sh-tag${isOnsen ? ' v2-sh-tag--hot' : ' v2-sh-tag--sky'}`}>
                          {isOnsen ? '全额兑换' : '50% 回收'}
                        </span>
                      </div>

                      <div className="v2-sh-shop-card-mid">
                        <div className="v2-sh-shop-well">
                          <img
                            src={assetUrl(resolveItemIcon(item))}
                            alt={item.name}
                            className="v2-sh-shop-icon"
                            draggable={false}
                            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                          />
                        </div>
                        <div className="v2-sh-shop-copy">
                          <div className="v2-sh-shop-desc">{item.description}</div>
                          <div className="v2-sh-shop-stock">
                            持有 {owned} · 单价 +{unit.toLocaleString()}
                          </div>
                        </div>
                      </div>

                      <div className="v2-sh-shop-foot">
                        <span className="v2-sh-price">
                          <img
                            src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')}
                            alt=""
                            className="v2-sh-curr-icon"
                            draggable={false}
                          />
                          +{(unit * actualSell).toLocaleString()}
                        </span>
                        <div className="v2-sh-sell-btns">
                          {owned > 1 && (
                            <button
                              type="button"
                              className="v2-sh-comic-btn v2-sh-comic-btn--sky"
                              onClick={() => requestSell(item, owned)}
                            >
                              全卖
                            </button>
                          )}
                          <button
                            type="button"
                            className="v2-sh-comic-btn v2-sh-comic-btn--coral"
                            data-v2-shop-sell={item.id}
                            onClick={() => requestSell(item, actualSell)}
                          >
                            卖 ×{actualSell}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {totalPages > 1 && (
              <div className="v2-sh-pager">
                <ShopPill
                  label="上一页"
                  compact
                  disabled={safePage <= 1}
                  onClick={() => {
                    audio.playSfx('click');
                    setPage((p) => Math.max(1, p - 1));
                  }}
                />
                <span className="v2-sh-pager-info">
                  第 {safePage} / {totalPages} 页
                </span>
                <ShopPill
                  label="下一页"
                  compact
                  disabled={safePage >= totalPages}
                  onClick={() => {
                    audio.playSfx('click');
                    setPage((p) => Math.min(totalPages, p + 1));
                  }}
                />
              </div>
            )}
          </div>
        </div>

      </div>
    </div>
  );
};

/* ==================== 3. BILL STAMP SHOP V2 (`比尔邮票屋`) ==================== */

export interface BillStampShopV2Props {
  save: V2SaveState;
  quota?: V2QuotaController;
  authoritativeAction?: AuthoritativeActionBridge;
  onUpdateSave: (updater: (prev: V2SaveState) => V2SaveState) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

export const BillStampShopV2: React.FC<BillStampShopV2Props> = ({
  save,
  quota,
  authoritativeAction,
  onUpdateSave,
  onToast,
  onClose,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stampBusyRef = useRef(false);
  const [lastLottery, setLastLottery] = useState<LotteryPrize | null>(null);

  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-bill-esc', true, onClose, 76);

  const flashToast = (msg: string) => {
    onToast(msg);
  };

  const billAct = getV2QuotaActivity(quota, 'bill_blessing');
  const isBillQuotaUnready = isV2QuotaUnready(quota, 'bill_blessing');
  const todayKey = quota?.status === 'ready' ? quota.displayDate : getVirtualDayKey(save);
  const blessingActive =
    billAct && billAct.mode !== 'unlimited' && billAct.remaining !== null
      ? billAct.remaining <= 0
      : save.v3.billBlessingDay === todayKey;
  const vipLevel = save.v3.honorVip?.level ?? 0;
  const vipTier = HONOR_VIP_TIERS.find((t) => t.level === vipLevel);
  const blessingStages = vipTier?.billBlessingStages ?? 1;

  const charmCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const cid of save.charmInventory) {
      map[cid] = (map[cid] ?? 0) + 1;
    }
    return map;
  }, [save.charmInventory]);

  const handleExchange = async (offer: StampOffer) => {
    if (stampBusyRef.current) return;
    if (save.stamps < offer.stamps) {
      audio.playSfx('errorBuzz');
      flashToast(`邮票不足！兑换【${offer.name}】需要 ${offer.stamps} 张邮票。`);
      return;
    }
    if (authoritativeAction?.enabled) {
      stampBusyRef.current = true;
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
        try {
          audio.playSfx(rewardTargetId === 'quality_capsule' ? 'badge' : 'coin');
        } catch {
          // ignore
        }
        flashToast(`成功兑换【${rewardName}】！已放入你的背包。`);
      } finally {
        stampBusyRef.current = false;
      }
      return;
    }
    onUpdateSave((prev) => {
      if (prev.stamps < offer.stamps) return prev;
      const next = cloneV2Save(prev);
      next.stamps -= offer.stamps;
      if (offer.kind === 'charm') {
        next.charmInventory.push(offer.targetId);
      } else {
        next.items[offer.targetId] = (next.items[offer.targetId] ?? 0) + offer.count;
      }
      return next;
    });
    try {
      audio.playSfx(offer.targetId === 'quality_capsule' ? 'badge' : 'coin');
    } catch {
      // ignore
    }
    flashToast(`成功兑换【${offer.name}】！已放入你的背包。`);
  };

  const handleLottery = async () => {
    if (stampBusyRef.current) return;
    const cost = 20;
    if (save.stamps < cost) {
      audio.playSfx('errorBuzz');
      flashToast(`幸运抽奖需要 ${cost} 张邮票（当前 ${save.stamps} 张）。`);
      return;
    }
    if (authoritativeAction?.enabled) {
      stampBusyRef.current = true;
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionShopStampDraw({
            slotIndex,
            expectedVersion,
            action: 'draw',
            mode: 'single',
          }),
        );
        if (!res) return;
        const serverPrize = res.result.prize ?? res.result.prizes?.[0] ?? null;
        if (serverPrize) {
          setLastLottery({
            itemId: serverPrize.itemId,
            count: serverPrize.count,
            label: serverPrize.label,
            weight: 1,
          });
        }
        try {
          audio.playSfx('rouletteWin');
        } catch {
          // ignore
        }
        flashToast(
          serverPrize
            ? `比尔幸运抽奖命中【${serverPrize.label}】！已放入背包！`
            : '比尔幸运抽奖成功！奖励已放入背包！',
        );
      } finally {
        stampBusyRef.current = false;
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
      const next = cloneV2Save(prev);
      next.stamps -= cost;
      next.items[picked.itemId] = (next.items[picked.itemId] ?? 0) + picked.count;
      return next;
    });
    setLastLottery(picked);
    try {
      audio.playSfx('rouletteWin');
    } catch {
      // ignore
    }
    flashToast(`比尔幸运抽奖命中【${picked.label}】！已放入背包！`);
  };

  const handleClaimBlessing = async () => {
    if (stampBusyRef.current) return;
    if (isBillQuotaUnready) {
      audio.playSfx('errorBuzz');
      flashToast(getV2QuotaBlockingMessage(quota));
      return;
    }
    if (blessingActive) {
      if (save.v3.billBlessingDay !== todayKey) {
        onUpdateSave((prev) => {
          const next = cloneV2Save(prev);
          next.v3.billBlessingDay = todayKey;
          return next;
        });
      }
      flashToast(`今日「大善人祝福」（全队攻/特攻 +${blessingStages} 级）已生效！`);
      return;
    }
    let claimedDay = todayKey;
    if (billAct && quota) {
      stampBusyRef.current = true;
      try {
        const qRes = await quota.consume('bill_blessing', 1);
        if (!qRes) {
          flashToast('今日大善人祝福已经领过啦，明日 00:00 准时刷新哦！');
          return;
        }
        claimedDay = qRes.serverDate || quota.displayDate || todayKey;
      } finally {
        stampBusyRef.current = false;
      }
    }
    onUpdateSave((prev) => {
      // A second claim can already have landed in the same daily period.
      if (prev.v3.billBlessingDay === claimedDay) return prev;
      const next = cloneV2Save(prev);
      next.v3.billBlessingDay = claimedDay;
      return next;
    });
    try {
      audio.playSfx('badge');
    } catch {
      // ignore
    }
    flashToast(`领取成功！今日全队获得「大善人祝福」：攻击 / 特攻 +${blessingStages} 级！`);
  };

  return (
    <div className="v2-sh-backdrop" data-v2-modal="stamp_shop" role="dialog" aria-modal="true" aria-label="比尔邮票屋">
      <div ref={rootRef} className="v2-sh-shell">
        <div className="v2-sh-ribbon">
          <img
            src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
            alt=""
            className="v2-sh-ribbon-img"
            draggable={false}
          />
          <h2 className="v2-sh-ribbon-title">比尔邮票屋</h2>
        </div>

        <button
          type="button"
          className="v2-sh-close-btn"
          aria-label="关闭比尔邮票屋"
          data-v2-bill-close="1"
          onClick={() => {
            audio.playSfx('click');
            onClose();
          }}
        >
          <img
            src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
            alt=""
            className="v2-sh-close-img"
            draggable={false}
          />
        </button>

        <div className="v2-sh-board" style={getSunnyTile9SliceStyle(18, 12)}>
          {/* Top bar */}
          <div className="v2-sh-topbar">
            <span className="v2-sh-sec-title">
              11 号公路 · 集齐邮票直兑五冠品质胶囊、超进化晶核与优秀护符
            </span>
            <div className="v2-sh-currencies">
              <span className="v2-sh-curr-pill">
                <img src={assetUrl('./assets/v2/overworld/icon_stamp_reward.png')} alt="" className="v2-sh-curr-icon" draggable={false} />
                {save.stamps} 邮票
              </span>
              <span className="v2-sh-curr-pill">
                <img src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')} alt="" className="v2-sh-curr-icon" draggable={false} />
                {save.pearls.toLocaleString()}
              </span>
            </div>
          </div>

          <div className="v2-sh-bill-body">
            {/* Left Bill Showcase + Daily Blessing */}
            <div className="v2-sh-bill-left" style={getSunnyTile9SliceStyle(14, 10)}>
              <div className="v2-sh-bill-stage">
                <img
                  src={assetUrl('./assets/v2/onboarding/sunny_pedestal_active.png')}
                  alt=""
                  className="v2-sh-bill-pedestal"
                  draggable={false}
                />
                <span className="v2-sh-bill-shadow" aria-hidden="true" />
                <img
                  src={assetUrl('./assets/npcs/bill.png')}
                  alt="大善人比尔"
                  className="v2-sh-bill-portrait"
                  draggable={false}
                  onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                />
              </div>

              <span className="v2-sh-bill-name">大善人 · 比尔</span>
              <div className="v2-sh-bill-quote">
                「攒够 20 张邮票就能换品质胶囊或抽大奖，每天也别忘了来免费领祝福哦！」
              </div>

              <div className="v2-sh-blessing-card">
                <div className="v2-sh-blessing-head">
                  <span>大善人每日祝福</span>
                  <span className={blessingActive ? 'v2-sh-tag v2-sh-tag--ok' : 'v2-sh-tag'}>
                    {blessingActive ? '今日生效中' : '每日免费'}
                  </span>
                </div>
                <div className="v2-sh-blessing-desc">
                  全队开战攻击 / 特攻 <strong>+{blessingStages} 级</strong>
                  {vipLevel > 0 ? `（荣誉 VIP${vipLevel} 强化）` : ''}
                </div>
                {blessingActive ? (
                  <span className="v2-sh-comic-seal v2-sh-comic-seal--sm">✓ 今日已领取祝福</span>
                ) : (
                  <button
                    type="button"
                    className="v2-sh-comic-btn"
                    data-v2-bill-blessing="1"
                    onClick={handleClaimBlessing}
                  >
                    免费领取祝福
                  </button>
                )}
              </div>
            </div>

            {/* Right Lottery Banner + 2×4 Stamp Exchange Shelf */}
            <div className="v2-sh-bill-right">
              <div className="v2-sh-lottery-bar" style={getSunnyTile9SliceStyle(12, 8)}>
                <div className="v2-sh-lottery-left">
                  <div className="v2-sh-lottery-well">
                    <img
                      src={assetUrl(ITEMS[lastLottery?.itemId ?? 'egg_gold']?.iconPath ?? './assets/items/egg_gold.png')}
                      alt=""
                      className="v2-sh-lottery-icon"
                      draggable={false}
                    />
                  </div>
                  <div className="v2-sh-lottery-copy">
                    <div className="v2-sh-lottery-title">
                      <span>20 邮票幸运抽奖</span>
                      {lastLottery && (
                        <span className="v2-sh-tag v2-sh-tag--ok">刚抽中：{lastLottery.label}</span>
                      )}
                    </div>
                    <div className="v2-sh-lottery-sub">
                      必得稀世豪礼：品质胶囊 / 黄金精灵蛋 / 大师球 / 超进化晶核 / 升级大餐 ×2
                    </div>
                  </div>
                </div>
                <ActionPlateButton
                  tone="gold"
                  size="sm"
                  label="幸运抽奖"
                  disabled={save.stamps < 20}
                  dataAttrs={{ 'data-v2-bill-lottery': '1' }}
                  onClick={handleLottery}
                />
              </div>

              <div className="v2-sh-stamp-grid">
                {BILL_STAMP_OFFERS.map((offer) => {
                  const owned =
                    offer.kind === 'charm'
                      ? (charmCounts[offer.targetId] ?? 0)
                      : itemCount(save.items, offer.targetId);
                  const canAfford = save.stamps >= offer.stamps;
                  const featured = offer.targetId === 'quality_capsule';
                  const itemIcon =
                    offer.kind === 'item'
                      ? (ITEMS[offer.targetId]?.iconPath ?? './assets/items/quality_capsule.png')
                      : null;

                  return (
                    <div
                      key={offer.id}
                      className="v2-sh-stamp-card"
                      style={getSunnyTile9SliceStyle(10, 7)}
                    >
                      <div className="v2-sh-stamp-well">
                        {offer.kind === 'charm' ? (
                          <ShopCharmGemSvg
                            color={offer.accent}
                            glyph={offer.statLabel}
                          />
                        ) : (
                          <img
                            src={assetUrl(itemIcon!)}
                            alt={offer.name}
                            className="v2-sh-shop-icon"
                            draggable={false}
                            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                          />
                        )}
                      </div>

                      <div className="v2-sh-stamp-mid">
                        <div className="v2-sh-stamp-head">
                          <span className="v2-sh-stamp-name">{offer.name}</span>
                          <span className={`v2-sh-tag${featured ? ' v2-sh-tag--hot' : ''}`}>
                            {offer.badge}
                          </span>
                        </div>
                        <div className="v2-sh-stamp-desc">{offer.desc}</div>
                        <div className="v2-sh-stamp-meta">
                          <span>{offer.stamps} 邮票</span>
                          <span className="v2-sh-stamp-owned">已有 {owned}</span>
                        </div>
                      </div>

                      <button
                        type="button"
                        className="v2-sh-comic-btn"
                        disabled={!canAfford}
                        data-v2-bill-exchange={offer.id}
                        onClick={() => handleExchange(offer)}
                      >
                        兑换
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
};
