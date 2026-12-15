import { registerHooks } from 'node:module';

// All production modules, including their instrumentation, are loaded through
// nextLoad. Each fixture gets its own singleton state, like a fresh page load.
let nextConfig = 0;
export function moduleUrl(relative) {
  const url = new URL(relative, import.meta.url);
  url.searchParams.set('config', String(++nextConfig));
  return url.href;
}

export async function configuredModule(url, env = {}, imports = {}) {
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL === url && Object.hasOwn(imports, specifier)) {
        return nextResolve(new URL(imports[specifier], import.meta.url).href, context);
      }
      return nextResolve(specifier, context);
    },
    load(id, context, nextLoad) {
      const result = nextLoad(id, context);
      if (id !== url) return result;
      const source = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString();
      return { ...result, source: 'import.meta.env=' + JSON.stringify(env) + ';' + source };
    },
  });
  try {
    return await import(url);
  } finally {
    hook.deregister();
  }
}

export function router(env = {}) {
  return configuredModule(moduleUrl('../../../src/utils/assetUrl.ts'), env);
}
