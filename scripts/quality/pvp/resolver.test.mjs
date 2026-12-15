import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildBattleSnapshot, countAlivePets, createSeededRng, DEFAULT_MAX_PVP_TURNS, findFirstAliveBenchIndex,
  getOpponentSide, getSide, isActionRequired, isTurnReadyToResolve, pickDefaultAction,
  resolveBattleStep, validatePlayerAction,
} from '../../../server/pvp/battleResolver.ts';
import { arena, attack, fighter, surrender, swap, turn } from './arena.mjs';

test('seeded replay streams and both seat assignments are stable', () => {
  assert.equal(DEFAULT_MAX_PVP_TURNS, 200);
  for (const [seed, numbers] of [
    [0, [1144304738, 1416247, 958946056, 627933444, 2007157716]],
    [42, [2581720956, 1925393290, 3661312704, 2876485805, 750819978]],
  ]) {
    const stream = createSeededRng(seed);
    assert.deepEqual(numbers.map(() => stream() * 4294967296), numbers);
  }
  const state = arena();
  for (const id of ['p1', 'p2']) {
    assert.equal(getSide(state, id), state[id]);
    assert.equal(getOpponentSide(id), id === 'p1' ? 'p2' : 'p1');
  }
});

test('a match restores HP and PP on a deep copy and exposes private stats to only the owner', () => {
  const source = fighter(['zhuanao', 'hudun'], { hp: 1, nickname: '星星', displaySpeciesId: 'huobaotu' });
  source.skillPps.zhuanao = 0;
  const state = arena([source, fighter()]);
  const { p1, p2 } = state;
  const lead = p1.party[0];
  assert.equal(lead.hp, 306);
  assert.equal(lead.skillPps.zhuanao, 25);
  assert.equal(source.hp, 1);
  assert.equal(source.skillPps.zhuanao, 0);
  for (const field of ['ivs', 'evs', 'skillIds', 'skillPps', 'learnedSkillIds', 'charms']) {
    assert.notEqual(lead[field], source[field]);
  }
  assert.deepEqual(p1.statuses, ['none', 'none']);
  assert.equal(p1.connected, true);
  assert.deepEqual(p1.active, {
    activeIndex: 0, stages: { atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 },
    shield: null, statusTurns: 0, lastTakenDamage: 0, lastTakenCategory: null,
  });
  p1.active.shield = { kind: 'guard', turnsLeft: 2, reduceRatio: 0.5 };
  p1.pendingAction = attack();
  p1.statuses = ['poison'];
  p1.party[1].hp = -1;
  lead.hp = 9999;
  lead.skillPps.zhuanao = -2;
  delete lead.skillPps.hudun;
  p2.connected = false;
  p2.disconnectedUntil = 23000;
  const own = buildBattleSnapshot(state, 'p1', 3000);
  const away = buildBattleSnapshot(state, 'p2', 3000);
  assert.equal(own.roomId, 'test-room');
  assert.equal(own.season, 'S0');
  assert.equal(own.mode, 'casual_free');
  assert.equal(own.turnDeadlineAt, 20100);
  assert.equal(own.serverTime, 3000);
  assert.equal(own.yourSide, 'p1');
  assert.equal(own.mustSwitch, false);
  assert.equal(own.opponentDisconnectedUntil, 23000);
  assert.equal(away.opponentDisconnectedUntil, null);
  assert.deepEqual(away.p1, own.p1);
  assert.equal(own.p1.nickname, '甲');
  assert.equal(own.p1.rating, 1000);
  assert.equal(own.p1.userId, 1);
  assert.equal(own.p1.quwanId, 'local-1');
  assert.equal(own.p1.submittedAction, true);
  assert.equal(own.p2.submittedAction, false);
  assert.equal(own.p2.connected, false);
  assert.equal(own.p1.party[0].displaySpeciesId, 'huobaotu');
  assert.equal(own.p1.party[0].nickname, '星星');
  assert.equal(own.yourParty[0].nature, '平常');
  assert.equal(own.yourParty[0].stats.hp, 306);
  assert.equal(own.yourParty[0].status, 'poison');
  assert.equal(own.yourParty[0].skills[0].pp, 0);
  assert.equal(own.yourParty[0].skills[0].maxPp, 25);
  assert.equal(own.yourParty[0].skills[0].priority, 0);
  assert.equal(own.yourParty[0].skills[1].pp, 10);
  assert.equal(own.yourParty[0].skills[1].priority, 1);
  assert.equal(own.p1.party[0].hp, 306);
  assert.equal(own.p1.party[1].hp, 0);
  assert.equal(own.p1.party[1].fainted, true);
  assert.equal(own.yourParty[1].status, 'none');
  for (const hidden of ['ivs', 'evs', 'nature', 'skills', 'skillIds', 'stats', 'skillPps']) {
    assert.equal(hidden in away.p1.party[0], false);
  }
  own.p1.active.stages.atk = 6;
  own.p1.active.shield.turnsLeft = 0;
  assert.equal(p1.active.stages.atk, 0);
  assert.equal(p1.active.shield.turnsLeft, 2);
});

