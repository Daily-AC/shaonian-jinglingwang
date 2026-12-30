// Run after a local-assets build. Requires playwright-core (e.g. via NODE_PATH).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createServer } from 'vite';
import { resolveChromeBinary } from './lib/cdp-chrome.mjs';
import { createAppServer } from '../dist-server/server/app.js';
import { TOUR_BADGES } from '../src/data/exp1World.ts';
import { createSpriteInstance } from '../src/engine/core.ts';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const out = '.shots/feedback-v3';
mkdirSync(out, { recursive: true });
const app = createAppServer({ dbPath: ':memory:', distDir: 'dist', host: '127.0.0.1' });
let browser, url;
const shot = (page, name) => page.screenshot({ path: out + '/' + name + '.png' });
const skill = '[data-v2-skill]:enabled';
const card = '[data-v2-outcome="victory"] .v2-pb-frame-wrap';
const continueBtn = '[data-v2-pb-action="continue"]';
async function sample(page, selector, name) {
  await page.locator(selector).waitFor();
  await page.waitForTimeout(600);
  const stats = await page.locator(selector).evaluate(async (el, sel) => {
    const initial = el.getBoundingClientRect();
    const start = performance.now();
    let drift = 0,
      minOpacity = 1,
      replaced = false,
      frames = 0;
    do {
      const rect = el.getBoundingClientRect();
      drift = Math.max(drift, Math.abs(initial.x - rect.x), Math.abs(initial.y - rect.y));
      minOpacity = Math.min(minOpacity, Number(getComputedStyle(el).opacity));
      replaced ||= el !== document.querySelector(sel) || document.querySelectorAll(sel).length !== 1;
      frames++;
      await new Promise(requestAnimationFrame);
    } while (performance.now() - start < 3100);
    return { frames, drift, minOpacity, replaced };
  }, selector);
  console.log(name, stats);
  await shot(page, name);
  assert.ok(stats.frames > 5 && !stats.replaced && stats.minOpacity >= 0.99 && stats.drift < 1);
}

