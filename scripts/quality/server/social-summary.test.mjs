import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createAppServer } from '../../../server/app.ts';
import {
  AppDatabase,
  LEADERBOARD_CP_FORMULA_VERSION,
  SAVE_SUMMARY_SCHEMA_VERSION,
} from '../../../server/db.ts';
import { decodeSnapshot, encodeDelta } from '../../../shared/saveCodec/index.ts';
import {
  CONTENT_TYPE_DELTA_BIN,
  CONTENT_TYPE_SNAPSHOT_BIN,
  sanitizeAvatar,
  sanitizeNickname,
  sanitizeServerName,
} from '../../../shared/protocol.ts';
import { SPECIES } from '../../../src/data/sprites.ts';
import { getSkill } from '../../../src/data/skills.ts';
import { calcStats, calcTrainerCp, createSpriteInstance } from '../../../src/engine/core.ts';
import { createDefaultV3State, createFreshSave } from '../../../src/engine/save.ts';

function makePet(speciesId, level, uid, extra = {}) {
  const pet = createSpriteInstance(speciesId, level);
  pet.uid = uid;
  pet.ivs = { hp: 26, atk: 26, def: 26, spatk: 26, spdef: 26, spd: 26 };
  pet.evs = { hp: 60, atk: 120, def: 40, spatk: 40, spdef: 40, spd: 120 };
  pet.skillPps = Object.fromEntries(pet.skillIds.map((id) => [id, getSkill(id).pp]));
  pet.hp = calcStats(pet).hp;
  return { ...pet, ...extra };
}

/**
 * Independent reference oracle matching the pre-fix full payload_json parsing semantics
 * for `extractTrainerMetrics` (used to verify 100% field-by-field equivalence).
 */
function referenceExtractMetrics(save, fallbackDisplayName) {
  const safeFallbackName = sanitizeNickname(fallbackDisplayName);
  if (!save || typeof save !== 'object') {
    return {
      nickname: safeFallbackName,
      gender: 'M',
      costumeId: 'starter_cap',
      starterId: 'youyalu',
      followerSpeciesId: null,
      followerShiny: false,
      badgeCount: 0,
      caughtCount: 0,
      totalPower: 0,
      highestLevel: 0,
      dreamTowerFloor: 0,
      honorLevel: 0,
      honorPoints: 0,
      serverName: '0001 源深镇',
      partyPreview: [],
    };
  }
  const party = Array.isArray(save.party)
    ? save.party.filter((p) => typeof p === 'object' && p !== null)
    : [];
  const storage = Array.isArray(save.storage)
    ? save.storage.filter((p) => typeof p === 'object' && p !== null)
    : [];
  const lead = party.find((p) => p.uid === save.followUid) ?? party[0];
  const avatar = sanitizeAvatar({
    gender: save.gender === 'F' ? 'F' : 'M',
    costumeId: save.equippedCostumeId || 'starter_cap',
    followerSpeciesId: lead ? lead.displaySpeciesId || lead.speciesId : null,
    followerShiny: Boolean(lead?.isShiny),
  });
  const caughtSet = new Set();
  if (Array.isArray(save.caughtSpecies)) {
    for (const sid of save.caughtSpecies) {
      if (typeof sid === 'string' && sid.trim().length > 0) caughtSet.add(sid);
    }
  }
  let highestLevel = 0;
  for (const pet of [...party, ...storage]) {
    if (typeof pet.level === 'number' && Number.isFinite(pet.level)) {
      const lv = Math.max(1, Math.min(100, Math.floor(pet.level)));
      if (lv > highestLevel) highestLevel = lv;
    }
  }
  const dreamTowerFloor = Math.max(
    0,
    Number.isFinite(Number(save.stats?.towerBestFloor ?? 0))
      ? Math.floor(Number(save.stats?.towerBestFloor ?? 0))
      : 0,
    Number.isFinite(Number(save.flags?.dreamTowerBest ?? 0))
      ? Math.floor(Number(save.flags?.dreamTowerBest ?? 0))
      : 0,
    Number.isFinite(Number(save.v3?.dreamTowerBest ?? 0))
      ? Math.floor(Number(save.v3?.dreamTowerBest ?? 0))
      : 0,
  );
  const baseHonor =
    typeof save.honor === 'number' && Number.isFinite(save.honor)
      ? Math.max(0, Math.floor(save.honor))
      : 0;
  const vipPoints =
    typeof save.v3?.honorVip?.points === 'number' && Number.isFinite(save.v3.honorVip.points)
      ? Math.max(0, Math.floor(save.v3.honorVip.points))
      : 0;
  const honorLevel =
    typeof save.v3?.honorVip?.level === 'number' && Number.isFinite(save.v3.honorVip.level)
      ? Math.max(0, Math.floor(save.v3.honorVip.level))
      : 0;
  const partyPreview = party.slice(0, 6).map((pet) => {
    const speciesId = typeof pet.speciesId === 'string' && pet.speciesId ? pet.speciesId : 'youyalu';
    const fallbackSpeciesName = SPECIES[speciesId]?.name ?? '精灵';
    const petNickname =
      typeof pet.nickname === 'string' && pet.nickname.trim().length > 0
        ? sanitizeNickname(pet.nickname, fallbackSpeciesName)
        : fallbackSpeciesName;
    const level =
      typeof pet.level === 'number' && Number.isFinite(pet.level)
        ? Math.max(1, Math.min(100, Math.floor(pet.level)))
        : 1;
    const crownGrade =
      typeof pet.crownGrade === 'number' && Number.isFinite(pet.crownGrade)
        ? Math.max(1, Math.min(5, Math.floor(pet.crownGrade)))
        : 3;
    return {
      speciesId,
      nickname: petNickname,
      level,
      crownGrade,
      isShiny: Boolean(pet.isShiny),
    };
  });

  // Compute totalPower matching computeSaveCombatPower
  let totalPower = 0;
  if (party.length > 0) {
    const normParty = party.slice(0, 6).map((p) => {
      const level =
        typeof p.level === 'number' && Number.isFinite(p.level)
          ? Math.max(1, Math.min(100, Math.floor(p.level)))
          : 1;
      const crownRaw =
        typeof p.crownGrade === 'number' && Number.isFinite(p.crownGrade)
          ? Math.max(1, Math.min(5, Math.floor(p.crownGrade)))
          : 3;
      const safeStat = (raw) => {
        const obj = typeof raw === 'object' && raw !== null ? raw : {};
        const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : 0);
        return { hp: n(obj.hp), atk: n(obj.atk), def: n(obj.def), spatk: n(obj.spatk), spdef: n(obj.spdef), spd: n(obj.spd) };
      };
      return {
        ...p,
        speciesId: typeof p.speciesId === 'string' && p.speciesId ? p.speciesId : 'youyalu',
        level,
        gender: p.gender === 'F' ? 'F' : 'M',
        nature: typeof p.nature === 'string' && p.nature ? p.nature : '平常',
        ivs: safeStat(p.ivs),
        evs: safeStat(p.evs),
        crownGrade: crownRaw,
        isShiny: Boolean(p.isShiny || crownRaw >= 5),
        charms: Array.isArray(p.charms) ? p.charms : [],
      };
    });
    try {
      const cp = calcTrainerCp({
        ...save,
        party: normParty,
        storage: Array.isArray(save.storage) ? save.storage : [],
        caughtSpecies: Array.isArray(save.caughtSpecies) ? save.caughtSpecies : [],
        ownedCostumes: Array.isArray(save.ownedCostumes) ? save.ownedCostumes : [],
        equippedCostumeId: typeof save.equippedCostumeId === 'string' ? save.equippedCostumeId : 'starter_cap',
      });
      if (typeof cp === 'number' && Number.isFinite(cp) && cp >= 0) {
        totalPower = Math.floor(cp);
      }
    } catch {
      let fallback = 0;
      for (const p of normParty) {
        const evTotal = p.evs.hp + p.evs.atk + p.evs.def + p.evs.spatk + p.evs.spdef + p.evs.spd;
        fallback += Math.round(
          p.level * 22 + p.crownGrade * 35 + (p.isShiny ? 60 : 0) + evTotal / 2,
        );
      }
      totalPower = Math.max(0, fallback);
    }
  }

  return {
    nickname: sanitizeNickname(save.playerName, safeFallbackName),
    gender: avatar.gender,
    costumeId: avatar.costumeId,
    starterId: typeof save.starterId === 'string' && save.starterId ? save.starterId : 'youyalu',
    followerSpeciesId: avatar.followerSpeciesId ?? null,
    followerShiny: Boolean(avatar.followerShiny),
    badgeCount: Array.isArray(save.badges) ? save.badges.length : 0,
    caughtCount: caughtSet.size,
    totalPower,
    highestLevel,
    dreamTowerFloor,
    honorLevel,
    honorPoints: baseHonor + vipPoints,
    serverName: sanitizeServerName(save.serverName) ?? '0001 源深镇',
    partyPreview,
  };
}

