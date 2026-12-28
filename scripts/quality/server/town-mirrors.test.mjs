import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createAppServer } from '../../../server/app.ts';
import { AppDatabase } from '../../../server/db.ts';
import { TownMirrorPool } from '../../../server/townMirrors.ts';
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

  // 2. Public town shanbei fills up to target 4 total (1 viewer + 3 offline mirrors max)
  const initialRes = await viewer.request('world/mirrors?mapId=shanbei');
  assert.equal(initialRes.ok, true);
  assert.equal(initialRes.targetTotal, 4);
  assert.equal(initialRes.onlineCount, 1);
  assert.equal(initialRes.mirrors.length, 3);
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
  assert.equal(afterOptOut.mirrors.length, 3);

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

  // Bring 1 peer online into shanbei -> total live = 2 -> only 2 mirrors should fill (2 + 2 = 4)
  {
    const p = peers[0];
    app.hub.registerClient(`conn_p_${p.id}`, { userId: p.id, quwanId: p.quwanId, displayName: p.nickname }, makeDummyTransport());
    app.hub.handleMessage(`conn_p_${p.id}`, {
      type: 'join_map',
      mapId: 'shanbei',
      x: 360,
      y: 360,
      facing: 'right',
      dirY: 'f',
      moving: false,
      nickname: p.nickname,
      avatar: { gender: 'M', costumeId: 'starter_cap' },
    });
  }

  const with2Live = await viewer.request('world/mirrors?mapId=shanbei');
  assert.equal(with2Live.onlineCount, 2);
  assert.equal(with2Live.mirrors.length, 2);
  assert.ok(!with2Live.mirrors.some((m) => m.quwanId === peers[0].quwanId));

  // Bring 2 more peers online into shanbei -> total live = 4 -> 0 mirrors needed
  for (let idx = 1; idx < 3; idx++) {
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

  const with4Live = await viewer.request('world/mirrors?mapId=shanbei');
  assert.equal(with4Live.onlineCount, 4);
  assert.equal(with4Live.mirrors.length, 0);
  for (let idx = 0; idx < 3; idx++) {
    assert.ok(!with4Live.mirrors.some((m) => m.quwanId === peers[idx].quwanId));
  }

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

test('town-mirrors adversarial: turn-1 disconnect (30s disconnect_timeout & 20s auto-KO while disconnected) grants 0 pearls and never bumps saves.version', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-mirror-dc-'));
  const dbPath = path.join(dir, 'dc.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const scheduler = createVirtualScheduler(Date.parse('2026-12-22T02:00:00.000Z'));
  const clock = () => scheduler.now();
  const db = new AppDatabase(dbPath, clock);
  t.after(() => db.close());
  const store = new PvpStore(db.getRawDb(), { now: clock });

  const regChallenger = db.createUser({
    username: 'dc_challenger',
    password: 'password123',
    preferredQuwanId: '21000001',
  });
  const regTarget = db.createUser({
    username: 'dc_target',
    password: 'password123',
    preferredQuwanId: '21000002',
  });
  assert.equal(regChallenger.ok, true);
  assert.equal(regTarget.ok, true);

  // Give both sides 3 pets so a single 20s turn-timeout won't KO -> hits 30s disconnect_timeout
  const challengerSave = createFreshSave(0, '断线挑战者', 'M', '0001 源深镇', 'huoxintu', regChallenger.user.quwanId);
  challengerSave.pearls = 1000;
  challengerSave.party = [
    makeReadyPet('yanjingtu', 50),
    makeReadyPet('huoxintu', 50),
    makeReadyPet('boboxiong', 50),
  ];
  const targetSave = createFreshSave(0, '离线靶子', 'F', '0001 源深镇', 'youyalu', regTarget.user.quwanId);
  targetSave.party = [
    makeReadyPet('youyalu', 50),
    makeReadyPet('boboxiong', 50),
    makeReadyPet('huoxintu', 50),
  ];
  assert.equal(db.upsertSaveSlot(regChallenger.user.id, 0, challengerSave).ok, true);
  assert.equal(db.upsertSaveSlot(regTarget.user.id, 0, targetSave).ok, true);

  const mgr = new PvpRoomManager({
    store,
    scheduler,
    botThinkDelayRangeMs: [500, 600],
    resolveUserSave: (uid, slot) => db.getPreferredOrLatestSaveSlot(uid, slot)?.save ?? null,
    resolveTownMirrorTarget: (qid) => db.getTownMirrorSparTarget(qid),
    claimTownMirrorReward: (params) => db.claimTownMirrorSparReward(params),
  });
  t.after(() => mgr.dispose());

  // Case 1: 3v3 fair_100 -> disconnect on turn 1 -> 30s reconnect grace expires -> disconnect_timeout
  const inbox = [];
  mgr.registerConnection(
    'dc_c1',
    { userId: regChallenger.user.id, quwanId: regChallenger.user.quwanId, displayName: '断线挑战者' },
    { send: (m) => inbox.push(m) },
  );
  const beforeSlot = db.getPreferredOrLatestSaveSlot(regChallenger.user.id, 0);
  assert.equal(beforeSlot.version, 1);
  assert.equal(beforeSlot.save.pearls, 1000);

  mgr.handleMessage('dc_c1', {
    type: 'pvp_mirror_spar',
    targetQuwanId: regTarget.user.quwanId,
    rule: 'fair_100',
    slotIndex: 0,
  });
  assert.ok(inbox.some((m) => m.type === 'pvp_match_found'));
  mgr.handleDisconnect('dc_c1');
  scheduler.advanceBy(35_000);

  const afterDcTimeout = db.getPreferredOrLatestSaveSlot(regChallenger.user.id, 0);
  assert.equal(afterDcTimeout.save.pearls, 1000, 'disconnect_timeout must grant 0 pearls');
  assert.equal(afterDcTimeout.version, 1, 'disconnect_timeout must not bump saves.version in background');
  const rewardRowsAfterDc = db.getRawDb().prepare('SELECT * FROM town_mirror_spar_rewards').all();
  assert.equal(rewardRowsAfterDc.length, 0, 'disconnect_timeout must write 0 reward ledger rows');

  // Case 2: 1v1 Lv60 vs Lv15 original -> disconnect on turn 1 -> 20s turn timeout auto-KOs while disconnected
  challengerSave.party = [makeReadyPet('yanjingtu', 60)];
  targetSave.party = [makeReadyPet('youyalu', 10)];
  assert.equal(db.upsertSaveSlot(regChallenger.user.id, 0, challengerSave, 1).ok, true);
  assert.equal(db.upsertSaveSlot(regTarget.user.id, 0, targetSave, 1).ok, true);
  const beforeAutoKo = db.getPreferredOrLatestSaveSlot(regChallenger.user.id, 0);
  assert.equal(beforeAutoKo.version, 2);

  const inbox2 = [];
  mgr.registerConnection(
    'dc_c2',
    { userId: regChallenger.user.id, quwanId: regChallenger.user.quwanId, displayName: '断线挑战者' },
    { send: (m) => inbox2.push(m) },
  );
  mgr.handleMessage('dc_c2', {
    type: 'pvp_mirror_spar',
    targetQuwanId: regTarget.user.quwanId,
    rule: 'original',
    slotIndex: 0,
  });
  assert.ok(inbox2.some((m) => m.type === 'pvp_match_found'));
  mgr.handleDisconnect('dc_c2');
  scheduler.advanceBy(25_000);

  const afterAutoKo = db.getPreferredOrLatestSaveSlot(regChallenger.user.id, 0);
  assert.equal(afterAutoKo.save.pearls, 1000, 'background auto-KO while disconnected must grant 0 pearls');
  assert.equal(afterAutoKo.version, 2, 'background auto-KO while disconnected must not bump saves.version');
  const rewardRowsAfterAutoKo = db.getRawDb().prepare('SELECT * FROM town_mirror_spar_rewards').all();
  assert.equal(rewardRowsAfterAutoKo.length, 0);
});

test('town-mirrors adversarial: claimTownMirrorSparReward rolls back ledger & preserves daily quota when updatedSlot is null (no save row)', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-mirror-nosave-'));
  const dbPath = path.join(dir, 'nosave.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const scheduler = createVirtualScheduler(Date.parse('2026-12-22T02:00:00.000Z'));
  const clock = () => scheduler.now();
  const db = new AppDatabase(dbPath, clock);
  t.after(() => db.close());
  const store = new PvpStore(db.getRawDb(), { now: clock });

  // Challenger has NO save slot in `saves` yet
  const regNoSave = db.createUser({
    username: 'nosave_challenger',
    password: 'password123',
    preferredQuwanId: '22000001',
  });
  const regTarget = db.createUser({
    username: 'nosave_target',
    password: 'password123',
    preferredQuwanId: '22000002',
  });
  assert.equal(regNoSave.ok, true);
  assert.equal(regTarget.ok, true);

  const targetSave = createFreshSave(0, '留影对手', 'F', '0001 源深镇', 'youyalu', regTarget.user.quwanId);
  targetSave.party = [makeReadyPet('youyalu', 15)];
  assert.equal(db.upsertSaveSlot(regTarget.user.id, 0, targetSave).ok, true);

  // Direct DB transaction rollback verification
  const direct = db.claimTownMirrorSparReward({
    challengerUserId: regNoSave.user.id,
    targetUserId: regTarget.user.id,
    matchId: 'match_nosave_direct',
    rewardDate: '2026-12-22',
    slotIndex: 0,
  });
  assert.equal(direct.pearlsGranted, 0);
  assert.equal(direct.dailyRewardedCount, 0);
  assert.equal(direct.dailyCapReached, false);
  assert.equal(direct.targetAlreadyRewarded, false);
  assert.equal(direct.updatedSlot, null);
  assert.equal(
    db.getRawDb().prepare('SELECT COUNT(*) AS cnt FROM town_mirror_spar_rewards').get().cnt,
    0,
    'failed credit with no save slot must ROLLBACK town_mirror_spar_rewards insert',
  );

  // Full PvpRoomManager fair_100 spar without any save row -> still 0 reward & 0 ledger rows
  const mgr = new PvpRoomManager({
    store,
    scheduler,
    botThinkDelayRangeMs: [500, 600],
    resolveUserSave: (uid, slot) => db.getPreferredOrLatestSaveSlot(uid, slot)?.save ?? null,
    resolveTownMirrorTarget: (qid) => db.getTownMirrorSparTarget(qid),
    claimTownMirrorReward: (params) => db.claimTownMirrorSparReward(params),
  });
  t.after(() => mgr.dispose());

  const inbox = [];
  mgr.registerConnection(
    'ns_c1',
    { userId: regNoSave.user.id, quwanId: regNoSave.user.quwanId, displayName: '无档挑战者' },
    { send: (m) => inbox.push(m) },
  );
  mgr.handleMessage('ns_c1', {
    type: 'pvp_mirror_spar',
    targetQuwanId: regTarget.user.quwanId,
    rule: 'fair_100',
    party: [makeReadyPet('yanjingtu', 60)],
    nickname: '无档挑战者',
    slotIndex: 0,
  });
  const found = inbox.find((m) => m.type === 'pvp_match_found');
  assert.ok(found);
  let endMsg = null;
  for (let step = 0; step < 80 && !endMsg; step++) {
    const snap = [...inbox].reverse().find((m) => m.type === 'pvp_turn_resolved' || m.type === 'pvp_match_found')?.snapshot;
    mgr.handleMessage('ns_c1', {
      type: 'pvp_action',
      roomId: found.roomId,
      turn: snap.turn,
      action: snap.mustSwitch ? 'switch' : 'skill',
      index: 0,
    });
    scheduler.advanceBy(1000);
    endMsg = inbox.find((m) => m.type === 'pvp_match_end') ?? null;
  }
  assert.ok(endMsg);
  assert.equal(endMsg.townMirrorReward?.pearlsGranted, 0);
  assert.equal(endMsg.townMirrorReward?.dailyRewardedCount, 0);
  assert.equal(endMsg.townMirrorReward?.updatedSlot, null);
  assert.equal(db.getRawDb().prepare('SELECT COUNT(*) AS cnt FROM town_mirror_spar_rewards').get().cnt, 0);

  // Once the user creates a save slot, the daily quota for the same target is still intact (1/3 -> +120 pearls)
  const freshChallengerSave = createFreshSave(0, '新建角色', 'M', '0001 源深镇', 'huoxintu', regNoSave.user.quwanId);
  freshChallengerSave.pearls = 500;
  assert.equal(db.upsertSaveSlot(regNoSave.user.id, 0, freshChallengerSave).ok, true);

  const afterSaveCreated = db.claimTownMirrorSparReward({
    challengerUserId: regNoSave.user.id,
    targetUserId: regTarget.user.id,
    matchId: 'match_after_save',
    rewardDate: '2026-12-22',
    slotIndex: 0,
  });
  assert.equal(afterSaveCreated.pearlsGranted, TOWN_MIRROR_REWARD_PEARLS);
  assert.equal(afterSaveCreated.dailyRewardedCount, 1);
  assert.equal(afterSaveCreated.updatedSlot?.version, 2);
  assert.equal(afterSaveCreated.updatedSlot?.pearls, 500 + TOWN_MIRROR_REWARD_PEARLS);
});

test('town-mirrors perf & EXPLAIN: idx_saves_updated_at covering index avoids temp B-tree/table scan, zero N+1 on empty party, and legacy NULL summary_json backfills without mutating payload_json or updated_at', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-mirror-perf-'));
  const dbPath = path.join(dir, 'prod-scale.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  // Build a realistic ~25MB legacy-shaped SQLite DB (520 saves, 65% NULL summary_json,
  // 30 legitimate empty-party saves, 15 opted-out accounts, 2 corrupt saves, NO idx_saves_updated_at).
  const seedDb = new AppDatabase(dbPath);
  const seedRaw = seedDb.getRawDb();
  const baseStorage = Array.from({ length: 120 }, (_, i) => {
    const pet = makeReadyPet(i % 2 === 0 ? 'huoxintu' : 'youyalu', 15 + (i % 40));
    pet.uid = `box_pet_${i}`;
    return pet;
  });
  const baseSaveTemplate = createFreshSave(0, '基准', 'M', '0001 源深镇', 'huoxintu', '31000001');
  baseSaveTemplate.storage = baseStorage;
  const heavyPartyPet = makeReadyPet('youyalu', 42);
  heavyPartyPet.uid = 'lead_legacy_pet';
  heavyPartyPet.isShiny = true;

  const totalRows = 520;
  const legacyNullUserIds = new Set();
  const emptyPartyUserIds = new Set();
  const optedOutUserIds = new Set();
  const corruptUserIds = new Set();
  const beforeSnapshots = new Map();

  const baseTs = Date.UTC(2026, 11, 24, 3, 0, 0);
  seedRaw.exec('BEGIN IMMEDIATE');
  const insUser = seedRaw.prepare(
    'INSERT INTO users (id, quwan_id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const insSave = seedRaw.prepare(`
    INSERT INTO saves (
      user_id, slot_index, version, player_name, server_name, map_id, starter_id,
      pearls, badge_count, updated_at, payload_json, summary_json, dual_write_gen, row_rev
    ) VALUES (?, 0, 1, ?, '0001 源深镇', ?, 'huoxintu', 500, ?, ?, ?, ?, 1, 1)
  `);
  const insPref = seedRaw.prepare(
    'INSERT INTO user_town_mirror_prefs (user_id, allow_town_mirror, updated_at) VALUES (?, 0, ?)',
  );

  for (let i = 1; i <= totalRows; i++) {
    const quwanId = String(31000000 + i);
    const updatedAt = new Date(baseTs - i * 60_000).toISOString();
    insUser.run(i, quwanId, `scale_u_${i}`, `旅人${i}`, 'hash', updatedAt);

    if (i <= 2) {
      // Corrupt JSON legacy rows (most recent timestamps so they always enter Top 240)
      corruptUserIds.add(i);
      const rawBad = '{bad_json';
      insSave.run(i, `坏档${i}`, 'shanbei', 0, updatedAt, rawBad, null);
      beforeSnapshots.set(i, { payload_json: rawBad, updated_at: updatedAt, version: 1, row_rev: 1 });
      continue;
    }

    if (i <= 17) {
      // 15 opted-out accounts
      optedOutUserIds.add(i);
      insPref.run(i, updatedAt);
    }

    const isEmptyParty = i > 17 && i <= 47; // 30 legitimate empty-party (!hasParty) rows in Top 240
    const isLegacyNull = !isEmptyParty && (i % 100) < 65; // ~65% legacy rows with summary_json IS NULL
    if (isEmptyParty) emptyPartyUserIds.add(i);
    if (isLegacyNull) legacyNullUserIds.add(i);

    const save = {
      ...baseSaveTemplate,
      playerName: isEmptyParty ? `空队${i}` : `旅人${i}`,
      quwanId,
      gender: i % 2 === 0 ? 'F' : 'M',
      equippedCostumeId: i % 3 === 0 ? 'cool_guy' : 'starter_cap',
      mapId: i % 2 === 0 ? 'shanbei' : 'yuanshen',
      badges: ['badge_1', 'badge_2'],
      followUid: isEmptyParty ? '' : heavyPartyPet.uid,
      party: isEmptyParty ? [] : [{ ...heavyPartyPet, uid: heavyPartyPet.uid }],
      updatedAt,
    };
    const payloadJson = JSON.stringify(save);
    let summaryJson = null;
    if (!isLegacyNull) {
      // Construct a valid SaveSummaryCacheEntry matching buildSaveSummaryCacheJson format
      const entry = {
        version: 1,
        updatedAt,
        deleteTag: `"seed_tag_${i}"`,
        gender: save.gender,
        equippedCostumeId: save.equippedCostumeId,
        ...(save.followUid ? { followUid: save.followUid } : {}),
        ...(save.party.length > 0
          ? {
              partyPreview: [
                {
                  uid: heavyPartyPet.uid,
                  speciesId: heavyPartyPet.speciesId,
                  level: heavyPartyPet.level,
                  isShiny: true,
                },
              ],
            }
          : {}),
      };
      summaryJson = JSON.stringify(entry);
    }
    insSave.run(i, save.playerName, save.mapId, save.badges.length, updatedAt, payloadJson, summaryJson);
    beforeSnapshots.set(i, { payload_json: payloadJson, updated_at: updatedAt, version: 1, row_rev: 1 });
  }
  seedRaw.exec('COMMIT');

  // Remove idx_saves_updated_at + leaderboard_scores to simulate upgrading from pre-fix DB
  seedRaw.exec('DROP INDEX IF EXISTS idx_saves_updated_at');
  seedRaw.exec('DELETE FROM leaderboard_scores');
  seedRaw.exec('DELETE FROM leaderboard_dirty');
  seedDb.close();

  const dbSizeMb = fs.statSync(dbPath).size / (1024 * 1024);
  assert.ok(dbSizeMb >= 18, `expected realistic multi-MB DB (>=18 MB), got ${dbSizeMb.toFixed(2)} MB`);

  // Re-open with AppDatabase -> migrates idx_saves_updated_at + backfills leaderboard_scores & summary_json
  const db = new AppDatabase(dbPath);
  t.after(() => db.close());
  const raw = db.getRawDb();

  // 1. Verify EXPLAIN QUERY PLAN for BOTH first-batch and cursor-continuation SQL uses covering index
  //    with zero temp B-tree & zero plain table scan (before & after ANALYZE)
  const mirrorSelectFrom = `
    SELECT
      s.user_id,
      s.slot_index,
      s.version,
      s.row_rev,
      u.quwan_id,
      s.player_name,
      s.map_id,
      s.badge_count,
      s.updated_at,
      s.summary_json,
      l.total_power AS lb_total_power,
      l.gender AS lb_gender,
      l.costume_id AS lb_costume_id
    FROM saves s
    CROSS JOIN users u ON u.id = s.user_id
    LEFT JOIN user_town_mirror_prefs p ON p.user_id = s.user_id
    LEFT JOIN leaderboard_scores l
      ON l.user_id = s.user_id AND l.slot_index = s.slot_index
  `;
  const firstBatchSql = `
    ${mirrorSelectFrom}
    WHERE +s.user_id > 0
      AND +s.slot_index IN (0, 1, 2)
      AND COALESCE(p.allow_town_mirror, 1) = 1
    ORDER BY s.updated_at DESC, s.user_id ASC, s.slot_index ASC
    LIMIT 144
  `;
  const cursorBatchSql = `
    ${mirrorSelectFrom}
    WHERE s.updated_at <= ?
      AND (
        +s.updated_at < ?
        OR (+s.updated_at = ? AND (+s.user_id > ? OR (+s.user_id = ? AND +s.slot_index > ?)))
      )
      AND +s.user_id > 0
      AND +s.slot_index IN (0, 1, 2)
      AND COALESCE(p.allow_town_mirror, 1) = 1
    ORDER BY s.updated_at DESC, s.user_id ASC, s.slot_index ASC
    LIMIT 144
  `;
  const cursorTs = new Date(baseTs - 144 * 60_000).toISOString();
  for (const phase of ['before_analyze', 'after_analyze']) {
    if (phase === 'after_analyze') raw.exec('ANALYZE');
    for (const [label, sql, params] of [
      ['first_batch', firstBatchSql, []],
      ['cursor_batch', cursorBatchSql, [cursorTs, cursorTs, cursorTs, 144, 144, 0]],
    ]) {
      const planDetails = raw
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all(...params)
        .map((r) => String(r.detail));
      assert.ok(
        planDetails.some((d) => d.includes('USING COVERING INDEX idx_saves_updated_at')),
        `[${phase}/${label}] expected COVERING INDEX idx_saves_updated_at, got: ${planDetails.join(' | ')}`,
      );
      assert.ok(
        !planDetails.some((d) => d.includes('USE TEMP B-TREE FOR ORDER BY')),
        `[${phase}/${label}] must NOT use TEMP B-TREE FOR ORDER BY: ${planDetails.join(' | ')}`,
      );
      assert.ok(
        !planDetails.some((d) => /^SCAN (saves|s)$/.test(d.trim())),
        `[${phase}/${label}] must NOT full-scan saves: ${planDetails.join(' | ')}`,
      );
    }
  }

  // 2. Verify all valid legacy NULL summary_json rows were backfilled while payload_json & updated_at stayed byte-identical
  const allAfterRows = raw
    .prepare('SELECT user_id, version, row_rev, updated_at, payload_json, summary_json FROM saves ORDER BY user_id ASC')
    .all();
  assert.equal(allAfterRows.length, totalRows);
  for (const row of allAfterRows) {
    const prev = beforeSnapshots.get(row.user_id);
    assert.ok(prev);
    assert.equal(row.payload_json, prev.payload_json, `payload_json mutated for user ${row.user_id}`);
    assert.equal(row.updated_at, prev.updated_at, `updated_at mutated for user ${row.user_id}`);
    assert.equal(row.version, prev.version, `version mutated for user ${row.user_id}`);
    assert.equal(row.row_rev, prev.row_rev, `row_rev mutated for user ${row.user_id}`);
    if (corruptUserIds.has(row.user_id)) {
      assert.equal(row.summary_json, null, 'corrupt JSON row must keep summary_json NULL');
    } else {
      assert.equal(typeof row.summary_json, 'string', `valid row ${row.user_id} must have summary_json populated`);
    }
  }

  // 3. Count exact SQL statements prepared during listTownMirrorCandidates(120):
  //    First call caches the 2 corrupt NULL rows; second call must execute ONLY 1 query (zero N+1 for empty party or corrupt rows!)
  const preparedSqls = [];
  const origPrepare = raw.prepare.bind(raw);
  raw.prepare = (sql) => {
    preparedSqls.push(String(sql));
    return origPrepare(sql);
  };
  try {
    const firstCandidates = db.listTownMirrorCandidates(120);
    assert.equal(firstCandidates.length, 120);
    // Only the 2 corrupt rows had summary_json IS NULL -> 0 N+1 queries for the 30 empty-party rows!
    const firstPayloadSelects = preparedSqls.filter((s) => s.includes('payload_json'));
    assert.equal(
      firstPayloadSelects.length,
      corruptUserIds.size,
      `expected only ${corruptUserIds.size} payload_json lookups for corrupt rows (0 for empty-party!), got ${firstPayloadSelects.length}`,
    );

    // Legacy NULL summary_json saves produce accurate mirrors with shiny follower + totalPower
    const sampleLegacyId = [...legacyNullUserIds].find((id) => id > 47 && id < 150);
    assert.ok(sampleLegacyId);
    const legacyMirror = firstCandidates.find((c) => c.userId === sampleLegacyId);
    assert.ok(legacyMirror, 'backfilled legacy save must appear as valid mirror candidate');
    assert.equal(legacyMirror.avatar.followerSpeciesId, 'youyalu');
    assert.equal(legacyMirror.avatar.followerShiny, true);
    assert.ok(legacyMirror.totalPower > 0);
    assert.equal(legacyMirror.lastActiveAt, beforeSnapshots.get(sampleLegacyId).updated_at);

    // Opted-out, empty-party, and corrupt users are strictly excluded
    for (const c of firstCandidates) {
      assert.ok(!optedOutUserIds.has(c.userId), `opted-out user ${c.userId} leaked into candidates`);
      assert.ok(!emptyPartyUserIds.has(c.userId), `empty-party user ${c.userId} leaked into candidates`);
      assert.ok(!corruptUserIds.has(c.userId), `corrupt user ${c.userId} leaked into candidates`);
    }

    // Second call: ZERO payload_json queries (corrupt rows hit in-memory mirrorNullSummaryCache!).
    // Because this fixture places 32 skipped rows (2 corrupt + 30 empty-party) ahead of 120 valid rows,
    // first batch (LIMIT 144) yields 112 valid and triggers exactly 1 cursor-continuation query (2 total, 0 payload_json).
    preparedSqls.length = 0;
    const t0 = performance.now();
    const secondCandidates = db.listTownMirrorCandidates(120);
    const elapsedMs = performance.now() - t0;
    assert.equal(secondCandidates.length, 120);
    assert.equal(
      preparedSqls.length,
      2,
      `32-skipped fixture must execute 1 slim batch + 1 cursor continuation (2 SQL queries), got ${preparedSqls.length}`,
    );
    assert.equal(preparedSqls.filter((s) => s.includes('payload_json')).length, 0);
    assert.ok(elapsedMs < 50, `steady-state listTownMirrorCandidates should be well under 50ms, got ${elapsedMs.toFixed(2)}ms`);

    // 4. Runtime summary_json NULL lazy backfill (e.g. post-mail/visit/mirror-reward credit without restart)
    const runtimeNullIds = firstCandidates.slice(0, 20).map((c) => c.userId);
    const nullStmt = origPrepare('UPDATE saves SET summary_json = NULL WHERE user_id = ? AND slot_index = 0');
    for (const uid of runtimeNullIds) {
      nullStmt.run(uid);
    }
    preparedSqls.length = 0;
    const afterRuntimeNull = db.listTownMirrorCandidates(120);
    assert.equal(afterRuntimeNull.length, 120);
    // Verify all 20 were lazily backfilled without mutating payload_json or updated_at
    const checkRowStmt = origPrepare('SELECT payload_json, updated_at, summary_json FROM saves WHERE user_id = ? AND slot_index = 0');
    for (const uid of runtimeNullIds) {
      const r = checkRowStmt.get(uid);
      const prev = beforeSnapshots.get(uid);
      assert.equal(typeof r.summary_json, 'string', `runtime NULL row ${uid} should be lazily backfilled`);
      assert.equal(r.payload_json, prev.payload_json, `runtime backfill must not touch payload_json for ${uid}`);
      assert.equal(r.updated_at, prev.updated_at, `runtime backfill must not touch updated_at for ${uid}`);
    }

    // Next call after lazy backfill executes only the 2 covering-index batch queries (0 payload_json reads)!
    preparedSqls.length = 0;
    const afterLazySteady = db.listTownMirrorCandidates(120);
    assert.equal(afterLazySteady.length, 120);
    assert.equal(preparedSqls.length, 2);
    assert.equal(preparedSqls.filter((s) => s.includes('payload_json')).length, 0);

    // 5. Repairing a previously corrupt row via SQL bumps row_rev -> invalidates mirrorNullSummaryCache automatically
    const repairedSave = {
      ...baseSaveTemplate,
      playerName: '修复回归',
      quwanId: String(31000000 + 1),
      party: [{ ...heavyPartyPet, uid: 'repaired_pet' }],
      followUid: 'repaired_pet',
      mapId: 'shanbei',
      updatedAt: beforeSnapshots.get(1).updated_at,
    };
    origPrepare('UPDATE saves SET player_name = ?, payload_json = ? WHERE user_id = 1 AND slot_index = 0').run(
      '修复回归',
      JSON.stringify(repairedSave),
    );
    const afterRepair = db.listTownMirrorCandidates(120);
    assert.ok(afterRepair.some((c) => c.userId === 1 && c.nickname === '修复回归'), 'repaired corrupt row must re-enter mirrors once row_rev increments');
  } finally {
    raw.prepare = origPrepare;
  }
});

test('town-mirrors cache TTL & instant sync: 5-minute bucket cache avoids redundant scans while privacy opt-out/opt-in and save updates reflect immediately', async (t) => {
  // Align virtual clock to exact 5-minute boundary (04:00:00Z)
  let time = Date.UTC(2026, 11, 24, 4, 0, 0);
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
      username: `ttl_u_${idx}`,
      password: 'password123',
      preferredQuwanId: String(72000000 + idx),
    });
    assert.equal(reg.ok, true);
    const session = app.db.createSession(reg.user.id);
    const req = async (route, body, methodOverride) => {
      const method = methodOverride ?? (body === undefined ? 'GET' : 'POST');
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
      assert.ok(res.status >= 200 && res.status < 300, `${method} ${route} -> ${res.status} ${JSON.stringify(out)}`);
      return out;
    };
    const created = await req('save/0/create', profile(name, starterId));
    return { id: reg.user.id, quwanId: reg.user.quwanId, nickname: name, request: req, save: created.save, version: created.version };
  };

  const viewer = await makeUser(1, '巡查员', 'youyalu');
  const peers = [];
  for (let i = 2; i <= 5; i++) {
    peers.push(await makeUser(i, `居民${i}`, 'huoxintu'));
  }

  let fullListCalls = 0;
  let singleUserCalls = 0;
  const origList = app.db.listTownMirrorCandidates.bind(app.db);
  const origSingle = app.db.getTownMirrorCandidateForUser.bind(app.db);
  app.db.listTownMirrorCandidates = (...args) => {
    fullListCalls += 1;
    return origList(...args);
  };
  app.db.getTownMirrorCandidateForUser = (...args) => {
    singleUserCalls += 1;
    return origSingle(...args);
  };

  // 1. Cold read loads full pool once
  const r0 = await viewer.request('world/mirrors?mapId=shanbei');
  assert.equal(r0.mirrors.length, 3);
  assert.equal(fullListCalls, 1);
  assert.equal(singleUserCalls, 0);

  // 2. Past old 90s TTL (at +120s and +295s, still inside same 5-minute bucket) -> pure cache hit (0 DB calls!)
  time += 120_000;
  const r120 = await viewer.request('world/mirrors?mapId=shanbei');
  assert.equal(r120.mirrors.length, 3);
  assert.equal(fullListCalls, 1);

  time += 175_000; // +295s
  const r295 = await viewer.request('world/mirrors?mapId=shanbei');
  assert.equal(r295.mirrors.length, 3);
  assert.equal(fullListCalls, 1);

  // 3. Privacy opt-out via HTTP takes effect immediately (0 DB queries, well within 5m cache)
  const targetMirror = r295.mirrors[0];
  const targetPeer = peers.find((p) => p.quwanId === targetMirror.quwanId);
  assert.ok(targetPeer);
  await targetPeer.request('settings/town-mirror', { allowTownMirror: false });
  const rAfterOptOut = await viewer.request('world/mirrors?mapId=shanbei');
  assert.ok(!rAfterOptOut.mirrors.some((m) => m.quwanId === targetPeer.quwanId), 'HTTP opt-out must apply immediately');
  assert.equal(fullListCalls, 1, 'HTTP opt-out must not trigger full pool rescan');
  assert.equal(singleUserCalls, 0);

  // 4. Privacy opt-in via HTTP refreshes ONLY that 1 user via PK lookup (never busts full pool cache)
  await targetPeer.request('settings/town-mirror', { allowTownMirror: true });
  const rAfterOptIn = await viewer.request('world/mirrors?mapId=shanbei');
  assert.ok(rAfterOptIn.mirrors.some((m) => m.quwanId === targetPeer.quwanId), 'HTTP opt-in must restore candidate immediately');
  assert.equal(fullListCalls, 1, 'HTTP opt-in must not bust full pool cache');
  assert.equal(singleUserCalls, 1);

  // 5. Direct DB privacy opt-out (bypassing HTTP) is still detected immediately via prefs revision
  const otherPeer = peers.find((p) => p.quwanId !== targetPeer.quwanId && rAfterOptIn.mirrors.some((m) => m.quwanId === p.quwanId));
  assert.ok(otherPeer);
  app.db.setUserAllowTownMirror(otherPeer.id, false);
  const rAfterDirectOptOut = await viewer.request('world/mirrors?mapId=shanbei');
  assert.ok(!rAfterDirectOptOut.mirrors.some((m) => m.quwanId === otherPeer.quwanId), 'direct DB opt-out must apply immediately');
  assert.equal(fullListCalls, 2);
  // Restore so remaining assertions have 4 opted-in peers
  await otherPeer.request('settings/town-mirror', { allowTownMirror: true });

  // 6. Updating a player's costume & nickname reflects immediately once offline without full pool rescan
  const beforeSingle = singleUserCalls;
  const beforeFull = fullListCalls;
  const updatedSave = {
    ...targetPeer.save,
    playerName: '换装达人',
    equippedCostumeId: 'cool_guy',
  };
  await targetPeer.request('save/0', { save: updatedSave, expectedVersion: targetPeer.version }, 'PUT');
  const rAfterStyle = await viewer.request('world/mirrors?mapId=shanbei');
  const styledMirror = rAfterStyle.mirrors.find((m) => m.quwanId === targetPeer.quwanId);
  assert.ok(styledMirror, 'updated peer should remain in mirrors');
  assert.equal(styledMirror.nickname, '换装达人');
  assert.equal(styledMirror.avatar.costumeId, 'cool_guy');
  assert.equal(fullListCalls, beforeFull, 'single-user appearance save must not bust full pool cache');
  assert.ok(singleUserCalls >= beforeSingle + 1);

  // 6b. Deleting a player's only save slot evicts them immediately without full pool rescan
  const targetSlots = await targetPeer.request('saves');
  const delTag = targetSlots.slots[0]?.deleteTag;
  assert.ok(typeof delTag === 'string' && delTag.length > 2);
  const delRes = await fetch(`${url}/api/save/0`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${app.db.createSession(targetPeer.id).token}`,
      'X-Page-Account': String(targetPeer.id),
      'If-Match': delTag,
    },
  });
  assert.equal(delRes.status, 200);
  const rAfterDelete = await viewer.request('world/mirrors?mapId=shanbei');
  assert.ok(
    !rAfterDelete.mirrors.some((m) => m.quwanId === targetPeer.quwanId),
    'deleted character must be evicted from mirrors immediately',
  );
  assert.equal(fullListCalls, beforeFull);

  // 7. Advancing across 5-minute bucket boundary (+300s) triggers exactly 1 bucket-aligned full refresh
  time = Date.UTC(2026, 11, 24, 4, 5, 0);
  const rNextBucket = await viewer.request('world/mirrors?mapId=shanbei');
  assert.equal(rNextBucket.mirrors.length, 3);
  assert.equal(fullListCalls, beforeFull + 1);
  // Subsequent request in the new bucket hits cache
  time += 60_000;
  await viewer.request('world/mirrors?mapId=shanbei');
  assert.equal(fullListCalls, beforeFull + 1);
});

