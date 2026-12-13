/**
 * Clean-Room V2 2.3 3-Pedestal Character Select Stage (`char_select`).
 *
 * Zero giant white cards, zero dense stat tables:
 *   - 3 freestanding hand-painted stone-and-gold circular pedestals directly on the hall floor
 *   - Full-body trainer (`hero_boy` / `hero_girl`) + lead partner sprite optically grounded
 *     via `spriteAnchors.json` with PixiJS descending volumetric spotlight shaft
 *   - Inline hand-painted Create Trainer stage modal (live gender preview + 3-Slice nickname input)
 *   - Safe 2-step Delete confirmation plaque (`tooltip_plaque.png`) with focus trap & ESC cancel
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SaveSlotSummary, SaveSlotsTuple } from '../../../shared/protocol.ts';
import { getSpriteAssetPath } from '../../data/sprites.ts';
import { MAPS } from '../../data/world.ts';
import { deleteSaveSlot, isApiError } from '../../engine/api.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { ActionPlateButton } from '../postbattle/OpticalSprite.tsx';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import type { V2RendererBackend } from '../runtime/pixiApp.ts';
import { resolveSpritePlacement } from '../runtime/spriteAnchors.ts';
import {
  OnboardingHallShell,
  SculptedInput,
  SunnyAuthCardFrame,
  SunnyBackButton,
  SunnyOrbButton,
  SunnyPillBadge,
} from './OnboardingChrome.tsx';
import type { OnboardingHallPixiController } from './onboardingHallPixi.ts';

export interface NewTrainerDraft {
  slotIndex: 0 | 1 | 2;
  playerName: string;
  gender: 'M' | 'F';
}

export interface CharSelectV2Props {
  accountLabel: string;
  slots: SaveSlotsTuple;
  /** Whether real server delete API should be called */
  authenticated?: boolean;
  /** Optional loading or error state for 5-state completeness */
  loadingSlots?: boolean;
  loadError?: string | null;
  onRetryLoad?: () => void;
  onEnterSlot: (slot: SaveSlotSummary) => void;
  onCreateTrainer: (draft: NewTrainerDraft) => void;
  onDeleteSlotLocal?: (slotIndex: 0 | 1 | 2) => void;
  onSwitchAccount: () => void;
  onStageReady?: (info: { backend: V2RendererBackend }) => void;
}

const RANDOM_NAMES_M = ['星焰少年', '追风小智', '炽炎翼', '苍穹骑士', '雷鸣阿泽'] as const;
const RANDOM_NAMES_F = ['青芽少女', '星月小羽', '微光晴儿', '琉璃梦', '花语小桃'] as const;

const MAP_NAME_BY_ID: Readonly<Record<string, string>> = Object.fromEntries(
  Object.values(MAPS).map((m) => [m.id, m.name]),
);

const TRAINER_BOY_ASSET = './assets/v2/onboarding/trainer_boy_v2.png';
const TRAINER_GIRL_ASSET = './assets/v2/onboarding/trainer_girl_v2.png';

const SLOT_STAGE_W = 340;
const SLOT_STAGE_H = 324;
const PEDESTAL_GROUND_Y = 216;

const STARTER_INVITE_RING = [
  { id: 'huoxintu', name: '火芯兔', path: './assets/sprites/huoxintu.png' },
  { id: 'boboxiong', name: '波波熊', path: './assets/sprites/boboxiong.png' },
  { id: 'youyalu', name: '幼芽鹿', path: './assets/sprites/youyalu.png' },
] as const;

export function buildDemoCharSlots(): SaveSlotsTuple {
  return [
    {
      slotIndex: 0,
      version: 12,
      playerName: '星焰少年',
      serverName: '0001 源深镇',
      mapId: 'yuanshen',
      starterId: 'huoxintu',
      pearls: 4280,
      badgeCount: 4,
      updatedAt: '2026-12-11T08:00:00Z',
      gender: 'M',
      partyPreview: [
        { uid: 'demo-huobaotu-1', speciesId: 'huobaotu', level: 38, isShiny: true },
        { uid: 'demo-kelebing-2', speciesId: 'kelebing', level: 35, isShiny: false },
        { uid: 'demo-shandian-3', speciesId: 'shandianliequan', level: 34, isShiny: false },
        { uid: 'demo-shuiyue-4', speciesId: 'shuiyuehu', level: 33, isShiny: false },
      ],
    },
    {
      slotIndex: 1,
      version: 4,
      playerName: '青芽少女',
      serverName: '0004 赛番市',
      mapId: 'lanxing',
      starterId: 'youyalu',
      pearls: 960,
      badgeCount: 1,
      updatedAt: '2026-12-10T18:30:00Z',
      gender: 'F',
      partyPreview: [
        { uid: 'demo-youyalu-1', speciesId: 'youyalu', level: 14, isShiny: false },
        { uid: 'demo-boboxiong-2', speciesId: 'boboxiong', level: 12, isShiny: false },
      ],
    },
    null,
  ];
}

