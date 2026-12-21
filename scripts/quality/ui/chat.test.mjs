import assert from 'node:assert/strict';
import test from 'node:test';
import { act, all, click, input, key, label, mount, one } from '../dom.mjs';
import { LiveChatDrawer } from '../../../src/components/SocialModals.tsx';
import { audio } from '../../../src/engine/audio.ts';

const local = { id: 'a', channel: 'map', mapId: 'route11', senderNickname: '小荷', senderQuwanId: '70000010',
  sentAt: new Date(2026, 1, 9, 3, 5).valueOf(), text: '集合啦' };
const other = { ...local, id: 'b', senderNickname: '小山', senderQuwanId: '70000020', sentAt: NaN, text: '等一等' };
const global = { ...other, id: 'c', channel: 'world', text: '一起出发' };
const body = () => one('[role=log]');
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
  const { actions, update } = drawer(t, { open: false });
  assert.equal(all('aside').length, 0);
  update({ open: true });
  assert.equal(one('aside').ariaLabel, '聊天记录抽屉');
  assert.deepEqual(all('.v2-kit-tabs button').map(t => t.getAttribute('aria-pressed')), ['true', 'false']);
  assert.deepEqual(all('.isle-message small').map(t => t.textContent), ['03:05', '--:--']);
  assert.equal(one('.isle-message[data-self="true"] b').textContent, '小荷 (我)');
  assert.equal(body().querySelectorAll('button').length, 1);
  click(label('小山', body()));
  assert.deepEqual(actions.pop(), ['player', other.senderQuwanId]);
  click(label('世界频道'));
  assert.deepEqual(actions.pop(), ['channel', 'world']);
  Object.defineProperty(body(), 'scrollHeight', { value: 280 });
  update({ channel: 'world' });
  assert.equal(body().scrollTop, 280);
  assert.ok(body().textContent.includes(global.text));
  assert.equal(body().textContent.includes(local.text), false);
  click(all('.v2-kit-tabs button')[0]);
  assert.deepEqual(actions.pop(), ['channel', 'map']);
  update({ channel: 'map', mapMessages: [], worldMessages: [] });
  assert.ok(body().textContent.includes('还没有人说话'));
  update({ isPrivateMap: true, cozyPlacement: true });
  assert.equal(all('.v2-kit-tabs button').length, 1);
  assert.equal(one('.v2-kit-tabs button').textContent, '世界频道 · 小屋在线');
  assert.equal(one('aside').dataset.cozy, 'true');
  click(label('收起聊天记录'));
  assert.deepEqual(actions, [['close']]);
});

test('IME composition cannot send a partial message or close the drawer, whitespace is ignored, and two channels share a composer', t => {
  const { actions, update } = drawer(t);
  const draft = one('input[aria-label="世界聊天输入框"]');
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
  assert.equal(all('input, [role=log] button, [role=log] em').length, 0);
  assert.ok(body().textContent.includes('<em>岛上见</em>'));
  const parent = document.body;
  let outside = 0;
  const listener = () => { outside++; };
  parent.addEventListener('click', listener);
  t.after(() => parent.removeEventListener('click', listener));
  act(() => { one('aside').click(); });
  assert.equal(outside, 0);
  update({ open: false });
  assert.equal(all('aside').length, 0);
});
