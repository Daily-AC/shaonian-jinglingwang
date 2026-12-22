import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { ActionError, ActionVersionConflictError, createActionsRouteHandler } from '../../../server/actions/index.ts';

const route = 'shop/buy-item';
const base = { slotIndex: 2, expectedVersion: 8 };
const stock = { itemId: 'potion_small', count: 3 };
const invalid = { error: 'INVALID_JSON', message: '请求内容不太对劲，请再试一次哦！' };
const tooBig = { error: 'PAYLOAD_TOO_LARGE', message: '发送的内容太大啦，请稍后再试哦！' };
const failed = { error: 'INTERNAL_ERROR', message: '趣丸岛刚刚开了一点小差，请稍后再试哦！' };
const actor = { spriteUid: 'lead' };
const voucher = { useVoucher: true };
const table = [
  [route, 'shopBuyItem', stock, ['道具编号', '购买数量']],
  ['shop/buy-costume', 'shopBuyCostume', { costumeId: 'clothes', currency: 'pearls' }, ['服装编号', '兑换方式']],
  ['shop/stamp-draw', 'shopStampDraw', { action: 'draw', mode: 'single', offerId: 'offer' }, ['操作方式', '抽奖模式', '兑换编号']],
  ['gacha/summon-roll', 'gachaSummonRoll', { tier: 'free', action: 'roll', ...voucher }, ['召唤方式', '召唤操作', '重置券选项']],
  ['gacha/summon-catch', 'gachaSummonCatch', { ballId: 'free_heart', action: 'contract' }, ['精灵球编号', '契约操作']],
  ['gacha/hunt-draw', 'gachaHuntDraw', { kind: 'feast', tier: 1, action: 'draw', count: 2, depositToBox: false, ...voucher },
    ['玩法类型', '档位', '操作方式', '次数', '暂存箱选项', '重置券选项']],
  ['gacha/egg-shop', 'gachaEggShop', { action: 'buy', tier: 'gold' }, ['孵蛋操作', '精灵蛋种类']],
  ['gacha/dragon-orb', 'gachaDragonOrb', { action: 'collect' }, ['龙珠操作']],
  ['gacha/constellation-draw', 'gachaConstellationDraw', { action: 'light', signIndex: 1, starIndex: 2, usePearls: false, ...voucher },
    ['星座操作', '星座序号', '星辰序号', '珍珠点亮选项', '重置券选项']],
  ['gacha/flip-card', 'gachaFlipCard', { action: 'flip', cardIndex: 3, ...voucher }, ['翻牌操作', '星光牌编号', '重置券选项']],
  ['pet/iv-wash', 'petIvWash', { ...actor, ...voucher }, ['精灵编号', '重置券选项']],
  ['pet/nature-roll', 'petNatureRoll', { ...actor, ...voucher }, ['精灵编号', '重置券选项']],
  ['pet/nature-upgrade', 'petNatureUpgrade', actor, ['精灵编号']],
  ['pet/ev-allocate', 'petEvAllocate', { ...actor, stat: 'hp', amount: 25, reset: false },
    ['精灵编号', '能力项目', '分配点数', '重置选项']],
  ['pet/mega-evolve', 'petMegaEvolve', actor, ['精灵编号']],
];

function routes(options = {}) {
  const calls = [];
  const engine = {
    withSessionTokenHash: (_hash, fn) => fn(),
    ...Object.fromEntries(table.map(([, method]) => [method, (userId, fields) => {
      calls.push({ method, userId, fields });
      return { ok: true, operation: method };
    }])),
  };
  const handle = createActionsRouteHandler({
    engine, requireAuthUser: () => ({ id: 17 }), ...options,
  });
  const post = async (path, body, status = 200, stream = {}) => {
    let paused = 0, resumed = 0;
    const req = Object.assign(new EventEmitter(), {
      method: Object.hasOwn(stream, 'method') ? stream.method : 'POST',
      headers: stream.headers ?? {}, pause: () => paused++, resume: () => resumed++,
    });
    const sent = [];
    const res = { writeHead: (status, fields) => sent.push(status, fields), end: (data) => sent.push(data) };
    const response = handle(req, res, '/api/actions/' + path);
    for (const chunk of stream.chunks ?? [JSON.stringify(body)]) req.emit('data', chunk);
    if (stream.abort) req.emit('error', new Error('request interrupted'));
    req.emit('end');
    if (stream.late) {
      req.emit('end');
      req.emit('error', new Error('late stream error'));
    }
    assert.equal(await response, status !== null);
    if (status === null) {
      assert.deepEqual(sent, []);
      return;
    }
    assert.equal(sent.length, 3);
    const [code, headers, buffer] = sent;
    assert.equal(code, status);
    assert.deepEqual(headers, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': buffer.byteLength,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(status === 405 ? { Allow: 'POST' } : {}),
    });
    assert.equal(paused, stream.paused ? 1 : 0);
    assert.equal(resumed, stream.resumed ? 1 : 0);
    if (stream.abort || stream.paused) {
      for (const label of ['data', 'end', 'error']) assert.equal(req.listenerCount(label), 0);
    }
    return JSON.parse(buffer.toString('utf8'));
  };
  return { post, calls, handle };
}

