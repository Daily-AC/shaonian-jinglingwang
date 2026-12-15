import type { StatStages } from '../data/types.ts';
import { getHurtSpriteAssetPath, getSpecies, SHINY_HURT_SPRITE_IDS } from '../data/sprites.ts';
import { createDefaultStages } from './core.ts';

/** Rebuild on each entry. This is an opening bonus, not a permanent stat change. */
export function startingPlayerStages(blessing = 0, excluded = false): StatStages {
  const bonus = excluded ? 0 : Math.min(6, Math.max(0, blessing));
  return { ...createDefaultStages(), atk: bonus, spatk: bonus };
}

/** Keep the dedicated shiny palette even when no matching injured pose exists. */
export function getBattleHurtPath(speciesId: string, shiny: boolean): string | null {
  if (shiny && !SHINY_HURT_SPRITE_IDS.has(getSpecies(speciesId).spriteKey)) return null;
  return getHurtSpriteAssetPath(speciesId, shiny);
}

const BATTLE_SPEED_PREFERENCE = 'snjlw_battle_speed_v1';
let sessionSpeed: 1 | 2 | undefined;

export function initialBattleSpeed(): 1 | 2 {
  if (sessionSpeed !== undefined) return sessionSpeed;
  try {
    return window.localStorage.getItem(BATTLE_SPEED_PREFERENCE) === '2' ? 2 : 1;
  } catch {
    return 1;
  }
}

export function rememberBattleSpeed(speed: 1 | 2): void {
  sessionSpeed = speed;
  try {
    window.localStorage.setItem(BATTLE_SPEED_PREFERENCE, String(speed));
  } catch {
    // The page still remembers the choice when storage is blocked or full.
  }
}
