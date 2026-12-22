import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { sanitizeChatText } from '../../../shared/protocol.ts';
import { safeClone } from '../../../src/utils/safeClone.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const INDEX_HTML_PATH = path.join(ROOT, 'index.html');
const PROTOCOL_PATH = path.join(ROOT, 'shared/protocol.ts');
const VITE_CONFIG_PATH = path.join(ROOT, 'vite.config.ts');

function extractInlineScripts(html) {
  const scripts = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const attrs = m[1] || '';
    if (/\bsrc\s*=/.test(attrs) || /\btype\s*=\s*["']module["']/i.test(attrs)) continue;
    scripts.push(m[2]);
  }
  return scripts;
}

function createBootHarness(options = {}) {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const scripts = extractInlineScripts(html);
  assert.equal(scripts.length, 2, 'index.html should have 2 inline ES5 boot scripts (head buffer + body watchdog)');

  const elements = new Map();
  function makeEl(id, tagName = 'DIV') {
    const listeners = new Map();
    const attrs = new Map();
    const el = {
      id,
      tagName,
      className: id === 'boot' ? 'boot' : '',
      textContent: id === 'boot-text' ? '正在加载…' : '',
      disabled: false,
      src: '',
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchClick() {
        for (const fn of listeners.get('click') || []) fn({ target: el });
      },
    };
    elements.set(id, el);
    return el;
  }

  const rootEl = makeEl('root');
  const bootEl = makeEl('boot');
  const textEl = makeEl('boot-text');
  const descEl = makeEl('boot-desc', 'P');
  const tipEl = makeEl('boot-tip', 'P');
  const codeEl = makeEl('boot-code');
  const reloadBtn = makeEl('boot-reload', 'BUTTON');
  const clearBtn = makeEl('boot-clear', 'BUTTON');
  let bootAttached = true;

  const winListeners = { error: [], unhandledrejection: [] };
  const timers = new Map();
  let nextTimerId = 1;
  let now = options.startNow ?? 1700000000000;
  let observerCb = null;
  let observerDisconnected = false;

  const beaconCalls = [];
  const fetchCalls = [];
  const reloadCalls = [];
  const replaceCalls = [];
  const unregistered = [];
  const deletedCaches = [];
  const storage = new Map(Object.entries(options.sessionStorage || {}));

  const locationObj = {
    protocol: options.protocol ?? 'https:',
    pathname: options.pathname ?? '/',
    search: options.search ?? '',
    hash: options.hash ?? '',
    reload() { reloadCalls.push(true); },
    replace(url) { replaceCalls.push(url); },
  };

  const navigatorObj = {
    userAgent: options.userAgent ?? 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_2 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
    sendBeacon: options.sendBeacon !== undefined
      ? options.sendBeacon
      : (url, body) => {
          beaconCalls.push({ url, body });
          return options.beaconResult ?? true;
        },
    serviceWorker: options.serviceWorker !== undefined
      ? options.serviceWorker
      : {
          async getRegistrations() {
            return (options.swCount ?? 1) > 0
              ? Array.from({ length: options.swCount ?? 1 }, (_, i) => ({
                  async unregister() {
                    unregistered.push(i);
                    return true;
                  },
                }))
              : [];
          },
        },
  };

  const cachesObj = options.caches !== undefined
    ? options.caches
    : {
        async keys() { return options.cacheKeys ?? ['snjlw-media-v1', 'snjlw-chunks-v2']; },
        async delete(key) {
          deletedCaches.push(key);
          return true;
        },
      };

  const documentObj = {
    getElementById(id) {
      if (id === 'boot' && !bootAttached) return null;
      return elements.get(id) || null;
    },
    getElementsByTagName(tag) {
      if (String(tag).toLowerCase() === 'script') {
        return [{ src: options.entrySrc ?? 'https://game.example/assets/index-AbC12345.js' }];
      }
      return [];
    },
  };

  class FakeMutationObserver {
    constructor(cb) { observerCb = cb; }
    observe() {}
    disconnect() { observerDisconnected = true; }
  }

  const sandbox = {
    console,
    Date: { now: () => now },
    Math,
    JSON,
    String,
    RegExp,
    Promise,
    Error,
    document: documentObj,
    navigator: navigatorObj,
    location: locationObj,
    caches: cachesObj,
    MutationObserver: FakeMutationObserver,
    sessionStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { storage.set(k, String(v)); },
    },
    fetch: options.fetch !== undefined
      ? options.fetch
      : (url, init) => {
          fetchCalls.push({ url, init });
          return Promise.resolve({ ok: true });
        },
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      timers.set(id, { fn, at: now + (ms || 0) });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    addEventListener(type, fn, capture) {
      if (!winListeners[type]) winListeners[type] = [];
      winListeners[type].push({ fn, capture: Boolean(capture) });
    },
    removeEventListener(type, fn, capture) {
      const list = winListeners[type];
      if (!list) return;
      winListeners[type] = list.filter((x) => !(x.fn === fn && x.capture === Boolean(capture)));
    },
  };
  sandbox.window = sandbox;
  if (options.cfg) sandbox.__SNJLW_BOOT_CFG__ = options.cfg;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(scripts[0], ctx);

  function mountBody() {
    vm.runInContext(scripts[1], ctx);
  }

  function emitWindow(type, event) {
    for (const item of (winListeners[type] || []).slice()) {
      item.fn(event);
    }
  }

  function advanceMs(delta) {
    now += delta;
    while (true) {
      let dueId = null;
      let dueEntry = null;
      for (const [id, entry] of timers.entries()) {
        if (entry.at <= now && (!dueEntry || entry.at < dueEntry.at)) {
          dueId = id;
          dueEntry = entry;
        }
      }
      if (dueId === null) break;
      timers.delete(dueId);
      dueEntry.fn();
    }
  }

  function detachBootByReact() {
    bootAttached = false;
    if (observerCb) observerCb([]);
  }

  return {
    sandbox,
    bootEl,
    rootEl,
    textEl,
    descEl,
    tipEl,
    codeEl,
    reloadBtn,
    clearBtn,
    winListeners,
    timers,
    beaconCalls,
    fetchCalls,
    reloadCalls,
    replaceCalls,
    unregistered,
    deletedCaches,
    mountBody,
    emitWindow,
    advanceMs,
    detachBootByReact,
    isObserverDisconnected: () => observerDisconnected,
  };
}

