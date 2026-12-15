import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { act, click, label, mount, one, unmount } from '../dom.mjs';
import { MAPS } from '../../../src/data/world.ts';
import { HARBOR_SCENE } from '../../../src/data/scenery.ts';
import { fixture } from './map-boundary.mjs';

test('unloaded and missing destinations show the correct cover while cached destinations switch directly',async t=>{
  window.history.replaceState({},'', '/?v2=1&screen=home_hud');
  window.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});
  globalThis.requestAnimationFrame=window.requestAnimationFrame.bind(window);
  globalThis.cancelAnimationFrame=window.cancelAnimationFrame.bind(window);
  t.mock.method(HTMLCanvasElement.prototype,'getContext',()=>null);
  const root=new URL('../../../src/v2/V2Root.tsx', import.meta.url).href;
  const stubs=new Set(['./overworld/OverworldV2.tsx','./onboarding/LoadingV2.tsx',
    './runtime/scenePrewarmer.ts','./screens/worldMapStage.ts']);
  const hook=registerHooks({
    resolve(specifier,context,next){
      if(context.parentURL===root&&stubs.has(specifier))return next(new URL('./map-boundary.mjs',import.meta.url).href,context);
      return next(specifier,context);
    },
    load(url,ctx,next){
      const result=next(url,ctx);
      if(url!==root)return result;
      return {...result, source:'import.meta.env = { VITE_PROD_LOCKDOWN: "0", VITE_LAB_PUBLIC: "0" };\n'+result.source};
    },
  });
  const { V2Root }=await import(root).finally(()=>hook.deregister());
  await act(async()=>{mount(V2Root);});
  assert.equal(fixture.renders.at(-1),'home');
  click(label('route11'));
  assert.equal(one('[aria-label=地图加载] img').getAttribute('src'),MAPS.route11.bgImage);
  assert.ok(one('[aria-label=地图加载] img').alt.includes(MAPS.route11.name));
  click(label('进入'));
  assert.equal(fixture.renders.at(-1),'route11');
  click(label('missing-map'));
  assert.equal(one('[aria-label=地图加载] img').getAttribute('src'),HARBOR_SCENE);
  assert.ok(one('[aria-label=地图加载] img').alt.includes('missing-map'));
  unmount();
  fixture.warm=true;
  mount(V2Root);
  click(label('shanbei'));
  assert.equal(fixture.renders.at(-1),'shanbei');
  click(label('home'));
  assert.equal(fixture.renders.at(-1),'home');
});

test('the harbor is a safe backdrop even if a landmark lacks a map record',async()=>{
  const maps=await import('../../../src/v2/screens/worldMapData.ts');
  const { WORLD_MAP_LANDMARKS: places, getLandmarkConciseStatus: status } = maps;
  for(const place of places){
    assert.equal(maps.WORLD_MAP_LANDMARK_BY_ID[place.id],place);
    assert.equal(place.sceneryPath,MAPS[place.id].bgImage);
    if(place.gymLeader) {
      const {badgeName,badgeId,recommendedLevel}=place.gymLeader;
      assert.deepEqual(status(place,[badgeId]),{label:badgeName+' · 已获得',tone:'badge-done'});
      assert.deepEqual(status(place,[]),{label:badgeName+' · 推荐 Lv.'+recommendedLevel,tone:'badge-open'});
    }
  }
  assert.deepEqual(status({shinyBoost:true,wildLevelRange:'Lv.8–10'},[]),{label:'异色概率 UP · Lv.8–10',tone:'eco'});
  assert.deepEqual(status({utilityHint:'庄园'},[]),{label:'庄园',tone:'utility'});
  assert.deepEqual(status({wildLevelRange:'Lv.4–5'},[]),{label:'野生出没 · Lv.4–5',tone:'wild'});
  assert.deepEqual(status({},[]),{label:'趣丸岛探索地标',tone:'utility'});
  const old=MAPS.route11,second=MAPS.shanbei;
  try {
    delete MAPS.route11;
    MAPS.shanbei={...second,subtitle:'扇贝镇 · ',wildSpawns:[{minLevel:9,maxLevel:3}]};
    const retry=await import('../../../src/v2/screens/worldMapData.ts?incomplete');
    const missing=retry.WORLD_MAP_LANDMARK_BY_ID.route11;
    assert.equal(missing.sceneryPath,HARBOR_SCENE);
    assert.equal(missing.fullName,missing.shortName);
    assert.equal(missing.wildLevelRange,null);
    assert.equal(retry.WORLD_MAP_LANDMARK_BY_ID.shanbei.wildLevelRange,null);
  } finally {
    MAPS.route11=old;MAPS.shanbei=second;
  }
});

