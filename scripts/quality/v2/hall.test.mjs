import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError } from '../../../src/engine/api.ts';
import { SERVERS } from '../../../src/data/world.ts';
import {
  act, all, choose, click, copy, element, exists, flush, focus, hover, input, isolate,
  key, mount, one, prepare, press, selector, tap, trigger, unmount,
} from './support.mjs';
import { resetStage, state } from './stage.mjs';
isolate(['../../engine/api.ts','./onboardingHallPixi.ts','../runtime/qualityManager.ts']);
const { AuthHallV2 } = await import('../../../src/v2/onboarding/AuthHallV2.tsx');
const { ServerSelectV2 } = await import('../../../src/v2/onboarding/ServerSelectV2.tsx');
const { CharSelectV2, buildDemoCharSlots } = await import('../../../src/v2/onboarding/CharSelectV2.tsx');
const chrome = await import('../../../src/v2/onboarding/OnboardingChrome.tsx');
const remembered = 'snjlw_v2_remembered_account';
const auth = key => 'v2-auth-' + key;
const char = key => 'v2-char-' + key;
const secret = 'p'.repeat(8);
const profile = { user:{ id:42, username:'test-guest' }, slots:[null,null,null] };

function open(t, mode='login', patch={}) {
  resetStage();
  const q=prepare(t);
  const props={mode,draftUsername:'',onDraftUsernameChange:q.action('draft'),onSwitchMode:q.action('mode'),
    onAuthSuccess:q.action('accepted'),onBackToSplash:q.action('back'),onGuestContinue:q.action('guest'),
    onStageReady:q.action('ready'), ...patch};
  const update=mount(AuthHallV2,props);
  return {...q, update};
}
test('the hall restores the login name, routes guest and registration actions and preserves only the chosen name', async t => {
  localStorage.setItem(remembered,'旅人-1');
  const q=open(t);
  assert.deepEqual(q.calls('draft'),[['旅人-1']]);
  assert.deepEqual(q.calls('ready'),[[{backend:'canvas'}]]);
  tap(auth('submit')); assert.equal(element(auth('error')).textContent,'⚠ 请输入你的账号或趣丸号。');
  assert.ok(document.activeElement===element(auth('username')));
  input(element(auth('username')),'user-2');
  assert.deepEqual(q.calls('draft').at(-1),['user-2']);
  q.update({draftUsername:'  user-2  '});
  tap(auth('submit'));assert.match(copy(),/密码至少需要 6 位/);
  input(element(auth('password')),secret);
  choose('显示密码');assert.equal(element(auth('password')).type,'text');
  choose('隐藏密码');assert.equal(element(auth('password')).type,'password');
  const pending=Promise.withResolvers();
  state.reply=()=>pending.promise;
  tap(auth('submit'));
  assert.ok(element(auth('username')).disabled);
  assert.ok(trigger(one('form'),'submit'));
  assert.equal(state.requests.length,1);
  assert.equal(state.requests[0][0],'login');
  assert.equal(state.requests[0][1].identifier,'user-2');
  await act(async()=>pending.resolve(profile));
  assert.deepEqual(q.calls('accepted'),[[profile]]);
  assert.equal(localStorage.getItem(remembered),'user-2');
  click('input[type=checkbox]');
  q.sounds.mock.mockImplementation(()=>{throw Error('audio blocked');});
  await press(auth('submit'));
  assert.equal(localStorage.getItem(remembered),null);
  tap(auth('guest'));tap(auth('go-register'));tap(auth('back'));key('Escape');
  assert.deepEqual(q.calls('guest'),[[]]);
  assert.deepEqual(q.calls('mode'),[['register']]);
  assert.equal(q.calls('back').length,2);
  q.update({mode:'register'});
  key('Escape');tap(auth('back'));
  assert.deepEqual(q.calls('mode').slice(-2),[['login'],['login']]);
});

test('registration checks both passwords and either assigns a number or sends a bounded numeric preference', async t=>{
  const q=open(t,'register',{initialError:'不可用'});
  assert.equal(element(auth('error')).textContent,'⚠ 不可用');
  tap(auth('submit'));assert.match(copy(),/2 至 20/);
  q.update({draftUsername:'新旅人'});
  input(element(auth('password')),secret); tap(auth('submit'));
  assert.match(copy(),/两次输入的密码不一致/);
  input(element(auth('confirm')),secret);
  choose('显示密码'); assert.equal(element(auth('confirm')).type,'text');
  tap(auth('toggle-qid'));
  const preferred=element(auth('qid'));
  input(preferred,'A12-4');tap(auth('submit'));
  assert.match(copy(),/5~9 位纯数字/);
  assert.equal(state.requests.length,0);
  input(preferred,'A1234567_890');
  assert.equal(preferred.value,'123456789');
  state.reply=async()=>profile;
  await press(auth('submit'));
  assert.equal(state.requests[0][1].preferredQuwanId,'123456789');
  assert.equal(state.requests[0][1].username,'新旅人');
  assert.equal(localStorage.getItem(remembered),'新旅人');
  input(preferred,'');
  q.sounds.mock.mockImplementation(()=>{throw Error('denied');});
  t.mock.method(Storage.prototype,'setItem',()=>{throw Error('full');});
  await press(auth('submit'));
  assert.equal(state.requests[1][1].preferredQuwanId,undefined);
  assert.equal(q.calls('accepted').length,2);
  q.update({mode:'login'});assert.equal(exists(auth('qid')),false);
  assert.equal(element(auth('password')).type,'password');
});

