/**
 * Clean-Room V2 4.1 Sprite Storage Vault (`SpriteStorageV2`).
 *
 * Full-featured sunny RPG companion vault:
 * - Top 6-slot active party bar (click to select/swap, starter-lock badge, drag-and-drop)
 * - Search bar, 3 direct painted Sort pills (`按等级 / 按品阶 / 异色优先`), Bulk Release toggle,
 *   and spaced Element filter pills
 * - 4×3 sunlit 9-slice storage grid with `Lv.100` gold seal, shiny tint + star, protection shield & pager
 * - Right Selected Inspector with OpticalSprite (passing `speciesId` + `isShiny`) +
 *   Withdraw / Swap / Deposit / Release CTAs with hard protection for Lv.100, 5★ shiny & starters
 * - Painted confirmation dialog for single & bulk release (zero native confirm())
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ElementType, SpriteInstance } from '../../data/types.ts';
import { getSpecies, getSpriteAssetPath, getSpriteShinyFilter } from '../../data/sprites.ts';
import { ALL_TYPES, TYPE_META } from '../../data/typeChart.ts';
import { audio } from '../../engine/audio.ts';
import {
  calcPetCp,
  calcStats,
  canStoreInStorage,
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
  evaluateReleaseProtection,
  getV2CostumeBonus,
  getV2PetName,
  resolveV2PedestalPath,
  type V2SaveState,
} from '../runtime/v2SaveKernel.ts';
import { formatRoute19StorageGuide } from '../../engine/route19Awakening.ts';
import './PartyV2.css';

export interface SpriteStorageV2Props {
  save: V2SaveState;
  onUpdateSave: (updater: (prev: V2SaveState) => V2SaveState) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

type StorageSortKey = 'level_desc' | 'grade_desc' | 'shiny_first';

const SORT_PILLS: ReadonlyArray<{ key: StorageSortKey; label: string }> = [
  { key: 'level_desc', label: '按等级' },
  { key: 'grade_desc', label: '按品阶' },
  { key: 'shiny_first', label: '异色优先' },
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
];

const PAGE_SIZE = 12;

// 默认防误放保护：Lv.100 满级精灵受保护 / 五品异色受保护（仅详情区高危确认后可解锁）；伴生主宠永久不可放生
function getReleaseProtectionReason(inst: SpriteInstance): string | null {
  return evaluateReleaseProtection(inst).reason;
}

export const SpriteStorageV2: React.FC<SpriteStorageV2Props> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<ElementType | 'ALL'>('ALL');
  const [typePickerOpen, setTypePickerOpen] = useState(false);
  const [sortBy, setSortBy] = useState<StorageSortKey>('level_desc');
  const [releaseMode, setReleaseMode] = useState(false);
  const [bulkReleaseUids, setBulkReleaseUids] = useState<string[]>([]);
  const [pendingRelease, setPendingRelease] = useState<{
    inst: SpriteInstance;
    unlocked: boolean;
  } | null>(null);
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

  const [dragItem, setDragItem] = useState<{
    zone: 'party' | 'storage';
    idx?: number;
    uid: string;
  } | null>(null);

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
      } else if (typePickerOpen) {
        setTypePickerOpen(false);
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
      if (sortBy === 'shiny_first') {
        const aShiny = isSpriteShiny(a) ? 1 : 0;
        const bShiny = isSpriteShiny(b) ? 1 : 0;
        if (aShiny !== bShiny) return bShiny - aShiny;
        if (b.crownGrade !== a.crownGrade) return b.crownGrade - a.crownGrade;
        if (b.level !== a.level) return b.level - a.level;
        return calcPetCp(b, costumeBonus) - calcPetCp(a, costumeBonus);
      }
      if (sortBy === 'grade_desc') {
        if (b.crownGrade !== a.crownGrade) return b.crownGrade - a.crownGrade;
        const aShiny = isSpriteShiny(a) ? 1 : 0;
        const bShiny = isSpriteShiny(b) ? 1 : 0;
        if (aShiny !== bShiny) return bShiny - aShiny;
        if (b.level !== a.level) return b.level - a.level;
        return calcPetCp(b, costumeBonus) - calcPetCp(a, costumeBonus);
      }
      // level_desc
      if (b.level !== a.level) return b.level - a.level;
      if (b.crownGrade !== a.crownGrade) return b.crownGrade - a.crownGrade;
      return calcPetCp(b, costumeBonus) - calcPetCp(a, costumeBonus);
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
      next.party.push(...next.storage.splice(idx, 1));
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
    const sName = getV2PetName(sPet);
    const pName = getV2PetName(pPet);
    onUpdateSave((prev) => {
      // A drag may finish after the roster is refreshed. Never exchange a
      // different companion or normalize away a protection flag before checking.
      const current = prev.party[targetIdx];
      const sIdx = prev.storage.findIndex((s) => s.uid === storageUid);
      if (!current || current.uid !== pPet.uid || sIdx === -1) return prev;
      const next = cloneV2Save(prev);
      const outgoing = next.party[targetIdx];
      next.party[targetIdx] = next.storage[sIdx];
      next.storage[sIdx] = outgoing;
      if (targetIdx === 0 || next.followUid === outgoing.uid) {
        next.followUid = next.party[0].uid;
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
    const chk = canStoreInStorage(pPet, save.party);
    if (!chk.ok) {
      audio.playSfx('errorBuzz');
      onToast(chk.reason);
      return;
    }
    onUpdateSave((prev) => {
      const idx = prev.party.findIndex(p => p.uid === uid);
      if (idx === -1 || prev.party.length <= 1) return prev;
      const next = cloneV2Save(prev);
      next.storage.unshift(...next.party.splice(idx, 1));
      if (next.followUid === uid) {
        next.followUid = next.party[0].uid;
      }
      return next;
    });
    setSelectedRef({ zone: 'storage', uid });
    audio.playSfx('click');
    onToast(`「${nm}」已存入精灵仓库。`);
  };

  const confirmRelease = () => {
    const single = pendingRelease;
    const allowUnlockSingle = Boolean(single?.unlocked);
    const requested = single ? [single.inst.uid] : bulkReleaseUids;
    const targets = new Set(
      requested.filter((uid) => {
        const current = save.storage.find((s) => s.uid === uid);
        if (!current) return false;
        const prot = evaluateReleaseProtection(current);
        if (!prot.protected) return true;
        return Boolean(single && allowUnlockSingle && prot.unlockable && !current.isStarter);
      }),
    );
    setPendingBulkRelease(false);
    setPendingRelease(null);
    if (targets.size === 0) {
      audio.playSfx('errorBuzz');
      onToast('伙伴或保护状态已变化，请重新选择。');
      return;
    }

    onUpdateSave((prev) => {
      const storage = prev.storage.filter((s) => {
        if (!targets.has(s.uid)) return true;
        const prot = evaluateReleaseProtection(s);
        if (!prot.protected) return false;
        if (single && allowUnlockSingle && s.uid === single.inst.uid && prot.unlockable && !s.isStarter) {
          return false;
        }
        return true;
      });
      const removed = prev.storage.length - storage.length;
      if (removed <= 0) return prev;
      const next = cloneV2Save({ ...prev, storage });
      next.v3 = { ...next.v3, releasedCount: (next.v3.releasedCount ?? 0) + removed };
      return next;
    });
    if (!single) {
      setBulkReleaseUids([]);
      setReleaseMode(false);
    }
    audio.playSfx('click');
    onToast(
      single
        ? `已温柔放生「${getV2PetName(single.inst)}」，愿它在野外自由成长。`
        : `已放生 ${targets.size} 只仓库精灵。`,
    );
  };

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

        <div className="v2-pt-board v2-pt-board--storage" style={getSunnyTile9SliceStyle(22, 14)}>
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
                        if (dragItem?.zone === 'storage') handleSwapWithPartySlot(dragItem.uid, idx);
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
                const shinyFilter = getSpriteShinyFilter(dispId, shiny);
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
                      style={shinyFilter ? { filter: shinyFilter } : undefined}
                    />
                    <span className="v2-pt-st-party-meta">
                      <span className="v2-pt-st-party-name">{getV2PetName(pet)}</span>
                      <span className="v2-pt-st-party-lv">Lv.{pet.level}</span>
                    </span>
                    {pet.isStarter && <span className="v2-pt-st-lock-tag">主宠</span>}
                    {isTargetSlot && !pet.isStarter && (
                      <span className="v2-pt-st-target-tag">互换位</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Airy 2-Row Toolbar: Row 1 Search + 3 Sort Pills + Bulk Release, Row 2 Element Filter Pills */}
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
                {/* 3 Direct Painted Sort Pills (`整理仓库：按等级 / 按品阶 / 异色优先`, #41) */}
                <div className="v2-pt-st-sort-group" role="group" aria-label="排序方式">
                  <span className="v2-pt-st-sort-label">整理仓库</span>
                  {SORT_PILLS.map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      data-v2-storage-sort={s.key}
                      className={`v2-pt-chip v2-pt-chip--sky${sortBy === s.key ? ' v2-pt-chip--active' : ''}`}
                      onClick={() => {
                        audio.playSfx('click');
                        setSortBy(s.key);
                        setPage(1);
                      }}
                    >
                      <span className="v2-pt-chip-art" aria-hidden="true">
                        <img
                          src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
                          alt=""
                          className="v2-pt-chip-cap"
                        />
                        <img
                          src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
                          alt=""
                          className="v2-pt-chip-mid"
                        />
                        <img
                          src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
                          alt=""
                          className="v2-pt-chip-cap"
                        />
                      </span>
                      <span className="v2-pt-chip-txt">{s.label}</span>
                    </button>
                  ))}
                </div>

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
                    <img
                      src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
                      alt=""
                      className="v2-pt-chip-cap"
                    />
                    <img
                      src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
                      alt=""
                      className="v2-pt-chip-mid"
                    />
                    <img
                      src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
                      alt=""
                      className="v2-pt-chip-cap"
                    />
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
                  data-v2-storage-type={el}
                  className={`v2-pt-chip${typeFilter === el ? ' v2-pt-chip--active' : ''}`}
                  onClick={() => {
                    audio.playSfx('click');
                    setTypeFilter(el);
                    setTypePickerOpen(false);
                    setPage(1);
                  }}
                >
                  <span className="v2-pt-chip-art" aria-hidden="true">
                    <img
                      src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
                      alt=""
                      className="v2-pt-chip-cap"
                    />
                    <img
                      src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
                      alt=""
                      className="v2-pt-chip-mid"
                    />
                    <img
                      src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
                      alt=""
                      className="v2-pt-chip-cap"
                    />
                  </span>
                  <span className="v2-pt-chip-txt">{el === 'ALL' ? '全部' : el}</span>
                </button>
              ))}
              <button
                type="button"
                data-v2-storage-type-picker="true"
                className={`v2-pt-chip v2-pt-chip--sky${typePickerOpen || (typeFilter !== 'ALL' && !QUICK_ELEMENTS.includes(typeFilter)) ? ' v2-pt-chip--active' : ''}`}
                onClick={() => {
                  audio.playSfx('click');
                  setTypePickerOpen((v) => !v);
                }}
              >
                <span className="v2-pt-chip-art" aria-hidden="true">
                  <img
                    src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
                    alt=""
                    className="v2-pt-chip-cap"
                  />
                  <img
                    src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
                    alt=""
                    className="v2-pt-chip-mid"
                  />
                  <img
                    src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
                    alt=""
                    className="v2-pt-chip-cap"
                  />
                </span>
                <span className="v2-pt-chip-txt">
                  {typeFilter !== 'ALL' && !QUICK_ELEMENTS.includes(typeFilter)
                    ? `系别: ${typeFilter} ▾`
                    : '全部系别 ▾'}
                </span>
              </button>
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
                    const shinyFilter = getSpriteShinyFilter(dispId, shiny);
                    const isSel =
                      selectedPet?.zone === 'storage' && selectedPet.inst.uid === inst.uid;
                    const isCheckedBulk = bulkReleaseUids.includes(inst.uid);
                    const protectReason = getReleaseProtectionReason(inst);
                    const cp = calcPetCp(inst, costumeBonus);

                    return (
                      <button
                        key={inst.uid}
                        type="button"
                        draggable={!releaseMode}
                        onDragStart={() => setDragItem({ zone: 'storage', uid: inst.uid })}
                        data-v2-storage-uid={inst.uid}
                        className={`v2-pt-st-cell${isSel ? ' v2-pt-st-cell--sel' : ''}${isCheckedBulk ? ' v2-pt-st-cell--bulk' : ''}${releaseMode && protectReason ? ' v2-pt-st-cell--locked' : ''}`}
                        style={getSunnyTile9SliceStyle(11, 8)}
                        onClick={() => {
                          if (releaseMode) {
                            if (protectReason) {
                              audio.playSfx('errorBuzz');
                              onToast(`「${getV2PetName(inst)}」：${protectReason}！`);
                              return;
                            }
                            audio.playSfx('click');
                            setBulkReleaseUids((prev) =>
                              prev.includes(inst.uid)
                                ? prev.filter((u) => u !== inst.uid)
                                : [...prev, inst.uid],
                            );
                          } else {
                            audio.playSfx('click');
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
                            style={shinyFilter ? { filter: shinyFilter } : undefined}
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
                        {protectReason && (
                          <span className="v2-pt-st-protect-badge">保护</span>
                        )}
                        {releaseMode && isCheckedBulk && (
                          <span className="v2-pt-st-bulk-mark">已选</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Bottom Pagination / Bulk Confirm Bar */}
              {(releaseMode || totalPages > 1) && (
                <div className="v2-pt-st-pager">
                  {releaseMode ? (
                    <div className="v2-pt-st-bulk-bar">
                      <span>已选待放生：{bulkReleaseUids.length} 只（Lv.100/五品异色/主宠已自动保护）</span>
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
                      <button
                        type="button"
                        className="v2-pt-page-btn"
                        disabled={clampedPage <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        上一页
                      </button>
                      <span className="v2-pt-page-num">
                        第 {clampedPage} / {totalPages} 页
                      </span>
                      <button
                        type="button"
                        className="v2-pt-page-btn"
                        disabled={clampedPage >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      >
                        下一页
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Right Selected Pet Inspector */}
            <div className="v2-pt-st-inspector" style={getSunnyTile9SliceStyle(15, 10)}>
              {selectedPet ? (
                (() => {
                  const inst = selectedPet.inst;
                  const sp = getSpecies(inst.speciesId);
                  const dispId = getDisplaySpeciesId(inst);
                  const shiny = isSpriteShiny(inst);
                  const stats = calcStats(inst, costumeBonus);
                  const cp = calcPetCp(inst, costumeBonus);
                  const protection = evaluateReleaseProtection(inst);
                  const protectReason = protection.reason;
                  const route19StorageGuide = formatRoute19StorageGuide(save, inst, selectedPet.zone);

                  return (
                    <div
                      className={`v2-pt-st-insp-inner${route19StorageGuide ? ' v2-pt-st-insp-inner--route19' : ''}`}
                    >
                      <div className="v2-pt-st-insp-head">
                        <div className="v2-pt-st-insp-title-wrap">
                          <div className="v2-pt-st-insp-name">
                            <span>{getV2PetName(inst)}</span>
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
                            <ElementOrbBadge key={t} element={t} size={26} />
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
                          speciesId={dispId}
                          isShiny={shiny}
                          alt={getV2PetName(inst)}
                          targetHeight={route19StorageGuide ? 96 : 116}
                          maxCanvasHeight={route19StorageGuide ? 108 : 132}
                        />
                      </div>

                      <div className="v2-pt-st-insp-stats">
                        <span>
                          战力 <strong>{cp}</strong>
                        </span>
                        <span>
                          品阶 <strong>{inst.crownGrade}品</strong>
                        </span>
                        <span>
                          体力 <strong>{stats.hp}</strong>
                        </span>
                        <span>
                          攻击 <strong>{stats.atk}</strong>
                        </span>
                        <span>
                          特攻 <strong>{stats.spatk}</strong>
                        </span>
                        <span>
                          速度 <strong>{stats.spd}</strong>
                        </span>
                      </div>

                      {route19StorageGuide && (
                        <div className="v2-pt-st-route19-tip" data-v2-storage-route19-tip="true">
                          <span className="v2-pt-st-route19-head">{route19StorageGuide.headline}</span>
                          <span className="v2-pt-st-route19-detail">{route19StorageGuide.detail}</span>
                        </div>
                      )}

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
                            {protection.protected ? (
                              protection.unlockable ? (
                                <>
                                  <ActionPlateButton
                                    tone="crimson"
                                    size="sm"
                                    label="解锁放生"
                                    dataAttrs={{ 'data-v2-storage-unlock-release': 'true' }}
                                    onClick={() => {
                                      audio.playSfx('click');
                                      setPendingRelease({ inst, unlocked: true });
                                    }}
                                  />
                                  <div className="v2-pt-st-protect-warn" role="status">
                                    {protectReason}
                                  </div>
                                </>
                              ) : (
                                <>
                                  <ActionPlateButton
                                    tone="crimson"
                                    size="sm"
                                    label="受保护不可放生"
                                    disabled={true}
                                    dataAttrs={{ 'data-v2-storage-release-locked': 'true' }}
                                    onClick={() => {}}
                                  />
                                  <div className="v2-pt-st-protect-warn" role="status">
                                    {protectReason}
                                  </div>
                                </>
                              )
                            ) : (
                              <ActionPlateButton
                                tone="crimson"
                                size="sm"
                                label="放生精灵"
                                dataAttrs={{ 'data-v2-storage-release': 'true' }}
                                onClick={() => setPendingRelease({ inst, unlocked: false })}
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
                })()
              ) : (
                <div className="v2-pt-st-empty">请选择一只精灵查看详情</div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Full 17-Type Filter Popover (aligned with PokedexV2, zero raw <select>) */}
      {typePickerOpen && (
        <div
          className="v2-pt-st-type-scrim"
          data-v2-storage-type-popover="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setTypePickerOpen(false);
          }}
        >
          <div
            className="v2-pt-st-type-pop"
            style={getSunnyTile9SliceStyle(16, 12)}
            role="dialog"
            aria-label="选择仓库精灵系别"
          >
            <div className="v2-pt-st-type-head">
              <strong>选择精灵系别（全部 {ALL_TYPES.length} 系）</strong>
              <div className="v2-pt-st-type-actions">
                <button
                  type="button"
                  className={`v2-pt-chip${typeFilter === 'ALL' ? ' v2-pt-chip--active' : ''}`}
                  onClick={() => {
                    audio.playSfx('click');
                    setTypeFilter('ALL');
                    setTypePickerOpen(false);
                    setPage(1);
                  }}
                >
                  <span className="v2-pt-chip-art" aria-hidden="true">
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-pt-chip-cap" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-pt-chip-mid" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-pt-chip-cap" />
                  </span>
                  <span className="v2-pt-chip-txt">显示全系</span>
                </button>
                <button
                  type="button"
                  className="v2-pt-chip v2-pt-chip--sky"
                  onClick={() => {
                    audio.playSfx('click');
                    setTypePickerOpen(false);
                  }}
                >
                  <span className="v2-pt-chip-art" aria-hidden="true">
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-pt-chip-cap" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-pt-chip-mid" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-pt-chip-cap" />
                  </span>
                  <span className="v2-pt-chip-txt">收起</span>
                </button>
              </div>
            </div>
            <div className="v2-pt-st-type-grid">
              {ALL_TYPES.map((el) => (
                <button
                  key={el}
                  type="button"
                  data-v2-storage-pop-type={el}
                  className={`v2-pt-st-type-btn${typeFilter === el ? ' v2-pt-st-type-btn--sel' : ''}`}
                  style={getSunnyTile9SliceStyle(8, 5)}
                  onClick={() => {
                    audio.playSfx('click');
                    setTypeFilter(el);
                    setTypePickerOpen(false);
                    setPage(1);
                  }}
                >
                  <ElementOrbBadge element={el} size={26} />
                  <span>{TYPE_META[el].fullName}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Painted Release Confirmation Dialog */}
      {(pendingRelease || pendingBulkRelease) && (() => {
        const isHighRiskUnlock = Boolean(pendingRelease?.unlocked);
        const relInst = pendingRelease?.inst ?? null;
        const relProt = relInst ? evaluateReleaseProtection(relInst) : null;
        return (
          <div
            className="v2-pt-confirm-backdrop"
            role="alertdialog"
            aria-modal="true"
            aria-label={isHighRiskUnlock ? '高危确认：解锁放生受保护精灵' : '确认放生精灵'}
            data-v2-storage-confirm-dialog={isHighRiskUnlock ? 'unlock' : 'normal'}
          >
            <div className="v2-pt-confirm-shell">
              <div className="v2-pt-confirm-ribbon" aria-hidden="true">
                <img
                  src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
                  alt=""
                  className="v2-pt-confirm-ribbon-img"
                />
                <h3 className="v2-pt-confirm-title">
                  {isHighRiskUnlock ? '高危确认 · 解锁放生' : '确认放生精灵？'}
                </h3>
              </div>
              <div className="v2-pt-confirm-card" style={getSunnyTile9SliceStyle(18, 14)}>
                {isHighRiskUnlock && relInst && relProt && (
                  <div className="v2-pt-st-danger-box">
                    <div className="v2-pt-st-danger-tags">
                      {relProt.tags.map((tag) => (
                        <span key={tag} className="v2-pt-st-danger-tag">
                          {tag}
                        </span>
                      ))}
                    </div>
                    <strong>
                      {getV2PetName(relInst)} · Lv.{relInst.level} · {relInst.crownGrade}品
                      {isSpriteShiny(relInst) ? '（异色）' : ''}
                    </strong>
                  </div>
                )}
                <p className="v2-pt-confirm-body">
                  {isHighRiskUnlock && relInst
                    ? `你正在解锁放生珍稀/满级精灵「${getV2PetName(relInst)}」（Lv.${relInst.level}${isSpriteShiny(relInst) ? ' · 五品异色' : ''}）。放生后将永久消失且无法找回，请再次确认！`
                    : relInst
                      ? `放生后「${getV2PetName(relInst)}」（Lv.${relInst.level}）将回归野外且不可撤销，确定放生吗？`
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
                    label={isHighRiskUnlock ? '确认解锁并放生' : '确认放生'}
                    dataAttrs={{ 'data-v2-storage-confirm-release': 'true' }}
                    onClick={confirmRelease}
                  />
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
