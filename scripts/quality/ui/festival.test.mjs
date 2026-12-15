import test from 'node:test';
import assert from 'node:assert/strict';
import { act, all, click, clock, key, label, mount, one, unmount } from '../dom.mjs';
import { Festival } from '../../../src/features/lantern/Festival.tsx';
import { audio } from '../../../src/engine/audio.ts';
import { selectSlotForEffects, clearSlotEffects } from '../../../src/engine/slotEffects.ts';

const hero={uid:'first',speciesId:'huoxintu',hp:20,crownGrade:3};
const pet={uid:'second',speciesId:'youyalu',hp:15,crownGrade:2};
const sheep={uid:'friend',speciesId:'dianmiemie',hp:20,caughtMap:'春雷市 · 风铃街'};
const grown={...sheep,uid:'old',speciesId:'jingdianlingyang'};
const empty={slotIndex:0,createdAt:'a',quwanId:'trainer',mapId:'route11',party:[hero,pet],storage:[],
  stamina:8,items:{ball_normal:2},followUid:'first',caughtSpecies:['huoxintu','youyalu'],flags:{}};
const known={songs:[3,3,3],watch:2,companions:['huoxintu','dianmiemie']};
const fill=(book=known,patch={})=>({...empty,...patch,flags:{windchimeFestival:JSON.stringify(book)}});
const receive=(data={})=>({first:true,stars:3,best:3,newPortrait:true,...data});
const stage=()=>one('.lf-world').dataset.lanternView;
const tap=text=>click(label(text));
const flush=()=>act(async()=>{await Promise.resolve();});
const hit=n=>click('[data-lamp="'+n+'"]');
const summary=()=>one('.lf-complete p').textContent;
const next=async what=>{tap(what);await flush();};
const menu=()=>all('.lf-menu button').map(b=>b.textContent.trim());

async function concert(t,save=empty){
  const chimes=[],sound=[],events=[],entries=[],requests=[];
  const tick=clock(t);
  const state={reduced:true,result:receive(),hold:null,fail:false};
  t.mock.method(Math,'random',()=>0.5);
  t.mock.method(audio,'playChime',tone=>chimes.push(tone));
  t.mock.method(audio,'playSfx',note=>sound.push(note));
  t.mock.method(HTMLCanvasElement.prototype,'getContext',()=>({clearRect:()=>{}}));
  const old=[globalThis.Image,globalThis.requestAnimationFrame,globalThis.cancelAnimationFrame,window.matchMedia];
  globalThis.Image=class {set src(value){queueMicrotask(()=>this.onload?.());}};
  globalThis.requestAnimationFrame=()=>41;
  globalThis.cancelAnimationFrame=()=>{};
  window.matchMedia=query=>({ matches:state.reduced,media:query });
  await selectSlotForEffects(0,Promise.resolve({slotIndex:0,version:10}));
  t.after(()=>{
    unmount();clearSlotEffects();
    [globalThis.Image,globalThis.requestAnimationFrame,globalThis.cancelAnimationFrame,window.matchMedia]=old;
  });
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    const body=JSON.parse(options.body);
    if(url==='/api/lantern/room'){
      entries.push(body);
      return Response.json({ok:true,room:null});
    }
    assert.equal(url,'/api/actions/festival/play');
    assert.equal(options.method,'POST');
    requests.push(body);
    return Response.json({result:state.result});
  });
  const bridge={enabled:true,run:async fn=>{
    const receipt=await fn({slotIndex:0,expectedVersion:10});
    if(state.hold)await state.hold;
    return state.fail?null:receipt;
  }};
  const props={save,version:10,muted:true,canTravel:false,bridge,onSessionError:error=>events.push(error.status),
    onMeet:guest=>events.push(guest.speciesId),onClose:()=>events.push('close'),onToggleMute:()=>events.push('mute')};
  const view=mount(Festival,props);
  await flush();
  const update=async patch=>{view(patch);await flush();};
  const play=async(street=0,trigger='点亮风铃街')=>{
    tap(trigger);
    assert.equal(stage(),'echo');
    for(let round=0;round<3;round++){
      const n=(street===2?3:2)+round;
      const start=chimes.length;
      tick(600+700*n);
      const heard=chimes.slice(start);
      assert.equal(heard.length,n);
      const answer=street===2?heard.map(i=>2-i):street===1?heard.toReversed():heard;
      for(const lamp of answer)hit(lamp);
      assert.equal(one('.lf-phrase').dataset.phase,'next');
      tick(870);
    }
    await flush();
  };
  const guard=async (win=true)=>{
    assert.equal(stage(),'watch');
    for(let i=0;i<(win?3:5);i++){
      const wind=Number(one('[data-guard=true]').dataset.lamp);
      hit(win?(wind+1)%3:wind);
      tick(590);
    }
    await flush();
  };
  return { tick,update,requests,events,sound,chimes,state,entries,play,guard,props };
}

