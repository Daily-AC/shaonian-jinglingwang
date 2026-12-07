/**
 * 《少年精灵王》L1 单元测试：shared/protocol.ts 校验器/解析器 + server/db.ts scrypt 密码哈希
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  clampCoord,
  parseClientWsMessage,
  parseSlotIndex,
  sanitizeAvatar,
  sanitizeMapId,
  sanitizeNickname,
  STAGE_HEIGHT,
  STAGE_WIDTH,
  validatePassword,
  validateQuwanId,
  validateSaveSlotPayload,
  validateUsername,
} from '../../shared/protocol.ts';
import { hashPassword, verifyPassword } from '../../server/db.ts';
import { createFreshSave } from '../../src/engine/save.ts';

describe('L1 协议校验器与消息解析器四象限测试', () => {
  test('validateUsername：合法、边界、非法与注入字符拦截', () => {
    assert.deepEqual(validateUsername('abc'), { ok: true, value: 'abc' });
    assert.deepEqual(validateUsername('  源深镇训练师_01-a  '), {
      ok: true,
      value: '源深镇训练师_01-a',
    });
    assert.equal(validateUsername('a'.repeat(24)).ok, true);

    assert.equal(validateUsername('ab').ok, false);
    assert.equal(validateUsername('a'.repeat(25)).ok, false);
    assert.equal(validateUsername('bad user').ok, false);
    assert.equal(validateUsername('<script>').ok, false);
    assert.equal(validateUsername(12345).ok, false);
    assert.equal(validateUsername(null).ok, false);
  });

  test('validateQuwanId：8 位趣丸号区间 10000000..99999999', () => {
    assert.deepEqual(validateQuwanId('10000000'), { ok: true, value: '10000000' });
    assert.deepEqual(validateQuwanId(' 99999999 '), { ok: true, value: '99999999' });
    assert.equal(validateQuwanId('01234567').ok, false);
    assert.equal(validateQuwanId('1234567').ok, false);
    assert.equal(validateQuwanId('123456789').ok, false);
    assert.equal(validateQuwanId('1234abcd').ok, false);
    assert.equal(validateQuwanId(10082014).ok, false);
  });

  test('validatePassword：长度边界 6..128 与控制字符拦截', () => {
    assert.deepEqual(validatePassword('123456'), { ok: true, value: '123456' });
    assert.equal(validatePassword('p'.repeat(128)).ok, true);
    assert.equal(validatePassword('12345').ok, false);
    assert.equal(validatePassword('p'.repeat(129)).ok, false);
    assert.equal(validatePassword('abc\n123').ok, false);
    assert.equal(validatePassword('abc\u0000123').ok, false);
    assert.equal(validatePassword(undefined).ok, false);
  });

  test('clampCoord & sanitizeNickname & sanitizeMapId & sanitizeAvatar', () => {
    assert.equal(clampCoord(470, STAGE_WIDTH), 470);
    assert.equal(clampCoord(-50, STAGE_WIDTH), 0);
    assert.equal(clampCoord(5000, STAGE_WIDTH), STAGE_WIDTH);
    assert.equal(clampCoord(Number.NaN, STAGE_HEIGHT), 0);
    assert.equal(clampCoord(Number.POSITIVE_INFINITY, STAGE_HEIGHT), 0);
    assert.equal(clampCoord('400', STAGE_WIDTH), 0);

    assert.equal(sanitizeNickname('  龙脉\u0000之骑士  '), '龙脉之骑士');
    assert.equal(sanitizeNickname('一二三四五六七八九十一二三四'), '一二三四五六七八九十一二');
    assert.equal(sanitizeNickname('   \t\n  '), '小精灵师');
    assert.equal(sanitizeNickname(null), '小精灵师');

    assert.equal(sanitizeMapId('home'), 'home');
    assert.equal(sanitizeMapId('shenshou'), 'shenshou');
    assert.equal(sanitizeMapId('__proto__'), null);
    assert.equal(sanitizeMapId('constructor'), null);
    assert.equal(sanitizeMapId('unknown_map'), null);

    assert.deepEqual(
      sanitizeAvatar({
        gender: 'F',
        costumeId: 'cool_guy',
        followerSpeciesId: 'huobaotu',
        followerShiny: 1,
      }),
      {
        gender: 'F',
        costumeId: 'cool_guy',
        followerSpeciesId: 'huobaotu',
        followerShiny: true,
      },
    );

    assert.deepEqual(
      sanitizeAvatar({
        gender: 'X',
        costumeId: '../etc/passwd',
        followerSpeciesId: '<img src=x>',
      }),
      {
        gender: 'M',
        costumeId: 'starter_cap',
        followerSpeciesId: null,
        followerShiny: false,
      },
    );
  });

  test('parseClientWsMessage：合法消息归一化与畸形/超大帧安全拒绝', () => {
    const join = parseClientWsMessage(
      JSON.stringify({
        type: 'join_map',
        mapId: 'shanbei',
        x: 1500,
        y: -20,
        facing: 'left',
        dirY: 'b',
        moving: 1,
        nickname: '  小星\u0007超长名字训练师啊  ',
        avatar: { gender: 'F', costumeId: 'cute_duck', followerSpeciesId: 'youyalu', followerShiny: false },
      }),
    );
    assert.deepEqual(join, {
      type: 'join_map',
      mapId: 'shanbei',
      x: STAGE_WIDTH,
      y: 0,
      facing: 'left',
      dirY: 'b',
      moving: true,
      nickname: '小星超长名字训练师啊',
      avatar: {
        gender: 'F',
        costumeId: 'cute_duck',
        followerSpeciesId: 'youyalu',
        followerShiny: false,
      },
    });

    const move = parseClientWsMessage(
      JSON.stringify({
        type: 'move',
        mapId: 'home',
        x: 320.5,
        y: 410.25,
        facing: 'right',
        dirY: 'f',
        moving: false,
        seq: 42.9,
      }),
    );
    assert.deepEqual(move, {
      type: 'move',
      mapId: 'home',
      x: 320.5,
      y: 410.25,
      facing: 'right',
      dirY: 'f',
      moving: false,
      seq: 42,
    });

    assert.deepEqual(parseClientWsMessage(JSON.stringify({ type: 'ping', ts: 12345 })), {
      type: 'ping',
      ts: 12345,
    });
    assert.deepEqual(parseClientWsMessage(JSON.stringify({ type: 'leave_map', mapId: 'home' })), {
      type: 'leave_map',
      mapId: 'home',
    });

    assert.equal(parseClientWsMessage(''), null);
    assert.equal(parseClientWsMessage('{bad json'), null);
    assert.equal(parseClientWsMessage('[]'), null);
    assert.equal(parseClientWsMessage(JSON.stringify({ type: 'unknown' })), null);
    assert.equal(parseClientWsMessage(JSON.stringify({ type: 'move', mapId: 'home', seq: -1 })), null);
    assert.equal(parseClientWsMessage(JSON.stringify({ type: 'move', mapId: 'bad', seq: 1 })), null);
    assert.equal(parseClientWsMessage(JSON.stringify({ type: 'ping', ts: 'bad' })), null);

    const oversized = JSON.stringify({ type: 'update_avatar', nickname: 'a'.repeat(20_000), avatar: {} });
    assert.equal(parseClientWsMessage(oversized), null);
  });

  test('validateSaveSlotPayload & parseSlotIndex', () => {
    assert.equal(parseSlotIndex(0), 0);
    assert.equal(parseSlotIndex('2'), 2);
    assert.equal(parseSlotIndex('3'), null);
    assert.equal(parseSlotIndex(-1), null);

    const fresh = createFreshSave(1, '小星', 'F', '0001 源深镇', 'youyalu', '10082014');
    assert.equal(validateSaveSlotPayload(fresh, 1).ok, true);
    assert.equal(validateSaveSlotPayload(fresh, 0).ok, false);

    const badParty = { ...fresh, party: [] };
    assert.equal(validateSaveSlotPayload(badParty, 1).ok, false);

    const badPearls = { ...fresh, pearls: -10 };
    assert.equal(validateSaveSlotPayload(badPearls, 1).ok, false);

    const badMap = { ...fresh, mapId: 'nonexistent' };
    assert.equal(validateSaveSlotPayload(badMap, 1).ok, false);
  });
});

describe('L1 scrypt 密码哈希与恒定时间校验', () => {
  test('随机盐值哈希、正确口令通过、错误口令与篡改格式拒绝', () => {
    const h1 = hashPassword('Sinomon#2014');
    const h2 = hashPassword('Sinomon#2014');
    assert.notEqual(h1, h2, '每次生成盐值应不同');
    assert.ok(h1.startsWith('scrypt$'));

    assert.equal(verifyPassword('Sinomon#2014', h1), true);
    assert.equal(verifyPassword('Sinomon#2014', h2), true);
    assert.equal(verifyPassword('WrongPass!1', h1), false);
    assert.equal(verifyPassword('Sinomon#2014', 'plain$abc$def'), false);
    assert.equal(verifyPassword('Sinomon#2014', 'scrypt$short$short'), false);
    assert.equal(verifyPassword('Sinomon#2014', ''), false);
  });
});
