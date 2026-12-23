/**
 * Clean-Room V2 1.4 Post-Battle Settlement, Mega Evolution & EV Allocator Contracts.
 *
 * Strictly uses read-only domain data (`src/data/*`) and authoritative engine math
 * (`src/engine/core.ts`: `addExp`, `applyEv`, `calcBattleExpReward`, `calcPearlReward`,
 * `calcPetCp`, `calcStats`, `evolveSprite`, `expForLevel`, `getBestCounterTypes`).
 */

import type { CostumeBonus, ElementType, LevelUpGain, SpriteInstance, StatKey } from '../../data/types.ts';
import { ALL_SPECIES, getSpecies } from '../../data/sprites.ts';
import { getBestCounterTypes } from '../../data/typeChart.ts';
import {
  calcBattleExpReward,
  calcPearlReward,
  calcPetCp,
  createSpriteInstance,
  expForLevel,
  MAX_EV_SINGLE,
  MAX_EV_TOTAL,
} from '../../engine/core.ts';

export const EV_STAT_ROWS: ReadonlyArray<{ key: StatKey; label: string; shortLabel: string }> = [
  { key: 'def', label: '防御努力值', shortLabel: '防御' },
  { key: 'spdef', label: '特防努力值', shortLabel: '特防' },
  { key: 'atk', label: '攻击努力值', shortLabel: '攻击' },
  { key: 'spatk', label: '特攻努力值', shortLabel: '特攻' },
  { key: 'hp', label: '体力努力值', shortLabel: '体力' },
  { key: 'spd', label: '速度努力值', shortLabel: '速度' },
];

export const VICTORY_STAT_ROWS: ReadonlyArray<{ key: StatKey; label: string }> = [
  { key: 'hp', label: '体力' },
  { key: 'atk', label: '攻击' },
  { key: 'def', label: '防御' },
  { key: 'spatk', label: '特攻' },
  { key: 'spdef', label: '特防' },
  { key: 'spd', label: '速度' },
];

export interface V2VictorySummary {
  kind: 'victory' | 'captured';
  heroPet: SpriteInstance;
  enemyName: string;
  expGained: number;
  pearlsGained: number;
  evPoolGained: number;
  levelUp: LevelUpGain | null;
  costumeBonus?: CostumeBonus;
  captureDestination?: 'party' | 'storage';
  capturedSpeciesId?: string;
  capturedLevel?: number;
  capturedIsShiny?: boolean;
  capturedBallPath?: string;
  megaEligible?: boolean;
}

export interface V2DefeatSummary {
  defeatingEnemy: SpriteInstance;
  party: SpriteInstance[];
  counterTypes: ElementType[];
  recommendedCounterSpeciesId: string;
  recommendedCounterName: string;
  recommendedOwnedInParty: boolean;
  partyTotalCp: number;
}

export interface V2MegaCandidate {
  id: string;
  fromSpeciesId: string;
  toSpeciesId: string;
  element: ElementType;
  accentHex: string;
  accentColor: number;
  level: number;
  title: string;
  subtitle: string;
}

export const V2_MEGA_CANDIDATES: readonly V2MegaCandidate[] = [
  {
    id: 'huobaotu_mega',
    fromSpeciesId: 'huobaotu',
    toSpeciesId: 'yanjingtu',
    element: '火',
    accentHex: '#FF7A1A',
    accentColor: 0xff7a1a,
    level: 44,
    title: '火爆兔 → 炎晶兔',
    subtitle: '赤晶战甲觉醒 · 解锁「爆裂怒焰」',
  },
  {
    id: 'huaguanlu_mega',
    fromSpeciesId: 'huaguanlu',
    toSpeciesId: 'caojingshou',
    element: '草',
    accentHex: '#4ADE80',
    accentColor: 0x4ade80,
    level: 44,
    title: '花冠鹿 → 草晶兽',
    subtitle: '翡翠晶角觉醒 · 解锁「自然牢笼」',
  },
  {
    id: 'liebowang_mega',
    fromSpeciesId: 'liebowang',
    toSpeciesId: 'shuijingxiong',
    element: '水',
    accentHex: '#38BDF8',
    accentColor: 0x38bdf8,
    level: 44,
    title: '烈波王 → 水晶熊',
    subtitle: '沧海晶铠觉醒 · 解锁「海洋波涛」',
  },
];

export type PlateFamily = 'fire' | 'water' | 'grass' | 'gold' | 'arcane' | 'earth';

export function resolveOrbFamily(el: ElementType): PlateFamily {
  switch (el) {
    case '火':
    case '斗':
    case '龙':
      return 'fire';
    case '水':
      return 'water';
    case '草':
    case '虫':
    case '毒':
      return 'grass';
    case '电':
    case '圣':
      return 'gold';
    case '冰':
    case '超':
    case '鬼':
    case '恶':
    case '飞':
      return 'arcane';
    default:
      return 'earth';
  }
}

