import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createAppServer } from '../../../server/app.ts';
import { AppDatabase } from '../../../server/db.ts';
import {
  PvpRoomManager,
  PvpStore,
  createVirtualScheduler,
  isBotUserId,
} from '../../../server/pvp/index.ts';
import { TOWN_MIRROR_REWARD_PEARLS } from '../../../shared/protocol.ts';
import { createSpriteInstance, calcStats } from '../../../src/engine/core.ts';
import { createFreshSave } from '../../../src/engine/save.ts';
import { getSkill } from '../../../src/data/skills.ts';

const profile = (name, starterId = 'huoxintu', gender = 'M') => ({
  playerName: name,
  gender,
  starterId,
});

function makeReadyPet(speciesId, level = 20) {
  const pet = createSpriteInstance(speciesId, level);
  pet.ivs = { hp: 24, atk: 24, def: 24, spatk: 24, spdef: 24, spd: 24 };
  pet.evs = { hp: 0, atk: 120, def: 0, spatk: 0, spdef: 0, spd: 120 };
  pet.skillPps = Object.fromEntries(pet.skillIds.map((id) => [id, getSkill(id).pp]));
  pet.hp = calcStats(pet).hp;
  return pet;
}

test('town-mirrors: legacy SQLite DB migrates allow_town_mirror, town_mirror_spar_rewards & pvp_matches.is_town_mirror idempotently without losing rows', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-mirror-mig-'));
  const dbPath = path.join(dir, 'legacy.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const raw = new DatabaseSync(dbPath);
  raw.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quwan_id TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_login_at TEXT
    );
    CREATE TABLE pvp_matches (
      id TEXT PRIMARY KEY,
      mode TEXT NOT NULL,
      p1_user_id INTEGER NOT NULL,
      p2_user_id INTEGER NOT NULL,
      winner_user_id INTEGER,
      turns INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    INSERT INTO users (id, quwan_id, username, display_name, password_hash, created_at)
    VALUES (1, '10000001', 'oldplayer', '老训练师', 'hash', '2025-01-01T00:00:00.000Z');
    INSERT INTO pvp_matches (id, mode, p1_user_id, p2_user_id, winner_user_id, turns, duration_ms, created_at)
    VALUES ('legacy_m1', 'ranked_fair', 1, 2, 1, 4, 15000, '2025-01-01T00:00:00.000Z');
  `);
  raw.close();

  // First init migrates legacy tables in-place without mutating legacy 7-column users schema
  const db1 = new AppDatabase(dbPath);
  const store1 = new PvpStore(db1.getRawDb());
  assert.equal(db1.getUserAllowTownMirror(1), true);
  assert.equal(store1.getRecentMatches({ limit: 5 }).length, 1);
  const userCols = db1
    .getRawDb()
    .prepare('PRAGMA main.table_info(users)')
    .all()
    .map((r) => r.name);
  assert.equal(userCols.length, 7);
  const prefCols = db1
    .getRawDb()
    .prepare('PRAGMA main.table_info(user_town_mirror_prefs)')
    .all()
    .map((r) => r.name);
  assert.ok(prefCols.includes('allow_town_mirror'));
  const pvpCols = db1
    .getRawDb()
    .prepare('PRAGMA main.table_info(pvp_matches)')
    .all()
    .map((r) => r.name);
  assert.ok(pvpCols.includes('is_town_mirror'));
  db1.close();

  // Second init is strictly idempotent and preserves rows + toggle changes
  const db2 = new AppDatabase(dbPath);
  db2.setUserAllowTownMirror(1, false);
  db2.close();

  const db3 = new AppDatabase(dbPath);
  assert.equal(db3.getUserAllowTownMirror(1), false);
  const matchRow = db3
    .getRawDb()
    .prepare('SELECT id, is_town_mirror FROM pvp_matches WHERE id = ?')
    .get('legacy_m1');
  assert.equal(matchRow?.id, 'legacy_m1');
  assert.equal(matchRow?.is_town_mirror, 0);
  db3.close();
});

test('town-mirrors: privacy opt-out excludes immediately, private maps return empty, mirrors never enter hub or online counts, and live players always take priority', async (t) => {
  let time = Date.UTC(2026, 11, 22, 4, 0);
  const app = createAppServer({
    dbPath: ':memory:',
    now: () => time,
    assetArchiveDir: null,
    heartbeatIntervalMs: 0,
    enforcePrivateSoloMaps: true,
  });
  const { url } = await app.listen(0, '127.0.0.1');
  t.after(() => app.close());

  const makeUser = async (idx, name, starterId = 'huoxintu') => {
    const reg = app.db.createUser({
      username: `tm_user_${idx}`,
      password: 'password123',
      preferredQuwanId: String(70000000 + idx),
    });
    assert.equal(reg.ok, true);
    const session = app.db.createSession(reg.user.id);
    const req = async (route, body, expectedStatus = 200) => {
      const method = body === undefined ? 'GET' : 'POST';
      const res = await fetch(`${url}/api/${route}`, {
        method,
        headers: {
          Authorization: `Bearer ${session.token}`,
          'X-Page-Account': String(reg.user.id),
          'Content-Type': 'application/json',
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const out = await res.json();
      assert.equal(res.status, expectedStatus, `${method} ${route} -> ${res.status} ${JSON.stringify(out)}`);
      return out;
    };
    const created = await req('save/0/create', profile(name, starterId), 201);
    return { id: reg.user.id, quwanId: reg.user.quwanId, nickname: name, request: req, save: created.save };
  };

  const viewer = await makeUser(1, '观光客', 'youyalu');

  // Seed 8 offline real players with saves
  const peers = [];
  for (let i = 2; i <= 9; i++) {
    peers.push(await makeUser(i, `路人${i}`, i % 2 === 0 ? 'huoxintu' : 'boboxiong'));
  }

  // 1. Private solo maps & single-player gyms strictly return empty mirrors
  for (const blockedMap of ['home', 'manor', 'gym_victory', 'shenshou']) {
    const res = await viewer.request(`world/mirrors?mapId=${blockedMap}`);
    assert.deepEqual(res.mirrors, [], `expected 0 mirrors on ${blockedMap}`);
  }

  // 2. Public town shanbei fills up to target 6 total (1 viewer + 5 offline mirrors)
  const initialRes = await viewer.request('world/mirrors?mapId=shanbei');
  assert.equal(initialRes.ok, true);
  assert.equal(initialRes.targetTotal, 6);
  assert.equal(initialRes.onlineCount, 1);
  assert.equal(initialRes.mirrors.length, 5);
  // Viewer never appears as a mirror
  assert.ok(!initialRes.mirrors.some((m) => m.quwanId === viewer.quwanId));

  // 3. Hard isolation: WorldPresenceHub & /api/channels/stats must NOT count offline mirrors
  assert.equal(app.hub.getOnlineCount(), 0);
  const channels = await viewer.request('channels/stats');
  assert.equal(channels.totalOnline, 0);

  // 4. Turning off allowTownMirror immediately removes that user from the cached pool (before 90s TTL!)
  const firstMirrorQuwanId = initialRes.mirrors[0].quwanId;
  const firstPeer = peers.find((p) => p.quwanId === firstMirrorQuwanId);
  assert.ok(firstPeer);
  const settingBefore = await firstPeer.request('settings/town-mirror');
  assert.equal(settingBefore.allowTownMirror, true);
  const optOutRes = await firstPeer.request('settings/town-mirror', { allowTownMirror: false });
  assert.equal(optOutRes.allowTownMirror, false);

  const afterOptOut = await viewer.request('world/mirrors?mapId=shanbei');
  assert.ok(
    !afterOptOut.mirrors.some((m) => m.quwanId === firstMirrorQuwanId),
    'opted-out player must be excluded immediately',
  );
  assert.equal(afterOptOut.mirrors.length, 5);

  // Also check trainer card exposes allowTownMirror: false and lastActiveAt
  const optOutCard = await viewer.request(`trainer/${firstMirrorQuwanId}`);
  assert.equal(optOutCard.card.allowTownMirror, false);
  assert.equal(optOutCard.card.online, false);
  assert.ok(typeof optOutCard.card.lastActiveAt === 'string' && optOutCard.card.lastActiveAt.length > 0);

  // 5. Real online players deduplicate and take priority over offline mirrors
  const makeDummyTransport = () => ({ send() {}, close() {} });
  app.hub.registerClient('conn_viewer', { userId: viewer.id, quwanId: viewer.quwanId, displayName: '观光客' }, makeDummyTransport());
  app.hub.handleMessage('conn_viewer', {
    type: 'join_map',
    mapId: 'shanbei',
    x: 300,
    y: 350,
    facing: 'right',
    dirY: 'f',
    moving: false,
    nickname: '观光客',
    avatar: { gender: 'M', costumeId: 'starter_cap' },
  });

  // Bring 3 peers online into shanbei -> total live = 4 -> only 2 mirrors should fill (4 + 2 = 6)
  for (let idx = 0; idx < 3; idx++) {
    const p = peers[idx];
    app.hub.registerClient(`conn_p_${p.id}`, { userId: p.id, quwanId: p.quwanId, displayName: p.nickname }, makeDummyTransport());
    app.hub.handleMessage(`conn_p_${p.id}`, {
      type: 'join_map',
      mapId: 'shanbei',
      x: 360 + idx * 20,
      y: 360,
      facing: 'right',
      dirY: 'f',
      moving: false,
      nickname: p.nickname,
      avatar: { gender: 'M', costumeId: 'starter_cap' },
    });
  }

  const with4Live = await viewer.request('world/mirrors?mapId=shanbei');
  assert.equal(with4Live.onlineCount, 4);
  assert.equal(with4Live.mirrors.length, 2);
  for (let idx = 0; idx < 3; idx++) {
    assert.ok(!with4Live.mirrors.some((m) => m.quwanId === peers[idx].quwanId));
  }

  // Bring 2 more peers online into shanbei -> total live = 6 -> 0 mirrors needed
  for (let idx = 3; idx < 5; idx++) {
    const p = peers[idx];
    app.hub.registerClient(`conn_p_${p.id}`, { userId: p.id, quwanId: p.quwanId, displayName: p.nickname }, makeDummyTransport());
    app.hub.handleMessage(`conn_p_${p.id}`, {
      type: 'join_map',
      mapId: 'shanbei',
      x: 420 + idx * 20,
      y: 360,
      facing: 'right',
      dirY: 'f',
      moving: false,
      nickname: p.nickname,
      avatar: { gender: 'M', costumeId: 'starter_cap' },
    });
  }

  const with6Live = await viewer.request('world/mirrors?mapId=shanbei');
  assert.equal(with6Live.onlineCount, 6);
  assert.equal(with6Live.mirrors.length, 0);

  // 6. Server-side enforcePrivateSoloMaps isolates home/manor even if raw WS tries to join_map('home')
  app.hub.handleMessage('conn_viewer', {
    type: 'join_map',
    mapId: 'home',
    x: 200,
    y: 300,
    facing: 'right',
    dirY: 'f',
    moving: false,
    nickname: '观光客',
    avatar: { gender: 'M', costumeId: 'starter_cap' },
  });
  assert.deepEqual(app.hub.getMapPlayers('home'), []);
});

test('town-mirrors: pvp_mirror_spar plays full original & fair_100 battles via aiPolicy, keeps delta=0, isolates target userActiveRoom, and enforces 3/day distinct-target reward anti-farm', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-mirror-spar-'));
  const dbPath = path.join(dir, 'spar.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  // Start at 2026-12-22 10:00:00 Beijing time (02:00:00 UTC)
  let nowMs = Date.parse('2026-12-22T02:00:00.000Z');
  const scheduler = createVirtualScheduler(nowMs);
  const clock = () => scheduler.now();

  const db = new AppDatabase(dbPath, clock);
  t.after(() => db.close());
  const store = new PvpStore(db.getRawDb(), { now: clock });

  // Create challenger (user 1) + 4 offline targets (users 2..5) + 1 opted-out target (user 6)
  const users = [];
  for (let i = 1; i <= 6; i++) {
    const reg = db.createUser({
      username: `spar_u_${i}`,
      password: 'pass1234',
      preferredQuwanId: String(20000000 + i),
    });
    assert.equal(reg.ok, true);
    const freshSave = createFreshSave(
      0,
      `选手${i}`,
      'M',
      '0001 源深镇',
      i === 1 ? 'huoxintu' : 'youyalu',
      reg.user.quwanId,
    );
    // Give user 1 a strong pet so matches finish deterministically in a few turns
    if (i === 1) {
      freshSave.party = [makeReadyPet('yanjingtu', 60)];
    } else {
      freshSave.party = [makeReadyPet('youyalu', 15)];
    }
    const saved = db.upsertSaveSlot(reg.user.id, 0, freshSave);
    assert.equal(saved.ok, true);
    users.push({ ...reg.user, nickname: `选手${i}` });
  }
  db.setUserAllowTownMirror(users[5].id, false);

  const mgr = new PvpRoomManager({
    store,
    scheduler,
    botThinkDelayRangeMs: [500, 600],
    resolveUserSave: (uid, slot) => db.getPreferredOrLatestSaveSlot(uid, slot)?.save ?? null,
    resolveTownMirrorTarget: (qid) => db.getTownMirrorSparTarget(qid),
    claimTownMirrorReward: (params) => db.claimTownMirrorSparReward(params),
  });
  t.after(() => mgr.dispose());

  const inbox1 = [];
  mgr.registerConnection(
    'c1',
    { userId: users[0].id, quwanId: users[0].quwanId, displayName: users[0].nickname },
    { send: (m) => inbox1.push(m) },
  );

  // Reject self-spar
  mgr.handleMessage('c1', {
    type: 'pvp_mirror_spar',
    targetQuwanId: users[0].quwanId,
    rule: 'fair_100',
    slotIndex: 0,
  });
  assert.equal(inbox1.at(-1)?.type, 'pvp_error');
  assert.equal(inbox1.at(-1)?.code, 'CANNOT_SPAR_SELF');

  // Reject opted-out target
  mgr.handleMessage('c1', {
    type: 'pvp_mirror_spar',
    targetQuwanId: users[5].quwanId,
    rule: 'fair_100',
    slotIndex: 0,
  });
  assert.equal(inbox1.at(-1)?.type, 'pvp_error');
  assert.equal(inbox1.at(-1)?.code, 'MIRROR_DISABLED');

  const playMirrorSparToEnd = (targetUser, rule, opts = { forfeit: false }) => {
    const startIdx = inbox1.length;
    const beforeTargetSave = db.getPreferredOrLatestSaveSlot(targetUser.id, 0);
    mgr.handleMessage('c1', {
      type: 'pvp_mirror_spar',
      targetQuwanId: targetUser.quwanId,
      rule,
      slotIndex: 0,
    });
    const found = inbox1.slice(startIdx).find((m) => m.type === 'pvp_match_found');
    assert.ok(found, `expected match found for ${targetUser.nickname} (${rule})`);
    assert.equal(found.snapshot.isTownMirror, true);
    assert.equal(found.snapshot.isBotMatch, true);
    assert.equal(found.snapshot.mirrorRule, rule);
    assert.ok(isBotUserId(found.snapshot.p2.userId), 'mirror opponent must use negative virtual userId');
    assert.match(found.snapshot.p2.nickname, /^【城镇留影】选手\d+ 的镜像$/);
    if (rule === 'fair_100') {
      assert.equal(found.snapshot.yourParty[0].level, 100);
      assert.equal(found.snapshot.p2.party[0].level, 100);
    } else {
      assert.equal(found.snapshot.yourParty[0].level, 60);
      assert.equal(found.snapshot.p2.party[0].level, 15);
    }

    // HARD ISOLATION: target real player must NOT be locked in userActiveRoom
    assert.equal(mgr.getActiveRoomIdForUser(targetUser.id), null);

    let endMsg = null;
    for (let step = 0; step < 80 && !endMsg; step++) {
      const latestSnap = [...inbox1.slice(startIdx)]
        .reverse()
        .find((m) => m.type === 'pvp_turn_resolved' || m.type === 'pvp_match_found')?.snapshot;
      assert.ok(latestSnap);
      if (opts.forfeit) {
        mgr.handleMessage('c1', {
          type: 'pvp_action',
          roomId: found.roomId,
          turn: latestSnap.turn,
          action: 'forfeit',
          index: 0,
        });
      } else if (latestSnap.mustSwitch) {
        const nextIdx = latestSnap.yourParty.findIndex((p, idx) => idx !== latestSnap.p1.active.activeIndex && !p.fainted);
        mgr.handleMessage('c1', {
          type: 'pvp_action',
          roomId: found.roomId,
          turn: latestSnap.turn,
          action: 'switch',
          index: nextIdx >= 0 ? nextIdx : 0,
        });
      } else {
        mgr.handleMessage('c1', {
          type: 'pvp_action',
          roomId: found.roomId,
          turn: latestSnap.turn,
          action: 'skill',
          index: 0,
        });
      }
      scheduler.advanceBy(1000);
      endMsg = inbox1.slice(startIdx).find((m) => m.type === 'pvp_match_end') ?? null;
    }

    assert.ok(endMsg, 'mirror spar should complete cleanly');
    assert.equal(endMsg.isTownMirror, true);
    assert.equal(endMsg.ratingDelta, 0);
    assert.equal(endMsg.ratingNote, 'town_mirror');

    // Target save pearls & version completely untouched
    const afterTargetSave = db.getPreferredOrLatestSaveSlot(targetUser.id, 0);
    assert.equal(afterTargetSave.version, beforeTargetSave.version);
    assert.equal(afterTargetSave.save.pearls, beforeTargetSave.save.pearls);

    // Zero pvp_ratings written for challenger, target, or bot
    const ratingRows = db.getRawDb().prepare('SELECT * FROM pvp_ratings').all();
    assert.equal(ratingRows.length, 0);

    return endMsg;
  };

  const initialPearls = db.getPreferredOrLatestSaveSlot(users[0].id, 0).save.pearls;

  // Forfeit on target 2 does NOT grant reward or consume daily slot
  const forfeitEnd = playMirrorSparToEnd(users[1], 'original', { forfeit: true });
  assert.equal(forfeitEnd.townMirrorReward, undefined);
  assert.equal(db.getPreferredOrLatestSaveSlot(users[0].id, 0).save.pearls, initialPearls);

  // 1st distinct target (user 2, original rule) -> +120 pearls (1/3)
  const end1 = playMirrorSparToEnd(users[1], 'original');
  assert.equal(end1.townMirrorReward?.pearlsGranted, TOWN_MIRROR_REWARD_PEARLS);
  assert.equal(end1.townMirrorReward?.dailyRewardedCount, 1);
  assert.equal(end1.townMirrorReward?.dailyRewardLimit, 3);
  assert.equal(
    db.getPreferredOrLatestSaveSlot(users[0].id, 0).save.pearls,
    initialPearls + TOWN_MIRROR_REWARD_PEARLS,
  );

  // Repeat SAME target (user 2, fair_100 rule) same Beijing day -> 0 pearls, targetAlreadyRewarded=true
  const end1Repeat = playMirrorSparToEnd(users[1], 'fair_100');
  assert.equal(end1Repeat.townMirrorReward?.pearlsGranted, 0);
  assert.equal(end1Repeat.townMirrorReward?.targetAlreadyRewarded, true);
  assert.equal(end1Repeat.townMirrorReward?.dailyRewardedCount, 1);

  // 2nd distinct target (user 3, fair_100) -> +120 pearls (2/3)
  const end2 = playMirrorSparToEnd(users[2], 'fair_100');
  assert.equal(end2.townMirrorReward?.pearlsGranted, TOWN_MIRROR_REWARD_PEARLS);
  assert.equal(end2.townMirrorReward?.dailyRewardedCount, 2);

  // 3rd distinct target (user 4, original) -> +120 pearls (3/3)
  const end3 = playMirrorSparToEnd(users[3], 'original');
  assert.equal(end3.townMirrorReward?.pearlsGranted, TOWN_MIRROR_REWARD_PEARLS);
  assert.equal(end3.townMirrorReward?.dailyRewardedCount, 3);
  assert.equal(end3.townMirrorReward?.dailyCapReached, true);

  // 4th distinct target (user 5, original) same Beijing day -> free unlimited spar, 0 pearls, dailyCapReached=true
  const end4 = playMirrorSparToEnd(users[4], 'original');
  assert.equal(end4.townMirrorReward?.pearlsGranted, 0);
  assert.equal(end4.townMirrorReward?.dailyCapReached, true);
  assert.equal(end4.townMirrorReward?.dailyRewardedCount, 3);
  assert.equal(
    db.getPreferredOrLatestSaveSlot(users[0].id, 0).save.pearls,
    initialPearls + TOWN_MIRROR_REWARD_PEARLS * 3,
  );

  // Advance clock across Beijing midnight (next day 00:05 UTC+8) -> target 2 rewards again (1/3)!
  scheduler.advanceBy(15 * 60 * 60 * 1000);
  const nextDayEnd = playMirrorSparToEnd(users[1], 'original');
  assert.equal(nextDayEnd.townMirrorReward?.pearlsGranted, TOWN_MIRROR_REWARD_PEARLS);
  assert.equal(nextDayEnd.townMirrorReward?.dailyRewardedCount, 1);
  assert.equal(store.getDailyBotRatedCount(users[0].id, scheduler.now()), 0);
});
