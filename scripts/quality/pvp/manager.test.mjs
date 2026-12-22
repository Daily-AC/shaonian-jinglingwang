import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import {
  createSystemScheduler, createVirtualScheduler, PVP_WAITING_ROOM_TTL_MS, PvpRoomManager,
} from '../../../server/pvp/roomManager.ts';
import { PvpStore } from '../../../server/pvp/store.ts';
import { fighter } from './arena.mjs';

const fresh = { activeRooms: 0, waitingRooms: 0, queuedRankedFair: 0, queuedCasualFree: 0 };
const ranked = { mode: 'ranked_fair', fairBuilds: [fighter()] };
const casual = { mode: 'casual_free', party: [fighter()] };
const queue = (details = ranked) => ({ type: 'pvp_queue_join', ...details });
const host = (details = ranked) => ({ type: 'pvp_room_create', ...details });
const visit = (roomCode, details = ranked) => ({ type: 'pvp_room_join', roomCode, ...details });
const leave = (roomId) => ({ type: 'pvp_room_leave', roomId });
const reconnect = (roomId) => ({ type: 'pvp_reconnect', roomId });
const move = (roomId, turn = 1, action = 'skill', index = 0) => ({ type: 'pvp_action', roomId, turn, action, index });

function setup(t, options = {}) {
  const scheduler = createVirtualScheduler(1000);
  const reports = [];
  let seq = 0;
  const db = new DatabaseSync(':memory:');
  const store = new PvpStore(db, { now: scheduler.now });
  const manager = new PvpRoomManager({
    store, scheduler, seedFactory: () => 888, idFactory: () => 'local-' + ++seq,
    codeFactory: () => 'ab12cd', onTelemetry: (...args) => reports.push(args), ...options,
  });
  t.after(() => { manager.dispose(); db.close(); });

  function player(userId, name = 's' + userId) {
    const packets = [];
    manager.registerConnection(name, { userId, quwanId: 'q' + userId, displayName: '用户' + userId },
      { send: (msg) => packets.push(msg) });
    const send = (msg) => {
      assert.equal(manager.handleMessage(name, msg), true);
      return packets.at(-1);
    };
    return { name, packets, send, last: () => packets.at(-1), drop: () => manager.handleDisconnect(name) };
  }
  return { player, manager, scheduler, reports, store };
}

test('virtual scheduler resolves ties by insertion order, supports nested tasks and never runs backwards', () => {
  const time = createVirtualScheduler(100);
  const order = [];
  const retained = time.setTimeout(() => order.push(time.now()), 12);
  const cancel = time.setTimeout(() => order.push('cancelled'), 2);
  time.clearTimeout(String(retained));
  time.clearTimeout(cancel);
  time.setTimeout(() => { order.push('a'); time.setTimeout(() => order.push('nested'), 0); }, 5);
  time.setTimeout(() => order.push('b'), 5);
  time.setTimeout(() => order.push('now'), -1);
  assert.equal(time.pendingCount(), 4);
  assert.equal(time.advanceBy(-100), 1);
  assert.equal(time.now(), 100);
  assert.equal(time.advanceBy(4), 0);
  assert.equal(time.advanceToNextTimer(), 105);
  assert.deepEqual(order, ['now', 'a', 'b', 'nested']);
  assert.equal(time.advanceBy(10), 1);
  assert.equal(time.now(), 115);
  assert.equal(order.at(-1), 112);
  assert.equal(time.pendingCount(), 0);
  assert.equal(time.advanceToNextTimer(), null);
  assert.equal(createVirtualScheduler().now(), 1_765_000_000_000);
});

test('the live clock cancels real handles and ignores null handles', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 200 });
  const time = createSystemScheduler();
  assert.equal(time.now(), 200);
  let ticks = 0;
  const token = time.setTimeout(() => ticks++, 25);
  time.setTimeout(() => ticks++, 25);
  time.clearTimeout(null);
  time.clearTimeout(undefined);
  time.clearTimeout(token);
  t.mock.timers.tick(24);
  assert.equal(ticks, 0);
  t.mock.timers.tick(1);
  assert.equal(ticks, 1);
});

