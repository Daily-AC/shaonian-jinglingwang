import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { handlePvpHttpRequest } from '../../../server/pvp/httpRoutes.ts';
import { PvpStore } from '../../../server/pvp/store.ts';

const fairRoute = '/api/pvp/fair-team';
const leaders = '/api/pvp/leaderboard';
const history = '/api/pvp/history';
const stats = '/api/pvp/stats';
const first = { resolveCurrentUserId: () => 1 };
const second = { resolveCurrentUserId: () => 2 };
const now = Date.UTC(2025, 0, 1);
const roster = {
  speciesId: 'huoxintu', skillIds: ['zhuanao'], nature: '平常', gender: 'F', isShiny: true,
  nickname: '小星', displaySpeciesId: 'huobaotu', evs: { hp: 0, atk: 1, def: 0, spatk: 0, spdef: 0, spd: 0 },
};
const invalidJson = { error: 'INVALID_JSON', message: '请求体 JSON 格式无效' };
const tooLarge = { error: 'PAYLOAD_TOO_LARGE', message: '请求体大小超出限制' };

function endpoint(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = new PvpStore(db, { now: () => now });
  const call = async (url, method, options, status = 200, input = {}) => {
    let resumed = 0, paused = 0;
    const sent = [];
    const req = Object.assign(new EventEmitter(), {
      method, url: input.noUrl ? undefined : url, headers: input.headers ?? {},
      resume: () => resumed++, pause: () => paused++,
    });
    const res = { writeHead: (code, head) => sent.push(code, head), end: (data) => sent.push(data) };
    const task = handlePvpHttpRequest(req, res, url.split('?')[0], store, options);
    for (const chunk of input.chunks ?? []) req.emit('data', chunk);
    if (input.interrupt) req.emit('error', new Error('local interruption'));
    req.emit('end');
    if (input.late) {
      req.emit('end');
      req.emit('error', new Error('late response'));
    }
    assert.equal(await task, status !== null);
    if (status === null) {
      assert.deepEqual(sent, []);
      return;
    }
    assert.equal(sent.length, 3);
    const [code, headers, body] = sent;
    assert.equal(code, status);
    assert.deepEqual(headers, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': body.byteLength, 'Cache-Control': 'no-store',
    });
    assert.equal(resumed, input.resumed ? 1 : 0);
    assert.equal(paused, input.paused ? 1 : 0);
    if (input.interrupt || input.paused) {
      for (const evt of ['data', 'end', 'error']) assert.equal(req.listenerCount(evt), 0);
    }
    return JSON.parse(body);
  };
  return { call, store, db };
}

test('only supported PvP endpoints and verbs are dispatched; team and mine routes need authentication', async (t) => {
  const { call } = endpoint(t);
  assert.equal(await call('/api/health', undefined, undefined, null), undefined);
  assert.deepEqual(await call('/api/pvp/invalid', 'GET', undefined, 404), { error: 'NOT_FOUND' });
  for (const route of [fairRoute, leaders, history, stats]) {
    assert.deepEqual(await call(route, 'DELETE', undefined, 405), { error: 'METHOD_NOT_ALLOWED' });
  }
  assert.equal((await call(fairRoute, 'GET', undefined, 401)).error, 'UNAUTHORIZED');
  assert.equal((await call(history + '?mine=1', 'GET', undefined, 401)).error, 'UNAUTHORIZED');
  assert.equal((await call(leaders, 'GET', {})).selfRating, null);
  assert.equal((await call(stats, 'GET', {})).activeRooms, 0);
  for (const method of ['GET', 'PUT']) {
    assert.deepEqual(await call(fairRoute, method, {}, 401), { error: 'UNAUTHORIZED', message: '请先登录账号' });
  }
  assert.deepEqual(await call(history + '?mine=1', 'GET', {}, 401), {
    error: 'UNAUTHORIZED', message: '请先登录后查看个人战绩',
  });
  const zero = { activeRooms: 0, waitingRooms: 0, queuedRankedFair: 0, queuedCasualFree: 0 };
  assert.deepEqual(await call(stats, undefined, undefined, 200, { noUrl: true }), { season: 'S0', ...zero });
  assert.deepEqual(await call(stats, 'get', { roomManager: { getStats: () => ({ ...zero, activeRooms: 2 }) } }),
    { season: 'S0', ...zero, activeRooms: 2 });
});

test('a saved fair team is normalized, independent of other users, and cannot be replaced by an invalid update', async (t) => {
  const { call } = endpoint(t);
  const empty = { ok: true, builds: [], updatedAt: null };
  assert.deepEqual(await call(fairRoute, 'GET', first), empty);
  const invalid = await call(fairRoute, 'PUT', first, 400, { chunks: [JSON.stringify({ builds: [] })] });
  assert.deepEqual(invalid, {
    error: 'INVALID_FAIR_TEAM', message: '公平天梯队伍需要 1~6 只精灵', issues: [
      { slotIndex: -1, field: 'party', code: 'PARTY_SIZE_INVALID', message: '公平天梯队伍需要 1~6 只精灵' },
    ],
  });
  const basic = { ...roster, nickname: undefined, displaySpeciesId: 'youyalu', gender: 'M', isShiny: false };
  const payload = JSON.stringify({ builds: [{ ...roster, nickname: ' 小星 ', ivs: { hp: 31 }, charms: ['fake'] }, basic] });
  const saved = await call(fairRoute, 'put', first, 200, { chunks: [payload.slice(0, 11), Buffer.from(payload.slice(11))], late: true });
  delete basic.nickname;
  delete basic.displaySpeciesId;
  assert.deepEqual(saved, { ok: true, builds: [roster, basic], updatedAt: new Date(now).toISOString() });
  assert.deepEqual(await call(fairRoute, 'GET', first), saved);
  assert.deepEqual(await call(fairRoute, 'GET', second), empty);
  const bad = await call(fairRoute, 'PUT', first, 400, { chunks: ['{"builds":[{"speciesId":"bad"}]}'] });
  assert.equal(bad.error, 'INVALID_FAIR_TEAM');
  assert.deepEqual(await call(fairRoute, 'GET', first), saved);
});

