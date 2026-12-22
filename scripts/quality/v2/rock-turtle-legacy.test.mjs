import assert from 'node:assert/strict';
import test from 'node:test';
import { SKILLS } from '../../../src/data/skills.ts';
import { createSpriteInstance } from '../../../src/engine/core.ts';
import { PartyV2 } from '../../../src/v2/party/PartyV2.tsx';
import { by, pick, preview } from './game.mjs';
import { click, copy, flush, one } from './support.mjs';
import { environment, launch, press } from '../battle/fixture.mjs';

function makeLegacyYanjiagui() {
  const pet = createSpriteInstance('yanjiagui', 52, {
    ivs: { hp: 22, atk: 24, def: 26, spatk: 18, spdef: 20, spd: 18 },
    nature: '固执',
    customSkills: ['yanbeng', 'dizhen', 'dadi_xuanwo', 'shuzui_zhijing'],
    rng: () => 0.4,
  });
  return {
    ...pet,
    uid: 'legacy-yanjiagui-ui',
    skillIds: ['yanbeng', 'dizhen', 'dadi_xuanwo', 'shuzui_zhijing'],
    learnedSkillIds: ['yanbeng', 'hudun', 'dizhen', 'shachen_bao', 'dadi_xuanwo', 'shuzui_zhijing'],
    skillPps: {
      yanbeng: SKILLS.yanbeng.pp,
      hudun: SKILLS.hudun.pp,
      dizhen: SKILLS.dizhen.pp,
      shachen_bao: SKILLS.shachen_bao.pp,
      dadi_xuanwo: SKILLS.dadi_xuanwo.pp,
      shuzui_zhijing: SKILLS.shuzui_zhijing.pp,
    },
  };
}

test('PartyV2 bag detail, direct skill swap, and SkillAwakenV2 recall keep legacy Yanjiagui shuzui_zhijing intact', async (t) => {
  const legacyTurtle = makeLegacyYanjiagui();
  const p = preview(t, (s) => {
    s.party = [legacyTurtle];
    s.followUid = legacyTurtle.uid;
    s.seenSpecies = Array.from(new Set([...s.seenSpecies, 'yanjiagui']));
    s.caughtSpecies = Array.from(new Set([...s.caughtSpecies, 'yanjiagui']));
  });

  p.draw(PartyV2);

  // 1. Bag detail renders Yanjiagui cleanly and switches to 精灵技能 tab showing 赎罪之境 in slot 3
  assert.ok(copy().includes('岩甲龟'));
  pick('party-tab-btn', 'skills');
  assert.ok(by('party-skill-slot', 3).textContent.includes('赎罪之境'));

  // 2. Select slot 3 (赎罪之境) and swap it out via direct learnable skill (护盾) -> 赎罪之境 moves to learnedSkillIds (never deleted!)
  pick('party-skill-slot', 3);
  pick('learn-skill', 'hudun');
  let afterSwapOut = p.read().party[0];
  assert.equal(afterSwapOut.skillIds[3], 'hudun');
  assert.equal(afterSwapOut.skillIds.includes('shuzui_zhijing'), false);
  assert.equal(afterSwapOut.learnedSkillIds.includes('shuzui_zhijing'), true);
  assert.equal(afterSwapOut.skillPps.shuzui_zhijing, SKILLS.shuzui_zhijing.pp);

  // 3. Open SkillAwakenV2 (技能替换 / 技能回忆) and recall 赎罪之境 back into slot 3
  const awakenEntry = one('.v2-pt-awaken-entry');
  assert.ok(awakenEntry.textContent.includes('技能替换'));
  click(awakenEntry);
  await flush();
  await flush();

  // Confirm 赎罪之境 appears in the SkillAwakenV2 recall pool
  assert.ok(by('awaken-pool', 'shuzui_zhijing').textContent.includes('赎罪之境'));
  pick('awaken-slot', 3);
  pick('awaken-pool', 'shuzui_zhijing');
  click(by('awaken-confirm', 'true'));

  const afterRecall = p.read().party[0];
  assert.equal(afterRecall.skillIds[3], 'shuzui_zhijing');
  assert.equal(afterRecall.learnedSkillIds.includes('shuzui_zhijing'), true);
  assert.equal(afterRecall.learnedSkillIds.includes('hudun'), true);
  assert.equal(afterRecall.skillPps.shuzui_zhijing, SKILLS.shuzui_zhijing.pp);
});

test('BattleV2 real combat executes legacy Yanjiagui shuzui_zhijing leaving foe at 1 HP and spending PP', async (t) => {
  const { until } = environment(t, 0.3);
  await launch({
    lead: 'yanjiagui',
    level: 60,
    skill: 'shuzui_zhijing',
    altSkill: 'dizhen',
    foe: 'huoxintu',
    foeLevel: 10,
    foeHp: 35,
  });

  // Verify shuzui_zhijing card is rendered and usable
  const moveCard = one('[data-v2-skill="shuzui_zhijing"]');
  assert.ok(moveCard.textContent.includes('赎罪之境'));
  await press('[data-v2-skill="shuzui_zhijing"]');

  // Wait for turn 2 (foe survives at 1 HP due to leaveOneHp and battle continues cleanly)
  await until(
    () => Boolean(document.querySelector('[data-v2-turn="2"] [data-v2-skill]:enabled')),
    'turn 2 after legacy shuzui_zhijing',
  );

  const enemyHpText = one('[data-v2-hp="enemy"]').textContent;
  assert.equal(Number(enemyHpText.split('/')[0]), 1, `expected enemy at 1 HP, got ${enemyHpText}`);
  const afterCard = one('[data-v2-skill="shuzui_zhijing"]');
  assert.ok(afterCard.textContent.includes('1/2'), `expected PP 1/2 after casting, got ${afterCard.textContent}`);
});
