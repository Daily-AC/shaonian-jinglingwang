import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { act, clock, key, mount, one } from '../dom.mjs';
import { createSpriteInstance } from '../../../src/engine/core.ts';
import { audio } from '../../../src/engine/audio.ts';
import { display } from './presentation.mjs';
import { BattleStage } from '../../../src/components/BattleStage.tsx';

const hook = registerHooks({
  resolve(specifier, context, next) {
    const resolved = next(specifier, context);
    if (resolved.url === new URL('../../../src/v2/battle/battleStagePixi.ts', import.meta.url).href) {
      return { shortCircuit: true, url: new URL('./presentation.mjs', import.meta.url).href };
    }
    return resolved;
  },
});
const { BattleV2Adapter } = await import('../../../src/components/BattleV2Adapter.tsx');
const { BattleV2 } = await import('../../../src/v2/battle/BattleV2.tsx');
hook.deregister();
export { display, BattleV2 };
export function fixture(spec = {}) {
  const {
    skill = 'huohua',
    foeSkill = 'zhuangji',
    lead = 'huoxintu',
    foe = 'mianmianqiu',
    level = 85,
    foeLevel = 4,
    hp,
    foeHp,
  } = spec;
  const pet = (id, level, move) =>
    createSpriteInstance(id, level, { customSkills: [move], crownTarget: 3, rng: () => 0.4 });
  const first = pet(lead, level, skill);
  const target = pet(foe, foeLevel, foeSkill);
  if (hp != null) first.hp = hp;
  if (foeHp != null) target.hp = foeHp;
  if (spec.altSkill) {
    first.skillIds.push(spec.altSkill);
    first.skillPps[spec.altSkill] = 8;
  }
  const party = spec.backup ? [first, pet('youyalu', 5, 'zhuangji')] : [first];
  const config = {
    mode: 'wild',
    canCatch: true,
    canEscape: true,
    allowGentleStrike: true,
    title: '野生遭遇',
    weather: 'clear',
    terrain: 'grass',
    bgImage: './assets/maps/map_route11.jpg',
    enemyTeam: [target],
    ...spec.config,
  };
  if (spec.another) config.enemyTeam = [target, pet('bobo', 4, 'zhuangji')];
  if (spec.temporary) config.playerOverrideTeam = [pet('youyalu', 10, 'hudun')];
  const props = {
    config,
    party,
    timerEnabled: false,
    inventory: { ball_normal: 3 },
    onFinish: () => {},
    ...spec.props,
  };
  return { config, party, target, props };
}
export function environment(t, roll = 0.3) {
  clock(t);
  t.mock.method(Math, 'random', () => roll);
  t.mock.method(HTMLCanvasElement.prototype, 'getContext', () => null);
  t.mock.method(window, 'requestAnimationFrame', () => 1);
  t.mock.method(window, 'cancelAnimationFrame', () => {});
  t.mock.method(audio, 'playBgm', () => {});
  t.mock.method(audio, 'playSfx', () => {});
  const tick = async (ms = 500) =>
    act(async () => {
      t.mock.timers.tick(ms);
      await Promise.resolve();
    });
  const until = async (test, label = 'next step', max = 60) => {
    for (let i = 0; i < max; i++) {
      if (test()) return;
      await tick(560);
    }
    assert.fail('Timed out: ' + label + ' ' + document.body.textContent.slice(-240));
  };
  return { tick, until };
}
export const press = async (selector) =>
  act(async () => {
    one(selector).click();
  });
export async function launch(spec = {}) {
  const { props, ...rest } = fixture(spec);
  let fallback = false,
    result;
  const component = spec.classic ? BattleStage : BattleV2Adapter;
  let update;
  await act(async () => {
    update = mount(component, {
      onFallbackClassic: () => {
        fallback = true;
      },
      ...props,
      onFinish: (v) => {
        result = v;
      },
    });
  });
  assert.equal(fallback, false, 'stage failed');
  if (spec.classic) key('Enter');
  return { ...rest, props, result: () => result, update };
}
