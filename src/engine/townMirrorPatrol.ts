import type { MapDef, MapId, WalkBounds } from '../data/types.ts';
import {
  TOWN_MIRROR_MAX_MIRRORS,
  TOWN_MIRROR_TARGET_TOTAL,
  isPrivateSoloMap,
  isTownMirrorAllowedMap,
  type RemotePlayerState,
  type TownMirrorSnapshot,
} from '../../shared/protocol.ts';
import {
  clampToWalkBounds,
  isWalkableWildPoint,
  minClearanceRatio,
  pickClearWildAnchor,
  type ClearanceZone,
  type Point2D,
} from './wildSpawns.ts';

export const MIRROR_WALK_SPEED = 78;
export const MIRROR_PAUSE_MIN_SEC = 5;
export const MIRROR_PAUSE_MAX_SEC = 11;
export const MIRROR_STEP_MIN_PX = 82;
export const MIRROR_STEP_MAX_PX = 185;
export const MIRROR_WALK_FRAME_SEC = 0.19;
export const MIRROR_FADE_IN_SEC = 0.4;
export const MIRROR_FADE_OUT_SEC = 0.45;
export const MIRROR_PAIR_CLEARANCE_RX = 152;
export const MIRROR_PAIR_CLEARANCE_RY = 96;
export const MIRROR_WILD_CLEARANCE_RX = 104;
export const MIRROR_WILD_CLEARANCE_RY = 74;

const WALK_SEQ_LEN = 4;

export interface TownMirrorActor {
  mirror: TownMirrorSnapshot;
  x: number;
  y: number;
  facing: 'left' | 'right';
  dirY: 'f' | 'b';
  moving: boolean;
  path: Point2D[];
  pathIdx: number;
  pauseRemainingSec: number;
  walkPhase: number;
  walkSeqIdx: number;
  walkTimer: number;
  followerX: number;
  followerY: number;
  followerFacing: 'left' | 'right';
  followerBob: number;
  followerSpeed: number;
  followerSpeciesId: string | null;
  followerShiny: boolean;
  followerImgFailed: boolean;
  alpha: number;
  fadingOut: boolean;
  rngState: number;
}

export type WalkPathFinder = (
  startX: number,
  startY: number,
  goalX: number,
  goalY: number,
  bounds: WalkBounds,
) => Point2D[];

