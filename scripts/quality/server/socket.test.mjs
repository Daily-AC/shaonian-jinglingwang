import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { createAppServer } from '../../../server/app.ts';
import { createFreshSave } from '../../../src/engine/save.ts';

// Use the game's own ws package, not the separate copy installed by jsdom.
const { WebSocket, WebSocketServer } = createRequire(new URL('../../../server/app.ts', import.meta.url))('ws');
const wait = (socket, event) => once(socket, event, { signal: AbortSignal.timeout(3000) });
const initial = Date.UTC(2025, 0, 1);

async function service(t) {
  const prevSink = process.env.SNJLW_TELEMETRY_SINK;
  process.env.SNJLW_TELEMETRY_SINK = 'sqlite';
  let now = initial;
  const dir = mkdtempSync(join(tmpdir(), 'island-socket-'));
  writeFileSync(join(dir, 'index.html'), '<script src="/assets/index-Test_45.js"></script>');
  const clients = [];
  const accepted = [];
  // Capture real accepted web sockets so we can select each supported binary
  // framing and reproduce a transport failure without touching real accounts.
  const upgrade = WebSocketServer.prototype.handleUpgrade;
  t.mock.method(WebSocketServer.prototype, 'handleUpgrade', function (req, socket, head, onSocket) {
    return upgrade.call(this, req, socket, head, (ws, request) => {
      accepted.push(ws);
      onSocket(ws, request);
    });
  });
  let pulse;
  const intervals = globalThis.setInterval;
  t.mock.method(globalThis, 'setInterval', (fn, delay, ...args) => {
    if (delay === 32123) pulse = fn;
    return intervals(fn, delay, ...args);
  });
  const app = createAppServer({
    dbPath: ':memory:', assetArchiveDir: null, distDir: dir, heartbeatIntervalMs: 32123, heartbeatTimeoutMs: 45000,
    now: () => now, host: '127.0.0.1', port: 0,
  });
  t.after(async () => {
    for (const ws of clients) if (ws.readyState === WebSocket.OPEN) ws.terminate();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
    if (prevSink === undefined) delete process.env.SNJLW_TELEMETRY_SINK;
    else process.env.SNJLW_TELEMETRY_SINK = prevSink;
  });
  const info = await app.listen();
  assert.equal(info.host, '127.0.0.1');
  assert.ok(info.port > 0);
  const origin = 'ws://127.0.0.1:' + info.port;
  const endpoint = 'http://127.0.0.1:' + info.port;
  const account = (id, serverName) => {
    const quwanId = String(74000000 + id);
    app.db.getRawDb().prepare("INSERT OR IGNORE INTO users VALUES(?,?,?,'Guest','','',NULL)").run(id, quwanId, 'player' + id);
    if (serverName) {
      const save = createFreshSave(0, '本机' + id, 'F', serverName, 'huoxintu', quwanId);
      assert.equal(app.db.upsertSaveSlot(id, 0, save, 0, 'create').ok, true);
    }
    const live = app.db.createSession(id);
    return { Authorization: 'Bearer ' + live.token };
  };
  const open = (headers = {}, protocol, path = '/ws') => {
    const ws = new WebSocket(origin + path, protocol ? [protocol] : [], {
      headers, perMessageDeflate: false, handshakeTimeout: 2500, autoPong: false,
    });
    clients.push(ws);
    return ws;
  };
  const refused = async (...args) => {
    const ws = open(...args);
    const [, response] = await wait(ws, 'unexpected-response');
    response.resume();
    return response.statusCode;
  };
  const connect = async (headers, protocol, path) => {
    const queue = [];
    const ws = open(headers, protocol, path);
    ws.on('message', data => queue.push(JSON.parse(data.toString())));
    await wait(ws, 'open');
    const peer = accepted.at(-1);
    const next = async (type) => {
      if (!queue.length) await wait(ws, 'message');
      const result = queue.shift();
      assert.equal(result.type, type);
      return result;
    };
    const hello = await next('welcome');
    assert.equal(hello.serverTime, now);
    assert.equal(hello.buildId, 'index-Test_45.js');
    return { ws, peer, hello, next, send: msg => ws.send(JSON.stringify(msg)) };
  };
  const data = async (path, headers, status = 200) => {
    const response = await fetch(endpoint + '/api/' + path, { headers, redirect: 'error', signal: AbortSignal.timeout(3000) });
    assert.equal(response.status, status);
    return response.json();
  };
  return { app, account, connect, refused, data, port: info.port, pulse: () => pulse(), advance(ms) { now += ms; } };
}

