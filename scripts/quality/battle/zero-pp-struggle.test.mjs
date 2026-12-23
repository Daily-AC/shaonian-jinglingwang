import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, key, label, one } from '../dom.mjs';
import { display, environment, launch, press } from './fixture.mjs';
import { ALL_SKILLS, getSkill, SKILLS, STRUGGLE_SKILL, STRUGGLE_SKILL_ID } from '../../../src/data/skills.ts';
import {
  createSpriteInstance,
  getSkillRemainingPp,
  hasUsableSkillPp,
  pickAiSkill,
  resolveExecutableSkill,
  STRUGGLE_SKILL as CORE_STRUGGLE_SKILL,
} from '../../../src/engine/core.ts';
import { STRUGGLE_SKILL as SERVER_STRUGGLE_SKILL } from '../../../server/pvp/engineBridge.ts';
import { resolvePvpSkill } from '../../../src/features/pvp/pvpTurnChoreography.ts';

const readyTurn = (classic, turn = 2) =>
  classic
    ? document.body.textContent.includes(`第 ${turn} 回合`) &&
      document.querySelector('.battle-hd-skill-card:enabled')
    : document.querySelector(`[data-v2-turn="${turn}"] [data-v2-skill]:enabled`);

const playerHp = (classic) =>
  Number(one(classic ? '.battle-hd-hp-val' : '[data-v2-hp=player]').textContent.split('/')[0]);

function makeDepletedPair({
  playerSkillIds = ['huohua', 'diyu_zhanche'],
  playerPps = { huohua: 0, diyu_zhanche: 0 },
  enemySkillIds = ['xuqi'],
  enemyPps = { xuqi: 20 },
  playerLevel = 30,
  enemyLevel = 30,
  playerHpOverride,
  enemyHpOverride,
} = {}) {
  const player = createSpriteInstance('huoxintu', playerLevel, {
    customSkills: playerSkillIds,
    crownTarget: 3,
    rng: () => 0.4,
  });
  player.skillPps = { ...playerPps };
  if (playerHpOverride !== undefined) player.hp = playerHpOverride;

  const enemy = createSpriteInstance('bobo', enemyLevel, {
    customSkills: enemySkillIds,
    crownTarget: 3,
    rng: () => 0.4,
  });
  enemy.skillPps = { ...enemyPps };
  if (enemyHpOverride !== undefined) enemy.hp = enemyHpOverride;

  return { player, enemy };
}

test('#117/#118: STRUGGLE_SKILL is unified across data, core engine, PvP server bridge and PvP choreography without polluting catalog', () => {
  assert.strictEqual(CORE_STRUGGLE_SKILL, STRUGGLE_SKILL);
  assert.strictEqual(SERVER_STRUGGLE_SKILL, STRUGGLE_SKILL);
  assert.strictEqual(getSkill(STRUGGLE_SKILL_ID), STRUGGLE_SKILL);
  assert.strictEqual(resolvePvpSkill(STRUGGLE_SKILL_ID), STRUGGLE_SKILL);
  assert.strictEqual(resolvePvpSkill(undefined, '【火芯兔】使出了「全力挣扎」！'), STRUGGLE_SKILL);

  assert.deepEqual(STRUGGLE_SKILL, {
    id: '__struggle__',
    name: '全力挣扎',
    type: '普',
    category: '物理',
    power: 45,
    accuracy: 999,
    pp: 1,
    recoil: 0.35,
    description: '招式次数耗尽时的背水一击，会承受反冲伤害。',
    vfx: 'impact',
  });
  assert.equal(SKILLS[STRUGGLE_SKILL_ID], undefined);
  assert.equal(ALL_SKILLS.some((sk) => sk.id === STRUGGLE_SKILL_ID), false);
});

test('#117/#118: pure engine helpers reject 0-PP moves while any PP remains and resolve to STRUGGLE_SKILL when all PP are zero', () => {
  const pet = createSpriteInstance('huoxintu', 20, {
    customSkills: ['huohua', 'zhuangji'],
    rng: () => 0.4,
  });

  // Partial 0 PP
  pet.skillPps = { huohua: 0, zhuangji: 4 };
  assert.equal(hasUsableSkillPp(pet), true);
  assert.equal(getSkillRemainingPp(pet, 'huohua'), 0);
  assert.equal(getSkillRemainingPp(pet, 'zhuangji'), 4);
  assert.equal(resolveExecutableSkill(pet, 'huohua'), null);
  assert.equal(resolveExecutableSkill(pet, STRUGGLE_SKILL_ID), null);
  assert.equal(resolveExecutableSkill(pet, 'diyu_zhanche'), null);
  assert.equal(resolveExecutableSkill(pet, 'zhuangji')?.id, 'zhuangji');

  // All 0 PP (including negative guard)
  pet.skillPps = { huohua: -1, zhuangji: 0 };
  assert.equal(hasUsableSkillPp(pet), false);
  assert.equal(getSkillRemainingPp(pet, 'huohua'), 0);
  assert.strictEqual(resolveExecutableSkill(pet, 'huohua'), STRUGGLE_SKILL);
  assert.strictEqual(resolveExecutableSkill(pet, 'zhuangji'), STRUGGLE_SKILL);
  assert.strictEqual(resolveExecutableSkill(pet, STRUGGLE_SKILL_ID), STRUGGLE_SKILL);

  // Enemy AI all 0 PP falls back to STRUGGLE_SKILL_ID instead of original ultimates
  const foe = createSpriteInstance('youyalu', 20, {
    customSkills: ['feiye_kuaidao', 'zhicai'],
    rng: () => 0.4,
  });
  foe.skillPps = { feiye_kuaidao: 0, zhicai: 0 };
  assert.equal(pickAiSkill(foe, pet, 'clear', { rng: () => 0.5 }), STRUGGLE_SKILL_ID);
  assert.equal(pickAiSkill({ ...foe, skillIds: [], skillPps: {} }, pet, 'clear', { rng: () => 0.5 }), STRUGGLE_SKILL_ID);
});

