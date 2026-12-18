#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const includes = (rel, needles, label = rel) => {
  const text = read(rel);
  for (const needle of needles) assert.ok(text.includes(needle), `${label}: missing ${needle}`);
};

// #84/#85/#82/#80 — the unlocked charm board has a direct HUD entry and a real V2 tab.
includes('src/App.tsx', ["onOpenCharm={() => setActiveModal({ kind: 'home', tab: 'charm' })"]);
includes('src/v2/workshop/HomeWorkshopV2.tsx', ["charm: '护符探险'", 'label="打开六芒星护符盘"']);
assert.ok(!read('src/App.tsx').includes('alt="六芒星护符盘"'), '#84 charm entry must stay inside the workshop, away from the world HUD');

// #88 — reorder controls are actual buttons wired to the functional state swap.
includes('src/v2/arena/BattleCenterV2.tsx', ['const moveSlot', 'data-v2-tj-up', 'data-v2-tj-down', 'setOrderedTeam']);
includes('src/v2/arena/BattleCenterV2.css', ['v2-bc-order-btn', 'touch-action']);

// #79 — the heal callback is ref-backed, so parent save re-renders cannot restart the scan timer.
includes('src/v2/workshop/HealAndHatcheryV2.tsx', ['onUpdateSaveRef', "setPhase('done')", 'v2-wk-chime--on']);

// #77/#74/#75 — true Argus metadata, orientation, crown layout, fallback art and shiny hurt palette.
includes('src/data/sprites.ts', ["id: 'zhenyagusi'", "types: ['恶', '龙']"]);
includes('src/v2/battle/battleTypes.ts', ['resolveBattleSpriteFlip', 'NATURALLY_LEFT_FACING']);
includes('src/v2/battle/BattleV2.css', ['v2-bat-stars-anchor', 'v2-bat-el-orbs']);
includes('src/v2/battle/battleStagePixi.ts', ['canonical species art as a visible fallback', 'dedicatedShinyArt']);

// #78 — a failed throw with another ball available explicitly resumes on the ball page.
includes('src/v2/battle/BattleV2.tsx', ['const hasMoreBalls', "finishEnemyReply(hasMoreBalls ? 'bag' : 'fight')"]);

// #73 — speed survives battle remounts and storage failures still have a session fallback.
includes('src/engine/battleSetup.ts', ['snjlw_battle_speed_v1', 'initialBattleSpeed', 'rememberBattleSpeed']);

// #72/#71 — tutorial completion is persisted and the opening settlement remains visible.
includes('src/App.tsx', ['captureTutorialDone', 'completedWarmup', 'setDialogue']);

// #70/#41/#53 — starter storage is allowed while release protection and sorting remain enforced.
includes('src/engine/core.ts', ['canStoreInStorage', '随身背包至少需要保留 1 只出战精灵', '目标精灵不在随身队伍中']);
includes('src/v2/party/SpriteStorageV2.tsx', ['Lv.100 满级精灵受保护', '整理仓库', 'SORT_PILLS']);

// #68/#42/#40/#39 — deduplicated shiny ownership, 166 playable entries and the native unowned filter.
includes('src/v2/dex/PokedexV2.tsx', ['ownedShinySpeciesSet', "ownershipFilter === 'unowned'", '未拥有']);
includes('src/v2/dex/PokedexV2.tsx', ['ALL_SPECIES.length', '五品异色']);

// #51/#36/#35 — quality capsules update shiny state and batch feeding clamps by owned/needed count.
includes('src/engine/core.ts', ['useQualityCapsule', 'inst.isShiny = true']);
includes('src/v2/runtime/v2SaveKernel.ts', ['expForLevel', 'Math.ceil(remainingExp / item.expAmount)']);
includes('src/v2/party/PartyV2.tsx', ['computeMaxUsableQty(item, pet, owned', 'needsChunkLoop']);

