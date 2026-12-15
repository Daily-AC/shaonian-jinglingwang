/**
 * PixiJS v8 + GSAP World Map Stage Engine (V2 1.1 `world_map`).
 *
 * Layered visual architecture:
 *   L0: Soft parchment drop shadow beneath jagged scroll silhouette
 *   L1: Torn-edge nautical parchment scroll with clean Quwan Archipelago terrain
 *   L2: Ambient sea glints & soft drifting cloud shadows (tier-aware, honors reduced-motion)
 *   L3: Dynamic arched golden-ink dotted flight trajectory (ONLY drawn from currentMap -> hoveredMap!)
 *   L4: 13 independent transparent miniature landmark PNGs with base-anchor contact shadows,
 *       GSAP hover lift/pop, warm rim glow, quest beacon, and hand-lettered code-native nameplates
 *   L5: Chibi player avatar pin bobbing gently above current map landmark
 *   L6: GSAP camera zoom-to-landmark + golden flight spark along the arched trajectory
 */

import gsap from 'gsap';
import {
  Container,
  Graphics,
  Sprite,
  Text,
  TextStyle,
  Circle,
  type Application,
  type Texture,
} from 'pixi.js';
import type { MapId } from '../../data/types.ts';
import { audio } from '../../engine/audio.ts';
import { createV2PixiStage, loadV2Texture, type V2PixiStageHandle } from '../runtime/pixiApp.ts';
import { createV2Timeline, getV2QualityState, type V2QualityState } from '../runtime/qualityManager.ts';
import rawLandmarkAnchors from '../data/worldMapLandmarks.json';
import {
  WORLD_MAP_LANDMARKS,
  type WorldMapLandmarkSpec,
} from './worldMapData.ts';

interface LandmarkAnchorMeta {
  w: number;
  h: number;
  baseX: number;
  baseY: number;
  optX: number;
  optY: number;
}

const LANDMARK_ANCHORS = rawLandmarkAnchors as Record<string, LandmarkAnchorMeta>;

const STAGE_W = 1280;
const STAGE_H = 720;

export interface WorldMapStageProps {
  hostEl: HTMLElement;
  currentMapId: MapId;
  activeQuestTargetMapId: MapId | null;
  playerGender: 'boy' | 'girl';
  onHoverLandmark: (mapId: MapId | null) => void;
  onQuickTravelLandmark: (mapId: MapId) => void;
  onTouchTapLandmark: (mapId: MapId) => void;
  onDismissSelection: () => void;
  onReady: (info: { backend: string; loadedLandmarks: number }) => void;
  onError: (reason: string) => void;
}

export interface WorldMapStageController {
  setPreviewLandmark: (mapId: MapId | null) => void;
  setCurrentMap: (mapId: MapId) => void;
  setQuestTarget: (mapId: MapId | null) => void;
  applyQuality: (q: V2QualityState) => void;
  playTravelTransition: (targetMapId: MapId) => Promise<void>;
  cancelTravelTransition: () => void;
  getDiagnostics: () => {
    backend: string;
    loadedLandmarks: number;
    previewMapId: MapId | null;
    currentMapId: MapId;
  };
  destroy: () => void;
}

interface LandmarkRuntimeNode {
  spec: WorldMapLandmarkSpec;
  root: Container;
  visualGroup: Container;
  sprite: Sprite;
  shadow: Graphics;
  glowRing: Graphics;
  questHalo: Graphics;
  labelPill: Graphics;
  labelPillW: number;
  label: Text;
  baseScale: number;
  hoverTween: gsap.core.Tween | null;
  zoomTween: gsap.core.Tween | null;
  shadowTween: gsap.core.Tween | null;
  glowTween: gsap.core.Tween | null;
}

function quadPoint(
  t: number,
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
): { x: number; y: number } {
  const mt = 1 - t;
  return {
    x: mt * mt * x0 + 2 * mt * t * cx + t * t * x1,
    y: mt * mt * y0 + 2 * mt * t * cy + t * t * y1,
  };
}

function computeFlightArc(
  from: WorldMapLandmarkSpec,
  to: WorldMapLandmarkSpec,
): { x0: number; y0: number; cx: number; cy: number; x1: number; y1: number; dist: number } {
  const x0 = from.x;
  const y0 = from.y - 12;
  const x1 = to.x;
  const y1 = to.y - 12;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  const lift = Math.max(36, Math.min(110, dist * 0.24));
  const cx = (x0 + x1) * 0.5;
  const cy = Math.min(y0, y1) - lift;
  return { x0, y0, cx, cy, x1, y1, dist };
}

/**
 * Pre-warm the World Map parchment scroll, hero avatar, and all 13 landmark textures
 * into the shared PixiJS texture cache so opening the World Map is instant with zero flash.
 */
