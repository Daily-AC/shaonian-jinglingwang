import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, click, key, mount, one, unmount } from '../dom.mjs';
import { button, choose, findButton, game, text } from '../menus/kit.mjs';
import { DialogueOverlay } from '../../../src/components/DialogueOverlay.tsx';

const line = () => one('[data-testid="v2-dlg-text"]');
const speaker = () => one('[data-testid="v2-dlg-speaker"]');
const theater = () => one('[data-testid="v2-dlg-theater"]');
const box = () => one('[data-testid="v2-dlg-box"]');

function dialogue(t, lines, props = {}) {
  const b = game(t);
  const done = t.mock.fn();
  const chose = t.mock.fn();
  const update = mount(DialogueOverlay, { lines, onComplete: done, onChoice: chose, ...props });
  return { b, update, done, chose };
}

test('a line reveals one character every 16 ms and carries emphasis across partial frames', async t => {
  const { b, done } = dialogue(t, [{ text: '看**星光**与**火**。' }, { text: '尾声' }]);
  assert.equal(one('[role=dialog]').ariaModal, 'true');
  assert.equal(one('[role=dialog]').ariaLabel, '旁白 对话');
  assert.equal(speaker().textContent, '旁白');
  assert.equal(line().textContent, '');
  b.advance(15);
  assert.equal(line().textContent, '');
  b.advance(1);
  assert.equal(line().textContent, '看');
  b.advance(16);
  assert.equal(line().textContent, '看星');
  assert.equal(one('strong').textContent, '星');
  await click(box());
  assert.equal(line().textContent, '看星光与火。');
  assert.deepEqual(all('strong').map(s => s.textContent), ['星光', '火']);
  await click(theater());
  assert.equal(line().textContent, '');
  b.advance(16);
  b.advance(16);
  assert.equal(line().textContent, '尾声');
  assert.equal(done.mock.callCount(), 0);
  assert.equal(key('Enter'), true);
  assert.equal(done.mock.callCount(), 1);
  assert.deepEqual(b.effects, ['dialogue', 'dialogue']);
});

test('skip stops before the next mandatory choice, and a reply is inserted ahead of later dialogue', async t => {
  const first = { label: '去冒险', sublabel: '先跟小武走', replyLines: [{ text: '准备好啦！' }] };
  const later = { label: '等等', replyLines: [] };
  const { chose, done, b } = dialogue(t, [
    { text: '序章' }, { text: '路口' }, { text: '**出发**吗？', choices: [first, later] }, { text: '最后一段' },
  ]);
  assert.equal(key('1'), false);
  await choose('跳过剧情');
  assert.equal(line().textContent, '出发吗？');
  assert.ok(!findButton('跳过剧情'));
  const primary = button(/^去冒险/);
  assert.ok(primary.classList.contains('v2-dlg-choice-btn--primary'));
  assert.match(primary.textContent, /先跟小武走/);
  assert.ok(!button('等等').classList.contains('v2-dlg-choice-btn--primary'));
  await click(box());
  assert.equal(key('Enter'), true);
  assert.equal(key('3'), false);
  assert.equal(key('0'), false);
  assert.equal(key('5'), false);
  assert.equal(chose.mock.callCount(), 0);
  assert.equal(done.mock.callCount(), 0);
  assert.equal(key('1', {}, document), true);
  assert.deepEqual(chose.mock.calls[0].arguments, [first, 0]);
  assert.equal(line().textContent, '');
  assert.equal(key(' '), true);
  assert.equal(line().textContent, '准备好啦！');
  await choose('跳过剧情');
  assert.equal(done.mock.callCount(), 1);
  assert.equal(chose.mock.callCount(), 1);
  assert.deepEqual(b.effects, ['click', 'click', 'click']);
});

for (const length of [1, 3, 4]) {
  test('choice count ' + length + ' renders all choices and moves on without an inserted reply', async t => {
    const choices = Array.from({ length }, (_, i) => ({ label: '选项' + (i + 1), replyLines: [] }));
    const { chose, done, update } = dialogue(t, [{ text: '**选**', choices }, { text: '继续' }]);
    assert.equal(all('[data-testid="v2-dlg-choices"] button').length, 0);
    key(' ');
    assert.equal(all('[data-testid="v2-dlg-choices"] button').length, length);
    if (length === 4) assert.equal(key('4'), true);
    else await choose('选项' + length);
    assert.deepEqual(chose.mock.calls[0].arguments, [choices.at(-1), length - 1]);
    assert.equal(done.mock.callCount(), 0);
    key(' ');
    assert.equal(line().textContent, '继续');
    update({ lines: [{ text: '再来一次', choices: [{ label: '结束' }] }], onChoice: undefined });
    key(' ');
    await choose('结束');
    assert.equal(done.mock.callCount(), 1);
    assert.equal(chose.mock.callCount(), 1);
  });
}

