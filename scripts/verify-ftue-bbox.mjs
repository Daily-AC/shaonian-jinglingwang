#!/usr/bin/env node
/**
 * Maintenance client only. Scripted fresh account through the first catch,
 * server persistence and re-entry (progress 0–2). Separately sample unlocked
 * HUD geometry on a demo save (progress 6). No continuous playthrough of 3–6.
 * All feedback and telemetry are confined to a temporary local SQLite instance.
 */
import fs from 'node:fs';
import { calcBattleExpReward, calcPearlReward, expForLevel } from '../src/engine/core.ts';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import {
  buildHeadlessChromeArgs,
  isRelevantNetworkFailure,
  resolveChromeBinary,
} from './lib/cdp-chrome.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, '.shots', 'ftue_hotfix');
const PORT = Number(process.env.FTUE_PORT || 4182);
const HOST = '127.0.0.1';
const CHROME_BIN = resolveChromeBinary();

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const FORBIDDEN_HUD_COPY_RE =
  /已云端同步|同步中\.\.\.|离线缓存|新教学-|新功能-|新手指引\s*\d\/\d|单机速泡|原版挂机|单机日常刷新|零真实充值|零氪|当前步进|未挂载|本机浏览器|重逢版|回忆直通车|时光博物馆|开发档案室|关于\s*·\s*档案室|童年建议|童年玩法|🌅|滝下冥想|西莉亚|家族热度/;

let activeApp = null;
let activeDbDir = null;
let activeDbPath = null;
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
    await sleep(450);
    if (activeProc && activeProc.exitCode === null) {
      try { activeProc.kill('SIGKILL'); } catch {}
    }
  }
  activeProc = null;
  if (activeApp) {
    try { await activeApp.close(); } catch {}
  }
  activeApp = null;
  if (activeDbDir) {
    try {
      fs.rmSync(activeDbDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    } catch {}
  }
  activeDbDir = null;
  if (activeUserDir) {
    try {
      fs.rmSync(activeUserDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    } catch {}
  }
  activeUserDir = null;
}

process.on('SIGINT', async () => { await cleanup(); process.exit(130); });
process.on('SIGTERM', async () => { await cleanup(); process.exit(143); });

async function startTempServer() {
  const appEntry = path.join(ROOT, 'dist-server', 'server', 'app.js');
  if (!fs.existsSync(appEntry)) {
    throw new Error(`Missing ${appEntry}; run npm run build first.`);
  }
  const mod = await import(pathToFileURL(appEntry).href);
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-ftue-db-'));
  activeDbDir = dbDir;
  activeDbPath = path.join(dbDir, 'ftue.sqlite');
  const prevAdminToken = process.env.SNJLW_ADMIN_TOKEN;
  delete process.env.SNJLW_ADMIN_TOKEN;
  const app = mod.createAppServer({
    dbPath: activeDbPath,
    distDir: DIST,
    port: PORT,
    host: HOST,
    rateLimitMax: 500,
    telemetrySink: process.env.SNJLW_TELEMETRY_SINK === 'spool' ? 'spool' : 'sqlite',
  });
  activeApp = app;
  await app.listen(PORT, HOST);
  if (prevAdminToken !== undefined) process.env.SNJLW_ADMIN_TOKEN = prevAdminToken;
  return { baseUrl: `http://${HOST}:${PORT}`, dbPath: activeDbPath };
}

async function launchChrome(url) {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-ftue-cdp-'));
  activeUserDir = userDir;
  const proc = spawn(
    CHROME_BIN,
    buildHeadlessChromeArgs({ userDir, url, width: 1280, height: 720 }),
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  activeProc = proc;
  // Chrome helpers can inherit stderr and keep Node alive after Chrome exits.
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

  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Log.enable');
  await cdp('Network.enable');
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false,
  });

  return { cdp, on, evalJs, snapStage };
}

async function waitFor(evalJs, predicateExpr, timeoutMs = 15000, intervalMs = 150) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await evalJs(`Boolean(${predicateExpr})`);
    if (val) return true;
    await sleep(intervalMs);
  }
  return false;
}

async function clickByText(evalJs, regexSource, selector = 'button') {
  return await evalJs(`(() => {
    const re = new RegExp(${JSON.stringify(regexSource)});
    const els = [...document.querySelectorAll(${JSON.stringify(selector)})];
    const target = els.find((el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return false;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || cs.pointerEvents === 'none') return false;
      const txt = (el.innerText || el.getAttribute('aria-label') || '').trim();
      return re.test(txt);
    });
    if (!target) return null;
    target.click();
    return (target.innerText || target.getAttribute('aria-label') || '').trim();
  })()`);
}

