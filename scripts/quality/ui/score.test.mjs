import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, all, click, clock, input, key, label, mount, one, unmount, h } from '../dom.mjs';
import { Score } from '../../../src/features/lantern/Score.tsx';
import { encodeScore } from '../../../src/features/lantern/scoreCode.ts';

const title = () => one('.lf-instruction strong').textContent;
const subtitle = () => one('.lf-instruction span').textContent;
const message = () => one('[role=status]').textContent;
const track = () => one('.lf-scorecard-track');
const buttons = () => all('button.lf-scorecard-note');
const notes = () => all('.lf-scorecard-note').map(el=>el.textContent).join('');
const blink = () => all('.lf-scorecard-note[data-current=true]').map(el=>el.textContent);
const names = ['星','叶','月'];
const write = (...lamps) => lamps.forEach(n=>click('[data-lamp="'+n+'"]'));
const trigger = name => click(label(name));
const disabled = name => assert.equal(label(name).disabled,true,name);
const enabled = name => assert.equal(label(name).disabled,false,name);

function editor(t) {
  const tick=clock(t);
  const beats=[], moods=[], exits=[];
  const update=mount(Score, {
    onBack:()=>exits.push(true),sound:value=>beats.push(value),mood:value=>moods.push(value),
  });
  const play=(sequence, duration, start=250, index=0)=>{
    assert.equal(all('.lf-lamp:enabled').length,0);
    assert.equal(all('[data-next=true]').length,0);
    const initial=beats.length;
    tick(start-1);
    assert.equal(beats.length,initial);
    tick(1);
    for(const [i,b] of sequence.entries()){
      assert.deepEqual(beats.slice(initial),sequence.slice(0,i+1));
      assert.deepEqual(blink(),[names[b]]);
      assert.equal(moods.at(-1),1);
      assert.equal(message(),'第 '+(index+i+1)+' 拍　'+names[b]+'灯');
      assert.equal(one('.lf-lamp[data-bright=true]').dataset.lamp,String(b));
      tick(duration-1);assert.equal(blink().length,1);tick(1);
      assert.deepEqual(blink(),[]);
      assert.equal(all('.lf-lamp[data-bright=true]').length,0);
      tick(164);assert.equal(beats.length,initial+i+1);tick(1);
    }
  };
  return { tick, beats, moods, exits, update, play };
}

test('the composer renders without a browser, edits a single beat, and supports undo and restoring a cleared score', t=>{
  const original=globalThis.document;
  try {
    delete globalThis.document;
    assert.match(renderToStaticMarkup(h(Score,{})),/风铃谱/);
  } finally {globalThis.document=original;}
  const { tick, beats, moods, exits }=editor(t);
  assert.equal(title(),'风铃谱');
  assert.equal(subtitle(),'敲 3 到 12 拍，出题考考朋友');
  assert.equal(message(),'再敲 3 声就能生成谱号');
  assert.equal(track().getAttribute('aria-label'),'我的旋律');
  assert.equal(notes(),'·'.repeat(12));
  assert.equal(track().firstChild.dataset.next,'true');
  for(const k of ['生成谱号','退一拍','清空','试听']) disabled(k);
  key('1'); tick(239); assert.deepEqual(blink(),['星']);tick(1);assert.deepEqual(blink(),[]);
  assert.equal(moods.at(-1),0);
  write(1);disabled('生成谱号');
  assert.equal(message(),'再敲 1 声就能生成谱号');
  write(2);enabled('生成谱号');
  assert.equal(message(),'已写 3 声，点一个音就能改');
  assert.deepEqual(beats,[0,1,2]);
  assert.equal(buttons().length,3);
  const beat=label('修改第 2 拍，叶灯');
  click(beat);
  assert.equal(beat.getAttribute('aria-pressed'),'true');
  assert.equal(message(),'再点一盏灯，换掉第 2 拍');
  assert.equal(beat.dataset.next,'true');
  click(beat);assert.equal(beat.getAttribute('aria-pressed'),'false');
  click(beat);key('Escape');assert.equal(beat.getAttribute('aria-pressed'),'false');
  click(beat);write(0);
  assert.equal(notes(),'星星月'+'·'.repeat(9));
  assert.equal(buttons().length,3);
  trigger('退一拍');
  assert.equal(notes(),'星星'+'·'.repeat(10));
  trigger('清空');disabled('退一拍');disabled('试听');enabled('恢复');
  trigger('恢复');assert.equal(buttons().length,2);
  trigger('清空');write(1);assert.equal(buttons().length,1);enabled('清空');
  key('Escape');assert.deepEqual(exits,[true]);
});

