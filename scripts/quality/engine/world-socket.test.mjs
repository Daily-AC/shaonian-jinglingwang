import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorldMultiplayerClient } from '../../../src/engine/multiplayer.ts';
import { browserGlobals } from './browser.mjs';
import { avatar, world, joined, move, remote, chat } from './world-fixture.mjs';

test('a delayed handshake receives only the latest position, appearance and slot on the selected account', (t) => {
  const { client, sockets, tick, snapshot } = world(t);
  const changes = [];
  const stop = client.subscribe((s) => changes.push(s.status));
  const params = joined();
  client.connect(params);
  assert.equal(snapshot().status, 'connecting');
  const first = sockets[0];
  assert.equal(first.url, 'wss://test.invalid:8123/ws');
  assert.equal(first.protocol, 'snjlw.account.43');
  assert.equal(client.sendRawJson({ type: 'test' }), false);
  assert.equal(client.sendChat('world', '未连接'), false);
  params.x = 2;
  params.avatar.costumeId = 'later';
  first.open();
  assert.deepEqual(first.sent, [{ ...joined(), x: 111.2, y: 102.2, type: 'join_map' }]);
  assert.deepEqual(changes, ['disconnected', 'connecting', 'connected']);
  stop();
  const style = { ...avatar, followerSpeciesId: 'bobo', followerShiny: true };
  client.updateAvatar('飞行样例', style, { slotIndex: 1, serverName: '测试岛二' });
  assert.deepEqual(first.sent.at(-1), {
    type: 'update_avatar',
    nickname: '飞行样例',
    avatar: style,
    slotIndex: 1,
    serverName: '测试岛二',
  });
  style.costumeId = 'other';
  client.sendMove(move(541.37));
  first.end();
  tick(999);
  assert.equal(sockets.length, 1);
  tick(1);
  assert.equal(sockets.length, 2);
  sockets[1].open();
  assert.deepEqual(sockets[1].sent[0], {
    ...joined(),
    ...move(541.4),
    y: 160.2,
    type: 'join_map',
    nickname: '飞行样例',
    avatar: { ...avatar, followerSpeciesId: 'bobo', followerShiny: true },
    slotIndex: 1,
    serverName: '测试岛二',
  });
  assert.equal(changes.length, 3);
});

test('reconnects double up to eight seconds, reset after a successful opening and ignore stale sockets', (t) => {
  const { client, connect, snapshot, sockets, tick } = world(t, { https: false, bound: false });
  const first = connect();
  assert.equal(first.url, 'ws://test.invalid:8123/ws');
  assert.equal(first.protocol, undefined);
  first.dispatch('error');
  assert.equal(snapshot().status, 'connected');
  client.reconnectNow();
  assert.equal(sockets.length, 1);
  for (const [i, delay] of [1000, 2000, 4000, 8000, 8000].entries()) {
    sockets.at(-1).end(1006);
    assert.equal(snapshot().status, 'disconnected');
    tick(delay - 1);
    assert.equal(sockets.length, i + 1);
    tick(1);
    assert.equal(snapshot().status, 'connecting');
    client.reconnectNow();
    assert.equal(sockets.length, i + 2);
  }
  const current = sockets.at(-1);
  current.open();
  first.open();
  assert.deepEqual(first.closed, [[1000, 'STALE_SOCKET']]);
  first.failClose = true;
  first.open();
  first.packet({ type: 'server_updating' });
  first.end(4001);
  assert.equal(snapshot().status, 'connected');
  assert.equal(snapshot().serverUpdating, false);
  current.end();
  tick(1000);
  assert.equal(sockets.length, 7);
  sockets.at(-1).end();
  client.reconnectNow();
  assert.equal(sockets.length, 8);
  sockets.at(-1).open();
  tick(2000);
  assert.equal(sockets.length, 8);
});

