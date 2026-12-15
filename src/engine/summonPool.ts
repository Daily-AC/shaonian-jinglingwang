import { SPECIES } from '../data/sprites.ts';
import { V3_ROUTE_ENCOUNTER_POOLS } from '../data/spritesV3Imported.ts';

// Use the same species eligibility on the island and in the transaction.
export function buildSummonPoolForLevel(level: number): string[] {
  const lv1 = V3_ROUTE_ENCOUNTER_POOLS.manor_summon_lv1 ?? [];
  const lv2 = V3_ROUTE_ENCOUNTER_POOLS.manor_summon_lv2 ?? [];
  const lv3 = V3_ROUTE_ENCOUNTER_POOLS.manor_summon_lv3 ?? [];
  const legend = V3_ROUTE_ENCOUNTER_POOLS.manor_summon_legend ?? [];
  const raw =
    level >= 4
      ? [...lv1, ...lv2, ...lv3, ...legend]
      : level >= 3
        ? [...lv1, ...lv2, ...lv3, ...legend.slice(0, 4)]
        : level >= 2
          ? [...lv1, ...lv2]
          : [...lv1, ...lv2.slice(0, 6)];
  const unique = Array.from(new Set(raw)).filter((id) => Boolean(SPECIES[id]));
  return unique.length > 0 ? unique : ['xiaoxiaoya', 'dukuoyu', 'akuyao', 'dianmiemie'];
}

export function missingBronzeSpecies(caughtSpecies: readonly string[]): string[] {
  const caught = new Set(caughtSpecies);
  return [...new Set(V3_ROUTE_ENCOUNTER_POOLS.manor_summon_lv1 ?? [])].filter(
    id => SPECIES[id]?.starTier.metal === 'bronze' && !caught.has(id),
  );
}