function makeV1SummaryJson(version, updatedAt, save) {
  return JSON.stringify({
    version,
    updatedAt,
    deleteTag: `"legacy_v1_${version}"`,
    gender: save.gender === 'F' ? 'F' : 'M',
    equippedCostumeId: save.equippedCostumeId || 'starter_cap',
    ...(save.followUid ? { followUid: save.followUid } : {}),
    ...(Array.isArray(save.party) && save.party.length > 0
      ? {
          partyPreview: save.party.slice(0, 6).flatMap((p) =>
            p && typeof p === 'object' && typeof p.uid === 'string' && typeof p.speciesId === 'string'
              ? [{ uid: p.uid, speciesId: p.speciesId, level: Math.max(1, Math.floor(p.level || 1)) }]
              : [],
          ),
        }
      : {}),
  });
}

test('social-summary equivalence: listFriends, getTrainerPublicCard, getUserDisplayNickname & getVerifiedWsProfile match full payload_json oracle across normal, PR#30 v1, NULL, stale-formula, multi-slot, stripped legacy, empty & corrupt saves with zero payload/updated_at mutation', (t) => {
  let nowMs = Date.UTC(2026, 11, 24, 10, 0, 0);
  const db = new AppDatabase(':memory:', () => nowMs);
  t.after(() => db.close());
  const raw = db.getRawDb();

  const createUser = (idx, displayName) => {
    const reg = db.createUser({
      username: `eq_u_${idx}`,
      password: 'Password123!',
      displayName,
      preferredQuwanId: String(81000000 + idx),
    });
    assert.equal(reg.ok, true);
    return reg.user;
  };

  const viewer = createUser(1, '观察者');
  const normalPeer = createUser(2, '普通账号');
  const v1Peer = createUser(3, 'V1老摘要');
  const nullPeer = createUser(4, '空摘要档');
  const staleFormulaPeer = createUser(5, '旧公式档');
  const multiSlotPeer = createUser(6, '多槽账号');
  const strippedPeer = createUser(7, '残缺老档Fallback');
  const emptyPeer = createUser(8, '无存档新号');
  const corruptPeer = createUser(9, '损坏存档');

  // 1. Normal rich save (v2 written directly by upsertSaveSlot)
  const normalSave = createFreshSave(0, '满配大佬', 'F', '0002 星光镇', 'huoxintu', normalPeer.quwanId);
  normalSave.equippedCostumeId = 'ice_penguin';
  normalSave.party = [
    makePet('yanjingtu', 77, 'p_lead', { nickname: '  小焰  ', crownGrade: 5, isShiny: true, displaySpeciesId: 'huoxintu' }),
    makePet('youyalu', 55, 'p_2', { crownGrade: 4, isShiny: false }),
  ];
  normalSave.storage = [makePet('boboxiong', 99, 'box_top')];
  normalSave.followUid = 'p_lead';
  normalSave.badges = ['b1', 'b2', 'b3', 'b4'];
  normalSave.caughtSpecies = ['yanjingtu', 'huoxintu', 'youyalu', 'youyalu', '', 'boboxiong'];
  normalSave.honor = 500;
  normalSave.stats = { ...normalSave.stats, towerBestFloor: 12 };
  normalSave.flags = { ...normalSave.flags, dreamTowerBest: 19 };
  normalSave.v3 = {
    ...createDefaultV3State('2026-12-24'),
    honorVip: { level: 4, points: 320, claimedRewards: [] },
    dreamTowerBest: 15,
  };
  assert.equal(db.upsertSaveSlot(normalPeer.id, 0, normalSave).ok, true);
  db.setUserAllowTownMirror(normalPeer.id, false);

  // 2. PR #30 v1 summary_json peer (non-NULL v1 without schemaVersion/trainer)
  nowMs += 10_000;
  const v1Save = createFreshSave(0, '老版本摘要', 'M', '0001 源深镇', 'youyalu', v1Peer.quwanId);
  v1Save.equippedCostumeId = 'cool_guy';
  v1Save.party = [makePet('youyalu', 64, 'v1_pet', { crownGrade: 4, isShiny: true })];
  v1Save.followUid = 'v1_pet';
  v1Save.badges = ['b1', 'b2'];
  v1Save.caughtSpecies = ['youyalu', 'huoxintu'];
  v1Save.honor = 123;
  assert.equal(db.upsertSaveSlot(v1Peer.id, 0, v1Save).ok, true);
  const v1Before = raw
    .prepare('SELECT version, row_rev, updated_at, payload_json FROM saves WHERE user_id = ? AND slot_index = 0')
    .get(v1Peer.id);
  raw
    .prepare('UPDATE saves SET summary_json = ? WHERE user_id = ? AND slot_index = 0')
    .run(makeV1SummaryJson(v1Before.version, v1Before.updated_at, JSON.parse(v1Before.payload_json)), v1Peer.id);

  // 3. NULL summary_json peer
  nowMs += 10_000;
  const nullSave = createFreshSave(0, '缺失摘要', 'F', '0003 翡翠湾', 'boboxiong', nullPeer.quwanId);
  nullSave.party = [makePet('boboxiong', 48, 'null_pet')];
  nullSave.followUid = 'null_pet';
  nullSave.badges = ['b1'];
  assert.equal(db.upsertSaveSlot(nullPeer.id, 0, nullSave).ok, true);
  const nullBefore = raw
    .prepare('SELECT version, row_rev, updated_at, payload_json FROM saves WHERE user_id = ? AND slot_index = 0')
    .get(nullPeer.id);
  raw.prepare('UPDATE saves SET summary_json = NULL WHERE user_id = ? AND slot_index = 0').run(nullPeer.id);

  // 4. Stale cpFormulaVersion in v2 summary_json (simulates future CP formula bump)
  nowMs += 10_000;
  const staleSave = createFreshSave(0, '旧战力公式', 'M', '0001 源深镇', 'huoxintu', staleFormulaPeer.quwanId);
  staleSave.party = [makePet('huoxintu', 50, 'stale_pet')];
  staleSave.followUid = 'stale_pet';
  assert.equal(db.upsertSaveSlot(staleFormulaPeer.id, 0, staleSave).ok, true);
  const staleRow = raw
    .prepare('SELECT version, row_rev, updated_at, payload_json, summary_json FROM saves WHERE user_id = ? AND slot_index = 0')
    .get(staleFormulaPeer.id);
  const tamperedSummary = JSON.parse(staleRow.summary_json);
  tamperedSummary.cpFormulaVersion = LEADERBOARD_CP_FORMULA_VERSION - 1;
  tamperedSummary.trainer.totalPower = 9999999; // stale bogus CP must NOT be served!
  raw
    .prepare('UPDATE saves SET summary_json = ? WHERE user_id = ? AND slot_index = 0')
    .run(JSON.stringify(tamperedSummary), staleFormulaPeer.id);

  // 5. Multi-slot peer: slot 0 & slot 1 share identical updated_at (slot 0 wins tie-break), slot 2 is newer!
  nowMs += 10_000;
  const slot0Save = createFreshSave(0, '槽零角色', 'M', '0001 源深镇', 'youyalu', multiSlotPeer.quwanId);
  slot0Save.party = [makePet('youyalu', 20, 'ms_0')];
  const slot1Save = createFreshSave(1, '槽一角色', 'F', '0002 星光镇', 'huoxintu', multiSlotPeer.quwanId);
  slot1Save.party = [makePet('huoxintu', 30, 'ms_1')];
  const slot2Save = createFreshSave(2, '槽二最新', 'F', '0003 翡翠湾', 'boboxiong', multiSlotPeer.quwanId);
  slot2Save.party = [makePet('boboxiong', 70, 'ms_2')];
  assert.equal(db.upsertSaveSlot(multiSlotPeer.id, 0, slot0Save).ok, true);
  assert.equal(db.upsertSaveSlot(multiSlotPeer.id, 1, slot1Save).ok, true);
  nowMs += 5_000;
  assert.equal(db.upsertSaveSlot(multiSlotPeer.id, 2, slot2Save).ok, true);

  // Check preferredSlotIndex priority: slot 1 explicit vs missing -> falls back to latest (slot 2)
  assert.equal(db.getUserDisplayNickname(multiSlotPeer.id, 'fallback', 1), '槽一角色');
  assert.equal(db.getUserDisplayNickname(multiSlotPeer.id, 'fallback'), '槽二最新');
  assert.equal(db.getVerifiedWsProfile(multiSlotPeer.id, 1)?.nickname, '槽一角色');
  assert.equal(db.getVerifiedWsProfile(multiSlotPeer.id, 1)?.avatar.followerSpeciesId, 'huoxintu');
  assert.equal(db.getVerifiedWsProfile(multiSlotPeer.id)?.nickname, '槽二最新');
  assert.equal(db.getVerifiedWsProfile(multiSlotPeer.id)?.avatar.followerSpeciesId, 'boboxiong');

  // Make slot 0 and slot 1 tie as latest (remove slot 2) -> smaller slot_index (0) MUST win!
  const multiSlots = db.listSaveSlots(multiSlotPeer.id);
  assert.equal(db.deleteSaveSlot(multiSlotPeer.id, 2, { ifMatch: multiSlots[2].deleteTag }), true);
  assert.equal(db.getUserDisplayNickname(multiSlotPeer.id, 'fallback'), '槽零角色');
  assert.equal(db.getVerifiedWsProfile(multiSlotPeer.id, 2)?.nickname, '槽零角色');

  // 6. Stripped partial legacy save (blank playerName -> user displayName fallback; malformed party items)
  nowMs += 10_000;
  const seedStripped = createFreshSave(0, '临时', 'M', '0001 源深镇', 'youyalu', strippedPeer.quwanId);
  assert.equal(db.upsertSaveSlot(strippedPeer.id, 0, seedStripped).ok, true);
  const strippedObj = {
    playerName: '   ',
    party: [
      { uid: 'ok', speciesId: 'huoxintu', nickname: '\u0001  ', level: 150, crownGrade: 9, isShiny: 1 },
      { speciesId: 'unknown_sp', level: -3, crownGrade: 0 },
      null,
      {},
    ],
    storage: [{ level: 44 }, null],
    caughtSpecies: ['a', '', null, 'a', 'b'],
    badges: ['b1'],
  };
  raw
    .prepare('UPDATE saves SET payload_json = ? WHERE user_id = ? AND slot_index = 0')
    .run(JSON.stringify(strippedObj), strippedPeer.id);
  const strippedBefore = raw
    .prepare('SELECT version, row_rev, updated_at, payload_json, summary_json FROM saves WHERE user_id = ? AND slot_index = 0')
    .get(strippedPeer.id);
  assert.equal(strippedBefore.summary_json, null, 'external SQL UPDATE must NULL summary_json via trigger');

  // 7. Corrupt JSON save
  nowMs += 10_000;
  const seedCorrupt = createFreshSave(0, '坏档', 'M', '0001 源深镇', 'youyalu', corruptPeer.quwanId);
  assert.equal(db.upsertSaveSlot(corruptPeer.id, 0, seedCorrupt).ok, true);
  raw
    .prepare("UPDATE saves SET payload_json = '{broken_json' WHERE user_id = ? AND slot_index = 0")
    .run(corruptPeer.id);

  // Add all peers as accepted friends of viewer (except corruptPeer as incoming pending to test pending requests too)
  for (const peer of [normalPeer, v1Peer, nullPeer, staleFormulaPeer, multiSlotPeer, strippedPeer, emptyPeer]) {
    nowMs += 1000;
    assert.equal(db.requestFriend(viewer.id, peer.quwanId).ok, true);
    assert.equal(db.respondFriendRequest(peer.id, viewer.quwanId, true).ok, true);
  }
  assert.equal(db.requestFriend(corruptPeer.id, viewer.quwanId).ok, true);

  const presence = (uid) =>
    uid === normalPeer.id
      ? { online: true, mapId: 'shanbei', serverName: '0099 实时线' }
      : { online: false, mapId: null, serverName: null };

  // Verify getTrainerPublicCard matches reference oracle 100% field-by-field for EVERY peer
  const peersToCheck = [
    { user: normalPeer, save: JSON.parse(raw.prepare('SELECT payload_json FROM saves WHERE user_id = ? AND slot_index = 0').get(normalPeer.id).payload_json) },
    { user: v1Peer, save: JSON.parse(v1Before.payload_json) },
    { user: nullPeer, save: JSON.parse(nullBefore.payload_json) },
    { user: staleFormulaPeer, save: JSON.parse(staleRow.payload_json) },
    { user: multiSlotPeer, save: JSON.parse(raw.prepare('SELECT payload_json FROM saves WHERE user_id = ? AND slot_index = 0').get(multiSlotPeer.id).payload_json) },
    { user: strippedPeer, save: strippedObj },
    { user: emptyPeer, save: null },
    { user: corruptPeer, save: null },
  ];

  for (const { user, save } of peersToCheck) {
    const res = db.getTrainerPublicCard(user.quwanId, viewer.id, presence);
    assert.ok(res, `expected trainer card for ${user.quwanId}`);
    const oracle = referenceExtractMetrics(save, user.displayName);
    const p = presence(user.id);
    assert.equal(res.card.quwanId, user.quwanId);
    assert.equal(res.card.nickname, oracle.nickname, `nickname mismatch for ${user.quwanId}`);
    assert.equal(res.card.gender, oracle.gender, `gender mismatch for ${user.quwanId}`);
    assert.equal(res.card.costumeId, oracle.costumeId, `costumeId mismatch for ${user.quwanId}`);
    assert.equal(res.card.starterId, oracle.starterId, `starterId mismatch for ${user.quwanId}`);
    assert.equal(res.card.followerSpeciesId, oracle.followerSpeciesId, `follower mismatch for ${user.quwanId}`);
    assert.equal(res.card.followerShiny, oracle.followerShiny, `followerShiny mismatch for ${user.quwanId}`);
    assert.equal(res.card.badgeCount, oracle.badgeCount, `badgeCount mismatch for ${user.quwanId}`);
    assert.equal(res.card.caughtCount, oracle.caughtCount, `caughtCount mismatch for ${user.quwanId}`);
    assert.equal(res.card.totalPower, oracle.totalPower, `totalPower mismatch for ${user.quwanId}`);
    assert.equal(res.card.highestLevel, oracle.highestLevel, `highestLevel mismatch for ${user.quwanId}`);
    assert.equal(res.card.dreamTowerFloor, oracle.dreamTowerFloor, `dreamTowerFloor mismatch for ${user.quwanId}`);
    assert.equal(res.card.honorLevel, oracle.honorLevel, `honorLevel mismatch for ${user.quwanId}`);
    assert.equal(res.card.honorPoints, oracle.honorPoints, `honorPoints mismatch for ${user.quwanId}`);
    assert.equal(res.card.serverName, p.online && p.serverName ? p.serverName : oracle.serverName);
    assert.equal(res.card.online, p.online);
    assert.equal(res.card.currentMapId, p.online ? p.mapId : null);
    assert.equal(res.card.allowTownMirror, user.id !== normalPeer.id);
    assert.deepEqual(res.card.partyPreview, oracle.partyPreview, `partyPreview mismatch for ${user.quwanId}`);
  }

  // Verify byte-level zero mutation of payload_json, updated_at, version, row_rev after lazy backfill!
  for (const [uid, before] of [
    [v1Peer.id, v1Before],
    [nullPeer.id, nullBefore],
    [staleFormulaPeer.id, staleRow],
    [strippedPeer.id, strippedBefore],
  ]) {
    const after = raw
      .prepare('SELECT version, row_rev, updated_at, payload_json, summary_json FROM saves WHERE user_id = ? AND slot_index = 0')
      .get(uid);
    assert.equal(after.payload_json, before.payload_json, `payload_json mutated for user ${uid}`);
    assert.equal(after.updated_at, before.updated_at, `updated_at mutated for user ${uid}`);
    assert.equal(after.version, before.version, `version mutated for user ${uid}`);
    assert.equal(after.row_rev, before.row_rev, `row_rev mutated for user ${uid}`);
    const parsedSummary = JSON.parse(after.summary_json);
    assert.equal(parsedSummary.schemaVersion, SAVE_SUMMARY_SCHEMA_VERSION);
    assert.equal(parsedSummary.cpFormulaVersion, LEADERBOARD_CP_FORMULA_VERSION);
    assert.ok(parsedSummary.trainer && typeof parsedSummary.trainer === 'object');
  }

  // Corrupt row still keeps summary_json NULL and does not throw
  const corruptAfter = raw
    .prepare('SELECT summary_json FROM saves WHERE user_id = ? AND slot_index = 0')
    .get(corruptPeer.id);
  assert.equal(corruptAfter.summary_json, null);

  // Verify listFriends matches oracle 100% AND executes ZERO payload_json queries in steady state (even for corruptPeer!)
  const preparedSqls = [];
  const origPrepare = raw.prepare.bind(raw);
  raw.prepare = (sql) => {
    preparedSqls.push(String(sql));
    return origPrepare(sql);
  };
  try {
    const list = db.listFriends(viewer.id, presence);
    assert.equal(list.friends.length, 7);
    assert.equal(list.incoming.length, 1);
    assert.equal(list.incoming[0].quwanId, corruptPeer.quwanId);
    assert.equal(list.incoming[0].nickname, sanitizeNickname(corruptPeer.displayName));
    // Online peer sorts first
    assert.equal(list.friends[0].quwanId, normalPeer.quwanId);
    for (const item of list.friends) {
      const target = peersToCheck.find((p) => p.user.quwanId === item.quwanId);
      assert.ok(target);
      const oracle = referenceExtractMetrics(target.save, target.user.displayName);
      const p = presence(target.user.id);
      assert.equal(item.nickname, oracle.nickname);
      assert.equal(item.gender, oracle.gender);
      assert.equal(item.costumeId, oracle.costumeId);
      assert.equal(item.followerSpeciesId, oracle.followerSpeciesId);
      assert.equal(item.followerShiny, oracle.followerShiny);
      assert.equal(item.badgeCount, oracle.badgeCount);
      assert.equal(item.caughtCount, oracle.caughtCount);
      assert.equal(item.totalPower, oracle.totalPower);
      assert.equal(item.serverName, p.online && p.serverName ? p.serverName : oracle.serverName);
    }
    const payloadReads = preparedSqls.filter((s) => s.includes('payload_json'));
    assert.equal(
      payloadReads.length,
      0,
      `steady-state listFriends must perform 0 payload_json reads, got: ${payloadReads.join(' | ')}`,
    );
  } finally {
    raw.prepare = origPrepare;
  }

  // Repairing corruptPeer via external SQL bumps row_rev -> immediately visible on next read!
  const repairedSave = createFreshSave(0, '已修复档', 'F', '0001 源深镇', 'huoxintu', corruptPeer.quwanId);
  raw
    .prepare('UPDATE saves SET player_name = ?, payload_json = ? WHERE user_id = ? AND slot_index = 0')
    .run('已修复档', JSON.stringify(repairedSave), corruptPeer.id);
  assert.equal(db.getTrainerPublicCard(corruptPeer.quwanId, viewer.id, presence)?.card.nickname, '已修复档');
});

