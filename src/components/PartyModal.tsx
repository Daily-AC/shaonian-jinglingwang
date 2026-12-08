import React, { useEffect, useId, useMemo, useState } from 'react';
import { getSkill } from '../data/skills.ts';
import { getSpecies, getSpriteAssetPath, getSpriteShinyFilter } from '../data/sprites.ts';
import { ALL_TYPES, TYPE_META } from '../data/typeChart.ts';
import type {
  BattleStatKey,
  CostumeDef,
  ElementType,
  ItemDef,
  LevelUpGain,
  SaveSlot,
  SpriteInstance,
  StatKey,
} from '../data/types.ts';
import { COSTUMES_BY_ID, ITEMS, NATURES, getNature } from '../data/world.ts';
import { audio } from '../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import {
  MAX_EV_SINGLE,
  MAX_EV_TOTAL,
  MAX_IV,
  MAX_LEVEL,
  MAX_PARTY_SIZE,
  addExp,
  applyEv,
  calcPetCp,
  calcStats,
  canMoveToStorage,
  canUseItemOnPet,
  evolveSprite,
  expForLevel,
  getDisplaySpeciesId,
  getTotalEvs,
  getUnlockedSkillsAtLevel,
  isMaxIvs,
  resetEvsToPool,
  toggleDisplayStage,
  upgradeIv,
  useLevelUpDish,
  useQualityCapsule,
} from '../engine/core.ts';
import { ensureV3State } from '../engine/save.ts';
import { CrownStrip, ItemSpriteIcon } from './FlashChrome.tsx';

export type PartyDetailTab = 'info' | 'stats' | 'skills' | 'items' | 'feed';

export interface PartyModalProps {
  save: SaveSlot;
  onUpdateSave: (updater: (prev: SaveSlot) => SaveSlot) => void;
  onRequestMegaEvo: (inst: SpriteInstance) => void;
  onOpenEvWheel: () => void;
  onOpenWorkshop?: (kind: 'iv' | 'nature' | 'wheel' | 'charm') => void;
  onToast: (message: string) => void;
  onClose: () => void;
  /** V3 optional initial state & callbacks (backward-compatible) */
  initialTab?: PartyDetailTab;
  initialSelectedUid?: string;
  onReleasePet?: (uid: string) => void;
}

export interface SpriteStorageModalProps {
  save: SaveSlot;
  onUpdateSave: (updater: (prev: SaveSlot) => SaveSlot) => void;
  onToast: (message: string) => void;
  onClose: () => void;
  /** V3 optional release callback (+1 permanent trainer CP per pet) */
  onReleasePet?: (uid: string) => void;
}

export interface SkillAwakenModalProps {
  sprite: SpriteInstance;
  onApplySkills: (nextSkillIds: string[], nextSkillPps: Record<string, number>) => void;
  onToast?: (message: string) => void;
  onClose: () => void;
  initialSlot?: number;
}

type InternalTab = 'info' | 'stats' | 'skills' | 'items';
type ItemSubFilter = 'all' | 'heal' | 'exp' | 'ev' | 'train';

const normalizeTab = (t?: PartyDetailTab): InternalTab => {
  if (!t || t === 'info') return 'info';
  if (t === 'stats') return 'stats';
  if (t === 'skills') return 'skills';
  return 'items';
};

const INTIMACY_LABELS: Record<number, string> = {
  1: '初识',
  2: '友好',
  3: '信赖',
  4: '默契',
  5: '同心',
};

const STAT_META: ReadonlyArray<{ key: StatKey; label: string; short: string; color: string }> = [
  { key: 'hp', label: '体力', short: 'HP', color: '#63E838' },
  { key: 'atk', label: '攻击', short: '攻击', color: '#FF6B57' },
  { key: 'def', label: '防御', short: '防御', color: '#FACC15' },
  { key: 'spatk', label: '特攻', short: '特攻', color: '#C084FC' },
  { key: 'spdef', label: '特防', short: '特防', color: '#38BDF8' },
  { key: 'spd', label: '速度', short: '速度', color: '#34D399' },
];

const BATTLE_STAT_LABEL: Record<BattleStatKey, string> = {
  atk: '攻击',
  def: '防御',
  spatk: '特攻',
  spdef: '特防',
  spd: '速度',
};

const POPULAR_T2_NATURE_NAMES: ReadonlyArray<string> = [
  '固执Ⅱ',
  '谨慎Ⅱ',
  '大胆Ⅱ',
  '淘气Ⅱ',
  '安静Ⅱ',
  '慎重Ⅱ',
];

function formatNatureTip(name: string): string {
  const nat = getNature(name);
  if (nat.plus && nat.minus) {
    const pPct = Math.round((nat.plusMult - 1) * 100);
    const mPct = Math.round((1 - nat.minusMult) * 100);
    return `${BATTLE_STAT_LABEL[nat.plus]}+${pPct}% ${BATTLE_STAT_LABEL[nat.minus]}-${mPct}%`;
  }
  return '均衡无增减';
}

/** 严格收录 14 种精灵可用道具（隐藏仅战内用的 status_cure） */
const PET_ITEM_IDS = [
  'donut_small',
  'donut_mid',
  'donut_large',
  'dish_levelup',
  'potion_small',
  'potion_mid',
  'potion_high',
  'pp_elixir',
  'ev_fruit',
  'ev_reset_tonic',
  'iv_stone',
  'nature_tonic',
  'quality_capsule',
  'restore_card',
] as const;

const ITEM_SUB_TABS: ReadonlyArray<{ key: ItemSubFilter; label: string; title: string }> = [
  { key: 'all', label: '全', title: '全部精灵道具' },
  { key: 'heal', label: '药', title: '体力与 PP 恢复' },
  { key: 'exp', label: '经', title: '经验甜甜圈与大餐' },
  { key: 'ev', label: '果', title: '努力值与天赋石' },
  { key: 'train', label: '育', title: '性格/品阶/外观培育' },
];

const QUICK_STORAGE_TYPES: ReadonlyArray<ElementType> = ['火', '水', '草', '电'];
const PET_ITEMS_PAGE_SIZE = 12; // 2013 original 3 cols × 4 rows golden grid!
const STORAGE_PAGE_SIZE = 15; // 5 cols × 3 rows dark-velvet album

/** Hand-drawn 2013 Flash RGBA icons under public/assets/ui/ (relative ./ for base:'./' & CDN fallback!) */
const UI_ICON = {
  stage: './assets/ui/party_badge_stage.png',
  follow: './assets/ui/party_badge_follow.png',
  storage: './assets/ui/party_badge_storage.png',
  mega: './assets/ui/party_badge_mega.png',
  ball: './assets/ui/party_ball_92jlw.png',
  heart: './assets/ui/party_heart_ruby.png',
} as const;

function itemMatchesSubFilter(id: string, filter: ItemSubFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'heal') return id.startsWith('potion_') || id === 'pp_elixir';
  if (filter === 'exp') return id.startsWith('donut_') || id === 'dish_levelup';
  if (filter === 'ev') return id === 'ev_fruit' || id === 'ev_reset_tonic' || id === 'iv_stone';
  return id === 'nature_tonic' || id === 'quality_capsule' || id === 'restore_card';
}

function getItemEffectPill(item: ItemDef): { label: string; bg: string; color: string; border: string } {
  if (item.expAmount) {
    return { label: `经验 +${item.expAmount.toLocaleString()}`, bg: '#14532D', color: '#BBF7D0', border: '#4ADE80' };
  }
  if (item.levelUpOne) {
    return { label: '直升 +1 级', bg: '#78350F', color: '#FEF08A', border: '#FACC15' };
  }
  if (item.healRatio && item.healRatio >= 1) {
    return { label: '体力全满', bg: '#0C4A6E', color: '#BAE6FD', border: '#38BDF8' };
  }
  if (item.healHp) {
    return { label: `体力 +${item.healHp}`, bg: '#0C4A6E', color: '#BAE6FD', border: '#38BDF8' };
  }
  if (item.restorePp) {
    return { label: `全招 PP +${item.restorePp}`, bg: '#312E81', color: '#C7D2FE', border: '#818CF8' };
  }
  if (item.evBoost) {
    return { label: `努力 +${item.evBoost}`, bg: '#581C87', color: '#E9D5FF', border: '#C084FC' };
  }
  if (item.resetEvToPool) {
    return { label: '努力回存池', bg: '#581C87', color: '#E9D5FF', border: '#C084FC' };
  }
  if (item.ivBoost) {
    return { label: `全天赋 +${item.ivBoost}`, bg: '#7C2D12', color: '#FED7AA', border: '#FB923C' };
  }
  if (item.natureTonic) {
    return { label: '性格培育', bg: '#831843', color: '#FBCFE8', border: '#F472B6' };
  }
  if (item.qualityUpgrade) {
    return { label: '品阶 +1 冠', bg: '#78350F', color: '#FEF08A', border: '#FACC15' };
  }
  if (item.restoreBaseForm) {
    return { label: '外观幼态切换', bg: '#581C87', color: '#E9D5FF', border: '#C084FC' };
  }
  return { label: item.shortEffect ?? '精灵道具', bg: '#4A1E08', color: '#FDE68A', border: '#D97706' };
}

function getActionVerb(item: ItemDef): string {
  if (item.expAmount || item.levelUpOne || item.evBoost) return '喂给它';
  return '使用';
}

function formatNatureDisplay(name: string): string {
  if (name.endsWith('Ⅲ')) return `${name.slice(0, -1)}【Ⅲ】`;
  if (name.endsWith('Ⅱ')) return `${name.slice(0, -1)}【Ⅱ】`;
  return name;
}

function cloneSprite(s: SpriteInstance): SpriteInstance {
  return {
    ...s,
    ivs: { ...s.ivs },
    evs: { ...s.evs },
    skillIds: [...s.skillIds],
    skillPps: { ...s.skillPps },
    learnedSkillIds: [...s.learnedSkillIds],
    charms: [...s.charms],
  };
}

function cloneSave(s: SaveSlot): SaveSlot {
  return {
    ...s,
    pos: { ...s.pos },
    party: s.party.map(cloneSprite),
    storage: s.storage.map(cloneSprite),
    seenSpecies: [...s.seenSpecies],
    caughtSpecies: [...s.caughtSpecies],
    items: { ...s.items },
    charmInventory: [...s.charmInventory],
    ownedCostumes: [...s.ownedCostumes],
    badges: [...s.badges],
    completedQuests: [...s.completedQuests],
    flags: { ...s.flags },
    foundEasterEggs: [...s.foundEasterEggs],
    eggs: s.eggs.map((e) => ({ ...e })),
    daily: { ...s.daily, quizAnsweredIds: [...s.daily.quizAnsweredIds] },
    stats: { ...s.stats, bossesDefeated: [...s.stats.bossesDefeated] },
  };
}

const spriteName = (inst: SpriteInstance) => inst.nickname?.trim() || getSpecies(inst.speciesId).name;

function getHpBarFill(hp: number, maxHp: number): string {
  if (hp <= 0) return '#6B5A50';
  const r = hp / Math.max(1, maxHp);
  if (r > 0.5) return 'linear-gradient(180deg, #9CFF3D 0%, #44C80F 55%, #238706 100%)';
  if (r > 0.22) return 'linear-gradient(180deg, #FFE066 0%, #F59E0B 55%, #B45309 100%)';
  return 'linear-gradient(180deg, #FF7B72 0%, #E11D1D 55%, #991B1B 100%)';
}

function getUpgradedNatureName(currentNature: string): string | null {
  if (currentNature === '平常' || currentNature.endsWith('Ⅲ')) return null;
  if (currentNature.endsWith('Ⅱ')) {
    const t3 = `${currentNature.slice(0, -1)}Ⅲ`;
    return NATURES[t3] ? t3 : null;
  }
  const t2 = `${currentNature}Ⅱ`;
  return NATURES[t2] ? t2 : null;
}

function supportsBatchQty(item: ItemDef): boolean {
  if (item.healRatio && item.healRatio >= 1) return false;
  return Boolean(
    item.id.startsWith('donut_') ||
      item.id.startsWith('potion_') ||
      item.id === 'ev_fruit',
  );
}

const handleImgError = (e: React.SyntheticEvent<HTMLImageElement>): void => {
  applyLocalAssetFallback(e.currentTarget);
};

function computeActualQty(
  item: ItemDef,
  pet: SpriteInstance,
  requested: number,
  owned: number,
  evStat: StatKey,
  costumeBonus?: CostumeDef['bonus'],
): number {
  const cap = Math.max(1, Math.min(requested, owned));
  if (!supportsBatchQty(item)) return 1;
  if (item.evBoost) {
    const remTotal = Math.max(0, MAX_EV_TOTAL - getTotalEvs(pet.evs));
    const remStat = Math.max(0, MAX_EV_SINGLE - pet.evs[evStat]);
    const need = Math.ceil(Math.min(remTotal, remStat) / item.evBoost);
    return Math.max(0, Math.min(cap, need));
  }
  if (item.healHp || item.healRatio) {
    const maxHp = calcStats(pet, costumeBonus).hp;
    const missing = Math.max(0, maxHp - pet.hp);
    if (missing <= 0) return 0;
    const per = item.healRatio ? Math.round(maxHp * item.healRatio) : (item.healHp ?? 0);
    if (per <= 0) return 0;
    return Math.max(1, Math.min(cap, Math.ceil(missing / per)));
  }
  if (item.expAmount) {
    let lv = pet.level;
    let exp = pet.exp;
    let used = 0;
    while (used < cap && lv < MAX_LEVEL) {
      used += 1;
      exp += item.expAmount;
      while (lv < MAX_LEVEL && exp >= expForLevel(lv)) {
        exp -= expForLevel(lv);
        lv += 1;
      }
    }
    return used;
  }
  return 1;
}

/** Capture-phase Escape handler so nested sub-modals close strictly ONE layer (IME-safe) */
function useJ92Escape(onEscape: () => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onEscape();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onEscape]);
}

/** Authentic 2013 Sprite image renderer — supports all 35/71 filter-shiny species + CDN fallback + zero stale overlap! */
const SpriteArt: React.FC<{
  speciesId: string;
  isShiny?: boolean;
  maxSize: number;
  alt: string;
  className?: string;
  style?: React.CSSProperties;
  softShadow?: boolean;
}> = ({ speciesId, isShiny = false, maxSize, alt, className, style, softShadow = true }) => {
  const activeKey = `${speciesId}:${isShiny ? 1 : 0}`;
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const useTintFallback = isShiny && failedKey === activeKey;
  const src = assetUrl(getSpriteAssetPath(speciesId, isShiny && !useTintFallback));
  const shinyCss = getSpriteShinyFilter(speciesId, isShiny, useTintFallback);
  const shadow = softShadow ? 'drop-shadow(0 4px 8px rgba(0, 0, 0, 0.72))' : '';
  const filter = [shinyCss, shadow].filter(Boolean).join(' ') || undefined;

  return (
    <img
      key={`${activeKey}:${useTintFallback ? 'fb' : 'raw'}`}
      src={src}
      alt={alt}
      className={className}
      draggable={false}
      onError={(e) => {
        if (applyLocalAssetFallback(e.currentTarget)) return;
        if (isShiny && failedKey !== activeKey) setFailedKey(activeKey);
      }}
      style={{
        maxWidth: maxSize,
        maxHeight: maxSize,
        width: 'auto',
        height: 'auto',
        objectFit: 'contain',
        display: 'block',
        filter,
        ...style,
      }}
    />
  );
};

/** Subtle giant 92jlw triangular-clasp Pokéball emblem watermark behind pet stage (exact 7k7k_639207 detail) */
const StageBallWatermark: React.FC<{ size?: number; opacity?: number }> = ({
  size = 186,
  opacity = 0.068,
}) => (
  <svg
    aria-hidden="true"
    width={size}
    height={size}
    viewBox="0 0 200 200"
    style={{
      position: 'absolute',
      left: '50%',
      top: '47%',
      transform: 'translate(-50%, -50%)',
      opacity,
      pointerEvents: 'none',
    }}
  >
    <circle cx="100" cy="100" r="88" fill="none" stroke="#F6C88C" strokeWidth="14" />
    <path d="M14 100 H64 M136 100 H186" stroke="#F6C88C" strokeWidth="14" strokeLinecap="round" />
    <polygon points="100,60 134,122 66,122" fill="none" stroke="#F6C88C" strokeWidth="12" strokeLinejoin="round" />
    <circle cx="100" cy="100" r="56" fill="none" stroke="#F6C88C" strokeWidth="3" strokeDasharray="8 6" />
  </svg>
);

/** Small faint Pokéball watermark for empty dark-velvet storage cells */
const EmptyStoreBall: React.FC<{ size?: number }> = ({ size = 28 }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 64 64" style={{ opacity: 0.16, pointerEvents: 'none' }}>
    <circle cx="32" cy="32" r="26" fill="none" stroke="#D99B58" strokeWidth="4.2" />
    <line x1="6" y1="32" x2="22" y2="32" stroke="#D99B58" strokeWidth="4.2" />
    <line x1="42" y1="32" x2="58" y2="32" stroke="#D99B58" strokeWidth="4.2" />
    <polygon points="32,21 42,39 22,39" fill="none" stroke="#D99B58" strokeWidth="3.8" strokeLinejoin="round" />
  </svg>
);

/** Crisp vector close X inside .j92-close copper button */
const CloseXIcon: React.FC = () => (
  <svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16">
    <path
      d="M3 3 L13 13 M13 3 L3 13"
      stroke="#2A0B01"
      strokeWidth="4.4"
      strokeLinecap="round"
    />
    <path
      d="M3 3 L13 13 M13 3 L3 13"
      stroke="#FFF3D2"
      strokeWidth="2.4"
      strokeLinecap="round"
    />
  </svg>
);

/** Crisp circular double-arrow glyph matching 2013 slot #1 swap icon */
const SwapCycleIcon: React.FC<{ size?: number }> = ({ size = 12 }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 20 20">
    <path
      d="M15.5 6.5 A6.5 6.5 0 0 0 5.2 5.4 M4.5 13.5 A6.5 6.5 0 0 0 14.8 14.6"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
    />
    <polygon points="16.5,2.5 17.2,8.2 11.6,7.2" fill="currentColor" />
    <polygon points="3.5,17.5 2.8,11.8 8.4,12.8" fill="currentColor" />
  </svg>
);

