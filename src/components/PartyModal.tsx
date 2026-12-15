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
  isSpriteShiny,
  resetEvsToPool,
  toggleDisplayStage,
  upgradeIv,
  useLevelUpDish,
  useQualityCapsule,
} from '../engine/core.ts';
import { ensureV3State } from '../engine/save.ts';
import {
  CrownStrip,
  GhibliEmptySlot,
  GhibliSelect,
  ItemSpriteIcon,
  type GhibliSelectOption,
} from './FlashChrome.tsx';
import { HandPaintedIcon } from './Icons.tsx';
import { CollectionPortrait, PortraitButton } from './CollectionPortrait.tsx';
import { ElementalCrestGlyph, ElementalPedestal } from './party/ElementalPedestal.tsx';
import { PartySpriteStrip } from './party/PartySpriteStrip.tsx';
import '../styles/wave24-2013.css';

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
  { key: 'all', label: '全部', title: '全部精灵道具' },
  { key: 'heal', label: '恢复', title: '体力与 PP 恢复' },
  { key: 'exp', label: '经验', title: '经验甜甜圈与大餐' },
  { key: 'ev', label: '修炼', title: '努力值与天赋石' },
  { key: 'train', label: '培育', title: '性格/品阶/外观培育' },
];

const QUICK_STORAGE_TYPES: ReadonlyArray<ElementType> = ['火', '水', '草', '电'];
const STARTER_LOCK_HINT =
  '仅开局第1只伴生主宠锁定随身（享有61级以上吃经验果实的专属特权）；剧情赠宠与其余精灵均可自由存入仓库。';
const PET_ITEMS_PAGE_SIZE = 12;
const STORAGE_PAGE_SIZE = 15;

