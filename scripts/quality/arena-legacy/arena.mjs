import { game, fresh } from '../menus/kit.mjs';
import { BattleCenterModal } from '../../../src/components/BattleCenterModal.tsx';
import { createSpriteInstance } from '../../../src/engine/core.ts';

export function roster(...levels) {
  const save = fresh();
  const species = ['huoxintu', 'youyalu', 'bobo', 'mianmianqiu', 'huobaotu', 'nuanyingwu'];
  if (levels.length) {
    save.party = levels.map((level, i) => ({
      ...createSpriteInstance(species[i], level, { rng: () => 0.4, crownTarget: 3, isStarter: i === 0 }),
      uid: 'fixture_' + i,
    }));
    save.followUid = save.party[0].uid;
  }
  return save;
}

// The modal hands a launch request to the battle owner. Do not award
// victories here: those belong to App after an actual battle result.
export function arena(t, mode, { save = fresh(), launch, roll = 0.5, ...props } = {}) {
  const g = game(t, save);
  const original = structuredClone(save);
  const matches = [],
    rounds = [];
  const random = t.mock.method(Math, 'random', () => roll);
  const patch = g.open(BattleCenterModal, {
    initialMode: mode,
    onLaunchMatch: (match) => {
      matches.push(match);
      return launch?.(match);
    },
    onChangeTianjiMatch: (series) => rounds.push(series),
    ...props,
  });
  return { g, original, matches, rounds, patch, random };
}