test('speaker overrides and costume switches update speaker plate and portraits cleanly', t => {
  const { update } = dialogue(t, [{ text: '小武的提示', npcKey: 'xiaowu', speaker: '小武', speakerTitle: '向导' }]);
  const portrait = () => one('[data-testid="v2-dlg-portrait"]');
  assert.match(portrait().src, /npc_xiaowu_v2\.png$/);
  assert.match(speaker().textContent, /小武.*向导/);
  update({ speakerOverride: '训练员' });
  assert.match(speaker().textContent, /训练员/);
  update({ speakerOverride: { npcKey: 'player', speakerTitle: '新生' }, playerName: '小光', heroCostumeId: 'cool_guy' });
  assert.match(speaker().textContent, /小光.*新生/);
  const boy = portrait().src;
  assert.ok(boy.endsWith('/assets/npcs/costumes/boy_cool.png'));
  update({ speakerOverride: { npcKey: 'hero' }, playerGender: 'F' });
  assert.notEqual(portrait().src, boy);
  assert.ok(portrait().src.endsWith('/assets/npcs/costumes/girl_cool.png'));
  update({ playerGender: 'M', heroCostumeId: 'starter_cap' });
  assert.match(portrait().src, /trainer_boy_v2\.png$/);
  update({ heroCostumeId: null, playerName: undefined });
  assert.match(speaker().textContent, /小武/);
  update({ speakerOverride: { npcKey: 'system', speaker: '广播' } });
  assert.match(speaker().textContent, /广播/);
  assert.equal(all('[data-testid="v2-dlg-portrait"]').length, 0);
});

test('replacing the queue cancels the old text timer and unmount releases keyboard input', async t => {
  const { b, update, done } = dialogue(t, [{ text: '开头' }]);
  b.advance(16);
  assert.equal(line().textContent, '开');
  update({ lines: [{ text: '`新`**' }] });
  assert.equal(line().textContent, '');
  b.advance(16);
  assert.equal(line().textContent, '新');
  update({ lines: [] });
  assert.equal(all('[role=dialog]').length, 0);
  assert.equal(done.mock.callCount(), 1);
  key('Enter');
  assert.equal(done.mock.callCount(), 1);
  unmount();
  assert.equal(key(' '), false);
  b.advance(1000);
  assert.equal(done.mock.callCount(), 1);
});

test('a fifth choice is still clickable but cannot be taken by a numeric key, including while typing', async t => {
  const choices = ['一', '二', '三', '四', '五'].map(label => ({ label }));
  const { chose, done } = dialogue(t, [{ text: '选一个', choices }]);
  assert.equal(key('1'), false);
  assert.equal(chose.mock.callCount(), 0);
  const downstream = t.mock.fn();
  document.addEventListener('keydown', downstream);
  t.after(() => document.removeEventListener('keydown', downstream));
  assert.equal(key(' ', {}, document), true);
  assert.equal(downstream.mock.callCount(), 0);
  assert.equal(key('5', {}, document), false);
  assert.equal(downstream.mock.callCount(), 1);
  assert.equal(chose.mock.callCount(), 0);
  await choose('五');
  assert.deepEqual(chose.mock.calls[0].arguments, [choices[4], 4]);
  assert.equal(done.mock.callCount(), 1);
});

test('skipping ignores an empty response list, and a choice resets the following line to the first character', async t => {
  const { b, done, chose } = dialogue(t, [
    { text: '开场' }, { text: '没有选择', choices: [] }, { text: '请选择', choices: [{ label: '继续' }] }, { text: '终章' },
  ]);
  await choose('跳过剧情');
  assert.equal(line().textContent, '请选择');
  const downstream = t.mock.fn();
  document.addEventListener('keydown', downstream);
  t.after(() => document.removeEventListener('keydown', downstream));
  key('1', {}, document);
  assert.equal(chose.mock.callCount(), 1);
  assert.equal(downstream.mock.callCount(), 0);
  assert.equal(line().textContent, '');
  b.advance(16);
  assert.equal(line().textContent, '终');
  assert.equal(done.mock.callCount(), 0);
});

test('replacing a visible speaker cancels the previous reveal timer and finishes cleanly', async t => {
  const { b, update } = dialogue(t, [{ npcKey: 'xiaowu', speaker: '小武', text: '原文' }]);
  const clear = t.mock.method(window, 'clearTimeout');
  const schedule = t.mock.method(window, 'setTimeout');
  update({ lines: [{ npcKey: 'xiaowu', speaker: '小武', text: '新**句**' }] });
  assert.equal(clear.mock.callCount(), 1);
  b.advance(16);
  assert.equal(all('strong').length, 0);
  const before = schedule.mock.callCount();
  b.advance(16);
  assert.equal(schedule.mock.callCount(), before);
  assert.ok(one('.v2-dlg-caret'));
  const audio = [...b.effects];
  update({ lines: [] });
  key('Enter');
  assert.deepEqual(b.effects, audio);
});
