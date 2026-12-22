import {test} from 'node:test';
import assert from 'node:assert/strict';
import {act,all,audio,copy,element,exists,flush,isolate,mount,one,prepare,tap,trigger,unmount} from './support.mjs';
import {resetStage,state} from './stage.mjs';
isolate(['../runtime/qualityManager.ts','./loadingPixi.ts']);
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
    const lit=pct>=100?9:Math.floor(pct*9/100);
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
  state.delay=delay;
  const p=prepare(t);
  const props={
    percent:0,heading:'唤醒精灵世界',metaText:'',
    onStageReady:p.action('ready'),...opts,
  };
  const update=mount(LoadingV2,props);
  await flush();
  return {...p,update,stage:state.stages[0]};
}

test('loading stage syncs controlled progress, companion starlight interactions, tips and reduced motion',async t=>{
  const p=await loader(t,{subtitle:'初始化资源',metaText:'0/10'});
  assert.deepEqual([p.stage.initialPercent,p.stage.initialStatus],[0,'loading']);
  assert.deepEqual(p.calls('ready'),[[{backend:'webgl'}]]);
  assert.equal(all('.v2-ld-instant-ball').length,0,'webgl stage hides instant fallback');
  check(0);
  trigger(one('img'),'error');
  assert.equal(label(),'唤醒精灵世界');
  assert.match(copy(),/初始化资源/);
  assert.match(copy(),/0\/10/);
  const first=tip();
  cta('tip');assert.notEqual(tip(),first);
  assert.match(tip(),/彩虹光环/);
  cta('tip');assert.match(tip(),/温泉/);
  act(()=>p.stage.onInteract({kind:'orb',starCount:1}));
  assert.match(copy(),/✦ ×1/);
  act(()=>p.stage.onInteract({kind:'companion',companionName:'露露',starCount:5}));
  assert.match(copy(),/露露 为充能注入了星光/);
  p.advance(1000);
  p.sounds.mock.mockImplementation(()=>{throw Error('muted');});
  act(()=>p.stage.onInteract({kind:'companion',companionName:'点点',starCount:8}));
  p.advance(1799);assert.match(copy(),/点点 为充能/);
  p.advance(1);assert.doesNotMatch(copy(),/注入了星光/);
  p.update({percent:55,heading:'装载地图',metaText:'6/10'});
  check(55);assert.equal(label(),'装载地图');
  assert.deepEqual(state.motion.at(-1),[55,'loading']);
  p.update({percent:200,heading:'准备就绪'});
  check(100,'complete');
  assert.deepEqual(state.motion.at(-1),[200,'complete']);
  p.update({percent:-5,heading:'重置'});
  check(0,'loading');
  act(()=>state.changed({reducedMotionActive:true}));
  assert.ok(stage().classList.contains('is-reduced-motion'));
  unmount();assert.equal(state.destroyed,1);
});

test('error recovery actions hide tips, render sweat emote and wire retry/continue callbacks',async t=>{
  const hold=Promise.withResolvers();
  const onRetry=()=>retries++;
  const onContinue=()=>skips++;
  let retries=0,skips=0;
  const p=await loader(t,{percent:56,heading:'资源同步卡壳',onRetry,onContinueAnyway:onContinue},false,hold.promise);
  // While Pixi mount is pending, 9-ball instant fallback stays visible
  check(56,'error');
  assert.equal(all('.v2-ld-instant-ball').length,9);
  assert.equal(exists('v2-loading-tip'),false);
  assert.ok(one('.v2-ld-error-sweat'));
  cta('retry');assert.equal(retries,1);
  cta('skip');assert.equal(skips,1);
  // Unmounting before stalled renderer resolves disposes the renderer cleanly
  unmount();
  await act(async()=>hold.resolve());
  assert.equal(state.destroyed,1);
});

test('without a canvas host the painted 9-ball fallback renders all balls safely',async t=>{
  prepare(t);resetStage();
  const renderer=await import('react-test-renderer');
  const {createElement}=await import('react');
  let scene;
  act(()=>{scene=renderer.create(createElement(LoadingV2,{percent:100,heading:'完成',metaText:''}));});
  assert.equal(state.stages.length,0);
  assert.equal(scene.root.findAllByProps({className:'v2-ld-instant-ball'}).length,9);
  act(()=>scene.unmount());
});

test('loading stage exposes reactive mute toggle synced with audio engine', async t => {
  t.after(() => { audio.setMuted(false); });
  audio.setMuted(false);
  await loader(t, { percent: 42, heading: '准备小岛' });
  const btn = () => element('v2-loading-mute-toggle');
  assert.equal(btn().ariaLabel, '静音');
  assert.equal(btn().ariaPressed, 'false');
  tap('v2-loading-mute-toggle');
  assert.equal(audio.isMuted(), true);
  assert.equal(btn().ariaLabel, '开启声音');
  assert.equal(btn().ariaPressed, 'true');
  act(() => { audio.setMuted(false); });
  assert.equal(btn().ariaPressed, 'false');
});
