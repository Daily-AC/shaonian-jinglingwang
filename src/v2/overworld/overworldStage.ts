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
  getHeroRigManifestPath,
  getHeroWalkPaths,
  getNpcAssetPath,
  getSpeciesRigManifestPath,
  prewarmOverworldScene,
} from '../runtime/scenePrewarmer.ts';
import { createRig2DInstance, type Rig2DInstance } from '../runtime/rig2d.ts';
import { resolveSpritePlacement } from '../runtime/spriteAnchors.ts';
import {
  getNpcLogicOffset,
  getNpcSafeScale,
  getPortalLogicOffset,
  getSpotLogicOffset,
} from './mapLayoutSafeOffsets.ts';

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
  readonly rewardStamps?: number;
}

export interface MountOverworldStageOptions {
  hostEl: HTMLElement;
  initialMapId: MapId;
  initialClaimedSpots?: ReadonlySet<string>;
  playerGender: 'boy' | 'girl';
  playerName: string;
  followSpeciesId: string;
  equippedCostumeId?: string;
  quality: V2QualityState;
  onEnterPortal: (portal: PortalDef) => void;
  onInteractNpc: (npc: NpcDef) => void;
  onEncounterWild: (enc: WildOverworldEncounter) => void;
  onInteractSpot: (spot: OverworldSpotInteraction) => void;
  onReady?: (info: { backend: V2RendererBackend; mapId: MapId }) => void;
}

const HERO_TARGET_H = 150;
const NPC_TARGET_H = 152;
const WILD_TARGET_H = 88;

const OVERWORLD_COSTUME_SPRITES: Record<string, { boy: string; girl: string }> = {
  cute_duck: { boy: './assets/npcs/costumes/boy_duck.png', girl: './assets/npcs/costumes/girl_duck.png' },
  cool_guy: { boy: './assets/npcs/costumes/boy_cool.png', girl: './assets/npcs/costumes/girl_cool.png' },
  sprite_knight: { boy: './assets/npcs/costumes/boy_knight.png', girl: './assets/npcs/costumes/girl_knight.png' },
  ice_penguin: { boy: './assets/npcs/costumes/boy_penguin.png', girl: './assets/npcs/costumes/girl_penguin.png' },
  king_crown: { boy: './assets/npcs/costumes/boy_king.png', girl: './assets/npcs/costumes/girl_king.png' },
};

function resolveFollowPetTargetHeight(speciesId: string): number {
  const sp = getSpecies(speciesId);
  if (sp.isMega || sp.isLegendary) return 132;
  if (sp.id !== sp.baseStageId) {
    return sp.evolvesTo ? 108 : 124;
  }
  return 94;
}