test('index.html inline boot scripts use strict ES5 syntax safe for older iOS Safari', () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const scripts = extractInlineScripts(html);
  assert.equal(scripts.length, 2);

  const forbiddenModernSyntax = [
    ['const/let', /\b(?:const|let)\s+[A-Za-z_$]/],
    ['arrow function', /=>/],
    ['template literal', /`/],
    ['optional chaining', /\?\./],
    ['nullish coalescing', /\?\?/],
    ['class keyword', /\bclass\s+[A-Za-z_$]/],
    ['async/await', /\b(?:async|await)\b/],
    ['regex lookbehind', /\(\?<[=!]/],
  ];

  for (const [idx, code] of scripts.entries()) {
    assert.doesNotThrow(() => new vm.Script(code), `inline script #${idx} must parse cleanly`);
    for (const [label, re] of forbiddenModernSyntax) {
      assert.equal(re.test(code), false, `inline script #${idx} must not use ${label}`);
    }
  }
});

test('boot watchdog captures script load failure, ignores favicon errors, and reports scrubbed v2 telemetry', () => {
  const h = createBootHarness();
  h.mountBody();

  // Non-critical favicon link failure must NOT abort boot
  h.emitWindow('error', { target: { tagName: 'LINK', rel: 'icon', href: 'https://game.example/favicon.svg' } });
  assert.equal(h.bootEl.className, 'boot');
  assert.equal(h.beaconCalls.length, 0);

  // Critical script load failure with sensitive query params must trigger ELI5 state and scrub URL
  h.emitWindow('error', {
    target: { tagName: 'SCRIPT', src: 'https://game.example/assets/v1Boot-abc123.js?token=SECRET_999#frag' },
  });
  assert.equal(h.bootEl.className, 'boot is-failed');
  assert.equal(h.bootEl.getAttribute('data-boot-state'), 'BOOT_SCRIPT_FAIL');
  assert.equal(h.textEl.textContent, '游戏文件没下载完');
  assert.match(h.descEl.textContent, /重新加载/);
  assert.match(h.codeEl.textContent, /BOOT_SCRIPT_FAIL/);
  assert.match(h.codeEl.textContent, /v1Boot-abc123\.js/);
  assert.equal(h.codeEl.textContent.includes('SECRET_999'), false);

  // Telemetry beacon payload conforms to POST /api/t v2 schema
  assert.equal(h.beaconCalls.length, 1);
  assert.equal(h.beaconCalls[0].url, '/api/t');
  const batch = JSON.parse(h.beaconCalls[0].body);
  assert.equal(batch.v, 2);
  assert.equal(batch.bid, 'index-AbC12345.js');
  assert.equal(batch.mob, 1);
  assert.equal(batch.ev.length, 1);
  assert.equal(batch.ev[0][1], 600);
  const ext = JSON.parse(batch.ev[0][6]);
  assert.equal(ext.stage, 'pre_react_boot');
  assert.equal(ext.code, 'BOOT_SCRIPT_FAIL');
  assert.equal(ext.msg.includes('SECRET_999'), false);

  // Listeners removed after first failure (no duplicate reports)
  assert.equal(h.winListeners.error.length, 0);
  assert.equal(h.winListeners.unhandledrejection.length, 0);
});

