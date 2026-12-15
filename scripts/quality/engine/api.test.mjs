import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import * as api from '../../../src/engine/api.ts';
import { bindPageAccount } from '../../../src/engine/pageAccount.ts';
import { clearSlotEffects, withSlotVersion } from '../../../src/engine/slotEffects.ts';
import { browserGlobals } from './browser.mjs';

afterEach(() => {
  bindPageAccount(null);
  clearSlotEffects();
  api.setClientBuildIdForTest(null);
});

const ok = { ok: true };
const jsonHeaders = { 'Content-Type': 'application/json' };
const selection = { slotIndex: 2, version: 7 };
const account = { 'X-Page-Account': '42' };
const selected = { ...account, 'X-Slot-Version': '7' };
const grant = { ...selection, ok: true };
const jsonResponse = (value, opts = {}) => Response.json(value, opts);

function capture(t) {
  bindPageAccount(42);
  const calls = [];
  let reply = ok;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, ...init });
    return jsonResponse(reply);
  });
  const exercise = async (
    call,
    url,
    { method = 'GET', body, headers = account, extra = {}, response = ok, empty = false } = {},
  ) => {
    reply = response;
    const result = await call();
    assert.equal(calls.length, 1, url);
    if (url.startsWith('/api/actions/festival/')) {
      assert.ok(calls[0].signal instanceof AbortSignal);
      assert.equal(calls[0].signal.aborted, false);
      extra = { ...extra, signal: calls[0].signal };
    }
    assert.deepEqual(
      calls.pop(),
      {
        url,
        method,
        credentials: 'same-origin',
        headers: { ...headers, ...(body === undefined ? {} : jsonHeaders) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        ...(method === 'GET' ? { cache: 'no-store' } : {}),
        ...extra,
      },
      url,
    );
    assert.deepEqual(result, empty ? undefined : response, url);
  };
  const post = (call, url, body, opts) => exercise(call, url, { method: 'POST', body, ...opts });
  const select = () => exercise(() => api.fetchSaveSlot(2), '/api/save/2', { response: selection });
  return { exercise, post, select, calls };
}

test('only login and registration omit the page account, and role creation binds the returned version', async (t) => {
  const { exercise, post, select } = capture(t);
  const registration = { username: 'trial_user' };
  const login = { identifier: 'trial_user' };
  await post(() => api.loginAccount(login), '/api/auth/login', login, { headers: {} });
  await post(() => api.registerAccount(registration), '/api/auth/register', registration, { headers: {} });
  await exercise(api.fetchMe, '/api/auth/me');
  await post(api.logoutAccount, '/api/auth/logout', undefined, { empty: true });
  await exercise(api.fetchSaves, '/api/saves');
  await select();
  assert.deepEqual(await withSlotVersion(2, async (h) => h), { 'X-Slot-Version': '7' });
  const draft = { playerName: '小风', gender: 'M', starterId: 'youyalu', serverName: '测试岛' };
  await post(() => api.createServerSaveSlot(1, draft), '/api/save/1/create', draft, {
    response: { ...ok, slotIndex: 1, version: 12 },
  });
  assert.deepEqual(await withSlotVersion(1, async (h) => h), { 'X-Slot-Version': '12' });
});

test('mail delivery, reading, limits and slot-scoped claims preserve their wire formats', async (t) => {
  const { exercise, post, select, calls } = capture(t);
  await exercise(() => api.fetchPlayerMails(), '/api/mails');
  for (const [limit, query] of [
    [0, '?limit=1'],
    [50.9, ''],
    [51.5, '?limit=51'],
    [300, '?limit=200'],
  ]) {
    await exercise(() => api.fetchPlayerMails(limit), '/api/mails' + query);
  }
  await post(() => api.markServerMailRead(7), '/api/mails/7/read');
  for (const options of [undefined, { title: 'Test' }, { body: 'Body' }, { title: '', body: '' }]) {
    await post(() => api.deliverMilestoneMail('weather_wins_3', options), '/api/mails/milestone', {
      refKey: 'weather_wins_3',
      ...options,
    });
  }
  await select();
  await post(() => api.claimServerMail(7, 2), '/api/mails/7/claim', { slotIndex: 2 }, { headers: selected });
  await exercise(() => api.readSlotForCredit(2), '/api/save/2', {
    headers: selected,
    response: { ...selection, version: 8 },
  });
  await assert.rejects(api.claimServerMail(7), /请重新选择训练师/);
  assert.equal(calls.length, 0);
});

