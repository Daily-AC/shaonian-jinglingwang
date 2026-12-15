import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { act } from '../dom.mjs';
import { createDefaultFairTeam } from '../../../src/features/pvp/pvpClient.ts';
import { PvpRoomManager, createVirtualScheduler } from '../../../server/pvp/roomManager.ts';
import { handlePvpHttpRequest } from '../../../server/pvp/httpRoutes.ts';
import { PvpStore } from '../../../server/pvp/store.ts';
import { board, fair, history, ranked } from './bench.mjs';

// Run the real read/write handlers against a private SQLite connection. Only the
// HTTP framing and authenticated identity are supplied by the test.
export function records(t, ui) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE users(id INTEGER PRIMARY KEY, display_name TEXT, quwan_id TEXT)');
  const add = db.prepare('INSERT INTO users VALUES (?,?,?)');
  for (const [index, name] of ['小星', '小雨', '小雪', '小木'].entries()) add.run(index + 1, name, String(76000001 + index));
  const store = new PvpStore(db, { now: () => Date.now() });
  const respond = async ({ url, method, body, headers }) => {
    const req = Object.assign(new EventEmitter(), { method, url, headers });
    let status, reply;
    const res = { writeHead: code => { status = code; }, end: data => { reply = data; } };
    const result = handlePvpHttpRequest(req, res, url.split('?')[0], store, { resolveCurrentUserId: () => 1 });
    if (body) req.emit('data', Buffer.from(body));
    req.emit('end');
    assert.equal(await result, true);
    return new Response(reply, { status, headers: { 'Content-Type': 'application/json' } });
  };
  for (const path of [board, history, fair]) ui.routes.set(path, respond);
  return { store, respond };
}

// Keep the browser and the matchmaker clocks separate. Deliver a real reply
// only after the UI dispatches its action, like an asynchronous socket.
export function match(t, ui, options = {}) {
  const { store } = records(t, ui);
  const scheduler = createVirtualScheduler(Date.now() + 3500);
  let id = 0;
  const rooms = new PvpRoomManager({
    store, scheduler, codeFactory: () => 'QA1234', seedFactory: () => 888,
    idFactory: () => 'test-game-' + ++id, ...options,
  });
  t.after(() => rooms.dispose());
  const peer = [];
  const connect = (name, userId, displayName, receive) => rooms.registerConnection(
    name, { userId, quwanId: String(76000000 + userId), displayName }, { send: receive },
  );
  connect('self', 1, '小星', msg => ui.client.handleServerMessage(msg));
  connect('peer', 2, '小雨', msg => peer.push(msg));
  const send = (name, msg) => act(() => {
    assert.equal(rooms.handleMessage(name, JSON.stringify(msg)), true);
  });
  const rival = msg => send('peer', msg);
  let next = 0;
  return {
    store, rooms, peer, scheduler,
    deliver() {
      assert.ok(next < ui.sent.length, 'No pending browser packet');
      send('self', ui.sent[next++]);
    },
    rival,
    queue() { rival({ type: 'pvp_queue_join', mode: ranked, fairBuilds: createDefaultFairTeam() }); },
    move(action, index = 0) {
      const { roomId, turn } = ui.client.getState().snapshot;
      rival({ type: 'pvp_action', roomId, turn, action, index });
    },
    disconnect() { act(() => { rooms.handleDisconnect('peer'); }); },
    advance(ms) {
      ui.advance(ms);
      act(() => { scheduler.advanceBy(ms); });
    },
  };
}