test('boot watchdog buffers pre-body errors from <head> and classifies init vs dynamic-import rejections', () => {
  // 1) Runtime SyntaxError fired before body script mounts (simulating iOS 15 parse/eval crash)
  const h1 = createBootHarness();
  h1.emitWindow('unhandledrejection', {
    reason: new SyntaxError('Invalid regular expression: invalid group specifier name'),
  });
  h1.mountBody();
  assert.equal(h1.bootEl.getAttribute('data-boot-state'), 'BOOT_INIT_ERR');
  assert.equal(h1.textEl.textContent, '游戏启动时卡住了');
  assert.match(h1.codeEl.textContent, /SyntaxError/);
  assert.equal(h1.beaconCalls.length, 1);

  // 2) Dynamic import network failure rejected as unhandledrejection -> classified as script failure
  const h2 = createBootHarness();
  h2.mountBody();
  h2.emitWindow('unhandledrejection', {
    reason: new TypeError('Failed to fetch dynamically imported module: https://cdn.example/assets/v1Boot-123.js'),
  });
  assert.equal(h2.bootEl.getAttribute('data-boot-state'), 'BOOT_SCRIPT_FAIL');
  assert.equal(h2.textEl.textContent, '游戏文件没下载完');

  // 3) Third-party extension & ResizeObserver noise must be ignored
  const h3 = createBootHarness();
  h3.mountBody();
  h3.emitWindow('error', { message: 'ResizeObserver loop limit exceeded' });
  h3.emitWindow('error', { message: 'Script error.' });
  h3.emitWindow('error', { message: 'boom', filename: 'chrome-extension://abc/content.js' });
  assert.equal(h3.bootEl.className, 'boot');
  assert.equal(h3.beaconCalls.length, 0);
});

test('boot watchdog transitions through slow hint to 22s timeout and falls back to fetch when sendBeacon fails', () => {
  const h = createBootHarness({
    sendBeacon: () => { throw new Error('beacon blocked'); },
  });
  h.mountBody();

  h.advanceMs(8000);
  assert.equal(h.bootEl.className, 'boot');
  assert.equal(h.textEl.textContent, '网络有点慢，正在继续加载…');
  assert.equal(h.fetchCalls.length, 0);

  h.advanceMs(14000);
  assert.equal(h.bootEl.className, 'boot is-failed');
  assert.equal(h.bootEl.getAttribute('data-boot-state'), 'BOOT_TIMEOUT');
  assert.equal(h.textEl.textContent, '等待时间太长了');
  assert.equal(h.fetchCalls.length, 1);
  assert.equal(h.fetchCalls[0].url, '/api/t');
  const batch = JSON.parse(h.fetchCalls[0].init.body);
  assert.equal(batch.ev[0][1], 601);
});

