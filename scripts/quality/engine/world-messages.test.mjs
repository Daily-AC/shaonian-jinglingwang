import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserGlobals } from './browser.mjs';
import { chat, move, remote, joined, world } from './world-fixture.mjs';

const packet = (seq, playerId = 'guest', mapId = 'route11') => ({
  type: 'player_moved',
  mapId,
  playerId,
  x: 100 + seq,
  y: 124,
  moving: true,
  facing: 'left',
  dirY: 'b',
  seq,
  serverTs: seq * 640,
});
const ids = (messages) => messages.map((m) => m.id);

test('same-tick moves flow to interpolation immediately but trigger only one roster update', async (t) => {
  const { client, connect, snapshot } = world(t);
  const socket = connect();
  socket.packet({ type: 'welcome', playerId: 'self' });
  socket.packet({ type: 'map_snapshot', mapId: 'route11', players: [remote(), remote('self')] });
  assert.deepEqual(snapshot().remotePlayers, [remote()]);
  const snaps = [],
    events = [];
  const off = client.subscribe((s) => snaps.push(s)),
    stop = client.subscribeRemoteMotion((ev) => events.push(ev));
  for (const ignored of [packet(2, 'self'), packet(1, 'unknown'), packet(1, 'guest', 'shanbei'), packet(0)])
    socket.packet(ignored);
  assert.deepEqual(events, []);
  socket.packet(packet(1));
  socket.packet(packet(2));
  socket.packet(packet(1));
  assert.equal(snaps.length, 1);
  assert.deepEqual(
    events.map((e) => [e.seq, e.x, e.y, e.receivedAt]),
    [
      [1, 101, 124, 1000],
      [2, 102, 124, 1000],
    ],
  );
  await Promise.resolve();
  assert.equal(snaps.length, 2);
  assert.deepEqual(snapshot().remotePlayers, [
    { ...remote(), facing: 'left', dirY: 'b', x: 102, y: 124, seq: 2, moving: true, updatedAt: 1280 },
  ]);
  socket.packet(packet(3));
  socket.packet({ type: 'player_left', mapId: 'route11', playerId: 'guest' });
  await Promise.resolve();
  assert.equal(snaps.length, 3);
  assert.deepEqual(snapshot().remotePlayers, []);
  off();
  stop();
  socket.packet({ type: 'player_joined', mapId: 'route11', player: remote() });
  socket.packet(packet(4));
  await Promise.resolve();
  assert.equal(events.length, 3);
  assert.equal(snaps.length, 3);
});

test('an older webview without queueMicrotask publishes the same motion on its promise queue', async (t) => {
  const { client, connect } = world(t);
  browserGlobals(t, { queueMicrotask: undefined });
  const socket = connect();
  socket.packet({ type: 'player_joined', mapId: 'route11', player: remote() });
  const seen = [];
  client.subscribe((s) => seen.push(s.remotePlayers[0]?.seq));
  socket.packet(packet(1));
  socket.packet(packet(2));
  await Promise.resolve();
  assert.deepEqual(seen, [0, 2]);
});

test('identity updates ignore self and the old room, and presence-only clients never appear in public rooms', (t) => {
  const { client, connect, snapshot } = world(t);
  const socket = connect();
  for (const p of [remote('self'), remote()])
    socket.packet({ type: 'player_joined', mapId: 'route11', player: p });
  socket.packet({ type: 'welcome', playerId: 'self' });
  const updated = { ...remote(), nickname: '新外观', avatar: { ...remote().avatar, followerShiny: true } };
  for (const p of [remote('self'), updated])
    socket.packet({ type: 'player_updated', mapId: 'route11', player: p });
  socket.packet({ type: 'player_joined', mapId: 'route11', player: remote('self') });
  assert.deepEqual(snapshot().remotePlayers, [updated]);
  client.setPresence({});
  for (const m of [
    { type: 'player_joined', player: remote() },
    { type: 'player_updated', player: updated },
    { type: 'map_snapshot', players: [remote()] },
    packet(9),
    { type: 'player_left', playerId: 'guest' },
    { type: 'chat_history', channel: 'map', messages: [chat(1)] },
    { type: 'chat_message', message: chat(1) },
  ])
    socket.packet({ mapId: 'route11', ...m });
  assert.deepEqual(snapshot().remotePlayers, []);
  assert.deepEqual(snapshot().mapChatMessages, []);
  client.updateAvatar('测试角色', updated.avatar);
  assert.deepEqual(socket.sent.at(-1), { type: 'update_avatar', avatar: updated.avatar, nickname: '测试角色' });
});

