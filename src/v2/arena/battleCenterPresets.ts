/**
 * Clean-Room V2 Battle Center Preset Builders & Shared Contracts (`battleCenterPresets.ts`).
 *
 * Powers all 5 authentic 2013–2014 Battle Center single-purpose windows:
 *   1. `DreamTowerV2` (`梦幻之塔` — 阿伦)
 *   2. `KingBattleV2` (`王者之战` — 罗克)
 *   3. `TianjiRaceV2` (`田忌赛马` — 马克)
 *   4. `IllusionSpaceV2` (`幻象大作战` — 珍妮)
 *   5. `BrawlArenaV2` (`精灵大乱斗` — 西恩)
 *
 * Strictly imports ONLY read-only domain data, engine core, and V2 battle/save types.
 */

import type { SpriteInstance } from '../../data/types.ts';
import { getSpecies, SPECIES } from '../../data/sprites.ts';
import {
  calcStats,
  createSpriteInstance,
  makeUid,
  MAX_LEVEL,
} from '../../engine/core.ts';
import type { V2BattlePreset } from '../battle/battleTypes.ts';
import type { RewardCelebrationPayload } from '../overworld/RewardCelebrationV2.tsx';
import { getV2CostumeBonus, type V2SaveState } from '../runtime/v2SaveKernel.ts';
import { getV2BillBlessingStages } from '../runtime/v2CloudBridge.ts';
import type { V2QuotaController } from '../runtime/v2LiveBridge.ts';

export type BattleCenterModeId = 'king_war' | 'dream_tower' | 'tianji' | 'illusion' | 'brawl';

export interface BattleCenterLaunchPayload {
  modeId: BattleCenterModeId;
  preset: V2BattlePreset;
  /** Optional round/floor metadata passed back on battle win for progression flags */
  meta: {
    kingRound?: number; // 0..3 (16强/8强/半决赛/决赛)
    towerFloor?: number; // 1..7
    bonusEvPool?: number;
    bonusReputation?: number;
    bonusPearls?: number;
  };
}

export interface BattleCenterModalProps {
  save: V2SaveState;
  quota?: V2QuotaController;
  onUpdateSave: (updater: (prev: V2SaveState) => V2SaveState) => void;
  onLaunchBattle: (payload: BattleCenterLaunchPayload) => void;
  onRequireHeal?: () => void;
  onClose: () => void;
  onToast: (msg: string) => void;
  onRewardCelebration?: (payload: RewardCelebrationPayload) => void;
}

/* ==================== Shared Helpers ==================== */

export function cloneBattleSprite(inst: SpriteInstance, uidOverride?: string): SpriteInstance {
  return {
    ...inst,
    uid: uidOverride ?? inst.uid,
    ivs: { ...inst.ivs },
    evs: { ...inst.evs },
    skillIds: [...inst.skillIds],
    skillPps: { ...inst.skillPps },
    charms: [...inst.charms],
  };
}

function safeSpeciesId(id: string): string {
  return SPECIES[id] ? id : 'huobaotu';
}

export function getAlivePartySprites(save: V2SaveState): SpriteInstance[] {
  return save.party.filter((p) => p.hp > 0);
}

export function getArenaBaseLevel(save: V2SaveState): number {
  const alive = getAlivePartySprites(save);
  const pool = alive.length > 0 ? alive : save.party;
  if (pool.length === 0) return 35;
  const sorted = [...pool].sort((a, b) => b.level - a.level).slice(0, 3);
  const avg = Math.round(sorted.reduce((sum, p) => sum + p.level, 0) / sorted.length);
  return Math.max(12, Math.min(MAX_LEVEL - 4, avg));
}

const RENTAL_FALLBACK_SPECIES: readonly string[] = [
  'huobaotu',
  'kelebing',
  'caojingshou',
  'shuiyuehu',
  'mandouxiongmao',
  'shandianliequan',
];

