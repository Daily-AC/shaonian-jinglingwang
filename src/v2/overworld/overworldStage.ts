/**
 * V2 3.1 Live PixiJS v8 Overworld & Home Walkable Stage (`overworldStage.ts`).
 *
 * Renders all 15 《少年精灵王》 maps (`home`, `route11`, `shanbei`, `lanxing`, `route15`,
 * `manor`, `qijie`, `chunlei`, `battle_center`, `shenshou`, gyms & eco zones) on a
 * single 1280×720 WebGPU/WebGL canvas with:
 *   - Logical 960×560 -> 1280×720 exact coordinate transform
 *   - Zero-flash Load-Before-Switch transitions (`prewarmOverworldScene` before swapping)
 *   - Click-to-walk (golden ground ripple) + WASD/Arrow 60fps movement within `walkBounds`
 *   - 3-frame front/back hero walk animation + optically grounded follow-pet spring trailing
 *   - Y-sorted depth across Hero, Follow-Pet, NPCs, Wild Wandering Spawns & Display Bosses
 *   - Rotating tinted `portal_ring.png` teleport vortices, Home/Manor hotspots & easter eggs
 *   - PixiJS cartoon speech/emote bubble & party heal starlight shower
 *   - Full 3-tier quality & reduced-motion degradation
 */

import gsap from 'gsap';
import { Container, Graphics, Sprite, Text, TextStyle, type Texture } from 'pixi.js';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import type {
  MapDef,
  MapEasterEggDef,
  MapHotspotDef,
  MapId,
  NpcDef,
  PortalDef,
  WalkBounds,
} from '../../data/types.ts';
import { MAPS } from '../../data/world.ts';
import {
  createV2PixiStage,
  loadV2Texture,
  type V2PixiStageHandle,
  type V2RendererBackend,
} from '../runtime/pixiApp.ts';
import type { V2QualityState } from '../runtime/qualityManager.ts';
import {
  getHeroWalkPaths,
  getNpcAssetPath,
  prewarmOverworldScene,
} from '../runtime/scenePrewarmer.ts';
import { resolveSpritePlacement } from '../runtime/spriteAnchors.ts';

export const OVERWORLD_W = 1280;
export const OVERWORLD_H = 720;
const LOGIC_W = 960;
const LOGIC_H = 560;

const toStageX = (lx: number): number => (lx / LOGIC_W) * OVERWORLD_W;
const toStageY = (ly: number): number => (ly / LOGIC_H) * OVERWORLD_H;
const toLogicX = (sx: number): number => (sx / OVERWORLD_W) * LOGIC_W;
const toLogicY = (sy: number): number => (sy / OVERWORLD_H) * LOGIC_H;

export interface WildOverworldEncounter {
  readonly speciesId: string;
  readonly name: string;
  readonly level: number;
  readonly isShiny: boolean;
}

export interface OverworldSpotInteraction {
  readonly kind: 'hotspot' | 'easter_egg';
  readonly id: string;
  readonly label: string;
  readonly title: string;
  readonly description: string;
  readonly action?: string;
  readonly rewardPearls?: number;
}

export interface MountOverworldStageOptions {
  hostEl: HTMLElement;
  initialMapId: MapId;
  playerGender: 'boy' | 'girl';
  playerName: string;
  followSpeciesId: string;
  quality: V2QualityState;
  onEnterPortal: (portal: PortalDef) => void;
  onInteractNpc: (npc: NpcDef) => void;
  onEncounterWild: (enc: WildOverworldEncounter) => void;
  onInteractSpot: (spot: OverworldSpotInteraction) => void;
  onReady?: (info: { backend: V2RendererBackend; mapId: MapId }) => void;
}

export interface OverworldStageController {
  readonly backend: V2RendererBackend;
  setMap: (mapId: MapId, spawnX?: number, spawnY?: number) => Promise<void>;
  setFollowPet: (speciesId: string) => Promise<void>;
  walkToLogicPoint: (lx: number, ly: number, onArrive?: () => void) => void;
  showSpeechBubble: (text: string) => void;
  playHealSparkle: () => void;
  setQuality: (quality: V2QualityState) => void;
  getDiagnostics: () => {
    mapId: MapId;
    heroX: number;
    heroY: number;
    npcCount: number;
    wildCount: number;
    portalCount: number;
  };
  destroy: () => void;
}

interface WalkableActorNode {
  container: Container;
  sprite: Sprite;
  shadow: Graphics;
  sortY: number;
}

interface WildActorRuntime extends WalkableActorNode {
  enc: WildOverworldEncounter;
  lx: number;
  ly: number;
  targetLx: number;
  targetLy: number;
  waitSec: number;
  phase: number;
  baseScaleX: number;
  baseScaleY: number;
}

interface AmbientMote {
  sprite: Sprite;
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  baseScale: number;
  burst?: boolean;
  age?: number;
  life?: number;
}

function parseHexColor(hex: string | undefined, fallback = 0x38bdf8): number {
  if (!hex) return fallback;
  const cleaned = hex.replace('#', '');
  const parsed = Number.parseInt(cleaned, 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function pointInPolygon(x: number, y: number, poly: readonly { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i]!.x;
    const yi = poly[i]!.y;
    const xj = poly[j]!.x;
    const yj = poly[j]!.y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-6) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function closestPointOnPolygon(
  px: number,
  py: number,
  poly: readonly { x: number; y: number }[],
): { x: number; y: number } {
  let bestX = px;
  let bestY = py;
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / lenSq));
    const cx = a.x + t * dx;
    const cy = a.y + t * dy;
    const dSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestX = cx;
      bestY = cy;
    }
  }
  return { x: bestX, y: bestY };
}

