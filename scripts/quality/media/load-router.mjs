import { registerHooks } from 'node:module';

// Every import sees a new Vite configuration and gets a private set of router
// caches. The loader only supplies import.meta.env, passing through all code
// produced by preceding Node transforms.
let nextConfig = 0;
export async function router(env = {}) {
  const target = new URL('../../../src/utils/assetUrl.ts', import.meta.url);
  target.searchParams.set('config', String(++nextConfig));
  const hook = registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (url !== target.href) return result;
      const source = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString();
      return { ...result, source: 'import.meta.env=' + JSON.stringify(env) + ';' + source };
    },
  });
  try {
    return await import(target.href);
  } finally {
    hook.deregister();
  }
}
