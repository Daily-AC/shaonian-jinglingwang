// Run with node --import tsx scripts/verify-v2-battle-save.mjs.
import assert from 'node:assert/strict';
import { createFreshSave, ensureV3State } from '../src/engine/save.ts';
import { getSkill } from '../src/data/skills.ts';
import { calcDamage, createDefaultStages, createSpriteInstance } from '../src/engine/core.ts';
import { captureHpFloor } from '../src/v2/battle/battleTypes.ts';
import { STORY_EPISODES } from '../src/data/storyEpisodes.ts';
import { buildStoryBattlePreset } from '../src/v2/overworld/storyRuntime.ts';
import {
  buildBrawlBattlePayload, buildThreeMemberPlayerTeam, buildTianjiBattlePayload,
  buildTianjiOpponentLineup, rollBrawlMatchup, buildKingWarBattlePayload,
  buildIllusionBattlePayload, buildDreamTowerBattlePayload, DREAM_TOWER_WEDGES,
} from '../src/v2/arena/battleCenterPresets.ts';
import { applyV2BattleResultToSave, buildLiveWildBattlePreset } from '../src/v2/runtime/v2CloudBridge.ts';

function outcome(updatedParty, result = 'win') {
  return {
    updatedParty, outcome: result, consumedItems: { potion_mid: 1 },
    earnedPearls: result === 'win' ? 42 : 0, earnedStamps: 0, earnedItems: [],
    earnedExp: 0, pendingEvolveUids: [], turns: 1, turnsPlayed: 1,
    playerDeaths: 0, anyLeveledUp: false,
  };
}

// A grass opponent must not heal from damage the starter never took.
const grass = createSpriteInstance('mianmianqiu', 5, { rng: () => 0.5 });
const water = createSpriteInstance('boboxiong', 6, { rng: () => 0.5 });
const drain = (hp, protectLastHp) => calcDamage(
  grass, { ...water, hp }, getSkill('xiaoye_xiqu'), 'clear',
  createDefaultStages(), createDefaultStages(), { rng: () => 0.5, protectLastHp },
);
assert.equal(drain(1, true).drainHeal, 0);
assert.equal(drain(5, true).drainHeal, 2);
assert.deepEqual(drain(water.hp, true), drain(water.hp, false));
assert.equal(drain(1, false).drainHeal, drain(water.hp, false).drainHeal);

const checks = [];
function check(label, fn) {
  try { fn(); } catch (e) { checks.push([label, e.message.slice(0, 80)]); }
}

let cases = 0;
for (const count of [1, 6]) {
  const save = ensureV3State(createFreshSave(0, 'Sample', 'F', 'Test', 'boboxiong'));
  while (save.party.length < count) save.party.push(createSpriteInstance('bobo', 14));
  save.storage.push(createSpriteInstance('kele', 9));
  save.items.potion_mid = 3;
  const original = structuredClone(save);
  const presets = STORY_EPISODES.filter(ep => ep.playable && ep.battleHook)
    .map(ep => [ep.id, buildStoryBattlePreset(ep, save.starterId), true]);
  presets.push(['tianji', buildTianjiBattlePayload(save,
    buildThreeMemberPlayerTeam(save.party, 10, 'test').team, buildTianjiOpponentLineup(10)).preset, false]);
  presets.push(['brawl', buildBrawlBattlePayload(save, rollBrawlMatchup(save, 42)).preset, false]);
  for (const [name, preset, isStoryBattle] of presets) {
    for (const result of ['win', 'lose', 'escape']) {
      cases++;
      check(`${name}/${count}/${result}`, () => {
        const { nextSave } = applyV2BattleResultToSave(save, outcome(preset.buildPlayerParty(), result),
          { isStoryBattle, isOverrideTeam: preset.isOverrideTeam });
        assert.deepEqual(nextSave.party, original.party);
        assert.deepEqual(nextSave.storage, original.storage);
        assert.deepEqual(nextSave.items, original.items);
        assert.equal(nextSave.pearls, original.pearls + (result === 'win' ? 42 : 0));
        assert.equal(preset.isOverrideTeam, true);
        assert.deepEqual(save, original);
      });
    }
  }

  if (count === 6) save.party[0].hp = 0;
  const opts = { isStoryBattle: false, isOverrideTeam: false };
  for (const { preset } of [
    buildKingWarBattlePayload(save, 0),
    buildDreamTowerBattlePayload(save, 1, DREAM_TOWER_WEDGES[0]),
    buildIllusionBattlePayload(save, save.party.filter(p => p.hp > 0)),
  ]) {
    check(preset.id, () => {
      const party = preset.buildPlayerParty();
      party[0].hp = 1;
      const { nextSave } = applyV2BattleResultToSave(save, outcome(party), opts);
      assert.deepEqual(nextSave.party.map(p => p.uid), save.party.map(p => p.uid));
      assert.equal(nextSave.party.find(p => p.uid === party[0].uid).hp, 1);
    });
  }
  const wild = buildLiveWildBattlePreset(save, 'route11', { speciesId: 'bobo', level: 5, name: 'Sample' });
  const lesson = { ...wild, tutorialMode: 'capture' };
  assert.equal(captureHpFloor(wild, {}), 0);
  assert.equal(captureHpFloor(lesson, {}), 1);
  assert.equal(captureHpFloor(lesson, save.items), 0);
  assert.equal(captureHpFloor({ ...lesson, canCatch: false }, {}), 0);
  assert.equal(captureHpFloor({ ...lesson, forbidItems: true }, {}), 0);
  const catchResult = {
    ...outcome(wild.buildPlayerParty(), 'caught'), caughtSprite: wild.buildEnemyParty()[0],
    caughtBallId: 'ball_normal', consumedItems: { ball_normal: 1, potion_mid: 1 },
  };
  const { nextSave, caughtToStorage } = applyV2BattleResultToSave(save, catchResult, opts);
  assert.equal(caughtToStorage, count === 6);
  assert.equal(nextSave.items.potion_mid, 2);
  assert.equal((caughtToStorage ? nextSave.storage : nextSave.party).at(-1).uid, catchResult.caughtSprite.uid);
  const storyWild = STORY_EPISODES.find(ep => ep.playable && ep.battleHook?.kind === 'wild');
  const storyOpts = { isStoryBattle: true, isOverrideTeam: true };
  const noBalls = { ...save, items: {} };
  const empty = buildStoryBattlePreset(storyWild, save.starterId, noBalls.items);
  assert.ok(!empty.initialBag.some(item => item.itemId.startsWith('ball_')));
  const storyCatch = { ...catchResult, updatedParty: empty.buildPlayerParty() };
  assert.equal(applyV2BattleResultToSave(noBalls, storyCatch, storyOpts), null);
  const storyResult = applyV2BattleResultToSave(save, storyCatch, storyOpts);
  assert.equal(storyResult.nextSave.items.ball_normal, save.items.ball_normal - 1);
  assert.equal(storyResult.nextSave.items.potion_mid, save.items.potion_mid);
  assert.deepEqual(storyResult.nextSave.party.slice(0, count), save.party);
  for (const bad of [[], [...save.party, save.party[0]], save.party.map(() => createSpriteInstance('bobo', 6))]) {
    check('stale party', () => assert.equal(applyV2BattleResultToSave(save, outcome(bad), opts), null));
  }
}
console.log({ temporaryCases: cases, failed: checks.length, sample: checks.slice(0, 2) });
assert.equal(checks.length, 0);