/** Crisp chamfered hexagonal star-tier crest (matches bottom-left of 7k7k_639207) */
const HexStarTierCrest: React.FC<{
  metal: 'bronze' | 'silver' | 'gold';
  stars: 1 | 2 | 3;
  label?: string;
  size?: number;
}> = ({ metal, stars, label, size = 30 }) => {
  const uid = useId();
  const rimTop = metal === 'gold' ? '#FFF2A6' : metal === 'silver' ? '#F1F5F9' : '#F6BA8A';
  const rimBot = metal === 'gold' ? '#A16207' : metal === 'silver' ? '#475569' : '#6F330F';
  const coreTop = metal === 'gold' ? '#4B2805' : metal === 'silver' ? '#1E293B' : '#3B1908';
  const coreBot = metal === 'gold' ? '#1E0E02' : metal === 'silver' ? '#0F172A' : '#180802';
  const starFill = metal === 'gold' ? '#FDE047' : metal === 'silver' ? '#E2E8F0' : '#F59E56';

  const positions: ReadonlyArray<[number, number, number]> =
    stars === 1
      ? [[20, 20, 7.6]]
      : stars === 2
        ? [
            [14.2, 20.5, 5.4],
            [25.8, 20.5, 5.4],
          ]
        : [
            [20, 14, 4.6],
            [13.6, 24.4, 4.6],
            [26.4, 24.4, 4.6],
          ];

  const starPts = (cx: number, cy: number, r: number) => {
    const pts: string[] = [];
    for (let i = 0; i < 10; i++) {
      const ang = -Math.PI / 2 + (i * Math.PI) / 5;
      const rad = i % 2 === 0 ? r : r * 0.44;
      pts.push(`${(cx + Math.cos(ang) * rad).toFixed(1)},${(cy + Math.sin(ang) * rad).toFixed(1)}`);
    }
    return pts.join(' ');
  };

  return (
    <span
      title={`稀有星级：${label ?? `${metal} ${stars}星`}`}
      aria-label={`稀有星级 ${label ?? `${stars}星`}`}
      style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0, cursor: 'help' }}
    >
      <svg width={size} height={size} viewBox="0 0 40 40" style={{ filter: 'drop-shadow(0 2px 3px rgba(0,0,0,0.75))' }}>
        <defs>
          <linearGradient id={`hxr-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={rimTop} />
            <stop offset="100%" stopColor={rimBot} />
          </linearGradient>
          <linearGradient id={`hxc-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={coreTop} />
            <stop offset="100%" stopColor={coreBot} />
          </linearGradient>
        </defs>
        <polygon
          points="20,2 36,11 36,29 20,38 4,29 4,11"
          fill={`url(#hxr-${uid})`}
          stroke="#0A0201"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <polygon
          points="20,6.2 32.2,13.2 32.2,26.8 20,33.8 7.8,26.8 7.8,13.2"
          fill={`url(#hxc-${uid})`}
          stroke={rimTop}
          strokeWidth="0.9"
          strokeOpacity="0.65"
        />
        {positions.map(([cx, cy, r], i) => (
          <polygon
            key={i}
            points={starPts(cx, cy, r)}
            fill={starFill}
            stroke="#2B1202"
            strokeWidth="1"
            strokeLinejoin="round"
          />
        ))}
      </svg>
    </span>
  );
};

/** 6 crimson hand-crafted cel-shaded mini stat emblems from modal_13_pet_bag_radar_wuyang.png */
const RadarStatEmblem: React.FC<{ stat: StatKey; x: number; y: number }> = ({ stat, x, y }) => (
  <g transform={`translate(${x - 8}, ${y - 8})`}>
    {stat === 'hp' && (
      <path
        d="M8 14.2 C7.4 13.7 2 9.8 2 6 A3.3 3.3 0 0 1 8 4.1 A3.3 3.3 0 0 1 14 6 C14 9.8 8.6 13.7 8 14.2 Z"
        fill="#E52B23"
        stroke="#FFE0C2"
        strokeWidth="1.2"
      />
    )}
    {stat === 'atk' && (
      <g>
        <path
          d="M13.5 2.5 L6.5 9.5 L4.5 7.5 L11.5 2.5 Z"
          fill="#F03D2E"
          stroke="#FFE0C2"
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
        <path d="M3.2 8.8 L7.2 12.8 M2.5 13.5 L5.2 10.8" stroke="#FFE0C2" strokeWidth="1.8" strokeLinecap="round" />
      </g>
    )}
    {stat === 'def' && (
      <g>
        <circle cx="8" cy="8" r="5.6" fill="#D92E22" stroke="#FFE0C2" strokeWidth="1.2" />
        <line x1="8" y1="2.4" x2="8" y2="13.6" stroke="#FFE0C2" strokeWidth="1.2" />
        <line x1="2.4" y1="8" x2="13.6" y2="8" stroke="#FFE0C2" strokeWidth="1.2" />
        <circle cx="8" cy="8" r="1.8" fill="#FFE0C2" />
      </g>
    )}
    {stat === 'spatk' && (
      <g>
        <circle cx="8" cy="8.2" r="5.4" fill="#E02F24" stroke="#FFE0C2" strokeWidth="1.2" />
        <polygon points="8,4 9.3,6.8 12.3,7.1 10,9.1 10.7,12 8,10.5 5.3,12 6,9.1 3.7,7.1 6.7,6.8" fill="#FFE599" />
      </g>
    )}
    {stat === 'spdef' && (
      <g>
        <path
          d="M8 2.2 L13.2 4.3 V8.3 C13.2 11.4 10.8 13.4 8 14.3 C5.2 13.4 2.8 11.4 2.8 8.3 V4.3 Z"
          fill="#D92E22"
          stroke="#FFE0C2"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <polygon points="8,5.1 9,7.1 11.2,7.4 9.6,8.8 10,11 8,9.9 6,11 6.4,8.8 4.8,7.4 7,7.1" fill="#FFE599" />
      </g>
    )}
    {stat === 'spd' && (
      <path
        d="M2.5 11.2 C2.8 6.8 6.4 4.2 12.8 4.2 C10.6 6.2 9.4 7 12.2 7.2 C9.8 9 8.8 9.6 11.2 10.2 C8.4 12.2 4.6 12.8 2.5 11.2 Z"
        fill="#E53226"
        stroke="#FFE0C2"
        strokeWidth="1.15"
        strokeLinejoin="round"
      />
    )}
  </g>
);

/**
 * 1:1 2013 原版发光琥珀金外框 + 亮青能量六维雷达图 (exact match to modal_13_pet_bag_radar_wuyang.png)
 */
