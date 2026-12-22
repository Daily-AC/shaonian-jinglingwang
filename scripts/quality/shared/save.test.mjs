import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseSlotIndex, validatePassword, validateQuwanId, validateSaveSlotPayload, validateUsername,
} from '../../../shared/protocol.ts';

test('username, trainer number, password and slot validation distinguish endpoints and refuse control characters', () => {
  const deny = (check, entries, error) => {
    for (const input of entries) assert.deepEqual(check(input), { ok: false, error });
  };
  const accepts = (check, inputs) => {
    for (const value of inputs) assert.deepEqual(check(value), { ok: true, value });
  };
  deny(validateUsername, [1, null], '账号名必须为字符串');
  deny(validateUsername, [' ', 'ab', 'x'.repeat(25)], '账号名长度需为 3~24 个字符');
  deny(validateUsername, ['bad.', '!bad', 'empty space', 'a😀b'], '账号名仅支持中文、字母、数字、下划线或连字符');
  accepts(validateUsername, ['abc', 'x'.repeat(24), 'A-_0z9一龥']);
  assert.deepEqual(validateUsername('  a-b '), { ok: true, value: 'a-b' });
  deny(validateQuwanId, [1, null], '趣丸号必须为 8 位数字字符串');
  deny(validateQuwanId, ['9999999', '100000000', '01234567', 'x12345678', '12345678x', 'xABCDEFG'], '趣丸号需为 10000000~99999999 的 8 位数字');
  accepts(validateQuwanId, ['10000000', '99999999']);
  assert.deepEqual(validateQuwanId(' 10000009 '), { ok: true, value: '10000009' });
  deny(validatePassword, [null, []], '密码必须为字符串');
  deny(validatePassword, ['x'.repeat(5), 'x'.repeat(129)], '密码长度需为 6~128 个字符');
  deny(validatePassword, ['\u0000xxxxx', 'xxxxx\u001f', 'xxx\u007fxx', 'xxxxx\t'], '密码包含非法控制字符');
  accepts(validatePassword, ['a'.repeat(6), 'a'.repeat(128), ' xxxxx ', 'xxxxx\u0080']);
  for (const i of [0, 1, 2]) {
    assert.equal(parseSlotIndex(i), i);
    assert.equal(parseSlotIndex(String(i)), i);
  }
  for (const i of [-1, 3, '03', '1 ', '01', null, false, [0]]) assert.equal(parseSlotIndex(i), null);
});

const pet = { uid: 'first', speciesId: 'huoxintu', level: 1, hp: 0 };
const first = {
  slotIndex: 2, playerName: '星', mapId: 'home', pos: { x: 0, y: 0 },
  party: [pet], pearls: 0, stamps: 0, stamina: 0, maxStamina: 0, honor: 0, reputation: 0,
  badges: ['first'], items: { ink: 0 }, starterId: 'huoxintu', storage: [], seenSpecies: ['huoxintu'],
  caughtSpecies: ['huoxintu'], daily: { dateKey: '2025-01-01' }, stats: {},
};
const validate = slot => validateSaveSlotPayload(slot, 2);
function invalid(patch, error) {
  assert.deepEqual(validate({ ...first, ...patch }), { ok: false, error });
}
function badField(key, samples, message) {
  for (const value of samples) invalid({ [key]: value }, message);
}

test('a valid save is returned unchanged, including optional fields from old and new clients', () => {
  const full = {
    ...first, playerName: '星'.repeat(24), pos: { x: 960, y: 560 },
    party: Array.from({ length: 6 }, (_, i) => ({ ...pet, uid: 'member-' + i, level: 100, hp: 830 })),
    flags: { windchimeFestival: 'old' }, storage: [pet], v3: { farmPlots: [] },
  };
  for (const save of [first, full]) {
    const before = structuredClone(save);
    const result = validate(save);
    assert.equal(result.ok, true);
    assert.equal(result.save, save);
    assert.deepEqual(save, before);
  }
});

test('a mismatched or damaged character fails at its first invalid field', () => {
  for (const value of [null, 0, 'string', []]) {
    assert.deepEqual(validate(value), { ok: false, error: '存档结构必须为对象' });
  }
  badField('slotIndex', [0, '2', null], '存档槽位编号不匹配');
  badField('playerName', [12, null, '', '  ', 'a'.repeat(25)], '训练师名称无效');
  badField('mapId', [false, 'missing'], '存档所在地图无效');
  badField('pos', [null, 1, {}, { x: 0 }, { x: '1', y: 0 }, { x: 1, y: '2' }, { x: NaN, y: 0 }, { x: 0, y: Infinity }], '角色坐标无效');
  badField('party', [0, null, [], Array(7).fill(pet)], '随身精灵队伍必须包含 1~6 只精灵');
  badField('party', [[null], ['none'], [pet, null]], '队伍中包含无效精灵数据');
  for (const [key, values] of [
    ['uid', [0, 1, '']], ['speciesId', [0, 1, '']], ['level', [0, 101, NaN, Infinity, '6']],
    ['hp', ['5', NaN, -1, Infinity]],
  ]) for (const value of values) invalid({ party: [pet, { ...pet, [key]: value }] }, '精灵等级或体力数值越界');
});

test('every grant-bearing field, badge list, bag, pokedex and daily record is checked before credit', () => {
  for (const key of ['pearls', 'stamps', 'stamina', 'maxStamina', 'honor', 'reputation']) {
    badField(key, [NaN, Infinity, -1, '0', undefined], '角色资源数值非法');
  }
  badField('badges', [1, ['first', 1]], '徽章列表格式无效或数量超限');
  badField('items', [0, null, []], '道具背包格式无效');
  badField('items', [{ value: NaN }, { x: 0, y: -1 }, { x: '0' }], '道具数量必须为非负有限数字');
  badField('starterId', [1, ''], '初始主宠信息缺失');
  badField('storage', [null, {}], '精灵仓库列表格式无效或数量超限');
  badField('seenSpecies', [1, ['a', null]], '已见图鉴列表格式无效或数量超限');
  badField('caughtSpecies', [null, ['b', []]], '已捕获图鉴列表格式无效或数量超限');
  badField('daily', [null, 1, []], '日常记录字段缺失或无效');
  badField('daily', [{}, { dateKey: ' ' }, { dateKey: 1 }], '日常记录日期字段无效');
  badField('stats', [null, [], 1], '战绩统计字段缺失或无效');
});
