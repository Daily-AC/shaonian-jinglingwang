#!/usr/bin/env node
/**
 * Wave 1B Headless Chromium Visual & Telemetry Regression Verifier.
 *
 * Verifies in real Chromium against the production dist/ bundle + isolated temp SQLite server:
 * 1. Defect 2 (WorldStage.tsx): Opening a modal (bag) for >3.5s and closing it emits ZERO
 *    `code=602 render_freeze` alerts on both `/api/t` and SQLite `telemetry_events`.
 * 2. Defect 1 (BattleStage.tsx + game.css): Classic BattleStage Golden-Grid Evolution Ceremony
 *    scrolls `[data-evo-grid-bg="1"]` inside `overflow: hidden` while keeping foreground
 *    title, sprite, parchment box, and buttons at strictly 0px drift across a full 1.8s cycle.
 *
 * Run: node --experimental-strip-types scripts/verify-wave1b-browser.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { expForLevel } from '../src/engine/core.ts';
import { buildHeadlessChromeArgs, resolveChromeBinary } from './lib/cdp-chrome.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CHROME_BIN = resolveChromeBinary();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let activeApp = null;
let activeDbDir = null;
let activeUserDir = null;
let activeProc = null;
let activeWs = null;
let cleanedUp = false;

async function cleanup() {
  if (cleanedUp) return;
  cleanedUp = true;
  try { activeWs?.close(); } catch {}
  activeWs = null;
  if (activeProc && !activeProc.killed) {
    try { activeProc.kill('SIGTERM'); } catch {}
    await sleep(300);
    if (activeProc && activeProc.exitCode === null) {
      try { activeProc.kill('SIGKILL'); } catch {}
    }
  }
  activeProc = null;
  if (activeApp) {
    try { await activeApp.close(); } catch {}
  }
  activeApp = null;
  for (const dir of [activeDbDir, activeUserDir]) {
    if (dir) {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }); } catch {}
    }
  }
  activeDbDir = null;
  activeUserDir = null;
}

process.on('SIGINT', async () => { await cleanup(); process.exit(130); });
process.on('SIGTERM', async () => { await cleanup(); process.exit(143); });

async function launchCdp(url) {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-wave1b-chrome-'));
  activeUserDir = userDir;
  const proc = spawn(
    CHROME_BIN,
    buildHeadlessChromeArgs({ userDir, url, width: 1280, height: 720, debugPort: 0 }),
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  activeProc = proc;

  let debugPort = 0;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chrome startup timeout')), 15000);
    proc.stderr.on('data', (buf) => {
      const m = buf.toString().match(/ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m && !debugPort) {
        debugPort = Number(m[1]);
        clearTimeout(timer);
        resolve();
      }
    });
    proc.on('exit', (code) => {
      if (!debugPort) {
        clearTimeout(timer);
        reject(new Error(`Chrome exited early (${code})`));
      }
    });
  });

  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch {}
    await sleep(120);
  }
  if (!wsUrl) throw new Error('No Chrome page target found');

  const ws = new WebSocket(wsUrl);
  activeWs = ws;
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });

  let seq = 1;
  const pending = new Map();
  const listeners = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data.toString());
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      for (const fn of listeners.get(msg.method)) fn(msg.params);
    }
  });

  const cdp = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = seq++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(fn);
  };
  const evalJs = async (expression) => {
    const res = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      throw new Error(`JS error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
    }
    return res.result?.value;
  };
  const waitFor = async (expr, timeoutMs = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      if (await evalJs(`Boolean(${expr})`)) return true;
      await sleep(120);
    }
    return false;
  };

  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Network.enable');
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  return { cdp, on, evalJs, waitFor };
}

async function main() {
  const appEntry = path.join(ROOT, 'dist-server', 'server', 'app.js');
  if (!fs.existsSync(appEntry)) {
    throw new Error(`Missing ${appEntry}; run npm run build first.`);
  }
  const { createAppServer } = await import(pathToFileURL(appEntry).href);
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-wave1b-browser-'));
  activeDbDir = dbDir;
  const app = createAppServer({
    dbPath: path.join(dbDir, 'browser.sqlite'),
    spoolDir: path.join(dbDir, 'spool'),
    telemetrySink: 'sqlite',
    staticDir: path.join(ROOT, 'dist'),
    rateLimitMax: 500,
    telemetryRateLimitMax: 500,
  });
  activeApp = app;
  const { url: baseUrl } = await app.listen(0, '127.0.0.1');

  // Seed a synthetic account with Lv. 15 huoxintu (1 EXP before Lv. 16 evolution -> huoweitu)
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'browser_qa_wave1b', password: 'Password123!' }),
  });
  assert.equal(regRes.status, 201);
  const setCookie = regRes.headers.get('set-cookie') ?? '';
  const cookiePair = setCookie.split(';')[0] ?? '';
  const [cookieName, cookieValue] = cookiePair.split('=');
  const { user, token } = await regRes.json();

  const createRes = await fetch(`${baseUrl}/api/save/0/create`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      playerName: '视觉回归测试',
      gender: 'M',
      serverName: '0001 源深镇',
      starterId: 'huoxintu',
    }),
  });
  assert.equal(createRes.status, 201);
  const { save } = await createRes.json();

  const starter = { ...save.party[0], level: 15, exp: Math.max(0, expForLevel(16) - 1), hp: 120 };
  const readySave = {
    ...save,
    mapId: 'route11',
    pos: { x: 460, y: 340 },
    party: [starter],
    tutorialStep: 6,
    flags: { ...save.flags, homeIntroDone: true, route11IntroDone: true, shanbeiIntroDone: true },
  };
  app.db
    .getRawDb()
    .prepare('UPDATE saves SET map_id = ?, payload_json = ? WHERE user_id = ? AND slot_index = 0')
    .run('route11', JSON.stringify(readySave), user.id);

  const { cdp, on, evalJs, waitFor } = await launchCdp('about:blank');

  // Record every POST /api/t telemetry payload sent by Chromium
  const capturedTelemetryEvents = [];
  on('Network.requestWillBeSent', (params) => {
    const req = params?.request;
    if (req?.method === 'POST' && typeof req.url === 'string' && req.url.endsWith('/api/t') && req.postData) {
      try {
        const body = JSON.parse(req.postData);
        if (Array.isArray(body?.ev)) {
          for (const tuple of body.ev) capturedTelemetryEvents.push(tuple);
        }
      } catch {}
    }
  });

  // Set auth cookie & classic BattleStage preference before loading app
  await cdp('Network.setCookie', {
    name: cookieName,
    value: cookieValue,
    url: baseUrl,
    httpOnly: true,
    sameSite: 'Lax',
  });
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      localStorage.setItem('snjlw_ui_prefs_v2', JSON.stringify({
        theaterMode: false,
        timerEnabled: true,
        shakeEnabled: false,
        retroDateEgg: false,
        autoHealAfterBattle: false,
        v2BattleEnabled: false
      }));
    `,
  });

  await cdp('Page.navigate', { url: baseUrl });

  // Wait for splash screen to finish mounting and click START orb ("开始 START")
  assert.equal(await waitFor(`Boolean(document.querySelector('button[aria-label="注册账号"]'))`, 15000), true, 'Splash failed to load');
  await sleep(400);
  await evalJs(`(() => {
    const startBtn = [...document.querySelectorAll('button')].find((b) =>
      /开始\s*START|开始游戏/.test((b.innerText || b.getAttribute('aria-label') || '').trim()),
    );
    (startBtn || document.querySelector('button[aria-label="注册账号"]'))?.click();
  })()`);

  // Wait for character select ("进入冒险")
  assert.equal(
    await waitFor(`Boolean(document.querySelector('button[aria-label="进入冒险"]'))`, 15000),
    true,
    'Character select ("进入冒险") never appeared',
  );
  await sleep(250);
  await evalJs(`document.querySelector('button[aria-label="进入冒险"]')?.click()`);

  // Wait for server select ("快速进入") and click it
  assert.equal(
    await waitFor(`[...document.querySelectorAll('button')].some((b) => /快速进入/.test(b.innerText || ''))`, 12000),
    true,
    'Server select ("快速进入") never appeared',
  );
  await evalJs(`(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => /快速进入/.test(b.innerText || ''));
    if (btn) btn.click();
  })()`);

  // Wait until WorldStage is active (screen === 'world' and canvas mounted)
  assert.equal(
    await waitFor(`window.__SNJLW__?.stats?.()?.screen === 'world' && Boolean(document.querySelector('canvas'))`, 25000),
    true,
    'Overworld WorldStage never became active',
  );
  await sleep(500);

  // ==================== Check 1: Defect 2 — Open modal >3.5s, close it, assert ZERO 602 render_freeze ====================
  await evalJs(`window.__SNJLW__.openModal('bag')`);
  await sleep(3900); // > 3.5s occluded freeze window
  await evalJs(`window.__SNJLW__.closeModal()`);
  await sleep(1200); // resume overworld frames
  // Force telemetry flush via pagehide-style flush or visibilitychange? No, trigger synthetic flush via dispatch
  await evalJs(`window.dispatchEvent(new Event('pagehide'))`);
  await sleep(350);

  const freezeInNetwork = capturedTelemetryEvents.filter((ev) => ev[1] === 602);
  const freezeInDb = app.db
    .getRawDb()
    .prepare(`SELECT COUNT(*) AS n FROM telemetry_events WHERE event_name = 'render_freeze' OR meta_json LIKE '%render_freeze%'`)
    .get().n;
  assert.equal(
    freezeInNetwork.length,
    0,
    `Expected 0 code=602 render_freeze events in /api/t after 3.9s modal open, got ${freezeInNetwork.length}`,
  );
  assert.equal(
    freezeInDb,
    0,
    `Expected 0 render_freeze rows in SQLite telemetry_events after 3.9s modal open, got ${freezeInDb}`,
  );
  console.log('PASS  browser_defect2_worldstage_modal_3900ms_zero_602_render_freeze');

  // ==================== Check 2: Defect 1 — Classic BattleStage Evolution Ceremony 0px foreground drift ====================
  await evalJs(`window.__SNJLW__.startSampleBattle('xialulu', 3)`);
  assert.equal(
    await waitFor(`document.body.innerText.includes('技能') || document.querySelector('.battle-skill-btn, button')`),
    true,
    'Classic BattleStage never opened',
  );
  await sleep(350);
  await evalJs(`window.__SNJLW__.skipBattleIntro()`);
  await sleep(250);
  await evalJs(`window.__SNJLW__.forceEnemyLowHp()`);
  await sleep(200);

  // Attack until battle finishes and reaches evolution ceremony ([data-evo-ceremony="1"])
  let reachedEvo = false;
  for (let step = 0; step < 30; step++) {
    const hasEvo = await evalJs(`Boolean(document.querySelector('[data-evo-ceremony="1"]'))`);
    if (hasEvo) {
      reachedEvo = true;
      break;
    }
    await evalJs(`(() => {
      // First look for victory/next/continue buttons to advance from result summary to evolve step
      const advanceBtn = [...document.querySelectorAll('button')].find((b) => {
        const r = b.getBoundingClientRect();
        if (r.width < 10 || r.height < 10 || b.disabled) return false;
        return /下一步|继续|进化|查看|确定|领取/.test((b.innerText || '').trim());
      });
      if (advanceBtn) { advanceBtn.click(); return 'advance'; }
      // Otherwise click first available battle skill button
      const skillBtn = [...document.querySelectorAll('button')].find((b) => {
        const r = b.getBoundingClientRect();
        if (r.width < 40 || r.height < 24 || b.disabled) return false;
        const txt = (b.innerText || '').trim();
        return /PP|威力|撞击|火花|冲击|抓|电光|叫声/.test(txt) && !/逃跑|捕捉|换宠|背包/.test(txt);
      });
      if (skillBtn) { skillBtn.click(); return 'skill'; }
      return null;
    })()`);
    await sleep(350);
  }
  assert.equal(reachedEvo, true, 'Failed to reach classic BattleStage [data-evo-ceremony="1"]');

  // Sample bounding boxes & background transform across 7 timestamps spanning 1.8s animation cycle
  const samples = [];
  for (let i = 0; i < 7; i++) {
    const snap = await evalJs(`(() => {
      const root = document.querySelector('[data-evo-ceremony="1"]');
      const bg = document.querySelector('[data-evo-grid-bg="1"]');
      const fg = document.querySelector('[data-evo-foreground="1"]');
      const title = root?.querySelector('.battle-hd-title-crown, .flash-title-crown');
      const parchment = root?.querySelector('.parchment-box');
      const btn = root?.querySelector('button');
      const rectOf = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.left * 100) / 100, y: Math.round(r.top * 100) / 100, w: Math.round(r.width * 100) / 100, h: Math.round(r.height * 100) / 100 };
      };
      return {
        rootOverflow: root ? getComputedStyle(root).overflow : null,
        rootAnimation: root ? getComputedStyle(root).animationName : null,
        bgTransform: bg ? getComputedStyle(bg).transform : null,
        bgAnimation: bg ? getComputedStyle(bg).animationName : null,
        bgPointerEvents: bg ? getComputedStyle(bg).pointerEvents : null,
        fg: rectOf(fg),
        title: rectOf(title),
        parchment: rectOf(parchment),
        btn: rectOf(btn),
      };
    })()`);
    samples.push(snap);
    if (i < 6) await sleep(300);
  }

  assert.equal(samples[0].rootOverflow, 'hidden', 'Ceremony container must have overflow: hidden');
  assert.equal(samples[0].rootAnimation, 'none', 'Ceremony outer container must NOT animate transform');
  assert.equal(samples[0].bgAnimation, 'evoGridScroll', 'Dedicated background child must run evoGridScroll');
  assert.equal(samples[0].bgPointerEvents, 'none', 'Dedicated background child must have pointer-events: none');

  const uniqueBgTransforms = new Set(samples.map((s) => s.bgTransform));
  assert.ok(uniqueBgTransforms.size >= 3, `Expected active scrolling bg grid transforms, got ${[...uniqueBgTransforms]}`);

  for (const key of ['fg', 'title', 'parchment', 'btn']) {
    const base = samples[0][key];
    assert.ok(base && base.w > 10 && base.h > 10, `Missing foreground element ${key}`);
    for (const [idx, s] of samples.entries()) {
      const dx = Math.abs(s[key].x - base.x);
      const dy = Math.abs(s[key].y - base.y);
      assert.equal(dx, 0, `Foreground ${key} drifted dx=${dx}px at sample ${idx}`);
      assert.equal(dy, 0, `Foreground ${key} drifted dy=${dy}px at sample ${idx}`);
    }
  }
  console.log(
    `PASS  browser_defect1_classic_evo_ceremony_0px_foreground_drift (bgTransforms=${uniqueBgTransforms.size})`,
  );
  console.log('ALL 2/2 HEADLESS CHROMIUM VISUAL & TELEMETRY REGRESSION CHECKS PASSED');
}

main()
  .catch((err) => {
    console.error('WAVE 1B BROWSER VERIFICATION FAILED:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup();
  });