test('timer and lantern actions bind the selected slot, and cancellation carries the caller signal', async (t) => {
  const { exercise, select, post } = capture(t);
  await select();
  await exercise(() => api.fetchServerTimers(2), '/api/timers?slotIndex=2', { headers: selected });
  await exercise(() => api.fetchServerTimers(2, 'farm'), '/api/timers?slotIndex=2&kind=farm', {
    headers: selected,
  });
  const req = { slotIndex: 2, kind: 'farm', refKey: 'trial' };
  for (const [send, path] of [
    [api.startServerTimer, 'start'],
    [api.batchStartServerTimers, 'batch-start'],
    [api.claimServerTimer, 'claim'],
    [api.batchClaimServerTimers, 'batch-claim'],
    [api.speedupServerTimer, 'speedup'],
    [api.cancelServerTimer, 'cancel'],
  ])
    await post(() => send(req), '/api/timers/' + path, req, { headers: selected });
  const { signal } = new AbortController();
  await post(
    () => api.requestLanternRoom(2, { action: 'sync' }, signal),
    '/api/lantern/room',
    { action: 'sync', slotIndex: 2 },
    { headers: selected, extra: { signal } },
  );
  await assert.rejects(api.requestLanternRoom(1, { action: 'sync' }), /请重新选择训练师/);
});

test('social routes encode path identifiers once, keep booleans and respect board limits', async (t) => {
  const { exercise, post, select, calls } = capture(t);
  await select();
  const quwanId = 'sample/+?';
  const path = 'sample%2F%2B%3F';
  await exercise(api.fetchChannelStats, '/api/channels/stats');
  await exercise(() => api.fetchTrainerCard(quwanId), '/api/trainer/' + path);
  await exercise(api.fetchFriends, '/api/friends');
  await post(() => api.sendFriendRequestApi(quwanId), '/api/friends/request', { quwanId });
  await post(() => api.respondFriendRequestApi(quwanId, false), '/api/friends/respond', {
    quwanId,
    accept: false,
  });
  await exercise(() => api.removeFriendApi(quwanId), '/api/friends/' + path, { method: 'DELETE' });
  await post(() => api.sendDuelInviteApi(quwanId, '654321'), '/api/friends/duel-invite', {
    quwanId,
    roomCode: '654321',
  });
  await exercise(() => api.fetchFriendVisit(quwanId), '/api/visit/' + path);
  await post(
    () => api.blessFriendHomeApi(quwanId, 'like_home', 2),
    '/api/visit/' + path + '/bless',
    { action: 'like_home', slotIndex: 2 },
    { headers: selected },
  );
  await assert.rejects(api.blessFriendHomeApi(quwanId, 'like_home'), /请重新选择训练师/);
  assert.equal(calls.length, 0);
  for (const [limit, suffix] of [
    [undefined, ''],
    [NaN, ''],
    [Infinity, ''],
    [0, '&limit=1'],
    [25.7, '&limit=25'],
    [55, '&limit=50'],
  ]) {
    await exercise(() => api.fetchGlobalLeaderboards('power', limit), '/api/leaderboards?kind=power' + suffix);
  }
});

