/**
 * Pure domain projection for V2 1.1 World Map (`world_map`).
 *
 * Reads ONLY from read-only `src/data/world.ts` (zero V1 UI imports).
 * Maps the 13 playable `showOnWorldMap` destinations to crisp short display
 * labels, landmark art keys, calibrated island coordinates (1280×720 stage),
 * progressive-disclosure status summaries, and inter-island route edges.
 */

import { ALL_GYMS, MAPS } from '../../data/world.ts';
import type { MapDef, MapId } from '../../data/types.ts';

export interface WorldMapLandmarkSpec {
  id: MapId;
  shortName: string;
  fullName: string;
  subtitle: string;
  category: MapDef['worldMapCategory'];
  /** Target pixel position of landmark base on the 1280×720 scroll stage. */
  x: number;
  y: number;
  /** Target display width in logical pixels (harmonized across the archipelago). */
  displayWidth: number;
  /** Asset path relative to public root. */
  assetPath: string;
  /** Concise single-line status summary for the clicked popover (progressive disclosure). */
  wildLevelRange: string | null;
  shinyBoost: boolean;
  gymBadgeId: string | null;
  gymBadgeName: string | null;
  utilityHint: string | null;
}

export interface WorldMapRouteEdge {
  from: MapId;
  to: MapId;
  /** Optional quadratic bezier control point to follow coastline & valleys gracefully. */
  cx?: number;
  cy?: number;
  kind: 'main' | 'branch';
}

interface LandmarkLayoutEntry {
  id: MapId;
  shortName: string;
  x: number;
  y: number;
  displayWidth: number;
  utilityHint?: string;
}

/**
 * Hand-tuned coordinates aligned to the Quwan Archipelago terrain geography
 * inside the 1280×720 torn-edge nautical parchment scroll.
 */
const LANDMARK_LAYOUT: readonly LandmarkLayoutEntry[] = [
  { id: 'home', shortName: '源深镇', x: 324, y: 626, displayWidth: 104, utilityHint: '我的小屋 · 恢复体力与工坊' },
  { id: 'manor', shortName: '精灵庄园', x: 218, y: 492, displayWidth: 96, utilityHint: '每日召唤阵 · 果园 · 厨房' },
  { id: 'route11', shortName: '11号公路', x: 396, y: 506, displayWidth: 78 },
  { id: 'shanbei', shortName: '扇贝镇', x: 254, y: 378, displayWidth: 118 },
  { id: 'lanxing', shortName: '蓝星镇', x: 556, y: 486, displayWidth: 120 },
  { id: 'qijie', shortName: '七节镇', x: 846, y: 444, displayWidth: 120 },
  { id: 'eco_bamboo', shortName: '生态区一', x: 626, y: 360, displayWidth: 104 },
  { id: 'chunlei', shortName: '春雷市', x: 756, y: 268, displayWidth: 124 },
  { id: 'route15', shortName: '15号公路', x: 530, y: 262, displayWidth: 100, utilityHint: '露天温泉 · 泡汤领经验' },
  { id: 'gym_steel', shortName: '赛番市', x: 316, y: 234, displayWidth: 116 },
  { id: 'eco_ice', shortName: '生态区二', x: 528, y: 134, displayWidth: 114 },
  { id: 'shenshou', shortName: '神兽领域', x: 978, y: 174, displayWidth: 134, utilityHint: '天空雪峰 · 传说精灵守望' },
  { id: 'battle_center', shortName: '对战中心', x: 1038, y: 492, displayWidth: 130, utilityHint: '五大竞技教官 · 零体力消耗' },
];

export const WORLD_MAP_ROUTES: readonly WorldMapRouteEdge[] = [
  { from: 'manor', to: 'home', cx: 248, cy: 572, kind: 'branch' },
  { from: 'home', to: 'route11', cx: 362, cy: 586, kind: 'main' },
  { from: 'route11', to: 'shanbei', cx: 326, cy: 448, kind: 'main' },
  { from: 'shanbei', to: 'lanxing', cx: 404, cy: 454, kind: 'main' },
  { from: 'lanxing', to: 'qijie', cx: 706, cy: 492, kind: 'main' },
  { from: 'lanxing', to: 'eco_bamboo', cx: 590, cy: 422, kind: 'branch' },
  { from: 'eco_bamboo', to: 'chunlei', cx: 694, cy: 312, kind: 'branch' },
  { from: 'qijie', to: 'chunlei', cx: 822, cy: 356, kind: 'main' },
  { from: 'chunlei', to: 'route15', cx: 644, cy: 256, kind: 'main' },
  { from: 'route15', to: 'gym_steel', cx: 424, cy: 248, kind: 'main' },
  { from: 'route15', to: 'eco_ice', cx: 520, cy: 196, kind: 'main' },
  { from: 'eco_ice', to: 'shenshou', cx: 760, cy: 122, kind: 'main' },
  { from: 'qijie', to: 'battle_center', cx: 952, cy: 478, kind: 'branch' },
];

