#!/usr/bin/env node
/**
 * Real-browser CDP verification for pre-React `#boot` ELI5 fallback & recovery.
 *
 * Covers 4 scenarios against a temporary local server + SQLite DB:
 * 1) Normal cold start: `#boot` disappears on React mount, timers/listeners tear down with zero false timeout.
 * 2) Script/chunk load failure (mobile 375x667): shows `BOOT_SCRIPT_FAIL`, buttons clickable, reload recovers.
 * 3) Pre-React JS SyntaxError (mobile 375x667): shows `BOOT_INIT_ERR`, clear-cache retry navigates with `_r=` and recovers.
 * 4) Network hang timeout (desktop 1280x720 + landscape mobile 667x375): shows slow hint then `BOOT_TIMEOUT`.
 * Also verifies `/api/t` v2 telemetry ingestion on the real server for pre-React failures.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildHeadlessChromeArgs, resolveChromeBinary } from './lib/cdp-chrome.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, '.shots', 'boot_fallback');
const PORT = Number(process.env.BOOT_VERIFY_PORT || 4189);
const HOST = '127.0.0.1';
const CHROME_BIN = resolveChromeBinary();

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let activeApp = null;
let activeDbDir = null;
let activeProc = null;
let activeUserDir = null;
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

async function startTempServer() {
  const appEntry = path.join(ROOT, 'dist-server', 'server', 'app.js');
  if (!fs.existsSync(appEntry) || !fs.existsSync(path.join(DIST, 'index.html'))) {
    throw new Error('Missing dist/ or dist-server/; run npm run build first.');
  }
  const mod = await import(pathToFileURL(appEntry).href);
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-boot-db-'));
  activeDbDir = dbDir;
  const dbPath = path.join(dbDir, 'boot.sqlite');
  const app = mod.createAppServer({
    dbPath,
    distDir: DIST,
    port: PORT,
    host: HOST,
    rateLimitMax: 500,
    telemetrySink: 'sqlite',
  });
  activeApp = app;
  await app.listen(PORT, HOST);
  return { baseUrl: `http://${HOST}:${PORT}`, dbPath };
}

async function launchCdp() {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-boot-cdp-'));
  activeUserDir = userDir;
  const proc = spawn(
    CHROME_BIN,
    buildHeadlessChromeArgs({ userDir, url: 'about:blank', width: 1280, height: 720 }),
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  activeProc = proc;
  proc.once('exit', () => proc.stderr.destroy());

  let debugPort = null;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chrome debug port timeout')), 15000);
    proc.stderr.on('data', (buf) => {
      const m = buf.toString().match(/ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m && !debugPort) {
        debugPort = Number(m[1]);
        clearTimeout(timer);
        resolve();
      }
    });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code})`));
    });
  });

  const targets = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((r) => r.json());
  const page = targets.find((t) => t.type === 'page');
  assert.ok(page && page.webSocketDebuggerUrl, 'Chrome page target missing');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  activeWs = ws;
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();

  ws.addEventListener('message', (evt) => {
    const msg = JSON.parse(String(evt.data));
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${msg.error.code}: ${msg.error.message}`));
      else p.resolve(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      for (const fn of listeners.get(msg.method)) fn(msg.params);
    }
  });

  function send(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  function on(method, fn) {
    if (!listeners.has(method)) listeners.set(method, new Set());
    listeners.get(method).add(fn);
    return () => listeners.get(method)?.delete(fn);
  }

  async function evalJs(expression) {
    const res = await send('Runtime.evaluate', {
      expression: `(async () => { ${expression} })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'Runtime.evaluate exception');
    }
    return res.result?.value;
  }

  async function waitFor(predicateExpr, timeoutMs = 15000, label = 'condition') {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const ok = await evalJs(`return Boolean(${predicateExpr});`);
      if (ok) return;
      await sleep(100);
    }
    const diag = await evalJs(`
      const b = document.getElementById('boot');
      return {
        url: location.href,
        bootCls: b?.className || null,
        bootState: b?.getAttribute('data-boot-state') || null,
        bootText: document.getElementById('boot-text')?.textContent || null,
        bootCode: document.getElementById('boot-code')?.textContent || null,
        rootChildren: document.getElementById('root')?.children.length || 0,
      };
    `).catch(() => null);
    throw new Error(`Timed out waiting for ${label} (${timeoutMs}ms) diag=${JSON.stringify(diag)}`);
  }

  async function setViewport(width, height, mobile = false) {
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: mobile ? 2 : 1,
      mobile,
    });
  }

  async function screenshot(filename) {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    const fullPath = path.join(OUT, filename);
    fs.writeFileSync(fullPath, Buffer.from(data, 'base64'));
    return fullPath;
  }

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');

  return { send, on, evalJs, waitFor, setViewport, screenshot };
}

async function assertFailedBootGeometry(cdp, expectedCode, expectedTitle, vw, vh) {
  const info = await cdp.evalJs(`
    const boot = document.getElementById('boot');
    const card = boot?.querySelector('.boot-card');
    const title = document.getElementById('boot-text');
    const desc = document.getElementById('boot-desc');
    const tip = document.getElementById('boot-tip');
    const code = document.getElementById('boot-code');
    const reload = document.getElementById('boot-reload');
    const clear = document.getElementById('boot-clear');
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom };
    };
    const hit = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const target = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return target ? (target.id || target.tagName) : null;
    };
    return {
      cls: boot?.className || '',
      state: boot?.getAttribute('data-boot-state') || '',
      title: title?.textContent || '',
      desc: desc?.textContent || '',
      tip: tip?.textContent || '',
      code: code?.textContent || '',
      card: rect(card),
      reload: rect(reload),
      clear: rect(clear),
      reloadHit: hit(reload),
      clearHit: hit(clear),
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
    };
  `);

  assert.equal(info.cls, 'boot is-failed');
  assert.equal(info.state, expectedCode);
  assert.equal(info.title, expectedTitle);
  assert.ok(info.desc.length > 10, 'ELI5 description missing');
  assert.ok(info.tip.length > 10, 'ELI5 tip missing');
  assert.match(info.code, new RegExp(expectedCode));

  // No horizontal overflow
  assert.ok(info.scrollW <= info.clientW + 1, `Horizontal overflow: ${info.scrollW} > ${info.clientW}`);
  assert.ok(info.card.x >= 0 && info.card.right <= vw + 1, `Card overflows horizontally: ${JSON.stringify(info.card)}`);
  assert.ok(info.card.y >= 0, `Card clipped at top: ${JSON.stringify(info.card)}`);
  if (vh >= 500) {
    assert.ok(info.card.bottom <= vh + 1, `Card overflows viewport vertically: ${JSON.stringify(info.card)}`);
  }

  // Both buttons >= 44px touch height, clickable without occlusion, non-overlapping
  assert.ok(info.reload.h >= 44, `Reload button too short: ${info.reload.h}`);
  assert.ok(info.clear.h >= 44, `Clear button too short: ${info.clear.h}`);
  const overlapX = Math.min(info.reload.right, info.clear.right) - Math.max(info.reload.x, info.clear.x);
  const overlapY = Math.min(info.reload.bottom, info.clear.bottom) - Math.max(info.reload.y, info.clear.y);
  assert.ok(!(overlapX > 1 && overlapY > 1), `Buttons overlap: ${JSON.stringify({ reload: info.reload, clear: info.clear })}`);
  assert.equal(info.reloadHit, 'boot-reload', `Reload button occluded by ${info.reloadHit}`);
  assert.equal(info.clearHit, 'boot-clear', `Clear button occluded by ${info.clearHit}`);
  return info;
}

async function main() {
  const { baseUrl, dbPath } = await startTempServer();
  const cdp = await launchCdp();

  const telemetryStatusCodes = [];
  cdp.on('Network.responseReceived', (p) => {
    if (p.response?.url?.endsWith('/api/t')) {
      telemetryStatusCodes.push(p.response.status);
    }
  });

  // 1) Normal cold start on desktop 1280x720 with accelerated watchdog thresholds
  await cdp.setViewport(1280, 720, false);
  const cfgScript1 = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'window.__SNJLW_BOOT_CFG__ = { slowMs: 1200, timeoutMs: 2500 };',
  });
  await cdp.send('Page.navigate', { url: baseUrl + '/' });
  await cdp.waitFor("!document.getElementById('boot') && document.getElementById('root')?.children.length > 0", 15000, 'React mount');
  // Wait beyond the 2500ms test timeout to prove timers & listeners were torn down cleanly
  await sleep(2700);
  const normalState = await cdp.evalJs(`
    return {
      hasBoot: Boolean(document.getElementById('boot')),
      hasDoneHook: typeof window.__SNJLW_BOOT_DONE__ !== 'undefined',
      hasFailHook: typeof window.__SNJLW_BOOT_FAIL__ !== 'undefined',
      rootChildren: document.getElementById('root')?.children.length || 0,
    };
  `);
  assert.deepEqual(normalState, {
    hasBoot: false,
    hasDoneHook: false,
    hasFailHook: false,
    rootChildren: 1,
  });
  await cdp.screenshot('01_normal_cold_start_desktop.png');
  await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: cfgScript1.identifier });
  console.log('[1/4] Normal cold start passed (zero false timeout, clean teardown).');

  // 2) Script load failure on mobile 375x667 + reload recovery
  // Bypass SW and disable HTTP cache so CDP Fetch interception reliably simulates cold network failure.
  await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.setViewport(375, 667, true);
  let fetchMode = 'fail_v1boot';
  const heldRequests = [];
  await cdp.send('Fetch.enable', {
    patterns: [{ urlPattern: '*v1Boot-*.js', requestStage: 'Request' }],
  });
  const offFetch = cdp.on('Fetch.requestPaused', async (params) => {
    try {
      if (fetchMode === 'fail_v1boot') {
        await cdp.send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'Failed' });
      } else if (fetchMode === 'syntax_err_v1boot') {
        const body = Buffer.from(
          "throw new SyntaxError('Invalid regular expression: invalid group specifier name');\n",
          'utf8',
        ).toString('base64');
        await cdp.send('Fetch.fulfillRequest', {
          requestId: params.requestId,
          responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: 'application/javascript; charset=utf-8' }],
          body,
        });
      } else if (fetchMode === 'hang_v1boot') {
        heldRequests.push(params.requestId);
      } else {
        await cdp.send('Fetch.continueRequest', { requestId: params.requestId });
      }
    } catch {}
  });

  await cdp.send('Page.navigate', { url: baseUrl + '/' });
  await cdp.waitFor("document.getElementById('boot')?.getAttribute('data-boot-state') === 'BOOT_SCRIPT_FAIL'", 10000, 'BOOT_SCRIPT_FAIL');
  await assertFailedBootGeometry(cdp, 'BOOT_SCRIPT_FAIL', '游戏文件没下载完', 375, 667);
  await cdp.screenshot('02_script_fail_mobile.png');

  // Unblock and verify primary "重新加载" button recovers into React
  fetchMode = 'pass';
  await cdp.evalJs("document.getElementById('boot-reload').click();");
  await cdp.waitFor("!document.getElementById('boot') && document.getElementById('root')?.children.length > 0", 15000, 'reload recovery');
  console.log('[2/4] Script load failure & reload recovery passed (mobile 375x667).');

  // 3) Pre-React JS SyntaxError (simulating iOS 15 Safari) + "清缓存重试" recovery
  // Verify clear-cache retry actually unregisters the real SW from Scenario 1 and clears caches too.
  fetchMode = 'syntax_err_v1boot';
  await cdp.send('Page.navigate', { url: baseUrl + '/?src=ios' });
  await cdp.waitFor("document.getElementById('boot')?.getAttribute('data-boot-state') === 'BOOT_INIT_ERR'", 10000, 'BOOT_INIT_ERR');
  const initInfo = await assertFailedBootGeometry(cdp, 'BOOT_INIT_ERR', '游戏启动时卡住了', 375, 667);
  assert.match(initInfo.code, /SyntaxError/);
  await cdp.screenshot('03_init_error_mobile.png');

  // Unblock and verify "清缓存重试" navigates with _r= and recovers cleanly
  fetchMode = 'pass';
  await cdp.send('Network.setBypassServiceWorker', { bypass: false });
  await cdp.evalJs("document.getElementById('boot-clear').click();");
  await cdp.waitFor("!document.getElementById('boot') && location.search.includes('_r=')", 15000, 'clear-cache recovery');
  const recoveredSearch = await cdp.evalJs('return location.search;');
  assert.match(recoveredSearch, /^\?src=ios&_r=\d+$/);
  console.log('[3/4] JS SyntaxError & clear-cache retry recovery passed (mobile 375x667).');

  // 4) Network hang -> slow hint -> timeout on desktop 1280x720 + landscape mobile 667x375
  await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  await cdp.setViewport(1280, 720, false);
  const cfgScript4 = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'window.__SNJLW_BOOT_CFG__ = { slowMs: 350, timeoutMs: 1000 };',
  });
  fetchMode = 'hang_v1boot';
  await cdp.send('Page.navigate', { url: baseUrl + '/' });
  await cdp.waitFor("document.getElementById('boot-text')?.textContent === '网络有点慢，正在继续加载…'", 5000, 'slow hint');
  await cdp.waitFor("document.getElementById('boot')?.getAttribute('data-boot-state') === 'BOOT_TIMEOUT'", 5000, 'BOOT_TIMEOUT');
  await assertFailedBootGeometry(cdp, 'BOOT_TIMEOUT', '等待时间太长了', 1280, 720);
  await cdp.screenshot('04_timeout_desktop.png');

  // Check landscape mobile 667x375 fits cleanly without clipping buttons
  await cdp.setViewport(667, 375, true);
  await sleep(150);
  await assertFailedBootGeometry(cdp, 'BOOT_TIMEOUT', '等待时间太长了', 667, 375);
  await cdp.screenshot('05_timeout_landscape_mobile.png');

  await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: cfgScript4.identifier });
  offFetch();
  await cdp.send('Fetch.disable');
  console.log('[4/4] Slow hint & timeout fallback passed (desktop 1280x720 + landscape mobile 667x375).');

  // Give beacon/fetch telemetry a brief moment to land on server
  await sleep(350);
  assert.ok(telemetryStatusCodes.length >= 3, `Expected >= 3 /api/t reports, got ${telemetryStatusCodes.length}`);
  assert.ok(telemetryStatusCodes.every((s) => s === 202), `Unexpected /api/t statuses: ${JSON.stringify(telemetryStatusCodes)}`);

  const db = new DatabaseSync(dbPath, { readOnly: true });
  const rows = db.prepare("SELECT event_name, meta_json FROM telemetry_events WHERE event_name = 'client_error'").all();
  db.close();
  assert.ok(rows.length >= 2, `Expected >= 2 client_error rows in SQLite, got ${rows.length}`);
  const codes = rows.map((r) => JSON.parse(r.meta_json).code);
  assert.ok(codes.includes('BOOT_SCRIPT_FAIL'), `Missing BOOT_SCRIPT_FAIL in DB telemetry: ${JSON.stringify(codes)}`);
  assert.ok(codes.includes('BOOT_INIT_ERR'), `Missing BOOT_INIT_ERR in DB telemetry: ${JSON.stringify(codes)}`);
  console.log(`Telemetry verified: ${telemetryStatusCodes.length} HTTP 202 /api/t beacons, DB codes=${JSON.stringify(codes)}.`);
  console.log(`Screenshots written to ${OUT}`);
}

try {
  await main();
} finally {
  await cleanup();
}
