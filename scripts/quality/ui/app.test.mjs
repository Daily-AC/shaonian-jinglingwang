import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { registerHooks } from 'node:module';
import { act, all, click, clock, key, mount, one, unmount } from '../dom.mjs';
import { createSpriteInstance } from '../../../src/engine/core.ts';
import { button, choose } from '../menus/kit.mjs';
import { createFreshSave } from '../../../src/engine/save.ts';
import { audio } from '../../../src/engine/audio.ts';
import { ApiError } from '../../../src/engine/api.ts';
import { WorldMultiplayerClient } from '../../../src/engine/multiplayer.ts';
import { child, resources } from './app-boundary.mjs';

const appURL=new URL('../../../src/App.tsx',import.meta.url).href;
const isolated=new Set([
  './components/WorldStage.tsx', './components/EntryScreens.tsx',
  './components/AssetLoadingScreen.tsx','./components/HomeHud.tsx',
  './engine/assetPreloader.ts','./components/UpdatesModal.tsx',
  './features/lantern/Festival.tsx','./features/lantern/HomePhoto.tsx',
  './components/BattleV2Adapter.tsx','./components/BattleStage.tsx',
]);
const swap=registerHooks({
  load(url,context,next){
    const out=next(url,context);
    if(url===appURL+'?fixture')return {...out,source:'import.meta.env = { VITE_PROD_LOCKDOWN: "0" };\n'+out.source};
    return out;
  },
  resolve(specifier,ctx,next){
    if(ctx.parentURL===appURL && (specifier==='./features/lantern/Festival.tsx' || specifier==='./features/lantern/HomePhoto.tsx')){
      const component=specifier.split('/').at(-1).split('.')[0];
      return next(new URL('./app-late.mjs?component='+component,import.meta.url).href,ctx);
    }
    if(ctx.parentURL===appURL+'?duet' && isolated.has(specifier) && specifier!=='./features/lantern/Festival.tsx'){
      return next(new URL('./app-boundary.mjs', import.meta.url).href,ctx);
    }
    if((ctx.parentURL===appURL||ctx.parentURL===appURL+'?fixture')&&isolated.has(specifier))return next(new URL('./app-boundary.mjs', import.meta.url).href,ctx);
    return next(specifier,ctx);
  },
});
after(()=>swap.deregister());
const App=(await import(appURL)).default;
const flush=()=>act(async()=>{await new Promise(r=>setImmediate(r));});
const press=async handler=>{await act(async()=>{await handler()});await flush();};
// An immediate conflict must produce a refusal without waiting for another
// input or a clock tick. Check that the client settled, even on a failed action.
async function refused(bridge, exec) {
  let response;
  await act(async () => {
    void bridge.run(exec).then(result => { response = result; });
    await new Promise(done => setImmediate(done));
  });
  assert.equal(response, null);
}
const page=()=>one('[data-screen]').dataset.screen;
const has=name=>!!document.querySelector('[data-child="'+name+'"]');
const pair=[{speciesId:'huoxintu',isShiny:false},{speciesId:'youyalu',isShiny:false}];
const book={songs:[2,0,0],watch:0,companions:['huoxintu'],photo:{street:0,pair}};
const server='0001 源深镇';
const trainer={id:321,quwanId:'999001',displayName:'旅人',username:'island-test'};
const make=(index,mapId,progress=6)=>{
  const save=createFreshSave(index,'测试旅人','F',server,'huoxintu');
  save.mapId=mapId;
  save.flags.tutorialStep=progress;
  save.flags.skipGuides=true;
  save.flags.xiaowuWarmupDone=true;
  if(progress>=2){
    save.stats.wildCaught=1;
    save.flags.windchimeFestival=JSON.stringify(book);
    save.completedQuests=['q1_depart'];save.questIndex=1;
  }
  return save;
};
async function start(t, {map='home',progress=6,mobile=true,auth=true,component=App}={}){
  const tick=clock(t);
  const slots=[make(0,map,progress),make(1,'route11',progress),null];
  const requests=[];
  const user={mobile,auth,slots,fullscreen:0};
  const summaries=()=>slots.map((s,i)=>s&&({slotIndex:i,version:7,playerName:s.playerName,serverName:server,
    mapId:s.mapId,starterId:s.starterId,pearls:s.pearls,badgeCount:0,updatedAt:s.updatedAt}));
  for(const k of Object.keys(child))delete child[k];
  resources.hold=null;
  Object.assign(window,{innerWidth:844,innerHeight:390,requestIdleCallback:()=>1,cancelIdleCallback:()=>{},
    matchMedia:q=>({matches:user.mobile&&q.includes('coarse'),addEventListener(){},removeEventListener(){}})});
  Object.defineProperty(document,'fullscreenElement',{configurable:true,writable:true,value:null});
  function fullscreen(el){
    document.fullscreenElement=el;
    window.document.dispatchEvent(new Event('fullscreenchange'));
    user.fullscreen++;
  }
  document.exitFullscreen=async()=>fullscreen(null);
  HTMLElement.prototype.requestFullscreen=async function(){fullscreen(this);};
  for(const k of ['playSfx','playBgm','unlock']) t.mock.method(audio,k,()=>false);
  t.mock.method(WorldMultiplayerClient.prototype,'connect',()=>{});
  t.mock.method(WorldMultiplayerClient.prototype,'setPresence',()=>{});
  t.mock.method(globalThis,'fetch',async (url,init={})=>{
    requests.push([url,init.method]);
    if(url==='/api/auth/me')return Response.json({authenticated:user.auth,user:user.auth?trainer:null,slots:summaries()});
    const m=/^\/api\/save\/(\d)$/.exec(url);
    if(m){
      const slotIndex=Number(m[1]);
      return Response.json({slotIndex,save:slots[slotIndex],version:7,updatedAt:slots[slotIndex].updatedAt});
    }
    if(url==='/api/saves')return Response.json({slots:summaries()});
    if(url.includes('mails'))return Response.json({mails:[],items:[]});
    return Response.json({ok:true,slots:summaries(),items:[],events:[],timers:[],activities:{},unreadCount:0});
  });
  t.after(()=>{unmount();delete HTMLElement.prototype.requestFullscreen;delete document.fullscreenElement;});
  const resize=async(width,height,mobile=true)=>{
    user.mobile=mobile;window.innerWidth=width;window.innerHeight=height;
    await press(()=>window.dispatchEvent(new Event('resize')));
  };
  mount(component);await flush();
  const world=async (index=0)=>{
    if(page()==='splash')await press(()=>child.splash.onStart());
    assert.equal(page(),'login');
    assert.equal(child.login.authLoading,false);
    assert.equal(child.login.authUser.id,trainer.id);
    await press(()=>child.login.onSelectSlot(index));
    assert.equal(page(),'server');
    assert.equal(all('.entry-fullscreen').length,user.mobile && window.innerWidth>window.innerHeight && !document.fullscreenElement ? 1:0);
    assert.equal(all('.mob-gh-fs-pill').length,0);
    await press(()=>child.server.onConfirm(server));
    tick(121);await flush();
    assert.equal(page(),'world');
  };
  return {tick,resize,requests,user,slots,world};
}