const UI_ICON = {
  stage: './assets/ui/party_badge_stage.png',
  follow: './assets/ui/party_badge_follow.png',
  storage: './assets/ui/party_badge_storage.png',
  mega: './assets/ui/party_badge_mega.png',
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
    return { label: '幼体萌态切换', bg: '#581C87', color: '#E9D5FF', border: '#C084FC' };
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
      item.levelUpOne ||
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
  const cap = Math.max(1, Math.min(Math.floor(requested) || 1, owned, 99));
  if (!supportsBatchQty(item)) return 1;
  if (item.levelUpOne) {
    const levelsNeeded = Math.max(0, MAX_LEVEL - pet.level);
    return Math.max(0, Math.min(cap, levelsNeeded));
  }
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
      if (item.id.startsWith('donut_') && lv >= 61 && !pet.isStarter) break;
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

function applyBatchLevelUpDishes(
  pet: SpriteInstance,
  count: number,
  costumeBonus?: CostumeDef['bonus'],
): { used: number; gain: LevelUpGain | null } {
  const maxRuns = Math.max(0, Math.min(count, MAX_LEVEL - pet.level, 99));
  if (maxRuns <= 0) return { used: 0, gain: null };
  let used = 0;
  let firstGain: LevelUpGain | null = null;
  let lastGain: LevelUpGain | null = null;
  const learnedSet = new Set<string>();
  let latestEvo: string | undefined;

  for (let i = 0; i < maxRuns; i += 1) {
    const g = useLevelUpDish(pet, costumeBonus);
    if (!g) break;
    used += 1;
    if (!firstGain) firstGain = g;
    lastGain = g;
    for (const sid of g.newlyLearnedSkillIds) learnedSet.add(sid);
    if (g.canEvolveTo) latestEvo = g.canEvolveTo;
  }
  if (!firstGain || !lastGain || used <= 0) return { used: 0, gain: null };

  const merged: LevelUpGain = {
    fromLevel: firstGain.fromLevel,
    toLevel: lastGain.toLevel,
    before: firstGain.before,
    after: lastGain.after,
    delta: {
      hp: lastGain.after.hp - firstGain.before.hp,
      atk: lastGain.after.atk - firstGain.before.atk,
      def: lastGain.after.def - firstGain.before.def,
      spatk: lastGain.after.spatk - firstGain.before.spatk,
      spdef: lastGain.after.spdef - firstGain.before.spdef,
      spd: lastGain.after.spd - firstGain.before.spd,
    },
    newlyLearnedSkillIds: Array.from(learnedSet),
    canEvolveTo: latestEvo,
  };
  return { used, gain: merged };
}

function useLayerEscape(onEscape: () => void): void {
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
  const shadow = softShadow ? 'drop-shadow(0 4px 8px rgba(30, 11, 3, 0.45))' : '';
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

/** Faint triangular-clasp Pokéball watermark behind parchment showcase */
const StageBallWatermark: React.FC<{ size?: number; opacity?: number }> = ({
  size = 210,
  opacity = 0.06,
}) => (
  <svg
    aria-hidden="true"
    width={size}
    height={size}
    viewBox="0 0 200 200"
    style={{
      position: 'absolute',
      left: '50%',
      top: '50%',
      transform: 'translate(-50%, -50%)',
      opacity,
      pointerEvents: 'none',
    }}
  >
    <circle cx="100" cy="100" r="88" fill="none" stroke="#8E4A20" strokeWidth="12" />
    <path d="M14 100 H64 M136 100 H186" stroke="#8E4A20" strokeWidth="12" strokeLinecap="round" />
    <polygon points="100,60 134,122 66,122" fill="none" stroke="#8E4A20" strokeWidth="10" strokeLinejoin="round" />
    <circle cx="100" cy="100" r="56" fill="none" stroke="#8E4A20" strokeWidth="3" />
  </svg>
);

const ShieldLockGlyph: React.FC<{ size?: number; locked?: boolean }> = ({ size = 12, locked = true }) => (
  <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden="true" style={{ flexShrink: 0 }}>
    <path
      d="M9 1.5L15.2 4.2V9.2C15.2 12.8 12.5 15.4 9 16.6C5.5 15.4 2.8 12.8 2.8 9.2V4.2L9 1.5Z"
      fill={locked ? '#FFE878' : '#7F1D1D'}
      stroke="#160502"
      strokeWidth="1.8"
      strokeLinejoin="round"
    />
    {locked ? (
      <>
        <rect x="6.2" y="8.2" width="5.6" height="4.4" rx="1" fill="#160502" />
        <path d="M7.2 8.2V6.8a1.8 1.8 0 0 1 3.6 0v1.4" fill="none" stroke="#160502" strokeWidth="1.5" />
      </>
    ) : (
      <path d="M6.4 6.4L11.6 11.6M11.6 6.4L6.4 11.6" stroke="#FEE2E2" strokeWidth="1.8" strokeLinecap="round" />
    )}
  </svg>
);

/** 2013 Glowing Cyan Energy Hex Radar with Crimson + / Sky-Blue - Nature Badges */
const PartyHexRadar: React.FC<{
  ratios: Record<StatKey, number>;
  values: Record<StatKey, number>;
  naturePlus?: BattleStatKey | null;
  natureMinus?: BattleStatKey | null;
  activeKey: StatKey | null;
  onSelectAxis: (k: StatKey | null) => void;
  size?: number;
}> = ({ ratios, values, naturePlus, natureMinus, activeKey, onSelectAxis, size = 286 }) => {
  const uid = useId();
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.285;
  const axes: ReadonlyArray<{ key: StatKey; label: string; angle: number }> = [
    { key: 'hp', label: '体力', angle: -90 },
    { key: 'spatk', label: '特攻', angle: -30 },
    { key: 'spdef', label: '特防', angle: 30 },
    { key: 'spd', label: '速度', angle: 90 },
    { key: 'def', label: '防御', angle: 150 },
    { key: 'atk', label: '攻击', angle: 210 },
  ];
  const pt = (deg: number, scale: number) => {
    const rad = (deg * Math.PI) / 180;
    return [cx + Math.cos(rad) * r * scale, cy + Math.sin(rad) * r * scale] as const;
  };
  const hexPath = (scale: number) => axes.map((a) => pt(a.angle, scale).join(',')).join(' ');
  const dataPath = axes
    .map((a) => pt(a.angle, Math.max(0.18, Math.min(1, ratios[a.key] ?? 0.5))).join(','))
    .join(' ');

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      style={{ display: 'block', margin: '0 auto', overflow: 'visible' }}
    >
      <defs>
        <radialGradient id={`w24CyanFill-${uid}`} cx="50%" cy="48%" r="58%">
          <stop offset="0%" stopColor="#94FAFF" stopOpacity="0.88" />
          <stop offset="52%" stopColor="#2CC5FF" stopOpacity="0.68" />
          <stop offset="100%" stopColor="#0C62C4" stopOpacity="0.54" />
        </radialGradient>
        <radialGradient id={`w24CyanHalo-${uid}`} cx="50%" cy="50%" r="55%">
          <stop offset="0%" stopColor="#38E8FF" stopOpacity="0.24" />
          <stop offset="100%" stopColor="#38E8FF" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx={cx} cy={cy} r={r * 1.18} fill={`url(#w24CyanHalo-${uid})`} />
      {[0.33, 0.66, 1].map((sc, idx) => (
        <polygon
          key={sc}
          points={hexPath(sc)}
          fill={idx === 2 ? 'rgba(20, 7, 3, 0.7)' : 'none'}
          stroke={idx === 2 ? '#F4C453' : 'rgba(244, 196, 83, 0.34)'}
          strokeWidth={idx === 2 ? 2.4 : 1.2}
        />
      ))}
      {axes.map((a) => {
        const [x, y] = pt(a.angle, 1);
        return (
          <line
            key={a.key}
            x1={cx}
            y1={cy}
            x2={x}
            y2={y}
            stroke="rgba(244, 196, 83, 0.4)"
            strokeWidth="1.2"
          />
        );
      })}
      <polygon
        points={dataPath}
        fill={`url(#w24CyanFill-${uid})`}
        stroke="#7EF6FF"
        strokeWidth="3"
        strokeLinejoin="round"
        style={{ filter: 'drop-shadow(0 0 8px rgba(56, 224, 255, 0.68))' }}
      />
      {axes.map((a) => {
        const [dx, dy] = pt(a.angle, Math.max(0.18, Math.min(1, ratios[a.key] ?? 0.5)));
        const [lx, ly] = pt(a.angle, 1.38);
        const val = values[a.key];
        const isAct = activeKey === a.key;
        const isBoost = naturePlus === a.key;
        const isNerf = natureMinus === a.key;
        const boxW = 62;
        const boxH = 38;
        return (
          <g
            key={a.key}
            style={{ cursor: 'pointer' }}
            onMouseEnter={() => onSelectAxis(a.key)}
            onMouseLeave={() => onSelectAxis(null)}
            onClick={() => onSelectAxis(isAct ? null : a.key)}
          >
            <circle
              cx={dx}
              cy={dy}
              r={isAct ? 5.6 : 4.2}
              fill="#E0FCFF"
              stroke="#0A4C8A"
              strokeWidth="2"
            />
            <rect
              x={lx - boxW / 2}
              y={ly - boxH / 2}
              width={boxW}
              height={boxH}
              rx={8}
              fill={isAct ? '#FFE878' : '#2C0E06'}
              stroke={isAct ? '#FFFDF2' : isBoost ? '#F87171' : isNerf ? '#38BDF8' : '#D48A24'}
              strokeWidth={isAct ? 2.4 : 1.8}
            />
            <text
              x={lx - (isBoost || isNerf ? 6 : 0)}
              y={ly - 3}
              textAnchor="middle"
              fontSize="12.5"
              fontWeight="900"
              fill={isAct ? '#1E0802' : '#FFE4A3'}
            >
              {a.label}
            </text>
            {(isBoost || isNerf) && (
              <>
                <rect
                  x={lx + 11}
                  y={ly - 14}
                  width={15}
                  height={14}
                  rx={4}
                  fill={isBoost ? '#DC2626' : '#0284C7'}
                  stroke="#160502"
                  strokeWidth="1.2"
                />
                <text
                  x={lx + 18.5}
                  y={ly - 3.5}
                  textAnchor="middle"
                  fontSize="11.5"
                  fontWeight="900"
                  fill="#FFFFFF"
                >
                  {isBoost ? '+' : '-'}
                </text>
              </>
            )}
            <text
              x={lx}
              y={ly + 14}
              textAnchor="middle"
              fontSize="14.5"
              fontWeight="900"
              fill={isAct ? '#7C2D12' : '#7CEEFF'}
            >
              {val}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

const HexStarTierCrest: React.FC<{
  metal: 'bronze' | 'silver' | 'gold';
  stars: 1 | 2 | 3;
  label?: string;
  size?: number;
}> = ({ metal, stars, label, size = 36 }) => {
  const uid = useId();
  const rimTop = metal === 'gold' ? '#FFF4B0' : metal === 'silver' ? '#F8FAFC' : '#F8C59A';
  const rimBot = metal === 'gold' ? '#A16207' : metal === 'silver' ? '#475569' : '#6F330F';
  const coreTop = metal === 'gold' ? '#4B2805' : metal === 'silver' ? '#1E293B' : '#3B1908';
  const coreBot = metal === 'gold' ? '#1E0E02' : metal === 'silver' ? '#0F172A' : '#180802';
  const starFill = metal === 'gold' ? '#FDE047' : metal === 'silver' ? '#E2E8F0' : '#F59E56';

  const positions: ReadonlyArray<[number, number, number]> =
    stars === 1
      ? [[20, 20, 10.5]]
      : stars === 2
        ? [
            [13.8, 20.4, 7.2],
            [26.2, 20.4, 7.2],
          ]
        : [
            [20, 13.4, 6.0],
            [13.0, 24.4, 6.0],
            [27.0, 24.4, 6.0],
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
      <svg width={size} height={size} viewBox="0 0 40 40" style={{ filter: 'drop-shadow(0 2px 3px rgba(30,11,3,0.48))' }}>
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
          stroke="#1E0B03"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <polygon
          points="20,5.6 32.8,12.8 32.8,27.2 20,34.4 7.2,27.2 7.2,12.8"
          fill={`url(#hxc-${uid})`}
          stroke={rimTop}
          strokeWidth="1"
          strokeOpacity="0.72"
        />
        {positions.map(([cx, cy, r], i) => (
          <polygon
            key={i}
            points={starPts(cx, cy, r)}
            fill={starFill}
            stroke="#2B1202"
            strokeWidth="1.1"
            strokeLinejoin="round"
          />
        ))}
      </svg>
    </span>
  );
};

/** 2013 2-column beveled element skill card (unbroken 2-layer outline + crisp category & stat chips) */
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
  height = 68,
  onClick,
  onMouseEnter,
  onMouseLeave,
}) => {
  const sk = getSkill(skillId);
  const tm = TYPE_META[sk.type];
  const ppNow = curPp ?? sk.pp;
  const powerStr = sk.power > 0 ? String(sk.power) : sk.halfHp ? '半血' : sk.fixedDamage ? String(sk.fixedDamage) : '-';
  const catCls =
    sk.category === '物理'
      ? 'party-hd-skill-cat--phys'
      : sk.category === '特殊'
        ? 'party-hd-skill-cat--spec'
        : 'party-hd-skill-cat--stat';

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
      className={`party-hd-skill-oct-wrap${selected ? ' is-selected' : ''}${dimmed ? ' is-disabled' : ''}`}
      style={{
        height,
        outline: 'none',
      }}
    >
      <div
        className={`party-hd-skill-oct${dimmed ? ' is-disabled' : ''}`}
        style={
          dimmed
            ? undefined
            : {
                background: `linear-gradient(180deg, ${tm.highlight} 0%, ${tm.cardBg} 44%, ${tm.border} 100%)`,
              }
        }
      >
        <div className="party-hd-skill-left">
          <span
            className="party-hd-skill-emblem party-hd-stroke-sm"
            style={{
              background: dimmed
                ? 'linear-gradient(180deg, #8B8681 0%, #56524E 100%)'
                : `linear-gradient(180deg, ${tm.highlight} 0%, ${tm.bg} 55%, ${tm.border} 100%)`,
            }}
          >
            {tm.short}
          </span>
          <span className={`party-hd-skill-cat ${catCls}`}>
            {sk.category}
          </span>
        </div>

        <div className="party-hd-skill-right">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <span
              className="party-hd-stroke-sm"
              style={{
                fontSize: 14.5,
                fontWeight: 900,
                color: dimmed ? '#E5E0DA' : '#FFFFFF',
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
                  fontSize: 10,
                  fontWeight: 900,
                  padding: '1px 6px',
                  borderRadius: 5,
                  background: 'rgba(24, 9, 3, 0.82)',
                  color: '#FFE484',
                  border: '1.2px solid rgba(248, 211, 106, 0.72)',
                  flexShrink: 0,
                }}
              >
                {badgeText}
              </span>
            )}
          </div>
          <div className="party-hd-skill-divider" aria-hidden="true" />
          <div className="party-hd-skill-stats tabular">
            <span className="party-hd-skill-chip">威力 {powerStr}</span>
            <span className={`party-hd-skill-chip${ppNow === 0 ? ' party-hd-skill-chip--warn' : ''}`}>
              PP {ppNow}/{sk.pp}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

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

interface PartyLevelUpData {
  petName: string;
  displaySpeciesId: string;
  isShiny: boolean;
  expGained: number;
  dishesUsed?: number;
  gain: LevelUpGain;
}

/** Inline Level-Up Overlay (NO role="dialog" so modal stack depth stays <= 2) */
const PartyLevelUpOverlay: React.FC<{ data: PartyLevelUpData; onClose: () => void }> = ({
  data,
  onClose,
}) => {
  const { petName, displaySpeciesId, isShiny, expGained, dishesUsed, gain } = data;
  const lvDiff = Math.max(1, gain.toLevel - gain.fromLevel);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={`${petName} 升级`}
      className="party-hd-levelup-scrim"
      onClick={onClose}
    >
      <div className="party-hd-levelup-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <span className="party-hd-stroke-gold" style={{ fontSize: 18, fontWeight: 900, color: '#FFF3A8' }}>
            {petName} 升级啦！ Lv.{gain.fromLevel} → Lv.{gain.toLevel}
          </span>
          <span
            className="tabular"
            style={{
              fontSize: 12,
              fontWeight: 900,
              padding: '2px 9px',
              borderRadius: 999,
              background: '#0C4A6E',
              border: '1.6px solid #38BDF8',
              color: '#E0F2FE',
            }}
          >
            {expGained > 0
              ? `经验 +${expGained.toLocaleString()}`
              : dishesUsed && dishesUsed > 1
                ? `大餐 ×${dishesUsed} · +${lvDiff} 级`
                : `大餐 +${lvDiff} 级`}
          </span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '176px 1fr', gap: 14, alignItems: 'stretch' }}>
          <div
            style={{
              position: 'relative',
              height: 192,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 11,
              background:
                'radial-gradient(circle at 50% 48%, rgba(160, 74, 24, 0.92) 0%, #3E1508 58%, #1E0703 100%)',
              border: '2.2px solid #160502',
              boxShadow: 'inset 0 0 0 1.8px #F4C453, inset 0 -4px 12px rgba(10, 3, 1, 0.55)',
              overflow: 'hidden',
            }}
          >
            <div
              aria-hidden="true"
              style={{
                position: 'absolute',
                width: 144,
                height: 144,
                borderRadius: '50%',
                border: '2px solid rgba(255, 224, 96, 0.52)',
                background: 'radial-gradient(circle, rgba(255, 232, 130, 0.36) 0%, transparent 72%)',
                pointerEvents: 'none',
              }}
            />
            <SpriteArt
              speciesId={displaySpeciesId}
              isShiny={isShiny}
              maxSize={164}
              alt={petName}
              style={{ position: 'relative', zIndex: 1 }}
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {STAT_META.map((sm) => {
              const after = gain.after[sm.key];
              const delta = gain.delta[sm.key];
              return (
                <div key={sm.key} className="party-hd-ribbon-row tabular" style={{ height: 27 }}>
                  <span className="party-hd-ribbon-tag" style={{ width: 64, fontSize: 11.5 }}>
                    {sm.label}
                  </span>
                  <span className="party-hd-ribbon-val" style={{ fontSize: 13 }}>
                    {after}
                    {delta > 0 && <span style={{ color: '#4ADE80', marginLeft: 8 }}>+{delta}</span>}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {gain.newlyLearnedSkillIds.length > 0 && (
          <div
            style={{
              padding: '6px 12px',
              background: '#0C4A6E',
              border: '1.8px solid #64D8FF',
              borderRadius: 8,
              fontSize: 12.5,
              fontWeight: 900,
              color: '#E0F2FE',
              textAlign: 'center',
            }}
          >
            学会新招式：{gain.newlyLearnedSkillIds.map((sid: string) => `【${getSkill(sid).name}】`).join(' ')}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <button
            type="button"
            className="party-hd-btn party-hd-btn--gold"
            onClick={onClose}
            style={{ minWidth: 120, height: 32, fontSize: 13.5 }}
          >
            确 定
          </button>
        </div>
      </div>
    </div>
  );
};

type StorageSortKey = 'lv100_first' | 'cp' | 'grade' | 'dex';

const STORAGE_SORT_OPTIONS: ReadonlyArray<{ key: StorageSortKey; label: string }> = [
  { key: 'lv100_first', label: '满级优先' },
  { key: 'cp', label: '战力' },
  { key: 'grade', label: '品阶' },
  { key: 'dex', label: '图鉴号' },
];

function isHighValueProtected(inst: SpriteInstance): boolean {
  return inst.level >= MAX_LEVEL || isSpriteShiny(inst);
}

/* ============================================================================
 * 2013 Royal Crimson-Mahogany 「精灵仓库」浮窗（满级优先排序 + 满级/异色放生保护锁）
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
  const [sortBy, setSortBy] = useState<StorageSortKey>('lv100_first');
  const [protectHighValue, setProtectHighValue] = useState(true);
  const [releaseMode, setReleaseMode] = useState(false);
  const [bulkReleaseUids, setBulkReleaseUids] = useState<string[]>([]);
  const [pendingBulkRelease, setPendingBulkRelease] = useState(false);
  const [page, setPage] = useState(1);
  const [activePartyIdx, setActivePartyIdx] = useState(() => {
    const firstNonStarter = save.party.findIndex((p) => !p.isStarter);
    return firstNonStarter >= 0 ? firstNonStarter : 0;
  });
  const [selectedRef, setSelectedRef] = useState<{ zone: 'party' | 'storage'; uid: string } | null>(null);
  const [dragItem, setDragItem] = useState<{ zone: 'party' | 'storage'; idx?: number; uid: string } | null>(null);
  const [dropPartyIdx, setDropPartyIdx] = useState<number | null>(null);
  const [swapAnchorIdx, setSwapAnchorIdx] = useState<number | null>(null);
  const [pendingRelease, setPendingRelease] = useState<SpriteInstance | null>(null);

  useEffect(() => {
    audio.playSfx('uiOpen');
  }, []);

  useLayerEscape(() => {
    if (pendingBulkRelease) {
      setPendingBulkRelease(false);
    } else if (pendingRelease) {
      setPendingRelease(null);
    } else if (releaseMode) {
      setReleaseMode(false);
      setBulkReleaseUids([]);
    } else if (swapAnchorIdx !== null) {
      setSwapAnchorIdx(null);
    } else {
      onClose();
    }
  });

  const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
  const releasedTotal = save.v3?.releasedCount ?? 0;

  const extraTypeOptions: ReadonlyArray<GhibliSelectOption<string>> = useMemo(
    () => [
      { value: '', label: '更多属性…' },
      ...ALL_TYPES.filter((t) => !QUICK_STORAGE_TYPES.includes(t)).map((t) => ({
        value: t,
        label: TYPE_META[t].fullName,
      })),
    ],
    [],
  );

  const filteredStorage = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = save.storage.filter((inst) => {
      const sp = getSpecies(inst.speciesId);
      if (typeFilter !== 'ALL' && !sp.types.includes(typeFilter)) return false;
      if (!q) return true;
      return (
        sp.name.toLowerCase().includes(q) ||
        (inst.nickname ?? '').toLowerCase().includes(q) ||
        String(sp.dexId).includes(q)
      );
    });
    return [...list].sort((a, b) => {
      const spA = getSpecies(a.speciesId);
      const spB = getSpecies(b.speciesId);
      if (sortBy === 'lv100_first') {
        const aMax = a.level >= MAX_LEVEL ? 1 : 0;
        const bMax = b.level >= MAX_LEVEL ? 1 : 0;
        if (bMax !== aMax) return bMax - aMax;
        if (b.level !== a.level) return b.level - a.level;
        if (b.crownGrade !== a.crownGrade) return b.crownGrade - a.crownGrade;
        return spA.dexId - spB.dexId;
      }
      if (sortBy === 'cp') {
        const diff = calcPetCp(b, costumeBonus) - calcPetCp(a, costumeBonus);
        if (diff !== 0) return diff;
        return b.level - a.level;
      }
      if (sortBy === 'grade') {
        const bShiny = isSpriteShiny(b) ? 1 : 0;
        const aShiny = isSpriteShiny(a) ? 1 : 0;
        if (bShiny !== aShiny) return bShiny - aShiny;
        if (b.crownGrade !== a.crownGrade) return b.crownGrade - a.crownGrade;
        return b.level - a.level;
      }
      if (spA.dexId !== spB.dexId) return spA.dexId - spB.dexId;
      return b.level - a.level;
    });
  }, [save.storage, query, typeFilter, sortBy, costumeBonus]);

  const totalPages = Math.max(1, Math.ceil(filteredStorage.length / STORAGE_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStorage = filteredStorage.slice(
    (safePage - 1) * STORAGE_PAGE_SIZE,
    safePage * STORAGE_PAGE_SIZE,
  );

  useEffect(() => {
    setPage(1);
    setSelectedRef((prev) => (prev?.zone === 'storage' ? null : prev));
    setPendingRelease(null);
  }, [query, typeFilter, sortBy]);

  useEffect(() => {
    if (protectHighValue) {
      setBulkReleaseUids((prev) =>
        prev.filter((uid) => {
          const hit = save.storage.find((s) => s.uid === uid);
          return Boolean(hit && !hit.isStarter && !isHighValueProtected(hit));
        }),
      );
    }
  }, [protectHighValue, save.storage]);

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const selectedPet = useMemo(() => {
    if (!selectedRef) return null;
    if (selectedRef.zone === 'storage') {
      const hit = save.storage.find((s) => s.uid === selectedRef.uid);
      return hit ? { zone: 'storage' as const, inst: hit } : null;
    }
    const hit = save.party.find((p) => p.uid === selectedRef.uid);
    return hit ? { zone: 'party' as const, inst: hit } : null;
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
    audio.playSfx('cardSnap');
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
      onToast(`「${spriteName(pPet)}」是开局伴生主宠，${STARTER_LOCK_HINT}`);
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
      onToast(`「${nm}」是开局伴生主宠，${STARTER_LOCK_HINT}`);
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
    audio.playSfx('cardSnap');
    onToast(`「${nm}」已放回精灵仓库。`);
  };

  const isLockedFromRelease = (inst: SpriteInstance): boolean =>
    Boolean(inst.isStarter || (protectHighValue && isHighValueProtected(inst)));

  const toggleBulkReleaseUid = (inst: SpriteInstance) => {
    if (inst.isStarter) {
      audio.playSfx('heartPop');
      onToast(`「${spriteName(inst)}」是你的初始伙伴，受永久保护！`);
      return;
    }
    if (protectHighValue && isHighValueProtected(inst)) {
      audio.playSfx('errorBuzz');
      onToast(`「${spriteName(inst)}」受满级/异色保护锁保护！如需放生请先关闭「满级/异色保护」。`);
      return;
    }
    audio.playSfx('cardSnap');
    setPendingBulkRelease(false);
    setBulkReleaseUids((prev) =>
      prev.includes(inst.uid) ? prev.filter((u) => u !== inst.uid) : [...prev, inst.uid],
    );
  };

  const confirmBulkRelease = () => {
    const validTargets = bulkReleaseUids
      .map((uid) => save.storage.find((s) => s.uid === uid))
      .filter((inst): inst is SpriteInstance => Boolean(inst && !isLockedFromRelease(inst)));
    if (validTargets.length === 0) {
      setPendingBulkRelease(false);
      return;
    }
    if (onReleasePet) {
      for (const t of validTargets) onReleasePet(t.uid);
    } else {
      const uidSet = new Set(validTargets.map((t) => t.uid));
      onUpdateSave((prev) => {
        const storage = prev.storage.filter((s) => !uidSet.has(s.uid) || isLockedFromRelease(s));
        const removed = prev.storage.length - storage.length;
        if (removed === 0) return prev;
        const next = ensureV3State(cloneSave({ ...prev, storage }));
        next.v3.releasedCount = (next.v3.releasedCount ?? 0) + removed;
        return next;
      });
    }
    setPendingBulkRelease(false);
    setBulkReleaseUids([]);
    setReleaseMode(false);
    setSelectedRef(null);
    audio.playSfx('heartPop');
    onToast(`批量爱心放生 ${validTargets.length} 只精灵，全队永久 +${validTargets.length} 战力！`);
  };

  const requestRelease = (inst: SpriteInstance) => {
    if (inst.isStarter) {
      audio.playSfx('heartPop');
      onToast(`「${spriteName(inst)}」是你的初始伙伴，受永久保护！`);
      return;
    }
    if (protectHighValue && isHighValueProtected(inst)) {
      audio.playSfx('errorBuzz');
      onToast(`「${spriteName(inst)}」受满级/异色保护锁保护！如需放生请先关闭上方「满级/异色保护」。`);
      return;
    }
    if (save.party.some((p) => p.uid === inst.uid) && save.party.length <= 1) {
      audio.playSfx('errorBuzz');
      onToast('随身队伍至少要留 1 只伙伴！');
      return;
    }
    audio.playSfx('cardSnap');
    setPendingRelease(inst);
  };

  const confirmRelease = () => {
    if (!pendingRelease) return;
    if (
      selectedPet?.inst.uid !== pendingRelease.uid ||
      isLockedFromRelease(selectedPet.inst) ||
      (selectedPet.zone === 'party' && save.party.length <= 1)
    ) {
      setPendingRelease(null);
      audio.playSfx('errorBuzz');
      onToast('伙伴或保护设置已变化，请重新选择。');
      return;
    }
    const { zone, inst: target } = selectedPet;
    const nm = spriteName(target);
    if (onReleasePet) {
      onReleasePet(target.uid);
    } else {
      onUpdateSave((prev) => {
        const index = prev[zone].findIndex((pet) => pet.uid === target.uid);
        if (
          index < 0 ||
          isLockedFromRelease(prev[zone][index]) ||
          (zone === 'party' && prev.party.length <= 1)
        ) return prev;
        const next = ensureV3State(cloneSave(prev));
        next[zone].splice(index, 1);
        if (zone === 'party' && next.followUid === target.uid) {
          next.followUid = next.party[0].uid;
        }
        next.v3.releasedCount = (next.v3.releasedCount ?? 0) + 1;
        return next;
      });
    }
    setPendingRelease(null);
    setSelectedRef(null);
    audio.playSfx('heartPop');
    onToast(`爱心放生了「${nm}」，全队永久 +1 战力（累计 +${releasedTotal + 1}）！`);
  };

  const isFilteredEmpty = filteredStorage.length === 0 && (query.trim().length > 0 || typeFilter !== 'ALL');

  return (
    <div
      className="party-hd-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="精灵仓库"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="party-hd-shell" data-modal="storage" style={{ width: 940, height: 512 }}>
        <div className="party-hd-wood-frame" style={{ height: '100%', padding: '12px 14px' }}>
          <span className="party-hd-rivet party-hd-rivet--tl" aria-hidden="true" />
          <span className="party-hd-rivet party-hd-rivet--tr" aria-hidden="true" />
          <span className="party-hd-rivet party-hd-rivet--bl" aria-hidden="true" />
          <span className="party-hd-rivet party-hd-rivet--br" aria-hidden="true" />

          {/* Header bar */}
          <div
            style={{
              height: 36,
              flexShrink: 0,
              padding: '0 28px 6px 6px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <img
                src={assetUrl(UI_ICON.storage)}
                alt=""
                aria-hidden="true"
                onError={handleImgError}
                style={{ width: 24, height: 24, objectFit: 'contain' }}
              />
              <span className="party-hd-stroke-gold" style={{ fontSize: 17, fontWeight: 900, color: '#FFF3A8', letterSpacing: '0.06em' }}>
                精灵仓库
              </span>
              <span
                className="tabular"
                title="每放生 1 只非初始精灵，全队永久 +1 战力"
                style={{
                  fontSize: 11.5,
                  fontWeight: 900,
                  padding: '2px 10px',
                  borderRadius: 999,
                  background: '#881337',
                  border: '1.6px solid #F472B6',
                  color: '#FBCFE8',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <img src={assetUrl(UI_ICON.heart)} alt="" aria-hidden="true" onError={handleImgError} style={{ width: 13, height: 13 }} />
                爱心祝福 +{releasedTotal} 战力
              </span>
            </div>

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
              <span
                className="tabular"
                style={{
                  fontSize: 12,
                  fontWeight: 900,
                  color: '#FFF7DF',
                  padding: '3px 10px',
                  borderRadius: 999,
                  background: 'rgba(30, 11, 3, 0.56)',
                  border: '1.5px solid var(--gh-brass-rim)',
                }}
              >
                队伍 {save.party.length}/{MAX_PARTY_SIZE} · 仓库 {save.storage.length}
              </span>
              <button
                type="button"
                className="party-hd-btn party-hd-btn--gold"
                onClick={() => {
                  audio.playSfx('pageTurn');
                  onClose();
                }}
              >
                返回背包
              </button>
            </div>
          </div>

          {/* Dual matrix inside warm parchment */}
          <div
            className="party-hd-parchment"
            style={{
              display: 'grid',
              gridTemplateColumns: '274px 1fr',
              gap: 14,
              padding: '10px 12px',
            }}
          >
            {/* Left column: 6 slanted party strips */}
            <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 4, minHeight: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 6px' }}>
                <span style={{ fontSize: 12.5, fontWeight: 900, color: '#FFF7DF' }}>随身出战队伍</span>
                <span style={{ fontSize: 11, fontWeight: 800, color: '#F4C453' }}>
                  {swapAnchorIdx !== null ? '点目标位互换' : '拖拽调序 / 互换'}
                </span>
              </div>

              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', minHeight: 0 }}>
                {Array.from({ length: MAX_PARTY_SIZE }).map((_, idx) => {
                  const inst = save.party[idx] ?? null;
                  const maxHp = inst ? calcStats(inst, costumeBonus).hp : 1;
                  const isSelected = Boolean(inst && selectedPet?.zone === 'party' && selectedPet.inst.uid === inst.uid);
                  const isAnchor = Boolean(inst && selectedPet?.zone === 'storage' && safePartyIdx === idx);
                  return (
                    <PartySpriteStrip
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
                        audio.playSfx('cardSnap');
                        setActivePartyIdx(idx);
                        setSelectedRef({ zone: 'party', uid: inst.uid });
                        setPendingRelease(null);
                      }}
                      onStartSwap={() => {
                        if (!inst) return;
                        audio.playSfx('cardSnap');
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
            </div>

            {/* Right column: Filter bar + Sort & Protection Bar + 5x3 grid + Inline bottom action bar */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minHeight: 0, overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜名称或编号…"
                  className="party-hd-input"
                  style={{ flex: '1 1 100px', minWidth: 84 }}
                />
                <button
                  type="button"
                  className={`party-hd-pill ${typeFilter === 'ALL' ? 'is-active' : ''}`}
                  onClick={() => {
                    audio.playSfx('cardSnap');
                    setTypeFilter('ALL');
                  }}
                >
                  全部
                </button>
                {QUICK_STORAGE_TYPES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`party-hd-pill ${typeFilter === t ? 'is-active' : ''}`}
                    onClick={() => {
                      audio.playSfx('cardSnap');
                      setTypeFilter((cur) => (cur === t ? 'ALL' : t));
                    }}
                  >
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: TYPE_META[t].bg,
                        border: '1px solid #160502',
                      }}
                    />
                    {t}
                  </button>
                ))}
                <GhibliSelect
                  ariaLabel="更多属性筛选"
                  value={extraTypeSelected ? typeFilter : ''}
                  options={extraTypeOptions}
                  placeholder="更多属性…"
                  onChange={(val) => setTypeFilter((val || 'ALL') as ElementType | 'ALL')}
                  style={{ minWidth: 102 }}
                />

                {totalPages > 1 && (
                  <div className="tabular" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 900, color: '#FFE49E' }}>
                    <button
                      type="button"
                      className="party-hd-pill"
                      aria-label="上一页"
                      disabled={safePage <= 1}
                      onClick={() => {
                        audio.playSfx('pageTurn');
                        setPage((p) => Math.max(1, p - 1));
                        setSelectedRef((prev) => (prev?.zone === 'storage' ? null : prev));
                        setPendingRelease(null);
                      }}
                      style={{ padding: '0 7px' }}
                    >
                      ‹
                    </button>
                    <span>{safePage}/{totalPages}</span>
                    <button
                      type="button"
                      className="party-hd-pill"
                      aria-label="下一页"
                      disabled={safePage >= totalPages}
                      onClick={() => {
                        audio.playSfx('pageTurn');
                        setPage((p) => Math.min(totalPages, p + 1));
                        setSelectedRef((prev) => (prev?.zone === 'storage' ? null : prev));
                        setPendingRelease(null);
                      }}
                      style={{ padding: '0 7px' }}
                    >
                      ›
                    </button>
                  </div>
                )}
              </div>

              {/* Sort Pills (Lv.100 First default) + Max-Level/Shiny Release Protection Lock + Batch Release Mode */}
              <div className="w24-store-sort-bar">
                <div className="w24-store-sort-group" role="group" aria-label="仓库排序">
                  {STORAGE_SORT_OPTIONS.map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      className={`w24-store-sort-pill ${sortBy === opt.key ? 'is-active' : ''}`}
                      onClick={() => {
                        audio.playSfx('cardSnap');
                        setSortBy(opt.key);
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="w24-store-sort-group">
                  <button
                    type="button"
                    className={`w24-store-lock-toggle ${protectHighValue ? 'is-locked' : ''}`}
                    aria-pressed={protectHighValue}
                    title={
                      protectHighValue
                        ? '已开启保护：满级 (Lv.100) / 五品 / 异色精灵不可放生'
                        : '保护已关闭：请谨慎放生高阶精灵'
                    }
                    onClick={() => {
                      audio.playSfx('cardSnap');
                      setPendingRelease(null);
                      setPendingBulkRelease(false);
                      setProtectHighValue((v) => !v);
                    }}
                  >
                    <ShieldLockGlyph size={12} locked={protectHighValue} />
                    <span>满级/异色保护</span>
                  </button>
                  <button
                    type="button"
                    className={`w24-store-sort-pill ${releaseMode ? 'is-active' : ''}`}
                    onClick={() => {
                      audio.playSfx('cardSnap');
                      setPendingRelease(null);
                      setReleaseMode((v) => {
                        if (v) {
                          setBulkReleaseUids([]);
                          setPendingBulkRelease(false);
                        }
                        return !v;
                      });
                    }}
                  >
                    {releaseMode ? '退出放生' : '批量放生'}
                  </button>
                </div>
              </div>

              {isFilteredEmpty ? (
                <GhibliEmptySlot
                  dark
                  label="未找到符合条件的仓库精灵"
                  style={{ flex: 1, gap: 10 }}
                >
                  <span style={{ fontSize: 13.5, fontWeight: 900, color: '#FFF7DF' }}>
                    未找到符合条件的仓库精灵
                  </span>
                  <button
                    type="button"
                    className="party-hd-btn party-hd-btn--gold"
                    onClick={() => {
                      audio.playSfx('cardSnap');
                      setQuery('');
                      setTypeFilter('ALL');
                    }}
                  >
                    重置筛选
                  </button>
                </GhibliEmptySlot>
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
                      return <GhibliEmptySlot key={`em-${idx}`} dark style={{ padding: 4 }} />;
                    }
                    const sSp = getSpecies(inst.speciesId);
                    const tm = TYPE_META[sSp.types[0]];
                    const nm = spriteName(inst);
                    const effShiny = isSpriteShiny(inst);
                    const isProtected = isLockedFromRelease(inst);
                    const isBulkPicked = bulkReleaseUids.includes(inst.uid);
                    const isSel = releaseMode
                      ? isBulkPicked
                      : selectedPet?.zone === 'storage' && selectedPet.inst.uid === inst.uid;
                    return (
                      <button
                        key={inst.uid}
                        type="button"
                        draggable={!releaseMode}
                        onDragStart={(e) => {
                          if (releaseMode) return;
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', `storage:${inst.uid}`);
                          setDragItem({ zone: 'storage', uid: inst.uid });
                        }}
                        onDragEnd={() => {
                          setDragItem(null);
                          setDropPartyIdx(null);
                        }}
                        onClick={() => {
                          if (releaseMode) {
                            toggleBulkReleaseUid(inst);
                            return;
                          }
                          audio.playSfx('cardSnap');
                          setSelectedRef({ zone: 'storage', uid: inst.uid });
                          setPendingRelease(null);
                        }}
                        onDoubleClick={() => {
                          if (releaseMode) return;
                          if (save.party.length < MAX_PARTY_SIZE) handleWithdraw(inst.uid);
                          else swapStorageIntoPartySlot(inst.uid, safePartyIdx);
                        }}
                        title={
                          releaseMode
                            ? isProtected
                              ? `${nm} Lv.${inst.level} · 受保护锁保护，无法放生`
                              : `${nm} Lv.${inst.level} · 点击勾选批量放生`
                            : `${nm} Lv.${inst.level} · 可拖到左侧出战位互换`
                        }
                        className={`party-hd-store-card ${isSel ? 'is-selected' : ''}`}
                      >
                        <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 3 }}>
                          <span
                            className="party-hd-stroke-sm"
                            style={{
                              fontSize: 10.5,
                              fontWeight: 900,
                              color: '#FFF6DF',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {nm}
                          </span>
                          <span
                            style={{
                              fontSize: 9,
                              fontWeight: 900,
                              padding: '1px 4px',
                              borderRadius: 4,
                              background: tm.bg,
                              border: `1px solid ${tm.highlight}`,
                              color: '#FFF',
                              flexShrink: 0,
                              lineHeight: 1.2,
                            }}
                          >
                            {tm.short}
                          </span>
                        </div>
                        <div style={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                          <SpriteArt speciesId={getDisplaySpeciesId(inst)} isShiny={effShiny} maxSize={58} alt={nm} />
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
                          {inst.level >= MAX_LEVEL ? (
                            <span className="w24-store-lv100-badge tabular">Lv.100</span>
                          ) : (
                            <span className="tabular party-hd-stroke-sm" style={{ fontSize: 10, fontWeight: 900, color: '#FFE49E', lineHeight: 1 }}>
                              Lv.{inst.level}
                            </span>
                          )}
                          <CrownStrip quality={inst.crownGrade} isShiny={effShiny} size={8} />
                        </div>
                        {isProtected && (
                          <span className="w24-store-lock-badge" title="受满级/异色保护锁保护">
                            <ShieldLockGlyph size={11} locked />
                          </span>
                        )}
                        {releaseMode && !isProtected && (
                          <span className={`w24-store-card-check ${isBulkPicked ? 'is-selected' : ''}`}>
                            {isBulkPicked ? '✓' : ''}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Fixed-height bottom action bar — inline release confirmation (NO role="dialog") */}
              <div
                style={{
                  height: 50,
                  flexShrink: 0,
                  padding: '0 12px',
                  borderRadius: 9,
                  background:
                    pendingRelease || pendingBulkRelease
                      ? 'linear-gradient(180deg, #7F1D1D 0%, #450A0A 100%)'
                      : 'linear-gradient(180deg, #4B1B0C 0%, #240903 100%)',
                  border: `2px solid ${pendingRelease || pendingBulkRelease ? '#FCA5A5' : '#C47522'}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                {pendingBulkRelease ? (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
                      <img src={assetUrl(UI_ICON.heart)} alt="" aria-hidden="true" onError={handleImgError} style={{ width: 20, height: 20, flexShrink: 0 }} />
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0, lineHeight: 1.25 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 900, color: '#FEE2E2' }}>
                          确认批量放生已选 {bulkReleaseUids.length} 只精灵？
                        </span>
                        <span style={{ fontSize: 11, fontWeight: 700, color: '#FCA5A5' }}>
                          全队永久 +{bulkReleaseUids.length} 战力 · 放生后不可找回
                        </span>
                      </div>
                    </div>
                    <div style={{ display: 'inline-flex', gap: 8, flexShrink: 0 }}>
                      <button type="button" className="party-hd-btn party-hd-btn--copper" onClick={() => setPendingBulkRelease(false)}>
                        取消
                      </button>
                      <button type="button" className="party-hd-btn party-hd-btn--danger" onClick={confirmBulkRelease}>
                        确认批量放生
                      </button>
                    </div>
                  </>
                ) : releaseMode ? (
                  <>
                    <span className="tabular" style={{ fontSize: 12.5, fontWeight: 900, color: '#FFE8A3' }}>
                      批量放生模式 · 已选 {bulkReleaseUids.length} 只（{protectHighValue ? '满级/异色已锁定保护' : '保护锁已关'}）
                    </span>
                    <div style={{ display: 'inline-flex', gap: 8, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="party-hd-btn party-hd-btn--copper"
                        onClick={() => {
                          setReleaseMode(false);
                          setBulkReleaseUids([]);
                        }}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="party-hd-btn party-hd-btn--danger"
                        disabled={bulkReleaseUids.length === 0}
                        onClick={() => setPendingBulkRelease(true)}
                      >
                        放生所选 ({bulkReleaseUids.length})
                      </button>
                    </div>
                  </>
                ) : pendingRelease ? (
                  <>
                    <div
                      data-role="release-confirm-text"
                      style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}
                    >
                      <img src={assetUrl(UI_ICON.heart)} alt="" aria-hidden="true" onError={handleImgError} style={{ width: 20, height: 20, flexShrink: 0 }} />
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0, lineHeight: 1.25 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 900, color: '#FEE2E2', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {pendingRelease.level >= 50 || isSpriteShiny(pendingRelease)
                            ? `高阶/稀有伙伴！确认放生「${spriteName(pendingRelease)} Lv.${pendingRelease.level}」？`
                            : `确认放生「${spriteName(pendingRelease)} Lv.${pendingRelease.level}」？`}
                        </span>
                        <span style={{ fontSize: 11, fontWeight: 700, color: '#FCA5A5', whiteSpace: 'nowrap' }}>
                          全队永久 +1 战力 · 放生后不可找回
                        </span>
                      </div>
                    </div>
                    <div style={{ display: 'inline-flex', gap: 8, flexShrink: 0 }}>
                      <button type="button" className="party-hd-btn party-hd-btn--copper" onClick={() => setPendingRelease(null)}>
                        取消
                      </button>
                      <button type="button" className="party-hd-btn party-hd-btn--danger" onClick={confirmRelease}>
                        确认放生
                      </button>
                    </div>
                  </>
                ) : selectedPet ? (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <div
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 7,
                          background: '#220904',
                          border: '1.8px solid #F4C453',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <SpriteArt
                          speciesId={getDisplaySpeciesId(selectedPet.inst)}
                          isShiny={isSpriteShiny(selectedPet.inst)}
                          maxSize={32}
                          alt={spriteName(selectedPet.inst)}
                        />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontSize: 13, fontWeight: 900, color: '#FFF7DF', whiteSpace: 'nowrap' }}>
                            {spriteName(selectedPet.inst)}
                          </span>
                          <span className="tabular" style={{ fontSize: 11.5, fontWeight: 900, color: '#FFE484' }}>
                            Lv.{selectedPet.inst.level}
                          </span>
                        </div>
                        <CrownStrip quality={selectedPet.inst.crownGrade} isShiny={isSpriteShiny(selectedPet.inst)} size={10} />
                      </div>
                    </div>

                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                      {selectedPet.zone === 'storage' ? (
                        save.party.length < MAX_PARTY_SIZE ? (
                          <button
                            type="button"
                            className="party-hd-btn party-hd-btn--green"
                            onClick={() => handleWithdraw(selectedPet.inst.uid)}
                          >
                            一键入队
                          </button>
                        ) : (
                          <>
                            <span style={{ fontSize: 11.5, fontWeight: 800, color: '#FFE49E', whiteSpace: 'nowrap' }}>
                              {anchorPartyPet?.isStarter
                                ? '请点选 2~6 号位'
                                : `目标 ${safePartyIdx + 1} 号位 ${anchorPartyPet ? spriteName(anchorPartyPet) : ''}`}
                            </span>
                            {anchorPartyPet && (
                              <button
                                type="button"
                                className="party-hd-btn party-hd-btn--gold"
                                disabled={anchorPartyPet.isStarter}
                                title={anchorPartyPet.isStarter ? STARTER_LOCK_HINT : undefined}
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
                              className="party-hd-btn party-hd-btn--gold"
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
                            className="party-hd-btn party-hd-btn--copper"
                            disabled={selectedPet.inst.isStarter || save.party.length <= 1}
                            onClick={() => handleDeposit(selectedPet.inst.uid)}
                            title={
                              selectedPet.inst.isStarter
                                ? STARTER_LOCK_HINT
                                : save.party.length <= 1
                                  ? '随身队伍至少需保留 1 只出战精灵'
                                  : '将该精灵放入精灵仓库'
                            }
                          >
                            {selectedPet.inst.isStarter ? '初始伙伴' : '放入仓库'}
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        className="party-hd-btn party-hd-btn--danger"
                        disabled={isLockedFromRelease(selectedPet.inst)}
                        onClick={() => requestRelease(selectedPet.inst)}
                        title={
                          selectedPet.inst.isStarter
                            ? '初始伙伴受永久保护，不可放生'
                            : protectHighValue && isHighValueProtected(selectedPet.inst)
                              ? '受满级/异色保护锁保护，关闭保护后可放生'
                              : '爱心放生：全队永久 +1 战力'
                        }
                      >
                        {selectedPet.inst.isStarter
                          ? '受保护'
                          : protectHighValue && isHighValueProtected(selectedPet.inst)
                            ? '保护中'
                            : '爱心放生'}
                      </button>
                    </div>
                  </>
                ) : (
                  <span style={{ fontSize: 12.5, color: '#FFF3D4', fontWeight: 800 }}>
                    满级伙伴默认置顶 · 点选左侧出战精灵或右侧仓库卡册即可编队互换。
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <button
          type="button"
          className="party-hd-close"
          aria-label="关闭"
          onClick={() => {
            audio.playSfx('uiClose');
            onClose();
          }}
        >
          <HandPaintedIcon name="close" size={16} color="#1E0B03" />
        </button>
      </div>
    </div>
  );
};

/* ============================================================================
 * Sunny Ghibli HD 「技能替换」浮窗（左展示台 + 2×2 招式槽 + 内联遗忘确认 + 右可替换池）
 * ============================================================================ */
export const SkillAwakenModal: React.FC<SkillAwakenModalProps> = ({
  sprite,
  onApplySkills,
  onToast,
  onClose,
  initialSlot = 0,
}) => {
  const [pendingRemoveSlot, setPendingRemoveSlot] = useState<number | null>(null);

  useEffect(() => {
    audio.playSfx('uiOpen');
  }, []);

  useLayerEscape(() => {
    if (pendingRemoveSlot !== null) {
      setPendingRemoveSlot(null);
    } else {
      onClose();
    }
  });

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
    setPendingRemoveSlot(null);
    audio.playSfx('buff');
    onToast?.(`「${nm}」已装配【${sk.name}】！`);
  };

  const confirmRemove = () => {
    if (pendingRemoveSlot === null) return;
    if (sprite.skillIds.length <= 1) {
      audio.playSfx('errorBuzz');
      onToast?.('至少需要保留 1 个出战招式！');
      setPendingRemoveSlot(null);
      return;
    }
    const sid = sprite.skillIds[pendingRemoveSlot];
    if (!sid) {
      setPendingRemoveSlot(null);
      return;
    }
    const nextIds = sprite.skillIds.filter((_, i) => i !== pendingRemoveSlot);
    onApplySkills(nextIds, { ...sprite.skillPps });
    setActiveSlot(Math.max(0, Math.min(pendingRemoveSlot, nextIds.length - 1)));
    setPendingRemoveSlot(null);
    audio.playSfx('cardSnap');
    onToast?.(`已卸下【${getSkill(sid).name}】。`);
  };

  const previewSkill = hoverSkillId
    ? getSkill(hoverSkillId)
    : selectedPoolId
      ? getSkill(selectedPoolId)
      : null;

  return (
    <div
      className="party-hd-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${nm} 更换技能`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="party-hd-shell" data-modal="skill-awaken" style={{ width: 880, height: 500 }}>
        <div className="party-hd-wood-frame" style={{ height: '100%', padding: '14px' }}>
          <span className="party-hd-rivet party-hd-rivet--tl" aria-hidden="true" />
          <span className="party-hd-rivet party-hd-rivet--tr" aria-hidden="true" />
          <span className="party-hd-rivet party-hd-rivet--bl" aria-hidden="true" />
          <span className="party-hd-rivet party-hd-rivet--br" aria-hidden="true" />

          <div
            className="party-hd-parchment"
            style={{
              display: 'grid',
              gridTemplateColumns: '520px 1fr',
              gap: 14,
              padding: '12px 16px',
            }}
          >
            {/* Left pane */}
            <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 10, minHeight: 0 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '185px 1fr', gap: 12, alignItems: 'center', height: 156 }}>
                <div style={{ position: 'relative', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <ElementalPedestal
                    speciesId={dispId}
                    petName={nm}
                    primaryType={sp.types[0]}
                    isShiny={isSpriteShiny(sprite)}
                    crownGrade={sprite.crownGrade}
                    maxSpriteSize={146}
                    compact
                    centered
                  />
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                  <div className="party-hd-ribbon-row" style={{ height: 30 }}>
                    <span className="party-hd-ribbon-tag" style={{ width: 76, fontSize: 11.5 }}>百科编号</span>
                    <span className="party-hd-ribbon-val tabular">{String(sp.dexId).padStart(3, '0')}</span>
                  </div>
                  <div className="party-hd-ribbon-row" style={{ height: 30 }}>
                    <span className="party-hd-ribbon-tag" style={{ width: 76, fontSize: 11.5 }}>属 性</span>
                    <span className="party-hd-ribbon-val">{sp.types.join(' · ')}</span>
                  </div>
                  <div className="party-hd-ribbon-row" style={{ height: 30 }}>
                    <span className="party-hd-ribbon-tag" style={{ width: 76, fontSize: 11.5 }}>等 级</span>
                    <span className="party-hd-ribbon-val tabular">Lv.{sprite.level}</span>
                  </div>
                  <div className="party-hd-ribbon-row party-hd-ribbon-row--azure" style={{ height: 30 }}>
                    <span className="party-hd-ribbon-tag" style={{ width: 76, fontSize: 11.5 }}>性 格</span>
                    <span className="party-hd-ribbon-val">{formatNatureDisplay(sprite.nature)}</span>
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ flex: 1, height: 2, background: 'linear-gradient(90deg, transparent, #F4C453)' }} />
                <span style={{ fontSize: 13, fontWeight: 900, color: '#FFE8A3', letterSpacing: '0.08em' }}>
                  已有出战招式
                </span>
                <span style={{ flex: 1, height: 2, background: 'linear-gradient(90deg, #F4C453, transparent)' }} />
              </div>

              {/* 2x2 equipped octagonal element cards */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                {[0, 1, 2, 3].map((slotIdx) => {
                  const sid = sprite.skillIds[slotIdx];
                  if (!sid) {
                    const isSel = activeSlot === slotIdx;
                    return (
                      <button
                        key={`eq-empty-${slotIdx}`}
                        type="button"
                        onClick={() => {
                          audio.playSfx('cardSnap');
                          setActiveSlot(slotIdx);
                          setPendingRemoveSlot(null);
                        }}
                        style={{
                          padding: 0,
                          border: 'none',
                          background: 'transparent',
                          cursor: 'pointer',
                          borderRadius: 8,
                          boxShadow: isSel ? '0 0 0 2.5px #F5B82E' : undefined,
                        }}
                      >
                        <GhibliEmptySlot
                          dark
                          label={`空招式槽 ${slotIdx + 1}`}
                          style={{ height: 64, width: '100%', padding: '4px 8px' }}
                        />
                      </button>
                    );
                  }
                  return (
                    <OctSkillCard
                      key={`eq-${slotIdx}-${sid}`}
                      skillId={sid}
                      curPp={sprite.skillPps[sid]}
                      selected={activeSlot === slotIdx}
                      height={64}
                      onClick={() => {
                        audio.playSfx('cardSnap');
                        setActiveSlot(slotIdx);
                        setPendingRemoveSlot(null);
                      }}
                      onMouseEnter={() => setHoverSkillId(sid)}
                      onMouseLeave={() => setHoverSkillId(null)}
                    />
                  );
                })}
              </div>

              {/* Skill preview + inline forget/replace actions (NO role="dialog") */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {previewSkill && (
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      lineHeight: 1.35,
                      color: '#FFF6E0',
                      background: 'rgba(20, 7, 3, 0.72)',
                      border: '1.6px solid rgba(244, 196, 83, 0.45)',
                      borderRadius: 8,
                      padding: '6px 10px',
                      minHeight: 40,
                    }}
                  >
                    <strong style={{ color: '#FFE878' }}>{previewSkill.name}</strong>
                    {' · '}
                    {previewSkill.power > 0 ? `威力 ${previewSkill.power}` : '辅助强化'}
                    {' · 命中 '}
                    {previewSkill.accuracy === 0 || previewSkill.accuracy >= 999 ? '必中' : `${previewSkill.accuracy}%`}
                    {' — '}
                    {previewSkill.description}
                  </div>
                )}

                {pendingRemoveSlot !== null && sprite.skillIds[pendingRemoveSlot] ? (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '6px 12px',
                      borderRadius: 8,
                      background: '#7F1D1D',
                      border: '2px solid var(--gh-ink)',
                      color: '#FEE2E2',
                    }}
                  >
                    <span style={{ fontSize: 12.5, fontWeight: 900 }}>
                      确认卸下【{getSkill(sprite.skillIds[pendingRemoveSlot]).name}】？
                    </span>
                    <div style={{ display: 'inline-flex', gap: 8 }}>
                      <button
                        type="button"
                        className="party-hd-btn party-hd-btn--copper"
                        onClick={() => setPendingRemoveSlot(null)}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="party-hd-btn party-hd-btn--danger"
                        onClick={confirmRemove}
                      >
                        确认卸下
                      </button>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
                    <button
                      type="button"
                      className="party-hd-btn party-hd-btn--gold"
                      disabled={!canSwap}
                      onClick={() => executeSwap()}
                      style={{ minWidth: 132, height: 32, fontSize: 13.5 }}
                    >
                      {sprite.skillIds.length < 4 && !sprite.skillIds[activeSlot] ? '装备招式' : '替换招式'}
                    </button>
                    {sprite.skillIds.length > 1 && sprite.skillIds[activeSlot] && (
                      <button
                        type="button"
                        className="party-hd-btn party-hd-btn--copper"
                        onClick={() => {
                          audio.playSfx('cardSnap');
                          setPendingRemoveSlot(activeSlot);
                        }}
                        style={{ height: 32 }}
                      >
                        卸下第 {activeSlot + 1} 槽
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Right pane: Scrollable skill pool */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                minHeight: 0,
                overflow: 'hidden',
                borderLeft: '2px solid rgba(244, 196, 83, 0.28)',
                paddingLeft: 14,
              }}
            >
              <div style={{ textAlign: 'center', flexShrink: 0 }}>
                <div style={{ fontSize: 16, fontWeight: 900, color: '#FFF3A8', letterSpacing: '0.08em' }}>
                  可替换技能
                </div>
                <div style={{ fontSize: 11.5, fontWeight: 700, color: '#E3C7A1', marginTop: 2 }}>
                  点选招式后点「替换招式」（双击直换）
                </div>
              </div>

              <div
                className="party-hd-scroll"
                style={{
                  flex: 1,
                  minHeight: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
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
                        height={62}
                        onClick={() => {
                          audio.playSfx('cardSnap');
                          setSelectedPoolId(sid);
                        }}
                        onMouseEnter={() => setHoverSkillId(sid)}
                        onMouseLeave={() => setHoverSkillId(null)}
                      />
                    </div>
                  );
                })}
              </div>

              <div style={{ textAlign: 'center', fontSize: 11.5, fontWeight: 800, color: '#E3C7A1', flexShrink: 0 }}>
                已领悟 {poolIds.length} 招 · 当前目标第 {activeSlot + 1} 槽
              </div>
            </div>
          </div>
        </div>

        <button
          type="button"
          className="party-hd-close"
          aria-label="关闭"
          onClick={() => {
            audio.playSfx('uiClose');
            onClose();
          }}
        >
          <HandPaintedIcon name="close" size={16} color="#1E0B03" />
        </button>
      </div>
    </div>
  );
};

/* ============================================================================
 * Sunny Ghibli × Modern Pokemon HD 「精灵背包 & 培养台」主浮窗 (960 × 520 px)
 * Centered inside 1280×720 stage with cedar-mahogany 9-slice frame,
 * Elemental Aura Pedestal, parchment ribbons, StatRadarChart & 4 slanted tabs!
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
  const [showPortrait, setShowPortrait] = useState(false);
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

  // Items tab state
  const [itemSub, setItemSub] = useState<ItemSubFilter>('all');
  const [itemPage, setItemPage] = useState(1);
  const [selectedItemId, setSelectedItemId] = useState<string>('donut_small');
  const [itemPopSlot, setItemPopSlot] = useState<number | null>(null);
  const [itemQty, setItemQty] = useState<number>(1);
  const [itemQtyInput, setItemQtyInput] = useState<string>('1');
  const [evStat, setEvStat] = useState<StatKey>('atk');
  const [targetNature, setTargetNature] = useState<string>('固执Ⅱ');
  const [natureMode, setNatureMode] = useState<'preset' | 'upgrade'>('upgrade');

  const [feedPop, setFeedPop] = useState<{ id: number; text: string } | null>(null);
  const [shinyBurstMsg, setShinyBurstMsg] = useState<{ id: number; text: string } | null>(null);
  const [levelUpData, setLevelUpData] = useState<PartyLevelUpData | null>(null);

  useEffect(() => {
    audio.playSfx('uiOpen');
  }, []);

  // Capture-phase Escape ONLY active when main PartyModal itself is rendered
  useEffect(() => {
    if (showStorage || showPortrait || skillModalSlot !== null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (levelUpData) {
        setLevelUpData(null);
      } else if (itemPopSlot !== null) {
        setItemPopSlot(null);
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
  }, [showStorage, showPortrait, skillModalSlot, levelUpData, itemPopSlot, showSixStarDrawer, swapSourceIdx, onClose]);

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

  useEffect(() => {
    setItemPage(1);
    setItemPopSlot(null);
    setSelectedItemId((cur) => {
      if (visiblePetItems.some((i) => i.id === cur)) return cur;
      const ownedHit = visiblePetItems.find((i) => (save.items[i.id] ?? 0) > 0);
      return (ownedHit ?? visiblePetItems[0])?.id ?? cur;
    });
    setItemQty(1);
    setItemQtyInput('1');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemSub]);

  useEffect(() => {
    if (tab !== 'items') {
      setItemPopSlot(null);
      return;
    }
    setSelectedItemId((cur) => {
      if (visiblePetItems.some((i) => i.id === cur) && (save.items[cur] ?? 0) > 0) return cur;
      const ownedHit = visiblePetItems.find((i) => (save.items[i.id] ?? 0) > 0);
      return ownedHit ? ownedHit.id : cur;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  useEffect(() => {
    if (!selected) return;
    const up = getUpgradedNatureName(selected.nature);
    setNatureMode(up ? 'upgrade' : 'preset');
    const alt = POPULAR_T2_NATURE_NAMES.find((n) => n !== selected.nature);
    if (alt) setTargetNature(alt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.uid, selected?.nature]);

  // Single-layer replacement rendering for secondary modals (modal stack depth <= 1)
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
      <div className="party-hd-backdrop" role="dialog" aria-modal="true" aria-label="精灵背包" onClick={onClose}>
        <div className="party-hd-shell" data-modal="party" style={{ width: 460, height: 210 }} onClick={(e) => e.stopPropagation()}>
          <div className="party-hd-wood-frame" style={{ height: '100%' }}>
            <div
              className="party-hd-parchment"
              style={{ alignItems: 'center', justifyContent: 'center', gap: 12 }}
            >
              <span style={{ fontSize: 15, fontWeight: 900, color: '#FFF7DF' }}>
                随身队伍还没有精灵哦！
              </span>
              {save.storage.length > 0 && (
                <button
                  type="button"
                  className="party-hd-btn party-hd-btn--gold"
                  onClick={() => {
                    audio.playSfx('cardSnap');
                    setShowStorage(true);
                  }}
                >
                  打开精灵仓库 ({save.storage.length})
                </button>
              )}
            </div>
          </div>
          <button type="button" className="party-hd-close" aria-label="关闭" onClick={onClose}>
            <HandPaintedIcon name="close" size={16} color="#1E0B03" />
          </button>
        </div>
      </div>
    );
  }

  const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
  const sp = getSpecies(selected.speciesId);
  const primaryType = sp.types[0];
  const primaryTypeMeta = TYPE_META[primaryType] ?? TYPE_META['火'];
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
  const effectiveShiny = isSpriteShiny(selected);
  const isPrismatic = effectiveShiny;

  if (showPortrait) {
    return (
      <CollectionPortrait
        name={displayName}
        caption={`Lv.${selected.level} · ${selected.crownGrade}品${effectiveShiny ? '异色' : ''} · ${getSpecies(displaySpeciesId).name}`}
        onClose={() => setShowPortrait(false)}
      >
        <ElementalPedestal
          speciesId={displaySpeciesId}
          petName={displayName}
          primaryType={primaryType}
          isShiny={effectiveShiny}
          crownGrade={selected.crownGrade}
          maxSpriteSize={352}
          centered
        />
      </CollectionPortrait>
    );
  }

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
  const maxStepQty = activeItem && supportsBatchQty(activeItem)
    ? activeItem.levelUpOne
      ? Math.max(1, Math.min(activeItemOwned || 1, Math.max(1, MAX_LEVEL - selected.level), 99))
      : Math.max(1, Math.min(activeItemOwned || 1, 99))
    : 1;
  const clampedQty = Math.max(1, Math.min(itemQty, maxStepQty));
  const setBoundedQty = (nextVal: number) => {
    const clean = Math.max(1, Math.min(maxStepQty, Math.floor(nextVal) || 1));
    setItemQty(clean);
    setItemQtyInput(String(clean));
  };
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

  const actualUsed = activeItemCheck.ok
    ? computeActualQty(activeItem, selected, clampedQty, activeItemOwned, evStat, costumeBonus)
    : 0;
  const liveItemPreview = (() => {
    if (!activeItem || !activeItemCheck.ok) return null;
    if (actualUsed <= 0) return '当前已满，无需再消耗';
    if (activeItem.levelUpOne) {
      const targetLv = Math.min(MAX_LEVEL, selected.level + actualUsed);
      return `消耗 ×${actualUsed} → 预计直升 Lv.${selected.level} → Lv.${targetLv}`;
    }
    if (activeItem.expAmount) {
      const totalExp = activeItem.expAmount * actualUsed;
      const sim = cloneSprite(selected);
      addExp(sim, totalExp, costumeBonus);
      return `消耗 ×${actualUsed} · 经验 +${totalExp.toLocaleString()} → 预计 Lv.${sim.level}`;
    }
    if (activeItem.healHp) {
      const healed = Math.min(stats.hp - selected.hp, activeItem.healHp * actualUsed);
      return `消耗 ×${actualUsed} → 预计恢复 +${healed} 体力（${selected.hp}→${selected.hp + healed}）`;
    }
    if (activeItem.evBoost) {
      const statLbl = STAT_META.find((s) => s.key === evStat)?.label ?? '能力';
      const room = Math.min(MAX_EV_TOTAL - totalEv, MAX_EV_SINGLE - selected.evs[evStat]);
      const added = Math.min(room, activeItem.evBoost * actualUsed);
      return `消耗 ×${actualUsed} → ${statLbl}努力 +${added}（${selected.evs[evStat]}→${selected.evs[evStat] + added}）`;
    }
    if (activeItem.natureTonic) {
      return natureMode === 'upgrade' && upgradedNature
        ? `将升阶为【${upgradedNature}】性格（强化原有增幅）`
        : `目标【${targetNature}】：${formatNatureTip(targetNature)}`;
    }
    return activeItem.description;
  })();

  const popFeedback = (text: string) => {
    const id = Date.now();
    setFeedPop({ id, text });
    window.setTimeout(() => setFeedPop((cur) => (cur?.id === id ? null : cur)), 1120);
  };

  const triggerShinyBurst = (text: string) => {
    const id = Date.now();
    setShinyBurstMsg({ id, text });
    window.setTimeout(() => setShinyBurstMsg((cur) => (cur?.id === id ? null : cur)), 2650);
  };

  const swapPartyOrder = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    if (fromIdx >= save.party.length || toIdx >= save.party.length) return;
    const incomingLead = toIdx === 0 ? save.party[fromIdx] : fromIdx === 0 ? save.party[toIdx] : null;
    if (incomingLead && incomingLead.hp <= 0) {
      audio.playSfx('errorBuzz');
      setSwapSourceIdx(null);
      popFeedback('体力耗尽啦！');
      onToast(`「${spriteName(incomingLead)}」体力耗尽啦，先去治疗仪恢复后再设为首位出战吧！`);
      return;
    }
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
    audio.playSfx('cardSnap');
    const newLead = toIdx === 0 ? fromName : fromIdx === 0 ? toName : null;
    popFeedback(newLead ? `「${newLead}」成为首发！` : '已调换顺序！');
    onToast(
      fromIdx === 0 || toIdx === 0
        ? `已将「${fromName}」与「${toName}」调换位置，首位伙伴将跟随出战！`
        : `已将「${fromName}」与「${toName}」调换位置！`,
    );
  };

  const handleSetFollow = () => {
    if (selected.hp <= 0) {
      audio.playSfx('errorBuzz');
      popFeedback('体力耗尽啦！');
      onToast(`「${displayName}」体力耗尽啦，先去治疗仪恢复后再设为首位出战吧！`);
      return;
    }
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
        setLevelUpData({ petName: displayName, displaySpeciesId, isShiny: effectiveShiny, expGained: totalExp, gain });
      } else {
        onToast(`${displayName} 吃下 ${activeItem.name} ×${useCount}，经验 +${totalExp.toLocaleString()}！`);
      }
      setBoundedQty(1);
      return;
    }

    if (activeItem.levelUpOne) {
      const previewRes = applyBatchLevelUpDishes(cloneSprite(selected), useCount, costumeBonus);
      if (!previewRes.gain || previewRes.used <= 0) {
        audio.playSfx('errorBuzz');
        onToast(`「${displayName}」已经满级啦！`);
        return;
      }
      const actualUsed = previewRes.used;
      const gain = previewRes.gain;
      onUpdateSave((prev) => {
        const next = cloneSave(prev);
        const t = next.party.find((p) => p.uid === selected.uid);
        if (!t || (next.items[activeItem.id] ?? 0) <= 0) return prev;
        const canSpend = Math.min(actualUsed, next.items[activeItem.id] ?? 0);
        const applied = applyBatchLevelUpDishes(
          t,
          canSpend,
          COSTUMES_BY_ID[next.equippedCostumeId]?.bonus,
        );
        if (applied.used <= 0) return prev;
        next.items[activeItem.id] -= applied.used;
        return next;
      });
      audio.playSfx('levelUp');
      popFeedback(`直升 Lv.${gain.toLevel}！`);
      setLevelUpData({
        petName: displayName,
        displaySpeciesId,
        isShiny: effectiveShiny,
        expGained: 0,
        dishesUsed: actualUsed,
        gain,
      });
      onToast(
        `${displayName} 直升 Lv.${gain.fromLevel} → Lv.${gain.toLevel}（消耗 ×${actualUsed}）！`,
      );
      setBoundedQty(1);
      return;
    }

    if (activeItem.healHp || activeItem.healRatio) {
      if (selected.hp <= 0) {
        audio.playSfx('errorBuzz');
        onToast(`「${displayName}」体力耗尽啦，请先去治疗仪恢复！`);
        return;
      }
      const per = activeItem.healRatio ? Math.round(stats.hp * activeItem.healRatio) : (activeItem.healHp ?? 0);
      const healed = Math.min(stats.hp - selected.hp, per * useCount);
      onUpdateSave((prev) => {
        const next = cloneSave(prev);
        const t = next.party.find((p) => p.uid === selected.uid);
        if (!t || t.hp <= 0 || (next.items[activeItem.id] ?? 0) < useCount) return prev;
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
      onToast(`${displayName} ${statLbl}努力值 ${before} → ${before + added}！`);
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
      popFeedback(`回收 ${reclaimed} 努力值`);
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
      const res = useQualityCapsule(cloneSprite(selected), costumeBonus);
      if (!res.ok) {
        audio.playSfx('errorBuzz');
        onToast(res.message);
        return;
      }
      onUpdateSave((prev) => {
        const next = cloneSave(prev);
        const t = next.party.find((p) => p.uid === selected.uid);
        if (!t || (next.items[activeItem.id] ?? 0) <= 0) return prev;
        const applied = useQualityCapsule(t, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus);
        if (!applied.ok) return prev;
        next.items[activeItem.id] -= 1;
        return next;
      });
      audio.playSfx(res.unlockedShiny ? 'evolve' : 'badge');
      popFeedback(res.unlockedShiny ? '五品异色觉醒！' : `${res.newCrown}品皇冠！`);
      if (res.unlockedShiny) {
        triggerShinyBurst(res.message);
      }
      onToast(res.message);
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

  const natureSummary =
    nature.plus && nature.minus
      ? `${BATTLE_STAT_LABEL[nature.plus]} +${Math.round((nature.plusMult - 1) * 100)}% · ${BATTLE_STAT_LABEL[nature.minus]} -${Math.round((1 - nature.minusMult) * 100)}%`
      : '均衡无增减';

  const hoveredSkill =
    tab === 'skills' && hoveredSkillSlot !== null && selected.skillIds[hoveredSkillSlot]
      ? getSkill(selected.skillIds[hoveredSkillSlot])
      : null;

  const tabs: ReadonlyArray<{ key: InternalTab; label: string; icon: 'book' | 'star' | 'sword' | 'backpack' }> = [
    { key: 'info', label: '精灵资料', icon: 'book' },
    { key: 'stats', label: '精灵能力', icon: 'star' },
    { key: 'skills', label: '精灵技能', icon: 'sword' },
    { key: 'items', label: '精灵道具', icon: 'backpack' },
  ];

  const isItemsTab = tab === 'items';
  const stageSpriteMax = isItemsTab ? 186 : 218;

  return (
    <div
      className="party-hd-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="精灵背包"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="party-hd-shell" data-modal="party" style={{ width: 960, height: 520 }}>
        <div className="party-hd-layout">
          {/* LEFT COLUMN: 6 Slanted Party Strips */}
          <div className="party-hd-left-col">
            {Array.from({ length: MAX_PARTY_SIZE }).map((_, idx) => {
              const p = save.party[idx] ?? null;
              const pMaxHp = p ? calcStats(p, costumeBonus).hp : 1;
              return (
                <PartySpriteStrip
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
                    audio.playSfx('cardSnap');
                    setSelectedUid(p.uid);
                    setShowSixStarDrawer(false);
                    setItemPopSlot(null);
                  }}
                  onStartSwap={() => {
                    if (!p) return;
                    audio.playSfx('cardSnap');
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

            {(showDragHint || swapSourceIdx !== null) && save.party.length > 1 && (
              <div className="party-hd-drag-hint">
                {swapSourceIdx !== null ? '点选另一只精灵互换位置' : '拖动精灵或点按钮调换顺序'}
              </div>
            )}
          </div>

          {/* RIGHT MAIN SHOWCASE STAGE + BOTTOM 4 FOLDER TABS */}
          <div className="party-hd-right-wrap">
            <div className="party-hd-wood-frame">
              {/* Top Arch Elemental Crest Medallion — sits strictly in top bezel (0px overlap with header) */}
              <div className="party-hd-arch-crest" aria-hidden="true">
                <ElementalCrestGlyph type={primaryType} isPrismatic={isPrismatic} size={22} />
              </div>

              {/* Brass Corner Rivets */}
              <span className="party-hd-rivet party-hd-rivet--tl" aria-hidden="true" />
              <span className="party-hd-rivet party-hd-rivet--tr" aria-hidden="true" />
              <span className="party-hd-rivet party-hd-rivet--bl" aria-hidden="true" />
              <span className="party-hd-rivet party-hd-rivet--br" aria-hidden="true" />

              {/* Inner Royal Crimson-Mahogany Stage */}
              <div className="party-hd-parchment">
                <StageBallWatermark size={220} opacity={0.07} />

                {shinyBurstMsg && (
                  <div key={shinyBurstMsg.id} className="w24-shiny-burst" role="status">
                    {shinyBurstMsg.text}
                  </div>
                )}

                {/* Top Header Bar */}
                <div className="party-hd-header-bar" style={{ zIndex: showSixStarDrawer ? 26 : 6 }}>
                  {isItemsTab ? (
                    <>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: 288 }}>
                        <span style={{ fontSize: 12, fontWeight: 900, color: '#FFE49E', whiteSpace: 'nowrap' }}>
                          升级经验
                        </span>
                        <div
                          style={{
                            flex: 1,
                            height: 15,
                            borderRadius: 999,
                            background: '#190602',
                            border: '1.6px solid #160502',
                            overflow: 'hidden',
                            position: 'relative',
                          }}
                        >
                          <div
                            style={{
                              width: `${expPct}%`,
                              height: '100%',
                              background: 'linear-gradient(180deg, #64D8FF 0%, #126EC4 100%)',
                              transition: 'width 240ms cubic-bezier(0.34, 1.56, 0.64, 1)',
                            }}
                          />
                          <span
                            className="tabular party-hd-stroke-sm"
                            style={{
                              position: 'absolute',
                              inset: 0,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: 10.5,
                              fontWeight: 900,
                              color: '#FFFFFF',
                            }}
                          >
                            {selected.level >= MAX_LEVEL ? '已满级' : `${expPct}% · 差 ${remainExp.toLocaleString()}`}
                          </span>
                        </div>
                      </div>
                      <span style={{ fontSize: 12.5, fontWeight: 900, color: '#FFE49E' }}>
                        点击右侧道具弹出数量标签使用
                      </span>
                    </>
                  ) : (
                    <>
                      <div className="party-hd-pet-title">
                        <span className="party-hd-pet-name">{displayName}</span>
                        <span
                          className="party-hd-type-pill"
                          style={{ background: primaryTypeMeta.bg }}
                        >
                          {primaryTypeMeta.fullName}
                        </span>
                        {selected.hp <= 0 && (
                          <span
                            data-testid="party-fainted-pill"
                            title="体力已耗尽，请先去治疗仪恢复"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              height: 22,
                              padding: '0 8px',
                              borderRadius: 999,
                              background: 'linear-gradient(180deg, #DC2626 0%, #7F1D1D 100%)',
                              border: '1.6px solid #1E0B03',
                              color: '#FFF5F5',
                              fontSize: 12,
                              fontWeight: 900,
                              lineHeight: 1,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            已倒下
                          </span>
                        )}
                        <span style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
                          <button
                            type="button"
                            onClick={() => {
                              audio.playSfx('cardSnap');
                              setShowSixStarDrawer((v) => !v);
                            }}
                            title="查看六星评定明细"
                            className={`party-hd-pill ${showSixStarDrawer ? 'is-active' : ''}`}
                            style={{ height: 24, fontSize: 12.5 }}
                          >
                            ★ {litStarCount}/6
                          </button>

                          {/* Six-Star Rules Popover anchored directly beneath ★ X/6 */}
                          {showSixStarDrawer && !isItemsTab && (
                            <div
                              role="region"
                              aria-label="六星评定规则"
                              className="party-hd-sixstar-pop"
                              onClick={() => setShowSixStarDrawer(false)}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid rgba(248, 211, 106, 0.42)', paddingBottom: 4 }}>
                                <span style={{ fontSize: 12.5, fontWeight: 900, color: '#FFE484' }}>
                                  六星评定（{litStarCount}/6）
                                </span>
                                <span style={{ fontSize: 10.5, color: '#F6DCAA' }}>点击收起</span>
                              </div>
                              {sixStars.map((st) => (
                                <div
                                  key={st.key}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 7,
                                    padding: '5px 8px',
                                    borderRadius: 6,
                                    background: st.lit ? 'rgba(245, 184, 46, 0.22)' : 'rgba(255, 247, 223, 0.08)',
                                    border: `1.2px solid ${st.lit ? '#F5B82E' : 'rgba(248, 211, 106, 0.25)'}`,
                                  }}
                                >
                                  <span style={{ fontSize: 14, lineHeight: 1, color: st.lit ? '#FDE047' : '#785032', flexShrink: 0 }}>
                                    ★
                                  </span>
                                  <span style={{ width: 42, fontSize: 11.5, fontWeight: 900, color: '#FFF7DF', flexShrink: 0 }}>
                                    {st.label}
                                  </span>
                                  <span style={{ fontSize: 11, fontWeight: 700, color: st.lit ? '#FEF08A' : '#F6DCAA', lineHeight: 1.25 }}>
                                    {st.rule}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </span>
                      </div>

                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 900, color: '#FFE49E' }}>
                          亲密：{intimacyWord}
                        </span>
                        <div title={`亲密度 ${friendship}/5（${intimacyWord}）`} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          {[1, 2, 3, 4, 5].map((i) => (
                            <img
                              key={i}
                              src={assetUrl(UI_ICON.heart)}
                              alt=""
                              aria-hidden="true"
                              draggable={false}
                              onError={handleImgError}
                              style={{
                                width: 22,
                                height: 22,
                                objectFit: 'contain',
                                opacity: i <= friendship ? 1 : 0.22,
                                filter: i <= friendship ? 'drop-shadow(0 1px 2px rgba(30,11,3,0.4))' : 'grayscale(0.9)',
                              }}
                            />
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* Main Showcase Split: Center Pedestal + Right Tab Content */}
                <div className="party-hd-stage-grid">
                  {/* CENTER HERO PEDESTAL COLUMN (non-overlapping rail + centered pedestal) */}
                  <div className="party-hd-hero-col">
                    {isItemsTab && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 2px' }}>
                        <span style={{ fontSize: 11.5, fontWeight: 900, color: '#FFE49E', width: 28 }}>
                          体力
                        </span>
                        <div className="party-hd-hp-track" style={{ height: 14 }}>
                          <div
                            className="party-hd-hp-fill"
                            style={{
                              width: `${hpPct}%`,
                              background: 'linear-gradient(180deg, #9CFF48 0%, #399E12 100%)',
                            }}
                          />
                          <span className="party-hd-hp-text tabular">
                            {selected.hp}/{stats.hp}
                          </span>
                        </div>
                      </div>
                    )}

                    <div className="party-hd-hero-body collection-party-stage">
                      {/* Dedicated Non-Overlapping Action Medallions Rail */}
                      <div className="party-hd-medallions">
                        <button
                          type="button"
                          className={`party-hd-medallion ${isShowingBase ? 'party-hd-medallion--lit' : ''}`}
                          disabled={!isEvolved}
                          onClick={() => handleToggleStage(false)}
                          title={isEvolved ? '切换最高形态 / 幼体萌态（不影响实力）' : '当前已是初始形态'}
                        >
                          <img src={assetUrl(UI_ICON.stage)} alt="最高形态" onError={handleImgError} />
                          <span className="party-hd-medallion-label">{isShowingBase ? '幼体萌态' : '最高形态'}</span>
                        </button>

                        <button
                          type="button"
                          className={`party-hd-medallion ${isFollowing ? 'party-hd-medallion--lit' : ''}`}
                          onClick={handleSetFollow}
                          title={isFollowing ? '当前正在跟随并首发' : '设为跟随伙伴并排至首位出战'}
                        >
                          <img src={assetUrl(UI_ICON.follow)} alt="跟随" onError={handleImgError} />
                          <span className="party-hd-medallion-label">{isFollowing ? '跟随中' : '跟随'}</span>
                        </button>

                        <button
                          type="button"
                          className="party-hd-medallion"
                          onClick={() => {
                            audio.playSfx('cardSnap');
                            setShowStorage(true);
                          }}
                          title={`打开精灵仓库（共 ${save.storage.length} 只）`}
                        >
                          <img src={assetUrl(UI_ICON.storage)} alt="仓库" onError={handleImgError} />
                          <span className="party-hd-medallion-label">仓库</span>
                        </button>

                        {(canRegularEvolve || canMegaEvolve) && (
                          <button
                            type="button"
                            className="party-hd-medallion party-hd-medallion--mega"
                            onClick={() => {
                              if (canRegularEvolve) handleEvolve();
                              else {
                                audio.playSfx('cardSnap');
                                onRequestMegaEvo(selected);
                              }
                            }}
                            title={canRegularEvolve ? '点击立即进化！' : '点击觉醒超进化！'}
                          >
                            <img src={assetUrl(UI_ICON.mega)} alt={canRegularEvolve ? '进化' : '超进化'} onError={handleImgError} />
                            <span className="party-hd-medallion-label">{canRegularEvolve ? '进化' : '超进化'}</span>
                          </button>
                        )}
                      </div>

                      {/* Animated Hero-Sized Elemental Aura Pedestal */}
                      <ElementalPedestal
                        speciesId={displaySpeciesId}
                        petName={displayName}
                        primaryType={primaryType}
                        isShiny={effectiveShiny}
                        fainted={selected.hp <= 0}
                        crownGrade={selected.crownGrade}
                        maxSpriteSize={stageSpriteMax}
                        compact={isItemsTab}
                        centered
                        motionKey={`${selected.uid}:${displaySpeciesId}:${effectiveShiny ? 1 : 0}`}
                      />
                      <PortraitButton name={displayName} onOpen={() => setShowPortrait(true)} />
                    </div>

                    {/* Floating action pop */}
                    {feedPop && (
                      <div key={feedPop.id} className="party-hd-float-pop tabular">
                        {feedPop.text}
                      </div>
                    )}

                    {/* Unified Bottom of Hero Column: Royal Gold Star Tier + 5 Crowns (Items use anchored tag popover!) */}
                    <div
                      style={{
                        height: 42,
                        flexShrink: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '0 10px 0 8px',
                        borderRadius: 10,
                        background: 'linear-gradient(180deg, #4E1D0C 0%, #2B0D05 64%, #1E0703 100%)',
                        border: '2px solid #160502',
                        boxShadow: 'inset 0 0 0 1.5px #F4C453, 0 2px 0 rgba(14, 4, 1, 0.72)',
                      }}
                    >
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                        <HexStarTierCrest
                          metal={sp.starTier.metal}
                          stars={sp.starTier.stars}
                          label={sp.starTier.label}
                          size={34}
                        />
                        <CrownStrip quality={selected.crownGrade} isShiny={effectiveShiny} size={18} />
                      </div>
                      <span className="tabular" style={{ fontSize: 12, fontWeight: 900, color: isPrismatic ? '#8CF2FF' : '#FFE88E', whiteSpace: 'nowrap' }}>
                        {selected.crownGrade}品{isPrismatic ? ' · 珍稀异色' : ''}
                      </span>
                    </div>
                  </div>

                  {/* RIGHT DETAIL PANE (spring transitions on tab switch) */}
                  <div className="party-hd-detail-col">
                    {tab === 'info' && (
                      <div key="tab-info" className="party-hd-tab-panel" style={{ justifyContent: 'center', gap: 10 }}>
                        <div className="party-hd-ribbon-row">
                          <span className="party-hd-ribbon-tag">百科编号</span>
                          <span className="party-hd-ribbon-val tabular">{String(sp.dexId).padStart(3, '0')}</span>
                        </div>

                        <div className="party-hd-ribbon-row">
                          <span className="party-hd-ribbon-tag">属 性</span>
                          <span className="party-hd-ribbon-val">{sp.types.join(' · ')}</span>
                        </div>

                        <div className="party-hd-ribbon-row">
                          <span className="party-hd-ribbon-tag">身高体重</span>
                          <span className="party-hd-ribbon-val tabular">
                            {sp.heightM}m / {sp.weightKg}kg
                          </span>
                        </div>

                        <div>
                          <div className="party-hd-ribbon-row party-hd-ribbon-row--azure">
                            <span className="party-hd-ribbon-tag">性 格</span>
                            <span className="party-hd-ribbon-val">{formatNatureDisplay(selected.nature)}</span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, paddingLeft: 90, marginTop: 4, flexWrap: 'wrap' }}>
                            {nature.plus && nature.minus ? (
                              <>
                                <span className="w24-nat-plus">
                                  {BATTLE_STAT_LABEL[nature.plus]} +{Math.round((nature.plusMult - 1) * 100)}%
                                </span>
                                <span className="w24-nat-minus">
                                  {BATTLE_STAT_LABEL[nature.minus]} -{Math.round((1 - nature.minusMult) * 100)}%
                                </span>
                              </>
                            ) : (
                              <span style={{ fontSize: 11.5, fontWeight: 800, color: '#8CF0FF' }}>
                                {natureSummary}
                              </span>
                            )}
                          </div>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12 }}>
                            <span className="tabular" style={{ fontWeight: 900, color: '#FFE878' }}>
                              战力 {petCp.toLocaleString()}
                            </span>
                            <span className="tabular" style={{ fontWeight: 800, color: '#7CEEFF' }}>
                              {selected.level >= MAX_LEVEL ? '已满级' : `差 ${remainExp.toLocaleString()} 经验升级`}
                            </span>
                          </div>
                          <div style={{ height: 8, borderRadius: 999, background: '#170602', border: '1.5px solid #160502', overflow: 'hidden' }}>
                            <div style={{ width: `${expPct}%`, height: '100%', background: 'linear-gradient(90deg, #64D8FF, #126EC4)' }} />
                          </div>
                        </div>

                        {(sp.evolvesTo || sp.megaTo) && (
                          <div
                            style={{
                              padding: '5px 10px',
                              borderRadius: 8,
                              background: canRegularEvolve || canMegaEvolve ? 'linear-gradient(90deg, #7A4008 0%, #522505 100%)' : 'rgba(20, 7, 3, 0.56)',
                              border: `1.6px solid ${canRegularEvolve || canMegaEvolve ? '#FFE85E' : 'rgba(244, 196, 83, 0.35)'}`,
                              color: canRegularEvolve || canMegaEvolve ? '#FFF3A8' : '#EED4AE',
                              fontSize: 12,
                              fontWeight: 900,
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {sp.evolvesTo && sp.evolveLevel
                              ? canRegularEvolve
                                ? '已达进化等级！点击左侧「进化」'
                                : `Lv.${sp.evolveLevel} 可进化为【${getSpecies(sp.evolvesTo).name}】`
                              : sp.megaTo
                                ? canMegaEvolve
                                  ? '已达超进化条件！点击左侧「超进化」'
                                  : `Lv.40 可觉醒超进化【${getSpecies(sp.megaTo).name}】`
                                : ''}
                          </div>
                        )}

                        <div
                          style={{
                            fontSize: 12,
                            lineHeight: 1.44,
                            color: '#EBD3AF',
                            borderTop: '1.5px solid rgba(244, 196, 83, 0.28)',
                            paddingTop: 6,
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

                    {tab === 'stats' && (
                      <div key="tab-stats" className="party-hd-tab-panel" style={{ gap: 8 }}>
                        {!showStatBars ? (
                          <div className="party-hd-radar-stage">
                            <PartyHexRadar
                              ratios={radarRatios}
                              values={stats}
                              naturePlus={nature.plus}
                              natureMinus={nature.minus}
                              size={284}
                              activeKey={hoveredStat}
                              onSelectAxis={setHoveredStat}
                            />
                            <div
                              className="tabular"
                              style={{
                                fontSize: 12.5,
                                fontWeight: 900,
                                color: hoveredStat ? '#FFE878' : '#D9BE98',
                                textAlign: 'center',
                                marginTop: 2,
                                padding: '3px 12px',
                                borderRadius: 999,
                                background: hoveredStat ? 'rgba(244, 196, 83, 0.22)' : 'rgba(255, 240, 196, 0.06)',
                                border: '1px solid rgba(244, 196, 83, 0.26)',
                              }}
                            >
                              {hoveredStat
                                ? `${STAT_META.find((m) => m.key === hoveredStat)?.label} · 天赋 ${selected.ivs[hoveredStat]}/${MAX_IV} · 努力值 ${selected.evs[hoveredStat]}/${MAX_EV_SINGLE}`
                                : '点一下任意能力看天赋与努力值（红+ 蓝- 为性格修正）'}
                            </div>
                          </div>
                        ) : (
                          <div
                            style={{
                              flex: 1,
                              display: 'flex',
                              flexDirection: 'column',
                              justifyContent: 'center',
                              gap: 9,
                              padding: '8px 10px',
                              borderRadius: 10,
                              background: 'rgba(20, 7, 3, 0.72)',
                              border: '1.8px solid rgba(244, 196, 83, 0.42)',
                            }}
                          >
                            {STAT_META.map((sm) => {
                              const val = stats[sm.key];
                              const iv = selected.ivs[sm.key];
                              const ev = selected.evs[sm.key];
                              const pct = Math.max(8, Math.min(100, Math.round((val / maxStatBar) * 100)));
                              const isBoost = nature.plus === sm.key;
                              const isNerf = nature.minus === sm.key;
                              return (
                                <div key={sm.key} className="tabular" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                  <span
                                    style={{
                                      width: 52,
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: 3,
                                      fontSize: 12,
                                      fontWeight: 900,
                                      color: isBoost ? '#FCA5A5' : isNerf ? '#7DD3FC' : '#FFF7DF',
                                      flexShrink: 0,
                                    }}
                                  >
                                    <span>{sm.label}</span>
                                    {isBoost && <span className="w24-nat-plus">+</span>}
                                    {isNerf && <span className="w24-nat-minus">-</span>}
                                  </span>
                                  <span
                                    style={{
                                      width: 46,
                                      textAlign: 'center',
                                      fontSize: 10.5,
                                      fontWeight: 900,
                                      padding: '1px 4px',
                                      borderRadius: 5,
                                      background: iv >= MAX_IV ? '#FFE878' : '#3A1508',
                                      border: '1.2px solid #160502',
                                      color: iv >= MAX_IV ? '#220902' : '#FFE4B0',
                                      flexShrink: 0,
                                    }}
                                  >
                                    天赋{iv}
                                  </span>
                                  <div style={{ flex: 1, height: 11, borderRadius: 999, background: '#160502', border: '1.4px solid #6E3914', overflow: 'hidden' }}>
                                    <div style={{ width: `${pct}%`, height: '100%', background: sm.color }} />
                                  </div>
                                  <span style={{ width: 58, textAlign: 'right', fontSize: 11, fontWeight: 800, color: '#DEC19A', flexShrink: 0 }}>
                                    努力 {ev}
                                  </span>
                                  <span style={{ width: 34, textAlign: 'right', fontSize: 13.5, fontWeight: 900, color: '#7CEEFF', flexShrink: 0 }}>
                                    {val}
                                  </span>
                                </div>
                              );
                            })}
                            <div style={{ fontSize: 11.5, fontWeight: 800, color: '#E3C7A1', textAlign: 'center', marginTop: 2 }}>
                              天赋最高 {MAX_IV} · 努力值越高，伙伴战斗力越强哦！
                            </div>
                          </div>
                        )}

                        <div
                          style={{
                            height: 32,
                            flexShrink: 0,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            borderTop: '1.6px solid rgba(244, 196, 83, 0.3)',
                            paddingTop: 4,
                          }}
                        >
                          <span className="tabular" style={{ fontSize: 13, fontWeight: 900, color: '#FFE8A3' }}>
                            努力值 {totalEv}/{MAX_EV_TOTAL}
                          </span>
                          <div style={{ display: 'inline-flex', gap: 6 }}>
                            <button
                              type="button"
                              className={`party-hd-pill ${showStatBars ? 'is-active' : ''}`}
                              onClick={() => {
                                audio.playSfx('cardSnap');
                                setShowStatBars((v) => !v);
                              }}
                            >
                              {showStatBars ? '雷达图' : '明细条'}
                            </button>
                            <button
                              type="button"
                              className="party-hd-pill"
                              onClick={() => {
                                audio.playSfx('cardSnap');
                                if (onOpenWorkshop) onOpenWorkshop('iv');
                                else onOpenEvWheel();
                              }}
                            >
                              天赋修炼
                            </button>
                            <button
                              type="button"
                              className="party-hd-pill"
                              onClick={() => {
                                audio.playSfx('cardSnap');
                                onOpenEvWheel();
                              }}
                            >
                              努力转盘
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {tab === 'skills' && (
                      <div key="tab-skills" className="party-hd-tab-panel" style={{ gap: 8 }}>
                        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 9 }}>
                          {[0, 1, 2, 3].map((slotIdx) => {
                            const sid = selected.skillIds[slotIdx];
                            if (!sid) {
                              return (
                                <button
                                  key={`sk-e-${slotIdx}`}
                                  type="button"
                                  onClick={() => {
                                    audio.playSfx('cardSnap');
                                    setSkillModalSlot(slotIdx);
                                  }}
                                  style={{ padding: 0, border: 'none', background: 'transparent', cursor: 'pointer' }}
                                >
                                  <GhibliEmptySlot
                                    dark
                                    label={`空招式槽 ${slotIdx + 1} · 点击装入`}
                                    style={{ height: 68, width: '100%', flexDirection: 'row', gap: 8 }}
                                  />
                                </button>
                              );
                            }
                            return (
                              <OctSkillCard
                                key={sid}
                                skillId={sid}
                                curPp={selected.skillPps[sid]}
                                height={68}
                                onClick={() => {
                                  audio.playSfx('cardSnap');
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
                            height: 34,
                            flexShrink: 0,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            borderTop: '1.6px solid rgba(244, 196, 83, 0.3)',
                            paddingTop: 4,
                          }}
                        >
                          <span className="tabular" style={{ fontSize: 12.5, fontWeight: 900, color: '#FFE8A3' }}>
                            已领悟 {unlockedPoolCount} 招
                          </span>
                          <button
                            type="button"
                            className="party-hd-btn party-hd-btn--gold"
                            onClick={() => {
                              audio.playSfx('cardSnap');
                              setSkillModalSlot(0);
                            }}
                          >
                            更换技能
                          </button>
                        </div>
                      </div>
                    )}

                    {tab === 'items' && (
                      <div key="tab-items" className="party-hd-tab-panel w24-item-grid-host">
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 5, flexShrink: 0 }}>
                          {ITEM_SUB_TABS.map((st) => (
                            <button
                              key={st.key}
                              type="button"
                              title={st.title}
                              className={`party-hd-pill ${itemSub === st.key ? 'is-active' : ''}`}
                              onClick={() => {
                                audio.playSfx('cardSnap');
                                setItemSub(st.key);
                              }}
                              style={{ flex: 1, justifyContent: 'center' }}
                            >
                              {st.label}
                            </button>
                          ))}
                        </div>

                        <div
                          style={{
                            flex: 1,
                            minHeight: 0,
                            display: 'grid',
                            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                            gridTemplateRows: 'repeat(4, minmax(0, 1fr))',
                            gap: 7,
                          }}
                        >
                          {Array.from({ length: PET_ITEMS_PAGE_SIZE }).map((_, slotIdx) => {
                            const it = pagedPetItems[slotIdx];
                            if (!it) {
                              return <GhibliEmptySlot key={`it-em-${slotIdx}`} dark data-slot-idx={slotIdx} style={{ padding: 4 }} />;
                            }
                            const owned = save.items[it.id] ?? 0;
                            const isSel = itemPopSlot === slotIdx && activeItem?.id === it.id;
                            const eff = getItemEffectPill(it);
                            return (
                              <button
                                key={it.id}
                                type="button"
                                data-slot-idx={slotIdx}
                                aria-label={`${it.name} 拥有 ${owned}`}
                                title={`${it.name} · ${eff.label}（拥有 ${owned}）`}
                                onClick={() => {
                                  audio.playSfx('cardSnap');
                                  if (itemPopSlot === slotIdx && selectedItemId === it.id) {
                                    setItemPopSlot(null);
                                    return;
                                  }
                                  setSelectedItemId(it.id);
                                  setItemQty(1);
                                  setItemQtyInput('1');
                                  setItemPopSlot(slotIdx);
                                }}
                                className={[
                                  'party-hd-item-tile',
                                  isSel ? 'is-selected' : '',
                                  owned <= 0 ? 'is-zero' : '',
                                ]
                                  .filter(Boolean)
                                  .join(' ')}
                              >
                                <ItemSpriteIcon itemId={it.id} size={46} />
                                <span className="party-hd-item-qty tabular">×{owned}</span>
                              </button>
                            );
                          })}
                        </div>

                        {/* Anchored Floating Item Tag Popover (LIVE-#37-5 & LIVE-#35/#36) */}
                        {itemPopSlot !== null && activeItem && activePill && (() => {
                          const row = Math.floor(itemPopSlot / 3);
                          const col = itemPopSlot % 3;
                          const placeBelow = row <= 1;
                          const arrowLeftPct = col === 0 ? 16 : col === 1 ? 50 : 84;
                          const isBatch = supportsBatchQty(activeItem);
                          const popPos: React.CSSProperties = placeBelow
                            ? { top: row === 0 ? 104 : 178, left: 0, right: 0, width: '100%' }
                            : { bottom: row === 3 ? 104 : 178, left: 0, right: 0, width: '100%' };
                          return (
                            <div
                              role="region"
                              aria-label={`${activeItem.name} 使用窗口`}
                              className="w24-item-pop"
                              style={popPos}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <span
                                aria-hidden="true"
                                className={`w24-item-pop-arrow${placeBelow ? '' : ' w24-item-pop-arrow--bottom'}`}
                                style={
                                  placeBelow
                                    ? { top: -7, left: `calc(${arrowLeftPct}% - 6px)` }
                                    : { bottom: -7, left: `calc(${arrowLeftPct}% - 6px)` }
                                }
                              />
                              <div className="w24-item-pop-head">
                                <div className="w24-item-pop-title">
                                  <ItemSpriteIcon itemId={activeItem.id} size={22} />
                                  <span className="w24-item-pop-name">{activeItem.name}</span>
                                  <span
                                    className="w24-item-pop-badge"
                                    style={{
                                      background: activePill.bg,
                                      color: activePill.color,
                                      border: `1px solid ${activePill.border}`,
                                    }}
                                  >
                                    {activePill.label}
                                  </span>
                                </div>
                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                                  <span
                                    className="tabular"
                                    style={{
                                      fontSize: 11.5,
                                      fontWeight: 900,
                                      color: activeItemOwned > 0 ? '#FFE878' : '#FCA5A5',
                                    }}
                                  >
                                    持有 ×{activeItemOwned}
                                  </span>
                                  <button
                                    type="button"
                                    className="w24-item-pop-close"
                                    aria-label="收起道具窗口"
                                    onClick={() => setItemPopSlot(null)}
                                  >
                                    ×
                                  </button>
                                </div>
                              </div>

                              {activeItem.evBoost && (
                                <div className="w24-item-ev-grid">
                                  {STAT_META.map((sm) => (
                                    <button
                                      key={sm.key}
                                      type="button"
                                      className={`party-hd-pill ${evStat === sm.key ? 'is-active' : ''}`}
                                      onClick={() => {
                                        audio.playSfx('cardSnap');
                                        setEvStat(sm.key);
                                      }}
                                      title={`${sm.label} 当前努力值 ${selected.evs[sm.key]}/${MAX_EV_SINGLE}`}
                                      style={{ height: 22, padding: 0, justifyContent: 'center', fontSize: 10.5 }}
                                    >
                                      {sm.label}
                                    </button>
                                  ))}
                                </div>
                              )}

                              {activeItem.natureTonic && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                                    <div className="party-hd-seg" role="group" aria-label="性格培育方式">
                                      <button
                                        type="button"
                                        disabled={!upgradedNature}
                                        className={natureMode === 'upgrade' ? 'is-active' : ''}
                                        onClick={() => {
                                          audio.playSfx('cardSnap');
                                          setNatureMode('upgrade');
                                        }}
                                      >
                                        {upgradedNature ? `升→${upgradedNature}` : '已满Ⅲ阶'}
                                      </button>
                                      <button
                                        type="button"
                                        className={natureMode === 'preset' ? 'is-active' : ''}
                                        onClick={() => {
                                          audio.playSfx('cardSnap');
                                          setNatureMode('preset');
                                        }}
                                      >
                                        定向Ⅱ阶
                                      </button>
                                    </div>
                                    <span style={{ fontSize: 10.5, color: '#FFE49E', fontWeight: 800, whiteSpace: 'nowrap' }}>
                                      现:{selected.nature}
                                    </span>
                                  </div>
                                  {natureMode === 'preset' && (
                                    <div className="w24-item-nature-grid">
                                      {POPULAR_T2_NATURE_NAMES.map((natName) => {
                                        const isCur = selected.nature === natName;
                                        return (
                                          <button
                                            key={natName}
                                            type="button"
                                            disabled={isCur}
                                            title={isCur ? `${natName}（当前性格）` : formatNatureTip(natName)}
                                            className={`party-hd-pill ${targetNature === natName && !isCur ? 'is-active' : ''}`}
                                            onClick={() => {
                                              audio.playSfx('cardSnap');
                                              setTargetNature(natName);
                                            }}
                                            style={{ height: 21, padding: 0, justifyContent: 'center', fontSize: 10 }}
                                          >
                                            {natName}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              )}

                              {isBatch && activeItemOwned > 0 && (
                                <div className="w24-item-qty-row">
                                  <button
                                    type="button"
                                    className="w24-item-step-btn"
                                    aria-label="减少数量"
                                    disabled={!activeItemCheck.ok || clampedQty <= 1}
                                    onClick={() => setBoundedQty(clampedQty - 1)}
                                  >
                                    −
                                  </button>
                                  <input
                                    type="number"
                                    min={1}
                                    max={maxStepQty}
                                    aria-label="使用数量"
                                    disabled={!activeItemCheck.ok}
                                    className="w24-item-qty-input tabular"
                                    value={itemQtyInput}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      setItemQtyInput(raw);
                                      const parsed = Number.parseInt(raw, 10);
                                      if (Number.isFinite(parsed) && parsed >= 1) {
                                        setItemQty(Math.min(maxStepQty, parsed));
                                      }
                                    }}
                                    onBlur={() => setBoundedQty(Number.parseInt(itemQtyInput, 10) || 1)}
                                  />
                                  <button
                                    type="button"
                                    className="w24-item-step-btn"
                                    aria-label="增加数量"
                                    disabled={!activeItemCheck.ok || clampedQty >= maxStepQty}
                                    onClick={() => setBoundedQty(clampedQty + 1)}
                                  >
                                    +
                                  </button>
                                  <div className="w24-item-chips">
                                    {(
                                      [
                                        { label: '×1', val: 1 },
                                        { label: '×10', val: 10 },
                                        { label: '×50', val: 50 },
                                        { label: 'MAX', val: maxStepQty },
                                      ] as const
                                    ).map((chip) => (
                                      <button
                                        key={chip.label}
                                        type="button"
                                        disabled={!activeItemCheck.ok || (chip.label !== 'MAX' && chip.val > maxStepQty)}
                                        className={`w24-item-chip tabular ${clampedQty === chip.val ? 'is-active' : ''}`}
                                        onClick={() => {
                                          audio.playSfx('cardSnap');
                                          setBoundedQty(chip.val);
                                        }}
                                      >
                                        {chip.label}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}

                              <div className={`w24-item-preview tabular ${activeItemCheck.ok ? '' : 'w24-item-preview--err'}`}>
                                {!activeItemCheck.ok
                                  ? activeItemCheck.reason
                                  : liveItemPreview ?? activeItem.description}
                              </div>

                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                <span className="tabular" style={{ fontSize: 10.5, fontWeight: 800, color: '#E3C7A1' }}>
                                  努力 {totalEv}/{MAX_EV_TOTAL} · {allMaxIv ? '满天赋' : '可升天赋'}
                                </span>
                                <button
                                  type="button"
                                  className="party-hd-btn party-hd-btn--gold"
                                  disabled={!activeItemCheck.ok}
                                  onClick={handleUseItem}
                                  style={{ height: 27, padding: '0 16px', fontSize: 12 }}
                                >
                                  {clampedQty > 1 && actualUsed > 0
                                    ? `${getActionVerb(activeItem)} ×${actualUsed}`
                                    : getActionVerb(activeItem)}
                                </button>
                              </div>
                            </div>
                          );
                        })()}

                        <div
                          className="tabular"
                          style={{
                            height: 24,
                            flexShrink: 0,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 12,
                            fontSize: 12,
                            fontWeight: 900,
                            color: '#FFE49E',
                          }}
                        >
                          <button
                            type="button"
                            className="party-hd-pill"
                            aria-label="上一页"
                            disabled={safeItemPage <= 1}
                            onClick={() => {
                              audio.playSfx('pageTurn');
                              setItemPopSlot(null);
                              setItemPage((p) => Math.max(1, p - 1));
                            }}
                            style={{ padding: '0 8px' }}
                          >
                            ‹
                          </button>
                          <span>{safeItemPage}/{totalItemPages}</span>
                          <button
                            type="button"
                            className="party-hd-pill"
                            aria-label="下一页"
                            disabled={safeItemPage >= totalItemPages}
                            onClick={() => {
                              audio.playSfx('pageTurn');
                              setItemPopSlot(null);
                              setItemPage((p) => Math.min(totalItemPages, p + 1));
                            }}
                            style={{ padding: '0 8px' }}
                          >
                            ›
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Floating Skill Hover Tooltip — anchored cleanly inside right skill column (never over pet's face) */}
                  {hoveredSkill && hoveredSkillSlot !== null && (() => {
                    const placeBelow = hoveredSkillSlot <= 1;
                    const tipStyle: React.CSSProperties = placeBelow
                      ? { top: hoveredSkillSlot === 0 ? 88 : 165 }
                      : { bottom: hoveredSkillSlot === 2 ? 196 : 119 };
                    return (
                      <div
                        className={`party-hd-skill-tip ${placeBelow ? 'party-hd-skill-tip--below' : 'party-hd-skill-tip--above'}`}
                        style={tipStyle}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 3 }}>
                          <span style={{ fontSize: 13.5, fontWeight: 900, color: '#FFE480' }}>
                            {hoveredSkill.name}
                          </span>
                          <span className="tabular" style={{ fontSize: 11, fontWeight: 800, color: '#F6DCAA', whiteSpace: 'nowrap' }}>
                            {hoveredSkill.power > 0 ? `威力 ${hoveredSkill.power}` : '辅助强化'}
                            {' · 命中 '}
                            {hoveredSkill.accuracy === 0 || hoveredSkill.accuracy >= 999 ? '必中' : `${hoveredSkill.accuracy}%`}
                            {' · PP '}
                            {hoveredSkill.pp}
                          </span>
                        </div>
                        <div style={{ fontSize: 11.5, lineHeight: 1.4, color: '#FFF7DF', fontWeight: 600 }}>
                          {hoveredSkill.description}
                        </div>
                        <div style={{ fontSize: 10.5, color: '#F8D36A', marginTop: 4, fontWeight: 800 }}>
                          点击招式卡即可直接替换该槽技能
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>

            {/* BOTTOM 4 SLANTED COPPER-GOLD FOLDER TABS */}
            <div className="party-hd-tabs-wrap" role="tablist" aria-label="精灵背包页签">
              {tabs.map((t) => {
                const isAct = tab === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    role="tab"
                    aria-selected={isAct}
                    className={`party-hd-tab ${isAct ? 'is-active' : ''}`}
                    onClick={() => {
                      audio.playSfx('pageTurn');
                      setTab(t.key);
                      setHoveredSkillSlot(null);
                      setShowSixStarDrawer(false);
                      setItemPopSlot(null);
                    }}
                  >
                    <HandPaintedIcon name={t.icon} size={15} color={isAct ? '#1E0B03' : '#FFF3A8'} />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Unclipped [X] Close Button perched top-right */}
        <button
          type="button"
          className="party-hd-close"
          aria-label="关闭"
          onClick={() => {
            audio.playSfx('uiClose');
            onClose();
          }}
        >
          <HandPaintedIcon name="close" size={16} color="#1E0B03" />
        </button>
      </div>

      {/* Inline Level-Up Celebration Overlay — sibling of .party-hd-shell so scrim covers full backdrop seamlessly */}
      {levelUpData && (
        <PartyLevelUpOverlay data={levelUpData} onClose={() => setLevelUpData(null)} />
      )}
    </div>
  );
};

export default PartyModal;
