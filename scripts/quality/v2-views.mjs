// Entrypoints exercised solely as legacy fixtures. This does not assert that
// screens were reached in a fresh game or made part of the production menu.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createAppServer } from '../../server/app.ts';

const stage = resolve(process.argv[2] ?? 'dist');
const outFile = resolve(process.argv[3] ?? '.shots/v2-geometry.json');
const instrumented = Boolean(process.env.ISLAND_COVERAGE);
const app = createAppServer({ dbPath: ':memory:', distDir: stage, assetArchiveDir: null, rateLimitMax: 5000 });
try {
  const { url } = await app.listen(0, '127.0.0.1');
  const args = instrumented ? ['--import', join(import.meta.dirname, 'browser-counts.mjs')] : [];
  args.push('scripts/verify-v2-dom-geometry.mjs', '--url=' + url, '--out=' + outFile);
  const child = spawn(process.execPath, args, { stdio:'inherit' });
  const [code] = await once(child,'close');
  if (code !== 0) throw new Error('Legacy V2 fixture checks failed');
  if (instrumented && !existsSync(join(process.env.ISLAND_COVERAGE, 'browser-' + child.pid + '.json'))) {
    throw new Error('No observed V2 code');
  }
} finally {
  await app.close();
}
