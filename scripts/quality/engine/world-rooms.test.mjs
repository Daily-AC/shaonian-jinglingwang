import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, remote, joined, chat, move } from './world-fixture.mjs';

function populated(socket) {
  socket.packet({ type: 'welcome', playerId: 'self', buildId: 'index-test1.js' });
  socket.packet({ type: 'map_snapshot', mapId: 'route11', players: [remote()] });
  socket.packet({ type: 'chat_message', message: chat(1) });
  socket.packet({ type: 'chat_message', message: chat(2, 'world') });
}
const ids = (messages) => messages.map((m) => m.id);
function cleared(s) {
  assert.deepEqual(s.remotePlayers, [], 'no ghosts');
  assert.deepEqual(s.remoteChatBubbles, {}, 'old room bubbles are not carried into another map');
  assert.deepEqual(ids(s.mapChatMessages), [], 'no old map chat');
  assert.deepEqual(ids(s.worldChatMessages), ['test-2'], 'world channel remains connected');
}

test('connect reuses a live socket, clears the old map immediately and rejects late traffic', (t) => {
  const { connect, client, snapshot, sockets, tick } = world(t);
  const socket = connect();
  populated(socket);
  assert.equal(snapshot().remotePlayers.length, 1);
  assert.equal(snapshot().remoteChatBubbles.guest.text, '示例1');
  client.sendMove(move(101));
  client.sendMove(move(102));
  const observed = [];
  const off = client.subscribe((s) => observed.push(s));
  client.connect(joined('shanbei'));
  assert.equal(sockets.length, 1);
  cleared(snapshot());
  cleared(observed.at(-1));
  assert.deepEqual(
    socket.sent.map((msg) => msg.type),
    ['join_map', 'move', 'join_map'],
  );
  tick(100);
  assert.equal(socket.sent.length, 3);
  const peer = remote('another', 'shanbei');
  socket.packet({ type: 'map_snapshot', mapId: 'shanbei', players: [peer] });
  socket.packet({
    type: 'chat_history',
    channel: 'map',
    mapId: 'shanbei',
    messages: [chat(3, 'map', 'shanbei')],
  });
  for (const stale of [
    { type: 'map_snapshot', mapId: 'route11', players: [remote()] },
    { type: 'chat_history', channel: 'map', mapId: 'route11', messages: [chat(4)] },
    { type: 'chat_message', message: chat(5) },
    { type: 'player_joined', player: remote() },
    { type: 'player_updated', player: remote() },
    { type: 'player_moved', playerId: 'another', seq: 30, x: 0, y: 0 },
    { type: 'player_left', playerId: 'another' },
  ])
    socket.packet({ mapId: 'route11', ...stale });
  assert.deepEqual(snapshot().remotePlayers, [peer]);
  assert.deepEqual(ids(snapshot().mapChatMessages), ['test-3']);
  assert.deepEqual(snapshot().remoteChatBubbles, {});
  off();
});

for (const phase of ['offline', 'connecting']) {
  test(
    'a room change while ' + phase + ' sends only the last selection after opening and never mixes rooms',
    (t) => {
      const { connect, client, snapshot, sockets, tick } = world(t);
      const old = connect();
      populated(old);
      old.end();
      assert.equal(snapshot().status, 'disconnected');
      assert.deepEqual(ids(snapshot().mapChatMessages), ['test-1']);
      if (phase === 'connecting') tick(1000);
      client.connect(joined('shanbei'));
      assert.equal(snapshot().status, 'connecting');
      cleared(snapshot());
      client.connect(joined('eco_ice'));
      assert.equal(sockets.length, 2);
      const current = sockets.at(-1);
      assert.deepEqual(current.sent, []);
      current.open();
      assert.deepEqual(
        current.sent.map((m) => [m.type, m.mapId]),
        [['join_map', 'eco_ice']],
      );
      old.packet({ type: 'chat_message', message: chat(6) });
      old.end(4001);
      current.packet({ type: 'chat_message', message: chat(7, 'map', 'shanbei') });
      tick(1200);
      assert.equal(sockets.length, 2);
      assert.equal(snapshot().status, 'connected');
      cleared(snapshot());
    },
  );
}

test('same-map refresh and reconnection retain its chat, recompute peers, and merge server history once', (t) => {
  const { connect, client, snapshot, sockets, tick } = world(t);
  const old = connect();
  populated(old);
  client.connect(joined());
  assert.equal(sockets.length, 1);
  assert.deepEqual(ids(snapshot().mapChatMessages), ['test-1']);
  assert.equal(snapshot().remotePlayers.length, 1);
  assert.equal(snapshot().remoteChatBubbles.guest.text, '示例1');
  old.end();
  assert.equal(snapshot().remotePlayers.length, 0);
  assert.deepEqual(snapshot().remoteChatBubbles, {});
  client.connect(joined());
  assert.equal(sockets.length, 2);
  const current = sockets[1];
  current.open();
  assert.deepEqual(ids(snapshot().mapChatMessages), ['test-1']);
  current.packet({ type: 'chat_history', channel: 'map', mapId: 'route11', messages: [chat(3), chat(1)] });
  current.packet({ type: 'chat_history', channel: 'world', mapId: null, messages: [chat(2, 'world')] });
  assert.deepEqual(ids(snapshot().mapChatMessages), ['test-1', 'test-3']);
  assert.deepEqual(ids(snapshot().worldChatMessages), ['test-2']);
  tick(1200);
  assert.equal(sockets.length, 2);
});

for (const room of ['home', 'manor']) {
  test('returning to ' + room + ' keeps presence and world chat but sends no room or movement data', (t) => {
    const { connect, client, snapshot, tick } = world(t);
    const socket = connect();
    populated(socket);
    client.sendMove(move(43));
    client.sendMove(move(44, false));
    client.joinMap(joined(room));
    client.sendMove(move(45, true, room));
    tick(120);
    assert.deepEqual(socket.sent.slice(-2), [
      { type: 'leave_map', mapId: 'route11' },
      { type: 'set_presence', slotIndex: 0, serverName: '测试岛' },
    ]);
    assert.equal(
      socket.sent.some((m) => m.mapId === room),
      false,
    );
    socket.packet({ type: 'chat_message', message: chat(3) });
    cleared(snapshot());
    assert.equal(client.sendChat('world', '  好   友  '), true);
    assert.deepEqual(socket.sent.at(-1), { type: 'chat_send', channel: 'world', text: '好 友' });
    client.joinMap(joined(room));
    assert.equal(socket.sent.at(-1).type, 'set_presence');
    client.connect(joined('shanbei'));
    assert.equal(socket.sent.at(-1).mapId, 'shanbei');
    cleared(snapshot());
  });
}

test('switching presence while the handshake is pending sends only the last slot and never joins a private room', (t) => {
  const { client, sockets, connect, snapshot } = world(t);
  client.connect(joined());
  client.setPresence({ slotIndex: 1, serverName: '样例二' });
  client.setPresence({ slotIndex: 2, serverName: '样例三' });
  assert.equal(sockets.length, 1);
  const socket = sockets[0];
  socket.open();
  assert.deepEqual(socket.sent, [{ type: 'set_presence', slotIndex: 2, serverName: '样例三' }]);
  connect();
  populated(socket);
  client.setPresence({});
  assert.deepEqual(socket.sent.slice(-2), [{ type: 'leave_map', mapId: 'route11' }, { type: 'set_presence' }]);
  cleared(snapshot());
});
