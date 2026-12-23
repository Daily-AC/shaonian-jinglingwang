/**
 * Pure domain projection for V2 1.1 World Map (`world_map`).
 *
 * Reads ONLY from read-only `src/data/world.ts` (zero V1 UI imports).
 * Maps the 13 playable `showOnWorldMap` destinations to crisp short display
 * labels, landmark art keys, calibrated island coordinates (1280×720 stage),
 * real scenery preview thumbnails, gym leader portraits, and featured local sprites.
 */

import { SHANBEI_SCENE } from '../../data/scenery.ts';
import { ALL_GYMS, MAPS } from '../../data/world.ts';
import type { MapDef, MapId } from '../../data/types.ts';
import { getNpcAssetPath } from '../../utils/npcAssetPath.ts';

export interface WorldMapFeaturedVisual {
  label: string;
  imgPath: string;
}

export interface WorldMapGymLeaderMeta {
  name: string;
  portraitPath: string;
  badgeId: string;
  badgeName: string;
  badgeColor: string;
  recommendedLevel: number;
}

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
  /** Landmark cutout PNG relative to public root. */
  assetPath: string;
  /** Real illustrated in-game scenery preview image for the destination card header. */
  sceneryPath: string;
  /** Concise wild level range if wild sprites spawn here. */
  wildLevelRange: string | null;
  shinyBoost: boolean;
  gymLeader: WorldMapGymLeaderMeta | null;
  /** Optional dedicated interior gym map ID reachable directly from this town card. */
  gymMapId: MapId | null;
  utilityHint: string | null;
  /** Up to 3 iconic local sprites / NPCs showcased visually on the travel-note card. */
  featuredVisuals: readonly WorldMapFeaturedVisual[];
}

interface LandmarkLayoutEntry {
  id: MapId;
  shortName: string;
  x: number;
  y: number;
  displayWidth: number;
  subtitleOverride?: string;
  utilityHint?: string;
  featuredVisuals: readonly WorldMapFeaturedVisual[];
}

/**
 * Hand-tuned coordinates aligned to the Quwan Archipelago terrain clearings
 * inside the 1280×720 torn-edge nautical parchment scroll.
 */
const LANDMARK_LAYOUT: readonly LandmarkLayoutEntry[] = [
  {
    id: 'home',
    shortName: '源深镇',
    x: 324,
    y: 626,
    displayWidth: 104,
    utilityHint: '我的小屋 · 恢复体力与养成工坊',
    featuredVisuals: [
      { label: '幼芽鹿', imgPath: './assets/sprites/youyalu.png' },
      { label: '火芯兔', imgPath: './assets/sprites/huoxintu.png' },
      { label: '波波熊', imgPath: './assets/sprites/boboxiong.png' },
    ],
  },
  {
    id: 'manor',
    shortName: '精灵庄园',
    x: 218,
    y: 492,
    displayWidth: 96,
    subtitleOverride: '晨露果园与精灵伙伴的温馨家园',
    utilityHint: '每日免费召唤阵 · 果园 · 厨房',
    featuredVisuals: [
      { label: '小武', imgPath: './assets/v2/overworld/npc_xiaowu_v2.png' },
      { label: '棉棉球', imgPath: './assets/sprites/mianmianqiu.png' },
      { label: '暖鹦鹉', imgPath: './assets/sprites/nuanyingwu.png' },
    ],
  },
  {
    id: 'route11',
    shortName: '11号公路',
    x: 396,
    y: 506,
    displayWidth: 78,
    featuredVisuals: [
      { label: '小顺', imgPath: './assets/sprites/xiaoshun.png' },
      { label: '棉棉球', imgPath: './assets/sprites/mianmianqiu.png' },
      { label: '波波', imgPath: './assets/sprites/bobo.png' },
    ],
  },
  {
    id: 'shanbei',
    shortName: '扇贝镇',
    x: 254,
    y: 378,
    displayWidth: 118,
    featuredVisuals: [
      { label: '狒狒头领', imgPath: './assets/sprites/feifeitouling.png' },
      { label: '暖鹦鹉', imgPath: './assets/sprites/nuanyingwu.png' },
    ],
  },
  {
    id: 'lanxing',
    shortName: '蓝星镇',
    x: 556,
    y: 486,
    displayWidth: 120,
    featuredVisuals: [
      { label: '卷卷猫', imgPath: './assets/sprites/juanjuanmao.png' },
      { label: '南瓜娃娃', imgPath: './assets/sprites/nanguawawa.png' },
    ],
  },
  {
    id: 'qijie',
    shortName: '七节镇',
    x: 846,
    y: 444,
    displayWidth: 120,
    featuredVisuals: [
      { label: '坚甲兽', imgPath: './assets/sprites/jianjiashou.png' },
      { label: '提丰', imgPath: './assets/sprites/tifeng.png' },
    ],
  },
  {
    id: 'eco_bamboo',
    shortName: '生态区一',
    x: 626,
    y: 360,
    displayWidth: 104,
    subtitleOverride: '翠竹清风深处的格斗精灵秘境',
    featuredVisuals: [
      { label: '蛮斗熊猫', imgPath: './assets/sprites/mandouxiongmao.png' },
      { label: '好斗熊', imgPath: './assets/sprites/haodouxiong.png' },
      { label: '武士螳螂', imgPath: './assets/sprites/wushitanglang.png' },
    ],
  },
  {
    id: 'chunlei',
    shortName: '春雷市',
    x: 756,
    y: 268,
    displayWidth: 124,
    featuredVisuals: [
      { label: '奈奈花', imgPath: './assets/sprites/nainaihua.png' },
      { label: '闪电猎犬', imgPath: './assets/sprites/shandianliequan.png' },
    ],
  },
  {
    id: 'route15',
    shortName: '15号公路',
    x: 530,
    y: 262,
    displayWidth: 100,
    utilityHint: '露天温泉 · 泡汤持续领经验',
    featuredVisuals: [
      { label: '温泉小黄鸭', imgPath: './assets/npcs/yellow_duck.png' },
      { label: '顺毛犬', imgPath: './assets/sprites/shunmaoquan.png' },
      { label: '蜗狸', imgPath: './assets/sprites/woli.png' },
    ],
  },
  {
    id: 'gym_steel',
    shortName: '钢烈道馆',
    subtitleOverride: '第 5 馆 · 通往环岛巡礼',
    x: 316,
    y: 234,
    displayWidth: 116,
    featuredVisuals: [
      { label: '磁力巨蟹', imgPath: './assets/sprites/cilijuxie.png' },
      { label: '机巧魔灵', imgPath: './assets/sprites/jiqiaomoling.png' },
    ],
  },
  {
    id: 'eco_ice',
    shortName: '生态区二',
    x: 528,
    y: 134,
    displayWidth: 114,
    subtitleOverride: '冰晶雪洞深处的极寒精灵秘境',
    featuredVisuals: [
      { label: '可乐冰', imgPath: './assets/sprites/kelebing.png' },
      { label: '可乐', imgPath: './assets/sprites/kele.png' },
      { label: '水月狐', imgPath: './assets/sprites/shuiyuehu.png' },
    ],
  },
  {
    id: 'shenshou',
    shortName: '神兽领域',
    x: 978,
    y: 174,
    displayWidth: 134,
    subtitleOverride: '云海之巅 · 天空霸主夏鲁鲁守望之地',
    utilityHint: '传说神兽挑战祭坛',
    featuredVisuals: [
      { label: '夏鲁鲁', imgPath: './assets/sprites/xialulu.png' },
      { label: '裂魂兽', imgPath: './assets/sprites/liehunshou.png' },
      { label: '火瀑兽', imgPath: './assets/sprites/huopushou.png' },
    ],
  },
  {
    id: 'battle_center',
    shortName: '对战中心',
    x: 1038,
    y: 492,
    displayWidth: 130,
    subtitleOverride: '策略 / 镜像 / 乱斗 / 闯塔 / 王者之战',
    utilityHint: '五大竞技教官 · 零体力消耗',
    featuredVisuals: [
      { label: '罗克', imgPath: './assets/npcs/rock.png' },
      { label: '马克', imgPath: './assets/npcs/mark.png' },
      { label: '珍妮', imgPath: './assets/v2/overworld/npc_jenny_v2.png' },
    ],
  },
];

