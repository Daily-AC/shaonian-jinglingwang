import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  WorldPresenceHub, WS_CLOSE_HEARTBEAT_TIMEOUT, WS_CLOSE_REPLACED_BY_NEW_SESSION,
} from '../../../server/wsHub.ts';

const standard = { gender: 'M', costumeId: 'starter_cap', followerSpeciesId: null, followerShiny: false };
const fancy = { gender: 'F', costumeId: 'cute_duck', followerSpeciesId: 'huoxintu', followerShiny: true };
const route = 'route11';
const movement = { mapId: route, x: 10.52, y: 20, facing: 'left', dirY: 'b', moving: true };
const join = (name, extra = {}) => ({ type: 'join_map', ...movement, nickname: name, avatar: fancy, ...extra });
const chat = (channel, text) => ({ type: 'chat_send', channel, text });
const move = (seq, extra = {}) => ({ type: 'move', ...movement, seq, ...extra });
const guest = id => ({ userId: id, quwanId: String(75000000 + id), displayName: '玩家' + id });
const away = { online: false, mapId: null, serverName: null };

function town(options = {}) {
  let time = 100000;
  const hub = new WorldPresenceHub({ now: () => time, buildId: 'local-ui', ...options });
  function player(id, connId = 'c-' + id, override = {}) {
    const events = [], closes = [];
    const transport = { send: msg => events.push(msg), close: (...args) => closes.push(args), ...override };
    hub.registerClient(connId, guest(id), transport);
    const send = data => hub.handleMessage(connId, data);
    const wire = data => send(JSON.stringify(data));
    return {
      events, closes, transport, connId, send, wire,
      last: () => events.at(-1),
      clear: () => { events.length = 0; },
      join: extra => wire(join('玩家' + id, extra)),
    };
  }
  return { hub, player, advance(ms) { time += ms; } };
}

test('joining, moving and leaving publish only other people in the same scene and clone live avatar state', () => {
  const { hub, player, advance } = town();
  const a = player(1), b = player(2), c = player(3);
  assert.deepEqual(a.last(), { type: 'welcome', playerId: 'u_1', serverTime: 100000, buildId: 'local-ui' });
  assert.equal(hub.getOnlineCount(), 3);
  assert.equal(hub.getActiveConnIdForUser(1), a.connId);
  assert.equal(hub.getActiveConnIdForUser(4), null);
  assert.deepEqual(hub.getUserPresence(4), away);
  assert.deepEqual(hub.getMapPlayers(route), []);
  a.wire(move(1));
  assert.equal(a.events.length, 1);
  a.join();
  assert.deepEqual(a.last(), { type: 'map_snapshot', mapId: route, players: [] });
  b.join();
  const data = userId => ({
    ...movement, playerId: 'u_' + userId, quwanId: guest(userId).quwanId, nickname: '玩家' + userId,
    avatar: fancy, seq: 0, updatedAt: 100000,
  });
  assert.deepEqual(a.last(), { type: 'player_joined', mapId: route, player: data(2) });
  assert.deepEqual(b.last(), { type: 'map_snapshot', mapId: route, players: [data(1)] });
  c.join({ mapId: 'route15' });
  a.last().player.avatar.gender = 'M';
  b.last().players[0].x = 777;
  const detached = hub.getMapPlayers(route);
  assert.deepEqual(detached, [data(1), data(2)]);
  detached[0].avatar.costumeId = 'changed';
  assert.deepEqual(hub.getMapPlayers(route)[0], data(1));
  for (const actor of [a, b, c]) actor.clear();
  advance(2);
  a.wire(move(0));
  a.wire(move(5, { mapId: 'route15' }));
  assert.equal(b.events.length, 0);
  a.send(Buffer.from(JSON.stringify(move(2.9, { x: 96.128, y: 22 }))));
  assert.deepEqual(b.last(), {
    type: 'player_moved', ...movement, playerId: 'u_1', x: 96.13, y: 22, seq: 2, serverTs: 100002,
  });
  a.wire(move(2));
  a.wire(move(1));
  assert.equal(b.events.length, 1);
  assert.equal(c.events.length, 0);
  assert.equal(a.events.length, 0);
  assert.deepEqual(hub.getMapPlayers(route)[0], { ...data(1), x: 96.13, y: 22, seq: 2, updatedAt: 100002 });
  a.join({ x: 36 });
  assert.deepEqual(b.last(), { type: 'player_updated', mapId: route, player: { ...data(1), updatedAt: 100002, x: 36 } });
  assert.equal(a.last().players.length, 1);
  a.wire(move(1));
  assert.equal(b.last().seq, 1);
  a.join({ mapId: 'route15' });
  assert.deepEqual(b.last(), { type: 'player_left', mapId: route, playerId: 'u_1' });
  assert.equal(c.last().type, 'player_joined');
  assert.equal(a.last().players[0].playerId, 'u_3');
  a.wire({ type: 'leave_map', mapId: route });
  assert.equal(hub.getUserPresence(1).mapId, 'route15');
  a.wire({ type: 'leave_map', mapId: 'route15' });
  assert.equal(c.last().type, 'player_left');
  assert.equal(hub.getUserPresence(1).mapId, null);
  assert.equal(hub.removeClient(c.connId), true);
  assert.equal(hub.removeClient(c.connId), false);
  assert.deepEqual(hub.getMapPlayers('route15'), []);
  assert.deepEqual(hub.getUserPresence(3), away);
});

