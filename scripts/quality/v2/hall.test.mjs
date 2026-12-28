import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError } from '../../../src/engine/api.ts';
import { SERVERS } from '../../../src/data/world.ts';
import {
  act, all, audio, choose, click, copy, element, exists, flush, focus, input, isolate,
  key, mount, one, prepare, press, tap, trigger, unmount,
} from './support.mjs';
import { resetStage, state } from './stage.mjs';
isolate(['../../engine/api.ts','./onboardingHallPixi.ts','../runtime/qualityManager.ts']);
const { AuthHallV2 } = await import('../../../src/v2/onboarding/AuthHallV2.tsx');
const { ServerSelectV2 } = await import('../../../src/v2/onboarding/ServerSelectV2.tsx');
const { CharSelectV2, TrainerRegistration } = await import('../../../src/v2/onboarding/CharSelectV2.tsx');
const chrome = await import('../../../src/v2/onboarding/OnboardingChrome.tsx');
const auth = k => 'v2-auth-' + k;
const char = k => 'v2-char-' + k;
const secret = 'p'.repeat(8);
const profile = { user:{ id:42, username:'test-guest' }, slots:[null,null,null] };

function demoSlots() {
  return [
    {
      slotIndex: 0, playerName: '星焰', gender: 'M', starterId: 'huoxintu',
      badgeCount: 3, pearls: 4200, mapId: 'yuanshen', serverName: '源深镇',
      followUid: 'p0', partyPreview: [{ uid: 'p0', speciesId: 'huoxintu', level: 18, isShiny: false }],
    },
    {
      slotIndex: 1, playerName: '露露', gender: 'F', starterId: 'boboxiong',
      badgeCount: 1, pearls: 1250, mapId: 'shanbei', serverName: '扇贝镇',
      followUid: 'p1', partyPreview: [{ uid: 'p1', speciesId: 'boboxiong', level: 12, isShiny: false }],
    },
    null,
  ];
}

function open(t, mode='login', patch={}) {
  resetStage();
  const q=prepare(t);
  const props={mode,draftUsername:'',onDraftUsernameChange:q.action('draft'),onSwitchMode:q.action('mode'),
    onAuthSuccess:q.action('accepted'),onBackToSplash:q.action('back'),onGuestContinue:q.action('guest'),
    onStageReady:q.action('ready'), ...patch};
  const update=mount(AuthHallV2,props);
  return {...q, update};
}

test('the hall validates login, tracks remember flag, routes guest/register actions and locks double submits', async t => {
  const q=open(t);
  await flush();
  assert.deepEqual(q.calls('ready'),[[{backend:'canvas'}]]);
  tap(auth('submit')); assert.equal(element(auth('error')).textContent,'请输入你的账号或趣丸号。');
  assert.ok(document.activeElement===element(auth('username')));
  input(element(auth('username')),'user-2');
  assert.deepEqual(q.calls('draft').at(-1),['user-2']);
  q.update({draftUsername:'  user-2  '});
  tap(auth('submit'));assert.match(copy(),/密码长度需为 6~128/);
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
  assert.deepEqual(q.calls('accepted'),[[profile,true]]);
  click('input[type=checkbox]');
  q.sounds.mock.mockImplementation(()=>{throw Error('audio blocked');});
  await press(auth('submit'));
  assert.deepEqual(q.calls('accepted').at(-1),[profile,false]);
  tap(auth('guest'));tap(auth('go-register'));tap(auth('back'));key('Escape');
  assert.equal(q.calls('guest').length,1);
  assert.deepEqual(q.calls('mode'),[['register']]);
  assert.equal(q.calls('back').length,2);
  q.update({mode:'register'});
  key('Escape');tap(auth('back'));
  assert.deepEqual(q.calls('mode').slice(-2),[['login'],['login']]);
});