test('turn validation rejects stale, duplicate, exhausted and invalid choices with a specific reason', () => {
  const state = arena([fighter(['zhuanao', 'huohua']), fighter(), fighter()]);
  const { p1, p2 } = state;
  const reason = (expected, action, index, turn = 1, side = 'p1') => {
    const result = validatePlayerAction(state, side, turn, action, index);
    if (expected) assert.deepEqual(result, { ok: false, code: expected[0], message: expected[1] });
    else assert.deepEqual(result, { ok: true });
  };
  assert.equal(isActionRequired(state, 'p1'), true);
  assert.equal(isTurnReadyToResolve(state), false);
  reason(null, 'skill', 1);
  reason(['STALE_TURN', '回合号已过期（当前为第 1 回合）'], 'skill', 1, 2);
  for (const i of [-1, 1.2, 3, 4]) reason(['INVALID_SWITCH_INDEX', '替补精灵位置无效'], 'switch', i);
  for (const i of [-1, 0.5, 2]) reason(['INVALID_SKILL_INDEX', '招式位置无效'], 'skill', i);
  reason(['ALREADY_ACTIVE', '该精灵已在场上出战'], 'switch', 0);
  p1.party[0].skillPps.zhuanao = 0;
  delete p1.party[0].skillPps.huohua;
  reason(['NO_PP_LEFT', '该招式次数已用尽，请选择其他招式'], 'skill', 0);
  reason(null, 'skill', 1);
  assert.deepEqual(pickDefaultAction(state, 'p1'), attack(1, true));
  p1.party[0].skillPps.huohua = 0;
  reason(null, 'skill', 0);
  assert.deepEqual(pickDefaultAction(state, 'p1'), attack(0, true));
  p1.party[0].skillIds[0] = '';
  reason(['INVALID_SKILL_INDEX', '招式位置无效'], 'skill', 0);
  assert.deepEqual(pickDefaultAction(state, 'p1'), attack(0, true));
  p1.pendingAction = attack(1);
  reason(['ACTION_ALREADY_SUBMITTED', '本回合指令已提交，请等待结算'], 'switch', 1);
  reason(null, 'forfeit', 0);
  assert.equal(isTurnReadyToResolve(state), false);
  p2.pendingAction = attack();
  assert.equal(isTurnReadyToResolve(state), true);
  p1.pendingAction = p2.pendingAction = null;
  p1.party[0].hp = p1.party[1].hp = 0;
  reason(['ACTIVE_FAINTED', '当前精灵已倒下，请选择替补出战'], 'skill', 0);
  reason(['TARGET_FAINTED', '该精灵已失去战斗能力，无法出战'], 'switch', 1);
  p1.mustSwitch = true;
  reason(['MUST_SWITCH', '当前精灵已失去战斗能力，请先切换替补精灵'], 'skill', 0);
  reason(['WAITING_FOR_OPPONENT_SWITCH', '请等待对手派出替补精灵'], 'skill', 0, 1, 'p2');
  reason(null, 'switch', 2);
  assert.equal(countAlivePets(p1), 1);
  assert.equal(findFirstAliveBenchIndex(p1), 2);
  assert.deepEqual(pickDefaultAction(state, 'p1'), { ...swap(2), isTimeoutAuto: true });
  assert.equal(isActionRequired(state, 'p2'), false);
  p1.pendingAction = swap(2);
  assert.equal(isTurnReadyToResolve(state), true);
  p1.party[2].hp = 0;
  assert.equal(findFirstAliveBenchIndex(p1), -1);
  assert.deepEqual(pickDefaultAction(state, 'p1'), { ...surrender, isTimeoutAuto: true });
  state.phase = 'ended';
  assert.equal(isActionRequired(state, 'p1'), false);
  assert.equal(isTurnReadyToResolve(state), false);
  reason(['ROOM_NOT_ACTIVE', '当前对战尚未开始或已结束'], 'forfeit', 0);
  p1.mustSwitch = false;
  p1.active.activeIndex = 99;
  assert.throws(() => pickDefaultAction(state, 'p1'), /Missing active pet at index 99 for p1/);
});