test('map and world chat have separate audiences, an exact cooldown, bounded histories and sanitized sender data', () => {
  const { player, advance } = town();
  const a = player(1), b = player(2), c = player(3);
  a.send('not JSON');
  assert.deepEqual(a.last(), { type: 'error', code: 'BAD_MESSAGE', message: '无效的联机消息格式' });
  a.send(chat('map', '   '));
  assert.deepEqual(a.last(), { type: 'error', code: 'EMPTY_CHAT', message: '说点什么再发送吧～' });
  a.wire(chat('map', 'hi'));
  assert.deepEqual(a.last(), { type: 'error', code: 'NOT_IN_MAP', message: '进入公共场景后才能在当前地图发言哦～' });
  a.send(Buffer.from(JSON.stringify({ type: 'ping', ts: 18 })));
  assert.deepEqual(a.last(), { type: 'pong', ts: 18, serverTime: 100000 });
  a.join({ nickname: '  风    铃  ' });
  b.join();
  c.join({ mapId: 'route15' });
  for (const actor of [a, b, c]) actor.clear();
  a.wire(chat('map', ' Hello\tSB '));
  const delivered = {
    type: 'chat_message', message: { id: 'chat_100000_1', channel: 'map', mapId: route, senderPlayerId: 'u_1',
      senderQuwanId: '75000001', senderNickname: '风 铃', text: 'Hello ***', sentAt: 100000 },
  };
  assert.deepEqual(a.events, [delivered]);
  assert.deepEqual(b.events, [delivered]);
  assert.deepEqual(c.events, []);
  advance(1799);
  a.wire(chat('world', 'too soon'));
  assert.deepEqual(a.last(), { type: 'error', code: 'CHAT_RATE_LIMITED', message: '发言太快啦，稍等 2 秒再说吧～' });
  advance(1);
  a.wire(chat('world', 'first'));
  const world = { type: 'chat_message', message: { ...delivered.message,
    id: 'chat_101800_2', channel: 'world', mapId: null, text: 'first', sentAt: 101800 } };
  assert.deepEqual(a.last(), world);
  assert.deepEqual(b.last(), world);
  assert.deepEqual(c.last(), world);
  for (const [channel, count] of [['world', 43], ['map', 27]]) {
    for (let i = 1; i <= count; i++) {
      advance(1800);
      a.wire(chat(channel, channel + i));
    }
  }
  const visitor = player(4);
  visitor.join();
  const [, , local, global] = visitor.events;
  assert.equal(local.type, 'chat_history');
  assert.equal(local.channel, 'map');
  assert.equal(local.mapId, route);
  assert.equal(global.channel, 'world');
  assert.equal(global.mapId, null);
  assert.deepEqual(local.messages.map(m => m.text), Array.from({ length: 25 }, (_, i) => 'map' + (i + 3)));
  assert.deepEqual(global.messages.map(m => m.text), Array.from({ length: 40 }, (_, i) => 'world' + (i + 4)));
  local.messages[0].text = 'changed';
  global.messages[0].text = 'changed';
  visitor.wire({ type: 'set_presence' });
  assert.equal(visitor.last().messages[0].text, 'world4');
  visitor.join();
  assert.equal(visitor.events.at(-2).messages[0].text, 'map3');
});

