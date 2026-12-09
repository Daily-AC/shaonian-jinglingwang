/**
 * Deterministic 100-match & invariant simulator for Lane A (`server/pvp/`).
 *
 * Runs cleanly with: `node server/pvp/simulate.ts` (zero sleeping via VirtualScheduler).
 * Exercises:
 *  - 100 full matches (60 `ranked_fair` + 40 `casual_free`) across all 166 species
 *  - Roster validation rejections (`validateRoster` & `validateFairBuilds`), incl. EV=256 (>255) & EV sum=511
 *  - Pre-evolution inherited moves acceptance & `ranked_fair` ignoring offline-import flag
 *  - 20s turn timeout (`PVP_TURN_TIMEOUT_MS`) auto-fallback (`timeout_auto`)
 *  - Voluntary switch, forced switch (`mustSwitch`), and illegal skill rejection during `mustSwitch`
 *  - Forfeit handling
 *  - 30s disconnect + reconnect exact snapshot restore (`PvpBattleSnapshot`)
 *  - 30s disconnect grace expiry (`disconnect_timeout`)
 *  - Private friend room create/join/reject-invalid/reject-self-join
 *  - Anti-cheat rejections (stale turn, future turn, unauthorized actor, OOB index, hidden opponent stats/moves)
 *  - Same-seed determinism check (byte-identical events & HP trajectories)
 *  - Immune damage === 1 rule & alternating speed-tie order in live PVP rooms
 *  - SQLite (`:memory:`) persistence of `pvp_matches` & `pvp_ratings` (Elo deltas, leaderboard, history)
 */

import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import type { SpriteInstance, Stats } from '../../src/data/types.ts';
import type {
  PvpBattleSnapshot,
  PvpFairBuildEntry,
  PvpMode,
  PvpServerWsMessage,
  PvpTurnEvent,
} from '../../shared/protocol.ts';
import {
  PVP_MAX_EV_SINGLE,
  PVP_MAX_EV_TOTAL,
  PVP_RECONNECT_GRACE_MS,
  PVP_TURN_TIMEOUT_MS,
} from '../../shared/protocol.ts';
import {
  ALL_SPECIES,
  CHARMS_BY_ID,
  NATURES,
  SKILLS,
  calcStats,
  createSpriteInstance,
} from './engineBridge.ts';
import {
  PvpRoomManager,
  PvpStore,
  computeEloDelta,
  createSeededRng,
  createVirtualScheduler,
  getLegalSkillPool,
  validateFairBuilds,
  validateRoster,
} from './index.ts';

interface MockClient {
  connId: string;
  userId: number;
  quwanId: string;
  displayName: string;
  inbox: PvpServerWsMessage[];
  lastSnapshot: PvpBattleSnapshot | null;
  lastMatchEnd: Extract<PvpServerWsMessage, { type: 'pvp_match_end' }> | null;
  errors: Extract<PvpServerWsMessage, { type: 'pvp_error' }>[];
  events: PvpTurnEvent[];
  register(mgr: PvpRoomManager): void;
  reset(): void;
  getSnap(): PvpBattleSnapshot | null;
  getMatchEnd(): Extract<PvpServerWsMessage, { type: 'pvp_match_end' }> | null;
}

function makeClient(userId: number, name: string): MockClient {
  let connSeq = 0;
  const client: MockClient = {
    connId: `c_${userId}_0`,
    userId,
    quwanId: String(30000000 + userId),
    displayName: name,
    inbox: [],
    lastSnapshot: null,
    lastMatchEnd: null,
    errors: [],
    events: [],
    reset() {
      client.inbox.length = 0;
      client.events.length = 0;
      client.errors.length = 0;
      client.lastSnapshot = null;
      client.lastMatchEnd = null;
    },
    getSnap() {
      return client.lastSnapshot;
    },
    getMatchEnd() {
      return client.lastMatchEnd;
    },
    register(mgr: PvpRoomManager) {
      connSeq += 1;
      client.connId = `c_${userId}_${connSeq}`;
      mgr.registerConnection(
        client.connId,
        {
          userId: client.userId,
          quwanId: client.quwanId,
          displayName: client.displayName,
        },
        {
          send(msg) {
            client.inbox.push(msg);
            if (msg.type === 'pvp_match_found') {
              client.lastSnapshot = msg.snapshot;
            } else if (msg.type === 'pvp_snapshot') {
              client.lastSnapshot = msg.snapshot;
            } else if (msg.type === 'pvp_turn_resolved') {
              client.lastSnapshot = msg.snapshot;
              client.events.push(...msg.events);
            } else if (msg.type === 'pvp_match_end') {
              client.lastSnapshot = msg.snapshot;
              client.lastMatchEnd = msg;
            } else if (msg.type === 'pvp_error') {
              client.errors.push(msg);
            }
          },
        },
      );
    },
  };
  return client;
}

const NATURE_NAMES = Object.keys(NATURES);
const CHARM_IDS = Object.keys(CHARMS_BY_ID);

function randomEvSpread(rng: () => number): Stats {
  const keys: Array<keyof Stats> = ['hp', 'atk', 'def', 'spatk', 'spdef', 'spd'];
  const evs: Stats = { hp: 0, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };
  let remaining = PVP_MAX_EV_TOTAL;
  for (let i = 0; i < 4 && remaining > 0; i++) {
    const k = keys[Math.floor(rng() * keys.length)] ?? 'hp';
    const room = Math.min(PVP_MAX_EV_SINGLE - evs[k], remaining);
    if (room <= 0) continue;
    const add = i < 2 ? Math.min(room, PVP_MAX_EV_SINGLE) : Math.floor(rng() * (room + 1));
    evs[k] += add;
    remaining -= add;
  }
  return evs;
}