test('clear-cache retry unregisters SW, clears CacheStorage, and replaces URL with fresh _r param', async () => {
  const h = createBootHarness({
    pathname: '/game',
    search: '?foo=1&_r=123&bar=2',
    hash: '#top',
    swCount: 2,
    cacheKeys: ['snjlw-media-v1', 'snjlw-chunks-v2'],
  });
  h.mountBody();
  h.emitWindow('error', { error: new Error('boot crash') });

  h.clearBtn.dispatchClick();
  assert.equal(h.clearBtn.disabled, true);
  assert.equal(h.reloadBtn.disabled, true);
  assert.equal(h.clearBtn.textContent, '正在清理缓存…');

  // Flush microtasks for SW/cache cleanup promises
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));

  assert.deepEqual(h.unregistered, [0, 1]);
  assert.deepEqual(h.deletedCaches, ['snjlw-media-v1', 'snjlw-chunks-v2']);
  assert.equal(h.replaceCalls.length, 1);
  assert.match(h.replaceCalls[0], /^\/game\?foo=1&bar=2&_r=\d+#top$/);

  // Primary reload button still works independently
  const h2 = createBootHarness();
  h2.mountBody();
  h2.emitWindow('error', { error: new Error('boot crash') });
  h2.reloadBtn.dispatchClick();
  assert.equal(h2.reloadCalls.length, 1);
});

test('normal React mount tears down all boot timers, listeners, and observers with zero false alarms', () => {
  const h = createBootHarness();
  h.mountBody();
  assert.equal(h.timers.size, 2);
  assert.equal(h.winListeners.error.length, 1);
  assert.equal(h.winListeners.unhandledrejection.length, 1);

  h.detachBootByReact();
  assert.equal(h.timers.size, 0);
  assert.equal(h.winListeners.error.length, 0);
  assert.equal(h.winListeners.unhandledrejection.length, 0);
  assert.equal(h.isObserverDisconnected(), true);
  assert.equal(h.sandbox.__SNJLW_BOOT_DONE__, undefined);
  assert.equal(h.sandbox.__SNJLW_BOOT_FAIL__, undefined);

  // Advancing well past 22s must not trigger any failure or beacon
  h.advanceMs(60000);
  assert.equal(h.beaconCalls.length, 0);
  assert.equal(h.fetchCalls.length, 0);
});

test('iOS Safari compatibility guards: no lookbehind in protocol, pinned safari14 target, safeClone fallback', () => {
  const protocolSrc = fs.readFileSync(PROTOCOL_PATH, 'utf8');
  assert.equal(/\(\?<[=!]/.test(protocolSrc), false, 'shared/protocol.ts must not contain RegExp lookbehind');

  const viteSrc = fs.readFileSync(VITE_CONFIG_PATH, 'utf8');
  assert.match(viteSrc, /target:\s*\[[^\]]*['"]safari14['"]/);

  // Verify lookbehind-free sanitizeChatText equivalence across tricky boundaries
  assert.equal(sanitizeChatText('sb'), '***');
  assert.equal(sanitizeChatText('sb sb sb'), '*** *** ***');
  assert.equal(sanitizeChatText('asb sba USB sb SB 1sB2'), 'asb sba USB *** *** 1***2');
  assert.equal(sanitizeChatText('操你sb sb操你 nmslsb fucksb'), '****** ****** ***sb ***sb');

  // Verify safeClone works both natively and when structuredClone is absent (iOS Safari < 15.4)
  const original = { id: 'p1', hp: 42, moves: ['a', 'b'], nested: { flag: true } };
  const nativeCopy = safeClone(original);
  assert.deepEqual(nativeCopy, original);
  assert.notEqual(nativeCopy, original);
  assert.notEqual(nativeCopy.nested, original.nested);

  const savedStructuredClone = globalThis.structuredClone;
  try {
    Object.defineProperty(globalThis, 'structuredClone', { value: undefined, configurable: true, writable: true });
    const fallbackCopy = safeClone(original);
    assert.deepEqual(fallbackCopy, original);
    assert.notEqual(fallbackCopy, original);
    assert.notEqual(fallbackCopy.nested, original.nested);
  } finally {
    Object.defineProperty(globalThis, 'structuredClone', {
      value: savedStructuredClone,
      configurable: true,
      writable: true,
    });
  }
});
