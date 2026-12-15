import { expectRender } from '../rendered.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, click, h, key, mount, one, unmount } from '../dom.mjs';
import { button, choose, game } from '../menus/kit.mjs';
import {
  GhibliButton, GhibliChoiceGroup, GhibliSelect, GhibliSlider, GhibliToggle,
} from '../../../src/components/FlashChrome.tsx';

const options = [{value:'a',label:'天晴',title:'适合出行'}, {value:'b',label:'雨天'}];
const down = target => act(() => { target.dispatchEvent(new MouseEvent('mousedown',{bubbles:true})); });

test('legacy and modern button colors agree, disabled actions stay silent, and a quiet action remains clickable', async t => {
  const b = game(t);
  const buy = t.mock.fn();
  const update = mount(GhibliButton,{children:'购买'});
  await choose('购买');
  assert.equal(button('购买').type,'button');
  assert.equal(button('购买').className,'ghibli-btn ghibli-btn--wood');
  for (const [variant, tone] of [
    ['copper','wood'],['green','meadow'],['blue','azure'],['danger','crimson'],['gold','gold'],
  ]) {
    update({variant,className:'sale'});
    assert.equal(button('购买').className,'ghibli-btn ghibli-btn--'+tone+' sale');
  }
  update({onClick:buy,disabled:true});
  await choose('购买');
  assert.equal(buy.mock.callCount(),0);
  update({disabled:false,silent:true});
  await choose('购买');
  assert.equal(buy.mock.callCount(),1);
  assert.deepEqual(b.effects,['cardSnap']);
});

test('switches and radio groups expose controlled checked state before and after the parent responds', async t => {
  const b=game(t);
  const patch=mount(GhibliToggle,{on:true,ariaLabel:'音乐',onClick:b.action('sound')});
  assert.equal(button('音乐').textContent,'开');
  assert.equal(button('音乐').ariaChecked,'true');
  await choose('音乐');
  patch({on:false});
  assert.equal(button('音乐').textContent,'关');
  patch({offLabel:'静音',disabled:true});
  assert.equal(button('音乐').textContent,'静音');
  await choose('音乐');
  const update=mount(GhibliChoiceGroup,{options,value:'a',onChange:b.action('sky'),ariaLabel:'天气'});
  assert.equal(one('[role=radiogroup]').ariaLabel,'天气');
  assert.equal(button('天晴').title,'适合出行');
  assert.equal(button('天晴').ariaChecked,'true');
  await choose('雨天');
  assert.equal(button('雨天').ariaChecked,'false');
  update({value:'b'});
  assert.ok(button('雨天').classList.contains('is-active'));
  assert.deepEqual(b.events,[['sound'],['sky','b']]);
  assert.deepEqual(b.effects,['cardSnap','cardSnap']);
});

test('an empty selection can be opened with the keyboard, dismissed outside and selected once', async t => {
  const b=game(t);
  const patch=mount(GhibliSelect,{options,value:'retired',onChange:b.action('choose'),ariaLabel:'天气'});
  const trigger=one('[role=combobox]');
  assert.equal(trigger.textContent,'请选择');
  assert.equal(trigger.ariaExpanded,'false');
  assert.equal(key('Escape',{},trigger),false);
  assert.equal(key('ArrowDown',{},trigger),true);
  assert.equal(trigger.ariaExpanded,'true');
  assert.equal(one('[role=listbox]').ariaLabel,'天气');
  assert.equal(key('ArrowDown',{},trigger),false);
  assert.equal(key('ArrowUp',{},trigger),false);
  down(trigger);
  assert.equal(all('[role=option]').length,2);
  const bubbled=t.mock.fn();
  document.addEventListener('keydown',bubbled);
  t.after(()=>document.removeEventListener('keydown',bubbled));
  key('Escape',{},trigger);
  assert.equal(bubbled.mock.callCount(),0);
  assert.equal(trigger.ariaExpanded,'false');
  await click(trigger);
  down(document.body);
  assert.equal(all('[role=listbox]').length,0);
  patch({value:'a',className:'sky'});
  await click(trigger);
  assert.equal(button('天晴',one('[role=listbox]')).ariaSelected,'true');
  assert.equal(button('雨天').ariaSelected,'false');
  assert.equal(one('.sky .is-selected').textContent,'天晴');
  expectRender(one('.ghibli-select'), 'dbcf01e761c309f45c7085e6e13e804090327def7c0fdc7e369465589640d7ea', 'open two-option selector');
  await choose('雨天');
  assert.equal(trigger.ariaExpanded,'false');
  assert.deepEqual(b.events,[['choose','b']]);
  assert.deepEqual(b.effects,['cardSnap','cardSnap','cardSnap']);
  patch({value:'b'});
  assert.equal(trigger.textContent,'雨天');
  await click(trigger);
  unmount();
  assert.doesNotThrow(()=>down(document.body));
});

