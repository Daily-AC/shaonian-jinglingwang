import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawingSurface } from '../canvas.mjs';
import { audio } from '../../../src/engine/audio.ts';
import { createHomeSceneRenderer } from '../../../src/components/scenes/homeSceneRenderer.ts';
import { createRoute11SceneRenderer } from '../../../src/components/scenes/route11SceneRenderer.ts';
import { SPECIES } from '../../../src/data/sprites.ts';
import { TYPE_META } from '../../../src/data/typeChart.ts';

// Compare a few reviewed Canvas frames after the geometry and interaction checks.
function check(surface, name, hash) {
  assert.equal(surface.digest(), hash, name);
  surface.reset();
}

const sample = {
  id:'first',speciesId:'huoxintu',x:360,y:280,targetX:360,targetY:280,
  phase:0.7,facing:'right',level:5,isShiny:false,
};
function stage(t) {
  const surface = drawingSurface();
  const sounds = [];
  t.mock.method(audio, 'playSfx', name => sounds.push(name));
  for (const name of ['clip','rect']) Object.defineProperty(surface.ctx, name, {
    value:(...args)=>surface.trace.push([name,...args]),
  });
  const frame = (overrides={}) => {
    surface.reset();
    return {
      ctx:surface.ctx, time:1.25, dt:0.02, playerX:480, playerY:280, playerMoving:false,
      hoverKind:null, hoverId:null, bgImg:null, tutorialStep:0, wilds:[sample], ...overrides,
    };
  };
  return {...surface, frame, sounds};
}

test('home light follows the player and keeps the entire floor visible even before the backdrop loads', t => {
  const room=createHomeSceneRenderer(), q=stage(t);
  assert.equal(room.getAmbientMotionCount(),4);
  room.drawBackgroundAndLight(q.frame());
  assert.deepEqual(q.calls('fillRect'),[[0,0,1280,720]]);
  assert.deepEqual(q.calls('stop').slice(0,2),[[0,'#FFE7B2'],[1,'#CE8240']]);
  assert.equal(q.calls('ellipse').length,6);
  check(q,'sunlit cottage placeholder','363b5c6e345548d5e3705d9a1e7e40a18fbce8031177077521c3d0aa76d980f7');
  room.drawBackgroundAndLight(q.frame({time:4.75,playerX:120,playerY:140,bgImg:{src:'cottage'}}));
  assert.deepEqual(q.calls('drawImage'),[['cottage',0,0,1280,720]]);
  assert.equal(q.calls('ellipse').at(-1)[0],160);
  check(q,'warm floor and moving hearth','940a919ac928b68297f6fb212f819c4a1d4133f2e90c97f772b7cfa20208a321');
});

test('the cottage lights its six shortcuts only after the tutorial and highlights exactly the hovered one', t => {
  const room=createHomeSceneRenderer(), q=stage(t);
  const draw=extra=>room.drawForegroundAtmosphere(q.frame(extra));
  draw({tutorialStep:5,hoverKind:'shortcut',hoverId:'wheel'});
  assert.equal(q.calls('arc').length,72);
  assert.deepEqual(q.calls('arc')[0].slice(0,2),[1280,720]);
  assert.equal(q.calls('createRadialGradient').length,0);
  check(q,'three independent layers of dust','69b4023b076c409767e405cee3456c2d4544c4c9a764f7cc288545a4615b9855');
  // A backwards host delta at the boundary must not send a mote off the canvas.
  draw({tutorialStep:6,dt:-0.02,hoverKind:'npc',hoverId:'wheel'});
  assert.deepEqual(q.calls('arc')[0].slice(0,2),[0,0]);
  assert.equal(q.calls('createRadialGradient').length,6);
  assert.equal(q.calls('arc').length,78);
  check(q,'unlocked shortcuts at rest','a4debbd0a2f9a7a4bbabd50f6328685efae41c5678e61fd5f3082c6fd91cbef5');
  for (const [name,x] of [['wheel',149],['feast',261],['costume',451],['iv',683],['breed',835],['hatch',1085]]) {
    draw({tutorialStep:7,hoverKind:'shortcut',hoverId:name});
    assert.equal(q.calls('createRadialGradient').length,10);
    assert.equal(q.calls('arc').length,82);
    assert.equal(q.calls('ellipse').length,1);
    assert.equal(Math.round(q.calls('ellipse')[0][0]), x);
  }
  check(q,'hatchery hover ring and moving sparks','ef9532fb906a34b74a9427a00215d617a0b32f05b294dec926feb597d07494b0');
});