export function buildThreeMemberPlayerTeam(
  alive: readonly SpriteInstance[],
  baseLevel: number,
  tagPrefix: string,
): { team: SpriteInstance[]; paddedCount: number } {
  const chosen = alive.slice(0, 3).map((p) => cloneBattleSprite(p));
  let paddedCount = 0;
  const usedSpecies = new Set(chosen.map((p) => p.speciesId));
  let cursor = 0;
  while (chosen.length < 3) {
    const candidate = RENTAL_FALLBACK_SPECIES[cursor % RENTAL_FALLBACK_SPECIES.length]!;
    cursor += 1;
    if (usedSpecies.has(candidate) && cursor < RENTAL_FALLBACK_SPECIES.length * 2) continue;
    usedSpecies.add(candidate);
    const rental = createSpriteInstance(safeSpeciesId(candidate), baseLevel, {
      crownTarget: 3,
      nickname: `${getSpecies(safeSpeciesId(candidate)).name}·助阵`,
    });
    rental.uid = `${tagPrefix}_rental_${chosen.length}_${makeUid('bc')}`;
    chosen.push(rental);
    paddedCount += 1;
  }
  return { team: chosen, paddedCount };
}

function createFullHpMirror(inst: SpriteInstance, index: number): SpriteInstance {
  const mirror = cloneBattleSprite(inst, `bc_mirror_${index}_${inst.uid}`);
  const fullStats = calcStats(mirror);
  mirror.hp = fullStats.hp;
  return mirror;
}

/* ==================== 1. Dream Tower (`梦幻之塔`) ==================== */

export type DreamTowerWedgeKind = 'exp_100k' | 'advance' | 'water_dragon' | 'guardian';

export interface DreamTowerWedgeDef {
  readonly id: string;
  readonly kind: DreamTowerWedgeKind;
  readonly label: string;
  readonly shortLabel: string;
  readonly fill: string;
  readonly rimGlow: string;
  readonly weight: number;
  readonly previewSpecies: readonly string[];
}

/**
 * 8-wedge golden roulette faithfully matching the official 2014 Dream Tower layout:
 *   0 (12:00) EXP +10万    | 1 (1:30) 直接晋级
 *   2 (3:00)  水龙试炼      | 3 (4:30) 守塔精锐
 *   4 (6:00)  EXP +10万    | 5 (7:30) 守塔精锐
 *   6 (9:00)  直接晋级      | 7 (10:30) 水龙试炼
 */
export const DREAM_TOWER_WEDGES: readonly DreamTowerWedgeDef[] = [
  {
    id: 'dt_exp_top',
    kind: 'exp_100k',
    label: 'EXP +10万',
    shortLabel: '十万经验',
    fill: '#FFD95A',
    rimGlow: '#FFF5B8',
    weight: 10,
    previewSpecies: [],
  },
  {
    id: 'dt_adv_ne',
    kind: 'advance',
    label: '直接晋级',
    shortLabel: '直升一层',
    fill: '#F5B841',
    rimGlow: '#FFE69A',
    weight: 14,
    previewSpecies: [],
  },
  {
    id: 'dt_wd_e',
    kind: 'water_dragon',
    label: '水龙试炼',
    shortLabel: '水龙试炼',
    fill: '#FFD95A',
    rimGlow: '#FFF5B8',
    weight: 13,
    previewSpecies: ['baoshilong', 'shuiyuehu'],
  },
  {
    id: 'dt_gd_se',
    kind: 'guardian',
    label: '守塔精锐',
    shortLabel: '寒冰精锐',
    fill: '#F5B841',
    rimGlow: '#FFE69A',
    weight: 13,
    previewSpecies: ['kelebing', 'xueweishi'],
  },
  {
    id: 'dt_exp_bot',
    kind: 'exp_100k',
    label: 'EXP +10万',
    shortLabel: '十万经验',
    fill: '#FFD95A',
    rimGlow: '#FFF5B8',
    weight: 10,
    previewSpecies: [],
  },
  {
    id: 'dt_gd_sw',
    kind: 'guardian',
    label: '守塔精锐',
    shortLabel: '雷拳精锐',
    fill: '#F5B841',
    rimGlow: '#FFE69A',
    weight: 13,
    previewSpecies: ['mandouxiongmao', 'shandianliequan'],
  },
  {
    id: 'dt_adv_w',
    kind: 'advance',
    label: '直接晋级',
    shortLabel: '直升一层',
    fill: '#FFD95A',
    rimGlow: '#FFF5B8',
    weight: 14,
    previewSpecies: [],
  },
  {
    id: 'dt_wd_nw',
    kind: 'water_dragon',
    label: '水龙试炼',
    shortLabel: '苍龙试炼',
    fill: '#F5B841',
    rimGlow: '#FFE69A',
    weight: 13,
    previewSpecies: ['caojingshou', 'shuijingxiong'],
  },
];