test('private maps in solo mode cannot reveal locations or nearby chat but still receive world history', () => {
  const { hub, player, advance } = town({ enforcePrivateSoloMaps: true });
  const a = player(1), b = player(2);
  a.join({ mapId: 'home' });
  assert.deepEqual(a.last(), { type: 'map_snapshot', mapId: 'home', players: [] });
  assert.equal(hub.getUserPresence(1).mapId, null);
  b.join();
  a.join();
  a.wire(move(1, { mapId: 'manor' }));
  assert.equal(b.last().type, 'player_joined');
  b.wire(chat('world', '一起找灯'));
  advance(1800);
  b.wire(chat('map', '路边见'));
  a.clear();
  a.join({ mapId: 'manor' });
  assert.equal(b.last().type, 'player_left');
  assert.deepEqual(a.events.map(evt => evt.type), ['map_snapshot', 'chat_history']);
  assert.deepEqual(a.events[0], { type: 'map_snapshot', mapId: 'manor', players: [] });
  assert.equal(a.last().channel, 'world');
  assert.equal(a.last().messages[0].text, '一起找灯');
  assert.deepEqual(hub.getMapPlayers('manor'), []);
  assert.equal(hub.getUserPresence(1).mapId, null);
  a.wire(chat('map', 'nearby'));
  assert.equal(a.last().code, 'NOT_IN_MAP');
  a.wire(chat('world', 'hello'));
  assert.equal(b.last().message.text, 'hello');
  assert.equal(b.last().message.mapId, null);
  a.join({ mapId: 'home' });
  assert.equal(a.last().messages.length, 2);
});

test('verified names and gender survive a spoofed avatar while valid live costume and follower choices propagate', () => {
  const requests = [];
  const verified = {
    nickname: ' 小铃 ', avatar: fancy, serverName: ' 0002 星港 ',
  };
  const { hub, player } = town({ resolveVerifiedProfile(id, slot) {
    requests.push([id, slot]);
    if (id === 2) return null;
    if (slot === 2) throw Error('unreadable profile');
    return slot === 1 ? { nickname: '小辉', avatar: standard, serverName: '0003 山谷' } : verified;
  } });
  const a = player(1), b = player(2);
  assert.deepEqual(hub.getUserPresence(1), { online: true, mapId: null, serverName: '0002 星港' });
  b.join({ serverName: ' 0004 庄园 ' });
  a.send(join('wrong', { slotIndex: 0, serverName: 'wrong', avatar: {
    gender: 'M', costumeId: 'bad-id', followerSpeciesId: 'bad-id', followerShiny: false,
  } }));
  assert.equal(b.last().player.nickname, '小铃');
  assert.deepEqual(b.last().player.avatar, fancy);
  assert.deepEqual(hub.getUserPresence(1), { online: true, mapId: route, serverName: '0002 星港' });
  const update = payload => a.send({ type: 'update_avatar', nickname: 'other', ...payload });
  update({ avatar: { gender: 'M', costumeId: 'cool_guy', followerSpeciesId: 'youyalu', followerShiny: false } });
  assert.deepEqual(b.last().player.avatar, { ...fancy, costumeId: 'cool_guy', followerSpeciesId: 'youyalu', followerShiny: false });
  update({ avatar: { gender: 'M', costumeId: 'invalid', followerSpeciesId: 'youyalu' } });
  assert.deepEqual(b.last().player.avatar, { ...fancy, followerSpeciesId: 'youyalu' });
  update({ avatar: { gender: 'M', costumeId: 'invalid', followerShiny: false } });
  assert.deepEqual(b.last().player.avatar, { ...fancy, followerShiny: false });
  update({ avatar: { gender: 'M', costumeId: 'invalid', followerSpeciesId: null, followerShiny: true } });
  assert.deepEqual(b.last().player.avatar, { ...fancy, followerShiny: false, followerSpeciesId: null });
  update({ avatar: { gender: 'M', costumeId: null } });
  assert.deepEqual(b.last().player.avatar, fancy);
  update({ avatar: undefined });
  assert.deepEqual(b.last().player.avatar, fancy);
  a.send({ type: 'set_presence', slotIndex: 1, serverName: 'wrong' });
  assert.equal(hub.getUserPresence(1).serverName, '0003 山谷');
  update({ avatar: undefined, slotIndex: 1 });
  assert.deepEqual(b.last().player.avatar, standard);
  assert.equal(b.last().player.nickname, '小辉');
  update({ avatar: fancy, nickname: '回退', slotIndex: 2, serverName: ' 0004 庄园 ' });
  assert.deepEqual(b.last().player.avatar, fancy);
  assert.equal(b.last().player.nickname, '回退');
  assert.deepEqual(hub.getChannelOnlineCounts(), new Map([['0004 庄园', 2]]));
  assert.deepEqual(hub.getOnlineUserIdsByChannel(), new Map([['0004 庄园', new Set([1, 2])]]));
  assert.ok(requests.some(([user, slot]) => user === 1 && slot === 2));
});

