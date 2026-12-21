import { expectRender } from '../rendered.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {act,all,audio,click,copy,element,flush,isolate,key,mount,one,prepare,tap,trigger,unmount} from './support.mjs';
import {resetStage,state} from './stage.mjs';
import { getSpecies } from '../../../src/data/sprites.ts';
isolate(['./prologuePixi.ts','./starterCeremonyPixi.ts','../runtime/qualityManager.ts']);
const {PrologueV2}=await import('../../../src/v2/ceremony/PrologueV2.tsx');
const {StarterSelectV2}=await import('../../../src/v2/ceremony/StarterSelectV2.tsx');
const opening=()=>one('[data-v2-screen=prologue]');
const scene=()=>+opening().dataset.prologueAct;
const caption=()=>element('v2-prologue-caption').textContent;
const body=()=>one('[data-v2-screen=starter_select]');
const choice=()=>body().dataset.selectedStarter;
const pick=id=>tap('v2-starter-pick-'+id);
const preview=i=>tap('v2-starter-evo-'+i);
const stage=()=>+body().dataset.previewStage;
function setup(t,delay=null){
  const p=prepare(t);resetStage();state.delay=delay;state.celebration=null;
  const bgm=t.mock.method(audio,'playBgm',p.action('music'));
  const props={onComplete:p.action('done'),onStageReady:p.action('stage'),onBackToPrologue:p.action('back'),onConfirmStarter:p.action('confirm')};
  return { ...p,bgm,props };
}
test('three acts run on their own clock, then fade and leave once',async t=>{
  const p=setup(t);
  mount(PrologueV2,p.props);await flush();
  assert.deepEqual(p.calls('stage'),[[{backend:'webgl'}]]);
  assert.deepEqual(p.calls('music'),[['splash',0.45]]);
  assert.equal(scene(),0);assert.match(caption(),/50 年前/);
  expectRender(one('#root'), 'a5e834aa941ecbde593e68662be9b806f0aded1a0e93fd97ca9668d4567bb180', 'prologue-first');
  assert.ok(one('video').muted&&!one('video').loop);
  click('.v2-cer-prologue-header');assert.equal(scene(),0);
  trigger(one('video'),'error');assert.equal(all('video').length,0);
  expectRender(one('#root'), 'a1d23429575595217ea74443d70b4258228a1c91cd311c30dc5508fcdc6d18ee', 'prologue-poster');
  for(const el of all('.v2-cer-bg-img'))trigger(el,'error');
  p.advance(4599);assert.equal(scene(),0);
  p.advance(1);assert.equal(scene(),1);assert.match(caption(),/趣丸岛/);
  expectRender(one('#root'), '75b024cb125581d903e75a8c4185441381445bc6a1045115393a4d6a61f5661c', 'prologue-island');
  p.advance(4600);assert.equal(scene(),2);assert.match(caption(),/冠军/);
  expectRender(one('#root'), '07ff9df173b4c8a4784d2c459a4f51bb8fad5f9409ade860b005475dba3e930f', 'prologue-tournament');
  assert.deepEqual(state.selected,[1,2]);
  p.advance(4600);
  assert.ok(opening().classList.contains('v2-cer-exiting'));
  expectRender(one('#root'), '1bf336736ecd201773e03d4094753cd0f5c97fdb4429ad91a352429dcfd62016', 'prologue-end');
  click(opening());key('Escape');
  p.advance(319);assert.equal(p.calls('done').length,0);
  p.advance(1);assert.equal(p.calls('done').length,1);
  p.advance(20000);assert.equal(p.calls('done').length,1);
  unmount();assert.equal(state.destroyed,1);
});

test('pinned act, reduced motion, manual keys, Skip and early teardown obey the same completion contract',async t=>{
  const p=setup(t);
  const fail=()=>{throw Error('no audio');};
  p.bgm.mock.mockImplementation(fail);
  p.sounds.mock.mockImplementation(fail);
  state.quality={tier:'low',reducedMotionActive:false};
  mount(PrologueV2,{...p.props,pinnedAct:0});await flush();
  assert.equal(all('video').length,0);
  p.advance(5000);assert.equal(scene(),0);
  act(()=>state.changed({tier:'high',reducedMotionActive:true}));
  assert.equal(state.motion.at(-1).reducedMotionActive,true);
  assert.equal(all('video').length,0);
  assert.equal(key('x'),false);assert.equal(key(' '),true);assert.equal(scene(),1);
  assert.equal(key('Enter'),true);assert.equal(scene(),2);
  assert.equal(key('ArrowRight'),true);
  p.advance(320);assert.equal(p.calls('done').length,1);
  mount(PrologueV2,p.props);await flush();
  tap('v2-prologue-skip');assert.ok(opening().classList.contains('v2-cer-exiting'));
  unmount();p.advance(1000);assert.equal(p.calls('done').length,1);
});

