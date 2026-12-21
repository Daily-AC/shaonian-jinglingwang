#!/usr/bin/env node
/**
 * Browser modal geometry and direct-state regression checks — 《少年精灵王》
 *
 * Closes the blind spot where pure-Node tests + FTUE HUD bbox passed while broken
 * modals shipped to production:
 *  - Verifies Entry / J92 shared primitives (zero leaked drop-shadow / blur / broken imgs)
 *  - Verifies PartyModal / SpriteStorageModal / SkillAwakenModal centering, top offset,
 *    unclipped [X] (at 960x560@1x, 1440x900@2x, and 2000x1161@1x), backdrop block, & close
 *  - Sweeps 35+ core modals for horizontal centering, stage bounds, unclipped [X] with
 *    real elementFromPoint hit-test, unclipped non-scrolling primary CTA buttons
 *    (visibleAreaRatio >= 0.99), non-scrolling .flash-subcard overflow, zero HUD click
 *    bleed-through, zero broken images, and zero backdrop-filter blur
 *  - Verifies high-risk interactive guards:
 *      * EvWheelModal unmaxed pet + ev_fruit simultaneous dual buttons
 *      * Home right-dock "性格" routes to NatureModal (not PartyModal)
 *      * Hidden home ghost portal p_home_to_manor cannot warp post-FTUE
 *      * All-0-HP Battle Center (brawl & illusion) blocks battle, opens heal_machine,
 *        and never deducts daily.illusionLeft
 *      * .sn-toast avoids SOAK_PILL, BagPickupToast, top map pill/quiz banner, & compass
 *  - Enables CDP Network.enable and enforces 0 console errors, 0 page errors,
 *    0 network failures, and 0 HTTP >= 400 responses.
 *
 * Usage:
 *   node scripts/verify-modals-l3.mjs              # Run full gate (saves key + failed PNGs)
 *   node scripts/verify-modals-l3.mjs --shots-all  # Also save PNG for every modal checked
 *
 * Zero external dependencies (Node 22 built-in WebSocket + createAppServer).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  buildHeadlessChromeArgs,
  isRelevantNetworkFailure,
  resolveChromeBinary,
} from './lib/cdp-chrome.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, '.shots', 'modals_l3');
const PORT = Number(process.env.L3_PORT || 4199);
const HOST = '127.0.0.1';
const SHOTS_ALL = process.argv.includes('--shots-all');

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let activeApp = null;
let activeDbDir = null;
let activeProc = null;
let activeWs = null;
let activeUserDir = null;
let cleanedUp = false;

async function cleanup() {
  if (cleanedUp) return;
  cleanedUp = true;
  try { activeWs?.close(); } catch {}
  activeWs = null;
  if (activeProc && !activeProc.killed) {
    try { activeProc.kill('SIGTERM'); } catch {}
    await sleep(400);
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
    if (!dir) continue;
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    } catch {}
  }
  activeDbDir = null;
  activeUserDir = null;
}

process.on('SIGINT', async () => { await cleanup(); process.exit(130); });
process.on('SIGTERM', async () => { await cleanup(); process.exit(143); });

async function startTempServer() {
  const appEntry = path.join(ROOT, 'dist-server', 'server', 'app.js');
  if (!fs.existsSync(appEntry) || !fs.existsSync(path.join(DIST, 'index.html'))) {
    throw new Error('Missing dist/ or dist-server/; run `npm run build` first.');
  }
  const mod = await import(pathToFileURL(appEntry).href);
  activeDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-l3-db-'));
  const dbPath = path.join(activeDbDir, 'l3.sqlite');
  const prevAdminToken = process.env.SNJLW_ADMIN_TOKEN;
  delete process.env.SNJLW_ADMIN_TOKEN;
  activeApp = mod.createAppServer({
    dbPath,
    distDir: DIST,
    port: PORT,
    host: HOST,
    rateLimitMax: 1000,
  });
  await activeApp.listen(PORT, HOST);
  if (prevAdminToken !== undefined) process.env.SNJLW_ADMIN_TOKEN = prevAdminToken;
  return { baseUrl: `http://${HOST}:${PORT}`, dbPath };
}

async function launchChrome(url) {
  const chromeBin = resolveChromeBinary();
  activeUserDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-l3-cdp-'));
  const proc = spawn(
    chromeBin,
    buildHeadlessChromeArgs({ userDir: activeUserDir, url, width: 1280, height: 720 }),
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  activeProc = proc;
  // Chrome helpers can inherit stderr and keep Node alive after Chrome exits.
  proc.once('exit', () => proc.stderr.destroy());

  let debugPort = null;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chrome debug port timeout')), 20000);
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
        reject(new Error(`Chrome exited early with code ${code}`));
      }
    });
  });

  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch {}
    await sleep(150);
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
  const rejectAllPending = (reason) => {
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      pending.delete(id);
    }
  };
  ws.addEventListener('close', (ev) => {
    rejectAllPending(`CDP WebSocket closed (code=${ev.code})`);
  });
  ws.addEventListener('error', () => {
    rejectAllPending('CDP WebSocket error');
  });
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data.toString());
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject, timer } = pending.get(msg.id);
      clearTimeout(timer);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      for (const fn of [...listeners.get(msg.method)]) fn(msg.params);
    }
  });

  const cdp = (method, params = {}, timeoutMs = 30000) =>
    new Promise((resolve, reject) => {
      if (ws.readyState !== WebSocket.OPEN) {
        reject(new Error(`CDP WebSocket not open for ${method}`));
        return;
      }
      const id = seq++;
      const timer = setTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        reject(new Error(`CDP timeout after ${timeoutMs}ms: ${method}`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(fn);
    return () => {
      const list = listeners.get(method);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    };
  };
  const waitForPageLoad = async (triggerFn, timeoutMs = 20000) => {
    let off = null;
    let timer = null;
    const loaded = new Promise((resolve, reject) => {
      off = on('Page.loadEventFired', () => {
        if (timer) clearTimeout(timer);
        if (off) off();
        resolve();
      });
      timer = setTimeout(() => {
        if (off) off();
        reject(new Error(`Page.loadEventFired timeout after ${timeoutMs}ms`));
      }, timeoutMs);
    });
    try {
      await triggerFn();
      await loaded;
    } catch (err) {
      if (timer) clearTimeout(timer);
      if (off) off();
      throw err;
    }
  };
  const evalJs = async (expression) => {
    const res = await cdp('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`JS error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
    }
    return res.result?.value;
  };
  const setViewport = async (width, height, deviceScaleFactor = 1) => {
    await cdp('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor,
      mobile: false,
    });
    await sleep(140);
  };
  const clickPt = async (x, y) => {
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  };
  const pressKey = async (key, code, windowsVirtualKeyCode) => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
  };
  const snapStage = async (filename) => {
    const rect = await evalJs(`(() => {
      const el = document.querySelector('.game-stage');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.max(0, r.left), y: Math.max(0, r.top), width: r.width, height: r.height };
    })()`);
    const shotParams = rect && rect.width > 100
      ? { format: 'png', clip: { ...rect, scale: 1 } }
      : { format: 'png' };
    const { data } = await cdp('Page.captureScreenshot', shotParams);
    const outPath = path.join(OUT, filename);
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
    return outPath;
  };

  on('Page.javascriptDialogOpening', (p) => {
    if (p?.type === 'beforeunload') {
      console.log('[verify-modals-l3] auto-accepting beforeunload dialog during navigation/reload');
      void cdp('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
    }
  });

  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Log.enable');
  await cdp('Network.enable');
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  await setViewport(1280, 720, 1);
  return { cdp, on, waitForPageLoad, evalJs, setViewport, clickPt, pressKey, snapStage, chromeBin };
}

async function waitFor(evalJs, expr, timeoutMs = 12000, intervalMs = 120) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await evalJs(`Boolean(${expr})`)) return true;
    await sleep(intervalMs);
  }
  return false;
}

/**
 * In-page geometry helper measuring visibleAreaRatio against ALL clipping ancestors,
 * `.game-stage`, and the browser viewport, plus broken images, backdrop-filter,
 * close button hit-test, HUD click bleed-through, CTA clipping, and subcard overflow.
 */
