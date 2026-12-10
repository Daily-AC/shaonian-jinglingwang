/**
 * PixiJS v8 + GSAP World Map Stage Engine (V2 1.1 `world_map`).
 *
 * Layered visual architecture:
 *   L0: Soft parchment drop shadow beneath jagged scroll silhouette
 *   L1: Torn-edge nautical parchment scroll with clean Quwan Archipelago terrain
 *   L2: Ambient sea glints & soft drifting cloud shadows (tier-aware, honors reduced-motion)
 *   L3: Glowing double-stroked sky-blue routes + animated progress pulses
 *   L4: 13 independent transparent miniature landmark PNGs with base-anchor contact shadows,
 *       GSAP hover lift/pop, warm rim glow, quest beacon, and hand-lettered code-native nameplates
 *   L5: Chibi player avatar pin bobbing gently above current map landmark
 *   L6: GSAP camera zoom-to-landmark + golden travel spark on destination confirm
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
import { resolveSpritePlacement } from '../runtime/spriteAnchors.ts';
import rawLandmarkAnchors from '../data/worldMapLandmarks.json';
import {
  WORLD_MAP_LANDMARKS,
  WORLD_MAP_LANDMARK_BY_ID,
  WORLD_MAP_ROUTES,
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
  onSelectLandmark: (mapId: MapId) => void;
  onDismissSelection: () => void;
  onReady: (info: { backend: string; loadedLandmarks: number }) => void;
  onError: (reason: string) => void;
}

export interface WorldMapStageController {
  setSelectedLandmark: (mapId: MapId | null) => void;
  setCurrentMap: (mapId: MapId) => void;
  setQuestTarget: (mapId: MapId | null) => void;
  applyQuality: (q: V2QualityState) => void;
  playTravelTransition: (targetMapId: MapId) => Promise<void>;
  cancelTravelTransition: () => void;
  getDiagnostics: () => {
    backend: string;
    loadedLandmarks: number;
    selectedMapId: MapId | null;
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
  selectRing: Graphics;
  questHalo: Graphics;
  label: Text;
  baseScale: number;
  hoverTween: gsap.core.Tween | null;
  shadowTween: gsap.core.Tween | null;
  glowTween: gsap.core.Tween | null;
}

interface RouteRuntimeEdge {
  fromX: number;
  fromY: number;
  cx: number;
  cy: number;
  toX: number;
  toY: number;
  bead: Graphics;
  phase: number;
  speed: number;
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

export async function mountWorldMapStage(
  props: WorldMapStageProps,
): Promise<WorldMapStageController> {
  let destroyed = false;
  let selectedMapId: MapId | null = null;
  let currentMapId: MapId = props.currentMapId;
  let questTargetMapId: MapId | null = props.activeQuestTargetMapId;
  let qualityState: V2QualityState = getV2QualityState();
  let travelTimeline: gsap.core.Timeline | null = null;
  let introTimeline: gsap.core.Timeline | null = null;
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

  // Camera container pivots around stage center by default (shifted cleanly during travel zoom)
  const worldCamera = new Container();
  worldCamera.position.set(STAGE_W / 2, STAGE_H / 2);
  worldCamera.pivot.set(STAGE_W / 2, STAGE_H / 2);
  app.stage.addChild(worldCamera);

  // Load scroll base + all 13 landmark PNGs + player avatar in parallel
  const avatarPath =
    props.playerGender === 'girl' ? './assets/npcs/hero_girl.png' : './assets/npcs/hero_boy.png';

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

  // L0: Soft grounded scroll drop-shadow
  const scrollShadow = new Graphics();
  scrollShadow.roundRect(38, 28, STAGE_W - 76, STAGE_H - 52, 26).fill({
    color: 0x050912,
    alpha: 0.42,
  });
  worldCamera.addChild(scrollShadow);

  // L1: Clean torn-edge parchment scroll with empty Quwan Archipelago terrain
  const scrollSprite = new Sprite(scrollTex);
  scrollSprite.position.set(0, 0);
  scrollSprite.width = STAGE_W;
  scrollSprite.height = STAGE_H;
  scrollSprite.eventMode = 'static';
  scrollSprite.on('pointertap', () => {
    if (selectedMapId !== null) {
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

  // L3: Luminous sea & inland routes connecting all 13 playable destinations
  const routeLayer = new Container();
  worldCamera.addChild(routeLayer);
  const routeGfx = new Graphics();
  routeLayer.addChild(routeGfx);
  const routeEdges: RouteRuntimeEdge[] = [];

  for (let i = 0; i < WORLD_MAP_ROUTES.length; i += 1) {
    const edge = WORLD_MAP_ROUTES[i]!;
    const a = WORLD_MAP_LANDMARK_BY_ID[edge.from];
    const b = WORLD_MAP_LANDMARK_BY_ID[edge.to];
    if (!a || !b) continue;
    const cx = edge.cx ?? (a.x + b.x) / 2;
    const cy = edge.cy ?? (a.y + b.y) / 2;

    // Outer dark ink halo for crisp readability over green meadows and blue sea
    routeGfx
      .moveTo(a.x, a.y - 2)
      .quadraticCurveTo(cx, cy, b.x, b.y - 2)
      .stroke({
        width: edge.kind === 'main' ? 7.5 : 5.5,
        color: 0x164c78,
        alpha: edge.kind === 'main' ? 0.62 : 0.45,
        cap: 'round',
      });
    // Inner glowing sky-cyan nautical lane
    routeGfx
      .moveTo(a.x, a.y - 2)
      .quadraticCurveTo(cx, cy, b.x, b.y - 2)
      .stroke({
        width: edge.kind === 'main' ? 3.8 : 2.6,
        color: 0x9ef0ff,
        alpha: edge.kind === 'main' ? 0.92 : 0.72,
        cap: 'round',
      });

    // Subtle moving pulse bead along the route
    const bead = new Graphics();
    bead.circle(0, 0, edge.kind === 'main' ? 4.2 : 3.2).fill({ color: 0xfff8c8, alpha: 0.95 });
    bead.circle(0, 0, edge.kind === 'main' ? 8 : 6).fill({ color: 0x5eead4, alpha: 0.28 });
    routeLayer.addChild(bead);
    routeEdges.push({
      fromX: a.x,
      fromY: a.y - 2,
      cx,
      cy,
      toX: b.x,
      toY: b.y - 2,
      bead,
      phase: (i * 0.29) % 1,
      speed: edge.kind === 'main' ? 0.22 : 0.16,
    });
  }

  // L4: 13 Independent Miniature Landmarks sorted by ground Y (natural painter's overlap)
  const landmarkLayer = new Container();
  worldCamera.addChild(landmarkLayer);
  const landmarkNodes = new Map<MapId, LandmarkRuntimeNode>();

  const labelStyleDefault = new TextStyle({
    fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
    fontSize: 15,
    fontWeight: '900',
    fill: '#FFF6D4',
    stroke: { color: '#2F1506', width: 4.5, join: 'round' },
    dropShadow: {
      color: '#140802',
      alpha: 0.72,
      blur: 2,
      distance: 2,
      angle: Math.PI / 2,
    },
  });

  const labelStyleHover = new TextStyle({
    fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
    fontSize: 15.5,
    fontWeight: '900',
    fill: '#FFE45E',
    stroke: { color: '#261003', width: 5, join: 'round' },
    dropShadow: {
      color: '#140802',
      alpha: 0.82,
      blur: 3,
      distance: 2,
      angle: Math.PI / 2,
    },
  });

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
    // Generous hit area (>= 80x80 logical px covering building + nameplate)
    root.hitArea = new Circle(0, -spec.displayWidth * 0.28, Math.max(44, spec.displayWidth * 0.48));
    landmarkLayer.addChild(root);

    // Grounded contact shadow centered at building base
    const shadow = new Graphics();
    const shadowRx = Math.round(spec.displayWidth * 0.42);
    const shadowRy = Math.round(spec.displayWidth * 0.14);
    shadow.ellipse(0, 2, shadowRx, shadowRy).fill({ color: 0x1e1105, alpha: 0.34 });
    root.addChild(shadow);

    // Warm golden hover aura underneath base
    const glowRing = new Graphics();
    glowRing
      .ellipse(0, 2, shadowRx + 10, shadowRy + 5)
      .fill({ color: 0xffe066, alpha: 0.28 })
      .stroke({ width: 2.5, color: 0xfff3b0, alpha: 0.92 });
    glowRing.alpha = 0;
    root.addChild(glowRing);

    // Steady selection ring (visible when landmark popover is open)
    const selectRing = new Graphics();
    selectRing
      .ellipse(0, 2, shadowRx + 12, shadowRy + 6)
      .stroke({ width: 3, color: 0xffe45e, alpha: 0.95 });
    selectRing.alpha = 0;
    root.addChild(selectRing);

    // Subtle quest target beacon ring (only visible on active main quest target)
    const questHalo = new Graphics();
    questHalo
      .ellipse(0, 2, shadowRx + 14, shadowRy + 7)
      .fill({ color: 0xffd166, alpha: 0.22 })
      .stroke({ width: 2.5, color: 0xffc83d, alpha: 0.92 });
    questHalo.visible = spec.id === questTargetMapId;
    root.addChild(questHalo);

    // Building sprite visual container (lifts/scales cleanly on hover without moving shadow)
    const visualGroup = new Container();
    root.addChild(visualGroup);

    const sprite = new Sprite(tex);
    sprite.anchor.set(anchorMeta.baseX, anchorMeta.baseY);
    const baseScale = spec.displayWidth / Math.max(1, tex.width);
    sprite.scale.set(baseScale);
    visualGroup.addChild(sprite);

    // Crisp hand-lettered dark-outlined nameplate directly below base (NO rectangular box)
    const label = new Text({
      text: spec.shortName,
      style: labelStyleDefault,
    });
    label.anchor.set(0.5, 0);
    label.position.set(0, 8);
    root.addChild(label);

    const node: LandmarkRuntimeNode = {
      spec,
      root,
      visualGroup,
      sprite,
      shadow,
      glowRing,
      selectRing,
      questHalo,
      label,
      baseScale,
      hoverTween: null,
      shadowTween: null,
      glowTween: null,
    };
    landmarkNodes.set(spec.id, node);

    const setHovered = (hovered: boolean) => {
      if (destroyed) return;
      node.hoverTween?.kill();
      node.shadowTween?.kill();
      node.glowTween?.kill();
      const dur = qualityState.reducedMotionActive ? 0.01 : hovered ? 0.22 : 0.18;
      if (hovered) {
        landmarkLayer.setChildIndex(root, landmarkLayer.children.length - 1);
        label.style = labelStyleHover;
        node.hoverTween = gsap.to(visualGroup, {
          y: -7,
          duration: dur,
          ease: 'back.out(2.2)',
        });
        gsap.to(sprite.scale, {
          x: baseScale * 1.12,
          y: baseScale * 1.12,
          duration: dur,
          ease: 'back.out(2.2)',
          overwrite: 'auto',
        });
        node.shadowTween = gsap.to(shadow.scale, {
          x: 1.14,
          y: 1.14,
          duration: dur,
          ease: 'power2.out',
        });
        node.glowTween = gsap.to(glowRing, { alpha: 1, duration: dur, ease: 'power2.out' });
      } else {
        label.style = selectedMapId === spec.id ? labelStyleHover : labelStyleDefault;
        node.hoverTween = gsap.to(visualGroup, {
          y: 0,
          duration: dur,
          ease: 'power2.out',
        });
        gsap.to(sprite.scale, {
          x: baseScale,
          y: baseScale,
          duration: dur,
          ease: 'power2.out',
          overwrite: 'auto',
        });
        node.shadowTween = gsap.to(shadow.scale, {
          x: 1,
          y: 1,
          duration: dur,
          ease: 'power2.out',
        });
        node.glowTween = gsap.to(glowRing, { alpha: 0, duration: dur, ease: 'power2.out' });
      }
    };

    root.on('pointerover', () => {
      audio.playSfx('hover');
      setHovered(true);
    });
    root.on('pointerout', () => {
      setHovered(false);
    });
    root.on('pointertap', (e) => {
      e.stopPropagation();
      audio.playSfx('click');
      props.onSelectLandmark(spec.id);
    });
  }

  // L5: Chibi Player Avatar Marker bobbing over current map landmark
  const playerPin = new Container();
  worldCamera.addChild(playerPin);

  const pinLocatorRing = new Graphics();
  pinLocatorRing
    .ellipse(0, 0, 22, 8)
    .fill({ color: 0x38bdf8, alpha: 0.3 })
    .stroke({ width: 2.2, color: 0xfff5c2, alpha: 0.95 });
  playerPin.addChild(pinLocatorRing);

  const pinAvatarWrap = new Container();
  playerPin.addChild(pinAvatarWrap);

  if (avatarTex) {
    const placement = resolveSpritePlacement(avatarPath, 0, 0, 56, false);
    const avSprite = new Sprite(avatarTex);
    avSprite.anchor.set(placement.pixiFeetAnchorX, placement.pixiFeetAnchorY);
    avSprite.scale.set(
      placement.drawWidth / Math.max(1, avatarTex.width),
      placement.drawHeight / Math.max(1, avatarTex.height),
    );
    pinAvatarWrap.addChild(avSprite);
  } else {
    const fallbackPin = new Graphics();
    fallbackPin.circle(0, -18, 13).fill(0xfacc15).stroke({ width: 2.5, color: 0x3b1e08 });
    pinAvatarWrap.addChild(fallbackPin);
  }

  const positionPlayerPin = (mapId: MapId, animate: boolean) => {
    const node = landmarkNodes.get(mapId);
    if (!node) {
      playerPin.visible = false;
      return;
    }
    playerPin.visible = true;
    // Place chibi right on the right-front edge of the landmark base so it never covers the roof
    const targetX = node.spec.x + Math.round(node.spec.displayWidth * 0.34);
    const targetY = node.spec.y - 6;
    if (animate && !qualityState.reducedMotionActive) {
      gsap.to(playerPin, {
        x: targetX,
        y: targetY,
        duration: 0.35,
        ease: 'power2.out',
        overwrite: 'auto',
      });
    } else {
      playerPin.position.set(targetX, targetY);
    }
  };
  positionPlayerPin(currentMapId, false);

  // Gentle vertical chibi bob
  const pinBobTl = createV2Timeline({ repeat: -1, yoyo: true });
  pinBobTl.to(pinAvatarWrap, { y: -6, duration: 0.95, ease: 'sine.inOut' });
  ambientTimelines.push(pinBobTl);

  // L6: Travel spark layer (for GSAP departure burst)
  const fxLayer = new Container();
  worldCamera.addChild(fxLayer);

  // Entrance choreography: scroll unfolds + 13 landmarks stagger pop from SW → NE
  if (!qualityState.reducedMotionActive) {
    worldCamera.scale.set(0.955);
    worldCamera.alpha = 0;
    introTimeline = createV2Timeline();
    introTimeline.to(worldCamera, {
      alpha: 1,
      duration: 0.24,
      ease: 'power2.out',
    }, 0);
    introTimeline.to(worldCamera.scale, {
      x: 1,
      y: 1,
      duration: 0.3,
      ease: 'back.out(1.25)',
    }, 0);

    // Order landmarks SW -> NE by (x - y) for a crisp wave across the archipelago
    const waveOrder = [...landmarkNodes.values()].sort(
      (a, b) => (a.spec.x - a.spec.y) - (b.spec.x - b.spec.y),
    );
    waveOrder.forEach((node, idx) => {
      node.visualGroup.scale.set(0.72);
      node.visualGroup.alpha = 0;
      introTimeline!.to(
        node.visualGroup,
        { alpha: 1, duration: 0.22, ease: 'power2.out' },
        0.07 + idx * 0.022,
      );
      introTimeline!.to(
        node.visualGroup.scale,
        { x: 1, y: 1, duration: 0.28, ease: 'back.out(1.9)' },
        0.07 + idx * 0.022,
      );
    });
  }

  // Ticker loop for sea shimmer, cloud drift, route pulses, and quest halo pulse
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

    // Route progress beads
    const showBeads = !qualityState.reducedMotionActive && qualityState.tier !== 'low';
    for (const edge of routeEdges) {
      edge.bead.visible = showBeads;
      if (showBeads) {
        edge.phase = (edge.phase + dt * edge.speed) % 1;
        const pt = quadPoint(edge.phase, edge.fromX, edge.fromY, edge.cx, edge.cy, edge.toX, edge.toY);
        edge.bead.position.set(pt.x, pt.y);
      }
    }

    // Quest target soft breathing halo + player pin locator ring pulse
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

  const syncSelectionVisuals = () => {
    for (const [id, node] of landmarkNodes.entries()) {
      const isSelected = id === selectedMapId;
      node.selectRing.alpha = isSelected ? 1 : 0;
      node.label.style = isSelected ? labelStyleHover : labelStyleDefault;
    }
  };

  props.onReady({ backend: stageHandle.backend, loadedLandmarks });

  return {
    setSelectedLandmark(mapId) {
      selectedMapId = mapId;
      syncSelectionVisuals();
    },
    setCurrentMap(mapId) {
      currentMapId = mapId;
      positionPlayerPin(mapId, true);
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

      const fromX = origin ? origin.spec.x : STAGE_W / 2;
      const fromY = origin ? origin.spec.y : STAGE_H / 2;
      const toX = target.spec.x;
      const toY = target.spec.y - 14;
      const midX = (fromX + toX) / 2;
      const midY = Math.min(fromY, toY) - 48;

      const spark = new Graphics();
      spark.circle(0, 0, 7).fill(0xfff7c2);
      spark.circle(0, 0, 14).fill({ color: 0xf59e0b, alpha: 0.42 });
      spark.position.set(fromX, fromY);
      fxLayer.addChild(spark);

      const arrivalRing = new Graphics();
      arrivalRing.circle(0, 0, 18).stroke({ width: 3.5, color: 0xffe45e, alpha: 0.95 });
      arrivalRing.position.set(toX, toY);
      arrivalRing.scale.set(0.2);
      arrivalRing.alpha = 0;
      fxLayer.addChild(arrivalRing);

      // Compute camera position to zoom cleanly toward the destination landmark without clipping off-center
      const zoom = 1.32;
      const desiredPivotX = Math.max(STAGE_W * 0.25, Math.min(STAGE_W * 0.75, toX));
      const desiredPivotY = Math.max(STAGE_H * 0.26, Math.min(STAGE_H * 0.74, toY));
      // Offset pivot seamlessly without visual jump before tweening
      worldCamera.pivot.set(desiredPivotX, desiredPivotY);
      worldCamera.position.set(desiredPivotX, desiredPivotY);

      const progress = { t: 0 };

      await new Promise<void>((resolve) => {
        const tl = createV2Timeline({
          onComplete: () => {
            // Reset camera cleanly so repeated travels in preview mode start centered
            worldCamera.scale.set(1);
            worldCamera.pivot.set(STAGE_W / 2, STAGE_H / 2);
            worldCamera.position.set(STAGE_W / 2, STAGE_H / 2);
            fxLayer.removeChildren();
            resolve();
          },
        });
        travelTimeline = tl;

        tl.to(
          progress,
          {
            t: 1,
            duration: 0.28,
            ease: 'power2.inOut',
            onUpdate: () => {
              const p = quadPoint(progress.t, fromX, fromY, midX, midY, toX, toY);
              spark.position.set(p.x, p.y);
            },
          },
          0,
        );
        tl.to(spark, { alpha: 0, duration: 0.12, ease: 'power1.out' }, 0.24);
        tl.to(arrivalRing, { alpha: 1, duration: 0.08 }, 0.22);
        tl.to(arrivalRing.scale, { x: 2.3, y: 2.3, duration: 0.24, ease: 'power2.out' }, 0.22);
        tl.to(arrivalRing, { alpha: 0, duration: 0.2, ease: 'power2.out' }, 0.28);
        tl.to(
          worldCamera.scale,
          { x: zoom, y: zoom, duration: 0.42, ease: 'power2.inOut' },
          0.04,
        );
      });
    },
    cancelTravelTransition() {
      if (travelTimeline) {
        travelTimeline.kill();
        travelTimeline = null;
        fxLayer.removeChildren();
        worldCamera.scale.set(1);
        worldCamera.pivot.set(STAGE_W / 2, STAGE_H / 2);
        worldCamera.position.set(STAGE_W / 2, STAGE_H / 2);
      }
    },
    getDiagnostics() {
      return {
        backend: stageHandle.backend,
        loadedLandmarks,
        selectedMapId,
        currentMapId,
      };
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      introTimeline?.kill();
      travelTimeline?.kill();
      for (const tl of ambientTimelines) tl.kill();
      for (const node of landmarkNodes.values()) {
        node.hoverTween?.kill();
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
    setSelectedLandmark: () => {},
    setCurrentMap: () => {},
    setQuestTarget: () => {},
    applyQuality: () => {},
    playTravelTransition: async () => {},
    cancelTravelTransition: () => {},
    getDiagnostics: () => ({
      backend: 'canvas_fallback',
      loadedLandmarks: 0,
      selectedMapId: null,
      currentMapId: initialMapId,
    }),
    destroy: () => {},
  };
}