test('only a live session and matching page account can open a socket; a replacement evicts just the old connection', async t => {
  const s = await service(t);
  const old = s.account(1);
  const live = s.account(1);
  assert.equal(await s.refused({}, null, '/other'), 404);
  assert.equal(await s.refused(), 401);
  assert.equal(await s.refused(old), 401);
  assert.equal(await s.refused(live, 'snjlw.account.2'), 401);
  assert.equal(s.app.hub.getOnlineCount(), 0);
  const a = await s.connect(live, 'snjlw.account.1', '/ws?local=1');
  assert.equal(a.hello.playerId, 'u_1');
  assert.equal(a.ws.protocol, 'snjlw.account.1');
  const closed = wait(a.ws, 'close');
  const again = await s.connect(live);
  const [code, reason] = await closed;
  assert.equal(code, 4001);
  assert.equal(reason.toString(), 'REPLACED_BY_NEW_SESSION');
  assert.equal(again.hello.playerId, 'u_1');
  assert.equal((await s.data('health')).wsOnlineCount, 1);
  const done = wait(again.ws, 'close');
  await s.app.close();
  assert.equal((await again.next('server_updating')).type, 'server_updating');
  const [shutdown, tag] = await done;
  assert.equal(shutdown, 1001);
  assert.equal(tag.toString(), 'SERVER_SHUTDOWN');
  assert.equal(s.app.hub.getOnlineCount(), 0);
  s.pulse();
});

test('binary, fragmented, string and text frames all reach the same live heartbeat path', async t => {
  const s = await service(t);
  const a = await s.connect(s.account(1));
  for (const type of ['nodebuffer', 'arraybuffer', 'fragments']) {
    a.peer.binaryType = type;
    a.ws.send(Buffer.from('{"type":"ping","ts":7}'));
    assert.deepEqual(await a.next('pong'), { type: 'pong', ts: 7, serverTime: initial });
  }
  a.peer.emit('message', '{"type":"ping","ts":11}');
  assert.equal((await a.next('pong')).ts, 11);
  const livePing = wait(a.ws, 'ping');
  s.advance(44999);
  s.pulse();
  await livePing;
  const touched = wait(a.peer, 'pong');
  a.ws.pong();
  await touched;
  s.advance(44999);
  s.pulse();
  assert.equal(s.app.hub.getOnlineCount(), 1);
  const close = wait(a.ws, 'close');
  s.advance(1);
  s.pulse();
  const [code, reason] = await close;
  assert.equal(code, 4000);
  assert.equal(reason.toString(), 'HEARTBEAT_TIMEOUT');
  assert.equal(s.app.hub.getOnlineCount(), 0);
});

test('verified profiles, matchmaking, quota, rank and history travel through one local app and its temporary SQLite store', async t => {
  const s = await service(t);
  const a = s.account(1, '0002 扇贝镇'), b = s.account(2, '0003 蓝星镇');
  const left = await s.connect(a);
  const right = await s.connect(b);
  const join = { type: 'join_map', mapId: 'route11', x: 12, y: 13, nickname: 'other', avatar: { gender: 'M' }, slotIndex: 0 };
  left.send(join);
  assert.deepEqual((await left.next('map_snapshot')).players, []);
  right.send(join);
  const [seen] = (await right.next('map_snapshot')).players;
  assert.equal(seen.nickname, '本机1');
  assert.equal(seen.avatar.gender, 'F');
  assert.equal((await left.next('player_joined')).player.nickname, '本机2');
  assert.equal((await s.data('quota/state', undefined, 401)).error, 'UNAUTHORIZED');
  assert.equal((await s.data('quota/state', a)).voucherBalance, 0);
  assert.equal((await s.data('pvp/leaderboard')).selfRating, null);
  assert.equal((await s.data('pvp/leaderboard', a)).selfRating.rating, 1000);
  const command = { type: 'pvp_queue_join', mode: 'casual_free', slotIndex: 0 };
  left.send(command);
  assert.equal((await left.next('pvp_queued')).queueSize, 1);
  right.send(command);
  const first = await left.next('pvp_match_found');
  assert.equal(first.snapshot.p1.nickname, '本机1');
  assert.equal(first.snapshot.p2.nickname, '本机2');
  assert.equal((await right.next('pvp_match_found')).snapshot.yourSide, 'p2');
  assert.equal((await s.data('pvp/stats')).activeRooms, 1);
  left.send({ type: 'pvp_action', roomId: first.roomId, turn: 1, action: 'forfeit', index: 0 });
  await left.next('pvp_action_ack');
  await left.next('pvp_turn_resolved');
  const result = await left.next('pvp_match_end');
  assert.equal(result.winnerUserId, 2);
  assert.equal(result.ratingDelta, 0);
  const rows = (await s.data('pvp/history?mine=1', a)).matches;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].winnerUserId, 2);
  const events = s.app.db.getTelemetrySummary().byEvent;
  assert.equal(events.find(r => r.eventName === 'pvp_match_end').count, 1);
  assert.equal(events.find(r => r.eventName === 'pvp_queue').count, 2);
});