test('connections without verified saves retain live identity across presence changes', () => {
  const { hub, player } = town();
  const a = player(1);
  assert.deepEqual(hub.getChannelOnlineCounts(), new Map([['0001 源深镇', 1]]));
  assert.deepEqual(hub.getOnlineUserIdsByChannel(), new Map([['0001 源深镇', new Set([1])]]));
  a.send({ type: 'update_avatar', nickname: '风', avatar: fancy });
  a.send({ type: 'set_presence', serverName: ' 0008 湖 ' });
  assert.equal(hub.getUserPresence(1).serverName, '0008 湖');
  a.send(join('风', { avatar: undefined }));
  assert.deepEqual(hub.getMapPlayers(route)[0].avatar, fancy);
  a.wire({ type: 'set_presence' });
  a.wire({ type: 'update_avatar', nickname: '星', avatar: standard, slotIndex: 1, serverName: ' 0007 云 ' });
  assert.equal(hub.getMapPlayers(route)[0].nickname, '星');
  assert.equal(hub.getUserPresence(1).serverName, '0007 云');
  a.send({ type: 'update_avatar', avatar: { gender: 'F', costumeId: 'unknown', followerShiny: true } });
  assert.deepEqual(hub.getMapPlayers(route)[0].avatar, { ...standard, gender: 'F' });
});

test('heartbeats, session replacement and duplicate connection IDs remove only the affected user', () => {
  const { hub, player, advance } = town();
  assert.equal(WS_CLOSE_HEARTBEAT_TIMEOUT, 4000);
  assert.equal(WS_CLOSE_REPLACED_BY_NEW_SESSION, 4001);
  const old = player(1), observer = player(2);
  old.join();
  observer.join();
  const live = player(1, 'second');
  assert.deepEqual(old.closes, [[4001, 'REPLACED_BY_NEW_SESSION']]);
  assert.equal(observer.last().type, 'player_left');
  assert.equal(hub.removeClient(old.connId), false);
  old.send({ type: 'ping', ts: 9 });
  assert.equal(hub.getActiveConnIdForUser(1), 'second');
  assert.equal(hub.evictUser(5), false);
  assert.equal(hub.sendToUser(5, { type: 'server_updating' }), false);
  assert.equal(hub.sendToUser(1, { type: 'server_updating' }), true);
  assert.equal(live.last().type, 'server_updating');
  assert.equal(observer.last().type, 'player_left');
  const next = player(1, 'second');
  assert.deepEqual(live.closes, []);
  assert.equal(hub.getOnlineCount(), 2);
  advance(499);
  hub.touchActivity('missing');
  hub.touchActivity(observer.connId);
  assert.deepEqual(hub.evictTimedOut(500), []);
  advance(1);
  assert.deepEqual(hub.evictTimedOut(500), ['second']);
  assert.deepEqual(next.closes, [[4000, 'HEARTBEAT_TIMEOUT']]);
  assert.equal(hub.getOnlineCount(), 1);
  assert.equal(hub.getActiveConnIdForUser(1), null);
  hub.announceShutdown();
  assert.equal(observer.last().type, 'server_updating');
  advance(498);
  assert.deepEqual(hub.evictTimedOut(500), []);
  advance(1);
  assert.deepEqual(hub.evictTimedOut(500), [observer.connId]);
  assert.equal(hub.getOnlineCount(), 0);
  assert.deepEqual(hub.getMapPlayers(route), []);
});

