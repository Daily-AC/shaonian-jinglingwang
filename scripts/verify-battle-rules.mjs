#!/usr/bin/env node
/**
 * Focused battle fixtures. Mount the same components as the game without an
 * account or database, then use real pointer and keyboard input in Chrome.
 * This covers combat decisions, not progression or a fresh-player journey.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as pause } from 'node:timers/promises';
import { createServer } from 'vite';
import { buildHeadlessChromeArgs, resolveChromeBinary } from './lib/cdp-chrome.mjs';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, '.shots', 'battle-rules');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-battle-'));
const port = Number(process.env.BATTLE_CHECK_PORT || 45421);
const url = 'http://127.0.0.1:' + port + '/battle-check';
const errors = [];
fs.mkdirSync(out, { recursive: true });

const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<link rel="icon" href="data:,">
<body style="margin:0"><div class="viewport-shell"><div class="stage-scaler">
<div class="game-stage" id="stage"></div></div></div>
<script type="module">
import React from 'react';
import { createRoot } from 'react-dom/client';
import '/src/styles/tokens.css';
import '/src/styles/ghibli-ui.css';
import '/src/styles/game.css';
import '/src/styles/j92.css';
import '/src/styles/battle-slice.css';
import { computeStageScale, HD_WIDTH, HD_HEIGHT } from '/src/engine/stageScale.ts';
import { createSpriteInstance } from '/src/engine/core.ts';
import { BattleStage } from '/src/components/BattleStage.tsx';
import { BattleV2Adapter } from '/src/components/BattleV2Adapter.tsx';
import { BattleV2 } from '/src/v2/battle/BattleV2.tsx';
import { PvpBattleView } from '/src/features/pvp/PvpBattleView.tsx';
import { setV2QualityPreference, setV2ReducedMotionPref } from '/src/v2/runtime/qualityManager.ts';
import { buildBattleSnapshot, createSideState } from '/server/pvp/battleResolver.ts';

const stage = document.getElementById('stage');
function fit() {
  const { width, height } = visualViewport;
  const scale = computeStageScale(Math.round(width), Math.round(height), 0);
  stage.parentElement.style.width = HD_WIDTH * scale + 'px';
  stage.parentElement.style.height = HD_HEIGHT * scale + 'px';
  stage.classList.toggle('is-fullscreen', width < HD_WIDTH);
  stage.style.transform = 'scale(' + scale + ')';
}
visualViewport.addEventListener('resize', fit);
addEventListener('resize', fit);
fit();
const root = createRoot(stage);
new MutationObserver(records => {
  if (records.some(r => r.target.classList.contains('v2-bat-wing-frame--hit') ||
      r.target.classList.contains('v2-bat-wing-frame--hit-heavy'))) window.hudShakes++;
}).observe(stage, { subtree: true, attributes: true, attributeFilter: ['class'] });
let run = 0;
window.start = (spec) => {
  window.hudShakes = 0;
  if (spec.quiet) {
    setV2QualityPreference('low');
    setV2ReducedMotionPref('on');
  }
  const { classic, override, pvp, timer = false, hp, skill = 'zhuangji', foeSkill = 'zhuangji',
    weather = 'clear', lead = 'huoxintu', shiny = false, level = 5, count = 3, foeLevel = 50,
    foe = 'huaguanlu', foeShiny = false, blessing = 2, form, secondHp, foeHp, foe2 } = spec;
  // Fix only this fixture's rolls so confusion and recoil happen consistently.
  Math.random = () => spec.roll ?? 0.3;
  const pet = (id, lv, move, rare = false) =>
    createSpriteInstance(id, lv, { crownTarget: rare ? 5 : 3, customSkills: [move], rng: () => 0.4 });
  const first = pet(lead, level, skill, shiny);
  if (spec.emptyPp) {
    first.skillPps[skill] = 0;
    first.skillIds.push('zhuanao');
    first.skillPps.zhuanao = 10;
  }
  if (hp != null) first.hp = hp;
  if (form) first.displaySpeciesId = form;
  const second = pet('boboxiong', 45, 'zhuangji');
  if (secondHp != null) second.hp = secondHp;
  const party = [first, second, pet('youyalu', 45, 'zhuangji')].slice(0, count);
  const enemyTeam = [pet(foe, foeLevel, foeSkill, foeShiny)];
  if (foeHp != null) enemyTeam[0].hp = foeHp;
  if (foe2) enemyTeam.push(pet('bobo', 8, 'zhuangji'));
  window.expectedHp = party.map(p => p.hp);
  window.battle = { current: null };
  window.result = null;
  window.originalParty = party;
  window.partySnapshot = structuredClone(party);
  const config = { mode: spec.mode ?? 'wild', title: '野生遭遇', terrain: 'grass', weather,
    canCatch: spec.canCatch ?? true, allowGentleStrike: spec.gentle, forbidItemsAndRun: spec.blockedItems,
    bgImage: './assets/maps/battle_route11_ghibli.jpg', enemyTeam,
    playerOverrideTeam: override ? party : undefined, canEscape: !spec.forbidRun };
  const props = { key: ++run, config, party, billBlessingStages: blessing, timerEnabled: timer,
    tutorialMode: spec.tutorial, screenShakeEnabled: spec.shake,
    inventory: { pp_elixir: 1, ball_normal: spec.noBalls ? 0 : 3 }, battleDebugRef: window.battle,
    onFinish: (r) => { window.result = r; }, onFallbackClassic: () => { window.battleError = true; } };
  if (spec.delayedSave) {
    window.dismissals = 0;
    props.confirmCapture = () => new Promise(resolve => {
      window.acceptReceipt = () => resolve({ dismiss: () => window.dismissals++, updatePet: () => {} });
    });
  }
  const preset = { ...config, id: 'fixture', mode: 'pvp', buildPlayerParty: () => party, buildEnemyParty: () => enemyTeam,
    turnTimerSec: spec.seconds ?? null, initialBag: [{ itemId: 'ball_normal', count: 3 }], billBlessingStages: blessing };
  if (spec.arena) {
    const side = (side, party) => createSideState({ side, party, nickname: '测试', userId: side === 'p1' ? 1 : 2,
      quwanId: 'test-' + side, rating: 1000 });
    const state = { p1: side('p1', party), p2: side('p2', enemyTeam), mode: 'casual_free', phase: 'active',
      roomId: 'local', turn: 1, weather, turnDeadlineAt: Date.now() + 20000 };
    state.p1.party[0].hp = hp;
    const snapshot = buildBattleSnapshot(state, 'p1', Date.now());
    root.render(React.createElement(PvpBattleView, { key: run, snapshot, connectionStatus: 'connected',
      battleLog: [], opponentDisconnectedUntil: null, lastMatchEnd: null, pendingAction: null, serverTimeOffsetMs: 0 }));
  } else root.render(pvp ? React.createElement(BattleV2, { key: run, preset, onExit: () => {} }) :
    React.createElement(classic ? BattleStage : BattleV2Adapter, props));
  return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))));
};
</script></body></html>`;
const server = await createServer({
  root, configFile: false, envFile: false, logLevel: 'error',
  cacheDir: path.join(out, 'vite-cache'),
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false },
  optimizeDeps: { include: ['react', 'react-dom/client', 'pixi.js', 'gsap', 'react/jsx-runtime', 'react/jsx-dev-runtime'] },
  plugins: [{
    name: 'battle-fixture',
    configureServer(s) {
      s.middlewares.use(async (req, res, next) => {
        if (req.url !== '/battle-check') return next();
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(await s.transformIndexHtml(req.url, html));
      });
    },
  }],
});
let browser, socket;
let id = 0;
const pending = new Map();
function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function read(expression) {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}
async function wait(condition) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (errors.length) throw Error(errors.join('\n'));
    if (await read(condition)) return;
    await pause(45);
  }
  throw Error('Timed out waiting for ' + condition + ': ' + await read('document.body.innerText.slice(-180)'));
}
async function shot(name) {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(data, 'base64'));
}
async function click(css) {
  const selector = JSON.stringify(css);
  const p = await read(`(() => {
    const el = document.querySelector(${selector});
    if (!el || el.disabled) return null;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    return el.contains(document.elementFromPoint(x,y)) ? { x, y } : null;
  })()`);
  assert.ok(p, 'click target blocked or missing: ' + css);
  for (const type of ['mousePressed', 'mouseReleased'])
    await cdp('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount: 1 });
}
async function key(key, code) {
  for (const type of ['keyDown', 'keyUp'])
    await cdp('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code });
}
const ready = 'Boolean(document.querySelector("[data-v2-skill]:enabled"))';
const bench = 'Boolean(document.querySelector("[data-v2-switch-idx]:enabled"))';
const classic = 'window.battle.current?.getSnapshot()';
const speed = '[aria-label="切换战斗倍速"]';
async function reloadFixture() {
  // Page.reload can acknowledge before navigation commits. The old fixture
  // already has a start function, so wait for the new document as well.
  const previous = await read('performance.timeOrigin');
  await cdp('Page.reload', { ignoreCache: true });
  await wait(`performance.timeOrigin !== ${previous} && typeof window.start === "function"`);
}
async function start(spec) {
  await read('start(' + JSON.stringify(spec) + ')');
  if (spec.arena) return wait('document.querySelector(".bf13-pvp-fighter-img")?.complete');
  await wait(spec.classic ? classic + '?.phase === "input"' : ready);
}
async function boot() {
  await server.listen();
  const args = buildHeadlessChromeArgs({ userDir: profile, url: 'about:blank', width: 1280, height: 720 });
  browser = spawn(resolveChromeBinary(), args, { stdio: 'ignore' });
  const info = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 250 && !fs.existsSync(info); i++) await pause(80);
  const debugPort = fs.readFileSync(info, 'utf8').split('\n')[0];
  const targets = await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json();
  socket = new WebSocket(targets.find(p => p.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  socket.addEventListener('message', ({ data }) => {
    const r = JSON.parse(data);
    if (r.method === 'Runtime.exceptionThrown')
      errors.push(r.params.exceptionDetails.exception?.description || r.params.exceptionDetails.text);
    const p = pending.get(r.id);
    if (!p) return;
    pending.delete(r.id);
    if (r.error) p.reject(Error(r.error.message)); else p.resolve(r.result);
  });
  await cdp('Runtime.enable');
  await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.navigate', { url });
  await wait('typeof window.start === "function"');
}

const enemyHp = 'parseInt(document.querySelector("[data-v2-hp=enemy]").innerText,10)';
const hp = 'parseInt(document.querySelector("[data-v2-hp=player]").innerText,10)';
const timer = 'Number(document.querySelector(".v2-bat-pvp-numeral")?.innerText)';
const currentTurn = 'Number(document.querySelector("[data-v2-turn]")?.dataset.v2Turn)';
const speedText = 'document.querySelector(\'[aria-label="切换战斗倍速"]\')?.innerText';
const buffs = 'document.querySelector(".v2-bat-sub-row--player")?.innerText.replaceAll(" ","")';
const name = 'document.querySelector(".v2-bat-name-socket--player").innerText';

async function expectTurn(n) {
  await wait(ready + ' && ' + currentTurn + ' === ' + n);
}
async function chooseNext(useKey = false, fallen = 0) {
  await wait(bench);
  assert.deepEqual(await read('[...document.querySelectorAll("[data-v2-switch-idx]")].map(el => el.disabled)'),
    [0, 1, 2].map(index => index === fallen));
  assert.equal(await read('!!document.querySelector("[data-v2-hex], .v2-bat-pvp-numeral")'), false);
  await key('Escape', 27);
  assert.equal(await read(bench + ' && !document.querySelector("[role=dialog]")'), true);
  if (useKey) await key('3', 51);
  else await click('[data-v2-switch-idx="2"]');
  await expectTurn(2);
  assert.equal(await read(name), '幼芽鹿');
  assert.equal(await read(hp), await read('expectedHp[2]'), 'a forced choice must not grant a free enemy attack');
  assert.match(await read(buffs), /比尔祝福[\s\S]*攻击\+2[\s\S]*特攻\+2/);
}

async function inspectBreakout() {
  await start({ level: 40, foe: 'youyalu', foeShiny: true, foeLevel: 5, roll: 0.99 });
  await pause(950);
  await shot('before-breakout');
  await click('[data-v2-hex=bag]');
  await wait('!!document.querySelector("[data-v2-bag-item=ball_normal]")');
  await click('[data-v2-bag-item=ball_normal]');
  await wait('!!document.querySelector("[data-v2-capture-skip]")');
  await pause(320);
  await key('Escape', 27);
  await expectTurn(2);
  await shot('after-breakout');
  // The orange shiny deer has a broad band of saturated orange pixels.
  // Its green ordinary artwork does not. Measure both real rendered frames.
  const counts = [];
  for (const prefix of ['before', 'after']) {
    const png = fs.readFileSync(path.join(out, prefix + '-breakout.png')).toString('base64');
    counts.push(await read(`(async () => {
      const image = new Image();
      image.src = "data:image/png;base64,${png}";
      await image.decode();
      const c = document.createElement("canvas").getContext("2d");
      c.canvas.width = 220;
      c.canvas.height = 245;
      c.drawImage(image, -830, -236);
      const a = c.getImageData(0, 0, 220, 245).data;
      let n = 0;
      for (let i = 0; i < a.length; i += 4)
        if (a[i] > 200 && a[i+1] > 75 && a[i+1] < 195 && a[i+2] < 72) n++;
      return n;
    })()`));
  }
  console.log('Shiny palette before/after breakout', counts);
  assert.ok(counts[0] > 1000 && counts[1] > counts[0] * 0.8);
}

async function checkBlessingDamage() {
  const damage = [];
  for (const isClassic of [false, true]) {
    const values = [];
    for (const blessing of [0, 2]) {
      await start({ classic: isClassic, level: 30, foeLevel: 40, foeSkill: 'xuqi', blessing });
      const readHp = () => read(isClassic ? classic + '.enemy.hp' : enemyHp);
      const before = await readHp();
      await click(isClassic ? '.battle-hd-skill-card' : '[data-v2-skill]');
      if (isClassic) await wait(classic + '.phase === "input" && ' + classic + '.turnCount === 2');
      else await expectTurn(2);
      values.push(before - await readHp());
    }
    assert.ok(values[0] > 0 && values[1] > values[0], 'Bill blessing affects actual damage');
    damage.push(values);
  }
  console.log('Unboosted and +2 damage by renderer', damage);
  assert.deepEqual(damage[0], damage[1]);
}

async function check() {
  const shiny = { lead: 'kelebing', hp: 1, shiny: true };
  await start({ arena: true, ...shiny });
  assert.match(await read('document.querySelector(".bf13-pvp-fighter-img").src'), /kelebing_shiny\.png/);
  await shot('arena');
  await start({ classic: true, ...shiny });
  assert.match(await read('document.querySelector("img[data-hurt]").src'), /kelebing_shiny\.png/);
  assert.equal(await read(classic + '.player.stages.atk'), 2);
  assert.equal(await read(classic + '.player.stages.spatk'), 2);
  assert.ok(await read('document.body.innerText.includes("比尔祝福")'));
  await shot('classic');
  await click('.battle-hd-skill-card');
  await wait(classic + '.phase === "force_switch"');
  await click('.battle-hd-bench-card:not(:disabled)');
  await wait(classic + '.phase === "input"');
  assert.equal(await read(classic + '.player.stages.atk'), 2);
  assert.equal(await read(classic + '.player.stages.spatk'), 2);
  assert.equal(await read(classic + '.player.hp'), await read('expectedHp[1]'));
  await shot('classic-choice');

  await start({ classic: true, override: true });
  assert.equal(await read(classic + '.player.stages.atk'), 0);
  assert.equal(await read(classic + '.player.stages.spatk'), 0);
  for (const spec of [{ pvp: true }, { override: true }, { blessing: 0 }]) {
    await start(spec);
    assert.doesNotMatch(await read(buffs), /比尔|攻击|特攻/);
  }
  console.log('Classic, HD, arena, override teams and disabled blessing checked');

  const comparable = { level: 30, foeLevel: 40, foeSkill: 'xuqi', timer: true, weather: 'rain' };
  const rounds = [];
  for (const fast of [false, true]) {
    await start(comparable);
    await pause(900);
    if (fast) await click(speed);
    assert.equal(await read(speedText), fast ? '2×' : '1×');
    const before = await read(timer);
    await pause(2160);
    const tick = before - await read(timer);
    assert.ok(tick >= 1 && tick <= 3, 'countdown must use real time: ' + tick);
    await shot(fast ? 'double' : 'normal');
    const t0 = Date.now();
    await click('[data-v2-skill]');
    await expectTurn(2);
    rounds.push(Date.now() - t0);
    assert.equal(await read(timer), 20);
  }
  console.log('Wall time at 1x/2x in ms', rounds);
  assert.ok(rounds[1] < rounds[0] * 0.82, 'double speed must shorten the same round');
  await reloadFixture();
  await start({ classic: true });
  assert.equal(await read(speedText), '2×');
  await click(speed);
  await start({ hp: 1, timer: true, forbidRun: true });
  assert.equal(await read(speedText), '1×');
  await click(speed);
  await key('Escape', 27);
  assert.equal(await read('!!document.querySelector("[role=dialog]")'), false);
  await click('[data-v2-skill]');
  await wait(bench);
  await shot('choose');
  await pause(1150);
  assert.equal(await read(currentTurn), 1);
  await chooseNext();
  await shot('chosen');
  console.log('Speed persisted across reload and both battle views, choice and ESC checked');

  for (const [kind, spec] of [
    ['recoil', { skill: 'fangqi_zhiliao', foeSkill: 'xuqi' }],
    ['confusion', { foeSkill: 'xunxin' }],
    ['poison', { foeSkill: 'judu' }],
    ['both sides', { skill: 'fangqi_zhiliao', foeSkill: 'xuqi', foeHp: 1, foe2: true }],
  ]) {
    await start({ hp: 1, ...spec });
    await click('[data-v2-skill]');
    await chooseNext(true);
    if (spec.foe2) assert.equal(await read('document.querySelector(".v2-bat-name-socket--enemy").innerText'), '波波');
    console.log('Replacement after ' + kind);
  }

  await start({ level: 50, secondHp: 1 });
  await click('[data-v2-hex=party]');
  await wait(bench);
  await click('[data-v2-switch-idx="1"]');
  await wait('!!document.querySelector(".v2-bat-replacement")');
  await chooseNext(false, 1);
  await start({ hp: 1 });
  await click('[data-v2-hex=bag]');
  await wait('!!document.querySelector("[data-v2-bag-item=pp_elixir]")');
  await click('[data-v2-bag-item=pp_elixir]');
  await chooseNext(true);
  await click('[data-v2-hex=run]');
  await wait('!!document.querySelector(".v2-bat-modal-actions button")');
  await key('Escape', 27);
  assert.equal(await read('!!document.querySelector("[role=dialog]")'), false);
  await start({ hp: 1, count: 1 });
  await click('[data-v2-skill]');
  await wait('!!document.querySelector("[data-v2-screen=defeat]")');
  assert.equal(await read(bench), false);
  await key('Escape', 27);
  await wait('window.result !== null');
  assert.equal(await read('window.result.playerDeaths'), 1);
  assert.equal(await read('window.result.outcome'), 'lose');
  console.log('Voluntary switch, item reply, and loss with no replacements checked');
  await inspectBreakout();
  await checkBlessingDamage();

  await start({ pvp: true, seconds: 1, level: 30, foeLevel: 40, foeSkill: 'xuqi', emptyPp: true });
  await expectTurn(2);
  assert.match(await read('document.querySelector("[data-v2-skill=zhuanao]").innerText'), /9\/\d+/);
  console.log('Timeout with an exhausted first skill chose the second skill');

  await cdp('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
  await start({ hp: 1, timer: true, weather: 'rain', lead: 'huobaotu', form: 'huoxintu', shiny: true });
  await pause(950);
  await wait('document.getElementById("stage").getBoundingClientRect().height <= 390');
  await shot('mobile-young');
  await click(speed);
  await click('[data-v2-skill]');
  await wait(bench);
  await shot('mobile-choice');
  await chooseNext();
  console.log('Mobile viewport, juvenile fighter and real pointer selection checked');
}

const wild = { gentle: true, level: 85, foe: 'mianmianqiu', foeLevel: 4, shake: false, roll: 0.1 };
const gentle = '[data-wild-choice=gentle]';
const cancel = '[data-wild-choice=cancel]';
const selectBall = '[data-wild-choice=balls]';
const present = (css) => 'Boolean(document.querySelector(' + JSON.stringify(css) + '))';
const skill = (classicView) => classicView ? '.battle-hd-skill-card' : '[data-v2-skill]';
const ball = (classicView) => classicView ? '[data-battle-item=ball_normal]' : '[data-v2-bag-item=ball_normal]';

async function checkWildEncounters() {
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await reloadFixture();

  for (const isClassic of [false, true]) {
    const base = { ...wild, classic: isClassic };
    const renderer = isClassic ? 'classic' : 'hd';
    const afterTurn = async () => isClassic
      ? wait(classic + '.phase === "input" && ' + classic + '.turnCount === 2')
      : expectTurn(2);
    const readEnemy = () => read(isClassic ? classic + '.enemy.hp' : enemyHp);
    const readPlayer = () => read(isClassic ? classic + '.player.hp' : hp);
    const win = present(isClassic ? '[data-testid=battle-result-win]' : '[data-v2-outcome=victory]');
    const caught = present(isClassic ? '[data-testid=capture-success-card]' : '[data-v2-outcome=captured]');

    for (const excluded of [
      { gentle: false }, { timer: true, tutorial: 'capture' }, { override: true },
      { mode: 'boss' }, { mode: 'gym' }, { noBalls: true }, { canCatch: false },
      { foe2: true }, { blockedItems: true },
    ]) {
      await start({ ...base, ...excluded });
      assert.equal(await read(present('[data-wild-choice]')), false, JSON.stringify(excluded));
    }
    await start(base);
    await click(gentle);
    await wait(present(cancel));
    await key('Escape', 27);
    await wait(present(gentle));
    await click(gentle);
    await click(cancel);
    await click(skill(isClassic));
    await wait(win);
    console.log(renderer, 'mode exclusions and manual cancellation passed');

    await start(base);
    if (!isClassic) {
      const center = await read(`(() => {
        const r = document.querySelector('[data-v2-skill]').getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      })()`);
      // The preceding fixture selected a move at the same position.
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 8, y: 320 });
      await cdp('Input.dispatchMouseEvent', { ...center, type: 'mouseMoved' });
      await wait(present('.v2-bat-skill-tip'));
      assert.ok(await read('document.querySelector(".v2-bat-skill-tip").getBoundingClientRect().left') >= 0);
      await shot('single-skill-tip');
    }
    const originalParty = await read('window.partySnapshot');
    await click(gentle);
    await shot(renderer + '-gentle');
    await click(skill(isClassic));
    await afterTurn();
    assert.equal(await readEnemy(), 1);
    assert.ok(await readPlayer() < originalParty[0].hp, 'gentle mode must not protect the player');
    assert.equal(await read('window.hudShakes'), 0);
    await shot(renderer + '-one-hp');
    await click(selectBall);
    await wait(present(ball(isClassic)));
    await click(ball(isClassic));
    await wait(caught);
    await pause(650);
    await shot(renderer + '-caught');
    await key(isClassic ? 'Enter' : 'Escape', isClassic ? 13 : 27);
    await wait('!!window.result');
    const result = await read('window.result');
    assert.equal(result.outcome, 'caught');
    assert.equal(result.caughtSprite.speciesId, 'mianmianqiu');
    assert.equal(result.consumedItems.ball_normal, 1);
    assert.equal(result.updatedParty[0].skillPps.zhuangji, originalParty[0].skillPps.zhuangji - 1);
    assert.deepEqual(result.updatedParty.map(p => p.uid), originalParty.map(p => p.uid));
    assert.deepEqual(result.updatedParty.map(p => p.skillIds), originalParty.map(p => p.skillIds));
    assert.deepEqual(await read('window.originalParty'), originalParty);
    console.log(renderer, 'hold, counterattack, capture and inventory passed');

    await start({ ...base, hp: 50, foeHp: 5, skill: 'xiaoye_xiqu', foeSkill: 'xuqi' });
    await click(gentle);
    await click(skill(isClassic));
    await afterTurn();
    assert.equal(await readEnemy(), 1);
    assert.equal(await readPlayer(), 52, 'drain is based on the four HP actually removed');
    await click(skill(isClassic));
    await wait(win);
    await start({ ...base, foeHp: 2, skill: 'judu', foeSkill: 'xuqi' });
    await click(gentle);
    await click(skill(isClassic));
    await afterTurn();
    assert.equal(await readEnemy(), 1, 'status damage must leave the promised HP');
    await start({ ...base, foeSkill: 'fangqi_zhiliao' });
    await click(gentle);
    await click(skill(isClassic));
    await afterTurn();
    assert.equal(await readEnemy(), 1, 'wild recoil must also preserve the last HP');
    console.log(renderer, 'single-turn scope, drain, poison and enemy recoil passed');
  }
  await start({ ...wild, pvp: true });
  assert.equal(await read(present('[data-wild-choice]')), false);
  await start({ ...wild, foeHp: 1, delayedSave: true });
  await click(selectBall);
  await wait(present(ball(false)));
  await click(ball(false));
  await wait('typeof window.acceptReceipt === "function"');
  await pause(400);
  assert.equal(await read(present('[data-v2-capture-skip],[data-v2-outcome]')), false);
  await read('window.acceptReceipt()');
  await wait(present('[data-v2-capture-skip]'));
  await click('[data-v2-capture-skip]');
  await wait(present('[data-v2-outcome=captured]'));
  await key('Escape', 27);
  assert.equal(await read('window.dismissals'), 1);
  assert.equal(await read('window.result'), null);
  console.log('Saving precedes the throw. Skip dismisses one receipt without settling twice.');

  await cdp('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
  for (const isClassic of [true, false]) {
    await start({ ...wild, classic: isClassic, skill: 'huohua', roll: 0.01, quiet: true });
    await click(gentle);
    await shot((isClassic ? 'classic' : 'hd') + '-mobile-armed');
    if (!isClassic) {
      const { data } = await cdp('Page.captureScreenshot', {
        format: 'png', clip: { x: 210, y: 146, width: 400, height: 90, scale: 1 },
      });
      const lit = await read(`(async () => {
        const img = new Image();
        img.src = "data:image/png;base64,${data}";
        await img.decode();
        const ctx = document.createElement("canvas").getContext("2d");
        ctx.drawImage(img, 0, 0, 160, 36);
        return ctx.getImageData(0, 0, 160, 36).data.filter((value, i) => i % 4 !== 3 && value > 45).length;
      })()`);
      assert.ok(lit > 160 * 36, 'the low-motion stage must be painted before accepting input');
    }
    await click(skill(isClassic));
    await wait(present(selectBall));
    await click(selectBall);
    await wait(present(ball(isClassic)));
    await click(ball(isClassic));
    await wait(present(isClassic ? '[data-testid=capture-success-card]' : '[data-v2-outcome=captured]'));
    assert.equal(await read('window.hudShakes'), 0);
  }
  console.log('Both battle views caught a burned 1 HP target in a phone viewport, HD with reduced motion and low quality');
}

try {
  await boot();
  await check();
  await checkWildEncounters();
  assert.deepEqual(errors, []);
  assert.equal(await read('Boolean(window.battleError)'), false);
} catch (err) {
  if (socket?.readyState === 1) await shot('failed').catch(() => {});
  throw err;
} finally {
  socket?.close();
  if (browser && browser.exitCode === null) {
    browser.kill('SIGTERM');
    await Promise.race([once(browser, 'exit'), pause(1600)]);
    if (browser.exitCode === null && !browser.signalCode) browser.kill('SIGKILL');
  }
  await server.close();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 4 });
}
