import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import {
  buildAiPublicView,
  choosePvpAiAction,
  selectBotDifficultyForRating,
} from '../../../server/pvp/aiPolicy.ts';
import {
  createSeededRng,
  createSideState,
  validatePlayerAction,
} from '../../../server/pvp/battleResolver.ts';
import {
  FALLBACK_BOT_NICKNAME,
  generateMirrorBotRoster,
} from '../../../server/pvp/mirrorRoster.ts';
import {
  PVP_BOT_OFFER_DELAY_MS,
  PvpRoomManager,
  createVirtualScheduler,
} from '../../../server/pvp/roomManager.ts';
import {
  PVP_BOT_DAILY_RATED_LIMIT,
  PVP_BOT_RATING_CAP,
  PvpStore,
  getBeijingDayRangeIso,
  initPvpSchema,
} from '../../../server/pvp/store.ts';
import { createSpriteInstance, calcStats } from '../../../src/engine/core.ts';
import { getSpecies } from '../../../src/data/sprites.ts';
import { SKILLS, getSkill } from '../../../src/data/skills.ts';
import { getTypeEffectiveness } from '../../../src/data/typeChart.ts';
import { getLegalSkillPool } from '../../../server/pvp/roster.ts';
import { fighter } from './arena.mjs';

function makePet(speciesId, skillIds, opts = {}) {
  const pet = createSpriteInstance(speciesId, opts.level ?? 100);
  pet.ivs = { hp: 31, atk: 31, def: 31, spatk: 31, spdef: 31, spd: 31 };
  pet.evs = opts.evs ?? { hp: 0, atk: 255, def: 0, spatk: 0, spdef: 0, spd: 255 };
  pet.nature = opts.nature ?? '平常';
  pet.skillIds = [...skillIds];
  pet.learnedSkillIds = [...skillIds];
  pet.skillPps = Object.fromEntries(skillIds.map((id) => [id, getSkill(id).pp]));
  const maxHp = calcStats(pet).hp;
  pet.hp = opts.hp ?? maxHp;
  return pet;
}

function makeBattleState(p1Party, p2Party, opts = {}) {
  const p1 = createSideState({
    side: 'p1',
    userId: 1,
    quwanId: '10000001',
    nickname: '真人玩家',
    rating: 1150,
    party: p1Party,
  });
  const p2 = createSideState({
    side: 'p2',
    userId: -1,
    quwanId: 'AI',
    nickname: FALLBACK_BOT_NICKNAME,
    rating: 1150,
    party: p2Party,
    isBot: true,
    botDifficulty: opts.difficulty ?? 'veteran',
  });
  // Restore custom HPs if provided (createSideState resets to maxHp)
  p1Party.forEach((src, i) => {
    p1.party[i].hp = src.hp;
  });
  p2Party.forEach((src, i) => {
    p2.party[i].hp = src.hp;
  });
  return {
    roomId: 'ai-test-room',
    roomCode: null,
    mode: opts.mode ?? 'ranked_fair',
    season: 'S0',
    phase: 'active',
    turn: opts.turn ?? 1,
    maxTurns: 200,
    weather: opts.weather ?? 'clear',
    tieToggle: false,
    startedAt: 1000,
    turnDeadlineAt: 21000,
    p1,
    p2,
    winnerUserId: null,
    endReason: null,
  };
}

function findDamagingSkillOfType(type, minPower = 60, maxPower = 150) {
  for (const sk of Object.values(SKILLS)) {
    if (sk.type === type && sk.category !== '变化' && sk.power >= minPower && sk.power <= maxPower && sk.accuracy >= 85) {
      return sk.id;
    }
  }
  throw new Error(`No skill found for type ${type}`);
}

function findPriorityDamagingSkill() {
  for (const sk of Object.values(SKILLS)) {
    if (sk.category !== '变化' && (sk.priority ?? 0) > 0 && sk.power >= 30 && !sk.leaveOneHp) {
      return sk.id;
    }
  }
  throw new Error('No priority skill found');
}