test('social-summary direct-write maintenance: authoritative actions, mail credit, visit bless & mirror spar keep summary_json & payload_bin fresh without trigger wipe, while raw external SQL still invalidates', async (t) => {
  let nowMs = Date.UTC(2026, 11, 24, 12, 0, 0);
  const app = createAppServer({
    dbPath: ':memory:',
    now: () => nowMs,
    assetArchiveDir: null,
    heartbeatIntervalMs: 0,
    enforcePrivateSoloMaps: true,
  });
  const { url } = await app.listen(0, '127.0.0.1');
  t.after(() => app.close());
  const raw = app.db.getRawDb();

  const makeActor = async (idx, name) => {
    const reg = app.db.createUser({
      username: `dw_u_${idx}`,
      password: 'Password123!',
      preferredQuwanId: String(82000000 + idx),
    });
    assert.equal(reg.ok, true);
    const session = app.db.createSession(reg.user.id);
    const headers = {
      Authorization: `Bearer ${session.token}`,
      'X-Page-Account': String(reg.user.id),
      'Content-Type': 'application/json',
    };
    const req = async (route, body, methodOverride) => {
      const method = methodOverride ?? (body === undefined ? 'GET' : 'POST');
      const res = await fetch(`${url}/api/${route}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      return { status: res.status, headers: res.headers, data: await res.json() };
    };
    const created = await req('save/0/create', { playerName: name, gender: 'M', starterId: 'huoxintu' });
    assert.equal(created.status, 201);
    return { id: reg.user.id, quwanId: reg.user.quwanId, headers, req, save: created.data.save, version: created.data.version };
  };

  const viewer = await makeActor(1, '观战员');
  const actor = await makeActor(2, '直写玩家');
  // Make viewer & actor friends
  assert.equal((await viewer.req('friends/request', { quwanId: actor.quwanId })).status, 200);
  assert.equal((await actor.req('friends/respond', { quwanId: viewer.quwanId, accept: true })).status, 200);

  // Give actor enough pearls for shop/buy-costume + constellation-draw
  const funded = await actor.req(
    'save/0',
    { save: { ...actor.save, pearls: 80000 }, expectedVersion: actor.version },
    'PUT',
  );
  assert.equal(funded.status, 200);
  actor.version = funded.data.version;

  const inspectRow = (uid) =>
    raw
      .prepare('SELECT version, row_rev, dual_write_gen, updated_at, payload_bin, state_hash, summary_json FROM saves WHERE user_id = ? AND slot_index = 0')
      .get(uid);

  // 1. Authoritative action: shop/buy-costume -> summary_json & payload_bin MUST stay non-NULL and accurate
  nowMs += 5000;
  const buyRes = await actor.req('actions/shop/buy-costume', {
    slotIndex: 0,
    expectedVersion: actor.version,
    costumeId: 'ice_penguin',
    currency: 'pearls',
  });
  assert.equal(buyRes.status, 200, `buy-costume failed: ${JSON.stringify(buyRes.data)}`);
  actor.version = buyRes.data.version;
  const afterBuyRow = inspectRow(actor.id);
  assert.ok(typeof afterBuyRow.summary_json === 'string', 'buy-costume must preserve non-NULL summary_json');
  assert.ok(afterBuyRow.payload_bin instanceof Uint8Array, 'buy-costume must preserve fresh payload_bin');
  assert.ok(typeof afterBuyRow.state_hash === 'string' && afterBuyRow.state_hash.length === 16);
  const buySummary = JSON.parse(afterBuyRow.summary_json);
  assert.equal(buySummary.schemaVersion, SAVE_SUMMARY_SCHEMA_VERSION);
  assert.equal(buySummary.version, actor.version);
  assert.equal(buySummary.equippedCostumeId, 'ice_penguin');
  assert.equal(buySummary.trainer.costumeId, 'ice_penguin');

  // 2. Authoritative action: gacha/constellation-draw -> summary_json stays non-NULL
  nowMs += 5000;
  const drawRes = await actor.req('actions/gacha/constellation-draw', {
    slotIndex: 0,
    expectedVersion: actor.version,
    useVoucher: false,
  });
  assert.equal(drawRes.status, 200, `constellation-draw failed: ${JSON.stringify(drawRes.data)}`);
  actor.version = drawRes.data.version;
  const afterDrawRow = inspectRow(actor.id);
  assert.ok(typeof afterDrawRow.summary_json === 'string', 'constellation-draw must preserve non-NULL summary_json');
  assert.ok(afterDrawRow.payload_bin instanceof Uint8Array);
  assert.equal(JSON.parse(afterDrawRow.summary_json).version, actor.version);

  // Verify friends.list & social.trainerCard & world.mirrors reflect ice_penguin with ZERO payload_json SQL reads!
  const sqlLog = [];
  const origPrepare = raw.prepare.bind(raw);
  raw.prepare = (sql) => {
    sqlLog.push(String(sql));
    return origPrepare(sql);
  };
  try {
    const friendsRes = await viewer.req('friends');
    assert.equal(friendsRes.status, 200);
    assert.equal(friendsRes.data.friends[0].costumeId, 'ice_penguin');

    const cardRes = await viewer.req(`trainer/${actor.quwanId}`);
    assert.equal(cardRes.status, 200);
    assert.equal(cardRes.data.card.costumeId, 'ice_penguin');

    const mirrorRes = await viewer.req('world/mirrors?mapId=shanbei');
    assert.equal(mirrorRes.status, 200);
    assert.equal(mirrorRes.data.mirrors[0].avatar.costumeId, 'ice_penguin');

    const payloadReads = sqlLog.filter((s) => s.includes('payload_json'));
    assert.equal(payloadReads.length, 0, `expected 0 payload_json reads after authoritative actions, got: ${payloadReads.join(' | ')}`);
  } finally {
    raw.prepare = origPrepare;
  }

  // Binary GET + binary PATCH delta immediately after authoritative action works seamlessly!
  const binGet = await fetch(`${url}/api/save/0`, {
    headers: { ...actor.headers, Accept: CONTENT_TYPE_SNAPSHOT_BIN },
  });
  assert.equal(binGet.status, 200);
  assert.equal(binGet.headers.get('x-state-hash'), afterDrawRow.state_hash);
  const decodedAfterAction = decodeSnapshot(new Uint8Array(await binGet.arrayBuffer())).save;
  const deltaNext = { ...decodedAfterAction, pearls: decodedAfterAction.pearls + 7 };
  const delta = encodeDelta(decodedAfterAction, deltaNext, { expectedVersion: actor.version });
  const patchRes = await fetch(`${url}/api/save/0`, {
    method: 'PATCH',
    headers: {
      Authorization: actor.headers.Authorization,
      'X-Page-Account': actor.headers['X-Page-Account'],
      'Content-Type': CONTENT_TYPE_DELTA_BIN,
    },
    body: delta.frame,
  });
  assert.equal(patchRes.status, 200);
  actor.version = (await patchRes.json()).version;

  // 3. Mail save credit (claimPlayerMailWithSaveCredit) keeps summary_json & payload_bin fresh
  nowMs += 5000;
  const fb = await actor.req('feedback', { category: 'bug', message: '摘要保持测试' });
  assert.equal(fb.status, 201);
  const thanksMail = app.db.updateFeedbackStatus(fb.data.id, 'closed').mail;
  assert.ok(thanksMail && thanksMail.id);
  const claimed = await actor.req(`mails/${thanksMail.id}/claim`, { slotIndex: 0 });
  assert.equal(claimed.status, 200);
  actor.version = claimed.data.updatedSlot.version;
  const afterMailRow = inspectRow(actor.id);
  assert.ok(typeof afterMailRow.summary_json === 'string', 'mail credit must keep summary_json non-NULL');
  assert.equal(JSON.parse(afterMailRow.summary_json).version, actor.version);
  assert.ok(afterMailRow.payload_bin instanceof Uint8Array);

  // 4. Friend visit bless (blessFriendHome) keeps summary_json & payload_bin fresh
  nowMs += 5000;
  const blessed = await actor.req(`visit/${viewer.quwanId}/bless`, { action: 'like_home', slotIndex: 0 });
  assert.equal(blessed.status, 200);
  actor.version = blessed.data.updatedSlot.version;
  const afterBlessRow = inspectRow(actor.id);
  assert.ok(typeof afterBlessRow.summary_json === 'string', 'visit bless must keep summary_json non-NULL');
  assert.equal(JSON.parse(afterBlessRow.summary_json).version, actor.version);
  assert.ok(afterBlessRow.payload_bin instanceof Uint8Array);

  // 5. Town mirror spar reward (claimTownMirrorSparReward) keeps summary_json & payload_bin fresh
  nowMs += 5000;
  const sparReward = app.db.claimTownMirrorSparReward({
    challengerUserId: actor.id,
    targetUserId: viewer.id,
    rewardDate: '2026-12-24',
    matchId: 'mirror_m_summary_1',
    challengerSlot: app.db.getPvpSavedRoster(actor.id, 0).selectedSlot,
  });
  assert.equal(sparReward.updatedSlot?.slotIndex, 0);
  actor.version = sparReward.updatedSlot.version;
  const afterSparRow = inspectRow(actor.id);
  assert.ok(typeof afterSparRow.summary_json === 'string', 'mirror spar reward must keep summary_json non-NULL');
  assert.equal(JSON.parse(afterSparRow.summary_json).version, actor.version);
  assert.ok(afterSparRow.payload_bin instanceof Uint8Array);

  // Verify GET /api/saves deleteTag from summary_json still authorizes DELETE!
  const savesList = await actor.req('saves');
  assert.equal(savesList.status, 200);
  assert.equal(savesList.data.slots[0].deleteTag, JSON.parse(afterSparRow.summary_json).deleteTag);

  // 6. External raw SQL updating ONLY payload_json (or even forging stale summary_json without dual_write_gen bump)
  //    MUST still trigger tr_saves_invalidate_on_external_update to NULL summary_json & bump row_rev!
  const currentSave = app.db.getSaveSlot(actor.id, 0).save;
  const extSave = { ...currentSave, playerName: '外部直改名', equippedCostumeId: 'cool_guy' };
  const prevRowRev = afterSparRow.row_rev;
  raw
    .prepare('UPDATE saves SET payload_json = ?, summary_json = ? WHERE user_id = ? AND slot_index = 0')
    .run(JSON.stringify(extSave), afterSparRow.summary_json, actor.id);

  const afterExtRow = inspectRow(actor.id);
  assert.equal(afterExtRow.summary_json, null, 'external SQL without dual_write_gen bump MUST wipe summary_json');
  assert.equal(afterExtRow.payload_bin, null, 'external SQL without dual_write_gen bump MUST wipe payload_bin');
  assert.equal(afterExtRow.state_hash, null, 'external SQL without dual_write_gen bump MUST wipe state_hash');
  assert.equal(afterExtRow.row_rev, prevRowRev + 1, 'external SQL trigger MUST increment row_rev');

  // Next social read sees fresh external edit immediately (no stale read!) and lazily backfills v2
  const cardAfterExt = await viewer.req(`trainer/${actor.quwanId}`);
  assert.equal(cardAfterExt.status, 200);
  assert.equal(cardAfterExt.data.card.nickname, '外部直改名');
  assert.equal(cardAfterExt.data.card.costumeId, 'cool_guy');
  assert.ok(typeof inspectRow(actor.id).summary_json === 'string', 'lazy backfill restored v2 summary_json');
});

test('social-summary prod-scale EXPLAIN & upgrade: 500 users, 26 friends, 1.11MB saves, PR#30 v1 startup upgrade with 0 mutation, covering index idx_saves_user_summary & 0 payload_json reads after friend writes', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-social-scale-'));
  const dbPath = path.join(dir, 'prod-scale.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  // Build ~1.11MB heavy template + medium + standard saves
  const heavySaveTpl = createFreshSave(0, '大档', 'M', '0001 源深镇', 'huoxintu', '83000002');
  heavySaveTpl.party = [
    makePet('yanjingtu', 96, 'h_0'),
    makePet('huoxintu', 90, 'h_1'),
    makePet('youyalu', 88, 'h_2'),
  ];
  heavySaveTpl.followUid = 'h_0';
  heavySaveTpl.storage = Array.from({ length: 1200 }, (_, i) =>
    makePet(i % 2 === 0 ? 'huoxintu' : 'youyalu', 20 + (i % 60), `h_box_${i}`),
  );
  while (Buffer.byteLength(JSON.stringify(heavySaveTpl), 'utf8') < 1_110_000) {
    heavySaveTpl.storage.push(makePet('boboxiong', 50, `h_pad_${heavySaveTpl.storage.length}`));
  }
  const stdSaveTpl = createFreshSave(0, '普通', 'F', '0001 源深镇', 'youyalu', '83000020');
  stdSaveTpl.storage = Array.from({ length: 40 }, (_, i) => makePet('youyalu', 25, `s_box_${i}`));
  stdSaveTpl.party = [makePet('youyalu', 35, 's_0')];
  stdSaveTpl.followUid = 's_0';

  const seedDb = new AppDatabase(dbPath);
  const seedRaw = seedDb.getRawDb();
  const baseTs = Date.UTC(2026, 11, 24, 16, 0, 0);
  const beforeSnapshots = new Map();

  seedRaw.exec('BEGIN IMMEDIATE');
  const insUser = seedRaw.prepare(
    'INSERT INTO users (id, quwan_id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const insSave = seedRaw.prepare(`
    INSERT INTO saves (
      user_id, slot_index, version, player_name, server_name, map_id, starter_id,
      pearls, badge_count, updated_at, payload_json, summary_json, dual_write_gen, row_rev
    ) VALUES (?, ?, 3, ?, '0001 源深镇', 'shanbei', 'huoxintu', 1000, 2, ?, ?, ?, 1, 1)
  `);
  const insFriend = seedRaw.prepare(`
    INSERT INTO friendships (user_low_id, user_high_id, requester_id, status, created_at, updated_at)
    VALUES (?, ?, ?, 'accepted', ?, ?)
  `);

  const TOTAL_USERS = 500;
  for (let i = 1; i <= TOTAL_USERS; i++) {
    const qid = String(83000000 + i);
    const ts = new Date(baseTs - i * 10_000).toISOString();
    insUser.run(i, qid, `scale_soc_${i}`, `训练师${i}`, 'hash', ts);
    const tpl = i >= 2 && i <= 4 ? heavySaveTpl : stdSaveTpl;
    const save = { ...tpl, playerName: `好友${i}`, quwanId: qid, updatedAt: ts };
    const payloadJson = JSON.stringify(save);
    // Simulate PR #30 DB: 499 rows have v1 summary_json, 1 row (user 2) has NULL
    const v1Summary = i === 2 ? null : makeV1SummaryJson(3, ts, save);
    insSave.run(i, 0, save.playerName, ts, payloadJson, v1Summary);
    beforeSnapshots.set(`${i}:0`, { payload_json: payloadJson, updated_at: ts, version: 3, row_rev: 1 });

    // Give user 200 (right at SCAN_BATCH_SIZE=200 boundary!) 3 slots to prove batch boundary splitting never skips slots
    if (i === 199 || i === 200 || i === 201) {
      for (const extraSlot of [1, 2]) {
        const extraTs = new Date(baseTs - i * 10_000 - extraSlot * 60_000).toISOString();
        const extraSave = { ...stdSaveTpl, slotIndex: extraSlot, playerName: `多槽${i}_${extraSlot}`, quwanId: qid, updatedAt: extraTs };
        const extraJson = JSON.stringify(extraSave);
        insSave.run(i, extraSlot, extraSave.playerName, extraTs, extraJson, makeV1SummaryJson(3, extraTs, extraSave));
        beforeSnapshots.set(`${i}:${extraSlot}`, { payload_json: extraJson, updated_at: extraTs, version: 3, row_rev: 1 });
      }
    }
  }
  for (let fid = 2; fid <= 27; fid++) {
    const ts = new Date(baseTs - fid * 1000).toISOString();
    insFriend.run(1, fid, 1, ts, ts);
  }
  seedRaw.exec('COMMIT');
  seedRaw.exec('DROP INDEX IF EXISTS idx_saves_user_summary');
  seedDb.close();

  // First open: creates idx_saves_user_summary & upgrades all PR #30 v1 + NULL rows to v2 without mutating payload_json/updated_at
  const db = new AppDatabase(dbPath);
  t.after(() => db.close());
  const raw = db.getRawDb();

  const upgradedRows = raw
    .prepare('SELECT user_id, slot_index, version, row_rev, updated_at, payload_json, summary_json FROM saves')
    .all();
  assert.equal(upgradedRows.length, beforeSnapshots.size);
  for (const r of upgradedRows) {
    const prev = beforeSnapshots.get(`${r.user_id}:${r.slot_index}`);
    assert.ok(prev);
    assert.equal(r.payload_json, prev.payload_json, `payload_json mutated for ${r.user_id}:${r.slot_index}`);
    assert.equal(r.updated_at, prev.updated_at, `updated_at mutated for ${r.user_id}:${r.slot_index}`);
    assert.equal(r.version, prev.version);
    assert.equal(r.row_rev, prev.row_rev);
    const parsed = JSON.parse(r.summary_json);
    assert.equal(parsed.schemaVersion, SAVE_SUMMARY_SCHEMA_VERSION, `row ${r.user_id}:${r.slot_index} was not upgraded to v2`);
    assert.equal(parsed.cpFormulaVersion, LEADERBOARD_CP_FORMULA_VERSION);
  }

  // Verify EXPLAIN QUERY PLAN before & after ANALYZE
  const queries = {
    trainerCardLatest: {
      sql: 'SELECT user_id, slot_index, version, row_rev, updated_at, summary_json FROM saves WHERE user_id = ? ORDER BY updated_at DESC, slot_index ASC LIMIT 1',
      args: [2],
    },
    preferredOrLatest: {
      sql: 'SELECT user_id, slot_index, version, row_rev, updated_at, summary_json FROM saves WHERE user_id = ? ORDER BY updated_at DESC, slot_index ASC',
      args: [200],
    },
    friendsBatch: {
      sql: `SELECT user_id, slot_index, version, row_rev, updated_at, summary_json FROM saves WHERE user_id IN (${Array.from({ length: 26 }, () => '?').join(', ')})`,
      args: Array.from({ length: 26 }, (_, k) => k + 2),
    },
    townMirrorSingleUser: {
      sql: `SELECT s.user_id, s.slot_index, s.version, s.row_rev, u.quwan_id, s.player_name, s.map_id, s.badge_count, s.updated_at, s.summary_json,
                   l.total_power AS lb_total_power, l.gender AS lb_gender, l.costume_id AS lb_costume_id
            FROM saves s
            JOIN users u ON u.id = s.user_id
            LEFT JOIN user_town_mirror_prefs p ON p.user_id = s.user_id
            LEFT JOIN leaderboard_scores l ON l.user_id = s.user_id AND l.slot_index = s.slot_index
            WHERE s.user_id = ? AND +s.slot_index IN (0, 1, 2) AND COALESCE(p.allow_town_mirror, 1) = 1`,
      args: [2],
    },
    backfillScan: {
      sql: `SELECT s.user_id, s.slot_index, s.version, s.updated_at, s.row_rev, s.summary_json
            FROM saves s
            CROSS JOIN users u ON u.id = s.user_id
            WHERE s.user_id > ? AND +s.slot_index IN (0, 1, 2)
            ORDER BY s.user_id ASC, s.updated_at DESC, s.slot_index ASC
            LIMIT 200`,
      args: [-1],
    },
  };

  for (const phase of ['before_analyze', 'after_analyze']) {
    if (phase === 'after_analyze') raw.exec('ANALYZE');
    for (const [name, q] of Object.entries(queries)) {
      const details = raw.prepare(`EXPLAIN QUERY PLAN ${q.sql}`).all(...q.args).map((r) => String(r.detail));
      assert.ok(
        details.some((d) => d.includes('USING COVERING INDEX idx_saves_user_summary')),
        `[${phase}] ${name} must use COVERING INDEX idx_saves_user_summary, got: ${details.join(' | ')}`,
      );
      assert.ok(
        !details.some((d) => d.includes('USE TEMP B-TREE FOR ORDER BY')),
        `[${phase}] ${name} must NOT use TEMP B-TREE FOR ORDER BY: ${details.join(' | ')}`,
      );
      assert.ok(
        !details.some((d) => /^SCAN (saves|s)$/.test(d.trim())),
        `[${phase}] ${name} must NOT full-scan saves: ${details.join(' | ')}`,
      );
    }
  }

  // Simulate heavy 1.11MB friends (2, 3, 4) saving new data (invalidating cache), then measure listFriends & getTrainerPublicCard
  for (const fid of [2, 3, 4]) {
    const slot = db.getSaveSlot(fid, 0);
    slot.save.pearls += 50;
    assert.equal(db.upsertSaveSlot(fid, 0, slot.save, slot.version).ok, true);
  }

  const presence = () => ({ online: false, mapId: null, serverName: null });
  const preparedSqls = [];
  const origPrepare = raw.prepare.bind(raw);
  raw.prepare = (sql) => {
    preparedSqls.push(String(sql));
    return origPrepare(sql);
  };
  try {
    const tList0 = performance.now();
    const list = db.listFriends(1, presence);
    const listMs = performance.now() - tList0;
    assert.equal(list.friends.length, 26);
    assert.ok(listMs < 50, `post-write listFriends(26 friends, 3x1.11MB) should be fast, got ${listMs.toFixed(2)}ms`);

    const tCard0 = performance.now();
    const card = db.getTrainerPublicCard('83000002', 1, presence);
    const cardMs = performance.now() - tCard0;
    assert.ok(card && card.card.partyPreview.length === 3);
    assert.ok(cardMs < 25, `post-write getTrainerPublicCard(1.11MB) should be fast, got ${cardMs.toFixed(2)}ms`);

    const wsProfile = db.getVerifiedWsProfile(2);
    assert.equal(wsProfile?.nickname, '好友2');
    const nick = db.getUserDisplayNickname(2, 'fallback');
    assert.equal(nick, '好友2');

    const payloadReads = preparedSqls.filter((s) => s.includes('payload_json'));
    assert.equal(
      payloadReads.length,
      0,
      `post-write social reads must execute 0 payload_json queries, got: ${payloadReads.join(' | ')}`,
    );
  } finally {
    raw.prepare = origPrepare;
  }

  // Idempotent second restart must NOT touch payload_json or mutate any row
  const db2 = new AppDatabase(dbPath);
  db2.close();
  const rawAfter = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const countV2 = rawAfter
      .prepare('SELECT COUNT(*) AS c FROM saves WHERE summary_json LIKE ?')
      .get(`%"schemaVersion":${SAVE_SUMMARY_SCHEMA_VERSION}%`).c;
    assert.equal(Number(countV2), beforeSnapshots.size);
  } finally {
    rawAfter.close();
  }
});
