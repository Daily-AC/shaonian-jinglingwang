/**
 * Clean-Room V2 4.1 Companion Party Handbook (`PartyV2`).
 *
 * Faithful sunny shonen re-creation of 2013 `精灵背包` (Cells 01–06 of
 * `sheet_ref_pet_and_shops.jpg`) governed strictly by `docs/v2-art-bible.md`:
 * - Left column: 6-slot sunlit active party roster (drag reorder + one-click lead swap + Storage CTA)
 * - Center stage: OpticalSprite on painted elemental pedestal + top friendship & 6-star rating rule
 *   drawer + upper-left `最高形态 / 跟随 / 仓库` vertical shortcut buttons + CP & EXP bar + Evolve CTA
 * - Right folio: 4 painted bookmark tabs — `精灵资料`, `精灵能力` (6-axis SVG radar + EV bars),
 *   `精灵技能` (4 exact 2.805:1 elemental skill plates -> `SkillAwakenV2`), and `精灵道具`
 *   (classic 2013 3×4 = 12 sunlit cream slots with real `applyPetItemToV2Save` execution!)
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ItemDef, StatKey, Stats } from '../../data/types.ts';
import { getSkill } from '../../data/skills.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import { ALL_ITEMS, getNature, ITEMS } from '../../data/world.ts';
import { audio } from '../../engine/audio.ts';
import {
  calcPetCp,
  calcStats,
  canUseItemOnPet,
  expForLevel,
  getDisplaySpeciesId,
  getTotalEvs,
  isSpriteShiny,
  MAX_EV_SINGLE,
  MAX_EV_TOTAL,
  MAX_LEVEL,
  MAX_PARTY_SIZE,
  toggleDisplayStage,
} from '../../engine/core.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import {
  ActionPlateButton,
  ElementOrbBadge,
  getSunnyTile9SliceStyle,
  OpticalSprite,
  SculptedRibbon,
} from '../postbattle/OpticalSprite.tsx';
import {
  applyPetItemToV2Save,
  cloneV2Save,
  computeMaxUsableQty,
  computeV2SixStarChecklist,
  evolvePetInV2Save,
  formatV2CaughtDate,
  getNextUpgradedNature,
  getV2CostumeBonus,
  getV2FriendshipLabel,
  getV2MoveTypeMatchups,
  getV2PetName,
  resolveV2PedestalPath,
  resolveV2SkillPlateFamily,
  V2_PRESET_NATURES,
  V2_STAT_META,
  type V2SaveState,
} from '../runtime/v2SaveKernel.ts';
import { SkillAwakenV2 } from './SkillAwakenV2.tsx';
import { SpriteStorageV2 } from './SpriteStorageV2.tsx';
import './PartyV2.css';

export type PartyV2Tab = 'info' | 'stats' | 'skills' | 'items';

export interface PartyV2Props {
  save: V2SaveState;
  initialTab?: PartyV2Tab;
  initialView?: 'party' | 'storage' | 'skill_awaken';
  onUpdateSave: (updater: (prev: V2SaveState) => V2SaveState) => void;
  onOpenEvAllocator?: () => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

type ItemSubFilter = 'all' | 'exp' | 'train' | 'heal';

const PARTY_TABS: ReadonlyArray<{ key: PartyV2Tab; label: string }> = [
  { key: 'info', label: '精灵资料' },
  { key: 'stats', label: '精灵能力' },
  { key: 'skills', label: '精灵技能' },
  { key: 'items', label: '精灵道具' },
];

const ITEM_FILTERS: ReadonlyArray<{ key: ItemSubFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'exp', label: '经验' },
  { key: 'train', label: '养成' },
  { key: 'heal', label: '回复' },
];

const BATTLE_STAT_LABEL: Record<string, string> = {
  atk: '攻击',
  def: '防御',
  spatk: '特攻',
  spdef: '特防',
  spd: '速度',
};

function isUsablePartyItem(item: ItemDef): boolean {
  return Boolean(
    item.expAmount ||
      item.levelUpOne ||
      item.healHp ||
      item.healRatio ||
      item.restorePp ||
      item.evBoost ||
      item.resetEvToPool ||
      item.ivBoost ||
      item.qualityUpgrade ||
      item.natureTonic ||
      item.id === 'restore_card',
  );
}

function matchesItemSubFilter(item: ItemDef, sub: ItemSubFilter): boolean {
  if (sub === 'all') return true;
  if (sub === 'exp') return Boolean(item.expAmount || item.levelUpOne);
  if (sub === 'heal') return Boolean(item.healHp || item.healRatio || item.restorePp);
  return Boolean(
    item.evBoost ||
      item.resetEvToPool ||
      item.ivBoost ||
      item.qualityUpgrade ||
      item.natureTonic ||
      item.id === 'restore_card',
  );
}

function getHpTier(hp: number, maxHp: number): 'high' | 'mid' | 'low' {
  const ratio = maxHp > 0 ? hp / maxHp : 0;
  if (ratio > 0.5) return 'high';
  if (ratio > 0.25) return 'mid';
  return 'low';
}

/** Sunlit 6-Axis Radar Chart (honoring 2013 `02 | 精灵背包-精灵能力六维图` in bright daylight). */
const SunnyStatRadarChart: React.FC<{ stats: Stats; ratios: Stats }> = ({ stats, ratios }) => {
  const cx = 138;
  const cy = 104;
  const radius = 66;
  const axes: ReadonlyArray<{ key: StatKey; label: string; angle: number }> = [
    { key: 'hp', label: '体力', angle: -Math.PI / 2 },
    { key: 'spatk', label: '特攻', angle: -Math.PI / 6 },
    { key: 'spdef', label: '特防', angle: Math.PI / 6 },
    { key: 'spd', label: '速度', angle: Math.PI / 2 },
    { key: 'def', label: '防御', angle: (5 * Math.PI) / 6 },
    { key: 'atk', label: '攻击', angle: (-5 * Math.PI) / 6 },
  ];

  const pt = (angle: number, frac: number): [number, number] => [
    cx + Math.cos(angle) * radius * frac,
    cy + Math.sin(angle) * radius * frac,
  ];

  const ringPolys = [1, 0.68, 0.36].map((r) =>
    axes.map((a) => pt(a.angle, r).map((v) => v.toFixed(1)).join(',')).join(' '),
  );

  const dataPoly = axes
    .map((a) => {
      const ratio = Math.max(0.24, Math.min(1, ratios[a.key] ?? 0.55));
      return pt(a.angle, ratio).map((v) => v.toFixed(1)).join(',');
    })
    .join(' ');

  return (
    <svg
      viewBox="0 0 276 212"
      className="v2-pt-radar-svg"
      role="img"
      aria-label="精灵六维能力雷达图"
    >
      <defs>
        <linearGradient id="v2PtRadarFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.62" />
          <stop offset="100%" stopColor="#2563EB" stopOpacity="0.42" />
        </linearGradient>
      </defs>

      {ringPolys.map((pts, i) => (
        <polygon
          key={i}
          points={pts}
          fill={i === 0 ? 'rgba(255, 245, 214, 0.72)' : 'none'}
          stroke={i === 0 ? '#D49A3A' : 'rgba(196, 146, 62, 0.45)'}
          strokeWidth={i === 0 ? 1.8 : 1}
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
            stroke="rgba(196, 146, 62, 0.45)"
            strokeWidth="1"
          />
        );
      })}

      <polygon
        points={dataPoly}
        fill="url(#v2PtRadarFill)"
        stroke="#0284C7"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />

      {axes.map((a) => {
        const ratio = Math.max(0.24, Math.min(1, ratios[a.key] ?? 0.55));
        const [dx, dy] = pt(a.angle, ratio);
        const [lx, ly] = pt(a.angle, 1.36);
        return (
          <g key={a.key}>
            <circle cx={dx} cy={dy} r="3.6" fill="#FFB800" stroke="#3E1F0D" strokeWidth="1.4" />
            <text
              x={lx}
              y={ly - 4}
              textAnchor="middle"
              className="v2-pt-radar-lbl"
            >
              {a.label}
            </text>
            <text
              x={lx}
              y={ly + 11}
              textAnchor="middle"
              className="v2-pt-radar-val"
            >
              {stats[a.key]}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

export const PartyV2: React.FC<PartyV2Props> = ({
  save,
  initialTab = 'info',
  initialView = 'party',
  onUpdateSave,
  onOpenEvAllocator,
  onToast,
  onClose,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [selectedUid, setSelectedUid] = useState<string>(
    () => save.followUid ?? save.party[0]?.uid ?? '',
  );
  const [tab, setTab] = useState<PartyV2Tab>(initialTab);
  const [showStorage, setShowStorage] = useState(initialView === 'storage');
  const [awakenSlot, setAwakenSlot] = useState<number | null>(
    initialView === 'skill_awaken' ? 0 : null,
  );
  const [showSixStar, setShowSixStar] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [selectedSkillSlot, setSelectedSkillSlot] = useState<number>(0);

  // Items tab state
  const [itemFilter, setItemFilter] = useState<ItemSubFilter>('all');
  const [itemPage, setItemPage] = useState(1);
  const [selectedItemId, setSelectedItemId] = useState<string>('donut_small');
  const [itemQty, setItemQty] = useState(1);
  const [evStat, setEvStat] = useState<StatKey>('atk');
  const [targetNature, setTargetNature] = useState<string>('固执Ⅱ');
  const [feedbackPop, setFeedbackPop] = useState<{ seq: number; text: string } | null>(null);

  const selected = useMemo(
    () => save.party.find((p) => p.uid === selectedUid) ?? save.party[0] ?? null,
    [save.party, selectedUid],
  );

  useEffect(() => {
    audio.playSfx('pageFlip');
  }, []);

  useV2FocusTrap(rootRef, !showStorage && awakenSlot === null);
  useV2EscapeHatch(
    'v2-party-esc',
    !showStorage && awakenSlot === null,
    () => {
      if (showSixStar) {
        setShowSixStar(false);
      } else {
        onClose();
      }
    },
    78,
  );

  const popBadge = (text: string) => {
    setFeedbackPop({ seq: Date.now(), text });
    window.setTimeout(() => {
      setFeedbackPop((cur) => (cur && cur.text === text ? null : cur));
    }, 1800);
  };

  const costumeBonus = getV2CostumeBonus(save);

  // Items list (all usable pet items sorted by owned desc)
  const usableItems = useMemo(() => {
    return ALL_ITEMS.filter((it) => isUsablePartyItem(it) && matchesItemSubFilter(it, itemFilter))
      .sort((a, b) => (save.items[b.id] ?? 0) - (save.items[a.id] ?? 0));
  }, [itemFilter, save.items]);

  const itemTotalPages = Math.max(1, Math.ceil(usableItems.length / 12));
  const clampedItemPage = Math.min(itemPage, itemTotalPages);
  const pageItemSlots = useMemo(() => {
    const slice = usableItems.slice((clampedItemPage - 1) * 12, clampedItemPage * 12);
    return Array.from({ length: 12 }, (_, idx) => slice[idx] ?? null);
  }, [usableItems, clampedItemPage]);

  const activeItem: ItemDef | null = useMemo(() => {
    if (selectedItemId && ITEMS[selectedItemId] && usableItems.some((u) => u.id === selectedItemId)) {
      return ITEMS[selectedItemId]!;
    }
    return usableItems[0] ?? null;
  }, [selectedItemId, usableItems]);

  if (!selected) return null;

  const sp = getSpecies(selected.speciesId);
  const dispId = getDisplaySpeciesId(selected);
  const shiny = isSpriteShiny(selected);
  const petName = getV2PetName(selected);
  const stats = calcStats(selected, costumeBonus);
  const cp = calcPetCp(selected, costumeBonus);
  const nature = getNature(selected.nature);
  const expCap = expForLevel(selected.level);
  const expPct =
    selected.level >= MAX_LEVEL
      ? 100
      : Math.min(100, Math.round((selected.exp / Math.max(1, expCap)) * 100));
  const isFollowing = (save.followUid ?? save.party[0]?.uid) === selected.uid;
  const isEvolved = sp.id !== sp.baseStageId;
  const isShowingBase = dispId === sp.baseStageId && isEvolved;
  const canEvolve = Boolean(sp.evolvesTo && selected.level >= (sp.evolveLevel ?? 999));
  const sixStar = computeV2SixStarChecklist(selected);
  const totalEv = getTotalEvs(selected.evs);

  const natureSummary =
    nature.plus && nature.minus
      ? `${BATTLE_STAT_LABEL[nature.plus] ?? nature.plus} +${Math.round((nature.plusMult - 1) * 100)}% · ${BATTLE_STAT_LABEL[nature.minus] ?? nature.minus} -${Math.round((1 - nature.minusMult) * 100)}%`
      : '六维均衡成长';

  const handleSwapPartyOrder = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    if (fromIdx >= save.party.length || toIdx >= save.party.length) return;
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const a = next.party[fromIdx];
      const b = next.party[toIdx];
      if (!a || !b) return prev;
      next.party[fromIdx] = b;
      next.party[toIdx] = a;
      if (fromIdx === 0 || toIdx === 0) {
        next.followUid = next.party[0]?.uid;
      }
      return next;
    });
    audio.playSfx('click');
    onToast(toIdx === 0 || fromIdx === 0 ? '已更新首发与大世界跟随伙伴！' : '已调整随身出战顺序！');
  };

  const handleSetFollow = () => {
    if (selected.hp <= 0) {
      audio.playSfx('errorBuzz');
      onToast(`「${petName}」体力耗尽，请先前往治疗仪恢复后再设为首发！`);
      return;
    }
    if (isFollowing) {
      audio.playSfx('heartPop');
      popBadge('正在随身跟随！');
      return;
    }
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const idx = next.party.findIndex((p) => p.uid === selected.uid);
      if (idx > 0) {
        const [moved] = next.party.splice(idx, 1);
        if (moved) next.party.unshift(moved);
      }
      next.followUid = selected.uid;
      return next;
    });
    audio.playSfx('buff');
    popBadge('已成为首发跟随！');
    onToast(`「${petName}」已设为首发与大世界跟随伙伴！`);
  };

  const handleToggleStage = () => {
    if (!isEvolved) {
      audio.playSfx('errorBuzz');
      onToast(`「${petName}」当前已是初始形态。`);
      return;
    }
    const nextToBase = !isShowingBase;
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const t = next.party.find((p) => p.uid === selected.uid);
      if (!t) return prev;
      toggleDisplayStage(t);
      return next;
    });
    audio.playSfx('buff');
    popBadge(nextToBase ? '幼体萌态！' : '最高形态！');
    onToast(
      nextToBase
        ? `外观已切换为「${getSpecies(sp.baseStageId).name}」幼体萌态（战力不变）！`
        : `已恢复「${sp.name}」最高形态！`,
    );
  };

  const handleEvolve = () => {
    const res = evolvePetInV2Save(save, selected.uid);
    if (!res.ok) {
      audio.playSfx('errorBuzz');
      onToast(res.message);
      return;
    }
    onUpdateSave(() => res.nextSave);
    audio.playSfx('evolve');
    popBadge(`进化为 ${res.nextName ?? ''}！`);
    onToast(res.message);
  };

  const activeItemOwned = activeItem ? (save.items[activeItem.id] ?? 0) : 0;
  const activeItemMaxQty = activeItem
    ? Math.max(1, computeMaxUsableQty(activeItem, selected, activeItemOwned, evStat, costumeBonus))
    : 1;
  const clampedQty = Math.min(itemQty, activeItemMaxQty);
  const activeItemCheck = activeItem
    ? canUseItemOnPet(activeItem.id, selected, 'bag', { targetStat: evStat, costumeBonus })
    : { ok: false, reason: '请选择道具' };
  const resolvedNatureChoice =
    getNextUpgradedNature(selected.nature) ?? targetNature;

  const handleUseSelectedItem = () => {
    if (!activeItem) return;
    const res = applyPetItemToV2Save(save, selected.uid, activeItem.id, {
      qty: clampedQty,
      evStat,
      targetNature: resolvedNatureChoice,
    });
    if (!res.ok) {
      audio.playSfx('errorBuzz');
      onToast(res.message);
      return;
    }
    onUpdateSave(() => res.nextSave);
    audio.playSfx(res.shinyUnlocked ? 'evolve' : res.levelUpGain ? 'levelUp' : 'buff');
    if (res.feedbackBadge) popBadge(res.feedbackBadge);
    onToast(res.message);
    setItemQty(1);
  };

  const safeSelectedSkillSlot = Math.min(selectedSkillSlot, Math.max(0, selected.skillIds.length - 1));
  const inspectedSkill =
    tab === 'skills'
      ? getSkill(selected.skillIds[safeSelectedSkillSlot] ?? selected.skillIds[0] ?? 'chongzhuang')
      : null;
  const inspectedMatchups =
    inspectedSkill && inspectedSkill.category !== '变化'
      ? getV2MoveTypeMatchups(inspectedSkill.type)
      : null;

  return (
    <>
      {!showStorage && awakenSlot === null && (
      <div
        ref={rootRef}
        className="v2-pt-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="精灵背包"
        data-v2-screen="party"
        data-v2-party-tab={tab}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="v2-pt-shell v2-pt-shell--party">
          {/* Breakout Curved Scroll Header (`sunny_arrival_ribbon.png`, exact 3.40:1) */}
          <div className="v2-pt-ribbon-header" aria-hidden="true">
            <img
              src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
              alt=""
              className="v2-pt-ribbon-img"
            />
            <h2 className="v2-pt-ribbon-title">精灵背包</h2>
          </div>

          {/* Breakout Painted Close Button (`btn_close_round.png`, 1:1) */}
          <button
            type="button"
            className="v2-pt-close-btn"
            aria-label="关闭精灵背包"
            data-v2-autofocus="true"
            onClick={() => {
              audio.playSfx('click');
              onClose();
            }}
          >
            <img
              src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
              alt=""
              className="v2-pt-close-img"
            />
          </button>

          {/* Main 3-Column Sunlit 9-Slice Handbook Board */}
          <div className="v2-pt-board v2-pt-board--party" style={getSunnyTile9SliceStyle(24, 18)}>
            {/* Column 1: 6-Slot Sunlit Party Roster */}
            <div className="v2-pt-roster-col">
              <div className="v2-pt-roster-list" role="listbox" aria-label="随身出战队伍">
                {Array.from({ length: MAX_PARTY_SIZE }, (_, idx) => {
                  const pet = save.party[idx];
                  if (!pet) {
                    return (
                      <button
                        key={`empty-party-${idx}`}
                        type="button"
                        className="v2-pt-roster-card v2-pt-roster-card--empty"
                        style={getSunnyTile9SliceStyle(11, 8)}
                        onClick={() => {
                          audio.playSfx('click');
                          setShowStorage(true);
                        }}
                      >
                        <span className="v2-pt-roster-empty-txt">+ 从仓库补充伙伴</span>
                      </button>
                    );
                  }
                  const pDisp = getDisplaySpeciesId(pet);
                  const pShiny = isSpriteShiny(pet);
                  const pStats = calcStats(pet, costumeBonus);
                  const pHpPct = Math.round((pet.hp / Math.max(1, pStats.hp)) * 100);
                  const isSel = pet.uid === selected.uid;
                  const isLead = idx === 0;

                  return (
                    <div
                      key={pet.uid}
                      role="option"
                      aria-selected={isSel}
                      tabIndex={0}
                      draggable
                      data-v2-party-slot={idx}
                      onDragStart={() => setDragIdx(idx)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragIdx !== null) handleSwapPartyOrder(dragIdx, idx);
                        setDragIdx(null);
                      }}
                      className={`v2-pt-roster-card${isSel ? ' v2-pt-roster-card--active' : ''}`}
                      style={getSunnyTile9SliceStyle(11, 8)}
                      onClick={() => {
                        audio.playSfx('click');
                        setSelectedUid(pet.uid);
                        setShowSixStar(false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedUid(pet.uid);
                        }
                      }}
                    >
                      <div className="v2-pt-roster-art">
                        <span
                          className={`v2-pt-roster-glow${isSel ? ' v2-pt-roster-glow--active' : ''}`}
                          aria-hidden="true"
                        />
                        <img
                          src={assetUrl(getSpriteAssetPath(pDisp, pShiny))}
                          alt={getV2PetName(pet)}
                          className="v2-pt-roster-img"
                        />
                      </div>

                      <div className="v2-pt-roster-info">
                        <div className="v2-pt-roster-top">
                          <span className="v2-pt-roster-name">{getV2PetName(pet)}</span>
                          <span className="v2-pt-roster-lv">
                            Lv.{pet.level}
                            <em
                              className={
                                pet.gender === 'F' ? 'v2-pt-gender-f' : 'v2-pt-gender-m'
                              }
                            >
                              {pet.gender === 'F' ? '♀' : '♂'}
                            </em>
                          </span>
                        </div>

                        <div className="v2-pt-hp-track">
                          <div
                            className={`v2-pt-hp-fill v2-pt-hp-fill--${getHpTier(pet.hp, pStats.hp)}`}
                            style={{ width: `${pHpPct}%` }}
                          />
                        </div>

                        <div className="v2-pt-roster-bot">
                          <span className="v2-pt-roster-hp">
                            {pet.hp}/{pStats.hp}
                          </span>
                          {!isLead && (
                            <button
                              type="button"
                              className="v2-pt-lead-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSwapPartyOrder(idx, 0);
                              }}
                            >
                              设为首发
                            </button>
                          )}
                        </div>
                      </div>

                      {isLead && (
                        <span className="v2-pt-lead-ribbon" aria-label="首发伙伴">
                          <img
                            src={assetUrl('./assets/v2/onboarding/sunny_name_ribbon.png')}
                            alt=""
                            className="v2-pt-lead-ribbon-img"
                            aria-hidden="true"
                          />
                          <span className="v2-pt-lead-ribbon-txt">首发</span>
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="v2-pt-roster-footer">
                <ActionPlateButton
                  tone="sapphire"
                  size="sm"
                  label={`精灵仓库 (${save.storage.length})`}
                  dataAttrs={{ 'data-v2-open-storage': 'true' }}
                  onClick={() => {
                    audio.playSfx('click');
                    setShowStorage(true);
                  }}
                />
              </div>
            </div>

            {/* Column 2: Center Sunlit Pedestal Showcase */}
            <div className="v2-pt-stage-col" style={getSunnyTile9SliceStyle(16, 12)}>
              {/* Top Friendship & 6-Star Rating Header */}
              <div className="v2-pt-stage-top">
                <span className="v2-pt-friendship">
                  亲密：{getV2FriendshipLabel(selected.friendship)}
                </span>
                <button
                  type="button"
                  className="v2-pt-stars-btn"
                  aria-label="查看六星评定规则"
                  data-v2-sixstar-toggle="true"
                  onClick={() => {
                    audio.playSfx('click');
                    setShowSixStar((v) => !v);
                  }}
                >
                  {Array.from({ length: 6 }, (_, i) => {
                    const lit = i < sixStar.achieved;
                    const rainbow = shiny && i === 5 && lit;
                    return (
                      <img
                        key={i}
                        src={assetUrl(
                          rainbow
                            ? './assets/v2/battle/hud_star_rainbow.png'
                            : './assets/v2/battle/hud_star_gold.png',
                        )}
                        alt=""
                        className={`v2-pt-star-ic${lit ? '' : ' v2-pt-star-ic--dim'}`}
                      />
                    );
                  })}
                  <span className="v2-pt-star-score">{sixStar.achieved}/6</span>
                </button>
              </div>

              {/* Upper-Left 2 Stage Controls (no duplicate Storage button!) */}
              <div className="v2-pt-shortcuts">
                <button
                  type="button"
                  className={`v2-pt-shortcut-pill v2-pt-chip--sky${isShowingBase ? ' v2-pt-shortcut-pill--on' : ''}`}
                  disabled={!isEvolved}
                  onClick={handleToggleStage}
                >
                  <span className="v2-pt-chip-art" aria-hidden="true">
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-pt-chip-cap" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-pt-chip-mid" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-pt-chip-cap" />
                  </span>
                  <span className="v2-pt-chip-txt">✦ {isShowingBase ? '最高形态' : '幼体萌态'}</span>
                </button>

                <button
                  type="button"
                  className={`v2-pt-shortcut-pill${isFollowing ? ' v2-pt-shortcut-pill--on' : ''}`}
                  onClick={handleSetFollow}
                >
                  <span className="v2-pt-chip-art" aria-hidden="true">
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-pt-chip-cap" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-pt-chip-mid" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-pt-chip-cap" />
                  </span>
                  <span className="v2-pt-chip-txt">★ {isFollowing ? '正在跟随' : '设为跟随'}</span>
                </button>
              </div>

              {/* Heroic Pedestal + OpticalSprite */}
              <div className="v2-pt-hero-stage">
                <div className="v2-pt-hero-halo" aria-hidden="true" />
                <img
                  src={assetUrl(resolveV2PedestalPath(sp.types[0]))}
                  alt=""
                  className="v2-pt-hero-pedestal"
                  aria-hidden="true"
                />
                <OpticalSprite
                  canonicalPath={getSpriteAssetPath(dispId, shiny)}
                  alt={petName}
                  targetHeight={170}
                  maxCanvasHeight={196}
                  className="v2-pt-hero-sprite"
                />
                {feedbackPop && (
                  <div key={feedbackPop.seq} className="v2-pt-feedback-pop">
                    {feedbackPop.text}
                  </div>
                )}
              </div>

              {/* Pet Name, Types, Combat Power & EXP Bar */}
              <div className="v2-pt-stage-footer">
                <div className="v2-pt-hero-title-row">
                  <div className="v2-pt-hero-name-group">
                    <span className="v2-pt-hero-name">{petName}</span>
                    {shiny && <span className="v2-pt-shiny-tag">异色</span>}
                    <div className="v2-pt-hero-types">
                      {sp.types.map((t) => (
                        <ElementOrbBadge key={t} element={t} size={28} />
                      ))}
                    </div>
                  </div>
                  <div className="v2-pt-cp-badge">
                    <span className="v2-pt-cp-lbl">战力</span>
                    <strong className="v2-pt-cp-val">{cp}</strong>
                  </div>
                </div>

                <div className="v2-pt-exp-row">
                  <span className="v2-pt-exp-lbl">
                    Lv.{selected.level}{' '}
                    {selected.level >= MAX_LEVEL
                      ? '已满级'
                      : `经验 ${selected.exp}/${expCap}`}
                  </span>
                  <div className="v2-pt-exp-track">
                    <div className="v2-pt-exp-fill" style={{ width: `${expPct}%` }} />
                  </div>
                </div>

                {canEvolve && (
                  <div className="v2-pt-evolve-wrap">
                    <ActionPlateButton
                      tone="gold"
                      size="sm"
                      label={`立即进化 · ${getSpecies(sp.evolvesTo!).name}`}
                      onClick={handleEvolve}
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Column 3: Right 4-Tab Detail Folio */}
            <div className="v2-pt-detail-col">
              {/* 4 Painted Sunny Pill Tabs */}
              <div className="v2-pt-tabs-bar" role="tablist" aria-label="精灵详情页签">
                {PARTY_TABS.map((t) => {
                  const active = tab === t.key;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-v2-party-tab-btn={t.key}
                      className={`v2-pt-tab-btn${active ? ' v2-pt-tab-btn--active' : ''}`}
                      onClick={() => {
                        audio.playSfx('click');
                        setTab(t.key);
                      }}
                    >
                      <span className="v2-pt-chip-art" aria-hidden="true">
                        <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-pt-chip-cap" />
                        <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-pt-chip-mid" />
                        <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-pt-chip-cap" />
                      </span>
                      <span className="v2-pt-tab-txt">{t.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Tab Content Panel */}
              <div className="v2-pt-detail-body" style={getSunnyTile9SliceStyle(16, 12)}>
                {/* 2014 Six-Star Rating Breakdown Overlay (anchored cleanly inside right folio — exact Cell 01!) */}
                {showSixStar && (
                  <div className="v2-pt-sixstar-pop" style={getSunnyTile9SliceStyle(14, 10)}>
                    <div className="v2-pt-sixstar-head">
                      <strong>六星养成评定（{sixStar.achieved}/6）</strong>
                      <button
                        type="button"
                        className="v2-pt-chip"
                        onClick={() => setShowSixStar(false)}
                      >
                        <span className="v2-pt-chip-art" aria-hidden="true">
                          <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-pt-chip-cap" />
                          <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-pt-chip-mid" />
                          <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-pt-chip-cap" />
                        </span>
                        <span className="v2-pt-chip-txt">关闭</span>
                      </button>
                    </div>
                    <div className="v2-pt-sixstar-list">
                      {sixStar.items.map((row) => (
                        <div
                          key={row.key}
                          className={`v2-pt-sixstar-row${row.met ? ' v2-pt-sixstar-row--met' : ''}`}
                        >
                          <span className="v2-pt-sixstar-left">
                            <img
                              src={assetUrl('./assets/v2/battle/hud_star_gold.png')}
                              alt=""
                              className={`v2-pt-sixstar-ic${row.met ? '' : ' v2-pt-sixstar-ic--off'}`}
                            />
                            <span className="v2-pt-sixstar-lbl">{row.label}</span>
                          </span>
                          <span className="v2-pt-sixstar-det">{row.detail}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {tab === 'info' && (
                  <div className="v2-pt-info-pane">
                    <SculptedRibbon label="编号">
                      <span className="v2-pt-ribbon-val">
                        No.{String(sp.dexId).padStart(3, '0')} · {sp.starTier.label}
                      </span>
                    </SculptedRibbon>

                    <SculptedRibbon label="体型">
                      <span className="v2-pt-ribbon-val">
                        身高 {sp.heightM}m · 体重 {sp.weightKg}kg
                      </span>
                    </SculptedRibbon>

                    <SculptedRibbon label="品阶">
                      <span className="v2-pt-ribbon-val">
                        {selected.crownGrade} 品皇冠 · 天赋和{' '}
                        {Object.values(selected.ivs).reduce((a, b) => a + b, 0)}/186
                      </span>
                    </SculptedRibbon>

                    <SculptedRibbon label="护符">
                      <span className="v2-pt-ribbon-val">
                        已装备 {selected.charms.filter(Boolean).length} / 6 枚 · 推荐性格 {sp.recommendedNature}
                      </span>
                    </SculptedRibbon>

                    {/* 2013 signature sky-blue Nature badge */}
                    <div className="v2-pt-nature-row">
                      <span className="v2-pt-nature-sky">
                        <img
                          src={assetUrl('./assets/v2/story/story_nameplate_sky.png')}
                          alt=""
                          className="v2-pt-nature-sky-bg"
                          aria-hidden="true"
                        />
                        <span className="v2-pt-nature-sky-txt">性格 · {selected.nature}</span>
                      </span>
                      <span className="v2-pt-nature-desc">{natureSummary}</span>
                    </div>

                    <div className="v2-pt-guide-card" style={getSunnyTile9SliceStyle(12, 9)}>
                      <div className="v2-pt-guide-row">
                        <span className="v2-pt-guide-k">进化路线</span>
                        <span className="v2-pt-guide-v">
                          {sp.evolvesTo
                            ? `Lv.${sp.evolveLevel ?? '?'} 进化为【${getSpecies(sp.evolvesTo).name}】`
                            : sp.megaTo
                              ? `可超进化觉醒【${getSpecies(sp.megaTo).name}】`
                              : '已达最终进化形态'}
                        </span>
                      </div>
                      <div className="v2-pt-guide-row">
                        <span className="v2-pt-guide-k">获取途径</span>
                        <span className="v2-pt-guide-v">{sp.obtainTip}</span>
                      </div>
                    </div>

                    <div className="v2-pt-bio-card" style={getSunnyTile9SliceStyle(12, 9)}>
                      <div className="v2-pt-bio-meta">
                        相遇：{selected.caughtMap ?? '源深镇'} · {formatV2CaughtDate(selected.caughtDate)}
                      </div>
                      <p className="v2-pt-bio-text">{sp.bio}</p>
                    </div>
                  </div>
                )}

                {tab === 'stats' && (
                  <div className="v2-pt-stats-pane">
                    <SunnyStatRadarChart stats={stats} ratios={sp.radarRatios} />

                    <div className="v2-pt-ev-section">
                      <div className="v2-pt-ev-head">
                        <span>努力值分布（{totalEv} / {MAX_EV_TOTAL}）</span>
                        {onOpenEvAllocator && (
                          <button
                            type="button"
                            className="v2-pt-chip v2-pt-chip--sky"
                            onClick={() => {
                              audio.playSfx('click');
                              onOpenEvAllocator();
                            }}
                          >
                            <span className="v2-pt-chip-art" aria-hidden="true">
                              <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-pt-chip-cap" />
                              <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-pt-chip-mid" />
                              <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-pt-chip-cap" />
                            </span>
                            <span className="v2-pt-chip-txt">分配努力值</span>
                          </button>
                        )}
                      </div>
                      <div className="v2-pt-ev-grid">
                        {V2_STAT_META.map((sm) => {
                          const evVal = selected.evs[sm.key];
                          const ivVal = selected.ivs[sm.key];
                          const pct = Math.min(100, Math.round((evVal / MAX_EV_SINGLE) * 100));
                          return (
                            <div key={sm.key} className="v2-pt-ev-row">
                              <div className="v2-pt-ev-meta">
                                <span className="v2-pt-ev-lbl">{sm.label}</span>
                                <span className="v2-pt-ev-num">
                                  EV {evVal} · IV {ivVal}
                                </span>
                              </div>
                              <div className="v2-pt-ev-track">
                                <div className="v2-pt-ev-fill" style={{ width: `${pct}%` }} />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {tab === 'skills' && (
                  <div className="v2-pt-skills-pane">
                    <div className="v2-pt-skills-stack">
                      {selected.skillIds.slice(0, 4).map((sid, slotIdx) => {
                        const sk = getSkill(sid);
                        const ppLeft = selected.skillPps[sid] ?? sk.pp;
                        const fam = resolveV2SkillPlateFamily(sk.type);
                        const shortEl = sk.type.length <= 1 ? sk.type : sk.type.slice(0, 1);
                        const isSelectedSkill = slotIdx === safeSelectedSkillSlot;

                        return (
                          <button
                            key={`${sid}-${slotIdx}`}
                            type="button"
                            data-v2-party-skill-slot={slotIdx}
                            className={`v2-pt-skplate v2-pt-skplate--list${isSelectedSkill ? ' v2-pt-skplate--selected' : ' v2-pt-skplate--idle'}${fam === 'gold' ? ' v2-pt-skplate--gold' : ''}`}
                            onMouseEnter={() => setSelectedSkillSlot(slotIdx)}
                            onClick={() => {
                              audio.playSfx('click');
                              if (isSelectedSkill) {
                                setAwakenSlot(slotIdx);
                              } else {
                                setSelectedSkillSlot(slotIdx);
                              }
                            }}
                          >
                            <img
                              src={assetUrl(`./assets/v2/battle/skill_plate_${fam}.png`)}
                              alt=""
                              className="v2-pt-skplate-img"
                              aria-hidden="true"
                            />
                            <span className="v2-pt-skplate-orb">
                              <span className="v2-pt-skplate-el">{shortEl}</span>
                              <span className="v2-pt-skplate-cat">{sk.category}</span>
                            </span>
                            <span className="v2-pt-skplate-info">
                              <span className="v2-pt-skplate-name">{sk.name}</span>
                              <span className="v2-pt-skplate-row">
                                <span className="v2-pt-skplate-k">威力</span>
                                <span className="v2-pt-skplate-v">
                                  {sk.power > 0 ? sk.power : '—'}
                                </span>
                              </span>
                              <span className="v2-pt-skplate-row">
                                <span className="v2-pt-skplate-k">PP</span>
                                <span className="v2-pt-skplate-v">
                                  {ppLeft}/{sk.pp}
                                </span>
                              </span>
                            </span>
                            {isSelectedSkill && (
                              <span className="v2-pt-skplate-selbadge">
                                <img
                                  src={assetUrl('./assets/v2/onboarding/sunny_name_ribbon.png')}
                                  alt=""
                                  className="v2-pt-skplate-eqstamp-bg"
                                  aria-hidden="true"
                                />
                                <span className="v2-pt-skplate-eqstamp-txt">已选</span>
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {inspectedSkill && (
                      <div className="v2-pt-skill-detail v2-pt-skill-detail--rich" style={getSunnyTile9SliceStyle(14, 10)}>
                        <div className="v2-pt-skill-detail-head">
                          <span className="v2-pt-skill-detail-left">
                            <ElementOrbBadge element={inspectedSkill.type} size={26} />
                            <strong>{inspectedSkill.name}</strong>
                          </span>
                          <span className="v2-pt-skill-detail-meta">
                            {inspectedSkill.type}系 · {inspectedSkill.category}
                          </span>
                        </div>
                        <div className="v2-pt-skill-kv-bar">
                          <span>威力 <strong>{inspectedSkill.power > 0 ? inspectedSkill.power : '变化'}</strong></span>
                          <span>
                            命中{' '}
                            <strong>
                              {inspectedSkill.accuracy === 0 || inspectedSkill.accuracy >= 999
                                ? '必中'
                                : `${inspectedSkill.accuracy}%`}
                            </strong>
                          </span>
                          <span>
                            PP{' '}
                            <strong>
                              {selected.skillPps[inspectedSkill.id] ?? inspectedSkill.pp}/{inspectedSkill.pp}
                            </strong>
                          </span>
                        </div>
                        <p className="v2-pt-skill-detail-desc">{inspectedSkill.description}</p>
                        {inspectedMatchups && (
                          <div className="v2-pt-skill-matchups">
                            <span className="v2-pt-matchup-strong">
                              克制：{inspectedMatchups.strongAgainst.length > 0 ? inspectedMatchups.strongAgainst.join(' · ') : '无'}
                            </span>
                            <span className="v2-pt-matchup-weak">
                              微弱：{inspectedMatchups.weakAgainst.length > 0 ? inspectedMatchups.weakAgainst.slice(0, 5).join(' · ') : '无'}
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="v2-pt-skills-footer">
                      <ActionPlateButton
                        tone="gold"
                        size="sm"
                        label="技能替换 / 觉醒"
                        dataAttrs={{ 'data-v2-open-awaken': 'true' }}
                        onClick={() => {
                          audio.playSfx('click');
                          setAwakenSlot(0);
                        }}
                      />
                    </div>
                  </div>
                )}

                {tab === 'items' && (
                  <div className="v2-pt-items-pane">
                    {/* Sub-Filter Pills + Pager */}
                    <div className="v2-pt-items-head">
                      <div className="v2-pt-items-filters">
                        {ITEM_FILTERS.map((f) => (
                          <button
                            key={f.key}
                            type="button"
                            className={`v2-pt-chip${itemFilter === f.key ? ' v2-pt-chip--active' : ''}`}
                            onClick={() => {
                              audio.playSfx('click');
                              setItemFilter(f.key);
                              setItemPage(1);
                            }}
                          >
                            <span className="v2-pt-chip-art" aria-hidden="true">
                              <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-pt-chip-cap" />
                              <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-pt-chip-mid" />
                              <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-pt-chip-cap" />
                            </span>
                            <span className="v2-pt-chip-txt">{f.label}</span>
                          </button>
                        ))}
                      </div>
                      {itemTotalPages > 1 && (
                        <div className="v2-pt-items-pager">
                          {clampedItemPage > 1 && (
                            <button
                              type="button"
                              className="v2-pt-mini-arrow"
                              aria-label="上一页道具"
                              onClick={() => setItemPage((p) => Math.max(1, p - 1))}
                            >
                              ‹
                            </button>
                          )}
                          <span>
                            第 {clampedItemPage}/{itemTotalPages} 页
                          </span>
                          {clampedItemPage < itemTotalPages && (
                            <button
                              type="button"
                              className="v2-pt-mini-arrow"
                              aria-label="下一页道具"
                              onClick={() => setItemPage((p) => Math.min(itemTotalPages, p + 1))}
                            >
                              ›
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Classic 2013 3x4 = 12 Sunlit Cream Item Grid */}
                    <div className="v2-pt-item-grid">
                      {pageItemSlots.map((it, idx) => {
                        if (!it) {
                          return (
                            <div
                              key={`empty-item-${idx}`}
                              className="v2-pt-item-cell v2-pt-item-cell--empty"
                              style={getSunnyTile9SliceStyle(9, 6)}
                            />
                          );
                        }
                        const owned = save.items[it.id] ?? 0;
                        const isSel = activeItem?.id === it.id;
                        return (
                          <button
                            key={it.id}
                            type="button"
                            data-v2-party-item={it.id}
                            className={`v2-pt-item-cell${isSel ? ' v2-pt-item-cell--sel' : ''}${owned <= 0 ? ' v2-pt-item-cell--zero' : ''}`}
                            style={getSunnyTile9SliceStyle(9, 6)}
                            onClick={() => {
                              audio.playSfx('click');
                              setSelectedItemId(it.id);
                              setItemQty(1);
                            }}
                          >
                            <span className="v2-pt-item-qty">×{owned}</span>
                            {it.iconPath && (
                              <img
                                src={assetUrl(it.iconPath)}
                                alt={it.name}
                                className="v2-pt-item-img"
                              />
                            )}
                            <span className="v2-pt-item-nm">{it.name}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Bottom Selected Item Action Strip */}
                    {activeItem && (
                      <div className="v2-pt-item-action" style={getSunnyTile9SliceStyle(12, 8)}>
                        <div className="v2-pt-item-action-info">
                          <div className="v2-pt-item-action-title">
                            <strong>{activeItem.name}</strong>
                            <span>持有 ×{activeItemOwned}</span>
                          </div>
                          <p className="v2-pt-item-action-desc">
                            {activeItem.shortEffect || activeItem.description}
                          </p>
                          {activeItem.evBoost && (
                            <div className="v2-pt-sub-picker">
                              {V2_STAT_META.map((sm) => (
                                <button
                                  key={sm.key}
                                  type="button"
                                  className={`v2-pt-tiny-opt${evStat === sm.key ? ' v2-pt-tiny-opt--on' : ''}`}
                                  onClick={() => setEvStat(sm.key)}
                                >
                                  {sm.short}
                                </button>
                              ))}
                            </div>
                          )}
                          {activeItem.natureTonic && (
                            <div className="v2-pt-sub-picker">
                              <select
                                aria-label="选择目标性格"
                                className="v2-pt-nature-select"
                                value={resolvedNatureChoice}
                                onChange={(e) => setTargetNature(e.target.value)}
                              >
                                {V2_PRESET_NATURES.map((n) => (
                                  <option key={n} value={n}>
                                    {n}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>

                        <div className="v2-pt-item-action-cta">
                          {activeItemMaxQty > 1 && (
                            <div className="v2-pt-qty-stepper">
                              <button
                                type="button"
                                className="v2-pt-qty-btn"
                                onClick={() => setItemQty((q) => Math.max(1, q - 1))}
                              >
                                −
                              </button>
                              <span className="v2-pt-qty-val">{clampedQty}</span>
                              <button
                                type="button"
                                className="v2-pt-qty-btn"
                                onClick={() => setItemQty((q) => Math.min(activeItemMaxQty, q + 1))}
                              >
                                +
                              </button>
                            </div>
                          )}
                          <ActionPlateButton
                            tone="gold"
                            size="sm"
                            label={activeItemOwned > 0 ? '使用道具' : '数量不足'}
                            disabled={activeItemOwned <= 0 || !activeItemCheck.ok}
                            dataAttrs={{ 'data-v2-party-use-item': 'true' }}
                            onClick={handleUseSelectedItem}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
      )}

      {/* Sub-Overlay 1: Sprite Storage Vault (`SpriteStorageV2`) */}
      {showStorage && (
        <SpriteStorageV2
          save={save}
          onUpdateSave={onUpdateSave}
          onToast={onToast}
          onClose={() => setShowStorage(false)}
        />
      )}

      {/* Sub-Overlay 2: Skill Awaken & Replacement Folio (`SkillAwakenV2`) */}
      {awakenSlot !== null && (
        <SkillAwakenV2
          sprite={selected}
          initialSlot={awakenSlot}
          onApplySkills={(nextIds, nextPps) => {
            onUpdateSave((prev) => {
              const next = cloneV2Save(prev);
              const t = next.party.find((p) => p.uid === selected.uid);
              if (!t) return prev;
              t.skillIds = [...nextIds];
              t.skillPps = { ...nextPps };
              for (const sid of nextIds) {
                if (!t.learnedSkillIds.includes(sid)) t.learnedSkillIds.push(sid);
              }
              return next;
            });
          }}
          onToast={onToast}
          onClose={() => setAwakenSlot(null)}
        />
      )}
    </>
  );
};