test('wood steps respect the 290 ms interval, a pause and a clock rewind', t => {
  const room=createHomeSceneRenderer(), q=stage(t);
  const step=(time, playerMoving=true)=>room.onFootstep(q.frame({time,playerMoving}));
  step(0);step(0.289);
  assert.deepEqual(q.sounds,['footstepWood']);
  step(0.29);step(0.31,false);step(0.32);step(0.02);
  assert.deepEqual(q.sounds,Array(4).fill('footstepWood'));
});

test('the road background stays locked to map coordinates as clouds follow player motion', t => {
  const road=createRoute11SceneRenderer(), q=stage(t);
  assert.equal(road.getAmbientMotionCount(),4);
  road.drawBackgroundAndLight(q.frame());
  assert.deepEqual(q.calls('stop').slice(0,3),[[0,'#6BC0F2'],[0.45,'#B2E4FF'],[1,'#79C455']]);
  assert.equal(q.calls('clip').length,1);
  assert.equal(q.calls('ellipse').length,6);
  check(q,'fallback meadow and moving sky','147f637120e7c5f79ee50d8044404a687715237be9e4c11730d99f3b6f18330b');
  const paint=(playerX,time,dt)=>road.drawBackgroundAndLight(q.frame({playerX,time,dt,bgImg:{src:'road'}}));
  paint(900,7.2,0.03);
  assert.deepEqual(q.calls('drawImage'),[['road',0,0,1280,720]]);
  check(q,'eastern parallax','5b174b165e29b4ccbeb3db2a3d9e01f4e846d2131ae663168cd3652866d6b40b');
  paint(-100,59,2);
  assert.deepEqual(q.calls('drawImage'),[['road',0,0,1280,720]]);
  check(q,'western parallax after resume','c25de800e5e5cccbf308bfdcee6bd795d82e8a36006a073d4d2bcfda37689269');
});

test('roadside grass boundaries select different sound and footprint effects from the central path', t => {
  const q=stage(t);
  t.mock.method(Math,'random',()=>0.25);
  const road=createRoute11SceneRenderer();
  const step=(playerX,playerY,time,playerMoving=true)=>road.onFootstep(q.frame({playerX,playerY,time,playerMoving}));
  const draw=time=>road.drawForegroundAtmosphere(q.frame({time,dt:0.04}));
  step(480,350,0);
  step(460,350,0.23);
  draw(0.04);
  assert.deepEqual(q.sounds,['footstepSand']);
  assert.equal(q.calls('arc').length,45);
  assert.equal(q.calls('ellipse').length,0);
  check(q,'sand dust with three puffs','712679d0d13efa47c9f59c2855b6f2b0dab3cbbd8e76816560ccc91b32711f9a');
  step(32,326,0.24);
  draw(0.28);
  assert.deepEqual(q.sounds,['footstepSand','footstepGrass']);
  assert.equal(q.calls('ellipse').length,4);
  check(q,'grass burst after changing direction','32bd31d109144fd0aa377481d2ee85e99300cff8dcc19633706c8bb193052ae6');
  step(31,326,0.25,false);
  step(31,326,0.26);
  step(254,297,0.03);
  step(255,297,1);
  step(700,394,2);
  step(540,397,3);
  step(500,398,4);
  step(500,296,5);
  assert.deepEqual(q.sounds.slice(2),['footstepSand','footstepGrass','footstepSand','footstepGrass','footstepSand','footstepGrass','footstepGrass']);
  for (let i=0;i<17;i++) draw(5+i*0.04);
  assert.equal(q.calls('ellipse').length,0);
  assert.equal(q.calls('arc').length,42);
  check(q,'expired footsteps leave only pollen and butterflies','f228d160cfe733fb5c4f0913925c96c0242928c6230b76dc364376f89f1c1ddd');
});

test('the footprint pool bounds a burst of steps and leaves the youngest particles in motion', t => {
  const q=stage(t), road=createRoute11SceneRenderer();
  t.mock.method(Math,'random',()=>0.85);
  for (let i=0;i<16;i++) {
    road.onFootstep(q.frame({ playerX:120+i,playerY:240,playerMoving:true,time:1+i*0.25 }));
  }
  road.drawForegroundAtmosphere(q.frame({time:5}));
  assert.equal(q.calls('ellipse').length + q.calls('arc').length - 42,48);
  assert.equal(q.sounds.length,16);
  check(q,'saturated grass pool','cc00b2815f8cc3f6983f204c86a8dcfa01dae091dd3326382e6c0b4817075df3');
});