export const DREAM_TOWER_LUCKY_WINNERS: readonly string[] = [
  '夜月♪幽光',
  '幻影※天下',
  '伤心♠浅笑',
];

export const DREAM_TOWER_FLOOR_NAMES: readonly string[] = [
  '第一层',
  '第二层',
  '第三层',
  '第四层',
  '第五层',
  '第六层',
  '第七层',
];

export function getDreamTowerFloorBonusExp(floor: number): number {
  const clamped = Math.max(1, Math.min(7, Math.floor(floor)));
  return 12000 + clamped * 6500;
}

export function buildDreamTowerBattlePayload(
  save: V2SaveState,
  floor: number,
  wedge: DreamTowerWedgeDef,
): BattleCenterLaunchPayload {
  const clampedFloor = Math.max(1, Math.min(7, Math.floor(floor)));
  const baseLv = getArenaBaseLevel(save);
  const floorLv = Math.max(14, Math.min(MAX_LEVEL, baseLv - 3 + clampedFloor * 2));
  const speciesList =
    wedge.previewSpecies.length > 0 ? wedge.previewSpecies : ['baoshilong', 'kelebing'];
  const floorPearls = 1400 + clampedFloor * 450;
  const floorName = DREAM_TOWER_FLOOR_NAMES[clampedFloor - 1] ?? `第${clampedFloor}层`;
  const trialTitle = wedge.kind === 'water_dragon' ? '水龙试炼' : '守塔精锐';

  const aliveFirstParty = [
    ...save.party.filter((p) => p.hp > 0),
    ...save.party.filter((p) => p.hp <= 0),
  ];

  const preset: V2BattlePreset = {
    id: `v2_bc_dream_tower_f${clampedFloor}_${wedge.id}`,
    label: `梦幻之塔 · ${floorName}`,
    title: `梦幻之塔 ${floorName} · ${trialTitle}`,
    subtitle: `阿伦教官守塔试炼 · 胜出晋级并赢取丰厚经验`,
    mode: 'gym',
    battleKind: 'tower',
    terrain: 'tech',
    bgImage: './assets/maps/map_battle_center.jpg',
    weather: 'clear',
    opponentTrainerName: `梦幻塔守卫 · ${floorName}`,
    canCatch: false,
    forbidItems: true,
    forbidRun: false,
    turnTimerSec: null,
    costumeBonus: getV2CostumeBonus(save),
    billBlessingStages: getV2BillBlessingStages(save),
    rewardPearls: floorPearls,
    rewardExpMult: 1.65 + clampedFloor * 0.12,
    isOverrideTeam: false,
    buildPlayerParty: () => aliveFirstParty.map((p) => cloneBattleSprite(p)),
    buildEnemyParty: () =>
      speciesList.map((sid, idx) =>
        createSpriteInstance(safeSpeciesId(sid), Math.min(MAX_LEVEL, floorLv + idx * 2), {
          crownTarget: clampedFloor >= 6 ? 5 : clampedFloor >= 4 ? 4 : 3,
        }),
      ),
    initialBag: [],
  };

  return {
    modeId: 'dream_tower',
    preset,
    meta: {
      towerFloor: clampedFloor,
      bonusPearls: floorPearls,
      bonusReputation: 15 + clampedFloor * 5,
    },
  };
}

