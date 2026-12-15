import test from 'node:test';
import assert from 'node:assert/strict';
import { act, all, one, click, key, label, mount, unmount } from '../dom.mjs';
import { drawingSurface } from '../canvas.mjs';
import { HomePhoto } from '../../../src/features/lantern/HomePhoto.tsx';
import { paintPhoto, TakePhoto } from '../../../src/features/lantern/Postcard.tsx';

const pair = [
  {speciesId:'huobaotu',displaySpeciesId:'huoxintu',isShiny:true},
  {speciesId:'youyalu',isShiny:false},
];
const photo = { street: 1, pair };
const flush = () => act(async () => { await Promise.resolve(); });

function camera(t) {
  const original = globalThis.Image;
  const surface = drawingSurface();
  const request = [], files = [];
  const result = { ...surface, request, files, broken:false, wait:null, rejectShiny:false };
  globalThis.Image = class {
    naturalWidth=900;
    naturalHeight=300;
    async decode(){
      request.push(this.src);
      if(result.broken || (result.rejectShiny && this.src.endsWith('_shiny.png'))) throw Error('Unavailable');
      if(result.wait) await result.wait;
    }
  };
  t.after(()=>{globalThis.Image=original;});
  t.mock.method(HTMLCanvasElement.prototype,'getContext',type=>{
    assert.equal(type,'2d');return result.ctx;
  });
  t.mock.method(HTMLCanvasElement.prototype,'toDataURL',function(type){
    assert.equal(type,'image/png');
    files.push([this.width,this.height]);
    return 'data:image/png;base64,'+Buffer.from(this.width+'x'+this.height).toString('base64');
  });
  return result;
}

test('a postcard draws only the named companions, respects the display form and preserves each aspect ratio',async t=>{
  const f = camera(t);
  const rendered = await paintPhoto(0,pair,'灯会纪念');
  assert.equal(rendered,'data:image/png;base64,'+Buffer.from('1920x1080').toString('base64'));
  assert.deepEqual(f.files,[[1920,1080]]);
  assert.deepEqual(f.request,[
    './assets/maps/festival-night.webp','./assets/sprites/festival-cloud.webp',
    './assets/sprites/festival-lanterns.webp','./assets/sprites/huoxintu_shiny.png','./assets/sprites/youyalu.png',
  ]);
  assert.deepEqual(f.calls('strokeRect'),[[6,6,1268,708],[20,20,1240,680]]);
  assert.deepEqual(f.calls('fillText'),[
    ['春雷灯会',640,108],['风铃街 · 灯会纪念',640,154],['火爆兔   和   幼芽鹿',640,652],
  ]);
  assert.deepEqual(f.calls('strokeText'),f.calls('fillText'));
  assert.deepEqual(f.calls('scale')[0],[1.5,1.5]);
  assert.deepEqual(f.calls('drawImage').slice(-3),[
    ['./assets/sprites/festival-cloud.webp',450,150,450,150,525,205,230,230],
    ['./assets/sprites/festival-lanterns.webp',0,0,300,300,56,36,172,172],
    ['./assets/sprites/festival-lanterns.webp',600,0,300,300,1022,36,172,172],
  ]);
  assert.equal(f.digest(),'1e4ce46cb463b73961e61d4f0527459ac9c41b804289e6d650874b5916bfdc00','photo normal');
  f.reset();
  f.rejectShiny=true;
  await paintPhoto(2,pair,'双人守灯',288);
  assert.deepEqual(f.files.at(-1),[288,162]);
  assert.deepEqual(f.calls('scale')[0],[0.225,0.225]);
  assert.equal(f.calls('drawImage')[1][0],'./assets/sprites/huoxintu.png');
  assert.match(f.calls('filter')[0][0],/hue-rotate/);
  assert.equal(f.calls('filter')[1][0],'none');
  assert.equal(f.digest(),'980b6a4876d534f7de82ba8c9caf6ede88a7f6e2043d818449ce1e4a20c4ee27','photo tint');
  f.reset();
});