test('invalid PvP frames return a specific error only on a registered PvP connection', (t) => {
  const { player, manager } = setup(t);
  const a = player(1);
  assert.equal(manager.handleMessage('absent', queue()), false);
  for (const payload of ['{', Buffer.from('oops'), null, { type: 'chat' }]) {
    assert.equal(manager.handleMessage(a.name, payload), false);
  }
  assert.equal(a.packets.length, 0);
  const bad = { type: 'pvp_queue_join', mode: 'wrong' };
  for (const payload of [bad, JSON.stringify(bad), Buffer.from(JSON.stringify(bad))]) {
    assert.deepEqual(a.send(payload), { type: 'pvp_error', code: 'BAD_MESSAGE', message: '无效的对战指令格式' });
  }
  assert.equal(a.send(reconnect()).code, 'NO_ACTIVE_ROOM');
  assert.equal(a.send(reconnect('none')).code, 'ROOM_NOT_FOUND');
  assert.equal(a.send(move('none')).code, 'ROOM_NOT_FOUND');
  assert.equal(a.send(visit('ABCD')).code, 'ROOM_NOT_FOUND');
  assert.equal(a.send(queue({ mode: 'ranked_fair', party: [] })).code, 'INVALID_ROSTER');
  assert.equal(a.send(host({ mode: 'casual_free', party: [] })).code, 'INVALID_ROSTER');
  assert.deepEqual(manager.getStats(), fresh);
});

test('matchmaking separates tracks and accepts a single action per side before awarding both ratings', (t) => {
  const { player, manager, scheduler, store, reports } = setup(t);
  const a = player(1);
  const b = player(2);
  const c = player(3);
  assert.equal(manager.getSnapshotForUser(1), null);
  assert.deepEqual(a.send(queue()), { type: 'pvp_queued', mode: 'ranked_fair', queueSize: 1, activeMatchCount: 0, queuedAt: 1000 });
  assert.equal(a.send(queue({ ...ranked, nickname: '  灯火  ' })).queueSize, 1);
  assert.equal(b.send(queue(casual)).mode, 'casual_free');
  assert.deepEqual(manager.getStats(), { ...fresh, queuedCasualFree: 1, queuedRankedFair: 1 });
  assert.deepEqual(b.send({ type: 'pvp_queue_leave' }), { type: 'pvp_queue_left', reason: 'user' });
  const found = b.send(queue());
  const room = found.roomId;
  assert.equal(found.type, 'pvp_match_found');
  assert.equal(found.snapshot.yourSide, 'p2');
  assert.equal(a.last().snapshot.yourSide, 'p1');
  assert.equal(found.snapshot.p1.nickname, '灯火');
  assert.equal(found.snapshot.p2.nickname, '用户2');
  assert.equal(found.snapshot.turnDeadlineAt, 21_000);
  assert.equal(found.snapshot.roomCode, null);
  assert.equal(manager.getActiveRoomIdForUser(2), room);
  assert.deepEqual(manager.getSnapshotForUser(2), found.snapshot);
  assert.equal(manager.getSnapshotForUser(2, 'missing'), null);
  assert.equal(manager.getSnapshotForUser(3, room), null);
  assert.equal(c.send(move(room)).code, 'UNAUTHORIZED_ACTOR');
  assert.equal(c.send(reconnect(room)).code, 'UNAUTHORIZED_ACTOR');
  assert.equal(c.send(leave(room)).code, 'NOT_IN_ROOM');
  assert.equal(a.send(queue()).code, 'ALREADY_IN_BATTLE');
  assert.equal(a.send(host()).code, 'ALREADY_IN_BATTLE');
  assert.equal(a.send(visit('ABCD')).code, 'ALREADY_IN_BATTLE');
  assert.equal(a.send(move(room, 3)).code, 'STALE_TURN');
  assert.deepEqual(a.send(move(room)), { type: 'pvp_action_ack', roomId: room, action: 'skill', turn: 1, index: 0 });
  assert.equal(a.send(move(room)).code, 'ACTION_ALREADY_SUBMITTED');
  const result = b.send(move(room));
  assert.equal(result.type, 'pvp_turn_resolved');
  assert.equal(result.turn, 1);
  assert.deepEqual(result.order, ['p1', 'p2']);
  assert.equal(result.wasSpeedTie, true);
  assert.deepEqual(a.last().events, result.events);
  assert.equal(result.snapshot.turn, 2);
  assert.equal(result.snapshot.p2.submittedAction, false);
  assert.equal(scheduler.pendingCount(), 1);
  scheduler.advanceBy(567);
  const end = b.send(move(room, 2, 'forfeit'));
  assert.equal(end.type, 'pvp_match_end');
  assert.equal(end.reason, 'forfeit');
  assert.equal(end.winnerUserId, 1);
  assert.equal(end.ratingBefore, 1000);
  assert.equal(end.ratingAfter, 984);
  assert.equal(end.ratingDelta, -16);
  assert.equal(a.last().ratingDelta, 16);
  assert.equal(end.snapshot.p1.rating, 1016);
  assert.equal(end.durationMs, 567);
  assert.equal(end.turns, 2);
  assert.deepEqual(manager.getStats(), fresh);
  assert.equal(scheduler.pendingCount(), 0);
  assert.equal(manager.getActiveRoomIdForUser(1), null);
  assert.equal(store.getRecentMatches()[0].winnerUserId, 1);
  assert.ok(reports.some(([type, id, payload]) => type === 'pvp_queue' && id === 1 && payload.action === 'join'));
  assert.equal(reports.filter(([type]) => type === 'pvp_match_end').length, 1);
});