function getPartnerSpriteInfo(slot: SaveSlotSummary): { path: string; level: number } {
  const lead = slot.partyPreview?.[0];
  if (lead) {
    return {
      path: getSpriteAssetPath(lead.speciesId, Boolean(lead.isShiny)),
      level: Math.max(1, lead.level),
    };
  }
  return {
    path: getSpriteAssetPath(slot.starterId || 'huoxintu'),
    level: 5,
  };
}

interface OpticalStandingActorProps {
  path: string;
  groundX: number;
  groundY: number;
  visibleHeight: number;
  className?: string;
}

const OpticalStandingActor: React.FC<OpticalStandingActorProps> = ({
  path,
  groundX,
  groundY,
  visibleHeight,
  className = '',
}) => {
  const placement = useMemo(
    () => resolveSpritePlacement(path, groundX, groundY, visibleHeight, false),
    [path, groundX, groundY, visibleHeight],
  );

  return (
    <>
      <span
        className="v2-ob-actor-shadow"
        aria-hidden="true"
        style={{
          left: groundX - placement.shadowRx,
          top: groundY - placement.shadowRy * 0.7,
          width: placement.shadowRx * 2,
          height: placement.shadowRy * 1.4,
        }}
      />
      <img
        src={assetUrl(path)}
        alt=""
        aria-hidden="true"
        className={`v2-ob-actor-img${className ? ` ${className}` : ''}`}
        style={{
          left: placement.topLeftX,
          top: placement.topLeftY,
          width: placement.drawWidth,
          height: placement.drawHeight,
        }}
        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
      />
    </>
  );
};