/* ==================== 2. King Battle (`王者之战`) ==================== */

export interface KingWarRoundDef {
  readonly round: number; // 0..3
  readonly stageName: string;
  readonly opponentName: string;
  readonly opponentTitle: string;
  readonly speciesIds: readonly string[];
  readonly levelDelta: number;
  readonly rewardPearls: number;
  readonly rewardReputation: number;
}

export const KING_WAR_ROUNDS: readonly KingWarRoundDef[] = [
  {
    round: 0,
    stageName: '16 强淘汰赛',
    opponentName: '狂奔的蜗牛',
    opponentTitle: '16 强挑战者',
    speciesIds: ['feifeiwang', 'shandianliequan', 'mandouxiongmao'],
    levelDelta: -1,
    rewardPearls: 3000,
    rewardReputation: 30,
  },
  {
    round: 1,
    stageName: '8 强晋级赛',
    opponentName: '石头汤丫',
    opponentTitle: '8 强种子选手',
    speciesIds: ['kelebing', 'cilijuxie', 'huobaotu'],
    levelDelta: 1,
    rewardPearls: 5500,
    rewardReputation: 50,
  },
  {
    round: 2,
    stageName: '四强半决赛',
    opponentName: '翎哥·静',
    opponentTitle: '半决赛王牌',
    speciesIds: ['caojingshou', 'shuiyuehu', 'baoshilong'],
    levelDelta: 3,
    rewardPearls: 9000,
    rewardReputation: 85,
  },
  {
    round: 3,
    stageName: '世界总决赛',
    opponentName: '龙脉之骑士',
    opponentTitle: '卫冕世界总冠军',
    speciesIds: ['gangtiejialulu', 'xialulu', 'xiannvlong'],
    levelDelta: 5,
    rewardPearls: 30000,
    rewardReputation: 200,
  },
];

export const KING_BRACKET_LEFT_SLOTS: readonly string[] = [
  'PLAYER',
  '狂奔的蜗牛',
  '石头汤丫',
  '§神之祈祷§',
];

export const KING_BRACKET_RIGHT_SLOTS: readonly string[] = [
  '酱油@',
  '小白菜菜',
  '翎哥·静',
  '龙脉之骑士',
];

export function buildKingWarBattlePayload(
  save: V2SaveState,
  rawRound: number,
): BattleCenterLaunchPayload {
  const roundIdx = Math.max(0, Math.min(KING_WAR_ROUNDS.length - 1, Math.floor(rawRound)));
  const def = KING_WAR_ROUNDS[roundIdx]!;
  const baseLv = getArenaBaseLevel(save);
  const aliveFirstParty = [
    ...save.party.filter((p) => p.hp > 0),
    ...save.party.filter((p) => p.hp <= 0),
  ];

  const preset: V2BattlePreset = {
    id: `v2_bc_king_round_${roundIdx}`,
    label: `王者之战 · ${def.stageName}`,
    title: `王者之战 · ${def.stageName}`,
    subtitle: `对手：${def.opponentName}（${def.opponentTitle}）`,
    mode: 'pvp',
    battleKind: 'king',
    terrain: 'tech',
    bgImage: './assets/maps/battle_pvp_arena_ghibli.jpg',
    weather: 'clear',
    opponentTrainerName: `${def.opponentTitle} · ${def.opponentName}`,
    canCatch: false,
    forbidItems: true,
    forbidRun: false,
    turnTimerSec: 20,
    costumeBonus: getV2CostumeBonus(save),
    billBlessingStages: 0,
    rewardPearls: def.rewardPearls,
    rewardExpMult: 1.4 + roundIdx * 0.2,
    isOverrideTeam: false,
    buildPlayerParty: () => aliveFirstParty.map((p) => cloneBattleSprite(p)),
    buildEnemyParty: () =>
      def.speciesIds.map((sid, idx) =>
        createSpriteInstance(
          safeSpeciesId(sid),
          Math.max(15, Math.min(MAX_LEVEL, baseLv + def.levelDelta + idx)),
          {
            crownTarget: roundIdx >= 3 ? 5 : roundIdx >= 1 ? 4 : 3,
          },
        ),
      ),
    initialBag: [],
  };

  return {
    modeId: 'king_war',
    preset,
    meta: {
      kingRound: roundIdx,
      bonusPearls: def.rewardPearls,
      bonusReputation: def.rewardReputation,
    },
  };
}