function clampToWalkBounds(lx: number, ly: number, bounds: WalkBounds): { x: number; y: number } {
  let x = Math.max(bounds.minX, Math.min(bounds.maxX, lx));
  let y = Math.max(bounds.minY, Math.min(bounds.maxY, ly));

  if (bounds.polygon && bounds.polygon.length >= 3 && !pointInPolygon(x, y, bounds.polygon)) {
    const snapped = closestPointOnPolygon(x, y, bounds.polygon);
    x = snapped.x;
    y = snapped.y;
  }

  if (bounds.blocked) {
    for (const r of bounds.blocked) {
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        const dLeft = Math.abs(x - r.x);
        const dRight = Math.abs(r.x + r.w - x);
        const dTop = Math.abs(y - r.y);
        const dBot = Math.abs(r.y + r.h - y);
        const m = Math.min(dLeft, dRight, dTop, dBot);
        if (m === dLeft) x = r.x - 4;
        else if (m === dRight) x = r.x + r.w + 4;
        else if (m === dTop) y = r.y - 4;
        else y = r.y + r.h + 4;
      }
    }
  }
  return { x, y };
}

function createCartoonLabelStyle(fill: string, fontSize = 15): TextStyle {
  return new TextStyle({
    fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
    fontSize,
    fontWeight: '900',
    fill,
    stroke: { color: '#1b2c4e', width: 4.5, join: 'round' },
    dropShadow: {
      color: '#0e1930',
      alpha: 0.55,
      blur: 2,
      distance: 2,
      angle: Math.PI / 2,
    },
  });
}