test('aiPolicy: physical isolation guarantees opponent pendingAction never affects AI decision', () => {
  const waterMove = findDamagingSkillOfType('水', 70);
  const grassMove = findDamagingSkillOfType('草', 70);
  const humanPet = makePet('yanjingtu', [findDamagingSkillOfType('火', 70)]);
  const botPet = makePet('shuijingxiong', [grassMove, waterMove]);
  const state = makeBattleState([humanPet], [botPet]);

  const actions = [
    null,
    { action: 'skill', index: 0 },
    { action: 'forfeit', index: 0 },
    { action: 'switch', index: 0 },
  ];

  const decisions = actions.map((pending) => {
    state.p1.pendingAction = pending;
    const view = buildAiPublicView(state, 'p2');
    // Verify publicView physically has no pendingAction or opponent skillIds/evs
    assert.equal('pendingAction' in view.opponent, false);
    assert.equal('skillIds' in view.opponent.party[0], false);
    assert.equal('evs' in view.opponent.party[0], false);
    return choosePvpAiAction(view, 'veteran', createSeededRng(12345));
  });

  for (const d of decisions) {
    assert.deepEqual(d, decisions[0]);
  }
  // Water move (index 1) is super effective against fire-type yanjingtu
  assert.deepEqual(decisions[0], { action: 'skill', index: 1 });
});

test('aiPolicy: prioritizes super-effective moves and avoids immune moves', () => {
  // Ground is immune to Electric or Ghost immune to Normal — find an immune pair from typeChart
  const fireMove = findDamagingSkillOfType('火', 70);
  const normalMove = findDamagingSkillOfType('普', 70);
  const waterMove = findDamagingSkillOfType('水', 70);

  // Against grass-type caojingshou: fire is 2x, water is 0.5x
  const grassOpp = makePet('caojingshou', [findDamagingSkillOfType('草', 60)]);
  const bot = makePet('yanjingtu', [waterMove, normalMove, fireMove]);
  const state = makeBattleState([grassOpp], [bot]);
  const view = buildAiPublicView(state, 'p2');
  const chosen = choosePvpAiAction(view, 'veteran', createSeededRng(7));
  assert.deepEqual(chosen, { action: 'skill', index: 2 });

  // Verify immune avoidance explicitly if an immune defender exists
  let immuneSkill = null;
  let immuneDefender = null;
  for (const sk of Object.values(SKILLS)) {
    if (sk.category === '变化' || sk.power < 60) continue;
    for (const spId of ['caojingshou', 'yanjingtu', 'shuijingxiong', 'feifeitouling', 'youyalu']) {
      if (getTypeEffectiveness(sk.type, getSpecies(spId).types).immune) {
        immuneSkill = sk.id;
        immuneDefender = spId;
        break;
      }
    }
    if (immuneSkill) break;
  }
  if (immuneSkill && immuneDefender) {
    const opp = makePet(immuneDefender, [normalMove]);
    const ai = makePet('yanjingtu', [immuneSkill, fireMove]);
    const s2 = makeBattleState([opp], [ai]);
    const pick = choosePvpAiAction(buildAiPublicView(s2, 'p2'), 'standard', createSeededRng(99));
    assert.equal(pick.action, 'skill');
    assert.equal(pick.index, 1);
  }
});

test('aiPolicy: executes low-HP opponent with priority finishing move', () => {
  const prioMove = findPriorityDamagingSkill();
  const strongNormal = findDamagingSkillOfType('普', 80);
  const opp = makePet('yanjingtu', [findDamagingSkillOfType('火', 80)], { hp: 20 });
  // Make bot slower so priority execute matters critically
  const bot = makePet('shuijingxiong', [strongNormal, prioMove], {
    evs: { hp: 255, atk: 255, def: 0, spatk: 0, spdef: 0, spd: 0 },
  });
  const state = makeBattleState([opp], [bot]);
  const view = buildAiPublicView(state, 'p2');
  const chosen = choosePvpAiAction(view, 'veteran', createSeededRng(42));
  assert.deepEqual(chosen, { action: 'skill', index: 1 });
});

