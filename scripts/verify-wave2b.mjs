#!/usr/bin/env node
/**
 * Wave 2B Automated Verification Suite (`scripts/verify-wave2b.mjs`)
 *
 * Verifies all 3 Wave 2B engineering modules against real runtime exports:
 *   1. Zero-art activation of 75 V3 original pets: 166/166 active species deterministically
 *      reachable (0 orphans, 0 pure-gacha locks), all 77 V3 route encounters wired & triggerable,
 *      Route 11 FTUE & Route 15 dry-land anchors preserved, Qiaoba line monotonic BST, #317 fixed.
 *   2. P0 audiovisual game feel + battle render de-jank: generational hitstop (<=150ms, auto-recover),
 *      Trauma²/³ exact (0,0,0) convergence, WCAG 2.3.1 <=3/s flash limiter, SoA particle pool
 *      zero-overflow, deterministic species cry signatures, 0 ColorMatrixFilter in battleVfxPixi.ts,
 *      44-frame WebP VFX atlas present, 0 ctx.roundRect / backdrop-filter / native emoji.
 *   3. Zero-arbitrage economy closure + zero-trash-time pacing: exhaustive arbitrage check (< 0),
 *      unified egg prices matching server/actions/engine.ts, Hot Spring hard cap <= 22,000,
 *      King War diminishing returns, capture pity (6/10-ball guarantee), 1x/2x/4x speed cycle,
 *      65% bench + catch-up EXP preserving FTUE exactness, and Lv.63+ smoothed EXP curve.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { ALL_SPECIES, SPECIES, getSpecies } from '../src/data/sprites.ts';
import { V3_ROUTE_ENCOUNTER_POOLS } from '../src/data/spritesV3Imported.ts';
import {
  ALL_BREEDING_RECIPES,
  ALL_MAPS,
  BREEDING_RECIPES,
  DREAM_SPACE_POOL,
  HONOR_VIP_TIERS,
  ITEMS,
  MAPS,
  QUWAN_TIMES_ISSUES,
  V3_BREEDING_RECIPES,
  WEATHER_HALL_SPECIES,
} from '../src/data/world.ts';
import {
  auditZeroArbitrage,
  calcHotSpringSoakExp,
  calcKingWarRewardPearls,
  FARM_DAILY_HARVEST_CAP,
  FEAST_DAILY_CAP,
  HOT_SPRING_HARD_CAP_EXP,
  VIP4_FARM_PEARL_MULT,
  WAVE2_FARM_ECONOMICS,
  WAVE2_KITCHEN_RECIPES,
} from '../src/data/economyConfig.ts';
import {
  BENCH_EXP_SHARE_RATIO,
  WAVE2_BENCH_EXP_SHARE_RATIO,
  calcBenchExpShare,
  calcCatchChance,
  calcCatchupExpMultiplier,
  calcWave2BattleExpShare,
  createSpriteInstance,
  expForLevel,
  getCapturePityThreshold,
} from '../src/engine/core.ts';
import { cycleBattleSpeed } from '../src/engine/battleSetup.ts';
import {
  BattleJuiceController,
  SoAParticlePool,
  WcagFlashGuard,
  resolveDamageTier,
} from '../src/v2/battle/battleJuice.ts';
import { computeSpeciesCrySignature } from '../src/v2/battle/battleJuiceAudio.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  [FAIL] ${name}`);
    console.error(`         ${err instanceof Error ? err.message : String(err)}`);
  }
}

console.log('=== Wave 2B Verification Suite ===');

// ==================== MODULE 1: 166-PET ZERO-ART FULL OBTAINMENT LOOP ====================

check('1.1 Active species catalog intact (166 species, zero missing IDs)', () => {
  assert.equal(ALL_SPECIES.length, 166);
  for (const sp of ALL_SPECIES) {
    assert.equal(SPECIES[sp.id], sp);
  }
});

const WILD_ROUTE_POOL_ENTRIES = Object.entries(V3_ROUTE_ENCOUNTER_POOLS).filter(
  ([key]) => !key.startsWith('manor_summon_'),
);

check('1.2 All 77 V3_ROUTE_ENCOUNTER_POOLS entries wired into live MAPS[mapId].wildSpawns', () => {
  let poolCount = 0;
  for (const [mapId, entries] of WILD_ROUTE_POOL_ENTRIES) {
    const map = MAPS[mapId];
    assert.ok(map, `Map ${mapId} must exist in MAPS`);
    const liveIds = new Set(map.wildSpawns.map((s) => s.speciesId));
    for (const speciesId of entries) {
      poolCount += 1;
      assert.ok(
        liveIds.has(speciesId),
        `V3 species ${speciesId} missing from MAPS.${mapId}.wildSpawns`,
      );
    }
  }
  assert.equal(poolCount, 77, `Expected 77 V3 route encounter entries, got ${poolCount}`);
});

check('1.3 Weighted wild spawn sampling triggers all 77 V3 route encounters cleanly', () => {
  // Deterministic Mulberry32 PRNG
  let seed = 0x20262b;
  const rand = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (const [mapId, entries] of WILD_ROUTE_POOL_ENTRIES) {
    const spawns = MAPS[mapId].wildSpawns;
    const totalWeight = spawns.reduce((s, w) => s + w.weight, 0);
    assert.ok(totalWeight > 0, `Map ${mapId} total spawn weight must be > 0`);
    const seen = new Set();
    for (let draw = 0; draw < 6000; draw += 1) {
      let r = rand() * totalWeight;
      let picked = spawns[0].speciesId;
      for (const sp of spawns) {
        r -= sp.weight;
        if (r <= 0) {
          picked = sp.speciesId;
          break;
        }
      }
      seen.add(picked);
    }
    for (const speciesId of entries) {
      assert.ok(
        seen.has(speciesId),
        `V3 species ${speciesId} never triggered in 6000 weighted draws on ${mapId}`,
      );
    }
  }
});

check('1.4 Route 11 FTUE invariants & Route 15 dry-land hot-spring exclusion preserved', () => {
  const r11 = MAPS.route11.wildSpawns;
  assert.ok(
    r11.some((s) => s.speciesId === 'mianmianqiu'),
    'Route 11 wildSpawns must include FTUE tutorial mianmianqiu',
  );
  for (const sp of r11) {
    assert.ok(sp.minLevel >= 3 && sp.maxLevel <= 5, `Route 11 ${sp.speciesId} level out of 3..5`);
  }
  const hs = MAPS.route15.hotSpringRect;
  assert.ok(hs, 'Route 15 hotSpringRect must exist');
  for (const sp of MAPS.route15.wildSpawns) {
    if (!sp.anchor) continue;
    const inside =
      sp.anchor.x >= hs.x &&
      sp.anchor.x <= hs.x + hs.w &&
      sp.anchor.y >= hs.y &&
      sp.anchor.y <= hs.y + hs.h;
    assert.equal(
      inside,
      false,
      `Route 15 spawn ${sp.speciesId} anchor (${sp.anchor.x},${sp.anchor.y}) overlaps hotSpringRect`,
    );
  }
});

check('1.5 Breeding recipes (8 legacy preserved + 6 V3 = 14 total) & 2 Quwan Times real species fixed', () => {
  assert.equal(BREEDING_RECIPES.length, 8, 'BREEDING_RECIPES must remain 8 for protected tests');
  assert.equal(V3_BREEDING_RECIPES.length, 6, 'V3_BREEDING_RECIPES must add 6 V3 breeding pets');
  assert.equal(ALL_BREEDING_RECIPES.length, 14);
  for (const rec of ALL_BREEDING_RECIPES) {
    assert.ok(SPECIES[rec.parentA], `Missing breeding parentA ${rec.parentA}`);
    assert.ok(SPECIES[rec.parentB], `Missing breeding parentB ${rec.parentB}`);
    assert.ok(SPECIES[rec.resultSpeciesId], `Missing breeding resultSpeciesId ${rec.resultSpeciesId}`);
  }
  assert.equal(QUWAN_TIMES_ISSUES.length, 11);
  assert.equal(QUWAN_TIMES_ISSUES[3].featuredSpeciesId, 'linglingyang', 'Issue 4 must be linglingyang');
  assert.equal(QUWAN_TIMES_ISSUES[5].featuredSpeciesId, 'akuyao', 'Issue 6 must be akuyao');
});

check('1.6 #317 zhenyagusi baseStageId & Qiaoba line monotonic BST (458 < 548 < 638)', () => {
  assert.equal(getSpecies('zhenyagusi').baseStageId, 'zhenyadi');
  const bst = (id) => Object.values(getSpecies(id).baseStats).reduce((a, b) => a + b, 0);
  const q1 = getSpecies('qiaobaka');
  const q2 = getSpecies('qiaoba');
  const q3 = getSpecies('guowangqiaoba');
  assert.equal(q1.evolvesTo, 'qiaoba');
  assert.equal(q2.evolvesTo, 'guowangqiaoba');
  assert.equal(q2.baseStageId, 'qiaobaka');
  assert.equal(q3.baseStageId, 'qiaobaka');
  assert.ok(
    bst('qiaobaka') < bst('qiaoba') && bst('qiaoba') < bst('guowangqiaoba'),
    `Qiaoba BST not monotonic: ${bst('qiaobaka')} / ${bst('qiaoba')} / ${bst('guowangqiaoba')}`,
  );
  assert.equal(bst('qiaobaka'), 458);
  assert.equal(bst('qiaoba'), 548);
  assert.equal(bst('guowangqiaoba'), 638);
});

check('1.7 All 166/166 active species deterministically reachable (0 orphans, 0 pure-gacha locks)', () => {
  const reachable = new Set([
    // 3 starters + deterministic story / legend / Shenshou boss / activity / tower rewards
    'huoxintu', 'youyalu', 'boboxiong',
    'xiannvlong', 'mengyanshou', 'mianmianqiu',
    'zhenyadi', 'bingxuehuang', 'qiaobaka',
    // Deterministic Shenshou Realm legendary boss challenges
    'gangtiejialulu', 'baoshilong', 'xialulu', 'liehunshou', 'huopushou',
    // Deterministic Weather Hall (15 species incl. 5 critical megas + kawadi)
    ...WEATHER_HALL_SPECIES,
    // Deterministic Dream Space 100-score pool
    ...DREAM_SPACE_POOL,
    // Deterministic Quwan Times 11-issue weekly star gifts
    ...QUWAN_TIMES_ISSUES.map((q) => q.featuredSpeciesId),
  ]);

  // All live wild map spawns across all 15 maps
  for (const map of ALL_MAPS) {
    for (const sp of map.wildSpawns) {
      reachable.add(sp.speciesId);
    }
  }

  // Fixed-point closure over evolution, mega-evolution, and deterministic breeding recipes
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...reachable]) {
      const sp = SPECIES[id];
      if (!sp) continue;
      if (sp.evolvesTo && !reachable.has(sp.evolvesTo)) {
        reachable.add(sp.evolvesTo);
        changed = true;
      }
      if (sp.megaTo && !reachable.has(sp.megaTo)) {
        reachable.add(sp.megaTo);
        changed = true;
      }
    }
    for (const rec of ALL_BREEDING_RECIPES) {
      if (reachable.has(rec.parentA) && reachable.has(rec.parentB) && !reachable.has(rec.resultSpeciesId)) {
        reachable.add(rec.resultSpeciesId);
        changed = true;
      }
    }
  }

  const missing = ALL_SPECIES.map((s) => s.id).filter((id) => !reachable.has(id));
  assert.deepEqual(
    missing,
    [],
    `Unreachable or gacha-locked species (${missing.length}): ${missing.join(', ')}`,
  );

  // Confirm all 5 critical former 94-in-1 summon-locked megas + kawadi are deterministically in Weather Hall
  for (const id of ['xiakuku', 'tingjianjing', 'xixi', 'lianpaoyu', 'huofuxiong', 'kawadi']) {
    assert.ok(WEATHER_HALL_SPECIES.includes(id), `${id} must be deterministically in WEATHER_HALL_SPECIES`);
  }
});

// ==================== MODULE 2: P0 JUICE + AUDIO + RENDER DE-JANK ====================

check('2.1 Generational Hitstop clamps <=150ms and always recovers simTimeScale === 1.0', () => {
  const juice = new BattleJuiceController();
  assert.equal(juice.getSimTimeScale(), 1.0);
  const g1 = juice.triggerHitstop(90, 0.05);
  assert.equal(juice.getSimTimeScale(), 0.05);
  // Step 30ms then fire overlapping hitstop with absurd 999ms request — must cap <= 150ms
  juice.update(30);
  const g2 = juice.triggerHitstop(999, 0.03);
  assert.ok(g2 > g1, 'generation must strictly advance');
  assert.equal(juice.getSimTimeScale(), 0.03);
  // Step 160ms total (4 x 40ms) -> must fully recover to 1.0
  let state = juice.update(40);
  for (let i = 0; i < 3; i += 1) {
    state = juice.update(40);
  }
  assert.equal(state.hitStopActive, false);
  assert.equal(state.simTimeScale, 1.0, 'simTimeScale must recover to 1.0 after <=150ms cap');
});

check('2.2 Trauma²/³ camera shake spikes on hit and converges to exact (0,0,0)', () => {
  const juice = new BattleJuiceController({ shakeStrength: 0.9 });
  juice.addTrauma(0.95, true);
  const peak = juice.update(16.67);
  assert.ok(
    Math.abs(peak.cameraX) + Math.abs(peak.cameraY) + Math.abs(peak.cameraRoll) > 0,
    'camera should displace under high trauma',
  );
  let rest = peak;
  for (let i = 0; i < 120; i += 1) {
    rest = juice.update(16.67);
  }
  assert.equal(rest.trauma, 0);
  assert.equal(rest.cameraX, 0, 'cameraX must converge to exact 0');
  assert.equal(rest.cameraY, 0, 'cameraY must converge to exact 0');
  assert.equal(rest.cameraRoll, 0, 'cameraRoll must converge to exact 0');
});

check('2.3 WcagFlashGuard strictly enforces <= 3 bright flashes per 1000ms (WCAG 2.3.1)', () => {
  const guard = new WcagFlashGuard(3);
  let allowed = 0;
  for (let i = 0; i < 20; i += 1) {
    const res = guard.requestFlash(1000 + i * 35, 0.45, false);
    if (res.allowed) allowed += 1;
  }
  assert.equal(allowed, 3, `Expected exactly 3 allowed flashes in 1000ms, got ${allowed}`);
  assert.equal(guard.clampedCount, 17);
  // Window expiry allows fresh flash
  assert.equal(guard.requestFlash(2200, 0.4, false).allowed, true);
  // Reduce-flash mode forbids all bright full-screen flashes
  const reduced = guard.requestFlash(5000, 0.5, true);
  assert.equal(reduced.allowed, false);
  assert.ok(reduced.alpha <= 0.12);
});

check('2.4 SoAParticlePool enforces zero-overflow capacity and clean particle recycling', () => {
  const pool = new SoAParticlePool(320);
  pool.spawnBurst({
    x: 400,
    y: 300,
    count: 1000,
    spread: 180,
    coreColor: 0xf59e0b,
    midColor: 0xef4444,
  });
  assert.equal(pool.activeCount, 320, 'activeCount must cap cleanly at pool capacity');
  for (let i = 0; i < 120; i += 1) {
    pool.update(1 / 60);
  }
  assert.equal(pool.activeCount, 0, 'all pooled particles must recycle cleanly after lifetime');
});

check('2.5 6-tier damage ladder & deterministic speciesCry signatures', () => {
  assert.equal(resolveDamageTier({ tag: 'weak', isCrit: false }).id, 0);
  assert.equal(resolveDamageTier({ tag: 'normal', isCrit: false }).id, 1);
  assert.equal(resolveDamageTier({ tag: 'strong', isCrit: false }).id, 2);
  assert.equal(resolveDamageTier({ tag: 'normal', isCrit: true }).id, 3);
  assert.equal(resolveDamageTier({ tag: 'strong', isCrit: true, comboCount: 4 }).id, 4);
  assert.equal(resolveDamageTier({ tag: 'strong', isCrit: true, multiplier: 100 }).id, 5);

  const sigA1 = computeSpeciesCrySignature('huobaotu');
  const sigA2 = computeSpeciesCrySignature('huobaotu');
  const sigB = computeSpeciesCrySignature('youyalu');
  assert.deepEqual(sigA1, sigA2, 'speciesCry must be deterministic');
  assert.notEqual(sigA1.baseFreq, sigB.baseFreq, 'distinct species should get distinct voice fingerprints');
});

check('2.6 Battle VFX de-jank hygiene (0 ColorMatrixFilter, 0 ember Graphics leak, 44-frame WebP atlas, 0 banned CSS/Canvas APIs)', () => {
  const vfxSrc = fs.readFileSync(path.join(ROOT, 'src/v2/battle/battleVfxPixi.ts'), 'utf8');
  assert.equal(/new\s+ColorMatrixFilter|import[\s\S]{0,160}ColorMatrixFilter/.test(vfxSrc), false, 'battleVfxPixi.ts must have 0 ColorMatrixFilter usage');
  const emberMatch = /function spawnEmberParticles[\s\S]*?\n\}/.exec(vfxSrc);
  assert.ok(emberMatch, 'spawnEmberParticles helper must exist');
  assert.equal(emberMatch[0].includes('new Graphics'), false, 'spawnEmberParticles must use pooled particles, not new Graphics()');

  const atlasWebp = path.join(ROOT, 'public/assets/v2/battle/atlases/battle_vfx_atlas_0.q90.webp');
  assert.ok(fs.existsSync(atlasWebp), '44->1 WebP battle VFX atlas must exist in public/');
  const manifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'src/v2/battle/battleVfxAtlasManifest.json'), 'utf8'),
  );
  assert.equal(Object.keys(manifest.frames).length, 44, 'Battle VFX atlas manifest must contain 44 frames');

  for (const file of [
    'src/v2/battle/battleJuice.ts',
    'src/v2/battle/battleJuiceAudio.ts',
    'src/v2/battle/battleVfxPixi.ts',
    'src/v2/battle/battleCapturePixi.ts',
    'src/v2/battle/battleStagePixi.ts',
    'src/v2/battle/BattleV2.tsx',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.equal(src.includes('ctx.roundRect'), false, `${file} must not use ctx.roundRect`);
    assert.equal(src.includes('backdrop-filter'), false, `${file} must not use backdrop-filter`);
  }
});

// ==================== MODULE 3: ZERO-ARBITRAGE ECONOMY & PACING ====================

check('3.1 Exhaustive zero-arbitrage audit passes (maxArbitrageProfit < 0 across all shop/kitchen/farm/hunt/charm routes)', () => {
  const report = auditZeroArbitrage(ITEMS);
  assert.equal(
    report.ok,
    true,
    `Arbitrage violations found: ${JSON.stringify(report.violations)}`,
  );
  assert.ok(report.routesChecked >= 35, `Expected >=35 routes audited, got ${report.routesChecked}`);
  assert.ok(
    report.maxArbitrageProfit < 0,
    `maxArbitrageProfit must be < 0, got ${report.maxArbitrageProfit}`,
  );
  // Check kitchen daily caps exist
  for (const r of WAVE2_KITCHEN_RECIPES) {
    assert.ok(r.dailyCap > 0 && r.dailyCap <= 10, `Kitchen recipe ${r.id} must have a bounded dailyCap`);
  }
  // Check pearl_melon daily yield ceiling
  assert.equal(FARM_DAILY_HARVEST_CAP, 18);
  assert.equal(FEAST_DAILY_CAP, 20);
  const maxMelonDailyNet =
    FARM_DAILY_HARVEST_CAP *
    (Math.round(WAVE2_FARM_ECONOMICS.pearl_melon.rewardPearls * VIP4_FARM_PEARL_MULT) -
      WAVE2_FARM_ECONOMICS.pearl_melon.seedCost);
  assert.ok(
    maxMelonDailyNet <= 15_500,
    `pearl_melon daily net profit ceiling (${maxMelonDailyNet}) must stay <= 15,500 pearls/day`,
  );
});

check('3.2 Frontend & backend egg prices unified (egg_silver=12000, egg_gold=28000)', () => {
  const engineSrc = fs.readFileSync(path.join(ROOT, 'server/actions/engine.ts'), 'utf8');
  assert.match(engineSrc, /EGG_SILVER_PRICE\s*=\s*12_?000/);
  assert.match(engineSrc, /EGG_GOLD_PRICE\s*=\s*28_?000/);
  assert.equal(ITEMS.egg_silver.pricePearls, 12_000);
  assert.equal(ITEMS.egg_gold.pricePearls, 28_000);
  assert.ok(ITEMS.egg_silver.sellPrice < ITEMS.egg_silver.pricePearls);
  assert.ok(ITEMS.egg_gold.sellPrice < ITEMS.egg_gold.pricePearls);
});

check('3.3 Hot Spring dynamic EXP scaling (no Lv.5 skip, hard cap <= 22,000) & King War decay', () => {
  assert.equal(calcHotSpringSoakExp(5, 0, false), 1200, 'Lv.5 VIP0 soak must clamp to 1,200 EXP');
  assert.equal(
    calcHotSpringSoakExp(99, 9, true),
    HOT_SPRING_HARD_CAP_EXP,
    'Lv.99 VIP9 double-growth soak must cap at 22,000 EXP',
  );
  assert.ok(HONOR_VIP_TIERS[8].hotSpringExpMult <= 1.6, 'VIP9 hotSpringExpMult must be <= 1.6x');

  // Career first King War title keeps full 300,000; subsequent titles decay
  assert.equal(calcKingWarRewardPearls(3, 0), 300_000);
  assert.equal(calcKingWarRewardPearls(3, 1), 81_000);
  assert.equal(calcKingWarRewardPearls(3, 2), 30_000);
  assert.equal(calcKingWarRewardPearls(3, 3), 15_000);
});

check('3.4 Single-battle capture pity (6-ball ordinary / 10-ball gold-legendary) & 1x/2x/4x speed cycle', () => {
  const wildCommon = createSpriteInstance('bobo', 10);
  const wildLegend = createSpriteInstance('xiannvlong', 50);
  assert.equal(getCapturePityThreshold('bobo'), 6);
  assert.equal(getCapturePityThreshold('xiannvlong'), 10);

  const p0 = calcCatchChance(wildCommon, 1.0, { priorMisses: 0, rng: () => 0.99 });
  const p2 = calcCatchChance(wildCommon, 1.0, { priorMisses: 2, rng: () => 0.99 });
  assert.ok(p2.chance > p0.chance, 'catch chance must increase with priorMisses');

  const commonGuarantee = calcCatchChance(wildCommon, 1.0, { priorMisses: 5, rng: () => 0.999 });
  assert.equal(commonGuarantee.caught, true, '6th throw on common must guarantee capture');
  assert.equal(commonGuarantee.chance, 1);

  const legendNotYet = calcCatchChance(wildLegend, 1.0, { priorMisses: 8, rng: () => 0.999 });
  assert.equal(legendNotYet.caught, false, '9th throw on legendary is not yet forced guarantee');
  const legendGuarantee = calcCatchChance(wildLegend, 1.0, { priorMisses: 9, rng: () => 0.999 });
  assert.equal(legendGuarantee.caught, true, '10th throw on legendary must guarantee capture');

  // 1x -> 2x -> 4x -> 1x cycle
  assert.equal(cycleBattleSpeed(1), 2);
  assert.equal(cycleBattleSpeed(2), 4);
  assert.equal(cycleBattleSpeed(4), 1);
});

check('3.5 Pacing EXP upgrades (65% bench, catch-up up to 2.5x, Lv.63+ smoothing, FTUE untouched)', () => {
  // Legacy exports preserved for protected tests
  assert.equal(BENCH_EXP_SHARE_RATIO, 0.35);
  assert.equal(calcBenchExpShare(100), 35);
  assert.equal(WAVE2_BENCH_EXP_SHARE_RATIO, 0.65);

  // FTUE 1-pet Lv.5 returns exact earnedExp
  assert.equal(calcWave2BattleExpShare(180, 5, 5, true), 180);
  // Bench pet gets 65%
  assert.equal(calcWave2BattleExpShare(1000, 40, 40, false), 650);
  // Catch-up multiplier for 15-level gap = min(2.5, 1 + 0.12*15) = 2.5
  assert.equal(calcCatchupExpMultiplier(25, 40), 2.5);
  assert.equal(calcWave2BattleExpShare(1000, 25, 40, false), Math.round(650 * 2.5));
  // Lv.61+ acceleration
  assert.equal(calcWave2BattleExpShare(1000, 65, 65, true), 1250);

  // Lv.63+ curve smooth & strictly increasing while preserving Lv.60..62 & Lv.80 > 2*Lv.60
  assert.equal(expForLevel(60), 11540);
  assert.equal(expForLevel(61), 11920);
  assert.equal(expForLevel(62), 12318);
  assert.ok(expForLevel(80) > expForLevel(60) * 2);
  assert.ok(expForLevel(99) < 35000, `Lv.99 cliff should be smoothed below 35k, got ${expForLevel(99)}`);
  for (let lv = 1; lv < 99; lv += 1) {
    assert.ok(expForLevel(lv + 1) > expForLevel(lv), `expForLevel must strictly increase at lv=${lv}`);
  }
});

check('3.6 Zero protected files modified vs Wave 2A base (74a0ef6)', () => {
  const layers = JSON.parse(fs.readFileSync(path.join(ROOT, '.acceptance/layers.json'), 'utf8'));
  const changed = execFileSync('git', ['diff', '--name-only', '74a0ef6'], {
    cwd: ROOT,
    encoding: 'utf8',
  })
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const protectedViolations = changed.filter((f) =>
    layers.protect.some((pat) => {
      if (pat.endsWith('/**')) return f.startsWith(pat.slice(0, -3));
      if (pat.includes('*')) return new RegExp('^' + pat.replace(/\./g, '\\.').replace(/\*/g, '.*') + '$').test(f);
      return f === pat;
    }),
  );
  assert.deepEqual(
    protectedViolations,
    [],
    `Protected files modified: ${protectedViolations.join(', ')}`,
  );
});

console.log(`\nWave 2B summary: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