test('only the destination modal blocks on a cold chunk, never the cottage thumbnail',async t=>{
  const photo=Promise.withResolvers();
  const festival=Promise.withResolvers();
  resources.HomePhoto=photo.promise;
  resources.Festival=festival.promise;
  const q=await start(t);
  try{
    await q.world();
    q.tick(360);await flush();
    assert.equal(has('photo'),false);
    assert.equal(all('.fux-lazy-backdrop').length,0);
    await press(()=>photo.resolve());
    assert.equal(has('photo'),true);
    const door=one('button[aria-label=春雷灯会]');
    assert.match(door.querySelector('span').style.backgroundImage,/festival-lanterns\.webp/);
    await press(()=>door.click());
    assert.equal(audio.playSfx.mock.calls.at(-1).arguments[0],'pageFlip');
    assert.equal(has('festival'),false);
    q.tick(360);
    assert.equal(one('.fux-lazy-title').textContent,'正在前往春雷灯会');
    assert.equal(one('.fux-lazy-sub').textContent,'电咩咩在桥边等你');
    await press(()=>festival.resolve());
    assert.equal(all('.fux-lazy-backdrop').length,0);
    assert.ok(has('festival'));
  }finally{
    photo.resolve();festival.resolve();
    delete resources.HomePhoto;delete resources.Festival;
    await flush();
  }
});

test('the mobile entry and home use exactly one fullscreen control and reopen bulletins at reading scale', async t=>{
  const q=await start(t);
  assert.equal(page(),'splash');
  assert.ok(child.splash);
  await press(()=>child.splash.onOpenUpdates());
  assert.ok(has('updates'));
  assert.ok(child.updates.viewport?.classList.contains('viewport-shell'));
  await q.resize(1280,720,false);
  assert.ok(child.updates.viewport===null);
  await q.resize(390,844);
  assert.ok(child.updates.viewport);
  await press(()=>child.updates.onClose());
  assert.equal(has('updates'),false);
  await q.resize(667,375);
  await press(()=>child.splash.onStart());
  assert.equal(page(),'login');
  assert.equal(all('.entry-fullscreen').length,1);
  assert.equal(all('.mob-gh-fs-pill').length,0);
  await press(()=>one('.entry-fullscreen').click());
  assert.equal(q.user.fullscreen,1);
  assert.equal(all('.entry-fullscreen').length,0);
  await press(()=>document.exitFullscreen());
  assert.equal(all('.entry-fullscreen').length,1);
  await q.world();
  assert.ok(child.home.mobileFullscreen);
  assert.ok(has('world'));
  assert.ok(one('.festival-door').textContent.includes('春雷灯会'));
  assert.ok(has('photo'));
});

