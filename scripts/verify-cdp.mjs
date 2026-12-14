#!/usr/bin/env node
// Historical fixture probes. Direct scene changes and demo data are used.
// This output cannot establish uninterrupted play or authorize a release.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(process.cwd());
const DIST = path.join(ROOT, 'dist');
const SHOTS = path.join(ROOT, '.shots');
fs.mkdirSync(SHOTS, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.json': 'application/json',
};

function startServer() {
  return new Promise((resolve) => {
    const failed404 = [];
    const srv = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const full = path.join(DIST, rel);
      if (!full.startsWith(DIST) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        failed404.push(urlPath);
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const stat = fs.statSync(full);
      const ext = path.extname(full).toLowerCase();
      const ct = MIME[ext] || 'application/octet-stream';
      const range = req.headers.range;
      if (range) {
        const [sStr, eStr] = range.replace(/bytes=/, '').split('-');
        const start = parseInt(sStr, 10);
        const end = eStr ? parseInt(eStr, 10) : stat.size - 1;
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          'Content-Type': ct,
        });
        fs.createReadStream(full, { start, end }).pipe(res);
      } else {
        res.writeHead(200, { 'Content-Length': stat.size, 'Content-Type': ct, 'Accept-Ranges': 'bytes' });
        fs.createReadStream(full).pipe(res);
      }
    });
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      resolve({ srv, port, failed404 });
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForCdp(port, timeoutMs = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    for (const host of ['127.0.0.1', 'localhost']) {
      try {
        const res = await fetch(`http://${host}:${port}/json/list`);
        if (res.ok) {
          const list = await res.json();
          const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
          if (page) return page.webSocketDebuggerUrl;
        }
      } catch {}
    }
    await sleep(300);
  }
  throw new Error('Timed out waiting for Chrome CDP');
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let seq = 1;
    const pending = new Map();
    const events = [];
    ws.addEventListener('open', () => {
      const send = (method, params = {}) =>
        new Promise((res, rej) => {
          const id = seq++;
          pending.set(id, { res, rej, method });
          ws.send(JSON.stringify({ id, method, params }));
        });
      resolve({ ws, send, events });
    });
    ws.addEventListener('error', reject);
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.rej(new Error(`${p.method}: ${msg.error.message}`));
        else p.res(msg.result);
      } else if (msg.method) {
        events.push(msg);
      }
    });
  });
}

