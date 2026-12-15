import { expectRender } from '../rendered.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {act,all,choose,click,copy,element,exists,focus,key,mount,one,prepare,tap,unmount} from './support.mjs';
import { DialogueTheaterV2 as Talk } from '../../../src/v2/overworld/DialogueTheaterV2.tsx';
import { RewardCelebrationV2 as Reward } from '../../../src/v2/overworld/RewardCelebrationV2.tsx';
import { V2SystemGuards as Guard } from '../../../src/v2/system/V2SystemGuards.tsx';

const npc={id:'teacher',name:'莫老师',npcKey:'mo',title:'《 对战宗师 》',quote:'开始训练吗？'};
const speech=()=>element('v2-dlg-text').textContent;
const story=[
  {speaker:'阿青',speakerTitle:'< 旅人 >',npcKey:'player',text:'今天一起冒险吧',mood:'happy'},
  {speaker:'旁白',npcKey:'narrator',text:'天晴了',mood:'quiet'},
  {speaker:'小武',npcKey:'xiaowu',text:'出发',mood:'excited'},
];
test('speaker, reaction, partial reveal and final choice follow the active dialogue rather than the previous speaker',t=>{
  const q=prepare(t);
  const actions=[{id:'fight',primary:true,label:'切磋',onSelect:q.action('fight')},{id:'leave',label:'回家',onSelect:q.action('leave')}];
  const update=mount(Talk,{npc:{...npc,lines:story},playerGender:'girl',followSpeciesId:'boboxiong',
    reducedMotion:false,actions,onClose:q.action('exit')});
  assert.equal(speech(),'');assert.match(element('v2-dlg-speaker').textContent,/阿青 · 旅人/);
  assert.ok(one('.v2-dlg-emote--left').src.endsWith('emote_sparkle.png'));
  expectRender(one('#root'), 'c77654395413ed3255f9601ea79704eba8220ca5f0b66ea0a9711c05f7f51887', 'trainer-line');
  q.advance(21);assert.equal(speech(),'');
  q.advance(1);assert.equal(speech(),'今天');
  assert.equal(key('Enter'),true);assert.equal(speech(),story[0].text);
  key('x');assert.equal(speech(),story[0].text);
  tap('v2-dlg-box');q.advance(44);assert.equal(speech(),story[1].text);
  assert.equal(all('.v2-dlg-emote').length,0);
  assert.equal(key(' '),true);
  assert.ok(one('.v2-dlg-emote--right').src.endsWith('emote_exclaim.png'));
  assert.equal(exists('v2-dlg-choices'),false);
  q.advance(22);assert.equal(speech(),'出发');
  assert.equal(element('v2-dlg-box').getAttribute('aria-disabled'),'true');
  expectRender(one('#root'), 'b3343ed8d87dbee3bb69d7f3c647efd84756fa2642c27272497a681ea682153d', 'two-choices');
  tap('v2-dlg-box');assert.equal(q.calls('exit').length,0);
  focus(element('v2-dlg-action-fight'));assert.equal(key('Enter'),false);
  tap('v2-dlg-action-fight');tap('v2-dlg-action-leave');
  assert.deepEqual(q.calls('fight'),[[]]);assert.deepEqual(q.calls('leave'),[[]]);
  update({npc:{...npc,id:'guide',lines:[]},actions:[],portraitOverridePath:'./assets/npcs/xiaowu.png',reducedMotion:true});
  assert.equal(speech(),npc.quote);
  assert.ok(element('v2-dlg-portrait').src.endsWith('xiaowu.png'));
  assert.equal(element('v2-dlg-speaker').textContent,'莫老师 · 对战宗师');
  expectRender(one('#root'), '86f7fa9647d899b26ff5f9a9c41785ce0d8d55666815bc59b2f407bfd316a5c2', 'guide-fallback');
  tap('v2-dlg-box');key('Escape');tap('v2-dlg-close');assert.equal(q.calls('exit').length,3);
});
test('the fallback quote and a single reply remain available in a quiet web view',t=>{
  const q=prepare(t);
  q.sounds.mock.mockImplementation(()=>{throw Error('silent');});
  const update=mount(Talk,{npc:{...npc,title:'',lines:undefined},actions:[],reducedMotion:true,onClose:q.action('close')});
  assert.equal(element('v2-dlg-speaker').textContent,'莫老师');
  assert.ok(element('v2-dlg-player').src.endsWith('trainer_boy_v2.png'));
  update({npc:{...npc,lines:[{speaker:'',text:'好',mood:'shy'}]},actions:[{id:'ok',label:'好的',onSelect:q.action('ok')}]});
  assert.equal(element('v2-dlg-speaker').textContent,'莫老师 · 对战宗师');
  tap('v2-dlg-action-ok');tap('v2-dlg-close');tap('v2-dlg-box');
  assert.equal(q.calls('close').length,2);
  assert.equal(q.calls('ok').length,1);
});

