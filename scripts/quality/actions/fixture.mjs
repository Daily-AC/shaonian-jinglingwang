import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { ActionError, AuthoritativeActionsEngine } from '../../../server/actions/index.ts';
import { AppDatabase } from '../../../server/db.ts';
import { QuotaStore } from '../../../server/quota/store.ts';
import { createDefaultV3State, createFreshSave } from '../../../src/engine/save.ts';

export const epoch = Date.parse('2025-02-02T12:00:00+08:00');
export const day = '2025-02-02';
export const keys = ['hp', 'atk', 'def', 'spatk', 'spdef', 'spd'];
export const stats = (amount) => Object.fromEntries(keys.map((key) => [key, amount]));

export function game(t, change = () => {}) {
  let ms = epoch;
  const now = () => ms;
  const db = new AppDatabase(':memory:', now);
  t.after(() => db.close());
  const sql = db.getRawDb();
  const quotas = new QuotaStore(sql, { now });
  const engine = new AuthoritativeActionsEngine({ rawDb: sql, quotaStore: quotas, now });
  const create = (id = 1, slotIndex = 0, prepare = change) => {
    const identifier = String(71000000 + id);
    sql.prepare(
      "INSERT OR IGNORE INTO users(id,quwan_id,username,display_name,password_hash,created_at) VALUES (?,?,?,'Test','','')",
    ).run(id, identifier, 'trainer' + id);
    const save = createFreshSave(slotIndex, '旅人', 'F', 'Local', 'huoxintu', identifier);
    save.v3 = createDefaultV3State(day);
    save.daily.dateKey = day;
    save.pearls = 100_000;
    save.stamps = 200;
    save.createdAt = save.updatedAt = new Date(ms).toISOString();
    prepare(save);
    const created = db.upsertSaveSlot(id, slotIndex, save, 0, 'create');
    assert.equal(created.ok, true);
    return save;
  };
  const initial = create();
  const get = (id = 1, slot = 0) => db.getSaveSlot(id, slot);
  const send = (name, options = {}) => engine[name](1, { slotIndex: 0, expectedVersion: get().version, ...options });
  const edit = (update) => {
    const { save, version } = get();
    update(save);
    assert.equal(db.upsertSaveSlot(1, 0, save, version).ok, true);
  };
  return { sql, engine, db, quotas, create, initial, send, edit, get, uid: initial.party[0]?.uid, tick(n) { ms += n; } };
}

export function refuses(action, code, status = 400, message) {
  assert.throws(action, (error) => {
    assert.ok(error instanceof ActionError, error.name);
    assert.equal(error.name, 'ActionError');
    assert.equal(error.code, code);
    assert.equal(error.status, status);
    if (message) assert.equal(error.message, message);
    else assert.ok(error.message.length > 2);
    return true;
  });
}

// Override only the local process's entropy source, leaving selection, validation,
// inventory changes and the SQLite transaction in the real engine.
export function draws(t, fallback = 0.5) {
  let queue = [];
  t.mock.method(crypto, 'randomInt', (low, high) => {
    const expected = queue.shift();
    if (expected === undefined) return low + Math.floor((high - low) * fallback);
    assert.equal(low, expected[0]);
    assert.equal(high, expected[1]);
    assert.ok(expected[2] >= low && expected[2] < high);
    return expected[2];
  });
  t.after(() => assert.equal(queue.length, 0));
  return (...entries) => {
    assert.equal(queue.length, 0);
    queue = [...entries];
  };
}

export const fraction = (millionths) => [0, 1_000_000_000, millionths * 1000];