const MEASURE_MODAL_EXPR = `((opts) => {
  const stage = document.querySelector('.game-stage');
  if (!stage) return { ok: false, reason: 'missing .game-stage' };
  const sr = stage.getBoundingClientRect();
  const stageScale = sr.width / 1280;
  const sStyle = getComputedStyle(stage);
  const bL = (parseFloat(sStyle.borderLeftWidth) || 0) * stageScale;
  const bR = (parseFloat(sStyle.borderRightWidth) || 0) * stageScale;
  const bT = (parseFloat(sStyle.borderTopWidth) || 0) * stageScale;
  const bB = (parseFloat(sStyle.borderBottomWidth) || 0) * stageScale;
  const inner = {
    left: sr.left + bL,
    top: sr.top + bT,
    right: sr.right - bR,
    bottom: sr.bottom - bB,
    width: sr.width - bL - bR,
    height: sr.height - bT - bB,
  };
  const toLogX = (px) => Math.round(((px - inner.left) / stageScale) * 10) / 10;
  const toLogY = (px) => Math.round(((px - inner.top) / stageScale) * 10) / 10;
  const toLogW = (px) => Math.round((px / stageScale) * 10) / 10;

  const isVisible = (el) => {
    if (!el) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) return false;
    const r = el.getBoundingClientRect();
    return r.width > 2 && r.height > 2;
  };

  const intersect = (a, b) => {
    const left = Math.max(a.left, b.left);
    const top = Math.max(a.top, b.top);
    const right = Math.min(a.right, b.right);
    const bottom = Math.min(a.bottom, b.bottom);
    return right > left && bottom > top ? { left, top, right, bottom } : null;
  };

  const visibleRatio = (el, includeStage = true) => {
    const r = el.getBoundingClientRect();
    const total = r.width * r.height;
    if (total <= 0) return { ratio: 0, clipTop: 0, clipRight: 0, clipBottom: 0, clipLeft: 0 };
    let vis = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    // Viewport clip
    vis = intersect(vis, { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight });
    if (vis && includeStage) vis = intersect(vis, sr);
    let cur = el.parentElement;
    while (vis && cur && cur !== document.documentElement) {
      const cs = getComputedStyle(cur);
      const ox = cs.overflowX;
      const oy = cs.overflowY;
      if (ox === 'hidden' || ox === 'clip' || ox === 'scroll' || ox === 'auto' ||
          oy === 'hidden' || oy === 'clip' || oy === 'scroll' || oy === 'auto') {
        const cr = cur.getBoundingClientRect();
        const box = {
          left: (ox === 'visible') ? -1e6 : cr.left,
          right: (ox === 'visible') ? 1e6 : cr.right,
          top: (oy === 'visible') ? -1e6 : cr.top,
          bottom: (oy === 'visible') ? 1e6 : cr.bottom,
        };
        vis = intersect(vis, box);
      }
      cur = cur.parentElement;
    }
    if (!vis) return { ratio: 0, clipTop: toLogW(r.height), clipRight: 0, clipBottom: 0, clipLeft: 0 };
    const area = (vis.right - vis.left) * (vis.bottom - vis.top);
    return {
      ratio: Math.round((area / total) * 1000) / 1000,
      clipTop: toLogW(Math.max(0, vis.top - r.top)),
      clipBottom: toLogW(Math.max(0, r.bottom - vis.bottom)),
      clipLeft: toLogW(Math.max(0, vis.left - r.left)),
      clipRight: toLogW(Math.max(0, r.right - vis.right)),
    };
  };

  const isInsideScrollable = (el, stopAt) => {
    let cur = el.parentElement;
    while (cur && cur !== stopAt && cur !== document.body) {
      const cs = getComputedStyle(cur);
      if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && cur.scrollHeight > cur.clientHeight + 2) {
        return true;
      }
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && cur.scrollWidth > cur.clientWidth + 2) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  };

  // Global media & blur checks
  const brokenImages = [...stage.querySelectorAll('img')]
    .filter((img) => isVisible(img) && img.complete && img.naturalWidth === 0)
    .map((img) => img.getAttribute('src') || img.alt || 'img');

  let blurHits = 0;
  for (const el of stage.querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    const bf = cs.backdropFilter || cs.webkitBackdropFilter || '';
    if (bf && bf !== 'none' && /blur/i.test(bf)) blurHits++;
  }

  if (opts.screenOnly) {
    const shell = stage.querySelector('.j92-shell');
    const shellFilter = shell ? getComputedStyle(shell).filter : null;
    return {
      ok: true,
      stageScale: Math.round(stageScale * 10000) / 10000,
      shellFilter,
      brokenImages,
      blurHits,
    };
  }

  // Locate topmost open modal box
  let modal = null;
  if (opts.selector) {
    const matches = [...stage.querySelectorAll(opts.selector)].filter(isVisible);
    modal = matches[matches.length - 1] || null;
  } else {
    const candidates = [
      ...stage.querySelectorAll(
        '.ghibli-modal-shell, .party-hd-shell, .j92bag-shell, .j92-win, .flash-modal-shell, ' +
        '.v2-pt-shell, .v2-dx-shell, .v2-wk-shell, .v2-sh-shell, .v2-mn-shell, .v2-bc-shell, ' +
        '.v2-pb-frame-wrap, .v2-wmap-root, .v2-sb-shell',
      ),
    ].filter(isVisible);
    modal = candidates[candidates.length - 1] || null;
  }
  if (!modal) return { ok: false, reason: 'modal not found', brokenImages, blurHits };

  const mr = modal.getBoundingClientRect();
  const mcs = getComputedStyle(modal);
  const dx = Math.round((((mr.left + mr.right) / 2 - (inner.left + inner.right) / 2) / stageScale) * 10) / 10;
  const topOffset = toLogY(mr.top);
  const modalBox = {
    x: toLogX(mr.left),
    y: topOffset,
    w: toLogW(mr.width),
    h: toLogW(mr.height),
    dx,
    position: mcs.position,
    overflow: mcs.overflow,
    borderTop: mcs.borderTopWidth + ' ' + mcs.borderTopColor,
    clipOutsideStage:
      mr.left < sr.left - 2 ||
      mr.top < sr.top - 2 ||
      mr.right > sr.right + 2 ||
      mr.bottom > sr.bottom + 2,
  };

  // Backdrop alpha & HUD bleed-through probe
  const backdrop = modal.closest(
    '.ghibli-backdrop, .party-hd-backdrop, .j92-backdrop, .j92-modal-backdrop, .flash-backdrop, ' +
    '.v2-pt-backdrop, .v2-dx-backdrop, .v2-wk-backdrop, .v2-sh-backdrop, .v2-mn-backdrop, ' +
    '.v2-bc-backdrop, .v2-pb-overlay, .v2-wmap-root, .v2-sb-backdrop',
  );
  const backdropBg = backdrop ? getComputedStyle(backdrop).backgroundColor : null;
  const hudBleed = [];
  if (backdrop) {
    const hudBtns = [...stage.querySelectorAll('button.hud-float-icon-btn, .hud-map-pill button, .h13-bottom-bar button')]
      .filter((b) => isVisible(b) && !backdrop.contains(b));
    for (const hb of hudBtns.slice(0, 6)) {
      const hr = hb.getBoundingClientRect();
      const cx = (hr.left + hr.right) / 2;
      const cy = (hr.top + hr.bottom) / 2;
      if (cx < 1 || cy < 1 || cx >= window.innerWidth - 1 || cy >= window.innerHeight - 1) continue;
      const hit = document.elementFromPoint(cx, cy);
      if (hit && (hit === hb || hb.contains(hit))) {
        hudBleed.push((hb.getAttribute('aria-label') || hb.innerText || '').trim().slice(0, 24));
      }
    }
  }

  // Close button check
  const closeBtn = modal.querySelector(
    '.ghibli-modal-close, .party-hd-close, .j92-close, .j92-win-close, .flash-close-btn, .flash-close-x, ' +
    '.v2-pt-close-btn, .v2-dx-close-btn, .v2-wk-close-btn, .v2-sh-close-btn, .v2-mn-close-btn, ' +
    '.v2-bc-close-btn, .v2-pb-close-x, .v2-wmap-close, .v2-sb-close, ' +
    'button[aria-label="关闭"], button[aria-label*="关闭"]',
  );
  let closeInfo = null;
  if (closeBtn && isVisible(closeBtn)) {
    const cr = closeBtn.getBoundingClientRect();
    const vr = visibleRatio(closeBtn, true);
    const cx = (cr.left + cr.right) / 2;
    const cy = (cr.top + cr.bottom) / 2;
    const hit = document.elementFromPoint(cx, cy);
    closeInfo = {
      ...vr,
      cx: Math.round(cx * 10) / 10,
      cy: Math.round(cy * 10) / 10,
      hitOk: Boolean(hit && (hit === closeBtn || closeBtn.contains(hit))),
    };
  }

  // Clipped non-scrolling primary CTA buttons inside modal
  const ctaSelector =
    '.ghibli-btn, .party-hd-btn, .flash-cta-btn, .flash-btn-primary, .flash-btn-blue, .flash-btn-green, .j92bag-btn, .j92-btn, ' +
    '.v2-pb-plate-btn, .v2-wk-pill, .v2-mn-pill, .v2-bc-pill, .v2-sh-pill, .v2-dx-pill';
  const clippedCtas = [];
  for (const btn of modal.querySelectorAll(ctaSelector)) {
    if (!isVisible(btn)) continue;
    const closedDetails = btn.closest('details:not([open])');
    if (closedDetails && !btn.closest('summary')) continue;
    if (isInsideScrollable(btn, modal)) continue;
    const vr = visibleRatio(btn, true);
    if (vr.ratio < 0.99) {
      clippedCtas.push({
        text: (btn.innerText || btn.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 32),
        ...vr,
      });
    } else if (btn.classList.contains('v2-pb-plate-btn')) {
      const content = btn.querySelector('.v2-pb-plate-btn-content');
      const br = btn.getBoundingClientRect();
      const cr = content ? content.getBoundingClientRect() : br;
      if (btn.scrollWidth > btn.clientWidth + 2 || cr.left < br.left - 1 || cr.right > br.right + 1) {
        clippedCtas.push({
          text: (btn.innerText || btn.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 32),
          plateOverflow: true,
          btnW: Math.round(br.width),
          contentW: Math.round(cr.width),
          scrollW: btn.scrollWidth,
        });
      }
    }
  }

  // Overflowing non-scrollable .flash-subcard, .j92-win-body & [data-modal-body] containers
  const overflowingCards = [];
  for (const card of modal.querySelectorAll('.flash-subcard, .j92-win-body, [data-modal-body]')) {
    if (!isVisible(card)) continue;
    const cs = getComputedStyle(card);
    if (cs.overflowY === 'hidden' || cs.overflowY === 'clip') {
      const diffY = card.scrollHeight - card.clientHeight;
      if (diffY > 3) {
        overflowingCards.push({
          cls: card.className,
          scrollH: card.scrollHeight,
          clientH: card.clientHeight,
          diffY,
          sample: (card.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 40),
        });
      }
    }
  }

  return {
    ok: true,
    stageScale: Math.round(stageScale * 10000) / 10000,
    modalBox,
    backdropBg,
    hudBleed,
    closeInfo,
    clippedCtas,
    overflowingCards,
    brokenImages,
    blurHits,
  };
})`;

