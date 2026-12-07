import React, { useEffect, useMemo, useState } from 'react';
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
  EV_STAT_DIVISOR,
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
import {
  CreamItemSlot,
  CrownStrip,
  FlashModal,
  GoldStatRow,
  IntimacyHearts,
  ItemSpriteIcon,
  UiIcon,
} from './FlashChrome.tsx';
import { StarTierBadge, StatRadarChart } from './Icons.tsx';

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
}

type InternalTab = 'info' | 'stats' | 'skills' | 'items';

const normalizeTab = (t?: PartyDetailTab): InternalTab => {
  if (!t || t === 'info') return 'info';
  if (t === 'stats') return 'stats';
  if (t === 'skills') return 'skills';
  return 'items'; // maps both 'items' and legacy 'feed' seamlessly
};

const STAT_META: ReadonlyArray<{ key: StatKey; label: string; short: string; color: string }> = [
  { key: 'hp', label: '体力', short: '体', color: '#7EE838' },
  { key: 'atk', label: '攻击', short: '攻', color: '#FF7060' },
  { key: 'def', label: '防御', short: '防', color: '#FFD24C' },
  { key: 'spatk', label: '特攻', short: '特攻', color: '#D18CFF' },
  { key: 'spdef', label: '特防', short: '特防', color: '#5BE0FF' },
  { key: 'spd', label: '速度', short: '速', color: '#7CC6FF' },
];

const BATTLE_STAT_LABEL: Record<BattleStatKey, string> = {
  atk: '攻击',
  def: '防御',
  spatk: '特攻',
  spdef: '特防',
  spd: '速度',
};

const POPULAR_T2_NATURES: ReadonlyArray<{ name: string; tip: string }> = [
  { name: '固执Ⅱ', tip: '+攻-特攻' },
  { name: '谨慎Ⅱ', tip: '+特攻-攻' },
  { name: '大胆Ⅱ', tip: '+防-攻' },
  { name: '淘气Ⅱ', tip: '+防-特攻' },
  { name: '安静Ⅱ', tip: '+特防-攻' },
  { name: '慎重Ⅱ', tip: '+特防-特攻' },
];

/** 严格收录 14 种精灵可用道具（彻底隐藏仅战内用的 status_cure！） */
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

const PET_ITEMS_PAGE_SIZE = 12; // Exact 2013 3 cols × 4 rows
const RAINBOW_RING_COLORS = ['#FF5EC4', '#FFE14D', '#59F266', '#4CE8FF', '#A970FF', '#FF7B47'] as const;
const EV_FRUIT_BOOST = ITEMS.ev_fruit?.evBoost ?? 15;
const INPUT_CSS: React.CSSProperties = {
  height: 34,
  borderRadius: 6,
  background: '#190804',
  border: '2px solid #8A5218',
  color: '#FFF9EE',
  fontSize: 13,
  fontWeight: 700,
};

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

const hpClass = (r: number): 'high' | 'mid' | 'low' => (r > 0.5 ? 'high' : r > 0.22 ? 'mid' : 'low');
const spriteName = (inst: SpriteInstance) => inst.nickname?.trim() || getSpecies(inst.speciesId).name;

function getSlotMicroBadge(item: ItemDef): string {
  switch (item.id) {
    case 'donut_small': return '+400';
    case 'donut_mid': return '+2.2k';
    case 'donut_large': return '+1万';
    case 'dish_levelup': return '+1级';
    case 'potion_small': return '+45';
    case 'potion_mid': return '+120';
    case 'potion_high': return '全满';
    case 'pp_elixir': return 'PP+10';
    case 'ev_fruit': return '+15';
    case 'ev_reset_tonic': return '存池';
    case 'iv_stone': return 'IV+2';
    case 'nature_tonic': return '性格';
    case 'quality_capsule': return '+1冠';
    case 'restore_card': return '幼态';
    default: return item.shortEffect?.slice(0, 5) ?? '';
  }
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
  return Boolean(
    item.id.startsWith('donut_') ||
      item.id.startsWith('potion_') ||
      item.id === 'ev_fruit',
  );
}

function computeActualQty(
  item: ItemDef,
  pet: SpriteInstance,
  owned: number,
  want: 1 | 5,
  evStat: StatKey,
  costumeBonus: CostumeDef['bonus'] | undefined,
): number {
  if (owned <= 0) return 0;
  if (!supportsBatchQty(item)) return 1;
  const maxHp = calcStats(pet, costumeBonus).hp;
  if (item.healRatio) return pet.hp > 0 && pet.hp < maxHp ? 1 : 0;
  if (item.healHp) {
    if (pet.hp <= 0 || pet.hp >= maxHp) return 0;
    const needed = Math.ceil((maxHp - pet.hp) / item.healHp);
    return Math.max(1, Math.min(owned, want, needed));
  }
  if (item.expAmount && item.id.startsWith('donut_')) {
    const sim = cloneSprite(pet);
    let used = 0;
    const cap = Math.min(owned, want);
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
    return Math.max(1, Math.min(owned, want, needed));
  }
  return 1;
}

const ElementBadge: React.FC<{ type: ElementType; compact?: boolean }> = ({ type, compact }) => {
  const m = TYPE_META[type];
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        padding: compact ? '1px 6px' : '2px 9px',
        minWidth: compact ? 24 : 30,
        borderRadius: 6,
        background: `linear-gradient(180deg, ${m.highlight} 0%, ${m.bg} 55%, ${m.border} 100%)`,
        border: '1.8px solid #1B0904',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.45), 0 1.5px 0 #1B0904',
        color: m.text,
        fontSize: 12,
        fontWeight: 900,
        lineHeight: 1.2,
        textShadow: '0 1px 1px rgba(0,0,0,0.75)',
        whiteSpace: 'nowrap',
      }}
    >
      {m.short}
    </span>
  );
};

const GenderGlyph: React.FC<{ gender: 'M' | 'F'; compact?: boolean }> = ({ gender, compact }) => {
  const male = gender === 'M';
  if (compact) {
    return (
      <span
        title={male ? '雄性（除速度外5项+1）' : '雌性'}
        style={{
          fontSize: 12,
          fontWeight: 900,
          lineHeight: 1,
          color: male ? '#7CE0FF' : '#FF9CC2',
          flexShrink: 0,
        }}
      >
        {male ? '♂' : '♀'}
      </span>
    );
  }
  return (
    <span
      title={male ? '雄性（除速度外 5 项能力 +1）' : '雌性'}
      aria-label={male ? '雄性' : '雌性'}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        width: 24,
        height: 22,
        borderRadius: 6,
        fontSize: 13,
        fontWeight: 900,
        lineHeight: 1,
        background: male ? '#123A66' : '#6B1838',
        border: `1.8px solid ${male ? '#68C5FF' : '#FF8AB8'}`,
        color: male ? '#9BE0FF' : '#FFC4DC',
      }}
    >
      {male ? '♂' : '♀'}
    </span>
  );
};

const SpriteArt: React.FC<{
  speciesId: string;
  isShiny: boolean;
  maxSize: number;
  alt: string;
  className?: string;
}> = ({ speciesId, isShiny, maxSize, alt, className }) => {
  const activeKey = `${speciesId}:${isShiny ? 's' : 'n'}`;
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const fallback = failedKey === activeKey;
  const sp = getSpecies(speciesId);
  const src = assetUrl(
    fallback
      ? `./assets/sprites/${sp.spriteKey}.png`
      : getSpriteAssetPath(speciesId, isShiny),
  );
  const tint = getSpriteShinyFilter(speciesId, isShiny, fallback);
  const drop = 'drop-shadow(0 6px 8px rgba(18, 6, 2, 0.55))';
  return (
    <img
      key={`${activeKey}:${fallback ? 'fb' : 'raw'}`}
      src={src}
      alt={alt}
      draggable={false}
      className={className}
      onError={(e) => {
        if (applyLocalAssetFallback(e.currentTarget)) return;
        if (!fallback && isShiny && sp.hasShinyAsset) setFailedKey(activeKey);
      }}
      style={{
        maxWidth: maxSize,
        maxHeight: maxSize,
        width: 'auto',
        height: 'auto',
        objectFit: 'contain',
        display: 'block',
        userSelect: 'none',
        filter: tint ? `${tint} ${drop}` : drop,
      }}
    />
  );
};

/** 2014 六星评定明细计算（等级 / 品阶 / 个体 / 努力 / 护符 / 性格） */
interface SixStarItem {
  key: string;
  label: string;
  lit: boolean;
  detail: string;
}

function evaluateSixStars(pet: SpriteInstance): SixStarItem[] {
  const avgIv = Math.floor(
    (pet.ivs.hp + pet.ivs.atk + pet.ivs.def + pet.ivs.spatk + pet.ivs.spdef + pet.ivs.spd) / 6,
  );
  const totalEv = getTotalEvs(pet.evs);
  const charmCount = pet.charms.filter(Boolean).length;
  const nat = getNature(pet.nature);

  return [
    {
      key: 'lv',
      label: '等级',
      lit: pet.level >= 80,
      detail: pet.level >= 80 ? `等级达标 Lv.${pet.level} ★` : `等级 Lv.${pet.level}/80`,
    },
    {
      key: 'grade',
      label: '品阶',
      lit: pet.crownGrade >= 5,
      detail: pet.crownGrade >= 5 ? '五品异色皇冠 ★' : `品阶 ${pet.crownGrade}/5 品`,
    },
    {
      key: 'iv',
      label: '个体',
      lit: avgIv >= 26,
      detail: avgIv >= 26 ? `均个体 ${avgIv}/31 ★` : `均个体 ${avgIv}/26`,
    },
    {
      key: 'ev',
      label: '努力',
      lit: totalEv >= 450,
      detail: totalEv >= 450 ? `总努力 ${totalEv}/${MAX_EV_TOTAL} ★` : `总努力 ${totalEv}/450`,
    },
    {
      key: 'charm',
      label: '护符',
      lit: charmCount >= 4,
      detail: charmCount >= 4 ? `护符镶嵌 ${charmCount}/6 ★` : `护符 ${charmCount}/4 枚`,
    },
    {
      key: 'nature',
      label: '性格',
      lit: nat.tier >= 2,
      detail: nat.tier >= 2 ? `${nat.name}（${nat.tier === 3 ? 'Ⅲ' : 'Ⅱ'}阶）★` : `性格 ${nat.name}（升Ⅱ阶点亮）`,
    },
  ];
}