for (const classic of [false, true]) {
  const mode = classic ? 'Classic BattleStage' : 'HD BattleV2';

  test(`#117/#118 (${mode}): partial 0 PP disables exhausted move and blocks execution while remaining PP moves stay usable`, async (t) => {
    const { until } = environment(t, 0.4);
    const { player, enemy } = makeDepletedPair({
      playerSkillIds: ['diyu_zhanche', 'huohua'],
      playerPps: { diyu_zhanche: 0, huohua: 3 },
      enemySkillIds: ['xuqi'],
      enemyPps: { xuqi: 20 },
    });

    await launch({
      classic,
      props: { party: [player] },
      config: { enemyTeam: [enemy], canCatch: false, allowGentleStrike: false },
    });

    const buttons = all(classic ? '.battle-hd-skill-card' : '[data-v2-skill]');
    assert.equal(buttons.length, 2);
    assert.equal(buttons[0].disabled, true);
    assert.match(buttons[0].textContent, /地狱战车/);
    assert.equal(buttons[1].disabled, false);
    assert.match(buttons[1].textContent, /火花/);

    if (classic) {
      // Pressing hotkey '1' for a 0-PP skill must NOT fire the move
      assert.equal(key('1'), false);
      assert.equal(one('.battle-hd-stage').getAttribute('data-battle-phase'), 'input');
    }

    // Clicking the available move executes normally and deducts 1 PP
    await act(async () => {
      buttons[1].click();
    });
    await until(() => readyTurn(classic, 2), `${mode} partial PP move turn`);
    if (!classic) {
      assert.equal(display.attacks[0].skill.id, 'huohua');
      assert.match(all('[data-v2-skill]')[1].textContent, /2\/20/);
    } else {
      assert.match(all('.battle-hd-skill-card')[1].textContent, /PP 2\/20/);
    }
  });

  test(`#117/#118 (${mode}): all 0 PP switches skill plates to Struggle, deals 35% recoil, and preserves 0 PP without polluting skillPps`, async (t) => {
    const { until } = environment(t, 0.4);
    const { player, enemy } = makeDepletedPair({
      playerSkillIds: ['huohua', 'diyu_zhanche'],
      playerPps: { huohua: 0, diyu_zhanche: 0 },
      enemySkillIds: ['xuqi'],
      enemyPps: { xuqi: 20 },
      playerLevel: 30,
      enemyLevel: 30,
    });

    const { result } = await launch({
      classic,
      props: { party: [player] },
      config: { enemyTeam: [enemy], canCatch: false, allowGentleStrike: false },
    });

    const buttons = all(classic ? '.battle-hd-skill-card' : '[data-v2-skill]');
    assert.equal(buttons.length, 2);
    for (const btn of buttons) {
      assert.equal(btn.disabled, false);
      assert.match(btn.textContent, /全力挣扎/);
      assert.match(btn.textContent, /物理/);
      assert.match(btn.textContent, /45/);
      assert.match(btn.textContent, /0\//);
    }

    // Hover/focus tooltip also reflects STRUGGLE_SKILL rather than the depleted original skill
    act(() => {
      buttons[0].focus();
    });
    const tip = one(classic ? '[data-testid=battle-skill-tooltip]' : '.v2-bat-skill-tip');
    assert.match(tip.textContent, /全力挣扎/);
    assert.match(tip.textContent, /反冲伤害/);

    const hpBefore = playerHp(classic);
    await press(classic ? '.battle-hd-skill-card' : '[data-v2-skill]');
    await until(() => readyTurn(classic, 2), `${mode} struggle turn`);

    const hpAfter = playerHp(classic);
    if (!classic) {
      const playerCue = display.attacks.find((c) => c.attackerSide === 'player');
      assert.ok(playerCue, 'player struggle attack recorded');
      assert.equal(playerCue.skill.id, STRUGGLE_SKILL_ID);
      assert.equal(playerCue.skill.name, '全力挣扎');
      const expectedRecoil = Math.max(1, Math.floor(playerCue.damage * 0.35));
      assert.equal(hpBefore - hpAfter, expectedRecoil);
    } else {
      assert.ok(hpAfter < hpBefore, `expected recoil HP loss (${hpAfter} < ${hpBefore})`);
    }

    // Original skill PP remains 0/max and no __struggle__ key leaks into persisted skillPps on exit
    const nextButtons = all(classic ? '.battle-hd-skill-card' : '[data-v2-skill]');
    assert.match(nextButtons[0].textContent, /0\/20/);
    assert.match(nextButtons[1].textContent, /0\/5/);

    // Verify retreat/settlement party snapshot does not pollute skillPps with __struggle__
    if (classic) {
      await act(async () => {
        label('逃跑').click();
      });
      await until(() => Boolean(result()), 'classic escape result');
      const savedPet = result().updatedParty[0];
      assert.equal(savedPet.skillPps.huohua, 0);
      assert.equal(savedPet.skillPps.diyu_zhanche, 0);
      assert.equal(savedPet.skillPps[STRUGGLE_SKILL_ID], undefined);
    } else {
      await press('[data-v2-hex=run]');
      await act(async () => {
        all('.v2-bat-modal-actions button')[1].click();
      });
      await until(() => Boolean(result()), 'HD escape result');
      const savedPet = result().updatedParty[0];
      assert.equal(savedPet.skillPps.huohua, 0);
      assert.equal(savedPet.skillPps.diyu_zhanche, 0);
      assert.equal(savedPet.skillPps[STRUGGLE_SKILL_ID], undefined);
    }
  });

  test(`#117/#118 (${mode}): timeout auto-move with all 0 PP executes STRUGGLE_SKILL with 35% recoil`, async (t) => {
    const { tick, until } = environment(t, 0.4);
    const { player, enemy } = makeDepletedPair({
      playerSkillIds: ['diyu_zhanche'],
      playerPps: { diyu_zhanche: 0 },
      enemySkillIds: ['xuqi'],
      enemyPps: { xuqi: 20 },
      playerLevel: 30,
      enemyLevel: 30,
    });

    await launch({
      classic,
      props: { party: [player], timerEnabled: true },
      config: {
        enemyTeam: [enemy],
        canCatch: false,
        allowGentleStrike: false,
        forcedTimerEnabled: true,
      },
    });

    const hpBefore = playerHp(classic);
    // Advance countdown to 0 so timeout auto-move fires
    for (let i = 0; i < 25; i++) {
      await tick(1000);
      if (readyTurn(classic, 2)) break;
    }
    await until(() => readyTurn(classic, 2), `${mode} timeout struggle turn`);

    const hpAfter = playerHp(classic);
    assert.ok(hpAfter < hpBefore, `${mode} timeout struggle should inflict recoil (${hpAfter} < ${hpBefore})`);
    if (!classic) {
      const playerCue = display.attacks.find((c) => c.attackerSide === 'player');
      assert.equal(playerCue?.skill.id, STRUGGLE_SKILL_ID);
      assert.equal(hpBefore - hpAfter, Math.max(1, Math.floor(playerCue.damage * 0.35)));
    }
  });

  test(`#117/#118 (${mode}): enemy AI with all 0 PP executes STRUGGLE_SKILL and suffers 35% recoil instead of repeating original move`, async (t) => {
    const { until } = environment(t, 0.4);
    const { player, enemy } = makeDepletedPair({
      playerSkillIds: ['xuqi'],
      playerPps: { xuqi: 20 },
      enemySkillIds: ['diyu_zhanche', 'huohua'],
      enemyPps: { diyu_zhanche: 0, huohua: 0 },
      playerLevel: 30,
      enemyLevel: 30,
    });
    const enemyHpBefore = enemy.hp;

    await launch({
      classic,
      props: { party: [player] },
      config: { enemyTeam: [enemy], canCatch: false, allowGentleStrike: false },
    });

    await press(classic ? '.battle-hd-skill-card' : '[data-v2-skill]');
    await until(() => readyTurn(classic, 2), `${mode} enemy AI struggle turn`);

    if (!classic) {
      const enemyCue = display.attacks.find((c) => c.attackerSide === 'enemy');
      assert.ok(enemyCue, 'enemy struggle attack recorded');
      assert.equal(enemyCue.skill.id, STRUGGLE_SKILL_ID);
      assert.equal(enemyCue.skill.name, '全力挣扎');
      const expectedRecoil = Math.max(1, Math.floor(enemyCue.damage * 0.35));
      const enemyHpText = one('[data-v2-hp=enemy]').textContent;
      assert.equal(Number(enemyHpText.split('/')[0]), enemyHpBefore - expectedRecoil);
    } else {
      // Enemy used recoil struggle against player's non-damaging xuqi, so enemy HP bar drops below 100%
      const width = parseFloat(one('.hp-bar-slant-right .hp-fill').style.width);
      assert.ok(width < 100, `expected enemy HP gauge < 100% after struggle recoil, got ${width}%`);
    }
  });
}
