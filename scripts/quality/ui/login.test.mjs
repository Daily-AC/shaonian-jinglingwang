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
const field = () => one('form input[type=text]');
const secrets = () => all('form input[type=password]');
const selected = () => one('.csel-gh-pass-name').textContent;
const role = i => all('.csel-gh-slot')[i];
function twice(i) {
  act(() => { role(i).dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, detail: 2 })); });
}
function start(t, overrides = {}) {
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
  return { update, history, tick, reply, calls, props };
}

test('login trims the name, rejects missing or short inputs, never stores the secret and clears a remembered identifier on request', async t => {
  localStorage.setItem(savedName, 'old-name');
  const p = start(t);
  assert.equal(field().value, 'old-name');
  assert.equal(field().maxLength, 24);
  assert.equal(secrets()[0].maxLength, 128);
  input(field(), '  ');
  choose('登录游戏');
  assert.ok(text().includes('请输入账号名或 8 位趣丸号'));
  input(field(), '  70001001  ');
  input(secrets()[0], 'a'.repeat(5));
  choose('登录游戏');
  assert.ok(text().includes('登录密码不能少于 6 位字符'));
  assert.equal(p.calls.length, 0);
  input(secrets()[0], 'b'.repeat(6));
  const held = Promise.withResolvers();
  p.reply.current = () => held.promise;
  choose('登录游戏');
  assert.equal(button('登录游戏').disabled, true);
  const submit = new Event('submit', { cancelable: true, bubbles: true });
  act(() => { one('form').dispatchEvent(submit); });
  assert.equal(submit.defaultPrevented, true);
  assert.deepEqual(p.calls, [{ url: '/api/auth/login', method: 'POST', id: account.quwanId, length: 6 }]);
  await act(async () => { held.resolve(Response.json({ user: account, slots: slots() })); });
  await flush();
  assert.deepEqual(p.history('success'), [[account, slots()]]);
  assert.equal(secrets()[0].value, '');
  assert.deepEqual(Object.entries(localStorage), [[savedName, account.username]]);
  click('[role=checkbox]');
  assert.equal(one('[role=checkbox]').ariaChecked, 'false');
  input(secrets()[0], 'c'.repeat(8));
  p.reply.current = () => Response.json({ user: account, slots: slots() });
  choose('登录游戏'); await flush();
  assert.equal(localStorage.getItem(savedName), null);
  assert.equal(p.history('success').length, 2);
});

test('registration validates the name, length and confirmation, survives a server refusal and shows the assigned numeric ID', async t => {
  const p = start(t);
  choose('注册账号');
  assert.equal(secrets().length, 2);
  for (const invalid of ['字短', 'a+b', 'x'.repeat(25)]) {
    input(field(), invalid);
    choose('确认注册');
    assert.ok(text().includes('3~24 个字'));
  }
  input(field(), '  试用_果园-7  ');
  for (const n of [5, 129]) {
    input(secrets()[0], 'x'.repeat(n));
    choose('确认注册');
    assert.ok(text().includes('密码至少需要 6 位'));
  }
  input(secrets()[0], 'x'.repeat(128));
  input(secrets()[1], 'y'.repeat(128));
  choose('确认注册'); assert.ok(text().includes('两次输入的密码不一致'));
  assert.equal(p.calls.length, 0);
  input(secrets()[1], 'x'.repeat(128));
  p.reply.current = () => Response.json({ error: 'INVALID_NAME', message: '请另选名字' }, { status: 400 });
  choose('确认注册'); await flush();
  assert.ok(text().includes('请另选名字'));
  assert.equal(localStorage.length, 0);
  p.reply.current = () => Response.json({ user: account, slots: slots() });
  choose('确认注册'); await flush();
  assert.deepEqual(p.calls.at(-1), { method: 'POST', url: '/api/auth/register', id: '试用_果园-7', length: 128 });
  assert.equal(p.history('success').length, 1);
  assert.equal(localStorage.getItem(savedName), account.username);
  assert.ok(secrets().every(f => f.value === ''));
  assert.ok(text().includes(account.quwanId));
  p.tick(3199);assert.ok(text().includes(account.quwanId));
  p.tick(1);assert.ok(!text().includes(account.quwanId));
  choose('返回登录');assert.equal(secrets().length, 1);
});

test('a blocked browser store does not prevent local authentication, and login errors never advance the screen', async t => {
  for (const name of ['getItem','setItem','removeItem']) t.mock.method(Storage.prototype, name, () => { throw Error('storage denied'); });
  const p = start(t);
  assert.equal(field().value, '');
  input(field(), 'local-test');
  input(secrets()[0], 'x'.repeat(6));
  p.reply.current = () => Response.json({ error: 'INVALID_CREDENTIALS', message: '请重新输入' }, { status: 401 });
  choose('登录游戏'); await flush();
  assert.ok(text().includes('请重新输入'));
  assert.equal(p.history('success').length, 0);
  p.reply.current = () => Response.json({ user: account, slots: slots() });
  choose('登录游戏'); await flush();
  assert.equal(p.history('success').length, 1);
  p.update({ initialMode: 'register' });
  assert.equal(secrets().length, 2);
  choose('返回登录');
  assert.equal(secrets().length, 1);
});