test('retired sessions and normal closes never auto-reconnect, and intentional disconnect releases a joining socket', (t) => {
  const { connect, snapshot, sockets, tick, client } = world(t);
  const socket = connect();
  socket.end(4001);
  assert.equal(snapshot().status, 'evicted');
  assert.match(snapshot().evictionMessage, /其他窗口/);
  client.reconnectNow();
  tick(45000);
  assert.equal(sockets.length, 1);
  client.disconnect();
  client.connect(joined());
  sockets.at(-1).end(1000);
  tick(45000);
  assert.equal(sockets.length, 2);
  assert.equal(snapshot().status, 'disconnected');
  client.connect(joined());
  const opening = sockets.at(-1);
  opening.failClose = true;
  client.disconnect(1000, 'LOGOUT');
  assert.deepEqual(opening.closed, [[1000, 'LOGOUT']]);
  opening.failClose = false;
  opening.open();
  assert.deepEqual(opening.closed.at(-1), [1000, 'STALE_SOCKET']);
  client.reconnectNow();
  tick(90000);
  assert.equal(sockets.length, 3);
  assert.equal(snapshot().status, 'disconnected');
});

test('server maintenance keeps the previous build marker until a definitive welcome arrives', (t) => {
  const { client, snapshot, connect, tick } = world(t);
  const first = connect();
  assert.equal(client.getClientBuildId(), 'index-test1.js');
  first.packet({ type: 'welcome', playerId: 'local', buildId: 'index-test1.js' });
  assert.equal(snapshot().newVersionReady, false);
  first.packet({ type: 'server_updating' });
  assert.equal(snapshot().serverUpdating, true);
  first.end();
  assert.equal(snapshot().serverUpdating, true);
  client.reconnectNow();
  const next = connect();
  next.packet({ type: 'welcome', playerId: 'fresh', buildId: 'index-test2.js' });
  assert.equal(snapshot().serverUpdating, false);
  assert.equal(snapshot().newVersionReady, true);
  assert.equal(snapshot().selfPlayerId, 'fresh');
  tick(19999);
  assert.equal(next.sent.length, 1);
  tick(1);
  assert.deepEqual(next.sent.at(-1), { type: 'ping', ts: Date.now() });
  next.packet({ type: 'pong', ts: 123, serverTime: 124 });
  client.disconnect();
  const count = next.sent.length;
  tick(40000);
  assert.equal(next.sent.length, count);
  assert.equal(next.sent.at(-1).type, 'leave_map');
});

test('private presence survives a transient drop without joining a public map, while offline logout cancels recovery', (t) => {
  const { client, sockets, tick, snapshot } = world(t, { build: false });
  client.setPresence({ slotIndex: 0 });
  const socket = sockets[0];
  socket.open();
  assert.deepEqual(socket.sent, [{ type: 'set_presence', slotIndex: 0 }]);
  socket.packet({ type: 'welcome', playerId: 'local', buildId: 'new.js' });
  assert.equal(client.getClientBuildId(), null);
  assert.equal(snapshot().newVersionReady, false);
  socket.end();
  tick(1000);
  const next = sockets[1];
  next.open();
  assert.deepEqual(next.sent, [{ type: 'set_presence', slotIndex: 0 }]);
  next.end();
  client.disconnect();
  tick(10000);
  assert.equal(sockets.length, 2);
});

