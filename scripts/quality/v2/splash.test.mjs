import { expectRender } from '../rendered.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {act,all,choose,click,copy,flush,isolate,key,mount,one,prepare,trigger,unmount} from './support.mjs';
import {state,resetStage} from './stage.mjs';
isolate(['../runtime/qualityManager.ts','./splashLiveFx.ts','../../utils/pwaInstall.ts']);
const {SplashV2}=await import('../../../src/v2/onboarding/SplashV2.tsx');
const root=()=>one('[data-v2-screen=splash]');
const info=()=>root().dataset.v2SplashInfo;
const widget=key=>one('[data-v2-splash-widget='+key+']');
function boot(t,initial=null,native=false){
  const q=prepare(t);resetStage();state.killed=0;
  state.install={canNativePrompt:native,guideTitle:'存到桌面',guideTip:'请使用浏览器菜单',guideSteps:['第一步','第二步','第三步']};
  const props={onStart:q.action('start'),onRegister:q.action('register'),onExitToHub:q.action('exit'),initialInfoOpen:initial};
  const update=mount(SplashV2,props);
  return {...q,props,update};
}
test('the opening screens have one primary door and four separate widgets, and Escape closes only the current layer',t=>{
  const p=boot(t);
  assert.equal(info(),'none');
  click(root());assert.equal(info(),'none');
  assert.deepEqual(all('[data-v2-splash-widget]').map(e=>e.ariaLabel),['收藏游戏','桌面图标','注册账号','家长须知','开始游戏']);
  assert.equal(all('canvas').length,3);
  expectRender(one('#root'), '9235a01b8af7f29f39ce5be682d0f1a4d3de43f7e13bd2cca8eeaac27c6a250a', 'cover');
  assert.deepEqual(state.stages[0].slice(0,3),all('canvas'));
  for(const img of all('img'))trigger(img,'error');
  assert.ok(copy().includes('享受健康生活'));
  click(widget('fav'));assert.equal(info(),'fav');assert.equal(widget('fav').ariaPressed,'true');
  assert.deepEqual(all('kbd').map(k=>k.textContent),['Ctrl','D']);
  expectRender(one('#root'), '93f30025ace3449ad706b7ca312cd9ae28f3563e4f0d00502aa55aa675333a8d', 'bookmark');
  click('[role=dialog]');assert.equal(info(),'fav');
  click(widget('fav'));assert.equal(info(),'none');
  click(widget('fav'));choose('我知道了');assert.equal(info(),'none');
  assert.deepEqual(state.motion[0].slice(1),[{opacity:0,y:12,scale:0.94},{opacity:1,y:0,scale:1,duration:0.24,ease:'back.out(1.6)'}]);
  assert.equal(state.killed,2);
  click(widget('parents'));click('.v2-sp-pillar-body');
  expectRender(one('#root'), '84546840803145a2d8863faa73baf76980c3056882c4671f84bfd7e84580f60a', 'parents');
  assert.equal(info(),'parents');click('[data-v2-splash-parents-ok]');assert.equal(info(),'none');
  click(widget('parents'));click('[aria-label="关闭家长须知"]');assert.equal(info(),'none');
  click(widget('parents'));click('[role=dialog]');assert.equal(info(),'none');
  click(widget('desktop'));click('.v2-sp-popover-title');
  expectRender(one('#root'), 'd27d3be81c59a7874688c65989ad6f968940ad37761767b0319944fdfeb5ccb8', 'shortcut');
  assert.equal(info(),'desktop');click(root());assert.equal(info(),'none');
  click(widget('desktop'));choose('关闭桌面图标提示');assert.equal(info(),'none');
  click(widget('fav'));choose('关闭收藏提示');
  click(widget('fav'));key('Escape');assert.equal(info(),'none');assert.equal(p.calls('exit').length,0);
  key('Escape');assert.equal(p.calls('exit').length,1);
  click(widget('register'));assert.equal(p.calls('register').length,1);
  p.update({onRegister:undefined,onExitToHub:undefined,initialInfoOpen:'parents'});
  click(widget('register'));assert.equal(info(),'none');assert.equal(p.calls('start').length,1);
  const orb=widget('start');
  trigger(orb,'pointerover',{pointerType:'mouse'});
  trigger(orb,'pointerout',{pointerType:'mouse'});
  click(orb);assert.equal(p.calls('start').length,2);
  assert.deepEqual(state.selected,[true,false]);assert.equal(state.sparkles.length,2);
  unmount();assert.equal(state.destroyed,1);
});