const families={
  huoxintu:['huoxintu','huoweitu','huobaotu','yanjingtu'],
  boboxiong:['boboxiong','bonaxiong','liebowang','shuijingxiong'],
  youyalu:['youyalu','nenyelu','huaguanlu','caojingshou'],
};
test('all twelve forms preview their own artwork, changing family clears the preview and never grants an evolution',async t=>{
  const p=setup(t);
  mount(StarterSelectV2,p.props);await flush();
  assert.equal(choice(),'huoxintu');assert.ok(copy().includes('火芯兔') || copy().includes('挑选初始伙伴'));
  expectRender(one('#root'), 'c7e2dc7b95ee2b295ff3152c74067059ed2323a09df4b2b45bd52b7979321a0a', 'starter-begin');
  assert.deepEqual(p.calls('stage'),[[{backend:'webgl'}]]);
  for(const [id,family] of Object.entries(families)){
    pick(id);assert.equal(choice(),id);assert.equal(stage(),0);
    assert.deepEqual(all('.v2-cer-evo-stage-tag').map(e=>e.textContent),['初始','Lv.16','Lv.32','超进化']);
    assert.deepEqual(all('.v2-cer-evo-stage-name').map(e=>e.textContent),family.map(id=>getSpecies(id).name));
    for(const [i,species] of family.entries()){
      preview(i);assert.equal(stage(),i);
      assert.equal(element('v2-starter-evo-'+i).ariaSelected,'true');
      assert.ok(element('v2-starter-pick-'+id).querySelector('img[src*="'+species+'"]'));
    }
    if(id==='huoxintu')expectRender(one('#root'), 'd90bd686067da79c1185eeca98cad2601eefdbf092404cc7150b8e005c08e103', 'fire-mega');
    if(id==='boboxiong')expectRender(one('#root'), '1105c15ab2d2d12c7559f3fe4e09df567a13ce01c04c061aaa9f3ffeca2ad60f', 'water-mega');
    if(id==='youyalu')expectRender(one('#root'), '25e6b9063404b66c5ad12c7f6b79e40d6eec2ddf938005ef8a235be5cfcc2b47', 'grass-mega');
    pick(id);assert.equal(stage(),0);
  }
  assert.equal(p.calls('confirm').length,0);
  assert.deepEqual(state.selected,['boboxiong','youyalu']);
  assert.equal(state.sparkles.length,15);
  act(()=>state.changed({tier:'low',reducedMotionActive:true}));
  assert.equal(state.motion.at(-1).tier,'low');
  for (const img of all('img')) trigger(img,'error');
  tap('v2-starter-back');key('Escape');assert.equal(p.calls('back').length,2);
  unmount();assert.equal(state.destroyed,1);
});

test('a pending pact handles double clicks and rejects family, form or back changes until its actual confirmation returns',async t=>{
  const p=setup(t);
  const fail=()=>{throw Error('blocked');};p.bgm.mock.mockImplementation(fail);p.sounds.mock.mockImplementation(fail);
  const fireworks=Promise.withResolvers(),persist=Promise.withResolvers();
  state.celebration=fireworks.promise;
  const update=mount(StarterSelectV2,{...p.props,trainerName:'雨虹',initialStarter:'youyalu',submitting:false,onConfirmStarter:id=>{
    p.action('sent')(id);
    update({submitting:true});
  }});await flush();
  tap('v2-starter-back');assert.equal(p.calls('back').length,1);
  trigger(element('v2-starter-pick-huoxintu'),'dblclick');assert.equal(state.requests.length,0);
  pick('boboxiong');preview(3);
  const target=element('v2-starter-pick-boboxiong');
  await act(async()=>{target.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));element('v2-starter-confirm').click();});
  assert.deepEqual(state.requests,['boboxiong']);
  expectRender(one('#root'), '012e54d86dac610a2ef59247b59b56d6512ac1d2584797c397ce7c5a65f4f3ea', 'starter-confirm');
  assert.equal(stage(),0);
  pick('youyalu');preview(2);tap('v2-starter-back');key('Escape');
  assert.equal(choice(),'boboxiong');assert.equal(stage(),0);
  assert.equal(p.calls('back').length,1);
  assert.deepEqual(p.calls('sent'),[]);
  await act(async()=>fireworks.resolve());
  assert.deepEqual(p.calls('sent'),[['boboxiong']]);
  trigger(target,'dblclick');assert.deepEqual(state.requests,['boboxiong']);
  update({submitting:false});
  assert.ok(!element('v2-starter-confirm').disabled);
  pick('huoxintu');assert.equal(choice(),'huoxintu');
});

test('a cold renderer uses the brief fallback and both stages dispose a controller arriving after unmount', async t=>{
  const delayed=Promise.withResolvers();
  const p=setup(t,delayed.promise);
  mount(StarterSelectV2,p.props);
  await act(async()=>{tap('v2-starter-confirm');});
  assert.deepEqual(p.calls('confirm'),[['huoxintu']]);
  unmount();mount(PrologueV2,p.props);unmount();
  await act(async()=>delayed.resolve());
  assert.equal(state.destroyed,2);
});

test('previews without browser host nodes have no side effects on a GPU', async t=>{
  const p=setup(t);
  const renderer=await import('react-test-renderer');
  const {createElement}=await import('react');
  for(const Type of [StarterSelectV2,PrologueV2]){
    let mounted;
    act(()=>{mounted=renderer.create(createElement(Type,p.props));});
    assert.equal(state.stages.length,0);
    act(()=>mounted.unmount());
  }
});