const prizes=['pearl','stamp','heal','gift','egg','sprite','item','badge'].map((kind,i)=>({kind,amountText:'+'+(i+1),label:kind}));
test('reward buttons keep receiving and choosing another destination separate',t=>{
  const q=prepare(t);
  const reward={heading:'每日签到',items:prizes};
  const update=mount(Reward,{reward,reducedMotion:false,onDismiss:q.action('take')});
  assert.deepEqual(all('.v2-rwd-amount').map(b=>b.textContent),prizes.map(p=>p.amountText));
  assert.equal(all('.v2-rwd-stamp').length,5);
  assert.equal(all('.v2-rwd-stamp--done').length,1);
  expectRender(one('#root'), '0fe3c202c492bdd90a651a2f8072b4a954afb53a31269220abedb52eec3231d9', 'rewards-all-kinds');
  click('.v2-rwd-card');assert.equal(q.calls('take').length,0);
  tap('v2-reward-confirm');tap('v2-reward-close');key('Escape');click('.v2-rwd-backdrop');
  assert.equal(q.calls('take').length,4);
  q.sounds.mock.mockImplementation(()=>{throw Error('silent');});
  const alternate={label:'去小屋',onSelect:q.action('next')};
  update({reward:{...reward,heading:'踏上旅程',subtitle:'先选伙伴',items:[{...prizes[5],iconPath:'./assets/sprites/youyalu.png',shinyFilter:'saturate(2)'}]},
    secondaryAction:alternate,primaryLabel:'进入城镇',reducedMotion:true});
  assert.equal(all('.v2-rwd-stamp').length,0);
  assert.equal(one('img[src$="youyalu.png"]').style.filter,'saturate(2)');
  expectRender(one('#root'), 'b8e4448e4448911b55c115501dfce9ef916bedf6a3d89dfe0121c651ffcb53cd', 'reward-alternate');
  tap('v2-reward-secondary');key('Escape');choose('进入城镇');
  update({secondaryAction:{...alternate,testId:'rest'}});tap('rest');
  assert.equal(q.calls('next').length,3);assert.equal(q.calls('take').length,5);
});

test('offline and reconnect notices, invitations, guards and rewards have mutually exclusive actions', t=>{
  const q=prepare(t);
  const duelInvite={fromNickname:'旧友',onAccept:q.action('fight'),onDismiss:q.action('later')};
  const update=mount(Guard,{guard:{kind:'none'},offlineMessage:'网络断了',lazyLoadingLabel:'等待远端',duelInvite});
  assert.ok(copy().includes('网络断了'));assert.ok(!copy().includes('前往对战'));
  update({onRetryOnline:q.action('retry')});choose('重试连接');
  update({offlineMessage:null});assert.ok(copy().includes('旧友'));choose('前往对战');
  update({duelInvite:{...duelInvite,roomCode:'R522'}});assert.match(copy(),/房号 R522/);
  expectRender(one('#root'), '2ad7a86dd1b57c6276a6fdfd3bb93f18c391cf658e65724fbf3dc922764b8766', 'room-invitation');
  choose('忽略约战邀请');
  assert.equal(q.calls('retry').length,1);assert.equal(q.calls('fight').length,1);assert.equal(q.calls('later').length,1);
  update({duelInvite:undefined,lazyLoadingLabel:undefined,guard:{kind:'role_changed',message:'请重新选择角色'}});
  assert.ok(copy().includes('请重新选择角色'));
  const win=window;
  try{
    globalThis.window=new Proxy(win,{get(target,prop){return prop==='location'?{reload:q.action('refresh')}:Reflect.get(target,prop,target);}});
    tap('v2-save-reload');
  }finally{globalThis.window=win;}
  assert.equal(q.calls('refresh').length,1);
  update({guard:{kind:'sync_conflict',onUseServer:q.action('latest')}});
  assert.ok(copy().includes('另一处有新的冒险进度'));
  key('Escape');assert.equal(q.calls('latest').length,0);
  update({guard:{kind:'sync_conflict',onUseServer:q.action('latest'),onExportBackup:q.action('backup')}});
  expectRender(one('#root'), '6608c0cbc2caaaef035038f11112cbb88fc18796bdc7c1b79d3bd1f213b71bc9', 'save-conflict');
  choose('下载本页副本');tap('v2-save-reload');
  assert.equal(q.calls('latest').length,1);assert.equal(q.calls('backup').length,1);
  const kicked={kind:'session_kicked',onReconnect:q.action('connect'),onBackLogin:q.action('login')};
  update({guard:kicked});assert.match(copy(),/避免双端/);
  expectRender(one('#root'), '33ffe026b5e4c68f4018e3b4160a8823298a4d85530da373eddadcc899118a54', 'session-warning');
  update({guard:{...kicked,reason:'另一窗口登录'}});assert.match(copy(),/另一窗口登录/);
  choose('返回登录页');choose('在此处重新接管');assert.equal(q.calls('login').length,1);assert.equal(q.calls('connect').length,1);
  const upgrade={kind:'mandatory_update',onReload:q.action('update')};
  update({guard:upgrade});assert.ok(copy().includes('新版本'));
  update({guard:{...upgrade,serverBuildId:'0.1.3'}});assert.match(copy(),/0\.1\.3/);
  expectRender(one('#root'), 'b30b3291a5f2c084dcc187b32f36b0b7a80715050a91d44fadba034fc4a1ef9a', 'update-guard');
  choose('立即刷新');assert.equal(q.calls('update').length,1);
  update({guard:{kind:'reward_celebration',title:'来自伙伴的礼物',
    items:[{label:'信'},{label:'徽章',count:1},{label:'水晶',count:3}],onDismiss:q.action('done')}});
  assert.match(copy(),/信 · 徽章 · 水晶 ×3/);
  click('.v2-guard-title');assert.equal(q.calls('done').length,0);
  click('[role=dialog]');key('Escape');choose('收下（ESC）');
  assert.equal(q.calls('done').length,3);
  unmount();
});