test('slider keys honor both boundaries and round fractional changes to four decimals', () => {
  const values=[];
  const patch=mount(GhibliSlider,{value:32.75,ariaLabel:'音量',onChange:v=>values.push(v)});
  const track=one('[role=slider]');
  assert.equal(track.ariaLabel,'音量');
  assert.equal(track.tabIndex,0);
  assert.equal(track.ariaValueNow,'32.75');
  assert.equal(track.ariaValueMin,'0');
  assert.equal(track.ariaValueMax,'100');
  assert.equal(one('.ghibli-slider-fill').style.width,'32.75%');
  assert.equal(one('.ghibli-slider-thumb').style.left,'32.75%');
  expectRender(one('.ghibli-slider'), 'ad5e3eac85bd525dd2682a8a255dacf6d51103ba9c0e227d729d91370ae9565a', 'fractional volume');
  assert.equal(one('.ghibli-slider-badge').textContent,'33%');
  assert.equal(key('Space',{},track),false);
  for(const k of ['ArrowLeft','ArrowDown','ArrowRight','ArrowUp','Home','End'])assert.equal(key(k,{},track),true);
  assert.deepEqual(values.splice(0),[31.75,31.75,33.75,33.75,0,100]);
  patch({min:-1,max:1,step:0.01234,value:0.2,formatValue:v=>v+' 格',className:'gain'});
  key('ArrowDown',{},track);
  key('ArrowUp',{},track);
  assert.deepEqual(values.splice(0),[0.1877,0.2123]);
  assert.equal(one('.gain .ghibli-slider-badge').textContent,'0.2 格');
  patch({value:-100});
  assert.equal(track.ariaValueNow,'-1');
  key('ArrowLeft',{},track);
  patch({value:100});
  key('ArrowRight',{},track);
  assert.deepEqual(values,[-1,1]);
  patch({min:7,max:7});
  assert.equal(one('.ghibli-slider-thumb').style.left,'0%');
});

test('a drag follows only the captured pointer and accepts touch movement without a mouse button', () => {
  const changes=[];
  const update=mount(GhibliSlider,{value:12,min:10,max:30,step:2,onChange:value=>changes.push(value)});
  const track=one('[role=slider]');
  let captured;
  let width=200;
  track.setPointerCapture=id=>{captured=id;};
  track.hasPointerCapture=id=>id===captured;
  track.getBoundingClientRect=()=>({left:80,width});
  const pointer=(type,clientX,id=4,buttons=1,pointerType='mouse')=>{
    const e=new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:id,clientX,buttons,pointerType});
    act(()=>{track.dispatchEvent(e);});
    return e.defaultPrevented;
  };
  assert.equal(pointer('pointerdown',50),true);
  assert.equal(captured,4);
  pointer('pointermove',100,5);
  pointer('pointermove',200,4,0);
  assert.deepEqual(changes,[10]);
  pointer('pointermove',134);
  pointer('pointermove',136,4,0,'touch');
  pointer('pointermove',400);
  assert.deepEqual(changes.splice(0),[10,16,16,30]);
  width=0;
  pointer('pointerdown',80);
  pointer('pointerdown',81);
  assert.deepEqual(changes.splice(0),[10,30]);
  update({step:0.00123,min:0,max:1});
  width=100;
  pointer('pointerdown',130);
  assert.equal(changes[0],0.5006);
});

test('pointer input without a mounted track is ignored safely', async t => {
  const { create }=await import('react-test-renderer');
  const changed=t.mock.fn();
  const prevent=t.mock.fn();
  const capture=t.mock.fn();
  let view;
  act(()=>{ view=create(h(GhibliSlider,{value:10,onChange:changed})); });
  try {
    view.root.findByProps({role:'slider'}).props.onPointerDown({
      pointerId:41,clientX:90,preventDefault:prevent,currentTarget:{setPointerCapture:capture},
    });
    assert.equal(prevent.mock.callCount(),1);
    assert.deepEqual(capture.mock.calls[0].arguments,[41]);
    assert.equal(changed.mock.callCount(),0);
  } finally {
    act(()=>view.unmount());
  }
});
