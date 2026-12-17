// One contract for the manifest, runtime and the offline artwork check.
export const ISLAND_IDS = [
  'saifan',
  'route14',
  'xiying',
  'route16',
  'baijin',
  'gym_wave',
  'route18',
  'kongzhi',
  'route19',
  'yuandu',
  'gym_fighter',
  'route20',
  'shenyang',
  'gym_bug',
  'route21',
  'feixue',
  'feixue_suburb',
  'route22',
  'longdong',
] as const;
export type IslandId = typeof ISLAND_IDS[number];
export const LEADERS = [
  'gym_ling',
  'gym_shanhu',
  'gym_chengzi',
  'gym_xiaozhen',
  'gym_ache',
  'gym_maike',
  'gym_mumuzi',
] as const;
export const SEALS = ['thunder', 'wave', 'hurricane', 'fighter', 'bug', 'ice', 'poison'] as const;
export const ARENAS = ['mech_city', 'port_sea', 'poison_forest', 'snow_peak'] as const;
// Filenames are independent of Epoch 1 identifiers.
export const ISLAND_ART = {
  orig_029: 'xiaodianquan',
  orig_060: 'maotouyan',
  orig_075: 'xiaodaishu',
  orig_078: 'xuemaoqiu',
  orig_080: 'xiaoduchong',
  orig_059: 'paodanyu',
  orig_061: 'xiakeyan',
  orig_076: 'liantidaishu',
  orig_081: 'juduwugong',
  orig_147: 'longyadaolang',
  orig_167: 'leitingzhanquan',
  orig_184: 'yingjialong',
  orig_192: 'qingyudapeng',
  orig_204: 'luluqiangwei',
  orig_228: 'duqianzu',
  orig_382: 'yansheli',
  orig_434: 'wushidaishu',
  xueshenwei: 'xueshenwei',
  orig_025: 'wenhema',
  orig_026: 'hemalaoda',
  orig_033: 'xixi_grass',
  orig_034: 'shuicaoxi',
  orig_035: 'luyanxiguai',
  orig_042: 'tengteng',
  orig_043: 'tutengxiaozi',
  orig_058: 'zidanyu',
  orig_044: 'tutengyongshi',
  orig_082: 'manhuoniu',
  orig_083: 'huobaoniu',
  orig_140: 'xiaohuohu',
  orig_141: 'yanhuohu',
  orig_196: 'shuangzhuer',
  orig_197: 'shuangfuping',
  orig_400: 'xuewawa',
  orig_410: 'mengmianwan',
  orig_411: 'xiadaotu',
  orig_069: 'xiaogangsha',
  orig_070: 'gangjisha',
  orig_161: 'zheweimang',
  orig_162: 'dubanmang',
} as const;
export function islandChartFiles() {
  return [
    'v2/world-map/island_tour_scroll_base.jpg',
    ...ISLAND_IDS.filter(id => !id.startsWith('route')).map(id => 'v2/world-map/landmarks/lm_' + id + '.png'),
  ];
}

export function islandFiles() {
  return [
    ...ISLAND_IDS.map((id) => 'maps/map_' + id + '.jpg'),
    ...ARENAS.map((id) => 'maps/battle_' + id + '.jpg'),
    ...LEADERS.map((id) => 'npcs/' + id + '.png'),
    ...SEALS.map((id) => 'v2/badges/badge_' + id + '.png'),
    ...Object.values(ISLAND_ART).map((id) => 'sprites/' + id + '.png'),
  ];
}

declare const __ISLAND_FILES__: string[];
// Node uses the complete checked-in roster. Vite enumerates missing media
// during local art reviews so only that partial installation uses stand-ins.
const installed = new Set(typeof __ISLAND_FILES__ === 'undefined' ? ['*'] : __ISLAND_FILES__);
export const hasIslandFile = (file: string) => installed.has('*') !== installed.has(file);
export function islandBadge(id: string) {
  const path = 'v2/badges/' + id + '.png';
  return hasIslandFile(path) ? './assets/' + path : './assets/v2/badges/badge_steel.png';
}
