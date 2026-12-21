#!/usr/bin/env node
/**
 * v0.6.1 Hotfix Automated Verification & Regression Suite
 *
 * Covers all 8 implementation items + P2 #54 audio autoplay recovery, including
 * negative/adversarial assertions:
 *   1. [P0 #92 / #4422] Red-ring Dream Space visibility at 3/3 + authoritative voucher refill/play + no free-riding at 0 vouchers + stale hour protection + midnight reset
 *   2. [P0 #93] Permanent trainer CP zero-drift across midnight dailyActivity reset + server leaderboard formula_version startup backfill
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

// [Round 2 Blocker 2] Ensure ALL React Hooks in IslandHost appear strictly BEFORE the first `return` inside IslandHost
const islandHostSrc = read('src/components/v2hosts/IslandHost.tsx');
const hostBody = islandHostSrc.slice(islandHostSrc.indexOf('export function IslandHost'));
const firstReturnIdx = hostBody.search(/\n\s+if\s*\([^)]*\)\s*\{?\s*\n?\s*return\b|\n\s+return\s/);
assert.ok(firstReturnIdx > 0, 'Could not locate first return in IslandHost');
const afterFirstReturn = hostBody.slice(firstReturnIdx);
const hookAfterReturn = afterFirstReturn.match(/\b(useState|useRef|useEffect|useCallback|useMemo|useV2FocusTrap|useV2EscapeHatch)\s*\(/);
assert.equal(hookAfterReturn, null, `React Hook called after early return in IslandHost.tsx: ${hookAfterReturn?.[0]}`);

// [Round 3 Blocker 2] Ensure ZERO stale-closure `onUpdateSave(() =>` remain anywhere in src/v2/
for (const absPath of v2Files) {
  if (!absPath.endsWith('.ts') && !absPath.endsWith('.tsx')) continue;
  const src = fs.readFileSync(absPath, 'utf8');
  assert.equal(
    /onUpdateSave\(\s*\(\s*\)\s*=>/.test(src),
    false,
    `Found stale-closure onUpdateSave(() => ...) in ${path.relative(ROOT, absPath)}`,
  );
}

// [Round 2 Blocker 5] Ensure DreamPortal disables navigation buttons while refilling
const dreamPortalSrc = read('src/v2/island/DreamPortal.tsx');
assert.ok(dreamPortalSrc.includes('disabled={refilling}'), 'DreamPortal must disable travel/classic actions while refilling');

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
import {
  createDemoMemorySave,
  ensureV3State,
  sanitizeStarterFlags,
} from './src/engine/save.ts';
import {
  applyTour,
  dayAt,
  dreamAt,
  dreamCap,
  dreamRemaining,
  progressAt,
  resolveDreamSessionGuard,
} from './src/engine/islandTour.ts';
import {
  WorldMultiplayerClient,
  computeReconnectGuardDelayMs,
  WS_OFFLINE_GUARD_DELAY_MS,
  WS_ONLINE_GUARD_DELAY_MS,
  WS_RESUME_SILENT_GRACE_MS,
  WS_SERVER_UPDATING_TIMEOUT_MS,
  WS_STALE_CONNECTING_THRESHOLD_MS,
} from './src/engine/multiplayer.ts';
import {
  SaveSyncManager,
  drainDeferredSaveUpdaters,
  takeDrainableDeferredUpdaters,
} from './src/engine/saveSync.ts';
import {
  applyAuthoritativeOverrides,
  decodeSnapshot,
  encodeSnapshot,
  sanitizePetInvariants,
} from './shared/saveCodec/codec.ts';
import { encodeDelta } from './shared/saveCodec/delta.ts';
import { ALL_TYPES } from './src/data/typeChart.ts';
import { COMBO_BONUSES } from './src/data/world.ts';
import { PLAYABLE_GYMS } from './src/data/world.ts';
import {
  applyPetItemChunkedToV2Save,
  applyPetItemToV2Save,
  evaluateReleaseProtection,
  evolvePetInV2Save,
} from './src/v2/runtime/v2SaveKernel.ts';
import { AppDatabase, LEADERBOARD_CP_FORMULA_VERSION, syncLeaderboardScoreRow } from './server/db.ts';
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
  save.v3.releasedCount = 50;
  const cpBeforeChests = calcTrainerCp(save);
  const bdBefore = calcTrainerCpBreakdown(save);
  assert.equal(bdBefore.activityCp, 0);
  assert.equal(bdBefore.releasedCp, 50);

  save.v3.dailyActivity.claimedChests = [25, 50, 75, 100];
  const cpAfterChests = calcTrainerCp(save);
  const bdAfter = calcTrainerCpBreakdown(save);
  assert.equal(bdAfter.activityCp, 10 + 20 + 35 + 60);
  assert.equal(cpAfterChests, cpBeforeChests, 'Daily activity chests must NOT inflate permanent total CP');
  assert.equal(
    bdAfter.total,
    bdAfter.partyCp + bdAfter.comboCp + bdAfter.costumeCp + bdAfter.constellationCp,
  );

  // Midnight reset clears claimedChests -> CP remains strictly unchanged
  save.v3.dailyActivity.claimedChests = [];
  assert.equal(calcTrainerCp(save), cpBeforeChests, 'CP must have 0 drift across midnight rollover');
  console.log('PASS [P0 #93] calcTrainerCp zero-drift across midnight');
}

// --- Test B: [P0 #93] Server leaderboard formula_version startup backfill ---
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

  // Re-open AppDatabase -> backfillLeaderboardScores must recompute and bump formula_version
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
  delete globalThis.window;
  delete globalThis.Audio;
  console.log('PASS [P2 #54] AudioEngine autoplay NotAllowedError recovery');
}

// --- Test H: [Blocker 1] Starter deposited in storage keeps isStarter across sanitize & binary codec ---
{
  const save = ensureV3State(createDemoMemorySave(0));
  const lv100Starter = createSpriteInstance('huobaotu', 100, {
    isStarter: true,
    isShiny: true,
    crownTarget: 5,
    nickname: '满级主宠兔',
  });
  const companion = createSpriteInstance('kelebing', 50, { isStarter: false, crownTarget: 4 });
  save.starterId = 'huoxintu';
  save.party = [companion];
  save.storage = [lv100Starter, ...save.storage.map((p) => ({ ...p, isStarter: false }))];

  // 1) sanitizeStarterFlags must preserve single isStarter in storage
  const sf = sanitizeStarterFlags(save.party, save.storage, save.starterId);
  assert.equal(sf.changed, false);
  assert.equal(sf.storage[0].isStarter, true, 'sanitizeStarterFlags must keep isStarter in storage');

  // 2) sanitizePetInvariants must preserve single isStarter in storage
  const spi = sanitizePetInvariants(save);
  assert.equal(spi.save.storage[0].isStarter, true, 'sanitizePetInvariants must keep isStarter in storage');

  // 3) Full binary encodeSnapshot -> decodeSnapshot roundtrip must keep isStarter in storage
  const encoded = encodeSnapshot(save);
  const decoded = decodeSnapshot(encoded.frame).save;
  assert.equal(decoded.storage[0].isStarter, true, 'Binary snapshot roundtrip must preserve isStarter in storage');
  const prot = evaluateReleaseProtection(decoded.storage[0]);
  assert.equal(prot.protected, true);
  assert.equal(prot.unlockable, false, 'Deposited Lv.100 5★ shiny starter MUST NEVER be unlockable for release');

  // 4) Duplicate isStarter across party + storage still collapses to strictly 1 starter
  const dupParty = [
    createSpriteInstance('kelebing', 40, { isStarter: true }),
    createSpriteInstance('huobaotu', 100, { isStarter: true }),
  ];
  const dupStorage = [createSpriteInstance('youyalu', 20, { isStarter: true })];
  const dedup = sanitizeStarterFlags(dupParty, dupStorage, 'huoxintu');
  const allFlagged = [...dedup.party, ...dedup.storage].filter((p) => p.isStarter);
  assert.equal(allFlagged.length, 1);
  assert.equal(allFlagged[0].speciesId, 'huobaotu');
  console.log('PASS [Blocker 1] deposited Lv.100 starter preserves isStarter across sanitize & binary codec');
}

// --- Test I: [Blocker 2] DreamSpace stays pinned across top-of-hour while submitting or running ---
{
  const beforeHour = Date.UTC(2026, 11, 21, 10, 59, 59);
  const afterHour = Date.UTC(2026, 11, 21, 11, 0, 1);
  const townBefore = dreamAt(beforeHour).map;
  assert.notEqual(dreamAt(afterHour).map, townBefore);

  // Idle pre-submit: crossing top-of-hour SHOULD close modal
  const idleAfter = resolveDreamSessionGuard({
    isDream: true,
    map: townBefore,
    now: afterHour,
    lockedNow: null,
    submitting: false,
    runActive: false,
  });
  assert.equal(idleAfter.shouldCloseOnHourSwitch, true);

  // Mid-submit (voucher deduction in flight) across top-of-hour: MUST stay mounted & pinned!
  const midSubmit = resolveDreamSessionGuard({
    isDream: true,
    map: townBefore,
    now: afterHour,
    lockedNow: beforeHour,
    submitting: true,
    runActive: false,
  });
  assert.equal(midSubmit.locked, true);
  assert.equal(midSubmit.shouldCloseOnHourSwitch, false);
  assert.equal(midSubmit.effectiveNow, beforeHour);

  // Active 39s countdown across top-of-hour: MUST stay mounted & pinned!
  const activeRun = resolveDreamSessionGuard({
    isDream: true,
    map: townBefore,
    now: afterHour,
    lockedNow: beforeHour,
    submitting: false,
    runActive: true,
  });
  assert.equal(activeRun.locked, true);
  assert.equal(activeRun.shouldCloseOnHourSwitch, false);
  assert.equal(activeRun.effectiveNow, beforeHour);
  console.log('PASS [Blocker 2] DreamSpace session stays pinned across top-of-hour during submit & active run');
}

// --- Test J: [Blocker 3] Late authoritative receipt never clobbers dirty local writes & deferred updaters merge cleanly ---
{
  const base = ensureV3State(createDemoMemorySave(0));
  delete base.isDemoMemory;
  base.slotIndex = 0;
  const petToDeposit = base.party[1];
  assert.ok(petToDeposit);

  // 1) SaveSyncManager.adoptServerVersion({ rejectIfDirty: true }) refuses to overwrite newer local dirtySlot
  const sync = new SaveSyncManager();
  sync.setAccountId(1);
  sync.setEnabled(true);
  sync.adoptServerVersion(0, 5, base);
  const localDirty = structuredClone(base);
  localDirty.storage.unshift(...localDirty.party.splice(1, 1));
  sync.scheduleSave(localDirty, { lazy: true });
  const serverReceipt = structuredClone(base);
  serverReceipt.v4 = {
    ...(serverReceipt.v4 ?? {
      ver: 1, essence: 0, riftCoins: 0, domainShards: {},
      fusion: { count: 0, pity: 0, unlockedBitset: '', recent: [] },
      tower: { bestFloor: 0, bestScore: 0, meta: {}, run: null },
      chain: { target: '', streak: 0, best: 0, anomalies: 0 },
      rift: { seasonId: '', bossId: '', dmg: 0, hits: 0, claimedMask: 0 },
      qol: { speed: 1, autoSkill: false, camp: { lastClaimAt: 0, petUids: [], lv: 0 } },
    }),
    island: { day: 20808, tree: 0, stars: 0, digs: 0, bounty: 0, dream: 3, dreamBonus: 1, week: 0, fossils: 0, awakened: 0 },
  };
  const adopted = sync.adoptServerVersion(0, 6, serverReceipt, undefined, { rejectIfDirty: true });
  assert.equal(adopted, false, 'adoptServerVersion with rejectIfDirty MUST refuse to clobber dirty local writes');
  sync.reset();

  // 2) Deferred local updaters queued while authoritative action is in flight replay cleanly onto serverReceipt
  const drained = drainDeferredSaveUpdaters(
    serverReceipt,
    [
      {
        epoch: 1,
        slotIndex: 0,
        createdAt: base.createdAt,
        updater: (prev) => {
          const next = structuredClone(prev);
          const idx = next.party.findIndex((p) => p.uid === petToDeposit.uid);
          if (idx >= 0) next.storage.unshift(...next.party.splice(idx, 1));
          return next;
        },
      },
    ],
    { epoch: 1, slotIndex: 0, createdAt: base.createdAt },
  );
  assert.equal(drained.changed, true);
  assert.equal(drained.next.v4?.island?.dreamBonus, 1, 'Authoritative dreamBonus preserved');
  assert.ok(drained.next.storage.some((p) => p.uid === petToDeposit.uid), 'Deposited pet preserved');
  assert.ok(!drained.next.party.some((p) => p.uid === petToDeposit.uid), 'Deposited pet removed from party');
  console.log('PASS [Blocker 3] late authoritative receipt never clobbers local deposit');
}

// --- Test K: [Blocker 4] Post-lock clock sampling across midnight + fainted party blocks refillDream ---
{
  const dbPath = path.join(tmpDir, 'blocker4.sqlite');
  // Start 100ms before Shanghai midnight (2026-12-21 23:59:59.900 CST = 15:59:59.900 UTC)
  let clockMs = Date.UTC(2026, 11, 21, 15, 59, 59, 900);
  const afterMidnightMs = Date.UTC(2026, 11, 21, 16, 0, 0, 100); // 2026-12-22 00:00:00.100 CST
  assert.equal(dayAt(afterMidnightMs), dayAt(clockMs) + 1);

  const appDb = new AppDatabase(dbPath);
  const rawDb = appDb.getRawDb();
  const quotaStore = new QuotaStore(rawDb, { now: () => clockMs });
  const engine = new AuthoritativeActionsEngine({ rawDb, quotaStore, now: () => clockMs });
  const reg = appDb.createUser({ username: 'b4_u1', password: 'Password123!' });
  assert.equal(reg.ok, true);
  const user = reg.user;

  const save = ensureV3State(createDemoMemorySave(0));
  const allIslandBadges = PLAYABLE_GYMS.filter((g) => g.faction === 'illuminati').map((g) => g.badgeId);
  save.badges = [...new Set([...save.badges, ...allIslandBadges])];
  // Faint entire party first to test refillDream fainted guard
  const origHps = save.party.map((p) => p.hp);
  save.party = save.party.map((p) => ({ ...p, hp: 0 }));
  const dreamBefore = dreamAt(clockMs);
  save.mapId = dreamBefore.map;
  const saved = appDb.upsertSaveSlot(user.id, 0, save, 0);
  assert.equal(saved.ok, true);
  quotaStore.grantVouchers(user.id, 3, clockMs);

  // 1) Fainted party MUST fail refillDream with 409 PARTY_FAINTED and 0 vouchers spent
  assert.throws(
    () =>
      engine.playIsland(user.id, 0, saved.version, {
        map: dreamBefore.map,
        period: dreamBefore.step,
        refillDream: true,
        useVoucher: true,
      }),
    (err) => err instanceof ActionError && err.status === 409 && err.code === 'PARTY_FAINTED',
  );
  assert.equal(quotaStore.getQuotaState(user.id, clockMs).voucherBalance, 3, 'Fainted refillDream must NOT burn voucher');

  // 2) Heal party & simulate lock contention crossing midnight: advance clock right inside BEGIN IMMEDIATE
  save.party = save.party.map((p, i) => ({ ...p, hp: origHps[i] ?? 100 }));
  const dreamAfter = dreamAt(afterMidnightMs);
  save.mapId = dreamAfter.map;
  const savedHealed = appDb.upsertSaveSlot(user.id, 0, save, saved.version);
  assert.equal(savedHealed.ok, true);

  const origExec = rawDb.exec.bind(rawDb);
  let shiftedOnce = false;
  rawDb.exec = (sql) => {
    const out = origExec(sql);
    if (!shiftedOnce && String(sql).trim() === 'BEGIN IMMEDIATE') {
      shiftedOnce = true;
      clockMs = afterMidnightMs;
    }
    return out;
  };
  try {
    const res = engine.playIsland(user.id, 0, savedHealed.version, {
      map: dreamAfter.map,
      period: dreamAfter.step,
      refillDream: true,
      useVoucher: true,
    });
    assert.equal(res.save.v4?.island?.day, dayAt(afterMidnightMs), 'Must use post-lock new day, NOT pre-lock yesterday!');
    assert.equal(res.save.v4?.island?.dreamBonus, 1);
  } finally {
    rawDb.exec = origExec;
  }
  appDb.close();
  console.log('PASS [Blocker 4] post-lock clock sampling across midnight + fainted refillDream guard');
}

// --- Test L: [Blocker 5] Quota state read failure before COMMIT rolls back voucher & save atomically ---
{
  const dbPath = path.join(tmpDir, 'blocker5.sqlite');
  const fakeNow = Date.UTC(2026, 11, 21, 10, 15, 0);
  const appDb = new AppDatabase(dbPath);
  const rawDb = appDb.getRawDb();
  const quotaStore = new QuotaStore(rawDb, { now: () => fakeNow });
  const engine = new AuthoritativeActionsEngine({ rawDb, quotaStore, now: () => fakeNow });
  const reg = appDb.createUser({ username: 'b5_u1', password: 'Password123!' });
  assert.equal(reg.ok, true);
  const user = reg.user;

  const save = ensureV3State(createDemoMemorySave(0));
  const allIslandBadges = PLAYABLE_GYMS.filter((g) => g.faction === 'illuminati').map((g) => g.badgeId);
  const dream = dreamAt(fakeNow);
  save.badges = [...new Set([...save.badges, ...allIslandBadges])];
  save.mapId = dream.map;
  const saved = appDb.upsertSaveSlot(user.id, 0, save, 0);
  assert.equal(saved.ok, true);
  quotaStore.grantVouchers(user.id, 2, fakeNow);

  const origGetQuotaState = quotaStore.getQuotaState.bind(quotaStore);
  quotaStore.getQuotaState = () => {
    throw new Error('Injected quotaState read failure');
  };
  try {
    assert.throws(
      () =>
        engine.playIsland(user.id, 0, saved.version, {
          map: dream.map,
          period: dream.step,
          refillDream: true,
          useVoucher: true,
        }),
      /Injected quotaState read failure/,
    );
  } finally {
    quotaStore.getQuotaState = origGetQuotaState;
  }

  assert.equal(quotaStore.getQuotaState(user.id, fakeNow).voucherBalance, 2, 'Voucher MUST roll back on quotaState failure');
  const slotAfter = appDb.getSaveSlot(user.id, 0);
  assert.equal(slotAfter?.version, saved.version, 'Save version MUST roll back on quotaState failure');
  assert.equal(slotAfter?.save?.v4?.island?.dreamBonus ?? 0, 0, 'dreamBonus MUST roll back on quotaState failure');
  appDb.close();
  console.log('PASS [Blocker 5] includeQuotaState read runs before COMMIT and rolls back cleanly on error');
}

// --- Test M: [Blocker 6] Stale leaderboard upsert/backfill never overwrites newer version or clears newer dirty ---
{
  const dbPath = path.join(tmpDir, 'blocker6.sqlite');
  const appDb = new AppDatabase(dbPath);
  const reg = appDb.createUser({ username: 'b6_u1', password: 'Password123!' });
  assert.equal(reg.ok, true);
  const user = reg.user;

  const saveV1 = ensureV3State(createDemoMemorySave(0));
  saveV1.v3.releasedCount = 0;
  const r1 = appDb.upsertSaveSlot(user.id, 0, saveV1, 0);
  assert.equal(r1.ok, true);
  const cpV1 = calcTrainerCp(saveV1);

  const saveV2 = structuredClone(saveV1);
  saveV2.v3.releasedCount = 50;
  assert.equal(calcTrainerCp(saveV2), cpV1, 'Releases must not change CP');
  saveV2.party[0].evs.atk += 50; // Training actually raises CP, so stale overwrites are visible.
  const r2 = appDb.upsertSaveSlot(user.id, 0, saveV2, r1.version);
  assert.equal(r2.ok, true);
  const cpV2 = calcTrainerCp(saveV2);
  assert.ok(cpV2 > cpV1);
  assert.equal(cpV2 - cpV1, 50);

  // Mark dirty and attempt a stale v1 syncLeaderboardScoreRow -> MUST NOT overwrite v2 (cpV2) or clear dirty
  const rawDb = appDb.getRawDb();
  rawDb.prepare('INSERT OR REPLACE INTO leaderboard_dirty (user_id, slot_index, dirty_seq) VALUES (?, 0, 99)').run(user.id);
  syncLeaderboardScoreRow(rawDb, user.id, 0, r1.version, saveV1, new Date().toISOString());

  const lbRow = rawDb
    .prepare('SELECT save_version, total_power FROM leaderboard_scores WHERE user_id = ? AND slot_index = 0')
    .get(user.id);
  assert.equal(lbRow.save_version, r2.version, 'Stale v1 MUST NOT downgrade save_version');
  assert.equal(lbRow.total_power, cpV2, 'Stale v1 MUST NOT overwrite newer total_power');
  const dirtyRow = rawDb
    .prepare('SELECT dirty_seq FROM leaderboard_dirty WHERE user_id = ? AND slot_index = 0')
    .get(user.id);
  assert.equal(dirtyRow?.dirty_seq, 99, 'Rejected stale upsert MUST NOT clear newer dirty marker');
  // Also test backfillLeaderboardScores encountering an external write between batch scan and BEGIN IMMEDIATE:
  const dbPathConc = path.join(tmpDir, 'blocker6-conc.sqlite');
  let appDbConc = new AppDatabase(dbPathConc);
  const regC = appDbConc.createUser({ username: 'b6_conc', password: 'Password123!' });
  assert.equal(regC.ok, true);
  const userC = regC.user;
  const rC1 = appDbConc.upsertSaveSlot(userC.id, 0, saveV1, 0);
  assert.equal(rC1.ok, true);
  appDbConc.close();

  // Downgrade formula_version to 1 so backfillLeaderboardScores scans (userC.id, 0) at v1 (cpV1)
  const rawC = new DatabaseSync(dbPathConc);
  rawC.prepare('UPDATE leaderboard_scores SET formula_version = 1, total_power = 1111 WHERE user_id = ? AND slot_index = 0').run(userC.id);
  rawC.close();

  // Intercept BEGIN IMMEDIATE on the re-opening AppDatabase: right BEFORE backfill acquires the lock,
  // simulate a concurrent external writer committing saveV2 (v2, cpV2) on a second SQLite connection!
  const protoExec = DatabaseSync.prototype.exec;
  let injectedConcWrite = false;
  DatabaseSync.prototype.exec = function patchedExec(sql) {
    if (!injectedConcWrite && String(sql).trim() === 'BEGIN IMMEDIATE') {
      injectedConcWrite = true;
      const extDb = new DatabaseSync(dbPathConc);
      try {
        extDb.prepare('UPDATE saves SET version = ?, payload_json = ?, updated_at = ? WHERE user_id = ? AND slot_index = 0')
          .run(rC1.version + 1, JSON.stringify(saveV2), new Date().toISOString(), userC.id);
      } finally {
        extDb.close();
      }
    }
    return protoExec.call(this, sql);
  };
  try {
    appDbConc = new AppDatabase(dbPathConc);
  } finally {
    DatabaseSync.prototype.exec = protoExec;
  }
  assert.equal(injectedConcWrite, true, 'Must have injected concurrent external write between scan and BEGIN IMMEDIATE');
  const concRow = appDbConc.getRawDb()
    .prepare('SELECT save_version, formula_version, total_power FROM leaderboard_scores WHERE user_id = ? AND slot_index = 0')
    .get(userC.id);
  assert.equal(concRow.save_version, rC1.version + 1, 'Backfill must pick up live v2 inside BEGIN IMMEDIATE');
  assert.equal(concRow.formula_version, LEADERBOARD_CP_FORMULA_VERSION);
  assert.equal(concRow.total_power, cpV2, 'Backfill must compute live cpV2, NEVER overwrite with stale cpV1');
  appDbConc.close();

  appDb.close();
  console.log('PASS [Blocker 6] monotonic leaderboard upsert & locked backfill preserve newer save_version, score & dirty marker');
}

// --- Test N: [Blocker 7] Rollback to old main writing saves invalidates formula_version so re-upgrade recalculates ---
{
  const dbPath = path.join(tmpDir, 'blocker7.sqlite');
  let appDb = new AppDatabase(dbPath);
  const reg = appDb.createUser({ username: 'b7_u1', password: 'Password123!' });
  assert.equal(reg.ok, true);
  const user = reg.user;

  const save = ensureV3State(createDemoMemorySave(0));
  save.v3.dailyActivity.claimedChests = [25, 50, 75, 100]; // +125 legacy activityCp
  const newCp = calcTrainerCp(save);
  const oldInflatedCp = newCp + 125;
  const r1 = appDb.upsertSaveSlot(user.id, 0, save, 0);
  assert.equal(r1.ok, true);
  appDb.close();

  // Simulate rollback to old main: updates saves + runs old leaderboard_scores upsert OMITTING formula_version
  const raw = new DatabaseSync(dbPath);
  const beforeF = raw.prepare('SELECT formula_version FROM leaderboard_scores WHERE user_id = ? AND slot_index = 0').get(user.id);
  assert.equal(beforeF.formula_version, LEADERBOARD_CP_FORMULA_VERSION);

  raw.prepare('UPDATE saves SET version = version + 1, updated_at = ? WHERE user_id = ? AND slot_index = 0')
    .run(new Date().toISOString(), user.id);
  raw.prepare(
    'INSERT INTO leaderboard_scores (' +
    'user_id, slot_index, save_version, quwan_id, nickname, gender, costume_id, starter_id,' +
    'badge_count, caught_count, total_power, dream_tower_floor, honor_points, honor_level, updated_at' +
    ") VALUES (?, 0, ?, ?, ?, 'M', 'starter_cap', 'youyalu', 0, 1, ?, 0, 0, 0, ?) " +
    'ON CONFLICT(user_id, slot_index) DO UPDATE SET ' +
    'save_version = excluded.save_version, total_power = excluded.total_power, updated_at = excluded.updated_at',
  ).run(user.id, r1.version + 1, user.quwanId, 'RollbackPlayer', oldInflatedCp, new Date().toISOString());

  const afterRollback = raw
    .prepare('SELECT save_version, formula_version, total_power FROM leaderboard_scores WHERE user_id = ? AND slot_index = 0')
    .get(user.id);
  assert.equal(afterRollback.formula_version, 0, 'Trigger tr_saves_lb_formula_upd must reset formula_version to 0 on rollback save');
  assert.equal(afterRollback.total_power, oldInflatedCp);
  raw.close();

  // Re-upgrade to new version -> backfillLeaderboardScores must catch formula_version=0 and fix total_power
  appDb = new AppDatabase(dbPath);
  const board = appDb.getGlobalLeaderboardSnapshot('power').rows;
  const entry = board.find((e) => e.entry.quwanId === user.quwanId);
  assert.ok(entry);
  assert.equal(entry.entry.totalPower, newCp, 'Re-upgrade must recalculate rollback-written score back to v2 formula');
  const finalRow = appDb.getRawDb()
    .prepare('SELECT formula_version, total_power FROM leaderboard_scores WHERE user_id = ? AND slot_index = 0')
    .get(user.id);
  assert.equal(finalRow.formula_version, LEADERBOARD_CP_FORMULA_VERSION);
  assert.equal(finalRow.total_power, newCp);
  appDb.close();
  console.log('PASS [Blocker 7] rollback-to-old-main write invalidates formula_version and re-upgrade recalculates');
}

// --- Test O: [Suggestion 8] AudioEngine same-URL track switch clears htmlPlayPending when play resolves ---
{
  let resolvePlay;
  class SameUrlMockAudio {
    constructor(src) {
      this.src = src;
      this.loop = false;
      this.preload = '';
      this.volume = 0;
      this.paused = true;
      this.error = null;
      this.readyState = 1;
      this.currentTime = 0;
      this.onerror = null;
    }
    addEventListener() {}
    removeAttribute() {}
    load() {}
    pause() { this.paused = true; }
    play() {
      this.paused = false;
      return new Promise((res) => { resolvePlay = res; });
    }
  }
  globalThis.window = { location: { protocol: 'http:' } };
  globalThis.Audio = SameUrlMockAudio;

  audio.stopBgm(0);
  // Start 'town', then switch to 'route' (same source URL) BEFORE play() promise settles
  audio.playBgm('town', 0);
  assert.equal(audio.needsGestureUnlock(), true, 'Pending while initial play() is in flight');
  audio.playBgm('route', 0);
  resolvePlay();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(audio.needsGestureUnlock(), false, 'Same-URL track switch must NOT leave htmlPlayPending stuck true');
  audio.stopBgm(0);
  console.log('PASS [Suggestion 8] AudioEngine same-URL switch clears htmlPlayPending cleanly');
}

// --- Test P: [Suggestion 9] MultiplayerClient dedupes rapid reconnectNow & expires serverUpdating safely ---
{
  let socketsOpened = 0;
  let scheduledTimers = [];
  const fakeWindow = {
    location: { protocol: 'http:', host: '127.0.0.1:4173' },
    setTimeout: (fn, ms) => {
      const id = scheduledTimers.length + 1;
      scheduledTimers.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout: (id) => {
      const t = scheduledTimers.find((x) => x.id === id);
      if (t) t.cleared = true;
    },
    setInterval: () => 999,
    clearInterval: () => {},
  };
  class FakeWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    constructor(url) {
      socketsOpened += 1;
      this.url = url;
      this.readyState = FakeWebSocket.CONNECTING;
      this.listeners = new Map();
    }
    addEventListener(type, cb) {
      const list = this.listeners.get(type) ?? [];
      list.push(cb);
      this.listeners.set(type, list);
    }
    emit(type, ev = {}) {
      for (const cb of this.listeners.get(type) ?? []) cb(ev);
    }
    send() {}
    close() {
      this.readyState = FakeWebSocket.CLOSED;
    }
  }
  globalThis.window = fakeWindow;
  globalThis.WebSocket = FakeWebSocket;

  const client = new WorldMultiplayerClient();
  client.connect({
    mapId: 'yuanshen',
    x: 100,
    y: 100,
    facing: 'right',
    dirY: 'f',
    nickname: '测试员',
    avatar: { gender: 'M', costumeId: 'starter_cap', followSpeciesId: 'youyalu', followIsShiny: false },
  });
  assert.equal(socketsOpened, 1);
  // Rapid back-to-back resume events (visibilitychange + pageshow) MUST NOT tear down fresh CONNECTING socket
  client.reconnectNow({ forceStale: true });
  client.reconnectNow({ forceStale: true });
  assert.equal(socketsOpened, 1, 'Fresh CONNECTING socket (<' + WS_STALE_CONNECTING_THRESHOLD_MS + 'ms) must not trigger duplicate handshake');

  // Trigger server_updating -> transient close -> safety timeout must survive close and clear serverUpdating
  const sock = client.ws;
  sock.readyState = FakeWebSocket.OPEN;
  sock.emit('open');
  sock.emit('message', { data: JSON.stringify({ type: 'server_updating' }) });
  assert.equal(client.getSnapshot().serverUpdating, true);
  sock.emit('close', { code: 1006, reason: 'RESTART' });
  assert.equal(client.getSnapshot().serverUpdating, true, 'Remains true briefly during rolling restart');
  const updTimer = scheduledTimers.find((t) => !t.cleared && t.ms === WS_SERVER_UPDATING_TIMEOUT_MS);
  assert.ok(updTimer, 'serverUpdating fallback timer must survive transient close');
  updTimer.fn();
  assert.equal(client.getSnapshot().serverUpdating, false, 'serverUpdating must clear after fallback timeout');
  client.disconnect();
  console.log('PASS [Suggestion 9] MultiplayerClient dedupes rapid reconnect & expires serverUpdating safely');
}

// --- Test Q: [Round 2 Blocker 1] Legacy client PUT/Binary/Delta stripping stored starter + dual-starter baseStageId priority ---
{
  const dbPath = path.join(tmpDir, 'r2-blocker1.sqlite');
  const appDb = new AppDatabase(dbPath);
  const reg = appDb.createUser({ username: 'r2b1_u1', password: 'Password123!' });
  assert.equal(reg.ok, true);
  const user = reg.user;

  const lv100Starter = createSpriteInstance('huobaotu', 100, {
    isStarter: true,
    isShiny: true,
    crownTarget: 5,
    nickname: '满级老主宠',
  });
  const nonStarter = createSpriteInstance('kelebing', 50, { isStarter: false, crownTarget: 4 });
  const base = ensureV3State(createDemoMemorySave(0));
  delete base.isDemoMemory;
  base.starterId = 'huoxintu';
  base.party = [nonStarter];
  base.storage = [lv100Starter];

  // 1) Dual-starter conflict: party has non-starter flagged isStarter, storage has evolved true starter
  const dualConflict = structuredClone(base);
  dualConflict.party[0].isStarter = true;
  dualConflict.storage[0].isStarter = true;
  const sanCodec = sanitizePetInvariants(dualConflict);
  assert.equal(sanCodec.save.party[0].isStarter, undefined, 'codec must strip non-starter in party when storage holds true starter');
  assert.equal(sanCodec.save.storage[0].isStarter, true, 'codec must preserve evolved true starter in storage by baseStageId');

  // Seed cloud save with stored Lv.100 starter
  const seeded = appDb.upsertSaveSlot(user.id, 0, base, 0);
  assert.equal(seeded.ok, true);
  let ver = seeded.version;

  // 2) Legacy client JSON PUT strips isStarter from storage[0]
  const legacyJson = structuredClone(base);
  delete legacyJson.storage[0].isStarter;
  legacyJson.pos = { x: legacyJson.pos.x + 12, y: legacyJson.pos.y };
  const putRes = appDb.upsertSaveSlot(user.id, 0, legacyJson, ver);
  assert.equal(putRes.ok, true);
  assert.equal(putRes.serverOwnedRestored, true);
  assert.equal(putRes.authoritativeOverrides?.starterUid, lv100Starter.uid);
  const afterJson = appDb.getSaveSlot(user.id, 0);
  assert.equal(afterJson?.save.storage[0].isStarter, true, 'JSON PUT must restore stripped stored starter isStarter');
  assert.equal(evaluateReleaseProtection(afterJson.save.storage[0]).unlockable, false);
  ver = putRes.version;

  // 3) Legacy client Binary PUT strips isStarter from storage[0]
  const legacyBin = structuredClone(afterJson.save);
  delete legacyBin.storage[0].isStarter;
  legacyBin.pos = { x: legacyBin.pos.x + 12, y: legacyBin.pos.y };
  const binRes = appDb.putBinarySnapshot(user.id, 0, encodeSnapshot(legacyBin).frame, {
    expectedVersion: ver,
    clientWriteId: 'legacy-bin-1',
  });
  assert.equal(binRes.ok, true);
  assert.equal(binRes.serverOwnedRestored, true);
  assert.equal(binRes.authoritativeOverrides?.starterUid, lv100Starter.uid);
  const afterBin = appDb.getSaveSlot(user.id, 0);
  assert.equal(afterBin?.save.storage[0].isStarter, true, 'Binary PUT must restore stripped stored starter isStarter');
  ver = binRes.version;

  // 4) Legacy client Delta PATCH walks 1 step and strips isStarter from storage[0]
  const cloudBase = afterBin.save;
  const baseEnc = encodeSnapshot(cloudBase);
  const legacyDeltaTarget = structuredClone(cloudBase);
  delete legacyDeltaTarget.storage[0].isStarter;
  legacyDeltaTarget.pos = { x: legacyDeltaTarget.pos.x + 16, y: legacyDeltaTarget.pos.y };
  const deltaFrame = encodeDelta(cloudBase, legacyDeltaTarget, {
    expectedVersion: ver,
    baseHashBytes: baseEnc.stateHashBytes,
  }).frame;
  const patchRes = appDb.applyBinaryDelta(user.id, 0, deltaFrame);
  assert.equal(patchRes.ok, true);
  assert.equal(patchRes.serverOwnedRestored, true);
  assert.equal(patchRes.authoritativeOverrides?.starterUid, lv100Starter.uid);
  const afterPatch = appDb.getSaveSlot(user.id, 0);
  assert.equal(afterPatch?.save.storage[0].isStarter, true, 'Delta PATCH must restore stripped stored starter isStarter');

  // 5) Client applyAuthoritativeOverrides restores isStarter on client copy
  const fixedClient = applyAuthoritativeOverrides(legacyDeltaTarget, patchRes.authoritativeOverrides);
  assert.equal(fixedClient.storage[0].isStarter, true, 'Client applyAuthoritativeOverrides must restore starterUid');
  appDb.close();
  console.log('PASS [Round 2 Blocker 1] legacy JSON/Binary/Delta writes cannot strip stored starter + baseStageId priority');
}

// --- Test S: [Round 2 Blocker 3] Cross-slot / cross-epoch deferred updater isolation ---
{
  const charA = ensureV3State(createDemoMemorySave(0));
  charA.slotIndex = 0;
  charA.createdAt = '2026-01-01T00:00:00.000Z';
  charA.pearls = 1000;

  const charB = ensureV3State(createDemoMemorySave(1));
  charB.slotIndex = 1;
  charB.createdAt = '2026-02-01T00:00:00.000Z';
  charB.pearls = 5000;

  // Character A queued a local write during runCredit (+30 pearls)
  const queuedFromA = [
    {
      epoch: 10,
      slotIndex: 0,
      createdAt: charA.createdAt,
      updater: (prev) => ({ ...prev, mapId: 'shanbei' }),
    },
  ];

  // Switch to Character B (epoch 11, slot 1) after B's shop purchase (-200 pearls -> 4800):
  // Guard MUST discard A's queued entries and never pollute B!
  const charBAfterShop = { ...charB, pearls: 4800 };
  const drainOnB = drainDeferredSaveUpdaters(charBAfterShop, queuedFromA, {
    epoch: 11,
    slotIndex: 1,
    createdAt: charB.createdAt,
  });
  assert.equal(drainOnB.appliedCount, 0);
  assert.equal(drainOnB.changed, false);
  assert.equal(drainOnB.next.slotIndex, 1);
  assert.equal(drainOnB.next.pearls, 4800);
  assert.equal(drainOnB.next.mapId, charB.mapId);

  // Staying on Character A after runCredit (+30 pearls -> 1030):
  // Guard DOES apply A's entry cleanly onto A's credited save (preserving +30 pearls!)
  const charACredited = { ...charA, pearls: 1030 };
  const drainOnA = drainDeferredSaveUpdaters(charACredited, queuedFromA, {
    epoch: 10,
    slotIndex: 0,
    createdAt: charA.createdAt,
  });
  assert.equal(drainOnA.appliedCount, 1);
  assert.equal(drainOnA.next.pearls, 1030, 'Character A 30-pearl credit preserved');
  assert.equal(drainOnA.next.mapId, 'shanbei', 'Character A local move preserved');
  console.log('PASS [Round 2 Blocker 3] deferred updaters strictly isolated by (epoch, slotIndex, createdAt)');
}

// --- Test T: [Round 2 Blocker 4] PartyV2 evolve/item updaters run on latest prev and preserve shop receipt ---
{
  const initial = ensureV3State(createDemoMemorySave(0));
  initial.pearls = 120000;
  initial.items = { ...initial.items, ball_normal: 25, donut_mid: 25 };
  const evolvable = createSpriteInstance('huoxintu', 18, { isStarter: false, crownTarget: 3 });
  initial.party = [evolvable, ...initial.party.slice(1)];

  // Authoritative shop purchase (-200 pearls -> 119800, +1 ball_normal -> 26) resolves while PartyV2 actions were queued:
  const afterShop = structuredClone(initial);
  afterShop.pearls = 119800;
  afterShop.items.ball_normal = 26;

  // Replay PartyV2's prev-based evolve + single item + chunked item updaters onto afterShop
  const queued = [
    {
      epoch: 3,
      slotIndex: 0,
      createdAt: initial.createdAt,
      updater: (prev) => {
        const applied = evolvePetInV2Save(prev, evolvable.uid);
        return applied.ok ? applied.nextSave : prev;
      },
    },
    {
      epoch: 3,
      slotIndex: 0,
      createdAt: initial.createdAt,
      updater: (prev) => {
        const applied = applyPetItemToV2Save(prev, evolvable.uid, 'donut_mid', { qty: 1 });
        return applied.ok ? applied.nextSave : prev;
      },
    },
    {
      epoch: 3,
      slotIndex: 0,
      createdAt: initial.createdAt,
      updater: (prev) => {
        const applied = applyPetItemChunkedToV2Save(prev, evolvable.uid, 'donut_mid', 22);
        return applied.totalUsed > 0 ? applied.nextSave : prev;
      },
    },
  ];

  const drained = drainDeferredSaveUpdaters(afterShop, queued, {
    epoch: 3,
    slotIndex: 0,
    createdAt: initial.createdAt,
  });
  assert.equal(drained.next.pearls, 119800, 'Authoritative 119800 pearls MUST NOT revert to 120000');
  assert.equal(drained.next.items.ball_normal, 26, 'Authoritative 26 pokeballs MUST NOT revert to 25');
  const finalPet = drained.next.party.find((p) => p.uid === evolvable.uid);
  assert.equal(finalPet?.speciesId, 'huoweitu', 'Evolution must apply cleanly on top of shop receipt');
  assert.ok((finalPet?.level ?? 0) > 18, 'Donut EXP must apply cleanly on top of shop receipt');
  console.log('PASS [Round 2 Blocker 4] PartyV2 evolve/item/chunked updaters preserve concurrent shop pearls & items');
}

// --- Test V: [Round 2 Suggestion 6] AudioEngine unlock() + same-URL switch clears htmlPlayPending ---
{
  let rejectInitial;
  let resolveUnlock;
  let plays = 0;
  class UnlockSameUrlMockAudio {
    constructor(src) {
      this.src = src;
      this.loop = false;
      this.preload = '';
      this.volume = 0;
      this.paused = true;
      this.error = null;
      this.readyState = 1;
      this.currentTime = 0;
      this.onerror = null;
    }
    addEventListener() {}
    removeAttribute() {}
    load() {}
    pause() { this.paused = true; }
    play() {
      plays += 1;
      this.paused = false;
      if (plays === 1) return new Promise((_r, rej) => { rejectInitial = rej; });
      return new Promise((res) => { resolveUnlock = res; });
    }
  }
  globalThis.window = { location: { protocol: 'http:' } };
  globalThis.Audio = UnlockSameUrlMockAudio;

  audio.stopBgm(0);
  audio.playBgm('town', 0);
  const blockErr = new Error('Autoplay blocked');
  blockErr.name = 'NotAllowedError';
  rejectInitial(blockErr);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(audio.needsGestureUnlock(), true);

  // User gesture triggers unlock() -> play() pending; before it settles, same-URL scene switches to 'route'
  audio.unlock();
  assert.equal(audio.needsGestureUnlock(), true);
  audio.playBgm('route', 0);
  resolveUnlock();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(audio.needsGestureUnlock(), false, 'unlock() followed by same-URL switch must clear htmlPlayPending');
  audio.stopBgm(0);
  delete globalThis.window;
  delete globalThis.Audio;
  console.log('PASS [Round 2 Suggestion 6] AudioEngine unlock() + same-URL switch clears htmlPlayPending');
}

// --- Test W: [Round 2 Suggestion 7] Ops rollback to lower saves.version force-synced by backfillLeaderboardScores ---
{
  const dbPath = path.join(tmpDir, 'r2-suggestion7.sqlite');
  let appDb = new AppDatabase(dbPath);
  const reg = appDb.createUser({ username: 'r2s7_u1', password: 'Password123!' });
  assert.equal(reg.ok, true);
  const user = reg.user;

  const realSave = ensureV3State(createDemoMemorySave(0));
  const realCp = calcTrainerCp(realSave);
  const seeded = appDb.upsertSaveSlot(user.id, 0, realSave, 0);
  assert.equal(seeded.ok, true);
  appDb.close();

  // Simulate ops restoring saves to lower version (1) while leaderboard_scores still holds higher save_version (10) & inflated CP
  const raw = new DatabaseSync(dbPath);
  raw.prepare('UPDATE leaderboard_scores SET save_version = 10, total_power = 999999 WHERE user_id = ? AND slot_index = 0')
    .run(user.id);
  raw.close();

  appDb = new AppDatabase(dbPath);
  const row = appDb.getRawDb()
    .prepare('SELECT save_version, formula_version, total_power FROM leaderboard_scores WHERE user_id = ? AND slot_index = 0')
    .get(user.id);
  assert.equal(row.save_version, seeded.version, 'Backfill must force-sync downgraded ops-restored saves.version');
  assert.equal(row.formula_version, LEADERBOARD_CP_FORMULA_VERSION);
  assert.equal(row.total_power, realCp, 'Backfill must clear inflated orphan score after ops restore');
  appDb.close();
  console.log('PASS [Round 2 Suggestion 7] backfillLeaderboardScores force-syncs ops-restored lower saves.version');
}

// --- Test X: [Round 3 Blocker 1] Legacy client releasing stored Lv.5 3★ starter rejected on JSON/SNJW/SNJD ---
{
  const dbPath = path.join(tmpDir, 'r3-blocker1.sqlite');
  const appDb = new AppDatabase(dbPath);
  const reg = appDb.createUser({ username: 'r3b1_u1', password: 'Password123!' });
  assert.equal(reg.ok, true);
  const user = reg.user;

  const lv5Starter = createSpriteInstance('youyalu', 5, {
    isStarter: true,
    isShiny: false,
    crownTarget: 3,
    nickname: '初始小鹿',
  });
  const mate = createSpriteInstance('kelebing', 20, { isStarter: false, crownTarget: 3 });
  const base = ensureV3State(createDemoMemorySave(0));
  delete base.isDemoMemory;
  base.starterId = 'youyalu';
  base.party = [mate];
  base.storage = [lv5Starter];
  base.v3.releasedCount = 0;

  const seeded = appDb.upsertSaveSlot(user.id, 0, base, 0);
  assert.equal(seeded.ok, true);
  const cloud0 = appDb.getSaveSlot(user.id, 0);
  assert.ok(cloud0);

  // Legacy client releases the Lv.5 3★ starter from storage (uid disappears + releasedCount + 1)
  const releasedCandidate = structuredClone(cloud0.save);
  releasedCandidate.storage = [];
  releasedCandidate.v3.releasedCount = 1;

  // 1) JSON PUT rejected with 409 STARTER_PROTECTED
  const putRes = appDb.upsertSaveSlot(user.id, 0, releasedCandidate, seeded.version, 'put');
  assert.equal(putRes.ok, false);
  assert.equal(putRes.conflict?.error, 'STARTER_PROTECTED');
  assert.equal(putRes.conflict?.save.storage[0]?.uid, lv5Starter.uid);

  // 2) Binary SNJW PUT rejected with 409 STARTER_PROTECTED
  const binRes = appDb.putBinarySnapshot(user.id, 0, encodeSnapshot(releasedCandidate).frame, {
    expectedVersion: seeded.version,
    clientWriteId: 'r3-release-starter-bin',
  });
  assert.equal(binRes.ok, false);
  assert.equal(binRes.status, 409);
  assert.equal(binRes.conflict?.error, 'STARTER_PROTECTED');

  // 3) Binary SNJD Delta PATCH rejected with 409 STARTER_PROTECTED
  const baseEnc = encodeSnapshot(cloud0.save);
  const deltaFrame = encodeDelta(cloud0.save, releasedCandidate, {
    expectedVersion: seeded.version,
    baseHashBytes: baseEnc.stateHashBytes,
  }).frame;
  const patchRes = appDb.applyBinaryDelta(user.id, 0, deltaFrame);
  assert.equal(patchRes.ok, false);
  assert.equal(patchRes.status, 409);
  assert.equal(patchRes.conflict?.error, 'STARTER_PROTECTED');

  // Verify cloud save completely untouched (version, starter in storage, releasedCount === 0)
  const cloudAfter = appDb.getSaveSlot(user.id, 0);
  assert.equal(cloudAfter?.version, seeded.version);
  assert.equal(cloudAfter?.save.storage.length, 1);
  assert.equal(cloudAfter?.save.storage[0]?.uid, lv5Starter.uid);
  assert.equal(cloudAfter?.save.storage[0]?.isStarter, true);
  assert.equal(cloudAfter?.save.v3?.releasedCount, 0);
  appDb.close();
  console.log('PASS [Round 3 Blocker 1] JSON/SNJW/SNJD all reject releasing stored Lv.5 3★ starter with 409 STARTER_PROTECTED');
}

// --- Test Y: [Round 3 Blocker 2] BagAndShopV2 donut feed during mail credit preserves 120030 pearls ---
{
  const initial = ensureV3State(createDemoMemorySave(0));
  initial.pearls = 120000;
  initial.items = { ...initial.items, donut_mid: 10 };
  const trainee = createSpriteInstance('huoxintu', 10, { isStarter: false, crownTarget: 3 });
  initial.party = [trainee, ...initial.party.slice(1)];

  // Authoritative mail credit (+30 pearls -> 120030) resolves while BagAndShopV2 fed 1 donut
  const afterMailCredit = structuredClone(initial);
  afterMailCredit.pearls = 120030;

  const queued = [
    {
      epoch: 4,
      slotIndex: 0,
      createdAt: initial.createdAt,
      updater: (prev) => {
        const applied = applyPetItemToV2Save(prev, trainee.uid, 'donut_mid', { qty: 1 });
        return applied.ok ? applied.nextSave : prev;
      },
    },
  ];
  const drained = drainDeferredSaveUpdaters(afterMailCredit, queued, {
    epoch: 4,
    slotIndex: 0,
    createdAt: initial.createdAt,
  });
  assert.equal(drained.next.pearls, 120030, 'BagAndShopV2 donut feed MUST preserve 120030 pearls from mail credit');
  assert.equal(drained.next.items.donut_mid, 9, 'Donut count decremented cleanly');
  const fedPet = drained.next.party.find((p) => p.uid === trainee.uid);
  assert.ok((fedPet?.level ?? 0) > 10 || (fedPet?.exp ?? 0) > 0, 'Pet gained donut EXP cleanly');
  console.log('PASS [Round 3 Blocker 2] BagAndShopV2 item feed preserves authoritative 120030 pearls');
}

// --- Test Z: [Round 3 Blocker 3] Transient connectionLost retains queued deposit until WS reconnect ---
{
  const initial = ensureV3State(createDemoMemorySave(0));
  initial.slotIndex = 0;
  initial.pearls = 120000;
  initial.items = { ...initial.items, ball_normal: 25 };
  const targetPet = initial.party[1];
  assert.ok(targetPet);

  // Deposit queued while shop purchase is in flight (+ one stale entry from another epoch that must be dropped)
  let pendingQueue = [
    {
      epoch: 1,
      slotIndex: 1,
      createdAt: 'other-role',
      updater: (prev) => ({ ...prev, pearls: 0 }),
    },
    {
      epoch: 7,
      slotIndex: 0,
      createdAt: initial.createdAt,
      updater: (prev) => {
        const next = structuredClone(prev);
        const idx = next.party.findIndex((p) => p.uid === targetPet.uid);
        if (idx >= 0 && next.party.length > 1) {
          next.storage.unshift(...next.party.splice(idx, 1));
        }
        return next;
      },
    },
  ];

  // Shop purchase resolves while connectionLost === true (canDrainNow === false):
  // MUST drop cross-slot stale entry, MUST RETAIN active role's deposit!
  const shopReceipt = structuredClone(initial);
  shopReceipt.pearls = 119800;
  shopReceipt.items.ball_normal = 26;

  const duringDrop = takeDrainableDeferredUpdaters(pendingQueue, {
    canDrainNow: false,
    sessionLocked: false,
    epoch: 7,
    slotIndex: 0,
    createdAt: initial.createdAt,
  });
  assert.equal(duringDrop.readyToReplay.length, 0);
  assert.equal(duringDrop.retained.length, 1, 'Queued deposit MUST be retained during transient connectionLost');
  pendingQueue = duringDrop.retained;

  // WS reconnects -> connectionLost clears (canDrainNow === true) -> auto-drain replays retained deposit onto shopReceipt!
  const afterReconnect = takeDrainableDeferredUpdaters(pendingQueue, {
    canDrainNow: true,
    sessionLocked: false,
    epoch: 7,
    slotIndex: 0,
    createdAt: initial.createdAt,
  });
  assert.equal(afterReconnect.readyToReplay.length, 1);
  assert.equal(afterReconnect.retained.length, 0);
  const drained = drainDeferredSaveUpdaters(shopReceipt, afterReconnect.readyToReplay, {
    epoch: 7,
    slotIndex: 0,
    createdAt: initial.createdAt,
  });
  assert.equal(drained.next.pearls, 119800, 'Shop pearls preserved after reconnect drain');
  assert.equal(drained.next.items.ball_normal, 26, 'Shop pokeballs preserved after reconnect drain');
  assert.ok(drained.next.storage.some((p) => p.uid === targetPet.uid), 'Deposited pet survives transient WS drop!');
  assert.ok(!drained.next.party.some((p) => p.uid === targetPet.uid));
  console.log('PASS [Round 3 Blocker 3] transient connectionLost retains queued deposit & replays cleanly on reconnect');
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