function nextMirrorRng(actor: { rngState: number }): number {
  let t = (actor.rngState = (actor.rngState + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), 1 | t);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function nextSeeded(state: { rngState: number }): number {
  return nextMirrorRng(state);
}

/**
 * Filter server-provided offline mirrors on the client for strict deduplication,
 * private map blocking, local hide switch, and dynamic real-human-first cap.
 */
export function filterTownMirrors(
  incoming: readonly TownMirrorSnapshot[],
  opts: {
    mapId: MapId;
    selfQuwanId?: string | null;
    liveRemoteQuwanIds: ReadonlySet<string>;
    hideOfflineMirrors?: boolean;
    targetTotal?: number;
  },
): TownMirrorSnapshot[] {
  if (opts.hideOfflineMirrors) return [];
  if (isPrivateSoloMap(opts.mapId) || !isTownMirrorAllowedMap(opts.mapId)) return [];

  const targetTotal = Math.max(2, Math.min(6, Math.floor(opts.targetTotal ?? TOWN_MIRROR_TARGET_TOTAL)));
  const liveCountIncludingSelf = 1 + opts.liveRemoteQuwanIds.size;
  const maxMirrors = Math.min(
    TOWN_MIRROR_MAX_MIRRORS,
    Math.max(0, targetTotal - liveCountIncludingSelf),
  );
  if (maxMirrors <= 0) return [];

  const seenQuwan = new Set<string>();
  const out: TownMirrorSnapshot[] = [];
  for (const m of incoming) {
    if (!m || m.mapId !== opts.mapId) continue;
    if (opts.selfQuwanId && m.quwanId === opts.selfQuwanId) continue;
    if (opts.liveRemoteQuwanIds.has(m.quwanId)) continue;
    if (seenQuwan.has(m.quwanId)) continue;
    seenQuwan.add(m.quwanId);
    out.push(m);
    if (out.length >= maxMirrors) break;
  }
  return out;
}

/**
 * Build clearance zones around NPCs, portals (plus floating captions), wild spawn clusters,
 * display sprites, easter eggs, spawn point, bottom-right quest HUD, and other active mirrors
 * so offline mirrors stay airy and never crowd interactions or wild encounters.
 */
export function buildMirrorClearanceZones(
  map: MapDef,
  otherPositions: readonly Point2D[] = [],
  wildPositions: readonly Point2D[] = [],
): ClearanceZone[] {
  const zones: ClearanceZone[] = [];
  for (const npc of map.npcs) {
    zones.push({ x: npc.x, y: npc.y - 36, rx: 106, ry: 96 });
  }
  for (const ds of map.displaySprites ?? []) {
    zones.push({ x: ds.x, y: ds.y, rx: 96, ry: 68 });
  }
  for (const egg of map.easterEggs ?? []) {
    zones.push({
      x: egg.x + egg.w / 2,
      y: egg.y + egg.h / 2 + 10,
      rx: Math.max(88, egg.w / 2 + 52),
      ry: Math.max(72, egg.h / 2 + 34),
    });
  }
  for (const portal of map.portals) {
    zones.push({
      x: portal.x,
      y: portal.y + (portal.kind === 'vs' ? 16 : 6),
      rx: Math.max(100, portal.radius + 64),
      ry: Math.max(72, portal.radius + (portal.kind === 'vs' ? 48 : 34)),
    });
  }
  // Keep direct arrival spot clear without swallowing the open left plaza beside it
  zones.push({ x: map.spawnPoint.x, y: map.spawnPoint.y - 24, rx: 88, ry: 74 });
  // Keep bottom-right quest HUD region clear
  zones.push({ x: 868, y: 442, rx: 112, ry: 58 });

  // Avoid wild sprite anchors & live wild encounters (shifted slightly down so upright mirrors stay clear of wild Lv.X tags)
  const seenWildAnchor = new Set<string>();
  const addWildZone = (x: number, y: number, rx: number, ry: number) => {
    const key = `${Math.round(x / 8)},${Math.round(y / 8)}`;
    if (seenWildAnchor.has(key)) return;
    seenWildAnchor.add(key);
    zones.push({ x, y: y + 20, rx, ry });
  };
  for (const w of wildPositions) {
    addWildZone(w.x, w.y, MIRROR_WILD_CLEARANCE_RX, MIRROR_WILD_CLEARANCE_RY);
  }
  for (const anchor of map.wildAnchors ?? []) {
    addWildZone(anchor.x, anchor.y, 114, 86);
  }
  for (const spawn of map.wildSpawns ?? []) {
    if (spawn.anchor) {
      addWildZone(spawn.anchor.x, spawn.anchor.y, 114, 86);
    }
  }

  for (const pos of otherPositions) {
    zones.push({
      x: pos.x,
      y: pos.y,
      rx: MIRROR_PAIR_CLEARANCE_RX,
      ry: MIRROR_PAIR_CLEARANCE_RY,
    });
  }
  return zones;
}

/**
 * Pick a walkable, unobstructed spot inside `map.walkBounds` away from NPCs, portals, wilds, and peers.
 */
export function pickMirrorSpot(
  map: MapDef,
  zones: readonly ClearanceZone[],
  rng: () => number,
  near?: { x: number; y: number; minDist: number; maxDist: number },
): Point2D {
  const b = map.walkBounds;
  const spanX = Math.max(1, b.maxX - b.minX);
  const spanY = Math.max(1, b.maxY - b.minY);
  const marginX = Math.min(36, spanX * 0.08);
  const marginY = Math.min(8, spanY * 0.08);

  if (!near) {
    // Separate peer-mirror halos (exact rx/ry match) from static obstacles so peer spacing is strongly enforced
    const staticZones: ClearanceZone[] = [];
    const peerZones: ClearanceZone[] = [];
    for (const z of zones) {
      if (z.rx === MIRROR_PAIR_CLEARANCE_RX && z.ry === MIRROR_PAIR_CLEARANCE_RY) {
        peerZones.push(z);
      } else {
        staticZones.push(z);
      }
    }

    // Full 2D grid scan across walkable plaza so initial mirror spawns always spread widely in open space
    const candidates: Array<{ x: number; y: number; score: number }> = [];
    const stepX = Math.max(20, Math.round(spanX / 26));
    const stepY = Math.max(14, Math.round(spanY / 7));
    for (let gx = b.minX + marginX; gx <= b.maxX - marginX; gx += stepX) {
      for (let gy = b.minY + marginY; gy <= b.maxY - marginY; gy += stepY) {
        const clamped = clampToWalkBounds(gx, gy, b, map.hotSpringRect, 24);
        if (!isWalkableWildPoint(clamped.x, clamped.y, b, map.hotSpringRect, 24)) continue;
        const staticClear = staticZones.length > 0 ? minClearanceRatio(clamped.x, clamped.y, staticZones) : 1.5;
        const peerClear = peerZones.length > 0 ? minClearanceRatio(clamped.x, clamped.y, peerZones) : 1.5;
        const combined =
          Math.min(staticClear, 1.25) * 1.25 +
          Math.min(peerClear, 1.6) * 1.45 +
          (staticClear < 0.7 ? -1.4 : 0) +
          (peerClear < 0.9 ? -1.8 : 0) +
          rng() * 0.04;
        candidates.push({ x: clamped.x, y: clamped.y, score: combined });
      }
    }
    if (candidates.length > 0) {
      candidates.sort((a, b2) => b2.score - a.score);
      const topScore = candidates[0]!.score;
      const topPool = candidates.filter((c) => c.score >= topScore - 0.06).slice(0, 4);
      const chosen = topPool[Math.floor(rng() * topPool.length)] ?? candidates[0]!;
      return { x: Math.round(chosen.x), y: Math.round(chosen.y) };
    }
  }

  let best: { x: number; y: number; score: number } | null = null;
  const attempts = 28;
  const usableW = Math.max(1, spanX - marginX * 2);
  const usableH = Math.max(1, spanY - marginY * 2);

  for (let i = 0; i < attempts; i += 1) {
    let rawX: number;
    let rawY: number;
    if (near && i < 20) {
      const angle = rng() * Math.PI * 2;
      const dist = near.minDist + rng() * Math.max(12, near.maxDist - near.minDist);
      rawX = near.x + Math.cos(angle) * dist;
      rawY = near.y + Math.sin(angle) * dist * 0.72;
    } else {
      rawX = b.minX + marginX + rng() * usableW;
      rawY = b.minY + marginY + rng() * usableH;
    }

    const clamped = clampToWalkBounds(rawX, rawY, b, map.hotSpringRect, 24);
    if (!isWalkableWildPoint(clamped.x, clamped.y, b, map.hotSpringRect, 24)) continue;

    const clearance = minClearanceRatio(clamped.x, clamped.y, zones);
    if (near && clearance >= 1.1) {
      return clamped;
    }
    if (!best || clearance > best.score) {
      best = { x: clamped.x, y: clamped.y, score: clearance };
    }
  }

  if (best && best.score >= 0.75) {
    return { x: best.x, y: best.y };
  }
  const fallbackX = near ? near.x : b.minX + spanX * (0.22 + rng() * 0.56);
  const fallbackY = near ? near.y : b.minY + spanY * (0.28 + rng() * 0.44);
  return pickClearWildAnchor(fallbackX, fallbackY, map, zones);
}

/**
 * Reconcile active local `TownMirrorActor` map against the latest filtered mirror list.
 * - Existing mirrors whose real player just arrived are smoothly faded out (`fadingOut = true`).
 * - New mirrors spawn at unobstructed spots with staggered initial pause timers (4–10s).
 */
export function syncTownMirrorActors(
  actors: Map<string, TownMirrorActor>,
  filteredMirrors: readonly TownMirrorSnapshot[],
  map: MapDef,
  opts?: { immediateRemove?: boolean; wildPositions?: readonly Point2D[] },
): void {
  const desiredById = new Map<string, TownMirrorSnapshot>();
  for (const m of filteredMirrors) {
    desiredById.set(m.mirrorId, m);
  }

  // Mark disappeared or superseded mirrors for smooth fade-out (or immediate clear on map switch/hide)
  for (const [id, actor] of actors.entries()) {
    const next = desiredById.get(id);
    if (!next) {
      if (opts?.immediateRemove) {
        actors.delete(id);
      } else {
        actor.fadingOut = true;
        actor.moving = false;
        actor.path = [];
      }
    } else {
      actor.mirror = next;
      actor.fadingOut = false;
      const nextFollowerId = next.avatar.followerSpeciesId ?? null;
      const nextFollowerShiny = Boolean(next.avatar.followerShiny);
      if (
        actor.followerSpeciesId !== nextFollowerId ||
        actor.followerShiny !== nextFollowerShiny
      ) {
        actor.followerSpeciesId = nextFollowerId;
        actor.followerShiny = nextFollowerShiny;
        actor.followerImgFailed = false;
      }
    }
  }

  // Spawn newly added mirrors at cleared spots
  const existingPoints: Point2D[] = [];
  for (const actor of actors.values()) {
    if (!actor.fadingOut) existingPoints.push({ x: actor.x, y: actor.y });
  }
  const zones = buildMirrorClearanceZones(map, existingPoints, opts?.wildPositions);

  for (const m of filteredMirrors) {
    if (actors.has(m.mirrorId)) continue;
    const rngBox = { rngState: (m.seed || 1337) >>> 0 };
    const rng = () => nextSeeded(rngBox);
    const spot = pickMirrorSpot(map, zones, rng);
    zones.push({
      x: spot.x,
      y: spot.y,
      rx: MIRROR_PAIR_CLEARANCE_RX,
      ry: MIRROR_PAIR_CLEARANCE_RY,
    });
    const facing: 'left' | 'right' = rng() < 0.5 ? 'left' : 'right';
    const initialPause = 2.0 + rng() * (MIRROR_PAUSE_MAX_SEC - 2.0);
    const followerX = spot.x + (facing === 'right' ? -42 : 42);
    const followerY = spot.y + 8;

    actors.set(m.mirrorId, {
      mirror: m,
      x: spot.x,
      y: spot.y,
      facing,
      dirY: 'f',
      moving: false,
      path: [],
      pathIdx: 0,
      pauseRemainingSec: initialPause,
      walkPhase: 0,
      walkSeqIdx: 0,
      walkTimer: 0,
      followerX,
      followerY,
      followerFacing: facing,
      followerBob: 0,
      followerSpeed: 0,
      followerSpeciesId: m.avatar.followerSpeciesId ?? null,
      followerShiny: Boolean(m.avatar.followerShiny),
      followerImgFailed: false,
      alpha: 0.05,
      fadingOut: false,
      rngState: rngBox.rngState,
    });
  }
}

/**
 * Advance all local offline mirrors by `dt` seconds:
 * - Natural 4–10s leisurely pauses + short A* strolls inside `map.walkBounds` avoiding NPCs/portals.
 * - Smooth fade-in on arrival and fade-out when superseded by a real player.
 * - Zero server traffic, zero fake chat bubbles.
 */
export function stepMirrorActors(
  actors: Map<string, TownMirrorActor>,
  dt: number,
  map: MapDef,
  findPath: WalkPathFinder,
  timeSec = 0,
  wildPositions?: readonly Point2D[],
): void {
  if (actors.size === 0 || dt <= 0) return;
  const clampedDt = Math.min(0.1, dt);
  const followerLerp = 1 - Math.exp(-5.0 * clampedDt);

  for (const [id, actor] of actors.entries()) {
    if (actor.fadingOut) {
      actor.alpha = Math.max(0, actor.alpha - clampedDt / MIRROR_FADE_OUT_SEC);
      if (actor.alpha <= 0.001) {
        actors.delete(id);
      }
      continue;
    }

    if (actor.alpha < 1) {
      actor.alpha = Math.min(1, actor.alpha + clampedDt / MIRROR_FADE_IN_SEC);
    }

    if (actor.pathIdx < actor.path.length) {
      const target = actor.path[actor.pathIdx]!;
      const dx = target.x - actor.x;
      const dy = target.y - actor.y;
      const dist = Math.hypot(dx, dy);
      const step = MIRROR_WALK_SPEED * clampedDt;

      if (dist <= step || dist < 1.5) {
        actor.x = target.x;
        actor.y = target.y;
        actor.pathIdx += 1;
        if (actor.pathIdx >= actor.path.length) {
          actor.path = [];
          actor.pathIdx = 0;
          actor.moving = false;
          actor.walkSeqIdx = 0;
          actor.walkTimer = 0;
          actor.pauseRemainingSec =
            MIRROR_PAUSE_MIN_SEC +
            nextMirrorRng(actor) * (MIRROR_PAUSE_MAX_SEC - MIRROR_PAUSE_MIN_SEC);
        }
      } else {
        const vx = dx / dist;
        const vy = dy / dist;
        const nextPt = clampToWalkBounds(
          actor.x + vx * step,
          actor.y + vy * step,
          map.walkBounds,
          map.hotSpringRect,
          20,
        );
        actor.x = nextPt.x;
        actor.y = nextPt.y;
        actor.moving = true;
        if (Math.abs(dx) > 2) {
          actor.facing = dx >= 0 ? 'right' : 'left';
        }
        if (Math.abs(dy) > Math.abs(dx) * 0.55) {
          actor.dirY = dy < 0 ? 'b' : 'f';
        } else {
          actor.dirY = 'f';
        }
      }
    } else {
      actor.moving = false;
      actor.pauseRemainingSec -= clampedDt;
      if (actor.pauseRemainingSec <= 0) {
        const others: Point2D[] = [];
        for (const [otherId, other] of actors.entries()) {
          if (otherId !== id && !other.fadingOut) {
            others.push({ x: other.x, y: other.y });
          }
        }
        const zones = buildMirrorClearanceZones(map, others, wildPositions);
        const dest = pickMirrorSpot(map, zones, () => nextMirrorRng(actor), {
          x: actor.x,
          y: actor.y,
          minDist: MIRROR_STEP_MIN_PX,
          maxDist: MIRROR_STEP_MAX_PX,
        });
        const newPath = findPath(actor.x, actor.y, dest.x, dest.y, map.walkBounds);
        if (newPath.length > 0 && Math.hypot(dest.x - actor.x, dest.y - actor.y) >= 18) {
          actor.path = newPath;
          actor.pathIdx = 0;
          actor.moving = true;
        } else {
          actor.pauseRemainingSec =
            MIRROR_PAUSE_MIN_SEC +
            nextMirrorRng(actor) * (MIRROR_PAUSE_MAX_SEC - MIRROR_PAUSE_MIN_SEC);
        }
      }
    }

    if (actor.moving) {
      actor.walkTimer += clampedDt;
      actor.walkPhase += clampedDt / (MIRROR_WALK_FRAME_SEC * WALK_SEQ_LEN);
      if (actor.walkTimer >= MIRROR_WALK_FRAME_SEC) {
        actor.walkTimer -= MIRROR_WALK_FRAME_SEC;
        actor.walkSeqIdx = (actor.walkSeqIdx + 1) % WALK_SEQ_LEN;
      }
    } else {
      actor.walkSeqIdx = 0;
      actor.walkTimer = 0;
    }

    if (actor.followerSpeciesId) {
      const desiredFx = actor.x + (actor.facing === 'right' ? -42 : 42);
      const desiredFy = actor.y + (actor.dirY === 'b' ? 12 : 6);
      const prevFx = actor.followerX;
      const prevFy = actor.followerY;
      actor.followerX += (desiredFx - actor.followerX) * followerLerp;
      actor.followerY += (desiredFy - actor.followerY) * followerLerp;
      actor.followerSpeed = Math.hypot(actor.followerX - prevFx, actor.followerY - prevFy) / clampedDt;
      if (actor.followerSpeed > 18) {
        actor.followerBob = Math.abs(Math.sin(timeSec * 10 + actor.walkPhase)) * 5.2;
      } else {
        actor.followerBob *= Math.exp(-12 * clampedDt);
      }
      if (Math.abs(actor.x - actor.followerX) > 4) {
        actor.followerFacing = actor.x >= actor.followerX ? 'right' : 'left';
      }
    }
  }
}

/** Convert an offline mirror actor into a `RemotePlayerState` for trainer-card click callbacks. */
export function mirrorActorToRemotePlayer(actor: TownMirrorActor): RemotePlayerState {
  return {
    playerId: actor.mirror.mirrorId,
    quwanId: actor.mirror.quwanId,
    nickname: actor.mirror.nickname,
    mapId: actor.mirror.mapId,
    x: actor.x,
    y: actor.y,
    facing: actor.facing,
    dirY: actor.dirY,
    moving: actor.moving,
    avatar: { ...actor.mirror.avatar },
    seq: 0,
    updatedAt: Date.now(),
    isOfflineMirror: true,
    lastActiveAt: actor.mirror.lastActiveAt,
    totalPower: actor.mirror.totalPower,
    badgeCount: actor.mirror.badgeCount,
  };
}