test('authoritative festival, shop, gacha and pet actions never lose slot, version or payload fields', async (t) => {
  const { post } = capture(t);
  const slot = { slotIndex: 2, expectedVersion: 7 };
  const play = { kind: 'song', street: 0, variation: 1, petUid: 'temp', rounds: [[1, 2]] };
  await post(() => api.finishFestivalPlay(slot, play), '/api/actions/festival/play', { ...slot, play });
  await post(() => api.setFestivalPhoto(slot, { action: 'remove' }), '/api/actions/festival/photo', {
    ...slot,
    action: 'remove',
  });
  const req = { ...slot, itemId: 'potion_small', count: 2 };
  for (const [send, path] of [
    [api.actionShopBuyItem, 'shop/buy-item'],
    [api.actionShopBuyCostume, 'shop/buy-costume'],
    [api.actionShopStampDraw, 'shop/stamp-draw'],
    [api.actionGachaSummonRoll, 'gacha/summon-roll'],
    [api.actionGachaSummonCatch, 'gacha/summon-catch'],
    [api.actionGachaHuntDraw, 'gacha/hunt-draw'],
    [api.actionGachaEggShop, 'gacha/egg-shop'],
    [api.actionGachaDragonOrb, 'gacha/dragon-orb'],
    [api.actionGachaConstellationDraw, 'gacha/constellation-draw'],
    [api.actionGachaFlipCard, 'gacha/flip-card'],
    [api.actionPetIvWash, 'pet/iv-wash'],
    [api.actionPetNatureRoll, 'pet/nature-roll'],
    [api.actionPetNatureUpgrade, 'pet/nature-upgrade'],
    [api.actionPetEvAllocate, 'pet/ev-allocate'],
    [api.actionPetMegaEvolve, 'pet/mega-evolve'],
  ])
    await post(() => send(req), '/api/actions/' + path, req, { response: grant });
  const note = { category: 'suggestion', content: 'test only' };
  await post(() => api.submitFeedbackApi(note), '/api/feedback', note);
  const event = { sessionId: 'sample', events: [{ eventName: 'splash_view' }] };
  for (const keepalive of [undefined, true]) {
    await post(
      () => api.sendTelemetryBatchApi(event, keepalive ? { keepalive } : undefined),
      '/api/telemetry',
      event,
      { extra: { keepalive: !!keepalive } },
    );
  }
});

test('default HTTP failures, rate limits, conflict bodies and parsing failures surface stable errors', async (t) => {
  let response;
  t.mock.method(globalThis, 'fetch', async () => response);
  for (const [status, code, message] of [
    [401, 'UNAUTHORIZED', '请先登录账号，或检查账号密码是否正确'],
    [404, 'NOT_FOUND', '没找到这个角色哦'],
    [409, 'VERSION_CONFLICT', '你在别处更新了进度，选一个继续吧'],
    [413, 'PAYLOAD_TOO_LARGE', '进度保存遇到一点问题，请稍后再试'],
    [429, 'RATE_LIMITED', '操作太快啦，请稍后再试'],
    [500, 'HTTP_ERROR', '网络开小差啦，请稍后再试'],
  ]) {
    response = new Response(null, { status });
    await assert.rejects(api.fetchMe(), {
      name: 'ApiError',
      status,
      code,
      message,
      retryAfterSec: undefined,
      conflict: undefined,
    });
  }
  const conflict = { error: 'VERSION_CONFLICT', serverVersion: 8, save: { slotIndex: 1 }, updatedAt: 'a' };
  response = jsonResponse(conflict, { status: 409 });
  await assert.rejects(api.fetchMe(), {
    status: 409,
    code: 'VERSION_CONFLICT',
    message: '你在别的地方玩过这个角色啦，选一个继续吧',
    conflict,
  });
  response = jsonResponse(
    { error: 'BUSY', message: 'waiting', remainingMs: 1200, voucherBalance: 0 },
    { status: 409 },
  );
  await assert.rejects(api.fetchMe(), {
    status: 409,
    code: 'BUSY',
    message: 'waiting',
    remainingMs: 1200,
    voucherBalance: 0,
    conflict: undefined,
  });
  for (const [raw, retry] of [
    ['2.4', 3],
    ['0', undefined],
    ['-1', undefined],
    ['Infinity', undefined],
    ['tomorrow', undefined],
  ]) {
    response = jsonResponse(
      { message: '', error: '', remainingMs: '3', voucherBalance: '0' },
      { status: 429, headers: { 'Retry-After': raw } },
    );
    await assert.rejects(api.fetchMe(), {
      status: 429,
      code: 'RATE_LIMITED',
      retryAfterSec: retry,
      remainingMs: undefined,
      voucherBalance: undefined,
      message: retry ? '操作太快啦，请 3 秒后再试' : '操作太快啦，请稍后再试',
    });
  }
  response = jsonResponse([1], { status: 400 });
  await assert.rejects(api.fetchMe(), { status: 400, code: 'HTTP_ERROR' });
  response = new Response('{"error":"test","message":""}', { status: 404 });
  await assert.rejects(api.fetchMe(), { status: 404, code: 'test', message: '没找到这个角色哦' });
  for (const body of [
    new Response('bad', { headers: jsonHeaders }),
    new Response(' {broken'),
    new Response('<html/>'),
  ]) {
    response = body;
    assert.equal(await api.fetchMe(), null);
  }
  response = new Response('  {"ok":true}');
  assert.deepEqual(await api.fetchMe(), ok);
});