test('a repeated note gets its own dark interval, the preview stops on demand and restarts safely after hiding', t=>{
  const { tick, beats, moods, play }=editor(t);
  write(0,0,2,1);trigger('试听');
  assert.equal(message(),'共 4 声风铃');
  for (const id of ['接谱','退一拍','清空','生成谱号']) disabled(id);
  assert.ok(buttons().every(b=>b.disabled));
  play([0,0,2,1],310);enabled('试听');
  trigger('试听');tick(250);trigger('停止');
  assert.equal(moods.at(-1),0);assert.deepEqual(blink(),[]);
  const n=beats.length;tick(7000);assert.equal(beats.length,n);
  trigger('试听');key('Escape');enabled('试听');
  let hidden=false;
  t.mock.getter(document,'hidden',()=>hidden);
  const change=value=>{hidden=value;act(()=>{document.dispatchEvent(new Event('visibilitychange'));});};
  trigger('试听');tick(250);tick(310);tick(165);
  change(true);
  assert.deepEqual(blink(),[]);
  const paused=beats.length;
  tick(2500);assert.equal(beats.length,paused);
  change(false);play([0,0,2,1],310);
  trigger('试听');unmount();
  const before=beats.length;tick(12000);
  assert.equal(beats.length,before);
});

test('sharing selects the code, falls back to manual selection and never alters the original score', async t=>{
  editor(t);write(0,0,2,1);
  trigger('生成谱号');
  assert.equal(one('h2').textContent,'你的风铃谱');
  const el=one('[aria-label=我的谱号]');
  assert.equal(el.value,'FL-AABR5');assert.ok(el.readOnly);
  assert.equal(message(),'朋友在「风铃谱」点「接谱」就能听。');
  el.focus();assert.deepEqual([el.selectionStart,el.selectionEnd],[0,8]);
  el.setSelectionRange(1,2);click(el);assert.deepEqual([el.selectionStart,el.selectionEnd],[0,8]);
  el.blur();
  const copies=[];
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{ writeText:async()=>{throw Error('denied');} }});
  t.after(()=>{delete navigator.clipboard;});
  await act(async()=>{label('复制谱号').click();});
  assert.equal(document.activeElement,el);
  assert.equal(message(),'长按或选中谱号，手动复制。');
  navigator.clipboard.writeText=async code=>copies.push(code);
  await act(async()=>{label('复制谱号').click();});
  assert.deepEqual(copies,['FL-AABR5']);assert.ok(label('已复制'));
  trigger('继续写');
  assert.ok(notes().startsWith('星星月叶'));
});

