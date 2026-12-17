import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { buildHeadlessChromeArgs, resolveChromeBinary } from './lib/cdp-chrome.mjs';
import { TOUR_BADGES } from '../src/data/exp1World.ts';
import { dreamAt } from '../src/engine/islandTour.ts';
import { TOUR_GYMS } from '../src/data/world.ts';
import { createSpriteInstance } from '../src/engine/core.ts';

export async function checkBrowser(url, tmp) {
  const out = process.env.EXP1_QA || '.shots/exp1';
  fs.mkdirSync(out, { recursive: true });
  const browser = spawn(
    resolveChromeBinary(),
    buildHeadlessChromeArgs({ userDir: path.join(tmp, 'profile'), url: 'about:blank' }),
    { stdio: ['ignore', 'ignore', 'ignore'] },
  );
  const exit = once(browser, 'exit');
  let ws;
  try {
    const portFile = path.join(tmp, 'profile', 'DevToolsActivePort');
    for (let i = 0; i < 150 && !fs.existsSync(portFile); i++) await wait(100);
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const tabs = await (await fetch('http://127.0.0.1:' + port + '/json')).json();
    ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
    await once(ws, 'open');
    const pending = new Map();
    let id = 0;
    const errors = [];
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.text);
      const handle = pending.get(msg.id);
      if (!handle) return;
      pending.delete(msg.id);
      handle(msg);
    };
    const cdp = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const seq = ++id;
        const timeout = setTimeout(() => reject(Error(method + ' timeout')), 15000);
        pending.set(seq, (m) => {
          clearTimeout(timeout);
          if (m.error) reject(Error(m.error.message));
          else resolve(m.result);
        });
        ws.send(JSON.stringify({ id: seq, method, params }));
      });
    const js = async (expression) => {
      const v = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (v.exceptionDetails) throw Error(v.exceptionDetails.exception?.description || v.exceptionDetails.text);
      return v.result?.value;
    };
    const until = async (expr, ms = 16000) => {
      const start = Date.now();
      while (Date.now() - start < ms) {
        if (await js('Boolean(' + expr + ')')) return;
        await wait(100);
      }
      throw Error('Timed out: ' + expr + ' ' + JSON.stringify(errors));
    };
    const find = (s) => 'document.querySelector(' + JSON.stringify(s) + ')';
    const click = async (s) => {
      await until(find(s));
      const point = await js(
        '(()=>{const e=' + find(s) +
          '; const b=e.getBoundingClientRect(); const x=b.x+b.width/2,y=b.y+b.height/2;return {x,y,ok:e.contains(document.elementFromPoint(x,y))}})()',
      );
      if (!point.ok) await shot('debug');
      assert.ok(point.ok, 'occluded ' + s);
      for (const type of ['mousePressed', 'mouseReleased']) {
        await cdp('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1 });
      }
    };
    const shot = async (name) => {
      await wait(420);
      const defects = await js(
        `[...document.querySelectorAll('.tour-panel img,.tour-pin img,.tour-panel button,.tour-pin')].filter(e=>{
        const r=e.getBoundingClientRect();
        return r.left<0||r.right>innerWidth+1||r.top<0||r.bottom>innerHeight+1||(e.tagName==='IMG'&&!e.naturalWidth)
      }).length`,
      );
      const png = await cdp('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(png.data, 'base64'));
      assert.equal(defects, 0, 'broken art or clipped controls in ' + name);
    };
    await cdp('Page.enable');
    await cdp('Runtime.enable');
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await cdp('Page.navigate', { url });
    await until('window.__SNJLW__?.loadDemoNow');
    // Preloaded demo only, no credentials and no player data. Keep the real UI and battle engine.
    await js('window.__SNJLW__.loadDemoNow()');
    const d = 'window.__SNJLW__';
    await until(d + '.getSave()?.party.length');
    const pet = createSpriteInstance('shandianliequan', 100, { friendship: 5 });
    const champion = createSpriteInstance('orig_228', 100, { crownTarget: 5 });
    champion.evs.spatk = 255;
    champion.evs.spd = 255;
    const prepareGym = async (g) => {
      await js(
        d + '.getSave().badges=' + JSON.stringify(TOUR_BADGES.slice(0, g.order - 1)) + ';' +
          d + '.getSave().questIndex=99;' + d + '.getSave().party[0]=' + JSON.stringify(champion) + ';true',
      );
    };
    await js(
      d + '.getSave().questIndex=99;' + d + '.getSave().badges=' + JSON.stringify(TOUR_BADGES) + ';' + d +
        '.getSave().party[1]=' + JSON.stringify(pet) + ';true',
    );
    const go = async (id) => {
      await js(d + '.gotoMap(' + JSON.stringify(id) + ')');
      await until(d + '.getSave().mapId===' + JSON.stringify(id));
      await wait(450);
    };
    // Regression: opening the steel gym with just the victory badge must
    // show both map pages without allowing travel to locked destinations.
    await js(d+'.getSave().badges=["badge_victory"];'+d+'.getSave().flags.tutorialStep=3;true');
    await go('gym_steel');
    await click('.hud-compass-btn');
    await until(find('.v2-wmap-pixi--ready'));
    assert.match(await js(find('.v2-wmap-ribbon-loc')+'.textContent'), /钢烈道馆/);
    await click('.tour-atlas');
    await until('document.querySelectorAll(".tour-pin").length===19');
    assert.equal(await js('document.querySelectorAll("[data-v2-landmark-btn]").length'), 0);
    assert.equal(await js('document.querySelectorAll(".tour-paths line").length'), 18);
    assert.match(await js(find('.tour-progress')+'.textContent'), /烈焰、大地、森林、钢烈/);
    await click('[data-tour="saifan"]');
    await until(find('.tour-condition'));
    assert.equal(await js(d+'.getSave().mapId'), 'gym_steel');
    await click('.tour-go');
    await until(d+'.getSave().mapId==="lanxing"',45000);
    await js(d+'.getSave().badges='+JSON.stringify(TOUR_BADGES)+';true');
    console.log('PASS one-badge preview, locked travel and challenge shortcut');
    await go('saifan');
    await js(d + '.openModal("world_map")');
    await until('document.querySelectorAll(".tour-pin").length===19');
    await shot('01-map');
    await click('[data-tour="xiying"]');
    await until(find('[data-tour-preview="xiying"]'));
    await click('.tour-go');
    await until(d + '.getSave().mapId==="xiying" && !document.querySelector(".v2-wmap-root")', 45000);
    await wait(650);
    await prepareGym(TOUR_GYMS[0]);
    await click('.tour-beacon');
    await until(find('.tour-team'));
    await shot('02-gym');
    const settle = async () => {
      const action = '.v2-bat-skill-btn:enabled,[data-v2-pb-action="continue"]';
      const end = Date.now() + 45000;
      while (Date.now() < end) {
        if (await js(find('[data-v2-pb-action="continue"]') + '!==null')) {
          await click('[data-v2-pb-action="continue"]');
          return;
        }
        const move = await js(
          'document.querySelector(\'.v2-bat-skill-btn:enabled[data-v2-skill="tour_385524_10"]\')?.dataset.v2Skill',
        );
        if (move) await click('[data-v2-skill="tour_385524_10"]');
        else if (await js(find(action) + '!==null')) await click(action);
        await wait(260);
      }
      await shot('debug');
      throw Error('No battle settlement');
    };
    for (const g of TOUR_GYMS) {
      if (g.order !== 6) {
        await js(d + '.loadDemoNow()');
        await wait(280);
        await prepareGym(g);
        await go(g.mapId);
        await click('.tour-beacon');
        await until(find('.tour-team'));
      }
      await click('.tour-detail .v2-pb-plate-btn');
      await until(find('.v2-bat-root'));
      assert.ok(await js(find('.v2-bat-root') + '.ariaLabel.includes(' + JSON.stringify(g.name) + ')'));
      if (g.order === 6) {
        await click('.v2-bat-speed:enabled');
        await click('.v2-bat-speed:enabled');
      }
      await settle();
      await until(d + '.getSave().badges.includes(' + JSON.stringify(g.badgeId) + ')');
      await wait(280);
      console.log('PASS V2 victory and badge', g.id);
    }
    await js(d + '.loadDemoNow()');
    await wait(300);
    await js(
      d + '.getSave().questIndex=99;' + d + '.getSave().badges=' + JSON.stringify(TOUR_BADGES) + ';' + d +
        '.getSave().party[1]=' + JSON.stringify(pet) + ';true',
    );
    await js(d + '.getSave().party[0]=' + JSON.stringify(champion) + ';true');
    await go('route20');
    await click('.tour-beacon');
    const pearls = await js(d + '.getSave().pearls');
    await click('.tour-detail .v2-pb-plate-btn');
    await until(find('.v2-bat-root'));
    await settle();
    await until(find('.v2-bat-root') + '?.ariaLabel.includes("决胜战")');
    assert.equal(await js(d + '.getSave().pearls'), pearls);
    await settle();
    await until('!' + find('.v2-bat-root'));
    assert.equal(await js(d + '.getSave().pearls'), pearls + 2200);
    console.log('PASS consecutive V2 bounty, payout only after battle two');
    await go('route19');
    await click('.tour-beacon');
    await until(find('.tour-notes'));
    await shot('03-lab');
    for (const n of [3, 1, 2, 1]) {
      await click('.tour-notes button:nth-child(' + n + ')');
      await wait(120);
    }
    await until(d + '.getSave().party[1].speciesId==="orig_167"');
    console.log('PASS deterministic awakening in real party');
    await click('.tour-close');
    await go('route14');
    await click('.tour-beacon');
    await until(find('.tour-count'));
    await shot('05-route');
    await click('.tour-detail .v2-pb-plate-btn');
    await until(d + '.getSave().v4?.island?.tree===1');
    await click('.tour-close');
    for (const road of ['route16', 'route18', 'route21', 'route22']) {
      await go(road);
      await click(road === 'route18' ? '.tour-weekly' : '.tour-beacon');
      await until(find('.tour-count'));
      await click('.tour-close');
    }
    await go(dreamAt(Date.now()).map);
    await click('.tour-ring');
    await click('.tour-dream .v2-pb-plate-btn');
    await until(find('.tour-strike'));
    const start = Date.now();
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', code: 'Space', key: ' ', windowsVirtualKeyCode: 32 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Space', key: ' ', windowsVirtualKeyCode: 32 });
    await wait(210);
    const touchPoint = await js(
      '(()=>{const b=' + find('.tour-strike') + '.getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()',
    );
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
    await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touchPoint] });
    await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await until('Number(' + find('.tour-meter') + '.getAttribute("aria-valuenow"))<=116');
    await shot('04-dream');
    await until(find('.v2-bat-root'), 46000);
    assert.ok(Date.now() - start >= 37500, 'early transition');
    assert.equal(await js(d + '.getSave().v4.island.dream'), 1);
    assert.deepEqual(errors, []);
    console.log('PASS 39 s dream clock, 120 HP, keyboard + touch, V2 battle');
  } finally {
    ws?.close();
    if (browser.exitCode === null) browser.kill('SIGTERM');
    await Promise.race([exit, wait(1600)]);
    if (browser.exitCode === null && browser.signalCode === null) browser.kill('SIGKILL');
  }
}