test('a network failure becomes a typed error instead of a partial success', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('offline');
  });
  await assert.rejects(api.fetchMe(), (err) => {
    assert.ok(api.isApiError(err));
    assert.equal(err.name, 'ApiError');
    assert.equal(err.status, 0);
    assert.equal(err.code, 'NETWORK_ERROR');
    assert.equal(err.message, '网络开小差啦，请检查网络后再试！');
    return true;
  });
  assert.equal(api.isApiError(new Error('no')), false);
});

test('only a new build notifies and listeners can unsubscribe', async (t) => {
  let headers = {};
  t.mock.method(globalThis, 'fetch', async () => jsonResponse(ok, { headers }));
  let calls = 0;
  const off = api.onServerBuildChanged(() => {
    calls++;
  });
  try {
    api.setClientBuildIdForTest('start');
    await api.fetchMe();
    headers = { 'x-build-id': 'start' };
    await api.fetchMe();
    assert.equal(calls, 0);
    headers = { 'x-build-id': 'new' };
    await api.fetchMe();
    await api.fetchMe();
    assert.equal(calls, 1);
    api.setClientBuildIdForTest(null);
    await api.fetchMe();
    assert.equal(calls, 1);
    off();
    api.setClientBuildIdForTest('other');
    await api.fetchMe();
    assert.equal(calls, 1);
  } finally {
    off();
  }
});

test('replacement notices handle both successful headers and unauthorized responses, isolating listeners', async (t) => {
  let response;
  t.mock.method(globalThis, 'fetch', async () => response);
  const log = [];
  const replaced = { 'x-session-replaced': '1' };
  const fallback = '你的账号刚刚在另一台设备登录，当前连接已自动断开，以保护你的冒险进度不被覆盖。';
  const bad = api.onSessionReplaced(() => {
    throw new Error('detached view');
  });
  const off = api.onSessionReplaced((message) => log.push(message));
  try {
    response = jsonResponse({ error: 'SESSION_REPLACED', message: ' old tab ' }, { status: 401 });
    await assert.rejects(api.fetchMe(), { code: 'SESSION_REPLACED', message: ' old tab ' });
    response = jsonResponse({ error: 'UNAUTHORIZED' }, { status: 401, headers: replaced });
    await assert.rejects(api.fetchMe(), { code: 'SESSION_REPLACED', message: fallback });
    for (const body of [{ message: ' selected ' }, { message: ' ' }, null, []]) {
      response = jsonResponse(body, { headers: replaced });
      assert.deepEqual(await api.fetchMe(), body);
    }
    response = jsonResponse({ error: 'SESSION_REPLACED' }, { status: 403 });
    await assert.rejects(api.fetchMe(), { status: 403 });
    response = jsonResponse({ error: 'UNAUTHORIZED' }, { status: 401 });
    await assert.rejects(api.fetchMe(), { status: 401, code: 'UNAUTHORIZED' });
    new api.ApiError({ code: 'SESSION_REPLACED', status: 401, message: '   ' });
    assert.deepEqual(log, ['old tab', fallback, 'selected', fallback, fallback, fallback, fallback]);
    off();
    response = jsonResponse({ message: 'ignored' }, { headers: replaced });
    await api.fetchMe();
    assert.equal(log.length, 7);
  } finally {
    off();
    bad();
  }
});