test('received scores distinguish room codes, retain a correct prefix, and allow editing a separate reply',t=>{
  const {tick, play, moods}=editor(t);
  write(1,1,1);
  trigger('接谱');
  assert.equal(one('h2').textContent,'接朋友的谱');
  const field=one('[aria-label=朋友的谱号]');
  assert.equal(field.maxLength,32);assert.equal(field.placeholder,'FL- 开头的谱号');
  assert.equal(document.activeElement,field);
  input(field,'   ');disabled('听一遍');
  input(field,' １２３４５６ ');trigger('听一遍');
  assert.equal(one('[role=alert]').textContent,'这是双人守灯房号。谱号以 FL- 开头。');
  for (const invalid of ['FL-AABR6','1234567','12345','a123456','123456a']) {
    input(field,invalid);assert.equal(all('[role=alert]').length,0);
    trigger('听一遍');assert.equal(one('[role=alert]').textContent,'没认出这串谱号，和朋友核对一下吧。');
  }
  input(field,'fl-aabr5');trigger('听一遍');
  assert.equal(title(),'听朋友的风铃');
  assert.equal(subtitle(),'留意亮灯的顺序');
  assert.equal(track().getAttribute('aria-label'),'朋友的旋律');
  disabled('提示下一拍');assert.equal(notes(),'····');
  play([0,0,2,1],440);
  assert.equal(title(),'轮到你敲了');assert.equal(subtitle(),'按刚才的顺序敲灯，不用赶时间');
  assert.equal(message(),'已接住 0 / 4 声');
  write(0);tick(240);assert.equal(notes(),'星···');
  write(1);assert.equal(moods.at(-1),2);
  assert.equal(title(),'再看这一拍');assert.equal(message(),'第 2 拍再试试，答对的都还在。');
  play([0],660,690,1);
  assert.equal(notes(),'星···');assert.equal(message(),'已接住 1 / 4 声');
  write(0);trigger('提示下一拍');
  assert.equal(message(),'看第 3 拍');play([2],660,250,2);
  assert.equal(notes(),'星星··');
  trigger('重听全曲');trigger('停止');
  assert.equal(message(),'已接住 2 / 4 声');
  write(2,1);assert.equal(title(),'全接上啦！');
  assert.equal(subtitle(),'添一声，传回给朋友猜。');
  assert.equal(message(),'你接住了全部 4 声风铃');
  assert.equal(track().dataset.won,'true');
  assert.deepEqual(all('.lf-scorecard-note').map(n=>n.style.animationDelay),['0ms','52ms','104ms','156ms']);
  assert.equal(all('.lf-lamp:enabled').length,0);
  tick(240);assert.equal(moods.at(-1),3);
  trigger('重听全曲');disabled('改写回传');trigger('停止');assert.equal(moods.at(-1),3);
  trigger('重听全曲');play([0,0,2,1],440);assert.equal(moods.at(-1),3);
  trigger('改写回传');assert.equal(title(),'风铃回信');
  assert.equal(message(),'添一声或改一拍，就能回传新谱号');
  disabled('生成谱号');write(2);enabled('生成谱号');
  trigger('我的谱');assert.equal(notes(),'叶叶叶'+'·'.repeat(9));
  trigger('回礼谱');assert.equal(notes(),'星星月叶月'+'·'.repeat(7));
  trigger('试听');disabled('我的谱');trigger('停止');
  trigger('接谱');trigger('继续写谱');
  trigger('接谱');trigger('听一遍');trigger('回去写谱');
  assert.equal(title(),'风铃回信');
});

test('a twelve-beat challenge replaces the final note instead of allowing a thirteenth', t=>{
  editor(t);
  const longer=[0,1,2,0,1,2,0,1,2,0,2,2];
  write(...longer);assert.equal(buttons().length,12);
  assert.equal(all('.lf-lamp:enabled').length,0);
  assert.equal(message(),'已经写满，点一个音就能改');
  click(buttons()[11]);assert.equal(all('.lf-lamp:enabled').length,3);
  write(1);assert.equal(notes().at(-1),'叶');
  trigger('接谱');input(one('input'),encodeScore(longer));trigger('听一遍');trigger('停止');write(...longer);
  assert.equal(subtitle(),'换掉一拍，看看朋友能不能接上。');
  trigger('改写回传');assert.equal(message(),'再点一盏灯，换掉第 12 拍');
  click(buttons()[11]);assert.equal(message(),'换一拍，就能回传新谱号');
  click(buttons()[11]);write(0);enabled('生成谱号');
  trigger('接谱');trigger('听一遍');key('Escape');
  write(...longer);trigger('改写回传');
  trigger('我的谱');assert.equal(notes().at(-1),'叶');
});

test('a key queued before playback starts cannot append a silent extra note',t=>{
  const registrations=t.mock.method(window,'addEventListener');
  const { beats }=editor(t);
  const listener=registrations.mock.calls.find(c=>c.arguments[0]==='keydown' && !c.arguments[2]).arguments[1];
  write(0);trigger('试听');
  act(()=>listener(new KeyboardEvent('keydown',{key:'2'})));
  assert.deepEqual(beats,[0]);
  assert.equal(buttons().length,1);
});