async function starter(page) {
  let queuedEvs;
  page.on('websocket', (ws) =>
    ws.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string' || !payload.includes('pvp_queue_join')) return;
      const frame = JSON.parse(payload);
      if (frame.type === 'pvp_queue_join') queuedEvs = frame.fairBuilds[0].evs;
    }),
  );
  await page.goto(url);
  await page.locator('button[aria-label="注册账号"]').click();
  const password = randomUUID();
  await page.locator('[name=username]').fill('qa_' + password.slice(0, 8));
  await page.locator('[name=password]').fill(password);
  await page.locator('[name=confirmPassword]').fill(password);
  await page.locator('button[aria-label="确认注册"]').click();
  const click = (re) => page.locator('button').filter({ hasText: re }).first().click();
  await click(/创建新角色|新建角色/);
  await click(/快速进入/);
  const input = page.locator('input[type=text]').first();
  for (let i = 0; i < 50 && !(await input.isVisible()); i++) {
    await page
      .locator('button')
      .filter({ hasText: /跳过|开始冒险|直接进入/ })
      .first()
      .click({ timeout: 300 })
      .catch(() => {});
  }
  await input.fill('小趣');
  await click(/签字出发|下一步|挑选.*伙伴|选择.*精灵|确认登记|前往选宠/);
  await click(/火芯兔/);
  await click(/就决定是你|确认选择|开始冒险|带.*出发|确定/);
  await page.locator('.hud-map-pill').waitFor();
  await page.waitForTimeout(1000);
  const dialogue = page.locator('.w24-dlg-box');
  for (let i = 0; i < 14 && (await dialogue.isVisible()); i++) {
    const stay = page
      .locator('button')
      .filter({ hasText: /先在小屋转转|先逛逛|稍后再说/ })
      .first();
    if (await stay.isVisible()) await stay.click();
    else await dialogue.evaluate((el) => el.click());
    await page.waitForTimeout(330);
  }
  assert.equal(await page.evaluate(() => window.__SNJLW__.getSave().party[0].speciesId), 'huoxintu');
  const r = await page.locator('canvas[aria-label*="小屋"]').boundingBox();
  await page.mouse.click(r.x + (r.width * 585) / 960, r.y + (r.height * 306) / 560);
  await dialogue.waitFor();
  for (let i = 0; i < 8; i++) {
    if (await page.getByText('立刻切磋', { exact: false }).first().isVisible()) {
      await click(/立刻切磋/);
      break;
    }
    await dialogue.evaluate((el) => el.click());
    await page.waitForTimeout(330);
  }
  await page.locator(skill).first().waitFor();
  for (let i = 0; i < 12; i++) {
    await page
      .locator(skill + ',' + card)
      .first()
      .waitFor();
    if (await page.locator(card).isVisible()) break;
    await page
      .locator(skill)
      .evaluateAll((buttons) =>
        buttons.find((b) => Number(b.querySelector('.v2-bat-skill-v')?.innerText) > 0)?.click(),
      );
    await page.waitForTimeout(440);
  }
  await sample(page, card, '71-xiaowu');
  await page.locator(continueBtn).click();
  await page.waitForFunction(() => window.__SNJLW__.stats().tutorialStep === 1);
  await page.waitForTimeout(600);
  assert.equal(await page.locator(card).count(), 0);
  await claimAndFight(page, '67-cloud');

  // Exercise the arena's real builder and transport against the isolated server.
  await page.evaluate(() => window.__SNJLW__.openModal('pvp', 'builder'));
  await page.getByText('努力分配', { exact: true }).click();
  await page.getByText('全部清零').click();
  for (const stat of ['体力', '攻击', '速度']) {
    await page.getByLabel(stat + '努力值数字输入').fill('170');
  }
  await shot(page, '47-builder');
  await page.getByText('保存队伍', { exact: true }).click();
  await page.getByText('去开战', { exact: true }).click();
  await page.getByText('取消匹配', { exact: true }).click();
  assert.deepEqual(queuedEvs, { hp: 170, atk: 170, spd: 170, def: 0, spatk: 0, spdef: 0 });
  console.log('PASS builder EVs in queue frame', queuedEvs);
}

// Recreate a fresh, value-identical settlement snapshot on each parent tick.
async function rerender(page) {
  const html = `<div id="app"></div><script type="module">
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { BattleVictoryPlate } from '/src/v2/postbattle/BattleSettlementV2.tsx';
    import { createSpriteInstance } from '/src/engine/core.ts';
    const root = createRoot(document.getElementById('app'));
    const summary = { kind:'victory', heroPet:createSpriteInstance('huoxintu', 5), enemyName:'小武',
      expGained:30, pearlsGained:0, evPoolGained:0, levelUp:null };
    const render = () => root.render(React.createElement(BattleVictoryPlate, {
      summary:structuredClone(summary), onContinue:()=>{}, standalone:true,
    }));
    render();
    setInterval(render, 1000);
  </script>`;
  const vite = await createServer({
    configFile: false,
    envFile: false,
    logLevel: 'error',
    cacheDir: out + '/vite-cache',
    server: { host: '127.0.0.1', port: 47916, hmr: false },
    optimizeDeps: { include: ['react', 'react-dom/client', 'gsap', 'react/jsx-dev-runtime'] },
    plugins: [
      {
        name: 'test-plate',
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            if (req.url !== '/plate.html') return next();
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(await server.transformIndexHtml(req.url, html));
          });
        },
      },
    ],
  });
  try {
    await vite.listen();
    await page.goto(vite.resolvedUrls.local[0] + 'plate.html');
    await sample(page, '.v2-pb-frame-wrap', '71-snapshot');
  } finally {
    await vite.close();
  }
}

