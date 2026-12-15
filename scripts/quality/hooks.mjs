import { createRequire, registerHooks } from 'node:module';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const folder = process.env.ISLAND_INSTRUMENTED;
const root = process.cwd();
// Node's component loader needs the public Vite build flags. A test can supply
// a specific environment with a module hook, without exposing machine settings.
const vite = 'import.meta.env ??= { DEV: false, PROD: true, MODE: "production", VITE_PROD_LOCKDOWN: "1" };\n';
const require = createRequire(import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    // Vite resolves this directory import in the three workshop screens.
    const resolved = specifier === '../features/quota' ? '../features/quota/index.ts' : specifier;
    const result = next(resolved, context);
    if (process.env.ISLAND_SOURCE_SERVER !== '1' || !result.url.startsWith('file:')) return result;
    const rel = relative(root, fileURLToPath(result.url));
    if (!/^dist-server\/(?:src|server|shared)\/.+\.js$/.test(rel)) return result;
    const source = join(root, rel.slice('dist-server/'.length).replace(/\.js$/, '.ts'));
    return { shortCircuit: true, url: pathToFileURL(source).href };
  },
  load(url, context, next) {
    if (!url.startsWith('file:')) return next(url, context);
    const file = relative(root, fileURLToPath(url));
    if (!/^(?:src|server|shared)\//.test(file)) return next(url, context);
    if (file.endsWith('.json') && !context.importAttributes?.type) {
      // Game modules import their Vite data tables without an import attribute.
      const value = JSON.parse(readFileSync(file, 'utf8'));
      return { format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(value) };
    }
    const cached = folder && join(folder, file + '.mjs');
    if (cached && existsSync(cached)) {
      return { format: 'module', shortCircuit: true, source: vite + readFileSync(cached, 'utf8') };
    }
    if (file.endsWith('.css')) return { format: 'module', shortCircuit: true, source: '' };
    if (file.endsWith('.tsx') || (file.endsWith('.ts') && readFileSync(file, 'utf8').includes('import.meta.env'))) {
      const source = require('esbuild').transformSync(readFileSync(file, 'utf8'), {
        loader: file.endsWith('x') ? 'tsx' : 'ts', target: 'es2022', format: 'esm', jsx: 'automatic',
      }).code;
      return { format: 'module', shortCircuit: true, source: vite + source };
    }
    return next(url, context);
  },
});

const counts = process.env.ISLAND_COVERAGE;
if (counts) {
  process.on('exit', () => {
    if (globalThis.__coverage__) {
      const result = {};
      for (const [k, { s, f, b, hash }] of Object.entries(globalThis.__coverage__)) {
        result[k] = { s, f, b, hash };
      }
      writeFileSync(join(counts, process.pid + '.json'), JSON.stringify(result));
    }
  });
}