test('simultaneous actions alternate speed ties and honor priority swaps', () => {
  const game = arena([fighter(['zhuanao'])], [fighter(['zhuanao'])]);
  const first = turn(game);
  assert.deepEqual(first.order, ['p1', 'p2']);
  assert.equal(first.wasSpeedTie, true);
  assert.equal(first.ended, false);
  assert.equal(game.tieToggle, true);
  assert.equal(game.turn, 2);
  assert.equal(game.p1.pendingAction, null);
  assert.equal(game.p2.pendingAction, null);
  const second = resolveBattleStep(game, () => 0.7);
  assert.deepEqual(second.order, ['p2', 'p1']);
  assert.equal(second.wasSpeedTie, true);
  assert.equal(game.tieToggle, false);
  const fast = arena([fighter()], [fighter(['dianguang_shihuo'])]);
  assert.deepEqual(turn(fast).order, ['p2', 'p1']);
  const limit = arena();
  limit.maxTurns = 1;
  assert.equal(turn(limit).endReason, 'draw');
  assert.equal(limit.winnerUserId, null);
  assert.equal(limit.phase, 'ended');
});

test('either side can concede; simultaneous concessions draw without an attack', () => {
  for (const [left, right, order, side, reason] of [
    [surrender, null, ['p1'], 'p2', 'forfeit'], [null, surrender, ['p2'], 'p1', 'forfeit'],
    [surrender, surrender, ['p1', 'p2'], null, 'draw'],
  ]) {
    const state = arena();
    const result = turn(state, left, right);
    assert.equal(result.ended, true);
    assert.equal(result.endReason, reason);
    assert.equal(result.winnerSide, side);
    assert.deepEqual(result.order, order);
    assert.equal(state.endReason, reason);
    assert.equal(state.winnerUserId, side ? state[side].userId : null);
    assert.equal(state.phase, 'ended');
    assert.deepEqual(result.events.map((e) => e.kind), ['forfeit']);
    assert.equal(state.p1.pendingAction, null);
    assert.equal(state.p2.pendingAction, null);
    assert.equal(result.events[0].text, side === 'p1' ? '乙选择认输，甲获得胜利！' :
      side === 'p2' ? '甲选择认输，乙获得胜利！' : '甲与乙同时选择认输，本局平局！');
  }
  const timed = turn(arena(), attack(0, true), attack(0, true));
  assert.deepEqual(timed.events.slice(0, 2), [
    { kind: 'timeout_auto', side: 'p1', text: '甲思考超时，系统已自动代选默认操作！' },
    { kind: 'timeout_auto', side: 'p2', text: '乙思考超时，系统已自动代选默认操作！' },
  ]);
});

test('forced replacements do not allow attacks or tick status, and only volatile effects clear on recall', () => {
  for (const effect of ['leech', 'confuse', 'bind', 'stun', 'poison']) {
    const state = arena([fighter(), fighter([], { nickname: '小红' })], [fighter(), fighter()]);
    const { p1, p2 } = state;
    p1.statuses = [effect, 'burn'];
    p1.mustSwitch = true;
    p1.active.stages.atk = 4;
    p1.active.shield = { kind: 'guard', turnsLeft: 2, reduceRatio: 0.5 };
    p2.active.lastTakenDamage = 10;
    p2.active.lastTakenCategory = '物理';
    const result = turn(state, swap(), null);
    assert.deepEqual(result.order, ['p1']);
    assert.deepEqual(result.events, [{ kind: 'switch', side: 'p1', petIndex: 1, text: '甲派出了【小红】接替出战！' }]);
    assert.equal(p1.statuses[0], effect === 'poison' ? 'poison' : 'none');
    assert.equal(p1.active.activeIndex, 1);
    assert.equal(p1.party[1].hp, 306);
    assert.equal(p1.active.stages.atk, 0);
    assert.equal(p1.active.shield, null);
    assert.equal(p1.mustSwitch, false);
    assert.equal(p2.active.lastTakenDamage, 0);
    assert.equal(p2.active.lastTakenCategory, null);
  }
  const both = arena([fighter(), fighter()], [fighter(), fighter()]);
  both.p1.mustSwitch = both.p2.mustSwitch = true;
  assert.deepEqual(turn(both, swap(), swap()).order, ['p1', 'p2']);
  const right = arena([fighter()], [fighter(), fighter()]);
  right.p2.mustSwitch = true;
  assert.deepEqual(turn(right, null, swap()).order, ['p2']);
  const voluntary = arena([fighter()], [fighter(), fighter([], { nickname: '风' })]);
  const result = turn(voluntary, attack(), swap());
  assert.deepEqual(result.order, ['p2', 'p1']);
  assert.equal(result.events[0].text, '乙收回伙伴，换上了【风】！');
  assert.equal(voluntary.p2.party[0].hp, 306);
  assert.ok(voluntary.p2.party[1].hp < 306);
});