// #55 — the real battle engine exposes the non-KO move and starter-line tutor access.
includes('src/data/skills.ts', ["id: 'shouxialiuqing'", "name: '手下留情'", 'leaveOneHp: true']);
includes('src/engine/core.ts', ["SKILLS.shouxialiuqing", "dedup.push('shouxialiuqing')", "id !== 'shouxialiuqing'"]);

// #43/#46/#45/#34 — daily task writes are canonical/idempotent and social refreshes are silent/in-flight guarded.
includes('src/engine/save.ts', ['resolveDailyActivityState', 'recordDailyTask', 'alreadyCompleted']);
includes('src/components/V3DailyModals.tsx', ['recordDailyTask(g.save', 'canonicalActivityDay']);
includes('src/components/SocialModals.tsx', ['friendsFetchInFlightRef', "loadFriendsList({ silent: true })"]);
includes('src/features/pvp/PvpArenaModal.tsx', ['cleanedAutoJoinCode', 'setJoinCode(cleanedAutoJoinCode)']);

const dynamic = String.raw`
  import assert from 'node:assert/strict';
  import { getSkill } from './src/data/skills.ts';
  import { STARTER_IDS } from './src/data/sprites.ts';
  import {
    calcDamage,
    canStoreInStorage,
    createDefaultStages,
    createSpriteInstance,
    getUnlockedSkillsAtLevel,
    useQualityCapsule,
  } from './src/engine/core.ts';
  import { resolveBattleSpriteFlip } from './src/v2/battle/battleTypes.ts';

  const gentle = getSkill('shouxialiuqing');
  assert.equal(gentle.leaveOneHp, true);
  const attacker = createSpriteInstance('huoxintu', 50, { isStarter: true, minIv: 20, maxIv: 20 });
  const defender = createSpriteInstance('xiaoshun', 5, { minIv: 1, maxIv: 1 });
  defender.hp = 10;
  const damage = calcDamage(
    attacker,
    defender,
    gentle,
    'clear',
    createDefaultStages(),
    createDefaultStages(),
    { forceNoCrit: true, rng: () => 0.5 },
  );
  assert.ok(damage.damage <= 9, '手下留情 must leave one HP');
  for (const starterId of STARTER_IDS) {
    assert.ok(getUnlockedSkillsAtLevel(starterId, 1).includes('shouxialiuqing'), starterId);
  }

  const starter = createSpriteInstance('huoxintu', 10, { isStarter: true });
  const reserve = createSpriteInstance('xiaoshun', 8);
  assert.equal(canStoreInStorage(starter, [starter, reserve]).ok, true);
  assert.equal(canStoreInStorage(starter, [starter]).ok, false);

  const fourCrown = createSpriteInstance('huoxintu', 12, {
    ivs: { hp: 25, atk: 25, def: 25, spatk: 25, spdef: 25, spd: 25 },
  });
  assert.equal(fourCrown.isShiny, false);
  const quality = useQualityCapsule(fourCrown);
  assert.equal(quality.ok, true);
  assert.equal(fourCrown.crownGrade, 5);
  assert.equal(fourCrown.isShiny, true);

  assert.equal(resolveBattleSpriteFlip('zhenyagusi', 'player'), false);
  assert.equal(resolveBattleSpriteFlip('zhenyagusi', 'enemy'), true);
`;
const result = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', dynamic], {
  cwd: ROOT,
  encoding: 'utf8',
});
if (result.status !== 0) {
  process.stderr.write(result.stderr || result.stdout || 'dynamic feedback checks failed\n');
  process.exit(result.status ?? 1);
}

const allSpeciesProbe = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e',
  "import {ALL_SPECIES} from './src/data/sprites.ts'; if (ALL_SPECIES.length !== 166) throw new Error('playable dex count drifted: '+ALL_SPECIES.length);",
], { cwd: ROOT, encoding: 'utf8' });
if (allSpeciesProbe.status !== 0) {
  process.stderr.write(allSpeciesProbe.stderr || allSpeciesProbe.stdout || 'dex count check failed\n');
  process.exit(allSpeciesProbe.status ?? 1);
}

console.log('feedback fixes: 17 item regression checks passed');
