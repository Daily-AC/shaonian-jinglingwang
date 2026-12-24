import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import {
  PVP_BOT_OFFER_DELAY_MS,
  PvpRoomManager,
  createVirtualScheduler,
} from '../../../server/pvp/roomManager.ts';
import { PvpStore } from '../../../server/pvp/store.ts';
import { LEGACY_EVENT_CODES, TELEMETRY_CODES } from '../../../shared/telemetryTaxonomy.ts';
import { BreadcrumbTracker } from '../../../src/features/ops/breadcrumbs.ts';
import { forwardPvpClientTelemetry } from '../../../src/features/ops/trackers.ts';
import {
  PvpClientController,
  createDefaultFairTeam,
  resolvePvpMatchDurationMs,
  resolvePvpMatchEndResult,
} from '../../../src/features/pvp/pvpClient.ts';
import { fighter } from './arena.mjs';

function makeSnapshot(overrides = {}) {
  const yourSide = overrides.yourSide ?? 'p1';
  const p1UserId = overrides.p1UserId ?? 101;
  const p2UserId = overrides.p2UserId ?? 202;
  return {
    roomId: overrides.roomId ?? 'room-1',
    roomCode: overrides.roomCode ?? null,
    mode: overrides.mode ?? 'ranked_fair',
    season: 'S0',
    phase: overrides.phase ?? 'active',
    turn: overrides.turn ?? 1,
    weather: 'clear',
    tieToggle: false,
    turnDeadlineAt: 20_000,
    serverTime: overrides.serverTime ?? 10_000,
    yourSide,
    p1: {
      userId: p1UserId,
      quwanId: String(70000000 + Math.abs(p1UserId)),
      nickname: '训练师甲',
      rating: 1000,
      connected: true,
      submittedAction: false,
      active: {
        activeIndex: 0,
        stages: { atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 },
        shield: null,
        statusTurns: 0,
        lastTakenDamage: 0,
        lastTakenCategory: null,
      },
      party: [],
    },
    p2: {
      userId: p2UserId,
      quwanId: p2UserId < 0 ? 'AI' : String(70000000 + p2UserId),
      nickname: p2UserId < 0 ? '镜像AI' : '训练师乙',
      rating: 1000,
      connected: true,
      submittedAction: false,
      active: {
        activeIndex: 0,
        stages: { atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 },
        shield: null,
        statusTurns: 0,
        lastTakenDamage: 0,
        lastTakenCategory: null,
      },
      party: [],
      ...(p2UserId < 0 ? { isBot: true } : {}),
    },
    yourParty: [],
    mustSwitch: false,
    ...(overrides.isBotMatch ? { isBotMatch: true } : {}),
    ...(overrides.isTownMirror ? { isTownMirror: true } : {}),
  };
}

function makeMatchEndMessage(overrides = {}) {
  const roomId = overrides.roomId ?? 'room-1';
  const mode = overrides.mode ?? 'ranked_fair';
  const snapshot =
    'snapshot' in overrides
      ? overrides.snapshot
      : makeSnapshot({
          roomId,
          mode,
          phase: 'ended',
          turn: overrides.turns ?? 4,
          yourSide: overrides.yourSide ?? 'p1',
          p1UserId: overrides.p1UserId ?? 101,
          p2UserId: overrides.p2UserId ?? 202,
          isBotMatch: overrides.isBotMatch,
          isTownMirror: overrides.isTownMirror,
        });
  return {
    type: 'pvp_match_end',
    roomId,
    mode,
    season: 'S0',
    winnerUserId: 'winnerUserId' in overrides ? overrides.winnerUserId : 101,
    reason: overrides.reason ?? 'ko',
    turns: 'turns' in overrides ? overrides.turns : 4,
    durationMs: 'durationMs' in overrides ? overrides.durationMs : 23_450,
    ratingBefore: 1000,
    ratingAfter: 1016,
    ratingDelta: 'ratingDelta' in overrides ? overrides.ratingDelta : 16,
    ...(overrides.isBotMatch ? { isBotMatch: true, botDifficulty: 'novice' } : {}),
    ...(overrides.isTownMirror ? { isTownMirror: true } : {}),
    ...(overrides.isFriendRoom ? { isFriendRoom: true } : {}),
    snapshot,
  };
}

