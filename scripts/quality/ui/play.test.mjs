import test from 'node:test';
import assert from 'node:assert/strict';
import { act, all, one, click, clock, key, label, mount, unmount, h } from '../dom.mjs';
import { Echo, SoloWatch, WatchBoard } from '../../../src/features/lantern/Play.tsx';
import { audio } from '../../../src/engine/audio.ts';
import { lanternWatch, LAMP_NAMES } from '../../../shared/lanternGame.ts';
import { scoreSong } from '../../../shared/festival.ts';

function round(t) {
  const sounds = [], moods = [], results = [], losses = [], effects = [];
  t.mock.method(audio, 'playSfx', id => effects.push(id));
  const tick = clock(t);
  const props = {
    sound: v => sounds.push(v), mood: v => moods.push(v),
    onEnd: r => results.push(r), onLoss: () => losses.push(true),
    variation: 0, petUid:'my-lead',
  };
  return { props, tick, sounds, moods, results, losses, effects };
}
const phase = () => one('.lf-phrase').dataset.phase;
const status = () => one('[role=status]').textContent;
const lamp = i => one('[data-lamp="' + i + '"]');
const hint = () => all('.lf-note').map(item=>item.textContent).join('');
const shown = () => all('.lf-note[data-ready=true]').map(item=>Number(item.dataset.tone));

function listen(tick, sounds, length, pace = 700) {
  assert.equal(phase(), 'show');
  assert.equal(key('1'),false);
  assert.equal(one('.lf-phrase').textContent,'·'.repeat(length));
  assert.deepEqual(shown(),[]);
  assert.equal(all('.lf-lamp:enabled').length, 0);
  assert.equal(label('再听').disabled, true);
  assert.equal(one('.lf-instruction strong').textContent, '先看亮灯');
  const n = sounds.length;
  tick(599);
  assert.equal(sounds.length, n);
  for (let i=0; i<length; i++) {
    tick(1);
    const heard = sounds.slice(n);
    assert.equal(heard.length, i+1);
    assert.deepEqual(shown(), heard);
    assert.equal(lamp(heard[i]).dataset.bright, 'true');
    const lit = Math.floor(pace * 0.69);
    tick(lit-1);
    assert.equal(lamp(heard[i]).dataset.bright, 'true');
    tick(2);
    assert.equal(all('[data-bright=true]').length, 0);
    tick(pace - lit - 2);
  }
  assert.equal(phase(), 'show');
  tick(1);
  assert.equal(phase(), 'respond');
  assert.equal(all('.lf-lamp:enabled').length, 3);
  assert.equal(label('再听').disabled, false);
  return sounds.slice(n);
}

for (const street of [0,1,2]) test('echo listens and responds across all three phrases on street ' + street, t => {
  const { tick, props, sounds, moods, results } = round(t);
  const rules = ['照着顺序敲','从最后一盏往回敲','星月互换，叶灯不变'];
  const story = ['留意发光的灯，还有它的声音。','桥下有倒影，最后亮的灯要第一个敲。','看见星灯敲月灯，看见月灯敲星灯。叶灯照常敲。'];
  const endings = ['第一串灯亮了！','再来一句就接上啦！','灯火回来啦！'];
  mount(Echo, {...props, street});
  const answers = [];
  for (let i=0; i<3; i++) {
    assert.equal(moods.at(-1),0);
    assert.equal(one('.lf-instruction span').textContent,'第 '+(i+1)+' / 3 句');
    assert.equal(status(),story[street]);
    const length = (street===2?3:2)+i;
    const notes = listen(tick, sounds, length);
    assert.equal(one('.lf-instruction strong').textContent,'轮到你，'+rules[street]);
    const answer = street===1 ? notes.toReversed() : street===2 ? notes.map(x=>2-x) : notes;
    answers.push(answer);
    if (street===0 && i===0) {
      assert.equal(hint(),'星叶');
      assert.equal(status(),'先点星灯，再点叶灯。慢慢来，不计时。');
      assert.equal(all('[data-hint=true]').length, 2);
      key('1');
      assert.deepEqual(shown(),[0]);
      assert.equal(all('[data-hint=true]').length, 1);
      tick(229); assert.equal(lamp(0).dataset.bright, 'true');
      tick(1); assert.equal(lamp(0).dataset.bright, 'false');
      click(label('再听'));
      assert.deepEqual(listen(tick,sounds,length),notes);
    } else {
      assert.equal(hint(),'·'.repeat(length));
      assert.equal(status(),'不用赶时间，想不起来就再听一遍。');
      assert.equal(all('[data-hint=true]').length, 0);
      click(label('再听'));
      assert.deepEqual(listen(tick,sounds,length),notes);
    }
    for (const [j, lampId] of answer.entries()) {
      if (j===0) {
        click(label('提示'));
        assert.equal(status(),'跟着金色光圈点亮下一盏。');
        assert.equal(lamp(lampId).dataset.bright,'true');
        assert.equal(label('收起提示').getAttribute('aria-pressed'),'true');
        click(label('收起提示'));
      }
      if (j%2) key(String(lampId+1)); else click(lamp(lampId));
      assert.equal(sounds.at(-1),lampId);
      assert.deepEqual(shown(), answer.slice(0,j+1));
    }
    assert.equal(phase(),'next');
    assert.equal(one('.lf-instruction strong').textContent,'接对了！');
    assert.equal(status(),endings[i]);
    assert.equal(moods.at(-1),3);
    tick(869); assert.equal(phase(), 'next');assert.deepEqual(results,[]);
    tick(1);
  }
  assert.deepEqual(results,[{kind:'song',petUid:'my-lead',street,variation:0,rounds:answers}]);
  assert.equal(scoreSong(results[0]),3);
});