test('channel stats group aliases and count only known friends, while anonymous viewers see no friend counts', async t => {
  const s = await service(t);
  const channels = ['0001 源深镇', '扇贝镇', '0003', '0004 other', 'unknown', '0002 扇贝镇'];
  let viewer;
  for (const [i, name] of channels.entries()) {
    const header = s.account(i + 1, name);
    if (!i) viewer = header;
    await s.connect(header);
  }
  const db = s.app.db;
  for (const id of [2, 6]) {
    assert.equal(db.requestFriend(id, '74000001').status, 'pending');
    assert.equal(db.respondFriendRequest(1, String(74000000 + id), true).status, 'accepted');
  }
  const mine = await s.data('channels/stats', viewer);
  assert.equal(mine.totalOnline, 6);
  assert.deepEqual(mine.channels.map(c => c.onlineCount), [2, 2, 1, 1, 0, 0, 0, 0]);
  assert.deepEqual(mine.channels.map(c => c.friendOnlineCount), [0, 2, 0, 0, 0, 0, 0, 0]);
  const guest = await s.data('channels/stats');
  assert.equal(guest.totalOnline, 6);
  assert.ok(guest.channels.every(c => c.friendOnlineCount === 0));
});

test('socket lifecycle tolerates a failed ping, send after close, error during cleanup and a duplicate server close', async t => {
  const s = await service(t);
  const first = await s.connect(s.account(1));
  const second = await s.connect(s.account(2));
  const broken = () => { throw Error('disconnected'); };
  t.mock.method(first.peer, 'ping', broken);
  s.pulse();
  assert.equal(s.app.hub.getUserPresence(1).online, false);
  assert.equal(s.app.hub.getUserPresence(2).online, true);
  const gone = wait(second.ws, 'close');
  t.mock.method(second.peer, 'close', broken);
  assert.equal(s.app.hub.evictUser(2), true);
  assert.equal((await gone)[0], 1006);
  const third = await s.connect(s.account(3));
  t.mock.method(third.peer, 'terminate', broken);
  third.peer.emit('error', Error('temporary read error'));
  assert.equal(s.app.hub.getUserPresence(3).online, false);
  third.ws.terminate();
  first.ws.terminate();
  const fourth = await s.connect(s.account(4));
  const closed = wait(fourth.ws, 'close');
  fourth.peer.close(1000);
  s.app.hub.sendToUser(4, { type: 'server_updating' });
  fourth.peer.emit('message', '{"type":"pvp_reconnect"}');
  s.pulse();
  assert.equal((await closed)[0], 1000);
  const last = await s.connect(s.account(5));
  const terminate = last.peer.terminate.bind(last.peer);
  t.mock.method(last.peer, 'close', broken);
  t.mock.method(last.peer, 'terminate', () => { terminate(); broken(); });
  await s.app.close();
  await s.app.close();
  assert.equal(s.app.hub.getOnlineCount(), 0);
});

test('listener setup rejects a conflicting loopback port and leaves the first server healthy', async t => {
  const s = await service(t);
  const second = createAppServer({ dbPath: ':memory:', assetArchiveDir: null, heartbeatIntervalMs: 0 });
  t.after(() => second.close());
  await assert.rejects(second.listen(s.port, '127.0.0.1'), err => err.code === 'EADDRINUSE');
  assert.equal((await s.data('health')).ok, true);
});