function sampleUnique<T>(items: readonly T[], count: number, rng: () => number): T[] {
  const copy = [...items];
  const out: T[] = [];
  const n = Math.min(count, copy.length);
  for (let i = 0; i < n; i++) {
    const idx = Math.floor(rng() * copy.length);
    const picked = copy.splice(idx, 1)[0];
    if (picked !== undefined) out.push(picked);
  }
  return out;
}

function buildRandomFairTeam(size: number, rng: () => number): PvpFairBuildEntry[] {
  const pickedSpecies = sampleUnique(ALL_SPECIES, size, rng);
  return pickedSpecies.map((sp) => {
    const pool = getLegalSkillPool(sp.id, 100);
    // Prefer at least one damaging move so simulated matches progress briskly
    const damaging = pool.filter((id) => {
      const sk = SKILLS[id];
      return sk && (sk.power > 0 || sk.halfHp || sk.fixedDamage);
    });
    const moves: string[] = [];
    if (damaging.length > 0) {
      const first = damaging[Math.floor(rng() * damaging.length)];
      if (first) moves.push(first);
    }
    const rest = sampleUnique(
      pool.filter((id) => !moves.includes(id)),
      Math.max(0, Math.min(4, pool.length) - moves.length),
      rng,
    );
    moves.push(...rest);
    const nature = NATURE_NAMES[Math.floor(rng() * NATURE_NAMES.length)] ?? '平常';
    return {
      speciesId: sp.id,
      gender: rng() < 0.5 ? 'M' : 'F',
      nature,
      evs: randomEvSpread(rng),
      skillIds: moves.slice(0, 4),
      isShiny: rng() < 0.25,
    };
  });
}

function buildRandomCasualParty(size: number, rng: () => number): SpriteInstance[] {
  const pickedSpecies = sampleUnique(ALL_SPECIES, size, rng);
  return pickedSpecies.map((sp) => {
    const level = 20 + Math.floor(rng() * 81); // 20..100
    const pool = getLegalSkillPool(sp.id, level);
    const moves = sampleUnique(pool, Math.min(4, Math.max(1, pool.length)), rng);
    const nature = NATURE_NAMES[Math.floor(rng() * NATURE_NAMES.length)] ?? '平常';
    const charmSlot0 = rng() < 0.4 ? (CHARM_IDS[Math.floor(rng() * CHARM_IDS.length)] ?? null) : null;
    return createSpriteInstance(sp.id, level, {
      gender: rng() < 0.5 ? 'M' : 'F',
      nature,
      evs: randomEvSpread(rng),
      isShiny: rng() < 0.2,
      customSkills: moves,
      charms: [charmSlot0, null, null, null, null, null],
      rng,
    });
  });
}

function assertSnapshotPrivacy(snap: PvpBattleSnapshot): void {
  const opp = snap.yourSide === 'p1' ? snap.p2 : snap.p1;
  for (const pet of opp.party) {
    const rec = pet as unknown as Record<string, unknown>;
    assert.equal(rec['skills'], undefined, 'opponent snapshot must hide skills');
    assert.equal(rec['stats'], undefined, 'opponent snapshot must hide stats');
    assert.equal(rec['ivs'], undefined, 'opponent snapshot must hide ivs');
    assert.equal(rec['evs'], undefined, 'opponent snapshot must hide evs');
    assert.equal(rec['nature'], undefined, 'opponent snapshot must hide nature');
    assert.equal(rec['skillPps'], undefined, 'opponent snapshot must hide skillPps');
    assert.ok(pet.hp >= 0 && pet.hp <= pet.maxHp, 'opponent hp within [0, maxHp]');
  }
  for (const pet of snap.yourParty) {
    assert.ok(pet.skills.length >= 1 && pet.skills.length <= 4, 'self skills present');
    assert.ok(pet.hp >= 0 && pet.hp <= pet.maxHp, 'self hp within [0, maxHp]');
  }
}

function chooseBotAction(
  snap: PvpBattleSnapshot,
  rng: () => number,
): { action: 'skill' | 'switch'; index: number } | null {
  if (snap.phase !== 'active') return null;
  const selfPub = snap.yourSide === 'p1' ? snap.p1 : snap.p2;
  const oppPub = snap.yourSide === 'p1' ? snap.p2 : snap.p1;
  const oppActive = oppPub.party[oppPub.active.activeIndex];
  const oppMustSwitch = oppActive ? oppActive.fainted : false;

  if (snap.mustSwitch) {
    const aliveBench = snap.yourParty
      .map((p, idx) => ({ p, idx }))
      .filter((x) => !x.p.fainted && x.idx !== selfPub.active.activeIndex);
    assert.ok(aliveBench.length > 0, 'mustSwitch implies alive bench pet exists');
    const pick = aliveBench[Math.floor(rng() * aliveBench.length)] ?? aliveBench[0];
    return { action: 'switch', index: pick!.idx };
  }

  if (oppMustSwitch) {
    return null; // Wait for opponent forced switch
  }

  // Occasional voluntary switch (8%) when healthy bench exists
  const aliveBench = snap.yourParty
    .map((p, idx) => ({ p, idx }))
    .filter((x) => !x.p.fainted && x.idx !== selfPub.active.activeIndex);
  if (aliveBench.length > 0 && rng() < 0.08) {
    const pick = aliveBench[Math.floor(rng() * aliveBench.length)] ?? aliveBench[0];
    return { action: 'switch', index: pick!.idx };
  }

  const active = snap.yourParty[selfPub.active.activeIndex]!;
  const usable = active.skills
    .map((s, idx) => ({ s, idx }))
    .filter((x) => x.s.pp > 0);
  if (usable.length === 0) {
    return { action: 'skill', index: 0 }; // Struggle fallback
  }
  const damaging = usable.filter((x) => x.s.power > 0 || x.s.category !== '变化');
  const pool = damaging.length > 0 && rng() < 0.8 ? damaging : usable;
  const picked = pool[Math.floor(rng() * pool.length)] ?? usable[0];
  return { action: 'skill', index: picked!.idx };
}