test('private rooms expire, reject duplicate hosts and do not inherit the waiting timer', (t) => {
  const { player, manager, scheduler } = setup(t);
  const a = player(1);
  const b = player(2);
  assert.equal(PVP_WAITING_ROOM_TTL_MS, 600000);
  a.send(queue());
  const ticket = a.send(host(casual));
  assert.deepEqual(ticket, {
    type: 'pvp_room_created', roomId: 'local-1', mode: 'casual_free', roomCode: 'AB12CD', expiresAt: 601000,
  });
  assert.equal(a.packets.at(-2).reason, 'cancelled');
  assert.equal(a.send(host()).code, 'ALREADY_HOSTING_ROOM');
  assert.equal(a.send(visit(ticket.roomCode)).code, 'ALREADY_HOSTING_ROOM');
  assert.equal(b.send(visit(ticket.roomCode, {})).code, 'INVALID_ROSTER');
  assert.equal(b.last().roomId, ticket.roomId);
  assert.deepEqual(manager.getStats(), { ...fresh, waitingRooms: 1 });
  scheduler.advanceBy(599999);
  assert.equal(manager.getStats().waitingRooms, 1);
  scheduler.advanceBy(1);
  assert.equal(a.last().code, 'ROOM_EXPIRED');
  assert.equal(b.send(visit(ticket.roomCode, casual)).code, 'ROOM_NOT_FOUND');
  const next = a.send(host());
  assert.deepEqual(a.send(leave(next.roomId)), { type: 'pvp_queue_left', reason: 'user' });
  assert.equal(scheduler.pendingCount(), 0);
  const current = a.send(host());
  b.send(queue(casual));
  const started = b.send(visit(current.roomCode));
  assert.equal(started.roomId, current.roomId);
  assert.equal(started.snapshot.roomCode, current.roomCode);
  assert.equal(b.packets.at(-2).reason, 'cancelled');
  assert.equal(scheduler.pendingCount(), 1);
  assert.equal(a.send(leave(current.roomId)).reason, 'forfeit');
  assert.equal(b.last().winnerUserId, 2);
  assert.equal(scheduler.pendingCount(), 0);
});

test('auto choices respect an already submitted move, and advancing the turn cap ends play once', (t) => {
  const { player, scheduler, manager } = setup(t, { maxTurns: 2, turnTimeoutMs: 200, store: null });
  const a = player(1);
  const b = player(2);
  a.send(queue());
  const { roomId } = b.send(queue());
  a.send(move(roomId));
  assert.equal(scheduler.advanceBy(199), 0);
  assert.equal(scheduler.advanceBy(1), 1);
  assert.equal(a.last().type, 'pvp_turn_resolved');
  assert.deepEqual(a.last().events.filter((e) => e.kind === 'timeout_auto').map((e) => e.side), ['p2']);
  assert.equal(a.last().snapshot.turnDeadlineAt, 1400);
  assert.equal(scheduler.advanceToNextTimer(), 1400);
  assert.equal(a.last().reason, 'draw');
  assert.equal(a.last().ratingDelta, 0);
  assert.equal(b.last().ratingDelta, 0);
  assert.equal(a.packets.at(-2).events.filter((e) => e.kind === 'timeout_auto').length, 2);
  assert.equal(manager.getStats().activeRooms, 0);
  assert.equal(scheduler.pendingCount(), 0);
});