test('service errors explain whether a name, a number, connectivity or a retry window needs attention',async t=>{
  t.mock.method(Storage.prototype,'getItem',()=>{throw Error('denied');});
  const q=open(t);
  assert.equal(q.calls('draft').length,0);
  q.update({draftUsername:'测试员'});
  input(element(auth('password')),secret);
  const failure=async(error,expected)=>{
    state.reply=async()=>{throw error;};
    await press(auth('submit'));
    assert.ok(element(auth('error')).textContent.includes(expected),expected);
    assert.equal(element(auth('submit')).disabled,false);
  };
  for(const [code,token,retryAfterSec] of [
    ['INVALID_CREDENTIALS','账号或密码不正确'],['USERNAME_TAKEN','账号已被注册'],
    ['ACCOUNT_EXISTS','账号已被注册'],['QUWAN_ID_TAKEN','趣丸号已被占用'],
    ['RATE_LIMITED','请 5 秒后再试',5],['RATE_LIMITED','请稍后再试'],['NETWORK_ERROR','连不上服务器'],
    ['OTHER','原始提示'],
  ])await failure(new ApiError({code,status:400,message:'原始提示',retryAfterSec}),token);
  await failure(new ApiError({code:'OTHER',message:'',status:400}),'登录失败');
  await failure(new Error('lost'),'登录时出现异常');
  q.update({mode:'register'});input(element(auth('confirm')),secret);
  await failure(new ApiError({code:'OTHER',message:'',status:400}),'注册失败');
  await failure(new Error('lost'),'注册时出现异常');
  assert.equal(q.calls('accepted').length,0);
});

test('channel heat follows the live thresholds, including zero and missing counts, and quick entry follows focus',async t=>{
  resetStage();
  const q=prepare(t);
  const stats=[NaN,-1,0,1,5,6,23,24,59,60];
  const ready=Promise.withResolvers();
  state.reply=()=>ready.promise;
  const config={onSelectAndEnter:q.action('enter'),onBackToCharSelect:q.action('back'),trainerName:'夏风'};
  mount(ServerSelectV2,config);
  const rows=()=>all('[role=option]');
  assert.equal(rows().length,SERVERS.length);
  assert.ok(element('v2-server-0004').ariaSelected==='true');
  const heat=i=>Number(rows()[i].querySelector('[aria-label^=当前热度]').ariaLabel.match(/\d+/)[0]);
  for(let p=0;p<stats.length;p+=SERVERS.length){
    const current=stats.slice(p,p+SERVERS.length);
    const channels=current.map((onlineCount,i)=>({code:SERVERS[i].code,onlineCount}));
    if(!p)await act(async()=>ready.resolve({channels,totalOnline:123}));
    else {state.reply=async()=>({channels,totalOnline:123});mount(ServerSelectV2,config);await flush();}
    current.forEach((value,i)=>assert.equal(heat(i),value>=60?4:value>=24?3:value>=6?2:SERVERS[i].stars));
  }
  hover(rows()[1]);tap('v2-server-quick-enter');
  assert.deepEqual(q.calls('enter').at(-1),[SERVERS[1]]);
  focus(rows()[2]);tap('v2-server-quick-enter');
  assert.deepEqual(q.calls('enter').at(-1),[SERVERS[2]]);
  q.sounds.mock.mockImplementation(()=>{throw Error('no audio');});
  click(rows()[0]);assert.deepEqual(q.calls('enter').at(-1),[SERVERS[0]]);
  tap('v2-server-back');key('Escape');assert.equal(q.calls('back').length,2);
  state.reply=async()=>{throw Error('offline');};
  mount(ServerSelectV2,{...config,initialServerCode:'gone',playerGender:'girl',trainerName:undefined});
  await flush(); assert.equal(rows()[0].ariaSelected,'true');
  assert.equal(heat(0),SERVERS[0].stars);
  const delayed=Promise.withResolvers();
  state.reply=()=>delayed.promise;
  mount(ServerSelectV2,config);unmount();await act(async()=>delayed.resolve({channels:[],totalOnline:1}));
  assert.equal(rows().length,0);
});