test('choosing the wrong lamp four times slows only this phrase and bounds the retry receipt', t => {
  const { tick, sounds, moods, results, props, effects } = round(t);
  mount(Echo,{...props,street:0});
  for (let miss=0;miss<4;miss++) {
    assert.deepEqual(listen(tick,sounds,2,miss?920:700),[0,1]);
    if(miss>=2) assert.equal(label('收起提示').getAttribute('aria-pressed'),'true');
    else assert.ok(label('提示'));
    click(lamp(0));
    act(()=>{lamp(2).click();lamp(1).click();});
    assert.equal(sounds.at(-1),2);
    assert.equal(phase(),'miss');
    assert.equal(one('.lf-instruction strong').textContent,'小小的意外');
    assert.equal(status(),'阿嚏！没关系，这次咕噜会敲慢一点。');
    assert.equal(moods.at(-1),1);
    tick(179);assert.equal(effects.length,miss);
    tick(1);assert.equal(moods.at(-1),2);
    assert.equal(effects.at(-1),'errorBuzz');
    tick(1199);assert.equal(phase(),'miss');tick(1);
  }
  for (let i=0;i<3;i++) {
    for (const k of listen(tick,sounds,2+i,i===0?920:700)) click(lamp(k));
    tick(870);
  }
  assert.equal(results.length,1);
  assert.deepEqual(results[0].rounds[0],[0,2,0,2,0,1]);
  assert.equal(scoreSong(results[0]),1);
});

test('hiding a tab pauses the score, suppresses background taps and leaves no callbacks on exit', t => {
  const { tick, sounds, props, results } = round(t);
  let hidden=true;
  t.mock.getter(document,'hidden',()=>hidden);
  function visible(show) {
    hidden=!show;
    act(()=>{document.dispatchEvent(new Event('visibilitychange'));});
  }
  mount(Echo,{...props,street:0,variation:13});
  assert.ok(status().includes('留意发光'));
  tick(4200);assert.deepEqual(sounds,[]);
  visible(true);tick(600);assert.equal(sounds.length,1);
  visible(false);tick(6000);assert.equal(sounds.length,1);
  visible(true);
  const answers=listen(tick,sounds,2);
  assert.equal(hint(),'··');
  assert.equal(status(),'不用赶时间，想不起来就再听一遍。');
  assert.equal(all('[data-hint=true]').length,0);
  visible(false);
  click(lamp(answers[0]));assert.equal(key('1'),false);assert.equal(sounds.length,3);
  visible(true);
  click(lamp(answers[0]));
  assert.equal(sounds.length,4);
  unmount();visible(false);tick(50000);
  assert.deepEqual(results,[]);
});

test('both seats and wind protection have independent prompts, even after a collision or a loss', () => {
  const picks=[];
  const props = {seed:0, moves:[], mine:null, theirs:null, onTap:i=>picks.push(i), pair:true, busy:false, extra:h('b',null,'同伴')};
  const update=mount(WatchBoard,props);
  assert.equal(one('.lf-instruction strong').textContent,'双人守灯');
  assert.equal(one('.lf-console b').textContent,'同伴');
  assert.equal(status(),'这回风吹星灯！分头点灯，没人守的灯会被风吹暗。');
  assert.equal(one('.lf-rule').textContent,'分头点灯，五回合内填满九格');
  assert.equal(one('.lf-score').textContent,'3 / 9');
  update({theirs:0});assert.equal(status(),'搭档守住了星灯，你来点亮叶灯吧。');
  update({theirs:2});assert.equal(status(),'搭档选了月灯。这回风吹星灯，你来守住它！');
  key('2');assert.deepEqual(picks,[1]);
  update({mine:0});assert.equal(status(),'你守住了星灯，等搭档选灯。');
  assert.equal(all('.lf-lamp:enabled').length,0);
  update({mine:1});assert.equal(status(),'你选了叶灯，等搭档护住星灯。');
  update({mine:null,theirs:null,moves:[[0,0]]});
  assert.equal(one('.lf-rule').textContent,'刚才点了同一盏，只算一次');
  assert.equal(status(),'这回风吹叶灯！分头点灯，没人守的灯会被风吹暗。');
  update({theirs:1});assert.equal(status(),'搭档守住了叶灯，你来点亮月灯吧。');
  update({theirs:null,moves:[[0,1]]});
  assert.equal(one('.lf-rule').textContent,'分头点灯，五回合内填满九格');
  update({moves:[[2,1]]});
  assert.equal(one('.lf-rule').textContent,'刚才星灯没人守，暗了一格');
  update({moves:Array(5).fill([0,0])});
  assert.equal(status(),'最后一阵风过去了。');
  assert.equal(one('.lf-instruction span').textContent,'第 5 / 5 回合');
  assert.equal(all('.lf-lamp:enabled').length,0);
  update({moves:[[1,0],[2,1],[0,2]]});
  assert.equal(status(),'三盏灯都亮了！');
  assert.equal(one('.lf-score').textContent,'9 / 9');
  assert.equal(all('.lf-lamp:enabled').length,0);
});