test('stale sockets cannot reclaim a seat; reconnect restores pending choices up to the grace deadline', (t) => {
  const { player, manager, scheduler, reports } = setup(t, { turnTimeoutMs: 90_000 });
  const a = player(1);
  const b = player(2);
  a.send(queue());
  const { roomId } = b.send(queue());
  const replacement = player(1, 'new');
  a.drop();
  assert.equal(manager.handleMessage(a.name, move(roomId)), false);
  assert.equal(manager.getSnapshotForUser(1).p1.connected, true);
  replacement.send(move(roomId));
  replacement.drop();
  assert.deepEqual(b.last(), {
    type: 'pvp_opponent_status', roomId, connected: false, reconnectDeadlineAt: 31_000,
  });
  assert.equal(scheduler.pendingCount(), 2);
  assert.equal(manager.getSnapshotForUser(2).opponentDisconnectedUntil, 31_000);
  scheduler.advanceBy(29_999);
  const resumed = player(1, 'back');
  assert.deepEqual(b.last(), { type: 'pvp_opponent_status', roomId, connected: true, reconnectDeadlineAt: null });
  assert.equal(scheduler.pendingCount(), 1);
  const report = resumed.send(reconnect());
  assert.equal(report.type, 'pvp_snapshot');
  assert.equal(report.snapshot.p1.submittedAction, true);
  assert.equal(report.snapshot.yourSide, 'p1');
  assert.equal(b.send(move(roomId)).turn, 1);
  resumed.drop();
  scheduler.advanceBy(30_000);
  assert.equal(b.last().winnerUserId, 2);
  assert.equal(b.last().reason, 'disconnect_timeout');
  assert.equal(reports.filter(([type]) => type === 'pvp_disconnect').length, 2);
  assert.deepEqual(manager.getStats(), fresh);
  assert.equal(scheduler.pendingCount(), 0);
});

test('when both timeouts expire together the stored match is a draw', (t) => {
  const { player, scheduler, store, manager } = setup(t, { turnTimeoutMs: 1000, reconnectGraceMs: 50 });
  const a = player(1);
  const b = player(2);
  a.send(queue());
  b.send(queue());
  a.drop();
  b.drop();
  assert.equal(scheduler.advanceBy(49), 0);
  assert.equal(scheduler.advanceBy(1), 1);
  assert.equal(store.getRecentMatches()[0].winnerUserId, null);
  assert.deepEqual(manager.getStats(), fresh);
  assert.equal(scheduler.pendingCount(), 0);
});

test('casual play loads the chosen saved party, ignoring submitted stats, while ranked mode uses validated builds', (t) => {
  const saves = new Map();
  const requested = [];
  const { player, manager } = setup(t, {
    resolveUserSave: (id, slot) => {
      requested.push([id, slot]);
      return saves.get(id);
    },
  });
  const a = player(1);
  const b = player(2);
  assert.equal(a.send(queue(casual)).code, 'NO_SAVE_ROSTER');
  saves.set(1, { party: [] });
  assert.equal(a.send(host(casual)).code, 'NO_SAVE_ROSTER');
  saves.set(1, { party: [{ speciesId: 'bad' }] });
  assert.equal(a.send(queue(casual)).code, 'INVALID_ROSTER');
  saves.set(1, { playerName: '小红', party: [fighter(['zhuanao'], { level: 2 })] });
  const payload = JSON.stringify({ ...host(casual), slotIndex: 2 });
  const ticket = a.send(payload);
  assert.deepEqual(requested.at(-1), [1, 2]);
  assert.equal(b.send(visit(ticket.roomCode)).code, 'NO_SAVE_ROSTER');
  assert.equal(b.last().roomId, ticket.roomId);
  saves.set(2, { party: [false] });
  assert.equal(b.send(visit(ticket.roomCode)).code, 'INVALID_ROSTER');
  saves.set(2, { playerName: '小蓝', party: [fighter()] });
  const match = b.send(Buffer.from(JSON.stringify({ ...visit(ticket.roomCode), slotIndex: 1 })));
  assert.deepEqual(requested.at(-1), [2, 1]);
  assert.equal(match.snapshot.p1.nickname, '小红');
  assert.equal(match.snapshot.p2.nickname, '小蓝');
  assert.equal(match.snapshot.p1.party[0].level, 2);
  assert.equal(match.snapshot.p2.party[0].level, 100);
  b.send(leave(ticket.roomId));
  a.send(queue(ranked));
  b.send(queue(ranked));
  assert.equal(manager.getSnapshotForUser(1).p1.party[0].level, 100);
  assert.equal(manager.getSnapshotForUser(1).p1.nickname, '小红');
});

