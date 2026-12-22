import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addExp,
  calcDamage,
  createDefaultStages,
  createSpriteInstance,
  evolveSprite,
  expForLevel,
  getUnlockedSkillsAtLevel,
} from '../../../src/engine/core.ts';
import {
  createFreshSave,
  ensureV3State,
  loadSaveStore,
  saveSlot,
} from '../../../src/engine/save.ts';
import { getSkill, SKILLS } from '../../../src/data/skills.ts';
import { ALL_SPECIES, SPECIES } from '../../../src/data/sprites.ts';
import { validateSaveSlotPayload } from '../../../shared/protocol.ts';
import {
  decodeSnapshot,
  encodeSnapshot,
  hydrateLegacySave,
  sanitizePetInvariants,
} from '../../../shared/saveCodec/codec.ts';
import { applyDelta, encodeDelta } from '../../../shared/saveCodec/delta.ts';
import { pet } from './fixtures.mjs';

function makeLegacyRockTurtle(uid = 'legacy_yanjiagui_1', level = 50) {
  const base = createSpriteInstance('yanjiagui', level, {
    ivs: { hp: 20, atk: 24, def: 28, spatk: 16, spdef: 22, spd: 18 },
    nature: '固执',
    customSkills: ['yanbeng', 'dizhen', 'dadi_xuanwo', 'shuzui_zhijing'],
    rng: () => 0.4,
  });
  return {
    ...base,
    uid,
    skillIds: ['yanbeng', 'dizhen', 'dadi_xuanwo', 'shuzui_zhijing'],
    learnedSkillIds: ['yanbeng', 'hudun', 'dizhen', 'shachen_bao', 'dadi_xuanwo', 'shuzui_zhijing'],
    skillPps: {
      yanbeng: SKILLS.yanbeng.pp,
      hudun: SKILLS.hudun.pp,
      dizhen: SKILLS.dizhen.pp,
      shachen_bao: SKILLS.shachen_bao.pp,
      dadi_xuanwo: SKILLS.dadi_xuanwo.pp,
      shuzui_zhijing: SKILLS.shuzui_zhijing.pp,
    },
  };
}

test('shuzui_zhijing is restricted to Tisitan learnset and removed from Yanjiagui (#329)', () => {
  const owners = Object.values(SPECIES)
    .filter((sp) => sp.learnset.some((entry) => entry.skillId === 'shuzui_zhijing'))
    .map((sp) => sp.id);
  assert.deepEqual(owners, ['tisitan']);

  const yanjiagui = SPECIES.yanjiagui;
  assert.ok(yanjiagui && yanjiagui.dexId === 329);
  assert.equal(yanjiagui.learnset.some((e) => e.skillId === 'shuzui_zhijing'), false);
  assert.equal(getUnlockedSkillsAtLevel('yanjiagui', 100).includes('shuzui_zhijing'), false);
  assert.equal(getUnlockedSkillsAtLevel('duonuo', 100).includes('shuzui_zhijing'), false);

  const lv46Entry = yanjiagui.learnset.find((e) => e.level === 46);
  assert.deepEqual(lv46Entry, { level: 46, skillId: 'dizhen' });
  assert.equal(ALL_SPECIES.some((sp) => sp.id === 'yanjiagui' && sp.learnset.some((e) => e.skillId === 'shuzui_zhijing')), false);
});

test('new Yanjiagui acquisition, Lv.45->46 level-up, and Duonuo evolution learn ground skills without shuzui_zhijing', () => {
  // 1. Fresh Lv.46 & Lv.100 instances never receive shuzui_zhijing
  for (const lv of [46, 100]) {
    const fresh = createSpriteInstance('yanjiagui', lv, { rng: () => 0.5 });
    assert.equal(fresh.skillIds.includes('shuzui_zhijing'), false);
    assert.equal(fresh.learnedSkillIds.includes('shuzui_zhijing'), false);
    assert.equal(fresh.skillIds.includes('dizhen'), true);
    assert.equal(fresh.learnedSkillIds.includes('dizhen'), true);
  }

  // 2. Lv.45 Yanjiagui leveling to Lv.46 learns dizhen instead of shuzui_zhijing
  const lv45 = createSpriteInstance('yanjiagui', 45, { rng: () => 0.5 });
  assert.equal(lv45.learnedSkillIds.includes('dizhen'), false);
  assert.equal(lv45.learnedSkillIds.includes('shuzui_zhijing'), false);
  const receipt = addExp(lv45, expForLevel(45));
  assert.ok(receipt);
  assert.equal(receipt.toLevel, 46);
  assert.deepEqual(receipt.newlyLearnedSkillIds, ['dizhen']);
  assert.equal(lv45.learnedSkillIds.includes('dizhen'), true);
  assert.equal(lv45.learnedSkillIds.includes('shuzui_zhijing'), false);
  assert.equal(lv45.skillIds.includes('shuzui_zhijing'), false);

  // 3. Duonuo evolving at Lv.34 and leveling past Lv.46 never learns shuzui_zhijing
  const duonuo = createSpriteInstance('duonuo', 34, { rng: () => 0.5 });
  const evo = evolveSprite(duonuo);
  assert.equal(evo.ok, true);
  assert.equal(duonuo.speciesId, 'yanjiagui');
  assert.equal(evo.newSkills.includes('shuzui_zhijing'), false);
  let totalExp = 0;
  for (let lv = 34; lv < 50; lv += 1) totalExp += expForLevel(lv);
  addExp(duonuo, totalExp);
  assert.equal(duonuo.level, 50);
  assert.equal(duonuo.learnedSkillIds.includes('shuzui_zhijing'), false);
  assert.equal(duonuo.skillIds.includes('shuzui_zhijing'), false);
  assert.equal(duonuo.learnedSkillIds.includes('dizhen'), true);
});

