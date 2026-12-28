import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildBattleSnapshot } from '../../../server/pvp/battleResolver.ts';
import { bindPageAccount } from '../../../src/engine/pageAccount.ts';
import { selectSlotForEffects } from '../../../src/engine/slotEffects.ts';
import { PvpClientController, createStandalonePvpTransport } from '../../../src/features/pvp/pvpClient.ts';
import { act, one } from '../dom.mjs';
import { choose, tick } from '../menus/kit.mjs';
import { arena } from '../pvp/arena.mjs';
import { rig } from './bench.mjs';

const target = { nickname: '夏至', quwanId: '70000002', rule: 'fair_100' };
const enter = (version, slotIndex = 0) =>
  selectSlotForEffects(slotIndex, Promise.resolve({ slotIndex, version }));
const challenge = { slotIndex: 0, rule: target.rule, targetQuwanId: target.quwanId };
function battle(roomId, version = 10) {
  const room = { ...arena(), roomId, isTownMirror: true, isBotMatch: true,
    mirrorTargetQuwanId: target.quwanId, mirrorRule: target.rule, botSourceNickname: target.nickname };
  room.p2.isBot = true;
  const snapshot = buildBattleSnapshot(room, 'p1', 200);
  const found = { type: 'pvp_match_found', roomId, mode: room.mode, snapshot };
  const end = { type: 'pvp_match_end', roomId, mode: room.mode, season: room.season, turns: 1, durationMs: 3000,
    winnerUserId: 1, reason: 'ko', ratingBefore: 1000, ratingAfter: 1000, ratingDelta: 0,
    isTownMirror: true, isBotMatch: true, mirrorTargetQuwanId: target.quwanId, mirrorRule: target.rule,
    townMirrorReward: { pearlsGranted: 120, dailyRewardedCount: 1, dailyRewardLimit: 3, dailyCapReached: false,
      targetAlreadyRewarded: false, updatedSlot: { slotIndex: 0, version, pearls: 2120, stamps: 0 } },
    snapshot: { ...snapshot, phase: 'ended', endReason: 'ko', winnerUserId: 1 } };
  return { found, end, resync: { type: 'pvp_snapshot', snapshot },
    turn: { type: 'pvp_turn_resolved', roomId, turn: 1, events: [], snapshot },
    ack: { type: 'pvp_action_ack', roomId, turn: 1, action: 'skill', index: 0 } };
}

test('initial mirror request and play again both carry the original cloud selection', async t => {
  const ui = rig(t);
  await enter(7);
  const rewards = [];
  ui.show({ autoMirrorSparTarget: target, onTownMirrorReward: id => rewards.push(id) });
  await tick();
  const first = battle('first');
  assert.equal(ui.sent[0].selectedVersion, 7);
  ui.receive(first.found);
  ui.receive(first.end);
  await tick();
  choose('再来一局！', one('[aria-label="对战结算"]'));
  await tick();
  assert.equal(ui.sent.length, 2);
  assert.deepEqual(ui.sent[1], ui.sent[0]);
  ui.receive(first.end);
  ui.receive(first.resync);
  ui.receive({ type: 'pvp_error', roomId: first.found.roomId, code: 'ROOM_NOT_FOUND', message: '对战结束' });
  assert.equal(ui.client.getState().lastMatchEnd, null);
  assert.equal(ui.client.getState().pendingLobby, 'queue');
  assert.deepEqual(rewards, ['first']);
});

for (const cause of ['role', 'account', 'save']) {
  test('a pending pre-spar flush cannot launch after a change of ' + cause, async t => {
    const ui = rig(t);
    await enter(5);
    const flush = Promise.withResolvers();
    let calls = 0;
    ui.show({ autoMirrorSparTarget: target, onFlushSaveBeforePvp: () => { calls++; return flush.promise; } });
    await tick();
    assert.equal(calls, 1);
    if (cause === 'role') await enter(6);
    if (cause === 'account') { bindPageAccount(2); bindPageAccount(1); await enter(5); }
    flush.resolve(cause !== 'save');
    await tick();
    assert.deepEqual(ui.sent, []);
  });
}

