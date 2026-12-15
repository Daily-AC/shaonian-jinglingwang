// Run the existing server and browser suites unchanged in a private replica.
// All output is under .shots; the game's production build is never instrumented.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { build } from 'vite';
import { root, write } from './inventory.mjs';

const serverSuites = ['slot-delete', 'retired-slot', 'slot-effects', 'slot-credits', 'v2-battle-save',
  'story-slots', 'summon-discovery', 'festival', 'lantern-room', 'lantern-scores'];
const serverCommands = ['server/ops/verify-ops.ts', 'server/quota/verify-quota.ts', 'server/verify-bot-diag.ts', 'server/pvp/simulate.ts'];
const browserSuites = ['ui-gallery', 'ftue-bbox', 'modals-l3', 'collection'];

export async function integrations({ instrumented, counts, out, browser, v2 }) {
  const runs = resolve('.shots/quality');
  mkdirSync(runs, { recursive: true });
  const temp = mkdtempSync(join(runs, 'isolated-'));
  const bin = join(temp, 'scripts');
  mkdirSync(bin);
  const suites = [...serverSuites, ...(browser ? browserSuites : [])];
  try {
    for (const name of ['public', 'src', 'server', 'shared', 'releases', 'node_modules', 'dist-server', 'scripts/lib']) {
      const source = resolve(name);
      if (!existsSync(source)) throw Error('Missing ' + name + '. Run npm run build first.');
      symlinkSync(source, join(temp, name), 'dir');
    }
    copyFileSync('package.json', join(temp, 'package.json'));
    const env = {
      PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, LANG: process.env.LANG,
      ISLAND_INSTRUMENTED: instrumented, ISLAND_COVERAGE: counts,
      ISLAND_SOURCE_SERVER: '1', GALLERY_PORT: '45641', FTUE_PORT: '45642', L3_PORT: '45643',
      COLLECTION_PORT: '45644', LANTERN_PORT: '45645',
    };
    for (const file of serverCommands) {
      const result = spawnSync(process.execPath, ['--experimental-strip-types', '--import',
        join(import.meta.dirname, 'hooks.mjs'), file], { cwd: root, env, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
      const log = join(out, file.split('/').at(-1) + '.log');
      write(log, (result.stdout ?? '') + (result.stderr ?? ''));
      if (result.error) throw result.error;
      if (result.status !== 0) throw Error('Command failed: ' + file + ', see ' + log);
      console.log('Passed isolated command', file);
    }
    if (browser) {
      process.env.VITE_ASSET_MIRRORS = '';
      process.env.VITE_CDN_BASE = '';
      process.env.VITE_PROD_LOCKDOWN = '';
      await build({
        root, publicDir: resolve('public'), logLevel: 'error',
        build: { outDir: join(temp, 'dist'), minify: false, sourcemap: false, reportCompressedSize: false },
        plugins: [{
          name: 'island-coverage', enforce: 'pre',
          load(id) {
            const file = relative(root, id);
            if (!/^(src|server|shared)\//.test(file)) return null;
            const prebuilt = join(instrumented, file + '.mjs');
            return existsSync(prebuilt) ? readFileSync(prebuilt, 'utf8') : null;
          },
        }],
      });
    }
    for (const name of suites) {
      const script = 'verify-' + name + '.mjs';
      const isUI = browserSuites.includes(name);
      copyFileSync(join(root, 'scripts', script), join(bin, script));
      const args = ['--experimental-strip-types', '--import', join(import.meta.dirname, 'hooks.mjs')];
      if (isUI) args.push('--import', join(import.meta.dirname, 'browser-counts.mjs'));
      args.push(join(bin, script));
      const run = spawnSync(process.execPath, args, { cwd: root, env, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
      write(join(out, name + '.log'), (run.stdout ?? '') + (run.stderr ?? ''));
      if (run.error) throw run.error;
      if (run.status !== 0) throw Error(script + ' failed, see ' + join(out, name + '.log'));
      if (isUI && !existsSync(join(counts, 'browser-' + run.pid + '.json'))) {
        throw Error('No observations from ' + name);
      }
      console.log('Passed integration', name);
    }
    if (v2) {
      const runner = join(import.meta.dirname, 'v2-views.mjs');
      const result = spawnSync(process.execPath, ['--experimental-strip-types', '--import',
        join(import.meta.dirname, 'hooks.mjs'), runner, join(temp, 'dist'), join(out, 'v2-layout.json')],
        { cwd: root, env, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
      write(join(out, 'v2.log'), (result.stdout ?? '') + (result.stderr ?? ''));
      if (result.error) throw result.error;
      if (result.status !== 0) throw Error('V2 fixtures failed, see ' + join(out, 'v2.log'));
      suites.push('v2-dom-geometry');
      console.log('Passed legacy V2 direct routes');
    }
    return [...serverCommands, ...suites];
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}