async function main() {
  const { srv, port, failed404 } = await startServer();
  const cdpPort = 9671;
  const userData = `/tmp/snjlw_cdp_${Date.now()}`;
  const chrome = spawn(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    [
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${userData}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=1440,900',
      '--disable-features=CalculateNativeWinOcclusion',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling',
      '--autoplay-policy=no-user-gesture-required',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  const report = { scope: 'legacy-fixtures', shots: [], checks: {}, consoleErrors: [], pageErrors: [], brokenImgs: [], failed404: [] };

  try {
    const wsUrl = await waitForCdp(cdpPort);
    const { ws, send } = await connectCdp(wsUrl);
    await sleep(1000);
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });

    // Wrap console.error & window errors BEFORE navigation
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        window.__ERRS__ = { console: [], page: [] };
        const origErr = console.error.bind(console);
        console.error = (...args) => { window.__ERRS__.console.push(args.map(a => String(a)).join(' ')); origErr(...args); };
        window.addEventListener('error', (e) => window.__ERRS__.page.push(e.message + ' @' + e.filename + ':' + e.lineno));
        window.addEventListener('unhandledrejection', (e) => window.__ERRS__.page.push('rejection: ' + String(e.reason)));
      `,
    });

    const evalJs = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + JSON.stringify(r.exceptionDetails.exception));
      return r.result?.value;
    };

    const waitImgs = async () => {
      await evalJs(`Promise.all(Array.from(document.querySelectorAll('img')).map(im => im.complete ? 1 : new Promise(r => { im.onload = r; im.onerror = r; setTimeout(r, 2500); })))`);
    };

    const shot = async (name, waitMs = 600) => {
      await sleep(waitMs);
      await waitImgs();
      const broken = await evalJs(`Array.from(document.querySelectorAll('img')).filter(i => i.complete && i.naturalWidth === 0).map(i => i.getAttribute('src'))`);
      if (broken && broken.length) report.brokenImgs.push({ name, broken });
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      const fp = path.join(SHOTS, name);
      fs.writeFileSync(fp, Buffer.from(data, 'base64'));
      report.shots.push(name);
      console.log(`[shot] ${name} (broken=${broken.length})`);
    };

    await send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
    await sleep(1600);

    // Check overflow at 1440x900
    report.checks.overflow1440 = await evalJs(`({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, sh: document.documentElement.scrollHeight, ch: document.documentElement.clientHeight })`);
    report.checks.videoSplash = await evalJs(`(() => { const v = document.querySelector('video'); return v ? { ready: v.readyState, w: v.videoWidth, h: v.videoHeight, paused: v.paused } : null; })()`);

    await shot('01_splash.png', 900);

    // Prologue
    await evalJs(`window.__SNJLW__.goScreen('prologue')`);
    await shot('02_prologue.png', 1000);
    report.checks.videoPrologue = await evalJs(`(() => { const v = document.querySelector('video'); return v ? { ready: v.readyState, w: v.videoWidth, h: v.videoHeight } : null; })()`);

    // Login (empty 3 slots first -> then demo populated)
    await evalJs(`window.__SNJLW__.goScreen('login')`);
    await shot('03_login.png', 500);

    // Server select
    await evalJs(`window.__SNJLW__.goScreen('server')`);
    await shot('04_server.png', 450);

    // Load Demo save directly & check world + maps
    await evalJs(`window.__SNJLW__.loadDemoNow()`);
    await sleep(1100);
    await evalJs(`window.__SNJLW__.gotoMap('home')`);
    await shot('07_world_home.png', 900);

    // Check Starter Select via fresh button check: temporarily go login -> click new -> server -> starter
    await evalJs(`window.__SNJLW__.showLoadingPreview(70)`);
    await shot('06_loading.png', 300);
    await evalJs(`window.__SNJLW__.showLoadingPreview(-1)`);

    // Route 11: test real movement + follower tracking + FPS!
    await evalJs(`window.__SNJLW__.gotoMap('route11')`);
    await sleep(900);
    const before = await evalJs(`window.__SNJLW__.stats()`);
    await evalJs(`window.__SNJLW__.moveTo(720, 410)`);
    await sleep(1600);
    const after = await evalJs(`window.__SNJLW__.stats()`);
    const dist = before.playerPos && after.playerPos
      ? Math.hypot(after.playerPos.x - before.playerPos.x, after.playerPos.y - before.playerPos.y)
      : 0;
    const followDist = after.playerPos && after.followerPos
      ? Math.hypot(after.playerPos.x - after.followerPos.x, after.playerPos.y - after.followerPos.y)
      : 999;
    report.checks.movement = { before: before.playerPos, after: after.playerPos, movedPx: Math.round(dist), followerDistPx: Math.round(followDist), fps: after.fps, wildCount: after.wildCount };
    await shot('08_world_route11.png', 300);

    // Shanbei town (lone pink car!)
    await evalJs(`window.__SNJLW__.gotoMap('shanbei')`);
    await shot('09_world_shanbei.png', 750);

    // Forest Gym (floating lotus!)
    await evalJs(`window.__SNJLW__.gotoMap('gym_forest')`);
    await shot('10_world_forest_gym.png', 750);

    // Route 15 Hot Spring soaking with yellow rubber ducky!
    await evalJs(`window.__SNJLW__.gotoMap('route15')`);
    await sleep(700);
    report.checks.hotSpringEntered = await evalJs(`window.__SNJLW__.enterHotSpring()`);
    await sleep(1800);
    await shot('11_world_route15_hotspring.png', 400);

    // Shenshou sanctuary
    await evalJs(`window.__SNJLW__.gotoMap('shenshou')`);
    await shot('11b_world_shenshou.png', 700);

    // Dialogue overlay
    await evalJs(`window.__SNJLW__.triggerSampleDialogue()`);
    await shot('12_dialogue.png', 900);

    // World Map Modal (check all 14 pin alignments!)
    await evalJs(`window.__SNJLW__.openModal('world_map')`);
    await shot('13_world_map.png', 600);

    // Party Modal (shiny 5-crown purple-flame 火爆兔!)
    await evalJs(`window.__SNJLW__.openModal('party')`);
    await shot('16_party.png', 600);

    // Pokedex Modal (2013 glowing radar!)
    await evalJs(`window.__SNJLW__.openModal('pokedex')`);
    await shot('17_pokedex.png', 600);

    // Home Workshop EV wheel
    await evalJs(`window.__SNJLW__.openModal('home', 'wheel')`);
    await shot('18_ev_wheel.png', 550);

    // Costume & Shop
    await evalJs(`window.__SNJLW__.openModal('shop', 'costume')`);
    await shot('19_costume.png', 550);

    // Battle Center (Tianji + Dream Tower roulette)
    await evalJs(`window.__SNJLW__.openModal('battle_center', 'tower')`);
    await shot('20_battle_center_tower.png', 550);

    // Museum Modal
    await evalJs(`window.__SNJLW__.openModal('museum')`);
    await shot('21_museum.png', 500);

    // Battle Stage: idle (dimmed shenshou + 夏鲁鲁 vs 紫火火爆兔 + 4 slanted skill cards + 4 hex buttons!)
    await evalJs(`window.__SNJLW__.startSampleBattle('xialulu', 45, false)`);
    await shot('14_battle_idle.png', 1600);

    // Click first skill card to verify real combat turn!
    const snapBefore = await evalJs(`window.__SNJLW__.stats().battleSnapshot`);
    await evalJs(`document.querySelector('.skill-card')?.click()`);
    await sleep(2400);
    const snapAfter = await evalJs(`window.__SNJLW__.stats().battleSnapshot`);
    report.checks.battleTurn = { before: snapBefore, after: snapAfter };

    // Force Low-HP injured crouch pose + sweat drops!
    await evalJs(`window.__SNJLW__.forceBattleLowHp()`);
    await shot('15_battle_lowhp.png', 500);
    await evalJs(`window.__SNJLW__.endBattle()`);

    // Mega Evolution H3 Cinema!
    await evalJs(`window.__SNJLW__.triggerSampleMega()`);
    await shot('22_mega_evo.png', 1200);
    await sleep(2200);
    await shot('22b_mega_evo_reveal.png', 400);

    // Also test Starter Select by navigating cleanly from login with empty slot 0
    await evalJs(`window.__SNJLW__.goScreen('login')`);
    await sleep(350);
    await shot('03b_login_with_demo.png', 300);
    await evalJs(`Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('新建角色'))?.click()`);
    await sleep(350);
    await evalJs(`Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('踏上趣丸岛'))?.click()`);
    await shot('05_starter.png', 550);

    // Check 1280x720 overflow
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await sleep(250);
    report.checks.overflow1280 = await evalJs(`({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, sh: document.documentElement.scrollHeight, ch: document.documentElement.clientHeight })`);

    const errs = await evalJs(`window.__ERRS__`);
    report.consoleErrors = errs.console;
    report.pageErrors = errs.page;
    report.failed404 = failed404;

    ws.close();
  } finally {
    chrome.kill('SIGTERM');
    srv.close();
    await sleep(700);
    try {
      fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {}
  }

  fs.writeFileSync(path.join(SHOTS, 'report.json'), JSON.stringify(report, null, 2));
  console.log('\n=== LEGACY FIXTURE DIAGNOSTICS ===');
  console.log(JSON.stringify(report, null, 2));

  const ok =
    report.consoleErrors.length === 0 &&
    report.pageErrors.length === 0 &&
    report.brokenImgs.length === 0 &&
    report.failed404.length === 0 &&
    report.checks.overflow1440.sw <= report.checks.overflow1440.cw &&
    report.checks.overflow1280.sw <= report.checks.overflow1280.cw;
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