/* ==================== 3. Tianji Race (`田忌赛马`) ==================== */

export interface TianjiOpponentSlot {
  readonly tier: 'strong' | 'mid' | 'weak';
  readonly tierLabel: string;
  readonly sprite: SpriteInstance;
}

const TIANJI_STRONG_POOL: readonly string[] = ['baoshilong', 'gangtiejialulu', 'huobaotu', 'mandouxiongmao'];
const TIANJI_MID_POOL: readonly string[] = ['kelebing', 'shuiyuehu', 'caojingshou', 'cilijuxie'];
const TIANJI_WEAK_POOL: readonly string[] = ['feifeitouling', 'wushitanglang', 'shandianliequan', 'xueweishi'];

export function buildTianjiOpponentLineup(baseLevel: number, seed = 0): readonly TianjiOpponentSlot[] {
  const sIdx = Math.abs(seed) % TIANJI_STRONG_POOL.length;
  const mIdx = Math.abs(seed + 1) % TIANJI_MID_POOL.length;
  const wIdx = Math.abs(seed + 2) % TIANJI_WEAK_POOL.length;

  const strongSp = createSpriteInstance(
    safeSpeciesId(TIANJI_STRONG_POOL[sIdx]!),
    Math.min(MAX_LEVEL, baseLevel + 4),
    { crownTarget: 5 },
  );
  const midSp = createSpriteInstance(
    safeSpeciesId(TIANJI_MID_POOL[mIdx]!),
    Math.max(10, Math.min(MAX_LEVEL, baseLevel)),
    { crownTarget: 4 },
  );
  const weakSp = createSpriteInstance(
    safeSpeciesId(TIANJI_WEAK_POOL[wIdx]!),
    Math.max(8, baseLevel - 4),
    { crownTarget: 3 },
  );

  return [
    { tier: 'strong', tierLabel: '上等马', sprite: strongSp },
    { tier: 'mid', tierLabel: '中等马', sprite: midSp },
    { tier: 'weak', tierLabel: '下等马', sprite: weakSp },
  ];
}

export function buildTianjiBattlePayload(
  save: V2SaveState,
  orderedPlayerTeam: readonly SpriteInstance[],
  opponentSlots: readonly TianjiOpponentSlot[],
): BattleCenterLaunchPayload {
  const playerCopy = orderedPlayerTeam.map((p, idx) => cloneBattleSprite(p, `bc_tj_p_${idx}_${p.uid}`));
  const enemyCopy = opponentSlots.map((slot, idx) =>
    cloneBattleSprite(slot.sprite, `bc_tj_e_${idx}_${slot.sprite.uid}`),
  );

  const preset: V2BattlePreset = {
    id: `v2_bc_tianji_${Date.now()}`,
    label: '田忌赛马 · 3v3 策略对决',
    title: '田忌赛马 · 马克教官考场',
    subtitle: '以弱克强巧布阵，赢下 3v3 策略赛！',
    mode: 'pvp',
    battleKind: 'tianji',
    terrain: 'tech',
    bgImage: './assets/maps/battle_pvp_arena_ghibli.jpg',
    weather: 'clear',
    opponentTrainerName: '赛马教官 · 马克学员队',
    canCatch: false,
    forbidItems: true,
    forbidRun: false,
    turnTimerSec: null,
    costumeBonus: getV2CostumeBonus(save),
    billBlessingStages: 0,
    rewardPearls: 3000,
    rewardExpMult: 1.5,
    isOverrideTeam: true,
    buildPlayerParty: () => playerCopy.map((p) => cloneBattleSprite(p)),
    buildEnemyParty: () => enemyCopy.map((p) => cloneBattleSprite(p)),
    initialBag: [],
  };

  return {
    modeId: 'tianji',
    preset,
    meta: {
      bonusPearls: 3000,
      bonusReputation: 30,
    },
  };
}