test('history deduplication preserves live text, chronological order and separate world and map limits', (t) => {
  const { connect, snapshot } = world(t);
  const socket = connect();
  for (const [channel, cap] of [
    ['map', 50],
    ['world', 60],
  ]) {
    const current = () => (channel === 'world' ? snapshot().worldChatMessages : snapshot().mapChatMessages);
    const live = { ...chat(100, channel), text: '实时消息' };
    socket.packet({ type: 'chat_message', message: live });
    socket.packet({ type: 'chat_message', message: live });
    const history = Array.from({ length: 100 }, (_, i) => chat(100 - i, channel));
    socket.packet({
      type: 'chat_history',
      channel,
      mapId: channel === 'map' ? 'route11' : null,
      messages: history,
    });
    assert.equal(current().length, cap);
    assert.deepEqual(
      ids(current()),
      Array.from({ length: cap }, (_, i) => 'test-' + (101 - cap + i)),
    );
    assert.equal(current().at(-1).text, '实时消息');
    socket.packet({ type: 'chat_message', message: chat(101, channel) });
    assert.equal(current().length, cap);
    assert.equal(current()[0].sentAt, 102 - cap);
    const local = current();
    local.splice(0);
    assert.equal(current().length, cap);
  }
  assert.equal(snapshot().remoteChatBubbles.guest.text, '示例101');
});

test('message bubbles independently refresh their TTL and disappear when a player leaves', (t) => {
  const { client, connect, snapshot, tick } = world(t);
  const socket = connect();
  const changes = [];
  client.subscribe((s) => changes.push(Object.keys(s.remoteChatBubbles)));
  const send = (id, player) =>
    socket.packet({ type: 'chat_message', message: chat(id, 'map', 'route11', player) });
  send(10, 'a');
  assert.equal(snapshot().remoteChatBubbles.a.expiresAt, Date.now() + 4500);
  tick(1000);
  send(11, 'b');
  tick(1000);
  send(12, 'a');
  tick(3499);
  assert.deepEqual(Object.keys(snapshot().remoteChatBubbles), ['a', 'b']);
  const old = changes.length;
  tick(21);
  assert.equal(changes.length, old + 1);
  assert.deepEqual(changes.at(-1), ['a']);
  const copy = snapshot().remoteChatBubbles;
  copy.a.text = 'changed';
  assert.equal(snapshot().remoteChatBubbles.a.text, '示例12');
  tick(980);
  assert.deepEqual(snapshot().remoteChatBubbles, {});
  tick(100);
  send(13, 'temporary');
  socket.packet({ type: 'player_left', mapId: 'route11', playerId: 'temporary' });
  assert.deepEqual(snapshot().remoteChatBubbles, {});
  const before = changes.length;
  socket.packet({ type: 'player_left', mapId: 'route11', playerId: 'unknown' });
  assert.equal(changes.length, before);
});

test('chat sending normalizes whitespace and enforces an eighty-character Unicode limit before transport', (t) => {
  const { connect, client } = world(t);
  const socket = connect();
  assert.equal(client.sendChat('map', ' \n\t\r '), false);
  assert.equal(client.sendChat('world', '  你好\n  ✨  \t 冒险  '), true);
  assert.deepEqual(socket.sent.at(-1), { type: 'chat_send', channel: 'world', text: '你好 ✨ 冒险' });
  const content = '😀'.repeat(81);
  assert.equal(client.sendChat('map', content), true);
  assert.equal(socket.sent.at(-1).text, '😀'.repeat(80));
});

test('one movement sample per 65ms, transient stops canceled and a stable stop sent after 90ms', (t) => {
  const { client, connect, tick } = world(t);
  const socket = connect();
  const motions = () => socket.sent.filter((m) => m.type === 'move');
  client.sendMove(move(310.11));
  client.sendMove(move(310.14));
  tick(10);
  client.sendMove(move(315));
  tick(10);
  client.sendMove(move(319));
  tick(44);
  assert.equal(motions().length, 1);
  tick(1);
  assert.deepEqual(
    motions().map((m) => [m.seq, m.x, m.y]),
    [
      [1, 310.1, 160.2],
      [2, 319, 160.2],
    ],
  );
  client.sendMove(move(319, false));
  tick(30);
  client.sendMove(move(319));
  tick(100);
  assert.equal(motions().length, 2);
  client.sendMove(move(319, false));
  tick(20);
  client.sendMove(move(320, false));
  tick(69);
  assert.equal(motions().length, 2);
  tick(1);
  assert.deepEqual(motions().at(-1), { ...move(320, false), type: 'move', seq: 3, y: 160.2 });
  client.sendMove(move(320, false));
  assert.equal(motions().length, 3);
});

test('leaving, switching or closing the room cancels old queued movement and stop notifications', (t) => {
  const { client, connect, tick } = world(t);
  const socket = connect();
  for (const op of ['presence', 'leave', 'rejoin', 'disconnect']) {
    const active = op === 'disconnect';
    for (const stop of active ? [false] : [false, true]) {
      client.joinMap(joined());
      tick(90);
      client.sendMove(move(220));
      client.sendMove(move(221, !stop));
      const before = socket.sent.filter((m) => m.type === 'move').length;
      if (op === 'presence') client.setPresence({});
      else if (op === 'rejoin') client.joinMap(joined('shanbei'));
      else if (op === 'leave') client.leaveMap('route11');
      else client.disconnect();
      client.sendMove(move(222));
      tick(300);
      assert.equal(socket.sent.filter((m) => m.type === 'move').length, before);
    }
  }
});