export async function mountOverworldStage(
  opts: MountOverworldStageOptions,
): Promise<OverworldStageController> {
  let destroyed = false;
  let quality = opts.quality;
  let currentMapId: MapId = opts.initialMapId;
  let currentMap: MapDef = MAPS[currentMapId] ?? MAPS.home;
  let followSpeciesId = opts.followSpeciesId;
  let elapsed = 0;

  // Hero & Follow-pet runtime positions in logical 960×560 space
  let heroLx = currentMap.spawnPoint.x;
  let heroLy = currentMap.spawnPoint.y;
  let walkTarget: { x: number; y: number } | null = null;
  let onArriveCallback: (() => void) | null = null;
  let heroFacingLeft = false;
  let heroFacingBack = false;
  let walkCyclePhase = 0;

  let petLx = heroLx - 44;
  let petLy = heroLy + 8;
  let petFacingLeft = false;

  const keysHeld = new Set<string>();
  const activeTweens: gsap.core.Tween[] = [];
  const portalRings: Sprite[] = [];
  const hotspotSparks: Sprite[] = [];
  const npcNodes: Array<{
    npc: NpcDef;
    container: Container;
    sprite: Sprite;
    baseScaleY: number;
    phase: number;
  }> = [];
  const wildActors: WildActorRuntime[] = [];
  const motes: AmbientMote[] = [];

  // Prewarm initial scene textures BEFORE creating visible scene elements
  await prewarmOverworldScene(currentMapId, opts.playerGender, followSpeciesId);
  if (destroyed) {
    return {
      backend: 'canvas_fallback',
      setMap: async () => {},
      setFollowPet: async () => {},
      walkToLogicPoint: () => {},
      showSpeechBubble: () => {},
      playHealSparkle: () => {},
      setQuality: () => {},
      getDiagnostics: () => ({
        mapId: currentMapId,
        heroX: heroLx,
        heroY: heroLy,
        npcCount: 0,
        wildCount: 0,
        portalCount: 0,
      }),
      destroy: () => {},
    };
  }

  const stageHandle: V2PixiStageHandle = await createV2PixiStage(opts.hostEl, {
    width: OVERWORLD_W,
    height: OVERWORLD_H,
    backgroundColor: 0x8fd2f8,
    backgroundAlpha: 1,
  });

  if (destroyed || !stageHandle.app) {
    stageHandle.destroy();
    return {
      backend: stageHandle.backend,
      setMap: async () => {},
      setFollowPet: async () => {},
      walkToLogicPoint: () => {},
      showSpeechBubble: () => {},
      playHealSparkle: () => {},
      setQuality: () => {},
      getDiagnostics: () => ({
        mapId: currentMapId,
        heroX: heroLx,
        heroY: heroLy,
        npcCount: 0,
        wildCount: 0,
        portalCount: 0,
      }),
      destroy: () => {},
    };
  }

  const app = stageHandle.app;

  // Load shared FX & hero walk frames
  const walkPaths = getHeroWalkPaths(opts.playerGender);
  const [texPortalRing, texSpark, ...heroWalkTexList] = await Promise.all([
    loadV2Texture('./assets/v2/overworld/portal_ring.png'),
    loadV2Texture('./assets/v2/loading/loading_spark_star.png'),
    ...walkPaths.map((p) => loadV2Texture(p)),
  ]);

  if (destroyed) {
    stageHandle.destroy();
    return {
      backend: stageHandle.backend,
      setMap: async () => {},
      setFollowPet: async () => {},
      walkToLogicPoint: () => {},
      showSpeechBubble: () => {},
      playHealSparkle: () => {},
      setQuality: () => {},
      getDiagnostics: () => ({
        mapId: currentMapId,
        heroX: heroLx,
        heroY: heroLy,
        npcCount: 0,
        wildCount: 0,
        portalCount: 0,
      }),
      destroy: () => {},
    };
  }

  const heroFrames: {
    fIdle: Texture | null;
    fStep1: Texture | null;
    fStep2: Texture | null;
    bIdle: Texture | null;
    bStep1: Texture | null;
    bStep2: Texture | null;
  } = {
    fIdle: heroWalkTexList[0] ?? null,
    fStep1: heroWalkTexList[1] ?? null,
    fStep2: heroWalkTexList[2] ?? null,
    bIdle: heroWalkTexList[3] ?? null,
    bStep1: heroWalkTexList[4] ?? null,
    bStep2: heroWalkTexList[5] ?? null,
  };

  // Root layer stack
  const worldRoot = new Container();
  const bgLayer = new Container();
  const portalLayer = new Container();
  const rippleLayer = new Container();
  const actorLayer = new Container();
  actorLayer.sortableChildren = true;
  const hotspotLayer = new Container();
  const fxLayer = new Container();
  const bubbleLayer = new Container();

  worldRoot.addChild(
    bgLayer,
    portalLayer,
    rippleLayer,
    hotspotLayer,
    actorLayer,
    fxLayer,
    bubbleLayer,
  );
  app.stage.addChild(worldRoot);

  // Full-bleed background sprite (interactive click-to-walk target)
  const bgSprite = new Sprite();
  bgSprite.width = OVERWORLD_W;
  bgSprite.height = OVERWORLD_H;
  bgSprite.eventMode = 'static';
  bgSprite.cursor = 'pointer';
  bgLayer.addChild(bgSprite);

  // Hero actor container
  const heroContainer = new Container();
  const heroShadow = new Graphics();
  heroShadow.ellipse(0, 0, 28, 10).fill({ color: 0x162030, alpha: 0.34 });
  const heroSprite = new Sprite(heroFrames.fIdle ?? undefined);
  heroSprite.anchor.set(0.5, 0.92);
  const heroNameLabel = new Text({
    text: opts.playerName,
    style: createCartoonLabelStyle('#fffef4', 15),
  });
  heroNameLabel.anchor.set(0.5, 1);
  heroContainer.addChild(heroShadow, heroSprite, heroNameLabel);
  actorLayer.addChild(heroContainer);

  // Follow-pet actor container
  const petContainer = new Container();
  const petShadow = new Graphics();
  petShadow.ellipse(0, 0, 22, 8).fill({ color: 0x162030, alpha: 0.3 });
  const petSprite = new Sprite();
  petContainer.addChild(petShadow, petSprite);
  actorLayer.addChild(petContainer);

  let petScaleXBase = 1;
  let petScaleYBase = 1;
  let heroScaleXBase = 1;
  let heroScaleYBase = 1;

  const updateHeroTextureScale = (tex: Texture | null): void => {
    if (!tex) return;
    const targetH = 104;
    const sc = targetH / Math.max(1, tex.height);
    heroScaleXBase = sc;
    heroScaleYBase = sc;
    heroSprite.texture = tex;
    heroSprite.scale.set(heroFacingLeft ? -heroScaleXBase : heroScaleXBase, heroScaleYBase);
    heroNameLabel.position.set(0, -targetH - 4);
  };
  updateHeroTextureScale(heroFrames.fIdle);

  const loadFollowPetVisual = async (speciesId: string): Promise<void> => {
    const spPath = getSpriteAssetPath(speciesId);
    const tex = await loadV2Texture(spPath);
    if (destroyed || !tex) return;
    const placement = resolveSpritePlacement(spPath, 0, 0, 72, false);
    petSprite.texture = tex;
    petSprite.anchor.set(placement.pixiFeetAnchorX, placement.pixiFeetAnchorY);
    petScaleXBase = placement.drawWidth / Math.max(1, tex.width);
    petScaleYBase = placement.drawHeight / Math.max(1, tex.height);
    petSprite.scale.set(petFacingLeft ? -petScaleXBase : petScaleXBase, petScaleYBase);
    petShadow.clear();
    petShadow
      .ellipse(0, 0, Math.max(18, placement.shadowRx * 0.9), Math.max(7, placement.shadowRy * 0.85))
      .fill({ color: 0x162030, alpha: 0.3 });
  };

  // Speech/Emote bubble container above player's head
  const bubbleBox = new Container();
  bubbleBox.visible = false;
  const bubbleBg = new Graphics();
  const bubbleText = new Text({
    text: '',
    style: new TextStyle({
      fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
      fontSize: 16,
      fontWeight: '800',
      fill: '#1e2c52',
    }),
  });
  bubbleText.anchor.set(0.5);
  bubbleBox.addChild(bubbleBg, bubbleText);
  bubbleLayer.addChild(bubbleBox);
  let bubbleTimer: number | null = null;

  const trackTween = (tw: gsap.core.Tween): void => {
    activeTweens.push(tw);
    const prev = tw.eventCallback('onComplete');
    tw.eventCallback('onComplete', () => {
      const i = activeTweens.indexOf(tw);
      if (i >= 0) activeTweens.splice(i, 1);
      if (typeof prev === 'function') prev();
    });
  };

  const spawnGroundRipple = (sx: number, sy: number, tint = 0xffe46b): void => {
    if (!texPortalRing || quality.reducedMotionActive || quality.tier === 'low') return;
    const ring = new Sprite(texPortalRing);
    ring.anchor.set(0.5);
    ring.position.set(sx, sy);
    ring.blendMode = 'add';
    ring.tint = tint;
    ring.width = 24;
    ring.height = 11;
    ring.alpha = 0.9;
    rippleLayer.addChild(ring);

    const tw = gsap.to(ring, {
      width: 96,
      height: 44,
      alpha: 0,
      duration: 0.44,
      ease: 'power2.out',
      onComplete: () => ring.destroy(),
    });
    trackTween(tw);
  };

  const walkToLogicPoint = (lx: number, ly: number, onArrive?: () => void): void => {
    const clamped = clampToWalkBounds(lx, ly, currentMap.walkBounds);
    walkTarget = clamped;
    onArriveCallback = onArrive ?? null;
    spawnGroundRipple(toStageX(clamped.x), toStageY(clamped.y));
  };

  bgSprite.on('pointertap', (ev) => {
    const local = ev.getLocalPosition(worldRoot);
    walkToLogicPoint(toLogicX(local.x), toLogicY(local.y));
  });

  const seedAmbientMotes = (map: MapDef): void => {
    for (let i = motes.length - 1; i >= 0; i -= 1) {
      if (!motes[i].burst) {
        motes[i].sprite.destroy();
        motes.splice(i, 1);
      }
    }
    if (!texSpark || quality.reducedMotionActive || quality.tier === 'low') return;
    const count = quality.tier === 'high' ? 18 : 9;
    const tint =
      map.ambience === 'snow'
        ? 0xe8f8ff
        : map.ambience === 'petals'
          ? 0xffd2e2
          : map.ambience === 'steam'
            ? 0xfff8e6
            : 0xffe994;

    for (let i = 0; i < count; i += 1) {
      const sp = new Sprite(texSpark);
      sp.anchor.set(0.5);
      sp.blendMode = 'add';
      sp.tint = tint;
      const x = 40 + Math.random() * (OVERWORLD_W - 80);
      const y = 40 + Math.random() * (OVERWORLD_H - 120);
      const baseScale = 0.06 + Math.random() * 0.1;
      sp.position.set(x, y);
      sp.scale.set(baseScale);
      fxLayer.addChild(sp);

      motes.push({
        sprite: sp,
        x,
        y,
        vx: map.ambience === 'petals' ? 14 + Math.random() * 14 : (Math.random() - 0.5) * 10,
        vy:
          map.ambience === 'snow' || map.ambience === 'petals'
            ? 14 + Math.random() * 14
            : -(8 + Math.random() * 14),
        phase: Math.random() * Math.PI * 2,
        baseScale,
      });
    }
  };

  const clearSceneEntities = (): void => {
    portalLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
    hotspotLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
    for (const n of npcNodes) n.container.destroy({ children: true });
    for (const w of wildActors) w.container.destroy({ children: true });
    portalRings.length = 0;
    hotspotSparks.length = 0;
    npcNodes.length = 0;
    wildActors.length = 0;
  };

  const populateMapScene = async (
    map: MapDef,
    spawnX?: number,
    spawnY?: number,
  ): Promise<void> => {
    await prewarmOverworldScene(map.id, opts.playerGender, followSpeciesId);
    if (destroyed) return;

    clearSceneEntities();
    bubbleBox.visible = false;
    if (bubbleTimer !== null) {
      window.clearTimeout(bubbleTimer);
      bubbleTimer = null;
    }
    currentMapId = map.id;
    currentMap = map;
    walkTarget = null;
    onArriveCallback = null;

    const bgTex = await loadV2Texture(map.bgImage);
    if (destroyed) return;
    if (bgTex) {
      bgSprite.texture = bgTex;
      bgSprite.width = OVERWORLD_W;
      bgSprite.height = OVERWORLD_H;
    }

    // Position hero & follow-pet cleanly at spawn point
    const clampedSpawn = clampToWalkBounds(
      spawnX ?? map.spawnPoint.x,
      spawnY ?? map.spawnPoint.y,
      map.walkBounds,
    );
    heroLx = clampedSpawn.x;
    heroLy = clampedSpawn.y;
    petLx = Math.max(map.walkBounds.minX, heroLx - 46);
    petLy = heroLy + 6;
    heroContainer.position.set(toStageX(heroLx), toStageY(heroLy));
    heroContainer.zIndex = heroContainer.y;
    petContainer.position.set(toStageX(petLx), toStageY(petLy));
    petContainer.zIndex = petContainer.y - 1;

    // 1. Portals (glowing squashed rotating rings + floating labels)
    for (const portal of map.portals) {
      const pCont = new Container();
      const px = toStageX(portal.x);
      const py = toStageY(portal.y);
      pCont.position.set(px, py);
      pCont.eventMode = 'static';
      pCont.cursor = 'pointer';

      const colorNum = parseHexColor(portal.color, 0x38bdf8);

      const glowDisc = new Graphics();
      glowDisc.ellipse(0, 0, 48, 22).fill({ color: colorNum, alpha: 0.24 });
      pCont.addChild(glowDisc);

      if (texPortalRing) {
        const ringWrap = new Container();
        ringWrap.scale.set(1, 0.44);
        const ringSp = new Sprite(texPortalRing);
        ringSp.anchor.set(0.5);
        ringSp.width = 108;
        ringSp.height = 108;
        ringSp.blendMode = 'add';
        ringSp.tint = colorNum;
        ringSp.alpha = 0.92;
        ringWrap.addChild(ringSp);
        pCont.addChild(ringWrap);
        portalRings.push(ringSp);
      }

      const label = new Text({
        text: `✦ ${portal.label}`,
        style: createCartoonLabelStyle('#fffef4', 15),
      });
      label.anchor.set(0.5, 1);
      label.position.set(0, -24);
      pCont.addChild(label);

      pCont.on('pointerover', () => {
        pCont.scale.set(1.08);
      });
      pCont.on('pointerout', () => {
        pCont.scale.set(1);
      });
      pCont.on('pointertap', (ev) => {
        ev.stopPropagation();
        walkToLogicPoint(portal.x, portal.y, () => opts.onEnterPortal(portal));
      });

      portalLayer.addChild(pCont);
    }

    // 2. Interactive Hotspots & Cozy Home Easter Eggs
    const addSpotMarker = (
      lx: number,
      ly: number,
      labelStr: string,
      colorHex: string | undefined,
      payload: OverworldSpotInteraction,
    ): void => {
      const sCont = new Container();
      sCont.position.set(toStageX(lx), toStageY(ly));
      sCont.eventMode = 'static';
      sCont.cursor = 'pointer';

      const hit = new Graphics();
      hit.circle(0, 0, 34).fill({ color: parseHexColor(colorHex, 0xffd252), alpha: 0.01 });
      sCont.addChild(hit);

      if (texSpark) {
        const star = new Sprite(texSpark);
        star.anchor.set(0.5);
        star.blendMode = 'add';
        star.tint = parseHexColor(colorHex, 0xffe478);
        star.width = 36;
        star.height = 36;
        star.alpha = 0.88;
        sCont.addChild(star);
        hotspotSparks.push(star);
      }

      const tag = new Text({
        text: labelStr,
        style: createCartoonLabelStyle('#fff3b8', 15),
      });
      tag.anchor.set(0.5, 1);
      tag.position.set(0, -18);
      tag.alpha = 0.92;
      sCont.addChild(tag);

      sCont.on('pointerover', () => {
        sCont.scale.set(1.1);
      });
      sCont.on('pointerout', () => {
        sCont.scale.set(1);
      });
      sCont.on('pointertap', (ev) => {
        ev.stopPropagation();
        walkToLogicPoint(lx, Math.max(map.walkBounds.minY + 12, ly + 40), () =>
          opts.onInteractSpot(payload),
        );
      });
      hotspotLayer.addChild(sCont);
    };

    if (map.hotspots) {
      for (const hs of map.hotspots as readonly MapHotspotDef[]) {
        addSpotMarker(hs.x, hs.y, hs.label, hs.color, {
          kind: 'hotspot',
          id: hs.id,
          label: hs.label,
          title: hs.label,
          description: hs.subtitle ?? `前往体验「${hs.label}」`,
          action: hs.action,
        });
      }
    }
    if (map.easterEggs) {
      for (const egg of map.easterEggs as readonly MapEasterEggDef[]) {
        addSpotMarker(egg.x + egg.w * 0.5, egg.y + egg.h * 0.5, egg.label, '#ffe066', {
          kind: 'easter_egg',
          id: egg.id,
          label: egg.label,
          title: egg.title,
          description: egg.text,
          rewardPearls: egg.rewardPearls,
        });
      }
    }

    // 3. Optically Grounded NPCs
    for (let i = 0; i < map.npcs.length; i += 1) {
      const npc = map.npcs[i]!;
      const npcPath = getNpcAssetPath(npc.npcKey);
      const tex = await loadV2Texture(npcPath);
      if (destroyed || !tex) continue;

      const placement = resolveSpritePlacement(npcPath, 0, 0, 108, npc.facing === 'left');
      const nCont = new Container();
      nCont.position.set(toStageX(npc.x), toStageY(npc.y));
      nCont.zIndex = nCont.y;
      nCont.eventMode = 'static';
      nCont.cursor = 'pointer';

      const sh = new Graphics();
      sh.ellipse(0, 0, Math.max(22, placement.shadowRx), Math.max(8, placement.shadowRy)).fill({
        color: 0x162030,
        alpha: 0.34,
      });

      const sp = new Sprite(tex);
      sp.anchor.set(placement.pixiFeetAnchorX, placement.pixiFeetAnchorY);
      const scX = (placement.drawWidth / Math.max(1, tex.width)) * (npc.facing === 'left' ? -1 : 1);
      const scY = placement.drawHeight / Math.max(1, tex.height);
      sp.scale.set(scX, scY);

      const titleLabel = new Text({
        text: `${npc.name} ${npc.title}`,
        style: createCartoonLabelStyle('#ffe87a', 15),
      });
      titleLabel.anchor.set(0.5, 1);
      titleLabel.position.set(0, -114);

      nCont.addChild(sh, sp, titleLabel);

      nCont.on('pointerover', () => {
        titleLabel.scale.set(1.07);
      });
      nCont.on('pointerout', () => {
        titleLabel.scale.set(1);
      });
      nCont.on('pointertap', (ev) => {
        ev.stopPropagation();
        const standX = npc.x + (heroLx < npc.x ? -46 : 46);
        const standY = npc.y + 12;
        walkToLogicPoint(standX, standY, () => opts.onInteractNpc(npc));
      });

      actorLayer.addChild(nCont);
      npcNodes.push({ npc, container: nCont, sprite: sp, baseScaleY: scY, phase: i * 1.1 });
    }

    // 4. Lively Patrolling Wild Spawns on outdoor/wild maps (enforcing clean spacing so labels never overlap)
    const visibleWildCount = Math.min(4, map.maxVisibleWild, map.wildSpawns.length > 0 ? 4 : 0);
    const placedWildPts: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < visibleWildCount; i += 1) {
      const def = map.wildSpawns[i % map.wildSpawns.length]!;
      const isShiny = Boolean(def.shinyChance && i === 0 && def.shinyChance >= 0.08);
      const spPath = getSpriteAssetPath(def.speciesId, isShiny);
      const tex = await loadV2Texture(spPath);
      if (destroyed || !tex) continue;

      const spMeta = getSpecies(def.speciesId);
      const level = Math.round((def.minLevel + def.maxLevel) / 2);
      const spanX = Math.max(220, map.walkBounds.maxX - map.walkBounds.minX - 180);
      const slotLx = map.walkBounds.minX + 90 + ((i + 0.5) / Math.max(1, visibleWildCount)) * spanX;
      const slotLy =
        map.walkBounds.minY + 42 + ((i % 2) * 0.42 + 0.18) * (map.walkBounds.maxY - map.walkBounds.minY - 76);

      let candLx = def.anchor?.x ?? slotLx;
      let candLy = def.anchor?.y ?? slotLy;
      const tooClose = placedWildPts.some(
        (pt) => Math.hypot(pt.x - candLx, pt.y - candLy) < 115,
      );
      if (tooClose) {
        candLx = slotLx;
        candLy = slotLy;
      }
      const startPt = clampToWalkBounds(candLx, candLy, map.walkBounds);
      placedWildPts.push(startPt);

      const placement = resolveSpritePlacement(spPath, 0, 0, 74, false);
      const wCont = new Container();
      wCont.position.set(toStageX(startPt.x), toStageY(startPt.y));
      wCont.zIndex = wCont.y;
      wCont.eventMode = 'static';
      wCont.cursor = 'pointer';

      const sh = new Graphics();
      sh.ellipse(0, 0, Math.max(18, placement.shadowRx * 0.9), Math.max(7, placement.shadowRy * 0.85)).fill({
        color: isShiny ? 0xffd24c : 0x162030,
        alpha: isShiny ? 0.45 : 0.3,
      });

      const sp = new Sprite(tex);
      sp.anchor.set(placement.pixiFeetAnchorX, placement.pixiFeetAnchorY);
      const scX = placement.drawWidth / Math.max(1, tex.width);
      const scY = placement.drawHeight / Math.max(1, tex.height);
      sp.scale.set(scX, scY);

      const lbl = new Text({
        text: `${spMeta.name} Lv.${level}`,
        style: createCartoonLabelStyle(isShiny ? '#ffe45e' : '#d8f6ff', 15),
      });
      lbl.anchor.set(0.5, 1);
      lbl.position.set(0, -78);

      wCont.addChild(sh, sp, lbl);

      const enc: WildOverworldEncounter = {
        speciesId: def.speciesId,
        name: spMeta.name,
        level,
        isShiny,
      };
      const wildNode: WildActorRuntime = {
        enc,
        container: wCont,
        sprite: sp,
        shadow: sh,
        sortY: wCont.y,
        lx: startPt.x,
        ly: startPt.y,
        targetLx: startPt.x,
        targetLy: startPt.y,
        waitSec: 1.2 + i * 0.7,
        phase: i * 1.4,
        baseScaleX: scX,
        baseScaleY: scY,
      };

      wCont.on('pointertap', (ev) => {
        ev.stopPropagation();
        walkToLogicPoint(wildNode.lx, wildNode.ly + 14, () => opts.onEncounterWild(enc));
      });

      actorLayer.addChild(wCont);
      wildActors.push(wildNode);
    }

    seedAmbientMotes(map);
    await loadFollowPetVisual(followSpeciesId);
  };

  await populateMapScene(currentMap);
  if (destroyed) {
    stageHandle.destroy();
    return {
      backend: stageHandle.backend,
      setMap: async () => {},
      setFollowPet: async () => {},
      walkToLogicPoint: () => {},
      showSpeechBubble: () => {},
      playHealSparkle: () => {},
      setQuality: () => {},
      getDiagnostics: () => ({
        mapId: currentMapId,
        heroX: heroLx,
        heroY: heroLy,
        npcCount: 0,
        wildCount: 0,
        portalCount: 0,
      }),
      destroy: () => {},
    };
  }

  opts.onReady?.({ backend: stageHandle.backend, mapId: currentMapId });

  const onKeyDown = (ev: KeyboardEvent): void => {
    const tag = (ev.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    const k = ev.key.toLowerCase();
    if (k === 'w' || k === 'a' || k === 's' || k === 'd' || k.startsWith('arrow')) {
      keysHeld.add(k);
      walkTarget = null;
      onArriveCallback = null;
    }
  };
  const onKeyUp = (ev: KeyboardEvent): void => {
    keysHeld.delete(ev.key.toLowerCase());
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);

  const onTick = (ticker: { deltaMS: number }): void => {
    if (destroyed) return;
    const dt = Math.min(0.05, ticker.deltaMS / 1000);
    elapsed += dt;

    // 1. Hero movement (WASD/Arrows or click-to-walk target)
    let moveX = 0;
    let moveY = 0;
    if (keysHeld.has('a') || keysHeld.has('arrowleft')) moveX -= 1;
    if (keysHeld.has('d') || keysHeld.has('arrowright')) moveX += 1;
    if (keysHeld.has('w') || keysHeld.has('arrowup')) moveY -= 1;
    if (keysHeld.has('s') || keysHeld.has('arrowdown')) moveY += 1;

    let moving = false;
    const speedLogic = 215;

    if (moveX !== 0 || moveY !== 0) {
      const len = Math.hypot(moveX, moveY) || 1;
      const nx = heroLx + (moveX / len) * speedLogic * dt;
      const ny = heroLy + (moveY / len) * speedLogic * dt;
      const clamped = clampToWalkBounds(nx, ny, currentMap.walkBounds);
      heroLx = clamped.x;
      heroLy = clamped.y;
      heroFacingLeft = moveX < -0.1 ? true : moveX > 0.1 ? false : heroFacingLeft;
      heroFacingBack = moveY < -0.1 ? true : moveY > 0.1 ? false : heroFacingBack;
      moving = true;
    } else if (walkTarget) {
      const dx = walkTarget.x - heroLx;
      const dy = walkTarget.y - heroLy;
      const dist = Math.hypot(dx, dy);
      if (dist <= 8) {
        heroLx = walkTarget.x;
        heroLy = walkTarget.y;
        walkTarget = null;
        const cb = onArriveCallback;
        onArriveCallback = null;
        cb?.();
      } else {
        const step = Math.min(dist, speedLogic * dt);
        heroLx += (dx / dist) * step;
        heroLy += (dy / dist) * step;
        heroFacingLeft = dx < -2 ? true : dx > 2 ? false : heroFacingLeft;
        heroFacingBack = dy < -4 ? true : dy > 4 ? false : heroFacingBack;
        moving = true;
      }
    }

    // 3-frame hero walk cycle & facing flip
    if (moving) {
      walkCyclePhase += dt * 9.5;
      const frameIdx = Math.floor(walkCyclePhase) % 4;
      const tex = heroFacingBack
        ? frameIdx === 1
          ? heroFrames.bStep1
          : frameIdx === 3
            ? heroFrames.bStep2
            : heroFrames.bIdle
        : frameIdx === 1
          ? heroFrames.fStep1
          : frameIdx === 3
            ? heroFrames.fStep2
            : heroFrames.fIdle;
      updateHeroTextureScale(tex ?? heroFrames.fIdle);
    } else {
      updateHeroTextureScale(heroFacingBack ? heroFrames.bIdle : heroFrames.fIdle);
    }

    const heroSx = toStageX(heroLx);
    const heroSy = toStageY(heroLy);
    heroContainer.position.set(heroSx, heroSy);
    heroContainer.zIndex = heroSy;
    if (bubbleBox.visible) {
      bubbleBox.position.set(heroSx, heroSy - 162);
    }

    // 2. Follow-pet spring lag trailing + lively hop bob
    const desiredPetLx = heroLx + (heroFacingLeft ? 48 : -48);
    const desiredPetLy = heroLy + 8;
    const pdx = desiredPetLx - petLx;
    const pdy = desiredPetLy - petLy;
    const pDist = Math.hypot(pdx, pdy);
    if (pDist > 4) {
      const pull = Math.min(1, dt * 4.8);
      petLx += pdx * pull;
      petLy += pdy * pull;
      petFacingLeft = pdx < -1.5 ? true : pdx > 1.5 ? false : petFacingLeft;
    }
    const petHop =
      !quality.reducedMotionActive && pDist > 10
        ? Math.abs(Math.sin(elapsed * 11)) * 9
        : !quality.reducedMotionActive
          ? Math.sin(elapsed * 2.8) * 2.2
          : 0;
    const petSx = toStageX(petLx);
    const petSy = toStageY(petLy);
    petContainer.position.set(petSx, petSy);
    petContainer.zIndex = petSy - 0.5;
    petSprite.position.set(0, -petHop);
    petSprite.scale.set(petFacingLeft ? -petScaleXBase : petScaleXBase, petScaleYBase);

    // 3. Portal vortex rotation & hotspot twinkle
    if (!quality.reducedMotionActive) {
      for (const ring of portalRings) {
        ring.rotation += dt * 0.9;
      }
      for (let i = 0; i < hotspotSparks.length; i += 1) {
        const s = hotspotSparks[i]!;
        const pulse = 0.84 + 0.24 * Math.sin(elapsed * 3.1 + i * 1.3);
        s.scale.set(pulse * (36 / Math.max(1, s.texture.width)));
        s.rotation += dt * 0.45;
      }
      for (const n of npcNodes) {
        n.sprite.scale.y = n.baseScaleY * (1 + 0.018 * Math.sin(elapsed * 2.4 + n.phase));
      }
    }

    // 4. Wild spawns gentle patrol
    if (!quality.reducedMotionActive) {
      for (const w of wildActors) {
        const wdx = w.targetLx - w.lx;
        const wdy = w.targetLy - w.ly;
        const wd = Math.hypot(wdx, wdy);
        if (wd > 4) {
          const step = Math.min(wd, 48 * dt);
          w.lx += (wdx / wd) * step;
          w.ly += (wdy / wd) * step;
          w.sprite.scale.x = wdx < 0 ? -w.baseScaleX : w.baseScaleX;
          w.sprite.position.y = -Math.abs(Math.sin(elapsed * 7 + w.phase)) * 5;
        } else {
          w.sprite.position.y = -Math.sin(elapsed * 2.5 + w.phase) * 2;
          w.waitSec -= dt;
          if (w.waitSec <= 0) {
            w.waitSec = 2.0 + Math.random() * 2.8;
            const nextPt = clampToWalkBounds(
              w.lx + (Math.random() - 0.5) * 140,
              w.ly + (Math.random() - 0.5) * 70,
              currentMap.walkBounds,
            );
            w.targetLx = nextPt.x;
            w.targetLy = nextPt.y;
          }
        }
        w.container.position.set(toStageX(w.lx), toStageY(w.ly));
        w.container.zIndex = w.container.y;
      }
    }

    // 5. Ambient & burst particles
    for (let i = motes.length - 1; i >= 0; i -= 1) {
      const m = motes[i]!;
      if (m.burst) {
        m.age = (m.age ?? 0) + dt;
        const life = m.life ?? 0.8;
        if (m.age >= life) {
          m.sprite.destroy();
          motes.splice(i, 1);
          continue;
        }
        const t = m.age / life;
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        m.sprite.position.set(m.x, m.y);
        m.sprite.alpha = t < 0.2 ? t / 0.2 : Math.max(0, 1 - (t - 0.2) / 0.8);
      } else {
        m.x += m.vx * dt + Math.sin(elapsed * 0.8 + m.phase) * 6 * dt;
        m.y += m.vy * dt;
        if (m.y < 20) m.y = OVERWORLD_H - 90;
        if (m.y > OVERWORLD_H - 60) m.y = 30;
        if (m.x > OVERWORLD_W - 20) m.x = 30;
        if (m.x < 20) m.x = OVERWORLD_W - 30;
        m.sprite.position.set(m.x, m.y);
        m.sprite.alpha = 0.22 + 0.36 * (0.5 + 0.5 * Math.sin(elapsed * 2 + m.phase));
      }
    }
  };

  app.ticker.add(onTick);

  return {
    backend: stageHandle.backend,
    setMap: async (mapId, spawnX, spawnY) => {
      if (destroyed) return;
      const nextMap = MAPS[mapId];
      if (!nextMap) return;
      await populateMapScene(nextMap, spawnX, spawnY);
    },
    setFollowPet: async (speciesId) => {
      if (destroyed) return;
      followSpeciesId = speciesId;
      await loadFollowPetVisual(speciesId);
    },
    walkToLogicPoint,
    showSpeechBubble: (text) => {
      if (destroyed || !text.trim()) return;
      bubbleText.text = text.trim().slice(0, 26);
      const padX = 16;
      const bw = Math.max(88, bubbleText.width + padX * 2);
      const bh = 38;
      bubbleBg.clear();
      bubbleBg
        .roundRect(-bw / 2, -bh / 2, bw, bh, 16)
        .fill({ color: 0xfffef6, alpha: 0.96 })
        .stroke({ width: 2.5, color: 0xe6a230 });
      bubbleBg
        .moveTo(-7, bh / 2 - 1)
        .lineTo(0, bh / 2 + 8)
        .lineTo(7, bh / 2 - 1)
        .fill({ color: 0xfffef6, alpha: 0.96 });
      bubbleBox.position.set(heroContainer.x, heroContainer.y - 162);
      bubbleBox.visible = true;
      bubbleBox.alpha = 1;
      if (bubbleTimer !== null) window.clearTimeout(bubbleTimer);
      bubbleTimer = window.setTimeout(() => {
        bubbleBox.visible = false;
      }, 3200);
    },
    playHealSparkle: () => {
      if (destroyed || !texSpark || quality.reducedMotionActive || quality.tier === 'low') return;
      const cx = heroContainer.x;
      const cy = heroContainer.y - 46;
      for (let i = 0; i < 16; i += 1) {
        const sp = new Sprite(texSpark);
        sp.anchor.set(0.5);
        sp.blendMode = 'add';
        sp.tint = i % 2 === 0 ? 0x62f298 : 0xffe478;
        const ang = (Math.PI * 2 * i) / 16;
        const spd = 65 + Math.random() * 75;
        const baseScale = 0.14 + Math.random() * 0.12;
        sp.position.set(cx, cy);
        sp.scale.set(baseScale);
        fxLayer.addChild(sp);
        motes.push({
          sprite: sp,
          x: cx,
          y: cy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 45,
          phase: 0,
          baseScale,
          burst: true,
          age: 0,
          life: 0.85,
        });
      }
    },
    setQuality: (next) => {
      if (destroyed) return;
      const changed =
        next.tier !== quality.tier || next.reducedMotionActive !== quality.reducedMotionActive;
      quality = next;
      if (changed) seedAmbientMotes(currentMap);
    },
    getDiagnostics: () => ({
      mapId: currentMapId,
      heroX: Math.round(heroLx),
      heroY: Math.round(heroLy),
      npcCount: npcNodes.length,
      wildCount: wildActors.length,
      portalCount: currentMap.portals.length,
    }),
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      if (bubbleTimer !== null) window.clearTimeout(bubbleTimer);
      for (const tw of activeTweens) tw.kill();
      activeTweens.length = 0;
      try {
        app.ticker.remove(onTick);
      } catch {
        // Ignore teardown race
      }
      stageHandle.destroy();
    },
  };
}
