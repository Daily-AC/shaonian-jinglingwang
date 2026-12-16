/**
 * V2 PixiJS v8 Stage Factory, Texture Cache & Spritesheet Loader (Phase 0.1 + 0.2).
 *
 * Implements graceful renderer fallback (`webgpu -> webgl -> canvas2d-fallback`),
 * LRU texture caching backed by `assetUrl()` cascading mirror failover, and clean
 * GPU resource teardown so repeated screen transitions never leak WebGL contexts.
 */

import { Application, Assets, Texture, type Spritesheet } from 'pixi.js';
import { getAssetCandidates, recordAssetLoadFailure, recordAssetLoadSuccess } from '../../utils/assetUrl.ts';
import { getV2QualityState, reportV2SampledFps } from './qualityManager.ts';

export type V2RendererBackend = 'webgpu' | 'webgl' | 'canvas_fallback';

export interface V2PixiStageHandle {
  app: Application | null;
  backend: V2RendererBackend;
  width: number;
  height: number;
  destroy: () => void;
}

export interface V2PixiStageOptions {
  width: number;
  height: number;
  backgroundAlpha?: number;
  backgroundColor?: number;
  preferWebGpu?: boolean;
  onContextLost?: () => void;
}

const MAX_CACHED_TEXTURES = 160;
const DEFAULT_TEXTURE_TIMEOUT_MS = 4500;
interface CachedTextureEntry {
  tex: Texture;
  loadedUrl: string | null;
}
const textureLru = new Map<string, CachedTextureEntry>();
const inflightTextures = new Map<string, Promise<Texture | null>>();

class V2AssetTimeoutError extends Error {
  constructor(url: string, timeoutMs: number) {
    super(`Timed out after ${timeoutMs}ms loading ${url}`);
    this.name = 'V2AssetTimeoutError';
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, url: string): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = globalThis.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new V2AssetTimeoutError(url, timeoutMs));
    }, timeoutMs);
    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        globalThis.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        globalThis.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function loadImageFallbackTexture(url: string, timeoutMs: number): Promise<Texture | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise<Texture | null>((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (tex: Texture | null) => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(tex);
    };
    const timer = globalThis.setTimeout(() => finish(null), timeoutMs);
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      if (img.naturalWidth <= 0) {
        finish(null);
        return;
      }
      try {
        const tex = Texture.from(img);
        finish(tex && !tex.destroyed ? tex : null);
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = url;
  });
}

function touchTexture(key: string, tex: Texture, loadedUrl: string | null): void {
  const existing = textureLru.get(key);
  const resolvedUrl = loadedUrl ?? existing?.loadedUrl ?? null;
  textureLru.delete(key);
  textureLru.set(key, { tex, loadedUrl: resolvedUrl });
  if (textureLru.size <= MAX_CACHED_TEXTURES) return;
  // A touch adds at most one entry. Map iteration starts at the least recent.
  for (const [oldestKey, oldestEntry] of textureLru) {
    textureLru.delete(oldestKey);
    const { tex: oldTex, loadedUrl: oldUrl } = oldestEntry;
    if (oldUrl) {
      try {
        Assets.cache.remove(oldUrl);
      } catch {
        // Ignore Assets.cache cleanup failure if not registered via Assets.load
      }
    }
    try {
      if (!oldTex.destroyed) {
        // Destroy BOTH Texture shell and underlying GPU TextureSource to prevent permanent WebGL VRAM leaks.
        oldTex.destroy(true);
      }
    } catch {
      // Ignore already-destroyed texture
    }
    break;
  }
}

/**
 * Load a PixiJS `Texture` from a canonical `./assets/...` path with automatic mirror
 * failover, per-URL timeout, HTMLImageElement fallback (for legacy iOS Safari / WeChat WebView),
 * and LRU caching. Never rejects (returns `null` on hard failure).
 */
export async function loadV2Texture(
  canonicalPath: string,
  timeoutMs: number = DEFAULT_TEXTURE_TIMEOUT_MS,
): Promise<Texture | null> {
  const key = canonicalPath.trim();
  if (!key) return null;

  const hit = textureLru.get(key);
  if (hit && !hit.tex.destroyed) {
    touchTexture(key, hit.tex, hit.loadedUrl);
    return hit.tex;
  }
  if (hit && hit.tex.destroyed) {
    textureLru.delete(key);
  }

  const inflight = inflightTextures.get(key);
  if (inflight) return inflight;

  const task = (async (): Promise<Texture | null> => {
    const candidates = key.startsWith('./assets/') ? getAssetCandidates(key) : [key];
    for (const url of candidates) {
      try {
        const tex = await withTimeout(Assets.load<Texture>(url), timeoutMs, url);
        if (tex && !tex.destroyed) {
          recordAssetLoadSuccess(url);
          touchTexture(key, tex, url);
          return tex;
        }
      } catch (err) {
        if (!(err instanceof V2AssetTimeoutError)) {
          const fallbackTex = await loadImageFallbackTexture(url, timeoutMs);
          if (fallbackTex && !fallbackTex.destroyed) {
            recordAssetLoadSuccess(url);
            touchTexture(key, fallbackTex, null);
            return fallbackTex;
          }
        }
        recordAssetLoadFailure(url);
      }
    }
    return null;
  })().finally(() => {
    inflightTextures.delete(key);
  });

  inflightTextures.set(key, task);
  return task;
}

