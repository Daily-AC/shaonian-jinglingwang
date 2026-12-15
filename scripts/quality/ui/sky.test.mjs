import test from 'node:test';
import assert from 'node:assert/strict';
import { act, one, click, label, mount, unmount, all } from '../dom.mjs';
import { drawingSurface } from '../canvas.mjs';
import { FestivalSky } from '../../../src/features/lantern/FestivalSky.tsx';
import { Finale } from '../../../src/features/lantern/Finale.tsx';
import { audio } from '../../../src/engine/audio.ts';

const pair=[{speciesId:'huoxintu',isShiny:false},{speciesId:'dianmiemie',isShiny:false}];
function setup(t, {reduced=false,context=true,loaded=true}={}) {
  const surface=drawingSurface();
  const frames=new Map(), listeners=new Set(), chimes=[];
  const media={
    matches:reduced,
    addEventListener(kind,fn){ assert.equal(kind,'change');listeners.add(fn); },
    removeEventListener(kind,fn){ assert.equal(kind,'change');listeners.delete(fn); },
  };
  const before=[globalThis.requestAnimationFrame,globalThis.cancelAnimationFrame,globalThis.Image,window.matchMedia];
  window.matchMedia=q=>{assert.equal(q,'(prefers-reduced-motion: reduce)');return media};
  let epoch=0;
  globalThis.requestAnimationFrame=fn=>{frames.set(++epoch,fn);return epoch};
  globalThis.cancelAnimationFrame=id=>frames.delete(id);
  const image={src:'',naturalWidth:loaded?900:0,naturalHeight:300};
  globalThis.Image=class {constructor(){return image;}};
  t.mock.method(Math,'random',()=>0.375);
  t.mock.method(audio,'playChime',n=>chimes.push(n));
  t.mock.method(performance,'now',()=>100);
  t.mock.method(HTMLCanvasElement.prototype,'getContext',kind=>{
    assert.equal(kind,'2d');return context?surface.ctx:null;
  });
  let hidden=false;
  t.mock.getter(document,'hidden',()=>hidden);
  t.after(()=>{
    unmount();
    [globalThis.requestAnimationFrame,globalThis.cancelAnimationFrame,globalThis.Image,window.matchMedia]=before;
  });
  const frame=time=>{
    surface.reset();
    assert.equal(frames.size,1);
    const [[id,draw]]=frames;frames.delete(id);
    act(()=>{draw(time);});
  };
  const change=value=>{surface.reset();media.matches=value;for(const listener of listeners)listener();};
  return {...surface, frame, frames, listeners, media, change, chimes, image, hide:v=>{hidden=v;}};
}

test('the sky suspends work while hidden, renders a single burst per tap, and releases all callbacks',t=>{
  const f=setup(t);
  const view=mount(FestivalSky,{street:1,bright:false,spark:null});
  const canvas=one('.lf-sky');
  assert.deepEqual([canvas.width,canvas.height,canvas.getAttribute('aria-hidden')],[1280,720,'true']);
  assert.equal(f.listeners.size,1);
  f.frame(20);assert.equal(f.trace.length,0);
  f.hide(true);f.frame(40);assert.equal(f.trace.length,0);
  f.hide(false);f.frame(60);
  assert.deepEqual(f.calls('fillStyle'),[['#eaff95']]);
  assert.equal(f.calls('arc').length,62);assert.equal(f.calls('stroke').length,0);
  assert.equal(f.digest(),'b964eb4e86552eec149646626da171b3a894082c4db1ccec7506a73554e07279','dim sky');
  view({spark:{serial:0,lamp:0}});
  f.frame(95);assert.equal(f.calls('stroke').length,24);
  assert.equal(f.digest(),'de1f8215755d2dd6ed576b9df4dfa4f9eaf376898ab462bc2f1ccef43228ae15','spark sky');
  f.frame(125);assert.equal(f.calls('stroke').length,24);
  view({bright:true,spark:{serial:1,lamp:2}});
  f.frame(170);assert.equal(f.calls('stroke').length,198);
  assert.equal(f.digest(),'c28883058fdc007d0bd6ecdbbe5af41e0929be3352c0e6b6d30ff0aa40f7a3a2','bright sky');
  f.frame(220);assert.equal(f.calls('stroke').length,198);
  for(let i=1;i<=20;i++) f.frame(220+50*i);
  assert.equal(f.calls('stroke').length,0);
  const queued = [...f.frames.values()][0];
  f.change(true);
  // An already queued, hidden-page frame cannot resume a reduced-motion loop.
  f.hide(true); queued(1250); f.hide(false);
  assert.equal(f.frames.size,0);assert.deepEqual(f.calls('clearRect'),[[0,0,1280,720]]);
  f.change(false);
  f.frame(1270);assert.equal(f.calls('arc').length,62);
  view({street:2,spark:null});
  assert.equal(f.listeners.size,1);
  f.frame(1320);
  assert.equal(f.calls('createLinearGradient').length,1);
  assert.ok(f.calls('fillStyle').some(([v])=>v==='#ffcf70'));
  assert.equal(f.digest(),'a49644875443b93aa15b167628039fa9f67d203f01fafefe68623b6b3bd3d925','summit sky');
  for(let i=1;i<=51;i++) f.frame(1320+i*90);
  assert.equal(f.calls('createLinearGradient').length,0);
  unmount();assert.equal(f.listeners.size,0);assert.equal(f.frames.size,0);
});

