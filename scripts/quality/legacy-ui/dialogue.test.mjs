import { expectRender } from '../rendered.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, click, key, mount, one, unmount } from '../dom.mjs';
import { button, choose, findButton, game, text } from '../menus/kit.mjs';
import { DialogueOverlay } from '../../../src/components/DialogueOverlay.tsx';

const line = () => one('.w24-dlg-text');
const name = () => one('.w24-dlg-nameplate');
const error = el => act(() => { el.dispatchEvent(new Event('error')); });

function dialogue(t, lines, props = {}) {
  const b = game(t);
  const done = t.mock.fn();
  const chose = t.mock.fn();
  const update = mount(DialogueOverlay, { lines, onComplete:done, onChoice:chose, ...props });
  return { b, update, done, chose };
}

test('a line reveals one character every 16 ms and carries emphasis across partial frames', async t => {
  const { b, done } = dialogue(t, [{ text:'看**星光**与**火**。' },{ text:'尾声' }]);
  assert.equal(one('[role=dialog]').ariaModal, 'false');
  assert.equal(one('[role=dialog]').ariaLabel, '旁白的对话');
  assert.ok(name().classList.contains('w24-dlg-nameplate--narrator'));
  assert.equal(line().textContent, '');
  assert.equal(all('img').length, 0);
  b.advance(15);
  assert.equal(line().textContent, '');
  b.advance(1);
  assert.equal(line().textContent, '看');
  b.advance(16);
  assert.equal(line().textContent, '看星');
  assert.equal(one('strong').textContent, '星');
  assert.equal(one('strong').style.fontWeight, '900');
  assert.equal(one('strong').style.color, 'rgb(255, 224, 102)');
  await click('.w24-dlg-box');
  assert.equal(line().textContent, '看星光与火。');
  assert.deepEqual(all('strong').map(s => s.textContent), ['星光','火']);
  assert.equal(one('.tabular').textContent, '1 / 2');
  assert.match(text(), /点击 \/ 空格继续/);
  await click('.w24-dlg-scrim');
  assert.equal(one('.tabular').textContent, '2 / 2');
  assert.equal(line().textContent, '');
  b.advance(16);
  b.advance(16);
  assert.equal(line().textContent, '尾声');
  assert.equal(done.mock.callCount(), 0);
  assert.equal(key('Enter'), true);
  assert.equal(done.mock.callCount(), 1);
  assert.deepEqual(b.effects, ['dialogue','dialogue']);
});

test('skip stops before the next mandatory choice, and a reply is inserted ahead of later dialogue', async t => {
  const first = { label:'去冒险', sublabel:'先跟小武走', replyLines:[{ text:'准备好啦！' }] };
  const later = { label:'等等', replyLines:[] };
  const { chose, done, b } = dialogue(t, [
    { text:'序章' }, { text:'路口' }, { text:'**出发**吗？', choices:[first,later] }, { text:'最后一段' },
  ]);
  assert.equal(key('1'), false);
  await choose('跳过 >>');
  assert.equal(line().textContent, '出发吗？');
  assert.equal(one('.tabular').textContent, '3 / 4');
  expectRender(one('[role=dialog]'), '7030fa038600fb7f7c4287c34ddef8a7d0954f9c95491b36f525e8f15c396892', 'bypass stops at a choice');
  assert.ok(!findButton('跳过 >>'));
  assert.equal(one('.w24-dlg-scrim').style.cursor, 'default');
  const primary = button(/^1\. 去冒险/);
  assert.equal(primary.className, 'flash-btn-primary');
  assert.equal(primary.parentNode.style.gridTemplateColumns, 'repeat(2, minmax(0, 1fr))');
  assert.match(primary.textContent, /先跟小武走/);
  assert.equal(button('2. 等等').className, 'flash-btn-secondary');
  await click(primary.parentNode);
  await click('.w24-dlg-box');
  assert.equal(key('Enter'), true);
  assert.equal(key('3'), false);
  assert.equal(key('0'), false);
  assert.equal(key('5'), false);
  assert.equal(chose.mock.callCount(), 0);
  assert.equal(done.mock.callCount(), 0);
  assert.equal(key('1',{},document), true);
  assert.deepEqual(chose.mock.calls[0].arguments, [first,0]);
  assert.equal(one('.tabular').textContent, '4 / 5');
  assert.equal(line().textContent, '');
  assert.equal(key(' '), true);
  assert.equal(line().textContent, '准备好啦！');
  await choose('跳过 >>');
  assert.equal(done.mock.callCount(), 1);
  assert.equal(chose.mock.callCount(), 1);
  assert.deepEqual(b.effects, ['click','click','click']);
});