test('the last occupied slot, keyboard selection and double click identify the right trainer or empty slot', async t => {
  const a = roster(0, '云朵'), b = roster(2, '海浪', { mapId: 'unlisted' });
  const store = { lastSlotIndex: 2, slots: slots() };
  const p = start(t, { authLoading: true, authUser: account, serverSlots: [a, null, b], cachedStore: store });
  assert.ok(text().includes('正在连接趣丸岛'));
  assert.equal(all('.csel-gh-slot').length, 0);
  p.update({ authLoading: false });
  assert.equal(selected(), '海浪');
  assert.equal(one('.csel-gh-loc-badge').title, 'unlisted');
  assert.equal(key('Tab', {}, role(0)), false);
  assert.equal(selected(), '海浪');
  assert.equal(key(' ', {}, role(0)), true);
  assert.equal(selected(), '云朵');
  assert.equal(key('Enter', {}, role(2)), true);
  assert.equal(selected(), '海浪');
  twice(0); await flush();
  assert.deepEqual(p.history('select'), [[0]]);
  assert.equal(selected(), '云朵');
  click(role(1));
  assert.equal(selected(), '新训练师启程邀请');
  choose('创建新角色');
  twice(1);
  assert.deepEqual(p.history('create'), [[1, account.quwanId], [1, account.quwanId]]);
  click(role(2));
  choose('进入冒险'); await flush();
  assert.deepEqual(p.history('select'), [[0], [2]]);
  choose('退出登录'); await flush();
  choose('返回封面');
  assert.deepEqual([p.history('out').length, p.history('back').length], [1, 1]);
});

test('a pending deletion never follows a reused slot or a new user, and a failed deletion leaves the trainer selected', async t => {
  const a = roster(1, '小舟'), b = roster(2, '小船');
  const p = start(t, { authUser: account, serverSlots: [null, a, b] });
  assert.equal(selected(), a.playerName);
  choose('删除角色 小舟');
  assert.ok(one('[role=alertdialog]').textContent.includes('槽位 2'));
  choose('取消');assert.equal(all('[role=alertdialog]').length, 0);
  choose('删除角色 小舟');
  const replacement = { ...a, version: 9, playerName: '晚风' };
  p.update({ serverSlots: [null, replacement, b] });
  assert.equal(all('[role=alertdialog]').length, 0);
  assert.equal(selected(), replacement.playerName);
  assert.deepEqual(p.history('delete'), []);
  choose('删除角色 晚风');click(role(2));
  assert.equal(all('[role=alertdialog]').length, 0);
  p.update({ onDeleteSlot: async () => { throw new ApiError({ code: 'SLOT_RETIRED', status: 412, message: '重新选角' }); } });
  choose('删除角色 小船'); choose('确认删除'); await flush();
  assert.equal(selected(), b.playerName);
  assert.ok(text().includes('重新选角'));
  assert.equal(all('[role=alertdialog]').length, 0);
  p.update({ onDeleteSlot: p.props.onDeleteSlot });
  choose('删除角色 小船'); choose('确认删除'); await flush();
  assert.deepEqual(p.history('delete'), [[b]]);
  p.update({ serverSlots: [null, replacement, null] });
  assert.equal(selected(), '晚风');
  p.update({ serverSlots: slots() });
  assert.equal(selected(), '新训练师启程邀请');
});

test('in-flight selection blocks a second click or keystroke and recovers from a rejected save', async t => {
  const a = roster(0, '暗香'), b = roster(1, '落雨');
  const held = Promise.withResolvers();
  const p = start(t, { authUser: account, serverSlots: [a,b,null] });
  p.update({ onSelectSlot: () => held.promise });
  choose('进入冒险');
  assert.equal(button('进入冒险').disabled, true);
  click(role(1)); key('Enter', {}, role(1)); twice(2);
  assert.equal(selected(), a.playerName);
  assert.equal(p.history('create').length, 0);
  await act(async () => { held.reject(new Error('offline')); });
  assert.ok(text().includes('读取角色失败，请重试'));
  p.update({ onSelectSlot: p.props.onSelectSlot });
  twice(1); await flush();
  assert.deepEqual(p.history('select'), [[1]]);
});

test('slot images prefer the local follower when present and the roster remains usable if copying fails', async t => {
  const saved = createFreshSave(2, '小川', 'F', '测试区', 'huoxintu');
  Object.assign(saved.party[0], { isShiny: true, nickname: '小灯', level: 14 });
  const row = roster(2, saved.playerName, { partyPreview: [{ ...saved.party[0], nickname: '云端记录' }] });
  const p = start(t, { authUser: account, serverSlots: [null,null,row], cachedStore: { lastSlotIndex: 1, slots: [null,null,saved] } });
  assert.ok(text().includes('小灯'));
  const img = one('.csel-gh-terrace-col img[alt="小灯"]');
  act(() => { img.dispatchEvent(new Event('error')); });
  assert.ok(one('.csel-gh-terrace-col img[alt="小灯"]'));
  const copied = [];
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async s => copied.push(s) } });
  t.after(() => { delete navigator.clipboard; delete document.execCommand; });
  choose('复制趣丸号'); await flush();
  assert.deepEqual(copied, [account.quwanId]);
  assert.ok(button('复制趣丸号').textContent.includes('已复制'));
  p.tick(900);
  choose('复制趣丸号'); await flush();
  p.tick(1799);assert.ok(button('复制趣丸号').textContent.includes('已复制'));
  p.tick(1);assert.ok(!button('复制趣丸号').textContent.includes('已复制'));
  delete navigator.clipboard;
  document.execCommand = () => false;
  choose('复制趣丸号'); await flush();
  assert.deepEqual(p.history('sound').at(-1), ['errorBuzz']);
  assert.equal(all('textarea').length, 0);
  p.update({ cachedStore: { lastSlotIndex: 2, slots: slots() } });
  assert.ok(text().includes('云端记录'));
  unmount();
});