/** 原地 EXP 升级成长浮层（7 行 <GoldStatRow> + 亮绿 ▲ +N，零死灰 '—'！） */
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
  const { gain, petName, displaySpeciesId, isShiny, expGained } = data;
  const lvDiff = gain.toLevel - gain.fromLevel;
  const evoName = gain.canEvolveTo ? getSpecies(gain.canEvolveTo).name : null;

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 30,
        background: 'rgba(18, 6, 2, 0.78)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
        animation: 'fadeIn 140ms ease-out',
      }}
      onClick={onClose}
    >
      <div
        className="flash-subcard"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 536,
          maxWidth: '100%',
          padding: '14px 18px',
          background: 'linear-gradient(180deg, #54210A 0%, #2B0D04 100%)',
          border: '3px solid #FFD34F',
          boxShadow:
            'inset 0 1px 0 rgba(255,248,196,0.5), 0 0 26px rgba(255,186,42,0.55), 0 6px 0 #1B0904',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          animation: 'modalPop 220ms cubic-bezier(0.34, 1.56, 0.64, 1)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span className="flash-gold-ribbon" style={{ fontSize: 15, padding: '4px 18px 4px 12px' }}>
            EXP 升级成长！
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

        <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
          <div
            className="flash-inset"
            style={{
              width: 194,
              flexShrink: 0,
              padding: '12px 10px',
              background:
                'radial-gradient(ellipse at 50% 48%, #7C3F16 0%, #381508 60%, #1C0803 100%)',
              border: '2px solid #E6931B',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <div style={{ fontSize: 15, fontWeight: 900, color: '#FFFDF4' }}>{petName}</div>
            <div style={{ width: 116, height: 108, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <SpriteArt speciesId={displaySpeciesId} isShiny={isShiny} maxSize={106} alt={petName} className="sprite-idle" />
            </div>
            <div className="tabular" style={{ fontSize: 15, fontWeight: 900, color: '#6FE6FF' }}>
              Lv.{gain.fromLevel} → Lv.{gain.toLevel}
            </div>
            {gain.newlyLearnedSkillIds.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }}>
                <div className="sn-new-skill-ribbon" style={{ fontSize: 13, minWidth: 0, padding: '3px 14px' }}>
                  学会新技能！
                </div>
                <div style={{ fontSize: 13, fontWeight: 900, color: '#A5F0FF', textAlign: 'center', lineHeight: 1.3 }}>
                  {gain.newlyLearnedSkillIds.map((sid) => `「${getSkill(sid).name}」`).join(' ')}
                </div>
              </div>
            )}
            {evoName && (
              <span
                style={{
                  padding: '2px 9px',
                  borderRadius: 6,
                  background: '#5C3206',
                  border: '1.5px solid #FFE85E',
                  color: '#FFF3A8',
                  fontSize: 13,
                  fontWeight: 900,
                }}
              >
                可进化 → {evoName}
              </span>
            )}
          </div>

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

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="sn-btn-slant" onClick={onClose} style={{ padding: '6px 28px', fontSize: 14 }}>
            确定
          </button>
        </div>
      </div>
    </div>
  );
};

/** 独立可复用的「精灵仓库」5 列网格弹窗（含「爱心大放生 +1 永久战力/只」内联确认） */
export const SpriteStorageModal: React.FC<SpriteStorageModalProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  onReleasePet,
}) => {
  const [view, setView] = useState<'storage' | 'party'>('storage');
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<ElementType | 'ALL'>('ALL');
  const [pendingRelease, setPendingRelease] = useState<SpriteInstance | null>(null);

  const releasedTotal = save.v3?.releasedCount ?? 0;
  const sourceList = view === 'storage' ? save.storage : save.party;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sourceList.filter((inst) => {
      const sp = getSpecies(inst.speciesId);
      if (typeFilter !== 'ALL' && !sp.types.includes(typeFilter)) return false;
      if (!q) return true;
      return (
        sp.name.toLowerCase().includes(q) ||
        (inst.nickname ?? '').toLowerCase().includes(q) ||
        String(sp.dexId).includes(q)
      );
    });
  }, [sourceList, query, typeFilter]);

  const handleWithdraw = (uid: string) => {
    if (save.party.length >= MAX_PARTY_SIZE) {
      audio.playSfx('errorBuzz');
      onToast(`随身队伍已经有 ${MAX_PARTY_SIZE} 只伙伴啦，先放回 1 只吧！`);
      return;
    }
    const target = save.storage.find((s) => s.uid === uid);
    if (!target) return;
    onUpdateSave((prev) => {
      const next = cloneSave(prev);
      const idx = next.storage.findIndex((s) => s.uid === uid);
      if (idx === -1 || next.party.length >= MAX_PARTY_SIZE) return prev;
      next.party.push(next.storage.splice(idx, 1)[0]);
      return next;
    });
    if (pendingRelease?.uid === uid) setPendingRelease(null);
    audio.playSfx('ballOpen');
    onToast(`「${spriteName(target)}」已加入随身队伍！`);
  };

  const handleDeposit = (uid: string) => {
    const target = save.party.find((s) => s.uid === uid);
    if (!target) return;
    const nm = spriteName(target);
    if (target.isStarter) {
      audio.playSfx('heartPop');
      onToast(`「${nm}」是你最初的伙伴，舍不得离开你哦！`);
      return;
    }
    const check = canMoveToStorage(target, save.party);
    if (!check.ok) {
      audio.playSfx('errorBuzz');
      onToast(check.reason ?? '随身队伍至少要留 1 只伙伴哦！');
      return;
    }
    onUpdateSave((prev) => {
      const next = cloneSave(prev);
      const idx = next.party.findIndex((s) => s.uid === uid);
      if (idx === -1 || next.party.length <= 1 || next.party[idx].isStarter) return prev;
      const [stored] = next.party.splice(idx, 1);
      next.storage.unshift(stored);
      if (next.followUid === stored.uid && next.party[0]) next.followUid = next.party[0].uid;
      return next;
    });
    if (pendingRelease?.uid === uid) setPendingRelease(null);
    audio.playSfx('click');
    onToast(`「${nm}」已安全放回精灵仓库。`);
  };

  const requestRelease = (inst: SpriteInstance) => {
    const nm = spriteName(inst);
    if (inst.isStarter) {
      audio.playSfx('heartPop');
      onToast(`「${nm}」是你的初始命定伙伴，受到永久保护不可放生！`);
      return;
    }
    const inParty = save.party.some((p) => p.uid === inst.uid);
    if (inParty && save.party.length <= 1) {
      audio.playSfx('errorBuzz');
      onToast('随身队伍至少需要保留 1 只出战精灵，不能放生最后一只！');
      return;
    }
    audio.playSfx('click');
    setPendingRelease(inst);
  };

  const confirmRelease = () => {
    if (!pendingRelease) return;
    const target = pendingRelease;
    const nm = spriteName(target);
    if (target.isStarter) {
      setPendingRelease(null);
      return;
    }
    if (onReleasePet) {
      onReleasePet(target.uid);
    } else {
      onUpdateSave((prev) => {
        const base = ensureV3State(cloneSave(prev));
        const sIdx = base.storage.findIndex((s) => s.uid === target.uid);
        if (sIdx !== -1 && !base.storage[sIdx].isStarter) {
          base.storage.splice(sIdx, 1);
          base.v3 = { ...base.v3, releasedCount: (base.v3.releasedCount ?? 0) + 1 };
          return base;
        }
        const pIdx = base.party.findIndex((s) => s.uid === target.uid);
        if (pIdx !== -1 && base.party.length > 1 && !base.party[pIdx].isStarter) {
          const [removed] = base.party.splice(pIdx, 1);
          if (base.followUid === removed.uid && base.party[0]) {
            base.followUid = base.party[0].uid;
          }
          base.v3 = { ...base.v3, releasedCount: (base.v3.releasedCount ?? 0) + 1 };
          return base;
        }
        return prev;
      });
    }
    setPendingRelease(null);
    audio.playSfx('heartPop');
    onToast(`爱心放生了「${nm}」，回归大自然！全队永久战斗力 +1（累计 +${releasedTotal + 1}）！`);
  };

  return (
    <FlashModal
      title="精灵仓库"
      icon="bag"
      width={884}
      height={508}
      onClose={onClose}
      headerLeft={
        <span
          className="flash-currency-pill tabular"
          title="爱心大放生：每放生 1 只精灵永久增加 +1 全队战斗力"
          style={{ borderColor: '#FF8AB8', color: '#FFD6E6' }}
        >
          ♥ 爱心放生 +{releasedTotal} 战力
        </span>
      }
      headerRight={
        <span className="flash-currency-pill tabular">
          队伍 {save.party.length}/{MAX_PARTY_SIZE} · 仓库 {save.storage.length}
        </span>
      }
      bodyStyle={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 9, overflow: 'hidden' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexShrink: 0, flexWrap: 'wrap' }}>
        <div className="sn-tabs">
          <button
            type="button"
            className={`sn-tab ${view === 'storage' ? 'active' : ''}`}
            onClick={() => {
              audio.playSfx('click');
              setView('storage');
              setPendingRelease(null);
            }}
          >
            仓库精灵 ({save.storage.length})
          </button>
          <button
            type="button"
            className={`sn-tab ${view === 'party' ? 'active' : ''}`}
            onClick={() => {
              audio.playSfx('click');
              setView('party');
              setPendingRelease(null);
            }}
          >
            随身队伍 ({save.party.length}/{MAX_PARTY_SIZE})
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜精灵名字或编号..."
            style={{ ...INPUT_CSS, width: 176, padding: '0 10px' }}
          />
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as ElementType | 'ALL')}
            aria-label="按属性筛选"
            style={{ ...INPUT_CSS, padding: '0 10px', color: '#FFE4A3', fontWeight: 800 }}
          >
            <option value="ALL">全部属性</option>
            {ALL_TYPES.map((t) => (
              <option key={t} value={t}>
                {TYPE_META[t].fullName}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Inline Safe Confirm for 爱心大放生 (+1 永久战力/只) */}
      {pendingRelease && (
        <div
          role="alert"
          style={{
            flexShrink: 0,
            padding: '8px 14px',
            borderRadius: 8,
            background: 'linear-gradient(90deg, #5A172A 0%, #7C203B 50%, #5A172A 100%)',
            border: '2.5px solid #FF9CC2',
            boxShadow: '0 0 14px rgba(255,120,170,0.45), 0 3px 0 #1B0904',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ fontSize: 14, fontWeight: 900, color: '#FFFDF6' }}>
            ♥ 确认放生「{spriteName(pendingRelease)} (Lv.{pendingRelease.level})」？将永久增加{' '}
            <span style={{ color: '#FFE85E' }}>+1 全队战斗力</span>！
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="sn-btn-slant"
              onClick={confirmRelease}
              style={{ padding: '4px 18px', fontSize: 13 }}
            >
              确认
            </button>
            <button
              type="button"
              className="sn-btn-slant sn-btn-slant--bronze"
              onClick={() => {
                audio.playSfx('click');
                setPendingRelease(null);
              }}
              style={{ padding: '4px 16px', fontSize: 13 }}
            >
              取消
            </button>
          </div>
        </div>
      )}

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 4 }}>
        {filtered.length === 0 ? (
          <div
            className="flash-inset"
            style={{
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              color: '#FFE4A3',
              fontSize: 14,
              fontWeight: 800,
            }}
          >
            <UiIcon name="bag" size={44} />
            <span>
              {sourceList.length === 0
                ? '仓库里还是空空的，去野外收服新伙伴吧！'
                : '没有符合筛选条件的精灵。'}
            </span>
          </div>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
              gap: 10,
            }}
          >
            {filtered.map((inst) => {
              const sp = getSpecies(inst.speciesId);
              const nm = spriteName(inst);
              const isPending = pendingRelease?.uid === inst.uid;
              const canRelease =
                !inst.isStarter && (view === 'storage' || save.party.length > 1);
              return (
                <div
                  key={inst.uid}
                  className="flash-subcard"
                  style={{
                    padding: '8px 8px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 4,
                    borderColor: isPending
                      ? '#FF9CC2'
                      : inst.isShiny
                        ? '#4CE8FF'
                        : '#9B5E1A',
                  }}
                >
                  <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="tabular" style={{ fontSize: 12, fontWeight: 900, color: '#FFE4A3' }}>
                      Lv.{inst.level} <GenderGlyph gender={inst.gender} compact />
                    </span>
                    <ElementBadge type={sp.types[0]} compact />
                  </div>
                  <div
                    style={{
                      width: 74,
                      height: 68,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background:
                        'radial-gradient(circle at 50% 62%, rgba(255,210,96,0.22), transparent 72%)',
                    }}
                  >
                    <SpriteArt
                      speciesId={getDisplaySpeciesId(inst)}
                      isShiny={inst.isShiny}
                      maxSize={66}
                      alt={nm}
                    />
                  </div>
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 900,
                      color: '#FFF9EE',
                      textAlign: 'center',
                      lineHeight: 1.2,
                    }}
                  >
                    {nm}
                  </div>
                  <CrownStrip quality={inst.crownGrade} isShiny={inst.isShiny} size={12} />
                  {view === 'storage' ? (
                    <button
                      type="button"
                      className="flash-btn-green"
                      onClick={() => handleWithdraw(inst.uid)}
                      style={{ width: '100%', padding: '4px 6px', fontSize: 12, marginTop: 2 }}
                    >
                      取出入队
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={inst.isStarter ? 'flash-btn-secondary' : 'flash-btn-blue'}
                      onClick={() => handleDeposit(inst.uid)}
                      style={{ width: '100%', padding: '4px 6px', fontSize: 12, marginTop: 2 }}
                    >
                      {inst.isStarter ? '初始伙伴' : '放回仓库'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!canRelease}
                    onClick={() => requestRelease(inst)}
                    title={
                      inst.isStarter
                        ? '初始主宠受保护，不可放生'
                        : '爱心大放生：永久增加 +1 全队战斗力'
                    }
                    style={{
                      width: '100%',
                      padding: '3px 6px',
                      borderRadius: 5,
                      fontSize: 11,
                      fontWeight: 900,
                      background: canRelease ? '#4A1828' : '#2A1D18',
                      border: `1.4px solid ${canRelease ? '#F472B6' : '#574238'}`,
                      color: canRelease ? '#FFD1E6' : '#968278',
                      cursor: canRelease ? 'pointer' : 'not-allowed',
                    }}
                  >
                    {inst.isStarter ? '受保护' : '♥ 放生 +1战力'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </FlashModal>
  );
};

/** 独立可复用的「更换技能」两栏弹窗（minmax(0,1fr) 防爆框 + 可换新招置顶 + 完整换行描述） */
export const SkillAwakenModal: React.FC<SkillAwakenModalProps> = ({
  sprite,
  onApplySkills,
  onToast,
  onClose,
}) => {
  const [activeSlot, setActiveSlot] = useState(0);
  const nm = spriteName(sprite);

  const poolIds = useMemo(() => {
    const all = Array.from(
      new Set([
        ...getUnlockedSkillsAtLevel(sprite.speciesId, sprite.level),
        ...sprite.learnedSkillIds,
        ...sprite.skillIds,
      ]),
    );
    // 将未装备的可替换招式排在最前面，避免被已装备的 4 招压到折叠线下方！
    const unequipped = all.filter((id) => !sprite.skillIds.includes(id));
    const equipped = all.filter((id) => sprite.skillIds.includes(id));
    return [...unequipped, ...equipped];
  }, [sprite.speciesId, sprite.level, sprite.skillIds, sprite.learnedSkillIds]);

  const handleEquip = (skillId: string) => {
    const sk = getSkill(skillId);
    if (sprite.skillIds.includes(skillId)) {
      onToast?.(`「${sk.name}」已经在出战招式里啦！`);
      return;
    }
    const nextIds = [...sprite.skillIds];
    const nextPps = { ...sprite.skillPps, [skillId]: sprite.skillPps[skillId] ?? sk.pp };
    if (nextIds.length < 4) nextIds.push(skillId);
    else nextIds[Math.max(0, Math.min(3, activeSlot))] = skillId;
    audio.playSfx('buff');
    onApplySkills(nextIds, nextPps);
    onToast?.(`${nm} 已装备招式「${sk.name}」！`);
  };

  const handleRemove = (slotIdx: number) => {
    if (sprite.skillIds.length <= 1) {
      onToast?.('至少要保留 1 个出战招式哦！');
      return;
    }
    const removed = getSkill(sprite.skillIds[slotIdx]);
    const nextIds = sprite.skillIds.filter((_, i) => i !== slotIdx);
    audio.playSfx('click');
    onApplySkills(nextIds, { ...sprite.skillPps });
    if (activeSlot >= nextIds.length) setActiveSlot(Math.max(0, nextIds.length - 1));
    onToast?.(`已卸下「${removed.name}」。`);
  };

  return (
    <FlashModal
      title={`${nm} · 更换技能`}
      icon="challenge"
      width={856}
      height={492}
      onClose={onClose}
      headerRight={<span className="flash-currency-pill tabular">已掌握 {poolIds.length} 招</span>}
      bodyStyle={{
        padding: '10px 14px',
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.15fr)',
        gap: 13,
        overflow: 'hidden',
      }}
    >
      <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
          <span className="flash-gold-ribbon">当前出战 ({sprite.skillIds.length}/4)</span>
          <span style={{ fontSize: 13, color: '#FFE4A3', fontWeight: 700 }}>点选要替换的槽位</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7, flex: 1, minHeight: 0, overflowY: 'auto' }}>
          {[0, 1, 2, 3].map((idx) => {
            const sid = sprite.skillIds[idx];
            const isSel = activeSlot === idx;
            if (!sid) {
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setActiveSlot(idx)}
                  className="flash-inset"
                  style={{
                    flex: 1,
                    minHeight: 74,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderStyle: 'dashed',
                    borderColor: isSel ? '#FFE85E' : '#7A4316',
                    color: '#D5B992',
                    fontSize: 13,
                    fontWeight: 800,
                  }}
                >
                  空槽位 · 点击右侧招式装入
                </button>
              );
            }
            const sk = getSkill(sid);
            const curPp = sprite.skillPps[sid] ?? sk.pp;
            const accLabel = sk.accuracy === 0 || sk.accuracy >= 999 ? '必中' : `${sk.accuracy}%`;
            return (
              <div
                key={sid}
                onClick={() => {
                  audio.playSfx('click');
                  setActiveSlot(idx);
                }}
                style={{
                  flex: 1,
                  padding: '8px 11px',
                  borderRadius: 8,
                  cursor: 'pointer',
                  background: `linear-gradient(135deg, ${TYPE_META[sk.type].border} 0%, #240D07 78%)`,
                  border: isSel ? '2.5px solid #FFE85E' : '2px solid #7A4316',
                  boxShadow: isSel
                    ? '0 0 0 2px #1B0904, 0 0 12px rgba(255,232,94,0.4)'
                    : '0 2px 0 #1B0904',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                  gap: 4,
                  minWidth: 0,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <ElementBadge type={sk.type} compact />
                  <span style={{ fontSize: 14, fontWeight: 900, color: '#FFFDF6' }}>{sk.name}</span>
                  <span style={{ fontSize: 12, color: '#FFE4A3', fontWeight: 700 }}>{sk.category}</span>
                  <span className="tabular" style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 900, color: '#FFF4C2' }}>
                    威{sk.power > 0 ? sk.power : '变化'} · 命{accLabel} · PP {curPp}/{sk.pp}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ fontSize: 13, color: '#F5E4C8', lineHeight: 1.35, whiteSpace: 'normal', wordBreak: 'break-word' }}>
                    {sk.description}
                  </span>
                  {sprite.skillIds.length > 1 && (
                    <button
                      type="button"
                      className="flash-btn-secondary"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRemove(idx);
                      }}
                      style={{ padding: '2px 9px', fontSize: 12, flexShrink: 0 }}
                    >
                      卸下
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8, overflow: 'hidden' }}>
        <span className="flash-blue-ribbon" style={{ alignSelf: 'flex-start', flexShrink: 0 }}>
          可替换招式池（未装备优先）
        </span>
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 7,
            paddingRight: 4,
          }}
        >
          {poolIds.map((sid) => {
            const sk = getSkill(sid);
            const equipped = sprite.skillIds.includes(sid);
            const accLabel = sk.accuracy === 0 || sk.accuracy >= 999 ? '必中' : `${sk.accuracy}%`;
            return (
              <div
                key={sid}
                className="flash-subcard"
                style={{
                  padding: '8px 11px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 9,
                  borderColor: equipped ? '#5CE020' : '#9B5E1A',
                  opacity: equipped ? 0.78 : 1,
                  minWidth: 0,
                }}
              >
                <ElementBadge type={sk.type} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 14, fontWeight: 900, color: '#FFFDF6' }}>{sk.name}</span>
                    <span className="tabular" style={{ fontSize: 12, color: '#FFE4A3', fontWeight: 700 }}>
                      {sk.category} · 威{sk.power > 0 ? sk.power : '变化'} · 命{accLabel} · PP {sk.pp}
                    </span>
                  </div>
                  <div style={{ fontSize: 13, color: '#EBD5B3', marginTop: 2, lineHeight: 1.35, whiteSpace: 'normal' }}>
                    {sk.description}
                  </div>
                </div>
                {equipped ? (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      padding: '4px 10px',
                      borderRadius: 6,
                      background: '#1E460E',
                      border: '1.5px solid #6CE830',
                      color: '#D8FFBF',
                      fontSize: 12,
                      fontWeight: 900,
                      flexShrink: 0,
                    }}
                  >
                    ✓ 已装备
                  </span>
                ) : (
                  <button
                    type="button"
                    className="sn-btn-slant"
                    onClick={() => handleEquip(sid)}
                    style={{ padding: '4px 14px', fontSize: 12, flexShrink: 0 }}
                  >
                    换上
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </FlashModal>
  );
};