test('the pending-save timer is released before a server action starts on an already synced slot', async t => {
  const q = await start(t);
  await q.world();
  const response = Promise.withResolvers();
  const requests = [];
  let running;
  await act(async () => {
    running = child.photo.bridge.run(slot => {
      requests.push(slot);
      return response.promise;
    });
    await new Promise(done => setImmediate(done));
  });
  assert.deepEqual(requests, [{ slotIndex: 0, expectedVersion: 7 }]);
  const { calls } = window.setTimeout.mock;
  const cleared = new Set(window.clearTimeout.mock.calls.map(c => c.arguments[0]));
  const waiting = calls.filter(c => c.arguments[1] === 10000 && !cleared.has(c.result));
  assert.equal(waiting.length, 0);
  await press(async () => {
    response.resolve({ slotIndex: 0, version: 8, save: structuredClone(child.world.save), result: { hung: true } });
    const result = await running;
    assert.equal(result.version, 8);
  });
});

test('a reloaded character can open a frame and recover from a removal made in another window', async t=>{
  const q=await start(t);
  await q.world();
  assert.deepEqual(child.photo.photo,book.photo);
  assert.equal(child.photo.expanded,false);
  await press(()=>child.photo.onOpen());
  assert.ok(child.photo.expanded);
  assert.equal(child.world.disabled,true);
  assert.equal(child.home.mobileFullscreen,false);
  assert.equal(all('.festival-door').length,0);
  await press(()=>child.photo.onClose());
  assert.equal(child.photo.expanded,false);
  await press(()=>child.home.onOpenModal({kind:'updates'}));
  assert.ok(child.updates.viewport?.classList.contains('viewport-shell'));
  assert.equal(has('photo'),false);
  await press(()=>child.updates.onClose());
  await press(()=>child.photo.onOpen());
  const save=structuredClone(child.world.save);
  delete save.flags.windchimeFestival;
  await refused(child.photo.bridge, async()=>{
    throw new ApiError({status:409,code:'VERSION_CONFLICT',message:'slot advanced',
      conflict:{slotIndex:0,serverVersion:8,updatedAt:save.updatedAt,save}});
  });
  assert.equal(child.photo.conflict,true);
  const alert = () => one('[aria-label="进度更新提醒"]');
  const location = (native) => {
    assert.ok(document.activeElement===one('.sguard-gh-conflict-btn'));
    assert.equal(alert().getAttribute('role'), 'alertdialog');
    assert.equal(alert().dataset.viewport, String(native));
    assert.ok(alert().parentElement.classList.contains(native ? 'viewport-shell' : 'game-stage'));
    assert.equal(document.getElementById(alert().getAttribute('aria-describedby')).textContent,
      '云端有新的冒险进度。加载后，未保存的操作需要重做。');
    assert.ok(child.photo.viewport === (native ? one('.viewport-shell') : null));
    assert.equal(child.photo.expanded, true);
    assert.equal(child.photo.conflict, true);
  };
  location(true);
  await q.resize(1280, 720, false);
  location(false);
  await q.resize(390, 844);
  location(true);
  await press(()=>one('.sguard-gh-conflict-btn').click());
  assert.equal(has('photo'),false);assert.equal(child.world.disabled,false);
  assert.equal(one('.festival-door span').dataset.lit,'false');
  await press(()=>one('.festival-door').click());
  assert.ok(has('festival'));
  assert.equal(child.festival.version,8);
});

test('the street stays gated before a first encounter and works after the first real capture',async t=>{
  const q=await start(t,{map:'route11',progress:1,mobile:false});
  await q.world();
  assert.equal(all('.festival-door').length,0);
  assert.equal(all('.world-fullscreen').length,0);
  assert.equal(has('photo'),false);
  await q.resize(390,844);
  assert.equal(child.home.mobileFullscreen,false);
  await q.resize(844,390);
  assert.equal(child.home.mobileFullscreen,true);
  assert.equal(child.home.isFullscreen,false);
  await press(()=>child.home.onToggleFullscreen());
  assert.equal(child.home.isFullscreen,true);
  await press(()=>child.home.onToggleFullscreen());
  assert.equal(child.home.isFullscreen,false);
  assert.equal(q.user.fullscreen,2);
});

test('a pre-badge traveler can only meet a guest on the current road',async t=>{
  const q=await start(t,{map:'route11',progress:2});
  await q.world();
  const local={street:0,speciesId:'baibaicao',map:'route11',level:4};
  assert.equal(one('.festival-door span').dataset.lit,'true');
  assert.equal(one('.festival-door').getAttribute('aria-label'),'春雷灯会');
  await press(()=>one('.festival-door').click());
  assert.equal(child.festival.canTravel,false);
  assert.equal(child.festival.save.slotIndex,0);
  assert.equal(all('.world-fullscreen').length,0);
  assert.equal(child.home.blocked,true);
  const old=child.festival.muted;
  await press(()=>child.festival.onToggleMute());
  assert.equal(child.festival.muted,!old);
  key('b');
  assert.equal(has('festival'),true);
  for(const guest of [{...local,street:1},{...local,map:'shanbei'}]){
    await press(()=>child.festival.onMeet(guest));
    assert.ok(has('festival'));
    assert.equal(child.world.invitation,undefined);
  }
  await press(()=>child.festival.onClose());
  assert.equal(has('festival'),false);
  await press(()=>one('.festival-door').click());
  await press(()=>child.festival.onMeet(local));
  assert.equal(has('festival'),false);
  assert.deepEqual(child.world.invitation,local);
  assert.equal(has('resources'),false);
  await press(()=>child.world.onInvitationSettled());
  assert.equal(child.world.invitation,undefined);
});

