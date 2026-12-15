import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { act, all, mount, one, unmount } from '../dom.mjs';
import { display, environment, launch, press } from './fixture.mjs';
import { ALL_SPECIES } from '../../../src/data/sprites.ts';
import { FULL_DEX_ARCHIVE } from '../../../src/data/fullDexArchive.ts';
import { audio } from '../../../src/engine/audio.ts';
import { resolveBillBlessingStages } from '../../../src/engine/battleSetup.ts';
import { createSpriteInstance } from '../../../src/engine/core.ts';
import { advanceVirtualDay, createFreshSave, ensureV3State, refreshDailyIfNeeded } from '../../../src/engine/save.ts';
import { isNoiseClientError } from '../../../src/features/ops/errors.ts';
import { resolveBattleSpriteFlip } from '../../../src/v2/battle/battleTypes.ts';
import { EvAllocatorV2 } from '../../../src/v2/postbattle/EvAllocatorV2.tsx';
import { getV2BillBlessingStages } from '../../../src/v2/runtime/v2CloudBridge.ts';

// ============================================================================
// #77: Sprite Facing Invariant (ALL 166 species), Dual-Type HUD Non-Overlap,
// and Original CrownStrip Unification (zero 5-pointed quality stars)
// ============================================================================

test('#77: every shipped species (166/166 including zhenyagusi & bobo) faces right as player and left as enemy', () => {
  assert.equal(ALL_SPECIES.length, 166);
  for (const sp of ALL_SPECIES) {
    assert.equal(
      resolveBattleSpriteFlip(sp.id, 'player'),
      false,
      `${sp.id} (${sp.name}) should not be horizontally flipped on player side`,
    );
    assert.equal(
      resolveBattleSpriteFlip(sp.id, 'enemy'),
      true,
      `${sp.id} (${sp.name}) should be horizontally flipped to face player on enemy side`,
    );
  }
});

