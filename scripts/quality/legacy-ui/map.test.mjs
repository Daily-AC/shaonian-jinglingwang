import { expectRender } from '../rendered.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, click, one } from '../dom.mjs';
import { choose, findButton, game, text } from '../menus/kit.mjs';
import { configuredModule, moduleUrl } from '../media/load-router.mjs';
import { WorldMapModal } from '../../../src/components/WorldMapModal.tsx';
import { MAPS } from '../../../src/data/world.ts';

const card = () => one('.w24-map-card');
const pin = id => one('.w24-map-frame > button[aria-label^="' + (id === 'gym_steel' ? '钢烈道馆' : MAPS[id].name) + '"]');
const focus = item => act(() => item.focus());
const mouse = (item,event) => act(() => { item.dispatchEvent(new MouseEvent(event,{ bubbles:true })); });
const fail = el => act(() => {el.dispatchEvent(new Event('error'));});
const count = selector => all('.w24-map-frame > svg > g > line'+selector).length;

function open(t, extra={}, Panel=WorldMapModal) {
  const b=game(t);
  const patch=b.open(Panel,{currentMapId:'home',serverName:'测试一服',earnedBadges:[],onTravel:b.action('go'),...extra});
  return {b,patch};
}

test('the current home, both starting routes and locked destination remain distinguishable',async t=>{
  const {b,patch}=open(t);
  assert.equal(one('[role=dialog]').ariaLabel,'世界地图');
  assert.match(text(),/测试一服.*光照会勋章 0 \/ 12/);
  assert.match(one('.tour-atlas').textContent, /环岛巡礼.*进度 0\/5 馆/);
  assert.equal(pin('gym_steel').ariaLabel,'钢烈道馆');
  assert.ok(pin('gym_steel').textContent.includes('钢烈道馆'));
  assert.equal(all('.w24-map-frame > button').length,13);
  assert.equal(count(''),24);
  assert.equal(count('[stroke="#FFE888"]'),12);
  assert.equal(pin('home').ariaLabel,'源深镇 · 我的小屋（当前位置）');
  assert.equal(pin('home').style.zIndex,'9');
  assert.ok(pin('home').querySelector('.w24-map-current-pulse'));
  assert.match(card().textContent,/起点小屋.*休憩养成.*当前位置/);
  assert.match(one('img[alt=当前位置]').src,/v2\/onboarding\/trainer_boy_v2\.png$/);
  assert.equal(card().style.right,'10px');
  assert.equal(all('.w24-map-card img').length,0);
  expectRender(one('[role=dialog]'), '12bbcc86173bc30582e752b4a8c320c778f47cab42f3b6f1aabce84a3fff3c3b', 'home, routes and category legend');
  patch({playerGender:'F', activeQuestMapId:'route11', lockedMapIds:['route11','eco_bamboo','eco_ice']});
  assert.match(one('img[alt=当前位置]').src,/v2\/onboarding\/trainer_girl_v2\.png$/);
  assert.equal(count('[stroke="#94A3B8"]'),2);
  assert.equal(pin('route11').ariaLabel,'11 号公路（未解锁）');
  assert.equal(pin('route11').style.cursor,'not-allowed');
  assert.equal(pin('route11').style.zIndex,'8');
  assert.ok(!pin('route11').querySelector('.w24-map-beacon-ring'));
  await click(pin('route11'));
  assert.match(card().textContent,/击败上一座道馆解锁/);
  assert.ok(!findButton('立刻前往'));
  expectRender(one('.w24-map-frame'), '7469911f5eb076d1a5aa97db80faf433e7317399b9e392d6e385993682d46589', 'locked route and disallowed links');
  assert.deepEqual(b.events,[]);
  assert.ok(!b.effects.includes('warp'));
  for(const id of ['eco_bamboo','eco_ice']){
    const spot=pin(id);
    assert.doesNotMatch(spot.ariaLabel,/未解锁/);
    focus(spot);
    assert.match(card().textContent,/生态区开放中.*3×/);
    await click(spot);
  }
  assert.deepEqual(b.events,[['go','eco_bamboo'],['go','eco_ice']]);
  assert.equal(b.effects.filter(s=>s==='warp').length,2);
  for (const image of [one('img[alt=趣丸岛世界地图]'),one('img[alt=当前位置]'),one('.w24-map-sprite-chip img')]) {
    fail(image);
    assert.equal(image.dataset.cdnFallbackApplied,'1');
  }
  await choose('关闭');
  assert.deepEqual(b.events.at(-1),['close']);
});