test('registration checks both passwords and either assigns a number or sends a bounded 8-digit preference', async t=>{
  const q=open(t,'register',{initialError:'不可用'});
  assert.equal(element(auth('error')).textContent,'不可用');
  tap(auth('submit'));assert.match(copy(),/2|账号/);
  q.update({draftUsername:'新旅人'});
  input(element(auth('password')),secret); tap(auth('submit'));
  assert.match(copy(),/两次输入的密码不一致/);
  input(element(auth('confirm')),secret);
  choose('显示密码'); assert.equal(element(auth('confirm')).type,'text');
  tap(auth('toggle-qid'));
  const preferred=element(auth('qid'));
  input(preferred,'01234567');tap(auth('submit'));
  assert.match(copy(),/8 位数字/);
  assert.equal(state.requests.length,0);
  input(preferred,'A1234567_890');
  assert.equal(preferred.value,'12345678');
  state.reply=async()=>profile;
  await press(auth('submit'));
  assert.equal(state.requests[0][1].preferredQuwanId,'12345678');
  assert.equal(state.requests[0][1].username,'新旅人');
  assert.deepEqual(q.calls('accepted')[0],[profile,true]);
  input(preferred,'');
  q.sounds.mock.mockImplementation(()=>{throw Error('denied');});
  await press(auth('submit'));
  assert.equal(state.requests[1][1].preferredQuwanId,undefined);
  assert.equal(q.calls('accepted').length,2);
  q.update({mode:'login'});assert.equal(exists(auth('qid')),false);
  assert.equal(element(auth('password')).type,'password');
});

test('service errors explain whether a name, a number, connectivity or a retry window needs attention',async t=>{
  const q=open(t);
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
  q.update({mode:'register'});
  input(element(auth('password')),secret);
  input(element(auth('confirm')),secret);
  await failure(new ApiError({code:'OTHER',message:'',status:400}),'注册失败');
  await failure(new Error('lost'),'注册时出现异常');
  assert.equal(q.calls('accepted').length,0);
});

