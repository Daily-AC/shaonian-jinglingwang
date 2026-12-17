import type { MapDef, MapId, WalkBounds, WildSpawnDef } from '../data/types.ts';

export interface ClearanceZone {
  x: number;
  y: number;
  rx: number;
  ry: number;
}

export interface Point2D {
  x: number;
  y: number;
}

/** Bottom-right GO 剧情 / 小武提示 HUD overlay footprint in 960×560 logical coordinates. */
export const GO_QUEST_HUD_OBSTACLE: Readonly<ClearanceZone> = {
  x: 868,
  y: 442,
  rx: 112,
  ry: 58,
};

/** Pairwise clearance between wild sprites (ry=82 keeps lower sprite heads off upper Lv.X tags). */
export const WILD_PAIR_CLEARANCE_RX = 108;
export const WILD_PAIR_CLEARANCE_RY = 82;

const DEFAULT_WILD_Y_FACTORS = [0.28, 0.72, 0.34, 0.76, 0.48] as const;

export function getGuaranteedWildSpeciesIds(mapId: MapId): readonly string[] | undefined {
  if (mapId === 'route11') return ['mianmianqiu'];
  if (mapId === 'shanbei') return ['feifeitouling'];
  return undefined;
}

export function pointInPolygon(x: number, y: number, poly: Array<{ x: number; y: number }>): boolean {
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
): Point2D {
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

export function inRect(
  x: number,
  y: number,
  r: { x: number; y: number; w: number; h: number },
  pad = 0,
): boolean {
  return x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;
}

export function clampToWalkBounds(
  rawX: number,
  rawY: number,
  bounds: WalkBounds,
  avoidRect?: { x: number; y: number; w: number; h: number },
  avoidPad = 0,
): Point2D {
  let x = Math.max(bounds.minX, Math.min(bounds.maxX, rawX));
  let y = Math.max(bounds.minY, Math.min(bounds.maxY, rawY));

  if (bounds.polygon && bounds.polygon.length >= 3 && !pointInPolygon(x, y, bounds.polygon)) {
    const clamped = closestPointOnPolygon(x, y, bounds.polygon);
    x = Math.max(bounds.minX, Math.min(bounds.maxX, clamped.x));
    y = Math.max(bounds.minY, Math.min(bounds.maxY, clamped.y));
  }

  const pushOut = (r: { x: number; y: number; w: number; h: number }, pad: number) => {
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
    for (const r of bounds.blocked) {
      pushOut(r, 6);
    }
  }
  if (avoidRect) {
    pushOut(avoidRect, avoidPad);
  }
  x = Math.max(bounds.minX, Math.min(bounds.maxX, x));
  y = Math.max(bounds.minY, Math.min(bounds.maxY, y));
  return { x, y };
}

export function isWalkableWildPoint(
  x: number,
  y: number,
  bounds: WalkBounds,
  hotSpringRect?: { x: number; y: number; w: number; h: number },
  hotPad = 20,
): boolean {
  if (x < bounds.minX || x > bounds.maxX || y < bounds.minY || y > bounds.maxY) return false;
  if (bounds.polygon && bounds.polygon.length >= 3 && !pointInPolygon(x, y, bounds.polygon)) {
    return false;
  }
  if (bounds.blocked) {
    for (const r of bounds.blocked) {
      if (inRect(x, y, r, 6)) return false;
    }
  }
  if (hotSpringRect && inRect(x, y, hotSpringRect, hotPad)) return false;
  return true;
}

export interface RoadParty {
  trainer: Point2D;
  follower: Point2D;
}

/** All distances below use the map's 960 × 560 world coordinates, not CSS pixels. */
export function roadFollowerSpot(
  map: MapDef,
  trainer: Point2D,
  facing: 'left' | 'right',
): Point2D {
  // The lead is drawn in a 104-unit box beside a 98-unit trainer. Switch
  // shoulders near the sides of the path or when Bill is standing behind us.
  const stride = 84;
  const bounds = map.walkBounds;
  const behind = trainer.x + (facing === 'right' ? -stride : stride);
  const blocked = behind < bounds.minX + 12 || behind > bounds.maxX - 70 ||
    map.npcs.some(npc => Math.hypot((npc.x - behind) / 76, (npc.y - trainer.y) / 112) < 1);
  const x = blocked ? 2 * trainer.x - behind : behind;
  // At the left entrance the lantern sits above the path and the home
  // portal below it. Walk the companion between them.
  const y = x < 164 ? Math.max(360, Math.min(374, trainer.y - 4)) : trainer.y - 4;
  return clampToWalkBounds(x, y, bounds);
}

export function wildPairZone(mapId: MapId, x: number, y: number): ClearanceZone {
  return { x, y, rx: WILD_PAIR_CLEARANCE_RX, ry: mapId === 'route11' ? 117 : WILD_PAIR_CLEARANCE_RY };
}

export function buildStaticWildObstacles(
  map: MapDef,
  fellow?: { x: number; y: number } | null,
  party?: RoadParty,
): ClearanceZone[] {
  const zones: ClearanceZone[] = [];
  for (const npc of map.npcs) {
    zones.push(map.id === 'route11' && party
      ? { x: npc.x, y: npc.y - 12, rx: 102, ry: 108 }
      : { x: npc.x, y: npc.y - 44, rx: 96, ry: 96 });
  }
  for (const ds of map.displaySprites ?? []) {
    zones.push({ x: ds.x, y: ds.y, rx: 96, ry: 68 });
  }
  for (const egg of map.easterEggs ?? []) {
    zones.push({
      x: egg.x + egg.w / 2,
      y: egg.y + egg.h / 2 + 12,
      rx: Math.max(84, egg.w / 2 + 50),
      ry: Math.max(74, egg.h / 2 + 40),
    });
  }
  for (const portal of map.portals) {
    zones.push({
      x: portal.x,
      y: portal.y,
      rx: Math.max(92, portal.radius + 58),
      ry: Math.max(66, portal.radius + 32),
    });
  }
  if (map.id === 'route11' && party) {
    // Re-entered trainers are usually standing where the previous fight
    // started, well away from the default arrival portal.
    zones.push({ x: party.trainer.x, y: party.trainer.y - 8, rx: 96, ry: 115 });
    zones.push({ ...party.follower, rx: 98, ry: 118 });
    zones.push({ x: 50, y: 244, rx: 96, ry: 113 }); // left lantern and caption
  } else {
    zones.push({ x: map.spawnPoint.x, y: map.spawnPoint.y - 44, rx: 102, ry: 98 });
    zones.push({ x: map.spawnPoint.x - 46, y: map.spawnPoint.y - 24, rx: 82, ry: 74 });
  }
  if (fellow) {
    zones.push({ x: fellow.x, y: fellow.y - 42, rx: 96, ry: 94 });
  }
  // Keep bottom-right GO 剧情 / 小武 guide HUD region clear of wild nameplates
  zones.push({ ...GO_QUEST_HUD_OBSTACLE });
  return zones;
}

export function minClearanceRatio(x: number, y: number, zones: readonly ClearanceZone[]): number {
  let minR = Infinity;
  for (const z of zones) {
    const r = Math.hypot((x - z.x) / z.rx, (y - z.y) / z.ry);
    if (r < minR) minR = r;
  }
  return minR;
}

export function pickClearWildAnchor(
  prefX: number,
  prefY: number,
  map: MapDef,
  zones: readonly ClearanceZone[],
): Point2D {
  const b = map.walkBounds;
  const safe = clampToWalkBounds(prefX, prefY, b, map.hotSpringRect, 20);
  if (
    isWalkableWildPoint(safe.x, safe.y, b, map.hotSpringRect, 20) &&
    minClearanceRatio(safe.x, safe.y, zones) >= 1
  ) {
    return safe;
  }

  let bestValid: { x: number; y: number; score: number } | null = null;
  let bestFallback = {
    x: safe.x,
    y: safe.y,
    ratio: minClearanceRatio(safe.x, safe.y, zones),
    dist: 0,
  };

  const evaluate = (cx: number, cy: number) => {
    if (!isWalkableWildPoint(cx, cy, b, map.hotSpringRect, 20)) return;
    const ratio = minClearanceRatio(cx, cy, zones);
    const dist = Math.hypot(cx - prefX, cy - prefY);
    if (ratio >= 1) {
      const score = dist - Math.min(ratio - 1, 0.5) * 28;
      if (!bestValid || score < bestValid.score) {
        bestValid = { x: cx, y: cy, score };
      }
    } else if (
      ratio > bestFallback.ratio + 0.005 ||
      (Math.abs(ratio - bestFallback.ratio) <= 0.005 && dist < bestFallback.dist)
    ) {
      bestFallback = { x: cx, y: cy, ratio, dist };
    }
  };

  const radii = [28, 56, 84, 112, 144, 178, 216];
  for (const r of radii) {
    for (let a = 0; a < 16; a += 1) {
      const ang = (a / 16) * Math.PI * 2;
      evaluate(safe.x + Math.cos(ang) * r, safe.y + Math.sin(ang) * r * 0.78);
    }
  }

  const padX = b.maxX - b.minX > 120 ? 22 : 6;
  const padY = b.maxY - b.minY > 80 ? 14 : 4;
  for (let gx = b.minX + padX; gx <= b.maxX - padX; gx += 24) {
    for (let gy = b.minY + padY; gy <= b.maxY - padY; gy += 20) {
      evaluate(gx, gy);
    }
  }

  if (bestValid !== null) {
    const picked = bestValid as { x: number; y: number; score: number };
    return { x: Math.round(picked.x), y: Math.round(picked.y) };
  }
  return { x: Math.round(bestFallback.x), y: Math.round(bestFallback.y) };
}

/**
 * Weighted sampling without replacement from a map's wild spawn pool.
 * Guaranteed species (e.g. `['mianmianqiu']` on `route11`, `['feifeitouling']` on `shanbei`)
 * are placed first in slot order before weighted draws fill the remaining slots.
 */
export function sampleWeightedWildSpawns(
  spawns: readonly WildSpawnDef[],
  count: number,
  rng: () => number = Math.random,
  guaranteedSpeciesIds?: readonly string[],
): WildSpawnDef[] {
  if (count <= 0 || spawns.length === 0) return [];
  const targetCount = Math.min(count, spawns.length);
  const remaining = [...spawns];
  const picked: WildSpawnDef[] = [];

  if (guaranteedSpeciesIds && guaranteedSpeciesIds.length > 0) {
    for (const speciesId of guaranteedSpeciesIds) {
      if (picked.length >= targetCount) break;
      const idx = remaining.findIndex((s) => s.speciesId === speciesId);
      if (idx >= 0) {
        picked.push(remaining[idx]);
        remaining.splice(idx, 1);
      }
    }
  }

  const safeRand = () => {
    const raw = rng();
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return raw >= 1 ? 1 - 1e-12 : raw;
  };

  while (picked.length < targetCount && remaining.length > 0) {
    let totalWeight = 0;
    for (const item of remaining) {
      if (Number.isFinite(item.weight) && item.weight > 0) {
        totalWeight += item.weight;
      }
    }

    let chosenIdx = remaining.length - 1;
    if (totalWeight <= 0) {
      chosenIdx = Math.min(remaining.length - 1, Math.floor(safeRand() * remaining.length));
    } else {
      const roll = safeRand() * totalWeight;
      let acc = 0;
      for (let i = 0; i < remaining.length; i += 1) {
        const w =
          Number.isFinite(remaining[i].weight) && remaining[i].weight > 0 ? remaining[i].weight : 0;
        acc += w;
        if (roll < acc) {
          chosenIdx = i;
          break;
        }
      }
    }

    picked.push(remaining[chosenIdx]);
    remaining.splice(chosenIdx, 1);
  }

  return picked;
}

/**
 * Pick a weighted replacement spawn when a wild entity is defeated or caught,
 * preferring species not currently visible on the map so players cycling wilds
 * encounter every species in the pool.
 */
export function pickRespawnWildSpawn(
  spawns: readonly WildSpawnDef[],
  visibleSpeciesIds: ReadonlySet<string>,
  defeatedSpeciesId?: string | null,
  rng: () => number = Math.random,
): WildSpawnDef | null {
  const notVisible = spawns.filter((s) => !visibleSpeciesIds.has(s.speciesId));
  const freshPool = defeatedSpeciesId
    ? notVisible.filter((s) => s.speciesId !== defeatedSpeciesId)
    : notVisible;
  const pool = freshPool.length > 0 ? freshPool : notVisible.length > 0 ? notVisible : spawns;
  return sampleWeightedWildSpawns(pool, 1, rng)[0] ?? null;
}

/**
 * Resolve final collision-free anchors for a sampled batch of wild spawns on a map.
 * Used identically by runtime `WorldStage` and deterministic geometry unit tests.
 */
export function resolveWildSpawnAnchors(
  map: MapDef,
  chosen: readonly WildSpawnDef[],
  fellow?: { x: number; y: number } | null,
  party?: RoadParty,
): Array<{ speciesId: string; x: number; y: number }> {
  const zones = buildStaticWildObstacles(map, fellow, party);
  const spanX = map.walkBounds.maxX - map.walkBounds.minX;
  const spanY = map.walkBounds.maxY - map.walkBounds.minY;
  const totalSlots = chosen.length;
  const out: Array<{ speciesId: string; x: number; y: number }> = [];

  for (let slotIndex = 0; slotIndex < totalSlots; slotIndex += 1) {
    const def = chosen[slotIndex];
    const yFactor = DEFAULT_WILD_Y_FACTORS[slotIndex % DEFAULT_WILD_Y_FACTORS.length];
    const anchor = map.wildAnchors?.[slotIndex] ?? def.anchor;
    const rawX =
      anchor?.x ??
      map.walkBounds.minX + ((slotIndex + 0.5) / Math.max(1, totalSlots)) * spanX;
    const rawY = anchor?.y ?? map.walkBounds.minY + spanY * yFactor;
    const safe = pickClearWildAnchor(rawX, rawY, map, zones);
    zones.push(wildPairZone(map.id, safe.x, safe.y));
    out.push({ speciesId: def.speciesId, x: safe.x, y: safe.y });
  }
  return out;
}