test('an invitation survives loading a new map but disappears after the world has seated the guest',async t=>{
  const q=await start(t);
  await q.world();
  await press(()=>one('.festival-door').click());
  assert.equal(child.festival.canTravel,true);
  const guest={street:0,speciesId:'haidanwan',map:'shanbei',level:7};
  await press(()=>child.festival.onMeet(guest));
  assert.ok(has('resources'));assert.equal(all('.festival-door').length,0);
  assert.equal(child.home.mobileFullscreen,false);
  assert.equal(has('photo'),false);
  q.tick(121);await flush();
  assert.equal(child.world.map.id,'shanbei');
  assert.equal(child.world.save.mapId,'shanbei');
  assert.deepEqual(child.world.invitation,guest);
  assert.deepEqual(child.world.festival.songs,[2,0,0]);
  await press(()=>child.world.onInvitationSettled());
  assert.equal(child.world.invitation,undefined);
  assert.equal(has('photo'),false);
  assert.ok(one('.festival-door'));
});

test('a retired room returns to the roster and a late callback cannot lock the replacement trainer',async t=>{
  const q=await start(t);
  await q.world();
  await press(()=>one('.festival-door').click());
  const report=child.festival.onSessionError;
  const stale=new ApiError({status:412,code:'SLOT_RETIRED',message:'expired'});
  await press(()=>report(stale));
  assert.equal(one('#sguard-lock-title').textContent,'角色已变更');
  assert.equal(has('festival'),false);
  assert.equal(all('.festival-door').length,0);
  await press(()=>report(new ApiError({status:401,code:'UNAUTHORIZED',message:'changed'})));
  assert.equal(one('#sguard-lock-title').textContent,'角色已变更');
  await press(()=>one('.sguard-gh-cta--gold').click());
  await q.world(1);
  assert.equal(child.world.save.slotIndex,1);
  await press(()=>report(stale));assert.equal(all('#sguard-lock-title').length,0);
  await press(()=>one('.festival-door').click());
  await press(()=>child.festival.onSessionError(new ApiError({status:401,code:'UNAUTHORIZED',message:'changed'})));
  assert.equal(one('#sguard-lock-title').textContent,'账号已在别处登录');
  const late=child.festival.onSessionError;
  await press(()=>one('.sguard-gh-cta--gold').click());
  await press(()=>late(stale));assert.equal(all('#sguard-lock-title').length,0);
  assert.equal(page(),'login');
  assert.equal(child.login.authUser,null);
});

test('a delayed retired-slot callback is also ignored after the same slot was re-created',async t=>{
  const q=await start(t);
  await q.world();await press(()=>one('.festival-door').click());
  const report=child.festival.onSessionError;
  const stale=new ApiError({status:412,code:'SLOT_RETIRED',message:'expired'});
  await press(()=>report(stale));
  q.slots[0]={...q.slots[0],createdAt:'2024-04-27T02:10:00Z'};
  await press(()=>one('.sguard-gh-cta--gold').click());
  await q.world(0);
  await press(()=>report(stale));
  assert.equal(all('#sguard-lock-title').length,0);
  assert.ok(one('.festival-door'));
});

test('a keyboard shortcut is ignored only while the festival owns the screen',async t=>{
  const q=await start(t);
  await q.world();
  assert.equal(window.__SNJLW__,undefined);
  await press(()=>one('.festival-door').click());
  key('Escape');assert.ok(has('festival'));
  await press(()=>child.festival.onClose());
  await press(()=>child.photo.onOpen());assert.ok(child.photo.expanded);
  key('Escape');assert.equal(child.photo.expanded,false);
  assert.equal(child.world.disabled,false);
});

test('the guest layout has local chat and no account-only buttons',async t=>{
  const {default:preview}=await import(appURL+'?fixture');
  await start(t,{auth:false,component:preview});
  await press(()=>window.__SNJLW__.loadDemoNow());
  assert.ok(child.world.save.isDemoMemory);
  assert.equal(one('.h13-chat-input').placeholder,'说点什么…');
  assert.equal(all('.h13-chat-channel-btn,.festival-door,.lf-frame').length,0);
});

test('loading a newer receipt during a song keeps its recovery panel open, and blocks an invitation while in conflict',async t=>{
  const q=await start(t,{map:'route11'});
  await q.world();
  await press(()=>one('.festival-door').click());
  const save=structuredClone(child.world.save);
  save.flags.windchimeFestival=JSON.stringify({...book,songs:[3,0,0]});
  await refused(child.festival.bridge, async()=>{
    throw new ApiError({status:409,code:'VERSION_CONFLICT',message:'newer receipt',
      conflict:{slotIndex:0,serverVersion:8,updatedAt:save.updatedAt,save}});
  });
  const guest={street:0,map:'route11',speciesId:'baibaicao',level:4};
  await press(()=>child.festival.onMeet(guest));
  assert.equal(has('festival'),true);
  assert.equal(child.world.invitation,undefined);
  assert.ok(document.activeElement!==one('.sguard-gh-conflict-btn'));
  await press(()=>one('.sguard-gh-conflict-btn').click());
  assert.equal(has('festival'),true);
  assert.equal(child.festival.version,8);
  assert.equal(child.world.festival.songs[0],3);
});

