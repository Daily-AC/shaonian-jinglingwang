#!/usr/bin/env node
/**
 * Local V2 preview geometry diagnostics. Direct routes do not exercise navigation.
 *
 * Audits rendered V2 routes in headless Chrome across 3 real viewports:
 *   - 1280x720 (standard 16:9 desktop)
 *   - 1120x780 (narrow desktop / Chrome with open sidebar)
 *   - 1024x768 (4:3 / compact laptop)
 *
 * Blocks on:
 *   1. Viewport clipping of visible modal shells, boards, docks, or compass controls
 *   2. Container / text horizontal overflow within sampled screens
 *   3. Crushed multi-character CJK labels wrapped into narrow vertical columns
 *   4. Unexpected `text-overflow: ellipsis` truncation on badges, pills, or buttons
 *   5. Raw browser `<select>` elements inside V2 UI
 *   6. Broken `<img>` elements (`naturalWidth === 0`)
 *   7. Runtime JS exceptions or `console.error`
 *
 * Usage:
 *   node scripts/verify-v2-dom-geometry.mjs --url=http://127.0.0.1:8796
 *   node scripts/verify-v2-dom-geometry.mjs --routes=splash,home_hud,battle,museum_quotes,costume,stamp_shop
 */

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const opts = {
    url: 'http://127.0.0.1:8796',
    routes: null,
    out: null,
    allowEllipsis: false,
  };
  for (const arg of argv) {
    if (arg.startsWith('--url=')) opts.url = arg.slice('--url='.length).replace(/\/+$/, '');
    else if (arg.startsWith('--routes=')) {
      opts.routes = new Set(
        arg
          .slice('--routes='.length)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      );
    } else if (arg.startsWith('--out=')) opts.out = arg.slice('--out='.length);
    else if (arg === '--allow-ellipsis') opts.allowEllipsis = true;
  }
  return opts;
}

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  throw new Error('Could not find Chrome/Chromium binary. Set CHROME_BIN to override.');
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 9333;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHttp(url, timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // retry
    }
    await sleep(120);
  }
  throw new Error(`Timeout waiting for ${url}`);
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.seq = 1;
    this.pending = new Map();
    this.errors = [];
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data.toString());
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) reject(new Error(m.error.message));
        else resolve(m.result);
      } else if (m.method === 'Runtime.exceptionThrown') {
        this.errors.push(`exception: ${m.params?.exceptionDetails?.text ?? 'unknown'}`);
      } else if (m.method === 'Console.messageAdded' && m.params?.message?.level === 'error') {
        const text = m.params.message.text ?? '';
        // Ignore expected unauthenticated /api/auth/me 401 probe logs in guest preview
        if (!text.includes('401')) {
          this.errors.push(`console.error: ${text}`);
        }
      }
    };
  }
  send(method, params = {}) {
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result?.value;
  }
  async setViewport(w, h) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: w,
      height: h,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await this.eval(`window.dispatchEvent(new Event('resize'))`);
    await sleep(220);
  }
}

