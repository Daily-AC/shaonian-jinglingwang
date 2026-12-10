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
}

const MAX_CACHED_TEXTURES = 160;
const textureLru = new Map<string, Texture>();
const inflightTextures = new Map<string, Promise<Texture | null>>();

function touchTexture(key: string, tex: Texture): void {
  textureLru.delete(key);
  textureLru.set(key, tex);
  while (textureLru.size > MAX_CACHED_TEXTURES) {
    const oldestKey = textureLru.keys().next().value;
    if (oldestKey === undefined) break;
    const oldTex = textureLru.get(oldestKey);
    textureLru.delete(oldestKey);
    try {
      oldTex?.destroy(false);
    } catch {
      // Ignore already-destroyed texture
    }
  }
}

/**
 * Load a PixiJS `Texture` from a canonical `./assets/...` path with automatic mirror
 * failover and LRU caching. Never rejects (returns `null` on hard failure).
 */
export async function loadV2Texture(canonicalPath: string): Promise<Texture | null> {
  const key = canonicalPath.trim();
  if (!key) return null;

  const hit = textureLru.get(key);
  if (hit && !hit.destroyed) {
    touchTexture(key, hit);
    return hit;
  }

  const inflight = inflightTextures.get(key);
  if (inflight) return inflight;

  const task = (async (): Promise<Texture | null> => {
    const candidates = key.startsWith('./assets/') ? getAssetCandidates(key) : [key];
    for (const url of candidates) {
      try {
        const tex = await Assets.load<Texture>(url);
        if (tex && !tex.destroyed) {
          recordAssetLoadSuccess(url);
          touchTexture(key, tex);
          return tex;
        }
      } catch {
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
  const resolution = Math.min(
    quality.dprCap,
    typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
  );

  // Prefer WebGL first unless WebGPU explicitly opted in, because WebGL2 is battle-tested
  // across desktop Safari/Chrome/iOS WebViews; WebGPU is tried first when enabled & available.
  const hasWebGpu =
    Boolean(opts.preferWebGpu) &&
    typeof navigator !== 'undefined' &&
    'gpu' in navigator;

  const attempts: Array<'webgpu' | 'webgl'> = hasWebGpu ? ['webgpu', 'webgl'] : ['webgl'];

  let app: Application | null = null;
  let backend: V2RendererBackend = 'canvas_fallback';

  for (const preference of attempts) {
    const candidate = new Application();
    try {
      await candidate.init({
        width: opts.width,
        height: opts.height,
        backgroundAlpha: opts.backgroundAlpha ?? 0,
        backgroundColor: opts.backgroundColor ?? 0x0c111d,
        antialias: quality.tier !== 'low',
        autoDensity: true,
        resolution,
        preference,
        powerPreference: quality.tier === 'low' ? 'low-power' : 'high-performance',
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

  let destroyed = false;
  return {
    app,
    backend,
    width: opts.width,
    height: opts.height,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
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
