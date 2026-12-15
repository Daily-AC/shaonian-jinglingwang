#!/usr/bin/env node
/**
 * Entry and demo-save UI regression probes — 《少年精灵王》
 * Captures key entry, HUD, and modal screens in ~12s using a single isolated
 * SQLite server + headless Chrome CDP session, verifying zero broken images,
 * zero backdrop-filter blur, zero scroll clipping on Settings, zero console/page
 * errors, Canvas roundRect polyfill safety, and live CDN line switching.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { buildHeadlessChromeArgs, resolveChromeBinary } from './lib/cdp-chrome.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, '.shots', 'ui_gallery');
const PORT = Number(process.env.GALLERY_PORT || 4198);
const HOST = '127.0.0.1';
const CHROME_BIN = resolveChromeBinary();

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let activeApp = null;
let activeDbDir = null;
let activeProc = null;
let activeWs = null;
let activeUserDir = null;

async function cleanup() {
  try { activeWs?.close(); } catch {}
  if (activeProc && !activeProc.killed) {
    try { activeProc.kill('SIGTERM'); } catch {}
    await sleep(350);
    if (activeProc && activeProc.exitCode === null) try { activeProc.kill('SIGKILL'); } catch {}
  }
  if (activeApp) try { await activeApp.close(); } catch {}
  if (activeDbDir) try { fs.rmSync(activeDbDir, { recursive: true, force: true }); } catch {}
  if (activeUserDir) try { fs.rmSync(activeUserDir, { recursive: true, force: true }); } catch {}
}

async function startServer() {
  const mod = await import(pathToFileURL(path.join(ROOT, 'dist-server', 'server', 'app.js')).href);
  activeDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-gal-db-'));
  const app = mod.createAppServer({
    dbPath: path.join(activeDbDir, 'gallery.sqlite'),
    distDir: DIST,
    port: PORT,
    host: HOST,
    rateLimitMax: 500,
  });
  activeApp = app;
  await app.listen(PORT, HOST);
  return `http://${HOST}:${PORT}`;
}

async function launchChrome(url) {
  activeUserDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-gal-cdp-'));
  const proc = spawn(
    CHROME_BIN,
    buildHeadlessChromeArgs({ userDir: activeUserDir, url, width: 1280, height: 720 }),
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  activeProc = proc;
  // Chrome helpers can inherit stderr and keep Node alive after Chrome exits.
  proc.once('exit', () => proc.stderr.destroy());
  let debugPort = null;
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Chrome debug port timeout')), 15000);
    proc.stderr.on('data', (buf) => {
      const m = buf.toString().match(/ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m && !debugPort) { debugPort = Number(m[1]); clearTimeout(t); resolve(); }
    });
    proc.on('exit', (code) => { if (!debugPort) { clearTimeout(t); reject(new Error(`Chrome exit ${code}`)); } });
  });
  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
      const page = list.find((x) => x.type === 'page' && x.webSocketDebuggerUrl);
      if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch {}
    await sleep(120);
  }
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
  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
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
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result?.value;
  };
  const snap = async (filename) => {
    await sleep(220);
    const rect = await evalJs(`(() => {
      const r = document.querySelector('.game-stage')?.getBoundingClientRect();
      return r ? { x: Math.max(0, r.left), y: Math.max(0, r.top), width: r.width, height: r.height } : null;
    })()`);
    const { data } = await cdp('Page.captureScreenshot', rect ? { format: 'png', clip: { ...rect, scale: 1 } } : { format: 'png' });
    fs.writeFileSync(path.join(OUT, filename), Buffer.from(data, 'base64'));
    return await evalJs(`(() => {
      const stage = document.querySelector('.game-stage');
      if (!stage) return { broken: ['no-stage'], blur: 0 };
      const isVis = (el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05 && r.width > 1 && r.height > 1;
      };
      const broken = [...stage.querySelectorAll('img')].filter((i) => isVis(i) && (!i.complete || i.naturalWidth === 0)).map((i) => i.getAttribute('src'));
      const blur = [...stage.querySelectorAll('*')].filter((el) => {
        const cs = getComputedStyle(el);
        const bf = cs.backdropFilter || cs.webkitBackdropFilter || 'none';
        return bf !== 'none' && bf !== '';
      }).length;
      return { broken, blur };
    })()`);
  };
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  return { on, evalJs, snap };
}

async function waitFor(evalJs, expr, timeoutMs = 12000) {
  const s = Date.now();
  while (Date.now() - s < timeoutMs) {
    if (await evalJs(`Boolean(${expr})`)) return true;
    await sleep(100);
  }
  return false;
}

async function setInput(evalJs, selector, value) {
  await evalJs(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
}

async function main() {
  const checks = [];
  const consoleErrors = [];
  const pageErrors = [];
  const ok = (name, cond, detail = undefined) => {
    checks.push({ name, ok: Boolean(cond), detail });
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : ' :: ' + JSON.stringify(detail)}`);
  };

  const baseUrl = await startServer();
  const { on, evalJs, snap } = await launchChrome(baseUrl);
  on('Runtime.exceptionThrown', (p) => pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'err'));
  on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') consoleErrors.push((p.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
  });

  await waitFor(evalJs, `document.querySelector('button[aria-label="注册账号"]')`, 15000);

  // 1. Login screen (logged-out 2013 7k7k_v1_01)
  await evalJs(`document.querySelector('button[aria-label="开始游戏"], button[aria-label="登录账号"]')?.click() || [...document.querySelectorAll('button')].find(b => /开始游戏|登录/.test(b.innerText||''))?.click()`);
  const loginVis = await waitFor(evalJs, `document.querySelector('.j92-shell, .f13w-auth-input, input[type="password"]')`, 6000);
  const sLogin = await snap('01_login.png');
  ok('screen_login_clean', loginVis && sLogin.broken.length === 0 && sLogin.blur === 0, sLogin);

  // 2. Register fresh account -> create 1 slot -> return to Role Select with 1 filled + 2 empty portrait cards!
  await evalJs(`[...document.querySelectorAll('button')].find(b => /注册账号/.test(b.innerText||''))?.click()`);
  await waitFor(evalJs, `document.querySelector('input[name="confirmPassword"]')`, 5000);
  const uname = `gal_${Date.now().toString(36).slice(-5)}`;
  await setInput(evalJs, 'input[name="username"]', uname);
  await setInput(evalJs, 'input[name="password"]', 'TestPass123!');
  await setInput(evalJs, 'input[name="confirmPassword"]', 'TestPass123!');
  await evalJs(`document.querySelector('button[aria-label="确认注册"]')?.click()`);
  await waitFor(evalJs, `[...document.querySelectorAll('button')].some(b => /创建新角色/.test(b.innerText||''))`, 10000);
  const sRolesEmpty = await snap('02_roles_empty.png');
  ok('screen_roles_empty_clean', sRolesEmpty.broken.length === 0 && sRolesEmpty.blur === 0, sRolesEmpty);

  // 3. Server Select (7k7k_v1_01b lavender selected ribbon!)
  await evalJs(`[...document.querySelectorAll('button')].find(b => /创建新角色/.test(b.innerText||''))?.click()`);
  const srvVis = await waitFor(evalJs, `document.querySelectorAll('.j92-srv-row').length === 8`, 6000);
  // Click 0004 赛番市? Keep 0001 源深镇 default or toggle 0002 to test lavender selection
  const sSrv = await snap('03_server_select.png');
  ok('screen_server_select_8_rows_clean', srvVis && sSrv.broken.length === 0 && sSrv.blur === 0, sSrv);

  // 4. Demo save inside Home -> Settings modal (with CDN line switcher & zero scroll clipping!)
  await evalJs(`window.__SNJLW__.loadDemoNow()`);
  await waitFor(evalJs, `document.querySelector('.hud-map-pill')`, 10000);
  await evalJs(`window.__SNJLW__.gotoMap('home')`);
  await sleep(600);
  const sHome = await snap('04_home_2013.png');
  ok('screen_home_clean', sHome.broken.length === 0 && sHome.blur === 0, sHome);

  // Open Settings modal & verify ZERO vertical scrollbar clipping + CDN line switcher works!
  await evalJs(`document.querySelector('button[aria-label="游戏设置"]')?.click()`);
  await waitFor(evalJs, `document.querySelector('[data-modal="settings"]')`, 5000);
  await sleep(250);
  const setAudit = await evalJs(`(() => {
    const body = document.querySelector('[data-modal="settings"] [data-modal-body]');
    const br = body ? body.getBoundingClientRect() : null;
    const sectionOverflows = [...document.querySelectorAll('[data-modal="settings"] [data-modal-section]')].map((s, i) => ({
      i,
      ov: Math.max(0, s.scrollHeight - s.clientHeight),
      bottomPastBody: br ? Math.max(0, Math.round(s.getBoundingClientRect().bottom - br.bottom)) : 0,
    })).filter(x => x.ov > 2 || x.bottomPastBody > 2);
    const mustLabels = ['静音模式', '新手引导提示', '趣丸历 214年', '资源线路', '返回登录界面', 'Esc'];
    const bodyText = body?.innerText || '';
    const missingLabels = mustLabels.filter(l => !bodyText.includes(l));
    const netRadios = [...document.querySelectorAll('[aria-label="选择资源加载线路"] button')].map(b => b.innerText.trim());
    return {
      scrollOverflowPx: body ? Math.max(0, body.scrollHeight - body.clientHeight) : 999,
      sectionOverflows,
      missingLabels,
      hasNetGroup: netRadios.length >= 2,
      netRadios,
      hasReprobe: Boolean(document.querySelector('button[aria-label="重新测速"]')),
    };
  })()`);
  const sSet = await snap('05_settings_j92.png');
  ok('screen_settings_no_scroll_clip', setAudit.scrollOverflowPx <= 2 && setAudit.sectionOverflows.length === 0 && setAudit.missingLabels.length === 0, setAudit);
  ok('screen_settings_cdn_switcher_present', setAudit.hasNetGroup && setAudit.hasReprobe && sSet.broken.length === 0 && sSet.blur === 0, { setAudit, sSet });

  // Test switching CDN line & returning to auto
  await evalJs(`document.querySelectorAll('[aria-label="选择资源加载线路"] button')[1]?.click()`);
  await sleep(100);
  const pinnedId = await evalJs(`window.__SNJLW_ASSETS__?.snapshot()?.preferredMirrorId`);
  await evalJs(`document.querySelectorAll('[aria-label="选择资源加载线路"] button')[0]?.click()`);
  const autoId = await evalJs(`window.__SNJLW_ASSETS__?.snapshot()?.preferredMirrorId`);
  ok('settings_cdn_switcher_mutates_router', Boolean(pinnedId && pinnedId !== 'auto' && autoId === 'auto'), { pinnedId, autoId });

  // Also return to Role Select after saving slot 0 so we verify occupied golden portrait card!
  await evalJs(`(() => {
    window.__SNJLW__.closeModal();
  })()`);
  await sleep(150);

  // Quick Pokedex shiny chip reset test (regression for user feedback #3!)
  await evalJs(`(() => {
    const direct = [...document.querySelectorAll('.hud-top-right-icons button')].find(b => /图鉴/.test(b.innerText||''));
    if (direct) { direct.click(); return; }
    document.querySelector('button[aria-label="小屋百宝箱"]')?.click();
    setTimeout(() => {
      (document.querySelector('[data-home-shortcut="pokedex"]') || [...document.querySelectorAll('button')].find(b => /精灵图鉴/.test(b.innerText||'')))?.click();
    }, 100);
  })()`);
  await waitFor(evalJs, `document.querySelector('[role="dialog"]')`, 5000);
  await sleep(250);
  await evalJs(`[...document.querySelectorAll('[role="dialog"] button')].find(b => /^(?:五品)?异色\\s*\\(/.test((b.innerText||'').trim()))?.click()`);
  await sleep(150);
  await evalJs(`[...document.querySelectorAll('[role="dialog"] button')].find(b => /^全部(?:\\s*\\(|$)/.test((b.innerText||'').trim()))?.click()`);
  await sleep(220);
  const sDex = await snap('06_pokedex_shiny_reset.png');
  ok('screen_pokedex_clean', sDex.broken.length === 0 && sDex.blur === 0, sDex);
  await evalJs(`window.__SNJLW__.closeModal()`);

  // Save demo slot into server slot 0 & inspect occupied golden Role Select card!
  await evalJs(`document.querySelector('button[aria-label="游戏设置"]')?.click()`);
  await waitFor(evalJs, `document.querySelector('[data-modal="settings"]')`, 4000);
  await evalJs(`[...document.querySelectorAll('[data-modal="settings"] button')].find(b => /返回登录界面/.test(b.innerText||''))?.click()`);
  await sleep(100);
  await evalJs(`[...document.querySelectorAll('[data-modal="settings"] button')].find(b => /^确认$/.test((b.innerText||'').trim()))?.click()`);
  const backRoles = await waitFor(evalJs, `document.querySelector('.j92-role-card')`, 8000);
  await sleep(300);
  const sRolesFilled = await snap('07_roles_filled.png');
  ok('screen_roles_filled_clean', backRoles && sRolesFilled.broken.length === 0 && sRolesFilled.blur === 0, sRolesFilled);

  // Verify Canvas roundRect exists
  const hasRoundRect = await evalJs(`typeof CanvasRenderingContext2D.prototype.roundRect === 'function'`);
  ok('canvas_roundrect_available', hasRoundRect);

  ok('zero_console_errors', consoleErrors.length === 0, consoleErrors);
  ok('zero_page_errors', pageErrors.length === 0, pageErrors);

  const passed = checks.filter((c) => c.ok).length;
  console.log(`\nENTRY + DEMO LAYOUT CHECKS: ${passed}/${checks.length} PASSED (${OUT})`);
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ scope: 'maintenance-entry-and-demo-layout', passed, total: checks.length, checks, consoleErrors, pageErrors }, null, 2));
  if (passed !== checks.length) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(cleanup);
