import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStreetLights } from '../../../src/components/scenes/festivalLights.ts';
import { drawingSurface } from '../canvas.mjs';

const lamps = {src:'lamps', naturalWidth:900, naturalHeight:300};
const cloud = {src:'cloud', naturalWidth:540, naturalHeight:540};
function fixture() {
  const paint = makeStreetLights();
  const surface = drawingSurface();
  const save = {mapId:'chunlei', party:[{speciesId:'dianmiemie'}]};
  const book = {songs:[3,0,0], watch:2};
  let pending = '';
  const lookup = name => {
    assert.ok(['./assets/sprites/festival-lanterns.webp','./assets/sprites/festival-cloud.webp'].includes(name));
    return { img:name.includes('cloud') ? cloud : lamps, status:pending && name.includes(pending) ? 'loading' : 'loaded' };
  };
  const frame = (x, {y=449,time=0.387,dt=0.125,reduced=false,progress=book}={}) => {
    surface.reset();
    paint(surface.ctx,save,progress,x,y,time,dt,reduced,lookup);
    return surface.calls('drawImage');
  };
  return {...surface, frame, book, save, waitFor: stage=>{pending=stage;}};
}

test('the celebration stays on the unlocked plaza and disappears while the sprite sheet is loading',()=>{
  const f=fixture();
  for(const progress of [null,{songs:[0,1,2]}])assert.deepEqual(f.frame(640,{progress}),[]);
  f.save.mapId='home';assert.deepEqual(f.frame(640),[]);
  f.save.mapId='chunlei';f.waitFor('lanterns');
  assert.deepEqual(f.frame(640),[]);
  assert.equal(f.trace.length,0);
  f.waitFor('');
  f.save.party=[{speciesId:'youyalu'}];
  assert.equal(f.frame(640).length,7);
  assert.deepEqual(f.calls('arc'),[]);
  assert.deepEqual(f.calls('createRadialGradient'),[]);
  assert.deepEqual(f.calls('translate').map(([x])=>x),[159,319,478,640,800,958,1117]);
  assert.deepEqual(f.calls('quadraticCurveTo'),[[640,228,1260,134]]);
  f.reset();
});

test('both forms light a lamp at 114px, fade as the player walks, and reset when leaving the plaza',()=>{
  for(const speciesId of ['dianmiemie','jingdianlingyang']){
    const f=fixture();f.save.party=[{speciesId:'bobo'},{speciesId}];
    assert.equal(f.frame(755)[3][7],62);
    assert.equal(f.frame(754)[3][7],73);
    assert.equal(f.calls('arc').length,10);
    const first=f.frame(640,{dt:4});
    assert.equal(f.calls('arc').length,5);
    assert.deepEqual(first.map(row=>row[1]),[600,0,300,600,0,300,600]);
    assert.deepEqual(first[3],['lamps',600,0,300,300,-36.5,0,73,73]);
    assert.equal(f.calls('rotate').length,7);
    assert.deepEqual(f.calls('fillRect'),[[567,138,146,146]]);
    assert.equal(f.digest(),'2c5a285166fc55beac2060ab7075bdb60387562d7582aca4266584d5469b0a66','lit frame');
    const crossed=f.frame(1010,{dt:0.75});
    assert.ok(Math.abs(crossed[3][7]-70.03)<0.0001);
    assert.equal(f.digest(),'4782da2a07738e66208568ea15c02af15054d4240b4642c52ccc215924490f55','fade frame');
    f.save.mapId='home';f.frame(1010);
    f.save.mapId='chunlei';
    assert.equal(f.frame(159)[3][7],62);
    assert.equal(f.frame(100,{dt:9})[6][7],62);
    f.reset();
  }
});

test('the cloud follows with inertia, clamps at the stage edge and honors reduced motion',()=>{
  const f=fixture();
  f.book.songs[2]=1;
  f.waitFor('cloud');
  assert.equal(f.frame(640).length,7);
  f.waitFor('');
  let body=f.frame(640)[7];
  assert.deepEqual(body.slice(0,5),['cloud',270,270,270,270]);
  assert.ok(body[5]>598 && body[5]<708);
  assert.equal(f.digest(),'2a34c02c1c1151beaf48a24f4021bdf1a230252693b7520fc7c5f9955e53f746','cloud frame');
  f.save.party=[];
  body=f.frame(50,{reduced:true,dt:0.5})[7];
  assert.equal(body[5],224);
  assert.deepEqual(body.slice(1,3),[0,0]);
  assert.deepEqual(f.calls('rotate'),[]);
  assert.equal(f.digest(),'1ce9e1c5eb8ea8d73e0d8169c1f5636428cbd180b2482106344b69ed51769d05','rest frame');
  f.save.party=[{speciesId:'dianmiemie'}];
  const far=f.frame(1117,{reduced:true});
  assert.equal(far[7][5],978);
  assert.deepEqual(f.calls('arc'),[]);
  assert.equal(far[6][8],73);
  assert.equal(far[7][7],84);
  f.reset();
});