test('delete uses only the expected role tag, never a newer read, and requires explicit acknowledgement', async (t) => {
  const { exercise, calls } = capture(t);
  for (const expected of [
    { slotIndex: 1, deleteTag: 'tag' },
    { slotIndex: 2, deleteTag: '' },
  ]) {
    await assert.rejects(api.deleteSaveSlot(2, expected), {
      status: 428,
      code: 'SLOT_CHECK_REQUIRED',
      message: '请刷新页面，再选择要删除的角色。',
    });
  }
  assert.equal(calls.length, 0);
  await exercise(() => api.deleteSaveSlot(2, { slotIndex: 2, deleteTag: '"old"' }), '/api/save/2', {
    method: 'DELETE',
    headers: { ...account, 'If-Match': '"old"' },
    empty: true,
  });
  await exercise(() => api.deleteSaveSlot(2), '/api/save/2', {
    method: 'DELETE',
    headers: { ...account, 'If-Match': '""' },
    empty: true,
  });
  t.mock.method(globalThis, 'fetch', async () => jsonResponse({ ok: false }));
  await assert.rejects(api.deleteSaveSlot(2), {
    status: 0,
    code: 'NETWORK_ERROR',
    message: '请刷新页面，查看角色是否已删除。',
  });
});

function createRequest(length) {
  const base = { expectedVersion: 4, save: { notes: '' } };
  base.save.notes = 'x'.repeat(length - JSON.stringify(base).length);
  return base;
}

test('save compression starts at 8192, round-trips the request and never delays unload', async (t) => {
  const { exercise, calls } = capture(t);
  const short = createRequest(8191),
    long = createRequest(8192);
  await exercise(() => api.putSaveSlot(1, short), '/api/save/1', {
    method: 'PUT',
    body: short,
    extra: { keepalive: false },
  });
  assert.deepEqual(await api.putSaveSlot(1, long), ok);
  assert.equal(calls.length, 1);
  const { body, ...meta } = calls.pop();
  assert.ok(body instanceof ArrayBuffer);
  assert.deepEqual(meta, {
    url: '/api/save/1',
    credentials: 'same-origin',
    method: 'PUT',
    headers: { ...account, ...jsonHeaders, 'Content-Encoding': 'gzip' },
  });
  assert.equal(gunzipSync(body).toString(), JSON.stringify(long));
  await exercise(() => api.putSaveSlot(1, long, { keepalive: true }), '/api/save/1', {
    method: 'PUT',
    body: long,
    extra: { keepalive: true },
  });
  browserGlobals(t, { CompressionStream: undefined });
  await exercise(() => api.putSaveSlot(1, long), '/api/save/1', {
    method: 'PUT',
    body: long,
    extra: { keepalive: false },
  });
  globalThis.CompressionStream = class {
    constructor() {
      throw new Error('unsupported stream');
    }
  };
  await exercise(() => api.putSaveSlot(1, long), '/api/save/1', {
    method: 'PUT',
    body: long,
    extra: { keepalive: false },
  });
});

test('only a legacy JSON error retries a compressed save as plain text, without changing the version', async (t) => {
  const long = createRequest(8220);
  const calls = [];
  let failure;
  t.mock.method(globalThis, 'fetch', async (url, req) => {
    calls.push(req);
    return req.headers['Content-Encoding'] === 'gzip' ? failure : jsonResponse(ok);
  });
  failure = jsonResponse({ error: 'INVALID_JSON' }, { status: 400 });
  assert.deepEqual(await api.putSaveSlot(0, long), ok);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers['Content-Encoding'], 'gzip');
  assert.equal(calls[1].body, JSON.stringify(long));
  for (const [status, error] of [
    [413, 'INVALID_JSON'],
    [400, 'INVALID_ACTION'],
    [409, 'VERSION_CONFLICT'],
  ]) {
    calls.length = 0;
    failure = jsonResponse({ error }, { status });
    await assert.rejects(api.putSaveSlot(0, long), { status, code: error });
    assert.equal(calls.length, 1);
  }
});