test('an ordinary fight enables the gentle strike and closes the festival shortcut until the result is settled',async t=>{
  const q=await start(t,{map:'route11'});
  await q.world();
  assert.ok(has('world'));assert.ok(one('.festival-door'));
  await press(()=>child.world.onEngageWild({speciesId:'baibaicao',level:4,isShiny:false}));
  const fighter=child.battle??child.classic;
  assert.ok(fighter);
  assert.equal(fighter.config.allowGentleStrike,true);
  assert.equal(all('.festival-door,.world-fullscreen').length,0);
});

test('mobile fullscreen follows the active screen, orientation, overlay and asset loading state',async t=>{
  const q=await start(t);
  const buttons=()=>[all('.mob-gh-fs-pill').length,all('.entry-fullscreen').length,all('.world-fullscreen').length];
  assert.deepEqual(buttons(),[1,0,0]);
  await press(()=>one('.mob-gh-fs-pill').click());
  assert.deepEqual(buttons(),[0,0,0]);
  await press(()=>document.exitFullscreen());assert.deepEqual(buttons(),[1,0,0]);
  await q.resize(390,844);assert.deepEqual(buttons(),[0,0,0]);
  await q.resize(1440,900,false);assert.deepEqual(buttons(),[0,0,0]);
  await q.resize(844,390);
  await press(()=>child.splash.onOpenUpdates());assert.deepEqual(buttons(),[0,0,0]);
  await press(()=>child.updates.onClose());assert.deepEqual(buttons(),[1,0,0]);
  await press(()=>child.splash.onStart());assert.deepEqual(buttons(),[0,1,0]);
  await q.resize(390,844);assert.deepEqual(buttons(),[0,0,0]);
  await q.resize(1440,900,false);assert.deepEqual(buttons(),[0,0,0]);
  await q.resize(667,375);
  await press(()=>child.login.onSelectSlot(0));assert.deepEqual(buttons(),[0,1,0]);
  const gate=Promise.withResolvers();
  resources.hold=gate.promise;
  await press(()=>child.server.onConfirm(server));
  assert.equal(has('resources'),true);
  assert.deepEqual(buttons(),[0,0,0]);
  await press(()=>gate.resolve());
  q.tick(125);await flush();
  assert.deepEqual(buttons(),[0,0,0]);assert.ok(child.home.mobileFullscreen);
  await q.resize(390,844);assert.equal(child.home.mobileFullscreen,false);
  await q.resize(1440,900,false);assert.equal(child.home.mobileFullscreen,false);
  await q.resize(667,375);assert.equal(child.home.mobileFullscreen,true);
  await press(()=>child.home.onToggleFullscreen());assert.equal(child.home.mobileFullscreen,false);
  assert.deepEqual(buttons(),[0,0,0]);
  await press(()=>document.exitFullscreen());
  await press(()=>child.home.onTravelToMap('route11'));
  assert.equal(has('photo'),false);assert.deepEqual(buttons(),[0,0,0]);
  q.tick(125);await flush();assert.equal(child.home.mobileFullscreen,true);
  await press(()=>one('.festival-door').click());assert.equal(child.home.mobileFullscreen,false);
  await press(()=>child.festival.onClose());assert.equal(child.home.mobileFullscreen,true);
});

test('neither the invitation nor a saved photo can be opened through an account lock',async t=>{
  const q=await start(t);
  await q.world();
  assert.equal(has('photo'),true);
  await press(()=>one('.festival-door').click());
  const retire=child.festival.onSessionError;
  await press(()=>child.festival.onClose());
  assert.equal(has('photo'),true);
  await press(()=>retire(new ApiError({status:412,code:'SLOT_RETIRED',message:'old'})));
  assert.ok(one('#sguard-lock-title'));
  assert.equal(has('photo'),false);
  assert.equal(all('.festival-door,.mob-gh-fs-pill').length,0);
});

test('a battle and a story conversation hide the cottage frame while the player is away',async t=>{
  const q=await start(t);
  await q.world();
  const {npcs}=child.world.map;
  await press(()=>child.world.onTalkNpc(npcs[0]));
  assert.equal(child.world.disabled,true);
  assert.equal(all('.festival-door').length,0);
  assert.equal(has('photo'),false);
  await press(()=>child.world.onEngageWild({speciesId:'mianmianqiu',level:3,isShiny:false}));
  assert.ok(has('battle')||has('classic'));
  assert.equal(has('photo'),false);
  assert.equal(all('.festival-door,.mob-gh-fs-pill').length,0);
});

