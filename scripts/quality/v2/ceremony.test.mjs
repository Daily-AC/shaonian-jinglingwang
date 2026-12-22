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
  expectRender(one('#root'), '9640e209ca24923ef0330d4598651f34db20d640ad5881500f84387706af493b', 'prologue-first');
  assert.ok(one('video').muted&&!one('video').loop);
  click('.v2-cer-prologue-header');assert.equal(scene(),0);
  trigger(one('video'),'error');assert.equal(all('video').length,0);
  expectRender(one('#root'), '602d25ba59dbbd237565f8cd191ce95e94af3d23188eae188b2891ee43bcc323', 'prologue-poster');
  for(const el of all('.v2-cer-bg-img'))trigger(el,'error');
  p.advance(4599);assert.equal(scene(),0);
  p.advance(1);assert.equal(scene(),1);assert.match(caption(),/趣丸岛/);
  expectRender(one('#root'), '09f1ef4a9026bd3061f2f659520f53e2b8dee4eee92659da577d1e047a726f27', 'prologue-island');
  p.advance(4600);assert.equal(scene(),2);assert.match(caption(),/冠军/);
  expectRender(one('#root'), '347edf5f246484fa618d13771da71af42a5e4c92ff4c22291dbb13ae97ee0868', 'prologue-tournament');
  assert.deepEqual(state.selected,[1,2]);
  p.advance(4600);
  assert.ok(opening().classList.contains('v2-cer-exiting'));
  expectRender(one('#root'), '32a23d6e40df5e6c0e0430de575a6966ff7fccbacc24b9b004eecf296577e4c0', 'prologue-end');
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
  expectRender(one('#root'), '3e14ab6099ff6374c9cc820fb2cad83cfc1e5c80140e4c52c2984681bdc64fe5', 'starter-begin');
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
    if(id==='huoxintu')expectRender(one('#root'), '50ad8cd630aa86e2531417cd62fa5d52eee7a6f5cb9eae0b81645f51c70f4a0e', 'fire-mega');
    if(id==='boboxiong')expectRender(one('#root'), '12e27948021697a3c2cc44158be42d613324cab7d58b6a4379e2318bd51c9f76', 'water-mega');
    if(id==='youyalu')expectRender(one('#root'), '0dcb2534fffee0c3fa2b49ad3f247b9cee522731f4e20424ea643275b51152e2', 'grass-mega');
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
  expectRender(one('#root'), '25b2d6993ab9be7a3e77ea0f9ebe8f28bd44e3cd96b8d9c137a4fd3a375b99a4', 'starter-confirm');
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

test('prologue and starter ceremony share reactive mute toggles without advancing or interrupting flow', async t => {
  t.after(() => { audio.setMuted(false); });
  audio.setMuted(false);
  const p = setup(t);
  mount(PrologueV2, { ...p.props, pinnedAct: 0 });
  await flush();
  const proBtn = () => element('v2-prologue-mute-toggle');
  assert.equal(proBtn().ariaLabel, '静音');
  assert.equal(proBtn().ariaPressed, 'false');
  tap('v2-prologue-mute-toggle');
  assert.equal(audio.isMuted(), true);
  assert.equal(proBtn().ariaLabel, '开启声音');
  assert.equal(proBtn().ariaPressed, 'true');
  assert.equal(scene(), 0, 'toggling mute must not advance prologue act');
  assert.equal(p.calls('done').length, 0);

  unmount();
  mount(StarterSelectV2, { ...p.props, trainerName: '夏风', serverName: '0001 源深镇', submitting: false });
  await flush();
  const stBtn = () => element('v2-starter-mute-toggle');
  assert.equal(stBtn().ariaPressed, 'true');
  assert.equal(stBtn().ariaLabel, '开启声音');
  tap('v2-starter-mute-toggle');
  assert.equal(audio.isMuted(), false);
  assert.equal(stBtn().ariaPressed, 'false');
  assert.equal(p.calls('confirm').length, 0);
});
