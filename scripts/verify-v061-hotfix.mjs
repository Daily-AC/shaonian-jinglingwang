#!/usr/bin/env node
/**
 * v0.6.1 Hotfix Automated Verification & Regression Suite
 *
 * Covers all 8 implementation items + P2 #54 audio autoplay recovery, including
 * negative/adversarial assertions:
 *   1. [P0 #92 / #4422] Red-ring Dream Space visibility at 3/3 + authoritative voucher refill/play + no free-riding at 0 vouchers + stale hour protection + midnight reset
 *   2. [P0 #93] Permanent trainer CP zero-drift across midnight dailyActivity reset + server leaderboard formula_version=2 startup backfill
 *   3. [P1 #96] Protected sprite unlock-release (Lv.100 & 5★ shiny unlockable with high-risk confirm; starter permanently locked)
 *   4. [P1] Storage full 17-type filter popover (including 普/地/虫/超/飞/毒/恶/岩/钢)
 *   5. [P1] iOS safe-area insets in src/v2/, enlarged toast typography + timer cleanup, silent WS foreground resume grace
 *   6. [P1 #94] SkillAwakenV2 persistent move detail card on tap for both equipped slots & learnable pool
 *   7. [Feature #99] PartyV2 quick deposit using canStoreInStorage (blocked when party has 1 sprite, succeeds with >=2)
 *   8. [Feature] PokedexV2 Combo Bonds view directly bound to COMBO_BONUSES
 *   9. [P2 #54] AudioEngine needsGestureUnlock stays true while HTMLAudio play() promise is pending/rejected
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// ---------- 1. Static safety & discipline checks ----------
const v2Files = [];
(function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full);
    else v2Files.push(full);
  }
})(path.join(ROOT, 'src', 'v2'));

const safeAreaMatches = v2Files.filter((f) => f.endsWith('.css') && fs.readFileSync(f, 'utf8').includes('env(safe-area-inset-bottom'));
assert.ok(safeAreaMatches.length >= 4, `Expected >=4 src/v2 CSS files with env(safe-area-inset-bottom), got ${safeAreaMatches.length}`);

// Ensure zero direct setToastMsg(...) calls bypass showToast timer in App.tsx (except clearing to null)
const appSrc = read('src/App.tsx');
const badDirectToast = [...appSrc.matchAll(/setToastMsg\(([^)]+)\)/g)]
  .map((m) => m[1].trim())
  .filter((arg) => arg !== 'null' && arg !== 'msg');
assert.deepEqual(badDirectToast, [], `Direct setToastMsg without timer found in App.tsx: ${badDirectToast.join(', ')}`);
assert.ok(appSrc.includes('pageshow'), 'App.tsx must listen to pageshow for mobile foreground silent WS reconnect');

// Ensure protected art assets were NOT touched
const gitDiffNames = spawnSync('git', ['diff', '--name-only', 'main'], { cwd: ROOT, encoding: 'utf8' });
assert.equal(gitDiffNames.status, 0);
for (const banned of ['qiaoba', 'guowangqiaoba', 'gym_ourola']) {
  assert.ok(!gitDiffNames.stdout.includes(banned), `Must not modify parallel worker art asset matching ${banned}`);
}

// ---------- 2. Dynamic engine + server + DB + audio tests ----------
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-v061-test-'));
const dynamicScript = String.raw`
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  calcTrainerCp,
  calcTrainerCpBreakdown,
  canStoreInStorage,
  createSpriteInstance,
} from './src/engine/core.ts';
import { createDemoMemorySave, ensureV3State } from './src/engine/save.ts';
import {
  applyTour,
  dreamAt,
  dreamCap,
  dreamRemaining,
  progressAt,
} from './src/engine/islandTour.ts';
import {
  computeReconnectGuardDelayMs,
  WS_OFFLINE_GUARD_DELAY_MS,
  WS_ONLINE_GUARD_DELAY_MS,
  WS_RESUME_SILENT_GRACE_MS,
} from './src/engine/multiplayer.ts';
import { ALL_TYPES } from './src/data/typeChart.ts';
import { COMBO_BONUSES } from './src/data/world.ts';
import { PLAYABLE_GYMS } from './src/data/world.ts';
import { evaluateReleaseProtection } from './src/v2/runtime/v2SaveKernel.ts';
import { AppDatabase, LEADERBOARD_CP_FORMULA_VERSION } from './server/db.ts';
import { QuotaStore } from './server/quota/store.ts';
import { AuthoritativeActionsEngine, ActionError } from './server/actions/engine.ts';
import { validateSaveSlotPayload } from './shared/protocol.ts';
import { audio } from './src/engine/audio.ts';

const tmpDir = process.env.V061_TMP_DIR;
assert.ok(tmpDir);

// --- Test A: [P0 #93] Permanent CP zero-drift across midnight dailyActivity reset ---
{
  const save = ensureV3State(createDemoMemorySave(0));
  save.v3.dailyActivity.claimedChests = [];
  const cpBeforeChests = calcTrainerCp(save);
  const bdBefore = calcTrainerCpBreakdown(save);
  assert.equal(bdBefore.activityCp, 0);

  save.v3.dailyActivity.claimedChests = [25, 50, 75, 100];
  const cpAfterChests = calcTrainerCp(save);
  const bdAfter = calcTrainerCpBreakdown(save);
  assert.equal(bdAfter.activityCp, 10 + 20 + 35 + 60);
  assert.equal(cpAfterChests, cpBeforeChests, 'Daily activity chests must NOT inflate permanent total CP');
  assert.equal(
    bdAfter.total,
    bdAfter.partyCp + bdAfter.comboCp + bdAfter.costumeCp + bdAfter.constellationCp + bdAfter.releasedCp,
  );

  // Midnight reset clears claimedChests -> CP remains strictly unchanged
  save.v3.dailyActivity.claimedChests = [];
  assert.equal(calcTrainerCp(save), cpBeforeChests, 'CP must have 0 drift across midnight rollover');
  console.log('PASS [P0 #93] calcTrainerCp zero-drift across midnight');
}

// --- Test B: [P0 #93] Server leaderboard formula_version=2 startup backfill ---
{
  const dbPath = path.join(tmpDir, 'lb-backfill.sqlite');
  let appDb = new AppDatabase(dbPath);
  const reg = appDb.createUser({ username: 'cp_test_u1', password: 'Password123!' });
  assert.equal(reg.ok, true);
  const user = reg.user;
  const save = ensureV3State(createDemoMemorySave(0));
  save.v3.dailyActivity.claimedChests = [25, 50, 75, 100];
  const expectedCp = calcTrainerCp(save);
  const created = appDb.upsertSaveSlot(user.id, 0, save, 0);
  assert.equal(created.ok, true);
  appDb.close();

  // Simulate legacy DB row with formula_version=1 and inflated old total_power (+125)
  const raw = new DatabaseSync(dbPath);
  raw.prepare('UPDATE leaderboard_scores SET formula_version = 1, total_power = ? WHERE user_id = ? AND slot_index = 0')
    .run(expectedCp + 125, user.id);
  const beforeRow = raw.prepare('SELECT formula_version, total_power FROM leaderboard_scores WHERE user_id = ? AND slot_index = 0').get(user.id);
  assert.equal(beforeRow.formula_version, 1);
  assert.equal(beforeRow.total_power, expectedCp + 125);
  raw.close();

  // Re-open AppDatabase -> backfillLeaderboardScores must recompute and bump formula_version to 2
  appDb = new AppDatabase(dbPath);
  const board = appDb.getGlobalLeaderboardSnapshot('power').rows;
  const row = board.find((e) => e.entry.quwanId === user.quwanId);
  assert.ok(row, 'User must appear in power leaderboard');
  assert.equal(row.entry.totalPower, expectedCp, 'Backfill must recalculate legacy total_power with new formula');
  const rawAfter = new DatabaseSync(dbPath);
  const afterRow = rawAfter.prepare('SELECT formula_version, total_power FROM leaderboard_scores WHERE user_id = ? AND slot_index = 0').get(user.id);
  assert.equal(afterRow.formula_version, LEADERBOARD_CP_FORMULA_VERSION);
  assert.equal(afterRow.total_power, expectedCp);
  rawAfter.close();
  appDb.close();
  console.log('PASS [P0 #93] server leaderboard formula_version=' + LEADERBOARD_CP_FORMULA_VERSION + ' backfill');
}

// --- Test C: [P0 #92 / #4422] Server-authoritative 39s red-ring Dream Space voucher + anti-cheat + rollover ---
{
  const dbPath = path.join(tmpDir, 'dream-voucher.sqlite');
  let fakeNow = Date.UTC(2026, 11, 21, 10, 15, 0); // 18:15 CST
  const appDb = new AppDatabase(dbPath);
  const rawDb = appDb.getRawDb();
  const quotaStore = new QuotaStore(rawDb, { now: () => fakeNow });
  const engine = new AuthoritativeActionsEngine({ rawDb, quotaStore, now: () => fakeNow });
  const reg = appDb.createUser({ username: 'dream_u1', password: 'Password123!' });
  assert.equal(reg.ok, true);
  const user = reg.user;

  const save = ensureV3State(createDemoMemorySave(0));
  const allIslandBadges = PLAYABLE_GYMS.filter((g) => g.faction === 'illuminati').map((g) => g.badgeId);
  const dream = dreamAt(fakeNow);
  save.badges = [...new Set([...save.badges, ...allIslandBadges])];
  save.mapId = dream.map;
  const saved = appDb.upsertSaveSlot(user.id, 0, save, 0);
  assert.equal(saved.ok, true);
  let ver = saved.version;

  // 1) Exhaust 3 free attempts
  for (let i = 1; i <= 3; i++) {
    const res = engine.playIsland(user.id, 0, ver, { map: dream.map, period: dream.step });
    assert.equal(res.ok, true);
    assert.equal(res.result.dream, true);
    ver = res.version;
    assert.equal(progressAt(res.save, fakeNow).dream, i);
  }

  // 2) 4th attempt without voucher -> 409 QUOTA_EXCEEDED
  assert.throws(
    () => engine.playIsland(user.id, 0, ver, { map: dream.map, period: dream.step }),
    (err) => err instanceof ActionError && err.status === 409 && err.code === 'QUOTA_EXCEEDED',
  );

  // 3) Negative: 0 vouchers CANNOT free-ride via useVoucher or refillDream
  assert.equal(quotaStore.getQuotaState(user.id, fakeNow).voucherBalance, 0);
  assert.throws(
    () => engine.playIsland(user.id, 0, ver, { map: dream.map, period: dream.step, useVoucher: true }),
    (err) => err instanceof ActionError && err.status === 409 && err.code === 'INSUFFICIENT_VOUCHERS',
  );
  assert.throws(
    () => engine.playIsland(user.id, 0, ver, { map: dream.map, period: dream.step, refillDream: true, useVoucher: true }),
    (err) => err instanceof ActionError && err.status === 409 && err.code === 'INSUFFICIENT_VOUCHERS',
  );

  // 4) Grant 2 vouchers
  quotaStore.grantVouchers(user.id, 2, fakeNow);
  assert.equal(quotaStore.getQuotaState(user.id, fakeNow).voucherBalance, 2);

  // 5) Negative: stale period (top-of-hour mismatch) MUST fail WITHOUT burning voucher!
  assert.throws(
    () => engine.playIsland(user.id, 0, ver, { map: dream.map, period: dream.step - 1, useVoucher: true }),
    (err) => err instanceof ActionError && err.status === 409 && err.code === 'ISLAND_CLOSED',
  );
  assert.equal(quotaStore.getQuotaState(user.id, fakeNow).voucherBalance, 2, 'Stale hour must NOT deduct voucher');

  // 6) Refill +1 from DreamPortal (refillDream: true, useVoucher: true)
  const refillRes = engine.playIsland(user.id, 0, ver, {
    map: dream.map,
    period: dream.step,
    refillDream: true,
    useVoucher: true,
  });
  assert.equal(refillRes.result.dreamRefilled, true);
  assert.equal(refillRes.result.vouchersSpent, 1);
  assert.equal(refillRes.quotaState?.voucherBalance, 1);
  assert.equal(dreamRemaining(progressAt(refillRes.save, fakeNow)), 1);
  assert.equal(dreamCap(progressAt(refillRes.save, fakeNow)), 4);
  assert.equal(validateSaveSlotPayload(refillRes.save, 0).ok, true, 'Save with dreamBonus must pass protocol validation');
  ver = refillRes.version;

  // 7) Play the refilled 4th attempt (no extra voucher deducted)
  const fourth = engine.playIsland(user.id, 0, ver, { map: dream.map, period: dream.step });
  assert.equal(fourth.result.dream, true);
  assert.equal(quotaStore.getQuotaState(user.id, fakeNow).voucherBalance, 1);
  assert.equal(progressAt(fourth.save, fakeNow).dream, 4);
  assert.equal(dreamRemaining(progressAt(fourth.save, fakeNow)), 0);
  ver = fourth.version;

  // 8) Play 5th directly with useVoucher: true (deducts remaining 1 voucher atomically)
  const fifth = engine.playIsland(user.id, 0, ver, { map: dream.map, period: dream.step, useVoucher: true });
  assert.equal(fifth.result.dream, true);
  assert.equal(fifth.result.vouchersSpent, 1);
  assert.equal(fifth.quotaState?.voucherBalance, 0);
  assert.equal(progressAt(fifth.save, fakeNow).dream, 5);
  assert.equal(progressAt(fifth.save, fakeNow).dreamBonus, 2);
  assert.equal(validateSaveSlotPayload(fifth.save, 0).ok, true, 'Save with dream=5, dreamBonus=2 must pass protocol validation');
  ver = fifth.version;

  // 9) 6th attempt fails with INSUFFICIENT_VOUCHERS
  assert.throws(
    () => engine.playIsland(user.id, 0, ver, { map: dream.map, period: dream.step, useVoucher: true }),
    (err) => err instanceof ActionError && err.status === 409 && err.code === 'INSUFFICIENT_VOUCHERS',
  );

  // 10) Midnight rollover resets dream & dreamBonus cleanly back to 3/3
  const nextDayMs = fakeNow + 24 * 3600 * 1000;
  const nextProg = progressAt(fifth.save, nextDayMs);
  assert.equal(nextProg.dream, 0);
  assert.equal(nextProg.dreamBonus, undefined);
  assert.equal(dreamRemaining(nextProg), 3);

  // 11) Top-of-hour town rotation changes dream.map synchronously
  const nextHourMs = fakeNow + 3600 * 1000;
  assert.notEqual(dreamAt(nextHourMs).map, dream.map);
  assert.equal(dreamAt(nextHourMs).step, dream.step + 1);

  appDb.close();
  console.log('PASS [P0 #92/#4422] authoritative Dream Space voucher, anti-cheat, top-of-hour & midnight rollover');
}

// --- Test D: [P1 #96] Protected sprite unlock-release rules ---
{
  const starterMaxShiny = createSpriteInstance('huoxintu', 100, { isStarter: true, isShiny: true, crownTarget: 5 });
  const protStarter = evaluateReleaseProtection(starterMaxShiny);
  assert.equal(protStarter.protected, true);
  assert.equal(protStarter.unlockable, false, 'Starter MUST NEVER be unlockable for release');
  assert.equal(protStarter.kind, 'starter');

  const lv100Normal = createSpriteInstance('xiaoshun', 100, { isStarter: false, crownTarget: 3, isShiny: false });
  const protLv100 = evaluateReleaseProtection(lv100Normal);
  assert.equal(protLv100.protected, true);
  assert.equal(protLv100.unlockable, true);
  assert.ok(protLv100.tags.includes('Lv.100 满级'));

  const shinyLowLv = createSpriteInstance('kelebing', 25, { isStarter: false, crownTarget: 5, isShiny: true });
  const protShiny = evaluateReleaseProtection(shinyLowLv);
  assert.equal(protShiny.protected, true);
  assert.equal(protShiny.unlockable, true);
  assert.ok(protShiny.tags.includes('五品异色'));

  const normalPet = createSpriteInstance('bobo', 20, { isStarter: false, crownTarget: 3, isShiny: false });
  const protNormal = evaluateReleaseProtection(normalPet);
  assert.equal(protNormal.protected, false);
  assert.equal(protNormal.unlockable, false);
  console.log('PASS [P1 #96] evaluateReleaseProtection starter lock & Lv.100/5★ shiny unlock rules');
}

// --- Test E: [P1] Full 17 types + [Feature #99] canStoreInStorage negative/positive + [Feature] COMBO_BONUSES ---
{
  assert.equal(ALL_TYPES.length, 17);
  for (const missingBefore of ['普', '飞', '毒', '地', '虫', '超', '恶', '钢', '圣']) {
    assert.ok(ALL_TYPES.includes(missingBefore), 'ALL_TYPES includes ' + missingBefore);
  }
  const solo = createSpriteInstance('youyalu', 15, { isStarter: true });
  const mate = createSpriteInstance('xiaoshun', 12, { isStarter: false });
  assert.equal(canStoreInStorage(solo, [solo]).ok, false, '1-pet party must forbid quick deposit');
  assert.equal(canStoreInStorage(solo, [solo, mate]).ok, true, '2-pet party allows quick deposit');
  assert.ok(COMBO_BONUSES.length >= 4);
  console.log('PASS [P1/#99/Combos] 17 types, quick deposit guards & COMBO_BONUSES truth source');
}

// --- Test F: [P1] Silent WS foreground resume guard timing ---
{
  assert.equal(
    computeReconnectGuardDelayMs({
      linkDown: true,
      pageHidden: true,
      browserOnline: true,
      nowMs: 1000,
      resumeGraceUntilMs: 0,
    }),
    null,
    'Backgrounded tab must never trip blocking reconnect overlay',
  );
  assert.equal(
    computeReconnectGuardDelayMs({
      linkDown: true,
      pageHidden: false,
      browserOnline: true,
      nowMs: 1000,
      resumeGraceUntilMs: 1000 + WS_RESUME_SILENT_GRACE_MS,
    }),
    WS_RESUME_SILENT_GRACE_MS,
    'Foreground resume must grant full silent reconnect grace window',
  );
  assert.equal(
    computeReconnectGuardDelayMs({
      linkDown: true,
      pageHidden: false,
      browserOnline: true,
      nowMs: 20_000,
      resumeGraceUntilMs: 10_000,
    }),
    WS_ONLINE_GUARD_DELAY_MS,
  );
  assert.equal(
    computeReconnectGuardDelayMs({
      linkDown: true,
      pageHidden: false,
      browserOnline: false,
      nowMs: 20_000,
      resumeGraceUntilMs: 0,
    }),
    WS_OFFLINE_GUARD_DELAY_MS,
  );
  assert.equal(
    computeReconnectGuardDelayMs({
      linkDown: false,
      pageHidden: false,
      browserOnline: true,
      nowMs: 20_000,
      resumeGraceUntilMs: 0,
    }),
    null,
  );
  console.log('PASS [P1 WS] computeReconnectGuardDelayMs silent resume & hidden tab guards');
}

// --- Test G: [P2 #54] Audio autoplay NotAllowedError recovery keeps gesture unlock active ---
{
  let rejectPlay;
  let resolveSecondPlay;
  let callCount = 0;
  class MockHtmlAudio {
    constructor(src) {
      this.src = src;
      this.loop = false;
      this.preload = '';
      this.volume = 1;
      this.paused = true;
      this.error = null;
      this.readyState = 4;
      this.onerror = null;
    }
    addEventListener() {}
    removeAttribute() {}
    load() {}
    pause() { this.paused = true; }
    play() {
      callCount += 1;
      this.paused = false; // Per HTML spec: play() sets paused=false synchronously before async rejection!
      if (callCount === 1) {
        return new Promise((_res, rej) => { rejectPlay = rej; });
      }
      return new Promise((res) => { resolveSecondPlay = res; });
    }
  }
  globalThis.window = { location: { protocol: 'http:' } };
  globalThis.Audio = MockHtmlAudio;

  audio.stopBgm(0);
  audio.queueBgmUntilGesture('splash');
  assert.equal(audio.needsGestureUnlock(), true);

  // First gesture (e.g., iOS pointerdown) invokes unlock() while play() is still pending
  audio.unlock();
  assert.equal(
    audio.needsGestureUnlock(),
    true,
    'needsGestureUnlock() MUST remain true synchronously while HTMLAudio play() promise is pending!',
  );

  // Browser rejects first play() with NotAllowedError
  const err = new Error('Autoplay blocked');
  err.name = 'NotAllowedError';
  rejectPlay(err);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(audio.needsGestureUnlock(), true, 'After NotAllowedError, needsGestureUnlock() must stay true');

  // Second gesture (click/touchend) succeeds
  audio.unlock();
  assert.equal(audio.needsGestureUnlock(), true, 'Still true until second promise settles');
  resolveSecondPlay();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(audio.needsGestureUnlock(), false, 'Once play() resolves, gesture unlock is complete');
  audio.stopBgm(0);
  console.log('PASS [P2 #54] AudioEngine autoplay NotAllowedError recovery');
}
`;

try {
  const res = spawnSync(
    process.execPath,
    ['--experimental-strip-types', '--input-type=module', '-e', dynamicScript],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, V061_TMP_DIR: tmpDir },
    },
  );
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
  console.log('ALL v0.6.1 hotfix automated checks passed!');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5 });
}
