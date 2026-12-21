import assert from 'node:assert/strict';
import test from 'node:test';
import { act, all, click, clock, input, key, mount, one, unmount } from '../dom.mjs';
import { choose, button, text } from '../menus/kit.mjs';
import { LoginScreen } from '../../../src/components/LoginScreen.tsx';
import { ApiError } from '../../../src/engine/api.ts';
import { audio } from '../../../src/engine/audio.ts';
import { createFreshSave } from '../../../src/engine/save.ts';

const account = { id: 34, username: 'local-test-name', displayName: '路标', quwanId: '70001001' };
const savedName = 'snjlw_remembered_account';
const slots = () => [null, null, null];
const roster = (i, name, overrides = {}) => ({
  playerName: name, gender: 'F', mapId: 'home', version: 8, serverName: '测试区',
  slotIndex: i, badgeCount: i, pearls: 250, starterId: 'huoxintu', updatedAt: '2025-01-02T00:00:00.000Z',
  ...overrides,
});
const flush = () => act(async () => { await new Promise(done => setImmediate(done)); });
const field = () => one('[data-testid="v2-auth-username"]');
const secrets = () => all('form input[type=password]');
const selected = () => one('.v2-ob-party-trainer').textContent;
const role = i => all('.csel-gh-slot')[i];

async function start(t, overrides = {}) {
  const actions = [], calls = [];
  const on = action => (...args) => {
    actions.push([action, ...args.filter(a => !a?.nativeEvent)]);
  };
  const history = name => actions.filter(([value]) => value === name).map(r => r.slice(1));
  const tick = clock(t);
  const reply = { current: () => Response.json({ user: account, slots: slots(), ok: true }) };
  t.mock.method(audio, 'playSfx', on('sound'));
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!['/api/auth/register', '/api/auth/login'].includes(url)) throw Error('unexpected network route');
    const body = JSON.parse(init.body);
    calls.push({ url, method: init.method, id: body.username ?? body.identifier, length: body.password.length });
    return reply.current();
  });
  const props = { authUser: null, cachedStore: { slots: slots(), lastSlotIndex: null }, serverSlots: slots(),
    onAuthSuccess: on('success'), onSelectSlot: on('select'), onCreateNew: on('create'),
    onLogout: on('out'), onDeleteSlot: on('delete'), onBack: on('back'), ...overrides };
  const update = mount(LoginScreen, props);
  await flush();
  await flush();
  return { update, history, tick, reply, calls, props };
}

test('login trims the name, rejects missing or short inputs, never stores the secret and clears a remembered identifier on request', async t => {
  localStorage.setItem(savedName, 'old-name');
  const p = await start(t);
  assert.equal(field().value, 'old-name');
  assert.equal(secrets()[0].maxLength, 128);
  input(field(), '  ');
  click('[data-testid="v2-auth-submit"]');
  assert.ok(text().includes('请输入你的账号或趣丸号'));
  input(field(), '  70001001  ');
  input(secrets()[0], 'a'.repeat(5));
  click('[data-testid="v2-auth-submit"]');
  assert.ok(text().includes('密码长度需为 6~128'));
  assert.equal(p.calls.length, 0);
  input(secrets()[0], 'b'.repeat(6));
  const held = Promise.withResolvers();
  p.reply.current = () => held.promise;
  click('[data-testid="v2-auth-submit"]');
  assert.equal(one('[data-testid="v2-auth-submit"]').disabled, true);
  const submit = new Event('submit', { cancelable: true, bubbles: true });
  act(() => { one('form').dispatchEvent(submit); });
  assert.equal(submit.defaultPrevented, true);
  assert.deepEqual(p.calls, [{ url: '/api/auth/login', method: 'POST', id: account.quwanId, length: 6 }]);
  await act(async () => { held.resolve(Response.json({ user: account, slots: slots() })); });
  await flush();
  assert.deepEqual(p.history('success'), [[account, slots()]]);
  assert.deepEqual(Object.entries(localStorage), [[savedName, account.username]]);
  click('input[type=checkbox]');
  input(field(), '70001001');
  input(secrets()[0], 'c'.repeat(8));
  p.reply.current = () => Response.json({ user: account, slots: slots() });
  click('[data-testid="v2-auth-submit"]'); await flush();
  assert.equal(localStorage.getItem(savedName), null);
  assert.equal(p.history('success').length, 2);
});

test('registration validates the name, length and confirmation, survives a server refusal and calls onAuthSuccess', async t => {
  const p = await start(t);
  click('[data-testid="v2-auth-go-register"]');
  assert.equal(secrets().length, 2);
  for (const invalid of ['a', 'a+b', 'x'.repeat(25)]) {
    input(field(), invalid);
    click('[data-testid="v2-auth-submit"]');
    assert.ok(one('[data-testid="v2-auth-error"]').textContent.length > 0);
  }
  input(field(), '  试用_果园-7  ');
  input(secrets()[0], 'x'.repeat(5));
  click('[data-testid="v2-auth-submit"]');
  assert.ok(text().includes('密码长度需为 6~128'));
  input(secrets()[0], 'x'.repeat(128));
  input(secrets()[1], 'y'.repeat(128));
  click('[data-testid="v2-auth-submit"]');
  assert.ok(text().includes('两次输入的密码不一致'));
  assert.equal(p.calls.length, 0);
  input(secrets()[1], 'x'.repeat(128));
  p.reply.current = () => Response.json({ error: 'INVALID_NAME', message: '请另选名字' }, { status: 400 });
  click('[data-testid="v2-auth-submit"]'); await flush();
  assert.ok(text().includes('请另选名字'));
  assert.equal(localStorage.length, 0);
  p.reply.current = () => Response.json({ user: account, slots: slots() });
  click('[data-testid="v2-auth-submit"]'); await flush();
  assert.deepEqual(p.calls.at(-1), { method: 'POST', url: '/api/auth/register', id: '试用_果园-7', length: 128 });
  assert.equal(p.history('success').length, 1);
  assert.equal(localStorage.getItem(savedName), account.username);
  assert.equal(secrets().length, 1);
});