test('a keyboard return home loads exactly once and never travels from a retired session', async t => {
  const q = await start(t, { map: 'route11' });
  await q.world();
  const warps = () => audio.playSfx.mock.calls.filter(c => c.arguments[0] === 'warp').length;
  const initial = warps();
  for (const flags of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { isComposing: true }]) {
    key('h', flags);
  }
  assert.equal(warps(), initial);
  key('H');
  await flush();
  assert.equal(warps(), initial + 1);
  assert.ok(has('resources'));
  q.tick(121);
  await flush();
  assert.equal(child.world.map.id, 'home');
  await press(() => one('.festival-door').click());
  const lost = child.festival.onSessionError;
  await press(() => child.festival.onClose());
  await press(() => lost(new ApiError({ status: 412, code: 'SLOT_RETIRED', message: 'expired' })));
  assert.equal(one('#sguard-lock-title').textContent, '角色已变更');
  assert.equal(key('Escape'), true);
  key('h');
  await flush();
  assert.equal(warps(), initial + 1);
  assert.equal(has('resources'), false);
  assert.ok(one('#sguard-lock-title'));
});

test('a newer server receipt at the cottage is usable even when all modals are closed', async t => {
  const q = await start(t);
  await q.world();
  const save = structuredClone(child.world.save);
  save.pearls += 101;
  await refused(child.photo.bridge, async () => {
    throw new ApiError({ status: 409, code: 'VERSION_CONFLICT', message: 'changed',
      conflict: { slotIndex: 0, serverVersion: 8, updatedAt: save.updatedAt, save } });
  });
  assert.equal(child.photo.expanded, false);
  assert.ok(document.activeElement !== one('.sguard-gh-conflict-btn'));
  await press(() => one('.sguard-gh-conflict-btn').click());
  assert.equal(child.world.save.pearls, save.pearls);
  assert.equal(child.photo.conflict, false);
  assert.equal(all('.sguard-gh-conflict-btn').length, 0);
  assert.ok(one('.festival-door'));
});

async function startWinningRoom(t, dirty = false) {
  const { default: component } = await import(appURL + '?duet');
  const q = await start(t, { component });
  q.slots[0].storage = [{ ...createSpriteInstance('bobo', 8, { crownTarget: 2, isShiny: false }), nickname: '小浪' }];
  q.slots[0].flags.windchimeFestival = JSON.stringify({ ...book, photo: { street: 1, pair } });
  await q.world();
  const pin = Promise.withResolvers();
  const receipt = Promise.withResolvers();
  const writes = [];
  const posted = [];
  const next = globalThis.fetch;
  const room = { code: '671235', gameId: 'game-1', seed: 0, side: 0, phase: 'won', members: pair,
    moves: [[1, 0], [2, 1], [0, 2]], pending: [null, null], rematchReady: [false, false] };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === '/api/lantern/room') return Response.json({ ok: true, room });
    if (dirty && url === '/api/save/0' && options.method === 'PUT') {
      const sent = JSON.parse(typeof options.body === 'string' ? options.body : gunzipSync(Buffer.from(options.body)).toString());
      writes.push(sent);
      await receipt.promise;
      return Response.json({ ok: true, slotIndex: 0, version: sent.expectedVersion + 1, updatedAt: sent.save.updatedAt });
    }
    if (url !== '/api/actions/festival/photo') return next(url, options);
    const body = JSON.parse(options.body);
    const save = structuredClone(child.world.save);
    save.flags.windchimeFestival = JSON.stringify(book);
    posted.push(body);
    options.signal?.addEventListener('abort', () => pin.reject(new DOMException('cancelled', 'AbortError')), { once: true });
    const result = await pin.promise;
    if (result === 'failed') return Response.json({ error: 'PHOTO_REJECTED', message: '没有挂好' }, { status: 400 });
    return Response.json({ ok: true, slotIndex: body.slotIndex, version: body.expectedVersion + 1, save, result: { hung: true } });
  });
  t.mock.method(HTMLCanvasElement.prototype, 'getContext', () => ({ clearRect() {} }));
  const previous = { Image, requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
  t.after(() => { Object.assign(globalThis, previous); });
  globalThis.Image = class { set src(_value) { queueMicrotask(() => this.onload?.()); } };
  globalThis.requestAnimationFrame = () => 41;
  globalThis.cancelAnimationFrame = () => {};
  window.matchMedia = query => ({ matches: query.includes('reduced-motion'), media: query });
  if (dirty) await press(() => child.world.onMotionChange({ x: 232, y: 253, facing: 'right', dirY: 0, moving: false }));
  await press(() => one('.festival-door').click());
  for (let i = 0; i < 100 && !all('.lf-menu button').length; i++) await flush();
  choose('双人守灯'); await flush();
  const action = one('[data-hang-photo]');
  act(() => { action.click(); action.click(); });
  await flush();
  if (dirty) {
    for (let i = 0; i < 100 && !writes.length; i++) await flush();
    assert.equal(writes.length, 1);
    assert.deepEqual(posted, []);
  } else assert.deepEqual(posted, [{ action: 'hang', gameId: room.gameId, street: 0, slotIndex: 0, expectedVersion: 7 }]);
  assert.equal(action.textContent, '正在挂好…');
  return { ...q, pin, posted, writes, receipt };
}