function createHarness() {
  const rawEvents = [];
  const opsEvents = [];
  const crumbs = new BreadcrumbTracker({ now: () => 42 });
  const controller = new PvpClientController({
    sender: { send: () => true },
    onTelemetry: (event, meta) => {
      rawEvents.push([event, meta]);
      forwardPvpClientTelemetry(
        (eventName, payload) => opsEvents.push([eventName, payload]),
        event,
        meta,
        crumbs,
      );
    },
  });
  return { controller, rawEvents, opsEvents, crumbs };
}

test('taxonomy codes for PvP telemetry events stay aligned between shared taxonomy and legacy map', () => {
  assert.equal(TELEMETRY_CODES.pvp_queue, 330);
  assert.equal(LEGACY_EVENT_CODES.pvp_queue, 330);
  assert.equal(TELEMETRY_CODES.pvp_match_end, 331);
  assert.equal(LEGACY_EVENT_CODES.pvp_match_end, 331);
  assert.equal(TELEMETRY_CODES.ws_disconnect, 605);
  assert.equal(LEGACY_EVENT_CODES.pvp_disconnect, 605);
});

test('resolvePvpMatchEndResult and resolvePvpMatchDurationMs cover all outcomes, sides, bots and invalid inputs', () => {
  const p1Snap = makeSnapshot({ yourSide: 'p1', p1UserId: 10, p2UserId: 20, phase: 'ended' });
  const p2Snap = makeSnapshot({ yourSide: 'p2', p1UserId: 10, p2UserId: 20, phase: 'ended' });
  const botSnap = makeSnapshot({ yourSide: 'p1', p1UserId: 10, p2UserId: -1001, phase: 'ended', isBotMatch: true });

  assert.equal(resolvePvpMatchEndResult({ reason: 'ko', winnerUserId: 10, snapshot: p1Snap }), 'win');
  assert.equal(resolvePvpMatchEndResult({ reason: 'ko', winnerUserId: 20, snapshot: p1Snap }), 'loss');
  assert.equal(resolvePvpMatchEndResult({ reason: 'ko', winnerUserId: 20, snapshot: p2Snap }), 'win');
  assert.equal(resolvePvpMatchEndResult({ reason: 'ko', winnerUserId: 10, snapshot: p2Snap }), 'loss');
  assert.equal(resolvePvpMatchEndResult({ reason: 'forfeit', winnerUserId: 10, snapshot: p1Snap }), 'win');
  assert.equal(resolvePvpMatchEndResult({ reason: 'forfeit', winnerUserId: 20, snapshot: p1Snap }), 'loss');
  assert.equal(resolvePvpMatchEndResult({ reason: 'disconnect_timeout', winnerUserId: 20, snapshot: p2Snap }), 'win');
  assert.equal(resolvePvpMatchEndResult({ reason: 'disconnect_timeout', winnerUserId: 10, snapshot: p2Snap }), 'loss');
  assert.equal(resolvePvpMatchEndResult({ reason: 'draw', winnerUserId: null, snapshot: p1Snap }), 'draw');
  assert.equal(resolvePvpMatchEndResult({ reason: 'draw', winnerUserId: 10, snapshot: p1Snap }), 'draw');
  assert.equal(resolvePvpMatchEndResult({ reason: 'cancelled', winnerUserId: null, snapshot: p1Snap }), 'cancelled');
  assert.equal(resolvePvpMatchEndResult({ reason: 'cancelled', winnerUserId: 10, snapshot: p1Snap }), 'cancelled');
  assert.equal(resolvePvpMatchEndResult({ reason: 'ko', winnerUserId: 10, snapshot: botSnap }), 'win');
  assert.equal(resolvePvpMatchEndResult({ reason: 'ko', winnerUserId: -1001, snapshot: botSnap }), 'loss');

  // Fallback to same-room prior snapshot when msg.snapshot is incomplete, and safe 'draw' if neither resolves
  assert.equal(resolvePvpMatchEndResult({ reason: 'ko', winnerUserId: 10, snapshot: null }, p1Snap), 'win');
  assert.equal(resolvePvpMatchEndResult({ reason: 'ko', winnerUserId: Number.NaN, snapshot: p1Snap }), 'draw');
  assert.equal(resolvePvpMatchEndResult({ reason: 'ko', winnerUserId: 10, snapshot: { yourSide: 'unknown' } }), 'draw');
  assert.equal(resolvePvpMatchEndResult({ reason: 'ko', winnerUserId: 10, snapshot: null }, null), 'draw');

  // Duration resolution: authoritative non-negative finite server value -> local room start -> 0
  assert.equal(resolvePvpMatchDurationMs(42_350, 1_000, 99_000), 42_350);
  assert.equal(resolvePvpMatchDurationMs(1_234.6, 1_000, 99_000), 1_235);
  assert.equal(resolvePvpMatchDurationMs(0, 1_000, 1_000), 0);
  assert.equal(resolvePvpMatchDurationMs(undefined, 10_000, 18_450), 8_450);
  assert.equal(resolvePvpMatchDurationMs(Number.NaN, 10_000, 15_000), 5_000);
  assert.equal(resolvePvpMatchDurationMs(-500, 10_000, 12_500), 2_500);
  assert.equal(resolvePvpMatchDurationMs(Number.POSITIVE_INFINITY, 10_000, 11_200), 1_200);
  assert.equal(resolvePvpMatchDurationMs('999', 10_000, 11_000), 1_000);
  // Clock jumped backwards: never negative
  assert.equal(resolvePvpMatchDurationMs(undefined, 20_000, 15_000), 0);
  assert.equal(resolvePvpMatchDurationMs(undefined, null, 15_000), 0);
  assert.equal(resolvePvpMatchDurationMs(undefined, Number.NaN, 15_000), 0);
});

