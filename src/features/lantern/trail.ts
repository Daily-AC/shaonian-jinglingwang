import type { MapId, SaveSlot } from '../../data/types.ts';
import type { Street } from '../../../shared/festival.ts';
import { STREET_NAMES } from '../../../shared/festival.ts';
import { MAPS } from '../../data/world.ts';

// These thirteen bronze forms previously had no habitat in the regular
// overworld. The invitation only reveals a guest: a ball and a normal wild
// battle are still needed. No daily expiry or extra currency.
export interface Invitation {
  speciesId: string;
  street: Street;
  map: MapId;
  level: number;
  clue: string;
}
export const TRAILS: readonly Invitation[] = [
  { speciesId: 'baibaicao', street: 0, map: 'route11', level: 4, clue: '蘑菇伞下有一丛会摇头的草。' },
  { speciesId: 'haqicao', street: 0, map: 'route11', level: 4, clue: '草叶间传来一声长长的哈欠。' },
  { speciesId: 'akuyao', street: 0, map: 'route11', level: 5, clue: '风车吹来一根蓝色的羽毛。' },
  { speciesId: 'haidanwan', street: 0, map: 'shanbei', level: 7, clue: '潮水退去，有个小刺球在打滚。' },
  { speciesId: 'youshuiyi', street: 0, map: 'shanbei', level: 8, clue: '灯塔边留下一串湿漉漉的脚印。' },
  { speciesId: 'linglingmie', street: 1, map: 'lanxing', level: 12, clue: '叮当，叮当，小铃铛在找同伴。' },
  { speciesId: 'xiaojiejie', street: 1, map: 'lanxing', level: 13, clue: '小小的拳头也想和你切磋。' },
  { speciesId: 'feiyinu', street: 1, map: 'route11', level: 5, clue: '一对翅膀在公路上空绕圈。' },
  { speciesId: 'xiaolingtong', street: 1, map: 'qijie', level: 17, clue: '有人在灯影里变戏法。' },
  { speciesId: 'qijiaochong', street: 2, map: 'qijie', level: 18, clue: '树枝上的小角轻轻晃了一下。' },
  { speciesId: 'wasiqiu', street: 2, map: 'qijie', level: 19, clue: '空气里冒出了会跳舞的泡泡。' },
  { speciesId: 'dukuoyu', street: 2, map: 'qijie', level: 17, clue: '石头背后，一道紫色的痕迹。' },
  { speciesId: 'dianmiemie', street: 2, map: 'chunlei', level: 23, clue: '远处的灯正跟着谁的脚步闪烁。' },
];

export function trailHint(id: string) {
  const invite = TRAILS.find((item) => item.speciesId === id);
  return invite
    ? '庄园召唤阵，或点亮' + STREET_NAMES[invite.street] + '后到' + MAPS[invite.map].name + '赴约。'
    : null;
}

export function hasBall(save: SaveSlot) {
  return Object.entries(save.items).some(([id, n]) => id.startsWith('ball_') && n > 0);
}