test('fair-team uploads are bounded before and after decompression', async (t) => {
  const { call } = endpoint(t);
  const put = (status, input) => call(fairRoute, 'PUT', first, status, input);
  const payload = JSON.stringify({ builds: [roster] });
  const exact = payload + ' '.repeat(32768 - Buffer.byteLength(payload));
  assert.equal(Buffer.byteLength(exact), 32768);
  const gzip = { 'content-encoding': '  GZIP  ' };
  assert.equal((await put(200, { headers: { 'content-length': '32768' }, chunks: [exact] })).ok, true);
  assert.equal((await put(200, { headers: gzip, chunks: [gzipSync(exact)] })).ok, true);
  assert.deepEqual(await put(413, { headers: { 'content-length': '32769' }, resumed: true }), tooLarge);
  assert.deepEqual(await put(413, { headers: gzip, chunks: [gzipSync(exact + ' ')] }), tooLarge);
  assert.deepEqual(await put(413, { chunks: [exact, ' '], paused: true }), tooLarge);
  assert.deepEqual(await put(400, { headers: { 'content-encoding': 'broken' }, resumed: true, chunks: [exact] }), invalidJson);
  assert.deepEqual(await put(400, { headers: gzip, chunks: [Buffer.from('bad')] }), invalidJson);
  assert.deepEqual(await put(400, { chunks: ['['], interrupt: true }), invalidJson);
  for (const value of ['', '  ', '[]', 'null', 'text', '10', '{']) {
    assert.deepEqual(await put(400, { chunks: [value] }), invalidJson);
  }
});

test('leaderboard and history validate public reads, cap limits and preserve the mine filter', async (t) => {
  const { call, store, db } = endpoint(t);
  for (const path of [leaders, history]) {
    assert.deepEqual(await call(path + '?mode=bad', 'GET', first, 400), {
      error: 'INVALID_MODE', message: '无效的对战赛道',
    });
  }
  for (const value of ['0', '-1', 'bad']) {
    assert.deepEqual(await call(history + '?userId=' + value, 'GET', first, 400), {
      error: 'INVALID_USER_ID', message: '无效的训练师编号',
    });
  }
  const season = 'S-1_x';
  const entry = { id: 'first', mode: 'casual_free', season, p1UserId: 1, p2UserId: 2, winnerUserId: 1, turns: 6, durationMs: 300 };
  store.recordMatchAndUpdateRatings(entry);
  store.recordMatchAndUpdateRatings({ ...entry, id: 'next', p1UserId: 3, p2UserId: 4, winnerUserId: null, mode: 'ranked_fair', season: 'S0' });
  const board = await call(leaders + '?season=%20S-1_x%20&mode=casual_free&limit=1', 'GET', first);
  assert.deepEqual(board, {
    season, mode: 'casual_free', selfRating: store.getRating(1, 'casual_free', season),
    entries: store.getLeaderboard('casual_free', { limit: 1, season }),
  });
  assert.deepEqual(await call(leaders), {
    mode: 'ranked_fair', season: 'S0', selfRating: null, entries: store.getLeaderboard('ranked_fair'),
  });
  for (const input of ['bad!', '.invalid', '%20']) assert.equal((await call(leaders + '?season=' + input)).season, 'S0');
  assert.equal((await call(leaders + '?season=' + 'a'.repeat(20))).season, 'a'.repeat(16));
  assert.deepEqual(await call(history + '?mine=1&userId=4', 'GET', first), {
    mode: 'all', matches: store.getRecentMatches({ userId: 1 }),
  });
  assert.deepEqual(await call(history + '?mode=casual_free&userId=2'), {
    mode: 'casual_free', matches: store.getRecentMatches({ mode: 'casual_free', userId: 2 }),
  });
  assert.deepEqual((await call(history + '?mode=ranked_fair')).matches.map((m) => m.id), ['next']);
  assert.deepEqual((await call(history + '?limit=1')).matches.map((m) => m.id), ['next']);
  db.exec(
    "WITH RECURSIVE v(n) AS (VALUES(10) UNION ALL SELECT n+1 FROM v WHERE n<120) " +
    "INSERT INTO pvp_ratings SELECT n,'S0','ranked_fair',1000,0,0,'2025-01-01' FROM v;" +
    "WITH RECURSIVE v(n) AS (VALUES(10) UNION ALL SELECT n+1 FROM v WHERE n<120) " +
    "INSERT INTO pvp_matches (id,mode,p1_user_id,p2_user_id,winner_user_id,turns,duration_ms,created_at) SELECT 'extra'||n,'ranked_fair',1,2,NULL,0,0,'2025-01-01' FROM v;",
  );
  for (const [limit, count] of [['', 50], ['0', 50], ['none', 50], ['7', 7], ['999', 100]]) {
    assert.equal((await call(leaders + '?limit=' + limit)).entries.length, count);
  }
  assert.equal((await call(history)).matches.length, 30);
  assert.equal((await call(history + '?limit=1000')).matches.length, 100);
});
