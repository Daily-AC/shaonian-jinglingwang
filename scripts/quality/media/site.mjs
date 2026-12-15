import { browser } from './browser.mjs';
import { globals } from './globals.mjs';
import { mediaGraph } from './modules.mjs';

export const READY = 'snjlw_cached_pack_ver_v1';
export const BYTES = 'snjlw_cached_entry_bytes_v1';
export const MEDIA = 'snjlw-media-v1';
export const BASE = 'https://game.invalid/';
export const version = 'test-5';
export const boot = './assets/ui/sign.png';
export const moon = './assets/maps/moon.jpg';
export const tune = './assets/audio/ring.mp3';
export const movie = './assets/video/open.mp4';
export const entry = (path, bytes = 4, pack = 'multiplayer') => ({
  pack, bytes, path, group: path.split('/')[2],
});
export const simple = [entry(boot, 7, 'boot'), entry(moon, 6), entry(tune, 11), entry(movie, 24, 'video')];

export function manifest(entries = simple, tag = version) {
  const packs = Object.fromEntries(['boot', 'multiplayer', 'video'].map(pack => {
    const items = entries.filter(item => item.pack === pack);
    return [pack, { count: items.length, bytes: items.reduce((n, item) => n + item.bytes, 0) }];
  }));
  return {
    version: tag, entries, packs, generatedAt: '2024-01-01T00:00:00Z',
    totalBytes: entries.reduce((n, item) => n + item.bytes, 0),
  };
}

export function payload(size = 4, type = '') {
  const headers = type ? { 'Content-Type': type } : undefined;
  return new Response(new Uint8Array(size).fill(3), { headers });
}

export const requestKey = path => new URL(path, BASE).href;

export function awaitAbort(signal) {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

// Fetch, Cache Storage, local/session storage, SW messaging, clock and document
// visibility are in-memory boundaries. No real origin or browser is touched.
export async function site(t, options = {}) {
  const graph = await mediaGraph(options.env);
  const app = await graph.preloader();
  const b = browser(t, {
    images: false, ...options.browser,
  });
  const requests = [];
  const entries = new Map((options.cached ?? []).map(path => [requestKey(path), null]));
  const opened = [];
  const deleted = [];
  const puts = [];
  const cache = {
    async keys() { return [...entries.keys()].map(url => ({ url })); },
    async put(req, res) {
      puts.push({ req, res });
      entries.set(req.url, res);
    },
  };
  const caches = {
    async open(name) { opened.push(name); return cache; },
    async keys() { return [MEDIA, 'snjlw-media-old', 'other', 'snjlw-session', 'copy-snjlw-media-v1']; },
    async delete(name) { deleted.push(name); return true; },
  };
  if (options.supported !== false) b.win.caches = caches;
  b.win.innerWidth = 1280;
  const doc = new EventTarget();
  doc.hidden = false;
  globalThis.document = doc;
  const data = {
    manifest: manifest(options.items),
    media: () => payload(),
  };
  const fetch = async (url, init) => {
    requests.push({ url, init });
    if (url.startsWith('./assets-manifest.json')) {
      if (data.fetchManifest) return data.fetchManifest(url, init);
      return Response.json(data.manifest);
    }
    return data.media(url, init);
  };
  globals(t, {
    navigator: options.navigator ?? {}, fetch, setTimeout: b.win.setTimeout, clearTimeout: b.win.clearTimeout,
  });
  return {
    ...b, ...graph, app, data, doc, entries, opened, deleted, puts, cacheStorage: cache, caches,
    calls: requests,
    fetches: () => requests.map(request => request.url),
    mediaUrls: () => requests.map(request => request.url).filter(url => !url.startsWith('./assets-manifest.json')),
    visibility(hidden) {
      doc.hidden = hidden;
      doc.dispatchEvent(new Event('visibilitychange'));
    },
  };
}
