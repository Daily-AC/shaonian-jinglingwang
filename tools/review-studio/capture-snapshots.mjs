#!/usr/bin/env node
/* global process, Buffer, WebSocket, fetch, console, setTimeout */
/**
 * Fast headless Chrome CDP snapshotter for all 61 Review Studio nodes.
 * Opens ONE persistent game page on GAME_PREVIEW_URL and walks nodes via
 * window.__SNJLW__.gotoReviewNode(id), saving crisp 16:9 JPEGs into
 * local/review-annotations/snapshots/<id>.jpg.
 *
 * Usage:
 *   node tools/review-studio/capture-snapshots.mjs
 *   node tools/review-studio/capture-snapshots.mjs --only party_info
 */
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import { clearTimeout } from 'node:timers';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKTREE_ROOT = path.resolve(__dirname, '../..');
const GRAPH_PATH = path.join(__dirname, 'graph.json');

function resolvePrimaryRepoRoot() {
  if (fs.existsSync(path.join(WORKTREE_ROOT, 'research/archive'))) return WORKTREE_ROOT;
  try {
    const commonDir = execSync('git rev-parse --git-common-dir', {
      cwd: WORKTREE_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const resolved = path.resolve(WORKTREE_ROOT, commonDir);
    if (path.basename(resolved) === '.git') return path.dirname(resolved);
  } catch {
    // ignore
  }
  return WORKTREE_ROOT;
}

const PRIMARY_ROOT = resolvePrimaryRepoRoot();
const SNAPSHOTS_DIR = path.join(PRIMARY_ROOT, 'local/review-annotations/snapshots');
fs.mkdirSync(SNAPSHOTS_DIR, { recursive: true });

const GAME_PREVIEW_URL = (process.env.GAME_PREVIEW_URL || 'http://127.0.0.1:8796').replace(/\/+$/, '');
const CHROME_PATH =
  process.env.CHROME ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const args = process.argv.slice(2);
const onlyIdx = args.indexOf('--only');
const onlyId = onlyIdx >= 0 ? args[onlyIdx + 1] : null;

const graph = JSON.parse(fs.readFileSync(GRAPH_PATH, 'utf8'));
const targets = onlyId ? graph.nodes.filter((n) => n.id === onlyId) : graph.nodes;
if (targets.length === 0) {
  console.error(`No matching nodes for --only ${onlyId}`);
  process.exit(1);
}

const CDP_PORT = 9410 + (process.pid % 200);
const PROFILE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-snap-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(
  CHROME_PATH,
  [
    '--headless=new',
    '--mute-audio',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${PROFILE_DIR}`,
    '--window-size=960,540',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

async function waitForWsUrl() {
  for (let i = 0; i < 45; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      // retry
    }
    await sleep(140);
  }
  throw new Error('Chrome CDP failed to start');
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.id = 1;
    this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.id++;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) throw new Error('Preview evaluation failed');
    return res.result?.value;
  }
}

try {
  const wsUrl = await waitForWsUrl();
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });

  const cdp = new CdpClient(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 960,
    height: 540,
    deviceScaleFactor: 1,
    mobile: false,
  });

  await cdp.send('Page.navigate', { url: GAME_PREVIEW_URL + '/' });

  // Wait for __SNJLW__.gotoReviewNode to mount
  for (let i = 0; i < 40; i++) {
    const ready = await cdp.eval(`Boolean(window.__SNJLW__ && typeof window.__SNJLW__.gotoReviewNode === 'function')`);
    if (ready) break;
    await sleep(150);
  }
  if (!await cdp.eval("typeof window.__SNJLW__?.gotoReviewNode === 'function'")) {
    throw new Error('Local review entry unavailable. No new snapshots written.');
  }
  await sleep(600);

  let okCount = 0;
  for (let idx = 0; idx < targets.length; idx += 1) {
    const node = targets[idx];
    const entered = await cdp.eval(`window.__SNJLW__.gotoReviewNode(${JSON.stringify(node.reviewNodeId)})`);
    if (entered !== true) throw new Error('Unknown review scene: ' + node.id);

    const isBattle = node.reviewNodeId.startsWith('battle_') || node.reviewNodeId === 'mega_evo';
    await sleep(isBattle ? 900 : 320);

    // Wait briefly if lazy modal spinner is still active or images decoding
    for (let w = 0; w < 15; w++) {
      const settled = await cdp.eval(`(() => {
        const bodyText = document.body.innerText || '';
        const lazyBusy = bodyText.includes('正在打开') || Boolean(document.querySelector('.lazy-modal-loading'));
        const pendingImgs = Array.from(document.images).filter((i) => !i.complete).length;
        return !!document.querySelector('.game-stage') && !lazyBusy && pendingImgs === 0;
      })()`);
      if (settled) break;
      if (w === 14) throw new Error('Preview did not settle: ' + node.id);
      await sleep(120);
    }

    await sleep(isBattle ? 220 : 120);

    const { data } = await cdp.send('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 86,
    });
    const safe = node.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const outPath = path.join(SNAPSHOTS_DIR, `${safe}.jpg`);
    const tmpPath = `${outPath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(data, 'base64'));
    fs.renameSync(tmpPath, outPath);
    okCount += 1;
  }

  console.log(`CAPTURED_SNAPSHOTS: ${okCount}/${targets.length} -> ${SNAPSHOTS_DIR}`);
  ws.close();
} finally {
  if (chrome.exitCode === null && chrome.signalCode === null) {
    const exited = new Promise(resolve => chrome.once('exit', resolve));
    chrome.kill('SIGTERM');
    const timeout = setTimeout(() => chrome.kill('SIGKILL'), 2500);
    await exited;
    clearTimeout(timeout);
  }
  fs.rmSync(PROFILE_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
}