test('missing fallback art and a missing graphics context do not produce a corrupt download',async t=>{
  const f=camera(t);f.broken=true;
  await assert.rejects(paintPhoto(0,pair,'照片'),/Unavailable/);
  f.broken=false;
  const receive=globalThis.Image;
  globalThis.Image=class extends receive{
    async decode(){if(this.src.endsWith('/youyalu.png'))throw Error('Missing base art');return super.decode();}
  };
  await assert.rejects(paintPhoto(0,pair,'照片'),/Missing photo/);
  f.ctx=null;
  await assert.rejects(paintPhoto(1,pair,'照片'),/Canvas unavailable/);
  assert.deepEqual(f.files,[]);
});

test('a delayed double tap starts one photo, failure retries and the download can return with Escape',async t=>{
  const f=camera(t);
  one('main').className='lf-world';
  f.broken=true;
  mount(TakePhoto,{street:2,pair,caption:'双人守灯'});
  await act(async()=>{label('拍张合照').click();});
  assert.ok(label('重新拍照'));
  assert.equal(all('a').length,0);
  f.broken=false;
  let release;f.wait=new Promise(r=>{release=r;});
  const retry=label('重新拍照');
  act(()=>{retry.click();retry.click();});
  assert.ok(label('正在合影…').disabled);
  await act(async()=>{release();});
  assert.deepEqual(f.files,[[1920,1080]]);
  assert.equal(one('[role=dialog]').getAttribute('aria-label'),'灯会合照');
  assert.equal(one('a').download,'春雷灯会-摘星台.png');
  assert.equal(one('img').alt,'灯火下的两位伙伴和雷云咕噜');
  assert.equal(one('a').href,one('img').src);
  assert.ok(key('Escape'));
  assert.equal(all('[role=dialog]').length,0);
  await act(async()=>{label('拍张合照').click();});
  click(label('返回'));
  assert.equal(all('[role=dialog]').length,0);
});

test('a cottage keeps the full image out of the thumbnail, and never shows an older portrait after a late decode',async t=>{
  const f=camera(t);
  let opens=0,closed=0,finish;
  f.wait=new Promise(resolve=>{finish=resolve;});
  const render=mount(HomePhoto,{photo,expanded:false,conflict:false,onOpen:()=>opens++,onClose:()=>closed++});
  assert.equal(label('查看小屋合照').textContent,'灯会合照');
  const initial=f.request.length;
  render({photo:structuredClone(photo)});
  assert.equal(f.request.length,initial);
  click('.lf-frame');assert.equal(opens,1);
  render({expanded:true});
  assert.equal(one('.lf-photo p').textContent,'正在打开相框…');
  assert.equal(one('.lf-framed').getAttribute('aria-modal'),'true');
  assert.equal(all('a').length,0);
  f.wait=null;
  render({photo:{street:2,pair}});
  await flush();
  const current=one('.lf-framed img').src;
  assert.equal(current,'data:image/png;base64,'+Buffer.from('1920x1080').toString('base64'));
  await act(async()=>{finish();});
  assert.equal(one('.lf-framed img').src,current);
  assert.equal(one('a').download,'小屋合照.png');
  assert.equal(one('a').href,current);
  click(label('返回'));assert.equal(closed,1);
  key('Escape');assert.equal(closed,2);
  render({expanded:false});
  await flush();
  assert.equal(one('.lf-frame img').src,'data:image/png;base64,'+Buffer.from('288x162').toString('base64'));
  assert.equal(one('.lf-frame img').draggable,false);
  key('Escape');assert.equal(closed,2);
});

test('a failed wall preview retries and only the current request can report an error',async t=>{
  const f=camera(t);
  let deny;
  f.wait=new Promise((_,reject)=>{deny=reject;});
  const render=mount(HomePhoto,{photo,expanded:true,conflict:false,onClose:()=>{}});
  f.wait=null;render({photo:{street:0,pair}});
  await flush();
  assert.ok(one('.lf-framed img').src.startsWith('data:image/png'));
  assert.ok(f.calls('fillText').some(([s])=>s==='风铃街 · 双人守灯'));
  await act(async()=>{deny(Error('late failure'));});
  assert.equal(all('.lf-photo button').length,2);
  f.broken=true;render({photo});await flush();
  assert.equal(all('.lf-framed img').length,0);
  assert.ok(label('重新加载合照'));
  await act(async()=>{label('重新加载合照').click();});
  f.broken=false;
  await act(async()=>{label('重新加载合照').click();});
  assert.equal(one('.lf-framed img').alt,'双人守灯纪念照');
  unmount();
});