/** 主弹窗：随身精灵背包（zoomFromParty + 底部 4 左斜切页签 + StatRadarChart + 3×4 亮奶油精灵道具格） */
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
      : (save.party[0]?.uid ?? ''),
  );
  const [tab, setTab] = useState<InternalTab>(() => normalizeTab(initialTab));
  const [showStorage, setShowStorage] = useState(false);
  const [showSkillModal, setShowSkillModal] = useState(false);

  // 精灵道具 3×4 网格状态
  const [itemPage, setItemPage] = useState(1);
  const [selectedItemId, setSelectedItemId] = useState<string>('donut_small');
  const [itemQty, setItemQty] = useState<1 | 5>(1);
  const [evStat, setEvStat] = useState<StatKey>('atk');
  const [targetNature, setTargetNature] = useState<string>('固执Ⅱ');
  const [natureMode, setNatureMode] = useState<'preset' | 'upgrade'>('preset');

  const [hoveredStarKey, setHoveredStarKey] = useState<string | null>(null);
  const [feedPop, setFeedPop] = useState<{ id: number; text: string } | null>(null);
  const [bondNote, setBondNote] = useState<string | null>(null);
  const [levelUpData, setLevelUpData] = useState<PartyLevelUpData | null>(null);

  useEffect(() => {
    if (initialTab) setTab(normalizeTab(initialTab));
  }, [initialTab]);

  useEffect(() => {
    if (initialSelectedUid && save.party.some((p) => p.uid === initialSelectedUid)) {
      setSelectedUid(initialSelectedUid);
    }
  }, [initialSelectedUid, save.party]);

  const selectedIndex = useMemo(() => {
    const idx = save.party.findIndex((p) => p.uid === selectedUid);
    return idx >= 0 ? idx : 0;
  }, [save.party, selectedUid]);

  const selected = save.party[selectedIndex] ?? save.party[0];
  useEffect(() => {
    if (selected && selected.uid !== selectedUid) setSelectedUid(selected.uid);
  }, [selected, selectedUid]);
  useEffect(() => {
    setBondNote(null);
  }, [selectedUid]);

  const petItems = useMemo(
    () =>
      PET_ITEM_IDS.map((id) => ITEMS[id]).filter((it): it is ItemDef => Boolean(it)),
    [],
  );

  // Default to first owned item when switching into items tab
  useEffect(() => {
    if (tab !== 'items') return;
    if ((save.items[selectedItemId] ?? 0) > 0) return;
    const firstOwned = petItems.find((i) => (save.items[i.id] ?? 0) > 0);
    if (firstOwned) setSelectedItemId(firstOwned.id);
  }, [tab, petItems, save.items, selectedItemId]);

  const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
  const leadFriendship = Math.max(1, Math.min(5, Math.round(save.party[0]?.friendship ?? 3)));

  if (!selected) {
    return (
      <FlashModal title="精灵背包" icon="party" zoomFromParty width={916} height={520} onClose={onClose}>
        <div style={{ padding: 40, textAlign: 'center', fontSize: 15, color: '#FFE4A3', fontWeight: 800 }}>
          队伍里还没有精灵伙伴，快去领取你的初始精灵吧！
        </div>
      </FlashModal>
    );
  }

  const sp = getSpecies(selected.speciesId);
  const displayName = spriteName(selected);
  const displaySpeciesId = getDisplaySpeciesId(selected);
  const isEvolved = sp.id !== sp.baseStageId;
  const isShowingBase = isEvolved && displaySpeciesId === sp.baseStageId;
  const stats = calcStats(selected, costumeBonus);
  const petCp = calcPetCp(selected, costumeBonus);
  const nature = getNature(selected.nature);
  const friendship = Math.max(1, Math.min(5, Math.round(selected.friendship ?? 3)));
  const needExp = selected.level >= MAX_LEVEL ? 0 : expForLevel(selected.level);
  const expPct =
    selected.level >= MAX_LEVEL
      ? 100
      : Math.min(100, Math.round((selected.exp / Math.max(1, needExp)) * 100));
  const remainExp = Math.max(0, needExp - selected.exp);
  const hpPct = Math.max(0, Math.min(100, Math.round((selected.hp / Math.max(1, stats.hp)) * 100)));
  const totalEv = getTotalEvs(selected.evs);
  const allMaxIv = isMaxIvs(selected.ivs);
  const canRegularEvolve = Boolean(
    sp.evolvesTo && sp.evolveLevel && selected.level >= sp.evolveLevel,
  );
  const canMegaEvolve = Boolean(!canRegularEvolve && sp.megaTo && selected.level >= 40);
  const showMaxBondMegaHint = Boolean(
    friendship >= 5 && sp.megaTo && !(selected.crownGrade >= 5 && selected.isShiny),
  );
  const sixStars = evaluateSixStars(selected);
  const litStarCount = sixStars.filter((s) => s.lit).length;
  const activeStarInfo = sixStars.find((s) => s.key === hoveredStarKey) ?? null;

  const unlockedPoolCount = new Set([
    ...selected.skillIds,
    ...selected.learnedSkillIds,
    ...getUnlockedSkillsAtLevel(selected.speciesId, selected.level),
  ]).size;

  // Dynamic 6-axis radar ratios reflecting species base + IV/EV growth
  const radarRatios = {
    hp: Math.max(0.18, Math.min(1, sp.radarRatios.hp * 0.78 + (selected.ivs.hp / MAX_IV) * 0.12 + (selected.evs.hp / MAX_EV_SINGLE) * 0.12)),
    atk: Math.max(0.18, Math.min(1, sp.radarRatios.atk * 0.78 + (selected.ivs.atk / MAX_IV) * 0.12 + (selected.evs.atk / MAX_EV_SINGLE) * 0.12)),
    def: Math.max(0.18, Math.min(1, sp.radarRatios.def * 0.78 + (selected.ivs.def / MAX_IV) * 0.12 + (selected.evs.def / MAX_EV_SINGLE) * 0.12)),
    spatk: Math.max(0.18, Math.min(1, sp.radarRatios.spatk * 0.78 + (selected.ivs.spatk / MAX_IV) * 0.12 + (selected.evs.spatk / MAX_EV_SINGLE) * 0.12)),
    spdef: Math.max(0.18, Math.min(1, sp.radarRatios.spdef * 0.78 + (selected.ivs.spdef / MAX_IV) * 0.12 + (selected.evs.spdef / MAX_EV_SINGLE) * 0.12)),
    spd: Math.max(0.18, Math.min(1, sp.radarRatios.spd * 0.78 + (selected.ivs.spd / MAX_IV) * 0.12 + (selected.evs.spd / MAX_EV_SINGLE) * 0.12)),
  };

  const totalItemPages = Math.max(1, Math.ceil(petItems.length / PET_ITEMS_PAGE_SIZE));
  const safeItemPage = Math.min(itemPage, totalItemPages);
  const pagedPetItems = petItems.slice(
    (safeItemPage - 1) * PET_ITEMS_PAGE_SIZE,
    safeItemPage * PET_ITEMS_PAGE_SIZE,
  );
  const activeItem = ITEMS[selectedItemId] ?? petItems[0];
  const activeItemOwned = activeItem ? (save.items[activeItem.id] ?? 0) : 0;
  const activeItemCheck = activeItem
    ? activeItemOwned <= 0
      ? { ok: false, reason: '背包数量为 0，可去道具商城补充' }
      : canUseItemOnPet(activeItem.id, selected, 'bag', {
          costumeBonus,
          targetStat: activeItem.evBoost ? evStat : undefined,
        })
    : { ok: false, reason: '请选择道具' };

  const popFeedback = (text: string) => {
    const id = Date.now();
    setFeedPop({ id, text });
    window.setTimeout(() => setFeedPop((cur) => (cur?.id === id ? null : cur)), 1100);
  };

  const handleSetFollow = () => {
    if (selectedIndex === 0 && save.followUid === selected.uid) {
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
    audio.playSfx('click');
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
      const target = next.party.find((p) => p.uid === selected.uid);
      if (!target) return prev;
      if (consumeRestoreCard) {
        if ((next.items.restore_card ?? 0) <= 0) return prev;
        next.items.restore_card -= 1;
      }
      toggleDisplayStage(target);
      return next;
    });
    audio.playSfx('buff');
    popFeedback(toBase ? '幼体萌态!' : '恢复形态!');
    onToast(
      toBase
        ? `外观已切换为「${getSpecies(sp.baseStageId).name}」幼体萌态（等级与实力不变）！`
        : `已恢复「${sp.name}」当前形态！`,
    );
  };

  const handleEvolve = () => {
    if (!canRegularEvolve || !sp.evolvesTo) return;
    const nextSp = getSpecies(sp.evolvesTo);
    onUpdateSave((prev) => {
      const next = cloneSave(prev);
      const target = next.party.find((p) => p.uid === selected.uid);
      if (!target) return prev;
      evolveSprite(target, sp.evolvesTo, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus);
      if (!next.seenSpecies.includes(nextSp.id)) next.seenSpecies.push(nextSp.id);
      if (!next.caughtSpecies.includes(nextSp.id)) next.caughtSpecies.push(nextSp.id);
      return next;
    });
    audio.playSfx('evolve');
    popFeedback(`进化成 ${nextSp.name}！`);
    onToast(`恭喜！「${sp.name}」成功进化为【${nextSp.name}】！`);
  };

  const handleDepositSelected = () => {
    if (selected.isStarter) {
      const msg = `「${displayName}」是你最初的伙伴，舍不得离开你哦！`;
      audio.playSfx('heartPop');
      setBondNote(msg);
      onToast(msg);
      return;
    }
    const check = canMoveToStorage(selected, save.party);
    if (!check.ok) {
      audio.playSfx('errorBuzz');
      onToast(check.reason ?? '随身队伍至少要留 1 只伙伴哦！');
      return;
    }
    const fallbackUid = save.party.find((p) => p.uid !== selected.uid)?.uid ?? '';
    onUpdateSave((prev) => {
      const next = cloneSave(prev);
      const idx = next.party.findIndex((p) => p.uid === selected.uid);
      if (idx === -1 || next.party.length <= 1 || next.party[idx].isStarter) return prev;
      const [stored] = next.party.splice(idx, 1);
      next.storage.unshift(stored);
      if (next.followUid === stored.uid && next.party[0]) next.followUid = next.party[0].uid;
      return next;
    });
    setSelectedUid(fallbackUid);
    audio.playSfx('click');
    onToast(`「${displayName}」已放回精灵仓库。`);
  };

  const handleUseSelectedItem = () => {
    if (!activeItem) return;
    if (activeItemOwned <= 0) {
      audio.playSfx('errorBuzz');
      onToast(`${activeItem.name} 已用完，可去道具商城补充！`);
      return;
    }
    const check = canUseItemOnPet(activeItem.id, selected, 'bag', {
      costumeBonus,
      targetStat: activeItem.evBoost ? evStat : undefined,
    });
    if (!check.ok) {
      audio.playSfx('errorBuzz');
      onToast(check.reason ?? '当前无法对该伙伴使用该道具');
      return;
    }
    const useCount = computeActualQty(
      activeItem,
      selected,
      activeItemOwned,
      itemQty,
      evStat,
      costumeBonus,
    );
    if (useCount <= 0) {
      audio.playSfx('errorBuzz');
      return;
    }

    // Donuts
    if (activeItem.expAmount) {
      const totalExp = activeItem.expAmount * useCount;
      const gain = addExp(cloneSprite(selected), totalExp, costumeBonus);
      onUpdateSave((prev) => {
        const next = cloneSave(prev);
        const t = next.party.find((p) => p.uid === selected.uid);
        const curQty = next.items[activeItem.id] ?? 0;
        const take = Math.min(useCount, curQty);
        if (!t || take <= 0) return prev;
        next.items[activeItem.id] = curQty - take;
        addExp(t, activeItem.expAmount! * take, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus);
        t.friendship = Math.min(
          5,
          (t.friendship ?? 3) + (activeItem.id === 'donut_large' ? 1 : 0.35) * take,
        );
        return next;
      });
      audio.playSfx(gain ? 'levelUp' : 'heartPop');
      popFeedback(gain ? `升到 Lv.${gain.toLevel}！` : `+${totalExp.toLocaleString()} EXP`);
      if (gain) {
        setLevelUpData({
          petName: displayName,
          displaySpeciesId,
          isShiny: selected.isShiny,
          expGained: totalExp,
          gain,
        });
      } else {
        onToast(`${displayName} 吃下 ${activeItem.name} ×${useCount}，EXP +${totalExp.toLocaleString()}！`);
      }
      return;
    }

    // Level-Up Dish
    if (activeItem.levelUpOne) {
      const gain = useLevelUpDish(cloneSprite(selected), costumeBonus);
      if (!gain) {
        audio.playSfx('errorBuzz');
        onToast(`「${displayName}」已达到满级 Lv.${MAX_LEVEL}！`);
        return;
      }
      onUpdateSave((prev) => {
        const next = cloneSave(prev);
        const t = next.party.find((p) => p.uid === selected.uid);
        if (!t || (next.items[activeItem.id] ?? 0) <= 0) return prev;
        const res = useLevelUpDish(t, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus);
        if (!res) return prev;
        t.friendship = Math.min(5, (t.friendship ?? 3) + 0.6);
        next.items[activeItem.id] -= 1;
        return next;
      });
      audio.playSfx('levelUp');
      popFeedback(`直接升到 Lv.${gain.toLevel}！`);
      setLevelUpData({
        petName: displayName,
        displaySpeciesId,
        isShiny: selected.isShiny,
        expGained: 0,
        gain,
      });
      return;
    }

    // Healing potions (never revives 0 HP!)
    if (activeItem.healHp || activeItem.healRatio) {
      const totalAdd = activeItem.healRatio ? stats.hp : (activeItem.healHp ?? 0) * useCount;
      const healed = Math.min(stats.hp - selected.hp, totalAdd);
      onUpdateSave((prev) => {
        const next = cloneSave(prev);
        const t = next.party.find((p) => p.uid === selected.uid);
        const curQty = next.items[activeItem.id] ?? 0;
        const take = Math.min(useCount, curQty);
        if (!t || t.hp <= 0 || take <= 0) return prev;
        const maxH = calcStats(t, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus).hp;
        if (t.hp >= maxH) return prev;
        const add = activeItem.healRatio ? maxH : (activeItem.healHp ?? 0) * take;
        t.hp = Math.min(maxH, t.hp + add);
        next.items[activeItem.id] = curQty - take;
        return next;
      });
      audio.playSfx('heal');
      popFeedback(`体力 +${healed}`);
      onToast(`为「${displayName}」恢复了 ${healed} 点体力！`);
      return;
    }

    // PP elixir
    if (activeItem.restorePp) {
      onUpdateSave((prev) => {
        const next = cloneSave(prev);
        const t = next.party.find((p) => p.uid === selected.uid);
        if (!t || (next.items[activeItem.id] ?? 0) <= 0) return prev;
        for (const sid of t.skillIds) {
          const maxPp = getSkill(sid).pp;
          t.skillPps[sid] = Math.min(maxPp, (t.skillPps[sid] ?? maxPp) + activeItem.restorePp!);
        }
        next.items[activeItem.id] -= 1;
        return next;
      });
      audio.playSfx('heal');
      popFeedback(`PP +${activeItem.restorePp}`);
      onToast(`「${displayName}」全部出战招式恢复 +${activeItem.restorePp} PP！`);
      return;
    }

    // EV fruit
    if (activeItem.evBoost) {
      const statInfo = STAT_META.find((s) => s.key === evStat)!;
      const room = Math.min(MAX_EV_TOTAL - totalEv, MAX_EV_SINGLE - selected.evs[evStat]);
      const added = Math.min(room, activeItem.evBoost * useCount);
      if (added <= 0) return;
      onUpdateSave((prev) => {
        const next = cloneSave(prev);
        const t = next.party.find((p) => p.uid === selected.uid);
        const curQty = next.items[activeItem.id] ?? 0;
        const take = Math.min(useCount, curQty);
        if (!t || take <= 0) return prev;
        if (
          applyEv(t, evStat, activeItem.evBoost! * take, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus) <=
          0
        ) {
          return prev;
        }
        next.items[activeItem.id] = curQty - take;
        return next;
      });
      audio.playSfx('buff');
      popFeedback(`${statInfo.label}EV +${added}`);
      onToast(`「${displayName}」${statInfo.label}努力值 +${added}（战力 +${added}）！`);
      return;
    }

    // EV reset tonic
    if (activeItem.resetEvToPool) {
      const { refunded } = resetEvsToPool(cloneSprite(selected), costumeBonus);
      if (refunded <= 0) return;
      onUpdateSave((prev) => {
        const base = ensureV3State(cloneSave(prev));
        const t = base.party.find((p) => p.uid === selected.uid);
        if (!t || (base.items[activeItem.id] ?? 0) <= 0) return prev;
        const res = resetEvsToPool(t, COSTUMES_BY_ID[base.equippedCostumeId]?.bonus);
        if (res.refunded <= 0) return prev;
        base.items[activeItem.id] -= 1;
        base.v3 = { ...base.v3, evPool: (base.v3.evPool ?? 0) + res.refunded };
        return base;
      });
      audio.playSfx('buff');
      popFeedback(`努力存池 +${refunded}`);
      onToast(`已清空「${displayName}」努力值，${refunded} 点全额存入小屋努力值分配仪！`);
      return;
    }

    // IV stone
    if (activeItem.ivBoost) {
      const preview = cloneSprite(selected);
      let unlockedShiny = false;
      for (const s of STAT_META) {
        if (upgradeIv(preview, s.key, activeItem.ivBoost).unlockedShiny) unlockedShiny = true;
      }
      onUpdateSave((prev) => {
        const next = cloneSave(prev);
        const t = next.party.find((p) => p.uid === selected.uid);
        if (!t || (next.items[activeItem.id] ?? 0) <= 0) return prev;
        for (const s of STAT_META) upgradeIv(t, s.key, activeItem.ivBoost!);
        next.items[activeItem.id] -= 1;
        return next;
      });
      audio.playSfx(unlockedShiny ? 'evolve' : 'buff');
      popFeedback(unlockedShiny ? '五品异色觉醒！' : `全个体 +${activeItem.ivBoost}`);
      onToast(
        unlockedShiny
          ? `「${displayName}」突破至五品彩虹皇冠异色形态！`
          : `「${displayName}」六维个体各 +${activeItem.ivBoost}！`,
      );
      return;
    }

    // Nature tonic
    if (activeItem.natureTonic) {
      const nextNat =
        natureMode === 'upgrade' ? getUpgradedNatureName(selected.nature) : targetNature;
      if (!nextNat) {
        audio.playSfx('errorBuzz');
        onToast(
          selected.nature === '平常'
            ? '「平常」性格请先切换「定向Ⅱ阶」选择一个目标性格！'
            : `【${selected.nature}】已达最高Ⅲ阶性格！`,
        );
        return;
      }
      if (selected.nature === nextNat) {
        audio.playSfx('errorBuzz');
        onToast(`「${displayName}」已经是【${nextNat}】性格啦！`);
        return;
      }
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
      return;
    }

    // Quality capsule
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
        useQualityCapsule(t, COSTUMES_BY_ID[next.equippedCostumeId]?.bonus);
        next.items[activeItem.id] -= 1;
        return next;
      });
      audio.playSfx(res.unlockedShiny ? 'evolve' : 'badge');
      popFeedback(res.unlockedShiny ? '五品异色觉醒！' : `晋升 ${res.newCrown} 品！`);
      onToast(res.message);
      return;
    }

    // Restore card
    if (activeItem.restoreBaseForm) {
      handleToggleStage(true);
    }
  };

  return (
    <>
      <FlashModal
        title="精灵背包"
        icon="party"
        zoomFromParty
        width={916}
        height={520}
        headerRight={
          <div
            title={`首发伙伴亲密度 ${leadFriendship}/5`}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 10px',
              borderRadius: 999,
              background: '#1E0A05',
              border: '2px solid #9E5E18',
            }}
          >
            <IntimacyHearts value={leadFriendship} size={16} />
          </div>
        }
        onClose={() => {
          if (levelUpData) {
            setLevelUpData(null);
            return;
          }
          if (showSkillModal) {
            setShowSkillModal(false);
            return;
          }
          if (showStorage) {
            setShowStorage(false);
            return;
          }
          onClose();
        }}
        bodyStyle={{
          padding: '8px 11px 9px',
          display: 'flex',
          gap: 10,
          overflow: 'hidden',
          position: 'relative',
        }}
      >
        {/* Left (212px): 6 party cards with HP numeric + CrownStrip + gender + open warehouse */}
        <div
          style={{
            width: 212,
            flexShrink: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            height: '100%',
          }}
        >
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
            {Array.from({ length: MAX_PARTY_SIZE }).map((_, idx) => {
              const inst = save.party[idx];
              if (!inst) {
                return (
                  <div
                    key={`empty_${idx}`}
                    className="flash-inset"
                    style={{
                      flex: 1,
                      borderStyle: 'dashed',
                      borderColor: '#5F3216',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 12,
                      fontWeight: 700,
                      color: '#9C7E5C',
                    }}
                  >
                    可再带 1 只伙伴
                  </div>
                );
              }
              const active = inst.uid === selected.uid;
              const maxH = calcStats(inst, costumeBonus).hp;
              const ratio = Math.max(0, Math.min(1, inst.hp / Math.max(1, maxH)));
              const pName = spriteName(inst);
              const isFainted = inst.hp <= 0;

              return (
                <button
                  key={inst.uid}
                  type="button"
                  onClick={() => {
                    audio.playSfx('click');
                    setSelectedUid(inst.uid);
                  }}
                  style={{
                    flex: 1,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 7,
                    padding: '3px 7px',
                    borderRadius: 8,
                    textAlign: 'left',
                    background: active
                      ? 'linear-gradient(180deg, #6E3416 0%, #441C0A 100%)'
                      : 'linear-gradient(180deg, #3A170D 0%, #260E07 100%)',
                    border: active ? '2.5px solid #FFE85E' : '1.8px solid #7A4316',
                    boxShadow: active
                      ? 'inset 0 1px 0 rgba(255,246,196,0.5), 0 0 10px rgba(255,216,76,0.35)'
                      : '0 2px 0 #1B0904',
                    transition: 'border-color 70ms ease',
                  }}
                >
                  <div
                    style={{
                      width: 42,
                      height: 42,
                      borderRadius: 7,
                      background: '#1E0B06',
                      border: `1.5px solid ${inst.isShiny ? '#4CE8FF' : '#6E3D14'}`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      opacity: isFainted ? 0.48 : 1,
                    }}
                  >
                    <SpriteArt
                      speciesId={getDisplaySpeciesId(inst)}
                      isShiny={inst.isShiny}
                      maxSize={38}
                      alt={pName}
                    />
                  </div>
                  <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <span
                        style={{
                          fontSize: 13,
                          fontWeight: 900,
                          color: active ? '#FFF9D6' : '#FFF4E2',
                          lineHeight: 1.15,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {pName}
                      </span>
                      <GenderGlyph gender={inst.gender} compact />
                      {idx === 0 && (
                        <span
                          style={{
                            marginLeft: 'auto',
                            padding: '0 5px',
                            borderRadius: 4,
                            background: 'linear-gradient(180deg, #FFF088 0%, #E89612 100%)',
                            border: '1.2px solid #1B0904',
                            color: '#2B0F02',
                            fontSize: 11,
                            fontWeight: 900,
                            lineHeight: 1.25,
                            flexShrink: 0,
                          }}
                        >
                          跟随
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                      <span className="tabular" style={{ fontSize: 12, fontWeight: 800, color: '#FFE4A3' }}>
                        Lv.{inst.level}
                      </span>
                      <CrownStrip
                        quality={inst.crownGrade}
                        isShiny={inst.isShiny}
                        size={10}
                        showEmpty={false}
                      />
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <div
                        style={{
                          flex: 1,
                          height: 6,
                          borderRadius: 99,
                          background: '#140B08',
                          border: '1px solid #0E0503',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          className={`hp-fill ${hpClass(ratio)}`}
                          style={{ width: `${Math.round(ratio * 100)}%`, borderRadius: 99 }}
                        />
                      </div>
                      <span
                        className="tabular"
                        style={{
                          fontSize: 10.5,
                          fontWeight: 900,
                          color: isFainted ? '#FF8072' : '#D8FFC0',
                          flexShrink: 0,
                          lineHeight: 1,
                        }}
                      >
                        {inst.hp}/{maxH}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="flash-btn-blue"
            onClick={() => {
              audio.playSfx('click');
              setShowStorage(true);
            }}
            style={{ width: '100%', height: 35, padding: '0 8px', fontSize: 13, flexShrink: 0 }}
          >
            <UiIcon name="bag" size={17} />
            <span>精灵仓库 ({save.storage.length})</span>
          </button>
        </div>

        {/* Center (268px): Hero stage + CrownStrip + Flame CP + 2014 六星评定 + Action buttons */}
        <div
          className="flash-inset"
          style={{
            width: 268,
            flexShrink: 0,
            padding: '8px 9px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            position: 'relative',
            overflow: 'hidden',
            border: '2.5px solid #9E5E18',
            background:
              'radial-gradient(ellipse at 50% 42%, #6D3816 0%, #3A190C 52%, #1D0A05 100%)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, flexWrap: 'wrap', width: '100%' }}>
            {sp.types.map((t) => (
              <ElementBadge key={t} type={t} compact />
            ))}
            <StarTierBadge metal={sp.starTier.metal} stars={sp.starTier.stars} label={sp.starTier.label} />
            <GenderGlyph gender={selected.gender} />
          </div>

          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginTop: 3 }}>
            <span className="stroke-text" style={{ fontSize: 19, fontWeight: 900, color: '#FFFDF2' }}>
              {displayName}
            </span>
            <span className="tabular" style={{ fontSize: 14, fontWeight: 900, color: '#6FE6FF' }}>
              Lv.{selected.level}
            </span>
          </div>

          {/* Fiery mini 战斗力 XXXX badge */}
          <div
            className="sn-flame-cp-banner"
            style={{
              fontSize: 14,
              padding: '2px 20px',
              marginTop: 2,
              WebkitTextStroke: '2.6px #4E1102',
            }}
          >
            战斗力 {petCp.toLocaleString()}
          </div>

          {isShowingBase && (
            <span
              style={{
                marginTop: 2,
                padding: '1px 8px',
                borderRadius: 99,
                background: '#164A66',
                border: '1.2px solid #6CE0FF',
                color: '#E0F9FF',
                fontSize: 11,
                fontWeight: 800,
              }}
            >
              幼体萌态展示中
            </span>
          )}

          {/* Hero Pedestal + Sprite */}
          <div
            style={{
              flex: 1,
              width: '100%',
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              minHeight: 0,
            }}
          >
            <svg
              width="224"
              height="74"
              viewBox="0 0 238 86"
              aria-hidden="true"
              style={{
                position: 'absolute',
                bottom: 16,
                left: '50%',
                transform: 'translateX(-50%)',
                pointerEvents: 'none',
              }}
            >
              <defs>
                <radialGradient id="partyPedGlow" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#FFE87C" stopOpacity="0.92" />
                  <stop offset="55%" stopColor="#E6931B" stopOpacity="0.45" />
                  <stop offset="100%" stopColor="#E6931B" stopOpacity="0" />
                </radialGradient>
                <linearGradient id="partyPedDisc" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FFF0A8" />
                  <stop offset="55%" stopColor="#D68518" />
                  <stop offset="100%" stopColor="#6D3608" />
                </linearGradient>
              </defs>
              <ellipse cx="119" cy="48" rx="112" ry="30" fill="url(#partyPedGlow)" />
              {allMaxIv && (
                <g transform="translate(119 46) scale(1 0.34)">
                  <g>
                    {RAINBOW_RING_COLORS.map((c, i) => (
                      <circle
                        key={c}
                        cx="0"
                        cy="0"
                        r="102"
                        fill="none"
                        stroke={c}
                        strokeWidth="12"
                        strokeDasharray="106 535"
                        strokeDashoffset={-107 * i}
                      />
                    ))}
                    <animateTransform
                      attributeName="transform"
                      type="rotate"
                      from="0 0 0"
                      to="360 0 0"
                      dur="6s"
                      repeatCount="indefinite"
                    />
                  </g>
                </g>
              )}
              <ellipse cx="119" cy="48" rx="82" ry="18" fill="url(#partyPedDisc)" stroke="#2A1004" strokeWidth="3" />
              <ellipse cx="119" cy="46" rx="68" ry="12" fill="none" stroke="#FFF6C8" strokeWidth="1.6" opacity="0.8" />
              <ellipse cx="119" cy="47" rx="50" ry="9" fill="rgba(20, 6, 2, 0.56)" />
            </svg>

            <div
              key={feedPop?.id ?? 'steady'}
              style={{
                width: 162,
                height: 158,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                position: 'relative',
                zIndex: 2,
                transform: feedPop ? 'translateY(-8px) scale(1.06)' : 'translateY(0) scale(1)',
                transition: 'transform 180ms cubic-bezier(0.34, 1.56, 0.64, 1)',
              }}
            >
              <SpriteArt
                speciesId={displaySpeciesId}
                isShiny={selected.isShiny}
                maxSize={158}
                alt={displayName}
                className="sprite-idle"
              />
            </div>

            {feedPop && (
              <div
                style={{
                  position: 'absolute',
                  top: 6,
                  left: '50%',
                  transform: 'translateX(-50%)',
                  zIndex: 5,
                  padding: '3px 12px',
                  borderRadius: 99,
                  background: 'linear-gradient(180deg, #FFF282 0%, #F49716 100%)',
                  border: '2px solid #1B0904',
                  color: '#2B0F02',
                  fontSize: 13,
                  fontWeight: 900,
                  whiteSpace: 'nowrap',
                  animation: 'heartPop 1.05s ease-out forwards',
                }}
              >
                {feedPop.text}
              </div>
            )}

            <div style={{ position: 'relative', zIndex: 3, marginTop: -2 }}>
              <CrownStrip quality={selected.crownGrade} isShiny={selected.isShiny} size={19} />
            </div>
          </div>

          {/* 2014 六星评定 compact hoverable row */}
          <div
            style={{
              width: '100%',
              padding: '4px 6px',
              borderRadius: 6,
              background: 'rgba(20, 7, 3, 0.72)',
              border: '1.4px solid #7E4816',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 2,
              marginBottom: 4,
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: 2 }}>
              {sixStars.map((st) => (
                <button
                  key={st.key}
                  type="button"
                  title={st.detail}
                  onMouseEnter={() => setHoveredStarKey(st.key)}
                  onMouseLeave={() => setHoveredStarKey(null)}
                  onFocus={() => setHoveredStarKey(st.key)}
                  onBlur={() => setHoveredStarKey(null)}
                  style={{
                    flex: 1,
                    padding: '1px 0',
                    background: hoveredStarKey === st.key ? 'rgba(255,211,79,0.22)' : 'transparent',
                    borderRadius: 4,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 1,
                    cursor: 'pointer',
                  }}
                >
                  <svg width="13" height="13" viewBox="0 0 20 20" aria-hidden="true">
                    <polygon
                      points="10,1.5 12.7,7.2 19,8 14.4,12.4 15.5,18.5 10,15.5 4.5,18.5 5.6,12.4 1,8 7.3,7.2"
                      fill={st.lit ? '#FFD34F' : '#3A1E14'}
                      stroke={st.lit ? '#5C2C04' : '#6A3D24'}
                      strokeWidth="1.5"
                    />
                  </svg>
                  <span style={{ fontSize: 10, fontWeight: 900, color: st.lit ? '#FFE878' : '#AD8E6C', lineHeight: 1 }}>
                    {st.label}
                  </span>
                </button>
              ))}
            </div>
            <div style={{ fontSize: 11, fontWeight: 800, color: activeStarInfo ? '#FFE999' : '#D9BC94', lineHeight: 1.2 }}>
              {activeStarInfo ? activeStarInfo.detail : `六星评定 ${litStarCount}/6 ★（悬停看明细）`}
            </div>
          </div>

          {showMaxBondMegaHint && (
            <div
              style={{
                width: '100%',
                marginBottom: 4,
                padding: '3px 7px',
                borderRadius: 5,
                background: 'linear-gradient(90deg, #6E3905, #A85E08, #6E3905)',
                border: '1.5px solid #FFE85E',
                color: '#FFF9C4',
                fontSize: 11.5,
                fontWeight: 900,
                textAlign: 'center',
                lineHeight: 1.25,
                flexShrink: 0,
              }}
            >
              ★ 满亲密超进化直达五品异色!
            </div>
          )}

          {bondNote && (
            <div
              style={{
                width: '100%',
                marginBottom: 4,
                padding: '3px 7px',
                borderRadius: 6,
                background: '#FFF2C4',
                border: '1.8px solid #1B0904',
                color: '#3B1504',
                fontSize: 12,
                fontWeight: 800,
                textAlign: 'center',
                flexShrink: 0,
              }}
            >
              {bondNote}
            </div>
          )}

          {/* Action buttons */}
          <div
            style={{
              width: '100%',
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: 5,
              flexShrink: 0,
            }}
          >
            <button
              type="button"
              className={selectedIndex === 0 ? 'flash-btn-secondary' : 'flash-btn-green'}
              onClick={handleSetFollow}
              style={{ padding: '6px 5px', fontSize: 13 }}
            >
              {selectedIndex === 0 ? '正在跟随' : '跟随'}
            </button>
            {isEvolved && (
              <button
                type="button"
                className="flash-btn-blue"
                onClick={() => handleToggleStage(false)}
                style={{ padding: '6px 5px', fontSize: 13 }}
              >
                {isShowingBase ? '恢复形态' : '幼体'}
              </button>
            )}
            {canRegularEvolve && (
              <button
                type="button"
                className="flash-btn-primary"
                onClick={handleEvolve}
                style={{ padding: '6px 5px', fontSize: 13, animation: 'spotlightPulse 1.8s ease-in-out infinite' }}
              >
                立即进化
              </button>
            )}
            {canMegaEvolve && (
              <button
                type="button"
                className="flash-btn-primary"
                onClick={() => {
                  audio.playSfx('buff');
                  onRequestMegaEvo(selected);
                }}
                style={{ padding: '6px 5px', fontSize: 13, animation: 'spotlightPulse 1.6s ease-in-out infinite' }}
              >
                超进化
              </button>
            )}
            <button
              type="button"
              className="flash-btn-secondary"
              onClick={handleDepositSelected}
              title={
                selected.isStarter
                  ? `${displayName} 是你最初的伙伴，舍不得离开你哦！`
                  : '放回精灵仓库'
              }
              style={{ padding: '6px 5px', fontSize: 13 }}
            >
              仓库
            </button>
          </div>
        </div>

        {/* Right (flex: 1): Detail card + Authentic BOTTOM 4 left-slanted `/` tabs (.sn-slant-tab-bottom) */}
        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 5,
            height: '100%',
            overflow: 'hidden',
          }}
        >
          <div
            className="flash-subcard"
            style={{
              flex: 1,
              minHeight: 0,
              padding: '9px 11px',
              display: 'flex',
              flexDirection: 'column',
              overflow: tab === 'items' ? 'hidden' : 'auto',
            }}
          >
            {/* TAB 1: 精灵资料 */}
            {tab === 'info' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7, height: '100%' }}>
                <GoldStatRow label="百科ID" value={`#${String(sp.dexId).padStart(3, '0')}`} />
                <GoldStatRow
                  label="属性"
                  value={
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      {sp.types.map((t) => (
                        <ElementBadge key={t} type={t} compact />
                      ))}
                    </span>
                  }
                />
                <GoldStatRow
                  label="性格"
                  isNature
                  value={
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                      <span style={{ color: '#9BE8FF', fontSize: 15, fontWeight: 900 }}>{nature.name}</span>
                      <span style={{ fontSize: 12, fontWeight: 700, color: '#E3F4FF' }}>
                        {nature.plus && nature.minus
                          ? `${BATTLE_STAT_LABEL[nature.plus]}+${Math.round((nature.plusMult - 1) * 100)}% / ${BATTLE_STAT_LABEL[nature.minus]}-${Math.round((1 - nature.minusMult) * 100)}%`
                          : '六维均衡'}
                      </span>
                    </span>
                  }
                />
                <GoldStatRow
                  label="品阶"
                  value={
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      <CrownStrip quality={selected.crownGrade} isShiny={selected.isShiny} size={15} />
                      <span style={{ fontSize: 13, color: selected.isShiny ? '#8BF2FF' : '#FFE899' }}>
                        {selected.crownGrade}品{selected.isShiny ? ' · 异色' : ''}
                      </span>
                    </span>
                  }
                />
                <GoldStatRow
                  label="亲密"
                  value={
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      <IntimacyHearts value={friendship} size={15} />
                      <span style={{ fontSize: 13, color: '#FFC4D4' }}>{friendship}/5</span>
                    </span>
                  }
                />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <GoldStatRow
                    label="经验"
                    isLevel
                    value={
                      selected.level >= MAX_LEVEL
                        ? '已达满级 Lv.100'
                        : `还差 ${remainExp.toLocaleString()} EXP`
                    }
                  />
                  <div
                    style={{
                      height: 11,
                      borderRadius: 99,
                      background: '#110907',
                      border: '1.8px solid #0B0402',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${expPct}%`,
                        height: '100%',
                        background: 'linear-gradient(180deg, var(--exp-top) 0%, var(--exp-bot) 100%)',
                        borderRadius: 99,
                        transition: 'width 240ms ease-out',
                      }}
                    />
                  </div>
                </div>

                {/* 精灵还原卡 quick button when owned */}
                {(save.items.restore_card ?? 0) > 0 && (
                  <div
                    className="flash-inset"
                    style={{
                      padding: '5px 9px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      borderColor: '#C084FC',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 800, color: '#F3D9FF' }}>
                      <ItemSpriteIcon itemId="restore_card" size={24} />
                      精灵还原卡 ×{save.items.restore_card}
                    </span>
                    <button
                      type="button"
                      className="sn-btn-slant"
                      disabled={!isEvolved}
                      onClick={() => handleToggleStage(true)}
                      style={{ padding: '3px 12px', minHeight: 26, fontSize: 12 }}
                    >
                      {!isEvolved ? '已是幼态' : isShowingBase ? '恢复形态' : '使用换幼态'}
                    </button>
                  </div>
                )}

                {(sp.evolvesTo || sp.megaTo) && (
                  <div
                    style={{
                      padding: '5px 10px',
                      borderRadius: 6,
                      background: '#2E180B',
                      border: '1.6px solid #D98A1A',
                      fontSize: 13,
                      fontWeight: 800,
                      color: '#FFE88A',
                      lineHeight: 1.3,
                    }}
                  >
                    {sp.evolvesTo && sp.evolveLevel
                      ? `成长至 Lv.${sp.evolveLevel} 可进化为【${getSpecies(sp.evolvesTo).name}】`
                      : sp.megaTo
                        ? `成长至 Lv.40 可觉醒超进化【${getSpecies(sp.megaTo).name}】`
                        : ''}
                  </div>
                )}

                <div
                  className="parchment-box"
                  style={{
                    marginTop: 'auto',
                    padding: '8px 11px',
                    fontSize: 13,
                    fontWeight: 700,
                    lineHeight: 1.48,
                    color: '#2B1203',
                  }}
                >
                  {sp.bio}
                </div>
              </div>
            )}

            {/* TAB 2: 精灵能力 — RESTORED glowing blue 6-axis <StatRadarChart> + GoldStatRow + IV/EV bars */}
            {tab === 'stats' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, height: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
                  <span className="tabular" style={{ fontSize: 13, fontWeight: 900, color: '#A5FF7A' }}>
                    体力 {selected.hp}/{stats.hp}
                  </span>
                  <span className="tabular" style={{ fontSize: 12, fontWeight: 800, color: '#C8F574' }}>
                    努力 {totalEv}/{MAX_EV_TOTAL}
                  </span>
                  <span
                    style={{
                      padding: '1px 7px',
                      borderRadius: 99,
                      background: '#240E05',
                      border: '1px solid #C47A1E',
                      color: '#FFE499',
                      fontSize: 11,
                      fontWeight: 800,
                    }}
                  >
                    {EV_STAT_DIVISOR} 努力 = 1 能力 · 1 努力 = 1 战力
                  </span>
                </div>

                {/* Restored 2013 glowing blue 6-axis StatRadarChart */}
                <div
                  style={{
                    height: 158,
                    flexShrink: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden',
                  }}
                >
                  <div style={{ transform: 'scale(0.76)', transformOrigin: 'center center' }}>
                    <StatRadarChart ratios={radarRatios} values={stats} size={214} />
                  </div>
                </div>

                {/* 6 crisp GoldStatRows with compact IV (0-31) & EV (0-255) bars */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1, justifyContent: 'center' }}>
                  {STAT_META.map((row) => {
                    const val = stats[row.key];
                    const iv = selected.ivs[row.key];
                    const ev = selected.evs[row.key];
                    const isPlus = nature.plus === row.key;
                    const isMinus = nature.minus === row.key;

                    return (
                      <GoldStatRow
                        key={row.key}
                        label={`${row.label}${isPlus ? '↑' : isMinus ? '↓' : ''}`}
                        style={{ minHeight: 26, padding: '0 2px 2px 0' }}
                        value={
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 6,
                              width: '100%',
                              justifyContent: 'flex-end',
                            }}
                          >
                            {/* IV compact bar */}
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                              <span className="tabular" style={{ fontSize: 11, fontWeight: 800, color: '#9BE9FF', whiteSpace: 'nowrap' }}>
                                个{iv}
                              </span>
                              <span
                                style={{
                                  width: 34,
                                  height: 6,
                                  borderRadius: 99,
                                  background: '#120805',
                                  overflow: 'hidden',
                                  display: 'inline-block',
                                }}
                              >
                                <span
                                  style={{
                                    display: 'block',
                                    width: `${Math.round((iv / MAX_IV) * 100)}%`,
                                    height: '100%',
                                    background: iv >= 26 ? '#4CE8FF' : '#3B82F6',
                                  }}
                                />
                              </span>
                            </span>
                            {/* EV compact bar */}
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                              <span
                                className="tabular"
                                style={{
                                  fontSize: 11,
                                  fontWeight: 800,
                                  color: '#C8F574',
                                  minWidth: 68,
                                  textAlign: 'right',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                努力 {ev}/{MAX_EV_SINGLE}
                              </span>
                              <span
                                style={{
                                  width: 44,
                                  height: 6,
                                  borderRadius: 99,
                                  background: '#120805',
                                  overflow: 'hidden',
                                  display: 'inline-block',
                                }}
                              >
                                <span
                                  style={{
                                    display: 'block',
                                    width: `${Math.round((ev / MAX_EV_SINGLE) * 100)}%`,
                                    height: '100%',
                                    background: row.color,
                                  }}
                                />
                              </span>
                            </span>
                            <span
                              className="tabular"
                              style={{
                                minWidth: 38,
                                textAlign: 'right',
                                fontSize: 15,
                                fontWeight: 900,
                                color: isPlus ? '#94FF52' : isMinus ? '#C4CFD8' : '#FFFDF4',
                              }}
                            >
                              {val}
                            </span>
                          </span>
                        }
                      />
                    );
                  })}
                </div>

                <button
                  type="button"
                  className="flash-btn-secondary"
                  onClick={() => {
                    audio.playSfx('click');
                    if (onOpenWorkshop) onOpenWorkshop('iv');
                    else onOpenEvWheel();
                  }}
                  style={{ width: '100%', padding: '6px 10px', fontSize: 13, marginTop: 'auto', flexShrink: 0 }}
                >
                  前往小屋强化天赋 / 性格 / 护符
                </button>
              </div>
            )}

            {/* TAB 3: 精灵技能 — 4 diagonal glossy type-colored skill cards, full wrapped descriptions */}
            {tab === 'skills' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7, height: '100%' }}>
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 7, minHeight: 0, overflowY: 'auto' }}>
                  {[0, 1, 2, 3].map((idx) => {
                    const sid = selected.skillIds[idx];
                    if (!sid) {
                      return (
                        <div
                          key={`empty_sk_${idx}`}
                          className="flash-inset"
                          style={{
                            flex: 1,
                            minHeight: 68,
                            borderStyle: 'dashed',
                            borderColor: '#6C3C18',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: 13,
                            fontWeight: 700,
                            color: '#B59874',
                          }}
                        >
                          点击下方「更换技能」装入招式
                        </div>
                      );
                    }
                    const sk = getSkill(sid);
                    const meta = TYPE_META[sk.type];
                    const curPp = selected.skillPps[sid] ?? sk.pp;
                    const accLabel =
                      sk.accuracy === 0 || sk.accuracy >= 999 ? '必中' : `${sk.accuracy}%`;
                    return (
                      <div
                        key={sid}
                        style={{
                          flex: 1,
                          padding: '7px 11px',
                          borderRadius: 9,
                          background: `linear-gradient(122deg, ${meta.cardBg} 0%, ${meta.border} 64%, #261009 100%)`,
                          border: '2px solid #1B0904',
                          boxShadow:
                            'inset 0 1.5px 0 rgba(255,255,255,0.42), 0 2.5px 0 #1B0904',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'center',
                          gap: 3,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <ElementBadge type={sk.type} compact />
                          <span
                            style={{
                              fontSize: 14,
                              fontWeight: 900,
                              color: '#FFFFFF',
                              WebkitTextStroke: '1.8px #1B0904',
                              paintOrder: 'stroke fill',
                              textShadow: '0 1.5px 0 rgba(0,0,0,0.65)',
                            }}
                          >
                            {sk.name}
                          </span>
                          <span
                            style={{
                              padding: '0 6px',
                              borderRadius: 4,
                              background: 'rgba(20,8,4,0.52)',
                              fontSize: 12,
                              fontWeight: 800,
                              color: '#FFF0C2',
                            }}
                          >
                            {sk.category}
                          </span>
                          <span
                            className="tabular"
                            style={{
                              marginLeft: 'auto',
                              fontSize: 12,
                              fontWeight: 900,
                              color: '#FFF8D6',
                              textShadow: '0 1px 0 rgba(0,0,0,0.7)',
                            }}
                          >
                            威{sk.power > 0 ? sk.power : '变化'} · 命{accLabel} · PP {curPp}/{sk.pp}
                          </span>
                        </div>
                        <div
                          style={{
                            fontSize: 13,
                            fontWeight: 700,
                            color: '#FFF8EC',
                            lineHeight: 1.32,
                            whiteSpace: 'normal',
                            wordBreak: 'break-word',
                          }}
                        >
                          {sk.description}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexShrink: 0,
                  }}
                >
                  <span style={{ fontSize: 13, fontWeight: 800, color: '#FFE4A3' }}>
                    已掌握 {unlockedPoolCount} 个招式
                  </span>
                  <button
                    type="button"
                    className="sn-btn-slant"
                    onClick={() => {
                      audio.playSfx('click');
                      setShowSkillModal(true);
                    }}
                    style={{ padding: '5px 20px', fontSize: 13 }}
                  >
                    更换技能
                  </button>
                </div>
              </div>
            )}

            {/* TAB 4: 精灵道具 — EXACT 2013 3 cols × 4 rows = 12 bright warm-cream #F6D484 <CreamItemSlot> grid! */}
            {tab === 'items' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7, height: '100%', overflow: 'hidden' }}>
                {/* Top row: Left = 3×4 CreamItemSlot grid + pagination | Right = Full untruncated item inspector */}
                <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 10, overflow: 'hidden' }}>
                  {/* 3 cols × 4 rows = 12 slots */}
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(3, 57px)',
                        gridTemplateRows: 'repeat(4, 57px)',
                        gap: 5,
                      }}
                    >
                      {Array.from({ length: PET_ITEMS_PAGE_SIZE }).map((_, idx) => {
                        const item = pagedPetItems[idx];
                        if (!item) {
                          return <CreamItemSlot key={`pet_empty_${idx}`} empty size={57} />;
                        }
                        const cnt = save.items[item.id] ?? 0;
                        return (
                          <CreamItemSlot
                            key={item.id}
                            itemId={item.id}
                            size={57}
                            iconSize={44}
                            count={cnt}
                            badge={getSlotMicroBadge(item)}
                            selected={activeItem?.id === item.id}
                            title={`${item.name} ×${cnt} · ${item.shortEffect ?? ''}`}
                            alt={item.name}
                            onClick={() => {
                              audio.playSfx('click');
                              setSelectedItemId(item.id);
                              setItemQty(1);
                            }}
                            style={cnt <= 0 ? { opacity: 0.56, filter: 'saturate(0.45)' } : undefined}
                          />
                        );
                      })}
                    </div>

                    {/* Pagination < 1 / 2 > */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <button
                        type="button"
                        disabled={safeItemPage <= 1}
                        onClick={() => {
                          audio.playSfx('pageFlip');
                          setItemPage((p) => Math.max(1, p - 1));
                        }}
                        aria-label="上一页道具"
                        style={{
                          width: 28,
                          height: 22,
                          borderRadius: 4,
                          background: safeItemPage > 1 ? '#5E2B0D' : '#2A1812',
                          border: '1.5px solid #B56E1A',
                          color: safeItemPage > 1 ? '#FFE878' : '#7C6554',
                          fontSize: 14,
                          fontWeight: 900,
                          lineHeight: 1,
                          cursor: safeItemPage > 1 ? 'pointer' : 'not-allowed',
                        }}
                      >
                        ‹
                      </button>
                      <span className="tabular" style={{ fontSize: 12, fontWeight: 900, color: '#FFE499' }}>
                        {safeItemPage} / {totalItemPages}
                      </span>
                      <button
                        type="button"
                        disabled={safeItemPage >= totalItemPages}
                        onClick={() => {
                          audio.playSfx('pageFlip');
                          setItemPage((p) => Math.min(totalItemPages, p + 1));
                        }}
                        aria-label="下一页道具"
                        style={{
                          width: 28,
                          height: 22,
                          borderRadius: 4,
                          background: safeItemPage < totalItemPages ? '#5E2B0D' : '#2A1812',
                          border: '1.5px solid #B56E1A',
                          color: safeItemPage < totalItemPages ? '#FFE878' : '#7C6554',
                          fontSize: 14,
                          fontWeight: 900,
                          lineHeight: 1,
                          cursor: safeItemPage < totalItemPages ? 'pointer' : 'not-allowed',
                        }}
                      >
                        ›
                      </button>
                    </div>
                  </div>

                  {/* Side Inspector (full untruncated name + shortEffect + full wrapped desc) */}
                  {activeItem && (
                    <div
                      className="flash-inset"
                      style={{
                        flex: 1,
                        minWidth: 0,
                        padding: '9px 10px',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: 6,
                        overflowY: 'auto',
                        borderColor: '#C47A1E',
                      }}
                    >
                      <div
                        style={{
                          width: 64,
                          height: 64,
                          borderRadius: 9,
                          background:
                            'radial-gradient(circle at 50% 45%, #FFF2BC 0%, #EFC56B 60%, #A96B1B 100%)',
                          border: '2px solid #1B0904',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <ItemSpriteIcon itemId={activeItem.id} size={52} alt={activeItem.name} glow />
                      </div>
                      <div
                        style={{
                          fontSize: 15,
                          fontWeight: 900,
                          color: '#FFFDF4',
                          textAlign: 'center',
                          lineHeight: 1.25,
                          whiteSpace: 'normal',
                        }}
                      >
                        {activeItem.name}
                      </div>
                      <span
                        style={{
                          padding: '2px 10px',
                          borderRadius: 99,
                          background: 'linear-gradient(180deg, #FFE878 0%, #E89614 100%)',
                          border: '1.5px solid #1B0904',
                          color: '#2A0E04',
                          fontSize: 13,
                          fontWeight: 900,
                          textAlign: 'center',
                        }}
                      >
                        {activeItem.shortEffect ?? getSlotMicroBadge(activeItem)}
                      </span>
                      <span
                        className="tabular"
                        style={{
                          fontSize: 12,
                          fontWeight: 900,
                          color: activeItemOwned > 0 ? '#FFE878' : '#FF968A',
                        }}
                      >
                        背包持有 ×{activeItemOwned}
                      </span>
                      {activeItem.minMaxLevelNote && (
                        <span
                          style={{
                            padding: '1px 7px',
                            borderRadius: 5,
                            background: '#3F1B0B',
                            border: '1px solid #FF9E2C',
                            color: '#FFD998',
                            fontSize: 11.5,
                            fontWeight: 800,
                            textAlign: 'center',
                          }}
                        >
                          {activeItem.minMaxLevelNote}
                        </span>
                      )}
                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: 600,
                          color: '#F0D9B8',
                          lineHeight: 1.4,
                          textAlign: 'left',
                          width: '100%',
                          whiteSpace: 'normal',
                          wordBreak: 'break-word',
                        }}
                      >
                        {activeItem.description}
                      </div>
                    </div>
                  )}
                </div>

                {/* EV 6-stat selector ONLY when ev_fruit is selected! */}
                {activeItem?.evBoost && (
                  <div
                    className="flash-inset"
                    style={{
                      padding: '4px 7px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                      flexWrap: 'wrap',
                      flexShrink: 0,
                      borderColor: '#84CC16',
                    }}
                  >
                    <span style={{ fontSize: 12, fontWeight: 900, color: '#BEEB63' }}>
                      +{EV_FRUIT_BOOST} 加到：
                    </span>
                    {STAT_META.map((s) => (
                      <button
                        key={s.key}
                        type="button"
                        onClick={() => {
                          audio.playSfx('click');
                          setEvStat(s.key);
                        }}
                        style={{
                          padding: '1px 7px',
                          borderRadius: 4,
                          fontSize: 12,
                          fontWeight: 900,
                          background: evStat === s.key ? '#FFD24C' : '#2C1107',
                          color: evStat === s.key ? '#2A0E04' : '#FFE4A3',
                          border: `1.3px solid ${evStat === s.key ? '#FFF6C8' : '#7A4316'}`,
                        }}
                      >
                        {s.label}({selected.evs[s.key]})
                      </button>
                    ))}
                  </div>
                )}

                {/* Nature tonic selector ONLY when nature_tonic is selected! */}
                {activeItem?.natureTonic && (
                  <div
                    className="flash-inset"
                    style={{
                      padding: '4px 7px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 3,
                      flexShrink: 0,
                      borderColor: '#A855F7',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <button
                        type="button"
                        onClick={() => setNatureMode('preset')}
                        style={{
                          padding: '1px 7px',
                          borderRadius: 4,
                          fontSize: 11.5,
                          fontWeight: 900,
                          background: natureMode === 'preset' ? '#C084FC' : '#2A1008',
                          color: natureMode === 'preset' ? '#1B0904' : '#E9D5FF',
                          border: '1px solid #A855F7',
                        }}
                      >
                        定向Ⅱ阶
                      </button>
                      <button
                        type="button"
                        onClick={() => setNatureMode('upgrade')}
                        style={{
                          padding: '1px 7px',
                          borderRadius: 4,
                          fontSize: 11.5,
                          fontWeight: 900,
                          background: natureMode === 'upgrade' ? '#C084FC' : '#2A1008',
                          color: natureMode === 'upgrade' ? '#1B0904' : '#E9D5FF',
                          border: '1px solid #A855F7',
                        }}
                      >
                        升阶当前({selected.nature})
                      </button>
                    </div>
                    {natureMode === 'preset' && (
                      <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
                        {POPULAR_T2_NATURES.map((n) => (
                          <button
                            key={n.name}
                            type="button"
                            onClick={() => setTargetNature(n.name)}
                            style={{
                              padding: '1px 5px',
                              borderRadius: 4,
                              fontSize: 11,
                              fontWeight: 900,
                              background: targetNature === n.name ? '#D8B4FE' : '#2A1008',
                              color: targetNature === n.name ? '#1B0904' : '#F3E8FF',
                              border: '1px solid #8B5CF6',
                            }}
                          >
                            {n.name}({n.tip})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Pinned clean bottom strip: live HP & EXP bars + guard message + [×1 | ×5] + slanted gold 使用 */}
                <div
                  className="flash-inset"
                  style={{
                    flexShrink: 0,
                    padding: '6px 9px',
                    borderColor: activeItemCheck.ok ? '#F0A324' : '#7A4C38',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                  }}
                >
                  {/* Live HP + EXP dual bars */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <span style={{ fontSize: 11.5, fontWeight: 900, color: '#94FF52', flexShrink: 0 }}>HP</span>
                      <div style={{ flex: 1, height: 7, borderRadius: 99, background: '#120805', overflow: 'hidden' }}>
                        <div
                          className={`hp-fill ${hpClass(hpPct / 100)}`}
                          style={{ width: `${hpPct}%`, transition: 'width 200ms ease-out' }}
                        />
                      </div>
                      <span className="tabular" style={{ fontSize: 11, fontWeight: 900, color: '#D9FFC2', flexShrink: 0 }}>
                        {selected.hp}/{stats.hp}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <span style={{ fontSize: 11.5, fontWeight: 900, color: '#6FE6FF', flexShrink: 0 }}>EXP</span>
                      <div style={{ flex: 1, height: 7, borderRadius: 99, background: '#0C1624', overflow: 'hidden' }}>
                        <div
                          style={{
                            width: `${expPct}%`,
                            height: '100%',
                            background: 'linear-gradient(180deg, #72E4FF 0%, #1A84E8 100%)',
                            transition: 'width 220ms ease-out',
                          }}
                        />
                      </div>
                      <span className="tabular" style={{ fontSize: 11, fontWeight: 900, color: '#9BE9FF', flexShrink: 0 }}>
                        {selected.level >= MAX_LEVEL ? 'MAX' : `${expPct}%`}
                      </span>
                    </div>
                  </div>

                  {/* Guard message OR Action controls */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 7 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      {!activeItemCheck.ok ? (
                        <span style={{ fontSize: 12, fontWeight: 900, color: '#FFACA0', lineHeight: 1.25 }}>
                          {activeItemCheck.reason}
                        </span>
                      ) : (
                        <span style={{ fontSize: 12, fontWeight: 800, color: '#FFE899' }}>
                          {activeItem?.name} · {activeItem?.shortEffect}
                        </span>
                      )}
                    </div>

                    {activeItem && supportsBatchQty(activeItem) && (
                      <div style={{ display: 'inline-flex', gap: 3, flexShrink: 0 }}>
                        {([1, 5] as const).map((q) => (
                          <button
                            key={q}
                            type="button"
                            onClick={() => {
                              audio.playSfx('click');
                              setItemQty(q);
                            }}
                            style={{
                              padding: '2px 8px',
                              borderRadius: 4,
                              fontSize: 12,
                              fontWeight: 900,
                              background: itemQty === q ? '#FFD34F' : '#280F06',
                              color: itemQty === q ? '#2A0E04' : '#FFE4A3',
                              border: `1.4px solid ${itemQty === q ? '#FFF6C8' : '#8A5218'}`,
                            }}
                          >
                            ×{q}
                          </button>
                        ))}
                      </div>
                    )}

                    <button
                      type="button"
                      className="sn-btn-slant"
                      disabled={!activeItemCheck.ok}
                      onClick={handleUseSelectedItem}
                      style={{ padding: '4px 18px', minHeight: 28, fontSize: 13, flexShrink: 0 }}
                    >
                      使用
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Authentic 2013 bottom 4 left-slanted `/` tabs (.sn-slant-tabs-bottom / .sn-slant-tab-bottom) */}
          <div className="sn-slant-tabs-bottom" style={{ width: '100%', padding: '0 6px', flexShrink: 0 }}>
            {(
              [
                ['info', '精灵资料'],
                ['stats', '精灵能力'],
                ['skills', '精灵技能'],
                ['items', '精灵道具'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`sn-slant-tab-bottom ${tab === id ? 'active' : ''}`}
                onClick={() => {
                  audio.playSfx('click');
                  setTab(id);
                }}
                style={{ flex: 1, padding: '5px 8px' }}
              >
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* In-place EXP Level-Up Growth overlay */}
        {levelUpData && (
          <PartyLevelUpOverlay data={levelUpData} onClose={() => setLevelUpData(null)} />
        )}
      </FlashModal>

      {showStorage && (
        <SpriteStorageModal
          save={save}
          onUpdateSave={onUpdateSave}
          onToast={onToast}
          onClose={() => setShowStorage(false)}
          onReleasePet={onReleasePet}
        />
      )}

      {showSkillModal && (
        <SkillAwakenModal
          sprite={selected}
          onApplySkills={(nextSkillIds, nextSkillPps) => {
            onUpdateSave((prev) => {
              const next = cloneSave(prev);
              const t = next.party.find((p) => p.uid === selected.uid);
              if (!t) return prev;
              t.skillIds = nextSkillIds;
              t.skillPps = nextSkillPps;
              return next;
            });
          }}
          onToast={onToast}
          onClose={() => setShowSkillModal(false)}
        />
      )}
    </>
  );
};

export default PartyModal;