test('story presentation keeps the harbor fallback, chapter covers and battle labels distinct',async()=>{
  const v=await import('../../../src/features/story/storyVisuals.tsx');
  const s=await import('../../../src/v2/overworld/storyRuntime.ts');
  assert.equal(v.getChapterBannerImage(9),HARBOR_SCENE);
  assert.equal(v.getChapterBannerImage(-2),v.STORY_PROLOGUE_ART);
  assert.equal(v.getChapterBannerImage(999),v.STORY_CH1_ART);
  assert.equal(v.getEpisodeBackdropFallback(0),v.STORY_PROLOGUE_ART);
  assert.equal(v.getEpisodeBackdropFallback(5),v.STORY_CH1_ART);
  assert.equal(v.getEpisodeBackdropImage({chapter:0,mapId:'shanbei'}),v.STORY_PROLOGUE_ART);
  assert.equal(v.getEpisodeBackdropImage({chapter:1}),v.STORY_CH1_ART);
  assert.equal(v.getEpisodeBackdropImage({chapter:9,mapId:'route11'}),MAPS.route11.bgImage);
  assert.equal(v.getEpisodeBackdropImage({chapter:9,mapId:'removed'}),HARBOR_SCENE);
  assert.equal(v.getEpisodeBackdropImage({chapter:9}),HARBOR_SCENE);
  assert.equal(s.resolveStoryBackdrop('route11'),MAPS.route11.bgImage);
  assert.equal(s.resolveStoryBackdrop('removed'),HARBOR_SCENE);
  assert.equal(s.resolveStoryBackdrop(),HARBOR_SCENE);
  assert.equal(s.resolveStoryMusicTrack(),MAPS.shanbei.musicTrack);
  assert.equal(s.resolveStoryMusicTrack('home'),MAPS.home.musicTrack);
  assert.equal(v.formatEpisodeNumberLabel({seq:1}),'第 1 集');
  assert.deepEqual(['gym','boss','rival','wild'].map(v.getBattleKindLabel),
    ['道馆正式考核','强敌试炼对决','伙伴切磋对战','野外精灵切磋']);
  const palettes = new Set(['shenshou','eco_ice','gym_forest','gym_steel','home'].map(id=>v.getStoryStageBackdrop('冒险',id)));
  assert.equal(palettes.size,5);
  assert.equal(v.getStoryStageBackdrop('传说'),v.getStoryStageBackdrop('冒险','shenshou'));
  assert.equal(v.getStoryStageBackdrop('冒险','eco_bamboo'),v.getStoryStageBackdrop('冒险','gym_forest'));
  assert.ok(!palettes.has(v.getStoryStageBackdrop('极英团')));
});
test('the standalone victory plate has the windmill stage, an embedded plate keeps its parent background',async()=>{
  const {renderToStaticMarkup}=await import('react-dom/server');
  const {createElement}=await import('react');
  const {buildDemoVictorySummary}=await import('../../../src/v2/postbattle/postBattleTypes.ts');
  const {BattleVictoryPlate}=await import('../../../src/v2/postbattle/BattleSettlementV2.tsx');
  const summary=buildDemoVictorySummary();
  const template=document.createElement('template');
  for (const standalone of [false,true]){
    template.innerHTML=renderToStaticMarkup(createElement(BattleVictoryPlate,{standalone,summary,onContinue:()=>{}}));
    const bg=template.content.querySelector('.v2-pb-standalone-bg');
    assert.equal(!!bg,standalone);
    if(standalone){
      assert.equal(bg.getAttribute('src'),'./assets/maps/battle_route11_windmill.75d54a7f.jpg');
      assert.equal(bg.getAttribute('aria-hidden'),'true');
    }
  }
});
