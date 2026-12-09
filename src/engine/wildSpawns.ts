import type { WildSpawnDef } from '../data/types.ts';

/**
 * Weighted sampling without replacement from a map's wild spawn pool.
 * Guaranteed species (e.g. `['mianmianqiu']` on `route11`) are placed first in
 * slot order before weighted draws fill the remaining slots.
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
  if (spawns.length === 0) return null;
  const notVisible = spawns.filter((s) => !visibleSpeciesIds.has(s.speciesId));
  const freshPool = defeatedSpeciesId
    ? notVisible.filter((s) => s.speciesId !== defeatedSpeciesId)
    : notVisible;
  const pool = freshPool.length > 0 ? freshPool : notVisible.length > 0 ? notVisible : spawns;
  return sampleWeightedWildSpawns(pool, 1, rng)[0] ?? null;
}
