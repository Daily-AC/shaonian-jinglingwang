/**
 * Lightweight Service Worker registration helper decoupled from `assetPreloader.ts`
 * so `src/main.tsx` does not pull `SPECIES` / world data tables into the initial entry chunk.
 */

interface SwContainerState {
  registerPromise: Promise<boolean> | null;
  assetVersion: string | null;
  allowedCdnOrigins: string[];
}

const stateByContainer = new WeakMap<object, SwContainerState>();
let fallbackAllowedCdnOrigins: string[] = [];

function getSwContainer(): ServiceWorkerContainer | null {
  if (typeof navigator === 'undefined' || !navigator || !('serviceWorker' in navigator)) {
    return null;
  }
  const sw = navigator.serviceWorker;
  return sw && typeof sw === 'object' ? sw : null;
}

function getContainerState(sw: ServiceWorkerContainer): SwContainerState {
  let state = stateByContainer.get(sw);
  if (!state) {
    state = {
      registerPromise: null,
      assetVersion: null,
      allowedCdnOrigins: fallbackAllowedCdnOrigins.slice(),
    };
    stateByContainer.set(sw, state);
  }
  return state;
}

function isSecureSwOrigin(): boolean {
  if (typeof window === 'undefined' || !window.location) return false;
  const { protocol, hostname } = window.location;
  return (
    protocol === 'https:' ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]'
  );
}

function postToWorker(worker: ServiceWorker | null | undefined, message: Record<string, unknown>): void {
  if (!worker) return;
  try {
    worker.postMessage(message);
  } catch {
    // Ignore postMessage failures in restricted WebViews
  }
}

export function notifySwAssetVersion(version: string): void {
  const clean = version.trim();
  if (!clean) return;
  const sw = getSwContainer();
  if (!sw) return;
  const state = getContainerState(sw);
  state.assetVersion = clean;
  postToWorker(sw.controller, { type: 'SET_ASSET_VERSION', version: clean });
}

export function notifySwAllowedCdnOrigins(origins: readonly string[]): void {
  const unique = Array.from(
    new Set(
      origins
        .map((o) => o.trim())
        .filter((o) => /^https?:\/\//i.test(o)),
    ),
  );
  fallbackAllowedCdnOrigins = unique;
  const sw = getSwContainer();
  if (!sw) return;
  const state = getContainerState(sw);
  state.allowedCdnOrigins = unique;
  postToWorker(sw.controller, {
    type: 'SET_ALLOWED_CDN_ORIGINS',
    origins: unique,
  });
}

export interface RegisterSwOptions {
  assetVersion?: string;
  allowedCdnOrigins?: readonly string[];
}

/**
 * Safely register `./sw.js` on HTTPS or localhost/127.0.0.1. Silent no-op when unsupported.
 */
export function registerAssetServiceWorker(opts?: RegisterSwOptions): Promise<boolean> {
  if (opts?.allowedCdnOrigins) {
    notifySwAllowedCdnOrigins(opts.allowedCdnOrigins);
  }
  const sw = getSwContainer();
  if (typeof window === 'undefined' || !sw || !isSecureSwOrigin()) {
    return Promise.resolve(false);
  }
  const state = getContainerState(sw);
  if (opts?.assetVersion) {
    state.assetVersion = opts.assetVersion.trim() || state.assetVersion;
  }
  if (state.registerPromise) return state.registerPromise;

  state.registerPromise = sw
    .register('./sw.js', { updateViaCache: 'none' })
    .then((reg) => {
      if (reg?.waiting) {
        postToWorker(reg.waiting, { type: 'SKIP_WAITING' });
      }
      const target = reg?.active ?? reg?.installing ?? sw.controller;
      if (state.assetVersion) {
        postToWorker(target, { type: 'SET_ASSET_VERSION', version: state.assetVersion });
      }
      if (state.allowedCdnOrigins.length > 0) {
        postToWorker(target, {
          type: 'SET_ALLOWED_CDN_ORIGINS',
          origins: state.allowedCdnOrigins,
        });
      }
      return true;
    })
    .catch(() => {
      state.registerPromise = null;
      return false;
    });

  return state.registerPromise;
}