test('a blocked browser store does not prevent local authentication, and login errors never advance the screen', async t => {
  for (const name of ['getItem','setItem','removeItem']) t.mock.method(Storage.prototype, name, () => { throw Error('storage denied'); });
  const p = await start(t);
  assert.equal(field().value, '');
  input(field(), 'local-test');
  input(secrets()[0], 'x'.repeat(6));
  p.reply.current = () => Response.json({ error: 'INVALID_CREDENTIALS', message: '请重新输入' }, { status: 401 });
  click('[data-testid="v2-auth-submit"]'); await flush();
  assert.ok(text().includes('账号或密码不正确'));
  assert.equal(p.history('success').length, 0);
  p.reply.current = () => Response.json({ user: account, slots: slots() });
  click('[data-testid="v2-auth-submit"]'); await flush();
  assert.equal(p.history('success').length, 1);
});

test('the last occupied slot, selection and creation identify the right trainer or empty slot', async t => {
  const a = roster(0, '云朵'), b = roster(2, '海浪', { mapId: 'unlisted' });
  const store = { lastSlotIndex: 2, slots: slots() };
  const p = await start(t, { authLoading: true, authUser: account, serverSlots: [a, null, b], cachedStore: store });
  assert.ok(text().includes('正在读取云端角色'));
  assert.equal(all('.csel-gh-slot').length, 0);
  p.update({ authLoading: false });
  await flush();
  await flush();
  assert.equal(selected(), '海浪');
  assert.ok(text().includes('源深镇'));
  click(role(0));
  assert.equal(selected(), '云朵');
  click('[data-testid="v2-char-enter-cta"]'); await flush();
  assert.deepEqual(p.history('select'), [[0]]);
  click(role(1));
  assert.deepEqual(p.history('create'), [[1, account.quwanId]]);
  click(role(2));
  click('[data-testid="v2-char-enter-cta"]'); await flush();
  assert.deepEqual(p.history('select'), [[0], [2]]);
  click('[data-testid="v2-char-switch-account"]'); await flush();
  key('Escape');
  assert.deepEqual([p.history('out').length, p.history('back').length], [1, 1]);
});

test('slot deletion confirms, handles rejection, and reflects updated serverSlots', async t => {
  const a = roster(1, '小舟'), b = roster(2, '小船');
  const p = await start(t, { authUser: account, serverSlots: [null, a, b] });
  assert.equal(selected(), a.playerName);
  click('[data-testid="v2-char-delete-1"]');
  assert.ok(one('[role=alertdialog]').textContent.includes('小舟'));
  click('[data-testid="v2-char-delete-cancel"]');
  assert.equal(all('[role=alertdialog]').length, 0);
  p.update({ onDeleteSlot: async () => { throw new ApiError({ code: 'SLOT_RETIRED', status: 412, message: '重新选角' }); } });
  click('[data-testid="v2-char-delete-1"]');
  click('[data-testid="v2-char-delete-confirm"]'); await flush();
  assert.ok(text().includes('重新选角'));
  assert.ok(one('[data-testid="v2-char-refresh"]'));
  click('[data-testid="v2-char-delete-cancel"]');
  p.update({ onDeleteSlot: async (slot) => { p.props.onDeleteSlot(slot); p.update({ serverSlots: [null, a, null] }); } });
  click(role(2));
  click('[data-testid="v2-char-delete-2"]');
  click('[data-testid="v2-char-delete-confirm"]'); await flush();
  assert.deepEqual(p.history('delete'), [[b]]);
  assert.equal(all('[role=alertdialog]').length, 0);
});

test('in-flight selection blocks a second click and recovers from a rejected save', async t => {
  const a = roster(0, '暗香'), b = roster(1, '落雨');
  const held = Promise.withResolvers();
  const p = await start(t, { authUser: account, serverSlots: [a, b, null] });
  p.update({ onSelectSlot: () => held.promise });
  click('[data-testid="v2-char-enter-cta"]');
  assert.ok(one('[data-testid="v2-char-loading"]'));
  await act(async () => { held.reject(new Error('offline')); });
  assert.ok(text().includes('读取角色失败，请重试'));
  choose('返回选角');
  p.update({ onSelectSlot: p.props.onSelectSlot });
  click(role(1));
  click('[data-testid="v2-char-enter-cta"]'); await flush();
  assert.deepEqual(p.history('select'), [[1]]);
});

test('copying quwanId handles clipboard success, timer reset and fallback failure cleanly', async t => {
  const saved = createFreshSave(2, '小川', 'F', '测试区', 'huoxintu');
  const row = roster(2, saved.playerName, { partyPreview: [{ ...saved.party[0], nickname: '云端记录' }] });
  const p = await start(t, { authUser: account, serverSlots: [null, null, row], cachedStore: { lastSlotIndex: 2, slots: [null, null, saved] } });
  const copied = [];
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async s => copied.push(s) } });
  t.after(() => { delete navigator.clipboard; delete document.execCommand; });
  choose('复制趣丸号'); await flush();
  assert.deepEqual(copied, [account.quwanId]);
  assert.ok(text().includes('趣丸号已复制'));
  p.tick(1600);
  assert.ok(!text().includes('趣丸号已复制'));
  delete navigator.clipboard;
  document.execCommand = () => false;
  choose('复制趣丸号'); await flush();
  assert.equal(all('textarea').length, 0);
  unmount();
});