test('room allocation retries collisions; cancellation, disposal and observer failures leave no timers', (t) => {
  const { player, scheduler, manager } = setup(t, { onTelemetry: () => { throw Error('offline observer'); } });
  const a = player(1);
  const b = player(2);
  a.send(host());
  const another = b.send(host());
  assert.match(another.roomCode, /^R[A-Z0-9]{5}$/);
  assert.notEqual(another.roomCode, a.last().roomCode);
  b.drop();
  assert.equal(manager.getStats().waitingRooms, 1);
  const c = player(3);
  const d = player(4);
  c.send(queue());
  d.send(queue());
  c.drop();
  const e = player(5);
  e.send(queue(casual));
  e.drop();
  assert.equal(manager.getStats().queuedCasualFree, 0);
  assert.equal(scheduler.pendingCount(), 3);
  manager.dispose();
  assert.equal(scheduler.pendingCount(), 0);
  assert.deepEqual(manager.getStats(), fresh);
  assert.equal(manager.handleMessage(d.name, queue()), false);
});

test('default room identifiers and a failed transport do not prevent cleanup', () => {
  const manager = new PvpRoomManager();
  const data = [];
  const register = (id, send) => manager.registerConnection(String(id), {
    userId: id, quwanId: 'local-' + id, displayName: 'tester',
  }, { send });
  try {
    register(1, (msg) => data.push(msg));
    register(2, () => { throw Error('closed transport'); });
    manager.handleMessage('1', host());
    const first = data.at(-1);
    assert.match(first.roomCode, /^[A-HJ-NP-Z2-9]{6}$/);
    assert.match(first.roomId, /^pvp_[a-f0-9-]{36}$/);
    manager.handleMessage('2', visit(first.roomCode));
    assert.equal(data.at(-1).type, 'pvp_match_found');
    assert.equal(manager.getStats().activeRooms, 1);
    manager.handleMessage('1', move(first.roomId, 1, 'forfeit'));
    assert.equal(data.at(-1).reason, 'forfeit');
  } finally {
    manager.dispose();
  }
});

test('callbacks delivered after cancellation never expire a replacement room or resolve a later turn', (t) => {
  // Model timeout callbacks that are already queued when clearTimeout runs.
  const due = [];
  const scheduler = {
    now: () => 1000,
    setTimeout(fn) { due.push(fn); return due.length; },
    clearTimeout() {},
  };
  const { player, manager } = setup(t, { scheduler });
  const a = player(1);
  const b = player(2);
  const session = a.send(host());
  a.send(leave(session.roomId));
  const current = a.send(host());
  due[0]();
  assert.deepEqual(a.last(), current);
  const { roomId } = b.send(visit(current.roomCode));
  due[1]();
  assert.equal(manager.getActiveRoomIdForUser(1), roomId);
  const turnOne = due[2];
  a.send(move(roomId));
  b.send(move(roomId));
  turnOne();
  assert.equal(manager.getSnapshotForUser(1).turn, 2);
  const turnTwo = due[3];
  b.send(move(roomId, 2));
  turnTwo();
  assert.deepEqual(a.last().events.filter((e) => e.kind === 'timeout_auto').map((e) => e.side), ['p1']);
  const turnThree = due[4];
  b.drop();
  const timeout = due[5];
  const back = player(2, 'fresh');
  timeout();
  assert.equal(manager.getSnapshotForUser(1).p2.connected, true);
  assert.equal(back.send(leave(roomId)).reason, 'forfeit');
  timeout();
  turnThree();
  const count = a.packets.length;
  a.send(leave(roomId));
  assert.equal(a.packets.length, count);
  assert.deepEqual(manager.getStats(), fresh);
});