function testRosterValidation(): void {
  // 1. Empty party
  assert.equal(validateRoster([], 'ranked_fair').ok, false, 'reject empty party');
  assert.equal(validateRoster([], 'casual_free').ok, false, 'reject empty casual party');

  // 2. 7-pet party
  const basePet = createSpriteInstance('huaguanlu', 50, {
    evs: { hp: 0, atk: 0, def: 0, spatk: 255, spdef: 0, spd: 255 },
    nature: '谨慎',
    customSkills: ['xiaoye_xiqu', 'zhicai'],
  });
  assert.equal(
    validateRoster(Array.from({ length: 7 }, () => ({ ...basePet })), 'casual_free').ok,
    false,
    'reject 7-pet party',
  );

  // 3. Unknown species
  assert.equal(
    validateRoster([{ ...basePet, speciesId: 'nonexistent_mon' }], 'ranked_fair').ok,
    false,
    'reject unknown species',
  );

  // 4. Out-of-range level (0 and 101)
  assert.equal(validateRoster([{ ...basePet, level: 0 }], 'casual_free').ok, false, 'reject level 0');
  assert.equal(validateRoster([{ ...basePet, level: 101 }], 'casual_free').ok, false, 'reject level 101');

  // 5. Out-of-range IV (-1 and 32)
  assert.equal(
    validateRoster([{ ...basePet, ivs: { ...basePet.ivs, hp: -1 } }], 'casual_free').ok,
    false,
    'reject IV -1',
  );
  assert.equal(
    validateRoster([{ ...basePet, ivs: { ...basePet.ivs, spd: 32 } }], 'casual_free').ok,
    false,
    'reject IV 32',
  );

  // 6. Single EV 255 is accepted (= PVP_MAX_EV_SINGLE=255), while 256 is rejected
  const ev255Ok = validateRoster(
    [{ ...basePet, evs: { hp: 0, atk: 255, def: 0, spatk: 0, spdef: 0, spd: 255 } }],
    'ranked_fair',
  );
  assert.equal(ev255Ok.ok, true, 'accept single EV 255 in ranked_fair');
  const ev255CasualOk = validateRoster(
    [{ ...basePet, evs: { hp: 0, atk: 255, def: 0, spatk: 0, spdef: 0, spd: 255 } }],
    'casual_free',
  );
  assert.equal(ev255CasualOk.ok, true, 'accept single EV 255 in casual_free');
  const ev256 = validateRoster(
    [{ ...basePet, evs: { hp: 0, atk: 256, def: 0, spatk: 0, spdef: 0, spd: 0 } }],
    'ranked_fair',
  );
  assert.equal(ev256.ok, false, 'reject single EV 256 in ranked_fair');
  const ev256Casual = validateRoster(
    [{ ...basePet, evs: { hp: 0, atk: 256, def: 0, spatk: 0, spdef: 0, spd: 0 } }],
    'casual_free',
  );
  assert.equal(ev256Casual.ok, false, 'reject single EV 256 in casual_free');

  // 7. Total EV 511 (> 510)
  const ev511 = validateRoster(
    [{ ...basePet, evs: { hp: 1, atk: 255, def: 0, spatk: 255, spdef: 0, spd: 0 } }],
    'ranked_fair',
  );
  assert.equal(ev511.ok, false, 'reject total EV 511');

  // 8. Illegal move not in learnset/pre-evo pool
  const illegalMove = validateRoster(
    [{ ...basePet, skillIds: ['xiaoye_xiqu', 'fangqi_zhiliao'] }],
    'ranked_fair',
  );
  assert.equal(illegalMove.ok, false, 'reject illegal move for species');

  // 9. Duplicate move slot on same pet
  const dupMove = validateRoster(
    [{ ...basePet, skillIds: ['zhicai', 'zhicai'] }],
    'ranked_fair',
  );
  assert.equal(dupMove.ok, false, 'reject duplicate move');

  // 10. Invalid nature
  const badNature = validateRoster([{ ...basePet, nature: '不存在性格' }], 'ranked_fair');
  assert.equal(badNature.ok, false, 'reject unknown nature');

  // 11. Pre-evolution inherited move IS accepted (youyalu learns zhuangji -> huaguanlu keeps it!)
  const inherited = validateRoster(
    [{ ...basePet, skillIds: ['zhuangji', 'zhicai'] }],
    'casual_free',
  );
  assert.equal(inherited.ok, true, 'accept pre-evolution inherited move');

  // 12. ranked_fair ignores offline import flags, normalizes level to 100, IVs to 31, strips charms
  const firstCharm = CHARM_IDS[0] ?? null;
  const lowLvImported = {
    ...createSpriteInstance('youyalu', 12, {
      ivs: { hp: 5, atk: 6, def: 7, spatk: 8, spdef: 9, spd: 10 },
      evs: { hp: 0, atk: 0, def: 0, spatk: 255, spdef: 0, spd: 255 },
      nature: '谨慎',
      customSkills: ['zhuangji', 'xiaoye_xiqu'],
      charms: [firstCharm, null, null, null, null, null],
    }),
    offlineImported: true,
    importedFromOffline: true,
    isDemoMemory: true,
  };
  const fairNorm = validateRoster([lowLvImported], 'ranked_fair', {
    offlineImported: true,
    isDemoMemory: true,
  });
  assert.equal(fairNorm.ok, true, 'ranked_fair ignores offline import flag');
  if (fairNorm.ok) {
    const mon = fairNorm.normalizedParty[0]!;
    assert.equal(mon.level, 100, 'ranked_fair forces level 100');
    assert.deepEqual(mon.ivs, { hp: 31, atk: 31, def: 31, spatk: 31, spdef: 31, spd: 31 });
    assert.deepEqual(mon.charms, [null, null, null, null, null, null]);
    assert.equal(mon.hp, calcStats(mon).hp, 'starts at full Lv.100 HP');
  }

  // 13. validateFairBuilds accepts legal build (EV 255) & rejects EV 256
  const goodFair = validateFairBuilds([
    {
      speciesId: 'caojingshou',
      nature: '谨慎',
      evs: { hp: 0, atk: 0, def: 0, spatk: 255, spdef: 0, spd: 255 },
      skillIds: ['jisheng_zhongzi', 'daoren', 'zhicai', 'qingwu_feiyang'],
    },
  ]);
  assert.equal(goodFair.ok, true, 'validateFairBuilds accepts legal build');
  const badFair = validateFairBuilds([
    {
      speciesId: 'caojingshou',
      nature: '谨慎',
      evs: { hp: 0, atk: 0, def: 0, spatk: 256, spdef: 0, spd: 254 },
      skillIds: ['zhicai'],
    },
  ]);
  assert.equal(badFair.ok, false, 'validateFairBuilds rejects EV 256');
}

