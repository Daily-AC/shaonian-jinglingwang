import assert from 'node:assert/strict';
import { on, once } from 'node:events';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { convertPartyToFairBuilds } from '../../../server/pvp/mirrorRoster.ts';
import { parsePvpClientMessage } from '../../../server/pvp/protocol.ts';
import { island } from './island.mjs';

const draft = { playerName: '拾光', starterId: 'huoxintu', gender: 'M' };

async function setup(t) {
  const { db, http, url, user } = await island(t);
  const actor = user(1);
  await actor.create(0, { ...draft, playerName: '听海' });
  const started = await actor.create(1, draft);
  const { save: opponent } = await user(2).create(0, { ...draft, playerName: '夏至', starterId: 'youyalu' });
  const auth = db.createSession(1);
  const headers = { Authorization: 'Bearer ' + auth.token, 'Content-Type': 'application/json' };
  const call = async (method, path, body, extra, expected = 200) => {
    const res = await fetch(url + '/api/' + path, {
      method, headers: { ...headers, ...extra }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
    });
    assert.equal(res.status, expected, method + ' ' + path);
    return res.json();
  };
  const remove = async (index = 1) => {
    const { slots } = await call('GET', 'saves');
    await call('DELETE', 'save/' + index, undefined, { 'If-Match': slots[index].deleteTag });
  };
  const create = async () => {
    const fresh = await call('POST', 'save/1/create', draft, {}, 201);
    assert.equal(fresh.save.createdAt, started.save.createdAt);
    assert.equal(fresh.save.playerName, started.save.playerName);
    assert.notEqual(fresh.save.party[0].uid, started.save.party[0].uid);
    return fresh;
  };
  const save = async () => {
    const r = await call('GET', 'save/1');
    r.save.playSeconds++;
    return call('PUT', 'save/1', { expectedVersion: r.version, save: r.save });
  };
  const connect = async () => {
    const upgrade = once(http, 'upgrade', { signal: AbortSignal.timeout(5000) });
    const ws = new WebSocket(url.replace('http:', 'ws:') + '/ws', 'snjlw.account.1', { headers, handshakeTimeout: 5000 });
    const messages = on(ws, 'message', { signal: AbortSignal.timeout(15000), close: ['close'] });
    t.after(async () => { await messages.return(); ws.terminate(); });
    await once(ws, 'open');
    const [, wire] = await upgrade;
    const send = msg => ws.send(JSON.stringify(msg));
    const next = async () => {
      for (;;) {
        const { value, done } = await messages.next();
        assert.equal(done, false, 'connection closed before a PvP response');
        const packet = JSON.parse(value[0].toString());
        if (packet.type.startsWith('pvp_')) return packet;
      }
    };
    const queued = async (msg, change) => {
      // Hold only this test connection. Do not change the packet or HTTP processing.
      wire.pause();
      try {
        send(msg);
        const bytes = Buffer.byteLength(JSON.stringify(msg));
        const deadline = Date.now() + 3000;
        while (wire.readableLength < bytes && Date.now() < deadline) await delay(5);
        assert.ok(wire.readableLength >= bytes, 'challenge must already be in transit');
        await change();
      } finally {
        wire.resume();
      }
      return next();
    };
    return { send, next, queued, close: () => ws.terminate() };
  };
  const challenge = { type: 'pvp_mirror_spar', rule: 'fair_100', slotIndex: 1,
    targetQuwanId: opponent.quwanId, nickname: draft.playerName, party: started.save.party };
  const rows = () => db.getRawDb().prepare('SELECT * FROM saves ORDER BY user_id, slot_index').all();
  const counts = () => db.getRawDb().prepare(`
    SELECT (SELECT count(*) FROM pvp_matches) matches,
           (SELECT count(*) FROM town_mirror_spar_rewards) awards,
           (SELECT count(*) FROM pvp_ratings) ratings`).get();
  return { connect, challenge, started, save, remove, create, rows, counts };
}

for (const versioned of [false, true]) {
  for (const mode of ['original', 'fair_100', 'explicit']) {
    test('queued ' + mode + ' request cannot cross same-slot recreation (' + (versioned ? 'versioned' : 'legacy') + ')', async t => {
      const f = await setup(t);
      const socket = await f.connect();
      const msg = { ...f.challenge };
      if (mode === 'original') msg.rule = 'original';
      if (mode === 'explicit') msg.fairBuilds = convertPartyToFairBuilds(msg.party);
      if (versioned) msg.selectedVersion = f.started.version;
      let fresh, rows;
      const result = await socket.queued(msg, async () => {
        await f.remove();
        fresh = await f.create();
        await f.save();
        rows = f.rows();
      });
      assert.equal(result.type, 'pvp_error');
      assert.equal(result.code, 'MIRROR_ROLE_CHANGED');
      socket.send({ type: 'pvp_reconnect' });
      assert.equal((await socket.next()).code, 'NO_ACTIVE_ROOM');
      assert.deepEqual({ ...f.counts() }, { matches: 0, awards: 0, ratings: 0 });
      assert.deepEqual(f.rows(), rows);
      socket.close();

      // A fresh connection must not turn a stale page into a fresh selection.
      const replacement = await f.connect();
      replacement.send(msg);
      assert.equal((await replacement.next()).code, 'MIRROR_ROLE_CHANGED');
      assert.deepEqual(f.rows(), rows);
      const valid = { ...f.challenge, party: fresh.save.party };
      if (versioned) valid.selectedVersion = fresh.version;
      replacement.send(valid);
      assert.equal((await replacement.next()).type, 'pvp_match_found');
    });
  }
}

