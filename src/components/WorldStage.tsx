import type { Invitation } from '../features/lantern/trail.ts';
import type { FestivalProgress } from '../../shared/festival.ts';
import { makeStreetLights } from './scenes/festivalLights.ts';
import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  isPrivateSoloMap,
  isTownMirrorAllowedMap,
  type RemotePlayerState,
  type TownMirrorSnapshot,
} from '../../shared/protocol.ts';
import {
  filterTownMirrors,
  mirrorActorToRemotePlayer,
  stepMirrorActors,
  syncTownMirrorActors,
  type TownMirrorActor,
} from '../engine/townMirrorPatrol.ts';
import type {
  AmbienceType,
  MapDef,
  MapDisplaySprite,
  MapEasterEggDef,
  MapId,
  NpcDef,
  PortalDef,
  QuestStepDef,
  SaveSlot,
  WalkBounds,
  WildSpawnDef,
} from '../data/types.ts';
import {
  getSpecies,
  getSpriteAssetPath,
  getSpriteShinyFilter,
} from '../data/sprites.ts';
import { LockKeyhole } from 'lucide-react';
import { ManorHud } from '../v2/overworld/ManorHud.tsx';
import { getManorActorMetrics } from '../v2/overworld/manorLayout.ts';
import { PLAYABLE_GYMS as ALL_GYMS } from '../data/world.ts';
import { audio } from '../engine/audio.ts';
import { getDecodedImage, hasDecodedImage, rememberDecodedImage } from '../engine/assetCache.ts';
import { getDisplaySpeciesId, isMaxIvs, isSpriteShiny } from '../engine/core.ts';
import {
  pushRemoteSample,
  REMOTE_TELEPORT_SNAP_PX,
  sampleRemotePosition,
  type RemoteMotionEvent,
  type RemotePositionSample,
} from '../engine/multiplayer.ts';
import {
  ENTITY_SCALE,
  getRenderDpr,
  HD_HEIGHT,
  HD_WIDTH,
  hdToWorld,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  worldToHd,
} from '../engine/stageScale.ts';
import { createHomeSceneRenderer } from './scenes/homeSceneRenderer.ts';
import { createRoute11SceneRenderer } from './scenes/route11SceneRenderer.ts';
import type { SceneHooks, SceneRenderContext } from './scenes/types.ts';
import {
  UI_ICONS,
  resolveHeroCostumeSprite,
  resolveHeroWalkFrame,
  shouldMirrorHeroWalkFrame,
} from './FlashChrome.tsx';
import { computeHeroDrawRect, computeNpcDrawRect } from '../utils/heroSpriteLayout.ts';
import { getNpcAssetPath, isV2OverworldNpcSprite } from '../utils/npcAssetPath.ts';
import { applyLocalAssetFallback, assetUrl, recordAssetLoadSuccess } from '../utils/assetUrl.ts';
import { roundedRectPath } from '../utils/canvasHelpers.ts';
import {
  buildStaticWildObstacles as buildBaseStaticWildObstacles,
  getGuaranteedWildSpeciesIds,
  minClearanceRatio,
  pickClearWildAnchor,
  pickRespawnWildSpawn,
  sampleWeightedWildSpawns,
  roadFollowerSpot,
  wildPairZone,
  type RoadParty,
  type ClearanceZone,
} from '../engine/wildSpawns.ts';
export { pickRespawnWildSpawn, sampleWeightedWildSpawns };
import { getPerfSnapshot, subscribePerfProfile } from '../engine/perfProfile.ts';
import { recordTelemetryFrame } from '../engine/telemetry.ts';
import { getAuthoritativeIslandClock } from '../features/quota/quotaMeta.ts';

export const STAGE_WIDTH = HD_WIDTH;
export const STAGE_HEIGHT = HD_HEIGHT;

export type HomeShortcutKind =
  | 'thermo'
  | 'wheel'
  | 'iv'
  | 'nature'
  | 'breed'
  | 'badges'
  | 'costume';

export type HomeFeatureId = 'wheel' | 'hatch' | 'breed' | 'costume' | 'iv' | 'feast';

export type ManorHotspotId = 'summon_altar' | 'manor_cook' | 'manor_games' | 'manor_farm';

export interface HotSpringSoakState {
  active: boolean;
  elapsedSec: number;
  totalSec: number;
  canSoakToday: boolean;
  monthlyRemaining: number;
}

export interface WorldWalkState {
  moving: boolean;
  dirY: 'f' | 'b';
  facing: 'left' | 'right';
  frame: 'idle' | 'step1' | 'step2';
  costume: string;
}

export interface WildEncounterPayload {
  speciesId: string;
  level: number;
  isShiny: boolean;
  isDreamCatch?: boolean;
}

export interface WorldStageHandle {
  getPlayerPos: () => { x: number; y: number };
  getFollowerPos: () => { x: number; y: number };
  getFps: () => number;
  getWildCount: () => number;
  getWalkState: () => WorldWalkState;
  moveTo: (x: number, y: number) => void;
  walkTo: (x: number, y: number) => void;
  interactNearest: () => boolean;
  triggerFirstWild: () => boolean;
  enterHotSpring: () => boolean;
}

export interface WorldStageProps {
  festival?: FestivalProgress | null;
  invitation?: Invitation;
  onInvitationSettled?: () => void;
  map: MapDef;
  save: SaveSlot;
  activeQuest: QuestStepDef | null;
  hideMode: 0 | 1 | 2;
  onPortal: (portal: PortalDef) => void;
  onTalkNpc: (npc: NpcDef) => void;
  onEngageWild: (wild: WildEncounterPayload) => void;
  onEasterEgg: (egg: MapEasterEggDef) => void;
  onHotSpringTick: () => void;
  onClickDisplaySprite?: (ds: MapDisplaySprite) => void;
  onPetFollower?: (speciesName: string) => void;
  tutorialStep?: number;
  portraitManor?: boolean;
  captureGuideSpeciesId?: string;
  onHomeShortcut?: (kind: HomeShortcutKind) => void;
  onOpenHomeFeature?: (feature: HomeFeatureId) => void;
  hotSpringSoak?: HotSpringSoakState;
  onOpenHotSpringModal?: () => void;
  onCancelHotSpringSoak?: () => void;
  onCatchMonkeyGift?: () => void;
  hasDailySummonReady?: boolean;
  onTriggerManorHotspot?: (hotspotId: ManorHotspotId) => void;
  onWalkFrameChange?: (info: WorldWalkState) => void;
  onToast?: (msg: string) => void;
  onPositionChange?: (pos: { x: number; y: number }) => void;
  onMotionChange?: (motion: {
    x: number;
    y: number;
    facing: 'left' | 'right';
    dirY: 'f' | 'b';
    moving: boolean;
  }) => void;
  /** 远端玩家位置源：直接写进画布插值缓冲，不经过 React 渲染 */
  remoteFeed?: {
    subscribe(
      listener: (snap: {
        remotePlayers: RemotePlayerState[];
        remoteChatBubbles?: Record<string, { text: string; expiresAt: number }>;
      }) => void,
    ): () => void;
    subscribeRemoteMotion?: (listener: (evt: RemoteMotionEvent) => void) => () => void;
    getSnapshot?: () => {
      remotePlayers: RemotePlayerState[];
      remoteChatBubbles?: Record<string, { text: string; expiresAt: number }>;
    };
  };
  selfPlayerId?: string | null;
  selfQuwanId?: string | null;
  /** 离线活跃玩家留影列表（仅公共城镇/广场由服务端进图一次性下发，客户端本地 A* 巡游） */
  offlineMirrors?: readonly TownMirrorSnapshot[];
  /** 本地一键隐藏离线留影（不影响同图真实在线玩家） */
  hideOfflineMirrors?: boolean;
  /** 点击同图真实在线训练师或离线留影回调（打开训练师名片） */
  onClickRemotePlayer?: (player: RemotePlayerState) => void;
  /** 同图远端训练师头顶聊天气泡（按 playerId 索引） */
  remoteChatBubbles?: Record<string, { text: string; expiresAt: number }>;
  /** 经典底栏白聊天框发出的头顶气泡台词 */
  playerChatBubble?: string | null;
  disabled?: boolean;
  handleRef?: React.Ref<WorldStageHandle>;
}

// ==================== 常量 ====================

const WALK_SPEED = 205;
const WALK_FRAME_SEC = 0.145;
const WALK_SEQUENCE: readonly ('idle' | 'step1' | 'idle' | 'step2')[] = [
  'idle',
  'step1',
  'idle',
  'step2',
];
const MAX_PARTICLES = 100;
const INTERACT_RANGE = 96;
const WALK_TRIGGER_RANGE = 66;
const PORTAL_ASPECT = 0.44;
const PORTAL_INNER_RING = 0.62;
const HOT_SPRING_TICK_SEC = 3.5;
const HOT_SPRING_SOAK_POS = { x: 612, y: 366 } as const;
const HOT_SPRING_FOLLOWER_DECK_POS = { x: 486, y: 268 } as const;
const HOT_SPRING_MONKEY_POS = { x: 686, y: 222 } as const;
const MONKEY_GIFT_INTERVAL_MS = 8000;
const MONKEY_GIFT_LIFETIME_MS = 6400;
const MONKEY_GIFT_SPOTS: ReadonlyArray<{ x: number; y: number }> = [
  { x: 726, y: 318 },
  { x: 766, y: 344 },
  { x: 684, y: 302 },
  { x: 522, y: 356 },
];
const YELLOW_DUCK_SRC = './assets/npcs/yellow_duck.png';
const SPRING_MONKEY_SRC = './assets/npcs/spring_monkey.png';
const ONSEN_EGG_RED_SRC = './assets/items/hotspring_egg_red.png';
const ONSEN_EGG_WHITE_SRC = './assets/items/hotspring_egg_white.png';

type MonkeyGiftKind = 'peach' | 'pearl' | 'egg_red' | 'egg_white';

interface ActiveMonkeyGift {
  id: number;
  kind: MonkeyGiftKind;
  x: number;
  y: number;
}

interface GiftBurst {
  id: number;
  x: number;
  y: number;
  label: string;
}

interface RemoteInterpState {
  renderX: number;
  renderY: number;
  targetX: number;
  targetY: number;
  facing: 'left' | 'right';
  dirY: 'f' | 'b';
  moving: boolean;
  visualMoving: boolean;
  walkPhase: number;
  walkSeqIdx: number;
  walkTimer: number;
  samples: RemotePositionSample[];
  lastSeq: number;
  justSnapped: boolean;
  followerX: number;
  followerY: number;
  followerFacing: 'left' | 'right';
  followerBob: number;
  followerSpeed: number;
  followerSpeciesId: string | null;
  followerShiny: boolean;
  followerImgFailed: boolean;
  player: RemotePlayerState;
}

const MANOR_ALTAR_DISC = { x: 206, y: 286 } as const;
const MANOR_FREE_BADGE_POS = { x: 206, y: 85 } as const;
const MANOR_STOVE_STEAM_POS = { x: 874, y: 210 } as const;

// The upright courtyard keeps the original world and save coordinates. Give
// the fire clearing more room than the two edges, in both draw and hit tests.
const PORTRAIT_WIDTH = 780;
const PORTRAIT_HEIGHT = 1688;
const CLEARING_RADIUS = 120;
const CLEARING_SCALE = 1.3;
const LAWN_SCALE = .54;

function courtyardPoint(x: number, y: number) {
  const dx = x - 480;
  const center = Math.max(-CLEARING_RADIUS, Math.min(CLEARING_RADIUS, dx));
  return {
    x: PORTRAIT_WIDTH / 2 + center * CLEARING_SCALE + (dx - center) * LAWN_SCALE,
    y: 898 + (y - 348) * ENTITY_SCALE,
  };
}

function courtyardWorld(x: number, y: number) {
  const dx = x - PORTRAIT_WIDTH / 2;
  const radius = CLEARING_RADIUS * CLEARING_SCALE;
  const center = Math.max(-radius, Math.min(radius, dx));
  return {
    x: 480 + center / CLEARING_SCALE + (dx - center) / LAWN_SCALE,
    y: 348 + (y - 898) / ENTITY_SCALE,
  };
}

// 庄园回小屋采用底栏「回家」与左下角木屋入口；小屋去庄园采用左下角篝火「庄园」浮动图标，
// 新手期同时隐藏对战中心分心传送阵。绘制、鼠标/触控命中与 Space/E 互动共用同一判断，杜绝隐形热区。
function isGroundPortalHidden(
  mapId: MapId,
  portalId: string,
  tutorialStep: number | undefined,
): boolean {
  if (portalId === 'p_manor_to_home') return true;
  if (mapId === 'home') {
    if (portalId === 'p_home_to_manor') return true;
    if ((tutorialStep ?? 6) < 6 && portalId === 'p_home_to_bc') return true;
  }
  return false;
}

// Keep the pair clear of each other at the fire and turn the follower back
// towards the lawn when the player crosses to the kitchen side.
function manorCompanion(x: number, y: number, upright: boolean) {
  const { companionOffsetX, companionOffsetY } = getManorActorMetrics(upright);
  return { x: x + (x < 485 ? companionOffsetX : -companionOffsetX), y: y + companionOffsetY };
}

function drawManorShadow(ctx: CanvasRenderingContext2D, x: number, y: number, scale = 1) {
  const innerR = 12 * scale;
  const outerR = 98 * scale;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, .23);
  const shade = ctx.createRadialGradient(0, 0, innerR, 0, 0, outerR);
  shade.addColorStop(0, '#361910bc');
  shade.addColorStop(.48, '#42211d97');
  shade.addColorStop(1, '#36181300');
  ctx.fillStyle = shade;
  ctx.fillRect(-outerR, -outerR, outerR * 2, outerR * 2);
  ctx.restore();
}

// 与 2013 复刻版 map_home.jpg 真实手绘家具像素对齐（绝不遮挡微笑兔子沙发与 7 枚墙挂勋章）
const HOME_SHORTCUTS: ReadonlyArray<{
  id: HomeFeatureId;
  kind: HomeShortcutKind;
  label: string;
  x: number;
  y: number;
  icon: string;
}> = [
  { id: 'wheel', kind: 'wheel', label: '努力转盘', x: 112, y: 344, icon: UI_ICONS.wheel },
  { id: 'feast', kind: 'thermo', label: '小屋大餐', x: 196, y: 300, icon: UI_ICONS.feast },
  { id: 'costume', kind: 'costume', label: '换装镜', x: 338, y: 262, icon: UI_ICONS.costume },
  { id: 'iv', kind: 'iv', label: '个体修炼', x: 512, y: 226, icon: UI_ICONS.ivHeart },
  { id: 'breed', kind: 'breed', label: '繁殖', x: 626, y: 250, icon: UI_ICONS.goal },
  { id: 'hatch', kind: 'breed', label: '孵蛋室', x: 814, y: 306, icon: UI_ICONS.egg },
];

function formatCountdownMmSs(totalSec: number): string {
  const safe = Math.max(0, Math.ceil(totalSec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const MonkeyGiftIcon: React.FC<{ kind: MonkeyGiftKind; size?: number }> = ({
  kind,
  size = 30,
}) => {
  if (kind === 'egg_red' || kind === 'egg_white') {
    return (
      <img
        src={assetUrl(kind === 'egg_red' ? ONSEN_EGG_RED_SRC : ONSEN_EGG_WHITE_SRC)}
        alt="温泉蛋"
        width={size}
        height={size}
        draggable={false}
        style={{ width: size, height: size, objectFit: 'contain', display: 'block' }}
      />
    );
  }
  if (kind === 'pearl') {
    return (
      <svg width={size} height={size} viewBox="0 0 36 36" aria-hidden="true">
        <defs>
          <radialGradient id="snMonkeyPearl" cx="34%" cy="30%" r="65%">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="45%" stopColor="#A5F3FC" />
            <stop offset="100%" stopColor="#0EA5E9" />
          </radialGradient>
        </defs>
        <circle cx="18" cy="18" r="13" fill="url(#snMonkeyPearl)" stroke="#1B0904" strokeWidth="2.6" />
        <ellipse cx="13.5" cy="12.5" rx="3.4" ry="2.2" transform="rotate(-26 13.5 12.5)" fill="#FFFFFF" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" aria-hidden="true">
      <path d="M18 9C21 4 27 3.5 30 6.5C27 10.5 22.5 11 18 9Z" fill="#52D62E" stroke="#1B0904" strokeWidth="2.2" />
      <path
        d="M18 8.5C26.5 8.5 31 15 30 22C29 28.2 22.5 31.8 18 32.5C13.5 31.8 7 28.2 6 22C5 15 9.5 8.5 18 8.5Z"
        fill="#FF6B7A"
        stroke="#1B0904"
        strokeWidth="2.6"
      />
      <path
        d="M18 10C12 10 8.5 15.5 9.5 21.8C10.4 26.5 14 29 18 30C15 26 15.2 15.5 18 10Z"
        fill="#FFB794"
        opacity="0.72"
      />
      <ellipse cx="13" cy="16" rx="2.3" ry="3.8" transform="rotate(14 13 16)" fill="#FFF8F0" opacity="0.88" />
    </svg>
  );
};

const FELLOW_TRAINERS: Partial<
  Record<
    MapDef['id'],
    { name: string; gender: 'boy' | 'girl'; x: number; y: number; facing: 'left' | 'right' }
  >
> = {
  shanbei: { name: '小小米', gender: 'girl', x: 642, y: 422, facing: 'left' },
  route11: { name: '阿哲', gender: 'boy', x: 528, y: 312, facing: 'left' },
  lanxing: { name: '小小米', gender: 'girl', x: 305, y: 424, facing: 'right' },
  chunlei: { name: '阿哲', gender: 'boy', x: 690, y: 392, facing: 'left' },
};

// ==================== 图片缓存器 ====================

interface CachedImg {
  img: HTMLImageElement;
  status: 'loading' | 'loaded' | 'error';
  owned: boolean;
}

const MAX_IMAGE_CACHE_ENTRIES = 120;
const IMAGE_CACHE = new Map<string, CachedImg>();

function touchImageCache(src: string, entry: CachedImg): void {
  IMAGE_CACHE.delete(src);
  IMAGE_CACHE.set(src, entry);
  while (IMAGE_CACHE.size > MAX_IMAGE_CACHE_ENTRIES) {
    const oldestKey = IMAGE_CACHE.keys().next().value;
    if (oldestKey === undefined) break;
    const evicted = IMAGE_CACHE.get(oldestKey);
    IMAGE_CACHE.delete(oldestKey);
    if (evicted?.owned) {
      evicted.img.onload = null;
      evicted.img.onerror = null;
      // Release decoded bitmap only when not pinned in shared assetCache.
      if (!hasDecodedImage(oldestKey)) {
        evicted.img.src = '';
      }
    }
  }
}

function getCachedImage(src: string): CachedImg {
  const existing = IMAGE_CACHE.get(src);
  if (existing) {
    if (existing.status === 'loading') {
      const predecoded = getDecodedImage(src);
      if (predecoded) {
        existing.img = predecoded;
        existing.status = 'loaded';
        existing.owned = false;
      }
    }
    touchImageCache(src, existing);
    return existing;
  }
  const predecoded = getDecodedImage(src);
  if (predecoded) {
    const entry: CachedImg = { img: predecoded, status: 'loaded', owned: false };
    touchImageCache(src, entry);
    return entry;
  }
  const img = new Image();
  const entry: CachedImg = { img, status: 'loading', owned: true };
  const resolved = assetUrl(src);
  img.decoding = 'async';
  img.onload = () => {
    recordAssetLoadSuccess(img.src);
    rememberDecodedImage(src, img);
    entry.status = 'loaded';
  };
  img.onerror = () => {
    if (applyLocalAssetFallback(img)) {
      return;
    }
    entry.status = 'error';
  };
  img.src = resolved;
  touchImageCache(src, entry);
  return entry;
}

/** Warm in-memory Canvas image cache from already-downloaded Service Worker / local cache. */
export function warmWorldImageCache(paths: readonly string[]): Promise<void> {
  const pending: Array<Promise<void>> = [];
  for (const raw of paths) {
    if (!raw || !raw.startsWith('./assets/')) continue;
    if (!/\.(?:png|jpe?g|webp|gif)$/i.test(raw)) continue;
    const entry = getCachedImage(raw);
    if (entry.status !== 'loading') continue;
    pending.push(
      new Promise<void>((resolve) => {
        const img = entry.img;
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        const timer = window.setTimeout(done, 4000);
        img.addEventListener(
          'load',
          () => {
            window.clearTimeout(timer);
            done();
          },
          { once: true },
        );
        img.addEventListener(
          'error',
          () => {
            window.clearTimeout(timer);
            done();
          },
          { once: true },
        );
      }),
    );
  }
  return pending.length > 0 ? Promise.all(pending).then(() => undefined) : Promise.resolve();
}

function preloadAllWalkFrames(): void {
  const genders: Array<'boy' | 'girl'> = ['boy', 'girl'];
  const dirs: Array<'f' | 'b'> = ['f', 'b'];
  const frames: Array<'idle' | 'step1' | 'step2'> = ['idle', 'step1', 'step2'];
  for (const g of genders) {
    for (const d of dirs) {
      for (const f of frames) {
        getCachedImage(resolveHeroWalkFrame(g, d, f));
      }
    }
  }
}

function resolveSpriteImage(
  speciesId: string,
  isShiny: boolean,
): { img: HTMLImageElement | null; filter?: string } {
  const primary = getCachedImage(getSpriteAssetPath(speciesId, isShiny));
  if (primary.status === 'loaded') {
    return { img: primary.img, filter: getSpriteShinyFilter(speciesId, isShiny, false) };
  }
  if (isShiny && primary.status === 'error') {
    const fb = getCachedImage(getSpriteAssetPath(speciesId, false));
    if (fb.status === 'loaded') {
      return { img: fb.img, filter: getSpriteShinyFilter(speciesId, true, true) };
    }
  }
  return { img: null };
}

// ==================== 几何与可行走区域约束 ====================

function pointInPolygon(x: number, y: number, poly: Array<{ x: number; y: number }>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function closestPointOnPolygon(
  x: number,
  y: number,
  poly: Array<{ x: number; y: number }>,
): { x: number; y: number } {
  let bestX = x;
  let bestY = y;
  let bestDistSq = Infinity;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / lenSq));
    const px = a.x + dx * t;
    const py = a.y + dy * t;
    const dSq = (x - px) * (x - px) + (y - py) * (y - py);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestX = px;
      bestY = py;
    }
  }
  return { x: bestX, y: bestY };
}

function inRect(
  x: number,
  y: number,
  r: { x: number; y: number; w: number; h: number },
  pad = 0,
): boolean {
  return x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;
}

function clampToWalkBounds(
  rawX: number,
  rawY: number,
  bounds: WalkBounds,
  avoidRect?: { x: number; y: number; w: number; h: number },
  avoidPad = 0,
): { x: number; y: number } {
  let x = Math.max(bounds.minX, Math.min(bounds.maxX, rawX));
  let y = Math.max(bounds.minY, Math.min(bounds.maxY, rawY));

  if (bounds.polygon && bounds.polygon.length >= 3 && !pointInPolygon(x, y, bounds.polygon)) {
    const clamped = closestPointOnPolygon(x, y, bounds.polygon);
    x = Math.max(bounds.minX, Math.min(bounds.maxX, clamped.x));
    y = Math.max(bounds.minY, Math.min(bounds.maxY, clamped.y));
  }

  const pushOut = (r: { x: number; y: number; w: number; h: number }, pad = 0) => {
    const rx0 = r.x - pad;
    const ry0 = r.y - pad;
    const rx1 = r.x + r.w + pad;
    const ry1 = r.y + r.h + pad;
    if (x > rx0 && x < rx1 && y > ry0 && y < ry1) {
      const dl = x - rx0;
      const dr = rx1 - x;
      const dt = y - ry0;
      const db = ry1 - y;
      const m = Math.min(dl, dr, dt, db);
      if (m === dl) x = rx0;
      else if (m === dr) x = rx1;
      else if (m === dt) y = ry0;
      else y = ry1;
    }
  };

  if (bounds.blocked) {
    for (const r of bounds.blocked) pushOut(r, 2);
  }
  if (avoidRect) pushOut(avoidRect, avoidPad);

  return {
    x: Math.max(bounds.minX, Math.min(bounds.maxX, x)),
    y: Math.max(bounds.minY, Math.min(bounds.maxY, y)),
  };
}

function isWalkablePoint(x: number, y: number, bounds: WalkBounds): boolean {
  if (x < bounds.minX - 0.5 || x > bounds.maxX + 0.5 || y < bounds.minY - 0.5 || y > bounds.maxY + 0.5) {
    return false;
  }
  if (bounds.polygon && bounds.polygon.length >= 3 && !pointInPolygon(x, y, bounds.polygon)) {
    const edge = closestPointOnPolygon(x, y, bounds.polygon);
    if (Math.hypot(x - edge.x, y - edge.y) > 2.2) return false;
  }
  if (bounds.blocked) {
    for (const r of bounds.blocked) {
      if (inRect(x, y, r, 1)) return false;
    }
  }
  return true;
}

function hasDirectWalkLine(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  bounds: WalkBounds,
): boolean {
  const dist = Math.hypot(bx - ax, by - ay);
  if (dist <= 6) return true;
  const steps = Math.ceil(dist / 6);
  for (let i = 1; i < steps; i += 1) {
    const t = i / steps;
    if (!isWalkablePoint(ax + (bx - ax) * t, ay + (by - ay) * t, bounds)) {
      return false;
    }
  }
  return true;
}

const PATH_GRID_CELL = 16;

function findWalkPath(
  startX: number,
  startY: number,
  goalX: number,
  goalY: number,
  bounds: WalkBounds,
): Array<{ x: number; y: number }> {
  const goal = { x: goalX, y: goalY };
  if (Math.hypot(goalX - startX, goalY - startY) <= 4) return [goal];
  if (hasDirectWalkLine(startX, startY, goalX, goalY, bounds)) return [goal];

  const cols = Math.max(2, Math.ceil((bounds.maxX - bounds.minX) / PATH_GRID_CELL) + 1);
  const rows = Math.max(2, Math.ceil((bounds.maxY - bounds.minY) / PATH_GRID_CELL) + 1);
  const total = cols * rows;
  if (total > 4096) return [goal];

  const walkable = new Uint8Array(total);
  const cellX = (c: number) => Math.min(bounds.maxX, bounds.minX + c * PATH_GRID_CELL);
  const cellY = (r: number) => Math.min(bounds.maxY, bounds.minY + r * PATH_GRID_CELL);

  for (let r = 0; r < rows; r += 1) {
    const wy = cellY(r);
    for (let c = 0; c < cols; c += 1) {
      const wx = cellX(c);
      if (isWalkablePoint(wx, wy, bounds)) {
        walkable[r * cols + c] = 1;
      }
    }
  }

  const nearestWalkableCell = (wx: number, wy: number): number => {
    const c0 = Math.max(0, Math.min(cols - 1, Math.round((wx - bounds.minX) / PATH_GRID_CELL)));
    const r0 = Math.max(0, Math.min(rows - 1, Math.round((wy - bounds.minY) / PATH_GRID_CELL)));
    if (walkable[r0 * cols + c0]) return r0 * cols + c0;
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let rad = 1; rad <= 5 && bestIdx === -1; rad += 1) {
      for (let dr = -rad; dr <= rad; dr += 1) {
        for (let dc = -rad; dc <= rad; dc += 1) {
          const rr = r0 + dr;
          const cc = c0 + dc;
          if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) continue;
          const idx = rr * cols + cc;
          if (!walkable[idx]) continue;
          const d = Math.hypot(cellX(cc) - wx, cellY(rr) - wy);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = idx;
          }
        }
      }
    }
    return bestIdx;
  };

  const startIdx = nearestWalkableCell(startX, startY);
  const goalIdx = nearestWalkableCell(goalX, goalY);
  if (startIdx < 0 || goalIdx < 0 || startIdx === goalIdx) return [goal];

  const gScore = new Float32Array(total).fill(Infinity);
  const fScore = new Float32Array(total).fill(Infinity);
  const cameFrom = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const inOpen = new Uint8Array(total);
  const open: number[] = [startIdx];

  const gx = goalIdx % cols;
  const gy = Math.floor(goalIdx / cols);
  gScore[startIdx] = 0;
  fScore[startIdx] = Math.hypot((startIdx % cols) - gx, Math.floor(startIdx / cols) - gy);
  inOpen[startIdx] = 1;

  const dirs = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, Math.SQRT2],
    [1, -1, Math.SQRT2],
    [-1, 1, Math.SQRT2],
    [-1, -1, Math.SQRT2],
  ] as const;

  let found = false;
  while (open.length > 0) {
    let bestPos = 0;
    let bestF = fScore[open[0]];
    for (let i = 1; i < open.length; i += 1) {
      const f = fScore[open[i]];
      if (f < bestF) {
        bestF = f;
        bestPos = i;
      }
    }
    const cur = open[bestPos];
    open[bestPos] = open[open.length - 1];
    open.pop();
    inOpen[cur] = 0;
    if (cur === goalIdx) {
      found = true;
      break;
    }
    closed[cur] = 1;
    const cx = cur % cols;
    const cy = Math.floor(cur / cols);
    for (const [dc, dr, cost] of dirs) {
      const nc = cx + dc;
      const nr = cy + dr;
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
      const nIdx = nr * cols + nc;
      if (!walkable[nIdx] || closed[nIdx]) continue;
      if (dc !== 0 && dr !== 0) {
        if (!walkable[cy * cols + nc] || !walkable[nr * cols + cx]) continue;
      }
      const tentative = gScore[cur] + cost;
      if (tentative < gScore[nIdx]) {
        cameFrom[nIdx] = cur;
        gScore[nIdx] = tentative;
        fScore[nIdx] = tentative + Math.hypot(nc - gx, nr - gy);
        if (!inOpen[nIdx]) {
          inOpen[nIdx] = 1;
          open.push(nIdx);
        }
      }
    }
  }

  if (!found) return [goal];

  const rawPts: Array<{ x: number; y: number }> = [];
  let trace = goalIdx;
  while (trace !== -1 && trace !== startIdx) {
    rawPts.push({ x: cellX(trace % cols), y: cellY(Math.floor(trace / cols)) });
    trace = cameFrom[trace];
  }
  rawPts.reverse();
  if (rawPts.length > 0) {
    rawPts[rawPts.length - 1] = goal;
  } else {
    rawPts.push(goal);
  }

  // String-pulling: collapse collinear / unobstructed waypoints into smooth segments
  const smooth: Array<{ x: number; y: number }> = [];
  let anchorX = startX;
  let anchorY = startY;
  let i = 0;
  while (i < rawPts.length) {
    let farthest = i;
    for (let j = rawPts.length - 1; j > i; j -= 1) {
      if (hasDirectWalkLine(anchorX, anchorY, rawPts[j].x, rawPts[j].y, bounds)) {
        farthest = j;
        break;
      }
    }
    const nextPt = rawPts[farthest];
    smooth.push(nextPt);
    anchorX = nextPt.x;
    anchorY = nextPt.y;
    i = farthest + 1;
  }

  return smooth.length > 0 ? smooth : [goal];
}

