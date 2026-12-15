import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isPvpClientMessageType, parsePvpClientMessage as parse, peekIsPvpRawMessage as peek, sanitizeRoomCode,
} from '../../../server/pvp/protocol.ts';

const actions = ['pvp_queue_join', 'pvp_queue_leave', 'pvp_room_create', 'pvp_room_join',
  'pvp_room_leave', 'pvp_action', 'pvp_reconnect'];
const asBytes = (text) => new TextEncoder().encode(text);

test('the socket only dispatches valid PvP frame types inside the size limit', () => {
  for (const type of actions) {
    const text = JSON.stringify({ type });
    assert.equal(isPvpClientMessageType(type), true);
    assert.equal(peek(text), true);
    assert.equal(peek(asBytes(text)), true);
  }
  for (const type of ['pvp', 'pvp_fake', 'hello', null, true, {}, []]) {
    assert.equal(isPvpClientMessageType(type), false);
    assert.equal(peek(JSON.stringify({ type })), false);
    assert.equal(parse({ type }), null);
  }
  for (const raw of [undefined, null, [], '[]', 'null', '2', '{}', '{', asBytes('no json'), Buffer.from([255])]) {
    assert.equal(parse(raw), null);
    assert.equal(peek(raw), false);
  }
  const leave = { type: 'pvp_queue_leave' };
  const exact = JSON.stringify(leave).padEnd(32_768, ' ');
  for (const value of [exact, asBytes(exact), Buffer.from(exact)]) {
    assert.deepEqual(parse(value), leave);
    assert.equal(peek(value), true);
  }
  for (const value of [exact + ' ', asBytes(exact + ' ')]) {
    assert.equal(parse(value), null);
    assert.equal(peek(value), false);
  }
});

test('friend room codes are canonicalized after trimming and stripping separators', () => {
  for (const [raw, clean] of [['  a1-b2  ', 'A1B2'], ['Z9z-9-', 'Z9Z9'], [' ab!_ cd. ', 'ABCD'],
    ['ABCD123456', 'ABCD123456'], ['a 0 9 z', 'A09Z']]) assert.equal(sanitizeRoomCode(raw), clean);
  for (const raw of [false, null, 123456, 'a-b', 'abc', 'ABCDE123456', '____', '灯会']) {
    assert.equal(sanitizeRoomCode(raw), null);
    assert.equal(parse({ type: 'pvp_room_join', roomCode: raw }), null);
  }
});

test('only the roster arrays and sanitized names cross the queue and room boundary', () => {
  const entries = [{ speciesId: 'to-be-validated' }];
  for (const type of ['pvp_queue_join', 'pvp_room_create', 'pvp_room_join']) {
    for (const mode of ['ranked_fair', 'casual_free']) {
      const invitation = type === 'pvp_room_join';
      const info = invitation ? { roomCode: 'AB2Z' } : { mode };
      const command = { type, ...info };
      const enriched = {
        type, mode, roomCode: 'a-b2z', nickname: ' 小   星\n火🌟 ', party: entries,
        fairBuilds: [], userId: 42, skill: 'forged', stars: 3,
      };
      const expected = { ...command, nickname: '小 星火🌟', party: entries, fairBuilds: [] };
      const text = JSON.stringify(enriched);
      for (const input of [enriched, text, asBytes(text)]) assert.deepEqual(parse(input), expected);
      for (const nickname of [null, 42, '  ', '']) {
        assert.deepEqual(parse({ ...command, nickname, party: 'not a team', fairBuilds: {} }), command);
      }
      assert.equal(parse({ ...command, nickname: '🌟'.repeat(18) }).nickname, '🌟'.repeat(12));
      if (!invitation) {
        for (const invalid of [undefined, 'ranked', 0, [], null]) assert.equal(parse({ type, mode: invalid }), null);
      }
    }
  }
});

test('actions are strictly bounded; reconnect alone allows an omitted room ID', () => {
  const sample = { type: 'pvp_action', roomId: 'local', action: 'skill', turn: 1, index: 0 };
  for (const action of ['skill', 'switch', 'forfeit']) {
    for (const turn of [1, 10_000]) for (const index of [-1, 0, 20]) {
      const expected = { ...sample, action, turn, index };
      assert.deepEqual(parse({ ...expected, roomId: ' local ', hp: 2 }), expected);
    }
  }
  for (const turn of [0, -1, 10_001, 1.5, '2', NaN]) assert.equal(parse({ ...sample, turn }), null);
  for (const index of [-2, 21, 1.5, '0', undefined]) assert.equal(parse({ ...sample, index }), null);
  for (const action of ['other', null, {}, ['skill']]) assert.equal(parse({ ...sample, action }), null);
  for (const type of ['pvp_action', 'pvp_room_leave', 'pvp_reconnect']) {
    const fields = type === 'pvp_action' ? sample : { type };
    for (const roomId of [null, {}, 8, 'x'.repeat(81)]) assert.equal(parse({ ...fields, roomId }), null);
    for (const roomId of [undefined, '', '  ']) {
      assert.deepEqual(parse({ ...fields, roomId }), type === 'pvp_reconnect' ? { type } : null);
    }
    for (const roomId of [' r ', 'x'.repeat(80)]) {
      assert.deepEqual(parse({ ...fields, roomId, forged: 1 }), { ...fields, roomId: roomId.trim() });
    }
  }
});

test('a nonfatal decoder replaces an invalid nickname byte while still checking the frame envelope', () => {
  const frame = Buffer.concat([
    Buffer.from('{"type":"pvp_room_join","roomCode":"abcd","nickname":"'),
    Buffer.from([255]),
    Buffer.from('"}'),
  ]);
  assert.deepEqual(parse(frame), { type: 'pvp_room_join', roomCode: 'ABCD', nickname: '\uFFFD' });
});
