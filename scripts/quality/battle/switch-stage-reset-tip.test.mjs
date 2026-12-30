import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { all, click, key, label, one } from '../dom.mjs';
import { environment, launch, press } from './fixture.mjs';
import { BATTLE_SWITCH_STAGE_RESET_TIP } from '../../../src/engine/battleSetup.ts';

const RULE_SELECTOR = '[data-battle-switch-rule="1"]';

test('#125: shared switch rule copy states stage reset and persistent status retention without forced-switch or jargon ambiguity', () => {
  assert.match(BATTLE_SWITCH_STAGE_RESET_TIP, /能力升降/);
  assert.match(BATTLE_SWITCH_STAGE_RESET_TIP, /重置/);
  assert.match(BATTLE_SWITCH_STAGE_RESET_TIP, /持久异常状态保留/);
  assert.doesNotMatch(BATTLE_SWITCH_STAGE_RESET_TIP, /主动换宠|清除所有状态|stages|buff|debuff|PvP|PvE/i);
});

test('#125: BattleV2 (PVE primary) shows the rule tip on voluntary and forced switches, hides it on skill/bag tabs, and keeps stage-reset + Bill blessing semantics intact', async (t) => {
  const { until } = environment(t, 0.3);
  await launch({
    backup: true,
    skill: 'xuqi',
    foeSkill: 'xuqi',
    props: { billBlessingStages: 2 },
  });

  // Hidden on default skill tab
  assert.equal(all(RULE_SELECTOR).length, 0);

  // Boost ATK +1 on top of Bill's +2 opening blessing (ATK reaches +3)
  await press('[data-v2-skill]');
  await until(() => document.querySelector('[data-v2-turn="2"] [data-v2-skill]:enabled'), 'turn 2 after boost');
  assert.match(document.body.textContent, /大善人比尔祝福/);
  assert.match(document.body.textContent, /攻击\+3/);

  // Open voluntary switch panel -> rule tip visible inside sunlit pill, zero broken hitboxes
  await press('[data-v2-hex=party]');
  const ruleEl = one(RULE_SELECTOR);
  assert.equal(ruleEl.textContent, BATTLE_SWITCH_STAGE_RESET_TIP);
  assert.ok(ruleEl.closest('.v2-bat-party-rule-anchor'), 'rendered inside anchored sunlit pill');

  // Switch back to fight / bag -> rule tip hides cleanly
  await press('[data-v2-hex=fight]');
  assert.equal(all(RULE_SELECTOR).length, 0);
  await press('[data-v2-hex=bag]');
  assert.equal(all(RULE_SELECTOR).length, 0);

  // Voluntary switch still executes cleanly and resets combat boost back to Bill's opening baseline (+2)
  await press('[data-v2-hex=party]');
  await press('[data-v2-switch-idx="1"]');
  await until(() => document.querySelector('[data-v2-turn="3"] [data-v2-skill]:enabled'), 'turn 3 after switch');
  assert.doesNotMatch(document.body.textContent, /攻击\+3/);
  assert.match(document.body.textContent, /攻击\+2/);

  // Forced switch (faint) also displays the exact same non-misleading rule tip
  await launch({
    hp: 1,
    level: 4,
    foeLevel: 40,
    foeSkill: 'zhuangji',
    backup: true,
    skill: 'xuqi',
  });
  await press('[data-v2-skill]');
  await until(() => document.querySelector('[data-v2-switch-idx="1"]'), 'forced switch party panel');
  assert.equal(one(RULE_SELECTOR).textContent, BATTLE_SWITCH_STAGE_RESET_TIP);
  assert.match(one('.v2-bat-replacement').textContent, /下一位派谁/);
});

test('#125: classic BattleStage / BattleHudDeck (PVE fallback) shows the rule tip in both voluntary and forced switch panels without breaking Escape or switch flow', async (t) => {
  const { until } = environment(t, 0.3);
  await launch({
    classic: true,
    backup: true,
    skill: 'xuqi',
    foeSkill: 'xuqi',
  });

  // Hidden on default skill deck
  assert.equal(all(RULE_SELECTOR).length, 0);

  // Open voluntary switch dock
  click(label('精灵'));
  assert.equal(one(RULE_SELECTOR).textContent, BATTLE_SWITCH_STAGE_RESET_TIP);
  assert.equal(all('.battle-hd-bench-force').length, 0);

  // Escape closes back to skills and hides the tip
  assert.equal(key('Escape'), true);
  assert.equal(all(RULE_SELECTOR).length, 0);

  // Forced switch pairs the forced prompt with the rule tip on a single header row
  await launch({
    classic: true,
    hp: 1,
    level: 4,
    foeLevel: 40,
    foeSkill: 'zhuangji',
    backup: true,
    skill: 'xuqi',
  });
  await press('.battle-hd-skill-card');
  await until(() => document.querySelector('.battle-hd-bench-force'), 'classic forced switch');
  assert.equal(one(RULE_SELECTOR).textContent, BATTLE_SWITCH_STAGE_RESET_TIP);
  assert.match(one('.battle-hd-bench-force').textContent, /请选择下一位出战伙伴/);
});

test('#125: BattleV2.css keeps rule pill non-blocking and obeys V2 art discipline', () => {
  const css = fs
    .readFileSync(new URL('../../../src/v2/battle/BattleV2.css', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const anchorRule = css.match(/\.v2-bat-party-rule-anchor\s*\{([^}]*)\}/);
  assert.ok(anchorRule, 'Expected .v2-bat-party-rule-anchor CSS rule');
  assert.match(anchorRule[1], /pointer-events\s*:\s*none/i);
  assert.doesNotMatch(css, /backdrop-filter\s*:/i);
  assert.doesNotMatch(css, /transition\s*:\s*all\b/i);
});
