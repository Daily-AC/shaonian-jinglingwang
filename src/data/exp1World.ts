import type { GymArchiveEntry, GymDef, MapDef, MapId, NpcKey, PortalDef } from './types.ts';
import { ARENAS, hasIslandFile, ISLAND_IDS, type IslandId, LEADERS, SEALS } from './exp1Assets.ts';
import { AWAKENINGS } from './exp1Species.ts';
import { GROUND, worldPoint } from './exp1Layout.ts';
import { WINDMILL_ARENA } from './scenery.ts';

export const TOUR_BADGES = [
  'badge_victory',
  'badge_flame',
  'badge_earth',
  'badge_forest',
  'badge_steel',
  ...SEALS.map((s) => 'badge_' + s),
];
export function tourRank(badges: readonly string[]) {
  const next = TOUR_BADGES.findIndex((id) => !badges.includes(id));
  return next < 0 ? 12 : next;
}
export const ROAD_NAMES: Partial<Record<MapId, string>> = {
  route14: '摇钱树',
  route16: '星座秘境',
  route18: '本周访客',
  route19: '觉醒所',
  route20: '双人悬赏',
  route21: '考古营地',
  route22: '巅峰特训',
};
// name, required rank, biome, chart position, art stand-in, local wild pool
type Site = [string, number, 0 | 1 | 2 | 3, number, number, string, ...string[]];
export const SITES: Record<IslandId, Site> = {
  saifan: ['赛番市', 5, 0, 12, 31, 'lanxing'],
  route14: ['14号公路', 5, 0, 21, 23, 'route11', 'shandianliequan', 'orig_029', 'feifeitouling', 'juanjuanmao'],
  xiying: ['西映市', 5, 0, 30, 19, 'chunlei'],
  route16: ['16号公路', 6, 1, 40, 23, 'route15', 'orig_059', 'orig_058', 'orig_025', 'orig_026', 'jianjiashou', 'nainaihua'],
  baijin: ['白金港', 6, 1, 50, 19, 'shanbei'],
  gym_wave: ['海浪道馆', 6, 1, 50, 38, 'gym_victory'],
  route18: [
    '18号公路',
    7,
    1,
    60,
    23,
    'route11',
    'orig_061',
    'orig_060',
    'orig_069',
    'orig_070',
    'orig_082',
    'orig_083',
    'orig_140',
    'orig_141',
    'cilijuxie',
    'kongka',
  ],
  kongzhi: ['空志镇', 7, 1, 70, 19, 'qijie'],
  route19: [
    '19号公路',
    8,
    3,
    81,
    24,
    'route15',
    'orig_076',
    'orig_075',
    'orig_042',
    'orig_043',
    'orig_044',
    'haodouxiong',
    'jiqiaodouxiong',
  ],
  yuandu: ['圆度市', 8, 0, 89, 40, 'battle_center'],
  gym_fighter: ['斗士道馆', 8, 0, 77, 43, 'gym_victory'],
  route20: [
    '20号公路',
    9,
    2,
    88,
    59,
    'eco_bamboo',
    'wushitanglang',
    'orig_033',
    'orig_034',
    'orig_035',
    'orig_410',
    'orig_411',
    'heizichong',
    'qijiaochong',
  ],
  shenyang: ['沉阳市', 9, 2, 79, 76, 'chunlei'],
  gym_bug: ['虫群道馆', 9, 2, 69, 62, 'gym_forest'],
  route21: ['21号公路', 10, 3, 64, 81, 'eco_ice', 'xueweishi', 'orig_078', 'orig_196', 'orig_197', 'kelebing', 'bingka'],
  feixue: ['飞雪市', 10, 3, 50, 78, 'eco_ice'],
  feixue_suburb: ['飞雪近郊', 10, 3, 50, 59, 'shenshou', 'xueweishi', 'chenjinghu'],
  route22: ['22号公路', 11, 3, 35, 81, 'eco_bamboo', 'orig_081', 'orig_080', 'jixiewuduxie', 'duyuer'],
  longdong: ['龙东市', 11, 2, 20, 75, 'qijie'],
};
export function isIsland(id: MapId): id is IslandId {
  return Object.prototype.hasOwnProperty.call(SITES, id);
}
export function canVisit(id: MapId, badges: readonly string[]) {
  return !isIsland(id) || tourRank(badges) >= SITES[id][1];
}
export function arena(map: MapDef) {
  if (!isIsland(map.id)) return map.bgImage;
  const path = 'maps/battle_' + ARENAS[SITES[map.id][2]] + '.jpg';
  return hasIslandFile(path) ? './assets/' + path : WINDMILL_ARENA;
}