test('failed socket sends and closes do not interrupt delivery to the remaining trainers', () => {
  const { hub, player, advance } = town();
  const unavailable = () => { throw Error('closed transport'); };
  player(1, 'old', { send: unavailable, close: unavailable });
  const visitor = player(2);
  hub.announceShutdown();
  assert.equal(visitor.last().type, 'server_updating');
  assert.equal(hub.sendToUser(1, { type: 'server_updating' }), false);
  assert.equal(hub.evictUser(1), true);
  player(1, 'retry', { close: unavailable });
  advance(100);
  visitor.send('invalid');
  assert.deepEqual(hub.evictTimedOut(100), ['retry']);
  assert.equal(hub.getOnlineCount(), 1);
  assert.equal(hub.getUserPresence(2).online, true);
});

test('a hub without overrides uses the wall clock and sends no build identity', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 4300 });
  const hub = new WorldPresenceHub();
  const msgs = [];
  hub.registerClient('one', guest(1), { send: m => msgs.push(m), close() {} });
  assert.deepEqual(msgs, [{ type: 'welcome', playerId: 'u_1', serverTime: 4300, buildId: null }]);
  t.mock.timers.tick(100);
  hub.handleMessage('one', '{"type":"ping","ts":123}');
  assert.deepEqual(msgs.at(-1), { type: 'pong', ts: 123, serverTime: 4400 });
});

test('presence refresh retains a live edit until its selected slot changes', () => {
  const { hub, player } = town({ resolveVerifiedProfile: () => ({ nickname: '星', avatar: standard }) });
  const user = player(1);
  user.send({ type: 'set_presence' });
  user.send({ type: 'update_avatar', avatar: fancy });
  user.send({ type: 'set_presence', serverName: '临时区' });
  assert.equal(hub.getUserPresence(1).serverName, '临时区');
  user.join({ avatar: fancy });
  user.send({ type: 'set_presence' });
  assert.equal(hub.getMapPlayers(route)[0].avatar.costumeId, 'cute_duck');
  user.send({ type: 'set_presence', slotIndex: 2 });
  user.send({ type: 'set_presence' });
  assert.equal(hub.getMapPlayers(route)[0].avatar.costumeId, 'cute_duck');
});

test('a synchronous close callback cannot remove the newest authenticated connection', () => {
  const { hub, player } = town();
  player(1, 'first', { close() { player(1, 'short-lived'); } });
  const newest = player(1, 'newest');
  assert.equal(hub.removeClient('short-lived'), true);
  assert.equal(hub.getActiveConnIdForUser(1), 'newest');
  assert.equal(hub.sendToUser(1, { type: 'server_updating' }), true);
  assert.equal(newest.last().type, 'server_updating');
});

test('a player disconnecting during a map transition cannot appear in the next room snapshot or receive later chat', () => {
  for (const dropObserver of [false, true]) {
    const { hub, player } = town();
    const moving = player(1);
    const observer = player(2);
    moving.join();
    observer.join();
    let removed = false;
    observer.transport.send = event => {
      if (event.type !== 'player_left') return;
      if (dropObserver) {
        hub.removeClient(observer.connId);
        moving.wire(chat('map', 'transition'));
      }
      removed = hub.removeClient(moving.connId);
    };
    moving.join({ mapId: 'route15' });
    assert.equal(removed, true);
    assert.deepEqual(hub.getUserPresence(1), away);
    assert.deepEqual(hub.getMapPlayers('route15'), []);
    const sentBeforeJoin = moving.events.length;
    const visitor = player(3);
    visitor.join({ mapId: 'route15' });
    assert.deepEqual(visitor.last(), { type: 'map_snapshot', mapId: 'route15', players: [] });
    visitor.wire(chat('map', 'local'));
    assert.equal(visitor.last().message.text, 'local');
    assert.equal(moving.events.length, sentBeforeJoin);
  }
});

test('losing an in-flight connection during a profile lookup fails safely on subsequent account operations', () => {
  let concurrent = true;
  const { hub, player } = town({ resolveVerifiedProfile(id) {
    if (id === 1 && concurrent) {
      concurrent = false;
      player(2, 'shared');
    }
    return null;
  } });
  const current = player(1, 'shared');
  assert.equal(hub.removeClient(current.connId), true);
  assert.deepEqual(hub.getUserPresence(2), away);
  assert.equal(hub.sendToUser(2, { type: 'server_updating' }), false);
  assert.doesNotThrow(() => hub.evictUser(2));
  assert.equal(hub.getOnlineCount(), 0);
});