export interface OverworldStageController {
  readonly backend: V2RendererBackend;
  setMap: (mapId: MapId, spawnX?: number, spawnY?: number) => Promise<void>;
  setFollowPet: (speciesId: string) => Promise<void>;
  setHeroCostume: (costumeId?: string) => Promise<void>;
  walkToLogicPoint: (lx: number, ly: number, onArrive?: () => void) => void;
  walkToPortal: (targetMap: MapId) => boolean;
  walkToNearestWild: () => boolean;
  setDialogueActive: (active: boolean, speakingNpcId?: string | null, hideWorldMarkers?: boolean) => void;
  clearTransientEffects: () => void;
  setClaimedSpots: (ids: ReadonlySet<string>) => void;
  showSpeechBubble: (text: string) => void;
  playHealSparkle: () => void;
  playRewardFlyToHud: (count?: number) => void;
  setQuality: (quality: V2QualityState) => void;
  getDiagnostics: () => {
    mapId: MapId;
    heroX: number;
    heroY: number;
    npcCount: number;
    wildCount: number;
    portalCount: number;
    heroHeightPx: number;
    petHeightPx: number;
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
  label: Text;
  battleCue: Text;
  headXRight: number;
  headXLeft: number;
  lx: number;
  ly: number;
  targetLx: number;
  targetLy: number;
  waitSec: number;
  phase: number;
  baseScaleX: number;
  baseScaleY: number;
}

type SpotBadgeKey = 'heal' | 'workshop' | 'wardrobe' | 'summon' | 'play' | 'explore';

interface SpotAffordanceSpec {
  readonly badgeKey: SpotBadgeKey;
  readonly hoverCue: string;
}

interface SpotMarkerRuntime {
  id: string;
  isRepeatableHeal: boolean;
  stageX: number;
  stageY: number;
  badge: Sprite | null;
  badgeBaseY: number;
  badgeBaseScale: number;
  badgeHalo: Graphics;
  tag: Text;
  verbCue: Text;
  unclaimedCue: string;
  claimedCue: string;
  hovered: boolean;
  phase: number;
}

function isHealingSpotMeta(id: string, action?: string): boolean {
  return (
    id === 'egg_home_bed' ||
    id === 'egg_sb_heal_machine' ||
    id === 'egg_r15_sign' ||
    action === 'heal' ||
    action === 'hotspring'
  );
}

interface FlyingPearlMote {
  sprite: Sprite;
  sx: number;
  sy: number;
  cx: number;
  cy: number;
  tx: number;
  ty: number;
  age: number;
  delay: number;
  duration: number;
  baseScale: number;
}

function formatNpcRoleTitle(raw: string | undefined): string {
  if (!raw) return '';
  return raw.replace(/^[<《\s]+|[>》\s]+$/g, '').trim();
}

/**
 * Global reusable interactive-spot affordance resolver shared across ALL 15 maps.
 * Maps every hotspot & easter egg to its semantic floating circular icon + verb hover cue.
 */
function resolveSpotAffordance(payload: OverworldSpotInteraction): SpotAffordanceSpec {
  const id = payload.id;
  const act = payload.action ?? '';
  if (id === 'egg_home_bed') {
    return { badgeKey: 'heal', hoverCue: '点击休息 · 恢复全队体力' };
  }
  if (id === 'egg_sb_heal_machine' || act === 'heal') {
    return { badgeKey: 'heal', hoverCue: '点击治疗 · 精灵治疗仪' };
  }
  if (id === 'egg_r15_sign' || act === 'hotspring') {
    return { badgeKey: 'heal', hoverCue: '点击泡汤 · 舒缓恢复体力' };
  }
  if (act === 'ev_workshop' || id === 'home_bunny_workshop') {
    return { badgeKey: 'workshop', hoverCue: '点击进入 · 分配努力值' };
  }
  if (act === 'manor_cook') {
    return { badgeKey: 'workshop', hoverCue: '点击烹饪 · 秘制升级大餐' };
  }
  if (act === 'manor_farm') {
    return { badgeKey: 'workshop', hoverCue: '点击种植 · 收获果园作物' };
  }
  if (id === 'egg_home_wardrobe' || act === 'costume') {
    return { badgeKey: 'wardrobe', hoverCue: '点击整理 · 换装与小惊喜' };
  }
  if (act === 'summon_altar') {
    return { badgeKey: 'summon', hoverCue: '点击契约 · 每日免费召唤' };
  }
  if (act === 'manor_games') {
    return { badgeKey: 'play', hoverCue: '点击游玩 · 翻牌赢经验' };
  }
  if (id === 'egg_lx_circus') {
    return { badgeKey: 'play', hoverCue: '点击探索 · 马戏团舞台彩蛋' };
  }
  if (payload.rewardPearls) {
    return { badgeKey: 'explore', hoverCue: '点击探索 · 发现惊喜珍珠' };
  }
  return { badgeKey: 'explore', hoverCue: '点击查看 · 探索场景彩蛋' };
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
    stroke: { color: '#3e1f0d', width: 4.5, join: 'round' },
    dropShadow: {
      color: '#3e1f0d',
      alpha: 0.44,
      blur: 0,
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
  let walkCyclePhase = 0;

  let petLx = heroLx - 44;
  let petLy = heroLy + 8;
  let petFacingLeft = false;
  let petSideSign: 1 | -1 = -1;
  let dialogueActive = false;

  const keysHeld = new Set<string>();
  const activeTweens: gsap.core.Tween[] = [];
  const portalRings: Sprite[] = [];
  const spotMarkers: SpotMarkerRuntime[] = [];
  let claimedSpotIds: ReadonlySet<string> = new Set(opts.initialClaimedSpots ?? []);
  const flyingPearls: FlyingPearlMote[] = [];
  const npcNodes: Array<{
    npc: NpcDef;
    container: Container;
    sprite: Sprite;
    baseScaleXAbs: number;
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
      setHeroCostume: async () => {},
      walkToLogicPoint: () => {},
      walkToPortal: () => false,
      walkToNearestWild: () => false,
      setDialogueActive: () => {},
      clearTransientEffects: () => {},
      setClaimedSpots: () => {},
      showSpeechBubble: () => {},
      playHealSparkle: () => {},
      playRewardFlyToHud: () => {},
      setQuality: () => {},
      getDiagnostics: () => ({
        mapId: currentMapId,
        heroX: heroLx,
        heroY: heroLy,
        npcCount: 0,
        wildCount: 0,
        portalCount: 0,
        heroHeightPx: HERO_TARGET_H,
        petHeightPx: 94,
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
      setHeroCostume: async () => {},
      walkToLogicPoint: () => {},
      walkToPortal: () => false,
      walkToNearestWild: () => false,
      setDialogueActive: () => {},
      clearTransientEffects: () => {},
      setClaimedSpots: () => {},
      showSpeechBubble: () => {},
      playHealSparkle: () => {},
      playRewardFlyToHud: () => {},
      setQuality: () => {},
      getDiagnostics: () => ({
        mapId: currentMapId,
        heroX: heroLx,
        heroY: heroLy,
        npcCount: 0,
        wildCount: 0,
        portalCount: 0,
        heroHeightPx: HERO_TARGET_H,
        petHeightPx: 94,
      }),
      destroy: () => {},
    };
  }

  const app = stageHandle.app;

  // Load shared FX, global spot affordance signifiers, reward pearl & hero walk frames
  const walkPaths = getHeroWalkPaths(opts.playerGender);
  const [
    texPortalRing,
    texSpark,
    texSpotHeal,
    texSpotWorkshop,
    texSpotWardrobe,
    texSpotSummon,
    texSpotPlay,
    texSpotExplore,
    texPearlReward,
    ...heroWalkTexList
  ] = await Promise.all([
    loadV2Texture('./assets/v2/overworld/portal_ring.png'),
    loadV2Texture('./assets/v2/loading/loading_spark_star.png'),
    loadV2Texture('./assets/v2/overworld/spot_heal.png'),
    loadV2Texture('./assets/v2/overworld/spot_workshop.png'),
    loadV2Texture('./assets/v2/overworld/spot_wardrobe.png'),
    loadV2Texture('./assets/v2/overworld/spot_summon.png'),
    loadV2Texture('./assets/v2/overworld/spot_play.png'),
    loadV2Texture('./assets/v2/overworld/spot_explore.png'),
    loadV2Texture('./assets/v2/overworld/icon_pearl_reward.png'),
    ...walkPaths.map((p) => loadV2Texture(p)),
  ]);

  const spotBadgeTextures: Record<SpotBadgeKey, Texture | null> = {
    heal: texSpotHeal,
    workshop: texSpotWorkshop,
    wardrobe: texSpotWardrobe,
    summon: texSpotSummon,
    play: texSpotPlay,
    explore: texSpotExplore,
  };

  if (destroyed) {
    stageHandle.destroy();
    return {
      backend: stageHandle.backend,
      setMap: async () => {},
      setFollowPet: async () => {},
      setHeroCostume: async () => {},
      walkToLogicPoint: () => {},
      walkToPortal: () => false,
      walkToNearestWild: () => false,
      setDialogueActive: () => {},
      clearTransientEffects: () => {},
      setClaimedSpots: () => {},
      showSpeechBubble: () => {},
      playHealSparkle: () => {},
      playRewardFlyToHud: () => {},
      setQuality: () => {},
      getDiagnostics: () => ({
        mapId: currentMapId,
        heroX: heroLx,
        heroY: heroLy,
        npcCount: 0,
        wildCount: 0,
        portalCount: 0,
        heroHeightPx: HERO_TARGET_H,
        petHeightPx: 94,
      }),
      destroy: () => {},
    };
  }

  const heroFrames: {
    fIdle: { tex: Texture | null; path: string };
    fStep1: { tex: Texture | null; path: string };
    fStep2: { tex: Texture | null; path: string };
  } = {
    fIdle: { tex: heroWalkTexList[0] ?? null, path: walkPaths[0]! },
    fStep1: { tex: heroWalkTexList[1] ?? null, path: walkPaths[1]! },
    fStep2: { tex: heroWalkTexList[2] ?? null, path: walkPaths[2]! },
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
  const tooltipLayer = new Container();
  const bubbleLayer = new Container();

  worldRoot.addChild(
    bgLayer,
    portalLayer,
    rippleLayer,
    hotspotLayer,
    actorLayer,
    fxLayer,
    tooltipLayer,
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
  heroShadow.ellipse(0, 0, 34, 12).fill({ color: 0x162030, alpha: 0.34 });
  const heroSprite = new Sprite(heroFrames.fIdle.tex ?? undefined);
  heroSprite.anchor.set(0.5, 0.96);
  const heroNameLabel = new Text({
    text: opts.playerName,
    style: createCartoonLabelStyle('#fffef4', 16),
  });
  heroNameLabel.anchor.set(0.5, 1);
  heroContainer.addChild(heroShadow, heroSprite, heroNameLabel);
  actorLayer.addChild(heroContainer);

  // Mount live 60 FPS Nano Banana 3 Rig2D puppet when available for this hero gender
  let heroRig: Rig2DInstance | null = null;
  const heroRigPath = getHeroRigManifestPath(opts.playerGender);
  if (heroRigPath) {
    const built = await createRig2DInstance(heroRigPath, HERO_TARGET_H);
    if (destroyed) {
      built?.destroy();
      stageHandle.destroy();
      return {
        backend: stageHandle.backend,
        setMap: async () => {},
        setFollowPet: async () => {},
        setHeroCostume: async () => {},
        walkToLogicPoint: () => {},
        walkToPortal: () => false,
        walkToNearestWild: () => false,
        setDialogueActive: () => {},
        clearTransientEffects: () => {},
        setClaimedSpots: () => {},
        showSpeechBubble: () => {},
        playHealSparkle: () => {},
        playRewardFlyToHud: () => {},
        setQuality: () => {},
        getDiagnostics: () => ({
          mapId: currentMapId,
          heroX: heroLx,
          heroY: heroLy,
          npcCount: 0,
          wildCount: 0,
          portalCount: 0,
          heroHeightPx: HERO_TARGET_H,
          petHeightPx: 94,
        }),
        destroy: () => {},
      };
    }
    if (built) {
      heroRig = built;
      heroContainer.addChildAt(heroRig.container, 1);
      heroSprite.visible = false;
      const head = heroRig.getHeadAnchor();
      heroNameLabel.position.set(head.x, head.topY - 14);
    }
  }

  // Follow-pet actor container
  const petContainer = new Container();
  const petShadow = new Graphics();
  petShadow.ellipse(0, 0, 28, 10).fill({ color: 0x162030, alpha: 0.3 });
  const petSprite = new Sprite();
  petContainer.addChild(petShadow, petSprite);
  actorLayer.addChild(petContainer);

  let petRig: Rig2DInstance | null = null;
  let petRigSpeciesId: string | null = null;
  let petScaleXBase = 1;
  let petScaleYBase = 1;
  let petRenderedH = resolveFollowPetTargetHeight(followSpeciesId);
  let heroScaleXBase = 1;
  let heroScaleYBase = 1;

  const updateHeroFrame = (frame: { tex: Texture | null; path: string }): void => {
    if (!frame.tex) return;
    const placement = resolveSpritePlacement(frame.path, 0, 0, HERO_TARGET_H, heroFacingLeft);
    heroSprite.texture = frame.tex;
    heroSprite.anchor.set(placement.pixiFeetAnchorX, placement.pixiFeetAnchorY);
    heroScaleXBase = placement.drawWidth / Math.max(1, frame.tex.width);
    heroScaleYBase = placement.drawHeight / Math.max(1, frame.tex.height);
    heroSprite.scale.set(heroFacingLeft ? -heroScaleXBase : heroScaleXBase, heroScaleYBase);
    heroNameLabel.position.set(placement.headX, placement.headTopY - 14);
  };
  updateHeroFrame(heroFrames.fIdle);

  let customCostumeFrame: { tex: Texture; path: string } | null = null;
  let costumeLoadSeq = 0;

  const loadHeroCostumeVisual = async (costumeId?: string): Promise<void> => {
    const seq = ++costumeLoadSeq;
    const entry = costumeId ? OVERWORLD_COSTUME_SPRITES[costumeId] : undefined;
    if (!entry) {
      customCostumeFrame = null;
      if (heroRig) {
        heroRig.container.visible = true;
        heroSprite.visible = false;
      } else {
        heroSprite.visible = true;
        updateHeroFrame(heroFrames.fIdle);
      }
      return;
    }
    const path = entry[opts.playerGender];
    const tex = await loadV2Texture(path);
    if (destroyed || seq !== costumeLoadSeq || !tex) return;
    customCostumeFrame = { tex, path };
    if (heroRig) heroRig.container.visible = false;
    heroSprite.visible = true;
    updateHeroFrame(customCostumeFrame);
  };

  await loadHeroCostumeVisual(opts.equippedCostumeId);

  const loadFollowPetVisual = async (speciesId: string): Promise<void> => {
    const targetH = resolveFollowPetTargetHeight(speciesId);
    petRenderedH = targetH;

    // Prefer live 60 FPS Rig2D puppet when available (e.g. Huobaotu with Physics3 ears & MeshPlane flames!)
    const petRigPath = getSpeciesRigManifestPath(speciesId);
    if (petRigPath) {
      if (petRig && petRigSpeciesId === speciesId) {
        petSprite.visible = false;
        petRig.container.visible = true;
        return;
      }
      const built = await createRig2DInstance(petRigPath, targetH);
      if (destroyed) {
        built?.destroy();
        return;
      }
      if (built) {
        petRig?.destroy();
        petRig = built;
        petRigSpeciesId = speciesId;
        petContainer.addChild(petRig.container);
        petSprite.visible = false;
        const shadowRx = Math.max(24, (built.manifest.groundContactWidth * targetH) * 0.62);
        petShadow.clear();
        petShadow.ellipse(0, 0, shadowRx, Math.max(8, shadowRx * 0.3)).fill({
          color: 0x162030,
          alpha: 0.32,
        });
        return;
      }
    }

    // Fallback to optically grounded single-sprite follow pet for unrigged species
    if (petRig) {
      petRig.destroy();
      petRig = null;
      petRigSpeciesId = null;
    }
    petSprite.visible = true;
    const spPath = getSpriteAssetPath(speciesId);
    const tex = await loadV2Texture(spPath);
    if (destroyed || !tex) return;
    const placement = resolveSpritePlacement(spPath, 0, 0, targetH, false);
    petSprite.texture = tex;
    petSprite.anchor.set(placement.pixiFeetAnchorX, placement.pixiFeetAnchorY);
    petScaleXBase = placement.drawWidth / Math.max(1, tex.width);
    petScaleYBase = placement.drawHeight / Math.max(1, tex.height);
    petSprite.scale.set(petFacingLeft ? -petScaleXBase : petScaleXBase, petScaleYBase);
    petShadow.clear();
    petShadow
      .ellipse(0, 0, Math.max(22, placement.shadowRx * 0.92), Math.max(8, placement.shadowRy * 0.88))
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
    if (dialogueActive) return;
    const clamped = clampToWalkBounds(lx, ly, currentMap.walkBounds);
    walkTarget = clamped;
    onArriveCallback = onArrive ?? null;
    spawnGroundRipple(toStageX(clamped.x), toStageY(clamped.y));
  };

  bgSprite.on('pointertap', (ev) => {
    if (dialogueActive) return;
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

  const clearHoverCues: Array<() => void> = [];

  const clearSceneEntities = (): void => {
    portalLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
    hotspotLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
    tooltipLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
    for (const n of npcNodes) n.container.destroy({ children: true });
    for (const w of wildActors) w.container.destroy({ children: true });
    portalRings.length = 0;
    spotMarkers.length = 0;
    npcNodes.length = 0;
    wildActors.length = 0;
    clearHoverCues.length = 0;
  };

  const populateMapScene = async (
    map: MapDef,
    spawnX?: number,
    spawnY?: number,
  ): Promise<void> => {
    // 100% atomic pre-load BEFORE clearing the previous scene so ZERO half-empty frame ever draws!
    await prewarmOverworldScene(map.id, opts.playerGender, followSpeciesId);
    if (destroyed) return;

    const visibleWildCount = Math.min(4, map.maxVisibleWild, map.wildSpawns.length > 0 ? 4 : 0);
    const [bgTex, npcTexList, wildTexList] = await Promise.all([
      loadV2Texture(map.bgImage),
      Promise.all(map.npcs.map((n) => loadV2Texture(getNpcAssetPath(n.npcKey)))),
      Promise.all(
        Array.from({ length: visibleWildCount }, (_, i) => {
          const def = map.wildSpawns[i % map.wildSpawns.length]!;
          const isShiny = Boolean(def.shinyChance && i === 0 && def.shinyChance >= 0.08);
          return loadV2Texture(getSpriteAssetPath(def.speciesId, isShiny));
        }),
      ),
      loadFollowPetVisual(followSpeciesId),
    ]);
    if (destroyed) return;

    // Now swap EVERY layer synchronously in one atomic frame!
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
    const leftPetCand = clampToWalkBounds(heroLx - 62, heroLy + 8, map.walkBounds);
    const rightPetCand = clampToWalkBounds(heroLx + 62, heroLy + 8, map.walkBounds);
    const leftHitsPortal = map.portals.some(
      (p) => Math.hypot(p.x - leftPetCand.x, p.y - leftPetCand.y) < 68,
    );
    const chosenPetStart = leftHitsPortal ? rightPetCand : leftPetCand;
    petSideSign = leftHitsPortal ? 1 : -1;
    petLx = chosenPetStart.x;
    petLy = chosenPetStart.y;
    heroContainer.position.set(toStageX(heroLx), toStageY(heroLy));
    heroContainer.zIndex = heroContainer.y;
    petContainer.position.set(toStageX(petLx), toStageY(petLy));
    petContainer.zIndex = petContainer.y - 1;

    // 1. Portals (glowing squashed rotating rings + floating labels, honoring V2 HUD safe-zone offsets)
    for (const portal of map.portals) {
      const pOff = getPortalLogicOffset(map.id, portal.targetMap);
      const plx = portal.x + pOff.dx;
      const ply = portal.y + pOff.dy;
      const pCont = new Container();
      const px = toStageX(plx);
      const py = toStageY(ply);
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
        const pOffTap = getPortalLogicOffset(map.id, portal.targetMap);
        walkToLogicPoint(portal.x + pOffTap.dx, portal.y + pOffTap.dy, () => opts.onEnterPortal(portal));
      });

      portalLayer.addChild(pCont);
    }

    // Helper to visually refresh claimed vs unclaimed spot badge state immediately
    const applySpotClaimedVisual = (sm: SpotMarkerRuntime): void => {
      const isDimClaimed = !sm.isRepeatableHeal && claimedSpotIds.has(sm.id);
      if (sm.badge) {
        const sc = isDimClaimed ? sm.badgeBaseScale * 0.76 : sm.badgeBaseScale;
        sm.badge.scale.set(sc);
        sm.badge.alpha = sm.hovered ? 1 : isDimClaimed ? 0.44 : 1;
        if (isDimClaimed) sm.badge.position.y = sm.badgeBaseY;
      }
      sm.badgeHalo.visible = !isDimClaimed || sm.hovered;
      sm.verbCue.text = isDimClaimed ? sm.claimedCue : sm.unclaimedCue;
    };

    // 2. Global Interactive Hotspots & Easter Eggs across ALL 15 maps (shared breathing icon affordances!)
    let spotSeq = 0;
    const addSpotMarker = (
      lx: number,
      ly: number,
      labelStr: string,
      colorHex: string | undefined,
      payload: OverworldSpotInteraction,
    ): void => {
      const idx = spotSeq++;
      const sOff = getSpotLogicOffset(map.id, payload.id);
      const effLx = lx + sOff.dx;
      const effLy = ly + sOff.dy;
      const sx = toStageX(effLx);
      const sy = toStageY(effLy);
      const affordance = resolveSpotAffordance(payload);
      const badgeTex = spotBadgeTextures[affordance.badgeKey] ?? texSpark;
      const repeatableHeal = isHealingSpotMeta(payload.id, payload.action);

      const sCont = new Container();
      sCont.position.set(sx, sy);
      sCont.eventMode = 'static';
      sCont.cursor = 'pointer';

      const hit = new Graphics();
      hit.circle(0, -16, 42).fill({ color: parseHexColor(colorHex, 0xffd252), alpha: 0.01 });
      sCont.addChild(hit);

      const spotAura = new Graphics();
      spotAura
        .ellipse(0, 6, 36, 15)
        .fill({ color: parseHexColor(colorHex, 0xffe478), alpha: 0.28 })
        .stroke({ width: 2.2, color: 0xfff4b8, alpha: 0.92 });
      spotAura.visible = false;
      sCont.addChild(spotAura);

      const badgeHalo = new Graphics();
      badgeHalo.circle(0, -34, 24).fill({ color: parseHexColor(colorHex, 0xffe066), alpha: 0.22 });
      sCont.addChild(badgeHalo);

      let badgeSprite: Sprite | null = null;
      let badgeBaseScale = 1;
      if (badgeTex) {
        badgeSprite = new Sprite(badgeTex);
        badgeSprite.anchor.set(0.5);
        badgeBaseScale = 40 / Math.max(1, badgeTex.width);
        badgeSprite.scale.set(badgeBaseScale);
        badgeSprite.position.set(0, -34);
        sCont.addChild(badgeSprite);
      }

      const tag = new Text({
        text: labelStr,
        style: createCartoonLabelStyle('#fffef4', 15),
      });
      tag.anchor.set(0.5, 1);
      tag.position.set(0, 4);
      sCont.addChild(tag);

      // Action-verb hover tooltip mounted in topmost `tooltipLayer` so it NEVER tangles under hero nameplates!
      const verbCue = new Text({
        text: affordance.hoverCue,
        style: createCartoonLabelStyle('#ffe77a', 15),
      });
      verbCue.anchor.set(0.5, 1);
      verbCue.position.set(sx, sy - 64);
      verbCue.visible = false;
      tooltipLayer.addChild(verbCue);

      const runtime: SpotMarkerRuntime = {
        id: payload.id,
        isRepeatableHeal: repeatableHeal,
        stageX: sx,
        stageY: sy,
        badge: badgeSprite,
        badgeBaseY: -34,
        badgeBaseScale,
        badgeHalo,
        tag,
        verbCue,
        unclaimedCue: affordance.hoverCue,
        claimedCue: '点击重温 · 趣丸见闻',
        hovered: false,
        phase: idx * 1.15,
      };
      applySpotClaimedVisual(runtime);
      spotMarkers.push(runtime);

      const resetSpotHover = (): void => {
        runtime.hovered = false;
        sCont.scale.set(1);
        spotAura.visible = false;
        verbCue.visible = false;
        badgeHalo.alpha = 1;
        applySpotClaimedVisual(runtime);
      };
      clearHoverCues.push(resetSpotHover);

      sCont.on('pointerover', () => {
        if (dialogueActive) return;
        runtime.hovered = true;
        sCont.scale.set(1.08);
        spotAura.visible = true;
        verbCue.visible = true;
        badgeHalo.alpha = 1.6;
        tag.alpha = 1;
        applySpotClaimedVisual(runtime);
      });
      sCont.on('pointerout', resetSpotHover);
      sCont.on('pointertap', (ev) => {
        ev.stopPropagation();
        if (dialogueActive) return;
        walkToLogicPoint(effLx, Math.max(map.walkBounds.minY + 12, effLy + 40), () =>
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
          rewardStamps: egg.rewardStamps,
        });
      }
    }
    // Home Bedroom interactive EV nurturing corner right on the red armchair cushion (clears bunny face!)
    if (map.id === 'home') {
      addSpotMarker(742, 314, '精灵工坊', '#5eead4', {
        kind: 'hotspot',
        id: 'home_bunny_workshop',
        label: '精灵工坊',
        title: '精灵工坊 · 努力值分配',
        description: '坐在软绵绵的兔兔沙发旁，为出战精灵分配努力值！',
        action: 'ev_workshop',
      });
    }

    // 3. Optically Grounded NPCs (shared safe-zone offsets & perspective balcony scale, head-centered 2-line zero-`<>` labels)
    const mapNpcTargetH = NPC_TARGET_H * getNpcSafeScale(map.id);
    for (let i = 0; i < map.npcs.length; i += 1) {
      const npc = map.npcs[i]!;
      const npcPath = getNpcAssetPath(npc.npcKey);
      const tex = npcTexList[i] ?? null;
      if (!tex) continue;

      const nOff = getNpcLogicOffset(map.id, npc.id);
      const nlx = npc.x + nOff.dx;
      const nly = npc.y + nOff.dy;
      const placementRight = resolveSpritePlacement(npcPath, 0, 0, mapNpcTargetH, false);
      const placementLeft = resolveSpritePlacement(npcPath, 0, 0, mapNpcTargetH, true);
      const initialFacingLeft = npc.facing === 'left';
      const placement = initialFacingLeft ? placementLeft : placementRight;

      const nCont = new Container();
      nCont.position.set(toStageX(nlx), toStageY(nly));
      nCont.zIndex = nCont.y;
      nCont.eventMode = 'static';
      nCont.cursor = 'pointer';

      const sh = new Graphics();
      sh.ellipse(0, 0, Math.max(28, placement.shadowRx), Math.max(10, placement.shadowRy)).fill({
        color: 0x162030,
        alpha: 0.34,
      });

      const hoverRing = new Graphics();
      hoverRing
        .ellipse(0, 0, Math.max(38, placement.shadowRx + 10), Math.max(15, placement.shadowRy + 5))
        .fill({ color: 0xffe066, alpha: 0.22 })
        .stroke({ width: 2.5, color: 0xfff3a8, alpha: 0.9 });
      hoverRing.visible = false;

      const sp = new Sprite(tex);
      sp.anchor.set(placement.pixiFeetAnchorX, placement.pixiFeetAnchorY);
      const scXAbs = placement.drawWidth / Math.max(1, tex.width);
      const scX = scXAbs * (initialFacingLeft ? -1 : 1);
      const scY = placement.drawHeight / Math.max(1, tex.height);
      sp.scale.set(scX, scY);

      const cleanRole = formatNpcRoleTitle(npc.title);
      const headTop = placement.headTopY;
      const headX = placement.headX;

      const nameLabel = new Text({
        text: npc.name,
        style: createCartoonLabelStyle('#fffef4', 16),
      });
      nameLabel.anchor.set(0.5, 1);
      nameLabel.position.set(headX, headTop - 4);

      let roleLabel: Text | null = null;
      if (cleanRole) {
        roleLabel = new Text({
          text: cleanRole,
          style: createCartoonLabelStyle('#ffe57a', 14),
        });
        roleLabel.anchor.set(0.5, 1);
        roleLabel.position.set(headX, headTop - 22);
      }

      // Clear dialogue affordance hint on hover (`点击交谈`)
      const talkCue = new Text({
        text: '✦ 点击交谈',
        style: createCartoonLabelStyle('#ffe87a', 15),
      });
      talkCue.anchor.set(0.5, 1);
      talkCue.position.set(headX, headTop - (roleLabel ? 42 : 24));
      talkCue.visible = false;

      nCont.addChild(sh, hoverRing, sp, nameLabel);
      if (roleLabel) nCont.addChild(roleLabel);
      nCont.addChild(talkCue);

      const syncNpcLabelX = (faceLeft: boolean): void => {
        const hx = faceLeft ? placementLeft.headX : placementRight.headX;
        nameLabel.x = hx;
        if (roleLabel) roleLabel.x = hx;
        talkCue.x = hx;
      };

      const resetNpcHover = (): void => {
        nameLabel.scale.set(1);
        if (roleLabel) roleLabel.scale.set(1);
        hoverRing.visible = false;
        talkCue.visible = false;
      };
      clearHoverCues.push(resetNpcHover);

      nCont.on('pointerover', () => {
        if (dialogueActive) return;
        nameLabel.scale.set(1.06);
        if (roleLabel) roleLabel.scale.set(1.04);
        hoverRing.visible = true;
        talkCue.visible = true;
      });
      nCont.on('pointerout', resetNpcHover);
      nCont.on('pointertap', (ev) => {
        ev.stopPropagation();
        if (dialogueActive) return;
        const preferredSide = heroLx <= nlx ? -1 : 1;
        const candA = clampToWalkBounds(nlx + preferredSide * 92, nly + 12, map.walkBounds);
        const candB = clampToWalkBounds(nlx - preferredSide * 92, nly + 12, map.walkBounds);
        const standPt =
          Math.abs(candA.x - nlx) >= 74 || Math.abs(candA.x - nlx) >= Math.abs(candB.x - nlx)
            ? candA
            : candB;
        walkToLogicPoint(standPt.x, standPt.y, () => {
          // Turn hero and NPC politely face-to-face and re-center NPC head label before opening Dialogue Theater!
          heroFacingLeft = heroLx > nlx;
          const npcFaceLeft = heroLx < nlx;
          sp.scale.x = scXAbs * (npcFaceLeft ? -1 : 1);
          syncNpcLabelX(npcFaceLeft);
          opts.onInteractNpc(npc);
        });
      });

      actorLayer.addChild(nCont);
      npcNodes.push({
        npc,
        container: nCont,
        sprite: sp,
        baseScaleXAbs: scXAbs,
        baseScaleY: scY,
        phase: i * 1.1,
      });
    }

    // 4. Lively Patrolling Wild Spawns on outdoor/wild maps
    // Enforces clean separation from NPCs, Hero spawn, Portals & fellow spawns so labels never collide!
    const occupiedPts: Array<{ x: number; y: number }> = [
      { x: heroLx, y: heroLy },
      { x: petLx, y: petLy },
      ...map.npcs.map((n) => ({ x: n.x, y: n.y })),
      ...map.portals.map((p) => ({ x: p.x, y: p.y })),
    ];
    for (let i = 0; i < visibleWildCount; i += 1) {
      const def = map.wildSpawns[i % map.wildSpawns.length]!;
      const isShiny = Boolean(def.shinyChance && i === 0 && def.shinyChance >= 0.08);
      const spPath = getSpriteAssetPath(def.speciesId, isShiny);
      const tex = wildTexList[i] ?? null;
      if (!tex) continue;

      const spMeta = getSpecies(def.speciesId);
      const level = Math.round((def.minLevel + def.maxLevel) / 2);
      const wildMaxX = map.id === 'shanbei' ? Math.min(map.walkBounds.maxX - 96, 738) : map.walkBounds.maxX;
      const wildBounds = { ...map.walkBounds, maxX: wildMaxX };
      const spanX = Math.max(220, wildBounds.maxX - wildBounds.minX - 150);
      const spanY = Math.max(40, wildBounds.maxY - wildBounds.minY - 54);
      const slotLx = wildBounds.minX + 80 + ((i + 0.5) / Math.max(1, visibleWildCount)) * spanX;
      const slotLy = wildBounds.minY + 26 + ((i % 2) * 0.55 + 0.15) * spanY;

      const candidates: Array<{ x: number; y: number }> = [
        ...(def.anchor ? [def.anchor] : []),
        { x: slotLx, y: slotLy },
        { x: slotLx + 110, y: slotLy },
        { x: slotLx + 64, y: wildBounds.maxY - 22 },
        { x: slotLx - 64, y: wildBounds.maxY - 22 },
        { x: wildBounds.minX + 240 + i * 130, y: wildBounds.maxY - 24 },
      ];
      let bestPt = clampToWalkBounds(slotLx, slotLy, wildBounds);
      let bestMinDist = -1;
      for (const rawC of candidates) {
        const c = clampToWalkBounds(Math.min(rawC.x, wildMaxX), rawC.y, wildBounds);
        const minD = occupiedPts.reduce(
          (acc, pt) => Math.min(acc, Math.hypot(pt.x - c.x, pt.y - c.y)),
          Number.POSITIVE_INFINITY,
        );
        if (minD >= 122) {
          bestPt = c;
          break;
        }
        if (minD > bestMinDist) {
          bestMinDist = minD;
          bestPt = c;
        }
      }
      const startPt = bestPt;
      occupiedPts.push(startPt);

      const placement = resolveSpritePlacement(spPath, 0, 0, WILD_TARGET_H, false);
      const placementLeft = resolveSpritePlacement(spPath, 0, 0, WILD_TARGET_H, true);
      const wCont = new Container();
      wCont.position.set(toStageX(startPt.x), toStageY(startPt.y));
      wCont.zIndex = wCont.y;
      wCont.eventMode = 'static';
      wCont.cursor = 'pointer';

      const sh = new Graphics();
      sh.ellipse(0, 0, Math.max(22, placement.shadowRx * 0.9), Math.max(8, placement.shadowRy * 0.85)).fill({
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
      lbl.position.set(placement.headX, placement.headTopY - 8);

      const wildRing = new Graphics();
      wildRing
        .ellipse(0, 0, Math.max(30, placement.shadowRx + 8), Math.max(12, placement.shadowRy + 4))
        .fill({ color: isShiny ? 0xffd24c : 0xf97316, alpha: 0.25 })
        .stroke({ width: 2.2, color: isShiny ? 0xfff3a8 : 0xffb380, alpha: 0.92 });
      wildRing.visible = false;

      const battleCue = new Text({
        text: '⚔ 点击对战',
        style: createCartoonLabelStyle('#ffcf86', 15),
      });
      battleCue.anchor.set(0.5, 1);
      battleCue.position.set(placement.headX, placement.headTopY - 28);
      battleCue.visible = false;

      wCont.addChild(sh, wildRing, sp, lbl, battleCue);

      const enc: WildOverworldEncounter = {
        speciesId: def.speciesId,
        name: spMeta.name,
        level,
        isShiny,
      };
      const wildNode: WildActorRuntime = {
        enc,
        label: lbl,
        battleCue,
        headXRight: placement.headX,
        headXLeft: placementLeft.headX,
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

      const resetWildHover = (): void => {
        wildRing.visible = false;
        battleCue.visible = false;
        lbl.scale.set(1);
      };
      clearHoverCues.push(resetWildHover);

      wCont.on('pointerover', () => {
        if (dialogueActive) return;
        wildRing.visible = true;
        battleCue.visible = true;
        lbl.scale.set(1.06);
      });
      wCont.on('pointerout', resetWildHover);
      wCont.on('pointertap', (ev) => {
        ev.stopPropagation();
        if (dialogueActive) return;
        walkToLogicPoint(wildNode.lx, wildNode.ly + 14, () => opts.onEncounterWild(enc));
      });

      actorLayer.addChild(wCont);
      wildActors.push(wildNode);
    }

    seedAmbientMotes(map);
  };

  await populateMapScene(currentMap);
  if (destroyed) {
    stageHandle.destroy();
    return {
      backend: stageHandle.backend,
      setMap: async () => {},
      setFollowPet: async () => {},
      setHeroCostume: async () => {},
      walkToLogicPoint: () => {},
      walkToPortal: () => false,
      walkToNearestWild: () => false,
      setDialogueActive: () => {},
      clearTransientEffects: () => {},
      setClaimedSpots: () => {},
      showSpeechBubble: () => {},
      playHealSparkle: () => {},
      playRewardFlyToHud: () => {},
      setQuality: () => {},
      getDiagnostics: () => ({
        mapId: currentMapId,
        heroX: heroLx,
        heroY: heroLy,
        npcCount: 0,
        wildCount: 0,
        portalCount: 0,
        heroHeightPx: HERO_TARGET_H,
        petHeightPx: petRenderedH,
      }),
      destroy: () => {},
    };
  }

  opts.onReady?.({ backend: stageHandle.backend, mapId: currentMapId });

  const onKeyDown = (ev: KeyboardEvent): void => {
    if (dialogueActive || typeof ev.key !== 'string') return;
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
    if (typeof ev.key !== 'string') return;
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
    const prevHeroLx = heroLx;
    const prevHeroLy = heroLy;

    if (moveX !== 0 || moveY !== 0) {
      const len = Math.hypot(moveX, moveY) || 1;
      const nx = heroLx + (moveX / len) * speedLogic * dt;
      const ny = heroLy + (moveY / len) * speedLogic * dt;
      const clamped = clampToWalkBounds(nx, ny, currentMap.walkBounds);
      heroLx = clamped.x;
      heroLy = clamped.y;
      heroFacingLeft = moveX < -0.1 ? true : moveX > 0.1 ? false : heroFacingLeft;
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
        moving = true;
      }
    }

    const heroVx = (heroLx - prevHeroLx) / Math.max(0.001, dt);
    const heroVy = (heroLy - prevHeroLy) / Math.max(0.001, dt);

    // Unified 360-degree 60 FPS side-front Rig2D, live equipped costume sprite, or 3-frame walk —
    // ZERO jarring 2-frame back-walk pop, ZERO 1-leg limping, ZERO 180-deg stop snap!
    if (customCostumeFrame) {
      if (heroRig) heroRig.container.visible = false;
      heroSprite.visible = true;
      updateHeroFrame(customCostumeFrame);
      if (moving) {
        walkCyclePhase += dt * 9.0;
        heroSprite.position.y = !quality.reducedMotionActive
          ? -Math.abs(Math.sin(walkCyclePhase * Math.PI * 0.5)) * 5
          : 0;
      } else {
        const breath = !quality.reducedMotionActive ? Math.sin(elapsed * 2.6) * 0.015 : 0;
        heroSprite.scale.set(
          (heroFacingLeft ? -heroScaleXBase : heroScaleXBase) * (1 - breath * 0.5),
          heroScaleYBase * (1 + breath),
        );
        heroSprite.position.y = 0;
      }
    } else if (heroRig) {
      heroRig.container.visible = true;
      heroSprite.visible = false;
      heroRig.update({
        dt,
        elapsed,
        vx: heroVx,
        vy: heroVy,
        facingLeft: heroFacingLeft,
        reducedMotion: quality.reducedMotionActive,
      });
      const head = heroRig.getHeadAnchor();
      heroNameLabel.position.set(head.x, head.topY - 14);
    } else {
      heroSprite.visible = true;
      if (moving) {
        walkCyclePhase += dt * 9.0;
        const frameIdx = Math.floor(walkCyclePhase) % 4;
        const frame =
          frameIdx === 1
            ? heroFrames.fStep1
            : frameIdx === 3
              ? heroFrames.fStep2
              : heroFrames.fIdle;
        updateHeroFrame(frame);
        heroSprite.position.y = !quality.reducedMotionActive
          ? -Math.abs(Math.sin(walkCyclePhase * Math.PI * 0.5)) * 4
          : 0;
      } else {
        updateHeroFrame(heroFrames.fIdle);
        heroSprite.position.y = 0;
      }
    }

    const heroSx = toStageX(heroLx);
    const heroSy = toStageY(heroLy);
    heroContainer.position.set(heroSx, heroSy);
    heroContainer.zIndex = heroSy;
    if (bubbleBox.visible) {
      bubbleBox.position.set(
        heroSx + heroNameLabel.x,
        heroSy + heroNameLabel.y - 42,
      );
    }

    // 2. Follow-pet spring lag trailing + live 60 FPS Rig2D animation (ears, legs, MeshPlane flames!)
    if (moving) {
      petSideSign = heroFacingLeft ? 1 : -1;
    }
    const prevPetLx = petLx;
    const prevPetLy = petLy;
    const desiredPetLx = heroLx + petSideSign * 62;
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
    const petVx = (petLx - prevPetLx) / Math.max(0.001, dt);
    const petVy = (petLy - prevPetLy) / Math.max(0.001, dt);
    const petSx = toStageX(petLx);
    const petSy = toStageY(petLy);
    petContainer.position.set(petSx, petSy);
    petContainer.zIndex = petSy - 0.5;

    if (petRig) {
      petRig.update({
        dt,
        elapsed,
        vx: petVx,
        vy: petVy,
        facingLeft: petFacingLeft,
        reducedMotion: quality.reducedMotionActive,
      });
    } else {
      const petHop =
        !quality.reducedMotionActive && pDist > 10
          ? Math.abs(Math.sin(elapsed * 11)) * 9
          : !quality.reducedMotionActive
            ? Math.sin(elapsed * 2.8) * 2.2
            : 0;
      petSprite.position.set(0, -petHop);
      petSprite.scale.set(petFacingLeft ? -petScaleXBase : petScaleXBase, petScaleYBase);
    }

    // 3. Portal vortex rotation, spot breathing float & dynamic proximity auto-fade (prevents hero name over prop label!)
    for (const sm of spotMarkers) {
      const isDimClaimed = !sm.isRepeatableHeal && claimedSpotIds.has(sm.id);
      if (!quality.reducedMotionActive && sm.badge && !isDimClaimed) {
        sm.badge.position.y = sm.badgeBaseY + Math.sin(elapsed * 2.8 + sm.phase) * 3.5;
      }
      if (sm.hovered) {
        sm.tag.alpha = 1;
      } else {
        const dxSpot = Math.abs(heroSx - sm.stageX);
        const dySpot = heroSy - sm.stageY;
        const occludedByHero = dxSpot < 78 && dySpot > -16 && dySpot < 168;
        const targetAlpha = occludedByHero ? 0.14 : isDimClaimed ? 0.72 : 1;
        sm.tag.alpha += (targetAlpha - sm.tag.alpha) * Math.min(1, dt * 10);
      }
    }
    if (!quality.reducedMotionActive) {
      for (const ring of portalRings) {
        ring.rotation += dt * 0.9;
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
          const facingLeftWild = wdx < 0;
          w.sprite.scale.x = facingLeftWild ? -w.baseScaleX : w.baseScaleX;
          const hx = facingLeftWild ? w.headXLeft : w.headXRight;
          w.label.x = hx;
          w.battleCue.x = hx;
          w.sprite.position.y = -Math.abs(Math.sin(elapsed * 7 + w.phase)) * 5;
        } else {
          w.sprite.position.y = -Math.sin(elapsed * 2.5 + w.phase) * 2;
          w.waitSec -= dt;
          if (w.waitSec <= 0) {
            w.waitSec = 2.4 + Math.random() * 2.8;
            for (let attempt = 0; attempt < 5; attempt += 1) {
              const nextPt = clampToWalkBounds(
                w.lx + (Math.random() - 0.5) * 130,
                w.ly + (Math.random() - 0.5) * 60,
                currentMap.walkBounds,
              );
              const crowdsPeer = wildActors.some(
                (other) => other !== w && Math.hypot(other.targetLx - nextPt.x, other.targetLy - nextPt.y) < 105,
              );
              const crowdsNpc = currentMap.npcs.some(
                (n) => Math.hypot(n.x - nextPt.x, n.y - nextPt.y) < 110,
              );
              const crowdsHero =
                Math.hypot(heroLx - nextPt.x, heroLy - nextPt.y) < 115 ||
                Math.hypot(petLx - nextPt.x, petLy - nextPt.y) < 95;
              const crowdsPortal = currentMap.portals.some(
                (p) => Math.hypot(p.x - nextPt.x, p.y - nextPt.y) < 120,
              );
              if (!crowdsPeer && !crowdsNpc && !crowdsHero && !crowdsPortal) {
                w.targetLx = nextPt.x;
                w.targetLy = nextPt.y;
                break;
              }
            }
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

    // 6. Flying reward pearls curving smoothly into Top-Left Trainer Pearl Counter
    for (let i = flyingPearls.length - 1; i >= 0; i -= 1) {
      const p = flyingPearls[i]!;
      p.age += dt;
      if (p.age < p.delay) continue;
      const t = Math.min(1, (p.age - p.delay) / p.duration);
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const omt = 1 - eased;
      p.sprite.visible = true;
      p.sprite.position.set(
        omt * omt * p.sx + 2 * omt * eased * p.cx + eased * eased * p.tx,
        omt * omt * p.sy + 2 * omt * eased * p.cy + eased * eased * p.ty,
      );
      const sc = p.baseScale * (t < 0.2 ? 0.55 + (t / 0.2) * 0.55 : 1.1 - t * 0.45);
      p.sprite.scale.set(sc);
      p.sprite.alpha = t > 0.84 ? Math.max(0, (1 - t) / 0.16) : 1;
      if (t >= 1) {
        p.sprite.destroy();
        flyingPearls.splice(i, 1);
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
    setHeroCostume: async (costumeId) => {
      if (destroyed) return;
      await loadHeroCostumeVisual(costumeId);
    },
    walkToLogicPoint,
    walkToPortal: (targetMap) => {
      if (destroyed) return false;
      const portal = currentMap.portals.find((p) => p.targetMap === targetMap);
      if (!portal) return false;
      const pOff = getPortalLogicOffset(currentMap.id, portal.targetMap);
      walkToLogicPoint(portal.x + pOff.dx, portal.y + pOff.dy, () => opts.onEnterPortal(portal));
      return true;
    },
    walkToNearestWild: () => {
      if (destroyed || wildActors.length === 0) return false;
      let best = wildActors[0]!;
      let bestD = Math.hypot(best.lx - heroLx, best.ly - heroLy);
      for (let i = 1; i < wildActors.length; i += 1) {
        const w = wildActors[i]!;
        const d = Math.hypot(w.lx - heroLx, w.ly - heroLy);
        if (d < bestD) {
          best = w;
          bestD = d;
        }
      }
      walkToLogicPoint(best.lx - 42, best.ly + 12, () => {
        // Arrive beside the wild spirit ready to tap or battle!
      });
      return true;
    },
    setDialogueActive: (active, speakingNpcId = null, hideWorldMarkers = false) => {
      dialogueActive = active;
      // Hide scene markers, hero/pet & speaking NPC during Dialogue Theater; hide world markers under full-screen modals!
      const suppressSceneChrome = active && speakingNpcId !== null;
      const suppressMarkers = suppressSceneChrome || hideWorldMarkers;
      portalLayer.visible = !suppressMarkers;
      hotspotLayer.visible = !suppressMarkers;
      tooltipLayer.visible = !suppressMarkers;
      heroContainer.visible = !suppressSceneChrome;
      petContainer.visible = !suppressSceneChrome;
      heroNameLabel.visible = !suppressSceneChrome;
      for (const node of npcNodes) {
        node.container.visible = !(suppressSceneChrome && node.npc.id === speakingNpcId);
      }
      if (active) {
        walkTarget = null;
        onArriveCallback = null;
        keysHeld.clear();
        for (const fn of clearHoverCues) fn();
      }
    },
    clearTransientEffects: () => {
      for (let i = flyingPearls.length - 1; i >= 0; i -= 1) {
        const p = flyingPearls[i]!;
        p.sprite.destroy();
        flyingPearls.splice(i, 1);
      }
    },
    setClaimedSpots: (ids) => {
      claimedSpotIds = new Set(ids);
      for (const sm of spotMarkers) {
        const isDimClaimed = !sm.isRepeatableHeal && claimedSpotIds.has(sm.id);
        if (sm.badge) {
          const sc = isDimClaimed ? sm.badgeBaseScale * 0.76 : sm.badgeBaseScale;
          sm.badge.scale.set(sc);
          sm.badge.alpha = sm.hovered ? 1 : isDimClaimed ? 0.44 : 1;
          if (isDimClaimed) sm.badge.position.y = sm.badgeBaseY;
        }
        sm.badgeHalo.visible = !isDimClaimed || sm.hovered;
        sm.verbCue.text = isDimClaimed ? sm.claimedCue : sm.unclaimedCue;
      }
    },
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
      bubbleBox.position.set(
        heroContainer.x + heroNameLabel.x,
        heroContainer.y + heroNameLabel.y - 42,
      );
      bubbleBox.visible = true;
      bubbleBox.alpha = 1;
      heroRig?.triggerBounce(0.65);
      petRig?.triggerBounce(0.85);
      if (bubbleTimer !== null) window.clearTimeout(bubbleTimer);
      bubbleTimer = window.setTimeout(() => {
        bubbleBox.visible = false;
      }, 3200);
    },
    playHealSparkle: () => {
      heroRig?.triggerBounce(0.95);
      petRig?.triggerBounce(1.1);
      if (destroyed || !texSpark || quality.reducedMotionActive || quality.tier === 'low') return;
      const cx = heroContainer.x;
      const cy = heroContainer.y - 72;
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
    playRewardFlyToHud: (count = 7) => {
      heroRig?.triggerBounce(0.85);
      petRig?.triggerBounce(0.95);
      const tex = texPearlReward ?? texSpark;
      if (destroyed || !tex || quality.reducedMotionActive || quality.tier === 'low') return;
      const sx = heroContainer.x;
      const sy = heroContainer.y - 84;
      const tx = 186;
      const ty = 78;
      for (let i = 0; i < count; i += 1) {
        const sp = new Sprite(tex);
        sp.anchor.set(0.5);
        sp.position.set(sx, sy);
        sp.visible = false;
        const baseScale = 26 / Math.max(1, tex.width);
        sp.scale.set(baseScale);
        fxLayer.addChild(sp);
        const spreadAngle = -Math.PI * 0.85 + (i / Math.max(1, count - 1)) * Math.PI * 0.9;
        const cx = (sx + tx) * 0.5 + Math.cos(spreadAngle) * 140;
        const cy = Math.min(sy, ty) - 40 + Math.sin(spreadAngle) * 90;
        flyingPearls.push({
          sprite: sp,
          sx,
          sy,
          cx,
          cy,
          tx,
          ty,
          age: 0,
          delay: i * 0.055,
          duration: 0.62 + (i % 3) * 0.07,
          baseScale,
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
      heroHeightPx: HERO_TARGET_H,
      petHeightPx: petRenderedH,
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
      heroRig?.destroy();
      heroRig = null;
      petRig?.destroy();
      petRig = null;
      stageHandle.destroy();
    },
  };
}
