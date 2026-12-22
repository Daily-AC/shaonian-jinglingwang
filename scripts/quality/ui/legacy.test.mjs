import assert from 'node:assert/strict';
import test from 'node:test';
import '../dom.mjs';
import { MAPS } from '../../../src/data/world.ts';
import { SHANBEI_SCENE } from '../../../src/data/scenery.ts';

test('the shanbei scene is a safe backdrop even if a landmark lacks a map record',async()=>{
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
    assert.equal(missing.sceneryPath,SHANBEI_SCENE);
    assert.equal(missing.fullName,missing.shortName);
    assert.equal(missing.wildLevelRange,null);
    assert.equal(retry.WORLD_MAP_LANDMARK_BY_ID.shanbei.wildLevelRange,null);
  } finally {
    MAPS.route11=old;MAPS.shanbei=second;
  }
});

test('story runtime keeps the shanbei fallback and map music resolution distinct',async()=>{
  const s=await import('../../../src/v2/overworld/storyRuntime.ts');
  assert.equal(s.resolveStoryBackdrop('route11'),MAPS.route11.bgImage);
  assert.equal(s.resolveStoryBackdrop('removed'),SHANBEI_SCENE);
  assert.equal(s.resolveStoryBackdrop(),SHANBEI_SCENE);
  assert.equal(s.resolveStoryMusicTrack(),MAPS.shanbei.musicTrack);
  assert.equal(s.resolveStoryMusicTrack('home'),MAPS.home.musicTrack);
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
