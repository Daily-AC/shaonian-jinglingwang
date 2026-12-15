import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppServer } from '../../../server/app.ts';

export const game = 'lantern/room';
export const songPath = 'actions/festival/play';
export const framePath = 'actions/festival/photo';
export const draft = { playerName: '小星', gender: 'F', starterId: 'huoxintu' };
export const score = (petUid, street = 0, variation = 0) => ({
  kind: 'song', petUid, street, variation,
  rounds: [
    [[0, 1], [1, 0, 1], [2, 1, 0, 1]],
    [[1, 0], [0, 2, 1], [2, 1, 0, 2]],
    [[0, 1, 0], [2, 1, 2, 0], [1, 2, 0, 1, 2]],
  ][street],
});
export const album = (record) => JSON.parse(record.save.flags.windchimeFestival);
export const idOf = (record) => record.save.party[0].uid;

export async function localFestival(t, persistent = false) {
  const dir = persistent ? mkdtempSync(join(tmpdir(), 'lantern-local-')) : null;
  const dbPath = dir ? join(dir, 'test.sqlite') : ':memory:';
  let time = Date.UTC(2024, 11, 31, 16, 0); // 2025-01-01 in Shanghai
  let app;
  let url;
  async function start() {
    app = createAppServer({ dbPath, now: () => time, assetArchiveDir: null, heartbeatIntervalMs: 0 });
    ({ url } = await app.listen(0, '127.0.0.1'));
  }
  t.after(async () => {
    await app.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  await start();

  // Provision synthetic users in SQLite. Sessions, save creation, validation,
  // gameplay and role deletion all pass through the production implementations.
  function user(id = 1) {
    app.db.getRawDb().prepare(
      "INSERT OR IGNORE INTO users(id,quwan_id,username,display_name,password_hash,created_at) VALUES (?,?,?,'Test','','')",
    ).run(id, String(70000000 + id), 'local-user-' + id);
    const session = app.db.createSession(id);
    const request = async (path, body, expectedStatus = 200, options = {}) => {
      const { method = body === undefined ? 'GET' : 'POST', version, account = id, authenticated = true } = options;
      const data = await fetch(url + '/api/' + path, {
        method,
        headers: {
          ...(authenticated ? { Authorization: 'Bearer ' + session.token } : {}),
          ...(account !== null ? { 'X-Page-Account': String(account) } : {}),
          ...(version !== undefined ? { 'X-Slot-Version': String(version) } : {}),
          'Content-Type': 'application/json',
          ...options.headers,
        },
        body: JSON.stringify(body),
      });
      const out = await data.json();
      const allowed = Array.isArray(expectedStatus) ? expectedStatus : [expectedStatus];
      assert.ok(allowed.includes(data.status), method + ' ' + path + ' HTTP ' + data.status + ' ' + (out.error ?? ''));
      if (expectedStatus === 429) assert.equal(data.headers.get('retry-after'), String(options.retry));
      return out;
    };
    const create = (slot = 0, info = draft) => request('save/' + slot + '/create', info, 201);
    const read = (slot = 0) => request('save/' + slot);
    const put = (record, save = record.save, status = 200) =>
      request('save/' + record.slotIndex, { expectedVersion: record.version, save }, status, { method: 'PUT' });
    const unlock = async (slot = 0, info = draft) => {
      const record = await create(slot, info);
      record.save.stats.wildCaught = 1;
      await put(record);
      return read(slot);
    };
    const play = (record, play = score(idOf(record)), status = 200) =>
      request(songPath, { slotIndex: record.slotIndex, expectedVersion: record.version, play }, status);
    const room = (record, cmd = { action: 'sync' }, status = 200, options = {}) =>
      request(game, { slotIndex: record.slotIndex, ...cmd }, status, { version: record.version, ...options });
    const frame = (record, pick, status = 200) =>
      request(framePath, { slotIndex: record.slotIndex, expectedVersion: record.version, ...pick }, status);
    return { request, create, read, put, unlock, play, room, frame };
  }

  return {
    user,
    tick(ms) { time += ms; },
    get db() { return app.db; },
    get http() { return app.server; },
    async restart() { await app.close(); await start(); },
  };
}
