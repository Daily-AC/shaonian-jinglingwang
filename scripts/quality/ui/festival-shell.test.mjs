import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { act, all, click, key, label, mount, one, unmount } from '../dom.mjs';
import { audio } from '../../../src/engine/audio.ts';
import { phrase,replyTo } from '../../../shared/festival.ts';
import { lanternWatch } from '../../../shared/lanternGame.ts';
import { panels } from './festival-boundary.mjs';

const root=new URL('../../../src/features/lantern/Festival.tsx', import.meta.url).href;
const replacement=new URL('./festival-boundary.mjs',import.meta.url).href;
const seams=new Set(['./FestivalArt.tsx','./FestivalSky.tsx','./Play.tsx','./Score.tsx','./Duet.tsx','./Finale.tsx','./TrailBook.tsx','./Postcard.tsx']);
const hook=registerHooks({
  resolve(specifier,ctx,next){
    if(ctx.parentURL===root&&seams.has(specifier))return next(replacement,ctx);
    return next(specifier,ctx);
  },
});
const {Festival}=await import(root);
after(()=>hook.deregister());

const lead={uid:'fire',speciesId:'huobaotu',displaySpeciesId:'huoxintu',crownGrade:5};
const friend={uid:'leaf',speciesId:'youyalu',isShiny:false};
const native={uid:'existing',speciesId:'dianmiemie',isShiny:true};
const evolution={uid:'adult',speciesId:'jingdianlingyang',displaySpeciesId:'dianmiemie',crownGrade:2};
const newcomer={uid:'new',speciesId:'dianmiemie',caughtMap:'春雷市 · 风铃街'};
const base={slotIndex:2,createdAt:'created',quwanId:'local',party:[lead,friend],followUid:'fire',storage:[],flags:{}};
function saved(songs, companions=[], patch={},watch=0){
  return {...base,...patch,flags:{windchimeFestival:JSON.stringify({songs,companions,watch})}};
}
const three=saved([2,3,3],['huobaotu','dianmiemie']);
const allLit=()=>saved([3,3,3],['huobaotu','dianmiemie'],{storage:[evolution]},3);
const tap=name=>click(label(name));
const active=id=>!!document.querySelector('[data-panel="'+id+'"]');
const stage=()=>one('.lf-world').dataset.lanternView;
const spark=()=>panels.sky.spark;
const group=()=>all('.lf-player [data-buddy],.lf-visitor [data-buddy]');
const visitor=()=>one('.lf-visitor b').textContent;
const completion=()=>all('.lf-complete p').map(x=>x.textContent);
const submitAfter=async fn=>act(async()=>{await fn();});
const fresh={stars:3,best:3,first:true,newPortrait:true};
function screen(t,save=base) {
  for(const k of Object.keys(panels))delete panels[k];
  const actions=[],chimes=[],flags=[],events=[],motions=[];
  let seed=0.34567;
  const result={reply:{result:fresh},reduced:false};
  t.mock.method(Math,'random',()=>seed);
  t.mock.method(audio,'playSfx',fx=>events.push(fx));
  t.mock.method(audio,'playChime',i=>chimes.push(i));
  window.matchMedia=name=>{motions.push(name);return {matches:result.reduced};};
  const bridge={enabled:true,run:async()=>{actions.push(true);return result.reply;}};
  const props={save,version:63,bridge,onClose:()=>flags.push('back'),canTravel:true,
    onSessionError:e=>flags.push(e),onMeet:guest=>flags.push(guest),muted:false,onToggleMute:()=>flags.push('audio')};
  const view=mount(Festival,props);
  const play=async()=>{
    const {street,variation,petUid,onEnd}=panels.song;
    const rounds=[0,1,2].map(i=>replyTo(street,phrase(street,i,variation)));
    await submitAfter(()=>onEnd({kind:'song',street,variation,petUid,rounds}));
    return {street,variation,rounds};
  };
  const guard=async()=>{
    const {variation,petUid,onEnd}=panels.solo;
    const turns=[];
    for(let i=0;i<3;i++){const {wind}=lanternWatch(variation,turns);turns.push([(wind+1)%3,wind]);}
    await submitAfter(()=>onEnd({kind:'watch',petUid,variation,turns}));
  };
  return {actions,flags,events,chimes,view,play,guard,result,props,motions,setSeed:n=>{seed=n;}};
}