function testProtocolScenarios(): void {
  const db = new DatabaseSync(':memory:');
  const store = new PvpStore(db);
  const sched = createVirtualScheduler(1_765_000_000_000);
  let idSeq = 1;
  let codeSeq = 1;
  const mgr = new PvpRoomManager({
    store,
    scheduler: sched,
    idFactory: () => `scenario_${idSeq++}`,
    codeFactory: () => `CODE0${codeSeq++}`,
    seedFactory: () => 424242,
  });

  const a = makeClient(1, '阿宇');
  const b = makeClient(2, '小晴');
  const intruder = makeClient(3, '路人甲');
  a.register(mgr);
  b.register(mgr);
  intruder.register(mgr);

  const fairTeamA: PvpFairBuildEntry[] = [
    {
      speciesId: 'caojingshou',
      nature: '谨慎',
      evs: { hp: 0, atk: 0, def: 0, spatk: 255, spdef: 0, spd: 255 },
      skillIds: ['daoren', 'zhicai', 'jisheng_zhongzi', 'qingwu_feiyang'],
    },
    {
      speciesId: 'yanjingtu',
      nature: '固执',
      evs: { hp: 0, atk: 255, def: 0, spatk: 0, spdef: 0, spd: 255 },
      skillIds: getLegalSkillPool('yanjingtu', 100).slice(-4),
    },
  ];
  const fairTeamB: PvpFairBuildEntry[] = [
    {
      speciesId: 'shuijingxiong',
      nature: '大胆',
      evs: { hp: 255, atk: 0, def: 255, spatk: 0, spdef: 0, spd: 0 },
      skillIds: getLegalSkillPool('shuijingxiong', 100).slice(-4),
    },
    {
      speciesId: 'caojingshou',
      nature: '谨慎',
      evs: { hp: 0, atk: 0, def: 0, spatk: 255, spdef: 0, spd: 255 },
      skillIds: ['daoren', 'zhicai'],
    },
  ];

  // A. Friend room create, reject wrong code, reject self-join, valid join
  mgr.handleMessage(a.connId, { type: 'pvp_room_create', mode: 'ranked_fair', fairBuilds: fairTeamA });
  const created = a.inbox.find((m) => m.type === 'pvp_room_created');
  assert.ok(created && created.type === 'pvp_room_created', 'room created');
  assert.equal(created.roomCode, 'CODE01');

  mgr.handleMessage(b.connId, { type: 'pvp_room_join', roomCode: 'ZZZZZZ', fairBuilds: fairTeamB });
  assert.equal(b.errors.at(-1)?.code, 'ROOM_NOT_FOUND');

  mgr.handleMessage(a.connId, { type: 'pvp_room_join', roomCode: 'CODE01', fairBuilds: fairTeamA });
  assert.equal(a.errors.at(-1)?.code, 'ALREADY_HOSTING_ROOM');

  mgr.handleMessage(b.connId, { type: 'pvp_room_join', roomCode: 'CODE01', fairBuilds: fairTeamB });
  assert.ok(a.lastSnapshot && b.lastSnapshot, 'both received match_found snapshots');
  assertSnapshotPrivacy(a.lastSnapshot);
  assertSnapshotPrivacy(b.lastSnapshot);
  const roomId = a.lastSnapshot.roomId;

  // B. Anti-cheat action rejections
  mgr.handleMessage(intruder.connId, { type: 'pvp_action', roomId, turn: 1, action: 'skill', index: 0 });
  assert.equal(intruder.errors.at(-1)?.code, 'UNAUTHORIZED_ACTOR');

  mgr.handleMessage(a.connId, { type: 'pvp_action', roomId, turn: 99, action: 'skill', index: 0 });
  assert.equal(a.errors.at(-1)?.code, 'STALE_TURN');

  mgr.handleMessage(a.connId, { type: 'pvp_action', roomId, turn: 1, action: 'skill', index: 9 });
  assert.equal(a.errors.at(-1)?.code, 'INVALID_SKILL_INDEX');

  mgr.handleMessage(a.connId, { type: 'pvp_action', roomId, turn: 1, action: 'switch', index: 0 });
  assert.equal(a.errors.at(-1)?.code, 'ALREADY_ACTIVE');

  mgr.handleMessage(a.connId, JSON.stringify({ type: 'pvp_action', roomId, turn: -1, action: 'hack', index: 0 }));
  assert.equal(a.errors.at(-1)?.code, 'BAD_MESSAGE');

  // C. 20s turn timeout auto-fallback (only A submits, B lets clock run out)
  mgr.handleMessage(a.connId, { type: 'pvp_action', roomId, turn: 1, action: 'skill', index: 0 });
  // Duplicate submit in same turn rejected
  mgr.handleMessage(a.connId, { type: 'pvp_action', roomId, turn: 1, action: 'skill', index: 1 });
  assert.equal(a.errors.at(-1)?.code, 'ACTION_ALREADY_SUBMITTED');

  sched.advanceBy(PVP_TURN_TIMEOUT_MS);
  assert.equal(a.lastSnapshot.turn, 2, 'turn advanced on 20s timeout');
  assert.ok(
    a.events.some((e) => e.kind === 'timeout_auto' && e.side === 'p2'),
    'timeout_auto recorded for p2',
  );

  // Stale turn 1 rejected after turn advanced to 2
  mgr.handleMessage(a.connId, { type: 'pvp_action', roomId, turn: 1, action: 'skill', index: 0 });
  assert.equal(a.errors.at(-1)?.code, 'STALE_TURN');

  // D. Voluntary switch on turn 2
  mgr.handleMessage(a.connId, { type: 'pvp_action', roomId, turn: 2, action: 'switch', index: 1 });
  mgr.handleMessage(b.connId, { type: 'pvp_action', roomId, turn: 2, action: 'skill', index: 0 });
  assert.equal(a.lastSnapshot.p1.active.activeIndex, 1, 'voluntary switch took effect');

  // E. Disconnect + reconnect within 30s grace restores exact snapshot
  const snapBeforeDrop = structuredClone(a.lastSnapshot);
  mgr.handleDisconnect(a.connId);
  assert.ok(
    b.inbox.some((m) => m.type === 'pvp_opponent_status' && !m.connected),
    'opponent notified of disconnect',
  );
  sched.advanceBy(10_000); // Still inside 30s grace (and before 20s turn timer!)
  a.register(mgr);
  mgr.handleMessage(a.connId, { type: 'pvp_reconnect', roomId });
  const restored = a.inbox.at(-1);
  assert.ok(restored && restored.type === 'pvp_snapshot', 'reconnect returns pvp_snapshot');
  assert.equal(restored.snapshot.turn, snapBeforeDrop.turn);
  assert.equal(restored.snapshot.p1.active.activeIndex, snapBeforeDrop.p1.active.activeIndex);
  assert.equal(restored.snapshot.yourParty[0]?.hp, snapBeforeDrop.yourParty[0]?.hp);
  assert.equal(restored.snapshot.yourParty[1]?.hp, snapBeforeDrop.yourParty[1]?.hp);
  assert.equal(restored.snapshot.p1.connected, true);

  // F. Advance past original 30s mark — reconnect cancelled disconnect forfeit
  sched.advanceBy(25_000);
  assert.equal(a.getMatchEnd(), null, 'reconnected match was NOT forfeited');

  // G. Forfeit ends match cleanly & updates Elo
  mgr.handleMessage(b.connId, {
    type: 'pvp_action',
    roomId,
    turn: a.getSnap()!.turn,
    action: 'forfeit',
    index: 0,
  });
  const endA1 = a.getMatchEnd();
  const endB1 = b.getMatchEnd();
  assert.ok(endA1 && endB1, 'match ended after forfeit');
  assert.equal(endA1.reason, 'forfeit');
  assert.equal(endA1.winnerUserId, a.userId);
  assert.ok(endA1.ratingDelta > 0 && endB1.ratingDelta < 0, 'Elo updated');

  // H. Disconnect timeout expiry (30s) ends match with `disconnect_timeout`
  a.reset();
  b.reset();
  mgr.handleMessage(a.connId, { type: 'pvp_queue_join', mode: 'ranked_fair', fairBuilds: fairTeamA });
  mgr.handleMessage(b.connId, { type: 'pvp_queue_join', mode: 'ranked_fair', fairBuilds: fairTeamB });
  mgr.handleDisconnect(a.connId);
  sched.advanceBy(PVP_RECONNECT_GRACE_MS);
  const endB2 = b.getMatchEnd();
  assert.ok(endB2, 'opponent won on disconnect_timeout');
  assert.equal(endB2.reason, 'disconnect_timeout');
  assert.equal(endB2.winnerUserId, b.userId);

  // I. Immune damage === 1 & alternating speed tie check (mirror team with same species/EV/nature)
  const ghostMon = ALL_SPECIES.find((s) => s.types.includes('鬼'));
  const normalMoveMon = ALL_SPECIES.find((s) =>
    getLegalSkillPool(s.id, 100).some((id) => SKILLS[id]?.type === '普' && (SKILLS[id]?.power ?? 0) > 0),
  );
  if (ghostMon && normalMoveMon) {
    const normSkill = getLegalSkillPool(normalMoveMon.id, 100).find(
      (id) => SKILLS[id]?.type === '普' && (SKILLS[id]?.power ?? 0) > 0,
    )!;
    const ghostSkill = getLegalSkillPool(ghostMon.id, 100)[0]!;
    a.register(mgr);
    a.events.length = 0;
    a.lastMatchEnd = null;
    b.lastMatchEnd = null;
    mgr.handleMessage(a.connId, {
      type: 'pvp_queue_join',
      mode: 'ranked_fair',
      fairBuilds: [
        {
          speciesId: normalMoveMon.id,
          nature: '平常',
          evs: { hp: 0, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 255 },
          skillIds: [normSkill],
        },
      ],
    });
    mgr.handleMessage(b.connId, {
      type: 'pvp_queue_join',
      mode: 'ranked_fair',
      fairBuilds: [
        {
          speciesId: ghostMon.id,
          nature: '平常',
          evs: { hp: 255, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 },
          skillIds: [ghostSkill],
        },
      ],
    });
    const immRid = a.lastSnapshot!.roomId;
    mgr.handleMessage(a.connId, { type: 'pvp_action', roomId: immRid, turn: 1, action: 'skill', index: 0 });
    mgr.handleMessage(b.connId, { type: 'pvp_action', roomId: immRid, turn: 1, action: 'skill', index: 0 });
    const immEvt = a.events.find((e) => e.kind === 'damage' && e.effectivenessTag === 'immune');
    assert.ok(immEvt, 'immune hit recorded');
    assert.equal(immEvt.damage, 1, 'immune hit MUST deal exactly 1 damage');
    mgr.handleMessage(a.connId, { type: 'pvp_action', roomId: immRid, turn: a.lastSnapshot!.turn, action: 'forfeit', index: 0 });
  }

  // J. Alternating speed-tie rule in identical mirror matchup
  const mirrorTeam: PvpFairBuildEntry[] = [
    {
      speciesId: 'caojingshou',
      gender: 'M',
      nature: '平常',
      evs: { hp: 255, atk: 0, def: 255, spatk: 0, spdef: 0, spd: 0 },
      skillIds: ['jisheng_zhongzi'],
    },
  ];
  a.inbox.length = 0;
  b.inbox.length = 0;
  mgr.handleMessage(a.connId, { type: 'pvp_queue_join', mode: 'ranked_fair', fairBuilds: mirrorTeam });
  mgr.handleMessage(b.connId, { type: 'pvp_queue_join', mode: 'ranked_fair', fairBuilds: mirrorTeam });
  const tieRid = a.lastSnapshot!.roomId;
  mgr.handleMessage(a.connId, { type: 'pvp_action', roomId: tieRid, turn: 1, action: 'skill', index: 0 });
  mgr.handleMessage(b.connId, { type: 'pvp_action', roomId: tieRid, turn: 1, action: 'skill', index: 0 });
  mgr.handleMessage(a.connId, { type: 'pvp_action', roomId: tieRid, turn: 2, action: 'skill', index: 0 });
  mgr.handleMessage(b.connId, { type: 'pvp_action', roomId: tieRid, turn: 2, action: 'skill', index: 0 });
  const resolvedMsgs = a.inbox.filter((m) => m.type === 'pvp_turn_resolved');
  assert.equal(resolvedMsgs[0]?.wasSpeedTie, true, 'turn 1 speed tie detected');
  assert.equal(resolvedMsgs[1]?.wasSpeedTie, true, 'turn 2 speed tie detected');
  assert.equal(resolvedMsgs[0]?.order[0], 'p1', 'turn 1 p1 first');
  assert.equal(resolvedMsgs[1]?.order[0], 'p2', 'turn 2 p2 first (alternating!)');
  mgr.handleMessage(a.connId, { type: 'pvp_action', roomId: tieRid, turn: 3, action: 'forfeit', index: 0 });

  mgr.dispose();
  db.close();
}