const challenges: [IslandId, NpcKey, string, string, string][] = [
  ['xiying', 'nicola', '#eeb824', 'dianmiemie', 'jingdianlingyang'],
  ['gym_wave', 'jenny', '#17aada', 'bobo', 'haidanwan'],
  ['kongzhi', 'celia', '#5ac4be', 'kongka', 'fukongyi'],
  ['gym_fighter', 'rock', '#db7845', 'haodouxiong', 'mandouxiongmao'],
  ['gym_bug', 'sean', '#70ad39', 'heizichong', 'caiqichong'],
  ['feixue', 'mark', '#74c5e9', 'kelebing', 'bingka'],
  ['longdong', 'emily', '#a167b3', 'duwoniu', 'dusuhaibao'],
];
export function islandGyms(archive: readonly GymArchiveEntry[]): GymDef[] {
  return challenges.map(([mapId, standIn, badgeColor, first, second], i) => {
    const record = archive[i + 5]!;
    const { order, gymName: name, city, leader: leaderName, element, badgeName } = record;
    const npcKey = hasIslandFile('npcs/' + LEADERS[i] + '.png') ? LEADERS[i]! : standIn;
    const aceSpeciesId = AWAKENINGS[order - 1]![0];
    const quote = '让' + record.aceSprite + '领教一下你的实力！';
    const recommendedLevel = 41 + i * 4;
    const line = (text: string) => [{ speaker: leaderName, speakerTitle: name, npcKey, text }];
    return {
      id: record.playableGymId!,
      order,
      name,
      city,
      mapId,
      leaderName,
      leaderTitle: name + '馆主',
      npcKey,
      faction: 'illuminati',
      element,
      badgeId: TOUR_BADGES[order - 1]!,
      badgeName,
      badgeColor,
      aceSpeciesId,
      recommendedLevel,
      quote,
      bio: quote,
      introLines: line(quote),
      victoryLines: line('你赢了！这枚' + badgeName + '属于你。'),
      defeatLines: line('等伙伴们休息好了，我们再战！'),
      team: [first, second, aceSpeciesId].map((speciesId, j) => ({ speciesId, level: recommendedLevel - 2 + j })),
      rewardPearls: 1800 + i * 200,
      rewardStamps: 2,
      forbidItemsAndRun: true,
    };
  });
}

export const LINKS: [MapId, MapId][] = [
  ['gym_steel', 'saifan'],
  ['saifan', 'route14'],
  ['route14', 'xiying'],
  ['xiying', 'route16'],
  ['route16', 'baijin'],
  ['baijin', 'gym_wave'],
  ['baijin', 'route18'],
  ['route18', 'kongzhi'],
  ['kongzhi', 'route19'],
  ['route19', 'yuandu'],
  ['yuandu', 'gym_fighter'],
  ['yuandu', 'route20'],
  ['route20', 'shenyang'],
  ['shenyang', 'gym_bug'],
  ['shenyang', 'route21'],
  ['route21', 'feixue'],
  ['feixue', 'feixue_suburb'],
  ['feixue_suburb', 'shenshou'],
  ['feixue', 'route22'],
  ['route22', 'longdong'],
];
export function islandMaps(legacy: MapDef[], gyms: GymDef[]): MapDef[] {
  const list: MapDef[] = ISLAND_IDS.map((id) => {
    const [name, rank, biome, x, y, fallback, ...pool] = SITES[id];
    const gym = gyms.find((g) => g.mapId === id);
    const interior = id.startsWith('gym_');
    const wild = pool.length > 0;
    const level = 35 + (rank - 5) * 4;
    const path = 'maps/map_' + id + '.jpg';
    const road = ROAD_NAMES[id];
    const [spawn, host, , outline, patrol] = GROUND[id];
    const xs = outline.map(([x]) => x);
    const ys = outline.map(([, y]) => y);
    return {
      id,
      name,
      subtitle: gym?.name ?? road ?? name,
      regionTag: '环岛巡礼',
      bgImage: './assets/' + (hasIslandFile(path) ? path : 'maps/map_' + fallback + '.jpg'),
      musicTrack: interior ? 'gym' : wild ? 'route' : 'town',
      terrain: (['tech', 'sand', 'wood', 'ice'] as const)[biome],
      weather: biome === 3 ? 'snow' : 'clear',
      ambience: (['sparks', 'sunmotes', 'bamboo', 'snow'] as const)[biome],
      walkBounds: {
        minX: Math.min(...xs), maxX: Math.max(...xs),
        minY: Math.min(...ys), maxY: Math.max(...ys),
        polygon: outline.map(worldPoint),
      },
      spawnPoint: worldPoint(spawn),
      worldMapPos: { x, y },
      showOnWorldMap: true,
      worldMapCategory: interior ? 'gym' : wild ? 'route' : 'town',
      npcs: gym
        ? [{
          id: 'npc_' + gym.id,
          name: gym.leaderName,
          title: gym.name,
          npcKey: gym.npcKey,
          ...worldPoint(host!),
          action: 'gym',
          gymId: gym.id,
          quote: gym.quote,
          lines: gym.introLines,
        }]
        : road
        ? [{
          id: 'npc_' + id,
          name: id === 'route19' ? '张博士' : '巡路员',
          title: road,
          npcKey: id === 'route19' ? 'drzhang' : 'allen',
          ...worldPoint(host!),
          action: 'island',
          quote: road,
          lines: [],
        }]
        : [],
      portals: [],
      wildAnchors: patrol?.map(worldPoint),
      maxVisibleWild: patrol?.length ?? 0,
      wildSpawns: pool.map((speciesId) => ({
        speciesId,
        weight: 10,
        minLevel: id === 'route22' ? 55 : level,
        maxLevel: id === 'route22' ? 62 : level + 5,
      })),
    };
  });
  const byId = new Map([...legacy, ...list].map((m) => [m.id, m]));
  function link(from: MapId, targetMap: MapId) {
    const src = byId.get(from)!;
    const dest = byId.get(targetMap)!;
    const index = src.portals.length;
    const portal: PortalDef = {
      id: 'tour_' + from + '_' + targetMap,
      label: targetMap==='saifan' ? '赛番市外景' : dest.name.split(' · ').pop()!,
      kind: targetMap.startsWith('gym_') ? 'gym' : 'warp',
      ...worldPoint(isIsland(from) ? GROUND[from][2][index]! : from === 'gym_steel' ? [352,421] : [675,416]),
      radius: 32,
      color: '#ffc143',
      targetMap,
      targetX: dest.spawnPoint.x,
      targetY: dest.spawnPoint.y,
    };
    src.portals.push(portal);
  }
  for (const [a, b] of LINKS) {
    link(a, b);
    link(b, a);
  }
  return list;
}