test('hover previews the wild encounter range and focuses the correct destination after mouse leave',async t=>{
  const {b,patch}=open(t,{currentMapId:'shanbei',earnedBadges:['badge_victory','badge_flame','badge_forest']});
  assert.match(card().textContent,/徽章 1\/1.*野外 Lv\.6–11 · 馆战 Lv\.9.*胜利勋章 · 已获/);
  mouse(pin('route11'),'mouseover');
  assert.deepEqual(all('.w24-map-sprite-chip').map(el=>el.title),[
    '小顺 Lv.3-5','棉棉球 Lv.3-5','波波 Lv.3-5','钻地鼠 Lv.4-5',
  ]);
  assert.equal(pin('route11').style.zIndex,'7');
  assert.ok(pin('route11').querySelector('.w24-map-beacon-ring'));
  focus(pin('lanxing'));
  assert.match(card().textContent,/野外公路/);
  mouse(pin('route11'),'mouseout');
  assert.match(card().textContent,/蓝星镇.*徽章 1\/2.*馆战 Lv\.15–45.*烈焰勋章 · 已获/);
  assert.equal(all('.w24-map-sprite-chip').length,4);
  expectRender(one('.w24-map-frame'), 'a66455775d25b020ff6666389c8188663efe49323d6c7819bceeb9ee85932368', 'town with two gym badges and a selected route');
  await choose('立刻前往');
  assert.deepEqual(b.events,[['go','lanxing']]);
  focus(pin('chunlei'));
  assert.equal(card().style.left,'10px');
  assert.equal(card().style.right,'');
  assert.match(card().textContent,/森林勋章 · 已获/);
  patch({currentMapId:'chunlei',activeQuestMapId:'chunlei'});
  assert.match(pin('chunlei').textContent,/你在这里.*主线目标/);
  assert.ok(!pin('chunlei').querySelector('.w24-map-beacon-ring'));
});

test('a quest can reveal an otherwise hidden gym and place markers on every side of the map', t=>{
  const {patch}=open(t);
  for (const [id, label] of [
    ['manor','自由探索'],['route11','野外公路'],['shanbei','胜利勋章'],['gym_victory','胜利道馆'],
    ['gym_steel','钢烈勋章'],['gym_forest','森林道馆'],['qijie','大地勋章'],
    ['route15','温泉公路'],['battle_center','Lv.15–100 · 五大玩法'],['shenshou','传说领域'],
  ]) {
    patch({activeQuestMapId:id});
    const spot=pin(id);
    assert.match(spot.textContent,/主线目标/);
    assert.ok(spot.querySelector('.w24-map-beacon-ring'));
    focus(spot);
    assert.ok(card().textContent.includes(label));
    const marker=[...spot.children].find(el=>el.textContent==='主线目标');
    const side={ manor:'bottom', route11:'right', shanbei:'left', gym_victory:'bottom', gym_steel:'top' }[id];
    if (side) assert.match(marker.style[side],/^calc\(100%/);
    const position=spot.style;
    assert.equal(position.left,MAPS[id].worldMapPos.x+'%');
    assert.equal(position.top,MAPS[id].worldMapPos.y+'%');
  }
  assert.ok(all('.w24-map-sprite-chip--boss').length>0);
  expectRender(one('.w24-map-frame'), '4a00c023f66fe470d0dbc225200e1373ca949c2eaa0c56588d4947e59577d0a1', 'legendary mountain and boss preview');
  patch({currentMapId:'gym_victory',activeQuestMapId:null});
  assert.match(pin('gym_victory').ariaLabel,/当前位置/);
  assert.ok(!findButton('森林道馆'));
});

test('a partial map catalogue tolerates a retired route, uncluttered duplicate previews and old gym links',async t=>{
  const {WorldMapModal:Panel}=await configuredModule(moduleUrl('../../../src/components/WorldMapModal.tsx'),{},
    {'../data/world.ts':'../legacy-ui/partial-island.mjs'});
  const {patch}=open(t,{currentMapId:'retired'},Panel);
  assert.match(card().textContent,/我的小屋/);
  assert.equal(count(''),20);
  patch({currentMapId:'shanbei'});
  focus(pin('route11'));
  assert.match(card().textContent,/扇贝镇.*徽章 0\/1/);
  focus(pin('shenshou'));
  assert.match(card().textContent,/推荐 Lv\.48–52/);
  focus(one('[aria-label="临时营地"]'));
  assert.match(card().textContent,/临时营地区域野外 Lv\.7立刻前往/);
  assert.equal(card().style.right,'10px');
  assert.deepEqual(all('.w24-map-sprite-chip').map(el=>el.title),[
    '火芯兔 Lv.5','波波 Lv.7','可乐冰 传说','火爆兔 Lv.12',
  ]);
  assert.equal(all('.w24-map-sprite-chip--boss').length,2);
  expectRender(card(), '036907426b593be8edd047f7b78cecbb01240828f34e22b9aa3261a891a3ec91', 'partial catalogue with unique previews');
});

test('the fallback chart previews every locked stop and offers the first missing gym',async t=>{
  const {b}=open(t,{currentMapId:'gym_steel',earnedBadges:['badge_victory']});
  assert.match(card().textContent,/钢烈道馆.*第 5 馆 · 通往环岛巡礼/);
  await click(one('.tour-atlas'));
  assert.equal(all('.w24-map-frame').length,0);
  assert.equal(all('[data-tour]').length,19);
  assert.equal(all('.tour-paths line').length,18);
  assert.match(one('.tour-progress').textContent,/1\/5.*烈焰、大地、森林、钢烈/);
  await click(one('[data-tour="saifan"]'));
  assert.match(one('.tour-note').textContent,/赛番市.*去挑战烈焰道馆/);
  assert.deepEqual(b.events,[]);
  await click(one('.tour-go'));
  assert.deepEqual(b.events,[['go','lanxing']]);
  await click(one('.tour-mainland'));
  assert.equal(all('[data-tour]').length,0);
  assert.equal(pin('gym_steel').ariaLabel,'钢烈道馆（当前位置）');
});