function expectLane(expected,{actors=true,right=[],left=['回街口'],lit=false,hidden=false}={}){
  assert.equal(stage(),expected);
  assert.deepEqual(all('.lf-head-left button').map(b=>b.textContent),left);
  assert.deepEqual(all('.lf-head-right button').map(b=>b.textContent),[...right,'']);
  assert.equal(one('.lf-head-left button').hidden,hidden);
  assert.equal(one('.lf-head-left button').disabled,expected==='pending');
  assert.equal(all('.lf-actor').length,actors?2:0);
  assert.equal(panels.sky.bright,lit);
  assert.equal(active('score'),expected==='score');
  assert.equal(active('room'),expected==='duet');
  assert.equal(active('song'),expected==='echo');
  assert.equal(active('film'),expected==='encore');
  assert.equal(active('solo'),expected==='watch');
  assert.equal(active('trail'),expected==='trail');
  assert.equal(all('.lf-complete').length,expected==='win'?1:0);
  assert.equal(all('.lf-book').length,expected==='album'?1:0);
  const content=one('.lf-world').textContent;
  assert.equal(content.includes('灯会手册还没盖好章'),expected==='error');
  assert.equal(content.includes('咕噜又打了个喷嚏'),expected==='loss');
  assert.equal(content.includes('正在收好这串灯火'),expected==='pending');
  if(actors)assert.equal(one('.lf-player [data-height]').dataset.height,['street','win'].includes(expected)?'179':'154');
}

test('the street header and scene layers reflect only the visible panel', t=>{
  const q=screen(t);
  const start={left:['回到岛上','风铃谱'],right:['灯会手册']};
  expectLane('street',start);
  assert.equal(one('.lf-title h2').textContent,'春雷市停电了');
  assert.equal(one('.lf-player [data-buddy]').dataset.display,'huoxintu');
  assert.equal(one('.lf-player [data-buddy]').dataset.shiny,'true');
  assert.equal(one('.lf-player [data-buddy]').dataset.right,'false');
  assert.equal(visitor(),'雷云咕噜');
  assert.equal(one('.lf-player .lf-label').textContent,'火爆兔');
  assert.equal(spark(),null);
  assert.equal(one('.lf-dusk').dataset.dark,'true');
  assert.equal(one('.lf-world').getAttribute('aria-modal'),'true');
  assert.equal(one('.lf-world').getAttribute('aria-label'),'春雷灯会');
  tap('灯会手册');expectLane('album',{actors:false});
  assert.equal(active('photo'),false);
  assert.match(one('.lf-book p').textContent,/点亮 0 处街景.*星光 0 \/ 12/);
  assert.deepEqual(all('.lf-scene-thumb').map(i=>i.style.backgroundImage),['night','garden','summit'].map(k=>'url("./assets/maps/festival-'+k+'.webp")'));
  assert.deepEqual(all('.lf-pages button').map(x=>x.dataset.open),['true','false','false']);
  click(all('.lf-pages button')[1]);assert.equal(stage(),'album');
  key('Escape');
  for(const i of [2,1,0]){
    act(()=>panels.lamps.onPick(i));
    assert.deepEqual(spark(),{lamp:i,serial:3-i});
    assert.equal(panels.lamps.lit,i);
  }
  tap('风铃谱');
  expectLane('score');act(()=>panels.score.onBack());expectLane('street',start);
  assert.equal(spark(),null);assert.equal(one('[data-pose]').dataset.pose,'0');
  tap('换个搭档');
  expectLane('street',{actors:false,left:['收起']});
  assert.deepEqual(all('.lf-pick-grid button').map(b=>b.getAttribute('aria-pressed')),['true','false']);
  click(all('.lf-pick-grid button')[1]);
  tap('双人守灯');expectLane('duet',{actors:false,left:['暂离']});
  assert.equal(panels.room.uid,friend.uid);
  assert.equal(panels.room.bridge,q.props.bridge);
  assert.equal(panels.room.slotIndex,2);
  assert.equal(panels.room.version,63);
  assert.equal(panels.room.street,0);
  assert.equal(panels.room.companion.speciesId,'youyalu');
  act(()=>panels.room.selectPet());
  assert.deepEqual(all('.lf-pick-grid button').map(b=>b.getAttribute('aria-pressed')),['false','true']);
  tap('收起');act(()=>panels.room.back());
  q.view({save:three});
  expectLane('street',{...start,right:['灯下寻伴','灯会手册'],lit:true});
  assert.equal(one('.lf-title h2').textContent,'风铃街');
  assert.equal(one('.lf-dusk').dataset.dark,'false');
  tap('灯下寻伴');expectLane('trail',{actors:false});
  assert.equal(panels.trail.canTravel,true);
  assert.equal(panels.trail.onMeet,q.props.onMeet);
  act(()=>panels.trail.back());
  tap('风铃谱');expectLane('score');
  act(()=>panels.score.onBack());tap('灯会手册');
  expectLane('album',{actors:false});
  assert.equal(active('photo'),true);
  assert.equal(panels.photo.caption,'灯会纪念');
  click(label('灯下寻伴',one('.lf-book')));
  expectLane('trail',{actors:false});
  act(()=>panels.trail.back());
  for (const [i,name] of ['风铃街','流萤桥','摘星台'].entries()){
    click(all('nav button')[i]);
    assert.equal(one('.lf-title h2').textContent,name);
    assert.equal(one('nav button[aria-pressed=true]').textContent,name);
    assert.equal(all('nav button[aria-pressed=true]').length,1);
    assert.equal(panels.sky.street,i);
    assert.equal(panels.ready.street,i);
    assert.equal(one('.lf-world').dataset.street,String(i));
  }
});