const Classic2013Radar: React.FC<{
  ratios: Record<StatKey, number>;
  values: Record<StatKey, number>;
  ivs: Record<StatKey, number>;
  evs: Record<StatKey, number>;
  hoveredStat: StatKey | null;
  onHoverStat: (k: StatKey | null) => void;
}> = ({ ratios, values, ivs, evs, hoveredStat, onHoverStat }) => {
  const uid = useId();
  const cx = 112;
  const cy = 109;
  const R = 56;
  // Exact vertex order from modal_13_pet_bag_radar_wuyang.png:
  // Top: HP, Top-Right: 特攻, Bot-Right: 特防, Bot: 速度, Bot-Left: 防御, Top-Left: 攻击
  const vertices: ReadonlyArray<{
    key: StatKey;
    label: string;
    angle: number;
    badgeX: number;
    badgeY: number;
    layout: 'top' | 'bottom' | 'left' | 'right';
  }> = [
    { key: 'hp', label: 'HP', angle: -90, badgeX: cx, badgeY: 22, layout: 'top' },
    { key: 'spatk', label: '特攻', angle: -30, badgeX: 193, badgeY: 71, layout: 'right' },
    { key: 'spdef', label: '特防', angle: 30, badgeX: 193, badgeY: 141, layout: 'right' },
    { key: 'spd', label: '速度', angle: 90, badgeX: cx, badgeY: 187, layout: 'bottom' },
    { key: 'def', label: '防御', angle: 150, badgeX: 31, badgeY: 141, layout: 'left' },
    { key: 'atk', label: '攻击', angle: 210, badgeX: 31, badgeY: 71, layout: 'left' },
  ];

  const pt = (angDeg: number, r: number): [number, number] => {
    const rad = (angDeg * Math.PI) / 180;
    return [cx + Math.cos(rad) * r, cy + Math.sin(rad) * r];
  };

  const outerHex = vertices.map((v) => pt(v.angle, R).map((n) => n.toFixed(1)).join(',')).join(' ');
  const innerHex = vertices.map((v) => pt(v.angle, R * 0.5).map((n) => n.toFixed(1)).join(',')).join(' ');
  const valueHex = vertices
    .map((v) => pt(v.angle, R * Math.max(0.2, Math.min(0.96, ratios[v.key]))).map((n) => n.toFixed(1)).join(','))
    .join(' ');

  return (
    <svg
      width="224"
      height="214"
      viewBox="0 0 224 214"
      role="img"
      aria-label="六维能力雷达图"
      style={{ display: 'block', overflow: 'visible', margin: '0 auto' }}
    >
      <defs>
        <filter id={`glow-${uid}`} x="-35%" y="-35%" width="170%" height="170%">
          <feGaussianBlur stdDeviation="2.6" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <radialGradient id={`cyan-${uid}`} cx="50%" cy="48%" r="58%">
          <stop offset="0%" stopColor="#6CE2FF" stopOpacity="0.46" />
          <stop offset="65%" stopColor="#0D7DE5" stopOpacity="0.68" />
          <stop offset="100%" stopColor="#084B9E" stopOpacity="0.78" />
        </radialGradient>
        <linearGradient id={`chip-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#F5BD47" />
          <stop offset="100%" stopColor="#B86B10" />
        </linearGradient>
      </defs>

      {/* Dark subtle interior hex */}
      <polygon points={outerHex} fill="rgba(16, 4, 1, 0.58)" />
      {/* Inner reference ring */}
      <polygon points={innerHex} fill="none" stroke="rgba(255, 206, 98, 0.25)" strokeWidth="1" />

      {/* 6 glowing radial spokes */}
      {vertices.map((v) => {
        const [vx, vy] = pt(v.angle, R);
        return (
          <line
            key={`sp-${v.key}`}
            x1={cx}
            y1={cy}
            x2={vx}
            y2={vy}
            stroke="#FFDF78"
            strokeOpacity="0.75"
            strokeWidth="1.4"
          />
        );
      })}

      {/* Outer neon-gold glowing hexagonal frame */}
      <polygon
        points={outerHex}
        fill="none"
        stroke="#FFE066"
        strokeWidth="2.4"
        strokeLinejoin="round"
        filter={`url(#glow-${uid})`}
      />

      {/* Glowing electric-cyan stat fill polygon */}
      <polygon
        points={valueHex}
        fill={`url(#cyan-${uid})`}
        stroke="#70E5FF"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />

      {/* Center soft star highlight */}
      <circle cx={cx} cy={cy} r="2.2" fill="#E0F7FF" opacity="0.85" />

      {/* Interactive vertex dots */}
      {vertices.map((v) => {
        const [vx, vy] = pt(v.angle, R * Math.max(0.2, Math.min(0.96, ratios[v.key])));
        const isH = hoveredStat === v.key;
        return (
          <circle
            key={`dot-${v.key}`}
            cx={vx}
            cy={vy}
            r={isH ? 3.8 : 2.1}
            fill={isH ? '#FFF799' : '#B8F2FF'}
            stroke="#064E7A"
            strokeWidth="0.9"
          />
        );
      })}

      {/* 6 iconic 2013 stat badges + amber label pills + crisp cream numbers */}
      {vertices.map((v) => {
        const isH = hoveredStat === v.key;
        const tip = `${v.label}: ${values[v.key]}（天赋 ${ivs[v.key]}/${MAX_IV} · 努力 ${evs[v.key]}/${MAX_EV_SINGLE}）`;
        if (v.layout === 'top') {
          return (
            <g
              key={v.key}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => onHoverStat(v.key)}
              onMouseLeave={() => onHoverStat(null)}
            >
              <title>{tip}</title>
              <RadarStatEmblem stat="hp" x={cx} y={13} />
              <rect
                x={cx - 17}
                y={24}
                width="34"
                height="16"
                rx="3"
                fill={`url(#chip-${uid})`}
                stroke={isH ? '#FFF799' : '#421A02'}
                strokeWidth={isH ? 1.6 : 1.1}
              />
              <text x={cx} y={35.5} textAnchor="middle" fill="#2A0E02" fontSize="10.5" fontWeight="900">
                HP
              </text>
              <text
                x={cx + 22}
                y={36}
                textAnchor="start"
                fill={isH ? '#FFF799' : '#FCECD2'}
                fontSize="12"
                fontWeight="900"
                className="tabular"
              >
                {values.hp}
              </text>
            </g>
          );
        }
        if (v.layout === 'bottom') {
          return (
            <g
              key={v.key}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => onHoverStat(v.key)}
              onMouseLeave={() => onHoverStat(null)}
            >
              <title>{tip}</title>
              <RadarStatEmblem stat="spd" x={cx} y={180} />
              <rect
                x={cx - 17}
                y={191}
                width="34"
                height="16"
                rx="3"
                fill={`url(#chip-${uid})`}
                stroke={isH ? '#FFF799' : '#421A02'}
                strokeWidth={isH ? 1.6 : 1.1}
              />
              <text x={cx} y={202.5} textAnchor="middle" fill="#2A0E02" fontSize="10.5" fontWeight="900">
                速度
              </text>
              <text
                x={cx + 22}
                y={203}
                textAnchor="start"
                fill={isH ? '#FFF799' : '#FCECD2'}
                fontSize="12"
                fontWeight="900"
                className="tabular"
              >
                {values.spd}
              </text>
            </g>
          );
        }
        return (
          <g
            key={v.key}
            style={{ cursor: 'pointer' }}
            onMouseEnter={() => onHoverStat(v.key)}
            onMouseLeave={() => onHoverStat(null)}
          >
            <title>{tip}</title>
            <RadarStatEmblem stat={v.key} x={v.badgeX} y={v.badgeY - 12} />
            <rect
              x={v.badgeX - 18}
              y={v.badgeY - 1}
              width="36"
              height="16"
              rx="3"
              fill={`url(#chip-${uid})`}
              stroke={isH ? '#FFF799' : '#421A02'}
              strokeWidth={isH ? 1.6 : 1.1}
            />
            <text x={v.badgeX} y={v.badgeY + 10.5} textAnchor="middle" fill="#2A0E02" fontSize="10.5" fontWeight="900">
              {v.label}
            </text>
            <text
              x={v.badgeX}
              y={v.badgeY + 29}
              textAnchor="middle"
              fill={isH ? '#FFF799' : '#FCECD2'}
              fontSize="12"
              fontWeight="900"
              className="tabular"
            >
              {values[v.key]}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

/** Beveled octagonal full-color element skill card (exact match to modal_10b & ref_skill_swap_07) */
const OctSkillCard: React.FC<{
  skillId: string;
  curPp?: number;
  selected?: boolean;
  dimmed?: boolean;
  badgeText?: string;
  height?: number;
  onClick?: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}> = ({
  skillId,
  curPp,
  selected = false,
  dimmed = false,
  badgeText,
  height = 55,
  onClick,
  onMouseEnter,
  onMouseLeave,
}) => {
  const sk = getSkill(skillId);
  const tm = TYPE_META[sk.type];
  const ppNow = curPp ?? sk.pp;
  const powerStr = sk.power > 0 ? String(sk.power) : '-';

  return (
    <div
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      className={`j92-skill-oct-wrap ${selected ? 'is-selected' : ''}`}
      style={{
        height,
        opacity: dimmed ? 0.56 : 1,
        outline: 'none',
      }}
    >
      <div
        className="j92-skill-oct"
        style={{
          background: `linear-gradient(180deg, ${tm.highlight} 0%, ${tm.bg} 42%, ${tm.border} 100%)`,
        }}
      >
        {/* Left element circular crest + 物理/特殊/变化 label */}
        <div
          style={{
            width: 34,
            flexShrink: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 1.5,
            position: 'relative',
            zIndex: 1,
          }}
        >
          <span
            className="j92-stroke-sm"
            style={{
              width: 26,
              height: 26,
              borderRadius: '50%',
              background: 'rgba(20, 6, 2, 0.36)',
              border: '1.3px solid rgba(255, 245, 224, 0.78)',
              color: '#FFFFFF',
              fontSize: 13.5,
              fontWeight: 900,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              lineHeight: 1,
            }}
          >
            {tm.short}
          </span>
          <span
            className="j92-stroke-sm"
            style={{
              fontSize: 9.5,
              fontWeight: 900,
              color: '#FFF4DC',
              lineHeight: 1,
            }}
          >
            {sk.category}
          </span>
        </div>

        {/* Right skill name + 威力 + PP */}
        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            gap: 1,
            position: 'relative',
            zIndex: 1,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
            <span
              className="j92-stroke-sm"
              style={{
                fontSize: 12.5,
                fontWeight: 900,
                color: '#FFFFFF',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                lineHeight: 1.15,
              }}
            >
              {sk.name}
            </span>
            {badgeText && (
              <span
                style={{
                  fontSize: 9,
                  fontWeight: 900,
                  padding: '0 4px',
                  borderRadius: 2,
                  background: 'rgba(16, 4, 1, 0.72)',
                  color: '#FDE68A',
                  border: '0.8px solid rgba(253, 224, 71, 0.5)',
                  flexShrink: 0,
                }}
              >
                {badgeText}
              </span>
            )}
          </div>
          <div
            className="tabular j92-stroke-sm"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              fontSize: 10.5,
              fontWeight: 900,
              color: '#FFF2CE',
              lineHeight: 1.15,
            }}
          >
            <span>威力</span>
            <span style={{ color: '#FFFFFF' }}>{powerStr}</span>
          </div>
          <div
            className="tabular j92-stroke-sm"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              fontSize: 10.5,
              fontWeight: 900,
              color: ppNow === 0 ? '#FCA5A5' : '#FFECC4',
              lineHeight: 1.15,
            }}
          >
            <span>P P</span>
            <span style={{ color: ppNow === 0 ? '#FCA5A5' : '#FFFFFF' }}>
              {ppNow}/{sk.pp}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

/** Six-star achievement breakdown (matches modal_01_pet_bag_hd_243021.png!) */
interface SixStarItem {
  key: string;
  label: string;
  lit: boolean;
  rule: string;
}

function evaluateSixStars(pet: SpriteInstance): SixStarItem[] {
  const sp = getSpecies(pet.speciesId);
  const avgIv = Math.floor(
    (pet.ivs.hp + pet.ivs.atk + pet.ivs.def + pet.ivs.spatk + pet.ivs.spdef + pet.ivs.spd) / 6,
  );
  const totalEv = getTotalEvs(pet.evs);
  const charmCount = pet.charms.filter(Boolean).length;
  const nat = getNature(pet.nature);
  const starOk = sp.starTier.metal === 'gold';
  return [
    {
      key: 'lv',
      label: '等级',
      lit: pet.level >= 80,
      rule: pet.level >= 80 ? `等级星星已达成（Lv.${pet.level}）` : `需 Lv.80 点亮（当前 Lv.${pet.level}）`,
    },
    {
      key: 'star',
      label: '星级',
      lit: starOk,
      rule: starOk ? `已达${sp.starTier.label}稀有度` : `需黄金1星（当前${sp.starTier.label}）`,
    },
    {
      key: 'iv',
      label: '天赋',
      lit: avgIv >= 26,
      rule: avgIv >= 26 ? `均天赋达标（${avgIv}/31）` : `均天赋需 26（当前 ${avgIv}/31）`,
    },
    {
      key: 'ev',
      label: '努力值',
      lit: totalEv >= 255,
      rule: totalEv >= 255 ? `总努力达标（${totalEv}/${MAX_EV_TOTAL}）` : `总努力需 255（当前 ${totalEv}/${MAX_EV_TOTAL}）`,
    },
    {
      key: 'charm',
      label: '护符',
      lit: charmCount >= 4,
      rule: charmCount >= 4 ? `已装配 ${charmCount}/6 枚护符` : `需装配 4 枚护符（当前 ${charmCount}/6）`,
    },
    {
      key: 'nature',
      label: '性格',
      lit: nat.tier >= 2,
      rule: nat.tier >= 2 ? `已培育 ${formatNatureDisplay(nat.name)}` : `需Ⅱ阶及以上性格（当前 ${nat.name}）`,
    },
  ];
}

/** 2013 Dark-Mahogany In-place Level-Up Overlay (matches orig_victory_and_items.jpg #15) */
interface PartyLevelUpData {
  petName: string;
  displaySpeciesId: string;
  isShiny: boolean;
  expGained: number;
  gain: LevelUpGain;
}

const PartyLevelUpOverlay: React.FC<{ data: PartyLevelUpData; onClose: () => void }> = ({
  data,
  onClose,
}) => {
  const { petName, displaySpeciesId, isShiny, expGained, gain } = data;
  const lvDiff = Math.max(1, gain.toLevel - gain.fromLevel);

  return (
    <div
      role="dialog"
      aria-label={`${petName} 升级`}
      onClick={onClose}
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 45,
        background: 'rgba(8, 2, 0, 0.72)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 410,
          padding: '14px 18px',
          background: 'linear-gradient(180deg, #160501 0%, #3A1003 55%, #5C1A05 100%)',
          border: '2px solid #E5A042',
          boxShadow: '0 0 0 2px #090201, 0 10px 26px rgba(0, 0, 0, 0.85)',
          borderRadius: 4,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span className="j92-stroke-gold" style={{ fontSize: 16, fontWeight: 900, color: '#FFE57F' }}>
            {petName} 升级啦！ Lv.{gain.fromLevel} → Lv.{gain.toLevel}
          </span>
          <span
            className="tabular"
            style={{
              fontSize: 10.5,
              fontWeight: 900,
              padding: '1px 7px',
              borderRadius: 3,
              background: '#0C4A6E',
              border: '1px solid #38BDF8',
              color: '#BAE6FD',
            }}
          >
            {expGained > 0 ? `经验 +${expGained.toLocaleString()}` : `大餐 +${lvDiff} 级`}
          </span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '126px 1fr', gap: 12, alignItems: 'center' }}>
          <div style={{ position: 'relative', height: 126, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
            <div className={isShiny ? 'j92-pedestal-rainbow' : 'j92-pedestal-classic'} style={{ width: 112, height: 24 }} />
            <div style={{ position: 'relative', zIndex: 2, marginBottom: 8 }}>
              <SpriteArt speciesId={displaySpeciesId} isShiny={isShiny} maxSize={114} alt={petName} />
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {STAT_META.map((sm) => {
              const after = gain.after[sm.key];
              const delta = gain.delta[sm.key];
              return (
                <div
                  key={sm.key}
                  className="tabular"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    height: 20,
                    padding: '0 8px 0 0',
                    background: 'rgba(14, 4, 1, 0.72)',
                    borderBottom: '1px solid #B86E22',
                  }}
                >
                  <span
                    style={{
                      width: 48,
                      height: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 10.5,
                      fontWeight: 900,
                      color: '#2B0E02',
                      background: 'linear-gradient(180deg, #F6C352 0%, #C47A12 100%)',
                      clipPath: 'polygon(0 0, 82% 0, 100% 100%, 0 100%)',
                      paddingRight: 6,
                    }}
                  >
                    {sm.label}
                  </span>
                  <span style={{ fontSize: 11.5, fontWeight: 900, color: '#FFF4DC' }}>
                    {after}
                    {delta > 0 && <span style={{ color: '#7EFF4A', marginLeft: 5 }}>+{delta}</span>}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {gain.newlyLearnedSkillIds.length > 0 && (
          <div
            style={{
              padding: '4px 10px',
              background: 'linear-gradient(90deg, rgba(14,116,144,0.6), rgba(3,105,161,0.3))',
              border: '1px solid #38BDF8',
              borderRadius: 3,
              fontSize: 11,
              fontWeight: 900,
              color: '#E0F2FE',
              textAlign: 'center',
            }}
          >
            学会新招式：{gain.newlyLearnedSkillIds.map((sid: string) => `【${getSkill(sid).name}】`).join(' ')}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <button type="button" className="j92bag-btn j92bag-btn--gold j92-stroke-gold" onClick={onClose} style={{ minWidth: 104 }}>
            确 定
          </button>
        </div>
      </div>
    </div>
  );
};

/** Reusable 2013 slanted metallic party strip (used in both PartyModal & SpriteStorageModal) */
const PartyStripRow: React.FC<{
  inst: SpriteInstance | null;
  idx: number;
  maxHp: number;
  isActive: boolean;
  isLead: boolean;
  isDragging: boolean;
  isDropTarget: boolean;
  isSwapSource: boolean;
  canDrag: boolean;
  onSelect: () => void;
  onStartSwap: () => void;
  onDragStart: (e: React.DragEvent) => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  onHoverTip?: (show: boolean) => void;
}> = ({
  inst,
  idx,
  maxHp,
  isActive,
  isLead,
  isDragging,
  isDropTarget,
  isSwapSource,
  canDrag,
  onSelect,
  onStartSwap,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  onHoverTip,
}) => {
  if (!inst) {
    return (
      <div className="j92-pet-slot" style={{ cursor: 'default' }}>
        <div
          className="j92-pet-bar"
          style={{
            background: 'rgba(22, 6, 1, 0.56)',
            border: '1.2px dashed rgba(154, 92, 42, 0.45)',
            boxShadow: 'none',
            paddingLeft: 44,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <span style={{ fontSize: 10.5, fontWeight: 700, color: '#7D5132' }}>空出战位 {idx + 1}</span>
        </div>
        <img
          src={assetUrl(UI_ICON.ball)}
          alt=""
          aria-hidden="true"
          onError={handleImgError}
          className="j92-pet-ball"
          style={{ opacity: 0.22, filter: 'grayscale(1)' }}
        />
      </div>
    );
  }

  const dispId = getDisplaySpeciesId(inst);
  const name = spriteName(inst);
  const fainted = inst.hp <= 0;
  const hpPct = Math.max(0, Math.min(100, Math.round((inst.hp / Math.max(1, maxHp)) * 100)));

  return (
    <div
      role="button"
      tabIndex={0}
      draggable={canDrag}
      data-party-slot={idx}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      onMouseEnter={() => onHoverTip?.(true)}
      onMouseLeave={() => onHoverTip?.(false)}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      className={[
        'j92-pet-slot',
        isActive ? 'is-active' : '',
        isLead ? 'is-lead' : '',
        fainted ? 'is-fainted' : '',
        isDragging ? 'is-dragging' : '',
        isDropTarget ? 'is-drop-target' : '',
        isSwapSource ? 'is-swap-source' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="j92-pet-bar">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4, paddingRight: 8 }}>
          <span
            className={isActive ? '' : 'j92-stroke-sm'}
            style={{
              fontSize: 12,
              fontWeight: 900,
              color: isActive ? '#240A01' : fainted ? '#B5A296' : '#FFF1D2',
              textShadow: isActive ? '0 0.8px 0 rgba(255,255,255,0.65)' : undefined,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              lineHeight: 1.15,
            }}
          >
            {name}
          </span>
          <span
            aria-label={inst.gender === 'M' ? '雄性' : '雌性'}
            className="j92-stroke-sm"
            style={{
              fontSize: 11.5,
              fontWeight: 900,
              lineHeight: 1,
              color: inst.gender === 'M' ? '#5DD7FF' : '#FF7AB8',
              flexShrink: 0,
            }}
          >
            {inst.gender === 'M' ? '♂' : '♀'}
          </span>
        </div>

        <div className="j92-hp-track">
          <div className="j92-hp-fill" style={{ width: `${hpPct}%`, background: getHpBarFill(inst.hp, maxHp) }} />
          <span className="j92-hp-text tabular j92-stroke-sm">
            {inst.hp}/{maxHp}
          </span>
        </div>
      </div>

      {/* Iconic 2013 crimson-gold 92jlw Pokéball */}
      <img
        src={assetUrl(UI_ICON.ball)}
        alt=""
        aria-hidden="true"
        draggable={false}
        onError={handleImgError}
        className="j92-pet-ball"
      />

      {/* Zoomed breaking-out portrait */}
      <div className="j92-pet-portrait">
        <SpriteArt speciesId={dispId} isShiny={inst.isShiny} maxSize={56} alt={name} softShadow={false} />
      </div>

      {/* Bold white-on-black outlined Lv. badge */}
      <span className="j92-pet-lv tabular j92-stroke">Lv.{inst.level}</span>

      {/* Authentic 2013 orange circular swap handle (supports tap-to-swap on mobile/trackpad too!) */}
      {canDrag && (
        <button
          type="button"
          className="j92-swap-btn"
          aria-label={`调换${name}顺序`}
          title="拖动或点击调换出战顺序"
          onClick={(e) => {
            e.stopPropagation();
            onStartSwap();
          }}
        >
          <SwapCycleIcon size={12} />
        </button>
      )}
    </div>
  );
};

/* ============================================================================
 * 1:1 2013 暗檀双矩阵「精灵仓库」浮窗（左 6 宠斜切条拖拽 + 右 5×3 深绒发光卡册）
 * ============================================================================ */
export const SpriteStorageModal: React.FC<SpriteStorageModalProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  onReleasePet,
}) => {
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<ElementType | 'ALL'>('ALL');
  const [page, setPage] = useState(1);
  const [activePartyIdx, setActivePartyIdx] = useState(() => {
    const firstNonStarter = save.party.findIndex((p) => !p.isStarter);
    return firstNonStarter >= 0 ? firstNonStarter : 0;
  });
  const [selectedRef, setSelectedRef] = useState<{ zone: 'party' | 'storage'; uid: string }>(() =>
    save.storage[0]
      ? { zone: 'storage', uid: save.storage[0].uid }
      : { zone: 'party', uid: save.party[0]?.uid ?? '' },
  );
  const [dragItem, setDragItem] = useState<{ zone: 'party' | 'storage'; idx?: number; uid: string } | null>(null);
  const [dropPartyIdx, setDropPartyIdx] = useState<number | null>(null);
  const [swapAnchorIdx, setSwapAnchorIdx] = useState<number | null>(null);
  const [pendingRelease, setPendingRelease] = useState<SpriteInstance | null>(null);

  // Layered Escape: release confirmation -> swap selection -> close storage back to bag
  useJ92Escape(() => {
    if (pendingRelease) {
      setPendingRelease(null);
    } else if (swapAnchorIdx !== null) {
      setSwapAnchorIdx(null);
    } else {
      onClose();
    }
  });

  const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
  const releasedTotal = save.v3?.releasedCount ?? 0;

  const filteredStorage = useMemo(() => {
    const q = query.trim().toLowerCase();
    return save.storage.filter((inst) => {
      const sp = getSpecies(inst.speciesId);
      if (typeFilter !== 'ALL' && !sp.types.includes(typeFilter)) return false;
      if (!q) return true;
      return (
        sp.name.toLowerCase().includes(q) ||
        (inst.nickname ?? '').toLowerCase().includes(q) ||
        String(sp.dexId).includes(q)
      );
    });
  }, [save.storage, query, typeFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredStorage.length / STORAGE_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStorage = filteredStorage.slice(
    (safePage - 1) * STORAGE_PAGE_SIZE,
    safePage * STORAGE_PAGE_SIZE,
  );

  useEffect(() => {
    setPage(1);
  }, [query, typeFilter]);

  const selectedPet = useMemo(() => {
    if (selectedRef.zone === 'storage') {
      const hit = save.storage.find((s) => s.uid === selectedRef.uid);
      if (hit) return { zone: 'storage' as const, inst: hit };
    } else {
      const hit = save.party.find((p) => p.uid === selectedRef.uid);
      if (hit) return { zone: 'party' as const, inst: hit };
    }
    if (save.storage[0]) return { zone: 'storage' as const, inst: save.storage[0] };
    if (save.party[0]) return { zone: 'party' as const, inst: save.party[0] };
    return null;
  }, [save.party, save.storage, selectedRef]);

  const safePartyIdx = Math.max(0, Math.min(Math.max(0, save.party.length - 1), activePartyIdx));
  const anchorPartyPet = save.party[safePartyIdx] ?? null;
  const extraTypeSelected = typeFilter !== 'ALL' && !QUICK_STORAGE_TYPES.includes(typeFilter);

  const swapPartySlots = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    if (fromIdx >= save.party.length || toIdx >= save.party.length) return;
    const aName = spriteName(save.party[fromIdx]);
    const bName = spriteName(save.party[toIdx]);
    onUpdateSave((prev) => {
      const next = cloneSave(prev);
      if (fromIdx >= next.party.length || toIdx >= next.party.length) return prev;
      const tmp = next.party[fromIdx];
      next.party[fromIdx] = next.party[toIdx];
      next.party[toIdx] = tmp;
      if (fromIdx === 0 || toIdx === 0) {
        next.followUid = next.party[0].uid;
      }
      return next;
    });
    setActivePartyIdx(toIdx);
    setSwapAnchorIdx(null);
    audio.playSfx('click');
    onToast(
      toIdx === 0 || fromIdx === 0
        ? `已将「${aName}」与「${bName}」调换位置，首位伙伴将跟随出战！`
        : `已将「${aName}」与「${bName}」调换位置！`,
    );
  };

  const handleWithdraw = (uid: string) => {
    if (save.party.length >= MAX_PARTY_SIZE) {
      audio.playSfx('errorBuzz');
      onToast(`随身队伍已满 ${MAX_PARTY_SIZE} 只，请点「与 ${safePartyIdx + 1} 号位互换」或直接拖到左侧非初始位！`);
      return;
    }
    const target = save.storage.find((s) => s.uid === uid);
    if (!target) return;
    const nm = spriteName(target);
    onUpdateSave((prev) => {
      if (prev.party.length >= MAX_PARTY_SIZE) return prev;
      const next = cloneSave(prev);
      const idx = next.storage.findIndex((s) => s.uid === uid);
      if (idx === -1) return prev;
      const [pulled] = next.storage.splice(idx, 1);
      next.party.push(pulled);
      return next;
    });
    setSelectedRef({ zone: 'party', uid });
    setActivePartyIdx(save.party.length);
    setPendingRelease(null);
    audio.playSfx('ballOpen');
    onToast(`「${nm}」已加入随身队伍！`);
  };

  const swapStorageIntoPartySlot = (storageUid: string, targetPartyIdx: number) => {
    const sPet = save.storage.find((s) => s.uid === storageUid);
    const pPet = save.party[targetPartyIdx];
    if (!sPet) return;
    if (!pPet) {
      handleWithdraw(storageUid);
      return;
    }
    if (pPet.isStarter) {
      audio.playSfx('heartPop');
      onToast(`「${spriteName(pPet)}」是你的初始伙伴，不能换回仓库哦！请点选其他出战位。`);
      return;
    }
    const sName = spriteName(sPet);
    const pName = spriteName(pPet);
    onUpdateSave((prev) => {
      const next = cloneSave(prev);
      const sIdx = next.storage.findIndex((s) => s.uid === storageUid);
      if (sIdx === -1 || targetPartyIdx < 0 || targetPartyIdx >= next.party.length) return prev;
      if (next.party[targetPartyIdx].isStarter) return prev;
      const outgoing = next.party[targetPartyIdx];
      const incoming = next.storage[sIdx];
      next.party[targetPartyIdx] = incoming;
      next.storage[sIdx] = outgoing;
      if (targetPartyIdx === 0 || next.followUid === outgoing.uid) {
        next.followUid = next.party[0].uid;
      }
      return next;
    });
    setSelectedRef({ zone: 'party', uid: storageUid });
    setActivePartyIdx(targetPartyIdx);
    setPendingRelease(null);
    audio.playSfx('ballOpen');
    onToast(`「${sName}」已上阵，与「${pName}」完成互换！`);
  };

  const handleDeposit = (uid: string) => {
    const pPet = save.party.find((p) => p.uid === uid);
    if (!pPet) return;
    const nm = spriteName(pPet);
    if (pPet.isStarter) {
      audio.playSfx('heartPop');
      onToast(`「${nm}」是你的初始伙伴，舍不得离开你哦！`);
      return;
    }
    const chk = canMoveToStorage(pPet, save.party);
    if (!chk.ok) {
      audio.playSfx('errorBuzz');
      onToast(chk.reason ?? '随身队伍至少留 1 只伙伴！');
      return;
    }
    onUpdateSave((prev) => {
      const next = cloneSave(prev);
      const idx = next.party.findIndex((p) => p.uid === uid);
      if (idx === -1 || next.party.length <= 1 || next.party[idx].isStarter) return prev;
      const [moved] = next.party.splice(idx, 1);
      next.storage.unshift(moved);
      if (next.followUid === moved.uid) {
        next.followUid = next.party[0].uid;
      }
      return next;
    });
    setSelectedRef({ zone: 'storage', uid });
    setPendingRelease(null);
    audio.playSfx('click');
    onToast(`「${nm}」已放回精灵仓库。`);
  };

  const requestRelease = (inst: SpriteInstance) => {
    if (inst.isStarter) {
      audio.playSfx('heartPop');
      onToast(`「${spriteName(inst)}」是你的初始伙伴，受永久保护！`);
      return;
    }
    if (save.party.some((p) => p.uid === inst.uid) && save.party.length <= 1) {
      audio.playSfx('errorBuzz');
      onToast('随身队伍至少要留 1 只伙伴！');
      return;
    }
    audio.playSfx('click');
    setPendingRelease(inst);
  };

  const confirmRelease = () => {
    if (!pendingRelease) return;
    const target = pendingRelease;
    const nm = spriteName(target);
    if (onReleasePet) {
      onReleasePet(target.uid);
    } else {
      onUpdateSave((prev) => {
        const next = ensureV3State(cloneSave(prev));
        const pIdx = next.party.findIndex((p) => p.uid === target.uid);
        if (pIdx !== -1) {
          if (next.party.length <= 1 || next.party[pIdx].isStarter) return prev;
          next.party.splice(pIdx, 1);
          if (next.followUid === target.uid && next.party[0]) {
            next.followUid = next.party[0].uid;
          }
        } else {
          const sIdx = next.storage.findIndex((s) => s.uid === target.uid);
          if (sIdx === -1 || next.storage[sIdx].isStarter) return prev;
          next.storage.splice(sIdx, 1);
        }
        next.v3.releasedCount = (next.v3.releasedCount ?? 0) + 1;
        return next;
      });
    }
    setPendingRelease(null);
    audio.playSfx('heartPop');
    onToast(`爱心放生了「${nm}」，全队永久 +1 战力（累计 +${releasedTotal + 1}）！`);
  };

  const W = 718;
  const H = 392;
  const LEFT_W = 232;
  const isFilteredEmpty = filteredStorage.length === 0 && (query.trim().length > 0 || typeFilter !== 'ALL');

  return (
    <div
      className="j92-backdrop j92-backdrop--storage"
      role="dialog"
      aria-modal="true"
      aria-label="精灵仓库"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="j92bag-shell j92-modal-box" data-modal="storage" style={{ width: W, height: H }}>
        <div
          className="j92-surface"
          style={{
            clipPath: 'polygon(20px 0, 100% 0, 100% 100%, 0 100%, 0 20px)',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {/* Top compact mahogany title bar */}
          <div
            style={{
              height: 34,
              flexShrink: 0,
              padding: '0 26px 0 24px',
              background: 'linear-gradient(180deg, #521E08 0%, #2D0E03 100%)',
              borderBottom: '1.6px solid #C88446',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <img
                src={assetUrl(UI_ICON.storage)}
                alt=""
                aria-hidden="true"
                onError={handleImgError}
                style={{ width: 22, height: 22, objectFit: 'contain' }}
              />
              <span className="j92-stroke-gold" style={{ fontSize: 14, fontWeight: 900, color: '#FFE499', letterSpacing: '0.06em' }}>
                精灵仓库
              </span>
              <span
                className="tabular"
                title="每放生 1 只非初始精灵，全队永久 +1 战力"
                style={{
                  fontSize: 10,
                  fontWeight: 800,
                  padding: '1px 7px',
                  borderRadius: 99,
                  background: 'rgba(136, 19, 55, 0.55)',
                  border: '1px solid #F472B6',
                  color: '#FBCFE8',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                }}
              >
                <img
                  src={assetUrl(UI_ICON.heart)}
                  alt=""
                  aria-hidden="true"
                  onError={handleImgError}
                  style={{ width: 11, height: 11 }}
                />
                爱心祝福 +{releasedTotal} 战力
              </span>
            </div>

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span
                className="tabular"
                style={{
                  fontSize: 10.5,
                  fontWeight: 800,
                  color: '#F5D4A0',
                  padding: '1px 8px',
                  borderRadius: 2,
                  background: 'rgba(14, 4, 1, 0.72)',
                  border: '1px solid #8A4D22',
                }}
              >
                队伍 {save.party.length}/{MAX_PARTY_SIZE} · 仓库 {save.storage.length}
              </span>
              <button
                type="button"
                className="j92bag-btn j92bag-btn--copper"
                onClick={onClose}
                style={{ height: 21, padding: '0 8px', fontSize: 10.5 }}
              >
                返回背包
              </button>
            </div>
          </div>

          {/* Dual-matrix body */}
          <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: `${LEFT_W}px 1fr` }}>
            {/* Left column: 6 slanted 2013 party strips */}
            <div
              style={{
                borderRight: '1.6px solid #C88446',
                padding: '7px 11px 8px 8px',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                background: 'linear-gradient(180deg, rgba(12,3,1,0.5) 0%, rgba(46,12,2,0.35) 100%)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 12, marginBottom: 1 }}>
                <span style={{ fontSize: 10.5, fontWeight: 900, color: '#F6CC88' }}>随身出战队伍</span>
                <span style={{ fontSize: 9.5, fontWeight: 700, color: '#B8895C' }}>
                  {swapAnchorIdx !== null ? '点目标位互换' : '拖拽调序/互换'}
                </span>
              </div>

              {Array.from({ length: MAX_PARTY_SIZE }).map((_, idx) => {
                const inst = save.party[idx] ?? null;
                const maxHp = inst ? calcStats(inst, costumeBonus).hp : 1;
                const isSelected = Boolean(inst && selectedPet?.zone === 'party' && selectedPet.inst.uid === inst.uid);
                const isAnchor = Boolean(inst && selectedPet?.zone === 'storage' && safePartyIdx === idx);
                return (
                  <PartyStripRow
                    key={inst?.uid ?? `st-empty-${idx}`}
                    inst={inst}
                    idx={idx}
                    maxHp={maxHp}
                    isActive={isSelected || isAnchor}
                    isLead={idx === 0}
                    isDragging={dragItem?.zone === 'party' && dragItem.idx === idx}
                    isDropTarget={dropPartyIdx === idx}
                    isSwapSource={swapAnchorIdx === idx}
                    canDrag={Boolean(inst && save.party.length > 1)}
                    onSelect={() => {
                      if (!inst) return;
                      if (swapAnchorIdx !== null) {
                        if (swapAnchorIdx === idx) setSwapAnchorIdx(null);
                        else swapPartySlots(swapAnchorIdx, idx);
                        return;
                      }
                      audio.playSfx('click');
                      setActivePartyIdx(idx);
                      setSelectedRef({ zone: 'party', uid: inst.uid });
                      setPendingRelease(null);
                    }}
                    onStartSwap={() => {
                      if (!inst) return;
                      audio.playSfx('click');
                      if (swapAnchorIdx === idx) {
                        setSwapAnchorIdx(null);
                        return;
                      }
                      if (swapAnchorIdx !== null) {
                        swapPartySlots(swapAnchorIdx, idx);
                        return;
                      }
                      setSwapAnchorIdx(idx);
                      onToast(`已选中「${spriteName(inst)}」，再点另一只即可互换！`);
                    }}
                    onDragStart={(e) => {
                      if (!inst) return;
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', `party:${idx}`);
                      setDragItem({ zone: 'party', idx, uid: inst.uid });
                    }}
                    onDragOver={(e) => {
                      const hasData = Boolean(dragItem) || Boolean(e.dataTransfer?.types?.length);
                      if (!hasData) return;
                      if (dragItem?.zone === 'party' && dragItem.idx === idx) return;
                      e.preventDefault();
                      setDropPartyIdx(idx);
                    }}
                    onDragLeave={() => setDropPartyIdx((cur) => (cur === idx ? null : cur))}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDropPartyIdx(null);
                      let payload = dragItem;
                      if (!payload) {
                        const raw = e.dataTransfer?.getData('text/plain') || '';
                        if (raw.startsWith('party:')) {
                          const from = Number(raw.slice(6));
                          if (Number.isInteger(from) && save.party[from]) {
                            payload = { zone: 'party', idx: from, uid: save.party[from].uid };
                          }
                        } else if (raw.startsWith('storage:')) {
                          payload = { zone: 'storage', uid: raw.slice(8) };
                        }
                      }
                      if (!payload) return;
                      if (payload.zone === 'party' && payload.idx !== undefined) {
                        swapPartySlots(payload.idx, idx);
                      } else if (payload.zone === 'storage') {
                        swapStorageIntoPartySlot(payload.uid, idx);
                      }
                      setDragItem(null);
                    }}
                    onDragEnd={() => {
                      setDragItem(null);
                      setDropPartyIdx(null);
                    }}
                  />
                );
              })}
            </div>

            {/* Right column: Filter bar + 5x3 dark-velvet album + Fixed bottom 48px action bar */}
            <div style={{ padding: '8px 11px 8px 11px', display: 'flex', flexDirection: 'column', gap: 6, minHeight: 0, overflow: 'hidden' }}>
              {/* Search & Element filter bar */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜名称或编号…"
                  className="j92-input"
                  style={{ flex: '1 1 100px', minWidth: 80, height: 21, padding: '0 8px' }}
                />
                <button
                  type="button"
                  className={`j92-pill ${typeFilter === 'ALL' ? 'is-active' : ''}`}
                  onClick={() => setTypeFilter('ALL')}
                  style={{ height: 21 }}
                >
                  全部
                </button>
                {QUICK_STORAGE_TYPES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`j92-pill ${typeFilter === t ? 'is-active' : ''}`}
                    onClick={() => setTypeFilter((cur) => (cur === t ? 'ALL' : t))}
                    style={{ height: 21 }}
                  >
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: TYPE_META[t].bg,
                        border: '0.6px solid rgba(255,255,255,0.6)',
                      }}
                    />
                    {t}
                  </button>
                ))}
                <div style={{ position: 'relative', width: 66, flexShrink: 0 }}>
                  <select
                    aria-label="更多属性筛选"
                    value={extraTypeSelected ? typeFilter : ''}
                    onChange={(e) => setTypeFilter((e.target.value || 'ALL') as ElementType | 'ALL')}
                    className="j92-input"
                    style={{
                      width: '100%',
                      height: 21,
                      fontSize: 10,
                      padding: '0 18px 0 6px',
                      appearance: 'none',
                      WebkitAppearance: 'none',
                      cursor: 'pointer',
                      borderColor: extraTypeSelected ? '#FDE047' : '#8A4B1E',
                    }}
                  >
                    <option value="">更多…</option>
                    {ALL_TYPES.filter((t) => !QUICK_STORAGE_TYPES.includes(t)).map((t) => (
                      <option key={t} value={t}>
                        {TYPE_META[t].fullName}
                      </option>
                    ))}
                  </select>
                  <svg
                    aria-hidden="true"
                    width="10"
                    height="10"
                    viewBox="0 0 12 12"
                    style={{ position: 'absolute', right: 5, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
                  >
                    <path d="M2.5 4.2 L6 7.8 L9.5 4.2" fill="none" stroke="#E5B97A" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                </div>

                {totalPages > 1 && (
                  <div className="tabular" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 10, color: '#F5D4A0' }}>
                    <button
                      type="button"
                      className="j92-pill"
                      aria-label="上一页"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      style={{ padding: '0 4px' }}
                    >
                      ‹
                    </button>
                    <span>{safePage}/{totalPages}</span>
                    <button
                      type="button"
                      className="j92-pill"
                      aria-label="下一页"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      style={{ padding: '0 4px' }}
                    >
                      ›
                    </button>
                  </div>
                )}
              </div>

              {/* 5x3 dark-velvet glowing collectible card grid */}
              {isFilteredEmpty ? (
                <div
                  style={{
                    flex: 1,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    border: '1px dashed rgba(186, 114, 52, 0.45)',
                    borderRadius: 4,
                    background: 'rgba(14, 4, 1, 0.5)',
                    color: '#DFBE92',
                    fontSize: 12,
                    fontWeight: 800,
                  }}
                >
                  <span>未找到符合条件的仓库精灵</span>
                  <button
                    type="button"
                    className="j92bag-btn j92bag-btn--copper"
                    onClick={() => {
                      setQuery('');
                      setTypeFilter('ALL');
                    }}
                  >
                    重置筛选
                  </button>
                </div>
              ) : (
                <div
                  style={{
                    flex: 1,
                    minHeight: 0,
                    display: 'grid',
                    gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
                    gridTemplateRows: 'repeat(3, minmax(0, 1fr))',
                    gap: 6,
                  }}
                >
                  {Array.from({ length: STORAGE_PAGE_SIZE }).map((_, idx) => {
                    const inst = pageStorage[idx];
                    if (!inst) {
                      return (
                        <div key={`em-${idx}`} className="j92-store-empty">
                          <EmptyStoreBall size={26} />
                        </div>
                      );
                    }
                    const sSp = getSpecies(inst.speciesId);
                    const tm = TYPE_META[sSp.types[0]];
                    const nm = spriteName(inst);
                    const isSel = selectedPet?.zone === 'storage' && selectedPet.inst.uid === inst.uid;
                    return (
                      <button
                        key={inst.uid}
                        type="button"
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', `storage:${inst.uid}`);
                          setDragItem({ zone: 'storage', uid: inst.uid });
                        }}
                        onDragEnd={() => {
                          setDragItem(null);
                          setDropPartyIdx(null);
                        }}
                        onClick={() => {
                          audio.playSfx('click');
                          setSelectedRef({ zone: 'storage', uid: inst.uid });
                          setPendingRelease(null);
                        }}
                        onDoubleClick={() => {
                          if (save.party.length < MAX_PARTY_SIZE) handleWithdraw(inst.uid);
                          else swapStorageIntoPartySlot(inst.uid, safePartyIdx);
                        }}
                        title={`${nm} Lv.${inst.level} · 可拖到左侧出战位互换`}
                        className={`j92-store-card ${isSel ? 'is-selected' : ''}`}
                      >
                        <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2 }}>
                          <span
                            className="j92-stroke-sm"
                            style={{
                              fontSize: 9.8,
                              fontWeight: 900,
                              color: '#FFF1D4',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {nm}
                          </span>
                          <span
                            style={{
                              fontSize: 8.5,
                              fontWeight: 900,
                              padding: '0 3px',
                              borderRadius: 2,
                              background: tm.bg,
                              border: `0.7px solid ${tm.highlight}`,
                              color: '#FFF',
                              flexShrink: 0,
                              lineHeight: 1.35,
                            }}
                          >
                            {tm.short}
                          </span>
                        </div>
                        <div style={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                          <SpriteArt speciesId={getDisplaySpeciesId(inst)} isShiny={inst.isShiny} maxSize={40} alt={nm} />
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
                          <span className="tabular j92-stroke-sm" style={{ fontSize: 9.5, fontWeight: 900, color: '#FFE49E', lineHeight: 1 }}>
                            Lv.{inst.level}
                          </span>
                          <CrownStrip quality={inst.crownGrade} isShiny={inst.isShiny} size={8} />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Fixed-height 46px bottom action bar — swaps in-place for release confirm (0px grid shift!) */}
              <div
                style={{
                  height: 46,
                  flexShrink: 0,
                  padding: '0 10px',
                  borderRadius: 3,
                  background: pendingRelease
                    ? 'linear-gradient(180deg, #4B1012 0%, #2D0809 100%)'
                    : 'linear-gradient(180deg, rgba(46,16,5,0.95) 0%, rgba(22,6,1,0.96) 100%)',
                  border: `1.4px solid ${pendingRelease ? '#F87171' : '#B66F30'}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                {pendingRelease ? (
                  <>
                    <div
                      data-role="release-confirm-text"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 7,
                        flex: 1,
                        minWidth: 0,
                      }}
                    >
                      <img
                        src={assetUrl(UI_ICON.heart)}
                        alt=""
                        aria-hidden="true"
                        onError={handleImgError}
                        style={{ width: 17, height: 17, flexShrink: 0 }}
                      />
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0, lineHeight: 1.25 }}>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 800,
                            color: '#FEE2E2',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          确认放生「{spriteName(pendingRelease)} Lv.{pendingRelease.level}」？
                        </span>
                        <span style={{ fontSize: 9.8, fontWeight: 700, color: '#FCA5A5', whiteSpace: 'nowrap' }}>
                          全队永久 +1 战力 · 不可找回
                        </span>
                      </div>
                    </div>
                    <div style={{ display: 'inline-flex', gap: 6, flexShrink: 0 }}>
                      <button type="button" className="j92bag-btn j92bag-btn--copper" onClick={() => setPendingRelease(null)}>
                        取消
                      </button>
                      <button type="button" className="j92bag-btn j92bag-btn--danger-solid" onClick={confirmRelease}>
                        确认放生
                      </button>
                    </div>
                  </>
                ) : selectedPet ? (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                      <div
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: 3,
                          background: '#1A0602',
                          border: '1.2px solid #B66F30',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <SpriteArt
                          speciesId={getDisplaySpeciesId(selectedPet.inst)}
                          isShiny={selectedPet.inst.isShiny}
                          maxSize={30}
                          alt={spriteName(selectedPet.inst)}
                        />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                          <span style={{ fontSize: 12, fontWeight: 900, color: '#FFF2D6', whiteSpace: 'nowrap' }}>
                            {spriteName(selectedPet.inst)}
                          </span>
                          <span className="tabular" style={{ fontSize: 10.5, fontWeight: 800, color: '#F5C97B' }}>
                            Lv.{selectedPet.inst.level}
                          </span>
                        </div>
                        <CrownStrip quality={selectedPet.inst.crownGrade} isShiny={selectedPet.inst.isShiny} size={9} />
                      </div>
                    </div>

                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7, flexShrink: 0 }}>
                      {selectedPet.zone === 'storage' ? (
                        save.party.length < MAX_PARTY_SIZE ? (
                          <button
                            type="button"
                            className="j92bag-btn j92bag-btn--green j92-stroke-sm"
                            onClick={() => handleWithdraw(selectedPet.inst.uid)}
                          >
                            一键入队
                          </button>
                        ) : (
                          <>
                            <span style={{ fontSize: 10, fontWeight: 800, color: '#E2BA86', whiteSpace: 'nowrap' }}>
                              {anchorPartyPet?.isStarter
                                ? '请点选 2~6 号位'
                                : `目标 ${safePartyIdx + 1} 号位 ${anchorPartyPet ? spriteName(anchorPartyPet) : ''}`}
                            </span>
                            {anchorPartyPet && (
                              <button
                                type="button"
                                className="j92bag-btn j92bag-btn--gold j92-stroke-gold"
                                disabled={anchorPartyPet.isStarter}
                                onClick={() => swapStorageIntoPartySlot(selectedPet.inst.uid, safePartyIdx)}
                              >
                                与 {safePartyIdx + 1} 号位互换
                              </button>
                            )}
                          </>
                        )
                      ) : (
                        <>
                          {save.party.findIndex((p) => p.uid === selectedPet.inst.uid) > 0 && (
                            <button
                              type="button"
                              className="j92bag-btn j92bag-btn--gold j92-stroke-gold"
                              onClick={() => {
                                const i = save.party.findIndex((p) => p.uid === selectedPet.inst.uid);
                                if (i > 0) swapPartySlots(i, 0);
                              }}
                            >
                              设为首发
                            </button>
                          )}
                          <button
                            type="button"
                            className="j92bag-btn j92bag-btn--copper"
                            disabled={selectedPet.inst.isStarter || save.party.length <= 1}
                            onClick={() => handleDeposit(selectedPet.inst.uid)}
                          >
                            {selectedPet.inst.isStarter ? '初始伙伴' : '放入仓库'}
                          </button>
                        </>
                      )}

                      <span aria-hidden="true" style={{ width: 1, height: 22, background: '#8C4D20' }} />

                      <button
                        type="button"
                        className="j92bag-btn j92bag-btn--danger"
                        disabled={selectedPet.inst.isStarter}
                        onClick={() => requestRelease(selectedPet.inst)}
                        title={
                          selectedPet.inst.isStarter
                            ? '初始伙伴受永久保护，不可放生'
                            : '爱心放生：全队永久 +1 战力'
                        }
                        style={{ padding: '0 9px', fontSize: 10.5 }}
                      >
                        {selectedPet.inst.isStarter ? '受保护' : '爱心放生'}
                      </button>
                    </div>
                  </>
                ) : (
                  <span style={{ fontSize: 11.5, color: '#D4AF80', fontWeight: 700 }}>
                    点选左侧出战精灵或右侧仓库卡册即可编队互换。
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Crisp SVG outer bevel frame */}
        <svg className="j92-frame-svg" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          <polygon
            points={`20,1 ${W - 1},1 ${W - 1},${H - 1} 1,${H - 1} 1,20`}
            fill="none"
            stroke="#060100"
            strokeWidth="3.2"
          />
          <polygon
            points={`21,2.2 ${W - 2.2},2.2 ${W - 2.2},${H - 2.2} 2.2,${H - 2.2} 2.2,21`}
            fill="none"
            stroke="#D99F6A"
            strokeWidth="1.6"
          />
        </svg>

        <button type="button" className="j92-close" aria-label="关闭" onClick={onClose}>
          <CloseXIcon />
        </button>
      </div>
    </div>
  );
};

/* ============================================================================
 * 1:1 2013 原版「技能替换面板」(exact match to ref_skill_swap_07.jpg!)
 * ============================================================================ */
export const SkillAwakenModal: React.FC<SkillAwakenModalProps> = ({
  sprite,
  onApplySkills,
  onToast,
  onClose,
  initialSlot = 0,
}) => {
  useJ92Escape(onClose);

  const sp = getSpecies(sprite.speciesId);
  const dispId = getDisplaySpeciesId(sprite);
  const nm = spriteName(sprite);

  const poolIds = useMemo(() => {
    const all = Array.from(
      new Set([
        ...sprite.skillIds,
        ...sprite.learnedSkillIds,
        ...getUnlockedSkillsAtLevel(sprite.speciesId, sprite.level),
      ]),
    );
    const unequipped = all.filter((id) => !sprite.skillIds.includes(id));
    const equipped = all.filter((id) => sprite.skillIds.includes(id));
    return [...unequipped, ...equipped];
  }, [sprite.skillIds, sprite.learnedSkillIds, sprite.speciesId, sprite.level]);

  const [activeSlot, setActiveSlot] = useState<number>(() =>
    Math.max(0, Math.min(3, initialSlot)),
  );
  const [selectedPoolId, setSelectedPoolId] = useState<string>(() => {
    const firstNew = poolIds.find((id) => !sprite.skillIds.includes(id));
    return firstNew ?? poolIds[0] ?? '';
  });
  const [hoverSkillId, setHoverSkillId] = useState<string | null>(null);

  const canSwap = Boolean(selectedPoolId && !sprite.skillIds.includes(selectedPoolId));

  const executeSwap = (targetSid = selectedPoolId) => {
    if (!targetSid) return;
    if (sprite.skillIds.includes(targetSid)) {
      audio.playSfx('errorBuzz');
      onToast?.(`「${getSkill(targetSid).name}」已经在出战招式中啦！`);
      return;
    }
    const nextIds = [...sprite.skillIds];
    const nextPps = { ...sprite.skillPps };
    const sk = getSkill(targetSid);
    if (nextIds.length < 4 && !nextIds[activeSlot]) {
      nextIds.push(targetSid);
    } else {
      nextIds[Math.min(activeSlot, nextIds.length - 1)] = targetSid;
    }
    if (nextPps[targetSid] === undefined) nextPps[targetSid] = sk.pp;
    onApplySkills(nextIds, nextPps);
    audio.playSfx('buff');
    onToast?.(`「${nm}」已装配【${sk.name}】！`);
  };

  const handleRemove = () => {
    if (sprite.skillIds.length <= 1) {
      audio.playSfx('errorBuzz');
      onToast?.('至少需要保留 1 个出战招式！');
      return;
    }
    const sid = sprite.skillIds[activeSlot];
    if (!sid) return;
    const nextIds = sprite.skillIds.filter((_, i) => i !== activeSlot);
    onApplySkills(nextIds, { ...sprite.skillPps });
    setActiveSlot(Math.max(0, Math.min(activeSlot, nextIds.length - 1)));
    audio.playSfx('click');
    onToast?.(`已卸下【${getSkill(sid).name}】。`);
  };

  const previewSkill = hoverSkillId
    ? getSkill(hoverSkillId)
    : selectedPoolId
      ? getSkill(selectedPoolId)
      : null;

  const W = 660;
  const H = 378;
  const LEFT_W = 418;

  return (
    <div
      className="j92-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${nm} 更换技能`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="j92bag-shell j92-modal-box" data-modal="skill-awaken" style={{ width: W, height: H }}>
        <div
          className="j92-surface"
          style={{
            clipPath: 'polygon(20px 0, 100% 0, 100% 100%, 0 100%, 0 20px)',
            display: 'grid',
            gridTemplateColumns: `${LEFT_W}px 1fr`,
          }}
        >
          {/* Left pane: Sprite + 4 diagonal ribbons + 已有技能 2×2 + 替 换 CTA (1:1 ref_skill_swap_07!) */}
          <div
            style={{
              position: 'relative',
              borderRight: '1.8px solid #C88446',
              padding: '14px 16px 12px 16px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            {/* Top half: Sprite + 4 diagonal-cut ribbons */}
            <div style={{ display: 'grid', gridTemplateColumns: '160px 1fr', gap: 10, alignItems: 'center', height: 132 }}>
              <div style={{ position: 'relative', height: '100%', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
                <StageBallWatermark size={132} opacity={0.08} />
                <div
                  className={sprite.crownGrade >= 5 || sprite.isShiny ? 'j92-pedestal-rainbow' : 'j92-pedestal-classic'}
                  style={{ width: 122, height: 22, bottom: 2 }}
                />
                <div style={{ position: 'relative', zIndex: 2, marginBottom: 7 }}>
                  <SpriteArt speciesId={dispId} isShiny={sprite.isShiny} maxSize={122} alt={nm} />
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div className="j92-ribbon-row" style={{ height: 25 }}>
                  <span className="j92-ribbon-tag j92-stroke-gold" style={{ width: 70, fontSize: 11 }}>百科ID</span>
                  <span className="j92-ribbon-val tabular">{String(sp.dexId).padStart(3, '0')}</span>
                </div>
                <div className="j92-ribbon-row" style={{ height: 25 }}>
                  <span className="j92-ribbon-tag j92-stroke-gold" style={{ width: 70, fontSize: 11 }}>属 性</span>
                  <span className="j92-ribbon-val">{sp.types.join(' · ')}</span>
                </div>
                <div className="j92-ribbon-row" style={{ height: 25 }}>
                  <span className="j92-ribbon-tag j92-stroke-gold" style={{ width: 70, fontSize: 11 }}>等 级</span>
                  <span className="j92-ribbon-val tabular">{sprite.level}</span>
                </div>
                <div className="j92-ribbon-row is-blue" style={{ height: 25 }}>
                  <span className="j92-ribbon-tag j92-stroke-sm" style={{ width: 70, fontSize: 11 }}>性 格</span>
                  <span className="j92-ribbon-val">{formatNatureDisplay(sprite.nature)}</span>
                </div>
              </div>
            </div>

            {/* Section divider: ─── 已有技能 ─── */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ flex: 1, height: 1, background: 'linear-gradient(90deg, transparent, #D9923B)' }} />
              <span className="j92-stroke-gold" style={{ fontSize: 12, fontWeight: 900, color: '#FFE499', letterSpacing: '0.08em' }}>
                已有技能
              </span>
              <span style={{ flex: 1, height: 1, background: 'linear-gradient(90deg, #D9923B, transparent)' }} />
            </div>

            {/* 2x2 equipped octagonal element cards */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {[0, 1, 2, 3].map((slotIdx) => {
                const sid = sprite.skillIds[slotIdx];
                if (!sid) {
                  const isSel = activeSlot === slotIdx;
                  return (
                    <button
                      key={`eq-empty-${slotIdx}`}
                      type="button"
                      onClick={() => {
                        audio.playSfx('click');
                        setActiveSlot(slotIdx);
                      }}
                      style={{
                        height: 55,
                        borderRadius: 6,
                        border: isSel ? '2px dashed #FDE047' : '1.4px dashed #8C5024',
                        background: 'rgba(20, 6, 1, 0.56)',
                        color: '#C79B6B',
                        fontSize: 11,
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      空招式槽 {slotIdx + 1}
                    </button>
                  );
                }
                return (
                  <OctSkillCard
                    key={`eq-${slotIdx}-${sid}`}
                    skillId={sid}
                    curPp={sprite.skillPps[sid]}
                    selected={activeSlot === slotIdx}
                    height={55}
                    onClick={() => {
                      audio.playSfx('click');
                      setActiveSlot(slotIdx);
                    }}
                    onMouseEnter={() => setHoverSkillId(sid)}
                    onMouseLeave={() => setHoverSkillId(null)}
                  />
                );
              })}
            </div>

            {/* Full readable skill preview + chamfered copper 替 换 CTA */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {previewSkill && (
                <div
                  style={{
                    fontSize: 9.8,
                    fontWeight: 700,
                    lineHeight: 1.3,
                    color: '#F3D6A8',
                    background: 'rgba(14, 4, 1, 0.76)',
                    border: '1px solid #8A4D20',
                    borderRadius: 2,
                    padding: '3.5px 8px',
                    minHeight: 30,
                  }}
                >
                  <strong style={{ color: '#FFE488' }}>{previewSkill.name}</strong>
                  {' · '}
                  {previewSkill.power > 0 ? `威力 ${previewSkill.power}` : '辅助强化'}
                  {' · 命中 '}
                  {previewSkill.accuracy === 0 || previewSkill.accuracy >= 999 ? '必中' : `${previewSkill.accuracy}%`}
                  {' — '}
                  {previewSkill.description}
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                <button
                  type="button"
                  className="j92bag-btn j92bag-btn--gold j92-stroke-gold"
                  disabled={!canSwap}
                  onClick={() => executeSwap()}
                  style={{
                    width: 118,
                    height: 29,
                    fontSize: 13.5,
                    letterSpacing: '0.32em',
                    paddingLeft: 16,
                    clipPath: 'polygon(7px 0, calc(100% - 7px) 0, 100% 50%, calc(100% - 7px) 100%, 7px 100%, 0 50%)',
                  }}
                >
                  {sprite.skillIds.length < 4 && !sprite.skillIds[activeSlot] ? '装备' : '替换'}
                </button>
                {sprite.skillIds.length > 1 && sprite.skillIds[activeSlot] && (
                  <button
                    type="button"
                    className="j92bag-btn j92bag-btn--copper"
                    onClick={handleRemove}
                    style={{ height: 26, fontSize: 11, padding: '0 10px' }}
                  >
                    卸下第 {activeSlot + 1} 槽
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Right pane: 可替换技能 vertical scrollable column */}
          <div style={{ padding: '12px 12px 10px 12px', display: 'flex', flexDirection: 'column', gap: 6, minHeight: 0, overflow: 'hidden' }}>
            <div style={{ textAlign: 'center', flexShrink: 0 }}>
              <div className="j92-stroke-gold" style={{ fontSize: 15.5, fontWeight: 900, color: '#FFE580', letterSpacing: '0.1em', lineHeight: 1.2 }}>
                可替换技能
              </div>
              <div style={{ fontSize: 10, fontWeight: 700, color: '#DFBE92', marginTop: 1 }}>
                点选招式后点「替换」（双击直换）
              </div>
            </div>

            <div
              className="j92-scroll"
              style={{
                flex: 1,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 7,
                overflowY: 'auto',
                paddingRight: 4,
              }}
            >
              {poolIds.map((sid) => {
                const equipped = sprite.skillIds.includes(sid);
                return (
                  <div
                    key={sid}
                    onDoubleClick={() => {
                      if (!equipped) executeSwap(sid);
                    }}
                    style={{ flexShrink: 0 }}
                  >
                    <OctSkillCard
                      skillId={sid}
                      selected={selectedPoolId === sid && !equipped}
                      dimmed={equipped}
                      badgeText={equipped ? '已装备' : undefined}
                      height={54}
                      onClick={() => {
                        audio.playSfx('click');
                        setSelectedPoolId(sid);
                      }}
                      onMouseEnter={() => setHoverSkillId(sid)}
                      onMouseLeave={() => setHoverSkillId(null)}
                    />
                  </div>
                );
              })}
            </div>

            <div style={{ textAlign: 'center', fontSize: 9.5, fontWeight: 800, color: '#B8895C', flexShrink: 0 }}>
              已领悟 {poolIds.length} 招 · 当前目标第 {activeSlot + 1} 槽
            </div>
          </div>
        </div>

        {/* Crisp SVG outer double bevel frame */}
        <svg className="j92-frame-svg" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          <polygon
            points={`20,1 ${W - 1},1 ${W - 1},${H - 1} 1,${H - 1} 1,20`}
            fill="none"
            stroke="#060100"
            strokeWidth="3.2"
          />
          <polygon
            points={`21,2.2 ${W - 2.2},2.2 ${W - 2.2},${H - 2.2} 2.2,${H - 2.2} 2.2,21`}
            fill="none"
            stroke="#D99F6A"
            strokeWidth="1.6"
          />
        </svg>

        <button type="button" className="j92-close" aria-label="关闭" onClick={onClose}>
          <CloseXIcon />
        </button>
      </div>
    </div>
  );
};

/* ============================================================================
 * 1:1 2013 原版《少年精灵王》随身「精灵背包」主浮窗 (712 × 374 px)
 * 严格悬浮于 960×560 舞台中央，顶/底/右世界 HUD 完整露出不裁切！
 * ============================================================================ */
export const PartyModal: React.FC<PartyModalProps> = ({
  save,
  onUpdateSave,
  onRequestMegaEvo,
  onOpenEvWheel,
  onOpenWorkshop,
  onToast,
  onClose,
  initialTab,
  initialSelectedUid,
  onReleasePet,
}) => {
  const [selectedUid, setSelectedUid] = useState<string>(
    initialSelectedUid && save.party.some((p) => p.uid === initialSelectedUid)
      ? initialSelectedUid
      : save.party[0]?.uid ?? '',
  );
  const [tab, setTab] = useState<InternalTab>(() => normalizeTab(initialTab));
  const [showStorage, setShowStorage] = useState(false);
  const [skillModalSlot, setSkillModalSlot] = useState<number | null>(null);

  // Drag-and-drop + tap-to-swap left-column reorder state
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dropIdx, setDropIdx] = useState<number | null>(null);
  const [swapSourceIdx, setSwapSourceIdx] = useState<number | null>(null);
  const [showDragHint, setShowDragHint] = useState(false);

  // Info / Stats / Skills auxiliary states
  const [showSixStarDrawer, setShowSixStarDrawer] = useState(false);
  const [showStatBars, setShowStatBars] = useState(false);
  const [hoveredStat, setHoveredStat] = useState<StatKey | null>(null);
  const [hoveredSkillSlot, setHoveredSkillSlot] = useState<number | null>(null);

  // 精灵道具 3×4 暖金格状态
  const [itemSub, setItemSub] = useState<ItemSubFilter>('all');
  const [itemPage, setItemPage] = useState(1);
  const [selectedItemId, setSelectedItemId] = useState<string>('donut_small');
  const [itemQty, setItemQty] = useState<number>(1);
  const [evStat, setEvStat] = useState<StatKey>('atk');
  const [targetNature, setTargetNature] = useState<string>('固执Ⅱ');
  const [natureMode, setNatureMode] = useState<'preset' | 'upgrade'>('upgrade');

  const [feedPop, setFeedPop] = useState<{ id: number; text: string } | null>(null);
  const [levelUpData, setLevelUpData] = useState<PartyLevelUpData | null>(null);

  // Capture-phase Escape ONLY active when main PartyModal itself is rendered (IME-safe)
  useEffect(() => {
    if (showStorage || skillModalSlot !== null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (levelUpData) {
        setLevelUpData(null);
      } else if (showSixStarDrawer) {
        setShowSixStarDrawer(false);
      } else if (swapSourceIdx !== null) {
        setSwapSourceIdx(null);
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [showStorage, skillModalSlot, levelUpData, showSixStarDrawer, swapSourceIdx, onClose]);

  useEffect(() => {
    if (initialTab) setTab(normalizeTab(initialTab));
  }, [initialTab]);

  useEffect(() => {
    if (initialSelectedUid && save.party.some((p) => p.uid === initialSelectedUid)) {
      setSelectedUid(initialSelectedUid);
    }
  }, [initialSelectedUid, save.party]);

  const selectedIndex = useMemo(() => {
    const i = save.party.findIndex((p) => p.uid === selectedUid);
    return i >= 0 ? i : 0;
  }, [save.party, selectedUid]);

  const selected = save.party[selectedIndex] ?? save.party[0];
  useEffect(() => {
    if (selected && selected.uid !== selectedUid) setSelectedUid(selected.uid);
  }, [selected, selectedUid]);

  const allPetItems = useMemo(
    () => PET_ITEM_IDS.map((id) => ITEMS[id]).filter((it): it is ItemDef => Boolean(it)),
    [],
  );
  const visiblePetItems = useMemo(
    () => allPetItems.filter((it) => itemMatchesSubFilter(it.id, itemSub)),
    [allPetItems, itemSub],
  );

  // Reset to page 1 ONLY when switching sub-category (never kick player back from page 2/2!)
  useEffect(() => {
    setItemPage(1);
    setSelectedItemId((cur) => {
      if (visiblePetItems.some((i) => i.id === cur)) return cur;
      const ownedHit = visiblePetItems.find((i) => (save.items[i.id] ?? 0) > 0);
      return (ownedHit ?? visiblePetItems[0])?.id ?? cur;
    });
    setItemQty(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemSub]);

  // Default to first owned item ONLY when switching into items tab (allow clicking ×0 freely!)
  useEffect(() => {
    if (tab !== 'items') return;
    setSelectedItemId((cur) => {
      if (visiblePetItems.some((i) => i.id === cur) && (save.items[cur] ?? 0) > 0) return cur;
      const ownedHit = visiblePetItems.find((i) => (save.items[i.id] ?? 0) > 0);
      return ownedHit ? ownedHit.id : cur;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  // Auto-pick a sensible non-current nature target when switching pet or after changing nature
  useEffect(() => {
    if (!selected) return;
    const up = getUpgradedNatureName(selected.nature);
    setNatureMode(up ? 'upgrade' : 'preset');
    const alt = POPULAR_T2_NATURE_NAMES.find((n) => n !== selected.nature);
    if (alt) setTargetNature(alt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.uid, selected?.nature]);

  // Single-layer replacement rendering for secondary modals (zero stacked double [X]!)
  if (showStorage) {
    return (
      <SpriteStorageModal
        save={save}
        onUpdateSave={onUpdateSave}
        onToast={onToast}
        onReleasePet={onReleasePet}
        onClose={() => setShowStorage(false)}
      />
    );
  }

  if (skillModalSlot !== null && selected) {
    return (
      <SkillAwakenModal
        sprite={selected}
        initialSlot={skillModalSlot}
        onApplySkills={(nextSkillIds, nextSkillPps) => {
          onUpdateSave((prev) => {
            const next = cloneSave(prev);
            const t = next.party.find((p) => p.uid === selected.uid);
            if (!t) return prev;
            t.skillIds = [...nextSkillIds];
            t.skillPps = { ...nextSkillPps };
            return next;
          });
        }}
        onToast={onToast}
        onClose={() => setSkillModalSlot(null)}
      />
    );
  }

  if (!selected) {
    return (
      <div className="j92-backdrop" role="dialog" aria-modal="true" aria-label="精灵背包" onClick={onClose}>
        <div className="j92bag-shell j92-modal-box" style={{ width: 420, height: 180 }} onClick={(e) => e.stopPropagation()}>
          <div className="j92-surface" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, border: '2px solid #D99F6A' }}>
            <span style={{ fontSize: 14, fontWeight: 900, color: '#FFE499' }}>随身队伍还没有精灵哦！</span>
            {save.storage.length > 0 && (
              <button type="button" className="j92bag-btn j92bag-btn--gold j92-stroke-gold" onClick={() => setShowStorage(true)}>
                打开精灵仓库 ({save.storage.length})
              </button>
            )}
          </div>
          <button type="button" className="j92-close" aria-label="关闭" onClick={onClose}>
            <CloseXIcon />
          </button>
        </div>
      </div>
    );
  }

  const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
  const sp = getSpecies(selected.speciesId);
  const displayName = spriteName(selected);
  const displaySpeciesId = getDisplaySpeciesId(selected);
  const isEvolved = sp.id !== sp.baseStageId;
  const isShowingBase = isEvolved && displaySpeciesId === sp.baseStageId;
  const stats = calcStats(selected, costumeBonus);
  const petCp = calcPetCp(selected, costumeBonus);
  const nature = getNature(selected.nature);
  const friendship = Math.max(1, Math.min(5, Math.round(selected.friendship ?? 3)));
  const intimacyWord = INTIMACY_LABELS[friendship] ?? '同心';
  const needExp = selected.level >= MAX_LEVEL ? 0 : expForLevel(selected.level);
  const expPct =
    selected.level >= MAX_LEVEL
      ? 100
      : Math.min(100, Math.round((selected.exp / Math.max(1, needExp)) * 100));
  const remainExp = Math.max(0, needExp - selected.exp);
  const hpPct = Math.max(0, Math.min(100, Math.round((selected.hp / Math.max(1, stats.hp)) * 100)));
  const totalEv = getTotalEvs(selected.evs);
  const allMaxIv = isMaxIvs(selected.ivs);
  const canRegularEvolve = Boolean(sp.evolvesTo && sp.evolveLevel && selected.level >= sp.evolveLevel);
  const canMegaEvolve = Boolean(!canRegularEvolve && sp.megaTo && selected.level >= 40);
  const isFollowing = selectedIndex === 0 && save.followUid === selected.uid;
  const hasRainbowPedestal = selected.crownGrade >= 5 || selected.isShiny;

  const sixStars = evaluateSixStars(selected);
  const litStarCount = sixStars.filter((s) => s.lit).length;

  const unlockedPoolCount = new Set([
    ...selected.skillIds,
    ...selected.learnedSkillIds,
    ...getUnlockedSkillsAtLevel(selected.speciesId, selected.level),
  ]).size;

  const radarRatios: Record<StatKey, number> = {
    hp: Math.max(0.2, Math.min(0.95, sp.radarRatios.hp * 0.78 + (selected.ivs.hp / MAX_IV) * 0.12 + (selected.evs.hp / MAX_EV_SINGLE) * 0.12)),
    atk: Math.max(0.2, Math.min(0.95, sp.radarRatios.atk * 0.78 + (selected.ivs.atk / MAX_IV) * 0.12 + (selected.evs.atk / MAX_EV_SINGLE) * 0.12)),
    def: Math.max(0.2, Math.min(0.95, sp.radarRatios.def * 0.78 + (selected.ivs.def / MAX_IV) * 0.12 + (selected.evs.def / MAX_EV_SINGLE) * 0.12)),
    spatk: Math.max(0.2, Math.min(0.95, sp.radarRatios.spatk * 0.78 + (selected.ivs.spatk / MAX_IV) * 0.12 + (selected.evs.spatk / MAX_EV_SINGLE) * 0.12)),
    spdef: Math.max(0.2, Math.min(0.95, sp.radarRatios.spdef * 0.78 + (selected.ivs.spdef / MAX_IV) * 0.12 + (selected.evs.spdef / MAX_EV_SINGLE) * 0.12)),
    spd: Math.max(0.2, Math.min(0.95, sp.radarRatios.spd * 0.78 + (selected.ivs.spd / MAX_IV) * 0.12 + (selected.evs.spd / MAX_EV_SINGLE) * 0.12)),
  };
  const maxStatBar = Math.max(stats.hp, stats.atk, stats.def, stats.spatk, stats.spdef, stats.spd, 120);

  const totalItemPages = Math.max(1, Math.ceil(visiblePetItems.length / PET_ITEMS_PAGE_SIZE));
  const safeItemPage = Math.min(itemPage, totalItemPages);
  const pagedPetItems = visiblePetItems.slice(
    (safeItemPage - 1) * PET_ITEMS_PAGE_SIZE,
    safeItemPage * PET_ITEMS_PAGE_SIZE,
  );
  const activeItem = ITEMS[selectedItemId] ?? visiblePetItems[0] ?? allPetItems[0];
  const activeItemOwned = activeItem ? (save.items[activeItem.id] ?? 0) : 0;
  const activePill = activeItem ? getItemEffectPill(activeItem) : null;
  const maxStepQty = activeItem && supportsBatchQty(activeItem) ? Math.max(1, Math.min(activeItemOwned || 1, 10)) : 1;
  const clampedQty = Math.max(1, Math.min(itemQty, maxStepQty));
  const upgradedNature = getUpgradedNatureName(selected.nature);
  const resolvedNextNature = natureMode === 'upgrade' ? upgradedNature : targetNature;

  const activeItemCheck = activeItem
    ? activeItemOwned <= 0
      ? { ok: false, reason: '背包数量为 0，可去商城补充' }
      : activeItem.natureTonic
        ? !resolvedNextNature
          ? {
              ok: false,
              reason:
                selected.nature === '平常'
                  ? '「平常」请切到「定向Ⅱ阶」'
                  : `【${selected.nature}】已达最高Ⅲ阶`,
            }
          : resolvedNextNature === selected.nature
            ? { ok: false, reason: `当前已是【${resolvedNextNature}】性格` }
            : { ok: true }
        : canUseItemOnPet(activeItem.id, selected, 'bag', {
            costumeBonus,
            targetStat: activeItem.evBoost ? evStat : undefined,
          })
    : { ok: false, reason: '请选择道具' };

  const popFeedback = (text: string) => {
    const id = Date.now();
    setFeedPop({ id, text });
    window.setTimeout(() => setFeedPop((cur) => (cur?.id === id ? null : cur)), 1120);
  };

  const swapPartyOrder = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    if (fromIdx >= save.party.length || toIdx >= save.party.length) return;
    const fromName = spriteName(save.party[fromIdx]);
    const toName = spriteName(save.party[toIdx]);
    onUpdateSave((prev) => {
      const next = cloneSave(prev);
      if (fromIdx >= next.party.length || toIdx >= next.party.length) return prev;
      const tmp = next.party[fromIdx];
      next.party[fromIdx] = next.party[toIdx];
      next.party[toIdx] = tmp;
      if (fromIdx === 0 || toIdx === 0) {
        next.followUid = next.party[0].uid;
      }
      return next;
    });
    setSwapSourceIdx(null);
    audio.playSfx('click');
    const newLead = toIdx === 0 ? fromName : fromIdx === 0 ? toName : null;
    popFeedback(newLead ? `「${newLead}」成为首发！` : '已调换顺序！');
    onToast(
      fromIdx === 0 || toIdx === 0
        ? `已将「${fromName}」与「${toName}」调换位置，首位伙伴将跟随出战！`
        : `已将「${fromName}」与「${toName}」调换位置！`,
    );
  };

  const handleSetFollow = () => {
    if (isFollowing) {
      audio.playSfx('heartPop');
      popFeedback('正在跟随你哦！');
      return;
    }
    onUpdateSave((prev) => {
      const next = cloneSave(prev);
      const idx = next.party.findIndex((p) => p.uid === selected.uid);
      if (idx > 0) next.party.unshift(next.party.splice(idx, 1)[0]);
      next.followUid = selected.uid;
      return next;
    });
    audio.playSfx('buff');
    popFeedback('成为首发跟随！');
    onToast(`「${displayName}」已设为跟随伙伴，将作为首位出战！`);
  };

  const handleToggleStage = (consumeRestoreCard = false) => {
    if (!isEvolved) {
      audio.playSfx('errorBuzz');
      onToast(`「${displayName}」当前已是初始形态哦！`);
      return;
    }
    if (consumeRestoreCard && (save.items.restore_card ?? 0) <= 0) {
      audio.playSfx('errorBuzz');
      onToast('没有精灵还原卡啦！');
      return;
    }
    const toBase = !isShowingBase;
    onUpdateSave((prev) => {
      const next = cloneSave(prev);
      const t = next.party.find((p) => p.uid === selected.uid);
      if (!t) return prev;
      if (consumeRestoreCard) {
        if ((next.items.restore_card ?? 0) <= 0) return prev;
        next.items.restore_card -= 1;
      }
      toggleDisplayStage(t);
      return next;
    });
    audio.playSfx('buff');
    popFeedback(toBase ? '幼体萌态！' : '最高形态！');
    onToast(
      toBase
        ? `外观已切换为「${getSpecies(sp.baseStageId).name}」幼体萌态（实力不变）！`
        : `已恢复「${sp.name}」最高形态！`,
    );
  };

  const handleEvolve = () => {
    if (!canRegularEvolve || !sp.evolvesTo) return;
    const nextSp = getSpecies(sp.evolvesTo);
    onUpdateSave((prev) => {
      const next = cloneSave(prev);
      const t = next.party.find((p) => p.uid === selected.uid);
      if (!t) return prev;
      evolveSprite(t, sp.evolvesTo, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus);
      if (!next.seenSpecies.includes(nextSp.id)) next.seenSpecies.push(nextSp.id);
      if (!next.caughtSpecies.includes(nextSp.id)) next.caughtSpecies.push(nextSp.id);
      return next;
    });
    audio.playSfx('evolve');
    popFeedback(`进化成 ${nextSp.name}！`);
    onToast(`恭喜！「${sp.name}」进化为【${nextSp.name}】！`);
  };

  const handleUseItem = () => {
    if (!activeItem) return;
    if (!activeItemCheck.ok) {
      audio.playSfx('errorBuzz');
      onToast(activeItemCheck.reason ?? '当前无法使用该道具。');
      return;
    }
    if (activeItem.id === 'restore_card') {
      handleToggleStage(true);
      return;
    }

    const useCount = computeActualQty(activeItem, selected, clampedQty, activeItemOwned, evStat, costumeBonus);
    if (useCount <= 0) {
      audio.playSfx('errorBuzz');
      onToast('该项已满，无需再使用！');
      return;
    }

    if (activeItem.expAmount) {
      const totalExp = activeItem.expAmount * useCount;
      const preview = cloneSprite(selected);
      const gain = addExp(preview, totalExp, costumeBonus);
      onUpdateSave((prev) => {
        const next = cloneSave(prev);
        const t = next.party.find((p) => p.uid === selected.uid);
        if (!t || (next.items[activeItem.id] ?? 0) < useCount) return prev;
        next.items[activeItem.id] -= useCount;
        addExp(t, totalExp, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus);
        return next;
      });
      audio.playSfx(gain ? 'levelUp' : 'heartPop');
      popFeedback(gain ? `升到 Lv.${gain.toLevel}！` : `经验 +${totalExp.toLocaleString()}`);
      if (gain) {
        setLevelUpData({ petName: displayName, displaySpeciesId, isShiny: selected.isShiny, expGained: totalExp, gain });
      } else {
        onToast(`${displayName} 吃下 ${activeItem.name} ×${useCount}，经验 +${totalExp.toLocaleString()}！`);
      }
      return;
    }

    if (activeItem.levelUpOne) {
      const gain = useLevelUpDish(cloneSprite(selected), costumeBonus);
      if (!gain) {
        audio.playSfx('errorBuzz');
        onToast(`「${displayName}」已经满级啦！`);
        return;
      }
      onUpdateSave((prev) => {
        const next = cloneSave(prev);
        const t = next.party.find((p) => p.uid === selected.uid);
        if (!t || (next.items[activeItem.id] ?? 0) <= 0) return prev;
        next.items[activeItem.id] -= 1;
        useLevelUpDish(t, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus);
        return next;
      });
      audio.playSfx('levelUp');
      popFeedback(`直升 Lv.${gain.toLevel}！`);
      setLevelUpData({ petName: displayName, displaySpeciesId, isShiny: selected.isShiny, expGained: 0, gain });
      return;
    }

    if (activeItem.healHp || activeItem.healRatio) {
      const per = activeItem.healRatio ? Math.round(stats.hp * activeItem.healRatio) : (activeItem.healHp ?? 0);
      const healed = Math.min(stats.hp - selected.hp, per * useCount);
      onUpdateSave((prev) => {
        const next = cloneSave(prev);
        const t = next.party.find((p) => p.uid === selected.uid);
        if (!t || (next.items[activeItem.id] ?? 0) < useCount) return prev;
        const mHp = calcStats(t, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus).hp;
        t.hp = Math.min(mHp, t.hp + per * useCount);
        next.items[activeItem.id] -= useCount;
        return next;
      });
      audio.playSfx('heal');
      popFeedback(`体力 +${healed}`);
      onToast(`${displayName} 恢复了 ${healed} 点体力！`);
      return;
    }

    if (activeItem.restorePp) {
      const addPp = activeItem.restorePp;
      onUpdateSave((prev) => {
        const next = cloneSave(prev);
        const t = next.party.find((p) => p.uid === selected.uid);
        if (!t || (next.items[activeItem.id] ?? 0) <= 0) return prev;
        for (const sid of t.skillIds) {
          const sk = getSkill(sid);
          t.skillPps[sid] = Math.min(sk.pp, (t.skillPps[sid] ?? sk.pp) + addPp);
        }
        next.items[activeItem.id] -= 1;
        return next;
      });
      audio.playSfx('heal');
      popFeedback(`全招 PP +${addPp}`);
      onToast(`${displayName} 的所有招式 PP 已补充！`);
      return;
    }

    if (activeItem.evBoost) {
      const boostTotal = activeItem.evBoost * useCount;
      const statLbl = STAT_META.find((s) => s.key === evStat)?.label ?? '能力';
      const before = selected.evs[evStat];
      const probe = cloneSprite(selected);
      const added = applyEv(probe, evStat, boostTotal);
      if (added <= 0) {
        audio.playSfx('errorBuzz');
        onToast(`${statLbl}或总努力值已达上限！`);
        return;
      }
      onUpdateSave((prev) => {
        const next = cloneSave(prev);
        const t = next.party.find((p) => p.uid === selected.uid);
        if (!t || (next.items[activeItem.id] ?? 0) < useCount) return prev;
        const mBefore = calcStats(t, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus).hp;
        applyEv(t, evStat, boostTotal);
        const mAfter = calcStats(t, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus).hp;
        if (mAfter > mBefore) t.hp = Math.min(mAfter, t.hp + (mAfter - mBefore));
        next.items[activeItem.id] -= useCount;
        return next;
      });
      audio.playSfx('buff');
      popFeedback(`${statLbl}努力 +${added}`);
      onToast(`${displayName} ${statLbl}努力 ${before} → ${before + added}！`);
      return;
    }

    if (activeItem.resetEvToPool) {
      const reclaimed = getTotalEvs(selected.evs);
      onUpdateSave((prev) => {
        const next = ensureV3State(cloneSave(prev));
        const t = next.party.find((p) => p.uid === selected.uid);
        if (!t || (next.items[activeItem.id] ?? 0) <= 0) return prev;
        const res = resetEvsToPool(t, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus);
        next.v3.evPool = (next.v3.evPool ?? 0) + res.refunded;
        next.items[activeItem.id] -= 1;
        return next;
      });
      audio.playSfx('buff');
      popFeedback(`回收 ${reclaimed} 努力`);
      onToast(`已将 ${reclaimed} 点努力值回收至努力值池！`);
      return;
    }

    if (activeItem.ivBoost) {
      const ivAdd = activeItem.ivBoost;
      onUpdateSave((prev) => {
        const next = cloneSave(prev);
        const t = next.party.find((p) => p.uid === selected.uid);
        if (!t || (next.items[activeItem.id] ?? 0) <= 0) return prev;
        const mBefore = calcStats(t, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus).hp;
        for (const sm of STAT_META) {
          upgradeIv(t, sm.key, ivAdd);
        }
        const mAfter = calcStats(t, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus).hp;
        if (mAfter > mBefore) t.hp = Math.min(mAfter, t.hp + (mAfter - mBefore));
        next.items[activeItem.id] -= 1;
        return next;
      });
      audio.playSfx('buff');
      popFeedback(`全天赋 +${ivAdd}！`);
      onToast(`「${displayName}」全属性天赋提升 +${ivAdd}！`);
      return;
    }

    if (activeItem.qualityUpgrade) {
      onUpdateSave((prev) => {
        const next = cloneSave(prev);
        const t = next.party.find((p) => p.uid === selected.uid);
        if (!t || (next.items[activeItem.id] ?? 0) <= 0) return prev;
        useQualityCapsule(t, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus);
        next.items[activeItem.id] -= 1;
        return next;
      });
      audio.playSfx('evolve');
      popFeedback('品阶提升！');
      onToast(`「${displayName}」皇冠品阶成功提升！`);
      return;
    }

    if (activeItem.natureTonic && resolvedNextNature) {
      const nextNat = resolvedNextNature;
      onUpdateSave((prev) => {
        const next = cloneSave(prev);
        const t = next.party.find((p) => p.uid === selected.uid);
        if (!t || (next.items[activeItem.id] ?? 0) <= 0) return prev;
        t.nature = nextNat;
        next.items[activeItem.id] -= 1;
        return next;
      });
      audio.playSfx('buff');
      popFeedback(`性格→${nextNat}`);
      onToast(`「${displayName}」性格已培育为【${nextNat}】！`);
    }
  };

  // Exact 2013 92jlw.com proportions mapped 1:1 onto 960×560 stage (aspect 1.901!)
  const W = 712;
  const H = 374;
  const LEFT_W = 236;
  const TAB_H = 36;
  const MAIN_H = H - TAB_H; // 338px

  const natureSummary =
    nature.plus && nature.minus
      ? `${BATTLE_STAT_LABEL[nature.plus]} +${Math.round((nature.plusMult - 1) * 100)}% · ${BATTLE_STAT_LABEL[nature.minus]} -${Math.round((1 - nature.minusMult) * 100)}%`
      : '均衡无增减';

  const hoveredSkill =
    tab === 'skills' && hoveredSkillSlot !== null && selected.skillIds[hoveredSkillSlot]
      ? getSkill(selected.skillIds[hoveredSkillSlot])
      : null;

  const tabs: ReadonlyArray<{ key: InternalTab; label: string }> = [
    { key: 'info', label: '精灵资料' },
    { key: 'stats', label: '精灵能力' },
    { key: 'skills', label: '精灵技能' },
    { key: 'items', label: '精灵道具' },
  ];

  // Compact sprite size in items tab so inline item action card sits cleanly inside center stage
  const isItemsTab = tab === 'items';
  const hasExtraItemPicker = Boolean(isItemsTab && (activeItem?.evBoost || (activeItem?.natureTonic && natureMode === 'preset')));
  const stageSpriteMax = isItemsTab ? (hasExtraItemPicker ? 102 : 122) : 172;

  return (
    <div
      className="j92-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="精灵背包"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="j92bag-shell j92-modal-box" data-modal="party" style={{ width: W, height: H }}>
        {/* Clipped chamfered mahogany window */}
        <div
          className="j92-surface"
          style={{
            clipPath: `polygon(22px 0, 100% 0, 100% ${MAIN_H}px, ${W - 22}px 100%, 0 100%, 0 22px)`,
          }}
        >
          {/* LEFT COLUMN: 6 Iconic 2013 Slanted Metallic Pet Strips (full height 374px) */}
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              bottom: 0,
              width: LEFT_W,
              padding: '10px 15px 12px 9px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              zIndex: 5,
            }}
          >
            {Array.from({ length: MAX_PARTY_SIZE }).map((_, idx) => {
              const p = save.party[idx] ?? null;
              const pMaxHp = p ? calcStats(p, costumeBonus).hp : 1;
              return (
                <PartyStripRow
                  key={p?.uid ?? `empty-${idx}`}
                  inst={p}
                  idx={idx}
                  maxHp={pMaxHp}
                  isActive={Boolean(p && p.uid === selected.uid)}
                  isLead={idx === 0}
                  isDragging={dragIdx === idx}
                  isDropTarget={dropIdx === idx && dragIdx !== null && dragIdx !== idx}
                  isSwapSource={swapSourceIdx === idx}
                  canDrag={Boolean(p && save.party.length > 1)}
                  onHoverTip={(show) => setShowDragHint(show)}
                  onSelect={() => {
                    if (!p) return;
                    if (swapSourceIdx !== null) {
                      if (swapSourceIdx === idx) setSwapSourceIdx(null);
                      else swapPartyOrder(swapSourceIdx, idx);
                      return;
                    }
                    audio.playSfx('click');
                    setSelectedUid(p.uid);
                    setShowSixStarDrawer(false);
                  }}
                  onStartSwap={() => {
                    if (!p) return;
                    audio.playSfx('click');
                    if (swapSourceIdx === idx) {
                      setSwapSourceIdx(null);
                      return;
                    }
                    if (swapSourceIdx !== null) {
                      swapPartyOrder(swapSourceIdx, idx);
                      return;
                    }
                    setSwapSourceIdx(idx);
                    onToast(`已选中「${spriteName(p)}」，再点另一只精灵即可互换顺序！`);
                  }}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', String(idx));
                    setDragIdx(idx);
                  }}
                  onDragOver={(e) => {
                    const hasPayload = dragIdx !== null || Boolean(e.dataTransfer?.types?.length);
                    if (!hasPayload || dragIdx === idx) return;
                    e.preventDefault();
                    setDropIdx(idx);
                  }}
                  onDragLeave={() => setDropIdx((cur) => (cur === idx ? null : cur))}
                  onDrop={(e) => {
                    e.preventDefault();
                    let from = dragIdx;
                    if (from === null) {
                      const parsed = Number(e.dataTransfer?.getData('text/plain'));
                      if (Number.isInteger(parsed)) from = parsed;
                    }
                    if (from !== null && from !== idx) {
                      swapPartyOrder(from, idx);
                    }
                    setDragIdx(null);
                    setDropIdx(null);
                  }}
                  onDragEnd={() => {
                    setDragIdx(null);
                    setDropIdx(null);
                  }}
                />
              );
            })}

            {/* Authentic 2013 subtle drag-reorder tooltip (matches modal_10c_pet_bag_skills_water_243603) */}
            {(showDragHint || swapSourceIdx !== null) && save.party.length > 1 && (
              <div
                style={{
                  position: 'absolute',
                  left: 22,
                  bottom: 3,
                  zIndex: 18,
                  padding: '1px 7px',
                  borderRadius: 2,
                  background: 'rgba(18, 5, 1, 0.92)',
                  border: '1px solid #C88446',
                  color: swapSourceIdx !== null ? '#7DD3FC' : '#F6D8A4',
                  fontSize: 9.5,
                  fontWeight: 800,
                  pointerEvents: 'none',
                  whiteSpace: 'nowrap',
                }}
              >
                {swapSourceIdx !== null ? '点选另一只精灵互换位置' : '拖动精灵更换出战顺序'}
              </div>
            )}
          </div>

          {/* RIGHT MAIN PANEL (476 × 338 px) */}
          <div
            style={{
              position: 'absolute',
              left: LEFT_W,
              top: 0,
              right: 0,
              height: MAIN_H,
              padding: '9px 14px 8px 12px',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            {/* Subtle giant concentric Pokéball emblem behind pet showcase (7k7k_639207) */}
            <div style={{ position: 'absolute', left: 10, top: 20, width: 226, height: 280, pointerEvents: 'none' }}>
              <StageBallWatermark size={190} opacity={0.075} />
            </div>

            {/* TOP HEADER: 亲密程度 + 5 3D ruby hearts (or EXP bar on items tab!) */}
            <div
              style={{
                position: 'relative',
                zIndex: 6,
                height: 28,
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                paddingLeft: 8,
                paddingRight: 10,
              }}
            >
              {isItemsTab ? (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: 230 }}>
                    <span className="j92-stroke-sm" style={{ fontSize: 10.5, fontWeight: 900, color: '#F2C98A', whiteSpace: 'nowrap' }}>
                      升级经验
                    </span>
                    <div
                      style={{
                        flex: 1,
                        height: 12,
                        borderRadius: 2,
                        background: '#120804',
                        border: '1.1px solid #60A5FA',
                        overflow: 'hidden',
                        position: 'relative',
                      }}
                    >
                      <div
                        style={{
                          width: `${expPct}%`,
                          height: '100%',
                          background: 'linear-gradient(180deg, #7DD3FC 0%, #0284C7 100%)',
                          transition: 'width 260ms ease-out',
                        }}
                      />
                      <span
                        className="tabular j92-stroke-sm"
                        style={{
                          position: 'absolute',
                          inset: 0,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: 9,
                          fontWeight: 900,
                          color: '#FFFFFF',
                        }}
                      >
                        {selected.level >= MAX_LEVEL ? '已满级' : `${expPct}% · 差 ${remainExp.toLocaleString()}`}
                      </span>
                    </div>
                  </div>
                  <div style={{ width: 204, textAlign: 'center', fontSize: 11.5, fontWeight: 900, color: '#F6CC88' }}>
                    请点击使用道具
                  </div>
                </>
              ) : (
                <>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <span className="j92-stroke-sm" style={{ fontSize: 12.5, fontWeight: 900, color: '#F4C98B', letterSpacing: '0.03em' }}>
                      亲密程度：{intimacyWord}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        audio.playSfx('click');
                        setShowSixStarDrawer((v) => !v);
                      }}
                      title="查看六星评定明细"
                      className={`j92-pill ${showSixStarDrawer ? 'is-active' : ''}`}
                      style={{ height: 18, fontSize: 9.8, padding: '0 6px' }}
                    >
                      ★ {litStarCount}/6
                    </button>
                  </div>

                  {/* 5 iconic 3D ruby red hearts (img2.6 RGBA!) */}
                  <div
                    title={`亲密度 ${friendship}/5（${intimacyWord}）`}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
                  >
                    {[1, 2, 3, 4, 5].map((i) => (
                      <img
                        key={i}
                        src={assetUrl(UI_ICON.heart)}
                        alt=""
                        aria-hidden="true"
                        draggable={false}
                        onError={handleImgError}
                        style={{
                          width: 24,
                          height: 24,
                          objectFit: 'contain',
                          opacity: i <= friendship ? 1 : 0.2,
                          filter: i <= friendship ? 'drop-shadow(0 1px 3px rgba(0,0,0,0.65))' : 'grayscale(0.9)',
                        }}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* TWO-COLUMN CONTENT: Center Hero Stage + Right Tab Content */}
            <div
              style={{
                position: 'relative',
                zIndex: 5,
                flex: 1,
                minHeight: 0,
                display: 'grid',
                gridTemplateColumns: isItemsTab ? '234px 1fr' : '226px 1fr',
                gap: 10,
                alignItems: 'stretch',
              }}
            >
              {/* CENTER HERO STAGE */}
              <div
                style={{
                  position: 'relative',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  minHeight: 0,
                }}
              >
                {/* Live HP mini strip on items tab */}
                {isItemsTab && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 4px', marginBottom: 2 }}>
                    <span className="j92-stroke-sm" style={{ fontSize: 10, fontWeight: 900, color: '#8CFF4A', width: 24 }}>
                      体力
                    </span>
                    <div className="j92-hp-track" style={{ height: 11 }}>
                      <div className="j92-hp-fill" style={{ width: `${hpPct}%`, background: getHpBarFill(selected.hp, stats.hp) }} />
                      <span className="j92-hp-text tabular j92-stroke-sm">
                        {selected.hp}/{stats.hp}
                      </span>
                    </div>
                  </div>
                )}

                {/* Orbiting hand-drawn 2013 medallions (hidden down to 2 on cramped items picker) */}
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: isItemsTab ? 18 : 6,
                    zIndex: 8,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: isItemsTab ? 4 : 7,
                  }}
                >
                  <button
                    type="button"
                    className={`j92-medallion ${isShowingBase ? 'is-lit' : ''}`}
                    disabled={!isEvolved}
                    onClick={() => handleToggleStage(false)}
                    title={isEvolved ? '切换最高形态 / 幼体萌态（不影响实力）' : '当前已是初始形态'}
                    style={isItemsTab ? { width: 40, height: 36 } : undefined}
                  >
                    <img
                      src={assetUrl(UI_ICON.stage)}
                      alt="最高形态"
                      onError={handleImgError}
                      style={isItemsTab ? { width: 31, height: 31 } : undefined}
                    />
                    <span className="j92-medallion-label">{isShowingBase ? '幼体萌态' : '最高形态'}</span>
                  </button>

                  <button
                    type="button"
                    className={`j92-medallion ${isFollowing ? 'is-lit' : ''}`}
                    onClick={handleSetFollow}
                    title={isFollowing ? '当前正在跟随并首发' : '设为跟随伙伴并排至首位出战'}
                    style={isItemsTab ? { width: 40, height: 36 } : undefined}
                  >
                    <img
                      src={assetUrl(UI_ICON.follow)}
                      alt="跟随"
                      onError={handleImgError}
                      style={isItemsTab ? { width: 31, height: 31 } : undefined}
                    />
                    <span className="j92-medallion-label">{isFollowing ? '跟随中' : '跟随'}</span>
                  </button>

                  {!isItemsTab && (
                    <button
                      type="button"
                      className="j92-medallion"
                      onClick={() => {
                        audio.playSfx('click');
                        setShowStorage(true);
                      }}
                      title={`打开精灵仓库（共 ${save.storage.length} 只）`}
                    >
                      <img src={assetUrl(UI_ICON.storage)} alt="仓库" onError={handleImgError} />
                      <span className="j92-medallion-label">仓库</span>
                    </button>
                  )}

                  {!isItemsTab && (canRegularEvolve || canMegaEvolve) && (
                    <button
                      type="button"
                      className="j92-medallion is-mega"
                      onClick={() => {
                        if (canRegularEvolve) handleEvolve();
                        else {
                          audio.playSfx('click');
                          onRequestMegaEvo(selected);
                        }
                      }}
                      title={canRegularEvolve ? '点击立即进化！' : '点击觉醒超进化！'}
                    >
                      <img src={assetUrl(UI_ICON.mega)} alt={canRegularEvolve ? '进化' : '超进化'} onError={handleImgError} />
                      <span className="j92-medallion-label">{canRegularEvolve ? '进化' : '超进化'}</span>
                    </button>
                  )}
                </div>

                {/* Main sprite + glowing rainbow / gold pedestal (feet planted right on ring!) */}
                <div
                  style={{
                    position: 'relative',
                    flex: 1,
                    minHeight: 0,
                    display: 'flex',
                    alignItems: 'flex-end',
                    justifyContent: 'center',
                    paddingLeft: 32,
                  }}
                >
                  <div
                    className={hasRainbowPedestal ? 'j92-pedestal-rainbow' : 'j92-pedestal-classic'}
                    style={
                      isItemsTab
                        ? { width: 122, height: 24, left: 'calc(50% + 16px)', bottom: 2 }
                        : { left: 'calc(50% + 16px)', bottom: 4 }
                    }
                  />
                  <div
                    style={{
                      position: 'relative',
                      zIndex: 3,
                      marginBottom: isItemsTab ? 8 : 14,
                    }}
                  >
                    <SpriteArt
                      speciesId={displaySpeciesId}
                      isShiny={selected.isShiny}
                      maxSize={stageSpriteMax}
                      alt={displayName}
                      className="sprite-idle"
                    />
                  </div>

                  {/* Centered floating feedback pop */}
                  {feedPop && (
                    <div
                      key={feedPop.id}
                      className="j92-float-pop tabular j92-stroke-gold"
                      style={{
                        position: 'absolute',
                        top: 8,
                        left: 'calc(50% + 14px)',
                        zIndex: 15,
                        padding: '2px 10px',
                        borderRadius: 999,
                        background: 'linear-gradient(180deg, #FFF59D 0%, #F59E0B 100%)',
                        border: '1.6px solid #2A0D02',
                        color: '#FFFDF2',
                        fontSize: 12,
                        fontWeight: 900,
                        whiteSpace: 'nowrap',
                        pointerEvents: 'none',
                        boxShadow: '0 3px 10px rgba(0,0,0,0.65)',
                      }}
                    >
                      {feedPop.text}
                    </div>
                  )}
                </div>

                {/* Bottom of Center Stage: Hex Star Crest + 5 Crowns (or Selected Item Use Card on items tab!) */}
                {isItemsTab && activeItem && activePill ? (
                  <div
                    style={{
                      position: 'relative',
                      zIndex: 9,
                      marginTop: 4,
                      padding: '6px 8px',
                      borderRadius: 3,
                      background: 'linear-gradient(180deg, rgba(36, 11, 3, 0.96) 0%, rgba(16, 4, 1, 0.98) 100%)',
                      border: '1.4px solid #C88446',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4.5,
                      flexShrink: 0,
                    }}
                  >
                    {/* Header row: name + effect badge + owned */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
                        <span style={{ fontSize: 11.5, fontWeight: 900, color: '#FFF3D4', whiteSpace: 'nowrap' }}>
                          {activeItem.name}
                        </span>
                        <span
                          style={{
                            fontSize: 9,
                            fontWeight: 900,
                            padding: '0.5px 4.5px',
                            borderRadius: 2,
                            background: activePill.bg,
                            color: activePill.color,
                            border: `0.9px solid ${activePill.border}`,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {activePill.label}
                        </span>
                      </div>
                      <span className="tabular" style={{ fontSize: 10, fontWeight: 800, color: activeItemOwned > 0 ? '#FDE68A' : '#FCA5A5', flexShrink: 0 }}>
                        ×{activeItemOwned}
                      </span>
                    </div>

                    {/* EV Fruit 6-stat compact grid (3×2 full Chinese names!) */}
                    {activeItem.evBoost && (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 2.5 }}>
                        {STAT_META.map((sm) => (
                          <button
                            key={sm.key}
                            type="button"
                            className={`j92-pill ${evStat === sm.key ? 'is-active' : ''}`}
                            onClick={() => {
                              audio.playSfx('click');
                              setEvStat(sm.key);
                            }}
                            title={`${sm.label} 当前努力 ${selected.evs[sm.key]}/${MAX_EV_SINGLE}`}
                            style={{ height: 19, padding: 0, justifyContent: 'center', fontSize: 9.5 }}
                          >
                            {sm.label}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Nature Tonic separated mode switch + target pills (current nature disabled!) */}
                    {activeItem.natureTonic && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                          <div className="j92-seg" role="group" aria-label="性格培育方式">
                            <button
                              type="button"
                              disabled={!upgradedNature}
                              className={natureMode === 'upgrade' ? 'is-active' : ''}
                              onClick={() => setNatureMode('upgrade')}
                            >
                              {upgradedNature ? `升→${upgradedNature}` : '已满Ⅲ阶'}
                            </button>
                            <button
                              type="button"
                              className={natureMode === 'preset' ? 'is-active' : ''}
                              onClick={() => setNatureMode('preset')}
                            >
                              定向Ⅱ阶
                            </button>
                          </div>
                          <span style={{ fontSize: 9.2, color: '#D4AF80', fontWeight: 700, whiteSpace: 'nowrap' }}>
                            现:{selected.nature}
                          </span>
                        </div>
                        {natureMode === 'preset' && (
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 2.5 }}>
                            {POPULAR_T2_NATURE_NAMES.map((natName) => {
                              const isCur = selected.nature === natName;
                              const tip = formatNatureTip(natName);
                              return (
                                <button
                                  key={natName}
                                  type="button"
                                  disabled={isCur}
                                  title={isCur ? `${natName}（当前性格）` : tip}
                                  className={`j92-pill ${targetNature === natName && !isCur ? 'is-active' : ''}`}
                                  onClick={() => setTargetNature(natName)}
                                  style={{ height: 18, padding: 0, justifyContent: 'center', fontSize: 9.4 }}
                                >
                                  {natName}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Description, nature preview, or disabled reason (never awkwardly truncated!) */}
                    <div
                      style={{
                        fontSize: 9.5,
                        fontWeight: 700,
                        lineHeight: 1.28,
                        color: activeItemCheck.ok ? (activeItem.natureTonic ? '#BAE6FD' : '#DFC29A') : '#FCA5A5',
                      }}
                    >
                      {!activeItemCheck.ok
                        ? activeItemCheck.reason
                        : activeItem.natureTonic
                          ? natureMode === 'upgrade' && upgradedNature
                            ? `将升阶为【${upgradedNature}】性格（强化原有增幅）`
                            : `目标【${targetNature}】：${formatNatureTip(targetNature)}`
                          : activeItem.evBoost
                            ? `${STAT_META.find((s) => s.key === evStat)?.label}当前努力 ${selected.evs[evStat]}/${MAX_EV_SINGLE}，总计 ${totalEv}/${MAX_EV_TOTAL}`
                            : activeItem.description}
                    </div>

                    {/* Stepper (when batchable) + Gold CTA */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      {supportsBatchQty(activeItem) && activeItemOwned > 0 ? (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          <button
                            type="button"
                            className="j92-pill"
                            aria-label="减少数量"
                            disabled={!activeItemCheck.ok || clampedQty <= 1}
                            onClick={() => setItemQty((q) => Math.max(1, q - 1))}
                            style={{ width: 20, height: 22, padding: 0, justifyContent: 'center', fontSize: 13 }}
                          >
                            −
                          </button>
                          <span className="tabular" style={{ minWidth: 18, textAlign: 'center', fontSize: 11, fontWeight: 900, color: activeItemCheck.ok ? '#FFF4D2' : '#7D5E46' }}>
                            {clampedQty}
                          </span>
                          <button
                            type="button"
                            className="j92-pill"
                            aria-label="增加数量"
                            disabled={!activeItemCheck.ok || clampedQty >= maxStepQty}
                            onClick={() => setItemQty((q) => Math.min(maxStepQty, q + 1))}
                            style={{ width: 20, height: 22, padding: 0, justifyContent: 'center', fontSize: 13 }}
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <span className="tabular" style={{ fontSize: 9.4, fontWeight: 700, color: '#B8895C' }}>
                          努力 {totalEv}/{MAX_EV_TOTAL} · {allMaxIv ? '满天赋' : '可升天赋'}
                        </span>
                      )}

                      <button
                        type="button"
                        className="j92bag-btn j92bag-btn--gold j92-stroke-gold"
                        disabled={!activeItemCheck.ok}
                        onClick={handleUseItem}
                        style={{ height: 24, padding: '0 14px', fontSize: 11.5 }}
                      >
                        {getActionVerb(activeItem)}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    style={{
                      height: 32,
                      flexShrink: 0,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      paddingLeft: 8,
                    }}
                  >
                    <HexStarTierCrest
                      metal={sp.starTier.metal}
                      stars={sp.starTier.stars}
                      label={sp.starTier.label}
                      size={30}
                    />
                    <CrownStrip quality={selected.crownGrade} isShiny={selected.isShiny} size={19} />
                  </div>
                )}
              </div>

              {/* RIGHT DETAIL AREA (switches across 4 authentic bottom slanted tabs) */}
              <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
                {/* ---------- TAB 1: 精灵资料 (1:1 7k7k_639207 diagonal ribbons!) ---------- */}
                {tab === 'info' && (
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 9, padding: '2px 4px 2px 2px' }}>
                    <div className="j92-ribbon-row">
                      <span className="j92-ribbon-tag j92-stroke-gold">百科ID</span>
                      <span className="j92-ribbon-val tabular">{String(sp.dexId).padStart(3, '0')}</span>
                    </div>

                    <div className="j92-ribbon-row">
                      <span className="j92-ribbon-tag j92-stroke-gold">属 性</span>
                      <span className="j92-ribbon-val">{sp.types.join(' · ')}</span>
                    </div>

                    <div className="j92-ribbon-row">
                      <span className="j92-ribbon-tag j92-stroke-gold">身高体重</span>
                      <span className="j92-ribbon-val tabular">
                        {sp.heightM}m/{sp.weightKg}kg
                      </span>
                    </div>

                    <div>
                      <div className="j92-ribbon-row is-blue">
                        <span className="j92-ribbon-tag j92-stroke-sm">性 格</span>
                        <span className="j92-ribbon-val">{formatNatureDisplay(selected.nature)}</span>
                      </div>
                      <div style={{ fontSize: 9.8, fontWeight: 700, color: '#9DD8F8', paddingLeft: 84, marginTop: 2 }}>
                        {natureSummary}
                      </div>
                    </div>

                    {/* Slim glowing blue EXP bar + Combat Power readout */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 2 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 10 }}>
                        <span className="tabular" style={{ fontWeight: 900, color: '#FFD875' }}>
                          战力 {petCp.toLocaleString()}
                        </span>
                        <span className="tabular" style={{ fontWeight: 800, color: '#93C5FD' }}>
                          {selected.level >= MAX_LEVEL ? '已满级' : `差 ${remainExp.toLocaleString()} 经验`}
                        </span>
                      </div>
                      <div style={{ height: 6, borderRadius: 99, background: '#140804', border: '0.9px solid #3B82F6', overflow: 'hidden' }}>
                        <div style={{ width: `${expPct}%`, height: '100%', background: 'linear-gradient(90deg, #38BDF8, #0EA5E9)' }} />
                      </div>
                    </div>

                    {/* Dynamic evolution status hint (single crisp line!) */}
                    {(sp.evolvesTo || sp.megaTo) && (
                      <div
                        style={{
                          padding: '3px 7px',
                          borderRadius: 2,
                          background: canRegularEvolve || canMegaEvolve ? 'rgba(180, 83, 9, 0.36)' : 'rgba(20, 6, 1, 0.56)',
                          border: `1px solid ${canRegularEvolve || canMegaEvolve ? '#FACC15' : '#8A4D20'}`,
                          color: canRegularEvolve || canMegaEvolve ? '#FEF08A' : '#E5C392',
                          fontSize: 9.8,
                          fontWeight: 800,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {sp.evolvesTo && sp.evolveLevel
                          ? canRegularEvolve
                            ? `已达进化等级！点左侧「进化」`
                            : `Lv.${sp.evolveLevel} 可进化为【${getSpecies(sp.evolvesTo).name}】`
                          : sp.megaTo
                            ? canMegaEvolve
                              ? `已达超进化条件！点左侧「超进化」`
                              : `Lv.40 可觉醒超进化【${getSpecies(sp.megaTo).name}】`
                            : ''}
                      </div>
                    )}

                    {/* Concise lore caption (full 3 lines, no premature ellipsis) */}
                    <div
                      style={{
                        fontSize: 9.6,
                        lineHeight: 1.34,
                        color: '#D8B68A',
                        borderTop: '1px solid rgba(212, 138, 66, 0.28)',
                        paddingTop: 4,
                        display: '-webkit-box',
                        WebkitLineClamp: 3,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                      }}
                      title={sp.bio}
                    >
                      {sp.bio}
                    </div>
                  </div>
                )}

                {/* ---------- TAB 2: 精灵能力 (1:1 modal_13_pet_bag_radar_wuyang.png!) ---------- */}
                {tab === 'stats' && (
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', minHeight: 0, paddingTop: 2 }}>
                    {!showStatBars ? (
                      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                        <Classic2013Radar
                          ratios={radarRatios}
                          values={stats}
                          ivs={selected.ivs}
                          evs={selected.evs}
                          hoveredStat={hoveredStat}
                          onHoverStat={setHoveredStat}
                        />
                        <div
                          className="tabular"
                          style={{
                            height: 15,
                            fontSize: 9.8,
                            fontWeight: 800,
                            color: hoveredStat ? '#FEF08A' : '#C99E6E',
                            textAlign: 'center',
                            marginTop: -2,
                          }}
                        >
                          {hoveredStat
                            ? `${STAT_META.find((m) => m.key === hoveredStat)?.label} · 天赋 ${selected.ivs[hoveredStat]}/${MAX_IV} · 努力 ${selected.evs[hoveredStat]}/${MAX_EV_SINGLE}`
                            : '悬停六维图标查看天赋与努力'}
                        </div>
                      </div>
                    ) : (
                      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 9, padding: '6px 2px' }}>
                        {STAT_META.map((sm) => {
                          const val = stats[sm.key];
                          const iv = selected.ivs[sm.key];
                          const ev = selected.evs[sm.key];
                          const pct = Math.max(8, Math.min(100, Math.round((val / maxStatBar) * 100)));
                          const isBoost = nature.plus === sm.key;
                          const isNerf = nature.minus === sm.key;
                          return (
                            <div key={sm.key} className="tabular" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                              <span
                                style={{
                                  width: 28,
                                  fontSize: 10.5,
                                  fontWeight: 900,
                                  color: isBoost ? '#86EFAC' : isNerf ? '#FCA5A5' : '#F6CC88',
                                  flexShrink: 0,
                                }}
                              >
                                {sm.label}
                              </span>
                              <span
                                style={{
                                  width: 30,
                                  textAlign: 'center',
                                  fontSize: 9.2,
                                  fontWeight: 900,
                                  padding: '0.5px 2px',
                                  borderRadius: 2,
                                  background: iv >= MAX_IV ? 'rgba(234,179,8,0.28)' : 'rgba(20,6,1,0.65)',
                                  border: `0.9px solid ${iv >= MAX_IV ? '#FACC15' : '#7C451C'}`,
                                  color: iv >= MAX_IV ? '#FEF08A' : '#DFC096',
                                  flexShrink: 0,
                                }}
                              >
                                ★{iv}
                              </span>
                              <div style={{ flex: 1, height: 8, borderRadius: 2, background: '#160602', border: '0.8px solid #6E3A16', overflow: 'hidden' }}>
                                <div style={{ width: `${pct}%`, height: '100%', background: sm.color }} />
                              </div>
                              <span style={{ width: 38, textAlign: 'right', fontSize: 9, fontWeight: 700, color: '#C89F72', flexShrink: 0 }}>
                                {ev}/255
                              </span>
                              <span style={{ width: 26, textAlign: 'right', fontSize: 11.5, fontWeight: 900, color: '#FFF5DD', flexShrink: 0 }}>
                                {val}
                              </span>
                            </div>
                          );
                        })}
                        <div style={{ fontSize: 9.5, color: '#C99E6E', textAlign: 'center', marginTop: 2, whiteSpace: 'nowrap' }}>
                          ★ 天赋满 {MAX_IV} · 满级每 5 点努力 = +1 能力
                        </div>
                      </div>
                    )}

                    {/* Bottom micro bar: 总努力 + 雷达/明细切换 + 天赋/转盘 */}
                    <div
                      style={{
                        height: 24,
                        flexShrink: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 4,
                        borderTop: '1px solid rgba(212, 138, 66, 0.3)',
                        paddingTop: 3,
                      }}
                    >
                      <span className="tabular" style={{ fontSize: 9.8, fontWeight: 800, color: '#F0CA8E' }}>
                        努力 {totalEv}/{MAX_EV_TOTAL}
                      </span>
                      <div style={{ display: 'inline-flex', gap: 3 }}>
                        <button
                          type="button"
                          className={`j92-pill ${showStatBars ? 'is-active' : ''}`}
                          onClick={() => {
                            audio.playSfx('click');
                            setShowStatBars((v) => !v);
                          }}
                        >
                          {showStatBars ? '雷达' : '明细'}
                        </button>
                        <button
                          type="button"
                          className="j92-pill"
                          onClick={() => (onOpenWorkshop ? onOpenWorkshop('iv') : onOpenEvWheel())}
                        >
                          天赋
                        </button>
                        <button type="button" className="j92-pill" onClick={onOpenEvWheel}>
                          转盘
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* ---------- TAB 3: 精灵技能 (1:1 modal_10b_pet_bag_skills_fire_245247!) ---------- */}
                {tab === 'skills' && (
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', minHeight: 0, paddingTop: 2 }}>
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 8 }}>
                      {[0, 1, 2, 3].map((slotIdx) => {
                        const sid = selected.skillIds[slotIdx];
                        if (!sid) {
                          return (
                            <button
                              key={`sk-e-${slotIdx}`}
                              type="button"
                              onClick={() => {
                                audio.playSfx('click');
                                setSkillModalSlot(slotIdx);
                              }}
                              style={{
                                height: 55,
                                borderRadius: 6,
                                border: '1.4px dashed #9A5B2A',
                                background: 'rgba(18, 5, 1, 0.56)',
                                color: '#CBA070',
                                fontSize: 11,
                                fontWeight: 800,
                                cursor: 'pointer',
                              }}
                            >
                              空招式槽 {slotIdx + 1} · 点击装入
                            </button>
                          );
                        }
                        return (
                          <OctSkillCard
                            key={sid}
                            skillId={sid}
                            curPp={selected.skillPps[sid]}
                            height={55}
                            onClick={() => {
                              audio.playSfx('click');
                              setSkillModalSlot(slotIdx);
                            }}
                            onMouseEnter={() => setHoveredSkillSlot(slotIdx)}
                            onMouseLeave={() => setHoveredSkillSlot(null)}
                          />
                        );
                      })}
                    </div>

                    <div
                      style={{
                        height: 28,
                        flexShrink: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        paddingTop: 4,
                      }}
                    >
                      <span className="tabular" style={{ fontSize: 10.5, fontWeight: 800, color: '#F0CA8E' }}>
                        已领悟 {unlockedPoolCount} 招
                      </span>
                      <button
                        type="button"
                        className="j92bag-btn j92bag-btn--gold j92-stroke-gold"
                        onClick={() => {
                          audio.playSfx('click');
                          setSkillModalSlot(0);
                        }}
                        style={{ height: 24, padding: '0 12px', fontSize: 11 }}
                      >
                        更换技能
                      </button>
                    </div>
                  </div>
                )}

                {/* ---------- TAB 4: 精灵道具 (1:1 3×4 warm golden tiles!) ---------- */}
                {tab === 'items' && (
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 5, minHeight: 0 }}>
                    {/* Compact sub-category filter pills */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 3, flexShrink: 0 }}>
                      {ITEM_SUB_TABS.map((st) => (
                        <button
                          key={st.key}
                          type="button"
                          title={st.title}
                          className={`j92-pill ${itemSub === st.key ? 'is-active' : ''}`}
                          onClick={() => {
                            audio.playSfx('click');
                            setItemSub(st.key);
                          }}
                          style={{ flex: 1, justifyContent: 'center', height: 18, fontSize: 10 }}
                        >
                          {st.label}
                        </button>
                      ))}
                    </div>

                    {/* Iconic 3 cols × 4 rows warm glowing golden square grid */}
                    <div
                      style={{
                        flex: 1,
                        minHeight: 0,
                        display: 'grid',
                        gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                        gridTemplateRows: 'repeat(4, minmax(0, 1fr))',
                        gap: 5,
                      }}
                    >
                      {Array.from({ length: PET_ITEMS_PAGE_SIZE }).map((_, slotIdx) => {
                        const it = pagedPetItems[slotIdx];
                        if (!it) {
                          return (
                            <div
                              key={`it-em-${slotIdx}`}
                              data-slot-idx={slotIdx}
                              className="j92-item-tile j92-item-tile--empty"
                            />
                          );
                        }
                        const owned = save.items[it.id] ?? 0;
                        const isSel = activeItem?.id === it.id;
                        const eff = getItemEffectPill(it);
                        return (
                          <button
                            key={it.id}
                            type="button"
                            data-slot-idx={slotIdx}
                            aria-label={`${it.name} 拥有 ${owned}`}
                            title={`${it.name} · ${eff.label}（拥有 ${owned}）`}
                            onClick={() => {
                              audio.playSfx('click');
                              setSelectedItemId(it.id);
                              setItemQty(1);
                            }}
                            className={[
                              'j92-item-tile',
                              isSel ? 'is-selected' : '',
                              owned <= 0 ? 'is-zero' : '',
                            ]
                              .filter(Boolean)
                              .join(' ')}
                          >
                            <ItemSpriteIcon itemId={it.id} size={40} />
                            <span className="j92-item-qty tabular">×{owned}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Authentic centered 1/2 pager below 3×4 grid */}
                    <div
                      className="tabular"
                      style={{
                        height: 20,
                        flexShrink: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 10,
                        fontSize: 10.5,
                        fontWeight: 900,
                        color: '#F5D6A2',
                      }}
                    >
                      <button
                        type="button"
                        className="j92-pill"
                        aria-label="上一页"
                        disabled={safeItemPage <= 1}
                        onClick={() => setItemPage((p) => Math.max(1, p - 1))}
                        style={{ height: 18, padding: '0 6px' }}
                      >
                        ‹
                      </button>
                      <span>{safeItemPage}/{totalItemPages}</span>
                      <button
                        type="button"
                        className="j92-pill"
                        aria-label="下一页"
                        disabled={safeItemPage >= totalItemPages}
                        onClick={() => setItemPage((p) => Math.min(totalItemPages, p + 1))}
                        style={{ height: 18, padding: '0 6px' }}
                      >
                        ›
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Authentic 2013 floating dark-mahogany skill hover tooltip (clears 0..48px medallions!) */}
              {hoveredSkill && hoveredSkillSlot !== null && (
                <div
                  style={{
                    position: 'absolute',
                    left: 52,
                    top: Math.max(8, Math.min(182, hoveredSkillSlot * 60 + 8)),
                    width: 172,
                    zIndex: 18,
                    padding: '7px 9px',
                    borderRadius: 3,
                    background: 'rgba(20, 6, 1, 0.94)',
                    border: '1.5px solid #D98E3A',
                    boxShadow: '0 4px 14px rgba(0,0,0,0.78)',
                    pointerEvents: 'none',
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 900, color: '#FFE480', marginBottom: 2 }}>
                    {hoveredSkill.name}
                  </div>
                  <div className="tabular" style={{ fontSize: 9.8, fontWeight: 800, color: '#F5C484', marginBottom: 3 }}>
                    {hoveredSkill.power > 0 ? `威力 ${hoveredSkill.power}` : '辅助强化'}
                    {' · 命中 '}
                    {hoveredSkill.accuracy === 0 || hoveredSkill.accuracy >= 999 ? '必中' : `${hoveredSkill.accuracy}%`}
                    {' · PP '}
                    {hoveredSkill.pp}
                  </div>
                  <div style={{ fontSize: 10.2, lineHeight: 1.38, color: '#F8E7CA', fontWeight: 600 }}>
                    {hoveredSkill.description}
                  </div>
                  <div style={{ fontSize: 9, color: '#C69666', marginTop: 3 }}>点击卡片可直接更换该槽招式</div>
                </div>
              )}

              {/* Authentic 2013 translucent espresso 6-Star Rules Drawer (modal_01_pet_bag_hd_243021!) */}
              {showSixStarDrawer && !isItemsTab && (
                <div
                  role="region"
                  aria-label="六星评定规则"
                  onClick={() => setShowSixStarDrawer(false)}
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: 0,
                    width: 242,
                    zIndex: 22,
                    padding: '6px 7px',
                    borderRadius: 3,
                    background: 'rgba(18, 5, 1, 0.95)',
                    border: '1.6px solid #D9963E',
                    boxShadow: '0 6px 18px rgba(0,0,0,0.82)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4.5,
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #8A4D20', paddingBottom: 3 }}>
                    <span style={{ fontSize: 11, fontWeight: 900, color: '#FFE484' }}>
                      六星评定（{litStarCount}/6）
                    </span>
                    <span style={{ fontSize: 9, color: '#C89B6B' }}>点击收起</span>
                  </div>
                  {sixStars.map((st) => (
                    <div
                      key={st.key}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '3.5px 6px',
                        borderRadius: 2,
                        background: st.lit ? 'rgba(120, 53, 15, 0.45)' : 'rgba(34, 10, 3, 0.72)',
                        border: `1px solid ${st.lit ? '#E5A938' : '#5E2D12'}`,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 13,
                          lineHeight: 1,
                          color: st.lit ? '#FDE047' : '#5A3A24',
                          flexShrink: 0,
                        }}
                      >
                        ★
                      </span>
                      <span style={{ width: 34, fontSize: 10, fontWeight: 900, color: '#FFE8B6', flexShrink: 0 }}>
                        {st.label}
                      </span>
                      <span style={{ fontSize: 9.4, fontWeight: 700, color: st.lit ? '#FEF08A' : '#D4B286', lineHeight: 1.25 }}>
                        {st.rule}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* BOTTOM 4 SLANTED COPPER-GOLD FOLDER TABS (1:1 7k7k_639207!) */}
          <div className="j92-tabs-wrap" role="tablist" aria-label="精灵背包页签">
            {tabs.map((t) => {
              const isAct = tab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={isAct}
                  className={`j92-tab j92-stroke-gold ${isAct ? 'is-active' : ''}`}
                  onClick={() => {
                    audio.playSfx('click');
                    setTab(t.key);
                    setHoveredSkillSlot(null);
                    setShowSixStarDrawer(false);
                  }}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Crisp Adobe-Flash-vector SVG double bevel & exact diagonal seams overlay */}
        <svg className="j92-frame-svg" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          {/* Outer black ink silhouette */}
          <polygon
            points={`22,1 ${W - 1},1 ${W - 1},${MAIN_H} ${W - 22},${H - 1} 1,${H - 1} 1,22`}
            fill="none"
            stroke="#060100"
            strokeWidth="3.2"
          />
          {/* Inner warm copper-gold bevel hairline */}
          <polygon
            points={`23,2.2 ${W - 2.2},2.2 ${W - 2.2},${MAIN_H - 0.6} ${W - 22.8},${H - 2.2} 2.2,${H - 2.2} 2.2,23`}
            fill="none"
            stroke="#D9A06C"
            strokeWidth="1.6"
          />
          {/* Vertical divider between left 6-pet column & right panel + bottom diagonal chamfer into tabs */}
          <polyline
            points={`${LEFT_W},2 ${LEFT_W},${MAIN_H} ${LEFT_W - 22},${H - 2}`}
            fill="none"
            stroke="#060100"
            strokeWidth="3.4"
          />
          <polyline
            points={`${LEFT_W},2 ${LEFT_W},${MAIN_H} ${LEFT_W - 22},${H - 2}`}
            fill="none"
            stroke="#D9A06C"
            strokeWidth="1.5"
          />
          {/* Horizontal seam between right panel & bottom 4 slanted tabs */}
          <line x1={LEFT_W} y1={MAIN_H} x2={W - 2} y2={MAIN_H} stroke="#060100" strokeWidth="3.2" />
          <line x1={LEFT_W} y1={MAIN_H} x2={W - 2} y2={MAIN_H} stroke="#D9A06C" strokeWidth="1.4" />
          {/* 3 slanted black diagonal tab dividers */}
          {[1, 2, 3].map((k) => {
            const topX = LEFT_W + (k * (W - LEFT_W)) / 4;
            return (
              <line
                key={k}
                x1={topX}
                y1={MAIN_H}
                x2={topX - 22}
                y2={H - 2}
                stroke="#090201"
                strokeWidth="2.8"
              />
            );
          })}
        </svg>

        {/* Authentic 2013 square chamfered copper [X] close button perched top-right */}
        <button type="button" className="j92-close" aria-label="关闭" onClick={onClose}>
          <CloseXIcon />
        </button>

        {/* In-place dark-mahogany Level-Up Growth Overlay */}
        {levelUpData && (
          <PartyLevelUpOverlay data={levelUpData} onClose={() => setLevelUpData(null)} />
        )}
      </div>
    </div>
  );
};

export default PartyModal;