test('aiPolicy: switches out when severely countered, respects anti-loop cap, and picks optimal fainted replacement', () => {
  const grassMove = findDamagingSkillOfType('草', 70);
  const fireMove = findDamagingSkillOfType('火', 75);
  const waterMove = findDamagingSkillOfType('水', 75);

  // Opponent is Fire (yanjingtu). Bot active is Grass (caojingshou, 2x weak to Fire, resisted offense).
  // Bot bench[1] is another Grass (weak), bench[2] is Water (shuijingxiong, resists Fire + 2x Water move).
  const opp = makePet('yanjingtu', [fireMove]);
  const activeGrass = makePet('caojingshou', [grassMove]);
  const badBench = makePet('caojingshou', [grassMove]);
  const counterWater = makePet('shuijingxiong', [waterMove]);

  const state = makeBattleState([opp], [activeGrass, badBench, counterWater]);

  // 1. Voluntary switch on veteran: should switch to slot 2 (shuijingxiong)
  const view0 = buildAiPublicView(state, 'p2', { consecutiveSwitches: 0 });
  const voluntary = choosePvpAiAction(view0, 'veteran', () => 0.1);
  assert.deepEqual(voluntary, { action: 'switch', index: 2 });

  // 2. Anti-loop decay: consecutiveSwitches >= 2 MUST forbid voluntary switch
  const viewLoop = buildAiPublicView(state, 'p2', { consecutiveSwitches: 2 });
  const noLoop = choosePvpAiAction(viewLoop, 'veteran', () => 0.01);
  assert.equal(noLoop.action, 'skill');

  // 3. Fainted forced replacement: active fainted, must choose slot 2 (Water counter) NOT slot 1!
  state.p2.party[0].hp = 0;
  state.p2.mustSwitch = true;
  const viewFaint = buildAiPublicView(state, 'p2');
  const replacement = choosePvpAiAction(viewFaint, 'veteran', createSeededRng(1));
  assert.deepEqual(replacement, { action: 'switch', index: 2 });
});

test('aiPolicy: three difficulty tiers map Elo ranges and show measurable switch/optimality differences', () => {
  assert.equal(selectBotDifficultyForRating(950), 'novice');
  assert.equal(selectBotDifficultyForRating(1049), 'novice');
  assert.equal(selectBotDifficultyForRating(1050), 'standard');
  assert.equal(selectBotDifficultyForRating(1249), 'standard');
  assert.equal(selectBotDifficultyForRating(1250), 'veteran');
  assert.equal(selectBotDifficultyForRating(1450), 'veteran');

  const grassMove = findDamagingSkillOfType('草', 70);
  const fireMove = findDamagingSkillOfType('火', 75);
  const waterMove = findDamagingSkillOfType('水', 75);
  const opp = makePet('yanjingtu', [fireMove]);
  const activeGrass = makePet('caojingshou', [grassMove]);
  const counterWater = makePet('shuijingxiong', [waterMove]);
  const state = makeBattleState([opp], [activeGrass, counterWater]);
  const view = buildAiPublicView(state, 'p2', { consecutiveSwitches: 0 });

  let noviceSwitches = 0;
  let standardSwitches = 0;
  let veteranSwitches = 0;
  for (let i = 0; i < 100; i++) {
    const r = (i + 0.5) / 100;
    if (choosePvpAiAction(view, 'novice', () => r).action === 'switch') noviceSwitches++;
    if (choosePvpAiAction(view, 'standard', () => r).action === 'switch') standardSwitches++;
    if (choosePvpAiAction(view, 'veteran', () => r).action === 'switch') veteranSwitches++;
  }
  assert.ok(veteranSwitches > standardSwitches, `expected veteran(${veteranSwitches}) > standard(${standardSwitches})`);
  assert.ok(standardSwitches > noviceSwitches, `expected standard(${standardSwitches}) > novice(${noviceSwitches})`);
});