const TOWN_TO_PRIMARY_GYM_ID: Partial<Record<MapId, string>> = {
  shanbei: 'gym_victory',
  lanxing: 'gym_flame',
  qijie: 'gym_earth',
  chunlei: 'gym_forest',
  gym_steel: 'gym_steel',
};

function computeWildRange(map: MapDef): string | null {
  if (!map.wildSpawns || map.wildSpawns.length === 0) return null;
  let minLv = 999;
  let maxLv = 0;
  for (const sp of map.wildSpawns) {
    if (sp.minLevel < minLv) minLv = sp.minLevel;
    if (sp.maxLevel > maxLv) maxLv = sp.maxLevel;
  }
  if (minLv > maxLv) return null;
  return `Lv.${minLv}–${maxLv}`;
}

function cleanPopoverSubtitle(shortName: string, rawSubtitle: string): string {
  const trimmed = rawSubtitle.trim();
  if (!trimmed) return '';
  // Strip redundant leading server-code + city name (e.g. "0005 春雷市 · 东方古风 × 偶像霓虹")
  const stripped = trimmed
    .replace(/^\d{4}\s*/, '')
    .replace(new RegExp(`^${shortName}(?:道馆)?\\s*[·•\\-—:：]\\s*`), '')
    .trim();
  return stripped || trimmed;
}

export const WORLD_MAP_LANDMARKS: readonly WorldMapLandmarkSpec[] = LANDMARK_LAYOUT.map((entry) => {
  const def = MAPS[entry.id];
  const gymId = TOWN_TO_PRIMARY_GYM_ID[entry.id];
  const gym = gymId ? ALL_GYMS.find((g) => g.id === gymId) : undefined;
  return {
    id: entry.id,
    shortName: entry.shortName,
    fullName: def?.name ?? entry.shortName,
    subtitle: cleanPopoverSubtitle(entry.shortName, def?.subtitle ?? ''),
    category: def?.worldMapCategory ?? 'town',
    x: entry.x,
    y: entry.y,
    displayWidth: entry.displayWidth,
    assetPath: `./assets/v2/world-map/landmarks/${entry.id}.png`,
    wildLevelRange: def ? computeWildRange(def) : null,
    shinyBoost: def?.worldMapCategory === 'eco',
    gymBadgeId: gym?.badgeId ?? null,
    gymBadgeName: gym?.badgeName ?? null,
    utilityHint: entry.utilityHint ?? null,
  };
});

export const WORLD_MAP_LANDMARK_BY_ID: Record<string, WorldMapLandmarkSpec> = Object.fromEntries(
  WORLD_MAP_LANDMARKS.map((lm) => [lm.id, lm]),
);

/** Resolve a single concise progressive-disclosure status line for a clicked landmark. */
export function getLandmarkConciseStatus(
  lm: WorldMapLandmarkSpec,
  ownedBadges: readonly string[],
): { label: string; tone: 'badge-done' | 'badge-open' | 'eco' | 'wild' | 'utility' } {
  if (lm.gymBadgeId && lm.gymBadgeName) {
    const won = ownedBadges.includes(lm.gymBadgeId);
    return {
      label: won ? `${lm.gymBadgeName} · 已获得` : `${lm.gymBadgeName} · 待挑战`,
      tone: won ? 'badge-done' : 'badge-open',
    };
  }
  if (lm.shinyBoost && lm.wildLevelRange) {
    return { label: `野生 ${lm.wildLevelRange} · 异色概率提升`, tone: 'eco' };
  }
  if (lm.utilityHint) {
    return { label: lm.utilityHint, tone: 'utility' };
  }
  if (lm.wildLevelRange) {
    return { label: `野生精灵 ${lm.wildLevelRange}`, tone: 'wild' };
  }
  return { label: '趣丸岛探索地标', tone: 'utility' };
}