/** Load a PixiJS `Spritesheet` JSON (for VFX / animated icons) safely. */
export async function loadV2Spritesheet(canonicalJsonPath: string): Promise<Spritesheet | null> {
  try {
    const candidates = canonicalJsonPath.startsWith('./assets/')
      ? getAssetCandidates(canonicalJsonPath)
      : [canonicalJsonPath];
    for (const url of candidates) {
      try {
        const sheet = await Assets.load<Spritesheet>(url);
        if (sheet) {
          recordAssetLoadSuccess(url);
          return sheet;
        }
      } catch {
        recordAssetLoadFailure(url);
      }
    }
  } catch {
    // Fall through cleanly
  }
  return null;
}

export function getV2TextureCacheSize(): number {
  return textureLru.size;
}

/**
 * Create a bounded 1280×720 (or custom logical size) PixiJS v8 stage mounted inside `hostEl`.
 * Gracefully degrades `webgpu -> webgl -> canvas_fallback` without throwing uncaught GPU errors.
 */
export async function createV2PixiStage(
  hostEl: HTMLElement,
  opts: V2PixiStageOptions,
): Promise<V2PixiStageHandle> {
  const quality = getV2QualityState();
  const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const isMobileViewport =
    typeof window !== 'undefined' &&
    ((typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) ||
      Math.min(window.innerWidth || opts.width, window.innerHeight || opts.height) <= 768);
  const baseResolution = Math.min(quality.dprCap, rawDpr);
  const resolution = isMobileViewport ? Math.min(1.5, baseResolution) : baseResolution;

  // Prefer WebGL first unless WebGPU explicitly opted in, because WebGL2 is battle-tested
  // across desktop Safari/Chrome/iOS WebViews; WebGPU is tried first when enabled & available.
  const hasWebGpu =
    Boolean(opts.preferWebGpu) &&
    typeof navigator !== 'undefined' &&
    'gpu' in navigator;

  const attempts: Array<{
    preference: 'webgpu' | 'webgl';
    antialias: boolean;
    resolution: number;
    powerPreference: 'low-power' | 'high-performance';
  }> = (hasWebGpu ? (['webgpu', 'webgl'] as const) : (['webgl'] as const)).map((preference) => ({
    preference,
    antialias: quality.tier !== 'low',
    resolution,
    powerPreference: quality.tier === 'low' ? 'low-power' : 'high-performance',
  }));

  // Safe mobile/low-memory WebGL retry before giving up
  attempts.push({
    preference: 'webgl',
    antialias: false,
    resolution: 1,
    powerPreference: 'low-power',
  });

  let app: Application | null = null;
  let backend: V2RendererBackend = 'canvas_fallback';

  for (const cfg of attempts) {
    const candidate = new Application();
    try {
      await candidate.init({
        width: opts.width,
        height: opts.height,
        backgroundAlpha: opts.backgroundAlpha ?? 0,
        backgroundColor: opts.backgroundColor ?? 0x0c111d,
        antialias: cfg.antialias,
        autoDensity: true,
        resolution: cfg.resolution,
        preference: cfg.preference,
        powerPreference: cfg.powerPreference,
      });
      app = candidate;
      backend = candidate.renderer.name === 'webgpu' ? 'webgpu' : 'webgl';
      break;
    } catch {
      try {
        candidate.destroy(true);
      } catch {
        // Ignore cleanup failure of rejected renderer
      }
    }
  }

  if (!app) {
    return {
      app: null,
      backend: 'canvas_fallback',
      width: opts.width,
      height: opts.height,
      destroy: () => {},
    };
  }

  const canvas = app.canvas;
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  hostEl.innerHTML = '';
  hostEl.appendChild(canvas);

  let destroyed = false;
  const onWebglContextLost = (ev: Event) => {
    ev.preventDefault();
    if (!destroyed) {
      opts.onContextLost?.();
    }
  };
  canvas.addEventListener('webglcontextlost', onWebglContextLost, false);

  // Monitor FPS once per second to feed qualityManager auto-downgrade
  let sampleFrames = 0;
  let sampleStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const onTick = () => {
    sampleFrames += 1;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - sampleStart >= 1000) {
      const fps = Math.round((sampleFrames * 1000) / Math.max(1, now - sampleStart));
      reportV2SampledFps(fps);
      sampleFrames = 0;
      sampleStart = now;
    }
  };
  app.ticker.maxFPS = quality.targetFps;
  app.ticker.add(onTick);

  return {
    app,
    backend,
    width: opts.width,
    height: opts.height,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      try {
        canvas.removeEventListener('webglcontextlost', onWebglContextLost, false);
      } catch {
        // Ignore
      }
      try {
        app.ticker.remove(onTick);
      } catch {
        // Ignore
      }
      try {
        app.destroy({ removeView: true }, { children: true, texture: false });
      } catch {
        // Ignore
      }
    },
  };
}