test('roomManager: 40s soft offer stays in human pool, human arrival cancels/revokes offer, and accepting plays full AI match', (t) => {
  const scheduler = createVirtualScheduler(Date.UTC(2026, 11, 22, 6, 0, 0)); // 14:00 Beijing
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, display_name TEXT, quwan_id TEXT)');
  db.prepare('INSERT INTO users VALUES (1, ?, ?), (2, ?, ?), (9, ?, ?)').run(
    '小星', '10000001',
    '小雨', '10000002',
    '老牌训练师', '10000009',
  );
  const store = new PvpStore(db, { now: scheduler.now });
  // Seed a real player's fair team so mirror AI clones it
  store.saveFairTeam(9, [fighter()]);

  let seq = 0;
  const manager = new PvpRoomManager({
    store,
    scheduler,
    seedFactory: () => 4242,
    idFactory: () => `m-${++seq}`,
    botThinkDelayRangeMs: [1000, 1500],
  });
  t.after(() => {
    manager.dispose();
    db.close();
  });

  function connect(userId, displayName) {
    const packets = [];
    const connId = `c-${userId}`;
    manager.registerConnection(
      connId,
      { userId, quwanId: `1000000${userId}`, displayName },
      { send: (m) => packets.push(m) },
    );
    return {
      packets,
      send: (msg) => {
        assert.equal(manager.handleMessage(connId, msg), true);
        return packets.at(-1);
      },
      last: () => packets.at(-1),
    };
  }

  const p1 = connect(1, '小星');
  const p2 = connect(2, '小雨');
  const rankedJoin = { type: 'pvp_queue_join', mode: 'ranked_fair', fairBuilds: [fighter()] };

  // 1. Spoofed accept before 40s is rejected
  const queued1 = p1.send(rankedJoin);
  assert.equal(queued1.type, 'pvp_queued');
  assert.equal(queued1.queueSize, 1);
  assert.equal(queued1.activeMatchCount, 0);
  assert.equal(p1.send({ type: 'pvp_accept_bot_offer' }).code, 'BOT_OFFER_UNAVAILABLE');

  // 2. At 39s: NO bot offer yet; human p2 joins at 39s -> immediate human match, zero bot offer!
  scheduler.advanceBy(39_000);
  assert.equal(p1.packets.some((m) => m.type === 'pvp_bot_offer'), false);
  const humanFound = p2.send(rankedJoin);
  assert.equal(humanFound.type, 'pvp_match_found');
  assert.equal(humanFound.snapshot.isBotMatch, undefined);
  assert.equal(p1.last().type, 'pvp_match_found');
  // Forfeit to finish human match cleanly
  p2.send({ type: 'pvp_action', roomId: humanFound.roomId, turn: 1, action: 'forfeit', index: 0 });
  assert.equal(p1.last().type, 'pvp_match_end');
  assert.equal(p1.last().ratingDelta, 16);

  // 3. Wait full 40s -> receives pvp_bot_offer, STILL stays in human queue; human joins at 45s -> offer revoked & human match starts!
  p1.packets.length = 0;
  p2.packets.length = 0;
  p1.send(rankedJoin);
  assert.equal(PVP_BOT_OFFER_DELAY_MS, 40_000);
  scheduler.advanceBy(39_999);
  assert.equal(p1.packets.some((m) => m.type === 'pvp_bot_offer'), false);
  scheduler.advanceBy(1);
  const offer = p1.last();
  assert.equal(offer.type, 'pvp_bot_offer');
  assert.equal(offer.dailyRatedRemaining, PVP_BOT_DAILY_RATED_LIMIT);
  assert.equal(offer.ratedEligible, true);
  assert.equal(manager.getStats().queuedRankedFair, 1); // NOT kicked out!

  scheduler.advanceBy(5_000);
  const humanLate = p2.send(rankedJoin);
  assert.equal(humanLate.type, 'pvp_match_found');
  assert.ok(p1.packets.some((m) => m.type === 'pvp_bot_offer_revoked' && m.reason === 'matched_human'));
  assert.equal(p1.last().type, 'pvp_match_found');
  p2.send({ type: 'pvp_action', roomId: humanLate.roomId, turn: 1, action: 'forfeit', index: 0 });

  // 4. Decline offer keeps player in human queue
  p1.packets.length = 0;
  p1.send(rankedJoin);
  scheduler.advanceBy(40_000);
  assert.equal(p1.last().type, 'pvp_bot_offer');
  const declined = p1.send({ type: 'pvp_decline_bot_offer' });
  assert.deepEqual(declined, { type: 'pvp_bot_offer_revoked', reason: 'user_declined' });
  assert.equal(manager.getStats().queuedRankedFair, 1);
  p1.send({ type: 'pvp_queue_leave' });

  // 5. Accept offer starts transparent mirror-AI match and plays through to settlement!
  p1.packets.length = 0;
  p1.send(rankedJoin);
  scheduler.advanceBy(40_000);
  assert.equal(p1.last().type, 'pvp_bot_offer');
  const botMatch = p1.send({ type: 'pvp_accept_bot_offer' });
  assert.equal(botMatch.type, 'pvp_match_found');
  assert.equal(botMatch.snapshot.isBotMatch, true);
  assert.equal(botMatch.snapshot.p2.isBot, true);
  assert.ok(botMatch.snapshot.p2.userId < 0);
  assert.match(botMatch.snapshot.p2.nickname, /^【镜像AI】复制自 老牌训练师 的阵容$/);
  assert.equal(botMatch.snapshot.botSourceNickname, '老牌训练师');
  // Bot virtual userId MUST NOT enter userActiveRoom
  assert.equal(manager.getActiveRoomIdForUser(botMatch.snapshot.p2.userId), null);
  assert.equal(manager.getActiveRoomIdForUser(9), null);
  assert.equal(manager.getActiveRoomIdForUser(1), botMatch.roomId);

  // Play turns until match ends (human submits skill 0, advance clock for bot 1.0-1.5s think delay)
  let safety = 0;
  while (manager.getActiveRoomIdForUser(1) !== null && safety < 80) {
    safety += 1;
    const snap = manager.getSnapshotForUser(1);
    if (!snap || snap.phase !== 'active') break;
    if (snap.mustSwitch) {
      const aliveIdx = snap.yourParty.findIndex((p, i) => i !== snap.p1.active.activeIndex && !p.fainted);
      p1.send({ type: 'pvp_action', roomId: snap.roomId, turn: snap.turn, action: 'switch', index: aliveIdx });
    } else if (!snap.p1.submittedAction) {
      p1.send({ type: 'pvp_action', roomId: snap.roomId, turn: snap.turn, action: 'skill', index: 0 });
    }
    scheduler.advanceBy(1600);
  }

  const endMsg = p1.last();
  assert.equal(endMsg.type, 'pvp_match_end');
  assert.equal(endMsg.isBotMatch, true);
  assert.equal(endMsg.ratingNote, 'bot_half');
  assert.equal(endMsg.dailyBotRatedUsed, 1);
  assert.equal(endMsg.dailyBotRatedLimit, PVP_BOT_DAILY_RATED_LIMIT);
  // Bot MUST NEVER enter pvp_ratings or leaderboard
  const board = store.getLeaderboard('ranked_fair');
  assert.ok(board.every((row) => row.userId > 0));
});