export async function prewarmWorldMapTextures(
  playerGender: 'boy' | 'girl' = 'boy',
): Promise<void> {
  const avatarPath =
    playerGender === 'girl'
      ? './assets/v2/onboarding/trainer_girl_v2.png'
      : './assets/v2/onboarding/trainer_boy_v2.png';
  await Promise.all([
    loadV2Texture('./assets/v2/world-map/scroll_base.png'),
    loadV2Texture(avatarPath),
    ...WORLD_MAP_LANDMARKS.map((lm) => loadV2Texture(lm.assetPath)),
  ]);
}

export async function mountWorldMapStage(
  props: WorldMapStageProps,
): Promise<WorldMapStageController> {
  let destroyed = false;
  let previewMapId: MapId | null = null;
  let currentMapId: MapId = props.currentMapId;
  let questTargetMapId: MapId | null = props.activeQuestTargetMapId;
  let qualityState: V2QualityState = getV2QualityState();
  let travelTimeline: gsap.core.Timeline | null = null;
  let introTimeline: gsap.core.Timeline | null = null;
  let arcFadeTween: gsap.core.Tween | null = null;
  const ambientTimelines: gsap.core.Timeline[] = [];

  const stageHandle: V2PixiStageHandle = await createV2PixiStage(props.hostEl, {
    width: STAGE_W,
    height: STAGE_H,
    backgroundAlpha: 0,
  });

  if (destroyed) {
    stageHandle.destroy();
    return createNoopController(currentMapId);
  }

  const app: Application | null = stageHandle.app;
  if (!app) {
    props.onError('无法初始化图形渲染上下文，请检查浏览器硬件加速或点击重试。');
    return createNoopController(currentMapId);
  }

  const worldCamera = new Container();
  worldCamera.position.set(STAGE_W / 2, STAGE_H / 2);
  worldCamera.pivot.set(STAGE_W / 2, STAGE_H / 2);
  app.stage.addChild(worldCamera);

  const avatarPath =
    props.playerGender === 'girl'
      ? './assets/v2/onboarding/trainer_girl_v2.png'
      : './assets/v2/onboarding/trainer_boy_v2.png';

  const [scrollTex, avatarTex, ...landmarkTextures] = await Promise.all([
    loadV2Texture('./assets/v2/world-map/scroll_base.png'),
    loadV2Texture(avatarPath),
    ...WORLD_MAP_LANDMARKS.map((lm) => loadV2Texture(lm.assetPath)),
  ]);

  if (destroyed) {
    stageHandle.destroy();
    return createNoopController(currentMapId);
  }

  if (!scrollTex) {
    props.onError('世界地图卷轴底图载入失败，请检查网络后重试。');
    stageHandle.destroy();
    return createNoopController(currentMapId);
  }

  const loadedLandmarks = landmarkTextures.filter(Boolean).length;

  // L0: Soft warm sky-tinted scroll drop-shadow
  const scrollShadow = new Graphics();
  scrollShadow.roundRect(38, 28, STAGE_W - 76, STAGE_H - 52, 26).fill({
    color: 0x16426e,
    alpha: 0.24,
  });
  worldCamera.addChild(scrollShadow);

  // L1: Clean torn-edge parchment scroll with natural Quwan Archipelago terrain
  const scrollSprite = new Sprite(scrollTex);
  scrollSprite.position.set(0, 0);
  scrollSprite.width = STAGE_W;
  scrollSprite.height = STAGE_H;
  scrollSprite.eventMode = 'static';
  scrollSprite.on('pointertap', () => {
    if (previewMapId !== null) {
      props.onDismissSelection();
    }
  });
  worldCamera.addChild(scrollSprite);

  // L2: Subtle atmospheric sea shimmer + slow drifting clouds (strictly clipped to inner parchment)
  const ambienceLayer = new Container();
  const ambienceMask = new Graphics();
  ambienceMask.roundRect(42, 34, STAGE_W - 84, STAGE_H - 68, 22).fill(0xffffff);
  worldCamera.addChild(ambienceMask);
  ambienceLayer.mask = ambienceMask;
  worldCamera.addChild(ambienceLayer);

  const seaGlints: Array<{ g: Graphics; baseAlpha: number; phase: number; speed: number }> = [];
  const glintCoords: ReadonlyArray<[number, number, number]> = [
    [138, 228, 26],
    [186, 304, 18],
    [1086, 294, 30],
    [1132, 372, 22],
    [1108, 594, 28],
    [876, 616, 24],
    [608, 636, 22],
    [438, 612, 20],
    [640, 152, 22],
    [958, 128, 24],
  ];
  for (let i = 0; i < glintCoords.length; i += 1) {
    const [gx, gy, len] = glintCoords[i]!;
    const g = new Graphics();
    g.moveTo(-len / 2, 0)
      .quadraticCurveTo(0, -3.5, len / 2, 0)
      .stroke({ width: 2.2, color: 0xe6fbff, alpha: 0.9, cap: 'round' });
    g.position.set(gx, gy);
    g.alpha = 0.25;
    ambienceLayer.addChild(g);
    seaGlints.push({ g, baseAlpha: 0.42, phase: i * 0.72, speed: 1.4 + (i % 3) * 0.35 });
  }

  const clouds: Array<{ g: Graphics; speed: number; baseY: number; amp: number; phase: number }> = [];
  const cloudSpecs: ReadonlyArray<[number, number, number, number]> = [
    [220, 150, 1.0, 9.5],
    [760, 118, 0.85, 7.2],
    [920, 392, 0.92, 8.4],
  ];
  for (let i = 0; i < cloudSpecs.length; i += 1) {
    const [cx, cy, sc, spd] = cloudSpecs[i]!;
    const c = new Graphics();
    c.ellipse(0, 0, 56 * sc, 18 * sc).fill({ color: 0xffffff, alpha: 0.22 });
    c.ellipse(-26 * sc, 5 * sc, 34 * sc, 13 * sc).fill({ color: 0xffffff, alpha: 0.18 });
    c.ellipse(30 * sc, 4 * sc, 36 * sc, 14 * sc).fill({ color: 0xffffff, alpha: 0.18 });
    c.position.set(cx, cy);
    ambienceLayer.addChild(c);
    clouds.push({ g: c, speed: spd, baseY: cy, amp: 4, phase: i * 2.1 });
  }

  // L4: 13 Independent Miniature Landmarks sorted by ground Y (natural painter's overlap)
  const landmarkLayer = new Container();
  worldCamera.addChild(landmarkLayer);
  const landmarkNodes = new Map<MapId, LandmarkRuntimeNode>();

  const labelStyleDefault = new TextStyle({
    fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
    fontSize: 14.5,
    fontWeight: '900',
    fill: '#3E1F0D',
  });

  const labelStyleHover = new TextStyle({
    fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
    fontSize: 15,
    fontWeight: '900',
    fill: '#FFFDF5',
    dropShadow: {
      color: '#5C2204',
      alpha: 0.65,
      blur: 2,
      distance: 1,
      angle: Math.PI / 2,
    },
  });

  const drawLabelPill = (g: Graphics, pillW: number, hovered: boolean) => {
    g.clear();
    const pillH = 24;
    g.roundRect(-pillW / 2, 7, pillW, pillH, 12)
      .fill({ color: hovered ? 0xe57c16 : 0xfff8e6, alpha: 0.96 })
      .stroke({ width: 2, color: hovered ? 0xffe47a : 0xc98b32, alpha: 0.98 });
  };

  const sortedSpecs = [...WORLD_MAP_LANDMARKS].sort((a, b) => a.y - b.y);
  const texById = new Map<MapId, Texture | null>();
  WORLD_MAP_LANDMARKS.forEach((lm, idx) => {
    texById.set(lm.id, landmarkTextures[idx] ?? null);
  });

  for (const spec of sortedSpecs) {
    const tex = texById.get(spec.id);
    if (!tex) continue;

    const anchorMeta = LANDMARK_ANCHORS[spec.id] ?? {
      w: tex.width,
      h: tex.height,
      baseX: 0.5,
      baseY: 0.88,
      optX: 0.5,
      optY: 0.5,
    };

    const root = new Container();
    root.position.set(spec.x, spec.y);
    root.eventMode = 'static';
    root.cursor = 'pointer';
    root.hitArea = new Circle(0, -spec.displayWidth * 0.28, Math.max(46, spec.displayWidth * 0.48));
    landmarkLayer.addChild(root);

    const shadow = new Graphics();
    const shadowRx = Math.round(spec.displayWidth * 0.42);
    const shadowRy = Math.round(spec.displayWidth * 0.14);
    shadow.ellipse(0, 2, shadowRx, shadowRy).fill({ color: 0x1e1105, alpha: 0.34 });
    root.addChild(shadow);

    const glowRing = new Graphics();
    glowRing
      .ellipse(0, 2, shadowRx + 11, shadowRy + 5)
      .fill({ color: 0xffe066, alpha: 0.3 })
      .stroke({ width: 2.5, color: 0xfff3b0, alpha: 0.95 });
    glowRing.alpha = 0;
    root.addChild(glowRing);

    const questHalo = new Graphics();
    questHalo
      .ellipse(0, 2, shadowRx + 14, shadowRy + 7)
      .fill({ color: 0xffd166, alpha: 0.22 })
      .stroke({ width: 2.5, color: 0xffc83d, alpha: 0.92 });
    questHalo.visible = spec.id === questTargetMapId;
    root.addChild(questHalo);

    const visualGroup = new Container();
    root.addChild(visualGroup);

    const sprite = new Sprite(tex);
    sprite.anchor.set(anchorMeta.baseX, anchorMeta.baseY);
    const baseScale = spec.displayWidth / Math.max(1, tex.width);
    sprite.scale.set(baseScale);
    visualGroup.addChild(sprite);

    const label = new Text({
      text: spec.shortName,
      style: labelStyleDefault,
    });
    label.anchor.set(0.5, 0.5);
    label.position.set(0, 19);

    const labelPillW = Math.max(66, Math.round(label.width + 20));
    const labelPill = new Graphics();
    drawLabelPill(labelPill, labelPillW, false);
    root.addChild(labelPill);
    root.addChild(label);

    const node: LandmarkRuntimeNode = {
      spec,
      root,
      visualGroup,
      sprite,
      shadow,
      glowRing,
      questHalo,
      labelPill,
      labelPillW,
      label,
      baseScale,
      hoverTween: null,
      zoomTween: null,
      shadowTween: null,
      glowTween: null,
    };
    landmarkNodes.set(spec.id, node);

    root.on('pointerover', (e) => {
      if (e.pointerType === 'touch') return;
      audio.playSfx('hover');
      props.onHoverLandmark(spec.id);
    });
    root.on('pointerout', (e) => {
      if (e.pointerType === 'touch') return;
      props.onHoverLandmark(null);
    });
    root.on('pointertap', (e) => {
      e.stopPropagation();
      if (e.pointerType === 'touch') {
        audio.playSfx('click');
        props.onTouchTapLandmark(spec.id);
      } else {
        props.onQuickTravelLandmark(spec.id);
      }
    });
  }

  // L3 (drawn cleanly OVER landmarks so the arched dotted flight path reads clearly from A -> B!)
  const flightArcLayer = new Container();
  flightArcLayer.alpha = 0;
  worldCamera.addChild(flightArcLayer);
  const flightArcGfx = new Graphics();
  flightArcLayer.addChild(flightArcGfx);
  const flightArcBead = new Graphics();
  flightArcBead.circle(0, 0, 5).fill(0xfff8c8).stroke({ width: 1.8, color: 0x4a2407 });
  flightArcBead.circle(0, 0, 10).fill({ color: 0xffd54f, alpha: 0.32 });
  flightArcLayer.addChild(flightArcBead);

  let activeArc: ReturnType<typeof computeFlightArc> | null = null;
  let arcBeadPhase = 0;

  const redrawFlightArc = (targetId: MapId | null) => {
    flightArcGfx.clear();
    arcFadeTween?.kill();

    if (!targetId || targetId === currentMapId) {
      activeArc = null;
      flightArcBead.visible = false;
      arcFadeTween = gsap.to(flightArcLayer, {
        alpha: 0,
        duration: qualityState.reducedMotionActive ? 0.01 : 0.14,
        ease: 'power2.out',
      });
      return;
    }

    const fromNode = landmarkNodes.get(currentMapId);
    const toNode = landmarkNodes.get(targetId);
    if (!fromNode || !toNode) {
      activeArc = null;
      flightArcLayer.alpha = 0;
      return;
    }

    const arc = computeFlightArc(fromNode.spec, toNode.spec);
    activeArc = arc;
    arcBeadPhase = 0;

    // Sample evenly spaced nautical dashes along the quadratic flight arc
    const dotCount = Math.max(9, Math.min(28, Math.round(arc.dist / 22)));
    for (let i = 1; i < dotCount; i += 1) {
      const t = i / dotCount;
      const pt = quadPoint(t, arc.x0, arc.y0, arc.cx, arc.cy, arc.x1, arc.y1);
      // Warm cream-gold dot ringed in dark antique espresso ink so it reads crisply over both grass and sea
      flightArcGfx
        .circle(pt.x, pt.y, 4.2)
        .fill(0xffe885)
        .stroke({ width: 2, color: 0x3f1e07, alpha: 0.92 });
    }

    // Small directional chevron near destination end (t=0.92 -> 0.98)
    const pPrev = quadPoint(0.9, arc.x0, arc.y0, arc.cx, arc.cy, arc.x1, arc.y1);
    const pTip = quadPoint(0.97, arc.x0, arc.y0, arc.cx, arc.cy, arc.x1, arc.y1);
    const ang = Math.atan2(pTip.y - pPrev.y, pTip.x - pPrev.x);
    const headLen = 11;
    const leftX = pTip.x - headLen * Math.cos(ang - 0.48);
    const leftY = pTip.y - headLen * Math.sin(ang - 0.48);
    const rightX = pTip.x - headLen * Math.cos(ang + 0.48);
    const rightY = pTip.y - headLen * Math.sin(ang + 0.48);
    flightArcGfx
      .moveTo(leftX, leftY)
      .lineTo(pTip.x, pTip.y)
      .lineTo(rightX, rightY)
      .stroke({ width: 5.5, color: 0x3f1e07, cap: 'round', join: 'round' });
    flightArcGfx
      .moveTo(leftX, leftY)
      .lineTo(pTip.x, pTip.y)
      .lineTo(rightX, rightY)
      .stroke({ width: 2.6, color: 0xffe885, cap: 'round', join: 'round' });

    flightArcBead.visible = !qualityState.reducedMotionActive && qualityState.tier !== 'low';
    arcFadeTween = gsap.to(flightArcLayer, {
      alpha: 1,
      duration: qualityState.reducedMotionActive ? 0.01 : 0.18,
      ease: 'power2.out',
    });
  };

  // Apply hover/preview highlight smoothly to whichever landmark is active
  const syncLandmarkHighlight = (nextPreviewId: MapId | null) => {
    for (const [id, node] of landmarkNodes.entries()) {
      const highlighted = id === nextPreviewId;
      node.hoverTween?.kill();
      node.zoomTween?.kill();
      node.shadowTween?.kill();
      node.glowTween?.kill();
      const dur = qualityState.reducedMotionActive ? 0.01 : highlighted ? 0.2 : 0.16;

      if (highlighted) {
        landmarkLayer.setChildIndex(node.root, landmarkLayer.children.length - 1);
        node.label.style = labelStyleHover;
        drawLabelPill(node.labelPill, node.labelPillW, true);
        node.hoverTween = gsap.to(node.visualGroup, {
          y: -7,
          duration: dur,
          ease: 'back.out(2.1)',
        });
        node.zoomTween = gsap.to(node.sprite.scale, {
          x: node.baseScale * 1.12,
          y: node.baseScale * 1.12,
          duration: dur,
          ease: 'back.out(2.1)',
          overwrite: 'auto',
        });
        node.shadowTween = gsap.to(node.shadow.scale, {
          x: 1.14,
          y: 1.14,
          duration: dur,
          ease: 'power2.out',
        });
        node.glowTween = gsap.to(node.glowRing, { alpha: 1, duration: dur, ease: 'power2.out' });
      } else {
        node.label.style = labelStyleDefault;
        drawLabelPill(node.labelPill, node.labelPillW, false);
        node.hoverTween = gsap.to(node.visualGroup, {
          y: 0,
          duration: dur,
          ease: 'power2.out',
        });
        node.zoomTween = gsap.to(node.sprite.scale, {
          x: node.baseScale,
          y: node.baseScale,
          duration: dur,
          ease: 'power2.out',
          overwrite: 'auto',
        });
        node.shadowTween = gsap.to(node.shadow.scale, {
          x: 1,
          y: 1,
          duration: dur,
          ease: 'power2.out',
        });
        node.glowTween = gsap.to(node.glowRing, { alpha: 0, duration: dur, ease: 'power2.out' });
      }
    }
    redrawFlightArc(nextPreviewId);
  };

  // L5: Compact Sunlit Circular Medallion Trainer Pin (never hides landmark buildings!)
  const playerPin = new Container();
  worldCamera.addChild(playerPin);

  const pinLocatorRing = new Graphics();
  pinLocatorRing
    .ellipse(0, 0, 16, 6)
    .fill({ color: 0x38bdf8, alpha: 0.34 })
    .stroke({ width: 2.2, color: 0xfff5c2, alpha: 0.96 });
  playerPin.addChild(pinLocatorRing);

  const pinAvatarWrap = new Container();
  playerPin.addChild(pinAvatarWrap);

  const pinCenterY = -28;
  const pinRadius = 18;
  const pinBack = new Graphics();
  // Pointer stem pointing neatly down to the locator ring
  pinBack
    .moveTo(-6, pinCenterY + pinRadius - 2)
    .lineTo(0, -3)
    .lineTo(6, pinCenterY + pinRadius - 2)
    .closePath()
    .fill(0xe0901e)
    .stroke({ width: 1.8, color: 0x3e1f0d, join: 'round' });
  // Cream-gold medallion disk
  pinBack
    .circle(0, pinCenterY, pinRadius + 2.5)
    .fill(0xfff7e2)
    .stroke({ width: 3, color: 0xe0901e });
  pinBack.circle(0, pinCenterY, pinRadius + 4.2).stroke({ width: 1.5, color: 0x3e1f0d, alpha: 0.85 });
  pinAvatarWrap.addChild(pinBack);

  if (avatarTex) {
    const maskGfx = new Graphics();
    maskGfx.circle(0, pinCenterY, pinRadius - 0.5).fill(0xffffff);
    pinAvatarWrap.addChild(maskGfx);

    const avSprite = new Sprite(avatarTex);
    // 480x480 V2 trainer sprites have head/face centered around (0.50, 0.27)
    avSprite.anchor.set(0.5, 0.27);
    avSprite.position.set(0, pinCenterY);
    const faceScale = (pinRadius * 2.25) / 220;
    avSprite.scale.set(faceScale);
    avSprite.mask = maskGfx;
    pinAvatarWrap.addChild(avSprite);
  } else {
    const fallbackPin = new Graphics();
    fallbackPin.circle(0, pinCenterY, 11).fill(0xfacc15).stroke({ width: 2, color: 0x3b1e08 });
    pinAvatarWrap.addChild(fallbackPin);
  }

  let pinMoveTween: gsap.core.Tween | null = null;
  const positionPlayerPin = (mapId: MapId, animate: boolean) => {
    pinMoveTween?.kill();
    pinMoveTween = null;
    const node = landmarkNodes.get(mapId);
    if (!node) {
      playerPin.visible = false;
      return;
    }
    playerPin.visible = true;
    const targetX = node.spec.x + Math.round(node.spec.displayWidth * 0.44);
    const targetY = node.spec.y - 14;
    if (animate && !qualityState.reducedMotionActive) {
      pinMoveTween = gsap.to(playerPin, {
        x: targetX,
        y: targetY,
        duration: 0.34,
        ease: 'power2.out',
        overwrite: 'auto',
      });
    } else {
      playerPin.position.set(targetX, targetY);
    }
  };
  positionPlayerPin(currentMapId, false);

  const pinBobTl = createV2Timeline({ repeat: -1, yoyo: true });
  pinBobTl.to(pinAvatarWrap, { y: -6, duration: 0.95, ease: 'sine.inOut' });
  ambientTimelines.push(pinBobTl);

  // L6: Travel spark layer (for GSAP departure burst along the exact flight arc)
  const fxLayer = new Container();
  worldCamera.addChild(fxLayer);

  // Entrance choreography: scroll unfolds + 13 landmarks stagger pop from SW -> NE
  if (!qualityState.reducedMotionActive) {
    worldCamera.scale.set(0.955);
    worldCamera.alpha = 0;
    introTimeline = createV2Timeline();
    introTimeline.to(worldCamera, { alpha: 1, duration: 0.24, ease: 'power2.out' }, 0);
    introTimeline.to(worldCamera.scale, { x: 1, y: 1, duration: 0.3, ease: 'back.out(1.25)' }, 0);

    const waveOrder = [...landmarkNodes.values()].sort(
      (a, b) => (a.spec.x - a.spec.y) - (b.spec.x - b.spec.y),
    );
    waveOrder.forEach((node, idx) => {
      node.visualGroup.scale.set(0.76);
      node.visualGroup.alpha = 0;
      introTimeline!.to(
        node.visualGroup,
        { alpha: 1, duration: 0.16, ease: 'power2.out' },
        0.04 + idx * 0.014,
      );
      introTimeline!.to(
        node.visualGroup.scale,
        { x: 1, y: 1, duration: 0.22, ease: 'back.out(1.75)' },
        0.04 + idx * 0.014,
      );
    });
  }

  let elapsed = 0;
  const onTick = (ticker: { deltaMS: number }) => {
    if (destroyed) return;
    const dt = Math.min(0.05, ticker.deltaMS / 1000);
    elapsed += dt;

    const animateAmbience = !qualityState.reducedMotionActive && qualityState.tier !== 'low';
    ambienceLayer.visible = qualityState.tier !== 'low';

    if (animateAmbience) {
      for (const gl of seaGlints) {
        gl.g.alpha = 0.14 + Math.max(0, Math.sin(elapsed * gl.speed + gl.phase)) * gl.baseAlpha;
      }
      if (qualityState.tier === 'high') {
        for (const cl of clouds) {
          cl.g.visible = true;
          cl.g.x += cl.speed * dt;
          cl.g.y = cl.baseY + Math.sin(elapsed * 0.45 + cl.phase) * cl.amp;
          if (cl.g.x > STAGE_W + 80) cl.g.x = -80;
        }
      } else {
        for (const cl of clouds) cl.g.visible = false;
      }
    } else if (qualityState.reducedMotionActive) {
      for (const gl of seaGlints) gl.g.alpha = 0.22;
      for (const cl of clouds) cl.g.visible = false;
    }

    // Animate golden bead along active hover flight arc (A -> B)
    if (activeArc && flightArcBead.visible) {
      arcBeadPhase = (arcBeadPhase + dt * 0.65) % 1;
      const pt = quadPoint(
        arcBeadPhase,
        activeArc.x0,
        activeArc.y0,
        activeArc.cx,
        activeArc.cy,
        activeArc.x1,
        activeArc.y1,
      );
      flightArcBead.position.set(pt.x, pt.y);
    }

    const pulse = qualityState.reducedMotionActive ? 0.5 : (Math.sin(elapsed * 3.1) + 1) * 0.5;
    pinLocatorRing.scale.set(0.95 + pulse * 0.14);
    pinLocatorRing.alpha = 0.65 + pulse * 0.35;

    if (questTargetMapId) {
      const qNode = landmarkNodes.get(questTargetMapId);
      if (qNode) {
        qNode.questHalo.scale.set(0.96 + pulse * 0.14);
        qNode.questHalo.alpha = 0.45 + pulse * 0.5;
      }
    }
  };
  app.ticker.add(onTick);

  props.onReady({ backend: stageHandle.backend, loadedLandmarks });

  return {
    setPreviewLandmark(mapId) {
      previewMapId = mapId;
      syncLandmarkHighlight(mapId);
    },
    setCurrentMap(mapId) {
      currentMapId = mapId;
      positionPlayerPin(mapId, true);
      redrawFlightArc(previewMapId);
    },
    setQuestTarget(mapId) {
      questTargetMapId = mapId;
      for (const [id, node] of landmarkNodes.entries()) {
        node.questHalo.visible = id === mapId;
      }
    },
    applyQuality(q) {
      qualityState = q;
      if (app) {
        app.ticker.maxFPS = q.targetFps;
      }
      if (q.reducedMotionActive) {
        pinBobTl.pause(0);
      } else {
        pinBobTl.resume();
      }
      if (activeArc) {
        flightArcBead.visible = !q.reducedMotionActive && q.tier !== 'low';
      }
    },
    async playTravelTransition(targetMapId) {
      if (destroyed) return;
      const target = landmarkNodes.get(targetMapId);
      const origin = landmarkNodes.get(currentMapId);
      if (!target || qualityState.reducedMotionActive) {
        return;
      }

      travelTimeline?.kill();
      fxLayer.removeChildren();
      // Keep the entire scroll 100% razor-sharp at native 1:1 scale (NO blurry raster zoom!)
      worldCamera.scale.set(1);

      const startX = playerPin.x;
      const startY = playerPin.y;
      const endX = target.spec.x + Math.round(target.spec.displayWidth * 0.34);
      const endY = target.spec.y - 6;
      const dist = Math.hypot(endX - startX, endY - startY);
      const arcLift = Math.max(46, Math.min(130, dist * 0.28));
      const midX = (startX + endX) * 0.5;
      const midY = Math.min(startY, endY) - arcLift;

      // Subtle glowing trail particles shed behind the hopping chibi hero
      const trailDots: Graphics[] = [];
      for (let i = 0; i < 6; i += 1) {
        const dot = new Graphics();
        const r = Math.max(2.2, 5.2 - i * 0.55);
        dot.circle(0, 0, r).fill({ color: 0xffe885, alpha: 0.9 - i * 0.12 });
        dot.position.set(startX, startY - 14);
        dot.alpha = 0;
        fxLayer.addChild(dot);
        trailDots.push(dot);
      }

      // Crisp golden arrival ripple centered at the destination landmark base
      const arrivalRing = new Graphics();
      arrivalRing
        .ellipse(0, 2, Math.round(target.spec.displayWidth * 0.44), Math.round(target.spec.displayWidth * 0.15))
        .stroke({ width: 3.5, color: 0xffe45e, alpha: 0.96 });
      arrivalRing.position.set(target.spec.x, target.spec.y);
      arrivalRing.scale.set(0.35);
      arrivalRing.alpha = 0;
      fxLayer.addChild(arrivalRing);

      // Departure ring at origin
      const departRing = new Graphics();
      departRing
        .ellipse(0, 0, 24, 9)
        .stroke({ width: 2.5, color: 0xfff3b0, alpha: 0.85 });
      departRing.position.set(startX, startY);
      departRing.scale.set(0.6);
      fxLayer.addChild(departRing);

      const progress = { t: 0 };
      const flyDur = Math.max(0.28, Math.min(0.44, 0.24 + dist / 1800));
      pinBobTl.pause();

      await new Promise<void>((resolve) => {
        const tl = createV2Timeline({
          onComplete: () => {
            playerPin.position.set(endX, endY);
            pinAvatarWrap.scale.set(1, 1);
            pinAvatarWrap.y = 0;
            pinLocatorRing.alpha = 1;
            fxLayer.removeChildren();
            if (!qualityState.reducedMotionActive) pinBobTl.resume();
            resolve();
          },
        });
        travelTimeline = tl;

        // 1. Crisp anticipation crouch at takeoff (55ms)
        tl.to(pinAvatarWrap.scale, { x: 1.16, y: 0.84, duration: 0.055, ease: 'power2.out' }, 0);
        tl.to(departRing.scale, { x: 1.9, y: 1.9, duration: 0.2, ease: 'power2.out' }, 0.04);
        tl.to(departRing, { alpha: 0, duration: 0.2, ease: 'power2.out' }, 0.04);
        tl.to(pinLocatorRing, { alpha: 0.2, duration: 0.06 }, 0.04);

        // 2. Crisp parabolic leap along the exact flight arc (no blur, no fog veil!)
        tl.to(pinAvatarWrap.scale, { x: 0.92, y: 1.12, duration: 0.08, ease: 'power2.out' }, 0.055);
        tl.to(
          progress,
          {
            t: 1,
            duration: flyDur,
            ease: 'power2.inOut',
            onUpdate: () => {
              const pt = quadPoint(progress.t, startX, startY, midX, midY, endX, endY);
              playerPin.position.set(pt.x, pt.y);
              for (let i = 0; i < trailDots.length; i += 1) {
                const lagT = Math.max(0, progress.t - (i + 1) * 0.045);
                const tp = quadPoint(lagT, startX, startY, midX, midY, endX, endY);
                const dot = trailDots[i]!;
                dot.position.set(tp.x, tp.y - 16);
                dot.alpha = progress.t > 0.04 && progress.t < 0.96 ? 0.85 - i * 0.12 : 0;
              }
            },
          },
          0.055,
        );

        // 3. Bouncy landing squash + destination landmark celebratory pop + golden ring
        const landAt = 0.055 + flyDur;
        tl.to(pinLocatorRing, { alpha: 1, duration: 0.1 }, landAt);
        tl.to(pinAvatarWrap.scale, { x: 1.18, y: 0.84, duration: 0.065, ease: 'power2.out' }, landAt);
        tl.to(pinAvatarWrap.scale, { x: 1, y: 1, duration: 0.16, ease: 'back.out(2.2)' }, landAt + 0.065);

        tl.to(arrivalRing, { alpha: 1, duration: 0.05 }, landAt);
        tl.to(arrivalRing.scale, { x: 1.55, y: 1.55, duration: 0.24, ease: 'power2.out' }, landAt);
        tl.to(arrivalRing, { alpha: 0, duration: 0.22, ease: 'power2.out' }, landAt + 0.06);

        // Destination miniature building gives a crisp celebratory pop on arrival
        tl.to(
          target.visualGroup,
          { y: -8, duration: 0.09, ease: 'power2.out', yoyo: true, repeat: 1 },
          landAt,
        );
        tl.to(
          target.sprite.scale,
          {
            x: target.baseScale * 1.1,
            y: target.baseScale * 1.1,
            duration: 0.09,
            ease: 'power2.out',
            yoyo: true,
            repeat: 1,
          },
          landAt,
        );
        // Hide leftover origin shadow fade neatly
        if (origin) {
          tl.to(origin.glowRing, { alpha: 0, duration: 0.12 }, 0);
        }
      });
    },
    cancelTravelTransition() {
      if (travelTimeline) {
        travelTimeline.kill();
        travelTimeline = null;
        fxLayer.removeChildren();
        pinAvatarWrap.scale.set(1, 1);
        pinAvatarWrap.y = 0;
        pinLocatorRing.alpha = 1;
        positionPlayerPin(currentMapId, false);
        if (!qualityState.reducedMotionActive) pinBobTl.resume();
      }
    },
    getDiagnostics() {
      return {
        backend: stageHandle.backend,
        loadedLandmarks,
        previewMapId,
        currentMapId,
      };
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      introTimeline?.kill();
      pinMoveTween?.kill();
      travelTimeline?.kill();
      arcFadeTween?.kill();
      for (const tl of ambientTimelines) tl.kill();
      for (const node of landmarkNodes.values()) {
        node.hoverTween?.kill();
        node.zoomTween?.kill();
        node.shadowTween?.kill();
        node.glowTween?.kill();
      }
      try {
        app.ticker.remove(onTick);
      } catch {
        // Ignore teardown race
      }
      stageHandle.destroy();
    },
  };
}

function createNoopController(initialMapId: MapId): WorldMapStageController {
  return {
    setPreviewLandmark: () => {},
    setCurrentMap: () => {},
    setQuestTarget: () => {},
    applyQuality: () => {},
    playTravelTransition: async () => {},
    cancelTravelTransition: () => {},
    getDiagnostics: () => ({
      backend: 'canvas_fallback',
      loadedLandmarks: 0,
      previewMapId: null,
      currentMapId: initialMapId,
    }),
    destroy: () => {},
  };
}
