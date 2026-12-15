import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { act, all, mount, unmount } from '../dom.mjs';
import { drawingSurface } from '../canvas.mjs';
import { SplashLiveFx } from '../../../src/components/splash/SplashLiveFx.tsx';

function cover(t) {
  const layers=[], frames=new Map();
  let seq=0, reduced=false;
  const old=window.matchMedia;
  window.matchMedia=query=>({matches:query==='(prefers-reduced-motion: reduce)' && reduced});
  t.after(()=>{unmount();window.matchMedia=old;});
  t.mock.method(HTMLCanvasElement.prototype,'getContext',function(kind){
    assert.equal(kind,'2d');
    const layer=drawingSurface();
    Object.defineProperty(layer.ctx,'setTransform',{value:(...values)=>layer.trace.push(['transform',...values])});
    layers.push(layer);
    return layer.ctx;
  });
  t.mock.method(window,'requestAnimationFrame',cb=>{frames.set(++seq,cb);return seq;});
  t.mock.method(window,'cancelAnimationFrame',id=>frames.delete(id));
  t.mock.method(performance,'now',()=>120);
  const random=t.mock.method(Math,'random',()=>0.25);
  const update=mount(SplashLiveFx,{orbHovered:false,burstSeq:0});
  assert.equal(layers.length,3);
  const frame=ms=>{
    assert.equal(frames.size,1);
    const [id,callback]=frames.entries().next().value;
    frames.delete(id);
    for(const layer of layers)layer.reset();
    act(()=>callback(120+ms));
  };
  return {layers,frame,update,random,reduce:()=>{reduced=true;}};
}

function checkedFrame(layers,label,expected) {
  for (const layer of layers) {
    assert.deepEqual(layer.calls('clearRect'),[[0,0,1280,720]]);
    assert.equal(layer.calls('save').length,layer.calls('restore').length);
  }
  const signature=createHash('sha256').update(layers.map(layer=>layer.digest()).join(' ')).digest('hex');
  assert.equal(signature,expected,label);
}

test('coordinated cover layers preserve the electric orbit, click sparks, sky fireworks and low motion mode', t=>{
  const {layers,frame,update,random,reduce}=cover(t);
  const [sky,orb,front]=layers;
  assert.equal(all('.spsd-fx-canvas').length,3);
  const resting=orb.calls('fill').length;
  assert.ok(resting>=20);
  assert.equal(front.calls('arc').length,7);
  checkedFrame(layers,'calm opening','9d723e67ace0d0921d5b705baddaaccc734747d3206d969c91e165ab5498355c');
  update({orbHovered:true,burstSeq:1});
  frame(20);
  assert.equal(orb.calls('fill').length,resting+19);
  checkedFrame(layers,'click with a gold hover spark','6c46e8b3da75e8468da9520266571a52101ef0942b2ed959c801bfb9ea5e5fc9');
  frame(40);
  random.mock.mockImplementation(()=>0.71);
  frame(100);
  assert.equal(orb.calls('fill').length,resting+20);
  checkedFrame(layers,'two hover sparks at different ages','01a08ac894b160f1ad7caeed68570c6c6840705bc41ed6230201fbb78a9a2b67');
  update({orbHovered:false});
  for(let i=150;i<=950;i+=50)frame(i);
  assert.equal(orb.calls('fill').length,resting);
  frame(1540);
  assert.equal(sky.calls('stroke').length,2);
  assert.deepEqual(front.calls('translate')[0].map(v=>Math.round(v)),[283,425]);
  checkedFrame(layers,'glove glint with two firework rings','ee918a8a75947cc5d0145670066a050d1055926e6314aceb6c541d9d67ffd6a3');
  frame(16500);
  checkedFrame(layers,'pollen entering at the lower edge','7c92159412e986f96b98f6d28030878813901b86557c63b7128dbed04f748ad0');
  reduce();
  frame(17500);
  assert.equal(sky.calls('stroke').length,0);
  assert.equal(front.calls('fill').length,0);
  checkedFrame(layers,'reduced motion','7edceff542816697fac45901198d90f224b45a48bac9825796d39650ff928fe1');
});