test('store & roomManager: bot rating iron laws (1300 cap, 3/day Beijing reset, friend room 0 delta, legacy migration)', (t) => {
  // 1. Legacy schema idempotent migration without losing existing rows
  const legacyDb = new DatabaseSync(':memory:');
  t.after(() => legacyDb.close());
  legacyDb.exec(`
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
    INSERT INTO pvp_matches VALUES ('old-1', 'ranked_fair', 1, 2, 1, 5, 1000, '2026-12-01T00:00:00.000Z');
  `);
  initPvpSchema(legacyDb);
  initPvpSchema(legacyDb); // second call is idempotent
  const migratedStore = new PvpStore(legacyDb);
  assert.equal(migratedStore.getRecentMatches().length, 1);
  assert.equal(migratedStore.getRecentMatches()[0].id, 'old-1');

  // 2. Beijing day range check (2026-12-22 23:30 +08:00 vs 2026-12-23 00:30 +08:00)
  const day1Ms = Date.UTC(2026, 11, 22, 15, 30, 0); // 2026-12-22 23:30 Beijing
  const day2Ms = Date.UTC(2026, 11, 22, 16, 30, 0); // 2026-12-23 00:30 Beijing
  assert.equal(getBeijingDayRangeIso(day1Ms).dayKey, '2026-12-22');
  assert.equal(getBeijingDayRangeIso(day2Ms).dayKey, '2026-12-23');

  // 3. Daily limit (first 3 wins halved, 4th win = +0, next Beijing day resets)
  let nowMs = day1Ms;
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = new PvpStore(db, { now: () => nowMs });

  for (let i = 1; i <= 3; i++) {
    const res = store.recordMatchAndUpdateRatings({
      id: `bot-day1-${i}`,
      mode: 'ranked_fair',
      p1UserId: 10,
      p2UserId: -1,
      winnerUserId: 10,
      turns: 4,
      durationMs: 4000,
      isBot: true,
      botNickname: FALLBACK_BOT_NICKNAME,
    });
    assert.equal(res.p1Delta, 8, `match ${i} should give +8 halved gain`);
    assert.equal(res.ratingNote, 'bot_half');
    assert.equal(res.dailyBotRatedUsed, i);
  }
  assert.equal(store.getRating(10, 'ranked_fair').rating, 1024);
  assert.equal(store.getDailyBotRatedRemaining(10, nowMs), 0);

  // 4th match same Beijing day -> +0
  const fourth = store.recordMatchAndUpdateRatings({
    id: 'bot-day1-4',
    mode: 'ranked_fair',
    p1UserId: 10,
    p2UserId: -1,
    winnerUserId: 10,
    turns: 4,
    durationMs: 4000,
    isBot: true,
    botNickname: FALLBACK_BOT_NICKNAME,
  });
  assert.equal(fourth.p1Delta, 0);
  assert.equal(fourth.ratingNote, 'bot_daily_limit');
  assert.equal(store.getRating(10, 'ranked_fair').rating, 1024);

  // Advance across Beijing midnight -> resets daily limit; test loss halved too!
  nowMs = day2Ms;
  assert.equal(store.getDailyBotRatedRemaining(10, nowMs), 3);
  const day2Loss = store.recordMatchAndUpdateRatings({
    id: 'bot-day2-loss',
    mode: 'ranked_fair',
    p1UserId: 10,
    p2UserId: -1,
    winnerUserId: -1,
    turns: 5,
    durationMs: 5000,
    isBot: true,
    botNickname: FALLBACK_BOT_NICKNAME,
  });
  assert.equal(day2Loss.p1Delta, -8);
  assert.equal(day2Loss.ratingNote, 'bot_half');
  assert.equal(store.getRating(10, 'ranked_fair').rating, 1016);

  // 4. 1300 cap: winning at 1296 caps at 1300 (+4); winning or losing at >= 1300 gives 0!
  db.prepare("INSERT INTO pvp_ratings VALUES (20, 'S0', 'ranked_fair', 1296, 10, 2, ?)").run(
    new Date(nowMs).toISOString(),
  );
  const capApproach = store.recordMatchAndUpdateRatings({
    id: 'bot-cap-approach',
    mode: 'ranked_fair',
    p1UserId: 20,
    p2UserId: -1,
    winnerUserId: 20,
    turns: 4,
    durationMs: 3000,
    isBot: true,
    botNickname: FALLBACK_BOT_NICKNAME,
  });
  assert.equal(capApproach.p1Before, 1296);
  assert.equal(capApproach.p1After, PVP_BOT_RATING_CAP);
  assert.equal(capApproach.p1Delta, 4);
  assert.equal(capApproach.ratingNote, 'bot_half');

  const atCapWin = store.recordMatchAndUpdateRatings({
    id: 'bot-at-cap-win',
    mode: 'ranked_fair',
    p1UserId: 20,
    p2UserId: -1,
    winnerUserId: 20,
    turns: 4,
    durationMs: 3000,
    isBot: true,
    botNickname: FALLBACK_BOT_NICKNAME,
  });
  assert.equal(atCapWin.p1Delta, 0);
  assert.equal(atCapWin.p1After, 1300);
  assert.equal(atCapWin.ratingNote, 'bot_cap_1300');

  const atCapLoss = store.recordMatchAndUpdateRatings({
    id: 'bot-at-cap-loss',
    mode: 'ranked_fair',
    p1UserId: 20,
    p2UserId: -1,
    winnerUserId: -1,
    turns: 4,
    durationMs: 3000,
    isBot: true,
    botNickname: FALLBACK_BOT_NICKNAME,
  });
  assert.equal(atCapLoss.p1Delta, 0);
  assert.equal(atCapLoss.p1After, 1300);
  assert.equal(atCapLoss.ratingNote, 'bot_cap_1300');

  // 5. Friend room vulnerability fix: ranked_fair friend duel MUST NOT change pvp_ratings!
  const scheduler = createVirtualScheduler(nowMs);
  const manager = new PvpRoomManager({
    store,
    scheduler,
    codeFactory: () => 'FRND22',
  });
  t.after(() => manager.dispose());

  const pktsA = [];
  const pktsB = [];
  manager.registerConnection('a', { userId: 31, quwanId: '31', displayName: '好友甲' }, { send: (m) => pktsA.push(m) });
  manager.registerConnection('b', { userId: 32, quwanId: '32', displayName: '好友乙' }, { send: (m) => pktsB.push(m) });
  manager.handleMessage('a', { type: 'pvp_room_create', mode: 'ranked_fair', fairBuilds: [fighter()] });
  const created = pktsA.at(-1);
  manager.handleMessage('b', { type: 'pvp_room_join', roomCode: created.roomCode, fairBuilds: [fighter()] });
  const matched = pktsB.at(-1);
  assert.equal(matched.type, 'pvp_match_found');
  manager.handleMessage('b', { type: 'pvp_action', roomId: matched.roomId, turn: 1, action: 'forfeit', index: 0 });

  const endA = pktsA.at(-1);
  const endB = pktsB.at(-1);
  assert.equal(endA.type, 'pvp_match_end');
  assert.equal(endA.isFriendRoom, true);
  assert.equal(endA.ratingNote, 'friend_room');
  assert.equal(endA.ratingDelta, 0);
  assert.equal(endB.ratingDelta, 0);
  assert.equal(store.getRating(31, 'ranked_fair').rating, 1000);
  assert.equal(store.getRating(31, 'ranked_fair').wins, 0);
  assert.equal(store.getRating(32, 'ranked_fair').rating, 1000);

  // Negative bot IDs must NEVER appear in pvp_ratings table
  const botRatingRows = db.prepare('SELECT COUNT(*) AS cnt FROM pvp_ratings WHERE user_id < 0').get();
  assert.equal(botRatingRows.cnt, 0);
  assert.ok(store.getLeaderboard('ranked_fair').every((r) => r.userId > 0));
});