test('first visit explains each lamp, lets the trainer change a buddy without swapping the team, and keeps locked destinations locked',async t=>{
  const q=await concert(t);
  assert.equal(stage(),'street');assert.equal(one('[role=dialog]').getAttribute('aria-label'),'春雷灯会');
  assert.equal(one('.lf-title h2').textContent,'春雷市停电了');
  assert.equal(one('.lf-title span').textContent,'风铃街　跟着回声敲');
  assert.equal(one('.lf-dusk').dataset.dark,'true');
  assert.match(one('.lf-setting').style.backgroundImage,/festival-night.webp/);
  assert.ok(one('.lf-invitation').textContent.includes('把街上的灯吹灭了'));
  assert.deepEqual(menu(),['双人守灯','点亮风铃街','换个搭档']);
  assert.equal(all('.lf-streets').length,0);
  for (const [i,pose] of [0,3,2].entries()){
    hit(i);assert.equal(one('.lf-cloud').dataset.pose,String(pose));
    assert.equal(one('[data-bright=true]').dataset.lamp,String(i));
  }
  assert.deepEqual(q.chimes,[0,1,2]);
  tap('打开声音');await q.update({muted:false});tap('关闭声音');
  tap('换个搭档');
  assert.equal(one('.lf-pick h2').textContent,'今晚带谁去逛灯会？');
  assert.equal(one('.lf-pick-grid [aria-pressed=true] b').textContent,'火芯兔');
  assert.deepEqual(all('.lf-pick-grid button span').map(e=>e.textContent),['第一次来','第一次来']);
  assert.match(one('.lf-pick p').textContent,/出场顺序不会变/);
  tap('先不换');
  tap('火芯兔');tap('收起');
  assert.equal(all('.lf-pick').length,0);
  tap('火芯兔');click(all('.lf-pick-grid button')[1]);
  assert.equal(one('.lf-player .lf-label').textContent,'幼芽鹿');
  assert.equal(q.sound.at(-1),'click');
  assert.equal(empty.party[0],hero);
  tap('灯会手册');
  assert.equal(stage(),'album');
  assert.match(one('.lf-footprints').textContent,/不同种类/);
  assert.match(one('.lf-book-bottom').textContent,/点亮摘星台/);
  assert.equal(all('.lf-pages button').length,3);
  assert.equal(all('.lf-pages button[aria-disabled=true]').length,2);
  assert.ok(all('.lf-pages button')[1].textContent.includes('先点亮风铃街'));
  click(all('.lf-pages button')[2]);assert.equal(stage(),'album');
  click(all('.lf-pages button')[0]);assert.equal(stage(),'street');
  assert.equal(q.sound.at(-1),'pageFlip');
  tap('风铃谱');assert.equal(stage(),'score');key('Escape');assert.equal(stage(),'street');
  await next('双人守灯');assert.equal(stage(),'duet');
  assert.deepEqual(q.entries,[{action:'sync',slotIndex:0}]);
  tap('换搭档');assert.equal(all('.lf-pick').length,1);key('Escape');
  tap('暂离');assert.equal(stage(),'street');
  tap('回到岛上');
  assert.deepEqual(q.events,['mute','mute','close']);
});

