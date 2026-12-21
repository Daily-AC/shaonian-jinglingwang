// node --test scripts/verify-v3-feedback.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { AppDatabase, LEADERBOARD_CP_FORMULA_VERSION } from '../server/db.ts';
import { createAppServer } from '../server/app.ts';
import { PvpRoomManager, createVirtualScheduler } from '../server/pvp/roomManager.ts';
import { bindPageAccount } from '../src/engine/pageAccount.ts';
import { createFreshSave } from '../src/engine/save.ts';
import {
  calcStats,
  calcTrainerCp,
  calcTrainerCpBreakdown,
  createSpriteInstance,
  calcDamage,
  createDefaultStages,
} from '../src/engine/core.ts';
import { resolveBillBlessingStages, startingPlayerStages } from '../src/engine/battleSetup.ts';
import { getSkill } from '../src/data/skills.ts';
import {
  PvpClientController,
  clampCasualPartyForPvp,
  fetchCloudFairTeam,
  saveCloudFairTeam,
} from '../src/features/pvp/pvpClient.ts';
import { encodeSnapshot, decodeSnapshot } from '../shared/saveCodec/index.ts';

function player(db, slot = 0) {
  const result = db.createUser({ username: 'qa_' + randomUUID().slice(0, 8), password: randomUUID() });
  assert.ok(result.ok);
  return { id: result.user.id, save: createFreshSave(slot, '小趣', 'M', '新手区', 'huoxintu', result.user.quwanId) };
}
test('#44 releases do not score on HUD or in materialized rankings, training still counts', () => {
  const db = new AppDatabase(':memory:');
  try {
    const { id, save } = player(db);
    const power = calcTrainerCp(save);
    const party = calcTrainerCpBreakdown(save).partyCp;
    const history = [];
    for (const releasedCount of [0, 1, 17, 10000]) {
      save.v3.releasedCount = releasedCount;
      const decoded = decodeSnapshot(encodeSnapshot(save).frame).save;
      assert.equal(decoded.v3.releasedCount, releasedCount);
      assert.equal(calcTrainerCpBreakdown(decoded).partyCp, party);
      assert.ok(db.upsertSaveSlot(id, 0, decoded, history.length).ok);
      history.push([calcTrainerCp(decoded), db.getGlobalLeaderboardSnapshot('power').rows[0].entry.score]);
    }
    console.log('HUD / SQL', history);
    for (const row of history) assert.deepEqual(row, [power, power]);
    save.party[0].evs.atk += 60;
    assert.equal(calcTrainerCp(save), power + 60);
    assert.ok(db.upsertSaveSlot(id, 0, save, db.getSaveSlot(id, 0)?.version).ok);
    assert.equal(db.getGlobalLeaderboardSnapshot('power').rows[0].entry.score, power + 60);
  } finally {
    db.close();
  }
});

