#!/usr/bin/env node
/**
 * Local, scripted, isolated demo save for the maintenance client.
 * After npm run build, run node scripts/verify-collection.mjs.
 * The fixture changes in-memory collections, never calls production.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { buildHeadlessChromeArgs, resolveChromeBinary } from './lib/cdp-chrome.mjs';
import { createAppServer } from '../dist-server/server/app.js';
import { ALL_SPECIES } from '../dist-server/src/data/sprites.js';

const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, '.shots', 'collection');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-collection-'));
const host = '127.0.0.1';
const port = Number(process.env.COLLECTION_PORT ?? 45441);
const app = createAppServer({host, port, distDir:path.join(root, 'dist'), dbPath:path.join(tmp,'test.sqlite')});
fs.mkdirSync(output, {recursive:true});

let chrome, ws;
const errors = [];
const results = [];
const pending = new Map();
let serial = 0;
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++serial;
    const timeout = setTimeout(() => reject(new Error('CDP timeout: ' + method)), 15000);
    pending.set(id, (msg) => {
      clearTimeout(timeout);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    });
    ws.send(JSON.stringify({id, method, params}));
  });
}
async function evaluate(expression) {
  const reply = await send('Runtime.evaluate', {expression, returnByValue:true, awaitPromise:true});
  if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
  return reply.result.value;
}
async function until(expression) {
  const started = Date.now();
  while (Date.now() - started < 10000) {
    if (await evaluate('Boolean(' + expression + ')')) return;
    await wait(60);
  }
  throw new Error('Not ready: ' + expression.slice(0,100));
}
async function start() {
  await app.listen(port, host);
  const userDir = path.join(tmp, 'profile');
  const args = buildHeadlessChromeArgs({userDir, url:'about:blank', width:1280, height:720});
  chrome = spawn(resolveChromeBinary(),args,{stdio:'ignore'});
  const active = path.join(userDir,'DevToolsActivePort');
  for(let n=0; n<150 && !fs.existsSync(active); n++) await wait(100);
  const debug = Number(fs.readFileSync(active,'utf8').split('\n')[0]);
  const tabs = await (await fetch('http://'+host+':'+debug+'/json/list')).json();
  ws = new WebSocket(tabs.find(x=>x.type==='page').webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  ws.onmessage = ({data}) => {
    const msg = JSON.parse(data);
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.text);
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate',{url:'http://'+host+':'+port+'/'});
  await until('window.__SNJLW__ && document.querySelector(\'button[aria-label="注册账号"]\')');
}
async function shot(name) {
  await wait(240);
  const {data} = await send('Page.captureScreenshot',{format:'png'});
  fs.writeFileSync(path.join(output,name+'.png'),Buffer.from(data,'base64'));
}
async function size(width,height) {
  await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:2,mobile:width<900});
  await wait(300);
}
async function click(selector,text='') {
  const target = `[...document.querySelectorAll(${JSON.stringify(selector)})].find(b=>b.innerText.includes(${JSON.stringify(text)}) && b.getClientRects().length && !b.disabled)`;
  await until(target);
  const pt = await evaluate(`(async()=>{
    const target=${target};
    target.scrollIntoView({block:'nearest',inline:'nearest'});
    await new Promise(r=>requestAnimationFrame(r));
    const r=target.getBoundingClientRect(), x=r.left+r.width/2, y=r.top+r.height/2;
    return {x,y,hit:target.contains(document.elementFromPoint(x,y))};
  })()`);
  assert(pt.hit,'Covered: '+selector+' '+text);
  const {x,y} = pt;
  for (const type of ['mousePressed','mouseReleased']) {
    await send('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1});
  }
  await wait(100);
}
async function verify(name,expression) {
  const ok=await evaluate('Boolean('+expression+')');
  assert(ok,name);
  console.log('PASS',name);
  results.push(name);
}
async function fixture() {
  await evaluate('window.__SNJLW__.loadDemoNow()');
  await until('window.__SNJLW__.getSave()?.isDemoMemory && document.querySelector(".hud-map-pill")');
  await wait(450);
}
async function open(kind,selector) {
  await evaluate(`window.__SNJLW__.openModal(${JSON.stringify(kind)})`);
  await until('document.querySelector('+JSON.stringify(selector)+')');
  await wait(320);
}
async function escape() {
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  }
  await wait(330);
}
async function search(selector, value) {
  await click(selector);
  await send('Input.insertText', { text:value });
  await wait(120);
}
async function setupFourCrownRabbit() {
  await fixture();
  await evaluate(`(() => {
    const api = window.__SNJLW__, s = api.getSave(), p = s.party[0];
    if (!s.isDemoMemory || p.speciesId !== 'huobaotu') throw Error('Unexpected fixture');
    p.crownGrade = 4;
    p.isShiny = false;
    for (const key of Object.keys(p.ivs)) p.ivs[key] = 23;
    // Lowering the IVs decreases max HP as well.
    p.hp = 200;
    api.equipCostume(s.equippedCostumeId);
  })()`);
}
async function run() {
  await start();
  await size(1280, 720);
  await setupFourCrownRabbit();
  await open('party','.party-hd-sprite-wrap img');
  await click('.party-hd-tabs-wrap button','精灵道具');
  await click('.party-hd-pill','培育');
  await click('button[aria-label^="品质胶囊 "]');
  await verify('normal portrait before capsule',`document.querySelector('.party-hd-sprite-wrap img').src.includes('huobaotu.png')`);
  await shot('capsule-before');
  await click('.w24-item-pop .party-hd-btn');
  await until('window.__SNJLW__.getSave().party[0].crownGrade===5');
  await wait(1500);
  await shot('capsule-after');
  await verify('capsule grants visible shiny portrait exactly once',`(()=>{
    const s=window.__SNJLW__.getSave(), img=document.querySelector('.party-hd-sprite-wrap img');
    return s.party[0].isShiny && s.items.quality_capsule===3 && img?.naturalWidth>0 &&
      img.src.includes('/huobaotu_shiny.png') && document.querySelector('.w24-item-preview')?.innerText.includes('已达五品');
  })()`);

  await click('.party-hd-hero-body .collection-zoom');
  await until('document.querySelector(".collection-portrait img")?.naturalHeight');
  await verify('party enlargement keeps actual palette and only one modal',`document.querySelectorAll('[role=dialog]').length===1 && document.querySelector('.collection-portrait img').src.includes('huobaotu_shiny.png')`);
  await shot('party-portrait');
  await escape();
  await verify('Escape restores item panel without consuming again',`window.__SNJLW__.getSave().items.quality_capsule===3 && document.querySelector('.w24-item-pop')`);

  await setupFourCrownRabbit();
  await evaluate("window.__SNJLW__.openModal('shop', 'bag')");
  await until('document.querySelector(\'[role=dialog][aria-label="我的背包"]\')');
  await wait(320);
  await click('.sn-tab','特殊与蛋');
  await click('.sn-cream-slot[title^="品质胶囊"]');
  await click('[role=dialog] button','火爆兔');
  await until('window.__SNJLW__.getSave().party[0].crownGrade===5');
  await wait(1100);
  await shot('bag-five');

  await verify('unusable capsule target retains its new colors',`(()=>{
    const img = document.querySelector('[role=dialog] button img[alt="火爆兔"]');
    return img?.naturalWidth>0 && img.src.includes('huobaotu_shiny.png') &&
      !getComputedStyle(img).filter.includes('grayscale') &&
      img.closest('button').disabled && window.__SNJLW__.getSave().items.quality_capsule===3;
  })()`);
  await fixture();
  await evaluate(`(() => {
    const api=window.__SNJLW__, s=api.getSave();
    if (!s.isDemoMemory) throw Error('Unexpected fixture');
    const ids=${JSON.stringify(ALL_SPECIES.map(s=>s.id))};
    s.caughtSpecies=ids;
    const make=(id,i)=>({...s.party[0],speciesId:id,uid:'demo_'+i,isStarter:false,crownGrade:5,isShiny:i%2===0});
    s.party=[make('huobaotu',-1)];
    s.storage=ids.filter(id=>id!=='kawadi').map(make);
    s.flags.claimedShinyBonusCount=164;
    api.equipCostume(s.equippedCostumeId);
  })()`);
  await open('pokedex','.w24-dex-card');
  await click('.w24-dex-topbar button','收集奖励');
  await shot('one-missing');

  await verify('missing list identifies the one missing type from the reward panel',`document.querySelector('.collection-missing').innerText.includes('卡瓦迪') && document.querySelector('.collection-reward-count').innerText.includes('165 / 166')`);
  await click('.collection-rewards button','领取');
  await verify('duplicates cannot inflate or repeat the payout',`(()=>{
    const s=window.__SNJLW__.getSave();
    return s.flags.claimedShinyBonusCount===165 && s.pearls===125000 && !document.querySelector('.collection-rewards .sn-btn-slant');
  })()`);
  await click('.collection-missing');
  await verify('one species, linked to its actual obtain hint and tint preview',`document.querySelectorAll('.w24-dex-card').length===1 &&
    document.querySelector('.w24-dex-card.is-selected').innerText.includes('卡瓦迪') &&
    document.querySelector('.w24-dex-bio-plate').innerText.includes('庄园') &&
    getComputedStyle(document.querySelector('.collection-small-art img')).filter.includes('hue-rotate')`);
  await shot('missing-detail');
  await click('.collection-zoom');
  await verify('the larger tint preview has no next card outside the filter',`!document.querySelector('.collection-turn') &&
    document.querySelector('.collection-portrait img').getBoundingClientRect().height>292`);
  await shot('missing-portrait');
  await click('.collection-forms button','普通');
  await verify('ordinary portrait does not inherit the shiny filter',`!getComputedStyle(document.querySelector('.collection-portrait img')).filter.includes('hue-rotate')`);
  await escape();
  await verify('back to the same selected species',`document.querySelector('.w24-dex-card.is-selected')?.innerText.includes('卡瓦迪')`);

  await click('.w24-dex-own-btn','未收服');
  await verify('a complete lifetime dex does not show an old selection',`!document.querySelector('.w24-dex-showcase') && document.querySelector('.collection-empty').innerText.includes('全收服')`);
  await shot('all-caught');
  await click('.collection-empty button');
  await click('.w24-dex-topbar button','全岛档案');
  await verify('archive totals separate unavailable records and special number species',`document.querySelector('.collection-archive-note').innerText.includes('164') &&
    document.querySelector('.w24-dex-own-seg').innerText.includes('298')`);
  await click('.w24-dex-own-btn','未收服');
  await verify('archive-only records are not missing catches',`document.querySelector('tbody').innerText.includes('没有找到')`);
  await click('.w24-dex-own-btn','仅资料');
  await shot('archive');
  await click('.w24-dex-body button','只看已登场');
  await verify('playable subset resets incompatible archive-only filter',`document.querySelector('tbody').innerText.includes('幼芽鹿') && document.querySelector('.w24-dex-own-btn.is-active').innerText.includes('164')`);

  // Claiming to a high water mark then releasing or reacquiring cannot repeat a payout.
  await evaluate(`(() => {
    const api=window.__SNJLW__, s=api.getSave();
    s.storage=s.storage.filter(p=>p.speciesId!=='youyalu');
    api.equipCostume(s.equippedCostumeId);
  })()`);
  await click('button[title="查看五品收集进度和奖励"]');
  await verify('no duplicate payout after releasing a shiny species',`document.querySelector('.collection-redeemed')?.innerText.includes('尚未超过') &&
    !document.querySelector('.collection-rewards .sn-btn-slant')`);
  await evaluate(`(() => {
    const api=window.__SNJLW__, s=api.getSave();
    s.storage=[...s.storage,{...s.storage[0],uid:'restore',speciesId:'youyalu',crownGrade:5,isShiny:false}];
    api.equipCostume(s.equippedCostumeId);
  })()`);
  await verify('regaining a species does not re-issue rewards',`document.querySelector('.collection-redeemed')?.innerText.includes('已领取') &&
    window.__SNJLW__.getSave().pearls===125000 && !document.querySelector('.collection-rewards .sn-btn-slant')`);
  await evaluate(`(() => {
    const api=window.__SNJLW__, s=api.getSave();
    s.storage=[...s.storage,{...s.storage[0],uid:'missing',speciesId:'kawadi',crownGrade:5,isShiny:false}];
    api.equipCostume(s.equippedCostumeId);
  })()`);
  await click('.collection-rewards button','领取');
  await verify('reaching a new record pays for just the last species',`window.__SNJLW__.getSave().pearls===130000 && window.__SNJLW__.getSave().flags.claimedShinyBonusCount===166`);
  await verify('the missing crown completes the collection',`document.querySelector('.collection-complete') &&
    !document.querySelector('.collection-rewards .sn-btn-slant') && !document.querySelector('.collection-missing')`);
  await shot('all-five');
  await escape();
  await click('.w24-dex-topbar button','趣丸图鉴');
  await click('.w24-dex-own-btn','缺五品');
  await verify('complete set does not advertise a missing species',`document.querySelector('.collection-empty')?.innerText.includes('五品都集齐') && !document.querySelector('.w24-dex-card')`);

  // Switching from an archive result should reveal its correct page even when a
  // different query had been applied in the wiki.
  await click('.collection-empty button','查看全部');
  await search('.w24-dex-input','火芯兔');
  await click('.w24-dex-topbar button','全岛档案');
  await search('.w24-dex-input','卡瓦迪');
  await click('.w24-dex-body tbody tr','卡瓦迪');
  await verify('archive jump reveals the species, not a stale query or page',`document.querySelector('.w24-dex-card.is-selected')?.innerText.includes('卡瓦迪') &&
    document.querySelector('.collection-small-art img').alt==='卡瓦迪' &&
    document.querySelector('.w24-dex-input').value===''`);
  await shot('archive-jump');
  await click('.w24-dex-body button','异色图');
  const artCount = ALL_SPECIES.filter((sp) =>
    fs.existsSync(path.join(root,'public/assets/sprites',sp.spriteKey+'_shiny.png'))).length;
  await verify('art filter counts dedicated illustrations independently of owned crowns',`document.querySelector('.w24-dex-body').innerText.includes('共 ${artCount} 种') &&
    document.querySelector('.collection-form-caption')?.innerText.includes('专属立绘')`);
  await shot('art-filter');

  for (const [width,height] of [[1280,720],[844,390],[667,375]]) {
    await size(width,height);
    await fixture();
    await click('button[title="精灵图鉴 (K)"]');
    await until('document.querySelector(".w24-dex-card")');
    await verify('third row is fully visible at '+width,`(()=>{
      const grid=document.querySelector('.collection-grid'), cells=grid.querySelectorAll('.w24-dex-card');
      const r=grid.getBoundingClientRect(), b=cells[8].getBoundingClientRect();
      return b.bottom<=r.bottom+1 && b.top>r.top && b.right<=r.right+1 &&
        [...cells].slice(0,9).every(c=>c.scrollWidth<=c.clientWidth+1 && c.scrollHeight<=c.clientHeight+1 && c.querySelector('img').getBoundingClientRect().height>20);
    })()`);
    await shot('wiki-'+width);
    await click('.w24-dex-own-btn','未收服');
    await verify('current filter and detail agree at '+width,`(()=>{
      const text=document.querySelector('.w24-dex-card.is-selected')?.innerText;
      return text && text.includes(document.querySelector('.collection-small-art img').alt) && !text.includes('火芯兔');
    })()`);
    await click('.collection-zoom');
    await until('document.querySelector(".collection-portrait img")?.naturalWidth');
    await shot('zoom-'+width);
    const beforeName = await evaluate("document.querySelector('.collection-portrait img').alt");
    await click('.collection-turn[aria-label="下一只"]');
    await verify('next portrait remains reachable at '+width,`document.querySelector('.collection-portrait img').alt!==${JSON.stringify(beforeName)}`);
    await escape();
    await search('.w24-dex-input','海胆丸');
    await click('.w24-dex-topbar button','收集奖励');
    await shot('rewards-'+width);
    await click('.collection-missing');
    await verify('reward shortcut ignored unrelated filters at '+width,`document.querySelector('.w24-dex-own-btn.is-active')?.innerText.includes('缺五品') && document.querySelector('.w24-dex-body').innerText.includes('共 162 种')`);
    await shot('missing-'+width);
  }
  assert.deepEqual(errors, []);
  fs.writeFileSync(path.join(output,'report.json'), JSON.stringify({results},null,2));
}
try {
  await run();
} catch (error) {
  if(ws?.readyState===WebSocket.OPEN) await shot('failure').catch(()=>{});
  throw error;
} finally {
  ws?.close();
  if(chrome && chrome.exitCode===null) {
    chrome.kill('SIGTERM');
    await wait(450);
    if(chrome.exitCode===null) chrome.kill('SIGKILL');
  }
  await app.close();
  fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