function runSingleDeterminismMatch(seed: number): string {
  const sched = createVirtualScheduler(1_765_100_000_000);
  const mgr = new PvpRoomManager({
    scheduler: sched,
    idFactory: () => 'det_room',
    seedFactory: () => seed,
  });
  const rng = createSeededRng(seed ^ 0x9e3779b9);
  const t1 = buildRandomFairTeam(3, rng);
  const t2 = buildRandomFairTeam(3, rng);

  const p1 = makeClient(101, '镜像甲');
  const p2 = makeClient(102, '镜像乙');
  p1.register(mgr);
  p2.register(mgr);

  mgr.handleMessage(p1.connId, { type: 'pvp_queue_join', mode: 'ranked_fair', fairBuilds: t1 });
  mgr.handleMessage(p2.connId, { type: 'pvp_queue_join', mode: 'ranked_fair', fairBuilds: t2 });

  const botRng = createSeededRng(seed ^ 0x517cc1b7);
  const trace: unknown[] = [];
  while (!p1.lastMatchEnd) {
    const s1 = p1.lastSnapshot!;
    const s2 = p2.lastSnapshot!;
    const act1 = chooseBotAction(s1, botRng);
    const act2 = chooseBotAction(s2, botRng);
    if (act1) {
      mgr.handleMessage(p1.connId, {
        type: 'pvp_action',
        roomId: s1.roomId,
        turn: s1.turn,
        action: act1.action,
        index: act1.index,
      });
    }
    if (act2) {
      mgr.handleMessage(p2.connId, {
        type: 'pvp_action',
        roomId: s2.roomId,
        turn: s2.turn,
        action: act2.action,
        index: act2.index,
      });
    }
    trace.push({
      turn: p1.lastSnapshot?.turn,
      p1Hp: p1.lastSnapshot?.p1.party.map((m) => m.hp),
      p2Hp: p1.lastSnapshot?.p2.party.map((m) => m.hp),
    });
  }

  const digest = JSON.stringify({
    winner: p1.lastMatchEnd.winnerUserId,
    turns: p1.lastMatchEnd.turns,
    reason: p1.lastMatchEnd.reason,
    events: p1.events,
    trace,
  });
  mgr.dispose();
  return digest;
}

