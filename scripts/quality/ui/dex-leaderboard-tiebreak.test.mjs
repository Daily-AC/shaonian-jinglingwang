import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { all, click, unmount } from '../dom.mjs';
import { island } from '../server/island.mjs';
import {
  POKEDEX_LEADERBOARD_RANK_KEYS,
  POKEDEX_LEADERBOARD_TIEBREAK_COPY,
} from '../../../shared/protocol.ts';
import { GlobalLeaderboardModal } from '../../../src/components/SocialModals.tsx';
import { club, text } from './social-bridge.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');

const tab = (index) => click(all('.v2-kit-tabs button')[index]);

function seedSave(site, userId, save, slot = 0) {
  const res = site.db
    .getRawDb()
    .prepare('UPDATE saves SET payload_json = ? WHERE user_id = ? AND slot_index = ?')
    .run(JSON.stringify(save), userId, slot);
  assert.equal(res.changes, 1);
}

test('backend pokedex leaderboard sorts strictly by caught_count DESC, badge_count DESC, user_id ASC', async (t) => {
  const site = await island(t);
  const u1 = site.user(1);
  const u2 = site.user(2);
  const u3 = site.user(3);
  const u4 = site.user(4);

  const s1 = await u1.create(0, { playerName: '早注册高配', gender: 'M', starterId: 'huoxintu' });
  await u1.create(1, { playerName: '早注册副档', gender: 'M', starterId: 'huoxintu' });
  const s2 = await u2.create(0, { playerName: '徽章领先', gender: 'F', starterId: 'huoxintu' });
  const s3 = await u3.create(0, { playerName: '晚注册高战力', gender: 'M', starterId: 'huoxintu' });
  const s4 = await u4.create(0, { playerName: '图鉴第一', gender: 'F', starterId: 'huoxintu' });

  const makeParty = (level) => [{ ...s1.save.party[0], level }];

  // u1 slot 0: 5 dex, 2 badges, Lv.10 (lower power)
  seedSave(site, 1, {
    ...s1.save,
    playerName: '早注册同分',
    caughtSpecies: ['a', 'b', 'c', 'd', 'e'],
    badges: ['b1', 'b2'],
    party: makeParty(10),
  }, 0);
  // u1 slot 1: only 3 dex, 8 badges -> per-account dedup must pick slot 0 (5 dex > 3 dex)
  seedSave(site, 1, {
    ...s1.save,
    playerName: '早注册副档',
    caughtSpecies: ['a', 'b', 'c'],
    badges: ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8'],
    party: makeParty(99),
  }, 1);
  // u2: 5 dex, 4 badges, Lv.5 -> ties on dex with u1/u3, wins tie-break 1 on badges despite lowest power & later user_id
  seedSave(site, 2, {
    ...s2.save,
    playerName: '徽章领先',
    caughtSpecies: ['a', 'b', 'c', 'd', 'e'],
    badges: ['b1', 'b2', 'b3', 'b4'],
    party: makeParty(5),
  });
  // u3: 5 dex, 2 badges, Lv.100 (much higher total_power than u1) -> ties on dex & badges with u1, MUST rank AFTER u1 by user_id ASC
  seedSave(site, 3, {
    ...s3.save,
    playerName: '晚注册高战力',
    caughtSpecies: ['a', 'b', 'c', 'd', 'e'],
    badges: ['b1', 'b2'],
    party: makeParty(100),
  });
  // u4: 6 dex, 0 badges, Lv.5 -> primary score (caught_count) always wins
  seedSave(site, 4, {
    ...s4.save,
    playerName: '图鉴第一',
    caughtSpecies: ['a', 'b', 'c', 'd', 'e', 'f'],
    badges: [],
    party: makeParty(5),
  });

  const board = await u1.request('leaderboards?kind=pokedex&limit=30');
  assert.equal(board.kind, 'pokedex');
  assert.deepEqual(
    board.entries.map((entry) => [entry.rank, entry.nickname, entry.score, entry.badgeCount]),
    [
      [1, '图鉴第一', 6, 0],
      [2, '徽章领先', 5, 4],
      [3, '早注册同分', 5, 2],
      [4, '晚注册高战力', 5, 2],
    ],
  );
  // Confirm u3 actually had higher total_power than u1, proving total_power does NOT break player ties on pokedex board.
  assert.ok(board.entries[3].totalPower > board.entries[2].totalPower);
});