test('a pending duet portrait cannot be left by button or keyboard before a subsequent storage release', async t => {
  const { pin, posted } = await startWinningRoom(t);
  assert.equal(button('暂离').disabled, true);
  choose('暂离');
  assert.equal(key('Escape'), true);
  key('p');
  await flush();
  assert.equal(one('[data-lantern-view]').dataset.lanternView, 'duet');
  assert.equal(child.world.disabled, true);
  assert.equal(all('.lf-frame, .festival-door, .party-hd-backdrop, .v2-pt-backdrop').length, 0);
  await press(() => pin.resolve('ok'));
  assert.equal(button('暂离').disabled, false);
  assert.equal(button('已挂在小屋').disabled, true);
  choose('暂离'); await flush();
  choose('回到岛上'); await flush();
  assert.equal(child.world.disabled, false);
  assert.equal(child.photo.photo.street, 0);
  await press(() => child.home.onOpenModal({ kind: 'party' }));
  for (let i = 0; i < 100 && !all('[data-modal="party"]').length; i++) await flush();
  choose(/^(?:打开)?精灵仓库/);
  choose(/小浪/); choose(/^(?:爱心放生|放生精灵)$/); choose('确认放生');
  await flush();
  assert.equal(child.world.save.storage.length, 0);
  assert.equal(child.world.save.v3.releasedCount, 1);
  assert.deepEqual(JSON.parse(child.world.save.flags.windchimeFestival).photo, book.photo);
  assert.equal(posted.length, 1);
});

test('an unsuccessful portrait request unlocks the street and leaves the old photo in place', async t => {
  const { pin } = await startWinningRoom(t);
  await press(() => pin.resolve('failed'));
  assert.equal(button('暂离').disabled, false);
  assert.equal(button('替换小屋合照').disabled, false);
  key('Escape');
  assert.equal(one('[data-lantern-view]').dataset.lanternView, 'street');
  key('Escape');
  assert.equal(child.photo.photo.street, 1);
});

test('a stalled photo unlocks the street after the room deadline and never replaces the frame on failure', async t => {
  const { tick, posted } = await startWinningRoom(t);
  tick(9999); await flush();
  assert.equal(button('暂离').disabled, true);
  tick(1); await flush();
  assert.equal(button('暂离').disabled, false);
  assert.equal(one('[data-hang-photo]').textContent, '替换小屋合照');
  assert.equal(posted.length, 1);
  choose('暂离'); await flush();
  choose('回到岛上'); await flush();
  assert.equal(child.photo.photo.street, 1);
});

test('a blocked save before the photo cannot lock the player indefinitely or post the frame after leaving', async t => {
  const { receipt, posted, tick, writes } = await startWinningRoom(t, true);
  assert.equal(writes[0].expectedVersion, 7);
  tick(9999); await flush();
  assert.equal(button('暂离').disabled, true);
  tick(1); await flush();
  assert.equal(button('暂离').disabled, false);
  key('Escape'); key('Escape'); await flush();
  assert.equal(child.world.disabled, false);
  assert.equal(child.photo.photo.street, 1);
  await press(() => receipt.resolve());
  assert.deepEqual(posted, []);
  assert.equal(writes.length, 1);
  assert.deepEqual(child.world.save.pos, { x: 232, y: 253 });
  assert.equal(child.photo.photo.street, 1);
});

test('a photo waits for a pending movement save and uses its newer version if it finishes in time', async t => {
  const { pin, receipt, posted, tick, writes } = await startWinningRoom(t, true);
  tick(9000); await flush();
  assert.equal(posted.length, 0);
  await press(() => receipt.resolve());
  assert.equal(writes.length, 1);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].expectedVersion, 8);
  tick(1500); await flush();
  assert.equal(button('暂离').disabled, true);
  await press(() => pin.resolve('ok'));
  assert.equal(button('暂离').disabled, false);
  assert.equal(button('已挂在小屋').disabled, true);
});

const startLetter = async () => {
  await press(() => one('[aria-label="意见信箱"]').click());
  for (let i = 0; i < 100 && !all('textarea[aria-label="信件内容"]').length; i++) await flush();
  return one('textarea[aria-label="信件内容"]');
};
function writeLetter(value) {
  const field = one('textarea[aria-label="信件内容"]');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const blankRoster = [null, null, null];

test('unsent text belongs to one login, including when the next user opens the box in the same page', async t => {
  await start(t);
  await press(() => child.splash.onStart());
  assert.equal(child.login.authUser.id, trainer.id);
  const a = await startLetter();
  assert.equal(a.value, '');
  writeLetter('本机测试草稿甲');
  choose('画面遮挡');
  choose('先存草稿'); await flush();
  assert.equal((await startLetter()).value, '本机测试草稿甲');
  assert.equal(one('.v2-kit-tabs button[aria-pressed=true]').textContent.trim(), '画面遮挡');
  choose('先存草稿'); await flush();
  await press(() => child.login.onLogout());
  assert.equal(child.login.authUser, null);
  assert.equal((await startLetter()).value, '');
  assert.equal(one('.v2-kit-tabs button[aria-pressed=true]').textContent.trim(), '玩法建议');
  writeLetter('本机临时游客');
  // The form can be open while an authentication response arrives.
  await press(() => child.login.onAuthSuccess({ ...trainer, id: 322, quwanId: '70000322', username: 'local-new' }, blankRoster));
  assert.equal(one('textarea[aria-label="信件内容"]').value, '');
  writeLetter('草稿乙');
  choose('先存草稿'); await flush();
  assert.equal((await startLetter()).value, '草稿乙');
  choose('清空草稿');
});

test('guest feedback never reports a previous or placeholder account, even after a new-role invitation', async t => {
  await start(t, { auth: false });
  const sent = [];
  const earlier = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url !== '/api/feedback') return earlier(url, init);
    const { quwanId, nickname } = JSON.parse(init.body);
    sent.push([quwanId, nickname]);
    return Response.json({ ok: true });
  });
  await press(() => child.splash.onStart());
  assert.equal(child.login.authUser, null);
  const submit = async () => {
    await startLetter();
    writeLetter('本机验证投递边界');
    choose('投递信件'); await flush();
    choose('继续冒险'); await flush();
  };
  await submit();
  assert.deepEqual(sent, [[null, null]]);
  await press(() => child.login.onAuthSuccess(trainer, blankRoster));
  await submit();
  assert.deepEqual(sent.at(-1), [trainer.quwanId, trainer.displayName]);
  await press(() => child.login.onCreateNew(0, trainer.quwanId));
  await press(() => child.server.onBack());
  assert.equal(page(), 'login');
  await press(() => child.login.onLogout());
  await submit();
  assert.deepEqual(sent.at(-1), [null, null]);
});