test('empty and juvenile teams do not leak the last party portrait',t=>{
  const q=screen(t,{...base,party:[]});
  assert.equal(one('.lf-player [data-buddy]').dataset.buddy,'dianmiemie');
  assert.equal(one('.lf-player [data-buddy]').dataset.shiny,'false');
  assert.equal(one('.lf-label').textContent,'');
  q.view({save:allLit()});
  tap('守灯挑战');expectLane('watchIntro');
  assert.equal(visitor(),'静电羚羊');
  assert.equal(one('.lf-visitor [data-buddy]').dataset.display,'dianmiemie');
  assert.equal(one('.lf-visitor [data-buddy]').dataset.right,'true');
  assert.equal(one('.lf-visitor [data-buddy]').dataset.height,'159');
  tap('开始守灯');expectLane('watch');
  assert.equal(visitor(),'静电羚羊');
  assert.equal(panels.solo.variation,137+Math.floor(0.34567*9001));
  act(()=>panels.solo.onLoss());expectLane('loss');
  assert.equal(visitor(),'雷云咕噜');
});

test('first completion launches exactly one celebration with the proper pair and next destination',async t=>{
  const q=screen(t);
  const p=panels.lamps.onPick;
  act(()=>p(1));tap('点亮风铃街');
  expectLane('echo');
  assert.equal(spark(),null);
  assert.equal(one('[data-pose]').dataset.pose,'0');
  assert.equal(panels.song.variation,0);
  assert.equal(panels.song.petUid,'fire');
  assert.equal(panels.song.street,0);
  await q.play();
  expectLane('encore',{actors:false,hidden:true,lit:true});
  assert.deepEqual(q.motions,['(prefers-reduced-motion: reduce)']);
  assert.deepEqual(q.events,[]);
  assert.equal(panels.film.pair[0].speciesId,lead.speciesId);
  assert.equal(panels.film.pair[1].speciesId,'dianmiemie');
  assert.equal(panels.film.pair[1].isShiny,false);
  act(()=>panels.film.onDone());
  expectLane('win',{lit:true});
  assert.equal(one('.lf-dusk').dataset.dark,'false');
  assert.equal(visitor(),'电咩咩');
  assert.deepEqual(completion(),['老朋友认出了风铃的声音，开心地蹭了蹭你。','通往流萤桥的路也亮了。']);
  assert.equal(panels.photo.caption,'灯下初见');
  assert.equal(panels.photo.street,0);
  assert.ok(label('去流萤桥'));
  q.view({save:saved([3,0,0],['huobaotu'],{party:[lead,native]})});
  assert.equal(panels.photo.pair[1].isShiny,true);
  tap('去流萤桥');
  assert.equal(one('.lf-title h2').textContent,'流萤桥');
  tap('点亮流萤桥');expectLane('echo');
  assert.equal(visitor(),'雷云咕噜');
  q.result.reduced=true;
  await q.play();
  expectLane('win',{lit:true});
  assert.equal(visitor(),'雷云咕噜');
  assert.deepEqual(completion(),['火爆兔在灯会手册里留下了脚印。','通往摘星台的路也亮了。']);
  assert.equal(panels.photo.street,1);
  q.view({save:allLit()});
  assert.ok(label('再来一局'));
  tap('再来一局');expectLane('echo');
  q.result.reply={result:receive({first:false,newPortrait:false,stars:1})};
  await q.play();
  assert.deepEqual(completion(),['本次获得 1 颗星，最好记录是 3 颗星。']);
  key('Escape');
  click(all('nav button')[2]);
  tap('换首灯谱');
  q.result.reply={result:fresh};
  await q.play();expectLane('win',{lit:true});
  assert.deepEqual(completion(),['火爆兔在灯会手册里留下了脚印。','三条街都亮了！回到春雷市，咕噜会跟着你一起走。']);
  assert.ok(label('再来一局'));
});