test('mirrorRoster: casual_free prevents Lv.25 vs Lv.100 mismatch and produces legal rosters', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE saves (
      user_id INTEGER NOT NULL,
      slot_index INTEGER NOT NULL,
      player_name TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, slot_index)
    );
  `);
  // Insert only a Lv.100 veteran save in the database
  const lv100Pet = makePet('yanjingtu', getLegalSkillPool('yanjingtu', 100).slice(-4), { level: 100 });
  db.prepare('INSERT INTO saves VALUES (88, 0, ?, ?, ?)').run(
    '满级大佬',
    JSON.stringify({ party: [lv100Pet] }),
    '2026-12-22T05:00:00.000Z',
  );

  const store = new PvpStore(db);
  const lv25HumanPet = makePet('caojingshou', getLegalSkillPool('caojingshou', 25).slice(-4), { level: 25 });
  const result = generateMirrorBotRoster({
    mode: 'casual_free',
    humanUserId: 1,
    humanRating: 1000,
    humanParty: [lv25HumanPet],
    store,
    rng: createSeededRng(77),
  });

  assert.equal(result.party.length, 1);
  assert.ok(
    Math.abs(result.party[0].level - 25) <= 4,
    `expected Lv.25 band opponent, got Lv.${result.party[0].level}`,
  );
  assert.match(result.nickname, /^【镜像AI】/);

  // Verify every skill on the scaled pet is legal for its level and validatePlayerAction accepts it
  const legalPool = new Set(getLegalSkillPool(result.party[0].speciesId, result.party[0].level));
  for (const sid of result.party[0].skillIds) {
    assert.ok(legalPool.has(sid), `illegal move ${sid} for ${result.party[0].speciesId} Lv.${result.party[0].level}`);
  }
  const state = makeBattleState([lv25HumanPet], result.party, { mode: 'casual_free' });
  assert.equal(validatePlayerAction(state, 'p2', 1, 'skill', 0).ok, true);
});