test('town-mirrors R2 boundaries: authoritative buy-costume action refreshes mirror immediately, minimal stripped legacy save backfills via computeSaveCombatPower without throwing, 3-slot users do not starve LIMIT, and notifyPrivacyChanged(true) enforces dirtyUsers cap', async (t) => {
  // --- A. Minimal stripped legacy save (missing caughtSpecies/storage/ownedCostumes & no leaderboard_scores row) ---
  {
    const db = new AppDatabase(':memory:');
    t.after(() => db.close());
    const raw = db.getRawDb();
    const reg = db.createUser({
      username: 'minimal_legacy_u',
      password: 'Password123!',
      preferredQuwanId: '73000001',
    });
    assert.equal(reg.ok, true);
    const updatedAt = '2026-12-24T01:00:00.000Z';
    const minimalPayload = JSON.stringify({
      playerName: '极简老档',
      gender: 'F',
      party: [{ uid: 'min_pet_1', speciesId: 'huoxintu', level: 18 }],
    });
    raw
      .prepare(
        `INSERT INTO saves (
          user_id, slot_index, version, player_name, server_name, map_id, starter_id,
          pearls, badge_count, updated_at, payload_json, summary_json, dual_write_gen, row_rev
        ) VALUES (?, 0, 1, '极简老档', '0001 源深镇', 'shanbei', 'huoxintu', 0, 0, ?, ?, NULL, 1, 1)`,
      )
      .run(reg.user.id, updatedAt, minimalPayload);
    raw.prepare('DELETE FROM leaderboard_scores WHERE user_id = ?').run(reg.user.id);

    const candidates = db.listTownMirrorCandidates(20);
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].userId, reg.user.id);
    assert.equal(candidates[0].nickname, '极简老档');
    assert.equal(candidates[0].avatar.gender, 'F');
    assert.equal(candidates[0].avatar.followerSpeciesId, 'huoxintu');
    assert.ok(candidates[0].totalPower > 0, 'computeSaveCombatPower must produce positive CP on minimal legacy save');

    const afterRow = raw
      .prepare('SELECT payload_json, updated_at, summary_json FROM saves WHERE user_id = ? AND slot_index = 0')
      .get(reg.user.id);
    assert.equal(afterRow.payload_json, minimalPayload, 'minimal legacy backfill must not alter payload_json');
    assert.equal(afterRow.updated_at, updatedAt, 'minimal legacy backfill must not alter updated_at');
    assert.equal(typeof afterRow.summary_json, 'string', 'minimal legacy save must successfully backfill summary_json');
  }

  // --- B. Multi-slot active users (3 slots each) do not starve safeLimit due to safeLimit * 3 ---
  {
    const db = new AppDatabase(':memory:');
    t.after(() => db.close());
    const baseTs = Date.UTC(2026, 11, 24, 3, 0, 0);
    const totalUsers = 6;
    for (let u = 1; u <= totalUsers; u++) {
      const reg = db.createUser({
        username: `trislot_u_${u}`,
        password: 'Password123!',
        preferredQuwanId: String(74000000 + u),
      });
      assert.equal(reg.ok, true);
      for (const slot of [0, 1, 2]) {
        const s = createFreshSave(slot, `三槽${u}_${slot}`, 'M', '0001 源深镇', 'huoxintu', reg.user.quwanId);
        s.mapId = 'shanbei';
        s.party = [makeReadyPet('huoxintu', 20 + slot)];
        assert.equal(db.upsertSaveSlot(reg.user.id, slot, s).ok, true);
        // Assign strictly decreasing timestamps grouped by user so the first 4 users occupy the top 12 rows (4 * 3)
        const ts = new Date(baseTs - (u * 10 + slot) * 1000).toISOString();
        db.getRawDb()
          .prepare('UPDATE saves SET updated_at = ? WHERE user_id = ? AND slot_index = ?')
          .run(ts, reg.user.id, slot);
      }
    }
    const candidates = db.listTownMirrorCandidates(totalUsers);
    assert.equal(
      candidates.length,
      totalUsers,
      `3-slot active accounts must yield all ${totalUsers} distinct candidates under LIMIT safeLimit * 3`,
    );
  }

  // --- C. Authoritative action route (POST /api/actions/shop/buy-costume) updates cached mirror immediately ---
  {
    let time = Date.UTC(2026, 11, 24, 4, 0, 0);
    const app = createAppServer({
      dbPath: ':memory:',
      now: () => time,
      assetArchiveDir: null,
      heartbeatIntervalMs: 0,
      enforcePrivateSoloMaps: true,
    });
    const { url } = await app.listen(0, '127.0.0.1');
    t.after(() => app.close());

    const makeAuth = async (idx, name) => {
      const reg = app.db.createUser({
        username: `act_u_${idx}`,
        password: 'Password123!',
        preferredQuwanId: String(75000000 + idx),
      });
      assert.equal(reg.ok, true);
      const session = app.db.createSession(reg.user.id);
      const req = async (route, body, methodOverride) => {
        const method = methodOverride ?? (body === undefined ? 'GET' : 'POST');
        const res = await fetch(`${url}/api/${route}`, {
          method,
          headers: {
            Authorization: `Bearer ${session.token}`,
            'X-Page-Account': String(reg.user.id),
            'Content-Type': 'application/json',
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        return { status: res.status, data: await res.json() };
      };
      const created = await req('save/0/create', profile(name, 'huoxintu'));
      assert.equal(created.status, 201);
      return { id: reg.user.id, quwanId: reg.user.quwanId, req, save: created.data.save, version: created.data.version };
    };

    const viewer = await makeAuth(1, '观察者');
    const shopper = await makeAuth(2, '新装玩家');
    // Give shopper enough pearls to buy 'ice_penguin' (19,500 pearls)
    const funded = await shopper.req(
      'save/0',
      { save: { ...shopper.save, pearls: 50000 }, expectedVersion: shopper.version },
      'PUT',
    );
    assert.equal(funded.status, 200);
    shopper.version = funded.data.version;

    let fullCalls = 0;
    let singleCalls = 0;
    const origList = app.db.listTownMirrorCandidates.bind(app.db);
    const origSingle = app.db.getTownMirrorCandidateForUser.bind(app.db);
    app.db.listTownMirrorCandidates = (...args) => {
      fullCalls += 1;
      return origList(...args);
    };
    app.db.getTownMirrorCandidateForUser = (...args) => {
      singleCalls += 1;
      return origSingle(...args);
    };

    // Warm 5-minute mirror cache -> shopper initially wears starter_cap
    const beforeBuy = await viewer.req('world/mirrors?mapId=shanbei');
    assert.equal(beforeBuy.status, 200);
    assert.equal(beforeBuy.data.mirrors.length, 1);
    assert.equal(beforeBuy.data.mirrors[0].avatar.costumeId, 'starter_cap');
    assert.equal(fullCalls, 1);
    assert.equal(singleCalls, 0);

    // Shopper buys & auto-equips 'ice_penguin' via authoritative action route ONLY (no PUT /api/save/0!)
    time += 10_000;
    const bought = await shopper.req('actions/shop/buy-costume', {
      slotIndex: 0,
      expectedVersion: shopper.version,
      costumeId: 'ice_penguin',
      currency: 'pearls',
    });
    assert.equal(bought.status, 200, `buy-costume failed: ${JSON.stringify(bought.data)}`);

    // Viewer immediately sees 'ice_penguin' within the same 5-minute bucket without busting full cache
    const afterBuy = await viewer.req('world/mirrors?mapId=shanbei');
    assert.equal(afterBuy.status, 200);
    assert.equal(afterBuy.data.mirrors.length, 1);
    assert.equal(afterBuy.data.mirrors[0].avatar.costumeId, 'ice_penguin');
    assert.equal(fullCalls, 1, 'buy-costume must refresh only that user via PK lookup, not bust full pool');
    assert.equal(singleCalls, 1);

    // Failed 409 action (duplicate purchase) must NOT mark user dirty or trigger extra PK lookup
    const dupBuy = await shopper.req('actions/shop/buy-costume', {
      slotIndex: 0,
      expectedVersion: bought.data.version,
      costumeId: 'ice_penguin',
      currency: 'pearls',
    });
    assert.equal(dupBuy.status, 409);
    await viewer.req('world/mirrors?mapId=shanbei');
    assert.equal(fullCalls, 1);
    assert.equal(singleCalls, 1, '4xx action must not mark dirtyUsers');
  }

  // --- D. TownMirrorPool.notifyPrivacyChanged(userId, true) enforces MAX_TRACKED_DIRTY_USERS cap ---
  {
    let fullCalls = 0;
    let singleCalls = 0;
    const pool = new TownMirrorPool({
      db: {
        listTownMirrorCandidates: () => {
          fullCalls += 1;
          return [
            {
              userId: 2,
              quwanId: '76000002',
              nickname: '上限测试',
              mapId: 'shanbei',
              avatar: { gender: 'M', costumeId: 'starter_cap', followerSpeciesId: 'huoxintu', followerShiny: false },
              lastActiveAt: '2026-12-24T04:00:00.000Z',
              totalPower: 500,
              badgeCount: 1,
            },
          ];
        },
        getTownMirrorCandidateForUser: () => {
          singleCalls += 1;
          return null;
        },
      },
      now: () => Date.UTC(2026, 11, 24, 4, 0, 0),
    });

    // Warm pool
    pool.sampleForMap({ mapId: 'shanbei', viewerUserId: 1, onlineUserIds: new Set(), onlineCountInMap: 1 });
    assert.equal(fullCalls, 1);

    // 512 opt-in notifications hit MAX_TRACKED_DIRTY_USERS -> must invalidate() so next read does a full refresh
    for (let uid = 100; uid < 100 + 512; uid++) {
      pool.notifyPrivacyChanged(uid, true);
    }
    pool.sampleForMap({ mapId: 'shanbei', viewerUserId: 1, onlineUserIds: new Set(), onlineCountInMap: 1 });
    assert.equal(fullCalls, 2, 'reaching MAX_TRACKED_DIRTY_USERS via notifyPrivacyChanged(true) must trigger invalidate()');
    assert.equal(singleCalls, 0);
  }
});

function buildSummaryFixtureJson({
  userId,
  slotIndex = 0,
  updatedAt,
  playerName,
  gender = 'M',
  costumeId = 'starter_cap',
  pet = null,
  totalPower = 1200,
  badgeCount = 3,
}) {
  const hasPet = Boolean(pet);
  return JSON.stringify({
    schemaVersion: 2,
    cpFormulaVersion: 1,
    version: 1,
    updatedAt,
    deleteTag: `"fix_${userId}_${slotIndex}"`,
    gender,
    equippedCostumeId: costumeId,
    ...(hasPet ? { followUid: pet.uid } : {}),
    ...(hasPet
      ? {
          partyPreview: [
            {
              uid: pet.uid,
              speciesId: pet.speciesId,
              level: pet.level,
              ...(pet.isShiny ? { isShiny: true } : {}),
            },
          ],
        }
      : {}),
    trainer: {
      playerName,
      gender,
      costumeId,
      starterId: 'huoxintu',
      followerSpeciesId: hasPet ? pet.speciesId : null,
      followerShiny: hasPet ? Boolean(pet.isShiny) : false,
      badgeCount,
      caughtCount: hasPet ? 12 : 0,
      totalPower: hasPet ? totalPower : 0,
      highestLevel: hasPet ? pet.level : 0,
      dreamTowerFloor: 0,
      honorLevel: 1,
      honorPoints: 0,
      serverName: '0001 源深镇',
      partyPreview: hasPet
        ? [
            {
              speciesId: pet.speciesId,
              nickname: '火心兔',
              level: pet.level,
              crownGrade: 3,
              isShiny: Boolean(pet.isShiny),
            },
          ]
        : [],
    },
  });
}

function spyMirrorSqlScans(rawDb, fn) {
  let sqlExecCount = 0;
  let scannedRows = 0;
  const preparedSqls = [];
  const origPrepare = rawDb.prepare.bind(rawDb);
  rawDb.prepare = (sql) => {
    const sqlStr = String(sql);
    preparedSqls.push(sqlStr);
    const stmt = origPrepare(sql);
    const origAll = stmt.all.bind(stmt);
    stmt.all = (...args) => {
      const res = origAll(...args);
      if (sqlStr.includes('FROM saves s')) {
        sqlExecCount += 1;
        scannedRows += res.length;
      }
      return res;
    };
    return stmt;
  };
  try {
    const result = fn();
    return { result, sqlExecCount, scannedRows, preparedSqls };
  } finally {
    rawDb.prepare = origPrepare;
  }
}

test('town-mirrors slim scan: normal single-slot 520-row DB collects 120 candidates in 1 SQL query scanning 144 rows (>55% reduction vs 360)', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-mirror-slim-'));
  const dbPath = path.join(dir, 'slim520.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const db = new AppDatabase(dbPath);
  t.after(() => db.close());
  const raw = db.getRawDb();
  const leadPet = makeReadyPet('huoxintu', 30);
  leadPet.uid = 'slim_lead_pet';
  const baseTs = Date.UTC(2026, 11, 28, 4, 0, 0);

  raw.exec('BEGIN IMMEDIATE');
  const insU = raw.prepare(
    'INSERT INTO users (id, quwan_id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const insS = raw.prepare(`
    INSERT INTO saves (
      user_id, slot_index, version, player_name, server_name, map_id, starter_id,
      pearls, badge_count, updated_at, payload_json, summary_json, dual_write_gen, row_rev
    ) VALUES (?, 0, 1, ?, '0001 源深镇', 'shanbei', 'huoxintu', 500, 4, ?, ?, ?, 1, 1)
  `);
  const insL = raw.prepare(`
    INSERT INTO leaderboard_scores (
      user_id, slot_index, save_version, quwan_id, nickname, gender, costume_id, starter_id,
      badge_count, caught_count, total_power, dream_tower_floor, honor_points, honor_level, updated_at
    ) VALUES (?, 0, 1, ?, ?, 'M', 'starter_cap', 'huoxintu', 4, 10, 1500, 0, 0, 1, ?)
  `);
  for (let i = 1; i <= 520; i++) {
    const qid = String(81000000 + i);
    const ts = new Date(baseTs - i * 60_000).toISOString();
    const name = `正常玩家${i}`;
    insU.run(i, qid, `slim_u_${i}`, name, 'hash', ts);
    const payload = JSON.stringify({ playerName: name, gender: 'M', party: [leadPet], followUid: leadPet.uid });
    const summary = buildSummaryFixtureJson({ userId: i, updatedAt: ts, playerName: name, pet: leadPet, totalPower: 1500 });
    insS.run(i, name, ts, payload, summary);
    insL.run(i, qid, name, ts);
  }
  raw.exec('COMMIT');
  raw.exec('ANALYZE');

  const { result, sqlExecCount, scannedRows, preparedSqls } = spyMirrorSqlScans(raw, () =>
    db.listTownMirrorCandidates(120),
  );
  assert.equal(result.length, 120);
  assert.equal(sqlExecCount, 1, `normal single-slot DB must finish in 1 SQL query, got ${sqlExecCount}`);
  assert.equal(preparedSqls.length, 1, `must prepare only 1 statement when cursor continuation is unneeded, got ${preparedSqls.length}`);
  assert.equal(scannedRows, 144, `first batch must scan 144 rows (vs legacy 360), got ${scannedRows}`);
  assert.deepEqual(
    result.map((c) => c.userId),
    Array.from({ length: 120 }, (_, idx) => idx + 1),
    'must preserve exact updated_at DESC order with zero duplicates',
  );
});

test('town-mirrors adversarial #1: multi-slot users with identical updated_at spanning batch 1/2 cursor boundary produce zero duplicates, zero skipped users, zero infinite loops, and keep covering-index plan after ANALYZE', (t) => {
  const db = new AppDatabase(':memory:');
  t.after(() => db.close());
  const raw = db.getRawDb();
  const leadPet = makeReadyPet('youyalu', 40);
  leadPet.uid = 'same_ts_pet';

  const SAME_TS = '2026-12-28T04:00:00.000Z';
  const OLDER_TS_BASE = Date.UTC(2026, 11, 28, 3, 59, 0);

  raw.exec('BEGIN IMMEDIATE');
  const insU = raw.prepare(
    'INSERT INTO users (id, quwan_id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const insS = raw.prepare(`
    INSERT INTO saves (
      user_id, slot_index, version, player_name, server_name, map_id, starter_id,
      pearls, badge_count, updated_at, payload_json, summary_json, dual_write_gen, row_rev
    ) VALUES (?, ?, 1, ?, '0001 源深镇', 'shanbei', 'youyalu', 300, 3, ?, ?, ?, 1, 1)
  `);

  // User 1 has 2 slots at SAME_TS (rows 1..2).
  // Users 2..80 each have 3 slots at SAME_TS (rows 3..239).
  // Thus row 144 is (SAME_TS, user 49, slot 0) and row 145 is (SAME_TS, user 49, slot 1) —
  // splitting user 49 right across the Batch 1 / Batch 2 cursor boundary at the EXACT same timestamp!
  // Users 81..160 have 1 slot each at strictly decreasing older timestamps.
  for (let u = 1; u <= 160; u++) {
    const qid = String(82000000 + u);
    const ts = u <= 80 ? SAME_TS : new Date(OLDER_TS_BASE - (u - 80) * 1000).toISOString();
    insU.run(u, qid, `same_ts_u_${u}`, `同秒${u}`, 'hash', ts);
    const slots = u === 1 ? [0, 1] : u <= 80 ? [0, 1, 2] : [0];
    for (const slot of slots) {
      const name = `同秒${u}_槽${slot}`;
      const payload = JSON.stringify({ playerName: name, gender: 'F', party: [leadPet], followUid: leadPet.uid });
      const summary = buildSummaryFixtureJson({
        userId: u,
        slotIndex: slot,
        updatedAt: ts,
        playerName: name,
        gender: 'F',
        pet: leadPet,
      });
      insS.run(u, slot, name, ts, payload, summary);
    }
  }
  raw.exec('COMMIT');
  raw.exec('ANALYZE');

  // Verify cursor SQL keeps covering index plan even with heavy duplicate timestamps after ANALYZE
  const cursorPlan = raw
    .prepare(
      `EXPLAIN QUERY PLAN
       SELECT s.user_id, s.slot_index, s.version, s.row_rev, u.quwan_id, s.player_name, s.map_id,
              s.badge_count, s.updated_at, s.summary_json,
              l.total_power AS lb_total_power, l.gender AS lb_gender, l.costume_id AS lb_costume_id
       FROM saves s
       CROSS JOIN users u ON u.id = s.user_id
       LEFT JOIN user_town_mirror_prefs p ON p.user_id = s.user_id
       LEFT JOIN leaderboard_scores l ON l.user_id = s.user_id AND l.slot_index = s.slot_index
       WHERE s.updated_at <= ?
         AND (+s.updated_at < ? OR (+s.updated_at = ? AND (+s.user_id > ? OR (+s.user_id = ? AND +s.slot_index > ?))))
         AND +s.user_id > 0 AND +s.slot_index IN (0, 1, 2) AND COALESCE(p.allow_town_mirror, 1) = 1
       ORDER BY s.updated_at DESC, s.user_id ASC, s.slot_index ASC
       LIMIT 144`,
    )
    .all(SAME_TS, SAME_TS, SAME_TS, 49, 49, 0)
    .map((r) => String(r.detail));
  assert.ok(cursorPlan.some((d) => d.includes('USING COVERING INDEX idx_saves_updated_at')));
  assert.ok(!cursorPlan.some((d) => d.includes('USE TEMP B-TREE')));
  assert.ok(!cursorPlan.some((d) => /^SCAN (saves|s)$/.test(d.trim())));

  const { result, sqlExecCount, scannedRows } = spyMirrorSqlScans(raw, () =>
    db.listTownMirrorCandidates(120),
  );

  assert.equal(result.length, 120, 'must collect full 120 distinct users across same-timestamp multi-slot boundary');
  assert.ok(sqlExecCount >= 2, `expected cursor continuation (>=2 queries), got ${sqlExecCount}`);
  assert.ok(scannedRows <= 360, `total scanned rows must not exceed safeLimit*3 (360), got ${scannedRows}`);

  const ids = result.map((c) => c.userId);
  assert.equal(new Set(ids).size, 120, 'zero duplicate user_id allowed');
  assert.deepEqual(
    ids,
    Array.from({ length: 120 }, (_, idx) => idx + 1),
    'must match exact unpaginated (updated_at DESC, user_id ASC, slot_index ASC) order with zero skipped boundary users',
  );
  // Boundary user 49 must keep its earliest slot (slot 0) from Batch 1, not be overwritten by slot 1/2 in Batch 2
  const user49 = result.find((c) => c.userId === 49);
  assert.equal(user49?.nickname, '同秒49_槽0');
  const user50 = result.find((c) => c.userId === 50);
  assert.equal(user50?.nickname, '同秒50_槽0');
});

test('town-mirrors adversarial #2: front-heavy filtering (top 150 opted-out, top 150 empty-party, and mixed) auto-continues cursor to fill safeLimit with zero privacy or empty-party leaks', (t) => {
  const leadPet = makeReadyPet('boboxiong', 35);
  leadPet.uid = 'filter_lead_pet';

  const runScenario = (mode) => {
    const db = new AppDatabase(':memory:');
    t.after(() => db.close());
    const raw = db.getRawDb();
    const baseTs = Date.UTC(2026, 11, 28, 5, 0, 0);

    raw.exec('BEGIN IMMEDIATE');
    const insU = raw.prepare(
      'INSERT INTO users (id, quwan_id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const insS = raw.prepare(`
      INSERT INTO saves (
        user_id, slot_index, version, player_name, server_name, map_id, starter_id,
        pearls, badge_count, updated_at, payload_json, summary_json, dual_write_gen, row_rev
      ) VALUES (?, 0, 1, ?, '0001 源深镇', 'shanbei', 'boboxiong', 100, 2, ?, ?, ?, 1, 1)
    `);
    const insP = raw.prepare(
      'INSERT INTO user_town_mirror_prefs (user_id, allow_town_mirror, updated_at) VALUES (?, 0, ?)',
    );

    const blockedIds = new Set();
    for (let i = 1; i <= 300; i++) {
      const qid = String(83000000 + i);
      const ts = new Date(baseTs - i * 1000).toISOString();
      const isOptedOut = (mode === 'all_opt_out' && i <= 150) || (mode === 'mixed' && i <= 75);
      const isEmptyParty = (mode === 'all_empty' && i <= 150) || (mode === 'mixed' && i > 75 && i <= 150);
      if (isOptedOut || isEmptyParty) blockedIds.add(i);

      const name = `过滤_${mode}_${i}`;
      insU.run(i, qid, `flt_${mode}_${i}`, name, 'hash', ts);
      if (isOptedOut) insP.run(i, ts);

      const pet = isEmptyParty ? null : leadPet;
      const payload = JSON.stringify({
        playerName: name,
        gender: 'M',
        party: pet ? [pet] : [],
        followUid: pet ? pet.uid : '',
      });
      const summary = buildSummaryFixtureJson({ userId: i, updatedAt: ts, playerName: name, pet });
      insS.run(i, name, ts, payload, summary);
    }
    raw.exec('COMMIT');

    const { result, sqlExecCount, scannedRows } = spyMirrorSqlScans(raw, () =>
      db.listTownMirrorCandidates(120),
    );
    assert.equal(result.length, 120, `[${mode}] must fill full 120 valid candidates without truncating`);
    assert.equal(new Set(result.map((c) => c.userId)).size, 120, `[${mode}] zero duplicate users`);
    for (const c of result) {
      assert.ok(!blockedIds.has(c.userId), `[${mode}] blocked user ${c.userId} leaked into candidates`);
      assert.ok(c.userId >= 151 && c.userId <= 270, `[${mode}] expected valid user 151..270, got ${c.userId}`);
    }
    if (mode === 'all_empty' || mode === 'mixed') {
      assert.ok(sqlExecCount >= 2, `[${mode}] expected cursor continuation (>=2 queries), got ${sqlExecCount}`);
    } else {
      assert.equal(sqlExecCount, 1, `[${mode}] SQL WHERE filters allow_town_mirror=0 in 1 query`);
    }
    assert.ok(scannedRows <= 360, `[${mode}] scanned rows must stay within maxScanRows (360), got ${scannedRows}`);
  };

  runScenario('all_opt_out');
  runScenario('all_empty');
  runScenario('mixed');
});

test('town-mirrors adversarial #3: legacy missing/minimal/corrupt summary_json rows across BOTH batch 1 and cursor batch 2 backfill cleanly without throwing or mutating payload_json/updated_at', (t) => {
  const db = new AppDatabase(':memory:');
  t.after(() => db.close());
  const raw = db.getRawDb();
  const baseTs = Date.UTC(2026, 11, 28, 6, 0, 0);

  raw.exec('BEGIN IMMEDIATE');
  const insU = raw.prepare(
    'INSERT INTO users (id, quwan_id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const insS = raw.prepare(`
    INSERT INTO saves (
      user_id, slot_index, version, player_name, server_name, map_id, starter_id,
      pearls, badge_count, updated_at, payload_json, summary_json, dual_write_gen, row_rev
    ) VALUES (?, 0, 1, ?, '0001 源深镇', 'shanbei', 'huoxintu', 0, 1, ?, ?, ?, 1, 1)
  `);

  const beforeMap = new Map();
  const minimalLegacyIds = new Set([10, 160]); // 10 is in Batch 1; 160 is in Batch 2!
  const corruptIds = new Set([11, 161]); // 11 is in Batch 1; 161 is in Batch 2!
  const validPet = makeReadyPet('huoxintu', 25);
  validPet.uid = 'legacy_xbatch_pet';

  // Rows 1..9 & 12..149: empty-party (so Batch 1 LIMIT 144 yields only user 10 -> forces Batch 2 cursor continuation!)
  // Rows 150..280: valid rows including minimal legacy user 160 and corrupt user 161.
  for (let i = 1; i <= 280; i++) {
    const qid = String(84000000 + i);
    const ts = new Date(baseTs - i * 1000).toISOString();
    insU.run(i, qid, `leg_x_${i}`, `跨批${i}`, 'hash', ts);

    if (corruptIds.has(i)) {
      const badJson = '{corrupt_legacy';
      insS.run(i, `坏档${i}`, ts, badJson, null);
      beforeMap.set(i, { payload_json: badJson, updated_at: ts, version: 1, row_rev: 1 });
      continue;
    }

    if (minimalLegacyIds.has(i)) {
      const minPayload = JSON.stringify({
        playerName: `残缺老档${i}`,
        gender: 'F',
        party: [{ uid: `min_${i}`, speciesId: 'huoxintu', level: 22 }],
      });
      insS.run(i, `残缺老档${i}`, ts, minPayload, null);
      beforeMap.set(i, { payload_json: minPayload, updated_at: ts, version: 1, row_rev: 1 });
      continue;
    }

    const isEmpty = i <= 149;
    const pet = isEmpty ? null : validPet;
    const payload = JSON.stringify({
      playerName: `跨批${i}`,
      gender: 'M',
      party: pet ? [pet] : [],
      followUid: pet ? pet.uid : '',
    });
    const summary = buildSummaryFixtureJson({ userId: i, updatedAt: ts, playerName: `跨批${i}`, pet });
    insS.run(i, `跨批${i}`, ts, payload, summary);
    beforeMap.set(i, { payload_json: payload, updated_at: ts, version: 1, row_rev: 1 });
  }
  raw.exec('COMMIT');
  // Ensure leaderboard_scores is empty so computeSaveCombatPower fallback executes for minimal legacy saves in both batches
  raw.exec('DELETE FROM leaderboard_scores');

  const firstRun = spyMirrorSqlScans(raw, () => db.listTownMirrorCandidates(120));
  assert.equal(firstRun.result.length, 120);
  assert.ok(firstRun.sqlExecCount >= 2, 'must exercise cursor continuation into batch 2');

  for (const id of minimalLegacyIds) {
    const found = firstRun.result.find((c) => c.userId === id);
    assert.ok(found, `minimal legacy user ${id} must appear in candidates`);
    assert.equal(found.avatar.gender, 'F');
    assert.equal(found.avatar.followerSpeciesId, 'huoxintu');
    assert.ok(found.totalPower > 0, `minimal legacy user ${id} must compute positive CP`);

    const row = raw
      .prepare('SELECT payload_json, updated_at, version, row_rev, summary_json FROM saves WHERE user_id = ? AND slot_index = 0')
      .get(id);
    const before = beforeMap.get(id);
    assert.equal(row.payload_json, before.payload_json, `user ${id} payload_json must remain untouched`);
    assert.equal(row.updated_at, before.updated_at, `user ${id} updated_at must remain untouched`);
    assert.equal(row.version, before.version);
    assert.equal(row.row_rev, before.row_rev);
    assert.equal(typeof row.summary_json, 'string', `user ${id} summary_json must be lazily backfilled`);
  }

  for (const id of corruptIds) {
    assert.ok(!firstRun.result.some((c) => c.userId === id), `corrupt user ${id} must not leak`);
    const row = raw
      .prepare('SELECT payload_json, updated_at, summary_json FROM saves WHERE user_id = ? AND slot_index = 0')
      .get(id);
    const before = beforeMap.get(id);
    assert.equal(row.payload_json, before.payload_json);
    assert.equal(row.updated_at, before.updated_at);
    assert.equal(row.summary_json, null);
  }

  // Second call must hit backfilled summary_json + mirrorNullSummaryCache -> ZERO payload_json queries across both batches
  const secondRun = spyMirrorSqlScans(raw, () => db.listTownMirrorCandidates(120));
  assert.equal(secondRun.result.length, 120);
  assert.equal(
    secondRun.preparedSqls.filter((s) => s.includes('payload_json')).length,
    0,
    'steady-state cross-batch call must execute zero payload_json fallback queries',
  );
});

test('town-mirrors adversarial #4: extreme & boundary limits (0, -5, 1, total < safeLimit, total === firstBatchLimit, empty DB, all-empty candidates) exit cleanly with zero infinite loops', (t) => {
  const leadPet = makeReadyPet('huoxintu', 20);
  leadPet.uid = 'edge_pet';

  const seedRows = (db, total, emptyCount = 0) => {
    const raw = db.getRawDb();
    const baseTs = Date.UTC(2026, 11, 28, 7, 0, 0);
    raw.exec('BEGIN IMMEDIATE');
    const insU = raw.prepare(
      'INSERT INTO users (id, quwan_id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const insS = raw.prepare(`
      INSERT INTO saves (
        user_id, slot_index, version, player_name, server_name, map_id, starter_id,
        pearls, badge_count, updated_at, payload_json, summary_json, dual_write_gen, row_rev
      ) VALUES (?, 0, 1, ?, '0001 源深镇', 'shanbei', 'huoxintu', 0, 1, ?, ?, ?, 1, 1)
    `);
    for (let i = 1; i <= total; i++) {
      const qid = String(85000000 + i);
      const ts = new Date(baseTs - i * 1000).toISOString();
      const pet = i <= emptyCount ? null : leadPet;
      const name = `边界${i}`;
      insU.run(i, qid, `edge_u_${i}`, name, 'hash', ts);
      const payload = JSON.stringify({ playerName: name, gender: 'M', party: pet ? [pet] : [], followUid: pet ? pet.uid : '' });
      const summary = buildSummaryFixtureJson({ userId: i, updatedAt: ts, playerName: name, pet });
      insS.run(i, name, ts, payload, summary);
    }
    raw.exec('COMMIT');
  };

  // 1. Empty DB
  {
    const db = new AppDatabase(':memory:');
    t.after(() => db.close());
    assert.deepEqual(db.listTownMirrorCandidates(120), []);
    assert.deepEqual(db.listTownMirrorCandidates(1), []);
    assert.deepEqual(db.listTownMirrorCandidates(0), []);
  }

  // 2. safeLimit = 0 / negative -> returns [] with ZERO SQL queries; safeLimit = 1 -> skips leading empty row cleanly
  {
    const db = new AppDatabase(':memory:');
    t.after(() => db.close());
    seedRows(db, 10, 1); // row 1 empty, rows 2..10 valid
    const raw = db.getRawDb();

    const zeroRun = spyMirrorSqlScans(raw, () => db.listTownMirrorCandidates(0));
    assert.deepEqual(zeroRun.result, []);
    assert.equal(zeroRun.sqlExecCount, 0, 'limit=0 must return [] without querying SQLite');

    const negRun = spyMirrorSqlScans(raw, () => db.listTownMirrorCandidates(-5));
    assert.deepEqual(negRun.result, []);
    assert.equal(negRun.sqlExecCount, 0, 'negative limit must return [] without querying SQLite');

    const oneRun = spyMirrorSqlScans(raw, () => db.listTownMirrorCandidates(1));
    assert.equal(oneRun.result.length, 1);
    assert.equal(oneRun.result[0].userId, 2);
    assert.equal(oneRun.sqlExecCount, 1);

    // Total rows (10) < safeLimit (120) -> returns all 9 valid in 1 query without continuation
    const smallRun = spyMirrorSqlScans(raw, () => db.listTownMirrorCandidates(120));
    assert.equal(smallRun.result.length, 9);
    assert.equal(smallRun.sqlExecCount, 1);
  }

  // 3. Total rows === firstBatchLimit (144): all valid -> 1 query; mixed (30 empty + 114 valid) -> exits cleanly on empty 2nd batch; all 144 empty -> [] cleanly
  for (const [label, emptyCount, expectedValid, expectedSql] of [
    ['exact144_all_valid', 0, 120, 1],
    ['exact144_partial_valid', 30, 114, 2],
    ['exact144_no_valid', 144, 0, 2],
  ]) {
    const db = new AppDatabase(':memory:');
    t.after(() => db.close());
    seedRows(db, 144, emptyCount);
    const run = spyMirrorSqlScans(db.getRawDb(), () => db.listTownMirrorCandidates(120));
    assert.equal(run.result.length, expectedValid, `[${label}] unexpected candidate count`);
    assert.equal(run.sqlExecCount, expectedSql, `[${label}] unexpected SQL batch count`);
    assert.equal(run.scannedRows, 144, `[${label}] must scan exactly 144 rows without re-scanning`);
  }
});

test('town-mirrors adversarial #5: real file SQLite enforces PRAGMA cache_size=-8000 & temp_store=MEMORY (2) and survives interleaved WAL multi-connection read/write without lock errors', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-mirror-pragma-'));
  const dbPath = path.join(dir, 'pragma-wal.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  // Check :memory: DB PRAGMAs too
  const memDb = new AppDatabase(':memory:');
  t.after(() => memDb.close());
  assert.equal(memDb.getRawDb().prepare('PRAGMA cache_size').get().cache_size, -8000);
  assert.equal(memDb.getRawDb().prepare('PRAGMA temp_store').get().temp_store, 2);

  // Check real file-backed DB PRAGMAs
  const db1 = new AppDatabase(dbPath);
  t.after(() => db1.close());
  const raw1 = db1.getRawDb();
  assert.equal(raw1.prepare('PRAGMA cache_size').get().cache_size, -8000);
  assert.equal(raw1.prepare('PRAGMA temp_store').get().temp_store, 2);
  assert.equal(String(raw1.prepare('PRAGMA journal_mode').get().journal_mode).toLowerCase(), 'wal');
  assert.equal(raw1.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);

  // Seed 40 users on connection 1
  const createdUsers = [];
  for (let i = 1; i <= 40; i++) {
    const reg = db1.createUser({
      username: `wal_u_${i}`,
      password: 'Password123!',
      preferredQuwanId: String(86000000 + i),
    });
    assert.equal(reg.ok, true);
    const save = createFreshSave(0, `并发${i}`, 'M', '0001 源深镇', 'huoxintu', reg.user.quwanId);
    save.party = [makeReadyPet('huoxintu', 25)];
    assert.equal(db1.upsertSaveSlot(reg.user.id, 0, save).ok, true);
    createdUsers.push({ id: reg.user.id, quwanId: reg.user.quwanId, save });
  }

  // Open second connection on the same WAL file and verify PRAGMAs + interleaved writes/reads
  const db2 = new AppDatabase(dbPath);
  t.after(() => db2.close());
  const raw2 = db2.getRawDb();
  assert.equal(raw2.prepare('PRAGMA cache_size').get().cache_size, -8000);
  assert.equal(raw2.prepare('PRAGMA temp_store').get().temp_store, 2);

  for (let round = 0; round < 15; round++) {
    const target = createdUsers[round];
    const updated = { ...target.save, playerName: `并发改名${round}`, pearls: 1000 + round };
    const up = db2.upsertSaveSlot(target.id, 0, updated, 1);
    assert.equal(up.ok, true);
    if (round % 3 === 0) {
      db2.setUserAllowTownMirror(target.id, false);
    }
    const candidates = db1.listTownMirrorCandidates(120);
    assert.ok(candidates.length > 0);
    if (round % 3 === 0) {
      assert.ok(
        !candidates.some((c) => c.userId === target.id),
        `WAL concurrent opt-out for user ${target.id} must be immediately visible to reader`,
      );
    } else {
      const updatedCandidate = candidates.find((c) => c.userId === target.id);
      assert.equal(updatedCandidate?.nickname, `并发改名${round}`);
    }
  }
});
