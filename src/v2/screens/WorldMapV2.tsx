/**
 * Clean-Room V2 1.1 World Map (`world_map`).
 *
 * Thin React shell mounting the PixiJS v8 + GSAP torn-edge parchment archipelago
 * (`worldMapStage.ts`) with:
 *   - Top-right hand-painted brush `X` close button (+ ESC / backdrop escape hatch)
 *   - Bottom-center slim antique server & current-location ribbon
 *   - Non-rectangular hand-painted parchment travel-note card with real scenery window,
 *     gym leader portrait or 3 featured local sprites
 *   - Desktop: hover to preview + arched flight line (A -> B), single click to fly immediately
 *   - Touch: first tap previews with explicit button; second tap or button flies immediately
 *   - All 13 islands freely A -> B reachable once open
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import type { MapId } from '../../data/types.ts';
import { MAPS } from '../../data/world.ts';
import { audio } from '../../engine/audio.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { ActionPlateButton, getSunnyTile9SliceStyle } from '../postbattle/OpticalSprite.tsx';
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
import { IslandChart, MapTabs, type AtlasPage } from '../island/IslandChart.tsx';
import { tourRank } from '../../data/exp1World.ts';
import './WorldMapV2.css';

export interface WorldMapV2Props extends AtlasPage {
  currentMapId: MapId;
  now?:number;
  serverLabel: string;
  ownedBadges: readonly string[];
  activeQuestTargetMapId: MapId | null;
  playerGender: 'boy' | 'girl';
  /** Optional simulated error injection for verification of error-retry state. */
  simulateError?: string | null;
  onTravel: (targetMapId: MapId) => void;
  onClose: () => void;
  onStageReady?: (info: { backend: string; loadedLandmarks: number }) => void;
  onFallbackClassic?: (reason: string) => void;
}

const NOTE_W = 282;
const NOTE_H = 332;
const SAFE_LEFT = 48;
const SAFE_RIGHT = 1232;
const SAFE_TOP = 82;
const SAFE_BOTTOM = 650;

function computeNoteCoords(lm: WorldMapLandmarkSpec): { left: number; top: number } {
  const gapX = Math.round(lm.displayWidth * 0.58) + 18;
  let left = lm.x + gapX;
  if (left + NOTE_W > SAFE_RIGHT) {
    left = lm.x - gapX - NOTE_W;
  }
  left = Math.max(SAFE_LEFT, Math.min(SAFE_RIGHT - NOTE_W, left));

  let top = lm.y - Math.round(NOTE_H * 0.56);
  top = Math.max(SAFE_TOP, Math.min(SAFE_BOTTOM - NOTE_H, top));
  return { left, top };
}