async function setInputValue(evalJs, selector, value) {
  return await evalJs(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
}

async function dismissAllDialogues(evalJs, maxClicks = 18) {
  for (let i = 0; i < maxClicks; i++) {
    const clicked = await evalJs(`(() => {
      // Prefer non-battle stay choice when closing bedroom welcome dialogue
      const stayBtn = [...document.querySelectorAll('.game-stage button')].find((b) => {
        const r = b.getBoundingClientRect();
        if (r.width < 20 || r.height < 16) return false;
        return /先在小屋转转|先逛逛|稍后再说/.test(b.innerText || '');
      });
      if (stayBtn) { stayBtn.click(); return 'stay'; }
      // Skip cutscene/dialogue button or click overlay text box
      const skipBtn = [...document.querySelectorAll('button')].find((b) => {
        const r = b.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) return false;
        const t = (b.innerText || '').trim();
        return /跳过剧情|跳过开场|继续|确定/.test(t) && !/跳过指引/.test(t);
      });
      if (skipBtn) { skipBtn.click(); return 'btn:' + skipBtn.innerText.trim(); }
      const dlg = document.querySelector('[role="dialog"][aria-label*="对话"], .dialogue-box, .vn-dialogue-box');
      if (dlg) {
        const r = dlg.getBoundingClientRect();
        if (r.width > 40 && r.height > 20) { dlg.click(); return 'dlg'; }
      }
      // Generic bottom VN dialogue indicator ("点击继续" or triangle)
      const cont = [...document.querySelectorAll('.game-stage div, .game-stage button')].find((el) => {
        const r = el.getBoundingClientRect();
        if (r.width < 120 || r.height < 30) return false;
        const t = (el.innerText || '').trim();
        return t.includes('点击继续') || t.includes('按空格继续');
      });
      if (cont) { cont.click(); return 'cont'; }
      // Bottom VN dialogue box (.parchment-box situated in lower half of stage)
      const stage = document.querySelector('.game-stage');
      if (stage) {
        const sr = stage.getBoundingClientRect();
        const botDlg = [...stage.querySelectorAll('.parchment-box')].find((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 300 && (r.top - sr.top) > sr.height * 0.48;
        });
        if (botDlg) {
          const innerBtn = botDlg.querySelector('button');
          (innerBtn || botDlg).click();
          return 'botDlg';
        }
      }
      return null;
    })()`);
    if (!clicked) break;
    await sleep(220);
  }
}

async function auditHudBbox(evalJs, stepLabel, opts = {}) {
  const {
    expectFtue = false,
    expectHomeBluePortal = false,
    expectPostFtueManor = false,
    expectOutdoorStamina = false,
  } = opts;
  const data = await evalJs(`(() => {
    const stage = document.querySelector('.game-stage');
    if (!stage) return { error: 'no .game-stage' };
    const sr = stage.getBoundingClientRect();
    const rel = (r) => ({
      x1: Math.round((r.left - sr.left) * 10) / 10,
      y1: Math.round((r.top - sr.top) * 10) / 10,
      x2: Math.round((r.right - sr.left) * 10) / 10,
      y2: Math.round((r.bottom - sr.top) * 10) / 10,
      w: Math.round(r.width * 10) / 10,
      h: Math.round(r.height * 10) / 10,
    });
    const isVisible = (el) => {
      if (!el) return false;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) return false;
      const r = el.getBoundingClientRect();
      return r.width > 2 && r.height > 2;
    };

    const items = [];
    const itemEls = [];
    const addOne = (id, el, group = id) => {
      if (!isVisible(el)) return;
      const r = rel(el.getBoundingClientRect());
      itemEls.push(el);
      items.push({ id, group, ...r, text: (el.innerText || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 36) });
    };

    // 1. Top-left HUD (incl. 2013 dual-HUD .h13-* controls)
    addOne('top_left_avatar_block', document.querySelector('.hud-avatar-wrap'), 'top_left');
    addOne('top_left_cp_ribbon', document.querySelector('.h13-cp-ribbon'), 'top_left_cp');
    addOne('top_left_stamina_row', document.querySelector('.h13-stamina-row'), 'top_left_stamina');
    addOne('top_left_upcoming', document.querySelector('.hud-upcoming-box'), 'upcoming');
    addOne('top_left_daily_links', document.querySelector('.hud-daily-links'), 'daily_links');

    // 2. Top-center map pill + satellites + ticker
    addOne('top_center_map_pill', document.querySelector('.hud-map-pill'), 'map_pill');
    addOne('top_center_pill_sats', document.querySelector('.h13-pill-sats'), 'pill_sats');
    addOne('top_center_ticker', document.querySelector('.hud-event-ticker'), 'ticker');

    // 3. Top-right icons (each gets its own group so sibling overlaps are caught!)
    document.querySelectorAll('.hud-top-right-icons > button').forEach((b, i) => {
      addOne('top_right_icon_' + i, b, 'top_right_icon_' + i);
    });
    const skipGuideBtn = [...document.querySelectorAll('.game-stage button')].find((b) =>
      isVisible(b) && (b.innerText || '').trim() === '跳过指引'
    );
    addOne('skip_guide_btn', skipGuideBtn, 'skip_guide');

    // 4. All floating HUD icon buttons (each gets its own group — never swallow room dock collisions!)
    document.querySelectorAll('.game-stage button.hud-float-icon-btn').forEach((b, i) => {
      if (b.closest('.hud-top-right-icons')) return;
      const lbl = (b.getAttribute('aria-label') || b.innerText || '').replace(/\\s+/g, ' ').trim();
      if (lbl.includes('庄园')) {
        addOne('manor_campfire_btn', b, 'manor_exit');
      } else {
        addOne('float_hud_btn_' + i, b, 'float_hud_btn_' + i);
      }
    });

    // 5. Tutorial spotlight / Xiaowu hint banner
    document.querySelectorAll('.game-stage .parchment-box').forEach((el, i) => {
      addOne('spotlight_banner_' + i, el, 'spotlight_' + i);
    });

    // Reward notices share the stage with the tutorial and the map compass.
    addOne('world_notice', stage.querySelector('.sn-toast'));
    addOne('unlock_notice', stage.querySelector('.sn-unlock-banner-wrap'));

    // 6. Bottom-right GO cluster + 2013 outdoor chat / VIP badge
    addOne('go_cluster', document.querySelector('.hud-go-cluster'), 'go_cluster');
    addOne('h13_vip_badge', document.querySelector('.h13-vip-badge'), 'h13_vip');
    addOne('h13_chat_wrap', document.querySelector('.h13-chat-wrap'), 'h13_chat');
    const xiaowuBubble = document.querySelector('.hud-xiaowu-bubble');
    const xiaowuBubbleVisible = isVisible(xiaowuBubble);

    // 7. Bottom dock left & right buttons + NEW stickers + center compass
    document.querySelectorAll('.hud-dock-left-content button, .hud-dock-right-content button').forEach((b, i) => {
      addOne('dock_btn_' + i, b, 'dock_btn_' + i);
    });
    document.querySelectorAll('.hud-dock-left-content .flash-new-sticker, .hud-dock-right-content .flash-new-sticker').forEach((s, i) => {
      addOne('dock_new_' + i, s, 'dock_new_' + i);
    });
    const compassBtn = [...document.querySelectorAll('.game-stage button')].find((b) =>
      isVisible(b) &&
      !b.classList.contains('hud-upcoming-box') &&
      !b.closest('.hud-upcoming-box') &&
      /世界地图/.test(b.getAttribute('aria-label') || b.title || b.innerText || '')
    );
    addOne('world_compass', compassBtn, 'compass');

    // 8. Visible world portals (label plaques / buttons inside world)
    const portalButtons = [...document.querySelectorAll('.game-stage button')].filter((b) => {
      if (!isVisible(b)) return false;
      const aria = b.getAttribute('aria-label') || '';
      const txt = (b.innerText || '').trim();
      return /前往/.test(aria) && !/庄园/.test(aria) && !/对战中心/.test(b.title || '') && txt.length > 0 && !b.closest('.hud-top-right-icons');
    });
    portalButtons.forEach((b, i) => addOne('portal_' + i, b, 'portal_' + i));

    // Pairwise intersection check: skip ONLY same element, real DOM ancestor/descendant,
    // or intentional circular avatar-ring satellites (.h13-avatar-friend / .h13-avatar-gear / .h13-cp-ribbon).
    const overlaps = [];
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i];
        const b = items[j];
        const aEl = itemEls[i];
        const bEl = itemEls[j];
        if (a.group === b.group) continue;
        if (aEl === bEl || aEl.contains(bEl) || bEl.contains(aEl)) continue;
        // Check actual intersection (allow 1.5px stroke/border touch tolerance)
        const ix1 = Math.max(a.x1, b.x1);
        const iy1 = Math.max(a.y1, b.y1);
        const ix2 = Math.min(a.x2, b.x2);
        const iy2 = Math.min(a.y2, b.y2);
        const iw = Math.round((ix2 - ix1) * 10) / 10;
        const ih = Math.round((iy2 - iy1) * 10) / 10;
        if (iw > 1.5 && ih > 1.5) {
          overlaps.push({
            a: a.id,
            aText: a.text,
            aRect: [a.x1, a.y1, a.x2, a.y2],
            b: b.id,
            bText: b.text,
            bRect: [b.x1, b.y1, b.x2, b.y2],
            iw,
            ih,
            area: Math.round(iw * ih),
          });
        }
      }
    }

    // Stamina strip right-edge clipping check (the clip-path is 14 CSS pixels before stage scaling)
    const strip = document.querySelector('.hud-stamina-strip');
    let staminaCheck = { present: false };
    if (strip && isVisible(strip)) {
      const stripR = strip.getBoundingClientRect();
      const numEl = [...strip.querySelectorAll('span')].find((s) => /\\d+\\/\\d+/.test(s.innerText || ''));
      if (numEl) {
        const numR = numEl.getBoundingClientRect();
        const scale = stripR.width / strip.offsetWidth;
        const rightMargin = Math.round((stripR.right - numR.right) / scale * 10) / 10;
        staminaCheck = {
          present: true,
          text: numEl.innerText.trim(),
          stripWidth: strip.offsetWidth,
          rightMargin,
          ok: rightMargin >= 14,
        };
      }
    }

    // Check visible black bedroom furniture labels
    const furnitureLabels = ['努力转', '小屋大餐', '换装镜', '个体修炼', '繁殖', '孵蛋室'];
    const visibleFurnitureText = [...document.querySelectorAll('.game-stage button, .game-stage span')].filter((el) => {
      if (!isVisible(el)) return false;
      if (el.closest('.hud-float-icon-btn') || el.closest('.hud-dock-left-content') || el.closest('.hud-dock-right-content')) return false;
      const t = (el.innerText || '').trim();
      return furnitureLabels.includes(t);
    }).map((el) => el.innerText.trim());

    // Check broken images
    const brokenImgs = [...document.querySelectorAll('.game-stage img')].filter((im) => {
      if (!isVisible(im)) return false;
      return !im.complete || im.naturalWidth === 0;
    }).map((im) => im.getAttribute('src'));

    // Check backdrop-filter
    const backdropHits = [...document.querySelectorAll('.game-stage *')].filter((el) => {
      const cs = getComputedStyle(el);
      const bf = cs.backdropFilter || cs.webkitBackdropFilter || 'none';
      return bf !== 'none' && bf !== '';
    }).length;

    // Check p_home_to_r11 blue ring via actual rendered <canvas> pixels around the 11号公路 portal + DOM check
    let homePortalBlueOk = false;
    const worldCanvas = [...stage.querySelectorAll('canvas[aria-label*="探索场景"]')]
      .find((c) => isVisible(c) && c.width >= 600 && c.height >= 350);
    if (worldCanvas) {
      try {
        const ctx = worldCanvas.getContext('2d');
        if (ctx) {
          const cw = worldCanvas.width;
          const ch = worldCanvas.height;
          const rx = Math.floor(cw * 0.70);
          const ry = Math.floor(ch * 0.66);
          const rw = Math.floor(cw * 0.14);
          const rh = Math.floor(ch * 0.14);
          const img = ctx.getImageData(rx, ry, rw, rh).data;
          let bluePx = 0;
          for (let k = 0; k < img.length; k += 4) {
            if (img[k + 3] > 120 && img[k + 2] > img[k] + 55 && img[k + 2] >= 170) bluePx++;
          }
          homePortalBlueOk = bluePx >= 80;
        }
      } catch {}
    }
    if (!homePortalBlueOk) {
      const r11Btn = [...document.querySelectorAll('.game-stage button, .game-stage span, .game-stage div')].find((el) =>
        isVisible(el) && ((el.getAttribute('aria-label') || '').includes('11号公路') || (el.innerText || '').trim() === '11号公路')
      );
      if (r11Btn) {
        let cur = r11Btn;
        for (let d = 0; d < 5 && cur; d++) {
          const h = cur.outerHTML || '';
          if (/38bdf8|60a5fa|56,\s*189,\s*248|96,\s*165,\s*250/i.test(h)) {
            homePortalBlueOk = true;
            break;
          }
          cur = cur.parentElement;
        }
      }
    }

    const stageText = (stage.innerText || '').replace(/\\s+/g, ' ').trim();
    const manorBtn = document.querySelector('[aria-label*="精灵庄园"]');
    const tickerEl = document.querySelector('.hud-event-ticker');

    return {
      stageSize: { w: Math.round(sr.width), h: Math.round(sr.height) },
      itemCount: items.length,
      overlaps,
      staminaCheck,
      visibleFurnitureText,
      xiaowuBubbleVisible,
      spotlightVisible: items.some((x) => x.id.startsWith('spotlight_banner_')),
      tickerVisible: isVisible(tickerEl),
      manorBtnVisible: isVisible(manorBtn),
      manorBtnRect: manorBtn && isVisible(manorBtn) ? rel(manorBtn.getBoundingClientRect()) : null,
      brokenImgs,
      backdropHits,
      hasHomeBluePortalHtml: Boolean(homePortalBlueOk),
      stageTextSample: stageText.slice(0, 400),
      fullStageText: stageText,
    };
  })()`);

  const metaMatch = data.fullStageText ? data.fullStageText.match(FORBIDDEN_HUD_COPY_RE) : null;
  const checks = {
    zeroOverlaps: Array.isArray(data.overlaps) && data.overlaps.length === 0,
    staminaNotClipped: expectOutdoorStamina
      ? Boolean(data.staminaCheck?.present && data.staminaCheck.ok)
      : (!data.staminaCheck?.present || Boolean(data.staminaCheck.ok)),
    zeroBrokenImgs: (data.brokenImgs?.length ?? 0) === 0,
    zeroBackdropFilter: data.backdropHits === 0,
    zeroForbiddenCopy: !metaMatch,
    noDuplicateXiaowuBubble: !(data.spotlightVisible && data.xiaowuBubbleVisible),
    noFurnitureCapsulesDuringFtue: !expectFtue || (data.visibleFurnitureText?.length ?? 0) === 0,
    noTickerDuringFtue: !expectFtue || !data.tickerVisible,
    noGiantManorDuringFtue: !expectFtue || !data.manorBtnVisible,
    homePortalIsBlue: !expectHomeBluePortal || Boolean(data.hasHomeBluePortalHtml),
    postFtueCompactManor: !expectPostFtueManor || (Boolean(data.manorBtnVisible) && (data.manorBtnRect?.w ?? 999) <= 72),
  };

  const pass = Object.values(checks).every(Boolean);
  return {
    stepLabel,
    pass,
    checks,
    metaViolation: metaMatch ? metaMatch[0] : null,
    overlaps: data.overlaps,
    staminaCheck: data.staminaCheck,
    visibleFurnitureText: data.visibleFurnitureText,
    manorBtnRect: data.manorBtnRect,
    brokenImgs: data.brokenImgs,
    itemCount: data.itemCount,
    spotlightVisible: data.spotlightVisible,
    xiaowuBubbleVisible: data.xiaowuBubbleVisible,
  };
}

// Keep the desktop guide open and leave a scrolled roster through both routes.
async function checkScrolledRosterExit(cdp, evalJs, assertCheck) {
  const touch = (type, x, y) => cdp('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, radiusX: 5, radiusY: 5 }],
  });
  const tap = async selector => {
    const point = await evalJs(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
      return el.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
    })()`);
    if (!point) throw new Error('Unreachable roster control: ' + selector);
    await touch('touchStart', point.x, point.y);
    await touch('touchEnd');
  };
  await cdp('Emulation.setDeviceMetricsOverride', { width: 320, height: 401, mobile: true, deviceScaleFactor: 1 });
  await cdp('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, bottom: 34 } });
  const enter = '[data-testid="v2-char-enter-cta"]';
  const back = '[data-testid="v2-server-back"]';
  const guide = "document.querySelector('.mob-gh-install-card')";
  const frame = () => evalJs('new Promise(resolve => requestAnimationFrame(() => resolve(true)))');
  const role = await evalJs("document.querySelector('.v2-ob-party-trainer').textContent");
  for (const [kind, target] of [['occupied', enter], ['empty', '.is-empty .v2-ob-pedestal-trigger']]) {
    await waitFor(evalJs, `document.querySelector('${enter}') && document.querySelector('.mob-gh-portrait-btn--save')`);
    await frame();
    if (!await evalJs(`Boolean(${guide})`)) await tap('.mob-gh-portrait-btn--save');
    if (!await waitFor(evalJs, guide, 2500)) throw new Error('Desktop guide did not open');
    // Drag just far enough to scroll the hall while the empty pedestal is still on screen.
    await touch('touchStart', 154, 340);
    for (let y = 330; y >= 260; y -= 10) {
      await touch('touchMove', 154, y);
      await frame();
    }
    // Pause before lifting and wait for scrollend so momentum fling cannot swallow the tap.
    await evalJs(`(() => {
      const shell = document.querySelector('.viewport-shell');
      window.__ftueScrollSettled = new Promise((resolve) => {
        if (!shell) return resolve();
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          shell.removeEventListener('scrollend', finish);
          resolve();
        };
        const timer = setTimeout(finish, 1200);
        if ('onscrollend' in shell) {
          shell.addEventListener('scrollend', finish, { once: true });
        } else {
          let last = shell.scrollTop;
          let stable = 0;
          const poll = () => {
            if (done) return;
            if (shell.scrollTop === last && ++stable >= 3) return finish();
            if (shell.scrollTop !== last) { last = shell.scrollTop; stable = 0; }
            requestAnimationFrame(poll);
          };
          window.__ftuePollScroll = () => requestAnimationFrame(poll);
        }
      });
    })()`);
    await sleep(120);
    await touch('touchEnd');
    await evalJs(`(async () => {
      try {
        window.__ftuePollScroll?.();
        await window.__ftueScrollSettled;
      } finally {
        delete window.__ftueScrollSettled;
        delete window.__ftuePollScroll;
      }
    })()`);
    await frame();
    const before = await evalJs("document.querySelector('.viewport-shell').scrollTop");
    await tap(target);
    if (!await waitFor(evalJs, `document.querySelector('${back}')`)) throw new Error('Server list did not open');
    const result = await evalJs(`(async () => {
      await document.fonts.ready;
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const buttons = document.querySelectorAll('${back}, [data-testid="v2-server-quick-enter"], .v2-ob-server-bar');
      const visible = [...buttons].filter(el => {
        const b = el.getBoundingClientRect();
        return b.top >= 0 && b.bottom <= innerHeight - 34 &&
          el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
      });
      return { scroll: document.querySelector('.viewport-shell').scrollTop, visible: visible.length,
        pilot: document.querySelector('.v2-ob-server-pilot strong').textContent, guide: Boolean(${guide}) };
    })()`);
    // First Tab should reach Back, not scroll the retained guide's close button into view.
    for (const type of ['rawKeyDown', 'keyUp']) {
      await cdp('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    }
    await frame();
    result.tab = await evalJs(`document.activeElement === document.querySelector('${back}') &&
      document.querySelector('.viewport-shell').scrollTop === 0`);
    assertCheck('roster_scrolled_exit_' + kind, before > 0 && result.scroll === 0 && result.visible === 10 && result.tab &&
      result.guide && result.pilot === (kind === 'occupied' ? role : '趣丸岛'), { before, ...result });
    // Recover only after recording a failed check so the other route runs independently.
    if ((result.scroll !== 0 || !result.tab) && result.guide) {
      await tap('.mob-gh-portrait-btn--save');
      await waitFor(evalJs, '!' + guide);
    }
    await tap(back);
  }
  await waitFor(evalJs, `document.querySelector('${enter}')`);
}

// The role shortcut and rotation controls must both fit between the safe insets.
async function checkPortraitRoster(cdp, evalJs, assertCheck) {
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  try {
    for (const [width, height, top, bottom] of [[390, 488, 47, 34], [320, 401, 0, 34], [320, 401, 47, 34]]) {
      await cdp('Emulation.setDeviceMetricsOverride', { width, height, mobile: true, deviceScaleFactor: 1 });
      await cdp('Emulation.setSafeAreaInsetsOverride', { insets: { top, bottom } });
      await waitFor(evalJs, `document.querySelector('.mob-gh-portrait-bar') && innerWidth === ${width}`);
      const fit = await evalJs(`(async () => {
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const shortcut = document.querySelector('.v2-ob-phone-server');
        const hint = document.querySelector('.mob-gh-portrait-bar');
        if (!shortcut || !hint) return null;
        const stage = document.querySelector('.game-stage').getBoundingClientRect();
        const b = shortcut.getBoundingClientRect();
        const corners = [0.12, 0.5, 0.88];
        const clear = corners.every(x => corners.every(y =>
          shortcut.contains(document.elementFromPoint(b.left + b.width * x, b.top + b.height * y))));
        return { x: b.left + b.width / 2, y: b.top + b.height / 2, clear,
          above: b.top - stage.bottom, below: hint.getBoundingClientRect().top - b.bottom,
          available: b.top >= ${top} && b.bottom <= innerHeight - ${bottom} && b.height >= 44 };
      })()`);
      let opened = false;
      if (fit) {
        await cdp('Input.dispatchTouchEvent', {
          type: 'touchStart', touchPoints: [{ x: fit.x, y: fit.y, radiusX: 5, radiusY: 5 }],
        });
        await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        opened = await waitFor(evalJs, `document.querySelector('[data-modal="char_server"]')`, 2000);
        if (opened) await evalJs(`document.querySelector('[data-modal="char_server"] button').click()`);
      }
      assertCheck(`roster_portrait_${width}_${height}_${top}_${bottom}`,
        fit?.clear && fit.available && fit.above > 0 && fit.below > 0 && opened, { fit, opened });
    }
    await checkScrolledRosterExit(cdp, evalJs, assertCheck);
  } finally {
    await cdp('Emulation.setSafeAreaInsetsOverride', { insets: {} });
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, mobile: false, deviceScaleFactor: 1 });
  }
}

async function main() {
  const report = {
    startedAt: new Date().toISOString(),
    client: 'maintenance',
    coverage: {
      fresh: 'Scripted DOM and pointer input, registration through first catch and reload',
      fixture: 'Demo save and direct map changes for layout only',
      untested: 'Continuous progression through gyms and tutorial steps 3–6',
    },
    steps: [],
    assertions: {},
    consoleErrors: [],
    pageErrors: [],
    failedRequests: [],
    httpErrors: [],
  };
  let scenario = 'fresh';
  const assertCheck = (name, ok, detail = {}) => {
    report.assertions[name] = { scenario, ok: Boolean(ok), detail };
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ' :: ' + JSON.stringify(detail)}`);
  };

  const { baseUrl, dbPath } = await startTempServer();
  console.log(`Temp isolated server ready at ${baseUrl} (db: ${dbPath})`);

  // Verify fail-closed admin endpoints return 403 when SNJLW_ADMIN_TOKEN is unset
  const adminFbRes = await fetch(`${baseUrl}/api/admin/feedback`);
  const adminTelRes = await fetch(`${baseUrl}/api/admin/telemetry/summary`);
  assertCheck('admin_endpoints_fail_closed_403', adminFbRes.status === 403 && adminTelRes.status === 403, {
    feedbackStatus: adminFbRes.status,
    telemetryStatus: adminTelRes.status,
  });

  const { cdp, on, evalJs, snapStage } = await launchChrome(baseUrl);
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

  const checkHud = async (label, mapId, tutorialStep, options) => {
    const { mapId: map, tutorialStep: progress } = await evalJs('window.__SNJLW__.stats()');
    const shot = (scenario === 'fixture' ? 'fixture_' : '') + label + '.png';
    await snapStage(shot);
    const result = await auditHudBbox(evalJs, label, options);
    const screen = { ...result, scenario, shot, map, progress };
    report.steps.push(screen);
    assertCheck('bbox_' + label, result.pass && map === mapId && progress === tutorialStep, screen);
  };
  const readCheckpoint = () => evalJs(`(async () => {
    const response = await fetch('/api/save/0', {cache: 'no-store'});
    if (!response.ok) throw new Error('Cannot read the test role');
    const {save} = await response.json();
    return {
      team: save.party.map(p => [p.uid, p.speciesId, p.level, p.exp]),
      dex: save.caughtSpecies, count: save.stats.wildCaught, balls: save.items.ball_normal,
      potions: save.items.potion_small, pearls: save.pearls, stamps: save.stamps, quest: save.questIndex,
      evPool: save.v3.evPool, trained: save.party.map(p => Object.values(p.evs).reduce((n, v) => n + v, 0)),
      grants: save.completedQuests.filter(id => id === 'q1_depart').length,
    };
  })()`);
  const totalExp = ([, , lv, exp]) => {
    for (let i = 1; i < lv; i++) exp += expForLevel(i);
    return exp;
  };
  const readPlate = () => evalJs(`(() => {
    const card = document.querySelector('[data-v2-outcome]');
    const loot = [...card.querySelectorAll('.v2-pb-loot-item')].map(item => [
      item.querySelector('.v2-pb-loot-name').innerText, Number(item.querySelector('.v2-pb-loot-val').innerText),
    ]);
    return { exp: Number(card.querySelector('.v2-pb-exp-gain').innerText), loot };
  })()`);
  const readParty = () => evalJs(`window.__SNJLW__.getSave().party.map(({uid, speciesId}) => ({uid, speciesId}))`);

  // Wait for splash screen
  const splashReady = await waitFor(evalJs, `document.querySelector('button[aria-label="注册账号"]')`, 15000);
  assertCheck('splash_loaded', splashReady);
  await sleep(600);
  await snapStage('00_splash.png');

  // 1. Register brand-new account
  await evalJs(`document.querySelector('button[aria-label="注册账号"]').click()`);
  const regReady = await waitFor(evalJs, `Boolean(document.querySelector('input[name="confirmPassword"]'))`, 8000);
  assertCheck('register_form_opened', regReady);
  const uname = `ftue_${Date.now().toString(36).slice(-6)}`;
  await setInputValue(evalJs, 'input[name="username"]', uname);
  await setInputValue(evalJs, 'input[name="password"]', 'TestPass123!');
  await setInputValue(evalJs, 'input[name="confirmPassword"]', 'TestPass123!');
  await sleep(150);
  await evalJs(`document.querySelector('button[aria-label="确认注册"]')?.click()`);
  const slotsReady = await waitFor(
    evalJs,
    `Boolean(window.__SNJLW__?.stats?.()?.authUser) && [...document.querySelectorAll('button')].some((b) => /创建新角色|新建角色/.test(b.innerText || ''))`,
    12000,
  );
  assertCheck('register_succeeded_slots_visible', slotsReady, { uname });
  await sleep(300);

  // 2. Click empty slot -> Server Select -> 快速进入
  await clickByText(evalJs, '创建新角色|新建角色');
  const srvReady = await waitFor(
    evalJs,
    `[...document.querySelectorAll('button')].some((b) => /快速进入/.test(b.innerText || ''))`,
    8000,
  );
  assertCheck('server_select_visible', srvReady);
  await clickByText(evalJs, '快速进入');

  // Skip prologue if shown and wait for starter screen
  const starterReady = await (async () => {
    const start = Date.now();
    while (Date.now() - start < 18000) {
      const hasInput = await evalJs(`Boolean(document.querySelector('input[type="text"], input[placeholder*="昵称"], input[placeholder*="名字"]'))`);
      if (hasInput) return true;
      await clickByText(evalJs, '跳过|开始冒险|直接进入');
      await sleep(250);
    }
    return false;
  })();
  assertCheck('starter_register_visible', starterReady);

  await setInputValue(evalJs, 'input[type="text"]', '小趣');
  await sleep(150);
  await clickByText(evalJs, '签字出发|下一步|挑选.*伙伴|选择.*精灵|确认登记|前往选宠');
  await waitFor(
    evalJs,
    `[...document.querySelectorAll('button')].some((b) => /火芯兔/.test(b.innerText || ''))`,
    8000,
  );
  await clickByText(evalJs, '火芯兔');
  await sleep(200);
  await clickByText(evalJs, '就决定是你了|就决定是你|确认选择|开始冒险|带.*出发|确定');

  // Wait for world home to load
  const worldReady = await waitFor(evalJs, `Boolean(document.querySelector('.hud-map-pill'))`, 16000);
  assertCheck('entered_world_home', worldReady);
  await sleep(900);
  await dismissAllDialogues(evalJs);
  await sleep(450);

  await checkHud('step0_home_welcome', 'home', 0, { expectFtue: true, expectHomeBluePortal: true });
  const starter = await readParty();
  const beforeWarmup = await readCheckpoint();
  assertCheck('fresh_starter', starter.length === 1 && starter[0].speciesId === 'huoxintu' && starter[0].uid);

  // Exercise player input through the first catch. Only the post-tutorial
  // layout checks below may jump to an advanced save.
  const clickAt = async ({ x, y }) => {
    for (const type of ['mousePressed', 'mouseReleased']) {
      await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    }
  };
  const clickMap = async (label, x, y) => {
    const point = await evalJs(`(() => {
      const rect = document.querySelector('canvas[aria-label*="${label}"]').getBoundingClientRect();
      return { x: rect.left + rect.width * ${x} / 960, y: rect.top + rect.height * ${y} / 560 };
    })()`);
    await clickAt(point);
  };
  const requireScreen = async (query, label, timeout = 12000) => {
    if (!await waitFor(evalJs, query, timeout)) {
      await snapStage(label + '.png');
      throw new Error('Fresh account stopped at ' + label);
    }
  };
  await clickMap('小屋', 585, 306);
  await requireScreen(`document.querySelector('.w24-dlg-box')`, 'xiaowu_dialogue');
  for (let line = 0; line < 6; line++) {
    if (await clickByText(evalJs, '立刻切磋')) break;
    await evalJs(`document.querySelector('.w24-dlg-box')?.click()`);
    await sleep(320);
  }
  const available = `document.querySelector('[data-v2-skill]:not(:disabled)')`;
  const victoryCard = `document.querySelector('[data-v2-outcome="victory"] .v2-pb-frame-wrap')`;
  await requireScreen(available, 'xiaowu_first_turn');
  assertCheck('xiaowu_warmup_battle_started', await evalJs(`Boolean(${available})`));
  const useSkill = async () => {
    await evalJs(`[...document.querySelectorAll('[data-v2-skill]:not(:disabled)')]
      .find(b => Number(b.querySelector('.v2-bat-skill-v')?.innerText) > 0)?.click()`);
    await sleep(400);
  };
  for (let turn = 0; turn < 12; turn++) {
    await requireScreen(`${available} || ${victoryCard}`, 'xiaowu_next_turn');
    if (await evalJs(`Boolean(${victoryCard})`)) break;
    await useSkill();
  }
  await requireScreen(victoryCard, 'xiaowu_victory');
  // Wait through two parent clock ticks before clicking Continue.
  const victory = await evalJs(`(async () => {
    const selector = '[data-v2-outcome="victory"] .v2-pb-frame-wrap';
    const card = document.querySelector(selector);
    if (!card) return null;
    const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
    await delay(600);
    const start = performance.now();
    let minOpacity = 1;
    let replaced = false;
    do {
      replaced ||= card !== document.querySelector(selector);
      minOpacity = Math.min(minOpacity, Number(getComputedStyle(card).opacity));
      await delay(40);
    } while (performance.now() - start < 2200);
    return { minOpacity, replaced };
  })()`);
  const warmup = await readPlate();
  await snapStage('step0_victory.png');
  await clickByText(evalJs, '继续冒险');
  await requireScreen(`document.querySelector('.hud-map-pill')`, 'xiaowu_return');
  await sleep(600);
  await dismissAllDialogues(evalJs);
  await sleep(500);

  assertCheck('xiaowu_victory_stays_visible', victory !== null && !victory.replaced && victory.minOpacity >= 0.99, victory);

  await checkHud('step1_home_go_r11', 'home', 1, { expectFtue: true, expectHomeBluePortal: true });

  await clickMap('小屋', 758, 428);
  await requireScreen(`document.querySelector('canvas[aria-label*="公路"]')`, 'route11_portal', 25000);
  await sleep(600);
  await dismissAllDialogues(evalJs);
  await sleep(350);
  await checkHud('route11_before_capture', 'route11', 1, { expectFtue: true, expectOutdoorStamina: true });

  // Require the target to be drawn even when its badge should be absent.
  const checkCaptureGuide = async (label, expected) => {
    const observed = await evalJs(`(async () => {
      const ctx = document.querySelector('canvas[aria-label*="公路"]')?.getContext('2d');
      if (!ctx) return null;
      const draw = ctx.fillText;
      let targets = 0, badges = 0, target = null;
      ctx.fillText = function(text, ...args) {
        if (text.includes('棉棉球 Lv.')) {
          targets++;
          const rect = this.canvas.getBoundingClientRect();
          const point = this.getTransform().transformPoint({ x: args[0], y: args[1] - 57 });
          target = {
            x: rect.left + point.x * rect.width / this.canvas.width,
            y: rect.top + point.y * rect.height / this.canvas.height,
          };
        }
        if (text === '教学') badges++;
        return draw.call(this, text, ...args);
      };
      try {
        const end = performance.now() + 2500;
        while (targets < 4 && performance.now() < end) await new Promise(r => setTimeout(r, 50));
        return { targets, badges, target, hint: Boolean(document.querySelector('[aria-label="新手冒险指引"]')) };
      } finally {
        delete ctx.fillText;
      }
    })()`);
    assertCheck(label, observed?.targets >= 4 && observed.hint === expected &&
      observed.badges === (expected ? observed.targets : 0), observed);
    return observed?.target;
  };
  await checkCaptureGuide('capture_guide_active', true);
  await clickByText(evalJs, '跳过指引');
  await waitFor(evalJs, `!document.querySelector('[aria-label="新手冒险指引"]')`, 3000);
  await checkCaptureGuide('capture_guide_skipped', false);
  await clickByText(evalJs, '新手指引');
  await waitFor(evalJs, `document.body.innerText.includes('重新开启教学指引')`, 3000);
  await clickByText(evalJs, '重新开启教学指引');
  await waitFor(evalJs, `document.querySelector('[aria-label="新手冒险指引"]')`, 3000);
  const cotton = await checkCaptureGuide('capture_guide_restarted', true);
  if (!cotton) throw new Error('No visible first-catch target');
  await clickAt(cotton);
  await requireScreen(available, 'first_encounter');
  // A programmatic click can bypass overlays. Check the real pointer targets
  // while the turn banner is up, including the bag needed for the first catch.
  const encounter = await evalJs(`(() => {
    const enabled = [...document.querySelectorAll('[data-v2-skill]:not(:disabled), [data-v2-hex]:not(:disabled)')];
    const blocked = enabled.filter(button => {
      const { left, top, width, height } = button.getBoundingClientRect();
      return !width || !height || !button.contains(document.elementFromPoint(left + width / 2, top + height / 2));
    });
    return {
      canThrow: enabled.some(button => button.dataset.v2Hex === 'bag'),
      blocked: blocked.map(button => button.dataset.v2Skill || button.dataset.v2Hex),
    };
  })()`);
  assertCheck('first_encounter_controls_reachable', encounter.canThrow && !encounter.blocked.length, encounter);
  await snapStage('step2_first_encounter.png');
  const readHp = () => evalJs(`document.querySelector('[data-v2-hp=enemy]').textContent.split('/').map(Number)`);
  const [initialHp] = await readHp();
  for (let turn = 0; turn < 6; turn++) {
    await useSkill();
    await requireScreen(available, 'capture_lesson_attack');
    const [hp] = await readHp();
    if (hp > 0 && hp <= initialHp / 2) break;
  }
  const [hp] = await readHp();
  assertCheck('first_catch_weakened_and_alive', hp >= 1 && hp <= initialHp / 2, { initialHp, hp });
  await evalJs(`document.querySelector('[data-v2-hex=bag]').click()`);
  await requireScreen(`document.querySelector('[data-v2-bag-item=ball_normal]:not(:disabled)')`, 'first_ball');
  const beforeCatch = await readCheckpoint();
  assertCheck('warmup_only_shows_awarded_loot', warmup.loot.length === 1 &&
    warmup.loot[0][0] === '珍珠' && warmup.loot[0][1] === beforeCatch.pearls - beforeWarmup.pearls &&
    warmup.exp === totalExp(beforeCatch.team[0]) - totalExp(beforeWarmup.team[0]) &&
    beforeCatch.evPool === beforeWarmup.evPool && beforeCatch.trained[0] === beforeWarmup.trained[0], warmup);
  const level = await evalJs(`Number(document.querySelector('.v2-bat-tab-socket--enemy .v2-bat-lv').textContent.slice(3))`);
  await evalJs(`document.querySelector('[data-v2-bag-item=ball_normal]').click()`);
  await requireScreen(`document.querySelector('[data-v2-outcome=captured]')`, 'first_capture');
  // Read the server at the first visible success, before Continue or a later autosave.
  const atCard = await readCheckpoint();
  assertCheck('capture_committed_before_continue', atCard.team.length === 2 &&
    atCard.team[0][0] === starter[0]?.uid && atCard.count === 1 && atCard.dex.includes(atCard.team[1][1]) &&
    atCard.grants === 1 && atCard.quest === 1 && atCard.balls === 9,
    { members: atCard.team.length, count: atCard.count, grants: atCard.grants, balls: atCard.balls });
  const caught = atCard.team[1];
  const battleExp = calcBattleExpReward({ speciesId: 'mianmianqiu', level });
  assertCheck('first_catch_rewards_once', caught?.[1] === 'mianmianqiu' &&
    atCard.pearls - beforeCatch.pearls === 2000 + calcPearlReward(level) &&
    atCard.stamps - beforeCatch.stamps === 2 && atCard.potions - beforeCatch.potions === 3 &&
    totalExp(atCard.team[0]) - totalExp(beforeCatch.team[0]) === battleExp + 260 &&
    totalExp(caught) - totalExp([null, null, level, 0]) === 260);
  await sleep(1400);
  const capturePlate = await readPlate();
  // The card lists battle rewards. The quest pays another 2,000 pearls and 260 EXP per partner.
  assertCheck('first_catch_plate_matches_save', capturePlate.loot.length === 1 &&
    capturePlate.loot[0][0] === '珍珠' && capturePlate.loot[0][1] === atCard.pearls - beforeCatch.pearls - 2000 &&
    capturePlate.exp === battleExp && beforeCatch.evPool === atCard.evPool &&
    atCard.trained[0] === beforeCatch.trained[0] && atCard.trained[1] === 0,
    { ...capturePlate, evPoolDelta: atCard.evPool - beforeCatch.evPool, trained: atCard.trained });
  await snapStage('step2_first_capture.png');
  await clickByText(evalJs, '继续冒险');
  await requireScreen(`document.querySelector('.hud-map-pill')`, 'capture_return');
  await requireScreen(`document.querySelector('.w24-dlg-box')?.innerText.includes('干得漂亮')`, 'first_congratulations');
  assertCheck('first_grant_during_dialogue', JSON.stringify(await readCheckpoint()) === JSON.stringify(atCard));
  await snapStage('step2_first_dialogue.png');
  await dismissAllDialogues(evalJs);

  const party = await readParty();
  assertCheck('fresh_catch_joined_party', party.length === 2 && party[0].uid === starter[0]?.uid &&
    party[1].uid && party[1].uid !== party[0].uid && party[1].speciesId !== party[0].speciesId);
  // Travel via the town portal with the same two partners.
  await clickMap('公路', 825, 332);
  await requireScreen(`document.querySelector('canvas[aria-label*="扇贝镇"]')`, 'town_portal', 25000);
  await sleep(650);
  await dismissAllDialogues(evalJs);
  await sleep(350);
  await checkHud('shanbei_after_capture', 'shanbei', 2, { expectFtue: true, expectOutdoorStamina: true });

  // Test real in-game 「意见信箱」 modal from fresh player's .hud-map-pill!
  const clickedFb = await evalJs(`(() => {
    const btn = document.querySelector('button[aria-label="意见信箱"]');
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  assertCheck('feedback_btn_in_map_pill', clickedFb);
  await sleep(350);
  await snapStage('feedback_modal.png');

  await setInputValue(evalJs, 'textarea[aria-label="信件内容"]', '小屋界面现在非常清爽，传送阵也是蓝色的啦！希望后面补齐更多道馆！');
  await sleep(150);
  await clickByText(evalJs, '投递信件');
  const fbSent = await waitFor(
    evalJs,
    `(document.querySelector('.game-stage')?.innerText || '').includes('收到啦！谢谢你帮趣丸岛变得更好！')`,
    8000,
  );
  assertCheck('feedback_submitted_ok', fbSent);
  await sleep(250);
  await snapStage('feedback_sent.png');
  await clickByText(evalJs, '继续冒险');
  await sleep(250);

  // Open Settings modal briefly to verify 「关于 · 档案室」 is gone and 「意见信箱」 + clean copy are shown
  await evalJs(`document.querySelector('button[aria-label="游戏设置"]').click()`);
  await sleep(350);
  const settingsCheck = await evalJs(`(() => {
    const t = document.querySelector('.game-stage')?.innerText || '';
    return {
      hasFeedbackLink: t.includes('意见信箱'),
      noMuseumLink: !t.includes('档案室'),
      noDanji: !t.includes('单机速泡') && !t.includes('原版挂机') && !t.includes('单机日常刷新'),
      noLocalBrowser: !t.includes('本机浏览器'),
      hasQuickSoak: t.includes('快速泡汤') && t.includes('悠闲泡汤'),
    };
  })()`);
  await snapStage('settings_clean.png');
  assertCheck('settings_copy_clean', Object.values(settingsCheck).every(Boolean), settingsCheck);
  for (const type of ['keyDown', 'keyUp']) {
    await cdp('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape' });
  }
  await sleep(250);

  // Return through the portal and make sure the captured species has no marker.
  await clickMap('扇贝镇', 125, 435);
  await requireScreen(`document.querySelector('canvas[aria-label*="公路"]')`, 'return_to_route', 20000);
  await checkCaptureGuide('capture_guide_after_shanbei', false);

  // Read the isolated server copy before re-entry. Do not settle the save via a test hook.
  const stored = await evalJs(`(async () => {
    const expected = ${JSON.stringify(party)};
    for (let attempt = 0; attempt < 24; attempt++) {
      const res = await fetch('/api/save/0', {cache: 'no-store'});
      if (!res.ok) return false;
      const { save } = await res.json();
      if (save?.mapId === 'route11' && save.party.length === expected.length &&
          save.party.every(({uid, speciesId}, i) => uid === expected[i].uid && speciesId === expected[i].speciesId)) return true;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    return false;
  })()`);
  assertCheck('first_catch_saved_on_server', stored);
  if (!stored) throw new Error('Server did not persist the captured partner');

  // Telemetry is batched for up to 15 seconds. Let the real flush complete
  // before navigating. Otherwise the old page can disappear mid-request, or
  // events from the next page could mask missing first-session events.
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const fbRows = db.prepare('SELECT category, nickname, map_id FROM feedback_items').all();
    assertCheck(
      'sqlite_feedback_persisted',
      fbRows.length === 1 && fbRows[0].category === 'suggestion' && fbRows[0].nickname === '小趣' && fbRows[0].map_id === 'shanbei',
      { fbRows },
    );
    const required = ['splash_view', 'register_ok', 'starter_pick', 'ftue_step', 'map_enter', 'battle_start', 'battle_catch', 'feedback_open'];
    const events = db.prepare('SELECT event_name, COUNT(*) as cnt FROM telemetry_events GROUP BY event_name');
    const start = Date.now();
    for (;;) {
      const telMap = Object.fromEntries(events.all().map(r => [r.event_name, r.cnt]));
      const missingEvents = required.filter(name => !telMap[name]);
      const waitedMs = Date.now() - start;
      if (missingEvents.length === 0 || waitedMs >= 20000) {
        assertCheck('sqlite_telemetry_funnel_persisted', !missingEvents.length, { telMap, missingEvents, waitedMs });
        break;
      }
      await sleep(250);
    }
  } finally {
    db.close();
  }

  // Page.reload acknowledges the command before replacing the old document.
  // Wait for the new page before evaluating the first re-entry assertion.
  const reloadedPage = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('New document did not load')), 20000);
    on('Page.loadEventFired', () => {
      clearTimeout(timer);
      resolve();
    });
  });
  // Exercise the in-game desktop instructions, without triggering a native install prompt.
  const { identifier } = await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.addEventListener('beforeinstallprompt', event => {
      event.preventDefault();
      event.stopImmediatePropagation();
    }, { capture: true })`,
  });
  await cdp('Page.reload', { ignoreCache: true });
  await reloadedPage;
  await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  await requireScreen(`document.querySelector('button[aria-label="开始游戏"]')`, 'reload_splash');
  await sleep(800);
  await evalJs(`document.querySelector('button[aria-label="开始游戏"]').click()`);
  await requireScreen(`document.querySelector('button[aria-label="进入冒险"]')`, 'reload_roster');
  await checkPortraitRoster(cdp, evalJs, assertCheck);
  await evalJs(`document.querySelector('button[aria-label="进入冒险"]').click()`);
  await requireScreen(`document.body.innerText.includes('快速进入')`, 'reload_server');
  await clickByText(evalJs, '快速进入');
  await requireScreen(`document.querySelector('canvas[aria-label*="公路"]')`, 'reload_world', 25000);
  const reloaded = await readParty();
  assertCheck('first_catch_and_grant_stable_after_reload',
    JSON.stringify(await readCheckpoint()) === JSON.stringify(atCard));
  assertCheck('first_catch_restored_after_reload', JSON.stringify(reloaded) === JSON.stringify(party));
  await dismissAllDialogues(evalJs);
  await checkCaptureGuide('capture_guide_after_reload', false);
  await snapStage('fresh_after_reload.png');

  // State injection begins here and cannot contribute to any fresh-account assertion.
  scenario = 'fixture';
  await evalJs('window.__SNJLW__.loadDemoNow()');
  await sleep(750);
  for (const map of ['home', 'shanbei']) {
    await evalJs(`window.__SNJLW__.gotoMap('${map}')`);
    await requireScreen(`window.__SNJLW__.stats().mapId === '${map}'`, 'fixture_' + map);
    await sleep(600);
    await dismissAllDialogues(evalJs);
    await sleep(300);
    await checkHud('step6_' + map + '_post_ftue', map, 6, map === 'home'
      ? { expectFtue: false, expectHomeBluePortal: true, expectPostFtueManor: true }
      : { expectFtue: false, expectOutdoorStamina: true });
  }

  scenario = 'both';
  assertCheck('zero_console_errors', report.consoleErrors.length === 0, { errors: report.consoleErrors });
  assertCheck('zero_page_errors', report.pageErrors.length === 0, { errors: report.pageErrors });
  assertCheck('zero_failed_requests', report.failedRequests.length === 0, { failed: report.failedRequests });
  assertCheck('zero_http_errors', report.httpErrors.length === 0, { httpErrors: report.httpErrors });

  const total = Object.keys(report.assertions).length;
  const passed = Object.values(report.assertions).filter((a) => a.ok).length;
  report.summary = { total, passed, failed: total - passed };
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  for (const [scope, label] of [['fresh', report.coverage.fresh], ['fixture', report.coverage.fixture], ['both', 'Browser errors across both runs']]) {
    const checks = Object.values(report.assertions).filter(a => a.scenario === scope);
    console.log(`${label}: ${checks.filter(a => a.ok).length}/${checks.length} checks`);
  }
  console.log(`NOT TESTED: ${report.coverage.untested}. Report: ${OUT}`);
  if (passed !== total) {
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error('FATAL:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup();
  });