test('PvpClientController + App telemetry bridge preserve real result and durationMs across all end branches', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 50_000 });
  const cases = [
    {
      label: 'p1 KO win (ranked)',
      msg: makeMatchEndMessage({ roomId: 'r-ko-win', mode: 'ranked_fair', yourSide: 'p1', winnerUserId: 101, reason: 'ko', turns: 6, durationMs: 38_120, ratingDelta: 16 }),
      expected: { mode: 'ranked_fair', reason: 'ko', result: 'win', turns: 6, durationMs: 38_120, ratingDelta: 16 },
    },
    {
      label: 'p2 KO loss (ranked)',
      msg: makeMatchEndMessage({ roomId: 'r-ko-loss', mode: 'ranked_fair', yourSide: 'p2', winnerUserId: 101, reason: 'ko', turns: 7, durationMs: 41_000, ratingDelta: -16 }),
      expected: { mode: 'ranked_fair', reason: 'ko', result: 'loss', turns: 7, durationMs: 41_000, ratingDelta: -16 },
    },
    {
      label: 'self forfeit loss',
      msg: makeMatchEndMessage({ roomId: 'r-forfeit-loss', mode: 'ranked_fair', yourSide: 'p1', winnerUserId: 202, reason: 'forfeit', turns: 2, durationMs: 12_300, ratingDelta: -15 }),
      expected: { mode: 'ranked_fair', reason: 'forfeit', result: 'loss', turns: 2, durationMs: 12_300, ratingDelta: -15 },
    },
    {
      label: 'opponent forfeit win as p2 friend-room guest',
      msg: makeMatchEndMessage({ roomId: 'r-forfeit-win', mode: 'casual_free', yourSide: 'p2', winnerUserId: 202, reason: 'forfeit', turns: 3, durationMs: 19_800, ratingDelta: 0, isFriendRoom: true }),
      expected: { mode: 'casual_free', reason: 'forfeit', result: 'win', turns: 3, durationMs: 19_800, ratingDelta: 0 },
    },
    {
      label: 'disconnect timeout win',
      msg: makeMatchEndMessage({ roomId: 'r-dc-win', mode: 'ranked_fair', yourSide: 'p1', winnerUserId: 101, reason: 'disconnect_timeout', turns: 4, durationMs: 55_000, ratingDelta: 14 }),
      expected: { mode: 'ranked_fair', reason: 'disconnect_timeout', result: 'win', turns: 4, durationMs: 55_000, ratingDelta: 14 },
    },
    {
      label: 'draw match',
      msg: makeMatchEndMessage({ roomId: 'r-draw', mode: 'ranked_fair', yourSide: 'p1', winnerUserId: null, reason: 'draw', turns: 30, durationMs: 120_000, ratingDelta: 0 }),
      expected: { mode: 'ranked_fair', reason: 'draw', result: 'draw', turns: 30, durationMs: 120_000, ratingDelta: 0 },
    },
    {
      label: 'cancelled match',
      msg: makeMatchEndMessage({ roomId: 'r-cancel', mode: 'casual_free', yourSide: 'p1', winnerUserId: null, reason: 'cancelled', turns: 0, durationMs: 1_500, ratingDelta: 0 }),
      expected: { mode: 'casual_free', reason: 'cancelled', result: 'cancelled', turns: 0, durationMs: 1_500, ratingDelta: 0 },
    },
    {
      label: 'AI bot match human KO win',
      msg: makeMatchEndMessage({ roomId: 'r-bot-win', mode: 'ranked_fair', yourSide: 'p1', p1UserId: 101, p2UserId: -1001, winnerUserId: 101, reason: 'ko', turns: 9, durationMs: 48_900, ratingDelta: 8, isBotMatch: true }),
      expected: { mode: 'ranked_fair', reason: 'ko', result: 'win', turns: 9, durationMs: 48_900, ratingDelta: 8 },
    },
    {
      label: 'AI bot match bot KO loss',
      msg: makeMatchEndMessage({ roomId: 'r-bot-loss', mode: 'casual_free', yourSide: 'p1', p1UserId: 101, p2UserId: -1001, winnerUserId: -1001, reason: 'ko', turns: 11, durationMs: 63_400, ratingDelta: 0, isBotMatch: true }),
      expected: { mode: 'casual_free', reason: 'ko', result: 'loss', turns: 11, durationMs: 63_400, ratingDelta: 0 },
    },
    {
      label: 'town mirror spar win',
      msg: makeMatchEndMessage({ roomId: 'r-mirror-win', mode: 'casual_free', yourSide: 'p1', p1UserId: 101, p2UserId: -2002, winnerUserId: 101, reason: 'ko', turns: 5, durationMs: 27_100, ratingDelta: 0, isTownMirror: true }),
      expected: { mode: 'casual_free', reason: 'ko', result: 'win', turns: 5, durationMs: 27_100, ratingDelta: 0 },
    },
  ];

  for (const tc of cases) {
    const { controller, rawEvents, opsEvents, crumbs } = createHarness();
    controller.handleServerMessage({
      type: 'pvp_match_found',
      roomId: tc.msg.roomId,
      mode: tc.msg.mode,
      snapshot: makeSnapshot({
        roomId: tc.msg.roomId,
        mode: tc.msg.mode,
        yourSide: tc.msg.snapshot.yourSide,
        p1UserId: tc.msg.snapshot.p1.userId,
        p2UserId: tc.msg.snapshot.p2.userId,
      }),
    });
    t.mock.timers.tick(2_000);
    controller.handleServerMessage(tc.msg);

    assert.equal(rawEvents.length, 1, tc.label);
    assert.deepEqual(
      rawEvents[0],
      ['pvp_match_end', { roomId: tc.msg.roomId, ...tc.expected }],
      `raw onTelemetry mismatch for ${tc.label}`,
    );
    assert.deepEqual(
      opsEvents,
      [['pvp_match_end', tc.expected]],
      `App bridge payload mismatch for ${tc.label}`,
    );
    assert.equal(crumbs.snapshot().at(-1)?.message, `pvp_end:${tc.expected.result}`, tc.label);
  }
});

