import { expectRender } from '../rendered.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {act,all,choose,click,copy,element,exists,focus,key,mount,one,prepare,tap,unmount} from './support.mjs';
import { DialogueTheaterV2 as Talk } from '../../../src/v2/overworld/DialogueTheaterV2.tsx';
import { RewardCelebrationV2 as Reward } from '../../../src/v2/overworld/RewardCelebrationV2.tsx';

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
  expectRender(one('#root'), 'fc664560202bd766ae00451a7739e366beb2101900a723b61185cf5fca995bcc', 'trainer-line');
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
  expectRender(one('#root'), '8e77d2f41d1d5f52e7c274b454e923027880a4b5195efcf815334b4dc27c4424', 'two-choices');
  tap('v2-dlg-box');assert.equal(q.calls('exit').length,0);
  focus(element('v2-dlg-action-fight'));assert.equal(key('Enter'),false);
  tap('v2-dlg-action-fight');tap('v2-dlg-action-leave');
  assert.deepEqual(q.calls('fight'),[[]]);assert.deepEqual(q.calls('leave'),[[]]);
  update({npc:{...npc,id:'guide',lines:[]},actions:[],portraitOverridePath:'./assets/npcs/xiaowu.png',reducedMotion:true});
  assert.equal(speech(),npc.quote);
  assert.ok(element('v2-dlg-portrait').src.endsWith('xiaowu.png'));
  assert.equal(element('v2-dlg-speaker').textContent,'莫老师 · 对战宗师');
  expectRender(one('#root'), '7b8d7a6d7e81de4e760230afb973158506c3e268ad1822678440a8c2063b5d59', 'guide-fallback');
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
  unmount();
});