async function demo(page) {
  await page.goto(url);
  await page.waitForFunction(() => !!window.__SNJLW__?.loadDemoNow);
  await page.evaluate(() => {
    window.localStorage.setItem('snjlw_battle_speed_v1', '4');
    window.__SNJLW__.loadDemoNow();
    const save = window.__SNJLW__.getSave();
    save.questIndex = 99;
    save.v3.simDayOffset = 0;
  });
  await page.locator('.hud-map-pill').waitFor();
}
// The landscape world canvas stays mounted under full-screen activities.
// Exercise real touch and focus restoration when switching via the album.
async function portraitRooms(page) {
  await demo(page);
  await page.evaluate(() => window.__SNJLW__.gotoMap('home'));
  const tap = name => page.getByRole('button', { name, exact: true }).tap();
  const full = async selector => {
    const root = page.locator(selector);
    await root.waitFor();
    assert.deepEqual(await root.boundingBox(), { x: 0, y: 0, ...page.viewportSize() });
  };
  await tap('前往精灵庄园（每日召唤）');
  await full('.courtyard');
  assert.equal(await page.locator('.mob-gh-portrait-wrap:visible').count(), 0);
  const facilities = await page.locator('[data-manor]').evaluateAll(nodes => nodes.map(node => {
    const { left, top, right, bottom } = node.getBoundingClientRect();
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    return { left, top, right, bottom, hit: node.contains(hit) };
  }));
  assert.equal(facilities.length, 4);
  for (const [i, a] of facilities.entries()) {
    assert.ok(a.hit);
    for (const b of facilities.slice(i + 1)) {
      assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
    }
  }
  await tap('返回我的小屋');
  await tap('小屋百宝箱');
  await tap('精彩活动');
  await tap('切换活动');
  await page.locator('[data-activity-tab="dragon"]').tap();
  await page.locator('.dragon-altar').waitFor();
  await full('.sc-scene');
  const back = page.locator('.sc-back');
  assert.ok((await back.boundingBox()).x >= 8);
  await back.tap();
  await page.locator('.dragon-altar').waitFor({ state: 'detached' });
  await checkManorHomeHint(page);
  await checkManorRewardExit(page);
  await checkManorOverlaySafety(page);
}

// A focused hint can sit over a facility even when the five dock buttons
// themselves do not overlap. Check both the labels and the real hit targets.
async function checkManorHomeHint(page) {
  await demo(page);
  await page.evaluate(() => window.__SNJLW__.gotoMap('home'));
  const enter = page.getByRole('button', { name: '前往精灵庄园（每日召唤）' });
  const home = page.getByRole('button', { name: '返回我的小屋', exact: true });
  const cook = page.locator('[data-manor="manor_cook"]');
  const kitchen = page.getByRole('button', { name: '关闭庄园厨房' });
  const views = [[320, 321], [320, 480], [390, 391], [320, 568, true], [390, 844, true]];
  for (const [width, height, fullText] of views) {
    await page.setViewportSize({ width, height });
    await enter.tap();
    await home.waitFor();
    assert.equal(await home.getAttribute('aria-keyshortcuts'), 'H');
    for (let i = 0; i < 32 && !(await home.evaluate(el => el.matches(':focus-visible'))); i++) {
      await page.keyboard.press('Tab');
    }
    const result = await home.evaluate(el => {
      const sign = el.querySelector('.courtyard-sign');
      const label = sign.offsetWidth ? sign : el.querySelector('span');
      const r = label.getBoundingClientRect();
      const stove = document.querySelector('[data-manor="manor_cook"]').getBoundingClientRect();
      const fractions = [0.05, 0.5, 0.95];
      const hits = fractions.every(x => fractions.every(y =>
        el.contains(document.elementFromPoint(r.left + r.width * x, r.top + r.height * y))));
      return {
        focused: el.matches(':focus-visible'), text: label.innerText, hits,
        center: [r.left + r.width / 2, r.top + r.height / 2],
        clear: r.top >= stove.bottom || r.right <= stove.left || r.left >= stove.right || r.bottom <= stove.top,
      };
    });
    assert.ok(result.focused);
    assert.match(result.text, fullText ? /返回我的小屋/ : /回家|返回我的小屋/);
    assert.match(result.text, /H/);
    await page.touchscreen.tap(...result.center);
    await enter.or(kitchen).waitFor();
    const wrongRoom = await kitchen.isVisible();
    assert.ok(result.clear && result.hits && !wrongRoom, JSON.stringify({ width, height, result, wrongRoom }));
    await enter.tap();
    await cook.waitFor();
    if (width === 320 && height === 321) await page.touchscreen.tap(78, 248);
    else await cook.tap();
    await kitchen.click();
    await home.tap();
    await enter.waitFor();
  }
}

