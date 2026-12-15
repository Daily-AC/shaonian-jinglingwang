import { expectRender } from '../rendered.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, click, clock, key, mount, one, unmount } from '../dom.mjs';
import { choose, game, text, tick } from '../menus/kit.mjs';
import { configuredModule, moduleUrl } from '../media/load-router.mjs';
import { LoadingBarOverlay, MegaEvoCinema, PrologueCinema } from '../../../src/components/EntryScreens.tsx';

const error=el=>act(()=>{el.dispatchEvent(new Event('error'));});
const intro=async (t,play,muted=false,Component=PrologueCinema)=>{
  const b=game(t);
  const observed=t.mock.method(window.HTMLMediaElement.prototype,'play',play);
  const done=t.mock.fn();
  let update;
  await act(async()=>{update=mount(Component,{muted,onFinish:done});});
  return {b,done,observed,update};
};
const evolution={fromSpeciesId:'huoxintu',toSpeciesId:'huobaotu',spriteName:'小火',
  statDelta:{hp:8,atk:4,def:-2,spatk:0,spd:1},muted:true};

test('prologue typing, skipping and automatic completion use the latest callback just once',async t=>{
  const {b,done,observed,update}=await intro(t,()=>undefined);
  assert.equal(observed.mock.callCount(),1);
  assert.match(one('video').src,/video\/prologue_earth\.mp4$/);
  assert.match(text(),/趣丸岛物语 · 1 \/ 3/);
  b.advance(27);
  assert.doesNotMatch(text(),/50 年前/);
  b.advance(1);
  assert.match(text(),/1 \/ 35点击/);
  assert.equal(key('ArrowLeft'),false);
  assert.equal(key(' '),true);
  assert.match(text(),/50 年前.*发明了精灵球/);
  expectRender(one('[aria-label=开场动画]'), '3aaeddb81c892f688efba6513cd9adcb48aa6ff23f535c2a308653dba2e69c17', 'intro first caption');
  b.advance(3099);
  assert.match(text(),/1 \/ 3/);
  b.advance(1);
  assert.match(text(),/2 \/ 3/);
  await click('[aria-label=开场动画]');
  assert.match(text(),/人们和精灵相亲相爱/);
  expectRender(one('[aria-label=开场动画]'), 'fd93f1178b73c77c61ac2040a9715a6a2a3242d0d9ac78f04258f3f15dc627d3', 'second chapter indicator');
  assert.equal(key('Enter'),true);
  assert.match(text(),/3 \/ 3/);
  assert.deepEqual(b.effects,['dialogue']);
  const replacement=t.mock.fn();
  update({onFinish:replacement});
  key('Enter');
  assert.match(text(),/冠军进发/);
  expectRender(one('[aria-label=开场动画]'), '53c5c248bfe69ac277bf0bbf144e5bbc3a309db6fb1c3fa5cf41dd7cc5ab8309', 'final chapter indicator');
  b.advance(3100);
  assert.equal(done.mock.callCount(),0);
  assert.equal(replacement.mock.callCount(),1);
  key('Escape');
  await choose(/^跳过动画/);
  await click('[aria-label=开场动画]');
  assert.equal(replacement.mock.callCount(),1);
  unmount();
  assert.equal(key('Enter'),false);
});

test('skip and Escape finish the intro immediately and keep the illustration when video playback fails',async t=>{
  const {done}=await intro(t,()=>{throw Error('older player');});
  error(one('video'));
  assert.equal(all('video').length,0);
  const poster=one('img[alt=趣丸岛星空]');
  error(poster);
  assert.equal(poster.dataset.cdnFallbackApplied,'1');
  await choose(/^跳过动画/);
  assert.equal(done.mock.callCount(),1);
  assert.equal(key('Escape'),true);
  assert.equal(done.mock.callCount(),1);
  const second=t.mock.fn();
  mount(PrologueCinema,{onFinish:second,muted:true});
  assert.equal(key('Escape'),true);
  assert.equal(second.mock.callCount(),1);
});

for (const [muted,second] of [[false,'denied'],[false,'throws'],[false,'legacy'],[true,'denied']]){
  test('an autoplay refusal retries silently at most once with ' + second + ' support, muted=' + muted,async t=>{
    let count=0;
    const recorded=[];
    const {observed}=await intro(t,function(){
      recorded.push(this.muted);
      ++count;
      if(count>1 && second==='legacy')return undefined;
      if(count>1 && second==='throws')throw Error('disabled');
      return Promise.reject(Error('autoplay disabled'));
    },muted);
    assert.equal(observed.mock.callCount(), muted?1:2);
    assert.deepEqual(recorded,muted?[true]:[false,true]);
    assert.ok(one('video').muted);
    await choose(/^跳过动画/);
  });
}