test('channel heat follows the live thresholds, including zero and missing counts, and quick entry follows focus or jump code',async t=>{
  resetStage();
  const q=prepare(t);
  const stats=[NaN,-1,0,1,5,6,23,24,59,60];
  const ready=Promise.withResolvers();
  state.reply=()=>ready.promise;
  const config={
    rowClassName:'srv-row',quickLabel:'快速进入','aria-label':'快速进入',
    onSelectAndEnter:q.action('enter'),onBackToCharSelect:q.action('back'),trainerName:'夏风',
  };
  mount(ServerSelectV2,config);
  const rows=()=>all('[role=option]');
  assert.equal(rows().length,SERVERS.length);
  assert.ok(element('v2-server-0001').ariaSelected==='true');
  const heat=i=>Number(rows()[i].querySelector('[aria-label^=当前热度]').ariaLabel.match(/\d+/)[0]);
  for(let p=0;p<stats.length;p+=SERVERS.length){
    const current=stats.slice(p,p+SERVERS.length);
    const channels=current.map((onlineCount,i)=>({code:SERVERS[i].code,onlineCount}));
    if(!p)await act(async()=>ready.resolve({channels,totalOnline:123}));
    else {state.reply=async()=>({channels,totalOnline:123});mount(ServerSelectV2,config);await flush();}
    current.forEach((value,i)=>assert.equal(heat(i),!Number.isFinite(value)?SERVERS[i].stars:value>=60?4:value>=24?3:value>=6?2:1));
  }
  focus(rows()[2]);tap('v2-server-quick-enter');
  assert.deepEqual(q.calls('enter').at(-1),[SERVERS[2]]);
  mount(ServerSelectV2,config);await flush();
  input(one('#v2-jump-code'),'99');
  trigger(one('form.v2-ob-jump'),'submit');
  assert.match(copy(),/请输入 1 到 8/);
  input(one('#v2-jump-code'),'2');
  trigger(one('form.v2-ob-jump'),'submit');
  assert.deepEqual(q.calls('enter').at(-1),[SERVERS[1]]);
  mount(ServerSelectV2,config);await flush();
  q.sounds.mock.mockImplementation(()=>{throw Error('no audio');});
  tap('v2-server-back');key('Escape');assert.equal(q.calls('back').length,2);
  click(rows()[0]);assert.deepEqual(q.calls('enter').at(-1),[SERVERS[0]]);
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
  const slots=patch.slots ?? demoSlots();
  const props={
    accountLabel:'本地账号',quwanId:'12345678',slots,authenticated:true,loadingSlots:false,preferredSlot:null,
    resolveCostume:(g)=>`./assets/v2/onboarding/trainer_${g==='girl'?'girl':'boy'}_v2.png`,
    onEnterSlot:q.action('enter'),onCreateNew:q.action('create'),
    onDeleteSlot:q.action('delete'),onSwitchAccount:q.action('switch'),onBack:q.action('back'),
    onStageReady:q.action('stage'),...patch,
  };
  const update=mount(CharSelectV2,props);
  await flush();
  return {...q,slots:props.slots,update};
}
const pedestal=n=>element(char('slot-'+n));
const clickSlot=n=>click(pedestal(n).querySelector('button'));
const remove=n=>tap(char('delete-'+n));

test('occupied slots focus and enter the selected trainer while empty slots dispatch creation and TrainerRegistration validates drafts',async t=>{
  const q=await characters(t);
  const [a,b]=q.slots;
  assert.deepEqual(q.calls('stage'),[[{backend:'canvas'}]]);
  assert.match(element(char('account-tag')).textContent,/本地账号/);
  assert.equal(one('[role=option][aria-selected=true]').parentElement.dataset.testid,char('slot-0'));
  trigger(one('.v2-ob-bg'),'error');
  trigger(one('.v2-ob-actor-img'),'error');
  trigger(one('.v2-ob-pet-ring-sprite'),'error');
  act(()=>state.changed({reducedMotionActive:true}));
  assert.equal(state.motion.at(-1).reducedMotionActive,true);
  clickSlot(1);
  assert.deepEqual(state.sparkles,[1]);
  await press(char('enter-cta'));
  assert.deepEqual(q.calls('enter'),[[b]]);
  clickSlot(0);
  await press(char('enter-cta'));
  assert.deepEqual(q.calls('enter'),[[b],[a]]);
  clickSlot(2);
  assert.deepEqual(q.calls('create'),[[2]]);
  key('Escape');assert.equal(q.calls('back').length,1);
  unmount();
  assert.equal(state.destroyed,1);
});

test('the ribbon reads a long server name without changing roles or triggering an account action', async t => {
  const slots = demoSlots();
  const serverName = '0008 ' + 'Ｗ风i星3'.repeat(7);
  const pearls = 1_000_000_154;
  slots[0].pearls = 999_999_999;
  slots[1] = {
    ...slots[1], serverName, pearls, badgeCount: 13,
    partyPreview: Array.from({ length: 6 }, (_, i) => ({
      ...slots[1].partyPreview[0], uid: 'p' + i, level: 100 - i,
    })),
  };
  const q = await characters(t, { slots });
  const second = pedestal(1).querySelector('button');
  focus(second);
  key('ArrowUp', {}, second);
  const details = one('.v2-ob-party-info[aria-haspopup="dialog"]');
  assert.equal(document.activeElement, details);
  assert.equal(one('.v2-ob-party-stats').textContent, '13 徽章 · 10亿 珍珠');
  assert.equal(one('.v2-ob-party-server-name').textContent, serverName);
  assert.equal(all('.v2-ob-pet-lv').length, 4);
  assert.ok(details.ariaLabel.includes(pearls.toLocaleString()));
  click(details);
  const dialog = one('[role=dialog]');
  assert.ok(dialog.textContent.includes(serverName));
  assert.ok(dialog.textContent.includes(pearls.toLocaleString()));
  assert.ok(dialog.contains(document.activeElement));
  key('Escape');
  assert.equal(all('[role=dialog]').length, 0);
  assert.equal(document.activeElement, details);
  assert.equal(second.ariaSelected, 'true');
  clickSlot(0);
  assert.equal(one('.v2-ob-party-server-name').textContent, slots[0].serverName);
  assert.ok(one('.v2-ob-party-stats').textContent.includes(slots[0].pearls.toLocaleString()));
  click('.v2-ob-party-server-name');
  assert.ok(!one('[role=dialog]').textContent.includes(serverName));
  choose('关闭所在区服');
  focus(pedestal(2).querySelector('button'));
  assert.equal(all('.v2-ob-party-server-name').length, 0);
  for (const action of ['enter', 'delete', 'create', 'switch', 'back']) assert.deepEqual(q.calls(action), []);
});

test('only the selected pedestal receives Tab after reading the second or third role', async t => {
  const slots = demoSlots();
  slots[2] = { ...slots[0], slotIndex: 2, playerName: '晴空', serverName: 'Ｗ'.repeat(40) };
  const q = await characters(t, { slots });
  const option = i => pedestal(i).querySelector('button');
  for (const i of [1, 2]) {
    focus(option(i));
    key('ArrowUp', {}, option(i));
    const info = document.activeElement;
    click(info);
    const close = one('[role=dialog] button');
    assert.equal(key('Enter', { repeat: true }, close), true);
    assert.ok(document.activeElement === close);
    key('Escape');
    assert.ok(document.activeElement === info);
    assert.deepEqual(all('[role=option]').map(b => b.tabIndex), [0, 1, 2].map(n => n === i ? 0 : -1));
    key('ArrowDown', {}, info);
    assert.ok(document.activeElement === option(i));
    assert.equal(option(i).ariaSelected, 'true');
  }
  key('ArrowLeft', {}, option(2));
  assert.ok(document.activeElement === option(1));
  key('ArrowRight', {}, option(1));
  assert.ok(document.activeElement === option(2));
  for (const action of ['enter', 'delete', 'create', 'switch', 'back']) assert.deepEqual(q.calls(action), []);
});

test('empty slots stay reachable by arrow keys without creating a role on focus or key repeat', async t => {
  const q = await characters(t, { slots: [null, demoSlots()[1], null] });
  const option = i => pedestal(i).querySelector('button');
  focus(option(1));
  key('ArrowRight', {}, option(1));
  assert.ok(document.activeElement === option(2));
  assert.equal(all('.v2-ob-party-details').length, 0);
  assert.equal(key('Enter', { repeat: true }, option(2)), true);
  key('ArrowUp', {}, option(2));
  assert.ok(document.activeElement === option(2));
  key('ArrowLeft', {}, option(2));
  assert.ok(document.activeElement === option(1));
  assert.equal(one('.v2-ob-party-trainer').textContent, q.slots[1].playerName);
  assert.deepEqual(q.calls('create'), []);
  clickSlot(0);
  assert.deepEqual(q.calls('create'), [[0]]);
});

test('pointer focus does not move an empty slot before click and only leaving the roster resets scroll', async t => {
  const shell = one('main');
  shell.className = 'viewport-shell';
  const q = await characters(t, { slots: [null, demoSlots()[1], null] });
  shell.scrollTop = 49;
  const empty = pedestal(2).querySelector('button');
  if (!trigger(empty, 'mousedown', { button: 0 })) focus(empty);
  assert.equal(one('.v2-ob-party-trainer').textContent, q.slots[1].playerName);
  assert.equal(shell.scrollTop, 49);
  click(empty);
  assert.ok(document.activeElement === empty);
  assert.deepEqual(q.calls('create'), [[2]]);
  unmount();
  assert.equal(shell.scrollTop, 0);
});

test('the unscaled server shortcut uses the same detail reader and retries the artwork on reconnect', async t => {
  one('main').className = 'viewport-shell';
  one('#root').className = 'stage-scaler';
  const q = await characters(t);
  const shortcut = one('.viewport-shell > .v2-ob-phone-server');
  assert.equal(shortcut.closest('.stage-scaler'), null);
  assert.equal(shortcut.textContent, '查看区服');
  assert.equal(shortcut.tabIndex, -1);
  click(shortcut);
  const frame = one('[data-modal=char_server]');
  const body = frame.querySelector('[data-modal-body]');
  Object.defineProperties(body, { clientHeight: { value: 80 }, scrollHeight: { value: 160 } });
  key('PageDown', {}, document.activeElement);
  assert.equal(body.scrollTop, 80);
  key('PageUp', {}, document.activeElement);
  assert.equal(body.scrollTop, 0);
  const art = frame.querySelector('button img');
  assert.equal(art.hasAttribute('data-reader-ready'), false);
  assert.ok(frame.textContent.includes(q.slots[0].serverName));
  act(() => window.dispatchEvent(new Event('online')));
  const replacement = one('[data-modal=char_server] button img');
  assert.ok(replacement !== art);
  trigger(replacement, 'load');
  assert.equal(replacement.hasAttribute('data-reader-ready'), true);
  choose('关闭所在区服');
  assert.ok(document.activeElement === one('.v2-ob-party-details'));
  focus(pedestal(2).querySelector('button'));
  assert.equal(all('.v2-ob-phone-server').length, 0);
  for (const action of ['enter', 'delete', 'create', 'switch', 'back']) assert.deepEqual(q.calls(action), []);
});

test('TrainerRegistration validates drafts, randomizes names, toggles gender and handles dismissal',async t=>{
  resetStage();
  const r=prepare(t);
  mount(TrainerRegistration,{draft:{playerName:'',gender:'M'},onRegister:r.action('register'),onBack:r.action('back')});
  assert.ok(exists(char('create-modal')));
  tap(char('create-confirm'));
  assert.match(copy(),/1~12 个字/);
  choose('随机'); const field=element(char('create-name'));
  assert.ok(field.value.length>=1);
  tap(char('gender-f'));choose('随机');
  assert.ok(field.value.length>=1);
  input(field,'字'.repeat(13));tap(char('create-confirm'));assert.equal(r.calls('register').length,0);
  tap(char('gender-m')); tap(char('gender-f'));
  input(field,'  晴蓝  ');tap(char('create-confirm'));
  assert.deepEqual(r.calls('register'),[[{playerName:'晴蓝',gender:'F'}]]);
  tap(char('create-close'));click('.v2-ob-modal-backdrop');key('Escape');
  assert.equal(r.calls('back').length,3);
});

test('empty roster invites starter creation, missing previews fall back safely, and load errors offer retry', async t=>{
  const q=await characters(t,{slots:[null,null,null]});
  assert.ok(one('[aria-label="三大初始伙伴"]'));
  tap(char('create-cta'));
  assert.deepEqual(q.calls('create'),[[0]]);
  const [old]=demoSlots();
  let failOnce=true;
  q.update({
    slots:[{...old,partyPreview:undefined,starterId:'',mapId:'retired'},null,null],
    onEnterSlot:async(slot)=>{
      q.action('enter')(slot);
      if(failOnce){failOnce=false;throw new ApiError({status:503,code:'UNAVAILABLE',message:'离线'});}
    },
  });
  assert.match(copy(),/源深镇/);
  await press(char('enter-cta'));
  assert.ok(exists(char('error')));
  assert.match(copy(),/离线/);
  await act(async()=>choose('重新读取角色'));
  assert.equal(q.calls('enter').length,2);
  assert.equal(exists(char('error')),false);
  q.update({loadingSlots:true}); assert.ok(exists(char('loading')));
  assert.equal(exists(char('enter-cta')), false);
  assert.equal(all('.v2-ob-pedestal-trigger').length, 0);
  q.update({loadingSlots:false,slots:[{...old,partyPreview:[],starterId:'boboxiong'},null,null]});
  assert.ok(exists(char('enter-cta')));
  await press(char('switch-account'));
  assert.equal(q.calls('switch').length,1);
});

test('deletion waits for confirmation callback, blocks dismissal while busy, and keeps dialog open on rejection',async t=>{
  let deleteImpl=async()=>{};
  const q=await characters(t,{authenticated:true,onDeleteSlot:async(slot)=>{q.action('delete')(slot);return deleteImpl(slot);}});
  remove(0);click(element(char('delete-modal')));choose('关闭删除确认');
  remove(0);click('.v2-ob-modal-backdrop');
  remove(0);key('Escape');
  assert.equal(q.calls('delete').length,0);
  const pending=Promise.withResolvers();
  deleteImpl=()=>pending.promise;
  remove(0);
  const confirm = element(char('delete-confirm'));
  act(()=>{ confirm.click(); confirm.click(); });
  assert.ok(element(char('delete-confirm')).disabled);
  key('Escape');click('.v2-ob-modal-backdrop');
  assert.ok(exists(char('delete-modal')));
  assert.equal(q.calls('delete').length,1);
  // App removes the slot when deletion succeeds
  q.update({slots:[null,q.slots[1],null]});
  await act(async()=>pending.resolve());
  assert.ok(!exists(char('delete-modal')));
});

test('server rejection keeps deletion dialog open and distinguishes 412 refresh from retry',async t=>{
  let deleteImpl=async()=>{};
  const q2=await characters(t,{authenticated:true,onDeleteSlot:async(slot)=>deleteImpl(slot)});
  for (const err of [Error('offline'),new ApiError({status:400,code:'INVALID_SLOT',message:'状态变化'}),new ApiError({status:412,code:'SLOT_RETIRED',message:'换角色了'})]) {
    deleteImpl=async()=>{throw err;};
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

test('field blur, alternate button layouts, fourth untrusted slot, and missing native host remain safe',async t=>{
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
  const [entry]=demoSlots();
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

test('onboarding screens share a reactive mute control with persistence and cross-screen sync', async t => {
  const MUTE_KEY = 'snjlw_audio_muted_v1';
  t.after(() => {
    audio.setMuted(false);
    localStorage.removeItem(MUTE_KEY);
  });
  audio.setMuted(false);
  localStorage.removeItem(MUTE_KEY);

  // 1. AuthHallV2 (login) renders unmuted button, clicking mutes and persists
  const q = open(t, 'login');
  await flush();
  const muteBtn = () => element('v2-ob-mute-toggle');
  const muteIcon = () => muteBtn().querySelector('img');
  const muteTip = () => one('.v2-ob-mute-tip');
  assert.equal(muteBtn().ariaLabel, '静音');
  assert.equal(muteBtn().ariaPressed, 'false');
  assert.equal(muteTip().textContent, '静音');
  assert.match(muteIcon().src, /icon_sound_on\.png$/);
  trigger(muteIcon(), 'error');

  tap('v2-ob-mute-toggle');
  assert.equal(audio.isMuted(), true);
  assert.equal(localStorage.getItem(MUTE_KEY), '1');
  assert.equal(muteBtn().ariaLabel, '开启声音');
  assert.equal(muteBtn().ariaPressed, 'true');
  assert.equal(muteTip().textContent, '开启声音');
  assert.match(muteIcon().src, /icon_sound_muted\.png$/);

  // 2. Switching to register keeps the muted state in lockstep
  q.update({ mode: 'register' });
  assert.equal(muteBtn().ariaPressed, 'true');
  assert.equal(muteBtn().ariaLabel, '开启声音');

  // 3. Mounting CharSelectV2 inherits persisted/live muted state and syncs on external audio.setMuted
  mount(CharSelectV2, {
    accountLabel: '本地账号', quwanId: '12345678', slots: demoSlots(),
    authenticated: true, loadingSlots: false, preferredSlot: null,
    resolveCostume: (g) => `./assets/v2/onboarding/trainer_${g === 'girl' ? 'girl' : 'boy'}_v2.png`,
    onEnterSlot: q.action('enter'), onCreateNew: q.action('create'),
    onDeleteSlot: q.action('delete'), onSwitchAccount: q.action('switch'), onBack: q.action('charBack'),
  });
  await flush();
  assert.equal(muteBtn().ariaPressed, 'true');
  assert.equal(muteBtn().ariaLabel, '开启声音');
  act(() => { audio.setMuted(false); });
  assert.equal(muteBtn().ariaPressed, 'false');
  assert.equal(muteBtn().ariaLabel, '静音');
  assert.equal(localStorage.getItem(MUTE_KEY), '0');

  // 4. ServerSelectV2 toggles mute and unmute cleanly (including when playSfx throws on unmute)
  state.reply = async () => ({ channels: [], totalOnline: 0 });
  mount(ServerSelectV2, {
    rowClassName: 'srv-row', quickLabel: '快速进入', 'aria-label': '快速进入',
    onSelectAndEnter: q.action('srvEnter'), onBackToCharSelect: q.action('srvBack'),
  });
  await flush();
  assert.equal(muteBtn().ariaPressed, 'false');
  tap('v2-ob-mute-toggle');
  assert.equal(audio.isMuted(), true);
  assert.equal(muteBtn().ariaPressed, 'true');
  q.sounds.mock.mockImplementation(() => { throw Error('audio blocked'); });
  tap('v2-ob-mute-toggle');
  assert.equal(audio.isMuted(), false);
  assert.equal(muteBtn().ariaPressed, 'false');

  // 5. TrainerRegistration renders mute toggle and clicking it never dismisses the modal
  mount(TrainerRegistration, {
    draft: { playerName: '', gender: 'M' },
    onRegister: q.action('regDone'),
    onBack: q.action('regBack'),
  });
  assert.equal(muteBtn().ariaPressed, 'false');
  tap('v2-ob-mute-toggle');
  assert.equal(audio.isMuted(), true);
  assert.equal(muteBtn().ariaPressed, 'true');
  assert.equal(q.calls('regBack').length, 0);
  assert.ok(exists(char('create-modal')));
});
