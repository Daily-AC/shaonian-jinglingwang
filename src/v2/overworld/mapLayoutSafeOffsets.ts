/**
 * Single Source of Truth for V2 Overworld HUD Safe-Zone Geometry & Per-Map Visual Anchors.
 *
 * Shared between `overworldStage.ts` (runtime rendering), `OverworldV2.tsx` (indoor quest
 * auto-collapse), and `scripts/verify-v2-hud-safezone.mjs` (CI gate inside `npm run verify:v2`).
 * Keeps `src/data/world.ts` strictly read-only while guaranteeing 0 HUD overlap across
 * ALL 15 maps at both 16:9 (`1280×720`, insetX=0) and 16:10 (`1440×900`, insetX=64).
 */

export interface LogicOffset {
  readonly dx: number;
  readonly dy: number;
}

/**
 * Compact indoor challenge/facility halls where the horizontal main-quest banner
 * auto-collapses into the standalone Story Scroll button so upper-platform NPCs stay unobstructed.
 */
export const INDOOR_COMPACT_HUD_MAPS: ReadonlySet<string> = new Set([
  'battle_center',
  'gym_victory',
  'gym_forest',
  'gym_steel',
]);

/** Subtle perspective height scale for upper-tier NPCs inside wide balcony halls */
export const MAP_NPC_SCALE_OVERRIDES: Readonly<Record<string, number>> = {
  battle_center: 0.86,
};

/** Minimal V2 visual placement nudges in logical 960×560 coordinates (`world.ts` stays untouched) */
export const V2_NPC_LOGIC_OFFSETS: Readonly<Record<string, LogicOffset>> = {
  // Lower Mark & symmetric Jenny gently forward onto the inner rim of Battle Center's balcony
  'battle_center:npc_mark': { dx: 10, dy: 20 },
  'battle_center:npc_jenny': { dx: -10, dy: 20 },
};

export const V2_PORTAL_LOGIC_OFFSETS: Readonly<Record<string, LogicOffset>> = {
  // Keep Manor's home return portal comfortably above Bottom-Left Chat Bar
  'manor:home': { dx: 0, dy: -56 },
};

export const V2_SPOT_LOGIC_OFFSETS: Readonly<Record<string, LogicOffset>> = {
  // Center Bobo Bear Bed badge cleanly on the left blue bear bed away from Xiaowu's 2-line nameplate
  'home:egg_home_bed': { dx: -48, dy: -16 },
  // Lift Pink Retro Car badge cleanly above the windshield so it never covers the car front
  'shanbei:egg_sb_pink_car': { dx: 0, dy: -26 },
  // Give Lanxing Circus stage badge crisp breathing room right of the 16:10 Top-Left Avatar Bar
  'lanxing:egg_lx_circus': { dx: 34, dy: 28 },
};

export function getNpcSafeScale(mapId: string): number {
  return MAP_NPC_SCALE_OVERRIDES[mapId] ?? 1;
}

export function getNpcLogicOffset(mapId: string, npcId: string): LogicOffset {
  return V2_NPC_LOGIC_OFFSETS[`${mapId}:${npcId}`] ?? { dx: 0, dy: 0 };
}

export function getPortalLogicOffset(mapId: string, targetMap: string): LogicOffset {
  return V2_PORTAL_LOGIC_OFFSETS[`${mapId}:${targetMap}`] ?? { dx: 0, dy: 0 };
}

export function getSpotLogicOffset(mapId: string, spotId: string): LogicOffset {
  return V2_SPOT_LOGIC_OFFSETS[`${mapId}:${spotId}`] ?? { dx: 0, dy: 0 };
}
