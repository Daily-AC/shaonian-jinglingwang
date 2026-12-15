import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { createQuotaRouteHandler, DEFAULT_QUOTA_CONFIG, QuotaStore } from '../../../server/quota/index.ts';

delete process.env.SNJLW_ADMIN_TOKEN;
const state = '/api/quota/state';
const consume = '/api/quota/consume';
const vouchers = '/api/quota/voucher/batch';
const mail = '/api/quota/catchup-mail';
const claim = mail + '/claim';
const config = '/api/admin/config/quotas';
const now = Date.parse('2026-01-01T00:00:00+08:00');
const packet = (activityKey = 'summon_free', fields = {}) => JSON.stringify({ activityKey, ...fields });
const invalid = { error: 'INVALID_JSON', message: '请求内容格式无效' };
const tooBig = { error: 'PAYLOAD_TOO_LARGE', message: '请求体大小超出限制' };
const generic = { error: 'INTERNAL_ERROR', message: '服务暂时开小差了，请稍后再试' };

function server(t, options = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = new QuotaStore(db);
  const handler = createQuotaRouteHandler({ store, getAuthUserId: () => 1, now: () => now, ...options });
  // The dispatcher consumes an IncomingMessage event stream. Drive chunks directly
  // to cover interrupted uploads without opening a socket or relying on delays.
  const call = async (url, method, body, expected = 200, opts = {}) => {
    const req = new EventEmitter();
    let pauses = 0, resumes = 0;
    Object.assign(req, {
      headers: opts.headers ?? {}, method,
      pause: () => pauses++, resume: () => resumes++,
    });
    const writes = [];
    const replies = [];
    const res = {
      writeHead: (code, headers) => writes.push({ code, headers }),
      end: (data) => replies.push(data),
    };
    const finished = handler(req, res, url);
    for (const part of opts.chunks ?? (body === undefined ? [] : [body])) req.emit('data', part);
    if (opts.abort) req.emit('error', new Error('upload lost'));
    req.emit('end');
    if (opts.late) {
      req.emit('end');
      req.emit('error', new Error('late stream error'));
    }
    assert.equal(await finished, expected !== null);
    if (expected === null) {
      assert.deepEqual([writes, replies], [[], []]);
      return;
    }
    assert.equal(writes.length, 1);
    assert.equal(replies.length, 1);
    assert.equal(writes[0].code, expected);
    assert.deepEqual(writes[0].headers, {
      'Content-Type': 'application/json; charset=utf-8', 'Content-Length': replies[0].byteLength,
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      ...(opts.allow ? { Allow: opts.allow } : {}),
    });
    assert.equal(pauses, opts.paused ? 1 : 0);
    assert.equal(resumes, opts.resumed ? 1 : 0);
    if (opts.abort || opts.paused) {
      for (const event of ['data', 'end', 'error']) assert.equal(req.listenerCount(event), 0);
    }
    return JSON.parse(replies[0]);
  };
  return { call, store, db };
}

test('quota methods are explicit, user routes need a session and the default admin endpoint is closed', async (t) => {
  const { call } = server(t, { getAuthUserId: () => null });
  assert.equal(await call('/api/other', 'GET', undefined, null), undefined);
  for (const [path, method] of [[state, 'GET'], [consume, 'POST'], [vouchers, 'POST'], [mail, 'GET'], [claim, 'POST']]) {
    assert.deepEqual(await call(path, 'patch', undefined, 405, { allow: method }),
      { error: 'METHOD_NOT_ALLOWED', message: '不支持的请求方式' });
    assert.deepEqual(await call(path, method, undefined, 401), { error: 'UNAUTHORIZED', message: '请先登录账号' });
  }
  for (const method of ['GET', 'PUT', 'DELETE']) {
    assert.deepEqual(await call(config, method, '{}', 403), { error: 'forbidden' });
  }
});

