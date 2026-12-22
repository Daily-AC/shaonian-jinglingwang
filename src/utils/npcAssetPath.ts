import type { NpcKey } from '../data/types.ts';

/**
 * Single source of truth for NPC sprite paths across Overworld (`WorldStage`),
 * Dialogue (`DialogueTheaterV2`), Tutorial (`TutorialSpotlight`), Battle (`BattleStage`),
 * Preloader (`assetPreloader`), and V2 runtime (`scenePrewarmer`).
 */
const V2_NPC_ASSET_MAP: Readonly<Record<string, string>> = {
  xiaowu: './assets/v2/overworld/npc_xiaowu_v2.png',
  jenny: './assets/v2/overworld/npc_jenny_v2.png',
};

export function getNpcAssetPath(npcKey: NpcKey | string): string {
  const key = String(npcKey).trim();
  return V2_NPC_ASSET_MAP[key] ?? `./assets/npcs/${key}.png`;
}

export function isV2OverworldNpcSprite(canonicalPath: string): boolean {
  return canonicalPath.startsWith('./assets/v2/overworld/npc_');
}