test('cross-match timestamps reset cleanly and mid-match reconnect preserves match start time', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 10_000 });
  const { controller, rawEvents, opsEvents } = createHarness();

  // Match 1: runs 15s and finishes cleanly
  controller.handleServerMessage({
    type: 'pvp_match_found',
    roomId: 'room-1',
    mode: 'ranked_fair',
    snapshot: makeSnapshot({ roomId: 'room-1', serverTime: 10_000 }),
  });
  t.mock.timers.tick(15_000);
  controller.handleServerMessage(
    makeMatchEndMessage({ roomId: 'room-1', winnerUserId: 101, durationMs: 15_000 }),
  );
  assert.equal(opsEvents.at(-1)[1].durationMs, 15_000);

  // Idle 60s between matches -> Match 2 omits durationMs and must NOT inherit room-1's timestamp
  t.mock.timers.tick(60_000);
  controller.handleServerMessage({
    type: 'pvp_match_found',
    roomId: 'room-2',
    mode: 'casual_free',
    snapshot: makeSnapshot({ roomId: 'room-2', mode: 'casual_free', serverTime: 85_000 }),
  });
  t.mock.timers.tick(4_200);
  controller.handleServerMessage(
    makeMatchEndMessage({
      roomId: 'room-2',
      mode: 'casual_free',
      winnerUserId: 202,
      durationMs: undefined,
      ratingDelta: 0,
    }),
  );
  assert.equal(rawEvents.at(-1)[1].durationMs, 4_200);
  assert.equal(opsEvents.at(-1)[1].durationMs, 4_200);
  assert.equal(opsEvents.at(-1)[1].result, 'loss');

  // Match 3 abandoned via returnToLobby(); stray match_end for another room gets 0 (no leak)
  controller.handleServerMessage({
    type: 'pvp_match_found',
    roomId: 'room-3',
    mode: 'ranked_fair',
    snapshot: makeSnapshot({ roomId: 'room-3', serverTime: 89_200 }),
  });
  t.mock.timers.tick(30_000);
  controller.returnToLobby();
  controller.handleServerMessage(
    makeMatchEndMessage({ roomId: 'room-4', winnerUserId: 101, durationMs: undefined }),
  );
  assert.equal(opsEvents.at(-1)[1].durationMs, 0);

  // Match 5 overwritten directly by Match 6 pvp_match_found without Match 5 ending
  controller.handleServerMessage({
    type: 'pvp_match_found',
    roomId: 'room-5',
    mode: 'ranked_fair',
    snapshot: makeSnapshot({ roomId: 'room-5', serverTime: 119_200 }),
  });
  t.mock.timers.tick(80_000);
  controller.handleServerMessage({
    type: 'pvp_match_found',
    roomId: 'room-6',
    mode: 'ranked_fair',
    snapshot: makeSnapshot({ roomId: 'room-6', serverTime: 199_200 }),
  });
  t.mock.timers.tick(3_500);
  controller.handleServerMessage(
    makeMatchEndMessage({ roomId: 'room-6', winnerUserId: 101, durationMs: Number.NaN }),
  );
  assert.equal(opsEvents.at(-1)[1].durationMs, 3_500);

  // Mid-match disconnect + pvp_snapshot resync preserves original start time AND reports real mode
  controller.setConnectionStatus('connected');
  controller.handleServerMessage({
    type: 'pvp_match_found',
    roomId: 'room-reconnect',
    mode: 'casual_free',
    snapshot: makeSnapshot({ roomId: 'room-reconnect', mode: 'casual_free', turn: 2, serverTime: 202_700 }),
  });
  t.mock.timers.tick(10_000);
  controller.setConnectionStatus('disconnected');
  assert.deepEqual(rawEvents.at(-1), [
    'pvp_disconnect',
    { roomId: 'room-reconnect', mode: 'casual_free', phase: 'active', turn: 2 },
  ]);
  assert.deepEqual(opsEvents.at(-1), [
    'pvp_disconnect',
    { mode: 'casual_free', phase: 'active', turn: 2 },
  ]);

  controller.setConnectionStatus('connected');
  controller.handleServerMessage({
    type: 'pvp_snapshot',
    snapshot: makeSnapshot({ roomId: 'room-reconnect', mode: 'casual_free', turn: 2, serverTime: 212_700 }),
  });
  t.mock.timers.tick(11_000);
  controller.handleServerMessage(
    makeMatchEndMessage({
      roomId: 'room-reconnect',
      mode: 'casual_free',
      winnerUserId: 101,
      durationMs: undefined,
      ratingDelta: 0,
    }),
  );
  assert.equal(opsEvents.at(-1)[1].durationMs, 21_000);

  // Cold reconnect on fresh controller (no prior pvp_match_found): prefers server durationMs,
  // and if server omits durationMs falls back to elapsed time since pvp_snapshot
  const cold = createHarness();
  cold.controller.handleServerMessage({
    type: 'pvp_snapshot',
    snapshot: makeSnapshot({ roomId: 'room-cold-1', turn: 5, serverTime: 223_700 }),
  });
  t.mock.timers.tick(6_000);
  cold.controller.handleServerMessage(
    makeMatchEndMessage({ roomId: 'room-cold-1', winnerUserId: 101, durationMs: 45_000 }),
  );
  assert.equal(cold.opsEvents.at(-1)[1].durationMs, 45_000);

  cold.controller.handleServerMessage({
    type: 'pvp_snapshot',
    snapshot: makeSnapshot({ roomId: 'room-cold-2', turn: 3, serverTime: 229_700 }),
  });
  t.mock.timers.tick(7_500);
  cold.controller.handleServerMessage(
    makeMatchEndMessage({ roomId: 'room-cold-2', winnerUserId: 202, durationMs: -120 }),
  );
  assert.equal(cold.opsEvents.at(-1)[1].durationMs, 7_500);
  assert.equal(cold.opsEvents.at(-1)[1].result, 'loss');
});