for(const win of [true,false]) test('solo watch waits for each move before a single '+(win?'win':'loss'),t=>{
  const { tick, sounds, moods, props, results, losses }=round(t);
  const moves=[];
  mount(SoloWatch,props);
  assert.equal(one('.lf-instruction strong').textContent,'守灯挑战');
  for(let i=0;i<(win?3:5);i++) {
    const wind=lanternWatch(0,moves).wind;
    const pick=win?(wind+1)%3:wind;
    moves.push([pick,wind]);
    assert.equal(lamp(wind).dataset.guard,'true');
    assert.equal(lamp(wind).dataset.theirs,'true');
    assert.ok(status().includes('搭档守住了'+LAMP_NAMES[wind]));
    act(()=>{lamp(pick).click();lamp((pick+1)%3).click();});
    assert.equal(moods.at(-1),win?3:2);
    assert.deepEqual(sounds,moves.map(([n])=>n));
    tick(589);
    assert.deepEqual(results,[]); assert.deepEqual(losses,[]);
    assert.equal(all('.lf-lamp:enabled').length,0);
    tick(1);
    if(i<(win?2:4))assert.equal(moods.at(-1),0);
  }
  assert.deepEqual(results,win?[{kind:'watch',variation:0,petUid:'my-lead',turns:moves}]:[]);
  assert.equal(losses.length,win?0:1);
});

test('leaving before the first beat cancels all upcoming cues', t => {
  const { tick, sounds, results, props } = round(t);
  mount(Echo, { ...props, street:2 });
  tick(599);
  unmount();
  tick(30000);
  assert.deepEqual(sounds,[]);
  assert.deepEqual(results,[]);
});
test('replaying before a pulse has faded resets the lamps and does not consume a wrong note',t=>{
  const { tick, sounds, props, results, moods } = round(t);
  const listeners=t.mock.method(document,'removeEventListener');
  mount(Echo,{...props,street:0});
  tick(2000);
  click(lamp(0));
  tick(97);
  click(label('再听'));
  assert.equal(moods.at(-1),0);
  assert.equal(all('[data-bright=true]').length,0);
  assert.deepEqual(shown(),[]);
  tick(2000);
  click(lamp(2));tick(1380);
  assert.equal(phase(),'show');
  tick(2440);
  click(lamp(0));tick(170);
  click(lamp(1));tick(60);
  assert.equal(lamp(1).dataset.bright,'true');
  tick(170);
  assert.equal(lamp(1).dataset.bright,'false');
  tick(640);
  for(let i=0;i<2;i++){
    const answers=listen(tick,sounds,3+i);
    for(const k of answers)click(lamp(k));
    tick(870);
  }
  assert.deepEqual(results[0].rounds[0],[2,0,1]);
  assert.equal(scoreSong(results[0]),2);
  const fade=window.setTimeout.mock.calls.findLast(c=>c.arguments[1]===230);
  unmount();
  assert.ok(listeners.mock.calls.some(c=>c.arguments[0]==='visibilitychange'));
  assert.ok(window.clearTimeout.mock.calls.some(c=>c.arguments[0]===fade.result));
});

test('a second click on the last beat of a phrase and stale keyboard events do not count twice',t=>{
  const { tick, props, sounds }=round(t);
  const registrations=t.mock.method(window,'addEventListener');
  mount(Echo,{...props,street:0});
  tick(2000);
  const keyListener=registrations.mock.calls.find(c=>c.arguments[0]==='keydown').arguments[1];
  click(lamp(0));
  act(()=>{lamp(1).click();lamp(2).click()});
  assert.deepEqual(sounds,[0,1,0,1]);
  act(()=>keyListener(new KeyboardEvent('keydown',{key:'2'})));
  assert.deepEqual(sounds,[0,1,0,1]);
});

test('exiting a solo game while the wind is resolving cancels the pending mood reset', t=>{
  const {tick,moods,props,results,losses}=round(t);
  mount(SoloWatch,props);
  click(lamp(1));
  assert.deepEqual(moods,[3]);
  unmount();tick(590);
  assert.deepEqual(moods,[3]);
  assert.deepEqual(results,[]);assert.deepEqual(losses,[]);
});