// The browser can dispatch a touch click to the canvas even when pointerup
// still targets the button. Hold a real contact across the reward's removal.
async function checkManorRewardExit(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await demo(page);
  await page.evaluate(() => {
    const game = window.__SNJLW__;
    const save = game.getSave();
    save.flags.tutorialStep = 5;
    save.questIndex = 4;
    save.completedQuests = save.completedQuests.slice(0, save.questIndex);
    game.gotoMap('manor');
  });
  const dialogue = page.getByRole('button', { name: '点击继续，或按空格继续' });
  await dialogue.waitFor();
  await page.keyboard.press('Space');
  const reward = page.locator('.sn-loot-toast');
  await reward.waitFor();
  const home = page.getByRole('button', { name: '返回我的小屋', exact: true });
  const sign = home.locator('.courtyard-sign');
  const focusSign = async () => {
    for (let i = 0; i < 32 && !(await home.evaluate(el => el.matches(':focus-visible'))); i++) {
      await page.keyboard.press('Tab');
    }
    await sign.waitFor();
    return sign.boundingBox();
  };
  const box = await focusSign();
  const events = await page.evaluateHandle(() => {
    const log = [];
    for (const type of ['pointerdown', 'pointerup', 'click']) {
      document.addEventListener(type, e => {
        const button = e.target.closest('button');
        log.push([type, button?.getAttribute('aria-label') === '返回我的小屋']);
      }, { passive: true, capture: true });
    }
    return log;
  });
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const returned = () => page.waitForFunction(() => {
    const { mapId, activeModal } = window.__SNJLW__.stats();
    return mapId === 'home' && !activeModal;
  });
  await touch('touchStart', { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  assert.ok(await reward.isVisible());
  await reward.waitFor({ state: 'detached' });
  const held = await sign.boundingBox();
  await touch('touchEnd');
  await page.waitForFunction(log => log.length >= 3, events);
  const tap = [['pointerdown', true], ['pointerup', true], ['click', true]];
  assert.deepEqual(await events.jsonValue(), tap);
  assert.deepEqual(held, box);
  await returned();

  // A tiny slide onto the ground must not click it or consume the next tap.
  await page.evaluate(() => window.__SNJLW__.gotoMap('manor'));
  const edge = await focusSign();
  const x = edge.x + edge.width / 2;
  await touch('touchStart', { x, y: edge.y + 1 });
  await touch('touchMove', { x, y: edge.y - 3 });
  await touch('touchEnd');
  await cdp.detach();
  await home.tap();
  await returned();
  assert.deepEqual((await events.jsonValue()).slice(3), [...tap.slice(0, 2), ...tap]);
}

// Use only the part of the door inside the safe area. Chromium reports the
// simulated insets but can still activate content under a physical notch.
async function checkManorOverlaySafety(page) {
  const cdp = await page.context().newCDPSession(page);
  const problems = [];
  await demo(page);
  const door = page.getByRole('button', { name: '进入小屋', exact: true });
  for (const [width, height, side, bottom, minWidth, minHeight] of [
    [391, 390, 47, 21, 40.6, 63.8],
    [568, 320, 44, 34, 59, 59.2],
    [667, 375, 0, 34, 69.2, 74.8],
  ]) {
    await page.setViewportSize({ width, height });
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: side, right: side, bottom } });
    await page.evaluate(() => window.__SNJLW__.gotoMap('manor'));
    await door.waitFor();
    await page.waitForFunction(() => {
      const stage = document.querySelector('.stage-scaler');
      return Math.abs(stage.offsetWidth - Math.min(innerWidth, innerHeight * 16 / 9)) < 1;
    });
    const area = await door.evaluate((button, { side, bottom }) => {
      const sign = button.querySelector('.courtyard-sign').getBoundingClientRect();
      const rect = button.getBoundingClientRect();
      const x = Math.max(side, rect.left);
      const y = Math.max(0, rect.top);
      const w = Math.max(0, Math.min(rect.right, innerWidth - side) - x);
      const h = Math.max(0, Math.min(rect.bottom, innerHeight - bottom) - y);
      const visible = sign.width > 0 && sign.left >= side && sign.right <= innerWidth - side &&
        sign.top >= 0 && sign.bottom <= innerHeight - bottom;
      return { w, h, visible, center: [x + w / 2, y + h / 2] };
    }, { side, bottom });
    if (!area.visible || area.w < minWidth || area.h < minHeight) {
      problems.push({ width, height, area });
    } else {
      await page.touchscreen.tap(...area.center);
      await page.waitForFunction(() => window.__SNJLW__.stats().mapId === 'home');
    }
  }

  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
  await page.setViewportSize({ width: 390, height: 844 });
  await demo(page);
  await page.evaluate(() => {
    const game = window.__SNJLW__;
    const save = game.getSave();
    save.questIndex = 5;
    save.badges.push('badge_steel');
    game.gotoMap('manor');
  });
  await page.getByRole('button', { name: '点击继续，或按空格继续' }).waitFor();
  await page.keyboard.press('Space');
  const reward = page.locator('.sn-loot-toast');
  await reward.waitFor();
  await reward.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  const box = await reward.boundingBox();
  const point = { x: box.x + box.width * 0.25, y: box.y + box.height * 0.72 };
  const position = await page.evaluate(() => window.__SNJLW__.stats().playerPos);
  const state = () => page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    const { mapId, activeModal, playerPos } = window.__SNJLW__.stats();
    return { map: mapId, modal: activeModal?.kind, position: playerPos };
  });
  await page.touchscreen.tap(point.x, point.y);
  const tapped = await state();
  if (tapped.modal || tapped.map !== 'manor') problems.push({ point, tapped });
  assert.deepEqual(problems, []);
  assert.deepEqual(tapped.position, position);

  // A contact can outlive the transient reward node.
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  assert.ok(await reward.isVisible());
  await reward.waitFor({ state: 'detached' });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
  assert.deepEqual(await state(), tapped);
  await page.locator('[data-manor="manor_cook"]').tap();
  await page.getByRole('button', { name: '关闭庄园厨房' }).click();
  await page.getByRole('button', { name: '返回我的小屋', exact: true }).tap();
  await page.waitForFunction(() => window.__SNJLW__.stats().mapId === 'home');
}