test('both movies fall back to the local copy before their poster',async t=>{
  const route=moduleUrl('../../../src/utils/assetUrl.ts');
  await configuredModule(route,{ VITE_ASSET_MIRRORS:'edge|Local|https://media.invalid|range' });
  const { PrologueCinema:Prologue, MegaEvoCinema:Mega }=await configuredModule(
    moduleUrl('../../../src/components/EntryScreens.tsx'),{}, { '../utils/assetUrl.ts':route });
  const {done}=await intro(t,async()=>{},true,Prologue);
  for (const title of ['prologue_earth','mega_evo']){
    if(title==='mega_evo')mount(Mega,{...evolution,onClose:done});
    assert.equal(one('video').src,'https://media.invalid/video/'+title+'.mp4');
    error(one('video'));
    await tick();
    assert.equal(one('video').src,'http://127.0.0.1/assets/video/'+title+'.mp4');
    error(one('video'));
    assert.equal(all('video').length,0);
    assert.ok(one('img').isConnected);
  }
  assert.equal(done.mock.callCount(),0);
});

test('the crystal reveals exactly the positive stat changes and a shiny fallback uses a tint',async t=>{
  const b=game(t);
  const close=t.mock.fn();
  mount(MegaEvoCinema,{...evolution,isShiny:true,onClose:close});
  const art=()=>all('img').at(-1);
  assert.equal(art().width,186);
  assert.match(art().src,/huoxintu_shiny\.png$/);
  assert.match(text(),/小火.*共鸣/);
  expectRender(one('[role=dialog]'), '41ae5e34e55aa9cc3775ad09c0cf408d3b2e2a604f3f1c62eb9a1338ee084e1e', 'crystal charging');
  error(art());
  assert.match(art().src,/huoxintu\.png$/);
  assert.match(art().style.filter,/hue-rotate/);
  error(art());
  b.advance(1149);
  assert.equal(art().width,186);
  b.advance(1);
  assert.equal(art().width,232);
  assert.match(art().src,/huobaotu_shiny\.png$/);
  assert.equal(art().alt,'火爆兔');
  assert.match(text(),/体力 \+8攻击 \+4速度 \+1/);
  assert.doesNotMatch(text(),/防御|特攻/);
  expectRender(one('[role=dialog]'), 'd5263c5fb517a2a2a69231262eef332dcee369baf76061660ff0b480265595de', 'revealed partner and positive stat changes');
  assert.deepEqual(b.effects,['evolve']);
  await click('[role=dialog]');
  assert.equal(close.mock.callCount(),0);
  await choose('继续冒险');
  assert.equal(close.mock.callCount(),1);
});

test('tapping during charge reveals early, and closing the movie avoids a late sound',async t=>{
  const b=game(t);
  mount(MegaEvoCinema,{...evolution,statDelta:{},onClose(){}});
  const early=all('img').at(-1);
  error(early);
  assert.match(early.src,/huoxintu\.png$/);
  await click('[role=dialog]');
  assert.match(text(),/成功觉醒为【火爆兔】/);
  assert.equal(all('.tabular').length,0);
  unmount();
  b.advance(2000);
  assert.deepEqual(b.effects,[]);
});
test('a manual loading percentage disables automatic completion and an automatic run finishes only once', t=>{
  clock(t);
  const frames=new Map();
  let serial=0;
  t.mock.method(performance,'now',()=>1000);
  t.mock.method(window,'requestAnimationFrame',fn=>{frames.set(++serial,fn);return serial;});
  t.mock.method(window,'cancelAnimationFrame',id=>frames.delete(id));
  const frame=ms=>{
    assert.equal(frames.size,1);
    const [id,next]=frames.entries().next().value;
    frames.delete(id);
    act(()=>next(1000+ms));
    return next;
  };
  const done=t.mock.fn();
  const patch=mount(LoadingBarOverlay,{onComplete:done});
  const progress=()=>Number(one('[role=progressbar]').ariaValueNow);
  assert.equal(progress(),0);
  assert.equal(one('[role=progressbar]').style.zIndex,'86');
  assert.equal(one('[role=progressbar]').ariaLabel,'正在前往趣丸岛...');
  frame(450);
  assert.equal(progress(),78);
  frame(899);
  assert.equal(done.mock.callCount(),0);
  const finish=frame(900);
  assert.equal(progress(),100);
  assert.equal(done.mock.callCount(),1);
  act(()=>finish(1920));
  assert.equal(done.mock.callCount(),1);
  patch({progress:140,message:'前往公路'});
  assert.equal(progress(),100);
  assert.equal(one('[role=progressbar]').ariaLabel,'前往公路');
  patch({progress:-1});
  assert.equal(progress(),0);
  assert.equal(frames.size,0);
  patch({progress:undefined,durationMs:35});
  frame(199);
  assert.equal(done.mock.callCount(),1);
  frame(200);
  assert.equal(done.mock.callCount(),2);
  patch({onComplete:undefined});
  frame(200);
  assert.equal(frames.size,0);
  patch({durationMs:500});
  assert.equal(frames.size,1);
  unmount();
  assert.equal(frames.size,0);
});
