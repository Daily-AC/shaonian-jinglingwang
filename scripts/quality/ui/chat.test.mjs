import assert from 'node:assert/strict';
import test from 'node:test';
import { act, all, click, input, key, label, mount, one } from '../dom.mjs';
import { LiveChatDrawer } from '../../../src/components/SocialModals.tsx';
import { audio } from '../../../src/engine/audio.ts';

const local = { id: 'a', channel: 'map', mapId: 'route11', senderNickname: '小荷', senderQuwanId: '70000010',
  sentAt: new Date(2026, 1, 9, 3, 5).valueOf(), text: '集合啦' };
const other = { ...local, id: 'b', senderNickname: '小山', senderQuwanId: '70000020', sentAt: NaN, text: '等一等' };
const global = { ...other, id: 'c', channel: 'world', text: '一起出发' };
const body = () => one('.soc-gh-chat-body');
function drawer(t, props = {}) {
  const actions = [], audioCalls = [];
  t.mock.method(audio, 'playSfx', s => audioCalls.push(s));
  const update = mount(LiveChatDrawer, { open: true, channel: 'map', mapName: '11号公路', isPrivateMap: false,
    mapMessages: [local, other], worldMessages: [global], selfQuwanId: local.senderQuwanId,
    onChangeChannel: value => actions.push(['channel', value]), onClose: () => actions.push(['close']),
    onClickSender: id => actions.push(['player', id]), onSendMessage: value => actions.push(['text', value]), ...props });
  return { actions, audioCalls, update };
}

test('map and world history stay separate, and another trainer can be opened without opening oneself', t => {
  const { actions, update, audioCalls } = drawer(t, { open: false });
  assert.equal(all('aside').length, 0);
  update({ open: true });
  assert.equal(one('aside').ariaLabel, '聊天记录抽屉');
  assert.deepEqual(all('[role=tab]').map(t => t.ariaSelected), ['true', 'false']);
  assert.deepEqual(all('.soc-gh-chat-time').map(t => t.textContent), ['03:05', '--:--']);
  assert.equal(one('.soc-gh-chat-sender--self').textContent, '小荷 (我)');
  assert.equal(body().querySelectorAll('button').length, 1);
  click(label('小山', body()));
  assert.deepEqual(actions.pop(), ['player', other.senderQuwanId]);
  click(label('世界频道'));
  assert.deepEqual(actions.pop(), ['channel', 'world']);
  Object.defineProperty(body(), 'scrollHeight', { value: 280 });
  update({ channel: 'world' });
  assert.equal(body().scrollTop, 280);
  assert.equal(one('.soc-gh-chat-chtag').textContent, '世界');
  assert.ok(body().textContent.includes(global.text));
  assert.equal(body().textContent.includes(local.text), false);
  click(all('[role=tab]')[0]);
  assert.deepEqual(actions.pop(), ['channel', 'map']);
  update({ channel: 'map', mapMessages: [], worldMessages: [] });
  assert.ok(one('.soc-gh-chat-empty').textContent.includes('还没有人说话'));
  update({ isPrivateMap: true, cozyPlacement: true });
  assert.ok(one('.soc-gh-chat-empty').textContent.includes('专属小屋'));
  assert.equal(all('[role=tab]').length, 1);
  assert.equal(one('[role=tab]').textContent, '世界频道 · 小屋在线');
  assert.ok(one('aside').classList.contains('soc-gh-chat-drawer--cozy'));
  click(label('收起聊天记录'));
  assert.deepEqual(actions, [['close']]);
  assert.deepEqual(audioCalls, ['click', 'cardSnap', 'cardSnap', 'click']);
});

test('IME composition cannot send a partial message or close the drawer, whitespace is ignored, and two channels share a composer', t => {
  const { actions, update } = drawer(t);
  const draft = one('.soc-gh-chat-input');
  assert.equal(draft.maxLength, 80);
  assert.ok(draft.placeholder.includes('11号公路'));
  input(draft, '  ');
  click(label('发送'));
  assert.deepEqual(actions, []);
  input(draft, '  灯光测试  ');
  for (const k of ['Enter', 'Escape']) assert.equal(key(k, { isComposing: true }, draft), false);
  assert.equal(key('a', {}, draft), false);
  assert.equal(actions.length, 0);
  assert.equal(key('Enter', {}, draft), true);
  assert.equal(draft.value, '');
  assert.deepEqual(actions, [['text', '灯光测试']]);
  update({ channel: 'world' });
  assert.ok(draft.placeholder.includes('世界频道'));
  input(draft, '第二句');
  click(label('发送'));
  assert.equal(key('Escape', {}, draft), true);
  assert.deepEqual(actions.slice(1), [['text', '第二句'], ['close']]);
});

test('a read-only conversation has no compose or profile actions and never interprets chat as markup', t => {
  const { update } = drawer(t, { selfQuwanId: null, onClickSender: undefined, onSendMessage: undefined,
    mapMessages: [{ ...other, text: '<em>岛上见</em>' }] });
  assert.equal(all('input, .soc-gh-chat-body button, .soc-gh-chat-body em').length, 0);
  assert.ok(body().textContent.includes('<em>岛上见</em>'));
  const parent = document.body;
  let outside = 0;
  const listener = () => { outside++; };
  parent.addEventListener('click', listener);
  t.after(() => parent.removeEventListener('click', listener));
  act(() => { one('aside').click(); });
  assert.equal(outside, 0);
  update({ open: false });
  assert.equal(all('.soc-gh-chat-drawer').length, 0);
});