export function pickCounterRecommendation(
  enemy: SpriteInstance,
  party: readonly SpriteInstance[],
): {
  counterTypes: ElementType[];
  speciesId: string;
  name: string;
  ownedInParty: boolean;
} {
  const enemySp = getSpecies(enemy.speciesId);
  const counterTypes = getBestCounterTypes(enemySp.types);
  // Prefer an owned party counter matching ANY effective counter type (e.g. 水月狐 [水] vs 火爆兔 [火])
  for (const ct of counterTypes) {
    const owned = party.find((p) => getSpecies(p.speciesId).types.includes(ct));
    if (owned) {
      const sp = getSpecies(owned.speciesId);
      const prioritized = [ct, ...counterTypes.filter((t) => t !== ct)];
      return { counterTypes: prioritized, speciesId: sp.id, name: sp.name, ownedInParty: true };
    }
  }

  const primaryType = counterTypes[0];
  if (primaryType) {
    const flagship = ALL_SPECIES.find(
      (s) => s.types.includes(primaryType) && !s.isMega && s.baseStats.hp >= 80,
    );
    if (flagship) {
      return { counterTypes, speciesId: flagship.id, name: flagship.name, ownedInParty: false };
    }
  }

  const fallback = party[0] ? getSpecies(party[0].speciesId) : getSpecies('shuiyuehu');
  return {
    counterTypes: counterTypes.length > 0 ? counterTypes : ['水'],
    speciesId: fallback.id,
    name: fallback.name,
    ownedInParty: Boolean(party[0]),
  };
}

export function buildDefeatSummary(
  defeatingEnemy: SpriteInstance,
  party: SpriteInstance[],
  costumeBonus?: CostumeBonus,
): V2DefeatSummary {
  const rec = pickCounterRecommendation(defeatingEnemy, party);
  const partyTotalCp = party.reduce((sum, p) => sum + calcPetCp(p, costumeBonus), 0);
  return {
    defeatingEnemy,
    party,
    counterTypes: rec.counterTypes,
    recommendedCounterSpeciesId: rec.speciesId,
    recommendedCounterName: rec.name,
    recommendedOwnedInParty: rec.ownedInParty,
    partyTotalCp,
  };
}

/** Build a rich standalone preview Victory payload (with real Level-Up + stat delta) */
export function buildDemoVictorySummary(): V2VictorySummary {
  const hero = createSpriteInstance('huobaotu', 39, {
    gender: 'M',
    isStarter: true,
    crownTarget: 5,
    nature: '固执',
  });
  const enemy = createSpriteInstance('caojingshou', 42, { gender: 'M', crownTarget: 4 });
  const expGained = calcBattleExpReward(enemy, false, false);
  const pearlsGained = calcPearlReward(enemy.level, false);
  // Pre-seed EXP right near level threshold so demo cleanly demonstrates Lv.39 -> Lv.40 + new skill `焚天烈焰`!
  hero.exp = Math.max(0, expForLevel(hero.level) - Math.floor(expGained * 0.65));
  return {
    kind: 'victory',
    heroPet: hero,
    enemyName: getSpecies(enemy.speciesId).name,
    expGained,
    pearlsGained,
    evPoolGained: 30,
    levelUp: null,
    megaEligible: true,
  };
}

export function buildDemoDefeatSummary(): V2DefeatSummary {
  const boss = createSpriteInstance('huobaotu', 48, {
    gender: 'M',
    crownTarget: 5,
    nature: '固执',
  });
  const party: SpriteInstance[] = [
    createSpriteInstance('shuiyuehu', 40, { gender: 'F', crownTarget: 4, nature: '温和' }),
    createSpriteInstance('kelebing', 40, { gender: 'F', crownTarget: 4, nature: '谨慎' }),
    createSpriteInstance('mandouxiongmao', 38, { gender: 'M', crownTarget: 4, nature: '固执' }),
    createSpriteInstance('caojingshou', 40, { gender: 'M', crownTarget: 4, nature: '大胆' }),
  ];
  return buildDefeatSummary(boss, party);
}

export function buildDemoEvParty(): SpriteInstance[] {
  const p1 = createSpriteInstance('huobaotu', 40, {
    gender: 'M',
    isStarter: true,
    crownTarget: 5,
    nature: '固执',
  });
  p1.evs = { hp: 20, atk: 115, def: 10, spatk: 0, spdef: 5, spd: 85 };

  const p2 = createSpriteInstance('shandianliequan', 39, {
    gender: 'M',
    crownTarget: 4,
    nature: '急躁',
  });
  p2.evs = { hp: 0, atk: 60, def: 0, spatk: 60, spdef: 0, spd: 90 };

  const p3 = createSpriteInstance('shuiyuehu', 39, {
    gender: 'F',
    crownTarget: 4,
    nature: '温和',
  });
  p3.evs = { hp: 40, atk: 0, def: 20, spatk: 120, spdef: 30, spd: 50 };

  const p4 = createSpriteInstance('caojingshou', 42, {
    gender: 'M',
    crownTarget: 4,
    nature: '大胆',
  });
  p4.evs = { hp: 100, atk: 0, def: 80, spatk: 95, spdef: 60, spd: 40 };

  return [p1, p2, p3, p4];
}

export function cloneSpriteInstance(inst: SpriteInstance): SpriteInstance {
  return {
    ...inst,
    ivs: { ...inst.ivs },
    evs: { ...inst.evs },
    skillIds: [...inst.skillIds],
    skillPps: { ...inst.skillPps },
    learnedSkillIds: [...inst.learnedSkillIds],
    charms: [...inst.charms],
  };
}

export { MAX_EV_SINGLE, MAX_EV_TOTAL };
