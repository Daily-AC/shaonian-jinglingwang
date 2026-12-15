import { expectRender } from '../rendered.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {act,all,copy,element,exists,flush,isolate,key,mount,one,prepare,tap,trigger,unmount} from './support.mjs';
import {resetStage,state} from './stage.mjs';
isolate(['../../engine/assetPreloader.ts','../runtime/qualityManager.ts','./loadingPixi.ts']);
const {LoadingV2}=await import('../../../src/v2/onboarding/LoadingV2.tsx');

const cta = name => tap('v2-loading-'+name);
const stage = () => one('[data-v2-screen=loading]');
const tip = () => one('.v2-ld-tip-text').textContent;
const label = () => element('v2-loading-status').textContent;
function check(pct,status='loading') {
  assert.equal(stage().dataset.v2LoadingStatus,status);
  assert.equal(+stage().dataset.v2LoadingPercent,pct);
  assert.equal(element('v2-loading-percent').textContent,pct+'%');
  if (all('.v2-ld-instant-rail-fill').length) {
    const lit=Math.floor(pct*9/100);
    assert.equal(one('.v2-ld-instant-rail-fill').style.width,pct+'%');
    assert.equal(all('.v2-ld-instant-ball').length,9);
    assert.equal(all('.v2-ld-instant-ball[src$="ball_lit.png"]').length,lit);
    assert.equal(all('.v2-ld-instant-corona').length,Math.min(lit+1,9));
    assert.equal(one('.v2-ld-instant-companion').style.left,(264+Math.min(lit,8)*94)+'px');
  }
}
async function loader(t,opts={},reduced=false,delay=null) {
  resetStage();
  state.quality.reducedMotionActive=reduced;
  state.cheers=state.restarts=0;
  state.delay=delay;
  const p=prepare(t);
  let id=0,now=0;
  const frames=new Map();
  globalThis.requestAnimationFrame=fn=>{frames.set(++id,fn);return id;};
  globalThis.cancelAnimationFrame=i=>frames.delete(i);
  t.mock.method(performance,'now',()=>now);
  const step=ms=>{
    now+=ms;const batch=[...frames.values()];frames.clear();
    act(()=>{for(const frame of batch) frame(now);});
  };
  const props={onComplete:p.action('done'),onExit:p.action('exit'),onStageReady:p.action('ready'),...opts};
  const update=mount(LoadingV2,props);
  await flush();
  return {...p,step,frames,update,stage:state.stages[0]};
}

test('nine-ball fallback tracks a complete 5.4 second run, updates the renderer and exits after the fade',async t=>{
  const p=await loader(t);
  assert.deepEqual([p.stage.initialPercent,p.stage.initialStatus],[0,'loading']);
  assert.deepEqual(p.calls('ready'),[[{backend:'webgl'}]]);
  check(0);
  trigger(one('img'),'error');
  assert.match(label(),/唤醒精灵世界/);
  expectRender(one('#root'), '49f4521a0faf595f556d38c0c2e66085099a22eee9a54506b29815efb48f317e', 'loading-boot');
  const first=tip();p.advance(4599);assert.equal(tip(),first);
  p.advance(1);assert.match(tip(),/彩虹光环/);
  cta('tip');assert.match(tip(),/温泉/);
  key('x');assert.equal(state.cheers,0);
  assert.equal(key('Enter'),false);assert.equal(state.cheers,0);
  assert.equal(key(' '),true);assert.equal(state.cheers,1);
  key('Escape');assert.equal(p.calls('exit').length,1);
  act(()=>p.stage.onInteract({kind:'orb',starCount:1}));
  assert.match(copy(),/✦ ×1/);
  expectRender(one('#root'), '10d23920278148f0351d48b93ebc5aeb837dcb6de25a10a17ecc3ca31e0ec70d', 'charging');
  act(()=>p.stage.onInteract({kind:'companion',companionName:'露露',starCount:5}));
  assert.match(copy(),/露露 为充能注入了星光/);
  p.advance(1000);
  p.sounds.mock.mockImplementation(()=>{throw Error('muted');});
  act(()=>p.stage.onInteract({kind:'companion',companionName:'点点',starCount:8}));
  p.advance(1799);assert.match(copy(),/点点 为充能/);
  p.advance(1);assert.doesNotMatch(copy(),/注入了星光/);
  cta('tip');
  p.step(1200);check(24);assert.match(label(),/图鉴与技能光效/);
  p.step(1550);check(55);assert.match(label(),/大地图/);
  p.step(1138);check(78);
  p.step(300);check(82);assert.match(label(),/音频舞台/);
  assert.deepEqual(state.motion.at(-1),[82,'loading']);
  p.step(1212);check(100,'complete');
  assert.equal(p.frames.size,0);
  expectRender(one('#root'), '1b6059ab395ad765265eb00810fe95c0f341b72b9066a629e4b61322752536d0', 'loading-done');
  p.advance(539);assert.ok(!stage().classList.contains('is-exiting'));
  p.advance(1);assert.ok(stage().classList.contains('is-exiting'));
  p.advance(219);assert.equal(p.calls('done').length,0);
  p.advance(1);assert.equal(p.calls('done').length,1);
  unmount();assert.equal(state.destroyed,1);
});

