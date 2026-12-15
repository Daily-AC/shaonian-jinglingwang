import assert from 'node:assert/strict';
import { test } from 'node:test';
import { all, mount } from '../dom.mjs';
import { tick } from '../menus/kit.mjs';
import { arena, attack, blank, turn } from '../pvp/arena.mjs';
import { validateFairBuilds } from '../../../server/pvp/roster.ts';
import { buildBattleSnapshot } from '../../../server/pvp/battleResolver.ts';
import { PvpBattleView } from '../../../src/features/pvp/PvpBattleView.tsx';
import { rig } from './bench.mjs';

function entrant(speciesId, skillId, nickname) {
  const checked = validateFairBuilds([{ speciesId, skillIds: [skillId], gender: 'M', nature: '平常', evs: blank, nickname }]);
  assert.equal(checked.ok, true);
  return checked.normalizedParty;
}

// Feed both players the exact same turn events. Their self/foe positions on
// screen must be mirrored even when both pets have identical nicknames.
function resolve(first, second, { depleted = false, random = 0.7 } = {}) {
  const state = arena(first, second);
  if (depleted) state.p1.party[0].skillPps.zhuanao = 0;
  const snapshots = () => ['p1', 'p2'].map(side => buildBattleSnapshot(state, side, 100));
  const before = snapshots();
  const { events, order, wasSpeedTie } = turn(state, attack(), attack(), random);
  const after = snapshots();
  return { before, after, events, order, wasSpeedTie };
}

const numbers = () => all('.bf13-pvp-popup-anchor').map(el => [
  parseFloat(el.style.left) < 640 ? 'self' : 'opponent',
  Number(el.querySelector('.bf13-dmg-num').textContent),
]);

async function display(ui, replay, viewer) {
  ui.client.returnToLobby();
  ui.show();
  await tick();
  ui.receive({ type: 'pvp_match_found', snapshot: replay.before[viewer] });
  ui.receive({
    type: 'pvp_turn_resolved', turn: 1, roomId: replay.before[viewer].roomId, events: replay.events,
    order: replay.order, wasSpeedTie: replay.wasSpeedTie, snapshot: replay.after[viewer],
  });
  ui.advance(140);
  const burst = all('.bf13-vfx-burst')[0];
  const center = parseFloat(burst.style.left) + Number(burst.getAttribute('width')) / 2;
  assert.equal(parseFloat(burst.style.top) + Number(burst.getAttribute('height')) / 2, 374);
  ui.advance(1040);
  return center;
}

test('a 31-point hit and 62-point counter display the real loss on each target from both seats', async t => {
  const ui = rig(t);
  const replay = resolve(entrant('huoxintu', 'zhuanao'), entrant('yanjingtu', 'hanmolabi'));
  assert.deepEqual(replay.events.filter(e => e.kind === 'damage').map(e => [e.side, e.damage]), [['p2', 31], ['p1', 62]]);
  assert.equal(replay.before[0].yourParty[0].hp - replay.after[0].yourParty[0].hp, 62);
  assert.match(replay.events.at(-1).text, /反弹 2 倍伤害（62）/);
  assert.equal(await display(ui, replay, 0), 964);
  assert.deepEqual(numbers(), [['opponent', -31], ['self', -62]]);
  ui.close();
  assert.equal(await display(ui, replay, 1), 316);
  assert.deepEqual(numbers(), [['self', -31], ['opponent', -62]]);
  ui.advance(1100);
  assert.deepEqual(numbers(), []);
});

test('struggle damage and recoil appear on different sides and the counter remains on the attacker', async t => {
  const ui = rig(t);
  const replay = resolve(entrant('huoxintu', 'zhuanao'), entrant('yanjingtu', 'hanmolabi'), { depleted: true });
  assert.deepEqual(replay.events.filter(e => e.kind === 'damage').map(e => [e.side, e.damage]), [['p2', 31], ['p1', 10], ['p1', 62]]);
  assert.match(replay.events[2].text, /反冲/);
  await display(ui, replay, 0);
  assert.deepEqual(numbers(), [['opponent', -31], ['self', -10], ['self', -62]]);
  ui.close();
  await display(ui, replay, 1);
  assert.deepEqual(numbers(), [['self', -31], ['opponent', -10], ['opponent', -62]]);
});

test('opponents with matching nicknames display the one-point immunity hit and ordinary hit on the correct pets', async t => {
  const ui = rig(t);
  const replay = resolve(entrant('youyalu', 'zhuangji', '同名'), entrant('diaodenggui', 'guisi', '同名'));
  assert.deepEqual(replay.events.filter(e => e.kind === 'damage').map(e => [e.side, e.damage]), [['p1', 78], ['p2', 1]]);
  await display(ui, replay, 0);
  assert.deepEqual(numbers(), [['self', -78], ['opponent', -1]]);
  assert.equal(all('.bf13-dmg-badge--immune')[0].textContent, '免疫 · 1伤');
  ui.close();
  await display(ui, replay, 1);
  assert.deepEqual(numbers(), [['opponent', -78], ['self', -1]]);
});

test('an existing text-only battle log can still show ordinary points where structured values are absent', t => {
  const ui = rig(t);
  const replay = resolve(entrant('huoxintu', 'huohua'), entrant('youyalu', 'zhuangji'));
  const lines = replay.events.map(({ text, kind }, i) => ({ text, kind, turn: 1, id: i + 1 }));
  const update = mount(PvpBattleView, {
    snapshot: replay.before[0], connectionStatus: 'connected', battleLog: [],
    pendingAction: null, opponentDisconnectedUntil: null, serverTimeOffsetMs: 0, lastMatchEnd: null,
  });
  update({ snapshot: replay.after[0], battleLog: lines });
  ui.advance(1180);
  assert.deepEqual(numbers(), [['self', -31], ['opponent', -119]]);
});

test('equal HP sharing propagates a real zero without inventing a one-point hit', async t => {
  const ui = rig(t);
  const replay = resolve(entrant('jiqiaomoling', 'tongsheng_gongsi'), entrant('jiqiaomoling', 'tongsheng_gongsi'));
  assert.deepEqual(replay.events.filter(e => e.kind === 'damage').map(e => e.damage), [0, 0]);
  await display(ui, replay, 0);
  assert.deepEqual(all('.bf13-dmg-num').map(el => el.textContent), ['0', '0']);
  assert.equal(replay.after[0].yourParty[0].hp, replay.before[0].yourParty[0].hp);
});