async function springTravel(page, cancel) {
  await demo(page);
  await page.evaluate(() => window.__SNJLW__.gotoMap('home'));
  await page.getByRole('button', { name: '活跃', exact: true }).click();
  await page.locator('.diary-book').click();
  // Hold the real map response beyond the old 700 ms timer, never the spring art.
  const gate = Promise.withResolvers();
  const map = '**/assets/maps/map_route15.jpg*';
  await page.route(map, async route => {
    await gate.promise;
    await route.continue();
  });
  const sign = page.locator('[data-modal="hotspring_sign"]');
  try {
    await Promise.all([
      page.waitForRequest(map),
      page.locator('[data-task="act_hotspring"] button').click(),
    ]);
    if (cancel) await page.keyboard.press('Escape');
    await page.waitForTimeout(1100);
    assert.equal(await page.evaluate(() => window.__SNJLW__.getSave().mapId), 'home');
    assert.equal(await sign.count(), 0);
  } finally {
    gate.resolve();
  }
  await page.waitForFunction(() => window.__SNJLW__.getSave().mapId === 'route15', null, { timeout: 45000 });
  if (!cancel) await sign.waitFor();
  await page.waitForTimeout(900);
  assert.equal(await sign.count(), cancel ? 0 : 1);
  assert.equal(await page.locator('[data-modal="daily_activity"]').count(), 0);
}
async function blessing(page) {
  await demo(page);
  await claimAndFight(page, '67-bill');
}
async function claimAndFight(page, name) {
  await page.evaluate(() => window.__SNJLW__.openModal('shop', 'stamp'));
  await page.locator('[data-v2-bill-blessing]').click();
  await page.getByText('今日生效中').waitFor();
  const date = await page.evaluate(() => window.__SNJLW__.getSave().v3.billBlessingDay);
  assert.ok(date);
  await page.getByLabel('关闭比尔邮票屋').click();
  await page.evaluate(() => window.__SNJLW__.startWeatherBattle());
  await page.locator(skill).first().waitFor();
  await page.waitForTimeout(450);
  await shot(page, name);
  const stages = (await page.locator('.v2-bat-status-cluster').allTextContents()).join('');
  console.log('Claimed', date, 'battle stages', stages);
  assert.match(stages, /大善人.*攻击\+([1-3]).*特攻\+\1/);
  await escapeBattle(page);
  await page.waitForTimeout(400);
  assert.equal(await page.locator('[data-activity-tab], [data-modal="activities_hub"]').count(), 0, 'non-hub battle opened the hub');
}
async function escapeBattle(page) {
  await page.locator('.v2-bat-hex-btn--run').click();
  await page.locator('button').filter({ hasText: '确认离开' }).click();
  await page.locator('.v2-bat-root').waitFor({ state: 'detached' });
}
async function release(page) {
  await demo(page);
  const pets = Array.from({ length: 3 }, () => createSpriteInstance('huoxintu', 5, { crownTarget: 2, isShiny: false }));
  await page.evaluate((list) => {
    window.__SNJLW__.getSave().storage = list;
    window.__SNJLW__.openModal('party');
  }, pets);
  const read = () =>
    page.evaluate(() => {
      const api = window.__SNJLW__;
      return {
        power: api.stats().trainerCp,
        released: api.getSave().v3.releasedCount,
        left: api.getSave().storage.length,
      };
    });
  const before = await read();
  await page.locator('[data-v2-open-storage]').click();
  const cells = page.locator('[data-v2-storage-uid]');
  await cells.first().click();
  await page.getByText('放生精灵', { exact: true }).click();
  await page.getByText('确认放生', { exact: true }).click();
  assert.deepEqual(await read(), { ...before, released: before.released + 1, left: 2 });
  await page.getByText('批量放生', { exact: true }).click();
  await cells.first().click();
  await cells.last().click();
  await page.getByText('确认批量放生').click();
  await page.getByText('确认放生', { exact: true }).click();
  const after = await read();
  console.log('Single and batch release', before, after);
  assert.deepEqual(after, { ...before, released: before.released + 3, left: 0 });
}
async function heal(page) {
  await demo(page);
  await page.evaluate(() => {
    const api = window.__SNJLW__;
    for (const p of api.getSave().party) p.hp = 0;
    api.openModal('activities_hub', 'weather');
  });
  await page.locator('[aria-label="绝版气象馆操作"] .sc-action').click();
  await page.locator('[data-v2-screen="heal"]').waitFor();
  assert.equal(await page.locator('.w3-daily-control, [data-modal="activities_hub"]').count(), 0);
  await page.waitForFunction(() => window.__SNJLW__.getSave().party.every((p) => p.hp > 0));
  await page.getByLabel('关闭精灵治疗仪').click();
  await page.locator('[aria-label="绝版气象馆操作"]').waitFor();
  await shot(page, '90-heal');
  assert.equal(await page.locator('[data-v2-screen="heal"]').count(), 0);
}
async function dream(page, classic) {
  await demo(page);
  await page.evaluate((badges) => {
    window.__SNJLW__.getSave().badges = badges;
    window.__SNJLW__.openModal('activities_hub', 'flip');
  }, TOUR_BADGES);
  await page.getByRole('button', { name: '切换活动' }).click();
  await page.locator('[data-activity-tab=dream]').click();
  if (classic) {
    await page.getByRole('button', { name: '进入怀旧试炼' }).click();
    await page.getByText('开始星光共鸣').click();
    await page.waitForFunction(() => {
      const pos = parseFloat(document.querySelector('.w3-dream-meter span')?.style.left);
      if (pos < 39 || pos > 43 || !pos) return false;
      const stop = [...document.querySelectorAll('button')].find((b) => b.innerText.includes('锁定星光'));
      stop?.click();
      return !!stop;
    });
    await page.getByText('进入虚弱对战').click();
  } else {
    await page.getByRole('button', { name: '进入幻梦（39秒）', exact: true }).click();
    await page.getByText('开始对抗').click({ timeout: 45000 });
    await page.locator('.tour-strike').waitFor();
    for (let i = 0; i < 65 && (await page.locator('.tour-strike').isVisible()); i++) {
      await page.keyboard.press('Space');
      await page.waitForTimeout(140);
    }
  }
  await page.locator(skill).first().waitFor();
  await escapeBattle(page);
  await page.locator(classic ? '.w3-dream-meter' : '.dream-portal .dream-mirror').waitFor();
  await page.waitForTimeout(400);
  await shot(page, classic ? '90-classic' : '90-dream');
}
const grove = '.sc-scene[data-modal="activities_hub"][aria-label="美草鹿传说"] .grove';
async function assertGrove(page) {
  await page.locator(grove + ' .sc-action[data-plate="deer"]').waitFor();
  assert.equal(await page.locator('[role="dialog"]').count(), 1);
  assert.equal(await page.locator('.w3-daily-control, .v2-kit-frame, [data-v2-screen="heal"], .v2-bat-root').count(), 0);
  assert.ok(await page.evaluate(() => {
    const { party } = window.__SNJLW__.getSave();
    return party.length > 0 && party.every((p) => p.hp > 0);
  }));
}
async function legendHeal(page) {
  await demo(page);
  await page.evaluate(() => {
    const api = window.__SNJLW__;
    const save = api.getSave();
    save.stamps = 100;
    for (const p of save.party) p.hp = 0;
    api.openModal('activities_hub', 'meicaolu');
  });
  await page.locator(grove).getByRole('button', { name: '邮票削弱' }).click();
  await page.getByRole('button', { name: '花 100 邮票挑战' }).click();
  await page.locator('[data-v2-screen="heal"]').waitFor();
  assert.equal(await page.locator(grove + ', .v2-bat-root').count(), 0);
  await page.waitForFunction(() => window.__SNJLW__.getSave().party.every((p) => p.hp > 0));
  await shot(page, '90-meicaolu-treatment');
  await page.getByLabel('关闭精灵治疗仪').click();
  await assertGrove(page);
  assert.equal(await page.evaluate(() => window.__SNJLW__.getSave().stamps), 100);
  await shot(page, '90-meicaolu-heal');
}
async function activity(page, tab, outcome) {
  await demo(page);
  const pet =
    outcome === 'lose'
      ? createSpriteInstance('huoxintu', 1)
      : createSpriteInstance('orig_228', 100, { crownTarget: 5 });
  if (outcome === 'lose') pet.hp = 1;
  else {
    pet.evs.spatk = 255;
    pet.evs.spd = 255;
  }
  await page.evaluate((p) => {
    window.__SNJLW__.getSave().party = [p];
    window.__SNJLW__.openModal('activities_hub', 'dragon');
  }, pet);
  await page.getByRole('button', { name: '切换活动' }).click();
  await page.locator('[data-activity-tab="' + tab + '"]').click();
  const legend = tab === 'meicaolu';
  const start = legend
    ? page.locator(grove).getByRole('button', { name: '挑战美草鹿', exact: true })
    : page.locator('[data-scene="activities_hub"] [data-challenge] .sc-action');
  await start.click();
  await page.locator(skill).first().waitFor();
  if (legend) {
    assert.equal(await page.locator('[data-modal="activities_hub"]').count(), 0);
    await shot(page, '90-meicaolu-battle-' + outcome);
  }
  if (outcome === 'escape') {
    await escapeBattle(page);
  } else {
    const exit = page.locator(outcome === 'lose' ? '[data-v2-pb-action="return"]' : continueBtn);
    for (let i = 0; i < 18 && !(await exit.isVisible()); i++) {
      await page
        .locator(skill + ',[data-v2-pb-action]')
        .first()
        .waitFor();
      if (await exit.isVisible()) break;
      await page
        .locator(skill)
        .evaluateAll((bs) => (bs.find((b) => b.dataset.v2Skill === 'tour_385524_10') ?? bs[0])?.click());
      await page.waitForTimeout(450);
    }
    if (legend) await shot(page, '90-meicaolu-result-' + outcome);
    await exit.click();
  }
  await page.locator('.v2-bat-root').waitFor({ state: 'detached' });
  await page.waitForTimeout(850);
  if (legend) {
    await assertGrove(page);
    assert.ok(await start.isVisible(), 'missing legend challenge');
    const wins = await page.evaluate(() => window.__SNJLW__.getSave().v3.legendPity.meicaolu?.attempts ?? 0);
    assert.equal(wins, outcome === 'win' ? 1 : 0);
    assert.equal(await page.locator('.grove-leaf[data-lit="true"]').count(), wins);
    await shot(page, '90-meicaolu-' + outcome);
    console.log('Returned to V3 grove', outcome, { wins });
    return;
  }
  await shot(page, '90-' + tab + '-' + outcome);
  console.log(
    tab,
    outcome,
    'returned to',
    await page
      .locator('[data-scene="activities_hub"] [data-challenge]')
      .getAttribute('aria-label', { timeout: 1000 })
      .catch(() => null),
  );
  assert.ok(await start.isVisible(), 'missing activity');
  if (tab === 'weather') {
    assert.equal(await page.evaluate(() => window.__SNJLW__.getSave().v3.weatherHall.wins), outcome === 'win' ? 1 : 0);
  }
  assert.equal(
    await page.locator('[data-scene="activities_hub"] [data-challenge]').getAttribute('aria-label'),
    { weather: '绝版气象馆操作', king_road: '精灵王之路操作' }[tab],
  );
  assert.equal(await page.locator('[data-v2-screen="heal"]').count(), 0);
  assert.ok(await page.evaluate(() => window.__SNJLW__.getSave().party.some((p) => p.hp > 0)));
}