test('pinned middle and complete states clamp their inputs, allow replay and never advance on their own',async t=>{
  const p=await loader(t,{presetState:'mid',initialProgress:200,statusHeading:'载入扇贝镇',autoProceedOnComplete:false});
  check(95);assert.equal(label(),'载入扇贝镇');
  assert.equal(p.stage.initialPercent,95);
  expectRender(one('#root'), 'b757da5d94667af08411f20a407048e890be416f7b186f1b5c6a1dde120c064c', 'near-end');
  p.update({initialProgress:-5});check(5);
  act(()=>p.stage.onContentReady());assert.equal(all('.v2-ld-instant-ball').length,0);
  p.update({presetState:'complete'});check(100,'complete');
  expectRender(one('#root'), '2e87802ab3f2a6289d266b361d497bda019eaa138a4079018ea1686adf8df50d', 'ready-card');
  p.advance(2000);assert.equal(p.calls('done').length,0);
  cta('enter');key('Enter');assert.equal(p.calls('done').length,2);
  cta('replay');check(0);assert.equal(state.restarts,1);
  p.step(5400);check(100,'complete');p.advance(2000);
  assert.equal(p.calls('done').length,2);
  p.update({presetState:'mid'});check(0);
  p.update({presetState:'error'});check(0);
});

test('a stalled renderer that resolves after unmount cannot replace a new stage',async t=>{
  const hold=Promise.withResolvers();
  const p=await loader(t,{presetState:'error'},false,hold.promise);
  check(56,'error');assert.equal(exists('v2-loading-tip'),false);
  expectRender(one('#root'), '83cd3a5a9c192c219ec17d7d5a8b6da23d991d2958b657e9bbc4a9fdf6f234f0', 'failed-card');
  assert.match(label(),/卡壳/);
  cta('skip');assert.equal(p.calls('done').length,1);
  p.sounds.mock.mockImplementation(()=>{throw Error('muted');});
  cta('retry');check(0);
  unmount();p.stage.onContentReady();
  await act(async()=>hold.resolve());
  assert.equal(state.destroyed,1);
  assert.equal(p.frames.size,0);
});

const payload=(overrides={})=>({title:'',percent:100,failedFiles:0,totalFiles:10,doneFiles:10,...overrides});
test('real pack notifications report their own labels, cap progress, and switch to a timed sweep',async t=>{
  const p=await loader(t,{presetState:'live'});
  const [load]=state.requests;
  assert.equal(load.pack,'boot');
  check(4);assert.match(label(),/检测本地/);
  act(()=>load.onProgress(payload({percent:-10,totalFiles:0})));check(4);
  assert.equal(all('.v2-ld-status-meta').length,0);
  act(()=>load.onProgress(payload({percent:101,title:'装载地图',doneFiles:7})));
  check(99);assert.equal(label(),'装载地图');assert.match(copy(),/7\/10/);
  expectRender(one('#root'), '40764fd67d3d50c0317e9ed02bcd8ea18ca1b7a4c0df1c8f379e4acf1671feac', 'asset-count');
  await act(async()=>load.resolve(payload({failedFiles:2})));
  p.step(240);check(78);
  p.step(240);check(100,'complete');
  p.update({pack:'map'});
  assert.ok(load.signal.aborted);
  const next=state.requests.at(-1);
  assert.equal(next.pack,'map');
  p.step(420);await act(async()=>next.resolve(payload()));check(100,'complete');
  p.advance(760);assert.equal(p.calls('done').length,1);
  act(()=>state.changed({reducedMotionActive:true}));
  assert.ok(stage().classList.contains('is-reduced-motion'));
  expectRender(one('#root'), 'ae499d8046973a50df3abf2036057f9bc3702a87f2cf55cd447bbaf8aed8a883', 'reduced');
  assert.ok(state.quality.reducedMotionActive);
  await act(async()=>state.requests.at(-1).resolve(payload()));
  check(100,'complete');p.advance(279);assert.equal(p.calls('done').length,1);
  p.advance(1);assert.equal(p.calls('done').length,2);
});