test('legacy save with Yanjiagui knowing shuzui_zhijing survives validation, normalization, sanitization, binary codec, delta sync, and storage', () => {
  const save = createFreshSave(0, '老玩家', 'M', '奇幻大陆', 'huoxintu');
  const partyTurtle = makeLegacyRockTurtle('legacy_turtle_party', 52);
  const boxTurtle = makeLegacyRockTurtle('legacy_turtle_box', 60);
  save.party.push(partyTurtle);
  save.storage.push(boxTurtle);
  save.seenSpecies.push('yanjiagui');
  save.caughtSpecies.push('yanjiagui');

  // 1. Server payload validation
  const validated = validateSaveSlotPayload(save, 0);
  assert.equal(validated.ok, true);

  // 2. Client V3 normalization
  const normalized = ensureV3State(structuredClone(save));
  const normParty = normalized.party.find((p) => p.uid === partyTurtle.uid);
  const normBox = normalized.storage.find((p) => p.uid === boxTurtle.uid);
  assert.ok(normParty && normBox);
  assert.equal(normParty.skillIds.includes('shuzui_zhijing'), true);
  assert.equal(normParty.learnedSkillIds.includes('shuzui_zhijing'), true);
  assert.equal(normParty.skillPps.shuzui_zhijing, SKILLS.shuzui_zhijing.pp);
  assert.equal(normBox.skillIds.includes('shuzui_zhijing'), true);
  assert.equal(normBox.learnedSkillIds.includes('shuzui_zhijing'), true);

  // 3. Server invariant sanitization
  const san = sanitizePetInvariants(structuredClone(normalized));
  assert.equal(san.changed, false);
  const sanParty = san.save.party.find((p) => p.uid === partyTurtle.uid);
  assert.equal(sanParty?.skillIds.includes('shuzui_zhijing'), true);
  assert.equal(sanParty?.learnedSkillIds.includes('shuzui_zhijing'), true);

  // 4. Binary snapshot codec + legacy hydration round-trip
  const encoded = encodeSnapshot(normalized, { compress: true });
  const decoded = decodeSnapshot(encoded.frame);
  const hydrated = hydrateLegacySave(decoded.save);
  const hydParty = hydrated.party.find((p) => p.uid === partyTurtle.uid);
  const hydBox = hydrated.storage.find((p) => p.uid === boxTurtle.uid);
  assert.equal(hydParty?.skillIds.includes('shuzui_zhijing'), true);
  assert.equal(hydParty?.learnedSkillIds.includes('shuzui_zhijing'), true);
  assert.equal(hydParty?.skillPps.shuzui_zhijing, SKILLS.shuzui_zhijing.pp);
  assert.equal(hydBox?.skillIds.includes('shuzui_zhijing'), true);
  assert.equal(hydBox?.learnedSkillIds.includes('shuzui_zhijing'), true);

  // 5. Binary delta round-trip with sanitizePets: true (simulating cloud PATCH)
  const mutated = structuredClone(hydrated);
  mutated.pearls += 100;
  const encodedDelta = encodeDelta(hydrated, mutated, { expectedVersion: 1, compress: true });
  const applied = applyDelta(hydrated, encodedDelta.frame, { sanitizePets: true });
  const deltaParty = applied.save.party.find((p) => p.uid === partyTurtle.uid);
  assert.equal(deltaParty?.skillIds.includes('shuzui_zhijing'), true);
  assert.equal(deltaParty?.learnedSkillIds.includes('shuzui_zhijing'), true);
  assert.equal(deltaParty?.skillPps.shuzui_zhijing, SKILLS.shuzui_zhijing.pp);

  // 6. Local store saveSlot -> loadSaveStore round-trip
  const testUserId = 999329;
  saveSlot(hydrated, testUserId);
  const reloaded = loadSaveStore(testUserId).slots[0];
  const reloadedParty = reloaded?.party.find((p) => p.uid === partyTurtle.uid);
  assert.equal(reloadedParty?.skillIds.includes('shuzui_zhijing'), true);
  assert.equal(reloadedParty?.learnedSkillIds.includes('shuzui_zhijing'), true);
});

test('legacy Yanjiagui casting shuzui_zhijing resolves battle damage with leaveOneHp intact', () => {
  const attacker = makeLegacyRockTurtle('legacy_battle_turtle', 60);
  const defender = { ...pet('huoxintu', 10), hp: 20 };
  const result = calcDamage(
    attacker,
    defender,
    getSkill('shuzui_zhijing'),
    'sand',
    createDefaultStages(),
    createDefaultStages(),
    () => 0.5,
  );
  assert.equal(result.damage, 19, 'legacy Yanjiagui shuzui_zhijing must leave defender at exactly 1 HP');
  assert.equal(result.isStab, true);
});
