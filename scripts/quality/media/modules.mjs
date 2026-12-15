import { configuredModule, moduleUrl } from './load-router.mjs';

// Use the actual router and decoder for every preloader test. Each module in
// the dependency graph shares the same isolated router and cache instances.
export async function mediaGraph(env = {}) {
  const route = moduleUrl('../../../src/utils/assetUrl.ts');
  const cache = moduleUrl('../../../src/engine/assetCache.ts');
  const loader = moduleUrl('../../../src/engine/assetPreloader.ts');
  const deps = { '../utils/assetUrl.ts': route };
  return {
    router: await configuredModule(route, env),
    cache: await configuredModule(cache, {}, deps),
    preloader: () => configuredModule(loader, {}, { ...deps, './assetCache.ts': cache }),
  };
}