// ==================== 内部实体与固定粒子池 ====================

interface WildEntity {
  id: string;
  speciesId: string;
  level: number;
  isShiny: boolean;
  anchorX: number;
  anchorY: number;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  facing: 'left' | 'right';
  waitTimer: number;
  phase: number;
}

type ParticleKind = 'dust' | 'leaf' | 'snow' | 'ripple' | 'steam' | 'heart' | 'ambient';

interface Particle {
  active: boolean;
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  rot: number;
}

interface ClickRipple {
  x: number;
  y: number;
  age: number;
  duration: number;
}

type PendingAction =
  | { kind: 'portal'; portal: PortalDef }
  | { kind: 'npc'; npc: NpcDef }
  | { kind: 'wild'; wildId: string }
  | { kind: 'egg'; egg: MapEasterEggDef }
  | null;

type HoverTarget =
  | { kind: 'display'; id: string }
  | { kind: 'npc'; id: string }
  | { kind: 'wild'; id: string }
  | { kind: 'portal'; id: string }
  | { kind: 'egg'; id: string }
  | { kind: 'shortcut'; id: HomeFeatureId }
  | { kind: 'hotspring' }
  | { kind: 'monkey' }
  | { kind: 'follower' }
  | { kind: 'remote_player'; id: string }
  | { kind: 'offline_mirror'; id: string }
  | null;

type RoadState = { px: number; py: number; facing: 'left' | 'right'; wilds: WildEntity[] };

function roadParty(map: MapDef, state: RoadState): RoadParty {
  const trainer = { x: state.px, y: state.py };
  return { trainer, follower: roadFollowerSpot(map, trainer, state.facing) };
}

function buildStaticWildObstacles(map: MapDef, party?: RoadParty): ClearanceZone[] {
  return buildBaseStaticWildObstacles(map, FELLOW_TRAINERS[map.id], party);
}

// Free up space only when the trainer has stopped or the map is revealed.
// Keep unaffected wilds in place and preserve each encounter's click identity.
function settleRoadWilds(map: MapDef, state: RoadState, snap: boolean): void {
  const zones = buildStaticWildObstacles(map, roadParty(map, state));
  const displaced = state.wilds.filter(w => {
    if (minClearanceRatio(w.anchorX, w.anchorY, zones) < 1 ||
        minClearanceRatio(w.targetX, w.targetY, zones) < 1) return true;
    zones.push(wildPairZone(map.id, w.anchorX, w.anchorY), wildPairZone(map.id, w.targetX, w.targetY));
    return false;
  });
  // Wilds at the edges have fewer nearby alternatives. Reserve theirs
  // first, without sorting the original render and hit-test list.
  const midX = (map.walkBounds.minX + map.walkBounds.maxX) / 2;
  displaced.sort((a, b) => Math.abs(b.anchorX - midX) - Math.abs(a.anchorX - midX));
  for (const w of displaced) {
    const spot = pickClearWildAnchor(w.anchorX, w.anchorY, map, zones);
    zones.push(wildPairZone(map.id, spot.x, spot.y));
    w.anchorX = w.targetX = spot.x;
    w.anchorY = w.targetY = spot.y;
    if (snap) {
      w.x = spot.x;
      w.y = spot.y;
    }
  }
}

const DEFAULT_WILD_Y_FACTORS = [0.28, 0.72, 0.34, 0.76, 0.48] as const;

function buildWildEntity(
  map: MapDef,
  def: WildSpawnDef,
  slotIndex: number,
  totalSlots: number,
  zones: ClearanceZone[],
  isWeekend: boolean,
  idSuffix?: number,
): WildEntity {
  const spanX = map.walkBounds.maxX - map.walkBounds.minX;
  const spanY = map.walkBounds.maxY - map.walkBounds.minY;
  const lvSpan = Math.max(0, def.maxLevel - def.minLevel);
  const level = def.minLevel + Math.floor(Math.random() * (lvSpan + 1));
  const baseShiny = def.shinyChance ?? 0.04;
  const shinyRate =
    map.worldMapCategory === 'eco' && isWeekend ? Math.min(0.45, baseShiny * 3) : baseShiny;
  const isShiny = Math.random() < shinyRate;

  const yFactor = DEFAULT_WILD_Y_FACTORS[slotIndex % DEFAULT_WILD_Y_FACTORS.length];
  const anchor = map.wildAnchors?.[slotIndex] ?? def.anchor;
  const rawX =
    anchor?.x ??
    map.walkBounds.minX + ((slotIndex + 0.5) / Math.max(1, totalSlots)) * spanX;
  const rawY = anchor?.y ?? map.walkBounds.minY + spanY * yFactor;
  const safe = pickClearWildAnchor(rawX, rawY, map, zones);
  zones.push(wildPairZone(map.id, safe.x, safe.y));

  return {
    id:
      idSuffix !== undefined
        ? `${map.id}_w_${slotIndex}_${def.speciesId}_${idSuffix}`
        : `${map.id}_w_${slotIndex}_${def.speciesId}`,
    speciesId: def.speciesId,
    level,
    isShiny,
    anchorX: safe.x,
    anchorY: safe.y,
    x: safe.x,
    y: safe.y,
    targetX: safe.x,
    targetY: safe.y,
    facing: slotIndex % 2 === 0 ? 'left' : 'right',
    waitTimer: 1.2 + Math.random() * 2.2,
    phase: Math.random() * Math.PI * 2,
  };
}

function createWildEntities(map: MapDef, party?: RoadParty): WildEntity[] {
  if (!map.wildSpawns.length || map.maxVisibleWild <= 0) return [];
  const count = Math.min(map.maxVisibleWild, map.wildSpawns.length);
  // 确保 11 号公路棉棉球（新手捕捉教学）与扇贝镇狒狒头领（Feedback #18）每次进图必刷
  const guaranteed = getGuaranteedWildSpeciesIds(map.id);
  const chosen = sampleWeightedWildSpawns(map.wildSpawns, count, Math.random, guaranteed);

  const list: WildEntity[] = [];
  const zones = buildStaticWildObstacles(map, party);
  const islandClock = getAuthoritativeIslandClock();
  const isWeekend = islandClock.isWeekend;

  for (let i = 0; i < chosen.length; i += 1) {
    list.push(buildWildEntity(map, chosen[i], i, count, zones, isWeekend));
  }
  return list;
}

// ==================== Canvas 绘图辅助 ====================

function drawOutlinedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fill: string,
  font = '900 12.5px "PingFang SC","Microsoft YaHei",sans-serif',
  strokeWidth = 3.6,
): void {
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = strokeWidth;
  ctx.strokeStyle = '#1B0904';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

/** 2013 原版经典脚下亮绿双描边椭圆环（主角与跟随宠统一标识） */
function drawClassicGreenFootRing(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(72, 232, 56, 0.20)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(12, 56, 10, 0.88)';
  ctx.lineWidth = 4.2;
  ctx.stroke();
  ctx.strokeStyle = '#39EE2E';
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(4, rx - 2.4), Math.max(2, ry - 1.1), 0, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(235, 255, 224, 0.78)';
  ctx.lineWidth = 1.0;
  ctx.stroke();
  ctx.restore();
}

function drawContactShadow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  alpha = 0.34,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(24, 10, 4, ${alpha})`;
  ctx.fill();
  ctx.restore();
}

function drawRainbowRing(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  t: number,
): void {
  const colors = ['#FF5EC4', '#FFE14D', '#62F24A', '#3EE4FF', '#9E7BFF', '#FF6E4A'];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, ry / rx);
  ctx.lineWidth = 3.8;
  const seg = (Math.PI * 2) / colors.length;
  for (let i = 0; i < colors.length; i += 1) {
    const a0 = t * 2.2 + i * seg;
    ctx.beginPath();
    ctx.arc(0, 0, rx, a0, a0 + seg + 0.06);
    ctx.strokeStyle = colors[i];
    ctx.stroke();
  }
  ctx.restore();
}

function drawRubberDuck(ctx: CanvasRenderingContext2D, x: number, y: number, bob: number): void {
  ctx.save();
  ctx.translate(x, y + bob);
  // 身体
  ctx.beginPath();
  ctx.ellipse(0, 4, 13, 8.5, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#FFE135';
  ctx.strokeStyle = '#1B0904';
  ctx.lineWidth = 2.2;
  ctx.fill();
  ctx.stroke();
  // 小尾羽
  ctx.beginPath();
  ctx.moveTo(-11, 2);
  ctx.lineTo(-16, -3);
  ctx.lineTo(-8, -1);
  ctx.closePath();
  ctx.fillStyle = '#FFD41A';
  ctx.fill();
  ctx.stroke();
  // 头部
  ctx.beginPath();
  ctx.arc(6.5, -5, 7.2, 0, Math.PI * 2);
  ctx.fillStyle = '#FFE84D';
  ctx.fill();
  ctx.stroke();
  // 橙色扁嘴
  ctx.beginPath();
  ctx.ellipse(14, -4, 4.2, 2.3, 0.1, 0, Math.PI * 2);
  ctx.fillStyle = '#FF7A1A';
  ctx.fill();
  ctx.stroke();
  // 眼睛与高光
  ctx.beginPath();
  ctx.arc(8.8, -6.4, 1.5, 0, Math.PI * 2);
  ctx.fillStyle = '#1B0904';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(3.8, -8, 2, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.fill();
  ctx.restore();
}

function drawRoyalRainbowHalo(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  t: number,
): void {
  const pulse = 1 + 0.06 * Math.sin(t * 3.8);
  const prx = rx * pulse;
  const pry = ry * pulse;
  ctx.save();
  // 柔和金虹地光盘
  const grad = ctx.createRadialGradient(x, y, 2, x, y, prx * 1.45);
  grad.addColorStop(0, 'rgba(255, 245, 160, 0.52)');
  grad.addColorStop(0.58, 'rgba(255, 210, 72, 0.24)');
  grad.addColorStop(1, 'transparent');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(x, y, prx * 1.45, pry * 1.45, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 外圈旋转六色彩虹环
  drawRainbowRing(ctx, x, y, prx, pry, t);

  // 内圈逆向旋转流金冠环
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, pry / prx);
  ctx.rotate(-t * 1.6);
  ctx.setLineDash([7, 5]);
  ctx.beginPath();
  ctx.arc(0, 0, prx * 0.74, 0, Math.PI * 2);
  ctx.strokeStyle = '#FFF394';
  ctx.lineWidth = 2.6;
  ctx.stroke();
  ctx.restore();

  // 4 颗环绕旋转的闪耀金星
  for (let i = 0; i < 4; i += 1) {
    const ang = t * 2.4 + (i * Math.PI) / 2;
    const sx = x + Math.cos(ang) * (prx + 3);
    const sy = y + Math.sin(ang) * (pry + 2);
    drawStarSparkle(ctx, sx, sy, 4.2 + Math.sin(t * 6 + i) * 1.1, i % 2 === 0 ? '#FFF9BF' : '#7CEEFF');
  }
}

function drawSpeechBubble(ctx: CanvasRenderingContext2D, x: number, y: number, text: string): void {
  const clean = text.trim();
  if (!clean) return;
  ctx.save();
  ctx.font = '900 15px "PingFang SC","Microsoft YaHei",sans-serif';
  const maxTextW = 340;
  const lines: string[] = [];
  if (ctx.measureText(clean).width <= maxTextW) {
    lines.push(clean);
  } else {
    let line1 = '';
    let idx = 0;
    for (; idx < clean.length; idx += 1) {
      const next = line1 + clean[idx];
      if (ctx.measureText(next).width > maxTextW && line1.length > 0) break;
      line1 = next;
    }
    lines.push(line1);
    const rest = clean.slice(idx);
    if (rest) {
      let line2 = '';
      let truncated = false;
      for (let j = 0; j < rest.length; j += 1) {
        const next = line2 + rest[j];
        if (ctx.measureText(`${next}…`).width > maxTextW && line2.length > 0) {
          truncated = true;
          break;
        }
        line2 = next;
      }
      lines.push(truncated ? `${line2}…` : line2);
    }
  }
  let maxLineW = 0;
  for (const ln of lines) {
    const w = ctx.measureText(ln).width;
    if (w > maxLineW) maxLineW = w;
  }
  const bw = maxLineW + 24;
  const lineH = 20;
  const bh = lines.length === 1 ? 34 : 14 + lines.length * lineH;
  const bx = Math.max(14, Math.min(HD_WIDTH - 14 - bw, x - bw / 2));
  const by = Math.max(14, y - bh);

  ctx.beginPath();
  roundedRectPath(ctx, bx, by, bw, bh, 10);
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = '#1B0904';
  ctx.lineWidth = 2.4;
  ctx.fill();
  ctx.stroke();

  const tailX = Math.max(bx + 12, Math.min(bx + bw - 12, x));
  ctx.beginPath();
  ctx.moveTo(tailX - 6, by + bh - 1);
  ctx.lineTo(tailX, by + bh + 7);
  ctx.lineTo(tailX + 6, by + bh - 1);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.stroke();
  ctx.fillRect(tailX - 5, by + bh - 3, 10, 3);

  ctx.fillStyle = '#2B1203';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (lines.length === 1) {
    ctx.fillText(lines[0], bx + bw / 2, by + bh / 2 + 0.5);
  } else {
    const firstY = by + 7 + lineH / 2 + 0.5;
    for (let i = 0; i < lines.length; i += 1) {
      ctx.fillText(lines[i], bx + bw / 2, firstY + i * lineH);
    }
  }
  ctx.restore();
}

function drawHeart(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, alpha: number): void {
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.translate(x, y);
  const s = size / 16;
  ctx.scale(s, s);
  ctx.beginPath();
  ctx.moveTo(0, 6);
  ctx.bezierCurveTo(-10, -1, -10, -9, -4.5, -9);
  ctx.bezierCurveTo(-1.5, -9, 0, -6.5, 0, -5);
  ctx.bezierCurveTo(0, -6.5, 1.5, -9, 4.5, -9);
  ctx.bezierCurveTo(10, -9, 10, -1, 0, 6);
  ctx.closePath();
  ctx.fillStyle = '#FF5588';
  ctx.strokeStyle = '#1B0904';
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-4.2, -5.2, 1.8, 0, Math.PI * 2);
  ctx.fillStyle = '#FFD4E2';
  ctx.fill();
  ctx.restore();
}

function drawStarSparkle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const ang = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? r : r * 0.34;
    const px = Math.cos(ang) * rad;
    const py = Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.strokeStyle = '#1B0904';
  ctx.lineWidth = 1.4;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function seedAmbientParticle(p: Particle, ambience: AmbienceType, randomY: boolean): void {
  p.active = ambience !== 'none';
  p.kind = 'ambient';
  p.x = Math.random() * WORLD_WIDTH;
  p.y = randomY ? Math.random() * WORLD_HEIGHT : ambience === 'steam' ? WORLD_HEIGHT - 80 : -10;
  p.maxLife = 4 + Math.random() * 5;
  p.life = randomY ? Math.random() * p.maxLife : p.maxLife;
  p.rot = Math.random() * Math.PI * 2;
  switch (ambience) {
    case 'snow':
      p.vx = -12 + Math.random() * 24;
      p.vy = 22 + Math.random() * 24;
      p.size = 2.5 + Math.random() * 2.5;
      p.color = '#F0FAFF';
      break;
    case 'petals':
      p.vx = 14 + Math.random() * 18;
      p.vy = 18 + Math.random() * 18;
      p.size = 3.5 + Math.random() * 2.5;
      p.color = '#FFB7D5';
      break;
    case 'bamboo':
      p.vx = 18 + Math.random() * 16;
      p.vy = 16 + Math.random() * 18;
      p.size = 4.5 + Math.random() * 2.5;
      p.color = '#6CD955';
      break;
    case 'steam':
      p.x = 220 + Math.random() * 610;
      p.y = randomY ? 250 + Math.random() * 190 : 420;
      p.vx = -6 + Math.random() * 12;
      p.vy = -18 - Math.random() * 14;
      p.size = 8 + Math.random() * 10;
      p.color = 'rgba(255, 255, 255, 0.34)';
      break;
    case 'sparks':
      p.vx = -10 + Math.random() * 20;
      p.vy = -26 - Math.random() * 20;
      p.size = 2.6 + Math.random() * 2;
      p.color = '#FFE066';
      break;
    case 'confetti':
      p.vx = -14 + Math.random() * 28;
      p.vy = 20 + Math.random() * 24;
      p.size = 3.5 + Math.random() * 2;
      p.color = ['#FFE14D', '#FF5EC4', '#4CE8FF', '#7CF250'][Math.floor(Math.random() * 4)];
      break;
    default:
      p.vx = -6 + Math.random() * 12;
      p.vy = -7 + Math.random() * 14;
      p.size = 2.2 + Math.random() * 2.4;
      p.color = '#FFF5B8';
      break;
  }
}

// ==================== 主组件 ====================

export const WorldStage: React.FC<WorldStageProps> = (props) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  const [monkeyGift, setMonkeyGift] = useState<ActiveMonkeyGift | null>(null);
  const [giftBurst, setGiftBurst] = useState<GiftBurst | null>(null);
  const [confirmLeaveSoak, setConfirmLeaveSoak] = useState(false);
  const giftSeqRef = useRef(0);
  const prevSoakActiveRef = useRef(Boolean(props.hotSpringSoak?.active));
  const remoteInterpRef = useRef<Map<string, RemoteInterpState>>(new Map());
  const mirrorActorsRef = useRef<Map<string, TownMirrorActor>>(new Map());
  const remoteBubblesRef = useRef<Record<string, { text: string; expiresAt: number }>>({});
  const wildRespawnSeqRef = useRef(0);
  const engagedWildRef = useRef<{
    wildId: string;
    speciesId: string;
    slotIndex: number;
    mapId: MapDef['id'];
    battlesWon: number;
    wildCaught: number;
    stamina: number;
    engagedAt: number;
    sawDisabled: boolean;
  } | null>(null);
  const homeRendererRef = useRef<SceneHooks | null>(null);
  const route11RendererRef = useRef<SceneHooks | null>(null);
  if (!homeRendererRef.current) homeRendererRef.current = createHomeSceneRenderer();
  if (!route11RendererRef.current) route11RendererRef.current = createRoute11SceneRenderer();
  const [renderDpr] = useState<number>(() => getRenderDpr());
  const joyBaseRef = useRef<HTMLDivElement | null>(null);
  const joyKnobRef = useRef<HTMLDivElement | null>(null);
  const touchJoyRef = useRef<{
    pointerId: number | null;
    startClientX: number;
    startClientY: number;
    originHx: number;
    originHy: number;
    vx: number;
    vy: number;
    dragging: boolean;
    suppressNextClickUntil: number;
  }>({
    pointerId: null,
    startClientX: 0,
    startClientY: 0,
    originHx: 0,
    originHy: 0,
    vx: 0,
    vy: 0,
    dragging: false,
    suppressNextClickUntil: 0,
  });

  const resetTouchJoystick = () => {
    const j = touchJoyRef.current;
    j.pointerId = null;
    j.vx = 0;
    j.vy = 0;
    j.dragging = false;
    if (joyBaseRef.current) {
      joyBaseRef.current.classList.remove('is-active');
    }
    if (joyKnobRef.current) {
      joyKnobRef.current.style.transform = 'translate3d(0px, 0px, 0px)';
    }
  };

  const stateRef = useRef({
    mapId: props.map.id,
    px: props.save.pos?.x ?? props.map.spawnPoint.x,
    py: props.save.pos?.y ?? props.map.spawnPoint.y,
    targetX: null as number | null,
    targetY: null as number | null,
    waypoints: [] as Array<{ x: number; y: number }>,
    facing: 'right' as 'left' | 'right',
    dirY: 'f' as 'f' | 'b',
    moving: false,
    walkSeqIdx: 0,
    walkTimer: 0,
    walkPhase: 0,
    lastStepSfxAt: 0,
    fx: (props.save.pos?.x ?? props.map.spawnPoint.x) - 44,
    fy: props.save.pos?.y ?? props.map.spawnPoint.y,
    followerFacing: 'right' as 'left' | 'right',
    petAnimTimer: 0,
    monkeyTossTimer: 0,
    soakFxAcc: 0,
    stoveSteamAcc: 0,
    wilds: [] as WildEntity[],
    pending: null as PendingAction,
    hover: null as HoverTarget,
    ripple: null as ClickRipple | null,
    inHotSpring: false,
    hotSpringAcc: 0,
    keys: new Set<string>(),
    particles: Array.from({ length: MAX_PARTICLES }, (): Particle => ({
      active: false,
      kind: 'dust',
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 1,
      size: 4,
      color: '#FFF',
      rot: 0,
    })),
    nextParticleIdx: 22,
    fps: 60,
    fpsFrames: 0,
    fpsAcc: 0,
    lastReportedWalk: '',
    lastReportedPos: '',
    lastReportedMotion: '',
    lastPosSyncAt: 0,
    wasDisabled: Boolean(props.disabled),
    mapFadeTimer: 0,
    time: 0,
  });

  // 同步同图远端在线训练师快照插值缓冲，并预加载全部行走帧与跟随精灵立绘（不触发 React 渲染）
  useEffect(() => {
    const map = remoteInterpRef.current;

    const preloadRemoteAssets = (rp: RemotePlayerState) => {
      const genderKey: 'boy' | 'girl' = rp.avatar.gender === 'F' ? 'girl' : 'boy';
      const costumeId = rp.avatar.costumeId || 'starter_cap';
      if (costumeId === 'starter_cap') {
        for (const dir of ['f', 'b'] as const) {
          for (const frame of ['idle', 'step1', 'step2'] as const) {
            getCachedImage(resolveHeroWalkFrame(genderKey, dir, frame));
          }
        }
      } else {
        getCachedImage(resolveHeroCostumeSprite(genderKey, costumeId));
      }

      const followerId = rp.avatar.followerSpeciesId || null;
      const followerShiny = Boolean(rp.avatar.followerShiny);
      if (followerId) {
        getCachedImage(getSpriteAssetPath(followerId, followerShiny));
        if (followerShiny) {
          getCachedImage(getSpriteAssetPath(followerId, false));
        }
      }
    };

    const apply = (incoming: RemotePlayerState[]) => {
      if (isPrivateSoloMap(propsRef.current.map.id)) {
        map.clear();
        return;
      }
      const nowMs = performance.now();
      const activeIds = new Set<string>();
      for (const rp of incoming) {
        if (rp.playerId === propsRef.current.selfPlayerId || rp.mapId !== propsRef.current.map.id) continue;
        activeIds.add(rp.playerId);
        preloadRemoteAssets(rp);
        const followerSpeciesId = rp.avatar.followerSpeciesId || null;
        const followerShiny = Boolean(rp.avatar.followerShiny);
        const existing = map.get(rp.playerId);
        if (existing) {
          const followerChanged =
            existing.followerSpeciesId !== followerSpeciesId ||
            existing.followerShiny !== followerShiny;
          if (followerChanged) {
            existing.followerSpeciesId = followerSpeciesId;
            existing.followerShiny = followerShiny;
            existing.followerImgFailed = false;
            if (followerSpeciesId && !existing.player.avatar.followerSpeciesId) {
              existing.followerX = existing.renderX - 42;
              existing.followerY = existing.renderY + 8;
              existing.followerFacing = existing.facing;
            }
          }

          const isSeqReset = rp.seq === 0 && existing.lastSeq > 0;
          const isNewMotion =
            isSeqReset ||
            rp.seq > existing.lastSeq ||
            (rp.seq === 0 &&
              (rp.x !== existing.targetX ||
                rp.y !== existing.targetY ||
                rp.facing !== existing.facing ||
                rp.dirY !== existing.dirY ||
                rp.moving !== existing.moving));
          if (isNewMotion) {
            const snapped = pushRemoteSample(existing.samples, {
              t: nowMs,
              x: rp.x,
              y: rp.y,
              facing: rp.facing,
              dirY: rp.dirY,
              moving: rp.moving,
              seq: rp.seq,
            });
            if (snapped) {
              existing.justSnapped = true;
            }
            existing.lastSeq = rp.seq;
            existing.targetX = rp.x;
            existing.targetY = rp.y;
            existing.facing = rp.facing;
            existing.dirY = rp.dirY;
            existing.moving = rp.moving;
          }
          existing.player = rp;
        } else {
          map.set(rp.playerId, {
            renderX: rp.x,
            renderY: rp.y,
            targetX: rp.x,
            targetY: rp.y,
            facing: rp.facing,
            dirY: rp.dirY,
            moving: rp.moving,
            visualMoving: false,
            walkPhase: 0,
            walkSeqIdx: 0,
            walkTimer: 0,
            samples: [
              {
                t: nowMs,
                x: rp.x,
                y: rp.y,
                facing: rp.facing,
                dirY: rp.dirY,
                moving: rp.moving,
                seq: rp.seq,
              },
            ],
            lastSeq: rp.seq,
            justSnapped: false,
            followerX: rp.x - 42,
            followerY: rp.y + 8,
            followerFacing: rp.facing,
            followerBob: 0,
            followerSpeed: 0,
            followerSpeciesId,
            followerShiny,
            followerImgFailed: false,
            player: rp,
          });
        }
      }
      for (const key of Array.from(map.keys())) {
        if (!activeIds.has(key)) {
          map.delete(key);
        }
      }

      // 真人上线/进图互斥去重：若某留影对应的真人已在同图，立即平滑退场该留影
      const liveQuwans = new Set<string>();
      for (const interp of map.values()) {
        liveQuwans.add(interp.player.quwanId);
      }
      const pNow = propsRef.current;
      const filteredMirrors = filterTownMirrors(pNow.offlineMirrors ?? [], {
        mapId: pNow.map.id,
        selfQuwanId: pNow.selfQuwanId ?? pNow.save.quwanId,
        liveRemoteQuwanIds: liveQuwans,
        hideOfflineMirrors: pNow.hideOfflineMirrors || pNow.hideMode !== 0,
      });
      syncTownMirrorActors(mirrorActorsRef.current, filteredMirrors, pNow.map, {
        immediateRemove: Boolean(pNow.hideOfflineMirrors || pNow.hideMode !== 0 || !isTownMirrorAllowedMap(pNow.map.id)),
        wildPositions: stateRef.current.wilds,
      });
    };

    if (!props.remoteFeed || isPrivateSoloMap(props.map.id)) {
      apply([]);
      remoteBubblesRef.current = {};
      return undefined;
    }

    const unsubSnap = props.remoteFeed.subscribe((snap) => {
      apply(snap.remotePlayers);
      if (snap.remoteChatBubbles) {
        remoteBubblesRef.current = { ...snap.remoteChatBubbles };
      } else {
        remoteBubblesRef.current = {};
      }
    });

    const unsubMotion = props.remoteFeed.subscribeRemoteMotion?.((evt) => {
      if (isPrivateSoloMap(propsRef.current.map.id)) return;
      if (evt.playerId === propsRef.current.selfPlayerId || evt.mapId !== propsRef.current.map.id) {
        return;
      }
      const existing = map.get(evt.playerId);
      if (!existing || evt.seq <= existing.lastSeq) return;
      const snapped = pushRemoteSample(existing.samples, {
        t: evt.receivedAt,
        x: evt.x,
        y: evt.y,
        facing: evt.facing,
        dirY: evt.dirY,
        moving: evt.moving,
        seq: evt.seq,
      });
      if (snapped) {
        existing.justSnapped = true;
      }
      existing.lastSeq = evt.seq;
      existing.targetX = evt.x;
      existing.targetY = evt.y;
      existing.facing = evt.facing;
      existing.dirY = evt.dirY;
      existing.moving = evt.moving;
      existing.player = {
        ...existing.player,
        x: evt.x,
        y: evt.y,
        facing: evt.facing,
        dirY: evt.dirY,
        moving: evt.moving,
        seq: evt.seq,
      };
    });

    return () => {
      unsubSnap();
      unsubMotion?.();
    };
  }, [props.remoteFeed, props.selfPlayerId, props.map.id]);

  // 地图或服装变更时预加载资源 & 初始化位置/明雷/氛围粒子
  useEffect(() => {
    const { map, save } = props;
    getCachedImage(map.bgImage);
    const genderKey = save.gender === 'F' ? 'girl' : 'boy';
    getCachedImage(resolveHeroCostumeSprite(genderKey, save.equippedCostumeId));
    getCachedImage(resolveHeroWalkFrame(genderKey, 'f', 'idle'));
    for (const npc of map.npcs) getCachedImage(getNpcAssetPath(npc.npcKey));
    const lead = save.party.find((s) => s.uid === save.followUid) ?? save.party[0];
    if (lead) {
      const leadDisp = getDisplaySpeciesId(lead);
      const leadShiny = isSpriteShiny(lead);
      getCachedImage(getSpriteAssetPath(leadDisp, leadShiny));
      if (leadShiny) {
        getCachedImage(getSpriteAssetPath(leadDisp, false));
      }
    }
    const timer = window.setTimeout(() => {
      preloadAllWalkFrames();
      for (const ws of map.wildSpawns) {
        getCachedImage(getSpriteAssetPath(ws.speciesId, false));
        getCachedImage(getSpriteAssetPath(ws.speciesId, true));
      }
      for (const ds of map.displaySprites ?? []) {
        getCachedImage(getSpriteAssetPath(ds.speciesId, Boolean(ds.isShiny)));
      }
      if (map.id === 'home') {
        for (const sc of HOME_SHORTCUTS) getCachedImage(sc.icon);
      }
      if (map.id === 'route15') {
        getCachedImage(YELLOW_DUCK_SRC);
        getCachedImage(SPRING_MONKEY_SRC);
        getCachedImage(ONSEN_EGG_RED_SRC);
        getCachedImage(ONSEN_EGG_WHITE_SRC);
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [props.map, props.save.gender, props.save.equippedCostumeId, props.save.followUid, props.save.party]);

  // 15 号公路池畔小猴定时抛投闪烁礼物球（每 ~8s 一次，或刚开始泡汤时立即抛投！）
  useEffect(() => {
    if (props.map.id !== 'route15') {
      setMonkeyGift(null);
      setGiftBurst(null);
      setConfirmLeaveSoak(false);
      return;
    }

    let expireTimer = 0;
    const kinds: readonly MonkeyGiftKind[] = ['peach', 'pearl', 'egg_red', 'egg_white'];

    const tossGift = () => {
      if (propsRef.current.disabled) return;
      giftSeqRef.current += 1;
      const seq = giftSeqRef.current;
      const spot = MONKEY_GIFT_SPOTS[(seq - 1) % MONKEY_GIFT_SPOTS.length];
      const kind = kinds[(seq - 1) % kinds.length];
      stateRef.current.monkeyTossTimer = 0.6;
      setMonkeyGift({ id: seq, kind, x: spot.x, y: spot.y });
      window.clearTimeout(expireTimer);
      expireTimer = window.setTimeout(() => {
        setMonkeyGift((cur) => (cur && cur.id === seq ? null : cur));
      }, MONKEY_GIFT_LIFETIME_MS);
    };

    const initialTimer = window.setTimeout(
      tossGift,
      props.hotSpringSoak?.active ? 550 : 2800,
    );
    const interval = window.setInterval(tossGift, MONKEY_GIFT_INTERVAL_MS);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearTimeout(expireTimer);
      window.clearInterval(interval);
    };
  }, [props.map.id]);

  // 刚刚开始泡温泉时，小猴立刻欢快丢出第一颗礼物球！
  useEffect(() => {
    const isSoaking = Boolean(props.hotSpringSoak?.active);
    const wasSoaking = prevSoakActiveRef.current;
    prevSoakActiveRef.current = isSoaking;
    if (!isSoaking) {
      setConfirmLeaveSoak(false);
      return;
    }
    if (props.map.id === 'route15' && !wasSoaking) {
      audio.playSfx('splashDuck');
      const t = window.setTimeout(() => {
        giftSeqRef.current += 1;
        const seq = giftSeqRef.current;
        const kinds: readonly MonkeyGiftKind[] = ['peach', 'pearl', 'egg_red', 'egg_white'];
        const spot = MONKEY_GIFT_SPOTS[(seq - 1) % MONKEY_GIFT_SPOTS.length];
        stateRef.current.monkeyTossTimer = 0.65;
        setMonkeyGift({
          id: seq,
          kind: kinds[(seq - 1) % kinds.length],
          x: spot.x,
          y: spot.y,
        });
      }, 450);
      return () => window.clearTimeout(t);
    }
  }, [props.hotSpringSoak?.active, props.map.id]);

  useEffect(() => {
    const st = stateRef.current;
    const { map, save } = props;
    const useSaved = save.mapId === map.id && save.pos;
    const safe = clampToWalkBounds(
      useSaved ? save.pos.x : map.spawnPoint.x,
      useSaved ? save.pos.y : map.spawnPoint.y,
      map.walkBounds,
    );
    const prevMapId = st.mapId;
    st.mapId = map.id;
    if (prevMapId && prevMapId !== map.id) {
      st.mapFadeTimer = 0.18;
    }
    // Only adjust a fresh arrival, never a player's saved walking position.
    const courtyard = map.id === 'manor';
    const uprightArrival = Boolean(propsRef.current.portraitManor);
    const arrivalMetrics = getManorActorMetrics(uprightArrival);
    const byFire = courtyard && prevMapId && prevMapId !== 'manor'
      && safe.x === map.spawnPoint.x && safe.y === map.spawnPoint.y;
    st.px = byFire ? arrivalMetrics.arrivalX : safe.x;
    st.py = byFire ? arrivalMetrics.arrivalY : safe.y;
    if (byFire) {
      st.facing = 'right';
      st.dirY = 'f';
    }
    const party = map.id === 'route11' ? roadParty(map, st) : undefined;
    const follower = courtyard ? manorCompanion(st.px, st.py, uprightArrival) : party?.follower;
    st.fx = follower?.x ?? safe.x - 44;
    st.fy = follower?.y ?? safe.y;
    st.targetX = null;
    st.targetY = null;
    st.waypoints = [];
    st.pending = null;
    st.moving = false;
    st.walkSeqIdx = 0;
    st.walkTimer = 0;
    st.inHotSpring = Boolean(map.hotSpringRect && inRect(safe.x, safe.y, map.hotSpringRect));
    st.hotSpringAcc = 0;
    st.wilds = createWildEntities(map, party);
    st.ripple = null;
    st.keys.clear();
    engagedWildRef.current = null;
    remoteInterpRef.current.clear();
    mirrorActorsRef.current.clear();
    remoteBubblesRef.current = {};

    const ambientCount = map.ambience === 'none' ? 0 : 18;
    for (let i = 0; i < MAX_PARTICLES; i += 1) {
      if (i < ambientCount) seedAmbientParticle(st.particles[i], map.ambience, true);
      else st.particles[i].active = false;
    }
  }, [props.map.id]);

  // 同步离线留影快照并预加载外观与随行精灵（必须在切图重置 effect 之后声明，防止首次挂载带非空快照被 clear 清空）
  useEffect(() => {
    const liveQuwans = new Set<string>();
    for (const interp of remoteInterpRef.current.values()) {
      if (interp.player.mapId === props.map.id) {
        liveQuwans.add(interp.player.quwanId);
      }
    }
    const filtered = filterTownMirrors(props.offlineMirrors ?? [], {
      mapId: props.map.id,
      selfQuwanId: props.selfQuwanId ?? props.save.quwanId,
      liveRemoteQuwanIds: liveQuwans,
      hideOfflineMirrors: Boolean(props.hideOfflineMirrors || props.hideMode !== 0),
    });

    for (const m of filtered) {
      const genderKey: 'boy' | 'girl' = m.avatar.gender === 'F' ? 'girl' : 'boy';
      const costumeId = m.avatar.costumeId || 'starter_cap';
      if (costumeId === 'starter_cap') {
        for (const dir of ['f', 'b'] as const) {
          for (const frame of ['idle', 'step1', 'step2'] as const) {
            getCachedImage(resolveHeroWalkFrame(genderKey, dir, frame));
          }
        }
      } else {
        getCachedImage(resolveHeroCostumeSprite(genderKey, costumeId));
      }
      if (m.avatar.followerSpeciesId) {
        getCachedImage(getSpriteAssetPath(m.avatar.followerSpeciesId, Boolean(m.avatar.followerShiny)));
        if (m.avatar.followerShiny) {
          getCachedImage(getSpriteAssetPath(m.avatar.followerSpeciesId, false));
        }
      }
    }

    const immediateRemove = Boolean(
      props.hideOfflineMirrors || props.hideMode !== 0 || !isTownMirrorAllowedMap(props.map.id),
    );
    syncTownMirrorActors(mirrorActorsRef.current, filtered, props.map, {
      immediateRemove,
      wildPositions: stateRef.current.wilds,
    });
  }, [
    props.offlineMirrors,
    props.hideOfflineMirrors,
    props.hideMode,
    props.map,
    props.selfQuwanId,
    props.save.quwanId,
  ]);

  // 野外战斗结束返回地图后，按权重重抽被击败/收服槽位（优先刷新当前地图上未露面的精灵，保证全物种轮换）
  useEffect(() => {
    const rec = engagedWildRef.current;
    if (!rec) return;
    if (rec.mapId !== props.map.id) {
      engagedWildRef.current = null;
      return;
    }
    if (props.disabled) {
      if (!rec.sawDisabled) {
        if (Date.now() - rec.engagedAt <= 1500) {
          rec.sawDisabled = true;
        } else {
          engagedWildRef.current = null;
        }
      }
      return;
    }
    if (!rec.sawDisabled) return;

    engagedWildRef.current = null;
    const didWildEncounter =
      props.save.stats.battlesWon > rec.battlesWon ||
      props.save.stats.wildCaught > rec.wildCaught ||
      props.save.stamina < rec.stamina;
    if (!didWildEncounter) return;

    const map = props.map;
    if (!map.wildSpawns.length || map.maxVisibleWild <= 0) return;
    const st = stateRef.current;
    const idx = st.wilds.findIndex((w) => w.id === rec.wildId);
    const slotIndex =
      idx >= 0 ? idx : Math.min(rec.slotIndex, Math.max(0, st.wilds.length - 1));
    const others = st.wilds.filter((_, i) => i !== slotIndex);
    const visibleSpecies = new Set(others.map((w) => w.speciesId));

    // Keep the highlighted target available only while the capture guide is active.
    let nextDef: WildSpawnDef | null = null;
    const target = props.captureGuideSpeciesId;
    if (target && !visibleSpecies.has(target)) {
      nextDef = map.wildSpawns.find((s) => s.speciesId === target) ?? null;
    }
    if (!nextDef) {
      nextDef = pickRespawnWildSpawn(map.wildSpawns, visibleSpecies, rec.speciesId, Math.random);
    }
    if (!nextDef) return;

    const road = map.id === 'route11' ? roadParty(map, st) : undefined;
    const zones = buildStaticWildObstacles(map, road);
    for (const other of others) {
      zones.push(road ? wildPairZone(map.id, other.anchorX, other.anchorY)
        : { x: other.anchorX, y: other.anchorY, rx: 108, ry: 58 });
    }
    wildRespawnSeqRef.current += 1;
    const isWeekend = getAuthoritativeIslandClock().isWeekend;
    const count = Math.min(map.maxVisibleWild, map.wildSpawns.length);
    const replacement = buildWildEntity(
      map,
      nextDef,
      slotIndex,
      count,
      zones,
      isWeekend,
      wildRespawnSeqRef.current,
    );
    getCachedImage(getSpriteAssetPath(replacement.speciesId, replacement.isShiny));
    if (replacement.isShiny) {
      getCachedImage(getSpriteAssetPath(replacement.speciesId, false));
    }
    if (idx >= 0) {
      st.wilds[idx] = replacement;
    } else if (st.wilds.length < count) {
      st.wilds.push(replacement);
    } else if (st.wilds.length > 0) {
      st.wilds[slotIndex] = replacement;
    }
    if (st.hover?.kind === 'wild' && st.hover.id === rec.wildId) {
      st.hover = null;
    }
  }, [
    props.disabled,
    props.map,
    props.save.stats.battlesWon,
    props.save.stats.wildCaught,
    props.save.stamina,
    props.captureGuideSpeciesId,
  ]);

  const engageWildEntity = (w: WildEntity) => {
    const p = propsRef.current;
    const st = stateRef.current;
    const slotIndex = st.wilds.findIndex((item) => item.id === w.id);
    engagedWildRef.current = {
      wildId: w.id,
      speciesId: w.speciesId,
      slotIndex: slotIndex >= 0 ? slotIndex : 0,
      mapId: p.map.id,
      battlesWon: p.save.stats.battlesWon,
      wildCaught: p.save.stats.wildCaught,
      stamina: p.save.stamina,
      engagedAt: Date.now(),
      sawDisabled: false,
    };
    p.onEngageWild({
      speciesId: w.speciesId,
      level: w.level,
      isShiny: w.isShiny,
      isDreamCatch: p.map.isTownDreamCatch,
    });
  };

  // A visitor uses an existing roaming position. Keep the tutorial target,
  // the town's fixed encounter and every visible shiny partner intact.
  useEffect(() => {
    const invite = props.invitation;
    if (!invite || props.disabled || props.map.id !== invite.map) return;
    const st = stateRef.current;
    const guestId = 'festival-guest-';
    const fixed = getGuaranteedWildSpeciesIds(invite.map) ?? [];
    let index = st.wilds.findIndex(w => w.id.startsWith(guestId));
    if (index < 0) index = st.wilds.findIndex(w => !w.isShiny && !fixed.includes(w.speciesId));
    const previous = st.wilds[index];
    if (previous) {
      const { speciesId, level } = invite;
      st.wilds[index] = { ...previous, id: guestId + speciesId, speciesId, level, isShiny: false };
      getCachedImage(getSpriteAssetPath(speciesId));
      st.hover = null;
      st.pending = null;
      props.onToast?.(getSpecies(speciesId).name + '来赴约了！找一找挂着小灯笼的伙伴。');
    } else {
      props.onToast?.('这里有闪光精灵，先遇见它们，再邀请伙伴吧。');
    }
    props.onInvitationSettled?.();
  }, [props.invitation, props.map.id, props.disabled, props.onInvitationSettled, props.onToast]);

  // 触发最近可交互对象（供 Space/E 键与外部句柄调用）
  const interactNearest = (): boolean => {
    const st = stateRef.current;
    const p = propsRef.current;
    if (p.disabled) return false;

    let bestDist = INTERACT_RANGE;
    let winner: (() => void) | null = null;
    const consider = (dist: number, fn: () => void) => {
      if (dist <= bestDist) {
        bestDist = dist;
        winner = fn;
      }
    };

    for (const ds of p.map.displaySprites ?? []) {
      const d = Math.hypot(ds.x - st.px, ds.y - st.py);
      consider(d, () => {
        audio.playSfx('click');
        if (p.onClickDisplaySprite) p.onClickDisplaySprite(ds);
        else p.onEngageWild({ speciesId: ds.speciesId, level: ds.level, isShiny: Boolean(ds.isShiny) });
      });
    }
    for (const npc of p.map.npcs) {
      const d = Math.hypot(npc.x - st.px, npc.y - st.py);
      consider(d, () => {
        audio.playSfx('click');
        p.onTalkNpc(npc);
      });
    }
    for (const egg of p.map.easterEggs ?? []) {
      const collected = p.save.foundEasterEggs.includes(egg.id);
      if (collected && egg.id !== 'egg_sb_heal_machine') continue;
      const cx = egg.x + egg.w / 2;
      const cy = egg.y + egg.h / 2;
      const d = Math.hypot(cx - st.px, cy - st.py);
      consider(d, () => {
        audio.playSfx(egg.id === 'egg_sb_heal_machine' ? 'healMachine' : 'coin');
        p.onEasterEgg(egg);
      });
    }
    for (const w of st.wilds) {
      const d = Math.hypot(w.x - st.px, w.y - st.py);
      consider(d, () => {
        audio.playSfx('click');
        engageWildEntity(w);
      });
    }
    for (const portal of p.map.portals) {
      if (isGroundPortalHidden(p.map.id, portal.id, p.tutorialStep)) continue;
      const d = Math.hypot(portal.x - st.px, portal.y - st.py);
      consider(d, () => {
        audio.playSfx('warp');
        p.onPortal(portal);
      });
    }

    if (winner) {
      st.targetX = null;
      st.targetY = null;
      st.pending = null;
      (winner as () => void)();
      return true;
    }
    return false;
  };

  const spawnParticle = (partial: Omit<Particle, 'active'>) => {
    const st = stateRef.current;
    const poolStart = 20;
    const slot = st.particles[st.nextParticleIdx];
    slot.active = true;
    slot.kind = partial.kind;
    slot.x = partial.x;
    slot.y = partial.y;
    slot.vx = partial.vx;
    slot.vy = partial.vy;
    slot.life = partial.life;
    slot.maxLife = partial.maxLife;
    slot.size = partial.size;
    slot.color = partial.color;
    slot.rot = partial.rot;
    st.nextParticleIdx = poolStart + ((st.nextParticleIdx - poolStart + 1) % (MAX_PARTICLES - poolStart));
  };

  const spawnFootstepFx = (x: number, y: number, map: MapDef, inSpring: boolean) => {
    if (map.id === 'route15' && inSpring) {
      spawnParticle({
        kind: 'ripple',
        x,
        y: y - 2,
        vx: 0,
        vy: 0,
        life: 0.65,
        maxLife: 0.65,
        size: 10,
        color: '#67E8F9',
        rot: 0,
      });
      spawnParticle({
        kind: 'steam',
        x: x + (Math.random() - 0.5) * 16,
        y: y - 14,
        vx: (Math.random() - 0.5) * 10,
        vy: -22 - Math.random() * 14,
        life: 0.9,
        maxLife: 0.9,
        size: 8,
        color: 'rgba(255,255,255,0.55)',
        rot: 0,
      });
      return;
    }

    if (map.id === 'eco_ice' || map.terrain === 'ice') {
      for (let i = 0; i < 3; i += 1) {
        spawnParticle({
          kind: 'snow',
          x: x + (Math.random() - 0.5) * 14,
          y: y - 2,
          vx: (Math.random() - 0.5) * 32,
          vy: -14 - Math.random() * 18,
          life: 0.48,
          maxLife: 0.48,
          size: 3 + Math.random() * 2,
          color: '#E0F7FF',
          rot: 0,
        });
      }
      return;
    }

    if (
      map.id === 'eco_bamboo' ||
      map.id === 'chunlei' ||
      map.id === 'gym_forest' ||
      map.terrain === 'grass'
    ) {
      for (let i = 0; i < 3; i += 1) {
        spawnParticle({
          kind: 'leaf',
          x: x + (Math.random() - 0.5) * 14,
          y: y - 2,
          vx: (Math.random() - 0.5) * 36,
          vy: -18 - Math.random() * 18,
          life: 0.46,
          maxLife: 0.46,
          size: 4 + Math.random() * 2,
          color: i === 0 ? '#8CE848' : '#4BB828',
          rot: Math.random() * Math.PI,
        });
      }
      return;
    }

    // route11 / qijie / shanbei / 其余暖沙土尘烟
    for (let i = 0; i < 2; i += 1) {
      spawnParticle({
        kind: 'dust',
        x: x + (Math.random() - 0.5) * 12,
        y: y - 1,
        vx: (Math.random() - 0.5) * 28,
        vy: -10 - Math.random() * 14,
        life: 0.42,
        maxLife: 0.42,
        size: 5 + Math.random() * 3,
        color: '#EAD2A2',
        rot: 0,
      });
    }
  };

  const setWalkDestination = (
    rawX: number,
    rawY: number,
    pending: PendingAction = null,
    showRipple = true,
    rippleDuration = 0.52,
  ) => {
    const st = stateRef.current;
    const p = propsRef.current;
    const clamped = clampToWalkBounds(rawX, rawY, p.map.walkBounds);
    const path = findWalkPath(st.px, st.py, clamped.x, clamped.y, p.map.walkBounds);
    const first = path[0] ?? clamped;
    st.targetX = first.x;
    st.targetY = first.y;
    st.waypoints = path.slice(1);
    st.pending = pending;
    if (showRipple) {
      st.ripple = { x: clamped.x, y: clamped.y, age: 0, duration: rippleDuration };
    }
  };

  const commandMoveTo = (rawX: number, rawY: number, showRipple = true) => {
    setWalkDestination(rawX, rawY, null, showRipple, 0.52);
  };

  useImperativeHandle(props.handleRef, () => ({
    getPlayerPos: () => ({ x: Math.round(stateRef.current.px), y: Math.round(stateRef.current.py) }),
    getFollowerPos: () => ({ x: Math.round(stateRef.current.fx), y: Math.round(stateRef.current.fy) }),
    getFps: () => Math.round(stateRef.current.fps),
    getWildCount: () => stateRef.current.wilds.length,
    getWalkState: () => {
      const st = stateRef.current;
      return {
        moving: st.moving,
        dirY: st.dirY,
        facing: st.facing,
        frame: WALK_SEQUENCE[st.walkSeqIdx],
        costume: propsRef.current.save.equippedCostumeId || 'starter_cap',
      };
    },
    moveTo: (x: number, y: number) => commandMoveTo(x, y, true),
    walkTo: (x: number, y: number) => commandMoveTo(x, y, true),
    interactNearest,
    triggerFirstWild: () => {
      const st = stateRef.current;
      const p = propsRef.current;
      const target = st.wilds.find((w) => w.speciesId === p.captureGuideSpeciesId) ?? st.wilds[0];
      if (!target) return false;
      engageWildEntity(target);
      return true;
    },
    enterHotSpring: () => {
      const hs = propsRef.current.map.hotSpringRect;
      if (!hs) return false;
      commandMoveTo(hs.x + hs.w * 0.5, hs.y + hs.h * 0.52, true);
      return true;
    },
  }));

  // 键盘控制：WASD / 方向键 + Space / E 互动
  useEffect(() => {
    const isTypingTarget = (el: EventTarget | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (propsRef.current.disabled || isTypingTarget(e.target)) return;
      if (propsRef.current.map.id === 'manor' && e.key === ' ' && e.target instanceof HTMLButtonElement) return;
      if (typeof e.key !== 'string') return;
      const k = e.key.toLowerCase();
      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
        e.preventDefault();
        stateRef.current.keys.add(k);
        stateRef.current.targetX = null;
        stateRef.current.targetY = null;
        stateRef.current.waypoints = [];
        stateRef.current.pending = null;
      } else if (k === ' ' || k === 'e') {
        e.preventDefault();
        interactNearest();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (typeof e.key !== 'string') return;
      stateRef.current.keys.delete(e.key.toLowerCase());
    };

    const onBlur = () => {
      stateRef.current.keys.clear();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // 主渲染与物理循环（桌面 60fps；手机/省电档 30fps；弹窗遮挡 4fps；切后台完全休眠 0% 占用）
  useEffect(() => {
    let rafId = 0;
    let disposed = false;
    let lastTs = performance.now();
    let lastDrawTs = 0;
    let disabledFrameDrawn = false;
    let lastDisabledMapId = '';
    let perf = getPerfSnapshot();
    const unsubPerf = subscribePerfProfile((next) => {
      perf = next;
    });
    const drawFestival = makeStreetLights();
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    const scheduleNext = () => {
      if (disposed || document.hidden) {
        rafId = 0;
        return;
      }
      rafId = window.requestAnimationFrame(loop);
    };

    const loop = (now: number) => {
      rafId = 0;
      if (disposed || document.hidden) return;

      const p = propsRef.current;

      let resumingFromDisabled = false;
      // Freeze Canvas2D redraw when occluded by an opaque battle/modal (only redraw once or on map switch)
      if (p.disabled) {
        if (disabledFrameDrawn && lastDisabledMapId === p.map.id) {
          lastTs = now;
          scheduleNext();
          return;
        }
        disabledFrameDrawn = true;
        lastDisabledMapId = p.map.id;
      } else {
        if (disabledFrameDrawn) {
          resumingFromDisabled = true;
          disabledFrameDrawn = false;
          lastDisabledMapId = '';
          lastTs = now;
        }
        const minFrameMs = perf.targetFps < 55 ? 1000 / Math.max(15, perf.targetFps) - 1.5 : 0;
        if (!resumingFromDisabled && minFrameMs > 0 && lastDrawTs > 0 && now - lastDrawTs < minFrameMs) {
          scheduleNext();
          return;
        }
      }

      lastDrawTs = now;
      const rawDtMs = resumingFromDisabled ? 0 : now - lastTs;
      if (!resumingFromDisabled && !p.disabled) {
        recordTelemetryFrame(rawDtMs);
      }
      const dt = Math.min(0.06, Math.max(0.001, rawDtMs / 1000));
      lastTs = now;

      const st = stateRef.current;
      const canvas = canvasRef.current;
      if (!canvas) {
        scheduleNext();
        return;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        scheduleNext();
        return;
      }

      st.time += dt;
      if (st.mapFadeTimer > 0) {
        st.mapFadeTimer = Math.max(0, st.mapFadeTimer - dt);
      }
      st.fpsFrames += 1;
      st.fpsAcc += dt;
      if (st.fpsAcc >= 0.5) {
        st.fps = st.fpsFrames / st.fpsAcc;
        st.fpsFrames = 0;
        st.fpsAcc = 0;
      }

      const wasDisabled = st.wasDisabled;
      if (p.disabled) {
        st.keys.clear();
        if (touchJoyRef.current.pointerId !== null) {
          resetTouchJoystick();
        }
        if (!st.wasDisabled) {
          st.wasDisabled = true;
          st.targetX = null;
          st.targetY = null;
          st.waypoints = [];
          if (st.moving) {
            st.moving = false;
            st.walkSeqIdx = 0;
            st.walkTimer = 0;
            const stopX = Math.round(st.px * 10) / 10;
            const stopY = Math.round(st.py * 10) / 10;
            const stopSig = `${stopX.toFixed(1)},${stopY.toFixed(1)},${st.facing},${st.dirY},0`;
            st.lastReportedMotion = stopSig;
            p.onMotionChange?.({
              x: stopX,
              y: stopY,
              facing: st.facing,
              dirY: st.dirY,
              moving: false,
            });
          }
        }
      } else {
        st.wasDisabled = false;
      }

      const activeRenderer: SceneHooks | null =
        p.map.id === 'home'
          ? homeRendererRef.current
          : p.map.id === 'route11'
            ? route11RendererRef.current
            : null;

      // 1. 玩家移动更新（温泉正式泡汤中时定位于碧水中央享受！）
      const isSoakingActive = p.map.id === 'route15' && Boolean(p.hotSpringSoak?.active);
      let vx = 0;
      let vy = 0;
      if (!p.disabled && !isSoakingActive) {
        if (st.keys.has('a') || st.keys.has('arrowleft')) vx -= 1;
        if (st.keys.has('d') || st.keys.has('arrowright')) vx += 1;
        if (st.keys.has('w') || st.keys.has('arrowup')) vy -= 1;
        if (st.keys.has('s') || st.keys.has('arrowdown')) vy += 1;
        const joy = touchJoyRef.current;
        if (joy.dragging && vx === 0 && vy === 0 && (joy.vx !== 0 || joy.vy !== 0)) {
          vx = joy.vx;
          vy = joy.vy;
          st.targetX = null;
          st.targetY = null;
          st.waypoints = [];
          st.pending = null;
        }
      }

      const costume = p.save.equippedCostumeId || 'starter_cap';
      let isMoving = false;

      if (isSoakingActive) {
        st.px = HOT_SPRING_SOAK_POS.x;
        st.py = HOT_SPRING_SOAK_POS.y;
        st.targetX = null;
        st.targetY = null;
        st.waypoints = [];
        st.pending = null;
        st.facing = 'right';
        st.dirY = 'f';
        st.soakFxAcc += dt;
        if (st.soakFxAcc >= 0.62) {
          st.soakFxAcc -= 0.62;
          spawnParticle({
            kind: 'ripple',
            x: HOT_SPRING_SOAK_POS.x,
            y: HOT_SPRING_SOAK_POS.y - 6,
            vx: 0,
            vy: 0,
            life: 1.15,
            maxLife: 1.15,
            size: 16,
            color: '#D6FCF5',
            rot: 0,
          });
          spawnParticle({
            kind: 'steam',
            x: HOT_SPRING_SOAK_POS.x + (Math.random() - 0.5) * 44,
            y: HOT_SPRING_SOAK_POS.y - 24,
            vx: (Math.random() - 0.5) * 10,
            vy: -22 - Math.random() * 14,
            life: 1.15,
            maxLife: 1.15,
            size: 7 + Math.random() * 5,
            color: 'rgba(255,255,255,0.58)',
            rot: 0,
          });
        }
      } else if (vx !== 0 || vy !== 0) {
        const len = Math.hypot(vx, vy);
        vx /= len;
        vy /= len;
        const next = clampToWalkBounds(
          st.px + vx * WALK_SPEED * dt,
          st.py + vy * WALK_SPEED * dt,
          p.map.walkBounds,
        );
        isMoving = Math.hypot(next.x - st.px, next.y - st.py) > 0.08;
        st.px = next.x;
        st.py = next.y;
      } else if (st.targetX !== null && st.targetY !== null && !p.disabled) {
        const dx = st.targetX - st.px;
        const dy = st.targetY - st.py;
        const dist = Math.hypot(dx, dy);
        const step = WALK_SPEED * dt;
        if (dist <= Math.max(3, step)) {
          st.px = st.targetX;
          st.py = st.targetY;
          if (st.waypoints.length > 0) {
            const nextWp = st.waypoints.shift()!;
            st.targetX = nextWp.x;
            st.targetY = nextWp.y;
            isMoving = true;
          } else {
            st.targetX = null;
            st.targetY = null;
          }
        } else {
          vx = dx / dist;
          vy = dy / dist;
          let next = clampToWalkBounds(st.px + vx * step, st.py + vy * step, p.map.walkBounds);
          if (Math.hypot(next.x - st.px, next.y - st.py) <= 0.08) {
            const slideX = clampToWalkBounds(st.px + vx * step, st.py, p.map.walkBounds);
            const slideY = clampToWalkBounds(st.px, st.py + vy * step, p.map.walkBounds);
            const distX = Math.hypot(slideX.x - st.px, slideX.y - st.py);
            const distY = Math.hypot(slideY.x - st.px, slideY.y - st.py);
            if (distX > distY && distX > 0.08) next = slideX;
            else if (distY > 0.08) next = slideY;
          }
          isMoving = Math.hypot(next.x - st.px, next.y - st.py) > 0.08;
          if (!isMoving) {
            if (st.waypoints.length > 0) {
              const nextWp = st.waypoints.shift()!;
              st.targetX = nextWp.x;
              st.targetY = nextWp.y;
            } else {
              st.targetX = null;
              st.targetY = null;
            }
          } else {
            st.px = next.x;
            st.py = next.y;
          }
        }
      }

      if (isMoving) {
        if (Math.abs(vx) > 0.08) st.facing = vx < 0 ? 'left' : 'right';
        if (vy < -0.15) st.dirY = 'b';
        else if (vy > 0.08 || Math.abs(vx) > 0.08) st.dirY = 'f';

        st.walkTimer += dt;
        st.walkPhase += dt / (WALK_FRAME_SEC * 4);
        if (st.walkTimer >= WALK_FRAME_SEC) {
          st.walkTimer -= WALK_FRAME_SEC;
          st.walkSeqIdx = (st.walkSeqIdx + 1) % WALK_SEQUENCE.length;
          const frameNow = WALK_SEQUENCE[st.walkSeqIdx];
          if (frameNow === 'step1' || frameNow === 'step2') {
            spawnFootstepFx(st.px, st.py, p.map, st.inHotSpring);
            if (activeRenderer?.onFootstep) {
              activeRenderer.onFootstep({
                ctx,
                time: st.time,
                dt,
                playerX: st.px,
                playerY: st.py,
                playerMoving: true,
                hoverKind: st.hover?.kind ?? null,
                hoverId: st.hover && 'id' in st.hover ? st.hover.id : null,
                bgImg: null,
                tutorialStep: p.tutorialStep ?? 6,
                wilds: st.wilds,
              });
            } else if (now - st.lastStepSfxAt > 260) {
              st.lastStepSfxAt = now;
              if (p.map.id === 'home') {
                audio.playSfx('footstepWood');
              } else if (p.map.id === 'route11') {
                audio.playSfx(p.map.terrain === 'grass' ? 'footstepGrass' : 'footstepSand');
              } else {
                audio.playSfx('step');
              }
            }
          }
        }
      } else {
        st.walkSeqIdx = 0;
        st.walkTimer = 0;
      }
      if (p.map.id === 'route11' && !p.disabled && !isMoving && !st.pending && (st.moving || wasDisabled)) {
        settleRoadWilds(p.map, st, wasDisabled);
      }
      st.moving = isMoving;

      const curFrame = WALK_SEQUENCE[st.walkSeqIdx];
      const walkTag = `${st.dirY}_${curFrame}_${st.moving ? 1 : 0}_${costume}`;
      if (walkTag !== st.lastReportedWalk) {
        st.lastReportedWalk = walkTag;
        canvas.dataset.walkFrame = walkTag;
        p.onWalkFrameChange?.({
          moving: st.moving,
          dirY: st.dirY,
          facing: st.facing,
          frame: curFrame,
          costume,
        });
      }
      const posTag = `${Math.round(st.px)},${Math.round(st.py)}`;
      if (posTag !== st.lastReportedPos) {
        st.lastReportedPos = posTag;
        canvas.dataset.playerPos = posTag;
        if (now - st.lastPosSyncAt > 180) {
          st.lastPosSyncAt = now;
          p.onPositionChange?.({ x: Math.round(st.px), y: Math.round(st.py) });
        }
      }

      const motionX = Math.round(st.px * 10) / 10;
      const motionY = Math.round(st.py * 10) / 10;
      const motionSig = `${motionX.toFixed(1)},${motionY.toFixed(1)},${st.facing},${st.dirY},${st.moving ? 1 : 0}`;
      if (!p.disabled && motionSig !== st.lastReportedMotion) {
        st.lastReportedMotion = motionSig;
        p.onMotionChange?.({
          x: motionX,
          y: motionY,
          facing: st.facing,
          dirY: st.dirY,
          moving: st.moving,
        });
      }

      // 1B. 同图远端在线玩家 60fps 快照缓冲插值 + 跟随宠平滑追踪
      const sampleNow = performance.now();
      const remoteBlend = 1 - Math.exp(-26 * dt);
      const remoteFollowerLerp = 1 - Math.exp(-5.4 * dt);
      for (const interp of remoteInterpRef.current.values()) {
        const sampled = sampleRemotePosition(interp.samples, sampleNow);
        const targetX = sampled ? sampled.x : interp.targetX;
        const targetY = sampled ? sampled.y : interp.targetY;
        if (sampled) {
          interp.facing = sampled.facing;
          interp.dirY = sampled.dirY;
          interp.moving = sampled.moving;
        }

        const prevRx = interp.renderX;
        const prevRy = interp.renderY;
        const dx = targetX - interp.renderX;
        const dy = targetY - interp.renderY;
        const dist = Math.hypot(dx, dy);
        const snappedNow = interp.justSnapped || dist > REMOTE_TELEPORT_SNAP_PX;
        if (snappedNow || dist < 0.25) {
          interp.renderX = targetX;
          interp.renderY = targetY;
          interp.justSnapped = false;
        } else {
          interp.renderX += dx * remoteBlend;
          interp.renderY += dy * remoteBlend;
        }

        const visualSpeed = snappedNow
          ? 0
          : Math.hypot(interp.renderX - prevRx, interp.renderY - prevRy) / dt;
        const visualMoving = visualSpeed > 6;
        interp.visualMoving = visualMoving;

        if (visualMoving) {
          interp.walkTimer += dt;
          interp.walkPhase += dt / (WALK_FRAME_SEC * 4);
          if (interp.walkTimer >= WALK_FRAME_SEC) {
            interp.walkTimer -= WALK_FRAME_SEC;
            interp.walkSeqIdx = (interp.walkSeqIdx + 1) % WALK_SEQUENCE.length;
          }
        } else {
          interp.walkSeqIdx = 0;
          interp.walkTimer = 0;
        }

        if (interp.followerSpeciesId) {
          const desiredFx = interp.renderX + (interp.facing === 'right' ? -42 : 42);
          const desiredFy = interp.renderY + (interp.dirY === 'b' ? 12 : 6);
          const fDist = Math.hypot(desiredFx - interp.followerX, desiredFy - interp.followerY);
          if (snappedNow || fDist > REMOTE_TELEPORT_SNAP_PX) {
            interp.followerX = desiredFx;
            interp.followerY = desiredFy;
            interp.followerSpeed = 0;
            interp.followerBob = 0;
          } else {
            const prevFx = interp.followerX;
            const prevFy = interp.followerY;
            interp.followerX += (desiredFx - interp.followerX) * remoteFollowerLerp;
            interp.followerY += (desiredFy - interp.followerY) * remoteFollowerLerp;
            interp.followerSpeed =
              Math.hypot(interp.followerX - prevFx, interp.followerY - prevFy) / dt;
            if (interp.followerSpeed > 22) {
              interp.followerBob = Math.abs(Math.sin(st.time * 12 + interp.walkPhase)) * 6.5;
            } else {
              interp.followerBob *= Math.exp(-12 * dt);
            }
          }
          if (Math.abs(interp.renderX - interp.followerX) > 4) {
            interp.followerFacing = interp.renderX >= interp.followerX ? 'right' : 'left';
          }
        }
      }

      // 1C. 公共城镇离线留影客户端本地 A* 巡游（零服务端移动包、绝不发假公屏气泡）
      if (p.hideMode === 0 && !p.hideOfflineMirrors && isTownMirrorAllowedMap(p.map.id)) {
        stepMirrorActors(mirrorActorsRef.current, dt, p.map, findWalkPath, st.time, st.wilds);
      }

      // 2. 自动走近后触发待办互动
      if (st.pending && !p.disabled) {
        const act = st.pending;
        if (act.kind === 'portal') {
          if (Math.hypot(act.portal.x - st.px, act.portal.y - st.py) <= Math.max(46, act.portal.radius + 14)) {
            st.pending = null;
            st.targetX = null;
            st.targetY = null;
            audio.playSfx('warp');
            p.onPortal(act.portal);
          }
        } else if (act.kind === 'npc') {
          if (Math.hypot(act.npc.x - st.px, act.npc.y - st.py) <= WALK_TRIGGER_RANGE) {
            st.pending = null;
            st.targetX = null;
            st.targetY = null;
            audio.playSfx('click');
            p.onTalkNpc(act.npc);
          }
        } else if (act.kind === 'wild') {
          const w = st.wilds.find((item) => item.id === act.wildId);
          if (!w) {
            st.pending = null;
          } else if (Math.hypot(w.x - st.px, w.y - st.py) <= WALK_TRIGGER_RANGE) {
            st.pending = null;
            st.targetX = null;
            st.targetY = null;
            audio.playSfx('click');
            engageWildEntity(w);
          } else if (st.targetX === null) {
            st.targetX = w.x;
            st.targetY = w.y;
          }
        } else if (act.kind === 'egg') {
          const cx = act.egg.x + act.egg.w / 2;
          const cy = act.egg.y + act.egg.h / 2;
          if (Math.hypot(cx - st.px, cy - st.py) <= 120 || st.targetX === null) {
            st.pending = null;
            st.targetX = null;
            st.targetY = null;
            audio.playSfx(act.egg.id === 'egg_sb_heal_machine' ? 'healMachine' : 'coin');
            p.onEasterEgg(act.egg);
          }
        }
      }

      // 3. 15 号公路温泉检测 & 庄园铜锅蒸汽
      const nowInSpring =
        isSoakingActive ||
        Boolean(p.map.hotSpringRect && inRect(st.px, st.py, p.map.hotSpringRect));
      if (nowInSpring && !st.inHotSpring) {
        audio.playSfx('splashDuck');
        spawnFootstepFx(st.px, st.py, p.map, true);
        st.hotSpringAcc = 0;
      }
      st.inHotSpring = nowInSpring;
      if (nowInSpring && !p.disabled && !isSoakingActive) {
        st.hotSpringAcc += dt;
        if (st.hotSpringAcc >= HOT_SPRING_TICK_SEC) {
          st.hotSpringAcc -= HOT_SPRING_TICK_SEC;
          p.onHotSpringTick();
        }
      }
      if (st.monkeyTossTimer > 0) st.monkeyTossTimer = Math.max(0, st.monkeyTossTimer - dt);

      if (p.map.id === 'manor') {
        st.stoveSteamAcc += dt;
        if (st.stoveSteamAcc >= 0.48) {
          st.stoveSteamAcc -= 0.48;
          spawnParticle({
            kind: 'steam',
            x: MANOR_STOVE_STEAM_POS.x + (Math.random() - 0.5) * 18,
            y: MANOR_STOVE_STEAM_POS.y,
            vx: (Math.random() - 0.5) * 10,
            vy: -20 - Math.random() * 14,
            life: 1.05,
            maxLife: 1.05,
            size: 6 + Math.random() * 4.5,
            color: 'rgba(255, 250, 232, 0.58)',
            rot: 0,
          });
        }
      }

      // 4. 跟随精灵弹性阻尼追踪（泡汤时乖乖在木梯平台边守护！）
      const courtyard = p.map.id === 'manor';
      const upright = Boolean(p.portraitManor && !p.disabled);
      const manorMetrics = getManorActorMetrics(upright);
      const road = p.map.id === 'route11' ? roadParty(p.map, st) : undefined;
      const companion = courtyard ? manorCompanion(st.px, st.py, upright) : road?.follower;
      const desiredFx = isSoakingActive
        ? HOT_SPRING_FOLLOWER_DECK_POS.x
        : companion?.x ?? st.px + (st.facing === 'right' ? -44 : 44);
      const desiredFy = isSoakingActive
        ? HOT_SPRING_FOLLOWER_DECK_POS.y
        : companion?.y ?? st.py + (st.dirY === 'b' ? 12 : -4);
      const fLerp = 1 - Math.exp(-5.4 * dt);
      const prevFx = st.fx;
      const prevFy = st.fy;
      st.fx += (desiredFx - st.fx) * fLerp;
      st.fy += (desiredFy - st.fy) * fLerp;
      if (p.map.walkBounds.polygon) {
        const safe = clampToWalkBounds(st.fx, st.fy, p.map.walkBounds);
        st.fx = safe.x;
        st.fy = safe.y;
      }
      const followerSpeed = Math.hypot(st.fx - prevFx, st.fy - prevFy) / dt;
      if (Math.abs(st.px - st.fx) > 4) {
        st.followerFacing = st.px >= st.fx ? 'right' : 'left';
      }
      if (st.petAnimTimer > 0) st.petAnimTimer = Math.max(0, st.petAnimTimer - dt);

      // 5. 野外明雷轻柔巡逻（严守 anchor，绝不踏入温泉池、障碍或贴近 NPC/传送门）
      for (const w of st.wilds) {
        const dx = w.targetX - w.x;
        const dy = w.targetY - w.y;
        const d = Math.hypot(dx, dy);
        if (d < 2) {
          w.waitTimer -= dt;
          if (w.waitTimer <= 0) {
            w.waitTimer = 1.8 + Math.random() * 2.6;
            const patrolZones = buildStaticWildObstacles(p.map, road);
            for (const other of st.wilds) {
              if (other.id !== w.id) {
                if (road) {
                  patrolZones.push(wildPairZone(p.map.id, other.anchorX, other.anchorY));
                  patrolZones.push(wildPairZone(p.map.id, other.targetX, other.targetY));
                } else {
                  patrolZones.push({ x: other.anchorX, y: other.anchorY, rx: 104, ry: 78 });
                }
              }
            }
            const baseRatio = minClearanceRatio(w.anchorX, w.anchorY, patrolZones);
            const minAllowed = road ? 1 : Math.min(0.88, baseRatio * 0.92);
            let chosen = { x: w.anchorX, y: w.anchorY };
            for (let attempt = 0; attempt < 4; attempt += 1) {
              const ang = Math.random() * Math.PI * 2;
              const rad = Math.random() * 16;
              const cand = clampToWalkBounds(
                w.anchorX + Math.cos(ang) * rad,
                w.anchorY + Math.sin(ang) * rad,
                p.map.walkBounds,
                p.map.hotSpringRect,
                20,
              );
              if (minClearanceRatio(cand.x, cand.y, patrolZones) >= minAllowed) {
                chosen = cand;
                break;
              }
            }
            w.targetX = chosen.x;
            w.targetY = chosen.y;
          }
        } else {
          const spd = (road && d > 16 ? Math.min(140, 28 + (d - 16) * 4) : 28) * dt;
          w.x += (dx / d) * Math.min(spd, d);
          w.y += (dy / d) * Math.min(spd, d);
          if (Math.abs(dx) > 1) w.facing = dx < 0 ? 'left' : 'right';
        }
      }

      // 6. 粒子与点击涟漪更新
      if (st.ripple) {
        st.ripple.age += dt;
        if (st.ripple.age >= st.ripple.duration) st.ripple = null;
      }
      for (let i = 0; i < MAX_PARTICLES; i += 1) {
        const pt = st.particles[i];
        if (!pt.active) continue;
        pt.life -= dt;
        if (pt.life <= 0) {
          if (pt.kind === 'ambient' && p.map.ambience !== 'none') {
            seedAmbientParticle(pt, p.map.ambience, false);
          } else {
            pt.active = false;
          }
          continue;
        }
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        if (pt.kind === 'ripple') pt.size += 36 * dt;
        if (pt.kind === 'leaf') pt.rot += 3.8 * dt;
        if (pt.kind === 'heart') pt.vx *= 0.96;
      }

      // ==================== 绘制阶段 (Native 1280x720 logical, DPR >= 2 backing buffer) ====================
      const project = upright ? courtyardPoint : worldToHd;
      const width = upright ? PORTRAIT_WIDTH : HD_WIDTH;
      const height = upright ? PORTRAIT_HEIGHT : HD_HEIGHT;
      const dpr = upright ? 1 : perf.effectiveDpr;
      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const s = ENTITY_SCALE;
      const bg = getCachedImage(p.map.bgImage);
      const sceneCtx: SceneRenderContext = {
        ctx,
        time: st.time,
        dt,
        playerX: st.px,
        playerY: st.py,
        playerMoving: st.moving,
        hoverKind: st.hover?.kind ?? null,
        hoverId: st.hover && 'id' in st.hover ? st.hover.id : null,
        bgImg: bg.status === 'loaded' ? bg.img : null,
        tutorialStep: p.tutorialStep ?? 6,
        captureGuideSpeciesId: p.captureGuideSpeciesId,
        wilds: st.wilds,
      };

      // 背景图与场景光照
      if (activeRenderer) {
        activeRenderer.drawBackgroundAndLight(sceneCtx);
      } else if (!upright && bg.status === 'loaded') {
        if (courtyard) ctx.drawImage(bg.img, 0, -13, HD_WIDTH, HD_HEIGHT + 26);
        else ctx.drawImage(bg.img, 0, 0, HD_WIDTH, HD_HEIGHT);
      } else if (!upright) {
        const grad = ctx.createLinearGradient(0, 0, 0, height);
        grad.addColorStop(0, '#6BC0F2');
        grad.addColorStop(1, '#79C455');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }

      if (p.festival?.songs[0]) {
        const here = worldToHd(st.px, st.py);
        drawFestival(ctx, p.save, p.festival, here.x, here.y, st.time, dt,
          perf.reduceParticles || reduceMotion.matches, getCachedImage);
      }

      if (courtyard && p.hasDailySummonReady) {
        const altar = upright ? { x: 180, y: 500 } : worldToHd(MANOR_ALTAR_DISC.x, MANOR_ALTAR_DISC.y);
        drawStarSparkle(ctx, altar.x, altar.y, 9 + 2 * Math.sin(st.time * 3), '#fffbd1');
      }

      // 15 号公路温泉池：悬停微光提示与柔和池面波纹
      if (p.map.id === 'route15' && p.map.hotSpringRect && !isSoakingActive) {
        const isPoolHover = st.hover?.kind === 'hotspring';
        if (isPoolHover && p.onOpenHotSpringModal) {
          const soakHd = worldToHd(HOT_SPRING_SOAK_POS.x, HOT_SPRING_SOAK_POS.y);
          ctx.save();
          ctx.beginPath();
          ctx.ellipse(soakHd.x, soakHd.y, 130 * s, 48 * s, 0, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(130, 250, 240, 0.16)';
          ctx.strokeStyle = '#E0FFFF';
          ctx.lineWidth = 2.6 * s;
          ctx.stroke();
          ctx.fill();
          ctx.restore();
          drawOutlinedText(
            ctx,
            '点击进入露天温泉',
            soakHd.x,
            soakHd.y - 6 * s,
            '#FFF9C2',
            '900 16px "PingFang SC","Microsoft YaHei",sans-serif',
          );
        }
      }

      // Queue only labels that need to clear a local foot ring with the actors.
      const drawables: Array<{ y: number; draw: () => void }> = [];

      if (courtyard) {
        const fire = getCachedImage('./assets/v3-scenes/b2-manor-fire.webp');
        if (fire.status === 'loaded') drawables.push({ y: 361, draw: () => {
          ctx.save();
          if (upright) ctx.translate(390 - 639, 944 - 415);
          const glow = ctx.createRadialGradient(639, 415, 10, 639, 415, 100);
          glow.addColorStop(0, '#ffac00bb');
          glow.addColorStop(1, '#ffac0000');
          ctx.fillStyle = glow;
          ctx.fillRect(539, 315, 200, 200);
          ctx.drawImage(fire.img, 596, 342, 86, 124);
          ctx.restore();
        } });
      }

      // 传送阵光环（底层地面）
      const isFtueWorld = (p.tutorialStep ?? 6) < 6;
      for (const portal of p.map.portals) {
        if (isGroundPortalHidden(p.map.id, portal.id, p.tutorialStep)) continue;
        const ptHd = worldToHd(portal.x, portal.y);
        const isHover = st.hover?.kind === 'portal' && st.hover.id === portal.id;
        const isQuestBlue =
          portal.id === 'p_home_to_r11' ||
          Boolean(p.activeQuest?.targetMap && portal.targetMap === p.activeQuest.targetMap);
        const fillHex = isQuestBlue ? '#38BDF8' : portal.color;
        const rimHex = isQuestBlue ? '#0EA5E9' : portal.color;
        const pulse = 1 + (isQuestBlue ? 0.1 : 0.08) * Math.sin(st.time * (isQuestBlue ? 3.8 : 3.4));
        const rx = portal.radius * s * (isHover ? 1.12 : 1) * pulse;
        const ry = rx * PORTAL_ASPECT;

        ctx.save();
        // 任务/11号公路蓝色传送阵额外外层青蓝光晕，确保与「蓝色传送阵」指引 100% 一致
        if (isQuestBlue) {
          const halo = ctx.createRadialGradient(
            ptHd.x,
            ptHd.y,
            rx * 0.25,
            ptHd.x,
            ptHd.y,
            rx * 1.38,
          );
          halo.addColorStop(0, 'rgba(56, 189, 248, 0.55)');
          halo.addColorStop(0.55, 'rgba(14, 165, 233, 0.30)');
          halo.addColorStop(1, 'transparent');
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.ellipse(ptHd.x, ptHd.y, rx * 1.38, ry * 1.38, 0, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.beginPath();
        ctx.ellipse(ptHd.x, ptHd.y, rx, ry, 0, 0, Math.PI * 2);
        const pGrad = ctx.createRadialGradient(
          ptHd.x,
          ptHd.y,
          2,
          ptHd.x,
          ptHd.y,
          rx,
        );
        pGrad.addColorStop(0, isQuestBlue ? '#E0F2FEEE' : `${fillHex}CC`);
        pGrad.addColorStop(0.48, `${fillHex}${isQuestBlue ? 'CC' : '66'}`);
        pGrad.addColorStop(0.78, `${rimHex}${isQuestBlue ? '77' : '33'}`);
        pGrad.addColorStop(1, 'transparent');
        ctx.fillStyle = pGrad;
        ctx.fill();
        ctx.lineWidth = (isHover ? 3.4 : isQuestBlue ? 3.0 : 2.2) * s;
        ctx.strokeStyle = isHover ? '#FFE85E' : isQuestBlue ? '#38BDF8' : rimHex;
        ctx.stroke();

        ctx.beginPath();
        ctx.ellipse(ptHd.x, ptHd.y, rx * PORTAL_INNER_RING, ry * PORTAL_INNER_RING, 0, 0, Math.PI * 2);
        ctx.strokeStyle = isQuestBlue ? '#E0F2FE' : '#FFFDE0';
        ctx.lineWidth = (isQuestBlue ? 2.0 : 1.5) * s;
        ctx.stroke();
        ctx.restore();

        if (isQuestBlue && isFtueWorld) {
          for (let i = 0; i < 3; i += 1) {
            const ang = st.time * 1.9 + (i * Math.PI * 2) / 3;
            const sx = ptHd.x + Math.cos(ang) * (rx * 0.96);
            const sy = ptHd.y + Math.sin(ang) * (ry * 0.96);
            drawStarSparkle(
              ctx,
              sx,
              sy,
              (3.4 + Math.sin(st.time * 5 + i) * 0.9) * s,
              i % 2 === 0 ? '#E0F2FE' : '#38BDF8',
            );
          }
        }

        if (portal.lockedHint) {
          continue;
        }
        const tagPrefix =
          portal.kind === 'gym' ? '道馆 · ' : portal.kind === 'vs' ? 'VS · ' : '';
        const label = tagPrefix + portal.label;
        // The street lane below this exit is occupied by tall roaming sprites.
        const labelOffset = ry + 13 * s;
        const labelY = ptHd.y + (portal.id === 'p_sb_to_bc' ? -labelOffset : labelOffset);
        const font = '900 15.5px "PingFang SC","Microsoft YaHei",sans-serif';
        const color = isHover ? '#FFE85E' : isQuestBlue ? '#E0F2FE' : '#FFFDF5';
        const drawLabel = () => drawOutlinedText(ctx, label, ptHd.x, labelY, color, font, 4.2);
        const overlapsFeet = (x: number, y: number, rx: number, ry: number) => {
          const foot = worldToHd(x, y);
          if (Math.abs(foot.y - labelY) > ry * s + 10) return false;
          ctx.font = font;
          return Math.abs(foot.x - ptHd.x) <= rx * s + ctx.measureText(label).width / 2 + 2.1;
        };
        // Draw just after the overlapping feet, never above nearer heads or the HUD.
        const depth = Math.max(
          !isSoakingActive && overlapsFeet(st.px, st.py, 25, 9.5) ? st.py : -1,
          overlapsFeet(st.fx, st.fy, 28, 10.5) ? st.fy : -1,
        );
        if (depth >= 0) drawables.push({ y: depth + 0.01, draw: drawLabel });
        else drawLabel();
      }

      // 地面绿色星点点击涟漪
      if (st.ripple) {
        const ripHd = project(st.ripple.x, st.ripple.y);
        const k = st.ripple.age / st.ripple.duration;
        const alpha = 1 - k;
        const rx = (8 + k * 28) * s;
        const ry = rx * 0.46;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.ellipse(ripHd.x, ripHd.y, rx, ry, 0, 0, Math.PI * 2);
        ctx.strokeStyle = '#62F24A';
        ctx.lineWidth = 3 * s;
        ctx.stroke();
        for (let i = 0; i < 4; i += 1) {
          const ang = k * 2.4 + (i * Math.PI) / 2;
          const sx = ripHd.x + Math.cos(ang) * rx;
          const sy = ripHd.y + Math.sin(ang) * ry;
          drawStarSparkle(ctx, sx, sy, 4.8 * (1 - k * 0.5) * s, '#D4FF8A');
        }
        ctx.restore();
      }

      // 地面涟漪粒子（温泉水波）
      for (let i = 0; i < MAX_PARTICLES; i += 1) {
        const pt = st.particles[i];
        if (!pt.active || pt.kind !== 'ripple') continue;
        const ptHd = project(pt.x, pt.y);
        const a = pt.life / pt.maxLife;
        ctx.save();
        ctx.globalAlpha = a * 0.72;
        ctx.beginPath();
        ctx.ellipse(ptHd.x, ptHd.y, pt.size * s, pt.size * 0.4 * s, 0, 0, Math.PI * 2);
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = 2.2 * s;
        ctx.stroke();
        ctx.restore();
      }

      // 彩蛋闪烁星与「精灵治疗仪」翠绿十字徽章
      for (const egg of p.map.easterEggs ?? []) {
        const collected = p.save.foundEasterEggs.includes(egg.id);
        const isHealMachine = egg.id === 'egg_sb_heal_machine';
        if (collected && !isHealMachine) continue;
        const cx = egg.x + egg.w / 2;
        const cy = egg.y + egg.h / 2;
        const eggHd = worldToHd(cx, cy);
        const isHover = st.hover?.kind === 'egg' && st.hover.id === egg.id;
        const bob = Math.sin(st.time * 3.1 + cx) * 3 * s;

        if (isHealMachine) {
          ctx.save();
          ctx.translate(eggHd.x, eggHd.y + bob);
          ctx.beginPath();
          ctx.arc(0, 0, (isHover ? 16 : 14) * s, 0, Math.PI * 2);
          ctx.fillStyle = '#22C55E';
          ctx.strokeStyle = '#1B0904';
          ctx.lineWidth = 2.4 * s;
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(-3 * s, -8 * s, 6 * s, 16 * s);
          ctx.fillRect(-8 * s, -3 * s, 16 * s, 6 * s);
          ctx.restore();
          drawOutlinedText(
            ctx,
            egg.label,
            eggHd.x,
            eggHd.y - 32 * s,
            isHover ? '#FFE85E' : '#DCFCE7',
            '900 15px "PingFang SC","Microsoft YaHei",sans-serif',
            4,
          );
        } else {
          const sr = ((isHover ? 11 : 8) + Math.sin(st.time * 5 + cy) * 2) * s;
          drawStarSparkle(ctx, eggHd.x, eggHd.y + bob, sr, '#FFE85E');
          if (isHover) {
            drawOutlinedText(
              ctx,
              egg.label,
              eggHd.x,
              eggHd.y + 20 * s,
              '#FFE85E',
              '900 15px "PingFang SC","Microsoft YaHei",sans-serif',
              4,
            );
          }
        }
      }

      // 15 号公路池畔温泉小猴
      if (p.map.id === 'route15') {
        drawables.push({
          y: HOT_SPRING_MONKEY_POS.y,
          draw: () => {
            const mHd = worldToHd(HOT_SPRING_MONKEY_POS.x, HOT_SPRING_MONKEY_POS.y);
            const isHover = st.hover?.kind === 'monkey';
            const tossK = st.monkeyTossTimer > 0 ? 1 - st.monkeyTossTimer / 0.6 : 0;
            const hop = st.monkeyTossTimer > 0 ? Math.sin(tossK * Math.PI) * 14 * s : 0;
            const breathe = 1 + 0.025 * Math.sin(st.time * 3.2);
            const sz = 66 * s;
            drawContactShadow(ctx, mHd.x, mHd.y, 20 * s, 7 * s, 0.36);
            const mImg = getCachedImage(SPRING_MONKEY_SRC);
            if (mImg.status === 'loaded') {
              ctx.save();
              ctx.translate(mHd.x, mHd.y - hop);
              ctx.scale(1, breathe);
              if (isHover) ctx.filter = 'drop-shadow(0 0 8px #FFE85E)';
              ctx.drawImage(mImg.img, -sz / 2, -sz * 0.9, sz, sz);
              ctx.restore();
            }
            drawOutlinedText(
              ctx,
              '温泉小猴',
              mHd.x,
              mHd.y + 11 * s,
              isHover ? '#FFE85E' : '#FFF4C8',
              '900 15px "PingFang SC","Microsoft YaHei",sans-serif',
              4,
            );
          },
        });
      }

      // 神兽山等定点悬浮展示精灵 (map.displaySprites)
      (p.map.displaySprites ?? []).forEach((ds, idx) => {
        drawables.push({
          y: ds.y,
          draw: () => {
            const dsHd = worldToHd(ds.x, ds.y);
            const sc = (ds.scale ?? 1) * s;
            const isHover = st.hover?.kind === 'display' && st.hover.id === ds.id;
            const hoverY = Math.sin(st.time * 2.1 + idx * 1.1) * 6 * s;
            const shadowRx = 32 * sc;
            const shadowRy = 11 * sc;

            ctx.save();
            ctx.beginPath();
            ctx.ellipse(dsHd.x, dsHd.y, shadowRx * 1.38, shadowRy * 1.38, 0, 0, Math.PI * 2);
            ctx.strokeStyle = isHover ? '#FFF8B0' : '#FFD24C';
            ctx.lineWidth = (isHover ? 3.5 : 2.4) * s;
            ctx.stroke();
            ctx.beginPath();
            ctx.ellipse(dsHd.x, dsHd.y, shadowRx * 1.1, shadowRy * 1.1, 0, 0, Math.PI * 2);
            ctx.fillStyle = isHover
              ? 'rgba(255, 232, 94, 0.36)'
              : 'rgba(255, 200, 60, 0.18)';
            ctx.fill();
            ctx.restore();

            drawContactShadow(ctx, dsHd.x, dsHd.y, shadowRx, shadowRy, 0.34);

            const drawSize = 105 * sc;
            const { img, filter } = resolveSpriteImage(ds.speciesId, Boolean(ds.isShiny));
            if (img) {
              ctx.save();
              ctx.translate(dsHd.x, dsHd.y - 10 * s + hoverY);
              if (isHover) {
                ctx.filter = `${filter ?? ''} drop-shadow(0 0 12px #FFE85E)`.trim();
              } else if (filter) {
                ctx.filter = filter;
              }
              ctx.drawImage(img, -drawSize / 2, -drawSize * 0.9, drawSize, drawSize);
              ctx.restore();
            }

            if (ds.isBoss) {
              const tagY = dsHd.y - drawSize * 0.92 + hoverY - 12 * s;
              ctx.save();
              ctx.beginPath();
              roundedRectPath(ctx, dsHd.x - 34, tagY - 11, 68, 22, 6);
              ctx.fillStyle = '#FFE14D';
              ctx.strokeStyle = '#1B0904';
              ctx.lineWidth = 2.2;
              ctx.fill();
              ctx.stroke();
              ctx.fillStyle = '#3B1002';
              ctx.font = '900 13px "PingFang SC","Microsoft YaHei",sans-serif';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText('传说首领', dsHd.x, tagY + 0.5);
              ctx.restore();
            }

            drawOutlinedText(
              ctx,
              `${ds.label} Lv.${ds.level}`,
              dsHd.x,
              dsHd.y + shadowRy + 12 * s,
              isHover ? '#FFE85E' : '#FFF7D0',
              '900 15.5px "PingFang SC","Microsoft YaHei",sans-serif',
              4,
            );
          },
        });
      });

      // 友好路人训练师（仅访客/离线预览显示；联机在线模式下由真实在线训练师替代）
      const fellow = p.hideMode === 0 && !p.remoteFeed ? FELLOW_TRAINERS[p.map.id] : undefined;
      if (fellow) {
        drawables.push({
          y: fellow.y,
          draw: () => {
            const fHd = worldToHd(fellow.x, fellow.y);
            drawContactShadow(ctx, fHd.x, fHd.y, 20 * s, 7.5 * s, 0.32);
            const fSrc = resolveHeroWalkFrame(fellow.gender, 'f', 'idle');
            const fImg = getCachedImage(fSrc);
            if (fImg.status === 'loaded') {
              const breathe = 1 + 0.016 * Math.sin(st.time * 2.3 + 1.5);
              const h = 88 * s;
              const rect = computeHeroDrawRect(
                fSrc,
                fImg.img.naturalWidth,
                fImg.img.naturalHeight,
                h,
              );
              ctx.save();
              ctx.translate(fHd.x, fHd.y);
              ctx.scale(fellow.facing === 'left' ? -1 : 1, breathe);
              ctx.drawImage(fImg.img, rect.dx, rect.dy, rect.drawW, rect.drawH);
              ctx.restore();
            }
            drawOutlinedText(
              ctx,
              fellow.name,
              fHd.x,
              fHd.y - 98 * s,
              '#E8F7FF',
              '800 14.5px "PingFang SC","Microsoft YaHei",sans-serif',
              4,
            );
          },
        });
      }

      // 同图联机在线训练师与其跟随精灵
      if (p.hideMode === 0 && !isPrivateSoloMap(p.map.id)) {
        const nowBubbleMs = Date.now();
        for (const interp of remoteInterpRef.current.values()) {
          const rp = interp.player;
          if (rp.playerId === p.selfPlayerId || rp.mapId !== p.map.id) continue;

          // 远端训练师的跟随精灵（独立 Y 轴深度排序）
          if (interp.followerSpeciesId && !interp.followerImgFailed) {
            const fSpeciesId = interp.followerSpeciesId;
            const fShiny = interp.followerShiny;
            drawables.push({
              y: interp.followerY,
              draw: () => {
                const primaryEntry = getCachedImage(getSpriteAssetPath(fSpeciesId, fShiny));
                const fallbackEntry = fShiny
                  ? getCachedImage(getSpriteAssetPath(fSpeciesId, false))
                  : null;
                if (
                  primaryEntry.status === 'error' &&
                  (!fShiny || fallbackEntry?.status === 'error')
                ) {
                  interp.followerImgFailed = true;
                  return;
                }

                const rfHd = worldToHd(interp.followerX, interp.followerY);
                if (fShiny) {
                  ctx.save();
                  ctx.globalAlpha = 0.44;
                  drawRoyalRainbowHalo(ctx, rfHd.x, rfHd.y, 32 * s, 12 * s, st.time);
                  ctx.restore();
                }

                ctx.save();
                ctx.beginPath();
                ctx.ellipse(rfHd.x, rfHd.y, 26 * s, 9.8 * s, 0, 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(72, 198, 255, 0.14)';
                ctx.fill();
                ctx.strokeStyle = 'rgba(72, 198, 255, 0.56)';
                ctx.lineWidth = 2 * s;
                ctx.stroke();
                ctx.restore();
                drawContactShadow(ctx, rfHd.x, rfHd.y, 23 * s, 8.2 * s, 0.30);

                const { img, filter } = resolveSpriteImage(fSpeciesId, fShiny);
                if (img) {
                  const sz = 98 * s;
                  const runHop = interp.followerBob * s;
                  const baseFlip = interp.followerFacing === 'right' ? -1 : 1;
                  const breathe =
                    interp.followerSpeed <= 22 ? 1 + 0.022 * Math.sin(st.time * 3.1 + 1.1) : 1;
                  ctx.save();
                  ctx.translate(rfHd.x, rfHd.y - runHop);
                  ctx.scale(baseFlip, breathe);
                  if (filter) {
                    ctx.filter = filter;
                  }
                  ctx.drawImage(img, -sz / 2, -sz * 0.92, sz, sz);
                  ctx.restore();
                }
              },
            });
          }

          drawables.push({
            y: interp.renderY,
            draw: () => {
              const rHd = worldToHd(interp.renderX, interp.renderY);
              const rGenderKey: 'boy' | 'girl' = rp.avatar.gender === 'F' ? 'girl' : 'boy';
              const rCostume = rp.avatar.costumeId || 'starter_cap';
              const isDefault = !rCostume || rCostume === 'starter_cap';
              const isRemoteMoving = interp.visualMoving;
              const isHover = st.hover?.kind === 'remote_player' && st.hover.id === rp.playerId;

              ctx.save();
              ctx.beginPath();
              ctx.ellipse(
                rHd.x,
                rHd.y,
                (isHover ? 27 : 24) * s,
                (isHover ? 10.5 : 9) * s,
                0,
                0,
                Math.PI * 2,
              );
              if (isHover) {
                ctx.fillStyle = 'rgba(255, 224, 102, 0.24)';
                ctx.fill();
                ctx.strokeStyle = 'rgba(255, 212, 72, 0.94)';
                ctx.lineWidth = 3 * s;
              } else {
                ctx.strokeStyle = 'rgba(72, 198, 255, 0.55)';
                ctx.lineWidth = 2.2 * s;
              }
              ctx.stroke();
              ctx.restore();
              drawContactShadow(ctx, rHd.x, rHd.y, 21 * s, 7.8 * s, 0.34);

              if (isDefault) {
                const frameKey = isRemoteMoving ? WALK_SEQUENCE[interp.walkSeqIdx] : 'idle';
                const primarySrc = resolveHeroWalkFrame(rGenderKey, interp.dirY, frameKey);
                let drawnSrc = primarySrc;
                let hImg = getCachedImage(primarySrc);
                let stepMirrorX = shouldMirrorHeroWalkFrame(interp.dirY, frameKey) ? -1 : 1;
                if (hImg.status !== 'loaded') {
                  const fallbackSrc = resolveHeroWalkFrame(rGenderKey, 'f', 'idle');
                  const fb = getCachedImage(fallbackSrc);
                  if (fb.status === 'loaded') {
                    hImg = fb;
                    drawnSrc = fallbackSrc;
                    stepMirrorX = 1;
                  }
                }
                const drawH = 98 * s;
                const bob = (frameKey === 'step1' || frameKey === 'step2' ? -2 : 0) * s;
                const breatheY = isRemoteMoving ? 1 : 1 + 0.018 * Math.sin(st.time * 2.8);
                const breatheX = isRemoteMoving ? 1 : 1 - 0.009 * Math.sin(st.time * 2.8);
                const flipX = interp.facing === 'left' ? -1 : 1;
                if (hImg.status === 'loaded') {
                  const rect = computeHeroDrawRect(
                    drawnSrc,
                    hImg.img.naturalWidth,
                    hImg.img.naturalHeight,
                    drawH,
                  );
                  ctx.save();
                  ctx.translate(rHd.x, rHd.y + bob);
                  ctx.scale(flipX * stepMirrorX * breatheX, breatheY);
                  ctx.drawImage(hImg.img, rect.dx, rect.dy, rect.drawW, rect.drawH);
                  ctx.restore();
                }
              } else {
                const src = resolveHeroCostumeSprite(rGenderKey, rCostume);
                const cImg = getCachedImage(src);
                const drawH = 104 * s;
                const flipX =
                  rGenderKey === 'boy'
                    ? interp.facing === 'right'
                      ? -1
                      : 1
                    : interp.facing === 'left'
                      ? -1
                      : 1;
                const phase = interp.walkPhase * Math.PI * 2;
                const rot = isRemoteMoving ? Math.sin(phase) * 0.085 : 0;
                const hop = (isRemoteMoving ? Math.abs(Math.sin(phase)) * 4.5 : 0) * s;
                const sy = isRemoteMoving
                  ? 1 + Math.abs(Math.sin(phase)) * 0.036
                  : 1 + 0.018 * Math.sin(st.time * 2.8);
                const sx = isRemoteMoving
                  ? 1 - Math.abs(Math.sin(phase)) * 0.026
                  : 1 - 0.009 * Math.sin(st.time * 2.8);
                if (cImg.status === 'loaded') {
                  const rect = computeHeroDrawRect(
                    src,
                    cImg.img.naturalWidth,
                    cImg.img.naturalHeight,
                    drawH,
                  );
                  ctx.save();
                  ctx.translate(rHd.x, rHd.y - hop);
                  ctx.rotate(rot);
                  ctx.scale(flipX * sx, sy);
                  ctx.drawImage(cImg.img, rect.dx, rect.dy, rect.drawW, rect.drawH);
                  ctx.restore();
                }
              }

              const remoteNameY = rHd.y - (isDefault ? 108 : 106) * s;
              drawOutlinedText(
                ctx,
                rp.nickname,
                rHd.x,
                remoteNameY,
                isHover ? '#FFE875' : '#B8F2FF',
                '900 15px "PingFang SC","Microsoft YaHei",sans-serif',
                4,
              );

              const propBubble = p.remoteChatBubbles?.[rp.playerId];
              const feedBubble = remoteBubblesRef.current[rp.playerId];
              const validProp = propBubble && propBubble.expiresAt > nowBubbleMs ? propBubble : null;
              const validFeed = feedBubble && feedBubble.expiresAt > nowBubbleMs ? feedBubble : null;
              const activeBubble =
                validProp && validFeed
                  ? validProp.expiresAt >= validFeed.expiresAt
                    ? validProp
                    : validFeed
                  : validProp ?? validFeed;
              if (activeBubble) {
                drawSpeechBubble(ctx, rHd.x, remoteNameY - 26 * s, activeBubble.text);
              }
            },
          });
        }
      }

      // 公共城镇离线玩家留影（淡星光微光 + 低饱和月牙小字，悬停高亮，绝不发假气泡）
      if (p.hideMode === 0 && !p.hideOfflineMirrors && isTownMirrorAllowedMap(p.map.id)) {
        for (const actor of mirrorActorsRef.current.values()) {
          const m = actor.mirror;
          if (m.mapId !== p.map.id || actor.alpha <= 0.02) continue;
          const isHover =
            !actor.fadingOut &&
            st.hover?.kind === 'offline_mirror' &&
            st.hover.id === m.mirrorId;
          const spriteAlpha = (isHover ? 0.98 : 0.88) * actor.alpha;

          if (actor.followerSpeciesId && !actor.followerImgFailed) {
            const fSpeciesId = actor.followerSpeciesId;
            const fShiny = actor.followerShiny;
            drawables.push({
              y: actor.followerY,
              draw: () => {
                const primaryEntry = getCachedImage(getSpriteAssetPath(fSpeciesId, fShiny));
                const fallbackEntry = fShiny
                  ? getCachedImage(getSpriteAssetPath(fSpeciesId, false))
                  : null;
                if (
                  primaryEntry.status === 'error' &&
                  (!fShiny || fallbackEntry?.status === 'error')
                ) {
                  actor.followerImgFailed = true;
                  return;
                }

                const rfHd = worldToHd(actor.followerX, actor.followerY);
                ctx.save();
                ctx.globalAlpha = spriteAlpha;
                if (fShiny) {
                  ctx.save();
                  ctx.globalAlpha = 0.36 * actor.alpha;
                  drawRoyalRainbowHalo(ctx, rfHd.x, rfHd.y, 30 * s, 11 * s, st.time);
                  ctx.restore();
                }

                ctx.save();
                ctx.beginPath();
                ctx.ellipse(rfHd.x, rfHd.y, 24 * s, 9 * s, 0, 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(216, 228, 255, 0.12)';
                ctx.fill();
                ctx.strokeStyle = 'rgba(206, 220, 255, 0.42)';
                ctx.lineWidth = 1.6 * s;
                ctx.stroke();
                ctx.restore();
                drawContactShadow(ctx, rfHd.x, rfHd.y, 21 * s, 7.6 * s, 0.24 * actor.alpha);

                const { img, filter } = resolveSpriteImage(fSpeciesId, fShiny);
                if (img) {
                  const sz = 96 * s;
                  const runHop = actor.followerBob * s;
                  const baseFlip = actor.followerFacing === 'right' ? -1 : 1;
                  const breathe =
                    actor.followerSpeed <= 18 ? 1 + 0.02 * Math.sin(st.time * 2.9 + 0.8) : 1;
                  ctx.save();
                  ctx.translate(rfHd.x, rfHd.y - runHop);
                  ctx.scale(baseFlip, breathe);
                  if (filter) ctx.filter = filter;
                  ctx.drawImage(img, -sz / 2, -sz * 0.92, sz, sz);
                  ctx.restore();
                }
                ctx.restore();
              },
            });
          }

          drawables.push({
            y: actor.y,
            draw: () => {
              const rHd = worldToHd(actor.x, actor.y);
              const rGenderKey: 'boy' | 'girl' = m.avatar.gender === 'F' ? 'girl' : 'boy';
              const rCostume = m.avatar.costumeId || 'starter_cap';
              const isDefault = !rCostume || rCostume === 'starter_cap';
              const pulse = 0.5 + 0.5 * Math.sin(st.time * 2.4 + (m.seed % 17));

              ctx.save();
              ctx.globalAlpha = actor.alpha;

              // 极淡星光脚底微光圈（区分实时在线蓝圈）
              ctx.save();
              ctx.beginPath();
              ctx.ellipse(
                rHd.x,
                rHd.y,
                (isHover ? 27 : 23) * s,
                (isHover ? 10.2 : 8.5) * s,
                0,
                0,
                Math.PI * 2,
              );
              if (isHover) {
                ctx.fillStyle = 'rgba(255, 224, 102, 0.22)';
                ctx.fill();
                ctx.strokeStyle = 'rgba(255, 212, 72, 0.92)';
                ctx.lineWidth = 2.6 * s;
              } else {
                ctx.fillStyle = `rgba(218, 228, 255, ${(0.08 + pulse * 0.05).toFixed(3)})`;
                ctx.fill();
                ctx.strokeStyle = `rgba(214, 226, 255, ${(0.42 + pulse * 0.18).toFixed(3)})`;
                ctx.setLineDash([5 * s, 4 * s]);
                ctx.lineWidth = 1.8 * s;
              }
              ctx.stroke();

              // 极小四芒星点缀（淡雅星辉，绝不喧宾夺主）
              if (!isHover) {
                const orbitAngle = st.time * 0.9 + (m.seed % 31);
                const sx = rHd.x + Math.cos(orbitAngle) * 23 * s;
                const sy = rHd.y + Math.sin(orbitAngle) * 8.5 * s;
                const starR = (2.6 + pulse * 1.1) * s;
                ctx.setLineDash([]);
                ctx.fillStyle = `rgba(255, 248, 214, ${(0.55 + pulse * 0.35).toFixed(3)})`;
                ctx.beginPath();
                ctx.moveTo(sx, sy - starR);
                ctx.lineTo(sx + starR * 0.32, sy - starR * 0.32);
                ctx.lineTo(sx + starR, sy);
                ctx.lineTo(sx + starR * 0.32, sy + starR * 0.32);
                ctx.lineTo(sx, sy + starR);
                ctx.lineTo(sx - starR * 0.32, sy + starR * 0.32);
                ctx.lineTo(sx - starR, sy);
                ctx.lineTo(sx - starR * 0.32, sy - starR * 0.32);
                ctx.closePath();
                ctx.fill();
              }
              ctx.restore();

              drawContactShadow(ctx, rHd.x, rHd.y, 20 * s, 7.2 * s, 0.26 * actor.alpha);

              // 角色本体（复用既有 3 帧行走与装扮摆动）
              ctx.save();
              ctx.globalAlpha = spriteAlpha;
              if (isDefault) {
                const frameKey = actor.moving ? WALK_SEQUENCE[actor.walkSeqIdx] : 'idle';
                const primarySrc = resolveHeroWalkFrame(rGenderKey, actor.dirY, frameKey);
                let drawnSrc = primarySrc;
                let hImg = getCachedImage(primarySrc);
                let stepMirrorX = shouldMirrorHeroWalkFrame(actor.dirY, frameKey) ? -1 : 1;
                if (hImg.status !== 'loaded') {
                  const fallbackSrc = resolveHeroWalkFrame(rGenderKey, 'f', 'idle');
                  const fb = getCachedImage(fallbackSrc);
                  if (fb.status === 'loaded') {
                    hImg = fb;
                    drawnSrc = fallbackSrc;
                    stepMirrorX = 1;
                  }
                }
                const drawH = 96 * s;
                const bob = (frameKey === 'step1' || frameKey === 'step2' ? -2 : 0) * s;
                const breatheY = actor.moving ? 1 : 1 + 0.016 * Math.sin(st.time * 2.5 + 0.7);
                const breatheX = actor.moving ? 1 : 1 - 0.008 * Math.sin(st.time * 2.5 + 0.7);
                const flipX = actor.facing === 'left' ? -1 : 1;
                if (hImg.status === 'loaded') {
                  const rect = computeHeroDrawRect(
                    drawnSrc,
                    hImg.img.naturalWidth,
                    hImg.img.naturalHeight,
                    drawH,
                  );
                  ctx.save();
                  ctx.translate(rHd.x, rHd.y + bob);
                  ctx.scale(flipX * stepMirrorX * breatheX, breatheY);
                  ctx.drawImage(hImg.img, rect.dx, rect.dy, rect.drawW, rect.drawH);
                  ctx.restore();
                }
              } else {
                const src = resolveHeroCostumeSprite(rGenderKey, rCostume);
                const cImg = getCachedImage(src);
                const drawH = 102 * s;
                const flipX =
                  rGenderKey === 'boy'
                    ? actor.facing === 'right'
                      ? -1
                      : 1
                    : actor.facing === 'left'
                      ? -1
                      : 1;
                const phase = actor.walkPhase * Math.PI * 2;
                const rot = actor.moving ? Math.sin(phase) * 0.075 : 0;
                const hop = (actor.moving ? Math.abs(Math.sin(phase)) * 3.8 : 0) * s;
                const sy = actor.moving
                  ? 1 + Math.abs(Math.sin(phase)) * 0.032
                  : 1 + 0.016 * Math.sin(st.time * 2.5 + 0.7);
                const sx = actor.moving
                  ? 1 - Math.abs(Math.sin(phase)) * 0.022
                  : 1 - 0.008 * Math.sin(st.time * 2.5 + 0.7);
                if (cImg.status === 'loaded') {
                  const rect = computeHeroDrawRect(
                    src,
                    cImg.img.naturalWidth,
                    cImg.img.naturalHeight,
                    drawH,
                  );
                  ctx.save();
                  ctx.translate(rHd.x, rHd.y - hop);
                  ctx.rotate(rot);
                  ctx.scale(flipX * sx, sy);
                  ctx.drawImage(cImg.img, rect.dx, rect.dy, rect.drawW, rect.drawH);
                  ctx.restore();
                }
              }
              ctx.restore();

              // 低饱和克制头顶昵称 + 矢量小月牙标识（悬停高亮显示「留影 · 昵称」，落在镜像翻转变换之外）
              const mirrorNameY = rHd.y - (isDefault ? 106 : 104) * s;
              const labelText = isHover ? `留影 · ${m.nickname}` : m.nickname;
              const labelFont = isHover
                ? '800 14px "PingFang SC","Microsoft YaHei",sans-serif'
                : '700 12.5px "PingFang SC","Microsoft YaHei",sans-serif';
              ctx.save();
              ctx.globalAlpha = (isHover ? 1 : 0.82) * actor.alpha;
              ctx.font = labelFont;
              const textW = ctx.measureText(labelText).width;
              const moonR = (isHover ? 4.4 : 3.8) * s;
              const moonCx = rHd.x - textW / 2 - moonR * 1.9;
              const moonCy = mirrorNameY - 4.5 * s;

              // 矢量小月牙（无 emoji，清晰雅致）
              ctx.save();
              ctx.fillStyle = isHover ? '#FFE875' : '#D9E4FA';
              ctx.strokeStyle = 'rgba(15, 23, 42, 0.75)';
              ctx.lineWidth = 1.6 * s;
              ctx.beginPath();
              ctx.arc(moonCx, moonCy, moonR, 0.35 * Math.PI, 1.65 * Math.PI, false);
              ctx.arc(moonCx + moonR * 0.55, moonCy, moonR * 0.78, 1.55 * Math.PI, 0.45 * Math.PI, true);
              ctx.closePath();
              ctx.stroke();
              ctx.fill();
              ctx.restore();

              drawOutlinedText(
                ctx,
                labelText,
                rHd.x + moonR * 0.55,
                mirrorNameY,
                isHover ? '#FFE875' : '#D5E0F2',
                labelFont,
                isHover ? 3.6 : 3,
              );
              ctx.restore();

              ctx.restore();
            },
          });
        }
      }

      // NPC
      p.map.npcs.forEach((npc, idx) => {
        drawables.push({
          y: npc.y,
          draw: () => {
            const nHd = worldToHd(npc.x, npc.y);
            const isHover = st.hover?.kind === 'npc' && st.hover.id === npc.id;
            const distToHero = Math.hypot(st.px - npc.x, st.py - npc.y);
            const faceDir: 'left' | 'right' =
              distToHero <= 110
                ? st.px < npc.x
                  ? 'left'
                  : 'right'
                : npc.facing ?? 'left';

            if (isHover || distToHero <= INTERACT_RANGE) {
              ctx.save();
              ctx.beginPath();
              ctx.ellipse(nHd.x, nHd.y, 26 * s, 10 * s, 0, 0, Math.PI * 2);
              ctx.strokeStyle = isHover ? '#FFE85E' : 'rgba(59, 167, 240, 0.72)';
              ctx.lineWidth = (isHover ? 2.8 : 2) * s;
              ctx.stroke();
              ctx.restore();
            }

            drawContactShadow(ctx, nHd.x, nHd.y, 23 * s, 8.5 * s, 0.34);

            const npcSrc = getNpcAssetPath(npc.npcKey);
            const nImg = getCachedImage(npcSrc);
            const h = 96 * s;
            const breathe = 1 + 0.018 * Math.sin(st.time * 2.5 + idx * 1.9);
            const isTightV2Npc = isV2OverworldNpcSprite(npcSrc);
            const naturallyFacesRight = npc.npcKey === 'xiaowu';
            const npcFlipX = naturallyFacesRight
              ? faceDir === 'left'
                ? -1
                : 1
              : faceDir === 'right'
                ? -1
                : 1;
            if (nImg.status === 'loaded') {
              const rect = computeNpcDrawRect(
                npcSrc,
                nImg.img.naturalWidth,
                nImg.img.naturalHeight,
                h,
              );
              ctx.save();
              ctx.translate(nHd.x, nHd.y);
              ctx.scale(npcFlipX, breathe);
              if (isHover) ctx.filter = 'drop-shadow(0 0 8px #FFE85E)';
              ctx.drawImage(nImg.img, rect.dx, rect.dy, rect.drawW, rect.drawH);
              ctx.restore();
            }

            const isQuestTarget = p.activeQuest?.targetNpcId === npc.id;
            const gymDef = npc.gymId ? ALL_GYMS.find((g) => g.id === npc.gymId) : undefined;
            const badgeEarned = gymDef ? p.save.badges.includes(gymDef.badgeId) : false;

            const showNpcTitle = Boolean(npc.title && p.hideMode < 2);
            const npcLabelBaseY = nHd.y - h - (isTightV2Npc ? 11 : 2) * s;
            drawOutlinedText(
              ctx,
              npc.name,
              nHd.x,
              npcLabelBaseY,
              isHover ? '#FFE85E' : '#FFFDF5',
              '900 15px "PingFang SC","Microsoft YaHei",sans-serif',
              4,
            );
            if (showNpcTitle && npc.title) {
              drawOutlinedText(
                ctx,
                npc.title,
                nHd.x,
                npcLabelBaseY - 16 * s,
                '#FFE066',
                '800 13.5px "PingFang SC","Microsoft YaHei",sans-serif',
                3.6,
              );
            }

            if (isQuestTarget || (npc.action === 'gym' && !badgeEarned)) {
              const qBob = Math.sin(st.time * 4.2) * 3.5 * s;
              const qy = npcLabelBaseY - (showNpcTitle ? 36 : 21) * s + qBob;
              ctx.save();
              ctx.beginPath();
              ctx.arc(nHd.x, qy, 11.5 * s, 0, Math.PI * 2);
              ctx.fillStyle = '#FFE14D';
              ctx.strokeStyle = '#1B0904';
              ctx.lineWidth = 2.4 * s;
              ctx.fill();
              ctx.stroke();
              ctx.fillStyle = '#B91C1C';
              ctx.font = '900 18px "PingFang SC","Microsoft YaHei",sans-serif';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText('!', nHd.x, qy + 1);
              ctx.restore();
            } else if (npc.action === 'gym' && badgeEarned) {
              const qy = nHd.y - h - (showNpcTitle ? 36 : 21) * s;
              ctx.save();
              ctx.beginPath();
              ctx.arc(nHd.x, qy, 10.5 * s, 0, Math.PI * 2);
              ctx.fillStyle = '#3CC418';
              ctx.strokeStyle = '#1B0904';
              ctx.lineWidth = 2 * s;
              ctx.fill();
              ctx.stroke();
              ctx.beginPath();
              ctx.moveTo(nHd.x - 4.5 * s, qy);
              ctx.lineTo(nHd.x - 1 * s, qy + 3.5 * s);
              ctx.lineTo(nHd.x + 4.5 * s, qy - 3.5 * s);
              ctx.strokeStyle = '#FFFFFF';
              ctx.lineWidth = 2.4 * s;
              ctx.stroke();
              ctx.restore();
            }
          },
        });
      });

      // 野外精灵
      for (const w of st.wilds) {
        drawables.push({
          y: w.y,
          draw: () => {
            const wHd = worldToHd(w.x, w.y);
            const isHover = st.hover?.kind === 'wild' && st.hover.id === w.id;
            const spec = getSpecies(w.speciesId);
            const distToPlayer = Math.hypot(w.x - st.px, w.y - st.py);

            activeRenderer?.drawWildUnderlay?.(sceneCtx, w, distToPlayer);

            if (w.isShiny) {
              drawRainbowRing(ctx, wHd.x, wHd.y, 32 * s, 12 * s, st.time);
              const sx = wHd.x + Math.cos(st.time * 2.8 + w.phase) * 32 * s;
              const sy = wHd.y - 44 * s + Math.sin(st.time * 3.4 + w.phase) * 10 * s;
              drawStarSparkle(ctx, sx, sy, 7 * s, '#FFF59D');
            } else if (!activeRenderer?.drawWildUnderlay) {
              ctx.save();
              ctx.beginPath();
              ctx.ellipse(wHd.x, wHd.y, (isHover ? 31 : 27) * s, (isHover ? 12 : 10) * s, 0, 0, Math.PI * 2);
              ctx.strokeStyle = isHover ? '#FFE85E' : '#F03E3E';
              ctx.lineWidth = (isHover ? 3.2 : 2.4) * s;
              ctx.stroke();
              ctx.restore();
            }

            drawContactShadow(ctx, wHd.x, wHd.y, 25 * s, 9 * s, 0.34);

            const { img, filter } = resolveSpriteImage(w.speciesId, w.isShiny);
            const size = 88 * s;
            const hop = Math.abs(Math.sin(st.time * 3.2 + w.phase)) * 3 * s;
            if (img) {
              ctx.save();
              ctx.translate(wHd.x, wHd.y - hop);
              ctx.scale(w.facing === 'right' ? -1 : 1, 1 + 0.02 * Math.sin(st.time * 3.2 + w.phase));
              if (filter || isHover) {
                ctx.filter = `${filter ?? ''} ${isHover ? 'drop-shadow(0 0 8px #FFE85E)' : ''}`.trim();
              }
              ctx.drawImage(img, -size / 2, -size * 0.92, size, size);
              ctx.restore();
            }

            if (activeRenderer?.drawWildOverlay) {
              activeRenderer.drawWildOverlay(sceneCtx, w, distToPlayer);
            }

            if (w.id.startsWith('festival-guest-')) {
              const lantern = getCachedImage('./assets/sprites/festival-lanterns.webp');
              const x = wHd.x + 32 * s;
              const y = wHd.y - 76 * s - hop;
              drawStarSparkle(ctx, x, y, 14 * s, '#FFF7AE');
              if (lantern.status === 'loaded') {
                ctx.drawImage(lantern.img, 0, 0, lantern.img.naturalWidth / 3, lantern.img.naturalHeight,
                  x - 22 * s, y - 21 * s, 44 * s, 44 * s);
              }
            }
            if (w.speciesId === sceneCtx.captureGuideSpeciesId) {
              const by = wHd.y - size - 10 * s + Math.sin(st.time * 4.6) * 4 * s;
              ctx.save();
              ctx.beginPath();
              roundedRectPath(ctx, wHd.x - 28, by - 13, 56, 26, 8);
              const g = ctx.createLinearGradient(0, by - 13, 0, by + 13);
              g.addColorStop(0, '#9333EA');
              g.addColorStop(1, '#581C87');
              ctx.fillStyle = g;
              ctx.strokeStyle = '#FFE14D';
              ctx.lineWidth = 2.6;
              ctx.fill();
              ctx.stroke();
              ctx.beginPath();
              ctx.moveTo(wHd.x - 6, by + 13);
              ctx.lineTo(wHd.x, by + 20);
              ctx.lineTo(wHd.x + 6, by + 13);
              ctx.fillStyle = '#FFE14D';
              ctx.fill();
              ctx.fillStyle = '#FFF9D6';
              ctx.font = '900 14px "PingFang SC","Microsoft YaHei",sans-serif';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText('教学', wHd.x, by + 0.5);
              ctx.restore();
            }

            drawOutlinedText(
              ctx,
              `${w.isShiny ? '异色 ' : ''}${spec.name} Lv.${w.level}`,
              wHd.x,
              wHd.y + 14 * s,
              w.isShiny ? '#FFE85E' : '#FFE4DC',
              '900 14.5px "PingFang SC","Microsoft YaHei",sans-serif',
              4,
            );
          },
        });
      }

      // 跟随首宠
      const lead = p.save.party.find((sItem) => sItem.uid === p.save.followUid) ?? p.save.party[0];
      if (lead) {
        drawables.push({
          y: st.fy,
          draw: () => {
            const fHd = project(st.fx, st.fy);
            const dispId = getDisplaySpeciesId(lead);
            const isHover = st.hover?.kind === 'follower';
            const leadShiny = isSpriteShiny(lead);
            const hasRainbow =
              lead.crownGrade >= 5 || isMaxIvs(lead.ivs) || leadShiny;
            if (!courtyard && hasRainbow) {
              ctx.save();
              ctx.globalAlpha = 0.48;
              drawRoyalRainbowHalo(ctx, fHd.x, fHd.y, 35 * s, 13 * s, st.time);
              ctx.restore();
            }
            if (courtyard) drawManorShadow(
              ctx,
              fHd.x + (st.followerFacing === 'left' ? -manorMetrics.followerShadowOffsetX : manorMetrics.followerShadowOffsetX),
              fHd.y,
              manorMetrics.shadowScale,
            );
            else {
              drawClassicGreenFootRing(ctx, fHd.x, fHd.y, 28 * s, 10.5 * s);
              drawContactShadow(ctx, fHd.x, fHd.y, 25 * s, 8.8 * s, 0.30);
            }

            const { img, filter } = resolveSpriteImage(dispId, leadShiny);
            const sz = courtyard ? manorMetrics.petSize : 104 * s;
            const runHop = (followerSpeed > 22 ? Math.abs(Math.sin(st.time * 12)) * 7 : 0) * s;
            const petK = st.petAnimTimer > 0 ? 1 - st.petAnimTimer / 0.65 : 0;
            const petHop = (st.petAnimTimer > 0 ? Math.sin(petK * Math.PI) * 16 : 0) * s;
            const petSpinX = st.petAnimTimer > 0 ? Math.cos(petK * Math.PI * 2) : 1;
            const baseFlip = st.followerFacing === 'right' ? -1 : 1;
            // The full-height courtyard art faces right in the source sheet.
            const facing = courtyard ? -baseFlip : baseFlip;
            const breathe =
              followerSpeed <= 22 ? 1 + 0.022 * Math.sin(st.time * 3.1) : 1;

            if (img) {
              ctx.save();
              ctx.translate(fHd.x, fHd.y - runHop - petHop);
              ctx.scale(facing * petSpinX, breathe);
              if (filter || isHover) {
                ctx.filter = `${filter ?? ''} ${isHover ? 'drop-shadow(0 0 8px #FF85B3)' : ''}`.trim();
              }
              ctx.drawImage(img, -sz / 2, -sz * (courtyard ? .95 : .92), sz, sz);
              ctx.restore();
            }
          },
        });
      }

      // 主角
      if (!isSoakingActive) {
        drawables.push({
          y: st.py,
          draw: () => {
            const pHd = project(st.px, st.py);
            const genderKey: 'boy' | 'girl' = p.save.gender === 'F' ? 'girl' : 'boy';
            const isDefaultCostume = !costume || costume === 'starter_cap';
            const wadeClip = p.map.id === 'route15' && st.inHotSpring;
            const wadeDropY = (wadeClip ? 18 : 0) * s;

            if (courtyard) {
              drawManorShadow(ctx, pHd.x, pHd.y, manorMetrics.shadowScale);
            } else if (!wadeClip) {
              drawClassicGreenFootRing(ctx, pHd.x, pHd.y, 25 * s, 9.5 * s);
              drawContactShadow(ctx, pHd.x, pHd.y, 21 * s, 7.8 * s, 0.32);
            } else {
              for (let rIdx = 0; rIdx < 2; rIdx += 1) {
                const ph = (st.time * 0.55 + rIdx * 0.5) % 1;
                const rrx = (24 + ph * 26) * s;
                const rry = (8 + ph * 8) * s;
                ctx.save();
                ctx.globalAlpha = (1 - ph) * 0.85;
                ctx.beginPath();
                ctx.ellipse(pHd.x, pHd.y - 12 * s, rrx, rry, 0, 0, Math.PI * 2);
                ctx.strokeStyle = '#E0FFFF';
                ctx.lineWidth = 2.2 * s;
                ctx.stroke();
                ctx.restore();
              }
            }

            ctx.save();
            if (wadeClip) {
              ctx.beginPath();
              ctx.rect(pHd.x - 72 * s, pHd.y - 160 * s, 144 * s, 146 * s);
              ctx.clip();
            }

            if (isDefaultCostume && (!courtyard || st.moving)) {
              const frameKey = st.moving ? WALK_SEQUENCE[st.walkSeqIdx] : 'idle';
              const primarySrc = resolveHeroWalkFrame(genderKey, st.dirY, frameKey);
              let drawnSrc = primarySrc;
              let hImg = getCachedImage(primarySrc);
              let stepMirrorX = shouldMirrorHeroWalkFrame(st.dirY, frameKey) ? -1 : 1;
              if (hImg.status !== 'loaded') {
                const fallbackSrc = resolveHeroWalkFrame(genderKey, 'f', 'idle');
                const fb = getCachedImage(fallbackSrc);
                if (fb.status === 'loaded') {
                  hImg = fb;
                  drawnSrc = fallbackSrc;
                  stepMirrorX = 1;
                }
              }
              const drawH = courtyard ? manorMetrics.heroWalkHeight : 98 * s;
              const bob = (frameKey === 'step1' || frameKey === 'step2' ? -2 : 0) * s;
              const breatheY = st.moving ? 1 : 1 + 0.018 * Math.sin(st.time * 2.8);
              const breatheX = st.moving ? 1 : 1 - 0.009 * Math.sin(st.time * 2.8);
              const flipX = st.facing === 'left' ? -1 : 1;

              if (hImg.status === 'loaded') {
                const rect = computeHeroDrawRect(
                  drawnSrc,
                  hImg.img.naturalWidth,
                  hImg.img.naturalHeight,
                  drawH,
                );
                ctx.save();
                ctx.translate(pHd.x, pHd.y + bob + wadeDropY);
                ctx.scale(flipX * stepMirrorX * breatheX, breatheY);
                ctx.drawImage(hImg.img, rect.dx, rect.dy, rect.drawW, rect.drawH);
                ctx.restore();
              }
            } else {
              const src = resolveHeroCostumeSprite(genderKey, costume);
              const cImg = getCachedImage(src);
              const drawH = courtyard ? manorMetrics.heroIdleHeight : 104 * s;
              const flipX =
                genderKey === 'boy'
                  ? st.facing === 'right'
                    ? -1
                    : 1
                  : st.facing === 'left'
                    ? -1
                    : 1;
              const phase = st.walkPhase * Math.PI * 2;
              const rot = st.moving ? Math.sin(phase) * 0.085 : 0;
              const hop = (st.moving ? Math.abs(Math.sin(phase)) * 4.5 : 0) * s;
              const sy = st.moving
                ? 1 + Math.abs(Math.sin(phase)) * 0.036
                : 1 + 0.018 * Math.sin(st.time * 2.8);
              const sx = st.moving
                ? 1 - Math.abs(Math.sin(phase)) * 0.026
                : 1 - 0.009 * Math.sin(st.time * 2.8);

              if (cImg.status === 'loaded') {
                const rect = computeHeroDrawRect(
                  src,
                  cImg.img.naturalWidth,
                  cImg.img.naturalHeight,
                  drawH,
                );
                ctx.save();
                ctx.translate(pHd.x, pHd.y - hop + wadeDropY);
                ctx.rotate(rot);
                ctx.scale((courtyard && isDefaultCostume ? -flipX : flipX) * sx, sy);
                ctx.drawImage(cImg.img, rect.dx, rect.dy, rect.drawW, rect.drawH);
                ctx.restore();
              }
            }
            ctx.restore();

            if (wadeClip) {
              ctx.save();
              ctx.beginPath();
              ctx.ellipse(pHd.x, pHd.y - 12 * s, 30 * s, 9.5 * s, 0, 0, Math.PI * 2);
              ctx.fillStyle = 'rgba(46, 218, 224, 0.34)';
              ctx.strokeStyle = '#E6FFFF';
              ctx.lineWidth = 2.4 * s;
              ctx.fill();
              ctx.stroke();
              ctx.restore();

              const duckBob = Math.sin(st.time * 3.8) * 2.6 * s;
              const duckImg = getCachedImage(YELLOW_DUCK_SRC);
              const wadeHeadShift = isDefaultCostume ? 10 * s : 0;
              if (duckImg.status === 'loaded') {
                ctx.drawImage(
                  duckImg.img,
                  pHd.x - 18 * s,
                  pHd.y - 102 * s - wadeHeadShift + wadeDropY + duckBob,
                  36 * s,
                  36 * s,
                );
              } else {
                drawRubberDuck(ctx, pHd.x - 2 * s, pHd.y - 84 * s - wadeHeadShift + wadeDropY, duckBob);
              }
              drawSpeechBubble(
                ctx,
                pHd.x,
                pHd.y - 108 * s - wadeHeadShift + wadeDropY,
                '「爽死了，我想整天待这里！」',
              );
            }

            const headNameY = pHd.y - (courtyard ? manorMetrics.headNameOffset : (isDefaultCostume ? 108 : 106) * s) + wadeDropY;
            if (!courtyard) drawOutlinedText(
              ctx,
              p.save.playerName,
              pHd.x,
              headNameY,
              '#FFF9C2',
              '900 15.5px "PingFang SC","Microsoft YaHei",sans-serif',
              4.2,
            );
            if (!wadeClip && p.playerChatBubble) {
              drawSpeechBubble(ctx, pHd.x, headNameY - 26 * s, p.playerChatBubble);
            }
          },
        });
      }

      drawables.sort((a, b) => a.y - b.y);
      for (const item of drawables) item.draw();

      // 前景粒子（脚步尘土/草叶/雪花/蒸汽/摸头粉红爱心/氛围微粒）
      for (let i = 0; i < MAX_PARTICLES; i += 1) {
        const pt = st.particles[i];
        if (!pt.active || pt.kind === 'ripple') continue;
        if (perf.reduceParticles && pt.kind === 'ambient' && (i & 1) === 1) continue;
        const ptHd = upright && pt.kind === 'steam'
          ? { x: 152 + pt.x - MANOR_STOVE_STEAM_POS.x, y: 1130 + pt.y - MANOR_STOVE_STEAM_POS.y }
          : project(pt.x, pt.y);
        const a = Math.min(1, pt.life / pt.maxLife);
        if (pt.kind === 'heart') {
          drawHeart(ctx, ptHd.x, ptHd.y, pt.size * s, a);
        } else if (pt.kind === 'leaf') {
          ctx.save();
          ctx.globalAlpha = a;
          ctx.translate(ptHd.x, ptHd.y);
          ctx.rotate(pt.rot);
          ctx.beginPath();
          ctx.ellipse(0, 0, pt.size * s, pt.size * 0.48 * s, 0, 0, Math.PI * 2);
          ctx.fillStyle = pt.color;
          ctx.fill();
          ctx.restore();
        } else if (pt.kind === 'steam') {
          ctx.save();
          ctx.globalAlpha = a * 0.45;
          ctx.beginPath();
          ctx.arc(ptHd.x, ptHd.y, pt.size * s * (1.2 - a * 0.3), 0, Math.PI * 2);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
          ctx.restore();
        } else if (pt.kind === 'dust') {
          ctx.save();
          ctx.globalAlpha = a * 0.72;
          ctx.beginPath();
          ctx.arc(ptHd.x, ptHd.y, pt.size * s * (1.25 - a * 0.4), 0, Math.PI * 2);
          ctx.fillStyle = pt.color;
          ctx.fill();
          ctx.restore();
        } else {
          ctx.save();
          ctx.globalAlpha = pt.kind === 'ambient' ? 0.52 * Math.sin(a * Math.PI) : a;
          ctx.beginPath();
          ctx.arc(ptHd.x, ptHd.y, pt.size * s, 0, Math.PI * 2);
          ctx.fillStyle = pt.color;
          ctx.fill();
          ctx.restore();
        }
      }

      if (activeRenderer) {
        activeRenderer.drawForegroundAtmosphere(sceneCtx);
      }

      if (st.mapFadeTimer > 0) {
        const k = Math.min(1, st.mapFadeTimer / 0.18);
        ctx.save();
        ctx.fillStyle = `rgba(18, 7, 3, ${(k * k * 0.56).toFixed(3)})`;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }

      scheduleNext();
    };

    const onVisibility = () => {
      if (document.hidden) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        resetTouchJoystick();
      } else if (!disposed && !rafId) {
        lastTs = performance.now();
        lastDrawTs = 0;
        disabledFrameDrawn = false;
        rafId = window.requestAnimationFrame(loop);
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    if (!document.hidden) {
      rafId = window.requestAnimationFrame(loop);
    }
    return () => {
      disposed = true;
      unsubPerf();
      document.removeEventListener('visibilitychange', onVisibility);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  // Ambient motion instrumentation for automated visual-acceptance checks
  useEffect(() => {
    const win = window as unknown as {
      __SNJLW_AMBIENT__?: {
        getCounts: () => Record<string, number | string>;
        [key: string]: unknown;
      };
    };
    const prev = win.__SNJLW_AMBIENT__ ?? {};
    win.__SNJLW_AMBIENT__ = {
      ...prev,
      getCounts: () => ({
        home: homeRendererRef.current?.getAmbientMotionCount() ?? 3,
        route11: route11RendererRef.current?.getAmbientMotionCount() ?? 3,
        currentMap: propsRef.current.map.id,
        active:
          propsRef.current.map.id === 'home'
            ? (homeRendererRef.current?.getAmbientMotionCount() ?? 3)
            : propsRef.current.map.id === 'route11'
              ? (route11RendererRef.current?.getAmbientMotionCount() ?? 3)
              : 3,
      }),
    };
  }, [props.map.id]);

  // 坐标换算（将 1280x720 缩放舞台坐标准确映射回 960x560 canonical 世界坐标）
  const toStageCoords = (e: React.MouseEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / (rect.width || HD_WIDTH);
    const y = (e.clientY - rect.top) / (rect.height || HD_HEIGHT);
    return propsRef.current.portraitManor
      ? courtyardWorld(x * PORTRAIT_WIDTH, y * PORTRAIT_HEIGHT)
      : hdToWorld(x * HD_WIDTH, y * HD_HEIGHT);
  };

  const hitTest = (x: number, y: number): HoverTarget => {
    const st = stateRef.current;
    const p = propsRef.current;

    // 1. 神兽山等定点展示精灵
    for (const ds of p.map.displaySprites ?? []) {
      const r = 48 * (ds.scale ?? 1);
      if (Math.hypot(x - ds.x, y - (ds.y - r * 0.8)) <= r) {
        return { kind: 'display', id: ds.id };
      }
    }
    // 2. NPC
    for (const npc of p.map.npcs) {
      if (Math.abs(x - npc.x) <= 30 && y >= npc.y - 92 && y <= npc.y + 18) {
        return { kind: 'npc', id: npc.id };
      }
    }
    // 3. 野外明雷
    for (const w of st.wilds) {
      if (Math.hypot(x - w.x, y - (w.y - 36)) <= 42) {
        return { kind: 'wild', id: w.id };
      }
    }
    const isFtueHit = (p.tutorialStep ?? 6) < 6;
    const portal = p.map.portals.find((pt) => {
      if (isGroundPortalHidden(p.map.id, pt.id, p.tutorialStep)) return false;
      return Math.hypot(x - pt.x, (y - pt.y) * 1.45) <= pt.radius + 10;
    });
    // Only the inner ring takes precedence over petting. Keep the larger
    // walking target and facility hit order unchanged, even while it pulses.
    const insideRing = portal &&
      Math.hypot(x - portal.x, (y - portal.y) / PORTAL_ASPECT) <= portal.radius * PORTAL_INNER_RING;
    const lead = p.save.party.find((s) => s.uid === p.save.followUid) ?? p.save.party[0];
    const manorHitMetrics = getManorActorMetrics(Boolean(p.portraitManor && !p.disabled));
    const petHit = p.map.id === 'manor'
      ? Math.hypot((x - st.fx) / manorHitMetrics.petHitRx, (y - st.fy + manorHitMetrics.petHitOffsetY) / manorHitMetrics.petHitRy) <= 1
      : Math.hypot(x - st.fx, y - (st.fy - 34)) <= 38;
    if (!insideRing && lead && petHit) {
      return { kind: 'follower' };
    }
    // 5. 小屋家具快捷点（新手期隐藏，避免干扰主线；解锁后保持原像素热区一触即开）
    if (p.map.id === 'home' && !isFtueHit && (p.onHomeShortcut || p.onOpenHomeFeature)) {
      for (const sc of HOME_SHORTCUTS) {
        if (Math.abs(x - sc.x) <= 44 && Math.abs(y - sc.y) <= 18) {
          return { kind: 'shortcut', id: sc.id };
        }
      }
    }
    // 6. 彩蛋与治疗仪
    for (const egg of p.map.easterEggs ?? []) {
      const collected = p.save.foundEasterEggs.includes(egg.id);
      if (collected && egg.id !== 'egg_sb_heal_machine') continue;
      if (inRect(x, y, egg, 6)) {
        return { kind: 'egg', id: egg.id };
      }
    }
    // 8. 15 号公路池畔温泉小猴
    if (p.map.id === 'route15') {
      if (
        Math.abs(x - HOT_SPRING_MONKEY_POS.x) <= 28 &&
        y >= HOT_SPRING_MONKEY_POS.y - 60 &&
        y <= HOT_SPRING_MONKEY_POS.y + 12
      ) {
        return { kind: 'monkey' };
      }
    }
    // 9. 传送阵
    if (portal) return { kind: 'portal', id: portal.id };
    // 9.5 同图真实在线训练师（仅在显示其他训练师且非个人私密地图时可点，排在 NPC/传送阵之后避免挡路，排在空地行走之前）
    if (p.hideMode === 0 && !isPrivateSoloMap(p.map.id)) {
      let pickedId: string | null = null;
      let pickedY = -Infinity;
      for (const interp of remoteInterpRef.current.values()) {
        const rp = interp.player;
        if (rp.playerId === p.selfPlayerId || rp.mapId !== p.map.id) continue;
        if (
          Math.abs(x - interp.renderX) <= 26 &&
          y >= interp.renderY - 68 &&
          y <= interp.renderY + 12 &&
          interp.renderY >= pickedY
        ) {
          pickedY = interp.renderY;
          pickedId = rp.playerId;
        }
      }
      if (pickedId) {
        return { kind: 'remote_player', id: pickedId };
      }
    }
    // 9.6 公共城镇离线玩家留影（排在 NPC/传送阵/实时在线真人之后，空地行走之前）
    if (p.hideMode === 0 && !p.hideOfflineMirrors && isTownMirrorAllowedMap(p.map.id)) {
      let pickedMirrorId: string | null = null;
      let pickedMirrorY = -Infinity;
      for (const actor of mirrorActorsRef.current.values()) {
        if (actor.fadingOut || actor.mirror.mapId !== p.map.id) continue;
        if (
          Math.abs(x - actor.x) <= 26 &&
          y >= actor.y - 72 &&
          y <= actor.y + 12 &&
          actor.y >= pickedMirrorY
        ) {
          pickedMirrorY = actor.y;
          pickedMirrorId = actor.mirror.mirrorId;
        }
      }
      if (pickedMirrorId) {
        return { kind: 'offline_mirror', id: pickedMirrorId };
      }
    }
    // 10. 15 号公路温泉水池（传入 onOpenHotSpringModal 时弹出温泉面板）
    if (
      p.map.id === 'route15' &&
      p.map.hotSpringRect &&
      p.onOpenHotSpringModal &&
      inRect(x, y, p.map.hotSpringRect)
    ) {
      return { kind: 'hotspring' };
    }
    return null;
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (propsRef.current.disabled) {
      stateRef.current.hover = null;
      e.currentTarget.style.cursor = 'default';
      return;
    }
    const { x, y } = toStageCoords(e);
    const hit = hitTest(x, y);
    stateRef.current.hover = hit;
    e.currentTarget.style.cursor = hit ? 'pointer' : 'default';
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType !== 'touch' || propsRef.current.disabled) return;
    if (touchJoyRef.current.pointerId !== null) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const hx = ((e.clientX - rect.left) / (rect.width || HD_WIDTH)) * HD_WIDTH;
    const hy = ((e.clientY - rect.top) / (rect.height || HD_HEIGHT)) * HD_HEIGHT;
    const j = touchJoyRef.current;
    j.pointerId = e.pointerId;
    j.startClientX = e.clientX;
    j.startClientY = e.clientY;
    j.originHx = propsRef.current.portraitManor ? e.clientX - rect.left : Math.max(64, Math.min(HD_WIDTH - 64, hx));
    j.originHy = propsRef.current.portraitManor ? e.clientY - rect.top : Math.max(64, Math.min(HD_HEIGHT - 64, hy));
    j.vx = 0;
    j.vy = 0;
    j.dragging = false;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore pointer capture failure on older WebViews
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const j = touchJoyRef.current;
    if (e.pointerType !== 'touch' || j.pointerId !== e.pointerId) return;
    if (propsRef.current.disabled) {
      resetTouchJoystick();
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const scaleX = propsRef.current.portraitManor ? 1 : HD_WIDTH / (rect.width || HD_WIDTH);
    const dxScreen = e.clientX - j.startClientX;
    const dyScreen = e.clientY - j.startClientY;
    const distScreen = Math.hypot(dxScreen, dyScreen);
    if (!j.dragging) {
      if (distScreen < 12) return;
      j.dragging = true;
      if (joyBaseRef.current) {
        joyBaseRef.current.style.transform = `translate3d(${j.originHx}px, ${j.originHy}px, 0px)`;
        joyBaseRef.current.classList.add('is-active');
      }
    }
    const maxRadiusHd = 38;
    const dxHd = dxScreen * scaleX;
    const dyHd = dyScreen * scaleX;
    const distHd = Math.hypot(dxHd, dyHd) || 1;
    const clamped = Math.min(maxRadiusHd, distHd);
    const nx = dxHd / distHd;
    const ny = dyHd / distHd;
    const mag = Math.min(1, clamped / 24);
    j.vx = nx * mag;
    j.vy = ny * mag;
    if (joyKnobRef.current) {
      joyKnobRef.current.style.transform = `translate3d(${(nx * clamped).toFixed(1)}px, ${(ny * clamped).toFixed(1)}px, 0px)`;
    }
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const j = touchJoyRef.current;
    if (j.pointerId !== e.pointerId) return;
    const wasDragging = j.dragging;
    resetTouchJoystick();
    if (wasDragging) {
      j.suppressNextClickUntil = performance.now() + 260;
    }
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (performance.now() < touchJoyRef.current.suppressNextClickUntil) return;
    const p = propsRef.current;
    if (p.disabled) return;
    const st = stateRef.current;
    const { x, y } = toStageCoords(e);
    const hit = hitTest(x, y);

    if (!hit) {
      commandMoveTo(x, y, true);
      return;
    }

    if (hit.kind === 'follower') {
      const lead = p.save.party.find((s) => s.uid === p.save.followUid) ?? p.save.party[0];
      if (!lead) return;
      st.petAnimTimer = 0.65;
      audio.playSfx('heartPop');
      const heartCount = 4 + Math.floor(Math.random() * 2);
      const heartOffsetY = p.map.id === 'manor'
        ? getManorActorMetrics(Boolean(p.portraitManor && !p.disabled)).heartOffsetY
        : 54;
      for (let i = 0; i < heartCount; i += 1) {
        spawnParticle({
          kind: 'heart',
          x: st.fx + (i - (heartCount - 1) / 2) * 12 + (Math.random() - 0.5) * 6,
          y: st.fy - heartOffsetY - Math.random() * 10,
          vx: (Math.random() - 0.5) * 34,
          vy: -42 - Math.random() * 24,
          life: 0.95 + Math.random() * 0.25,
          maxLife: 1.2,
          size: 13 + Math.random() * 5,
          color: '#FF5588',
          rot: 0,
        });
      }
      const speciesName = lead.nickname || getSpecies(lead.speciesId).name;
      p.onPetFollower?.(speciesName);
      return;
    }

    if (hit.kind === 'display') {
      const ds = (p.map.displaySprites ?? []).find((d) => d.id === hit.id);
      if (!ds) return;
      audio.playSfx('click');
      if (p.onClickDisplaySprite) p.onClickDisplaySprite(ds);
      else p.onEngageWild({ speciesId: ds.speciesId, level: ds.level, isShiny: Boolean(ds.isShiny) });
      return;
    }

    if (hit.kind === 'shortcut') {
      const sc = HOME_SHORTCUTS.find((item) => item.id === hit.id);
      if (!sc) return;
      audio.playSfx('furnitureBounce');
      if (p.onOpenHomeFeature) p.onOpenHomeFeature(sc.id);
      else p.onHomeShortcut?.(sc.kind);
      return;
    }

    if (hit.kind === 'hotspring') {
      audio.playSfx('splashDuck');
      p.onOpenHotSpringModal?.();
      return;
    }

    if (hit.kind === 'monkey') {
      audio.playSfx('heartPop');
      st.monkeyTossTimer = 0.55;
      p.onToast?.('温泉小猴吱吱笑啦！留意它丢到池边的小礼物哦～');
      return;
    }

    if (hit.kind === 'egg') {
      const egg = (p.map.easterEggs ?? []).find((eg) => eg.id === hit.id);
      if (!egg) return;
      audio.playSfx(egg.id === 'egg_sb_heal_machine' ? 'healMachine' : 'coin');
      p.onEasterEgg(egg);
      return;
    }

    if (hit.kind === 'npc') {
      const npc = p.map.npcs.find((n) => n.id === hit.id);
      if (!npc) return;
      if (Math.hypot(npc.x - st.px, npc.y - st.py) <= WALK_TRIGGER_RANGE) {
        audio.playSfx('click');
        p.onTalkNpc(npc);
      } else {
        setWalkDestination(npc.x, npc.y + 34, { kind: 'npc', npc }, true, 0.45);
      }
      return;
    }

    if (hit.kind === 'wild') {
      const w = st.wilds.find((item) => item.id === hit.id);
      if (!w) return;
      if (Math.hypot(w.x - st.px, w.y - st.py) <= WALK_TRIGGER_RANGE) {
        audio.playSfx('click');
        engageWildEntity(w);
      } else {
        setWalkDestination(w.x, w.y, { kind: 'wild', wildId: w.id }, true, 0.45);
      }
      return;
    }

    if (hit.kind === 'remote_player') {
      const interp = remoteInterpRef.current.get(hit.id);
      if (!interp) return;
      audio.playSfx('click');
      p.onClickRemotePlayer?.(interp.player);
      return;
    }

    if (hit.kind === 'offline_mirror') {
      const actor = mirrorActorsRef.current.get(hit.id);
      if (!actor || actor.fadingOut) return;
      audio.playSfx('click');
      p.onClickRemotePlayer?.(mirrorActorToRemotePlayer(actor));
      return;
    }

    if (hit.kind === 'portal') {
      const portal = p.map.portals.find((pt) => pt.id === hit.id);
      if (!portal) return;
      if (portal.lockedHint || Math.hypot(portal.x - st.px, portal.y - st.py) <= Math.max(48, portal.radius + 14)) {
        audio.playSfx('warp');
        p.onPortal(portal);
      } else {
        setWalkDestination(portal.x, portal.y, { kind: 'portal', portal }, true, 0.45);
      }
    }
  };

  const handleCatchGift = (gift: ActiveMonkeyGift) => {
    if (props.disabled) return;
    audio.playSfx('coin');
    setMonkeyGift(null);
    const labelMap: Record<MonkeyGiftKind, string> = {
      peach: '水蜜桃 +1!',
      pearl: '珍珠礼物!',
      egg_red: '温泉红蛋!',
      egg_white: '温泉白蛋!',
    };
    const burstId = gift.id;
    setGiftBurst({ id: burstId, x: gift.x, y: gift.y, label: labelMap[gift.kind] });
    for (let i = 0; i < 8; i += 1) {
      const ang = (i * Math.PI * 2) / 8;
      spawnParticle({
        kind: i % 2 === 0 ? 'heart' : 'ambient',
        x: gift.x,
        y: gift.y,
        vx: Math.cos(ang) * (42 + Math.random() * 26),
        vy: Math.sin(ang) * (32 + Math.random() * 22) - 24,
        life: 0.72,
        maxLife: 0.72,
        size: i % 2 === 0 ? 11 : 5,
        color: i % 3 === 0 ? '#FFE85E' : '#67F2FF',
        rot: 0,
      });
    }
    window.setTimeout(() => {
      setGiftBurst((cur) => (cur && cur.id === burstId ? null : cur));
    }, 850);
    if (props.onCatchMonkeyGift) {
      props.onCatchMonkeyGift();
    } else {
      props.onToast?.(`接住了温泉小猴丢来的「${labelMap[gift.kind]}」！`);
    }
  };

  const triggerPortalDirect = (portalId: string) => {
    if (props.disabled) return;
    const portal = props.map.portals.find((pt) => pt.id === portalId);
    if (!portal) return;
    audio.playSfx('warp');
    props.onPortal(portal);
  };

  const genderKey: 'boy' | 'girl' = props.save.gender === 'F' ? 'girl' : 'boy';
  const equippedCostume = props.save.equippedCostumeId || 'starter_cap';
  const soakHeroSrc = assetUrl(
    !equippedCostume || equippedCostume === 'starter_cap'
      ? resolveHeroWalkFrame(genderKey, 'f', 'idle')
      : resolveHeroCostumeSprite(genderKey, equippedCostume),
  );
  const soakInfo = props.hotSpringSoak;
  const showSoakOverlay = props.map.id === 'route15' && Boolean(soakInfo?.active);
  const soakTotal = Math.max(1, soakInfo?.totalSec ?? 600);
  const soakElapsed = Math.max(0, Math.min(soakTotal, soakInfo?.elapsedSec ?? 0));
  const soakRemaining = Math.max(0, soakTotal - soakElapsed);
  const soakRatio = soakElapsed / soakTotal;
  const ringR = 16;
  const ringCirc = 2 * Math.PI * ringR;
  const ringDashOffset = ringCirc * (1 - soakRatio);

  const upright = Boolean(props.portraitManor && !props.disabled);
  const overlayPointer: React.CSSProperties['pointerEvents'] = props.disabled ? 'none' : 'auto';

  const soakPosHd = worldToHd(HOT_SPRING_SOAK_POS.x, HOT_SPRING_SOAK_POS.y);
  const monkeyGiftHd = monkeyGift ? worldToHd(monkeyGift.x, monkeyGift.y) : null;
  const giftBurstHd = giftBurst ? worldToHd(giftBurst.x, giftBurst.y) : null;

  return (
    <div
      data-scene={upright ? 'manor' : undefined}
      style={{
        position: 'absolute',
        inset: 0,
        width: upright ? '100%' : HD_WIDTH,
        height: upright ? '100%' : HD_HEIGHT,
        zIndex: 'var(--z-stage, 1)',
        overflow: props.map.id === 'manor' ? 'visible' : 'hidden',
      }}
    >
      {upright && <div className="courtyard-land" aria-hidden>
        <div className="courtyard-hills" />
        <div className="courtyard-garden" />
      </div>}
      <canvas
        ref={canvasRef}
        width={upright ? PORTRAIT_WIDTH : Math.round(HD_WIDTH * renderDpr)}
        height={upright ? PORTRAIT_HEIGHT : Math.round(HD_HEIGHT * renderDpr)}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => {
          stateRef.current.hover = null;
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onClick={handleClick}
        aria-label={`${props.map.name} 探索场景`}
        style={{
          position: 'absolute',
          inset: 0,
          width: upright ? '100%' : HD_WIDTH,
          height: upright ? '100%' : HD_HEIGHT,
          display: 'block',
          touchAction: 'none',
        }}
      />
      {!props.disabled && props.map.portals.map(portal => {
        if (!portal.lockedHint) return null;
        const pos=worldToHd(portal.x,portal.y);
        return <button type="button" className="island-door" key={portal.id}
          style={{left:pos.x,top:pos.y}} onClick={()=>props.onPortal(portal)}>
          <LockKeyhole size={23} strokeWidth={2.6}/>
          <span>{portal.label} · {portal.lockedHint}</span>
        </button>;
      })}


      {/* 手机触屏动态浮动摇杆（按住拖动自动出现，零 React 重渲染，桌面端完全隐藏） */}
      <div className="mob-gh-joy-layer" aria-hidden="true">
        <div ref={joyBaseRef} className="mob-gh-joy-base">
          <div className="mob-gh-joy-ring" />
          <div ref={joyKnobRef} className="mob-gh-joy-knob" />
        </div>
      </div>

      {/* 场景交互 DOM 叠层（无毛玻璃滤镜、精准属性过渡、>= 13px 清晰字体） */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
        }}
      >
        {/* 1. 15 号公路：正式泡温泉半身浸水（.sn-hotspring-waterline）+ 小黄鸭 + 气泡 + 进度环 */}
        {showSoakOverlay && (
          <>
            <div
              style={{
                position: 'absolute',
                left: soakPosHd.x,
                top: soakPosHd.y,
                transform: 'translate(-50%, -86%)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                pointerEvents: 'none',
              }}
            >
              {/* 经典白色卡通台词气泡 */}
              <div
                style={{
                  position: 'relative',
                  marginBottom: 8,
                  padding: '5px 13px',
                  borderRadius: 12,
                  background: '#FFFFFF',
                  border: '2.5px solid #1B0904',
                  boxShadow: '0 3px 0 rgba(27, 9, 4, 0.45)',
                  fontSize: 13,
                  fontWeight: 900,
                  color: '#2B1203',
                  whiteSpace: 'nowrap',
                }}
              >
                「爽死了，我想整天待这里！」
                <span
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    left: '50%',
                    bottom: -8,
                    width: 12,
                    height: 12,
                    background: '#FFFFFF',
                    borderRight: '2.5px solid #1B0904',
                    borderBottom: '2.5px solid #1B0904',
                    transform: 'translateX(-50%) rotate(45deg)',
                  }}
                />
              </div>

              {/* 头顶轻轻晃动的真透明小黄鸭 */}
              <img
                src={assetUrl(YELLOW_DUCK_SRC)}
                alt="温泉小黄鸭"
                width={38}
                height={38}
                draggable={false}
                style={{
                  width: 38,
                  height: 38,
                  objectFit: 'contain',
                  marginBottom: !equippedCostume || equippedCostume === 'starter_cap' ? -38 : -44,
                  zIndex: 3,
                  animation: 'gentleFloat 1.75s ease-in-out infinite',
                  filter: 'drop-shadow(0 2px 2px rgba(0, 0, 0, 0.35))',
                }}
              />

              {/* .sn-hotspring-waterline 腰部裁剪遮罩 + 同心青白涟漪环 */}
              <div
                className="sn-hotspring-waterline"
                style={{
                  width: 108,
                  height: 98,
                }}
              >
                <img
                  src={soakHeroSrc}
                  alt={props.save.playerName}
                  width={98}
                  height={98}
                  draggable={false}
                  style={{
                    width: 98,
                    height: 98,
                    objectFit: 'contain',
                    display: 'block',
                  }}
                />
                {/* 腰际碧水泡沫光弧 */}
                <span
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    left: '50%',
                    bottom: '13%',
                    width: 72,
                    height: 16,
                    transform: 'translateX(-50%)',
                    borderRadius: '50%',
                    background:
                      'radial-gradient(ellipse at center, rgba(56, 224, 224, 0.45) 0%, rgba(224, 255, 255, 0.62) 66%, transparent 100%)',
                    borderBottom: '2.5px solid #ECFEFF',
                    pointerEvents: 'none',
                  }}
                />
              </div>

              <span
                className="stroke-text"
                style={{
                  marginTop: -6,
                  fontSize: 13,
                  fontWeight: 900,
                  color: '#FFF9C2',
                  whiteSpace: 'nowrap',
                }}
              >
                {props.save.playerName}
              </span>
            </div>

            {/* 泡汤 SVG 圆形进度环 + MM:SS 倒计时胶囊 + 提前离开 */}
            <div
              style={{
                position: 'absolute',
                left: soakPosHd.x,
                top: soakPosHd.y + 22 * ENTITY_SCALE,
                transform: 'translateX(-50%)',
                display: 'flex',
                alignItems: 'center',
                gap: 9,
                padding: '5px 12px 5px 8px',
                borderRadius: 999,
                background: 'linear-gradient(180deg, #124852 0%, #09272E 100%)',
                border: '2.5px solid #1B0904',
                boxShadow: 'inset 0 1.5px 0 #7CF7EB, 0 0 0 1.5px #38BDF8, 0 3px 0 #1B0904',
                pointerEvents: overlayPointer,
              }}
            >
              <svg width={38} height={38} viewBox="0 0 40 40" aria-hidden="true" style={{ flexShrink: 0 }}>
                <circle cx="20" cy="20" r={ringR} fill="#061D22" stroke="#1E5D68" strokeWidth="4" />
                <circle
                  cx="20"
                  cy="20"
                  r={ringR}
                  fill="none"
                  stroke="#5CE89A"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeDasharray={ringCirc}
                  strokeDashoffset={ringDashOffset}
                  transform="rotate(-90 20 20)"
                />
                <text
                  x="20"
                  y="23"
                  textAnchor="middle"
                  fontSize="9.5"
                  fontWeight="900"
                  fill="#FFF9CC"
                >
                  {Math.round(soakRatio * 100)}%
                </text>
              </svg>
              <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.15 }}>
                <span style={{ fontSize: 13, fontWeight: 900, color: '#99F6E4', whiteSpace: 'nowrap' }}>
                  泡汤中
                </span>
                <span
                  className="tabular"
                  style={{ fontSize: 15, fontWeight: 900, color: '#FFFDE0', whiteSpace: 'nowrap' }}
                >
                  {formatCountdownMmSs(soakRemaining)}
                </span>
              </div>
              {props.onCancelHotSpringSoak && (
                <button
                  type="button"
                  onClick={() => {
                    audio.playSfx('click');
                    setConfirmLeaveSoak(true);
                  }}
                  style={{
                    marginLeft: 4,
                    padding: '4px 10px',
                    borderRadius: 999,
                    background: 'linear-gradient(180deg, #562818 0%, #311209 100%)',
                    border: '2px solid #1B0904',
                    boxShadow: 'inset 0 1px 0 rgba(255, 224, 178, 0.35)',
                    fontSize: 13,
                    fontWeight: 900,
                    color: '#FFE0B8',
                    whiteSpace: 'nowrap',
                    cursor: 'pointer',
                  }}
                >
                  提前离开
                </button>
              )}
            </div>

            {/* 内联二次确认气泡（绝不使用原生 confirm；外层定心 + 内层动效避免 keyframe 覆盖 translate） */}
            {confirmLeaveSoak && props.onCancelHotSpringSoak && (
              <div
                style={{
                  position: 'absolute',
                  left: soakPosHd.x,
                  top: soakPosHd.y - 46 * ENTITY_SCALE,
                  transform: 'translate(-50%, -50%)',
                  zIndex: 6,
                  pointerEvents: overlayPointer,
                }}
              >
                <div
                  className="parchment-box"
                  role="alertdialog"
                  aria-label="确认提前离开温泉"
                  style={{
                    width: 300,
                    padding: '12px 14px',
                    borderRadius: 12,
                    textAlign: 'center',
                    animation: 'modalPop 140ms ease-out',
                  }}
                >
                  <div style={{ fontSize: 13.5, fontWeight: 900, color: '#3B1404', lineHeight: 1.45 }}>
                    提前退出今日将无法再次泡温泉，确定吗？
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'center', gap: 10, marginTop: 10 }}>
                    <button
                      type="button"
                      className="flash-btn-green"
                      onClick={() => {
                        audio.playSfx('click');
                        setConfirmLeaveSoak(false);
                      }}
                      style={{ padding: '5px 14px', fontSize: 13 }}
                    >
                      继续泡汤
                    </button>
                    <button
                      type="button"
                      className="flash-btn-secondary"
                      onClick={() => {
                        audio.playSfx('click');
                        setConfirmLeaveSoak(false);
                        props.onCancelHotSpringSoak?.();
                      }}
                      style={{
                        padding: '5px 14px',
                        fontSize: 13,
                        background: 'linear-gradient(180deg, #E8593A 0%, #A61E14 100%)',
                        color: '#FFFDF5',
                      }}
                    >
                      确定离开
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {/* 2. 15 号公路：池畔小猴抛出的闪烁可点击礼物球 */}
        {props.map.id === 'route15' && monkeyGift && monkeyGiftHd && (
          <button
            key={monkeyGift.id}
            type="button"
            title="小猴丢东西啦！点我接住"
            aria-label="小猴丢东西啦！点我接住"
            onClick={() => handleCatchGift(monkeyGift)}
            style={{
              position: 'absolute',
              left: monkeyGiftHd.x,
              top: monkeyGiftHd.y,
              transform: 'translate(-50%, -50%)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 3,
              background: 'transparent',
              border: 'none',
              padding: 0,
              cursor: 'pointer',
              pointerEvents: overlayPointer,
              zIndex: 4,
            }}
          >
            <span
              style={{
                padding: '2px 9px',
                borderRadius: 999,
                background: 'linear-gradient(180deg, #FFF59E 0%, #F59E0B 100%)',
                border: '2px solid #1B0904',
                boxShadow: '0 2px 0 #1B0904',
                fontSize: 13,
                fontWeight: 900,
                color: '#2B1002',
                whiteSpace: 'nowrap',
              }}
            >
              小猴丢东西啦！点我接住
            </span>
            <span
              style={{
                width: 48,
                height: 48,
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background:
                  'radial-gradient(circle at 32% 28%, #FFFFFF 0%, rgba(255, 242, 148, 0.9) 46%, rgba(56, 224, 255, 0.72) 100%)',
                border: '2.6px solid #1B0904',
                boxShadow: '0 0 16px rgba(255, 232, 94, 0.95), 0 3px 0 #1B0904',
                animation: 'gentleFloat 0.95s ease-in-out infinite',
              }}
            >
              <MonkeyGiftIcon kind={monkeyGift.kind} size={30} />
            </span>
          </button>
        )}

        {/* 礼物接住庆祝飘字（外层定心 + 内层动效避免 keyframe 覆盖 translate） */}
        {props.map.id === 'route15' && giftBurst && giftBurstHd && (
          <div
            key={giftBurst.id}
            style={{
              position: 'absolute',
              left: giftBurstHd.x,
              top: giftBurstHd.y - 16 * ENTITY_SCALE,
              transform: 'translate(-50%, -50%)',
              pointerEvents: 'none',
              zIndex: 5,
            }}
          >
            <span
              style={{
                display: 'inline-block',
                fontSize: 17,
                fontWeight: 900,
                color: '#FFE85E',
                WebkitTextStroke: '3.2px #1B0904',
                paintOrder: 'stroke fill',
                whiteSpace: 'nowrap',
                animation: 'statDeltaPop 650ms ease-out forwards',
              }}
            >
              {giftBurst.label}
            </span>
          </div>
        )}

        {props.map.id === 'manor' && !props.disabled && (
          <ManorHud upright={upright} free={Boolean(props.hasDailySummonReady)}
            badge={worldToHd(MANOR_FREE_BADGE_POS.x, MANOR_FREE_BADGE_POS.y)}
            onVisit={id => props.onTriggerManorHotspot?.(id)}
            onHome={() => triggerPortalDirect('p_manor_to_home')} />
        )}

        {/* 4. 我的小屋（map_home.jpg）1:1 复古清爽卧室：新手期全隐藏；解锁后 6 枚微光金星（悬停显名）+ 左下角篝火「庄园」 */}
        {props.map.id === 'home' && (props.tutorialStep ?? 6) >= 6 && (
          <>
            {(props.onHomeShortcut || props.onOpenHomeFeature) &&
              HOME_SHORTCUTS.map((sc, idx) => {
                const scHd = worldToHd(sc.x, sc.y);
                return (
                <button
                  key={sc.id}
                  type="button"
                  className="home-furniture-hotspot"
                  aria-label={sc.label}
                  title={sc.label}
                  onMouseEnter={() => {
                    stateRef.current.hover = { kind: 'shortcut', id: sc.id };
                    audio.playSfx('uiHover');
                  }}
                  onMouseLeave={() => {
                    if (
                      stateRef.current.hover?.kind === 'shortcut' &&
                      stateRef.current.hover.id === sc.id
                    ) {
                      stateRef.current.hover = null;
                    }
                  }}
                  onClick={() => {
                    audio.playSfx('furnitureBounce');
                    if (props.onOpenHomeFeature) props.onOpenHomeFeature(sc.id);
                    else props.onHomeShortcut?.(sc.kind);
                  }}
                  style={{
                    left: scHd.x,
                    top: scHd.y,
                    pointerEvents: overlayPointer,
                  }}
                >
                  <svg
                    viewBox="0 0 16 16"
                    width={11}
                    height={11}
                    aria-hidden="true"
                    className="home-furniture-star"
                    style={{ animationDelay: `${idx * 0.28}s`, opacity: 0.72 }}
                  >
                    <circle cx="8" cy="8" r="6.2" fill="rgba(255, 224, 102, 0.34)" />
                    <circle cx="8" cy="8" r="3.4" fill="#FFF4B8" stroke="rgba(122, 62, 16, 0.58)" strokeWidth="1" />
                    <circle cx="7.1" cy="7.1" r="1.2" fill="#FFFFFF" />
                  </svg>
                  <span className="home-furniture-tooltip">
                    <img
                      src={assetUrl(sc.icon)}
                      alt=""
                      width={16}
                      height={16}
                      draggable={false}
                      style={{ width: 16, height: 16, objectFit: 'contain', flexShrink: 0 }}
                    />
                    <span>{sc.label}</span>
                  </span>
                </button>
                );
              })}

            {/* 庄园浮动篝火按钮已统一收口至 App.tsx 小屋无底栏 HUD（杜绝双份「庄园 NEW」重复） */}
          </>
        )}
      </div>
    </div>
  );
};