async function main() {
  const report = {
    scope: 'maintenance-modal-fixtures',
    startedAt: new Date().toISOString(),
    assertions: {},
    consoleErrors: [],
    pageErrors: [],
    failedRequests: [],
    httpErrors: [],
    shots: [],
  };

  const assertCheck = (name, ok, detail = {}) => {
    report.assertions[name] = { ok: Boolean(ok), detail };
    const status = ok ? 'PASS' : 'FAIL';
    console.log(`${status}  ${name}${ok ? '' : ' :: ' + JSON.stringify(detail)}`);
    return Boolean(ok);
  };

  const { baseUrl } = await startTempServer();
  const { cdp, on, waitForPageLoad, evalJs, setViewport, clickPt, pressKey, snapStage, chromeBin } = await launchChrome(baseUrl);
  console.log(`L3 modal gate ready at ${baseUrl} (chrome: ${chromeBin})`);

  const reqUrlById = new Map();
  on('Runtime.exceptionThrown', (p) => {
    report.pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'exception');
  });
  on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') {
      const txt = (p.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      if (txt) report.consoleErrors.push(txt);
    }
  });
  on('Log.entryAdded', (p) => {
    if (p.entry?.level === 'error') {
      report.consoleErrors.push(`[Log] ${p.entry.text || 'error'}`);
    }
  });
  on('Network.requestWillBeSent', (p) => {
    if (p.requestId && p.request?.url) reqUrlById.set(p.requestId, p.request.url);
  });
  on('Network.loadingFailed', (p) => {
    const url = reqUrlById.get(p.requestId) || '';
    if (isRelevantNetworkFailure(url, p.errorText)) {
      report.failedRequests.push({ url, errorText: p.errorText || 'failed' });
    }
  });
  on('Network.responseReceived', (p) => {
    const status = p.response?.status || 0;
    const url = p.response?.url || '';
    if (status >= 400 && !url.endsWith('/favicon.ico')) {
      report.httpErrors.push({ url, status });
    }
  });

  const measure = async (opts = {}) => evalJs(`${MEASURE_MODAL_EXPR}(${JSON.stringify(opts)})`);
  const saveShot = async (name, force = false) => {
    if (!force && !SHOTS_ALL) return;
    const p = await snapStage(name);
    report.shots.push(path.relative(ROOT, p));
  };

  const waitSplash = await waitFor(evalJs, `document.querySelector('button[aria-label="开始游戏"]')`, 15000);
  assertCheck('entry_splash_ready', waitSplash);
  await sleep(300);

  // Suite A: Entry screens & J92StageShell regression (zero leaked drop-shadow)
  const splashM = await measure({ screenOnly: true });
  assertCheck('entry_splash_clean', splashM.ok && splashM.brokenImages.length === 0 && splashM.blurHits === 0, splashM);

  await evalJs(`window.__SNJLW__.goScreen('login')`);
  await waitFor(evalJs, `document.querySelector('.j92-shell, .f13w-auth-input, input[type="password"]')`, 6000);
  await sleep(200);
  const loginM = await measure({ screenOnly: true });
  const loginOk = loginM.ok && (loginM.shellFilter === 'none' || loginM.shellFilter === null) && loginM.brokenImages.length === 0 && loginM.blurHits === 0;
  assertCheck('entry_login_j92_shell_clean', loginOk, loginM);
  await saveShot('entry_login_960.png', !loginOk);

  // Register a clean test user so PUT /api/saves works for seeded edge cases
  const reg = await evalJs(`(async () => {
    const u = 'l3gate_' + Math.random().toString(36).slice(2, 8);
    const r = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: u, password: 'L3GatePass123!' }),
    });
    return { ok: r.ok, status: r.status, body: await r.json() };
  })()`);
  assertCheck('auth_register_isolated', reg.ok, { status: reg.status });

  await evalJs(`window.__SNJLW__.goScreen('server')`);
  await waitFor(evalJs, `document.querySelector('.j92-srv-row')`, 6000);
  await sleep(180);
  const srvM = await measure({ screenOnly: true });
  assertCheck(
    'entry_server_j92_shell_clean',
    srvM.ok && srvM.shellFilter === 'none' && srvM.brokenImages.length === 0 && srvM.blurHits === 0,
    srvM,
  );

  // Enter demo rich save in home
  await evalJs(`window.__SNJLW__.loadDemoNow()`);
  await waitFor(evalJs, `document.querySelector('.hud-map-pill')`, 8000);
  await evalJs(`window.__SNJLW__.gotoMap('home')`);
  await sleep(450);

  // Grab demo save JSON once (and session token from /api/auth/register) so seeding
  // executes cleanly from Node while the page is unloaded (no SaveSyncManager 409 race).
  const authToken = reg.body?.token || '';
  const demoSnapshot = await evalJs(`(() => {
    const slot = window.__SNJLW__?.getSave?.() || null;
    return { slot };
  })()`);

  const seedSaveAndReload = async (mutatorFn) => {
    if (!demoSnapshot?.slot) throw new Error('Missing demoSnapshot slot for seeding');
    const copy = JSON.parse(JSON.stringify(demoSnapshot.slot));
    mutatorFn(copy);
    copy.updatedAt = Date.now();
    // Unload SPA briefly so SaveSyncManager cancels any debounced auto-save flush before bumping server version
    await waitForPageLoad(() => cdp('Page.navigate', { url: 'about:blank' }));
    await sleep(250);
    const headers = { 'content-type': 'application/json' };
    if (authToken) headers.authorization = `Bearer ${authToken}`;
    const listR = await fetch(`${baseUrl}/api/saves`, { headers });
    let version = 0;
    if (listR.ok) {
      const lj = await listR.json();
      const rec = (lj.slots || []).find((x) => x && x.slotIndex === 1);
      if (rec) version = Number(rec.version || 0);
    }
    const putR = await fetch(`${baseUrl}/api/save/1`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ save: copy, expectedVersion: version }),
    });
    const pj = await putR.json().catch(() => ({}));
    if (!putR.ok) throw new Error(`seedSaveAndReload PUT failed: status=${putR.status} ${JSON.stringify(pj)}`);

    await enterSeededWorld();
  };

  const enterSeededWorld = async (reload = false) => {
    if (reload) {
      // Page.reload acknowledges before replacing the old document; wait for Page.loadEventFired
      // before running Runtime.evaluate so CDP never races or stalls on the tearing-down frame.
      await waitForPageLoad(() => cdp('Page.reload', { ignoreCache: true }));
      const isReload = await waitFor(evalJs, "performance.getEntriesByType('navigation')[0]?.type === 'reload'", 8000);
      if (!isReload) throw new Error('Expected navigation type === reload after Page.reload');
    } else {
      await waitForPageLoad(() => cdp('Page.navigate', { url: baseUrl }));
    }
    await waitFor(evalJs, `document.querySelector('button[aria-label="开始游戏"], .j92-role-card.is-filled, .hud-map-pill')`, 12000);
    // Navigate smoothly into slot 1 world (server is the sole authoritative save source)
    for (let i = 0; i < 6; i++) {
      const inWorld = await evalJs(`Boolean(document.querySelector('.hud-map-pill'))`);
      if (inWorld) break;
      const acted = await evalJs(`(() => {
        const start = document.querySelector('button[aria-label="开始游戏"]');
        if (start) { start.click(); return 'start'; }
        const enter = [...document.querySelectorAll('button')].find((b) => /进入冒险/.test(b.innerText || ''));
        if (enter) { enter.click(); return 'enter'; }
        const quick = [...document.querySelectorAll('button')].find((b) => /快速进入/.test(b.innerText || ''));
        if (quick) { quick.click(); return 'quick'; }
        return null;
      })()`);
      if (!acted) await sleep(200);
      else await sleep(420);
    }
    const okWorld = await waitFor(evalJs, `Boolean(document.querySelector('.hud-map-pill'))`, 10000);
    if (!okWorld) throw new Error('Failed to re-enter world after seed reload');
    await sleep(350);
  };

  // Suite B: PartyModal suite across 1280x720@1x, 1440x900@2x, and 2000x1161@1x
  const checkPartySuiteAt = async (vpLabel, w, h, dpr) => {
    await setViewport(w, h, dpr);
    await evalJs(`window.__SNJLW__.openModal('party')`);
    await waitFor(evalJs, `document.querySelector('[data-modal="party"]')`, 6000);
    await sleep(220);

    const pm = await measure({ selector: '[data-modal="party"]' });
    const pmCenterY = pm.ok ? pm.modalBox.y + pm.modalBox.h / 2 : 0;
    const pmOk =
      pm.ok &&
      Math.abs(pm.modalBox.dx) <= 3 &&
      pm.modalBox.y >= 16 &&
      Math.abs(pmCenterY - 360) <= 18 &&
      pm.modalBox.position === 'relative' &&
      pm.modalBox.overflow === 'visible' &&
      !pm.modalBox.borderTop.includes('212, 132, 46') &&
      !pm.modalBox.clipOutsideStage &&
      pm.closeInfo?.ratio >= 0.99 &&
      pm.closeInfo?.hitOk &&
      pm.hudBleed.length === 0 &&
      pm.clippedCtas.length === 0 &&
      pm.brokenImages.length === 0 &&
      pm.blurHits === 0;
    assertCheck(`party_modal_${vpLabel}`, pmOk, pm);
    await saveShot(`party_${vpLabel}.png`, !pmOk || vpLabel === '1280x720');

    // Open all 4 tabs on 1280x720
    if (vpLabel === '1280x720') {
      for (const tabName of ['精灵能力', '精灵技能', '精灵道具', '精灵资料']) {
        await evalJs(`(() => {
          const btn = [...document.querySelectorAll('[data-modal="party"] button')].find((b) => (b.innerText || '').trim() === ${JSON.stringify(tabName)});
          if (btn) btn.click();
        })()`);
        await sleep(140);
        const tm = await measure({ selector: '[data-modal="party"]' });
        const tmOk = tm.ok && Math.abs(tm.modalBox.dx) <= 3 && tm.closeInfo?.ratio >= 0.99 && tm.clippedCtas.length === 0 && tm.brokenImages.length === 0;
        assertCheck(`party_tab_${tabName}`, tmOk, tm);
        if (!tmOk) await saveShot(`fail_party_tab_${tabName}.png`, true);
      }
      // Skill awaken sub-modal from 精灵技能 tab
      await evalJs(`(() => {
        const tab = [...document.querySelectorAll('[data-modal="party"] button')].find((b) => (b.innerText || '').trim() === '精灵技能');
        tab?.click();
      })()`);
      await sleep(140);
      const openedAwaken = await evalJs(`(() => {
        const btn = [...document.querySelectorAll('[data-modal="party"] button')].find((b) => /替换|配招|技能/.test(b.innerText || '') && !/精灵技能/.test(b.innerText || ''));
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      if (openedAwaken && await waitFor(evalJs, `document.querySelector('[data-modal="skill-awaken"]')`, 3000)) {
        await sleep(180);
        const sm = await measure({ selector: '[data-modal="skill-awaken"]' });
        const smOk = sm.ok && Math.abs(sm.modalBox.dx) <= 3 && Math.abs(sm.modalBox.y - 102) <= 6 && !sm.modalBox.clipOutsideStage && sm.closeInfo?.ratio >= 0.99 && sm.closeInfo?.hitOk && sm.clippedCtas.length === 0;
        assertCheck('party_skill_awaken_1280x720', smOk, sm);
        await saveShot('party_skill_awaken_1280x720.png', !smOk);
        if (sm.closeInfo?.cx) {
          await clickPt(sm.closeInfo.cx, sm.closeInfo.cy);
          await sleep(180);
        }
      }
    }

    // Storage sub-modal
    await evalJs(`(() => {
      const btn = [...document.querySelectorAll('[data-modal="party"] button')].find((b) => /仓库/.test(b.innerText || b.getAttribute('aria-label') || ''));
      btn?.click();
    })()`);
    const storageVis = await waitFor(evalJs, `document.querySelector('[data-modal="storage"], .v2-pt-shell--storage')`, 4000);
    await sleep(180);
    const stM = storageVis ? await measure({ selector: '[data-modal="storage"], .v2-pt-shell--storage' }) : { ok: false, reason: 'storage did not open' };
    const stCenterY = stM.ok ? stM.modalBox.y + stM.modalBox.h / 2 : 0;
    const stOk =
      stM.ok &&
      Math.abs(stM.modalBox.dx) <= 3 &&
      stM.modalBox.y >= 16 &&
      Math.abs(stCenterY - 360) <= 18 &&
      !stM.modalBox.clipOutsideStage &&
      stM.closeInfo?.ratio >= 0.99 &&
      stM.closeInfo?.hitOk &&
      stM.clippedCtas.length === 0 &&
      stM.brokenImages.length === 0;
    assertCheck(`party_storage_${vpLabel}`, stOk, stM);
    await saveShot(`storage_${vpLabel}.png`, !stOk);

    // Close storage via Esc (should leave Party open), then close Party via real [X] click
    await pressKey('Escape', 'Escape', 27);
    await sleep(180);
    if (pm.closeInfo?.cx) {
      await clickPt(pm.closeInfo.cx, pm.closeInfo.cy);
      await sleep(180);
    }
    const partyClosed = await evalJs(`!document.querySelector('[data-modal="party"]')`);
    assertCheck(`party_close_click_${vpLabel}`, partyClosed);
  };

  await checkPartySuiteAt('1280x720', 1280, 720, 1);
  await checkPartySuiteAt('1440x900_2x', 1440, 900, 2);
  await checkPartySuiteAt('2000x1161', 2000, 1161, 1);

  // Suite C: Full core modal matrix at 1280x720@1x
  await setViewport(1280, 720, 1);
  const MODAL_SPECS = [
    ['world_map'],
    ['shop', 'bag'],
    ['shop', 'costume'],
    ['shop', 'shop'],
    ['shop', 'stamp'],
    ['home', 'wheel'],
    ['home', 'iv'],
    ['home', 'nature'],
    ['home', 'charm'],
    ['home', 'breed'],
    ['home', 'daily'],
    ['home', 'badges'],
    ['ev_allocator'],
    ['hunt_3tier', 'feast'],
    ['manor_game'],
    ['manor_farm_cook', 'farm'],
    ['goals'],
    ['pokedex', 'wiki'],
    ['constellation'],
    ['mailbox'],
    ['settings'],
    ['updates'],
    ['feedback'],
    ['quiz'],
    ['heal_machine'],
    ['guide'],
    ['summon_circle'],
    ['hotspring_sign'],
    ['quwan_times'],
    ['activities_hub', 'meicaolu'],
    ['daily_activity', 'activity'],
    ['egg_hatchery'],
    ['battle_center', 'tianji'],
    ['battle_center', 'brawl'],
    ['battle_center', 'illusion'],
    ['battle_center', 'tower'],
    ['battle_center', 'king'],
  ];

  const ANY_MODAL_SHELL =
    '.ghibli-modal-shell, .party-hd-shell, .j92bag-shell, .j92-win, .flash-modal-shell, ' +
    '.v2-pt-shell, .v2-dx-shell, .v2-wk-shell, .v2-sh-shell, .v2-mn-shell, .v2-bc-shell, ' +
    '.v2-pb-frame-wrap, .v2-wmap-root, .v2-sb-shell';

  for (const [kind, sub] of MODAL_SPECS) {
    const label = sub ? `${kind}_${sub}` : kind;
    await evalJs(`window.__SNJLW__.openModal(${JSON.stringify(kind)}, ${JSON.stringify(sub)})`);
    await waitFor(evalJs, `document.querySelector(${JSON.stringify(ANY_MODAL_SHELL)})`, 6000);
    await sleep(160);
    const m = await measure({});
    const ok =
      m.ok &&
      Math.abs(m.modalBox.dx) <= 5 &&
      !m.modalBox.clipOutsideStage &&
      (m.closeInfo ? m.closeInfo.ratio >= 0.99 && m.closeInfo.hitOk : true) &&
      m.hudBleed.length === 0 &&
      m.clippedCtas.length === 0 &&
      m.overflowingCards.length === 0 &&
      m.brokenImages.length === 0 &&
      m.blurHits === 0;
    assertCheck(`modal_${label}`, ok, ok ? { dx: m.modalBox.dx, closeVis: m.closeInfo?.ratio ?? null } : m);
    await saveShot(`modal_${label}.png`, !ok);

    // Extra single-line check on IvUpgradeModal / HomeWorkshopV2 IV stat rows
    if (kind === 'home' && sub === 'iv') {
      const ivLines = await evalJs(`(() => {
        const rows = [...document.querySelectorAll('.sn-gold-stat-row, .v2-wk-stat-top')];
        return rows.map((r) => ({ text: r.innerText.replace(/\\s+/g, ' ').trim(), h: Math.round(r.getBoundingClientRect().height) }));
      })()`);
      assertCheck('modal_home_iv_stat_rows_single_line', ivLines.length >= 2 && ivLines.every((r) => r.h <= 34), { ivLines });
    }

    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(90);
  }

  // Spot-check critical historically clipped modals at 1440x900@2x
  await setViewport(1440, 900, 2);
  for (const [kind, sub] of [['home', 'wheel'], ['home', 'iv'], ['battle_center', 'brawl'], ['battle_center', 'illusion'], ['settings']]) {
    const label = sub ? `${kind}_${sub}` : kind;
    await evalJs(`window.__SNJLW__.openModal(${JSON.stringify(kind)}, ${JSON.stringify(sub)})`);
    await waitFor(evalJs, `document.querySelector(${JSON.stringify(ANY_MODAL_SHELL)})`, 6000);
    await sleep(160);
    const m = await measure({});
    const ok =
      m.ok &&
      Math.abs(m.modalBox.dx) <= 5 &&
      !m.modalBox.clipOutsideStage &&
      (m.closeInfo ? m.closeInfo.ratio >= 0.99 && m.closeInfo.hitOk : true) &&
      m.clippedCtas.length === 0 &&
      m.overflowingCards.length === 0 &&
      m.brokenImages.length === 0;
    assertCheck(`modal_2x_${label}`, ok, ok ? { dx: m.modalBox.dx } : m);
    if (!ok) await saveShot(`fail_2x_${label}.png`, true);
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(90);
  }

  // Suite D: High-risk interactive regression guards (1280x720@1x)
  await setViewport(1280, 720, 1);

  // D1: Home consolidated "小屋百宝箱" -> "性格培育" real click -> opens NatureModal, not PartyModal
  await evalJs(`window.__SNJLW__.gotoMap('home')`);
  await sleep(300);
  const toolboxPt = await evalJs(`(() => {
    const btn = document.querySelector('.game-stage button[aria-label="小屋百宝箱"]');
    if (!btn) return null;
    const r = btn.getBoundingClientRect();
    return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
  })()`);
  if (toolboxPt) {
    await clickPt(toolboxPt.x, toolboxPt.y);
    await sleep(180);
  }
  const naturePt = await evalJs(`(() => {
    const btn =
      document.querySelector('.game-stage [data-home-shortcut="nature"]') ||
      [...document.querySelectorAll('.game-stage button.hud-float-icon-btn, .game-stage button')].find((b) =>
        /性格/.test(b.innerText || b.getAttribute('aria-label') || '')
      );
    if (!btn) return null;
    const r = btn.getBoundingClientRect();
    return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
  })()`);
  if (naturePt) await clickPt(naturePt.x, naturePt.y);
  await sleep(260);
  const natureState = await evalJs(`(() => {
    const st = window.__SNJLW__.stats();
    const title = document.querySelector('.ghibli-modal-shell, .flash-modal-shell, .v2-wk-shell')?.innerText?.slice(0, 40) || '';
    return { activeModal: st.activeModal, hasParty: Boolean(document.querySelector('[data-modal="party"]')), title };
  })()`);
  assertCheck(
    'guard_home_nature_dock_routes_to_nature_modal',
    natureState.activeModal?.kind === 'home' && natureState.activeModal?.tab === 'nature' && !natureState.hasParty,
    natureState,
  );
  await evalJs(`window.__SNJLW__.closeModal()`);
  await sleep(150);

  // D2: Ghost portal p_home_to_manor post-FTUE cannot warp on click or interactNearest
  await evalJs(`window.__SNJLW__.moveTo(116, 428)`);
  await sleep(150);
  const ghostPt = await evalJs(`(() => {
    const c = document.querySelector('.game-stage canvas');
    const r = c.getBoundingClientRect();
    return { x: r.left + (84 / 960) * r.width, y: r.top + (438 / 560) * r.height };
  })()`);
  await clickPt(ghostPt.x, ghostPt.y);
  await sleep(900);
  const mapAfterGhostClick = await evalJs(`window.__SNJLW__.stats().mapId`);
  // Stand directly on old p_home_to_manor (0px away vs p_home_to_bc 148px away): if alive it would warp to 'manor'.
  await evalJs(`window.__SNJLW__.moveTo(84, 438)`);
  await sleep(100);
  await evalJs(`window.__SNJLW__.interactNearest()`);
  await sleep(700);
  const mapAfterGhostInteract = await evalJs(`window.__SNJLW__.stats().mapId`);
  assertCheck(
    'guard_ghost_portal_disabled_post_ftue',
    mapAfterGhostClick === 'home' && mapAfterGhostInteract !== 'manor',
    { mapAfterGhostClick, mapAfterGhostInteract },
  );
  // Wait briefly for any in-flight walk / shutter-wipe toward p_home_to_bc ('battle_center') to land before returning home
  await waitFor(evalJs, `window.__SNJLW__.stats().mapId === 'battle_center'`, 1800).catch(() => {});
  await sleep(350);
  await evalJs(`window.__SNJLW__.gotoMap('home')`);
  await waitFor(evalJs, `window.__SNJLW__.stats().mapId === 'home' && document.querySelector('button[aria-label*="精灵庄园"]')`, 5000);
  await sleep(300);
  const mapSettledHome = await evalJs(`window.__SNJLW__.stats().mapId`);
  if (mapSettledHome !== 'home') {
    await evalJs(`window.__SNJLW__.gotoMap('home')`);
    await waitFor(evalJs, `window.__SNJLW__.stats().mapId === 'home' && document.querySelector('button[aria-label*="精灵庄园"]')`, 5000);
    await sleep(300);
  }

  // Campfire "庄园" icon still warps to manor
  await sleep(500);
  const manorPt = await evalJs(`(() => {
    const b = document.querySelector('button[aria-label*="精灵庄园"], button[aria-label*="庄园"]');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2, label: b.getAttribute('aria-label') || b.innerText };
  })()`);
  if (manorPt) await clickPt(manorPt.x, manorPt.y);
  await waitFor(evalJs, `window.__SNJLW__.stats().mapId === 'manor'`, 4000);
  const mapAfterManor = await evalJs(`window.__SNJLW__.stats().mapId`);
  assertCheck('guard_campfire_manor_button_warps', mapAfterManor === 'manor', { mapAfterManor, manorPt });

  // D3: .sn-toast clearance on route15 soak + simultaneous BagPickupToast + outdoor cancel toast
  await evalJs(`window.__SNJLW__.gotoMap('route15')`);
  await sleep(450);
  await evalJs(`window.__SNJLW__.startHotSpringSoak('fast30s')`);
  await sleep(220);
  await evalJs(`window.__SNJLW__.triggerPickupToast('hotspring_egg_red', '红心温泉蛋')`);
  await sleep(220);
  const toastSoak = await evalJs(`(() => {
    const stage = document.querySelector('.game-stage');
    const toast = document.querySelector('.sn-toast');
    if (!stage || !toast) return { ok: false, reason: 'missing toast' };
    const tr = toast.getBoundingClientRect();
    const pad = 2; // 2px dark outer border shadow
    const tv = { left: tr.left - pad, top: tr.top - pad, right: tr.right + pad, bottom: tr.bottom + pad };
    const hitBox = (name, el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return null;
      const iw = Math.min(tv.right, r.right) - Math.max(tv.left, r.left);
      const ih = Math.min(tv.bottom, r.bottom) - Math.max(tv.top, r.top);
      return iw > 0.5 && ih > 0.5 ? { name, iw: Math.round(iw * 10) / 10, ih: Math.round(ih * 10) / 10 } : null;
    };
    const soakPill = [...stage.querySelectorAll('div, section')].find((e) => !e.closest('.sn-toast') && /泡汤中/.test(e.innerText || '') && e.getBoundingClientRect().height < 90);
    const pickup = stage.querySelector('.sn-pickup-toast');
    const mapPill = stage.querySelector('.hud-map-pill');
    const ticker = stage.querySelector('.hud-event-ticker');
    const compass = [...stage.querySelectorAll('button')].find((b) => /世界地图/.test(b.getAttribute('aria-label') || b.innerText || ''));
    const hits = [
      hitBox('soak_pill', soakPill),
      hitBox('pickup_toast', pickup),
      hitBox('map_pill', mapPill),
      hitBox('ticker', ticker),
      hitBox('compass', compass),
    ].filter(Boolean);
    return { ok: true, hasPickup: Boolean(pickup), top: Math.round(tr.top), bottom: Math.round(tr.bottom), hits };
  })()`);
  const toastSoakOk = toastSoak.ok && toastSoak.hasPickup && toastSoak.hits.length === 0;
  assertCheck('guard_toast_route15_soak_and_pickup_zero_overlap', toastSoakOk, toastSoak);
  await saveShot('toast_route15_soak_both.png', !toastSoakOk);

  await evalJs(`window.__SNJLW__.cancelHotSpringSoak()`);
  await sleep(220);

  // D4: Seeded EvWheelModal unmaxed + ev_fruit dual buttons
  await seedSaveAndReload((s) => {
    s.party[0].evs = { hp: 40, atk: 60, def: 20, spatk: 0, spdef: 10, spd: 20 };
    s.items.ev_fruit = 8;
    s.flags.tutorialStep = 6;
  });
  await evalJs(`window.__SNJLW__.openModal('home', 'wheel')`);
  await waitFor(evalJs, `document.querySelector('.flash-modal-shell, .v2-wk-shell')`, 6000);
  await sleep(200);
  const wheelDual = await measure({});
  const hasFruitBtn = await evalJs(`[...document.querySelectorAll('.flash-modal-shell button, .v2-wk-shell button')].some((b) => /努力值果实/.test(b.innerText || ''))`);
  const wheelDualOk = wheelDual.ok && hasFruitBtn && wheelDual.clippedCtas.length === 0 && wheelDual.overflowingCards.length === 0;
  assertCheck('guard_ev_wheel_unmaxed_dual_buttons_unclipped', wheelDualOk, { hasFruitBtn, clippedCtas: wheelDual.clippedCtas, overflowingCards: wheelDual.overflowingCards });
  await saveShot('ev_wheel_dual_960.png', !wheelDualOk);
  await evalJs(`window.__SNJLW__.closeModal()`);

  // D5: All-0-HP Battle Center guard (brawl & illusion) + illusionLeft preserved
  await seedSaveAndReload((s) => {
    for (const p of s.party) p.hp = 0;
    s.daily.illusionLeft = 3;
    s.flags.tutorialStep = 6;
  });
  await evalJs(`window.__SNJLW__.openModal('battle_center', 'brawl')`);
  await waitFor(evalJs, `document.querySelector('.flash-modal-shell, .v2-bc-shell')`, 6000);
  await sleep(160);
  await evalJs(`[...document.querySelectorAll('.flash-modal-shell button, .v2-bc-shell button')].find((b) => /开始大乱斗/.test(b.innerText || ''))?.click()`);
  await sleep(250);
  const brawl0 = await evalJs(`(() => { const st = window.__SNJLW__.stats(); return { inBattle: st.inBattle, modal: st.activeModal?.kind }; })()`);
  assertCheck('guard_battle_center_brawl_all_0hp_opens_heal', !brawl0.inBattle && brawl0.modal === 'heal_machine', brawl0);

  // Re-seed all-0-HP (heal_machine auto-healed!) and verify illusion does NOT deduct illusionLeft
  await seedSaveAndReload((s) => {
    for (const p of s.party) p.hp = 0;
    s.daily.illusionLeft = 3;
    s.flags.tutorialStep = 6;
  });
  await evalJs(`window.__SNJLW__.openModal('battle_center', 'illusion')`);
  await waitFor(evalJs, `document.querySelector('.flash-modal-shell, .v2-bc-shell')`, 6000);
  await sleep(160);
  await evalJs(`[...document.querySelectorAll('.flash-modal-shell button, .v2-bc-shell button')].find((b) => /挑战.*幻象/.test(b.innerText || ''))?.click()`);
  await sleep(260);
  const ill0 = await evalJs(`(() => {
    const st = window.__SNJLW__.stats();
    const slot = window.__SNJLW__?.getSave?.() || null;
    return { inBattle: st.inBattle, modal: st.activeModal?.kind, illusionLeft: slot?.daily?.illusionLeft };
  })()`);
  assertCheck(
    'guard_battle_center_illusion_all_0hp_opens_heal_keeps_quota',
    !ill0.inBattle && ill0.modal === 'heal_machine' && ill0.illusionLeft === 3,
    ill0,
  );

  // D6: Charging the last 100 stamps belongs to successful battle entry.
  const pressLegend = async (selector) => {
    await waitFor(evalJs, selector, 4000);
    await sleep(230);
    const point = await evalJs(`(() => {
      const button = ${selector};
      if (!button || button.disabled) return null;
      const r = button.getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      return button.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
    })()`);
    if (!point) throw new Error('Missing or covered legend control ' + selector);
    await clickPt(point.x, point.y);
  };
  for (const canFight of [false, true]) {
    await seedSaveAndReload((s) => {
      for (const p of s.party) p.hp = 0;
      if (canFight) s.party[0].hp = 1;
      s.flags.tutorialStep = 6;
      s.stamps = 100;
      s.v3.legendPity.meicaolu = { attempts: 0, clearedS: false, claimed: false };
    });
    const before = await evalJs('window.__SNJLW__.getSave().stamps');
    const alive = await evalJs('window.__SNJLW__.getSave().party.filter(p => p.hp > 0).length');
    console.log('Legend entry', { alive, before });
    await evalJs("window.__SNJLW__.openModal('activities_hub', 'meicaolu')");
    await pressLegend(`[...document.querySelectorAll('button')].find(b => b.innerText === '邮票削弱')`);
    await pressLegend(`[...document.querySelectorAll('button')].find(b => b.innerText === '花 100 邮票挑战')`);
    await waitFor(evalJs, "window.__SNJLW__.stats().inBattle || window.__SNJLW__.stats().activeModal?.kind === 'heal_machine'");
    const result = await evalJs(`(() => {
      const { inBattle, activeModal } = window.__SNJLW__.stats();
      return { inBattle, modal: activeModal?.kind, after: window.__SNJLW__.getSave().stamps };
    })()`);
    console.log('Legend destination', result);
    await sleep(1500);
    await enterSeededWorld(true);
    const reloaded = await evalJs('window.__SNJLW__.getSave().stamps');
    const expected = canFight ? 0 : 100;
    assertCheck('guard_legend_stamps_' + (canFight ? 'battle' : 'heal'),
      alive === Number(canFight) && before === 100 && result.after === expected && reloaded === expected &&
      (canFight ? result.inBattle : !result.inBattle && result.modal === 'heal_machine'),
      { before, ...result, reloaded });
    console.log('Legend stamps', { before, ...result, reloaded });
  }

  // Suite E: Global runtime & network invariants
  assertCheck('zero_console_errors', report.consoleErrors.length === 0, { errors: report.consoleErrors });
  assertCheck('zero_page_errors', report.pageErrors.length === 0, { errors: report.pageErrors });
  assertCheck('zero_failed_requests', report.failedRequests.length === 0, { failed: report.failedRequests });
  assertCheck('zero_http_errors', report.httpErrors.length === 0, { httpErrors: report.httpErrors });

  const total = Object.keys(report.assertions).length;
  const passed = Object.values(report.assertions).filter((a) => a.ok).length;
  report.summary = { total, passed, failed: total - passed };
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`\nMODAL FIXTURE CHECKS: ${passed}/${total} PASSED (${OUT})`);
  if (passed !== total) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error('FATAL:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup();
  });