/* ==================== 4. Illusion Space (`幻象大作战`) ==================== */

export function buildIllusionBattlePayload(
  save: V2SaveState,
  leadAliveSprites: readonly SpriteInstance[],
): BattleCenterLaunchPayload {
  const topThree = leadAliveSprites.slice(0, 3);
  const aliveFirstParty = [
    ...save.party.filter((p) => p.hp > 0),
    ...save.party.filter((p) => p.hp <= 0),
  ];

  const preset: V2BattlePreset = {
    id: `v2_bc_illusion_${Date.now()}`,
    label: '幻象大作战 · 镜像试炼',
    title: '幻象大作战 · 真实镜像空间',
    subtitle: '珍妮全息幻象复制我方阵容 · 胜出平分丰厚经验！',
    mode: 'gym',
    battleKind: 'illusion',
    terrain: 'tech',
    bgImage: './assets/maps/map_battle_center.jpg',
    weather: 'clear',
    opponentTrainerName: '幻象教官 · 珍妮镜像队',
    canCatch: false,
    forbidItems: true,
    forbidRun: false,
    turnTimerSec: null,
    costumeBonus: getV2CostumeBonus(save),
    billBlessingStages: getV2BillBlessingStages(save),
    rewardPearls: 2500,
    rewardExpMult: 1.85,
    hologramEnemy: true,
    isOverrideTeam: false,
    buildPlayerParty: () => aliveFirstParty.map((p) => cloneBattleSprite(p)),
    buildEnemyParty: () => topThree.map((p, idx) => createFullHpMirror(p, idx)),
    initialBag: [],
  };

  return {
    modeId: 'illusion',
    preset,
    meta: {
      bonusPearls: 2500,
      bonusReputation: 25,
    },
  };
}

/* ==================== 5. Brawl Arena (`精灵大乱斗`) ==================== */

export interface BrawlPoolEntry {
  readonly sprite: SpriteInstance;
  readonly origin: 'player' | 'sean';
  readonly assignedSide: 'player' | 'enemy';
}

export interface BrawlMatchupPreview {
  readonly seed: number;
  readonly entries: readonly BrawlPoolEntry[];
  readonly playerTeam: readonly SpriteInstance[];
  readonly enemyTeam: readonly SpriteInstance[];
}

const BRAWL_SEAN_SPECIES: readonly string[] = [
  'mandouxiongmao',
  'kelebing',
  'huobaotu',
  'shuiyuehu',
  'caojingshou',
  'shandianliequan',
  'cilijuxie',
  'feifeiwang',
  'baoshilong',
  'wushitanglang',
  'xueweishi',
  'nanguafeijiang',
  'bingzhumaoxiang',
  'yanxiaohu',
  'leiyunao',
];

function seededNext(state: { s: number }): number {
  state.s = (state.s * 1664525 + 1013904223) >>> 0;
  return state.s / 4294967296;
}

