import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import { act, all, click, mount, one, unmount } from '../dom.mjs';
import { choose, fresh, game, tick } from '../menus/kit.mjs';
import { audio } from '../../../src/engine/audio.ts';
import { BATTLE_SWITCH_STAGE_RESET_TIP, rememberBattleSpeed } from '../../../src/engine/battleSetup.ts';
import { bindPageAccount } from '../../../src/engine/pageAccount.ts';
import { validateFairBuilds } from '../../../server/pvp/roster.ts';
import { buildBattleSnapshot } from '../../../server/pvp/battleResolver.ts';
import { arena, blank } from '../pvp/arena.mjs';
import { setStageControl } from './v2-mock-stage.mjs';

const RULE_SELECTOR = '[data-battle-switch-rule="1"]';
const ranked = 'ranked_fair';
const fair = '/api/pvp/fair-team';
const board = '/api/pvp/leaderboard';
const history = '/api/pvp/history';

const hook = registerHooks({
  resolve(specifier, context, next) {
    const resolved = next(specifier, context);
    if (resolved.url === new URL('../../../src/v2/battle/battleStagePixi.ts', import.meta.url).href) {
      return { shortCircuit: true, url: new URL('./v2-mock-stage.mjs', import.meta.url).href };
    }
    return resolved;
  },
});

const { PvpArenaModal } = await import('../../../src/features/pvp/PvpArenaModal.tsx');
const { PvpClientController } = await import('../../../src/features/pvp/pvpClient.ts');
hook.deregister();

function setupPvp(t, { v2BattleEnabled = true } = {}) {
  setStageControl({ holdAttacks: false, holdFaints: false, latest: null });
  rememberBattleSpeed(1);
  const save = fresh();
  const ui = game(t, save);
  const sent = [];
  const client = new PvpClientController({
    sender: { send: (msg) => { sent.push(structuredClone(msg)); return true; } },
  });
  bindPageAccount(1);
  client.setConnectionStatus('connected');
  t.mock.method(audio, 'getState', () => ({ track: 'town' }));
  t.mock.method(audio, 'unlock', () => {});
  t.mock.method(audio, 'playBgm', () => {});
  t.mock.method(audio, 'stopBgm', () => {});
  const oldScroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = () => {};
  t.after(() => {
    unmount();
    bindPageAccount(null);
    setStageControl(null);
    rememberBattleSpeed(1);
    if (oldScroll) HTMLElement.prototype.scrollIntoView = oldScroll;
    else delete HTMLElement.prototype.scrollIntoView;
  });
  const routes = new Map([
    [fair, () => Response.json({ ok: true, builds: [], updatedAt: null })],
    [board, () => Response.json({ season: 'S0', mode: ranked, entries: [], selfRating: null })],
    [history, () => Response.json({ mode: 'all', matches: [] })],
  ]);
  ui.transport.mock.mockImplementation(async (url) => {
    const respond = routes.get(url.split('?')[0]);
    if (!respond) throw new Error('No local response for ' + url);
    return await respond();
  });
  return {
    ...ui,
    client,
    sent,
    show: () => mount(PvpArenaModal, {
      save,
      controller: client,
      currentUserId: 1,
      v2BattleEnabled,
      screenShakeEnabled: false,
      onToast: (s) => ui.toasts.push(s),
      onClose: ui.action('close'),
    }),
    receive: (msg) => act(() => { client.handleServerMessage(msg); }),
  };
}

function makeSnapshots() {
  const first = validateFairBuilds([
    { speciesId: 'youyalu', skillIds: ['zhuangji'], gender: 'M', nature: '平常', evs: blank },
    { speciesId: 'huoxintu', skillIds: ['huohua'], gender: 'M', nature: '固执', evs: blank },
  ]).normalizedParty;
  const second = validateFairBuilds([
    { speciesId: 'bobo', skillIds: ['zhuangji'], gender: 'F', nature: '平常', evs: blank },
  ]).normalizedParty;

  const state = arena(first, second);
  const normalSnap = buildBattleSnapshot(state, 'p1', 100);
  state.p1.party[0].hp = 0;
  state.p1.mustSwitch = true;
  const forcedSnap = buildBattleSnapshot(state, 'p1', 200);
  return { normalSnap, forcedSnap };
}

test('#125: PvpBattleV2 (PVP & town mirror primary) shows the rule tip in both voluntary and forced switch states', async (t) => {
  const ui = setupPvp(t, { v2BattleEnabled: true });
  const { normalSnap, forcedSnap } = makeSnapshots();

  ui.show();
  await tick();
  ui.receive({ type: 'pvp_match_found', roomId: normalSnap.roomId, mode: ranked, snapshot: normalSnap });
  await tick();

  assert.ok(one('[data-v2-pvp-battle="1"]'));
  assert.equal(all(RULE_SELECTOR).length, 0);

  // Open voluntary switch tray
  click(one('[data-v2-hex="party"]'));
  assert.equal(one(RULE_SELECTOR).textContent, BATTLE_SWITCH_STAGE_RESET_TIP);
  assert.ok(one(RULE_SELECTOR).closest('.v2-bat-party-rule-anchor'));

  // Return to skills -> hides tip
  click(one('[data-v2-hex="fight"]'));
  assert.equal(all(RULE_SELECTOR).length, 0);

  // Forced switch snapshot -> automatically switches to party tray with the rule tip
  ui.receive({ type: 'pvp_snapshot', snapshot: forcedSnap });
  await tick();
  assert.equal(one(RULE_SELECTOR).textContent, BATTLE_SWITCH_STAGE_RESET_TIP);
  assert.match(one('.v2-bat-replacement').textContent, /下一位派谁/);
});

test('#125: PvpBattleView (PVP & town mirror classic fallback) shows the rule tip in narration bar on voluntary and forced switches', async (t) => {
  const ui = setupPvp(t, { v2BattleEnabled: false });
  const { normalSnap, forcedSnap } = makeSnapshots();

  ui.show();
  await tick();
  ui.receive({ type: 'pvp_match_found', roomId: normalSnap.roomId, mode: ranked, snapshot: normalSnap });
  await tick();

  assert.ok(one('.pvp-gh-battle'));
  assert.equal(all(RULE_SELECTOR).length, 0);

  // Open voluntary switch tab
  choose('换精灵');
  assert.equal(one(RULE_SELECTOR).textContent, BATTLE_SWITCH_STAGE_RESET_TIP);
  assert.ok(one(RULE_SELECTOR).closest('.pvp-gh-narration'));

  // Back to skill tab -> hides tip
  choose('出招');
  assert.equal(all(RULE_SELECTOR).length, 0);

  // Forced switch snapshot -> opens bench and shows the rule tip in narration bar
  ui.receive({ type: 'pvp_snapshot', snapshot: forcedSnap });
  await tick();
  assert.equal(one(RULE_SELECTOR).textContent, BATTLE_SWITCH_STAGE_RESET_TIP);
  assert.match(one('.pvp-gh-narration-txt').textContent, /快选一位新伙伴上场/);
});
