import React from 'react';
import ReactDOM from 'react-dom/client';
import { getPerfSnapshot, initPerfProfile } from './engine/perfProfile.ts';
import { getTelemetrySdk, opsBreadcrumbs, setTelemetryPerfTier, trackEvent } from './engine/telemetry.ts';
import {
  scheduleClientPerfSample,
  trackAssetCdnPick,
  trackAssetFallback,
} from './features/ops/trackers.ts';
import {
  ASSET_VERSION,
  getAllowedMediaCdnOrigins,
  getAssetRouterSnapshot,
  initAssetRouter,
  setAssetTelemetryHooks,
} from './utils/assetUrl.ts';
import { initPwaInstallCapture } from './utils/pwaInstall.ts';
import { registerAssetServiceWorker } from './utils/swRegister.ts';

/**
 * Polyfill CanvasRenderingContext2D.prototype.roundRect for legacy iOS Safari (<15.4)
 * and older Android / QQ in-app WebViews observed in live production telemetry.
 */
function installCanvasRoundRectPolyfill(): void {
  if (typeof CanvasRenderingContext2D === 'undefined') return;
  const proto = CanvasRenderingContext2D.prototype as CanvasRenderingContext2D & {
    roundRect?: (
      x: number,
      y: number,
      w: number,
      h: number,
      radii?: number | DOMPointInit | Iterable<number | DOMPointInit>,
    ) => void;
  };
  if (typeof proto.roundRect === 'function') return;

  const toRadius = (r: number | DOMPointInit | undefined): number => {
    if (typeof r === 'number') return Number.isFinite(r) && r > 0 ? r : 0;
    if (r && typeof r === 'object') {
      const v = typeof r.x === 'number' ? r.x : typeof r.y === 'number' ? r.y : 0;
      return Number.isFinite(v) && v > 0 ? v : 0;
    }
    return 0;
  };

  try {
    proto.roundRect = function roundRectPolyfill(x, y, w, h, radii = 0) {
      let rx = x;
      let ry = y;
      let rw = w;
      let rh = h;
      if (rw < 0) {
        rx += rw;
        rw = -rw;
      }
      if (rh < 0) {
        ry += rh;
        rh = -rh;
      }
      const list: number[] =
        typeof radii === 'number'
          ? [toRadius(radii)]
          : radii && typeof (radii as Iterable<number | DOMPointInit>)[Symbol.iterator] === 'function'
            ? Array.from(radii as Iterable<number | DOMPointInit>, toRadius)
            : [toRadius(radii as DOMPointInit)];
      let [tl, tr, br, bl] = [0, 0, 0, 0];
      if (list.length === 1) tl = tr = br = bl = list[0];
      else if (list.length === 2) {
        tl = br = list[0];
        tr = bl = list[1];
      } else if (list.length === 3) {
        tl = list[0];
        tr = bl = list[1];
        br = list[2];
      } else if (list.length >= 4) {
        [tl, tr, br, bl] = list;
      }
      const maxR = Math.min(rw, rh) / 2;
      tl = Math.min(tl, maxR);
      tr = Math.min(tr, maxR);
      br = Math.min(br, maxR);
      bl = Math.min(bl, maxR);

      this.moveTo(rx + tl, ry);
      this.lineTo(rx + rw - tr, ry);
      if (tr > 0) this.quadraticCurveTo(rx + rw, ry, rx + rw, ry + tr);
      this.lineTo(rx + rw, ry + rh - br);
      if (br > 0) this.quadraticCurveTo(rx + rw, ry + rh, rx + rw - br, ry + rh);
      this.lineTo(rx + bl, ry + rh);
      if (bl > 0) this.quadraticCurveTo(rx, ry + rh, rx, ry + rh - bl);
      this.lineTo(rx, ry + tl);
      if (tl > 0) this.quadraticCurveTo(rx, ry, rx + tl, ry);
      this.closePath();
    };
  } catch {
    // Some locked WebView prototypes disallow mutation; direct calls use roundedRectPath().
  }
}

async function bootstrap(): Promise<void> {
  installCanvasRoundRectPolyfill();
  const bootStartMs = typeof performance !== 'undefined' ? performance.now() : 0;
  initPerfProfile();
  const initialPerf = getPerfSnapshot();
  getTelemetrySdk();
  setTelemetryPerfTier(initialPerf.tier, initialPerf.isMobile);
  initPwaInstallCapture();
  void registerAssetServiceWorker({
    assetVersion: ASSET_VERSION,
    allowedCdnOrigins: getAllowedMediaCdnOrigins(),
  });
  const sendTelemetry = (eventName: Parameters<typeof trackEvent>[0], meta: Record<string, unknown>) =>
    trackEvent(eventName, { meta });
  setAssetTelemetryHooks({
    onPick: (info) => trackAssetCdnPick(sendTelemetry, info, opsBreadcrumbs),
    onFallback: (info) =>
      trackAssetFallback(sendTelemetry, { ...info, assetKind: 'image' }, opsBreadcrumbs),
  });
  // Fire CDN health probe asynchronously in parallel — NEVER block first paint / shell chunk import!
  void initAssetRouter({ timeoutMs: 650 }).catch(() => {
    // Fail open to same-origin ./assets/
  });
  const bootMs =
    typeof performance !== 'undefined' ? Math.max(0, Math.round(performance.now() - bootStartMs)) : 0;
  scheduleClientPerfSample(sendTelemetry, () => {
    const perf = getPerfSnapshot();
    const router = getAssetRouterSnapshot();
    return {
      bootMs,
      activeMirrorId: router.activeMirrorId,
      mobile: perf.isMobile,
      tier: perf.tier,
    };
  });
  const rootEl = document.getElementById('root')!;
  const { default: V1App } = await import('./v1Boot.tsx');
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <V1App />
    </React.StrictMode>,
  );
}

declare global {
  interface Window {
    __SNJLW_BOOT_DONE__?: () => void;
    __SNJLW_BOOT_FAIL__?: (kind: string, detail?: unknown) => void;
  }
}

const SCRIPT_LOAD_ERR_RE =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|ChunkLoadError|Load failed/i;

function reportBootstrapFailure(err: unknown): void {
  if (typeof window === 'undefined' || typeof window.__SNJLW_BOOT_FAIL__ !== 'function') {
    return;
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const kind = SCRIPT_LOAD_ERR_RE.test(msg) ? 'script' : 'init';
  window.__SNJLW_BOOT_FAIL__(kind, err);
}

bootstrap().catch((err) => {
  reportBootstrapFailure(err);
});