test('parallax ignores touch, zero-sized and reduced-motion layouts and clamps outside the artwork',t=>{
  boot(t);
  const stage=root();
  let rect={left:10,top:15,width:0,height:300};
  t.mock.method(stage,'getBoundingClientRect',()=>rect);
  const offset=()=>['x','y'].map(k=>stage.style.getPropertyValue('--v2sp-p'+k));
  const move=(x,y,kind='mouse')=>trigger(stage,'pointermove',{clientX:x,clientY:y,pointerType:kind});
  move(280,330);rect={...rect,width:400,height:0};move(45,53);
  rect.height=200;move(280,330,'touch');assert.deepEqual(offset(),['','']);
  move(310,65);assert.deepEqual(offset(),['0.500','-0.500']);
  move(-600,980);assert.deepEqual(offset(),['-1.000','1.000']);
  trigger(stage,'pointerout',{pointerType:'mouse'});assert.deepEqual(offset(),['0','0']);
  act(()=>state.changed({reducedMotionActive:true}));
  move(340,158);assert.deepEqual(offset(),['0','0']);
  click(widget('fav'));assert.equal(state.motion.length,0);
  assert.ok(stage.classList.contains('v2-sp-root--reduced'));
  expectRender(one('#root'), '627e228097f190e507b42b49b36fd661fa6b60edb3e3c7ff1127d8d80778bb5a', 'still-cover');
});

test('installation prompts handle refusal, acceptance and an expired browser prompt without opening external URLs',async t=>{
  const p=boot(t,'desktop',true);
  const files=[],links=[],revoked=[];
  t.mock.method(URL,'createObjectURL',blob=>{files.push(blob);return 'blob:test-file';});
  t.mock.method(URL,'revokeObjectURL',url=>{revoked.push(url);});
  t.mock.method(window.HTMLAnchorElement.prototype,'click',function(){links.push([this.download,this.getAttribute('href')]);});
  assert.deepEqual(all('li').map(a=>a.textContent),['第一步','第二步']);
  expectRender(one('#root'), '63b800e6ed7ac535b93d6136aecb41ce95c6e002266be9a132c9dd3acdfe55f7', 'install-guide');
  state.decision='dismissed';choose('添加到桌面');await flush();assert.equal(files.length,0);
  state.decision='accepted';choose('添加到桌面');await flush();assert.match(copy(),/已添加到桌面/);
  assert.equal(all('li').length,0);
  state.decision='unavailable';choose('添加到桌面');await flush();
  assert.match(copy(),/已保存桌面快捷方式/);
  assert.equal(files[0].type,'application/octet-stream');
  assert.equal(await files[0].text(),'[InternetShortcut]\r\nURL='+location.href+'\r\n');
  assert.deepEqual(links,[['少年精灵王.url','blob:test-file']]);
  p.advance(999);assert.equal(revoked.length,0);p.advance(1);assert.deepEqual(revoked,['blob:test-file']);
  assert.equal(all('body > a').length,0);
  state.install={...state.install,canNativePrompt:false,guideSteps:[]};
  mount(SplashV2,p.props);
  assert.equal(all('li').length,0);
  const win=window;
  try {
    globalThis.window=new Proxy(win,{get(target,prop){return prop==='location'?undefined:Reflect.get(target,prop,target);}});
    choose('保存快捷方式');
  } finally {globalThis.window=win;}
  assert.equal(await files[1].text(),'[InternetShortcut]\r\nURL=https://snjlw.z10.dev/\r\n');
  URL.createObjectURL.mock.mockImplementation(()=>{throw Error('unsupported');});
  choose('保存快捷方式');
  assert.equal(files.length,2);
});

test('Mac and iOS show the command shortcut, missing navigation APIs fall back to Control',t=>{
  const browser=navigator;
  t.after(()=>{globalThis.navigator=browser;});
  globalThis.navigator={platform:'MacIntel',userAgent:'local'};
  const p=boot(t,'fav');
  assert.equal(one('kbd').textContent,'⌘ Cmd');
  globalThis.navigator={userAgent:'iPad'};
  mount(SplashV2,p.props);assert.equal(one('kbd').textContent,'⌘ Cmd');
  globalThis.navigator={};
  mount(SplashV2,p.props);assert.equal(one('kbd').textContent,'Ctrl');
  delete globalThis.navigator;
  mount(SplashV2,p.props);assert.equal(one('kbd').textContent,'Ctrl');
});

test('detached artwork and a missing canvas host cannot start a renderer or access a dead style object',async t=>{
  resetStage();prepare(t);state.install={guideSteps:[]};
  const renderer=await import('react-test-renderer');
  const {createElement}=await import('react');
  for (const missing of [0,1,2]){
    let n=0,instance;
    act(()=>{instance=renderer.create(createElement(SplashV2,{onStart(){}}),{createNodeMock:e=>e.type==='canvas'&&n++!==missing?{}:null});});
    const props=instance.root.findByProps({'data-v2-screen':'splash'}).props;
    props.onPointerMove({pointerType:'mouse'});props.onPointerLeave();
    assert.equal(state.stages.length,0);
    act(()=>instance.unmount());
  }
});