test('server SQL order clause and frontend pokedex tie-break copy stay in lockstep without drift', () => {
  const dbSource = fs.readFileSync(path.join(ROOT, 'server', 'db.ts'), 'utf8');
  const fnStart = dbSource.indexOf('getGlobalLeaderboardSnapshot(kind: LeaderboardKind)');
  assert.ok(fnStart >= 0, 'getGlobalLeaderboardSnapshot must exist in server/db.ts');
  const fnBody = dbSource.slice(fnStart, fnStart + 2500);

  assert.match(fnBody, /kind === 'pokedex'\s*\?\s*'caught_count'/);
  const outerOrderMatch = fnBody.match(/WHERE rn = 1\s+ORDER BY\s+([^\n]+)/);
  assert.ok(outerOrderMatch, 'outer ORDER BY clause must exist in getGlobalLeaderboardSnapshot');

  const actualOuterOrder = outerOrderMatch[1]
    .replace(/\s+/g, ' ')
    .trim()
    .split(',')
    .map((part) => part.trim());
  const expectedOuterOrder = POKEDEX_LEADERBOARD_RANK_KEYS.map((key, idx) =>
    idx === 0 ? key.replace('caught_count', 'score') : key,
  );
  assert.deepEqual(actualOuterOrder, expectedOuterOrder);

  // Guard copy fidelity against SQL keys: mentions badge count & registration order, never misclaims power or raw tech jargon.
  assert.match(POKEDEX_LEADERBOARD_TIEBREAK_COPY, /图鉴数/);
  assert.match(POKEDEX_LEADERBOARD_TIEBREAK_COPY, /徽章/);
  assert.match(POKEDEX_LEADERBOARD_TIEBREAK_COPY, /注册/);
  assert.doesNotMatch(POKEDEX_LEADERBOARD_TIEBREAK_COPY, /战力|SQL|ID|user_id|升序|降序/i);
  assert.doesNotMatch(POKEDEX_LEADERBOARD_TIEBREAK_COPY, /\p{Extended_Pictographic}/u);
});

test('GlobalLeaderboardModal shows tie-break note only on pokedex tab and never bleeds into other tabs', async (t) => {
  const ui = await club(t, 3);
  await ui.draw(GlobalLeaderboardModal);

  // Default tab is 'power': note must NOT appear.
  assert.equal(all('[data-testid="leaderboard-tiebreak-note"]').length, 0);
  assert.ok(!text().includes(POKEDEX_LEADERBOARD_TIEBREAK_COPY));

  // Switch to 'pokedex' tab (index 1): note MUST appear with exact copy and zero native title attributes.
  tab(1);
  await ui.flush();
  const notes = all('[data-testid="leaderboard-tiebreak-note"]');
  assert.equal(notes.length, 1);
  assert.equal(notes[0].textContent.trim(), POKEDEX_LEADERBOARD_TIEBREAK_COPY);
  assert.equal(notes[0].getAttribute('title'), null);
  assert.equal(all('[data-v2-modal="leaderboard"] [title]').length, 0);

  // Switch to 'tower' (index 2) and 'honor' (index 3): note MUST vanish cleanly.
  tab(2);
  await ui.flush();
  assert.equal(all('[data-testid="leaderboard-tiebreak-note"]').length, 0);
  assert.ok(!text().includes(POKEDEX_LEADERBOARD_TIEBREAK_COPY));

  tab(3);
  await ui.flush();
  assert.equal(all('[data-testid="leaderboard-tiebreak-note"]').length, 0);
  assert.ok(!text().includes(POKEDEX_LEADERBOARD_TIEBREAK_COPY));

  // Switch back to 'pokedex' (index 1): note returns cleanly.
  tab(1);
  await ui.flush();
  assert.equal(all('[data-testid="leaderboard-tiebreak-note"]').length, 1);
  assert.equal(all('[data-testid="leaderboard-tiebreak-note"]')[0].textContent.trim(), POKEDEX_LEADERBOARD_TIEBREAK_COPY);

  unmount();
});
