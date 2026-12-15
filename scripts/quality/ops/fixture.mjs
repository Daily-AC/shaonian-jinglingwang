import { DatabaseSync } from 'node:sqlite';
import { initOpsSchema } from '../../../server/ops/schema.ts';

export const instant = Date.parse('2025-03-15T16:00:00.000Z');
export const day = 86_400_000;
export const iso = (ms) => new Date(ms).toISOString();
export const list = (db, statement) => db.prepare(statement).all().map((row) => ({ ...row }));

export function metricsDb(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  initOpsSchema(db);
  return db;
}

export function telemetry(db) {
  db.exec(
    'CREATE TABLE telemetry_events(' +
    'id INTEGER PRIMARY KEY,created_at TEXT NOT NULL,session_id TEXT NOT NULL,user_id INTEGER,' +
    'quwan_id TEXT,event_name TEXT NOT NULL,map_id TEXT,tutorial_step INTEGER,meta_json TEXT)',
  );
  const push = db.prepare(
    'INSERT INTO telemetry_events (created_at,session_id,event_name,tutorial_step,meta_json) VALUES (?,?,?,?,?)',
  );
  return (when, kind, session = 's', meta = {}, step = null) =>
    push.run(iso(when), session, kind, step, meta === null || typeof meta === 'string' ? meta : JSON.stringify(meta));
}

export function schedule(t) {
  const handles = [];
  const cancelled = [];
  t.mock.method(globalThis, 'setInterval', (run, ms) => {
    const timer = { run, ms, unref: t.mock.fn() };
    handles.push(timer);
    return timer;
  });
  t.mock.method(globalThis, 'clearInterval', (timer) => { cancelled.push(timer); });
  return { handles, cancelled };
}