test('malformed frames and write failures cannot replace real players or leak callbacks after unsubscribe', (t) => {
  const { client, connect, snapshot } = world(t);
  const socket = connect();
  const pvp = [],
    social = [],
    errors = [];
  const remove = [
    client.subscribeCustomMessages((m) => pvp.push(m.type)),
    client.subscribeChatErrors(() => {
      throw new Error('panel removed');
    }),
    client.subscribeChatErrors((message) => errors.push(message)),
    client.subscribeSocialEvents(() => {
      throw new Error('panel removed');
    }),
    client.subscribeSocialEvents((message) => social.push(message.kind)),
  ];
  socket.dispatch('message', { data: new Uint8Array([7]) });
  socket.dispatch('message', { data: '{broken' });
  socket.packet({ type: 'pvp_match' });
  socket.packet({ type: 'social_event', event: { kind: 'request_received' } });
  for (const code of ['CHAT_RATE_LIMITED', 'NOT_IN_MAP', 'EMPTY_CHAT', 'OTHER'])
    socket.packet({ type: 'error', code, message: code });
  assert.deepEqual(pvp, ['pvp_match']);
  assert.deepEqual(social, ['request_received']);
  assert.deepEqual(errors, ['CHAT_RATE_LIMITED', 'NOT_IN_MAP', 'EMPTY_CHAT']);
  remove.forEach((stop) => stop());
  socket.packet({ type: 'pvp_peer' });
  socket.packet({ type: 'social_event', event: { kind: 'home_blessed' } });
  socket.packet({ type: 'error', code: 'EMPTY_CHAT', message: 'ignored' });
  assert.deepEqual([pvp.length, social.length, errors.length], [1, 1, 3]);
  assert.equal(snapshot().remotePlayers.length, 0);
  assert.equal(client.sendRawJson({ type: 'pvp_join' }), true);
  assert.equal(socket.sent.at(-1).type, 'pvp_join');
  socket.failSend = true;
  assert.equal(client.sendRawJson({ type: 'pvp_leave' }), false);
  assert.equal(client.sendChat('world', '样例'), false);
});

test('a non-browser environment can use an explicitly installed transport without timers, but never requires it', (t) => {
  const { client, connect, snapshot, sockets } = world(t, { browser: false, bound: false });
  const params = joined();
  delete params.slotIndex;
  delete params.serverName;
  const socket = connect(params);
  assert.equal(socket.url, 'ws://127.0.0.1:8795/ws');
  assert.equal('slotIndex' in socket.sent[0], false);
  assert.equal('serverName' in socket.sent[0], false);
  client.sendMove(move(7));
  client.sendMove(move(8, false));
  assert.deepEqual(
    socket.sent.slice(-2).map((m) => m.moving),
    [true, false],
  );
  socket.packet({ type: 'player_joined', mapId: 'route11', player: remote() });
  socket.packet({ type: 'chat_message', message: chat(1) });
  assert.equal(snapshot().remotePlayers.length, 1);
  socket.end();
  assert.equal(sockets.length, 1);
});

test('no WebSocket support keeps the client offline and makes reconnect a safe no-op', (t) => {
  browserGlobals(t, { WebSocket: undefined });
  const client = new WorldMultiplayerClient();
  client.reconnectNow();
  client.connect(joined());
  client.reconnectNow();
  assert.equal(client.getSnapshot().status, 'disconnected');
  client.disconnect();
  assert.equal(client.sendRawJson({}), false);
});

test('an intentional logout leaves its active map once before closing and drops queued movement', (t) => {
  const { client, connect, tick, snapshot } = world(t);
  const socket = connect();
  socket.packet({ type: 'map_snapshot', mapId: 'route11', players: [remote()] });
  socket.packet({ type: 'chat_message', message: chat(3) });
  assert.equal(snapshot().remotePlayers.length, 1);
  assert.equal(snapshot().mapChatMessages.length, 1);
  assert.equal(snapshot().remoteChatBubbles.guest.text, '示例3');
  client.sendMove(move(210));
  client.sendMove(move(211));
  client.disconnect(1000, 'USER_LOGOUT');
  assert.deepEqual(socket.sent.at(-1), { type: 'leave_map', mapId: 'route11' });
  assert.deepEqual(socket.closed, [[1000, 'USER_LOGOUT']]);
  assert.equal(snapshot().status, 'disconnected');
  assert.deepEqual(snapshot().remotePlayers, []);
  assert.deepEqual(snapshot().mapChatMessages, []);
  assert.deepEqual(snapshot().remoteChatBubbles, {});
  const n = socket.sent.length;
  client.disconnect();
  tick(30000);
  assert.equal(socket.sent.length, n);
  assert.equal(socket.sent.filter((m) => m.type === 'leave_map').length, 1);
});