async function characters(t, patch={}) {
  resetStage();
  const q=prepare(t);
  const slots=buildDemoCharSlots();
  const props={accountLabel:'本地账号',slots,onEnterSlot:q.action('enter'),onCreateTrainer:q.action('create'),
    onDeleteSlotLocal:q.action('delete'),onSwitchAccount:q.action('switch'),onRetryLoad:q.action('retry'),
    onStageReady:q.action('stage'),...patch};
  const update=mount(CharSelectV2,props);
  await flush();
  return {...q,slots:props.slots,update};
}
const pedestal=n=>element(char('slot-'+n));
const enter=n=>click(pedestal(n).querySelector('button'));
const remove=n=>tap(char('delete-'+n));

test('occupied slots enter the displayed trainer and an empty slot creates only a validated name',async t=>{
  const q=await characters(t);
  const [a,b]=q.slots;
  assert.deepEqual(q.calls('stage'),[[{backend:'canvas'}]]);
  assert.equal(element(char('account-tag')).textContent,'本地账号');
  assert.equal(one('[role=option][aria-selected=true]').parentElement.dataset.testid,char('slot-0'));
  trigger(one('.v2-ob-bg'),'error');
  trigger(one('.v2-ob-actor-img'),'error');
  trigger(one('.v2-ob-pet-ring-sprite'),'error');
  act(()=>state.changed({reducedMotionActive:true}));
  assert.equal(state.motion.at(-1).reducedMotionActive,true);
  hover(pedestal(1));assert.ok(element(char('enter-cta')).textContent.includes(b.playerName));
  hover(pedestal(1));
  assert.deepEqual(state.sparkles,[1]);
  tap(char('enter-cta'));
  focus(pedestal(0).querySelector('button'));enter(0);
  assert.deepEqual(q.calls('enter'),[[b],[a]]);
  enter(2);
  assert.ok(exists(char('create-modal')));
  click(element(char('create-modal')));
  tap(char('create-confirm'));
  assert.match(copy(),/2~10 个字/);
  choose('随机'); const field=element(char('create-name'));
  assert.ok(field.value.length>1);
  tap(char('gender-f'));choose('随机');
  assert.ok(field.value.length>1);
  input(field,'字'.repeat(11));tap(char('create-confirm'));assert.equal(q.calls('create').length,0);
  tap(char('gender-m')); tap(char('gender-f'));
  input(field,'  晴蓝  ');tap(char('create-confirm'));
  assert.deepEqual(q.calls('create'),[[{slotIndex:2,playerName:'晴蓝',gender:'F'}]]);
  assert.equal(exists(char('create-modal')),false);
  hover(pedestal(2));tap(char('create-cta'));tap(char('create-close'));assert.ok(!exists(char('create-modal')));
  enter(2);click('.v2-ob-modal-backdrop');assert.ok(!exists(char('create-modal')));
  enter(2);key('Escape');assert.equal(q.calls('switch').length,0);
  key('Escape');assert.equal(q.calls('switch').length,1);
  unmount();
  assert.equal(state.destroyed,1);
});

test('roster retries and missing party previews preserve usable selection even when the audio context fails', async t=>{
  const q=await characters(t,{slots:[null,null,null]});
  assert.ok(one('[aria-label="三大初始伙伴"]'));
  q.sounds.mock.mockImplementation(()=>{throw Error('muted');});
  tap(char('create-cta'));input(element(char('create-name')),'老友');tap(char('create-confirm'));
  assert.equal(q.calls('create')[0][0].slotIndex,0);
  const [old]=buildDemoCharSlots();
  q.update({slots:[{...old,partyPreview:undefined,starterId:'',mapId:'retired'},null,null]});
  assert.match(copy(),/源深镇/);
  tap(char('enter-cta')); assert.equal(q.calls('enter').length,1);
  remove(0);tap(char('delete-cancel'));
  tap(char('switch-account'));
  q.update({loadingSlots:true}); assert.ok(exists(char('loading')));
  assert.equal(exists(char('enter-cta')), false);
  assert.equal(all('.v2-ob-pedestal-trigger').length, 0);
  q.update({loadingSlots:false,loadError:'离线'}); assert.ok(exists(char('error')));
  choose('重新读取角色'); assert.equal(q.calls('retry').length,1);
  q.update({onRetryLoad:undefined}); choose('返回登录');assert.equal(q.calls('switch').length,2);
  q.update({loadError:null,slots:[{...old,partyPreview:[],starterId:'boboxiong'},null,null]});
  assert.ok(exists(char('enter-cta')));
});

