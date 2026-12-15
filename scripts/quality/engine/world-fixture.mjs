import { browserGlobals, events } from './browser.mjs';
import { WorldMultiplayerClient } from '../../../src/engine/multiplayer.ts';
import { bindPageAccount } from '../../../src/engine/pageAccount.ts';

export const avatar = {
  gender: 'F',
  costumeId: 'starter_cap',
  followerSpeciesId: 'youyalu',
  followerShiny: false,
};
export const joined = (mapId = 'route11') => ({
  mapId,
  x: 111.16,
  y: 102.24,
  facing: 'left',
  dirY: 'b',
  moving: false,
  nickname: '测试者',
  avatar: { ...avatar },
  slotIndex: 0,
  serverName: '测试岛',
});
export const remote = (playerId = 'guest', mapId = 'route11') => ({
  playerId,
  mapId,
  quwanId: '00000009',
  nickname: '伙伴',
  x: 90,
  y: 81,
  facing: 'right',
  dirY: 'f',
  moving: false,
  avatar: { ...avatar },
  seq: 0,
  updatedAt: 12,
});
export const chat = (n, channel = 'map', mapId = 'route11', playerId = 'guest') => ({
  id: 'test-' + n,
  text: '示例' + n,
  sentAt: n,
  senderPlayerId: playerId,
  senderQuwanId: '00000009',
  senderNickname: '样例',
  channel,
  mapId: channel === 'world' ? null : mapId,
});
export const move = (x, moving = true, mapId = 'route11') => ({
  mapId,
  x,
  y: 160.15,
  moving,
  facing: 'right',
  dirY: 'f',
});

export function world(t, { browser = true, https = true, build = true, bound = true } = {}) {
  const start = Date.UTC(2027, 0, 3, 10);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: start });
  const sockets = [];
  class Socket {
    static OPEN = 1;
    static CONNECTING = 0;
    constructor(url, protocol) {
      this.url = url;
      this.protocol = protocol;
      this.readyState = 0;
      this.sent = [];
      this.closed = [];
      this.failSend = false;
      this.failClose = false;
      Object.assign(this, events());
      sockets.push(this);
    }
    open() {
      this.readyState = 1;
      this.dispatch('open');
    }
    packet(message) {
      this.dispatch('message', { data: JSON.stringify(message) });
    }
    end(code = 1006) {
      this.readyState = 3;
      this.dispatch('close', { code });
    }
    send(text) {
      if (this.failSend) throw new Error('test socket closed during send');
      this.sent.push(JSON.parse(text));
    }
    close(code, reason) {
      this.closed.push([code, reason]);
      if (this.failClose) throw new Error('test socket already closed');
      this.end(code);
    }
  }
  const doc = { querySelector: () => (build ? { src: 'https://test.invalid/assets/index-test1.js' } : null) };
  const win = {
    location: { protocol: https ? 'https:' : 'http:', host: 'test.invalid:8123' },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  };
  browserGlobals(t, {
    WebSocket: Socket,
    document: browser ? doc : undefined,
    window: browser ? win : undefined,
    performance: browser ? { now: () => Date.now() - start + 1000 } : undefined,
  });
  bindPageAccount(bound ? 43 : null);
  const client = new WorldMultiplayerClient();
  t.after(() => {
    client.disconnect();
    bindPageAccount(null);
  });
  const snapshot = () => client.getSnapshot();
  const connect = (params = joined()) => {
    client.connect(params);
    const socket = sockets.at(-1);
    if (socket?.readyState === 0) socket.open();
    return socket;
  };
  const tick = (ms) => t.mock.timers.tick(ms);
  return { client, sockets, snapshot, connect, tick };
}