test('rejected transfers and the quarter-pack threshold support retry, skipping and cancellation',async t=>{
  const p=await loader(t,{presetState:'live',pack:'all',statusHeading:'初次同步'},true);
  assert.equal(label(),'初次同步');
  await act(async()=>state.requests.at(-1).resolve(payload({percent:8,failedFiles:3,totalFiles:12})));
  check(12,'error');cta('retry');
  await act(async()=>state.requests.at(-1).resolve(payload({percent:100,failedFiles:10,totalFiles:40})));
  check(94,'error');cta('retry');
  await act(async()=>state.requests.at(-1).reject(Error('offline')));
  check(4,'error');cta('retry');
  const a=state.requests.at(-1);p.update({pack:'boot'});assert.ok(a.signal.aborted);
  a.onProgress(payload()); await act(async()=>a.resolve(payload()));
  check(4);
  const b=state.requests.at(-1);p.update({pack:'map'});
  await act(async()=>b.reject(Error('aborted')));check(4);
  await act(async()=>state.requests.at(-1).resolve(payload({totalFiles:41, failedFiles:10})));
  check(100,'complete');
  unmount();p.advance(500);
  assert.equal(p.calls('done').length,0);
});

test('a custom loader owns only its active run and cannot overwrite a newer retry or a different destination',async t=>{
  const jobs=[];
  const load=notify=>{const pending=Promise.withResolvers();jobs.push({...pending,notify});return pending.promise;};
  const p=await loader(t,{presetState:'live',customLoader:load});
  check(8);assert.match(label(),/场景资源/);
  act(()=>jobs[0].notify(33.6,'绘制小屋'));check(34);assert.match(copy(),/绘制小屋/);
  act(()=>jobs[0].notify(142,''));check(98);assert.match(copy(),/绘制小屋/);
  p.update({statusHeading:'新地图'});
  jobs[0].notify(72,'旧地图');await act(async()=>jobs[0].reject(Error('old')));check(8);
  p.update({pack:'map'}); await act(async()=>jobs[1].resolve());check(8);
  await act(async()=>jobs[2].reject(Error('transfer')));check(8,'error');
  assert.match(label(),/受阻/);
  cta('retry');check(8);
  await act(async()=>jobs[3].resolve());
  const delayed=[...p.frames.values()][0];
  p.step(180);check(81);
  p.update({pack:'boot'});delayed(360);check(8);
  await act(async()=>jobs[4].resolve());
  p.step(360);check(100,'complete');
  p.update({pack:'map'});p.step(340);
  await act(async()=>jobs[5].resolve());check(100,'complete');
  act(()=>state.changed({reducedMotionActive:true}));
  await act(async()=>jobs[6].resolve());check(100,'complete');
  p.advance(280);assert.equal(p.calls('done').length,1);
});

test('without a canvas host the painted fallback stays available until the player enters',async t=>{
  prepare(t);resetStage();
  const renderer=await import('react-test-renderer');
  const {createElement}=await import('react');
  let scene;
  act(()=>{scene=renderer.create(createElement(LoadingV2,{presetState:'complete',onExit(){},onComplete(){}}));});
  assert.equal(state.stages.length,0);
  assert.equal(scene.root.findAllByProps({className:'v2-ld-instant-ball'}).length,9);
  act(()=>scene.unmount());
});
test('leaving before the automatic fade cancels a custom scene and an early keyboard confirmation', async t=>{
  const p=await loader(t,{presetState:'live',customLoader:async()=>{}},true);
  check(100,'complete');
  assert.equal(key('Enter'),true);
  p.advance(500);
  assert.equal(p.calls('done').length,1);
  p.update({pack:'map'});await flush();
  check(100,'complete');unmount();p.advance(500);
  assert.equal(p.calls('done').length,1);
});