test('taking a photo down requires a new confirmation after closing and never removes it twice',async t=>{
  camera(t);
  const posts=[];
  let closed=0,finish;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    posts.push([url,options.method,JSON.parse(options.body)]);
    return Response.json({ok:true});
  });
  const pending = new Promise(resolve=>{finish=resolve;});
  const bridge={run:async fn=>{await fn({slotIndex:1,expectedVersion:7});return pending;}};
  const viewport = document.createElement('section');
  document.body.appendChild(viewport);
  const render=mount(HomePhoto,{photo,expanded:true,bridge,conflict:false,onClose:()=>closed++});
  assert.equal(one('.lf-framed').dataset.viewport, 'false');
  await flush();
  click(label('取下合照'));assert.deepEqual(posts,[]);
  render({expanded:false});render({expanded:true});await flush();
  assert.ok(label('取下合照'));
  click(label('取下合照'));
  render({conflict:true, viewport});
  assert.equal(one('.lf-framed').dataset.viewport, 'true');
  assert.ok(one('.lf-framed').parentElement === viewport);
  assert.equal(one('.lf-photo').dataset.conflict,'true');
  assert.ok(label('确认取下这张合照').disabled);
  render({conflict:false, viewport: null});
  assert.equal(viewport.childElementCount, 0);
  const yes=label('确认取下这张合照');
  act(()=>{yes.click();yes.click();});
  assert.equal(label('取下中…').disabled,true);
  assert.equal(label('返回').disabled,true);
  key('Escape');assert.equal(closed,0);
  await act(async()=>{finish({result:{hung:false}});});
  assert.deepEqual(posts,[['/api/actions/festival/photo','POST',{slotIndex:1,expectedVersion:7,action:'remove'}]]);
  assert.equal(closed,1);
  render({bridge:{run:async()=>null}});
  await act(async()=>{label('确认取下这张合照').click();});
  assert.equal(closed,1);
  assert.equal(label('返回').disabled,false);
});
test('the wall traps focus only when open and hands it back to save recovery in a conflict',async t=>{
  const f=camera(t);
  t.mock.getter(HTMLElement.prototype,'offsetParent',function(){return this.parentElement;});
  const outside=document.createElement('button');
  document.body.prepend(outside);
  outside.focus();
  const view=mount(HomePhoto,{photo,expanded:false,conflict:false,onClose:()=>{}});
  assert.ok(document.activeElement===outside);
  await flush();
  assert.deepEqual(f.files,[[288,162]]);
  view({expanded:true});
  assert.ok(document.activeElement===label('返回'));
  await flush();
  assert.ok(key('Tab',{shiftKey:true}));
  assert.ok(document.activeElement===label('取下合照'));
  assert.ok(key('Tab'));assert.ok(document.activeElement===label('返回'));
  view({conflict:true});
  assert.ok(document.activeElement===outside);
  assert.equal(key('Tab'),false);
  assert.ok(label('取下合照').disabled);
  view({conflict:false});
  assert.ok(document.activeElement===label('返回'));
  view({expanded:false});
  assert.ok(document.activeElement===outside);
  await flush();
});

test('a late failure for the previous wall must not replace the loading state of the next image',async t=>{
  const f=camera(t);
  let deny,release;
  f.wait=new Promise((_,reject)=>{deny=reject;});
  const render=mount(HomePhoto,{photo,expanded:true,conflict:false,onClose:()=>{}});
  f.wait=new Promise(resolve=>{release=resolve;});
  render({photo:{street:0,pair}});
  await act(async()=>{deny(Error('old failure'));});
  assert.equal(one('.lf-photo p').textContent,'正在打开相框…');
  assert.equal(all('.lf-actions a').length,0);
  await act(async()=>{release();});
  assert.ok(one('.lf-photo a'));
});