test('reduced motion clears the sky without animating and immediately completes a finale',t=>{
  const f=setup(t,{reduced:true});
  let count=0;
  mount(FestivalSky,{street:0,bright:true,spark:null});
  assert.equal(f.frames.size,0);assert.deepEqual(f.calls('clearRect'),[[0,0,1280,720]]);
  mount(Finale,{street:1,pair,onDone:()=>count++});
  assert.equal(count,1);assert.equal(f.frames.size,0);assert.deepEqual(f.chimes,[]);
});

test('a missing graphics context is optional and still leaves a usable way out',t=>{
  const f=setup(t,{context:false});
  let count=0;
  mount(FestivalSky,{street:2,bright:true,spark:null});
  assert.equal(f.listeners.size,0);assert.equal(f.frames.size,0);
  mount(Finale,{street:2,pair,onDone:()=>count++});
  assert.equal(count,1);assert.equal(f.frames.size,0);
});

test('all three layers rise, exactly six notes play and the last callback takes precedence',t=>{
  const f=setup(t,{loaded:false});
  const complete=[];
  const update=mount(Finale,{street:0,pair,onDone:()=>complete.push('first')});
  assert.equal(one('h2').textContent,'风铃街 · 放灯啦');
  assert.equal(one('.lf-title span').textContent,'咩！原来电咩咩就躲在桥后。');
  assert.equal(one('.lf-cloud').dataset.pose,'3');
  assert.equal(f.image.src,'./assets/sprites/festival-lanterns.webp');
  assert.deepEqual(all('.lf-reunion img').map(img=>img.alt),['火芯兔','电咩咩']);
  assert.equal(one('.lf-finale canvas').getAttribute('aria-hidden'),'true');
  f.frame(100);assert.equal(f.calls('drawImage').length,0);
  f.image.naturalWidth=900;
  f.frame(140);assert.equal(f.calls('drawImage').length,0);
  f.frame(560);assert.equal(f.calls('drawImage').length,0);
  f.frame(760);assert.equal(f.calls('drawImage').length,46);
  const y=f.calls('translate')[0][1];
  assert.equal(f.digest(),'a8495631ba47a672f9ac07506ac7ab3914e49e3e03762a55c5778f55d42705da','lift');
  f.frame(790);assert.ok(f.calls('translate')[0][1]<y);
  assert.equal(f.digest(),'fbbfe74a68db23a0057156117d0c5df2bd329c7aff17630e6a74e37361c192af','gust');
  for(const time of [1021,1481,1941,2401,2861,3321])f.frame(time);
  assert.deepEqual(f.chimes,[0,1,2,1,2,0]);
  assert.equal(f.digest(),'bcf9ff56809bd511778b4f1019e883d2e332e0ca2cf8fe064f310dd81ef237a6','fade');
  update({onDone:()=>complete.push('latest')});
  f.frame(3700);
  assert.equal(f.calls('drawImage').length,46);
  assert.ok(f.calls('globalAlpha').every(([alpha])=>alpha===0));
  assert.deepEqual(complete,[]);
  f.frame(3701);
  assert.deepEqual(complete,['latest']);
  assert.equal(f.frames.size,0);
});

test('either remaining street can be skipped and the animation loop stops on unmount',t=>{
  const f=setup(t);
  const visits=[];
  for (const [i,name,text] of [[1,'流萤桥','萤火虫把你的曲子带过了桥。'],[2,'摘星台','咕噜把最后一颗星还给了夜空。']]) {
    mount(Finale,{street:i,pair,onDone:()=>visits.push(i)});
    assert.equal(one('h2').textContent,name+' · 放灯啦');
    assert.equal(one('.lf-title span').textContent,text);
    f.frame(240);click(label('继续'));unmount();
    assert.equal(f.frames.size,0);
  }
  assert.deepEqual(visits,[1,2]);
});
test('a browser without media-query events can display a first spark at the frame-rate limit',t=>{
  const f=setup(t);
  delete f.media.addEventListener;
  delete f.media.removeEventListener;
  mount(FestivalSky,{street:0,bright:false,spark:{lamp:1,serial:1}});
  const interval=1000/38;
  f.frame(interval);
  assert.equal(f.calls('stroke').length,24);
  assert.deepEqual(f.calls('strokeStyle').map(([s])=>s),Array(24).fill('#96ffcf'));
  f.frame(interval+2);
  assert.equal(f.trace.length,0);
  unmount();
  assert.equal(f.frames.size,0);
});

test('when loading takes more than a second the ceremony continues but draws no broken image',t=>{
  const f=setup(t,{loaded:false});
  const heard=[];
  mount(Finale,{street:2,pair,onDone:()=>heard.push('done')});
  f.frame(640);
  f.frame(1160);
  assert.equal(f.calls('drawImage').length,0);
  assert.equal(f.calls('createRadialGradient').length,0);
  assert.deepEqual(f.chimes,[1,2]);
  assert.deepEqual(heard,[]);
  unmount();
  assert.equal(f.frames.size,0);
});