export const CharSelectV2: React.FC<CharSelectV2Props> = ({
  accountLabel,
  slots,
  authenticated = false,
  loadingSlots = false,
  loadError = null,
  onRetryLoad,
  onEnterSlot,
  onCreateTrainer,
  onDeleteSlotLocal,
  onSwitchAccount,
  onStageReady,
}) => {
  const hallCtrlRef = useRef<OnboardingHallPixiController | null>(null);
  const firstOccupied = slots.findIndex((s) => s !== null);
  const [selectedIdx, setSelectedIdx] = useState<0 | 1 | 2>(() =>
    firstOccupied >= 0 ? (firstOccupied as 0 | 1 | 2) : 0,
  );

  // Create Trainer inline modal state
  const [creatingSlot, setCreatingSlot] = useState<0 | 1 | 2 | null>(null);
  const [createGender, setCreateGender] = useState<'M' | 'F'>('M');
  const [createName, setCreateName] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const createModalRef = useRef<HTMLDivElement | null>(null);

  // Safe Delete 2-step confirmation state
  const [deletingSlot, setDeletingSlot] = useState<SaveSlotSummary | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<{ message: string; refresh: boolean } | null>(null);
  const deleteModalRef = useRef<HTMLDivElement | null>(null);

  // If selected slot becomes empty after deletion, keep selection stable (or move cleanly)
  useEffect(() => {
    if (selectedIdx < 0 || selectedIdx > 2) setSelectedIdx(0);
  }, [selectedIdx]);

  useV2FocusTrap(createModalRef, creatingSlot !== null);
  useV2FocusTrap(deleteModalRef, deletingSlot !== null);

  useV2EscapeHatch(
    'v2-char-modal-esc',
    creatingSlot !== null || deletingSlot !== null,
    () => {
      if (deleteBusy) return;
      setCreatingSlot(null);
      setDeletingSlot(null);
    },
    58,
  );
  useV2EscapeHatch(
    'v2-char-back-esc',
    creatingSlot === null && deletingSlot === null,
    onSwitchAccount,
    40,
  );

  const selectedSlot = slots[selectedIdx];

  const handleFocusPedestal = useCallback((idx: 0 | 1 | 2) => {
    setSelectedIdx((prev) => {
      if (prev !== idx) hallCtrlRef.current?.sparkleAtPedestal(idx);
      return idx;
    });
  }, []);

  const openCreateForSlot = useCallback((idx: 0 | 1 | 2) => {
    try {
      audio.playSfx('click');
    } catch {
      // ignore
    }
    setSelectedIdx(idx);
    setCreateGender('M');
    setCreateName('');
    setCreateError(null);
    setCreatingSlot(idx);
  }, []);

  const handleEnterDirect = useCallback(
    (slot: SaveSlotSummary) => {
      if (loadingSlots) return;
      try {
        audio.playSfx('badge');
      } catch {
        // ignore
      }
      onEnterSlot(slot);
    },
    [loadingSlots, onEnterSlot],
  );

  const handleConfirmCreate = useCallback(() => {
    if (creatingSlot === null) return;
    const trimmed = createName.trim();
    if (trimmed.length < 2 || trimmed.length > 10) {
      setCreateError('训练师昵称需为 2~10 个字。');
      return;
    }
    try {
      audio.playSfx('badge');
    } catch {
      // ignore
    }
    const draft: NewTrainerDraft = {
      slotIndex: creatingSlot,
      playerName: trimmed,
      gender: createGender,
    };
    setCreatingSlot(null);
    onCreateTrainer(draft);
  }, [creatingSlot, createName, createGender, onCreateTrainer]);

  const handleRandomName = useCallback(() => {
    const pool = createGender === 'M' ? RANDOM_NAMES_M : RANDOM_NAMES_F;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    setCreateName(pick);
    setCreateError(null);
  }, [createGender]);

  const handleConfirmDelete = useCallback(async () => {
    if (!deletingSlot || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      if (authenticated) {
        await deleteSaveSlot(deletingSlot.slotIndex, deletingSlot);
      }
      onDeleteSlotLocal?.(deletingSlot.slotIndex);
      setDeletingSlot(null);
    } catch (err) {
      setDeleteError({
        message: isApiError(err) ? err.message : '删除角色失败，请稍后重试。',
        refresh: isApiError(err) && [401, 412, 428].includes(err.status),
      });
    } finally {
      setDeleteBusy(false);
    }
  }, [deletingSlot, deleteBusy, authenticated, onDeleteSlotLocal]);

  const allEmpty = slots.every((s) => s === null);
  const modalOpen = creatingSlot !== null || deletingSlot !== null;

  const modalOverlays = (
    <>
      {/* Inline Sunny Winged Create Trainer Sanctuary Overlay (mounted above header so scrim dims everything!) */}
      {creatingSlot !== null && (
        <div
          className="v2-ob-modal-backdrop"
          onClick={() => setCreatingSlot(null)}
        >
          <div
            ref={createModalRef}
            className="v2-ob-create-sanctuary"
            role="dialog"
            aria-modal="true"
            aria-label="创建新训练师"
            data-testid="v2-char-create-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <SunnyAuthCardFrame />
            <button
              type="button"
              className="v2-ob-modal-close-btn"
              aria-label="关闭新建训练师弹窗"
              onClick={() => setCreatingSlot(null)}
              data-testid="v2-char-create-close"
            >
              <img
                src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
                alt=""
                className="v2-ob-modal-close-img"
                aria-hidden="true"
              />
            </button>
            <div className="v2-ob-create-inner">
              <h2 className="v2-ob-modal-title">新建训练师 · 槽位 {creatingSlot + 1}</h2>

              <div className="v2-ob-create-preview">
                <div className="v2-ob-create-stand">
                  <img
                    src={assetUrl('./assets/v2/onboarding/sunny_pedestal_active.png')}
                    alt=""
                    className="v2-ob-create-pedestal"
                    aria-hidden="true"
                  />
                  <OpticalStandingActor
                    path={createGender === 'F' ? TRAINER_GIRL_ASSET : TRAINER_BOY_ASSET}
                    groundX={114}
                    groundY={136}
                    visibleHeight={138}
                  />
                </div>
                <div className="v2-ob-gender-row" role="radiogroup" aria-label="训练师形象">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={createGender === 'M'}
                    className={`v2-ob-gender-pill${createGender === 'M' ? ' is-active' : ''}`}
                    onClick={() => setCreateGender('M')}
                    data-testid="v2-char-gender-m"
                  >
                    <img
                      src={assetUrl(
                        createGender === 'M'
                          ? './assets/v2/story/story_choice_fire.png'
                          : './assets/v2/story/story_choice_sky.png',
                      )}
                      alt=""
                      className="v2-ob-gender-pill-bg"
                      aria-hidden="true"
                    />
                    <span className="v2-ob-gender-pill-label">热血少年</span>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={createGender === 'F'}
                    className={`v2-ob-gender-pill${createGender === 'F' ? ' is-active' : ''}`}
                    onClick={() => setCreateGender('F')}
                    data-testid="v2-char-gender-f"
                  >
                    <img
                      src={assetUrl(
                        createGender === 'F'
                          ? './assets/v2/story/story_choice_fire.png'
                          : './assets/v2/story/story_choice_sky.png',
                      )}
                      alt=""
                      className="v2-ob-gender-pill-bg"
                      aria-hidden="true"
                    />
                    <span className="v2-ob-gender-pill-label">元气少女</span>
                  </button>
                </div>
              </div>

              <div className="v2-ob-create-form">
                <SculptedInput
                  id="v2-create-trainer-name"
                  label="训练师昵称"
                  helperText="2~10 个字"
                  labelSurface="card"
                  value={createName}
                  onChange={(v) => {
                    setCreateName(v);
                    setCreateError(null);
                  }}
                  placeholder="输入响亮的冒险昵称"
                  maxLength={10}
                  error={Boolean(createError)}
                  trailingAction={
                    <button
                      type="button"
                      className="v2-ob-eye-btn"
                      onClick={handleRandomName}
                    >
                      随机
                    </button>
                  }
                  dataTestId="v2-char-create-name"
                />

                <div className="v2-ob-feedback-slot">
                  {createError && <p className="v2-ob-error-line">⚠ {createError}</p>}
                </div>
              </div>
            </div>

            <div className="v2-ob-sanctuary-orb-dock v2-ob-sanctuary-orb-dock--modal">
              <SunnyOrbButton
                label="创建"
                onClick={handleConfirmCreate}
                dataTestId="v2-char-create-confirm"
              />
            </div>
          </div>
        </div>
      )}

      {/* Safe 2-Step Sunny Winged Delete Confirmation */}
      {deletingSlot && (
        <div
          className="v2-ob-modal-backdrop"
          onClick={() => {
            if (!deleteBusy) setDeletingSlot(null);
          }}
        >
          <div
            ref={deleteModalRef}
            className="v2-ob-delete-sanctuary"
            role="alertdialog"
            aria-modal="true"
            aria-label="确认删除角色"
            data-testid="v2-char-delete-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <SunnyAuthCardFrame />
            <button
              type="button"
              className="v2-ob-modal-close-btn v2-ob-modal-close-btn--delete"
              aria-label="关闭删除确认"
              disabled={deleteBusy}
              onClick={() => setDeletingSlot(null)}
            >
              <img
                src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
                alt=""
                className="v2-ob-modal-close-img"
                aria-hidden="true"
              />
            </button>
            <div className="v2-ob-delete-inner">
              <h2 className="v2-ob-modal-title is-danger">
                删除「{deletingSlot.playerName}」？
              </h2>
              <p className="v2-ob-modal-desc">
                该槽位（{deletingSlot.badgeCount} 枚徽章）的全部精灵与冒险进度将被永久清空，无法找回。
              </p>
              {deleteError && <p role="alert" className="v2-ob-error-line">{deleteError.message}</p>}
              <div className="v2-ob-modal-actions">
                <ActionPlateButton
                  tone="sapphire"
                  size="sm"
                  label="保留角色"
                  disabled={deleteBusy}
                  onClick={() => setDeletingSlot(null)}
                  dataAttrs={{ 'data-testid': 'v2-char-delete-cancel' }}
                />
                <ActionPlateButton
                  tone={deleteError?.refresh ? 'gold' : 'crimson'}
                  size="sm"
                  label={deleteError?.refresh ? '刷新页面' : deleteBusy ? '删除中…' : '确认删除'}
                  disabled={deleteBusy}
                  onClick={() => {
                    // Other tabs may have switched accounts. Recheck both the
                    // account and roster instead of retrying a stale deletion.
                    if (deleteError?.refresh) window.location.reload();
                    else void handleConfirmDelete();
                  }}
                  dataAttrs={{ 'data-testid': deleteError?.refresh ? 'v2-char-refresh' : 'v2-char-delete-confirm' }}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );

  return (
    <OnboardingHallShell
      screenId="char_select"
      heading="选择训练师"
      spotlightSlot={creatingSlot ?? selectedIdx}
      hallControllerRef={hallCtrlRef}
      onStageReady={onStageReady}
      overlay={modalOverlays}
      leftAction={
        <SunnyBackButton
          label="切换账号"
          onClick={() => {
            try {
              audio.playSfx('click');
            } catch {
              // ignore
            }
            onSwitchAccount();
          }}
          dataTestId="v2-char-switch-account"
        />
      }
      rightAction={
        <SunnyPillBadge dataTestId="v2-char-account-tag">{accountLabel}</SunnyPillBadge>
      }
    >
      <div className="v2-ob-char-stage">
        {loadError ? (
          <div className="v2-ob-state-center" data-testid="v2-char-error">
            <p className="v2-ob-state-title">{loadError}</p>
            <div className="v2-ob-state-actions">
              {onRetryLoad && (
                <ActionPlateButton tone="gold" label="重新读取角色" onClick={onRetryLoad} />
              )}
              <ActionPlateButton tone="bronze" label="返回登录" onClick={onSwitchAccount} />
            </div>
          </div>
        ) : loadingSlots ? (
          <div className="v2-ob-state-center" data-testid="v2-char-loading">
            <img
              src={assetUrl('./assets/v2/loading/ball_lit.png')}
              alt=""
              className="v2-ob-spin-orb"
              aria-hidden="true"
            />
            <p className="v2-ob-state-title">正在读取云端训练师档案……</p>
          </div>
        ) : (
          <>
            {/* Upper-Stage Sunlit Sky-Wing Party Showcase Ribbon (hidden while modal is open so zero double-wings!) */}
            {!modalOpen && (
            <div className="v2-ob-party-showcase" data-testid="v2-char-party-ribbon">
              <img
                src={assetUrl('./assets/v2/onboarding/sunny_party_ribbon.png')}
                alt=""
                className="v2-ob-party-ribbon-bg"
                aria-hidden="true"
              />
              <div className="v2-ob-party-ribbon-inner">
                {selectedSlot ? (
                  <>
                    <div className="v2-ob-party-info">
                      <span className="v2-ob-party-trainer">{selectedSlot.playerName}</span>
                      <span className="v2-ob-party-stats">
                        {selectedSlot.badgeCount} 徽章 · {selectedSlot.pearls.toLocaleString()} 珍珠 · {selectedSlot.serverName}
                      </span>
                    </div>
                    <div className="v2-ob-party-medallions" aria-label="出战精灵小队">
                      {(selectedSlot.partyPreview && selectedSlot.partyPreview.length > 0
                        ? selectedSlot.partyPreview.slice(0, 4)
                        : [{ uid: 'lead', speciesId: selectedSlot.starterId || 'huoxintu', level: 5, isShiny: false }]
                      ).map((mon) => (
                        <span key={mon.uid} className="v2-ob-pet-medallion">
                          <img
                            src={assetUrl('./assets/v2/onboarding/sunny_pet_ring.png')}
                            alt=""
                            className="v2-ob-pet-ring-bg"
                            aria-hidden="true"
                          />
                          <img
                            src={assetUrl(getSpriteAssetPath(mon.speciesId, Boolean(mon.isShiny)))}
                            alt=""
                            className="v2-ob-pet-ring-sprite"
                            aria-hidden="true"
                            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                          />
                          <span className="v2-ob-pet-lv">Lv.{mon.level}</span>
                        </span>
                      ))}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="v2-ob-party-info">
                      <span className="v2-ob-party-trainer is-invite">新训练师启程</span>
                      <span className="v2-ob-party-stats">
                        {allEmpty ? '创建首位训练师，前往源深镇领取主宠' : '源深镇三大初始伙伴等待结伴'}
                      </span>
                    </div>
                    <div className="v2-ob-party-medallions" aria-label="三大初始伙伴">
                      {STARTER_INVITE_RING.map((st) => (
                        <span key={st.id} className="v2-ob-pet-medallion">
                          <img
                            src={assetUrl('./assets/v2/onboarding/sunny_pet_ring.png')}
                            alt=""
                            className="v2-ob-pet-ring-bg"
                            aria-hidden="true"
                          />
                          <img
                            src={assetUrl(st.path)}
                            alt=""
                            className="v2-ob-pet-ring-sprite"
                            aria-hidden="true"
                          />
                          <span className="v2-ob-pet-lv">{st.name}</span>
                        </span>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
            )}

            <div
              className={`v2-ob-pedestal-row${modalOpen ? ' v2-ob-pedestal-row--dimmed' : ''}`}
              role="listbox"
              aria-label="角色槽位"
            >
              {([0, 1, 2] as const).map((idx) => {
                const slot = slots[idx];
                const isSelected = selectedIdx === idx;
                const trainerPath =
                  slot?.gender === 'F' ? TRAINER_GIRL_ASSET : TRAINER_BOY_ASSET;
                const partner = slot ? getPartnerSpriteInfo(slot) : null;
                const mapName = slot ? (MAP_NAME_BY_ID[slot.mapId] ?? '源深镇') : '';

                return (
                  <div
                    key={idx}
                    className={`v2-ob-pedestal-col${isSelected ? ' is-selected' : ''}${slot ? ' is-occupied' : ' is-empty'}`}
                    data-testid={`v2-char-slot-${idx}`}
                    onMouseEnter={() => handleFocusPedestal(idx)}
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className="v2-ob-pedestal-trigger"
                      onFocus={() => handleFocusPedestal(idx)}
                      onClick={() => {
                        if (!slot) {
                          openCreateForSlot(idx);
                        } else {
                          handleEnterDirect(slot);
                        }
                      }}
                    >
                      <div
                        className="v2-ob-pedestal-actors"
                        style={{ width: SLOT_STAGE_W, height: SLOT_STAGE_H }}
                      >
                        <img
                          src={assetUrl(
                            isSelected
                              ? './assets/v2/onboarding/sunny_pedestal_active.png'
                              : './assets/v2/onboarding/sunny_pedestal_idle.png',
                          )}
                          alt=""
                          className="v2-ob-pedestal-art"
                          aria-hidden="true"
                        />

                        {slot && partner ? (
                          <>
                            <OpticalStandingActor
                              path={trainerPath}
                              groundX={124}
                              groundY={PEDESTAL_GROUND_Y}
                              visibleHeight={202}
                              className="v2-ob-actor-trainer"
                            />
                            <OpticalStandingActor
                              path={partner.path}
                              groundX={234}
                              groundY={PEDESTAL_GROUND_Y + 8}
                              visibleHeight={110}
                              className="v2-ob-actor-partner"
                            />
                          </>
                        ) : (
                          <div className="v2-ob-empty-crest" aria-hidden="true">
                            <img
                              src={assetUrl('./assets/v2/onboarding/sunny_plus_orb.png')}
                              alt=""
                              className="v2-ob-empty-orb"
                            />
                          </div>
                        )}
                      </div>

                      <div className="v2-ob-pedestal-ribbon">
                        <img
                          src={assetUrl('./assets/v2/onboarding/sunny_name_ribbon.png')}
                          alt=""
                          className="v2-ob-pedestal-ribbon-bg"
                          aria-hidden="true"
                        />
                        <div className="v2-ob-pedestal-ribbon-text">
                          {slot && partner ? (
                            <>
                              <span className="v2-ob-pedestal-name">{slot.playerName}</span>
                              <span className="v2-ob-pedestal-meta">
                                Lv.{partner.level} · {mapName}
                              </span>
                            </>
                          ) : (
                            <>
                              <span className="v2-ob-pedestal-name is-empty">创建新角色</span>
                              <span className="v2-ob-pedestal-meta">槽位 {idx + 1} · 开启冒险</span>
                            </>
                          )}
                        </div>
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>

            {!modalOpen && (
              <div className="v2-ob-char-footer">
                {selectedSlot ? (
                  <>
                    <ActionPlateButton
                      tone="gold"
                      size="md"
                      label={`以「${selectedSlot.playerName}」出发`}
                      className="v2-ob-char-primary-cta"
                      onClick={() => handleEnterDirect(selectedSlot)}
                      dataAttrs={{ 'data-testid': 'v2-char-enter-cta' }}
                    />
                    <ActionPlateButton
                      tone="crimson"
                      size="sm"
                      label="删除角色"
                      className="v2-ob-char-delete-cta"
                      onClick={() => {
                        try {
                          audio.playSfx('click');
                        } catch {
                          // ignore
                        }
                        setDeleteError(null);
                        setDeletingSlot(selectedSlot);
                      }}
                      dataAttrs={{ 'data-testid': `v2-char-delete-${selectedIdx}` }}
                    />
                  </>
                ) : (
                  <ActionPlateButton
                    tone="gold"
                    size="md"
                    label="创建新训练师"
                    className="v2-ob-char-primary-cta"
                    onClick={() => openCreateForSlot(selectedIdx)}
                    dataAttrs={{ 'data-testid': 'v2-char-create-cta' }}
                  />
                )}
              </div>
            )}
          </>
        )}
      </div>
    </OnboardingHallShell>
  );
};

export default CharSelectV2;
