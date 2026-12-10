/**
 * Clean-Room V2 1.1 World Map (`world_map`).
 *
 * Thin React shell mounting the PixiJS v8 + GSAP torn-edge parchment archipelago
 * (`worldMapStage.ts`) and rendering ONLY:
 *   - Top-right hand-painted brush `X` close button (+ ESC / backdrop escape hatch)
 *   - Bottom-center slim antique server & current-location ribbon
 *   - Progressive-disclosure anchored parchment note popover on landmark click
 *   - Explicit loading / error-retry / locked-travel / disabled states
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import type { MapId } from '../../data/types.ts';
import { audio } from '../../engine/audio.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import {
  useV2ActionLock,
  useV2EscapeHatch,
  useV2FocusTrap,
} from '../runtime/interactionGuards.ts';
import {
  getV2QualityState,
  subscribeV2Quality,
  type V2QualityState,
} from '../runtime/qualityManager.ts';
import {
  WORLD_MAP_LANDMARKS,
  WORLD_MAP_LANDMARK_BY_ID,
  getLandmarkConciseStatus,
  type WorldMapLandmarkSpec,
} from './worldMapData.ts';
import { mountWorldMapStage, type WorldMapStageController } from './worldMapStage.ts';
import './WorldMapV2.css';

export interface WorldMapV2Props {
  currentMapId: MapId;
  serverLabel: string;
  ownedBadges: readonly string[];
  activeQuestTargetMapId: MapId | null;
  playerGender: 'boy' | 'girl';
  /** When false, player can inspect the entire map freely while fast-travel shows unlock condition. */
  worldMapUnlocked: boolean;
  /** Optional simulated error injection for verification of error-retry state. */
  simulateError?: string | null;
  onTravel: (targetMapId: MapId) => void;
  onClose: () => void;
  onStageReady?: (info: { backend: string; loadedLandmarks: number }) => void;
}

const POPOVER_W = 244;
const POPOVER_H = 166;
const SAFE_LEFT = 54;
const SAFE_RIGHT = 1226;
const SAFE_TOP = 48;
const SAFE_BOTTOM = 650;

function computePopoverCoords(lm: WorldMapLandmarkSpec): { left: number; top: number } {
  const gapX = Math.round(lm.displayWidth * 0.56) + 14;
  // Prefer right side of landmark; flip left if it would touch the right scroll edge
  let left = lm.x + gapX;
  if (left + POPOVER_W > SAFE_RIGHT) {
    left = lm.x - gapX - POPOVER_W;
  }
  left = Math.max(SAFE_LEFT, Math.min(SAFE_RIGHT - POPOVER_W, left));

  let top = lm.y - Math.round(POPOVER_H * 0.62);
  top = Math.max(SAFE_TOP, Math.min(SAFE_BOTTOM - POPOVER_H, top));
  return { left, top };
}

