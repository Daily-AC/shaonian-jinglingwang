/**
 * Clean-Room V2 4.1 Sprite Storage Vault (`SpriteStorageV2`).
 *
 * Full-featured sunny RPG companion vault:
 * - Top 6-slot active party bar (click to select/swap, starter-lock badge, drag-and-drop)
 * - Search bar (`input_cap_l/mid/cap_r`), Element filter pills, Sort selector,
 *   High-Value Protection toggle (`Lv.100 / 5品 / 异色 / 主宠`), Bulk Release mode
 * - 4×3 sunlit 9-slice storage grid with `Lv.100` gold seal, shiny sparkle, CP & painted pager
 * - Right Selected Inspector with OpticalSprite pedestal + Withdraw / Swap / Deposit / Release CTAs
 * - Painted confirmation dialog for single & bulk release (zero native confirm())
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ElementType, SpriteInstance } from '../../data/types.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import { audio } from '../../engine/audio.ts';
import {
  calcPetCp,
  calcStats,
  canMoveToStorage,
  getDisplaySpeciesId,
  isSpriteShiny,
  MAX_LEVEL,
  MAX_PARTY_SIZE,
} from '../../engine/core.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import {
  ActionPlateButton,
  ElementOrbBadge,
  getSunnyTile9SliceStyle,
  OpticalSprite,
} from '../postbattle/OpticalSprite.tsx';
import {
  cloneV2Save,
  getV2CostumeBonus,
  getV2PetName,
  isV2HighValuePet,
  resolveV2PedestalPath,
  type V2SaveState,
} from '../runtime/v2SaveKernel.ts';
import './PartyV2.css';

export interface SpriteStorageV2Props {
  save: V2SaveState;
  onUpdateSave: (updater: (prev: V2SaveState) => V2SaveState) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

type StorageSortKey = 'lv100_first' | 'level_desc' | 'power_desc' | 'grade_desc' | 'dex_asc';

const SORT_CYCLE: ReadonlyArray<{ key: StorageSortKey; label: string }> = [
  { key: 'lv100_first', label: '满级优先' },
  { key: 'level_desc', label: '等级从高' },
  { key: 'power_desc', label: '战力从高' },
  { key: 'grade_desc', label: '品阶优先' },
  { key: 'dex_asc', label: '图鉴编号' },
];

const QUICK_ELEMENTS: ReadonlyArray<ElementType | 'ALL'> = [
  'ALL',
  '火',
  '水',
  '草',
  '冰',
  '电',
  '斗',
  '龙',
  '鬼',
  '钢',
];

const PAGE_SIZE = 12;

export const SpriteStorageV2: React.FC<SpriteStorageV2Props> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<ElementType | 'ALL'>('ALL');
  const [sortBy, setSortBy] = useState<StorageSortKey>('lv100_first');
  const [protectHighValue, setProtectHighValue] = useState(true);
  const [releaseMode, setReleaseMode] = useState(false);
  const [bulkReleaseUids, setBulkReleaseUids] = useState<string[]>([]);
  const [pendingRelease, setPendingRelease] = useState<SpriteInstance | null>(null);
  const [pendingBulkRelease, setPendingBulkRelease] = useState(false);
  const [page, setPage] = useState(1);

  const [activePartyIdx, setActivePartyIdx] = useState<number>(() => {
    const firstNonStarter = save.party.findIndex((p) => !p.isStarter);
    return firstNonStarter >= 0 ? firstNonStarter : 0;
  });

  const [selectedRef, setSelectedRef] = useState<{ zone: 'party' | 'storage'; uid: string }>(() =>
    save.storage[0]
      ? { zone: 'storage', uid: save.storage[0].uid }
      : { zone: 'party', uid: save.party[0]?.uid ?? '' },
  );

  const [dragItem, setDragItem] = useState<{ zone: 'party' | 'storage'; idx?: number; uid: string } | null>(null);

  useEffect(() => {
    audio.playSfx('pageFlip');
  }, []);

  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch(
    'v2-storage-esc',
    true,
    () => {
      if (pendingRelease) {
        setPendingRelease(null);
      } else if (pendingBulkRelease) {
        setPendingBulkRelease(false);
      } else {
        onClose();
      }
    },
    81,
  );

  const costumeBonus = getV2CostumeBonus(save);
  const safePartyIdx = Math.min(activePartyIdx, Math.max(0, save.party.length - 1));

  const filteredStorage = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = save.storage.filter((inst) => {
      const sp = getSpecies(inst.speciesId);
      if (typeFilter !== 'ALL' && !sp.types.includes(typeFilter)) return false;
      if (q) {
        const nm = getV2PetName(inst).toLowerCase();
        const dex = String(sp.dexId);
        if (!nm.includes(q) && !sp.name.toLowerCase().includes(q) && !dex.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'lv100_first') {
        const aMax = a.level >= MAX_LEVEL ? 1 : 0;
        const bMax = b.level >= MAX_LEVEL ? 1 : 0;
        if (aMax !== bMax) return bMax - aMax;
        if (b.level !== a.level) return b.level - a.level;
        return calcPetCp(b, costumeBonus) - calcPetCp(a, costumeBonus);
      }
      if (sortBy === 'level_desc') {
        if (b.level !== a.level) return b.level - a.level;
        return calcPetCp(b, costumeBonus) - calcPetCp(a, costumeBonus);
      }
      if (sortBy === 'power_desc') {
        return calcPetCp(b, costumeBonus) - calcPetCp(a, costumeBonus);
      }
      if (sortBy === 'grade_desc') {
        if (b.crownGrade !== a.crownGrade) return b.crownGrade - a.crownGrade;
        return b.level - a.level;
      }
      return getSpecies(a.speciesId).dexId - getSpecies(b.speciesId).dexId;
    });
  }, [save.storage, query, typeFilter, sortBy, costumeBonus]);

  const totalPages = Math.max(1, Math.ceil(filteredStorage.length / PAGE_SIZE));
  const clampedPage = Math.min(page, totalPages);
  const pageItems = filteredStorage.slice((clampedPage - 1) * PAGE_SIZE, clampedPage * PAGE_SIZE);

  const selectedPet = useMemo(() => {
    if (selectedRef.zone === 'party') {
      const found = save.party.find((p) => p.uid === selectedRef.uid);
      if (found) return { zone: 'party' as const, inst: found };
    } else {
      const found = save.storage.find((s) => s.uid === selectedRef.uid);
      if (found) return { zone: 'storage' as const, inst: found };
    }
    if (save.storage[0]) return { zone: 'storage' as const, inst: save.storage[0] };
    if (save.party[0]) return { zone: 'party' as const, inst: save.party[0] };
    return null;
  }, [save.party, save.storage, selectedRef]);

  const isReleaseProtected = (inst: SpriteInstance) =>
    Boolean(inst.isStarter || (protectHighValue && isV2HighValuePet(inst)));

  const handleWithdraw = (uid: string) => {
    if (save.party.length >= MAX_PARTY_SIZE) {
      audio.playSfx('errorBuzz');
      onToast(`随身队伍已满 ${MAX_PARTY_SIZE} 只，可直接点击「与队位互换」上阵！`);
      return;
    }
    const target = save.storage.find((s) => s.uid === uid);
    if (!target) return;
    const nm = getV2PetName(target);
    onUpdateSave((prev) => {
      if (prev.party.length >= MAX_PARTY_SIZE) return prev;
      const next = cloneV2Save(prev);
      const idx = next.storage.findIndex((s) => s.uid === uid);
      if (idx === -1) return prev;
      const [pulled] = next.storage.splice(idx, 1);
      if (pulled) next.party.push(pulled);
      return next;
    });
    setSelectedRef({ zone: 'party', uid });
    setActivePartyIdx(save.party.length);
    audio.playSfx('ballOpen');
    onToast(`「${nm}」已取出加入随身队伍！`);
  };

  const handleSwapWithPartySlot = (storageUid: string, targetIdx: number) => {
    const sPet = save.storage.find((s) => s.uid === storageUid);
    const pPet = save.party[targetIdx];
    if (!sPet) return;
    if (!pPet) {
      handleWithdraw(storageUid);
      return;
    }
    if (pPet.isStarter) {
      audio.playSfx('errorBuzz');
      onToast(`「${getV2PetName(pPet)}」是伴生主宠不可放回仓库，请选择其他队位互换！`);
      return;
    }
    const sName = getV2PetName(sPet);
    const pName = getV2PetName(pPet);
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const sIdx = next.storage.findIndex((s) => s.uid === storageUid);
      if (sIdx === -1 || targetIdx < 0 || targetIdx >= next.party.length) return prev;
      const outgoing = next.party[targetIdx];
      const incoming = next.storage[sIdx];
      if (!outgoing || !incoming || outgoing.isStarter) return prev;
      next.party[targetIdx] = incoming;
      next.storage[sIdx] = outgoing;
      if (targetIdx === 0 || next.followUid === outgoing.uid) {
        next.followUid = next.party[0]?.uid;
      }
      return next;
    });
    setSelectedRef({ zone: 'party', uid: storageUid });
    setActivePartyIdx(targetIdx);
    audio.playSfx('ballOpen');
    onToast(`「${sName}」已上阵，与「${pName}」完成互换！`);
  };

  const handleDeposit = (uid: string) => {
    const pPet = save.party.find((p) => p.uid === uid);
    if (!pPet) return;
    const nm = getV2PetName(pPet);
    if (pPet.isStarter) {
      audio.playSfx('errorBuzz');
      onToast(`「${nm}」是开局伴生主宠，不可放入仓库！`);
      return;
    }
    const chk = canMoveToStorage(pPet, save.party);
    if (!chk.ok) {
      audio.playSfx('errorBuzz');
      onToast(chk.reason ?? '随身队伍至少保留 1 只伙伴！');
      return;
    }
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const idx = next.party.findIndex((p) => p.uid === uid);
      if (idx === -1 || next.party.length <= 1 || next.party[idx]?.isStarter) return prev;
      const [moved] = next.party.splice(idx, 1);
      if (moved) next.storage.unshift(moved);
      if (moved && next.followUid === moved.uid) {
        next.followUid = next.party[0]?.uid;
      }
      return next;
    });
    setSelectedRef({ zone: 'storage', uid });
    audio.playSfx('click');
    onToast(`「${nm}」已存入精灵仓库。`);
  };

  const handleConfirmSingleRelease = () => {
    if (!pendingRelease) return;
    if (isReleaseProtected(pendingRelease)) {
      audio.playSfx('errorBuzz');
      onToast('该精灵处于保护状态，无法放生！');
      setPendingRelease(null);
      return;
    }
    const uid = pendingRelease.uid;
    const nm = getV2PetName(pendingRelease);
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      next.storage = next.storage.filter((s) => s.uid !== uid);
      return next;
    });
    setPendingRelease(null);
    audio.playSfx('click');
    onToast(`已温柔放生「${nm}」，愿它在野外自由成长。`);
  };

  const handleConfirmBulkRelease = () => {
    const validUids = bulkReleaseUids.filter((uid) => {
      const pet = save.storage.find((s) => s.uid === uid);
      return Boolean(pet && !isReleaseProtected(pet));
    });
    if (validUids.length === 0) {
      setPendingBulkRelease(false);
      return;
    }
    const dropSet = new Set(validUids);
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      next.storage = next.storage.filter((s) => !dropSet.has(s.uid));
      return next;
    });
    setBulkReleaseUids([]);
    setReleaseMode(false);
    setPendingBulkRelease(false);
    audio.playSfx('click');
    onToast(`已放生 ${validUids.length} 只仓库精灵。`);
  };

  const cycleSort = () => {
    const idx = SORT_CYCLE.findIndex((s) => s.key === sortBy);
    const nextSort = SORT_CYCLE[(idx + 1) % SORT_CYCLE.length]!;
    setSortBy(nextSort.key);
    setPage(1);
    audio.playSfx('click');
  };

  const currentSortLabel = SORT_CYCLE.find((s) => s.key === sortBy)?.label ?? '满级优先';
  const targetSwapPartyPet = save.party[safePartyIdx] ?? null;

  return (
    <div
      ref={rootRef}
      className="v2-pt-backdrop v2-pt-backdrop--sub"
      role="dialog"
      aria-modal="true"
      aria-label="精灵仓库"
      data-v2-screen="storage"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-pt-shell v2-pt-shell--storage">
        {/* Breakout Scroll Header */}
        <div className="v2-pt-ribbon-header" aria-hidden="true">
          <img
            src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
            alt=""
            className="v2-pt-ribbon-img"
          />
          <h2 className="v2-pt-ribbon-title">精灵仓库 · {save.storage.length} 只</h2>
        </div>

        {/* Breakout Painted Close Button */}
        <button
          type="button"
          className="v2-pt-close-btn"
          aria-label="关闭精灵仓库"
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

        <div className="v2-pt-board v2-pt-board--storage" style={getSunnyTile9SliceStyle(24, 18)}>
          {/* Top Active Party Bar (6 Slots) */}
          <div className="v2-pt-st-party-strip">
            <span className="v2-pt-st-strip-tag">随身队伍</span>
            <div className="v2-pt-st-party-row">
              {Array.from({ length: MAX_PARTY_SIZE }, (_, idx) => {
                const pet = save.party[idx];
                const isTargetSlot = idx === safePartyIdx;
                const isSel = selectedPet?.zone === 'party' && pet && selectedPet.inst.uid === pet.uid;
                if (!pet) {
                  return (
                    <button
                      key={`st-p-empty-${idx}`}
                      type="button"
                      className="v2-pt-st-party-card v2-pt-st-party-card--empty"
                      style={getSunnyTile9SliceStyle(10, 7)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragItem?.zone === 'storage') handleWithdraw(dragItem.uid);
                        setDragItem(null);
                      }}
                      onClick={() => setActivePartyIdx(idx)}
                    >
                      <span>空位 {idx + 1}</span>
                    </button>
                  );
                }
                const dispId = getDisplaySpeciesId(pet);
                const shiny = isSpriteShiny(pet);
                return (
                  <button
                    key={pet.uid}
                    type="button"
                    draggable={!pet.isStarter}
                    onDragStart={() => setDragItem({ zone: 'party', idx, uid: pet.uid })}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragItem?.zone === 'storage') {
                        handleSwapWithPartySlot(dragItem.uid, idx);
                      }
                      setDragItem(null);
                    }}
                    className={`v2-pt-st-party-card${isSel ? ' v2-pt-st-party-card--sel' : ''}${isTargetSlot ? ' v2-pt-st-party-card--target' : ''}`}
                    style={getSunnyTile9SliceStyle(10, 7)}
                    onClick={() => {
                      audio.playSfx('click');
                      setActivePartyIdx(idx);
                      setSelectedRef({ zone: 'party', uid: pet.uid });
                    }}
                  >
                    <img
                      src={assetUrl(getSpriteAssetPath(dispId, shiny))}
                      alt={getV2PetName(pet)}
                      className="v2-pt-st-party-img"
                    />
                    <span className="v2-pt-st-party-meta">
                      <span className="v2-pt-st-party-name">{getV2PetName(pet)}</span>
                      <span className="v2-pt-st-party-lv">Lv.{pet.level}</span>
                    </span>
                    {pet.isStarter && <span className="v2-pt-st-lock-tag">首发</span>}
                    {isTargetSlot && !pet.isStarter && (
                      <span className="v2-pt-st-target-tag">互换位</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Airy 2-Row Toolbar: Row 1 Search & Mode Toggles, Row 2 Spaced Element Filter Pills */}
          <div className="v2-pt-st-toolbar">
            <div className="v2-pt-st-toolbar-row">
              <div className="v2-pt-st-search">
                <img
                  src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
                  alt=""
                  className="v2-pt-st-input-cap"
                  aria-hidden="true"
                />
                <img
                  src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
                  alt=""
                  className="v2-pt-st-input-mid"
                  aria-hidden="true"
                />
                <img
                  src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
                  alt=""
                  className="v2-pt-st-input-cap"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPage(1);
                  }}
                  placeholder="搜精灵名 / 编号"
                  aria-label="搜索仓库精灵"
                  className="v2-pt-st-search-input"
                />
              </div>

              <div className="v2-pt-st-tools-right">
                <button type="button" className="v2-pt-chip v2-pt-chip--sky" onClick={cycleSort}>
                  <span className="v2-pt-chip-art" aria-hidden="true">
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-pt-chip-cap" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-pt-chip-mid" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-pt-chip-cap" />
                  </span>
                  <span className="v2-pt-chip-txt">排序：{currentSortLabel}</span>
                </button>

                <button
                  type="button"
                  className={`v2-pt-chip${protectHighValue ? ' v2-pt-chip--active' : ''}`}
                  onClick={() => {
                    audio.playSfx('click');
                    setProtectHighValue((v) => !v);
                  }}
                >
                  <span className="v2-pt-chip-art" aria-hidden="true">
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-pt-chip-cap" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-pt-chip-mid" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-pt-chip-cap" />
                  </span>
                  <span className="v2-pt-chip-txt">{protectHighValue ? '珍稀保护：开' : '珍稀保护：关'}</span>
                </button>

                <button
                  type="button"
                  className={`v2-pt-chip${releaseMode ? ' v2-pt-chip--danger' : ''}`}
                  onClick={() => {
                    audio.playSfx('click');
                    setReleaseMode((v) => {
                      if (v) setBulkReleaseUids([]);
                      return !v;
                    });
                  }}
                >
                  <span className="v2-pt-chip-art" aria-hidden="true">
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-pt-chip-cap" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-pt-chip-mid" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-pt-chip-cap" />
                  </span>
                  <span className="v2-pt-chip-txt">{releaseMode ? '退出放生' : '批量放生'}</span>
                </button>
              </div>
            </div>

            <div className="v2-pt-st-filters" role="group" aria-label="属性筛选">
              {QUICK_ELEMENTS.map((el) => (
                <button
                  key={el}
                  type="button"
                  className={`v2-pt-chip${typeFilter === el ? ' v2-pt-chip--active' : ''}`}
                  onClick={() => {
                    audio.playSfx('click');
                    setTypeFilter(el);
                    setPage(1);
                  }}
                >
                  <span className="v2-pt-chip-art" aria-hidden="true">
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-pt-chip-cap" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-pt-chip-mid" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-pt-chip-cap" />
                  </span>
                  <span className="v2-pt-chip-txt">{el === 'ALL' ? '全部' : el}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Main Split: 4x3 Storage Grid Left + Selected Inspector Right */}
          <div className="v2-pt-st-body">
            <div className="v2-pt-st-grid-pane">
              {pageItems.length === 0 ? (
                <div className="v2-pt-st-empty">没有符合筛选条件的仓库精灵</div>
              ) : (
                <div className="v2-pt-st-grid">
                  {pageItems.map((inst) => {
                    const dispId = getDisplaySpeciesId(inst);
                    const shiny = isSpriteShiny(inst);
                    const isSel =
                      selectedPet?.zone === 'storage' && selectedPet.inst.uid === inst.uid;
                    const isCheckedBulk = bulkReleaseUids.includes(inst.uid);
                    const protectedPet = isReleaseProtected(inst);
                    const cp = calcPetCp(inst, costumeBonus);

                    return (
                      <button
                        key={inst.uid}
                        type="button"
                        draggable={!releaseMode}
                        onDragStart={() => setDragItem({ zone: 'storage', uid: inst.uid })}
                        data-v2-storage-uid={inst.uid}
                        className={`v2-pt-st-cell${isSel ? ' v2-pt-st-cell--sel' : ''}${isCheckedBulk ? ' v2-pt-st-cell--bulk' : ''}`}
                        style={getSunnyTile9SliceStyle(11, 8)}
                        onClick={() => {
                          audio.playSfx('click');
                          if (releaseMode) {
                            if (protectedPet) {
                              audio.playSfx('errorBuzz');
                              onToast(`「${getV2PetName(inst)}」受满级/异色保护，如需放生请先关闭珍稀保护。`);
                              return;
                            }
                            setBulkReleaseUids((prev) =>
                              prev.includes(inst.uid)
                                ? prev.filter((u) => u !== inst.uid)
                                : [...prev, inst.uid],
                            );
                          } else {
                            setSelectedRef({ zone: 'storage', uid: inst.uid });
                          }
                        }}
                      >
                        <div className="v2-pt-st-cell-top">
                          <span
                            className={`v2-pt-st-cell-lv${inst.level >= MAX_LEVEL ? ' v2-pt-st-cell-lv--max' : ''}`}
                          >
                            Lv.{inst.level}
                          </span>
                          <span className="v2-pt-st-cell-cp">战 {cp}</span>
                        </div>
                        <div className="v2-pt-st-cell-art">
                          <span
                            className={`v2-pt-st-cell-glow${shiny ? ' v2-pt-st-cell-glow--shiny' : ''}`}
                            aria-hidden="true"
                          />
                          <img
                            src={assetUrl(getSpriteAssetPath(dispId, shiny))}
                            alt={getV2PetName(inst)}
                            className="v2-pt-st-cell-img"
                          />
                        </div>
                        <span className="v2-pt-st-cell-name">{getV2PetName(inst)}</span>
                        {shiny && (
                          <img
                            src={assetUrl('./assets/v2/battle/hud_star_rainbow.png')}
                            alt="异色"
                            className="v2-pt-st-shiny-star"
                          />
                        )}
                        {releaseMode && isCheckedBulk && (
                          <span className="v2-pt-st-bulk-mark">已选</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Bottom Pagination / Bulk Confirm Bar (hide dead pager buttons when <= 1 page!) */}
              {(releaseMode || totalPages > 1) && (
                <div className="v2-pt-st-pager">
                  {releaseMode ? (
                    <div className="v2-pt-st-bulk-bar">
                      <span>已选待放生：{bulkReleaseUids.length} 只</span>
                      <ActionPlateButton
                        tone="crimson"
                        size="sm"
                        label="确认批量放生"
                        disabled={bulkReleaseUids.length === 0}
                        onClick={() => setPendingBulkRelease(true)}
                      />
                    </div>
                  ) : (
                    <>
                      {clampedPage > 1 && (
                        <button
                          type="button"
                          className="v2-pt-page-btn"
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                        >
                          ‹ 上一页
                        </button>
                      )}
                      <span className="v2-pt-page-num">
                        第 {clampedPage} / {totalPages} 页
                      </span>
                      {clampedPage < totalPages && (
                        <button
                          type="button"
                          className="v2-pt-page-btn"
                          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        >
                          下一页 ›
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Right Selected Pet Inspector */}
            <div className="v2-pt-st-inspector" style={getSunnyTile9SliceStyle(16, 12)}>
              {selectedPet ? (() => {
                const inst = selectedPet.inst;
                const sp = getSpecies(inst.speciesId);
                const dispId = getDisplaySpeciesId(inst);
                const shiny = isSpriteShiny(inst);
                const stats = calcStats(inst, costumeBonus);
                const cp = calcPetCp(inst, costumeBonus);
                const protectedPet = isReleaseProtected(inst);

                return (
                  <div className="v2-pt-st-insp-inner">
                    <div className="v2-pt-st-insp-head">
                      <div>
                        <div className="v2-pt-st-insp-name">
                          {getV2PetName(inst)}
                          {shiny && <span className="v2-pt-shiny-tag">异色</span>}
                          <span className="v2-pt-st-insp-zone">
                            {selectedPet.zone === 'party' ? '随身中' : '仓库中'}
                          </span>
                        </div>
                        <div className="v2-pt-st-insp-sub">
                          Lv.{inst.level} · {inst.gender === 'F' ? '♀' : '♂'} · 性格 {inst.nature}
                        </div>
                      </div>
                      <div className="v2-pt-st-insp-orbs">
                        {sp.types.map((t) => (
                          <ElementOrbBadge key={t} element={t} size={28} />
                        ))}
                      </div>
                    </div>

                    <div className="v2-pt-st-insp-stage">
                      <div className="v2-pt-st-insp-halo" aria-hidden="true" />
                      <img
                        src={assetUrl(resolveV2PedestalPath(sp.types[0]))}
                        alt=""
                        className="v2-pt-st-insp-pedestal"
                        aria-hidden="true"
                      />
                      <OpticalSprite
                        canonicalPath={getSpriteAssetPath(dispId, shiny)}
                        alt={getV2PetName(inst)}
                        targetHeight={144}
                        maxCanvasHeight={164}
                      />
                    </div>

                    <div className="v2-pt-st-insp-stats">
                      <span>战力 <strong>{cp}</strong></span>
                      <span>品阶 <strong>{inst.crownGrade}品</strong></span>
                      <span>体力 <strong>{stats.hp}</strong></span>
                      <span>攻击 <strong>{stats.atk}</strong></span>
                      <span>特攻 <strong>{stats.spatk}</strong></span>
                      <span>速度 <strong>{stats.spd}</strong></span>
                    </div>

                    <div className="v2-pt-st-insp-actions">
                      {selectedPet.zone === 'storage' ? (
                        <>
                          {save.party.length < MAX_PARTY_SIZE ? (
                            <ActionPlateButton
                              tone="gold"
                              size="sm"
                              label="取出加入队伍"
                              dataAttrs={{ 'data-v2-storage-withdraw': 'true' }}
                              onClick={() => handleWithdraw(inst.uid)}
                            />
                          ) : (
                            <ActionPlateButton
                              tone="gold"
                              size="sm"
                              label={`与 ${safePartyIdx + 1} 号位互换`}
                              disabled={Boolean(targetSwapPartyPet?.isStarter)}
                              dataAttrs={{ 'data-v2-storage-swap': 'true' }}
                              onClick={() => handleSwapWithPartySlot(inst.uid, safePartyIdx)}
                            />
                          )}
                          {protectedPet ? (
                            <button
                              type="button"
                              className="v2-pt-st-protect-note"
                              onClick={() => {
                                audio.playSfx('click');
                                setProtectHighValue(false);
                                onToast('已临时关闭珍稀保护，放生前仍需二次确认。');
                              }}
                            >
                              ★ 珍稀保护中（点此解锁）
                            </button>
                          ) : (
                            <ActionPlateButton
                              tone="crimson"
                              size="sm"
                              label="放生精灵"
                              onClick={() => setPendingRelease(inst)}
                            />
                          )}
                        </>
                      ) : (
                        <ActionPlateButton
                          tone="sapphire"
                          size="sm"
                          label={inst.isStarter ? '伴生主宠不可存入' : '存入精灵仓库'}
                          disabled={Boolean(inst.isStarter) || save.party.length <= 1}
                          dataAttrs={{ 'data-v2-storage-deposit': 'true' }}
                          onClick={() => handleDeposit(inst.uid)}
                        />
                      )}
                    </div>
                  </div>
                );
              })() : (
                <div className="v2-pt-st-empty">请选择一只精灵查看详情</div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Painted Release Confirmation Dialog */}
      {(pendingRelease || pendingBulkRelease) && (
        <div className="v2-pt-confirm-backdrop" role="alertdialog" aria-modal="true" aria-label="确认放生精灵">
          <div className="v2-pt-confirm-shell">
            <div className="v2-pt-confirm-ribbon" aria-hidden="true">
              <img
                src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
                alt=""
                className="v2-pt-confirm-ribbon-img"
              />
              <h3 className="v2-pt-confirm-title">确认放生精灵？</h3>
            </div>
            <div className="v2-pt-confirm-card" style={getSunnyTile9SliceStyle(18, 16)}>
              <p className="v2-pt-confirm-body">
                {pendingRelease
                  ? `放生后「${getV2PetName(pendingRelease)}」（Lv.${pendingRelease.level}）将回归野外且不可撤销，确定放生吗？`
                  : `确定要将选中的 ${bulkReleaseUids.length} 只仓库精灵放生回归野外吗？此操作不可撤销。`}
              </p>
              <div className="v2-pt-confirm-actions">
                <ActionPlateButton
                  tone="sapphire"
                  size="sm"
                  label="再留一会"
                  onClick={() => {
                    setPendingRelease(null);
                    setPendingBulkRelease(false);
                  }}
                />
                <ActionPlateButton
                  tone="crimson"
                  size="sm"
                  label="确认放生"
                  onClick={() =>
                    pendingRelease ? handleConfirmSingleRelease() : handleConfirmBulkRelease()
                  }
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