function test100Matches(): void {
  const db = new DatabaseSync(':memory:');
  const store = new PvpStore(db);
  const sched = createVirtualScheduler(1_765_200_000_000);
  let matchSeq = 0;

  const telemetryCounts = { pvp_queue: 0, pvp_match_end: 0, pvp_disconnect: 0 };
  const mgr = new PvpRoomManager({
    store,
    scheduler: sched,
    idFactory: () => `sim_match_${++matchSeq}`,
    seedFactory: (_rid, p1, p2) => ((matchSeq * 2654435761) ^ (p1 * 97) ^ (p2 * 31)) >>> 0,
    onTelemetry: (ev) => {
      telemetryCounts[ev] += 1;
    },
  });

  // Pool of 16 simulated trainers so Elo spreads naturally
  const clients = Array.from({ length: 16 }, (_, i) => makeClient(1001 + i, `选手${i + 1}`));
  for (const c of clients) c.register(mgr);

  const masterRng = createSeededRng(20261208);
  let rankedCount = 0;
  let casualCount = 0;
  let totalTurns = 0;
  let koEnds = 0;
  let drawEnds = 0;
  let forfeitEnds = 0;
  let timeoutAutos = 0;
  let forcedSwitches = 0;
  let mustSwitchRejectionChecked = false;
  let reconnectChecked = 0;

  for (let m = 0; m < 100; m++) {
    const mode: PvpMode = m < 60 ? 'ranked_fair' : 'casual_free';
    if (mode === 'ranked_fair') rankedCount += 1;
    else casualCount += 1;

    const idxA = Math.floor(masterRng() * clients.length);
    let idxB = Math.floor(masterRng() * clients.length);
    if (idxB === idxA) idxB = (idxA + 1) % clients.length;
    const p1 = clients[idxA]!;
    const p2 = clients[idxB]!;

    p1.reset();
    p2.reset();

    const size1 = 1 + Math.floor(masterRng() * 6);
    const size2 = 1 + Math.floor(masterRng() * 6);

    if (mode === 'ranked_fair') {
      const f1 = buildRandomFairTeam(size1, masterRng);
      const f2 = buildRandomFairTeam(size2, masterRng);
      mgr.handleMessage(p1.connId, { type: 'pvp_queue_join', mode, fairBuilds: f1 });
      mgr.handleMessage(p2.connId, { type: 'pvp_queue_join', mode, fairBuilds: f2 });
    } else {
      const c1 = buildRandomCasualParty(size1, masterRng);
      const c2 = buildRandomCasualParty(size2, masterRng);
      mgr.handleMessage(p1.connId, { type: 'pvp_queue_join', mode, party: c1 });
      mgr.handleMessage(p2.connId, { type: 'pvp_queue_join', mode, party: c2 });
    }

    const startSnap1 = p1.getSnap();
    const startSnap2 = p2.getSnap();
    assert.ok(startSnap1 && startSnap2, `match ${m + 1} started`);
    assert.equal(startSnap1.mode, mode);
    assert.equal(p1.errors.length, 0, `match ${m + 1} p1 no join error`);
    assert.equal(p2.errors.length, 0, `match ${m + 1} p2 no join error`);

    let safety = 0;
    while (!p1.getMatchEnd()) {
      safety += 1;
      assert.ok(safety <= 450, `match ${m + 1} exceeded loop safety cap`);
      const s1 = p1.getSnap()!;
      const s2 = p2.getSnap()!;
      assertSnapshotPrivacy(s1);
      assertSnapshotPrivacy(s2);

      // Verify illegal skill during forced switch at least once
      if (!mustSwitchRejectionChecked && s1.mustSwitch) {
        const beforeErr: number = p1.errors.length;
        mgr.handleMessage(p1.connId, {
          type: 'pvp_action',
          roomId: s1.roomId,
          turn: s1.turn,
          action: 'skill',
          index: 0,
        });
        assert.equal(p1.errors.length, beforeErr + 1);
        assert.equal(p1.errors.at(-1)?.code, 'MUST_SWITCH');
        mustSwitchRejectionChecked = true;
      }

      if (s1.mustSwitch) forcedSwitches += 1;
      if (s2.mustSwitch) forcedSwitches += 1;

      // Inject realistic brief disconnect + reconnect on every 10th match turn 2
      if (m % 10 === 0 && s1.turn === 2 && !s1.mustSwitch && !s2.mustSwitch) {
        mgr.handleDisconnect(p1.connId);
        sched.advanceBy(5_000);
        p1.register(mgr);
        mgr.handleMessage(p1.connId, { type: 'pvp_reconnect', roomId: s1.roomId });
        reconnectChecked += 1;
      }

      // Inject occasional 20s turn timeout auto-move
      if (m % 7 === 0 && s1.turn === 1) {
        const act1 = chooseBotAction(s1, masterRng);
        if (act1) {
          mgr.handleMessage(p1.connId, {
            type: 'pvp_action',
            roomId: s1.roomId,
            turn: s1.turn,
            action: act1.action,
            index: act1.index,
          });
        }
        sched.advanceBy(PVP_TURN_TIMEOUT_MS);
        continue;
      }

      // Advance simulated thinking time (1.5s)
      sched.advanceBy(1_500);

      const act1 = chooseBotAction(s1, masterRng);
      const act2 = chooseBotAction(s2, masterRng);
      if (act1) {
        mgr.handleMessage(p1.connId, {
          type: 'pvp_action',
          roomId: s1.roomId,
          turn: s1.turn,
          action: act1.action,
          index: act1.index,
        });
      }
      if (act2) {
        mgr.handleMessage(p2.connId, {
          type: 'pvp_action',
          roomId: s2.roomId,
          turn: s2.turn,
          action: act2.action,
          index: act2.index,
        });
      }
    }

    const end1 = p1.getMatchEnd()!;
    const end2 = p2.getMatchEnd();
    assert.ok(end2, `match ${m + 1} p2 received pvp_match_end`);
    assert.equal(end1.winnerUserId, end2.winnerUserId);
    assert.equal(end1.turns, end2.turns);
    assert.equal(end1.reason, end2.reason);

    if (mode === 'casual_free') {
      assert.equal(end1.ratingDelta, 0, 'casual_free keeps rating flat');
      assert.equal(end2.ratingDelta, 0, 'casual_free keeps rating flat');
    }

    totalTurns += end1.turns;
    if (end1.reason === 'ko') koEnds += 1;
    else if (end1.reason === 'draw') drawEnds += 1;
    else if (end1.reason === 'forfeit') forfeitEnds += 1;
    timeoutAutos += p1.events.filter((e) => e.kind === 'timeout_auto').length;
  }

  assert.equal(rankedCount, 60);
  assert.equal(casualCount, 40);
  assert.equal(mustSwitchRejectionChecked, true, 'verified MUST_SWITCH rejection');
  assert.ok(forcedSwitches > 0, 'exercised forced switches');
  assert.ok(timeoutAutos > 0, 'exercised 20s timeout auto-moves');
  assert.ok(reconnectChecked >= 5, 'exercised mid-match reconnects');
  assert.equal(mgr.getStats().activeRooms, 0, 'no leaked active rooms');
  assert.equal(sched.pendingCount(), 0, 'no leaked timers after all matches ended');

  // Verify SQLite persistence
  const totalRows = (
    db.prepare('SELECT COUNT(*) AS cnt FROM pvp_matches').get() as { cnt: number }
  ).cnt;
  assert.equal(totalRows, 100, 'all 100 matches persisted to pvp_matches');

  const rankedBoard = store.getLeaderboard('ranked_fair', { season: 'S0', limit: 50 });
  assert.ok(rankedBoard.length >= 10, 'ranked leaderboard populated');
  for (let i = 1; i < rankedBoard.length; i++) {
    assert.ok(
      rankedBoard[i - 1]!.rating >= rankedBoard[i]!.rating,
      'leaderboard sorted descending by rating',
    );
  }
  const recent = store.getRecentMatches({ limit: 15 });
  assert.equal(recent.length, 15, 'recent match history query works');

  // Verify Elo helper directly
  const eloEq = computeEloDelta(1000, 1000, 1);
  assert.equal(eloEq.deltaA, 16);
  assert.equal(eloEq.deltaB, -16);
  const eloDraw = computeEloDelta(1000, 1000, 0.5);
  assert.equal(eloDraw.deltaA, 0);
  assert.equal(eloDraw.deltaB, 0);

  assert.equal(telemetryCounts.pvp_queue, 200);
  assert.equal(telemetryCounts.pvp_match_end, 100);

  mgr.dispose();
  db.close();

  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        matchesSimulated: 100,
        rankedFair: rankedCount,
        casualFree: casualCount,
        koEnds,
        drawEnds,
        forfeitEnds,
        totalTurns,
        avgTurns: Number((totalTurns / 100).toFixed(2)),
        forcedSwitches,
        timeoutAutos,
        reconnectChecked,
        topRating: rankedBoard[0]?.rating ?? 1000,
        bottomRating: rankedBoard.at(-1)?.rating ?? 1000,
        sqliteMatchesPersisted: totalRows,
      },
      null,
      2,
    ),
  );
}

// Run all checks
testRosterValidation();
testProtocolScenarios();
const detA = runSingleDeterminismMatch(0x13572468);
const detB = runSingleDeterminismMatch(0x13572468);
assert.equal(detA, detB, 'same-seed PVP match must be byte-identical');
test100Matches();