test('late mirror events cannot restore a prior view or replace a new room, including same-slot reuse', async t => {
  const ui = rig(t);
  await enter(5);
  const client = ui.client;
  const receipts = [];
  client.subscribeMirrorRewards(id => receipts.push(id));
  const old = battle('old', 6);
  assert.equal(client.startTownMirrorSpar(challenge), true);
  client.handleServerMessage(old.found);
  assert.equal(client.getState().view, 'battle');
  client.returnToLobby();
  await enter(7);
  for (const message of [old.found, old.resync, old.turn, old.ack, old.end]) client.handleServerMessage(message);
  assert.equal(client.getState().view, 'lobby');
  assert.equal(client.getState().snapshot, null);
  assert.equal(client.getState().lastMatchEnd, null);
  assert.equal(client.getState().pendingAction, null);
  assert.deepEqual(client.getState().battleLog, []);
  assert.deepEqual(receipts, []);
  const next = battle('next', 8);
  assert.equal(client.startTownMirrorSpar(challenge), true);
  assert.equal(ui.sent.at(-1).selectedVersion, 7);
  client.handleServerMessage(next.found);
  for (const message of [old.ack, old.turn, old.end, old.resync]) client.handleServerMessage(message);
  assert.equal(client.getState().snapshot.roomId, 'next');
  client.handleServerMessage(next.end);
  assert.deepEqual(receipts, ['next']);
  assert.equal(client.getState().lastMatchEnd.roomId, 'next');
  client.returnToLobby();
  bindPageAccount(2);
  await enter(1);
  client.handleServerMessage(battle('foreign', 2).end);
  assert.deepEqual(receipts, ['next']);
  assert.equal(client.getState().lastMatchEnd, null);
});

test('a transient disconnect recovers its own room, while a background credit cannot reopen a finished view', async t => {
  const ui = rig(t);
  const c = ui.client;
  await enter(7);
  const receipts = [];
  c.subscribeMirrorRewards(id => receipts.push(id));
  const active = battle('active', 8);
  c.startTownMirrorSpar(challenge);
  c.handleServerMessage(active.found);
  c.setConnectionStatus('disconnected');
  c.setConnectionStatus('connected');
  assert.equal(ui.sent.at(-1).type, 'pvp_reconnect');
  assert.equal(ui.sent.at(-1).roomId, 'active');
  assert.equal(ui.sent.at(-1).slotIndex, 0);
  assert.equal(ui.sent.at(-1).selectedVersion, 7);
  c.handleServerMessage(active.resync);
  assert.equal(c.getState().snapshot.roomId, 'active');
  c.handleServerMessage(active.end);
  c.returnToLobby();
  const later = battle('later', 9);
  c.handleServerMessage(later.end);
  c.handleServerMessage(later.end);
  assert.deepEqual(receipts, ['active', 'later']);
  assert.equal(c.getState().view, 'lobby');
  assert.equal(c.getState().snapshot, null);
  assert.equal(c.getState().lastMatchEnd, null);
});

test('a replaced standalone socket cannot clear the live connection or dispatch a late reward', async t => {
  const ui = rig(t);
  await enter(8);
  const sockets = [];
  const Original = globalThis.WebSocket;
  globalThis.WebSocket = class {
    static OPEN = 1;
    static CONNECTING = 0;
    constructor() { this.readyState = 1; sockets.push(this); }
    send() {}
    close() { this.readyState = 3; }
  };
  t.after(() => { globalThis.WebSocket = Original; });
  const controller = new PvpClientController();
  const transport = createStandalonePvpTransport(controller);
  const receipts = [];
  controller.subscribeMirrorRewards(id => receipts.push(id));
  transport.connect();
  const stale = sockets[0];
  stale.onopen();
  transport.disconnect();
  transport.connect();
  sockets[1].onopen();
  act(() => {
    stale.onmessage({ data: JSON.stringify(battle('late', 9).end) });
    stale.onclose();
  });
  assert.equal(controller.getState().connectionStatus, 'connected');
  assert.deepEqual(receipts, []);
  sockets[1].onclose({ code: 4001 });
  ui.advance(9000);
  assert.equal(sockets.length, 2);
  assert.equal(controller.getState().connectionStatus, 'disconnected');
  transport.disconnect();
});

test('a delayed role-change error cannot lock a different page or cancel its pending queue', async t => {
  rig(t);
  let locks = 0;
  const controller = new PvpClientController({
    sender: { send: () => true }, onMirrorRoleChanged: () => { locks++; },
  });
  const stale = { type: 'pvp_error', code: 'MIRROR_ROLE_CHANGED', message: '出战角色已变更' };
  await enter(5);
  controller.startTownMirrorSpar(challenge);
  controller.handleServerMessage(stale);
  assert.equal(locks, 1);
  assert.equal(controller.getState().pendingLobby, null);
  await enter(6);
  controller.joinQueue({ mode: 'ranked_fair', fairBuilds: [] });
  controller.handleServerMessage(stale);
  assert.equal(locks, 1);
  assert.equal(controller.getState().pendingLobby, 'queue');
});
