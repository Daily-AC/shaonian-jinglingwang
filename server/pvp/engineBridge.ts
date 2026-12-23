/**
 * Server-side typed bridge to `src/engine/core.ts` and `src/data/*`.
 *
 * Reuses the exact pure battle formulas from `src/engine/core.ts` with zero duplication
 * via direct static imports so `tsc -p tsconfig.server.json` emits a self-contained
 * `dist-server/` bundle (including `dist-server/src/engine/core.js`).
 */

export {
  getTypeEffectiveness,
  isImmuneToStatus,
  STATUS_META,
  WEATHER_META,
} from '../../src/data/typeChart.ts';

export {
  MAX_LEVEL,
  MAX_PARTY_SIZE,
  createDefaultStages,
  getStatStageMult,
  applyStatStage,
  calcCrownGrade,
  getTotalEvs,
  calcStats,
  getUnlockedSkillsAtLevel,
  createSpriteInstance,
  getWeatherTypeMult,
  calcDamage,
  getEffectiveSpeed,
  resolveTurnOrder,
  calcEndOfTurnStatus,
  checkPreActionStatus,
  pickAiSkill,
  type CalcDamageOptions,
  type CreateSpriteOptions,
} from '../../src/engine/core.ts';

export { SPECIES, PLAYABLE_SPECIES as ALL_SPECIES, getSpecies } from '../../src/data/sprites.ts';
export { SKILLS, ALL_SKILLS, getSkill, STRUGGLE_SKILL, STRUGGLE_SKILL_ID } from '../../src/data/skills.ts';
export { NATURES, getNature, CHARMS_BY_ID } from '../../src/data/world.ts';