test('an immediate stop replaces a throttled move and a later movement cancels the queued stop', (t) => {
  const { client, connect, tick } = world(t);
  const socket = connect();
  client.sendMove(move(170));
  client.sendMove(move(171));
  client.sendMove(move(172, false));
  tick(50);
  client.sendMove(move(173));
  tick(150);
  assert.deepEqual(
    socket.sent.filter((x) => x.type === 'move').map((m) => [m.x, m.moving]),
    [
      [170, true],
      [173, true],
    ],
  );
  tick(80);
  client.sendMove(move(178));
  tick(63);
  client.sendMove(move(179));
  tick(2);
  client.sendMove(move(181));
  tick(20);
  assert.deepEqual(
    socket.sent
      .filter((m) => m.type === 'move')
      .slice(-2)
      .map((m) => m.x),
    [178, 181],
  );
});

test('a second bubble arriving in the expiry grace period cannot keep the first sender visible', (t) => {
  const { connect, snapshot, tick } = world(t);
  const socket = connect();
  socket.packet({ type: 'chat_message', message: chat(1, 'map', 'route11', 'old') });
  tick(4507);
  socket.packet({ type: 'chat_message', message: chat(2, 'map', 'route11', 'next') });
  assert.deepEqual(Object.keys(snapshot().remoteChatBubbles), ['next']);
  tick(4520);
  assert.deepEqual(snapshot().remoteChatBubbles, {});
});

test('a stop before the socket opens joins at the latest location and never replays an older stop', (t) => {
  const { client, sockets, tick } = world(t);
  client.connect(joined());
  client.sendMove(move(210));
  client.sendMove(move(211, false));
  const socket = sockets[0];
  assert.deepEqual(socket.sent, []);
  socket.open();
  assert.equal(socket.sent[0].moving, false);
  assert.equal(socket.sent[0].x, 211);
  client.sendMove(move(212, false));
  tick(100);
  assert.deepEqual(
    socket.sent.map((m) => [m.type, m.x]),
    [
      ['join_map', 211],
      ['move', 212],
    ],
  );
});

test('a disconnect cancels a pending stop and the next login keeps its own movement sequence', (t) => {
  const { client, connect, tick } = world(t);
  const prior = connect();
  client.sendMove(move(55));
  client.sendMove(move(57, false));
  client.disconnect();
  const now = connect(joined('shanbei'));
  tick(100);
  client.sendMove(move(481, true, 'shanbei'));
  assert.equal(prior.sent.at(-1).type, 'leave_map');
  assert.deepEqual(
    now.sent.map((m) => [m.type, m.mapId, m.seq]),
    [
      ['join_map', 'shanbei', undefined],
      ['move', 'shanbei', 1],
    ],
  );
});

test('updating a name without slot metadata keeps the selected character on the next connection', (t) => {
  const { client, connect, tick, sockets } = world(t);
  const prior = connect();
  const pet = { ...remote().avatar, followerShiny: true };
  client.updateAvatar('换装伙伴', pet);
  assert.deepEqual(prior.sent.at(-1), { type: 'update_avatar', nickname: '换装伙伴', avatar: pet });
  prior.end();
  tick(1000);
  const next = sockets.at(-1);
  next.open();
  assert.deepEqual(next.sent[0], {
    type: 'join_map',
    ...joined(),
    x: 111.2,
    y: 102.2,
    nickname: '换装伙伴',
    avatar: pet,
  });
});

test('leaving before a delayed handshake never enters the abandoned room', (t) => {
  const { client, sockets } = world(t);
  client.connect(joined());
  client.leaveMap('route11');
  sockets[0].open();
  assert.deepEqual(sockets[0].sent, []);
  client.setPresence({ serverName: '样例三' });
  assert.deepEqual(sockets[0].sent, [{ type: 'set_presence', serverName: '样例三' }]);
});

test('a headless socket transitions through presence, leaves a room and reconnects without browser timers', (t) => {
  const { client, connect, sockets, snapshot } = world(t, { browser: false });
  const original = connect();
  client.joinMap(joined('shanbei'));
  client.setPresence({ slotIndex: 1 });
  client.leaveMap('shanbei');
  assert.equal(snapshot().remotePlayers.length, 0);
  assert.deepEqual(
    original.sent.map((m) => m.type),
    ['join_map', 'join_map', 'leave_map', 'set_presence', 'leave_map'],
  );
  const current = connect(joined('route15'));
  assert.ok(current === original);
  current.end();
  client.reconnectNow();
  sockets[1].open();
  assert.equal(sockets[1].sent[0].mapId, 'route15');
});
