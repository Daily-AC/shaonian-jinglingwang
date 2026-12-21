#!/usr/bin/env node
/**
 * Real-build headless Chrome interactive verification + screenshot capture for v0.6.1 hotfix.
 *
 * Uses a real authenticated local server (`:memory:` SQLite, real built `dist/`) and exercises:
 *   1. Red-ring Dream Space town at 3/3 (ring stays visible) + opened voucher panel + live voucher deduction
 *   2. PartyV2 quick deposit (`放入仓库`)
 *   3. SkillAwakenV2 tap on equipped slot -> persistent full skill detail card
 *   4. SpriteStorageV2 all-17-type filter popover + Lv.100/5★ shiny unlock-release high-risk confirm
 *   5. PokedexV2 Combo Bonds view (`组合羁绊`)
 *   6. Mobile portrait 390×844 safe-area bottom bar & enlarged toast typography
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { buildHeadlessChromeArgs, resolveChromeBinary } from './lib/cdp-chrome.mjs';
import { createAppServer } from '../dist-server/server/app.js';
import { AuthoritativeActionsEngine } from '../dist-server/server/actions/engine.js';
import { QuotaStore } from '../dist-server/server/quota/store.js';
import { createDemoMemorySave, ensureV3State } from '../src/engine/save.ts';
import { createSpriteInstance } from '../src/engine/core.ts';
import { dayAt, dreamAt } from '../src/engine/islandTour.ts';
import { TOUR_BADGES } from '../src/data/exp1World.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = process.env.V061_SCREENSHOT_DIR
  ? path.resolve(process.env.V061_SCREENSHOT_DIR)
  : fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-v061-shots-'));
fs.mkdirSync(OUT_DIR, { recursive: true });

async function run() {
  const app = createAppServer({
    dbPath: ':memory:',
    distDir: path.join(ROOT, 'dist'),
    assetArchiveDir: null,
    telemetrySink: 'sqlite',
  });
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-v061-chrome-'));
  let chrome;
  let socket;
  const consoleErrors = [];
  const pageErrors = [];

  try {
    const now = Date.now();
    const dream = dreamAt(now);
    const reg = app.db.createUser({
      username: 'v061_tester',
      password: 'Password123!',
    });
    assert.equal(reg.ok, true);
    const user = reg.user;

    const save = ensureV3State(createDemoMemorySave(0));
    delete save.isDemoMemory;
    save.playerName = '巡礼小测';
    save.badges = [...new Set([...save.badges, ...TOUR_BADGES])];
    save.mapId = dream.map;
    save.flags.tutorialStep = 6;
    save.flags.xiaowuWarmupDone = true;
    save.flags.skipGuides = true;

    // Seed storage with Lv.100 5★ shiny non-starter + Ground/Psychic/Dark/Normal species for filter test
    const lv100Shiny = createSpriteInstance('huobaotu', 100, {
      isStarter: false,
      isShiny: true,
      crownTarget: 5,
      nickname: '烈焰兔王',
    });
    const groundPet = createSpriteInstance('tisitan', 45, { isStarter: false, crownTarget: 4 });
    const normalPet = createSpriteInstance('bobo', 18, { isStarter: false, crownTarget: 2 });
    const darkPet = createSpriteInstance('zhenyagusi', 60, { isStarter: false, crownTarget: 4 });
    save.storage = [lv100Shiny, groundPet, normalPet, darkPet, ...save.storage];

    // Seed v4.island with dream: 3 (today's 3/3 free tries exhausted!)
    save.v4 = {
      ...(save.v4 ?? {
        ver: 1,
        essence: 0,
        riftCoins: 0,
        domainShards: {},
        fusion: { count: 0, pity: 0, unlockedBitset: '', recent: [] },
        tower: { bestFloor: 0, bestScore: 0, meta: {}, run: null },
        chain: { target: '', streak: 0, best: 0, anomalies: 0 },
        rift: { seasonId: '', bossId: '', dmg: 0, hits: 0, claimedMask: 0 },
        qol: { speed: 1, autoSkill: false, camp: { lastClaimAt: 0, petUids: [], lv: 0 } },
      }),
      island: {
        day: dayAt(now),
        tree: 0,
        stars: 0,
        digs: 0,
        bounty: 0,
        dream: 3,
        week: 0,
        fossils: 0,
        awakened: 0,
      },
    };
    const up = app.db.upsertSaveSlot(user.id, 0, save, 0);
    assert.equal(up.ok, true);

    const quotaStore = new QuotaStore(app.db.getRawDb());
    const actionsEngine = new AuthoritativeActionsEngine({
      rawDb: app.db.getRawDb(),
      quotaStore,
      now: () => Date.now(),
    });
    // Legitimately exhaust today's 3 free Dream Space runs through the authoritative server engine
    let ver = up.version ?? up.saved?.version ?? 1;
    for (let i = 0; i < 3; i++) {
      const r = actionsEngine.playIsland(user.id, 0, ver, { map: dream.map, period: dream.step });
      ver = r.version;
    }
    quotaStore.grantVouchers(user.id, 5, now);

    const { url } = await app.listen(0, '127.0.0.1');
    chrome = spawn(
      resolveChromeBinary(),
      buildHeadlessChromeArgs({ userDir, url: 'about:blank', width: 1280, height: 720 }),
      { stdio: 'ignore' },
    );

    const portFile = path.join(userDir, 'DevToolsActivePort');
    for (let i = 0; i < 150 && !fs.existsSync(portFile); i++) await wait(100);
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(tabs.find((tab) => tab.type === 'page').webSocketDebuggerUrl);
    await once(socket, 'open', { signal: AbortSignal.timeout(10000) });

    let serial = 0;
    const pending = new Map();
    socket.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        const text = (msg.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ');
        consoleErrors.push(text);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        pageErrors.push(msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text ?? 'exception');
      }
    });

    function send(method, params = {}) {
      const id = ++serial;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP timeout on ${method}`));
        }, 20000);
        pending.set(id, {
          resolve: (val) => { clearTimeout(timer); resolve(val); },
          reject: (err) => { clearTimeout(timer); reject(err); },
        });
        socket.send(JSON.stringify({ id, method, params }));
      });
    }

    async function js(expression) {
      const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
      }
      return res.result.value;
    }

    async function until(expression, label = expression, timeoutMs = 15000) {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) {
        if (await js(`Boolean(${expression})`)) return;
        await wait(80);
      }
      throw new Error(`Timed out waiting for: ${label}`);
    }

    async function click(selector) {
      const expr = `document.querySelector(${JSON.stringify(selector)})`;
      await until(expr, `element ${selector}`);
      const point = await js(`(() => {
        const el = ${expr};
        if (!el) return null;
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const r = el.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2, disabled: Boolean(el.disabled) };
      })()`);
      assert.ok(point && !point.disabled, `Cannot click disabled/missing ${selector}`);
      for (const type of ['mousePressed', 'mouseReleased']) {
        await send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1 });
      }
    }

    async function shot(filename) {
      await wait(320);
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      const filePath = path.join(OUT_DIR, filename);
      fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
      console.log('SHOT', filePath);
      return filePath;
    }

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await send('Page.navigate', { url });
    await until('document.readyState === "complete"', 'page load');

    // Authenticate real account via API inside browser context so session cookie is set
    const loginOk = await js(`(async () => {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ identifier: 'v061_tester', password: 'Password123!' }),
      });
      return res.ok;
    })()`);
    assert.equal(loginOk, true, 'Browser login succeeded');

    // Reload so App picks up authenticated session cleanly
    await send('Page.reload', { ignoreCache: true });
    await until('window.__SNJLW__ && document.querySelector("button")', 'app ready');

    // Click through Splash -> CharSelect -> ServerSelect -> World
    let lastClickAt = 0;
    let lastSnap = '';
    const enterDeadline = Date.now() + 25000;
    while (Date.now() < enterDeadline) {
      const state = await js(`(() => {
        const inWorld = Boolean(document.querySelector('.hud-map-pill') && document.querySelector('[data-testid="v2-ow-dock-party"]'));
        const btns = [...document.querySelectorAll('button:not(:disabled)')].map((b) => ({
          txt: (b.innerText || b.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim(),
          cls: b.className,
        })).filter((b) => b.txt);
        return { inWorld, screen: window.__SNJLW__?.getScreen?.(), btns: btns.slice(0, 12) };
      })()`);
      if (state.inWorld) break;
      const snap = JSON.stringify({ s: state.screen, b: state.btns.map((x) => x.txt) });
      if (snap !== lastSnap) {
        console.log('ENTRY STATE:', snap);
        lastSnap = snap;
      }
      if (Date.now() - lastClickAt >= 450) {
        const clicked = await js(`(() => {
          const btns = [...document.querySelectorAll('button:not(:disabled)')];
          const match =
            btns.find((b) => /继续冒险|快速进入|开始\s*START|开始游戏|进入游戏|进入冒险|立即进入|进入服务器/.test(((b.innerText || '') + ' ' + (b.getAttribute('aria-label') || '')).trim())) ||
            btns.find((b) => /巡礼小测/.test(b.innerText || ''));
          if (match) {
            match.click();
            return (match.innerText || match.getAttribute('aria-label') || 'btn').trim();
          }
          return null;
        })()`);
        if (clicked) {
          console.log('ENTRY CLICK:', clicked);
          lastClickAt = Date.now();
        }
      }
      await wait(120);
    }
    const entered = await js('Boolean(document.querySelector(".hud-map-pill") && document.querySelector("[data-testid=\\"v2-ow-dock-party\\"]"))');
    if (!entered) {
      await shot('debug_stuck_entry.png');
      throw new Error('Timed out waiting for: enter world as authenticated player (see debug_stuck_entry.png)');
    }

    // Diagnostic check of world state before waiting for red-ring
    const worldDiag = await js(`(() => {
      const s = window.__SNJLW__?.getSave?.();
      const ring = document.querySelector('.tour-ring');
      return {
        mapId: s?.mapId,
        badgesLen: s?.badges?.length,
        island: s?.v4?.island,
        hasRing: Boolean(ring),
        ringClass: ring?.className ?? null,
        ringText: ring?.textContent?.trim() ?? null,
        modalCls: [...document.querySelectorAll('[role="dialog"], .modal-backdrop, .v2-modal')].map((e) => e.className),
      };
    })()`);
    console.log('WORLD DIAG:', JSON.stringify(worldDiag));

    // Wait for red-ring button in dream town (3/3 completed!)
    await until('document.querySelector(".tour-ring.tour-ring--done")', 'red-ring visible at 3/3', 6000);
    const ringText = await js('document.querySelector(".tour-ring")?.textContent?.trim()');
    assert.ok(ringText && ringText.includes('幻梦空间') && ringText.includes('3/3'), `Unexpected ring text: ${ringText}`);
    await shot('01_dream_town_ring_3of3.png');

    // Click red-ring -> open DreamSpaceV2 with voucher CTA
    await click('.tour-ring');
    await until('document.querySelector("[data-v2-dream-voucher=true]")', 'dream voucher button');
    // [Round 2 Blocker 2] Exercise IslandHost mode transitions (null -> 'dream' -> null -> 'dream')
    // to prove zero React Hook ordering crash (`Rendered fewer hooks than expected`)!
    await click('.tour-close');
    await until('!document.querySelector(".tour-cover")', 'dream modal closed before reopen');
    await click('.tour-ring');
    await until('document.querySelector("[data-v2-dream-voucher=true]")', 'dream voucher button after reopen');
    const dreamHint = await js('document.querySelector(".tour-dream-voucher-hint")?.textContent?.trim()');
    assert.ok(dreamHint && dreamHint.includes('5 张'), `Expected 5 vouchers shown, got: ${dreamHint}`);
    await shot('02_dream_voucher_panel.png');

    // Spend 1 voucher on real server -> 39s countdown begins & balance becomes 4
    await click('[data-v2-dream-voucher="true"]');
    await until('document.querySelector(".tour-strike")', 'dream 39s battle started after voucher');
    assert.equal(quotaStore.getQuotaState(user.id).voucherBalance, 4, 'Server must atomically deduct 1 voucher');
    await click('.tour-close');
    await until('!document.querySelector(".tour-cover")', 'dream modal closed');

    // Use the full-screen activity hub after the town attempt, with the same save and wallet.
    await js('window.__SNJLW__.openModal("activities_hub", "dream")');
    await until('document.querySelector(".dream-count")?.textContent.includes("0 / 4")', 'exhausted hub');
    await click('.dream-portal .festival-action');
    await until('document.querySelector(".sc-paper")?.textContent.includes("持有 4 张")', 'voucher confirmation');
    assert.equal(quotaStore.getQuotaState(user.id).voucherBalance, 4, 'Preview must not spend a voucher');
    await shot('09_dream_hub_refill.png');
    await click('.sc-paper .sc-confirm');
    await until('document.querySelector(".dream-count")?.textContent.includes("1 / 5")', 'refilled hub');
    assert.equal(quotaStore.getQuotaState(user.id).voucherBalance, 3, 'Exactly one voucher must be spent');
    await shot('10_dream_hub_refilled.png');
    await click('.dream-portal .festival-action');
    await until('document.querySelector("[data-v2-dream-start=true]")', 'travel with a paid attempt');
    await click('[data-v2-dream-start=true]');
    await until('document.querySelector(".tour-strike")', 'start the paid attempt');
    assert.equal(quotaStore.getQuotaState(user.id).voucherBalance, 3, 'Starting the paid attempt must be free');
    await click('.tour-close');
    await until('!document.querySelector(".tour-cover")', 'paid dream modal closed');
    console.log('PASS Dream hub 0/4 to 1/5, 4 to 3 vouchers, paid start at 3');

    // Open PartyV2 via HUD dock
    await click('[data-testid="v2-ow-dock-party"]');
    await until('document.querySelector("[data-v2-party-deposit=true]")', 'party quick deposit button');
    await shot('03_party_quick_deposit.png');

    // Test quick deposit moves selected sprite into storage & updates selected pet
    const partyLenBefore = await js('window.__SNJLW__.getSave().party.length');
    const storageLenBefore = await js('window.__SNJLW__.getSave().storage.length');
    await click('[data-v2-party-deposit="true"]');
    await until(`window.__SNJLW__.getSave().party.length === ${partyLenBefore - 1}`, 'party shrunk after quick deposit');
    assert.equal(await js('window.__SNJLW__.getSave().storage.length'), storageLenBefore + 1);

    // Switch to Skills tab & open SkillAwakenV2 -> tap equipped slot #2 and check full detail card
    await click('[data-v2-party-tab-btn="skills"]');
    await until('document.querySelector(".v2-pt-awaken-entry")', 'skill awaken entry');
    await click('.v2-pt-awaken-entry');
    await until('document.querySelector("[data-v2-awaken-slot=\\"1\\"]")', 'equipped slot 2');
    await click('[data-v2-awaken-slot="1"]');
    const detailInfo = await js(`(() => {
      const d = document.querySelector('[data-v2-awaken-detail="true"]');
      return d ? { id: d.getAttribute('data-v2-awaken-detail-id'), text: d.textContent.trim() } : null;
    })()`);
    assert.ok(detailInfo && detailInfo.text.includes('出战第 2 招') && detailInfo.text.includes('PP'), `Bad skill detail: ${JSON.stringify(detailInfo)}`);
    await shot('04_skill_awaken_detail.png');
    await click('.v2-pt-shell--awaken .v2-pt-close-btn');
    await until('!document.querySelector(".v2-pt-shell--awaken")', 'skill awaken closed');

    // Open SpriteStorageV2 -> open 17-type filter popover
    await click('[data-v2-open-storage="true"]');
    await until('document.querySelector("[data-v2-storage-type-picker=true]")', 'storage type picker');
    await click('[data-v2-storage-type-picker="true"]');
    await until('document.querySelector("[data-v2-storage-type-popover=true]")', 'storage 17-type popover');
    const popTypeCount = await js('document.querySelectorAll("[data-v2-storage-pop-type]").length');
    assert.equal(popTypeCount, 17, `Expected 17 types in storage popover, got ${popTypeCount}`);
    await shot('05_storage_all_17_types.png');

    // Filter by 地系 (previously missing!), confirm match, then reset to ALL
    await click('[data-v2-storage-pop-type="地"]');
    await until('!document.querySelector("[data-v2-storage-type-popover=true]")', 'popover closed');
    const groundCells = await js('document.querySelectorAll("[data-v2-storage-uid]").length');
    assert.ok(groundCells >= 1, 'Ground filter must find Tisitan');
    await click('[data-v2-storage-type="ALL"]');

    // Select Lv.100 5★ shiny sprite -> click Unlock Release -> capture high-risk confirm dialog
    await click(`[data-v2-storage-uid="${lv100Shiny.uid}"]`);
    await until('document.querySelector("[data-v2-storage-unlock-release=true]")', 'unlock release button');
    await click('[data-v2-storage-unlock-release="true"]');
    await until('document.querySelector("[data-v2-storage-confirm-dialog=\\"unlock\\"]")', 'high-risk unlock dialog');
    await shot('06_storage_unlock_release_confirm.png');

    // Confirm release actually removes the unlocked Lv.100 shiny sprite
    const storageBeforeRel = await js('window.__SNJLW__.getSave().storage.length');
    await click('[data-v2-storage-confirm-release="true"]');
    await until(`window.__SNJLW__.getSave().storage.length === ${storageBeforeRel - 1}`, 'unlocked Lv.100 sprite released');
    await click('.v2-pt-shell--storage .v2-pt-close-btn');
    await until('!document.querySelector(".v2-pt-shell--storage")', 'storage closed');
    await click('.v2-pt-shell--party .v2-pt-close-btn');
    await until('!document.querySelector(".v2-pt-shell--party")', 'party closed');

    // Open PokedexV2 -> click 组合羁绊 tab -> capture Combo Bonds overlay
    await click('[data-testid="v2-ow-dock-pokedex"]');
    await until('document.querySelector("[data-v2-dex-tab-btn=\\"combos\\"]")', 'pokedex combos button');
    await click('[data-v2-dex-tab-btn="combos"]');
    await until('document.querySelector("[data-v2-dex-overlay=\\"combos\\"]")', 'pokedex combos overlay');
    const comboCards = await js('document.querySelectorAll("[data-v2-dex-combo]").length');
    assert.ok(comboCards >= 4, `Expected >=4 combo cards, got ${comboCards}`);
    await shot('07_pokedex_combo_bonds.png');
    await click('.v2-dx-close-btn');
    await until('!document.querySelector(".v2-dx-shell")', 'pokedex closed');

    // Mobile portrait 390×844 safe-area bottom bar & enlarged reward toast
    await send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await wait(350);
    // Trigger a live toast & pickup toast via real pickup helper so both enlarged toasts render on mobile!
    await js(`(() => {
      window.__SNJLW__.triggerPickupToast?.('donut_mid', '中级甜甜圈');
    })()`);
    // Also trigger a status toast via clicking display mode orb
    await click('[aria-label="切换显示模式"]');
    await wait(200);
    const toastFontSize = await js(`(() => {
      const el = document.querySelector('.sn-toast');
      return el ? parseFloat(getComputedStyle(el).fontSize) : 0;
    })()`);
    assert.ok(toastFontSize >= 15.5, `Expected enlarged sn-toast font >= 15.5px, got ${toastFontSize}`);
    await shot('08_mobile_390x844_bottom_toast.png');

    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join(' | ')}`);
    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join(' | ')}`);
    console.log('All real-browser interactive flows & 10 screenshots passed with 0 console/page errors!');
  } finally {
    socket?.close();
    if (chrome?.pid && chrome.exitCode === null && chrome.signalCode === null) {
      const exited = once(chrome, 'exit');
      chrome.kill('SIGTERM');
      await Promise.race([exited, wait(2000, null, { ref: false })]);
      if (chrome.exitCode === null && chrome.signalCode === null) chrome.kill('SIGKILL');
      await exited;
    }
    await app.close();
    fs.rmSync(userDir, { recursive: true, force: true, maxRetries: 5 });
  }
}

await run();
