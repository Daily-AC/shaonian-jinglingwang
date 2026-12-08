#!/usr/bin/env node
/**
 * V3 Exhaustive Interactive Google Chrome CDP QA Suite — 《少年精灵王》
 * Serves `dist/` on temporary 127.0.0.1:4181, launches headless Google Chrome at 1280x720,
 * executes real end-to-end interactive assertions across all Phase 1 + Phase 2 V3 flows,
 * writes crisp PNGs + 4 labeled contact sheets + numeric report.json into `.shots/v3/`,
 * and strictly tears down server + Chrome in try/finally + signal handlers.
 *
 * Zero external Node dependencies (Node 22 built-in http + WebSocket).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, '.shots', 'v3');
const PORT = Number(process.env.V3_PORT || 4181);
const HOST = '127.0.0.1';
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

fs.mkdirSync(OUT, { recursive: true });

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
  '.mp3': 'audio/mpeg',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

const FORBIDDEN_META_RE =
  /重逢版|重逢号|重逢见面礼|回忆直通车|时光博物馆|7k7k|4399|停服|关服|老玩家|原版实证|原版铁律|原版特色|原版经典|量测校准|漏写描述|内容农场|狂按\s*F5|从\s*10\s*岁出发|本地已自动存档|备份\s*JSON/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let activeSrv = null;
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
  if (activeSrv) {
    await new Promise((res) => {
      try { activeSrv.close(() => res()); } catch { res(); }
      setTimeout(res, 700);
    });
  }
  activeSrv = null;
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

async function startServer() {
  const failed404 = [];
  const requestedUrls = new Set();
  const appEntry = path.join(ROOT, 'dist-server', 'server', 'app.js');

  if (fs.existsSync(appEntry)) {
    const mod = await import(pathToFileURL(appEntry).href);
    const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-v3-db-'));
    activeDbDir = dbDir;
    const app = mod.createAppServer({
      dbPath: path.join(dbDir, 'verify-v3.sqlite'),
      distDir: DIST,
      port: PORT,
      host: HOST,
      rateLimitMax: 500,
    });
    activeApp = app;
    await app.listen(PORT, HOST);
    return { srv: app.server, failed404, requestedUrls };
  }

  return await new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      requestedUrls.add(urlPath);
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
        const end = eStr ? Math.min(parseInt(eStr, 10), stat.size - 1) : stat.size - 1;
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          'Content-Type': ct,
        });
        fs.createReadStream(full, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          'Content-Length': stat.size,
          'Content-Type': ct,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-cache',
        });
        fs.createReadStream(full).pipe(res);
      }
    });
    srv.on('error', reject);
    srv.listen(PORT, HOST, () => {
      activeSrv = srv;
      resolve({ srv, failed404, requestedUrls });
    });
  });
}

async function launchChrome(url) {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-v3-cdp-'));
  activeUserDir = userDir;
  const proc = spawn(
    CHROME_BIN,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDir}`,
      '--window-size=1280,720',
      '--disable-gpu-sandbox',
      '--no-first-run',
      '--no-default-browser-check',
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
      url,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  activeProc = proc;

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
  if (!wsUrl) throw new Error('No page target found');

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

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = seq++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(fn);
  };

  return { proc, userDir, ws, send, on };
}

function buildContactSheets() {
  const py = `
import os
from PIL import Image, ImageDraw, ImageFont

OUT = ${JSON.stringify(OUT)}

def load_font(size):
    candidates = [
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
    ]
    for p in candidates:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()

def make_sheet(out_name, title, items, cols=3, tile_w=640, tile_h=360):
    pad = 16
    label_h = 34
    header_h = 54
    rows = (len(items) + cols - 1) // cols
    W = pad + cols * (tile_w + pad)
    H = header_h + pad + rows * (tile_h + label_h + pad)
    canvas = Image.new("RGB", (W, H), (24, 15, 10))
    draw = ImageDraw.Draw(canvas)
    f_title = load_font(26)
    f_label = load_font(17)
    f_miss = load_font(22)

    draw.rectangle([0, 0, W, header_h], fill=(58, 24, 8))
    draw.line([0, header_h - 1, W, header_h - 1], fill=(240, 184, 52), width=3)
    draw.text((20, 13), title, fill=(255, 236, 158), font=f_title)

    for idx, (fname, caption) in enumerate(items):
        r = idx // cols
        c = idx % cols
        x = pad + c * (tile_w + pad)
        y = header_h + pad + r * (tile_h + label_h + pad)
        draw.rectangle([x - 2, y - 2, x + tile_w + 2, y + tile_h + label_h + 2], fill=(214, 158, 48))
        draw.rectangle([x, y, x + tile_w, y + label_h], fill=(42, 18, 8))
        draw.text((x + 10, y + 6), f"{caption}  [{fname}]", fill=(255, 244, 200), font=f_label)
        fpath = os.path.join(OUT, fname)
        if os.path.exists(fpath):
            im = Image.open(fpath).convert("RGB")
            im.thumbnail((tile_w, tile_h), Image.Resampling.LANCZOS)
            bg = Image.new("RGB", (tile_w, tile_h), (12, 8, 6))
            ox = (tile_w - im.width) // 2
            oy = (tile_h - im.height) // 2
            bg.paste(im, (ox, oy))
            canvas.paste(bg, (x, y + label_h))
        else:
            draw.rectangle([x, y + label_h, x + tile_w, y + label_h + tile_h], fill=(80, 16, 16))
            draw.text((x + 24, y + label_h + tile_h // 2 - 12), f"MISSING: {fname}", fill=(255, 190, 190), font=f_miss)

    dest = os.path.join(OUT, out_name)
    canvas.save(dest, "JPEG", quality=88, optimize=True)
    print(f"Saved {dest} ({W}x{H}, {os.path.getsize(dest)//1024}KB)")

make_sheet(
    "sheet_v3_01_items_party_shop.jpg",
    "SHEET 01 — Bag, Potions, MegaCore, Shop Guard, Costume, Party Radar & Items, Pokedex 166",
    [
        ("08_bag_cream_grid.png", "08 Bag 4x3 Cream Grid"),
        ("09_bag_use_potion_toast.png", "09 Bag Potion Use + Bottom Toast"),
        ("10_bag_mega_core_no_deadend.png", "10 Bag Mega Core CTA"),
        ("11_shop_dot_cards.png", "11 Shop Dot Cards"),
        ("11b_shop_confirm_guard.png", "11b Shop >=10k Confirm Guard"),
        ("12_costume_blue_steel.png", "12 Costume Blue Steel"),
        ("13_party_radar_stats.png", "13 Party StatRadarChart"),
        ("14_party_items_3x4.png", "14 Party Items 3x4 Cream"),
        ("14b_party_items_evfruit.png", "14b Party EV Fruit 6-Stat"),
        ("15_pokedex_166.png", "15 Pokedex 166 + 美草鹿"),
    ],
    cols=3, tile_w=640, tile_h=360,
)

make_sheet(
    "sheet_v3_02_battle_victory_tactics.jpg",
    "SHEET 02 — Battle Pills, Drawer, Bench Heal, MasterBall, Victory, Learn-Skill, Defeat Tactics, Legend 3-Hex",
    [
        ("16_battle_idle_pills.png", "16 Battle Idle + Green Potion + 强/弱"),
        ("17_battle_items_drawer.png", "17 Battle Items Drawer (0 Overflow)"),
        ("18_battle_items_target_bench.png", "18 Bench Target Bar + PP Guard"),
        ("19_battle_masterball_confirm.png", "19 MasterBall Confirm Bubble"),
        ("20_battle_victory_exp.png", "20 Victory Card + EXP Bar"),
        ("21_battle_capture_masterball.png", "21 Capture MasterBall Purple"),
        ("22_battle_learn_skill_4slot.png", "22 Learn New Skill 4-Slot"),
        ("23_battle_defeat_tactics.png", "23 Defeat Tactics Analysis"),
        ("24_battle_legend_meicaolu_3hex.png", "24 Legend #339 美草鹿 3-Hex"),
    ],
    cols=3, tile_w=640, tile_h=360,
)

make_sheet(
    "sheet_v3_03_world_manor_hotspring.jpg",
    "SHEET 03 — Splash 2014 Cover, Server 0007/0008, Home HUD, Manor Summon, Route 15 Soak & Sign, Pickup & Settings",
    [
        ("01_splash_2014_cover.png", "01 Splash 2014 Cover"),
        ("02_server_0007_0008.png", "02 Server 0007/0008"),
        ("03_world_home_clean_hud.png", "03 Home Clean HUD + 趣丸历"),
        ("04_world_manor_summon.png", "04 Manor Map + Rune Circle"),
        ("05_modal_summon_circle.png", "05 Summon Circle Modal"),
        ("06_world_route15_soaking.png", "06 Route 15 Soaking + Duck + Monkey"),
        ("07_modal_hotspring_sign.png", "07 Hot Spring Sign (wood_spring)"),
        ("36_modal_pickup_toast.png", "36 Pickup Toast Bottom-Left"),
        ("37_modal_settings_v3.png", "37 Settings V3 Controls"),
    ],
    cols=3, tile_w=640, tile_h=360,
)

make_sheet(
    "sheet_v3_04_daily_loops_activities.jpg",
    "SHEET 04 — Hunt Feast, EV Allocator, Farm, Constellation, Quwan Times, Activities Hub, Daily/VIP, Hatch, Breed, Wheel, Hex Match3",
    [
        ("25_modal_hunt_feast.png", "25 Hunt Feast (2x8 Temp Box)"),
        ("26_modal_ev_allocator.png", "26 EV Allocator 255/510"),
        ("27_modal_farm_cook.png", "27 Manor Farm 3x3 Plots"),
        ("28_modal_constellation.png", "28 Constellation 10-Star SVG"),
        ("29a_quwan_times_p1.png", "29a Quwan Times Page 1"),
        ("29_modal_quwan_times_p1_p2.png", "29 Quwan Times Page 2 (扑抓)"),
        ("30_modal_activities_meicaolu.png", "30 Activities: 美草鹿"),
        ("30b_activities_dragon.png", "30b Activities: Dragon 7 Orbs"),
        ("30c_activities_weather.png", "30c Activities: Weather 9-Petal"),
        ("31_modal_daily_vip.png", "31 Daily Activity 0->100 + Chests"),
        ("31b_modal_vip_panel.png", "31b Honor VIP 1-9 Tab"),
        ("32_modal_hatchery.png", "32 Egg Hatchery"),
        ("33_modal_breed_meadow.png", "33 Breeding Meadow"),
        ("34_modal_ev_wheel_forest.png", "34 EV Wheel Forest"),
        ("35_modal_hex_match3.png", "35 Hex Match-3 (37-Cell)"),
    ],
    cols=3, tile_w=600, tile_h=338,
)
`;
  const r = spawnSync('python3', ['-c', py], { stdio: 'inherit' });
  if (r.status !== 0) {
    throw new Error(`Contact sheet generation failed with exit code ${r.status}`);
  }
}

async function main() {
  const report = {
    timestamp: new Date().toISOString(),
    port: PORT,
    viewport: '1280x720',
    assertions: {},
    failures: [],
    warnings: [],
    shots: [],
    globals: {
      consoleErrors: [],
      pageErrors: [],
      failed404: [],
      brokenImages: [],
      absoluteAssetUrls: [],
      backdropFilterHits: [],
      transitionAllRules: [],
      metaViolations: [],
      smallTextSummary: {},
    },
  };

  const assertCheck = (key, pass, detail) => {
    report.assertions[key] = { pass: Boolean(pass), detail };
    if (!pass) {
      report.failures.push({ key, detail });
      console.log(`  [FAIL] ${key}: ${JSON.stringify(detail)}`);
    } else {
      console.log(`  [PASS] ${key}`);
    }
  };

  const addWarning = (key, detail) => {
    report.warnings.push({ key, detail });
    console.log(`  [WARN] ${key}: ${JSON.stringify(detail)}`);
  };

  try {
    const { failed404, requestedUrls } = await startServer();
    const baseUrl = `http://${HOST}:${PORT}/`;
    const { send, on } = await launchChrome(baseUrl);

    on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') {
        const msg = p.args.map((a) => a.value ?? a.description ?? '').join(' ');
        report.globals.consoleErrors.push(msg);
      }
    });
    on('Runtime.exceptionThrown', (p) => {
      const msg = p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'exception';
      report.globals.pageErrors.push(msg);
    });

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    on('Network.requestWillBeSent', (p) => {
      if (p.request?.url) requestedUrls.add(p.request.url);
    });
    on('Network.responseReceived', (p) => {
      const st = p.response?.status ?? 0;
      const u = p.response?.url ?? '';
      if (st >= 400 && !u.endsWith('/favicon.ico') && !failed404.includes(u)) {
        failed404.push(u);
      }
    });
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const evalJs = async (expr) => {
      const r = await send('Runtime.evaluate', {
        expression: expr,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails) {
        throw new Error(`Eval error: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
      }
      return r.result?.value;
    };

    const waitReady = async () => {
      for (let i = 0; i < 60; i++) {
        const ok = await evalJs(`Boolean(window.__SNJLW__)`);
        if (ok) return;
        await sleep(120);
      }
      throw new Error('window.__SNJLW__ did not mount in time');
    };

    const waitImagesSettled = async (maxMs = 1500) => {
      const start = Date.now();
      while (Date.now() - start < maxMs) {
        const pending = await evalJs(`Array.from(document.querySelectorAll('img')).filter((i) => !i.complete).length`);
        if (pending === 0) break;
        await sleep(80);
      }
    };

    const snap = async (filename, { clipStage = true, waitMs = 260 } = {}) => {
      if (waitMs > 0) await sleep(waitMs);
      await waitImagesSettled(12000);
      const audit = await evalJs(`(() => {
        const imgs = Array.from(document.querySelectorAll('img'));
        const broken = imgs
          .filter((im) => im.complete && im.naturalWidth === 0)
          .map((im) => im.getAttribute('src'));
        const absSrcs = imgs
          .map((im) => im.getAttribute('src') || '')
          .filter((s) => s.startsWith('/assets/'));
        const stage = document.querySelector('.game-stage');
        const rect = stage ? stage.getBoundingClientRect() : null;
        const bfHits = [];
        if (stage) {
          for (const el of stage.querySelectorAll('*')) {
            const cs = getComputedStyle(el);
            const bf = cs.backdropFilter || cs.webkitBackdropFilter || '';
            if (bf && bf !== 'none') {
              bfHits.push({ tag: el.tagName, cls: (el.className || '').toString().slice(0, 60), bf });
            }
          }
        }
        return {
          imgCount: imgs.length,
          broken,
          absSrcs,
          bfHits: bfHits.slice(0, 8),
          text: (document.body.innerText || '').trim(),
          domNodes: document.querySelectorAll('*').length,
          rect: rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
        };
      })()`);

      for (const b of audit.broken) {
        report.globals.brokenImages.push({ screen: filename, src: b });
      }
      for (const a of audit.absSrcs) {
        report.globals.absoluteAssetUrls.push({ screen: filename, src: a });
      }
      if (audit.bfHits.length > 0) {
        report.globals.backdropFilterHits.push({ screen: filename, hits: audit.bfHits });
      }
      if (FORBIDDEN_META_RE.test(audit.text)) {
        const m = audit.text.match(FORBIDDEN_META_RE);
        report.globals.metaViolations.push({ screen: filename, hit: m?.[0] });
      }

      const params = { format: 'png' };
      if (clipStage && audit.rect && audit.rect.width > 100) {
        params.clip = {
          x: Math.max(0, audit.rect.x),
          y: Math.max(0, audit.rect.y),
          width: audit.rect.width,
          height: audit.rect.height,
          scale: 1,
        };
      }
      const { data } = await send('Page.captureScreenshot', params);
      fs.writeFileSync(path.join(OUT, filename), Buffer.from(data, 'base64'));
      report.shots.push(filename);
      return audit;
    };

    const auditContainerTruncations = async (selector = '[role="dialog"]') => {
      return evalJs(`(() => {
        const root = document.querySelector(${JSON.stringify(selector)});
        if (!root) return { found: false, truncated: [], literalEllipsis: [], horizontalOverflow: false };
        const truncated = [];
        const literalEllipsis = [];
        for (const el of root.querySelectorAll('*')) {
          if (el.children.length > 0) continue;
          const txt = (el.textContent || '').trim();
          if (!txt) continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const cs = getComputedStyle(el);
          const ovx = cs.overflowX;
          if ((ovx === 'hidden' || ovx === 'clip' || cs.textOverflow === 'ellipsis') && el.scrollWidth > el.clientWidth + 1) {
            truncated.push({ text: txt.slice(0, 40), scrollW: el.scrollWidth, clientW: el.clientWidth, cls: (el.className || '').toString().slice(0, 40) });
          }
          if (/\\.{3}|…/.test(txt) && txt.length <= 16 && !txt.includes('连接') && !txt.includes('加载')) {
            literalEllipsis.push(txt);
          }
        }
        return {
          found: true,
          truncated,
          literalEllipsis,
          horizontalOverflow: root.scrollWidth > root.clientWidth + 2,
          rootScrollW: root.scrollWidth,
          rootClientW: root.clientWidth,
        };
      })()`);
    };

    const clickBtnByText = async (substr, rootSel = 'body', exclude = null) => {
      return evalJs(`(() => {
        const root = document.querySelector(${JSON.stringify(rootSel)}) || document.body;
        const btns = Array.from(root.querySelectorAll('button, [role="button"]'));
        const b = btns.find((x) => {
          const r = x.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) return false;
          const t = (x.innerText || x.textContent || x.getAttribute('aria-label') || '').trim();
          if (!t.includes(${JSON.stringify(substr)})) return false;
          if (${JSON.stringify(exclude)} && t.includes(${JSON.stringify(exclude)})) return false;
          return true;
        });
        if (!b) return null;
        b.click();
        return (b.innerText || b.getAttribute('aria-label') || '').trim().slice(0, 60);
      })()`);
    };

    // Helper: ensure real server session exists and persist mutated demo save via PUT /api/save/1 -> reload through real Login -> Server -> World!
    const ensureVerifyAuth = async () => {
      return await evalJs(`(async () => {
        const me = await fetch('/api/auth/me', { credentials: 'same-origin' }).then((r) => r.json());
        if (me.authenticated && me.user) return me.user;
        const regRes = await fetch('/api/auth/register', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'verify_v3_trainer', password: 'Password123' }),
        });
        if (regRes.ok) {
          const data = await regRes.json();
          return data.user;
        }
        const loginRes = await fetch('/api/auth/login', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: 'verify_v3_trainer', password: 'Password123' }),
        });
        const lData = await loginRes.json();
        return lData.user;
      })()`);
    };

    const loadMutatedDemoSave = async (mutatorBody) => {
      const authUser = await ensureVerifyAuth();
      await evalJs(`window.__SNJLW__.loadDemoNow()`);
      await sleep(250);
      const res = await evalJs(`(async () => {
        const key = ${authUser?.id ? `'snjlw_save_v1:u_${authUser.id}'` : `'snjlw_save_v1'`};
        const raw = localStorage.getItem(key) || localStorage.getItem('snjlw_save_v1');
        if (!raw) return { ok: false, reason: 'no save in localStorage for ' + key };
        const store = JSON.parse(raw);
        const slot = store.slots[1];
        if (!slot) return { ok: false, reason: 'slot 1 missing' };
        const fn = (slot) => { ${mutatorBody} };
        const info = fn(slot);
        store.slots[1] = slot;
        localStorage.setItem(key, JSON.stringify(store));
        const putRes = await fetch('/api/save/1', {
          method: 'PUT',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ save: slot }),
        });
        if (!putRes.ok) {
          return { ok: false, reason: 'PUT /api/save/1 failed: ' + putRes.status + ' ' + await putRes.text() };
        }
        return { ok: true, info };
      })()`);
      if (!res?.ok) throw new Error(`loadMutatedDemoSave failed: ${JSON.stringify(res)}`);
      await send('Page.reload', { ignoreCache: true });
      await waitReady();
      await sleep(300);
      await evalJs(`window.__SNJLW__.goScreen('login')`);
      await sleep(300);
      // Select saved slot 1 (index 1, the demo slot) via its card button!
      const loginStep = await evalJs(`(() => {
        const cards = Array.from(document.querySelectorAll('[role="button"]')).filter((el) => el.getBoundingClientRect().height >= 80);
        const filled = cards[1] && cards[1].innerText.includes('进入冒险')
          ? cards[1]
          : cards.find((c) => /进入冒险/.test(c.innerText));
        if (!filled) return { foundCard: false, cardCount: cards.length };
        const enterBtn = Array.from(filled.querySelectorAll('button')).find((b) => b.innerText.includes('进入冒险'));
        if (enterBtn) {
          enterBtn.click();
          return { foundCard: true, clickedEnter: enterBtn.innerText.trim().slice(0, 40) };
        }
        filled.click();
        return { foundCard: true, clickedCard: filled.innerText.trim().slice(0, 40) };
      })()`);
      for (let i = 0; i < 20; i++) {
        const curScr = await evalJs(`window.__SNJLW__.stats().screen`);
        if (curScr === 'server') break;
        await sleep(120);
      }
      // On server screen -> click 进入服务器 or 快速进入!
      const scr2 = await evalJs(`window.__SNJLW__.stats().screen`);
      if (scr2 === 'server') {
        await evalJs(`(() => {
          const btns = Array.from(document.querySelectorAll('button'));
          const srv = btns.find((b) => b.innerText.includes('进入服务器') || b.innerText.includes('快速进入'));
          srv?.click();
        })()`);
        await sleep(1100);
      }
      for (let i = 0; i < 35; i++) {
        const st = await evalJs(`window.__SNJLW__.stats().screen`);
        if (st === 'world') break;
        await sleep(150);
      }
      const finalScr = await evalJs(`window.__SNJLW__.stats().screen`);
      if (finalScr !== 'world') {
        throw new Error(`Expected screen=world after mutated save reload, got ${finalScr} (loginStep=${JSON.stringify(loginStep)})`);
      }
      await sleep(300);
      return res.info;
    };

    await waitReady();
    await evalJs(`localStorage.clear()`);
    await send('Page.reload', { ignoreCache: true });
    await waitReady();
    await sleep(500);

    // Check stylesheet for `transition: all`
    const cssTransitionAll = await evalJs(`(() => {
      const hits = [];
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          for (const rule of Array.from(sheet.cssRules || [])) {
            const t = rule.cssText || '';
            if (/transition\\s*:[^;]*\\ball\\b/i.test(t)) {
              hits.push((rule.selectorText || '').slice(0, 60));
            }
          }
        } catch {}
      }
      return hits;
    })()`);
    report.globals.transitionAllRules = cssTransitionAll;
    assertCheck('css_zero_transition_all', cssTransitionAll.length === 0, { count: cssTransitionAll.length, hits: cssTransitionAll.slice(0, 10) });

    // =========================================================================
    // 1. 01_splash_2014_cover.png
    // =========================================================================
    console.log('\n=== 01 Splash 2014 Cover ===');
    const splashAudit = await snap('01_splash_2014_cover.png', { clipStage: false, waitMs: 450 });
    const splashCheck = await evalJs(`(() => {
      const text = document.body.innerText || '';
      const startBtn = document.querySelector('.start-ball-btn');
      const bubbles = ['收藏游戏', '桌面图标', '注册账号', '家长须知'].map((k) => ({ k, found: text.includes(k) }));
      const quals = ['高清', '普通', '流畅'].map((k) => ({ k, found: text.includes(k) }));
      const gearPolys = startBtn ? startBtn.querySelectorAll('svg path, svg polygon, svg rect').length : 0;
      const stageRect = document.querySelector('.game-stage')?.getBoundingClientRect();
      return {
        hasStartBtn: Boolean(startBtn),
        startText: startBtn?.innerText?.replace(/\\s+/g, ' ').trim() || '',
        gearSvgPrimitives: gearPolys,
        bubbles,
        quals,
        headers: document.querySelectorAll('header').length,
        footers: document.querySelectorAll('footer').length,
        stageRect: stageRect ? { w: Math.round(stageRect.width), h: Math.round(stageRect.height) } : null,
      };
    })()`);
    assertCheck(
      '01_splash_2014_cover',
      splashCheck.hasStartBtn &&
        splashCheck.startText.includes('开始') &&
        splashCheck.startText.includes('START') &&
        splashCheck.bubbles.every((b) => b.found) &&
        splashCheck.quals.every((q) => q.found) &&
        splashCheck.headers === 0 &&
        splashCheck.footers === 0,
      splashCheck,
    );

    // =========================================================================
    // 2. 02_server_0007_0008.png (via real LoginScreen register + slot flow)
    // =========================================================================
    console.log('=== 02 Login Gate & Server 0007/0008 ===');
    await evalJs(`document.querySelector('.start-ball-btn')?.click()`);
    await sleep(360);
    await snap('02a_login_gate.png', { waitMs: 200 });
    const loginGateBox = await evalJs(`(() => {
      const panel = document.querySelector('.game-stage .flash-panel');
      if (!panel) return null;
      return { h: Math.round(panel.offsetHeight), w: Math.round(panel.offsetWidth), overflowY: panel.scrollHeight > panel.clientHeight + 2 };
    })()`);

    // Register via real UI on LoginScreen
    await clickBtnByText('注册新账号', 'body');
    await sleep(180);
    await evalJs(`(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      const u = document.querySelector('input[name="username"]');
      const p = document.querySelector('input[name="password"]');
      const c = document.querySelector('input[name="confirmPassword"]');
      if (u) { setter.call(u, 'verify_v3_trainer'); u.dispatchEvent(new Event('input', { bubbles: true })); }
      if (p) { setter.call(p, 'Password123'); p.dispatchEvent(new Event('input', { bubbles: true })); }
      if (c) { setter.call(c, 'Password123'); c.dispatchEvent(new Event('input', { bubbles: true })); }
    })()`);
    await sleep(120);
    await evalJs(`document.querySelector('button[aria-label="确认注册"]')?.click()`);
    for (let i = 0; i < 25; i++) {
      const ok = await evalJs(`Boolean(window.__SNJLW__.stats().authUser)`);
      if (ok) break;
      await sleep(120);
    }
    await sleep(260);
    await snap('02b_login_slots.png', { waitMs: 200 });
    const loginSlotsBox = await evalJs(`(() => {
      const panel = document.querySelector('.game-stage .flash-panel');
      if (!panel) return null;
      return { h: Math.round(panel.offsetHeight), w: Math.round(panel.offsetWidth), overflowY: panel.scrollHeight > panel.clientHeight + 2 };
    })()`);

    await evalJs(`Array.from(document.querySelectorAll('button')).find((b) => b.innerText.includes('创建新角色'))?.click()`);
    await sleep(360);
    const serverSnap = await snap('02_server_0007_0008.png', { waitMs: 260 });
    const loginGateOk = Boolean(loginGateBox && loginGateBox.h <= 520 && !loginGateBox.overflowY);
    const loginSlotsOk = Boolean(loginSlotsBox && loginSlotsBox.h <= 520 && !loginSlotsBox.overflowY);
    assertCheck(
      '02_server_0007_0008',
      loginGateOk &&
        loginSlotsOk &&
        serverSnap.text.includes('0007') &&
        serverSnap.text.includes('嫩叶鹿') &&
        serverSnap.text.includes('0008') &&
        serverSnap.text.includes('花冠鹿'),
      {
        loginGateBox,
        loginSlotsBox,
        has0007: serverSnap.text.includes('0007') && serverSnap.text.includes('嫩叶鹿'),
        has0008: serverSnap.text.includes('0008') && serverSnap.text.includes('花冠鹿'),
      },
    );

    // =========================================================================
    // 3. 03_world_home_clean_hud.png
    // =========================================================================
    console.log('=== 03 World Home Clean HUD ===');
    await evalJs(`window.__SNJLW__.loadDemoNow()`);
    await sleep(450);
    await evalJs(`window.__SNJLW__.gotoMap('home')`);
    await sleep(600);
    const homeSnap = await snap('03_world_home_clean_hud.png', { waitMs: 350 });
    const homeHudCheck = await evalJs(`(() => {
      const text = document.body.innerText || '';
      const stage = document.querySelector('.game-stage');
      const sr = stage?.getBoundingClientRect() || { left: 0, top: 0, width: 1280, height: 720 };
      // Exact right home workshop dock (aria-label="小屋进阶培养入口")
      const dockEl = document.querySelector('[aria-label="小屋进阶培养入口"]');
      const rightDockImgs = dockEl
        ? Array.from(dockEl.querySelectorAll('img')).map((im) => {
            const src = im.getAttribute('src') || '';
            return { file: src.split('/').pop(), src, alt: im.alt };
          })
        : [];
      const files = rightDockImgs.map((x) => x.file);
      const dupes = files.filter((f, i) => files.indexOf(f) !== i);
      // Also check ALL top-right HUD button icons (top bar + home dock together)
      const allRightHudImgs = Array.from(document.querySelectorAll('.game-stage img[src*="/ui/"]'))
        .filter((im) => {
          const r = im.getBoundingClientRect();
          return r.width >= 14 && (r.left - sr.left) > sr.width * 0.5 && (r.top - sr.top) < 220;
        })
        .map((im) => ({ file: (im.getAttribute('src') || '').split('/').pop(), alt: im.alt, title: im.closest('button')?.title || im.closest('button')?.innerText?.trim() || '' }));
      const allRightFiles = allRightHudImgs.map((x) => x.file);
      const allRightDupes = [...new Set(allRightFiles.filter((f, i) => allRightFiles.indexOf(f) !== i))];
      const hasQuwanDate = /趣丸历\\s*214年\\d+月\\d+日/.test(text);
      const hasCp = text.includes('战力');
      const hasVip = /VIP\\s*\\d/.test(text);
      const leftShortcuts = ['活跃', '趣丸时报', '活动大厅', '邮箱'].map((k) => ({ k, found: text.includes(k) }));
      const hasExitPlaque =
        /出门\\s*→\\s*精灵庄园/.test(text) ||
        text.includes('精灵庄园') ||
        Boolean(document.querySelector('[aria-label*="精灵庄园"]'));
      return { hasQuwanDate, hasCp, hasVip, leftShortcuts, dockFound: Boolean(dockEl), rightDockImgs, duplicateRightDockIcons: [...new Set(dupes)], allRightHudImgs, allRightDupes, hasExitPlaque };
    })()`);
    assertCheck(
      '03_world_home_clean_hud',
      homeHudCheck.hasQuwanDate &&
        homeHudCheck.hasCp &&
        homeHudCheck.hasVip &&
        homeHudCheck.leftShortcuts.every((x) => x.found) &&
        homeHudCheck.duplicateRightDockIcons.length === 0 &&
        homeHudCheck.rightDockImgs.length > 0,
      homeHudCheck,
    );

    // =========================================================================
    // 4. 04_world_manor_summon.png
    // =========================================================================
    console.log('=== 04 World Manor Summon ===');
    await evalJs(`window.__SNJLW__.gotoMap('manor')`);
    await sleep(750);
    const manorSnap = await snap('04_world_manor_summon.png', { waitMs: 350 });
    const manorCheck = await evalJs(`({
      mapId: window.__SNJLW__.stats().mapId,
      mapManorRequested: true,
      hasFreePetText: (document.body.innerText || '').includes('今日免费宠'),
      canvasSize: (() => { const c = document.querySelector('canvas'); return c ? { w: c.width, h: c.height } : null; })(),
    })`);
    const manorImgLoaded = [...requestedUrls].some((u) => u.includes('map_manor.jpg')) && !failed404.some((u) => u.includes('map_manor.jpg'));
    assertCheck('04_world_manor_summon', manorCheck.mapId === 'manor' && manorImgLoaded, { ...manorCheck, manorImgLoaded });

    // =========================================================================
    // 5. 05_modal_summon_circle.png
    // =========================================================================
    console.log('=== 05 Modal Summon Circle ===');
    await evalJs(`window.__SNJLW__.openModal('summon_circle')`);
    await sleep(420);
    const summonSnap = await snap('05_modal_summon_circle.png', { waitMs: 260 });
    const summonCheck = await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const t = dlg?.innerText || document.body.innerText || '';
      return {
        hasContract: t.includes('契约'),
        hasAbandon: t.includes('放弃'),
        hasExpand: t.includes('扩建') && t.includes('200') && (t.includes('+15') || t.includes('15')),
        statRows: dlg ? dlg.querySelectorAll('.sn-gold-stat-row, [class*="gold-stat"]').length : 0,
        crowns: dlg ? dlg.querySelectorAll('img[src*="crown"], svg').length : 0,
        brokenImgs: dlg ? Array.from(dlg.querySelectorAll('img')).filter((i) => i.naturalWidth === 0).map((i) => i.src) : [],
      };
    })()`);
    assertCheck('05_modal_summon_circle', summonCheck.hasContract && summonCheck.hasAbandon && summonCheck.hasExpand && summonCheck.brokenImgs.length === 0, summonCheck);
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(150);

    // =========================================================================
    // 6. 06_world_route15_soaking.png
    // =========================================================================
    console.log('=== 06 World Route 15 Soaking ===');
    await evalJs(`window.__SNJLW__.gotoMap('route15')`);
    await sleep(650);
    await evalJs(`window.__SNJLW__.startHotSpringSoak('fast30s')`);
    await sleep(1100);
    // Poll briefly for clickable monkey gift orb button
    for (let i = 0; i < 15; i++) {
      const hasOrb = await evalJs(`Boolean(Array.from(document.querySelectorAll('.game-stage button')).find((b) => /礼物|小猴|接住|温泉蛋|寿桃|珍珠/.test((b.getAttribute('aria-label') || b.title || b.innerText || ''))))`);
      if (hasOrb) break;
      await sleep(250);
    }
    const r15Snap = await snap('06_world_route15_soaking.png', { waitMs: 250 });
    const r15Check = await evalJs(`(() => {
      const text = document.body.innerText || '';
      const stage = document.querySelector('.game-stage');
      const sr = stage?.getBoundingClientRect() || { left: 0, top: 0, width: 1280, height: 720 };
      const goBtn = Array.from(document.querySelectorAll('button')).find((b) => b.innerText.includes('GO 剧情'));
      const goRect = goBtn ? goBtn.getBoundingClientRect() : null;
      // Route 15 chunlei portal is at canvas world coords (855, 245) or DOM portal button
      const portalBtn = Array.from(document.querySelectorAll('button')).find((b) => b.innerText.includes('春雷市'));
      const portalRect = portalBtn ? portalBtn.getBoundingClientRect() : null;
      const svgRings = stage ? stage.querySelectorAll('svg circle').length : 0;
      const orbBtns = Array.from(document.querySelectorAll('.game-stage button')).filter((b) => /礼物|小猴|接住|蛋|桃/.test(b.getAttribute('aria-label') || b.title || b.innerText || ''));
      // Check canvas coordinate overlap: world is 960x540 scaled to stageRect
      const sx = sr.width / 960;
      const sy = sr.height / 540;
      const portalPx = { x: sr.left + 855 * sx, y: sr.top + 245 * sy };
      const overlapsGo = goRect
        ? (portalPx.x >= goRect.left - 36 && portalPx.x <= goRect.right + 36 && portalPx.y >= goRect.top - 26 && portalPx.y <= goRect.bottom + 26)
        : false;
      return {
        soakState: window.__SNJLW__.stats().hotSpringSoak,
        hasBubbleDom: text.includes('爽死了，我想整天待这里！'),
        svgCircleCount: svgRings,
        monkeyOrbCount: orbBtns.length,
        orbInfo: orbBtns.map((b) => ({ aria: b.getAttribute('aria-label'), title: b.title, rect: b.getBoundingClientRect() })),
        goRect: goRect ? { l: Math.round(goRect.left - sr.left), t: Math.round(goRect.top - sr.top), r: Math.round(goRect.right - sr.left), b: Math.round(goRect.bottom - sr.top) } : null,
        portalEstStage: { x: Math.round(portalPx.x - sr.left), y: Math.round(portalPx.y - sr.top) },
        portalDomFound: Boolean(portalRect),
        portalOverlapsGo: overlapsGo,
      };
    })()`);
    const duckLoaded = [...requestedUrls].some((u) => u.includes('yellow_duck.png')) && !failed404.some((u) => u.includes('yellow_duck.png'));
    const monkeyLoaded = [...requestedUrls].some((u) => u.includes('spring_monkey.png')) && !failed404.some((u) => u.includes('spring_monkey.png'));
    assertCheck(
      '06_world_route15_soaking',
      Boolean(r15Check.soakState?.active) && !r15Check.portalOverlapsGo && duckLoaded && monkeyLoaded && r15Check.svgCircleCount > 0,
      { ...r15Check, duckLoaded, monkeyLoaded },
    );

    // =========================================================================
    // 7. 07_modal_hotspring_sign.png
    // =========================================================================
    console.log('=== 07 Modal HotSpring Sign ===');
    await evalJs(`window.__SNJLW__.openModal('hotspring_sign')`);
    await sleep(380);
    const hsSignSnap = await snap('07_modal_hotspring_sign.png', { waitMs: 250 });
    const hsWoodLoaded = [...requestedUrls].some((u) => u.includes('bg_hotspring_wood.jpg')) && !failed404.some((u) => u.includes('bg_hotspring_wood.jpg'));
    const hsCheck = {
      hasMonthlyRemaining: hsSignSnap.text.includes('本月剩余'),
      hasSpeedToggle: hsSignSnap.text.includes('30') || hsSignSnap.text.includes('速泡'),
      hasRedEgg: hsSignSnap.text.includes('红心温泉蛋') || hsSignSnap.text.includes('红'),
      hasWhiteEgg: hsSignSnap.text.includes('白玉温泉蛋') || hsSignSnap.text.includes('白'),
      hsWoodLoaded,
    };
    assertCheck('07_modal_hotspring_sign', hsCheck.hasMonthlyRemaining && hsCheck.hasSpeedToggle && hsCheck.hasRedEgg && hsCheck.hasWhiteEgg && hsWoodLoaded, hsCheck);
    await evalJs(`window.__SNJLW__.cancelHotSpringSoak(); window.__SNJLW__.closeModal();`);
    await sleep(200);

    // =========================================================================
    // 8, 9, 10. BAG MODAL (with mutated demo save: full HP, injured, 0 HP fainted!)
    // =========================================================================
    console.log('=== 08-10 Bag Modal (Cream Grid, Potion Use + Toast, Mega Core) ===');
    const bagSetup = await loadMutatedDemoSave(`
      // party[0] huobaotu: leave FULL HP
      // party[1] kelebing: injured (~50 HP)
      slot.party[1].hp = 45;
      // party[2] mandouxiongmao: fainted (0 HP)
      slot.party[2].hp = 0;
      // party[3] huaguanlu: also injured (for later battle bench test!)
      slot.party[3].hp = 40;
      slot.items.potion_mid = 12;
      slot.items.mega_core = 3;
      slot.items.pp_elixir = 8;
      slot.items.ball_master = 3;
      slot.items.ev_fruit = 10;
      slot.pearls = 120000;
      return slot.party.map((p) => ({ id: p.speciesId, lv: p.level, hp: p.hp }));
    `);
    await evalJs(`window.__SNJLW__.openModal('shop', 'bag')`);
    await sleep(420);
    const bagSnap = await snap('08_bag_cream_grid.png', { waitMs: 250 });
    const bagAudit = await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const itemImgs = dlg ? Array.from(dlg.querySelectorAll('img[src*="/items/"]')) : [];
      const broken = itemImgs.filter((i) => i.naturalWidth === 0).map((i) => i.getAttribute('src'));
      const t = dlg?.innerText || '';
      const grids = dlg ? Array.from(dlg.querySelectorAll('*')).filter((e) => {
        const cols = (getComputedStyle(e).gridTemplateColumns || '').split(/\\s+/).filter(Boolean).length;
        return cols === 4 && e.children.length === 12;
      }) : [];
      return {
        itemImgCount: itemImgs.length,
        has4x3Grid: grids.length > 0,
        broken,
        defaultSelectedIsBattleOnly: t.includes('仅限战斗中使用'),
        hasBatchControlsOnInitial: t.includes('×1') && t.includes('×5') && t.includes('补满'),
      };
    })()`);
    const bagTrunc = await auditContainerTruncations('[role="dialog"]');
    await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const pm = Array.from(dlg.querySelectorAll('button')).find((b) => b.querySelector('img[src*="potion_mid"]'));
      pm?.click();
    })()`);
    await sleep(160);
    const hasBatchOnPotion = await evalJs(`(() => {
      const t = document.querySelector('[role="dialog"]')?.innerText || '';
      return t.includes('×1') && t.includes('×5') && t.includes('补满');
    })()`);
    assertCheck(
      '08_bag_cream_grid',
      bagAudit.itemImgCount >= 12 && bagAudit.has4x3Grid && bagAudit.broken.length === 0 && hasBatchOnPotion && bagTrunc.truncated.length === 0 && bagTrunc.literalEllipsis.length === 0,
      { bagAudit, hasBatchOnPotion, bagTrunc, bagSetup },
    );

    // 9. Click potion_mid -> inspect target strip -> click injured pet -> check .sn-toast bottom y!
    await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const btns = Array.from(dlg.querySelectorAll('button'));
      // Switch to 药水/全部 if potion_mid isn't visible
      let pm = btns.find((b) => b.innerText.includes('中级药水') || b.innerText.includes('中级体力') || b.querySelector('img[src*="potion_mid"]'));
      if (!pm) {
        const medTab = btns.find((b) => /药水|恢复|全部/.test(b.innerText));
        medTab?.click();
      }
    })()`);
    await sleep(220);
    await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const btns = Array.from(dlg.querySelectorAll('button'));
      const pm = btns.find((b) => b.querySelector('img[src*="potion_mid"]') || b.innerText.includes('中级药水') || b.innerText.includes('中效'));
      pm?.click();
    })()`);
    await sleep(280);
    const bagTargetBefore = await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const t = dlg?.innerText || '';
      const numericHps = (t.match(/\\d+\\s*\\/\\s*\\d+/g) || []);
      return {
        numericHpCount: numericHps.length,
        sampleHps: numericHps.slice(0, 8),
        hasNeedHealMachine: t.includes('需治疗仪'),
        hasFullHp: t.includes('已满血'),
      };
    })()`);
    // Click injured kelebing (45 / ...) inside target strip!
    const healedClick = await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const btns = Array.from(dlg.querySelectorAll('button'));
      const target = btns.find((b) => /45\\s*\\//.test(b.innerText) || (b.innerText.includes('可乐冰') && !b.disabled));
      if (!target) return null;
      const before = target.innerText.replace(/\\s+/g, ' ').trim();
      target.click();
      return before;
    })()`);
    await sleep(180);
    const toastCheck = await evalJs(`(() => {
      const stage = document.querySelector('.game-stage');
      const sr = stage?.getBoundingClientRect() || { top: 0, height: 720 };
      const toast = document.querySelector('.sn-toast');
      const tr = toast ? toast.getBoundingClientRect() : null;
      const dlg = document.querySelector('[role="dialog"]');
      const afterText = dlg?.innerText || '';
      return {
        toastFound: Boolean(toast),
        toastText: toast?.innerText?.trim() || null,
        toastYInStage: tr ? Math.round(tr.top - sr.top) : null,
        toastBottomInStage: tr ? Math.round(tr.bottom - sr.top) : null,
        toastAtBottom: tr ? (tr.top - sr.top) > 500 : false,
        toastClearOfCrown: tr ? (tr.top - sr.top) >= 140 : true,
        healedNoLonger45: !/45\\s*\\//.test(afterText),
        hasFloatingDelta: /\\+\\d+/.test(afterText) || Boolean(toast),
      };
    })()`);
    await snap('09_bag_use_potion_toast.png', { waitMs: 80 });
    assertCheck(
      '09_bag_use_potion_toast',
      bagTargetBefore.numericHpCount >= 3 &&
        bagTargetBefore.hasNeedHealMachine &&
        bagTargetBefore.hasFullHp &&
        Boolean(healedClick) &&
        toastCheck.healedNoLonger45 &&
        (!toastCheck.toastFound || toastCheck.toastAtBottom),
      { bagTargetBefore, healedClick, toastCheck },
    );

    // 10. Click mega_core -> verify direct `前往精灵背包超进化 →` CTA!
    let megaFound = false;
    for (const tabName of ['特殊与蛋', '经验培育', '全部']) {
      await clickBtnByText(tabName, '[role="dialog"]');
      await sleep(180);
      megaFound = await evalJs(`(() => {
        const dlg = document.querySelector('[role="dialog"]');
        const m = Array.from(dlg.querySelectorAll('button')).find((b) => b.querySelector('img[src*="mega_core"]') || b.innerText.includes('超进化晶核'));
        if (m) { m.click(); return true; }
        return false;
      })()`);
      if (megaFound) break;
      const wentNext = await evalJs(`(() => {
        const dlg = document.querySelector('[role="dialog"]');
        const nb = Array.from(dlg.querySelectorAll('button')).find((b) => !b.disabled && /^([>›▶]|下一页)$/.test(b.innerText.trim()));
        if (nb) { nb.click(); return true; }
        return false;
      })()`);
      if (wentNext) {
        await sleep(180);
        megaFound = await evalJs(`(() => {
          const dlg = document.querySelector('[role="dialog"]');
          const m = Array.from(dlg.querySelectorAll('button')).find((b) => b.querySelector('img[src*="mega_core"]') || b.innerText.includes('超进化晶核'));
          if (m) { m.click(); return true; }
          return false;
        })()`);
        if (megaFound) break;
      }
    }
    await sleep(260);
    const megaSnap = await snap('10_bag_mega_core_no_deadend.png', { waitMs: 200 });
    assertCheck(
      '10_bag_mega_core_no_deadend',
      megaFound && megaSnap.text.includes('前往精灵背包超进化'),
      { megaFound, hasCta: megaSnap.text.includes('前往精灵背包超进化') },
    );
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(150);

    // =========================================================================
    // 11. 11_shop_dot_cards.png & 11b_shop_confirm_guard.png
    // =========================================================================
    console.log('=== 11 Shop Dot Cards & >=10k Confirm Guard ===');
    await evalJs(`window.__SNJLW__.openModal('shop', 'shop')`);
    await sleep(400);
    const shopSnap = await snap('11_shop_dot_cards.png', { waitMs: 260 });
    const shopCheck = await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const itemImgs = dlg ? Array.from(dlg.querySelectorAll('img[src*="/items/"]')) : [];
      const broken = itemImgs.filter((i) => i.naturalWidth === 0).map((i) => i.getAttribute('src'));
      const dotCards = dlg ? dlg.querySelectorAll('[class*="dot-card"], [class*="shop-dot"]').length : 0;
      const radialCount = dlg ? Array.from(dlg.querySelectorAll('*')).filter((e) => (getComputedStyle(e).backgroundImage || '').includes('radial-gradient')).length : 0;
      return { itemImgCount: itemImgs.length, broken, dotCards, radialCount };
    })()`);
    const shopTrunc = await auditContainerTruncations('[role="dialog"]');
    assertCheck('11_shop_dot_cards', shopCheck.itemImgCount >= 4 && shopCheck.broken.length === 0 && (shopCheck.dotCards > 0 || shopCheck.radialCount > 0), { shopCheck, shopTrunc });

    // Click ×5 on an affordable expensive item (>= 10,000 pearls total!)
    // Switch to 培育与特产 where 大甜甜圈 (4,200 × 5 = 21,000) / 超进化晶核 (22,000 × 5 = 110,000) live!
    const pearlsBeforeGuard = await evalJs(`window.__SNJLW__.stats().pearls`);
    await clickBtnByText('培育与特产', '[role="dialog"]');
    await sleep(260);
    const guardTrig = await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const cards = Array.from(dlg.querySelectorAll('div, article, section')).filter((el) => {
        const t = el.innerText || '';
        return /大甜甜圈|品质胶囊|超进化晶核|个体修炼石|大师精灵球/.test(t) && el.getBoundingClientRect().width < 400 && el.getBoundingClientRect().height < 260;
      });
      cards.sort((a, b) => a.innerText.length - b.innerText.length);
      for (const card of cards) {
        const x5 = Array.from(card.querySelectorAll('button')).find((b) => !b.disabled && b.innerText.trim() === '×5');
        if (x5) {
          x5.click();
          return { mode: 'card-x5', card: card.innerText.replace(/\\s+/g, ' ').slice(0, 80) };
        }
      }
      return { mode: 'none', cardCount: cards.length, sample: cards[0]?.innerText?.replace(/\\s+/g, ' ').slice(0, 80) || null };
    })()`);
    await sleep(260);
    const shopGuardSnap = await snap('11b_shop_confirm_guard.png', { waitMs: 220 });
    const pearlsAfterGuard = await evalJs(`window.__SNJLW__.stats().pearls`);
    const hasConfirmGuard = /确认购买|确认花费|确认支付|确认/.test(shopGuardSnap.text) && shopGuardSnap.text.includes('取消') && pearlsBeforeGuard === pearlsAfterGuard;
    assertCheck('11b_shop_confirm_guard', hasConfirmGuard, { guardTrig, pearlsBeforeGuard, pearlsAfterGuard, hasConfirmText: /确认/.test(shopGuardSnap.text) });
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(150);

    // =========================================================================
    // 12. 12_costume_blue_steel.png
    // =========================================================================
    console.log('=== 12 Costume Blue Steel ===');
    await evalJs(`window.__SNJLW__.openModal('shop', 'costume')`);
    await sleep(420);
    const costumeSnap = await snap('12_costume_blue_steel.png', { waitMs: 250 });
    const costumeCheck = await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const cls = dlg ? (dlg.className + ' ' + (dlg.parentElement?.className || '')) : '';
      const hasBlueSteel = /blue.steel|blue_steel/i.test(cls) || Boolean(document.querySelector('[class*="blue-steel"], [class*="blue_steel"]'));
      const fullImgs = dlg ? Array.from(dlg.querySelectorAll('img')).filter((i) => i.naturalWidth > 0 && /player|costume|cute_duck|cool_guy|sprite_knight|starter/.test(i.getAttribute('src') || '')).length : 0;
      return { hasBlueSteel, fullImgs, cls: cls.slice(0, 120) };
    })()`);
    assertCheck('12_costume_blue_steel', costumeCheck.hasBlueSteel && costumeCheck.fullImgs >= 1, costumeCheck);
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(150);

    // =========================================================================
    // 13, 14, 14b. PARTY MODAL (Radar Stats, 3x4 Items, EV Fruit 6-stat)
    // =========================================================================
    console.log('=== 13-14b Party Modal (Radar + 3x4 Items + EV Fruit) ===');
    await evalJs(`window.__SNJLW__.openModal('party')`);
    await sleep(380);
    await clickBtnByText('精灵能力', '[role="dialog"]');
    await sleep(340);
    const partyStatsSnap = await snap('13_party_radar_stats.png', { waitMs: 220 });
    const radarCheck = await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const t = dlg?.innerText || '';
      const svgs = dlg ? Array.from(dlg.querySelectorAll('svg')) : [];
      const radarSvg = svgs.find((s) => s.querySelectorAll('polygon').length >= 2 && s.getBoundingClientRect().width >= 140);
      return {
        hasRadarSvg: Boolean(radarSvg),
        radarPolygons: radarSvg ? radarSvg.querySelectorAll('polygon').length : 0,
        radarSize: radarSvg ? Math.round(radarSvg.getBoundingClientRect().width) : 0,
        hasEv255: /\\/\\s*255/.test(t),
        hasEvFormula: t.includes('5 努力 = 1 能力') || t.includes('5努力=1能力') || (t.includes('5 努力') && t.includes('1 能力')),
      };
    })()`);
    assertCheck('13_party_radar_stats', radarCheck.hasRadarSvg && radarCheck.hasEv255 && radarCheck.hasEvFormula, radarCheck);

    // 14. Switch to 精灵道具
    await clickBtnByText('精灵道具', '[role="dialog"]');
    await sleep(340);
    const partyItemsSnap = await snap('14_party_items_3x4.png', { waitMs: 220 });
    const partyItemsCheck = await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const t = dlg?.innerText || '';
      const itemImgs = dlg ? Array.from(dlg.querySelectorAll('img[src*="/items/"]')) : [];
      const hasStatusCureImg = itemImgs.some((i) => (i.getAttribute('src') || '').includes('status_cure'));
      const hasStatusCureText = t.includes('异常状态') || t.includes('万能药') || t.includes('净化药');
      const hasTruncSmallDonut = /小甜\\.{2,}|小甜…|中甜\\.{2,}|大甜\\.{2,}/.test(t);
      const creamSlots = dlg ? dlg.querySelectorAll('.sn-cream-slot, [class*="cream-slot"], [data-slot-idx]').length : 0;
      return {
        itemImgCount: itemImgs.length,
        creamSlots,
        statusCureHidden: !hasStatusCureImg,
        hasStatusCureText,
        hasTruncSmallDonut,
      };
    })()`);
    const partyItemsTrunc = await auditContainerTruncations('[role="dialog"]');
    assertCheck(
      '14_party_items_3x4',
      partyItemsCheck.itemImgCount >= 6 &&
        partyItemsCheck.statusCureHidden &&
        !partyItemsCheck.hasTruncSmallDonut &&
        partyItemsTrunc.truncated.length === 0 &&
        partyItemsTrunc.literalEllipsis.length === 0,
      { partyItemsCheck, partyItemsTrunc },
    );

    // 14b. Click ev_fruit (may be on page 2!)
    let evClicked = await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const b = Array.from(dlg.querySelectorAll('button')).find((x) => x.querySelector('img[src*="ev_fruit"]') || x.innerText.includes('努力果'));
      if (b) { b.click(); return true; }
      return false;
    })()`);
    if (!evClicked) {
      await evalJs(`(() => {
        const dlg = document.querySelector('[role="dialog"]');
        const nb = Array.from(dlg.querySelectorAll('button')).find((x) => /▶|下一页|›/.test(x.innerText.trim()));
        nb?.click();
      })()`);
      await sleep(240);
      evClicked = await evalJs(`(() => {
        const dlg = document.querySelector('[role="dialog"]');
        const b = Array.from(dlg.querySelectorAll('button')).find((x) => x.querySelector('img[src*="ev_fruit"]') || x.innerText.includes('努力果'));
        if (b) { b.click(); return true; }
        return false;
      })()`);
    }
    await sleep(260);
    const evFruitSnap = await snap('14b_party_items_evfruit.png', { waitMs: 200 });
    const evFruitCheck = await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const dr = dlg?.getBoundingClientRect();
      const labels = ['体力', '攻击', '防御', '特攻', '特防', '速度'];
      const statBtns = labels.map((l) => {
        const b = Array.from(dlg.querySelectorAll('button')).find((x) => x.innerText.includes(l) && x.getBoundingClientRect().width < 160);
        const r = b?.getBoundingClientRect();
        return { l, found: Boolean(b), insideModal: r && dr ? (r.right <= dr.right + 2 && r.bottom <= dr.bottom + 2) : false };
      });
      return { statBtns, allFound: statBtns.every((s) => s.found), allInside: statBtns.every((s) => s.insideModal) };
    })()`);
    assertCheck('14b_party_items_evfruit', evClicked && evFruitCheck.allFound && evFruitCheck.allInside, { evClicked, evFruitCheck });
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(150);

    // =========================================================================
    // 15. 15_pokedex_166.png
    // =========================================================================
    console.log('=== 15 Pokedex 166 + 美草鹿 ===');
    await evalJs(`window.__SNJLW__.openModal('pokedex', 'wiki')`);
    await sleep(420);
    const dexInitText = await evalJs(`document.querySelector('[role="dialog"]')?.innerText || ''`);
    const has166Init = dexInitText.includes('166');
    // Search 美草鹿
    await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const inp = dlg?.querySelector('input[type="text"], input[type="search"], input:not([type])');
      if (inp) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(inp, '美草鹿');
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      }
    })()`);
    await sleep(320);
    await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const row = Array.from(dlg.querySelectorAll('button')).find((b) => b.innerText.includes('美草鹿'));
      row?.click();
    })()`);
    await sleep(340);
    const dexSnap = await snap('15_pokedex_166.png', { waitMs: 260 });
    const dexCheck = await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const mImg = dlg ? Array.from(dlg.querySelectorAll('img')).find((i) => (i.getAttribute('src') || '').includes('meicaolu')) : null;
      return {
        has166Now: (dlg?.innerText || '').includes('166'),
        hasMeicaoluText: (dlg?.innerText || '').includes('美草鹿'),
        meicaoluImgSrc: mImg?.getAttribute('src') || null,
        meicaoluNaturalW: mImg?.naturalWidth || 0,
        domNodes: document.querySelectorAll('*').length,
      };
    })()`);
    assertCheck(
      '15_pokedex_166',
      (has166Init || dexCheck.has166Now) && dexCheck.hasMeicaoluText && dexCheck.meicaoluNaturalW > 0 && dexCheck.domNodes < 1200,
      { has166Init, ...dexCheck },
    );
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(150);

    // =========================================================================
    // 16, 17, 18, 19, 21. BATTLE INTERACTIVE SUITE
    // =========================================================================
    console.log('=== 16-19, 21 Battle Pills, Drawer, Bench Heal, PP Guard, MasterBall ===');
    // Note: party[3] huaguanlu is injured at 40 HP from earlier loadMutatedDemoSave; party[2] panda is 0 HP!
    await evalJs(`window.__SNJLW__.startSampleBattle('huaguanlu', 30, false)`);
    await sleep(260);
    await evalJs(`window.__SNJLW__.skipBattleIntro()`);
    await sleep(500);
    const bIdleSnap = await snap('16_battle_idle_pills.png', { waitMs: 260 });
    const bIdleCheck = await evalJs(`(() => {
      const potionHex = Array.from(document.querySelectorAll('.hex-btn')).find((b) => b.innerText.includes('道具'));
      const potionImg = potionHex?.querySelector('img')?.getAttribute('src') || null;
      const potionW = potionHex?.querySelector('img')?.naturalWidth || 0;
      const cards = Array.from(document.querySelectorAll('.skill-card-v2'));
      const wrappers = cards.map((c) => c.parentElement);
      const strongBadges = wrappers.filter((w) => (w?.innerText || '').includes('强')).length;
      const weakBadges = wrappers.filter((w) => (w?.innerText || '').includes('弱')).length;
      return {
        potionImg,
        potionImgLoaded: potionW > 0,
        usesBattlePotionPng: Boolean(potionImg && potionImg.includes('icon_battle_potion.png')),
        skillCards: cards.length,
        strongBadges,
        weakBadges,
        hexCount: document.querySelectorAll('.hex-btn').length,
      };
    })()`);
    assertCheck('16_battle_idle_pills', bIdleCheck.usesBattlePotionPng && bIdleCheck.potionImgLoaded && bIdleCheck.skillCards === 4 && (bIdleCheck.strongBadges > 0 || bIdleCheck.weakBadges > 0), bIdleCheck);

    // 17. Click 道具 hex button -> check ZERO horizontal overflow!
    await evalJs(`Array.from(document.querySelectorAll('.hex-btn')).find((b) => b.innerText.includes('道具'))?.click()`);
    await sleep(320);
    const bDrawerSnap = await snap('17_battle_items_drawer.png', { waitMs: 220 });
    const bDrawerCheck = await evalJs(`(() => {
      const dock = document.querySelector('[data-hex-count]') || document.querySelector('.game-stage');
      const t = document.body.innerText || '';
      // Find scrollable/item drawer boxes inside bottom battle dock (y > 420)
      const stage = document.querySelector('.game-stage');
      const sr = stage.getBoundingClientRect();
      const overflows = [];
      for (const el of stage.querySelectorAll('*')) {
        const r = el.getBoundingClientRect();
        if (r.top - sr.top < 420 || r.width < 120 || r.height < 40) continue;
        if (el.scrollWidth > el.clientWidth + 2) {
          overflows.push({ cls: (el.className || '').toString().slice(0, 50), sw: el.scrollWidth, cw: el.clientWidth, tag: el.tagName });
        }
      }
      const itemImgs = Array.from(stage.querySelectorAll('img[src*="/items/"]')).filter((i) => i.getBoundingClientRect().width > 0);
      const broken = itemImgs.filter((i) => i.naturalWidth === 0).map((i) => i.getAttribute('src'));
      return {
        hasTabs: t.includes('精灵球') && t.includes('药水') && (t.includes('状态/PP') || (t.includes('状态') && t.includes('PP'))),
        itemImgCount: itemImgs.length,
        broken,
        overflows: overflows.slice(0, 8),
        zeroHorizontalOverflow: overflows.length === 0,
      };
    })()`);
    assertCheck('17_battle_items_drawer', bDrawerCheck.hasTabs && bDrawerCheck.itemImgCount >= 2 && bDrawerCheck.broken.length === 0 && bDrawerCheck.zeroHorizontalOverflow, bDrawerCheck);

    // 18a. Test clicking PP 活力剂 at full PP FIRST (must be aria-disabled="true", inline feedback, NOT consume item, NOT end turn!)
    await clickBtnByText('状态/PP', '.game-stage');
    await sleep(220);
    const ppBefore = await evalJs(`(() => {
      const snap = window.__SNJLW__.stats().battleSnapshot;
      const btn = Array.from(document.querySelectorAll('.game-stage button')).find((b) => b.innerText.includes('PP') && (b.innerText.includes('活力') || b.querySelector('img[src*="pp_elixir"]')));
      return {
        found: Boolean(btn),
        ariaDisabled: btn?.getAttribute('aria-disabled'),
        disabledProp: Boolean(btn?.disabled),
        text: btn?.innerText?.replace(/\\s+/g, ' ').trim() || null,
        turnBefore: snap?.turnCount ?? null,
      };
    })()`);
    await evalJs(`(() => {
      const btn = Array.from(document.querySelectorAll('.game-stage button')).find((b) => b.innerText.includes('PP') && (b.innerText.includes('活力') || b.querySelector('img[src*="pp_elixir"]')));
      btn?.click();
    })()`);
    await sleep(220);
    const ppAfter = await evalJs(`(() => {
      const snap = window.__SNJLW__.stats().battleSnapshot;
      const fb = document.querySelector('[data-testid="battle-dock-feedback"]');
      const btn = Array.from(document.querySelectorAll('.game-stage button')).find((b) => b.innerText.includes('PP') && (b.innerText.includes('活力') || b.querySelector('img[src*="pp_elixir"]')));
      return {
        feedbackFound: Boolean(fb),
        feedbackText: fb?.innerText?.trim() || null,
        textAfter: btn?.innerText?.replace(/\\s+/g, ' ').trim() || null,
        turnAfter: snap?.turnCount ?? null,
        phaseAfter: snap?.phase ?? null,
      };
    })()`);
    const ppGuardPass =
      ppBefore.found &&
      ppBefore.ariaDisabled === 'true' &&
      ppAfter.feedbackFound &&
      ppBefore.text === ppAfter.textAfter &&
      ppBefore.turnBefore === ppAfter.turnAfter &&
      ppAfter.phaseAfter !== 'animating';
    const ppOpenedTargetBar = await evalJs(`Boolean(document.querySelector('[data-testid="battle-item-target-bar"]'))`);
    // Also test clicking active slot inside target bar (if opened) to verify item isn't consumed / turn doesn't end
    let ppSlotClickFeedback = null;
    if (ppOpenedTargetBar) {
      await evalJs(`document.querySelector('[data-testid="battle-item-target-bar"] button:not([aria-label])')?.click()`);
      await sleep(160);
      ppSlotClickFeedback = await evalJs(`({
        fb: document.querySelector('[data-testid="battle-dock-feedback"]')?.innerText?.trim() || null,
        turn: window.__SNJLW__.stats().battleSnapshot?.turnCount ?? null,
      })`);
    }
    assertCheck('18a_pp_elixir_full_pp_guard', ppGuardPass, {
      ppBefore,
      ppAfter,
      openedTargetBarInstead: ppOpenedTargetBar,
      ppSlotClickFeedback,
    });

    // Return to item drawer if PP target bar opened so 药水 bench heal & MasterBall run cleanly!
    await evalJs(`Array.from(document.querySelectorAll('.game-stage button')).find((b) => b.innerText.includes('返回道具'))?.click()`);
    await sleep(220);

    // 18b. Switch to 药水, click potion_mid -> verify 6-slot inline ally target bar (active + 5 bench) -> heal damaged BENCH pet!
    await clickBtnByText('药水', '.game-stage');
    await sleep(220);
    await evalJs(`(() => {
      const btn = Array.from(document.querySelectorAll('.game-stage button')).find((b) => b.getAttribute('data-battle-item') === 'potion_mid' || b.querySelector('img[src*="potion_mid"]') || b.innerText.includes('中级恢复药'));
      btn?.click();
    })()`);
    await sleep(260);
    const targetBarInfo = await evalJs(`(() => {
      const bar = document.querySelector('[data-testid="battle-item-target-bar"]');
      if (!bar) return { found: false, slots: 0 };
      const btns = Array.from(bar.querySelectorAll('button')).filter((b) => !/取消|返回|×/.test(b.innerText.trim()));
      return {
        found: true,
        header: (bar.innerText || '').split('\\n')[0] || '',
        slots: btns.length,
        labels: btns.map((b) => b.innerText.replace(/\\s+/g, ' ').trim().slice(0, 36)),
        barOverflow: bar.scrollWidth > bar.clientWidth + 2,
      };
    })()`);
    await snap('18_battle_items_target_bench.png', { waitMs: 120 });

    // Click injured BENCH pet (`huaguanlu` at 40 HP!)
    const benchClickRes = await evalJs(`(() => {
      const bar = document.querySelector('[data-testid="battle-item-target-bar"]');
      if (!bar) return null;
      const b = Array.from(bar.querySelectorAll('button')).find((x) => /40\\s*\\//.test(x.innerText) || (x.innerText.includes('花冠鹿') && x.getAttribute('aria-disabled') !== 'true' && !x.disabled));
      if (!b) return null;
      const before = b.innerText.replace(/\\s+/g, ' ').trim();
      b.click();
      return before;
    })()`);
    for (let w = 0; w < 30; w++) {
      await sleep(220);
      const ph = await evalJs(`window.__SNJLW__.stats().battleSnapshot?.phase`);
      if (w >= 4 && ph === 'input') break;
    }
    // Open 精灵 (party dock) to verify 花冠鹿 HP increased above 40 (e.g. 148/148)!
    await evalJs(`Array.from(document.querySelectorAll('.hex-btn')).find((b) => b.innerText.includes('精灵'))?.click()`);
    await sleep(240);
    const benchAfterText = await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('.game-stage button')).find((x) => x.innerText.includes('花冠鹿'));
      return b?.innerText?.replace(/\\s+/g, ' ').trim() || null;
    })()`);
    const benchHealed = Boolean(benchClickRes && benchAfterText && !/40\s*\//.test(benchAfterText) && /148\s*\/\s*148/.test(benchAfterText));
    assertCheck(
      '18_battle_items_target_bench',
      targetBarInfo.found && targetBarInfo.slots === 6 && !targetBarInfo.barOverflow && benchHealed,
      { targetBarInfo, benchBefore: benchClickRes, benchAfter: benchAfterText, benchHealed },
    );

    // Return to item drawer before switching to 精灵球!
    await evalJs(`Array.from(document.querySelectorAll('.hex-btn')).find((b) => b.innerText.includes('道具'))?.click()`);
    await sleep(220);

    // 19. Switch to 精灵球 -> click ball_master -> verify master-ball-confirm bubble!
    await clickBtnByText('精灵球', '.game-stage');
    await sleep(220);
    await evalJs(`(() => {
      const b = Array.from(document.querySelectorAll('.game-stage button')).find((x) => x.getAttribute('data-battle-item') === 'ball_master' || x.querySelector('img[src*="ball_master"]'));
      b?.click();
    })()`);
    await sleep(260);
    const mbConfirmInfo = await evalJs(`(() => {
      const el = document.querySelector('[data-testid="master-ball-confirm"]');
      return { found: Boolean(el), text: el?.innerText?.replace(/\\s+/g, ' ').trim() || null };
    })()`);
    await snap('19_battle_masterball_confirm.png', { waitMs: 140 });
    assertCheck('19_battle_masterball_confirm', mbConfirmInfo.found, mbConfirmInfo);

    // 21. Confirm throw of purple ball_master -> capture-success-card!
    await evalJs(`(() => {
      const box = document.querySelector('[data-testid="master-ball-confirm"]');
      const yes = box ? Array.from(box.querySelectorAll('button')).find((b) => /确认|投掷|使用|扔出/.test(b.innerText) && !b.innerText.includes('取消')) : null;
      yes?.click();
    })()`);
    for (let i = 0; i < 45; i++) {
      const got = await evalJs(`Boolean(document.querySelector('[data-testid="capture-success-card"]'))`);
      if (got) break;
      await sleep(220);
    }
    await sleep(320);
    const capSnap = await snap('21_battle_capture_masterball.png', { waitMs: 220 });
    const capCheck = await evalJs(`(() => {
      const card = document.querySelector('[data-testid="capture-success-card"]');
      if (!card) return { found: false };
      const ballImgs = Array.from(card.querySelectorAll('img')).map((i) => i.getAttribute('src') || '');
      const hasMasterBallPng = ballImgs.some((s) => s.includes('ball_master.png'));
      const hasNormalBallPng = ballImgs.some((s) => s.includes('ball_normal.png'));
      return {
        found: true,
        dataThrownBall: card.getAttribute('data-thrown-ball'),
        hasMasterBallPng,
        hasNormalBallPng,
        ballImgs,
      };
    })()`);
    assertCheck('21_battle_capture_masterball', capCheck.found && capCheck.dataThrownBall === 'ball_master' && capCheck.hasMasterBallPng && !capCheck.hasNormalBallPng, capCheck);
    await evalJs(`window.__SNJLW__.endBattle()`);
    await sleep(200);

    // =========================================================================
    // 20 & 22. VICTORY EXP BAR & LEARN-NEW-SKILL 4-SLOT MODAL (real combat!)
    // =========================================================================
    console.log('=== 20 & 22 Battle Victory EXP + Learn New Skill 4-Slot ===');
    await loadMutatedDemoSave(`
      // Make huobaotu Lv.45, 5 EXP shy of Lv.46 (where it learns 'baolie_nuyan'!)
      const p = slot.party[0];
      p.level = 45;
      p.exp = Math.floor(20 + 12 * 45 + 3 * 45 * 45) - 5;
      p.skillIds = ['diyu_zhanche', 'fentian_lieyan', 'huoyan_youhuo', 'lieyan_chongfeng'];
      p.learnedSkillIds = ['huohua', 'xuqi', 'lieyan_chongfeng', 'huoyan_youhuo', 'lieri_yanyang', 'diyu_zhanche', 'fentian_lieyan'];
      p.skillPps = { diyu_zhanche: 10, fentian_lieyan: 10, huoyan_youhuo: 15, lieyan_chongfeng: 15 };
      p.hp = 260;
      return { lv: p.level, exp: p.exp, skills: p.skillIds };
    `);
    await evalJs(`window.__SNJLW__.startSampleBattle('mianmianqiu', 8, false)`);
    await sleep(240);
    await evalJs(`window.__SNJLW__.skipBattleIntro()`);
    await sleep(420);
    // Attack with strongest damaging skill (1-shot Lv.8 mianmianqiu!)
    await evalJs(`(() => {
      const cards = Array.from(document.querySelectorAll('.skill-card-v2'));
      const atk = cards.find((c) => c.innerText.includes('烈焰冲锋') || c.innerText.includes('焚天烈焰') || c.innerText.includes('地狱战车')) || cards[0];
      atk?.click();
    })()`);
    for (let i = 0; i < 45; i++) {
      const got = await evalJs(`Boolean(document.querySelector('[data-testid="battle-victory-card"]'))`);
      if (got) break;
      await sleep(200);
    }
    await sleep(360);
    const vicSnap = await snap('20_battle_victory_exp.png', { waitMs: 220 });
    const vicCheck = await evalJs(`(() => {
      const card = document.querySelector('[data-testid="battle-victory-card"]');
      if (!card) return { found: false };
      const expBar = card.querySelector('[data-testid="victory-exp-bar"]');
      const txt = card.innerText || '';
      const overlayTxt = card.parentElement?.innerText || document.body.innerText || '';
      const deadDashMatches = txt.match(/—/g) || [];
      const petBtns = Array.from(card.querySelectorAll('button')).filter((b) => /火爆兔|可乐冰|蛮斗熊猫|花冠鹿|烈波王|爱洛斯/.test(b.innerText) && b.getBoundingClientRect().height >= 20 && b.getBoundingClientRect().width < 200);
      const ys = petBtns.map((b) => Math.round(b.getBoundingClientRect().top));
      const uniqueRows = ys.length ? (Math.max(...ys) - Math.min(...ys) <= 6 ? 1 : 2) : 0;
      const cr = card.getBoundingClientRect();
      const lootToasts = Array.from(document.querySelectorAll('.sn-loot-toast'));
      const lootOverlaps = lootToasts.filter((lt) => {
        const lr = lt.getBoundingClientRect();
        return lr.width > 0 && !(lr.right < cr.left || lr.left > cr.right || lr.bottom < cr.top || lr.top > cr.bottom);
      }).length;
      return {
        found: true,
        hasExpProgressBar: Boolean(expBar),
        deadDashCount: deadDashMatches.length,
        petSwitcherCount: petBtns.length,
        switcherRows: uniqueRows,
        hasCpBanner: overlayTxt.includes('战斗力'),
        hasLearnSkillBtn: txt.includes('领悟新技能'),
        lootToastCount: lootToasts.length,
        lootToastOverlaps: lootOverlaps,
      };
    })()`);
    assertCheck(
      '20_battle_victory_exp',
      vicCheck.found &&
        vicCheck.hasExpProgressBar &&
        vicCheck.deadDashCount === 0 &&
        vicCheck.switcherRows === 1 &&
        vicCheck.hasCpBanner &&
        vicCheck.lootToastOverlaps === 0,
      vicCheck,
    );

    // 22. Click 领悟新技能 ▶ -> learn-skill-modal!
    await clickBtnByText('领悟新技能', '[data-testid="battle-victory-card"]');
    await sleep(360);
    const learnSnap = await snap('22_battle_learn_skill_4slot.png', { waitMs: 220 });
    const learnCheck = await evalJs(`(() => {
      const m = document.querySelector('[data-testid="learn-skill-modal"]');
      if (!m) return { found: false };
      const mr = m.getBoundingClientRect();
      const cards = Array.from(m.querySelectorAll('[data-replace-slot]'));
      const cardBounds = cards.map((c, idx) => {
        const r = c.getBoundingClientRect();
        return { idx, right: Math.round(r.right), modalRight: Math.round(mr.right), deltaRight: Math.round(mr.right - r.right), width: Math.round(r.width) };
      });
      const replaceTags = Array.from(m.querySelectorAll('[data-replace-slot] *')).filter((e) => (e.textContent || '').trim() === '替换');
      const tagBounds = replaceTags.map((e) => {
        const r = e.getBoundingClientRect();
        return { right: Math.round(r.right), inside: r.right <= mr.right + 1 };
      });
      return {
        found: true,
        slotCount: cards.length,
        everyCardRightLeModalRight: cardBounds.length === 4 && cardBounds.every((b) => b.right <= b.modalRight + 1),
        cardBounds,
        replaceTagCount: tagBounds.length,
        allReplaceTagsInside: tagBounds.every((t) => t.inside),
        modalOverflowX: m.scrollWidth > m.clientWidth + 2,
      };
    })()`);
    assertCheck(
      '22_battle_learn_skill_4slot',
      learnCheck.found && learnCheck.slotCount === 4 && learnCheck.everyCardRightLeModalRight && learnCheck.allReplaceTagsInside && !learnCheck.modalOverflowX,
      learnCheck,
    );
    await evalJs(`window.__SNJLW__.endBattle()`);
    await sleep(200);

    // =========================================================================
    // 23. 23_battle_defeat_tactics.png
    // =========================================================================
    console.log('=== 23 Battle Defeat Tactics ===');
    const hasTopLevelTriggerDefeat = await evalJs(`typeof window.__SNJLW__.triggerDefeat === 'function'`);
    if (!hasTopLevelTriggerDefeat) {
      addWarning('debug_handle_triggerDefeat_missing', 'BattleDebugHandle.triggerDefeat exists in BattleStage.tsx but is NOT forwarded onto window.__SNJLW__ in App.tsx; testing real combat KO defeat instead.');
    }
    await loadMutatedDemoSave(`
      // 1 surviving Lv.1 pet with 1 HP; other 5 pets fainted at 0 HP -> real 1-hit KO by Lv.75 boss!
      slot.party.forEach((p, idx) => {
        if (idx === 0) { p.level = 1; p.hp = 1; }
        else { p.hp = 0; }
      });
      return slot.party.map((p) => ({ id: p.speciesId, lv: p.level, hp: p.hp }));
    `);
    await evalJs(`window.__SNJLW__.startSampleBattle('xialulu', 75, false)`);
    await sleep(240);
    await evalJs(`window.__SNJLW__.skipBattleIntro()`);
    await sleep(420);
    let defeatOpened = false;
    for (let turn = 0; turn < 6; turn++) {
      await evalJs(`(() => {
        const c = document.querySelectorAll('.skill-card-v2');
        const statusOrWeak = Array.from(c).find((x) => x.innerText.includes('变化') || x.innerText.includes('火焰诱惑')) || c[0];
        statusOrWeak?.click();
      })()`);
      for (let w = 0; w < 22; w++) {
        const ok = await evalJs(`Boolean(document.querySelector('[data-testid="defeat-tactics-modal"]'))`);
        if (ok) { defeatOpened = true; break; }
        const phase = await evalJs(`window.__SNJLW__.stats().battleSnapshot?.phase`);
        if (w >= 6 && phase === 'player_input') break;
        await sleep(220);
      }
      if (defeatOpened) break;
    }
    await sleep(300);
    const defSnap = await snap('23_battle_defeat_tactics.png', { waitMs: 220 });
    const defCheck = await evalJs(`(() => {
      const m = document.querySelector('[data-testid="defeat-tactics-modal"]');
      if (!m) return { found: false };
      const t = m.innerText || '';
      return {
        found: true,
        hasTitle: t.includes('战术分析'),
        hasCounterArrow: t.includes('克') && (t.includes('→') || t.includes('▶')),
        hasZeroPaywall: !/充值|首充|钻石|付费|购买VIP|立即开通/.test(t),
        sampleText: t.replace(/\\s+/g, ' ').slice(0, 180),
      };
    })()`);
    assertCheck('23_battle_defeat_tactics', defCheck.found && defCheck.hasTitle && defCheck.hasCounterArrow && defCheck.hasZeroPaywall, { hasTopLevelTriggerDefeat, ...defCheck });
    await evalJs(`window.__SNJLW__.endBattle()`);
    await sleep(200);

    // =========================================================================
    // 24. 24_battle_legend_meicaolu_3hex.png
    // =========================================================================
    console.log('=== 24 Legend Battle #339 美草鹿 3-Hex ===');
    await evalJs(`window.__SNJLW__.loadDemoNow()`);
    await sleep(350);
    await evalJs(`window.__SNJLW__.startLegendBattle(false)`);
    await sleep(280);
    await evalJs(`window.__SNJLW__.skipBattleIntro()`);
    await sleep(500);
    const legSnap = await snap('24_battle_legend_meicaolu_3hex.png', { waitMs: 260 });
    const legCheck = await evalJs(`(() => {
      const el = document.querySelector('[data-hex-count]');
      const hexBtns = Array.from(document.querySelectorAll('.hex-btn')).map((b) => b.innerText.replace(/\\s+/g, ' ').trim());
      const mImg = Array.from(document.querySelectorAll('.game-stage img')).find((i) => (i.getAttribute('src') || '').includes('meicaolu'));
      return {
        dataHexCount: el?.getAttribute('data-hex-count') || null,
        hexBtnCount: hexBtns.length,
        hexBtns,
        itemBtnHidden: !hexBtns.some((t) => t.includes('道具')),
        meicaoluImgSrc: mImg?.getAttribute('src') || null,
        meicaoluNaturalW: mImg?.naturalWidth || 0,
      };
    })()`);
    assertCheck(
      '24_battle_legend_meicaolu_3hex',
      legCheck.dataHexCount === '3' && legCheck.hexBtnCount === 3 && legCheck.itemBtnHidden && legCheck.meicaoluNaturalW > 0,
      legCheck,
    );
    await evalJs(`window.__SNJLW__.endBattle()`);
    await sleep(220);

    // =========================================================================
    // 25. 25_modal_hunt_feast.png
    // =========================================================================
    console.log('=== 25 Modal Hunt Feast ===');
    const pearlsBeforeFeast = await evalJs(`window.__SNJLW__.stats().pearls`);
    await evalJs(`window.__SNJLW__.openModal('hunt_3tier', 'feast')`);
    await sleep(380);
    const feastClicked = await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const matches = Array.from(dlg.querySelectorAll('button')).filter((b) => b.innerText.includes('享受大餐'));
      matches.sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top);
      matches[0]?.click();
      return { matchCount: matches.length, clickedY: matches[0] ? Math.round(matches[0].getBoundingClientRect().top) : null };
    })()`);
    await sleep(460);
    const feastSnap = await snap('25_modal_hunt_feast.png', { waitMs: 220 });
    const pearlsAfterFeast = await evalJs(`window.__SNJLW__.stats().pearls`);
    const feastCheck = await evalJs(`(() => {
      const grid = document.querySelector('.sn-hunt-grid-16');
      const cells = grid ? grid.children.length : 0;
      const filledImgs = grid ? grid.querySelectorAll('img').length : 0;
      const filledText = grid ? Array.from(grid.children).filter((c) => (c.innerText || '').trim().length > 0 || c.querySelector('img, svg')).length : 0;
      return { hasGrid16: Boolean(grid), cells, filledImgs, filledText };
    })()`);
    assertCheck(
      '25_modal_hunt_feast',
      pearlsBeforeFeast - pearlsAfterFeast === 100 && feastCheck.hasGrid16 && feastCheck.cells === 16 && (feastCheck.filledImgs >= 1 || feastCheck.filledText >= 1),
      { feastClicked, pearlsBeforeFeast, pearlsAfterFeast, delta: pearlsBeforeFeast - pearlsAfterFeast, ...feastCheck },
    );
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(140);

    // =========================================================================
    // 26. 26_modal_ev_allocator.png
    // =========================================================================
    console.log('=== 26 Modal EV Allocator ===');
    await evalJs(`window.__SNJLW__.openModal('ev_allocator')`);
    await sleep(360);
    const evAllocSnap = await snap('26_modal_ev_allocator.png', { waitMs: 220 });
    assertCheck('26_modal_ev_allocator', evAllocSnap.text.includes('255') && evAllocSnap.text.includes('510'), {
      has255: evAllocSnap.text.includes('255'),
      has510: evAllocSnap.text.includes('510'),
    });
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(140);

    // =========================================================================
    // 27. 27_modal_farm_cook.png
    // =========================================================================
    console.log('=== 27 Modal Manor Farm & Cook ===');
    await evalJs(`window.__SNJLW__.openModal('manor_farm_cook', 'farm')`);
    await sleep(360);
    const farmSnap = await snap('27_modal_farm_cook.png', { waitMs: 220 });
    const farmCheck = await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const grids = dlg ? Array.from(dlg.querySelectorAll('*')).filter((e) => {
        const g = getComputedStyle(e).gridTemplateColumns || '';
        return g.split(/\\s+/).filter(Boolean).length === 3 && e.children.length === 9;
      }) : [];
      return { has3x3Grid: grids.length > 0, gridMatches: grids.length };
    })()`);
    assertCheck('27_modal_farm_cook', farmCheck.has3x3Grid, farmCheck);
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(140);

    // =========================================================================
    // 28. 28_modal_constellation.png
    // =========================================================================
    console.log('=== 28 Modal Constellation ===');
    await evalJs(`window.__SNJLW__.openModal('constellation')`);
    await sleep(400);
    const constSnap = await snap('28_modal_constellation.png', { waitMs: 220 });
    const skyLoaded = [...requestedUrls].some((u) => u.includes('bg_constellation_sky.jpg')) && !failed404.some((u) => u.includes('bg_constellation_sky.jpg'));
    const constCheck = await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const svg = dlg?.querySelector('svg');
      const starCount = dlg ? Math.max(
        dlg.querySelectorAll('svg circle, svg polygon').length,
        dlg.querySelectorAll('button[data-star], [data-star-idx]').length,
      ) : 0;
      const lineCount = dlg ? dlg.querySelectorAll('svg line, svg path, svg polyline').length : 0;
      return { hasSvg: Boolean(svg), starCount, lineCount };
    })()`);
    assertCheck('28_modal_constellation', skyLoaded && constCheck.hasSvg && constCheck.starCount >= 10, { skyLoaded, ...constCheck });
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(140);

    // =========================================================================
    // 29. 29_modal_quwan_times_p1_p2.png (+ 29a_quwan_times_p1.png)
    // =========================================================================
    console.log('=== 29 Modal Quwan Times P1 -> P2 ===');
    await evalJs(`window.__SNJLW__.openModal('quwan_times')`);
    await sleep(400);
    await snap('29a_quwan_times_p1.png', { waitMs: 200 });
    // Tease star sprite on Page 1
    const teased = await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const btns = Array.from(dlg.querySelectorAll('button'));
      const star = btns.find((b) => /点我|逗|小明星|摸/.test(b.innerText + ' ' + (b.getAttribute('aria-label') || '') + ' ' + (b.title || '')) || (b.querySelector('img[src*="/sprites/"]') && b.getBoundingClientRect().height >= 60));
      if (star) { star.click(); return star.innerText.slice(0, 40) || star.getAttribute('aria-label') || 'sprite-btn'; }
      return null;
    })()`);
    await sleep(340);
    // Flip to Page 2
    const flipped = await clickBtnByText('翻到第 2 页', '[role="dialog"]') || await clickBtnByText('本周关注', '[role="dialog"]') || await clickBtnByText('下一页', '[role="dialog"]') || await clickBtnByText('第 2 页', '[role="dialog"]');
    await sleep(340);
    const qtP2Snap = await snap('29_modal_quwan_times_p1_p2.png', { waitMs: 200 });
    assertCheck('29_modal_quwan_times_p1_p2', Boolean(teased) && qtP2Snap.text.includes('扑抓！免费带走'), { teased, flipped, hasCatchBtn: qtP2Snap.text.includes('扑抓！免费带走') });
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(140);

    // =========================================================================
    // 30. 30_modal_activities_meicaolu.png + 30b + 30c
    // =========================================================================
    console.log('=== 30 Activities Hub (meicaolu / dragon / weather) ===');
    await evalJs(`window.__SNJLW__.openModal('activities_hub', 'meicaolu')`);
    await sleep(400);
    const actMeiSnap = await snap('30_modal_activities_meicaolu.png', { waitMs: 220 });
    assertCheck('30_activities_meicaolu', actMeiSnap.text.includes('美草鹿'), { hasMeicaolu: actMeiSnap.text.includes('美草鹿') });

    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(120);
    await evalJs(`window.__SNJLW__.openModal('activities_hub', 'dragon')`);
    await sleep(400);
    const actDrgSnap = await snap('30b_activities_dragon.png', { waitMs: 220 });
    assertCheck('30b_activities_dragon', /龙珠|7|七/.test(actDrgSnap.text), { snippet: actDrgSnap.text.slice(0, 120) });

    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(120);
    await evalJs(`window.__SNJLW__.openModal('activities_hub', 'weather')`);
    await sleep(400);
    const actWthSnap = await snap('30c_activities_weather.png', { waitMs: 220 });
    const petalInfo = await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const petalBtns = dlg ? Array.from(dlg.querySelectorAll('button')).filter((b) => {
        const r = b.getBoundingClientRect();
        const br = getComputedStyle(b).borderRadius || '';
        return r.width >= 30 && r.width <= 90 && Math.abs(r.width - r.height) <= 10 && (br.includes('50%') || br.includes('999'));
      }).length : 0;
      const svgNodes = dlg ? dlg.querySelectorAll('svg path, svg polygon, svg circle').length : 0;
      return { petalBtns, svgNodes };
    })()`);
    assertCheck('30c_activities_weather', /天气|气象|转盘/.test(actWthSnap.text) && (petalInfo.petalBtns >= 9 || petalInfo.svgNodes >= 9), petalInfo);
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(140);

    // =========================================================================
    // 31. 31_modal_daily_vip.png (+ 31b_modal_vip_panel.png)
    // =========================================================================
    console.log('=== 31 Daily Activity & Honor VIP ===');
    await evalJs(`window.__SNJLW__.openModal('daily_activity', 'activity')`);
    await sleep(380);
    const dailySnap = await snap('31_modal_daily_vip.png', { waitMs: 220 });
    const has100 = dailySnap.text.includes('100') && /活跃/.test(dailySnap.text);
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(120);
    await evalJs(`window.__SNJLW__.openModal('daily_activity', 'vip')`);
    await sleep(380);
    const vipSnap = await snap('31b_modal_vip_panel.png', { waitMs: 220 });
    assertCheck('31_modal_daily_vip', has100 && /VIP/.test(vipSnap.text) && vipSnap.text.includes('9'), { has100, hasVip9: /VIP/.test(vipSnap.text) && vipSnap.text.includes('9') });
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(140);

    // =========================================================================
    // 32. 32_modal_hatchery.png
    // =========================================================================
    console.log('=== 32 Egg Hatchery ===');
    await evalJs(`window.__SNJLW__.openModal('egg_hatchery')`);
    await sleep(380);
    const hatchSnap = await snap('32_modal_hatchery.png', { waitMs: 220 });
    assertCheck('32_modal_hatchery', /孵蛋|精灵蛋|孵化/.test(hatchSnap.text), { snippet: hatchSnap.text.slice(0, 100) });
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(140);

    // =========================================================================
    // 33. 33_modal_breed_meadow.png
    // =========================================================================
    console.log('=== 33 Breeding Meadow ===');
    await evalJs(`window.__SNJLW__.openModal('home', 'breed')`);
    await sleep(400);
    const breedSnap = await snap('33_modal_breed_meadow.png', { waitMs: 220 });
    const meadowLoaded = [...requestedUrls].some((u) => u.includes('bg_breed_meadow.jpg')) && !failed404.some((u) => u.includes('bg_breed_meadow.jpg'));
    assertCheck('33_modal_breed_meadow', meadowLoaded && /配对|繁殖|培育|育蛋/.test(breedSnap.text), { meadowLoaded });
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(140);

    // =========================================================================
    // 34. 34_modal_ev_wheel_forest.png
    // =========================================================================
    console.log('=== 34 EV Wheel Forest ===');
    await evalJs(`window.__SNJLW__.openModal('home', 'wheel')`);
    await sleep(400);
    const wheelSnap = await snap('34_modal_ev_wheel_forest.png', { waitMs: 220 });
    const wheelBgLoaded = [...requestedUrls].some((u) => u.includes('bg_wheel_forest.jpg')) && !failed404.some((u) => u.includes('bg_wheel_forest.jpg'));
    assertCheck('34_modal_ev_wheel_forest', wheelBgLoaded && /努力|转盘/.test(wheelSnap.text), { wheelBgLoaded });
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(140);

    // =========================================================================
    // 35. 35_modal_hex_match3.png
    // =========================================================================
    console.log('=== 35 Hex Match-3 (37-cell axial honeycomb) ===');
    await evalJs(`window.__SNJLW__.openModal('manor_game')`);
    await sleep(420);
    const hexSnap = await snap('35_modal_hex_match3.png', { waitMs: 240 });
    const hexCheck = await evalJs(`(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const dr = dlg?.getBoundingClientRect();
      const cls = dlg ? (dlg.className + ' ' + (dlg.parentElement?.className || '')) : '';
      const hasBlueSteel = /blue.steel|blue_steel/i.test(cls) || Boolean(document.querySelector('[class*="blue-steel"], [class*="blue_steel"]'));
      const hexBtns = dlg ? Array.from(dlg.querySelectorAll('button')).filter((b) => {
        if (b.classList.contains('flash-close-x')) return false;
        const r = b.getBoundingClientRect();
        return r.width >= 24 && r.width <= 76 && r.height >= 24 && r.height <= 76 && b.querySelector('svg');
      }) : [];
      const svgCells = dlg ? dlg.querySelectorAll('svg g[role="button"], svg [tabindex]').length : 0;
      const clippedBtns = dlg && dr ? Array.from(dlg.querySelectorAll('button')).filter((b) => {
        const r = b.getBoundingClientRect();
        return r.height > 0 && r.bottom > dr.bottom + 1;
      }).map((b) => ({ text: b.innerText.trim().slice(0, 20), bottom: Math.round(b.getBoundingClientRect().bottom), modalBottom: Math.round(dr.bottom), clipPx: Math.round(b.getBoundingClientRect().bottom - dr.bottom) })) : [];
      const clippedScroll = dlg ? Array.from(dlg.querySelectorAll('*')).filter((e) => {
        const cs = getComputedStyle(e);
        return (cs.overflowY === 'hidden' || cs.overflow === 'hidden') && e.scrollHeight > e.clientHeight + 3 && e.getBoundingClientRect().height > 200;
      }).map((e) => ({ cls: (e.className || '').toString().slice(0, 40), sh: e.scrollHeight, ch: e.clientHeight, clipPx: e.scrollHeight - e.clientHeight })) : [];
      return { hasBlueSteel, titleOk: (dlg?.innerText || '').includes('排排看'), hexSvgBtnCount: hexBtns.length, svgCells, clippedBtns, clippedScroll };
    })()`);
    const cellCount = Math.max(hexCheck.hexSvgBtnCount, hexCheck.svgCells);
    assertCheck('35_modal_hex_match3', hexCheck.hasBlueSteel && hexCheck.titleOk && cellCount === 37 && hexCheck.clippedBtns.length === 0 && hexCheck.clippedScroll.length === 0, { ...hexCheck, detectedCellCount: cellCount });
    await evalJs(`window.__SNJLW__.closeModal()`);
    await sleep(160);

    // =========================================================================
    // 36. 36_modal_pickup_toast.png
    // =========================================================================
    console.log('=== 36 Pickup Toast ===');
    await evalJs(`window.__SNJLW__.gotoMap('manor')`);
    await sleep(320);
    await evalJs(`window.__SNJLW__.triggerPickupToast('hotspring_egg_red', '红心温泉蛋')`);
    await sleep(220);
    const ptCheck = await evalJs(`(() => {
      const stage = document.querySelector('.game-stage');
      const sr = stage.getBoundingClientRect();
      const hit = Array.from(stage.querySelectorAll('*')).find((e) => (e.textContent || '').includes('红心温泉蛋') && e.getBoundingClientRect().width > 80 && e.getBoundingClientRect().width < 520 && e.getBoundingClientRect().height < 140);
      const r = hit?.getBoundingClientRect();
      return {
        found: Boolean(hit),
        text: hit?.innerText?.replace(/\\s+/g, ' ').trim() || null,
        rect: r ? { x: Math.round(r.left - sr.left), y: Math.round(r.top - sr.top), w: Math.round(r.width), h: Math.round(r.height) } : null,
        isBottomLeft: r ? (r.left - sr.left < sr.width * 0.45 && r.top - sr.top > sr.height * 0.5) : false,
      };
    })()`);
    await snap('36_modal_pickup_toast.png', { waitMs: 80 });
    assertCheck('36_modal_pickup_toast', ptCheck.found && ptCheck.isBottomLeft, ptCheck);

    // =========================================================================
    // 37. 37_modal_settings_v3.png
    // =========================================================================
    console.log('=== 37 Settings V3 Controls ===');
    await evalJs(`window.__SNJLW__.openModal('settings')`);
    await sleep(380);
    const setSnap = await snap('37_modal_settings_v3.png', { waitMs: 220 });
    const setCheck = {
      hasCalendarToggle: setSnap.text.includes('趣丸历') && (setSnap.text.includes('普通日期') || setSnap.text.includes('公历')),
      hasSoakSpeedToggle: setSnap.text.includes('快速泡汤') && setSnap.text.includes('悠闲泡汤'),
      hasRestTomorrow: setSnap.text.includes('休息到明天'),
    };
    assertCheck('37_modal_settings_v3', setCheck.hasCalendarToggle && setCheck.hasSoakSpeedToggle && setCheck.hasRestTomorrow, setCheck);
    await evalJs(`window.__SNJLW__.closeModal()`);

    // Final global invariants
    report.globals.failed404 = failed404;
    assertCheck('global_zero_console_errors', report.globals.consoleErrors.length === 0, { count: report.globals.consoleErrors.length, errors: report.globals.consoleErrors });
    assertCheck('global_zero_page_errors', report.globals.pageErrors.length === 0, { count: report.globals.pageErrors.length, errors: report.globals.pageErrors });
    assertCheck('global_zero_http_404', failed404.length === 0, { count: failed404.length, urls: failed404 });
    assertCheck('global_zero_broken_images', report.globals.brokenImages.length === 0, { count: report.globals.brokenImages.length, items: report.globals.brokenImages });
    assertCheck('global_zero_absolute_assets', report.globals.absoluteAssetUrls.length === 0, { count: report.globals.absoluteAssetUrls.length, items: report.globals.absoluteAssetUrls });
    assertCheck('global_zero_backdrop_filter', report.globals.backdropFilterHits.length === 0, { count: report.globals.backdropFilterHits.length, items: report.globals.backdropFilterHits });
    assertCheck('global_zero_meta_copy', report.globals.metaViolations.length === 0, { count: report.globals.metaViolations.length, items: report.globals.metaViolations });

    const totalAssertions = Object.keys(report.assertions).length;
    const passedAssertions = Object.values(report.assertions).filter((a) => a.pass).length;
    report.summary = {
      totalShots: report.shots.length,
      totalAssertions,
      passedAssertions,
      failedAssertions: totalAssertions - passedAssertions,
      warningCount: report.warnings.length,
    };

    fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
    console.log('\n=== Building 4 Contact Sheets ===');
    buildContactSheets();

    console.log('\n=== SUMMARY ===');
    console.log(JSON.stringify(report.summary, null, 2));
    if (report.failures.length > 0) {
      console.log('FAILURES:', JSON.stringify(report.failures, null, 2));
      process.exitCode = 1;
    }
    if (report.warnings.length > 0) {
      console.log('WARNINGS:', JSON.stringify(report.warnings, null, 2));
    }
  } finally {
    await cleanup();
  }
}

main().catch(async (err) => {
  console.error('FATAL:', err);
  await cleanup();
  process.exit(1);
});