test('winning a watch never opens a new street or starts the song finale',async t=>{
  const q=screen(t,saved([3,0,0],['huobaotu'],{party:[lead,native,friend],followUid:native.uid}));
  tap('守灯挑战');tap('开始守灯');
  await q.guard();
  expectLane('win',{lit:true});
  assert.equal(visitor(),'雷云咕噜');
  assert.deepEqual(completion(),['电咩咩在灯会手册里留下了脚印。']);
  assert.deepEqual(q.events,['victoryFanfare']);
  assert.deepEqual(q.motions,[]);
  assert.deepEqual(panels.photo.pair.map(p=>p.speciesId),['dianmiemie','huobaotu']);
  assert.equal(panels.photo.caption,'守灯之夜');
  assert.ok(label('再来一局'));
  tap('再来一局');expectLane('watch');
  q.view({save:saved([3,0,0],['dianmiemie'],{party:[native],followUid:native.uid})});
  await q.guard();
  assert.deepEqual(panels.photo.pair.map(p=>p.speciesId),['dianmiemie','dianmiemie']);
});

test('a late success cannot override a pending action or combine a different partner with the score',async t=>{
  const q=screen(t);
  let respond;
  q.result.reply=new Promise(resolve=>{respond=resolve;});
  tap('换个搭档');click(all('.lf-pick-grid button')[1]);tap('点亮风铃街');
  const {onEnd,petUid,street,variation}=panels.song;
  const rounds=[0,1,2].map(i=>replyTo(street,phrase(street,i,variation)));
  await act(async()=>{void onEnd({kind:'song',petUid,street,variation,rounds});});
  expectLane('pending');
  q.view({save:saved([3,0,0],['youyalu'],{party:[lead,friend,newcomer]})});
  assert.equal(stage(),'pending');
  q.view({save:saved([2,0,0],['youyalu'],{party:[lead,friend,newcomer]})});
  await act(async()=>{respond(null);});expectLane('error');
  q.view({save:saved([3,0,0],['huobaotu'],{party:[lead,friend,newcomer]})});
  expectLane('error');
  q.view({save:saved([3,0,0],['youyalu'],{party:[lead,friend,{...newcomer,speciesId:'bobo'}]})});
  assert.equal(stage(),'error');
  q.view({save:saved([3,0,0],['youyalu'],{party:[lead,friend,{...newcomer,uid:friend.uid}]})});
  assert.equal(stage(),'error');
  q.result.reply=null;await submitAfter(()=>label('再试一次').click());
  assert.equal(stage(),'error');
  q.view({save:saved([3,0,0],['youyalu'],{party:[lead,friend,newcomer]})});
  expectLane('win',{lit:true});
  assert.equal(summary().includes('随身队伍'),true);
});

const receive=patch=>({...fresh,...patch});
const summary=()=>completion()[0];
test('an existing sheep or a better performance is enough to reconcile without another grant',async t=>{
  const q=screen(t,{...base,party:[lead,native]});
  q.result.reply=null;
  tap('点亮风铃街');await q.play();
  q.view({save:saved([3,0,0],['huobaotu'],{party:[lead,native]})});
  assert.equal(stage(),'win');
  assert.match(summary(),/老朋友/);
  key('Escape');
  click(all('nav button')[1]);tap('点亮流萤桥');await q.play();
  assert.equal(stage(),'error');
  q.view({save:saved([3,3,0],['huobaotu'])});
  assert.equal(stage(),'win');
  assert.equal(visitor(),'雷云咕噜');
  assert.equal(one('[data-pose]').dataset.pose,'3');
  key('Escape');q.view({save:three});
  click(all('nav button')[0]);tap('换首灯谱');await q.play();
  assert.equal(stage(),'error');
  q.view({save:allLit()});
  assert.equal(stage(),'win');
  assert.deepEqual(completion(),['本次获得 3 颗星，最好记录是 3 颗星。']);
});
