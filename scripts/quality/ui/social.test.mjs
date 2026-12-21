import test from 'node:test';
import assert from 'node:assert/strict';
import { act, all, click, clock, input, key, mount, one, unmount } from '../dom.mjs';
import { button, findButton } from '../menus/kit.mjs';
import { blessFriendHomeApi, fetchSaveSlot } from '../../../src/engine/api.ts';
import { createFreshSave } from '../../../src/engine/save.ts';
import {
  FriendsAndVisitModal as List, GlobalLeaderboardModal as Ranks, OnlineTrainerCardModal as Card,
} from '../../../src/components/SocialModals.tsx';
import { callbacks, club, text } from './social-bridge.mjs';

const choose = action => click(button(action));
const tab = index => click(all('.v2-kit-tabs button')[index]);
const settle = () => act(async () => { await new Promise(done => setImmediate(done)); });
const last = (ui, what) => ui.calls(what).at(-1);

test('a guest can view a local profile but cannot look up another trainer or use online-only operations', async t => {
  const ui = callbacks(t);
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('Unexpected request'); });
  const save = createFreshSave(0, '小梨', 'F', '本机', 'huoxintu');
  const props = { ...ui.props, isAuthenticated: false };
  const update = mount(Card, { ...props, localSaveFallback: save, targetQuwanId: save.quwanId });
  assert.ok(text().includes('小梨'));
  choose('人物换装');
  assert.equal(ui.calls('costume').length, 1);
  assert.ok(!findButton('加为好友'));
  update({ targetQuwanId: '70000044', fallbackNickname: '春风' });
  assert.ok(text().includes('想认识 春风 吗？'));
  update({ fallbackNickname: undefined });
  assert.ok(text().includes('登录后解锁训练师名片'));
  mount(List, props); await settle();
  assert.ok(text().includes('登录'));
  assert.equal(all('input').length, 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test('copy shows a short acknowledgement, falls back to a selected ID and then a readable number', async t => {
  const ui = callbacks(t);
  const tick = clock(t);
  const save = createFreshSave(0, '小杏', 'M', '本机', 'huoxintu');
  const copied = [];
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async s => copied.push(s) } });
  t.after(() => { delete navigator.clipboard; delete document.execCommand; });
  mount(Card, { ...ui.props, isAuthenticated: false, localSaveFallback: save, targetQuwanId: save.quwanId });
  choose(/^趣丸号/); await settle();
  assert.deepEqual(copied, [save.quwanId]);
  assert.ok(button('已复制'));
  tick(1000);
  navigator.clipboard.writeText = async () => { throw Error('blocked'); };
  document.execCommand = what => {
    const el = one('textarea');
    assert.equal(what, 'copy');
    copied.push(el.value.slice(el.selectionStart, el.selectionEnd));
    return true;
  };
  choose('已复制'); await settle();
  assert.deepEqual(copied, [save.quwanId, save.quwanId]);
  assert.equal(all('textarea').length, 0);
  tick(1799); assert.ok(findButton('已复制'));
  tick(1); assert.equal(findButton('已复制'), undefined);
  delete navigator.clipboard;
  document.execCommand = () => false;
  choose(/^趣丸号/); await settle();
  assert.deepEqual(last(ui, 'toast'), ['趣丸号：' + save.quwanId]);
  assert.equal(all('textarea').length, 0);
});

test('the two sides of a friend invitation see pending, accepted and local unfriend states', async t => {
  const ui = await club(t);
  const [me, peer] = ui.ids;
  await ui.draw(Card, { targetQuwanId: peer });
  assert.ok(text().includes('星河'));
  assert.equal(button('发起约战').disabled, true);
  choose('参观小屋');
  assert.deepEqual(last(ui, 'visit'), [peer]);
  choose('加为好友'); await ui.flush();
  assert.ok(text().includes('已发申请'));
  assert.equal(ui.calls('friends').length, 1);
  const path = '/api/friends/request';
  assert.deepEqual(ui.requests.filter(row => row[0] === path), [[path, 'POST']]);
  ui.as(1);
  await ui.draw(Card, { targetQuwanId: me });
  choose('同意好友'); await ui.flush();
  assert.ok(text().includes('已是好友'));
  assert.equal(ui.calls('friends').length, 2);
  ui.as(0);
  await ui.draw(List);
  assert.ok(text().includes('星河'));
  choose('名片');
  assert.deepEqual(last(ui, 'profile'), [peer]);
  assert.ok(button('约战').disabled);
  choose('移除'); choose('取消');
  assert.equal(ui.requests.filter(r => r[1] === 'DELETE').length, 0);
  choose('移除'); choose('确认移除'); await ui.flush();
  assert.equal(ui.requests.filter(r => r[1] === 'DELETE').length, 1);
  assert.ok(last(ui, 'toast')[0].includes('星河'));
});

