import assert from 'node:assert/strict';
import { globals } from './globals.mjs';
export { router } from './load-router.mjs';

export const PREF = 'snjlw_asset_mirror_pref';
export const CACHE = 'snjlw_asset_probe_v2';
export const START = Date.UTC(2024, 0, 1);
export const EDGE = 'https://edge.invalid/cdn';
export const BACKUP = 'https://backup.invalid/release';
export const CONFIG = {
  VITE_ASSET_MIRRORS: 'edge|Edge|' + EDGE + '|range+qv, backup|Backup|' + BACKUP,
  VITE_ASSET_VERSION: 'r7',
};
export const SIGNATURE = 'r7|edge=' + EDGE + ',backup=' + BACKUP;
export const cached = (overrides = {}) => JSON.stringify({
  sig: SIGNATURE,
  ts: START,
  ranked: ['backup', 'edge', 'origin'],
  rtts: { backup: 17, edge: 65, origin: 30 },
  webp: false,
  ...overrides,
});

export function storage(data = {}) {
  const map = new Map(Object.entries(data));
  const writes = [];
  return {
    writes,
    getItem(key) { return map.get(key) ?? null; },
    removeItem(key) { map.delete(key); },
    setItem(key, value) {
      writes.push(key);
      map.set(key, String(value));
    },
  };
}

export const blocked = {
  getItem() { throw new Error('Storage unavailable'); },
  setItem() { throw new Error('Quota exceeded'); },
  removeItem() { throw new Error('Storage unavailable'); },
};

export function browser(t, { local = storage(), session = storage(), images = true, highRes = true } = {}) {
  const location = new URL('https://game.invalid/');
  const listeners = { error: [], load: [] };
  const timers = new Map();
  let serial = 0;
  let now = START;
  const clock = {
    setTimeout(callback, ms) {
      timers.set(++serial, { at: now + ms, callback });
      return serial;
    },
    clearTimeout(id) { timers.delete(id); },
  };
  const requests = [];
  const urls = [];
  class Img {
    dataset = {};
    constructor(src = null) { this.attr = src; }
    getAttribute(name) { return name === 'src' ? this.attr : null; }
    set src(url) { this.attr = url; urls.push(url); requests.push(this); }
    get src() { return this.attr ? new URL(this.attr, location.href).href : ''; }
    succeed(width = 1, height = 1) {
      this.width = this.naturalWidth = width;
      this.height = height;
      this.onload?.();
    }
    fail() { this.onerror?.(); }
  }
  const document = {
    addEventListener(name, callback, capture) {
      listeners[name].push({ callback, capture });
    },
  };
  const win = { ...clock, location, localStorage: local, sessionStorage: session };
  globals(t, {
    window: win, document, HTMLImageElement: Img, Image: images ? Img : undefined,
    performance: highRes ? { now: () => now - START } : undefined,
  });
  t.mock.method(Date, 'now', () => Math.floor(now));
  return {
    win, local, session, listeners, requests, Img,
    urls: () => urls.slice(),
    delays: () => Array.from(timers.values(), item => item.at - now).sort((a, b) => a - b),
    fire(event, target) {
      let stops = 0;
      for (const { callback, capture } of listeners[event]) {
        assert.equal(capture, true);
        callback({ target, stopImmediatePropagation: () => { ++stops; } });
      }
      return stops;
    },
    advance(ms) {
      const to = now + ms;
      for (;;) {
        const next = Array.from(timers.entries()).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > to) break;
        const [id, { at, callback }] = next;
        timers.delete(id);
        now = at;
        callback();
      }
      now = to;
    },
  };
}

export async function flush() {
  await new Promise(resolve => setImmediate(resolve));
}

// Images and timers only run when a test fires them. Once their microtasks
// drain, a winning probe must already have made its decision visible to callers.
export async function readyAfterEvents(router, startup) {
  const checkpoint = flush().then(() => {
    const snapshot = router.getAssetRouterSnapshot();
    assert.equal(snapshot.initialized, true, 'the router must be ready without another image or timer');
    return snapshot;
  });
  const [announced, visible] = await Promise.all([startup, checkpoint]);
  assert.deepEqual(announced, visible);
  return announced;
}

export function restoreCachedRouter(router, b) {
  const startup = router.initAssetRouter();
  assert.deepEqual(b.urls(), [], 'a complete cache hit must not launch probes');
  return readyAfterEvents(router, startup);
}
