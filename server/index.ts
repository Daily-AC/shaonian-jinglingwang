import path from 'node:path';
import { createAppServer } from './app.ts';

const port = Number(process.env.PORT ?? 8795);
const host = process.env.BIND ?? process.env.HOST ?? '127.0.0.1';
const dbPath = process.env.SNJLW_DB_PATH ?? path.resolve('data/snjlw.sqlite');
const distDir = process.env.SNJLW_DIST_DIR ?? path.resolve('dist');

const app = createAppServer({
  port: Number.isFinite(port) ? port : 8795,
  host,
  dbPath,
  distDir,
});

const info = await app.listen();
console.log(`[snjlw-server] listening on ${info.url} (db=${dbPath}, dist=${distDir})`);

let shuttingDown = false;
const shutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[snjlw-server] received ${signal}, closing...`);
  await app.close();
  process.exit(0);
};

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