const AUDIT_EXPR = `(() => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const issues = {
    viewportClipped: [],
    textOverflow: [],
    containerOverflow: [],
    crushedVertical: [],
    nativeSelects: [],
    brokenImgs: [],
    ellipsisCut: [],
  };

  for (const sel of document.querySelectorAll('select')) {
    const r = sel.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      issues.nativeSelects.push({ cls: String(sel.className).slice(0, 60), value: sel.value });
    }
  }

  for (const img of document.querySelectorAll('img')) {
    const st = getComputedStyle(img);
    if (st.display === 'none' || st.visibility === 'hidden') continue;
    if (img.complete && img.naturalWidth === 0) {
      issues.brokenImgs.push(img.getAttribute('src'));
    }
  }

  const seen = new Set();

  // 1. Check outer shells, docks, modals, compasses against real viewport bounds [0..vw, 0..vh]
  for (const el of document.querySelectorAll(
    '[class*="-shell"], [class*="-board"], [class*="-dock"], [class*="-compass"], .v2-bat-top, .v2-bat-console, .v2-rwd-card'
  )) {
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 20 || r.height < 20) continue;
    if (r.left < -3 || r.right > vw + 3 || r.top < -3 || r.bottom > vh + 3) {
      issues.viewportClipped.push({
        cls: String(el.className).slice(0, 60),
        left: Math.round(r.left),
        right: Math.round(r.right),
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        vw,
        vh,
      });
    }
  }

  // 2. Check non-scrollable containers/cards for horizontal overflow (scrollWidth > clientWidth + 3)
  for (const el of document.querySelectorAll(
    '[class*="-tabs"], [class*="-bar"], [class*="-row"], [class*="-head"], [class*="-pill"], [class*="-badge"], button'
  )) {
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') continue;
    if (st.overflowX === 'auto' || st.overflowX === 'scroll') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 12 || r.height < 12) continue;
    if (el.scrollWidth > el.clientWidth + 4 && el.clientWidth > 0) {
      const key = 'cov:' + el.className + ':' + (el.textContent || '').trim().slice(0, 14);
      if (!seen.has(key)) {
        seen.add(key);
        issues.containerOverflow.push({
          cls: String(el.className).slice(0, 50),
          text: (el.textContent || '').trim().slice(0, 24),
          sw: el.scrollWidth,
          cw: el.clientWidth,
        });
      }
    }
  }

  // 3. Check leaf/text elements for scroll overflow, vertical crush, and ellipsis truncation
  for (const el of document.querySelectorAll('button, span, div, p, h1, h2, h3, strong, label')) {
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') continue;
    if (st.writingMode && st.writingMode.startsWith('vertical')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    const directText = Array.from(el.childNodes)
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent.trim())
      .join('')
      .trim();
    if (!directText || directText.length < 2) continue;
    const fs = parseFloat(st.fontSize) || 12;

    if (el.scrollWidth > el.clientWidth + 3 && el.clientWidth > 0) {
      const key = 'ov:' + el.className + ':' + directText.slice(0, 14);
      if (!seen.has(key)) {
        seen.add(key);
        if (st.textOverflow === 'ellipsis') {
          issues.ellipsisCut.push({
            cls: String(el.className).slice(0, 45),
            text: directText.slice(0, 24),
            sw: el.scrollWidth,
            cw: el.clientWidth,
          });
        } else {
          issues.textOverflow.push({
            cls: String(el.className).slice(0, 45),
            text: directText.slice(0, 24),
            sw: el.scrollWidth,
            cw: el.clientWidth,
          });
        }
      }
    }

    if (directText.length >= 4 && r.width < fs * 2.8 && r.height > fs * 2.6) {
      const key = 'cr:' + el.className + ':' + directText.slice(0, 14);
      if (!seen.has(key)) {
        seen.add(key);
        issues.crushedVertical.push({
          cls: String(el.className).slice(0, 45),
          text: directText.slice(0, 24),
          w: Math.round(r.width),
          h: Math.round(r.height),
          fs: Math.round(fs),
        });
      }
    }
  }

  return issues;
})()`;

// The start artwork breathes outside the button without clipping. Check
// visibility and hit-testing through the cycle, then measure layout at rest.
const CHECK_START = `(() => {
  const button = document.querySelector('[data-v2-splash-widget="start"]');
  const art = button?.querySelector('.v2-sp-orb-stage');
  if (!art) return false;
  const loops = art.getAnimations().filter(a => a.effect.getTiming().iterations === Infinity);
  for (const phase of [0, 0.25, 0.5, 0.75, 0]) {
    for (const animation of loops) {
      const {delay, duration} = animation.effect.getTiming();
      animation.pause();
      animation.currentTime = delay + duration * phase;
    }
    const r = art.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!r.width || !r.height || r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight ||
        !art.checkVisibility({checkOpacity: true, checkVisibilityCSS: true}) || button.disabled || !button.contains(hit)) return false;
  }
  return true;
})()`;