test('the elemental contact ring distinguishes ordinary, shiny and incomplete catalogue artwork', t => {
  const q=stage(t), road=createRoute11SceneRenderer();
  const under=w=>road.drawWildUnderlay(q.frame(),w,80);
  under(sample);
  assert.equal(q.calls('ellipse').length,2);
  assert.equal(q.calls('translate').length,1);
  assert.equal(q.calls('stop')[0][1],'rgba(255, 138, 84, 0.24)');
  check(q,'ordinary flame aura','e44c77b2e99b66e06608cca44fad9ebdb484f4431c6bbb12a5b761699a357371');
  under({...sample,isShiny:true});
  assert.equal(q.calls('translate').length,3);
  assert.equal(q.calls('stop')[0][1],'rgba(255, 138, 84, 0.34)');
  check(q,'shiny flame aura','acc4db5eda79cac7a3b33fee6f4dff0978603879351ec10507e617115270c9a6');
  const neutral = TYPE_META['普'];
  t.after(()=>{ delete SPECIES.oldSprite; TYPE_META['普']=neutral; });
  SPECIES.oldSprite={...SPECIES.huoxintu, id:'oldSprite', types:[]};
  const pet={...sample, speciesId:'oldSprite'};
  for (const highlight of ['#bad', '#GGGGGG']) {
    TYPE_META['普']={ ...neutral, highlight };
    under(pet);
    assert.equal(q.calls('stop')[0][1],'rgba(255, 228, 122, 0.24)');
  }
  TYPE_META['普']={...neutral, highlight:'',bg:'#123456'};
  under(pet);
  assert.equal(q.calls('stop')[0][1],'rgba(18, 52, 86, 0.24)');
  road.drawWildOverlay(q.frame(),pet,190);
  assert.equal(q.calls('translate').length,1);
});

test('wild reactions retain the previous mood until 175 units and throttle a second chime for 2.4 seconds', t => {
  const q=stage(t), road=createRoute11SceneRenderer();
  const wild={...sample,isShiny:true};
  const meet=(time,distance,guide=true,pet=wild)=>{
    road.drawWildOverlay(q.frame({ time, captureGuideSpeciesId:guide ? pet.speciesId : undefined }),pet,distance);
    return q.calls('fillText')[0]?.[0];
  };
  assert.equal(meet(0,156),undefined);
  assert.equal(q.sounds.length,0);
  assert.equal(meet(0.1,155),'?');
  assert.deepEqual(q.calls('scale'),[[0.25,0.25]]);
  assert.equal(Math.round(q.calls('translate').at(-1)[0]),526);
  check(q,'first approach beside tutorial badge','b831062effa9662594ea1032285b3a07e0f47fecf09aa6a77caf62615f8ea194');
  assert.equal(meet(0.22,154),'?');
  assert.ok(q.calls('scale')[0][0] > 0.8);
  check(q,'reaction mid animation','1e54de3beb5b585ca355055680642e1b7136f8c341240cbc6b2792e91c6468a4');
  assert.equal(meet(0.5,116),'?');
  assert.deepEqual(q.calls('scale'),[[1,1]]);
  assert.equal(meet(0.6,160),'?');
  assert.equal(meet(0.81,115),'!');
  assert.equal(meet(0.9,174),'!');
  assert.equal(meet(1,175),undefined);
  assert.deepEqual(q.sounds,['alertChime']);
  assert.equal(meet(2.5,155,false),'?');
  assert.equal(q.calls('translate').at(-1)[0],480);
  assert.equal(meet(4.9,115,false),'!');
  check(q,'close range escalation without tutorial badge','8b73831e0fade3d613d7c39a3eabbd2b5907f227bc054083948a78b4d1c72b5a');
  assert.equal(meet(4.95,116,false,{...sample,id:'second'}),'?');
  assert.equal(q.calls('translate').length,2);
  assert.deepEqual(q.sounds,Array(4).fill('alertChime'));
});

test('sustained meadow animation wraps pollen in all three directions and retains four butterflies', t => {
  const q=stage(t), road=createRoute11SceneRenderer();
  const seen = new Set();
  for (let i=0;i<1540;i++) {
    road.drawForegroundAtmosphere(q.frame({time:i/20,dt:0.05}));
    for (const [x,y] of q.calls('arc').slice(0,34)) {
      if (x===-12) seen.add('left');
      if (y===55) seen.add('top');
      if (y===660) seen.add('bottom');
    }
  }
  assert.equal(q.calls('arc').length,42);
  assert.equal(q.calls('translate').length,4);
  assert.equal(q.calls('quadraticCurveTo').length,16);
  assert.deepEqual([...seen].sort(),['bottom','left','top']);
  check(q,'pollen after a full crossing','79b8c27df73a95dc18b6f7400981b854919ca2e247d9b577fa942236893bec10');
});