test('malformed match-end fields and direct bridge edge cases never produce NaN, negatives or wrong defaults', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 50_000 });
  const { controller, rawEvents, opsEvents } = createHarness();

  // Start room via pvp_turn_resolved fallback (when pvp_match_found was missed)
  controller.handleServerMessage({
    type: 'pvp_turn_resolved',
    roomId: 'room-malformed',
    turn: 2,
    order: ['p1', 'p2'],
    wasSpeedTie: false,
    events: [],
    snapshot: makeSnapshot({ roomId: 'room-malformed', turn: 2, serverTime: 50_000 }),
  });

  // Simulate backward clock jump so Date.now() < startedAtMs
  t.mock.timers.setTime(40_000);
  controller.handleServerMessage(
    makeMatchEndMessage({
      roomId: 'room-malformed',
      winnerUserId: 101,
      turns: -5,
      durationMs: Number.NaN,
      ratingDelta: Number.NaN,
      snapshot: makeSnapshot({
        roomId: 'room-malformed',
        phase: 'ended',
        serverTime: Number.NaN,
      }),
    }),
  );

  assert.deepEqual(rawEvents.at(-1), [
    'pvp_match_end',
    {
      roomId: 'room-malformed',
      mode: 'ranked_fair',
      reason: 'ko',
      result: 'win',
      turns: 0,
      durationMs: 0,
    },
  ]);
  assert.deepEqual(opsEvents.at(-1), [
    'pvp_match_end',
    {
      mode: 'ranked_fair',
      reason: 'ko',
      result: 'win',
      turns: 0,
      durationMs: 0,
    },
  ]);

  // Direct bridge normalization coverage for all 3 event types and defensive defaults
  const direct = [];
  const crumbs = new BreadcrumbTracker({ now: () => 99 });
  const send = (ev, meta) => direct.push([ev, meta]);

  forwardPvpClientTelemetry(send, 'pvp_queue', undefined, crumbs);
  forwardPvpClientTelemetry(send, 'pvp_queue', { action: 'cancel', mode: 'casual_free', waitMs: 1200.4, roomId: 'r1' });
  forwardPvpClientTelemetry(send, 'pvp_queue', { action: 'matched', mode: 'ranked_fair', waitMs: Number.NaN });
  forwardPvpClientTelemetry(send, 'pvp_queue', { action: 'create_room', mode: 'casual_free' });
  forwardPvpClientTelemetry(send, 'pvp_queue', { action: 'join_room', mode: 'ranked_fair' });
  forwardPvpClientTelemetry(send, 'pvp_match_end', { reason: 'cancelled' });
  forwardPvpClientTelemetry(send, 'pvp_match_end', { reason: 'ko', turns: Number.NaN, durationMs: -10, ratingDelta: Number.POSITIVE_INFINITY });
  forwardPvpClientTelemetry(send, 'pvp_disconnect', { mode: 'casual_free', phase: 'waiting', turn: 3, reconnected: true });
  forwardPvpClientTelemetry(send, 'pvp_disconnect', { mode: 'ranked_fair', phase: 'ended', turn: Number.NaN, reconnected: 'no' });

  assert.deepEqual(direct, [
    ['pvp_queue', { action: 'join', mode: 'ranked_fair' }],
    ['pvp_queue', { action: 'cancel', mode: 'casual_free', waitMs: 1200, hasRoom: true }],
    ['pvp_queue', { action: 'matched', mode: 'ranked_fair' }],
    ['pvp_queue', { action: 'create_room', mode: 'casual_free' }],
    ['pvp_queue', { action: 'join_room', mode: 'ranked_fair' }],
    ['pvp_match_end', { mode: 'ranked_fair', reason: 'cancelled', result: 'cancelled', turns: 0, durationMs: 0 }],
    ['pvp_match_end', { mode: 'ranked_fair', reason: 'ko', result: 'draw', turns: 0, durationMs: 0 }],
    ['pvp_disconnect', { mode: 'casual_free', phase: 'waiting', turn: 3, reconnected: true }],
    ['pvp_disconnect', { mode: 'ranked_fair', phase: 'ended' }],
  ]);

  // Ended snapshot clears any prior active timing cleanly
  controller.handleServerMessage({
    type: 'pvp_match_found',
    roomId: 'room-clear-snap',
    mode: 'ranked_fair',
    snapshot: makeSnapshot({ roomId: 'room-clear-snap', serverTime: 40_000 }),
  });
  t.mock.timers.tick(5_000);
  controller.handleServerMessage({
    type: 'pvp_snapshot',
    snapshot: makeSnapshot({ roomId: 'room-clear-snap', phase: 'ended', serverTime: 45_000 }),
  });
  controller.handleServerMessage(
    makeMatchEndMessage({ roomId: 'room-clear-snap', winnerUserId: 101, durationMs: undefined }),
  );
  assert.equal(opsEvents.at(-1)[1].durationMs, 0);
});

