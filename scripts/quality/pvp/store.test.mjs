import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import {
  PvpStore, PVP_DEFAULT_SEASON, PVP_DEFAULT_RATING, PVP_MIN_RATING, PVP_DEFAULT_ELO_K, computeEloDelta,
} from '../../../server/pvp/store.ts';

const instant = Date.UTC(2025, 4, 2);
const createdAt = new Date(instant).toISOString();
const ranked = 'ranked_fair';
const casual = 'casual_free';
const record = { id: 'match-a', mode: ranked, p1UserId: 1, p2UserId: 2, winnerUserId: 1, turns: 8, durationMs: 2500 };
const initial = { season: 'S0', mode: ranked, rating: 1000, wins: 0, losses: 0, updatedAt: createdAt };
function court(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = new PvpStore(db, { now: () => instant });
  return { db, store };
}

test('Elo adjustments use a skill difference, optional K factor and minimum rating', () => {
  assert.equal(PVP_DEFAULT_SEASON, 'S0');
  assert.equal(PVP_DEFAULT_RATING, 1000);
  assert.equal(PVP_MIN_RATING, 100);
  assert.equal(PVP_DEFAULT_ELO_K, 32);
  for (const [input, result] of [
    [[1000, 1000, 1], [1016, 984, 16, -16]], [[1000, 1000, 0], [984, 1016, -16, 16]],
    [[1200, 800, 0.5], [1187, 813, -13, 13]], [[1200, 800, 0], [1171, 829, -29, 29]],
    [[1250, 780, 0.5, 12], [1245, 785, -5, 5]], [[101, 101, 0], [100, 117, -1, 16]],
    [[101, 101, 1], [117, 100, 16, -1]],
  ]) {
    const [nextA, nextB, deltaA, deltaB] = result;
    assert.deepEqual(computeEloDelta(...input), { nextA, nextB, deltaA, deltaB });
  }
});

test('matches update both ratings once and keep seasons and casual records separate', (t) => {
  const { store, db } = court(t);
  assert.deepEqual(store.getRating(1, ranked), { ...initial, userId: 1 });
  assert.deepEqual(store.getLeaderboard(ranked), []);
  assert.deepEqual(store.recordMatchAndUpdateRatings({ ...record, durationMs: 2500.9, turns: 8.1 }), {
    match: { ...record, createdAt }, p1Before: 1000, p1After: 1016, p1Delta: 16,
    p2Before: 1000, p2After: 984, p2Delta: -16,
  });
  assert.throws(() => store.recordMatchAndUpdateRatings(record), /UNIQUE/);
  assert.deepEqual(store.getRating(1, ranked), { ...initial, userId: 1, rating: 1016, wins: 1 });
  assert.deepEqual(store.getRating(2, ranked), { ...initial, userId: 2, rating: 984, losses: 1 });
  const after = new Date(instant + 123).toISOString();
  const draw = store.recordMatchAndUpdateRatings({ ...record, id: 'draw', winnerUserId: null, turns: -2, durationMs: -150, createdAt: after });
  assert.deepEqual(draw.match, { ...record, id: 'draw', winnerUserId: null, turns: 0, durationMs: 0, createdAt: after });
  assert.deepEqual(store.getRating(1, ranked), { ...initial, userId: 1, rating: 1015, wins: 1, updatedAt: after });
  assert.deepEqual(store.getRating(2, ranked), { ...initial, userId: 2, rating: 985, losses: 1, updatedAt: after });
  const reversed = store.recordMatchAndUpdateRatings({ ...record, id: 'other-wins', winnerUserId: 2 });
  assert.deepEqual([reversed.p1Before, reversed.p1After, reversed.p2After], [1015, 998, 1002]);
  assert.deepEqual(store.getRating(1, ranked), { ...initial, userId: 1, rating: 998, wins: 1, losses: 1 });
  assert.deepEqual(store.getRating(2, ranked), { ...initial, userId: 2, rating: 1002, wins: 1, losses: 1 });
  const free = store.recordMatchAndUpdateRatings({ ...record, id: 'free', mode: casual, season: 'practice' });
  assert.deepEqual([free.p1Before, free.p1After, free.p1Delta, free.p2Before, free.p2After, free.p2Delta], [1000, 1000, 0, 1000, 1000, 0]);
  assert.deepEqual(store.getRating(1, casual, 'practice'), { ...initial, userId: 1, season: 'practice', mode: casual, wins: 1 });
  assert.deepEqual(store.getRating(1, casual), { ...initial, userId: 1, mode: casual });
  const [winner] = store.getLeaderboard(casual, { season: 'practice' });
  assert.deepEqual(winner, { ...initial, userId: 1, mode: casual, season: 'practice', wins: 1, rank: 1, nickname: '训练师 #1', quwanId: '1', winRate: 100 });
  const reopened = new PvpStore(db);
  assert.deepEqual(reopened.getRating(1, ranked), store.getRating(1, ranked));
  assert.equal(reopened.getRecentMatches().length, 4);
});

