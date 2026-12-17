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
import { ISLAND_IDS } from '../../data/exp1Assets.ts';
import type { MapId, NpcKey } from '../../data/types.ts';
import { MAPS } from '../../data/world.ts';
import { prewarmWorldMapTextures } from '../screens/worldMapStage.ts';
import { loadV2Texture } from './pixiApp.ts';
import { loadRig2DManifest } from './rig2d.ts';

const HERO_RIG_MANIFESTS: Readonly<Record<string, string>> = {
  boy: './assets/v2/rigs/hero_boy/rig.json',
};

const SPECIES_RIG_MANIFESTS: Readonly<Record<string, string>> = {
  huobaotu: './assets/v2/rigs/huobaotu/rig.json',
};

const warmSceneKeys = new Set<string>();

function sceneWarmKey(mapId: MapId, gender: 'boy' | 'girl', followSpeciesId: string): string {
  return `${mapId}:${gender}:${followSpeciesId}`;
}

export function isOverworldSceneWarm(
  mapId: MapId,
  gender: 'boy' | 'girl',
  followSpeciesId: string,
): boolean {
  return warmSceneKeys.has(sceneWarmKey(mapId, gender, followSpeciesId));
}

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
  if (npcKey === 'jenny') {
    return './assets/v2/overworld/npc_jenny_v2.png';
  }
  return `./assets/npcs/${npcKey}.png`;
}

/** Shared global interactive spot affordance & reward icons prewarmed once for all 15 maps */
export const OVERWORLD_SHARED_BADGE_PATHS: readonly string[] = [
  './assets/v2/overworld/spot_heal.png',
  './assets/v2/overworld/spot_workshop.png',
  './assets/v2/overworld/spot_wardrobe.png',
  './assets/v2/overworld/spot_summon.png',
  './assets/v2/overworld/spot_play.png',
  './assets/v2/overworld/spot_explore.png',
  './assets/v2/overworld/icon_pearl_reward.png',
] as const;

/**
 * Tier 1 & 2: Prewarm the exact minimal texture + Rig2D bundle required by `mapId`
 * into PixiJS GPU texture cache before revealing the stage, reporting real progress.
 */
export async function prewarmOverworldScene(
  mapId: MapId,
  gender: 'boy' | 'girl',
  followSpeciesId: string,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const mapDef = MAPS[mapId];
  if (!mapDef) return;

  const paths = new Set<string>([
    mapDef.bgImage,
    ...getHeroWalkPaths(gender),
    getSpriteAssetPath(followSpeciesId),
    './assets/v2/overworld/portal_ring.png',
    './assets/v2/loading/loading_spark_star.png',
    ...OVERWORLD_SHARED_BADGE_PATHS,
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

  // Expand Rig2D part textures into the same tracked asset pool for accurate progress!
  const heroRigPath = getHeroRigManifestPath(gender);
  const petRigPath = getSpeciesRigManifestPath(followSpeciesId);
  const [heroManifest, petManifest] = await Promise.all([
    heroRigPath ? loadRig2DManifest(heroRigPath) : Promise.resolve(null),
    petRigPath ? loadRig2DManifest(petRigPath) : Promise.resolve(null),
  ]);
  if (heroManifest) {
    for (const p of heroManifest.parts) paths.add(p.path);
  }
  if (petManifest) {
    for (const p of petManifest.parts) paths.add(p.path);
  }

  const list = Array.from(paths);
  const total = list.length;
  let done = 0;
  onProgress?.(0, total);

  await Promise.all(
    list.map(async (p) => {
      await loadV2Texture(p);
      done += 1;
      onProgress?.(done, total);
    }),
  );

  warmSceneKeys.add(sceneWarmKey(mapId, gender, followSpeciesId));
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
      if (nextMap && !ISLAND_IDS.some(id => id === nextId)) {
        await loadV2Texture(nextMap.bgImage);
      }
    }
  };

  const w = window as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };

  const timerId = window.setTimeout(() => {
    if (cancelled) return;
    if (typeof w.requestIdleCallback === 'function') {
      idleId = w.requestIdleCallback(() => void runPrefetch(), { timeout: 2400 });
    } else {
      void runPrefetch();
    }
  }, 650);

  return () => {
    cancelled = true;
    window.clearTimeout(timerId);
    if (idleId !== null && typeof w.cancelIdleCallback === 'function') {
      w.cancelIdleCallback(idleId);
    }
  };
}