test('#77: BattleV2 dual-type wings (zhenyagusi vs yaqi) pair orbs and original CrownStrip inside non-overlapping flex badges with zero 5-pointed stars', async (t) => {
  environment(t, 0.4);
  const playerPet = createSpriteInstance('zhenyagusi', 100, { crownTarget: 5, isShiny: true, customSkills: ['longzhinu'] });
  const enemyPet = createSpriteInstance('yaqi', 41, { crownTarget: 5, isShiny: true, customSkills: ['zhuangji'] });

  await launch({
    props: {
      party: [playerPet],
    },
    config: {
      enemyTeam: [enemyPet],
      canCatch: false,
      mode: 'boss',
    },
  });

  // Both wings wrap orbs + crowns in `.v2-bat-wing-badges` flex containers (never fixed overlapping offsets)
  const badges = all('.v2-bat-wing-badges');
  assert.equal(badges.length, 2);
  for (const row of badges) {
    assert.ok(row.querySelector('.v2-bat-el-orbs'), 'element orbs inside unified flex row');
    assert.ok(row.querySelector('.v2-bat-stars-anchor'), 'crown strip inside unified flex row');
  }

  // Exact dual types rendered cleanly (`恶` + `龙` on both zhenyagusi and yaqi; CSS row-reverse mirrors enemy wing visually)
  const playerOrbs = all('.v2-bat-el-orbs--player .v2-bat-el-orb-char').map((el) => el.textContent);
  const enemyOrbs = all('.v2-bat-el-orbs--enemy .v2-bat-el-orb-char').map((el) => el.textContent);
  assert.deepEqual(playerOrbs, ['恶', '龙']);
  assert.deepEqual(enemyOrbs, ['恶', '龙']);

  // Original CrownStrip SVGs (5 crowns with 5th rainbow crown) and ZERO hud_star_gold/rainbow PNGs
  assert.equal(all('[data-v2-crown-strip="5"]').length, 2);
  assert.equal(all('[data-v2-crown-kind="rainbow"]').length, 2);
  assert.equal(all('img[src*="hud_star_"]').length, 0);

  // CSS guard: `.v2-bat-stars-anchor` must never hardcode `left: 33%` / `right: 33%` over the 2nd orb
  const css = fs.readFileSync(new URL('../../../src/v2/battle/BattleV2.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.v2-bat-stars-anchor--(?:player|enemy)\s*\{[^}]*(?:left|right)\s*:\s*33%/);
});

test('#77/#75 sibling: EvAllocatorV2 displays baby form (displaySpeciesId), shiny filter, and original CrownStrip', (t) => {
  environment(t);
  t.after(() => unmount());
  const pet = createSpriteInstance('yanjingtu', 100, { crownTarget: 5, isShiny: true });
  pet.displaySpeciesId = 'huoxintu';
  const backup = createSpriteInstance('youyalu', 50, { crownTarget: 5, isShiny: true });

  mount(EvAllocatorV2, {
    party: [pet, backup],
    initialEvPool: 10,
    onClose: () => {},
  });

  // Main optical sprite uses baby form `huoxintu` instead of `yanjingtu`
  const stageImg = one('.v2-pb-ev-stage-center img');
  assert.match(stageImg.getAttribute('src') ?? '', /huoxintu_shiny\.png/);
  // Uses CrownStripV2 instead of 5-pointed stars
  assert.ok(one('[data-v2-crown-strip="5"]'));
  assert.equal(all('img[src*="hud_star_"]').length, 0);
  // Filter-only shiny `youyalu` thumb carries its CSS shiny tint filter
  const thumbs = all('.v2-pb-party-thumb-sprite');
  assert.equal(thumbs.length, 2);
  assert.match(thumbs[1].style.filter, /hue-rotate/);
});

// ============================================================================
// #78: Failed Capture Keeps Ball Tray Open (Both BattleV2 & Classic BattleStage)
// ============================================================================

test('#78: BattleV2 keeps ball bag open after failed capture while balls remain, returns to skills on last ball, and prioritizes forced switch on KO', async (t) => {
  // Case 1: 2 balls -> throw 1 fails -> stays on bag tray with 1 ball left
  const { until } = environment(t, 0.98);
  await launch({ foeHp: 14, props: { inventory: { ball_normal: 2 } } });
  await press('[data-v2-hex=bag]');
  await press('[data-v2-bag-item=ball_normal]');
  await act(async () => { display.captures[0].finish(); });
  await until(() => document.querySelector('[data-v2-turn="2"] [data-v2-bag-item=ball_normal]:enabled'), 'stays on bag');
  assert.equal(one('[data-v2-bag-item=ball_normal] .v2-bat-item-count').textContent, '×1');
  assert.equal(all('[data-v2-skill]').length, 0);

  // Case 2: throw the final ball (0 remaining) -> fails -> cleanly returns to skill cards
  await press('[data-v2-bag-item=ball_normal]');
  await act(async () => { display.captures[1].finish(); });
  await until(() => document.querySelector('[data-v2-turn="3"] [data-v2-skill]:enabled'), 'returns to skills after last ball');

  // Case 3: failed catch followed by enemy KO -> forced switch takes precedence over bag retention
  await launch({ hp: 1, foeLevel: 40, foeHp: 14, backup: true, props: { inventory: { ball_normal: 3 } } });
  await press('[data-v2-hex=bag]');
  await press('[data-v2-bag-item=ball_normal]');
  await act(async () => { display.captures[0].finish(); });
  await until(() => document.querySelector('[data-v2-switch-idx="1"]'), 'forced switch after KO');
  assert.equal(all('[data-v2-bag-item]').length, 0);
});

test('#78: classic BattleStage keeps ball bag open after failed capture while balls remain and returns to skills after last ball', async (t) => {
  const { until } = environment(t, 0.98);
  await launch({ classic: true, foeHp: 1, props: { inventory: { ball_normal: 2 } } });
  await press('[data-wild-choice=balls]');
  await press('.battle-hd-item-card');
  await until(() => document.body.textContent.includes('第 2 回合') && document.querySelector('.battle-hd-item-card'), 'classic stays in bag');
  assert.equal(all('.battle-hd-skill-card').length, 0);

  // Throw final ball -> 0 remaining -> returns to skills dock
  await press('.battle-hd-item-card');
  await until(() => document.body.textContent.includes('第 3 回合') && document.querySelector('.battle-hd-skill-card'), 'classic returns to skills');
});

// ============================================================================
// #67: Bill's Blessing (大善人的祝福) Single Source of Truth
// ============================================================================

test('#67: resolveBillBlessingStages aligns save day, server quota consumption, VIP tiers, and offline virtual days', () => {
  const save = ensureV3State(createFreshSave(0, '测试员', 'boy', 'youyalu'));
  const today = '2026-12-15';

  // Unclaimed -> 0
  assert.equal(resolveBillBlessingStages(save, today, { mode: 'daily', remaining: 1 }), 0);

  // Claimed in server quota (remaining 0) even before billBlessingDay persisted -> active (+1/+2/+3 by VIP)
  assert.equal(resolveBillBlessingStages(save, today, { mode: 'daily', remaining: 0 }), 1);
  save.v3.honorVip.level = 1;
  assert.equal(resolveBillBlessingStages(save, today, { mode: 'daily', remaining: 0 }), 2);
  save.v3.honorVip.level = 2;
  assert.equal(resolveBillBlessingStages(save, today, { mode: 'daily', remaining: 0 }), 3);

  // Unlimited quota never falsely activates blessing without billBlessingDay match
  assert.equal(resolveBillBlessingStages(save, today, { mode: 'unlimited', remaining: null }), 0);

  // Offline simulated day (simDayOffset > 0): getV2BillBlessingStages agrees with shop's virtual day key
  const advanced = advanceVirtualDay(save);
  const virtualDay = advanced.daily.dateKey;
  advanced.v3.billBlessingDay = virtualDay;
  assert.equal(getV2BillBlessingStages(advanced), 3);
});

// ============================================================================
// #43: Daily Activity Progress Never Wiped by Timezone/Rollover Date Catch-Up
// ============================================================================

test('#43: refreshDailyIfNeeded preserves same-day server-credited dailyActivity when daily.dateKey lags behind', () => {
  const save = ensureV3State(createFreshSave(0, '测试员', 'boy', 'youyalu'));
  const today = save.daily.dateKey;
  save.daily.dateKey = '2020-01-01'; // Stale local daily key
  save.v3.dailyActivity = {
    day: today,
    score: 25,
    completedIds: ['summon', 'farm'],
    claimedChests: [25],
  };

  const refreshed = ensureV3State(refreshDailyIfNeeded(save));
  assert.equal(refreshed.daily.dateKey, today);
  assert.deepEqual(refreshed.v3.dailyActivity, {
    day: today,
    score: 25,
    completedIds: ['summon', 'farm'],
    claimedChests: [25],
  });

  // Explicit offline "rest to tomorrow" still resets dailyActivity cleanly
  const nextVirtual = advanceVirtualDay(refreshed);
  assert.equal(nextVirtual.v3.dailyActivity.score, 0);
  assert.deepEqual(nextVirtual.v3.dailyActivity.completedIds, []);
});

// ============================================================================
// #54 & #37-1: Audio Gesture Unlock Persistence, Non-Zero Fade Resume & Battle Re-Prewarm
// ============================================================================

test('#54/#37-1: audio tracks gesture unlock state, fades in paused HTML audio on unlock, and re-prewarms battle BGM after leaving battle', async (t) => {
  const created = [];
  class FakeAudio {
    constructor(src) {
      this.src = src;
      this.loop = false;
      this.preload = '';
      this.volume = 1;
      this.paused = true;
      this.readyState = 4;
      this.error = null;
      this.onerror = null;
      this.currentTime = 0;
      this.playCalls = 0;
      this.listeners = new Map();
      created.push(this);
    }
    addEventListener(name, fn) { this.listeners.set(name, fn); }
    removeAttribute(attr) { if (attr === 'src') this.src = ''; }
    load() {}
    pause() { this.paused = true; }
    play() {
      this.playCalls += 1;
      if (FakeAudio.blockNextPlay) {
        const err = new Error('NotAllowed');
        err.name = 'NotAllowedError';
        return Promise.reject(err);
      }
      this.paused = false;
      return Promise.resolve();
    }
  }
  FakeAudio.blockNextPlay = false;

  const origAudio = globalThis.Audio;
  const origWindow = globalThis.window;
  globalThis.Audio = FakeAudio;
  globalThis.window = { setTimeout, clearTimeout, setInterval, clearInterval };
  t.after(() => {
    audio.stopBgm(0);
    globalThis.Audio = origAudio;
    globalThis.window = origWindow;
  });

  audio.stopBgm(0);
  audio.setMuted(false);
  audio.setBgmSource('original');
  audio.setBgmVolume(0.5);

  // 1. Blocked autoplay leaves needsGestureUnlock() === true until a real gesture succeeds
  FakeAudio.blockNextPlay = true;
  audio.playBgm('town', 0);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(audio.needsGestureUnlock(), true);

  // 2. Unlocking resumes playback and clears needsGestureUnlock()
  FakeAudio.blockNextPlay = false;
  audio.unlock();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(audio.needsGestureUnlock(), false);

  // 3. Battle #1 consumes warmed battle track; returning to town re-prewarms battle track for Battle #2!
  audio.playBgm('battle', 0);
  await Promise.resolve();
  const countBeforeReturn = created.length;
  audio.playBgm('town', 0);
  await Promise.resolve();
  assert.ok(
    created.slice(countBeforeReturn).some((el) => el.src.includes('bgm_battle')),
    'returning from battle must re-prewarm bgm_battle for Battle #2+',
  );
});

// ============================================================================
// Client Error Regressions & #42 Sibling Duplicate PlayableKey Guard
// ============================================================================

test('client errors: stackless browser AbortError is filtered as noise while app AbortError with stack is preserved', () => {
  assert.equal(
    isNoiseClientError({
      name: 'AbortError',
      message: 'AbortError: The operation was aborted.',
      stack: '',
    }),
    true,
  );
  assert.equal(
    isNoiseClientError({
      name: 'AbortError',
      message: 'AbortError: The operation was aborted.',
      stack: 'AbortError: The operation was aborted.\n    at handleSave (https://snjlw.z10.dev/assets/index-abc123.js:12:34)',
    }),
    false,
  );
});

test('client errors: overworldStage keyboard handlers guard undefined ev.key from Safari autofill', () => {
  const src = fs.readFileSync(new URL('../../../src/v2/overworld/overworldStage.ts', import.meta.url), 'utf8');
  const keyDownBlock = src.match(/const onKeyDown = [\s\S]*?\};/)?.[0] ?? '';
  const keyUpBlock = src.match(/const onKeyUp = [\s\S]*?\};/)?.[0] ?? '';
  assert.match(keyDownBlock, /typeof ev\.key !== 'string'/);
  assert.match(keyUpBlock, /typeof ev\.key !== 'string'/);
});

test('#42 sibling guard: FULL_DEX_ARCHIVE has zero duplicate playableKey entries across all 462 rows', () => {
  const seen = new Map();
  for (const row of FULL_DEX_ARCHIVE) {
    if (!row.playableKey) continue;
    assert.equal(
      seen.has(row.playableKey),
      false,
      `duplicate playableKey "${row.playableKey}" on #${row.id} (${row.name}) and #${seen.get(row.playableKey)}`,
    );
    seen.set(row.playableKey, row.id);
  }
  // Verify raw source also does not duplicate qiaoba on #367
  const raw = fs.readFileSync(new URL('../../../src/data/fullDexArchive.ts', import.meta.url), 'utf8');
  assert.match(raw, /id:\s*367[\s\S]*?playableKey:\s*'guowangqiaoba'/);
});