test('leaderboards use stable tiebreaks, public aliases and rounded win percentages', (t) => {
  const { store, db } = court(t);
  const insert = db.prepare("INSERT INTO pvp_ratings VALUES (?,'S0','ranked_fair',?,?,?,?)");
  for (const row of [[1, 1200, 1, 2], [2, 1200, 1, 1], [3, 1200, 3, 4], [4, 1300, 0, 0], [5, 1200, 1, 2]]) {
    insert.run(...row, createdAt);
  }
  const rows = store.getLeaderboard(ranked);
  assert.ok(rows.every((row) => row.mode === ranked));
  assert.deepEqual(rows.map(({ userId, rank, winRate }) => [userId, rank, winRate]), [
    [4, 1, 0], [3, 2, 42.9], [2, 3, 50], [1, 4, 33.3], [5, 5, 33.3],
  ]);
  assert.deepEqual(store.getLeaderboard(ranked, { limit: -1 }), rows.slice(0, 1));
  assert.deepEqual(store.getLeaderboard(ranked, { limit: 2.9 }), rows.slice(0, 2));
  db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, display_name TEXT, quwan_id TEXT);" +
    "INSERT INTO users VALUES (4,'  冠军  ',' local-winner '),(3,'   ','') ");
  const [first, second] = store.getLeaderboard(ranked);
  assert.deepEqual(first, { ...rows[0], nickname: '冠军', quwanId: 'local-winner' });
  assert.deepEqual(second, rows[1]);
  assert.equal(store.getLeaderboard(ranked, { season: 'S1' }).length, 0);
});

test('match history is newest first and filters both seats without leaking other results', (t) => {
  const { store, db } = court(t);
  store.recordMatchAndUpdateRatings(record);
  store.recordMatchAndUpdateRatings({ ...record, id: 'b', winnerUserId: 2, mode: casual });
  store.recordMatchAndUpdateRatings({ ...record, id: 'c', winnerUserId: null, p1UserId: 3, p2UserId: 4 });
  const matches = store.getRecentMatches();
  assert.deepEqual(matches.map((m) => m.mode), [ranked, casual, ranked]);
  assert.deepEqual(matches.map((m) => m.id), ['c', 'b', 'match-a']);
  assert.deepEqual(matches[1], {
    ...record, id: 'b', winnerUserId: 2, mode: casual, createdAt, p1Nickname: '训练师 #1', p2Nickname: '训练师 #2',
    p1QuwanId: '1', p2QuwanId: '2',
  });
  assert.deepEqual(store.getRecentMatches({ userId: 1, limit: 0 }), [matches[1]]);
  assert.deepEqual(store.getRecentMatches({ mode: ranked, userId: 2 }), [matches[2]]);
  assert.deepEqual(store.getRecentMatches({ mode: casual, limit: 1.9 }), [matches[1]]);
  assert.deepEqual(store.getRecentMatches({ userId: 1.5 }), matches);
  db.exec("CREATE TABLE users(id INTEGER PRIMARY KEY,display_name TEXT,quwan_id TEXT);" +
    "INSERT INTO users VALUES(1,'  甲  ','one '),(2,'  乙  ',' two')");
  assert.deepEqual(store.getRecentMatches({ mode: ranked, userId: 2 }), [{
    ...matches[2], p1Nickname: '甲', p2Nickname: '乙', p1QuwanId: 'one', p2QuwanId: 'two',
  }]);
  assert.deepEqual(store.getRecentMatches({ userId: 4 }), [matches[0]]);
});

test('a rejected second rating rolls back the match and first rating together', (t) => {
  const { store, db } = court(t);
  for (const mode of ['ABORT', 'ROLLBACK']) {
    db.exec("CREATE TRIGGER fail BEFORE INSERT ON pvp_ratings WHEN NEW.user_id=2 BEGIN SELECT RAISE(" + mode + ",'rejected result');END");
    assert.throws(() => store.recordMatchAndUpdateRatings(record), /rejected result/);
    assert.deepEqual(store.getRecentMatches(), []);
    assert.deepEqual(store.getLeaderboard(ranked), []);
    db.exec('DROP TRIGGER fail');
  }
  store.recordMatchAndUpdateRatings({ ...record, p2UserId: 1 });
  assert.equal(store.getLeaderboard(ranked).length, 1);
  assert.equal(store.getRating(1, ranked).wins, 1);
});

test('fair builds survive reopening, malformed payloads fall back and users keep independent teams', (t) => {
  const { store, db } = court(t);
  const empty = { builds: [], updatedAt: null };
  const team = [{ speciesId: 'huoxintu' }];
  assert.deepEqual(store.getFairTeam(1), empty);
  assert.deepEqual(store.saveFairTeam(1, team), { builds: team, updatedAt: createdAt });
  const reopened = new PvpStore(db);
  assert.deepEqual(reopened.getFairTeam(1), { builds: team, updatedAt: createdAt });
  assert.deepEqual(reopened.getFairTeam(2), empty);
  const later = new Date(instant + 5000).toISOString();
  reopened.saveFairTeam(1, [], later);
  assert.deepEqual(store.getFairTeam(1), { builds: [], updatedAt: later });
  for (const bad of ['{', '{}', 'null']) {
    db.prepare('UPDATE pvp_fair_teams SET builds_json=? WHERE user_id=1').run(bad);
    assert.deepEqual(store.getFairTeam(1), empty);
  }
});