test('a fresh page infers its own build once and accepts the first new-server notification', async (t) => {
  let reads = 0;
  browserGlobals(t, {
    document: {
      querySelector() {
        reads++;
        return { src: '/assets/index-current.js' };
      },
    },
  });
  const page = await import('../../../src/engine/api.ts?initial-page');
  let loaded = 'index-current.js';
  t.mock.method(globalThis, 'fetch', async () => jsonResponse(ok, { headers: { 'X-Build-Id': loaded } }));
  let changed = 0;
  const off = page.onServerBuildChanged(() => {
    changed++;
  });
  try {
    await page.fetchMe();
    assert.equal(changed, 0);
    loaded = 'index-next.js';
    await page.fetchMe();
    await page.fetchMe();
    assert.equal(changed, 1);
    assert.equal(reads, 1);
  } finally {
    off();
  }
});

test('text responses do not turn arbitrary arrays into structured state or a missing body into a delete confirmation', async (t) => {
  let response;
  t.mock.method(globalThis, 'fetch', async () => response);
  response = new Response('[1,2,3]');
  assert.equal(await api.fetchMe(), null);
  response = jsonResponse([1, 2, 3]);
  assert.deepEqual(await api.fetchMe(), [1, 2, 3]);
  response = new Response(null, { status: 204 });
  await assert.rejects(api.deleteSaveSlot(1), {
    status: 0,
    code: 'NETWORK_ERROR',
    message: '请刷新页面，查看角色是否已删除。',
  });
});

test('foreign error markers cannot manufacture a save conflict or replace a healthy login', async (t) => {
  let response;
  t.mock.method(globalThis, 'fetch', async () => response);
  const events = [];
  const off = api.onSessionReplaced((msg) => events.push(msg));
  try {
    response = jsonResponse({ error: 'VERSION_CONFLICT', message: 'ordinary failure' }, { status: 400 });
    await assert.rejects(api.fetchSaves(), {
      status: 400,
      code: 'VERSION_CONFLICT',
      message: 'ordinary failure',
      conflict: undefined,
    });
    response = jsonResponse({ error: 'TEMPORARY' }, { status: 503, headers: { 'X-Session-Replaced': '1' } });
    await assert.rejects(api.fetchMe(), { status: 503, code: 'TEMPORARY' });
    response = jsonResponse({ message: 'ordinary reply' }, { headers: { 'X-Session-Replaced': '0' } });
    assert.deepEqual(await api.fetchMe(), { message: 'ordinary reply' });
    assert.deepEqual(events, []);
  } finally {
    off();
  }
});

test('the room request deadline also cancels a stalled score or frame change without leaking a timer after success', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const signals = [];
  t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
    signals.push(signal);
    if (signals.length === 1) return Response.json({ ok: true });
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  });
  const slot = { slotIndex: 1, expectedVersion: 2 };
  await api.setFestivalPhoto(slot, { action: 'remove' });
  const pending = [
    api.finishFestivalPlay(slot, { kind: 'song', street: 0, variation: 1, petUid: 'test', rounds: [] }),
    api.setFestivalPhoto(slot, { action: 'remove' }),
    api.setFestivalPhoto(slot, { action: 'hang', street: 0, gameId: 'room' }),
  ];
  t.mock.timers.tick(9999);
  assert.deepEqual(signals.map(s => s.aborted), [false, false, false, false]);
  const errors = pending.map(request => assert.rejects(request, error => api.isApiError(error) && error.code === 'NETWORK_ERROR'));
  t.mock.timers.tick(1);
  assert.deepEqual(signals.map(s => s.aborted), [false, true, true, true]);
  await Promise.all(errors);
});
