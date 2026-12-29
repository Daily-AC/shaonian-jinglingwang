/**
 * Clean-Room V2 2.3 3-Pedestal Character Select Stage (`char_select`).
 *
 * Zero giant white cards, zero dense stat tables:
 *   - 3 freestanding hand-painted stone-and-gold circular pedestals directly on the hall floor
 *   - Full-body trainer (`hero_boy` / `hero_girl`) + lead partner sprite optically grounded
 *     via `spriteAnchors.json` with PixiJS descending volumetric spotlight shaft
 *   - Separate hand-painted trainer registration (live gender preview + 3-Slice nickname input)
 *   - Safe 2-step Delete confirmation plaque (`tooltip_plaque.png`) with focus trap & ESC cancel
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search } from 'lucide-react';
import type { SaveSlotSummary, SaveSlotsTuple } from '../../../shared/protocol.ts';
import { getSpriteAssetPath } from '../../data/sprites.ts';
import { MAPS } from '../../data/world.ts';
import { isApiError } from '../../engine/api.ts';
import { audio } from '../../engine/audio.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { formatHudPearls } from '../../utils/formatHudPearls.ts';
import { V2ModalFrame } from '../kit/V2SurfaceKit.tsx';
import { ActionPlateButton } from '../postbattle/OpticalSprite.tsx';
import { useV2ActionLock, useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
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
  playerName: string;
  gender: 'M' | 'F';
}

export interface CharSelectV2Props {
  accountLabel: string;
  slots: SaveSlotsTuple;
  quwanId: string;
  authenticated: boolean;
  loadingSlots: boolean;
  preferredSlot: 0 | 1 | 2 | null;
  resolveCostume: (gender: 'boy' | 'girl', costumeId: string) => string;
  onEnterSlot: (slot: SaveSlotSummary) => Promise<void>;
  onCreateNew: (idx: 0 | 1 | 2) => void;
  onDeleteSlot: (slot: SaveSlotSummary) => Promise<void> | void;
  onSwitchAccount: () => Promise<void>;
  onBack: () => void;
  onStageReady?: (info: { backend: V2RendererBackend }) => void;
}

const RANDOM_NAMES_M = ['星焰少年', '追风小智', '炽炎翼', '苍穹骑士', '雷鸣阿泽'] as const;
const RANDOM_NAMES_F = ['青芽少女', '星月小羽', '微光晴儿', '琉璃梦', '花语小桃'] as const;

function TrainerRibbonInfo({ slot, buttonRef, returnToRole }: {
  slot: SaveSlotSummary;
  buttonRef: React.RefObject<HTMLButtonElement | null>;
  returnToRole: () => void;
}) {
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  const [readingHost, setReadingHost] = useState<HTMLElement | null>(null);
  const [artRevision, setArtRevision] = useState(0);
  const { playerName, serverName, badgeCount } = slot;
  const pearls = formatHudPearls(slot.pearls);

  useLayoutEffect(() => {
    setViewport(buttonRef.current?.closest<HTMLElement>('.viewport-shell') ?? null);
  }, [buttonRef]);

  useEffect(() => {
    if (!readingHost) return;
    const retryArt = () => setArtRevision(n => n + 1);
    window.addEventListener('online', retryArt);
    return () => window.removeEventListener('online', retryArt);
  }, [readingHost]);

  const openDetails = () => {
    // The phone shortcut shares the ribbon's keyboard stop and focus return.
    buttonRef.current?.focus({ preventScroll: true });
    setReadingHost(viewport ?? document.body);
  };

  return (
    <>
      <button
        type="button"
        ref={buttonRef}
        className="v2-ob-party-info v2-ob-party-details"
        aria-label={`查看${playerName}的区服全名，${serverName}，${badgeCount} 徽章，${pearls.exact} 珍珠`}
        aria-haspopup="dialog"
        aria-keyshortcuts="ArrowUp"
        onClick={openDetails}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            returnToRole();
          }
        }}
      >
        <span className={`v2-ob-party-trainer${playerName.length >= 10 ? ' v2-ob-party-trainer--compact' : ''}`}>
          {playerName}
        </span>
        <span className="v2-ob-party-stats">{badgeCount} 徽章 · {pearls.display} 珍珠</span>
        <span className="v2-ob-party-server-link">
          <span className="v2-ob-party-server-name">{serverName}</span>
          <Search size={15} strokeWidth={2.6} aria-hidden="true" />
        </span>
      </button>
      {viewport && createPortal(
        <button
          className="v2-ob-phone-server"
          type="button"
          tabIndex={-1}
          aria-haspopup="dialog"
          onClick={openDetails}
        >
          <SunnyPillBadge><Search size={20} aria-hidden="true" />查看区服</SunnyPillBadge>
        </button>,
        viewport,
      )}
      {readingHost && createPortal(
        <div
          className="v2-ob-server-reader"
          onKeyDown={(event) => {
            // The frame keeps keyboard focus on Close, even in a very short window.
            const body = event.currentTarget.querySelector<HTMLElement>('[data-modal-body]');
            if (!body || body.scrollHeight <= body.clientHeight) return;
            const page = body.clientHeight;
            const distances: Record<string, number> = {
              ArrowUp: -32, ArrowDown: 32, PageUp: -page, PageDown: page,
              Home: -body.scrollHeight, End: body.scrollHeight,
            };
            const delta = distances[event.key];
            if (delta) {
              event.preventDefault();
              body.scrollTop += delta;
            }
          }}
          onLoadCapture={(event) => {
            const target = event.target;
            if (target instanceof HTMLElement && target.tagName === 'IMG') target.dataset.readerReady = '';
          }}
        >
          <V2ModalFrame
            key={artRevision}
            modalId="char_server"
            heading="所在区服"
            width={450}
            height={244}
            onClose={() => setReadingHost(null)}
          >
            <div className="v2-ob-party-server-details">
              <strong>{serverName}</strong>
              <span>{badgeCount} 徽章 · {pearls.exact} 珍珠</span>
            </div>
          </V2ModalFrame>
        </div>,
        readingHost,
      )}
    </>
  );
}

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

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback to hidden textarea when clipboard API is unavailable
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function getPartnerSpriteInfo(slot: SaveSlotSummary): { path: string; level: number } {
  const lead = slot.partyPreview?.find(p => p.uid === slot.followUid) ?? slot.partyPreview?.[0];
  if (lead) {
    return {
      path: getSpriteAssetPath(lead.displaySpeciesId ?? lead.speciesId, Boolean(lead.isShiny)),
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
      />
    </>
  );
};

export const TrainerRegistration: React.FC<{
  draft: NewTrainerDraft;
  onRegister: (draft: NewTrainerDraft) => void;
  onBack: () => void;
}> = ({ draft, onRegister, onBack }) => {
  const [createGender, setCreateGender] = useState(draft.gender);
  const [createName, setCreateName] = useState(draft.playerName);
  const [createError, setCreateError] = useState<string | null>(null);
  const createModalRef = useRef<HTMLDivElement | null>(null);
  useV2FocusTrap(createModalRef, true);
  useV2EscapeHatch('v2-register-back', true, onBack, 58);

  const handleConfirmCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const playerName = createName.replace(/\s+/g, ' ').trim();
    if (!playerName || Array.from(playerName).length > 12) {
      setCreateError('训练师昵称需为 1~12 个字。');
      return;
    }
    onRegister({ playerName, gender: createGender });
  };

  const handleRandomName = useCallback(() => {
    const pool = createGender === 'M' ? RANDOM_NAMES_M : RANDOM_NAMES_F;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    setCreateName(pick);
    setCreateError(null);
  }, [createGender]);

  return (
    <OnboardingHallShell screenId="trainer_register" heading="创建训练师" hideCenterHeading>
      <div
        className="v2-ob-modal-backdrop"
        onClick={onBack}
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
            onClick={onBack}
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
            <h2 className="v2-ob-modal-title">新建训练师</h2>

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

            <form id="v2-trainer-form" className="v2-ob-create-form" onSubmit={handleConfirmCreate}>
              <SculptedInput
                id="v2-create-trainer-name"
                label="训练师昵称"
                helperText="1~12 个字"
                labelSurface="card"
                value={createName}
                onChange={(v) => {
                  setCreateName(v);
                  setCreateError(null);
                }}
                placeholder="输入响亮的冒险昵称"
                maxLength={12}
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
                {createError && <p className="v2-ob-error-line">{createError}</p>}
              </div>
            </form>
          </div>

          <div className="v2-ob-sanctuary-orb-dock v2-ob-sanctuary-orb-dock--modal">
            <SunnyOrbButton
              label="下一步"
              form="v2-trainer-form"
              dataTestId="v2-char-create-confirm"
            />
          </div>
        </div>
      </div>
    </OnboardingHallShell>
  );
};

export const CharSelectV2: React.FC<CharSelectV2Props> = ({
  accountLabel,
  quwanId,
  slots,
  preferredSlot,
  resolveCostume,
  authenticated,
  loadingSlots,
  onEnterSlot,
  onCreateNew,
  onDeleteSlot,
  onSwitchAccount,
  onBack,
  onStageReady,
}) => {
  const hallCtrlRef = useRef<OnboardingHallPixiController | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<0 | 1 | 2>(() =>
    preferredSlot !== null && slots[preferredSlot] ? preferredSlot : slots.find(Boolean)?.slotIndex ?? 0,
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const [deletingSlot, setDeletingSlot] = useState<SaveSlotSummary | null>(null);
  const { busy, runLocked } = useV2ActionLock();
  const [deleteFinished, setDeleteFinished] = useState(false);
  const [deleteError, setDeleteError] = useState<{ message: string; refresh: boolean } | null>(null);
  const deleteModalRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const ribbonInfoRef = useRef<HTMLButtonElement | null>(null);
  const pedestalRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const selectedSlot = slots[selectedIdx];
  const modalOpen = deletingSlot !== null;
  // The next screen reuses the viewport but no longer allows touch scrolling.
  useLayoutEffect(() => {
    const viewport = stageRef.current?.closest<HTMLElement>('.viewport-shell');
    return () => {
      if (viewport) viewport.scrollTop = 0;
    };
  }, []);
  useV2FocusTrap(deleteModalRef, modalOpen);
  useV2EscapeHatch('v2-char-back-esc', true, () => {
    if (busy) return;
    if (modalOpen) setDeletingSlot(null);
    else if (loadError) setLoadError(null);
    // Holding Escape after closing the reader must not leave the hall.
    else if (document.activeElement !== ribbonInfoRef.current) {
      // Leave focus on the departing screen, not on the shared installation guide.
      pedestalRefs.current[selectedIdx]?.focus({ preventScroll: true });
      onBack();
    }
  }, 58);

  const handleFocusPedestal = (idx: 0 | 1 | 2) => {
    if (idx !== selectedIdx && !busy && !modalOpen) {
      hallCtrlRef.current?.sparkleAtPedestal(idx);
      setSelectedIdx(idx);
    }
  };

  const handleEnterDirect = (slot: SaveSlotSummary) => runLocked(async () => {
    if (!authenticated || slots[slot.slotIndex] !== slot) return;
    setLoadError(null);
    try {
      await onEnterSlot(slot);
    } catch (err) {
      setLoadError(isApiError(err) ? err.message : '读取角色失败，请重试');
    }
  });

  // App may resolve without removing a slot if a write binding was invalidated.
  useEffect(() => {
    if (!deleteFinished || !deletingSlot) return;
    setDeleteFinished(false);
    if (slots[deletingSlot.slotIndex]) {
      setDeleteError({ message: '角色资料有变化，请刷新后重新确认。', refresh: true });
    } else {
      setDeletingSlot(null);
    }
  }, [deleteFinished, deletingSlot, slots]);

  const handleConfirmDelete = (slot: SaveSlotSummary) => runLocked(async () => {
    if (!authenticated || slots[slot.slotIndex] !== slot) {
      setDeleteError({ message: '角色资料有变化，请刷新后重新确认。', refresh: true });
      return;
    }
    setDeleteError(null);
    try {
      // Only App may remove the exact summary after a version-checked cloud deletion.
      await onDeleteSlot(slot);
      setDeleteFinished(true);
    } catch (err) {
      setDeleteError({
        message: isApiError(err) ? err.message : '删除角色失败，请稍后重试。',
        refresh: isApiError(err) && [401, 409, 412, 428].includes(err.status),
      });
    }
  });

  const allEmpty = slots.every((s) => s === null);

  const selectedMedallions = selectedSlot
    ? selectedSlot.partyPreview && selectedSlot.partyPreview.length > 0
      ? selectedSlot.partyPreview.slice(0, 4)
      : [{ uid: 'lead', speciesId: selectedSlot.starterId || 'huoxintu', level: 5, isShiny: false }]
    : null;

  const modalOverlays = (
    <>
      {/* Safe 2-Step Sunny Winged Delete Confirmation */}
      {deletingSlot && (
        <div
          className="v2-ob-modal-backdrop"
          onClick={() => {
            if (!busy) setDeletingSlot(null);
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
              disabled={busy}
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
                  disabled={busy}
                  onClick={() => setDeletingSlot(null)}
                  dataAttrs={{ 'data-testid': 'v2-char-delete-cancel' }}
                />
                <ActionPlateButton
                  tone={deleteError?.refresh ? 'gold' : 'crimson'}
                  size="sm"
                  label={deleteError?.refresh ? '刷新页面' : busy ? '删除中…' : '确认删除'}
                  disabled={busy}
                  onClick={() => {
                    // Other tabs may have switched accounts. Recheck both the
                    // account and roster instead of retrying a stale deletion.
                    if (deleteError?.refresh) window.location.reload();
                    else void handleConfirmDelete(deletingSlot);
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
      spotlightSlot={selectedIdx}
      hallControllerRef={hallCtrlRef}
      onStageReady={onStageReady}
      overlay={modalOverlays}
      leftAction={
        <SunnyBackButton
          label="切换账号"
          disabled={busy || modalOpen}
          onClick={() => void runLocked(onSwitchAccount)}
          dataTestId="v2-char-switch-account"
        />
      }
      rightAction={
        <button
          type="button"
          className="v2-ob-copy-id"
          aria-label="复制趣丸号"
          disabled={busy || modalOpen}
          onClick={async () => setCopied(await copyTextToClipboard(quwanId))}
        >
          <SunnyPillBadge dataTestId="v2-char-account-tag">
            {copied ? '趣丸号已复制' : `${accountLabel} · ${quwanId}`}
          </SunnyPillBadge>
        </button>
      }
    >
      <div
        ref={stageRef}
        className="v2-ob-char-stage"
        onKeyDownCapture={(event) => {
          if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
        }}
      >
        {loadError ? (
          <div className="v2-ob-state-center" data-testid="v2-char-error">
            <p className="v2-ob-state-title">{loadError}</p>
            <div className="v2-ob-state-actions">
              {selectedSlot && (
                <ActionPlateButton tone="gold" label="重新读取角色" onClick={() => void handleEnterDirect(selectedSlot)} />
              )}
              <ActionPlateButton tone="bronze" label="返回选角" onClick={() => setLoadError(null)} />
            </div>
          </div>
        ) : loadingSlots || (busy && !modalOpen) ? (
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
                  <TrainerRibbonInfo
                    key={selectedIdx}
                    slot={selectedSlot}
                    buttonRef={ribbonInfoRef}
                    returnToRole={() => pedestalRefs.current[selectedIdx]?.focus()}
                  />
                ) : (
                  <div className="v2-ob-party-info">
                    <span className="v2-ob-party-trainer is-invite">新训练师启程</span>
                    <span className="v2-ob-party-stats">
                      {allEmpty ? '创建首位训练师，前往源深镇领取主宠' : '源深镇三大初始伙伴等待结伴'}
                    </span>
                  </div>
                )}
                {selectedMedallions ? (
                  <div className="v2-ob-party-medallions" aria-label="出战精灵小队">
                    {selectedMedallions.map((mon) => (
                      <span key={mon.uid} className="v2-ob-pet-medallion">
                        <img
                          src={assetUrl('./assets/v2/onboarding/sunny_pet_ring.png')}
                          alt=""
                          className="v2-ob-pet-ring-bg"
                          aria-hidden="true"
                        />
                        <img
                          src={assetUrl(getSpriteAssetPath(mon.displaySpeciesId ?? mon.speciesId, Boolean(mon.isShiny)))}
                          alt=""
                          className="v2-ob-pet-ring-sprite"
                          aria-hidden="true"
                        />
                        <span className="v2-ob-pet-lv">Lv.{mon.level}</span>
                      </span>
                    ))}
                  </div>
                ) : (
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
                  slot?.equippedCostumeId
                    ? resolveCostume(slot.gender === 'F' ? 'girl' : 'boy', slot.equippedCostumeId)
                    : slot?.gender === 'F' ? TRAINER_GIRL_ASSET : TRAINER_BOY_ASSET;
                const partner = slot ? getPartnerSpriteInfo(slot) : null;
                const mapName = slot ? (MAP_NAME_BY_ID[slot.mapId] ?? '源深镇') : '';

                return (
                  <div
                    key={idx}
                    className={`v2-ob-pedestal-col${isSelected ? ' is-selected' : ''}${slot ? ' is-occupied' : ' is-empty'}`}
                    data-testid={`v2-char-slot-${idx}`}
                  >
                    <button
                      type="button"
                      role="option"
                      ref={(el) => { pedestalRefs.current[idx] = el; }}
                      tabIndex={isSelected ? 0 : -1}
                      aria-selected={isSelected}
                      className={`v2-ob-pedestal-trigger j92-role-card csel-gh-slot${slot ? ' is-filled' : ''}`}
                      disabled={modalOpen || busy}
                      onMouseDown={(event) => {
                        // Focusing an empty slot would remove the shortcut and move the target before click.
                        if (event.button === 0 && !slot && selectedSlot) event.preventDefault();
                      }}
                      onFocus={() => handleFocusPedestal(idx)}
                      onKeyDown={(event) => {
                        // One Tab stop for the listbox. Only deliberate navigation changes roles.
                        if (event.key === 'ArrowUp' && slot) {
                          event.preventDefault();
                          ribbonInfoRef.current?.focus();
                        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                          event.preventDefault();
                          pedestalRefs.current[idx + (event.key === 'ArrowLeft' ? -1 : 1)]?.focus();
                        }
                      }}
                      onClick={(event) => {
                        if (slot) return handleFocusPedestal(idx);
                        event.currentTarget.focus({ preventScroll: true });
                        onCreateNew(idx);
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
                      label="进入冒险"
                      className="v2-ob-char-primary-cta"
                      onClick={() => handleEnterDirect(selectedSlot)}
                      dataAttrs={{ 'data-testid': 'v2-char-enter-cta', 'aria-label': '进入冒险' }}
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
                    label="创建新角色"
                    className="v2-ob-char-primary-cta"
                    onClick={() => onCreateNew(selectedIdx)}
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