const ALL_ROUTES = [
  { id: 'splash', url: '/?v2=1&screen=splash' },
  { id: 'login', url: '/?v2=1&screen=login' },
  { id: 'char_select', url: '/?v2=1&screen=char_select' },
  { id: 'server_select', url: '/?v2=1&screen=server_select' },
  { id: 'starter_select', url: '/?v2=1&screen=starter_select' },
  { id: 'world_map', url: '/?v2=1&screen=world_map' },
  { id: 'home_hud', url: '/?v2=1&screen=home_hud' },
  { id: 'world_hud', url: '/?v2=1&screen=world_hud&map=shanbei' },
  { id: 'story_player', url: '/?v2=1&screen=story_player' },
  { id: 'battle', url: '/?v2=1&screen=battle' },
  { id: 'victory', url: '/?v2=1&screen=victory' },
  { id: 'defeat', url: '/?v2=1&screen=defeat' },
  { id: 'ev_allocator', url: '/?v2=1&screen=ev_allocator' },
  { id: 'party_info', url: '/?v2=1&screen=party&tab=info' },
  { id: 'party_stats', url: '/?v2=1&screen=party&tab=stats' },
  { id: 'party_skills', url: '/?v2=1&screen=party&tab=skills' },
  { id: 'party_items', url: '/?v2=1&screen=party&tab=items' },
  { id: 'storage', url: '/?v2=1&screen=storage' },
  { id: 'skill_awaken', url: '/?v2=1&screen=skill_awaken' },
  { id: 'pokedex_wiki', url: '/?v2=1&screen=pokedex&tab=wiki' },
  { id: 'pokedex_archive', url: '/?v2=1&screen=pokedex&tab=archive' },
  { id: 'pokedex_helper', url: '/?v2=1&screen=pokedex&tab=helper' },
  { id: 'pokedex_milestones', url: '/?v2=1&screen=pokedex&tab=milestones' },
  { id: 'goals', url: '/?v2=1&screen=goals' },
  { id: 'guide', url: '/?v2=1&screen=guide' },
  {
    id: 'museum_quotes',
    url: '/?v2=1&screen=museum',
    clickAfter:
      "Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').includes('社区'))?.click()",
  },
  { id: 'wk_wheel', url: '/?v2=1&screen=workshop&tab=wheel' },
  { id: 'wk_iv', url: '/?v2=1&screen=workshop&tab=iv' },
  { id: 'wk_nature', url: '/?v2=1&screen=workshop&tab=nature' },
  { id: 'wk_charm', url: '/?v2=1&screen=workshop&tab=charm' },
  { id: 'wk_breed', url: '/?v2=1&screen=workshop&tab=breed' },
  { id: 'wk_badges', url: '/?v2=1&screen=workshop&tab=badges' },
  { id: 'wk_daily', url: '/?v2=1&screen=workshop&tab=daily' },
  { id: 'heal', url: '/?v2=1&screen=heal' },
  { id: 'hatchery', url: '/?v2=1&screen=hatchery' },
  { id: 'bag', url: '/?v2=1&screen=bag' },
  { id: 'shop_supply', url: '/?v2=1&screen=shop&tab=supply' },
  { id: 'shop_growth', url: '/?v2=1&screen=shop&tab=growth' },
  { id: 'stamp_shop', url: '/?v2=1&screen=stamp_shop' },
  { id: 'costume', url: '/?v2=1&screen=costume' },
  { id: 'manor_hud', url: '/?v2=1&screen=world_hud&map=manor' },
  { id: 'summon_circle', url: '/?v2=1&screen=summon_circle' },
  { id: 'manor_farm', url: '/?v2=1&screen=manor_farm' },
  { id: 'manor_cook', url: '/?v2=1&screen=manor_cook' },
  { id: 'manor_flip', url: '/?v2=1&screen=manor_flip' },
  { id: 'battle_center_hud', url: '/?v2=1&screen=world_hud&map=battle_center' },
  { id: 'dream_tower', url: '/?v2=1&screen=dream_tower' },
  { id: 'king_war', url: '/?v2=1&screen=king_war' },
  { id: 'tianji', url: '/?v2=1&screen=tianji' },
  { id: 'illusion', url: '/?v2=1&screen=illusion' },
  { id: 'brawl', url: '/?v2=1&screen=brawl' },
];

const VIEWPORTS = [
  { name: '1280x720', w: 1280, h: 720 },
  { name: '1120x780_sidebar', w: 1120, h: 780 },
  { name: '1024x768', w: 1024, h: 768 },
];

