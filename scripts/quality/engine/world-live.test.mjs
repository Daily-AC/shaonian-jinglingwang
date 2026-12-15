import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { createAppServer } from '../../../server/app.ts';
import { WorldMultiplayerClient } from '../../../src/engine/multiplayer.ts';
import { bindPageAccount } from '../../../src/engine/pageAccount.ts';
import { browserGlobals } from './browser.mjs';

function when(client, condition, label) {
  if (condition(client.getSnapshot())) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error('Missing ' + label));
    }, 5000);
    const off = client.subscribe((snapshot) => {
      if (condition(snapshot)) {
        clearTimeout(timer);
        off();
        resolve();
      }
    });
  });
}
const joinRoom = (mapId) => ({
  mapId,
  x: 130.1,
  y: 160.2,
  facing: 'right',
  dirY: 'f',
  moving: false,
  nickname: '测试角色',
  avatar: { gender: 'F', costumeId: 'starter_cap' },
  slotIndex: 0,
  serverName: '测试岛',
});

test('real SQLite, authenticated sockets and three trainers keep map chat isolated through a live room change', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'snjlw-room-fixture-'));
  const distDir = join(root, 'dist');
  mkdirSync(distDir);
  const server = createAppServer({
    dbPath: join(root, 'roles.sqlite'),
    distDir,
    port: 0,
    host: '127.0.0.1',
    rateLimitMax: 60,
  });
  const clients = [],
    sockets = new Map(),
    sessions = new Map();
  try {
    const info = await server.listen(0, '127.0.0.1');
    const location = new URL(info.url);
    assert.equal(location.hostname, '127.0.0.1');
    // Supply the same session cookie and page-account hint that a browser
    // would use for each isolated test account on this loopback server.
    class LocalSocket extends WebSocket {
      constructor(address, protocol) {
        assert.equal(address, 'ws://' + location.host + '/ws');
        const cookie = sessions.get(protocol);
        assert.ok(cookie, 'no local test login');
        super(address, protocol, { headers: { Cookie: cookie } });
        sockets.set(protocol, this);
      }
    }
    const win = { location, setInterval, clearInterval, setTimeout, clearTimeout };
    browserGlobals(t, { window: win, WebSocket: LocalSocket });
    const login = async (mapId) => {
      const response = await fetch(info.url + '/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'role_' + randomBytes(5).toString('hex'),
          password: randomBytes(14).toString('hex'),
        }),
      });
      assert.equal(response.status, 201);
      const id = (await response.json()).user.id;
      sessions.set('snjlw.account.' + id, response.headers.get('set-cookie')?.split(';')[0]);
      bindPageAccount(id);
      const client = new WorldMultiplayerClient();
      clients.push(client);
      client.connect(joinRoom(mapId));
      await when(client, (s) => Boolean(s.selfPlayerId) && s.status === 'connected', 'active trainer');
      return { id, client };
    };
    const { client: a, id } = await login('route11');
    const { client: b } = await login('route11');
    const { client: c } = await login('shanbei');
    await when(a, (s) => s.remotePlayers.length === 1, 'first room peer');
    await when(b, (s) => s.remotePlayers.length === 1, 'joining peer');
    assert.equal(b.sendChat('map', '公路频道样例'), true);
    assert.equal(c.sendChat('map', '城镇频道样例'), true);
    assert.equal(a.sendChat('world', '世界频道样例'), true);
    await when(
      a,
      (s) => s.mapChatMessages.length === 1 && s.worldChatMessages.length === 1,
      'first room and world chat',
    );
    await when(c, (s) => s.mapChatMessages.length === 1, 'destination history');
    const first = a.getSnapshot();
    assert.equal(first.remotePlayers[0].playerId, b.getSnapshot().selfPlayerId);
    assert.deepEqual(
      first.mapChatMessages.map((m) => m.mapId),
      ['route11'],
    );
    assert.equal(Object.keys(first.remoteChatBubbles).length, 1);
    bindPageAccount(id);
    const address = 'snjlw.account.' + id;
    const connection = sockets.get(address);
    a.connect(joinRoom('shanbei'));
    const transition = a.getSnapshot();
    await when(
      a,
      (s) =>
        s.remotePlayers.some((p) => p.mapId === 'shanbei') &&
        s.mapChatMessages.some((m) => m.mapId === 'shanbei'),
      'destination player and messages',
    );
    await when(b, (s) => s.remotePlayers.length === 0, 'player leaving the old room');
    await when(c, (s) => s.remotePlayers.length === 1, 'player entering new room');
    assert.ok(sockets.get(address) === connection, 'changing maps should reuse the connection');
    const moved = a.getSnapshot();
    assert.deepEqual(
      moved.mapChatMessages.map((m) => m.mapId),
      ['shanbei'],
    );
    assert.deepEqual(moved.remoteChatBubbles, {});
    assert.equal(moved.remotePlayers[0].playerId, c.getSnapshot().selfPlayerId);
    assert.equal(transition.remotePlayers.length, 0);
    assert.deepEqual(transition.mapChatMessages, []);
    assert.deepEqual(transition.remoteChatBubbles, {});
    assert.deepEqual(
      transition.worldChatMessages.map((m) => m.text),
      ['世界频道样例'],
    );
    connection.terminate();
    await when(a, (s) => s.status === 'disconnected', 'transport loss');
    a.reconnectNow();
    await when(a, (s) => s.status === 'connected' && s.remotePlayers.length === 1, 'same room after reconnect');
    assert.deepEqual(
      a.getSnapshot().mapChatMessages.map((m) => m.mapId),
      ['shanbei'],
    );
    assert.equal(a.getSnapshot().worldChatMessages.length, 1);
    a.leaveMap('shanbei');
    a.setPresence({ slotIndex: 0, serverName: '测试岛' });
    await when(c, (s) => s.remotePlayers.length === 0, 'return home');
    assert.equal(a.getSnapshot().status, 'connected');
    assert.deepEqual(a.getSnapshot().mapChatMessages, []);
    assert.deepEqual(a.getSnapshot().remotePlayers, []);
    assert.equal(a.getSnapshot().worldChatMessages.length, 1);
  } finally {
    for (const client of clients) client.disconnect();
    for (const socket of sockets.values()) socket.terminate();
    bindPageAccount(null);
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