export const WorldMapV2: React.FC<WorldMapV2Props> = ({
  currentMapId,
  serverLabel,
  ownedBadges,
  activeQuestTargetMapId,
  playerGender,
  worldMapUnlocked,
  simulateError = null,
  onTravel,
  onClose,
  onStageReady,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pixiHostRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const veilRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<WorldMapStageController | null>(null);

  const [quality, setQuality] = useState<V2QualityState>(() => getV2QualityState());
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);
  const [selectedMapId, setSelectedMapId] = useState<MapId | null>(null);
  const [closeIconError, setCloseIconError] = useState(false);

  const { busy: traveling, runLocked } = useV2ActionLock();

  useEffect(() => subscribeV2Quality(setQuality), []);

  useEffect(() => {
    stageRef.current?.applyQuality(quality);
  }, [quality]);

  useEffect(() => {
    stageRef.current?.setCurrentMap(currentMapId);
  }, [currentMapId]);

  useEffect(() => {
    stageRef.current?.setQuestTarget(activeQuestTargetMapId);
  }, [activeQuestTargetMapId]);

  useEffect(() => {
    stageRef.current?.setSelectedLandmark(selectedMapId);
  }, [selectedMapId]);

  // Animate anchored parchment popover pop-in when switching selected landmark
  useEffect(() => {
    const el = popoverRef.current;
    if (!el || !selectedMapId) return undefined;
    if (quality.reducedMotionActive) {
      gsap.set(el, { opacity: 1, scale: 1, y: 0 });
      return undefined;
    }
    const tw = gsap.fromTo(
      el,
      { opacity: 0, scale: 0.92, y: 8 },
      { opacity: 1, scale: 1, y: 0, duration: 0.18, ease: 'back.out(1.8)' },
    );
    return () => {
      tw.kill();
    };
  }, [selectedMapId, quality.reducedMotionActive]);

  // Mount PixiJS v8 archipelago stage
  useEffect(() => {
    if (simulateError) {
      setStatus('error');
      setErrorMsg(simulateError);
      return undefined;
    }
    const host = pixiHostRef.current;
    if (!host) return undefined;

    let cancelled = false;
    setStatus('loading');
    setErrorMsg(null);

    const boot = async () => {
      const ctrl = await mountWorldMapStage({
        hostEl: host,
        currentMapId,
        activeQuestTargetMapId,
        playerGender,
        onSelectLandmark: (mapId) => {
          if (!cancelled) setSelectedMapId(mapId);
        },
        onDismissSelection: () => {
          if (!cancelled) setSelectedMapId(null);
        },
        onReady: (info) => {
          if (cancelled) return;
          setStatus('ready');
          onStageReady?.(info);
        },
        onError: (reason) => {
          if (cancelled) return;
          setStatus('error');
          setErrorMsg(reason);
        },
      });
      if (cancelled) {
        ctrl.destroy();
        return;
      }
      stageRef.current = ctrl;
      ctrl.applyQuality(getV2QualityState());
    };

    void boot();

    return () => {
      cancelled = true;
      stageRef.current?.destroy();
      stageRef.current = null;
    };
    // Intentionally remount only on retry, player gender change, or error simulation toggle
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retrySeq, playerGender, simulateError]);

  const handleClose = useCallback(() => {
    stageRef.current?.cancelTravelTransition();
    audio.playSfx('click');
    onClose();
  }, [onClose]);

  // ESC priority: first dismiss open landmark popover; second close entire world map
  useV2EscapeHatch(
    'v2-world-map-popover',
    selectedMapId !== null,
    () => {
      setSelectedMapId(null);
    },
    32,
  );
  useV2EscapeHatch(
    'v2-world-map-root',
    true,
    () => {
      handleClose();
    },
    28,
  );
  useV2FocusTrap(rootRef, status === 'ready');

  const selectedLandmark = selectedMapId ? WORLD_MAP_LANDMARK_BY_ID[selectedMapId] ?? null : null;
  const currentLandmark = WORLD_MAP_LANDMARK_BY_ID[currentMapId] ?? null;

  const popoverCoords = useMemo(
    () => (selectedLandmark ? computePopoverCoords(selectedLandmark) : null),
    [selectedLandmark],
  );

  const selectedStatus = useMemo(
    () => (selectedLandmark ? getLandmarkConciseStatus(selectedLandmark, ownedBadges) : null),
    [selectedLandmark, ownedBadges],
  );

  const handleConfirmTravel = useCallback(
    (targetId: MapId) => {
      void runLocked(async () => {
        if (!worldMapUnlocked || targetId === currentMapId) return;
        audio.playSfx('warp');
        setSelectedMapId(null);

        const veil = veilRef.current;
        if (veil && !quality.reducedMotionActive) {
          gsap.killTweensOf(veil);
          gsap.fromTo(
            veil,
            { opacity: 0 },
            { opacity: 0.72, duration: 0.24, delay: 0.2, ease: 'power2.in' },
          );
        }

        await stageRef.current?.playTravelTransition(targetId);

        if (veil) {
          gsap.to(veil, { opacity: 0, duration: 0.2, ease: 'power2.out' });
        }
        onTravel(targetId);
      });
    },
    [currentMapId, onTravel, quality.reducedMotionActive, runLocked, worldMapUnlocked],
  );

  const closeImgSrc = useMemo(() => assetUrl('./assets/v2/world-map/ui_close_x.png'), []);

  const isSelectedCurrent = selectedLandmark?.id === currentMapId;
  const ctaDisabled = traveling || isSelectedCurrent || !worldMapUnlocked;
  const ctaLabel = traveling
    ? '正在前往…'
    : isSelectedCurrent
      ? '当前在此地'
      : !worldMapUnlocked
        ? '击败胜利道馆后解锁传送'
        : '立刻前往';

  return (
    <div
      ref={rootRef}
      className="v2-wmap-root"
      role="dialog"
      aria-modal="true"
      aria-label="趣丸岛世界大地图"
      data-v2-screen="world_map"
      tabIndex={-1}
      data-v2-autofocus="true"
      onClick={(e) => {
        // Click outside the scroll backdrop closes the map cleanly
        if (e.target === rootRef.current) {
          handleClose();
        }
      }}
    >
      <div ref={pixiHostRef} className="v2-wmap-pixi" />

      {/* Top-right hand-painted brush X escape hatch */}
      <button
        type="button"
        className="v2-wmap-close"
        aria-label="关闭世界地图（ESC）"
        title="关闭世界地图（ESC）"
        onClick={handleClose}
      >
        {!closeIconError ? (
          <img
            src={closeImgSrc}
            alt=""
            className="v2-wmap-close-img"
            onError={() => setCloseIconError(true)}
          />
        ) : (
          <span className="v2-wmap-close-fallback" aria-hidden="true">
            ×
          </span>
        )}
      </button>

      {/* Locked fast-travel subtle notice strip (browsing still unlocked) */}
      {!worldMapUnlocked && status === 'ready' && (
        <div className="v2-wmap-locked-strip" role="status">
          <span>自由传送未解锁 · 击败扇贝镇胜利道馆后开启</span>
        </div>
      )}

      {/* Slim bottom-center server & current location vintage ribbon */}
      <div className="v2-wmap-ribbon" aria-live="polite">
        <span>服务器：{serverLabel}</span>
        <span className="v2-wmap-ribbon-sep">·</span>
        <span className="v2-wmap-ribbon-loc">
          当前位置：{currentLandmark?.shortName ?? currentMapId}
        </span>
      </div>

      {/* Progressive-disclosure anchored parchment popover (only when a landmark is clicked) */}
      {status === 'ready' && selectedLandmark && popoverCoords && selectedStatus && (
        <div
          ref={popoverRef}
          className="v2-wmap-popover"
          style={{ left: popoverCoords.left, top: popoverCoords.top }}
          role="region"
          aria-label={`${selectedLandmark.shortName} 传送确认`}
          data-v2-wmap-popover={selectedLandmark.id}
        >
          <div className="v2-wmap-pop-head">
            <h3 className="v2-wmap-pop-title">{selectedLandmark.shortName}</h3>
            <button
              type="button"
              className="v2-wmap-pop-dismiss"
              aria-label="收起地标卡片"
              onClick={() => setSelectedMapId(null)}
            >
              ×
            </button>
          </div>
          <p className="v2-wmap-pop-sub">{selectedLandmark.subtitle || selectedLandmark.fullName}</p>
          <div
            className={`v2-wmap-pop-status v2-wmap-pop-status--${selectedStatus.tone}`}
          >
            <span className="v2-wmap-pop-dot" aria-hidden="true" />
            <span>{selectedStatus.label}</span>
          </div>
          <button
            type="button"
            className="v2-wmap-pop-cta"
            data-v2-autofocus="true"
            disabled={ctaDisabled}
            onClick={() => handleConfirmTravel(selectedLandmark.id)}
          >
            {ctaLabel}
          </button>
        </div>
      )}

      {/* Keyboard-accessible hidden landmark triggers for full keyboard & AT parity */}
      <div className="v2-wmap-sr-only" role="navigation" aria-label="趣丸岛地标快捷列表">
        {WORLD_MAP_LANDMARKS.map((lm) => (
          <button
            key={lm.id}
            type="button"
            data-v2-landmark-btn={lm.id}
            onClick={() => setSelectedMapId(lm.id)}
          >
            {lm.shortName}
          </button>
        ))}
      </div>

      {/* Loading state */}
      {status === 'loading' && (
        <div className="v2-wmap-state-overlay" role="status" aria-live="polite">
          <div className="v2-wmap-state-card">
            <h3 className="v2-wmap-state-title">正在展开趣丸岛航海图…</h3>
            <p className="v2-wmap-state-msg">载入羊皮纸卷轴与 13 座微缩地标</p>
          </div>
        </div>
      )}

      {/* Error / Retry state */}
      {status === 'error' && (
        <div className="v2-wmap-state-overlay" role="alert">
          <div className="v2-wmap-state-card">
            <h3 className="v2-wmap-state-title">海图载入受阻</h3>
            <p className="v2-wmap-state-msg">{errorMsg ?? '地图资源未能完整加载，请重试。'}</p>
            <button
              type="button"
              className="v2-wmap-pop-cta"
              onClick={() => setRetrySeq((n) => n + 1)}
            >
              重新载入海图
            </button>
          </div>
        </div>
      )}

      <div ref={veilRef} className="v2-wmap-travel-veil" aria-hidden="true" />
    </div>
  );
};