test('a reply to an earlier session cannot clear another trainer’s letter, including when switching without closing the box', async t => {
  await start(t);
  const prior = globalThis.fetch;
  const wait = Promise.withResolvers();
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url !== '/api/feedback') return prior(url, init);
    const body = JSON.parse(init.body);
    sent.push([body.nickname, body.quwanId]);
    if (sent.length === 1) await wait.promise;
    return Response.json({ ok: true });
  });
  await press(() => child.splash.onStart());
  await startLetter(); writeLetter('等待回音');
  choose('投递信件'); await flush();
  assert.ok(document.body.textContent.includes('正在投递明信片'));
  const b = { ...trainer, id: 323, username: 'test-river', displayName: '', quwanId: '70000323' };
  await press(() => child.login.onAuthSuccess(b, blankRoster));
  assert.equal(one('textarea[aria-label="信件内容"]').value, '');
  writeLetter('新草稿');
  choose('先存草稿'); await flush();
  await press(() => wait.resolve());
  assert.equal((await startLetter()).value, '新草稿');
  choose('投递信件'); await flush();
  assert.deepEqual(sent, [[trainer.displayName, trainer.quwanId], [b.username, b.quwanId]]);
});

test('a letter from the cottage uses the selected trainer’s name and the active account', async t => {
  const q = await start(t);
  await q.world();
  const earlier = globalThis.fetch;
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url !== '/api/feedback') return earlier(url, init);
    const { mapId, quwanId, nickname } = JSON.parse(init.body);
    sent.push([mapId, quwanId, nickname]);
    return Response.json({ ok: true });
  });
  await press(() => child.home.onOpenModal({ kind: 'feedback' }));
  writeLetter('模拟反馈');
  choose('投递信件'); await flush();
  assert.deepEqual(sent, [['home', trainer.quwanId, q.slots[0].playerName]]);
  choose('继续冒险'); await flush();
  assert.equal(all('textarea[aria-label="信件内容"]').length, 0);
});

for (const [step, title] of [[1, '精灵捕捉'], [2, '世界地图'], [3, '我的小屋'],
  [4, '对战中心'], [5, '主宠超进化']]) {
  test('the world map passes the same tutorial milestone to HomeHud at milestone ' + step, async t => {
    const q = await start(t, { map: 'route11', progress: step });
    await q.world();
    assert.equal(child.home.mapId, 'route11');
    assert.equal(child.home.tutorialStep, step);
    assert.equal(child.home.currentTutDef.upcomingLabel, title);
    assert.ok(child.home.currentTutDef.hint.length > 0);
  });
}

test('a retired-role prompt owns keyboard input across rotation and returns control after reselection', async t => {
  const q = await start(t);
  await q.world();
  await q.resize(390, 844);
  assert.equal(child.world.disabled, false);
  await press(() => one('.festival-door').click());
  const report = child.festival.onSessionError;
  await press(() => child.festival.onClose());
  assert.equal(child.world.disabled, false);
  await press(() => report(new ApiError({ status: 412, code: 'SLOT_RETIRED', message: 'expired' })));
  const dialog = one('[aria-labelledby="sguard-lock-title"]');
  const action = dialog.querySelector('button');
  for (const [width, height] of [[390, 844], [844, 390], [1280, 720]]) {
    await q.resize(width, height, width < 1024);
    // The world listens on window, so an inert DOM subtree alone cannot
    // keep it from consuming Space or reacting to movement keys.
    assert.equal(child.world.disabled, true);
    assert(one('.stage-scaler').hasAttribute('inert'));
    assert.equal(dialog.closest('.game-stage'), null);
    assert.equal(has('rotate'), false);
    assert.equal(document.activeElement, action);
    assert.equal(key('Escape'), true);
  }
  await press(() => action.click());
  await q.world(1);
  assert.equal(child.world.save.slotIndex, 1);
  assert.equal(child.world.disabled, false);
  assert(!one('.stage-scaler').hasAttribute('inert'));
  assert.equal(all('#sguard-lock-title').length, 0);
});