test('#44 upgrade stale cached ranking without rewriting the old save', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'feedback-'));
  const file = join(tmp, 'qa.sqlite');
  let db = new AppDatabase(file);
  try {
    const { id, save } = player(db);
    const power = calcTrainerCp(save);
    save.v3.releasedCount = 17;
    assert.ok(db.upsertSaveSlot(id, 0, save, db.getSaveSlot(id, 0)?.version).ok);
    const before = db.getSaveSlot(id, 0);
    const raw = db.getRawDb();
    // v0.6.1 already stored formula_version=2. Only the score formula changed.
    assert.ok(LEADERBOARD_CP_FORMULA_VERSION > 2);
    raw.prepare('UPDATE leaderboard_scores SET formula_version=2, total_power=?').run(power + 17);
    assert.equal(raw.prepare('SELECT total_power FROM leaderboard_scores').get().total_power, power + 17);
    db.close();
    db = new AppDatabase(file);
    assert.equal(db.getGlobalLeaderboardSnapshot('power').rows[0].entry.score, power);
    assert.deepEqual(db.getSaveSlot(id, 0), before);
    assert.equal(db.getRawDb().prepare('SELECT formula_version FROM leaderboard_scores').get().formula_version,
      LEADERBOARD_CP_FORMULA_VERSION);
  } finally {
    db.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

const zero = { hp: 0, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };
const pet = (evs) => ({
  ...createSpriteInstance('huoxintu', 100, {
    minIv: 31,
    maxIv: 31,
    gender: 'M',
    nature: '平常',
    customSkills: ['zhuanao'],
  }),
  uid: 'training',
  evs: { ...zero, ...evs },
});
const fair = ({ speciesId, nature, gender, evs, skillIds }) => ({ speciesId, nature, gender, evs, skillIds });
function battle(mode, room, evs, stale = false) {
  const trained = pet(evs);
  const opponent = pet({ spd: 50 });
  const parties = [[stale ? pet({}) : trained], [opponent]];
  const mgr = new PvpRoomManager({
    scheduler: createVirtualScheduler(),
    seedFactory: () => 42,
    resolveUserSave: (userId, slot) => (slot === 1 ? { party: parties[userId - 1] } : null),
  });
  try {
    const connect = (userId, sprite) => {
      const conn = 'c' + userId;
      const inbox = [];
      const api = new PvpClientController({ sender: { send: (msg) => mgr.handleMessage(conn, JSON.stringify(msg)) } });
      mgr.registerConnection(
        conn,
        { userId, displayName: conn, quwanId: String(userId) },
        {
          send: (msg) => {
            inbox.push(msg);
            api.handleServerMessage(msg);
          },
        },
      );
      const payload = { slotIndex: 1, party: clampCasualPartyForPvp([sprite]), fairBuilds: [fair(sprite)] };
      return { api, inbox, payload };
    };
    const a = connect(1, trained),
      b = connect(2, opponent);
    if (room) a.api.createRoom({ mode, ...a.payload });
    else a.api.joinQueue({ mode, ...a.payload });
    if (stale) {
      assert.equal(a.inbox.at(-1).type, 'pvp_error', 'must not silently start with unsynced EVs');
      assert.match(a.inbox.at(-1).message, /努力值/);
      return;
    }
    if (room) b.api.joinRoom({ roomCode: a.inbox.at(-1).roomCode, ...b.payload });
    else b.api.joinQueue({ mode, ...b.payload });
    const snap = a.api.getState().snapshot;
    assert.ok(snap, a.api.getState().errorMessage ?? 'missing match');
    const own = snap.yourParty[0];
    assert.deepEqual(own.stats, calcStats(trained));
    assert.equal(own.maxHp, own.stats.hp);
    assert.equal(own.hp, own.maxHp);
    const other = snap.yourSide === 'p1' ? 'p2' : 'p1';
    assert.equal(snap[other].party[0].evs, undefined);
    assert.ok(a.api.submitAction('skill', 0));
    assert.ok(b.api.submitAction('skill', 0));
    const turn = a.inbox.find((m) => m.type === 'pvp_turn_resolved');
    return {
      ...own.stats,
      first: turn.order[0] === snap.yourSide,
      damage: snap[other].party[0].hp - turn.snapshot[other].party[0].hp,
    };
  } finally {
    mgr.dispose();
  }
}

for (const room of [false, true]) {
  const path = room ? 'friend' : 'queue';
  for (const mode of ['ranked_fair', 'casual_free']) {
    test('#47 ' + path + ' ' + mode + ' EVs reach actual stats, order and damage', () => {
      const base = battle(mode, room, {});
      const speed = battle(mode, room, { spd: 170 });
      const all = battle(mode, room, { hp: 170, atk: 170, spd: 170 });
      console.log(
        mode,
        path,
        [base, speed, all].map((p) => [p.hp, p.atk, p.spd, p.first, p.damage]),
      );
      assert.equal(all.hp - base.hp, 34);
      assert.equal(all.atk - base.atk, 34);
      assert.equal(all.spd - base.spd, 34);
      assert.ok(!base.first && speed.first && all.first);
      assert.ok(all.damage > speed.damage && speed.damage > 0);
    });
  }
  test('#47 ' + path + ' stale cloud EVs', () => battle('casual_free', room, { atk: 170 }, true));
}

test('#47 delayed earlier fair-team save cannot overwrite new EVs on re-entry', async () => {
  const app = createAppServer({ dbPath: ':memory:', host: '127.0.0.1' });
  const original = globalThis.fetch;
  try {
    const { url } = await app.listen(0, '127.0.0.1');
    const reg = await original(url + '/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'qa_' + randomUUID().slice(0, 8), password: randomUUID() }),
    });
    assert.equal(reg.status, 201);
    const { token } = await reg.json();
    let first = true;
    globalThis.fetch = async (path, init) => {
      assert.equal(path, '/api/pvp/fair-team');
      if (first) {
        first = false;
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      return original(url + path, { ...init, headers: { ...init.headers, Authorization: 'Bearer ' + token } });
    };
    const latest = fair(pet({ hp: 170, atk: 170, spd: 170 }));
    const writes = Promise.all([saveCloudFairTeam([fair(pet({}))]), saveCloudFairTeam([latest])]);
    const reopened = fetchCloudFairTeam();
    assert.deepEqual(await writes, [true, true]);
    assert.deepEqual((await reopened)[0].evs, latest.evs);
    assert.deepEqual((await fetchCloudFairTeam())[0].evs, latest.evs);
  } finally {
    globalThis.fetch = original;
    await app.close();
  }
});

test('#47 queued edits cannot follow an account switch', async (t) => {
  const gate = Promise.withResolvers();
  const request = t.mock.method(globalThis, 'fetch', async () => {
    await gate.promise;
    return new Response(null, { status: 204 });
  });
  try {
    bindPageAccount(1);
    const pending = saveCloudFairTeam([fair(pet({}))]);
    const queued = saveCloudFairTeam([fair(pet({ atk: 170 }))]);
    const reopen = fetchCloudFairTeam();
    bindPageAccount(2);
    gate.resolve();
    assert.deepEqual(await Promise.all([pending, queued, reopen]), [true, false, null]);
    assert.equal(request.mock.callCount(), 1);
  } finally {
    bindPageAccount(null);
  }
});

test('#67 daily, consumed quota, VIP tiers and exclusions affect real damage', () => {
  const today = '2026-12-18';
  const damage = (bonus, skill) =>
    calcDamage(pet({}), pet({}), getSkill(skill), 'clear', startingPlayerStages(bonus), createDefaultStages(), {
      rng: () => 0.5,
    }).damage;
  for (const [level, bonus] of [
    [0, 1],
    [1, 2],
    [2, 3],
    [9, 3],
  ]) {
    const save = { v3: { billBlessingDay: today, honorVip: { level } } };
    assert.equal(resolveBillBlessingStages(save, today), bonus);
    assert.equal(resolveBillBlessingStages(save, '2026-12-19'), 0);
    assert.equal(resolveBillBlessingStages(save, '2026-12-19', { mode: 'daily_cap', remaining: 0 }), bonus);
    assert.deepEqual(startingPlayerStages(bonus, true), createDefaultStages());
    for (const skill of ['zhuanao', 'huohua']) assert.ok(damage(bonus, skill) > damage(0, skill), skill);
  }
});