const TOWN_TO_GYM_INTERIOR_MAP: Partial<Record<MapId, MapId>> = {
  shanbei: 'gym_victory',
  chunlei: 'gym_forest',
};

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
    fullName: entry.id === 'gym_steel' ? entry.shortName : def?.name ?? entry.shortName,
    subtitle: entry.subtitleOverride ?? cleanPopoverSubtitle(entry.shortName, def?.subtitle ?? ''),
    category: def?.worldMapCategory ?? 'town',
    x: entry.x,
    y: entry.y,
    displayWidth: entry.displayWidth,
    assetPath: `./assets/v2/world-map/landmarks/${entry.id}.png`,
    sceneryPath: def?.bgImage ?? SHANBEI_SCENE,
    wildLevelRange: def ? computeWildRange(def) : null,
    shinyBoost: def?.worldMapCategory === 'eco',
    gymLeader: gym
      ? {
          name: gym.leaderName,
          portraitPath: getNpcAssetPath(gym.npcKey),
          badgeId: gym.badgeId,
          badgeName: gym.badgeName,
          badgeColor: gym.badgeColor,
          recommendedLevel: gym.recommendedLevel,
        }
      : null,
    gymMapId: TOWN_TO_GYM_INTERIOR_MAP[entry.id] ?? null,
    utilityHint: entry.utilityHint ?? null,
    featuredVisuals: entry.featuredVisuals,
  };
});

export const WORLD_MAP_LANDMARK_BY_ID: Record<string, WorldMapLandmarkSpec> = Object.fromEntries(
  WORLD_MAP_LANDMARKS.map((lm) => [lm.id, lm]),
);

/** Resolve concise visual tag label for a destination card. */
export function getLandmarkConciseStatus(
  lm: WorldMapLandmarkSpec,
  ownedBadges: readonly string[],
): { label: string; tone: 'badge-done' | 'badge-open' | 'eco' | 'wild' | 'utility' } {
  if (lm.gymLeader) {
    const won = ownedBadges.includes(lm.gymLeader.badgeId);
    return {
      label: won
        ? `${lm.gymLeader.badgeName} · 已获得`
        : `${lm.gymLeader.badgeName} · 推荐 Lv.${lm.gymLeader.recommendedLevel}`,
      tone: won ? 'badge-done' : 'badge-open',
    };
  }
  if (lm.shinyBoost && lm.wildLevelRange) {
    return { label: `异色概率 UP · ${lm.wildLevelRange}`, tone: 'eco' };
  }
  if (lm.utilityHint) {
    return { label: lm.utilityHint, tone: 'utility' };
  }
  if (lm.wildLevelRange) {
    return { label: `野生出没 · ${lm.wildLevelRange}`, tone: 'wild' };
  }
  return { label: '趣丸岛探索地标', tone: 'utility' };
}
