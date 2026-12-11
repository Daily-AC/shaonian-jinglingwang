/**
 * V2 Commercial 3-Tier Scene Caching & Idle Prefetcher.
 *
 * Implements the three-tier loading pattern:
 *   1. Boot / Target Scene Bundle (`prewarmOverworldScene`): Loads ONLY the target
 *      scene's background, hero walk sheet, follow pet, NPCs, wild spawns & portal FX
 *      into PixiJS texture cache BEFORE unveiling the stage (zero secondary flash).
 *   2. Load-Before-Switch: Portal & WorldMap transitions await target scene prewarm
 *      before swapping the PixiJS backdrop so scenes cross-fade seamlessly.
 *   3. Idle Background Prefetch (`scheduleIdleWorldPrefetch`): While the player
 *      explores town or home, quietly warms the World Map parchment + 13 landmarks
 *      and adjacent portal destinations during browser idle time.
 */

import { getSpriteAssetPath } from '../../data/sprites.ts';
import type { MapId, NpcKey } from '../../data/types.ts';
import { MAPS } from '../../data/world.ts';
import { prewarmWorldMapTextures } from '../screens/worldMapStage.ts';
import { loadV2Texture } from './pixiApp.ts';
import { prewarmRig2D } from './rig2d.ts';

const HERO_RIG_MANIFESTS: Readonly<Record<string, string>> = {
  boy: './assets/v2/rigs/hero_boy/rig.json',
};

const SPECIES_RIG_MANIFESTS: Readonly<Record<string, string>> = {
  huobaotu: './assets/v2/rigs/huobaotu/rig.json',
};

export function getHeroRigManifestPath(gender: 'boy' | 'girl'): string | null {
  return HERO_RIG_MANIFESTS[gender] ?? null;
}

export function getSpeciesRigManifestPath(speciesId: string): string | null {
  return SPECIES_RIG_MANIFESTS[speciesId] ?? null;
}

export function getHeroWalkPaths(gender: 'boy' | 'girl'): readonly string[] {
  const prefix = gender === 'girl' ? 'hero_girl_v2' : 'hero_boy_v2';
  return [
    `./assets/v2/overworld/${prefix}_f_idle.png`,
    `./assets/v2/overworld/${prefix}_f_step1.png`,
    `./assets/v2/overworld/${prefix}_f_step2.png`,
    `./assets/v2/overworld/${prefix}_b_idle.png`,
    `./assets/v2/overworld/${prefix}_b_step1.png`,
  ];
}

export function getNpcAssetPath(npcKey: NpcKey): string {
  if (npcKey === 'xiaowu') {
    return './assets/v2/overworld/npc_xiaowu_v2.png';
  }
  return `./assets/npcs/${npcKey}.png`;
}

/**
 * Tier 1 & 2: Prewarm the exact minimal texture bundle required by `mapId`
 * into PixiJS GPU texture cache before revealing the stage.
 */
export async function prewarmOverworldScene(
  mapId: MapId,
  gender: 'boy' | 'girl',
  followSpeciesId: string,
): Promise<void> {
  const mapDef = MAPS[mapId];
  if (!mapDef) return;

  const paths = new Set<string>([
    mapDef.bgImage,
    ...getHeroWalkPaths(gender),
    getSpriteAssetPath(followSpeciesId),
    './assets/v2/overworld/portal_ring.png',
    './assets/v2/loading/loading_spark_star.png',
  ]);

  for (const npc of mapDef.npcs) {
    paths.add(getNpcAssetPath(npc.npcKey));
  }
  for (const ws of mapDef.wildSpawns) {
    paths.add(getSpriteAssetPath(ws.speciesId));
  }
  if (mapDef.displaySprites) {
    for (const ds of mapDef.displaySprites) {
      paths.add(getSpriteAssetPath(ds.speciesId, Boolean(ds.isShiny)));
    }
  }

  const rigPromises: Array<Promise<void>> = [];
  const heroRig = getHeroRigManifestPath(gender);
  if (heroRig) rigPromises.push(prewarmRig2D(heroRig));
  const petRig = getSpeciesRigManifestPath(followSpeciesId);
  if (petRig) rigPromises.push(prewarmRig2D(petRig));

  await Promise.all([...Array.from(paths, (p) => loadV2Texture(p)), ...rigPromises]);
}

/**
 * Tier 3: Quietly warm the World Map scroll + 13 landmarks and adjacent portal
 * map vistas during browser idle time so navigation feels instantaneous.
 */
export function scheduleIdleWorldPrefetch(
  currentMapId: MapId,
  gender: 'boy' | 'girl',
): () => void {
  let cancelled = false;
  let timerId: number | null = null;
  let idleId: number | null = null;

  const runPrefetch = async (): Promise<void> => {
    if (cancelled) return;
    // 1. Warm the World Map scroll + 13 landmarks so tapping the Compass is instant
    await prewarmWorldMapTextures(gender);
    if (cancelled) return;

    // 2. Warm direct portal neighbor map vistas one-by-one without hogging bandwidth
    const mapDef = MAPS[currentMapId];
    if (!mapDef) return;
    const neighborIds = Array.from(new Set(mapDef.portals.map((p) => p.targetMap)));
    for (const nextId of neighborIds) {
      if (cancelled) return;
      const nextMap = MAPS[nextId];
      if (nextMap) {
        await loadV2Texture(nextMap.bgImage);
      }
    }
  };

  const w = window as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };

  timerId = window.setTimeout(() => {
    if (cancelled) return;
    if (typeof w.requestIdleCallback === 'function') {
      idleId = w.requestIdleCallback(() => void runPrefetch(), { timeout: 2400 });
    } else {
      void runPrefetch();
    }
  }, 650);

  return () => {
    cancelled = true;
    if (timerId !== null) window.clearTimeout(timerId);
    if (idleId !== null && typeof w.cancelIdleCallback === 'function') {
      w.cancelIdleCallback(idleId);
    }
  };
}