test('each economy route forwards only the selected role and its own typed fields', async () => {
  const { post, calls } = routes();
  for (const [path, method, fields] of table) {
    const result = await post(path, { ...base, ...fields, userId: 55, other: 'not part of this action' }, 200, { method: 'post' });
    assert.deepEqual(result, { ok: true, operation: method });
    assert.deepEqual(calls.shift(), { method, userId: 17, fields: { ...base, ...fields } });
    const fallback = Object.fromEntries(Object.keys(fields).map((key) => [
      key, ['itemId', 'costumeId', 'kind', 'spriteUid'].includes(key) || path === 'gacha/egg-shop' ? '' : undefined,
    ]));
    await post(path, { slotIndex: 0 });
    assert.deepEqual(calls.shift(), {
      method, userId: 17, fields: { slotIndex: 0, expectedVersion: undefined, ...fallback },
    });
  }
  await post(route, { slotIndex: 1, expectedVersion: 0, itemId: null, count: null });
  assert.deepEqual(calls.shift().fields, { slotIndex: 1, expectedVersion: 0, itemId: '', count: undefined });
  await post('pet/iv-wash', { slotIndex: 1, expectedVersion: null, useVoucher: null });
  assert.deepEqual(calls.shift().fields, { slotIndex: 1, expectedVersion: undefined, spriteUid: '', useVoucher: undefined });
  assert.equal(calls.length, 0);
});

test('wrong field types, malformed slots and invalid request versions fail before any action', async () => {
  const { post, calls } = routes();
  for (const [path, , fields, labels] of table) {
    for (const [i, key] of Object.keys(fields).entries()) {
      const numeric = typeof fields[key] === 'number';
      assert.deepEqual(await post(path, { ...base, ...fields, [key]: {} }, 400), {
        error: 'INVALID_REQUEST', message: labels[i] + (numeric ? '必须是数字哦！' : '的格式不太正确哦！'),
      });
    }
  }
  assert.deepEqual(await post(route, { ...stock, slotIndex: 3 }, 400), {
    error: 'INVALID_SLOT', message: '请选择正确的冒险存档槽位哦！',
  });
  for (const expectedVersion of [-1, 1.2, '1']) {
    assert.deepEqual(await post(route, { ...base, expectedVersion }, 400), {
      error: 'INVALID_EXPECTED_VERSION', message: '进度版本号不太对劲，请刷新后再试哦！',
    });
  }
  assert.equal((await post(route, null, 400, { chunks: ['{"slotIndex":0,"count":1e999}'] })).error, 'INVALID_REQUEST');
  assert.equal(calls.length, 0);
});

test('unknown routes pass through, recognized routes authenticate first and reject unsupported verbs', async () => {
  const { post, calls } = routes();
  assert.equal(await post('other', {}, null), undefined);
  for (const method of ['GET', undefined, 'DELETE']) {
    assert.deepEqual(await post(route, {}, 405, { method }), { error: 'METHOD_NOT_ALLOWED', message: '不支持这种请求方式哦！' });
  }
  const expired = routes({ requireAuthUser: () => null });
  assert.equal(await expired.handle({ method: 'POST' }, {}, '/api/actions/' + route), true);
  assert.equal(calls.length + expired.calls.length, 0);
});

test('size checks cover both compressed and expanded bodies and respond once to a broken stream', async () => {
  const { post, calls } = routes();
  const text = JSON.stringify({ ...base, ...stock }).padEnd(32768);
  const zipped = { 'content-encoding': '  GZip ' };
  await post(route, null, 200, { chunks: [text.slice(0, 8), Buffer.from(text.slice(8))], headers: { 'content-length': '32768' }, late: true });
  await post(route, null, 200, { chunks: [gzipSync(text)], headers: zipped });
  assert.equal(calls.length, 2);
  assert.deepEqual(await post(route, null, 413, { chunks: [text, 'x'], paused: true }), tooBig);
  assert.deepEqual(await post(route, null, 413, {
    chunks: ['{}'], resumed: true, headers: { 'content-length': '32769' },
  }), tooBig);
  assert.deepEqual(await post(route, null, 413, { chunks: [gzipSync(text + ' ')], headers: zipped }), tooBig);
  assert.deepEqual(await post(route, null, 400, { chunks: ['invalid'], headers: zipped }), invalid);
  assert.deepEqual(await post(route, null, 400, { chunks: [text], resumed: true, headers: { 'content-encoding': 'br' } }), invalid);
  assert.deepEqual(await post(route, {}, 500, { abort: true }), failed);
  for (const raw of ['', '   ', '{', 'null', '0', '[]', '"invalid"']) {
    assert.deepEqual(await post(route, null, 400, { chunks: [raw] }), invalid);
  }
  assert.equal(calls.length, 2);
  const small = routes({ maxBodyBytes: 20 });
  assert.deepEqual(await small.post(route, { ...base, ...stock }, 413, { paused: true }), tooBig);
});

test('error responses retain expected conflicts and explicit extra information only', async () => {
  const conflict = { error: 'VERSION_CONFLICT', serverVersion: 99, save: { slotIndex: 2 }, updatedAt: 'test' };
  for (const [error, status, payload] of [
    [new ActionVersionConflictError(conflict), 409, conflict],
    [new ActionError(412, 'SLOT_RETIRED', 'changed', { selected: 2 }), 412,
      { error: 'SLOT_RETIRED', message: 'changed', selected: 2 }],
    [new Error('local persistence details'), 500, failed],
  ]) {
    const { post } = routes({ engine: { withSessionTokenHash: (_hash, fn) => fn(), shopBuyItem() { throw error; } } });
    assert.deepEqual(await post(route, { ...base, ...stock }, status), payload);
  }
});