test('an unsupported channel in an already-decoded frame cannot broadcast without a public room', () => {
  const { player } = town();
  const a = player(1), b = player(2);
  a.clear();
  b.clear();
  a.send(chat('unsupported', 'bad channel'));
  assert.deepEqual(a.events, []);
  assert.deepEqual(b.events, []);
});

test('the current role and channel survive ordinary updates and change only on an explicit selection', () => {
  const calls = [];
  const { hub, player } = town({ resolveVerifiedProfile(id, slot) {
    if (id === 2) return null;
    calls.push(slot);
    return { nickname: '角色' + slot, avatar: slot === 1 ? fancy : standard, serverName: '服' + slot };
  } });
  const a = player(1);
  const b = player(2);
  b.join();
  a.join({ slotIndex: 1, serverName: 'other' });
  assert.equal(hub.getUserPresence(1).serverName, '服1');
  assert.equal(b.last().player.nickname, '角色1');
  a.join();
  assert.equal(hub.getUserPresence(1).serverName, '服1');
  assert.equal(b.last().player.nickname, '角色1');
  a.wire({ type: 'update_avatar', nickname: 'wrong', slotIndex: 2, avatar: fancy, serverName: 'wrong' });
  assert.equal(hub.getUserPresence(1).serverName, '服2');
  assert.equal(b.last().type, 'player_updated');
  assert.equal(b.last().player.nickname, '角色2');
  a.wire({ type: 'update_avatar', nickname: 'wrong', avatar: fancy });
  a.wire({ type: 'set_presence', slotIndex: 0, serverName: 'wrong' });
  a.wire({ type: 'set_presence' });
  assert.equal(hub.getUserPresence(1).serverName, '服0');
  assert.deepEqual(calls, [undefined, 1, 1, 2, 2, 0, 0]);
  a.wire(chat('world', '收到'));
  assert.equal(b.last().message.senderNickname, '角色0');
});

test('role changes reset an unverified live avatar while a same-role refresh keeps it', () => {
  for (const action of ['join_map', 'update_avatar']) {
    const { hub, player } = town();
    const a = player(1);
    const change = (avatar, slotIndex, serverName) =>
      a.send({ ...join('小梅'), type: action, avatar, slotIndex, serverName });
    const view = () => hub.getMapPlayers(route)[0].avatar;
    a.send(join('小梅', { avatar: undefined }));
    assert.deepEqual(view(), standard);
    change(fancy, 0, 'local');
    assert.equal(hub.getUserPresence(1).serverName, 'local');
    assert.deepEqual(view(), fancy);
    change(undefined, 0);
    assert.deepEqual(view(), fancy);
    assert.equal(hub.getUserPresence(1).serverName, 'local');
    change(undefined);
    assert.deepEqual(view(), fancy);
    change(undefined, 1);
    assert.deepEqual(view(), standard);
    change(fancy, 1);
    a.send({ type: 'set_presence' });
    assert.equal(hub.getUserPresence(1).serverName, 'local');
    change(undefined, 1);
    assert.deepEqual(view(), fancy);
  }
});

test('verified profile refresh selects by role, preserves live costumes and refreshes non-live avatars again', () => {
  const alternatives = { ...fancy, costumeId: 'ice_penguin', followerSpeciesId: 'youyalu' };
  for (const action of ['before', 'join_map', 'update_avatar']) {
    for (const next of [0, 1, undefined]) {
      let profile = { nickname: 'first', avatar: standard };
      const { player, hub } = town({ resolveVerifiedProfile: () => profile });
      const a = player(1);
      if (action === 'before') {
        a.send({ type: 'set_presence', slotIndex: 0 });
      } else {
        a.send({ ...join('sender', { slotIndex: 0, avatar: fancy }), type: action });
      }
      profile = { nickname: 'new', avatar: alternatives };
      a.send({ type: 'set_presence', slotIndex: next });
      a.send({ type: 'set_presence', slotIndex: next });
      a.wire(chat('world', 'after'));
      assert.equal(a.last().message.senderNickname, 'new');
      profile = null;
      a.send(join('sender', { avatar: undefined }));
      const view = hub.getMapPlayers(route)[0];
      assert.equal(view.avatar.costumeId, next === 1 || action === 'before' ? 'ice_penguin' : 'cute_duck');
      assert.equal(view.avatar.followerSpeciesId, next === 1 || action === 'before' ? 'youyalu' : 'huoxintu');
    }
  }
});