export function rollBrawlMatchup(save: V2SaveState, seed: number): BrawlMatchupPreview {
  const baseLv = getArenaBaseLevel(save);
  const alive = getAlivePartySprites(save);
  const { team: playerThree } = buildThreeMemberPlayerTeam(alive, baseLv, `brawl_s${seed}`);
  const rngState = { s: (Math.abs(Math.floor(seed)) + 9187) >>> 0 };

  const playerSpecies = new Set(playerThree.map((p) => p.speciesId));
  const poolCandidates = BRAWL_SEAN_SPECIES.filter((sid) => !playerSpecies.has(sid));
  const shuffledCandidates = [...poolCandidates];
  for (let i = shuffledCandidates.length - 1; i > 0; i -= 1) {
    const j = Math.floor(seededNext(rngState) * (i + 1));
    const tmp = shuffledCandidates[i]!;
    shuffledCandidates[i] = shuffledCandidates[j]!;
    shuffledCandidates[j] = tmp;
  }

  const seanThree: SpriteInstance[] = shuffledCandidates.slice(0, 3).map((sid, idx) => {
    const sp = createSpriteInstance(safeSpeciesId(sid), Math.max(12, Math.min(MAX_LEVEL, baseLv + (idx - 1))), {
      crownTarget: 4,
    });
    sp.uid = `bc_brawl_sean_${seed}_${idx}_${sid}`;
    return sp;
  });

  const combined: Array<{ sprite: SpriteInstance; origin: 'player' | 'sean' }> = [
    ...playerThree.map((sprite, idx) => ({
      sprite: cloneBattleSprite(sprite, `bc_brawl_p_${seed}_${idx}_${sprite.uid}`),
      origin: 'player' as const,
    })),
    ...seanThree.map((sprite) => ({
      sprite,
      origin: 'sean' as const,
    })),
  ];

  for (let i = combined.length - 1; i > 0; i -= 1) {
    const j = Math.floor(seededNext(rngState) * (i + 1));
    const tmp = combined[i]!;
    combined[i] = combined[j]!;
    combined[j] = tmp;
  }

  const entries: BrawlPoolEntry[] = combined.map((item, idx) => ({
    sprite: item.sprite,
    origin: item.origin,
    assignedSide: idx < 3 ? 'player' : 'enemy',
  }));

  const playerTeam = entries.filter((e) => e.assignedSide === 'player').map((e) => e.sprite);
  const enemyTeam = entries.filter((e) => e.assignedSide === 'enemy').map((e) => e.sprite);

  return { seed, entries, playerTeam, enemyTeam };
}

export function buildBrawlBattlePayload(
  save: V2SaveState,
  matchup: BrawlMatchupPreview,
): BattleCenterLaunchPayload {
  const preset: V2BattlePreset = {
    id: `v2_bc_brawl_${matchup.seed}`,
    label: '精灵大乱斗 · 随机 3v3',
    title: '精灵大乱斗 · 西恩乱斗擂台',
    subtitle: '双方队伍洗牌混编 3v3 · 胜出赢取 +9 点努力值池！',
    mode: 'pvp',
    battleKind: 'brawl',
    terrain: 'tech',
    bgImage: './assets/maps/battle_pvp_arena_ghibli.jpg',
    weather: 'clear',
    opponentTrainerName: '大乱斗教官 · 西恩乱斗队',
    canCatch: false,
    forbidItems: true,
    forbidRun: false,
    turnTimerSec: null,
    costumeBonus: getV2CostumeBonus(save),
    billBlessingStages: 0,
    rewardPearls: 2500,
    rewardExpMult: 1.5,
    isOverrideTeam: true,
    buildPlayerParty: () => matchup.playerTeam.map((p) => cloneBattleSprite(p)),
    buildEnemyParty: () => matchup.enemyTeam.map((p) => cloneBattleSprite(p)),
    initialBag: [],
  };

  return {
    modeId: 'brawl',
    preset,
    meta: {
      bonusEvPool: 9,
      bonusPearls: 2500,
      bonusReputation: 25,
    },
  };
}