try {
  ({ url } = await app.listen(0, '127.0.0.1'));
  browser = await chromium.launch({ executablePath: resolveChromeBinary(), args: ['--mute-audio'] });
  for (const [name, check] of Object.entries({
    release,
    starter,
    rerender,
    blessing,
    heal,
    classic: (p) => dream(p, true),
    dream: (p) => dream(p, false),
    escape: (p) => activity(p, 'weather', 'escape'),
    victory: (p) => activity(p, 'weather', 'win'),
    defeat: (p) => activity(p, 'king_road', 'lose'),
    legend: (p) => activity(p, 'meicaolu', 'escape'),
    legendWin: (p) => activity(p, 'meicaolu', 'win'),
    legendLoss: (p) => activity(p, 'meicaolu', 'lose'),
    legendHeal,
    portraitRooms,
    springArrival: (p) => springTravel(p, false),
    springCancel: (p) => springTravel(p, true),
  })) {
    if (process.argv.length > 2 && !process.argv.slice(2).includes(name)) continue;
    const islandHour = (new Date().getUTCHours() + 8) % 24;
    const timezoneId = name !== 'blessing' ? 'Asia/Taipei' : islandHour < 20 ? 'Etc/GMT+12' : 'Pacific/Kiritimati';
    const page = await browser.newPage({
      viewport: name === 'portraitRooms' ? { width: 390, height: 844 } : { width: 1280, height: 720 },
      hasTouch: name === 'portraitRooms',
      timezoneId,
      // Route the first map download through Playwright instead of the service worker.
      serviceWorkers: name.startsWith('spring') ? 'block' : 'allow',
    });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    try {
      await check(page);
      assert.deepEqual(errors, []);
      console.log('PASS', name);
    } catch (e) {
      console.error('FAIL', name, e.message, errors);
      await shot(page, name + '-failed');
      process.exitCode = 1;
    } finally {
      await page.context().close();
    }
  }
} finally {
  await browser?.close();
  await app.close();
}