test('real PvpRoomManager wired to PvpClientController emits accurate client result and >0 durationMs across ranked, friend, AI bot, town mirror and disconnect timeout', (t) => {
  const scheduler = createVirtualScheduler(100_000);
  const db = new DatabaseSync(':memory:');
  const store = new PvpStore(db, { now: scheduler.now });
  const serverTelemetry = [];
  let seq = 0;

  const manager = new PvpRoomManager({
    store,
    scheduler,
    seedFactory: () => 4242,
    idFactory: () => `live-${++seq}`,
    codeFactory: () => 'FRND01',
    botThinkDelayRangeMs: [500, 500],
    onTelemetry: (ev, uid, meta) => serverTelemetry.push({ ev, uid, meta }),
    resolveTownMirrorTarget: (quwanId) =>
      quwanId === '77000099'
        ? {
            userId: 99,
            quwanId: '77000099',
            nickname: '扇贝前辈',
            allowTownMirror: true,
            party: [fighter(['zhuanao'], { level: 10 })],
          }
        : null,
  });
  t.after(() => {
    manager.dispose();
    db.close();
  });

  function connectClient(userId, displayName) {
    const opsEvents = [];
    const controller = new PvpClientController({
      onTelemetry: (event, meta) => {
        forwardPvpClientTelemetry((name, payload) => opsEvents.push([name, payload]), event, meta);
      },
    });
    const connId = `conn-${userId}`;
    controller.attachSender({
      send: (msg) => manager.handleMessage(connId, msg),
    });
    controller.setConnectionStatus('connected');
    manager.registerConnection(
      connId,
      { userId, quwanId: String(77000000 + userId), displayName },
      { send: (msg) => controller.handleServerMessage(msg) },
    );
    return { connId, controller, opsEvents };
  }

  const p1 = connectClient(1, '阿星');
  const p2 = connectClient(2, '阿雨');
  const fairBuilds = createDefaultFairTeam();

  // 1. Ranked matchmaking: p1 forfeits after 12.5s -> p1=loss, p2=win, both durationMs=12500
  assert.equal(p1.controller.joinQueue({ mode: 'ranked_fair', fairBuilds }), true);
  assert.equal(p2.controller.joinQueue({ mode: 'ranked_fair', fairBuilds }), true);
  assert.equal(p1.controller.getState().view, 'battle');
  assert.equal(p2.controller.getState().view, 'battle');

  scheduler.advanceBy(12_500);
  assert.equal(p1.controller.submitAction('forfeit', 0), true);

  const p1RankedEnd = p1.opsEvents.at(-1);
  const p2RankedEnd = p2.opsEvents.at(-1);
  assert.deepEqual(p1RankedEnd, [
    'pvp_match_end',
    { mode: 'ranked_fair', reason: 'forfeit', result: 'loss', turns: 1, durationMs: 12_500, ratingDelta: -16 },
  ]);
  assert.deepEqual(p2RankedEnd, [
    'pvp_match_end',
    { mode: 'ranked_fair', reason: 'forfeit', result: 'win', turns: 1, durationMs: 12_500, ratingDelta: 16 },
  ]);
  assert.equal(serverTelemetry.filter((e) => e.ev === 'pvp_match_end').at(-1)?.meta.durationMs, 12_500);

  p1.controller.returnToLobby();
  p2.controller.returnToLobby();

  // 2. Casual friend room: p2 guest joins room, p1 disconnects during casual battle -> mode='casual_free',
  //    then disconnect timeout expires after 30s -> p2 receives win + disconnect_timeout + durationMs=35000
  assert.equal(p1.controller.createRoom({ mode: 'casual_free', party: [fighter()] }), true);
  const roomCode = p1.controller.getState().createdRoom?.roomCode;
  assert.equal(roomCode, 'FRND01');
  assert.equal(p2.controller.joinRoom({ roomCode, party: [fighter()] }), true);
  assert.equal(p2.controller.getState().snapshot?.yourSide, 'p2');

  scheduler.advanceBy(5_000);
  p1.controller.setConnectionStatus('disconnected');
  assert.deepEqual(p1.opsEvents.at(-1), [
    'pvp_disconnect',
    { mode: 'casual_free', phase: 'active', turn: 1 },
  ]);
  manager.handleDisconnect(p1.connId);
  scheduler.advanceBy(30_000);

  assert.deepEqual(p2.opsEvents.at(-1), [
    'pvp_match_end',
    { mode: 'casual_free', reason: 'disconnect_timeout', result: 'win', turns: 2, durationMs: 35_000, ratingDelta: 0 },
  ]);

  // Re-register p1 cleanly for AI bot and town mirror tests
  p1.controller.returnToLobby();
  p2.controller.returnToLobby();
  p1.controller.setConnectionStatus('connected');
  manager.registerConnection(
    p1.connId,
    { userId: 1, quwanId: '77000001', displayName: '阿星' },
    { send: (msg) => p1.controller.handleServerMessage(msg) },
  );

  // 3. AI bot backfill match: accept bot offer after 40s, play to KO or forfeit -> verify real win/loss and >0 durationMs
  assert.equal(p1.controller.joinQueue({ mode: 'ranked_fair', fairBuilds }), true);
  scheduler.advanceBy(PVP_BOT_OFFER_DELAY_MS);
  assert.ok(p1.controller.getState().botOffer, 'bot offer should arrive after queue threshold');
  assert.equal(p1.controller.acceptBotOffer(), true);
  assert.equal(p1.controller.getState().snapshot?.isBotMatch, true);

  scheduler.advanceBy(4_000);
  assert.equal(p1.controller.submitAction('skill', 0), true);
  scheduler.advanceBy(5_000);
  assert.equal(p1.controller.submitAction('forfeit', 0), true);

  const botEnd = p1.opsEvents.at(-1);
  assert.equal(botEnd[0], 'pvp_match_end');
  assert.equal(botEnd[1].mode, 'ranked_fair');
  assert.equal(botEnd[1].reason, 'forfeit');
  assert.equal(botEnd[1].result, 'loss');
  assert.equal(botEnd[1].durationMs, 9_000);
  assert.ok(botEnd[1].turns >= 1);

  p1.controller.returnToLobby();

  // 4. Town mirror spar: play to real KO victory against mirror bot
  assert.equal(
    p1.controller.startTownMirrorSpar({
      targetQuwanId: '77000099',
      rule: 'original',
      party: [fighter(['zhuanao'], { level: 100 })],
    }),
    true,
  );
  assert.equal(p1.controller.getState().snapshot?.isTownMirror, true);
  for (let step = 0; step < 30 && p1.controller.getState().lastMatchEnd === null; step++) {
    const snap = p1.controller.getState().snapshot;
    scheduler.advanceBy(1_500);
    if (snap?.mustSwitch) {
      const aliveIdx = snap.yourParty.findIndex((pet, i) => !pet.fainted && i !== snap.p1.active.activeIndex);
      p1.controller.submitAction('switch', aliveIdx >= 0 ? aliveIdx : 0);
    } else {
      p1.controller.submitAction('skill', 0);
    }
    scheduler.advanceBy(1_000);
  }
  const mirrorEnd = p1.opsEvents.at(-1);
  assert.equal(mirrorEnd[0], 'pvp_match_end');
  assert.equal(mirrorEnd[1].mode, 'casual_free');
  assert.equal(mirrorEnd[1].reason, 'ko');
  assert.equal(mirrorEnd[1].result, 'win');
  assert.ok(mirrorEnd[1].durationMs > 0);
  assert.ok(mirrorEnd[1].turns >= 1);
  assert.equal(mirrorEnd[1].ratingDelta, 0);
});