for (const length of [1,3,4]) {
  test('choice count ' + length + ' retains numbering and moves on without an inserted reply', async t => {
    const choices = Array.from({length}, (_,i) => ({label:'选项' + (i + 1), replyLines:[]}));
    const { chose, done, update } = dialogue(t, [{ text:'**选**', choices }, { text:'继续' }]);
    assert.equal(all('button').length, 0);
    key(' ');
    assert.equal(button('1. 选项1').parentNode.style.gridTemplateColumns,
      length === 1 ? 'minmax(0, 260px)' : length === 3 ? 'repeat(3, minmax(0, 1fr))' : 'repeat(2, minmax(0, 1fr))');
    if (length === 4) assert.equal(key('4'),true);
    else await choose(length + '. 选项' + length);
    assert.deepEqual(chose.mock.calls[0].arguments, [choices.at(-1),length - 1]);
    assert.equal(one('.tabular').textContent, '2 / 2');
    assert.equal(done.mock.callCount(), 0);
    key(' ');
    assert.equal(line().textContent, '继续');
    update({ lines:[{text:'再来一次', choices:[{label:'结束'}]}], onChoice:undefined });
    key(' ');
    await choose('1. 结束');
    assert.equal(done.mock.callCount(), 1);
    assert.equal(chose.mock.callCount(), 1);
  });
}

test('speaker overrides, a missing portrait and a costume switch restore the appropriate layout', t => {
  const { update } = dialogue(t, [{ text:'小武的提示', npcKey:'xiaowu', speaker:'小武', speakerTitle:'向导' }]);
  const image = () => one('.w24-dlg-box img');
  assert.match(image().src, /assets\/npcs\/xiaowu\.png$/);
  assert.equal(image().alt, '小武');
  assert.equal(image().draggable, false);
  assert.match(text(), /小武向导/);
  assert.equal(name().parentNode.style.left, '174px');
  expectRender(one('[role=dialog]'), '20491105ada7088ce2a5173e55705d16751270477160905ba823d73790773c2c', 'speaking guide and typing cursor');
  error(image());
  assert.equal(all('.w24-dlg-box img').length, 0);
  assert.equal(name().parentNode.style.left, '22px');
  assert.equal(one('.w24-dlg-box').style.paddingLeft, '24px');
  assert.ok(one('svg[width="42"]'));
  expectRender(one('.w24-dlg-box'), 'ea87d99fba18b99d0ab4b86dd433a8820f68edecf83c154dc1bc9bedf28bcc49', 'missing portrait fallback');
  update({ speakerOverride:'训练员' });
  assert.equal(name().textContent, '训练员');
  update({ speakerOverride:{ npcKey:'player', speakerTitle:'新生' }, playerName:'小光', heroCostumeId:'cool_guy' });
  assert.equal(name().textContent, '小光');
  assert.match(text(), /小光新生/);
  assert.equal(image().style.transform, 'scaleX(-1)');
  const boy = image().src;
  assert.equal(one('.w24-dlg-box').style.paddingLeft, '184px');
  update({ speakerOverride:{npcKey:'hero'}, playerGender:'F' });
  assert.notEqual(image().src, boy);
  assert.equal(image().style.transform, '');
  update({ playerGender:'M', heroCostumeId:'starter_cap' });
  assert.equal(image().style.transform, '');
  update({ heroCostumeId:null, playerName:undefined });
  assert.equal(name().textContent, '小武');
  update({ speakerOverride:{npcKey:'system',speaker:'广播'} });
  assert.equal(name().textContent, '广播');
  assert.equal(all('.w24-dlg-box img, svg[width="42"]').length, 0);
});

test('replacing the queue cancels the old text timer and unmount releases keyboard input', async t => {
  const { b, update, done } = dialogue(t, [{text:'开头'}]);
  b.advance(16);
  assert.equal(line().textContent, '开');
  update({lines:[{text:'`新`**'}]});
  assert.equal(line().textContent, '');
  b.advance(16);
  assert.equal(line().textContent, '新');
  update({lines:[]});
  assert.equal(all('[role=dialog]').length, 0);
  assert.equal(done.mock.callCount(), 1);
  key('Enter');
  assert.equal(done.mock.callCount(), 2);
  unmount();
  assert.equal(key(' '), false);
  b.advance(1000);
  assert.equal(done.mock.callCount(), 2);
});
