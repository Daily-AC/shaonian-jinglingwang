import type { SpriteInstance } from '../../data/types.ts';
import { COSTUMES_BY_ID } from '../../data/world.ts';
import { calcPetCp, getTotalEvs } from '../../engine/core.ts';

export interface PetCpBreakdown {
  totalCp: number;
  baseAbilityCp: number;
  evCp: number;
  crownGrade: number;
  crownCp: number;
  isShiny: boolean;
  shinyCp: number;
  crownAndShinyCp: number;
  costumeName: string | null;
  costumeBonusLabel: string | null;
  costumeDeltaCp: number;
  equippedCharmCount: number;
  charmDeltaCp: number;
  isMale: boolean;
  genderDeltaCp: number;
}

/**
 * Pure presentation breakdown of a single pet's combat power (`calcPetCp`).
 * Strictly delegates to `calcPetCp` / `getTotalEvs` so the sum
 * `baseAbilityCp + evCp + crownAndShinyCp + costumeDeltaCp === totalCp` holds identically.
 */
export function computePetCpBreakdown(
  pet: SpriteInstance,
  equippedCostumeId?: string | null,
): PetCpBreakdown {
  const costume = equippedCostumeId ? COSTUMES_BY_ID[equippedCostumeId] : undefined;
  const costumeBonus = costume?.bonus;
  const totalCp = calcPetCp(pet, costumeBonus);
  const cpBareCostume = calcPetCp(pet, undefined);
  const evCp = getTotalEvs(pet.evs);
  const crownCp = pet.crownGrade * 28;
  const isShiny = Boolean(pet.isShiny);
  const shinyCp = isShiny ? 65 : 0;
  const crownAndShinyCp = crownCp + shinyCp;
  const costumeDeltaCp = totalCp - cpBareCostume;
  const baseAbilityCp = cpBareCostume - evCp - crownAndShinyCp;

  const equippedCharmCount = pet.charms.filter(Boolean).length;
  const charmDeltaCp =
    equippedCharmCount > 0 ? cpBareCostume - calcPetCp({ ...pet, charms: [] }, undefined) : 0;

  const isMale = pet.gender === 'M';
  const genderDeltaCp = isMale
    ? totalCp - calcPetCp({ ...pet, gender: 'F' }, costumeBonus)
    : 0;

  return {
    totalCp,
    baseAbilityCp,
    evCp,
    crownGrade: pet.crownGrade,
    crownCp,
    isShiny,
    shinyCp,
    crownAndShinyCp,
    costumeName: costume?.name ?? null,
    costumeBonusLabel: costume?.bonusLabel ?? null,
    costumeDeltaCp,
    equippedCharmCount,
    charmDeltaCp,
    isMale,
    genderDeltaCp,
  };
}
