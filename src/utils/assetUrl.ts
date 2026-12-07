const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
const rawCdnBase = metaEnv?.VITE_CDN_BASE ?? '';

export const CDN_BASE = String(rawCdnBase).replace(/\/+$/, '');

/**
 * Rewrite canonical `./assets/...` relative paths to `${CDN_BASE}/...` when `VITE_CDN_BASE` is configured.
 * Canonical data tables in `src/data/*` keep `./assets/...` intact for test compatibility.
 */
export function resolveAssetUrl(path: string, cdnBase: string = CDN_BASE): string {
  const cleanBase = cdnBase.replace(/\/+$/, '');
  if (!cleanBase || !path.startsWith('./assets/')) return path;
  return `${cleanBase}/${path.slice('./assets/'.length)}`;
}

export function assetUrl(path: string): string {
  return resolveAssetUrl(path, CDN_BASE);
}

/**
 * Convert a CDN-hosted URL back to local `./assets/...` for automatic `<img onError>` fallback.
 */
export function toLocalAssetFallback(src: string): string | null {
  if (!CDN_BASE) return null;
  const prefix = `${CDN_BASE}/`;
  if (!src.startsWith(prefix)) return null;
  return `./assets/${src.slice(prefix.length)}`;
}

/**
 * One-shot `<img onError>` fallback from CDN URL back to local `./assets/...`.
 */
export function applyLocalAssetFallback(img: HTMLImageElement): boolean {
  if (img.dataset.cdnFallbackApplied === '1') return false;
  const attrSrc = img.getAttribute('src') ?? '';
  const fb = toLocalAssetFallback(attrSrc) ?? toLocalAssetFallback(img.src);
  if (!fb) return false;
  img.dataset.cdnFallbackApplied = '1';
  img.src = fb;
  return true;
}