test('a normal save can overtake a challenge, and only the same role can rejoin the room', async t => {
  const f = await setup(t);
  const socket = await f.connect();
  const found = await socket.queued({ ...f.challenge, selectedVersion: f.started.version }, async () => {
    await f.save();
    await f.save();
  });
  assert.equal(found.type, 'pvp_match_found');
  const { roomId } = found;
  socket.close();
  const back = await f.connect();
  for (const [slotIndex, selectedVersion] of [[0, 1], [1, 4]]) {
    back.send({ type: 'pvp_reconnect', roomId, slotIndex, selectedVersion });
    assert.equal((await back.next()).code, 'UNAUTHORIZED_ACTOR');
  }
  back.send({ type: 'set_presence', slotIndex: 0 });
  back.send({ type: 'pvp_reconnect', roomId });
  assert.equal((await back.next()).code, 'UNAUTHORIZED_ACTOR');
  back.send({ type: 'pvp_room_leave', roomId });
  assert.equal((await back.next()).code, 'NOT_IN_ROOM');
  back.send({ type: 'set_presence', slotIndex: 1 });
  back.send({ type: 'pvp_reconnect', roomId, slotIndex: 1, selectedVersion: f.started.version });
  const resumed = await back.next();
  assert.equal(resumed.type, 'pvp_snapshot');
  assert.equal(resumed.snapshot.roomId, roomId);
  assert.equal(resumed.snapshot.p1.nickname, draft.playerName);

  await f.remove();
  await f.create();
  back.close();
  const replacement = await f.connect();
  replacement.send({ type: 'pvp_reconnect', roomId });
  assert.equal((await replacement.next()).code, 'UNAUTHORIZED_ACTOR');
  replacement.send({ type: 'pvp_action', roomId, turn: 1, action: 'forfeit', index: 0 });
  assert.equal((await replacement.next()).code, 'UNAUTHORIZED_ACTOR');
  assert.deepEqual({ ...f.counts() }, { matches: 0, awards: 0, ratings: 0 });
});

test('even a bare fair preset and a claimed new version cannot rebind an old connection', async t => {
  const f = await setup(t);
  const socket = await f.connect();
  const preset = { type: 'pvp_mirror_spar', rule: 'fair_100', slotIndex: 1,
    targetQuwanId: f.challenge.targetQuwanId, fairBuilds: convertPartyToFairBuilds(f.challenge.party) };
  const late = await socket.queued(preset, async () => {
    await f.remove();
    await f.create();
  });
  assert.equal(late.code, 'MIRROR_ROLE_CHANGED');
  socket.send({ ...preset, selectedVersion: f.started.version + 1 });
  assert.equal((await socket.next()).code, 'MIRROR_ROLE_CHANGED');
  assert.deepEqual({ ...f.counts() }, { matches: 0, awards: 0, ratings: 0 });
});

test('a missing role, mismatched page version or invalid proof cannot fall back to another roster', async t => {
  const f = await setup(t);
  const socket = await f.connect();
  const packet = { ...f.challenge, selectedVersion: 1 };
  assert.deepEqual(parsePvpClientMessage(JSON.stringify(packet)), packet);
  for (const invalid of [0, -1, 1.1, '1', null, [], {}, Number.MAX_SAFE_INTEGER + 1]) {
    const bad = { ...packet, selectedVersion: invalid };
    assert.equal(parsePvpClientMessage(bad), null);
    socket.send(bad);
    assert.equal((await socket.next()).code, 'BAD_MESSAGE');
  }
  socket.send({ ...packet, selectedVersion: 2 });
  assert.equal((await socket.next()).code, 'MIRROR_ROLE_CHANGED');
  const result = await socket.queued(packet, f.remove);
  assert.equal(result.code, 'MIRROR_ROLE_CHANGED');
  assert.deepEqual({ ...f.counts() }, { matches: 0, awards: 0, ratings: 0 });
});

test('a retired slot on a fresh socket needs evidence of the current selection, even for a fair preset', async t => {
  const f = await setup(t);
  const { type, slotIndex, targetQuwanId, party } = f.challenge;
  const basic = { type, slotIndex, targetQuwanId, rule: 'fair_100' };
  const preset = { ...basic, fairBuilds: convertPartyToFairBuilds(party) };
  await f.remove();
  const fresh = await f.create();
  const rows = f.rows();
  const socket = await f.connect();
  for (const stale of [basic, { ...basic, rule: 'original' }, preset, { ...preset, party: [] }]) {
    socket.send(stale);
    assert.equal((await socket.next()).code, 'MIRROR_ROLE_CHANGED');
  }
  assert.deepEqual(f.rows(), rows);
  assert.deepEqual({ ...f.counts() }, { matches: 0, awards: 0, ratings: 0 });
  socket.send({ ...preset, selectedVersion: fresh.version });
  assert.equal((await socket.next()).type, 'pvp_match_found');
});

test('an empty account after deletion cannot replay its old party as a never-saved practice team', async t => {
  const f = await setup(t);
  await f.remove();
  await f.remove(0);
  const rows = f.rows();
  const socket = await f.connect();
  socket.send(f.challenge);
  assert.equal((await socket.next()).code, 'MIRROR_ROLE_CHANGED');
  socket.send({ type: 'pvp_reconnect' });
  assert.equal((await socket.next()).code, 'NO_ACTIVE_ROOM');
  assert.deepEqual(f.rows(), rows);
  assert.deepEqual({ ...f.counts() }, { matches: 0, awards: 0, ratings: 0 });
});