test('the numeric friend form blocks invalid and composing input, and declining clears both pending counters', async t => {
  const ui = await club(t);
  const [, peer] = ui.ids;
  await ui.draw(List);
  const field = one('input[aria-label="输入 8 位趣丸号添加好友"]');
  input(field, '1a234');
  assert.equal(field.value, '1234');
  choose('发送申请');
  assert.ok(text().includes('请输入 8 位数字趣丸号'));
  input(field, 'a' + peer + '9a');
  assert.equal(field.value, peer);
  key('Enter', { isComposing: true }, field);
  assert.equal(ui.requests.length, 1);
  key('Enter', {}, field);
  await ui.flush();
  assert.equal(field.value, '');
  tab(1);
  assert.ok(text().includes('等待回应'));
  ui.as(1);
  await ui.draw(List, { initialTab: 'requests' });
  assert.deepEqual(last(ui, 'pending'), [1]);
  choose('婉拒'); await ui.flush();
  assert.deepEqual(last(ui, 'pending'), [0]);
  ui.as(0);
  await ui.draw(List, { initialTab: 'requests' });
  assert.ok(!text().includes('等待回应'));
});

for (const [name, action] of [['浇水', 'water_farm'], ['点赞', 'like_home']]) {
  test('a live visit grants pearls only once through the ' + action + ' button and remembers the visit on reopening', async t => {
    const ui = await club(t);
    const [me, peer] = ui.ids;
    const before = await fetchSaveSlot(0);
    const bless = (id, a) => blessFriendHomeApi(id, a, 0);
    const props = { initialVisitQuwanId: peer, onBlessHome: bless };
    await ui.draw(List, props);
    assert.ok(text().includes('星河'));
    choose('训练师名片');
    assert.deepEqual(last(ui, 'profile'), [peer]);
    choose(new RegExp(name)); await ui.flush();
    assert.ok(text().includes('今日已送出祝福'));
    assert.ok(last(ui, 'toast')[0].includes('+300 珍珠'));
    assert.equal(ui.requests.filter(([path]) => path.endsWith('/bless')).length, 1);
    const after = await fetchSaveSlot(0);
    assert.equal(after.save.pearls, before.save.pearls + 300);
    await ui.draw(List, props);
    assert.ok(text().includes('今日已送出祝福'));
    assert.equal(findButton(/帮菜地浇水|点赞小屋/), undefined);
    assert.equal(ui.requests.some(([path]) => path === '/api/visit/' + me + '/bless'), false);
    choose('返回好友列表'); tab(2); await ui.flush();
    assert.ok(text().includes('今日已送出祝福'));
  });
}

test('leaderboard tabs request the right scoreboard and guest views never open another profile', async t => {
  const ui = await club(t, 4);
  const update = await ui.draw(Ranks);
  for (const [index, kind] of ['power', 'pokedex', 'tower', 'honor'].entries()) {
    if (index !== 0) { tab(index); await ui.flush(); }
    assert.equal(ui.requests.at(-1)[0], '/api/leaderboards?kind=' + kind + '&limit=30');
    assert.equal(all('.v2-kit-tabs button')[index].getAttribute('aria-pressed'), 'true');
    assert.equal(all('button.isle-person').length, 4);
    assert.ok(text().includes('我的排名'));
    click('button.isle-person');
    assert.ok(ui.ids.includes(last(ui, 'profile')[0]));
  }
  const n = ui.calls('profile').length;
  update({ isAuthenticated: false });
  click('button.isle-person');
  assert.equal(ui.calls('profile').length, n);
  assert.ok(text().includes('登录后就能查看自己的排名'));
  assert.ok(last(ui, 'toast')[0].includes('登录后'));
  unmount();
});