test('invalid live wardrobe data cannot override verified species, costume or hidden follower status', () => {
  let profile = { ...fancy, followerShiny: false };
  const { hub, player } = town({ resolveVerifiedProfile: () => ({ nickname: '晴', avatar: profile }) });
  const a = player(1);
  const actual = () => hub.getMapPlayers(route)[0].avatar;
  a.send(join('晴', { avatar: { gender: 'M', costumeId: ['cool_guy'], followerSpeciesId: 4, followerShiny: true } }));
  assert.deepEqual(actual(), profile);
  profile = { ...standard, followerShiny: true };
  a.send({ type: 'update_avatar', nickname: '晴', avatar: { gender: 'F', costumeId: 'starter_cap' } });
  assert.deepEqual(actual(), standard);
  profile = { ...fancy };
  a.send({ type: 'update_avatar', nickname: '晴', avatar: { gender: 'M', costumeId: 'starter_cap', followerShiny: false } });
  assert.deepEqual(actual(), { ...fancy, costumeId: 'starter_cap', followerShiny: false });
});

test('rejoining a scene updates in place, preserves peer ordering and does not invent an empty history', () => {
  const { player } = town();
  const a = player(1), b = player(2);
  a.join();
  b.join();
  b.clear();
  b.wire({ type: 'set_presence' });
  assert.deepEqual(b.events, []);
  a.join({ x: 42 });
  assert.deepEqual(b.events.map(r => r.type), ['player_updated']);
  assert.equal(b.last().player.x, 42);
  b.wire(chat('map', 'first nearby'));
  a.wire(chat('world', 'first public'));
  const firstPublic = a.last().message;
  const c = player(3);
  c.join();
  assert.deepEqual(c.events.map(e => e.type), ['welcome', 'map_snapshot', 'chat_history', 'chat_history']);
  assert.deepEqual(c.events[2], { type: 'chat_history', channel: 'map', mapId: route, messages: [b.events[1].message] });
  assert.deepEqual(c.events[3], { type: 'chat_history', channel: 'world', mapId: null, messages: [firstPublic] });
  c.send({ type: 'set_presence' });
  assert.deepEqual(c.last(), c.events[3]);
});

test('replacing a transport ID removes its old owner from the roster before registering a different trainer', () => {
  const { hub, player } = town();
  const observer = player(1);
  observer.join();
  const a = player(2, 'same');
  a.join();
  const replacement = player(3, 'same');
  assert.equal(hub.getActiveConnIdForUser(2), null);
  assert.equal(hub.getActiveConnIdForUser(3), 'same');
  assert.equal(hub.getOnlineCount(), 2);
  assert.deepEqual(hub.getUserPresence(2), away);
  assert.equal(observer.last().type, 'player_left');
  assert.equal(observer.last().playerId, 'u_2');
  assert.equal(hub.sendToUser(2, { type: 'server_updating' }), false);
  assert.equal(replacement.events.length, 1);
  assert.equal(hub.getMapPlayers(route).length, 1);
  const blank = player(4, '');
  assert.deepEqual(hub.getUserPresence(4), away);
  assert.equal(hub.sendToUser(4, { type: 'server_updating' }), false);
  assert.equal(blank.events.length, 1);
});

test('a reused connection cannot appear as an occupant of two maps when an older transition is still resolving', () => {
  const { hub, player } = town();
  const a = player(1), b = player(2);
  a.join();
  b.join();
  b.transport.send = event => {
    if (event.type === 'player_left') hub.removeClient(a.connId);
  };
  a.join({ mapId: 'route15' });
  const replacement = player(3, a.connId);
  replacement.join({ mapId: 'lanxing' });
  assert.deepEqual(hub.getMapPlayers('route15'), []);
  const newVisitor = player(4);
  newVisitor.join({ mapId: 'route15' });
  assert.deepEqual(newVisitor.last().players, []);
  assert.equal(hub.getMapPlayers('lanxing')[0].playerId, 'u_3');
});