test('all streets unlock with a saved receipt, and replaying changes the tune instead of awarding another sheep',async t=>{
  const q=await concert(t);
  q.state.reduced=false;
  q.state.result=receive({joined:'party'});
  tap('换个搭档');click(all('.lf-pick-grid button')[1]);
  await q.play();
  assert.equal(stage(),'encore');
  assert.equal(one('.lf-finale h2').textContent,'风铃街 · 放灯啦');
  assert.equal(q.requests[0].play.petUid,pet.uid);
  assert.equal(q.requests[0].play.variation,0);
  assert.equal(q.requests[0].expectedVersion,10);
  assert.equal(q.requests[0].slotIndex,0);
  key('Escape');
  assert.equal(stage(),'win');
  assert.equal(one('.lf-complete h2').textContent,'风铃街亮起来了！');
  assert.equal(all('.lf-complete .lf-earned').length,3);
  assert.match(summary(),/电咩咩加入了随身队伍/);
  assert.match(one('.lf-complete').textContent,/通往流萤桥的路也亮了/);
  await q.update({save:fill({...known,songs:[3,0,0]},{party:[hero,pet,sheep]})});
  await next('去流萤桥');
  assert.equal(one('.lf-world').dataset.street,'1');
  assert.match(one('.lf-invitation').textContent,/倒影/);
  assert.equal(one('.lf-title span').textContent,'流萤桥　听一首倒着的歌');
  q.state.result=receive();
  await q.play(1,'点亮流萤桥');assert.equal(stage(),'encore');
  tap('继续');assert.match(summary(),/幼芽鹿在灯会手册里留下了脚印/);
  await q.update({save:fill({...known,songs:[3,3,0]})});
  await next('去摘星台');
  assert.equal(one('.lf-title span').textContent,'摘星台　交换星星和月亮');
  assert.match(one('.lf-invitation').textContent,/换了位/);
  q.state.reduced=true;
  await q.play(2,'点亮摘星台');
  assert.equal(q.sound.at(-1),'victoryFanfare');
  assert.match(one('.lf-complete').textContent,/三条街都亮了/);
  await q.update({save:fill()});
  q.state.result=receive({first:false,newPortrait:false,stars:2});
  await q.play(2,'再来一局');
  assert.equal(q.requests.at(-1).play.variation,4637);
  assert.equal(summary(),'本次获得 2 颗星，最好记录是 3 颗星。');
  tap('看看灯会手册');
  assert.match(one('.lf-book p').textContent,/点亮 3 处街景.*星光 11 \/ 12.*2 种伙伴留下脚印/);
  assert.equal(one('.lf-footprints').textContent,'火芯兔电咩咩');
  assert.match(one('.lf-book-bottom').textContent,/会在春雷市迎接你/);
  click(label('灯下寻伴',one('.lf-book')));
  assert.equal(stage(),'trail');
  assert.equal(one('.lf-trail-tabs [aria-pressed=true]').textContent,'摘星台　0/4');
  click(all('.lf-trail-tabs button')[0]);tap('去赴约');assert.deepEqual(q.events,['baibaicao']);
  tap('回街口');
  assert.match(one('.lf-invitation').textContent,/换个搭档/);
  assert.equal(one('.lf-dusk').dataset.dark,'false');
  assert.equal(all('.lf-streets button').length,3);
  click(all('.lf-streets button')[0]);await flush();
  assert.match(one('.lf-invitation').textContent,/静电羚羊/);
  tap('灯下寻伴');tap('回街口');
  tap('灯会手册');click(label('回街口',one('.lf-book')));
  await q.play(0,'换首灯谱');
  assert.equal(q.requests.at(-1).play.variation,4637);
  tap('寻找灯下伙伴');assert.equal(stage(),'trail');
});

test('a missing team or a disabled action bridge leaves the exit available',async t=>{
  const q=await concert(t,{...empty,party:[],followUid:null});
  assert.equal(one('.lf-panel h2').textContent,'还没找到随身伙伴');
  click(label('回到岛上',one('.lf-panel')));
  assert.deepEqual(q.events,['close']);
  await q.update({save:empty,bridge:{...q.props.bridge,enabled:false}});
  assert.equal(one('.lf-panel h2').textContent,'还没找到随身伙伴');
  assert.deepEqual(q.requests,[]);
});

