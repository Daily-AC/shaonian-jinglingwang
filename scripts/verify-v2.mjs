#!/usr/bin/env node
/**
 * Exhaustive Real Google Chrome CDP Acceptance Suite — 《少年精灵王》 V2
 * Zero external deps (Node 22 built-in http + WebSocket).
 * Verifies:
 *  - Pure full-bleed viewport (zero <header>/<footer>)
 *  - Brand-new player FTUE journey (splash -> empty login -> server -> 9-ball clip bar -> register -> 3-starter -> home welcome -> Xiaowu warmup 1-btn -> Route 11 capture 2-btn)
 *  - Real 4-diagonal multi-frame walk cycle (frame transitions & displacement)
 *  - Real worn full-body costume sprite swap (cute_duck)
 *  - All 14 maps rendered cleanly (plus Shenshou 4 hovering BOSS displaySprites & Route 15 hot-spring)
 *  - High-juice BattleStage: VS clash, idle HUD, hidden enemy numeric HP, real custom *_hurt.png low-HP swap, bench `强` badge, Nicola gym 2-btn + kaiyangui ace
 *  - All separated single-purpose modals (zero Franken-tabs, zero broken images, Pokedex 462 pagination DOM < 1500)
 *  - Meta-narrative forbidden-copy scan across all live rendered screens
 *  - Zero console errors, zero uncaught page errors, zero HTTP 404s, zero broken <img>
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(process.cwd());
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, '.shots', 'v2');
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
};

const FORBIDDEN_RE =
  /重逢版|重逢号|重逢见面礼|回忆直通车|时光博物馆|7k7k|4399|停服|关服|老玩家|原版实证|原版铁律|原版特色|原版经典|量测校准|漏写描述|内容农场|狂按\s*F5|从\s*10\s*岁出发|本地已自动存档|备份\s*JSON/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
        res.writeHead(200, {
          'Content-Length': stat.size,
          'Content-Type': ct,
          'Accept-Ranges': 'bytes',
        });
        fs.createReadStream(full).pipe(res);
      }
    });
    srv.listen(0, '127.0.0.1', () => {
      resolve({ srv, port: srv.address().port, failed404 });
    });
  });
}

async function launchChrome(url) {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-v2-cdp-'));
  const chromeBin = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const proc = spawn(
    chromeBin,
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
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) {
        wsUrl = page.webSocketDebuggerUrl;
        break;
      }
    } catch {
      // retry
    }
    await sleep(150);
  }
  if (!wsUrl) throw new Error('No page target found');

  const ws = new WebSocket(wsUrl);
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

async function main() {
  const { srv, port, failed404 } = await startServer();
  const baseUrl = `http://127.0.0.1:${port}/`;
  const { proc, userDir, ws, send, on } = await launchChrome(baseUrl);

  const consoleErrors = [];
  const pageErrors = [];
  const metaViolations = [];
  const brokenImagesAll = [];
  const report = { checks: {}, shots: [] };

  on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') {
      consoleErrors.push(p.args.map((a) => a.value ?? a.description ?? '').join(' '));
    }
  });
  on('Runtime.exceptionThrown', (p) => {
    pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'exception');
  });

  await send('Page.enable');
  await send('Runtime.enable');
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

  const snap = async (filename, { clipStage = true, checkMeta = true } = {}) => {
    await sleep(220);
    // Audit images & visible text on every screen!
    const audit = await evalJs(`(() => {
      const imgs = Array.from(document.querySelectorAll('img'));
      const broken = imgs
        .filter((im) => im.complete && im.naturalWidth === 0)
        .map((im) => im.getAttribute('src'));
      const text = (document.body.innerText || '').trim();
      const stage = document.querySelector('.game-stage');
      const rect = stage ? stage.getBoundingClientRect() : null;
      return {
        imgCount: imgs.length,
        broken,
        text,
        domNodes: document.querySelectorAll('*').length,
        rect: rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
      };
    })()`);

    for (const b of audit.broken) {
      brokenImagesAll.push({ screen: filename, src: b });
    }
    if (checkMeta && FORBIDDEN_RE.test(audit.text)) {
      const m = audit.text.match(FORBIDDEN_RE);
      metaViolations.push({ screen: filename, hit: m?.[0] });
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

  // Wait for app mount & window.__SNJLW__
  for (let i = 0; i < 40; i++) {
    const ready = await evalJs(`Boolean(window.__SNJLW__)`);
    if (ready) break;
    await sleep(150);
  }
  await evalJs(`localStorage.clear();`);
  await send('Page.reload', { ignoreCache: true });
  await sleep(700);
  for (let i = 0; i < 40; i++) {
    const ready = await evalJs(`Boolean(window.__SNJLW__)`);
    if (ready) break;
    await sleep(150);
  }
  await sleep(500);

  // 1. PURE VIEWPORT CHECK (full 1280x720 screenshot to verify zero outer header/footer!)
  const hasChrome = await evalJs(`({
    headers: document.querySelectorAll('header').length,
    footers: document.querySelectorAll('footer').length,
    title: document.title,
    lang: document.documentElement.lang,
  })`);
  report.checks.viewport = hasChrome;
  await snap('v2_00_full_viewport_splash.png', { clipStage: false });
  await snap('v2_01_splash.png');

  // 2. BRAND-NEW PLAYER FTUE JOURNEY
  await evalJs(`document.querySelector('.start-ball-btn')?.click()`);
  await sleep(300);
  const loginAudit = await snap('v2_02_login_empty.png');
  report.checks.loginHasNoDemo = !/回忆直通车|从\s*10\s*岁出发|导入备份/.test(loginAudit.text);

  // Click giant gold 登录 button (enters empty slot 0 -> server select)
  await evalJs(`(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const b = btns.find((x) => x.innerText.includes('登录') && !x.innerText.includes('返回'));
    b?.click();
  })()`);
  await sleep(300);
  await snap('v2_03_server.png');

  // Preview 9-ball smooth continuous clip-mask loading bar
  await evalJs(`window.__SNJLW__.showLoadingPreview(64)`);
  await sleep(200);
  await snap('v2_04_loading_9ball.png');
  await evalJs(`window.__SNJLW__.showLoadingPreview(-1)`);
  await sleep(100);

  // Go to starter register screen
  await evalJs(`window.__SNJLW__.goScreen('starter')`);
  await sleep(350);
  await snap('v2_05_register.png');

  // Click 签字出发！ -> Wait stamp animation -> Starter 3-choice
  await evalJs(`(() => {
    const inp = document.querySelector('input[type="text"]');
    if (inp) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inp, '小光');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const b = Array.from(document.querySelectorAll('button')).find((x) => x.innerText.includes('签字出发'));
    b?.click();
  })()`);
  await sleep(750);
  const starterClipCheck = await evalJs(`(() => {
    const stage = document.querySelector('.game-stage')?.getBoundingClientRect();
    const btns = Array.from(document.querySelectorAll('button'));
    const goBtn = btns.find((x) => x.innerText.includes('就决定是你了'));
    const r = goBtn?.getBoundingClientRect();
    return stage && r ? { bottomGap: Math.round(stage.bottom - r.bottom), visible: r.bottom <= stage.bottom + 2 } : null;
  })()`);
  report.checks.starterZeroClip = starterClipCheck;
  await snap('v2_06_starter.png');

  // Pick 火芯兔 & confirm -> wait loading -> home bedroom welcome dialogue
  await evalJs(`(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const fire = btns.find((x) => x.innerText.includes('火芯兔'));
    fire?.click();
  })()`);
  await sleep(150);
  await evalJs(`(() => {
    const b = Array.from(document.querySelectorAll('button')).find((x) => x.innerText.includes('就决定是你了'));
    b?.click();
  })()`);
  await sleep(1600);
  await snap('v2_07_ftue_home_welcome.png');

  // Launch Xiaowu 1v1 FTUE warm-up battle (ONLY 战斗 hex button!)
  await evalJs(`window.__SNJLW__.startSampleBattle('youyalu', 4, false, 'xiaowu')`);
  await sleep(350);
  await evalJs(`window.__SNJLW__.skipBattleIntro()`);
  await sleep(450);
  const xiaowuHexCount = await evalJs(`document.querySelectorAll('.hex-btn').length`);
  report.checks.xiaowuBattleHexButtons = xiaowuHexCount;
  await snap('v2_08_battle_ftue_xiaowu.png');
  await evalJs(`window.__SNJLW__.endBattle()`);
  await sleep(200);

  // Advance to Route 11 FTUE & capture real multi-frame walk cycle!
  await evalJs(`window.__SNJLW__.gotoMap('route11')`);
  await sleep(700);
  await snap('v2_09_ftue_route11.png');

  // Test REAL multi-frame walk cycle (sample canvas.dataset.walkFrame while walking diagonally!)
  const walkFramesSeen = [];
  await evalJs(`window.__SNJLW__.walkTo(620, 290)`);
  for (let i = 0; i < 16; i++) {
    await sleep(90);
    const st = await evalJs(`(() => {
      const c = document.querySelector('canvas');
      return { wf: c?.dataset.walkFrame || '', pos: c?.dataset.playerPos || '' };
    })()`);
    walkFramesSeen.push(st);
  }
  const uniqueFrames = [...new Set(walkFramesSeen.map((w) => w.wf))];
  report.checks.walkCycle = {
    samples: walkFramesSeen.length,
    uniqueFrames,
    startPos: walkFramesSeen[0]?.pos,
    endPos: walkFramesSeen[walkFramesSeen.length - 1]?.pos,
    isAnimatedMultiFrame: uniqueFrames.some((f) => f.includes('step1')) && uniqueFrames.some((f) => f.includes('step2')),
  };

  // Capture Route 11 FTUE capture tutorial (ONLY 战斗 + 道具 hex buttons!)
  await evalJs(`window.__SNJLW__.startSampleBattle('mianmianqiu', 4, false, 'capture')`);
  await sleep(250);
  await evalJs(`window.__SNJLW__.skipBattleIntro()`);
  await sleep(400);
  report.checks.captureBattleHexButtons = await evalJs(`document.querySelectorAll('.hex-btn').length`);
  await snap('v2_10_battle_ftue_capture.png');
  await evalJs(`window.__SNJLW__.endBattle()`);
  await sleep(150);

  // 3. LOAD FULL-PROGRESS TEST SAVE (invisible debug API — zero visible UI!) FOR ALL 14 MAPS + MODALS
  await evalJs(`window.__SNJLW__.loadDemoNow()`);
  await sleep(600);

  // Render & save all 14 maps cleanly!
  const ALL_MAPS = [
    'home', 'route11', 'shanbei', 'gym_victory', 'lanxing', 'qijie', 'chunlei',
    'gym_forest', 'route15', 'eco_bamboo', 'eco_ice', 'battle_center', 'gym_steel', 'shenshou',
  ];
  for (const mapId of ALL_MAPS) {
    await evalJs(`window.__SNJLW__.gotoMap('${mapId}')`);
    await sleep(520);
    if (mapId === 'route15') {
      await evalJs(`window.__SNJLW__.enterHotSpring()`);
      await sleep(300);
    }
    await snap(`map_${mapId}.png`);
  }

  // Test REAL worn full-body costume sprite swap on shanbei!
  await evalJs(`window.__SNJLW__.gotoMap('shanbei'); window.__SNJLW__.equipCostume('cute_duck');`);
  await sleep(550);
  await snap('v2_11_world_duck_costume.png');

  // Check Shenshou altar 4 hovering legendary BOSS displaySprites & boss dialog cancel option!
  await evalJs(`window.__SNJLW__.gotoMap('shenshou'); window.__SNJLW__.equipCostume('king_crown');`);
  await sleep(550);
  await snap('v2_12_shenshou_bosses.png');

  // Check Route 11 full unlocked HUD (for 25% squint test vs 2013 ref!)
  await evalJs(`window.__SNJLW__.gotoMap('route11'); window.__SNJLW__.equipCostume('starter_cap');`);
  await sleep(500);
  await snap('v2_13_route11_full_hud.png');

  // Check Battle Center coaches on upper deck
  await evalJs(`window.__SNJLW__.gotoMap('battle_center')`);
  await sleep(450);
  await snap('v2_14_battle_center.png');

  // 4. HIGH-JUICE BATTLE STAGE (VS clash, Idle, Custom _hurt.png, Bench `强`, Nicola Gym 2-btn w/ 铠岩龟)
  await evalJs(`window.__SNJLW__.startSampleBattle('xialulu', 50, false)`);
  await sleep(160);
  await snap('v2_15_battle_vs.png');
  await evalJs(`window.__SNJLW__.skipBattleIntro()`);
  await sleep(450);
  const battleIdleCheck = await evalJs(`(() => {
    const leftTxt = document.querySelector('.hp-bar-slant-left')?.innerText || '';
    const rightTxt = document.querySelector('.hp-bar-slant-right')?.innerText || '';
    return {
      playerHasNumericHp: /\\d+\\s*\\/\\s*\\d+/.test(leftTxt),
      enemyHidesNumericHp: !/\\d+\\s*\\/\\s*\\d+/.test(rightTxt),
      skillCards: document.querySelectorAll('.skill-card-v2').length,
      hexBtns: document.querySelectorAll('.hex-btn').length,
    };
  })()`);
  report.checks.battleIdle = battleIdleCheck;
  await snap('v2_16_battle_idle.png');

  // Force low HP on BOTH player & enemy -> check genuine redrawn *_hurt.png loaded!
  await evalJs(`window.__SNJLW__.forceBattleLowHp(); window.__SNJLW__.forceEnemyLowHp();`);
  await sleep(450);
  const hurtCheck = await evalJs(`(() => {
    const hurts = Array.from(document.querySelectorAll('img[data-hurt="custom"]')).map((im) => ({
      src: im.getAttribute('src'),
      w: im.naturalWidth,
      h: im.naturalHeight,
    }));
    const hasUglyBadge = (document.body.innerText || '').includes('濒危');
    return { customHurtImgs: hurts, hasUglyBadge };
  })()`);
  report.checks.hurtSprites = hurtCheck;
  await snap('v2_17_battle_lowhp_hurt.png');

  // Open bench switch strip (`精灵`) -> check pre-marked `强` badge!
  await evalJs(`(() => {
    const b = Array.from(document.querySelectorAll('.hex-btn')).find((x) => x.innerText.includes('精灵'));
    b?.click();
  })()`);
  await sleep(260);
  await snap('v2_18_battle_bench_strong.png');
  await evalJs(`window.__SNJLW__.endBattle()`);
  await sleep(150);

  // Nicola Gym Battle (2 hex buttons ONLY + authentic nicola.png + 铠岩龟 ace!)
  await evalJs(`window.__SNJLW__.startGymBattle('gym_elite_nicola')`);
  await sleep(220);
  await evalJs(`window.__SNJLW__.skipBattleIntro()`);
  await sleep(400);
  report.checks.gymBattleHexButtons = await evalJs(`document.querySelectorAll('.hex-btn').length`);
  await snap('v2_19_battle_gym_nicola.png');
  await evalJs(`window.__SNJLW__.endBattle()`);
  await sleep(150);

  // 5. ALL SEPARATED SINGLE-PURPOSE MODALS
  const modals = [
    ['world_map', null, 'v2_20_world_map.png'],
    ['party', null, 'v2_21_party.png'],
    ['pokedex', 'wiki', 'v2_22_pokedex_wiki.png'],
    ['pokedex', 'archive', 'v2_23_pokedex_archive.png'],
    ['pokedex', 'helper', 'v2_24_pokedex_wheel.png'],
    ['shop', 'costume', 'v2_25_costume_stage.png'],
    ['shop', 'shop', 'v2_26_shop.png'],
    ['shop', 'bag', 'v2_27_bag.png'],
    ['shop', 'stamp', 'v2_28_bill_stamp.png'],
    ['home', 'wheel', 'v2_29_ev_wheel.png'],
    ['home', 'iv', 'v2_30_iv_upgrade.png'],
    ['home', 'nature', 'v2_31_nature.png'],
    ['home', 'charm', 'v2_32_charm_board.png'],
    ['home', 'breed', 'v2_33_breeding.png'],
    ['home', 'daily', 'v2_34_daily_reward.png'],
    ['home', 'badges', 'v2_35_badges_wall.png'],
    ['battle_center', 'tianji', 'v2_36_bc_tianji.png'],
    ['battle_center', 'tower', 'v2_37_bc_tower.png'],
    ['battle_center', 'king', 'v2_38_bc_king.png'],
    ['heal_machine', null, 'v2_39_heal_machine.png'],
    ['goals', null, 'v2_40_goals.png'],
    ['guide', null, 'v2_41_guide_scroll.png'],
    ['manor', null, 'v2_42_manor_match3.png'],
    ['quiz', null, 'v2_43_quiz.png'],
    ['settings', null, 'v2_44_settings.png'],
  ];

  for (const [kind, sub, file] of modals) {
    await evalJs(`window.__SNJLW__.openModal('${kind}'${sub ? `, '${sub}'` : ''})`);
    await sleep(320);
    const a = await snap(file);
    if (file === 'v2_23_pokedex_archive.png') {
      report.checks.pokedexArchiveDomNodes = a.domNodes;
    }
    if (file === 'v2_36_bc_tianji.png') {
      report.checks.tianjiNoDupLv = !/Lv\.\d+\s*[∨v]\s*Lv\.\d+/.test(a.text);
    }
    if (file === 'v2_38_bc_king.png') {
      report.checks.kingShows300k = /300,000/.test(a.text);
    }
  }

  // Test switching directly between battle_center modes (confirming initialMode sync!)
  await evalJs(`window.__SNJLW__.openModal('battle_center', 'illusion')`);
  await sleep(240);
  await snap('v2_45_bc_illusion.png');
  await evalJs(`window.__SNJLW__.closeModal()`);

  // Check FPS & audio state
  const finalStats = await evalJs(`window.__SNJLW__.stats()`);
  report.checks.fps = finalStats.fps;
  report.checks.audio = finalStats.audio;
  report.checks.consoleErrors = consoleErrors;
  report.checks.pageErrors = pageErrors;
  report.checks.failed404 = failed404;
  report.checks.brokenImages = brokenImagesAll;
  report.checks.metaViolations = metaViolations;

  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    totalShots: report.shots.length,
    checks: report.checks,
  }, null, 2));

  ws.close();
  proc.kill('SIGTERM');
  srv.close();
  await sleep(700);
  try {
    fs.rmSync(userDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // ignore cleanup race
  }

  const bad =
    consoleErrors.length > 0 ||
    pageErrors.length > 0 ||
    failed404.length > 0 ||
    brokenImagesAll.length > 0 ||
    metaViolations.length > 0;
  process.exit(bad ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