test('the built-in admin predicate accepts the configured test credential only', async (t) => {
  const { call } = server(t);
  const secret = randomBytes(24).toString('hex');
  process.env.SNJLW_ADMIN_TOKEN = secret;
  try {
    const admin = { headers: { authorization: 'Bearer ' + secret } };
    assert.equal((await call(config, 'GET', undefined, 200, admin)).ok, true);
    assert.deepEqual(await call(config, 'GET', undefined, 403), { error: 'forbidden' });
  } finally {
    delete process.env.SNJLW_ADMIN_TOKEN;
  }
});

test('valid claims, consumption and exchanges return the updated SQLite state', async (t) => {
  const { call, store } = server(t);
  assert.deepEqual(await call(state), store.getQuotaState(1, now));
  assert.deepEqual(await call(mail, 'get'), store.getCatchupMail(1));
  assert.equal((await call(claim, 'post', '  ')).voucherBalance, 100);
  assert.equal((await call(claim, 'POST')).alreadyClaimed, true);
  const draw = await call(consume, 'POST', packet(), 200, { late: true });
  assert.equal(draw.consumed, 1);
  assert.equal(draw.activity.remaining, 9);
  const paid = await call(consume, 'POST', packet('summon_free', { count: 10, useVoucher: true }));
  assert.equal(paid.consumed, 10);
  assert.equal(paid.vouchersSpent, 1);
  assert.deepEqual(await call(consume, 'POST', packet('summon_free', { useVoucher: false }), 409), {
    error: 'QUOTA_EXCEEDED', message: '今日可用次数不足，可使用活动重置券或等待明日零点刷新',
  });
  const exchange = await call(vouchers, 'POST', packet('summon_free', { count: 50 }));
  assert.equal(exchange.grantedPlays, 50);
  assert.equal(exchange.voucherBalance, 49);
  assert.deepEqual((await call(state, 'GET')).activities.summon_free, exchange.activity);
});

test('invalid amounts and flags are rejected without touching the wallet', async (t) => {
  const { call } = server(t);
  for (const path of [consume, vouchers]) {
    assert.deepEqual(await call(path, 'POST', packet('no-such-activity'), 400), {
      error: 'INVALID_ACTIVITY', message: '请指定有效的活动类型',
    });
    assert.deepEqual(await call(path, 'POST', packet('summon_free', { count: '1' }), 400), {
      error: 'INVALID_COUNT', message: path === consume ? '单次消耗仅支持 1、10 或 50 次' : '批量使用重置券仅支持 1、10 或 50 次',
    });
  }
  assert.deepEqual(await call(consume, 'POST', packet('summon_free', { useVoucher: 'yes' }), 400), {
    error: 'INVALID_REQUEST', message: 'useVoucher 必须为布尔值',
  });
  assert.equal((await call(vouchers, 'POST', packet(), 400)).error, 'INVALID_COUNT');
  assert.equal((await call(vouchers, 'POST', packet('summon_free', { count: 1 }), 409)).error, 'INSUFFICIENT_VOUCHERS');
  const status = await call(state);
  assert.equal(status.voucherBalance, 0);
  assert.equal(status.activities.summon_free.usedCount, 0);
});

test('admins can only read and patch valid rules, with the same date and normalized labels on the next read', async (t) => {
  const { call } = server(t, { isAdmin: () => true });
  assert.deepEqual(await call(config, 'GET'), { ok: true, quotas: DEFAULT_QUOTA_CONFIG, updatedAt: null });
  assert.deepEqual(await call(config, 'DELETE', undefined, 405, { allow: 'GET, PUT' }), {
    error: 'METHOD_NOT_ALLOWED', message: '不支持的请求方式',
  });
  assert.deepEqual(await call(config, 'PUT', '{}', 400), {
    error: 'INVALID_CONFIG', message: '缺少有效的 quotas 配置对象',
  });
  assert.deepEqual(await call(config, 'PUT', ' ', 400), invalid);
  assert.deepEqual(await call(config, 'PUT', JSON.stringify({ quotas: { fake: {} } }), 400), {
    error: 'INVALID_CONFIG', message: '未知的活动键: fake',
  });
  assert.equal((await call(config, 'GET')).updatedAt, null);
  const next = { ...DEFAULT_QUOTA_CONFIG.summon_free, limit: 2, label: '本周活动' };
  const post = Buffer.from(JSON.stringify({ quotas: { summon_free: { ...next, label: ' 本周活动 ' } } }));
  const changed = await call(config, 'PUT', undefined, 200, { chunks: [post.subarray(0, -6), post.subarray(-6)] });
  assert.deepEqual(changed, { ok: true, quotas: { ...DEFAULT_QUOTA_CONFIG, summon_free: next }, updatedAt: new Date(now).toISOString() });
  assert.deepEqual(await call(config, 'GET'), changed);
  assert.equal((await call(state, 'GET')).activities.summon_free.remaining, 2);
});