export const WorldMapV2: React.FC<WorldMapV2Props> = ({
  currentMapId,
  tour, changePage, preview,
  now=Date.now(),
  serverLabel,
  ownedBadges,
  activeQuestTargetMapId,
  playerGender,
  simulateError = null,
  onTravel,
  onClose,
  onStageReady,
  onFallbackClassic,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pixiHostRef = useRef<HTMLDivElement | null>(null);
  const noteRef = useRef<HTMLDivElement | null>(null);
  const ribbonRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<WorldMapStageController | null>(null);

  const [quality, setQuality] = useState<V2QualityState>(() => getV2QualityState());
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);
  const [hoveredMapId, setHoveredMapId] = useState<MapId | null>(null);
  const [touchSelectedMapId, setTouchSelectedMapId] = useState<MapId | null>(null);
  const [closeIconError, setCloseIconError] = useState(false);
  const [noteFrameError, setNoteFrameError] = useState(false);
  const [ribbonFrameError, setRibbonFrameError] = useState(false);

  const { busy: traveling, runLocked } = useV2ActionLock();
  const currentMapRef = useRef<MapId>(currentMapId);
  currentMapRef.current = currentMapId;
  const touchSelectedRef = useRef<MapId | null>(touchSelectedMapId);
  touchSelectedRef.current = touchSelectedMapId;

  const activePreviewId = tour ? null : touchSelectedMapId ?? hoveredMapId;
  const isTouchCardInteractive = touchSelectedMapId !== null;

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
    stageRef.current?.setPreviewLandmark(activePreviewId);
  }, [activePreviewId]);

  // Crisp subtle entrance for hand-painted travel-note card
  useEffect(() => {
    const el = noteRef.current;
    if (!el || !activePreviewId) return undefined;
    if (quality.reducedMotionActive) {
      gsap.set(el, { opacity: 1, scale: 1, y: 0 });
      return undefined;
    }
    const tw = gsap.fromTo(
      el,
      { opacity: 0, scale: 0.94, y: 8 },
      { opacity: 1, scale: 1, y: 0, duration: 0.17, ease: 'back.out(1.7)' },
    );
    return () => {
      tw.kill();
    };
  }, [activePreviewId, quality.reducedMotionActive]);

  const executeTravel = useCallback(
    (targetId: MapId) => {
      void runLocked(async () => {
        if (targetId === currentMapRef.current) {
          audio.playSfx('click');
          return;
        }
        audio.playSfx('warp');
        setHoveredMapId(null);
        setTouchSelectedMapId(null);

        // Razor-sharp 1:1 chibi parabolic flight across the archipelago (zero blur / zero milky veil)
        await stageRef.current?.playTravelTransition(targetId);

        onTravel(targetId);

        // Subtle tactile gold pulse on the bottom vintage scroll ribbon upon arrival
        const rib = ribbonRef.current;
        if (rib && !quality.reducedMotionActive) {
          gsap.fromTo(
            rib,
            { scale: 1 },
            { scale: 1.06, duration: 0.14, yoyo: true, repeat: 1, ease: 'power2.out' },
          );
        }
      });
    },
    [onTravel, quality.reducedMotionActive, runLocked],
  );

  const executeTravelRef = useRef(executeTravel);
  executeTravelRef.current = executeTravel;
  const onFallbackClassicRef = useRef(onFallbackClassic);
  onFallbackClassicRef.current = onFallbackClassic;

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
        currentMapId: currentMapRef.current,
        activeQuestTargetMapId,
        playerGender,
        onHoverLandmark: (mapId) => {
          if (cancelled) return;
          setTouchSelectedMapId(null);
          setHoveredMapId(mapId);
        },
        onQuickTravelLandmark: (mapId) => {
          if (cancelled) return;
          executeTravelRef.current(mapId);
        },
        onTouchTapLandmark: (mapId) => {
          if (cancelled) return;
          if (touchSelectedRef.current === mapId && mapId !== currentMapRef.current) {
            executeTravelRef.current(mapId);
          } else {
            setTouchSelectedMapId(mapId);
          }
        },
        onDismissSelection: () => {
          if (!cancelled) {
            setTouchSelectedMapId(null);
            setHoveredMapId(null);
          }
        },
        onReady: (info) => {
          if (cancelled) return;
          setStatus('ready');
          onStageReady?.(info);
        },
        onError: (reason) => {
          if (cancelled) return;
          if (onFallbackClassicRef.current) {
            onFallbackClassicRef.current(reason);
            return;
          }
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retrySeq, playerGender, simulateError]);

  const handleClose = useCallback(() => {
    stageRef.current?.cancelTravelTransition();
    audio.playSfx('click');
    onClose();
  }, [onClose]);

  useV2EscapeHatch(
    'v2-world-map-touch-card',
    !tour && touchSelectedMapId !== null,
    () => {
      setTouchSelectedMapId(null);
    },
    72,
  );
  useV2EscapeHatch(
    'v2-world-map-root',
    true,
    () => {
      handleClose();
    },
    68,
  );
  useV2FocusTrap(rootRef, status === 'ready');

  const previewLandmark = activePreviewId ? WORLD_MAP_LANDMARK_BY_ID[activePreviewId] ?? null : null;
  const currentLandmark = WORLD_MAP_LANDMARK_BY_ID[currentMapId] ?? null;

  const noteCoords = useMemo(
    () => (previewLandmark ? computeNoteCoords(previewLandmark) : null),
    [previewLandmark],
  );

  const previewStatus = useMemo(
    () => (previewLandmark ? getLandmarkConciseStatus(previewLandmark, ownedBadges) : null),
    [previewLandmark, ownedBadges],
  );

  const closeImgSrc = useMemo(() => assetUrl('./assets/v2/overworld/btn_close_round.png'), []);
  const noteFrameSrc = useMemo(() => assetUrl('./assets/v2/world-map/popover_frame.png'), []);
  const ribbonFrameSrc = useMemo(() => assetUrl('./assets/v2/overworld/sunny_quest_pill.png'), []);

  const isPreviewCurrent = previewLandmark?.id === currentMapId;

  return (
    <div
      ref={rootRef}
      className="v2-wmap-root"
      role="dialog"
      aria-modal="true"
      aria-label="世界地图"
      data-v2-screen="world_map"
      onClick={(e) => {
        if (e.target === rootRef.current) {
          handleClose();
        }
      }}
    >
      <span className="v2-wmap-sr-only" tabIndex={-1} data-v2-autofocus="true" />
      {/* Proportionally safe-fitted parchment scroll stage (all 4 torn edges & compass rose 100% intact on 16:10 & 21:9!) */}
      <div className="v2-wmap-scroll-stage">
        {/* Seamless parchment scroll underlay — prevents any black-box loading flash before PixiJS first frame */}
        {status !== 'error' && (
          <img
            src={assetUrl('./assets/v2/world-map/scroll_base.png')}
            alt=""
            className="v2-wmap-underlay"
            aria-hidden="true"
          />
        )}
        <div
          ref={pixiHostRef}
          aria-hidden={tour}
          style={{ visibility: tour ? "hidden" : undefined }}
          className={`v2-wmap-pixi${status === 'ready' ? ' v2-wmap-pixi--ready' : ''}`}
        />

        <MapTabs badges={ownedBadges} tour={tour} changePage={next=>{
          setTouchSelectedMapId(null);
          setHoveredMapId(null);
          changePage(next);
        }}/>
        {tour && <IslandChart current={currentMapId} badges={ownedBadges} now={now}
          preview={preview} travel={onTravel} close={handleClose}/>}
        {/* Top-right hand-painted sunlit round close escape hatch */}
        <button
          type="button"
          className="v2-wmap-close"
          aria-label="关闭世界地图（ESC）"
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

        {/* Bottom-center sunlit cream location ribbon */}
        <div
          ref={ribbonRef}
          hidden={tour && tourRank(ownedBadges)<5}
          style={tour && tourRank(ownedBadges)<5 ? {display:'none'} : undefined}
          className={`v2-wmap-ribbon${ribbonFrameError ? ' v2-wmap-ribbon--fallback' : ''}`}
          aria-live="polite"
        >
          {!ribbonFrameError && (
            <img
              src={ribbonFrameSrc}
              alt=""
              className="v2-wmap-ribbon-bg"
              onError={() => setRibbonFrameError(true)}
            />
          )}
          <span className="v2-wmap-ribbon-content">
            <span>服务器：{serverLabel}</span>
            <span className="v2-wmap-ribbon-sep">·</span>
            <span className="v2-wmap-ribbon-loc">
              当前位置：{currentLandmark?.shortName ?? MAPS[currentMapId]?.name ?? currentMapId}
            </span>
          </span>
        </div>

        {/* Hand-painted parchment travel-note preview card (hover on desktop, tap on touch) */}
        {!tour && status === 'ready' && previewLandmark && noteCoords && previewStatus && (
          <div
            ref={noteRef}
            className={`v2-wmap-note${isTouchCardInteractive || previewLandmark.gymMapId ? ' v2-wmap-note--interactive' : ''}${noteFrameError ? ' v2-wmap-note--fallback' : ''}`}
            style={{ left: noteCoords.left, top: noteCoords.top }}
            role="region"
            aria-label={`${previewLandmark.shortName} 地标预览`}
            data-v2-wmap-popover={previewLandmark.id}
            onMouseEnter={() => {
              if (!isTouchCardInteractive && previewLandmark.gymMapId) {
                setHoveredMapId(previewLandmark.id);
              }
            }}
            onMouseLeave={() => {
              if (!isTouchCardInteractive) {
                setHoveredMapId(null);
              }
            }}
          >
            {!noteFrameError && (
              <img
                src={noteFrameSrc}
                alt=""
                className="v2-wmap-note-bg"
                onError={() => setNoteFrameError(true)}
              />
            )}

            <div className="v2-wmap-note-body">
              {/* Real miniature map scenery window */}
              <div className="v2-wmap-scenery-wrap">
                <img
                  src={assetUrl(previewLandmark.sceneryPath)}
                  alt={previewLandmark.shortName}
                  className="v2-wmap-scenery-img"
                />
                {isTouchCardInteractive && (
                  <button
                    type="button"
                    className="v2-wmap-note-dismiss"
                    aria-label="收起地标卡片"
                    onClick={() => setTouchSelectedMapId(null)}
                  >
                    ×
                  </button>
                )}
                <div className="v2-wmap-scenery-scrim">
                  <h3 className="v2-wmap-note-title">{previewLandmark.shortName}</h3>
                  {isPreviewCurrent && <span className="v2-wmap-here-tag">当前位置</span>}
                </div>
              </div>

              <p className="v2-wmap-note-sub">
                {previewLandmark.subtitle || previewLandmark.fullName}
              </p>

              {/* Concise status badge */}
              <div className={`v2-wmap-status-line v2-wmap-status-line--${previewStatus.tone}`}>
                <span className="v2-wmap-status-dot" aria-hidden="true" />
                <span>{previewStatus.label}</span>
              </div>

              {/* Visual showcase strip: Gym leader portrait + signature sprites, OR 3 featured wild/NPCs */}
              <div className="v2-wmap-showcase">
                {previewLandmark.gymLeader ? (
                  <>
                    <div className="v2-wmap-leader-box">
                      <div className="v2-wmap-leader-avatar">
                        <img
                          src={assetUrl(previewLandmark.gymLeader.portraitPath)}
                          alt={previewLandmark.gymLeader.name}
                          className="v2-wmap-leader-img"
                        />
                      </div>
                      <div className="v2-wmap-leader-meta">
                        <span className="v2-wmap-leader-role">道馆馆主</span>
                        <span className="v2-wmap-leader-name">{previewLandmark.gymLeader.name}</span>
                      </div>
                    </div>
                    <div className="v2-wmap-mini-pair">
                      {previewLandmark.featuredVisuals.slice(0, 2).map((item) => (
                        <div
                          key={item.label}
                          className="v2-wmap-sprite-well v2-wmap-sprite-well--compact"
                          aria-label={item.label}
                        >
                          <img
                            src={assetUrl(item.imgPath)}
                            alt={item.label}
                            className="v2-wmap-sprite-img"
                          />
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  previewLandmark.featuredVisuals.slice(0, 3).map((item) => {
                    const isNpc = item.imgPath.includes('/npcs/') || item.imgPath.includes('/npc_');
                    return (
                      <div key={item.label} className="v2-wmap-sprite-chip">
                        <div className="v2-wmap-sprite-well">
                          <img
                            src={assetUrl(item.imgPath)}
                            alt={item.label}
                            className={`v2-wmap-sprite-img${isNpc ? ' v2-wmap-sprite-img--npc' : ''}`}
                          />
                        </div>
                        <span className="v2-wmap-sprite-name">{item.label}</span>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Footer: direct Gym interior warp when available, plus touch-mode travel CTA */}
              {(isTouchCardInteractive || previewLandmark.gymMapId) && (
                <div className="v2-wmap-touch-cta-wrap">
                  {isTouchCardInteractive && (
                    <ActionPlateButton
                      tone={isPreviewCurrent ? 'bronze' : 'gold'}
                      size="sm"
                      label={traveling ? '正在出发…' : isPreviewCurrent ? '当前在此地' : '立刻前往'}
                      disabled={traveling || isPreviewCurrent}
                      className="v2-wmap-touch-cta-btn"
                      onClick={() => executeTravel(previewLandmark.id)}
                    />
                  )}
                  {previewLandmark.gymMapId && (
                    <ActionPlateButton
                      tone="sapphire"
                      size="sm"
                      label={`直达${MAPS[previewLandmark.gymMapId]?.name ?? '道馆'}`}
                      disabled={traveling || currentMapId === previewLandmark.gymMapId}
                      className="v2-wmap-touch-cta-btn"
                      onClick={() => {
                        if (previewLandmark.gymMapId) {
                          setHoveredMapId(null);
                          setTouchSelectedMapId(null);
                          audio.playSfx('warp');
                          onTravel(previewLandmark.gymMapId);
                        }
                      }}
                    />
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Keyboard-accessible hidden landmark triggers for full keyboard & AT parity */}
      {!tour && <div className="v2-wmap-sr-only" role="navigation" aria-label="趣丸岛地标快捷列表">
        {WORLD_MAP_LANDMARKS.map((lm) => (
          <button
            key={lm.id}
            type="button"
            data-v2-landmark-btn={lm.id}
            onFocus={() => setHoveredMapId(lm.id)}
            onBlur={() => setHoveredMapId(null)}
            onClick={() => executeTravel(lm.id)}
          >
            前往 {lm.shortName}
          </button>
        ))}
      </div>}

      {/* Error / Retry state (never flashes a loading rectangle during normal transitions) */}
      {status === 'error' && (
        <div className="v2-wmap-state-overlay" role="alert">
          <div className="v2-wmap-state-card" style={getSunnyTile9SliceStyle(18, 16)}>
            <h3 className="v2-wmap-state-title">海图载入受阻</h3>
            <p className="v2-wmap-state-msg">{errorMsg ?? '地图资源未能完整加载，请重试。'}</p>
            <ActionPlateButton
              tone="gold"
              size="sm"
              label="重新载入海图"
              onClick={() => setRetrySeq((n) => n + 1)}
            />
          </div>
        </div>
      )}

    </div>
  );
};