test('solo failure is free, retry and replay use new variations, and the lead can be an existing sheep',async t=>{
  const q=await concert(t,fill(known,{party:[sheep,hero],followUid:sheep.uid}));
  tap('电咩咩');
  assert.deepEqual(all('.lf-pick-grid button span').map(e=>e.textContent),['留下过脚印','留下过脚印']);
  key('Escape');
  tap('守灯挑战');assert.equal(stage(),'watchIntro');
  assert.match(one('.lf-panel').textContent,/五个回合内填满九格/);
  assert.equal(one('.lf-visitor b').textContent,'电咩咩');
  tap('开始守灯');await q.guard(false);
  assert.equal(stage(),'loss');assert.equal(q.requests.length,0);
  tap('再守一次');await q.guard();
  assert.equal(stage(),'win');assert.equal(q.requests[0].play.variation,9274);
  assert.equal(q.requests[0].play.kind,'watch');assert.equal(q.requests[0].play.petUid,sheep.uid);
  assert.equal(one('.lf-complete h2').textContent,'守住了九格灯火！');
  assert.equal(q.sound.at(-1),'victoryFanfare');
  tap('再来一局');await q.guard();
  assert.equal(q.requests.at(-1).play.variation,3911);
  assert.equal(one('.lf-visitor b').textContent,'雷云咕噜');
});

test('pending songs cannot be closed, and a retry submits exactly the original performance',async t=>{
  const q=await concert(t);
  let release;
  q.state.hold=new Promise(r=>{release=r;});
  q.state.fail=true;
  await q.play();
  assert.equal(stage(),'pending');assert.match(one('[role=status]').textContent,/正在收好这串灯火/);
  assert.ok(label('回街口').disabled);
  key('Escape');assert.equal(stage(),'pending');
  await act(async()=>{release();});
  assert.equal(stage(),'error');assert.match(one('.lf-panel').textContent,/不会重复加入/);
  q.state.fail=false;q.state.result=receive({joined:'storage'});
  const retry=label('再试一次');
  await act(async()=>{retry.click();retry.click();});
  assert.equal(q.requests.length,2);assert.deepEqual(q.requests[0],q.requests[1]);
  assert.equal(stage(),'win');assert.match(summary(),/精灵仓库/);
});

test('an unmounted trainer cannot see a successful reply from an old action',async t=>{
  const q=await concert(t);
  let release;
  q.state.hold=new Promise(r=>{release=r;});
  await q.play();assert.equal(stage(),'pending');
  unmount();await act(async()=>{release();});
  assert.equal(all('.lf-complete').length,0);assert.deepEqual(q.sound,[]);
});

for(const [destination,oldPet] of [['party',null],['storage',null],['already',grown]]){
  test('a lost first grant recovers from the same slot only: '+destination,async t=>{
    const q=await concert(t,{...empty,storage:oldPet?[oldPet]:[]});
    q.state.fail=true;
    await q.play();
    assert.equal(stage(),'error');
    const receipt={songs:[3,0,0],watch:0,companions:['huoxintu']};
    const next=fill(receipt,{party:[hero,pet,sheep]});
    for(const update of [{slotIndex:1},{createdAt:'new'},{quwanId:'other'}]){
      await q.update({save:{...next,...update}});assert.equal(stage(),'error');
    }
    await q.update({save:fill({...receipt,companions:['youyalu']})});assert.equal(stage(),'error');
    if(!oldPet){
      await q.update({save:fill(receipt)});assert.equal(stage(),'error');
      await q.update({save:fill(receipt,{party:[hero,{...sheep,caughtMap:'other'}]})});assert.equal(stage(),'error');
    }
    const has=destination==='storage'?{storage:[sheep]}:destination==='party'?{party:[hero,pet,sheep]}:{storage:[oldPet]};
    await q.update({save:fill(receipt,has)});
    assert.equal(stage(),'win');
    assert.ok(summary().includes({party:'随身队伍',storage:'精灵仓库',already:'老朋友'}[destination]));
  });
}

test('an unconfirmed replay needs new evidence and watch scores reconcile independently of songs',async t=>{
  const q=await concert(t,fill({...known,watch:2}));
  q.state.fail=true;
  await q.play(0,'换首灯谱');assert.equal(stage(),'error');
  await q.update({save:fill({...known,watch:3})});assert.equal(stage(),'error');
  key('Escape');await q.update({save:fill()});
  tap('守灯挑战');tap('开始守灯');await q.guard();
  assert.equal(stage(),'error');
  await q.update({save:fill({...known,watch:1})});assert.equal(stage(),'error');
  await q.update({save:fill()});assert.equal(stage(),'error');
  await q.update({save:fill({...known,watch:3})});
  assert.equal(stage(),'win');assert.equal(summary(),'本次获得 3 颗星，最好记录是 3 颗星。');
  assert.equal(one('.lf-complete h2').textContent,'守住了九格灯火！');
});