test('request limits use bytes, including chunk boundaries, gzip expansion and declared lengths', async (t) => {
  const maxBodyBytes = 128;
  const { call } = server(t, { maxBodyBytes });
  const exact = packet().padEnd(maxBodyBytes);
  const gzip = { 'content-encoding': '  GZip ' };
  assert.equal((await call(consume, 'POST', exact, 200, { headers: { 'content-length': '128' } })).consumed, 1);
  assert.equal((await call(consume, 'POST', gzipSync(exact), 200, { headers: gzip })).consumed, 1);
  assert.deepEqual(await call(consume, 'POST', gzipSync(exact + ' '), 413, { headers: gzip }), tooBig);
  assert.deepEqual(await call(consume, 'POST', undefined, 413, { headers: { 'content-length': '129' }, resumed: true }), tooBig);
  assert.deepEqual(await call(consume, 'POST', undefined, 413, {
    chunks: [exact.slice(0, 64), Buffer.from(exact.slice(64, -1)), '花'], paused: true,
  }), tooBig);
  assert.deepEqual(await call(consume, 'POST', packet(), 400, { headers: { 'content-encoding': 'br' }, resumed: true }), invalid);
  assert.deepEqual(await call(consume, 'POST', 'not gzip', 400, { headers: gzip }), invalid);
  assert.deepEqual(await call(consume, 'POST', undefined, 500, { chunks: ['{'], abort: true }), generic);
  for (const raw of [undefined, '', ' ', '{', '"text"', 'null', '[]', '42']) {
    assert.deepEqual(await call(consume, 'POST', raw, 400), invalid);
  }
  assert.deepEqual(await call(claim, 'POST', '{', 400), invalid);
  assert.deepEqual(await call(vouchers, 'POST', '\n', 400), invalid);
});

test('default limits and a custom JSON writer preserve method metadata and do not leak store errors', async (t) => {
  const { call, db } = server(t, { isAdmin: () => true, now: undefined });
  assert.equal((await call(consume, 'POST', packet().padEnd(16_384))).consumed, 1);
  assert.deepEqual(await call(consume, 'POST', packet().padEnd(16_385), 413, { paused: true }), tooBig);
  db.exec('DROP TABLE user_catchup_claims; DROP TABLE runtime_config; DROP TABLE user_quota_wallets');
  for (const path of [state, mail, config]) assert.deepEqual(await call(path, 'GET', undefined, 500), generic);
  assert.deepEqual(await call(config, 'PUT', JSON.stringify({ quotas: { summon_free: { mode: 'daily_cap', limit: 1 } } }), 500), generic);
  const sent = [];
  const handler = createQuotaRouteHandler({
    isAdmin: () => false, getAuthUserId: () => null,
    sendJson: (_res, status, body, headers) => sent.push({ status, body, headers }),
  });
  assert.equal(await handler({ method: 'POST' }, {}, state), true);
  assert.deepEqual(sent, [{
    status: 405, body: { error: 'METHOD_NOT_ALLOWED', message: '不支持的请求方式' }, headers: { Allow: 'GET' },
  }]);
});