// A successful navigation can still lead to the wrong screen (e.g. a locked
// preview build or a missing scene). Check the content, including the active tab.
function expectedElement(url) {
  const query = new URL(url).searchParams;
  const screen = query.get('screen');
  const tab = query.get('tab');
  const map = query.get('map');
  // PartyV2 redirects this historical address to the skills tab.
  if (screen === 'skill_awaken') return '[data-v2-root="1"] [data-v2-screen="party"][data-v2-party-tab="skills"]';
  const marker = screen === 'manor_flip' ? 'manor_flip_card' : screen;
  let selector = `[data-v2-screen="${marker}"]`;
  if (screen === 'battle') selector = '[data-v2-screen^="battle_"]';
  if (['shop', 'bag', 'stamp_shop', 'costume'].includes(screen)) selector = `[data-v2-modal="${screen}"]`;
  if (map) selector += `[data-v2-map-id="${map}"]`;
  if (tab) {
    const attr = { party: 'party', pokedex: 'dex', workshop: 'wk' }[screen];
    selector += screen === 'shop'
      ? ` [data-v2-shop-tab="${tab}"].v2-sh-pill--active`
      : `[data-v2-${attr}-tab="${tab}"]`;
  }
  return `[data-v2-root="1"] ${selector}`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const routes = opts.routes
    ? ALL_ROUTES.filter((r) => opts.routes.has(r.id))
    : ALL_ROUTES;

  if (!routes.length || (opts.routes && routes.length !== opts.routes.size)) {
    console.error('Unknown or empty route selection.');
    process.exit(1);
  }

  const chromeBin = findChromeBinary();
  const cdpPort = await getFreePort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-geom-'));
  let chrome = null;
  let ws = null;

  try {
    chrome = spawn(
      chromeBin,
      [
        '--headless=new',
        '--mute-audio',
        '--no-first-run',
        '--no-default-browser-check',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        `--remote-debugging-port=${cdpPort}`,
        `--user-data-dir=${path.join(tmpDir, 'chrome')}`,
        '--window-size=1280,720',
        'about:blank',
      ],
      { stdio: 'ignore' },
    );

    await waitForHttp(`http://127.0.0.1:${cdpPort}/json/list`);
    const tabs = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const target = tabs.find((t) => t.type === 'page') ?? tabs[0];
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });

    const cdp = new Cdp(ws);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Console.enable');

    const report = {};
    for (const r of routes) {
      await cdp.setViewport(1280, 720);
      const url = opts.url + r.url;
      const navigation = await cdp.send('Page.navigate', { url });
      if (navigation.errorText) throw new Error('Navigation failed for ' + r.id);
      const selector = JSON.stringify(expectedElement(url));
      const visible = `location.href === ${JSON.stringify(url)} &&
        !!document.querySelector(${selector})?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })`;
      for (let tries = 0; tries < 60 && !await cdp.eval(visible); tries++) await sleep(100);
      if (!await cdp.eval(visible)) throw new Error('Requested V2 state not visible: ' + r.id);
      await sleep(700);
      if (r.clickAfter) {
        await cdp.eval(r.clickAfter);
        await sleep(260);
        if (!await cdp.eval(`document.querySelector(${selector} + ' .v2-dx-pill--active')?.textContent.includes('社区')`)) {
          throw new Error('Museum community tab not active');
        }
      }

      const perVp = {};
      for (const vp of VIEWPORTS) {
        await cdp.setViewport(vp.w, vp.h);
        if (!await cdp.eval(visible)) throw new Error('V2 state lost: ' + r.id + ' at ' + vp.name);
        if (r.id === 'splash' && !await cdp.eval(CHECK_START)) {
          throw new Error('Start control hidden, offscreen or blocked at ' + vp.name);
        }
        const res = await cdp.eval(AUDIT_EXPR);
        const total =
          res.viewportClipped.length +
          res.textOverflow.length +
          res.containerOverflow.length +
          res.crushedVertical.length +
          res.nativeSelects.length +
          res.brokenImgs.length +
          (opts.allowEllipsis ? 0 : res.ellipsisCut.length);
        if (total > 0) perVp[vp.name] = res;
      }
      if (Object.keys(perVp).length > 0) report[r.id] = perVp;
    }

    const failedRoutes = Object.keys(report);
    const summary = {
      url: opts.url,
      scope: 'v2-direct-route-geometry',
      startControl: routes.some(r => r.id === 'splash') ? 'sampled hit-test, layout at rest' : 'not tested',
      checked: routes.map(r => ({ route: r.id, selector: expectedElement(opts.url + r.url) })),
      routesAudited: routes.length,
      routesFailed: failedRoutes.length,
      consoleErrors: cdp.errors,
      report,
    };

    if (opts.out) {
      fs.writeFileSync(opts.out, JSON.stringify(summary, null, 2));
    }

    console.log(
      `[V2 direct-route geometry] Audited ${routes.length} routes x ${VIEWPORTS.length} viewports -> ${failedRoutes.length} failing, ${cdp.errors.length} console errors`,
    );

    for (const [rid, vps] of Object.entries(report)) {
      const brief = Object.entries(vps)
        .map(([vn, d]) => {
          const parts = [];
          if (d.viewportClipped.length) parts.push(`clip=${d.viewportClipped.length}`);
          if (d.containerOverflow.length) parts.push(`cov=${d.containerOverflow.length}`);
          if (d.textOverflow.length) parts.push(`overflow=${d.textOverflow.length}`);
          if (d.crushedVertical.length) parts.push(`crush=${d.crushedVertical.length}`);
          if (d.nativeSelects.length) parts.push(`select=${d.nativeSelects.length}`);
          if (d.ellipsisCut.length) parts.push(`ellipsis=${d.ellipsisCut.length}`);
          if (d.brokenImgs.length) parts.push(`brokenImg=${d.brokenImgs.length}`);
          return `${vn}[${parts.join(',')}]`;
        })
        .join(' | ');
      console.log(`  FAIL ${rid}: ${brief}`);
    }

    if (cdp.errors.length > 0) {
      console.log('  CONSOLE ERRORS:');
      for (const err of cdp.errors.slice(0, 10)) console.log(`    - ${err}`);
    }

    if (failedRoutes.length > 0 || cdp.errors.length > 0) {
      process.exitCode = 1;
    } else {
      console.log('[V2 direct-route geometry] No geometry findings on selected fixtures');
    }
  } finally {
    try {
      ws?.close();
    } catch {
      // ignore
    }
    try {
      chrome?.kill('SIGTERM');
    } catch {
      // ignore
    }
    await sleep(180);
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