test('deletion waits for a server receipt tied to the original slot, and closing or cancelling never deletes a role',async t=>{
  const q=await characters(t,{authenticated:true});
  remove(0);click(element(char('delete-modal')));choose('关闭删除确认');
  remove(0);click('.v2-ob-modal-backdrop');
  remove(0);key('Escape');
  assert.equal(state.requests.length,0);
  const pending=Promise.withResolvers();state.reply=()=>pending.promise;
  remove(0);
  const confirm = element(char('delete-confirm'));
  act(()=>{ confirm.click(); confirm.click(); });
  assert.ok(element(char('delete-confirm')).disabled);
  key('Escape');click('.v2-ob-modal-backdrop');
  assert.ok(exists(char('delete-modal')));
  assert.deepEqual(state.requests,[['delete',0,q.slots[0]]]);
  await act(async()=>pending.resolve({ok:true}));
  assert.deepEqual(q.calls('delete'),[[0]]);
  assert.ok(!exists(char('delete-modal')));
  q.update({authenticated:false,onDeleteSlotLocal:undefined});
  remove(0);await press(char('delete-confirm'));
  assert.equal(state.requests.length,1);
});

test('a server rejection keeps the deletion dialog open and distinguishes refresh from retry',async t=>{
  const q=await characters(t,{authenticated:true});
  for (const err of [Error('offline'),new ApiError({status:400,code:'INVALID_SLOT',message:'状态变化'}),new ApiError({status:412,code:'SLOT_RETIRED',message:'换角色了'})]) {
    state.reply=async()=>{throw err;};
    remove(0);await press(char('delete-confirm'));
    assert.ok(exists(char('delete-modal')));
    assert.ok(copy().includes(err.status ? err.message : '删除角色失败'));
    assert.equal(exists(char('refresh')),err.status===412);
    if (err.status===412) {
      const win=globalThis.window;
      let reloaded=0;
      try {
        globalThis.window=new Proxy(win,{get(target,prop){return prop==='location'?{reload(){reloaded++;}}:Reflect.get(target,prop,target);}});
        tap(char('refresh'));
        assert.equal(reloaded,1);
      } finally { globalThis.window=win; }
    }
    tap(char('delete-cancel'));
  }
  assert.equal(q.calls('delete').length,0);
});
test('a renderer returned after the player leaves is disposed without becoming the active hall',async t=>{
  resetStage();prepare(t);
  const pending=Promise.withResolvers();state.delay=pending.promise;
  const ref={current:null};
  mount(chrome.OnboardingHallShell,{screenId:'login',heading:'测试',hallControllerRef:ref});
  unmount();
  await act(async()=>pending.resolve());
  assert.equal(ref.current,null);assert.equal(state.destroyed,1);
});

test('first launch with no stored name, field blur and alternate button layouts keep the screen usable',async t=>{
  const q=open(t);
  assert.equal(q.calls('draft').length,0);
  const update=mount(chrome.SculptedInput,{id:'nickname',label:'昵称',value:'小岛',onChange:q.action('input')});
  const field=one('#nickname');
  focus(field);assert.ok(one('.v2-ob-input-shell.is-focused'));
  act(()=>field.blur());
  assert.equal(all('.v2-ob-input-shell.is-focused').length,0);
  assert.ok(one('.v2-ob-field--card'));
  update({error:true,disabled:true});
  assert.ok(one('.v2-ob-input-shell.is-disabled.is-error'));
  const resize=mount(chrome.SunnyOrbButton,{label:'继续',onClick:q.action('go'),size:'pact'});
  click('.v2-ob-orb-cta--pact');
  resize({size:'sm',disabled:true,subLabel:'只读'});
  assert.ok(one('.v2-ob-orb-cta--sm').disabled);
  click('.v2-ob-orb-cta--sm');
  assert.equal(one('.v2-ob-orb-cta-sub').textContent,'只读');
  assert.equal(q.calls('go').length,1);
});

test('a fourth untrusted roster entry cannot become the selected slot',async t=>{
  const [entry]=buildDemoCharSlots();
  await characters(t,{slots:[null,null,null,entry]});
  assert.equal(pedestal(0).classList.contains('is-selected'),true);
  assert.ok(exists(char('create-cta')));
});

test('a missing native host does not attach a Pixi renderer',async t=>{
  resetStage();prepare(t);
  const TestRenderer=await import('react-test-renderer');
  const {createElement}=await import('react');
  let scene;
  act(()=>{scene=TestRenderer.create(createElement(chrome.OnboardingHallShell,{screenId:'login',heading:'大厅'}));});
  assert.equal(scene.root.findByProps({'aria-label':'大厅'}).props['data-v2-screen'],'login');
  assert.equal(state.stages.length,0);
  act(()=>scene.unmount());
});
